//! What a bridge sends: the event loop, notifications and requests, and how an update is accepted and stamped.
use super::*;

#[derive(PartialEq, Eq)]
pub(super) enum UpdateDelivery {
    Drop,
    Live,
    Store,
}

/// Whether each owned session has broken its no-tool policy, as this run
/// knows it: read from the store the first time the policy check asks (the
/// verdict of earlier runs), and set the moment this run stamps a violation
/// on an update or a notice. The check read the store only, so a violation
/// whose write failed left the session's later turns counting as clean
/// (2026-11-25 hunt, D-8), and it scanned every payload of the session with
/// `json_extract` on every turn start, dispatch and settlement (D-3). It now
/// fails closed and reads the store at most once per session per run. Kept
/// until Flock restarts.
static POLICY_VIOLATIONS: std::sync::LazyLock<StdMutex<HashMap<String, bool>>> =
    std::sync::LazyLock::new(Default::default);

fn policy_violations() -> std::sync::MutexGuard<'static, HashMap<String, bool>> {
    POLICY_VIOLATIONS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// How many times a violation's evidence is written before only memory
/// keeps it, and the pause between the attempts.
const VIOLATION_WRITE_ATTEMPTS: u32 = 5;
const VIOLATION_WRITE_PAUSE: std::time::Duration = std::time::Duration::from_secs(1);

impl Inner {
    /// The one loop that handles every bridge's events, in the order they
    /// arrived. Writing each streamed chunk to SQLite from here is what used to
    /// make every chat's persistence queue behind every other chat's — and made
    /// [`Self::drain_bridge_events`], which every attach and every withdrawn
    /// prompt waits on, wait for that whole backlog. The chunks are therefore
    /// stamped and forwarded to the renderer immediately and committed together
    /// as soon as the loop runs out of queued work, at the latest at the drain
    /// marker or after [`APPEND_BATCH_LIMIT`] of them.
    pub(super) async fn bridge_event_loop(
        self: Arc<Self>,
        mut events: mpsc::UnboundedReceiver<BridgeEvent>,
    ) {
        let mut pending: Vec<(String, Value)> = Vec::new();
        loop {
            let event = match events.try_recv() {
                Ok(event) => event,
                Err(mpsc::error::TryRecvError::Empty) => {
                    // Nothing else is waiting: store what the burst produced
                    // before parking on the channel, so a chat is never more
                    // than one idle moment away from being on disk.
                    let _ = self.flush_pending_events(&mut pending).await;
                    tokio::select! {
                        event = events.recv() => match event { Some(event) => event, None => break },
                        _ = tokio::time::sleep(std::time::Duration::from_secs(1)), if !pending.is_empty() => continue,
                    }
                }
                Err(mpsc::error::TryRecvError::Disconnected) => break,
            };
            let (event, _transport_lease) = event.into_admitted();
            match event {
                BridgeEvent::Bounded { .. } => {
                    log::error!("[agent-host] nested transport admission envelope rejected");
                }
                BridgeEvent::Notification {
                    harness,
                    generation,
                    run_id,
                    method,
                    params,
                } => {
                    if let Some(event) = self
                        .on_bridge_notification(
                            &harness,
                            generation,
                            run_id.as_deref(),
                            &method,
                            params,
                            false,
                            &mut pending,
                        )
                        .await
                    {
                        Self::stage_background_result(&mut pending, event);
                        if pending.len() >= APPEND_BATCH_LIMIT {
                            let _ = self.flush_pending_events(&mut pending).await;
                        }
                    }
                }
                BridgeEvent::Relayed {
                    harness,
                    generation,
                    params,
                } => {
                    if let Some(event) = self
                        .on_bridge_notification(
                            &harness,
                            generation,
                            None,
                            "session/update",
                            params,
                            true,
                            &mut pending,
                        )
                        .await
                    {
                        pending.push(event);
                        if pending.len() >= APPEND_BATCH_LIMIT {
                            let _ = self.flush_pending_events(&mut pending).await;
                        }
                    }
                }
                BridgeEvent::Request {
                    harness,
                    generation,
                    id,
                    method,
                    params,
                } => {
                    self.on_bridge_request(&harness, generation, id, &method, params)
                        .await
                }
                BridgeEvent::Drained { ack } => {
                    // Whoever waits for this marker reads the transcript, the
                    // run state, or both: everything queued before it is now
                    // handled *and* committed.
                    let result = self.flush_pending_events(&mut pending).await;
                    let _ = ack.send(result);
                }
                BridgeEvent::ExpireContinuations => {
                    let mut sessions = self.sessions.lock().await;
                    let now = std::time::Instant::now();
                    for (id, runtime) in &mut sessions.runtimes {
                        if let Some(closing) = runtime.background.expire(now, id) {
                            Self::stage_background_result(&mut pending, (id.clone(), closing));
                            runtime.touch();
                        }
                    }
                }
                BridgeEvent::BackgroundFinished { session_id, params } => {
                    Self::stage_background_result(&mut pending, (session_id, params));
                }
                BridgeEvent::Exited {
                    harness,
                    generation,
                    stopped,
                } => {
                    // A bridge the host shut down itself — idle, or the app
                    // quitting — ended normally. Either way nothing may route
                    // at it any more, so the cleanup below is the same.
                    if stopped {
                        log::info!("[agent-host] {harness} bridge stopped");
                    } else {
                        log::warn!("[agent-host] {harness} bridge exited");
                    }
                    // A replacement bridge may already be running and serving
                    // sessions: only the process that actually died is
                    // forgotten, and only the sessions it was serving. The
                    // rest keep working instead of silently losing the agent's
                    // context on their next prompt.
                    let mut bridges = self.bridges.lock().await;
                    let live = bridges.get(&harness).map(|bridge| bridge.generation());
                    if live == Some(generation) {
                        bridges.remove(&harness);
                    }
                    drop(bridges);
                    if Self::exit_ends_route(live, generation) {
                        self.forget_owned_bridge(&harness, generation);
                    }
                    let mut sessions = self.sessions.lock().await;
                    for (session_id, runtime) in sessions.runtimes.iter_mut() {
                        if runtime.served_by(&harness, generation) && runtime.background.is_busy() {
                            if let Some(closing) = runtime.background.finish(session_id) {
                                Self::stage_background_result(
                                    &mut pending,
                                    (session_id.clone(), closing),
                                );
                            }
                            let tasks = runtime.background.disconnected(&now_iso());
                            pending.push((session_id.clone(), json!({"sessionId": session_id, "update": {
                                "sessionUpdate": "session_info_update",
                                "_meta": {"backgroundTasks": tasks, "backgroundDisconnected": true, "activeRunId": null}
                            }})));
                        }
                    }
                    sessions.retain(|runtime| !runtime.served_by(&harness, generation));
                }
            }
        }
        let _ = self.flush_pending_events(&mut pending).await;
    }

    /// The renderer handles a per-turn usage delta on a dedicated ledger
    /// channel. A separate ACP update settles its stream owner.
    pub(super) fn stage_background_result(
        pending: &mut Vec<(String, Value)>,
        event: (String, Value),
    ) {
        let (id, params) = &event;
        let update = &params["update"];
        let stamp = &update["_meta"]["distill"];
        if stamp["autonomousFinished"] == true && stamp["autonomous"] == true {
            if update["sessionUpdate"] == "message_usage" {
                let closing = json!({"sessionId": id, "update": {"sessionUpdate": "session_info_update",
                    "_meta": {"distill": stamp}}});
                let id = id.clone();
                pending.push(event);
                pending.push((id, closing));
                return;
            }
            if let Some(usage) = update["_meta"].get("codexTurnUsage") {
                pending.push((id.clone(), json!({"sessionId":id, "update":{"sessionUpdate":"message_usage",
                    "usage":{"inputTokens":usage["inputTokens"],"outputTokens":usage["outputTokens"],
                        "cacheReadTokens":usage["cachedReadTokens"],"cacheWriteTokens":usage["cachedWriteTokens"]},
                    "_meta":{"distill":stamp}}})));
            }
        }
        pending.push(event);
    }

    /// Commit the session updates a burst of events produced. Consecutive
    /// events of one chat go in one transaction; the order they were handled in
    /// is the order the transcript keeps.
    pub(super) async fn flush_pending_events(
        &self,
        pending: &mut Vec<(String, Value)>,
    ) -> Result<(), String> {
        Self::persist_pending_events(&self.store, pending, |payload, id| {
            // Stored, so a plugin may hear it. The tap queues and returns.
            crate::services::plugin_host::chat_feed::tap_session_update(&payload);
            if let Some(payload) = Self::frontend_event(payload, id) {
                self.notify_frontend("session/update", payload);
            }
        })
        .await
    }

    pub(super) fn frontend_event(mut payload: Value, id: i64) -> Option<Value> {
        if Self::evidence_only(&payload) {
            return None;
        }
        Self::stamp_event_id(&mut payload, id);
        Some(payload)
    }

    /// Marks an update the transcript keeps as evidence but the renderer
    /// never shows (see [`Self::evidence_only`]).
    pub(super) fn mark_evidence_only(params: &mut Value) {
        if let Some(update) = params.get_mut("update").and_then(Value::as_object_mut) {
            let meta = update.entry("_meta").or_insert_with(|| json!({}));
            if !meta.is_object() {
                *meta = json!({});
            }
            if !meta["distill"].is_object() {
                meta["distill"] = json!({});
            }
            meta["distill"]["evidenceOnly"] = json!(true);
        }
    }

    /// Whether an update is an owned session's provider extension the host
    /// keeps as evidence only.
    pub(super) fn evidence_only(payload: &Value) -> bool {
        payload.pointer("/update/_meta/distill/evidenceOnly") == Some(&json!(true))
    }

    pub(super) async fn persist_pending_events(
        store: &SessionStore,
        pending: &mut Vec<(String, Value)>,
        mut committed: impl FnMut(Value, i64),
    ) -> Result<(), String> {
        for (session_id, payloads) in Self::group_events_by_session(pending.clone()) {
            let ids = store.append_events(&session_id, &payloads).await.map_err(|error| {
                log::error!("[agent-host] history is not durable for {session_id}; retained for retry: {error}");
                error
            })?;
            pending.drain(..payloads.len());
            super::super::replay::deliver_live_batch(payloads.into_iter().zip(ids), &mut committed);
        }
        Ok(())
    }

    /// Runs of *consecutive* events belonging to the same chat. Two chats
    /// streaming at once interleave, and merging across the interleaving would
    /// reorder the log, so only neighbours are merged.
    pub(super) fn group_events_by_session(
        events: Vec<(String, Value)>,
    ) -> Vec<(String, Vec<Value>)> {
        let mut grouped: Vec<(String, Vec<Value>)> = Vec::new();
        for (session_id, payload) in events {
            match grouped.last_mut() {
                Some((current, payloads)) if *current == session_id => payloads.push(payload),
                _ => grouped.push((session_id, vec![payload])),
            }
        }
        grouped
    }

    /// Wait until the bridge event loop has handled everything that was
    /// already queued, and has stored it. A `session/load` replays the whole
    /// transcript as notifications into that queue and only then answers; the
    /// replay is swallowed because the session is still `loading`, so the
    /// session must not become live until the loop has actually reached the
    /// marker behind it — otherwise the tail of the replay is persisted a
    /// second time. It is also how a caller that is about to read the
    /// transcript, or a turn's run state, knows the queue holds nothing about
    /// it any more.
    ///
    /// The queue is shared by every bridge, so this waits for other harnesses'
    /// events too — bounded by what the loop does per event, which is stamping
    /// and forwarding, not a database round trip.
    pub(in crate::services::agent_host) async fn drain_bridge_events(&self) -> Result<(), Value> {
        drain_queued_bridge_events(&self.events_tx).await
    }

    /// Map a bridge-side session id back to the host session id: one lookup
    /// in the table's index, whatever the number of attached chats.
    pub(super) async fn host_session_for(
        &self,
        harness: &str,
        generation: u64,
        bridge_session_id: &str,
    ) -> Option<String> {
        let sessions = self.sessions.lock().await;
        sessions
            .host_session_for_generation(harness, generation, bridge_session_id)
            .map(str::to_string)
    }

    pub(super) async fn runtime_route(&self, session_id: &str) -> Option<(String, String, u64)> {
        let sessions = self.sessions.lock().await;
        sessions.get(session_id).and_then(SessionRuntime::route)
    }

    /// Mark an attached chat as in use now; see [`SessionRuntime::touch`].
    pub(super) async fn touch_session(&self, session_id: &str) {
        if let Some(runtime) = self.sessions.lock().await.get_mut(session_id) {
            runtime.touch();
        }
    }

    /// Handle one notification and report the update the transcript has to
    /// keep, for the loop to commit with the rest of the burst. `None` when
    /// there is nothing to store: a notification that is not a session update,
    /// one of a session nobody is watching, or a replay of history the session
    /// already has.
    /// `relayed` marks an update the host read from a Kimi session's own
    /// record ([`BridgeEvent::Relayed`]): the turn it belongs to never reaches
    /// the bridge's prompt, and it arrives already stamped as the agent's own
    /// reply. `pending` takes the messages held back before this one that it
    /// proves to be ordinary ones (see [`Self::hold_failure_notice`]).
    #[allow(clippy::too_many_arguments)]
    pub(super) async fn on_bridge_notification(
        &self,
        harness: &str,
        generation: u64,
        received_run: Option<&str>,
        method: &str,
        mut params: Value,
        relayed: bool,
        pending: &mut Vec<(String, Value)>,
    ) -> Option<(String, Value)> {
        // Drain notifications already queued before Exited even if stdout has
        // closed. Liveness is not ownership; a replacement generation is.
        if self.bridges.lock().await.get(harness)?.generation() != generation {
            return None;
        }
        let benchmark = harness.contains("\u{1f}benchmark:");
        // An owned session also keeps grok's other session extension updates:
        // they are evidence, and grok reports its hooks and subagents there.
        // They are no ACP updates, so the renderer never sees them (10-17:
        // its ACP client rejected every `session_summary_generated`).
        let usage = Self::normalize_xai_turn_usage(method, &mut params);
        let evidence_only = benchmark && !usage && Self::is_xai_session_extension(method);
        if evidence_only {
            Self::mark_evidence_only(&mut params);
        }
        let method = if usage || evidence_only {
            "session/update"
        } else {
            method
        };
        if method != "session/update" {
            if benchmark {
                return None;
            }
            let Some(end) = Self::unbilled_xai_completion(method, received_run, &params) else {
                self.notify_frontend(method, params);
                return None;
            };
            // Grok may finish with no billable usage (including an error).
            // Preserve the raw extension, and settle only an existing reply.
            self.notify_frontend(method, params.clone());
            params["update"] = end;
        }
        let bridge_session_id = protocol::session_id(&params)?;
        let session_id = {
            let sessions = self.sessions.lock().await;
            if let Some(id) =
                sessions.host_session_for_generation(harness, generation, &bridge_session_id)
            {
                Some(id.to_string())
            } else {
                // Buffer early `available_commands_update` frames while holding
                // `sessions` so `session/new` / `move_to_harness` cannot race
                // between runtime insertion and taking pending commands. Never
                // buffer for benchmark bridges.
                if !benchmark && Self::is_command_list_update(&params) {
                    if let Some(normalized) = Self::normalize_available_commands(&params) {
                        self.stash_pending_available_commands(
                            harness,
                            generation,
                            &bridge_session_id,
                            Arc::new(normalized),
                        );
                    }
                }
                None
            }
        };
        let Some(session_id) = session_id else {
            self.capture_naming_reply(harness, &bridge_session_id, &params);
            return None;
        };
        let mut persist = false;
        let mut reconfigured: Option<(Value, Selection)> = None;
        {
            let mut sessions = self.sessions.lock().await;
            if let Some(runtime) = sessions.get_mut(&session_id) {
                if runtime.execution_profile.is_some() {
                    params["update"]["_meta"]["executionOwner"] =
                        runtime.snapshot["_meta"]["executionOwner"].clone();
                    if let Some(violation) = Self::owned_violation(
                        params
                            .pointer("/update/sessionUpdate")
                            .and_then(Value::as_str),
                        runtime.run.is_some(),
                    )
                    .filter(|_| {
                        !runtime
                            .execution_profile
                            .as_deref()
                            .is_some_and(repository_execution::is_route)
                            || !Self::repository_work(
                                params
                                    .pointer("/update/sessionUpdate")
                                    .and_then(Value::as_str),
                            )
                    }) {
                        params["update"]["_meta"]["executionViolation"] = json!(violation);
                        Self::hold_violation(&session_id);
                    }
                    if params
                        .pointer("/update/sessionUpdate")
                        .and_then(Value::as_str)
                        == Some("usage_update")
                    {
                        let raw = params["update"].clone();
                        params["update"]["_meta"]["benchmarkRawUsage"] = raw;
                    }
                }
                if runtime.generation != generation {
                    return None;
                }
                if runtime.execution_profile.is_none() && Self::is_command_list_update(&params) {
                    if let Some(normalized) = Self::normalize_available_commands(&params) {
                        runtime.available_commands = Some(Arc::new(normalized.clone()));
                        params["update"]["availableCommands"] = normalized;
                    }
                    if runtime.loading {
                        return None;
                    }
                }
                if runtime.loading {
                    return None;
                }
                if method != "session/update"
                    && (runtime.harness != "grok-acp"
                        || runtime.background.active_run_id().is_none())
                {
                    return None;
                }
                if Self::hold_failure_notice(runtime, received_run, &mut params) {
                    return None;
                }
                for mut held in Self::release_failure_notices(runtime, received_run, &params) {
                    held["sessionId"] = json!(session_id);
                    pending.push((session_id.clone(), held));
                }
                let background_was_active = runtime.background.active_run_id().is_some();
                match Self::route_update(runtime, received_run, &mut params, relayed, evidence_only)
                {
                    UpdateDelivery::Drop => return None,
                    UpdateDelivery::Live => {
                        drop(sessions);
                        params["sessionId"] = json!(session_id);
                        self.notify_frontend("session/update", params);
                        return None;
                    }
                    UpdateDelivery::Store => persist = true,
                }
                if !background_was_active && runtime.background.active_run_id().is_some() {
                    self.activity_generations
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .record(&runtime.harness, runtime.account_id.as_deref());
                }
                if let Some(options) = Self::config_option_update(&params) {
                    // A bridge moves these without being asked: claude drops
                    // an effort a model does not offer, and the SDK flips fast
                    // mode back after a cooldown. Until now the host watched
                    // the update go past and kept describing the old state.
                    let mut stated = json!({ "configOptions": options });
                    Self::capture_reported(&mut runtime.snapshot, &stated, None);
                    if let Some(held) = Self::current_model(&runtime.snapshot) {
                        if Self::hold_declared_model(&runtime.harness, &held, &mut stated) {
                            params["update"]["configOptions"] = stated["configOptions"].clone();
                        }
                    }
                    let options = stated["configOptions"].take();
                    let selection = Self::selection_from(&options);
                    if runtime.execution_profile.is_some()
                        && selection != Self::selection_from(&runtime.snapshot["configOptions"])
                    {
                        params["update"]["_meta"]["executionViolation"] =
                            json!(violation::SELECTION);
                        Self::hold_violation(&session_id);
                    }
                    runtime.snapshot["configOptions"] = options;
                    Self::record_configuration_change(runtime);
                    runtime.has_model_option = Self::has_model_option(&runtime.snapshot);
                    reconfigured = Some((runtime.snapshot.clone(), selection));
                }
            }
        }
        if let Some((snapshot, selection)) = reconfigured {
            self.store_bridge_selection(&session_id, &snapshot, &selection)
                .await;
        }
        params["sessionId"] = json!(session_id);
        let stored = if persist {
            // A harness title is at best the chat's first prompt echoed back
            // (Claude Code's `summary` falls back to it). It may name a chat
            // nothing has named yet, but must not replace the host's title in
            // the event log or on screen. It is a session-list field, not a log
            // entry, and one arrives per chat rather than per chunk.
            if let Some(title) = Self::agent_title(&params).map(str::to_string) {
                let named = self
                    .store
                    .set_title_if_untitled(&session_id, &title)
                    .await
                    .unwrap_or_else(|error| {
                        log::warn!("[agent-host] failed to store the agent's title: {error}");
                        false
                    });
                if !named {
                    if let Some(update) = params.get_mut("update").and_then(Value::as_object_mut) {
                        update.remove("title");
                    }
                }
            }
            Some((session_id, params.clone()))
        } else {
            None
        };
        if !persist && !Self::evidence_only(&params) {
            self.notify_frontend("session/update", params);
        }
        stored
    }

    pub(super) fn stamp_event_id(payload: &mut Value, id: i64) {
        if let Some(update) = payload.get_mut("update").and_then(Value::as_object_mut) {
            let meta = update.entry("_meta").or_insert_with(|| json!({}));
            if !meta.is_object() {
                *meta = json!({});
            }
            if !meta["distill"].is_object() {
                meta["distill"] = json!({});
            }
            meta["distill"]["eventId"] = json!(id);
        }
    }

    /// What an update of an owned session shows the no-tool policy broken by,
    /// if anything: work no single clean answer does, or a mode change while
    /// the turn runs.
    pub(super) fn owned_violation(update: Option<&str>, running: bool) -> Option<&'static str> {
        match update? {
            "tool_call" | "tool_call_update" => Some(violation::TOOL),
            "plan" => Some(violation::PLAN),
            kind if kind.starts_with("async_task") => Some(violation::BACKGROUND),
            kind if kind.starts_with("subagent") => Some(violation::SUBAGENT),
            // Grok's hook runs.
            "hook_run_started" | "hook_execution" => Some(violation::HOOK),
            "current_mode_update" if running => Some(violation::MODE),
            _ => None,
        }
    }

    /// Whether a repository session may send `update`, which the no-tool
    /// profile forbids: its granted tools, the plan it keeps, and the
    /// background work those tools start (a shell command that runs long
    /// goes on in the background: 10-31, a Codex `exec_command` writing a
    /// file was cut off as a policy breach).
    pub(super) fn repository_work(update: Option<&str>) -> bool {
        update.is_some_and(|kind| {
            matches!(kind, "tool_call" | "tool_call_update" | "plan")
                || kind.starts_with("async_task")
        })
    }

    /// The run of an ordinary Antigravity chat that `received_run` names.
    fn antigravity_run<'a>(
        runtime: &'a mut SessionRuntime,
        received_run: Option<&str>,
    ) -> Option<&'a mut RunState> {
        if runtime.harness != super::super::antigravity::ID || runtime.execution_profile.is_some() {
            return None;
        }
        runtime
            .run
            .as_mut()
            .filter(|run| Some(run.run_id.as_str()) == received_run)
    }

    /// Keeps a message that reads as `agy`'s failure notice on the run instead
    /// of passing it on: whether it is one shows only in what comes next.
    pub(super) fn hold_failure_notice(
        runtime: &mut SessionRuntime,
        received_run: Option<&str>,
        params: &mut Value,
    ) -> bool {
        if super::super::antigravity::failure_notice(&params["update"]).is_none() {
            return false;
        }
        let Some(run) = Self::antigravity_run(runtime, received_run) else {
            return false;
        };
        run.failure_notices.push(params.take());
        true
    }

    /// Whether an update of an Antigravity turn is the agent's own work. `agy`
    /// also names the chat, restates its options and reports the context in
    /// use while a turn runs, and none of that is something the turn produced.
    fn is_antigravity_work(params: &Value) -> bool {
        matches!(
            params
                .pointer("/update/sessionUpdate")
                .and_then(Value::as_str),
            Some(
                "agent_message_chunk"
                    | "agent_thought_chunk"
                    | "tool_call"
                    | "tool_call_update"
                    | "plan"
            )
        )
    }

    /// The held messages of a turn that went on after them, stamped as the
    /// ordinary messages they are.
    pub(super) fn release_failure_notices(
        runtime: &mut SessionRuntime,
        received_run: Option<&str>,
        params: &Value,
    ) -> Vec<Value> {
        let Some(run) = Self::antigravity_run(runtime, received_run)
            .filter(|_| Self::is_antigravity_work(params))
        else {
            return Vec::new();
        };
        let mut held = std::mem::take(&mut run.failure_notices);
        for params in &mut held {
            Self::stamp_run_update(params, run, &now_iso());
        }
        held
    }

    /// Whether a chat keeps an update: one the bridge sent (see
    /// [`Self::accept_turn_update`]), or one the host read from an ordinary
    /// Kimi chat's own session record (`relayed`), which only the host queues.
    pub(super) fn route_update(
        runtime: &mut SessionRuntime,
        received_run: Option<&str>,
        params: &mut Value,
        relayed: bool,
        evidence_only: bool,
    ) -> UpdateDelivery {
        if !Self::accept_update(runtime, received_run, params, relayed) {
            return UpdateDelivery::Drop;
        }
        if runtime.execution_profile.is_none()
            && (Self::is_command_list_update(params)
                || Self::is_failure_state_update(params)
                || Self::is_thread_status_update(params)
                || (Self::is_zero_usage_update(params)
                    && params.pointer("/update/_meta/distill/autonomous")
                        != Some(&Value::Bool(true)))
                || params
                    .pointer("/update/sessionUpdate")
                    .and_then(Value::as_str)
                    == Some("notice"))
        {
            // Passed on, but neither a part of the turn nor of the
            // transcript. Notices are explicitly live-only in ACP.
            return UpdateDelivery::Live;
        }
        // Only what the conversation is made of counts as use: a
        // bridge restating its command list to every session it has
        // would otherwise keep every chat of it attached for good.
        runtime.touch();
        if Self::is_background_task_list(params) {
            return UpdateDelivery::Live;
        }
        // A prompt `agy` refuses after nothing but its bookkeeping is still
        // withdrawn.
        let bookkeeping = Self::antigravity_run(runtime, received_run).is_some()
            && !Self::is_antigravity_work(params);
        if let Some(run) = runtime
            .run
            .as_mut()
            .filter(|run| Some(run.run_id.as_str()) == received_run)
        {
            let saw_update = run.saw_update;
            Self::stamp_staged_update(params, run, &now_iso(), evidence_only);
            if bookkeeping {
                run.saw_update = saw_update;
            }
        }
        runtime.context.observe(params);
        UpdateDelivery::Store
    }

    pub(super) fn accept_update(
        runtime: &mut SessionRuntime,
        received_run: Option<&str>,
        params: &mut Value,
        relayed: bool,
    ) -> bool {
        if let Some(stamp) = params
            .pointer_mut("/update/_meta/distill")
            .and_then(Value::as_object_mut)
        {
            stamp.remove("pluginActivity");
            stamp.remove("pluginAttempt");
        }
        if relayed {
            return runtime.harness == "kimi-acp" && runtime.execution_profile.is_none();
        }
        // Only the host can identify a background reply or end one.
        if let Some(stamp) = params
            .pointer_mut("/update/_meta/distill")
            .and_then(Value::as_object_mut)
        {
            stamp.remove("autonomous");
            stamp.remove("autonomousFinished");
            stamp.remove("autonomousStarted");
        }
        if !runtime.native_steers.is_empty() {
            // A message steered into a self-started turn is echoed with no
            // prompt in flight: it belongs to that turn's run.
            let echo_run = received_run
                .map(str::to_owned)
                .or_else(|| runtime.background.active_run_id().map(str::to_owned));
            steering::acknowledge_echo(&mut runtime.native_steers, echo_run.as_deref(), params);
        }
        Self::accept_turn_update(runtime, received_run, params)
    }

    pub(super) fn accept_turn_update(
        runtime: &mut SessionRuntime,
        received_run: Option<&str>,
        params: &mut Value,
    ) -> bool {
        let ordinary_claude =
            runtime.harness == "claude-acp" && runtime.execution_profile.is_none();
        if ordinary_claude {
            runtime.background.task_update(params, &now_iso());
        }
        if received_run.is_none()
            && runtime.accepts_continuations()
            && runtime
                .background
                .stamp_continuation(params, &now_iso(), &runtime.harness)
        {
            return true;
        }
        if !Self::is_turn_update(params) {
            return true;
        }
        received_run.is_some()
            && runtime.run.as_ref().map(|run| run.run_id.as_str()) == received_run
    }

    pub(super) fn is_turn_update(params: &Value) -> bool {
        matches!(
            params
                .pointer("/update/sessionUpdate")
                .and_then(Value::as_str),
            Some(
                "user_message_chunk"
                    | "agent_message_chunk"
                    | "agent_thought_chunk"
                    | "tool_call"
                    | "tool_call_update"
                    | "plan"
                    | "usage_update"
                    | "message_usage"
            )
        )
    }

    /// Whether `method` is one of grok's per-session extension notifications.
    /// Grok 1.0.40 sends `turn_completed`, retries and its other session
    /// events on `_x.ai/session_notification`; earlier builds sent the turn
    /// on `_x.ai/session/update`, which still carries tool and content
    /// updates.
    pub(super) fn is_xai_session_extension(method: &str) -> bool {
        matches!(
            method,
            "_x.ai/session/update" | "_x.ai/session_notification"
        )
    }

    fn is_xai_turn_completed(method: &str, params: &Value) -> bool {
        Self::is_xai_session_extension(method)
            && params
                .pointer("/update/sessionUpdate")
                .and_then(Value::as_str)
                == Some("turn_completed")
    }

    pub(super) fn unbilled_xai_completion(
        method: &str,
        run: Option<&str>,
        params: &Value,
    ) -> Option<Value> {
        (run.is_none() && Self::is_xai_turn_completed(method, params)).then(|| {
            json!({
                "sessionUpdate":"session_info_update", "_meta":{"xaiTurnCompleted":true}
            })
        })
    }

    /// Rewrites grok's `turn_completed` session extension update into the
    /// standard `message_usage` update, so grok turns reach the usage ledger
    /// the way claude's and codex's do; every other `_x.ai` extension keeps
    /// its raw passthrough. Grok's `inputTokens` includes the cached share,
    /// which `message_usage` counts separately, so the cache is subtracted.
    /// The raw usage stays under `_meta.xaiTurnUsage`: its `costUsdTicks`
    /// (1 USD = 1e10 ticks) is complete only when grok says so, which
    /// benchmarks check before counting it; chats show no cost from it.
    pub(super) fn normalize_xai_turn_usage(method: &str, params: &mut Value) -> bool {
        if !Self::is_xai_turn_completed(method, params) {
            return false;
        }
        let Some(usage) = params.pointer("/update/usage") else {
            return false;
        };
        let read = |key: &str| usage.get(key).and_then(Value::as_u64).unwrap_or(0);
        let input = read("inputTokens");
        let output = read("outputTokens");
        let cache_read = read("cachedReadTokens");
        let cache_write = read("cacheCreationTokens");
        if input == 0 && output == 0 && cache_read == 0 && cache_write == 0 {
            return false;
        }
        let model_calls = read("modelCalls");
        // For multi-call Grok turns (build / sub-agent modes), `apiDurationMs`
        // sums concurrent internal model calls and can exceed wall-clock turn
        // time by 20x. Prefer the turn's wall-clock `elapsed_ms` when present,
        // and omit `elapsedMs` rather than reporting summed call time.
        let elapsed_ms = if model_calls > 1 {
            params.pointer("/update/elapsed_ms").and_then(Value::as_u64)
        } else {
            Some(read("apiDurationMs"))
        };
        let raw = usage.clone();
        let mut normalized_usage = json!({
            "inputTokens": input.saturating_sub(cache_read + cache_write),
            "outputTokens": output,
            "cacheReadTokens": cache_read,
            "cacheWriteTokens": cache_write,
        });
        if let Some(ms) = elapsed_ms {
            normalized_usage["elapsedMs"] = json!(ms);
        }
        params["update"] = json!({
            "sessionUpdate": "message_usage",
            "usage": normalized_usage,
            "_meta": { "xaiTurnUsage": raw },
        });
        true
    }

    /// Whether this is an `available_commands_update`: the harness restating
    /// its whole slash-command list. It describes the harness, not the
    /// conversation, and a bridge sends it whenever it likes — grok to every
    /// session each time its skill watcher fires, which a sync job touching
    /// `~/.claude/skills` makes every ten minutes. Kept as events those were 7%
    /// of a transcript store nobody reads them from, replayed on every load;
    /// and one landing in a turn that then failed made the turn look answered.
    pub(super) fn is_command_list_update(params: &Value) -> bool {
        params
            .get("update")
            .and_then(|update| update.get("sessionUpdate"))
            .and_then(Value::as_str)
            == Some("available_commands_update")
    }

    /// Normalize a bridge's `availableCommands` list to bounded
    /// `[{ name, description, input?: { hint } }]` entries so a noisy bridge
    /// cannot bloat renderer state.
    pub(super) fn normalize_available_commands(params: &Value) -> Option<Value> {
        const MAX_COMMANDS: usize = 500;
        const MAX_DESCRIPTION_CHARS: usize = 200;
        let items = params
            .pointer("/update/availableCommands")
            .and_then(Value::as_array)?;
        let mut normalized = Vec::with_capacity(items.len().min(MAX_COMMANDS));
        let mut truncated_list = false;
        let mut truncated_desc = false;
        for item in items {
            if normalized.len() >= MAX_COMMANDS {
                truncated_list = true;
                break;
            }
            let Some(name) = item
                .get("name")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let raw_desc = item
                .get("description")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or_default();
            let desc = if raw_desc.chars().count() > MAX_DESCRIPTION_CHARS {
                truncated_desc = true;
                let cut: String = raw_desc.chars().take(MAX_DESCRIPTION_CHARS - 1).collect();
                format!("{cut}…")
            } else {
                raw_desc.to_string()
            };
            let hint = item
                .pointer("/input/hint")
                .or_else(|| item.get("hint"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let mut entry = json!({
                "name": name,
                "description": desc,
            });
            if let Some(hint) = hint {
                let bounded_hint: String = hint.chars().take(MAX_DESCRIPTION_CHARS).collect();
                entry["input"] = json!({ "hint": bounded_hint });
            }
            normalized.push(entry);
        }
        if truncated_list || truncated_desc {
            log::debug!(
                "[agent-host] truncated availableCommands (list_capped={truncated_list}, desc_capped={truncated_desc}, count={})",
                normalized.len()
            );
        }
        Some(Value::Array(normalized))
    }

    pub(super) fn stash_pending_available_commands(
        &self,
        route_key: &str,
        generation: u64,
        bridge_session_id: &str,
        commands: Arc<Value>,
    ) {
        const MAX_PENDING: usize = 64;
        if let Ok(mut pending) = self.pending_available_commands.lock() {
            if pending.len() >= MAX_PENDING {
                pending.retain(|(route, gen, _), _| !(route == route_key && *gen < generation));
                if pending.len() >= MAX_PENDING {
                    if let Some(oldest) = pending
                        .iter()
                        .min_by_key(|(_, (inserted_at, _))| *inserted_at)
                        .map(|(key, _)| key.clone())
                    {
                        pending.remove(&oldest);
                    }
                }
            }
            pending.insert(
                (
                    route_key.to_string(),
                    generation,
                    bridge_session_id.to_string(),
                ),
                (std::time::Instant::now(), commands),
            );
        }
    }

    pub(super) fn take_pending_available_commands(
        &self,
        route_key: &str,
        generation: u64,
        bridge_session_id: &str,
    ) -> Option<Arc<Value>> {
        self.pending_available_commands
            .lock()
            .ok()?
            .remove(&(
                route_key.to_string(),
                generation,
                bridge_session_id.to_string(),
            ))
            .map(|(_, commands)| commands)
    }

    pub(super) fn emit_available_commands(&self, session_id: &str, commands: &Value) {
        self.notify_frontend(
            "session/update",
            json!({
                "sessionId": session_id,
                "update": {
                    "sessionUpdate": "available_commands_update",
                    "availableCommands": commands,
                }
            }),
        );
    }

    /// The option list a `config_option_update` carries, as the bridge sent
    /// it. A bridge that sends one sends its whole list (verified on grok, the
    /// only one that notifies a client-initiated write), so it is a complete
    /// statement of the session's configuration; an empty array is not, and
    /// says nothing.
    pub(super) fn config_option_update(params: &Value) -> Option<Value> {
        let update = params.get("update")?;
        if update.get("sessionUpdate").and_then(Value::as_str) != Some("config_option_update") {
            return None;
        }
        update
            .get("configOptions")
            .filter(|options| options.as_array().is_some_and(|list| !list.is_empty()))
            .cloned()
    }

    /// Record a change a bridge made on its own: the snapshot it now
    /// describes, the effort and fast toggle it just stated — the absence of
    /// either in a full list means the model has none — and the model, which
    /// is only ever written when named, since clearing it would send the next
    /// attach to the harness default.
    pub(super) async fn store_bridge_selection(
        &self,
        session_id: &str,
        snapshot: &Value,
        selection: &Selection,
    ) {
        if let Err(error) = self.store.set_snapshot(session_id, snapshot).await {
            log::warn!("[agent-host] failed to store the session snapshot: {error}");
        }
        if let Some(model_id) = selection.model.as_deref() {
            if let Err(error) = self.store.set_model(session_id, Some(model_id)).await {
                log::warn!("[agent-host] failed to store the session model: {error}");
            }
        }
        if let Err(error) = self
            .store
            .set_run_settings(
                session_id,
                selection.effort.as_deref(),
                selection.speed.map(Speed::enabled),
            )
            .await
        {
            log::warn!("[agent-host] failed to store the session run settings: {error}");
        }
    }

    /// The title a `session_info_update` proposes, when it is one the chat
    /// list should keep (the renderer applies the same filter live).
    pub(super) fn agent_title(params: &Value) -> Option<&str> {
        let update = params.get("update")?;
        if update.get("sessionUpdate").and_then(Value::as_str) != Some("session_info_update") {
            return None;
        }
        update
            .get("title")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|title| {
                !title.is_empty() && !title.starts_with(legacy_import::PERSONA_HANDOFF_PREFIX)
            })
    }

    /// Keep the host's visibility classification across the authoritative run
    /// stamp. Do not inherit a provider-supplied evidenceOnly flag instead.
    pub(super) fn stamp_staged_update(
        params: &mut Value,
        run: &mut RunState,
        created: &str,
        evidence_only: bool,
    ) {
        Self::stamp_run_update(params, run, created);
        if evidence_only {
            Self::mark_evidence_only(params);
        }
    }

    /// Note what a running turn's update adds to the chat snippet and stamp
    /// it with the host's bookkeeping. `messageId` is the user prompt's id,
    /// as it always was; everything but a user chunk also names the reply's
    /// own message, `assistantMessageId`, so a consumer can keep the prompt
    /// and the reply (and consecutive turns) apart.
    pub(super) fn stamp_run_update(params: &mut Value, run: &mut RunState, created: &str) {
        let Some(update) = params.get_mut("update").and_then(Value::as_object_mut) else {
            return;
        };
        let kind = update
            .get("sessionUpdate")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        run.saw_update = true;
        if kind == "agent_message_chunk" {
            run.saw_agent_message = true;
            if let Some(text) = update
                .get("content")
                .and_then(|content| content.get("text"))
                .and_then(Value::as_str)
            {
                if run.plugin_activity.is_none()
                    && run.agent_text.chars().count() < SNIPPET_CHARS * 2
                {
                    run.agent_text.push_str(text);
                }
            }
        }
        let mut distill =
            json!({ "messageId": run.message_id, "runId": run.run_id, "created": created });
        if let Some(plugin) = &run.plugin_activity {
            if matches!(
                kind.as_str(),
                "user_message_chunk" | "agent_message_chunk" | "agent_thought_chunk"
            ) {
                distill["pluginActivity"] = json!(plugin);
            } else if kind == "session_info_update" {
                // A bridge can echo the first prompt as its proposed title.
                update.remove("title");
            }
        }
        if kind == "compaction_update" {
            // Our replay stamp must not turn an omitted metadata patch into
            // a replacement, or erase the distinction between omission/null.
            let mut patch = json!({});
            if let Some(meta) = update.get("_meta") {
                patch["value"] = meta.clone();
            }
            distill["compactionMetaPatch"] = patch;
        }
        if kind != "user_message_chunk" {
            distill["assistantMessageId"] = json!(run.assistant_message_id);
        }
        let mut meta = update
            .get("_meta")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        meta.insert("distill".to_string(), distill);
        update.insert("_meta".to_string(), Value::Object(meta));
    }

    pub(super) fn air_session_failure(meta: &Value) -> Option<&Value> {
        let air = meta.pointer("/jetbrains/air")?;
        if air["version"].as_u64().is_none_or(|version| version < 1) {
            return None;
        }
        let failure = air.get("sessionFailure")?;
        (failure["id"].is_string() && failure["revision"].is_u64()).then_some(failure)
    }

    /// AIR failure rows describe provider state; they are not model output.
    /// Extra fields make an update substantive and retain normal bookkeeping.
    pub(super) fn is_failure_state_update(params: &Value) -> bool {
        let Some(update) = params.get("update").and_then(Value::as_object) else {
            return false;
        };
        update.get("sessionUpdate").and_then(Value::as_str) == Some("session_info_update")
            && update
                .keys()
                .all(|key| key == "sessionUpdate" || key == "_meta")
            && update
                .get("_meta")
                .and_then(Self::air_session_failure)
                .is_some()
    }

    /// Codex's word on its own thread (`_meta.codex.threadStatus`: active,
    /// idle, systemError) is provider state, not model output. It arrives at
    /// the start of every turn, before the model has said anything, so
    /// counting it as the turn's work made every Codex turn look started: a
    /// prompt the provider refused at once (a 429 on a burst of agents,
    /// 2026-11-05) was kept and failed instead of being withdrawn. Extra
    /// fields make the update substantive.
    pub(super) fn is_thread_status_update(params: &Value) -> bool {
        let Some(update) = params.get("update").and_then(Value::as_object) else {
            return false;
        };
        update.get("sessionUpdate").and_then(Value::as_str) == Some("session_info_update")
            && update
                .keys()
                .all(|key| key == "sessionUpdate" || key == "_meta")
            && update
                .get("_meta")
                .and_then(Value::as_object)
                .is_some_and(|meta| {
                    meta.keys().all(|key| key == "codex")
                        && meta
                            .get("codex")
                            .and_then(Value::as_object)
                            .is_some_and(|codex| {
                                !codex.is_empty() && codex.keys().all(|key| key == "threadStatus")
                            })
                })
    }

    /// The list of a chat's background tasks and nothing else. Every change
    /// of a task states it whole (`BackgroundActivity::task_update`), and it
    /// is state like the command list: the window keeps the last one, and
    /// opening a chat sends the current one. Stored as events, the lists of
    /// one chat made up 2.0 of its 2.2 GB, more than the page that opens it
    /// could carry (2026-12-24).
    pub(super) fn is_background_task_list(params: &Value) -> bool {
        let update = &params["update"];
        update["sessionUpdate"] == "session_info_update"
            && update.as_object().is_some_and(|update| update.len() == 2)
            && update["_meta"]
                .as_object()
                .is_some_and(|meta| meta.len() == 1 && meta.contains_key("backgroundTasks"))
    }

    pub(super) fn is_zero_usage_update(params: &Value) -> bool {
        let Some(update) = params.get("update").and_then(Value::as_object) else {
            return false;
        };
        // Claude reports zero synthetic-message usage before its terminal
        // quota failure. Positive/unknown usage remains fail-closed.
        update.get("sessionUpdate").and_then(Value::as_str) == Some("usage_update")
            && update.get("used").and_then(Value::as_f64) == Some(0.0)
            && update
                .get("cost")
                .is_none_or(|cost| cost["amount"].as_f64() == Some(0.0))
            && update.keys().all(|key| {
                matches!(
                    key.as_str(),
                    "sessionUpdate" | "used" | "size" | "cost" | "_meta"
                )
            })
    }

    pub(super) fn prompt_response(result: Result<Value, Value>) -> Result<Value, Value> {
        result.and_then(|response| {
            let Some(failure) = response
                .get("_meta")
                .and_then(Self::air_session_failure)
                .filter(|failure| failure["severity"] == "error")
            else {
                return Ok(response);
            };
            // Both pinned Claude/Codex bridges reserve this policy for quota
            // exhaustion. Temporary rate limits offer retry; context and turn
            // budgets offer new_session. Do not infer quota from error prose.
            let quota = failure["category"] == "limit"
                && failure["actions"].as_array().is_some_and(Vec::is_empty);
            Err(protocol::error_with_data(
                protocol::INTERNAL_ERROR,
                failure["title"]
                    .as_str()
                    .unwrap_or("The provider could not complete this turn"),
                json!({
                    "errorKind": if quota { "quota_exhausted" } else { "provider_failure" },
                    "sessionFailure": failure,
                }),
            ))
        })
    }

    pub(super) async fn on_bridge_request(
        &self,
        harness: &str,
        generation: u64,
        id: Value,
        method: &str,
        mut params: Value,
    ) {
        let Some(origin) = self
            .live_bridge(harness)
            .await
            .filter(|bridge| bridge.generation() == generation)
        else {
            return;
        };
        if harness.contains("\u{1f}benchmark:") && protocol::session_id(&params).is_none() {
            origin.respond(id, Self::unanswered_client_request(method));
            return;
        }
        if let Some(bridge_session_id) = protocol::session_id(&params) {
            if self.is_naming_session(harness, &bridge_session_id) {
                // Nobody sees a naming session, so nothing it asks for is granted.
                {
                    let answer = if method == "session/request_permission" {
                        Ok(json!({ "outcome": { "outcome": "cancelled" } }))
                    } else {
                        Err(protocol::error(
                            protocol::METHOD_NOT_FOUND,
                            format!("{method} is not available to a naming session"),
                        ))
                    };
                    origin.respond(id, answer);
                }
                return;
            }
            if let Some(session_id) = self
                .host_session_for(harness, generation, &bridge_session_id)
                .await
            {
                if harness.contains("\u{1f}benchmark:") {
                    let owner_record = self.store.execution_owner(&session_id).await.ok().flatten();
                    if let Some(answer) = owned_permission_answer(
                        owner_record.as_ref().map(|(owner, _)| owner.profile),
                        method,
                        &params,
                    ) {
                        origin.respond(id, Ok(answer));
                        return;
                    }
                    let owner = owner_record.map(|(owner, _)| owner.owner_id);
                    let purpose = self
                        .store
                        .owned_session_purpose(&session_id)
                        .await
                        .ok()
                        .flatten()
                        .unwrap_or_else(|| "benchmark".into());
                    let event = json!({"sessionId":session_id,"update":{"sessionUpdate":"notice","_meta":{"executionOwner":{"kind":purpose,"id":owner},"executionViolation":format!("Unexpected native client request: {method}")}}});
                    Self::retain_violation(&self.store, &session_id, event);
                    origin.respond(id, Self::unanswered_client_request(method));
                    return;
                }
                params["sessionId"] = json!(session_id);
            } else {
                origin.respond(
                    id,
                    Err(invalid_params("Unknown or detached bridge session")),
                );
                return;
            }
        }
        let request_id = self.next_client_request_id.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut pending) = self.client_requests.lock() {
            pending.insert(
                request_id,
                ClientRequest {
                    harness: harness.to_string(),
                    generation,
                    bridge_id: id.clone(),
                    method: method.to_string(),
                },
            );
        }
        let has_frontend = self.frontend.lock().map(|f| f.is_some()).unwrap_or(false);
        if !has_frontend {
            // Nobody to ask: cancel the request so the bridge does not hang.
            if let Ok(mut pending) = self.client_requests.lock() {
                pending.remove(&request_id);
            }
            origin.respond(id, Self::unanswered_client_request(method));
            return;
        }
        self.send_to_frontend(protocol::request(json!(request_id), method, params));
    }

    /// Keeps the evidence that owned session `session_id` broke its policy:
    /// the session counts as violated from now on (see
    /// [`POLICY_VIOLATIONS`]), and `event` is written in the background.
    /// Not here: this loop carries every chat's updates, and a write held up
    /// by the store would stall all of them for its retries.
    pub(super) fn retain_violation(store: &SessionStore, session_id: &str, event: Value) {
        Self::hold_violation(session_id);
        let (store, session_id) = (store.clone(), session_id.to_string());
        tokio::spawn(async move {
            Self::write_violation(
                &store,
                &session_id,
                &event,
                VIOLATION_WRITE_ATTEMPTS,
                VIOLATION_WRITE_PAUSE,
            )
            .await;
        });
    }

    /// Counts owned session `session_id` as violated for the rest of the run.
    pub(super) fn hold_violation(session_id: &str) {
        policy_violations().insert(session_id.to_string(), true);
    }

    /// Writes a violation's evidence, `attempts` times at most, `pause`
    /// apart. Answers whether it is in the store; the session counts as
    /// violated either way, and the log says so when the attempts run out.
    pub(super) async fn write_violation(
        store: &SessionStore,
        session_id: &str,
        event: &Value,
        attempts: u32,
        pause: std::time::Duration,
    ) -> bool {
        for attempt in 1..=attempts {
            match store
                .append_events(session_id, std::slice::from_ref(event))
                .await
            {
                Ok(_) => return true,
                Err(error) => {
                    log::error!(
                        "[agent-host] cannot retain execution policy violation of {session_id} (attempt {attempt} of {attempts}): {error}"
                    );
                    if attempt < attempts {
                        tokio::time::sleep(pause).await;
                    }
                }
            }
        }
        log::error!(
            "[agent-host] execution policy violation of {session_id} was not written after {attempts} attempts; the session counts as violated for scoring until Flock restarts"
        );
        false
    }

    /// Whether owned session `session_id` broke its policy (see
    /// [`POLICY_VIOLATIONS`]). The store is read only the first time a
    /// session is asked about; a violation this run stamps meanwhile wins
    /// over what that read found.
    pub(super) async fn policy_violated(
        store: &SessionStore,
        session_id: &str,
    ) -> Result<bool, String> {
        let known = policy_violations().get(session_id).copied();
        if let Some(violated) = known {
            return Ok(violated);
        }
        let stored = store.execution_policy_violation(session_id).await?;
        Ok(*policy_violations()
            .entry(session_id.to_string())
            .or_insert(stored))
    }

    // -----------------------------------------------------------------------
    // Sessions
}
