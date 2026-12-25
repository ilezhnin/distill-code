//! The shapes are what the Antigravity CLI 1.5 writes.

use std::path::PathBuf;

use serde_json::{json, Value};

use super::{append, kinds, run_sql, stamp, write_lines, Fixture};
use crate::services::agent_host::harness_agents::AgentState;

const CHAT: &str = "chat-conversation";

/// A chat of Antigravity whose conversation has begun. The call its agents
/// were started by came to step 22.
async fn chat() -> Fixture {
    let it = Fixture::of("antigravity-acp", CHAT).await;
    std::fs::create_dir_all(generated(&it, CHAT).join("subagents")).unwrap();
    // Field 1 of field 4 is the id; the fields before them are of each kind.
    let call = b"\x08\x96\x01\x11\0\0\0\0\0\0\0\0\x1a\x02hi\x22\x0b\x0a\x06call-9\x12\x01x";
    let hex: String = call.iter().map(|byte| format!("{byte:02x}")).collect();
    let steps = format!("INSERT INTO steps VALUES (21, NULL), (22, x'{hex}')");
    run_sql(
        &it.home().join("conversations").join(format!("{CHAT}.db")),
        &["CREATE TABLE steps (idx INTEGER, metadata BLOB)", &steps],
    )
    .await;
    it
}

fn generated(it: &Fixture, conversation: &str) -> PathBuf {
    it.home()
        .join("brain")
        .join(conversation)
        .join(".system_generated")
}

fn record(it: &Fixture, agent: &str) -> PathBuf {
    generated(it, agent).join("logs/transcript_full.jsonl")
}

/// What the CLI says of an agent that `by` started, whose call came to `step`.
fn note(it: &Fixture, by: &str, agent: &str, state: &str, step: i64) {
    let dir = generated(it, by).join("subagents");
    std::fs::create_dir_all(&dir).unwrap();
    let note = json!({
        "conversationId": agent,
        "subagentDescriptor": { "typeName": "researcher", "role": "Parser Scout" },
        "state": format!("SUBAGENT_STATE_{state}"),
        "spawnStepIndex": step,
    });
    std::fs::write(dir.join(format!("{agent}.json")), note.to_string()).unwrap();
}

fn step(index: u32, kind: &str, more: Value) -> Value {
    let mut step = json!({
        "step_index": index, "type": kind, "status": "DONE",
        "created_at": stamp(index),
    });
    let fields = more.as_object().unwrap().clone();
    step.as_object_mut().unwrap().extend(fields);
    step
}

fn told(index: u32, sender: &str, text: &str) -> Value {
    let content = format!(
        "The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-01-02T10:00:00Z sender={sender} priority=MESSAGE_PRIORITY_HIGH content={text}\n</SYSTEM_MESSAGE>"
    );
    step(index, "SYSTEM_MESSAGE", json!({ "content": content }))
}

fn planned(index: u32, more: Value) -> Value {
    let mut fields = json!({ "model": "gemini-x-tiered-high" });
    fields
        .as_object_mut()
        .unwrap()
        .extend(more.as_object().unwrap().clone());
    step(index, "PLANNER_RESPONSE", fields)
}

fn came_to(index: u32, more: Value) -> Value {
    step(index, "GENERIC", more)
}

#[tokio::test]
async fn an_agent_is_found_by_what_the_cli_says_of_it() {
    let mut it = chat().await;
    note(&it, CHAT, "scout", "ALIVE", 22);
    assert!(it.look().await.is_empty(), "it has no record yet");
    write_lines(
        &record(&it, "scout"),
        &[
            told(0, CHAT, "Find the parser.\nBe quick."),
            planned(
                1,
                json!({ "thinking": "Hm.", "tool_calls": [
                { "name": "read_file", "args": { "Path": "C:\\work\\a.rs" } },
                { "name": "edit_file", "args": { "Path": "C:\\work\\b.rs", "Target": "a", "Replacement": "b" } },
            ] }),
            ),
            came_to(
                2,
                json!({ "content": "Created At: x\nCompleted At: y\nfn parse()" }),
            ),
            came_to(
                3,
                json!({ "status": "ERROR", "content": "Created At: x\nfile does not exist" }),
            ),
        ],
    );
    let look = it.look().await;

    assert_eq!(look.len(), 1);
    let agent = it.known("scout");
    assert_eq!(agent.state, AgentState::Running);
    assert_eq!(agent.parent_session_id, "root");
    assert_eq!(agent.info()["toolCallId"], "call-9");
    assert_eq!(agent.info()["kind"], "researcher");
    let chat = it.chat_of("scout").await;
    assert_eq!(chat.title.as_deref(), Some("Parser Scout"));
    assert_eq!(chat.model_id.as_deref(), Some("gemini-x"));
    assert_eq!(chat.reasoning_effort.as_deref(), Some("high"));

    let updates = it.updates("scout").await;
    assert_eq!(
        kinds(&updates),
        [
            "user_message_chunk",
            "agent_thought_chunk",
            "tool_call",
            "tool_call",
            "tool_call_update",
            "tool_call_update",
        ]
    );
    assert_eq!(updates[0]["content"]["text"], "Find the parser.\nBe quick.");
    assert_eq!(updates[2]["title"], "File C:/work/a.rs");
    assert_eq!(updates[3]["content"][0]["newText"], "b");
    // Each call came to the step after it, in their order.
    for (call, result) in [(2, 4), (3, 5)] {
        assert_eq!(updates[call]["toolCallId"], updates[result]["toolCallId"]);
    }
    assert_eq!(updates[4]["content"][0]["content"]["text"], "fn parse()");
    assert_eq!(updates[4]["status"], "completed");
    assert_eq!(updates[5]["status"], "failed");

    append(
        &record(&it, "scout"),
        &[planned(4, json!({ "content": "In a.rs." }))],
    );
    it.look().await;
    assert_eq!(it.known("scout").state, AgentState::Completed);
    it.close().await;
}

#[tokio::test]
async fn word_of_its_own_command_is_not_a_message_to_the_agent() {
    let mut it = chat().await;
    note(&it, CHAT, "scout", "ALIVE", 22);
    write_lines(
        &record(&it, "scout"),
        &[
            told(0, CHAT, "Build it"),
            planned(
                1,
                json!({ "tool_calls": [{ "name": "run_command", "args": { "CommandLine": "make" } }] }),
            ),
            came_to(
                2,
                json!({ "status": "RUNNING", "content": "Created At: x\nTool is running" }),
            ),
            planned(3, json!({ "content": "I wait for the build." })),
        ],
    );
    it.look().await;
    assert_eq!(it.known("scout").state, AgentState::Completed);

    append(
        &record(&it, "scout"),
        &[told(4, "scout/task-1", "The command has finished")],
    );
    it.look().await;
    assert_eq!(it.known("scout").state, AgentState::Running);
    append(
        &record(&it, "scout"),
        &[
            planned(5, json!({ "content": "It is built." })),
            told(6, CHAT, "Thank you. Now the tests."),
        ],
    );
    it.look().await;
    assert_eq!(it.known("scout").state, AgentState::Running);
    let updates = it.updates("scout").await;
    let asked: Vec<&str> = updates
        .iter()
        .filter(|update| update["sessionUpdate"] == "user_message_chunk")
        .map(|update| update["content"]["text"].as_str().unwrap())
        .collect();
    assert_eq!(asked, ["Build it", "Thank you. Now the tests."]);
    it.close().await;
}

#[tokio::test]
async fn an_agent_told_to_stop_is_stopped_unless_it_had_answered() {
    let mut it = chat().await;
    for (id, last) in [
        ("cut-short", came_to(2, json!({ "content": "x" }))),
        ("answered", planned(2, json!({ "content": "Done." }))),
    ] {
        note(&it, CHAT, id, "KILLED", 22);
        let call = json!({ "tool_calls": [{ "name": "search_web", "args": { "query": "x" } }] });
        write_lines(
            &record(&it, id),
            &[told(0, CHAT, "Go"), planned(1, call), last],
        );
    }
    it.look().await;
    assert_eq!(it.known("cut-short").state, AgentState::Stopped);
    assert_eq!(it.known("answered").state, AgentState::Completed);
    it.close().await;
}

#[tokio::test]
async fn an_agent_hangs_under_the_agent_that_started_it() {
    let mut it = chat().await;
    note(&it, CHAT, "lead", "ALIVE", 22);
    note(&it, "lead", "helper", "ALIVE", 2);
    let call = json!({ "tool_calls": [{ "name": "invoke_subagent", "args": {} }] });
    write_lines(
        &record(&it, "lead"),
        &[
            told(0, CHAT, "Lead"),
            planned(1, call),
            came_to(2, json!({ "content": "Started" })),
        ],
    );
    write_lines(&record(&it, "helper"), &[told(3, "lead", "Help")]);
    it.look().await;
    let lead = it.known("lead").session_id.clone();
    assert_eq!(it.known("helper").parent_session_id, lead);
    // The call is in the transcript of the one that made it.
    let updates = it.updates("lead").await;
    assert_eq!(updates[1]["title"], "Run invoke_subagent");
    assert_eq!(
        it.known("helper").info()["toolCallId"],
        updates[1]["toolCallId"]
    );
    it.close().await;
}
