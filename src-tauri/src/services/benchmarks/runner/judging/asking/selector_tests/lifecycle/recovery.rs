//! Recovery uses the persisted receipt, including any spend before a lost turn.
use super::*;

pub(super) const PARTIAL: &str = "The first half of an inv";

impl Trial {
    pub(super) async fn check_panel(&self, id: &str, calls: u64, ordinary: bool) {
        assert_eq!(self.provider.fake.calls.load(SeqCst), calls);
        let a = self.service.store.attempt(id).await.unwrap();
        assert_eq!(a.phase, "terminal");
        assert_eq!(a.wait_until, None);
        assert_eq!(a.usage.input, Some(10));
        assert_eq!(a.usage.output, Some(5));
        assert!(a.output.is_some() && a.evidence_hash.is_some());
        if ordinary {
            // FakeBackend records a panel call without inventing a verdict.
            assert_eq!(self.provider.fake.judges.load(SeqCst), 1);
            assert_eq!(*self.provider.fake.judged_attempts.lock().unwrap(), [id]);
            assert!(self.provider.sent.lock().unwrap().is_empty());
            assert_eq!(a.outcome.as_deref(), Some("pending_review"));
            return;
        }
        assert_eq!(self.provider.fake.judges.load(SeqCst), 0);
        assert_eq!(*self.provider.sent.lock().unwrap(), self.seats);
        assert_eq!(a.outcome.as_deref(), Some("judged"));
        assert_eq!(analysis::score(&a), Some(0.8));
        frozen::validate_evidence(&self.version.manifest, &a, now()).unwrap();
        let ledger = self.service.store.usage_ledger().await.unwrap();
        let votes: Vec<_> = a.evaluations.iter().filter(|e| valid_vote(e)).collect();
        assert_eq!(votes.len(), 2);
        for vote in votes {
            let cost = ledger.iter().find(|p| p.attempt_id == vote.id).unwrap();
            assert_eq!(cost.input_tokens, Some(7));
            assert_eq!(cost.output_tokens, Some(3));
            assert_eq!(cost.cost_usd, Some(0.01));
        }
    }

    async fn sealed(&self, a: &Attempt) -> Value {
        fixtures::sealed_record(
            &self.service.store.root,
            &a.run_id,
            &a.id,
            a.session_id.as_deref(),
            a.evidence_hash.as_deref().unwrap(),
        )
        .await
        .unwrap()
    }

    async fn check_partial(&self) {
        let a = self.rubric().await;
        assert!(analysis::is_superseded(&a));
        assert_eq!(a.phase, "terminal");
        assert_eq!(a.output.as_deref(), Some(PARTIAL));
        assert_eq!(a.host_run_id, Some(format!("failed-turn-{}", a.id)));
        assert_eq!(a.session_id, Some(format!("failed-session-{}", a.id)));
        assert!(a.evaluations.is_empty());
        assert_eq!(analysis::score(&a), None);
        let seal = self.sealed(&a).await;
        assert_eq!(seal["output"], PARTIAL);
        assert_eq!(seal["usage"], json!(a.usage));
        let ledger = self.service.store.usage_ledger().await.unwrap();
        let cost = ledger.iter().find(|p| p.attempt_id == a.id).unwrap();
        assert_eq!(cost.input_tokens, Some(7));
        assert_eq!(cost.output_tokens, Some(4));
        assert_eq!(cost.cost_usd, Some(0.03));
        assert_eq!(cost.session_id, a.session_id.unwrap());
    }
}

#[tokio::test]
async fn a_sealed_bridge_failure_after_partial_text_gets_one_replacement() {
    let t = Trial::start(false).await;
    t.provider.partial.store(true, SeqCst);
    t.provider
        .fake
        .infrastructure_turn_failures
        .store(1, SeqCst);
    let run = t.finish().await;
    assert_eq!(run.attempts.len(), 2);
    t.check_partial().await;
    let fresh = run
        .attempts
        .iter()
        .find(|a| !analysis::is_superseded(a))
        .unwrap();
    assert_eq!(fresh.infrastructure_retries, 1);
    assert_eq!(fresh.repetition, t.run.attempts[0].repetition);
    t.check_panel(&fresh.id, 2, false).await;
    assert!(t.service.control(&run.id, "resume").await.is_err());
    t.tick().await;
    t.check_panel(&fresh.id, 2, false).await;
    t.dir.close().await;
}

#[tokio::test]
async fn restart_rechecks_a_partial_failure_against_its_seal() {
    for automatic in [false, true] {
        let t = Trial::start(false).await;
        t.provider.partial.store(true, SeqCst);
        let original = t.failed_turn().await;
        t.service.store.save_attempt(&original).await.unwrap();
        t.service.store.recover().await.unwrap();
        if automatic {
            t.take_up().await;
        } else {
            t.service.control(&t.run.id, "resume").await.unwrap();
        }
        let run = t.finish().await;
        assert_eq!(run.attempts.len(), 2);
        assert_eq!(generation(&t.rubric().await), generation(&original));
        t.check_partial().await;
        let fresh = run.attempts.iter().find(|a| a.id != original.id).unwrap();
        assert_eq!(fresh.infrastructure_retries, u32::from(automatic));
        t.check_panel(&fresh.id, 2, false).await;
        t.dir.close().await;
    }
}

impl Trial {
    async fn reopen(&self) -> BenchmarkService {
        let store = Store::open(&self.service.store.root).await.unwrap();
        self.dir.register(&store.pool);
        store.recover().await.unwrap();
        BenchmarkService {
            store,
            backend: self.provider.clone(),
            wake: tokio::sync::Notify::new(),
            active: Default::default(),
            queries: Default::default(),
            app: None,
        }
    }

    fn evidence_file(&self, saved: &Attempt) -> std::path::PathBuf {
        self.service
            .store
            .root
            .join("runs")
            .join(&saved.run_id)
            .join(&saved.id)
            .join("evidence")
            .join(format!("{}.json", saved.evidence_hash.as_ref().unwrap()))
    }

    // Repeated Resume cannot buy anything while the seal is unavailable.
    async fn without_evidence(&self, saved: &Attempt, calls: u64, paid: usize) {
        let s = &self.service;
        let file = self.evidence_file(saved);
        let away = file.with_extension("away");
        std::fs::rename(&file, &away).unwrap();
        for _ in 0..2 {
            assert!(fixtures::sealed_record(
                &s.store.root,
                &saved.run_id,
                &saved.id,
                saved.session_id.as_deref(),
                saved.evidence_hash.as_ref().unwrap()
            )
            .await
            .is_err());
            let result = s.control(&self.run.id, "resume").await;
            self.tick().await;
            self.tick().await;
            let run = s.store.run(&self.run.id).await.unwrap();
            if saved.outcome.as_deref() == Some("infrastructure_failure") {
                // This run had already completed with its retries exhausted.
                assert_eq!(result.unwrap_err().code, "validation");
                assert_eq!(run.state, "completed");
            } else {
                assert_eq!(result.unwrap().state, "running");
                assert_eq!(run.state, "needs_attention");
            }
            assert_eq!(run.attempts.len() as u64, calls);
            assert_eq!(self.provider.fake.calls.load(SeqCst), calls);
            assert_eq!(*self.provider.sent.lock().unwrap(), self.seats[..paid]);
            let kept = s.store.attempt(&saved.id).await.unwrap();
            assert_eq!(kept.phase, "terminal");
            assert!(s.store.evidence_hold(&kept.id).await.unwrap().is_some());
            assert_eq!(generation(&kept), generation(saved));
            assert_eq!(kept.outcome, saved.outcome);
            assert_eq!(json!(kept.evaluations), json!(saved.evaluations));
            assert_eq!(analysis::score(&kept), None);
        }
        std::fs::rename(away, file).unwrap();
    }
}

#[tokio::test]
async fn restoring_an_answer_finishes_only_the_unpaid_seats() {
    for (paid, omit_text) in [(0, true), (1, true), (1, false)] {
        let t = Trial::start(false).await;
        if paid == 0 {
            t.provider
                .quota_after_answer
                .store(now() + 3_600_000, SeqCst);
        } else {
            t.provider.pause_after_first.store(true, SeqCst);
        }
        t.tick().await;
        let original = t.rubric().await;
        assert_eq!(original.phase, AWAITING_JUDGES);
        assert_eq!(original.outcome.as_deref(), Some("pending_review"));
        t.check_calls(1, &t.seats[..paid]).await;
        let mut saved = original.clone();
        // Older summary writes could omit the answer while leaving its seal.
        if omit_text {
            saved.output = None;
        }
        t.service.store.save_attempt(&saved).await.unwrap();
        t.service
            .store
            .set_run_state(&t.run.id, "paused")
            .await
            .unwrap();
        t.without_evidence(&saved, 1, paid).await;
        exhaust(&t.run.id, ACCOUNT, now() - 1);
        t.service.control(&t.run.id, "resume").await.unwrap();
        assert_eq!(t.finish().await.attempts.len(), 1);
        let judged = t.rubric().await;
        assert_eq!(generation(&judged), generation(&original));
        assert_eq!(
            json!(judged.evaluations[..original.evaluations.len()]),
            json!(original.evaluations)
        );
        t.check_panel(&original.id, 1, false).await;
        t.dir.close().await;
    }
}

#[tokio::test]
async fn automatic_take_up_waits_for_evidence_then_observes_the_original_rate_limit() {
    use crate::services::benchmarks::runner::engine::THROTTLED_RETRY_MS;
    let t = Trial::start(false).await;
    let s = &t.service;
    *t.provider.fake.infrastructure_turn_words.lock().unwrap() =
        Some("Internal error: Rate limit reached for requests".into());
    let failed = t.failed_turn().await;
    s.store.save_attempt(&failed).await.unwrap();
    s.store.recover().await.unwrap();
    let file = t.evidence_file(&failed);
    let away = file.with_extension("away");
    std::fs::rename(&file, &away).unwrap();
    assert_eq!(
        s.take_up(&t.run.id).await.unwrap_err().code,
        "evidence_missing"
    );
    t.tick().await;
    t.check_calls(1, &[]).await;
    assert_eq!(
        s.store.run_state(&t.run.id).await.unwrap(),
        "needs_attention"
    );
    let kept = t.rubric().await;
    assert_eq!(generation(&kept), generation(&failed));
    assert_eq!(kept.reason, failed.reason);
    std::fs::rename(away, file).unwrap();
    let start = now();
    t.take_up().await;
    let end = now();
    t.tick().await;
    let run = s.store.run(&t.run.id).await.unwrap();
    assert_eq!(run.state, "running");
    assert_eq!(run.attempts.len(), 2);
    let queued = run.attempts.iter().find(|a| a.id != failed.id).unwrap();
    assert_eq!(queued.phase, "pending");
    assert_eq!(queued.infrastructure_retries, 1);
    assert!((start + THROTTLED_RETRY_MS..=end + THROTTLED_RETRY_MS)
        .contains(&queued.wait_until.unwrap()));
    assert_eq!(generation(&t.rubric().await), generation(&failed));
    assert_eq!(t.provider.fake.calls.load(SeqCst), 1);
    assert!(t.provider.sent.lock().unwrap().is_empty());
    t.dir.close().await;
}

#[tokio::test]
async fn restoring_a_failed_turn_allows_one_explicit_retry_after_exhaustion() {
    let t = Trial::start(false).await;
    t.provider
        .fake
        .infrastructure_turn_failures
        .store(3, SeqCst);
    let run = t.finish().await;
    assert_eq!(run.attempts.len(), 3);
    let last = run
        .attempts
        .iter()
        .find(|a| !analysis::is_superseded(a))
        .unwrap();
    let saved = t.service.store.attempt(&last.id).await.unwrap();
    assert_eq!(saved.infrastructure_retries, 2);
    assert_eq!(saved.outcome.as_deref(), Some("infrastructure_failure"));
    t.without_evidence(&saved, 3, 0).await;
    t.service.control(&run.id, "resume").await.unwrap();
    let done = t.finish().await;
    assert_eq!(done.attempts.len(), 4);
    let fresh = done
        .attempts
        .iter()
        .find(|a| !analysis::is_superseded(a))
        .unwrap();
    assert_eq!(fresh.infrastructure_retries, 0);
    for previous in &run.attempts {
        let a = t.service.store.attempt(&previous.id).await.unwrap();
        assert!(analysis::is_superseded(&a));
        assert_eq!(a.usage.input, Some(7));
        assert_eq!(a.evidence_hash, previous.evidence_hash);
        assert_eq!(a.host_run_id, previous.host_run_id);
        assert!(a.evaluations.is_empty());
    }
    t.check_panel(&fresh.id, 4, false).await;
    t.dir.close().await;
}

#[tokio::test]
async fn audit_native_02_frozen_evidence_survives_diagnostics_rescore_and_reopen() {
    for mismatch in [false, true] {
        let t = Trial::start(false).await;
        let paid = &t.seats[..usize::from(mismatch)];
        if mismatch {
            t.provider.pause_after_first.store(true, SeqCst);
        } else {
            t.provider
                .quota_after_answer
                .store(now() + 3_600_000, SeqCst);
        }
        t.tick().await;
        let s = &t.service;
        let mut saved = t.rubric().await;
        saved.phase = "terminal".into();
        saved.reason = Some("Original diagnostic".into());
        s.store.save_attempt(&saved).await.unwrap();
        s.store.set_run_state(&t.run.id, "paused").await.unwrap();
        exhaust(&t.run.id, ACCOUNT, now() - 1);
        let file = t.evidence_file(&saved);
        let away = file.with_extension("away");
        std::fs::rename(&file, &away).unwrap();
        if mismatch {
            std::fs::write(&file, b"{}").unwrap();
        }
        s.control(&t.run.id, "resume").await.unwrap();
        t.tick().await;
        t.tick().await;
        assert_eq!(
            s.store.run_state(&t.run.id).await.unwrap(),
            "needs_attention"
        );
        let id = &saved.id;
        assert_eq!(t.rubric().await.reason, saved.reason);
        assert!(s.rescore(id).await.is_err());
        sqlx::query("UPDATE attempts SET data_json=json_set(data_json,'$.reason','Updated diagnostic') WHERE id=?")
            .bind(id).execute(&s.store.pool).await.unwrap();
        let before = t.rubric().await;
        for _ in 0..2 {
            assert!(s.rescore(id).await.is_err());
            assert!(s
                .review(id, 1.0, "Human review".into(), None)
                .await
                .is_err());
            assert_eq!(json!(t.rubric().await), json!(before));
        }
        let restarted = t.reopen().await;
        let reopened = &restarted.store;
        assert!(reopened.evidence_hold(id).await.unwrap().is_some());
        assert!(reopened.save_attempt(&saved).await.is_err());
        assert!(restarted.rescore(id).await.is_err());
        assert_eq!(json!(reopened.attempt(id).await.unwrap()), json!(before));
        t.check_calls(1, paid).await;
        if mismatch {
            std::fs::remove_file(&file).unwrap();
        }
        std::fs::rename(away, file).unwrap();
        // A restart or an extension must not release a retained answer.
        for restart in [
            crate::services::benchmarks::Restart::Automatic,
            crate::services::benchmarks::Restart::Extension,
        ] {
            let current = reopened.run(&t.run.id).await.unwrap();
            let holds = restarted
                .selector_restart_holds(&current, std::slice::from_ref(&t.version), restart)
                .await
                .unwrap();
            assert!(holds.contains(id));
            assert_eq!(json!(reopened.attempt(id).await.unwrap()), json!(before));
        }
        assert!(restarted.rescore(id).await.is_err());
        t.check_calls(1, paid).await;
        restarted.control(&t.run.id, "resume").await.unwrap();
        assert!(reopened.evidence_hold(id).await.unwrap().is_none());
        t.finish().await;
        t.check_panel(id, 1, false).await;
        t.dir.close().await;
    }
}

#[tokio::test]
async fn audit_native_02_regression() {
    let t = Trial::start(false).await;
    let run = t.finish().await;
    let judged = t.rubric().await;
    let id = &judged.id;
    t.check_panel(id, 1, false).await;
    let file = t.evidence_file(&judged);
    let original = std::fs::read(&file).unwrap();
    std::fs::remove_file(&file).unwrap();
    assert_eq!(
        t.service.rescore(id).await.unwrap_err().code,
        "evidence_missing"
    );
    let restarted = t.reopen().await;
    for replacement in [None, Some(b"{}".as_slice())] {
        if let Some(bytes) = replacement {
            std::fs::write(&file, bytes).unwrap();
        }
        assert!(restarted.control(&run.id, "resume").await.is_err());
        assert_eq!(
            restarted.store.evidence_hold(id).await.unwrap(),
            Some(crate::services::benchmarks::store::EvidenceHold::Seal)
        );
        assert_eq!(json!(t.rubric().await), json!(judged));
    }
    std::fs::write(&file, original).unwrap();
    let restarted = t.reopen().await;
    assert_eq!(
        restarted.rescore(id).await.unwrap_err().code,
        "evidence_mismatch"
    );
    // A settled run has no work to resume, even when the seal is restored.
    assert_eq!(
        restarted.control(&run.id, "resume").await.unwrap_err().code,
        "validation"
    );
    restarted.store.require_unheld(id).await.unwrap();
    assert_eq!(
        restarted.rescore(id).await.unwrap_err().message,
        "The declared panel already scored this answer"
    );
    t.tick().await;
    let kept = t.rubric().await;
    assert_eq!(generation(&kept), generation(&judged));
    assert_eq!(kept.reason, judged.reason);
    assert_eq!(json!(kept.evaluations), json!(judged.evaluations));
    t.check_panel(id, 1, false).await;
    t.dir.close().await;
}

#[tokio::test]
async fn audit_native_02_control() {
    for completed in [false, true] {
        let t = Trial::start(false).await;
        let s = &t.service;
        let mut request = t.run.request.clone();
        request.execution_limits = Some(RunExecutionLimits {
            retry_policy: RunRetryPolicy::None,
            dispatch_not_after_ms: None,
        });
        s.store.set_run_request(&t.run.id, &request).await.unwrap();
        let saved = if completed {
            let mut candidate = t.rubric().await;
            candidate.started_at = Some(now());
            t.provider
                .execute(
                    &s.store,
                    candidate,
                    t.version.clone(),
                    request.timeout_seconds,
                    watch::channel(false).1,
                )
                .await
                .unwrap()
        } else {
            t.failed_turn().await
        };
        s.store.save_attempt(&saved).await.unwrap();
        s.store.recover().await.unwrap();
        let file = t.evidence_file(&saved);
        let away = file.with_extension("away");
        std::fs::rename(&file, &away).unwrap();
        let missing = if completed {
            // Native recovery verifies the seal before local evaluation.
            let interrupted = t.rubric().await;
            assert_eq!(interrupted.phase, "interrupted");
            assert_eq!(interrupted.outcome.as_deref(), Some("completed"));
            let lock = crate::services::benchmarks::evaluation_lock(&saved.id);
            let _guard = lock.lock().await;
            selector_judging::require_frozen_answer(&s.store, &interrupted)
                .await
                .unwrap_err()
        } else {
            s.control(&t.run.id, "resume").await.unwrap_err()
        };
        assert_eq!(missing.code, "evidence_missing");
        assert!(s.store.evidence_hold(&saved.id).await.unwrap().is_some());
        if completed {
            std::fs::write(&file, b"{}").unwrap();
            assert!(s.control(&t.run.id, "resume").await.is_err());
            assert!(s.store.evidence_hold(&saved.id).await.unwrap().is_some());
            assert_eq!(t.rubric().await.phase, "terminal");
            std::fs::remove_file(&file).unwrap();
        }
        std::fs::rename(away, file).unwrap();
        let resumed = s.control(&t.run.id, "resume").await;
        if completed {
            assert_eq!(resumed.unwrap().state, "running");
            s.store.require_unheld(&saved.id).await.unwrap();
            assert_eq!(t.rubric().await.phase, "interrupted");
        } else {
            assert_eq!(resumed.unwrap_err().code, "retry_forbidden");
        }
        t.tick().await;
        t.tick().await;
        let kept = t.rubric().await;
        assert_eq!(kept.phase, "terminal");
        assert_eq!(generation(&kept), generation(&saved));
        if completed {
            assert_eq!(kept.outcome.as_deref(), Some("pending_review"));
            assert_eq!(kept.evaluations.len(), 1);
            assert_eq!(kept.evaluations[0].verdict, "pending_review");
        } else {
            assert_eq!(kept.outcome, saved.outcome);
            assert!(kept.evaluations.is_empty());
        }
        t.check_calls(1, &[]).await;
        t.dir.close().await;
    }
}

#[tokio::test]
async fn audit_native_25_regression() {
    let t = Trial::start(false).await;
    let s = &t.service;
    let a = t.rubric().await;
    let mut run = t.run.clone();
    for n in [1, 2] {
        if n == 2 {
            run = s
                .extend_run(&run.id, std::slice::from_ref(&t.objective), &[])
                .await
                .unwrap();
        }
        let before = s.store.version_metadata_reads();
        for _ in 0..n {
            let budget = s.judge_budget(&run, &t.version).await;
            s.check_selector_dispatch(&run, &a, &t.version, budget.as_ref())
                .await
                .unwrap();
            ordinary_judging::for_attempt(&s.store, &a, &t.version)
                .await
                .unwrap();
        }
        // Extension already validated its two versions at restart. Neither
        // candidate nor judge admission should scan them again.
        assert_eq!(
            s.store.version_metadata_reads() - before,
            usize::from(n == 1)
        );
        assert_eq!(s.planned_executions(&run.request).await.unwrap(), n + 2);
    }
    let before = s.store.version_metadata_reads();
    sqlx::query("UPDATE benchmark_versions SET content_hash='changed' WHERE id=?")
        .bind(&t.objective)
        .execute(&s.store.pool)
        .await
        .unwrap();
    assert_eq!(s.planned_executions(&run.request).await.unwrap(), 4);
    assert_eq!(s.store.version_metadata_reads(), before + 2);
    run.request.version_ids.push("missing".into());
    assert!(s.planned_executions(&run.request).await.is_err());
    run.request.version_ids.pop();
    assert_eq!(s.planned_executions(&run.request).await.unwrap(), 4);
    assert_eq!(s.store.version_metadata_reads(), before + 7);
    assert_eq!(t.provider.fake.calls.load(SeqCst), 0);
    assert!(t.provider.sent.lock().unwrap().is_empty());
    t.dir.close().await;
}

#[tokio::test]
async fn audit_native_25_control() {
    let t = Trial::start(false).await;
    let s = &t.service;
    let a = t.rubric().await;
    let run = &t.run;
    let budget = s.judge_budget(run, &t.version).await;
    s.check_selector_dispatch(run, &a, &t.version, budget.as_ref())
        .await
        .unwrap();
    let before = s.store.version_metadata_reads();
    exhaust(&run.id, ACCOUNT, now() + 3_600_000);
    assert_eq!(
        s.check_selector_dispatch(run, &a, &t.version, budget.as_ref())
            .await
            .unwrap_err()
            .code,
        JUDGE_QUOTA_WAIT
    );
    exhaust(&run.id, ACCOUNT, now() - 1);
    s.check_selector_dispatch(run, &a, &t.version, budget.as_ref())
        .await
        .unwrap();
    let mut unreserved = a.clone();
    unreserved.repetition = run.request.repetitions;
    assert!(s
        .check_selector_dispatch(run, &unreserved, &t.version, budget.as_ref())
        .await
        .is_err());
    let mut expired = run.clone();
    expired.request.execution_limits = Some(RunExecutionLimits {
        retry_policy: RunRetryPolicy::Automatic,
        dispatch_not_after_ms: Some(now() - 1),
    });
    assert_eq!(
        s.check_selector_dispatch(&expired, &a, &t.version, budget.as_ref())
            .await
            .unwrap_err()
            .code,
        "dispatch_deadline"
    );
    assert_eq!(s.store.version_metadata_reads(), before);
    t.check_calls(0, &[]).await;
    t.dir.close().await;
}
