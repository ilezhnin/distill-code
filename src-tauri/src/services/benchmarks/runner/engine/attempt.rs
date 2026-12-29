//! One attempt from dispatch to the end of its try.
use super::*;

/// Records when `attempt` reached `phase` (see `Attempt::phase_times`).
pub(in super::super) fn mark_phase(attempt: &mut Attempt, phase: &str) {
    attempt
        .phase_times
        .get_or_insert_with(Default::default)
        .insert(phase.into(), now());
}

/// Drops the native clock a standalone attempt's try froze when the try goes
/// back to the queue, so the next try is timed from its own start: time in
/// the queue (a pause, a refusal for room, a quota wait) never spends the
/// next try's wall budget. A sealed attempt keeps it.
pub(in super::super) async fn drop_collection_clock(
    store: &Store,
    attempt: &mut Attempt,
) -> Result<()> {
    if collection_context::discard_clock(store, attempt).await? {
        attempt.collection_context = None;
    }
    Ok(())
}

/// The host request key of an attempt's candidate turn. A turn the host
/// refused before any provider call returns the attempt to the queue, and the
/// next dispatch starts at a new time, so it never meets the refused record.
pub(in super::super) fn dispatch_key(attempt: &Attempt) -> String {
    format!("benchmark:{}", turn_owner(attempt))
}

/// The owner of an attempt's candidate session. The host keeps one session
/// and one turn per owner, so a turn tried again after a refusal needs a new
/// owner as well as a new key; both carry the start time.
pub(in crate::services::benchmarks) fn turn_owner(attempt: &Attempt) -> String {
    format!("{}:{}", attempt.id, attempt.started_at.unwrap_or_default())
}

/// Only a fresh ordinary test may follow an account handoff. A workflow
/// with saved steps or a research run keeps its selected account.
pub(super) fn may_move_for_renewal(run: &BenchmarkRun, a: &Attempt) -> bool {
    run.request.automatic_retry()
        && run.request.workflow_policy.is_none()
        && a.configuration.account_id.is_some()
        && a.configuration.execution_profile != "workflow_policy"
        && a.workflow_steps.is_empty()
        && a.started_at.is_none()
        && !reached_provider(a)
        && a.evidence_hash.is_none()
}

impl BenchmarkService {
    /// Runs one attempt to its settlement, as the runner always has.
    pub(in super::super) async fn run_attempt(
        &self,
        run: &BenchmarkRun,
        a: Attempt,
        version: BenchmarkVersion,
        judge_budget: Option<std::result::Result<bool, String>>,
        cancel_rx: watch::Receiver<bool>,
    ) -> Result<()> {
        let result = if let Err(error) = self
            .check_selector_dispatch(run, &a, &version, judge_budget.as_ref())
            .await
        {
            Err(error)
        } else if version.manifest.workflow.is_some() {
            let executed = crate::services::benchmarks::workflow::execute(
                self,
                a.clone(),
                version.clone(),
                run.request.timeout_seconds,
                cancel_rx.clone(),
            )
            .await;
            let account = format!(
                "{}\u{1f}{}",
                a.configuration.provider_id,
                a.configuration.account_id.as_deref().unwrap_or_default()
            );
            let paced = pace_key(&self.store, &account);
            match &executed {
                Ok(root) => pace_workflow(&paced, root, None),
                Err(error) => {
                    if let Ok(saved) = self.store.attempt(&a.id).await {
                        pace_workflow(&paced, &saved, Some(error));
                    }
                }
            }
            executed
        } else {
            let unstarted = || async {
                self.store
                    .attempt(&a.id)
                    .await
                    .is_ok_and(|saved| saved.phase == "preparing" && !reached_provider(&saved))
            };
            let executed = preparation_watchdog::bounded(
                self.backend.execute(
                    &self.store,
                    a.clone(),
                    version.clone(),
                    run.request.timeout_seconds,
                    cancel_rx.clone(),
                ),
                preparation_watchdog::PREPARATION_LIMIT,
                preparation_watchdog::CHECK_EVERY,
                unstarted,
            )
            .await;
            if executed
                .as_ref()
                .is_ok_and(|done| checks_without_its_seat(done, &version))
                && self.release_turn_seat(&a.id).await
            {
                // The next attempt prepares while this answer is checked.
                self.wake.notify_one();
            }
            let account = format!(
                "{}\u{1f}{}",
                a.configuration.provider_id,
                a.configuration.account_id.as_deref().unwrap_or_default()
            );
            let paced = pace_key(&self.store, &account);
            match &executed {
                Ok(done) => pace_turn(&paced, done, None),
                Err(error) => {
                    if let Ok(saved) = self.store.attempt(&a.id).await {
                        pace_turn(&paced, &saved, Some(error));
                    }
                }
            }
            executed
        };
        // The generation released its sandbox. A refused queue can now check
        // again, while this sealed answer proceeds to evaluation and judging.
        let lane =
            admission_window::turn_scope(&self.store.root.display().to_string(), &a.configuration);
        if admission_window::finished(&lane, &a.id) {
            self.wake.notify_one();
        }
        // The cancel signal stays live through judging.
        let result = match result {
            Ok(mut completed) => {
                mark_phase(&mut completed, "checkStarted");
                let stop = JudgeStop::run(&run.id, cancel_rx);
                // A republication that changed only the evaluator while the
                // turn ran evaluates it, as it evaluated the settled ones.
                match self.store.carried_version(&version.id).await {
                    Ok(evaluated) => self.settle(completed, &evaluated, judge_budget, stop).await,
                    Err(error) => Err(error),
                }
            }
            Err(error) => Err(error),
        };
        match result {
            Ok(mut completed) => {
                quota_recovered(&run.id, &quota_scope(&a.configuration));
                served_on_usage(&run.id, &a.configuration);
                sign_in_admitted(&a);
                completed.phase = self.settled_phase(run, &completed).await?.into();
                if completed.phase == "terminal" && judge_quota_waiting(&completed) {
                    completed.wait_until = None;
                }
                if run.request.uses_selector_panel(&version.manifest)
                    && completed.outcome.as_deref() == Some("infrastructure_failure")
                {
                    if let Err(error) =
                        selector_judging::check_failure(&self.store, &completed).await
                    {
                        selector_judging::hold(&mut completed, &error);
                        return self.store.save_attempt(&completed).await;
                    }
                }
                let retry = retry_after_turn(run, &version, &mut completed);
                self.store.save_attempt(&completed).await?;
                if retry && self.store.run_state(&run.id).await? == "running" {
                    self.measure_again(run, completed).await?;
                }
            }
            Err(error) => self.try_failed(run, &a, &version, error).await?,
        }
        Ok(())
    }

    /// Opens an idle credit for a workflow root that goes back to the queue
    /// with its native root clock running, so the wait is not spent from its
    /// wall budget. A campaign root never continues mid-trajectory, so it
    /// never gets one.
    pub(in super::super) async fn idle_root(&self, root: &Attempt) -> Result<()> {
        if root.configuration.execution_profile == "workflow_policy" {
            return Ok(());
        }
        self.store
            .open_root_credit(&root.id, &root.run_id, now(), "idle")
            .await
    }

    /// Discards what a try no provider saw left behind, so the cell's next
    /// admission is its first: a root-pinned workflow's prepared steps and
    /// the clocks they froze. False when something must stay: a research
    /// workflow's committed step decisions, or a step the store shows a
    /// provider saw.
    pub(in super::super) async fn forget_unstarted_try(
        &self,
        attempt: &Attempt,
        version: &BenchmarkVersion,
    ) -> Result<bool> {
        if version.manifest.workflow.is_none() {
            return Ok(true);
        }
        if attempt.configuration.execution_profile == "workflow_policy"
            && !attempt.workflow_steps.is_empty()
        {
            return Ok(false);
        }
        // A campaign root that never started a step times its next
        // admission afresh too: its root clock and any step clock its
        // preparation froze go with the prepared steps.
        crate::services::benchmarks::workflow::discard_unstarted(&self.store, attempt).await
    }

    /// The account list is local. Recheck the switch, billing and usage on
    /// each pass over the queue, including for a previously checked spare.
    pub(super) async fn renewal_accounts(&self, c: &Configuration) -> Vec<String> {
        let result = async {
            let credits = crate::services::benchmarks::credits::spend(&self.store.root)
                .await?
                .allows();
            self.backend.renewal_accounts(c, credits).await
        }
        .await;
        result.unwrap_or_else(|error| {
            log::warn!(
                "[benchmarks] cannot check alternative accounts during renewal: {}",
                error.code
            );
            Vec::new()
        })
    }

    /// Probe only on the refused flight. A listing may take a CLI round
    /// trip and must never block the scheduler or send a model prompt.
    pub(super) async fn renewal_spare(
        &self,
        run_id: &str,
        c: &Configuration,
        until: i64,
    ) -> Option<String> {
        for id in self.renewal_accounts(c).await {
            if !account_available(run_id, c, &id) {
                continue;
            }
            let inventory = match self
                .backend
                .unattended_inventory(&c.provider_id, Some(&id), false)
                .await
            {
                Ok(rows) => rows,
                Err(error) => {
                    log::warn!(
                        "[benchmarks] cannot verify an alternative account's models: {}",
                        error.code
                    );
                    continue;
                }
            };
            let spare = RenewalHandoff {
                id,
                inventory,
                until,
            };
            if spare.supports(c)
                && self.renewal_accounts(c).await.contains(&spare.id)
                && account_available(run_id, c, &spare.id)
            {
                let id = spare.id.clone();
                learned::of(run_id, |state| {
                    if let Some(slot) = state.sign_in_waits.get_mut(&quota_scope(c)) {
                        *slot = Some(Arc::new(spare));
                    }
                });
                return Some(id);
            }
        }
        None
    }

    /// Another enabled account of `configuration`'s provider whose limit has
    /// not run out under `run_id`, the default first.
    pub(in super::super) async fn room_elsewhere(
        &self,
        run_id: &str,
        configuration: &Configuration,
    ) -> Option<String> {
        let credits = crate::services::benchmarks::credits::spend(&self.store.root)
            .await
            .is_ok_and(|spend| spend.allows());
        self.backend
            .accounts(&configuration.provider_id, credits)
            .await
            .unwrap_or_default()
            .into_iter()
            .filter(|id| {
                configuration.account_id.as_ref() != Some(id)
                    && !exhausted(run_id, id)
                    && !account_left(run_id, &format!("{}\u{1f}{id}", configuration.provider_id))
            })
            // Prefer an immediately usable account. If the only one with
            // quota is renewing, queue there for its short hold instead of
            // waiting hours for the original account's quota reset.
            .min_by_key(|id| {
                provider_held(run_id, &format!("{}\u{1f}{id}", configuration.provider_id))
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::benchmarks::runner::tests::*;

    #[tokio::test]
    async fn a_retried_turn_gets_a_new_owner_and_key() {
        let (dir, s, _) = setup().await;
        let run = s.start_run(request(&s).await).await.unwrap();
        let mut attempt = s.store.run(&run.id).await.unwrap().attempts.remove(0);
        attempt.started_at = Some(1);
        let (owner, key) = (turn_owner(&attempt), dispatch_key(&attempt));
        attempt.started_at = Some(2);
        assert_ne!(turn_owner(&attempt), owner);
        assert_ne!(dispatch_key(&attempt), key);
        dir.close().await;
    }
}
