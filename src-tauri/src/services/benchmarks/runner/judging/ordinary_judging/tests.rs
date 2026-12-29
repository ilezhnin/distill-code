use super::*;
use crate::services::benchmarks::runner::*;

fn judge(model: &str) -> Configuration {
    Configuration {
        id: format!("invented:{model}"),
        provider_id: "claude-acp".into(),
        account_id: Some("invented-account".into()),
        model_id: model.into(),
        effort: Some("high".into()),
        fast_mode: Some(false),
        billing_mode: "subscription".into(),
        execution_profile: "native_text".into(),
        inventory_revision: Some("old-runtime".into()),
        model_name: None,
    }
}

fn fixture() -> (BenchmarkDraft, Attempt, OpenBatch) {
    let mut draft = crate::services::benchmarks::seeds::definitions()
        .into_iter()
        .find(|d| d.evaluator.kind == "rubric")
        .unwrap();
    let panel = vec![judge("opus[1m]"), judge("sonnet")];
    draft.environment["judgePanel"] = json!({"recipe":"frozen-native-panel-v1","judges":panel});
    draft.environment["rubricCriteria"] = json!([{"id":"quality","weight":1.0}]);
    assert!(crate::services::benchmarks::judge_panel::frozen(&draft, &[]).is_ok());
    let mut attempt =
        crate::services::benchmarks::pending_attempt("run", "version", &judge("haiku"), 0);
    attempt.phase = "awaiting_judges".into();
    attempt.outcome = Some("pending_review".into());
    attempt.output = Some("Invented sealed candidate artifact".into());
    attempt.evidence_hash = Some("invented-seal".into());
    let marker: Evaluation = serde_json::from_value(json!({
        "id":"marker","evaluatorRevision":draft.evaluator.revision,"verdict":"rendered",
        "reason":"Saved artifact","createdAt":1,"provenance":"render",
        "artifacts":[{"kind":"text","path":"invented.txt","hash":"sealed","label":"Artifact"}],
        "details":{"judgeBatchId":"old-batch","expectedJudges":2,"protocol":{
            "panel":panel,"prompt":"invented rubric","renderer":"text",
            "panelRecipe":"frozen-native-panel-v1","panelBinding":"old-binding"}}
    }))
    .unwrap();
    let vote: Evaluation = serde_json::from_value(json!({
        "id":"paid-vote","evaluatorRevision":draft.evaluator.revision,"verdict":"judged",
        "score":0.8,"reason":"Invented score","createdAt":2,"provenance":"judge","artifacts":[],
        "judge":panel[0],"usage":{"schema":"native","input":7,"output":3,"cost":0.01},
        "details":{"judgeBatchId":"old-batch","sessionId":"paid-session","requestKey":"paid-request",
            "usageComplete":true,"inFlight":false,"durationMs":50}
    })).unwrap();
    attempt.evaluations = vec![marker, vote];
    let open = compatible_open_batch(&attempt.evaluations, "invented rubric", "text").unwrap();
    (draft, attempt, open)
}

#[test]
fn timeline_binds_both_panel_paths_and_resumes_only_the_same_sheet() {
    let (mut draft, mut attempt, open) = fixture();
    draft.environment["judgeInput"] = json!("visual");
    draft.environment["judgeViewport"] = json!({"width":1600,"height":1000});
    let original = frozen_judge_binding(&draft).unwrap();
    let times = json!([0, 750, 1500, 2250, 3000, 3750, 4500, 5250, 6000]);
    draft.environment["judgeTimeline"] = json!({"timesMs":times,"topHeight":600});
    assert!(validate_judge_input(&draft).is_empty());
    let frozen = judge_protocol(&draft, &open.panel);
    let ordinary = protocol(&draft, &open.panel);
    assert_ne!(original, frozen["panelBinding"]);
    assert_eq!(
        frozen_judge_binding(&draft).unwrap(),
        frozen["panelBinding"]
    );
    assert_eq!(ordinary["renderer"], frozen["renderer"]);
    assert_eq!(ordinary["prompt"], frozen["prompt"]);
    let renderer = frozen["renderer"].as_str().unwrap();
    let prompt = frozen["prompt"].as_str().unwrap();
    assert!(renderer.contains(&format!("timeline-v1:top600:{times}")));
    assert!(prompt.contains(&times.to_string()));
    assert!(judge_document(&draft, "<svg></svg>").is_some());
    let marker = &mut attempt.evaluations[0];
    marker.details.as_mut().unwrap()["protocol"] = ordinary;
    marker.artifacts[0].kind = "screenshot".into();
    assert_eq!(
        recoverable(&attempt, &draft, prompt)
            .unwrap()
            .rendering_hash,
        open.rendering_hash
    );
    assert!(compatible_open_batch(&attempt.evaluations, prompt, renderer).is_some());
    for change in [
        json!({"topHeight":600,"timesMs":[400,1400,2400,3400,4400]}),
        json!({"topHeight":700,"timesMs":times}),
    ] {
        draft.environment["judgeTimeline"] = change;
        let next = judge_protocol(&draft, &open.panel);
        assert_ne!(next["panelBinding"], frozen["panelBinding"]);
        assert_ne!(next["renderer"], frozen["renderer"]);
        assert!(recoverable(&attempt, &draft, next["prompt"].as_str().unwrap()).is_none());
        assert!(compatible_open_batch(
            &attempt.evaluations,
            prompt,
            next["renderer"].as_str().unwrap()
        )
        .is_none());
    }
}

#[test]
fn motion_veto_needs_a_complete_panel_and_survives_reseating() {
    let (mut draft, mut attempt, open) = fixture();
    draft.environment["judgeInput"] = json!("visual");
    draft.environment["judgeTimeline"] =
        json!({"timesMs":[400,1400,2400,3400,4400],"topHeight":500});
    draft.environment["rubricCriteria"] = json!([{"id":"pace","weight":1},{"id":"ink","weight":9}]);
    let original = judge_protocol(&draft, &open.panel);
    draft.environment["requiredMotion"] =
        json!({"policy":"required-motion-v1","criterionId":"pace"});
    let frozen = judge_protocol(&draft, &open.panel);
    let ordinary = protocol(&draft, &open.panel);
    assert_ne!(original["panelBinding"], frozen["panelBinding"]);
    assert_eq!(ordinary["prompt"], frozen["prompt"]);
    assert_ne!(original["prompt"], ordinary["prompt"]);
    let mut changed = draft.clone();
    changed.environment["requiredMotion"]["criterionId"] = json!("ink");
    assert_ne!(
        frozen_judge_binding(&changed).unwrap(),
        frozen["panelBinding"]
    );

    let score = crate::services::benchmarks::analysis::score;
    attempt.motion_scoring = motion::identity(&attempt.version_id, &draft);
    let hash = judge_protocol_hash(
        &open.panel,
        ordinary["prompt"].as_str().unwrap(),
        ordinary["renderer"].as_str().unwrap(),
        Some(pool::PANEL_RECIPE),
    );
    attempt.evaluations[0].details.as_mut().unwrap()["protocolHash"] = json!(hash);
    attempt.evaluations[0].details.as_mut().unwrap()["protocol"] = ordinary;
    let vote = &mut attempt.evaluations[1];
    vote.score = Some(0.);
    vote.details.as_mut().unwrap()["criteria"] = json!({"pace":0.2,"ink":1.0});
    assert_eq!(score(&attempt), None);
    assert!(recoverable(&attempt, &draft, original["prompt"].as_str().unwrap()).is_none());
    let saved = serde_json::to_string(&attempt).unwrap();
    let mut attempt: Attempt = serde_json::from_str(&saved).unwrap();
    let batch = recoverable(&attempt, &draft, frozen["prompt"].as_str().unwrap()).unwrap();
    let next = reseat(
        &mut attempt,
        &draft,
        &batch,
        vec![judge("opus[1m]"), judge("haiku")],
        &[],
    )
    .unwrap();
    assert_eq!(score(&attempt), None);
    let mut second = attempt.evaluations[1].clone();
    second.id = "second-vote".into();
    second.created_at = now();
    second.judge = Some(next.panel[1].clone());
    second.score = Some(1.);
    second.details = Some(json!({"judgeBatchId":next.id,"usageComplete":true,
        "sessionId":"second","criteria":{"pace":1.0,"ink":1.0}}));
    attempt.evaluations.push(second);
    assert_eq!(score(&attempt), Some(0.));
    for damaged in [
        json!({"pace":0.2}),
        json!({"pace":-1,"ink":1}),
        json!({"pace":0.9,"ink":1}),
    ] {
        let mut bad = attempt.clone();
        bad.evaluations[3].details.as_mut().unwrap()["criteria"] = damaged;
        assert_eq!(score(&bad), None);
    }
}

fn motion_candidate(frozen: bool, failed: usize) -> (BenchmarkVersion, Attempt) {
    let (mut draft, mut attempt, open) = fixture();
    draft.environment["judgeInput"] = json!("visual");
    draft.environment["judgeTimeline"] =
        json!({"timesMs":[400,1400,2400,3400,4400],"topHeight":500});
    draft.environment["rubricCriteria"] = json!([{"id":"pace","weight":1},{"id":"ink","weight":9}]);
    draft.environment["requiredMotion"] = json!({"policy":motion::POLICY,"criterionId":"pace"});
    let p = if frozen {
        judge_protocol(&draft, &open.panel)
    } else {
        protocol(&draft, &open.panel)
    };
    let base = judge_protocol_hash(
        &open.panel,
        p["prompt"].as_str().unwrap(),
        p["renderer"].as_str().unwrap(),
        (!frozen).then_some(pool::PANEL_RECIPE),
    );
    attempt.motion_scoring = motion::identity(&attempt.version_id, &draft);
    let hash = motion::protocol_hash(base.clone(), attempt.motion_scoring.as_deref());
    assert_ne!(hash, base);
    let d = attempt.evaluations[0].details.as_mut().unwrap();
    d["protocol"] = p;
    d["protocolHash"] = json!(hash);
    attempt.phase = "terminal".into();
    attempt.outcome = Some("judged".into());
    attempt.started_at = Some(0);
    attempt.finished_at = Some(1);
    attempt.evaluations.push(attempt.evaluations[1].clone());
    for (seat, vote) in attempt.evaluations[1..].iter_mut().enumerate() {
        vote.id = format!("vote-{seat}");
        vote.created_at = seat as i64 + 2;
        vote.judge = Some(open.panel[seat].clone());
        let share = if failed == seat { 0.0 } else { 1.0 };
        vote.score = Some(share);
        let details = vote.details.as_mut().unwrap();
        details["criteria"] = json!({"pace":share,"ink":1.0});
        details["sessionId"] = json!(format!("session-{seat}"));
        details["requestKey"] = json!(format!("request-{seat}"));
    }
    (
        BenchmarkVersion {
            id: attempt.version_id.clone(),
            manifest: draft,
            definition_id: "task".into(),
            content_hash: "fixture".into(),
            published_at: 0,
            carries_from: None,
        },
        attempt,
    )
}

#[test]
fn saved_motion_contract_precedes_scoring_eligibility_and_reuse() {
    use crate::services::benchmarks::{
        analysis::score_as_of, judge_panel::validate_evidence, learned::report::first_score,
    };
    for frozen in [false, true] {
        for failed in [0, 1] {
            let (v, a) = motion_candidate(frozen, failed);
            let draft = &v.manifest;
            let prompt = a.evaluations[0].details.as_ref().unwrap()["protocol"]["prompt"]
                .as_str()
                .unwrap();
            assert_eq!(score_as_of(&a, Some(2)), None);
            assert_eq!(score_as_of(&a, Some(3)), Some(0.));
            assert_eq!(
                first_score(&a, &draft.evaluator.revision, 0)
                    .unwrap()
                    .quality,
                0.
            );
            assert_eq!(validate_evidence(draft, &a, 3).is_ok(), frozen);
            let mut partial = a.clone();
            partial.evaluations.pop();
            let renderer = judge_renderer(draft);
            let resume = |saved: &Attempt| {
                recoverable_open_batch(
                    &saved.evaluations,
                    (&saved.version_id, saved.motion_scoring.as_deref()),
                    prompt,
                    &renderer,
                    &[],
                )
            };
            assert_eq!(resume(&partial).unwrap().asked.len(), 1);
            let open = recoverable(&partial, draft, prompt).unwrap();
            assert_eq!(open.asked.len(), 1);
            assert_eq!(
                seat_samples(&open.panel, 1, &open.asked),
                vec![(1, open.panel[1].clone())]
            );
            for damage in [
                "absent",
                "null",
                "criterion",
                "weights",
                "criteria",
                "both",
                "hash",
                "version",
                "revision",
                "key",
                "artifact",
                "shares",
                "session",
                "orphan",
                "details",
            ] {
                let mut bad = a.clone();
                let marker = &mut bad.evaluations[0];
                let m = marker.details.as_mut().unwrap();
                let p = &mut m["protocol"];
                match damage {
                    "absent" => {
                        p.as_object_mut().unwrap().remove("requiredMotion");
                    }
                    "null" => p["requiredMotion"] = Value::Null,
                    "criterion" => p["requiredMotion"]["criterionId"] = json!("ink"),
                    "weights" => p["rubricCriteria"][0]["weight"] = json!(4),
                    "criteria" => {
                        p.as_object_mut().unwrap().remove("rubricCriteria");
                    }
                    "both" => {
                        p.as_object_mut().unwrap().remove("rubricCriteria");
                        p.as_object_mut().unwrap().remove("requiredMotion");
                    }
                    "hash" => {
                        m.as_object_mut().unwrap().remove("protocolHash");
                    }
                    "version" => bad.version_id = "other".into(),
                    "revision" => marker.evaluator_revision = "other".into(),
                    "key" => bad.motion_scoring = None,
                    "artifact" => marker.artifacts.clear(),
                    "shares" => {
                        bad.evaluations[1].details.as_mut().unwrap()["criteria"] = Value::Null
                    }
                    "session" => {
                        bad.evaluations[1].details.as_mut().unwrap()["sessionId"] = Value::Null
                    }
                    "orphan" => {
                        bad.evaluations.remove(0);
                    }
                    "details" => marker.details = None,
                    _ => unreachable!(),
                }
                let mut saved: Attempt =
                    serde_json::from_slice(&serde_json::to_vec(&bad).unwrap()).unwrap();
                assert_eq!(score_as_of(&saved, Some(3)), None, "{damage}");
                assert!(validate_evidence(draft, &saved, 3).is_err(), "{damage}");
                assert!(
                    first_score(&saved, &draft.evaluator.revision, 0).is_err(),
                    "{damage}"
                );
                saved.evaluations.pop();
                assert!(recoverable(&saved, draft, prompt).is_none(), "{damage}");
                assert!(resume(&saved).is_none(), "{damage}");
                assert!(
                    reseat(&mut saved, draft, &open, open.panel.clone(), &[]).is_err(),
                    "{damage}"
                );
                assert_eq!(
                    motion::prepare(&mut saved, &v).unwrap_err().code,
                    "evidence_mismatch",
                    "{damage}"
                );
            }
            let mut carried = a.clone();
            carried.carried_from = Some(std::mem::replace(&mut carried.version_id, "later".into()));
            assert_eq!(score_as_of(&carried, None), Some(0.));
            assert!(validate_evidence(draft, &carried, 3).is_err());
            let mut future = a.clone();
            let mut marker = a.evaluations[0].clone();
            marker.created_at = 4;
            marker.details = None;
            future.evaluations.push(marker);
            assert_eq!(score_as_of(&future, Some(3)), Some(0.));
            assert_eq!(score_as_of(&future, Some(4)), None);
            assert_eq!(validate_evidence(draft, &future, 3).is_ok(), frozen);
            assert_eq!(
                first_score(&future, &draft.evaluator.revision, 0)
                    .unwrap()
                    .scored_at,
                3
            );
        }
    }
}

fn refuses_motion_receipts(v: &BenchmarkVersion, a: &Attempt) {
    let d = &v.manifest;
    let prompt = judge_prompt(d, &rubric_criteria(d));
    assert_eq!(analysis::score(a), None);
    assert!(frozen::validate_evidence(d, a, i64::MAX).is_err());
    assert!(motion::prepare(&mut a.clone(), v).is_err());
    assert!(recoverable(a, d, &prompt).is_none());
    assert!(recoverable_open_batch(
        &a.evaluations,
        (&a.version_id, a.motion_scoring.as_deref()),
        &prompt,
        &judge_renderer(d),
        &[]
    )
    .is_none());
}

#[test]
fn every_reseating_keeps_all_paid_votes_and_their_original_evidence() {
    for frozen in [false, true] {
        for seat in [0, 1] {
            let (v, mut a) = motion_candidate(frozen, seat);
            let d = &v.manifest;
            let prompt = judge_prompt(d, &rubric_criteria(d));
            let mut last = a.evaluations.remove(2 - seat);
            let open = recoverable(&a, d, &prompt).unwrap();
            let paid = open.panel[seat].clone();
            let panel = vec![paid.clone(), judge("haiku")];
            let next = reseat(&mut a, d, &open, panel, &[]).unwrap();
            assert_eq!(next.asked, vec![paid.clone()]);
            let final_batch = reseat(
                &mut a,
                d,
                &next,
                vec![paid.clone(), judge("sonnet-new")],
                &[],
            )
            .unwrap();
            let resumed = recoverable(&a, d, &prompt).unwrap();
            assert_eq!(resumed.id, final_batch.id);
            assert_eq!(resumed.asked, vec![paid]);
            assert_eq!(analysis::score(&a), None);
            last.created_at = now();
            last.judge = Some(final_batch.panel[1].clone());
            last.details.as_mut().unwrap()["judgeBatchId"] = json!(final_batch.id);
            let mut complete = a.clone();
            complete.evaluations.push(last.clone());
            assert_eq!(analysis::score(&complete), Some(0.));
            assert!(recoverable(&complete, d, &prompt).is_none());
            for damage in [
                "changed",
                "source",
                "missing",
                "duplicate",
                "duplicate_batch",
                "wrong_batch",
                "wrong_judge",
                "duplicate_model",
                "artifact",
                "renderer",
                "recipe",
                "skip_link",
                "usage",
                "session",
                "no_copy",
                "no_recovery",
                "future",
                "origin_failure",
            ] {
                let mut bad = a.clone();
                let e = &mut bad.evaluations;
                match damage {
                    "changed" | "source" => {
                        let vote = &mut e[if damage == "source" { 1 } else { 3 }];
                        vote.score = Some(1.);
                        vote.details.as_mut().unwrap()["criteria"]["pace"] = json!(1.);
                    }
                    "missing" => {
                        e[3].details.as_mut().unwrap()["reusedEvaluationId"] = json!("missing")
                    }
                    "duplicate" => {
                        let mut dupe = e[1].clone();
                        dupe.provenance = "human_visual".into();
                        dupe.judge = None;
                        dupe.details = None;
                        e.insert(1, dupe);
                    }
                    "duplicate_batch" => {
                        let mut dupe = e[0].clone();
                        dupe.id = "another".into();
                        e.insert(0, dupe);
                    }
                    "wrong_batch" => {
                        e[3].details.as_mut().unwrap()["reusedJudgeBatchId"] = json!("other")
                    }
                    "wrong_judge" => e[3].judge = Some(next.panel[1].clone()),
                    "duplicate_model" => {
                        let mut duplicate = next.panel[0].clone();
                        duplicate.account_id = Some("another-account".into());
                        e[2].details.as_mut().unwrap()["protocol"]["panel"][1] = json!(duplicate);
                    }
                    "artifact" => e[0].artifacts[0].hash = "other".into(),
                    "renderer" => {
                        e[2].details.as_mut().unwrap()["protocol"]["installedRendererRevision"] =
                            json!("other")
                    }
                    "recipe" => {
                        e[2].details.as_mut().unwrap()["judgeRecovery"]["recipe"] = json!("other")
                    }
                    "skip_link" => {
                        e[5].details.as_mut().unwrap()["reusedEvaluationId"] = json!(e[1].id)
                    }
                    "usage" => e[3].usage = e[1].usage.clone(),
                    "session" => e[3].details.as_mut().unwrap()["sessionId"] = json!("another"),
                    "no_copy" => {
                        e.pop();
                    }
                    "no_recovery" => {
                        e[2].details
                            .as_mut()
                            .unwrap()
                            .as_object_mut()
                            .unwrap()
                            .remove("judgeRecovery");
                    }
                    "future" => e[1].created_at = now() + 1000,
                    "origin_failure" => {
                        e[1] = judge_abstention(&v, &open.panel[seat], &open.id, "Stopped".into());
                    }
                    _ => unreachable!(),
                }
                refuses_motion_receipts(&v, &bad);
                assert!(reseat(&mut bad, d, &final_batch, final_batch.panel.clone(), &[]).is_err());
                bad.evaluations.push(last.clone());
                refuses_motion_receipts(&v, &bad);
            }
        }
    }
}

#[tokio::test]
async fn only_an_unanswered_seat_can_retry_and_only_native_rejections_score_without_a_panel() {
    for frozen in [false, true] {
        for seat in [0, 1] {
            let (v, a) = motion_candidate(frozen, seat);
            let d = &v.manifest;
            let prompt = judge_prompt(d, &rubric_criteria(d));
            let mut bad = a.clone();
            let i = seat + 1;
            bad.evaluations[i].provenance = "judge_failure".into();
            refuses_motion_receipts(&v, &bad);
            bad.evaluations[i].verdict = "abstained".into();
            refuses_motion_receipts(&v, &bad);
            bad.evaluations[i].score = None;
            refuses_motion_receipts(&v, &bad);
            let judge = a.evaluations[i].judge.as_ref().unwrap();
            let mut failure = judge_abstention(&v, judge, "old-batch", "Stopped".into());
            failure.created_at = 3;
            bad.evaluations[i] = failure.clone();
            for paid in [false, true] {
                if paid {
                    bad.evaluations[i].details = Some(
                        json!({"judgeBatchId":"old-batch","sessionId":"stopped","requestKey":"request","inFlight":false,"usageComplete":true,"criteria":null}),
                    );
                }
                motion::prepare(&mut bad, &v).unwrap();
                let open = recoverable(&bad, d, &prompt).unwrap();
                assert_eq!(
                    seat_samples(&open.panel, 1, &open.asked),
                    vec![(seat, judge.clone())]
                );
                assert_eq!(judge_call_index(&bad, &open.id, seat, judge), seat + 2);
                assert_eq!(analysis::score(&bad), None);
            }
            bad.evaluations[i].judge.as_mut().unwrap().account_id = Some("other".into());
            refuses_motion_receipts(&v, &bad);
            bad.evaluations = vec![a.evaluations[2 - seat].clone()];
            bad.evaluations[0].provenance = "objective".into();
            refuses_motion_receipts(&v, &bad);
            bad.evaluations[0].score = Some(0.);
            bad.evaluations[0].verdict = "fail".into();
            refuses_motion_receipts(&v, &bad);
            bad.evaluations = vec![evaluate(d, "No drawing").await.unwrap()];
            bad.outcome = Some("fail".into());
            assert_eq!(analysis::score(&bad), Some(0.));
            frozen::validate_evidence(d, &bad, i64::MAX).unwrap();
        }
    }
}

#[test]
fn native_requests_bind_each_paid_seat_and_retry_before_recovery() {
    for frozen in [false, true] {
        for first in [0, 1] {
            let (v, mut a) = motion_candidate(frozen, first);
            let d = &v.manifest;
            let prompt = judge_prompt(d, &rubric_criteria(d));
            for (seat, vote) in a.evaluations[1..].iter_mut().enumerate() {
                vote.details.as_mut().unwrap()["requestKey"] =
                    json!(format!("benchmark:{}:judge:old-batch:{seat}", a.id));
            }
            if first == 1 {
                a.evaluations.swap(1, 2);
            }
            a.evaluations[1].created_at = 2;
            a.evaluations[2].created_at = 3;
            assert_eq!(analysis::score(&a), Some(0.));
            assert_eq!(frozen::validate_evidence(d, &a, 3).is_ok(), frozen);
            let mut denied = a.clone();
            denied.evaluations[1].details.as_mut().unwrap()["selectionNotAcknowledged"] =
                json!(true);
            refuses_motion_receipts(&v, &denied);
            let other = a.evaluations.pop().unwrap().judge.unwrap();
            let open = recoverable(&a, d, &prompt).unwrap();
            let mut alternate = open.asked[0].clone();
            alternate.account_id = Some("alternate".into());
            let panel = replacement_panel(&open, vec![alternate, other.clone()]).unwrap();
            assert_eq!(
                seat_samples(&panel, 1, &open.asked),
                vec![(1 - first, other.clone())]
            );
            let mut moved = a.clone();
            moved.evaluations[1].judge = Some(other);
            refuses_motion_receipts(&v, &moved);
            assert!(reseat(&mut moved, d, &open, panel, &[]).is_err());
            let mut retry = a.clone();
            let mut failure = judge_abstention(&v, &open.asked[0], "old-batch", "Stopped".into());
            failure.created_at = 2;
            retry.evaluations.insert(1, failure);
            refuses_motion_receipts(&v, &retry);
            retry.evaluations[2].details.as_mut().unwrap()["requestKey"] =
                json!(format!("benchmark:{}:judge:old-batch:{}", a.id, first + 2));
            assert_eq!(recoverable(&retry, d, &prompt).unwrap().asked, open.asked);
        }
    }
}

#[test]
fn sampled_ordinary_requests_keep_their_seat_and_sample_number() {
    let (draft, mut a, open) = fixture();
    let m = a.evaluations[0].details.as_mut().unwrap();
    m["protocol"] = protocol(&draft, &open.panel);
    m["expectedJudges"] = json!(4);
    m["protocol"]["samplesPerJudge"] = json!(2);
    m["protocol"]["expectedJudges"] = json!(4);
    let vote = a.evaluations.pop().unwrap();
    for index in [2, 3, 0, 1] {
        let mut e = vote.clone();
        e.judge = Some(open.panel[index / 2].clone());
        e.id = format!("sample-{index}");
        let d = e.details.as_mut().unwrap();
        d["sessionId"] = json!(e.id);
        d["requestKey"] = json!(format!("benchmark:{}:judge:old-batch:{index}", a.id));
        a.evaluations.push(e);
    }
    assert_eq!(analysis::score(&a), Some(0.8));
    motion::check_saved(&a, &draft).unwrap();
    for key in [
        "benchmark:x:judge:old-batch:0",
        "benchmark:x:judge:other:1",
        "benchmark:x:judge:old-batch:5",
    ] {
        let mut bad = a.clone();
        bad.evaluations[4].details.as_mut().unwrap()["requestKey"] = json!(key);
        assert_eq!(analysis::score(&bad), None);
        assert!(motion::check_saved(&bad, &draft).is_err());
    }
    a.evaluations[4].details.as_mut().unwrap()["selectionNotAcknowledged"] = json!(true);
    assert_eq!(analysis::score(&a), None);
    assert!(motion::check_saved(&a, &draft).is_err());
}

#[test]
fn genuine_unfinished_regrades_preserve_the_previous_score_but_cannot_dispatch() {
    for frozen in [false, true] {
        let (v, mut a) = motion_candidate(frozen, 0);
        let d = &v.manifest;
        let prompt = judge_prompt(d, &rubric_criteria(d));
        let mut marker = a.evaluations[0].clone();
        marker.created_at = 4;
        marker.id = "regrade".into();
        marker.details.as_mut().unwrap()["judgeBatchId"] = json!("new");
        let mut flight = judge_abstention(
            &v,
            a.evaluations[1].judge.as_ref().unwrap(),
            "new",
            "Waiting".into(),
        );
        flight.created_at = 5;
        flight.details = Some(
            json!({"judgeBatchId":"new","sessionId":"fresh","requestKey":"request","usageComplete":false,"inFlight":true}),
        );
        a.evaluations.extend([marker, flight]);
        for at in [Some(3), Some(4), Some(5), None] {
            assert_eq!(analysis::score_as_of(&a, at), Some(0.));
        }
        assert_eq!(frozen::validate_evidence(d, &a, 5).is_ok(), frozen);
        assert!(motion::prepare(&mut a, &v).is_err());
        assert!(recoverable(&a, d, &prompt).is_none());
        let mut overlapping = a.clone();
        let mut second = a.evaluations[4].clone();
        second.id = "another".into();
        second.judge = a.evaluations[2].judge.clone();
        second.created_at = 6;
        let details = second.details.as_mut().unwrap();
        details["sessionId"] = json!("another");
        details["requestKey"] = json!("another-request");
        overlapping.evaluations.push(second);
        refuses_motion_receipts(&v, &overlapping);
        assert_eq!(analysis::score_as_of(&overlapping, Some(5)), Some(0.));
        assert_eq!(
            frozen::validate_evidence(d, &overlapping, 5).is_ok(),
            frozen
        );
        for (k, val) in [
            ("usageComplete", json!(true)),
            ("sessionId", json!("session-0")),
            ("requestKey", Value::Null),
            ("judgeBatchId", json!("old-batch")),
        ] {
            let mut bad = a.clone();
            bad.evaluations[4].details.as_mut().unwrap()[k] = val;
            assert_eq!(analysis::score_as_of(&bad, Some(4)), Some(0.));
            refuses_motion_receipts(&v, &bad);
        }
        settle_interrupted_judge(&mut a.evaluations[4], None);
        assert_eq!(recoverable(&a, d, &prompt).unwrap().id, "new");
        for i in 1..=2 {
            let mut vote = a.evaluations[i].clone();
            vote.created_at = 5 + i as i64;
            vote.id = format!("retry-{i}");
            vote.score = Some(1.);
            let detail = vote.details.as_mut().unwrap();
            detail["judgeBatchId"] = json!("new");
            detail["sessionId"] = json!(vote.id);
            detail["requestKey"] = json!(format!("new-key-{i}"));
            detail["criteria"]["pace"] = json!(1.);
            a.evaluations.push(vote);
        }
        assert_eq!(analysis::score_as_of(&a, Some(6)), Some(0.));
        assert_eq!(analysis::score_as_of(&a, Some(7)), Some(1.));
        let mut unresolved = a.clone();
        unresolved.evaluations[4] = overlapping.evaluations[4].clone();
        refuses_motion_receipts(&v, &unresolved);
        unresolved.evaluations.insert(5, a.evaluations[3].clone());
        unresolved.evaluations[5].id = "third".into();
        unresolved.evaluations[5].created_at = 6;
        for e in &mut unresolved.evaluations[5..] {
            e.details.as_mut().unwrap()["judgeBatchId"] = json!("third");
        }
        assert_eq!(analysis::score_as_of(&unresolved, Some(5)), Some(0.));
        refuses_motion_receipts(&v, &unresolved);
        settle_interrupted_judge(&mut unresolved.evaluations[4], None);
        assert_eq!(analysis::score(&unresolved), Some(1.));
    }
}

#[test]
fn a_reseated_correction_still_requires_the_original_abstention() {
    use crate::services::benchmarks::runner::tests::{critical_reply, critical_text};
    let draft = critical_text();
    let (_, mut a, open) = fixture();
    a.output = Some("Remove only the acknowledged revision. Wait for every participant.".into());
    let mut checks = critical_reply()["checks"].clone();
    checks["retention"]["verdict"] = json!("fail");
    checks["barrier"]["verdict"] = json!("unknown");
    checks["barrier"]["evidence"] = json!([]);
    let prompt = judge_prompt(&draft, &rubric_criteria(&draft));
    a.evaluations[0].evaluator_revision = draft.evaluator.revision.clone();
    a.evaluations[0].details.as_mut().unwrap()["protocol"] = protocol(&draft, &open.panel);
    let original = &mut a.evaluations[1];
    original.evaluator_revision = draft.evaluator.revision.clone();
    original.provenance = "judge_failure".into();
    original.verdict = "abstained".into();
    original.score = None;
    original.reason = "Critical checks unresolved; judge abstained. Trace".into();
    let detail = original.details.as_mut().unwrap();
    detail["criticalCheckPolicy"] = json!(judge_checks::POLICY);
    detail["criticalCheckStatus"] = json!("unknown");
    detail["criticalChecks"] = checks;
    detail["criteria"] = json!({"quality":0.9});
    assert_eq!(judge_corrections::repair(&mut a, &draft, 10), 1);
    for (field, value) in [
        ("criticalCheckStatus", json!("pass")),
        ("correction", json!({"originalEvaluationId":"missing"})),
    ] {
        let mut damaged = a.clone();
        damaged.evaluations[2].details.as_mut().unwrap()[field] = value;
        assert!(recoverable(&damaged, &draft, &prompt).is_none());
    }
    let mut contradictory = a.clone();
    contradictory.evaluations[1].details.as_mut().unwrap()["criticalCheckStatus"] = json!("pass");
    assert!(recoverable(&contradictory, &draft, &prompt).is_none());
    let source = recoverable(&a, &draft, &prompt).unwrap();
    reseat(&mut a, &draft, &source, open.panel, &[]).unwrap();
    assert_eq!(recoverable(&a, &draft, &prompt).unwrap().asked.len(), 1);
    assert_eq!(
        a.evaluations[4].details.as_ref().unwrap()["reusedEvaluationId"],
        a.evaluations[2].id
    );
    assert!(a.evaluations[4].usage.is_none());
    a.evaluations.remove(1);
    assert!(recoverable(&a, &draft, &prompt).is_none());
}

#[tokio::test]
async fn physical_version_controls_the_ledger_and_blocks_paid_restarts() {
    use crate::services::benchmarks::{
        analysis,
        runner::tests::{publish, setup},
    };
    use std::sync::atomic::Ordering;
    let (dir, service, backend) = setup().await;
    let store = &service.store;
    let (v, mut a) = motion_candidate(true, 0);
    let version = publish(&service, v.manifest).await;
    a.version_id.clone_from(&version.id);
    // A historical row has the old protocol hash and no independent key.
    a.motion_scoring = None;
    let d = a.evaluations[0].details.as_mut().unwrap();
    let p = &d["protocol"];
    let panel: Vec<Configuration> = serde_json::from_value(p["panel"].clone()).unwrap();
    d["protocolHash"] = json!(judge_protocol_hash(
        &panel,
        p["prompt"].as_str().unwrap(),
        p["renderer"].as_str().unwrap(),
        None
    ));
    let reps = analysis::REQUIRED_REPETITIONS.max(version.manifest.repetitions);
    let request = json!({"requestKey":"run","versionIds":[version.id],"configurations":[a.configuration],"repetitions":reps,"timeoutSeconds":30,"maxExecutions":100});
    sqlx::query("INSERT INTO run_plans(id,request_key,state,revision,created_at,updated_at,request_json) VALUES('run','run','running',1,0,0,?)")
        .bind(request.to_string()).execute(&store.pool).await.unwrap();
    for rep in 0..reps {
        a.repetition = rep;
        a.id = format!("candidate-{rep}");
        store.insert_attempt(&a).await.unwrap();
    }
    let q = ResultQuery::default();
    assert_eq!(
        analysis::score(&store.attempt(&a.id).await.unwrap()),
        Some(0.)
    );
    assert_eq!(store.list_attempts(&q).await.unwrap()[0].score, Some(0.));
    assert_eq!(store.runs().await.unwrap()[0].settled_cell_count, 1);
    assert_eq!(store.list_designs(&q).await.unwrap().len(), 1);
    let mut early = q.clone();
    early.as_of = Some(2);
    assert_eq!(store.list_attempts(&early).await.unwrap()[0].score, None);
    assert!(store.list_designs(&early).await.unwrap().is_empty());
    // Strip every structured hint, retaining the old prompt, hash and votes.
    let p = a.evaluations[0].details.as_mut().unwrap()["protocol"]
        .as_object_mut()
        .unwrap();
    p.remove("requiredMotion");
    p.remove("rubricCriteria");
    store.save_attempt(&a).await.unwrap();
    let loaded = store.attempt(&a.id).await.unwrap();
    assert!(loaded.motion_scoring.is_some());
    assert_eq!(analysis::score(&loaded), None);
    assert_eq!(
        store
            .list_attempts(&q)
            .await
            .unwrap()
            .iter()
            .find(|r| r.id == a.id)
            .unwrap()
            .score,
        None
    );
    assert_eq!(store.runs().await.unwrap()[0].settled_cell_count, 0);
    assert!(store.list_designs(&q).await.unwrap().is_empty());
    let data = service.load_query_data().await.unwrap();
    let read = data.attempts.iter().find(|e| e.id == a.id).unwrap();
    assert!(analysis::case_cells(
        &[read],
        None,
        analysis::CaseProtocol {
            required: &|_| 1,
            graded: &|_| true
        }
    )
    .is_empty());
    a.phase = "awaiting_judges".into();
    a.outcome = Some("pending_review".into());
    a.evaluations.pop();
    store.save_attempt(&a).await.unwrap();
    let partial = store.attempt(&a.id).await.unwrap();
    let receipts = serde_json::to_value(&partial.evaluations).unwrap();
    let refused = service
        .ask_judges(
            partial,
            &version,
            Some(Ok(true)),
            JudgeStop::run("run", watch::channel(false).1),
        )
        .await;
    assert!(refused.reason.unwrap().contains("motion rubric"));
    assert_eq!(backend.judges.load(Ordering::SeqCst), 0);
    assert_eq!(
        serde_json::to_value(&refused.evaluations).unwrap(),
        receipts
    );
    sqlx::query(
        "UPDATE attempts SET data_json=json_set(data_json,'$.versionId','other') WHERE id=?",
    )
    .bind(&a.id)
    .execute(&store.pool)
    .await
    .unwrap();
    assert!(store.run("run").await.is_err());
    assert!(store.attempt(&a.id).await.is_err());
    assert!(store.list_attempts(&q).await.is_err());
    dir.close().await;
}

fn review_candidate(frozen: bool, required: bool) -> (BenchmarkVersion, Attempt) {
    let (mut v, mut a) = motion_candidate(frozen, 2);
    if !required {
        v.manifest
            .environment
            .as_object_mut()
            .unwrap()
            .remove("requiredMotion");
        a.motion_scoring = None;
    }
    let d = a.evaluations[0].details.as_mut().unwrap();
    let panel: Vec<Configuration> = serde_json::from_value(d["protocol"]["panel"].clone()).unwrap();
    let p = if frozen {
        judge_protocol(&v.manifest, &panel)
    } else {
        protocol(&v.manifest, &panel)
    };
    d["protocolHash"] = json!(judge_protocol_hash(
        &panel,
        p["prompt"].as_str().unwrap(),
        p["renderer"].as_str().unwrap(),
        (!frozen).then_some(pool::PANEL_RECIPE),
    ));
    d["protocol"] = p;
    for (seat, vote) in a.evaluations[1..].iter_mut().enumerate() {
        vote.details.as_mut().unwrap()["requestKey"] =
            json!(format!("benchmark:{}:judge:old-batch:{seat}", a.id));
    }
    (v, a)
}

async fn insert_review_attempt(store: &Store, a: &Attempt) {
    let request = json!({"requestKey":"run","versionIds":[a.version_id],"configurations":[a.configuration],"repetitions":1,"timeoutSeconds":30,"maxExecutions":100});
    sqlx::query("INSERT INTO run_plans(id,request_key,state,revision,created_at,updated_at,request_json) VALUES('run','run','completed',1,0,0,?)")
        .bind(request.to_string()).execute(&store.pool).await.unwrap();
    store.insert_attempt(a).await.unwrap();
}

async fn review_snapshot(store: &Store, id: &str) -> (String, Vec<(i64, String, String, i64)>) {
    let attempt = sqlx::query_scalar("SELECT data_json FROM attempts WHERE id=?")
        .bind(id)
        .fetch_one(&store.pool)
        .await
        .unwrap();
    let events = sqlx::query_as(
        "SELECT sequence,entity_id,kind,created_at FROM benchmark_events ORDER BY sequence",
    )
    .fetch_all(&store.pool)
    .await
    .unwrap();
    (attempt, events)
}

#[tokio::test]
async fn stored_visual_notes_never_replace_or_hide_an_objective_score() {
    use crate::services::benchmarks::runner::tests::{publish, setup};
    let (dir, service, _) = setup().await;
    let store = &service.store;
    let draft = crate::services::benchmarks::seeds::definitions()
        .into_iter()
        .find(|d| d.evaluator.kind == "rubric")
        .unwrap();
    let version = publish(&service, draft).await;
    // Visual publication requires a browser. Change only this test's stored manifest.
    sqlx::query("UPDATE benchmark_versions SET manifest_json=json_set(manifest_json,'$.evaluator.kind','javascript','$.environment.visualRubric','visual-v1: clarity') WHERE id=?")
        .bind(&version.id).execute(&store.pool).await.unwrap();
    let mut a =
        crate::services::benchmarks::pending_attempt("run", &version.id, &judge("haiku"), 0);
    a.phase = "terminal".into();
    a.output = Some("Invented output".into());
    a.finished_at = Some(1);
    a.outcome = Some("pass".into());
    a.evaluations.push(
        serde_json::from_value(json!({
            "id":"objective","evaluatorRevision":version.manifest.evaluator.revision,
            "verdict":"pass","score":1.0,"reason":"Checks passed","createdAt":1,
            "provenance":"objective","artifacts":[]
        }))
        .unwrap(),
    );
    insert_review_attempt(store, &a).await;
    let mut noted = service
        .review(&a.id, 0.4, "First note".into(), Some(json!({"look":0.4})))
        .await
        .unwrap();
    assert_eq!(noted.evaluations[1].provenance, "human_visual");
    for (verdict, score) in [("pass", 1.0), ("fail", 0.0)] {
        noted.outcome = Some(verdict.into());
        noted.evaluations[0].verdict = verdict.into();
        noted.evaluations[0].score = Some(score);
        for bad in [json!({"look":"bad"}), json!({}), json!({"look":2})] {
            noted.evaluations[1].details = Some(bad.clone());
            store.save_attempt(&noted).await.unwrap();
            assert_eq!(
                analysis::score(&store.attempt(&a.id).await.unwrap()),
                Some(score)
            );
            let before = review_snapshot(store, &a.id).await;
            let error = service
                .review(&a.id, 0.6, "Invalid note".into(), Some(bad))
                .await
                .unwrap_err();
            assert_eq!(error.code, "validation");
            assert_eq!(review_snapshot(store, &a.id).await, before);
            let revised = service
                .review(&a.id, 0.6, "Second note".into(), Some(json!({"look":0.6})))
                .await
                .unwrap();
            assert_eq!(revised.evaluations[2].provenance, "human_visual");
            assert_eq!(analysis::score(&revised), Some(score));
            let saved = store.attempt(&a.id).await.unwrap();
            assert_eq!(saved.outcome.as_deref(), Some(verdict));
            assert_eq!(saved.evaluations[1].details, noted.evaluations[1].details);
            assert_eq!(analysis::score(&saved), Some(score));
        }
    }
    dir.close().await;
}

#[tokio::test]
async fn unscorable_overrides_leave_attempt_history_and_events_intact() {
    use crate::services::benchmarks::runner::tests::{publish, setup};
    async fn assert_refused(service: &BenchmarkService, bad: &Attempt) {
        let store = &service.store;
        store.save_attempt(bad).await.unwrap();
        let before = review_snapshot(store, &bad.id).await;
        let error = service
            .review(&bad.id, 1.0, "Full credit".into(), None)
            .await
            .unwrap_err();
        assert_eq!(error.code, "evidence_mismatch");
        assert_eq!(
            error.message,
            "Review not saved. This attempt cannot be scored from the saved evidence."
        );
        assert_eq!(review_snapshot(store, &bad.id).await, before);
    }
    for (frozen, required) in [(false, false), (false, true), (true, false), (true, true)] {
        let (dir, service, _) = setup().await;
        let store = &service.store;
        let (v, mut a) = review_candidate(frozen, required);
        let version = publish(&service, v.manifest).await;
        a.version_id.clone_from(&version.id);
        a.motion_scoring = motion::identity(&version.id, &version.manifest);
        insert_review_attempt(store, &a).await;
        let reviewed = service
            .review(
                &a.id,
                0.5,
                "Partial credit".into(),
                Some(json!({"reusedEvaluationId":0.5})),
            )
            .await
            .unwrap();
        assert_eq!(analysis::score(&reviewed), Some(0.5));
        let at = reviewed.evaluations.last().unwrap().created_at;
        assert_eq!(analysis::score_as_of(&reviewed, Some(at - 1)), Some(1.0));
        assert_eq!(
            frozen::validate_evidence(&version.manifest, &reviewed, at - 1).is_ok(),
            frozen
        );
        assert!(frozen::validate_evidence(&version.manifest, &reviewed, at).is_err());
        for original in [&a, &reviewed] {
            for seat in [1, 2] {
                let mut bad = original.clone();
                bad.evaluations[seat].details.as_mut().unwrap()["selectionNotAcknowledged"] =
                    json!(true);
                assert_refused(&service, &bad).await;
                refuses_motion_receipts(&version, &store.attempt(&a.id).await.unwrap());
            }
        }
        let mut bad = reviewed.clone();
        let prior = bad.evaluations.last_mut().unwrap();
        prior.details = Some(json!({"quality":"bad"}));
        assert_refused(&service, &bad).await;
        let stray = bad.evaluations.last_mut().unwrap();
        stray.provenance = "objective".into();
        stray.verdict = "pending_review".into();
        stray.score = None;
        stray.details = Some(json!({"sessionId":"left-over"}));
        assert_refused(&service, &bad).await;
        store.save_attempt(&reviewed).await.unwrap();
        let revised = service
            .review(&a.id, 0.0, "No credit".into(), None)
            .await
            .unwrap();
        assert_eq!(analysis::score(&revised), Some(0.0));
        assert_eq!(revised.evaluations.len(), reviewed.evaluations.len() + 1);
        dir.close().await;
    }
}

#[test]
fn stored_review_maps_cannot_restore_panel_or_previous_review_scores() {
    for frozen in [false, true] {
        for required in [false, true] {
            let (v, mut a) = review_candidate(frozen, required);
            let mut review = a.evaluations[1].clone();
            review.id = "prior".into();
            review.created_at = 4;
            review.provenance = "human".into();
            review.verdict = "fail".into();
            review.score = Some(0.75);
            a.evaluations.push(review.clone());
            // A legacy override retained the original judge fields.
            assert_eq!(analysis::score(&a), (!required).then_some(0.75));
            assert!(frozen::validate_evidence(&v.manifest, &a, 4).is_err());
            review.judge = None;
            review.usage = None;
            review.details = None;
            a.evaluations[3] = review.clone();
            review.id = "current".into();
            review.created_at = 5;
            review.score = Some(0.5);
            review.details = Some(json!({"reusedEvaluationId":0.5}));
            a.evaluations.push(review);
            assert_eq!(analysis::score(&a), Some(0.5));
            motion::prepare(&mut a, &v).unwrap();
            for bad in [
                json!({"reusedEvaluationId":"missing"}),
                json!({"quality":0.5,"other":null}),
                json!({"quality":true}),
                json!({"quality":-0.1}),
                json!({"quality":1.01}),
                json!({}),
                json!([0.5]),
            ] {
                a.evaluations[4].details = Some(bad);
                assert_eq!(analysis::score_as_of(&a, Some(3)), Some(1.0));
                assert_eq!(analysis::score_as_of(&a, Some(4)), Some(0.75));
                assert_eq!(analysis::score_as_of(&a, Some(5)), None);
                refuses_motion_receipts(&v, &a);
            }
        }
    }
}

#[test]
fn numeric_review_criteria_are_not_receipt_metadata() {
    for frozen in [false, true] {
        let (v, mut a) = motion_candidate(frozen, 0);
        let mut review = a.evaluations[1].clone();
        review.id = "review".into();
        review.created_at = 4;
        review.provenance = "human".into();
        review.verdict = "fail".into();
        review.judge = None;
        review.usage = None;
        review.score = Some(0.5);
        review.details =
            Some(json!({"reusedEvaluationId":0.5,"reusedJudgeBatchId":0.5,"judgeBatchId":0.5}));
        a.evaluations.push(review);
        assert_eq!(analysis::score_as_of(&a, Some(3)), Some(0.));
        assert_eq!(analysis::score(&a), Some(0.5));
        motion::prepare(&mut a, &v).unwrap();
        assert!(frozen::validate_evidence(&v.manifest, &a, 4).is_err());
        a.evaluations[3].details = Some(json!({"reusedEvaluationId":"paid-vote"}));
        refuses_motion_receipts(&v, &a);
        a.evaluations[3].provenance = "human_visual".into();
        refuses_motion_receipts(&v, &a);
    }
}

#[test]
fn runtime_changes_and_new_judges_do_not_replay_paid_seats() {
    let (draft, mut attempt, open) = fixture();
    let original = attempt.clone();
    let mut current = judge("sonnet");
    current.inventory_revision = Some("current-runtime".into());
    current.account_id = Some("another-invented-account".into());
    let panel = replacement_panel(&open, vec![current.clone(), judge("opus[1m]")]).unwrap();
    assert_eq!(panel, vec![judge("opus[1m]"), current.clone()]);
    assert!(needs_reseating(&attempt, &open, &panel));
    let next = reseat(&mut attempt, &draft, &open, panel, &[]).unwrap();
    assert_eq!(next.rendering, open.rendering);
    assert_eq!(next.rendering_hash, open.rendering_hash);
    assert_eq!(next.expected, open.expected);
    assert_eq!(
        seat_samples(&next.panel, 1, &next.asked),
        vec![(1, current)]
    );
    assert_eq!(attempt.output, original.output);
    assert_eq!(attempt.evidence_hash, original.evidence_hash);
    assert_eq!(
        serde_json::to_value(&attempt.evaluations[..2]).unwrap(),
        serde_json::to_value(&original.evaluations).unwrap()
    );
    let carried = attempt.evaluations.last().unwrap();
    assert_eq!(carried.score, Some(0.8));
    assert_eq!(
        carried.details.as_ref().unwrap()["reusedEvaluationId"],
        "paid-vote"
    );
    assert!(carried.usage.is_none());
    assert!(carried.details.as_ref().unwrap().get("sessionId").is_none());
    assert_eq!(crate::services::benchmarks::analysis::score(&attempt), None);
    let mut new_vote = carried.clone();
    new_vote.id = "new-vote".into();
    new_vote.judge = Some(next.panel[1].clone());
    new_vote.score = Some(0.4);
    new_vote.details = Some(json!({"judgeBatchId":next.id,"usageComplete":true,"inFlight":false}));
    attempt.evaluations.push(new_vote);
    assert!((crate::services::benchmarks::analysis::score(&attempt).unwrap() - 0.6).abs() < 1e-9);
    assert_eq!(
        crate::services::benchmarks::analysis::score_as_of(&attempt, Some(2)),
        None
    );
    assert!(
        crate::services::benchmarks::judge_panel::validate_evidence(&draft, &attempt, now())
            .is_err()
    );
}

#[test]
fn rotation_preserves_panel_size_and_does_not_duplicate_models() {
    let (_, _, open) = fixture();
    assert!(replacement_panel(&open, vec![judge("opus[1m]")]).is_none());
    let replacement = judge("haiku");
    let panel = replacement_panel(&open, vec![judge("opus[1m]"), replacement.clone()]).unwrap();
    assert_eq!(panel, vec![judge("opus[1m]"), replacement]);
    // Eligible unfinished seats keep their order despite a refreshed ranking.
    assert_eq!(
        replacement_panel(&open, vec![judge("sonnet"), judge("opus[1m]")]).unwrap(),
        open.panel
    );
}

#[test]
fn paid_seats_do_not_need_to_be_offered_again() {
    let (_, attempt, open) = fixture();
    let replacement = judge("sonnet");
    // The paid judge's account lists nothing now; its vote stands.
    let offered = vec![(Some(80.0), replacement.clone())];
    let available = available_replacements(&[&attempt.configuration], offered);
    assert_eq!(available, vec![replacement.clone()]);
    assert_eq!(
        replacement_panel(&open, available).unwrap(),
        vec![judge("opus[1m]"), replacement]
    );
}

#[test]
fn a_third_seat_can_move_to_another_calibrated_model_of_a_remaining_lab() {
    let (draft, attempt, mut open) = fixture();
    let mut codex = judge("gpt-6-sol");
    codex.provider_id = "codex-acp".into();
    let mut grok = judge("grok-4.7");
    grok.provider_id = "grok-acp".into();
    open.panel = vec![judge("opus[1m]"), codex.clone(), grok];
    open.expected = 3;
    let offered = vec![
        (Some(95.0), codex.clone()),
        (Some(90.0), judge("opus[1m]")),
        (Some(90.0), judge("sonnet")),
    ];
    // Both an untouched saved rendering and two retained votes can finish.
    for asked in [vec![], vec![judge("opus[1m]"), codex.clone()]] {
        open.asked = asked;
        let panel = available_panel(
            &open,
            &[&attempt.configuration],
            &draft,
            offered.clone(),
            vec![],
            None,
        )
        .unwrap();
        assert_eq!(
            panel,
            vec![judge("opus[1m]"), codex.clone(), judge("sonnet")]
        );
        assert_eq!(
            seat_samples(&panel, 1, &open.asked).len(),
            3 - open.asked.len()
        );
    }
    // A paid account that offers nothing now does not prevent the one
    // outstanding call.
    let panel = available_panel(
        &open,
        &[&attempt.configuration],
        &draft,
        vec![(Some(90.0), judge("sonnet"))],
        vec![],
        None,
    )
    .unwrap();
    assert_eq!(
        seat_samples(&panel, 1, &open.asked),
        vec![(2, judge("sonnet"))]
    );

    // Who wrote the case keeps nobody from the seat: the author's model
    // takes the third beside the two paid judges that are not.
    let mut authored = draft.clone();
    authored.environment["authoredBy"] = json!([judge("sonnet")]);
    let panel = available_panel(
        &open,
        &[&attempt.configuration],
        &authored,
        offered.clone(),
        vec![],
        None,
    )
    .unwrap();
    assert_eq!(
        panel,
        vec![judge("opus[1m]"), codex.clone(), judge("sonnet")]
    );
    assert!(balanced(&authored, &panel));
    // Beside a paid seat that is itself the author's model it would leave
    // one other judge: the seat stays empty, and the two that remain are
    // no balanced panel either, so the rendering waits for another judge.
    authored.environment["authoredBy"] = json!([judge("sonnet"), judge("opus[1m]")]);
    let refused = available_panel(
        &open,
        &[&attempt.configuration],
        &authored,
        offered,
        vec![],
        None,
    )
    .unwrap_err();
    assert_eq!(refused.code, PANEL_UNAVAILABLE);
}

#[test]
fn a_panel_nobody_can_complete_goes_on_with_two_judges_and_says_so() {
    let (draft, mut attempt, mut open) = fixture();
    let mut codex = judge("gpt-6-sol");
    codex.provider_id = "codex-acp".into();
    let mut grok = judge("grok-4.7");
    grok.provider_id = "grok-acp".into();
    // Three seats, the first two paid; the third judge failed and the pool
    // holds nobody else.
    let panel = vec![judge("opus[1m]"), codex.clone(), grok.clone()];
    let marker = attempt.evaluations[0].details.as_mut().unwrap();
    marker["expectedJudges"] = json!(3);
    marker["protocol"]["panel"] = json!(panel);
    let mut second = attempt.evaluations[1].clone();
    second.id = "second-paid-vote".into();
    second.judge = Some(codex.clone());
    second.score = Some(0.4);
    attempt.evaluations.push(second);
    open.panel = panel;
    open.expected = 3;
    open.asked = vec![judge("opus[1m]"), codex.clone()];
    let offered = vec![(Some(95.0), codex.clone()), (Some(90.0), judge("opus[1m]"))];
    let reduced = available_panel(
        &open,
        &[&attempt.configuration],
        &draft,
        offered,
        vec![],
        None,
    )
    .unwrap();
    assert_eq!(reduced, vec![judge("opus[1m]"), codex.clone()]);
    assert!(needs_reseating(&attempt, &open, &reduced));
    assert_eq!(crate::services::benchmarks::analysis::score(&attempt), None);
    let next = reseat(&mut attempt, &draft, &open, reduced, &[]).unwrap();
    // Both seats are paid: nobody is asked, and the batch settles on the
    // two votes it kept, marked.
    assert_eq!(next.expected, 2);
    assert!(seat_samples(&next.panel, 1, &next.asked).is_empty());
    let marker = attempt
        .evaluations
        .iter()
        .rev()
        .find(|e| e.provenance == "render")
        .unwrap()
        .details
        .as_ref()
        .unwrap();
    assert_eq!(marker["reducedPanel"], true);
    assert_eq!(marker["expectedJudges"], 2);
    assert_eq!(marker["protocol"]["expectedJudges"], 2);
    assert!((crate::services::benchmarks::analysis::score(&attempt).unwrap() - 0.6).abs() < 1e-9);
    // A panel that keeps its size is not marked, and one seat cannot judge.
    let (draft, mut attempt, open) = fixture();
    let panel = replacement_panel(&open, vec![judge("opus[1m]"), judge("haiku")]).unwrap();
    reseat(&mut attempt, &draft, &open, panel, &[]).unwrap();
    let marker = attempt.evaluations[2].details.as_ref().unwrap();
    assert_eq!(marker["reducedPanel"], false);
    assert!(reduced_panel(&open, &[judge("opus[1m]")]).is_none());
    assert!(reduced_panel(&open, &open.panel).is_none());
}

#[test]
fn a_judge_that_failed_on_its_own_gives_its_seat_to_another() {
    let (_, mut attempt, open) = fixture();
    let revision = attempt.evaluations[0].evaluator_revision.clone();
    let failure = |details: Value, reason: &str| -> Evaluation {
        serde_json::from_value(json!({
            "id":"failure","evaluatorRevision":revision,
            "verdict":"abstained","reason":reason,"createdAt":3,"provenance":"judge_failure",
            "artifacts":[],"judge":judge("sonnet"),"details":details
        }))
        .unwrap()
    };
    let paid = json!({"judgeBatchId":open.id,"sessionId":"session","requestKey":"request",
        "usageComplete":true,"inFlight":false,"providerError":null});
    let with = |key: &str, value: Value| {
        let mut details = paid.clone();
        details[key] = value;
        details
    };
    let sheet = "Judge returned no valid score sheet: The score sheet does not match the required JSON structure";
    // The judge's own: no sheet that can be read, a request its provider
    // refused, a selection its runtime would not take.
    assert!(judge_recovery::judge_failed(&failure(paid.clone(), sheet)));
    assert!(judge_recovery::judge_failed(&failure(
        with(
            "providerError",
            json!({"message":"This content was flagged"})
        ),
        "This content was flagged"
    )));
    assert!(judge_recovery::judge_failed(&failure(
        json!({"judgeBatchId":open.id,"sessionId":"session","usageComplete":true,
            "inFlight":false,"dispatched":false,"selectionNotAcknowledged":true}),
        "Judge selection was not acknowledged"
    )));
    // Not its own: a turn still in flight or of unknown end, one that never
    // started, an interruption, a usage limit, and an abstention on
    // unresolved critical checks, which is a verdict.
    for (details, reason) in [
        (with("inFlight", json!(true)), sheet),
        (with("usageComplete", json!(false)), sheet),
        (
            with("dispatched", json!(false)),
            "Calibration stopped before dispatch",
        ),
        (
            json!({"judgeBatchId":open.id,"usageComplete":true}),
            "Invented sandbox refusal",
        ),
        (
            paid.clone(),
            "Judge turn interrupted by a restart; usage recovered from the host",
        ),
        (
            with(
                "providerError",
                json!({"data":{"errorKind":"quota_exhausted"}}),
            ),
            "You've hit your session limit",
        ),
        (
            with("criticalCheckStatus", json!("unknown")),
            "Critical checks unresolved; judge abstained. Invented notes",
        ),
    ] {
        assert!(
            !judge_recovery::judge_failed(&failure(details, reason)),
            "{reason}"
        );
    }
    // The failed judge holds no vote in the batch: its seat moves, and the
    // run takes the panel up again by itself.
    assert!(!judge_interrupted(&attempt, &open.id));
    attempt.evaluations.push(failure(paid.clone(), sheet));
    assert!(judge_interrupted(&attempt, &open.id));
    assert!(!judge_interrupted(&attempt, "another-batch"));
    attempt.reason = Some(JUDGE_REPLACING.into());
    assert!(judging_deferred(&attempt));
    // A judge that already voted in the batch keeps its seat.
    let mut voted = failure(paid, sheet);
    voted.judge = Some(judge("opus[1m]"));
    attempt.evaluations.pop();
    attempt.evaluations.push(voted);
    assert!(!judge_interrupted(&attempt, &open.id));
}

#[test]
fn missing_replacement_reports_quota_or_unavailable_from_actual_seats() {
    let (draft, attempt, open) = fixture();
    let reset = now() + 60_000;
    let select = |offered, quota, deferred| {
        available_panel(
            &open,
            &[&attempt.configuration],
            &draft,
            offered,
            quota,
            deferred,
        )
    };
    let error = select(vec![], vec![(reset, judge("sonnet"))], None).unwrap_err();
    assert_eq!(error.code, JUDGE_QUOTA_WAIT);
    assert_eq!(error.details.unwrap()["nextReset"], reset);
    // A second account or alias of the already paid model cannot fill a
    // seat, and one judge is no panel to go on with.
    let error = select(vec![], vec![(reset, judge("opus"))], None).unwrap_err();
    assert_eq!(error.code, "judge_panel_unavailable");
    assert!(select(
        vec![(None, judge("sonnet"))],
        vec![(reset, judge("haiku"))],
        None
    )
    .is_ok());
    // A listing the machine deferred is a wait, never a smaller panel.
    let deferred = BenchmarkError::new("resource_busy", "Invented listing");
    let error = select(vec![], vec![], Some(deferred)).unwrap_err();
    assert_eq!(error.code, "resource_busy");
}

#[test]
fn a_stand_in_out_of_quota_never_holds_a_seat_whose_judge_failed() {
    // 12-05: Opus gave no valid sheet on the first of three seats, the
    // pool's other Claude and OpenAI models sat in the two others, and the
    // only judge left was Grok, out of its weekly limit for 28 hours. The
    // answer waited for Grok's reset; it goes on with the two it has.
    let (draft, attempt, mut open) = fixture();
    let mut codex = judge("gpt-6-sol");
    codex.provider_id = "codex-acp".into();
    let mut grok = judge("grok-4.7");
    grok.provider_id = "grok-acp".into();
    open.panel = vec![judge("opus[1m]"), codex.clone(), judge("sonnet")];
    open.expected = 3;
    open.asked = vec![];
    let reset = now() + 28 * 60 * 60 * 1000;
    // The failed Opus is excluded before this point, on every account.
    let offered = vec![(Some(98.0), codex.clone()), (Some(98.0), judge("sonnet"))];
    let panel = available_panel(
        &open,
        &[&attempt.configuration],
        &draft,
        offered.clone(),
        vec![(reset, grok.clone())],
        None,
    )
    .unwrap();
    assert_eq!(panel, vec![codex.clone(), judge("sonnet")]);
    // The seat's own judge out of its limit still waits for the reset.
    let error = available_panel(
        &open,
        &[&attempt.configuration],
        &draft,
        offered,
        vec![(reset, judge("opus[1m]"))],
        None,
    )
    .unwrap_err();
    assert_eq!(error.code, JUDGE_QUOTA_WAIT);
    assert_eq!(error.details.unwrap()["nextReset"], reset);
}

fn lab(provider: &str, model: &str) -> Configuration {
    let mut judge = judge(model);
    judge.provider_id = provider.into();
    judge
}

fn waits_until(result: Result<Vec<Configuration>>) -> i64 {
    let error = result.unwrap_err();
    assert_eq!(error.code, JUDGE_QUOTA_WAIT, "{}", error.message);
    error.details.unwrap()["nextReset"].as_i64().unwrap()
}

#[test]
fn a_seat_keeps_its_model_on_another_account_or_runtime() {
    // 12-05: two Claude accounts list sonnet, and the listing keeps the
    // roomier one, not the account the seat was saved on.
    let (draft, attempt, mut open) = fixture();
    let codex = lab("codex-acp", "gpt-6-sol");
    open.panel = vec![judge("opus[1m]"), codex.clone(), judge("sonnet")];
    open.expected = 3;
    open.asked = vec![];
    let mut sonnet = judge("sonnet");
    sonnet.account_id = Some("other-account".into());
    let mut renewed = codex.clone();
    renewed.inventory_revision = Some("current-runtime".into());
    let grok = lab("grok-acp", "grok-4.7");
    // Grok out of its limit, or the seat's saved account out of its own:
    // the model is ready on the other account, so nothing waits.
    for limited in [grok, judge("sonnet")] {
        let panel = available_panel(
            &open,
            &[&attempt.configuration],
            &draft,
            vec![(Some(98.0), renewed.clone()), (Some(99.0), sonnet.clone())],
            vec![(now() + 60_000, limited)],
            None,
        )
        .unwrap();
        assert_eq!(panel.len(), 2);
        assert!(panel.contains(&renewed) && panel.contains(&sonnet));
    }
}

#[test]
fn a_seat_out_of_its_own_limit_waits_for_the_first_reset_that_seats_the_panel() {
    let (draft, attempt, mut open) = fixture();
    let codex = lab("codex-acp", "gpt-6-sol");
    let grok = lab("grok-acp", "grok-4.7");
    let soon = now() + 60_000;
    let later = now() + 28 * 60 * 60 * 1000;
    let select = |open: &OpenBatch, offered, quota| {
        available_panel(
            open,
            &[&attempt.configuration],
            &draft,
            offered,
            quota,
            None,
        )
    };
    // Opus failed and is offered nowhere; the OpenAI seat's own judge is out
    // of its limit until `soon`, Grok until `later`: wait for OpenAI, then go
    // on with two.
    open.panel = vec![judge("opus[1m]"), codex.clone(), judge("sonnet")];
    open.expected = 3;
    open.asked = vec![];
    let quota = vec![(later, grok.clone()), (soon, codex.clone())];
    assert_eq!(
        waits_until(select(&open, vec![(Some(90.0), judge("sonnet"))], quota)),
        soon
    );
    // A stand-in that resets first is the first chance of a whole panel.
    open.panel = vec![judge("opus[1m]"), codex.clone(), grok.clone()];
    open.asked = vec![judge("opus[1m]"), codex.clone()];
    let quota = vec![(later, grok.clone()), (soon, judge("sonnet"))];
    assert_eq!(waits_until(select(&open, vec![], quota)), soon);
    // A reset that seats nobody more, of a model already paid, is not one.
    let quota = vec![(later, grok.clone()), (soon, judge("opus"))];
    assert_eq!(waits_until(select(&open, vec![], quota)), later);
}

#[test]
fn one_judge_left_waits_for_a_stand_in_rather_than_failing() {
    let (draft, attempt, mut open) = fixture();
    let codex = lab("codex-acp", "gpt-6-sol");
    let later = now() + 28 * 60 * 60 * 1000;
    // Sonnet failed on its own in a panel of two; only Grok, out of its
    // limit, can make two again.
    open.panel = vec![codex.clone(), judge("sonnet")];
    open.expected = 2;
    open.asked = vec![codex.clone()];
    let result = available_panel(
        &open,
        &[&attempt.configuration],
        &draft,
        vec![(Some(90.0), codex)],
        vec![(later, lab("grok-acp", "grok-4.7"))],
        None,
    );
    assert_eq!(waits_until(result), later);
}

#[test]
fn quota_refusal_keeps_the_open_artifact_eligible_for_replacement() {
    let (_, mut attempt, open) = fixture();
    let error = json!({"code":-32603,"message":"Internal error", "data":{
        "http_status":402,"message":"Grok Build usage balance exhausted","dispatchStarted":true
    }});
    assert!(exhaust_judge_on_quota(
        "invented-balance-run",
        "limited-judge",
        &error,
        None
    ));
    assert!(exhausted("invented-balance-run", "limited-judge"));
    assert!(refused_for_quota(&error, "", &TokenUsage::default()));
    assert!(!lasting_quota(&error));
    let mut failure = attempt.evaluations[1].clone();
    failure.id = "quota-failure".into();
    failure.provenance = "judge_failure".into();
    failure.verdict = "abstained".into();
    failure.score = None;
    failure.judge = Some(judge("sonnet"));
    failure.details = Some(json!({"judgeBatchId":open.id,"providerError":error,"inFlight":false}));
    attempt.evaluations.push(failure);
    assert!(quota_interrupted(&attempt, &open.id));
    assert!(!quota_interrupted(&attempt, "another-batch"));
    attempt.reason = Some(JUDGE_RESELECTING.into());
    assert!(judging_deferred(&attempt));
    assert_eq!(
        recoverable(&attempt, &fixture().0, "invented rubric")
            .unwrap()
            .asked
            .len(),
        1
    );
}

#[test]
fn saved_artifacts_survive_renderer_changes_but_not_rubric_changes() {
    let (mut draft, attempt, open) = fixture();
    assert_eq!(
        recoverable(&attempt, &draft, "invented rubric")
            .unwrap()
            .rendering_hash,
        open.rendering_hash
    );
    assert!(recoverable(&attempt, &draft, "changed instructions").is_none());
    draft.evaluator.revision = "different-evaluator".into();
    assert!(recoverable(&attempt, &draft, "invented rubric").is_none());
    // Runtime changes are irrelevant once the existing text/pixels are sealed.
    assert!(
        compatible_open_batch(&attempt.evaluations, "invented rubric", "new-renderer").is_none()
    );
}

#[tokio::test]
async fn run_purpose_selects_policy_and_reused_votes_are_not_charged_twice() {
    let dir = crate::test_support::TempRoot::new();
    let store = Store::open(dir.path()).await.unwrap();
    dir.register(&store.pool);
    let definition = store
        .save_draft(
            None,
            None,
            crate::services::benchmarks::seeds::definitions().remove(0),
        )
        .await
        .unwrap();
    let version = store.publish(&definition.id, 1).await.unwrap();
    sqlx::query("INSERT INTO run_plans(id,request_key,state,revision,created_at,updated_at,request_json) VALUES('run','invented-run','running',1,0,0,'{}')")
        .execute(&store.pool).await.unwrap();
    let (draft, mut attempt, open) = fixture();
    attempt.version_id = version.id.clone();
    assert!(matches!(
        for_attempt(&store, &attempt, &version).await.unwrap(),
        JudgeEvidence::OrdinaryAttempt
    ));
    let panel = replacement_panel(&open, vec![judge("haiku")]).unwrap();
    reseat(&mut attempt, &draft, &open, panel, &[]).unwrap();
    store.insert_attempt(&attempt).await.unwrap();
    let ledger = store.usage_ledger().await.unwrap();
    assert_eq!(ledger.len(), 1);
    assert_eq!(ledger[0].session_id, "paid-session");
    assert_eq!(ledger[0].cost_usd, Some(0.01));
    sqlx::query("UPDATE run_plans SET request_json='{\"workflowPolicy\":{}}' WHERE id='run'")
        .execute(&store.pool)
        .await
        .unwrap();
    assert!(matches!(
        for_attempt(&store, &attempt, &version).await.unwrap(),
        JudgeEvidence::Attempt
    ));
    attempt.run_id = "unknown-run".into();
    assert!(for_attempt(&store, &attempt, &version).await.is_err());
    dir.close().await;
}

#[tokio::test]
async fn selector_measurement_freezes_only_declared_single_step_panels() {
    use crate::services::benchmarks::runner::tests::{publish, request, setup};
    let (dir, service, backend) = setup().await;
    let (mut draft, _, open) = fixture();
    draft.environment["judgeInput"] = json!("text");
    let version = publish(&service, draft.clone()).await;
    let mut plan = request(&service).await;
    let objective = plan.version_ids[0].clone();
    plan.version_ids = vec![version.id.clone()];
    plan.repetitions = 1;
    plan.max_executions = 3;
    let mut wire = json!(plan);
    assert!(wire.get("judgePolicy").is_none());
    assert_eq!(
        json!(serde_json::from_value::<RunRequest>(wire.clone()).unwrap()),
        wire
    );
    assert!(service.preview_run(&plan).await.unwrap().valid);
    wire["judgePolicy"] = json!("not_a_policy");
    assert!(serde_json::from_value::<RunRequest>(wire.clone()).is_err());
    wire["judgePolicy"] = json!("frozen_when_declared");
    let mut selector: RunRequest = serde_json::from_value(wire.clone()).unwrap();
    assert_eq!(json!(selector), wire);
    assert!(selector.uses_selector_panel(&draft));
    let mut other = draft.clone();
    other
        .environment
        .as_object_mut()
        .unwrap()
        .remove("judgePanel");
    assert!(!selector.uses_selector_panel(&other));
    other = draft.clone();
    other.workflow = Some(WorkflowSpec {
        schema_version: 1,
        driver_revision: "test".into(),
        steps: vec![],
    });
    assert!(!selector.uses_selector_panel(&other));
    wire["workflowPolicy"] = json!({"modelId":"test","mode":"fixed","candidates":[],
        "priorIds":[],"minQuality":0.0});
    let incompatible = serde_json::from_value::<RunRequest>(wire).unwrap();
    assert!(service.preview_run(&incompatible).await.is_err());
    assert!(service.start_run(incompatible).await.is_err());

    // The ordinary plan needed no current calibration accounts.
    assert!(!service.preview_run(&selector).await.unwrap().valid);
    assert!(service.start_run(selector.clone()).await.is_err());
    *backend.accounts_of.lock().unwrap() = vec!["invented-account".into()];
    *backend.judge_inventory.lock().unwrap() = open
        .panel
        .iter()
        .map(|seat| InventoryModel {
            configuration: seat.clone(),
            name: seat.model_id.clone(),
            efforts: vec!["high".into()],
            supports_fast_mode: false,
            available: true,
            reason: None,
        })
        .collect();
    selector.max_executions = 2;
    let preview = service.preview_run(&selector).await.unwrap();
    assert_eq!(preview.execution_count, 3);
    assert!(!preview.valid);
    selector.max_executions = 4;
    let run = service.start_run(selector.clone()).await.unwrap();
    assert_eq!(
        service.start_run(selector.clone()).await.unwrap().id,
        run.id
    );
    plan.max_executions = 4;
    assert_eq!(
        service.start_run(plan).await.unwrap_err().code,
        "revision_conflict"
    );
    let a = &run.attempts[0];
    let evidence = for_attempt(&service.store, a, &version).await.unwrap();
    assert!(matches!(evidence, JudgeEvidence::SelectorAttempt));
    let p = evidence.protocol(&draft, &open.panel);
    assert_eq!(p["panelRecipe"], frozen::RECIPE);
    assert_eq!(p["panelBinding"], frozen_judge_binding(&draft).unwrap());
    assert_eq!(p["panel"], json!(open.panel));
    assert!(p.get("ordinaryPanelRecipe").is_none());
    let budget = service.judge_budget(&run, &version).await;
    let mut foreign = a.clone();
    foreign.configuration.model_id = "foreign".into();
    assert!(service
        .check_selector_dispatch(&run, &foreign, &version, budget.as_ref())
        .await
        .is_err());
    service
        .check_selector_dispatch(&run, a, &version, budget.as_ref())
        .await
        .unwrap();
    assert!(service
        .check_selector_dispatch(&run, a, &version, Some(&Ok(false)))
        .await
        .is_err());
    backend.judge_inventory.lock().unwrap()[1]
        .configuration
        .inventory_revision = Some("changed".into());
    assert!(!service.preview_run(&selector).await.unwrap().valid);
    assert!(service
        .check_selector_dispatch(&run, a, &version, budget.as_ref())
        .await
        .is_err());
    assert!(service.restart_unfinished_cells(&run).await.is_err());
    assert!(service
        .extend_run(&run.id, std::slice::from_ref(&objective), &[])
        .await
        .is_err());
    assert_eq!(service.store.run(&run.id).await.unwrap().attempts.len(), 1);
    backend.judge_inventory.lock().unwrap()[1].configuration = open.panel[1].clone();
    let extended = service
        .extend_run(&run.id, &[objective], &[])
        .await
        .unwrap();
    assert_eq!(extended.request.judge_policy, selector.judge_policy);
    assert_eq!(extended.attempts.len(), 2);
    assert_eq!(backend.calls.load(std::sync::atomic::Ordering::SeqCst), 0);
    dir.close().await;
}

fn settled_selector_batch() -> (BenchmarkVersion, Attempt, Vec<Configuration>) {
    let (v, mut a) = motion_candidate(true, 0);
    let d = &v.manifest;
    let seats = frozen::frozen(d, &[&a.configuration]).unwrap().unwrap();
    a.evaluations[0].details.as_mut().unwrap()["protocol"]["installedRendererRevision"] =
        json!("installed");
    for (seat, vote) in a.evaluations[1..].iter_mut().enumerate() {
        vote.details.as_mut().unwrap()["requestKey"] =
            json!(format!("benchmark:{}:judge:old-batch:{seat}", a.id));
    }
    frozen::validate_evidence(d, &a, i64::MAX).unwrap();
    (v, a, seats)
}

#[test]
fn selector_recovery_keeps_one_exact_batch_and_never_replays_a_paid_seat() {
    let (v, mut a, seats) = settled_selector_batch();
    let recover = |a: &Attempt| selector_judging::saved_batch(a, &v.manifest, &seats);
    assert!(recover(&a).is_err());
    a.evaluations.pop();
    a.outcome = Some("pending_review".into());
    let open = recover(&a).unwrap().unwrap();
    assert_eq!(
        seat_samples(&open.panel, 1, &open.asked),
        vec![(1, seats[1].clone())]
    );
    for field in ["panelBinding", "panelRecipe", "prompt", "renderer", "panel"] {
        let mut bad = a.clone();
        bad.evaluations[0].details.as_mut().unwrap()["protocol"][field] = Value::Null;
        assert!(recover(&bad).is_err(), "{field}");
    }
    let mut mixed = a.clone();
    mixed.evaluations.push(a.evaluations[0].clone());
    assert!(recover(&mixed).is_err());
    let mut paid = a.clone();
    paid.evaluations[1].provenance = "judge_failure".into();
    paid.evaluations[1].verdict = "abstained".into();
    paid.evaluations[1].score = None;
    paid.evaluations[1].details.as_mut().unwrap()["criteria"] = Value::Null;
    assert!(recover(&paid).is_err());
    let (ordinary, mut prior) = motion_candidate(false, 0);
    prior.evaluations.pop();
    assert!(selector_judging::saved_batch(&prior, &ordinary.manifest, &seats).is_err());
}

#[test]
fn mixed_or_unconfirmed_selector_receipts_neither_score_nor_authorize_a_retry() {
    let (version, attempt, seats) = settled_selector_batch();
    let draft = &version.manifest;
    for (field, bad) in [
        ("judgeBatchId", json!("other-batch")),
        ("sessionId", json!("")),
        ("usageComplete", json!(false)),
        ("inFlight", json!(true)),
    ] {
        let mut mixed = attempt.clone();
        mixed.evaluations[1].details.as_mut().unwrap()[field] = bad;
        assert_eq!(analysis::score(&mixed), None, "{field}");
        assert!(
            frozen::validate_evidence(draft, &mixed, i64::MAX).is_err(),
            "{field}"
        );
        mixed.evaluations.pop();
        mixed.outcome = Some("pending_review".into());
        assert!(
            selector_judging::saved_batch(&mixed, draft, &seats).is_err(),
            "{field}"
        );
    }
}
