//! Kimi Code's records of the agents of a session, on disk.
//!
//! `<session>/agents/<agent>/wire.jsonl` is the record of an agent; the one
//! the chat talks to is `main`. The agent that starts another notes it in its
//! own record, and how it ended (`subagent.…`). An agent's id says which of
//! its session's it is, so the host keeps it with the session before it.
//!
//! `kimi_relay.rs` reads the same records for the chat's own transcript.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde_json::{json, Value};

use super::gain::{blocks, text_of, Gain};
use super::records::{
    field, is_plain_name, iso, iso_ms, parse, read_lines, read_on, stat, FoundAgent, Records,
};
use super::{AgentState, HarnessAgent, Outcome};
use crate::services::agent_host::kimi::wire_path;
use crate::services::agent_host::kimi_relay::{shown_updates, turn_id};
use crate::services::agent_host::protocol::now_iso;

/// What the CLI tells every agent of the folder it works in, before its task.
const CONTEXT: &str = "<git-context>";
const CONTEXT_END: &str = "</git-context>";

/// An agent's record, and how far it has been read for the agents it started.
#[derive(Debug)]
struct Wire {
    record: PathBuf,
    read: u64,
    /// The turn of each of its calls that may start an agent.
    turns: HashMap<String, String>,
}

impl Wire {
    fn new(record: PathBuf) -> Self {
        Self {
            record,
            read: 0,
            turns: HashMap::new(),
        }
    }
}

/// An agent, by the notes of the one that started it.
#[derive(Debug)]
struct Agent {
    id: String,
    by: Option<String>,
    call: Option<String>,
    kind: Option<String>,
    title: Option<String>,
    model: Option<String>,
    effort: Option<String>,
    ended: Option<AgentState>,
    wire: Wire,
}

/// The agents of a session, as far as the records tell of them.
#[derive(Debug)]
pub(super) struct SessionAgents {
    session: String,
    /// The folder of the agents' own folders.
    dir: PathBuf,
    main: Wire,
    /// Each after the one that started it.
    agents: Vec<Agent>,
}

impl SessionAgents {
    pub(super) fn of(home: &Path, session: &str) -> Option<Self> {
        let main = wire_path(home, session).filter(|record| record.is_file())?;
        Some(Self {
            session: session.to_string(),
            dir: main.parent()?.parent()?.to_path_buf(),
            main: Wire::new(main),
            agents: Vec::new(),
        })
    }

    /// Read on in the record of the agent at `index`, or of the chat's own,
    /// for what it notes of agents.
    fn read(&mut self, index: Option<usize>) {
        let wire = match index {
            Some(index) => &mut self.agents[index].wire,
            None => &mut self.main,
        };
        let mut notes = Vec::new();
        let turns = &mut wire.turns;
        wire.read = read_on("session record", &wire.record, wire.read, |line| {
            if line.contains("\"subagent.") {
                notes.extend(serde_json::from_str::<Value>(line).ok());
            } else if line.contains("\"Agent") && line.contains("\"tool.call\"") {
                let record: Value = serde_json::from_str(line).unwrap_or_default();
                let event = &record["event"];
                if let (Some(call), Some(turn)) =
                    (field(event, "toolCallId"), turn_id(&event["turnId"]))
                {
                    turns.insert(call, turn);
                }
            }
        });
        for note in notes {
            self.take_note(&note, index);
        }
    }

    fn take_note(&mut self, note: &Value, by: Option<usize>) {
        let Some(id) = field(note, "subagentId").filter(|id| is_plain_name(id)) else {
            return;
        };
        let ended = match note["type"].as_str() {
            Some("subagent.spawned") => None,
            Some("subagent.completed") => Some(AgentState::Completed),
            Some("subagent.cancelled") => Some(AgentState::Stopped),
            Some("subagent.failed") => Some(AgentState::Failed),
            _ => return,
        };
        if let Some(agent) = self.agents.iter_mut().find(|agent| agent.id == id) {
            agent.ended = ended;
            return;
        }
        if ended.is_some() {
            return;
        }
        // The chat shows a call under its turn (`acp_tool_call_id`), an
        // agent's own chat as the CLI names it.
        let call = field(note, "parentToolCallId").and_then(|call| match by {
            Some(_) => Some(call),
            None => Some(format!("{}:{call}", self.main.turns.get(&call)?)),
        });
        self.agents.push(Agent {
            by: by.map(|index| self.agents[index].id.clone()),
            call,
            kind: field(note, "subagentName"),
            title: field(note, "description"),
            model: field(note, "model"),
            effort: field(note, "thinkingEffort"),
            ended,
            wire: Wire::new(self.dir.join(&id).join("wire.jsonl")),
            id,
        });
    }

    fn kept_id(&self, agent: &str) -> String {
        format!("{}/{agent}", self.session)
    }
}

impl Records for SessionAgents {
    fn agents(&mut self) -> Vec<FoundAgent> {
        self.read(None);
        let mut next = 0;
        while let Some(agent) = self.agents.get(next) {
            if agent.wire.record.is_file() {
                self.read(Some(next));
            }
            next += 1;
        }
        self.agents
            .iter()
            .filter_map(|agent| {
                let (len, written) = stat(&agent.wire.record)?;
                let record = agent.wire.record.clone();
                let mut found = FoundAgent::new(self.kept_id(&agent.id), record, len, written);
                found.title.clone_from(&agent.title);
                found.kind.clone_from(&agent.kind);
                found.tool_call_id.clone_from(&agent.call);
                found.parent_agent_id = agent.by.as_deref().map(|by| self.kept_id(by));
                found.model.clone_from(&agent.model);
                found.effort.clone_from(&agent.effort);
                found.word.ended = agent.ended;
                Some(found)
            })
            .collect()
    }

    fn beginning(&mut self, found: &FoundAgent, _now: SystemTime) -> Option<(u64, String)> {
        let mut started_at = None;
        read_lines(&found.record, 0, |line, _| {
            let record: Value = serde_json::from_str(line).unwrap_or_default();
            let ms = record["created_at"]
                .as_i64()
                .or_else(|| record["time"].as_i64());
            started_at = Some(ms.and_then(iso_ms).unwrap_or_else(|| iso(found.written)));
            false
        })
        .ok()?;
        started_at.map(|at| (0, at))
    }

    fn take(&self, agent: &mut HarnessAgent, line: &str, gain: &mut Gain) {
        let Some(record) = parse(&agent.record_path, line) else {
            return;
        };
        let at = record["time"]
            .as_i64()
            .and_then(iso_ms)
            .or_else(|| gain.last_at.clone())
            .unwrap_or_else(now_iso);
        match record["type"].as_str() {
            Some("profile.bind") => {
                gain.model = field(&record, "modelAlias").or(gain.model.take());
                gain.effort = field(&record, "thinkingEffort").or(gain.effort.take());
            }
            Some("turn.prompt") => take_prompt(agent, &record, &at, gain),
            Some("context.append_loop_event") => take_event(agent, &record["event"], &at, gain),
            Some("turn.ended") => {
                let (outcome, failure) = match record["reason"].as_str() {
                    Some("failed") => (Outcome::Failed, field(&record["error"], "message")),
                    Some("cancelled") => (Outcome::Interrupted, None),
                    _ => (Outcome::Answered, None),
                };
                gain.end(agent, &at, outcome, failure);
            }
            _ => {}
        }
    }
}

fn take_prompt(agent: &mut HarnessAgent, record: &Value, at: &str, gain: &mut Gain) {
    let id = field(record, "promptId").unwrap_or_else(|| {
        let turn = turn_id(&record["turnId"]).unwrap_or_default();
        format!("{}-{turn}", agent.session_id)
    });
    gain.begin(agent, &id, at);
    let origin = &record["origin"];
    if origin["kind"] != "user" && origin["name"] != "subagent" {
        // Word of a command it left running, a job it set for itself.
        return;
    }
    let text = text_of(&record["input"]);
    let task = text
        .strip_prefix(CONTEXT)
        .and_then(|text| text.split_once(CONTEXT_END))
        .map_or(text.as_str(), |(_, task)| task.trim_start());
    gain.told(agent, at, task);
}

fn take_event(agent: &HarnessAgent, event: &Value, at: &str, gain: &mut Gain) {
    for mut update in shown_updates(event) {
        let text = update["content"]["text"].as_str().unwrap_or_default();
        let step = event["stepUuid"].as_str();
        match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") => gain.said(agent, at, text, step),
            Some("agent_thought_chunk") => gain.thought(agent, at, text, step),
            Some("tool_call") => {
                // The adapter writes the input out as text beside itself.
                let changes: Vec<Value> = blocks(&update["content"])
                    .filter(|block| block["type"] == "diff")
                    .cloned()
                    .collect();
                update["content"] = json!(changes);
                if let Some(title) = title(event) {
                    update["title"] = json!(title);
                }
                gain.push(agent, at, update);
            }
            Some("tool_call_update") => {
                // And what the call came to beside its text.
                if blocks(&update["content"]).next().is_some() {
                    if let Some(fields) = update.as_object_mut() {
                        fields.remove("rawOutput");
                    }
                }
                gain.push(agent, at, update);
            }
            _ => gain.push(agent, at, update),
        }
    }
}

/// What the CLI's adapter calls a call in a chat. The record has only the name
/// of the tool.
fn title(call: &Value) -> Option<String> {
    let args = &call["args"];
    let start_of = |name| {
        let text = field(args, name)?;
        Some(match text.char_indices().nth(50) {
            Some((end, _)) => format!("{}…", &text[..end]),
            None => text,
        })
    };
    Some(match call["name"].as_str()? {
        "Bash" => format!("Running: {}", start_of("command")?),
        "Read" => format!("Reading {}", field(args, "path")?),
        "Write" => format!("Writing {}", field(args, "path")?),
        "Edit" => format!("Editing {}", field(args, "path")?),
        "Glob" => format!("Searching {}", field(args, "pattern")?),
        "Grep" => format!("Searching for '{}'", field(args, "pattern")?),
        "WebSearch" => format!("Searching: {}", start_of("query")?),
        "FetchURL" => format!("Fetching: {}", start_of("url")?),
        "Agent" => format!("Launching an agent: {}", field(args, "description")?),
        _ => return None,
    })
}
