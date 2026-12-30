//! Starting a turn and running a prompt through it.
use super::*;
use crate::services::agent_host::bridge::{prompt_withheld, OpenTurn};
use crate::services::plugin_host::{chat_feed, context};

struct PluginTurn<'a> {
    claim: context::DispatchClaim<'static>,
    record: &'a SessionRecord,
    run_id: &'a str,
    started: &'a mut bool,
}

impl Inner {
    // Background sends carry the ordinary chat receipt. Keep it for the
    // executor admission below, but never attach another message's decision.
    pub(super) fn plugin_executor_matches(meta: &Value, chat: &str, message: &str) -> bool {
        meta.get("executorSelection").is_none_or(|link| {
            let key = format!("chat:{chat}:message:{message}");
            link == &json!({"decisionKey": key, "logicalRunId": key})
        })
    }

    pub(super) async fn start_turn_with_admission(
        self: &Arc<Self>,
        mut params: Value,
        mut ids: TurnIds,
        task_admission: Option<tokio::sync::OwnedMutexGuard<()>>,
    ) -> Result<Value, Value> {
        // When the renderer's prompt reached the host (see `stopped_after`);
        // taken out before the prompt's `_meta` is recorded or sent.
        let arrival = Self::take_arrival(&mut params);
        check_owned_deadline(ids.owned_deadline)?;
        let session_id =
            protocol::session_id(&params).ok_or_else(|| invalid_params("sessionId required"))?;
        let prompt = params
            .get_mut("prompt")
            .map(Value::take)
            .unwrap_or_else(|| Value::Array(vec![]));
        let mut meta = params
            .get_mut("_meta")
            .map(Value::take)
            .unwrap_or_else(|| json!({}));
        drop(params);
        let dispatch = Self::take_plugin_turn(&mut meta)?;
        let mut record = self.session_record(&session_id).await?;
        let plugin = if let Some(id) = dispatch {
            let text = Self::plugin_text(&prompt)?;
            let claim = context::claim_dispatch(&id, &session_id, text)
                .map_err(|_| Self::plugin_refused("guard_stale"))?;
            if task_admission.is_some()
                || !Self::plugin_executor_matches(&meta, &session_id, &ids.message_id)
                || meta.get("flockNativeCommand").is_some()
                || meta.get("nativeSteering").is_some()
            {
                return Err(Self::plugin_refused("guard_stale"));
            }
            if self.active_run_id(&session_id).await.is_some() {
                claim.busy();
                return Err(Self::plugin_refused("guard_busy"));
            }
            let account = self
                .turn_account(&record.harness, record.account_id.as_deref())
                .await;
            claim
                .validate(&account)
                .map_err(|_| Self::plugin_refused("guard_stale"))?;
            ids.plugin_activity.clone_from(&claim.activity);
            Some(claim)
        } else {
            record = self.adopt_default_account(record).await?;
            if self.active_run_id(&session_id).await.is_none() {
                self.route_account_for_dispatch(&record, ids.allow_credits)
                    .await?;
                record = self.session_record(&session_id).await?;
            }
            None
        };
        let plugin_asked = plugin.is_some();
        let (bridge, _) = self.attach_session(&record).await?;
        let lock = self.attach_lock(&session_id).await;
        let admission = lock.lock().await;
        let current = self.session_record(&session_id).await?;
        if task_admission.is_some() {
            let (owner, _) = self
                .store
                .execution_owner(&session_id)
                .await
                .map_err(protocol::internal)?
                .ok_or_else(|| invalid_params("Task session lost native ownership"))?;
            self.require_owned_selection(&owner, &current)
                .await
                .map_err(protocol::internal)?;
        }
        if current.archived_at.is_some() {
            return Err(invalid_params(
                "Unarchive the session before sending a prompt",
            ));
        }
        if current.cwd != record.cwd
            || current.harness != record.harness
            || current.account_id != record.account_id
        {
            return Err(invalid_params(
                "Session changed while preparing the prompt; retry in its current workspace",
            ));
        }
        if provider_accounts::supports_managed_accounts(&current.harness) {
            let id = current
                .account_id
                .as_deref()
                .ok_or_else(|| invalid_params("Choose a signed-in account for this chat"))?;
            provider_accounts::resolve_account(&self.app, &current.harness, Some(id))
                .map_err(invalid_params)?;
        }
        // Always strip the renderer-internal marker first so it never leaks
        // into bridge `_meta` or stored transcript events, even on steers or
        // owned turns. Only honor it when the prompt is an unsteered, non-owned
        // single leading-`/` text block on a harness that parses native slash
        // commands.
        let had_native_marker = Self::take_native_command(&mut meta).is_some();
        let native_command = had_native_marker
            && task_admission.is_none()
            && Self::is_native_slash_prompt(&current.harness, &prompt);
        let executor_link = ExecutorLink::take(&mut meta.clone()).map_err(invalid_params)?;
        if executor_link
            .as_ref()
            .is_some_and(|link| link.decision_key.starts_with("owned-task:"))
            && task_admission.is_none()
        {
            return Err(invalid_params(
                "Task-bound executor keys require the native owned dispatch authority",
            ));
        }
        #[cfg(windows)]
        let scratch = self
            .scratch
            .admit(
                &session_id,
                executor_link
                    .as_ref()
                    .and_then(|link| link.decision_key.strip_prefix("wave:"))
                    .map(|key| key.split_once(":step:").map_or(key, |(wave, _)| wave)),
            )
            .await
            .map_err(|error| {
                // Nothing of the prompt is recorded or sent yet, so it stays
                // first in the chat's queue (LAWS/CHAT.md).
                protocol::error_with_data(
                    protocol::INTERNAL_ERROR,
                    format!("Cannot prepare session scratch: {error}"),
                    json!({ "dispatchStarted": false, "promptNotAccepted": true }),
                )
            })?;
        // A chat that came here from another agent owes this one the
        // conversation so far. Built before the turn is claimed: reading the
        // log means waiting for the event loop to catch up, and whatever a
        // freshly opened bridge session says about itself meanwhile would be
        // stamped onto the run as something the turn produced — which is what
        // stops a prompt the bridge then rejects from being withdrawn.
        // On a native slash-command turn, leave carryover and import handoff
        // untouched so both remain owed for the next ordinary turn.
        let carryover = if native_command {
            None
        } else {
            self.pending_carryover(&session_id).await?
        };
        // A chat loaded from a file owes the agent that transcript once. A
        // session that is already handing over its whole log covers the loaded
        // messages, so the extra block would only say them twice.
        let import_handoff = if native_command {
            None
        } else if carryover.is_some() {
            if let Err(error) = self
                .store
                .kv_delete(
                    crate::services::agent_host::transcript_import::HANDOFF_SCOPE,
                    &session_id,
                )
                .await
            {
                log::warn!(
                    "[agent-host] failed to drop the loaded-chat handoff of {session_id}: {error}"
                );
            }
            None
        } else {
            self.pending_import_handoff(&session_id).await?
        };
        // For the same reason, everything the bridge said before this prompt
        // is handled and stored before the turn is claimed and the prompt is
        // recorded. An update still queued would otherwise be stamped as this
        // turn's, and one still waiting for its commit would land in the log
        // after this prompt's rows. The previous turn's own tail is already in:
        // the host drains before a turn ends.
        self.drain_bridge_events().await?;
        check_owned_deadline(ids.owned_deadline)?;
        let account = if !native_command {
            Some(
                self.turn_account(&current.harness, current.account_id.as_deref())
                    .await,
            )
        } else {
            None
        };
        // The bridge session the prompt goes to is the one the runtime names
        // in the very lock the run is registered in. `attach_session` released
        // its own lock before returning, and a `reopen_on_model` that took it
        // in between closes the bridge session and opens another: one that
        // finished first is answered here with its new id, and one still in
        // flight left no runtime at all, which fails the prompt cleanly
        // instead of sending it into a session the bridge has already closed.
        //
        // The claimed turn is held open in the turn ledger, under the same
        // lock the claim is made in, for as long as this call runs it: a Stop
        // reads from there whether the prompt was written, and whether anyone
        // still owns the run (see `OpenTurn`).
        let (bridge_session_id, _turn) = {
            let mut sessions = self.sessions.lock().await;
            let runtime = sessions
                .get_mut(&session_id)
                .ok_or_else(|| protocol::internal("session vanished"))?;
            if self.shutdown_prepared.load(Ordering::SeqCst) {
                return Err(invalid_params("Flock is closing"));
            }
            if runtime.active_run_id().is_some() {
                if let Some(claim) = plugin {
                    claim.busy();
                    return Err(Self::plugin_refused("guard_busy"));
                }
            }
            if let Some(claim) = &plugin {
                if runtime.execution_profile.is_some()
                    || !runtime.serves(&current, bridge.generation())
                    || Self::stopped_after(&session_id, arrival)
                {
                    return Err(Self::plugin_refused("guard_stale"));
                }
                claim
                    .validate(account.as_ref().expect("plugin turn account"))
                    .map_err(|_| Self::plugin_refused("guard_stale"))?;
            }
            match Self::claim_turn(runtime, &ids) {
                Ok(bridge_session_id) => {
                    self.activity_generations
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .record(&runtime.harness, runtime.account_id.as_deref());
                    let turn = OpenTurn::open(&ids.run_id);
                    // A Stop that arrived before this prompt was not pressed
                    // for its turn (see `Inner::stop_runtime`).
                    if let Some(run) = runtime.run.as_mut() {
                        run.arrival = arrival;
                    }
                    // A Stop sent after this prompt, while it was on its way
                    // here, found no turn to stop: it stops this one.
                    if Self::stopped_after(&session_id, arrival) {
                        turn.stop();
                    }
                    (bridge_session_id, turn)
                }
                Err(active) if runtime.background.active_run_id().is_some() => {
                    return Err(protocol::error_with_data(
                        protocol::INVALID_PARAMS,
                        "The agent is processing a background result",
                        json!({"actualRunId": active}),
                    ));
                }
                Err(active_run_id) => {
                    return Err(protocol::error_with_data(
                        protocol::INVALID_PARAMS,
                        "A prompt is already running for this session",
                        json!({ "actualRunId": active_run_id }),
                    ));
                }
            }
        };
        // From the claim on, every return before the prompt is sent lets go
        // of the turn first (`release_turn`). The store read below used to
        // return through `?` with the run still claimed, and the chat refused
        // every prompt until its bridge died or Flock restarted (2026-11-25
        // hunt, D-1).
        let recorded = match self
            .record_user_prompt(&session_id, &prompt, &meta, &ids)
            .await
        {
            Ok(recorded) => recorded,
            Err(error) => {
                self.release_turn(&session_id, &ids.run_id).await;
                return Err(error);
            }
        };
        let turn_start = recorded
            .as_ref()
            .and_then(|recorded| recorded.event_ids.first().copied());
        drop(admission);
        let cancelled = match self.store.session_execution_cancelled(&session_id).await {
            Ok(cancelled) => cancelled,
            Err(error) => {
                self.release_turn(&session_id, &ids.run_id).await;
                return Err(protocol::internal(error));
            }
        };
        if cancelled {
            self.release_turn(&session_id, &ids.run_id).await;
            return Err(protocol::error_with_data(
                -32000,
                "Benchmark was cancelled before provider dispatch",
                json!({"kind":"cancelled"}),
            ));
        }
        if !plugin_asked {
            self.name_untitled_session(&record, &prompt);
        }
        // What is recorded is what the user sent; what the agent is sent
        // opens with what it missed.
        let carried = carryover.is_some();
        let imported = import_handoff.is_some();
        let mut owed = Vec::new();
        #[cfg(windows)]
        if let Some(room) = &scratch {
            owed.push(room.block());
        }
        let mut trello_turn = None;
        if !native_command && current.harness == "antigravity-acp" && task_admission.is_none() {
            match flock_trello::command_hint(&self.roots.root, &session_id, &current.cwd) {
                Ok(Some((block, context))) => {
                    owed.push(block);
                    trello_turn = Some(context);
                }
                Ok(None) => {}
                Err(error) => log::warn!("[agent-host] Could not describe Trello: {error}"),
            }
        }
        if let Some(block) = carryover.or(import_handoff) {
            owed.push(block);
        }
        let mut started = !plugin_asked;
        let plugin = plugin.map(|claim| PluginTurn {
            claim,
            record: &current,
            run_id: &ids.run_id,
            started: &mut started,
        });
        if plugin.is_none() {
            if let Some(account) = &account {
                owed.extend(Self::plugin_context(&session_id, account));
            }
            chat_feed::tap_turn_started(&session_id, &ids.run_id);
        }
        let sent = Self::envelope(&current.harness, prompt, owed, native_command);
        let mut result = self
            .run_prompt_with_admission(
                &bridge,
                &session_id,
                &bridge_session_id,
                sent,
                meta,
                task_admission,
                ids.owned_deadline,
                plugin,
                trello_turn,
            )
            .await;
        if !started {
            // Admission lost to cancellation or a changed selection during
            // preparation. No provider saw the prompt, even if an unrelated
            // bridge update arrived in the meantime.
            let undo = match recorded {
                Some(recorded) => {
                    self.store
                        .discard_prompt(&session_id, &recorded.event_ids, &recorded.undo)
                        .await
                }
                None => Ok(()),
            };
            self.release_turn(&session_id, &ids.run_id).await;
            undo.map_err(protocol::internal)?;
            return result;
        }
        if let Err(error) = &mut result {
            let dispatch_started = self
                .sessions
                .lock()
                .await
                .get(&session_id)
                .and_then(|runtime| runtime.run.as_ref())
                .is_none_or(|run| run.saw_update);
            let mut data = error
                .get("data")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            data.insert("dispatchStarted".into(), json!(dispatch_started));
            let quota_account = quota_identity(&record.harness, record.account_id.as_deref())
                .ok()
                .flatten()
                .map(|(account_id, _)| account_id);
            data.insert("accountId".into(), json!(quota_account));
            error["data"] = Value::Object(data);
            if let Some(account_id) = &quota_account {
                crate::services::provider_account_status::record_quota_error(
                    &self.app,
                    account_id,
                    record.model_id.as_deref(),
                    error,
                )
                .await;
            }
            Self::explain_refusal(error, &record.harness);
        }
        if result
            .as_ref()
            .is_ok_and(|result| result["stopReason"] == "cancelled")
        {
            chat_feed::tap_turn_stopping(&session_id, &ids.run_id);
        }
        // A served turn ends a refusal the account's status still shows.
        if result
            .as_ref()
            .is_ok_and(|result| result["stopReason"] != "cancelled")
        {
            if let Some((account_id, _)) =
                quota_identity(&record.harness, record.account_id.as_deref())
                    .ok()
                    .flatten()
            {
                crate::services::provider_account_status::record_served(&self.app, &account_id)
                    .await;
            }
        }
        match &mut result {
            // Only a turn the bridge saw through proves the agent has the
            // transcript. A failed one proves nothing either way — a bridge
            // that died took the prompt with it — and an agent told the same
            // history twice is a far smaller harm than one never told it. A
            // prompt a Stop kept from being written told the agent nothing.
            Ok(answer) if carried && !prompt_withheld(answer) => {
                if let Err(error) = self.store.clear_carryover(&session_id).await {
                    log::warn!(
                        "[agent-host] failed to settle the carry-over of {session_id}: {error}"
                    );
                }
            }
            Ok(answer) if imported && !prompt_withheld(answer) => {
                if let Err(error) = self
                    .store
                    .kv_delete(
                        crate::services::agent_host::transcript_import::HANDOFF_SCOPE,
                        &session_id,
                    )
                    .await
                {
                    log::warn!(
                        "[agent-host] failed to settle the loaded-chat handoff of {session_id}: {error}"
                    );
                }
            }
            Ok(_) => {}
            Err(error) => {
                let withdrawn = self.discard_rejected_prompt(&session_id, recorded).await;
                error["data"]["promptNotAccepted"] = json!(withdrawn);
                if !withdrawn {
                    // The turn did something before it failed, so its reply
                    // stays in the transcript — and so must the reason it
                    // stops where it does. The renderer that sent the prompt
                    // hears the error once in the reply; a renderer that
                    // reloads later, or opens this chat from a conductor's
                    // digest, reads it from here.
                    let reason = error["message"]
                        .as_str()
                        .filter(|message| !message.trim().is_empty())
                        .unwrap_or("The turn failed before the agent finished");
                    let mut pending = vec![(
                        session_id.clone(),
                        Self::turn_failed_update(&session_id, reason),
                    )];
                    if let Err(persist_error) = self.flush_pending_events(&mut pending).await {
                        log::warn!(
                            "[agent-host] failed to record why the turn of {session_id} failed: {persist_error}"
                        );
                    }
                    // Why the turn ended is otherwise only in the provider's
                    // words. A wave step goes on after a cut-off whether or
                    // not a spare account is ready, so it is told in a field.
                    if Self::cut_off_by_quota(error) {
                        error["data"]["cutOffByLimit"] = json!(true);
                    }
                    if let Some(spare) = self
                        .spare_account_after_quota(&record, error, ids.allow_credits)
                        .await
                    {
                        log::info!(
                            "[agent-host] {} ran out of its limit in the middle of a turn of {session_id}; {spare} is ready to go on",
                            record.account_id.as_deref().unwrap_or("its account")
                        );
                        error["data"]["continueOnAccount"] = json!(spare);
                    }
                }
                let automatic_routing = self
                    .automatic_account_switching(&record.harness)
                    .unwrap_or(false);
                if let (Some(link), Some(rejection)) = (
                    executor_link.as_ref(),
                    ReceiptRejection::quota_not_accepted(error, automatic_routing)
                        .or_else(|| {
                            ReceiptRejection::rate_limit_not_accepted(error, automatic_routing)
                        })
                        .or_else(|| {
                            // A benchmark or task runner decides itself what an
                            // outage does to its attempt.
                            executor_link
                                .as_ref()
                                .is_some_and(|link| !link.decision_key.starts_with("owned-task:"))
                                .then(|| {
                                    ReceiptRejection::outage_not_accepted(error, automatic_routing)
                                })?
                        }),
                ) {
                    // Keep the claim until the host's withdrawal proof is durable.
                    // Neither a renderer error flag nor a failed receipt permits retry.
                    // A refused proof never becomes durable: the decision stays
                    // claimed, and the prompt settles with its error instead
                    // of holding the session forever.
                    while let Err(error) = self
                        .store
                        .mark_executor_prompt_unaccepted(link, &session_id, &ids.run_id, &rejection)
                        .await
                    {
                        if let EvidenceError::Refused(error) = error {
                            log::error!(
                                "[agent-host] unaccepted executor proof refused, decision stays claimed: {error}"
                            );
                            break;
                        }
                        log::error!(
                            "[agent-host] unaccepted executor proof not committed: {error}"
                        );
                        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    }
                }
            }
        }
        if let Some(runtime) = self.sessions.lock().await.get_mut(&session_id) {
            Self::finish_turn(runtime, &ids.run_id, result.is_ok());
        }
        // The turn and its native steers are in the log. The prompt handler
        // drains the bridge before a turn ends. Store them the way their
        // replay reads them. An owned session's runner is still paging the
        // log and compacts it itself once it has read everything
        // (`AgentHost::compact_owned_events`).
        if let Some(from) = turn_start {
            let compacted = match self.store.execution_owner(&session_id).await {
                Ok(Some(_)) => Ok(None),
                Ok(None) => self.store.compact_events(&session_id, from).await.map(Some),
                Err(error) => Err(error),
            };
            if let Err(error) = compacted {
                log::warn!("[agent-host] turn of {session_id} keeps its raw event rows: {error}");
            }
        }
        chat_feed::tap_turn_ended(
            &session_id,
            &ids.run_id,
            chat_feed::Outcome::of_prompt(&result),
        );
        if result.is_ok() {
            if let Some(account_id) = &record.account_id {
                crate::services::provider_account_status::turn_ended(
                    &self.app,
                    account_id,
                    record.model_id.as_deref(),
                )
                .await;
            }
        }
        result
    }

    /// Whether the run `run_id` of a chat has had any of the agent's reply.
    pub(super) async fn run_saw_agent_message(&self, session_id: &str, run_id: &str) -> bool {
        self.sessions
            .lock()
            .await
            .get(session_id)
            .and_then(|runtime| runtime.run.as_ref())
            .is_some_and(|run| run.run_id == run_id && run.saw_agent_message)
    }

    /// The failures an Antigravity chat's turn ended on (see
    /// [`Self::hold_failure_notice`]), in the CLI's own words.
    async fn take_failure_notices(&self, session_id: &str, run_id: &str) -> Vec<String> {
        let mut sessions = self.sessions.lock().await;
        let Some(run) = sessions
            .get_mut(session_id)
            .and_then(|runtime| runtime.run.as_mut())
            .filter(|run| run.run_id == run_id)
        else {
            return Vec::new();
        };
        std::mem::take(&mut run.failure_notices)
            .iter()
            .filter_map(|params| {
                crate::services::agent_host::antigravity::failure_notice(&params["update"])
                    .map(str::to_owned)
            })
            .collect()
    }

    /// The failure a Kimi session recorded for the turn the host sent at
    /// `sent_at_ms`, if it recorded one (see `kimi::turn_outcome`). The CLI
    /// writes the record as the turn ends, a moment before it answers the
    /// prompt, so a record that does not show the turn yet is read again
    /// shortly; one that shows it ended cleanly settles the question at once.
    pub(super) async fn kimi_turn_failure(
        &self,
        bridge_session_id: &str,
        sent_at_ms: i64,
    ) -> Option<crate::services::agent_host::kimi::TurnFailure> {
        let env = self.spawn_env().await;
        let home = crate::services::agent_host::kimi::home(&env.shell_env)?;
        for attempt in 0..3 {
            if attempt > 0 {
                tokio::time::sleep(std::time::Duration::from_millis(150)).await;
            }
            let (home, session_id) = (home.clone(), bridge_session_id.to_string());
            let outcome = tokio::task::spawn_blocking(move || {
                crate::services::agent_host::kimi::turn_outcome(&home, &session_id, sent_at_ms)
            })
            .await
            .ok()?;
            match outcome {
                crate::services::agent_host::kimi::TurnOutcome::Failed(failure) => {
                    return Some(failure)
                }
                crate::services::agent_host::kimi::TurnOutcome::Ended => return None,
                crate::services::agent_host::kimi::TurnOutcome::Unknown => continue,
            }
        }
        None
    }

    /// Lets go of turn `run_id` of a chat, claimed by `claim_turn`, that ends
    /// before its prompt was sent; see [`Self::release_claim`].
    pub(super) async fn release_turn(&self, session_id: &str, run_id: &str) {
        if let Some(runtime) = self.sessions.lock().await.get_mut(session_id) {
            Self::release_claim(runtime, run_id);
        }
    }

    pub(super) fn finish_turn(runtime: &mut SessionRuntime, run_id: &str, success: bool) -> bool {
        if runtime.run.as_ref().is_none_or(|run| run.run_id != run_id) {
            return false;
        }
        runtime.touch();
        runtime.run = None;
        if success {
            super::steering::prune_native_steers(
                &mut runtime.native_steers,
                runtime.background.active_run_id(),
            );
        } else {
            runtime.background.cancel();
            runtime.native_steers.clear();
        }
        true
    }

    /// The cancellation handler expects a count of unsent messages removed.
    /// Unsent messages belong to the renderer and are never removed here.
    pub(super) fn release_claim(runtime: &mut SessionRuntime, run_id: &str) -> Option<usize> {
        Self::finish_turn(runtime, run_id, false).then_some(0)
    }

    /// Stores what the provider answered an owned (benchmark or task) turn,
    /// its `benchmark_turn_result`; nothing for an ordinary chat. Retried
    /// every `pause` until it commits, the policy of the executor receipt
    /// beside it, so there is no error a caller could put in place of the
    /// provider's answer.
    pub(super) async fn commit_turn_result(
        store: &SessionStore,
        session_id: &str,
        raw_result: &Result<Value, Value>,
        pause: std::time::Duration,
    ) {
        while let Err(error) = Self::record_turn_result(store, session_id, raw_result).await {
            log::error!(
                "[agent-host] benchmark turn result of {session_id} not committed: {error}"
            );
            tokio::time::sleep(pause).await;
        }
    }

    async fn record_turn_result(
        store: &SessionStore,
        session_id: &str,
        raw_result: &Result<Value, Value>,
    ) -> Result<(), String> {
        let Some((owner, _)) = store.execution_owner(session_id).await? else {
            return Ok(());
        };
        let raw = match raw_result {
            Ok(value) => {
                json!({"usage":value.get("usage"),"quota":value.pointer("/_meta/quota"),"stopReason":value.get("stopReason")})
            }
            Err(error) => json!({"error":error}),
        };
        let purpose = store
            .owned_session_purpose(session_id)
            .await?
            .unwrap_or_else(|| "benchmark".into());
        store.append_events(session_id,&[json!({"sessionId":session_id,"update":{"sessionUpdate":"benchmark_turn_result","_meta":{"executionOwner":{"kind":purpose,"id":owner.owner_id},"benchmarkRawResult":raw}}})]).await?;
        Ok(())
    }

    /// Register a turn on an idle session and answer with the bridge session
    /// its prompt must go to, both read under one lock. `Err` names the run
    /// already in progress.
    pub(super) fn claim_turn(
        runtime: &mut SessionRuntime,
        ids: &TurnIds,
    ) -> Result<String, String> {
        if let Some(active) = runtime.active_run_id() {
            return Err(active.to_owned());
        }
        if runtime.accepts_continuations() {
            runtime.background.allow(&ids.message_id);
        }
        runtime.run = Some(RunState::start(ids));
        Ok(runtime.bridge_session_id.clone())
    }

    #[allow(clippy::too_many_arguments)]
    async fn run_prompt_with_admission(
        &self,
        bridge: &Bridge,
        session_id: &str,
        bridge_session_id: &str,
        prompt: Value,
        mut meta: Value,
        task_admission: Option<tokio::sync::OwnedMutexGuard<()>>,
        owned_deadline: Option<tokio::time::Instant>,
        plugin: Option<PluginTurn<'_>>,
        trello_turn: Option<flock_trello::Launch>,
    ) -> Result<Value, Value> {
        let link = ExecutorLink::take(&mut meta).map_err(invalid_params)?;
        if link
            .as_ref()
            .is_some_and(|link| link.decision_key.starts_with("owned-task:"))
            && task_admission.is_none()
        {
            return Err(invalid_params(
                "Task-bound executor keys require the native owned dispatch authority",
            ));
        }
        if task_admission.is_some() {
            let (owner, _) = self
                .store
                .execution_owner(session_id)
                .await
                .map_err(protocol::internal)?
                .ok_or_else(|| invalid_params("Native task owner disappeared"))?;
            let binding_id = owner
                .owner_id
                .strip_prefix("task:")
                .ok_or_else(|| invalid_params("Native task owner is invalid"))?;
            let link = link
                .as_ref()
                .ok_or_else(|| invalid_params("Native task processing has no bound key"))?;
            if link.logical_run_id != link.decision_key {
                return Err(invalid_params(
                    "Native task logical receipt identity changed",
                ));
            }
            let service = self
                .app
                .state::<crate::services::benchmarks::BenchmarkState>()
                .get(&self.app)
                .await
                .map_err(|error| protocol::internal(error.message))?;
            service
                .validate_final_owned_task(binding_id, session_id, &link.decision_key)
                .await
                .map_err(|error| protocol::internal(error.message))?;
            if self
                .store
                .execution_cancel_requested(&link.decision_key)
                .await
                .map_err(protocol::internal)?
            {
                return Err(protocol::internal(
                    "cancelled: task was cancelled before processing",
                ));
            }
        }
        let mut request = json!({ "sessionId": bridge_session_id });
        request["prompt"] = prompt;
        if meta.as_object().is_some_and(|meta| !meta.is_empty()) {
            request["_meta"] = meta;
        }
        let (run_id, receipt_start, kimi_record) = {
            let sessions = self.sessions.lock().await;
            let runtime = sessions
                .get(session_id)
                .ok_or_else(|| protocol::internal("Session ended before its provider request"))?;
            let run = runtime
                .run
                .as_ref()
                .ok_or_else(|| protocol::internal("Turn ended before its provider request"))?;
            let receipt = link.map(|link| ReceiptStart {
                link,
                session_id: session_id.to_string(),
                host_run_id: run.run_id.clone(),
                message_id: run.message_id.clone(),
                bridge_generation: runtime.generation,
                provider_id: runtime.harness.clone(),
                account_id: runtime.account_id.clone(),
                started_at: now_iso(),
                selection: ReportedSelection::read(&runtime.snapshot),
            });
            // Kimi answers a failed turn with a plain `end_turn`; an ordinary
            // chat reads its session record afterwards (`kimi_turn_failure`).
            // An owned run has its record in the sandbox, out of reach.
            // Kimi also queues a prompt that arrives while a turn of its own
            // runs, and shows that prompt's answer only on its record
            // (`kimi_relay`), so the record is followed from before the send.
            let kimi_record = (runtime.harness == "kimi-acp"
                && runtime.execution_profile.is_none())
            .then(|| (runtime.generation, run.message_id.clone()));
            (run.run_id.clone(), receipt, kimi_record)
        };
        if let Some((generation, message_id)) = &kimi_record {
            self.follow_kimi_prompt(session_id, bridge_session_id, *generation, message_id)
                .await;
        }
        let mut prompt_admission = task_admission;
        if let Some(start) = &receipt_start {
            check_owned_deadline(owned_deadline)?;
            if prompt_admission.is_none() {
                let service = self
                    .app
                    .state::<crate::services::benchmarks::BenchmarkState>()
                    .get(&self.app)
                    .await
                    .map_err(|error| protocol::internal(error.message))?;
                prompt_admission = service
                    .store
                    .admit_ordinary_executor(start)
                    .await
                    .map_err(|error| protocol::internal(error.message))?;
            }
            if !self
                .store
                .claim_executor_receipt_with_routing(
                    start,
                    self.automatic_account_switching(&start.provider_id)?,
                )
                .await
                .map_err(protocol::internal)?
            {
                return Err(invalid_params("This executor decision already claimed a provider dispatch; inspect its recorded run before retrying"));
            }
        }
        if let Some(plugin) = plugin {
            // No await between this decision and the bridge handoff. The
            // live run pins the route; admit consumes the exact grant and
            // pack under the same lock that revokes a pending dispatch.
            let record = plugin.record;
            let account = self
                .turn_account(&record.harness, record.account_id.as_deref())
                .await;
            let sessions = self.sessions.lock().await;
            let runtime = sessions
                .get(session_id)
                .ok_or_else(|| Self::plugin_refused("guard_stale"))?;
            if self.shutdown_prepared.load(Ordering::SeqCst)
                || run_id != plugin.run_id
                || runtime.run.as_ref().is_none_or(|run| run.run_id != run_id)
                || runtime.bridge_session_id != bridge_session_id
                || !runtime.serves(record, bridge.generation())
            {
                return Err(Self::plugin_refused("guard_stale"));
            }
            let context = plugin
                .claim
                .admit(&account, &run_id)
                .map_err(|_| Self::plugin_refused("guard_stale"))?;
            if let Some(text) = context {
                let block =
                    json!({"type":"text","text":text,"annotations":{"audience":["assistant"]}});
                request["prompt"] = Self::envelope(
                    &record.harness,
                    request["prompt"].take(),
                    vec![block],
                    false,
                );
            }
            *plugin.started = true;
            chat_feed::tap_own_turn_started(session_id, &run_id);
        }
        let sent_at_ms = chrono::Utc::now().timestamp_millis();
        let raw_result = match prompt_admission {
            Some(admission) => {
                bridge
                    .prompt_with_admission(request, run_id.clone(), Some(admission), owned_deadline)
                    .await
            }
            None => match owned_deadline {
                Some(deadline) => {
                    bridge
                        .prompt_with_admission(request, run_id.clone(), None, Some(deadline))
                        .await
                }
                None => bridge.prompt(request, run_id.clone()).await,
            },
        };
        drop(trello_turn);
        // The provider has answered, and an owned turn is billed by now. Like
        // the receipt write below, a failed local write must never turn that
        // answer into an error: the turn was reported failed and a runner
        // that retries pays for the task again (2026-11-25 hunt, D-4).
        Self::commit_turn_result(
            &self.store,
            session_id,
            &raw_result,
            std::time::Duration::from_secs(1),
        )
        .await;
        let mut result = Self::prompt_response(raw_result);
        // The bridge writes every update of the turn before it answers the
        // prompt, but the two do not travel together: its reader hands the
        // answer straight to this request, while the updates wait in the
        // event queue (see `bridge_event_loop`). Until the loop has reached
        // the point of the answer, the reply's tail is still queued, and
        // handling it after the caller ends this run would stamp it with no
        // run or with the next turn's ids, storing it under the
        // wrong message; the snippet read below would miss it too. An answer
        // that is an error gets the same wait, since a failed turn may have
        // streamed as well.
        while let Err(error) = self.drain_bridge_events().await {
            log::error!(
                "[agent-host] holding turn {session_id} until history is durable: {}",
                error_text(&error)
            );
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
        if let Some((generation, message_id)) = kimi_record.as_ref().filter(|_| {
            result
                .as_ref()
                .is_ok_and(|response| response["stopReason"].as_str() == Some("end_turn"))
        }) {
            if let Some(failure) = self.kimi_turn_failure(bridge_session_id, sent_at_ms).await {
                log::warn!(
                    "[agent-host] kimi-acp turn of {session_id} failed out of band ({}): {}",
                    if failure.is_quota() {
                        "quota"
                    } else {
                        "provider"
                    },
                    failure.message
                );
                result = Err(failure.prompt_error());
            } else if !self.run_saw_agent_message(session_id, &run_id).await {
                self.settle_kimi_prompt(
                    session_id,
                    bridge_session_id,
                    *generation,
                    message_id,
                    sent_at_ms,
                )
                .await;
            }
        }
        let notices = self.take_failure_notices(session_id, &run_id).await;
        if let Some(reason) = notices.last() {
            log::warn!(
                "[agent-host] antigravity-acp turn of {session_id} ended on: {}",
                notices.join(" | ")
            );
            if result
                .as_ref()
                .is_ok_and(|response| response["stopReason"] != "cancelled")
            {
                result = Err(crate::services::agent_host::antigravity::turn_error(reason));
            }
        }
        if let Some(start) = &receipt_start {
            let (selection, changes, changes_truncated) = {
                let sessions = self.sessions.lock().await;
                match sessions
                    .get(session_id)
                    .filter(|runtime| runtime.generation == start.bridge_generation)
                    .and_then(|runtime| {
                        runtime
                            .run
                            .as_ref()
                            .filter(|run| run.run_id == run_id)
                            .map(|run| (runtime, run))
                    }) {
                    Some((runtime, run)) => (
                        ReportedSelection::read(&runtime.snapshot),
                        run.configuration_changes.clone(),
                        run.changes_truncated,
                    ),
                    None => (ReportedSelection::default(), Vec::new(), true),
                }
            };
            let status = match &result {
                Ok(value) if value["stopReason"].as_str() == Some("cancelled") => "cancelled",
                Ok(_) => "completed",
                Err(_) => "failed",
            };
            let finish = ReceiptFinish {
                finished_at: now_iso(),
                status: status.into(),
                selection,
                changes,
                changes_truncated,
            };
            // A completed provider request must never turn into a retryable
            // send error because recording its receipt failed. Keep retrying
            // the identical local write while the run remains claimed.
            while let Err(error) = self.store.finish_executor_receipt(start, &finish).await {
                log::error!("[agent-host] executor terminal receipt not committed: {error}");
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            }
        }
        let (agent_text, saw_agent_message) = {
            let sessions = self.sessions.lock().await;
            sessions
                .get(session_id)
                .and_then(|runtime| runtime.run.as_ref())
                .map(|run| (run.agent_text.clone(), run.saw_agent_message))
                .unwrap_or_default()
        };
        let snippet = message_snippet(&agent_text);
        let _ = self
            .store
            .touch(
                session_id,
                if saw_agent_message { 1 } else { 0 },
                snippet.as_deref(),
            )
            .await;
        result
    }
}
