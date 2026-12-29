//! The same error text can arrive on either side of the dispatch boundary.
use super::*;
use crate::services::benchmarks::runner::{engine::mark_phase, host_error};

pub(super) fn listing_error() -> BenchmarkError {
    host_error("Internal error: the judge's model listing did not start".into())
}

pub(super) fn open_session(a: &mut Attempt) {
    a.session_id = Some(format!("prepared-{}", a.id));
    a.observed = Some(a.configuration.clone());
    a.phase = "dispatching".into();
    mark_phase(a, "checkingPanel");
}

impl Trial {
    async fn check_preflight_retry(&self, retries: u32) {
        let done = self.finish().await;
        assert_eq!(done.attempts.len(), 2);
        let a = self.rubric().await;
        assert_eq!(a.session_id, Some(format!("prepared-{}", a.id)));
        assert!(a
            .phase_times
            .as_ref()
            .unwrap()
            .contains_key("checkingPanel"));
        assert!(!a
            .phase_times
            .as_ref()
            .unwrap()
            .contains_key("dispatchStarted"));
        assert!(analysis::is_superseded(&a));
        assert!(a.host_run_id.is_none() && a.evidence_hash.is_none());
        assert!(a.output.is_none() && a.evaluations.is_empty());
        assert_eq!(a.usage.input.unwrap_or(0), 0);
        assert_eq!(a.usage.cost.unwrap_or(0.0), 0.0);
        let fresh = done.attempts.iter().find(|b| b.id != a.id).unwrap();
        assert_eq!(fresh.infrastructure_retries, retries);
        assert_eq!(fresh.repetition, a.repetition);
        self.check_panel(&fresh.id, 1, false).await;
    }

    async fn restart_session(&self, automatic: bool) {
        self.service.store.recover().await.unwrap();
        self.tick().await;
        self.check_calls(0, &[]).await;
        if automatic {
            self.take_up().await;
        } else {
            assert_eq!(
                self.service
                    .control(&self.run.id, "resume")
                    .await
                    .unwrap()
                    .state,
                "running"
            );
        }
    }

    async fn check_no_dispatch(&self, original: &Attempt, outcome: &str) {
        for again in [false, true] {
            if again {
                self.service.control(&self.run.id, "resume").await.unwrap();
            }
            self.tick().await;
            self.tick().await;
            self.check_calls(0, &[]).await;
            assert_eq!(
                self.service.store.run_state(&self.run.id).await.unwrap(),
                "needs_attention"
            );
            let kept = self.rubric().await;
            assert_eq!(kept.phase, "terminal");
            assert_eq!(kept.outcome.as_deref(), Some(outcome));
            assert_eq!(kept.wait_until, None);
            assert!(kept.evaluations.is_empty());
            assert_eq!(generation(&kept), generation(original));
            assert!(selector_judging::held(&kept));
        }
    }
}

#[tokio::test]
async fn a_listing_failure_after_session_open_buys_only_one_prompt() {
    let t = Trial::start(false).await;
    t.provider.fail_preflight.store(true, SeqCst);
    t.check_preflight_retry(1).await;
    assert!(!t.provider.fail_listing.load(SeqCst));
    t.dir.close().await;
}

#[tokio::test]
async fn an_interrupted_session_restarts_only_before_dispatch_started() {
    for automatic in [false, true] {
        for dispatched in [false, true] {
            let t = Trial::start(false).await;
            let mut a = t.rubric().await;
            a.started_at = Some(now());
            open_session(&mut a);
            if dispatched {
                mark_phase(&mut a, "dispatchStarted");
            }
            t.service.store.save_attempt(&a).await.unwrap();
            t.restart_session(automatic).await;
            if dispatched {
                t.check_no_dispatch(&a, "dispatch_uncertain").await;
            } else {
                t.check_preflight_retry(u32::from(automatic)).await;
            }
            t.dir.close().await;
        }
    }
}

#[tokio::test]
async fn resume_needs_positive_evidence_that_the_prompt_was_never_dispatched() {
    for automatic in [false, true] {
        for boundary in ["legacy", "dispatchStarted", "dispatched", "checkingPanel"] {
            let t = Trial::start(false).await;
            let s = &t.service;
            let mut a = t.rubric().await;
            a.started_at = Some(now());
            open_session(&mut a);
            match boundary {
                "legacy" => a.phase_times = None,
                "checkingPanel" => {}
                _ => mark_phase(&mut a, boundary),
            }
            // The process stopped after recording the error, before replacing it.
            a.phase = "terminal".into();
            a.outcome = Some("infrastructure_failure".into());
            a.reason = Some(listing_error().message);
            a.finished_at = Some(now());
            s.store.save_attempt(&a).await.unwrap();
            t.restart_session(automatic).await;
            if boundary == "checkingPanel" {
                t.check_preflight_retry(u32::from(automatic)).await;
            } else {
                t.check_no_dispatch(&a, "infrastructure_failure").await;
            }
            t.dir.close().await;
        }
    }
}
