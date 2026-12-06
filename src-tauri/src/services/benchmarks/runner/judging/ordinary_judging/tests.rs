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
    attempt.version_id = version.id;
    assert!(for_attempt(&store, &attempt).await.unwrap());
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
    assert!(!for_attempt(&store, &attempt).await.unwrap());
    attempt.run_id = "unknown-run".into();
    assert!(for_attempt(&store, &attempt).await.is_err());
    dir.close().await;
}
