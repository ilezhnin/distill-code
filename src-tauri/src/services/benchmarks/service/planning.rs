//! From a request to a run: what it owes, in which order, its preview, its start, and what joins or restarts later.
use super::*;

pub(in super::super) const MATRIX_ORDER_ALGORITHM: &str = "sha256-cell-order-v1";

fn overflow() -> BenchmarkError {
    BenchmarkError::new("validation", "The execution budget is too large")
}

/// Discovery reserves seats. Only the execution plan multiplies them by samples.
pub(in super::super) fn judge_seats(draft: &BenchmarkDraft) -> Result<usize> {
    Ok(judge_panel::frozen(draft, &[])?.map_or(MAX_JUDGES, |panel| panel.len()))
}

fn execution_count(draft: &BenchmarkDraft) -> Result<u32> {
    let issues = runner::validate_judge_input(draft);
    if !issues.is_empty() {
        return Err(BenchmarkError::new("validation", issues.join("; ")));
    }
    let judges = if draft.evaluator.kind == "rubric" {
        judge_seats(draft)?
            .checked_mul(runner::judge_samples(draft))
            .ok_or_else(overflow)?
    } else {
        0
    };
    let turns = draft.workflow.as_ref().map_or(1, |w| w.steps.len());
    u32::try_from(turns.checked_add(judges).ok_or_else(overflow)?).map_err(|_| overflow())
}

fn reject_fast(request: &RunRequest) -> Result<()> {
    if request
        .configurations
        .iter()
        .chain(
            request
                .workflow_policy
                .iter()
                .flat_map(|policy| &policy.candidates),
        )
        .any(|configuration| configuration.fast_mode == Some(true))
    {
        return Err(BenchmarkError::new(
            "validation",
            "Benchmarks never run fast mode; choose the configuration without it",
        ));
    }
    Ok(())
}

/// Whether `configuration` runs `case` at all: a repository case runs only on
/// a protected_repository configuration and a bounded text case only on a
/// native_text one, so one run of a model carries one configuration per
/// profile and pairs each case with its own. Other profiles pair as before.
pub(in crate::services) fn fits(case: &BenchmarkDraft, configuration: &Configuration) -> bool {
    match configuration.execution_profile.as_str() {
        "native_text" => !repository::is_repository_case(case),
        "protected_repository" => repository::is_repository_case(case),
        _ => true,
    }
}

/// A plan owes every cell of a case on a configuration that runs it, its
/// candidate's own cases included, unless it was admitted before author
/// cells were measured: such a plan never owed the cases its candidate
/// helped write.
pub(in super::super) fn owed(
    request: &RunRequest,
    version: &BenchmarkVersion,
    configuration: &Configuration,
) -> bool {
    fits(&version.manifest, configuration)
        && (request.measures_author_cells()
            || !routing::authored_by_candidate(&version.manifest, configuration))
}

/// The cells a plan creates, in its seeded order: every repetition of every
/// owed pair, so each case runs only on the configuration of its profile.
pub(in super::super) fn planned_cells(
    request: &RunRequest,
    versions: &[BenchmarkVersion],
) -> Result<Vec<(String, Configuration, u32)>> {
    let by_id: HashMap<&str, &BenchmarkVersion> =
        versions.iter().map(|v| (v.id.as_str(), v)).collect();
    Ok(randomized_matrix(request)?
        .into_iter()
        .filter(|(version, configuration, _)| {
            by_id
                .get(version.as_str())
                .is_some_and(|v| owed(request, v, configuration))
        })
        .collect())
}

/// The cases no configuration of their profile can run, named for the operator.
pub(in super::super) fn profile_gaps(
    versions: &[BenchmarkVersion],
    configurations: &[Configuration],
) -> Vec<String> {
    versions
        .iter()
        .filter(|v| !configurations.iter().any(|c| fits(&v.manifest, c)))
        .map(|v| {
            format!(
                "{}: add the {} configuration of this model to run this case",
                v.manifest.name,
                if repository::is_repository_case(&v.manifest) {
                    "repository"
                } else {
                    "native text"
                }
            )
        })
        .collect()
}

/// `request` with `joining` added: the same model on execution profiles the
/// run does not have yet, so cases of those profiles can join it.
pub(in super::super) fn join_configurations(
    request: &RunRequest,
    joining: &[Configuration],
) -> Result<RunRequest> {
    let mut joined = request.clone();
    for configuration in joining {
        if request.configurations.contains(configuration) {
            continue;
        }
        // The same model, effort and fast mode; the account may differ, as
        // a row names the account of its newest attempt and accounts of one
        // provider are quota pools of the same model.
        let same_model = request.configurations.iter().any(|c| {
            c.provider_id == configuration.provider_id
                && c.model_id == configuration.model_id
                && c.effort == configuration.effort
                && c.fast_mode.unwrap_or(false) == configuration.fast_mode.unwrap_or(false)
        });
        let taken = joined.configurations.iter().any(|c| {
            c.execution_profile == configuration.execution_profile || c.id == configuration.id
        });
        if !same_model || taken {
            return Err(BenchmarkError::new(
                "validation",
                "A run takes another configuration only for the same model on an execution profile it does not have yet",
            ));
        }
        joined.configurations.push(configuration.clone());
    }
    Ok(joined)
}

/// Executions a plan owes: every owed cell's turns and judge reservation, per repetition.
pub(in super::super) fn checked_owed_executions<'a>(
    versions: impl IntoIterator<Item = &'a BenchmarkVersion>,
    request: &RunRequest,
) -> Result<u32> {
    let mut turns = 0u32;
    for version in versions {
        let count = execution_count(&version.manifest)?;
        for configuration in &request.configurations {
            if owed(request, version, configuration) {
                turns = turns.checked_add(count).ok_or_else(overflow)?;
            }
        }
    }
    turns.checked_mul(request.repetitions).ok_or_else(overflow)
}

#[cfg(test)]
pub(in super::super) fn owed_executions(
    versions: &[BenchmarkVersion],
    request: &RunRequest,
) -> u32 {
    checked_owed_executions(versions, request).expect("valid test plan")
}

/// Only an explicit addition to the matrix authorizes more executions. The
/// original versions come first in `cases`. Count them on the old profiles
/// so a new profile can also pick up an existing case. Attempts (including
/// retries and superseded repetitions) never determine the allowance.
fn extension_budget(
    original: &RunRequest,
    extended: &RunRequest,
    cases: &[BenchmarkVersion],
) -> Result<u32> {
    let total = checked_owed_executions(cases, extended)?;
    let previous = checked_owed_executions(&cases[..original.version_ids.len()], original)?;
    if previous > original.max_executions {
        return Err(BenchmarkError::new(
            "validation",
            "The saved execution budget is insufficient",
        ));
    }
    let added = total.checked_sub(previous).ok_or_else(overflow)?;
    original
        .max_executions
        .checked_add(added)
        .ok_or_else(overflow)
}

/// A repetition of a case not yet started, as a run plans it.
pub(in super::super) fn pending_attempt(
    run_id: &str,
    version_id: &str,
    configuration: &Configuration,
    repetition: u32,
) -> Attempt {
    Attempt {
        carried_from: None,
        motion_scoring: None,
        pre_answer_refusals: 0,
        infrastructure_retries: 0,
        id: uuid::Uuid::new_v4().to_string(),
        run_id: run_id.to_owned(),
        version_id: version_id.to_owned(),
        configuration: configuration.clone(),
        repetition,
        phase: "pending".into(),
        outcome: None,
        reason: None,
        wait_until: None,
        session_id: None,
        host_run_id: None,
        observed: None,
        started_at: None,
        finished_at: None,
        duration_ms: None,
        output: None,
        evidence_hash: None,
        usage: TokenUsage::default(),
        evaluations: Vec::new(),
        event_cursor: 0,
        workflow_steps: Vec::new(),
        native_execution_ms: None,
        resolved_model: None,
        repository_result: None,
        collection_context: None,
        sandbox_admission: None,
        account_load: None,
        phase_times: None,
        activity: Some(AttemptActivity {
            recorded_from: now(),
            complete: true,
            spans: vec![ActivitySpan {
                kind: ActivityKind::Waiting,
                started_at: now(),
                finished_at: None,
            }],
        }),
        credit_use: None,
    }
}

/// A cell the run never measured and never will: no repetition to restart or drop.
/// Whether resuming its run checks `attempt`'s sealed answer again instead of
/// measuring the case anew: its turn finished and was sealed, and its check
/// ended without a verdict (the sandbox failed, the evaluator did, or the run
/// stopped while the check waited). The answer is paid for; only the check is
/// owed.
pub(in super::super) fn rechecked_on_resume(attempt: &Attempt) -> bool {
    attempt.phase == "terminal"
        && attempt.outcome.as_deref() == Some("evaluation_error")
        && attempt.evidence_hash.is_some()
        && attempt.workflow_steps.is_empty()
}

pub(in super::super) fn never_measured(attempts: &[Attempt]) -> bool {
    attempts
        .iter()
        .all(|a| matches!(a.outcome.as_deref(), Some("excluded" | "unsupported")))
}

pub(in super::super) fn window_closed_message(run: &BenchmarkRun) -> String {
    let closed = chrono::DateTime::from_timestamp_millis(analysis::window_closes(run))
        .map(|at| at.format("%Y-%m-%d %H:%M UTC").to_string())
        .unwrap_or_default();
    format!("The run's 24-hour window closed at {closed}; its results are final. Start a new run.")
}

pub(in super::super) fn matrix_order_seed(request_key: &str) -> String {
    fixtures::hash(format!("{MATRIX_ORDER_ALGORITHM}\0{request_key}").as_bytes())
}

pub(in super::super) fn randomized_matrix(
    request: &RunRequest,
) -> Result<Vec<(String, Configuration, u32)>> {
    let seed = matrix_order_seed(&request.request_key);
    let mut cells = Vec::new();
    for repetition in 0..request.repetitions {
        for version in &request.version_ids {
            for configuration in &request.configurations {
                let priority = fixtures::hash(&serde_json::to_vec(&(
                    &seed,
                    version,
                    &configuration.id,
                    repetition,
                ))?);
                cells.push((priority, version.clone(), configuration.clone(), repetition));
            }
        }
    }
    cells.sort_by(|a, b| (&a.0, &a.1, &a.2.id, a.3).cmp(&(&b.0, &b.1, &b.2.id, b.3)));
    Ok(cells
        .into_iter()
        .map(|(_, version, configuration, repetition)| (version, configuration, repetition))
        .collect())
}

/// Start and extension publish pending attempts under the plan's writer lock.
async fn insert_pending(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    attempt: &Attempt,
) -> Result<()> {
    sqlx::query("INSERT INTO attempts(id,run_id,version_id,configuration_id,repetition,phase,data_json) VALUES(?,?,?,?,?,'pending',?)")
        .bind(&attempt.id)
        .bind(&attempt.run_id)
        .bind(&attempt.version_id)
        .bind(&attempt.configuration.id)
        .bind(i64::from(attempt.repetition))
        .bind(serde_json::to_string(attempt)?)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(in super::super) enum Restart {
    Resume,
    Extension,
    Automatic,
}

impl BenchmarkService {
    pub(in crate::services) async fn planned_executions(
        &self,
        request: &RunRequest,
    ) -> Result<usize> {
        self.store.planned_executions(request).await
    }

    pub async fn preview_run(&self, request: &RunRequest) -> Result<RunPreview> {
        request.check_judge_policy()?;
        let request = &request.clone().with_current_author_policy();
        self.store
            .require_current_versions(&request.version_ids)
            .await?;
        let mut issues = Vec::new();
        let mut versions = Vec::new();
        for id in &request.version_ids {
            versions.push(self.store.version(id).await?);
        }
        let count = checked_owed_executions(&versions, request)?;
        if let Err(error) = reject_fast(request) {
            issues.push(error.message);
        }
        if let Some(policy) = &request.workflow_policy {
            policy.validate(self, request, &versions).await?;
        } else if request
            .configurations
            .iter()
            .any(|c| c.execution_profile == "workflow_policy")
        {
            return Err(BenchmarkError::new(
                "validation",
                "A workflow policy column requires its frozen policy",
            ));
        }
        let workers = request
            .workflow_policy
            .as_ref()
            .map(|policy| &policy.candidates)
            .unwrap_or(&request.configurations);
        if request
            .author_policy
            .as_deref()
            .is_some_and(|policy| policy != AUTHOR_CELLS_MEASURED)
        {
            issues.push("Unknown author-cell policy".into());
        }
        if !versions.is_empty()
            && request
                .configurations
                .iter()
                .any(|c| !versions.iter().any(|v| owed(request, v, c)))
        {
            issues.push(
                "A configuration owes none of the selected cases: its candidate authored them, or they run on another execution profile".into(),
            );
        }
        // Quota and capacity batches are retired; a version published for one
        // measures nothing the boards read.
        if versions
            .iter()
            .any(|v| v.manifest.measurement_profile != TASK_METRICS)
        {
            issues.push(RETIRED_PROFILE.into());
        }
        // A pinned runtime that changed since selection would fail every cell.
        let mut runtimes: HashMap<(String, Option<String>), Vec<InventoryModel>> = HashMap::new();
        for c in workers {
            // Research policies retain unavailable alternatives in their frozen
            // pool; each step checks admission and records its feasible subset.
            if request.workflow_policy.is_some() {
                continue;
            }
            if let Err(error) = self.backend.readiness(c).await {
                issues.push(error.message);
            }
            let Some(pinned) = c.inventory_revision.as_ref() else {
                continue;
            };
            let key = (c.provider_id.clone(), c.account_id.clone());
            if !runtimes.contains_key(&key) {
                match self
                    .backend
                    .inventory(&c.provider_id, c.account_id.as_deref(), false)
                    .await
                {
                    Ok(models) => {
                        runtimes.insert(key.clone(), models);
                    }
                    Err(error) => {
                        issues.push(format!(
                            "Runtime inventory is unavailable: {}",
                            error.message
                        ));
                        continue;
                    }
                }
            }
            let model = runtimes[&key].iter().find(|m| {
                m.configuration.model_id == c.model_id
                    && m.configuration.execution_profile == c.execution_profile
            });
            if let Some(model) = model.filter(|model| !model.available) {
                issues.push(
                    model
                        .reason
                        .clone()
                        .unwrap_or_else(|| "Configuration is unavailable".into()),
                );
            }
            let current = model.and_then(|m| m.configuration.inventory_revision.as_ref());
            if current != Some(pinned) {
                issues.push(
                    "Runtime changed since this configuration was selected; refresh it".into(),
                );
            }
            // A model that lists levels runs an unset effort at the CLI's
            // "default", which no analysis counts (see `effort`).
            if let Some(model) = model.filter(|model| effort::left_to_the_cli(c, model)) {
                issues.push(format!(
                    "Configuration {} ({}) leaves its reasoning effort to the CLI; choose one of the levels the model lists: {}",
                    c.id,
                    c.model_name.as_deref().unwrap_or(&c.model_id),
                    model.efforts.join(", "),
                ));
            }
        }
        if request.request_key.trim().is_empty() || request.request_key.len() > 256 {
            issues.push("A bounded idempotency request key is required".into());
        }
        if request.version_ids.is_empty()
            || request.configurations.is_empty()
            || request.repetitions == 0
            || request.repetitions > 100
            || count > request.max_executions
        {
            issues.push("Select cases and configurations within the explicit execution budget, with 1 to 100 repetitions".into());
        }
        if request.timeout_seconds == 0 || request.timeout_seconds > MAX_TIME_LIMIT_SECONDS {
            issues.push(format!(
                "Run time limit must be between 1 and {MAX_TIME_LIMIT_SECONDS} seconds"
            ));
        }
        // A sandbox test signs in with a lease of the app's grant, which must
        // outlast it: a limit no fresh grant covers would never start.
        let mut too_long = std::collections::BTreeSet::new();
        for c in workers {
            if let Some(provider) =
                crate::services::agent_host::execution::NativeProvider::for_harness(&c.provider_id)
                    .filter(|provider| crate::services::credential_lease::leased(*provider))
                    .filter(|provider| {
                        matches!(
                            c.execution_profile.as_str(),
                            "native_text" | "protected_repository"
                        ) && !crate::services::credential_lease::fresh_grant_covers(
                            *provider,
                            request.timeout_seconds,
                        )
                    })
            {
                too_long.insert(provider.key());
            }
        }
        for provider in too_long {
            issues.push(format!(
                "The time limit is longer than a {provider} sign-in lasts, so its tests could never start; choose a shorter time limit"
            ));
        }
        let mut ids = std::collections::HashSet::new();
        for v in &request.version_ids {
            if !ids.insert(v) {
                issues.push("Duplicate version in matrix".into());
            }
        }
        let mut ids = std::collections::HashSet::new();
        let mut identities = std::collections::HashSet::new();
        for c in &request.configurations {
            if !identities.insert(analysis::leaderboard_key(c)) {
                issues.push("Duplicate configuration identity in matrix".into());
            }
            if !ids.insert(&c.id) {
                issues.push("Duplicate configuration ID in matrix".into());
            }
            if c.id.is_empty() || c.model_id.is_empty() || c.provider_id.is_empty() {
                issues.push("Configuration requires ID, provider and model".into());
            }
            // Nobody could tell which effort such a cell measured, so no
            // analysis would count it (see `effort`).
            if effort::names_cli_default(c.effort.as_deref()) {
                issues.push(format!(
                    "Configuration {} ({}) leaves its reasoning effort to the CLI; \"{}\" is not an effort level, so choose one the model lists",
                    c.id,
                    c.model_name.as_deref().unwrap_or(&c.model_id),
                    effort::CLI_DEFAULT_EFFORT,
                ));
            }
        }
        for version in &versions {
            fixtures::verify_blob(&self.store.root, &version.content_hash, &version.manifest)
                .await?;
            // Only the pairs the run plans are checked.
            for config in workers.iter().filter(|c| fits(&version.manifest, c)) {
                if let Some(reason) = self.backend.unsupported(config, &version.manifest) {
                    issues.push(reason);
                }
            }
        }
        if let Err(error) = self.check_selector_plan(request, &versions, None).await {
            issues.push(error.message);
        }
        // A case no configuration of its profile runs is named once.
        issues.extend(profile_gaps(&versions, workers));
        issues.sort();
        issues.dedup();
        let mut seen = std::collections::HashSet::new();
        let execution_order = if (1..=100).contains(&request.repetitions) {
            randomized_matrix(request)?
                .into_iter()
                .filter_map(|(version, _, _)| seen.insert(version.clone()).then_some(version))
                .collect()
        } else {
            Vec::new()
        };
        Ok(RunPreview{valid:issues.is_empty(),issues,execution_count:count,estimated_cost:None,cost_reason:"Provider does not expose a binding spend estimate; explicit task and time limits apply".into(),execution_order})
    }

    pub async fn start_run(&self, request: RunRequest) -> Result<BenchmarkRun> {
        self.start_run_replacing(request, None).await
    }

    /// An explicitly confirmed new sitting seals the previous one in the
    /// same transaction that admits the new plan. Failed admission preserves it.
    pub async fn start_run_replacing(
        &self,
        request: RunRequest,
        replace_run_id: Option<&str>,
    ) -> Result<BenchmarkRun> {
        // The run records how many attempts of a configuration it flies at
        // once, before the request is compared with a saved plan: unless the
        // operator set a number, as many as the account's pace and the
        // sandbox admit.
        request.check_judge_policy()?;
        reject_fast(&request)?;
        let mut request = request.with_current_author_policy();
        request.parallelism.get_or_insert(runner::AS_ADMITTED);
        if let Some(id) =
            sqlx::query_scalar::<_, String>("SELECT id FROM run_plans WHERE request_key=?")
                .bind(&request.request_key)
                .fetch_optional(&self.store.pool)
                .await?
        {
            let existing = self.store.run(&id).await?;
            if serde_json::to_value(&existing.request)? != serde_json::to_value(&request)? {
                return Err(BenchmarkError::new(
                    "revision_conflict",
                    "Request key already belongs to another plan",
                ));
            }
            return Ok(existing);
        }
        let preview = self.preview_run(&request).await?;
        request.require_dispatch_admission(now())?;
        if !preview.valid {
            return Err(BenchmarkError::new(
                "capability_missing",
                preview.issues.join("; "),
            ));
        }
        let replaced =
            if let Some(previous_id) = replace_run_id {
                let previous = self.store.run(previous_id).await?;
                self.store
                    .require_independent_run(&previous.request.request_key)
                    .await?;
                if previous.baked_at.is_some()
                    || previous.request.preview
                    || request.preview
                    || !matches!(
                        previous.state.as_str(),
                        "completed" | "cancelled" | "needs_attention" | "paused"
                    )
                    || request.configurations.iter().any(|c| {
                        !previous.request.configurations.iter().any(|old| {
                            analysis::leaderboard_key(c) == analysis::leaderboard_key(old)
                        })
                    })
                {
                    return Err(BenchmarkError::new(
                        "validation",
                        "Only a stopped sitting of the same configuration can be replaced",
                    ));
                }
                Some(previous)
            } else {
                None
            };
        let id = uuid::Uuid::new_v4().to_string();
        let timestamp = now();
        let mut versions = Vec::new();
        for version_id in &request.version_ids {
            versions.push(self.store.version(version_id).await?);
        }
        let path = self.store.root.join("runs").join(&id);
        // Only a plan admitted before author cells were measured leaves the
        // cases its candidate wrote out, and no plan pairs a case with a
        // configuration of another execution profile.
        let cells = planned_cells(&request, &versions)?;
        let mut manifest = serde_json::to_value(&request)?;
        manifest["executionOrder"] = serde_json::json!({
            "algorithm": MATRIX_ORDER_ALGORITHM,
            "seed": matrix_order_seed(&request.request_key),
            "cells": cells.iter().map(|(version,configuration,repetition)| serde_json::json!({
                "versionId":version,"configurationId":configuration.id,"repetition":repetition
            })).collect::<Vec<_>>()
        });
        tokio::fs::create_dir_all(&path).await?;
        fixtures::write_synced(
            &path.join("manifest.json"),
            &serde_json::to_vec_pretty(&manifest)?,
        )
        .await?;
        let mut tx = self.store.pool.begin().await?;
        let inserted=sqlx::query("INSERT INTO run_plans(id,request_key,state,revision,created_at,updated_at,request_json) VALUES(?,?,'running',1,?,?,?) ON CONFLICT(request_key) DO NOTHING").bind(&id).bind(&request.request_key).bind(timestamp).bind(timestamp).bind(serde_json::to_string(&request)?).execute(&mut *tx).await?.rows_affected();
        if inserted == 0 {
            let previous =
                sqlx::query_scalar::<_, String>("SELECT id FROM run_plans WHERE request_key=?")
                    .bind(&request.request_key)
                    .fetch_one(&mut *tx)
                    .await?;
            tx.commit().await?;
            let run = self.store.run(&previous).await?;
            if serde_json::to_value(&run.request)? != serde_json::to_value(&request)? {
                return Err(BenchmarkError::new(
                    "revision_conflict",
                    "Request key already belongs to another plan",
                ));
            }
            return Ok(run);
        }
        Store::require_current_versions_in(&mut tx, &request.version_ids).await?;
        workflow_campaign::check_admission(&mut tx, &request).await?;
        // Persist the seeded cell order before any cell can become runnable.
        for version in &versions {
            routing::persist_snapshot(&mut tx, &routing::snapshot(&id, version, &request)).await?;
        }
        for (version, config, repetition) in cells {
            let attempt = pending_attempt(&id, &version, &config, repetition);
            insert_pending(&mut tx, &attempt).await?;
        }
        if let Some(previous) = replaced {
            // A concurrent resume or extension must not be sealed by a stale dialog.
            let revision: i64 = sqlx::query_scalar("SELECT revision FROM run_plans WHERE id=?")
                .bind(&previous.id)
                .fetch_one(&mut *tx)
                .await?;
            if revision != previous.revision {
                return Err(BenchmarkError::new(
                    "revision_conflict",
                    "The previous sitting changed; review it before measuring again",
                ));
            }
            Self::bake_in_transaction(&mut tx, &previous, timestamp).await?;
        }
        event(&mut tx, &id, "run_created").await?;
        tx.commit().await?;
        self.wake.notify_one();
        self.changed().await;
        self.store.run(&id).await
    }

    /// Adds cases to a run inside its window and goes on with it, so the
    /// sitting grows instead of a second run starting beside it. A case the
    /// run already planned is not added again: unfinished, it starts over;
    /// complete, it stands. A run admitted before author cells were measured
    /// leaves out a case a configuration authored. With no cases to add this
    /// is a resume.
    /// Sets how many attempts of a configuration a run inside its window
    /// flies at once from now on, as the operator asks. The request records
    /// the newest setting, so a run that changed it notes the last one.
    /// `parallelism` 0 lets the account's pace and the sandbox decide
    /// ([`runner::AS_ADMITTED`]); any other number bounds the configuration.
    pub async fn set_parallelism(&self, id: &str, parallelism: u32) -> Result<BenchmarkRun> {
        let run = self.store.run(id).await?;
        if run.request.workflow_policy.is_some() && parallelism != 1 {
            return Err(BenchmarkError::new(
                "validation",
                "Research workflow policy conditions are frozen",
            ));
        }
        self.store
            .require_independent_run(&run.request.request_key)
            .await?;
        if run.baked_at.is_some() || now() >= analysis::window_closes(&run) {
            return Err(BenchmarkError::new(
                "validation",
                window_closed_message(&run),
            ));
        }
        let mut request = run.request.clone();
        request.parallelism = Some(parallelism);
        self.store.set_run_request(id, &request).await?;
        self.wake.notify_one();
        self.changed().await;
        self.store.run(id).await
    }

    /// What keeps `configuration` from joining a run of `cases`, as the
    /// preview checks a Start: fast mode, readiness, its pin against today's
    /// inventory row and the backend's support for each case it runs.
    pub(in super::super) async fn joining_issues(
        &self,
        configuration: &Configuration,
        cases: &[BenchmarkVersion],
    ) -> Vec<String> {
        let mut issues = Vec::new();
        if configuration.fast_mode == Some(true) {
            issues
                .push("Benchmarks never run fast mode; choose the configuration without it".into());
        }
        if let Err(error) = self.backend.readiness(configuration).await {
            issues.push(error.message);
        }
        if let Some(pinned) = configuration.inventory_revision.as_ref() {
            match self
                .backend
                .inventory(
                    &configuration.provider_id,
                    configuration.account_id.as_deref(),
                    false,
                )
                .await
            {
                Ok(models) => {
                    let model = models.iter().find(|m| {
                        m.configuration.model_id == configuration.model_id
                            && m.configuration.execution_profile == configuration.execution_profile
                    });
                    if let Some(model) = model.filter(|model| !model.available) {
                        issues.push(
                            model
                                .reason
                                .clone()
                                .unwrap_or_else(|| "Configuration is unavailable".into()),
                        );
                    }
                    if model.and_then(|m| m.configuration.inventory_revision.as_ref())
                        != Some(pinned)
                    {
                        issues.push(
                            "Runtime changed since this configuration was selected; refresh it"
                                .into(),
                        );
                    }
                }
                Err(error) => issues.push(format!(
                    "Runtime inventory is unavailable: {}",
                    error.message
                )),
            }
        }
        for case in cases.iter().filter(|v| fits(&v.manifest, configuration)) {
            if let Some(reason) = self.backend.unsupported(configuration, &case.manifest) {
                issues.push(reason);
            }
        }
        issues.sort();
        issues.dedup();
        issues
    }

    /// `joining` adds the configuration of another execution profile of the
    /// same model, for added cases no configuration of the run can run: a
    /// repository case joining a run of text cases, or the reverse.
    pub async fn extend_run(
        &self,
        id: &str,
        version_ids: &[String],
        joining: &[Configuration],
    ) -> Result<BenchmarkRun> {
        let run = self.store.run(id).await?;
        self.store
            .require_continuable_versions(&run.request.version_ids)
            .await?;
        self.store.require_current_versions(version_ids).await?;
        if !run.request.automatic_retry() {
            return Err(BenchmarkError::new(
                "retry_forbidden",
                "A run without retries has a fixed attempt plan; create a separate run to add cases",
            ));
        }
        if run.request.workflow_policy.is_some() {
            return Err(BenchmarkError::new(
                "validation",
                "Research workflow cases are frozen; use explicit resume to continue",
            ));
        }
        if run.baked_at.is_some() || now() >= analysis::window_closes(&run) {
            return Err(BenchmarkError::new(
                "validation",
                window_closed_message(&run),
            ));
        }
        if matches!(run.state.as_str(), "pausing" | "cancelling") {
            return Err(BenchmarkError::new(
                "validation",
                "The run is stopping; add tests once it has",
            ));
        }
        if !(1..=100).contains(&run.request.repetitions) {
            return Err(BenchmarkError::new(
                "validation",
                "The saved plan must have 1 to 100 repetitions",
            ));
        }
        let mut request = join_configurations(&run.request, joining)?;
        reject_fast(&request)?;
        // Nothing changes until every case of the run, its own and the
        // added ones, has a configuration of its profile: a run planned
        // before it carried one per profile takes the missing one now.
        let mut cases = Vec::new();
        for version_id in &run.request.version_ids {
            cases.push(self.store.version(version_id).await?);
        }
        let mut seen: BTreeSet<_> = run.request.version_ids.iter().collect();
        for version_id in version_ids {
            if !seen.insert(version_id) {
                continue;
            }
            // The checks above only let a newer version of the same test
            // join if it carries the original answers. Keep the planned id
            // so the existing repetitions count and no new ones are queued.
            let version = self.store.version(version_id).await?;
            if !cases
                .iter()
                .any(|v| v.definition_id == version.definition_id)
            {
                request.version_ids.push(version.id.clone());
                cases.push(version);
            }
        }
        if let Some(gap) = profile_gaps(&cases, &request.configurations)
            .into_iter()
            .next()
        {
            return Err(BenchmarkError::new("validation", gap));
        }
        // A joining configuration passes what a Start checks in its preview,
        // so it cannot fail its first case: the dialog may hold an
        // inventory read before a helper or CLI update.
        let previous_profiles = run.request.configurations.len();
        for configuration in &request.configurations[previous_profiles..] {
            let issues = self.joining_issues(configuration, &cases).await;
            if !issues.is_empty() {
                return Err(BenchmarkError::new("capability_missing", issues.join("; ")));
            }
        }
        request.require_dispatch_admission(now())?;
        request.max_executions = extension_budget(&run.request, &request, &cases)?;
        if request.judge_policy.is_some() {
            self.check_selector_plan(&request, &cases, Some(&run))
                .await?;
        }
        let previous_cases = run.request.version_ids.len();
        if cases.len() != previous_cases || request.configurations.len() != previous_profiles {
            // Publish the allowance, snapshots and cells together. A stale
            // extension must not overwrite a concurrent change to the plan.
            let mut tx = self.store.pool.begin().await?;
            let updated = sqlx::query("UPDATE run_plans SET request_json=?,revision=revision+1 WHERE id=? AND revision=? AND baked_at IS NULL")
                .bind(serde_json::to_string(&request)?)
                .bind(id)
                .bind(run.revision)
                .execute(&mut *tx)
                .await?;
            if updated.rows_affected() != 1 {
                return Err(BenchmarkError::new(
                    "revision_conflict",
                    "The run changed; review it before adding cases",
                ));
            }
            Store::require_current_versions_in(&mut tx, version_ids).await?;
            let mut added = Vec::new();
            for (index, version) in cases.iter().enumerate() {
                // New cases run on all matching profiles. Existing cases
                // can only owe new work on a joining profile.
                let profiles = if index < previous_cases {
                    &request.configurations[previous_profiles..]
                } else {
                    routing::persist_snapshot(&mut tx, &routing::snapshot(id, version, &request))
                        .await?;
                    &request.configurations[..]
                };
                for configuration in profiles.iter().filter(|c| owed(&request, version, c)) {
                    added.push(version.id.clone());
                    for repetition in 0..request.repetitions {
                        let attempt = pending_attempt(id, &version.id, configuration, repetition);
                        insert_pending(&mut tx, &attempt).await?;
                    }
                }
            }
            workflow_campaign::check_reserved_versions(&mut tx, &added, None).await?;
            request.require_dispatch_admission(now())?;
            event(&mut tx, id, "run_changed").await?;
            tx.commit().await?;
        }
        let run = self.store.run(id).await?;
        self.refresh_run_runtime_renewing(&run).await?;
        let unfinished = {
            let cells = super::control::cells_lock(id);
            let _guard = cells.lock().await;
            let current = self.store.run(id).await?;
            Box::pin(self.restart_plan(&current, Restart::Extension)).await?
        };
        if !unfinished && matches!(run.state.as_str(), "completed" | "cancelled") {
            return Err(BenchmarkError::new(
                "validation",
                "Every case of this run is complete",
            ));
        }
        if run.state != "running" {
            // A stopped run going on again asks every waiting account again;
            // one still running keeps what its turns learned. Reload after
            // `restart_unfinished_cells` so reopened attempts are seen.
            let current = self.store.run(id).await?;
            runner::reset_account_waits(&self.store, &current).await?;
            runner::forget_quota_waits(id);
            self.store.set_run_state(id, "running").await?;
        }
        self.wake.notify_one();
        self.changed().await;
        self.store.run(id).await
    }

    /// Puts every unfinished case of a run back to its start: the settled
    /// attempts of a cell short of the run's repetitions are superseded and
    /// each gets a fresh pending repetition, so the case is measured whole
    /// in one sitting rather than topped up across days. Pending repetitions
    /// stay queued. Returns whether anything is left to run.
    pub(in super::super) fn restart_unfinished_cells<'a>(
        &'a self,
        run: &'a BenchmarkRun,
    ) -> futures_util::future::BoxFuture<'a, Result<bool>> {
        // The judge watchdog can pause through control on every scheduler
        // tick. Keep resume's receipt and retry state off that poll stack.
        Box::pin(self.restart_after_stop(run, false))
    }

    pub(super) async fn restart_after_stop(
        &self,
        run: &BenchmarkRun,
        automatic: bool,
    ) -> Result<bool> {
        let restart = if automatic {
            Restart::Automatic
        } else {
            Restart::Resume
        };
        self.restart_plan(run, restart).await
    }

    async fn restart_plan(&self, run: &BenchmarkRun, restart: Restart) -> Result<bool> {
        self.store
            .require_continuable_versions(&run.request.version_ids)
            .await?;
        run.request.require_dispatch_admission(now())?;
        reject_fast(&run.request)?;
        if self.planned_executions(&run.request).await? > run.request.max_executions as usize {
            return Err(BenchmarkError::new(
                "validation",
                "The saved execution budget is insufficient",
            ));
        }
        let held = if run.request.judge_policy.is_some() {
            let mut versions = Vec::new();
            for id in &run.request.version_ids {
                versions.push(self.store.version(id).await?);
            }
            self.selector_restart_holds(run, &versions, restart).await?
        } else {
            std::collections::HashSet::new()
        };
        if !run.request.automatic_retry() {
            // Re-read after seal verification. An original slot, local
            // evaluation or unpaid judge seat needs no replacement turn.
            let current = self.store.run(&run.id).await?;
            return Ok(current.attempts.iter().any(|attempt| {
                if held.contains(&attempt.id) {
                    return false;
                }
                (attempt.phase == "pending"
                    && attempt.started_at.is_none()
                    && attempt.session_id.is_none()
                    && attempt.host_run_id.is_none()
                    && attempt.workflow_steps.is_empty())
                    || (attempt.phase == "interrupted"
                        && attempt.outcome.as_deref() == Some("completed")
                        && attempt.evidence_hash.is_some()
                        && attempt.workflow_steps.is_empty())
                    || (attempt.phase == AWAITING_JUDGES
                        && attempt.outcome.as_deref() == Some("pending_review")
                        && attempt.evidence_hash.is_some())
            }));
        }
        let planned = run.request.repetitions.max(1);
        let mut unfinished = false;
        // A rendering whose panel could not settle keeps its sealed answer:
        // it goes back to its judges instead of being measured again.
        for attempt in &run.attempts {
            if held.contains(&attempt.id) {
                continue;
            }
            if attempt.phase == "terminal"
                && attempt.outcome.as_deref() == Some("pending_review")
                && analysis::score(attempt).is_none()
                && attempt.evidence_hash.is_some()
            {
                // Run summaries omit the answer; recover the full sealed
                // attempt before saving so resume never erases its output.
                let mut waiting = self.store.attempt(&attempt.id).await?;
                fixtures::restore_sealed_output(&self.store.root, &mut waiting).await?;
                waiting.phase = AWAITING_JUDGES.into();
                waiting.reason = None;
                waiting.wait_until = None;
                self.store.save_attempt(&waiting).await?;
                unfinished = true;
            }
            // An answer whose check failed without a verdict keeps its sealed
            // answer as well: it is checked again, and no model is asked. One
            // whose sealed answer cannot be read is measured again below.
            if rechecked_on_resume(attempt)
                && self
                    .store
                    .version(&attempt.version_id)
                    .await?
                    .manifest
                    .workflow
                    .is_none()
            {
                let mut sealed = self.store.attempt(&attempt.id).await?;
                if fixtures::restore_sealed_output(&self.store.root, &mut sealed)
                    .await
                    .is_ok()
                {
                    sealed.phase = "interrupted".into();
                    sealed.outcome = Some("completed".into());
                    sealed.reason = None;
                    sealed.wait_until = None;
                    self.store.save_attempt(&sealed).await?;
                    unfinished = true;
                }
            }
        }
        let run = &self.store.run(&run.id).await?;
        for ((version_id, _), mut attempts) in analysis::run_cells(run) {
            // Keep held receipts out of the replacement pass after reloading.
            attempts.retain(|attempt| !held.contains(&attempt.id));
            if attempts.is_empty() {
                continue;
            }
            // A cell planned on a configuration of another execution profile,
            // before a run carried one per profile, never runs: its queued
            // repetitions are set aside, and the case is measured on its own
            // profile's configuration once the run has one.
            let version = self.store.version(&version_id).await?;
            if attempts
                .first()
                .is_some_and(|a| !fits(&version.manifest, &a.configuration))
            {
                for mut queued in attempts.into_iter().filter(|a| a.phase == "pending") {
                    queued.phase = "terminal".into();
                    queued.outcome = Some(analysis::SUPERSEDED.into());
                    queued.reason = Some(
                        "Planned on a configuration of another execution profile; the case runs on its own profile's configuration".into(),
                    );
                    queued.finished_at = Some(now());
                    self.store.supersede_attempt(&queued).await?;
                }
                continue;
            }
            let measured = attempts.iter().filter(|a| analysis::is_measured(a)).count() as u32;
            if measured >= planned || never_measured(&attempts) {
                continue;
            }
            unfinished = true;
            for attempt in attempts {
                // A queued repetition runs as planned. A measured one, scored
                // or awaiting its verdict, stands: the cell belongs to the
                // run, not to a sitting, so only a cancelled, failed or
                // unscored repetition is measured again.
                if attempt.phase != "terminal"
                    || analysis::is_measured(&attempt)
                    || matches!(attempt.outcome.as_deref(), Some("excluded" | "unsupported"))
                {
                    continue;
                }
                let fresh = pending_attempt(
                    &run.id,
                    &attempt.version_id,
                    run.request
                        .configurations
                        .iter()
                        .find(|configuration| configuration.id == attempt.configuration.id)
                        .unwrap_or(&attempt.configuration),
                    attempt.repetition,
                );
                let mut superseded = attempt;
                let was = superseded
                    .outcome
                    .clone()
                    .unwrap_or_else(|| "unfinished".into());
                superseded.reason = Some(format!(
                    "Measured again on resume: {measured} of {planned} repetitions were measured when the run stopped (this one: {was})"
                ));
                superseded.outcome = Some(analysis::SUPERSEDED.into());
                match self.store.supersede_and_insert(&superseded, &fresh).await {
                    Ok(()) => {}
                    // A frozen workflow campaign reserved the case after the
                    // run started, and only that campaign may measure it now.
                    // Since the set-aside and its replacement share one
                    // transaction, the refused replacement kept the try
                    // standing and every resume failed here (2026-11-25
                    // audit, X-6). The try is set aside alone, as resumes
                    // left it before, and says why; the resume goes on
                    // without the cell.
                    Err(error)
                        if crate::services::benchmarks::workflow_campaign::reserved_elsewhere(
                            &error,
                        ) =>
                    {
                        superseded.reason = Some(format!(
                            "Not measured again on resume: a frozen workflow campaign reserved this case after the run started, and only that campaign may measure it (this one: {was})"
                        ));
                        self.store.supersede_attempt(&superseded).await?;
                        log::info!(
                            "[benchmarks] run {} resumes without attempt {}: a frozen workflow campaign reserved its case",
                            run.id,
                            superseded.id
                        );
                    }
                    Err(error) => return Err(error),
                }
            }
        }
        Ok(unfinished)
    }
}

#[cfg(test)]
mod extension_tests;

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::test_support::TempRoot;

    /// A service whose engine never ticks, and a request for one published
    /// training test on one fake configuration.
    pub(in super::super) async fn service() -> (TempRoot, Arc<BenchmarkService>, RunRequest) {
        let directory = TempRoot::new();
        let store = Store::open(directory.path()).await.unwrap();
        directory.register(&store.pool);
        let service = Arc::new(BenchmarkService {
            store,
            backend: Arc::new(runner::FakeBackend::default()),
            wake: tokio::sync::Notify::new(),
            active: Default::default(),
            queries: Default::default(),
            app: None,
        });
        let version = published(&service, "invented-first").await;
        let inventory = service.backend.inventory("fake", Some("isolated"), false);
        let configuration = inventory.await.unwrap().remove(0).configuration;
        let request = RunRequest {
            judge_policy: None,
            author_policy: None,
            request_key: "first-run".into(),
            version_ids: vec![version.id],
            configurations: vec![configuration],
            repetitions: 1,
            timeout_seconds: version.manifest.limits.timeout_seconds,
            max_executions: 4,
            preview: false,
            parallelism: None,
            execution_limits: None,
            workflow_policy: None,
        };
        (directory, service, request)
    }

    async fn published(service: &BenchmarkService, family: &str) -> BenchmarkVersion {
        let mut draft = seeds::definitions().remove(0);
        draft.name = format!("{family} test");
        draft.task_family = family.into();
        draft.split = "train".into();
        let definition = service.store.save_draft(None, None, draft).await.unwrap();
        service.store.publish(&definition.id, 1).await.unwrap()
    }

    /// `id`'s test under another evaluator that keeps its answers.
    pub(in super::super) async fn republished(
        service: &BenchmarkService,
        id: &str,
        revision: &str,
    ) -> Result<BenchmarkVersion> {
        let mut draft = service.store.version(id).await?.manifest;
        draft.evaluator.expected = serde_json::json!({"invented": revision}).to_string();
        draft.evaluator.known_good = draft.evaluator.expected.clone();
        draft.evaluator.known_bad = "null".into();
        draft.evaluator.revision = revision.into();
        service.republish_evaluator(draft).await
    }

    pub(in super::super) async fn saved(service: &BenchmarkService, id: &str) -> serde_json::Value {
        serde_json::to_value(service.store.run(id).await.unwrap()).unwrap()
    }

    #[tokio::test]
    async fn an_excluded_test_starts_no_run_and_joins_none() {
        let (directory, s, request) = service().await;
        let run = s.start_run(request.clone()).await.unwrap();
        s.store.set_run_state(&run.id, "paused").await.unwrap();
        let excluded = published(&s, "invented-second").await.id;
        s.store.exclude_version(&excluded).await;
        let before = saved(&s, &run.id).await;
        let mut fresh = request.clone();
        fresh.request_key = "second-run".into();
        fresh.version_ids.push(excluded.clone());
        assert_eq!(
            s.preview_run(&fresh).await.unwrap_err().code,
            "version_excluded"
        );
        let added = std::slice::from_ref(&excluded);
        for refused in [
            s.start_run(fresh.clone()).await,
            s.start_run_replacing(fresh.clone(), Some(&run.id)).await,
            s.extend_run(&run.id, added, &[]).await,
        ] {
            assert_eq!(refused.unwrap_err().code, "version_excluded");
        }
        // No plan, no folder, and the stopped sitting neither grew nor ended.
        assert_eq!(saved(&s, &run.id).await, before);
        assert_eq!(s.store.all_runs().await.unwrap().len(), 1);
        let folders = std::fs::read_dir(s.store.root.join("runs")).unwrap();
        assert_eq!(folders.count(), 1);
        s.store.lift_exclusion(&excluded).await;
        let extended = s.extend_run(&run.id, added, &[]).await.unwrap();
        assert_eq!(extended.request.version_ids, fresh.version_ids);
        directory.close().await;
    }
}
