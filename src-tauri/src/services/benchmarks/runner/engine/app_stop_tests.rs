//! Runs the app itself stopped, by its close or its end, go on at its next
//! start; a run the operator stopped, and one the app may not judge, does not.
use super::super::tests::{drain, expire_saved_waits, request, setup};
use super::*;
use crate::services::benchmarks::runner::*;
use crate::services::benchmarks::service::take_up::Look;
use std::sync::atomic::Ordering;

const MINUTE: i64 = 60_000;

/// A run whose first test the process's end cut off mid-turn, after the
/// recovery of the next start.
async fn cut_off(s: &Arc<BenchmarkService>) -> BenchmarkRun {
    let run = s.start_run(request(s).await).await.unwrap();
    let mut flying = s.store.attempt(&run.attempts[0].id).await.unwrap();
    flying.phase = "running".into();
    s.store.save_attempt(&flying).await.unwrap();
    s.store.recover().await.unwrap();
    let left = s.store.run(&run.id).await.unwrap();
    assert_eq!(left.state, "needs_attention");
    left
}

fn pending(run: &BenchmarkRun) -> usize {
    run.attempts.iter().filter(|a| a.phase == "pending").count()
}

#[tokio::test]
async fn a_run_the_ended_app_left_running_goes_on_and_measures_its_lost_test_again() {
    let (dir, s, backend) = setup().await;
    let run = cut_off(&s).await;
    // An account that waits for its usage limit is not asked again, as a
    // Resume would, for no test of the run.
    let mut spent = s.store.attempt(&run.attempts[1].id).await.unwrap();
    spent.reason = Some(json!({"data": {"kind": QUOTA_WAIT}}).to_string());
    spent.wait_until = Some(now() + 60 * MINUTE);
    s.store.save_attempt(&spent).await.unwrap();
    // The lost test has to settle as lost before it may be measured again.
    assert_eq!(s.take_up(&run.id).await.unwrap(), Look::Settles);
    s.tick().await.unwrap();
    assert_eq!(backend.calls.load(Ordering::SeqCst), 0);
    assert_eq!(s.take_up(&run.id).await.unwrap(), Look::TakenUp);
    let going = s.store.run(&run.id).await.unwrap();
    assert_eq!(going.state, "running");
    assert_eq!(pending(&going), 2);
    let kept = s.store.attempt(&spent.id).await.unwrap();
    assert_eq!(kept.wait_until, spent.wait_until);
    s.tick().await.unwrap();
    assert_eq!(backend.calls.load(Ordering::SeqCst), 0);
    // The limit resets.
    expire_saved_waits(&s, &run.id).await;
    assert!(end_holds(&run.id, None));
    let done = drain(&s, &run.id).await;
    assert_eq!(backend.calls.load(Ordering::SeqCst), 2);
    assert_eq!(
        done.attempts
            .iter()
            .filter(|a| analysis::is_measured(a))
            .count(),
        2
    );
    // Nothing is owed any more.
    s.store.recover().await.unwrap();
    assert!(s.store.app_stopped_runs().await.unwrap().is_empty());
    dir.close().await;
}

#[tokio::test]
async fn a_run_parked_for_the_app_s_close_goes_on_at_the_next_start() {
    let (dir, s, backend) = setup().await;
    let run = s.start_run(request(&s).await).await.unwrap();
    assert!(s.store.park_run(&run.id).await.unwrap());
    assert_eq!(s.store.run_state(&run.id).await.unwrap(), "pausing");
    // Its turns finished before the app closed.
    s.tick().await.unwrap();
    assert_eq!(s.store.run_state(&run.id).await.unwrap(), "paused");
    // A second try to close parks nothing twice.
    assert!(!s.store.park_run(&run.id).await.unwrap());
    s.store.recover().await.unwrap();
    s.clone().take_up_app_stopped_runs().await;
    assert_eq!(s.store.run_state(&run.id).await.unwrap(), "running");
    drain(&s, &run.id).await;
    assert_eq!(backend.calls.load(Ordering::SeqCst), 2);
    dir.close().await;
}

#[tokio::test]
async fn a_run_the_operator_stopped_never_goes_on_by_itself() {
    // Paused and settled; paused with the pause cut short by the app's end;
    // parked for a close, then paused or cancelled by the operator.
    for (parked, action, settled) in [
        (false, "pause", true),
        (false, "pause", false),
        (true, "pause", true),
        (true, "cancel", true),
    ] {
        let (dir, s, backend) = setup().await;
        let run = s.start_run(request(&s).await).await.unwrap();
        if parked {
            assert!(s.store.park_run(&run.id).await.unwrap());
        }
        s.control(&run.id, action).await.unwrap();
        if settled {
            s.tick().await.unwrap();
        }
        s.store.recover().await.unwrap();
        let stopped = s.store.run_state(&run.id).await.unwrap();
        assert_ne!(stopped, "running", "{parked} {action} {settled}");
        s.clone().take_up_app_stopped_runs().await;
        s.tick().await.unwrap();
        assert_eq!(s.store.run_state(&run.id).await.unwrap(), stopped);
        assert_eq!(backend.calls.load(Ordering::SeqCst), 0);
        dir.close().await;
    }
}

#[tokio::test]
async fn a_run_that_stopped_for_the_operator_stays_stopped_through_a_restart() {
    let (dir, s, _) = setup().await;
    let run = s.start_run(request(&s).await).await.unwrap();
    assert!(s.store.park_run(&run.id).await.unwrap());
    // The last turn of the parked run ended in a refusal only they can lift.
    s.store
        .set_run_state(&run.id, "needs_attention")
        .await
        .unwrap();
    s.store.recover().await.unwrap();
    assert!(s.store.app_stopped_runs().await.unwrap().is_empty());
    dir.close().await;
}

#[tokio::test]
async fn an_updated_runtime_leaves_the_run_to_a_resume() {
    let (dir, s, backend) = setup().await;
    let run = s.start_run(request(&s).await).await.unwrap();
    s.store.recover().await.unwrap();
    *backend.inventory_revision.lock().unwrap() = Some("fake-v2".into());
    let Look::Left(why) = s.take_up(&run.id).await.unwrap() else {
        panic!("only a Resume adopts an updated runtime");
    };
    assert!(why.contains("runtime was updated"), "{why}");
    let left = s.store.run(&run.id).await.unwrap();
    assert_eq!(left.state, "needs_attention");
    assert_eq!(
        left.request.configurations[0].inventory_revision.as_deref(),
        Some("fake-v1")
    );
    // Nor does a later start of the app, until the operator resumes it.
    s.store.recover().await.unwrap();
    assert!(s.store.app_stopped_runs().await.unwrap().is_empty());
    let resumed = s.control(&run.id, "resume").await.unwrap();
    assert_eq!(resumed.state, "running");
    dir.close().await;
}

#[tokio::test]
async fn a_run_that_may_not_try_again_or_is_over_waits_for_the_operator() {
    let (dir, s, _) = setup().await;
    let mut bounded = request(&s).await;
    bounded.execution_limits = Some(RunExecutionLimits {
        retry_policy: RunRetryPolicy::None,
        dispatch_not_after_ms: None,
    });
    let mut late = bounded.clone();
    late.request_key = "late-key".into();
    late.execution_limits = None;
    let bounded = s.start_run(bounded).await.unwrap();
    let late = s.start_run(late).await.unwrap();
    s.store.recover().await.unwrap();
    sqlx::query("UPDATE run_plans SET created_at=? WHERE id=?")
        .bind(now() - analysis::RUN_WINDOW_MS - MINUTE)
        .bind(&late.id)
        .execute(&s.store.pool)
        .await
        .unwrap();
    for (id, reason) in [(&bounded.id, "no further try"), (&late.id, "is over")] {
        let Look::Left(why) = s.take_up(id).await.unwrap() else {
            panic!("{reason}: the run is the operator's");
        };
        assert!(why.contains(reason), "{why}");
        assert_eq!(s.store.run_state(id).await.unwrap(), "needs_attention");
    }
    dir.close().await;
}

/// The hours the app was away are not the run's: neither the first tick of
/// the next start nor the taking up finds its window closed.
#[tokio::test]
async fn the_time_the_app_was_away_leaves_the_run_s_window_alone() {
    const HOUR: i64 = 60 * MINUTE;
    for parked in [true, false] {
        for updated in [false, true] {
            let (dir, s, backend) = setup().await;
            let run = s.start_run(request(&s).await).await.unwrap();
            // Started 22 hours ago, and the app went away 10 hours ago.
            sqlx::query("UPDATE run_plans SET created_at=? WHERE id=?")
                .bind(now() - 22 * HOUR)
                .bind(&run.id)
                .execute(&s.store.pool)
                .await
                .unwrap();
            if parked {
                assert!(s.store.park_run(&run.id).await.unwrap());
            }
            s.store.beat(now() - 10 * HOUR).await.unwrap();
            s.store.recover().await.unwrap();
            if updated {
                *backend.inventory_revision.lock().unwrap() = Some("fake-v2".into());
            }
            let left = |run: &BenchmarkRun| (analysis::window_closes(run) - now()) / HOUR;
            s.tick().await.unwrap();
            let stopped = s.store.run(&run.id).await.unwrap();
            assert_eq!(stopped.state, "needs_attention", "{parked} {updated}");
            assert_eq!(left(&stopped), 11, "{parked} {updated}");
            let taken = s.take_up(&run.id).await.unwrap() == Look::TakenUp;
            assert_eq!(taken, !updated);
            // Left for the operator, the run's hours count again.
            let after = s.store.run(&run.id).await.unwrap();
            assert!(after.paused_since.is_none());
            assert_eq!(left(&after), 11, "{parked} {updated}");
            dir.close().await;
        }
    }
}

/// A run that ends the app as soon as it goes on would end it at every start.
#[tokio::test]
async fn a_run_that_ended_the_app_soon_after_it_was_taken_up_waits_for_a_resume() {
    for (lived, again) in [(9 * MINUTE, false), (11 * MINUTE, true)] {
        let (dir, s, _) = setup().await;
        let run = s.start_run(request(&s).await).await.unwrap();
        s.store.recover().await.unwrap();
        assert_eq!(s.take_up(&run.id).await.unwrap(), Look::TakenUp);
        s.store.beat(now() + lived).await.unwrap();
        s.store.recover().await.unwrap();
        let listed = s.store.app_stopped_runs().await.unwrap();
        assert_eq!(listed == [run.id.clone()], again, "{lived}");
        // An operator's Resume is a fresh start.
        if !again {
            s.control(&run.id, "resume").await.unwrap();
            s.store.recover().await.unwrap();
            assert_eq!(s.store.app_stopped_runs().await.unwrap(), [run.id]);
        }
        dir.close().await;
    }
}

#[tokio::test]
async fn a_start_that_cannot_check_the_runtime_yet_tries_again() {
    let (dir, s, backend) = setup().await;
    let run = s.start_run(request(&s).await).await.unwrap();
    s.store.recover().await.unwrap();
    *backend.inventory_revision.lock().unwrap() = Some("unread".into());
    backend.stale_policy_check.store(true, Ordering::SeqCst);
    backend.failing_policy_renewal.store(true, Ordering::SeqCst);
    let starting = tokio::spawn(s.clone().take_up_app_stopped_runs());
    while backend.policy_renewals.load(Ordering::SeqCst) == 0 {
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    // The sandbox came up, and its check shows the runtime of before.
    *backend.inventory_revision.lock().unwrap() = None;
    backend
        .failing_policy_renewal
        .store(false, Ordering::SeqCst);
    starting.await.unwrap();
    assert_eq!(s.store.run_state(&run.id).await.unwrap(), "running");
    dir.close().await;
}

#[tokio::test]
async fn a_start_that_never_can_leaves_the_run_for_the_next_one() {
    let (dir, s, backend) = setup().await;
    let run = s.start_run(request(&s).await).await.unwrap();
    s.store.recover().await.unwrap();
    *backend.inventory_revision.lock().unwrap() = Some("unread".into());
    backend.stale_policy_check.store(true, Ordering::SeqCst);
    backend.failing_policy_renewal.store(true, Ordering::SeqCst);
    s.clone().take_up_app_stopped_runs().await;
    assert_eq!(backend.policy_renewals.load(Ordering::SeqCst), 7);
    // Until then its hours count again, as for any run that waits.
    let left = s.store.run(&run.id).await.unwrap();
    assert_eq!(left.state, "needs_attention");
    assert!(left.paused_since.is_none());
    assert_eq!(s.store.app_stopped_runs().await.unwrap(), [run.id]);
    dir.close().await;
}

/// An app that closes lives on until its turns are over. It takes no run up
/// meanwhile, whenever the close began: the next start does.
#[tokio::test]
async fn an_app_that_closes_leaves_the_runs_to_its_next_start() {
    let (dir, s, backend) = setup().await;
    let run = s.start_run(request(&s).await).await.unwrap();
    s.store.recover().await.unwrap();
    // It begins while the runtime is checked, and once the run already moves:
    // that move waits here for another write to the database.
    let mut write = s.store.pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
    sqlx::query("UPDATE run_plans SET revision=revision+1")
        .execute(&mut *write)
        .await
        .unwrap();
    let taking_up = tokio::spawn({
        let (s, id) = (s.clone(), run.id.clone());
        async move { s.take_up(&id).await.unwrap() }
    });
    tokio::time::sleep(Duration::from_millis(300)).await;
    s.store.begin_closing();
    write.commit().await.unwrap();
    let Look::Left(why) = taking_up.await.unwrap() else {
        panic!("the app closes");
    };
    assert!(why.contains("next start"), "{why}");
    assert_ne!(s.store.run_state(&run.id).await.unwrap(), "running");
    // Nor does a look that comes later.
    s.clone().take_up_app_stopped_runs().await;
    assert_ne!(s.store.run_state(&run.id).await.unwrap(), "running");
    s.tick().await.unwrap();
    assert_eq!(backend.calls.load(Ordering::SeqCst), 0);
    s.store.recover().await.unwrap();
    assert_eq!(s.store.app_stopped_runs().await.unwrap(), [run.id]);
    dir.close().await;
}

/// A build from before the app kept such a list resumes the run and later
/// pauses it on the operator's word: that pause is not the app's.
#[tokio::test]
async fn a_run_an_older_build_resumed_is_no_longer_the_app_s() {
    let (dir, s, _) = setup().await;
    let run = s.start_run(request(&s).await).await.unwrap();
    assert!(s.store.park_run(&run.id).await.unwrap());
    for state in ["paused", "running", "paused"] {
        sqlx::query("UPDATE run_plans SET state=? WHERE id=?")
            .bind(state)
            .bind(&run.id)
            .execute(&s.store.pool)
            .await
            .unwrap();
    }
    s.store.recover().await.unwrap();
    assert!(s.store.app_stopped_runs().await.unwrap().is_empty());
    dir.close().await;
}

/// The operator presses Resume while the app takes the run up: the lost test
/// is queued once, and neither fails.
#[tokio::test]
async fn a_resume_beside_the_app_s_own_queues_a_lost_test_once() {
    for delay in [0, 5, 20] {
        let (dir, s, backend) = setup().await;
        let run = cut_off(&s).await;
        s.tick().await.unwrap();
        backend.inventory_delay_ms.store(delay, Ordering::SeqCst);
        let (resumed, taken) = tokio::join!(s.control(&run.id, "resume"), s.take_up(&run.id));
        assert_eq!(resumed.unwrap().state, "running", "{delay}");
        assert_ne!(taken.unwrap(), Look::Settles, "{delay}");
        let going = s.store.run(&run.id).await.unwrap();
        assert_eq!(going.state, "running");
        assert_eq!(pending(&going), 2, "{delay}");
        drain(&s, &run.id).await;
        assert_eq!(backend.calls.load(Ordering::SeqCst), 2, "{delay}");
        dir.close().await;
    }
}
