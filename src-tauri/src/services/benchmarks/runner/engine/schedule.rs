//! The scheduler: the loop, a tick, filling free seats, starting an attempt.
use super::*;

/// How often a tick that lasts recovers, bakes and admits campaign work
/// again, as it does when it starts.
const HOUSEKEEPING_EVERY: Duration = if cfg!(test) {
    Duration::from_millis(200)
} else {
    Duration::from_secs(5)
};

impl BenchmarkService {
    pub async fn run_loop(self: Arc<Self>) {
        if let Err(error) = self.reconcile_qualification_judges().await {
            log::warn!(
                "[benchmarks] qualification reconciliation failed: {}",
                error.message
            );
        }
        if let Err(error) = self.reconcile_judges().await {
            log::warn!(
                "[benchmarks] judge reconciliation failed: {}",
                error.message
            );
        }
        if let Err(error) = self.repair_saved_judge_assessments().await {
            log::warn!(
                "[benchmarks] judge assessment repair failed: {}",
                error.message
            );
        }
        // Chats of attempts that settled while Flock was closed, and those
        // earlier builds kept, go once the judges above are reconciled.
        self.sweep_settled_sessions(true);
        // Beside the loop: checking a run's runtime can take minutes.
        tauri::async_runtime::spawn(self.clone().take_up_app_stopped_runs());
        loop {
            if let Err(error) = self.tick().await {
                log::warn!("[benchmarks] runner paused: {}", error.message);
            }
            tokio::select! {_ = self.wake.notified()=>{},_ = tokio::time::sleep(Duration::from_secs(1))=>{}}
        }
    }

    pub(in super::super) async fn tick(self: &Arc<Self>) -> Result<()> {
        let mut kept = Instant::now();
        // Attempts and judge panels in flight, each its own task; each settles
        // its own attempt and frees its slot, and the next fill takes the slot
        // up again.
        let mut flights = tokio::task::JoinSet::new();
        // Each attempt and panel starts at most once a tick, so one that goes
        // straight back to the queue waits for the next tick; an attempt put
        // back with a wait starts again once the wait is over.
        let mut tried = std::collections::HashSet::new();
        // Recovery owns ordinary flights too: a slow local checker must not
        // stop this loop from dispatching unrelated turns and judge panels.
        let maintained = self.housekeeping(&mut flights, &mut tried).await;
        // A failed dispatch still lets what already flies land.
        let dispatched = if maintained.is_ok() {
            self.fill(&mut flights, &mut tried).await
        } else {
            Ok(())
        };
        // The tick lasts while anything flies; the next one settles runs left
        // with nothing to do.
        while !flights.is_empty() {
            tokio::select! {
                result = flights.join_next() => {
                    if let Some(Err(error)) = result {
                        log::error!("[benchmarks] worker task failed: {error}");
                    }
                }
                _ = self.wake.notified() => {}
                _ = tokio::time::sleep(Duration::from_secs(1)) => {}
            }
            if flights.is_empty() {
                if maintained.is_ok() {
                    // Drain the interrupted receipts one at a time before an
                    // operator resumes their campaign; other work can still
                    // be filled while each recovered checker runs.
                    self.recover_interrupted(&mut flights, &mut tried).await?;
                    if flights.is_empty() {
                        // Journal the recovered first observations while the
                        // campaign is still stopped, without dispatching any
                        // replacement turn or waiting for the next tick.
                        crate::services::benchmarks::workflow_campaign::tick(self).await?;
                    }
                }
                if flights.is_empty() {
                    break;
                }
            }
            // Under nonstop measurement a tick hardly ends, so what starts one
            // also runs on its own clock while it lasts.
            if maintained.is_ok() && kept.elapsed() >= HOUSEKEEPING_EVERY {
                kept = Instant::now();
                if let Err(error) = self.housekeeping(&mut flights, &mut tried).await {
                    log::warn!("[benchmarks] housekeeping paused: {}", error.message);
                }
            }
            if maintained.is_ok() {
                if let Err(error) = self.fill(&mut flights, &mut tried).await {
                    log::warn!("[benchmarks] dispatch paused: {}", error.message);
                }
            }
        }
        maintained.and(dispatched)
    }

    /// Recovers interrupted attempts, bakes closed windows and admits due
    /// campaign work: at the start of every tick, and every
    /// [`HOUSEKEEPING_EVERY`] within one.
    pub(in super::super) async fn housekeeping(
        self: &Arc<Self>,
        flights: &mut tokio::task::JoinSet<()>,
        tried: &mut std::collections::HashSet<String>,
    ) -> Result<()> {
        self.store.beat(now()).await?;
        self.recover_interrupted(flights, tried).await?;
        self.sweep_settled_sessions(false);
        self.bake_closed_windows().await?;
        crate::services::benchmarks::campaigns::tick(self).await?;
        crate::services::benchmarks::workflow_campaign::tick(self).await
    }

    /// Bakes every run whose window closed, once nothing of it flies. A
    /// rendering still before its judges keeps the run open until the
    /// verdict, as its generation is paid for; no other cell starts. One of an
    /// excluded test is asked no judge: its verdict would count nowhere.
    async fn bake_closed_windows(&self) -> Result<()> {
        let at = now();
        // A campaign owns first attempts across its whole repetition series;
        // ordinary sitting expiry must not supersede them, so its runs are
        // not listed.
        for id in self
            .store
            .unbaked_run_ids(at - crate::services::benchmarks::analysis::RUN_WINDOW_MS)
            .await?
        {
            if self.flying(&id).await > 0 {
                continue;
            }
            let mut run = self.store.run(&id).await?;
            // A sealed generation still waiting for its evaluation is part of
            // the sitting.
            if run.attempts.iter().any(|a| a.phase == "interrupted") {
                continue;
            }
            if self.stop_judging_excluded(&run).await? {
                run = self.store.run(&id).await?;
            }
            if run.attempts.iter().any(|a| a.phase == AWAITING_JUDGES) {
                if !matches!(run.state.as_str(), "running" | "pausing" | "cancelling") {
                    self.store.set_run_state(&run.id, "running").await?;
                }
                continue;
            }
            self.bake(&run, at).await?;
        }
        Ok(())
    }

    /// Starts what may run now and settles runs that paused, were cancelled or
    /// have nothing left. Runs take turns; workflows sharing reserved worker
    /// accounts are admitted oldest first.
    pub(in super::super) async fn fill(
        self: &Arc<Self>,
        flights: &mut tokio::task::JoinSet<()>,
        tried: &mut std::collections::HashSet<String>,
    ) -> Result<()> {
        crate::services::benchmarks::workflow_campaign::refill(self).await?;
        let mut queues = Vec::new();
        // Take the mark before reading any plan or attempt. A landing
        // between that read and the flight count can leave new work behind.
        let since: i64 =
            sqlx::query_scalar("SELECT COALESCE(MAX(sequence),0) FROM benchmark_events")
                .fetch_one(&self.store.pool)
                .await?;
        let runs = self.store.active_runs().await?;
        #[cfg(test)]
        Self::after_test_run_snapshot().await;
        let scope = self.store.root.display().to_string();
        restore_saved_waits(&runs, &scope);
        for run in runs {
            match run.state.as_str() {
                "pausing" => {
                    if self.flying(&run.id).await == 0 {
                        self.store.set_run_state(&run.id, "paused").await?;
                        self.changed().await;
                    }
                    continue;
                }
                "cancelling" => {
                    if self.flying(&run.id).await == 0 {
                        self.finish_cancelling(run).await?;
                    }
                    continue;
                }
                "running" => {}
                _ => continue,
            }
            let run = self.take_up_refilled_accounts(run).await?;
            if judge_watchdog::check_queue(self, &run, now()).await? {
                continue;
            }
            // A rendering a pause or busy judges held back is judged beside the
            // run's generations; the run completes only once none is waiting.
            if let Some(id) = ready_judge(&run, &scope, tried) {
                self.start_waiting_judge(&run, id, flights, tried).await;
            }
            if queue_parked(&run, &scope) {
                continue;
            }
            let mut ready = self.dispatchable(&run, now()).await?;
            if ready.is_empty() {
                self.close_if_nothing_is_left(&run, since).await?;
                continue;
            }
            self.hand_to_accounts_with_room(&run, &mut ready).await;
            queues.push((run, ready.into_iter()));
        }
        // An older workflow waiting for several accounts keeps its place
        // on each of them. Disjoint accounts can still make progress.
        let mut waiting_accounts = std::collections::BTreeSet::new();
        loop {
            let mut started = false;
            for (run, ready) in &mut queues {
                for (a, version) in ready.by_ref() {
                    // The sandbox refused a turn of this kind a moment ago:
                    // the cells of the other kind go on meanwhile.
                    if lane_parked(&scope, &a) {
                        continue;
                    }
                    // A tick lasts while anything of any run flies. A cell put
                    // back with a wait starts again once it has waited it out,
                    // one that waited for local resources once its lane may
                    // ask again; one put straight back waits for the next tick.
                    if tried.contains(&a.id)
                        && !resource_waiting(&a)
                        && a.wait_until.is_none_or(|until| until > now())
                    {
                        continue;
                    }
                    if self
                        .start(run, a, version, flights, tried, &mut waiting_accounts)
                        .await?
                    {
                        started = true;
                        break;
                    }
                }
            }
            if !started {
                return Ok(());
            }
        }
    }

    /// Ends a cancelled run once nothing of it flies: its pending cells settle
    /// as cancelled, and a sealed answer awaiting judges keeps its output and
    /// only lacks its verdict.
    async fn finish_cancelling(&self, run: BenchmarkRun) -> Result<()> {
        for mut a in run.attempts {
            if a.phase == "pending" {
                a.phase = "terminal".into();
                a.outcome = Some("cancelled".into());
                a.wait_until = None;
                a.finished_at = Some(now());
                self.store.save_attempt(&a).await?;
            } else if a.phase == AWAITING_JUDGES {
                self.stop_judging(&a.id).await?;
            }
        }
        self.store.set_run_state(&run.id, "cancelled").await?;
        self.changed().await;
        Ok(())
    }

    /// Settles the sealed answers of `run` that wait for judges although an
    /// exclusion keeps their test out of every result. Returns whether there
    /// were any.
    async fn stop_judging_excluded(&self, run: &BenchmarkRun) -> Result<bool> {
        let waiting = || run.attempts.iter().filter(|a| a.phase == AWAITING_JUDGES);
        let versions: Vec<_> = waiting().map(|a| a.version_id.clone()).collect();
        if versions.is_empty() {
            return Ok(false);
        }
        let counted = self.store.counted_versions(&versions).await?;
        let mut stopped = false;
        for a in waiting().filter(|a| !counted.contains_key(&a.version_id)) {
            self.stop_judging(&a.id).await?;
            stopped = true;
        }
        if stopped {
            self.changed().await;
        }
        Ok(stopped)
    }

    /// Settles a sealed answer that waits for judges without its verdict.
    async fn stop_judging(&self, id: &str) -> Result<()> {
        let mut waiting = self.store.attempt(id).await?;
        waiting.phase = "terminal".into();
        waiting.reason = Some(JUDGING_STOPPED.into());
        waiting.wait_until = None;
        self.store.save_attempt(&waiting).await
    }

    /// Closes a run with nothing ready when nothing of it flies, waits for
    /// judges or is held: for its provider, for a time of its own, or
    /// interrupted. Cells left for the operator, or an unusable panel that
    /// stopped judging, have not completed the measurement: the run then
    /// waits for the operator with its paid answers kept.
    async fn close_if_nothing_is_left(&self, run: &BenchmarkRun, since: i64) -> Result<()> {
        if self.flying(&run.id).await != 0 {
            return Ok(());
        }
        let mut needs_operator = false;
        for a in &run.attempts {
            // Only a pending cell left for the operator can stop with
            // the run. Every other unfinished cell keeps it open.
            if a.phase != "terminal" {
                if a.phase != "pending" || !left_for_operator(a) {
                    return Ok(());
                }
                needs_operator = true;
            }
            needs_operator |= (run.request.judge_policy.is_some() && selector_judging::held(a))
                || (a.outcome.as_deref() == Some("pending_review")
                    && a.reason.is_some()
                    && crate::services::benchmarks::analysis::score(a).is_none());
        }
        if needs_operator {
            let why = Stop::NothingCanGoOn {
                revision: run.revision,
                since,
            };
            self.stop_for_operator(&run.id, why).await?;
        } else if self
            .store
            .finish_if_unchanged(&run.id, "completed", run.revision, since)
            .await?
        {
            self.changed().await;
        }
        Ok(())
    }

    /// Starts `a` if its configuration, account and the app have a free slot.
    pub(in super::super) async fn start(
        self: &Arc<Self>,
        run: &BenchmarkRun,
        mut a: Attempt,
        version: Arc<BenchmarkVersion>,
        flights: &mut tokio::task::JoinSet<()>,
        tried: &mut std::collections::HashSet<String>,
        waiting_accounts: &mut std::collections::BTreeSet<String>,
    ) -> Result<bool> {
        if self.refuses_replay(run, &mut a).await? {
            return Ok(false);
        }
        // A configuration flies as many attempts as its run was admitted
        // with, within its account's and the app's slots.
        let concurrency = if a.configuration.execution_profile == "workflow_policy" {
            self.store
                .workflow_campaign_concurrency(&run.request.request_key)
                .await?
        } else {
            crate::services::benchmarks::workflow_campaign::CampaignConcurrency::SERIAL
        };
        let concurrent_workflow = concurrency.concurrent();
        let lane = if concurrent_workflow {
            format!("workflow-root:{}", a.id)
        } else {
            crate::services::benchmarks::analysis::configuration_key(&a.configuration)
        };
        let provider = &a.configuration.provider_id;
        let account = if concurrent_workflow {
            String::new()
        } else {
            format!(
                "{provider}\u{1f}{}",
                a.configuration.account_id.as_deref().unwrap_or_default()
            )
        };
        // A quota handoff can have changed the account since dispatchable.
        if !account.is_empty()
            && (left_for_operator(&a)
                || provider_held(&run.id, &account)
                || self.waits_for_its_sign_in(&run.id, &account).await)
        {
            return Ok(false);
        }
        let id = a.id.clone();
        let seat = Seat {
            id: &id,
            lane: &lane,
            lane_slots: attempts_at_once(&run.request, &a.configuration) as usize,
            account: &account,
            account_slots: account_slots(
                &run.id,
                &quota_scope(&a.configuration),
                &pace_key(&self.store, &account),
            ),
            model: &a.configuration.model_id,
            model_slots: model_slots(
                &run.id,
                &quota_scope(&a.configuration),
                &pace_key(&self.store, &account),
                &a.configuration.model_id,
            ),
        };
        // A v3 root holds every worker its policy may select for the whole
        // trajectory. A v4 root holds none here: each step takes its decided
        // worker in `acquire_step_worker` and gives it back when it ends.
        let reserve_workers = concurrent_workflow
            && concurrency.admission
                == crate::services::benchmarks::workflow_campaign::WorkerAdmission::ReservedPool;
        let workers = if reserve_workers {
            Self::policy_workers(run, &concurrency)?
        } else {
            Vec::new()
        };
        let accounts: Vec<_> = workers
            .iter()
            .map(|worker| worker.account.clone())
            .collect();
        if accounts
            .iter()
            .any(|account| waiting_accounts.contains(account))
        {
            waiting_accounts.extend(accounts);
            return Ok(false);
        }
        // A cell without a free seat waits without probing the host: a fill
        // passes every pending cell, and most of them wait for a seat. An
        // ordinary cell also waits while the attempts already in preparation
        // fill the window the sandbox's recent answers allow.
        let prepares = self.backend.paces_preparation()
            && version.manifest.workflow.is_none()
            && a.configuration.execution_profile != "workflow_policy";
        let scope =
            admission_window::turn_scope(&self.store.root.display().to_string(), &a.configuration);
        if !self.has_room(&seat, &workers).await || !admission_window::has_room(&scope) {
            waiting_accounts.extend(accounts);
            return Ok(false);
        }
        // Reserve before the host probe so a full queue is asked by one
        // candidate after the shared wait, never by every pending cell. Its
        // place in the window ends with the flight that owns it, however that
        // flight ends, or here on any return before the flight starts.
        let Some(preparing) = admission_window::begin(&scope, &id) else {
            waiting_accounts.extend(accounts);
            return Ok(false);
        };
        if !self.host_admits(&a, &scope).await? {
            return Ok(false);
        }
        let Some(cancel_rx) = self.claim_workers(&run.id, seat, workers).await else {
            waiting_accounts.extend(accounts);
            return Ok(false);
        };
        if !account.is_empty() {
            self.record_account_load(run, &mut a, &account).await;
        }
        if let Err(error) =
            fixtures::verify_blob(&self.store.root, &version.content_hash, &version.manifest).await
        {
            self.release(&id).await;
            return Err(error);
        }
        // Judges run only where the saved plan reserved their calls; known
        // before the paid turn.
        let judge_budget = self.judge_budget(run, &version).await;
        tried.insert(a.id.clone());
        if !self.mark_preparing(run, &mut a).await? {
            return Ok(false);
        }
        // Tell the app the attempt started, so a run's view shows which test
        // runs now and since when, not only which ones finished.
        self.changed().await;
        let (service, run) = (self.clone(), run.clone());
        if !prepares {
            admission_window::admitted(&scope, &id);
        }
        flights.spawn(async move {
            let _preparing = preparing;
            let result = AssertUnwindSafe(service.run_attempt(
                &run,
                a,
                Arc::unwrap_or_clone(version),
                judge_budget,
                cancel_rx,
            ))
            .catch_unwind()
            .await;
            service.finish_flight(&id, &id, result).await;
        });
        Ok(true)
    }

    /// A run that forbids retries never replays an attempt that had started:
    /// the attempt settles as an uncertain dispatch, a cell the run lost.
    /// Whether it did.
    async fn refuses_replay(&self, run: &BenchmarkRun, a: &mut Attempt) -> Result<bool> {
        if run.request.automatic_retry()
            || !(a.started_at.is_some()
                || a.session_id.is_some()
                || a.host_run_id.is_some()
                || !a.workflow_steps.is_empty())
        {
            return Ok(false);
        }
        a.phase = "terminal".into();
        a.outcome = Some("dispatch_uncertain".into());
        a.reason = Some("This run forbids replay of a previously started attempt".into());
        a.finished_at = Some(now());
        self.store.save_attempt(a).await?;
        self.cell_lost(run, &quota_scope(&a.configuration)).await?;
        Ok(true)
    }

    /// An account whose limit ran out under this run hands its ready tests to
    /// another account of the provider that has room. Which one is asked once
    /// for all of them, since the answer reads the accounts' files and a
    /// large run has hundreds of tests ready every second.
    async fn hand_to_accounts_with_room(
        &self,
        run: &BenchmarkRun,
        ready: &mut [(Attempt, Arc<BenchmarkVersion>)],
    ) {
        if !run.request.automatic_retry() {
            return;
        }
        let mut elsewhere = std::collections::HashMap::new();
        for (a, _) in ready {
            let Some(account) = a.configuration.account_id.clone() else {
                continue;
            };
            if !exhausted(&run.id, &account) {
                continue;
            }
            if !elsewhere.contains_key(&account) {
                let other = self.room_elsewhere(&run.id, &a.configuration).await;
                elsewhere.insert(account.clone(), other);
            }
            if let Some(other) = &elsewhere[&account] {
                a.configuration.account_id = Some(other.clone());
            }
        }
    }

    /// The workers a workflow root reserves for its whole trajectory: every
    /// candidate its policy may select.
    fn policy_workers(
        run: &BenchmarkRun,
        concurrency: &crate::services::benchmarks::workflow_campaign::CampaignConcurrency,
    ) -> Result<Vec<WorkerReservation>> {
        let policy = run.request.workflow_policy.as_ref().ok_or_else(|| {
            BenchmarkError::new(
                "invalid_workflow_policy",
                "Workflow worker policy is absent",
            )
        })?;
        let mut worker_request = run.request.clone();
        worker_request.parallelism = Some(concurrency.lane_parallelism());
        let workers: Vec<_> = policy
            .candidates
            .iter()
            .filter(|candidate| {
                policy.mode != "fixed"
                    || policy.fixed_candidate_id.as_deref() == Some(candidate.id.as_str())
            })
            .map(|candidate| WorkerReservation {
                lane: crate::services::benchmarks::analysis::configuration_key(candidate),
                account: format!(
                    "{}\u{1f}{}",
                    candidate.provider_id,
                    candidate.account_id.as_deref().unwrap_or_default()
                ),
                lane_slots: attempts_at_once(&worker_request, candidate) as usize,
                account_slots: account_slots_within(
                    &run.id,
                    &quota_scope(candidate),
                    concurrency.account_slots,
                ),
            })
            .collect();
        if workers.is_empty() {
            return Err(BenchmarkError::new(
                "invalid_workflow_policy",
                "Workflow has no reservable worker",
            ));
        }
        Ok(workers)
    }

    /// Asks the host whether `a` may start now. A refusal for room parks the
    /// lane at `scope` and leaves its reason and the next ask on the stored
    /// cell, without an account handoff that only its start makes; every
    /// other cell of the lane stays quietly queued.
    async fn host_admits(&self, a: &Attempt, scope: &str) -> Result<bool> {
        let Err(error) = self.backend.resource_admission(&a.configuration).await else {
            return Ok(true);
        };
        let error = diagnostics::record(
            &self.store,
            a,
            "candidate_admission",
            error,
            None,
            json!({"retryAfterMs": admission_window::RETRY.as_millis() as u64, "dispatched": false}),
        )
        .await;
        if error.code != "resource_busy" {
            return Err(error);
        }
        admission_window::refused(scope, &a.id);
        let mut waiting = self.store.attempt(&a.id).await?;
        waiting.reason = Some(format!("Waiting for local resources: {}", error.message));
        waiting.wait_until = Some(now() + admission_window::RETRY.as_millis() as i64);
        self.store.save_attempt(&waiting).await?;
        self.changed().await;
        Ok(false)
    }

    /// Notes how loaded `account` is as the attempt starts on it. The account
    /// flies a turn from now: a restart measures its pace's staleness from
    /// here even before the turn ends.
    async fn record_account_load(&self, run: &BenchmarkRun, a: &mut Attempt, account: &str) {
        let turns = self
            .active
            .lock()
            .await
            .values()
            .filter(|flight| flight.uses_account(account))
            .count();
        a.account_load = Some(AccountLoad {
            turns: u32::try_from(turns).unwrap_or(u32::MAX),
            limit: u32::try_from(account_slots(
                &run.id,
                &quota_scope(&a.configuration),
                &pace_key(&self.store, account),
            ))
            .unwrap_or(u32::MAX),
        });
        account_pace::record_flight(&pace_key(&self.store, account), now());
    }

    /// Saves `a` as preparing, and whether its flight may go. The claim holds
    /// a lane, account and model seat: a store failure from here on, or a
    /// run that stopped meanwhile, releases it, and the cell waits again
    /// instead of reading as preparing with no flight until a restart.
    async fn mark_preparing(&self, run: &BenchmarkRun, a: &mut Attempt) -> Result<bool> {
        a.phase = "preparing".into();
        a.started_at = Some(now());
        if a.reason
            .as_deref()
            .is_some_and(|reason| reason.starts_with("Waiting for local resources"))
            || waits_on_account(a)
        {
            a.reason = None;
        }
        // A wait ends when its cell starts; only a new one lets it start
        // again within this tick.
        a.wait_until = None;
        if let Err(error) = self.store.save_attempt(a).await {
            self.release(&a.id).await;
            return Err(error);
        }
        let state = self.store.run_state(&run.id).await;
        if state.as_deref().is_ok_and(|state| state == "running") {
            return Ok(true);
        }
        a.phase = "pending".into();
        a.started_at = None;
        let saved = self.store.save_attempt(a).await;
        self.release(&a.id).await;
        // A state that could not be read is the failure to report; the save
        // of the waiting cell was then best effort.
        state?;
        saved?;
        Ok(false)
    }

    /// The pending attempts ready to dispatch. In a run admitted before author
    /// cells were measured, a pending cell whose candidate authored the case
    /// settles as excluded here, without any model call. A cell whose
    /// provider is held (see [`hold_provider_until`]) waits, one left for
    /// the operator (see [`leave_for_operator`]) stays, and nothing starts
    /// once the run's window closed.
    pub(in super::super) async fn dispatchable(
        &self,
        run: &BenchmarkRun,
        at: i64,
    ) -> Result<Vec<(Attempt, Arc<BenchmarkVersion>)>> {
        let mut ready = Vec::new();
        if at >= crate::services::benchmarks::analysis::window_closes(run)
            && !self
                .store
                .workflow_campaign_owns(&run.request.request_key)
                .await?
        {
            return Ok(ready);
        }
        let mut versions: std::collections::HashMap<String, Arc<BenchmarkVersion>> =
            std::collections::HashMap::new();
        let mut alternatives = std::collections::HashMap::new();
        for pending in run.attempts.iter().filter(|a| {
            a.phase == "pending"
                && !provider_held(&run.id, &a.configuration.provider_id)
                && !left_for_operator(a)
                && !pending_waiting(a, &self.store.root.display().to_string(), at)
        }) {
            let scope = quota_scope(&pending.configuration);
            let mut pending = pending.clone();
            if provider_held(&run.id, &scope) {
                let spare = learned::of(&run.id, |state| {
                    state.sign_in_waits.get(&scope).cloned().flatten()
                });
                let Some(other) = spare.filter(|spare| {
                    spare.until > at
                        && may_move_for_renewal(run, &pending)
                        && account_available(&run.id, &pending.configuration, &spare.id)
                        && spare.supports(&pending.configuration)
                }) else {
                    continue;
                };
                if !alternatives.contains_key(&scope) {
                    let accounts = self.renewal_accounts(&pending.configuration).await;
                    alternatives.insert(scope.clone(), accounts);
                }
                if !alternatives[&scope].contains(&other.id) {
                    continue;
                }
                pending.configuration.account_id = Some(other.id.clone());
            }
            if !versions.contains_key(&pending.version_id) {
                let version = self.store.version_shared(&pending.version_id).await?;
                versions.insert(pending.version_id.clone(), version);
            }
            let version = &versions[&pending.version_id];
            // A cell of a case its candidate wrote is settled here unsent.
            let authored = !run.request.measures_author_cells()
                && crate::services::benchmarks::routing::authored_by_candidate(
                    &version.manifest,
                    &pending.configuration,
                );
            if !authored {
                ready.push((pending, version.clone()));
                continue;
            }
            let mut excluded = pending;
            excluded.phase = "terminal".into();
            excluded.outcome = Some("excluded".into());
            excluded.reason = Some("authored by this candidate".into());
            excluded.finished_at = Some(now());
            self.store.save_attempt(&excluded).await?;
            self.changed().await;
        }
        if ready.is_empty() {
            return Ok(ready);
        }
        let lengths = self.case_lengths(run).await?;
        Ok(grouped_by_cell(run, ready, &lengths))
    }
}

/// Whether `run` has pending cells and each of them prepares in a lane that
/// waits after a refusal, so none could start now.
fn queue_parked(run: &BenchmarkRun, scope: &str) -> bool {
    let mut pending = run
        .attempts
        .iter()
        .filter(|a| a.phase == "pending")
        .peekable();
    pending.peek().is_some() && pending.all(|a| lane_parked(scope, a))
}

/// Restores, once per store after a restart, the waits the cells saved: the
/// longest wait of a lane's cells for local resources parks that lane again.
fn restore_saved_waits(runs: &[BenchmarkRun], scope: &str) {
    let evaluations = admission_window::evaluation_scope(scope);
    let mut lanes = std::collections::BTreeMap::from([
        (scope.to_owned(), 0),
        (admission_window::repository_scope(scope), 0),
        (evaluations.clone(), 0),
    ]);
    for a in runs.iter().flat_map(|run| &run.attempts) {
        let (Some(until), Some(reason)) = (a.wait_until, a.reason.as_deref()) else {
            continue;
        };
        let lane = if reason.starts_with(EVALUATION_WAIT) {
            matches!(a.phase.as_str(), "collecting" | "interrupted").then(|| evaluations.clone())
        } else if reason.starts_with("Waiting for local resources") {
            match a.phase.as_str() {
                "pending" => Some(admission_window::turn_scope(scope, &a.configuration)),
                AWAITING_JUDGES => Some(scope.to_owned()),
                _ => None,
            }
        } else {
            None
        };
        if let Some(longest) = lane.and_then(|lane| lanes.get_mut(&lane)) {
            *longest = until.max(*longest);
        }
    }
    for (lane, until) in lanes {
        let left = until.saturating_sub(now()).max(0) as u64;
        admission_window::restore(&lane, Duration::from_millis(left));
    }
}

/// The answer of `run` whose panel may be asked now, the one that waited
/// longest for it. A refused panel must not monopolize every resource probe:
/// answers are ordered by their last opportunity, or by when an untried one
/// became ready, so fresh arrivals cannot starve older work.
fn ready_judge(
    run: &BenchmarkRun,
    scope: &str,
    tried: &std::collections::HashSet<String>,
) -> Option<String> {
    run.attempts
        .iter()
        .filter(|a| {
            a.phase == AWAITING_JUDGES
                && admission_window::has_room(scope)
                && (judge_discovery_waiting(a)
                    || a.wait_until.is_none_or(|until| until <= now()))
                // Temporary waits must resume within a long tick.
                // Busy accounts/renderers have a bounded retry time;
                // preparation waits follow the shared window instead.
                && (!tried.contains(&a.id)
                    || a.wait_until.is_some()
                    || judging_deferred(a))
        })
        .min_by_key(|a| {
            a.phase_times
                .as_ref()
                .and_then(|times| times.get("judgeStarted"))
                .copied()
                .or(a.finished_at)
                .or(a.started_at)
                .unwrap_or_default()
        })
        .map(|a| a.id.clone())
}

#[cfg(test)]
mod tests {
    use super::super::super::super::service::take_up::Look;
    use super::super::super::tests::{creative, creative_request, publish, setup};
    use super::*;
    use std::sync::atomic::Ordering;

    /// The app ended while sealed answers of a run waited for their judges,
    /// and a test of the run was excluded before the next start. The closing
    /// window ends the sitting without paying a judge for that test.
    #[tokio::test]
    async fn a_closing_window_asks_no_judge_about_an_excluded_test() {
        for beside_a_clean_test in [false, true] {
            let (dir, s, backend) = setup().await;
            let mut request = creative_request(&s).await;
            let excluded = request.version_ids[0].clone();
            if beside_a_clean_test {
                let mut draft = creative();
                draft.name = "Invented clean brief".into();
                draft.task_family = "invented-clean-brief".into();
                request.version_ids.push(publish(&s, draft).await.id);
                request.max_executions = 8;
            }
            let run = s.start_run(request).await.unwrap();
            backend
                .judge_quota_until
                .store(now() + 60_000, Ordering::SeqCst);
            for _ in 0..3 {
                s.tick().await.unwrap();
            }
            backend.judge_quota_until.store(0, Ordering::SeqCst);
            for attempt in &run.attempts {
                let mut waiting = s.store.attempt(&attempt.id).await.unwrap();
                assert_eq!(waiting.phase, AWAITING_JUDGES);
                waiting.reason = None;
                waiting.wait_until = None;
                s.store.save_attempt(&waiting).await.unwrap();
            }
            let calls = backend.calls.load(Ordering::SeqCst);
            assert_eq!(calls, run.attempts.len() as u64);
            let of = |id: &str| {
                let found = run.attempts.iter().find(|a| a.version_id == id);
                found.unwrap().id.clone()
            };
            let paid = s.store.attempt(&of(&excluded)).await.unwrap();

            s.store.recover().await.unwrap();
            s.store.exclude_version(&excluded).await;
            assert!(matches!(s.take_up(&run.id).await.unwrap(), Look::Left(_)));
            sqlx::query("UPDATE run_plans SET created_at=? WHERE id=?")
                .bind(now() - crate::services::benchmarks::analysis::RUN_WINDOW_MS - 60_000)
                .bind(&run.id)
                .execute(&s.store.pool)
                .await
                .unwrap();
            s.bake_closed_windows().await.unwrap();

            let closing = s.store.run(&run.id).await.unwrap();
            let stopped = s.store.attempt(&paid.id).await.unwrap();
            assert_eq!(stopped.phase, "terminal");
            let mut judged = Vec::new();
            if beside_a_clean_test {
                // The clean answer is still owed its verdict.
                assert_eq!(closing.state, "running");
                assert_eq!(stopped.reason.as_deref(), Some(JUDGING_STOPPED));
                assert_eq!(stopped.outcome, paid.outcome);
                judged.push(of(&run.request.version_ids[1]));
            } else {
                assert_eq!(closing.state, "completed");
                assert!(closing.baked_at.is_some());
            }
            for _ in 0..3 {
                s.tick().await.unwrap();
            }
            assert_eq!(*backend.judged_attempts.lock().unwrap(), judged);
            assert_eq!(backend.calls.load(Ordering::SeqCst), calls);
            let sealed = s.store.run(&run.id).await.unwrap();
            assert_eq!(sealed.state, "completed");
            assert!(sealed.baked_at.is_some());
            // The paid answer is kept without a verdict.
            let kept = s.store.attempt(&paid.id).await.unwrap();
            assert!(kept.output.is_some());
            assert_eq!(kept.output, paid.output);
            assert_eq!(kept.evidence_hash, paid.evidence_hash);
            assert_eq!(kept.evaluations.len(), paid.evaluations.len());
            dir.close().await;
        }
    }
}
