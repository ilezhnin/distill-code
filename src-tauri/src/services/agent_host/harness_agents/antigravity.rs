//! Antigravity's records of the agents of a conversation, on disk.
//!
//! Under `<home>/brain/<conversation>/.system_generated/`, for a chat's
//! conversation as much as for an agent's:
//!
//! - `subagents/<agent>.json` is what the CLI says of an agent the
//!   conversation started, whose own conversation has the same id;
//! - `logs/transcript_full.jsonl` is the record of the conversation, a line to
//!   a step.
//!
//! The ids of calls are in neither: `<home>/conversations/<conversation>.db`
//! has them.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde_json::{json, Value};
use sqlx::Row;

use super::database;
use super::gain::{blocks, image_file, local_path, text_content, Gain};
use super::records::{
    entries, field, is_plain_name, iso, parse, read_lines, stat, FoundAgent, Records,
};
use super::{AgentState, HarnessAgent, Outcome};
use crate::services::agent_host::antigravity::failure_text;
use crate::services::agent_host::protocol::now_iso;

/// Before the text of a message in the step that brings it.
const MESSAGE: &str = "[Message] ";
const MESSAGE_TEXT: &str = " content=";
const MESSAGE_END: &str = "\n</SYSTEM_MESSAGE>";
/// The lines the CLI puts before what a call came to.
const RESULT_TIMES: [&str; 2] = ["Created At: ", "Completed At: "];
const EFFORTS: [&str; 6] = ["minimal", "low", "medium", "high", "xhigh", "max"];

/// What the CLI says of an agent.
#[derive(Debug, Clone)]
struct Note {
    kind: Option<String>,
    title: Option<String>,
    /// Whether its parent told it to stop, which it may do once the agent
    /// has answered.
    killed: bool,
    /// The step of its parent's that holds what the call that started it came
    /// to.
    spawn_step: Option<i64>,
}

impl Note {
    fn read(path: &Path) -> Option<Self> {
        let note: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
        Some(Self {
            kind: field(&note["subagentDescriptor"], "typeName"),
            title: field(&note["subagentDescriptor"], "role"),
            killed: note["state"] == "SUBAGENT_STATE_KILLED",
            spawn_step: note["spawnStepIndex"].as_i64(),
        })
    }
}

/// The agents of a conversation, as far as the records tell of them.
#[derive(Debug)]
pub(super) struct Conversations {
    home: PathBuf,
    root: String,
    notes: HashMap<PathBuf, (u64, SystemTime, Note)>,
    /// The calls of the chat's own conversation that started agents, by the
    /// step that holds what each came to.
    calls: HashMap<i64, String>,
}

impl Conversations {
    pub(super) fn of(home: &Path, conversation: &str) -> Option<Self> {
        let known = is_plain_name(conversation) && generated(home, conversation).is_dir();
        known.then(|| Self {
            home: home.to_path_buf(),
            root: conversation.to_string(),
            notes: HashMap::new(),
            calls: HashMap::new(),
        })
    }

    /// The agents the conversation `by` started, in the order it did.
    fn started_by(&mut self, by: &str) -> Vec<(FoundAgent, Option<i64>)> {
        let mut found: Vec<(FoundAgent, Option<i64>)> =
            entries(&generated(&self.home, by).join("subagents"))
                .into_iter()
                .filter_map(|entry| {
                    let name = entry.file_name();
                    let id = name.to_str()?.strip_suffix(".json")?.to_string();
                    let note = self.note(&entry.path())?;
                    let record = generated(&self.home, &id).join("logs/transcript_full.jsonl");
                    let (len, written) = stat(&record)?;
                    let mut agent = FoundAgent::new(id, record, len, written);
                    agent.title = note.title;
                    agent.kind = note.kind;
                    agent.word.ended = note.killed.then_some(AgentState::Stopped);
                    if by != self.root {
                        agent.parent_agent_id = Some(by.to_string());
                        agent.tool_call_id = note.spawn_step.map(call_id);
                    }
                    Some((agent, note.spawn_step))
                })
                .collect();
        found.sort_by_key(|(_, step)| *step);
        found
    }

    /// What the CLI says of an agent, read again when it changed. A note it is
    /// just writing stands as it was before.
    fn note(&mut self, path: &Path) -> Option<Note> {
        let (len, modified) = stat(path)?;
        let known = self.notes.get(path);
        if let Some((_, _, note)) = known.filter(|(known_len, known_modified, _)| {
            (*known_len, *known_modified) == (len, modified)
        }) {
            return Some(note.clone());
        }
        let Some(note) = Note::read(path) else {
            return known.map(|(_, _, note)| note.clone());
        };
        self.notes
            .insert(path.to_path_buf(), (len, modified, note.clone()));
        Some(note)
    }

    /// Find the calls of the chat's own conversation that came to `steps`.
    fn read_calls(&mut self, steps: &[i64]) {
        let unknown: Vec<i64> = steps
            .iter()
            .copied()
            .filter(|step| !self.calls.contains_key(step))
            .collect();
        if unknown.is_empty() {
            return;
        }
        let path = self
            .home
            .join("conversations")
            .join(format!("{}.db", self.root));
        let sql = "SELECT idx, metadata FROM steps WHERE idx IN (SELECT value FROM json_each(?))";
        match database::rows(&path, sql, &[&json!(unknown).to_string()]) {
            Ok(rows) => self.calls.extend(rows.iter().filter_map(|row| {
                let metadata: Option<Vec<u8>> = row.try_get("metadata").ok()?;
                Some((row.try_get("idx").ok()?, step_call(&metadata?)?))
            })),
            Err(error) => log::warn!(
                "[agent-host] could not read the calls that started agents from {}: {error}",
                path.display()
            ),
        }
    }
}

impl Records for Conversations {
    fn agents(&mut self) -> Vec<FoundAgent> {
        let root = self.root.clone();
        let started = self.started_by(&root);
        let steps: Vec<i64> = started.iter().filter_map(|(_, step)| *step).collect();
        self.read_calls(&steps);
        let mut found: Vec<FoundAgent> = started
            .into_iter()
            .map(|(mut agent, step)| {
                agent.tool_call_id = step.and_then(|step| self.calls.get(&step).cloned());
                agent
            })
            .collect();
        let mut next = 0;
        while let Some(agent) = found.get(next) {
            let by = agent.id.clone();
            let started = self.started_by(&by);
            found.extend(started.into_iter().map(|(agent, _)| agent));
            next += 1;
        }
        found
    }

    fn beginning(&mut self, found: &FoundAgent, _now: SystemTime) -> Option<(u64, String)> {
        let mut started_at = None;
        read_lines(&found.record, 0, |line, _| {
            let step: Value = serde_json::from_str(line).unwrap_or_default();
            started_at = Some(field(&step, "created_at").unwrap_or_else(|| iso(found.written)));
            false
        })
        .ok()?;
        started_at.map(|at| (0, at))
    }

    fn take(&self, agent: &mut HarnessAgent, line: &str, gain: &mut Gain) {
        let Some(step) = parse(&agent.record_path, line) else {
            return;
        };
        let at = field(&step, "created_at")
            .or_else(|| gain.last_at.clone())
            .unwrap_or_else(now_iso);
        let index = step["step_index"].as_i64().unwrap_or_default();
        let content = step["content"].as_str().unwrap_or_default();
        match step["type"].as_str() {
            Some("SYSTEM_MESSAGE") => match message(content) {
                Some(text) => {
                    gain.begin(agent, &format!("{}-{index}", agent.session_id), &at);
                    gain.told(agent, &at, text);
                }
                // Word of a command it left running, which it goes on from.
                None => agent.outcome = None,
            },
            Some("PLANNER_RESPONSE") => take_response(agent, &step, index, &at, gain),
            Some("GENERIC") => gain.push(agent, &at, result(&step, index)),
            _ => {}
        }
    }
}

fn generated(home: &Path, conversation: &str) -> PathBuf {
    home.join("brain")
        .join(conversation)
        .join(".system_generated")
}

/// The text of a message to the agent, from the step that brings it; `None`
/// when it is word of a command of its own. The sender of that is a task of a
/// conversation, not a conversation.
fn message(content: &str) -> Option<&str> {
    let envelope = content
        .split_once(MESSAGE)
        .and_then(|(_, message)| message.split_once(MESSAGE_TEXT));
    let Some((head, text)) = envelope else {
        return Some(content);
    };
    let of_task = head
        .split(' ')
        .filter_map(|word| word.strip_prefix("sender="))
        .any(|sender| sender.contains('/'));
    let text = text.trim_end();
    (!of_task).then(|| text.strip_suffix(MESSAGE_END).unwrap_or(text))
}

fn take_response(agent: &mut HarnessAgent, step: &Value, index: i64, at: &str, gain: &mut Gain) {
    if let Some(model) = field(step, "model") {
        let (model, effort) = model_and_effort(&model);
        gain.model = Some(model.to_string());
        gain.effort = effort.map(str::to_string);
    }
    let text = |key: &str| step[key].as_str().unwrap_or_default();
    let id = format!("step-{index}");
    gain.thought(agent, at, text("thinking"), Some(&id));
    if let Some(reason) = failure_text(text("content")) {
        gain.end(agent, at, Outcome::Failed, Some(reason.to_string()));
        return;
    }
    gain.said(agent, at, text("content"), Some(&id));
    let mut calls = 0;
    for tool in blocks(&step["tool_calls"]) {
        calls += 1;
        let mut update = call(tool["name"].as_str().unwrap_or("tool"), &tool["args"]);
        update["sessionUpdate"] = json!("tool_call");
        update["status"] = json!("in_progress");
        update["toolCallId"] = json!(call_id(index + calls));
        gain.push(agent, at, update);
    }
    if calls == 0 {
        gain.end(agent, at, Outcome::Answered, None);
    } else {
        agent.outcome = None;
    }
}

/// The id the host gives a call. The record names none, but what the calls of
/// a step come to is in the steps after it, one for each, in their order.
fn call_id(result_step: i64) -> String {
    format!("step-{result_step}")
}

/// A call as Antigravity's bridge shows it.
fn call(name: &str, args: &Value) -> Value {
    let mut input = args.clone();
    let text = |key: &str| args[key].as_str().unwrap_or_default();
    let path = field(args, "Path");
    let title = path
        .as_ref()
        .map(|path| format!("File {}", path.replace('\\', "/")));
    let mut content = Vec::new();
    let (kind, title) = match name {
        "read_file" => ("read", title),
        "edit_file" | "write_file" => {
            // What a file changed from and to is the content of the call; its
            // input does not hold the text a second time.
            let mut diff = |old: &Value, new: &Value| {
                if new.is_string() {
                    content.push(
                        json!({ "type": "diff", "path": path, "oldText": old, "newText": new }),
                    );
                }
            };
            diff(&Value::Null, &args["Content"]);
            diff(&args["Target"], &args["Replacement"]);
            for edit in blocks(&args["Edits"]) {
                diff(&edit["Target"], &edit["Replacement"]);
            }
            if let Some(fields) = input.as_object_mut() {
                for key in ["Content", "Target", "Replacement", "Edits"] {
                    fields.remove(key);
                }
            }
            ("edit", title)
        }
        "run_command" => ("execute", field(args, "CommandLine")),
        "call_mcp_tool" => ("execute", Some(format!("MCP Tool {}", text("ToolName")))),
        "search_web" => ("search", Some(format!("\"{}\" on Web", text("query")))),
        _ => ("other", None),
    };
    let mut update = json!({
        "name": name,
        "kind": kind,
        "title": title.unwrap_or_else(|| format!("Run {name}")),
        "rawInput": input,
        "content": content,
    });
    if let Some(path) = path {
        update["locations"] = json!([{ "path": path }]);
    }
    update
}

fn result(step: &Value, index: i64) -> Value {
    let mut said = step["content"].as_str().unwrap_or_default();
    while RESULT_TIMES.iter().any(|time| said.starts_with(time)) {
        said = said.split_once('\n').map_or("", |(_, rest)| rest);
    }
    let mut content = Vec::new();
    if !said.is_empty() {
        content.push(text_content(said));
    }
    for media in blocks(&step["media"]) {
        if let Some(uri) = media["uri"].as_str() {
            let image = image_file(&local_path(uri), &media["mime_type"]);
            content.push(json!({ "type": "content", "content": image }));
        }
    }
    // A command left running is one whose call is over.
    let failed = step["status"] == "ERROR";
    json!({
        "sessionUpdate": "tool_call_update",
        "toolCallId": call_id(index),
        "status": if failed { "failed" } else { "completed" },
        "content": content,
    })
}

/// The model of a step and its effort, which the CLI names in one word:
/// `<model>-high`, or `<model>-tiered-high`.
fn model_and_effort(name: &str) -> (&str, Option<&str>) {
    match name.rsplit_once('-') {
        Some((model, effort)) if EFFORTS.contains(&effort) => {
            (model.strip_suffix("-tiered").unwrap_or(model), Some(effort))
        }
        _ => (name, None),
    }
}

/// The call a step holds the outcome of, by its metadata: a protocol buffer
/// whose field 4 is the call, and the call's field 1 its id.
fn step_call(metadata: &[u8]) -> Option<String> {
    let id = proto_field(proto_field(metadata, 4)?, 1)?;
    String::from_utf8(id.to_vec()).ok()
}

/// The bytes of field `number` of a protocol buffer message.
fn proto_field(mut message: &[u8], number: u64) -> Option<&[u8]> {
    while !message.is_empty() {
        let (key, rest) = varint(message)?;
        let (length, rest) = match key & 7 {
            0 => (0, varint(rest)?.1),
            1 => (8, rest),
            2 => varint(rest)?,
            5 => (4, rest),
            _ => return None,
        };
        let (value, rest) = rest.split_at_checked(usize::try_from(length).ok()?)?;
        if key >> 3 == number && key & 7 == 2 {
            return Some(value);
        }
        message = rest;
    }
    None
}

fn varint(bytes: &[u8]) -> Option<(u64, &[u8])> {
    let mut value = 0;
    for (index, byte) in bytes.iter().enumerate().take(10) {
        value |= u64::from(byte & 0x7f) << (7 * index);
        if byte & 0x80 == 0 {
            return Some((value, &bytes[index + 1..]));
        }
    }
    None
}
