use crate::services::benchmarks::types::*;
use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
    Row, SqlitePool,
};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

mod diagnostics;

#[derive(Clone)]
pub struct Store {
    pub pool: SqlitePool,
    pub root: PathBuf,
    parsed: Arc<Parsed>,
    /// What the run listing read last (see `run_list`).
    run_list: Arc<tokio::sync::Mutex<run_list::Kept>>,
    /// The reports computed last (see `reports`).
    reports: Arc<reports::Kept>,
    /// The app has begun to close (see `app_stops`).
    closing: Arc<std::sync::atomic::AtomicBool>,
}
type PlanSlot = Arc<tokio::sync::Mutex<Option<PlanTotal>>>;

struct PlanTotal {
    request_hash: String,
    catalog_revision: i64,
    executions: usize,
}
/// Parsed copies of what is read most and changes least: published versions
/// by id and drafts by definition. A version's columns and a draft's revision
/// are read from the database every time, and a change in any of them parses
/// it again; a manifest itself never changes under its content hash.
#[derive(Default)]
struct Parsed {
    plan_totals: Mutex<HashMap<String, PlanSlot>>,
    #[cfg(test)]
    version_metadata_reads: std::sync::atomic::AtomicUsize,
    versions: Mutex<HashMap<String, Arc<BenchmarkVersion>>>,
    drafts: Mutex<HashMap<String, (i64, Arc<BenchmarkDraft>)>>,
}
pub fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// How long a statement waits for another connection's write to finish.
/// Tests run hundreds of stores side by side, and a loaded CI runner holds
/// a test's own transactions far longer (10-18: a campaign test paused on
/// "database is locked"), so tests wait longer; the app keeps 10 s.
#[cfg(not(test))]
const BUSY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);
#[cfg(test)]
const BUSY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

impl Store {
    pub async fn open(root: &Path) -> Result<Self> {
        tokio::fs::create_dir_all(root).await?;
        let options = SqliteConnectOptions::new()
            .filename(root.join("benchmarks.db"))
            .create_if_missing(true)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Full)
            .busy_timeout(BUSY_TIMEOUT);
        let pool = pool_guard::guard_transactions(
            SqlitePoolOptions::new().max_connections(4),
            "benchmark store",
        )
        .connect_with(options)
        .await?;
        sqlx::migrate!("./migrations_benchmarks")
            .run(&pool)
            .await
            .map_err(|e| BenchmarkError::new("storage_unavailable", e.to_string()))?;
        // Each idle tick checks these queues. Keep settled payloads out of
        // the scan without advancing the data format: SQLx refuses to open
        // a database whose migration list is newer than the running build.
        for index in [
            "CREATE INDEX IF NOT EXISTS attempts_interrupted ON attempts(phase)
             WHERE phase='interrupted'",
            "CREATE INDEX IF NOT EXISTS attempts_non_terminal ON attempts(phase)
             WHERE phase<>'terminal'",
            "CREATE INDEX IF NOT EXISTS attempts_judge_inflight ON attempts(id)
             WHERE instr(data_json,'\"inFlight\":true')>0 OR instr(data_json,'\"inFlight\":1')>0",
            "CREATE INDEX IF NOT EXISTS attempts_pending_review ON attempts(run_id)
             WHERE phase='terminal' AND json_extract(data_json,'$.outcome')='pending_review'",
            "CREATE INDEX IF NOT EXISTS run_plans_active ON run_plans(created_at)
             WHERE state IN ('running','pausing','cancelling')",
            "CREATE INDEX IF NOT EXISTS run_plans_unbaked ON run_plans(created_at,id,paused_ms,request_key)
             WHERE baked_at IS NULL AND paused_since IS NULL",
            "CREATE TABLE IF NOT EXISTS usage_ledger_cache (
                version INTEGER PRIMARY KEY,
                event_mark INTEGER NOT NULL,
                attempt_mark INTEGER NOT NULL,
                step_mark INTEGER NOT NULL,
                runs_json TEXT NOT NULL
             )",
            "CREATE TABLE IF NOT EXISTS report_cache (
                name TEXT PRIMARY KEY,
                data_json TEXT NOT NULL
             )",
            // A constant-size read detects version replacement across every
            // connection without scanning all manifests on each admission.
            "CREATE TABLE IF NOT EXISTS benchmark_catalog_revision (
                id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL
             )",
            "INSERT OR IGNORE INTO benchmark_catalog_revision VALUES(1,0)",
            "CREATE TRIGGER IF NOT EXISTS benchmark_catalog_update AFTER UPDATE ON benchmark_versions
             BEGIN UPDATE benchmark_catalog_revision SET revision=revision+1; END",
            "CREATE TRIGGER IF NOT EXISTS benchmark_catalog_delete AFTER DELETE ON benchmark_versions
             BEGIN UPDATE benchmark_catalog_revision SET revision=revision+1; END",
            "CREATE TRIGGER IF NOT EXISTS benchmark_catalog_insert AFTER INSERT ON benchmark_versions
             BEGIN UPDATE benchmark_catalog_revision SET revision=revision+1; END",
            "CREATE TABLE IF NOT EXISTS attempt_evidence_holds (
                attempt_id TEXT PRIMARY KEY REFERENCES attempts(id) ON DELETE CASCADE,
                kind TEXT NOT NULL CHECK(kind IN ('seal','review')),
                evidence_hash TEXT
             )",
            "CREATE TABLE IF NOT EXISTS app_stopped_runs (
                run_id TEXT PRIMARY KEY,
                taken_up_at INTEGER
             )",
            // A build from before this table that resumes such a run leaves
            // its row, and a later pause there would read as the app's.
            "CREATE TRIGGER IF NOT EXISTS app_stopped_run_goes_on
             AFTER UPDATE OF state ON run_plans WHEN NEW.state='running'
             BEGIN DELETE FROM app_stopped_runs WHERE run_id=NEW.id AND taken_up_at IS NULL; END",
        ] {
            sqlx::query(index).execute(&pool).await?;
        }
        let store = Self {
            pool,
            root: root.to_owned(),
            parsed: Arc::default(),
            run_list: Arc::default(),
            reports: Arc::default(),
            closing: Arc::default(),
        };
        store.import_legacy_holds().await?;
        store.reclassify_legacy_work_classes().await?;
        Ok(store)
    }
    #[cfg(test)]
    pub(in crate::services::benchmarks) fn version_metadata_reads(&self) -> usize {
        self.parsed
            .version_metadata_reads
            .load(std::sync::atomic::Ordering::Relaxed)
    }

    async fn catalog_revision(&self) -> Result<i64> {
        Ok(
            sqlx::query_scalar("SELECT revision FROM benchmark_catalog_revision WHERE id=1")
                .fetch_one(&self.pool)
                .await?,
        )
    }

    /// Cache only the immutable matrix cost. Dispatch still checks the current
    /// budget, time window, policy, account, quota and individual reservation.
    pub(in crate::services) async fn planned_executions(
        &self,
        request: &RunRequest,
    ) -> Result<usize> {
        let request_hash =
            crate::services::benchmarks::fixtures::hash(&serde_json::to_vec(request)?);
        // Concurrent admissions for the same plan share one read. A large
        // cold plan never blocks an unrelated run's live checks.
        let slot = self
            .parsed
            .plan_totals
            .lock()
            .unwrap()
            .entry(request.request_key.clone())
            .or_default()
            .clone();
        let mut cached = slot.lock().await;
        let catalog_revision = self.catalog_revision().await?;
        if let Some(plan) = cached.as_ref() {
            if plan.request_hash == request_hash && plan.catalog_revision == catalog_revision {
                return Ok(plan.executions);
            }
        }
        *cached = None;
        let mut versions = Vec::with_capacity(request.version_ids.len());
        for id in &request.version_ids {
            versions.push(self.version_shared(id).await?);
        }
        let executions = crate::services::benchmarks::checked_owed_executions(
            versions.iter().map(Arc::as_ref),
            request,
        )? as usize;
        if self.catalog_revision().await? != catalog_revision {
            return Err(BenchmarkError::new(
                "revision_conflict",
                "The test catalog changed during admission",
            ));
        }
        *cached = Some(PlanTotal {
            request_hash,
            catalog_revision,
            executions,
        });
        Ok(executions)
    }
    /// Moves every case of a class retired on October 5, 2026 to its class of
    /// today, once. A class is metadata about a case, not a change to its
    /// task, so the version keeps its id and its measured cells; only its
    /// manifest and content hash move, through the same published blob the
    /// catalog writes. Drafts move with their definitions.
    async fn reclassify_legacy_work_classes(&self) -> Result<()> {
        const MARKER: &str = "work-classes-2026-10-05";
        let done: Option<String> =
            sqlx::query_scalar("SELECT id FROM catalog_seed_sets WHERE id=?")
                .bind(MARKER)
                .fetch_optional(&self.pool)
                .await?;
        if done.is_some() {
            return Ok(());
        }
        let reclassified = |draft: &mut BenchmarkDraft| -> bool {
            let Some((class, difficulty)) = crate::services::benchmarks::routing::legacy_work_class(
                &draft.work_class_id,
                &draft.name,
            ) else {
                return false;
            };
            draft.work_class_id = class.into();
            if draft.facets.difficulty.is_none() {
                draft.facets.difficulty = difficulty.map(Into::into);
            }
            true
        };
        let versions = sqlx::query("SELECT id,manifest_json FROM benchmark_versions")
            .fetch_all(&self.pool)
            .await?;
        for row in versions {
            let id: String = row.get(0);
            let mut manifest: BenchmarkDraft = serde_json::from_str(row.get(1))?;
            if !reclassified(&mut manifest) {
                continue;
            }
            let hash =
                crate::services::benchmarks::fixtures::publish_blob(&self.root, &manifest).await?;
            sqlx::query("UPDATE benchmark_versions SET manifest_json=?,content_hash=? WHERE id=?")
                .bind(serde_json::to_string(&manifest)?)
                .bind(hash)
                .bind(&id)
                .execute(&self.pool)
                .await?;
        }
        let definitions = sqlx::query("SELECT id,draft_json FROM benchmark_definitions")
            .fetch_all(&self.pool)
            .await?;
        for row in definitions {
            let id: String = row.get(0);
            let mut draft: BenchmarkDraft = serde_json::from_str(row.get(1))?;
            if !reclassified(&mut draft) {
                continue;
            }
            sqlx::query("UPDATE benchmark_definitions SET draft_json=? WHERE id=?")
                .bind(serde_json::to_string(&draft)?)
                .bind(&id)
                .execute(&self.pool)
                .await?;
        }
        sqlx::query(
            "INSERT INTO catalog_seed_sets(id,seeded_at) VALUES(?,?) ON CONFLICT(id) DO NOTHING",
        )
        .bind(MARKER)
        .bind(now())
        .execute(&self.pool)
        .await?;
        Ok(())
    }
    pub async fn events_since(&self, sequence: i64) -> Result<Vec<BenchmarkEvent>> {
        let rows=sqlx::query("SELECT sequence,entity_id,kind,created_at FROM benchmark_events WHERE sequence>? ORDER BY sequence LIMIT 500").bind(sequence).fetch_all(&self.pool).await?;
        Ok(rows
            .into_iter()
            .map(|r| BenchmarkEvent {
                sequence: r.get(0),
                entity_id: r.get(1),
                kind: r.get(2),
                created_at: r.get(3),
            })
            .collect())
    }
}

/// Records that `id` changed, in the transaction that changed it. Every write
/// of an attempt names the attempt's run here: the app refreshes a run's views
/// on it, and the run listing reads a run's attempts again only after it (see
/// `run_list`). Every write an analysis reads comes with one, save the price
/// seeds, which each analysis plants before it reads: a kept report counts as
/// current until the next (see `reports`).
pub async fn event(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    id: &str,
    kind: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO benchmark_events(entity_id,kind,created_at) VALUES(?,?,?)")
        .bind(id)
        .bind(kind)
        .bind(now())
        .execute(&mut **tx)
        .await?;
    Ok(())
}

#[cfg(test)]
mod workflow_activity_tests;

mod app_stops;
mod attempts;
pub(in crate::services::benchmarks) use attempts::EvidenceHold;
mod definitions;
mod designs;
// Maintenance is only invoked offline, never by the running app.
pub(crate) mod exclusions;
pub(crate) mod pool_guard;
mod records;
mod reports;
mod run_list;
mod runs;

use self::designs::*;
#[cfg(test)]
use self::runs::*;

#[cfg(test)]
mod tests;
