//! A usage limit that ends before the date its refusal named: the operator
//! claimed a reset, or the provider refilled the window. A run that goes on
//! takes the account up again on the word of a newer usage read. Accounts,
//! limits and reads here are invented.
use super::super::tests::{deep_request, serial_request, setup};
use super::*;
use crate::services::benchmarks::runner::*;
use crate::services::benchmarks::service::take_up::Look;
use std::sync::atomic::Ordering;

/// Sets the read every account shows from now on.
fn read(backend: &FakeBackend, share: f64, read_at: i64) {
    *backend.usage_read.lock().unwrap() = Some((share, read_at));
}

async fn ticks(service: &Arc<BenchmarkService>, count: usize) {
    for _ in 0..count {
        tokio::time::timeout(Duration::from_secs(20), service.tick())
            .await
            .expect("a tick must not wait for a usage reset")
            .unwrap();
    }
}

/// The only account refuses with a reset a minute ahead. A read that shows
/// room again ends the wait at once; an older one, or one that still shows
/// a spent window, does not.
#[tokio::test]
async fn a_claimed_reset_ends_the_wait_of_a_running_run() {
    let (dir, s, backend) = setup().await;
    *backend.accounts_of.lock().unwrap() = vec!["isolated".into()];
    *backend.spent_accounts.lock().unwrap() = vec!["isolated".into()];
    let before = now();
    read(&backend, 100.0, before - 1);
    let run = s.start_run(serial_request(&s).await).await.unwrap();
    ticks(&s, 2).await;
    let held = s.store.run(&run.id).await.unwrap();
    assert_eq!(held.state, "running");
    assert!(held.attempts.iter().all(|a| a.phase == "pending"));
    // The provider takes turns again, and nobody told the run: the last read
    // is from before the refusal, the next one lags and shows a rest.
    backend.spent_accounts.lock().unwrap().clear();
    ticks(&s, 1).await;
    read(&backend, REFILLED_SHARE - 1.0, now() + 1);
    ticks(&s, 1).await;
    assert_eq!(backend.calls.load(Ordering::SeqCst), 0);
    let held = s.store.run(&run.id).await.unwrap();
    assert!(held.attempts.iter().any(|a| a.wait_until > Some(now())));
    // The read after the claimed reset.
    read(&backend, 100.0, now() + 1);
    ticks(&s, 3).await;
    let done = s.store.run(&run.id).await.unwrap();
    assert_eq!(done.state, "completed");
    assert!(done
        .attempts
        .iter()
        .all(|a| a.phase == "terminal" && a.wait_until.is_none()));
    assert_eq!(backend.calls.load(Ordering::SeqCst), 2);
    assert!(!exhausted(&run.id, "isolated"));
    dir.close().await;
}

/// Tests moved to the provider's other account go back to the one the run
/// asked for as soon as it has room, not only once the other one is spent.
#[tokio::test]
async fn a_refilled_account_gets_its_tests_back_while_the_run_goes_on() {
    let (dir, s, backend) = setup().await;
    *backend.accounts_of.lock().unwrap() = vec!["isolated".into(), "second".into()];
    *backend.spent_accounts.lock().unwrap() = vec!["isolated".into()];
    backend.hold_turns.store(true, Ordering::SeqCst);
    let mut request = deep_request(&s, "fake").await;
    request.parallelism = Some(1);
    let run = s.start_run(request).await.unwrap();
    let ticking = tokio::spawn({
        let s = s.clone();
        async move {
            loop {
                s.tick().await.unwrap();
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        }
    });
    let flying = |count: u64| {
        let (s, backend, id) = (s.clone(), backend.clone(), run.id.clone());
        async move {
            let bound = std::time::Instant::now() + Duration::from_secs(10);
            while backend.calls.load(Ordering::SeqCst) < count
                || backend.in_flight.load(Ordering::SeqCst) < 1
            {
                assert!(
                    std::time::Instant::now() < bound,
                    "turn {count} never flew: {:?}",
                    s.store.run(&id).await.unwrap().attempts
                );
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        }
    };
    let accounts = |run: &BenchmarkRun| {
        let mut started: Vec<_> = run
            .attempts
            .iter()
            .filter(|a| a.started_at.is_some())
            .map(|a| (a.started_at, a.configuration.account_id.clone().unwrap()))
            .collect();
        started.sort();
        started.into_iter().map(|(_, a)| a).collect::<Vec<_>>()
    };
    flying(1).await;
    assert_eq!(
        accounts(&s.store.run(&run.id).await.unwrap()),
        ["second"],
        "the spent account hands its test over"
    );
    // The operator claims a reset while the other account's turn flies.
    backend.spent_accounts.lock().unwrap().clear();
    read(&backend, 100.0, now() + 1);
    tokio::time::sleep(Duration::from_millis(5)).await;
    backend.turn_release.notify_one();
    flying(2).await;
    assert_eq!(
        accounts(&s.store.run(&run.id).await.unwrap()),
        ["second", "isolated"]
    );
    ticking.abort();
    dir.close().await;
}

/// A pass over the queue asks once where the tests of a spent account go,
/// however many of them wait.
#[tokio::test]
async fn a_spent_accounts_tests_find_their_other_account_with_one_question() {
    let (dir, s, backend) = setup().await;
    *backend.accounts_of.lock().unwrap() = vec!["isolated".into(), "second".into()];
    let mut request = deep_request(&s, "fake").await;
    request.parallelism = Some(2);
    let run = s.start_run(request).await.unwrap();
    exhaust(&run.id, "isolated", now() + 3_600_000);
    let (mut flights, mut tried) = Default::default();
    let asked = backend.account_asks.load(Ordering::SeqCst);
    s.fill(&mut flights, &mut tried).await.unwrap();
    assert_eq!(backend.account_asks.load(Ordering::SeqCst), asked + 1);
    assert_eq!(flights.len(), 2);
    let started = s.store.run(&run.id).await.unwrap().attempts;
    let started: Vec<_> = started.iter().filter(|a| a.phase != "pending").collect();
    assert_eq!(started.len(), 2);
    for a in started {
        assert_eq!(a.configuration.account_id.as_deref(), Some("second"));
    }
    while flights.join_next().await.is_some() {}
    dir.close().await;
}

/// Reads that show room while the provider keeps refusing do not describe
/// its limit: each time the run asks later, and after a few times no more.
#[tokio::test]
async fn an_account_that_refuses_whatever_its_reads_show_is_asked_ever_less() {
    let (dir, s, _) = setup().await;
    let run = s.start_run(serial_request(&s).await).await.unwrap();
    let configuration = run.attempts[0].configuration.clone();
    let scope = quota_scope(&configuration);
    let refusal = || learned::of(&run.id, |run| run.refusals.get(&scope).cloned());
    let room = |read_at| crate::services::provider_account_status::Headroom {
        share: 80.0,
        read_at,
    };
    let mut pauses = Vec::new();
    for _ in 0..REFILL_TRIES + 2 {
        refused_on_usage(&run.id, &configuration, "{\"message\":\"usage limit\"}");
        let known = refusal().unwrap();
        // A read from before the refusal says nothing, however long ago.
        assert!(!refilled(
            &known,
            room(known.at),
            known.at + QUOTA_WAIT_LIMIT_MS
        ));
        pauses.push((0..=QUOTA_WAIT_LIMIT_MS / QUOTA_RETRY_MS).find(|waited| {
            refilled(
                &known,
                room(known.at + 1),
                known.at + waited * QUOTA_RETRY_MS,
            )
        }));
        learned::of(&run.id, |run| {
            run.refusals.get_mut(&scope).unwrap().taken_up += 1
        });
    }
    assert_eq!(
        pauses,
        [Some(0), Some(1), Some(2), Some(4), None, None],
        "pauses in steps of the quota retry"
    );
    // A turn that lands there makes the reads count again. Another model's
    // turn says nothing about the limit that refused this one.
    let mut other = configuration.clone();
    other.model_id = "invented-other-model".into();
    served_on_usage(&run.id, &other);
    assert_ne!(refusal().unwrap().taken_up, 0);
    served_on_usage(&run.id, &configuration);
    assert_eq!(refusal().unwrap().taken_up, 0);
    dir.close().await;
}

/// An account left for the operator because its limit resets too late comes
/// back with its usage; one left for another reason, or refused for a cause
/// no reset lifts, does not.
#[tokio::test]
async fn only_an_account_left_for_its_usage_comes_back_with_it() {
    let (dir, s, backend) = setup().await;
    let run = s.start_run(serial_request(&s).await).await.unwrap();
    let configuration = run.attempts[0].configuration.clone();
    let scope = quota_scope(&configuration);
    let weekly = json!({"message":"You've reached your weekly usage limit."}).to_string();
    let lapsed = json!({"message":"Insufficient balance or no resource package."}).to_string();
    let left = || left_for_operator(&run.attempts[0]);
    let take_up = || async {
        read(&backend, 100.0, now() + 1);
        s.take_up_refilled_accounts(run.clone()).await.unwrap();
    };
    refused_on_usage(&run.id, &configuration, &weekly);
    assert_eq!(
        quota_plan(&run.id, &scope, &weekly, now()),
        QuotaPlan::LeaveForOperator
    );
    assert!(left());
    take_up().await;
    assert!(!left());

    refused_on_usage(&run.id, &configuration, &lapsed);
    quota_plan(&run.id, &scope, &lapsed, now());
    take_up().await;
    assert!(left(), "no usage reset lifts an empty balance");

    // Its runtime would not start: a usage limit a turn still in flight there
    // reports afterwards does not make usage the reason.
    refused_on_usage(&run.id, &configuration, &weekly);
    take_up().await;
    assert!(left());

    // Nor does a limit that refused the run before its runtime failed.
    forget_quota_waits(&run.id);
    refused_on_usage(&run.id, &configuration, &weekly);
    leave_for_operator(&run.id, &scope);
    take_up().await;
    assert!(left());
    dir.close().await;
}

/// A wait the run brings along through a restart of the app ends as early as
/// one that began in this app: the saved wait says which account refused.
#[tokio::test]
async fn a_claimed_reset_ends_a_wait_from_before_a_restart() {
    let (dir, s, backend) = setup().await;
    *backend.accounts_of.lock().unwrap() = vec!["isolated".into()];
    *backend.spent_accounts.lock().unwrap() = vec!["isolated".into()];
    let run = s.start_run(serial_request(&s).await).await.unwrap();
    ticks(&s, 2).await;
    // The app ends, and with it all the run had learned.
    s.store.recover().await.unwrap();
    learned::forget(&run.id);
    backend.spent_accounts.lock().unwrap().clear();
    assert_eq!(s.take_up(&run.id).await.unwrap(), Look::TakenUp);
    assert!(exhausted(&run.id, "isolated"));
    ticks(&s, 1).await;
    assert_eq!(backend.calls.load(Ordering::SeqCst), 0);
    read(&backend, 100.0, now() + 1);
    ticks(&s, 3).await;
    let done = s.store.run(&run.id).await.unwrap();
    assert_eq!(done.state, "completed");
    assert_eq!(backend.calls.load(Ordering::SeqCst), 2);
    dir.close().await;
}

/// The wait of a panel does not say whose limit it is, so after a restart
/// the panel asks for its seats again, unless it is at work already.
#[tokio::test]
async fn a_panel_asks_for_its_seats_again_after_a_restart() {
    let (dir, s, _) = setup().await;
    let run = s.start_run(serial_request(&s).await).await.unwrap();
    let mut waiting = run.attempts[0].clone();
    waiting.phase = AWAITING_JUDGES.into();
    waiting.outcome = Some("pending_review".into());
    waiting.reason = Some(JUDGE_QUOTA_REASON.into());
    waiting.wait_until = Some(now() + 3_600_000);
    s.store.save_attempt(&waiting).await.unwrap();
    let run = s.store.run(&run.id).await.unwrap();
    let wait = || async { s.store.attempt(&waiting.id).await.unwrap().wait_until };
    let lock = crate::services::benchmarks::evaluation_lock(&waiting.id);
    let at_work = lock.lock().await;
    keep_usage_waits(&s.store, &run).await.unwrap();
    assert_eq!(wait().await, waiting.wait_until);
    drop(at_work);
    keep_usage_waits(&s.store, &run).await.unwrap();
    assert_eq!(wait().await, None);
    dir.close().await;
}

/// A panel short of a judge whose limit ran out asks for its seats again
/// once that account is refilled.
#[tokio::test]
async fn a_refilled_judge_account_ends_the_wait_of_its_panels() {
    let (dir, s, backend) = setup().await;
    let run = s.start_run(serial_request(&s).await).await.unwrap();
    let mut judge = run.attempts[0].configuration.clone();
    judge.provider_id = "invented-judges".into();
    judge.account_id = Some("invented-judge".into());
    let spent = json!({"data":{"kind":QUOTA_WAIT,"dispatchStarted":false,
        "nextReset":now() + 3_600_000}});
    assert!(exhaust_judge_on_quota(
        &run.id,
        "invented-judge",
        &spent,
        None
    ));
    refused_on_usage(&run.id, &judge, &spent.to_string());
    let mut waiting = run.attempts[0].clone();
    waiting.phase = AWAITING_JUDGES.into();
    waiting.outcome = Some("pending_review".into());
    waiting.reason = Some(JUDGE_QUOTA_REASON.into());
    waiting.wait_until = Some(now() + 3_600_000);
    s.store.save_attempt(&waiting).await.unwrap();
    // A wait of another kind is nothing a refilled account ends.
    let mut other = run.attempts[1].clone();
    other.reason = Some("Refused before any answer; tried again. invented".into());
    other.wait_until = Some(now() + 3_600_000);
    s.store.save_attempt(&other).await.unwrap();
    read(&backend, 100.0, now() + 1);
    let current = s.store.run(&run.id).await.unwrap();
    let after = s.take_up_refilled_accounts(current).await.unwrap();
    let wait = |id: &str| {
        after
            .attempts
            .iter()
            .find(|a| a.id == id)
            .unwrap()
            .wait_until
    };
    assert_eq!(wait(&waiting.id), None);
    assert_eq!(wait(&other.id), other.wait_until);
    assert_eq!(exhausted_until(&run.id, "invented-judge"), None);
    dir.close().await;
}
