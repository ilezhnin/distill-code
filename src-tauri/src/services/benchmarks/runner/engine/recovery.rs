//! Picking up what a restart interrupted.
use super::*;

const INTERRUPTED_ATTEMPTS: &str =
    "SELECT data_json FROM attempts WHERE phase='interrupted' ORDER BY rowid";

impl BenchmarkService {
    /// Receipt collection and checking are managed, cancellable flights, not
    /// housekeeping awaits. A store recovers one receipt at a time while its
    /// other eligible candidates and panels continue through normal admission.
    pub(in super::super) async fn recover_interrupted(
        self: &Arc<Self>,
        flights: &mut tokio::task::JoinSet<()>,
        tried: &mut std::collections::HashSet<String>,
    ) -> Result<()> {
        let interrupted = sqlx::query_scalar::<_, String>(INTERRUPTED_ATTEMPTS)
            .fetch_all(&self.store.pool)
            .await?;
        let root_scope = self.store.root.display().to_string();
        let lane = format!("recovery:{}", root_scope);
        for data in interrupted {
            let a: Attempt = serde_json::from_str(&data)?;
            if a.wait_until.is_some_and(|until| until > now())
                || (tried.contains(&a.id) && a.wait_until.is_none())
                || self.active.lock().await.contains_key(&a.id)
            {
                continue;
            }
            let run = self.store.run(&a.run_id).await?;
            let version = self.store.carried_version(&a.version_id).await?;
            let scope = evaluation_preparation_scope(&root_scope, &version.manifest);
            let job = format!("evaluation:{}", a.id);
            let Some(preparing) = admission_window::begin(&scope, &job) else {
                continue;
            };
            // Planning checks keep the configuration's seat just as a freshly
            // completed turn does; recovery does not create a new paid turn.
            let workers = if checks_without_its_seat(&a, &version) {
                Vec::new()
            } else {
                let account = format!(
                    "{}\u{1f}{}",
                    a.configuration.provider_id,
                    a.configuration.account_id.as_deref().unwrap_or_default()
                );
                vec![WorkerReservation {
                    lane: crate::services::benchmarks::analysis::configuration_key(
                        &a.configuration,
                    ),
                    account_slots: account_slots(
                        &run.id,
                        &quota_scope(&a.configuration),
                        &pace_key(&self.store, &account),
                    ),
                    account,
                    lane_slots: attempts_at_once(&run.request, &a.configuration) as usize,
                }]
            };
            let Some(cancel) = self
                .claim_workers(
                    &run.id,
                    Seat {
                        id: &a.id,
                        lane: &lane,
                        lane_slots: 1,
                        account: "",
                        account_slots: usize::MAX,
                        model: "",
                        model_slots: usize::MAX,
                    },
                    workers,
                )
                .await
            else {
                continue;
            };
            let id = a.id.clone();
            tried.insert(id.clone());
            let service = self.clone();
            let preparing = Arc::new(preparing.observe());
            flights.spawn(async move {
                let result = AssertUnwindSafe(service.recover_one(
                    a,
                    &run.request,
                    &version,
                    cancel,
                    &scope,
                    &job,
                    preparing.clone(),
                ))
                .catch_unwind()
                .await;
                // The observer drops on every exit, including a checker panic.
                drop(preparing);
                service.finish_flight(&id, &id, result).await;
            });
            break;
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn recover_one(
        &self,
        mut a: Attempt,
        request: &RunRequest,
        version: &BenchmarkVersion,
        mut cancel: watch::Receiver<bool>,
        scope: &str,
        job: &str,
        preparing: Arc<admission_window::ObservedJob>,
    ) -> Result<()> {
        let recovered = if version.manifest.workflow.is_some() {
            crate::services::benchmarks::workflow::recover(self, a.clone(), version.clone()).await?
        } else {
            self.backend.recover(&self.store, a.clone()).await?
        };
        match recovered {
            Some(mut restored) => {
                // A recovered prefix waits for an explicit resume before another paid step.
                if restored.phase == "pending" {
                    if !request.automatic_retry() {
                        restored.phase = "terminal".into();
                        restored.outcome = Some("interrupted".into());
                        restored.reason = Some("Recovered workflow prefix retained; this run forbids another dispatch after interruption".into());
                        restored.finished_at = Some(now());
                    } else if version.manifest.workflow.is_none() {
                        // Back in the queue, a standalone try takes its
                        // clock with it, as after any requeue.
                        drop_collection_clock(&self.store, &mut restored).await?;
                    }
                    self.store.save_attempt(&restored).await?;
                    return Ok(());
                }
                if restored.outcome.as_deref() == Some("completed") {
                    // Save newly recovered output before a fallible checker;
                    // panic/cancellation cleanup must keep its sealed receipt.
                    restored.phase = "interrupted".into();
                    restored.wait_until = None;
                    self.store.save_attempt(&restored).await?;
                    // An excluded test's answer counts nowhere, so nothing
                    // checks it. It settles as one whose check is still owed,
                    // which a Resume asks for once the exclusion is lifted.
                    let excluded = match self
                        .store
                        .require_counted_versions(std::slice::from_ref(&restored.version_id))
                        .await
                    {
                        Ok(_) => None,
                        Err(error) if error.code == "version_excluded" => Some(error),
                        Err(error) => return Err(error),
                    };
                    if !self.backend.paces_preparation() {
                        preparing.admitted();
                    }
                    let admission = preparing.clone();
                    let evaluate = sandbox::with_workload_admission(
                        move || admission.admitted(),
                        self.backend.evaluate_output(
                            &version.manifest,
                            restored.output.as_deref().unwrap_or_default(),
                        ),
                    );
                    let evaluation = if *cancel.borrow() {
                        Err(BenchmarkError::new(
                            "cancelled",
                            "Recovered evaluation cancelled",
                        ))
                    } else if let Some(error) = excluded {
                        Err(error)
                    } else {
                        tokio::select! {
                            result = evaluate => result,
                            _ = cancel.changed() => Err(BenchmarkError::new(
                                "cancelled", "Recovered evaluation cancelled",
                            )),
                        }
                    };
                    if evaluation.is_ok() {
                        preparing.admitted();
                    }
                    if preparing.finished() {
                        self.wake.notify_one();
                    }
                    match evaluation {
                        Ok(e) => {
                            if restored
                                .reason
                                .as_deref()
                                .is_some_and(|reason| reason.starts_with(EVALUATION_WAIT))
                            {
                                restored.reason = None;
                            }
                            restored.wait_until = None;
                            restored.outcome = Some(e.verdict.clone());
                            restored.evaluations.push(e);
                        }
                        // Nothing graded the sealed generation: it stays
                        // interrupted, and a later pass asks again without
                        // recovering the turn again, as long as its run
                        // goes on. The run waits for it.
                        Err(e)
                            if unstarted_refusal(&e)
                                && restored.evidence_hash.is_some()
                                && !matches!(
                                    self.store.run_state(&restored.run_id).await?.as_str(),
                                    "cancelling" | "cancelled"
                                ) =>
                        {
                            admission_window::refused(scope, job);
                            restored.phase = "interrupted".into();
                            restored.reason = Some(format!("{EVALUATION_WAIT}: {}", e.message));
                            restored.wait_until =
                                Some(now() + admission_window::RETRY.as_millis() as i64);
                            self.store.save_attempt(&restored).await?;
                            self.changed().await;
                            return Ok(());
                        }
                        // As in `settle`: the candidate's own past its
                        // job's ceiling is its answer, scored 0. Left as an
                        // evaluator error it stayed unscored, and every
                        // resume ran the same check into the same ceiling.
                        Err(e) => {
                            restored.outcome = Some(evaluation_failure_outcome(&e).into());
                            restored.reason = Some(e.message);
                        }
                    }
                }
                // A recovered answer keeps its votes. A cut or inconsistent
                // dispatch leaves only its own cell for inspection.
                let receipt = if request.uses_selector_panel(&version.manifest) {
                    selector_judging::check_receipt(&restored, &version.manifest)
                } else {
                    Ok(())
                };
                if let Err(error) = receipt {
                    selector_judging::hold(&mut restored, &error);
                } else if request.automatic_retry() && self.awaits_panel(&restored, version).await?
                {
                    restored.phase = AWAITING_JUDGES.into();
                    restored.reason = Some(JUDGING_STOPPED.into());
                } else {
                    restored.phase = "terminal".into();
                }
                self.store.save_attempt(&restored).await?;
                self.changed().await;
            }
            None if request.uses_selector_panel(&version.manifest)
                && a.outcome.as_deref() == Some("interrupted")
                && selector_judging::before_dispatch(&a) =>
            {
                a.phase = "terminal".into();
                a.outcome = Some("infrastructure_failure".into());
                a.reason =
                    Some("The application stopped before the candidate prompt was sent".into());
                a.finished_at = Some(now());
                self.store.save_attempt(&a).await?;
                self.changed().await;
            }
            None => {
                a.phase = "terminal".into();
                a.outcome = Some("dispatch_uncertain".into());
                a.reason = Some(if request.uses_selector_panel(&version.manifest) {
                    "Remote acceptance cannot be established after restart. Repeating this frozen measurement could charge twice."
                } else if request.automatic_retry() {
                    "Remote acceptance cannot be established after restart; the run continues with its other tests, and this case starts over when the run resumes"
                } else {
                    "Remote acceptance cannot be established after restart; this run forbids a replacement dispatch and requires operator inspection"
                }.into());
                a.finished_at = Some(now());
                self.store.save_attempt(&a).await?;
                self.changed().await;
            }
        }
        Ok(())
    }
}

#[tokio::test]
async fn idle_recovery_skips_completed_attempts() {
    use sqlx::Row;
    let dir = crate::test_support::TempRoot::new();
    let store = crate::services::benchmarks::store::Store::open(dir.path())
        .await
        .unwrap();
    dir.register(&store.pool);
    let plan = sqlx::query(&format!("EXPLAIN QUERY PLAN {INTERRUPTED_ATTEMPTS}"))
        .fetch_all(&store.pool)
        .await
        .unwrap()
        .into_iter()
        .map(|row| row.get::<String, _>("detail"))
        .collect::<Vec<_>>();
    assert!(
        plan.iter()
            .any(|line| line.contains("attempts_interrupted")),
        "{plan:?}"
    );
    dir.close().await;
}

/// The app ended before the check of a sealed answer, and its test was
/// excluded before the next start: the version itself, or the one that
/// carries it now.
#[tokio::test]
async fn an_interrupted_answer_of_an_excluded_test_is_kept_unchecked() {
    use super::super::tests::{request, setup};
    use std::sync::atomic::Ordering;
    for carried in [false, true] {
        let (dir, s, backend) = setup().await;
        let mut request = request(&s).await;
        request.repetitions = 1;
        let run = s.start_run(request).await.unwrap();
        let version = s.store.version(&run.request.version_ids[0]).await.unwrap();
        let mut sealed = run.attempts[0].clone();
        sealed.phase = "collecting".into();
        sealed.outcome = Some("completed".into());
        sealed.output = Some(version.manifest.evaluator.known_good.clone());
        let seal = fixtures::seal(&s.store.root, &sealed, &serde_json::json!({})).await;
        sealed.evidence_hash = Some(seal.unwrap());
        s.store.save_attempt(&sealed).await.unwrap();
        let mut excluded = version.id.clone();
        if carried {
            let mut changed = version.manifest.clone();
            changed.evaluator.expected = serde_json::json!({"invented": "other"}).to_string();
            changed.evaluator.known_good = changed.evaluator.expected.clone();
            changed.evaluator.known_bad = "null".into();
            changed.evaluator.revision = "invented-revision-2".into();
            excluded = s.republish_evaluator(changed).await.unwrap().id;
        }
        s.store.exclude_version(&excluded).await;
        s.store.recover().await.unwrap();
        for _ in 0..2 {
            s.tick().await.unwrap();
        }
        assert_eq!(backend.evaluations.load(Ordering::SeqCst), 0);
        let kept = s.store.attempt(&sealed.id).await.unwrap();
        assert_eq!(kept.phase, "terminal");
        assert_eq!(kept.outcome.as_deref(), Some("evaluation_error"));
        assert!(kept.reason.unwrap().contains("excluded"));
        assert!(kept.evaluations.is_empty());
        assert_eq!(kept.output, sealed.output);
        assert_eq!(kept.evidence_hash, sealed.evidence_hash);

        // Once the exclusion is lifted, a Resume checks the same answer.
        s.store.lift_exclusion(&excluded).await;
        s.control(&run.id, "resume").await.unwrap();
        for _ in 0..2 {
            s.tick().await.unwrap();
        }
        let checked = s.store.attempt(&sealed.id).await.unwrap();
        assert_eq!(checked.evaluations.len(), 1);
        assert_eq!(checked.output, sealed.output);
        assert_eq!(backend.evaluations.load(Ordering::SeqCst), 1);
        assert_eq!(backend.calls.load(Ordering::SeqCst), 0);
        dir.close().await;
    }
}
