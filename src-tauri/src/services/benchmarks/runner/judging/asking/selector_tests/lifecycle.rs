//! Drive the native scheduler and SQLite receipts with invented provider turns.
use super::*;
use crate::services::benchmarks::runner::exhaust;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering::SeqCst};

mod dispatch;
mod landing;
mod recovery;
mod retry;

const ACCOUNT: &str = "invented-account";

#[derive(Default)]
struct Provider {
    fake: Arc<FakeBackend>,
    sent: Mutex<Vec<Configuration>>,
    quota_after_answer: AtomicI64,
    pause_after_first: AtomicBool,
    partial: AtomicBool,
    fail_preflight: AtomicBool,
    fail_listing: AtomicBool,
    delivery: Mutex<Option<Arc<landing::Delivery>>>,
    ordinary: AtomicBool,
}

impl ExecutionBackend for Provider {
    fn unsupported(&self, _: &Configuration, _: &BenchmarkDraft) -> Option<String> {
        None
    }

    fn accounts<'a>(
        &'a self,
        provider: &'a str,
        credits: bool,
    ) -> BoxFuture<'a, Result<Vec<String>>> {
        self.fake.accounts(provider, credits)
    }

    fn inventory<'a>(
        &'a self,
        provider: &'a str,
        account: Option<&'a str>,
        refresh: bool,
    ) -> BoxFuture<'a, Result<Vec<InventoryModel>>> {
        if self.fail_listing.swap(false, SeqCst) {
            return Box::pin(async { Err(dispatch::listing_error()) });
        }
        self.fake.inventory(provider, account, refresh)
    }

    fn execute<'a>(
        &'a self,
        store: &'a Store,
        mut attempt: Attempt,
        version: BenchmarkVersion,
        timeout: u32,
        cancel: watch::Receiver<bool>,
    ) -> BoxFuture<'a, Result<Attempt>> {
        Box::pin(async move {
            let rubric = version.manifest.evaluator.kind == "rubric";
            if rubric && !self.ordinary.load(SeqCst) {
                if self.fail_preflight.swap(false, SeqCst) {
                    dispatch::open_session(&mut attempt);
                    store.save_attempt(&attempt).await?;
                    self.fail_listing.store(true, SeqCst);
                }
                selector_judging::before_prompt(self, store, &attempt, &version).await?;
            }
            let mut done = self
                .fake
                .execute(store, attempt, version, timeout, cancel)
                .await?;
            if rubric {
                if self.partial.swap(false, SeqCst) {
                    assert_eq!(done.outcome.as_deref(), Some("infrastructure_failure"));
                    done.output = Some(recovery::PARTIAL.into());
                    done.usage.output = Some(4);
                    done.usage.cost = Some(0.03);
                    done.evidence_hash = Some(
                        fixtures::seal(&store.root, &done, &json!({"provider":"isolated"})).await?,
                    );
                }
                let delivery = self.delivery.lock().unwrap().take();
                if let Some(delivery) = delivery {
                    delivery.wait().await;
                }
                let until = self.quota_after_answer.swap(0, SeqCst);
                if until > 0 {
                    assert!(done.evidence_hash.is_some());
                    if self.ordinary.load(SeqCst) {
                        self.fake.judge_quota_until.store(until, SeqCst);
                    } else {
                        exhaust(&done.run_id, ACCOUNT, until);
                    }
                }
            }
            Ok(done)
        })
    }

    fn judge<'a>(
        &'a self,
        store: &'a Store,
        mut attempt: Attempt,
        version: &'a BenchmarkVersion,
        stop: JudgeStop,
    ) -> BoxFuture<'a, Result<Attempt>> {
        if self.ordinary.load(SeqCst) {
            return self.fake.judge(store, attempt, version, stop);
        }
        Box::pin(async move {
            if stop.halted(store).await? {
                attempt.reason = Some(JUDGING_STOPPED.into());
                return Ok(attempt);
            }
            let draft = &version.manifest;
            let mut evidence = ordinary_judging::for_attempt(store, &attempt, version).await?;
            assert!(matches!(evidence, JudgeEvidence::SelectorAttempt));
            let open = match selector_judging::recover(self, store, &attempt, draft).await? {
                Some(open) => open,
                None => {
                    let panel = frozen::frozen(draft, &[&attempt.configuration])?.unwrap();
                    let document =
                        judge_document(draft, attempt.output.as_deref().unwrap()).unwrap();
                    NativeBackend::save_batch(
                        store,
                        &mut attempt,
                        version,
                        &mut evidence,
                        panel,
                        &[],
                        document.into_bytes(),
                        None,
                    )
                    .await?;
                    selector_judging::recover(self, store, &attempt, draft)
                        .await?
                        .unwrap()
                }
            };
            assert_eq!(
                saved_rendering(&open, draft).await?,
                attempt.output.as_ref().unwrap().as_bytes()
            );
            let due = seat_samples(&open.panel, 1, &open.asked);
            let (end, votes) = ask_panel(
                &due,
                open.expected,
                open.asked.len(),
                &mut ScriptedPanel {
                    store,
                    version,
                    attempt: &mut attempt,
                    batch: &open.id,
                    pause_after_first: self.pause_after_first.swap(false, SeqCst),
                    sent: &self.sent,
                },
            )
            .await?;
            if votes >= open.expected {
                attempt.outcome = Some("judged".into());
            }
            if end == PanelEnd::Stopped {
                // Keep the scheduler from filling the seat again in this tick.
                store.set_run_state(&attempt.run_id, "pausing").await?;
            }
            attempt.reason =
                panel_reason(end, votes, open.expected, stop.cancelled()).map(str::to_owned);
            Ok(attempt)
        })
    }
}

struct Trial {
    dir: crate::test_support::TempRoot,
    service: Arc<BenchmarkService>,
    provider: Arc<Provider>,
    run: BenchmarkRun,
    version: BenchmarkVersion,
    objective: String,
    seats: [Configuration; 2],
}

impl Trial {
    async fn start(with_objective: bool) -> Self {
        let (dir, mut service, fake) = setup().await;
        fake.turn_ms.store(1, SeqCst);
        let (draft, seats) = invented_panel(&fake);
        let provider = Arc::new(Provider {
            fake,
            ..Default::default()
        });
        Arc::get_mut(&mut service).unwrap().backend = provider.clone();
        let version = publish(&service, draft).await;
        let mut plan = request(&service).await;
        let objective = plan.version_ids[0].clone();
        plan.version_ids = vec![version.id.clone()];
        if with_objective {
            plan.version_ids.push(objective.clone());
        }
        plan.repetitions = 1;
        plan.judge_policy = Some(JudgePolicy::FrozenWhenDeclared);
        plan.max_executions = 3 + u32::from(with_objective);
        let preview = service.preview_run(&plan).await.unwrap();
        assert!(preview.valid, "{:?}", preview.issues);
        assert_eq!(preview.execution_count, plan.max_executions);
        let run = service.start_run(plan).await.unwrap();
        Self {
            dir,
            service,
            provider,
            run,
            version,
            objective,
            seats,
        }
    }

    async fn rubric(&self) -> Attempt {
        let original = self
            .run
            .attempts
            .iter()
            .find(|a| a.version_id == self.version.id)
            .unwrap();
        self.service.store.attempt(&original.id).await.unwrap()
    }

    async fn tick(&self) {
        tokio::time::timeout(Duration::from_secs(10), self.service.tick())
            .await
            .expect("a future quota reset must release the flight")
            .unwrap();
        assert!(self.service.active.lock().await.is_empty());
    }

    async fn check_calls(&self, candidates: u64, judges: &[Configuration]) {
        let current = self.service.store.run(&self.run.id).await.unwrap();
        assert_eq!(
            current.request.judge_policy,
            Some(JudgePolicy::FrozenWhenDeclared)
        );
        assert_eq!(current.attempts.len(), self.run.attempts.len());
        if self.run.request.version_ids.contains(&self.objective) {
            let other = current
                .attempts
                .iter()
                .find(|a| a.version_id == self.objective)
                .unwrap();
            assert_eq!(other.outcome.as_deref(), Some("pass"));
        }
        assert_eq!(self.provider.fake.calls.load(SeqCst), candidates);
        assert_eq!(self.provider.sent.lock().unwrap().as_slice(), judges);
    }

    async fn check_score(&self, candidates: u64) -> Attempt {
        self.tick().await;
        self.tick().await;
        self.check_calls(candidates, &self.seats).await;
        let done = self.rubric().await;
        assert_eq!(done.phase, "terminal");
        assert_eq!(done.outcome.as_deref(), Some("judged"));
        assert_eq!(done.wait_until, None);
        assert_eq!(analysis::score(&done), Some(0.8));
        frozen::validate_evidence(&self.version.manifest, &done, now()).unwrap();
        assert_eq!(
            done.evaluations
                .iter()
                .filter(|e| e.provenance == "render")
                .count(),
            1
        );
        done
    }

    async fn release_quota(&self, mut waiting: Attempt) {
        exhaust(&self.run.id, ACCOUNT, now() - 1);
        waiting.wait_until = Some(now() - 1);
        self.service.store.save_attempt(&waiting).await.unwrap();
    }

    async fn take_up(&self) {
        use crate::services::benchmarks::{runner::forget_quota_waits, service::take_up::Look};
        forget_quota_waits(&self.run.id);
        assert_eq!(
            self.service.take_up(&self.run.id).await.unwrap(),
            Look::TakenUp
        );
        assert_eq!(
            self.service.store.run_state(&self.run.id).await.unwrap(),
            "running"
        );
    }
}

fn generation(a: &Attempt) -> Value {
    json!({"id":a.id,"hash":a.evidence_hash,"answer":a.output,"usage":a.usage,
        "session":a.session_id,"host":a.host_run_id,"observed":a.observed})
}

#[tokio::test]
async fn ordinary_run_dispatches_without_the_declared_judges() {
    let (dir, service, fake) = setup().await;
    let (draft, _) = invented_panel(&fake);
    fake.judge_inventory.lock().unwrap().clear();
    fake.accounts_of.lock().unwrap().clear();
    fake.turn_ms.store(1, SeqCst);
    let version = publish(&service, draft).await;
    let mut plan = request(&service).await;
    plan.version_ids = vec![version.id.clone()];
    plan.repetitions = 1;
    plan.max_executions = 3;
    assert!(plan.judge_policy.is_none());
    let run = service.start_run(plan).await.unwrap();
    exhaust(&run.id, ACCOUNT, now() + 3_600_000);
    service.tick().await.unwrap();
    let saved = service.store.attempt(&run.attempts[0].id).await.unwrap();
    assert_eq!(fake.calls.load(SeqCst), 1);
    assert_eq!(fake.judges.load(SeqCst), 1);
    assert!(saved.evidence_hash.is_some());
    assert_eq!(saved.wait_until, None);
    assert!(matches!(
        ordinary_judging::for_attempt(&service.store, &saved, &version)
            .await
            .unwrap(),
        JudgeEvidence::OrdinaryAttempt
    ));
    dir.close().await;
}

#[tokio::test]
async fn extending_the_dialog_budget_preserves_the_original_panel() {
    let mut t = Trial::start(false).await;
    let id = t.rubric().await.id;
    for _ in 0..2 {
        t.service
            .extend_run(&t.run.id, std::slice::from_ref(&t.objective), &[])
            .await
            .unwrap();
        let saved = t.service.store.run(&t.run.id).await.unwrap();
        assert_eq!(saved.request.max_executions, 4);
        assert_eq!(saved.request.version_ids.len(), 2);
        assert!(saved.request.version_ids.contains(&t.objective));
        assert_eq!(saved.attempts.len(), 2);
        assert!(saved.attempts.iter().any(|a| a.id == id));
        assert_eq!(saved.request.judge_policy, t.run.request.judge_policy);
        t.run = saved;
    }
    t.check_score(2).await;
    t.dir.close().await;
}

#[tokio::test]
async fn extending_after_completion_never_reopens_or_rechecks_paid_seats() {
    let mut t = Trial::start(false).await;
    let before = t.check_score(1).await;
    t.provider.fake.judge_inventory.lock().unwrap().clear();
    t.provider.fake.accounts_of.lock().unwrap().clear();
    t.run = t
        .service
        .extend_run(&t.run.id, std::slice::from_ref(&t.objective), &[])
        .await
        .unwrap();
    assert_eq!(t.run.request.max_executions, 4);
    let after = t.check_score(2).await;
    assert_eq!(json!(before), json!(after));
    t.dir.close().await;
}

#[tokio::test]
async fn quota_before_dispatch_waits_only_the_rubric_then_runs_it_once() {
    let t = Trial::start(true).await;
    let until = now() + 3_600_000;
    exhaust(&t.run.id, ACCOUNT, until);
    t.tick().await;
    t.tick().await;
    t.check_calls(1, &[]).await;
    let waiting = t.rubric().await;
    assert_eq!(waiting.phase, "pending");
    assert_eq!(waiting.wait_until, Some(until));
    assert_eq!(waiting.reason.as_deref(), Some(JUDGE_QUOTA_REASON));
    assert!(waiting.evidence_hash.is_none() && waiting.output.is_none());
    assert_eq!(analysis::score(&waiting), None);
    t.release_quota(waiting).await;
    t.check_score(2).await;
    t.dir.close().await;
}

#[tokio::test]
async fn quota_after_sealing_defers_only_judging() {
    let t = Trial::start(true).await;
    let until = now() + 3_600_000;
    t.provider.quota_after_answer.store(until, SeqCst);
    t.tick().await;
    t.tick().await;
    let waiting = t.rubric().await;
    assert_eq!(waiting.phase, AWAITING_JUDGES);
    assert_eq!(waiting.reason.as_deref(), Some(JUDGE_QUOTA_REASON));
    assert_eq!(waiting.wait_until, Some(until));
    assert_eq!(waiting.outcome.as_deref(), Some("pending_review"));
    assert!(waiting.output.is_some() && waiting.evidence_hash.is_some());
    assert_eq!(analysis::score(&waiting), None);
    let sealed = generation(&waiting);
    t.tick().await;
    t.check_calls(2, &[]).await;
    assert_eq!(generation(&t.rubric().await), sealed);
    t.release_quota(waiting).await;
    assert_eq!(generation(&t.check_score(2).await), sealed);
    t.dir.close().await;
}

#[tokio::test]
async fn automatic_continuation_keeps_the_judge_deadline_on_its_own_cell() {
    for sealed in [false, true] {
        let t = Trial::start(false).await;
        let until = now() + 3_600_000;
        if sealed {
            t.provider.quota_after_answer.store(until, SeqCst);
        } else {
            exhaust(&t.run.id, ACCOUNT, until);
        }
        t.tick().await;
        let before = t.rubric().await;
        assert_eq!(before.wait_until, Some(until));
        t.service.store.recover().await.unwrap();
        t.take_up().await;
        t.tick().await;
        let waiting = t.rubric().await;
        assert_eq!(
            waiting.phase,
            if sealed { AWAITING_JUDGES } else { "pending" }
        );
        assert_eq!(waiting.wait_until, Some(until));
        assert_eq!(generation(&waiting), generation(&before));
        t.check_calls(u64::from(sealed), &[]).await;
        t.release_quota(waiting).await;
        let done = t.check_score(1).await;
        if sealed {
            assert_eq!(generation(&done), generation(&before));
        }
        t.dir.close().await;
    }
}

#[tokio::test]
async fn a_permanent_pin_mismatch_is_not_a_quota_wait_or_a_replacement() {
    let t = Trial::start(true).await;
    t.provider.fake.judge_inventory.lock().unwrap()[1]
        .configuration
        .inventory_revision = Some("foreign-runtime".into());
    t.tick().await;
    t.tick().await;
    t.check_calls(1, &[]).await;
    let refused = t.rubric().await;
    assert_eq!(refused.phase, "terminal");
    assert_eq!(refused.outcome.as_deref(), Some("invalid_judge_panel"));
    assert_eq!(refused.wait_until, None);
    assert!(refused.evidence_hash.is_none());
    assert_eq!(analysis::score(&refused), None);
    t.dir.close().await;
}

#[tokio::test]
async fn a_cut_paid_turn_or_unknown_spend_never_blocks_the_objective() {
    for recovered_usage in [true, false] {
        let t = Trial::start(true).await;
        let s = &t.service;
        let mut a = t.rubric().await;
        a.output = Some("Invented answer".into());
        a.observed = Some(a.configuration.clone());
        a.started_at = Some(now());
        a.finished_at = Some(now());
        a.evidence_hash = Some(fixtures::seal(&s.store.root, &a, &json!([])).await.unwrap());
        let mut evidence = ordinary_judging::for_attempt(&s.store, &a, &t.version)
            .await
            .unwrap();
        NativeBackend::save_batch(
            &s.store,
            &mut a,
            &t.version,
            &mut evidence,
            t.seats.to_vec(),
            &[],
            b"Invented answer".to_vec(),
            None,
        )
        .await
        .unwrap();
        let batch = a.evaluations[0].details.as_ref().unwrap()["judgeBatchId"]
            .as_str()
            .unwrap()
            .to_owned();
        // In the second case a real vote precedes the unconfirmed dispatch.
        let index = if recovered_usage {
            0
        } else {
            ScriptedPanel {
                store: &s.store,
                version: &t.version,
                attempt: &mut a,
                batch: &batch,
                pause_after_first: false,
                sent: &t.provider.sent,
            }
            .ask(0, &t.seats[0])
            .await
            .unwrap();
            1
        };
        let mut cut = judge_abstention(
            &t.version,
            &t.seats[index],
            &batch,
            "Judge turn in flight".into(),
        );
        cut.details = Some(json!({"judgeBatchId":batch, "sessionId":"invented-cut",
            "requestKey":format!("benchmark:{}:judge:{batch}:{index}", a.id),
            "usageComplete":false,"inFlight":true}));
        if recovered_usage {
            settle_interrupted_judge(
                &mut cut,
                Some(TokenUsage {
                    input: Some(7),
                    cost: Some(0.01),
                    schema: "native".into(),
                    ..Default::default()
                }),
            );
        }
        a.evaluations.push(cut);
        a.phase = "terminal".into();
        a.outcome = Some("pending_review".into());
        a.reason = Some(JUDGING_STOPPED.into());
        s.store.save_attempt(&a).await.unwrap();
        s.store.recover().await.unwrap();
        s.reconcile_judges().await.unwrap();
        let prior = t.rubric().await;
        let receipt = prior.evaluations.last().unwrap();
        assert!(!in_flight(receipt));
        assert_eq!(
            receipt.details.as_ref().unwrap()["usageComplete"],
            recovered_usage
        );
        assert_eq!(receipt.usage.is_some(), recovered_usage);
        if recovered_usage {
            assert_eq!(
                s.control(&t.run.id, "resume").await.unwrap().state,
                "running"
            );
        } else {
            t.take_up().await;
        }
        t.tick().await;
        t.tick().await;
        t.check_calls(1, &t.seats[..index]).await;
        let saved = t.rubric().await;
        assert_eq!(saved.phase, "terminal");
        assert_eq!(generation(&saved), generation(&prior));
        assert_eq!(json!(saved.evaluations), json!(prior.evaluations));
        assert_eq!(analysis::score(&saved), None);
        assert!(frozen::validate_evidence(&t.version.manifest, &saved, now()).is_err());
        t.dir.close().await;
    }
}

#[tokio::test]
async fn restart_during_dispatch_never_replaces_the_uncertain_candidate() {
    let t = Trial::start(true).await;
    let s = &t.service;
    let mut a = t.rubric().await;
    a.phase = "dispatching".into();
    a.started_at = Some(now());
    a.session_id = Some("invented-candidate-session".into());
    s.store.save_attempt(&a).await.unwrap();
    s.store.recover().await.unwrap();
    t.tick().await;
    assert_eq!(
        t.rubric().await.outcome.as_deref(),
        Some("dispatch_uncertain")
    );
    assert_eq!(t.provider.fake.calls.load(SeqCst), 0);
    s.control(&t.run.id, "resume").await.unwrap();
    t.tick().await;
    t.tick().await;
    t.check_calls(1, &[]).await;
    let saved = t.rubric().await;
    assert_eq!(saved.session_id, a.session_id);
    assert_eq!(saved.outcome.as_deref(), Some("dispatch_uncertain"));
    assert_eq!(analysis::score(&saved), None);
    t.dir.close().await;
}

#[tokio::test]
async fn restart_asks_only_the_missing_exact_seat_on_the_original_answer() {
    let t = Trial::start(false).await;
    t.provider.pause_after_first.store(true, SeqCst);
    t.tick().await;
    let partial = t.rubric().await;
    assert_eq!(partial.phase, AWAITING_JUDGES);
    assert_eq!(analysis::score(&partial), None);
    t.check_calls(1, &t.seats[..1]).await;
    t.service.store.recover().await.unwrap();
    // An already paid judge may disappear from inventory.
    t.provider.fake.judge_inventory.lock().unwrap().remove(0);
    t.service.control(&t.run.id, "resume").await.unwrap();
    let done = t.check_score(1).await;
    assert_eq!(generation(&done), generation(&partial));
    assert_eq!(
        json!(done.evaluations[..partial.evaluations.len()]),
        json!(partial.evaluations)
    );
    t.dir.close().await;
}

#[tokio::test]
async fn a_paid_text_receipt_cannot_hide_under_another_role_or_runtime() {
    let t = Trial::start(false).await;
    t.provider.pause_after_first.store(true, SeqCst);
    t.tick().await;
    let partial = t.rubric().await;
    let recover = |a: &Attempt| selector_judging::saved_batch(a, &t.version.manifest, &t.seats);
    assert_eq!(recover(&partial).unwrap().unwrap().asked, t.seats[..1]);
    for field in ["provenance", "runtimeRevision"] {
        let mut mixed = partial.clone();
        let vote = mixed
            .evaluations
            .iter_mut()
            .find(|e| valid_vote(e))
            .unwrap();
        if field == "provenance" {
            vote.provenance = "objective".into();
        } else {
            vote.details.as_mut().unwrap()[field] = json!("foreign-runtime");
        }
        assert_eq!(analysis::score(&mixed), None, "{field}");
        assert!(recover(&mixed).is_err(), "{field}");
    }
    t.check_calls(1, &t.seats[..1]).await;
    t.dir.close().await;
}

#[tokio::test]
async fn dispatch_deadline_stops_a_partial_panel_without_erasing_the_paid_vote() {
    let t = Trial::start(false).await;
    t.provider.pause_after_first.store(true, SeqCst);
    t.tick().await;
    let partial = t.rubric().await;
    t.check_calls(1, &t.seats[..1]).await;
    let mut expired = t.run.request.clone();
    expired.execution_limits = Some(RunExecutionLimits {
        retry_policy: RunRetryPolicy::Automatic,
        dispatch_not_after_ms: Some(now() - 1),
    });
    t.service
        .store
        .set_run_request(&t.run.id, &expired)
        .await
        .unwrap();
    t.service.store.recover().await.unwrap();
    let error = t.service.control(&t.run.id, "resume").await.unwrap_err();
    assert_eq!(error.code, "dispatch_deadline");
    t.tick().await;
    t.check_calls(1, &t.seats[..1]).await;
    let saved = t.rubric().await;
    assert_eq!(generation(&saved), generation(&partial));
    assert_eq!(json!(saved.evaluations), json!(partial.evaluations));
    assert_eq!(analysis::score(&saved), None);
    t.dir.close().await;
}

#[tokio::test]
async fn cancel_while_waiting_for_quota_keeps_the_answer_and_sends_no_vote() {
    use landing::Interleaving::*;
    for order in [BeforeSnapshot, AfterSnapshot, CancelBeforeClose] {
        let t = Trial::start(false).await;
        let until = now() + 3_600_000;
        t.provider.quota_after_answer.store(until, SeqCst);
        t.land(order).await;
        let waiting = t.waiting_answer(until).await;
        if !matches!(order, CancelBeforeClose) {
            assert_eq!(
                t.service.store.run_state(&t.run.id).await.unwrap(),
                "running"
            );
            t.service.control(&t.run.id, "cancel").await.unwrap();
        }
        assert_eq!(
            t.service.store.run_state(&t.run.id).await.unwrap(),
            "cancelling"
        );
        t.tick().await;
        exhaust(&t.run.id, ACCOUNT, now() - 1);
        t.tick().await;
        t.check_calls(1, &[]).await;
        assert_eq!(
            t.service.store.run_state(&t.run.id).await.unwrap(),
            "cancelled"
        );
        let saved = t.rubric().await;
        assert_eq!(saved.phase, "terminal");
        assert_eq!(saved.outcome.as_deref(), Some("pending_review"));
        assert_eq!(saved.wait_until, None);
        assert_eq!(generation(&saved), generation(&waiting));
        assert_eq!(json!(saved.evaluations), json!(waiting.evaluations));
        assert_eq!(analysis::score(&saved), None);
        t.dir.close().await;
    }
}

#[tokio::test]
async fn manual_rescore_finishes_the_saved_panel_without_rebuying_a_vote() {
    let t = Trial::start(false).await;
    t.provider.pause_after_first.store(true, SeqCst);
    t.tick().await;
    t.service.control(&t.run.id, "cancel").await.unwrap();
    t.tick().await;
    let partial = t.rubric().await;
    assert_eq!(partial.phase, "terminal");
    assert_eq!(partial.outcome.as_deref(), Some("pending_review"));
    assert_eq!(analysis::score(&partial), None);
    t.check_calls(1, &t.seats[..1]).await;

    let result = t.service.rescore(&partial.id).await;
    t.check_calls(1, &t.seats).await;
    let done = result.unwrap();
    assert_eq!(done.outcome.as_deref(), Some("judged"));
    assert_eq!(analysis::score(&done), Some(0.8));
    assert_eq!(generation(&done), generation(&partial));
    assert_eq!(done.evaluations.len(), partial.evaluations.len() + 1);
    assert_eq!(
        json!(done.evaluations[..partial.evaluations.len()]),
        json!(partial.evaluations)
    );
    assert_eq!(json!(t.rubric().await), json!(done));
    assert!(t.service.rescore(&done.id).await.is_err());
    t.check_calls(1, &t.seats).await;
    assert_eq!(json!(t.rubric().await), json!(done));
    t.dir.close().await;
}
