//! Attempt records: reading, writing, superseding, and the usage ledger.
use super::*;
use crate::services::benchmarks::runner::motion;

#[derive(Debug, Clone, Copy, PartialEq, Eq, sqlx::Type)]
#[sqlx(rename_all = "snake_case")]
pub(in crate::services::benchmarks) enum EvidenceHold {
    Seal,
    Review,
}

fn held_error() -> BenchmarkError {
    BenchmarkError::new(
        "evidence_mismatch",
        "Resume the run to verify the frozen evidence before judging.",
    )
}

impl Store {
    // Older builds marked a held receipt only in the operator diagnostic.
    pub(super) async fn import_legacy_holds(&self) -> Result<()> {
        use crate::services::benchmarks::runner::{EVIDENCE_WAIT, HELD};
        sqlx::query(
            "INSERT OR IGNORE INTO attempt_evidence_holds(attempt_id,kind,evidence_hash)
             SELECT a.id,CASE WHEN instr(json_extract(a.data_json,'$.reason'),?1)=1 THEN 'seal' ELSE 'review' END,
                    json_extract(a.data_json,'$.evidenceHash')
             FROM run_plans r CROSS JOIN attempts a ON a.run_id=r.id
             WHERE json_extract(r.request_json,'$.judgePolicy')='frozen_when_declared'
               AND a.phase='terminal'
               AND (instr(json_extract(a.data_json,'$.reason'),?1)=1
                 OR instr(json_extract(a.data_json,'$.reason'),?2)=1)"
        ).bind(EVIDENCE_WAIT).bind(HELD).execute(&self.pool).await?;
        Ok(())
    }

    pub(in crate::services::benchmarks) async fn evidence_hold(
        &self,
        id: &str,
    ) -> Result<Option<EvidenceHold>> {
        Ok(
            sqlx::query_scalar("SELECT kind FROM attempt_evidence_holds WHERE attempt_id=?")
                .bind(id)
                .fetch_optional(&self.pool)
                .await?,
        )
    }

    pub(in crate::services::benchmarks) async fn require_unheld(&self, id: &str) -> Result<()> {
        if self.evidence_hold(id).await?.is_some() {
            return Err(held_error());
        }
        Ok(())
    }

    /// Stop scheduling this generation without replacing the diagnostic,
    /// paid receipts, retry counters or stored answer with a caller's copy.
    pub(in crate::services::benchmarks) async fn hold_for_seal(
        &self,
        attempt: &Attempt,
    ) -> Result<()> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let inserted = sqlx::query(
            "INSERT INTO attempt_evidence_holds(attempt_id,kind,evidence_hash)
             SELECT id,'seal',json_extract(data_json,'$.evidenceHash') FROM attempts
             WHERE id=? AND run_id=? AND version_id=? AND json_extract(data_json,'$.evidenceHash') IS ?
             ON CONFLICT(attempt_id) DO NOTHING"
        ).bind(&attempt.id).bind(&attempt.run_id).bind(&attempt.version_id).bind(&attempt.evidence_hash)
        .execute(&mut *tx).await?;
        if inserted.rows_affected() == 1 {
            sqlx::query("UPDATE attempts SET phase='terminal',data_json=json_set(data_json,'$.phase','terminal') WHERE id=?")
                .bind(&attempt.id).execute(&mut *tx).await?;
            event(&mut tx, &attempt.run_id, "attempt_changed").await?;
        }
        tx.commit().await?;
        Ok(())
    }

    async fn require_unheld_in(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        id: &str,
    ) -> Result<()> {
        let held: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM attempt_evidence_holds WHERE attempt_id=?)",
        )
        .bind(id)
        .fetch_one(&mut **tx)
        .await?;
        if held {
            return Err(held_error());
        }
        Ok(())
    }
}

/// Resolve each physical version once per read, before analysis applies carry.
#[derive(Default)]
pub(super) struct ScoringKeys(pub(super) HashMap<String, Option<String>>);

impl ScoringKeys {
    pub(super) async fn load(&mut self, store: &Store, id: &str) -> Result<()> {
        if !self.0.contains_key(id) {
            let version = store.version_shared(id).await?;
            self.0
                .insert(id.to_owned(), motion::identity(id, &version.manifest));
        }
        Ok(())
    }

    pub(super) async fn read(
        &mut self,
        store: &Store,
        row: &sqlx::sqlite::SqliteRow,
    ) -> Result<Attempt> {
        // Option<String> alone would accept an explicit JSON null as a missing key.
        if row
            .get::<Option<&str>, _>(2)
            .is_some_and(|kind| kind != "text")
        {
            return Err(motion::mismatch());
        }
        let id = row.get::<&str, _>(0);
        let mut attempt: Attempt = serde_json::from_str(row.get(1))?;
        self.load(store, id).await?;
        motion::bind(&mut attempt, id, self.0[id].clone())?;
        Ok(crate::services::benchmarks::analysis::normalize_outcome(
            attempt,
        ))
    }
}

/// SQLite's -> preserves JSON types. Only a missing path returns SQL NULL
/// and permits reconstructing a historical key from the physical version.
pub(super) fn matches_scoring(saved: Option<&str>, key: Option<&str>) -> bool {
    saved.is_none_or(|raw| {
        serde_json::from_str::<String>(raw).is_ok_and(|value| Some(value.as_str()) == key)
    })
}

// Omit absent filters. An OR for a nullable parameter makes SQLite scan
// the whole ledger for every page of 100 known IDs in the run dialog.
pub(super) fn attempt_page(q: &ResultQuery) -> Result<sqlx::QueryBuilder<'_, sqlx::Sqlite>> {
    let mut page = sqlx::QueryBuilder::new(
        "WITH selected AS MATERIALIZED (
            SELECT a.rowid AS attempt_rowid,r.created_at,r.id AS run_id
            FROM attempts a JOIN run_plans r ON r.id=a.run_id WHERE 1",
    );
    if let Some(id) = &q.run_id {
        page.push(" AND a.run_id=").push_bind(id);
    }
    // A present but empty selection matches no rows.
    if let Some(ids) = &q.version_ids {
        page.push(" AND a.version_id IN (SELECT value FROM json_each(")
            .push_bind(serde_json::to_string(ids)?)
            .push("))");
    }
    if let Some(ids) = &q.attempt_ids {
        page.push(" AND a.id IN (SELECT value FROM json_each(")
            .push_bind(serde_json::to_string(ids)?)
            .push("))");
    }
    page.push(" ORDER BY r.created_at DESC,r.id,a.rowid LIMIT ")
        .push_bind(q.limit.unwrap_or(50).min(100))
        .push(" OFFSET ")
        .push_bind(q.offset.unwrap_or(0))
        .push(
            ")
             SELECT a.id,a.run_id,a.version_id,
                json_extract(a.data_json,'$.configuration.modelId'),a.phase,
                json_extract(a.data_json,'$.outcome'),
                json_extract(a.data_json,'$.repetition'),
                json_extract(a.data_json,'$.finishedAt'),
                json_extract(a.data_json,'$.durationMs'),
                json_extract(a.data_json,'$.usage.output'),
                json_extract(a.data_json,'$.usage.cost'),
                COALESCE(a.data_json -> '$.evaluations','[]'),
                json_extract(a.data_json,'$.startedAt'),
                json_extract(a.data_json,'$.resolvedModel'),
                json_extract(a.data_json,'$.configuration'),
                json_extract(a.data_json,'$.usage'),
                json_extract(a.data_json,'$.versionId'),
                a.data_json -> '$.motionScoring'
             FROM selected p JOIN attempts a ON a.rowid=p.attempt_rowid
             ORDER BY p.created_at DESC,p.run_id,p.attempt_rowid",
        );
    Ok(page)
}

impl Store {
    pub async fn list_attempts(&self, q: &ResultQuery) -> Result<Vec<AttemptSummary>> {
        let rows = attempt_page(q)?.build().fetch_all(&self.pool).await?;
        let catalog = self.catalog_entries().await?;
        let mut keys = ScoringKeys::default();
        for row in &rows {
            keys.load(self, row.get(2)).await?;
        }
        rows.into_iter()
            .map(|r| {
                let physical: &str = r.get(2);
                let key = keys.0[physical].as_deref();
                if r.get::<Option<&str>, _>(16) != Some(physical)
                    || !matches_scoring(r.get(17), key)
                {
                    return Err(motion::mismatch());
                }
                let finished_at: Option<i64> = r.get(7);
                let started_at: Option<i64> = r.get(12);
                // Priced as every board, the points and the evidence price it:
                // the catalog's list price of the day, the provider's own
                // figure only where the catalog has none (see `model_catalog`).
                let priced = || {
                    let configuration: Configuration =
                        serde_json::from_str(r.get::<Option<&str>, _>(14)?).ok()?;
                    let usage: TokenUsage =
                        serde_json::from_str(r.get::<Option<&str>, _>(15)?).ok()?;
                    crate::services::benchmarks::model_catalog::attempt_cost(
                        &catalog,
                        &configuration,
                        &usage,
                        finished_at.or(started_at),
                    )
                };
                let cost = priced().or_else(|| r.get::<Option<f64>, _>(10));
                let outcome: Option<&str> = r.get(5);
                let evaluations = serde_json::from_str::<Vec<Evaluation>>(r.get::<&str, _>(11))?;
                let mut summary = AttemptSummary {
                    id: r.get(0),
                    run_id: r.get(1),
                    version_id: r.get(2),
                    model_id: r.get(3),
                    phase: r.get(4),
                    // A dated listing shows each attempt as it stood then.
                    outcome: crate::services::benchmarks::analysis::outcome_as_of(
                        outcome,
                        finished_at,
                        &evaluations,
                        q.as_of,
                    ),
                    score: crate::services::benchmarks::analysis::score_of(
                        (physical, key),
                        outcome,
                        finished_at,
                        &evaluations,
                        q.as_of,
                    ),
                    repetition: r.get::<Option<u32>, _>(6).unwrap_or(0),
                    finished_at,
                    duration_ms: r.get(8),
                    output_tokens: r.get(9),
                    cost,
                    resolved_model: r.get(13),
                };
                if let Some(at) = q.as_of.filter(|at| finished_at.is_none_or(|end| end > *at)) {
                    summary.phase = if started_at.is_some_and(|start| start <= at) {
                        "running"
                    } else {
                        "pending"
                    }
                    .into();
                    summary.finished_at = None;
                    summary.duration_ms = None;
                    summary.output_tokens = None;
                    summary.cost = None;
                    summary.resolved_model = None;
                    summary.score = None;
                }
                if summary.outcome.as_deref() == Some("judged") && summary.score.is_none() {
                    summary.outcome = Some("pending_review".into());
                }
                Ok(summary)
            })
            .collect()
    }

    pub async fn attempt(&self, id: &str) -> Result<Attempt> {
        let row = sqlx::query(
            "SELECT version_id,data_json,json_type(data_json,'$.motionScoring') FROM attempts WHERE id=?
            UNION ALL SELECT a.version_id,s.data_json,json_type(s.data_json,'$.motionScoring') FROM workflow_steps s
            JOIN attempts a ON a.id=s.root_attempt_id WHERE s.attempt_id=? LIMIT 1",
        )
        .bind(id)
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| BenchmarkError::new("evidence_missing", "Attempt not found"))?;
        ScoringKeys::default().read(self, &row).await
    }

    /// Every settled native session and judge session in the store, for
    /// Stats. Only the runs written since the last read are read again; see
    /// `usage_ledger` below.
    pub async fn usage_ledger(&self) -> Result<Vec<UsageLedgerEntry>> {
        let kept = usage_ledger::kept_for(&self.root);
        let mut kept = kept.lock().await;
        if kept.is_empty() {
            usage_ledger::load_cached(&self.pool, &mut kept).await;
        }
        let before = kept.marks();
        // One snapshot for the marks and for every row read under them.
        let mut tx = self.pool.begin().await?;
        let ledger = usage_ledger::read(&mut tx, &mut kept).await?;
        tx.commit().await?;
        if kept.marks() != before {
            usage_ledger::save_cached(&self.pool, &kept).await;
        }
        Ok(ledger)
    }

    /// Adds a pending attempt to a run that already exists.
    #[cfg(test)]
    pub async fn insert_attempt(&self, attempt: &Attempt) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        Self::insert_in_transaction(&mut tx, attempt).await?;
        event(&mut tx, &attempt.run_id, "run_changed").await?;
        tx.commit().await?;
        Ok(())
    }

    async fn insert_in_transaction(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        attempt: &Attempt,
    ) -> Result<()> {
        sqlx::query("INSERT INTO attempts(id,run_id,version_id,configuration_id,repetition,phase,data_json) VALUES(?,?,?,?,?,?,?)")
            .bind(&attempt.id)
            .bind(&attempt.run_id)
            .bind(&attempt.version_id)
            .bind(&attempt.configuration.id)
            .bind(attempt.repetition as i64)
            .bind(&attempt.phase)
            .bind(serde_json::to_string(attempt)?)
            .execute(&mut **tx)
            .await?;
        crate::services::benchmarks::workflow_campaign::check_reserved_versions(
            tx,
            std::slice::from_ref(&attempt.version_id),
            None,
        )
        .await?;
        Ok(())
    }

    /// Sets `superseded` aside and adds `fresh` in its repetition's slot in
    /// one transaction: a replacement the store refuses (a lock that outlasts
    /// the busy timeout, a version a frozen campaign reserved meanwhile)
    /// leaves the try it would replace standing, never a repetition with no
    /// attempt at all.
    pub async fn supersede_and_insert(&self, superseded: &Attempt, fresh: &Attempt) -> Result<()> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        Self::supersede_in_transaction(&mut tx, superseded).await?;
        Self::insert_in_transaction(&mut tx, fresh).await?;
        event(&mut tx, &superseded.run_id, "run_changed").await?;
        tx.commit().await?;
        Ok(())
    }

    /// Saves an attempt that no longer counts and frees its repetition slot
    /// in the run's plan, so a fresh attempt may take that repetition. The
    /// row's slot moves to a value no plan uses; the attempt's own
    /// repetition stays in its data.
    pub async fn supersede_attempt(&self, attempt: &Attempt) -> Result<()> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        Self::supersede_in_transaction(&mut tx, attempt).await?;
        event(&mut tx, &attempt.run_id, "run_changed").await?;
        tx.commit().await?;
        Ok(())
    }

    /// Shared by individual supersession and sealing a sitting. Preserve the
    /// preceding cause in the same transaction, without loading paid evidence.
    pub(in crate::services::benchmarks) async fn supersede_in_transaction(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        attempt: &Attempt,
    ) -> Result<()> {
        Self::require_unheld_in(tx, &attempt.id).await?;
        let previous =
            sqlx::query("SELECT json_extract(data_json,'$.reason'),phase FROM attempts WHERE id=?")
                .bind(&attempt.id)
                .fetch_optional(&mut **tx)
                .await?
                .ok_or_else(|| BenchmarkError::new("evidence_missing", "Attempt not found"))?;
        diagnostics::capture_reason(tx, attempt, previous.get(0), previous.get(1)).await?;
        sqlx::query("UPDATE attempts SET phase=?,data_json=json_set(data_json,'$.phase',?,'$.outcome',?,'$.reason',?,'$.finishedAt',?),repetition=-rowid WHERE id=?")
            .bind(&attempt.phase)
            .bind(&attempt.phase)
            .bind(&attempt.outcome)
            .bind(&attempt.reason)
            .bind(attempt.finished_at)
            .bind(&attempt.id)
            .execute(&mut **tx)
            .await?;
        Ok(())
    }

    /// The mean native time, in milliseconds, of the measured turns of each
    /// of `versions` in every run that timed one: `(version, run, mean)`. A
    /// turn that was cancelled or broke off says nothing of how long its case
    /// lasts.
    pub async fn turn_times(&self, versions: &[String]) -> Result<Vec<(String, String, f64)>> {
        Ok(sqlx::query_as(
            "SELECT version_id,run_id,AVG(json_extract(data_json,'$.nativeExecutionMs')) AS mean FROM attempts WHERE version_id IN (SELECT value FROM json_each(?)) AND phase='terminal' AND json_extract(data_json,'$.outcome') IN (SELECT value FROM json_each(?)) GROUP BY version_id,run_id HAVING mean>0",
        )
        .bind(serde_json::to_string(versions)?)
        .bind(serde_json::to_string(
            &crate::services::benchmarks::analysis::QUALITY_OUTCOMES,
        )?)
        .fetch_all(&self.pool)
        .await?)
    }

    pub async fn save_attempt(&self, attempt: &Attempt) -> Result<()> {
        self.save_attempt_inner(attempt, false).await
    }

    /// Only Resume may commit a reconstructed answer and release its exact
    /// digest together. A conflicting receipt or a review hold stays blocked.
    pub(in crate::services::benchmarks) async fn save_verified_attempt(
        &self,
        attempt: &Attempt,
    ) -> Result<()> {
        self.save_attempt_inner(attempt, true).await
    }

    async fn save_attempt_inner(&self, attempt: &Attempt, verified: bool) -> Result<()> {
        // Timing belongs to the stored attempt, not a possibly stale flight copy.
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        if verified {
            let released = sqlx::query(
                "DELETE FROM attempt_evidence_holds WHERE attempt_id=?1 AND kind='seal'
                 AND evidence_hash=?2 AND EXISTS(SELECT 1 FROM attempts
                 WHERE id=?1 AND run_id=?3 AND version_id=?4 AND json_extract(data_json,'$.evidenceHash')=?2)"
            ).bind(&attempt.id).bind(&attempt.evidence_hash).bind(&attempt.run_id).bind(&attempt.version_id)
             .execute(&mut *tx).await?;
            if released.rows_affected() != 1 {
                return Err(held_error());
            }
        } else {
            Self::require_unheld_in(&mut tx, &attempt.id).await?;
        }
        let previous = sqlx::query(
            "SELECT json_extract(data_json,'$.activity'),json_extract(data_json,'$.reason'),phase FROM attempts WHERE id=? UNION ALL SELECT json_extract(data_json,'$.activity'),json_extract(data_json,'$.reason'),phase FROM workflow_steps WHERE attempt_id=? LIMIT 1"
        ).bind(&attempt.id).bind(&attempt.id).fetch_optional(&mut *tx).await?
            .ok_or_else(|| BenchmarkError::new("evidence_missing", "Attempt not found"))?;
        diagnostics::capture_reason(&mut tx, attempt, previous.get(1), previous.get(2)).await?;
        let mut attempt = attempt.clone();
        attempt.activity = previous
            .get::<Option<String>, _>(0)
            .map(|value| serde_json::from_str(&value))
            .transpose()?;
        let state: String = sqlx::query_scalar("SELECT state FROM run_plans WHERE id=?")
            .bind(&attempt.run_id)
            .fetch_one(&mut *tx)
            .await?;
        let kind = crate::services::benchmarks::activity::kind(&attempt, &state);
        crate::services::benchmarks::activity::record(&mut attempt.activity, kind, now());
        let changed = sqlx::query("UPDATE attempts SET phase=?,data_json=? WHERE id=?")
            .bind(&attempt.phase)
            .bind(serde_json::to_string(&attempt)?)
            .bind(&attempt.id)
            .execute(&mut *tx)
            .await?
            .rows_affected();
        if changed == 0 {
            let changed =
                sqlx::query("UPDATE workflow_steps SET phase=?,data_json=? WHERE attempt_id=?")
                    .bind(&attempt.phase)
                    .bind(serde_json::to_string(&attempt)?)
                    .bind(&attempt.id)
                    .execute(&mut *tx)
                    .await?
                    .rows_affected();
            if changed == 0 {
                return Err(BenchmarkError::new("evidence_missing", "Attempt not found"));
            }
        }
        if let Some(kind) = crate::services::benchmarks::runner::legacy_hold(&attempt) {
            sqlx::query(
                "INSERT INTO attempt_evidence_holds(attempt_id,kind,evidence_hash)
                SELECT id,?,? FROM attempts WHERE id=? AND EXISTS(SELECT 1 FROM run_plans
                WHERE id=? AND json_extract(request_json,'$.judgePolicy')='frozen_when_declared')",
            )
            .bind(kind)
            .bind(&attempt.evidence_hash)
            .bind(&attempt.id)
            .bind(&attempt.run_id)
            .execute(&mut *tx)
            .await?;
        }
        event(&mut tx, &attempt.run_id, "attempt_changed").await?;
        tx.commit().await?;
        Ok(())
    }
}

/// The usage ledger, kept between reads.
///
/// Stats shows every settled session the store holds, and the app reads the
/// ledger on start and every five minutes, Stats open or not. Read whole, it
/// parses the JSON record of every attempt twice, and each record carries its
/// answer and evidence: on the 5 GB store of 2026-11-25 a read took a median
/// of 4.4 s (2.8 s and 1.6 s for its two statements, 272 reads in two days of
/// the app log) to find a few new rows (bug hunt of 2026-11-25, A-8).
///
/// A run's rows change only when one of its attempts or workflow steps does,
/// and every such write commits a `benchmark_events` row naming the run in
/// the same transaction (see `store::event`; a step's attempt carries its
/// root's run). SQLite has one writer, so the events a read's snapshot shows
/// are exactly those up to the newest one in it. A read after the first
/// therefore reads again only the runs an event named since the read before,
/// through the `(run_id, phase)` index, and takes the other runs' rows from
/// memory; it returns the rows a whole read returns, in the same order. An
/// attempt or step a writer added without an event is found by its rowid as
/// well. A store whose newest event or attempt went back (another database
/// under the same folder) is read whole again.
mod usage_ledger {
    use super::*;
    use sqlx::SqliteConnection;
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex, OnceLock};

    /// How far a read saw: the newest event, attempt and workflow step in its
    /// snapshot.
    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    pub(super) struct Marks {
        event: i64,
        attempt: i64,
        step: i64,
    }

    /// The rows of one run.
    #[derive(Default, serde::Serialize, serde::Deserialize)]
    struct RunRows {
        native: Vec<UsageLedgerEntry>,
        /// Judge sessions, each with the rowid of the attempt that holds the
        /// evaluation and its place among that attempt's evaluations: the
        /// order a whole read finds them in.
        judged: Vec<(i64, i64, UsageLedgerEntry)>,
    }

    /// The rows of every run the last read saw, and how far it saw.
    #[derive(Default)]
    pub(super) struct Kept {
        marks: Option<Marks>,
        runs: HashMap<String, RunRows>,
    }

    const CACHE_VERSION: i64 = 1;

    impl Kept {
        pub(super) fn is_empty(&self) -> bool {
            self.marks.is_none()
        }

        pub(super) fn marks(&self) -> Option<Marks> {
            self.marks
        }
    }

    pub(super) async fn load_cached(pool: &SqlitePool, kept: &mut Kept) {
        let row = sqlx::query(
            "SELECT event_mark, attempt_mark, step_mark, runs_json FROM usage_ledger_cache WHERE version = ?",
        )
        .bind(CACHE_VERSION)
        .fetch_optional(pool)
        .await;
        let Ok(Some(row)) = row else {
            return;
        };
        let runs_json: String = row.get(3);
        let Ok(runs) = serde_json::from_str::<HashMap<String, RunRows>>(&runs_json) else {
            return;
        };
        kept.marks = Some(Marks {
            event: row.get(0),
            attempt: row.get(1),
            step: row.get(2),
        });
        kept.runs = runs;
    }

    pub(super) async fn save_cached(pool: &SqlitePool, kept: &Kept) {
        let Some(marks) = kept.marks else {
            return;
        };
        let Ok(runs_json) = serde_json::to_string(&kept.runs) else {
            return;
        };
        let _ = sqlx::query(
            "INSERT INTO usage_ledger_cache(version, event_mark, attempt_mark, step_mark, runs_json)
             VALUES(?, ?, ?, ?, ?)
             ON CONFLICT(version) DO UPDATE SET
               event_mark = excluded.event_mark,
               attempt_mark = excluded.attempt_mark,
               step_mark = excluded.step_mark,
               runs_json = excluded.runs_json",
        )
        .bind(CACHE_VERSION)
        .bind(marks.event)
        .bind(marks.attempt)
        .bind(marks.step)
        .bind(runs_json)
        .execute(pool)
        .await;
    }

    /// The ledger kept for the store in `root`. It lives here, by folder,
    /// rather than on `Store` (store.rs), which this change leaves alone;
    /// every `Store` opened on a folder reads the one database there.
    pub(super) fn kept_for(root: &Path) -> Arc<tokio::sync::Mutex<Kept>> {
        static KEPT: OnceLock<Mutex<HashMap<PathBuf, Arc<tokio::sync::Mutex<Kept>>>>> =
            OnceLock::new();
        // Nothing panics while the map is locked, so a poisoned lock still
        // guards a whole map.
        KEPT.get_or_init(Default::default)
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .entry(root.to_path_buf())
            .or_default()
            .clone()
    }

    const MARKS: &str = "SELECT (SELECT COALESCE(MAX(sequence),0) FROM benchmark_events),(SELECT COALESCE(MAX(rowid),0) FROM attempts),(SELECT COALESCE(MAX(rowid),0) FROM workflow_steps)";

    /// The runs named by an event after `?1` up to `?2`, and the runs of the
    /// attempts and steps added after `?3` and `?5` up to `?4` and `?6`.
    const CHANGED_RUNS: &str = "SELECT entity_id FROM benchmark_events WHERE sequence>?1 AND sequence<=?2 UNION SELECT run_id FROM attempts WHERE rowid>?3 AND rowid<=?4 UNION SELECT r.run_id FROM workflow_steps s JOIN attempts r ON r.id=s.root_attempt_id WHERE s.rowid>?5 AND s.rowid<=?6";

    // Each native prompt owns its own session. Workflow roots aggregate these
    // children for benchmark quality, but must not count them twice in Stats.
    // A rendering awaiting its panel has already paid for its generation.
    // Every row names its run; a step's run is its root's.
    const NATIVE_ALL: &str = "WITH native_attempts AS (SELECT a.run_id,a.id,a.phase,a.data_json FROM attempts a WHERE COALESCE(json_array_length(a.data_json,'$.workflowSteps'),0)=0 AND NOT EXISTS(SELECT 1 FROM workflow_steps s WHERE s.root_attempt_id=a.id) UNION ALL SELECT r.run_id,s.attempt_id AS id,s.phase,s.data_json FROM workflow_steps s JOIN attempts r ON r.id=s.root_attempt_id) SELECT run_id,id,json_extract(data_json,'$.sessionId'),json_extract(data_json,'$.configuration.providerId'),COALESCE(json_extract(data_json,'$.observed.modelId'),json_extract(data_json,'$.configuration.modelId')),json_extract(data_json,'$.observed.effort'),json_extract(data_json,'$.usage.input'),json_extract(data_json,'$.usage.output'),json_extract(data_json,'$.usage.cacheRead'),json_extract(data_json,'$.usage.cacheWrite'),json_extract(data_json,'$.usage.cost'),json_extract(data_json,'$.durationMs'),json_extract(data_json,'$.finishedAt') FROM native_attempts WHERE phase IN ('terminal','awaiting_judges') AND json_extract(data_json,'$.sessionId') IS NOT NULL AND json_extract(data_json,'$.evidenceHash') IS NOT NULL AND json_extract(data_json,'$.finishedAt') IS NOT NULL ORDER BY json_extract(data_json,'$.finishedAt'),id";

    /// `NATIVE_ALL` for the runs in the JSON array `?1`. Its outer filter on
    /// the phase, repeated on the attempts, lets the `(run_id, phase)` index
    /// find them.
    const NATIVE_OF_RUNS: &str = "WITH native_attempts AS (SELECT a.run_id,a.id,a.phase,a.data_json FROM attempts a WHERE a.run_id IN (SELECT value FROM json_each(?1)) AND a.phase IN ('terminal','awaiting_judges') AND COALESCE(json_array_length(a.data_json,'$.workflowSteps'),0)=0 AND NOT EXISTS(SELECT 1 FROM workflow_steps s WHERE s.root_attempt_id=a.id) UNION ALL SELECT r.run_id,s.attempt_id AS id,s.phase,s.data_json FROM attempts r JOIN workflow_steps s ON s.root_attempt_id=r.id WHERE r.run_id IN (SELECT value FROM json_each(?1))) SELECT run_id,id,json_extract(data_json,'$.sessionId'),json_extract(data_json,'$.configuration.providerId'),COALESCE(json_extract(data_json,'$.observed.modelId'),json_extract(data_json,'$.configuration.modelId')),json_extract(data_json,'$.observed.effort'),json_extract(data_json,'$.usage.input'),json_extract(data_json,'$.usage.output'),json_extract(data_json,'$.usage.cacheRead'),json_extract(data_json,'$.usage.cacheWrite'),json_extract(data_json,'$.usage.cost'),json_extract(data_json,'$.durationMs'),json_extract(data_json,'$.finishedAt') FROM native_attempts WHERE phase IN ('terminal','awaiting_judges') AND json_extract(data_json,'$.sessionId') IS NOT NULL AND json_extract(data_json,'$.evidenceHash') IS NOT NULL AND json_extract(data_json,'$.finishedAt') IS NOT NULL ORDER BY json_extract(data_json,'$.finishedAt'),id";

    /// Every judge's evaluation of a settled attempt.
    const JUDGED_ALL: &str = "SELECT a.run_id,a.rowid,e.key,e.value FROM attempts a,json_each(a.data_json,'$.evaluations') e WHERE a.phase IN ('terminal','awaiting_judges') AND json_extract(e.value,'$.provenance') IN ('judge','judge_failure') AND json_extract(e.value,'$.details.sessionId') IS NOT NULL";

    /// `JUDGED_ALL` for the runs in the JSON array `?1`.
    const JUDGED_OF_RUNS: &str = "SELECT a.run_id,a.rowid,e.key,e.value FROM attempts a,json_each(a.data_json,'$.evaluations') e WHERE a.run_id IN (SELECT value FROM json_each(?1)) AND a.phase IN ('terminal','awaiting_judges') AND json_extract(e.value,'$.provenance') IN ('judge','judge_failure') AND json_extract(e.value,'$.details.sessionId') IS NOT NULL";

    /// The ledger as the snapshot `connection` reads in shows it, reading
    /// again only what changed since `kept`, which then holds this read.
    pub(super) async fn read(
        connection: &mut SqliteConnection,
        kept: &mut Kept,
    ) -> Result<Vec<UsageLedgerEntry>> {
        let row = sqlx::query(MARKS).fetch_one(&mut *connection).await?;
        let marks = Marks {
            event: row.get(0),
            attempt: row.get(1),
            step: row.get(2),
        };
        // Events are only added and attempts never deleted: fewer of either
        // is another database, read whole. Steps are deleted when unstarted
        // work is prepared afresh, and an event names that run.
        let seen = kept
            .marks
            .filter(|seen| seen.event <= marks.event && seen.attempt <= marks.attempt);
        match seen {
            None => kept.runs = rows(connection, None).await?,
            Some(seen) if seen != marks => {
                let changed: Vec<String> = sqlx::query_scalar(CHANGED_RUNS)
                    .bind(seen.event)
                    .bind(marks.event)
                    .bind(seen.attempt)
                    .bind(marks.attempt)
                    .bind(seen.step)
                    .bind(marks.step)
                    .fetch_all(&mut *connection)
                    .await?;
                if !changed.is_empty() {
                    let mut fresh = rows(connection, Some(&changed)).await?;
                    for run in changed {
                        match fresh.remove(&run) {
                            Some(rows) => kept.runs.insert(run, rows),
                            None => kept.runs.remove(&run),
                        };
                    }
                }
            }
            Some(_) => {}
        }
        kept.marks = Some(marks);
        Ok(ledger(&kept.runs))
    }

    fn combine_cache_tokens(read: Option<u64>, write: Option<u64>) -> Option<u64> {
        match (read, write) {
            (None, None) => None,
            (read, write) => Some(read.unwrap_or(0).saturating_add(write.unwrap_or(0))),
        }
    }

    /// The rows of every run, or of the runs in `runs`, by run.
    async fn rows(
        connection: &mut SqliteConnection,
        runs: Option<&[String]>,
    ) -> Result<HashMap<String, RunRows>> {
        let runs = runs.map(serde_json::to_string).transpose()?;
        let mut by_run: HashMap<String, RunRows> = HashMap::new();
        let native = match &runs {
            None => sqlx::query(NATIVE_ALL),
            Some(runs) => sqlx::query(NATIVE_OF_RUNS).bind(runs),
        }
        .fetch_all(&mut *connection)
        .await?;
        for r in native {
            let cache_read = r
                .get::<Option<i64>, _>(8)
                .and_then(|v| u64::try_from(v).ok());
            let cache_write = r
                .get::<Option<i64>, _>(9)
                .and_then(|v| u64::try_from(v).ok());
            by_run
                .entry(r.get(0))
                .or_default()
                .native
                .push(UsageLedgerEntry {
                    attempt_id: r.get(1),
                    session_id: r.get(2),
                    provider_id: r.get(3),
                    model_id: r.get(4),
                    effort: r.get(5),
                    input_tokens: r.get::<Option<i64>, _>(6).map(|v| v as u64),
                    output_tokens: r.get::<Option<i64>, _>(7).map(|v| v as u64),
                    cache_tokens: combine_cache_tokens(cache_read, cache_write),
                    cost_usd: r.get(10),
                    duration_ms: r.get::<Option<i64>, _>(11).map(|v| v as u64),
                    finished_at: r.get(12),
                });
        }
        let judged = match &runs {
            None => sqlx::query(JUDGED_ALL),
            Some(runs) => sqlx::query(JUDGED_OF_RUNS).bind(runs),
        }
        .fetch_all(&mut *connection)
        .await?;
        for r in judged {
            let evaluation: Evaluation = serde_json::from_str(r.get::<&str, _>(3))?;
            if let (Some(judge), Some(usage), Some(details)) =
                (evaluation.judge, evaluation.usage, evaluation.details)
            {
                let entry = UsageLedgerEntry {
                    attempt_id: evaluation.id,
                    session_id: details["sessionId"].as_str().unwrap_or_default().into(),
                    provider_id: judge.provider_id,
                    model_id: judge.model_id,
                    effort: judge.effort,
                    input_tokens: usage.input,
                    output_tokens: usage.output,
                    cache_tokens: combine_cache_tokens(usage.cache_read, usage.cache_write),
                    cost_usd: usage.cost,
                    duration_ms: details["durationMs"].as_u64(),
                    finished_at: evaluation.created_at,
                };
                by_run
                    .entry(r.get(0))
                    .or_default()
                    .judged
                    .push((r.get(1), r.get(2), entry));
            }
        }
        Ok(by_run)
    }

    /// The rows of `runs` in the order a whole read gives them: the native
    /// sessions by finish time and id, then the judge sessions as found,
    /// then all of them sorted by finish time and id, ties kept in that order.
    fn ledger(runs: &HashMap<String, RunRows>) -> Vec<UsageLedgerEntry> {
        let mut native: Vec<&UsageLedgerEntry> =
            runs.values().flat_map(|run| &run.native).collect();
        native.sort_by(|a, b| (a.finished_at, &a.attempt_id).cmp(&(b.finished_at, &b.attempt_id)));
        let mut judged: Vec<&(i64, i64, UsageLedgerEntry)> =
            runs.values().flat_map(|run| &run.judged).collect();
        judged.sort_by_key(|judged| (judged.0, judged.1));
        let mut ledger: Vec<UsageLedgerEntry> = native
            .into_iter()
            .cloned()
            .chain(judged.into_iter().map(|judged| judged.2.clone()))
            .collect();
        ledger.sort_by_key(|entry| (entry.finished_at, entry.attempt_id.clone()));
        ledger
    }
}

#[cfg(test)]
mod usage_ledger_tests {
    use super::*;
    use serde_json::{json, Value};

    async fn kept_ledger(store: &Store) -> Vec<Value> {
        let ledger = store.usage_ledger().await.unwrap();
        ledger
            .iter()
            .map(|e| serde_json::to_value(e).unwrap())
            .collect()
    }

    /// The ledger read whole, as every read was before it was kept.
    async fn whole_ledger(store: &Store) -> Vec<Value> {
        let mut connection = store.pool.acquire().await.unwrap();
        let mut nothing_kept = usage_ledger::Kept::default();
        let ledger = usage_ledger::read(&mut connection, &mut nothing_kept)
            .await
            .unwrap();
        ledger
            .iter()
            .map(|e| serde_json::to_value(e).unwrap())
            .collect()
    }

    fn ids(ledger: &[Value]) -> Vec<&str> {
        ledger
            .iter()
            .map(|e| e["attemptId"].as_str().unwrap())
            .collect()
    }

    fn input_of(ledger: &[Value], id: &str) -> Option<u64> {
        ledger
            .iter()
            .find(|e| e["attemptId"] == id)
            .and_then(|e| e["inputTokens"].as_u64())
    }

    /// What a store write commits with every attempt it writes.
    async fn name_run(store: &Store, run: &str) {
        sqlx::query(
            "INSERT INTO benchmark_events(entity_id,kind,created_at) VALUES(?,'attempt_changed',0)",
        )
        .bind(run)
        .execute(&store.pool)
        .await
        .unwrap();
    }

    async fn insert_settled(store: &Store, attempt: &Value) {
        let id = attempt["id"].as_str().unwrap();
        sqlx::query("INSERT INTO attempts(id,run_id,version_id,configuration_id,repetition,phase,data_json) VALUES(?,?,?,?,0,'terminal',?)")
            .bind(id)
            .bind(attempt["runId"].as_str().unwrap())
            .bind(attempt["versionId"].as_str().unwrap())
            .bind(id)
            .bind(attempt.to_string())
            .execute(&store.pool)
            .await
            .unwrap();
    }

    /// The ledger is kept between reads: a read reads again only the runs
    /// written since the one before, and returns what a whole read returns
    /// (bug hunt of 2026-11-25, A-8).
    #[tokio::test]
    async fn the_usage_ledger_reads_again_only_the_runs_written_since() {
        let dir = crate::test_support::TempRoot::new();
        let store = Store::open(dir.path()).await.unwrap();
        dir.register(&store.pool);
        let draft = crate::services::benchmarks::seeds::definitions().remove(0);
        let definition = store.save_draft(None, None, draft).await.unwrap();
        let version = store.publish(&definition.id, 1).await.unwrap();
        let config = json!({"id":"c","providerId":"claude-acp","accountId":"account","modelId":"sonnet","effort":null,"fastMode":null,"billingMode":"subscription","executionProfile":"native_text","inventoryRevision":"v1"});
        let judge = json!({"id":"j","providerId":"claude-acp","accountId":"account","modelId":"haiku","effort":"low","fastMode":null,"billingMode":"subscription","executionProfile":"native_text","inventoryRevision":"v1"});
        for run in ["one", "two"] {
            sqlx::query("INSERT INTO run_plans(id,request_key,state,revision,created_at,updated_at,request_json) VALUES(?,?,'running',1,0,0,'{}')")
                .bind(run).bind(run).execute(&store.pool).await.unwrap();
        }
        let settled = |id: &str, run: &str, input: u64, finished_at: i64, evaluations: Value| json!({"id":id,"runId":run,"versionId":version.id,"configuration":config,"repetition":0,"phase":"terminal","outcome":"completed","sessionId":format!("session-{id}"),"observed":config,"finishedAt":finished_at,"durationMs":10,"evidenceHash":"sealed","usage":{"input":input,"output":1,"cacheRead":100,"cacheWrite":25,"schema":"native"},"evaluations":evaluations,"eventCursor":0,"workflowSteps":[]});
        let vote = json!([{"id":"vote","evaluatorRevision":"1","verdict":"judged","score":0.7,"reason":"ok","createdAt":150,"provenance":"judge","artifacts":[],"details":{"sessionId":"judge-1","durationMs":40},"judge":judge,"usage":{"schema":"native","input":7,"output":3,"cacheRead":40,"cacheWrite":10,"cost":0.01}}]);
        insert_settled(&store, &settled("a1", "one", 5, 100, vote)).await;
        insert_settled(&store, &settled("b1", "two", 7, 90, json!([]))).await;
        name_run(&store, "one").await;
        name_run(&store, "two").await;

        let first = kept_ledger(&store).await;
        assert_eq!(ids(&first), ["b1", "a1", "vote"]);
        assert_eq!(first, whole_ledger(&store).await);
        let cache_of = |ledger: &[Value], id: &str| {
            ledger
                .iter()
                .find(|e| e["attemptId"] == id)
                .and_then(|e| e["cacheTokens"].as_u64())
        };
        assert_eq!(cache_of(&first, "a1"), Some(125));
        assert_eq!(cache_of(&first, "vote"), Some(50));

        // Run one written around the store, without the event every store
        // write commits: it is not read again, so the kept row stands.
        sqlx::query(
            "UPDATE attempts SET data_json=json_set(data_json,'$.usage.input',99) WHERE id='a1'",
        )
        .execute(&store.pool)
        .await
        .unwrap();
        assert_eq!(input_of(&kept_ledger(&store).await, "a1"), Some(5));
        assert_eq!(input_of(&whole_ledger(&store).await, "a1"), Some(99));
        // The event naming run one: it is read again.
        name_run(&store, "one").await;
        let named = kept_ledger(&store).await;
        assert_eq!(input_of(&named, "a1"), Some(99));
        assert_eq!(named, whole_ledger(&store).await);

        // An attempt added without an event is found by its rowid.
        insert_settled(&store, &settled("b2", "two", 3, 95, json!([]))).await;
        let added = kept_ledger(&store).await;
        assert_eq!(ids(&added), ["b1", "b2", "a1", "vote"]);
        assert_eq!(added, whole_ledger(&store).await);

        // A workflow step under a1: the root no longer counts, its step does.
        sqlx::query("INSERT INTO workflow_steps(attempt_id,root_attempt_id,step_index,step_id,entry_state_hash,entry_state_json,prompt,phase,data_json) VALUES('a1-step','a1',0,'a1-step','hash','{}','prompt','terminal',?)")
            .bind(settled("a1-step", "one", 4, 120, json!([])).to_string())
            .execute(&store.pool).await.unwrap();
        name_run(&store, "one").await;
        let stepped = kept_ledger(&store).await;
        assert_eq!(ids(&stepped), ["b1", "b2", "a1-step", "vote"]);
        assert_eq!(stepped, whole_ledger(&store).await);
        // Nothing written since: the same rows again.
        assert_eq!(kept_ledger(&store).await, stepped);

        // Simulating a fresh process start: hydrating a blank `Kept` from
        // `usage_ledger_cache` reproduces `stepped` without a full rescan.
        let mut restarted_kept = usage_ledger::Kept::default();
        usage_ledger::load_cached(&store.pool, &mut restarted_kept).await;
        assert!(!restarted_kept.is_empty());
        let mut connection = store.pool.acquire().await.unwrap();
        let from_cache = usage_ledger::read(&mut connection, &mut restarted_kept)
            .await
            .unwrap()
            .iter()
            .map(|e| serde_json::to_value(e).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(from_cache, stepped);
        drop(connection);
        dir.close().await;
    }
}
