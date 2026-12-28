//! Native grader controls plus an explicit, attributable contract review.
//! Control agreement cannot itself establish semantic coverage or independence.
use crate::services::benchmarks::{
    fixtures, runner,
    runner::motion,
    store::{event, now, Store},
    types::*,
    BenchmarkService,
};
use futures_util::FutureExt;
use serde::{Deserialize, Serialize};
use sqlx::Row;
use std::collections::{BTreeMap, BTreeSet};
use std::panic::AssertUnwindSafe;
use std::time::Duration;

#[cfg(test)]
mod tests;

/// The status of a first qualification an interruption stopped before any
/// verdict; its request goes on with it.
const INTERRUPTED: &str = "interrupted";
/// How often a running qualification that another writer keeps changing is
/// read again before its interruption gives up.
const INTERRUPTION_TRIES: u32 = 8;
/// Admission may wait before a call starts, but may not reserve the only
/// qualification forever. A timeout leaves it for an explicit resume.
const ADMISSION_TIMEOUT: Duration = Duration::from_secs(30 * 60);

fn invalid(message: impl Into<String>) -> BenchmarkError {
    BenchmarkError::new("invalid_qualification", message)
}
fn hash(value: &impl Serialize) -> Result<String> {
    Ok(fixtures::hash(&serde_json::to_vec(value)?))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Control {
    pub id: String,
    pub output: String,
    /// `pass` for an accepted alternative, `fail` for a known contract violation.
    pub expected: String,
    pub rationale: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Requirement {
    pub id: String,
    pub statement: String,
    pub positive_controls: Vec<String>,
    pub negative_controls: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RubricCalibration {
    pub minimum_accepted_score: f64,
    pub maximum_rejected_score: f64,
    pub max_judge_calls: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub request_key: String,
    pub version_id: String,
    pub content_hash: String,
    pub evaluator_revision: String,
    /// This identifies the reviewing operator, not a scored candidate.
    pub reviewer: String,
    pub contract_review: String,
    pub alternative_review: String,
    pub family_review: String,
    pub exposure_review: String,
    pub requirements: Vec<Requirement>,
    pub controls: Vec<Control>,
    /// Explicit remote-call budget and outcome bands, frozen before calibration.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rubric: Option<RubricCalibration>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Binding {
    pub id: String,
    pub version_id: String,
    pub content_hash: String,
    pub manifest_hash: String,
    pub evaluator_revision: String,
    pub created_at: i64,
    pub record_hash: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub evaluator_runtime_revision: Option<String>,
    pub status: String,
    pub revoked_at: Option<i64>,
    pub revocation_reason: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlResult {
    pub control_id: String,
    pub output_hash: String,
    pub evaluation: Option<Evaluation>,
    pub error: Option<String>,
    /// Calibration evidence never enters candidate attempts or model boards.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub judge_evaluations: Vec<Evaluation>,
    /// Why this unfinished control has not been evaluated yet: the local
    /// sandbox or the judges refused before anything graded it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub id: String,
    pub created_at: i64,
    pub request: Request,
    pub manifest_hash: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub evaluator_runtime_revision: Option<String>,
    pub controls: Vec<ControlResult>,
    pub status: String,
    pub finished_at: Option<i64>,
    pub failure: Option<String>,
    pub limitations: Vec<String>,
}

fn validate(request: &Request) -> Result<()> {
    if let Some(rubric) = &request.rubric {
        if !rubric.minimum_accepted_score.is_finite()
            || !rubric.maximum_rejected_score.is_finite()
            || !(0.5..=1.0).contains(&rubric.minimum_accepted_score)
            || !(0.0..0.5).contains(&rubric.maximum_rejected_score)
            || rubric.max_judge_calls > 384
        {
            return Err(invalid("Rubric controls require accepted scores in [0.5,1], rejected scores in [0,0.5), and at most 384 judge calls"));
        }
    }
    for (text, maximum) in [
        (&request.request_key, 128),
        (&request.version_id, 128),
        (&request.content_hash, 128),
        (&request.evaluator_revision, 256),
        (&request.reviewer, 256),
        (&request.contract_review, 16_384),
        (&request.alternative_review, 16_384),
        (&request.family_review, 16_384),
        (&request.exposure_review, 16_384),
    ] {
        if text.trim().is_empty() || text.len() > maximum {
            return Err(invalid(
                "Qualification needs bounded version identifiers and explicit attributable reviews",
            ));
        }
    }
    if !(1..=64).contains(&request.requirements.len())
        || !(4..=128).contains(&request.controls.len())
        || serde_json::to_vec(request)?.len() > 8 * 1024 * 1024
    {
        return Err(invalid(
            "Qualification requires 1-64 requirements and 4-128 controls within 8 MiB",
        ));
    }
    let mut controls = BTreeMap::new();
    let mut outputs = BTreeSet::new();
    for control in &request.controls {
        if control.id.trim().is_empty()
            || control.id.len() > 128
            || control.output.len() > 1024 * 1024
            || control.rationale.trim().is_empty()
            || control.rationale.len() > 16_384
            || !matches!(control.expected.as_str(), "pass" | "fail")
            || controls.insert(&control.id, &control.expected).is_some()
            || !outputs.insert(fixtures::hash(control.output.as_bytes()))
        {
            return Err(invalid(
                "Controls need distinct IDs/outputs, pass/fail expectations and a rationale",
            ));
        }
    }
    if request
        .controls
        .iter()
        .filter(|c| c.expected == "pass")
        .count()
        < 2
        || request
            .controls
            .iter()
            .filter(|c| c.expected == "fail")
            .count()
            < 2
    {
        return Err(invalid(
            "At least two accepted alternatives and two negative controls are required",
        ));
    }
    let mut requirements = BTreeSet::new();
    let mut used = BTreeSet::new();
    for requirement in &request.requirements {
        if requirement.id.trim().is_empty()
            || requirement.id.len() > 128
            || !requirements.insert(&requirement.id)
            || requirement.statement.trim().is_empty()
            || requirement.statement.len() > 16_384
        {
            return Err(invalid(
                "Requirements need unique bounded IDs and review statements",
            ));
        }
        for (ids, expected) in [
            (&requirement.positive_controls, "pass"),
            (&requirement.negative_controls, "fail"),
        ] {
            if ids.is_empty()
                || ids.len() > 128
                || ids.iter().collect::<BTreeSet<_>>().len() != ids.len()
                || ids.iter().any(|id| {
                    controls
                        .get(id)
                        .is_none_or(|value| value.as_str() != expected)
                })
            {
                return Err(invalid("Every requirement needs positive and negative controls with matching expectations"));
            }
            used.extend(ids.iter());
        }
    }
    if used.len() != controls.len() {
        return Err(invalid(
            "Each control must substantiate a reviewed requirement",
        ));
    }
    Ok(())
}

/// The requirement named by the criterion signs the moving reference(s)
/// and their timing-only variants. Other defects need no motion failure.
pub(in crate::services::benchmarks) fn motion_requirement<'a>(
    request: &'a Request,
    version: &BenchmarkVersion,
) -> Result<Option<&'a Requirement>> {
    let env = &version.manifest.environment;
    if env.get("requiredMotion").is_none() {
        return Ok(None);
    }
    let id = motion::criterion(env).ok_or_else(|| invalid("Invalid required motion criterion"))?;
    let requirement = request.requirements.iter().find(|r| r.id == id)
        .filter(|r| !r.positive_controls.is_empty() && r.negative_controls.len() >= 2)
        .ok_or_else(|| invalid(format!("Motion criterion {id} needs a matching requirement with a moving reference and at least two timing-only negatives")))?;
    Ok(Some(requirement))
}

pub(in crate::services::benchmarks) fn motion_agrees(
    requirement: Option<&Requirement>,
    version: &BenchmarkVersion,
    control: &Control,
    vote: &Evaluation,
) -> bool {
    let Some(requirement) = requirement else {
        return true;
    };
    let Some(share) = motion::vote(&version.manifest.environment, vote) else {
        return false;
    };
    if requirement.negative_controls.contains(&control.id) {
        share <= motion::FAILED
    } else if requirement.positive_controls.contains(&control.id) {
        share >= 0.8
    } else {
        true
    }
}

impl BenchmarkService {
    /// Reconcile spend after restart without turning an interrupted vote into
    /// calibration evidence or changing the failed first outcome.
    pub(in crate::services::benchmarks) async fn reconcile_qualification_judges(
        &self,
    ) -> Result<()> {
        let ids = sqlx::query_scalar::<_, String>(
            "SELECT id FROM selector_qualifications WHERE phase='terminal' AND status='failed'",
        )
        .fetch_all(&self.store.pool)
        .await?;
        for id in ids {
            let mut record = self.store.qualification(&id).await?;
            if record.request.rubric.is_none() {
                continue;
            }
            let old_hash = hash(&record)?;
            let version = self.store.version(&record.request.version_id).await?;
            for index in 0..record.controls.len() {
                if !record.controls[index]
                    .judge_evaluations
                    .iter()
                    .any(|evaluation| {
                        evaluation
                            .details
                            .as_ref()
                            .is_some_and(|details| details["inFlight"] == true)
                    })
                {
                    continue;
                }
                let mut carrier = runner::qualification_carrier(&record, &version, index);
                carrier.evaluations = record.controls[index].judge_evaluations.clone();
                let reconciled = self.backend.reconcile_judges(&self.store, carrier).await?;
                record.controls[index].judge_evaluations = reconciled.evaluations;
            }
            if hash(&record)? != old_hash {
                let mut tx = self.store.pool.begin().await?;
                let updated = sqlx::query("UPDATE selector_qualifications SET record_json=?,record_hash=? WHERE id=? AND phase='terminal' AND status='failed' AND record_hash=?")
                    .bind(serde_json::to_string(&record)?).bind(hash(&record)?).bind(&record.id).bind(old_hash)
                    .execute(&mut *tx).await?.rows_affected();
                if updated != 1 {
                    return Err(invalid(
                        "Qualification evidence changed during reconciliation",
                    ));
                }
                event(&mut tx, &record.id, "qualification_judges_reconciled").await?;
                tx.commit().await?;
                self.changed().await;
            }
        }
        Ok(())
    }
    /// Reserve before any execution. A failed first panel is retained, and
    /// another request cannot replace that version's qualification; the same
    /// request goes on with one an interruption left without a verdict.
    pub async fn qualify_version(&self, request: Request) -> Result<Record> {
        validate(&request)?;
        let version = self.store.version(&request.version_id).await?;
        let rubric = version.manifest.evaluator.kind == "rubric";
        if rubric {
            motion_requirement(&request, &version)?;
            let panel =
                crate::services::benchmarks::judge_panel::frozen(&version.manifest, &[])?
                    .ok_or_else(|| invalid("Rubric qualification requires frozen judge seats"))?;
            if request.rubric.as_ref().is_none_or(|registered| {
                (registered.max_judge_calls as usize) < panel.len() * request.controls.len()
            }) {
                return Err(invalid("Register score bands and a call budget covering every frozen judge/control pair"));
            }
            let issues = crate::services::benchmarks::catalog::validate(&version.manifest).issues;
            if !issues.is_empty() {
                return Err(invalid(format!(
                    "Rubric version is invalid: {}",
                    issues.join("; ")
                )));
            }
        } else if request.rubric.is_some() {
            return Err(invalid("Objective controls do not use a judge-call budget"));
        }
        if request.content_hash != version.content_hash
            || request.evaluator_revision != version.manifest.evaluator.revision
            || !matches!(version.manifest.split.as_str(), "train" | "held_out")
            || !matches!(
                version.manifest.evaluator.kind.as_str(),
                "exact" | "json" | "javascript" | "browser" | "repository" | "rubric"
            )
        {
            return Err(invalid(
                "Controls must bind an exact published rating version and supported evaluator",
            ));
        }
        let record = Record {
            id: uuid::Uuid::new_v4().to_string(), created_at: now(),
            manifest_hash: hash(&version.manifest)?,
            evaluator_runtime_revision: if runner::requires_browser_runtime(&version.manifest) {
                Some(Box::pin(crate::services::benchmarks::worker::ready()).await?)
            } else { None },
            request,
            controls: Vec::new(), status: "reserved".into(),
            finished_at: None, failure: None,
            limitations: vec![
                "Controls verify declared outcomes; expert coverage, alternative mechanisms, independence and exposure remain explicit attributable reviews".into(),
                "Qualification grants neither model discrimination nor dispatch authority".into()
            ],
        };
        let mut tx = self.store.pool.begin_with("BEGIN IMMEDIATE").await?;
        if let Some(row) =
            sqlx::query("SELECT id,request_hash FROM selector_qualifications WHERE request_key=?")
                .bind(&record.request.request_key)
                .fetch_optional(&mut *tx)
                .await?
        {
            if row.try_get::<String, _>("request_hash")? != hash(&record.request)? {
                return Err(invalid("Qualification key is bound to different inputs"));
            }
            let id: String = row.try_get("id")?;
            tx.commit().await?;
            return Box::pin(self.resume_qualification(&id)).await;
        }
        // A version excluded at every date takes no first qualification.
        Store::require_authority_versions_eligible_in(&mut tx, &[&record.request.version_id])
            .await?;
        Store::require_current_versions_in(
            &mut tx,
            std::slice::from_ref(&record.request.version_id),
        )
        .await?;
        if sqlx::query_scalar::<_, String>(
            "SELECT id FROM selector_qualifications WHERE version_id=?",
        )
        .bind(&record.request.version_id)
        .fetch_optional(&mut *tx)
        .await?
        .is_some()
        {
            return Err(invalid("This immutable version already has a first qualification; publish a reviewed revision instead of replacing its panel"));
        }
        sqlx::query("INSERT INTO selector_qualifications(id,request_key,request_hash,version_id,content_hash,manifest_hash,evaluator_revision,created_at,phase,status,record_json,record_hash) VALUES(?,?,?,?,?,?,?,?, 'reserved','reserved',?,?)")
            .bind(&record.id).bind(&record.request.request_key).bind(hash(&record.request)?)
            .bind(&record.request.version_id).bind(&record.request.content_hash).bind(&record.manifest_hash)
            .bind(&record.request.evaluator_revision).bind(record.created_at)
            .bind(serde_json::to_string(&record)?).bind(hash(&record)?).execute(&mut *tx).await?;
        event(&mut tx, &record.id, "qualification_reserved").await?;
        tx.commit().await?;
        self.changed().await;
        self.start_controls(version, record).await
    }
    /// Goes on with the first qualification `id` when an interruption left it
    /// unsettled without a verdict; any other record returns as it stands.
    /// Objective controls cost nothing to evaluate again, so all of them run
    /// again on the evaluator installed now. A rubric calibration keeps its
    /// settled panels, which were paid for, and goes on with the next control;
    /// an interrupted one never asked a judge, or it would have settled failed.
    async fn resume_qualification(&self, id: &str) -> Result<Record> {
        let record = self.store.qualification(id).await?;
        if record.status != INTERRUPTED {
            return Ok(record);
        }
        // The interrupted record stays as it is: a version excluded since
        // then is not qualified further.
        self.store
            .require_authority_versions_eligible([&record.request.version_id])
            .await?;
        let version = self.store.version(&record.request.version_id).await?;
        let browser = runner::requires_browser_runtime(&version.manifest);
        let mut resumed = record.clone();
        resumed.status = "reserved".into();
        if record.request.rubric.is_some() {
            resumed
                .controls
                .retain(|control| control.evaluation.is_some());
            if browser
                && record.evaluator_runtime_revision
                    != Some(Box::pin(crate::services::benchmarks::worker::ready()).await?)
            {
                return Err(invalid("The renderer changed since this rubric calibration began; its paid panels cannot be replayed, so revoke it or restore that renderer"));
            }
        } else {
            resumed.controls.clear();
            resumed.evaluator_runtime_revision = if browser {
                Some(Box::pin(crate::services::benchmarks::worker::ready()).await?)
            } else {
                None
            };
        }
        if !self.store.take_up_qualification(&record, &resumed).await? {
            return self.store.qualification(id).await;
        }
        self.changed().await;
        self.start_controls(version, resumed).await
    }
    /// Runs the controls of a reserved record: a rubric calibration in the
    /// background, returning the reserved record, objective controls before
    /// returning the settled one. An error that leaves no verdict leaves the
    /// record interrupted, so the same request goes on with it later.
    async fn start_controls(&self, version: BenchmarkVersion, record: Record) -> Result<Record> {
        let id = record.id.clone();
        if record.request.rubric.is_some() {
            let store = self.store.clone();
            let backend = self.backend.clone();
            let app = self.app.clone();
            let stopped_id = id.clone();
            tokio::spawn(async move {
                let result = AssertUnwindSafe(Box::pin(run_controls(
                    &store,
                    backend.as_ref(),
                    &version,
                    record,
                    app.as_ref(),
                    ADMISSION_TIMEOUT,
                )))
                .catch_unwind()
                .await
                .unwrap_or_else(|_| Err(qualification_panic()));
                if let Err(error) = result {
                    // Keep the last committed placeholder and any partial spend;
                    // no second request may replay an ambiguous judge call.
                    if let Err(recording) = store.stop_qualification(&stopped_id, &error).await {
                        log::error!(
                            "[benchmarks] could not record qualification {stopped_id} failure: {}",
                            recording.message
                        );
                    }
                    log::warn!(
                        "[benchmarks] rubric calibration {stopped_id} stopped: {}: {}",
                        error.code,
                        error.message
                    );
                    crate::services::benchmarks::notify_changed(&store, app.as_ref()).await;
                }
            });
            return self.store.qualification(&id).await;
        }
        // Keep the rendering/evaluation future off the caller's stack. This
        // service is also awaited from larger qualification/promotion flows.
        let settled = AssertUnwindSafe(Box::pin(run_controls(
            &self.store,
            self.backend.as_ref(),
            &version,
            record,
            self.app.as_ref(),
            ADMISSION_TIMEOUT,
        )))
        .catch_unwind()
        .await
        .unwrap_or_else(|_| Err(qualification_panic()));
        if let Err(error) = &settled {
            if let Err(recording) = self.store.stop_qualification(&id, error).await {
                log::error!(
                    "[benchmarks] could not record qualification {id} failure: {}",
                    recording.message
                );
            }
            self.changed().await;
        }
        settled
    }
}

fn qualification_panic() -> BenchmarkError {
    BenchmarkError::new(
        "infrastructure_failure",
        "Qualification worker panicked; inspect the application log",
    )
}

/// Whether an objective check gave a control its expected verdict: an
/// accepted control passes at a full score, and a rejected one fails below
/// it. An all-or-nothing check fails at 0; a share-scored suite check can
/// fail a rejected control that still caught some defects.
pub(in crate::services::benchmarks) fn objective_control_met(
    expected: &str,
    verdict: &str,
    score: Option<f64>,
) -> bool {
    verdict == expected
        && score.is_some_and(|score| {
            if expected == "pass" {
                score == 1.0
            } else {
                (0.0..1.0).contains(&score)
            }
        })
}

pub(in crate::services::benchmarks) fn in_band(
    rubric: &RubricCalibration,
    expected: &str,
    score: Option<f64>,
) -> bool {
    score.is_some_and(|score| {
        score.is_finite()
            && (0.0..=1.0).contains(&score)
            && if expected == "pass" {
                score >= rubric.minimum_accepted_score
            } else {
                score <= rubric.maximum_rejected_score
            }
    })
}

pub(in crate::services::benchmarks) fn validate_protocol(
    record: &Record,
    version: &BenchmarkVersion,
) -> Result<()> {
    let kind = version.manifest.evaluator.kind.as_str();
    if matches!(kind, "javascript" | "browser") {
        let runtime = crate::services::benchmarks::worker::runtime_revision();
        if record.controls.len() != record.request.controls.len()
            || record.controls.iter().any(|control| {
                control.evaluation.as_ref().and_then(|evaluation| {
                    evaluation
                        .details
                        .as_ref()?
                        .get("runtimeRevision")?
                        .as_str()
                }) != Some(runtime.as_str())
            })
        {
            return Err(invalid(
                "Browser qualification belongs to another renderer runtime",
            ));
        }
    }
    if kind != "rubric" {
        return Ok(());
    }
    if record.request.rubric.is_none()
        || record.controls.len() != record.request.controls.len()
        || record.controls.len() < 4
    {
        return Err(invalid("Rubric calibration has incomplete native controls"));
    }
    if motion_requirement(&record.request, version)?.is_some() {
        validate(&record.request)?;
        if record.manifest_hash != hash(&version.manifest)?
            || record.request.content_hash != version.content_hash
            || record.request.version_id != version.id
            || record.request.evaluator_revision != version.manifest.evaluator.revision
        {
            return Err(invalid("Motion calibration belongs to another version"));
        }
    }
    for index in 0..record.controls.len() {
        if !control_agrees(record, version, index)? {
            return Err(invalid(
                "Rubric calibration no longer matches the native scoring protocol",
            ));
        }
    }
    Ok(())
}

pub(in crate::services::benchmarks) async fn validate_renderer_runtime(
    record: &Record,
    version: &BenchmarkVersion,
) -> Result<()> {
    if !runner::requires_browser_runtime(&version.manifest) {
        return Ok(());
    }
    let installed = Box::pin(crate::services::benchmarks::worker::ready()).await?;
    if record.evaluator_runtime_revision.as_deref() != Some(installed.as_str()) {
        return Err(invalid(
            "Qualification renderer identity changed after admission",
        ));
    }
    for control in &record.controls {
        let revision = if record.request.rubric.is_some() {
            control
                .judge_evaluations
                .iter()
                .find(|evaluation| evaluation.provenance == "render")
                .and_then(|evaluation| evaluation.details.as_ref())
                .and_then(|details| details.pointer("/protocol/installedRendererRevision"))
                .and_then(serde_json::Value::as_str)
        } else {
            control
                .evaluation
                .as_ref()
                .and_then(|evaluation| evaluation.details.as_ref())
                .and_then(|details| details.get("installedRevision"))
                .and_then(serde_json::Value::as_str)
        };
        if revision != Some(installed.as_str()) {
            return Err(invalid(
                "Qualification belongs to another installed browser runtime",
            ));
        }
    }
    Ok(())
}

fn control_agrees(record: &Record, version: &BenchmarkVersion, index: usize) -> Result<bool> {
    let result = &record.controls[index];
    let expected = &record.request.controls[index].expected;
    let Some(evaluation) = &result.evaluation else {
        return Ok(false);
    };
    if evaluation.evaluator_revision != record.request.evaluator_revision {
        return Ok(false);
    }
    let Some(rubric) = &record.request.rubric else {
        if matches!(
            version.manifest.evaluator.kind.as_str(),
            "javascript" | "browser"
        ) && evaluation.details.as_ref().and_then(|details| {
            details
                .get("runtimeRevision")
                .and_then(serde_json::Value::as_str)
        }) != Some(crate::services::benchmarks::worker::runtime_revision().as_str())
        {
            return Ok(false);
        }
        return Ok(objective_control_met(
            expected,
            &evaluation.verdict,
            evaluation.score,
        ));
    };
    if !in_band(rubric, expected, evaluation.score) {
        return Ok(false);
    }
    let requirement = motion_requirement(&record.request, version)?;
    let control = &record.request.controls[index];
    if requirement.is_some()
        && (result.control_id != control.id
            || result.output_hash != fixtures::hash(control.output.as_bytes())
            || evaluation.verdict != "judged"
            || evaluation.provenance != "judge_calibration"
            || result.error.is_some())
    {
        return Ok(false);
    }
    if evaluation.verdict == "fail" && evaluation.provenance == "objective" {
        return Ok(expected == "fail" && evaluation.score == Some(0.0));
    }
    let Some(marker) = result
        .judge_evaluations
        .first()
        .filter(|e| e.provenance == "render")
    else {
        return Ok(false);
    };
    if marker
        .details
        .as_ref()
        .and_then(|details| details.pointer("/protocol/panelBinding"))
        .and_then(serde_json::Value::as_str)
        != Some(runner::frozen_judge_binding(&version.manifest)?.as_str())
    {
        return Ok(false);
    }
    let answers: Vec<_> = result.judge_evaluations[1..].iter().collect();
    let Some(votes) = crate::services::benchmarks::judge_panel::bound_evaluations(marker, &answers)
    else {
        return Ok(false);
    };
    if requirement.is_some() {
        let protocol = &marker.details.as_ref().unwrap()["protocol"];
        let env = &version.manifest.environment;
        if protocol["requiredMotion"] != env["requiredMotion"]
            || protocol["rubricCriteria"] != env["rubricCriteria"]
            || marker.evaluator_revision != record.request.evaluator_revision
            || crate::services::benchmarks::analysis::score_of(
                (
                    &version.id,
                    runner::motion::identity(&version.id, &version.manifest).as_deref(),
                ),
                Some("judged"),
                None,
                &result.judge_evaluations,
                None,
            ) != evaluation.score
        {
            return Ok(false);
        }
    }
    // Every seat must agree: a good median cannot qualify a judge that rewards
    // consequentially wrong controls or rejects a valid alternative.
    Ok(evaluation.verdict == "judged"
        && votes.iter().all(|vote| {
            in_band(rubric, expected, vote.score)
                && motion_agrees(requirement, version, control, vote)
        }))
}

async fn run_controls(
    store: &Store,
    backend: &dyn runner::ExecutionBackend,
    version: &BenchmarkVersion,
    mut record: Record,
    app: Option<&tauri::AppHandle>,
    admission_timeout: Duration,
) -> Result<Record> {
    // A resumed calibration keeps the controls it settled and goes on with
    // the next one.
    if motion_requirement(&record.request, version)?.is_some() {
        for index in 0..record.controls.len() {
            if !control_agrees(&record, version, index)? {
                return Err(invalid(
                    "Saved motion calibration no longer agrees with the controls",
                ));
            }
        }
    }
    for index in record.controls.len()..record.request.controls.len() {
        if store.qualification_stopped(&record.id).await? {
            record.failure = Some("Qualification was revoked before completion".into());
            break;
        }
        let control = &record.request.controls[index];
        let output = control.output.clone();
        record.controls.push(ControlResult {
            control_id: control.id.clone(),
            output_hash: fixtures::hash(output.as_bytes()),
            evaluation: None,
            error: None,
            judge_evaluations: Vec::new(),
            waiting: None,
        });
        store.save_qualification_progress(&record).await?;
        let mut admission_deadline = None;
        let evaluated = loop {
            if store.qualification_stopped(&record.id).await? {
                break Err(BenchmarkError::new(
                    "cancelled",
                    "Qualification was stopped before evaluator admission",
                ));
            }
            if admission_deadline.is_some_and(|deadline| tokio::time::Instant::now() >= deadline) {
                return Err(admission_expired());
            }
            let evaluated = tokio::select! {
                result = backend.evaluate_output(&version.manifest, &output) => result,
                result = qualification_cancellation(store, &record.id) => {
                    result?;
                    Err(BenchmarkError::new("cancelled", "Qualification was revoked during evaluator admission"))
                }
            };
            let evaluated = match evaluated {
                Ok(evaluation)
                    if record.request.rubric.is_some()
                        && evaluation.verdict == "pending_review" =>
                {
                    backend
                        .judge_control(store, &mut record, version, index)
                        .await
                }
                other => other,
            };
            match evaluated {
                // The sandbox or the judges refused before anything graded the
                // control or any judge was asked. That is no verdict, and the
                // version's only qualification must not spend itself on it:
                // the control waits and asks again.
                Err(error)
                    if (runner::unstarted_refusal(&error)
                        || error.code == runner::JUDGE_ADMISSION_WAIT)
                        && judges_unasked(&record.controls[index]) =>
                {
                    let deadline = *admission_deadline
                        .get_or_insert_with(|| tokio::time::Instant::now() + admission_timeout);
                    let waiting = format!("Waiting for local resources: {}", error.message);
                    if record.controls[index].waiting.as_deref() != Some(waiting.as_str()) {
                        record.controls[index].waiting = Some(waiting);
                        store.save_qualification_progress(&record).await?;
                        crate::services::benchmarks::notify_changed(store, app).await;
                    }
                    let revoked = tokio::select! {
                        _ = tokio::time::sleep(runner::EVALUATION_RETRY) => false,
                        _ = tokio::time::sleep_until(deadline) => return Err(admission_expired()),
                        result = qualification_cancellation(store, &record.id) => {
                            result?;
                            true
                        }
                    };
                    if revoked {
                        break Err(BenchmarkError::new(
                            "cancelled",
                            "Qualification was revoked while waiting for local resources",
                        ));
                    }
                }
                other => break other,
            }
        };
        record.controls[index].waiting = None;
        match evaluated {
            Ok(evaluation) => {
                record.controls[index].evaluation = Some(evaluation);
                if !control_agrees(&record, version, index)? {
                    record.failure = Some(format!(
                        "Control {} disagrees with its registered expectation",
                        record.controls[index].control_id
                    ));
                }
            }
            Err(error) => {
                record.failure = Some(format!(
                    "Control {} did not complete: {}",
                    record.controls[index].control_id, error.message
                ));
                record.controls[index].error = Some(format!("{}: {}", error.code, error.message));
            }
        }
        store.save_qualification_progress(&record).await?;
        crate::services::benchmarks::notify_changed(store, app).await;
        if record.failure.is_some() {
            break;
        }
    }
    if record.failure.is_none() && record.request.rubric.is_some() {
        for expected in ["pass", "fail"] {
            let panels = record
                .request
                .controls
                .iter()
                .zip(&record.controls)
                .filter(|(control, result)| {
                    control.expected == expected
                        && result
                            .evaluation
                            .as_ref()
                            .is_some_and(|e| e.verdict == "judged")
                })
                .count();
            if panels < 2 {
                record.failure = Some("Rubric calibration needs at least two accepted and two rejected controls actually assessed by every judge; formatting checks alone do not qualify semantics".into());
            }
        }
    }
    if store.qualification_stopped(&record.id).await? {
        record.failure = Some("Qualification was revoked before completion".into());
    }
    if record.failure.is_none() {
        if let Err(error) = Box::pin(validate_renderer_runtime(&record, version)).await {
            record.failure = Some(error.message);
        }
    }
    store.finish_qualification(&mut record).await?;
    crate::services::benchmarks::notify_changed(store, app).await;
    store.qualification(&record.id).await
}

fn admission_expired() -> BenchmarkError {
    BenchmarkError::new(
        "qualification_admission_timeout",
        "Qualification admission timed out before a control could be evaluated; resume the same request when local resources are available",
    )
}

async fn qualification_cancellation(store: &Store, id: &str) -> Result<()> {
    loop {
        if store.qualification_stopped(id).await? {
            return Ok(());
        }
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    }
}

impl Store {
    /// Whether controls must stop: the record settled, was revoked or was
    /// interrupted, so nothing in this process may run it any longer.
    pub(in crate::services::benchmarks) async fn qualification_stopped(
        &self,
        id: &str,
    ) -> Result<bool> {
        let active = sqlx::query_scalar::<_, bool>(
            "SELECT phase='reserved' AND status='reserved' AND revoked_at IS NULL FROM selector_qualifications WHERE id=?")
            .bind(id).fetch_optional(&self.pool).await?;
        Ok(active != Some(true))
    }
    /// Settles `record` from the status it holds in storage, running or
    /// interrupted.
    pub(in crate::services::benchmarks) async fn finish_qualification(
        &self,
        record: &mut Record,
    ) -> Result<()> {
        let held = std::mem::replace(
            &mut record.status,
            if record.failure.is_none() {
                "controls_verified_review_attested"
            } else {
                "failed"
            }
            .into(),
        );
        record.finished_at = Some(now());
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let updated = sqlx::query("UPDATE selector_qualifications SET phase='terminal',status=?,record_json=?,record_hash=? WHERE id=? AND phase='reserved' AND status=?")
            .bind(&record.status).bind(serde_json::to_string(record)?).bind(hash(record)?).bind(&record.id).bind(held)
            .execute(&mut *tx).await?.rows_affected();
        if updated != 1 {
            return Err(invalid("Qualification first result is already settled"));
        }
        event(&mut tx, &record.id, "qualification_settled").await?;
        tx.commit().await?;
        Ok(())
    }
    /// A restart stops every running first qualification. One that nothing
    /// decided waits, interrupted, for its request to go on with it; one with
    /// a verdict, a revocation or a judge call that cannot be replayed settles
    /// failed, its partial evidence and unknown usage preserved.
    pub(in crate::services::benchmarks) async fn recover_qualifications(&self) -> Result<()> {
        let ids = sqlx::query_scalar::<_, String>(
            "SELECT id FROM selector_qualifications WHERE phase='reserved' AND status='reserved'",
        )
        .fetch_all(&self.pool)
        .await?;
        for id in ids {
            self.settle_running_qualification(&id, || {
                "Application restarted before the first qualification settled; partial judge evidence and unknown usage are preserved without replay".into()
            })
            .await?;
        }
        Ok(())
    }
    /// Settles what an error left of the running first qualification `id`:
    /// interrupted when nothing decided it, failed otherwise.
    pub(in crate::services::benchmarks) async fn stop_qualification(
        &self,
        id: &str,
        error: &BenchmarkError,
    ) -> Result<()> {
        self.settle_running_qualification(id, || format!("{}: {}", error.code, error.message))
            .await
    }
    /// Interrupts or fails the first qualification `id` while it still runs.
    /// Its own task may write the record meanwhile: one that changed under
    /// the interruption is read and decided again, a few times.
    async fn settle_running_qualification(
        &self,
        id: &str,
        failure: impl Fn() -> String,
    ) -> Result<()> {
        for _ in 0..INTERRUPTION_TRIES {
            let mut record = self.qualification(id).await?;
            if record.status != "reserved" {
                return Ok(());
            }
            if resumable(&record) && !self.qualification_stopped(id).await? {
                if self.interrupt_qualification(&mut record).await? {
                    return Ok(());
                }
                continue;
            }
            record.failure.get_or_insert_with(&failure);
            return self.finish_qualification(&mut record).await;
        }
        Err(invalid(
            "Qualification changed before it could be interrupted",
        ))
    }
    /// Marks the running `record` interrupted. False when another writer
    /// changed it first: the caller reads it again.
    async fn interrupt_qualification(&self, record: &mut Record) -> Result<bool> {
        let held = hash(record)?;
        record.status = INTERRUPTED.into();
        for control in &mut record.controls {
            control.waiting = None;
        }
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let updated = sqlx::query("UPDATE selector_qualifications SET status=?,record_json=?,record_hash=? WHERE id=? AND phase='reserved' AND status='reserved' AND record_hash=?")
            .bind(&record.status).bind(serde_json::to_string(record)?).bind(hash(record)?).bind(&record.id).bind(held)
            .execute(&mut *tx).await?.rows_affected();
        if updated != 1 {
            return Ok(false);
        }
        event(&mut tx, &record.id, "qualification_interrupted").await?;
        tx.commit().await?;
        Ok(true)
    }
    /// Takes up the interrupted `record` as `resumed`, unless it was revoked
    /// or another request took it up first.
    async fn take_up_qualification(&self, record: &Record, resumed: &Record) -> Result<bool> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let updated = sqlx::query("UPDATE selector_qualifications SET status=?,record_json=?,record_hash=? WHERE id=? AND phase='reserved' AND status=? AND revoked_at IS NULL AND record_hash=?")
            .bind(&resumed.status).bind(serde_json::to_string(resumed)?).bind(hash(resumed)?).bind(&record.id)
            .bind(INTERRUPTED).bind(hash(record)?)
            .execute(&mut *tx).await?.rows_affected();
        if updated != 1 {
            return Ok(false);
        }
        event(&mut tx, &record.id, "qualification_resumed").await?;
        tx.commit().await?;
        Ok(true)
    }
    pub(in crate::services::benchmarks) async fn save_qualification_progress(
        &self,
        record: &Record,
    ) -> Result<()> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let changed=sqlx::query("UPDATE selector_qualifications SET record_json=?,record_hash=? WHERE id=? AND phase='reserved' AND status='reserved'")
            .bind(serde_json::to_string(record)?).bind(hash(record)?).bind(&record.id).execute(&mut *tx).await?.rows_affected();
        if changed != 1 {
            return Err(invalid("Qualification is no longer reserved"));
        }
        event(&mut tx, &record.id, "qualification_control_recorded").await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn qualification(&self, id: &str) -> Result<Record> {
        let row = sqlx::query("SELECT * FROM selector_qualifications WHERE id=?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or_else(|| invalid("Qualification record not found"))?;
        let record: Record = serde_json::from_str(row.try_get("record_json")?)?;
        if record.id != id
            || hash(&record)? != row.try_get::<String, _>("record_hash")?
            || hash(&record.request)? != row.try_get::<String, _>("request_hash")?
            || record.request.version_id != row.try_get::<String, _>("version_id")?
            || record.request.content_hash != row.try_get::<String, _>("content_hash")?
            || record.manifest_hash != row.try_get::<String, _>("manifest_hash")?
            || record.request.evaluator_revision
                != row.try_get::<String, _>("evaluator_revision")?
            || record.created_at != row.try_get::<i64, _>("created_at")?
            || record.status != row.try_get::<String, _>("status")?
            || (record.finished_at.is_some() != (row.try_get::<String, _>("phase")? == "terminal"))
        {
            return Err(invalid("Qualification integrity check failed"));
        }
        Ok(record)
    }
    /// Binding metadata only: inference must not read hidden control answers.
    pub async fn qualification_bindings(&self, version_id: &str) -> Result<Vec<Binding>> {
        sqlx::query("SELECT id,version_id,content_hash,manifest_hash,evaluator_revision,created_at,record_hash,json_extract(record_json,'$.evaluatorRuntimeRevision') AS evaluator_runtime_revision,status,revoked_at,revocation_reason FROM selector_qualifications WHERE version_id=? ORDER BY created_at,id")
            .bind(version_id).fetch_all(&self.pool).await?.into_iter().map(|row| Ok(Binding {
                id:row.try_get("id")?,version_id:row.try_get("version_id")?,content_hash:row.try_get("content_hash")?,manifest_hash:row.try_get("manifest_hash")?,evaluator_revision:row.try_get("evaluator_revision")?,
                created_at:row.try_get("created_at")?,record_hash:row.try_get("record_hash")?,evaluator_runtime_revision:row.try_get("evaluator_runtime_revision")?,status:row.try_get("status")?,revoked_at:row.try_get("revoked_at")?,revocation_reason:row.try_get("revocation_reason")?
            })).collect()
    }
    pub async fn revoke_qualification(&self, id: &str, reason: &str) -> Result<()> {
        let gate = crate::services::benchmarks::promotion::admission_gate();
        let _guard = gate.lock().await;
        if reason.trim().is_empty() || reason.len() > 16_384 {
            return Err(invalid("Revocation needs a bounded reason"));
        }
        self.qualification(id).await?;
        let mut tx = self.pool.begin().await?;
        sqlx::query("UPDATE selector_qualifications SET revoked_at=?,revocation_reason=? WHERE id=? AND revoked_at IS NULL").bind(now()).bind(reason).bind(id).execute(&mut *tx).await?;
        event(&mut tx, id, "qualification_revoked").await?;
        tx.commit().await?;
        // Nothing runs an interrupted qualification to notice the revocation.
        let mut record = self.qualification(id).await?;
        if record.status == INTERRUPTED {
            record.failure = Some("Qualification was revoked before completion".into());
            self.finish_qualification(&mut record).await?;
        }
        Ok(())
    }
}

/// Whether an unsettled first qualification may go on: nothing decided it,
/// and no unfinished control asked a judge whose call would need a replay.
fn resumable(record: &Record) -> bool {
    record.failure.is_none()
        && record.controls.iter().all(|control| {
            control.error.is_none() && (control.evaluation.is_some() || judges_unasked(control))
        })
}

/// Rendering is local preparation. Any judge result, failure or in-flight
/// placeholder may represent a paid call and must never be replayed here.
fn judges_unasked(control: &ControlResult) -> bool {
    control.judge_evaluations.iter().all(|evaluation| {
        evaluation.provenance == "render"
            && evaluation.judge.is_none()
            && evaluation.usage.is_none()
            && evaluation
                .details
                .as_ref()
                .is_none_or(|details| details["inFlight"] != true)
    })
}
