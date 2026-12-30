//! Run plans: their state, their summaries for the app, and what a restart recovers.
use super::app_stops::AppStop;
use super::attempts::{matches_scoring, ScoringKeys};
use super::*;

pub(super) const ACTIVE_RUN_IDS: &str = "SELECT id FROM run_plans
    WHERE state IN ('running','pausing','cancelling') ORDER BY created_at,rowid";
pub(super) const UNBAKED_RUN_IDS: &str = "SELECT id FROM run_plans p
    WHERE baked_at IS NULL AND paused_since IS NULL AND created_at+paused_ms<=?
    AND NOT EXISTS(SELECT 1 FROM workflow_campaign_cells c WHERE c.request_key=p.request_key)
    ORDER BY created_at,id";

/// One repetition, in the column order of the run_list projection.
#[derive(serde::Deserialize)]
pub(super) struct Cell {
    configuration: String,
    version: String,
    terminal_for_version: i64,
    outcome: Option<String>,
    evaluations: Option<String>,
    motion_scoring: Option<String>,
}

/// Resolve each published rubric once per listing, in batches on the
/// listing connection. Unchanged runs already have their final counts.
pub(super) async fn settled_cells(
    connection: &mut sqlx::SqliteConnection,
    rows: Vec<Cell>,
    keys: &mut HashMap<String, Option<String>>,
) -> Result<u64> {
    let missing: std::collections::HashSet<_> = rows
        .iter()
        .filter(|row| {
            row.terminal_for_version == 1
                && (row.evaluations.is_some() || row.motion_scoring.is_some())
                && !keys.contains_key(&row.version)
        })
        .map(|row| row.version.as_str())
        .collect();
    if !missing.is_empty() {
        let versions = sqlx::query(
            "SELECT id,manifest_json FROM benchmark_versions WHERE id IN (SELECT value FROM json_each(?))"
        )
        .bind(serde_json::to_string(&missing)?)
        .fetch_all(connection)
        .await?;
        if versions.len() != missing.len() {
            return Err(BenchmarkError::new(
                "validation",
                "Published version not found",
            ));
        }
        for version in versions {
            let id: String = version.get(0);
            let manifest = serde_json::from_str(version.get(1))?;
            let key = crate::services::benchmarks::runner::motion::identity(&id, &manifest);
            keys.insert(id, key);
        }
    }
    Ok(count_settled_cells(rows, keys))
}

/// A terminal repetition awaiting a panel is settled only once that entire
/// panel scores. Its first valid vote is not a completed measurement.
pub(super) fn count_settled_cells(rows: Vec<Cell>, keys: &HashMap<String, Option<String>>) -> u64 {
    let mut cells = HashMap::new();
    for row in rows {
        let key = keys.get(&row.version).and_then(|key| key.as_deref());
        let settled = row.terminal_for_version == 1
            && matches_scoring(row.motion_scoring.as_deref(), key)
            && row.evaluations.as_deref().is_none_or(|raw| {
                // Decode each history independently so a mistyped receipt
                // cannot prevent the remaining cells from being listed.
                serde_json::from_str::<Vec<Evaluation>>(raw).is_ok_and(|evaluations| {
                    crate::services::benchmarks::analysis::score_of(
                        (&row.version, key),
                        row.outcome.as_deref(),
                        None,
                        &evaluations,
                        None,
                    )
                    .is_some()
                })
            });
        *cells
            .entry((row.configuration, row.version))
            .or_insert(true) &= settled;
    }
    cells.values().filter(|settled| **settled).count() as u64
}

impl Store {
    pub async fn run(&self, id: &str) -> Result<BenchmarkRun> {
        self.read_run(id, &mut ScoringKeys::default()).await
    }

    async fn read_run(&self, id: &str, keys: &mut ScoringKeys) -> Result<BenchmarkRun> {
        let r = sqlx::query(
            "SELECT state,revision,created_at,updated_at,request_json,baked_at,paused_ms,paused_since FROM run_plans WHERE id=?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| BenchmarkError::new("validation", "Run not found"))?;
        // Detailed output is loaded only through the evidence endpoint. Every
        // attempt is loaded: a full suite at three repetitions is over a
        // thousand, and a run missing some would plan, resume and bake wrong.
        let rows = sqlx::query(
            "SELECT version_id,json_set(data_json,'$.output',NULL),json_type(data_json,'$.motionScoring'),
                    (SELECT kind FROM attempt_evidence_holds WHERE attempt_id=attempts.id)
             FROM attempts WHERE run_id=? ORDER BY rowid",
        )
        .bind(id)
        .fetch_all(&self.pool)
        .await?;
        let mut attempts = Vec::with_capacity(rows.len());
        for row in rows {
            let mut attempt = keys.read(self, &row).await?;
            // The scheduler and run view need a visible wait. Keep the actual
            // reason intact in the evidence row for retry and audit.
            if let Some(kind) = row.try_get::<Option<EvidenceHold>, _>(3)? {
                use crate::services::benchmarks::runner::{EVIDENCE_WAIT, HELD};
                if !crate::services::benchmarks::analysis::is_superseded(&attempt) {
                    let label = match kind {
                        EvidenceHold::Seal => EVIDENCE_WAIT,
                        EvidenceHold::Review => HELD,
                    };
                    if !attempt
                        .reason
                        .as_deref()
                        .is_some_and(|r| r.starts_with(label))
                    {
                        attempt.reason = Some(label.to_owned());
                    }
                }
            }
            attempts.push(attempt);
        }
        Ok(BenchmarkRun {
            id: id.into(),
            state: r.get(0),
            revision: r.get(1),
            created_at: r.get(2),
            updated_at: r.get(3),
            baked_at: r.get(5),
            paused_ms: r.get(6),
            paused_since: r.get(7),
            request: serde_json::from_str(r.get(4))?,
            attempts,
        })
    }

    /// Admission needs the live plan, without reading every attempt and
    /// resolving every scoring version again for each candidate and judge.
    pub(in crate::services::benchmarks) async fn run_request(
        &self,
        id: &str,
    ) -> Result<RunRequest> {
        let raw: String = sqlx::query_scalar("SELECT request_json FROM run_plans WHERE id=?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or_else(|| BenchmarkError::new("validation", "Run not found"))?;
        Ok(serde_json::from_str(&raw)?)
    }

    pub async fn run_state(&self, id: &str) -> Result<String> {
        sqlx::query_scalar::<_, String>("SELECT state FROM run_plans WHERE id=?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or_else(|| BenchmarkError::new("validation", "Run not found"))
    }

    /// The outcome as recorded, before any evidence is read into it.
    pub async fn stored_outcome(&self, id: &str) -> Result<Option<String>> {
        Ok(sqlx::query_scalar::<_, Option<String>>(
            "SELECT json_extract(data_json,'$.outcome') FROM attempts WHERE id=?
             UNION ALL SELECT json_extract(data_json,'$.outcome') FROM workflow_steps WHERE attempt_id=? LIMIT 1",
        )
        .bind(id)
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .flatten())
    }

    /// Recent history needs plans and counts, never serialized attempt evidence.
    pub async fn runs(&self) -> Result<Vec<RunSummary>> {
        // One listing at a time: each starts from the figures the one before
        // kept (see `run_list`), and its snapshot is taken after it waited.
        let mut kept = self.run_list.lock().await;
        // The count and live-child projections share one read snapshot. A step
        // completing between them must not make an older root look active.
        let mut tx = self.pool.begin().await?;
        let rows = super::run_list::newest(&mut tx, &mut kept).await?;
        drop(kept);
        let run_ids: Vec<String> = rows.iter().map(|row| row.id.clone()).collect();
        let mut workflow_activity = workflow_activity(&mut tx, &run_ids).await?;
        tx.commit().await?;
        let mut summaries = Vec::with_capacity(rows.len());
        for r in rows {
            let figures = &r.figures;
            let (attention, warning) = run_issues(figures.issues.clone());
            summaries.push(RunSummary {
                request: serde_json::from_str(&r.request_json)?,
                attempt_count: figures.attempt_count as u64,
                settled_count: figures.settled_count as u64,
                cell_count: figures.cell_count as u64,
                settled_cell_count: figures.settled_cells,
                observed_selections: observed_selections(figures.observed_selections.as_deref()),
                open_cells: open_cells(figures.open_cells.as_deref()),
                attention,
                warning,
                workflow_result: figures
                    .workflow_result
                    .as_deref()
                    .and_then(|raw| serde_json::from_str(raw).ok()),
                workflow_activity: workflow_activity.remove(&r.id).unwrap_or_default(),
                id: r.id,
                state: r.state,
                revision: r.revision,
                created_at: r.created_at,
                updated_at: r.updated_at,
                baked_at: r.baked_at,
                paused_ms: r.paused_ms,
                paused_since: r.paused_since,
            });
        }
        Ok(summaries)
    }

    /// Runs the dispatcher acts on: running, pausing or cancelling, oldest
    /// first. Paused runs and runs that need attention wait for the operator
    /// and are not loaded.
    pub async fn active_runs(&self) -> Result<Vec<BenchmarkRun>> {
        let ids = sqlx::query_scalar::<_, String>(ACTIVE_RUN_IDS)
            .fetch_all(&self.pool)
            .await?;
        let mut out = Vec::new();
        for id in ids {
            out.push(self.run(&id).await?);
        }
        Ok(out)
    }

    pub async fn all_runs(&self) -> Result<Vec<BenchmarkRun>> {
        let mut keys = ScoringKeys::default();
        let mut out = Vec::new();
        let mut offset = 0;
        loop {
            let ids = sqlx::query_scalar::<_, String>(
                "SELECT id FROM run_plans ORDER BY created_at,id LIMIT 100 OFFSET ?",
            )
            .bind(offset)
            .fetch_all(&self.pool)
            .await?;
            let count = ids.len();
            for id in ids {
                out.push(self.read_run(&id, &mut keys).await?);
            }
            if count < 100 {
                break;
            }
            offset += 100;
        }
        Ok(out)
    }

    /// The ids of runs whose window, time spent paused left out, closed at
    /// or before `cutoff` (a paused run's window waits) and whose
    /// cells are not final yet, oldest first, leaving out the runs a workflow
    /// campaign owns. Only ids: the caller loads a run once it may bake it.
    pub async fn unbaked_run_ids(&self, cutoff: i64) -> Result<Vec<String>> {
        Ok(sqlx::query_scalar::<_, String>(UNBAKED_RUN_IDS)
            .bind(cutoff)
            .fetch_all(&self.pool)
            .await?)
    }

    /// Replaces a run's request: how a run inside its window grows by the
    /// cases added to it.
    pub async fn set_run_request(&self, id: &str, request: &RunRequest) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("UPDATE run_plans SET request_json=?,revision=revision+1 WHERE id=?")
            .bind(serde_json::to_string(request)?)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        event(&mut tx, id, "run_changed").await?;
        tx.commit().await?;
        Ok(())
    }

    /// Rebind only unstarted work on explicit resume. Sealed answers, prior
    /// attempts and their observed runtime remain immutable evidence.
    pub async fn refresh_pending_runtime(&self, id: &str, request: &RunRequest) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        for configuration in &request.configurations {
            sqlx::query("UPDATE attempts SET data_json=json_set(data_json,'$.configuration',json(?)) WHERE run_id=? AND configuration_id=? AND phase='pending' AND json_extract(data_json,'$.evidenceHash') IS NULL AND json_extract(data_json,'$.output') IS NULL")
                .bind(serde_json::to_string(configuration)?)
                .bind(id)
                .bind(&configuration.id)
                .execute(&mut *tx).await?;
        }
        sqlx::query("UPDATE run_plans SET request_json=?,revision=revision+1 WHERE id=?")
            .bind(serde_json::to_string(request)?)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        event(&mut tx, id, "run_changed").await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn set_run_state(&self, id: &str, state: &str) -> Result<()> {
        self.set_run_state_at(id, state, now()).await
    }

    /// Moves a run to `state` as of `at`: how a run baked after its window
    /// closed is completed at the time its last cell settled.
    pub async fn set_run_state_at(&self, id: &str, state: &str, at: i64) -> Result<()> {
        self.move_run(id, state, at, AppStop::Over).await?;
        Ok(())
    }

    /// A flight can settle and release its seat after the scheduler reads
    /// the attempts. Attempt writes name the run in the event log without
    /// advancing the plan revision. Check both under the same writer lock
    /// as the move, before touching the app's stop or any activity spans.
    pub(in crate::services::benchmarks) async fn finish_if_unchanged(
        &self,
        id: &str,
        state: &str,
        revision: i64,
        since: i64,
    ) -> Result<bool> {
        let mut tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        let current: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM run_plans
             WHERE id=?1 AND state='running' AND revision=?2 AND baked_at IS NULL
             AND NOT EXISTS(SELECT 1 FROM benchmark_events WHERE sequence>?3 AND entity_id=?1)
             AND NOT EXISTS(SELECT 1 FROM attempts WHERE run_id=?1 AND phase<>'terminal'
                 AND NOT (?4='needs_attention' AND phase='pending')))",
        )
        .bind(id)
        .bind(revision)
        .bind(since)
        .bind(state)
        .fetch_one(&mut *tx)
        .await?;
        if !current {
            return Ok(false);
        }
        Self::move_run_in(tx, id, state, now(), AppStop::Over).await
    }

    /// Moves a run as [`Self::set_run_state_at`] does, with what the move
    /// means for the app's own stop of it; false when that keeps it put.
    pub(super) async fn move_run(
        &self,
        id: &str,
        state: &str,
        at: i64,
        stop: AppStop,
    ) -> Result<bool> {
        let tx = self.pool.begin_with("BEGIN IMMEDIATE").await?;
        Self::move_run_in(tx, id, state, at, stop).await
    }

    async fn move_run_in(
        mut tx: sqlx::Transaction<'_, sqlx::Sqlite>,
        id: &str,
        state: &str,
        at: i64,
        stop: AppStop,
    ) -> Result<bool> {
        if !stop.record(&mut tx, id, state, at).await? {
            return Ok(false);
        }
        // A turn that fails while the owner stops the run never takes the
        // stop back: needs_attention leaves a cancelling or cancelled run be.
        // Nor does a tick that read the run before the stop and then found
        // nothing of it flying: completed leaves it be, and the stop ends it.
        // A pause's time is kept apart, so the run's window leaves it out.
        sqlx::query("UPDATE run_plans SET state=?1,revision=revision+1,updated_at=?2,paused_ms=paused_ms+CASE WHEN paused_since IS NOT NULL AND ?1<>'paused' THEN MAX(0,?2-paused_since) ELSE 0 END,paused_since=CASE WHEN ?1='paused' THEN COALESCE(paused_since,?2) ELSE NULL END WHERE id=?3 AND NOT (?1 IN ('needs_attention','completed') AND state IN ('cancelling','cancelled'))")
            .bind(state)
            .bind(at)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        let effective: String = sqlx::query_scalar("SELECT state FROM run_plans WHERE id=?")
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
        let rows = sqlx::query("SELECT id,phase,json_extract(data_json,'$.activity') FROM attempts WHERE run_id=? AND phase<>'terminal'")
            .bind(id).fetch_all(&mut *tx).await?;
        for row in rows {
            let mut activity: Option<AttemptActivity> = row
                .get::<Option<String>, _>(2)
                .map(|value| serde_json::from_str(&value))
                .transpose()?;
            if effective == "running"
                && activity.as_ref().is_some_and(|history| {
                    history
                        .spans
                        .last()
                        .is_some_and(|span| span.finished_at.is_none())
                })
            {
                continue;
            }
            let kind = match effective.as_str() {
                "needs_attention"
                    if activity
                        .as_ref()
                        .and_then(|history| history.spans.last())
                        .is_some_and(|span| {
                            span.kind == ActivityKind::Execution && span.finished_at.is_none()
                        }) =>
                {
                    continue
                }
                "running" if matches!(row.get::<&str, _>(1), "pending" | "awaiting_judges") => {
                    Some(ActivityKind::Waiting)
                }
                "running" | "pausing" | "cancelling" => continue,
                _ => None,
            };
            crate::services::benchmarks::activity::record(&mut activity, kind, at);
            sqlx::query(
                "UPDATE attempts SET data_json=json_set(data_json,'$.activity',json(?)) WHERE id=?",
            )
            .bind(serde_json::to_string(&activity)?)
            .bind(row.get::<&str, _>(0))
            .execute(&mut *tx)
            .await?;
        }
        event(&mut tx, id, "run_changed").await?;
        tx.commit().await?;
        Ok(true)
    }

    pub async fn recover(&self) -> Result<()> {
        // Do not turn application downtime into work or queue time.
        let last_beat = self.last_beat().await?;
        let rows = sqlx::query("SELECT id,json_extract(data_json,'$.activity') FROM attempts WHERE phase<>'terminal' AND json_type(data_json,'$.activity')='object'")
            .fetch_all(&self.pool).await?;
        for row in rows {
            let mut activity: Option<AttemptActivity> =
                serde_json::from_str(row.get::<&str, _>(1))?;
            let stopped_at = last_beat.unwrap_or_else(|| {
                if let Some(history) = &mut activity {
                    history.complete = false;
                    history
                        .spans
                        .last()
                        .map_or(history.recorded_from, |span| span.started_at)
                } else {
                    now()
                }
            });
            crate::services::benchmarks::activity::record(&mut activity, None, stopped_at);
            sqlx::query(
                "UPDATE attempts SET data_json=json_set(data_json,'$.activity',json(?)) WHERE id=?",
            )
            .bind(serde_json::to_string(&activity)?)
            .bind(row.get::<&str, _>(0))
            .execute(&self.pool)
            .await?;
        }
        self.park_workflow_campaigns().await?;
        self.recover_qualifications().await?;
        // Never retry an attempt that may have crossed the host acceptance boundary.
        // A rendering awaiting its panel has a sealed generation; its run asks the
        // panel after resume, and reconciliation settles any judge turn cut off.
        let rows = sqlx::query_scalar::<_, String>(
            "SELECT data_json FROM attempts WHERE phase NOT IN ('pending','terminal','awaiting_judges')",
        )
        .fetch_all(&self.pool)
        .await?;
        // A workflow root the stop cut off mid-trajectory gets the downtime
        // back from when the service was last alive.
        let alive = self.last_beat().await?;
        for data in rows {
            let mut a: Attempt = serde_json::from_str(&data)?;
            if let Some(from) = alive {
                if a.configuration.execution_profile != "workflow_policy" {
                    self.open_root_credit(&a.id, &a.run_id, from, "stranded")
                        .await?;
                }
            }
            a.phase = "interrupted".into();
            if a.evidence_hash.is_none()
                || a.outcome.is_none()
                || a.outcome.as_deref() == Some("interrupted")
            {
                a.outcome = Some("interrupted".into());
            }
            // A sealed failure can still be awaiting its replacement. Its
            // original reason determines throttling and permanent refusals.
            if a.outcome.as_deref() != Some("infrastructure_failure") {
                a.reason = Some(
                    "Application restarted; reconcile committed host evidence before any further dispatch.".into(),
                );
            }
            self.save_attempt(&a).await?;
        }
        self.list_runs_left_running(alive).await?;
        // A stop the restart cut short stays a stop: the runner closes it
        // once nothing of the run flies, as it would have before.
        sqlx::query("UPDATE run_plans SET state='needs_attention',revision=revision+1 WHERE state IN ('running','pausing')").execute(&self.pool).await?;
        let rows = sqlx::query_scalar::<_, String>(
            "SELECT data_json FROM schedules WHERE enabled=1 AND next_due_at<?",
        )
        .bind(now())
        .fetch_all(&self.pool)
        .await?;
        for data in rows {
            let mut s: Schedule = serde_json::from_str(&data)?;
            s.missed = true;
            s.enabled = false;
            self.save_schedule(&s).await?;
        }
        Ok(())
    }
}

/// The distinct selections a run's acknowledged attempts ran with, from rows
/// of `[configuration id, effort, fast mode as 0 or 1]`.
pub(super) fn observed_selections(rows: Option<&str>) -> Vec<ObservedRunSelection> {
    let rows: Vec<(String, Option<String>, Option<i64>)> = rows
        .and_then(|rows| serde_json::from_str(rows).ok())
        .unwrap_or_default();
    let mut selections: Vec<ObservedRunSelection> = Vec::new();
    for (configuration_id, effort, fast_mode) in rows {
        let selection = ObservedRunSelection {
            configuration_id,
            effort,
            fast_mode: fast_mode.map(|fast| fast != 0),
        };
        if !selections.contains(&selection) {
            selections.push(selection);
        }
    }
    selections
}

/// Keep the first actionable cause in query priority order and the newest
/// transient failure or current quota wait separately. Neither hides an older blocker.
pub(super) fn run_issues(raw: Option<String>) -> (Option<RunAttention>, Option<RunWarning>) {
    type Issue = (Option<String>, String, String, Option<i64>);
    let issues: Vec<Issue> = raw
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    let mut attention = None;
    let mut warning: Option<RunWarning> = None;
    for (outcome, reason, attempt_id, finished_at) in issues {
        if let Some(kind) = temporary_provider_issue(outcome.as_deref(), &reason) {
            let occurred_at = finished_at.unwrap_or_default();
            if warning.as_ref().is_none_or(|before| {
                before.kind != "quota_wait"
                    && (kind == "quota_wait" || occurred_at > before.occurred_at)
            }) {
                warning = Some(RunWarning {
                    attempt_id,
                    occurred_at,
                    kind: kind.into(),
                });
            }
        } else if attention.is_none() {
            attention = Some(RunAttention { outcome, reason });
        }
    }
    (attention, warning)
}

pub(super) fn temporary_provider_issue(
    outcome: Option<&str>,
    reason: &str,
) -> Option<&'static str> {
    if !matches!(outcome, None | Some("infrastructure_failure")) {
        return None;
    }
    // Inspect only the error message, never identifiers or quoted payload data.
    let parsed: serde_json::Value;
    let message = if reason.trim_start().starts_with('{') {
        parsed = serde_json::from_str(reason).ok()?;
        if outcome.is_none()
            && ["kind", "type"]
                .iter()
                .any(|key| parsed["data"][key] == "account_quota_wait")
        {
            return Some("quota_wait");
        }
        parsed.get("message")?.as_str()?
    } else {
        reason
    }
    .to_ascii_lowercase();
    outcome?;
    if [
        "rate limit",
        "rate_limit",
        "ratelimit",
        "rate-limit",
        "too many requests",
    ]
    .iter()
    .any(|signal| message.contains(signal))
    {
        Some("rate_limited")
    } else if [
        "overloaded_error",
        "model is overloaded",
        "server is overloaded",
        "service may be temporarily overloaded",
        "currently overloaded",
    ]
    .iter()
    .any(|signal| message.contains(signal))
    {
        Some("provider_overloaded")
    } else {
        // HTTP 429 alone can also mean exhausted quota or insufficient funds.
        None
    }
}
