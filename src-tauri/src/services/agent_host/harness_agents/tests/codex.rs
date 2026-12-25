//! The shapes are what Codex 0.166 to 0.179 writes.

use std::path::PathBuf;
use std::time::{Duration, SystemTime};

use serde_json::{json, Value};

use super::{append, kinds, stamp, write_lines, Fixture};
use crate::services::agent_host::harness_agents::AgentState;

// A UUIDv7 says when it was made: each of these at 10:00 on January 2, 2026.
const CHAT: &str = "019b7e26-5500-7000-8000-000000000001";
const SCOUT: &str = "019b7e26-5500-7000-8000-000000000002";
const HELPER: &str = "019b7e26-5500-7000-8000-000000000003";

/// A chat of Codex whose thread has begun.
async fn chat() -> Fixture {
    let it = Fixture::of("codex-acp", CHAT).await;
    write_lines(&record(&it, CHAT), &[first_line(0, json!("vscode"), 0)]);
    it
}

fn record(it: &Fixture, thread: &str) -> PathBuf {
    it.home()
        .join("sessions/2026/01/02")
        .join(format!("rollout-2026-01-02T10-00-00-{thread}.jsonl"))
}

fn line(at: u32, kind: &str, payload: Value) -> Value {
    json!({ "timestamp": stamp(at), "ordinal": at, "type": kind, "payload": payload })
}

fn first_line(at: u32, source: Value, own_from: u64) -> Value {
    line(
        at,
        "session_meta",
        json!({ "source": source, "subagent_history_start_ordinal": own_from }),
    )
}

/// The first line of an agent `parent` started; its own part begins at line
/// `own_from`.
fn began(at: u32, parent: &str, own_from: u64) -> Value {
    let spawn = json!({ "parent_thread_id": parent, "agent_role": "explorer" });
    first_line(
        at,
        json!({ "subagent": { "thread_spawn": spawn } }),
        own_from,
    )
}

/// The note that the agent `thread` was started.
fn started(at: u32, thread: &str, name: &str) -> Value {
    item(
        at,
        "turn-of-the-parent",
        json!({
            "type": "SubAgentActivity", "id": format!("call-{name}"), "kind": "started",
            "agent_thread_id": thread, "agent_path": format!("/root/{name}"),
            "model": "model-x", "reasoning_effort": "high",
        }),
    )
}

fn event(at: u32, turn: &str, kind: &str, more: Value) -> Value {
    let mut payload = json!({ "type": kind, "turn_id": turn });
    payload
        .as_object_mut()
        .unwrap()
        .extend(more.as_object().unwrap().clone());
    line(at, "event_msg", payload)
}

fn item(at: u32, turn: &str, item: Value) -> Value {
    event(at, turn, "item_completed", json!({ "item": item }))
}

fn said(at: u32, turn: &str, text: &str) -> Value {
    item(
        at,
        turn,
        json!({ "type": "AgentMessage", "id": format!("msg-{at}"), "content": [{ "type": "Text", "text": text }] }),
    )
}

fn begins(at: u32, turn: &str) -> Value {
    event(at, turn, "task_started", json!({}))
}

fn completes(at: u32, turn: &str) -> Value {
    event(at, turn, "task_complete", json!({}))
}

#[tokio::test]
async fn an_agent_is_found_by_the_note_of_the_thread_that_started_it() {
    let mut it = chat().await;
    append(&record(&it, CHAT), &[started(5, SCOUT, "parser_scout")]);
    assert!(it.look().await.is_empty(), "it has no record yet");

    write_lines(
        &record(&it, SCOUT),
        &[
            began(6, CHAT, 0),
            begins(7, "t1"),
            line(
                8,
                "turn_context",
                json!({ "turn_id": "t1", "model": "model-y", "effort": "low" }),
            ),
            line(
                9,
                "response_item",
                json!({ "type": "agent_message", "content": [{ "type": "encrypted_content" }] }),
            ),
        ],
    );
    let look = it.look().await;

    // It is there before it has said or done anything.
    assert_eq!(look.len(), 1);
    assert!(look[0].news);
    assert_eq!(look[0].events().count(), 0);
    let agent = it.known(SCOUT);
    assert_eq!(agent.state, AgentState::Running);
    assert_eq!(agent.parent_session_id, "root");
    assert_eq!(agent.info()["toolCallId"], "call-parser_scout");
    assert_eq!(agent.info()["kind"], "explorer");
    let chat = it.chat_of(SCOUT).await;
    assert_eq!(chat.title.as_deref(), Some("parser_scout"));
    assert_eq!(chat.model_id.as_deref(), Some("model-y"));
    assert_eq!(chat.reasoning_effort.as_deref(), Some("low"));
    assert_eq!(chat.created_at, stamp(6));

    append(
        &record(&it, SCOUT),
        &[
            item(
                10,
                "t1",
                json!({ "type": "Reasoning", "id": "rs", "summary_text": [] }),
            ),
            said(11, "t1", "It is in src/parser.rs."),
            completes(12, "t1"),
        ],
    );
    let look = it.look().await;
    assert!(look[0].news);
    assert_eq!(it.known(SCOUT).state, AgentState::Completed);
    assert_eq!(it.known(SCOUT).info()["endedAt"], stamp(12));
    let updates = it.updates(SCOUT).await;
    assert_eq!(kinds(&updates), ["agent_message_chunk"]);
    assert_eq!(updates[0]["_meta"]["distill"]["messageId"], "t1");
    let chat = it.chat_of(SCOUT).await;
    assert_eq!(
        chat.last_snippet.as_deref(),
        Some("It is in src/parser.rs.")
    );
    it.close().await;
}

#[tokio::test]
async fn the_conversation_an_agent_began_with_is_not_its_own() {
    let mut it = chat().await;
    append(
        &record(&it, CHAT),
        &[
            begins(1, "old"),
            started(2, SCOUT, "scout"),
            said(3, "old", "The chat's own words"),
            started(4, HELPER, "helper"),
        ],
    );
    // The helper began with a copy of the chat, the note of the scout in it.
    write_lines(&record(&it, SCOUT), &[began(5, CHAT, 0), begins(6, "s1")]);
    write_lines(
        &record(&it, HELPER),
        &[
            began(0, CHAT, 40),
            begins(1, "old"),
            started(2, SCOUT, "scout"),
        ],
    );
    it.look().await;
    assert!(it.follow.known.contains_key(SCOUT));
    assert!(
        !it.follow.known.contains_key(HELPER),
        "it is still being given its copy"
    );

    append(
        &record(&it, HELPER),
        &[
            said(3, "old", "The chat's own words"),
            begins(41, "h1"),
            said(42, "h1", "Its own"),
        ],
    );
    it.look().await;
    let updates = it.updates(HELPER).await;
    assert_eq!(updates.len(), 1);
    assert_eq!(updates[0]["content"]["text"], "Its own");
    assert_eq!(it.known(HELPER).started_at, stamp(41));
    assert_eq!(it.known(SCOUT).parent_session_id, "root");
    it.close().await;
}

#[tokio::test]
async fn an_agent_hangs_under_the_agent_that_started_it() {
    let mut it = chat().await;
    append(&record(&it, CHAT), &[started(1, SCOUT, "scout")]);
    write_lines(
        &record(&it, SCOUT),
        &[
            began(2, CHAT, 0),
            begins(3, "s1"),
            started(4, HELPER, "helper"),
        ],
    );
    write_lines(&record(&it, HELPER), &[began(5, SCOUT, 0), begins(6, "h1")]);
    it.look().await;
    let scout = it.known(SCOUT).session_id.clone();
    assert_eq!(it.known(HELPER).parent_session_id, scout);
    assert_eq!(it.known(HELPER).root_session_id, "root");
    // The call is in the transcript of the one that made it.
    let updates = it.updates(SCOUT).await;
    assert_eq!(updates[0]["toolCallId"], "call-helper");
    assert_eq!(updates[0]["title"], "Start subagent helper");
    assert_eq!(it.known(HELPER).info()["toolCallId"], "call-helper");
    it.close().await;
}

#[tokio::test]
async fn each_turn_of_an_agent_says_how_it_ended() {
    let mut it = chat().await;
    append(&record(&it, CHAT), &[started(1, SCOUT, "scout")]);
    let mut turns = 0;
    let mut turn = |end: Value| {
        turns += 1;
        let (at, id) = (turns * 10, format!("t{turns}"));
        let mut lines = vec![begins(at, &id), said(at + 1, &id, "Working")];
        if let Some(kind) = end["type"].as_str() {
            lines.push(event(at + 2, &id, kind, end.clone()));
        }
        lines
    };
    write_lines(&record(&it, SCOUT), &[began(2, CHAT, 0)]);
    for (end, state) in [
        (json!({ "type": "task_complete" }), AgentState::Completed),
        // Told something more, it goes on.
        (json!({}), AgentState::Running),
        (
            json!({ "type": "turn_aborted", "reason": "interrupted" }),
            AgentState::Stopped,
        ),
        (
            json!({ "type": "task_complete", "error": { "message": "Usage limit reached" } }),
            AgentState::Failed,
        ),
    ] {
        append(&record(&it, SCOUT), &turn(end.clone()));
        it.look().await;
        assert_eq!(it.known(SCOUT).state, state, "{end}");
    }
    assert_eq!(it.known(SCOUT).info()["failure"], "Usage limit reached");
    let updates = it.updates(SCOUT).await;
    assert_eq!(
        updates.last().unwrap()["_meta"]["turnFailed"]["reason"],
        "Usage limit reached"
    );
    it.close().await;
}

#[tokio::test]
async fn an_agent_is_at_work_while_its_record_grows_whatever_its_file_says() {
    let mut it = chat().await;
    append(&record(&it, CHAT), &[started(1, SCOUT, "scout")]);
    let path = record(&it, SCOUT);
    write_lines(&path, &[began(2, CHAT, 0), begins(3, "t1")]);
    let hour_ago = SystemTime::now() - Duration::from_secs(60 * 60);
    let hold_time = || {
        let file = std::fs::File::options().write(true).open(&path).unwrap();
        file.set_modified(hour_ago).unwrap();
    };
    hold_time();
    it.look().await;
    assert_eq!(it.known(SCOUT).state, AgentState::Interrupted);

    append(&path, &[said(4, "t1", "Still here")]);
    hold_time();
    it.look().await;
    assert_eq!(it.known(SCOUT).state, AgentState::Running);
    it.look().await;
    assert_eq!(it.known(SCOUT).state, AgentState::Running);

    it.working_since = None;
    it.look().await;
    assert_eq!(it.known(SCOUT).state, AgentState::Interrupted);
    it.close().await;
}

#[tokio::test]
async fn what_an_agent_does_is_shown_as_the_bridge_shows_it() {
    let mut it = chat().await;
    append(&record(&it, CHAT), &[started(1, SCOUT, "scout")]);
    let shell = |script: &str, parsed: Value, status: &str, exit: i32| {
        json!({
            "type": "CommandExecution", "id": "c", "command": ["shell", "-Command", script],
            "cwd": "file:///C:/work", "parsed_cmd": [parsed], "status": status,
            "aggregated_output": "some output", "exit_code": exit,
        })
    };
    let patch = "@@ -1,2 +1,2 @@\n one\n-two\n+2\n@@ -9 +9 @@\n-nine\n+9\n";
    let items = [
        shell("cargo test", json!({ "type": "unknown" }), "failed", 101),
        shell(
            "cat a.rs",
            json!({ "type": "read", "path": "src/a.rs" }),
            "completed",
            0,
        ),
        json!({ "type": "FileChange", "id": "f", "status": "completed", "changes": {
            "C:\\work\\a.rs": { "type": "update", "unified_diff": patch },
            "C:\\work\\b.rs": { "type": "add", "content": "new" },
        } }),
        json!({ "type": "McpToolCall", "id": "m", "server": "maps", "tool": "find", "status": "completed",
            "arguments": { "q": "x" }, "result": { "content": [{ "type": "text", "text": "found" }] } }),
        json!({ "type": "Extension", "id": "w", "kind": "web.search", "query": "rust",
            "action": { "type": "search" }, "results": [{ "title": "Rust" }] }),
        json!({ "type": "SubAgentActivity", "id": "s", "kind": "interacted", "agent_path": "/root" }),
    ];
    let mut lines = vec![began(2, CHAT, 0), begins(3, "t1")];
    lines.extend((4..).zip(items).map(|(at, it)| item(at, "t1", it)));
    write_lines(&record(&it, SCOUT), &lines);
    it.look().await;

    let updates = it.updates(SCOUT).await;
    let calls: Vec<_> = updates.chunks(2).collect();
    assert!(calls.iter().all(|call| {
        kinds(call) == ["tool_call", "tool_call_update"]
            && call[0]["toolCallId"] == call[1]["toolCallId"]
    }));
    let told: Vec<(&str, &str, &str)> = calls
        .iter()
        .map(|call| {
            let text = |value: &'static str, of: usize| call[of][value].as_str().unwrap();
            (text("kind", 0), text("title", 0), text("status", 1))
        })
        .collect();
    let read = PathBuf::from("C:/work").join("src").join("a.rs");
    let read: PathBuf = read.components().collect();
    assert_eq!(
        told,
        [
            ("execute", "cargo test", "failed"),
            (
                "read",
                format!("Read file '{}'", read.display()).as_str(),
                "completed"
            ),
            ("edit", "Editing files", "completed"),
            ("execute", "maps: find", "completed"),
            ("search", "Web search: rust", "completed"),
            ("other", "Message to the main agent", "completed"),
        ]
    );
    assert_eq!(calls[0][0]["rawInput"]["command"], "cargo test");
    assert_eq!(
        calls[0][1]["_meta"]["terminal_output_delta"],
        json!({ "data": "some output", "terminal_id": "c" })
    );
    assert_eq!(calls[0][1]["_meta"]["terminal_exit"]["exit_code"], 101);
    let diffs: Vec<(&Value, &Value)> = calls[2][0]["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|diff| (&diff["oldText"], &diff["newText"]))
        .collect();
    assert_eq!(
        diffs,
        [
            (&json!("one\ntwo\n"), &json!("one\n2\n")),
            (&json!("nine\n"), &json!("9\n")),
            (&Value::Null, &json!("new")),
        ]
    );
    assert_eq!(calls[3][1]["content"][0]["content"]["text"], "found");
    it.close().await;
}
