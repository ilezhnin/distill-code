//! Stage 4 of the staged plan: choosing a configuration for a class of work
//! from the measured evidence, and the held-out harness that decides whether
//! that choice may be trusted over the personas' fixed lists.
//!
//! A selection reads the routing evidence of the class (train cases by
//! default, never held-out ones), compares the candidates on the cases they
//! all measured, and weighs reliability, speed and cost as the role asks.
//! Short of the coverage threshold it takes the persona's prior instead, and
//! says so. The harness replays the selector on every held-out case of a
//! class against each single model, the best of them, the per-case oracle and
//! the persona; the selector gain is the selector's mean reward over the best
//! fixed model's. Until it is above zero the selector is not the deciding
//! factor anywhere.

use crate::services::benchmarks::{
    analysis, fits,
    routing::{self, candidate_key, CandidateAttempts},
    store::{now, Store},
    types::*,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// Cases every compared candidate must have measured in a class before its
/// evidence decides; short of it the persona's prior does.
pub const COVERAGE_THRESHOLD: u32 = 8;
/// How long evidence stays current for a selection.
const MAX_EVIDENCE_AGE_MS: u64 = 365 * 24 * 3600 * 1000;
/// The role context every pool case is written in.
const CLEAN_CONTEXT: &str = "clean-v1";
/// Most candidates a selection compares, and most models the harness does.
const MAX_COMPARED: usize = 200;

/// What a role weighs, as the class boards do by default: reliability first,
/// then speed, then cost.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoleWeights {
    pub quality: f64,
    pub speed: f64,
    pub cost: f64,
}

impl Default for RoleWeights {
    fn default() -> Self {
        Self {
            quality: 0.8,
            speed: 0.15,
            cost: 0.05,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SelectionQuery {
    pub work_class_id: String,
    #[serde(default)]
    pub facets: TaskFacets,
    /// The configurations the caller can run now.
    pub candidates: Vec<RoutingCandidate>,
    #[serde(default)]
    pub weights: Option<RoleWeights>,
    /// The persona's ranking, best first: the choice while evidence is short.
    #[serde(default)]
    pub prior: Vec<Configuration>,
    #[serde(default)]
    pub min_cases: Option<u32>,
    #[serde(default)]
    pub cutoff_at: Option<i64>,
    /// Evidence splits; only train is accepted, including explicit requests.
    #[serde(default)]
    pub permitted_splits: Option<Vec<String>>,
    /// Exclude this family when choosing for an unseen task from it.
    #[serde(default)]
    pub target_family: Option<String>,
}

/// One candidate's standing in a selection, on the shared cases.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CandidateStanding {
    pub candidate_key: String,
    pub configuration: Configuration,
    pub status: String,
    pub reason: String,
    /// Mean case reward: 1 for a case passed every repetition, a judged
    /// case its mean.
    pub quality: Option<f64>,
    pub speed_share: Option<f64>,
    pub cost_share: Option<f64>,
    pub score: Option<f64>,
}

/// A selection and why: its decision snapshot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    pub id: String,
    pub created_at: i64,
    pub work_class_id: String,
    pub facets: TaskFacets,
    pub chosen: Option<Configuration>,
    pub chosen_key: Option<String>,
    /// `evidence`, `prior`, `only` for the one available candidate, or
    /// `none` when neither names one.
    pub source: String,
    pub reason: String,
    pub shared_cases: u32,
    pub min_cases: u32,
    pub weights: RoleWeights,
    pub standings: Vec<CandidateStanding>,
}

/// The attempts on a class's cases, by candidate.
fn class_attempts<'a>(data: &'a QueryData, work_class_id: &str) -> CandidateAttempts<'a> {
    routing::candidate_attempts(data, |v| v.manifest.work_class_id == work_class_id)
}

/// Read the same complete cells and evaluator semantics as the boards.
fn measures(
    data: &QueryData,
    attempts: &CandidateAttempts<'_>,
    row: &RoutingEvidenceRow,
    cutoff: i64,
) -> BTreeMap<String, analysis::CaseCell> {
    let own = attempts.get(&row.candidate_key).into_iter().flatten();
    let by_id: BTreeMap<&str, &Attempt> = own.map(|a| (a.id.as_str(), *a)).collect();
    let versions: BTreeMap<&str, &BenchmarkVersion> =
        data.versions.iter().map(|v| (v.id.as_str(), v)).collect();
    let attempts: Vec<&Attempt> = row
        .attempt_ids
        .iter()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .filter_map(|id| by_id.get(id.as_str()).copied())
        .filter(|a| versions.contains_key(a.version_id.as_str()))
        .collect();
    analysis::case_cells(
        &attempts,
        Some(cutoff),
        analysis::CaseProtocol {
            required: &|id| analysis::required_repetitions(data, versions[id]),
            graded: &|id| versions[id].manifest.evaluator.kind == "rubric",
        },
    )
    .into_iter()
    .filter(|(_, cell)| cell.complete)
    .map(|(id, cell)| (id.to_owned(), cell))
    .collect()
}

/// The best on record over `own`, 0 to 1, for a solved case only.
fn share(record: Option<f64>, own: Option<f64>) -> Option<f64> {
    match (record, own) {
        (Some(record), Some(own)) if own > 0.0 => Some((record / own).min(1.0)),
        (Some(_), Some(_)) => Some(1.0),
        _ => None,
    }
}

fn validate_candidates(candidates: &[RoutingCandidate], compared: usize) -> Result<()> {
    let keys: BTreeSet<_> = candidates
        .iter()
        .map(|c| candidate_key(&c.configuration))
        .collect();
    if compared > MAX_COMPARED || keys.len() != candidates.len() {
        return Err(BenchmarkError::new(
            "validation",
            format!("A selector requires at most {MAX_COMPARED} distinct candidate identities"),
        ));
    }
    Ok(())
}

pub fn select(data: &QueryData, query: &SelectionQuery) -> Result<Selection> {
    select_among(data, &class_attempts(data, &query.work_class_id), query)
}

/// Selects from the class's `attempts`.
fn select_among(
    data: &QueryData,
    attempts: &CandidateAttempts<'_>,
    query: &SelectionQuery,
) -> Result<Selection> {
    validate_candidates(&query.candidates, query.candidates.len())?;
    let splits = query
        .permitted_splits
        .clone()
        .unwrap_or_else(|| vec!["train".into()]);
    if splits.iter().any(|split| split != "train") {
        return Err(BenchmarkError::new(
            "validation",
            "A selection reads training evidence only",
        ));
    }
    let weights = query.weights.unwrap_or_default();
    if [weights.quality, weights.speed, weights.cost]
        .iter()
        .any(|w| !w.is_finite() || *w < 0.0)
        || weights.quality <= 0.0
        || !(weights.quality + weights.speed + weights.cost).is_finite()
    {
        return Err(BenchmarkError::new(
            "validation",
            "Role weights are non-negative and weigh quality",
        ));
    }
    let min_cases = query.min_cases.unwrap_or(COVERAGE_THRESHOLD).max(1);
    let cutoff = query.cutoff_at.unwrap_or_else(now);
    let evidence = routing::evidence_among(
        data,
        attempts,
        &RoutingEvidenceQuery {
            schema_version: 1,
            mode: "class".into(),
            purpose: if query.target_family.is_some() {
                "selector"
            } else {
                "analysis"
            }
            .into(),
            target_version_id: None,
            target_family: query.target_family.clone().unwrap_or_default(),
            work_class_id: query.work_class_id.clone(),
            facets: query.facets.clone(),
            role_context_hash: CLEAN_CONTEXT.into(),
            entry_state_hash: None,
            candidates: query.candidates.clone(),
            cutoff_at: cutoff,
            permitted_splits: splits,
            objective: RoutingObjective {
                kind: "quality".into(),
                min_quality: 0.0,
            },
            constraints: RoutingConstraints::default(),
            max_age_ms: MAX_EVIDENCE_AGE_MS,
            timeout_seconds: None,
        },
    )?;
    // Candidates with measured evidence that may be chosen.
    let usable: Vec<(&RoutingEvidenceRow, BTreeMap<String, analysis::CaseCell>)> = evidence
        .candidates
        .iter()
        .filter(|row| row.available && !matches!(row.status.as_str(), "unavailable" | "excluded"))
        .map(|row| (row, measures(data, attempts, row, cutoff)))
        .collect();
    let shared: BTreeSet<&str> = match usable.split_first() {
        None => BTreeSet::new(),
        Some(((_, first), rest)) => first
            .keys()
            .map(String::as_str)
            .filter(|case| rest.iter().all(|(_, cases)| cases.contains_key(*case)))
            .collect(),
    };
    let record = |pick: &dyn Fn(&analysis::CaseCell) -> Option<f64>, case: &str| {
        // Apply the same resource dimensions to every candidate on a case.
        // Dropping only one candidate's unknown duration or cost would make
        // its missing measurements a scoring advantage.
        usable
            .iter()
            .filter_map(|(_, cases)| cases.get(case).filter(|m| m.reward > 0.0))
            .map(pick)
            .collect::<Option<Vec<_>>>()
            .and_then(|values| values.into_iter().min_by(f64::total_cmp))
    };
    let mut standings: Vec<CandidateStanding> = evidence
        .candidates
        .iter()
        .map(|row| {
            let measured = usable
                .iter()
                .find(|(usable, _)| usable.candidate_key == row.candidate_key)
                .map(|(_, cases)| cases);
            let on_shared: Vec<(&str, &analysis::CaseCell)> = measured
                .map(|cases| {
                    shared
                        .iter()
                        .filter_map(|case| cases.get(*case).map(|m| (*case, m)))
                        .collect()
                })
                .unwrap_or_default();
            let quality = (!on_shared.is_empty()).then(|| {
                on_shared.iter().map(|(_, m)| m.reward).sum::<f64>() / on_shared.len() as f64
            });
            let mean_share = |pick: &dyn Fn(&analysis::CaseCell) -> Option<f64>| {
                let shares: Vec<f64> = on_shared
                    .iter()
                    .filter(|(_, m)| m.reward > 0.0)
                    .filter_map(|(case, m)| share(record(pick, case), pick(m)))
                    .collect();
                (!shares.is_empty()).then(|| shares.iter().sum::<f64>() / shares.len() as f64)
            };
            let speed_share = mean_share(&|m| m.duration_ms);
            let cost_share = mean_share(&|m| m.cost);
            let score = quality.map(|_| {
                on_shared
                    .iter()
                    .map(|(case, cell)| {
                        if cell.reward == 0.0 {
                            return 0.0;
                        }
                        let mut total = weights.quality;
                        let mut weight = weights.quality;
                        if let Some(s) = share(record(&|m| m.duration_ms, case), cell.duration_ms) {
                            total += weights.speed * s;
                            weight += weights.speed;
                        }
                        if let Some(c) = share(record(&|m| m.cost, case), cell.cost) {
                            total += weights.cost * c;
                            weight += weights.cost;
                        }
                        cell.reward * total / weight
                    })
                    .sum::<f64>()
                    / on_shared.len() as f64
            });
            CandidateStanding {
                candidate_key: row.candidate_key.clone(),
                configuration: row.configuration.clone(),
                status: row.status.clone(),
                reason: row.reason.clone(),
                quality,
                speed_share,
                cost_share,
                score,
            }
        })
        .collect();
    let prior: Vec<String> = query.prior.iter().map(candidate_key).collect();
    let prior_rank = |key: &str| prior.iter().position(|p| p == key).unwrap_or(usize::MAX);
    let available: BTreeSet<String> = query
        .candidates
        .iter()
        .filter(|c| c.available)
        .map(|c| candidate_key(&c.configuration))
        .collect();
    let by_evidence = (usable.len() >= 2 && shared.len() as u32 >= min_cases)
        .then(|| {
            standings
                .iter()
                .filter(|s| s.score.is_some() && available.contains(&s.candidate_key))
                .max_by(|a, b| {
                    a.score
                        .partial_cmp(&b.score)
                        .unwrap_or(std::cmp::Ordering::Equal)
                        .then(
                            a.quality
                                .partial_cmp(&b.quality)
                                .unwrap_or(std::cmp::Ordering::Equal),
                        )
                        .then(prior_rank(&b.candidate_key).cmp(&prior_rank(&a.candidate_key)))
                        .then(b.candidate_key.cmp(&a.candidate_key))
                })
        })
        .flatten();
    let (chosen_key, source, reason) = match by_evidence {
        Some(best) => (
            Some(best.candidate_key.clone()),
            "evidence",
            format!(
                "Best weighted score on the {} cases of the class every candidate measured",
                shared.len()
            ),
        ),
        None => {
            let short = format!(
                "The class has {} cases every candidate measured, short of {}",
                shared.len(),
                min_cases
            );
            match prior.iter().find(|key| available.contains(*key)) {
                Some(key) => (
                    Some(key.clone()),
                    "prior",
                    format!("{short}; the persona's ranking decides"),
                ),
                // With one candidate there is nothing to choose between.
                None if available.len() == 1 => (
                    available.first().cloned(),
                    "only",
                    format!("{short}; one candidate is available"),
                ),
                None => (
                    None,
                    "none",
                    format!("{short}, and no ranked candidate is available"),
                ),
            }
        }
    };
    standings.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(prior_rank(&a.candidate_key).cmp(&prior_rank(&b.candidate_key)))
    });
    let chosen = chosen_key.as_ref().and_then(|key| {
        query
            .candidates
            .iter()
            .find(|c| &candidate_key(&c.configuration) == key)
            .map(|c| c.configuration.clone())
    });
    Ok(Selection {
        id: uuid::Uuid::new_v4().to_string(),
        created_at: now(),
        work_class_id: query.work_class_id.clone(),
        facets: query.facets.clone(),
        chosen,
        chosen_key,
        source: source.into(),
        reason,
        shared_cases: shared.len() as u32,
        min_cases,
        weights,
        standings,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HarnessQuery {
    pub work_class_id: String,
    pub candidates: Vec<RoutingCandidate>,
    #[serde(default)]
    pub weights: Option<RoleWeights>,
    #[serde(default)]
    pub prior: Vec<Configuration>,
    #[serde(default)]
    pub min_cases: Option<u32>,
}

/// One policy's mean reward over the harness's cases.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyResult {
    /// `fixed`, `best_fixed`, `oracle`, `persona` or `selector`.
    pub policy: String,
    /// The model of a `fixed`, `best_fixed` or `persona` policy.
    pub model_key: Option<String>,
    pub mean_reward: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessReport {
    pub work_class_id: String,
    /// Held-out cases every model has a complete cell on.
    pub cases: u32,
    pub policies: Vec<PolicyResult>,
    /// The selector's mean reward over the best fixed model's.
    pub selector_gain: Option<f64>,
    pub reason: String,
}

/// The configuration a model ran a case on, and its reward.
type ModelReward = (Configuration, f64);

/// Replays the selector on the class's held-out cases against the fixed
/// policies (see the module). It compares models, as the leaderboard does:
/// the candidates of one model are its configurations, and each case runs on
/// the one of its execution profile.
pub fn harness(data: &QueryData, query: &HarnessQuery) -> Result<HarnessReport> {
    let candidates: Vec<&RoutingCandidate> =
        query.candidates.iter().filter(|c| c.available).collect();
    let mut models: Vec<String> = Vec::new();
    for candidate in &candidates {
        let key = analysis::model_key(&candidate.configuration);
        if !models.contains(&key) {
            models.push(key);
        }
    }
    validate_candidates(&query.candidates, models.len())?;
    let cutoff = now();
    let attempts = class_attempts(data, &query.work_class_id);
    let mut selection_query = SelectionQuery {
        work_class_id: query.work_class_id.clone(),
        facets: TaskFacets::default(),
        candidates: Vec::new(),
        weights: query.weights,
        prior: Vec::new(),
        min_cases: query.min_cases,
        cutoff_at: Some(cutoff),
        permitted_splits: None,
        target_family: None,
    };
    // Validate the contract even when the held-out pool is empty.
    select_among(data, &attempts, &selection_query)?;
    let pool = analysis::pool(data, &ResultQuery::default());
    // Each held-out case of the class with a complete cell for every model.
    let mut rewards: Vec<(&BenchmarkVersion, Vec<ModelReward>)> = Vec::new();
    for version in pool.iter().filter(|v| {
        v.manifest.split == "held_out"
            && v.manifest.work_class_id == query.work_class_id
            && v.manifest.role_context_hash == CLEAN_CONTEXT
            && v.manifest.entry_state.is_none()
    }) {
        // Evaluation and inference use the same eligibility, inventory,
        // time-budget and newest-cell rules. Held-out labels are read only
        // here, never by select.
        let evidence = routing::evidence_among(
            data,
            &attempts,
            &RoutingEvidenceQuery {
                schema_version: 1,
                mode: "exact".into(),
                purpose: "analysis".into(),
                target_version_id: Some(version.id.clone()),
                target_family: String::new(),
                work_class_id: query.work_class_id.clone(),
                facets: TaskFacets::default(),
                role_context_hash: CLEAN_CONTEXT.into(),
                entry_state_hash: None,
                candidates: candidates
                    .iter()
                    .filter(|c| fits(&version.manifest, &c.configuration))
                    .map(|c| (*c).clone())
                    .collect(),
                cutoff_at: cutoff,
                permitted_splits: vec!["held_out".into()],
                objective: RoutingObjective {
                    kind: "quality".into(),
                    min_quality: 0.0,
                },
                constraints: RoutingConstraints::default(),
                max_age_ms: MAX_EVIDENCE_AGE_MS,
                timeout_seconds: None,
            },
        )?;
        // A model measured under two billing modes stands on its newest cell.
        let mut cells: BTreeMap<String, (&RoutingEvidenceRow, f64)> = BTreeMap::new();
        for row in &evidence.candidates {
            let Some(cell) = measures(data, &attempts, row, cutoff).remove(&version.id) else {
                continue;
            };
            let newest = cells
                .entry(analysis::model_key(&row.configuration))
                .or_insert((row, cell.reward));
            if row.latest_evidence_at > newest.0.latest_evidence_at {
                *newest = (row, cell.reward);
            }
        }
        let row: Option<Vec<_>> = models
            .iter()
            .map(|model| {
                let (row, reward) = cells.get(model)?;
                Some((row.configuration.clone(), *reward))
            })
            .collect();
        if let Some(row) = row {
            rewards.push((version, row));
        }
    }
    let cases = rewards.len();
    if cases == 0 || models.is_empty() {
        return Ok(HarnessReport {
            work_class_id: query.work_class_id.clone(),
            cases: 0,
            policies: Vec::new(),
            selector_gain: None,
            reason: "No held-out case of the class has a complete cell for every model".into(),
        });
    }
    let mean = |pick: &dyn Fn(&[ModelReward]) -> f64| {
        rewards.iter().map(|(_, row)| pick(row)).sum::<f64>() / cases as f64
    };
    let mut policies: Vec<PolicyResult> = models
        .iter()
        .enumerate()
        .map(|(index, key)| PolicyResult {
            policy: "fixed".into(),
            model_key: Some(key.clone()),
            mean_reward: mean(&|row| row[index].1),
        })
        .collect();
    let best_fixed = policies
        .iter()
        .max_by(|a, b| a.mean_reward.total_cmp(&b.mean_reward))
        .cloned()
        .expect("at least one model");
    policies.push(PolicyResult {
        policy: "best_fixed".into(),
        ..best_fixed.clone()
    });
    policies.push(PolicyResult {
        policy: "oracle".into(),
        model_key: None,
        mean_reward: mean(&|row| row.iter().map(|(_, reward)| *reward).fold(0.0, f64::max)),
    });
    let prior: Vec<usize> = query
        .prior
        .iter()
        .map(analysis::model_key)
        .filter_map(|key| models.iter().position(|model| *model == key))
        .collect();
    if let Some(&index) = prior.first() {
        policies.push(PolicyResult {
            policy: "persona".into(),
            model_key: Some(models[index].clone()),
            mean_reward: mean(&|row| row[index].1),
        });
    }
    // The selector chooses per case, from train evidence and the case's facets;
    // a case it abstains on scores 0, so abstaining never opens the gate.
    let mut selected = 0.0;
    let mut abstained = 0;
    for (version, row) in &rewards {
        selection_query.facets = version.manifest.facets.clone();
        selection_query.target_family = Some(version.manifest.task_family.clone());
        // It chooses among the models as they run this case.
        selection_query.candidates = row
            .iter()
            .map(|(configuration, _)| RoutingCandidate {
                configuration: configuration.clone(),
                available: true,
                reason: None,
            })
            .collect();
        selection_query.prior = prior.iter().map(|&index| row[index].0.clone()).collect();
        let selection = select_among(data, &attempts, &selection_query)?;
        match selection.chosen_key.and_then(|key| {
            row.iter()
                .find(|(configuration, _)| candidate_key(configuration) == key)
        }) {
            Some((_, reward)) => selected += reward,
            None => abstained += 1,
        }
    }
    let selector = selected / cases as f64;
    policies.push(PolicyResult {
        policy: "selector".into(),
        model_key: None,
        mean_reward: selector,
    });
    Ok(HarnessReport {
        work_class_id: query.work_class_id.clone(),
        cases: cases as u32,
        policies,
        selector_gain: Some(selector - best_fixed.mean_reward),
        reason: if abstained == 0 {
            format!("{cases} held-out cases with a complete cell for every model")
        } else {
            format!(
                "{cases} held-out cases with a complete cell for every model; the selector chose nothing on {abstained}, scored 0"
            )
        },
    })
}

impl Store {
    /// Keeps a selection as its decision snapshot.
    pub async fn save_selection(&self, selection: &Selection) -> Result<()> {
        sqlx::query(
            "INSERT INTO selector_decisions(id,created_at,work_class_id,data_json) VALUES(?,?,?,?)",
        )
        .bind(&selection.id)
        .bind(selection.created_at)
        .bind(&selection.work_class_id)
        .bind(serde_json::to_string(selection)?)
        .execute(&self.pool)
        .await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn configuration(model: &str) -> Configuration {
        Configuration {
            id: model.into(),
            provider_id: "claude".into(),
            account_id: Some("account".into()),
            model_id: model.into(),
            effort: Some("high".into()),
            fast_mode: Some(false),
            billing_mode: "subscription".into(),
            execution_profile: "native_text".into(),
            inventory_revision: Some("runtime".into()),
            model_name: None,
        }
    }

    /// Ten train and four held-out debug cases. `strong` solves every train
    /// case and the easy held-out ones, `fast` solves half the train cases
    /// in a fifth of the time and the hard held-out ones.
    fn data() -> QueryData {
        let mut data = crate::services::benchmarks::analysis::tests::dataset();
        data.attempts.clear();
        data.runs.truncate(1);
        data.runs[0].request.configurations = vec![configuration("strong"), configuration("fast")];
        data.runs[0].request.timeout_seconds = 3_600;
        let finished = now() - 60_000;
        data.versions.clear();
        for index in 0..14 {
            let mut manifest = crate::services::benchmarks::seeds::definitions().remove(0);
            manifest.work_class_id = "debug".into();
            manifest.task_family = format!("family-{index}");
            manifest.split = if index < 10 { "train" } else { "held_out" }.into();
            manifest.facets.difficulty = Some(if index % 2 == 0 { "easy" } else { "hard" }.into());
            data.versions.push(BenchmarkVersion {
                id: format!("case-{index}"),
                definition_id: format!("definition-{index}"),
                content_hash: format!("hash-{index}"),
                published_at: 1,
                manifest,
                carries_from: None,
            });
        }
        data.runs[0].request.version_ids = data.versions.iter().map(|v| v.id.clone()).collect();
        for version in data.versions.clone() {
            let index: usize = version.id.trim_start_matches("case-").parse().unwrap();
            let hard = index % 2 == 1;
            for model in ["strong", "fast"] {
                let pass = match (model, index < 10, hard) {
                    ("strong", true, _) => true,
                    ("fast", true, _) => !hard,
                    ("strong", false, _) => !hard,
                    ("fast", false, _) => hard,
                    _ => false,
                };
                let config = configuration(model);
                data.attempts.push(Attempt {
                    carried_from: None,
                    motion_scoring: None,
                    pre_answer_refusals: 0,
                    infrastructure_retries: 0,
                    id: format!("{model}-{}", version.id),
                    run_id: data.runs[0].id.clone(),
                    version_id: version.id.clone(),
                    configuration: config.clone(),
                    repetition: 0,
                    phase: "terminal".into(),
                    outcome: Some(if pass { "pass" } else { "fail" }.into()),
                    reason: None,
                    wait_until: None,
                    session_id: None,
                    host_run_id: None,
                    observed: Some(config),
                    started_at: Some(finished - 1_000),
                    finished_at: Some(finished),
                    duration_ms: Some(if model == "fast" { 200 } else { 1_000 }),
                    output: Some("output".into()),
                    evidence_hash: Some("sealed".into()),
                    usage: TokenUsage {
                        cost: Some(0.01),
                        ..TokenUsage::default()
                    },
                    evaluations: vec![],
                    event_cursor: 1,
                    workflow_steps: Vec::new(),
                    native_execution_ms: None,
                    resolved_model: None,
                    repository_result: None,
                    collection_context: None,
                    sandbox_admission: None,
                    account_load: None,
                    phase_times: None,
                    activity: None,
                    credit_use: None,
                });
            }
        }
        data
    }

    fn candidates() -> Vec<RoutingCandidate> {
        ["strong", "fast"]
            .map(|model| RoutingCandidate {
                configuration: configuration(model),
                available: true,
                reason: None,
            })
            .to_vec()
    }

    fn query(prior: &[&str]) -> SelectionQuery {
        SelectionQuery {
            work_class_id: "debug".into(),
            facets: TaskFacets::default(),
            candidates: candidates(),
            weights: None,
            prior: prior.iter().map(|model| configuration(model)).collect(),
            min_cases: None,
            cutoff_at: None,
            permitted_splits: None,
            target_family: None,
        }
    }

    fn harness_query() -> HarnessQuery {
        HarnessQuery {
            work_class_id: "debug".into(),
            candidates: candidates(),
            weights: None,
            prior: vec![configuration("fast")],
            min_cases: Some(4),
        }
    }

    fn repeat_three(data: &mut QueryData) {
        data.required_repetitions = 3;
        data.runs[0].request.repetitions = 3;
        data.attempts = data
            .attempts
            .iter()
            .flat_map(|attempt| {
                (0..3).map(move |repetition| Attempt {
                    id: format!("{}-{repetition}", attempt.id),
                    repetition,
                    ..attempt.clone()
                })
            })
            .collect();
    }

    #[test]
    fn rubric_endpoints_are_averaged_in_selection_and_the_harness() {
        let mut data = data();
        repeat_three(&mut data);
        for version in &mut data.versions {
            version.manifest.evaluator.kind = "rubric".into();
        }
        for attempt in &mut data.attempts {
            attempt.outcome = Some(
                if attempt.configuration.model_id == "strong" && attempt.repetition != 1 {
                    "pass"
                } else {
                    "fail"
                }
                .into(),
            );
        }
        let selected = select(&data, &query(&[])).unwrap();
        assert_eq!(selected.source, "evidence");
        assert!((selected.standings[0].quality.unwrap() - 2.0 / 3.0).abs() < 1e-12);
        let report = harness(&data, &harness_query()).unwrap();
        assert_eq!(report.cases, 4);
        assert_eq!(
            report
                .policies
                .iter()
                .find(|p| p.policy == "best_fixed")
                .unwrap()
                .mean_reward,
            2.0 / 3.0
        );
        // The identical numeric outcomes on an objective case require 3/3.
        for version in &mut data.versions {
            version.manifest.evaluator.kind = "exact".into();
        }
        assert!(select(&data, &query(&[]))
            .unwrap()
            .standings
            .iter()
            .all(|s| s.quality == Some(0.0)));
        assert!(harness(&data, &harness_query())
            .unwrap()
            .policies
            .iter()
            .all(|p| p.mean_reward == 0.0));
    }

    #[test]
    fn development_results_never_supply_selection_coverage() {
        let mut data = data();
        for version in &mut data.versions {
            if version.manifest.split == "train" {
                version.manifest.split = "development".into();
            }
        }
        let mut q = query(&["strong"]);
        let result = select(&data, &q).unwrap();
        assert_eq!(result.shared_cases, 0);
        assert_eq!(result.source, "prior");
        // The direct API and its no-target analysis path must both refuse it.
        for target in [None, Some("unseen-target".into())] {
            q.target_family = target;
            q.permitted_splits = Some(vec!["development".into(), "train".into()]);
            assert!(select(&data, &q).is_err());
        }
    }

    #[test]
    fn incomplete_cells_never_satisfy_selection_coverage() {
        let mut data = data();
        repeat_three(&mut data);
        data.attempts.retain(|a| {
            !(a.version_id == "case-0" && a.configuration.model_id == "fast" && a.repetition == 2)
        });
        assert_eq!(select(&data, &query(&[])).unwrap().shared_cases, 9);
        data.attempts
            .retain(|a| a.configuration.model_id != "fast" || a.repetition == 0);
        let selected = select(&data, &query(&["fast"])).unwrap();
        assert_eq!(selected.shared_cases, 0);
        assert_eq!(selected.source, "prior");
        assert_eq!(harness(&data, &harness_query()).unwrap().cases, 0);
    }

    #[test]
    fn an_unmeasured_available_candidate_cannot_disappear_from_the_comparison() {
        let data = data();
        let mut q = query(&["strong"]);
        q.candidates.push(RoutingCandidate {
            configuration: configuration("new"),
            available: true,
            reason: None,
        });
        let selected = select(&data, &q).unwrap();
        assert_eq!(
            (selected.source.as_str(), selected.shared_cases),
            ("prior", 0)
        );
    }

    #[test]
    fn resource_scores_cannot_buy_back_failure_or_reward_missing_measurements() {
        let mut data = data();
        let selected = select(&data, &query(&[])).unwrap();
        let fast = selected
            .standings
            .iter()
            .find(|s| s.configuration.model_id == "fast")
            .unwrap();
        assert_eq!(fast.quality, Some(0.5));
        assert_eq!(fast.score, Some(0.5));
        for attempt in &mut data.attempts {
            attempt.outcome = Some("pass".into());
            if attempt.configuration.model_id == "strong" {
                attempt.duration_ms = None;
            }
        }
        let selected = select(&data, &query(&["strong"])).unwrap();
        assert_eq!(
            selected.chosen_key,
            Some(candidate_key(&configuration("strong")))
        );
        assert!(selected
            .standings
            .iter()
            .all(|s| s.score == Some(1.0) && s.speed_share.is_none()));
    }

    #[test]
    fn harness_uses_eligible_protocol_cells_and_current_inventory() {
        let original = data();
        let mut short = original.clone();
        short.runs[0].request.timeout_seconds = 1;
        assert_eq!(harness(&short, &harness_query()).unwrap().cases, 0);
        let mut preview = original.clone();
        preview.runs[0].request.preview = true;
        assert_eq!(harness(&preview, &harness_query()).unwrap().cases, 0);
        let mut stale = original.clone();
        for attempt in &mut stale.attempts {
            attempt.observed.as_mut().unwrap().inventory_revision = Some("old-runtime".into());
        }
        assert_eq!(harness(&stale, &harness_query()).unwrap().cases, 0);
        // Who wrote a case takes no case from the harness.
        let cases = harness(&original, &harness_query()).unwrap().cases;
        let mut authored = original.clone();
        authored.versions[10].manifest.environment["authoredBy"] =
            serde_json::json!([configuration("strong")]);
        assert_eq!(harness(&authored, &harness_query()).unwrap().cases, cases);
        assert_eq!(cases, 4);
        let mut role = original.clone();
        role.versions[10].manifest.role_context_hash = "different-persona".into();
        assert_eq!(harness(&role, &harness_query()).unwrap().cases, 3);
        // An unavailable candidate is not a baseline or an owed cell.
        let mut q = harness_query();
        q.candidates[1].available = false;
        assert_eq!(harness(&original, &q).unwrap().cases, 4);
        assert!(harness(&original, &q)
            .unwrap()
            .policies
            .iter()
            .filter_map(|p| p.model_key.as_ref())
            .all(|key| key == &analysis::model_key(&configuration("strong"))));
    }

    /// A policy's mean reward.
    fn mean(report: &HarnessReport, policy: &str) -> f64 {
        report
            .policies
            .iter()
            .find(|p| p.policy == policy)
            .unwrap()
            .mean_reward
    }

    #[test]
    fn the_harness_runs_a_model_on_the_profile_of_each_case() {
        let mut data = data();
        let repository = |configuration: &mut Configuration| {
            configuration.execution_profile = "protected_repository".into();
        };
        for version in &mut data.versions[12..] {
            version.manifest.evaluator.kind = "repository".into();
        }
        for attempt in &mut data.attempts {
            if ["case-12", "case-13"].contains(&attempt.version_id.as_str()) {
                repository(&mut attempt.configuration);
                repository(attempt.observed.as_mut().unwrap());
            }
        }
        let mut query = harness_query();
        query
            .candidates
            .extend(candidates().into_iter().map(|mut c| {
                repository(&mut c.configuration);
                c
            }));
        let report = harness(&data, &query).unwrap();
        // Its text and its repository configuration are one model, so every
        // case has a cell of every model.
        assert_eq!(report.cases, 4);
        let fixed = report.policies.iter().filter(|p| p.policy == "fixed");
        assert_eq!(fixed.count(), 2);
        assert_eq!(mean(&report, "best_fixed"), 0.5);
        assert_eq!(mean(&report, "oracle"), 1.0);
        assert_eq!(mean(&report, "persona"), 0.5);
        // No training case ran in a repository, so there the persona's model
        // is the choice, on its repository configuration: it solves the hard
        // case.
        assert_eq!(mean(&report, "selector"), 0.25);
    }

    #[test]
    fn a_model_billed_two_ways_stands_on_its_newest_cell() {
        let mut data = data();
        let first = data.attempts.iter().find(|a| a.id == "strong-case-10");
        let mut again = first.unwrap().clone();
        again.id = "strong-case-10-again".into();
        again.configuration.billing_mode = "api".into();
        again.observed = Some(again.configuration.clone());
        again.finished_at = again.finished_at.map(|at| at + 1_000);
        again.outcome = Some("fail".into());
        let mut query = harness_query();
        query.candidates.push(RoutingCandidate {
            configuration: again.configuration.clone(),
            available: true,
            reason: None,
        });
        data.attempts.push(again);
        let report = harness(&data, &query).unwrap();
        assert_eq!(report.cases, 4);
        let fixed: Vec<f64> = report
            .policies
            .iter()
            .filter(|p| p.policy == "fixed")
            .map(|p| p.mean_reward)
            .collect();
        assert_eq!(fixed, [0.25, 0.5]);
    }

    #[test]
    fn the_harness_bounds_the_models_it_compares() {
        let query = |models: usize| HarnessQuery {
            candidates: (0..models)
                .flat_map(|index| {
                    ["subscription", "api"].map(|billing_mode| RoutingCandidate {
                        configuration: Configuration {
                            billing_mode: billing_mode.into(),
                            ..configuration(&format!("model-{index}"))
                        },
                        available: true,
                        reason: None,
                    })
                })
                .collect(),
            ..harness_query()
        };
        let data = data();
        assert_eq!(harness(&data, &query(200)).unwrap().cases, 0);
        assert!(harness(&data, &query(201)).is_err());
    }

    #[test]
    fn harness_excludes_the_target_family_from_training() {
        let mut data = data();
        for version in data.versions.iter_mut().take(10) {
            version.manifest.task_family = "family-10".into();
        }
        let mut q = harness_query();
        q.prior = vec![configuration("strong")];
        let report = harness(&data, &q).unwrap();
        assert_eq!(
            report
                .policies
                .iter()
                .find(|p| p.policy == "selector")
                .unwrap()
                .mean_reward,
            0.25
        );
        let mut q = query(&["strong"]);
        q.target_family = Some("family-10".into());
        let selected = select(&data, &q).unwrap();
        assert_eq!(
            (selected.source.as_str(), selected.shared_cases),
            ("prior", 0)
        );
    }

    #[test]
    fn harness_validates_inputs_even_without_measurements() {
        let mut data = data();
        data.attempts.clear();
        let mut q = harness_query();
        q.candidates.push(q.candidates[0].clone());
        assert!(harness(&data, &q).is_err());
        let mut q = harness_query();
        q.weights = Some(RoleWeights {
            quality: f64::NAN,
            speed: 0.0,
            cost: 0.0,
        });
        assert!(harness(&data, &q).is_err());
        let mut q = harness_query();
        q.work_class_id = "unknown".into();
        assert!(harness(&data, &q).is_err());
    }

    #[test]
    fn evidence_decides_once_the_class_is_covered_and_the_prior_until_then() {
        let data = data();
        let chosen = select(&data, &query(&["fast"])).unwrap();
        assert_eq!(chosen.source, "evidence");
        assert_eq!(chosen.shared_cases, 10);
        assert_eq!(
            chosen.chosen_key,
            Some(candidate_key(&configuration("strong")))
        );
        // Fast's speed cannot buy back the cases it fails.
        let fast = chosen
            .standings
            .iter()
            .find(|s| s.configuration.model_id == "fast")
            .unwrap();
        assert_eq!(fast.quality, Some(0.5));
        assert_eq!(fast.speed_share, Some(1.0));
        // Short of the threshold the persona's ranking decides.
        let mut short = query(&["fast"]);
        short.min_cases = Some(11);
        let chosen = select(&data, &short).unwrap();
        assert_eq!(chosen.source, "prior");
        assert_eq!(
            chosen.chosen_key,
            Some(candidate_key(&configuration("fast")))
        );
        assert!(chosen.reason.contains("short of 11"), "{}", chosen.reason);
        // One candidate and no ranking: it is the choice.
        let mut alone = query(&[]);
        alone.candidates.truncate(1);
        alone.min_cases = Some(11);
        let chosen = select(&data, &alone).unwrap();
        assert_eq!(chosen.source, "only");
        assert_eq!(
            chosen.chosen_key,
            Some(candidate_key(&configuration("strong")))
        );
        // Two unranked candidates short of evidence: none is chosen.
        let mut unranked = query(&[]);
        unranked.min_cases = Some(11);
        assert_eq!(select(&data, &unranked).unwrap().source, "none");
        // Held-out evidence is never read.
        let mut leaking = query(&[]);
        leaking.permitted_splits = Some(vec!["held_out".into()]);
        assert!(select(&data, &leaking).is_err());
    }

    #[test]
    fn the_harness_measures_the_selector_against_fixed_policies() {
        let data = data();
        let report = harness(
            &data,
            &HarnessQuery {
                work_class_id: "debug".into(),
                candidates: candidates(),
                weights: None,
                prior: vec![configuration("fast")],
                min_cases: Some(4),
            },
        )
        .unwrap();
        assert_eq!(report.cases, 4);
        let of = |policy: &str| {
            report
                .policies
                .iter()
                .find(|p| p.policy == policy)
                .unwrap()
                .mean_reward
        };
        assert_eq!(of("best_fixed"), 0.5);
        assert_eq!(of("oracle"), 1.0);
        assert_eq!(of("persona"), 0.5);
        // Train evidence by difficulty points at fast for easy cases and strong
        // for hard ones; on held-out each fails there, so the selector loses
        // to the best fixed configuration and may not decide.
        assert_eq!(of("selector"), 0.0);
        assert_eq!(report.selector_gain, Some(-0.5));
    }
}
