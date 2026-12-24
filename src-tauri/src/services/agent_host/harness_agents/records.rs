//! Claude Code's records of the agents of a session, on disk.
//!
//! Under `<home>/projects/<project>/<session>/`:
//!
//! - `subagents/agent-<id>.jsonl` is the record of an agent the `Agent` tool
//!   started, and `agent-<id>.meta.json` what the CLI says of it;
//! - `subagents/workflows/<run>/` holds the same two files of each agent of a
//!   `Workflow` run, and the run's `journal.jsonl`;
//! - `workflows/<run>.json` says how the run ended, once it has.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader, ErrorKind, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde_json::{json, Value};

use super::transcript::{text_of, FORK_BOILERPLATE};

/// A line longer than this is passed over rather than held in memory.
const LINE_LIMIT_BYTES: u64 = 64 * 1024 * 1024;
/// How long a fork may take to copy the conversation it begins with.
const FORK_COPY_LIMIT: Duration = Duration::from_secs(60);
const TITLE_CHARS: usize = 200;

/// The folder the CLI keeps for a session under its home. The session's own
/// record, there from its first prompt on, says which project folder it is in.
pub(super) fn session_dir(home: &Path, session_id: &str) -> Option<PathBuf> {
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
pub(super) struct AgentMeta {
    pub kind: Option<String>,
    pub title: Option<String>,
    pub tool_call_id: Option<String>,
    pub parent_agent_id: Option<String>,
    pub effort: Option<String>,
    phase: Option<String>,
    /// It began with a copy of the conversation it was forked from.
    forked: bool,
    /// The CLI's word that the agent answered or failed.
    pub finished: bool,
}

impl AgentMeta {
    fn read(path: &Path) -> Option<Self> {
        let meta: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
        let field = |key: &str| {
            meta[key]
                .as_str()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(str::to_string)
        };
        Some(Self {
            kind: field("agentType"),
            title: field("description").or_else(|| field("name")),
            tool_call_id: field("toolUseId"),
            parent_agent_id: field("parentAgentId"),
            effort: field("effort"),
            phase: field("workflowPhase"),
            forked: meta["isFork"] == json!(true),
            finished: meta["finished"] == json!(true),
        })
    }
}

/// The call that began a workflow run, by the chat's own record.
#[derive(Debug, Clone, Default, PartialEq)]
pub(super) struct RunCall {
    pub tool_call_id: Option<String>,
    pub task_id: Option<String>,
    pub name: Option<String>,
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

/// What a run says of one of its agents.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct AgentRun {
    pub id: String,
    pub call: RunCall,
    label: Option<String>,
    pub phase: Option<String>,
    pub has_result: bool,
    /// How it ended, once the run is over; empty when the run does not say.
    pub ended_as: Option<String>,
}

/// An agent that has a record on disk.
#[derive(Debug, Clone)]
pub(super) struct FoundAgent {
    pub id: String,
    pub record: PathBuf,
    pub len: u64,
    pub modified: SystemTime,
    pub meta: AgentMeta,
    pub run: Option<AgentRun>,
}

impl FoundAgent {
    pub(super) fn title(&self) -> String {
        let label = self.run.as_ref().and_then(|run| run.label.as_ref());
        let title = label
            .or(self.meta.title.as_ref())
            .or(self.meta.kind.as_ref())
            .map_or("Agent", String::as_str);
        let line = title.split_whitespace().collect::<Vec<_>>().join(" ");
        line.chars().take(TITLE_CHARS).collect()
    }

    /// Where the agent's own part of its record begins, and when; `None`
    /// while the record does not say yet.
    pub(super) fn beginning(&self, now: SystemTime) -> Option<(u64, String)> {
        let from = if self.meta.forked {
            match fork_start(&self.record).ok()? {
                Some(from) => from,
                None if self.is_younger_than(FORK_COPY_LIMIT, now) => return None,
                None => {
                    log::warn!(
                        "[agent-host] forked agent record {} does not say where its task begins",
                        self.record.display()
                    );
                    0
                }
            }
        } else {
            0
        };
        let mut started_at = None;
        read_lines(&self.record, from, |line, _| {
            let record: Value = serde_json::from_str(line).unwrap_or_default();
            started_at = Some(
                record["timestamp"]
                    .as_str()
                    .map_or_else(|| iso(self.modified), str::to_string),
            );
            false
        })
        .ok()?;
        started_at.map(|at| (from, at))
    }

    fn is_younger_than(&self, age: Duration, now: SystemTime) -> bool {
        std::fs::metadata(&self.record)
            .and_then(|meta| meta.created())
            .is_ok_and(|created| now.duration_since(created).unwrap_or_default() < age)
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
}

impl SessionRecords {
    /// `dir`: see [`session_dir`].
    pub(super) fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            metas: HashMap::new(),
            runs: BTreeMap::new(),
            calls: HashMap::new(),
            calls_offset: 0,
        }
    }

    /// The agents that have records now, each after the one that started it.
    pub(super) fn agents(&mut self) -> Vec<FoundAgent> {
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
            let (Some((len, modified)), Some(meta)) = (stat(&record), self.meta(&entry.path()))
            else {
                continue;
            };
            found.push(FoundAgent {
                run: run_id.and_then(|run_id| self.agent_run(run_id, id, &meta)),
                id: id.to_string(),
                record,
                len,
                modified,
                meta,
            });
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

    fn agent_run(&self, run_id: &str, agent_id: &str, meta: &AgentMeta) -> Option<AgentRun> {
        let run = self.runs.get(run_id)?;
        let (label, phase) = run.started.get(agent_id).cloned().unwrap_or_default();
        Some(AgentRun {
            id: run_id.to_string(),
            call: self.calls.get(run_id).cloned().unwrap_or_default(),
            label,
            phase: phase.or_else(|| meta.phase.clone()),
            has_result: run.results.contains(agent_id),
            ended_as: run
                .ended
                .as_ref()
                .map(|ended| ended.get(agent_id).cloned().unwrap_or_default()),
        })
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
        let read = read_lines(&record, self.calls_offset, |line, _| {
            if line.contains("\"toolUseResult\"") && line.contains("\"runId\"") {
                let entry: Value = serde_json::from_str(line).unwrap_or_default();
                calls.extend(run_call(&entry));
            }
            true
        });
        match read {
            Ok(offset) => self.calls_offset = offset,
            Err(error) => log::warn!(
                "[agent-host] could not read chat record {}: {error}",
                record.display()
            ),
        }
    }
}

fn entries(dir: &Path) -> Vec<std::fs::DirEntry> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .collect()
}

fn field(value: &Value, key: &str) -> Option<String> {
    value[key].as_str().map(str::to_string)
}

/// `agents` with each one after the agent that started it.
fn in_starting_order(mut agents: Vec<FoundAgent>) -> Vec<FoundAgent> {
    let parents: HashMap<String, String> = agents
        .iter()
        .filter_map(|agent| Some((agent.id.clone(), agent.meta.parent_agent_id.clone()?)))
        .collect();
    agents.sort_by_cached_key(|agent| {
        std::iter::successors(Some(&agent.id), |id| parents.get(*id))
            .take(parents.len() + 1)
            .count()
    });
    agents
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

fn stat(path: &Path) -> Option<(u64, SystemTime)> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()?))
}

/// Hand `each` the complete lines of `path` from byte `from` on, with where
/// each ends, for as long as it answers `true`. Returns where the last of
/// them ends; a line the CLI is still writing is left for the next time.
pub(super) fn read_lines(
    path: &Path,
    from: u64,
    mut each: impl FnMut(&str, u64) -> bool,
) -> std::io::Result<u64> {
    let mut file = std::fs::File::open(path)?;
    file.seek(SeekFrom::Start(from))?;
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let mut end = from;
    let mut bytes = Vec::new();
    loop {
        bytes.clear();
        let read = (&mut reader)
            .take(LINE_LIMIT_BYTES)
            .read_until(b'\n', &mut bytes)? as u64;
        if bytes.last() == Some(&b'\n') {
            end += read;
            if each(String::from_utf8_lossy(&bytes).trim_end(), end) {
                continue;
            }
            return Ok(end);
        }
        if read < LINE_LIMIT_BYTES {
            return Ok(end);
        }
        let Some(rest) = pass_line(&mut reader)? else {
            return Ok(end);
        };
        log::warn!(
            "[agent-host] a line of {} is over {LINE_LIMIT_BYTES} bytes; it is not shown",
            path.display()
        );
        end += read + rest;
    }
}

/// Read on to the end of the line, for its length; `None` when it has none yet.
fn pass_line(reader: &mut impl BufRead) -> std::io::Result<Option<u64>> {
    let mut passed = 0;
    loop {
        let buffer = reader.fill_buf()?;
        if buffer.is_empty() {
            return Ok(None);
        }
        let newline = buffer.iter().position(|byte| *byte == b'\n');
        let used = newline.map_or(buffer.len(), |at| at + 1);
        reader.consume(used);
        passed += used as u64;
        if newline.is_some() {
            return Ok(Some(passed));
        }
    }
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

pub(super) fn iso(time: SystemTime) -> String {
    chrono::DateTime::<chrono::Utc>::from(time).to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
