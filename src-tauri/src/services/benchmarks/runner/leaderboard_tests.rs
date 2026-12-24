//! The leaderboard, the tests' statistics and the comparison of the selector
//! with fixed models Benchmarks opens with: read at once as they were last
//! counted, and counted again only after a change.
use super::tests::{drain, request, setup};
use super::*;
use crate::services::benchmarks::{seeds, selector};
use tokio::sync::Notify;

/// One test with every repetition it requires, passed.
async fn measured(s: &Arc<BenchmarkService>) -> BenchmarkRun {
    let mut req = request(s).await;
    req.repetitions = 3;
    req.max_executions = 3;
    let run = s.start_run(req).await.unwrap();
    drain(s, &run.id).await
}
/// Fails a run's attempts, whatever their checks recorded, without the event
/// every write commits: only a report that reads the ledger again shows it.
async fn fail_unannounced(s: &BenchmarkService, run: &BenchmarkRun) {
    sqlx::query(
        "UPDATE attempts SET data_json=json_set(data_json,'$.outcome','budget_reached')
         WHERE run_id=?",
    )
    .bind(&run.id)
    .execute(&s.store.pool)
    .await
    .unwrap();
}
fn price(id: &str) -> CatalogEntry {
    serde_json::from_value(json!({"id":id,"kind":"model","providerId":"invented-provider","needle":"invented-model","inputPerMillion":3.0,"outputPerMillion":15.0,"effectiveFrom":1,"checkedAt":1,"source":"https://example.test","createdAt":1})).unwrap()
}
fn passed(report: &LeaderboardReport) -> u32 {
    report.models[0].row.passed
}
fn text(value: &impl serde::Serialize) -> String {
    serde_json::to_string(value).unwrap()
}

#[tokio::test]
async fn the_leaderboard_is_counted_again_only_after_a_change() {
    let (dir, s, _) = setup().await;
    let run = measured(&s).await;
    assert!(s.stored_leaderboard(&[]).await.unwrap().is_none());
    assert!(s.stored_case_stats().await.unwrap().is_none());
    let counted = s.leaderboard(vec![]).await.unwrap();
    let stats = s.case_stats().await.unwrap();
    assert_eq!((passed(&counted), stats[0].passed), (1, 1));

    // Nothing was committed: neither reads the ledger again.
    fail_unannounced(&s, &run).await;
    assert_eq!(text(&s.leaderboard(vec![]).await.unwrap()), text(&counted));
    assert_eq!(s.case_stats().await.unwrap(), stats);

    // A price is part of every score. After it both are counted again, and
    // until then the last count still shows.
    s.store
        .save_catalog_entry(&price("invented"))
        .await
        .unwrap();
    let stored = s.stored_leaderboard(&[]).await.unwrap().unwrap();
    assert_eq!(text(&stored), text(&counted));
    assert_eq!(s.stored_case_stats().await.unwrap().unwrap(), stats);
    assert_eq!(passed(&s.leaderboard(vec![]).await.unwrap()), 0);
    assert_eq!(s.case_stats().await.unwrap()[0].passed, 0);
    let stored = s.stored_leaderboard(&[]).await.unwrap().unwrap();
    assert_eq!(passed(&stored), 0);
    assert_eq!(s.stored_case_stats().await.unwrap().unwrap()[0].passed, 0);
    dir.close().await;
}

#[tokio::test]
async fn a_comparison_is_kept_for_the_models_it_asked_about() {
    let (dir, s, _) = setup().await;
    let mut req = request(&s).await;
    let mut draft = seeds::definitions().remove(0);
    draft.split = "held_out".into();
    draft.task_family = "invented-held-out-family".into();
    req.timeout_seconds = draft.limits.timeout_seconds;
    let held_out = s.store.save_draft(None, None, draft).await.unwrap();
    req.version_ids = vec![s.store.publish(&held_out.id, 1).await.unwrap().id];
    req.repetitions = 3;
    req.max_executions = 3;
    let run = s.start_run(req).await.unwrap();
    let run = drain(&s, &run.id).await;
    let ask = |effort: Option<&str>| {
        let configuration = Configuration {
            effort: effort.map(Into::into),
            inventory_revision: None,
            ..run.request.configurations[0].clone()
        };
        vec![selector::HarnessQuery {
            work_class_id: held_out.draft.work_class_id.clone(),
            candidates: vec![RoutingCandidate {
                configuration,
                available: true,
                reason: None,
            }],
            weights: None,
            prior: vec![],
            min_cases: None,
        }]
    };
    let best = |reports: &[selector::HarnessReport]| {
        let best = reports[0]
            .policies
            .iter()
            .find(|p| p.policy == "best_fixed");
        best.map(|policy| policy.mean_reward)
    };
    assert!(s
        .stored_selector_harness(&ask(None))
        .await
        .unwrap()
        .is_none());
    let counted = s.selector_harness(ask(None)).await.unwrap();
    assert_eq!(best(&counted), Some(1.0));

    // Nothing was committed, so the ledger is read again only for another
    // question, which never shows this one's answer.
    fail_unannounced(&s, &run).await;
    assert_eq!(s.selector_harness(ask(None)).await.unwrap(), counted);
    assert!(s
        .stored_selector_harness(&ask(Some("high")))
        .await
        .unwrap()
        .is_none());
    let other = s.selector_harness(ask(Some("high"))).await.unwrap();
    assert_eq!(best(&other), None);

    s.store
        .save_catalog_entry(&price("invented"))
        .await
        .unwrap();
    let stored = s.stored_selector_harness(&ask(None)).await.unwrap();
    assert_eq!(stored, Some(counted));
    let current = s.selector_harness(ask(None)).await.unwrap();
    assert_eq!(best(&current), Some(0.0));

    // A question the service refuses is an error each time, never a report.
    let mut refused = ask(None);
    refused[0].work_class_id = "no-such-class".into();
    assert!(s.selector_harness(refused.clone()).await.is_err());
    assert!(s.stored_selector_harness(&refused).await.unwrap().is_none());
    dir.close().await;
}

#[tokio::test]
async fn a_start_shows_the_stored_leaderboard_and_counts_it_again() {
    let (dir, s, backend) = setup().await;
    let run = measured(&s).await;
    let counted = s.leaderboard(vec![]).await.unwrap();
    let stats = s.case_stats().await.unwrap();
    s.store.write_reports().await.unwrap();

    // The next process opens the same folder.
    let store = Store::open(dir.path()).await.unwrap();
    dir.register(&store.pool);
    let next = BenchmarkService {
        store,
        backend,
        wake: Notify::new(),
        active: Default::default(),
        queries: Default::default(),
        app: None,
    };
    let stored = next.stored_leaderboard(&[]).await.unwrap().unwrap();
    assert_eq!(text(&stored), text(&counted));
    assert_eq!(next.stored_case_stats().await.unwrap().unwrap(), stats);
    let row = next
        .leaderboard_row(&[], &stored.models[0].key)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(row.attempt_ids.len(), 3);

    // The build before may have counted differently, so the first count reads
    // the ledger although nothing was committed since.
    fail_unannounced(&next, &run).await;
    assert_eq!(passed(&next.leaderboard(vec![]).await.unwrap()), 0);
    assert_eq!(next.case_stats().await.unwrap()[0].passed, 0);
    dir.close().await;
}

#[tokio::test]
async fn a_list_leaves_the_evidence_to_the_opened_model() {
    let (dir, s, _) = setup().await;
    measured(&s).await;
    let mut full = analysis::leaderboard(&s.query_data().await.unwrap(), &ResultQuery::default());
    let key = full.models[0].key.clone();
    let listed = s.leaderboard(vec![]).await.unwrap();
    assert!(listed.models[0].row.attempt_ids.is_empty());
    let row = s.leaderboard_row(&[], &key).await.unwrap().unwrap();
    assert_eq!(row.attempt_ids.len(), 3);
    assert_eq!(text(&row), text(&full.models[0].row));
    assert!(s
        .leaderboard_row(&[], "no such model")
        .await
        .unwrap()
        .is_none());
    // The list says everything else about every row.
    for row in &mut full.rows {
        row.leave_out_evidence();
    }
    for model in &mut full.models {
        model.row.leave_out_evidence();
    }
    assert_eq!(text(&listed), text(&full));
    dir.close().await;
}

#[tokio::test]
async fn a_leaderboard_without_some_judges_is_kept_apart() {
    let (dir, s, _) = setup().await;
    measured(&s).await;
    let (vendor, model) = ("sameVendor".to_string(), "ownModel".to_string());
    s.leaderboard(vec![vendor.clone(), model.clone()])
        .await
        .unwrap();
    assert!(s.stored_leaderboard(&[]).await.unwrap().is_none());
    assert!(s
        .stored_leaderboard(std::slice::from_ref(&vendor))
        .await
        .unwrap()
        .is_none());
    // The marks name one leaderboard in any order.
    assert!(s
        .stored_leaderboard(&[model, vendor])
        .await
        .unwrap()
        .is_some());
    dir.close().await;
}
