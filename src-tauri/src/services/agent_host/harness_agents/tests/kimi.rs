//! The shapes are what Kimi Code 2.1 writes.

use std::path::PathBuf;

use serde_json::{json, Value};

use super::{append, kinds, write_lines, Fixture};
use crate::services::agent_host::harness_agents::AgentState;

const CHAT: &str = "session_chat";
/// When the tests play, in milliseconds.
const START: i64 = 1_767_348_000_000;

/// A chat of Kimi whose session has begun.
async fn chat() -> Fixture {
    let it = Fixture::of("kimi-acp", CHAT).await;
    begin(&it, CHAT);
    it
}

/// A session under the CLI's home, as its index has it.
fn begin(it: &Fixture, session: &str) {
    let dir = it.home().join("sessions").join(session);
    write_lines(
        &it.home().join("session_index.jsonl"),
        &[json!({ "sessionId": session, "sessionDir": dir })],
    );
    write_lines(&record(it, session, "main"), &[]);
}

fn record(it: &Fixture, session: &str, agent: &str) -> PathBuf {
    it.home()
        .join("sessions")
        .join(session)
        .join("agents")
        .join(agent)
        .join("wire.jsonl")
}

/// A record at second `at`.
fn line(at: i64, kind: &str, more: Value) -> Value {
    let mut record = json!({ "type": kind, "time": START + at * 1000 });
    let fields = more.as_object().unwrap().clone();
    record.as_object_mut().unwrap().extend(fields);
    record
}

fn event(at: i64, turn: &str, event: Value) -> Value {
    let mut event = event;
    event["turnId"] = json!(turn);
    event["stepUuid"] = json!(format!("step-of-{turn}"));
    line(at, "context.append_loop_event", json!({ "event": event }))
}

fn call(at: i64, turn: &str, id: &str, tool: &str, args: Value) -> Value {
    event(
        at,
        turn,
        json!({ "type": "tool.call", "toolCallId": id, "name": tool, "args": args,
            "display": { "kind": "file_io", "operation": "read", "path": args["path"] } }),
    )
}

fn result(at: i64, id: &str, output: &str) -> Value {
    line(
        at,
        "context.append_loop_event",
        json!({ "event": { "type": "tool.result", "toolCallId": id, "result": { "output": output } } }),
    )
}

fn said(at: i64, turn: &str, text: &str) -> Value {
    event(
        at,
        turn,
        json!({ "type": "content.part", "part": { "type": "text", "text": text } }),
    )
}

fn spawned(at: i64, agent: &str, call: &str) -> Value {
    line(
        at,
        "subagent.spawned",
        json!({ "subagentId": agent, "subagentName": "explore", "parentToolCallId": call,
            "description": format!("Task of {agent}"), "model": "model-x", "thinkingEffort": "low" }),
    )
}

fn prompt(at: i64, turn: i64, id: &str, origin: Value, text: &str) -> Value {
    line(
        at,
        "turn.prompt",
        json!({ "promptId": id, "turnId": turn, "origin": origin,
            "input": [{ "type": "text", "text": text }] }),
    )
}

fn task(at: i64, text: &str) -> Value {
    let origin = json!({ "kind": "system_trigger", "name": "subagent" });
    prompt(at, 0, &format!("prompt-{at}"), origin, text)
}

fn ends(at: i64, reason: &str) -> Value {
    line(
        at,
        "turn.ended",
        json!({ "turnId": 0, "reason": reason, "error": { "message": "Quota is used up" } }),
    )
}

#[tokio::test]
async fn an_agent_is_found_by_the_note_of_the_one_that_started_it() {
    let mut it = chat().await;
    append(
        &record(&it, CHAT, "main"),
        &[
            call(1, "3", "tool_1", "Agent", json!({})),
            spawned(2, "agent-0", "tool_1"),
        ],
    );
    assert!(it.look().await.is_empty(), "it has no record yet");
    write_lines(
        &record(&it, CHAT, "agent-0"),
        &[
            json!({ "type": "metadata", "created_at": START + 2000 }),
            line(
                2,
                "profile.bind",
                json!({ "modelAlias": "model-y", "thinkingEffort": "high" }),
            ),
            task(
                3,
                "<git-context>\nBranch: main\n</git-context>\n\nFind the parser",
            ),
            event(
                4,
                "0",
                json!({ "type": "content.part", "part": { "type": "think", "think": "Hm." } }),
            ),
            call(5, "0", "tool_9", "Read", json!({ "path": "a.rs" })),
            result(6, "tool_9", "fn parse()"),
        ],
    );
    let look = it.look().await;

    assert_eq!(look.len(), 1);
    let id = format!("{CHAT}/agent-0");
    let agent = it.known(&id);
    assert_eq!(agent.state, AgentState::Running);
    assert_eq!(agent.parent_session_id, "root");
    assert_eq!(agent.info()["agentId"], "agent-0");
    assert_eq!(agent.info()["kind"], "explore");
    assert_eq!(
        agent.info()["toolCallId"],
        "3:tool_1",
        "the chat's transcript has the call under its turn"
    );
    assert_eq!(agent.started_at, "2026-01-02T10:00:02.000Z");
    let chat = it.chat_of(&id).await;
    assert_eq!(chat.title.as_deref(), Some("Task of agent-0"));
    assert_eq!(chat.model_id.as_deref(), Some("model-y"));
    assert_eq!(chat.reasoning_effort.as_deref(), Some("high"));
    let updates = it.updates(&id).await;
    assert_eq!(
        kinds(&updates),
        [
            "user_message_chunk",
            "agent_thought_chunk",
            "tool_call",
            "tool_call_update"
        ]
    );
    assert_eq!(updates[0]["content"]["text"], "Find the parser");
    assert_eq!(updates[2]["title"], "Reading a.rs", "as in a chat");
    assert_eq!(updates[2]["rawInput"], json!({ "path": "a.rs" }));
    assert_eq!(updates[2]["content"], json!([]), "it is the input again");
    assert_eq!(updates[2]["toolCallId"], updates[3]["toolCallId"]);
    assert_eq!(updates[3]["content"][0]["content"]["text"], "fn parse()");
    assert_eq!(updates[3].get("rawOutput"), None, "it is the same text");

    append(
        &record(&it, CHAT, "agent-0"),
        &[said(7, "0", "In a.rs."), ends(8, "completed")],
    );
    it.look().await;
    assert_eq!(it.known(&id).state, AgentState::Completed);
    let chat = it.chat_of(&id).await;
    assert_eq!(chat.last_snippet.as_deref(), Some("In a.rs."));
    it.close().await;
}

#[tokio::test]
async fn the_calls_of_an_agent_are_called_what_a_chat_calls_them() {
    let mut it = chat().await;
    append(
        &record(&it, CHAT, "main"),
        &[spawned(1, "agent-0", "tool_1")],
    );
    let command = "cargo test --workspace --all-features -- --nocapture parser";
    write_lines(
        &record(&it, CHAT, "agent-0"),
        &[
            task(2, "Go"),
            call(2, "0", "tool_2", "Bash", json!({ "command": command })),
            call(3, "0", "tool_3", "Grep", json!({ "pattern": "fn parse" })),
            call(4, "0", "tool_4", "TaskList", json!({})),
        ],
    );
    it.look().await;
    let updates = it.updates(&format!("{CHAT}/agent-0")).await;
    let calls = updates[1..].iter();
    let titles: Vec<_> = calls.map(|update| &update["title"]).collect();
    assert_eq!(
        titles,
        [
            "Running: cargo test --workspace --all-features -- --nocaptu…",
            "Searching for 'fn parse'",
            "TaskList",
        ]
    );
    it.close().await;
}

#[tokio::test]
async fn agents_of_two_sessions_of_a_chat_are_not_taken_for_each_other() {
    let mut it = chat().await;
    for session in [CHAT, "session_next"] {
        if session != CHAT {
            // The chat went on in a session of its own.
            begin(&it, session);
            it.session.id = session.to_string();
        }
        append(
            &record(&it, session, "main"),
            &[
                call(1, "0", "tool_1", "Agent", json!({})),
                spawned(2, "agent-0", "tool_1"),
            ],
        );
        write_lines(&record(&it, session, "agent-0"), &[task(3, session)]);
        it.look().await;
    }
    for session in [CHAT, "session_next"] {
        let updates = it.updates(&format!("{session}/agent-0")).await;
        assert_eq!(updates[0]["content"]["text"], session);
    }
    it.close().await;
}

#[tokio::test]
async fn each_end_of_an_agent_is_told_apart() {
    let mut it = chat().await;
    for (agent, end, note, state) in [
        ("agent-0", Some("completed"), None, AgentState::Completed),
        ("agent-1", Some("failed"), None, AgentState::Failed),
        ("agent-2", Some("cancelled"), None, AgentState::Stopped),
        // Only the one that started it says how it ended.
        (
            "agent-3",
            None,
            Some("subagent.cancelled"),
            AgentState::Stopped,
        ),
        ("agent-4", None, None, AgentState::Running),
    ] {
        append(&record(&it, CHAT, "main"), &[spawned(1, agent, "tool_1")]);
        write_lines(
            &record(&it, CHAT, agent),
            &[task(2, "Go"), said(3, "0", "Working")],
        );
        if let Some(reason) = end {
            append(&record(&it, CHAT, agent), &[ends(4, reason)]);
        }
        if let Some(note) = note {
            append(
                &record(&it, CHAT, "main"),
                &[line(5, note, json!({ "subagentId": agent }))],
            );
        }
        it.look().await;
        assert_eq!(it.known(&format!("{CHAT}/{agent}")).state, state, "{agent}");
    }
    let failed = it.known(&format!("{CHAT}/agent-1"));
    assert_eq!(failed.info()["failure"], "Quota is used up");
    it.close().await;
}

#[tokio::test]
async fn an_agent_hangs_under_the_agent_that_started_it() {
    let mut it = chat().await;
    append(
        &record(&it, CHAT, "main"),
        &[spawned(1, "agent-0", "tool_1")],
    );
    write_lines(
        &record(&it, CHAT, "agent-0"),
        &[
            task(2, "Lead"),
            call(3, "0", "tool_2", "Agent", json!({})),
            spawned(3, "agent-1", "tool_2"),
            // A job it set for itself is not a message of anybody.
            prompt(4, 1, "wake", json!({ "kind": "cron" }), "Wake up"),
        ],
    );
    write_lines(&record(&it, CHAT, "agent-1"), &[task(4, "Help")]);
    it.look().await;
    let [lead, helper] = ["agent-0", "agent-1"].map(|agent| format!("{CHAT}/{agent}"));
    assert_eq!(
        it.known(&helper).parent_session_id,
        it.known(&lead).session_id
    );
    let updates = it.updates(&lead).await;
    assert_eq!(kinds(&updates), ["user_message_chunk", "tool_call"]);
    assert_eq!(
        it.known(&helper).info()["toolCallId"],
        updates[1]["toolCallId"]
    );
    it.close().await;
}
