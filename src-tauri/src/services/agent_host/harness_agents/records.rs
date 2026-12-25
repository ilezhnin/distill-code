//! What the followers of all harnesses share: an agent as its harness's
//! records tell of it, and how those records are read.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde_json::Value;

use super::gain::Gain;
use super::{AgentState, HarnessAgent};

/// A line longer than this is passed over rather than held in memory.
const LINE_LIMIT_BYTES: u64 = 64 * 1024 * 1024;
const TITLE_CHARS: usize = 200;

/// What a harness keeps on disk of the agents inside one of its sessions, as
/// far as it has been read.
pub(super) trait Records: std::fmt::Debug + Send {
    /// The agents that have records now, each after the one that started it.
    fn agents(&mut self) -> Vec<FoundAgent>;

    /// Where the agent's own part of its record begins, and when; `None`
    /// while the record does not say yet.
    fn beginning(&mut self, found: &FoundAgent, now: SystemTime) -> Option<(u64, String)>;

    /// Hand `each` the entries of the agent's record from `from` on, with
    /// where each ends, for as long as it answers `true`. Returns where the
    /// last of them ends.
    fn read(
        &self,
        found: &FoundAgent,
        from: u64,
        each: &mut dyn FnMut(&str, u64) -> bool,
    ) -> std::io::Result<u64> {
        read_lines(&found.record, from, each)
    }

    /// Take one entry of the agent's record into its chat.
    fn take(&self, agent: &mut HarnessAgent, entry: &str, gain: &mut Gain);
}

/// An agent that has a record on disk.
#[derive(Debug, Clone)]
pub(super) struct FoundAgent {
    pub id: String,
    pub record: PathBuf,
    /// Where its record ends now, counted the way [`Records::read`] counts.
    pub len: u64,
    /// When its record was last written to.
    pub written: SystemTime,
    pub title: Option<String>,
    pub kind: Option<String>,
    pub tool_call_id: Option<String>,
    pub parent_agent_id: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub run: Option<AgentRun>,
    pub word: Word,
}

impl FoundAgent {
    /// An agent of which nothing is known but its record.
    pub(super) fn new(id: String, record: PathBuf, len: u64, written: SystemTime) -> Self {
        Self {
            id,
            record,
            len,
            written,
            title: None,
            kind: None,
            tool_call_id: None,
            parent_agent_id: None,
            model: None,
            effort: None,
            run: None,
            word: Word::default(),
        }
    }

    pub(super) fn title(&self) -> String {
        let title = self.title.as_ref().or(self.kind.as_ref());
        let title = title.map_or("Agent", String::as_str);
        let line = title.split_whitespace().collect::<Vec<_>>().join(" ");
        line.chars().take(TITLE_CHARS).collect()
    }
}

/// The run of a workflow an agent is part of.
#[derive(Debug, Clone, Default, PartialEq)]
pub(super) struct AgentRun {
    pub id: String,
    pub name: Option<String>,
    pub phase: Option<String>,
    /// The background task that stops the whole run.
    pub task_id: Option<String>,
}

/// What the harness says of how an agent stands, beside the agent's record.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) struct Word {
    /// Whether an agent whose record ends with an answer, or with a failure,
    /// is done. One that may still go on is so only when its harness says.
    pub answer_ends: bool,
    pub failure_ends: bool,
    /// How the agent ended, for one whose record does not say it.
    pub ended: Option<AgentState>,
}

impl Default for Word {
    fn default() -> Self {
        Self {
            answer_ends: true,
            failure_ends: true,
            ended: None,
        }
    }
}

/// `agents` with each one after the agent that started it.
pub(super) fn in_starting_order(mut agents: Vec<FoundAgent>) -> Vec<FoundAgent> {
    let parents: HashMap<String, String> = agents
        .iter()
        .filter_map(|agent| Some((agent.id.clone(), agent.parent_agent_id.clone()?)))
        .collect();
    agents.sort_by_cached_key(|agent| {
        std::iter::successors(Some(&agent.id), |id| parents.get(*id))
            .take(parents.len() + 1)
            .count()
    });
    agents
}

/// Whether `id`, which came from a harness, can only name something inside
/// the folder it is looked for in.
pub(super) fn is_plain_name(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

pub(super) fn entries(dir: &Path) -> Vec<std::fs::DirEntry> {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .collect()
}

pub(super) fn field(value: &Value, key: &str) -> Option<String> {
    value[key]
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

pub(super) fn stat(path: &Path) -> Option<(u64, SystemTime)> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()?))
}

pub(super) fn iso(time: SystemTime) -> String {
    stamp(chrono::DateTime::<chrono::Utc>::from(time))
}

/// `ms` since the epoch as the host writes times.
pub(super) fn iso_ms(ms: i64) -> Option<String> {
    chrono::DateTime::from_timestamp_millis(ms).map(stamp)
}

fn stamp(time: chrono::DateTime<chrono::Utc>) -> String {
    time.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// Read a line of a harness's record; one that is no JSON is reported, since
/// a harness writes whole lines only.
pub(super) fn parse(record: &str, line: &str) -> Option<Value> {
    serde_json::from_str(line)
        .inspect_err(|error| {
            log::warn!("[agent-host] unreadable line in agent record {record}: {error}");
        })
        .ok()
}

/// Read on in the record at `path` from `from`, handing `each` its lines.
/// Returns how far it has been read now; `what` names the record in the log.
pub(super) fn read_on(what: &str, path: &Path, from: u64, mut each: impl FnMut(&str)) -> u64 {
    let read = read_lines(path, from, |line, _| {
        each(line);
        true
    });
    read.unwrap_or_else(|error| {
        log::warn!(
            "[agent-host] could not read {what} {}: {error}",
            path.display()
        );
        from
    })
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
