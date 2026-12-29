//! Let a real flight settle after fill reads SQLite but before it can close the run.
use super::*;
use crate::services::benchmarks::runner::engine::{MEASURING_AGAIN, THROTTLED_RETRY_MS};
use tokio::sync::Notify;

#[derive(Default)]
pub(super) struct Delivery {
    ready: Notify,
    deliver: Notify,
    landed: Notify,
}

impl Delivery {
    pub(super) async fn wait(&self) {
        self.ready.notify_one();
        self.deliver.notified().await;
    }
}

tokio::task_local! {
    static AFTER_SNAPSHOT: Arc<Delivery>;
}

impl BenchmarkService {
    // Scoped to the second fill only. Other tests and the spawned flight
    // have no gate, even when they share a runtime.
    pub(in crate::services::benchmarks::runner) async fn after_test_run_snapshot() {
        if let Ok(gate) = AFTER_SNAPSHOT.try_with(Arc::clone) {
            gate.deliver.notify_one();
            gate.landed.notified().await;
        }
    }
}

#[derive(Clone, Copy)]
pub(super) enum Interleaving {
    BeforeSnapshot,
    AfterSnapshot,
    CancelBeforeClose,
}

impl Trial {
    async fn ordinary(&mut self) {
        self.run.request.judge_policy = None;
        self.service
            .store
            .set_run_request(&self.run.id, &self.run.request)
            .await
            .unwrap();
        self.provider.ordinary.store(true, SeqCst);
    }

    pub(super) async fn land(&self, order: Interleaving) {
        let s = &self.service;
        let gate = Arc::new(Delivery::default());
        *self.provider.delivery.lock().unwrap() = Some(gate.clone());
        tokio::time::timeout(Duration::from_secs(10), async {
            let mut flights = tokio::task::JoinSet::new();
            let mut tried = Default::default();
            s.fill(&mut flights, &mut tried).await.unwrap();
            assert_eq!(flights.len(), 1);
            gate.ready.notified().await;
            assert_eq!(self.rubric().await.phase, "running");
            assert_eq!(s.flying(&self.run.id).await, 1);
            let mut next = tokio::task::JoinSet::new();
            if matches!(order, Interleaving::BeforeSnapshot) {
                gate.deliver.notify_one();
                flights.join_next().await.unwrap().unwrap();
                s.fill(&mut next, &mut tried).await.unwrap();
            } else {
                let refill = AFTER_SNAPSHOT.scope(gate.clone(), s.fill(&mut next, &mut tried));
                let (result, ()) = tokio::join!(refill, async {
                    flights.join_next().await.unwrap().unwrap();
                    assert_eq!(s.flying(&self.run.id).await, 0);
                    if matches!(order, Interleaving::CancelBeforeClose) {
                        let cancelled = s.control(&self.run.id, "cancel").await.unwrap();
                        assert_eq!(cancelled.state, "cancelling");
                    }
                    gate.landed.notify_one();
                });
                result.unwrap();
            }
            assert!(next.is_empty(), "nothing is due before its deadline");
            assert!(s.active.lock().await.is_empty());
        })
        .await
        .expect("flight and snapshot must rendezvous");
    }

    pub(super) async fn waiting_answer(&self, until: i64) -> Attempt {
        let waiting = self.rubric().await;
        assert_eq!(waiting.phase, AWAITING_JUDGES);
        assert_eq!(waiting.outcome.as_deref(), Some("pending_review"));
        assert_eq!(waiting.reason.as_deref(), Some(JUDGE_QUOTA_REASON));
        assert_eq!(waiting.wait_until, Some(until));
        assert!(waiting.host_run_id.is_some() && waiting.evidence_hash.is_some());
        assert!(waiting.output.is_some());
        assert_eq!(waiting.usage.input, Some(10));
        assert_eq!(waiting.usage.output, Some(5));
        assert_eq!(analysis::score(&waiting), None);
        assert!(!waiting.evaluations.iter().any(valid_vote));
        self.no_votes_yet();
        waiting
    }

    fn no_votes_yet(&self) {
        assert_eq!(self.provider.fake.calls.load(SeqCst), 1);
        assert_eq!(self.provider.fake.judges.load(SeqCst), 0);
        assert!(self.provider.sent.lock().unwrap().is_empty());
    }
}

#[tokio::test]
async fn landing_after_snapshot_keeps_the_throttled_replacement_running() {
    for ordinary in [false, true] {
        let mut t = Trial::start(false).await;
        if ordinary {
            t.ordinary().await;
        }
        let fake = &t.provider.fake;
        fake.infrastructure_turn_failures.store(1, SeqCst);
        *fake.infrastructure_turn_words.lock().unwrap() =
            Some("Internal error: Rate limit reached for requests".into());
        let start = now();
        t.land(Interleaving::AfterSnapshot).await;
        let end = now();
        let run = t.service.store.run(&t.run.id).await.unwrap();
        assert_eq!(run.state, "running");
        assert_eq!(run.attempts.len(), 2);
        let original = t.rubric().await;
        assert!(analysis::is_superseded(&original));
        assert_eq!(original.phase, "terminal");
        assert_eq!(original.usage.input, Some(7));
        assert!(original.evidence_hash.is_some() && original.host_run_id.is_some());
        assert!(original.evaluations.is_empty());
        let fresh = run.attempts.iter().find(|a| a.id != original.id).unwrap();
        assert_eq!(fresh.phase, "pending");
        assert_eq!(fresh.repetition, original.repetition);
        assert_eq!(fresh.infrastructure_retries, 1);
        assert_eq!(fresh.reason.as_deref(), Some(MEASURING_AGAIN));
        let due = fresh.wait_until.unwrap();
        assert!((start + THROTTLED_RETRY_MS..=end + THROTTLED_RETRY_MS).contains(&due));
        t.tick().await;
        t.no_votes_yet();
        let mut queued = t.service.store.attempt(&fresh.id).await.unwrap();
        assert_eq!(queued.wait_until, Some(due));
        queued.wait_until = Some(now() - 1);
        t.service.store.save_attempt(&queued).await.unwrap();
        let done = t.finish().await;
        assert_eq!(done.attempts.len(), 2);
        assert_eq!(generation(&t.rubric().await), generation(&original));
        t.check_panel(&fresh.id, 2, ordinary).await;
        t.dir.close().await;
    }
}

#[tokio::test]
async fn landing_after_snapshot_keeps_the_sealed_answer_waiting_for_judges() {
    for ordinary in [false, true] {
        let mut t = Trial::start(false).await;
        if ordinary {
            t.ordinary().await;
        }
        let until = now() + 3_600_000;
        t.provider.quota_after_answer.store(until, SeqCst);
        t.land(Interleaving::AfterSnapshot).await;
        assert_eq!(
            t.service.store.run_state(&t.run.id).await.unwrap(),
            "running"
        );
        let waiting = t.waiting_answer(until).await;
        t.tick().await;
        assert_eq!(
            generation(&t.waiting_answer(until).await),
            generation(&waiting)
        );
        t.provider.fake.judge_quota_until.store(0, SeqCst);
        t.release_quota(waiting.clone()).await;
        assert_eq!(t.finish().await.attempts.len(), 1);
        assert_eq!(generation(&t.rubric().await), generation(&waiting));
        t.check_panel(&waiting.id, 1, ordinary).await;
        t.dir.close().await;
    }
}
