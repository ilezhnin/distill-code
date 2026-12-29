//! Pay only synthetic turns, through the same score sheets, marker, saved
//! rendering, panel loop and SQLite receipts as a selector measurement.
use super::*;
use crate::services::benchmarks::{
    learned,
    runner::{
        tests::{publish, request, setup},
        FakeBackend,
    },
};
use std::sync::Mutex;

mod lifecycle;

struct ScriptedPanel<'a> {
    store: &'a Store,
    version: &'a BenchmarkVersion,
    attempt: &'a mut Attempt,
    batch: &'a str,
    pause_after_first: bool,
    sent: &'a Mutex<Vec<Configuration>>,
}

impl PanelJudges for ScriptedPanel<'_> {
    fn halted(&mut self) -> BoxFuture<'_, Result<bool>> {
        Box::pin(async move {
            Ok(self.pause_after_first && self.attempt.evaluations.iter().any(valid_vote))
        })
    }

    fn ask<'s>(
        &'s mut self,
        index: usize,
        judge: &'s Configuration,
    ) -> BoxFuture<'s, Result<JudgeAnswer>> {
        Box::pin(async move {
            let mut evidence =
                ordinary_judging::for_attempt(self.store, self.attempt, self.version).await?;
            assert!(matches!(evidence, JudgeEvidence::SelectorAttempt));
            self.sent.lock().unwrap().push(judge.clone());
            let key = format!("benchmark:{}:judge:{}:{index}", self.attempt.id, self.batch);
            let vote = judge_evaluation(
                self.store,
                self.attempt,
                self.version,
                judge,
                self.batch,
                &evidence,
                &Value::Null,
                self.attempt.output.as_deref(),
                &rubric_criteria(&self.version.manifest),
                JudgeCall {
                    id: format!("vote-{key}"),
                    session_id: format!("session-{key}"),
                    key,
                    runtime_revision: judge.inventory_revision.clone().unwrap(),
                    listed_name: None,
                    started: Instant::now(),
                    usage_complete: true,
                    provider_error: None,
                    reply: json!({"scores":{"quality":8}}).to_string(),
                    usage: TokenUsage {
                        input: Some(7),
                        output: Some(3),
                        cost: Some(0.01),
                        schema: "native".into(),
                        ..Default::default()
                    },
                    failure: None,
                },
            )
            .await;
            assert!(valid_vote(&vote));
            insert_judge_evaluation(self.attempt, self.batch, vote);
            evidence.save(self.store, self.attempt).await?;
            Ok(JudgeAnswer::Vote)
        })
    }
}

fn invented_panel(backend: &FakeBackend) -> (BenchmarkDraft, [Configuration; 2]) {
    let mut draft = crate::services::benchmarks::seeds::definitions()
        .into_iter()
        .find(|d| d.evaluator.kind == "rubric")
        .unwrap();
    draft.environment["judgeInput"] = json!("text");
    draft.environment["rubricCriteria"] = json!([{"id":"quality","weight":1}]);
    let seats = ["opus[1m]", "sonnet"].map(|model| Configuration {
        id: format!("invented:{model}"),
        provider_id: "claude-acp".into(),
        account_id: Some("invented-account".into()),
        model_id: model.into(),
        effort: Some("high".into()),
        fast_mode: Some(false),
        billing_mode: "subscription".into(),
        execution_profile: "native_text".into(),
        inventory_revision: Some("invented-runtime".into()),
        model_name: None,
    });
    draft.environment["judgePanel"] = json!({"recipe":frozen::RECIPE,"judges":seats});
    *backend.accounts_of.lock().unwrap() = vec!["invented-account".into()];
    *backend.judge_inventory.lock().unwrap() = seats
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
    (draft, seats)
}

#[tokio::test]
async fn frozen_attempt_receipts_keep_the_model_name_at_dispatch() {
    let (dir, service, backend) = setup().await;
    let (mut draft, mut seats) = invented_panel(&backend);
    seats[1].model_name = Some("Old name".into());
    for seat in &mut seats {
        let listing = json!({"models":[{"modelId":seat.model_id,"name":"At dispatch"}]});
        seat.inventory_revision =
            Some(text_inventory_revision("runtime", &listing, &seat.model_id));
    }
    draft.environment["judgePanel"]["judges"] = json!(seats);
    let version = publish(&service, draft).await;
    let draft = &version.manifest;
    let evidence = JudgeEvidence::Attempt;
    let mut attempt = crate::services::benchmarks::pending_attempt(
        "run",
        &version.id,
        &request(&service).await.configurations[0],
        0,
    );
    attempt.evaluations.push(Evaluation {
        id: "marker".into(),
        evaluator_revision: draft.evaluator.revision.clone(),
        verdict: "rendered".into(),
        score: None,
        reason: String::new(),
        created_at: now(),
        provenance: "render".into(),
        artifacts: vec![],
        judge: None,
        usage: None,
        details: Some(json!({"judgeBatchId":"batch","expectedJudges":seats.len(),
            "protocol":evidence.protocol(draft, &seats)})),
    });
    for (index, judge) in seats.iter().enumerate() {
        let vote = judge_evaluation(
            &service.store,
            &attempt,
            &version,
            judge,
            "batch",
            &evidence,
            &Value::Null,
            Some("Invented answer"),
            &rubric_criteria(draft),
            JudgeCall {
                id: format!("vote-{index}"),
                session_id: format!("session-{index}"),
                key: format!("turn-{index}"),
                runtime_revision: "runtime".into(),
                listed_name: Some("At dispatch".into()),
                started: Instant::now(),
                usage_complete: true,
                provider_error: None,
                reply: json!({"scores":{"quality":8}}).to_string(),
                usage: TokenUsage::default(),
                failure: None,
            },
        )
        .await;
        assert!(valid_vote(&vote));
        attempt.evaluations.push(vote);
    }
    attempt.outcome = Some("judged".into());
    attempt.finished_at = Some(now());
    frozen::validate_evidence(draft, &attempt, now()).unwrap();
    attempt.evaluations[1].details.as_mut().unwrap()["runtimeModelName"] = json!("Changed");
    assert!(frozen::validate_evidence(draft, &attempt, now()).is_err());
    dir.close().await;
}

#[tokio::test]
async fn selector_votes_resume_once_then_enter_training_and_held_out() {
    let (dir, service, backend) = setup().await;
    let store = &service.store;
    let mut plan = request(&service).await;
    let (mut draft, seats) = invented_panel(&backend);
    let sent = Mutex::default();
    plan.version_ids.clear();
    plan.repetitions = 3;
    plan.timeout_seconds = draft.limits.timeout_seconds;
    plan.max_executions = 288;
    plan.judge_policy = Some(JudgePolicy::FrozenWhenDeclared);
    plan.configurations.push(Configuration {
        id: "fake-fail".into(),
        model_id: "fake-fail".into(),
        ..plan.configurations[0].clone()
    });
    for i in 0..16 {
        draft.split = if i < 8 { "train" } else { "held_out" }.into();
        draft.task_family = format!("invented-task-{i}");
        draft.environment["splitGroup"] = json!(draft.task_family);
        draft.prompt = format!("Write an invented description of item {i}.");
        draft.name = format!("Invented description {i}");
        plan.version_ids
            .push(publish(&service, draft.clone()).await.id);
    }
    let preview = service.preview_run(&plan).await.unwrap();
    assert!(preview.valid, "{:?}", preview.issues);
    assert_eq!(preview.execution_count, 288);
    let run = service.start_run(plan).await.unwrap();
    assert_eq!(run.attempts.len(), 96);
    for (i, mut a) in run.attempts.iter().cloned().enumerate() {
        let version = store.version(&a.version_id).await.unwrap();
        let draft = &version.manifest;
        selector_judging::before_prompt(backend.as_ref(), store, &a, &version)
            .await
            .unwrap();
        a.observed = Some(a.configuration.clone());
        a.phase = AWAITING_JUDGES.into();
        a.output = Some("Invented answer".into());
        a.evidence_hash = Some(fixtures::seal(&store.root, &a, &json!([])).await.unwrap());
        a.started_at = Some(now());
        a.finished_at = Some(now());
        a.duration_ms = Some(10);
        let mut evidence = ordinary_judging::for_attempt(store, &a, &version)
            .await
            .unwrap();
        assert!(matches!(evidence, JudgeEvidence::SelectorAttempt));
        let panel = frozen::frozen(draft, &[&a.configuration]).unwrap().unwrap();
        let document = judge_document(draft, a.output.as_ref().unwrap()).unwrap();
        NativeBackend::save_batch(
            store,
            &mut a,
            &version,
            &mut evidence,
            panel,
            &[],
            document.into_bytes(),
            None,
        )
        .await
        .unwrap();
        for pause in [i == 0, false] {
            a = store.attempt(&a.id).await.unwrap();
            let open = selector_judging::recover(backend.as_ref(), store, &a, draft)
                .await
                .unwrap()
                .unwrap();
            assert_eq!(
                saved_rendering(&open, draft).await.unwrap(),
                b"Invented answer"
            );
            let due = seat_samples(&open.panel, 1, &open.asked);
            let (end, votes) = ask_panel(
                &due,
                open.expected,
                open.asked.len(),
                &mut ScriptedPanel {
                    store,
                    version: &version,
                    attempt: &mut a,
                    batch: &open.id,
                    pause_after_first: pause,
                    sent: &sent,
                },
            )
            .await
            .unwrap();
            if !pause {
                assert_eq!((end, votes), (PanelEnd::Asked, 2));
                break;
            }
            assert_eq!((end, votes), (PanelEnd::Stopped, 1));
            a.phase = "terminal".into();
            store.save_attempt(&a).await.unwrap();
            backend.judge_inventory.lock().unwrap()[1]
                .configuration
                .account_id = Some("foreign".into());
            assert!(service
                .restart_unfinished_cells(&store.run(&run.id).await.unwrap())
                .await
                .is_err());
            assert!(
                selector_judging::recover(backend.as_ref(), store, &a, draft)
                    .await
                    .is_err()
            );
            assert_eq!(store.usage_ledger().await.unwrap().len(), 1);
            backend.judge_inventory.lock().unwrap()[1].configuration = seats[1].clone();
            assert!(service
                .restart_unfinished_cells(&store.run(&run.id).await.unwrap())
                .await
                .unwrap());
            assert_eq!(store.attempt(&a.id).await.unwrap().phase, AWAITING_JUDGES);
        }
        a.phase = "terminal".into();
        a.outcome = Some("judged".into());
        store.save_attempt(&a).await.unwrap();
        let saved = store.attempt(&a.id).await.unwrap();
        assert_eq!(saved.evaluations.len(), 3);
        frozen::validate_evidence(draft, &saved, now()).unwrap();
        assert!(
            selector_judging::recover(backend.as_ref(), store, &saved, draft)
                .await
                .is_err()
        );
    }
    let paid = store.usage_ledger().await.unwrap();
    assert_eq!(sent.into_inner().unwrap().len(), 192);
    assert_eq!(paid.len(), 192);
    assert_eq!(
        paid.iter()
            .map(|p| &p.session_id)
            .collect::<std::collections::HashSet<_>>()
            .len(),
        192
    );
    learned::certify::tests::check_saved_votes(
        service.load_query_data().await.unwrap(),
        &draft.work_class_id,
        now(),
    );
    dir.close().await;
}
