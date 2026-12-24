//! Repository turns wait for room in a lane of their own, so a run's text
//! turns and panels go on beside them. Cases here are invented.
use super::super::tests::{request, setup};
use super::*;
use crate::services::benchmarks::runner::*;
use std::sync::atomic::Ordering;

const REPOSITORY: &str = "protected_repository";

/// A run of one text case and one repository case, `repetitions` of each.
/// The fake backend grades the repository answer against the reference, so
/// the case needs neither a repository nor the sandbox.
async fn mixed_run(s: &BenchmarkService, repetitions: u32) -> BenchmarkRun {
    let mut request = request(s).await;
    let mut draft = s
        .store
        .version(&request.version_ids[0])
        .await
        .unwrap()
        .manifest;
    draft.name = "Invented repository case".into();
    let definition = s.store.save_draft(None, None, draft).await.unwrap();
    let mut version = s.store.publish(&definition.id, 1).await.unwrap();
    version.manifest.evaluator.kind = super::super::super::repository::EVALUATOR.into();
    version.manifest.execution_profile = REPOSITORY.into();
    version.content_hash = fixtures::publish_blob(&s.store.root, &version.manifest)
        .await
        .unwrap();
    sqlx::query("UPDATE benchmark_versions SET manifest_json=?,content_hash=? WHERE id=?")
        .bind(serde_json::to_string(&version.manifest).unwrap())
        .bind(&version.content_hash)
        .bind(&version.id)
        .execute(&s.store.pool)
        .await
        .unwrap();
    request.version_ids.push(version.id);
    let mut configuration = request.configurations[0].clone();
    configuration.id = "fake-pass-repository".into();
    configuration.execution_profile = REPOSITORY.into();
    configuration.inventory_revision = None;
    request.configurations.push(configuration);
    request.repetitions = repetitions;
    request.max_executions = 2 * repetitions;
    s.start_run(request).await.unwrap()
}

fn phases(run: &BenchmarkRun, profile: &str) -> Vec<String> {
    run.attempts
        .iter()
        .filter(|a| a.configuration.execution_profile == profile)
        .map(|a| a.phase.clone())
        .collect()
}

#[tokio::test]
async fn text_turns_go_on_while_repository_turns_wait_for_room() {
    let (dir, s, backend) = setup().await;
    *backend.busy_profile.lock().unwrap() = Some(REPOSITORY.into());
    backend.hold_turns.store(true, Ordering::SeqCst);
    let run = mixed_run(&s, 3).await;
    let scope = s.store.root.display().to_string();
    // The repository case goes out first and is refused at once: nothing of
    // the run flies then, so nothing could end and wake a shared lane.
    let mut flights = tokio::task::JoinSet::new();
    let mut tried = std::collections::HashSet::new();
    s.fill(&mut flights, &mut tried).await.unwrap();
    assert_eq!(backend.resource_probes.load(Ordering::SeqCst), 4);
    assert_eq!(flights.len(), 3);
    assert!(!admission_window::remaining(&admission_window::repository_scope(&scope)).is_zero());
    backend.hold_turns.store(false, Ordering::SeqCst);
    while !flights.is_empty() {
        backend.turn_release.notify_waiters();
        let _ = tokio::time::timeout(Duration::from_millis(20), flights.join_next()).await;
    }
    let waiting = s.store.run(&run.id).await.unwrap();
    assert_eq!(waiting.state, "running");
    assert_eq!(phases(&waiting, "native_text"), ["terminal"; 3]);
    assert_eq!(phases(&waiting, REPOSITORY), ["pending"; 3]);
    // With room again the repository turns go out as well.
    *backend.busy_profile.lock().unwrap() = None;
    for _ in 0..4 {
        s.tick().await.unwrap();
    }
    let done = s.store.run(&run.id).await.unwrap();
    assert_eq!(done.state, "completed");
    assert_eq!(backend.calls.load(Ordering::SeqCst), 6);
    dir.close().await;
}

/// A restart parks only the lane whose cells saved a wait for room.
#[tokio::test]
async fn a_restart_parks_only_the_lane_that_waited() {
    let (dir, s, backend) = setup().await;
    let run = mixed_run(&s, 1).await;
    backend.turn_ms.store(1, Ordering::SeqCst);
    let mut waiting = run
        .attempts
        .iter()
        .find(|a| a.configuration.execution_profile == REPOSITORY)
        .unwrap()
        .clone();
    waiting.reason = Some("Waiting for local resources: invented".into());
    waiting.wait_until = Some(now() + 10_000);
    s.store.save_attempt(&waiting).await.unwrap();
    s.tick().await.unwrap();
    let scope = s.store.root.display().to_string();
    let after = s.store.run(&run.id).await.unwrap();
    assert_eq!(phases(&after, "native_text"), ["terminal"]);
    assert!(admission_window::remaining(&scope).is_zero());
    // The text turn's end freed the lane that waited, so it asked at once.
    s.tick().await.unwrap();
    assert_eq!(s.store.run(&run.id).await.unwrap().state, "completed");
    dir.close().await;
}
