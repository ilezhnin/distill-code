//! The records in these tests are invented. The ones below have the shapes
//! Claude Code 2.1.3xx writes; each other harness has a file of its own.

mod antigravity;
mod codex;
mod grok;
mod kimi;
mod opencode;

use std::io::Write;
use std::path::{Path, PathBuf};

use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{Connection, SqliteConnection};

use super::*;
use crate::services::agent_host::store::SessionStore;
use crate::test_support::TempRoot;

const SESSION: &str = "11111111-2222-4333-8444-555555555555";
const RUN: &str = "wf_0000aaaa-bbb";

/// A CLI's home with one chat's session in it, and the host's store.
struct Fixture {
    root: TempRoot,
    store: SessionStore,
    chat: SessionRecord,
    /// The session its agents are looked for in.
    session: AgentSession,
    follow: Follow,
    /// When the process that runs the agents took the chat.
    working_since: Option<SystemTime>,
}

impl Fixture {
    async fn new() -> Self {
        let it = Self::of("claude-acp", SESSION).await;
        write_lines(&it.dir().parent().unwrap().with_extension("jsonl"), &[]);
        it
    }

    /// A chat of `harness` in its `session`.
    async fn of(harness: &str, session: &str) -> Self {
        let root = TempRoot::new();
        let store = SessionStore::open(&root.path().join("host.db"))
            .await
            .unwrap();
        root.register(&store.pool);
        let chat = chat("root", harness, session);
        store.insert_session(&chat).await.unwrap();
        let session = AgentSession {
            id: session.to_string(),
            harness: harness.to_string(),
            account_id: chat.account_id.clone(),
            home: Some(root.path().join("home")),
        };
        Self {
            root,
            store,
            chat,
            session,
            follow: Follow::default(),
            working_since: Some(SystemTime::now() - Duration::from_secs(60)),
        }
    }

    fn home(&self) -> &Path {
        self.session.home.as_deref().unwrap()
    }

    fn dir(&self) -> PathBuf {
        self.home()
            .join("projects/C--work")
            .join(SESSION)
            .join("subagents")
    }

    fn run_dir(&self) -> PathBuf {
        self.dir().join("workflows").join(RUN)
    }

    fn agent(&self, id: &str, meta: Value, lines: &[Value]) {
        write_agent(&self.dir(), id, &meta, lines);
    }

    fn run_agent(&self, id: &str, lines: &[Value]) {
        let meta = json!({ "agentType": "workflow-subagent", "description": "one of many", "workflowPhase": "Build", "inWorkflowRun": true });
        write_agent(&self.run_dir(), id, &meta, lines);
    }

    /// One look, stored. Returns the advances and the event ids of each.
    async fn look_at(&mut self, now: SystemTime) -> Vec<(Advance, Option<Vec<i64>>)> {
        let known = self.store.harness_agents_of(&self.chat.id).await.unwrap();
        let follow = std::mem::take(&mut self.follow);
        let (chat, session) = (self.chat.clone(), self.session.clone());
        let working_since = self.working_since;
        // Off the runtime's own threads, where the host does it too.
        let (follow, parts) = tokio::task::spawn_blocking(move || {
            let mut look = follow.look(chat, Some(session), known, working_since, now);
            let parts: Vec<_> = std::iter::from_fn(|| look.next_part()).collect();
            (look.end(), parts)
        })
        .await
        .unwrap();
        self.follow = follow;
        let mut advances = Vec::new();
        for part in parts {
            let ids = self.store.store_harness_advances(&part).await.unwrap();
            advances.extend(part.into_iter().zip(ids));
        }
        advances
    }

    async fn look(&mut self) -> Vec<Advance> {
        self.look_at(SystemTime::now())
            .await
            .into_iter()
            .map(|(advance, _)| advance)
            .collect()
    }

    fn known(&self, id: &str) -> &HarnessAgent {
        &self.follow.known[id]
    }

    /// The chat of an agent, as the store has it.
    async fn chat_of(&self, id: &str) -> SessionRecord {
        let session_id = &self.known(id).session_id;
        self.store.get_session(session_id).await.unwrap().unwrap()
    }

    /// The updates stored for an agent's chat.
    async fn updates(&self, id: &str) -> Vec<Value> {
        let rows: Vec<String> = sqlx::query_scalar(
            "SELECT payload_json FROM session_events WHERE session_id = ? ORDER BY id",
        )
        .bind(&self.known(id).session_id)
        .fetch_all(&self.store.pool)
        .await
        .unwrap();
        rows.iter()
            .map(|row| serde_json::from_str::<Value>(row).unwrap()["update"].clone())
            .collect()
    }

    async fn close(self) {
        let Self { root, store, .. } = self;
        drop(store);
        root.close().await;
    }
}

fn chat(id: &str, harness: &str, session: &str) -> SessionRecord {
    SessionRecord {
        id: id.to_string(),
        harness: harness.to_string(),
        account_id: Some("account".to_string()),
        bridge_session_id: Some(session.to_string()),
        cwd: "C:\\work".to_string(),
        title: Some("The chat".to_string()),
        user_set_name: false,
        project_id: Some("project".to_string()),
        persona_id: Some("persona".to_string()),
        model_id: Some("model".to_string()),
        reasoning_effort: None,
        fast_mode: None,
        legacy_model_id: None,
        hidden: false,
        created_at: "2026-01-01T00:00:00.000Z".to_string(),
        updated_at: "2026-01-01T00:00:00.000Z".to_string(),
        last_message_at: None,
        archived_at: None,
        message_count: 1,
        last_snippet: None,
        snapshot: None,
    }
}

fn write_agent(dir: &Path, id: &str, meta: &Value, lines: &[Value]) {
    write_lines(&dir.join(format!("agent-{id}.jsonl")), lines);
    std::fs::write(dir.join(format!("agent-{id}.meta.json")), meta.to_string()).unwrap();
}

/// Add to the record at `path`, which may be a new one.
fn write_lines(path: &Path, lines: &[Value]) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    append(path, lines);
}

fn append(path: &Path, lines: &[Value]) {
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .unwrap();
    for line in lines {
        writeln!(file, "{line}").unwrap();
    }
}

/// Run `statements` in the database at `path`, which may be a new one.
async fn run_sql(path: &Path, statements: &[&str]) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true);
    let mut connection = SqliteConnection::connect_with(&options).await.unwrap();
    for statement in statements {
        sqlx::query(statement)
            .execute(&mut connection)
            .await
            .unwrap();
    }
    connection.close().await.unwrap();
}

/// A record line at second `at` of the hour the tests play in.
fn line(at: u32, uuid: &str, mut record: Value) -> Value {
    record["uuid"] = json!(uuid);
    record["timestamp"] = json!(stamp(at));
    record
}

fn stamp(at: u32) -> String {
    format!("2026-01-02T10:{:02}:{:02}.000Z", at / 60, at % 60)
}

fn asked(at: u32, uuid: &str, text: &str) -> Value {
    line(
        at,
        uuid,
        json!({ "type": "user", "message": { "role": "user", "content": text } }),
    )
}

fn replied(at: u32, block: Value, stop_reason: Option<&str>) -> Value {
    line(
        at,
        &format!("reply-{at}"),
        json!({ "type": "assistant", "message": {
            "id": format!("msg-{at}"), "role": "assistant", "model": "model-x",
            "content": [block], "stop_reason": stop_reason,
        } }),
    )
}

fn answered(at: u32, text: &str) -> Value {
    replied(
        at,
        json!({ "type": "text", "text": text }),
        Some("end_turn"),
    )
}

fn called(at: u32, id: &str, name: &str, input: Value) -> Value {
    replied(
        at,
        json!({ "type": "tool_use", "id": id, "name": name, "input": input }),
        Some("tool_use"),
    )
}

fn returned(at: u32, id: &str, content: Value) -> Value {
    line(
        at,
        &format!("result-{at}"),
        json!({ "type": "user", "message": { "role": "user", "content": [
            { "type": "tool_result", "tool_use_id": id, "content": content },
        ] } }),
    )
}

fn kinds(updates: &[Value]) -> Vec<&str> {
    updates
        .iter()
        .map(|update| update["sessionUpdate"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn an_agent_becomes_a_chat_under_the_one_that_started_it() {
    let mut it = Fixture::new().await;
    it.agent(
        "aaa",
        json!({ "agentType": "Explore", "description": "Find  the\nparser", "toolUseId": "toolu_1" }),
        &[
            json!({ "type": "api-request", "timestamp": stamp(0) }),
            asked(1, "p1", "Where is the parser?"),
            called(2, "call-1", "Grep", json!({ "pattern": "parse", "path": "src" })),
        ],
    );

    let look = it.look().await;

    assert_eq!(look.len(), 1);
    assert!(look[0].news);
    let agent = it.known("aaa").clone();
    assert_eq!(agent.state, AgentState::Running);
    assert_eq!(agent.parent_session_id, "root");
    assert_eq!(agent.info()["toolCallId"], "toolu_1");
    assert_eq!(agent.info()["kind"], "Explore");
    assert_eq!(agent.active_run_id().as_deref(), Some("agent-run:p1"));
    let chat = it.chat_of("aaa").await;
    assert_eq!(chat.title.as_deref(), Some("Find the parser"));
    assert_eq!(chat.harness, "claude-acp");
    assert_eq!(chat.account_id.as_deref(), Some("account"));
    assert_eq!(chat.project_id.as_deref(), Some("project"));
    assert_eq!(chat.persona_id, None);
    assert_eq!(chat.bridge_session_id, None);
    assert_eq!(chat.model_id.as_deref(), Some("model-x"));
    assert_eq!(chat.created_at, stamp(0));
    assert_eq!(chat.last_message_at.as_deref(), Some(stamp(2).as_str()));

    // Its next look adds only what the agent did since.
    let record = it.dir().join("agent-aaa.jsonl");
    append(
        &record,
        &[
            returned(5, "call-1", json!("src/parser.rs:1:fn parse()")),
            answered(9, "In src/parser.rs."),
        ],
    );
    let look = it.look().await;
    assert_eq!(look.len(), 1);
    assert_eq!(look[0].events().count(), 2);
    assert!(!look[0].news, "it answered, but the CLI has not closed it");
    assert_eq!(it.known("aaa").state, AgentState::Running);

    it.agent(
        "aaa",
        json!({ "agentType": "Explore", "description": "Find the parser", "toolUseId": "toolu_1", "finished": true }),
        &[],
    );
    let look = it.look().await;
    assert!(look[0].news);
    assert_eq!(look[0].events().count(), 0);
    assert_eq!(it.known("aaa").state, AgentState::Completed);
    assert_eq!(it.known("aaa").active_run_id(), None);
    let chat = it.chat_of("aaa").await;
    assert_eq!(chat.message_count, 2);
    assert_eq!(chat.last_snippet.as_deref(), Some("In src/parser.rs."));

    assert!(it.look().await.is_empty(), "nothing happened since");
    assert_eq!(
        kinds(&it.updates("aaa").await),
        [
            "user_message_chunk",
            "tool_call",
            "tool_call_update",
            "agent_message_chunk"
        ]
    );
    it.close().await;
}

#[tokio::test]
async fn updates_carry_the_stamps_of_an_ordinary_turn() {
    let mut it = Fixture::new().await;
    it.agent(
        "aaa",
        json!({ "finished": true }),
        &[
            asked(1, "p1", "Fix it"),
            replied(2, json!({ "type": "thinking", "thinking": "" }), None),
            replied(3, json!({ "type": "thinking", "thinking": "Hm." }), None),
            called(4, "c1", "Edit", json!({ "file_path": "C:/work/a.rs", "old_string": "a", "new_string": "b" })),
            returned(5, "c1", json!("ok")),
            called(6, "c2", "Bash", json!({ "command": "cargo test", "description": "Run the tests" })),
            line(7, "r2", json!({ "type": "user", "message": { "content": [
                { "type": "tool_result", "tool_use_id": "c2", "content": [{ "type": "text", "text": "1 failed" }], "is_error": true },
            ] } })),
            answered(8, "Fixed."),
        ],
    );
    it.look().await;

    let updates = it.updates("aaa").await;
    assert_eq!(
        kinds(&updates),
        [
            "user_message_chunk",
            "agent_thought_chunk",
            "tool_call",
            "tool_call_update",
            "tool_call",
            "tool_call_update",
            "agent_message_chunk",
        ]
    );
    assert_eq!(
        updates[0]["_meta"]["distill"],
        json!({ "messageId": "p1", "runId": "agent-run:p1", "created": stamp(1) })
    );
    assert_eq!(
        updates[6]["_meta"]["distill"],
        json!({ "messageId": "p1", "runId": "agent-run:p1", "created": stamp(8), "assistantMessageId": "agent-reply:p1" })
    );
    assert_eq!(updates[1]["messageId"], "msg-3");
    let edit = &updates[2];
    assert_eq!(edit["title"], "Edit C:/work/a.rs");
    assert_eq!(edit["kind"], "edit");
    assert_eq!(edit["rawInput"], json!({ "file_path": "C:/work/a.rs" }));
    assert_eq!(
        edit["content"],
        json!([{ "type": "diff", "path": "C:/work/a.rs", "oldText": "a", "newText": "b" }])
    );
    assert_eq!(edit["locations"], json!([{ "path": "C:/work/a.rs" }]));
    assert_eq!(edit["_meta"]["claudeCode"]["toolName"], "Edit");
    assert_eq!(updates[3]["status"], "completed");
    assert_eq!(updates[4]["title"], "cargo test");
    assert_eq!(updates[4]["rawInput"]["description"], "Run the tests");
    assert_eq!(updates[5]["status"], "failed");
    assert_eq!(updates[5]["content"][0]["content"]["text"], "1 failed");
    it.close().await;
}

#[tokio::test]
async fn an_image_the_agent_read_is_kept_as_the_file_it_is_in() {
    let mut it = Fixture::new().await;
    let picture = json!([{ "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "QUJD" } }]);
    let file = if cfg!(windows) {
        "C:/work/a.PNG"
    } else {
        "/work/a.PNG"
    };
    it.agent(
        "aaa",
        json!({}),
        &[
            asked(1, "p1", "Look"),
            called(2, "c1", "Read", json!({ "file_path": file })),
        ],
    );
    it.look().await;
    // The result may come a look after the call.
    append(
        &it.dir().join("agent-aaa.jsonl"),
        &[
            returned(3, "c1", picture.clone()),
            called(4, "c2", "mcp__browser__screenshot", json!({})),
            returned(5, "c2", picture),
        ],
    );
    it.look().await;

    let updates = it.updates("aaa").await;
    assert_eq!(
        updates[2]["content"],
        json!([{ "type": "content", "content": { "type": "image", "mimeType": "image/png", "uri": file } }])
    );
    assert_eq!(
        updates[4]["content"][0]["content"],
        json!({ "type": "image", "mimeType": "image/png", "data": "QUJD" }),
        "nothing else holds this one"
    );
    it.close().await;
}

#[tokio::test]
async fn a_fork_shows_its_own_work_and_not_what_it_was_forked_from() {
    let mut it = Fixture::new().await;
    let directive = "<fork-boilerplate>\nYou are a fork.\n</fork-boilerplate>\n\nYour directive: Count the files.";
    it.agent(
        "aaa",
        json!({ "agentType": "fork", "description": "Count", "isFork": true, "finished": true }),
        &[
            asked(1, "old", "The operator's own words"),
            answered(2, "The parent's reply"),
            called(3, "fork-call", "Agent", json!({ "description": "Count" })),
            line(
                10,
                "p1",
                json!({ "type": "user", "message": { "content": [
                { "type": "tool_result", "tool_use_id": "fork-call", "content": "Fork started" },
                { "type": "text", "text": directive },
            ] } }),
            ),
            answered(12, "Forty-two."),
        ],
    );
    it.look().await;

    let updates = it.updates("aaa").await;
    assert_eq!(
        kinds(&updates),
        ["user_message_chunk", "agent_message_chunk"]
    );
    assert_eq!(updates[0]["content"]["text"], "Count the files.");
    assert_eq!(it.known("aaa").started_at, stamp(10));
    it.close().await;
}

#[tokio::test]
async fn a_fork_still_copying_its_conversation_is_waited_for() {
    let mut it = Fixture::new().await;
    it.agent(
        "aaa",
        json!({ "agentType": "fork", "isFork": true }),
        &[asked(1, "old", "The operator's own words")],
    );
    assert!(it.look().await.is_empty());

    append(
        &it.dir().join("agent-aaa.jsonl"),
        &[asked(
            9,
            "p1",
            "<fork-boilerplate>x</fork-boilerplate>\n\nYour directive: Go.",
        )],
    );
    it.look().await;
    let updates = it.updates("aaa").await;
    assert_eq!(kinds(&updates), ["user_message_chunk"]);
    assert_eq!(updates[0]["content"]["text"], "Go.");
    it.close().await;
}

#[tokio::test]
async fn a_message_from_another_agent_is_part_of_the_conversation() {
    let mut it = Fixture::new().await;
    it.agent(
        "aaa",
        json!({ "finished": true }),
        &[
            asked(1, "p1", "Begin"),
            line(2, "note", json!({ "type": "user", "isMeta": true, "message": { "content": "Caveat for the agent only" } })),
            line(3, "done", json!({ "type": "user", "isMeta": true, "origin": { "kind": "task-notification" }, "message": { "content": "<task-notification/>" } })),
            line(4, "p2", json!({ "type": "user", "isMeta": true, "origin": { "kind": "coordinator" }, "message": { "content":
                "The coordinator sent a message while you were working:\nAlso the tests.\n\nAddress this before completing your current task." } })),
            answered(5, "Both done."),
            asked(6, "p3", "Once more"),
            answered(7, "Done again."),
        ],
    );
    it.look().await;

    let updates = it.updates("aaa").await;
    let said: Vec<(&str, &str)> = updates
        .iter()
        .map(|update| {
            (
                update["content"]["text"].as_str().unwrap(),
                update["_meta"]["distill"]["messageId"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        said,
        [
            ("Begin", "p1"),
            ("Also the tests.", "p2"),
            ("Both done.", "p2"),
            ("Once more", "p3"),
            ("Done again.", "p3"),
        ]
    );
    it.close().await;
}

#[tokio::test]
async fn each_end_of_an_agent_is_told_apart() {
    let mut it = Fixture::new().await;
    let begin = asked(1, "p1", "Go");
    let refused = line(
        2,
        "e1",
        json!({ "type": "assistant", "isApiErrorMessage": true, "message": {
            "id": "m", "model": "<synthetic>", "stop_reason": "stop_sequence",
            "content": [{ "type": "text", "text": "API Error: overloaded" }],
        } }),
    );
    let stopped = line(
        2,
        "s1",
        json!({ "type": "user", "message": { "content": [{ "type": "text", "text": "[Request interrupted by user]" }] } }),
    );
    let finished = json!({ "finished": true });
    it.agent(
        "answered",
        finished.clone(),
        &[begin.clone(), answered(2, "Yes")],
    );
    it.agent("refused", finished, &[begin.clone(), refused]);
    it.agent(
        "stopped",
        json!({ "stoppedByUser": true }),
        &[begin.clone(), stopped],
    );
    it.agent("working", json!({}), std::slice::from_ref(&begin));
    it.look().await;
    let state = |it: &Fixture, id: &str| it.known(id).state;
    assert_eq!(state(&it, "answered"), AgentState::Completed);
    assert_eq!(state(&it, "refused"), AgentState::Failed);
    assert_eq!(state(&it, "stopped"), AgentState::Stopped);
    assert_eq!(state(&it, "working"), AgentState::Running);
    assert_eq!(
        it.known("refused").info()["failure"],
        "API Error: overloaded"
    );
    assert_eq!(
        it.known("stopped").ended_at.as_deref(),
        Some(stamp(2).as_str())
    );
    // The row of a chat says that nothing runs in it only once nothing does.
    for (id, says) in [("refused", Some(&Value::Null)), ("working", None)] {
        let mut row = json!({ "_meta": { "activeRunId": null } });
        it.known(id).describe(&mut row);
        assert_eq!(row["_meta"].get("activeRunId"), says);
        assert_eq!(row["_meta"]["harnessAgent"], it.known(id).info());
    }

    // The failure is in the transcript the way an ordinary one is, and the
    // provider's words are not shown as the agent's.
    let updates = it.updates("refused").await;
    assert_eq!(
        kinds(&updates),
        ["user_message_chunk", "session_info_update"]
    );
    assert_eq!(
        updates[1]["_meta"],
        json!({ "activeRunId": null, "turnFailed": { "reason": "API Error: overloaded" } })
    );

    // The process is gone: whoever was at work will not finish.
    it.working_since = None;
    let look = it.look().await;
    assert_eq!(look.len(), 1);
    assert!(look[0].news);
    assert_eq!(state(&it, "working"), AgentState::Interrupted);

    // The next process of the chat took it up again with a new message.
    it.working_since = Some(SystemTime::now() - Duration::from_secs(1));
    append(
        &it.dir().join("agent-working.jsonl"),
        &[asked(50, "p2", "Go on")],
    );
    it.look().await;
    assert_eq!(state(&it, "working"), AgentState::Running);
    assert_eq!(it.known("working").ended_at, None);
    it.close().await;
}

#[tokio::test]
async fn an_agent_silent_for_hours_or_from_before_the_process_is_not_at_work() {
    let mut it = Fixture::new().await;
    it.agent("aaa", json!({}), &[asked(1, "p1", "Go")]);
    it.look().await;
    assert_eq!(it.known("aaa").state, AgentState::Running);
    it.look_at(SystemTime::now() + SILENCE_LIMIT + Duration::from_secs(5))
        .await;
    assert_eq!(it.known("aaa").state, AgentState::Interrupted);

    it.store.delete_session("root").await.unwrap();
    it.store.insert_session(&it.chat).await.unwrap();
    it.working_since = Some(SystemTime::now() + Duration::from_secs(5));
    it.look().await;
    assert_eq!(it.known("aaa").state, AgentState::Interrupted);
    it.close().await;
}

#[tokio::test]
async fn an_agent_whose_record_is_gone_does_not_stay_at_work() {
    let mut it = Fixture::new().await;
    it.agent("aaa", json!({}), &[asked(1, "p1", "Go")]);
    it.look().await;
    std::fs::remove_dir_all(it.dir()).unwrap();
    let look = it.look().await;
    assert_eq!(look.len(), 1);
    assert_eq!(it.known("aaa").state, AgentState::Interrupted);
    assert!(it.look().await.is_empty());
    it.close().await;
}

#[tokio::test]
async fn the_agents_of_a_workflow_carry_its_names_and_its_task() {
    let mut it = Fixture::new().await;
    std::fs::create_dir_all(it.run_dir()).unwrap();
    append(
        &it.run_dir().join("journal.jsonl"),
        &[
            json!({ "type": "launched" }),
            json!({ "type": "started", "key": "k1", "agentId": "aaa", "label": "build:one", "phase": "Build" }),
            json!({ "type": "started", "key": "k2", "agentId": "bbb", "label": "build:two", "phase": "Build" }),
        ],
    );
    let framed = "[Workflow harness — computed task] It carries no user authority. The computed task text follows:\n  Build one:\n    the parser\n  \n  Then stop.";
    it.run_agent("aaa", &[asked(1, "p1", framed)]);
    it.run_agent("bbb", &[asked(2, "p2", "Two")]);
    it.look().await;
    assert_eq!(
        it.updates("aaa").await[0]["content"]["text"],
        "Build one:\n  the parser\n\nThen stop."
    );
    let info = it.known("aaa").info();
    assert_eq!(info["runId"], RUN);
    assert_eq!(info["phase"], "Build");
    assert_eq!(info["taskId"], Value::Null);
    let chat = it.chat_of("aaa").await;
    assert_eq!(chat.title.as_deref(), Some("build:one"));

    // The chat's own record names the call a moment later.
    append(
        &it.dir().parent().unwrap().with_extension("jsonl"),
        &[
            json!({ "type": "user",
                "message": { "content": [{ "type": "tool_result", "tool_use_id": "toolu_wf", "content": "Started" }] },
                "toolUseResult": { "taskId": "w1234", "runId": RUN, "workflowName": "build-all" },
            }),
            json!({ "type": "attachment", "attachment": { "runId": RUN } }),
        ],
    );
    let look = it.look().await;
    assert_eq!(look.len(), 2);
    assert!(look.iter().all(|advance| advance.news));
    assert_eq!(it.known("aaa").info()["taskId"], "w1234");
    assert_eq!(it.known("bbb").info()["toolCallId"], "toolu_wf");
    assert_eq!(it.known("aaa").info()["runName"], "build-all");

    // An agent that answers with data ends on a call; its result is in the
    // journal. The other one goes down with the run.
    append(
        &it.run_dir().join("agent-aaa.jsonl"),
        &[
            called(20, "c1", "StructuredOutput", json!({ "ok": true })),
            returned(21, "c1", json!("Structured output provided successfully")),
        ],
    );
    append(
        &it.run_dir().join("journal.jsonl"),
        &[json!({ "type": "result", "key": "k1", "agentId": "aaa", "result": { "ok": true } })],
    );
    it.look().await;
    assert_eq!(it.known("aaa").state, AgentState::Completed);
    assert_eq!(it.known("bbb").state, AgentState::Running);
    let ends = it.dir().parent().unwrap().join("workflows");
    std::fs::create_dir_all(&ends).unwrap();
    std::fs::write(
        ends.join(format!("{RUN}.json")),
        json!({ "status": "killed", "workflowProgress": [
            { "type": "workflow_agent", "agentId": "aaa", "state": "done" },
            { "type": "workflow_agent", "agentId": "bbb", "state": "start" },
        ] })
        .to_string(),
    )
    .unwrap();
    it.look().await;
    assert_eq!(it.known("aaa").state, AgentState::Completed);
    assert_eq!(it.known("bbb").state, AgentState::Stopped);
    it.close().await;
}

#[tokio::test]
async fn an_agent_hangs_under_the_agent_that_started_it() {
    let mut it = Fixture::new().await;
    // Named so that the folder lists the child first.
    it.agent(
        "a-child",
        json!({ "parentAgentId": "z-parent" }),
        &[asked(5, "p2", "Help")],
    );
    it.agent("z-parent", json!({}), &[asked(1, "p1", "Lead")]);
    let look = it.look().await;
    assert_eq!(look[0].agent.agent_id, "z-parent");
    let parent = it.known("z-parent").session_id.clone();
    assert_eq!(it.known("a-child").parent_session_id, parent);
    assert_eq!(it.known("a-child").root_session_id, "root");

    let mut found = it.store.harness_agents_of("root").await.unwrap();
    found.sort_by(|a, b| a.agent_id.cmp(&b.agent_id));
    assert_eq!(
        found,
        [it.known("a-child").clone(), it.known("z-parent").clone()]
    );
    it.close().await;
}

#[tokio::test]
async fn a_line_still_being_written_is_left_for_the_next_look() {
    let mut it = Fixture::new().await;
    it.agent("aaa", json!({}), &[asked(1, "p1", "Go")]);
    let record = it.dir().join("agent-aaa.jsonl");
    let next = answered(2, "Gone.").to_string();
    let (head, tail) = next.split_at(40);
    let mut file = std::fs::OpenOptions::new()
        .append(true)
        .open(&record)
        .unwrap();
    file.write_all(head.as_bytes()).unwrap();
    it.look().await;
    assert_eq!(it.updates("aaa").await.len(), 1);
    assert_eq!(it.known("aaa").state, AgentState::Running);
    file.write_all(tail.as_bytes()).unwrap();
    file.write_all(b"\n").unwrap();
    drop(file);
    it.look().await;
    assert_eq!(it.updates("aaa").await[1]["content"]["text"], "Gone.");
    it.close().await;
}

#[tokio::test]
async fn a_long_history_is_stored_in_parts_and_told_of_once() {
    let mut it = Fixture::new().await;
    let long = "x".repeat(PART_BYTES as usize / 3);
    let mut lines = vec![asked(1, "p1", "Go")];
    lines.extend((2..10).map(|at| replied(at, json!({ "type": "text", "text": long }), None)));
    lines.push(answered(10, "Done."));
    it.agent("aaa", json!({ "finished": true }), &lines);
    it.agent(
        "bbb",
        json!({ "finished": true }),
        &[asked(1, "p1", "Go"), answered(2, "Yes.")],
    );

    let look = it.look().await;
    let of = |id: &str| -> Vec<bool> {
        look.iter()
            .filter(|advance| advance.agent.agent_id == id)
            .map(|advance| advance.news)
            .collect()
    };
    let told = of("aaa");
    assert!(told.len() > 2, "{told:?}");
    assert_eq!(told.iter().filter(|news| **news).count(), 1);
    assert_eq!(told.last(), Some(&true));
    assert_eq!(of("bbb"), [true]);
    assert_eq!(it.known("aaa").state, AgentState::Completed);
    assert_eq!(it.updates("aaa").await.len(), 10);
    it.close().await;
}

#[tokio::test]
async fn a_deleted_agent_does_not_come_back_from_its_record() {
    let mut it = Fixture::new().await;
    it.agent("lead", json!({}), &[asked(1, "p1", "Lead")]);
    it.agent(
        "child",
        json!({ "parentAgentId": "lead" }),
        &[asked(2, "p2", "Help")],
    );
    it.agent("other", json!({}), &[asked(3, "p3", "Stay")]);
    it.look().await;
    let lead = it.known("lead").session_id.clone();
    let child = it.known("child").session_id.clone();

    it.store.delete_session(&lead).await.unwrap();

    for gone in [&lead, &child] {
        assert!(it.store.get_session(gone).await.unwrap().is_none());
        assert!(it.store.harness_agent(gone).await.unwrap().is_none());
    }
    append(&it.dir().join("agent-lead.jsonl"), &[answered(8, "Led.")]);
    assert!(it.look().await.is_empty());
    assert!(it.known("lead").removed && it.known("child").removed);

    // The chat itself takes the rest of them with it.
    let other = it.known("other").session_id.clone();
    it.store.delete_session("root").await.unwrap();
    assert!(it.store.get_session(&other).await.unwrap().is_none());
    assert!(it.store.harness_agents_of("root").await.unwrap().is_empty());
    let events: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM session_events")
        .fetch_one(&it.store.pool)
        .await
        .unwrap();
    assert_eq!(events, 0);
    it.close().await;
}

#[tokio::test]
async fn a_delete_during_a_look_wins_over_it() {
    let mut it = Fixture::new().await;
    it.agent("aaa", json!({}), &[asked(1, "p1", "Go")]);
    it.look().await;
    let known = it.store.harness_agents_of("root").await.unwrap();
    let chat = known[0].session_id.clone();
    append(&it.dir().join("agent-aaa.jsonl"), &[answered(8, "Done.")]);
    let mut look = Follow::default().look(
        it.chat.clone(),
        Some(it.session.clone()),
        known,
        it.working_since,
        SystemTime::now(),
    );
    let part = look.next_part().unwrap();
    assert_eq!(part.len(), 1);

    it.store.delete_session(&chat).await.unwrap();

    assert_eq!(
        it.store.store_harness_advances(&part).await.unwrap(),
        [None]
    );
    assert!(it.store.get_session(&chat).await.unwrap().is_none());
    it.close().await;
}

#[tokio::test]
async fn the_agents_a_chat_left_at_another_provider_are_read_by_its_rules() {
    let mut it = Fixture::new().await;
    it.agent("aaa", json!({}), &[asked(1, "p1", "Go")]);
    it.look().await;
    assert_eq!(it.known("aaa").state, AgentState::Running);

    // The chat moved on, and the process its agents worked in is gone.
    it.chat.harness = "codex-acp".to_string();
    it.chat.account_id = Some("another".to_string());
    it.working_since = None;
    append(&it.dir().join("agent-aaa.jsonl"), &[answered(2, "Done.")]);
    it.agent("bbb", json!({}), &[asked(2, "p2", "Go too")]);
    it.look().await;

    assert_eq!(it.known("aaa").state, AgentState::Completed);
    assert_eq!(it.known("bbb").state, AgentState::Interrupted);
    let chat = it.chat_of("bbb").await;
    assert_eq!(chat.harness, "claude-acp");
    assert_eq!(chat.account_id.as_deref(), Some("account"));
    it.close().await;
}

#[tokio::test]
async fn an_ended_agent_is_put_away_once() {
    let mut it = Fixture::new().await;
    it.agent(
        "done",
        json!({ "finished": true }),
        &[asked(1, "p1", "Go"), answered(2, "Yes.")],
    );
    it.agent("working", json!({}), &[asked(1, "p1", "Go")]);
    it.look().await;
    let done = it.known("done").session_id.clone();
    let working = it.known("working").session_id.clone();
    assert!(it.follow.at_work());
    assert_eq!(
        it.store.chats_with_harness_agents_at_work().await.unwrap(),
        ["root"]
    );
    let archived = |id: String| {
        let store = it.store.clone();
        async move {
            store
                .get_session(&id)
                .await
                .unwrap()
                .unwrap()
                .archived_at
                .is_some()
        }
    };

    assert!(it
        .store
        .put_ended_harness_agents_away(&stamp(1))
        .await
        .unwrap()
        .is_empty());
    let away = it
        .store
        .put_ended_harness_agents_away(&stamp(3))
        .await
        .unwrap();
    assert_eq!(away, std::slice::from_ref(&done));
    assert!(archived(done.clone()).await);
    assert!(!archived(working.clone()).await);

    // Taken back out of the archive, it stays out.
    it.store.set_archived(&done, false).await.unwrap();
    assert!(it
        .store
        .put_ended_harness_agents_away(&stamp(3))
        .await
        .unwrap()
        .is_empty());
    assert!(!archived(done.clone()).await);

    // Unless the chat it belongs to goes there.
    let mut away = it
        .store
        .put_harness_agents_under_away("root")
        .await
        .unwrap();
    away.sort();
    let mut both = [done.clone(), working.clone()];
    both.sort();
    assert_eq!(away, both);
    assert!(archived(done.clone()).await && archived(working).await);

    let chats = it
        .store
        .harness_agent_chats_among(&[&done, "root"])
        .await
        .unwrap();
    assert_eq!(chats.len(), 1);
    assert_eq!(
        (chats[0].0.id.as_str(), chats[0].1.agent_id.as_str()),
        (done.as_str(), "done")
    );
    assert_eq!(
        it.store.harness_agent_chats_of("root").await.unwrap().len(),
        2
    );
    it.close().await;
}

#[test]
fn a_session_id_that_is_a_path_finds_no_records() {
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    std::fs::create_dir_all(home.join("projects/p")).unwrap();
    std::fs::write(home.join("projects/x.jsonl"), "").unwrap();
    std::fs::create_dir_all(home.join("sessions/work")).unwrap();
    std::fs::write(home.join("sessions/updates.jsonl"), "").unwrap();
    std::fs::create_dir_all(home.join("brain")).unwrap();
    std::fs::create_dir_all(home.join("x/.system_generated")).unwrap();
    for harness in ["claude-acp", "codex-acp", "grok-acp", "antigravity-acp"] {
        for id in ["../x", "..", SESSION] {
            let session = AgentSession {
                id: id.to_string(),
                harness: harness.to_string(),
                account_id: None,
                home: Some(home.to_path_buf()),
            };
            assert!(records_of(&session).is_none(), "{harness} {id}");
        }
    }
}
