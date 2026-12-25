//! OpenCode's records of the agents of a session. Z.ai chats run in it.
//!
//! It keeps every session in one database, `<home>/data/opencode/opencode.db`.
//! An agent is a session with a parent, and the record of a session is its
//! `event` rows: every state each part of a message went through.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde_json::{json, Value};
use sqlx::sqlite::SqliteRow;
use sqlx::Row;

use super::database;
use super::gain::{text_content, Gain};
use super::records::{field, iso_ms, parse, FoundAgent, Records};
use super::{HarnessAgent, Outcome};
use crate::services::agent_host::protocol::now_iso;

/// The sessions under the one bound to it, each with how many events it has.
const AGENTS: &str = "WITH RECURSIVE under(id, depth) AS (SELECT id, 1 FROM session WHERE parent_id = ? UNION SELECT s.id, under.depth + 1 FROM session s JOIN under ON s.parent_id = under.id) SELECT s.id, s.parent_id, s.title, s.agent, s.model, s.time_created, s.time_updated, e.seq + 1 AS events FROM under JOIN session s ON s.id = under.id JOIN event_sequence e ON e.aggregate_id = s.id ORDER BY under.depth, s.time_created";
/// The calls that started agents in the sessions bound to it.
const CALLS: &str = "SELECT json_extract(data, '$.callID') AS call, json_extract(data, '$.state.metadata.sessionId') AS agent FROM part WHERE session_id IN (SELECT value FROM json_each(?)) AND json_extract(data, '$.tool') = 'task' AND agent IS NOT NULL";
/// Events are read a page at a time: one may hold a whole file.
const EVENTS: &str = "SELECT seq, type, data FROM event WHERE aggregate_id = ? AND seq >= CAST(? AS INTEGER) ORDER BY seq LIMIT 50";

/// The agents of a session, as far as the database tells of them.
#[derive(Debug)]
pub(super) struct Database {
    path: PathBuf,
    root: String,
    /// The call that started an agent, by the agent.
    calls: HashMap<String, String>,
    /// What the last look found, for one the database does not answer.
    found: Vec<FoundAgent>,
}

impl Database {
    pub(super) fn of(home: &Path, session: &str) -> Option<Self> {
        let path = home.join("data/opencode/opencode.db");
        path.is_file().then(|| Self {
            path,
            root: session.to_string(),
            calls: HashMap::new(),
            found: Vec::new(),
        })
    }

    fn find(&mut self) -> Result<(), sqlx::Error> {
        let mut found = database::rows(&self.path, AGENTS, &[&self.root])?
            .iter()
            .map(|row| self.agent(row))
            .collect::<Result<Vec<_>, _>>()?;
        let nameless: HashSet<&str> = found
            .iter()
            .filter(|agent| !self.calls.contains_key(&agent.id))
            .map(|agent| agent.parent_agent_id.as_deref().unwrap_or(&self.root))
            .collect();
        if !nameless.is_empty() {
            for row in database::rows(&self.path, CALLS, &[&json!(nameless).to_string()])? {
                self.calls
                    .insert(row.try_get("agent")?, row.try_get("call")?);
            }
        }
        for agent in &mut found {
            agent.tool_call_id = self.calls.get(&agent.id).cloned();
        }
        self.found = found;
        Ok(())
    }

    fn agent(&self, row: &SqliteRow) -> Result<FoundAgent, sqlx::Error> {
        let updated: i64 = row.try_get("time_updated")?;
        let events: i64 = row.try_get("events")?;
        let mut found = FoundAgent::new(
            row.try_get("id")?,
            self.path.clone(),
            events.unsigned_abs(),
            SystemTime::UNIX_EPOCH + Duration::from_millis(updated.unsigned_abs()),
        );
        found.kind = row.try_get("agent")?;
        let title: String = row.try_get("title")?;
        let kind = found.kind.as_deref().unwrap_or_default();
        found.title = title
            .strip_suffix(&format!(" (@{kind} subagent)"))
            .map(str::to_string)
            .or(Some(title));
        let parent: Option<String> = row.try_get("parent_id")?;
        found.parent_agent_id = parent.filter(|parent| *parent != self.root);
        let model: Option<String> = row.try_get("model")?;
        let model: Value = serde_json::from_str(&model.unwrap_or_default()).unwrap_or_default();
        found.model = model_id(&model["providerID"], &model["id"]);
        found.effort = field(&model, "variant");
        Ok(found)
    }
}

impl Records for Database {
    fn agents(&mut self) -> Vec<FoundAgent> {
        if let Err(error) = self.find() {
            log::warn!(
                "[agent-host] could not look for agents in {}: {error}",
                self.path.display()
            );
        }
        self.found.clone()
    }

    fn beginning(&mut self, found: &FoundAgent, _now: SystemTime) -> Option<(u64, String)> {
        let mut created = None;
        self.read(found, 0, &mut |event, _| {
            let event: Value = serde_json::from_str(event).unwrap_or_default();
            created = event["data"]["info"]["time"]["created"].as_i64();
            false
        })
        .ok()?;
        Some((0, iso_ms(created?)?))
    }

    /// The place of an event in its session is its number.
    fn read(
        &self,
        found: &FoundAgent,
        from: u64,
        each: &mut dyn FnMut(&str, u64) -> bool,
    ) -> std::io::Result<u64> {
        let mut end = from;
        loop {
            let page = database::rows(&self.path, EVENTS, &[&found.id, &end.to_string()])
                .map_err(std::io::Error::other)?;
            if page.is_empty() {
                return Ok(end);
            }
            for row in page {
                let seq: i64 = row.try_get("seq").map_err(std::io::Error::other)?;
                let kind: &str = row.try_get("type").map_err(std::io::Error::other)?;
                let data: &str = row.try_get("data").map_err(std::io::Error::other)?;
                end = seq.unsigned_abs() + 1;
                let event = format!(r#"{{"type":{},"data":{data}}}"#, json!(kind));
                if !each(&event, end) {
                    return Ok(end);
                }
            }
        }
    }

    fn take(&self, agent: &mut HarnessAgent, event: &str, gain: &mut Gain) {
        // What happened to the session itself.
        if event.starts_with(r#"{"type":"session."#) {
            return;
        }
        let Some(event) = parse(&agent.record_path, event) else {
            return;
        };
        let data = &event["data"];
        let when = |ms: &Value, gain: &Gain| {
            ms.as_i64()
                .and_then(iso_ms)
                .or_else(|| gain.last_at.clone())
                .unwrap_or_else(now_iso)
        };
        // The names carry a version: `message.updated.1`.
        let kind = event["type"].as_str().unwrap_or_default();
        if kind.starts_with("message.updated") {
            let info = &data["info"];
            let time = &info["time"];
            if info["role"] == "user" {
                // A message is written again once it has a summary. Ids ascend.
                let id = info["id"].as_str();
                if let Some(id) = id.filter(|id| agent.message_id.as_deref() < Some(id)) {
                    gain.begin(agent, id, &when(&time["created"], gain));
                }
                return;
            }
            gain.model = model_id(&info["providerID"], &info["modelID"]).or(gain.model.take());
            gain.effort = field(info, "variant").or(gain.effort.take());
            if time["completed"].is_null() {
                return;
            }
            let error = &info["error"];
            let (outcome, failure) = match error["name"].as_str() {
                None if info["finish"] == "tool-calls" => return,
                None => (Outcome::Answered, None),
                Some("MessageAbortedError") => (Outcome::Interrupted, None),
                Some(name) => {
                    let reason = field(&error["data"], "message");
                    (Outcome::Failed, reason.or(Some(name.to_string())))
                }
            };
            gain.end(agent, &when(&time["completed"], gain), outcome, failure);
        } else if kind.starts_with("message.part.updated") {
            let at = when(&data["time"], gain);
            take_part(agent, &data["part"], &at, gain);
        }
    }
}

fn model_id(provider: &Value, model: &Value) -> Option<String> {
    Some(format!("{}/{}", provider.as_str()?, model.as_str()?))
}

fn take_part(agent: &mut HarnessAgent, part: &Value, at: &str, gain: &mut Gain) {
    let id = part["id"].as_str();
    let text = part["text"].as_str().unwrap_or_default();
    let whole = !part["time"]["end"].is_null();
    match part["type"].as_str() {
        // What the CLI adds to a message for the model alone.
        Some("text") if part["synthetic"] == true => {}
        Some("text") if part["messageID"].as_str() == agent.message_id.as_deref() => {
            gain.told(agent, at, text);
        }
        Some("text") if whole => gain.said(agent, at, text, id),
        Some("reasoning") if whole => gain.thought(agent, at, text, id),
        Some("tool") => {
            if let Some(update) = tool(agent, part) {
                gain.push(agent, at, update);
            }
        }
        _ => {}
    }
}

/// A state of a call, as OpenCode's bridge shows it; `None` for one that only
/// brings more of the output so far.
fn tool(agent: &mut HarnessAgent, part: &Value) -> Option<Value> {
    let (id, name) = (part["callID"].as_str()?, part["tool"].as_str()?);
    let state = &part["state"];
    let input = &state["input"];
    let path = field(input, "filePath");
    let mut update = match state["status"].as_str()? {
        "pending" => {
            return Some(json!({
                "sessionUpdate": "tool_call",
                "toolCallId": id,
                "title": name,
                "kind": tool_kind(name),
                "status": "pending",
                "rawInput": {},
            }))
        }
        "running" => {
            let shown = agent.open_calls.insert(id.to_string(), name.to_string());
            if shown.is_some() {
                return None;
            }
            let title = field(
                input,
                if name == "bash" {
                    "command"
                } else {
                    "description"
                },
            );
            let mut update = json!({ "status": "in_progress", "rawInput": input });
            if let Some(title) = title {
                update["title"] = json!(title);
            }
            if let Some(path) = path {
                update["locations"] = json!([{ "path": path }]);
            }
            update
        }
        "completed" => {
            agent.open_calls.remove(id);
            let mut content = vec![text_content(state["output"].as_str().unwrap_or_default())];
            let new = match name {
                "write" => &input["content"],
                "edit" => &input["newString"],
                _ => &Value::Null,
            };
            if new.is_string() {
                content.push(json!({
                    "type": "diff", "path": path, "oldText": input["oldString"], "newText": new,
                }));
            }
            let mut update = json!({ "status": "completed", "content": content });
            if let Some(title) = field(state, "title") {
                update["title"] = json!(title);
            }
            update
        }
        _ => {
            agent.open_calls.remove(id);
            let reason = state["error"].as_str().unwrap_or_default();
            json!({ "status": "failed", "content": [text_content(reason)] })
        }
    };
    update["sessionUpdate"] = json!("tool_call_update");
    update["toolCallId"] = json!(id);
    Some(update)
}

fn tool_kind(name: &str) -> &'static str {
    match name {
        "bash" => "execute",
        "edit" | "write" | "patch" => "edit",
        "glob" | "grep" => "search",
        "read" | "list" => "read",
        "webfetch" => "fetch",
        "task" => "think",
        _ => "other",
    }
}
