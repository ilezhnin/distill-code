//! Grok's records of the agents of a session, on disk.
//!
//! Every session has a folder of its own, a chat's as much as an agent's:
//! `<home>/sessions/<working folder>/<session>/`. The `updates.jsonl` in it is
//! what the CLI sent of the session over ACP, its own notices included. The
//! session that starts an agent says so there, says how the agent ended, and
//! names the agents of the workflows it runs.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde_json::{json, Value};

use super::gain::{blocks, text_of, told, Gain};
use super::records::{
    entries, field, is_plain_name, iso, iso_ms, parse, read_lines, read_on, stat, AgentRun,
    FoundAgent, Records,
};
use super::{AgentState, HarnessAgent, Outcome};
use crate::services::agent_host::protocol::now_iso;

/// What every line that says something of agents has in it.
const MARKS: [&str; 5] = [
    "\"subagent_",
    "spawn_subagent",
    STARTED_AGENT,
    "\"workflow",
    "\"Workflow\"",
];
/// Before the id of the agent a call started, in the result of the call.
const STARTED_AGENT: &str = "subagent_id: ";
/// Said of a turn the CLI ended with that word alone.
const RATE_LIMIT: &str = "Grok's rate limit was reached";

/// A session, and how far its record has been read for what it says of agents.
#[derive(Debug)]
struct Session {
    id: String,
    record: PathBuf,
    read: u64,
    /// The calls that start agents and have no result yet.
    starting: HashSet<String>,
}

impl Session {
    fn of(sessions: &Path, id: &str) -> Option<Self> {
        let record = is_plain_name(id)
            .then(|| entries(sessions))?
            .into_iter()
            .map(|folder| folder.path().join(id).join("updates.jsonl"))
            .find(|record| record.is_file())?;
        Some(Self {
            id: id.to_string(),
            record,
            read: 0,
            starting: HashSet::new(),
        })
    }

    /// Read on for what the session says of agents; `by` is the agent whose
    /// session it is.
    fn read(&mut self, by: Option<&str>, told: &mut Told) {
        self.read = read_on("session record", &self.record, self.read, |line| {
            if MARKS.iter().any(|mark| line.contains(mark)) {
                let record: Value = serde_json::from_str(line).unwrap_or_default();
                told.take(
                    &record["params"]["update"],
                    &self.id,
                    by,
                    &mut self.starting,
                );
            }
        });
    }
}

/// An agent, by the notices of the session that started it.
#[derive(Debug)]
struct Agent {
    id: String,
    by: Option<String>,
    kind: Option<String>,
    title: Option<String>,
    model: Option<String>,
    run: Option<String>,
    ended: Option<AgentState>,
    /// Its own session, once it has a record. One that ended without any is
    /// looked for no more.
    session: Option<Session>,
    never_began: bool,
}

/// A run of the `workflow` tool.
#[derive(Debug, Default)]
struct Run {
    call: Option<String>,
    name: Option<String>,
    /// The label and phase of each of its agents.
    agents: HashMap<String, (Option<String>, Option<String>)>,
}

/// What the sessions say of agents.
#[derive(Debug, Default)]
struct Told {
    /// Each after the one that started it.
    agents: Vec<Agent>,
    /// The call that started an agent, by the agent.
    calls: HashMap<String, String>,
    runs: HashMap<String, Run>,
}

impl Told {
    fn take(
        &mut self,
        update: &Value,
        session: &str,
        by: Option<&str>,
        starting: &mut HashSet<String>,
    ) {
        let call = || field(update, "toolCallId");
        match update["sessionUpdate"].as_str() {
            // A session that goes on from another has that one's notices too.
            Some("subagent_spawned") if update["parent_session_id"] == session => {
                let Some(id) = field(update, "child_session_id") else {
                    return;
                };
                if let Some(again) = self.agent(&id) {
                    again.ended = None;
                    return;
                }
                self.agents.push(Agent {
                    id,
                    by: by.map(str::to_string),
                    kind: field(update, "subagent_type"),
                    title: field(update, "description"),
                    model: field(update, "model"),
                    run: field(update, "workflow_run_id"),
                    ended: None,
                    session: None,
                    never_began: false,
                });
            }
            Some("subagent_finished") => {
                let state = match update["status"].as_str() {
                    Some("completed") => AgentState::Completed,
                    Some("cancelled") => AgentState::Stopped,
                    _ => AgentState::Failed,
                };
                let id = field(update, "child_session_id").unwrap_or_default();
                if let Some(agent) = self.agent(&id) {
                    agent.ended = Some(state);
                }
            }
            Some("workflow_updated") => {
                let run = self
                    .runs
                    .entry(field(update, "run_id").unwrap_or_default())
                    .or_default();
                run.name = field(update, "name").or(run.name.take());
                for agent in blocks(&update["agents"]) {
                    if let Some(id) = field(agent, "agent_id") {
                        run.agents
                            .insert(id, (field(agent, "label"), field(agent, "phase")));
                    }
                }
            }
            Some("tool_call")
                if matches!(
                    update["_meta"]["x.ai/tool"]["name"].as_str(),
                    Some("spawn_subagent" | "workflow")
                ) =>
            {
                starting.extend(call());
            }
            Some("tool_call_update")
                if matches!(update["status"].as_str(), Some("completed" | "failed")) =>
            {
                let Some(call) = call().filter(|call| starting.remove(call)) else {
                    return;
                };
                if let Some(run) = field(&update["rawOutput"], "run_id") {
                    // Later calls ask after a run, or stop it.
                    self.runs.entry(run).or_default().call.get_or_insert(call);
                } else if let Some(agent) = started_agent(&update["content"]) {
                    self.calls.insert(agent, call);
                }
            }
            _ => {}
        }
    }

    fn agent(&mut self, id: &str) -> Option<&mut Agent> {
        self.agents.iter_mut().find(|agent| agent.id == id)
    }
}

/// The agent a call started, by the result of the call.
fn started_agent(content: &Value) -> Option<String> {
    blocks(content).find_map(|block| {
        let line = block["content"]["text"]
            .as_str()?
            .lines()
            .find_map(|line| line.strip_prefix(STARTED_AGENT))?;
        Some(line.trim().to_string())
    })
}

/// The agents of a session, as far as the records tell of them.
#[derive(Debug)]
pub(super) struct Sessions {
    sessions: PathBuf,
    root: Session,
    told: Told,
}

impl Sessions {
    pub(super) fn of(home: &Path, session: &str) -> Option<Self> {
        let sessions = home.join("sessions");
        Some(Self {
            root: Session::of(&sessions, session)?,
            sessions,
            told: Told::default(),
        })
    }
}

impl Records for Sessions {
    fn agents(&mut self) -> Vec<FoundAgent> {
        self.root.read(None, &mut self.told);
        let mut next = 0;
        while let Some(agent) = self.told.agents.get_mut(next) {
            if agent.session.is_none() && !agent.never_began {
                agent.session = Session::of(&self.sessions, &agent.id);
                agent.never_began = agent.session.is_none() && agent.ended.is_some();
            }
            if let Some(mut session) = agent.session.take() {
                let id = agent.id.clone();
                session.read(Some(&id), &mut self.told);
                self.told.agents[next].session = Some(session);
            }
            next += 1;
        }
        let Told {
            agents,
            calls,
            runs,
        } = &self.told;
        agents
            .iter()
            .filter_map(|agent| {
                let record = &agent.session.as_ref()?.record;
                let (len, written) = stat(record)?;
                let mut found = FoundAgent::new(agent.id.clone(), record.clone(), len, written);
                found.title.clone_from(&agent.title);
                found.kind.clone_from(&agent.kind);
                found.tool_call_id = calls.get(&agent.id).cloned();
                found.parent_agent_id.clone_from(&agent.by);
                found.model.clone_from(&agent.model);
                found.word.ended = agent.ended;
                if let Some(id) = &agent.run {
                    let run = runs.get(id);
                    let (label, phase) = run
                        .and_then(|run| run.agents.get(&agent.id).cloned())
                        .unwrap_or_default();
                    found.title = label.or(found.title);
                    found.tool_call_id = run.and_then(|run| run.call.clone());
                    found.run = Some(AgentRun {
                        id: id.clone(),
                        name: run.and_then(|run| run.name.clone()),
                        phase,
                        task_id: None,
                    });
                }
                Some(found)
            })
            .collect()
    }

    fn beginning(&mut self, found: &FoundAgent, _now: SystemTime) -> Option<(u64, String)> {
        let mut started_at = None;
        read_lines(&found.record, 0, |line, _| {
            let record: Value = serde_json::from_str(line).unwrap_or_default();
            started_at = Some(when(&record["params"]).unwrap_or_else(|| iso(found.written)));
            false
        })
        .ok()?;
        started_at.map(|at| (0, at))
    }

    fn take(&self, agent: &mut HarnessAgent, line: &str, gain: &mut Gain) {
        let Some(mut record) = parse(&agent.record_path, line) else {
            return;
        };
        let params = &mut record["params"];
        let at = when(params)
            .or_else(|| gain.last_at.clone())
            .unwrap_or_else(now_iso);
        let mut update = params["update"].take();
        let text = || text_of(&json!([update["content"]]));
        match update["sessionUpdate"].as_str() {
            Some("user_message_chunk") => {
                let meta = &update["_meta"];
                gain.model = field(meta, "modelId").or(gain.model.take());
                let message = format!("{}-{}", agent.session_id, meta["promptIndex"]);
                if agent.message_id.as_ref() != Some(&message) {
                    gain.begin(agent, &message, &at);
                }
                match text() {
                    text if text.is_empty() => {
                        gain.push(agent, &at, told(update["content"].take()));
                    }
                    text => gain.told(agent, &at, &text),
                }
                return;
            }
            Some("agent_message_chunk") => gain.said(agent, &at, &text(), None),
            Some("agent_thought_chunk") => gain.thought(agent, &at, &text(), None),
            Some("tool_call" | "tool_call_update" | "plan") => {
                // What a call came to is there twice: in the words the bridge
                // shows, and as the CLI holds it.
                if blocks(&update["content"]).next().is_some() {
                    if let Some(fields) = update.as_object_mut() {
                        fields.remove("rawOutput");
                    }
                }
                gain.push(agent, &at, update);
            }
            Some("turn_completed") => {
                let (outcome, failure) = match update["stop_reason"].as_str() {
                    Some("error") => (Outcome::Failed, field(&update, "agent_result")),
                    Some("rate_limit") => (Outcome::Failed, Some(RATE_LIMIT.to_string())),
                    Some("cancelled") => (Outcome::Interrupted, None),
                    _ => (Outcome::Answered, None),
                };
                gain.end(agent, &at, outcome, failure);
                return;
            }
            _ => return,
        }
        // Whatever it does after an answer begins another one.
        agent.outcome = None;
    }
}

/// When an update was sent.
fn when(params: &Value) -> Option<String> {
    iso_ms(params["_meta"]["agentTimestampMs"].as_i64()?)
}
