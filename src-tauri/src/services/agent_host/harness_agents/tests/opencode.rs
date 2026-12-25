//! The shapes are what OpenCode 1.18 writes.

use std::path::PathBuf;

use serde_json::{json, Value};

use super::{kinds, run_sql, Fixture};
use crate::services::agent_host::harness_agents::AgentState;

const CHAT: &str = "ses_chat";
/// When the tests play, in milliseconds.
const START: i64 = 1_767_348_000_000;

/// A chat of Z.ai whose session has begun.
async fn chat() -> Fixture {
    let it = Fixture::of("zai-acp", CHAT).await;
    sql(
        &it,
        &[
            "CREATE TABLE session (id TEXT, parent_id TEXT, title TEXT, agent TEXT, model TEXT, time_created INTEGER, time_updated INTEGER)",
            "CREATE TABLE event_sequence (aggregate_id TEXT, seq INTEGER)",
            "CREATE TABLE event (aggregate_id TEXT, seq INTEGER, type TEXT, data TEXT)",
            "CREATE TABLE part (session_id TEXT, data TEXT)",
            &format!("INSERT INTO session VALUES ('{CHAT}', NULL, 'The chat', 'build', NULL, {START}, {START})"),
        ],
    )
    .await;
    it
}

async fn sql(it: &Fixture, statements: &[&str]) {
    let path: PathBuf = it.home().join("data/opencode/opencode.db");
    run_sql(&path, statements).await;
}

/// Begin the session of an agent that `by` started.
async fn started(it: &Fixture, by: &str, agent: &str) {
    let model = json!({ "id": "glm-x", "providerID": "zai", "variant": "high" });
    let call = json!({ "type": "tool", "tool": "task", "callID": format!("call-{agent}"),
        "state": { "metadata": { "sessionId": agent } } });
    sql(
        it,
        &[
            &format!("INSERT INTO session VALUES ('{agent}', '{by}', 'Find it (@explore subagent)', 'explore', '{model}', {START}, {START})"),
            &format!("INSERT INTO part VALUES ('{by}', '{call}')"),
        ],
    )
    .await;
    let created = json!({ "info": { "time": { "created": START } } });
    happened(it, agent, &[("session.created.1", created)]).await;
}

/// Add `events` to those of a session.
async fn happened(it: &Fixture, session: &str, events: &[(&str, Value)]) {
    let now = chrono::Utc::now().timestamp_millis();
    let mut statements = Vec::new();
    for (kind, data) in events {
        let count = format!("(SELECT COUNT(*) FROM event WHERE aggregate_id = '{session}')");
        let data = data.to_string().replace('\'', "''");
        statements.push(format!(
            "INSERT INTO event VALUES ('{session}', {count}, '{kind}', '{data}')"
        ));
    }
    statements.extend([
        format!("DELETE FROM event_sequence WHERE aggregate_id = '{session}'"),
        format!("INSERT INTO event_sequence SELECT aggregate_id, MAX(seq) FROM event WHERE aggregate_id = '{session}'"),
        format!("UPDATE session SET time_updated = {now} WHERE id = '{session}'"),
    ]);
    let statements: Vec<&str> = statements.iter().map(String::as_str).collect();
    sql(it, &statements).await;
}

fn message(id: &str, role: &str, more: Value) -> (&'static str, Value) {
    let mut info = json!({ "id": id, "role": role, "time": { "created": START } });
    let fields = more.as_object().unwrap().clone();
    info.as_object_mut().unwrap().extend(fields);
    ("message.updated.1", json!({ "info": info }))
}

/// A state of part `id` of message `of`, at second `at`.
fn part(at: i64, of: &str, id: &str, more: Value) -> (&'static str, Value) {
    let mut part = json!({ "id": id, "messageID": of });
    let fields = more.as_object().unwrap().clone();
    part.as_object_mut().unwrap().extend(fields);
    (
        "message.part.updated.1",
        json!({ "part": part, "time": START + at * 1000 }),
    )
}

fn text(at: i64, of: &str, id: &str, text: &str, whole: bool) -> (&'static str, Value) {
    let end = whole.then_some(START + at * 1000);
    let time = json!({ "start": START, "end": end });
    part(
        at,
        of,
        id,
        json!({ "type": "text", "text": text, "time": time }),
    )
}

fn tool(at: i64, id: &str, name: &str, state: Value) -> (&'static str, Value) {
    let fields = json!({ "type": "tool", "callID": id, "tool": name, "state": state });
    part(at, "msg_2", id, fields)
}

/// The end of the agent's message `id`.
fn ends(id: &str, how: Value) -> (&'static str, Value) {
    let mut more = json!({
        "providerID": "zai", "modelID": "glm-y", "variant": "max",
        "time": { "created": START, "completed": START + 60_000 },
    });
    let fields = how.as_object().unwrap().clone();
    more.as_object_mut().unwrap().extend(fields);
    message(id, "assistant", more)
}

#[tokio::test]
async fn an_agent_is_a_session_under_the_one_that_started_it() {
    let mut it = chat().await;
    started(&it, CHAT, "ses_agent").await;
    assert!(it.look().await.is_empty(), "it was given nothing yet");

    let edit = json!({ "filePath": "C:/work/a.rs", "oldString": "a", "newString": "b" });
    let bash = json!({ "command": "cargo test" });
    happened(
        &it,
        "ses_agent",
        &[
            message("msg_1", "user", json!({})),
            part(
                1,
                "msg_1",
                "prt_1",
                json!({ "type": "text", "text": "Where's the parser?" }),
            ),
            part(
                1,
                "msg_1",
                "prt_2",
                json!({ "type": "text", "text": "For the model", "synthetic": true }),
            ),
            message(
                "msg_2",
                "assistant",
                json!({ "providerID": "zai", "modelID": "glm-y" }),
            ),
            message("msg_1", "user", json!({ "summary": { "diffs": [] } })),
            text(2, "msg_2", "prt_3", "", false),
            text(3, "msg_2", "prt_3", "I'll look.", true),
            tool(4, "c1", "edit", json!({ "status": "pending", "input": {} })),
            tool(
                5,
                "c1",
                "edit",
                json!({ "status": "running", "input": edit }),
            ),
            tool(
                6,
                "c1",
                "edit",
                json!({ "status": "completed", "input": edit, "output": "Done", "title": "a.rs" }),
            ),
            tool(7, "c2", "bash", json!({ "status": "pending", "input": {} })),
            tool(
                8,
                "c2",
                "bash",
                json!({ "status": "running", "input": bash }),
            ),
            tool(
                9,
                "c2",
                "bash",
                json!({ "status": "running", "input": bash, "metadata": { "output": "…" } }),
            ),
        ],
    )
    .await;
    let look = it.look().await;

    assert_eq!(look.len(), 1);
    let agent = it.known("ses_agent");
    assert_eq!(agent.state, AgentState::Running);
    assert_eq!(agent.parent_session_id, "root");
    assert_eq!(agent.info()["toolCallId"], "call-ses_agent");
    assert_eq!(agent.info()["kind"], "explore");
    assert_eq!(agent.started_at, "2026-01-02T10:00:00.000Z");
    let chat = it.chat_of("ses_agent").await;
    assert_eq!(chat.title.as_deref(), Some("Find it"));
    assert_eq!(chat.model_id.as_deref(), Some("zai/glm-y"));
    assert_eq!(chat.reasoning_effort.as_deref(), Some("high"));

    // The next look may come between two states of one call.
    let failed = json!({ "status": "error", "input": bash, "error": "1 failed" });
    happened(
        &it,
        "ses_agent",
        &[
            tool(
                10,
                "c2",
                "bash",
                json!({ "status": "running", "input": bash }),
            ),
            tool(11, "c2", "bash", failed),
            ends("msg_2", json!({ "finish": "tool-calls" })),
            text(12, "msg_3", "prt_9", "In a.rs.", true),
            ends("msg_3", json!({ "finish": "stop" })),
        ],
    )
    .await;
    it.look().await;
    assert_eq!(it.known("ses_agent").state, AgentState::Completed);
    assert_eq!(
        it.known("ses_agent").info()["endedAt"],
        "2026-01-02T10:01:00.000Z"
    );
    let updates = it.updates("ses_agent").await;
    let told: Vec<(&str, &Value)> = kinds(&updates)
        .into_iter()
        .zip(updates.iter().map(|update| &update["status"]))
        .collect();
    let status = |status: &str| json!(status);
    assert_eq!(
        told,
        [
            ("user_message_chunk", &Value::Null),
            ("agent_message_chunk", &Value::Null),
            ("tool_call", &status("pending")),
            ("tool_call_update", &status("in_progress")),
            ("tool_call_update", &status("completed")),
            ("tool_call", &status("pending")),
            ("tool_call_update", &status("in_progress")),
            ("tool_call_update", &status("failed")),
            ("agent_message_chunk", &Value::Null),
        ]
    );
    assert_eq!(updates[0]["content"]["text"], "Where's the parser?");
    assert_eq!(updates[3]["locations"], json!([{ "path": "C:/work/a.rs" }]));
    assert_eq!(updates[4]["title"], "a.rs");
    assert_eq!(updates[4]["content"][1]["newText"], "b");
    assert_eq!(updates[6]["title"], "cargo test");
    assert_eq!(updates[7]["content"][0]["content"]["text"], "1 failed");
    let turns: Vec<&Value> = updates
        .iter()
        .map(|update| &update["_meta"]["distill"]["messageId"])
        .collect();
    assert!(turns.iter().all(|turn| **turn == "msg_1"), "{turns:?}");
    assert!(it.look().await.is_empty(), "nothing happened since");
    it.close().await;
}

#[tokio::test]
async fn each_end_of_an_agent_is_told_apart() {
    let mut it = chat().await;
    for (agent, error, state) in [
        (
            "ses_stopped",
            json!({ "name": "MessageAbortedError", "data": { "message": "Aborted" } }),
            AgentState::Stopped,
        ),
        (
            "ses_refused",
            json!({ "name": "APIError", "data": { "message": "Quota is used up" } }),
            AgentState::Failed,
        ),
    ] {
        started(&it, CHAT, agent).await;
        let begun = message("msg_1", "user", json!({}));
        let ended = ends("msg_2", json!({ "error": error }));
        happened(&it, agent, &[begun, ended]).await;
        it.look().await;
        assert_eq!(it.known(agent).state, state, "{agent}");
    }
    assert_eq!(
        it.known("ses_refused").info()["failure"],
        "Quota is used up"
    );
    it.close().await;
}

#[tokio::test]
async fn an_agent_hangs_under_the_agent_that_started_it() {
    let mut it = chat().await;
    started(&it, CHAT, "ses_lead").await;
    started(&it, "ses_lead", "ses_helper").await;
    for agent in ["ses_lead", "ses_helper"] {
        happened(&it, agent, &[message("msg_1", "user", json!({}))]).await;
    }
    it.look().await;
    let lead = it.known("ses_lead").session_id.clone();
    assert_eq!(it.known("ses_helper").parent_session_id, lead);
    assert_eq!(
        it.known("ses_helper").info()["toolCallId"],
        "call-ses_helper"
    );
    it.close().await;
}

#[tokio::test]
async fn a_long_history_is_read_whole() {
    let mut it = chat().await;
    started(&it, CHAT, "ses_agent").await;
    let mut events = vec![message("msg_1", "user", json!({}))];
    events.extend((0..120).map(|at| text(at, "msg_2", &format!("prt_{at}"), "Word", true)));
    happened(&it, "ses_agent", &events).await;
    it.look().await;
    assert_eq!(it.updates("ses_agent").await.len(), 120);
    it.close().await;
}
