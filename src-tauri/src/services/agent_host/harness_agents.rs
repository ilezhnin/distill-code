//! The agents a chat's agent runs inside its own harness.
//!
//! Most harnesses let their agent start agents of its own. They work inside
//! the chat's CLI process, and its bridge names no session for them: the chat
//! showed one card while dozens of agents worked, nobody could open one, and
//! nothing they did was kept (2026-12-24).
//!
//! Each CLI writes such an agent a record of its own. This module finds those
//! records and translates what they say into the updates an ordinary turn
//! leaves ([`records`] is what it asks of a harness; [`claude`], [`codex`],
//! [`grok`], [`antigravity`], [`kimi`] and [`opencode`] answer for theirs),
//! and keeps each agent as a chat of its own under the one that started it
//! ([`store`]). `router/harness_agents.rs` decides when to look and tells the
//! app.

mod antigravity;
mod claude;
mod codex;
mod database;
mod gain;
mod grok;
mod kimi;
mod opencode;
mod records;
mod store;
#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::time::{Duration, SystemTime};

use serde_json::{json, Value};

use super::store::SessionRecord;
use gain::Gain;
use records::{FoundAgent, Records};

/// The most a look reads before it hands over what it has, in bytes.
const PART_BYTES: u64 = 8 * 1024 * 1024;
/// An agent that has written nothing for this long is not at work: no tool
/// call runs that long, and a process that died leaves no word.
const SILENCE_LIMIT: Duration = Duration::from_secs(2 * 60 * 60);

/// Whether the agents chats of `harness` run inside it are followed.
pub(super) fn follows(harness: &str) -> bool {
    matches!(
        harness,
        "claude-acp" | "codex-acp" | "grok-acp" | "antigravity-acp" | "kimi-acp" | "zai-acp"
    )
}

/// A session of a harness that a chat runs in.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct AgentSession {
    pub id: String,
    pub harness: String,
    pub account_id: Option<String>,
    /// Where its CLI keeps its sessions, when that is known.
    pub home: Option<PathBuf>,
}

/// What the CLI keeps of the agents of `session`; `None` while it has nothing
/// on disk of the session.
fn records_of(session: &AgentSession) -> Option<Box<dyn Records>> {
    let (home, id) = (session.home.as_deref()?, session.id.as_str());
    Some(match session.harness.as_str() {
        "claude-acp" => Box::new(claude::SessionRecords::of(home, id)?),
        "codex-acp" => Box::new(codex::Threads::of(home, id)?),
        "grok-acp" => Box::new(grok::Sessions::of(home, id)?),
        "antigravity-acp" => Box::new(antigravity::Conversations::of(home, id)?),
        "kimi-acp" => Box::new(kimi::SessionAgents::of(home, id)?),
        "zai-acp" => Box::new(opencode::Database::of(home, id)?),
        _ => return None,
    })
}

/// How an agent stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum AgentState {
    Running,
    Completed,
    Failed,
    /// Stopped along with the chat or the workflow that ran it.
    Stopped,
    /// The process it worked in ended under it.
    Interrupted,
}

impl AgentState {
    fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Stopped => "stopped",
            Self::Interrupted => "interrupted",
        }
    }
}

/// How an agent's answer to its latest message ended, by its record. While it
/// has not, there is none.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Answered,
    Failed,
    Interrupted,
}

impl Outcome {
    fn as_str(self) -> &'static str {
        match self {
            Self::Answered => "answered",
            Self::Failed => "failed",
            Self::Interrupted => "interrupted",
        }
    }
}

/// An agent as the host keeps it: which chat is its own, where it hangs, and
/// how much of its record that chat holds.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct HarnessAgent {
    pub session_id: String,
    /// The chat whose agent session it runs in.
    pub root_session_id: String,
    /// The chat it hangs under: the root, or the one of the agent that
    /// started it.
    pub parent_session_id: String,
    pub agent_id: String,
    kind: Option<String>,
    /// The call that started it, in its parent's transcript.
    tool_call_id: Option<String>,
    run_id: Option<String>,
    run_name: Option<String>,
    phase: Option<String>,
    /// The background task that stops the whole workflow it is part of.
    task_id: Option<String>,
    pub state: AgentState,
    /// What the provider answered in place of the agent's last answer.
    failure: Option<String>,
    record_path: String,
    record_offset: u64,
    /// The message it answers now.
    message_id: Option<String>,
    outcome: Option<Outcome>,
    started_at: String,
    ended_at: Option<String>,
    /// Its chat was deleted; the record on disk does not bring it back.
    pub removed: bool,
    /// What its translator has to remember of the calls that have no result
    /// yet, by the call. Held in memory only, so nothing may depend on it.
    open_calls: HashMap<String, String>,
}

impl HarnessAgent {
    /// The run its chat shows as going on while the agent works.
    pub(super) fn active_run_id(&self) -> Option<String> {
        let message_id = self.message_id.as_deref()?;
        (self.state == AgentState::Running).then(|| gain::run_id(message_id))
    }

    /// What its harness calls it. An id the harness gives out anew in every
    /// session is kept with the session before it (see `kimi`).
    fn own_id(&self) -> &str {
        self.agent_id.rsplit('/').next().unwrap_or(&self.agent_id)
    }

    /// Why it failed, once it has.
    fn failure(&self) -> Option<&str> {
        self.failure
            .as_deref()
            .filter(|_| self.state == AgentState::Failed)
    }

    /// What the app is told of the agent beside its chat.
    pub(super) fn info(&self) -> Value {
        json!({
            "rootSessionId": self.root_session_id,
            "parentSessionId": self.parent_session_id,
            "agentId": self.own_id(),
            "kind": self.kind,
            "toolCallId": self.tool_call_id,
            "runId": self.run_id,
            "runName": self.run_name,
            "phase": self.phase,
            "taskId": self.task_id,
            "state": self.state.as_str(),
            "failure": self.failure(),
            "startedAt": self.started_at,
            "endedAt": self.ended_at,
        })
    }

    /// Name the agent in the row of its chat. The row of one at work says
    /// nothing of a run, not even that there is none: the app would end the
    /// run it was told of as the chat opened (`load_session`).
    pub(super) fn describe(&self, row: &mut Value) {
        row["_meta"]["harnessAgent"] = self.info();
        if self.state == AgentState::Running {
            if let Some(meta) = row["_meta"].as_object_mut() {
                meta.remove("activeRunId");
            }
        }
    }

    /// Take what its harness knows of it by now: some of it is noted only
    /// after the agent began.
    fn take_word(&mut self, found: &FoundAgent) {
        let keep = |new: &Option<String>, old: &mut Option<String>| {
            if new.is_some() {
                old.clone_from(new);
            }
        };
        keep(&found.tool_call_id, &mut self.tool_call_id);
        if let Some(run) = &found.run {
            keep(&run.name, &mut self.run_name);
            keep(&run.phase, &mut self.phase);
            keep(&run.task_id, &mut self.task_id);
        }
    }
}

/// How an agent stands, by what its record and its harness say and by whether
/// the process it works in is there: `working_since` is when that process
/// took the chat, `None` when there is none.
fn standing(
    found: &FoundAgent,
    outcome: Option<Outcome>,
    working_since: Option<SystemTime>,
    now: SystemTime,
) -> AgentState {
    let silent = now
        .duration_since(found.written)
        .is_ok_and(|silence| silence > SILENCE_LIMIT);
    let alive = working_since.is_some_and(|since| found.written >= since) && !silent;
    let word = found.word;
    match outcome {
        Some(Outcome::Interrupted) => AgentState::Stopped,
        Some(Outcome::Answered) if word.answer_ends || !alive => AgentState::Completed,
        Some(Outcome::Failed) if word.failure_ends || !alive => AgentState::Failed,
        _ => match word.ended {
            Some(state) => state,
            None if alive => AgentState::Running,
            None => AgentState::Interrupted,
        },
    }
}

/// What a look adds to one agent's chat.
#[derive(Debug)]
pub(super) struct Advance {
    /// The agent as it stands after it.
    pub agent: HarnessAgent,
    /// The chat to create, for an agent seen for the first time.
    chat: Option<SessionRecord>,
    gain: Gain,
    /// Whether the app has to be told of the agent: it is new, or something
    /// it is told of it changed.
    pub news: bool,
}

impl Advance {
    /// The new updates of the agent's transcript.
    pub(super) fn events(&self) -> impl Iterator<Item = &Value> {
        self.gain.events.iter().map(|(_, event)| event)
    }
}

/// What the host holds in memory of the agents of one chat between two looks.
#[derive(Debug, Default)]
pub(super) struct Follow {
    /// The session whose records are read.
    session: Option<AgentSession>,
    records: Option<Box<dyn Records>>,
    known: HashMap<String, HarnessAgent>,
    /// How long the record of each agent was at the last look, and when one
    /// was last seen to have grown. The time on the file does not say: Codex
    /// holds a record open, and Windows brings its time up to date as it is
    /// closed.
    grown: HashMap<String, (u64, Option<SystemTime>)>,
}

impl Follow {
    /// Begin a look at the agents the chat `root` runs in `session`. `known`
    /// is every agent of the chat as the store holds it. For `working_since`
    /// see [`standing`].
    pub(super) fn look(
        mut self,
        root: SessionRecord,
        session: Option<AgentSession>,
        known: Vec<HarnessAgent>,
        working_since: Option<SystemTime>,
        now: SystemTime,
    ) -> Look {
        if self.session != session {
            self.session = session;
            self.records = None;
            self.grown.clear();
        }
        if self.records.is_none() {
            self.records = self.session.as_ref().and_then(records_of);
        }
        let mut held = std::mem::take(&mut self.known);
        self.known = known
            .into_iter()
            .map(|mut agent| {
                if let Some(held) = held.remove(&agent.agent_id) {
                    agent.open_calls = held.open_calls;
                }
                (agent.agent_id.clone(), agent)
            })
            .collect();
        let mut found = self
            .records
            .as_mut()
            .map(|records| records.agents())
            .unwrap_or_default();
        for agent in &mut found {
            let (len, grew) = self
                .grown
                .entry(agent.id.clone())
                .or_insert((agent.len, None));
            if *len != agent.len {
                (*len, *grew) = (agent.len, Some(now));
            }
            agent.written = agent.written.max(grew.unwrap_or(agent.written));
        }
        Look {
            follow: self,
            root,
            seen: found.iter().map(|agent| agent.id.clone()).collect(),
            waiting: found.into(),
            working_since,
            now,
            owed: false,
            done: false,
        }
    }

    pub(super) fn at_work(&self) -> bool {
        self.known
            .values()
            .any(|agent| agent.state == AgentState::Running && !agent.removed)
    }
}

/// One look at the agents of a chat, taken a part at a time so that a long
/// history is stored as it is read.
#[derive(Debug)]
pub(super) struct Look {
    follow: Follow,
    root: SessionRecord,
    /// The agents not looked at yet, each after the one that started it.
    waiting: VecDeque<FoundAgent>,
    seen: HashSet<String>,
    working_since: Option<SystemTime>,
    now: SystemTime,
    /// Whether the app is owed word of the first of `waiting`, which was read
    /// in part.
    owed: bool,
    done: bool,
}

/// What reading on in one agent's record came to.
struct Step {
    advance: Option<Advance>,
    bytes: u64,
    /// Whether it was read as far as it is written.
    whole: bool,
}

impl Step {
    const NOTHING: Self = Self {
        advance: None,
        bytes: 0,
        whole: true,
    };
}

impl Look {
    /// What the next agents add to their chats, or `None` once all have been
    /// looked at.
    pub(super) fn next_part(&mut self) -> Option<Vec<Advance>> {
        if self.done {
            return None;
        }
        let mut part = Vec::new();
        let mut budget = PART_BYTES;
        while budget > 0 {
            let Some(found) = self.waiting.pop_front() else {
                part.extend(self.lost());
                self.done = true;
                break;
            };
            let step = self.step(&found, budget);
            budget = budget.saturating_sub(step.bytes);
            part.extend(step.advance);
            if !step.whole {
                self.waiting.push_front(found);
            }
        }
        Some(part)
    }

    /// What is known of the chat's agents now, for the next look.
    pub(super) fn end(self) -> Follow {
        self.follow
    }

    /// Read on in the record of `found`, about `budget` bytes.
    fn step(&mut self, found: &FoundAgent, budget: u64) -> Step {
        let (root, known) = (&self.root, &mut self.follow.known);
        let (Some(session), Some(records)) =
            (&self.follow.session, self.follow.records.as_deref_mut())
        else {
            return Step::NOTHING;
        };
        let before = known.get(&found.id);
        if before.is_some_and(|agent| agent.removed) {
            return Step::NOTHING;
        }
        let agent = match before {
            Some(agent) => Some(agent.clone()),
            None => records
                .beginning(found, self.now)
                .map(|beginning| new_agent(root, found, beginning, known)),
        };
        let Some(mut agent) = agent else {
            return Step::NOTHING;
        };
        let from = agent.record_offset;
        let mut gain = Gain::default();
        let mut bytes = 0;
        let mut whole = true;
        if found.len < from {
            // The CLI only appends. A shorter record is not the one this chat
            // was read from, so it is followed from here on.
            log::warn!(
                "[agent-host] agent record {} shrank from {from} to {}",
                agent.record_path,
                found.len
            );
            agent.record_offset = found.len;
        } else if found.len > from {
            let read = records.read(found, from, &mut |entry, _| {
                bytes += entry.len() as u64;
                records.take(&mut agent, entry, &mut gain);
                // A new agent is kept once it was given a message, however far
                // into its record that is.
                whole = bytes < budget || (before.is_none() && agent.message_id.is_none());
                whole
            });
            match read {
                Ok(end) => agent.record_offset = end,
                Err(error) => {
                    log::warn!(
                        "[agent-host] could not read agent record {}: {error}",
                        agent.record_path
                    );
                    return Step::NOTHING;
                }
            }
        }
        if before.is_none() && agent.message_id.is_none() {
            return Step::NOTHING;
        }
        agent.take_word(found);
        if whole {
            agent.state = standing(found, agent.outcome, self.working_since, self.now);
        }
        if before.map(|agent| agent.state) != Some(agent.state) {
            agent.ended_at = (agent.state != AgentState::Running).then(|| {
                gain.last_at
                    .clone()
                    .unwrap_or_else(|| records::iso(found.written))
            });
            if let (Some(reason), Some(at)) = (agent.failure(), &agent.ended_at) {
                gain.fail(&agent.session_id, at, reason);
            }
        }
        let news = self.owed || before.is_none_or(|before| before.info() != agent.info());
        if !news && gain.events.is_empty() && before == Some(&agent) {
            return Step {
                advance: None,
                bytes,
                whole,
            };
        }
        // An agent read in part is told of once it is known how it stands.
        self.owed = news && !whole;
        let chat = before
            .is_none()
            .then(|| new_chat(root, session, found, &agent, &gain));
        known.insert(found.id.clone(), agent.clone());
        Step {
            advance: Some(Advance {
                agent,
                chat,
                gain,
                news: news && whole,
            }),
            bytes,
            whole,
        }
    }

    /// The agents kept as at work whose records are gone: nothing is left to
    /// say how they ended.
    fn lost(&mut self) -> Vec<Advance> {
        self.follow
            .known
            .values_mut()
            .filter(|agent| {
                agent.state == AgentState::Running
                    && !agent.removed
                    && !self.seen.contains(&agent.agent_id)
            })
            .map(|agent| {
                agent.state = AgentState::Interrupted;
                agent.ended_at = Some(records::iso(self.now));
                Advance {
                    agent: agent.clone(),
                    chat: None,
                    gain: Gain::default(),
                    news: true,
                }
            })
            .collect()
    }
}

/// An agent seen for the first time, before anything of its record is taken.
/// For where it begins see [`Records::beginning`].
fn new_agent(
    root: &SessionRecord,
    found: &FoundAgent,
    (from, started_at): (u64, String),
    known: &HashMap<String, HarnessAgent>,
) -> HarnessAgent {
    let parent = found
        .parent_agent_id
        .as_deref()
        .and_then(|parent| known.get(parent))
        .filter(|parent| !parent.removed);
    HarnessAgent {
        session_id: uuid::Uuid::new_v4().to_string(),
        root_session_id: root.id.clone(),
        parent_session_id: parent.map_or(&root.id, |parent| &parent.session_id).clone(),
        agent_id: found.id.clone(),
        kind: found.kind.clone(),
        tool_call_id: found.tool_call_id.clone(),
        run_id: found.run.as_ref().map(|run| run.id.clone()),
        run_name: None,
        phase: None,
        task_id: None,
        state: AgentState::Running,
        failure: None,
        record_path: found.record.to_string_lossy().into_owned(),
        record_offset: from,
        message_id: None,
        outcome: None,
        started_at,
        ended_at: None,
        removed: false,
        open_calls: HashMap::new(),
    }
}

/// The chat of an agent seen for the first time. The CLI of `session` runs
/// the agent, so its chat has no bridge session of its own.
fn new_chat(
    root: &SessionRecord,
    session: &AgentSession,
    found: &FoundAgent,
    agent: &HarnessAgent,
    gain: &Gain,
) -> SessionRecord {
    let last_at = gain.last_at.as_ref().unwrap_or(&agent.started_at);
    SessionRecord {
        id: agent.session_id.clone(),
        harness: session.harness.clone(),
        account_id: session.account_id.clone(),
        bridge_session_id: None,
        cwd: root.cwd.clone(),
        title: Some(found.title()),
        user_set_name: false,
        project_id: root.project_id.clone(),
        persona_id: None,
        model_id: gain.model.clone().or_else(|| found.model.clone()),
        reasoning_effort: gain.effort.clone().or_else(|| found.effort.clone()),
        fast_mode: None,
        legacy_model_id: None,
        hidden: root.hidden,
        created_at: agent.started_at.clone(),
        updated_at: last_at.clone(),
        last_message_at: Some(last_at.clone()),
        archived_at: None,
        // A chat without a message is not listed.
        message_count: gain.messages.max(1),
        last_snippet: gain.snippet.clone(),
        snapshot: None,
    }
}
