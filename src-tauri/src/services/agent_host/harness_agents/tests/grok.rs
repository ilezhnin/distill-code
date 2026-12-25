//! The shapes are what the Grok CLI writes, `grok_build` 4.5 to 4.7.

use std::path::PathBuf;

use serde_json::{json, Value};

use super::{append, kinds, write_lines, Fixture};
use crate::services::agent_host::harness_agents::AgentState;

const CHAT: &str = "chat-session";
/// When the tests play, in milliseconds.
const START: i64 = 1_767_348_000_000;

/// A chat of Grok whose session has begun.
async fn chat() -> Fixture {
    let it = Fixture::of("grok-acp", CHAT).await;
    write_lines(&record(&it, CHAT), &[]);
    it
}

fn record(it: &Fixture, session: &str) -> PathBuf {
    it.home()
        .join("sessions/C%3A%5Cwork")
        .join(session)
        .join("updates.jsonl")
}

/// An update at second `at`.
fn update(at: i64, update: Value) -> Value {
    json!({
        "method": "session/update",
        "params": { "update": update, "_meta": { "agentTimestampMs": START + at * 1000 } },
    })
}

fn call(at: i64, id: &str, tool: &str, input: Value) -> Value {
    update(
        at,
        json!({
            "sessionUpdate": "tool_call", "toolCallId": id, "title": tool, "rawInput": input,
            "_meta": { "x.ai/tool": { "name": tool } },
        }),
    )
}

fn result(at: i64, id: &str, text: &str, output: Value) -> Value {
    let content = json!([{ "type": "content", "content": { "type": "text", "text": text } }]);
    update(
        at,
        json!({
            "sessionUpdate": "tool_call_update", "toolCallId": id, "status": "completed",
            "content": if text.is_empty() { json!([]) } else { content }, "rawOutput": output,
        }),
    )
}

fn spawned(at: i64, by: &str, id: &str, more: Value) -> Value {
    let mut notice = json!({
        "sessionUpdate": "subagent_spawned", "subagent_id": id, "child_session_id": id,
        "parent_session_id": by, "subagent_type": "general-purpose",
        "description": format!("Task of {id}"), "model": "model-x",
    });
    let fields = more.as_object().unwrap().clone();
    notice.as_object_mut().unwrap().extend(fields);
    update(at, notice)
}

fn finished(at: i64, id: &str, status: &str) -> Value {
    update(
        at,
        json!({ "sessionUpdate": "subagent_finished", "child_session_id": id, "status": status }),
    )
}

fn asked(at: i64, prompt: i64, text: &str) -> Value {
    update(
        at,
        json!({
            "sessionUpdate": "user_message_chunk",
            "content": { "type": "text", "annotations": { "audience": ["assistant"] }, "text": text },
            "_meta": { "modelId": "model-y", "promptIndex": prompt },
        }),
    )
}

fn said(at: i64, text: &str) -> Value {
    update(
        at,
        json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": text } }),
    )
}

fn ends(at: i64, reason: &str) -> Value {
    update(
        at,
        json!({ "sessionUpdate": "turn_completed", "stop_reason": reason, "agent_result": "No balance left" }),
    )
}

#[tokio::test]
async fn an_agent_is_found_by_the_notice_of_the_session_that_started_it() {
    let mut it = chat().await;
    append(
        &record(&it, CHAT),
        &[
            call(1, "call-1", "spawn_subagent", json!({ "prompt": "Look" })),
            spawned(2, CHAT, "scout", json!({})),
            // A chat that goes on from another has that one's notices too.
            spawned(2, "another-chat", "stranger", json!({})),
            result(3, "call-1", "Started.\nsubagent_id: scout\n", json!({})),
        ],
    );
    write_lines(&record(&it, "stranger"), &[asked(2, 0, "Not of this chat")]);
    write_lines(
        &record(&it, "scout"),
        &[
            asked(3, 0, "Look for the parser"),
            call(4, "c1", "read_file", json!({ "target_file": "a.rs" })),
            result(5, "c1", "fn parse()", json!({ "content": "fn parse()" })),
        ],
    );
    let look = it.look().await;

    assert_eq!(look.len(), 1);
    let agent = it.known("scout");
    assert_eq!(agent.state, AgentState::Running);
    assert_eq!(agent.parent_session_id, "root");
    assert_eq!(agent.info()["toolCallId"], "call-1");
    assert_eq!(agent.info()["kind"], "general-purpose");
    assert_eq!(agent.started_at, "2026-01-02T10:00:03.000Z");
    let chat = it.chat_of("scout").await;
    assert_eq!(chat.title.as_deref(), Some("Task of scout"));
    assert_eq!(chat.model_id.as_deref(), Some("model-y"));
    let updates = it.updates("scout").await;
    assert_eq!(
        kinds(&updates),
        ["user_message_chunk", "tool_call", "tool_call_update"]
    );
    assert_eq!(
        updates[0]["content"],
        json!({ "type": "text", "text": "Look for the parser" }),
        "shown to people too"
    );
    assert_eq!(updates[2]["content"][0]["content"]["text"], "fn parse()");
    assert_eq!(updates[2].get("rawOutput"), None, "it is the same text");

    append(
        &record(&it, "scout"),
        &[said(6, "In a.rs."), ends(7, "end_turn")],
    );
    it.look().await;
    assert_eq!(it.known("scout").state, AgentState::Completed);
    assert_eq!(
        it.known("scout").info()["endedAt"],
        "2026-01-02T10:00:07.000Z"
    );

    // Taken up again, it goes on in the same chat.
    append(
        &record(&it, CHAT),
        &[
            finished(8, "scout", "completed"),
            spawned(9, CHAT, "scout", json!({})),
        ],
    );
    append(&record(&it, "scout"), &[asked(9, 1, "And the tests?")]);
    it.look().await;
    assert_eq!(it.known("scout").state, AgentState::Running);
    let updates = it.updates("scout").await;
    let first = &updates[0]["_meta"]["distill"]["messageId"];
    let second = &updates.last().unwrap()["_meta"]["distill"]["messageId"];
    assert_ne!(first, second);
    it.close().await;
}

#[tokio::test]
async fn each_end_of_an_agent_is_told_apart() {
    let mut it = chat().await;
    for (id, end, notice, state) in [
        ("answered", "end_turn", None, AgentState::Completed),
        ("refused", "error", None, AgentState::Failed),
        ("limited", "rate_limit", None, AgentState::Failed),
        ("stopped", "cancelled", None, AgentState::Stopped),
        // The notice alone: its session says nothing of an end.
        ("killed", "", Some("cancelled"), AgentState::Stopped),
        ("working", "", None, AgentState::Running),
    ] {
        append(&record(&it, CHAT), &[spawned(1, CHAT, id, json!({}))]);
        write_lines(&record(&it, id), &[asked(2, 0, "Go"), said(3, "Working")]);
        if !end.is_empty() {
            append(&record(&it, id), &[ends(4, end)]);
        }
        if let Some(status) = notice {
            append(&record(&it, CHAT), &[finished(5, id, status)]);
        }
        it.look().await;
        assert_eq!(it.known(id).state, state, "{id}");
    }
    assert_eq!(it.known("refused").info()["failure"], "No balance left");
    assert_eq!(
        it.known("limited").info()["failure"],
        "Grok's rate limit was reached"
    );
    it.close().await;
}

#[tokio::test]
async fn the_agents_of_a_workflow_carry_its_names() {
    let mut it = chat().await;
    let run = |id: &str| json!({ "type": "Workflow", "run_id": id });
    append(
        &record(&it, CHAT),
        &[
            call(1, "check", "workflow", json!({ "validate_only": true })),
            result(1, "check", "", run("")),
            call(2, "call-wf", "workflow", json!({})),
            update(
                2,
                json!({ "sessionUpdate": "workflow_updated", "run_id": "wf_1", "name": "name-batches" }),
            ),
            spawned(3, CHAT, "one", json!({ "workflow_run_id": "wf_1" })),
            result(3, "call-wf", "", run("wf_1")),
        ],
    );
    write_lines(&record(&it, "one"), &[asked(3, 0, "Name them")]);
    it.look().await;
    let info = it.known("one").info();
    assert_eq!(info["runId"], "wf_1");
    assert_eq!(info["runName"], "name-batches");
    assert_eq!(info["toolCallId"], "call-wf");
    assert_eq!(info["taskId"], Value::Null, "nothing stops the run alone");

    // A call that stops the run is not the one that began it.
    append(
        &record(&it, CHAT),
        &[
            update(
                4,
                json!({ "sessionUpdate": "workflow_updated", "run_id": "wf_1", "name": "name-batches",
                    "agents": [{ "agent_id": "one", "label": "batch 1", "phase": "Name" }] }),
            ),
            call(
                5,
                "call-stop",
                "workflow",
                json!({ "source": { "type": "stop" } }),
            ),
            result(6, "call-stop", "", run("wf_1")),
        ],
    );
    it.look().await;
    assert_eq!(it.known("one").info()["phase"], "Name");
    assert_eq!(it.known("one").info()["toolCallId"], "call-wf");
    it.close().await;
}

#[tokio::test]
async fn an_agent_hangs_under_the_agent_that_started_it() {
    let mut it = chat().await;
    append(&record(&it, CHAT), &[spawned(1, CHAT, "lead", json!({}))]);
    write_lines(
        &record(&it, "lead"),
        &[
            asked(2, 0, "Lead"),
            call(3, "c1", "spawn_subagent", json!({})),
            spawned(3, "lead", "helper", json!({})),
            result(4, "c1", "subagent_id: helper", json!({})),
        ],
    );
    write_lines(&record(&it, "helper"), &[asked(4, 0, "Help")]);
    it.look().await;
    let lead = it.known("lead").session_id.clone();
    assert_eq!(it.known("helper").parent_session_id, lead);
    assert_eq!(it.known("helper").info()["toolCallId"], "c1");
    it.close().await;
}
