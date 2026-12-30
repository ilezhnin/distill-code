//! Steering uses provider acknowledgement, never an in-memory next-turn queue.
use super::*;

const MAX_PENDING_NATIVE_STEERS: usize = 64;

pub(super) struct PendingSteer {
    message_id: String,
    run_id: String,
    blocks: Vec<Value>,
    delivered: Arc<AtomicBool>,
    /// `_session/steering` returned `injected`, so only a delayed provider
    /// echo keeps this entry around.
    settled: bool,
}

/// The id of the reply that goes on after a steered message.
///
/// It must not end in `:reply`. That suffix names a reply of history recorded
/// before replies had ids of their own (`renderer_identity` in the store, and
/// the renderer derives the same), and the renderer's scanners leave such ids
/// alone as handled long ago. Named that way, the rest of a steered turn had
/// its plan, roadmap and memory blocks ignored: on 2026-11-09 a conductor's
/// wave plan never started because a notice had been steered into its turn.
fn steered_reply_id(message_id: &str) -> String {
    format!("{message_id}:steered")
}

fn delivery_update(session_id: &str, message_id: &str, delivery: &str) -> Value {
    json!({"sessionId": session_id, "update": {
        "sessionUpdate": "session_info_update",
        "_meta": {"steeringDelivery": {"messageId": message_id, "delivery": delivery}}
    }})
}

pub(super) fn acknowledge_echo(
    pending: &mut Vec<PendingSteer>,
    received_run: Option<&str>,
    params: &mut Value,
) -> Option<String> {
    if params
        .pointer("/update/sessionUpdate")
        .and_then(Value::as_str)
        != Some("user_message_chunk")
    {
        return None;
    }
    let content = params.pointer("/update/content")?;
    let matching = pending.iter_mut().find_map(|entry| {
        if received_run != Some(entry.run_id.as_str()) {
            return None;
        }
        let index = entry.blocks.iter().position(|block| {
            // Echoes may add provider annotations. Match the actual payload.
            ["type", "text", "data", "mimeType", "resource", "uri"]
                .iter()
                .all(|key| block.get(key) == content.get(key))
        })?;
        entry.blocks.remove(index);
        let first = !entry.delivered.swap(true, Ordering::SeqCst);
        Some((entry.message_id.clone(), first))
    });
    if let Some((message_id, first)) = matching {
        *params = delivery_update(
            params["sessionId"].as_str().unwrap_or_default(),
            &message_id,
            "steer",
        );
        pending.retain(|entry| !entry.blocks.is_empty());
        return first.then_some(message_id);
    }
    None
}

/// The harnesses whose steering extension answers `promptRequired` instead of
/// starting a turn of its own when no prompt runs: Claude Code's, the one
/// Flock adds to Kimi Code (`kimi_steering`), and codex-acp's from 2.5 on
/// (the pinned bridge; `turn/steer` joins the running turn).
fn steers_natively(harness: &str) -> bool {
    matches!(harness, "claude-acp" | "kimi-acp" | "codex-acp")
}

/// Whether the adapter echoes a steered prompt back as a `user_message_chunk`
/// notification that `acknowledge_echo` must deduplicate. Claude Code
/// suppresses `steeredEchoes` inside `claude-agent-acp`, and Kimi's steering
/// preload calls `submitSteer` without emitting a user chunk.
fn echoes_steered_input(harness: &str) -> bool {
    harness == "codex-acp"
}

pub(super) fn has_unsettled_native_steers(pending: &[PendingSteer]) -> bool {
    pending.iter().any(|entry| !entry.settled)
}

pub(super) fn prune_native_steers(pending: &mut Vec<PendingSteer>, active_run: Option<&str>) {
    pending.retain(|entry| Some(entry.run_id.as_str()) == active_run && !entry.blocks.is_empty());
}

/// Bound genuinely in-flight `_session/steering` requests at 64 while evicting
/// older already-acknowledged echo guards so a long turn with >64 monitor
/// updates never permanently locks steering into `"queued"` mode.
pub(super) fn admit_native_steer(pending: &mut Vec<PendingSteer>, run_id: &str) -> bool {
    prune_native_steers(pending, Some(run_id));
    while pending.len() >= MAX_PENDING_NATIVE_STEERS {
        let Some(oldest_settled) = pending.iter().position(|entry| entry.settled) else {
            return false;
        };
        pending.remove(oldest_settled);
    }
    true
}

/// Settle a `PendingSteer` once `_session/steering` answers. Bridges that
/// consume the steered prompt internally never send a `user_message_chunk`
/// echo, so keeping their entries leaked 1 slot per steer and shut steering
/// off after 64 steers in a single turn.
pub(super) fn settle_native_steer(
    pending: &mut Vec<PendingSteer>,
    harness: &str,
    message_id: &str,
    outcome: Option<&str>,
) {
    if echoes_steered_input(harness) && outcome == Some("injected") {
        if let Some(entry) = pending
            .iter_mut()
            .find(|entry| entry.message_id == message_id)
        {
            entry.settled = true;
        }
        return;
    }
    if matches!(
        outcome,
        Some("injected" | "startedNewTurn" | "failed" | "promptRequired")
    ) {
        pending.retain(|entry| entry.message_id != message_id);
    }
}

#[cfg(test)]
impl PendingSteer {
    /// A message steered into run `run_id` whose echo has not come back yet.
    pub(super) fn awaiting(message_id: &str, run_id: &str, blocks: Vec<Value>) -> Self {
        Self {
            message_id: message_id.into(),
            run_id: run_id.into(),
            blocks,
            delivered: Arc::new(AtomicBool::new(false)),
            settled: false,
        }
    }
}

impl Inner {
    /// Tell a Kimi chat's record follower about a message steered into its
    /// session: the chat's latest message, which a turn Kimi starts by itself
    /// follows, and with `own_turn`, a message Kimi answers in a turn of its
    /// own. False when the chat has no follower for this session.
    async fn note_kimi_steer(
        &self,
        session_id: &str,
        bridge_session_id: &str,
        generation: u64,
        message_id: &str,
        own_turn: bool,
    ) -> bool {
        let mut follows = self.kimi_follows.lock().await;
        let Some(follow) = follows.get_mut(session_id).filter(|follow| {
            follow.bridge_session_id == bridge_session_id && follow.generation == generation
        }) else {
            return false;
        };
        follow.latest_message = Some(message_id.to_string());
        if own_turn {
            follow.queued.push_back(message_id.to_string());
        }
        true
    }

    pub async fn steer(self: &Arc<Self>, params: Value) -> Result<Value, Value> {
        let session_id =
            protocol::session_id(&params).ok_or_else(|| invalid_params("sessionId required"))?;
        if Self::has_plugin_marker(&params) {
            return Err(Self::plugin_refused("guard_stale"));
        }
        let lock = self.attach_lock(&session_id).await;
        let _guard = lock.lock().await;
        let prompt = params.get("prompt").cloned().unwrap_or(Value::Null);
        let blocks = prompt
            .as_array()
            .filter(|blocks| !blocks.is_empty())
            .ok_or_else(|| invalid_params("Non-empty prompt required"))?;
        let ids = TurnIds::new();
        let queued =
            || json!({"runId": ids.run_id, "messageId": ids.message_id, "delivery": "queued"});
        let (route, bridge_session_id, generation, run_id, harness) = {
            let mut sessions = self.sessions.lock().await;
            if self.shutdown_prepared.load(Ordering::SeqCst) {
                return Err(invalid_params("Flock is closing"));
            }
            let Some(runtime) = sessions.get_mut(&session_id) else {
                return Ok(queued());
            };
            // A turn the agent started by itself (a Codex goal continuation,
            // a woken Claude) is offered to the bridge like a prompt's turn;
            // a bridge that steers only its prompts' turns answers that none
            // runs. A Codex goal starts its next turn within milliseconds of
            // the last one's end, so a message held for the end of the turn
            // never went in (2026-12-03: a conductor chat kept its queue and
            // refused Steer for as long as its goal ran).
            let Some(run_id) = runtime
                .run
                .as_ref()
                .map(|run| run.run_id.clone())
                .or_else(|| runtime.background.active_run_id().map(str::to_owned))
            else {
                return Ok(queued());
            };
            let expected = params["expectedRunId"].as_str().unwrap_or_default();
            if expected != run_id && expected != "__flock_unknown_active_run__" {
                return Err(protocol::error_with_data(
                    protocol::INVALID_PARAMS,
                    format!("expected run `{expected}` but found `{run_id}`"),
                    json!({"actualRunId": run_id}),
                ));
            }
            let Some((route, bridge_session_id, generation)) = runtime.route() else {
                return Ok(queued());
            };
            // Keep operator input in the queue for a conversational turn.
            // A structured background reply cannot also answer a steer.
            if runtime.execution_profile.is_some()
                || runtime
                    .run
                    .as_ref()
                    .is_some_and(|run| run.plugin_activity.is_some())
                || !admit_native_steer(&mut runtime.native_steers, &run_id)
            {
                return Ok(queued());
            }
            (
                route,
                bridge_session_id,
                generation,
                run_id,
                runtime.harness.clone(),
            )
        };
        let Some(bridge) = self.live_bridge(&route).await else {
            return Ok(queued());
        };
        // Only an extension that can refuse idle injection without starting
        // an unowned turn is used (`steers_natively`): a turn the adapter
        // starts by itself has no completion response. Every other adapter's
        // input stays in the durable renderer queue until its turn ends.
        if !steers_natively(&harness)
            || !bridge.supports_steering()
            || bridge.generation() != generation
        {
            return Ok(queued());
        }
        let mut meta = params
            .get("_meta")
            .cloned()
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({}));
        meta["nativeSteering"] = json!(true);
        // `record_user_prompt` writes past the event loop, so the loop is
        // drained first, as for an ordinary turn: what the agent wrote before
        // this message and the loop still held was committed after the
        // message's rows and stamped as its reply, and showed below it
        // (2026-11-25 hunt, D-7).
        self.drain_bridge_events().await?;
        // Save before dispatch. A crash or uncertain transport outcome must
        // leave inspectable input, not silently retry a possibly executed steer.
        let recorded = self
            .record_user_prompt(&session_id, &prompt, &meta, &ids)
            .await?;
        let delivered = Arc::new(AtomicBool::new(false));
        let mut self_started_reply = None;
        {
            let mut sessions = self.sessions.lock().await;
            if let Some(runtime) = sessions.get_mut(&session_id) {
                // Input already has a durable transcript position. Stream its
                // continuation under a separate reply id even when the adapter
                // consumes the SDK echo internally (Claude does).
                if let Some(run) = runtime.run.as_mut().filter(|run| run.run_id == run_id) {
                    run.assistant_message_id = steered_reply_id(&ids.message_id);
                } else {
                    self_started_reply = runtime
                        .background
                        .continue_reply_as(&run_id, steered_reply_id(&ids.message_id));
                }
                runtime.native_steers.push(PendingSteer {
                    message_id: ids.message_id.clone(),
                    run_id: run_id.clone(),
                    blocks: blocks.clone(),
                    delivered: Arc::clone(&delivered),
                    settled: false,
                });
            }
        }
        meta["steering"] = json!({"idleBehavior": "promptRequired"});
        let response = bridge
            .request_within(
                "_session/steering",
                json!({"sessionId": bridge_session_id, "prompt": prompt, "_meta": meta}),
                Some(std::time::Duration::from_secs(30)),
            )
            .await;
        let _ = self.drain_bridge_events().await;
        let outcome = response
            .as_ref()
            .ok()
            .and_then(|value| value["outcome"].as_str());
        if outcome == Some("promptRequired") && !delivered.load(Ordering::SeqCst) {
            if let Some(recorded) = recorded {
                self.store
                    .discard_prompt(&session_id, &recorded.event_ids, &recorded.undo)
                    .await
                    .map_err(protocol::internal)?;
            }
            if let Some(runtime) = self.sessions.lock().await.get_mut(&session_id) {
                runtime
                    .native_steers
                    .retain(|entry| entry.message_id != ids.message_id);
                // The message was taken back, so whatever is still to come of
                // a self-started turn is not its reply.
                if let Some(reply) = self_started_reply {
                    runtime.background.continue_reply_as(&run_id, reply);
                }
            }
            return Ok(queued());
        }
        if let Some(runtime) = self.sessions.lock().await.get_mut(&session_id) {
            settle_native_steer(
                &mut runtime.native_steers,
                &harness,
                &ids.message_id,
                outcome,
            );
        }
        // Kimi steers into a prompt's turn only while it runs. A turn that
        // ended as the message arrived leaves it a turn of its own, which
        // Kimi's adapter does not forward: the record follower shows it under
        // the message, as it shows a prompt Kimi queued.
        let mut own_turn_shown = false;
        if harness == "kimi-acp" && matches!(outcome, Some("injected" | "startedNewTurn")) {
            let own_turn = outcome == Some("startedNewTurn");
            let followed = self
                .note_kimi_steer(
                    &session_id,
                    &bridge_session_id,
                    generation,
                    &ids.message_id,
                    own_turn,
                )
                .await;
            own_turn_shown = own_turn && followed;
        }
        let delivery =
            if delivered.load(Ordering::SeqCst) || outcome == Some("injected") || own_turn_shown {
                "steer"
            } else if outcome == Some("failed") {
                "steer_failed"
            } else {
                "steer_unconfirmed"
            };
        let update = delivery_update(&session_id, &ids.message_id, delivery);
        if let Err(error) = self
            .store
            .append_events(&session_id, std::slice::from_ref(&update))
            .await
        {
            log::warn!("[agent-host] could not persist steering receipt: {error}");
        }
        self.notify_frontend("session/update", update);
        Ok(json!({"runId": run_id, "messageId": ids.message_id, "delivery": delivery}))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_reply_after_a_steered_message_is_not_named_like_older_history() {
        let id = super::steered_reply_id("m1");
        assert_eq!(id, "m1:steered");
        // The renderer skips every id with the suffix of a derived reply.
        assert!(!id.ends_with(":reply"));
    }

    use super::*;

    fn pending() -> (Vec<PendingSteer>, Arc<AtomicBool>) {
        let delivered = Arc::new(AtomicBool::new(false));
        (
            vec![PendingSteer {
                message_id: "monitor-input".into(),
                run_id: "active".into(),
                blocks: vec![
                    json!({"type": "text", "text": "event"}),
                    json!({"type": "image", "data": "image", "mimeType": "image/png"}),
                ],
                delivered: Arc::clone(&delivered),
                settled: false,
            }],
            delivered,
        )
    }

    #[test]
    fn non_echoing_and_settled_steers_never_lock_out_turn_after_64_messages() {
        let mut claude_pending = Vec::new();
        for idx in 0..120 {
            assert!(admit_native_steer(&mut claude_pending, "run-1"));
            let id = format!("claude-{idx}");
            claude_pending.push(PendingSteer::awaiting(
                &id,
                "run-1",
                vec![json!({"type": "text", "text": id})],
            ));
            settle_native_steer(&mut claude_pending, "claude-acp", &id, Some("injected"));
            assert!(claude_pending.is_empty());
        }

        let mut codex_pending = Vec::new();
        for idx in 0..120 {
            assert!(admit_native_steer(&mut codex_pending, "run-1"));
            let id = format!("codex-{idx}");
            codex_pending.push(PendingSteer::awaiting(
                &id,
                "run-1",
                vec![json!({"type": "text", "text": id})],
            ));
            settle_native_steer(&mut codex_pending, "codex-acp", &id, Some("injected"));
        }
        assert_eq!(codex_pending.len(), MAX_PENDING_NATIVE_STEERS);
        assert!(!has_unsettled_native_steers(&codex_pending));
        // The newest settled guard stays available for delayed echo deduplication.
        let mut echo = json!({"sessionId": "bridge-session", "update": {"sessionUpdate": "user_message_chunk", "content": {"type": "text", "text": "codex-119"}}});
        assert_eq!(
            acknowledge_echo(&mut codex_pending, Some("run-1"), &mut echo).as_deref(),
            Some("codex-119")
        );

        // 64 genuinely unsettled in-flight RPCs still enforce the backpressure cap.
        let mut inflight = Vec::new();
        for idx in 0..MAX_PENDING_NATIVE_STEERS {
            assert!(admit_native_steer(&mut inflight, "run-1"));
            let id = format!("inflight-{idx}");
            inflight.push(PendingSteer::awaiting(
                &id,
                "run-1",
                vec![json!({"type": "text", "text": id})],
            ));
        }
        assert!(has_unsettled_native_steers(&inflight));
        assert!(!admit_native_steer(&mut inflight, "run-1"));
    }

    #[test]
    fn only_adapters_that_refuse_idle_injection_are_steered() {
        assert!(steers_natively("claude-acp"));
        assert!(steers_natively("kimi-acp"));
        assert!(steers_natively("codex-acp"));
        for harness in ["grok-acp", "zai-acp", "goose", ""] {
            assert!(!steers_natively(harness), "{harness}");
        }
    }

    #[test]
    fn native_echo_receipts_do_not_duplicate_input_or_use_the_active_prompt_id() {
        let (mut pending, delivered) = pending();
        let mut echo = json!({"sessionId": "bridge-session", "update": {"sessionUpdate": "user_message_chunk", "content": {"type": "text", "text": "event", "annotations": {"audience": ["user"]}}}});
        acknowledge_echo(&mut pending, Some("active"), &mut echo);
        assert_eq!(
            echo,
            delivery_update("bridge-session", "monitor-input", "steer")
        );
        assert!(delivered.load(Ordering::SeqCst));
        assert_eq!(pending[0].blocks.len(), 1);
        echo = json!({"sessionId": "bridge-session", "update": {"sessionUpdate": "user_message_chunk", "content": {"type": "image", "data": "image", "mimeType": "image/png"}}});
        acknowledge_echo(&mut pending, Some("active"), &mut echo);
        assert!(pending.is_empty());
        assert_eq!(
            echo.pointer("/update/_meta/steeringDelivery/messageId"),
            Some(&json!("monitor-input"))
        );
    }

    #[test]
    fn unrelated_updates_cannot_confirm_pending_input() {
        let (mut pending, delivered) = pending();
        for (kind, text) in [
            ("agent_message_chunk", "event"),
            ("user_message_chunk", "different input"),
        ] {
            let mut update = json!({"sessionId": "bridge-session", "update": {"sessionUpdate": kind, "content": {"type": "text", "text": text}}});
            let original = update.clone();
            acknowledge_echo(&mut pending, Some("active"), &mut update);
            assert_eq!(update, original);
        }
        assert!(!delivered.load(Ordering::SeqCst));
        assert_eq!(pending[0].blocks.len(), 2);
    }

    #[test]
    fn saved_pending_input_stays_unconfirmed_until_a_receipt_survives_replay() {
        let ids = TurnIds::new();
        let events = Inner::user_prompt_events(
            "session",
            &json!([{ "type": "text", "text": "event" }]),
            &json!({"nativeSteering": true, "origin": "distillctl_cross_session", "distillDeliveryId": "idempotency-key"}),
            &ids,
            "now",
        );
        assert_eq!(
            events[0].pointer("/update/_meta/distill/delivery"),
            Some(&json!("steer_unconfirmed"))
        );
        assert_eq!(
            events[0].pointer("/update/_meta/distillDeliveryId"),
            Some(&json!("idempotency-key"))
        );
        assert!(events[0].pointer("/update/_meta/distill/steer").is_none());
    }
}
