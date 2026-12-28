//! Retroactive corrections to published versions. Archive and publication
//! remain catalog operations. Only a cold owner can discard every report:
//! the running service may still have reports in memory or in flight.
use super::{event, now, BenchmarkError, Result, Store};
use crate::services::benchmarks::{fixtures, learned, owner, workflow_campaign};
use futures_util::TryStreamExt;
use serde::{Deserialize, Serialize};
use sqlx::{sqlite::SqliteConnectOptions, Connection, Row, Sqlite, SqliteConnection, Transaction};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};

impl Store {
    /// Independent of report date. Always read physical IDs before carrying.
    pub async fn excluded_version_ids(&self) -> Result<BTreeSet<String>> {
        Ok(sqlx::query_scalar(
            "SELECT version_id FROM benchmark_version_exclusions WHERE lifted_at IS NULL",
        )
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .collect())
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ExclusionBatch {
    pub id: String,
    pub action: Action,
    pub entries: Vec<Entry>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub enum Action {
    Exclude,
    /// May lift a subset, but never a later exclusion of the same version.
    Lift {
        original: String,
    },
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Entry {
    pub version_id: String,
    pub definition_id: String,
    pub expected_head: String,
    pub expected_revision: i64,
    pub expected_archived: bool,
    pub content_hash: String,
    pub reason: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub version_ids: BTreeSet<String>,
    pub already_applied: bool,
}

pub struct OfflineExclusions {
    root: PathBuf,
    _owner: std::fs::File,
}

fn invalid(message: impl Into<String>) -> BenchmarkError {
    BenchmarkError::new("validation", message)
}

impl OfflineExclusions {
    /// Claim the same folder as the app without initializing the store.
    pub fn open(root: &Path) -> Result<Self> {
        if !root.join("benchmarks.db").is_file() {
            return Err(invalid("An existing benchmark store is required"));
        }
        Ok(Self {
            root: root.to_owned(),
            _owner: owner::claim(root)?,
        })
    }

    pub async fn preview(&self, batch: &ExclusionBatch) -> Result<Preview> {
        // A checkpointed cold WAL database needs no new -wal or -shm files.
        // Never ignore an existing WAL or rollback journal.
        let cold = !self.root.join("benchmarks.db-wal").try_exists()?
            && !self.root.join("benchmarks.db-journal").try_exists()?;
        let options = SqliteConnectOptions::new()
            .filename(self.root.join("benchmarks.db"))
            .read_only(true)
            .immutable(cold)
            .pragma("query_only", "ON");
        let mut connection = SqliteConnection::connect_with(&options).await?;
        let mut tx = connection.begin().await?;
        let (preview, _) = self.check(&mut tx, batch).await?;
        tx.rollback().await?;
        connection.close().await?;
        Ok(preview)
    }

    /// Recheck under the write lock. Returns false for an exact retry.
    pub async fn apply(&mut self, batch: &ExclusionBatch) -> Result<bool> {
        // Reject stale requests before even a schema upgrade can reach disk.
        self.preview(batch).await?;
        let options = SqliteConnectOptions::new()
            .filename(self.root.join("benchmarks.db"))
            .foreign_keys(true)
            .busy_timeout(super::BUSY_TIMEOUT);
        let mut connection = SqliteConnection::connect_with(&options).await?;
        sqlx::migrate!("./migrations_benchmarks")
            .run(&mut connection)
            .await
            .map_err(|e| BenchmarkError::new("storage_unavailable", e.to_string()))?;
        let mut tx = connection.begin_with("BEGIN IMMEDIATE").await?;
        let (preview, request) = self.check(&mut tx, batch).await?;
        if preview.already_applied {
            tx.rollback().await?;
            return Ok(false);
        }
        let at = now();
        sqlx::query(
            "INSERT INTO benchmark_exclusion_batches(id,request_json,recorded_at) VALUES(?,?,?)",
        )
        .bind(&batch.id)
        .bind(request)
        .bind(at)
        .execute(&mut *tx)
        .await?;
        for entry in &batch.entries {
            let kind = match &batch.action {
                Action::Exclude => {
                    sqlx::query(
                        "INSERT INTO benchmark_version_exclusions
                         (batch_id,version_id,content_hash,reason,recorded_at) VALUES(?,?,?,?,?)",
                    )
                    .bind(&batch.id)
                    .bind(&entry.version_id)
                    .bind(&entry.content_hash)
                    .bind(&entry.reason)
                    .bind(at)
                    .execute(&mut *tx)
                    .await?;
                    "version_excluded"
                }
                Action::Lift { original } => {
                    let changed = sqlx::query(
                        "UPDATE benchmark_version_exclusions SET lift_batch_id=?,lifted_at=?,lift_reason=?
                         WHERE batch_id=? AND version_id=? AND content_hash=? AND lifted_at IS NULL",
                    )
                    .bind(&batch.id)
                    .bind(at)
                    .bind(&entry.reason)
                    .bind(original)
                    .bind(&entry.version_id)
                    .bind(&entry.content_hash)
                    .execute(&mut *tx)
                    .await?;
                    if changed.rows_affected() != 1 {
                        return Err(invalid("The exclusion to lift changed"));
                    }
                    "version_exclusion_lifted"
                }
            };
            event(&mut tx, &entry.version_id, kind).await?;
        }
        rebuild_artifacts(&mut tx).await?;
        // Store::open creates this cache outside the migration history.
        if table_exists(&mut tx, "report_cache").await? {
            sqlx::query("DELETE FROM report_cache")
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(true)
    }

    async fn check(
        &self,
        tx: &mut Transaction<'_, Sqlite>,
        batch: &ExclusionBatch,
    ) -> Result<(Preview, String)> {
        if batch.id.trim().is_empty() || batch.id.trim() != batch.id || batch.entries.is_empty() {
            return Err(invalid(
                "Provide a stable batch ID and at least one version",
            ));
        }
        let mut canonical = batch.clone();
        canonical
            .entries
            .sort_unstable_by(|a, b| a.version_id.cmp(&b.version_id));
        let request = serde_json::to_string(&canonical)?;
        let journal = table_exists(tx, "benchmark_version_exclusions").await?;
        let previous: Option<String> = if journal {
            sqlx::query_scalar("SELECT request_json FROM benchmark_exclusion_batches WHERE id=?")
                .bind(&batch.id)
                .fetch_optional(&mut **tx)
                .await?
        } else {
            None
        };
        if previous.as_ref().is_some_and(|saved| saved != &request) {
            return Err(invalid("Batch ID already identifies a different request"));
        }
        let already_applied = previous.is_some();
        let mut version_ids = BTreeSet::new();
        for entry in &canonical.entries {
            if entry.reason.trim().is_empty() || !version_ids.insert(entry.version_id.clone()) {
                return Err(invalid("Each version needs one entry and a reason"));
            }
            let id = &entry.version_id;
            let active: Option<(String, String)> = if journal {
                sqlx::query_as(
                    "SELECT batch_id,content_hash FROM benchmark_version_exclusions
                     WHERE version_id=? AND lifted_at IS NULL",
                )
                .bind(id)
                .fetch_optional(&mut **tx)
                .await?
            } else {
                None
            };
            let expected = match (&batch.action, already_applied) {
                (Action::Exclude, false) | (Action::Lift { .. }, true) => None,
                (Action::Exclude, true) => Some(&batch.id),
                (Action::Lift { original }, false) => Some(original),
            };
            if active.as_ref().map(|(key, hash)| (key, hash))
                != expected.map(|key| (key, &entry.content_hash))
            {
                return Err(invalid(format!("Exclusion changed for {id}")));
            }
            if let (Action::Lift { original }, true) = (&batch.action, already_applied) {
                let lifted: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM benchmark_version_exclusions e
                     WHERE batch_id=? AND version_id=? AND content_hash=?
                     AND lift_batch_id=? AND lifted_at IS NOT NULL
                     AND NOT EXISTS (SELECT 1 FROM benchmark_version_exclusions newer
                         WHERE newer.version_id=e.version_id AND newer.rowid>e.rowid))",
                )
                .bind(original)
                .bind(id)
                .bind(&entry.content_hash)
                .bind(&batch.id)
                .fetch_one(&mut **tx)
                .await?;
                if !lifted {
                    return Err(invalid(format!("Lift changed for {id}")));
                }
            }
        }
        let preview = Preview {
            version_ids,
            already_applied,
        };
        if already_applied {
            return Ok((preview, request));
        }
        for entry in &canonical.entries {
            let id = &entry.version_id;
            let row = sqlx::query(
                "SELECT d.revision,d.archived,v.content_hash,v.manifest_json
                 FROM benchmark_versions v JOIN benchmark_definitions d ON d.id=v.definition_id
                 WHERE v.id=? AND d.id=?",
            )
            .bind(id)
            .bind(&entry.definition_id)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or_else(|| {
                invalid(format!(
                    "Version does not belong to the expected definition: {id}"
                ))
            })?;
            let heads: Vec<String> = sqlx::query_scalar(
                "SELECT id FROM benchmark_versions WHERE definition_id=?
                 AND published_at=(SELECT MAX(published_at) FROM benchmark_versions WHERE definition_id=?)",
            ).bind(&entry.definition_id).bind(&entry.definition_id).fetch_all(&mut **tx).await?;
            if heads.as_slice() != std::slice::from_ref(&entry.expected_head)
                || row.try_get::<i64, _>("revision")? != entry.expected_revision
                || row.try_get::<i64, _>("archived")? != i64::from(entry.expected_archived)
                || row.try_get::<&str, _>("content_hash")? != entry.content_hash
            {
                return Err(invalid(format!(
                    "Catalog state or content hash changed for {id}"
                )));
            }
            if !entry.expected_archived && id == &entry.expected_head {
                return Err(invalid(format!(
                    "Archive or supersede the current version first: {id}"
                )));
            }
            let manifest = row.try_get::<&str, _>("manifest_json")?;
            if fixtures::hash(manifest.as_bytes()) != entry.content_hash {
                return Err(invalid(format!("Published manifest hash changed for {id}")));
            }
            fixtures::verify_blob(
                &self.root,
                &entry.content_hash,
                &serde_json::from_str(manifest)?,
            )
            .await?;
        }
        Ok((preview, request))
    }
}

async fn table_exists(tx: &mut Transaction<'_, Sqlite>, name: &str) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?)",
    )
    .bind(name)
    .fetch_one(&mut **tx)
    .await?)
}

// Only maintenance reads the frozen training labels. A missing input is
// grounds to withhold authority just like an excluded input. Neither case
// prevents reading the original artifact for historical inspection.
struct Inputs {
    successors: HashMap<String, Option<String>>,
    attempts: HashMap<String, String>,
    qualifications: HashMap<String, String>,
    fits: BTreeSet<String>,
}

impl Inputs {
    async fn load(tx: &mut Transaction<'_, Sqlite>) -> Result<Self> {
        // Choose the newest successor before filtering, as counted_versions
        // does. An excluded node has no entry, but links to it must remain.
        let successors = sqlx::query_as(
            "WITH ranked AS (
                SELECT carries_from,id,
                       ROW_NUMBER() OVER (PARTITION BY carries_from ORDER BY published_at DESC) AS rank
                FROM benchmark_versions WHERE carries_from IS NOT NULL
             )
             SELECT v.id,r.id FROM benchmark_versions v
             LEFT JOIN ranked r ON r.carries_from=v.id AND r.rank=1
             WHERE v.id NOT IN (
                SELECT version_id FROM benchmark_version_exclusions WHERE lifted_at IS NULL
             )",
        )
        .fetch_all(&mut **tx)
        .await?
        .into_iter()
        .collect();
        let attempts = sqlx::query_as("SELECT id,version_id FROM attempts")
            .fetch_all(&mut **tx)
            .await?
            .into_iter()
            .collect();
        let qualifications = sqlx::query_as("SELECT id,version_id FROM selector_qualifications")
            .fetch_all(&mut **tx)
            .await?
            .into_iter()
            .collect();
        Ok(Self {
            successors,
            attempts,
            qualifications,
            fits: BTreeSet::new(),
        })
    }

    // A frozen artifact may name an intermediate version. The path from
    // the measurement must pass through it and stay clean up to the head.
    fn path_includes(&self, origin: &str, version: &str) -> bool {
        let mut current = origin;
        let mut found = false;
        for _ in 0..self.successors.len() {
            let Some(next) = self.successors.get(current) else {
                return false;
            };
            found |= current == version;
            let Some(next) = next else { return found };
            current = next;
        }
        false // A cycle has no head.
    }

    fn version(&self, id: &str) -> bool {
        self.path_includes(id, id)
    }

    fn attempt(&self, id: &str, version: &str) -> bool {
        self.attempts
            .get(id)
            .is_some_and(|origin| self.path_includes(origin, version))
    }

    fn fit(&self, snapshot: &learned::TrainingSnapshot) -> bool {
        let request = &snapshot.request;
        !snapshot.examples.is_empty()
            && request.version_ids.len() == snapshot.examples.len()
            && request
                .version_ids
                .iter()
                .zip(&snapshot.examples)
                .all(|(id, example)| {
                    id == &example.version_id
                        && self.version(id)
                        && example.targets.len() == request.configurations.len()
                        && example.targets.iter().any(|t| t.status == "observed")
                        && example
                            .targets
                            .iter()
                            .all(|target| match target.status.as_str() {
                                "absent" | "not_planned" if target.reward.is_none() => {
                                    target.evidence.is_null()
                                        || target.evidence["outcomes"].as_array().is_some_and(
                                            |rows| rows.iter().all(|r| r["attemptId"].is_null()),
                                        )
                                }
                                "observed" => {
                                    target.evidence["outcomes"].as_array().is_some_and(|rows| {
                                        !rows.is_empty()
                                            && rows.iter().all(|r| {
                                                r["attemptId"].as_str().is_some_and(|attempt| {
                                                    self.attempt(attempt, id)
                                                })
                                            })
                                    })
                                }
                                _ => false,
                            })
                })
    }

    fn report(&self, model: &str, report: &HeldOutReport, certification: bool) -> bool {
        self.fits.contains(model)
            && report.model_id == model
            && report.cases.iter().all(|case| {
                self.version(&case.version_id)
                    && !case.cells.is_empty()
                    && case.cells.iter().all(|cell| {
                        !cell.repeats.is_empty()
                            && cell
                                .repeats
                                .iter()
                                .all(|r| self.attempt(&r.attempt_id, &case.version_id))
                    })
            })
            && (!certification
                || report.qualification_ids.as_ref().is_some_and(|ids| {
                    let qualified: BTreeSet<_> = ids
                        .iter()
                        .filter_map(|id| self.qualifications.get(id))
                        .collect();
                    qualified.len() == ids.len()
                        && qualified.len() == report.cases.len()
                        && report
                            .cases
                            .iter()
                            .all(|case| qualified.contains(&case.version_id))
                }))
    }

    fn campaign(&self, plan: &workflow_campaign::Plan) -> bool {
        let request = &plan.request;
        self.fits.contains(&request.model_id)
            && request
                .class_model_ids
                .values()
                .all(|id| self.fits.contains(id))
            && !plan.policies.is_empty()
            && plan.policies.iter().all(|policy| {
                self.fits.contains(&policy.model_id)
                    && policy
                        .class_model_ids
                        .values()
                        .all(|id| self.fits.contains(id))
            })
            && !request.version_ids.is_empty()
            && request.version_ids.iter().all(|id| self.version(id))
            && !plan.cases.is_empty()
            && plan.cases.iter().all(|case| self.version(&case.version_id))
    }
}

// The retired preview and today's certification share counted case evidence.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HeldOutReport {
    model_id: String,
    cases: Vec<learned::report::ReportCase>,
    qualification_ids: Option<Vec<String>>,
}

// Read only selector identities, never the provider model IDs under chosen,
// candidates or scores. Ordinary pins have no selector dependency.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Decision {
    request: DecisionRequest,
    source: String,
    reason: String,
    research_prediction: Option<Prediction>,
    learned_dispatch_allowed: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DecisionRequest {
    model_id: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Prediction {
    model_id: String,
}

impl Decision {
    fn eligible(
        &self,
        inputs: &Inputs,
        certificates: &BTreeSet<String>,
        binding: Option<&str>,
    ) -> bool {
        let prediction = self.research_prediction.as_ref().map(|p| &p.model_id);
        if self
            .request
            .model_id
            .iter()
            .chain(prediction)
            .any(|id| !inputs.fits.contains(id))
        {
            return false;
        }
        if self.source == "research_learned" && prediction.is_none() {
            return false;
        }
        if self.learned_dispatch_allowed || self.source == "learned" {
            let certificate = self
                .reason
                .strip_prefix("certificate:")
                .and_then(|s| s.split_once(';').map(|(id, _)| id))
                .or(binding);
            return prediction.is_some() && certificate.is_some_and(|id| certificates.contains(id));
        }
        true
    }
}

async fn rebuild_artifacts(tx: &mut Transaction<'_, Sqlite>) -> Result<()> {
    sqlx::query("DELETE FROM benchmark_excluded_artifacts")
        .execute(&mut **tx)
        .await?;
    let active: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM benchmark_version_exclusions WHERE lifted_at IS NULL)",
    )
    .fetch_one(&mut **tx)
    .await?;
    if !active {
        return Ok(());
    }
    let mut inputs = Inputs::load(tx).await?;
    let mut blocked = Vec::new();
    let mut certificates = BTreeSet::new();
    {
        let mut rows =
            sqlx::query("SELECT id,model_json,snapshot_json FROM selector_fits").fetch(&mut **tx);
        while let Some(row) = rows.try_next().await? {
            let id: String = row.try_get("id")?;
            let snapshot: &str = row.try_get("snapshot_json")?;
            let model = serde_json::from_str::<learned::LearnedModel>(row.try_get("model_json")?);
            if model
                .is_ok_and(|m| m.id == id && m.snapshot_hash == fixtures::hash(snapshot.as_bytes()))
                && serde_json::from_str(snapshot).is_ok_and(|s| inputs.fit(&s))
            {
                inputs.fits.insert(id);
            } else {
                blocked.push((
                    "selector_fit",
                    id,
                    "Training evidence is excluded or incomplete",
                ));
            }
        }
    }
    for (kind, query) in [
        ("selector_certification", "SELECT e.id,e.model_id,e.data_json,c.id AS certificate
             FROM selector_certifications e LEFT JOIN selector_class_certificates c ON c.evaluation_id=e.id"),
        ("selector_preview", "SELECT id,model_id,data_json,NULL AS certificate FROM selector_previews"),
    ] {
        let mut rows = sqlx::query(query).fetch(&mut **tx);
        while let Some(row) = rows.try_next().await? {
            let model = row.try_get("model_id")?;
            if serde_json::from_str(row.try_get("data_json")?)
                .is_ok_and(|report| inputs.report(model, &report, kind == "selector_certification")) {
                certificates.extend(row.try_get::<Option<String>,_>("certificate")?);
            } else {
                blocked.push((kind, row.try_get("id")?, "Selector or held-out evidence is excluded or incomplete"));
            }
        }
    }
    {
        let mut rows = sqlx::query(
            "SELECT w.id,w.plan_json,p.id AS certificate FROM workflow_campaigns w
             LEFT JOIN selector_promotions p ON p.campaign_id=w.id",
        )
        .fetch(&mut **tx);
        while let Some(row) = rows.try_next().await? {
            let id: String = row.try_get("id")?;
            if serde_json::from_str::<workflow_campaign::Plan>(row.try_get("plan_json")?)
                .is_ok_and(|plan| plan.id == id && inputs.campaign(&plan))
            {
                certificates.extend(row.try_get::<Option<String>, _>("certificate")?);
            } else {
                blocked.push((
                    "workflow_campaign",
                    id,
                    "Frozen case or step model is excluded or incomplete",
                ));
            }
        }
    }
    {
        let mut rows = sqlx::query(
            "SELECT d.request_key,d.decision_json,json_extract(b.binding_json,'$.request.promotionId') AS promotion
             FROM executor_decisions d LEFT JOIN task_context_bindings b ON b.request_key=d.request_key"
        ).fetch(&mut **tx);
        while let Some(row) = rows.try_next().await? {
            let promotion = row.try_get("promotion")?;
            if !serde_json::from_str::<Decision>(row.try_get("decision_json")?)
                .is_ok_and(|d| d.eligible(&inputs, &certificates, promotion))
            {
                blocked.push((
                    "executor_decision",
                    row.try_get("request_key")?,
                    "Decision authority is excluded or incomplete",
                ));
            }
        }
    }
    for (kind, id, reason) in blocked {
        sqlx::query("INSERT INTO benchmark_excluded_artifacts(artifact_kind,artifact_id,reason) VALUES(?,?,?)")
            .bind(kind).bind(id).bind(reason).execute(&mut **tx).await?;
    }
    Ok(())
}

pub(crate) fn run_exclusions_if_requested() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    if args.next()? != "--flock-benchmark-exclusions" {
        return None;
    }
    let args: Vec<_> = args.collect();
    let result = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(BenchmarkError::from)
        .and_then(|runtime| runtime.block_on(command(&args)));
    match result {
        Ok(value) => {
            println!("{value}");
            Some(0)
        }
        Err(error) => {
            println!("{}", serde_json::json!({"error": error}));
            Some(1)
        }
    }
}

async fn command(args: &[std::ffi::OsString]) -> Result<serde_json::Value> {
    let usage =
        || invalid("Use --flock-benchmark-exclusions preview|apply --root DIR --batch FILE");
    let [mode, first, a, second, b] = args else {
        return Err(usage());
    };
    let (root, file) = match (first.to_str(), second.to_str()) {
        (Some("--root"), Some("--batch")) => (a, b),
        (Some("--batch"), Some("--root")) => (b, a),
        _ => return Err(usage()),
    };
    if root.is_empty() || file.is_empty() || (mode != "preview" && mode != "apply") {
        return Err(usage());
    }
    let batch: ExclusionBatch = serde_json::from_slice(&tokio::fs::read(file).await?)?;
    let mut offline = OfflineExclusions::open(Path::new(root))?;
    if mode == "preview" {
        Ok(serde_json::to_value(offline.preview(&batch).await?)?)
    } else {
        let applied = offline.apply(&batch).await?;
        Ok(serde_json::json!({"applied": applied, "alreadyApplied": !applied}))
    }
}

#[cfg(test)]
mod tests;
