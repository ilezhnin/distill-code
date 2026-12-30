//! Explicit additions to a saved matrix, without ticking the engine.
use super::tests::{saved, service};
use super::*;
use crate::services::benchmarks::runner::ExecutionBackend;
use futures_util::future::BoxFuture;
use serde_json::json;

/// A fixed catalogue for the pinned judges. The candidate uses the same
/// fake inventory as the other planning tests.
struct Panel(Vec<Configuration>);

impl ExecutionBackend for Panel {
    fn unsupported(&self, _: &Configuration, _: &BenchmarkDraft) -> Option<String> {
        None
    }

    fn accounts<'a>(&'a self, _: &'a str, _: bool) -> BoxFuture<'a, Result<Vec<String>>> {
        Box::pin(async { Ok(vec!["invented-account".into()]) })
    }

    fn inventory<'a>(
        &'a self,
        provider: &'a str,
        account: Option<&'a str>,
        _: bool,
    ) -> BoxFuture<'a, Result<Vec<InventoryModel>>> {
        Box::pin(async move {
            if provider == "fake" {
                return runner::FakeBackend::default()
                    .inventory(provider, account, false)
                    .await;
            }
            Ok(self
                .0
                .iter()
                .filter(|c| c.provider_id == provider && c.account_id.as_deref() == account)
                .map(|c| InventoryModel {
                    configuration: c.clone(),
                    name: c.model_id.clone(),
                    efforts: vec!["high".into()],
                    supports_fast_mode: false,
                    available: true,
                    reason: None,
                })
                .collect())
        })
    }

    fn execute<'a>(
        &'a self,
        _: &'a Store,
        _: Attempt,
        _: BenchmarkVersion,
        _: u32,
        _: tokio::sync::watch::Receiver<bool>,
    ) -> BoxFuture<'a, Result<Attempt>> {
        panic!("Planning must not dispatch a candidate")
    }
}

async fn publish(s: &BenchmarkService, draft: BenchmarkDraft) -> String {
    let definition = s.store.save_draft(None, None, draft).await.unwrap();
    s.store.publish(&definition.id, 1).await.unwrap().id
}

async fn rubric(s: &mut Arc<BenchmarkService>) -> String {
    let seats: Vec<_> = ["opus[1m]", "sonnet"]
        .into_iter()
        .map(|model| Configuration {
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
        })
        .collect();
    let mut draft = seeds::definitions()
        .into_iter()
        .find(|d| d.evaluator.kind == "rubric")
        .unwrap();
    draft.environment["judgeInput"] = json!("text");
    draft.environment["judgePanel"] = json!({"recipe":judge_panel::RECIPE,"judges":seats});
    draft.environment["rubricCriteria"] = json!([{"id":"quality","weight":1.0}]);
    Arc::get_mut(s).unwrap().backend = Arc::new(Panel(seats));
    publish(s, draft).await
}

#[tokio::test]
async fn an_exactly_budgeted_rubric_can_add_an_objective_once() {
    for policy in [None, Some(JudgePolicy::FrozenWhenDeclared)] {
        let (dir, mut s, mut request) = service().await;
        let objective = std::mem::replace(&mut request.version_ids, vec![rubric(&mut s).await]);
        request.judge_policy = policy;
        request.max_executions = 3;
        assert_eq!(s.preview_run(&request).await.unwrap().execution_count, 3);
        let run = s.start_run(request).await.unwrap();
        let grown = s.extend_run(&run.id, &objective, &[]).await.unwrap();
        assert_eq!(grown.request.judge_policy, policy);
        assert_eq!(grown.request.max_executions, 4);
        assert_eq!(grown.attempts.len(), 2);
        let before = saved(&s, &run.id).await;
        s.extend_run(&run.id, &objective, &[]).await.unwrap();
        assert_eq!(saved(&s, &run.id).await, before);

        let mut cancelled = grown
            .attempts
            .into_iter()
            .find(|a| a.version_id == objective[0])
            .unwrap();
        cancelled.phase = "terminal".into();
        cancelled.outcome = Some("cancelled".into());
        s.store.save_attempt(&cancelled).await.unwrap();
        s.store.set_run_state(&run.id, "paused").await.unwrap();
        let resumed = s.control(&run.id, "resume").await.unwrap();
        assert_eq!(resumed.request.max_executions, 4);
        assert_eq!(resumed.request.judge_policy, policy);
        assert_eq!(resumed.attempts.len(), 3);
        dir.close().await;
    }
}

#[tokio::test]
async fn adding_a_panel_and_a_profile_counts_only_the_new_matching_cells() {
    let (dir, mut s, mut request) = service().await;
    let judged = rubric(&mut s).await;
    // A repository manifest for planning alone, without a sandbox publication.
    let repository = publish(&s, seeds::definitions().remove(0)).await;
    sqlx::query("UPDATE benchmark_versions SET manifest_json=json_set(manifest_json,'$.evaluator.kind',?,'$.executionProfile','protected_repository'),content_hash='invented-repository' WHERE id=?")
        .bind(repository::EVALUATOR).bind(&repository).execute(&s.store.pool).await.unwrap();
    let profile = Configuration {
        id: "fake-repository".into(),
        execution_profile: "protected_repository".into(),
        inventory_revision: None,
        ..request.configurations[0].clone()
    };
    request.repetitions = 3;
    request.max_executions = 3;
    request.judge_policy = Some(JudgePolicy::FrozenWhenDeclared);
    let run = s.start_run(request).await.unwrap();
    let additions = [judged.clone(), repository.clone(), judged];
    let before = saved(&s, &run.id).await;
    assert_eq!(
        s.extend_run(&run.id, &additions, &[])
            .await
            .unwrap_err()
            .code,
        "validation"
    );
    assert_eq!(saved(&s, &run.id).await, before);

    let joining = std::slice::from_ref(&profile);
    let grown = s.extend_run(&run.id, &additions, joining).await.unwrap();
    // Each repetition needs the original objective, a candidate and two
    // declared judges, and one repository candidate.
    assert_eq!(grown.request.max_executions, 3 * (1 + 3 + 1));
    assert_eq!(grown.attempts.len(), 9);
    assert!(grown
        .attempts
        .iter()
        .all(|a| (a.version_id == repository) == (a.configuration.id == profile.id)));
    let before = saved(&s, &run.id).await;
    s.extend_run(&run.id, &additions, joining).await.unwrap();
    assert_eq!(saved(&s, &run.id).await, before);
    let snapshots = s.store.decision_snapshots().await.unwrap();
    assert_eq!(snapshots.len(), 3);
    for snapshot in snapshots
        .iter()
        .filter(|snap| additions.contains(&snap.version_id))
    {
        assert_eq!(snapshot.request.max_executions, 15);
        assert_eq!(snapshot.request.version_ids, grown.request.version_ids);
    }
    dir.close().await;
}

#[tokio::test]
async fn refused_or_rolled_back_extensions_leave_no_allowance_or_cells() {
    let (dir, mut s, mut request) = service().await;
    let added = [rubric(&mut s).await];
    request.repetitions = 2;
    request.max_executions = 2;
    request.judge_policy = Some(JudgePolicy::FrozenWhenDeclared);
    let run = s.start_run(request).await.unwrap();
    let before = saved(&s, &run.id).await;
    let catalog = std::mem::replace(
        &mut Arc::get_mut(&mut s).unwrap().backend,
        Arc::new(runner::FakeBackend::default()),
    );
    assert_eq!(
        s.extend_run(&run.id, &added, &[]).await.unwrap_err().code,
        "invalid_judge_panel"
    );
    assert_eq!(saved(&s, &run.id).await, before);
    Arc::get_mut(&mut s).unwrap().backend = catalog;
    sqlx::query("CREATE TRIGGER refuse_second BEFORE INSERT ON attempts WHEN NEW.repetition=1 BEGIN SELECT RAISE(ABORT,'invented failure'); END")
        .execute(&s.store.pool).await.unwrap();
    let error = s.extend_run(&run.id, &added, &[]).await.unwrap_err();
    assert!(error.message.contains("invented failure"), "{error:?}");
    assert_eq!(saved(&s, &run.id).await, before);
    assert_eq!(s.store.decision_snapshots().await.unwrap().len(), 1);
    sqlx::query("DROP TRIGGER refuse_second")
        .execute(&s.store.pool)
        .await
        .unwrap();
    let grown = s.extend_run(&run.id, &added, &[]).await.unwrap();
    assert_eq!(grown.request.max_executions, 8);
    assert_eq!(grown.attempts.len(), 4);
    dir.close().await;
}

#[tokio::test]
async fn extending_cannot_overflow_or_repair_a_short_saved_budget() {
    let (dir, s, mut request) = service().await;
    let added = [publish(&s, seeds::definitions().remove(0)).await];
    request.judge_policy = Some(JudgePolicy::FrozenWhenDeclared);
    request.max_executions = u32::MAX;
    let run = s.start_run(request).await.unwrap();
    let mut plan = run.request;
    for max in [u32::MAX, 0] {
        plan.max_executions = max;
        s.store.set_run_request(&run.id, &plan).await.unwrap();
        let before = saved(&s, &run.id).await;
        assert_eq!(
            s.extend_run(&run.id, &added, &[]).await.unwrap_err().code,
            "validation"
        );
        assert_eq!(saved(&s, &run.id).await, before);
    }
    dir.close().await;
}

#[tokio::test]
async fn audit_native_01_extension_counts_sampled_rubrics_and_checks_overflow() {
    let (dir, s, mut request) = service().await;
    let mut draft = seeds::definitions()
        .into_iter()
        .find(|d| d.evaluator.kind == "rubric")
        .unwrap();
    draft.environment["judgeSamples"] = json!(3);
    let added = publish(&s, draft).await;
    request.max_executions = 1;
    let run = s.start_run(request.clone()).await.unwrap();
    let grown = s.extend_run(&run.id, &[added], &[]).await.unwrap();
    assert_eq!(grown.request.max_executions, 11);
    let mut overflow = grown.request;
    overflow.repetitions = u32::MAX;
    assert!(s.planned_executions(&overflow).await.is_err());
    dir.close().await;
}
