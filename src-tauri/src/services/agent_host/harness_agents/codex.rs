//! Codex's records of the agents of a thread, on disk.
//!
//! Every thread has one record, a chat's own as much as an agent's:
//! `<home>/sessions/<year>/<month>/<day>/rollout-<time>-<thread>.jsonl`. The
//! thread that starts an agent notes it there (`SubAgentActivity`): which
//! thread the agent is, and the call the chat shows.
//!
//! An agent may begin with a copy of the conversation it was started from;
//! its first line says where its own part begins. What agents are told is
//! encrypted in all of these records, so an agent's chat shows what it did and
//! answered, not what it was asked.

use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::Deserialize;
use serde_json::{json, Value};

use super::gain::{blocks, image_file, local_path, text_content, Gain};
use super::records::{entries, field, parse, read_lines, read_on, stat, FoundAgent, Records};
use super::{HarnessAgent, Outcome};

/// The agent the chat itself talks to, as agents name it.
const MAIN_AGENT_PATH: &str = "/root";

/// A thread, and how far its record has been read for the agents it started.
#[derive(Debug)]
struct Thread {
    id: String,
    record: PathBuf,
    read: u64,
}

impl Thread {
    fn new(id: &str, record: PathBuf) -> Self {
        Self {
            id: id.to_string(),
            record,
            read: 0,
        }
    }

    /// The agents it started since it was last asked.
    fn started(&mut self) -> Vec<Start> {
        let mut starts = Vec::new();
        self.read = read_on("thread record", &self.record, self.read, |line| {
            if line.contains("\"SubAgentActivity\"") && line.contains("\"started\"") {
                let record: Value = serde_json::from_str(line).unwrap_or_default();
                starts.extend(Start::noted(&record["payload"]["item"], &self.id));
            }
        });
        starts
    }
}

/// The note of a thread that it started an agent.
#[derive(Debug)]
struct Start {
    /// The thread that notes it.
    by: String,
    thread: String,
    call: Option<String>,
    name: Option<String>,
    model: Option<String>,
    effort: Option<String>,
}

impl Start {
    fn noted(item: &Value, by: &str) -> Option<Self> {
        if item["type"] != "SubAgentActivity" || item["kind"] != "started" {
            return None;
        }
        Some(Self {
            by: by.to_string(),
            thread: field(item, "agent_thread_id")?,
            call: field(item, "id"),
            name: field(item, "agent_path").map(|path| agent_name(&path).to_string()),
            model: field(item, "model"),
            effort: field(item, "reasoning_effort"),
        })
    }
}

/// An agent that has a record.
#[derive(Debug)]
struct Agent {
    thread: Thread,
    start: Start,
    role: Option<String>,
    /// The number of the first line of its own, after the conversation it
    /// began with, and how far its record has been looked through for it.
    own_from: u64,
    looked: u64,
}

/// What the first line of an agent's record says of it.
enum FirstLine {
    NotYet,
    /// The note was copied along with a conversation: the agent is one of the
    /// thread that conversation is from.
    Elsewhere,
    Agent {
        role: Option<String>,
        own_from: u64,
    },
}

impl FirstLine {
    fn read(record: &Path, started_by: &str) -> Self {
        let mut first = Self::NotYet;
        let read = read_lines(record, 0, |line, _| {
            let line: Value = serde_json::from_str(line).unwrap_or_default();
            let meta = &line["payload"];
            let spawn = &meta["source"]["subagent"]["thread_spawn"];
            first = if spawn["parent_thread_id"] == started_by {
                Self::Agent {
                    role: field(spawn, "agent_role"),
                    own_from: meta["subagent_history_start_ordinal"]
                        .as_u64()
                        .unwrap_or_default(),
                }
            } else {
                Self::Elsewhere
            };
            false
        });
        if let Err(error) = read {
            log::warn!(
                "[agent-host] could not read agent record {}: {error}",
                record.display()
            );
        }
        first
    }
}

/// The agents of a thread, as far as the records tell of them.
#[derive(Debug)]
pub(super) struct Threads {
    sessions: PathBuf,
    root: Thread,
    /// Each after the one that started it.
    agents: Vec<Agent>,
    /// Those started that have no record yet.
    waiting: Vec<Start>,
}

impl Threads {
    pub(super) fn of(home: &Path, thread: &str) -> Option<Self> {
        let sessions = home.join("sessions");
        let record = record_of(&sessions, thread)?;
        Some(Self {
            sessions,
            root: Thread::new(thread, record),
            agents: Vec::new(),
            waiting: Vec::new(),
        })
    }

    fn add(&mut self, start: Start) {
        if self
            .agents
            .iter()
            .any(|agent| agent.thread.id == start.thread)
        {
            return;
        }
        let Some(record) = record_of(&self.sessions, &start.thread) else {
            self.waiting.push(start);
            return;
        };
        match FirstLine::read(&record, &start.by) {
            FirstLine::NotYet => self.waiting.push(start),
            FirstLine::Elsewhere => {}
            FirstLine::Agent { role, own_from } => self.agents.push(Agent {
                thread: Thread::new(&start.thread, record),
                start,
                role,
                own_from,
                looked: 0,
            }),
        }
    }
}

impl Records for Threads {
    fn agents(&mut self) -> Vec<FoundAgent> {
        let mut starts = std::mem::take(&mut self.waiting);
        starts.extend(self.root.started());
        let mut next = 0;
        loop {
            for start in std::mem::take(&mut starts) {
                self.add(start);
            }
            let Some(agent) = self.agents.get_mut(next) else {
                break;
            };
            starts = agent.thread.started();
            next += 1;
        }
        self.agents
            .iter()
            .filter_map(
                |Agent {
                     thread,
                     start,
                     role,
                     ..
                 }| {
                    let (len, written) = stat(&thread.record)?;
                    let mut found =
                        FoundAgent::new(thread.id.clone(), thread.record.clone(), len, written);
                    found.title.clone_from(&start.name);
                    found.kind.clone_from(role);
                    found.tool_call_id.clone_from(&start.call);
                    found.parent_agent_id = Some(start.by.clone()).filter(|by| *by != self.root.id);
                    found.model.clone_from(&start.model);
                    found.effort.clone_from(&start.effort);
                    Some(found)
                },
            )
            .collect()
    }

    fn beginning(&mut self, found: &FoundAgent, _now: SystemTime) -> Option<(u64, String)> {
        /// Where a line of a record stands.
        #[derive(Deserialize, Default)]
        #[serde(default)]
        struct Place {
            timestamp: String,
            ordinal: u64,
        }
        let agent = self
            .agents
            .iter_mut()
            .find(|agent| agent.thread.id == found.id)?;
        let (own_from, mut looked) = (agent.own_from, agent.looked);
        let mut started_at = None;
        read_lines(&found.record, looked, |line, end| {
            let place: Place = serde_json::from_str(line).unwrap_or_default();
            if place.ordinal >= own_from {
                started_at = Some(place.timestamp);
                return false;
            }
            looked = end;
            true
        })
        .ok()?;
        agent.looked = looked;
        started_at.map(|at| (looked, at))
    }

    fn take(&self, agent: &mut HarnessAgent, line: &str, gain: &mut Gain) {
        // Most of a record is what the model was sent and answered; what is
        // shown of it is in the events.
        if !line.contains(r#""type":"event_msg""#) && !line.contains(r#""type":"turn_context""#) {
            return;
        }
        let Some(record) = parse(&agent.record_path, line) else {
            return;
        };
        let Some(at) = record["timestamp"].as_str() else {
            return;
        };
        let event = &record["payload"];
        if record["type"] == "turn_context" {
            gain.model = field(event, "model").or(gain.model.take());
            gain.effort = field(event, "effort").or(gain.effort.take());
            return;
        }
        let what = event["type"].as_str();
        if !matches!(
            what,
            Some("task_started" | "item_completed" | "task_complete" | "turn_aborted")
        ) {
            return;
        }
        if let Some(turn) = event["turn_id"].as_str() {
            if agent.message_id.as_deref() != Some(turn) {
                gain.begin(agent, turn, at);
            }
        }
        match what {
            Some("item_completed") => take_item(agent, &event["item"], at, gain),
            Some("task_complete") => match field(&event["error"], "message") {
                Some(reason) => gain.end(agent, at, Outcome::Failed, Some(reason)),
                None => gain.end(agent, at, Outcome::Answered, None),
            },
            Some("turn_aborted") => gain.end(agent, at, Outcome::Interrupted, None),
            _ => {}
        }
    }
}

/// The record of `thread`. It is in the folder of the day the thread began by
/// the clock of the machine; the thread's id, a UUIDv7, tells the time.
fn record_of(sessions: &Path, thread: &str) -> Option<PathBuf> {
    let (seconds, _) = uuid::Uuid::parse_str(thread)
        .ok()?
        .get_timestamp()?
        .to_unix();
    let day = chrono::DateTime::from_timestamp(seconds.try_into().ok()?, 0)?.date_naive();
    let name_end = format!("-{thread}.jsonl");
    [Some(day), day.pred_opt(), day.succ_opt()]
        .into_iter()
        .flatten()
        .flat_map(|day| entries(&sessions.join(day.format("%Y/%m/%d").to_string())))
        .find(|entry| entry.file_name().to_string_lossy().ends_with(&name_end))
        .map(|entry| entry.path())
}

/// What an agent is called: the end of its path, `/root/<name>`.
fn agent_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

/// Take something the agent said or did, in the updates Codex's bridge sends
/// of it. The record has it once it is over.
fn take_item(agent: &HarnessAgent, item: &Value, at: &str, gain: &mut Gain) {
    let id = item["id"].as_str().unwrap_or_default();
    let (call, result) = match item["type"].as_str() {
        Some("AgentMessage") => {
            let text: String = blocks(&item["content"])
                .filter_map(|block| block["text"].as_str())
                .collect();
            return gain.said(agent, at, &text, Some(id));
        }
        Some("Reasoning") => {
            let parts: Vec<&str> = blocks(&item["summary_text"])
                .filter_map(Value::as_str)
                .collect();
            return gain.thought(agent, at, &parts.join("\n\n"), Some(id));
        }
        Some("CommandExecution") => command(id, item),
        Some("FileChange") => (file_change(item), json!({})),
        Some("McpToolCall") => mcp_call(item),
        Some("ImageView") => (image_view(item), json!({})),
        Some("SubAgentActivity") => (subagent(item), json!({})),
        Some("Extension") => extension(item),
        _ => return,
    };
    let failed = item["status"]
        .as_str()
        .is_some_and(|status| status != "completed");
    let add = |mut update: Value, kind: &str, status: &str, gain: &mut Gain| {
        update["sessionUpdate"] = json!(kind);
        update["toolCallId"] = json!(id);
        update["status"] = json!(status);
        gain.push(agent, at, update);
    };
    add(call, "tool_call", "in_progress", gain);
    let status = if failed { "failed" } else { "completed" };
    add(result, "tool_call_update", status, gain);
}

fn command(id: &str, item: &Value) -> (Value, Value) {
    let words: Vec<&str> = blocks(&item["command"]).filter_map(Value::as_str).collect();
    // A shell, the option that hands it a script, and the script.
    let script = match words.as_slice() {
        [_, option, script] if option.starts_with(['-', '/']) => (*script).to_string(),
        words => words.join(" "),
    };
    let cwd = item["cwd"].as_str().map(local_path).unwrap_or_default();
    let mut call = match blocks(&item["parsed_cmd"]).collect::<Vec<_>>()[..] {
        [action] => file_action(action, &cwd),
        _ => None,
    }
    .unwrap_or_else(|| {
        json!({
            "kind": "execute",
            "title": script,
            "content": [{ "type": "terminal", "terminalId": id }],
        })
    });
    call["name"] = json!("exec_command");
    call["rawInput"] = json!({ "command": script, "cwd": cwd });
    call["_meta"] = json!({ "terminal_info": { "cwd": cwd, "terminal_id": id } });
    let mut meta = json!({
        "terminal_exit": { "exit_code": item["exit_code"], "signal": null, "terminal_id": id },
    });
    if let Some(output) = item["aggregated_output"].as_str() {
        meta["terminal_output_delta"] = json!({ "data": output, "terminal_id": id });
    }
    (call, json!({ "_meta": meta }))
}

/// A command that only reads, lists or searches files, as that.
fn file_action(action: &Value, cwd: &str) -> Option<Value> {
    let path = action["path"].as_str().map(|path| {
        let path: PathBuf = Path::new(cwd).join(path).components().collect();
        path.to_string_lossy().into_owned()
    });
    let locations: Vec<Value> = path.iter().map(|path| json!({ "path": path })).collect();
    let (kind, title) = match (action["type"].as_str()?, path) {
        ("read", Some(path)) => ("read", format!("Read file '{path}'")),
        ("list_files", Some(path)) => ("read", format!("List files in '{path}'")),
        ("search", path) => {
            let query = action["query"].as_str()?;
            let place = path.map(|path| format!(" in {path}")).unwrap_or_default();
            ("search", format!("Search for '{query}'{place}"))
        }
        _ => return None,
    };
    Some(json!({ "kind": kind, "title": title, "locations": locations }))
}

fn file_change(item: &Value) -> Value {
    let mut locations = Vec::new();
    let mut content = Vec::new();
    for (path, change) in item["changes"].as_object().into_iter().flatten() {
        locations.push(json!({ "path": path }));
        let kind = &change["type"];
        let mut diff = |old: Value, new: Value| {
            content.push(json!({
                "type": "diff", "path": path, "oldText": old, "newText": new,
                "_meta": { "kind": kind },
            }));
        };
        match kind.as_str() {
            Some("add") => diff(Value::Null, change["content"].clone()),
            Some("delete") => diff(change["content"].clone(), json!("")),
            _ => {
                for (old, new) in hunks(change["unified_diff"].as_str().unwrap_or_default()) {
                    diff(json!(old), json!(new));
                }
            }
        }
    }
    json!({ "kind": "edit", "title": "Editing files", "locations": locations, "content": content })
}

/// The text each hunk of a unified diff changes, and what it changes it to.
fn hunks(diff: &str) -> Vec<(String, String)> {
    let mut hunks: Vec<(String, String)> = Vec::new();
    for line in diff.split_inclusive('\n') {
        if line.starts_with("@@") {
            hunks.push(Default::default());
            continue;
        }
        let Some((old, new)) = hunks.last_mut() else {
            continue;
        };
        match line.split_at_checked(1) {
            Some((" ", text)) => {
                old.push_str(text);
                new.push_str(text);
            }
            Some(("-", text)) => old.push_str(text),
            Some(("+", text)) => new.push_str(text),
            _ => {}
        }
    }
    hunks
}

fn mcp_call(item: &Value) -> (Value, Value) {
    let [server, tool] = ["server", "tool"].map(|key| item[key].as_str().unwrap_or_default());
    let call = json!({
        "kind": "execute",
        "title": format!("{server}: {tool}"),
        "rawInput": { "server": server, "tool": tool, "arguments": item["arguments"] },
        "_meta": { "is_mcp_tool_call": true },
    });
    let content: Vec<Value> = blocks(&item["result"]["content"])
        .map(|block| json!({ "type": "content", "content": block }))
        .collect();
    let result = if content.is_empty() {
        json!({ "rawOutput": { "result": item["result"], "error": item["error"] } })
    } else {
        json!({ "content": content })
    };
    (call, result)
}

fn image_view(item: &Value) -> Value {
    let path = item["path"].as_str().map(local_path).unwrap_or_default();
    json!({
        "name": "view_image",
        "kind": "read",
        "title": format!("View Image {path}"),
        "content": [{
            "type": "content",
            "content": { "type": "resource_link", "name": path, "uri": path },
        }],
        "locations": [{ "path": path }],
        "rawInput": { "path": path },
    })
}

/// What the agent did with another one: one it started, or the one that
/// started it.
fn subagent(item: &Value) -> Value {
    let path = item["agent_path"].as_str().unwrap_or_default();
    if path == MAIN_AGENT_PATH {
        return json!({ "kind": "other", "title": "Message to the main agent" });
    }
    let kind = item["kind"].as_str().unwrap_or_default();
    let verb = match kind {
        "started" => "Start",
        "completed" => "Complete",
        "interrupted" => "Interrupt",
        _ => "Interact with",
    };
    json!({
        "kind": "other",
        "title": format!("{verb} subagent {}", agent_name(path)),
        "rawInput": {
            "activityKind": kind,
            "agentPath": path,
            "agentThreadId": item["agent_thread_id"],
        },
        "_meta": { "jetbrains": { "air": { "subagent": true, "version": 1 } } },
    })
}

/// A call of a tool that is not built into Codex itself.
fn extension(item: &Value) -> (Value, Value) {
    match item["kind"].as_str() {
        Some("web.search") => {
            let (query, action) = (&item["query"], &item["action"]);
            let text = |value: &Value| value.as_str().unwrap_or_default().to_string();
            let title = match action["type"].as_str() {
                Some("search") => format!("Web search: {}", text(query)),
                Some("openPage") => format!("Open page: {}", text(&action["url"])),
                Some("findInPage") => format!(
                    "Find in page for '{}' in {}",
                    text(&action["pattern"]),
                    text(&action["url"])
                ),
                _ => "Web search".to_string(),
            };
            let input = json!({ "query": query, "action": action });
            let call = json!({ "kind": "search", "title": title, "rawInput": input });
            (call, json!({}))
        }
        Some("clock.sleep") => {
            let ms = item["durationMs"].as_u64().unwrap_or_default();
            let title = if ms.is_multiple_of(1000) {
                format!("Sleep {}s", ms / 1000)
            } else {
                format!("Sleep {ms}ms")
            };
            let call = json!({
                "kind": "other", "title": title, "rawInput": { "durationMs": ms },
            });
            (call, json!({}))
        }
        Some("image_gen.generation") => {
            let call = json!({ "kind": "other", "title": "Image generation" });
            let mut content = Vec::new();
            if let Some(prompt) = item["revisedPrompt"].as_str() {
                content.push(text_content(&format!("Revised prompt: {prompt}")));
            }
            if let Some(path) = item["savedPath"].as_str() {
                let image = image_file(path, &json!("image/png"));
                content.push(json!({ "type": "content", "content": image }));
            }
            (call, json!({ "content": content }))
        }
        kind => {
            let title = kind.unwrap_or("Tool");
            (json!({ "kind": "other", "title": title }), json!({}))
        }
    }
}
