//! A timeline can designate one scored criterion as mandatory. Keep the
//! original shares so a saved panel can verify the same decision again.
use super::*;
use serde::de::{self, Deserializer, MapAccess, Visitor};
use serde_json::Map;

pub(in crate::services::benchmarks) const POLICY: &str = "required-motion-v1";
pub(in crate::services::benchmarks) const FAILED: f64 = 0.2;

pub(in crate::services::benchmarks) fn criterion(source: &Value) -> Option<&str> {
    let rule = source.get("requiredMotion")?;
    let id = rule["criterionId"].as_str()?;
    (rule.as_object()?.len() == 2
        && rule["policy"] == POLICY
        && source["rubricCriteria"]
            .as_array()?
            .iter()
            .any(|c| c["id"] == id))
    .then_some(id)
}

fn digest(version: &str, revision: &str, source: &Value, prompt: &str) -> String {
    fixtures::hash(
        json!([
            version,
            revision,
            source["requiredMotion"],
            source["rubricCriteria"],
            prompt
        ])
        .to_string()
        .as_bytes(),
    )
}

pub(in crate::services::benchmarks) fn identity(
    version: &str,
    draft: &BenchmarkDraft,
) -> Option<String> {
    draft.environment.get("requiredMotion")?;
    Some(digest(
        version,
        &draft.evaluator.revision,
        &draft.environment,
        &judge_prompt(draft, &rubric_criteria(draft)),
    ))
}

/// Keep historical panel hashes for tasks without a mandatory criterion.
pub(super) fn protocol_hash(base: String, scoring: Option<&str>) -> String {
    match scoring {
        Some(key) => format!(
            "{POLICY}:{}",
            fixtures::hash(json!([base, key]).to_string().as_bytes())
        ),
        None => base,
    }
}

fn panel_for(marker: &Evaluation, version: &str, key: &str) -> Option<Vec<Configuration>> {
    let details = marker.details.as_ref()?;
    let p = &details["protocol"];
    let prompt = p["prompt"].as_str()?;
    let renderer = p["renderer"].as_str()?;
    let panel: Vec<Configuration> = serde_json::from_value(p["panel"].clone()).ok()?;
    let hash = details["protocolHash"].as_str()?;
    criterion(p)?;
    if marker.verdict != "rendered"
        || marker.score.is_some()
        || marker.judge.is_some()
        || marker.usage.is_some()
        || !(MIN_JUDGES..=MAX_JUDGES).contains(&panel.len())
        || !ordinary_judging::distinct_models(&panel)
        || digest(version, &marker.evaluator_revision, p, prompt) != key
        || p["samplesPerJudge"] != 1
        || p["expectedJudges"] != panel.len()
        || details["expectedJudges"] != panel.len()
        || details["judgeBatchId"].as_str()?.is_empty()
        || marker
            .artifacts
            .first()
            .is_none_or(|a| a.hash.is_empty() || a.path.is_empty())
        || p.get("criticalCheckPolicy").is_some()
    {
        return None;
    }
    let recipe = if p["panelRecipe"] == frozen::RECIPE {
        if p["panelBinding"] != frozen::binding(&panel, prompt, renderer) {
            return None;
        }
        None
    } else {
        if p.get("panelRecipe").is_some()
            || p.get("panelBinding").is_some()
            || p["ordinaryPanelRecipe"] != pool::PANEL_RECIPE
        {
            return None;
        }
        Some(pool::PANEL_RECIPE)
    };
    let base = sampled_protocol_hash(&panel, prompt, renderer, recipe, 1);
    // Earlier panels hashed the prompt alone. Accept that hash only after
    // proving the full structured contract against the independent key.
    (hash == base || hash == protocol_hash(base, Some(key))).then_some(panel)
}

pub(in crate::services::benchmarks) fn mismatch() -> BenchmarkError {
    BenchmarkError::new(
        "evidence_mismatch",
        "Saved judge evidence does not match the published motion rubric. No judge was asked.",
    )
}

/// Check only evidence visible at the requested cutoff. Orphaned votes must
/// never reach the legacy markerless median or be billed a second time.
pub(in crate::services::benchmarks) fn verify(
    version: &str,
    key: Option<&str>,
    evaluations: &[&Evaluation],
) -> Result<()> {
    let receipt_mismatch = || {
        if key.is_some() {
            mismatch()
        } else {
            BenchmarkError::new(
                "evidence_mismatch",
                "Saved judge receipts are inconsistent. No judge was asked.",
            )
        }
    };
    let mut current = None;
    let mut seen = std::collections::BTreeSet::new();
    let mut sessions = std::collections::BTreeSet::new();
    let mut requests = std::collections::BTreeSet::new();
    let mut batches = std::collections::BTreeSet::new();
    let mut ids = std::collections::BTreeSet::new();
    let mut retained = false;
    let mut start = 0;
    let mut outstanding = None;
    let mut latest = None;
    for (pos, &e) in evaluations.iter().enumerate() {
        let d = e.details.as_ref().unwrap_or(&Value::Null);
        let copied = ordinary_judging::is_copy(e);
        match e.provenance.as_str() {
            "render" => {
                start = pos;
                retained |= d["judgeRecovery"]["recipe"] == ordinary_judging::POLICY
                    || d["judgeRecovery"].get("sourceBatchId").is_some();
            }
            "judge" | "judge_failure" => {
                let prior = &evaluations[start..pos];
                let valid = if e.provenance == "judge" {
                    valid_vote(e)
                } else {
                    !copied
                        && e.verdict == "abstained"
                        && e.score.is_none()
                        && (d["criteria"].is_null() || d["criticalCheckStatus"] == "unknown")
                };
                if !valid
                    || !judge_corrections::valid_assessment(e, prior)
                    || d.get("inFlight").is_some_and(|v| !v.is_boolean())
                {
                    return Err(receipt_mismatch());
                }
                retained |= copied;
                if !copied && d.get("correction").is_none() {
                    panel::verify_request(e, prior).ok_or_else(receipt_mismatch)?;
                }
                if in_flight(e) {
                    if outstanding.is_some()
                        || d["usageComplete"] != false
                        || d["sessionId"].as_str().is_none_or(str::is_empty)
                        || d["requestKey"].as_str().is_none_or(str::is_empty)
                        || d["dispatched"] == false
                        || d["selectionNotAcknowledged"] == true
                    {
                        return Err(receipt_mismatch());
                    }
                    outstanding = Some((e.created_at, pos));
                }
            }
            // Outside mandatory motion, visual notes never contribute to the score.
            "human_visual" if key.is_none() => {}
            "human" | "human_visual"
                if e.details
                    .as_ref()
                    .is_some_and(|d| !analysis::valid_review_details(d)) =>
            {
                // Older non-motion overrides could inherit a judge's receipt
                // instead of a criterion map. Require the original vote.
                if key.is_some()
                    || e.judge.is_none()
                    || !evaluations[..pos].iter().any(|vote| {
                        vote.provenance == "judge"
                            && vote.judge == e.judge
                            && vote.details == e.details
                    })
                {
                    return Err(receipt_mismatch());
                }
            }
            "objective"
                if e.judge.is_some()
                    || d.get("judgeBatchId").is_some()
                    || d.get("sessionId").is_some() =>
            {
                return Err(receipt_mismatch());
            }
            _ => {}
        }
        // Resuming an older batch inserts answers before the next marker.
        // Use the event time, breaking equal timestamps by recorded position.
        if matches!(e.provenance.as_str(), "render" | "judge" | "judge_failure") {
            latest = latest.max(Some((e.created_at, pos)));
        }
        let Some(key) = key else {
            if e.provenance == "render"
                && (d["protocol"].get("requiredMotion").is_some()
                    || d["protocol"].get("rubricCriteria").is_some()
                    || d["protocolHash"]
                        .as_str()
                        .is_some_and(|h| h.starts_with(POLICY)))
            {
                return Err(mismatch());
            }
            continue;
        };
        if e.id.trim().is_empty() || !ids.insert(&e.id) {
            return Err(mismatch());
        }
        match e.provenance.as_str() {
            "render" => {
                let panel = panel_for(e, version, key).ok_or_else(mismatch)?;
                if !batches.insert(d["judgeBatchId"].as_str().ok_or_else(mismatch)?) {
                    return Err(mismatch());
                }
                current = Some((e, panel));
                seen.clear();
            }
            "judge" | "judge_failure" => {
                let (marker, panel) = current.as_ref().ok_or_else(mismatch)?;
                let m = marker.details.as_ref().ok_or_else(mismatch)?;
                let seat = panel
                    .iter()
                    .position(|j| Some(j) == e.judge.as_ref())
                    .ok_or_else(mismatch)?;
                if d["judgeBatchId"] != m["judgeBatchId"]
                    || e.evaluator_revision != marker.evaluator_revision
                    || e.created_at < marker.created_at
                    || seen.contains(&seat)
                    || !d["correction"].is_null()
                    || !d["criticalCheckStatus"].is_null()
                {
                    return Err(mismatch());
                }
                if let Some(session) = d.get("sessionId") {
                    let id = session.as_str().ok_or_else(mismatch)?;
                    if id.trim().is_empty() || !sessions.insert(id) || copied {
                        return Err(mismatch());
                    }
                }
                if let Some(request) = d.get("requestKey") {
                    let id = request.as_str().ok_or_else(mismatch)?;
                    if id.trim().is_empty() || !requests.insert(id) || d.get("sessionId").is_none()
                    {
                        return Err(mismatch());
                    }
                }
                if e.provenance == "judge" {
                    if (!copied && d.get("sessionId").is_none())
                        || vote(&m["protocol"], e).is_none()
                    {
                        return Err(mismatch());
                    }
                    seen.insert(seat);
                } else {
                    // A motion sheet always yields a score. A genuine failure
                    // can carry usage and a raw reply, but never a parsed sheet.
                    if !d["criteria"].is_null() || !d["usageComplete"].is_boolean() {
                        return Err(mismatch());
                    }
                    if in_flight(e) {
                        seen.insert(seat);
                    }
                }
            }
            // A native rubric check can reject an unrenderable answer or
            // leave it waiting for its panel. It cannot award points.
            "objective"
                if e.usage.is_none()
                    && e.artifacts.is_empty()
                    && (e.details.is_none() || d == &json!({"candidateLimit":true}))
                    && matches!(
                        (e.verdict.as_str(), e.score),
                        ("pending_review", None) | ("fail", Some(0.0))
                    ) => {}
            "human" | "human_visual" if e.judge.is_none() && e.usage.is_none() => {}
            _ => return Err(mismatch()),
        }
    }
    if outstanding.is_some() && outstanding != latest {
        return Err(receipt_mismatch());
    }
    if retained {
        ordinary_judging::verify_retained(evaluations).ok_or_else(receipt_mismatch)?;
    }
    Ok(())
}

/// An unfinished turn leaves earlier settlements readable, but no batch
/// may dispatch again while that turn is unresolved.
pub(super) fn verify_recovery(
    version: &str,
    key: Option<&str>,
    evaluations: &[Evaluation],
) -> Result<()> {
    verify(version, key, &evaluations.iter().collect::<Vec<_>>())?;
    if evaluations.iter().any(in_flight) {
        return Err(BenchmarkError::new(
            "evidence_mismatch",
            "A judge turn is still outstanding. Reconcile it before asking another judge.",
        ));
    }
    Ok(())
}

/// Reconstruct the independent key for records predating its storage.
pub(in crate::services::benchmarks) fn bind(
    attempt: &mut Attempt,
    physical: &str,
    key: Option<String>,
) -> Result<()> {
    if attempt.version_id != physical
        || (attempt.motion_scoring.is_some() && attempt.motion_scoring != key)
    {
        return Err(mismatch());
    }
    attempt.motion_scoring = key;
    Ok(())
}

pub(super) fn prepare(attempt: &mut Attempt, version: &BenchmarkVersion) -> Result<()> {
    if version.manifest.environment.get("requiredMotion").is_some() {
        if attempt.version_id != version.id || attempt.carried_from.is_some() {
            return Err(mismatch());
        }
        if attempt.motion_scoring.is_none()
            && !attempt
                .evaluations
                .iter()
                .any(|e| matches!(e.provenance.as_str(), "render" | "judge" | "judge_failure"))
        {
            if attempt.outcome.as_deref() == Some("judged") {
                return Err(mismatch());
            }
            attempt.motion_scoring = identity(&version.id, &version.manifest);
        }
    }
    check_saved(attempt, &version.manifest)
}

pub(super) fn check_saved(attempt: &Attempt, draft: &BenchmarkDraft) -> Result<()> {
    let physical = attempt.carried_from.as_ref().unwrap_or(&attempt.version_id);
    let key = identity(physical, draft);
    if attempt.motion_scoring != key
        || (key.is_some()
            && attempt.outcome.as_deref() == Some("judged")
            && !attempt.evaluations.iter().any(|e| e.provenance == "render"))
    {
        return Err(mismatch());
    }
    verify_recovery(physical, key.as_deref(), &attempt.evaluations)
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Reply {
    #[serde(deserialize_with = "shares")]
    scores: Map<String, Value>,
    notes: String,
}

// Reading through Value first would silently keep the last duplicate, even
// when two scores for the same criterion contradict one another.
fn shares<'de, D: Deserializer<'de>>(d: D) -> std::result::Result<Map<String, Value>, D::Error> {
    struct Scores;
    impl<'de> Visitor<'de> for Scores {
        type Value = Map<String, Value>;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("one score per criterion")
        }
        fn visit_map<A: MapAccess<'de>>(
            self,
            mut map: A,
        ) -> std::result::Result<Self::Value, A::Error> {
            let mut result = Map::new();
            while let Some((id, raw)) = map.next_entry::<String, f64>()? {
                if !(0.0..=10.0).contains(&raw) || result.insert(id, json!(raw / 10.)).is_some() {
                    return Err(de::Error::custom("Invalid or duplicate score"));
                }
            }
            Ok(result)
        }
    }
    d.deserialize_map(Scores)
}

fn assess(
    source: &Value,
    scores: &Map<String, Value>,
    criteria: &[RubricCriterion],
) -> Option<(f64, f64)> {
    let share = scores.get(criterion(source)?)?.as_f64()?;
    if scores.len() != criteria.len()
        || criteria.len() != source["rubricCriteria"].as_array()?.len()
        || criteria.iter().any(|c| {
            scores
                .get(&c.id)
                .and_then(Value::as_f64)
                .is_none_or(|s| !(0.0..=1.0).contains(&s))
        })
    {
        return None;
    }
    let score = if share <= FAILED {
        0.0
    } else {
        weighted_share(scores, criteria)
    };
    Some((share, score))
}

pub(super) fn sheet(
    draft: &BenchmarkDraft,
    reply: &str,
    criteria: &[RubricCriterion],
) -> Option<JudgeScoreSheet> {
    if !reply.trim_start().starts_with('{') {
        return None;
    }
    let Reply { scores, notes } = serde_json::from_str(reply).ok()?;
    let (share, score) = assess(&draft.environment, &scores, criteria)?;
    let notes: String = notes.trim().chars().take(500).collect();
    Some(JudgeScoreSheet {
        shares: scores,
        score: Some(score),
        reason: if share <= FAILED {
            format!("Required motion failed; score is zero. {notes}")
        } else {
            notes
        },
        critical: None,
    })
}

/// Read from the render protocol for historical scores and from the
/// immutable manifest for qualification. A damaged vote cannot veto a panel.
pub(in crate::services::benchmarks) fn vote(
    source: &Value,
    evaluation: &Evaluation,
) -> Option<f64> {
    let details = evaluation.details.as_ref()?;
    let (share, score) = assess(
        source,
        details["criteria"].as_object()?,
        &criteria_from(source),
    )?;
    (valid_vote(evaluation)
        && evaluation.verdict == "judged"
        && details["usageComplete"] == true
        && details["inFlight"] != true
        && evaluation.score == Some(score))
    .then_some(share)
}
