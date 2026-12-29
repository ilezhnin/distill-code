//! A lost bridge leaves a paid receipt, but no answer for the panel.
use super::*;

impl Trial {
    pub(super) async fn finish(&self) -> BenchmarkRun {
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                self.tick().await;
                let run = self.service.store.run(&self.run.id).await.unwrap();
                if run.state != "running" {
                    assert_eq!(run.state, "completed");
                    return run;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("the replacement must settle")
    }

    async fn check_replacement(&self, run: &BenchmarkRun, calls: u64) {
        assert_eq!(self.provider.fake.calls.load(SeqCst), calls);
        assert_eq!(*self.provider.sent.lock().unwrap(), self.seats);
        assert_eq!(run.request.max_executions, self.run.request.max_executions);
        let original = self.rubric().await;
        assert!(analysis::is_superseded(&original));
        assert_eq!(original.usage.input, Some(7));
        assert!(original.host_run_id.is_some() && original.evidence_hash.is_some());
        assert_eq!(original.output.as_deref(), Some(""));
        assert!(original.evaluations.is_empty());
        let mut current = run
            .attempts
            .iter()
            .filter(|a| a.version_id == original.version_id && !analysis::is_superseded(a));
        let replacement = current.next().unwrap();
        assert!(current.next().is_none());
        assert_ne!(replacement.id, original.id);
        assert_eq!(replacement.repetition, original.repetition);
        assert_eq!(replacement.configuration, original.configuration);
        let done = self.service.store.attempt(&replacement.id).await.unwrap();
        assert_eq!(done.outcome.as_deref(), Some("judged"));
        assert_eq!(analysis::score(&done), Some(0.8));
        assert_eq!(done.evaluations.iter().filter(|e| valid_vote(e)).count(), 2);
        frozen::validate_evidence(&self.version.manifest, &done, now()).unwrap();
    }

    // Stop after the provider receipt is saved and before the scheduler
    // can replace it. The run is still marked running at process exit.
    pub(super) async fn failed_turn(&self) -> Attempt {
        self.failed_attempt(self.rubric().await).await
    }

    async fn failed_attempt(&self, mut a: Attempt) -> Attempt {
        self.provider
            .fake
            .infrastructure_turn_failures
            .store(1, SeqCst);
        a.started_at = Some(now());
        let mut failed = self
            .provider
            .execute(
                &self.service.store,
                a,
                self.version.clone(),
                self.run.request.timeout_seconds,
                watch::channel(false).1,
            )
            .await
            .unwrap();
        assert_eq!(failed.outcome.as_deref(), Some("infrastructure_failure"));
        failed.phase = "terminal".into();
        failed
    }
}

#[tokio::test]
async fn exhausted_repetitions_do_not_consume_retries_of_a_new_chain() {
    // Three old failures used to suppress the next live retry. Four
    // suppressed even the replacement owed when the app stopped.
    for exhausted in [3, 4, 5] {
        let mut t = Trial::start(false).await;
        let s = &t.service;
        let mut plan = t.run.request.clone();
        plan.request_key = format!("invented-retries-{exhausted}");
        plan.repetitions = exhausted + 1;
        plan.max_executions = 3 * plan.repetitions;
        s.store.set_run_state(&t.run.id, "cancelled").await.unwrap();
        t.run = s.start_run(plan).await.unwrap();
        let live = t.run.attempts.last().unwrap();
        let mut old = Vec::new();
        for row in &t.run.attempts {
            let mut failed = t
                .failed_attempt(s.store.attempt(&row.id).await.unwrap())
                .await;
            // Seed the final receipt of each old chain like a recovered run.
            if row.id != live.id {
                failed.infrastructure_retries = 2;
            }
            s.store.save_attempt(&failed).await.unwrap();
            old.push(failed);
        }
        let calls = u64::from(exhausted) + 1;
        t.check_calls(calls, &[]).await;
        s.store.recover().await.unwrap();
        let start = now();
        t.take_up().await;
        let end = now();
        let resumed = s.store.run(&t.run.id).await.unwrap();
        assert_eq!(resumed.attempts.len(), old.len() + 1);
        let pending = resumed
            .attempts
            .iter()
            .find(|a| a.phase == "pending")
            .unwrap();
        assert_eq!(pending.repetition, live.repetition);
        assert_eq!(pending.infrastructure_retries, 1);
        assert!((start + 20..=end + 20).contains(&pending.wait_until.unwrap()));
        // A second real failure still has its last automatic retry.
        t.provider
            .fake
            .infrastructure_turn_failures
            .store(1, SeqCst);
        let done = t.finish().await;
        assert_eq!(done.attempts.len(), old.len() + 2);
        assert_eq!(done.request.max_executions, t.run.request.max_executions);
        for a in &old {
            let saved = s.store.attempt(&a.id).await.unwrap();
            assert_eq!(generation(&saved), generation(a));
            assert_eq!(saved.infrastructure_retries, a.infrastructure_retries);
            assert_eq!(saved.phase, "terminal");
            assert_eq!(saved.usage.input, Some(7));
            assert!(saved.evaluations.is_empty());
            if a.id == live.id {
                assert!(analysis::is_superseded(&saved));
            } else {
                assert_eq!(saved.outcome.as_deref(), Some("infrastructure_failure"));
            }
        }
        let second = s.store.attempt(&pending.id).await.unwrap();
        assert!(analysis::is_superseded(&second));
        assert_eq!(second.usage.input, Some(7));
        assert!(second.host_run_id.is_some() && second.evidence_hash.is_some());
        assert!(second.evaluations.is_empty());
        let last = done
            .attempts
            .iter()
            .find(|a| a.repetition == live.repetition && !analysis::is_superseded(a))
            .unwrap();
        assert_eq!(last.infrastructure_retries, 2);
        t.check_panel(&last.id, calls + 2, false).await;
        t.dir.close().await;
    }
}

#[tokio::test]
async fn explicit_resume_starts_exactly_one_more_bounded_chain() {
    let t = Trial::start(false).await;
    t.provider
        .fake
        .infrastructure_turn_failures
        .store(7, SeqCst);
    let before = t.finish().await;
    assert_eq!(before.attempts.len(), 3);
    assert_eq!(t.provider.fake.calls.load(SeqCst), 3);
    assert!(t.provider.sent.lock().unwrap().is_empty());
    t.service.control(&before.id, "resume").await.unwrap();
    let after = t.finish().await;
    t.tick().await;
    assert_eq!(after.attempts.len(), 6);
    assert_eq!(t.provider.fake.calls.load(SeqCst), 6);
    assert!(t.provider.sent.lock().unwrap().is_empty());
    for (i, a) in after.attempts.iter().enumerate() {
        assert_eq!(a.phase, "terminal");
        assert_eq!(a.infrastructure_retries, (i % 3) as u32);
        assert_eq!(a.usage.input, Some(7));
        assert!(a.evidence_hash.is_some() && a.host_run_id.is_some());
        assert!(a.evaluations.is_empty());
        assert_eq!(analysis::is_superseded(a), i < 5);
        if i < 3 {
            assert_eq!(generation(a), generation(&before.attempts[i]));
        }
    }
    assert_eq!(
        after.attempts[5].outcome.as_deref(),
        Some("infrastructure_failure")
    );
    t.dir.close().await;
}

#[tokio::test]
async fn a_confirmed_failure_replaces_each_candidate_once_and_pays_one_panel() {
    let t = Trial::start(true).await;
    t.provider
        .fake
        .infrastructure_turn_failures
        .store(2, SeqCst);
    let run = t.finish().await;
    assert!(run
        .attempts
        .iter()
        .any(|a| a.version_id == t.objective && a.outcome.as_deref() == Some("pass")));
    t.check_replacement(&run, 4).await;
    assert_eq!(run.attempts.len(), 4);
    assert!(run
        .attempts
        .iter()
        .filter(|a| !analysis::is_superseded(a))
        .all(|a| a.infrastructure_retries == 1));
    assert!(t.service.control(&run.id, "resume").await.is_err());
    t.tick().await;
    t.check_replacement(&run, 4).await;
    t.dir.close().await;
}

#[tokio::test]
async fn two_replacements_exhaust_automatic_retries_until_explicit_resume() {
    let t = Trial::start(false).await;
    t.provider
        .fake
        .infrastructure_turn_failures
        .store(3, SeqCst);
    let run = t.finish().await;
    assert_eq!(t.provider.fake.calls.load(SeqCst), 3);
    assert!(t.provider.sent.lock().unwrap().is_empty());
    assert_eq!(run.attempts.len(), 3);
    for (n, a) in run.attempts.iter().enumerate() {
        assert_eq!(a.infrastructure_retries, n as u32);
        assert_eq!(a.usage.input, Some(7));
        assert!(a.evidence_hash.is_some() && a.host_run_id.is_some());
        assert!(a.evaluations.is_empty());
        assert_eq!(analysis::is_superseded(a), n < 2);
    }
    assert_eq!(
        run.attempts[2].outcome.as_deref(),
        Some("infrastructure_failure")
    );
    t.service.control(&run.id, "resume").await.unwrap();
    let resumed = t.finish().await;
    assert_eq!(resumed.attempts.len(), 4);
    t.check_replacement(&resumed, 4).await;
    t.dir.close().await;
}

#[tokio::test]
async fn resume_of_a_completed_run_keeps_the_failure_and_finishes_the_cell() {
    let t = Trial::start(false).await;
    let a = t.failed_turn().await;
    t.service.store.save_attempt(&a).await.unwrap();
    t.service
        .store
        .set_run_state(&t.run.id, "completed")
        .await
        .unwrap();
    t.service.control(&t.run.id, "resume").await.unwrap();
    let run = t.finish().await;
    assert_eq!(run.attempts.len(), 2);
    assert_eq!(generation(&t.rubric().await), generation(&a));
    t.check_replacement(&run, 2).await;
    t.dir.close().await;
}

#[tokio::test]
async fn automatic_take_up_counts_the_lost_turn_against_the_retry_limit() {
    for retries in [0, 2] {
        let t = Trial::start(false).await;
        let mut a = t.failed_turn().await;
        a.infrastructure_retries = retries;
        t.service.store.save_attempt(&a).await.unwrap();
        let before = t.rubric().await;
        t.service.store.recover().await.unwrap();
        t.take_up().await;
        let run = t.finish().await;
        assert_eq!(generation(&t.rubric().await), generation(&a));
        if retries == 0 {
            t.check_replacement(&run, 2).await;
            assert_eq!(run.attempts[1].infrastructure_retries, 1);
        } else {
            t.check_calls(1, &[]).await;
            assert_eq!(json!(t.rubric().await), json!(before));
        }
        t.dir.close().await;
    }
}

#[tokio::test]
async fn a_forbidden_retry_never_replaces_a_confirmed_failure() {
    let t = Trial::start(false).await;
    let mut request = t.run.request.clone();
    request.execution_limits = Some(RunExecutionLimits {
        retry_policy: RunRetryPolicy::None,
        dispatch_not_after_ms: None,
    });
    t.service
        .store
        .set_run_request(&t.run.id, &request)
        .await
        .unwrap();
    t.provider
        .fake
        .infrastructure_turn_failures
        .store(1, SeqCst);
    let run = t.finish().await;
    let before = t.rubric().await;
    assert_eq!(before.outcome.as_deref(), Some("infrastructure_failure"));
    assert_eq!(
        t.service.control(&run.id, "resume").await.unwrap_err().code,
        "retry_forbidden"
    );
    t.check_calls(1, &[]).await;
    assert_eq!(generation(&t.rubric().await), generation(&before));
    t.dir.close().await;
}

#[tokio::test]
async fn resume_never_replaces_a_held_incomplete_or_mismatched_turn() {
    for case in [
        "held",
        "missing_host",
        "broken_seal",
        "mismatched_output",
        "sealed_answer",
    ] {
        let t = Trial::start(true).await;
        let mut a = t.failed_turn().await;
        match case {
            "held" => {
                selector_judging::hold(&mut a, &BenchmarkError::new("evidence_mismatch", "review"))
            }
            "missing_host" => a.host_run_id = None,
            "broken_seal" => a.evidence_hash = Some("0".repeat(64)),
            "mismatched_output" => a.output = Some("Different from the seal".into()),
            "sealed_answer" => {
                a.output = Some("Invented answer".into());
                a.evidence_hash = Some(
                    fixtures::seal(&t.service.store.root, &a, &json!([]))
                        .await
                        .unwrap(),
                );
                a.output = None;
            }
            _ => unreachable!(),
        }
        t.service.store.save_attempt(&a).await.unwrap();
        t.service.store.recover().await.unwrap();
        t.service.control(&t.run.id, "resume").await.unwrap();
        t.tick().await;
        t.tick().await;
        assert_eq!(
            t.service.store.run_state(&t.run.id).await.unwrap(),
            "needs_attention"
        );
        t.check_calls(2, &[]).await;
        let saved = t.rubric().await;
        assert_eq!(generation(&saved), generation(&a), "{case}");
        assert!(selector_judging::held(&saved), "{case}");
        t.dir.close().await;
    }
}
