//! Ordinary scores belong to the retained artifact, not a calibration's runtime.
//! Reseating appends a new batch referencing the same artifact and paid votes;
//! it never rewrites the original receipts or charges their usage twice.
use super::*;

pub(super) const POLICY: &str = "retained-artifact-panel-v1";
/// The error code of a saved panel nobody can complete, now or after a reset.
pub(in super::super) const PANEL_UNAVAILABLE: &str = "judge_panel_unavailable";

pub(in super::super) fn recoverable(
    attempt: &Attempt,
    draft: &BenchmarkDraft,
    prompt: &str,
) -> Option<OpenBatch> {
    motion::check_saved(attempt, draft).ok()?;
    open_batch_matching(&attempt.evaluations, |marker| {
        marker.evaluator_revision == draft.evaluator.revision
            && marker
                .details
                .as_ref()
                .is_some_and(|d| d["protocol"]["prompt"] == prompt)
    })
}

/// Resolve from the persisted request even for a manual rescore or restart.
/// Historical plans only recorded the workflow discriminator.
pub(in super::super) async fn for_attempt(
    store: &Store,
    attempt: &Attempt,
    version: &BenchmarkVersion,
) -> Result<JudgeEvidence<'static>> {
    store.require_unheld(&attempt.id).await?;
    let raw: String = sqlx::query_scalar("SELECT request_json FROM run_plans WHERE id=?")
        .bind(&attempt.run_id)
        .fetch_optional(&store.pool)
        .await?
        .ok_or_else(|| BenchmarkError::new("evidence_missing", "Judging run not found"))?;
    let plan: Value = serde_json::from_str(&raw)?;
    if plan["judgePolicy"].is_null() {
        return Ok(if plan["workflowPolicy"].is_null() {
            JudgeEvidence::OrdinaryAttempt
        } else {
            JudgeEvidence::Attempt
        });
    }
    let request: RunRequest = serde_json::from_value(plan)?;
    request.check_judge_policy()?;
    if version.id != attempt.version_id {
        let original = store.version(&attempt.version_id).await?;
        if request.uses_selector_panel(&original.manifest)
            || request.uses_selector_panel(&version.manifest)
        {
            return Err(BenchmarkError::new(
                "selection_changed",
                "A frozen measurement cannot change published versions during judging",
            ));
        }
    }
    if !request.uses_selector_panel(&version.manifest) {
        return Ok(JudgeEvidence::OrdinaryAttempt);
    }
    request.require_dispatch_admission(now())?;
    store
        .require_current_versions(std::slice::from_ref(&attempt.version_id))
        .await?;
    if !selector_judging::reserved(&request, attempt, version)
        || store.planned_executions(&request).await? > request.max_executions as usize
    {
        return Err(BenchmarkError::new(
            "validation",
            "No frozen judge reservation for this attempt",
        ));
    }
    Ok(JudgeEvidence::SelectorAttempt)
}

pub(in super::super) fn protocol(draft: &BenchmarkDraft, panel: &[Configuration]) -> Value {
    let mut protocol = judge_protocol(draft, panel);
    let details = protocol.as_object_mut().expect("judge protocol object");
    details.remove("panelRecipe");
    details.remove("panelBinding");
    details.insert("artifactJudgingPolicy".into(), json!(POLICY));
    details.insert(
        "ordinaryPanelRecipe".into(),
        json!(crate::services::benchmarks::judge_pool::PANEL_RECIPE),
    );
    details.insert(
        "calibrationRecipe".into(),
        json!(crate::services::benchmarks::judge_pool::RECIPE),
    );
    protocol
}

fn same_model(left: &Configuration, right: &Configuration) -> bool {
    left.provider_id == right.provider_id
        && match (
            model_identity(&left.provider_id, &left.model_id),
            model_identity(&right.provider_id, &right.model_id),
        ) {
            (Some(left), Some(right)) => left == right,
            _ => left.model_id == right.model_id,
        }
}

/// An account or runtime change cannot give a paid model another seat.
pub(super) fn distinct_models(panel: &[Configuration]) -> bool {
    panel
        .iter()
        .enumerate()
        .all(|(i, judge)| !panel[..i].iter().any(|other| same_model(judge, other)))
}

/// The offered judges that may take a seat of a saved panel. The combined
/// replacement panel below still has to keep every original seat and sample.
pub(in super::super) fn available_replacements(
    candidates: &[&Configuration],
    offered: Vec<(Option<f64>, Configuration)>,
) -> Vec<Configuration> {
    if candidate_vendors(candidates).is_none() {
        return Vec::new();
    }
    // A new panel's one-per-lab shortlist hides same-lab replacements needed
    // to finish a saved three-seat panel after one provider runs out of quota.
    seatable(by_headroom(offered), &[])
        .into_iter()
        .map(|(judge, _)| judge)
        .filter(|judge| {
            crate::services::benchmarks::judge_pool::vendor(&judge.provider_id).is_some()
        })
        .collect()
}

/// The saved panel, whole or reduced, or the wait before one. In order: the
/// whole panel with the judges ready now; a reset, when the own judge of a
/// seat still to be asked is out of its usage limit (owner, 11-14: a usage
/// limit waits for its reset); a deferred listing; the reduced panel with the
/// judges ready now (owner, 11-14: a judge that failed on its own gives way to
/// another, or the panel goes on with two); a reset that seats two at all.
/// Paid seats require no current account capacity.
pub(in super::super) fn available_panel(
    open: &OpenBatch,
    candidates: &[&Configuration],
    draft: &BenchmarkDraft,
    offered: Vec<(Option<f64>, Configuration)>,
    mut quota: Vec<(i64, Configuration)>,
    deferred: Option<BenchmarkError>,
) -> Result<Vec<Configuration>> {
    // The completed panel keeps two judges that are no model of the case's
    // authors: a seat an author's model would unbalance goes to another.
    let complete = |offered: Vec<Configuration>| {
        replacement_panel(open, offered.clone())
            .filter(|panel| balanced(draft, panel))
            .or_else(|| {
                let others = offered
                    .into_iter()
                    .filter(|judge| !authors_model(draft, judge))
                    .collect();
                replacement_panel(open, others).filter(|panel| balanced(draft, panel))
            })
    };
    // The same balance for a panel that goes on with fewer judges.
    let reduced = |offered: Vec<Configuration>| {
        reduced_panel(open, &offered)
            .filter(|panel| balanced(draft, panel))
            .or_else(|| {
                let others: Vec<_> = offered
                    .into_iter()
                    .filter(|judge| !authors_model(draft, judge))
                    .collect();
                reduced_panel(open, &others).filter(|panel| balanced(draft, panel))
            })
    };
    // How many judges sit, whole or reduced; none below two.
    let sitting = |eligible: Vec<Configuration>| {
        complete(eligible.clone())
            .or_else(|| reduced(eligible))
            .map_or(0, |panel| panel.len())
    };
    let ready = available_replacements(candidates, offered.clone());
    if let Some(panel) = complete(ready.clone()) {
        return Ok(panel);
    }
    let now_sitting = sitting(ready.clone());
    quota.sort_by_key(|(until, _)| *until);
    // The first reset after which more judges sit than now.
    let first_reset = || {
        let mut potential = offered.clone();
        quota.iter().find_map(|(until, judge)| {
            potential.push((None, judge.clone()));
            (sitting(available_replacements(candidates, potential.clone())) > now_sitting)
                .then_some(*until)
        })
    };
    // A seat's own judge is limited only while no ready account offers its
    // model: two Claude accounts list the same models.
    let own_judge_limited = open.panel.iter().any(|seat| {
        !open.asked.contains(seat)
            && !ready.iter().any(|judge| same_model(seat, judge))
            && quota.iter().any(|(_, judge)| same_model(seat, judge))
    });
    if own_judge_limited {
        if let Some(until) = first_reset() {
            return Err(judge_quota_wait(Some(until)));
        }
    }
    if let Some(deferred) = deferred {
        return Err(deferred);
    }
    // A judge out of its limit that could only stand in for a seat whose
    // judge failed on its own holds nothing. 12-05: three answers of a run
    // otherwise settled waited a day for Grok's weekly limit after a Claude
    // judge gave no sheet, though two judges stood ready.
    if let Some(panel) = reduced(ready) {
        return Ok(panel);
    }
    // Fewer than two judges now: wait for a reset that seats two, as a new
    // panel does.
    if let Some(until) = first_reset() {
        return Err(judge_quota_wait(Some(until)));
    }
    Err(BenchmarkError::new(
        PANEL_UNAVAILABLE,
        "The saved panel needs another eligible calibrated judge; add one to the judge pool",
    ))
}

/// The saved panel without the seats nobody can take: its paid seats, then
/// the judges offered now, by model and lab as [`replacement_panel`] seats
/// them, while at least [`MIN_JUDGES`] sit. A seat's own model offered on
/// another account or runtime keeps it. Its scores are marked `reducedPanel`
/// (see [`reseat`]), as a new panel of two is, so boards can show or leave
/// them out (owner, 11-14: a failed judge gives way to another, or the panel
/// goes on with two).
pub(in super::super) fn reduced_panel(
    open: &OpenBatch,
    offered: &[Configuration],
) -> Option<Vec<Configuration>> {
    let panel = seated(open, offered.to_vec());
    (panel.len() >= MIN_JUDGES && panel.len() < open.panel.len()).then_some(panel)
}

/// Paid seats stay. Only unfilled seats may take a currently eligible judge.
/// The original panel size and samples keep the admitted call budget bounded.
pub(in super::super) fn replacement_panel(
    open: &OpenBatch,
    offered: Vec<Configuration>,
) -> Option<Vec<Configuration>> {
    let panel = seated(open, offered);
    (panel.len() == open.panel.len()).then_some(panel)
}

/// The saved panel's paid seats and the seats still offered as they are,
/// then judges offered now that are no model already seated, up to the
/// saved size.
fn seated(open: &OpenBatch, offered: Vec<Configuration>) -> Vec<Configuration> {
    let mut panel: Vec<_> = open
        .panel
        .iter()
        .filter(|judge| open.asked.contains(judge) || offered.contains(judge))
        .cloned()
        .collect();
    // Prefer an unrepresented lab, then another distinct calibrated model.
    for distinct_lab in [true, false] {
        for judge in &offered {
            if panel.len() == open.panel.len() {
                break;
            }
            if !panel.iter().any(|paid| same_model(paid, judge))
                && (!distinct_lab
                    || !panel.iter().any(|paid| {
                        crate::services::benchmarks::judge_pool::vendor(&paid.provider_id)
                            == crate::services::benchmarks::judge_pool::vendor(&judge.provider_id)
                    }))
            {
                panel.push(judge.clone());
            }
        }
    }
    panel
}

/// Whether a judge of `batch` failed on its own (see
/// [`judge_recovery::judge_failed`]) and holds no valid vote in it: the
/// seat moves to another judge. A judge with a vote in the batch keeps its
/// seat, so its failed sample waits for an explicit recovery.
pub(in super::super) fn judge_interrupted(attempt: &Attempt, batch: &str) -> bool {
    let of_batch = |e: &Evaluation| {
        e.details
            .as_ref()
            .is_some_and(|d| d["judgeBatchId"] == batch)
    };
    attempt.evaluations.iter().any(|failure| {
        of_batch(failure)
            && judge_recovery::judge_failed(failure)
            && !attempt
                .evaluations
                .iter()
                .any(|vote| of_batch(vote) && valid_vote(vote) && vote.judge == failure.judge)
    })
}

pub(in super::super) fn quota_interrupted(attempt: &Attempt, batch: &str) -> bool {
    attempt.evaluations.iter().any(|e| {
        e.provenance == "judge_failure"
            && !in_flight(e)
            && e.details.as_ref().is_some_and(|d| {
                d["judgeBatchId"] == batch && judge_quota_stop(&d["providerError"])
            })
    })
}

fn marker<'a>(attempt: &'a Attempt, batch: &str) -> Option<&'a Evaluation> {
    attempt.evaluations.iter().find(|e| {
        e.provenance == "render"
            && e.details
                .as_ref()
                .is_some_and(|d| d["judgeBatchId"] == batch)
    })
}

pub(in super::super) fn needs_reseating(
    attempt: &Attempt,
    open: &OpenBatch,
    panel: &[Configuration],
) -> bool {
    open.panel != panel
        || marker(attempt, &open.id).is_some_and(|e| {
            e.details.as_ref().is_some_and(|d| {
                d["protocol"]["panelRecipe"] == crate::services::benchmarks::judge_panel::RECIPE
            })
        })
}

/// The only changes a retained vote can undergo. Use the same projection
/// when writing and when checking a saved reference, including a correction.
fn retained_vote(original: &Evaluation, batch: &str, id: String, at: i64) -> Option<Evaluation> {
    let mut vote = original.clone();
    vote.id = id;
    vote.created_at = at;
    vote.usage = None;
    let details = vote.details.as_mut()?.as_object_mut()?;
    for field in ["sessionId", "requestKey", "durationMs"] {
        details.remove(field);
    }
    let source = details.insert("judgeBatchId".into(), json!(batch))?;
    details.insert("reusedEvaluationId".into(), json!(original.id));
    details.insert("reusedJudgeBatchId".into(), source);
    Some(vote)
}

pub(super) fn is_copy(e: &Evaluation) -> bool {
    matches!(e.provenance.as_str(), "judge" | "judge_failure")
        && e.details.as_ref().is_some_and(|d| {
            d.get("reusedEvaluationId").is_some() || d.get("reusedJudgeBatchId").is_some()
        })
}

/// Each handoff consumes one earlier open batch. This validates a chain
/// in append order, without following untrusted links recursively.
pub(super) fn verify_retained(evaluations: &[&Evaluation]) -> Option<()> {
    let mut ids = std::collections::BTreeSet::new();
    let mut batches = std::collections::BTreeSet::new();
    let mut prior = std::collections::BTreeMap::new();
    if evaluations
        .iter()
        .any(|e| e.id.trim().is_empty() || !ids.insert(&e.id))
    {
        return None;
    }
    let first = evaluations.iter().position(|e| e.provenance == "render")?;
    if evaluations[..first].iter().any(|e| is_copy(e)) {
        return None;
    }
    let mut rest = &evaluations[first..];
    while let Some((&marker, tail)) = rest.split_first() {
        let end = tail
            .iter()
            .position(|e| e.provenance == "render")
            .unwrap_or(tail.len());
        let (answers, remaining) = tail.split_at(end);
        rest = remaining;
        let d = marker.details.as_ref()?;
        let batch = d["judgeBatchId"].as_str()?;
        if batch.trim().is_empty() || !batches.insert(batch) {
            return None;
        }
        let recovery = &d["judgeRecovery"];
        if recovery["recipe"] == POLICY {
            let source = recovery["sourceBatchId"].as_str()?;
            let (previous, originals) = prior.remove(source)?;
            verify_transfer(previous, originals, marker, answers)?;
        } else if recovery.get("sourceBatchId").is_some() || answers.iter().any(|e| is_copy(e)) {
            return None;
        }
        prior.insert(batch, (marker, answers));
    }
    Some(())
}

fn verify_transfer(
    previous: &Evaluation,
    originals: &[&Evaluation],
    marker: &Evaluation,
    answers: &[&Evaluation],
) -> Option<()> {
    let old = previous.details.as_ref()?;
    let d = marker.details.as_ref()?;
    let from = &old["protocol"];
    let to = &d["protocol"];
    let before: Vec<Configuration> = serde_json::from_value(from["panel"].clone()).ok()?;
    let after: Vec<Configuration> = serde_json::from_value(to["panel"].clone()).ok()?;
    let samples = from["samplesPerJudge"].as_u64().unwrap_or(1);
    if previous.created_at > marker.created_at
        || previous.evaluator_revision != marker.evaluator_revision
        || previous.artifacts.is_empty()
        || json!(previous.artifacts) != json!(marker.artifacts)
        || to["artifactJudgingPolicy"] != POLICY
        || to["ordinaryPanelRecipe"] != pool::PANEL_RECIPE
        || to.get("panelRecipe").is_some()
        || to.get("panelBinding").is_some()
        || [
            "prompt",
            "renderer",
            "installedRendererRevision",
            "criticalCheckPolicy",
            "requiredMotion",
            "rubricCriteria",
        ]
        .iter()
        .any(|k| from.get(*k) != to.get(*k))
        || !(MIN_JUDGES..=before.len()).contains(&after.len())
        || !distinct_models(&after)
        || (after.len() < before.len()) != (d["reducedPanel"] == true)
        || samples == 0
        || to["samplesPerJudge"] != samples
        || old["expectedJudges"] != samples.checked_mul(before.len() as u64)?
        || d["expectedJudges"] != samples.checked_mul(after.len() as u64)?
        || originals.iter().any(|e| in_flight(e))
    {
        return None;
    }

    let mut paid = std::collections::BTreeMap::new();
    for &e in originals.iter().filter(|e| e.provenance == "judge") {
        let detail = e.details.as_ref()?;
        let judge = e.judge.as_ref()?;
        if !valid_vote(e)
            || e.verdict != "judged"
            || detail["usageComplete"] != true
            || detail["judgeBatchId"] != old["judgeBatchId"]
            || e.evaluator_revision != previous.evaluator_revision
            || e.created_at > marker.created_at
            || !before.contains(judge)
            || !after.contains(judge)
            || (!is_copy(e) && detail["sessionId"].as_str()?.trim().is_empty())
            || (!is_copy(e)
                && detail.get("correction").is_some()
                && !originals
                    .iter()
                    .any(|source| judge_corrections::corrects(e, source)))
        {
            return None;
        }
        paid.insert(e.id.as_str(), e);
    }
    if paid.len() as u64 >= old["expectedJudges"].as_u64()? {
        return None;
    }
    for &copy in answers.iter().filter(|e| is_copy(e)) {
        let detail = copy.details.as_ref()?;
        let original = paid.remove(detail["reusedEvaluationId"].as_str()?)?;
        let expected = retained_vote(
            original,
            d["judgeBatchId"].as_str()?,
            copy.id.clone(),
            copy.created_at,
        )?;
        if copy.created_at < marker.created_at || json!(expected) != json!(copy) {
            return None;
        }
    }
    paid.is_empty().then_some(())
}

pub(in super::super) fn reseat(
    attempt: &mut Attempt,
    draft: &BenchmarkDraft,
    open: &OpenBatch,
    panel: Vec<Configuration>,
    candidates: &[&Configuration],
) -> Result<OpenBatch> {
    motion::check_saved(attempt, draft)?;
    let mut next = marker(attempt, &open.id)
        .cloned()
        .ok_or_else(|| BenchmarkError::new("evidence_missing", "Saved judge batch not found"))?;
    let previous = next.details.as_ref().expect("open batch details");
    let prompt = previous["protocol"]["prompt"].as_str().unwrap_or_default();
    let renderer = previous["protocol"]["renderer"]
        .as_str()
        .unwrap_or_default();
    let batch = uuid::Uuid::new_v4().to_string();
    let samples = open.expected / open.panel.len();
    // A panel that goes on without a seat nobody can take expects fewer
    // sheets, and says so on its scores.
    let expected = panel.len() * samples;
    let reduced = panel.len() < open.panel.len();
    let mut protocol = protocol(draft, &panel);
    // The old pixels/text and rubric are exactly what the retained votes saw.
    protocol["prompt"] = json!(prompt);
    protocol["renderer"] = json!(renderer);
    protocol["samplesPerJudge"] = json!(samples);
    protocol["expectedJudges"] = json!(expected);
    if let Some(installed) = previous["protocol"].get("installedRendererRevision") {
        protocol["installedRendererRevision"] = installed.clone();
    }
    let hash = sampled_protocol_hash(
        &panel,
        prompt,
        renderer,
        Some(crate::services::benchmarks::judge_pool::PANEL_RECIPE),
        samples,
    );
    let hash = motion::protocol_hash(hash, attempt.motion_scoring.as_deref());
    let at = now();
    let retained: Vec<_> = judge_corrections::effective_answers(&attempt.evaluations)
        .into_iter()
        .filter(|e| {
            valid_vote(e)
                && e.evaluator_revision == next.evaluator_revision
                && e.details
                    .as_ref()
                    .is_some_and(|d| d["judgeBatchId"] == open.id)
                && e.judge.as_ref().is_some_and(|j| open.asked.contains(j))
        })
        .map(|original| retained_vote(original, &batch, uuid::Uuid::new_v4().to_string(), at))
        .collect::<Option<_>>()
        .ok_or_else(motion::mismatch)?;
    if retained.len() != open.asked.len() {
        return Err(BenchmarkError::new(
            "evidence_mismatch",
            "Saved judge votes changed during reseating",
        ));
    }
    next.id = uuid::Uuid::new_v4().to_string();
    next.created_at = at;
    next.reason = "Saved artifact retained for the current judge panel".into();
    next.details = Some(json!({
        "judgeBatchId":batch,"expectedJudges":expected,"protocolHash":hash,"protocol":protocol,
        "judgeRecovery":{"recipe":POLICY,"sourceBatchId":open.id},
        "sameVendor":same_vendor(candidates,&panel),"ownModel":own_model(candidates,&panel),
        "authorModel":author_model_judges(draft,&panel),"reducedPanel":reduced,
    }));
    let start = attempt.evaluations.len();
    attempt.evaluations.push(next);
    attempt.evaluations.extend(retained);
    if let Err(error) = motion::check_saved(attempt, draft) {
        attempt.evaluations.truncate(start);
        return Err(error);
    }
    Ok(OpenBatch {
        id: batch,
        panel,
        asked: open.asked.clone(),
        expected,
        rendering: open.rendering.clone(),
        rendering_hash: open.rendering_hash.clone(),
    })
}

#[cfg(test)]
mod tests;
