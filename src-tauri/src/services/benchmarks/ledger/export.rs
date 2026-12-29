//! Portable evidence exports exclude protected evaluators and account identities.
use crate::services::benchmarks::{
    store::{now, Store},
    types::*,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

mod workflow;

fn pseudonym(salt: &str, id: &str) -> String {
    format!("account-{:x}", Sha256::digest(format!("{salt}:{id}")))
}
fn public_configuration(c: &Configuration, salt: &str) -> Value {
    json!({"id":pseudonym(salt,&format!("configuration:{}",c.id)),"candidateKey":super::routing::candidate_key(c),"providerId":c.provider_id,"account":c.account_id.as_ref().map(|id|pseudonym(salt,id)),
        "modelId":c.model_id,"modelName":c.model_name,"effort":c.effort,"fastMode":c.fast_mode,"billingMode":c.billing_mode,
        "executionProfile":c.execution_profile,"inventoryRevision":c.inventory_revision})
}

fn exported_split(split: &str, include_held_out: bool) -> bool {
    split == "train" || (include_held_out && split == "held_out")
}

pub(in crate::services::benchmarks) fn split_group(draft: &BenchmarkDraft) -> &str {
    draft
        .environment
        .get("splitGroup")
        .and_then(Value::as_str)
        .filter(|group| !group.trim().is_empty())
        .unwrap_or(&draft.task_family)
}

fn validate_splits(data: &QueryData, cutoff: Option<i64>) -> Result<()> {
    let mut splits: BTreeMap<&str, &str> = BTreeMap::new();
    let mut groups: BTreeMap<&str, &str> = BTreeMap::new();
    for version in data
        .versions
        .iter()
        .filter(|v| cutoff.is_none_or(|at| v.published_at <= at))
    {
        let split = version.manifest.split.as_str();
        if splits
            .insert(&version.manifest.task_family, split)
            .is_some_and(|previous| previous != split)
        {
            return Err(BenchmarkError::new(
                "validation",
                "A task family crosses dataset splits",
            ));
        }
        if groups
            .insert(split_group(&version.manifest), split)
            .is_some_and(|previous| previous != split)
        {
            return Err(BenchmarkError::new(
                "validation",
                "A related task group crosses dataset splits",
            ));
        }
    }
    Ok(())
}

/// One portable observation; cutoff applies to its score and judge evidence.
/// The raw archive has no historical query. Ledger calls supply only terminal
/// attempts known at their frozen cutoff, never later outputs or measurements.
/// A cell whose candidate wrote the case is an observation like any other:
/// `authoredByCandidate` names it for the statistics and changes no reward.
fn observation(
    attempt: Option<&Attempt>,
    repetition: u32,
    authored: bool,
    salt: &str,
    cutoff: Option<i64>,
) -> Value {
    let reward =
        attempt.and_then(|a| crate::services::benchmarks::analysis::score_as_of(a, cutoff));
    // Why a cell carries no reward on purpose: the retired train-only rule
    // (until 2026-10-19) kept the candidate from it (settled `excluded`
    // unsent).
    let excluded = attempt
        .is_some_and(|a| {
            a.outcome.as_deref() == Some("excluded")
                && crate::services::benchmarks::data_use::refused_for_data_use(a.reason.as_deref())
        })
        .then_some("data_use");
    json!({"repetition":repetition,"attemptId":attempt.map(|a|&a.id),"reward":reward,"observed":reward.is_some(),
        "excluded":excluded,"authoredByCandidate":authored,
        "outcome":attempt.and_then(|a|crate::services::benchmarks::analysis::outcome_as_of(a.outcome.as_deref(),a.finished_at,&a.evaluations,cutoff)),
        "phase":attempt.map(|a|&a.phase),"startedAt":attempt.and_then(|a|a.started_at),"finishedAt":attempt.and_then(|a|a.finished_at),"durationMs":attempt.and_then(|a|a.duration_ms),"nativeExecutionMs":attempt.and_then(|a|a.native_execution_ms),"workerOverheadMs":attempt.and_then(|a|a.duration_ms.zip(a.native_execution_ms).map(|(wall,native)|wall.saturating_sub(native))),
        "usage":attempt.map(|a|&a.usage),"resolvedModel":attempt.and_then(|a|a.resolved_model.as_ref()),"evidenceHash":attempt.and_then(|a|a.evidence_hash.as_ref()),
        "observedConfiguration":attempt.and_then(|a|a.observed.as_ref()).map(|c|public_configuration(c,salt)),
        "workflowSteps":attempt.map(|a|&a.workflow_steps),
        "evaluationRevisions":attempt.map(|a|a.evaluations.iter().filter(|e|cutoff.is_none_or(|at|e.created_at<=at)).map(|e|json!({"id":e.id,"revision":e.evaluator_revision,"provenance":e.provenance,"verdict":e.verdict,"score":e.score,"createdAt":e.created_at,"usage":e.usage,
            "judge":e.judge.as_ref().map(|c|public_configuration(c,salt)),
            "judgeBatchId":e.details.as_ref().and_then(|d|d.get("judgeBatchId")),
            "protocolHash":e.details.as_ref().and_then(|d|d.get("protocolHash"))})).collect::<Vec<_>>()),
        "creditUse":attempt.and_then(|a|a.credit_use.as_ref()),
        "subscriptionCharge":null,"subscriptionChargeReason":"See batch-level quota evidence; never allocated by token share"})
}

/// The versions a run planned, as its request, attempts and decision
/// snapshots name them, each with the version its cells count on now.
type PlannedVersions = Vec<(String, String)>;

/// Every plan's own versions, and the attempts on those that count nowhere.
/// The analyses read a carried cell under the version that carries it; the
/// archive keeps it where it was measured.
async fn planned_versions(
    store: &Store,
) -> Result<(BTreeMap<String, PlannedVersions>, BTreeSet<String>)> {
    let mut plans: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (run, planned) in sqlx::query_as::<_, (String, String)>(
        "SELECT id,json_extract(request_json,'$.versionIds') FROM run_plans",
    )
    .fetch_all(&store.pool)
    .await?
    {
        plans.insert(run, serde_json::from_str(&planned)?);
    }
    let all: BTreeSet<String> = plans.values().flatten().cloned().collect();
    let all: Vec<String> = all.into_iter().collect();
    let counted = store.counted_versions(&all).await?;
    let dropped: Vec<_> = all.iter().filter(|id| !counted.contains_key(*id)).collect();
    let attempts = sqlx::query_scalar(
        "SELECT id FROM attempts WHERE version_id IN (SELECT value FROM json_each(?))",
    )
    .bind(serde_json::to_string(&dropped)?)
    .fetch_all(&store.pool)
    .await?
    .into_iter()
    .collect();
    let plans = plans
        .into_iter()
        .map(|(run, planned)| {
            let kept = planned
                .into_iter()
                .filter_map(|id| counted.get(&id).cloned().map(|carrying| (id, carrying)))
                .collect();
            (run, kept)
        })
        .collect();
    Ok((plans, attempts))
}

/// [`outcome_rows`] of data whose plans no republication carries.
#[cfg(test)]
pub fn rows(data: &QueryData, include_held_out: bool, salt: &str) -> Result<Vec<Value>> {
    let plans = data
        .runs
        .iter()
        .map(|run| {
            let own = run.request.version_ids.iter();
            (
                run.id.clone(),
                own.map(|id| (id.clone(), id.clone())).collect(),
            )
        })
        .collect();
    outcome_rows(data, &plans, include_held_out, salt)
}

/// One row per run and version it planned, under the version it measured:
/// two versions of one test in a plan stay two rows.
fn outcome_rows(
    data: &QueryData,
    plans: &BTreeMap<String, PlannedVersions>,
    include_held_out: bool,
    salt: &str,
) -> Result<Vec<Value>> {
    validate_splits(data, None)?;
    let mut result = Vec::new();
    // A run whose every request named no effort level has no candidate left
    // to export (see `effort`).
    for run in data
        .runs
        .iter()
        .filter(|run| !run.request.preview && !run.request.configurations.is_empty())
    {
        let planned = plans
            .get(&run.id)
            .ok_or_else(|| BenchmarkError::new("evidence_missing", "Run plan is unavailable"))?;
        for (version_id, carrying) in planned {
            let version = data
                .versions
                .iter()
                .find(|version| &version.id == version_id)
                .ok_or_else(|| {
                    BenchmarkError::new("evidence_missing", "Dataset version is unavailable")
                })?;
            if !exported_split(&version.manifest.split, include_held_out) {
                continue;
            }
            let mut matrix = Vec::new();
            // A run of both profiles plans each case on its own profile only.
            for config in run
                .request
                .configurations
                .iter()
                .filter(|config| crate::services::benchmarks::fits(&version.manifest, config))
            {
                let attempts: Vec<_> = data
                    .attempts
                    .iter()
                    .filter(|a| {
                        a.run_id == run.id
                            && a.carried_from.as_ref().unwrap_or(&a.version_id) == version_id
                            && a.configuration.id == config.id
                    })
                    .collect();
                let authored = crate::services::benchmarks::routing::authored_by_candidate(
                    &version.manifest,
                    config,
                );
                let observations: Vec<_> = (0..run.request.repetitions)
                    .map(|repetition| {
                        let attempt = attempts.iter().find(|a| a.repetition == repetition);
                        observation(attempt.copied(), repetition, authored, salt, None)
                    })
                    .collect();
                matrix.push(json!({"configuration":public_configuration(config,salt),"authoredByCandidate":authored,"outcomes":observations}));
            }
            result.push(json!({"schemaVersion":2,"candidateKeyAlgorithm":super::routing::CANDIDATE_KEY_ALGORITHM,
                "runId":run.id,"taskVersion":version.id,"contentHash":version.content_hash,
                "carriedTo":(carrying != version_id).then_some(carrying),
                "runCreatedAt":run.created_at,"protocol":{"timeoutSeconds":run.request.timeout_seconds,"repetitions":run.request.repetitions,"maxExecutions":run.request.max_executions},
                "family":version.manifest.task_family,"splitGroup":split_group(&version.manifest),"split":version.manifest.split,"category":version.manifest.category,
                "features":{"prompt":version.manifest.prompt,"fixtures":version.manifest.fixtures,
                    "workClassId":version.manifest.work_class_id,"roleId":version.manifest.role_id,"rolePrompt":version.manifest.role_prompt,
                    "facets":version.manifest.facets,"roleContextHash":version.manifest.role_context_hash,"entryState":version.manifest.entry_state,
                    "workflow":version.manifest.workflow,"executionProfile":version.manifest.execution_profile,"measurementProfile":version.manifest.measurement_profile,"limits":version.manifest.limits},
                "candidates":run.request.configurations.iter().map(|c|public_configuration(c,salt)).collect::<Vec<_>>(),
                "matrix":matrix,"evaluatorRevision":version.manifest.evaluator.revision}));
        }
    }
    Ok(result)
}

/// Current cases joined across runs, with an explicit missing cell for every
/// measured candidate. Historical outcome rows remain a separate archive.
#[cfg(test)]
pub fn ledger_rows(data: &QueryData, include_held_out: bool, salt: &str) -> Result<Vec<Value>> {
    ledger_rows_at(data, include_held_out, salt, now())
}

/// Which runtimes a ledger column's cells may come from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RuntimeMatch {
    /// Only cells measured on the column's newest runtime revision.
    Exact,
    /// Cells from every recorded runtime of the column's leaderboard identity
    /// (provider, model, effort, speed, billing, profile), as the boards count
    /// them. Sandbox helper and harness changes move the runtime revision of
    /// every configuration at each deploy; a model's measured cells stay its
    /// evidence. Each cell lists the revisions it used.
    ModelIdentity,
}

/// Training labels have stricter conditions than a historical board row:
/// one frozen runtime, complete planned repetitions and the published budget.
pub fn ledger_rows_at(
    data: &QueryData,
    include_held_out: bool,
    salt: &str,
    cutoff: i64,
) -> Result<Vec<Value>> {
    ledger_rows_matching(data, include_held_out, salt, cutoff, RuntimeMatch::Exact)
}

/// [`ledger_rows_at`] with an explicit runtime rule. Under
/// [`RuntimeMatch::ModelIdentity`] a column names the newest scored
/// configuration of its own profile: the auxiliary text calls inside
/// repository workflows share a text column's identity but run on the
/// repository runtime, so they never name it while a direct attempt exists.
pub fn ledger_rows_matching(
    data: &QueryData,
    include_held_out: bool,
    salt: &str,
    cutoff: i64,
    runtime: RuntimeMatch,
) -> Result<Vec<Value>> {
    if cutoff < 0 || cutoff > now() {
        return Err(BenchmarkError::new(
            "validation",
            "Invalid training evidence cutoff",
        ));
    }
    validate_splits(data, Some(cutoff))?;
    let runs: BTreeMap<_, _> = data
        .runs
        .iter()
        .filter(|r| !r.request.preview && r.created_at <= cutoff)
        .map(|r| (r.id.as_str(), r))
        .collect();
    let versions: BTreeMap<_, _> = data.versions.iter().map(|v| (v.id.as_str(), v)).collect();
    // A column needs one countable score on an exported case. Identities seen
    // only through unscored attempts (a changed model selection, failed
    // infrastructure) or only on withheld cases are no candidates.
    let order = |a: &Attempt| {
        let direct = runtime == RuntimeMatch::Exact
            || !crate::services::benchmarks::analysis::has_auxiliary_usage(a);
        (direct, runs[a.run_id.as_str()].created_at, a.started_at)
    };
    let mut newest: BTreeMap<String, &Attempt> = BTreeMap::new();
    for a in data.attempts.iter().filter(|a| {
        runs.contains_key(a.run_id.as_str())
            && versions.get(a.version_id.as_str()).is_some_and(|v| {
                exported_split(&v.manifest.split, include_held_out) && v.published_at <= cutoff
            })
            && a.phase == "terminal"
            && a.finished_at.is_some_and(|at| at <= cutoff)
            && crate::services::benchmarks::analysis::score_as_of(a, Some(cutoff)).is_some()
    }) {
        let key = crate::services::benchmarks::analysis::leaderboard_key(
            &crate::services::benchmarks::analysis::execution_configuration(a),
        );
        let entry = newest.entry(key).or_insert(a);
        if (order(a), &a.id) > (order(entry), &entry.id) {
            *entry = a;
        }
    }
    // A column names its newest scored configuration, as the leaderboard row
    // does, without the runner's `_auxiliary` marker of one attempt.
    let candidates: BTreeMap<String, Configuration> = newest
        .into_iter()
        .map(|(key, a)| {
            let mut c =
                crate::services::benchmarks::analysis::execution_configuration(a).into_owned();
            if let Some(profile) = c.execution_profile.strip_suffix("_auxiliary") {
                c.execution_profile = profile.to_owned();
            }
            (key, c)
        })
        .collect();
    // A candidate owes only the cases some run planned for it, matched by
    // definition so a newer version of a planned case stays owed. A run plans
    // every case for its requested configuration and for each selection that
    // configuration's attempts in the run acknowledged, reached or not yet.
    let mut planned: BTreeSet<(String, &str)> = BTreeSet::new();
    for run in runs.values() {
        for configuration in &run.request.configurations {
            let requested = crate::services::benchmarks::analysis::leaderboard_key(configuration);
            let mut keys: BTreeSet<String> = data
                .attempts
                .iter()
                .filter(|a| {
                    a.run_id == run.id
                        && a.finished_at.is_some_and(|at| at <= cutoff)
                        && crate::services::benchmarks::analysis::leaderboard_key(&a.configuration)
                            == requested
                })
                .map(|a| {
                    crate::services::benchmarks::analysis::leaderboard_key(
                        &crate::services::benchmarks::analysis::execution_configuration(a),
                    )
                })
                .collect();
            keys.insert(requested);
            for id in &run.request.version_ids {
                // A run of both profiles plans each case on its own only.
                if let Some(version) = versions.get(id.as_str()).filter(|version| {
                    crate::services::benchmarks::fits(&version.manifest, configuration)
                }) {
                    for key in &keys {
                        planned.insert((key.clone(), version.definition_id.as_str()));
                    }
                }
            }
        }
    }
    // Attempts whose run no longer names their configuration still count.
    for a in data.attempts.iter().filter(|a| {
        runs.contains_key(a.run_id.as_str()) && a.finished_at.is_some_and(|at| at <= cutoff)
    }) {
        if let Some(version) = versions.get(a.version_id.as_str()) {
            planned.insert((
                crate::services::benchmarks::analysis::leaderboard_key(
                    &crate::services::benchmarks::analysis::execution_configuration(a),
                ),
                version.definition_id.as_str(),
            ));
        }
    }
    let mut result = Vec::new();
    for version in crate::services::benchmarks::analysis::pool(
        data,
        &ResultQuery {
            as_of: Some(cutoff),
            ..Default::default()
        },
    ) {
        if !exported_split(&version.manifest.split, include_held_out) {
            continue;
        }
        if version.published_at > cutoff {
            continue;
        }
        let mut matrix = Vec::new();
        let minimum_repetitions =
            crate::services::benchmarks::analysis::required_repetitions(data, version);
        for (key, configuration) in &candidates {
            let known_runtime = configuration
                .inventory_revision
                .as_ref()
                .is_some_and(|revision| !revision.trim().is_empty());
            let list: Vec<_> = data
                .attempts
                .iter()
                .filter(|a| {
                    a.version_id == version.id
                        && known_runtime
                        && runs.get(a.run_id.as_str()).is_some_and(|run| {
                            run.request.repetitions >= minimum_repetitions
                                && run.request.timeout_seconds
                                    >= version.manifest.limits.timeout_seconds
                        })
                        && a.observed.as_ref().is_some_and(|observed| match runtime {
                            RuntimeMatch::Exact => {
                                observed.inventory_revision == configuration.inventory_revision
                            }
                            RuntimeMatch::ModelIdentity => observed
                                .inventory_revision
                                .as_deref()
                                .is_some_and(|revision| !revision.trim().is_empty()),
                        })
                        && crate::services::benchmarks::analysis::leaderboard_key(
                            &crate::services::benchmarks::analysis::execution_configuration(a),
                        ) == *key
                })
                .collect();
            let mut selected = crate::services::benchmarks::analysis::latest_cell_attempts(
                &list,
                &runs,
                Some(cutoff),
            );
            selected.sort_by_key(|a| (a.repetition, &a.id));
            // A statistic alone: the cell is owed, observed and rewarded
            // like any other.
            let authored = crate::services::benchmarks::routing::authored_by_candidate(
                &version.manifest,
                configuration,
            );
            let required_repetitions = selected.first().map_or(minimum_repetitions, |a| {
                runs[a.run_id.as_str()]
                    .request
                    .repetitions
                    .max(minimum_repetitions)
            });
            let repetitions: BTreeSet<_> = selected.iter().map(|a| a.repetition).collect();
            let outcomes: Vec<_> = selected
                .iter()
                .map(|a| observation(Some(a), a.repetition, authored, salt, Some(cutoff)))
                .collect();
            let complete = selected.len() == required_repetitions as usize
                && repetitions.len() == selected.len()
                && repetitions.iter().copied().eq(0..required_repetitions)
                && selected.iter().all(|a| {
                    crate::services::benchmarks::analysis::score_as_of(a, Some(cutoff)).is_some()
                });
            let reward = complete.then(|| {
                selected
                    .iter()
                    .filter_map(|a| {
                        crate::services::benchmarks::analysis::score_as_of(a, Some(cutoff))
                    })
                    .sum::<f64>()
                    / selected.len() as f64
            });
            // Nobody owes a case no run planned for it: that cell is masked,
            // not missing.
            let not_planned = !planned.contains(&(key.clone(), version.definition_id.as_str()));
            let owed = !not_planned;
            let observation_status = if not_planned {
                "not_planned"
            } else if !known_runtime {
                "unknown_runtime"
            } else if selected.is_empty() {
                "no_compatible_cell"
            } else if !complete {
                "incomplete_cell"
            } else {
                "observed"
            };
            let mut cell = json!({"configuration":public_configuration(configuration,salt), "owed":owed, "observed":complete,
                "notPlanned":not_planned,"observationStatus":observation_status,"requiredRepetitions":required_repetitions,
                "reward":reward,"authoredByCandidate":authored,"outcomes":outcomes,
                "meanCost":super::analysis::mean_case_cost(&selected,Some(cutoff)),
                "runId":selected.first().map(|a|&a.run_id),
                "effectiveTimeoutSeconds":selected.first().map(|a|crate::services::benchmarks::types::effective_timeout_seconds(runs[a.run_id.as_str()].request.timeout_seconds,&version.manifest)),
                "repetitions":selected.len()});
            if runtime == RuntimeMatch::ModelIdentity {
                let revisions: BTreeSet<_> = selected
                    .iter()
                    .filter_map(|a| a.observed.as_ref()?.inventory_revision.as_deref())
                    .collect();
                cell["runtimeRevisions"] = json!(revisions);
            }
            matrix.push(cell);
        }
        // Complete means every owed cell is observed, and at least one is owed.
        let owed = matrix.iter().filter(|c| c["owed"] == true).count();
        let complete_matrix = owed > 0
            && matrix
                .iter()
                .filter(|c| c["owed"] == true)
                .all(|c| c["observed"] == true);
        result.push(json!({"schemaVersion":4,"candidateKeyAlgorithm":super::routing::CANDIDATE_KEY_ALGORITHM,
            "selectionProvenance":"current_pool_latest_compatible_runtime_cell","cutoffAt":cutoff,
            "taskVersion":version.id,"contentHash":version.content_hash,"family":version.manifest.task_family,"splitGroup":split_group(&version.manifest),"split":version.manifest.split,
            "features":{"prompt":version.manifest.prompt,"fixtures":version.manifest.fixtures,"workClassId":version.manifest.work_class_id,
                "roleId":version.manifest.role_id,"rolePrompt":version.manifest.role_prompt,"facets":version.manifest.facets,
                "roleContextHash":version.manifest.role_context_hash,"entryState":version.manifest.entry_state,
                "workflow":version.manifest.workflow,"executionProfile":version.manifest.execution_profile,"limits":version.manifest.limits},
            "matrix":matrix,"owedCandidates":owed,"completeMatrix":complete_matrix,"minimumRepetitions":minimum_repetitions,
            "evaluatorRevision":version.manifest.evaluator.revision}));
    }
    Ok(result)
}

/// The pre-dispatch decision. A recorded pin may predate the current key
/// algorithm, so it is re-derived from the pinned configuration to join the
/// row's `candidateKey`s; the stored value stays as `recordedHardCandidateKey`.
fn decision_record(snapshot: &DecisionSnapshot, salt: &str) -> Value {
    let recorded = snapshot.constraints.hard_candidate_key.as_ref();
    let pin = match snapshot.request.configurations.as_slice() {
        [only] if recorded.is_some() => {
            Some(crate::services::benchmarks::routing::candidate_key(only))
        }
        _ => None,
    };
    let mut constraints = json!(snapshot.constraints);
    constraints["hardCandidateKey"] = json!(pin);
    constraints["recordedHardCandidateKey"] = json!(recorded);
    json!({"id":snapshot.id,"createdAt":snapshot.created_at,"featureExtractionVersion":snapshot.feature_extraction_version,
        "selectionProvenance":snapshot.selection_provenance,"schemaVersion":snapshot.schema_version,
        "candidateKeyAlgorithm":super::routing::CANDIDATE_KEY_ALGORITHM,
        "objective":snapshot.objective,"constraints":constraints,"permissions":snapshot.permissions,
        "executionProfile":snapshot.execution_profile,"measurementProfile":snapshot.measurement_profile,
        "budget":{"timeoutSeconds":snapshot.request.timeout_seconds,"maxExecutions":snapshot.request.max_executions,"repetitions":snapshot.request.repetitions},
        "candidateAvailability":snapshot.candidates.iter().map(|candidate|json!({"configuration":public_configuration(&candidate.configuration,salt),"available":candidate.available,"reason":candidate.reason})).collect::<Vec<_>>()})
}

/// One JSON record per line, each newline-terminated: no rows is an empty file.
fn jsonl(rows: &[Value]) -> Result<String> {
    let mut body = String::new();
    for row in rows {
        body.push_str(&serde_json::to_string(row)?);
        body.push('\n');
    }
    Ok(body)
}

pub async fn export(
    store: &Store,
    data: &QueryData,
    include_held_out: bool,
) -> Result<ExportResult> {
    let cutoff = now();
    let id = uuid::Uuid::new_v4().to_string();
    let (plans, dropped) = planned_versions(store).await?;
    let mut rows = outcome_rows(data, &plans, include_held_out, &id)?;
    // A decision belongs to the version it was made for: a missing one stops
    // the export and is never taken from another version of the test.
    let snapshots = store.decision_snapshots().await?;
    for row in &mut rows {
        let snapshot = snapshots
            .iter()
            .find(|snapshot| {
                row["runId"] == snapshot.run_id && row["taskVersion"] == snapshot.version_id
            })
            .ok_or_else(|| {
                BenchmarkError::new(
                    "evidence_missing",
                    "Export requires a committed pre-dispatch decision snapshot",
                )
            })?;
        row["decision"] = decision_record(snapshot, &id);
    }
    let included: BTreeSet<_> = rows
        .iter()
        .filter_map(|row| row["runId"].as_str())
        .collect();
    let quota:Vec<_>=store.usage_samples().await?.into_iter().filter(|sample|included.contains(sample.run_id.as_str())&&!sample.attempt_ids.iter().any(|id|dropped.contains(id))).map(|sample|{
        json!({"id":sample.id,"runId":sample.run_id,"scope":pseudonym(&id,&sample.account_scope),"windowId":sample.window_id,
            "attribution":sample.attribution,"status":sample.status,"attemptIds":sample.attempt_ids,
            "batchPercentagePoints":if sample.attribution=="controlled_batch"{sample.used_percentage_points}else{None},
            "reason":sample.reason,"perTaskCharge":null})
    }).collect();
    let workflow_rows = workflow::rows(store, data, &rows, &id, cutoff).await?;
    let workflow_jsonl = jsonl(&workflow_rows)?;
    let workflow_hash = format!("{:x}", Sha256::digest(workflow_jsonl.as_bytes()));
    let outcomes_jsonl = jsonl(&rows)?;
    let hash = format!("{:x}", Sha256::digest(outcomes_jsonl.as_bytes()));
    let prepared = ledger_rows_at(data, include_held_out, &id, cutoff)?;
    let ledger_jsonl = jsonl(&prepared)?;
    let ledger_hash = format!("{:x}", Sha256::digest(ledger_jsonl.as_bytes()));
    let manifest = json!({"schemaVersion":4,"id":id,"createdAt":now(),"cutoffAt":cutoff,"rowCount":rows.len(),"contentHash":hash,"catalogDefinitions":data.definitions.len(),
        "candidateKeyAlgorithm":super::routing::CANDIDATE_KEY_ALGORITHM,
        "purpose":if include_held_out{"explicit_evaluation_export"}else{"training"},"includesHeldOut":include_held_out,"includesDevelopment":false,
        "aggregation":"equal frozen-case means over observed repetitions; missing values stay null",
        "archive":"outcomes.jsonl",
        "workflowSteps":{"path":"workflow-steps.jsonl","schemaVersion":1,"rowCount":workflow_rows.len(),"contentHash":workflow_hash,
            "decisionPolicy":"Only stored pre-dispatch inputs and root configuration pins; legacy steps are marked missing, never reconstructed from outcomes. Provider admission is separate from the recorded pin.",
            "labelPolicy":"Dependent steps stay with their root family and split. No independent step quality or unselected-worker counterfactuals; root quality must not be copied onto step rows. Durations and usage are per-step, not additional root costs."},
        "currentPool":{"path":"ledger.jsonl","rowCount":prepared.len(),"contentHash":ledger_hash,
            "schemaVersion":4,"selection":"latest settled cell compatible with the column runtime, minimum repetitions and published timeout, at cutoffAt; every planned repetition must be scored",
            "trainingPolicy":"train only by default; development is never exported; held-out requires an evaluation export. Families and related splitGroup values must not cross splits. completeMatrix covers exported columns only: a fit must separately verify its candidate inventory, class/family coverage and grader qualification. Authored and not-planned cells are masked. Partial, unknown-runtime and incompatible cells have null rewards; historical observations remain in outcomes.jsonl."},
        "quotaSemantics":"whole controlled batch only; mixed and unknown charges are omitted",
        "quota":quota,"versions":rows.iter().map(|row|json!({"version":row["taskVersion"],"family":row["family"],"split":row["split"],"hash":row["contentHash"]})).collect::<Vec<_>>()});
    let directory = store.root.join("exports").join(&id);
    tokio::fs::create_dir_all(&directory).await?;
    let path = directory.join("outcomes.jsonl");
    let manifest_path = directory.join("manifest.json");
    tokio::fs::write(&path, outcomes_jsonl).await?;
    tokio::fs::write(directory.join("ledger.jsonl"), ledger_jsonl).await?;
    tokio::fs::write(directory.join("workflow-steps.jsonl"), workflow_jsonl).await?;
    tokio::fs::write(&manifest_path, serde_json::to_vec_pretty(&manifest)?).await?;
    let mut tx = store.pool.begin().await?;
    sqlx::query("INSERT INTO exports(id,data_json) VALUES(?,?)")
        .bind(&id)
        .bind(serde_json::to_string(&manifest)?)
        .execute(&mut *tx)
        .await?;
    crate::services::benchmarks::store::event(&mut tx, &id, "dataset_exported").await?;
    tx.commit().await?;
    Ok(ExportResult {
        id,
        path: path.to_string_lossy().into_owned(),
        manifest_path: manifest_path.to_string_lossy().into_owned(),
        row_count: rows.len() as u32,
        content_hash: hash,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::benchmarks::analysis::tests::dataset;

    /// A completed run of one configuration over the named cases.
    fn add_run(
        data: &mut QueryData,
        id: &str,
        configuration: &Configuration,
        outcome: &str,
        version_ids: &[&str],
    ) {
        let mut run = data.runs[0].clone();
        run.id = id.into();
        run.created_at = 7;
        run.updated_at = 8;
        run.request.configurations = vec![configuration.clone()];
        run.request.version_ids = version_ids.iter().map(|v| (*v).to_string()).collect();
        for version in version_ids {
            let mut attempt = data.attempts[0].clone();
            attempt.id = format!("{id}-{version}");
            attempt.run_id = id.into();
            attempt.version_id = (*version).into();
            attempt.configuration = configuration.clone();
            attempt.observed = Some(configuration.clone());
            attempt.outcome = Some(outcome.into());
            data.attempts.push(attempt);
        }
        data.runs.push(run);
    }
    fn columns(row: &Value) -> usize {
        row["matrix"].as_array().map_or(0, Vec::len)
    }

    /// A run of both profiles of a model plans each case on its own profile:
    /// the text column owes no repository case and the repository column no
    /// text case, so neither reads as missing.
    #[test]
    fn a_mixed_run_owes_each_case_on_its_own_profile_only() {
        let mut data = dataset();
        let mut repository = data.runs[0].request.configurations[0].clone();
        repository.id = format!("{}:repository", repository.id);
        repository.execution_profile = "protected_repository".into();
        let repository_cases = ["v3", "v4", "v5"];
        for version in data
            .versions
            .iter_mut()
            .filter(|v| repository_cases.contains(&v.id.as_str()))
        {
            version.manifest.evaluator.kind =
                crate::services::benchmarks::repository::EVALUATOR.into();
        }
        for attempt in data
            .attempts
            .iter_mut()
            .chain(data.runs.iter_mut().flat_map(|run| run.attempts.iter_mut()))
            .filter(|a| repository_cases.contains(&a.version_id.as_str()))
        {
            attempt.configuration = repository.clone();
            attempt.observed = Some(repository.clone());
        }
        for run in &mut data.runs {
            run.request.configurations.push(repository.clone());
        }
        let exported = ledger_rows(&data, false, "training").unwrap();
        assert!(!exported.is_empty());
        for row in &exported {
            for cell in row["matrix"].as_array().unwrap() {
                assert_ne!(cell["observationStatus"], "no_compatible_cell", "{row}");
            }
        }
    }
    #[test]
    fn training_cells_require_the_declared_repetition_protocol() {
        let mut data = dataset();
        data.required_repetitions = 3;
        let exported = ledger_rows(&data, false, "training").unwrap();
        assert!(exported.iter().all(|row| row["completeMatrix"] == false));
        assert!(exported.iter().all(
            |row| row["matrix"][0]["observed"] == false && row["matrix"][0]["reward"].is_null()
        ));
    }

    #[test]
    fn training_cells_never_relabel_old_runtime_outcomes() {
        let mut data = dataset();
        for attempt in data.attempts.iter_mut().filter(|a| a.run_id == "before") {
            attempt.observed.as_mut().unwrap().inventory_revision = Some("old-runtime".into());
        }
        data.attempts.retain(|a| a.id != "after-v0");
        let exported = ledger_rows(&data, false, "training").unwrap();
        let row = exported.iter().find(|r| r["taskVersion"] == "v0").unwrap();
        assert_eq!(
            row["matrix"][0]["configuration"]["inventoryRevision"],
            "runtime-hash"
        );
        assert_eq!(row["matrix"][0]["observed"], false);
        assert!(row["matrix"][0]["reward"].is_null());
        assert_eq!(row["completeMatrix"], false);
    }

    #[test]
    fn model_identity_cells_keep_outcomes_of_every_recorded_runtime() {
        let mut data = dataset();
        for attempt in data.attempts.iter_mut().filter(|a| a.run_id == "before") {
            attempt.observed.as_mut().unwrap().inventory_revision = Some("old-runtime".into());
        }
        data.attempts.retain(|a| a.id != "after-v0");
        let exported =
            ledger_rows_matching(&data, false, "training", now(), RuntimeMatch::ModelIdentity)
                .unwrap();
        let cell = |version: &str| {
            exported
                .iter()
                .find(|r| r["taskVersion"] == version)
                .unwrap()["matrix"][0]
                .clone()
        };
        // The column still names its newest runtime; the old cell is counted.
        assert_eq!(
            cell("v0")["configuration"]["inventoryRevision"],
            "runtime-hash"
        );
        assert_eq!(cell("v0")["observationStatus"], "observed");
        assert_eq!(cell("v0")["reward"], 1.0);
        assert_eq!(cell("v0")["runtimeRevisions"], json!(["old-runtime"]));
        // A newer scoring run still replaces an older one, as on the boards.
        assert_eq!(cell("v1")["reward"], 0.0);
        assert_eq!(cell("v1")["runtimeRevisions"], json!(["runtime-hash"]));
        // The exact rule is unchanged and lists no revisions.
        let exact = ledger_rows(&data, false, "training").unwrap();
        let row = exact.iter().find(|r| r["taskVersion"] == "v0").unwrap();
        assert_eq!(row["matrix"][0]["observed"], false);
        assert!(row["matrix"][0].get("runtimeRevisions").is_none());
    }

    #[test]
    fn auxiliary_calls_never_name_a_model_identity_text_column() {
        let mut data = dataset();
        let mut auxiliary = data.attempts[0].configuration.clone();
        auxiliary.execution_profile = "native_text_auxiliary".into();
        auxiliary.inventory_revision = Some("repository-runtime".into());
        add_run(&mut data, "auxiliary", &auxiliary, "pass", &["v0"]);
        let column = |rows: &[Value]| {
            rows.iter().find(|r| r["taskVersion"] == "v1").unwrap()["matrix"][0]["configuration"]
                ["inventoryRevision"]
                .clone()
        };
        // The exact rule lets the newest auxiliary call name the text column.
        assert_eq!(
            column(&ledger_rows(&data, false, "training").unwrap()),
            "repository-runtime"
        );
        let identity =
            ledger_rows_matching(&data, false, "training", now(), RuntimeMatch::ModelIdentity)
                .unwrap();
        assert_eq!(column(&identity), "runtime-hash");
        assert!(identity
            .iter()
            .all(|row| row["matrix"].as_array().unwrap().len() == 1));
    }

    #[test]
    fn training_cells_ignore_short_timeout_runs_before_selecting_latest() {
        let mut data = dataset();
        for version in &mut data.versions {
            version.manifest.limits.timeout_seconds = 120;
        }
        data.runs[1].request.timeout_seconds = 10;
        let exported = ledger_rows(&data, false, "training").unwrap();
        assert!(exported
            .iter()
            .all(|row| row["matrix"][0]["runId"] == "before"));
        assert!(exported.iter().all(|row| row["matrix"][0]["reward"] == 1.0));
    }

    fn three_repetitions(data: &mut QueryData) {
        data.required_repetitions = 3;
        for run in &mut data.runs {
            run.request.repetitions = 3;
        }
        data.attempts = data
            .attempts
            .iter()
            .flat_map(|attempt| {
                (0..3).map(move |repetition| {
                    let mut copy = attempt.clone();
                    copy.id = format!("{}-{repetition}", attempt.id);
                    copy.repetition = repetition;
                    copy
                })
            })
            .collect();
    }

    #[test]
    fn a_new_partial_cell_does_not_become_a_complete_soft_target() {
        let mut data = dataset();
        three_repetitions(&mut data);
        data.attempts
            .retain(|a| a.run_id != "after" || a.repetition == 0);
        let rows = ledger_rows(&data, false, "t").unwrap();
        for row in rows {
            let cell = &row["matrix"][0];
            assert_eq!(cell["runId"], "after");
            assert_eq!(cell["repetitions"], 1);
            assert_eq!(cell["requiredRepetitions"], 3);
            assert_eq!(cell["observationStatus"], "incomplete_cell");
            assert_eq!(row["completeMatrix"], false);
            assert!(cell["reward"].is_null());
        }
    }

    #[test]
    fn soft_targets_keep_the_repetition_distribution_and_reject_duplicate_indices() {
        let mut data = dataset();
        three_repetitions(&mut data);
        for attempt in data.attempts.iter_mut().filter(|a| a.run_id == "after") {
            attempt.outcome = Some(
                if attempt.repetition == 0 {
                    "fail"
                } else {
                    "pass"
                }
                .into(),
            );
        }
        let rows = ledger_rows_at(&data, false, "t", 10).unwrap();
        for row in &rows {
            assert_eq!(row["matrix"][0]["reward"], 2.0 / 3.0);
            assert_eq!(row["completeMatrix"], true);
            assert!(row["matrix"][0]["meanCost"].is_null());
        }
        data.attempts.reverse();
        data.runs.reverse();
        data.versions.reverse();
        assert_eq!(ledger_rows_at(&data, false, "t", 10).unwrap(), rows);
        for attempt in data
            .attempts
            .iter_mut()
            .filter(|a| a.run_id == "after" && a.repetition == 2)
        {
            attempt.repetition = 1;
        }
        assert!(ledger_rows(&data, false, "t")
            .unwrap()
            .iter()
            .all(|row| row["completeMatrix"] == false));
    }

    #[test]
    fn runtime_identity_must_be_known_and_acknowledged() {
        let mut data = dataset();
        for attempt in &mut data.attempts {
            attempt.observed.as_mut().unwrap().inventory_revision = None;
        }
        let rows = ledger_rows(&data, false, "t").unwrap();
        assert!(rows.iter().all(
            |row| row["matrix"][0]["observationStatus"] == "unknown_runtime"
                && row["completeMatrix"] == false
        ));
        for attempt in &mut data.attempts {
            attempt.observed = None;
        }
        let rows = ledger_rows(&data, false, "t").unwrap();
        assert!(rows
            .iter()
            .all(|row| row["matrix"][0]["reward"].is_null() && row["completeMatrix"] == false));
    }

    #[test]
    fn a_mixed_runtime_repetition_cell_stays_incomplete() {
        let mut data = dataset();
        three_repetitions(&mut data);
        for attempt in data.attempts.iter_mut().filter(|a| a.repetition == 0) {
            attempt.observed.as_mut().unwrap().inventory_revision = Some("other-runtime".into());
        }
        let rows = ledger_rows(&data, false, "t").unwrap();
        assert!(rows
            .iter()
            .all(|row| row["completeMatrix"] == false && row["matrix"][0]["reward"].is_null()));
    }

    #[test]
    fn training_cutoff_excludes_later_runs_and_judge_evidence() {
        let mut data = dataset();
        let attempt = data
            .attempts
            .iter_mut()
            .find(|a| a.id == "before-v0")
            .unwrap();
        for (time, verdict, score) in [(2, "pass", 1.0), (9, "fail", 0.0)] {
            attempt.evaluations.push(Evaluation {
                id: time.to_string(),
                evaluator_revision: "revision".into(),
                verdict: verdict.into(),
                score: Some(score),
                reason: "checked".into(),
                created_at: time,
                provenance: "human".into(),
                artifacts: vec![],
                details: None,
                judge: None,
                usage: None,
            });
        }
        let early = ledger_rows_at(&data, false, "t", 3).unwrap();
        for row in &early {
            assert_eq!(row["cutoffAt"], 3);
            assert_eq!(row["matrix"][0]["runId"], "before");
            assert_eq!(row["matrix"][0]["reward"], 1.0);
        }
        assert_eq!(
            early[0]["matrix"][0]["outcomes"][0]["evaluationRevisions"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        data.versions[5].published_at = 20;
        assert_eq!(ledger_rows_at(&data, false, "t", 3).unwrap().len(), 5);
        assert!(ledger_rows_at(&data, false, "t", -1).is_err());
        assert!(ledger_rows_at(&data, false, "t", now() + 60_000).is_err());
    }

    #[test]
    fn related_families_must_share_a_split_before_training_export() {
        let mut data = dataset();
        data.versions[0].manifest.environment["splitGroup"] = json!("shared-origin");
        data.versions[1].manifest.environment["splitGroup"] = json!("shared-origin");
        data.versions[1].manifest.split = "held_out".into();
        for include_held_out in [false, true] {
            assert!(ledger_rows(&data, include_held_out, "t")
                .unwrap_err()
                .message
                .contains("related task group"));
            assert!(rows(&data, include_held_out, "t").is_err());
        }
    }

    #[test]
    fn a_cell_must_finish_all_repetitions_its_run_planned() {
        let mut data = dataset();
        three_repetitions(&mut data);
        data.runs[1].request.repetitions = 5;
        let rows = ledger_rows(&data, false, "t").unwrap();
        assert!(rows
            .iter()
            .all(|row| row["matrix"][0]["requiredRepetitions"] == 5
                && row["completeMatrix"] == false));
    }

    #[test]
    fn an_exported_pin_joins_the_candidate_keys_of_its_row() {
        let data = dataset();
        let request = &data.runs[0].request;
        let configuration = &request.configurations[0];
        let mut snapshot =
            crate::services::benchmarks::routing::snapshot("before", &data.versions[0], request);
        // Recorded before the key covered account and billing.
        let legacy = crate::services::benchmarks::fixtures::hash(
            serde_json::to_string(&json!([
                configuration.provider_id,
                configuration.model_id,
                configuration.effort,
                configuration.fast_mode,
                configuration.execution_profile
            ]))
            .unwrap()
            .as_bytes(),
        );
        snapshot.constraints.hard_candidate_key = Some(legacy.clone());
        let decision = decision_record(&snapshot, "export");
        assert_eq!(
            decision["constraints"]["hardCandidateKey"],
            public_configuration(configuration, "export")["candidateKey"]
        );
        assert_ne!(decision["constraints"]["hardCandidateKey"], legacy);
        assert_eq!(decision["constraints"]["recordedHardCandidateKey"], legacy);
        assert_eq!(
            decision["candidateKeyAlgorithm"],
            crate::services::benchmarks::routing::CANDIDATE_KEY_ALGORITHM
        );
        snapshot.constraints.hard_candidate_key = None;
        let unpinned = decision_record(&snapshot, "export");
        assert!(unpinned["constraints"]["hardCandidateKey"].is_null());
        assert!(unpinned["constraints"]["recordedHardCandidateKey"].is_null());
    }

    #[test]
    fn an_authors_own_cell_is_owed_and_rewarded_and_only_labeled() {
        // Who wrote a case is a statistic: the author's cell on it is owed,
        // observed and rewarded like its cell on any other case, and the
        // ledger only says whose it is.
        let mut data = dataset();
        let mut author = data.runs[0].request.configurations[0].clone();
        author.id = "author".into();
        author.model_id = "author-model".into();
        let all: Vec<String> = data.versions.iter().map(|v| v.id.clone()).collect();
        let all: Vec<&str> = all.iter().map(String::as_str).collect();
        add_run(&mut data, "author-run", &author, "pass", &all);
        let unsigned = ledger_rows(&data, false, "t").unwrap();
        data.versions[0].manifest.environment["authoredBy"] = json!([author]);
        let rows = ledger_rows(&data, false, "t").unwrap();
        let authored = rows.iter().find(|r| r["taskVersion"] == "v0").unwrap();
        assert_eq!(columns(authored), 2);
        assert_eq!(authored["owedCandidates"], 2);
        let cell = authored["matrix"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["authoredByCandidate"] == true)
            .unwrap();
        assert_eq!(cell["owed"], true);
        assert_eq!(cell["observed"], true);
        assert_eq!(cell["observationStatus"], "observed");
        assert_eq!(cell["reward"], 1.0);
        assert_eq!(cell["outcomes"][0]["authoredByCandidate"], true);
        assert_eq!(cell["outcomes"][0]["reward"], 1.0);
        assert!(cell["outcomes"][0]["excluded"].is_null());
        // Naming the author changes the label and nothing else.
        let plain = unsigned.iter().find(|r| r["taskVersion"] == "v0").unwrap();
        let strip = |row: &Value| {
            let mut row = row.clone();
            for cell in row["matrix"].as_array_mut().unwrap() {
                cell["authoredByCandidate"] = json!(false);
                for outcome in cell["outcomes"].as_array_mut().unwrap() {
                    outcome["authoredByCandidate"] = json!(false);
                }
            }
            row["matrix"].clone()
        };
        assert_eq!(strip(authored), strip(plain));
        assert!(rows.iter().all(|r| r["completeMatrix"] == true));
    }

    #[test]
    fn unscored_and_withheld_identities_add_no_column() {
        let mut data = dataset();
        let planned = data.runs[0].request.configurations[0].clone();
        // Another model whose every attempt failed on infrastructure, and one
        // whose run was cancelled before any attempt started.
        let mut broken = planned.clone();
        broken.id = "broken".into();
        broken.model_id = "broken-model".into();
        add_run(
            &mut data,
            "broken-run",
            &broken,
            "infrastructure_failure",
            &["v0", "v1", "v2", "v3", "v4", "v5"],
        );
        let mut gone = planned.clone();
        gone.id = "gone".into();
        gone.model_id = "gone-model".into();
        add_run(&mut data, "gone-run", &gone, "cancelled", &["v0", "v1"]);
        for a in data.attempts.iter_mut().filter(|a| a.run_id == "gone-run") {
            a.observed = None;
            a.started_at = None;
        }
        // A refused selection stays under the requested candidate's key.
        add_run(
            &mut data,
            "changed",
            &planned,
            "selection_changed",
            &["v0", "v1"],
        );
        for a in data.attempts.iter_mut().filter(|a| a.run_id == "changed") {
            a.observed.as_mut().unwrap().model_id = "default".into();
        }
        // This candidate was measured only on a held-out case.
        data.versions[5].manifest.split = "held_out".into();
        let mut withheld = planned.clone();
        withheld.id = "withheld".into();
        withheld.model_id = "withheld-model".into();
        add_run(&mut data, "withheld-run", &withheld, "pass", &["v5"]);
        let rows = ledger_rows(&data, false, "t").unwrap();
        assert_eq!(rows.len(), 5);
        assert!(rows
            .iter()
            .all(|r| columns(r) == 1 && r["completeMatrix"] == true));
        // An evaluation export adds the held-out candidate, which owes only the
        // case its run planned.
        let rows = ledger_rows(&data, true, "t").unwrap();
        assert!(rows.iter().all(|r| columns(r) == 2));
        assert!(rows.iter().all(|r| r["completeMatrix"] == true));
    }

    #[test]
    fn a_one_case_check_never_empties_the_training_set() {
        let mut data = dataset();
        let mut smoke = data.runs[0].request.configurations[0].clone();
        smoke.id = "smoke".into();
        smoke.model_id = "smoke-model".into();
        add_run(&mut data, "smoke", &smoke, "pass", &["v1"]);
        let rows = ledger_rows(&data, false, "t").unwrap();
        assert_eq!(rows.len(), 6);
        assert!(rows.iter().all(|r| columns(r) == 2));
        assert!(rows.iter().all(|r| r["completeMatrix"] == true));
        let cell = |row: &Value| {
            row["matrix"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["configuration"]["modelId"] == "smoke-model")
                .unwrap()
                .clone()
        };
        for row in &rows {
            let planned = row["taskVersion"] == "v1";
            let smoke = cell(row);
            assert_eq!(smoke["owed"], planned, "{}", row["taskVersion"]);
            assert_eq!(smoke["notPlanned"], !planned);
            assert_eq!(smoke["observed"], planned);
        }
        // Planned on every case but measured on one, it still owes the rest.
        let run = data.runs.iter_mut().find(|r| r.id == "smoke").unwrap();
        run.request.version_ids = (0..6).map(|i| format!("v{i}")).collect();
        let rows = ledger_rows(&data, false, "t").unwrap();
        assert_eq!(
            rows.iter()
                .filter(|r| r["completeMatrix"] == true)
                .map(|r| r["taskVersion"].clone())
                .collect::<Vec<_>>(),
            vec![json!("v1")]
        );
    }

    #[test]
    fn cases_a_paused_run_has_not_reached_stay_owed_under_the_acknowledged_selection() {
        let mut data = dataset();
        // The request left effort to the provider, which acknowledged "high".
        let mut asked = data.runs[0].request.configurations[0].clone();
        asked.id = "asked".into();
        asked.model_id = "other-model".into();
        asked.effort = None;
        add_run(
            &mut data,
            "partial",
            &asked,
            "pass",
            &["v0", "v1", "v2", "v3", "v4", "v5"],
        );
        data.runs.last_mut().unwrap().state = "paused".into();
        for a in data.attempts.iter_mut().filter(|a| a.run_id == "partial") {
            if a.version_id == "v0" || a.version_id == "v1" {
                a.observed.as_mut().unwrap().effort = Some("high".into());
            } else {
                a.phase = "pending".into();
                a.outcome = None;
                a.observed = None;
                a.started_at = None;
                a.finished_at = None;
                a.output = None;
            }
        }
        let rows = ledger_rows(&data, false, "t").unwrap();
        assert_eq!(rows.len(), 6);
        for row in &rows {
            assert_eq!(columns(row), 2);
            let cell = row["matrix"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["configuration"]["modelId"] == "other-model")
                .unwrap();
            assert_eq!(cell["configuration"]["effort"], "high");
            let reached = row["taskVersion"] == "v0" || row["taskVersion"] == "v1";
            assert_eq!(cell["owed"], true, "{}", row["taskVersion"]);
            assert_eq!(cell["notPlanned"], false, "{}", row["taskVersion"]);
            assert_eq!(cell["observed"], reached, "{}", row["taskVersion"]);
            assert_eq!(row["completeMatrix"], reached, "{}", row["taskVersion"]);
        }
    }

    #[test]
    fn a_display_id_never_splits_a_ledger_column() {
        let mut data = dataset();
        data.runs[1].request.configurations[0].id = "catch-up-label".into();
        for a in data.attempts.iter_mut().filter(|a| a.run_id == "after") {
            a.configuration.id = "catch-up-label".into();
            a.observed.as_mut().unwrap().id = "catch-up-label".into();
        }
        let rows = ledger_rows(&data, false, "t").unwrap();
        assert_eq!(rows.len(), 6);
        assert!(rows
            .iter()
            .all(|r| columns(r) == 1 && r["matrix"][0]["runId"] == "after"));
    }

    #[test]
    fn a_ledger_column_names_the_runnable_configuration_of_its_newest_run() {
        let mut data = dataset();
        // The newest run made auxiliary calls; the older one ran another runtime.
        for a in &mut data.attempts {
            let observed = a.observed.as_mut().unwrap();
            if a.run_id == "after" {
                a.usage.schema = "provider_turn_with_auxiliary_v2".into();
                observed.execution_profile = "native_text_auxiliary".into();
            } else {
                observed.inventory_revision = Some("older-runtime".into());
            }
        }
        // Whichever attempt comes last, the column is the same.
        for _ in 0..2 {
            let rows = ledger_rows(&data, false, "t").unwrap();
            assert_eq!(rows.len(), 6);
            for row in &rows {
                assert_eq!(columns(row), 1);
                let configuration = &row["matrix"][0]["configuration"];
                assert_eq!(configuration["executionProfile"], "native_text");
                assert_eq!(configuration["inventoryRevision"], "runtime-hash");
            }
            data.attempts.reverse();
        }
    }

    #[tokio::test]
    async fn an_empty_export_writes_empty_jsonl_files() {
        let directory = crate::test_support::TempRoot::new();
        let store = Store::open(directory.path()).await.unwrap();
        directory.register(&store.pool);
        let data = QueryData {
            excluded_version_ids: Default::default(),
            releases: Vec::new(),
            definitions: vec![],
            versions: vec![],
            runs: vec![],
            attempts: vec![],
            required_repetitions: 1,
        };
        let result = export(&store, &data, false).await.unwrap();
        let ledger = std::path::Path::new(&result.path).with_file_name("ledger.jsonl");
        assert_eq!(tokio::fs::read_to_string(&ledger).await.unwrap(), "");
        assert_eq!(tokio::fs::read_to_string(&result.path).await.unwrap(), "");
        let manifest: Value =
            serde_json::from_slice(&tokio::fs::read(&result.manifest_path).await.unwrap()).unwrap();
        assert_eq!(manifest["currentPool"]["rowCount"], 0);
        assert_eq!(
            manifest["currentPool"]["contentHash"],
            format!("{:x}", Sha256::digest(b""))
        );
        directory.close().await;
    }

    #[test]
    fn pseudonyms_do_not_expose_ids() {
        assert!(!pseudonym("export", "private-label").contains("private-label"));
        assert_eq!(pseudonym("export", "id"), pseudonym("export", "id"));
        assert_ne!(pseudonym("export", "id"), pseudonym("other", "id"));
    }
    #[test]
    fn matrix_roundtrip_preserves_nulls_failures_and_split_boundaries() {
        let mut data = crate::services::benchmarks::analysis::tests::dataset();
        data.versions[0].manifest.split = "held_out".into();
        data.versions[1].manifest.evaluator.expected = "private-evaluator-canary".into();
        data.attempts.retain(|a| a.id != "after-v1");
        let exported = rows(&data, false, "export").unwrap();
        assert_eq!(exported.len(), 10);
        let missing = exported
            .iter()
            .find(|r| r["runId"] == "after" && r["taskVersion"] == "v1")
            .unwrap();
        assert!(missing["matrix"][0]["outcomes"][0]["reward"].is_null());
        assert_eq!(missing["matrix"][0]["outcomes"][0]["observed"], false);
        let failed = exported
            .iter()
            .find(|r| r["runId"] == "after" && r["taskVersion"] == "v2")
            .unwrap();
        assert_eq!(failed["matrix"][0]["outcomes"][0]["reward"], 0.0);
        assert!(failed["matrix"][0]["outcomes"][0]["subscriptionCharge"].is_null());
        let encoded = serde_json::to_string(&exported).unwrap();
        for private in [
            "private-account",
            "private-evaluator-canary",
            "private output",
        ] {
            assert!(!encoded.contains(private));
        }
        let restored: Vec<Value> = serde_json::from_str(&encoded).unwrap();
        assert_eq!(restored, exported);
        assert_eq!(rows(&data, true, "export").unwrap().len(), 12);
        let total: f64 = restored
            .iter()
            .filter_map(|r| r["matrix"][0]["outcomes"][0]["reward"].as_f64())
            .sum();
        assert_eq!(total, 5.0);
    }

    /// An export's outcome, ledger and workflow step rows, and its manifest.
    async fn exported(
        service: &crate::services::benchmarks::BenchmarkService,
    ) -> Result<([Vec<Value>; 3], Value)> {
        let data = service.query_data().await?;
        let result = export(&service.store, &data, false).await?;
        let read = |name: &str| {
            let path = std::path::Path::new(&result.path).with_file_name(name);
            std::fs::read_to_string(path).unwrap()
        };
        let rows = |name: &str| {
            let lines = read(name);
            lines
                .lines()
                .map(|line| serde_json::from_str(line).unwrap())
                .collect::<Vec<Value>>()
        };
        Ok((
            [
                rows("outcomes.jsonl"),
                rows("ledger.jsonl"),
                rows("workflow-steps.jsonl"),
            ],
            serde_json::from_str(&read("manifest.json")).unwrap(),
        ))
    }

    /// Saves `attempt` as a scored answer that one recorded step led to.
    async fn settle(store: &Store, mut attempt: Attempt) -> String {
        attempt.phase = "terminal".into();
        attempt.observed = Some(attempt.configuration.clone());
        attempt.outcome = Some("pass".into());
        attempt.finished_at = Some(now());
        attempt.evidence_hash = Some("sealed".into());
        store.save_attempt(&attempt).await.unwrap();
        let mut step = attempt.clone();
        step.id = format!("step-of-{}", attempt.id);
        let entry = json!({"schemaVersion":1,"rootTaskId":attempt.id,"stepId":"answer",
            "fixtureSnapshotHash":"","conversationPrefix":"","previousReports":[],
            "remainingBudgetSeconds":10,"contentHash":""});
        sqlx::query("INSERT INTO workflow_steps(attempt_id,root_attempt_id,step_index,step_id,entry_state_hash,entry_state_json,prompt,phase,data_json) VALUES(?,?,0,'answer','',?,'','terminal',?)")
            .bind(&step.id)
            .bind(&attempt.id)
            .bind(entry.to_string())
            .bind(serde_json::to_string(&step).unwrap())
            .execute(&store.pool)
            .await
            .unwrap();
        attempt.id
    }

    async fn quota_sample(store: &Store, run_id: &str, attempt_id: &str) {
        let sample = json!({"id":format!("quota-{attempt_id}"),"runId":run_id,"accountScope":"scope",
            "windowId":"window","capturedAt":1,"beforeUsedPercent":1.0,"afterUsedPercent":2.0,
            "resolutionPercent":1.0,"resetAt":null,"attribution":"controlled_batch","status":"measured",
            "completedTasks":1,"usedPercentagePoints":1.0,"reason":"","attemptIds":[attempt_id]});
        sqlx::query("INSERT INTO usage_observations(id,run_id,data_json) VALUES(?,?,?)")
            .bind(sample["id"].as_str())
            .bind(run_id)
            .bind(sample.to_string())
            .execute(&store.pool)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn carried_answers_are_archived_with_their_own_decision_and_excluded_ones_not_at_all() {
        let directory = crate::test_support::TempRoot::new();
        let service = crate::services::benchmarks::BenchmarkService {
            store: Store::open(directory.path()).await.unwrap(),
            backend: std::sync::Arc::new(
                crate::services::benchmarks::runner::FakeBackend::default(),
            ),
            wake: tokio::sync::Notify::new(),
            active: Default::default(),
            queries: Default::default(),
            app: None,
        };
        let store = &service.store;
        directory.register(&store.pool);
        let mut draft = crate::services::benchmarks::seeds::definitions().remove(0);
        draft.split = "train".into();
        let definition = store.save_draft(None, None, draft.clone()).await.unwrap();
        let first = store.publish(&definition.id, 1).await.unwrap();
        let mut inventory = service
            .backend
            .inventory("fake", None, false)
            .await
            .unwrap();
        let mut request = RunRequest {
            judge_policy: None,
            author_policy: None,
            request_key: "first-only".into(),
            version_ids: vec![first.id.clone()],
            configurations: vec![inventory.remove(0).configuration],
            repetitions: 1,
            timeout_seconds: first.manifest.limits.timeout_seconds,
            max_executions: 2,
            preview: false,
            parallelism: None,
            execution_limits: None,
            workflow_policy: None,
        };
        let only = service.start_run(request.clone()).await.unwrap();
        request.request_key = "both-versions".into();
        let both = service.start_run(request).await.unwrap();
        let carried = settle(store, only.attempts[0].clone()).await;
        let earlier = settle(store, both.attempts[0].clone()).await;
        draft.evaluator.expected = json!({"invented": "another answer"}).to_string();
        draft.evaluator.known_good = draft.evaluator.expected.clone();
        draft.evaluator.known_bad = "null".into();
        draft.evaluator.revision = "revision-2".into();
        let second = service.republish_evaluator(draft).await.unwrap();
        // An older plan could take the carrying version beside the first.
        let mut plan = both.request.clone();
        plan.version_ids.push(second.id.clone());
        store.set_run_request(&both.id, &plan).await.unwrap();
        let mut direct = both.attempts[0].clone();
        direct.id = "direct-attempt".into();
        direct.version_id = second.id.clone();
        store.insert_attempt(&direct).await.unwrap();
        let direct = settle(store, direct).await;
        for attempt in [&earlier, &direct] {
            quota_sample(store, &both.id, attempt).await;
        }

        // The decision for the first version never stands in for the second's.
        let refused = exported(&service).await.unwrap_err();
        assert_eq!(refused.code, "evidence_missing");
        let made = super::super::routing::snapshot(&both.id, &second, &plan);
        let mut tx = store.pool.begin().await.unwrap();
        super::super::routing::persist_snapshot(&mut tx, &made)
            .await
            .unwrap();
        tx.commit().await.unwrap();

        let snapshots = store.decision_snapshots().await.unwrap();
        let decision = |run: &str, version: &str| {
            let own = |s: &&DecisionSnapshot| s.run_id == run && s.version_id == version;
            snapshots.iter().find(own).unwrap().id.clone()
        };
        let row = |run: &str, version: &str, carrying: Option<&str>, attempt: &str| {
            json!([run, version, carrying, decision(run, version), attempt])
        };
        let outcome = |row: &Value| {
            let attempt = &row["matrix"][0]["outcomes"][0]["attemptId"];
            json!([
                row["runId"],
                row["taskVersion"],
                row["carriedTo"],
                row["decision"]["id"],
                attempt
            ])
        };
        let sorted = |mut rows: Vec<Value>| {
            rows.sort_by_key(Value::to_string);
            rows
        };
        let ([outcomes, ledger, steps], manifest) = exported(&service).await.unwrap();
        assert_eq!(
            sorted(outcomes.iter().map(outcome).collect()),
            sorted(vec![
                row(&only.id, &first.id, Some(&second.id), &carried),
                row(&both.id, &first.id, Some(&second.id), &earlier),
                row(&both.id, &second.id, None, &direct),
            ])
        );
        // The training ledger counts the test once, where its cells count now.
        assert_eq!(ledger.len(), 1);
        assert_eq!(ledger[0]["taskVersion"], second.id);
        let step = |row: &Value| json!([row["taskVersion"], row["rootAttemptId"]]);
        assert_eq!(
            sorted(steps.iter().map(step).collect()),
            sorted(vec![
                json!([first.id, carried]),
                json!([first.id, earlier]),
                json!([second.id, direct]),
            ])
        );
        assert_eq!(manifest["quota"].as_array().unwrap().len(), 2);

        // Without the first version, only the direct measurement is left.
        store.exclude_version(&first.id).await;
        let (files, manifest) = exported(&service).await.unwrap();
        let [outcomes, ledger, steps] = &files;
        assert_eq!(
            outcomes.iter().map(outcome).collect::<Vec<_>>(),
            [row(&both.id, &second.id, None, &direct)]
        );
        assert_eq!(ledger.len(), 1);
        assert_eq!(steps.len(), 1);
        assert_eq!(manifest["quota"].as_array().unwrap().len(), 1);
        let everything = json!([files, manifest]).to_string();
        for gone in [&first.id, &only.id, &carried, &earlier] {
            assert!(!everything.contains(gone.as_str()));
        }

        // Without the carrying version nothing of the test is left.
        store.lift_exclusion(&first.id).await;
        store.exclude_version(&second.id).await;
        let (files, manifest) = exported(&service).await.unwrap();
        assert!(files.iter().all(Vec::is_empty));
        assert!(manifest["quota"].as_array().unwrap().is_empty());
        directory.close().await;
    }

    #[tokio::test]
    async fn exported_decision_precedes_outcomes_and_reloads_with_missing_cost() {
        let directory = crate::test_support::TempRoot::new();
        let service = crate::services::benchmarks::BenchmarkService {
            store: Store::open(directory.path()).await.unwrap(),
            backend: std::sync::Arc::new(
                crate::services::benchmarks::runner::FakeBackend::default(),
            ),
            wake: tokio::sync::Notify::new(),
            active: Default::default(),
            queries: Default::default(),
            app: None,
        };
        directory.register(&service.store.pool);
        let mut draft = crate::services::benchmarks::seeds::definitions().remove(0);
        draft.split = "train".into();
        let definition = service.store.save_draft(None, None, draft).await.unwrap();
        let version = service.store.publish(&definition.id, 1).await.unwrap();
        let inventory = service
            .backend
            .inventory("fake", Some("private-account"), false)
            .await
            .unwrap();
        let run = service
            .start_run(RunRequest {
                judge_policy: None,
                author_policy: None,
                request_key: "export-test".into(),
                version_ids: vec![version.id],
                configurations: inventory.into_iter().map(|m| m.configuration).collect(),
                repetitions: crate::services::benchmarks::analysis::REQUIRED_REPETITIONS,
                timeout_seconds: version.manifest.limits.timeout_seconds,
                max_executions: 6,
                preview: false,
                parallelism: None,
                execution_limits: None,
                workflow_policy: None,
            })
            .await
            .unwrap();
        let snapshot = service.store.decision_snapshots().await.unwrap().remove(0);
        // One configuration's whole cell passes; the other never ran.
        let configuration = run.attempts[0].configuration.id.clone();
        let mut answered = Vec::new();
        for mut attempt in run
            .attempts
            .iter()
            .filter(|a| a.configuration.id == configuration)
            .cloned()
        {
            attempt.phase = "terminal".into();
            attempt.observed = Some(attempt.configuration.clone());
            attempt.outcome = Some("pass".into());
            attempt.finished_at = Some(now());
            attempt.output = Some("private-answer-not-a-feature".into());
            attempt.evidence_hash = Some("sealed".into());
            attempt.resolved_model = Some("fake-pass-2026".into());
            service.store.save_attempt(&attempt).await.unwrap();
            answered.push(json!(attempt.id));
        }
        assert_eq!(
            serde_json::to_value(&snapshot).unwrap(),
            serde_json::to_value(service.store.decision_snapshots().await.unwrap().remove(0))
                .unwrap()
        );
        let result = export(&service.store, &service.query_data().await.unwrap(), false)
            .await
            .unwrap();
        let body = tokio::fs::read_to_string(&result.path).await.unwrap();
        let row: Value = serde_json::from_str(body.trim()).unwrap();
        assert_eq!(row["decision"]["id"], snapshot.id);
        assert_eq!(row["matrix"].as_array().unwrap().len(), 2);
        assert!(row["matrix"][0]["outcomes"][0]["usage"]["cost"].is_null());
        // Each outcome names the model that answered, where its usage did.
        let outcomes: Vec<&Value> = row["matrix"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|cell| cell["outcomes"].as_array().unwrap())
            .collect();
        for outcome in &outcomes {
            let expected = if answered.contains(&outcome["attemptId"]) {
                json!("fake-pass-2026")
            } else {
                Value::Null
            };
            assert_eq!(outcome["resolvedModel"], expected);
        }
        assert!(!body.contains("private-account"));
        assert!(!body.contains("private-answer-not-a-feature"));
        let manifest: Value =
            serde_json::from_slice(&tokio::fs::read(&result.manifest_path).await.unwrap()).unwrap();
        assert_eq!(
            manifest["contentHash"],
            format!("{:x}", Sha256::digest(body.as_bytes()))
        );
        let ledger = tokio::fs::read_to_string(
            std::path::Path::new(&result.path).with_file_name("ledger.jsonl"),
        )
        .await
        .unwrap();
        assert!(ledger.contains(r#""resolvedModel":"fake-pass-2026""#));
        assert!(ledger.ends_with('\n'));
        assert!(ledger
            .lines()
            .all(|line| serde_json::from_str::<Value>(line).is_ok()));
        directory.close().await;
    }
}
