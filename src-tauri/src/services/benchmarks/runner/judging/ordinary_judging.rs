//! Ordinary scores belong to the retained artifact, not a calibration's runtime.
//! Reseating appends a new batch referencing the same artifact and paid votes;
//! it never rewrites the original receipts or charges their usage twice.
use super::*;

const POLICY: &str = "retained-artifact-panel-v1";
/// The error code of a saved panel nobody can complete, now or after a reset.
pub(in super::super) const PANEL_UNAVAILABLE: &str = "judge_panel_unavailable";

pub(in super::super) fn recoverable(
    attempt: &Attempt,
    draft: &BenchmarkDraft,
    prompt: &str,
) -> Option<OpenBatch> {
    open_batch_matching(&attempt.evaluations, |marker| {
        marker.evaluator_revision == draft.evaluator.revision
            && marker
                .details
                .as_ref()
                .is_some_and(|d| d["protocol"]["prompt"] == prompt)
    })
}

pub(in super::super) async fn for_attempt(store: &Store, attempt: &Attempt) -> Result<bool> {
    let policy: Option<Option<String>> = sqlx::query_scalar(
        "SELECT json_extract(request_json,'$.workflowPolicy') FROM run_plans WHERE id=?",
    )
    .bind(&attempt.run_id)
    .fetch_optional(&store.pool)
    .await?;
    match policy {
        Some(policy) => Ok(policy.is_none()),
        None => Err(BenchmarkError::new(
            "evidence_missing",
            "Judging run not found",
        )),
    }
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

/// Complete the saved panel before classifying a wait. Paid seats require no
/// current account capacity; only a missing seat's own judge may defer on
/// quota.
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
    let ready = available_replacements(candidates, offered.clone());
    if let Some(panel) = complete(ready.clone()) {
        return Ok(panel);
    }
    quota.sort_by_key(|(until, _)| *until);
    // A seat whose own judge hit its usage limit waits for the reset (owner,
    // 11-14). A judge that could only stand in for another seat holds none:
    // 12-05, three answers of a run otherwise settled waited a day for
    // Grok's weekly limit after Opus gave no sheet, though two judges stood.
    let own_seat = |judge: &Configuration| {
        open.panel
            .iter()
            .any(|seat| !open.asked.contains(seat) && same_model(seat, judge))
    };
    let mut potential = offered;
    for (until, judge) in quota.into_iter().filter(|(_, judge)| own_seat(judge)) {
        potential.push((None, judge));
        let eligible = available_replacements(candidates, potential.clone());
        if complete(eligible).is_some() {
            return Err(judge_quota_wait(Some(until)));
        }
    }
    if let Some(deferred) = deferred {
        return Err(deferred);
    }
    // Nobody can take the missing seat now, and its own judge has no reset
    // to wait for: the panel goes on with the judges it has, marked, while
    // two remain that are no model of the case's authors.
    reduced_panel(open, &ready)
        .filter(|panel| balanced(draft, panel))
        .ok_or_else(|| {
            BenchmarkError::new(
            PANEL_UNAVAILABLE,
            "The saved panel needs another eligible calibrated judge; add one to the judge pool",
        )
        })
}

/// The saved panel without the seats nobody can take: its paid seats and
/// those still offered, while at least [`MIN_JUDGES`] remain. Its scores
/// are marked `reducedPanel` (see [`reseat`]), as a new panel of two is, so
/// boards can show or leave them out (owner, 11-14: a failed judge gives
/// way to another, or the panel goes on with two).
pub(in super::super) fn reduced_panel(
    open: &OpenBatch,
    offered: &[Configuration],
) -> Option<Vec<Configuration>> {
    let panel: Vec<_> = open
        .panel
        .iter()
        .filter(|judge| open.asked.contains(judge) || offered.contains(judge))
        .cloned()
        .collect();
    (panel.len() >= MIN_JUDGES && panel.len() < open.panel.len()).then_some(panel)
}

/// Paid seats stay. Only unfilled seats may take a currently eligible judge.
/// The original panel size and samples keep the admitted call budget bounded.
pub(in super::super) fn replacement_panel(
    open: &OpenBatch,
    offered: Vec<Configuration>,
) -> Option<Vec<Configuration>> {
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
    (panel.len() == open.panel.len()).then_some(panel)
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

pub(in super::super) fn reseat(
    attempt: &mut Attempt,
    draft: &BenchmarkDraft,
    open: &OpenBatch,
    panel: Vec<Configuration>,
    candidates: &[&Configuration],
) -> Result<OpenBatch> {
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
        .map(|original| {
            let mut vote = original.clone();
            vote.id = uuid::Uuid::new_v4().to_string();
            vote.created_at = at;
            vote.usage = None;
            let details = vote.details.as_mut().unwrap().as_object_mut().unwrap();
            // These are references to completed scores, never new provider turns.
            for field in ["sessionId", "requestKey", "durationMs"] {
                details.remove(field);
            }
            details.insert("judgeBatchId".into(), json!(batch));
            details.insert("reusedEvaluationId".into(), json!(original.id));
            details.insert("reusedJudgeBatchId".into(), json!(open.id));
            vote
        })
        .collect();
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
    attempt.evaluations.push(next);
    attempt.evaluations.extend(retained);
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
