//! Claude Code's records of the agents of a session, on disk.
//!
//! Under `<home>/projects/<project>/<session>/`:
//!
//! - `subagents/agent-<id>.jsonl` is the record of an agent the `Agent` tool
//!   started, and `agent-<id>.meta.json` what the CLI says of it;
//! - `subagents/workflows/<run>/` holds the same two files of each agent of a
//!   `Workflow` run, and the run's `journal.jsonl`;
//! - `workflows/<run>.json` says how the run ended, once it has.

mod transcript;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde_json::{json, Value};

use super::gain::{text_of, Gain};
use super::records::{
    entries, field, in_starting_order, iso, read_lines, read_on, stat, AgentRun, FoundAgent,
    Records, Word,
};
use super::{AgentState, HarnessAgent};
use transcript::FORK_BOILERPLATE;

/// How long a fork may take to copy the conversation it begins with.
const FORK_COPY_LIMIT: Duration = Duration::from_secs(60);

/// The folder the CLI keeps for a session under its home. The session's own
/// record, there from its first prompt on, says which project folder it is in.
fn session_dir(home: &Path, session_id: &str) -> Option<PathBuf> {
    uuid::Uuid::parse_str(session_id).ok()?;
    let record = format!("{session_id}.jsonl");
    std::fs::read_dir(home.join("projects"))
        .ok()?
        .flatten()
        .map(|project| project.path())
        .find(|project| project.join(&record).is_file())
        .map(|project| project.join(session_id))
}

/// What the CLI says of an agent beside its record.
#[derive(Debug, Clone, Default, PartialEq)]
struct AgentMeta {
    kind: Option<String>,
    title: Option<String>,
    tool_call_id: Option<String>,
    parent_agent_id: Option<String>,
    effort: Option<String>,
    phase: Option<String>,
    /// It began with a copy of the conversation it was forked from.
    forked: bool,
    /// The CLI's word that the agent answered or failed.
    finished: bool,
}

impl AgentMeta {
    fn read(path: &Path) -> Option<Self> {
        let meta: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
        Some(Self {
            kind: field(&meta, "agentType"),
            title: field(&meta, "description").or_else(|| field(&meta, "name")),
            tool_call_id: field(&meta, "toolUseId"),
            parent_agent_id: field(&meta, "parentAgentId"),
            effort: field(&meta, "effort"),
            phase: field(&meta, "workflowPhase"),
            forked: meta["isFork"] == json!(true),
            finished: meta["finished"] == json!(true),
        })
    }
}

/// The call that began a workflow run, by the chat's own record.
#[derive(Debug, Clone, Default)]
struct RunCall {
    tool_call_id: Option<String>,
    task_id: Option<String>,
    name: Option<String>,
}

/// A run of the `Workflow` tool, as far as it has been read.
#[derive(Debug, Default)]
struct Run {
    journal_offset: u64,
    /// The label and phase of each agent it started.
    started: HashMap<String, (Option<String>, Option<String>)>,
    /// The agents whose result it has.
    results: HashSet<String>,
    /// How each agent ended, once the run is over.
    ended: Option<HashMap<String, String>>,
}

impl Run {
    /// What the run says of how its agent `id` stands. It notes nothing for
    /// one the provider refused, and an agent asked for data answers with a
    /// call, not in words.
    fn word(&self, id: &str) -> Word {
        let ended = if self.results.contains(id) {
            Some(AgentState::Completed)
        } else {
            self.ended
                .as_ref()
                .map(|ended| match ended.get(id).map(String::as_str) {
                    Some("done") => AgentState::Completed,
                    Some("error" | "failed") => AgentState::Failed,
                    _ => AgentState::Stopped,
                })
        };
        Word {
            answer_ends: ended.is_some(),
            failure_ends: true,
            ended,
        }
    }
}

/// Everything a session keeps on disk about its agents, as far as it has been
/// read.
#[derive(Debug)]
pub(super) struct SessionRecords {
    dir: PathBuf,
    metas: HashMap<PathBuf, (u64, SystemTime, AgentMeta)>,
    runs: BTreeMap<String, Run>,
    /// The calls that began the runs, by the run, and how far the chat's own
    /// record has been read for them.
    calls: HashMap<String, RunCall>,
    calls_offset: u64,
    /// The agents that are forks.
    forks: HashSet<String>,
}

impl SessionRecords {
    pub(super) fn of(home: &Path, session: &str) -> Option<Self> {
        Some(Self {
            dir: session_dir(home, session)?,
            metas: HashMap::new(),
            runs: BTreeMap::new(),
            calls: HashMap::new(),
            calls_offset: 0,
            forks: HashSet::new(),
        })
    }

    fn agents_in(&mut self, dir: &Path, run_id: Option<&str>) -> Vec<FoundAgent> {
        let mut found = Vec::new();
        for entry in entries(dir) {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let Some(id) = name
                .strip_prefix("agent-")
                .and_then(|name| name.strip_suffix(".meta.json"))
            else {
                continue;
            };
            let record = dir.join(format!("agent-{id}.jsonl"));
            let (Some((len, written)), Some(meta)) = (stat(&record), self.meta(&entry.path()))
            else {
                continue;
            };
            if meta.forked {
                self.forks.insert(id.to_string());
            }
            let mut agent = FoundAgent::new(id.to_string(), record, len, written);
            agent.title = meta.title;
            agent.kind = meta.kind;
            agent.tool_call_id = meta.tool_call_id;
            agent.parent_agent_id = meta.parent_agent_id;
            agent.effort = meta.effort;
            match run_id.and_then(|run_id| Some((run_id, self.runs.get(run_id)?))) {
                Some((run_id, run)) => {
                    let call = self.calls.get(run_id).cloned().unwrap_or_default();
                    let (label, phase) = run.started.get(id).cloned().unwrap_or_default();
                    agent.title = label.or(agent.title);
                    agent.tool_call_id = call.tool_call_id.or(agent.tool_call_id);
                    agent.word = run.word(id);
                    agent.run = Some(AgentRun {
                        id: run_id.to_string(),
                        name: call.name,
                        phase: phase.or(meta.phase),
                        task_id: call.task_id,
                    });
                }
                None => {
                    agent.word.answer_ends = meta.finished;
                    agent.word.failure_ends = meta.finished;
                }
            }
            found.push(agent);
        }
        found
    }

    /// The note beside an agent's record, read again when it changed. One the
    /// CLI is just writing stands as it was before.
    fn meta(&mut self, path: &Path) -> Option<AgentMeta> {
        let (len, modified) = stat(path)?;
        let known = self.metas.get(path);
        if let Some((_, _, meta)) = known.filter(|(known_len, known_modified, _)| {
            (*known_len, *known_modified) == (len, modified)
        }) {
            return Some(meta.clone());
        }
        let Some(meta) = AgentMeta::read(path) else {
            return known.map(|(_, _, meta)| meta.clone());
        };
        self.metas
            .insert(path.to_path_buf(), (len, modified, meta.clone()));
        Some(meta)
    }

    fn read_run(&mut self, id: &str, dir: &Path) {
        let run = self.runs.entry(id.to_string()).or_default();
        let journal = dir.join("journal.jsonl");
        let (started, results) = (&mut run.started, &mut run.results);
        let read = read_lines(&journal, run.journal_offset, |line, _| {
            let entry: Value = serde_json::from_str(line).unwrap_or_default();
            if let Some(agent_id) = entry["agentId"].as_str() {
                match entry["type"].as_str() {
                    Some("started") => {
                        let names = (field(&entry, "label"), field(&entry, "phase"));
                        started.insert(agent_id.to_string(), names);
                    }
                    Some("result") => {
                        results.insert(agent_id.to_string());
                    }
                    _ => {}
                }
            }
            true
        });
        match read {
            Ok(offset) => run.journal_offset = offset,
            // The run's folder is there a moment before its journal.
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => log::warn!(
                "[agent-host] could not read workflow journal {}: {error}",
                journal.display()
            ),
        }
        if run.ended.is_none() {
            let end = self.dir.join("workflows").join(format!("{id}.json"));
            if let Some(end) = std::fs::read(end)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            {
                run.ended = Some(ended_agents(&end));
            }
        }
    }

    /// Read on in the chat's own record for the calls that began its runs.
    fn read_calls(&mut self) {
        let record = self.dir.with_extension("jsonl");
        let calls = &mut self.calls;
        self.calls_offset = read_on("chat record", &record, self.calls_offset, |line| {
            if line.contains("\"toolUseResult\"") && line.contains("\"runId\"") {
                let entry: Value = serde_json::from_str(line).unwrap_or_default();
                calls.extend(run_call(&entry));
            }
        });
    }
}

impl Records for SessionRecords {
    fn agents(&mut self) -> Vec<FoundAgent> {
        let subagents = self.dir.join("subagents");
        let mut found = self.agents_in(&subagents, None);
        let runs = entries(&subagents.join("workflows"));
        if !runs.is_empty() {
            self.read_calls();
        }
        for entry in runs {
            let (id, dir) = (entry.file_name(), entry.path());
            let id = id.to_string_lossy();
            if dir.is_dir() {
                self.read_run(&id, &dir);
                found.extend(self.agents_in(&dir, Some(&id)));
            }
        }
        in_starting_order(found)
    }

    fn beginning(&mut self, found: &FoundAgent, now: SystemTime) -> Option<(u64, String)> {
        let from = if self.forks.contains(&found.id) {
            match fork_start(&found.record).ok()? {
                Some(from) => from,
                None if is_younger_than(&found.record, FORK_COPY_LIMIT, now) => return None,
                None => {
                    log::warn!(
                        "[agent-host] forked agent record {} does not say where its task begins",
                        found.record.display()
                    );
                    0
                }
            }
        } else {
            0
        };
        let mut started_at = None;
        read_lines(&found.record, from, |line, _| {
            let record: Value = serde_json::from_str(line).unwrap_or_default();
            started_at = Some(field(&record, "timestamp").unwrap_or_else(|| iso(found.written)));
            false
        })
        .ok()?;
        started_at.map(|at| (from, at))
    }

    fn take(&self, agent: &mut HarnessAgent, entry: &str, gain: &mut Gain) {
        transcript::take(agent, entry, gain);
    }
}

fn is_younger_than(record: &Path, age: Duration, now: SystemTime) -> bool {
    std::fs::metadata(record)
        .and_then(|meta| meta.created())
        .is_ok_and(|created| now.duration_since(created).unwrap_or_default() < age)
}

/// How the end file of a run says each of its agents ended.
fn ended_agents(end: &Value) -> HashMap<String, String> {
    end["workflowProgress"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|entry| entry["type"] == "workflow_agent")
        .filter_map(|entry| {
            let state = field(entry, "state").unwrap_or_default();
            Some((field(entry, "agentId")?, state))
        })
        .collect()
}

/// The run a call of the `Workflow` tool began, when `entry` is its result.
fn run_call(entry: &Value) -> Option<(String, RunCall)> {
    let result = &entry["toolUseResult"];
    let call = RunCall {
        tool_call_id: entry["message"]["content"]
            .as_array()
            .into_iter()
            .flatten()
            .find_map(|block| field(block, "tool_use_id")),
        task_id: field(result, "taskId"),
        name: field(result, "workflowName"),
    };
    Some((field(result, "runId")?, call))
}

/// Where a forked agent's own part of its record begins: at the message that
/// gives it its task. The conversation before it may hold the same of a fork
/// it was forked from, so the last one counts.
fn fork_start(record: &Path) -> std::io::Result<Option<u64>> {
    let (mut start, mut line_start) = (None, 0);
    read_lines(record, 0, |line, end| {
        if line.contains(FORK_BOILERPLATE) {
            let entry: Value = serde_json::from_str(line).unwrap_or_default();
            if entry["type"] == "user"
                && text_of(&entry["message"]["content"]).starts_with(FORK_BOILERPLATE)
            {
                start = Some(line_start);
            }
        }
        line_start = end;
        true
    })?;
    Ok(start)
}
