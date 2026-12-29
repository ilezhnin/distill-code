//! Optional immutable judge seats for repeatable rubric measurement.
use crate::services::benchmarks::{fixtures, types::*};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;

pub(in crate::services::benchmarks) const RECIPE: &str = "frozen-native-panel-v1";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Panel {
    recipe: String,
    judges: Vec<Configuration>,
}

fn invalid(message: impl Into<String>) -> BenchmarkError {
    BenchmarkError::new("invalid_judge_panel", message)
}

/// A frozen panel cannot silently lose a seat or substitute an account. A
/// candidate's own model keeps its seat, its score diluted by the others and
/// the evaluation marked `ownModel`, as on an ordinary panel; so does a model
/// of the case's authors, marked `authorModel`. Whether the seats can give a
/// balanced score is a separate question ([`unbalanced`]): this reads the
/// panel a published case declares, and a case published under the earlier
/// rule keeps the panel its evidence was judged by. Absence retains the
/// ordinary discovery behavior.
pub(in crate::services::benchmarks) fn frozen(
    draft: &BenchmarkDraft,
    candidates: &[&Configuration],
) -> Result<Option<Vec<Configuration>>> {
    let Some(value) = draft.environment.get("judgePanel") else {
        return Ok(None);
    };
    let panel: Panel = serde_json::from_value(value.clone())
        .map_err(|_| invalid("Judge panel requires a recipe and exact judge configurations"))?;
    if draft.evaluator.kind != "rubric"
        || panel.recipe != RECIPE
        || !(MIN_JUDGES..=MAX_JUDGES).contains(&panel.judges.len())
    {
        return Err(invalid(
            "A frozen rubric panel requires two or three judges",
        ));
    }
    validate_criteria(draft)?;
    let mut seats = BTreeSet::new();
    for judge in &panel.judges {
        for (value, limit) in [
            (judge.provider_id.as_str(), 128),
            (judge.model_id.as_str(), 256),
            (judge.account_id.as_deref().unwrap_or_default(), 256),
            (judge.inventory_revision.as_deref().unwrap_or_default(), 256),
        ] {
            if value.is_empty() || value.trim() != value || value.len() > limit {
                return Err(invalid(
                    "Frozen judge identities and runtime pins must be nonempty bounded values",
                ));
            }
        }
        let model = crate::services::benchmarks::model_catalog::model_identity(
            &judge.provider_id,
            &judge.model_id,
        )
        .ok_or_else(|| invalid("Judge model must resolve to a concrete identity"))?;
        if !seats.insert((judge.provider_id.clone(), model))
            || judge.execution_profile != "native_text"
            || !matches!(judge.billing_mode.as_str(), "subscription" | "api")
            || judge
                .inventory_revision
                .as_deref()
                .is_none_or(str::is_empty)
            || judge.effort.as_deref().is_some_and(|effort| {
                effort.is_empty() || effort.trim() != effort || effort.len() > 64
            })
            || judge.fast_mode.is_none()
            || super::profile_refusal(judge).is_some()
            || (!super::text_judged(draft) && !super::judge_provider_allowed(&judge.provider_id))
        {
            return Err(invalid("Judge seats need distinct models, supported input, explicit settings, account, billing and runtime pins"));
        }
    }
    // A candidate's own model keeps its seat, marked: see `frozen_seats`.
    if super::frozen_seats(candidates, panel.judges.clone()).len() != panel.judges.len() {
        return Err(invalid("A frozen judge or a candidate model is unresolved"));
    }
    Ok(Some(panel.judges))
}

pub(super) fn validate_criteria(draft: &BenchmarkDraft) -> Result<()> {
    let criteria = draft.environment["rubricCriteria"]
        .as_array()
        .ok_or_else(|| invalid("A frozen panel requires explicit rubric criteria"))?;
    let mut ids = BTreeSet::new();
    let mut total_weight = 0.0;
    if criteria.is_empty() || criteria.len() > 32 {
        return Err(invalid(
            "A frozen panel requires 1-32 weighted rubric criteria",
        ));
    }
    for criterion in criteria {
        let id = criterion["id"].as_str().unwrap_or_default();
        let weight = criterion["weight"].as_f64().unwrap_or(f64::NAN);
        if id.is_empty()
            || id.trim() != id
            || id.len() > 64
            || !ids.insert(id)
            || !weight.is_finite()
            || weight <= 0.0
            || criterion
                .get("label")
                .is_some_and(|label| label.as_str().is_none_or(|label| label.len() > 1024))
        {
            return Err(invalid(
                "Rubric criteria require distinct IDs and finite positive weights",
            ));
        }
        total_weight += weight;
    }
    if !total_weight.is_finite() {
        return Err(invalid("Rubric criterion weights overflow"));
    }
    Ok(())
}

/// Why the frozen panel a case declares cannot give a balanced score: fewer
/// than two of its seats are judges that are no model of the case's authors
/// (see `balanced`). Asked where such a panel is about to judge, and of a
/// draft before it is published; never of the ordinary panels, which keep
/// the balance as they are seated. `None` for a case with no frozen panel,
/// or one this module refuses for another reason.
pub(in crate::services::benchmarks) fn unbalanced(draft: &BenchmarkDraft) -> Option<String> {
    let panel = frozen(draft, &[]).ok().flatten()?;
    (!super::balanced(draft, &panel)).then(|| {
        "A frozen judge panel needs two judges that are no model of the test's authors; \
         an author's model may be the third"
            .into()
    })
}

fn identity(judge: &Configuration) -> Value {
    json!({"providerId":judge.provider_id,"accountId":judge.account_id,
        "modelId":judge.model_id,"effort":judge.effort,"fastMode":judge.fast_mode,
        "billingMode":judge.billing_mode,"executionProfile":judge.execution_profile,
        "inventoryRevision":judge.inventory_revision})
}

/// Unlike the display protocol hash, calibration authority binds accounts and
/// runtime pins as well as the exact scoring prompt and renderer.
pub(in crate::services::benchmarks) fn binding(
    panel: &[Configuration],
    prompt: &str,
    renderer: &str,
) -> String {
    fixtures::hash(
        json!({"recipe":RECIPE,"judges":panel.iter().map(identity).collect::<Vec<_>>(),
            "prompt":prompt,"renderer":renderer,"samplesPerJudge":1})
        .to_string()
        .as_bytes(),
    )
}

pub(in crate::services::benchmarks) fn offered(
    judge: &Configuration,
    row: &InventoryModel,
) -> bool {
    let current = &row.configuration;
    row.available
        && judge.provider_id == current.provider_id
        && judge.account_id == current.account_id
        && judge.model_id == current.model_id
        && judge.billing_mode == current.billing_mode
        && judge.execution_profile == current.execution_profile
        && judge.inventory_revision == current.inventory_revision
        && judge.effort.as_ref().map_or_else(
            || row.efforts.is_empty(),
            |effort| row.efforts.contains(effort),
        )
        && (judge.fast_mode != Some(true) || row.supports_fast_mode)
}

/// Research labels must use the same native protocol as the published task's
/// calibration. A human override or a different panel cannot inherit it.
pub(in crate::services::benchmarks) fn validate_evidence(
    draft: &BenchmarkDraft,
    attempt: &Attempt,
    as_of: i64,
) -> Result<()> {
    let physical = attempt.carried_from.as_ref().unwrap_or(&attempt.version_id);
    let key = super::motion::identity(physical, draft);
    if key != attempt.motion_scoring || (key.is_some() && attempt.carried_from.is_some()) {
        return Err(invalid(
            "Judge scoring identity differs from the published version",
        ));
    }
    let evaluations: Vec<_> = attempt
        .evaluations
        .iter()
        .filter(|e| e.created_at <= as_of)
        .collect();
    super::motion::verify(physical, key.as_deref(), &evaluations)?;
    let mut candidates = vec![&attempt.configuration];
    candidates.extend(attempt.observed.as_ref());
    let Some(seats) = frozen(draft, &candidates)? else {
        return Ok(());
    };
    let score = crate::services::benchmarks::analysis::score_as_of(attempt, Some(as_of))
        .ok_or_else(|| invalid("Frozen rubric evidence has no settled native score"))?;
    if evaluations.iter().any(|e| {
        e.evaluator_revision != draft.evaluator.revision
            || matches!(e.provenance.as_str(), "human" | "human_visual")
    }) {
        return Err(invalid(
            "A frozen rubric label cannot use a different evaluator or human override",
        ));
    }
    // Bind each visible vote to the published seat, just as on resume.
    for vote in evaluations.iter().filter(|e| e.provenance == "judge") {
        let mismatch = || invalid("Judge receipt differs from its frozen runtime");
        let judge = identity(vote.judge.as_ref().ok_or_else(mismatch)?);
        let seat = seats
            .iter()
            .find(|s| identity(s) == judge)
            .ok_or_else(mismatch)?;
        let receipt = vote.details.as_ref().ok_or_else(mismatch)?;
        if !super::selector_judging::receipt_runtime_matches(draft, seat, receipt) {
            return Err(mismatch());
        }
    }
    if matches!(
        attempt.outcome.as_deref(),
        Some("budget_reached" | "budget_timeout")
    ) && score == 0.0
    {
        return Ok(());
    }
    let markers: Vec<_> = evaluations
        .iter()
        .enumerate()
        .filter_map(|(i, e)| (e.provenance == "render").then_some(i))
        .collect();
    if markers.is_empty() {
        // A structural contract violation is a native zero without judge calls.
        return if score == 0.0
            && evaluations
                .iter()
                .any(|e| e.provenance == "objective" && e.verdict == "fail" && e.score == Some(0.0))
        {
            Ok(())
        } else {
            Err(invalid("Frozen rubric label lacks its native panel"))
        };
    }
    let expected = super::frozen_judge_binding(draft)?;
    let mut complete = false;
    for (position, start) in markers.iter().copied().enumerate() {
        let marker = evaluations[start];
        if marker
            .details
            .as_ref()
            .and_then(|d| d.pointer("/protocol/panelBinding"))
            .and_then(Value::as_str)
            != Some(expected.as_str())
        {
            return Err(invalid(
                "Rubric measurement differs from its frozen calibration protocol",
            ));
        }
        let end = markers
            .get(position + 1)
            .copied()
            .unwrap_or(evaluations.len());
        complete |= bound_evaluations(marker, &evaluations[start + 1..end]).is_some();
    }
    if !complete {
        return Err(invalid("Frozen rubric label lacks a complete native panel"));
    }
    Ok(())
}

/// One complete, attributable vote per seat. Duplicate, foreign or cross-batch
/// votes cannot complete a frozen panel. Legacy records use their own reader.
pub(in crate::services::benchmarks) fn bound_evaluations<'a>(
    marker: &Evaluation,
    answers: &[&'a Evaluation],
) -> Option<Vec<&'a Evaluation>> {
    let details = marker.details.as_ref()?;
    let protocol = &details["protocol"];
    let batch = details["judgeBatchId"].as_str()?;
    let panel: Vec<Configuration> = serde_json::from_value(protocol["panel"].clone()).ok()?;
    if batch.is_empty()
        || protocol["panelRecipe"] != RECIPE
        || protocol["samplesPerJudge"] != 1
        || !(MIN_JUDGES..=MAX_JUDGES).contains(&panel.len())
        || details["expectedJudges"].as_u64()? != panel.len() as u64
        || protocol["panelBinding"].as_str()?
            != binding(
                &panel,
                protocol["prompt"].as_str()?,
                protocol["renderer"].as_str()?,
            )
    {
        return None;
    }
    let mut seats = BTreeSet::new();
    let mut sessions = BTreeSet::new();
    let mut result = Vec::new();
    for answer in answers.iter().filter(|answer| answer.provenance == "judge") {
        let evidence = answer.details.as_ref()?;
        let answered = identity(answer.judge.as_ref()?);
        let seat = panel.iter().position(|judge| identity(judge) == answered)?;
        let session = evidence["sessionId"].as_str()?;
        if !super::valid_vote(answer)
            || !seats.insert(seat)
            || session.is_empty()
            || !sessions.insert(session)
            || evidence["judgeBatchId"].as_str() != Some(batch)
            || evidence["usageComplete"] != true
            || answer.evaluator_revision != marker.evaluator_revision
            || answer.verdict != "judged"
        {
            return None;
        }
        result.push(*answer);
    }
    (seats.len() == panel.len()).then_some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn judge(model: &str) -> Configuration {
        Configuration {
            id: model.into(),
            provider_id: "claude-acp".into(),
            account_id: Some("invented-account".into()),
            model_id: model.into(),
            effort: Some("high".into()),
            fast_mode: Some(false),
            billing_mode: "subscription".into(),
            execution_profile: "native_text".into(),
            inventory_revision: Some("invented-runtime".into()),
            model_name: None,
        }
    }

    fn draft() -> BenchmarkDraft {
        let mut draft = crate::services::benchmarks::seeds::definitions().remove(0);
        draft.evaluator.kind = "rubric".into();
        draft.environment = json!({"authoredBy": [], "judgeInput":"text",
            "rubricCriteria":[{"id":"meaning","weight":1}], "judgePanel": {
            "recipe":RECIPE, "judges":[judge("sonnet"), judge("haiku")]
        }});
        draft
    }

    #[test]
    fn frozen_seats_keep_a_candidates_own_model_and_refuse_unbalanced_panels_unresolved_candidates_duplicates_and_missing_pins(
    ) {
        let base = draft();
        assert_eq!(frozen(&base, &[]).unwrap().unwrap().len(), 2);
        // A candidate's own model keeps its frozen seat, through its alias
        // too: the panel never changes, the evaluation is marked instead.
        assert_eq!(
            frozen(&base, &[&judge("sonnet")]).unwrap().unwrap().len(),
            2
        );
        let concrete =
            crate::services::benchmarks::model_catalog::concrete_model("claude-acp", "haiku")
                .unwrap();
        assert_eq!(
            frozen(&base, &[&judge(&concrete)]).unwrap().unwrap().len(),
            2
        );
        // A candidate alias with an unknown target admits no judge.
        let mut moving = judge("current");
        moving.provider_id = "other-provider".into();
        assert!(frozen(&base, &[&moving]).is_err());
        // An author's model keeps its frozen seat: the panel is read as
        // published. Beside one other judge it is unbalanced, which its
        // judging and a new publication refuse; beside two it is not.
        assert_eq!(unbalanced(&base), None);
        let mut authored = base.clone();
        authored.environment["authoredBy"] = json!([judge("sonnet")]);
        assert_eq!(frozen(&authored, &[]).unwrap().unwrap().len(), 2);
        assert!(unbalanced(&authored).is_some());
        authored.environment["judgePanel"]["judges"] =
            json!([judge("sonnet"), judge("haiku"), judge("opus[1m]")]);
        assert_eq!(frozen(&authored, &[]).unwrap().unwrap().len(), 3);
        assert_eq!(unbalanced(&authored), None);
        let mut duplicate = base.clone();
        duplicate.environment["judgePanel"]["judges"][0] = json!(judge(&concrete));
        assert!(frozen(&duplicate, &[]).is_err());
        for field in ["accountId", "inventoryRevision", "fastMode"] {
            let mut unpinned = base.clone();
            unpinned.environment["judgePanel"]["judges"][0][field] = Value::Null;
            assert!(frozen(&unpinned, &[]).is_err(), "{field}");
        }
        let mut malformed = base.clone();
        malformed.environment["judgePanel"]["judegs"] = json!([]);
        assert!(frozen(&malformed, &[]).is_err());
        malformed.environment["judgePanel"] = Value::Null;
        assert!(frozen(&malformed, &[]).is_err());
        for criteria in [
            json!([]),
            json!([{"id":"a","weight":0}]),
            json!([{"id":"a","weight":1},{"id":"a","weight":2}]),
        ] {
            let mut invalid_criteria = base.clone();
            invalid_criteria.environment["rubricCriteria"] = criteria;
            assert!(frozen(&invalid_criteria, &[]).is_err());
        }
        let mut legacy = base;
        legacy
            .environment
            .as_object_mut()
            .unwrap()
            .remove("judgePanel");
        assert!(frozen(&legacy, &[]).unwrap().is_none());
    }

    #[test]
    fn runtime_binding_ignores_display_but_never_account_or_execution_settings() {
        let original = judge("sonnet");
        let key = binding(
            std::slice::from_ref(&original),
            "prompt",
            "text-evidence-v1",
        );
        let mut renamed = original.clone();
        renamed.id = "other-row-name".into();
        renamed.model_name = Some("Other display name".into());
        assert_eq!(key, binding(&[renamed], "prompt", "text-evidence-v1"));
        for field in [
            "accountId",
            "inventoryRevision",
            "modelId",
            "effort",
            "billingMode",
            "executionProfile",
        ] {
            let mut changed = json!(original);
            changed[field] = json!("different");
            let changed = serde_json::from_value(changed).unwrap();
            assert_ne!(
                key,
                binding(&[changed], "prompt", "text-evidence-v1"),
                "{field}"
            );
        }
        assert_ne!(
            key,
            binding(
                std::slice::from_ref(&original),
                "changed prompt",
                "text-evidence-v1"
            )
        );
        assert_ne!(key, binding(&[original], "prompt", "other renderer"));
    }

    #[test]
    fn frozen_text_and_visual_panels_observe_provider_input_capabilities() {
        let mut task = draft();
        let mut text_only = judge("invented-text-model");
        text_only.provider_id = "codex-acp".into();
        text_only.effort = Some("low".into());
        task.environment["judgePanel"]["judges"][0] = json!(text_only);
        assert!(frozen(&task, &[]).is_ok());
        task.environment["judgeInput"] = json!("visual");
        assert!(frozen(&task, &[]).is_err());
        task.environment["judgeInput"] = json!("text");
        task.environment["judgePanel"]["judges"][0]["providerId"] = json!("unknown-provider");
        assert!(frozen(&task, &[]).is_err());
    }

    #[test]
    fn live_inventory_must_still_offer_the_exact_pinned_runtime_and_capabilities() {
        let selected = judge("sonnet");
        let row = InventoryModel {
            configuration: selected.clone(),
            name: "Invented".into(),
            efforts: vec!["high".into()],
            supports_fast_mode: false,
            available: true,
            reason: None,
        };
        assert!(offered(&selected, &row));
        let mut changed = row.clone();
        changed.configuration.inventory_revision = Some("updated-runtime".into());
        assert!(!offered(&selected, &changed));
        changed = row.clone();
        changed.configuration.billing_mode = "api".into();
        assert!(!offered(&selected, &changed));
        changed = row.clone();
        changed.efforts.clear();
        assert!(!offered(&selected, &changed));
        let mut no_effort = selected.clone();
        no_effort.effort = None;
        assert!(!offered(&no_effort, &row));
        assert!(offered(&no_effort, &changed));
        changed = row.clone();
        changed.available = false;
        assert!(!offered(&selected, &changed));
        let mut fast = selected;
        fast.fast_mode = Some(true);
        assert!(!offered(&fast, &row));
    }

    #[test]
    fn frozen_runtime_accepts_the_dispatched_listing_and_requires_a_text_revision() {
        use super::super::{selector_judging::receipt_runtime_matches, text_inventory_revision};

        let mut draft = draft();
        let mut seat = judge("sonnet");
        let listing = json!({"models":[{"modelId":"sonnet","name":"At dispatch"}]});
        seat.inventory_revision = Some(text_inventory_revision("runtime", &listing, "sonnet"));
        let mut receipt = json!({"runtimeRevision":"runtime","runtimeModelName":"At dispatch"});
        assert!(receipt_runtime_matches(&draft, &seat, &receipt));
        receipt["runtimeModelName"] = json!("Other listing");
        assert!(!receipt_runtime_matches(&draft, &seat, &receipt));
        assert!(!receipt_runtime_matches(&draft, &seat, &json!({})));
        draft.environment["judgeInput"] = json!("visual");
        assert!(receipt_runtime_matches(&draft, &seat, &json!({})));
        assert!(!receipt_runtime_matches(
            &draft,
            &seat,
            &json!({"runtimeRevision":null})
        ));
    }

    fn evidence() -> (Evaluation, Vec<Evaluation>) {
        let panel = vec![judge("sonnet"), judge("haiku")];
        let marker = Evaluation {
            id: "marker".into(),
            evaluator_revision: "invented-v1".into(),
            verdict: "rendered".into(),
            score: None,
            reason: String::new(),
            created_at: 1,
            provenance: "render".into(),
            artifacts: vec![],
            judge: None,
            usage: None,
            details: Some(
                json!({"judgeBatchId":"batch", "expectedJudges":2, "protocol": {
                    "panel":panel, "prompt":"prompt", "renderer":"text-evidence-v1",
                    "samplesPerJudge":1,
                    "panelRecipe":RECIPE, "panelBinding":binding(&panel,"prompt","text-evidence-v1")
                }}),
            ),
        };
        let answers = panel.into_iter().enumerate().map(|(i, judge)| Evaluation {
            id:format!("vote-{i}"), evaluator_revision:"invented-v1".into(),
            verdict:"judged".into(), score:Some(0.8), reason:String::new(), created_at:2,
            provenance:"judge".into(), artifacts:vec![], judge:Some(judge), usage:None,
            details:Some(json!({"judgeBatchId":"batch", "sessionId":format!("session-{i}"), "usageComplete":true, "runtimeRevision":"invented-runtime"})),
        }).collect();
        (marker, answers)
    }

    #[test]
    fn only_complete_distinct_bound_votes_score_the_frozen_panel() {
        let (marker, answers) = evidence();
        let score = |marker: &Evaluation, answers: &[Evaluation]| {
            crate::services::benchmarks::analysis::score_of(
                ("version", None),
                Some("judged"),
                Some(2),
                &[vec![marker.clone()], answers.to_vec()].concat(),
                None,
            )
        };
        assert_eq!(score(&marker, &answers), Some(0.8));
        assert_eq!(score(&marker, &answers[..1]), None);
        assert_eq!(
            score(&marker, &[answers[0].clone(), answers[0].clone()]),
            None
        );
        for field in ["sessionId", "judgeBatchId", "usageComplete"] {
            let mut bad = answers.clone();
            bad[1].details.as_mut().unwrap()[field] = match field {
                "sessionId" => json!("session-0"),
                "judgeBatchId" => json!("other-batch"),
                _ => json!(false),
            };
            assert_eq!(score(&marker, &bad), None, "{field}");
        }
        let mut foreign = answers.clone();
        foreign[1].judge.as_mut().unwrap().account_id = Some("other-account".into());
        assert_eq!(score(&marker, &foreign), None);
        let mut changed = marker.clone();
        changed.details.as_mut().unwrap()["protocol"]["prompt"] = json!("changed after voting");
        assert_eq!(score(&changed, &answers), None);
        let mut revised = answers;
        revised[1].evaluator_revision = "other-revision".into();
        assert_eq!(score(&marker, &revised), None);
    }

    #[test]
    fn research_labels_require_the_calibrated_protocol_and_no_human_override() {
        let mut draft = draft();
        draft.evaluator.revision = "invented-v1".into();
        let panel = frozen(&draft, &[]).unwrap().unwrap();
        let (mut marker, answers) = evidence();
        marker.details.as_mut().unwrap()["protocol"] =
            crate::services::benchmarks::runner::judge_protocol(&draft, &panel);
        let mut attempt = crate::services::benchmarks::pending_attempt(
            "run",
            "version",
            &judge("invented-worker"),
            0,
        );
        attempt.outcome = Some("judged".into());
        attempt.finished_at = Some(2);
        attempt.evaluations = [vec![marker], answers].concat();
        validate_evidence(&draft, &attempt, 2).unwrap();
        let mut changed = draft.clone();
        changed.evaluator.rubric.push_str(" Changed instruction.");
        assert!(validate_evidence(&changed, &attempt, 2).is_err());
        let mut human = attempt.evaluations[1].clone();
        human.provenance = "human".into();
        human.created_at = 3;
        attempt.evaluations.push(human);
        validate_evidence(&draft, &attempt, 2).unwrap();
        assert!(validate_evidence(&draft, &attempt, 3).is_err());
        attempt.evaluations.clear();
        attempt.outcome = Some("budget_timeout".into());
        validate_evidence(&draft, &attempt, 2).unwrap();
    }
}
