//! SQLite-backed persistence for the agent host: session records, the
//! append-only session event log used for history replay, a small key/value
//! store for defaults and preferences, and the MCP server configuration.

use futures_util::TryStreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Row, SqlitePool};
use std::path::Path;

use super::execution::{ExecutionDispatch, OwnedEvent, OwnedEventPage, OwnedSessionRequest};
use super::protocol::now_iso;

pub(super) const SNIPPET_CHARS: usize = 200;

const MAX_PAGE_TERMINAL_HEAD_BYTES: usize = 64 * 1024;
const MAX_PAGE_TERMINAL_TAIL_BYTES: usize = 192 * 1024;
const MAX_PAGE_TERMINAL_OUTPUT_BYTES: usize =
    MAX_PAGE_TERMINAL_HEAD_BYTES + MAX_PAGE_TERMINAL_TAIL_BYTES;

pub(super) fn message_snippet(text: &str) -> Option<String> {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        None
    } else {
        Some(collapsed.chars().take(SNIPPET_CHARS).collect())
    }
}

pub(super) fn parse_transcript_chunk(
    event: &Value,
) -> Option<(&'static str, Option<String>, Option<String>, String)> {
    let update = event.get("update")?;
    let role = match update.get("sessionUpdate").and_then(Value::as_str) {
        Some("user_message_chunk") => "user",
        Some("agent_message_chunk") => "assistant",
        _ => return None,
    };
    let text = update
        .get("content")
        .filter(|content| content.get("type").and_then(Value::as_str) == Some("text"))
        .and_then(|content| content.get("text"))
        .and_then(Value::as_str)?;
    let meta = update.get("_meta").and_then(|meta| meta.get("distill"));
    let own_id = match role {
        "assistant" => meta.and_then(|meta| meta.get("assistantMessageId")),
        _ => None,
    };
    let message_id = own_id
        .or_else(|| meta.and_then(|meta| meta.get("messageId")))
        .and_then(Value::as_str)
        .map(str::to_string);
    let created = meta
        .and_then(|meta| meta.get("created"))
        .and_then(Value::as_str)
        .map(str::to_string);
    Some((role, message_id, created, text.to_string()))
}

/// Bound per-tool streamed terminal output inside one `history_page` snapshot so
/// a command that printed tens of megabytes of stdout cannot produce a 35+ MB
/// WebSocket/JSON.parse stall every time the chat is hydrated. Stored rows in
/// `session_events` remain untouched.
fn cap_page_terminal_outputs(mut rows: Vec<String>) -> Vec<String> {
    let approx_terminal_bytes: usize = rows
        .iter()
        .filter(|row| row.contains("\"terminal_output"))
        .map(String::len)
        .sum();
    if approx_terminal_bytes <= MAX_PAGE_TERMINAL_OUTPUT_BYTES {
        return rows;
    }

    let mut by_call: std::collections::HashMap<String, (String, Vec<(usize, usize)>)> =
        std::collections::HashMap::new();
    for (idx, row) in rows.iter().enumerate() {
        if !row.contains("\"terminal_output") {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(row) else {
            continue;
        };
        let Some(update) = value.get("update").and_then(Value::as_object) else {
            continue;
        };
        if update.get("sessionUpdate").and_then(Value::as_str) != Some("tool_call_update") {
            continue;
        }
        if update
            .keys()
            .any(|key| !matches!(key.as_str(), "sessionUpdate" | "toolCallId" | "_meta"))
        {
            continue;
        }
        let Some(call_id) = update.get("toolCallId").and_then(Value::as_str) else {
            continue;
        };
        let Some(meta) = update.get("_meta").and_then(Value::as_object) else {
            continue;
        };
        if meta.keys().any(|key| {
            !matches!(
                key.as_str(),
                "distill" | "terminal_output" | "terminal_output_delta"
            )
        }) {
            continue;
        }
        let data_len = meta
            .get("terminal_output_delta")
            .or_else(|| meta.get("terminal_output"))
            .and_then(|out| out.get("data"))
            .and_then(Value::as_str)
            .map(str::len);
        let Some(data_len) = data_len else {
            continue;
        };
        let session_id = value
            .get("sessionId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        by_call
            .entry(call_id.to_string())
            .or_insert_with(|| (session_id, Vec::new()))
            .1
            .push((idx, data_len));
    }

    let mut dropped_any = false;
    for (call_id, (session_id, chunks)) in by_call {
        let total_bytes: usize = chunks.iter().map(|(_, len)| *len).sum();
        if total_bytes <= MAX_PAGE_TERMINAL_OUTPUT_BYTES || chunks.len() <= 2 {
            continue;
        }
        let mut head_bytes = 0usize;
        let mut head_count = 0usize;
        for &(_, len) in &chunks {
            head_bytes += len;
            head_count += 1;
            if head_bytes >= MAX_PAGE_TERMINAL_HEAD_BYTES {
                break;
            }
        }
        let mut tail_bytes = 0usize;
        let mut tail_start = chunks.len();
        while tail_start > head_count {
            let len = chunks[tail_start - 1].1;
            tail_bytes += len;
            tail_start -= 1;
            if tail_bytes >= MAX_PAGE_TERMINAL_TAIL_BYTES {
                break;
            }
        }
        if head_count >= tail_start {
            continue;
        }
        let omitted_bytes: usize = chunks[head_count..tail_start]
            .iter()
            .map(|(_, len)| *len)
            .sum();
        let marker_idx = chunks[head_count].0;
        rows[marker_idx] = serde_json::json!({
            "sessionId": session_id,
            "update": {
                "sessionUpdate": "tool_call_update",
                "toolCallId": call_id,
                "_meta": {
                    "terminal_output_delta": {
                        "data": format!("\n… [{omitted_bytes} bytes of terminal output omitted in history preview] …\n"),
                        "terminal_id": call_id,
                    }
                }
            }
        })
        .to_string();
        for &(drop_idx, _) in &chunks[head_count + 1..tail_start] {
            rows[drop_idx].clear();
            dropped_any = true;
        }
    }
    if dropped_any {
        rows.retain(|row| !row.is_empty());
    }
    rows
}

// Ownership can grow from one probe to thousands of rows between planner
// maintenance runs. Its unique key must remain a lookup even with stale stats.
/// One part of the visible session list, most recent activity first. The
/// argument is `NULL` for chats that are not archived and `NOT NULL` for the
/// archive.
#[cfg(test)]
macro_rules! session_list_sql {
    ($archived_at_is:literal) => {
        concat!(
            "SELECT s.*, o.policy_json AS execution_policy_json, o.owner_purpose AS execution_owner_purpose FROM sessions s INDEXED BY sessions_visible_activity LEFT JOIN session_execution_owners o INDEXED BY sqlite_autoindex_session_execution_owners_1 ON o.session_id = s.id WHERE s.hidden = 0 AND s.archived_at IS ",
            $archived_at_is,
            " ORDER BY s.updated_at DESC, s.created_at DESC LIMIT ? OFFSET ?"
        )
    };
}

/// Summary projection for [`SessionStore::list_session_page`]: omits
/// `s.snapshot_json` (tens of megabytes of bridge config overflow pages across
/// thousands of sessions) because `session/list` only exposes scalar columns
/// plus the dedicated `session_execution_owners` binding.
macro_rules! session_list_page_sql {
    ($archived_at_is:literal) => {
        concat!(
            "SELECT s.id, s.harness, s.account_id, s.bridge_session_id, s.cwd, s.title, s.user_set_name, s.project_id, s.persona_id, s.model_id, s.reasoning_effort, s.fast_mode, s.legacy_model_id, s.hidden, s.created_at, s.updated_at, s.last_message_at, s.archived_at, s.message_count, s.last_snippet, NULL AS snapshot_json, o.policy_json AS execution_policy_json, o.owner_purpose AS execution_owner_purpose FROM sessions s INDEXED BY sessions_visible_activity LEFT JOIN session_execution_owners o INDEXED BY sqlite_autoindex_session_execution_owners_1 ON o.session_id = s.id WHERE s.hidden = 0 AND s.archived_at IS ",
            $archived_at_is,
            " ORDER BY s.updated_at DESC, s.created_at DESC LIMIT ? OFFSET ?"
        )
    };
}

/// Which part of the visible session list a page is read from.
///
/// The list is two lists end to end: every chat that is not archived, then
/// the archive. A chat stays reachable until it is archived, so the first part
/// has to be readable in full without paging through an archive that only
/// grows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionListPart {
    Active,
    Archived,
}

/// Where a page of the session list starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SessionListPosition {
    pub part: SessionListPart,
    pub offset: i64,
}

impl SessionListPosition {
    /// The top of the list: the most recently active chat that is not archived.
    pub const START: Self = Self {
        part: SessionListPart::Active,
        offset: 0,
    };

    /// Reads a cursor an earlier page handed out; `None` for any other text.
    pub fn from_cursor(cursor: &str) -> Option<Self> {
        let (part, offset) = cursor.split_once(':')?;
        let part = match part {
            "active" => SessionListPart::Active,
            "archived" => SessionListPart::Archived,
            _ => return None,
        };
        let offset = offset.parse::<i64>().ok().filter(|offset| *offset >= 0)?;
        Some(Self { part, offset })
    }

    pub fn cursor(self) -> String {
        let part = match self.part {
            SessionListPart::Active => "active",
            SessionListPart::Archived => "archived",
        };
        format!("{part}:{}", self.offset)
    }
}

/// One page of the session list.
#[derive(Debug)]
pub struct SessionListPage {
    pub sessions: Vec<SessionRecord>,
    /// Where the next page starts; `None` once the archive is read to its end.
    pub next_cursor: Option<String>,
    /// Whether every chat that is not archived is on this page or an earlier
    /// one, so a reader that wants only those can stop here.
    pub active_complete: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionRecord {
    pub id: String,
    pub harness: String,
    #[serde(default)]
    pub account_id: Option<String>,
    pub bridge_session_id: Option<String>,
    pub cwd: String,
    pub title: Option<String>,
    pub user_set_name: bool,
    pub project_id: Option<String>,
    pub persona_id: Option<String>,
    pub model_id: Option<String>,
    /// The effort value the harness acknowledged, in its own vocabulary
    /// (`xhigh`, `default`, `ultra`). `None` means nobody has chosen one.
    pub reasoning_effort: Option<String>,
    /// Whether the harness acknowledged fast mode. `None` where the model has
    /// no fast toggle, or nobody has touched it.
    pub fast_mode: Option<bool>,
    /// The model id this session was stored under before the effort was split
    /// out of it (`gpt-5.6-sol[xhigh]`); `None` for a session that never
    /// carried one.
    pub legacy_model_id: Option<String>,
    pub hidden: bool,
    pub created_at: String,
    pub updated_at: String,
    pub last_message_at: Option<String>,
    pub archived_at: Option<String>,
    pub message_count: i64,
    pub last_snippet: Option<String>,
    pub snapshot: Option<Value>,
}

/// The session-list fields a prompt's [`SessionStore::touch`] overwrites, read
/// before the prompt is recorded so that a prompt the bridge then rejects can
/// be taken back out of the list as well as out of the event log.
#[derive(Debug, Clone)]
pub struct SessionTouchUndo {
    pub updated_at: String,
    pub last_message_at: Option<String>,
    pub last_snippet: Option<String>,
    pub message_count: i64,
}

#[derive(Debug, Clone)]
pub struct McpServerRecord {
    pub config_key: String,
    pub config: Value,
    pub enabled: bool,
}

/// Whose message an edit names: the ids of a prompt and of its reply live in
/// different stamps, so the side has to be said along with the id.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum MessageSide {
    User,
    Assistant,
}

#[derive(Debug, Clone, Copy)]
pub enum ForkBoundary {
    BeforeSecond(i64),
    ThroughEvent(i64),
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub events: Vec<Box<serde_json::value::RawValue>>,
    pub older_cursor: Option<i64>,
    pub high_water_event_id: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReconciledMessageUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_tokens: u64,
    pub cache_write_tokens: u64,
    pub turns: u64,
    pub elapsed_ms: u64,
    pub last_event_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReconciledSessionCost {
    pub amount: f64,
    pub currency: Option<String>,
    pub provider_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReconciledSessionUsage {
    pub session_id: String,
    pub message_usage: Option<ReconciledMessageUsage>,
    pub latest_cost: Option<ReconciledSessionCost>,
}

/// What rewriting a message's text did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MessageRewrite {
    /// How many stored chunks carried the text being edited. The first now
    /// holds the whole new text and the rest are gone; zero when no chunk
    /// answered to the id or the message had no text to edit, in which case
    /// nothing was written.
    pub chunks: usize,
    /// Whether the message is the last one with text in the log — the one
    /// the session's list snippet was taken from.
    pub was_last: bool,
}

/// One piece of a message an edit or a removal names, the same on the host
/// and in the renderer (`messageParts.ts`): the n-th run of text chunks, the
/// n-th run of thought chunks, or a tool call by its id. Runs are counted
/// over what the transcript shows, so a tool call's progress record — which
/// changes the step in place — and a prompt block the user never saw are
/// transparent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MessagePart {
    Text(usize),
    Reasoning(usize),
    Tool(String),
}

impl MessagePart {
    /// The part named on the wire: `{ kind: "text" | "reasoning", ordinal }`
    /// or `{ kind: "tool", toolCallId }`.
    pub fn from_json(value: &Value) -> Option<Self> {
        let ordinal = || value.get("ordinal")?.as_u64().map(|n| n as usize);
        match value.get("kind")?.as_str()? {
            "text" => ordinal().map(Self::Text),
            "reasoning" => ordinal().map(Self::Reasoning),
            "tool" => value
                .get("toolCallId")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(|id| Self::Tool(id.to_string())),
            _ => None,
        }
    }
}

/// What taking a part out of a message did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MessageRemoval {
    /// How many stored updates the part was made of, all gone now; zero when
    /// the message holds no such part, in which case nothing was written.
    pub removed: usize,
    /// Whether the part held the last text in the log — the text the
    /// session's list snippet was taken from.
    pub was_last: bool,
    /// When it did: the text the log ends on now, as the transcript shows it
    /// (the last run of text chunks of one message), for the new snippet.
    pub last_text: Option<String>,
}

/// A stored update of the message being edited, with what it is in the
/// transcript and, for a tool call and its progress, the call's id.
struct OwnUpdate {
    row: i64,
    event: Value,
    piece: Piece,
    tool_call_id: Option<String>,
}

/// What a stored update of a message is in the transcript, by the renderer's
/// rules: text the user sees, a step (a tool call or reasoning), a companion
/// block (an image, an app), or nothing at all — a tool call's progress, which
/// changes the step in place, or a prompt block the user never saw (a skill's
/// or persona's instructions, addressed to the agent alone).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Piece {
    Text,
    Tool,
    Reasoning,
    Companion,
    Silent,
}

/// The message a stored update belongs to on the renderer's side, by the
/// rules the renderer names messages with, live and on replay
/// (`acpReplayMetadata.ts`). A reply is named by the `assistantMessageId` the
/// host stamped on it, before the `messageId` an agent puts on its own
/// chunks: an agent numbers its provider's messages, several to a turn and
/// only on text and thoughts, so a reply named after them had one id while
/// it streamed and another once its chat was read again. Without the host's
/// name a reply goes by its chunk's own id, and history recorded before
/// replies had ids of their own by the prompt's id under the `:reply` suffix
/// the renderer derives. A prompt goes by its chunk's own `messageId`, else
/// the one the host stamped. A prompt is its user chunks, a reply its agent
/// chunks, thoughts and tool calls; any other update belongs to no message.
fn renderer_identity(update: &Value) -> Option<(MessageSide, String)> {
    let side = match update.get("sessionUpdate").and_then(Value::as_str)? {
        "user_message_chunk" => MessageSide::User,
        "agent_message_chunk" | "agent_thought_chunk" | "tool_call" | "tool_call_update" => {
            MessageSide::Assistant
        }
        _ => return None,
    };
    let own = update.get("messageId").and_then(Value::as_str);
    let stamped = |key: &str| {
        update
            .pointer("/_meta/distill")
            .and_then(|meta| meta.get(key))
            .and_then(Value::as_str)
    };
    let id = match side {
        MessageSide::User => own.or_else(|| stamped("messageId"))?.to_string(),
        MessageSide::Assistant => match stamped("assistantMessageId").or(own) {
            Some(id) => id.to_string(),
            None => format!("{}:reply", stamped("messageId")?),
        },
    };
    Some((side, id))
}

/// Whether a stored update belongs to the message the renderer calls
/// `message_id` on `side` (see `renderer_identity`).
fn belongs_to(update: &Value, side: MessageSide, message_id: &str) -> bool {
    renderer_identity(update).is_some_and(|(own_side, id)| own_side == side && id == message_id)
}

/// The message's own updates in log order, and the row of every update in
/// the log that shows text, whichever message it belongs to.
fn collect_own(
    events: &[(i64, Value)],
    side: MessageSide,
    message_id: &str,
) -> (Vec<OwnUpdate>, Vec<i64>) {
    let mut own = Vec::new();
    let mut text_rows = Vec::new();
    for (row, event) in events {
        let Some(update) = event.get("update") else {
            continue;
        };
        if carries_text(update) {
            text_rows.push(*row);
        }
        if belongs_to(update, side, message_id) {
            let tool_call_id = match update.get("sessionUpdate").and_then(Value::as_str) {
                Some("tool_call" | "tool_call_update") => update
                    .get("toolCallId")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                _ => None,
            };
            own.push(OwnUpdate {
                row: *row,
                event: event.clone(),
                piece: piece_of(update),
                tool_call_id,
            });
        }
    }
    (own, text_rows)
}

/// The runs of `kind` (text or reasoning) among the message's own updates,
/// as indexes into `own`, counted the way `messageParts.ts` counts blocks: a
/// run ends at a step or a companion block of the message, and a tool call's
/// progress record is transparent.
fn runs_of(own: &[OwnUpdate], kind: Piece) -> Vec<Vec<usize>> {
    let mut runs: Vec<Vec<usize>> = Vec::new();
    let mut last: Option<Piece> = None;
    for (index, update) in own.iter().enumerate() {
        if update.piece == Piece::Silent {
            continue;
        }
        if update.piece == kind {
            if last != Some(kind) {
                runs.push(Vec::new());
            }
            if let Some(run) = runs.last_mut() {
                run.push(index);
            }
        }
        last = Some(update.piece);
    }
    runs
}

/// The message's own updates a part is made of, as indexes into `own`: the
/// n-th run of text or thought chunks, or a tool call with every progress
/// record of it. Empty when the message holds no such part.
fn part_updates(own: &[OwnUpdate], part: &MessagePart) -> Vec<usize> {
    match part {
        MessagePart::Tool(id) => own
            .iter()
            .enumerate()
            .filter(|(_, update)| update.tool_call_id.as_deref() == Some(id.as_str()))
            .map(|(index, _)| index)
            .collect(),
        MessagePart::Text(n) => runs_of(own, Piece::Text)
            .get(*n)
            .cloned()
            .unwrap_or_default(),
        MessagePart::Reasoning(n) => runs_of(own, Piece::Reasoning)
            .get(*n)
            .cloned()
            .unwrap_or_default(),
    }
}

/// The text the log ends on, as the transcript shows it: the last run of
/// text chunks of one message, joined. What the session's list snippet is
/// taken from once a removal took the old last word away.
fn last_text_run<'a>(events: impl Iterator<Item = &'a Value>) -> Option<String> {
    let mut current: Option<((MessageSide, String), String)> = None;
    let mut settled: Option<String> = None;
    for event in events {
        let Some(update) = event.get("update") else {
            continue;
        };
        let Some(identity) = renderer_identity(update) else {
            continue;
        };
        match piece_of(update) {
            Piece::Silent => {}
            Piece::Text => {
                let text = update["content"]["text"].as_str().unwrap_or_default();
                match current.as_mut() {
                    Some((owner, run)) if *owner == identity => run.push_str(text),
                    _ => {
                        if let Some((_, run)) = current.take() {
                            settled = Some(run);
                        }
                        current = Some((identity, text.to_string()));
                    }
                }
            }
            _ => {
                if let Some((_, run)) = current.take() {
                    settled = Some(run);
                }
            }
        }
    }
    current
        .map(|(_, run)| run)
        .or(settled)
        .filter(|text| !text.trim().is_empty())
}

fn piece_of(update: &Value) -> Piece {
    // The activity row has no editable text or conversation snippet.
    if update["_meta"]["distill"]["pluginActivity"].is_string() {
        return Piece::Silent;
    }
    let content = &update["content"];
    let is_text = content.get("type").and_then(Value::as_str) == Some("text");
    match update.get("sessionUpdate").and_then(Value::as_str) {
        Some("user_message_chunk") if is_text && shown_to_user(content) => Piece::Text,
        Some("agent_message_chunk") if is_text => Piece::Text,
        Some("agent_message_chunk") => Piece::Companion,
        Some("agent_thought_chunk") => Piece::Reasoning,
        Some("tool_call") => Piece::Tool,
        _ => Piece::Silent,
    }
}

/// Which of a message's pieces an edit replaces: the text the transcript
/// shows as one, which the composer takes over whole (`editMessage.ts` keeps
/// the same rule for the transcript on screen).
///
/// - A prompt: every text block the user saw.
/// - A reply that did work (tool calls, reasoning): its answer — the run of
///   text after the last step, which the transcript shows as the answer
///   bubble below the steps. The text between steps stays with the steps.
///   Reasoning and companion blocks trailing the answer do not hide it; a
///   reply that ended on a step has no answer and nothing to edit.
/// - A reply without work: every text block.
fn editable_text(pieces: &[Piece], side: MessageSide) -> Vec<usize> {
    let texts = |range: std::ops::Range<usize>| {
        range
            .filter(|index| pieces[*index] == Piece::Text)
            .collect::<Vec<_>>()
    };
    let did_work = pieces
        .iter()
        .any(|piece| matches!(piece, Piece::Tool | Piece::Reasoning));
    if side == MessageSide::User || !did_work {
        return texts(0..pieces.len());
    }
    let mut end = pieces.len();
    while end > 0
        && matches!(
            pieces[end - 1],
            Piece::Reasoning | Piece::Companion | Piece::Silent
        )
    {
        end -= 1;
    }
    if end == 0 || pieces[end - 1] != Piece::Text {
        return Vec::new();
    }
    let mut start = end - 1;
    while start > 0 && matches!(pieces[start - 1], Piece::Text | Piece::Silent) {
        start -= 1;
    }
    texts(start..end)
}

/// Whether the renderer shows a prompt block as the user's words: one with no
/// audience, or one addressed to the user among others.
fn shown_to_user(content: &Value) -> bool {
    content
        .pointer("/annotations/audience")
        .and_then(Value::as_array)
        .map(|audience| audience.is_empty() || audience.iter().any(|entry| entry == "user"))
        .unwrap_or(true)
}

/// Whether a stored update contributes text to the transcript — what decides
/// which message the session's snippet was taken from.
fn carries_text(update: &Value) -> bool {
    let content = &update["content"];
    let is_text = content.get("type").and_then(Value::as_str) == Some("text");
    match update.get("sessionUpdate").and_then(Value::as_str) {
        Some("user_message_chunk") => is_text && shown_to_user(content),
        Some("agent_message_chunk") => is_text,
        _ => false,
    }
}

/// `kv` scope of the host's own bookkeeping.
const KV_HOST: &str = "host";
/// Progress of the one-time pass that stores existing history in its replay
/// form (`SessionStore::compact_history`); the version is bumped when the
/// compaction rules change enough to want another pass.
const HISTORY_COMPACTION_KEY: &str = "history_compaction";
const HISTORY_COMPACTION_VERSION: u64 = 1;
/// A VACUUM rewrites the whole file and returns only the freed pages; it
/// is worth that for a pass that freed at least this much, or a tenth of
/// what it read once that tenth is itself a real amount: a small file is
/// cheap to keep as it is.
const VACUUM_WORTH_BYTES: usize = 256 * 1024 * 1024;
const VACUUM_SHARE_FLOOR_BYTES: usize = 64 * 1024 * 1024;
/// History deleted since the last VACUUM (finished benchmark sessions), as
/// `{"bytes": n}`. New history reuses the space; once the count reaches
/// [`VACUUM_WORTH_BYTES`], `flock-history compact` gives it back to the
/// file system the way it does after a compaction pass.
const FREED_HISTORY_KEY: &str = "freed_history";
/// What the write-ahead log file may keep on disk once its pages are in the
/// database (see [`SessionStore::open`]). A burst of streaming turns stays
/// below it, so the file is not cut and grown again turn after turn.
const WAL_SIZE_LIMIT_BYTES: u64 = 64 * 1024 * 1024;
/// How far back from a session's newest event its last usage report is
/// looked for (see [`SessionStore::latest_context_usage`]). A turn reports
/// usage as it goes, so the report sits near the end; the bound is for a
/// harness that reports none.
const CONTEXT_USAGE_TAIL_EVENTS: i64 = 2000;
/// How many of those reports are read to find both figures.
const CONTEXT_USAGE_TAIL_UPDATES: i64 = 16;

/// A session's context window as its harness last reported it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ContextUsage {
    /// Tokens in the window.
    pub used: i64,
    /// The window's size, when the harness has said.
    pub size: Option<i64>,
}

/// A session owner row that belongs to a benchmark and that the host has no
/// further use for: no turn of it is reserved, running or of unknown outcome,
/// and no task output or executor receipt reads it. `o` is the owner row.
const SETTLED_BENCHMARK_OWNER: &str = "o.owner_purpose = 'benchmark' \
    AND NOT EXISTS (SELECT 1 FROM execution_dispatches d WHERE d.session_id = o.session_id AND d.phase <> 'terminal') \
    AND NOT EXISTS (SELECT 1 FROM task_terminal_outputs t WHERE t.session_id = o.session_id) \
    AND NOT EXISTS (SELECT 1 FROM executor_receipts r WHERE r.session_id = o.session_id)";

/// A settled benchmark session (see
/// [`SessionStore::settled_benchmark_sessions`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BenchmarkSessionEntry {
    pub session_id: String,
    pub owner_id: String,
    /// When it last changed: its last turn record, else its last message,
    /// else its own last update (RFC 3339).
    pub last_activity: String,
}

/// Events one transaction of a purge removes. The chat of a long turn holds
/// over a hundred thousand: removed in one transaction (11-18: 131 489
/// events, 92 MB), they kept the one writer longer than the others wait for
/// it, and the turns that settled meanwhile lost their records to "database
/// is locked".
const PURGE_EVENTS: i64 = if cfg!(test) { 2 } else { 2_000 };

/// What a purge of benchmark sessions removed.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PurgeStats {
    pub sessions: usize,
    pub events: usize,
    pub bytes: usize,
}

impl PurgeStats {
    pub fn add(&mut self, other: &Self) {
        self.sessions += other.sessions;
        self.events += other.events;
        self.bytes += other.bytes;
    }
}

/// What a history compaction read and what it left.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompactionStats {
    pub rows_before: usize,
    pub rows_after: usize,
    pub bytes_before: usize,
    pub bytes_after: usize,
}

impl CompactionStats {
    pub fn add(&mut self, other: &Self) {
        self.rows_before += other.rows_before;
        self.rows_after += other.rows_after;
        self.bytes_before += other.bytes_before;
        self.bytes_after += other.bytes_after;
    }

    /// What the pass freed.
    pub fn freed_bytes(&self) -> usize {
        self.bytes_before.saturating_sub(self.bytes_after)
    }

    /// Whether rewriting the file pays for itself: a VACUUM copies the whole
    /// database (6.7 GB took four minutes on 2026-10-25) to give back the
    /// freed pages, so only a pass that freed a good share of it asks for one.
    pub fn vacuum_worthwhile(&self) -> bool {
        let freed = self.freed_bytes();
        freed >= VACUUM_WORTH_BYTES
            || (freed >= VACUUM_SHARE_FLOOR_BYTES && freed.saturating_mul(10) >= self.bytes_before)
    }
}

/// How many rows one compaction transaction reads (see
/// [`SessionStore::compact_events`]). SQLite's write lock is held for the
/// read, the rewrite and the re-insert of these rows, and every other
/// chat's history write waits for it: at a pessimistic half millisecond a
/// row (JSON parsed, the prompt index evaluated on delete and insert) a
/// window holds it for about 64 ms. One streamed message longer than this
/// is still read whole, since splitting it would store it differently.
const COMPACTION_WINDOW_ROWS: i64 = 128;

/// The pause after a compaction window that rewrote rows, long enough for a
/// writer sleeping in SQLite's busy handler to wake and take the lock.
const COMPACTION_WINDOW_PAUSE: std::time::Duration = std::time::Duration::from_millis(30);

/// What one window of a compaction did.
#[derive(Default)]
struct CompactedWindow {
    stats: CompactionStats,
    /// Where the next window starts; `None` once the range is done.
    next: Option<i64>,
    /// Whether the window rewrote rows (and so held the lock for a while).
    wrote: bool,
}

#[derive(Clone)]
pub struct SessionStore {
    pub(super) pool: SqlitePool,
}

fn db_error(context: &str, error: sqlx::Error) -> String {
    format!("{context}: {error}")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ArchiveObservation {
    pub created_at: String,
    pub updated_at: String,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    pub last_message_at: Option<String>,
    pub message_count: i64,
    pub event_cursor: i64,
}

impl SessionStore {
    /// Sidebar transitions must share the transaction domain of session writes.
    pub(crate) fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    pub async fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("failed to create agent host data dir: {error}"))?;
        }
        let options = SqliteConnectOptions::new()
            .filename(db_path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            // A successful save must survive a power loss. Streaming writes
            // are batched by the host, so each batch pays for one WAL sync.
            .synchronous(SqliteSynchronous::Full)
            .foreign_keys(true)
            // Parallel benchmark sessions and streaming chats share one writer.
            // A slow WAL sync must delay a session insert, not fail it as
            // "database is locked" after the 5 s default. Matches the
            // benchmark store.
            .busy_timeout(std::time::Duration::from_secs(10))
            // SQLite keeps a write-ahead log at the largest size it reached
            // and writes over it. With a limit it cuts the file back itself,
            // on the first commit after the log starts over, so no one has to
            // hold the write lock for a truncating checkpoint.
            .pragma("journal_size_limit", WAL_SIZE_LIMIT_BYTES.to_string());
        // A connection whose transaction SQLite rolled back by itself never
        // reaches the next writer (see `pool_guard`).
        let pool = crate::services::benchmarks::store::pool_guard::guard_transactions(
            SqlitePoolOptions::new().max_connections(4),
            "agent host",
        )
        .connect_with(options)
        .await
        .map_err(|error| db_error("failed to open agent host database", error))?;
        sqlx::migrate!("./migrations_agent_host")
            .run(&pool)
            .await
            .map_err(|error| format!("failed to migrate agent host database: {error}"))?;
        crate::services::plugin_host::sidebar_chats::initialize(&pool).await?;
        // Best effort planner maintenance; never rewrite or compact history.
        let _ = sqlx::query("PRAGMA optimize").execute(&pool).await;
        Ok(Self { pool })
    }

    pub(super) fn row_to_session(row: &sqlx::sqlite::SqliteRow) -> SessionRecord {
        let snapshot: Option<String> = row.get("snapshot_json");
        let snapshot = snapshot
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .map(|mut snapshot| {
                // Ownership comes only from its dedicated host table, never from
                // native metadata or a copied/forked snapshot.
                if let Some(meta) = snapshot.get_mut("_meta").and_then(Value::as_object_mut) {
                    meta.remove("executionOwner");
                }
                snapshot
            });
        SessionRecord {
            id: row.get("id"),
            harness: row.get("harness"),
            account_id: row.get("account_id"),
            bridge_session_id: row.get("bridge_session_id"),
            cwd: row.get("cwd"),
            title: row.get("title"),
            user_set_name: row.get::<i64, _>("user_set_name") != 0,
            project_id: row.get("project_id"),
            persona_id: row.get("persona_id"),
            model_id: row.get("model_id"),
            reasoning_effort: row.get("reasoning_effort"),
            fast_mode: row.get::<Option<i64>, _>("fast_mode").map(|fast| fast != 0),
            legacy_model_id: row.get("legacy_model_id"),
            hidden: row.get::<i64, _>("hidden") != 0,
            created_at: row.get("created_at"),
            updated_at: row.get("updated_at"),
            last_message_at: row.get("last_message_at"),
            archived_at: row.get("archived_at"),
            message_count: row.get("message_count"),
            last_snippet: row.get("last_snippet"),
            snapshot,
        }
    }

    fn row_to_owned_session(row: &sqlx::sqlite::SqliteRow) -> Result<SessionRecord, String> {
        let mut record = Self::row_to_session(row);
        let policy: Option<String> = row.get("execution_policy_json");
        if let Some(policy) = policy {
            let owner: OwnedSessionRequest = serde_json::from_str(&policy)
                .map_err(|error| format!("invalid execution policy: {error}"))?;
            let purpose: String = row.get("execution_owner_purpose");
            if !matches!(purpose.as_str(), "benchmark" | "task") {
                return Err("invalid execution owner purpose".into());
            }
            let snapshot = record.snapshot.get_or_insert_with(|| serde_json::json!({}));
            if !snapshot.is_object() {
                *snapshot = serde_json::json!({});
            }
            if !snapshot["_meta"].is_object() {
                snapshot["_meta"] = serde_json::json!({});
            }
            snapshot["_meta"]["executionOwner"] =
                serde_json::json!({"kind":purpose,"id":owner.owner_id});
        }
        Ok(record)
    }

    pub async fn insert_session(&self, record: &SessionRecord) -> Result<(), String> {
        Self::insert_session_query(record)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to insert session", error))?;
        Ok(())
    }

    /// Insert a session together with its pre-built history in one
    /// transaction (legacy import). `events` carry their own `created_at`.
    pub async fn import_session(
        &self,
        record: &SessionRecord,
        events: &[(String, Value)],
    ) -> Result<(), String> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| db_error("failed to start import transaction", error))?;
        Self::insert_session_query(record)
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to insert imported session", error))?;
        for (created_at, payload) in events {
            sqlx::query(
                "INSERT INTO session_events (session_id, created_at, payload_json) VALUES (?, ?, ?)",
            )
            .bind(&record.id)
            .bind(created_at)
            .bind(payload.to_string())
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to insert imported event", error))?;
        }
        tx.commit()
            .await
            .map_err(|error| db_error("failed to commit import", error))?;
        Ok(())
    }

    pub(super) fn insert_session_query(
        record: &SessionRecord,
    ) -> sqlx::query::Query<'_, sqlx::Sqlite, sqlx::sqlite::SqliteArguments<'_>> {
        let snapshot = record.snapshot.as_ref().map(|value| value.to_string());
        sqlx::query(
            "INSERT INTO sessions (id, harness, account_id, bridge_session_id, cwd, title, user_set_name, project_id, persona_id, model_id, reasoning_effort, fast_mode, legacy_model_id, hidden, created_at, updated_at, last_message_at, archived_at, message_count, last_snippet, snapshot_json) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&record.id)
        .bind(&record.harness)
        .bind(&record.account_id)
        .bind(&record.bridge_session_id)
        .bind(&record.cwd)
        .bind(&record.title)
        .bind(record.user_set_name as i64)
        .bind(&record.project_id)
        .bind(&record.persona_id)
        .bind(&record.model_id)
        .bind(&record.reasoning_effort)
        .bind(record.fast_mode.map(|fast| fast as i64))
        .bind(&record.legacy_model_id)
        .bind(record.hidden as i64)
        .bind(&record.created_at)
        .bind(&record.updated_at)
        .bind(&record.last_message_at)
        .bind(&record.archived_at)
        .bind(record.message_count)
        .bind(&record.last_snippet)
        .bind(snapshot)
    }

    pub async fn get_session(&self, id: &str) -> Result<Option<SessionRecord>, String> {
        let row = sqlx::query("SELECT s.*, o.policy_json AS execution_policy_json, o.owner_purpose AS execution_owner_purpose FROM sessions s LEFT JOIN session_execution_owners o ON o.session_id = s.id WHERE s.id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .map_err(|error| db_error("failed to read session", error))?;
        row.as_ref().map(Self::row_to_owned_session).transpose()
    }

    pub async fn insert_owned_session(
        &self,
        record: &SessionRecord,
        owner: &OwnedSessionRequest,
        policy_hash: &str,
    ) -> Result<(), String> {
        self.insert_owned_session_for_purpose(record, owner, policy_hash, "benchmark")
            .await
    }

    pub(crate) async fn insert_owned_session_for_purpose(
        &self,
        record: &SessionRecord,
        owner: &OwnedSessionRequest,
        policy_hash: &str,
        purpose: &str,
    ) -> Result<(), String> {
        if !matches!(purpose, "benchmark" | "task") {
            return Err("invalid execution owner purpose".into());
        }
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| db_error("begin owned session", e))?;
        Self::insert_session_query(record)
            .execute(&mut *tx)
            .await
            .map_err(|e| db_error("insert owned session", e))?;
        sqlx::query("INSERT INTO session_execution_owners(session_id,owner_kind,owner_id,policy_json,policy_hash,owner_purpose) VALUES (?,'benchmark',?,?,?,?)")
            .bind(&record.id).bind(&owner.owner_id).bind(serde_json::to_string(owner).map_err(|e| e.to_string())?).bind(policy_hash)
            .bind(purpose)
            .execute(&mut *tx).await.map_err(|e| db_error("insert execution owner", e))?;
        tx.commit()
            .await
            .map_err(|e| db_error("commit owned session", e))
    }

    pub async fn owned_session_purpose(&self, id: &str) -> Result<Option<String>, String> {
        sqlx::query_scalar("SELECT owner_purpose FROM session_execution_owners WHERE session_id=?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| db_error("read owner purpose", e))
    }

    pub async fn execution_owner(
        &self,
        session_id: &str,
    ) -> Result<Option<(OwnedSessionRequest, String)>, String> {
        let row = sqlx::query(
            "SELECT policy_json,policy_hash FROM session_execution_owners WHERE session_id=?",
        )
        .bind(session_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| db_error("read execution owner", e))?;
        row.map(|row| {
            Ok((
                serde_json::from_str(&row.get::<String, _>("policy_json"))
                    .map_err(|e| format!("invalid execution policy: {e}"))?,
                row.get("policy_hash"),
            ))
        })
        .transpose()
    }

    pub async fn owned_session_id(&self, owner_id: &str) -> Result<Option<String>, String> {
        sqlx::query_scalar("SELECT session_id FROM session_execution_owners WHERE owner_id=?")
            .bind(owner_id)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| db_error("read owner session", e))
    }
    /// The common native dispatch-to-turn-result clock. Artifact collection
    /// and orchestration overhead stay in the separate wall latency metrics.
    pub async fn execution_elapsed_ms(&self, key: &str) -> Result<u64, String> {
        let row =
            sqlx::query("SELECT outcome_json,phase FROM execution_dispatches WHERE request_key=?")
                .bind(key)
                .fetch_one(&self.pool)
                .await
                .map_err(|e| db_error("read dispatch duration", e))?;
        if row.get::<String, _>("phase") != "terminal" {
            return Err("dispatch_uncertain: native result is not terminal".into());
        }
        let outcome: Value = serde_json::from_str(&row.get::<String, _>("outcome_json"))
            .map_err(|e| e.to_string())?;
        outcome
            .pointer("/result/nativeExecutionMs")
            .or_else(|| outcome.pointer("/error/nativeExecutionMs"))
            .and_then(Value::as_u64)
            .ok_or_else(|| {
                "evidence_missing: native execution clock is absent from this legacy result".into()
            })
    }
    pub async fn execution_clock_now(&self, key: &str) -> Result<u64, String> {
        let created: String =
            sqlx::query_scalar("SELECT created_at FROM execution_dispatches WHERE request_key=?")
                .bind(key)
                .fetch_one(&self.pool)
                .await
                .map_err(|e| db_error("read native execution clock", e))?;
        let started = chrono::DateTime::parse_from_rfc3339(&created).map_err(|e| e.to_string())?;
        let finished =
            chrono::DateTime::parse_from_rfc3339(&now_iso()).map_err(|e| e.to_string())?;
        Ok((finished - started).num_milliseconds().max(0) as u64)
    }

    pub async fn reserve_dispatch(
        &self,
        dispatch: &ExecutionDispatch,
        prompt_hash: &str,
    ) -> Result<bool, String> {
        let now = now_iso();
        let result = sqlx::query("INSERT INTO execution_dispatches(request_key,session_id,prompt_hash,run_id,user_message_id,phase,created_at,updated_at) VALUES (?,?,?,?,?,'reserved',?,?) ON CONFLICT DO NOTHING")
            .bind(&dispatch.request_key).bind(&dispatch.session_id).bind(prompt_hash).bind(&dispatch.run_id).bind(&dispatch.user_message_id).bind(&now).bind(&now)
            .execute(&self.pool).await.map_err(|e| db_error("reserve execution dispatch", e))?;
        if result.rows_affected() == 0 {
            let row = sqlx::query(
                "SELECT session_id,prompt_hash FROM execution_dispatches WHERE request_key=?",
            )
            .bind(&dispatch.request_key)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| db_error("validate duplicate dispatch", e))?;
            if row.as_ref().is_none_or(|row| {
                row.get::<String, _>("session_id") != dispatch.session_id
                    || row.get::<String, _>("prompt_hash") != prompt_hash
            }) {
                return Err(
                    "validation: dispatch key or owned turn already used with a different request"
                        .into(),
                );
            }
        }
        Ok(result.rows_affected() == 1)
    }

    pub async fn execution_dispatch(
        &self,
        request_key: &str,
    ) -> Result<Option<ExecutionDispatch>, String> {
        let row = sqlx::query("SELECT execution_dispatches.*, (SELECT COALESCE(MAX(id),0) FROM session_events WHERE session_id=execution_dispatches.session_id) AS event_cursor FROM execution_dispatches WHERE request_key=?")
            .bind(request_key)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| db_error("read execution dispatch", e))?;
        row.map(|row| {
            let outcome = row
                .get::<Option<String>, _>("outcome_json")
                .map(|raw| serde_json::from_str::<Value>(&raw))
                .transpose()
                .map_err(|e| e.to_string())?;
            Ok(ExecutionDispatch {
                request_key: row.get("request_key"),
                session_id: row.get("session_id"),
                run_id: row.get("run_id"),
                user_message_id: row.get("user_message_id"),
                phase: row.get("phase"),
                event_cursor: row.get("event_cursor"),
                result: outcome
                    .as_ref()
                    .and_then(|v| v.get("result"))
                    .filter(|v| !v.is_null())
                    .cloned(),
                error: outcome
                    .as_ref()
                    .and_then(|v| v.get("error"))
                    .filter(|v| !v.is_null())
                    .cloned(),
            })
        })
        .transpose()
    }

    pub async fn settle_dispatch(
        &self,
        request_key: &str,
        phase: &str,
        result: Option<&Value>,
        error: Option<&Value>,
    ) -> Result<(), String> {
        sqlx::query("UPDATE execution_dispatches SET phase=?,outcome_json=?,updated_at=? WHERE request_key=?")
            .bind(phase).bind(serde_json::json!({"result":result,"error":error}).to_string()).bind(now_iso()).bind(request_key)
            .execute(&self.pool).await.map_err(|e| db_error("settle execution dispatch", e))?;
        Ok(())
    }
    /// Terminal success and its bounded public output commit together. No
    /// history reader returns to a mutable provider workspace or event stream.
    pub async fn settle_task_dispatch(
        &self,
        key: &str,
        session: &str,
        result: Option<&Value>,
        error: Option<&Value>,
        output: Option<&str>,
        elapsed: u64,
    ) -> Result<(), String> {
        if error.is_none() && (output.is_none() || result.is_none()) {
            return Err(
                "task terminal success has no sealed public output or native result".into(),
            );
        }
        if self.owned_session_purpose(session).await?.as_deref() != Some("task") {
            return Err("task terminal output belongs to another owner purpose".into());
        }
        let record = serde_json::json!({"requestKey":key,"sessionId":session,"output":output,"result":result,"error":error,"nativeExecutionMs":elapsed}).to_string();
        let hash = super::execution::digest(record.as_bytes());
        // Immediate: it reads the dispatch and the first result before it
        // writes (see `rewrite_message_text`).
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(|e| db_error("begin sealed task result", e))?;
        let target =
            sqlx::query("SELECT session_id,phase FROM execution_dispatches WHERE request_key=?")
                .bind(key)
                .fetch_one(&mut *tx)
                .await
                .map_err(|e| db_error("read task result owner", e))?;
        if target.get::<String, _>("session_id") != session {
            return Err("task terminal key belongs to another session".into());
        }
        let existing: Option<String> =
            sqlx::query_scalar("SELECT result_hash FROM task_terminal_outputs WHERE request_key=?")
                .bind(key)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| db_error("read first task result", e))?;
        let phase: String = target.get("phase");
        if phase == "uncertain" || (phase == "terminal" && existing.is_none()) {
            return Err(
                "an unknown or already settled native task cannot gain a new terminal result"
                    .into(),
            );
        }
        if existing.as_ref().is_some_and(|first| first != &hash) {
            return Err("the first native task result is immutable".into());
        }
        sqlx::query("INSERT OR IGNORE INTO task_terminal_outputs(request_key,session_id,result_json,result_hash) VALUES(?,?,?,?)").bind(key).bind(session).bind(&record).bind(&hash).execute(&mut *tx).await.map_err(|e| db_error("seal native task output", e))?;
        let existing: String =
            sqlx::query_scalar("SELECT result_hash FROM task_terminal_outputs WHERE request_key=?")
                .bind(key)
                .fetch_one(&mut *tx)
                .await
                .map_err(|e| db_error("read sealed task result", e))?;
        if existing != hash {
            return Err("the first native task result is immutable".into());
        }
        sqlx::query("UPDATE execution_dispatches SET phase='terminal',outcome_json=?,updated_at=? WHERE request_key=?").bind(serde_json::json!({"result":result,"error":error}).to_string()).bind(now_iso()).bind(key).execute(&mut *tx).await.map_err(|e| db_error("commit sealed task terminal", e))?;
        tx.commit()
            .await
            .map_err(|e| db_error("commit native task output", e))
    }
    pub async fn task_public_result(
        &self,
        key: &str,
        session: &str,
    ) -> Result<(String, u64), String> {
        let row = sqlx::query("SELECT o.session_id,o.result_json,o.result_hash,d.phase,d.outcome_json FROM task_terminal_outputs o JOIN execution_dispatches d ON d.request_key=o.request_key WHERE o.request_key=?").bind(key).fetch_one(&self.pool).await.map_err(|e| db_error("read sealed native task output", e))?;
        let encoded: String = row.get("result_json");
        let value: Value = serde_json::from_str(&encoded).map_err(|e| e.to_string())?;
        let outcome: Value = serde_json::from_str(&row.get::<String, _>("outcome_json"))
            .map_err(|e| e.to_string())?;
        if row.get::<String, _>("phase") != "terminal"
            || !outcome["error"].is_null()
            || outcome["result"].is_null()
            || !value["error"].is_null()
            || value["result"] != outcome["result"]
        {
            return Err("native task has no committed successful terminal output".into());
        }
        if row.get::<String, _>("session_id") != session
            || value["sessionId"] != session
            || value["requestKey"] != key
            || super::execution::digest(encoded.as_bytes()) != row.get::<String, _>("result_hash")
        {
            return Err("sealed native task output failed integrity".into());
        }
        let output = value["output"]
            .as_str()
            .ok_or("native task failed without a successful public output")?;
        let elapsed = value["nativeExecutionMs"]
            .as_u64()
            .ok_or("native task clock is absent")?;
        Ok((output.to_owned(), elapsed))
    }

    pub async fn mark_unsettled_dispatch_uncertain(
        &self,
        key: &str,
        error: &Value,
    ) -> Result<(), String> {
        sqlx::query("UPDATE execution_dispatches SET phase='uncertain',outcome_json=?,updated_at=? WHERE request_key=? AND phase IN ('reserved','running')")
            .bind(serde_json::json!({"result":null,"error":error}).to_string()).bind(now_iso()).bind(key).execute(&self.pool).await.map_err(|e| db_error("retain unknown native task settlement", e))?;
        Ok(())
    }

    pub async fn reconcile_execution_dispatches(&self) -> Result<(), String> {
        sqlx::query("UPDATE execution_dispatches SET phase='uncertain',outcome_json=?,updated_at=? WHERE phase IN ('reserved','running')")
            .bind(serde_json::json!({"error":{"kind":"dispatch_uncertain","message":"Host restarted before a terminal outcome was committed"}}).to_string())
            .bind(now_iso()).execute(&self.pool).await.map_err(|e| db_error("reconcile owned executions", e))?;
        Ok(())
    }

    pub async fn owned_events(
        &self,
        session_id: &str,
        after: i64,
        limit: u32,
    ) -> Result<OwnedEventPage, String> {
        if self.execution_owner(session_id).await?.is_none() {
            return Err("validation: session is not owned".into());
        }
        let limit = limit.clamp(1, 256);
        let rows = sqlx::query("SELECT id,payload_json FROM session_events WHERE session_id=? AND id>? ORDER BY id ASC LIMIT ?")
            .bind(session_id).bind(after.max(0)).bind(i64::from(limit)+1).fetch_all(&self.pool).await.map_err(|e| db_error("read execution evidence", e))?;
        let has_more = rows.len() > limit as usize;
        let events = rows
            .into_iter()
            .take(limit as usize)
            .map(|row| {
                Ok(OwnedEvent {
                    event_id: row.get("id"),
                    payload: serde_json::from_str(&row.get::<String, _>("payload_json"))
                        .map_err(|e| e.to_string())?,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;
        let cursor = events.last().map_or(after, |event| event.event_id);
        Ok(OwnedEventPage {
            events,
            cursor,
            has_more,
        })
    }

    pub async fn execution_policy_violation(&self, session_id: &str) -> Result<bool, String> {
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM session_events WHERE session_id=? AND json_extract(payload_json,'$.update._meta.executionViolation') IS NOT NULL)")
            .bind(session_id).fetch_one(&self.pool).await.map_err(|e|db_error("read execution policy violations",e))
    }

    pub async fn latest_prompt_id(&self, session_id: &str) -> Result<Option<String>, String> {
        sqlx::query_scalar(
            "SELECT COALESCE(json_extract(payload_json,'$.update._meta.distill.messageId'),
                             json_extract(payload_json,'$.update.messageId'))
             FROM session_events WHERE session_id=? AND json_valid(payload_json)
             AND json_extract(payload_json,'$.update.sessionUpdate')='user_message_chunk'
             ORDER BY id DESC LIMIT 1",
        )
        .bind(session_id)
        .fetch_optional(&self.pool)
        .await
        .map(Option::flatten)
        .map_err(|e| db_error("read parent prompt", e))
    }

    /// How full a session's context window was when it last said: the `used`
    /// and `size` of its latest `usage_update`s.
    ///
    /// The renderer keeps this only for chats that reported while it was
    /// running, so after a restart a conductor's finished executors had no
    /// figure until each transcript was replayed. Reading the tail here costs
    /// a bounded scan instead of a replay per chat.
    ///
    /// A bridge may leave either field out of an update, so the two are taken
    /// separately, each from the newest update that names it. Only the last
    /// [`CONTEXT_USAGE_TAIL_EVENTS`] events are searched: a harness that never
    /// reports usage must not turn this into a parse of its whole transcript.
    pub async fn latest_context_usage(
        &self,
        session_id: &str,
    ) -> Result<Option<ContextUsage>, String> {
        let rows = sqlx::query(
            "SELECT json_extract(payload_json,'$.update.used') AS used, \
             json_extract(payload_json,'$.update.size') AS size FROM \
             (SELECT id, payload_json FROM session_events WHERE session_id = ? ORDER BY id DESC LIMIT ?) \
             WHERE json_valid(payload_json) \
             AND json_extract(payload_json,'$.update.sessionUpdate') = 'usage_update' \
             ORDER BY id DESC LIMIT ?",
        )
        .bind(session_id)
        .bind(CONTEXT_USAGE_TAIL_EVENTS)
        .bind(CONTEXT_USAGE_TAIL_UPDATES)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| db_error("failed to read context usage", error))?;
        let mut used = None;
        let mut size = None;
        for row in &rows {
            // A JSON number is an integer or a real depending on how the
            // bridge wrote it; anything else (a string, a null) is no figure.
            // Read as an option: a bare integer decodes SQL NULL as 0, which
            // would turn "this update names no window" into an empty one.
            let number = |column: &str| {
                row.try_get::<Option<i64>, _>(column)
                    .ok()
                    .flatten()
                    .or_else(|| {
                        row.try_get::<Option<f64>, _>(column)
                            .ok()
                            .flatten()
                            .map(|value| value as i64)
                    })
                    .filter(|value| *value >= 0)
            };
            used = used.or_else(|| number("used"));
            size = size.or_else(|| number("size"));
            if used.is_some() && size.is_some() {
                break;
            }
        }
        Ok(used.map(|used| ContextUsage { used, size }))
    }

    /// Reconciles persisted `message_usage` deltas and latest `usage_update`
    /// cost for a bounded batch of sessions using the `(session_id, id)` index.
    /// Used by Stats & Usage to recover turns that completed while no renderer
    /// window was subscribed and to attribute Claude-sourced costs after a
    /// provider switch.
    pub async fn reconcile_session_usage(
        &self,
        session_ids: &[String],
    ) -> Result<Vec<ReconciledSessionUsage>, String> {
        const MAX_RECONCILE_SESSIONS: usize = 200;
        let mut results = Vec::with_capacity(session_ids.len().min(MAX_RECONCILE_SESSIONS));
        for session_id in session_ids.iter().take(MAX_RECONCILE_SESSIONS) {
            let rows = sqlx::query(
                "SELECT created_at, payload_json FROM session_events \
                 WHERE session_id = ? \
                 AND (instr(payload_json, 'message_usage') > 0 \
                      OR instr(payload_json, 'usage_update') > 0) \
                 ORDER BY id ASC",
            )
            .bind(session_id)
            .fetch_all(&self.pool)
            .await
            .map_err(|error| db_error("failed to reconcile session usage", error))?;

            let mut input_tokens: u64 = 0;
            let mut output_tokens: u64 = 0;
            let mut cache_tokens: u64 = 0;
            let mut cache_write_tokens: u64 = 0;
            let mut turns: u64 = 0;
            let mut elapsed_ms: u64 = 0;
            let mut last_event_at: Option<i64> = None;
            let mut latest_cost: Option<ReconciledSessionCost> = None;
            let mut xai_cost_ticks: u64 = 0;
            let mut seen_run_ids = std::collections::HashSet::<String>::new();

            let read_obj_u64 = |obj: &Value, key: &str| {
                obj.get(key)
                    .and_then(Value::as_u64)
                    .or_else(|| {
                        obj.get(key)
                            .and_then(Value::as_f64)
                            .filter(|v| v.is_finite() && *v >= 0.0)
                            .map(|v| v as u64)
                    })
                    .unwrap_or(0)
            };

            for row in rows {
                let created_at: String = row.get("created_at");
                let payload_json: String = row.get("payload_json");
                let Ok(payload) = serde_json::from_str::<Value>(&payload_json) else {
                    continue;
                };
                let Some(update) = payload.get("update") else {
                    continue;
                };
                let run_id = update
                    .pointer("/_meta/distill/runId")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned);

                match update.get("sessionUpdate").and_then(Value::as_str) {
                    Some("message_usage") => {
                        let Some(usage) = update.get("usage") else {
                            continue;
                        };
                        if let Some(ref rid) = run_id {
                            seen_run_ids.insert(rid.clone());
                        }
                        let in_tok = read_obj_u64(usage, "inputTokens");
                        let out_tok = read_obj_u64(usage, "outputTokens");
                        let cw_tok = read_obj_u64(usage, "cacheWriteTokens");
                        let cache_tok =
                            read_obj_u64(usage, "cacheReadTokens").saturating_add(cw_tok);
                        let raw_elapsed = read_obj_u64(usage, "elapsedMs");
                        let multi_call_xai = update
                            .pointer("/_meta/xaiTurnUsage/modelCalls")
                            .and_then(Value::as_u64)
                            .is_some_and(|calls| calls > 1);
                        let turn_elapsed = if multi_call_xai { 0 } else { raw_elapsed };
                        if let Some(ticks) = update
                            .pointer("/_meta/xaiTurnUsage/costUsdTicks")
                            .and_then(Value::as_u64)
                        {
                            xai_cost_ticks = xai_cost_ticks.saturating_add(ticks);
                        }
                        if in_tok > 0 || out_tok > 0 || cache_tok > 0 || turn_elapsed > 0 {
                            input_tokens = input_tokens.saturating_add(in_tok);
                            output_tokens = output_tokens.saturating_add(out_tok);
                            cache_tokens = cache_tokens.saturating_add(cache_tok);
                            cache_write_tokens = cache_write_tokens.saturating_add(cw_tok);
                            turns = turns.saturating_add(1);
                            elapsed_ms = elapsed_ms.saturating_add(turn_elapsed);
                            if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(&created_at) {
                                let ts = dt.timestamp_millis();
                                last_event_at = Some(last_event_at.map_or(ts, |prev| prev.max(ts)));
                            }
                        }
                    }
                    Some("usage_update") => {
                        if let Some(codex_turn) = update.pointer("/_meta/codexTurnUsage") {
                            let duplicate = run_id
                                .as_ref()
                                .is_some_and(|rid| !seen_run_ids.insert(rid.clone()));
                            if !duplicate {
                                let in_tok = read_obj_u64(codex_turn, "inputTokens");
                                let out_tok = read_obj_u64(codex_turn, "outputTokens");
                                let cw_tok = read_obj_u64(codex_turn, "cachedWriteTokens");
                                let cache_tok = read_obj_u64(codex_turn, "cachedReadTokens")
                                    .saturating_add(cw_tok);
                                if in_tok > 0 || out_tok > 0 || cache_tok > 0 {
                                    input_tokens = input_tokens.saturating_add(in_tok);
                                    output_tokens = output_tokens.saturating_add(out_tok);
                                    cache_tokens = cache_tokens.saturating_add(cache_tok);
                                    cache_write_tokens = cache_write_tokens.saturating_add(cw_tok);
                                    turns = turns.saturating_add(1);
                                    if let Ok(dt) =
                                        chrono::DateTime::parse_from_rfc3339(&created_at)
                                    {
                                        let ts = dt.timestamp_millis();
                                        last_event_at =
                                            Some(last_event_at.map_or(ts, |prev| prev.max(ts)));
                                    }
                                }
                            }
                        }
                        let cost_val = update
                            .pointer("/cost/amount")
                            .and_then(Value::as_f64)
                            .or_else(|| update.get("accumulatedCost").and_then(Value::as_f64))
                            .or_else(|| {
                                update
                                    .pointer("/_meta/distill/accumulatedCost")
                                    .and_then(Value::as_f64)
                            })
                            .filter(|v| v.is_finite() && *v >= 0.0);
                        if let Some(amount) = cost_val {
                            let currency = update
                                .pointer("/cost/currency")
                                .and_then(Value::as_str)
                                .map(|c| c.trim().to_ascii_uppercase())
                                .filter(|c| !c.is_empty());
                            let meta = update.get("_meta").and_then(Value::as_object);
                            let provider_id = meta
                                .is_some_and(|m| {
                                    m.contains_key("_claude/model")
                                        || m.contains_key("_claude/origin")
                                })
                                .then(|| "claude-acp".to_string());
                            latest_cost = Some(ReconciledSessionCost {
                                amount,
                                currency,
                                provider_id,
                            });
                        }
                    }
                    _ => {}
                }
            }

            if latest_cost.is_none() && xai_cost_ticks > 0 {
                latest_cost = Some(ReconciledSessionCost {
                    amount: xai_cost_ticks as f64 / 10_000_000_000.0,
                    currency: Some("USD".to_string()),
                    provider_id: Some("grok-acp".to_string()),
                });
            }

            results.push(ReconciledSessionUsage {
                session_id: session_id.clone(),
                message_usage: (turns > 0).then_some(ReconciledMessageUsage {
                    input_tokens,
                    output_tokens,
                    cache_tokens,
                    cache_write_tokens,
                    turns,
                    elapsed_ms,
                    last_event_at,
                }),
                latest_cost,
            });
        }
        Ok(results)
    }

    pub async fn request_execution_cancel(&self, key: &str) -> Result<(), String> {
        sqlx::query("UPDATE execution_dispatches SET cancel_requested=1,updated_at=? WHERE request_key=? AND phase!='terminal'")
            .bind(now_iso()).bind(key).execute(&self.pool).await.map_err(|e|db_error("request execution cancel",e))?;
        Ok(())
    }

    pub async fn execution_cancel_requested(&self, key: &str) -> Result<bool, String> {
        sqlx::query_scalar("SELECT cancel_requested FROM execution_dispatches WHERE request_key=?")
            .bind(key)
            .fetch_one(&self.pool)
            .await
            .map_err(|e| db_error("read execution cancellation", e))
    }

    pub async fn session_execution_cancelled(&self, id: &str) -> Result<bool, String> {
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM execution_dispatches WHERE session_id=? AND cancel_requested=1)")
            .bind(id).fetch_one(&self.pool).await.map_err(|e|db_error("read owned admission cancellation",e))
    }

    pub async fn session_has_execution_dispatch(&self, id: &str) -> Result<bool, String> {
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM execution_dispatches WHERE session_id=?)")
            .bind(id)
            .fetch_one(&self.pool)
            .await
            .map_err(|e| db_error("read execution reservation", e))
    }

    /// One page of the session list: every chat that is not archived, most
    /// recent activity first, then the archive in the same order.
    ///
    /// A page is short only at the end of the list. The page the chats that
    /// are not archived end on is filled up from the top of the archive, so a
    /// reader is never handed a cursor to a page that turns out to be empty.
    pub async fn list_session_page(
        &self,
        from: SessionListPosition,
        page_size: i64,
    ) -> Result<SessionListPage, String> {
        let mut sessions = self
            .list_sessions_for_page(from.part, from.offset, page_size)
            .await?;
        let mut next = SessionListPosition {
            part: from.part,
            offset: from.offset + sessions.len() as i64,
        };
        if from.part == SessionListPart::Active && (sessions.len() as i64) < page_size {
            let archived = self
                .list_sessions_for_page(
                    SessionListPart::Archived,
                    0,
                    page_size - sessions.len() as i64,
                )
                .await?;
            next = SessionListPosition {
                part: SessionListPart::Archived,
                offset: archived.len() as i64,
            };
            sessions.extend(archived);
        }
        Ok(SessionListPage {
            next_cursor: (sessions.len() as i64 == page_size).then(|| next.cursor()),
            active_complete: next.part == SessionListPart::Archived,
            sessions,
        })
    }

    async fn list_sessions_for_page(
        &self,
        part: SessionListPart,
        offset: i64,
        limit: i64,
    ) -> Result<Vec<SessionRecord>, String> {
        let sql = match part {
            SessionListPart::Active => session_list_page_sql!("NULL"),
            SessionListPart::Archived => session_list_page_sql!("NOT NULL"),
        };
        let rows = sqlx::query(sql)
            .bind(limit)
            .bind(offset)
            .fetch_all(&self.pool)
            .await
            .map_err(|error| db_error("failed to list sessions", error))?;
        rows.iter().map(Self::row_to_owned_session).collect()
    }

    /// One part of the session list, ordered by most recent activity. Hidden
    /// sessions (private background work such as conductor probes) are
    /// excluded.
    #[cfg(test)]
    async fn list_sessions(
        &self,
        part: SessionListPart,
        offset: i64,
        limit: i64,
    ) -> Result<Vec<SessionRecord>, String> {
        let sql = match part {
            SessionListPart::Active => session_list_sql!("NULL"),
            SessionListPart::Archived => session_list_sql!("NOT NULL"),
        };
        let rows = sqlx::query(sql)
            .bind(limit)
            .bind(offset)
            .fetch_all(&self.pool)
            .await
            .map_err(|error| db_error("failed to list sessions", error))?;
        // List hydration must carry the same dedicated-table owner as a direct
        // read before restored sessions can reach ordinary chat consumers.
        rows.iter().map(Self::row_to_owned_session).collect()
    }

    /// Name a session. An empty `title` clears the name rather than storing a
    /// blank one, so `Option<String>` still means "named or not".
    pub async fn set_title(&self, id: &str, title: &str, user_set: bool) -> Result<(), String> {
        sqlx::query(
            "UPDATE sessions SET title = ?, user_set_name = ?, updated_at = ? WHERE id = ?",
        )
        .bind(Some(title).filter(|title| !title.is_empty()))
        .bind(user_set as i64)
        .bind(now_iso())
        .bind(id)
        .execute(&self.pool)
        .await
        .map_err(|error| db_error("failed to rename session", error))?;
        Ok(())
    }

    /// A title the host chose for the chat. A name the user chose is never
    /// replaced, and the list order is left alone. Returns whether it was
    /// stored.
    pub async fn set_agent_title(&self, id: &str, title: &str) -> Result<bool, String> {
        let result =
            sqlx::query("UPDATE sessions SET title = ? WHERE id = ? AND user_set_name = 0")
                .bind(title)
                .bind(id)
                .execute(&self.pool)
                .await
                .map_err(|error| db_error("failed to store the session title", error))?;
        Ok(result.rows_affected() > 0)
    }

    /// A title a harness proposed (`session_info_update`). It only names a
    /// chat that has no title yet. Returns whether it was stored.
    pub async fn set_title_if_untitled(&self, id: &str, title: &str) -> Result<bool, String> {
        let result = sqlx::query(
            "UPDATE sessions SET title = ? WHERE id = ? AND user_set_name = 0 AND title IS NULL",
        )
        .bind(title)
        .bind(id)
        .execute(&self.pool)
        .await
        .map_err(|error| db_error("failed to store the session title", error))?;
        Ok(result.rows_affected() > 0)
    }

    pub async fn archive_event_cursor(&self, id: &str) -> Result<i64, String> {
        sqlx::query_scalar("SELECT COALESCE(MAX(id), 0) FROM session_events WHERE session_id = ?")
            .bind(id)
            .fetch_one(&self.pool)
            .await
            .map_err(|error| db_error("failed to read session activity", error))
    }

    pub async fn archive_if_unchanged(
        &self,
        id: &str,
        observed: &ArchiveObservation,
    ) -> Result<bool, String> {
        let now = now_iso();
        let result = sqlx::query(
            "UPDATE sessions SET archived_at = ?, updated_at = CASE WHEN updated_at >= ? \
             THEN COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds'), ?) \
             ELSE ? END WHERE id = ? AND created_at = ? AND updated_at = ? \
               AND last_message_at IS ? AND message_count = ? AND archived_at IS NULL AND hidden = 0 \
               AND NOT EXISTS (SELECT 1 FROM session_execution_owners WHERE session_id = sessions.id) \
               AND (SELECT COALESCE(MAX(id), 0) FROM session_events WHERE session_id = sessions.id) = ?",
        )
        .bind(&now)
        .bind(&now)
        .bind(&now)
        .bind(&now)
        .bind(id)
        .bind(&observed.created_at)
        .bind(&observed.updated_at)
        .bind(&observed.last_message_at)
        .bind(observed.message_count)
        .bind(observed.event_cursor)
        .execute(&self.pool)
        .await
        .map_err(|error| db_error("failed to automatically archive session", error))?;
        Ok(result.rows_affected() == 1)
    }

    pub async fn set_archived(&self, id: &str, archived: bool) -> Result<(), String> {
        let archived_at = archived.then(now_iso);
        let now = now_iso();
        // A same-millisecond archive and restore must still invalidate a snapshot.
        sqlx::query(
            "UPDATE sessions SET archived_at = ?, updated_at = CASE WHEN updated_at >= ? \
             THEN COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds'), ?) \
             ELSE ? END WHERE id = ?",
        )
        .bind(archived_at)
        .bind(&now)
        .bind(&now)
        .bind(&now)
        .bind(id)
        .execute(&self.pool)
        .await
        .map_err(|error| db_error("failed to archive session", error))?;
        Ok(())
    }

    pub async fn set_project(&self, id: &str, project_id: Option<&str>) -> Result<(), String> {
        sqlx::query("UPDATE sessions SET project_id = ?, updated_at = ? WHERE id = ?")
            .bind(project_id)
            .bind(now_iso())
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to update session project", error))?;
        Ok(())
    }

    /// Folder, bridge identity and transcript handover change atomically.
    pub async fn move_working_dir(&self, id: &str, cwd: &str) -> Result<(), String> {
        sqlx::query("UPDATE sessions SET cwd = ?, bridge_session_id = NULL, carryover_pending = EXISTS(SELECT 1 FROM session_events WHERE session_id = sessions.id), updated_at = ? WHERE id = ?")
            .bind(cwd)
            .bind(now_iso())
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to move session working dir", error))?;
        Ok(())
    }

    pub async fn set_model(&self, id: &str, model_id: Option<&str>) -> Result<(), String> {
        sqlx::query("UPDATE sessions SET model_id = ? WHERE id = ?")
            .bind(model_id)
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to update session model", error))?;
        Ok(())
    }

    /// Both model-scoped knobs at once, as one bridge answer reported them.
    /// `None` means the harness no longer offers that control for the model
    /// the session is on, which is a fact worth storing and not a reason to
    /// keep the old value.
    pub async fn set_run_settings(
        &self,
        id: &str,
        reasoning_effort: Option<&str>,
        fast_mode: Option<bool>,
    ) -> Result<(), String> {
        sqlx::query("UPDATE sessions SET reasoning_effort = ?, fast_mode = ? WHERE id = ?")
            .bind(reasoning_effort)
            .bind(fast_mode.map(|fast| fast as i64))
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to update session run settings", error))?;
        Ok(())
    }

    pub async fn set_reasoning_effort(
        &self,
        id: &str,
        reasoning_effort: Option<&str>,
    ) -> Result<(), String> {
        sqlx::query("UPDATE sessions SET reasoning_effort = ? WHERE id = ?")
            .bind(reasoning_effort)
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to update session reasoning effort", error))?;
        Ok(())
    }

    pub async fn set_fast_mode(&self, id: &str, fast_mode: Option<bool>) -> Result<(), String> {
        sqlx::query("UPDATE sessions SET fast_mode = ? WHERE id = ?")
            .bind(fast_mode.map(|fast| fast as i64))
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to update session fast mode", error))?;
        Ok(())
    }

    /// Split a stored `model[effort]` id into its two halves, keeping the
    /// original in `legacy_model_id`. One session at a time and never a batch
    /// rewrite: a model id is operator history, and the only rows that move are
    /// the ones whose harness confirms both halves.
    ///
    /// The statement re-checks that nothing has been chosen for this session
    /// yet, so a second attempt (or one racing an operator's own effort click)
    /// changes nothing and returns `false`.
    pub async fn split_legacy_model_id(
        &self,
        id: &str,
        model_id: &str,
        reasoning_effort: &str,
    ) -> Result<bool, String> {
        let result = sqlx::query(
            "UPDATE sessions SET legacy_model_id = model_id, model_id = ?, reasoning_effort = ? \
             WHERE id = ? AND legacy_model_id IS NULL AND reasoning_effort IS NULL",
        )
        .bind(model_id)
        .bind(reasoning_effort)
        .bind(id)
        .execute(&self.pool)
        .await
        .map_err(|error| db_error("failed to split the stored model id", error))?;
        Ok(result.rows_affected() > 0)
    }

    /// Record which bridge session a chat is running on, or clear it (`None`)
    /// once that bridge session must never be resumed again — see
    /// `Inner::release_bridge_session`.
    pub async fn set_bridge_session_id(
        &self,
        id: &str,
        bridge_session_id: Option<&str>,
    ) -> Result<(), String> {
        sqlx::query("UPDATE sessions SET bridge_session_id = ? WHERE id = ?")
            .bind(bridge_session_id)
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to update bridge session id", error))?;
        Ok(())
    }

    pub async fn set_snapshot(&self, id: &str, snapshot: &Value) -> Result<(), String> {
        sqlx::query("UPDATE sessions SET snapshot_json = ? WHERE id = ?")
            .bind(snapshot.to_string())
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to update session snapshot", error))?;
        Ok(())
    }

    /// Move a session onto another harness: the new bridge session, its model
    /// and snapshot replace the old ones. The effort and the fast toggle stay
    /// behind with the harness that named them — another one has its own
    /// vocabulary for the first and may have no such control at all for the
    /// second, and the chat is now on a model neither belonged to.
    ///
    /// What the previous agent said about *itself* (its config and mode
    /// updates) is dropped so it never replays into a chat on another agent.
    /// A session nobody has written in yet holds nothing else, so all of its
    /// events go. One with messages keeps its transcript and is marked as
    /// owing the new agent that transcript (`carryover_pending`), which is what
    /// the answer says: `true` when there is a conversation to hand over.
    pub async fn rebind_session(
        &self,
        id: &str,
        harness: &str,
        account_id: Option<&str>,
        bridge_session_id: &str,
        model_id: Option<&str>,
        snapshot: &Value,
    ) -> Result<bool, String> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| db_error("failed to start rebind transaction", error))?;
        // One statement that writes and reads, and the first of the
        // transaction. A read followed by a write is a snapshot being upgraded,
        // which SQLite refuses outright (BUSY_SNAPSHOT, which no busy timeout
        // retries) the moment another connection has committed in between —
        // and every chunk of every other chat that is streaming is a commit.
        let started = sqlx::query(
            "UPDATE sessions SET harness = ?, account_id = ?, bridge_session_id = ?, model_id = ?, snapshot_json = ?, \
             reasoning_effort = NULL, fast_mode = NULL, carryover_pending = (message_count > 0), \
             updated_at = ? \
             WHERE id = ? RETURNING message_count",
        )
        .bind(harness)
        .bind(account_id)
        .bind(bridge_session_id)
        .bind(model_id)
        .bind(snapshot.to_string())
        .bind(now_iso())
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|error| db_error("failed to rebind session", error))?
        .ok_or_else(|| format!("session {id} is gone"))?
        .get::<i64, _>("message_count")
            > 0;
        let cleared = if started {
            // The CASE is what keeps `json_extract` off rows that are not
            // JSON — see the `drop_command_list_events` migration.
            sqlx::query(
                "DELETE FROM session_events WHERE session_id = ? AND CASE \
                     WHEN json_valid(payload_json) \
                     THEN json_extract(payload_json, '$.update.sessionUpdate') \
                 END IN ('config_option_update', 'current_mode_update')",
            )
            .bind(id)
            .execute(&mut *tx)
            .await
        } else {
            sqlx::query("DELETE FROM session_events WHERE session_id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await
        };
        cleared.map_err(|error| db_error("failed to clear rebound session events", error))?;
        tx.commit()
            .await
            .map_err(|error| db_error("failed to commit rebind", error))?;
        crate::services::plugin_host::context::account_changed(id, None);
        Ok(started)
    }

    /// Account changes retain the model, effort, and transcript. Native CLI
    /// sessions are private to the account, so only the host transcript is
    /// handed over and no historical tool invocation is dispatched again.
    pub async fn switch_account(
        &self,
        id: &str,
        account_id: &str,
        bridge_session_id: &str,
        snapshot: &Value,
    ) -> Result<(), String> {
        let result = sqlx::query(
            "UPDATE sessions SET account_id = ?, bridge_session_id = ?, snapshot_json = ?, \
             carryover_pending = EXISTS(SELECT 1 FROM session_events WHERE session_id = sessions.id), updated_at = ? WHERE id = ?",
        )
        .bind(account_id)
        .bind(bridge_session_id)
        .bind(snapshot.to_string())
        .bind(now_iso())
        .bind(id)
        .execute(&self.pool)
        .await
        .map_err(|error| db_error("failed to switch session account", error))?;
        if result.rows_affected() == 0 {
            return Err(format!("session {id} is gone"));
        }
        crate::services::plugin_host::context::account_changed(id, None);
        Ok(())
    }

    /// Give a chat that names no account — imported from another tool, or
    /// older than saved accounts — the account it runs on from now on. A
    /// native session it may carry belongs to whatever sign-in made it, so it
    /// is never resumed: as with [`Self::switch_account`], the transcript goes
    /// with the next prompt instead. Only a chat still without an account is
    /// written; `false` when it already had one.
    pub async fn adopt_account(&self, id: &str, account_id: &str) -> Result<bool, String> {
        let result = sqlx::query(
            "UPDATE sessions SET account_id = ?, bridge_session_id = NULL, \
             carryover_pending = EXISTS(SELECT 1 FROM session_events WHERE session_id = sessions.id) \
             WHERE id = ? AND account_id IS NULL",
        )
        .bind(account_id)
        .bind(id)
        .execute(&self.pool)
        .await
        .map_err(|error| db_error("failed to adopt session account", error))?;
        if result.rows_affected() > 0 {
            crate::services::plugin_host::context::account_changed(id, None);
        }
        Ok(result.rows_affected() > 0)
    }

    /// Whether the agent behind a session has yet to be given the conversation
    /// it took over — see [`Self::rebind_session`].
    pub async fn carryover_pending(&self, id: &str) -> Result<bool, String> {
        let row = sqlx::query("SELECT carryover_pending FROM sessions WHERE id = ?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await
            .map_err(|error| db_error("failed to read session", error))?;
        Ok(row.is_some_and(|row| row.get::<i64, _>("carryover_pending") != 0))
    }

    /// The transcript reached the new agent: nothing is owed any more.
    pub async fn clear_carryover(&self, id: &str) -> Result<(), String> {
        sqlx::query("UPDATE sessions SET carryover_pending = 0 WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to clear the session carry-over", error))?;
        Ok(())
    }

    /// Record activity on a session: bumps `updated_at`/`last_message_at`,
    /// adds `message_delta` to the message count, and replaces the snippet
    /// when one is given.
    pub async fn touch(
        &self,
        id: &str,
        message_delta: i64,
        snippet: Option<&str>,
    ) -> Result<(), String> {
        let now = now_iso();
        match snippet {
            Some(snippet) => {
                sqlx::query(
                    "UPDATE sessions SET updated_at = ?, last_message_at = ?, message_count = message_count + ?, last_snippet = ? WHERE id = ?",
                )
                .bind(&now)
                .bind(&now)
                .bind(message_delta)
                .bind(snippet)
                .bind(id)
                .execute(&self.pool)
                .await
            }
            None => {
                sqlx::query(
                    "UPDATE sessions SET updated_at = ?, last_message_at = ?, message_count = message_count + ? WHERE id = ?",
                )
                .bind(&now)
                .bind(&now)
                .bind(message_delta)
                .bind(id)
                .execute(&self.pool)
                .await
            }
        }
        .map_err(|error| db_error("failed to touch session", error))?;
        Ok(())
    }

    /// The session-list fields as they are now, to hand back to
    /// [`Self::discard_prompt`] if the prompt about to be recorded is rejected.
    pub async fn touch_undo(&self, id: &str) -> Result<Option<SessionTouchUndo>, String> {
        let row = sqlx::query(
            "SELECT updated_at, last_message_at, last_snippet, message_count FROM sessions WHERE id = ?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|error| db_error("failed to read session", error))?;
        Ok(row.map(|row| SessionTouchUndo {
            updated_at: row.get("updated_at"),
            last_message_at: row.get("last_message_at"),
            last_snippet: row.get("last_snippet"),
            message_count: row.get("message_count"),
        }))
    }

    /// Take a prompt the bridge rejected back out: drop the events it was
    /// recorded under and put the session-list fields back where they were, so
    /// a retry of the same message is not a second copy of it and the message
    /// count still counts only turns that were accepted. One transaction — the
    /// log and the count must never disagree.
    pub async fn discard_prompt(
        &self,
        session_id: &str,
        event_ids: &[i64],
        undo: &SessionTouchUndo,
    ) -> Result<(), String> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| db_error("failed to start discard transaction", error))?;
        for id in event_ids {
            sqlx::query("DELETE FROM session_events WHERE id = ? AND session_id = ?")
                .bind(id)
                .bind(session_id)
                .execute(&mut *tx)
                .await
                .map_err(|error| db_error("failed to remove a rejected prompt", error))?;
        }
        sqlx::query(
            "UPDATE sessions SET updated_at = ?, last_message_at = ?, last_snippet = ?, message_count = ? WHERE id = ?",
        )
        .bind(&undo.updated_at)
        .bind(undo.last_message_at.as_deref())
        .bind(undo.last_snippet.as_deref())
        .bind(undo.message_count)
        .bind(session_id)
        .execute(&mut *tx)
        .await
        .map_err(|error| db_error("failed to restore the session after a rejected prompt", error))?;
        tx.commit()
            .await
            .map_err(|error| db_error("failed to commit the prompt discard", error))?;
        Ok(())
    }

    /// Delete a session and its events together, with the chats of the agents
    /// that ran inside it (see [`super::harness_agents`]). One transaction: the
    /// schema has no cascade, so a crash or an error between the statements
    /// would leave the events behind as rows no session ever reads, lists or
    /// reclaims.
    pub async fn delete_session(&self, id: &str) -> Result<(), String> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| db_error("failed to start delete transaction", error))?;
        sqlx::query("UPDATE managed_scratch SET deleted_at=unixepoch() WHERE session_id=? AND state!='retired' AND EXISTS (SELECT 1 FROM sessions WHERE id=?)")
            .bind(id)
            .bind(id)
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to record scratch retirement", error))?;
        let mut chats = Self::harness_agent_chats_under(&mut tx, id).await?;
        chats.push(id.to_string());
        let chats = Value::from(chats).to_string();
        for (what, delete) in [
            (
                "failed to forget the agents of a deleted chat",
                "UPDATE harness_agents SET removed = 1 WHERE session_id IN (SELECT value FROM json_each(?))",
            ),
            (
                "failed to delete session events",
                "DELETE FROM session_events WHERE session_id IN (SELECT value FROM json_each(?))",
            ),
            (
                "failed to delete session",
                "DELETE FROM sessions WHERE id IN (SELECT value FROM json_each(?))",
            ),
        ] {
            sqlx::query(delete)
                .bind(&chats)
                .execute(&mut *tx)
                .await
                .map_err(|error| db_error(what, error))?;
        }
        tx.commit()
            .await
            .map_err(|error| db_error("failed to commit the session delete", error))?;
        Ok(())
    }

    /// The benchmark sessions the host no longer needs for its own work: owned
    /// by a benchmark, with no turn reserved, running or of unknown outcome,
    /// and no task output or executor receipt that reads them. Whether their
    /// attempt is done is the benchmark service's to decide
    /// (`benchmarks::session_retention`).
    pub async fn settled_benchmark_sessions(&self) -> Result<Vec<BenchmarkSessionEntry>, String> {
        let rows = sqlx::query(&format!(
            "SELECT o.session_id, o.owner_id, \
                    COALESCE((SELECT MAX(d.updated_at) FROM execution_dispatches d WHERE d.session_id = o.session_id), s.last_message_at, s.updated_at) AS last_activity \
             FROM session_execution_owners o JOIN sessions s ON s.id = o.session_id \
             WHERE {SETTLED_BENCHMARK_OWNER}"
        ))
        .fetch_all(&self.pool)
        .await
        .map_err(|error| db_error("failed to list benchmark sessions", error))?;
        Ok(rows
            .iter()
            .map(|row| BenchmarkSessionEntry {
                session_id: row.get("session_id"),
                owner_id: row.get("owner_id"),
                last_activity: row.get("last_activity"),
            })
            .collect())
    }

    /// Delete benchmark sessions with everything the host keeps for them:
    /// their events, turn records, owner and the session itself. Each one is
    /// checked again in every transaction that removes something of it, so a
    /// session that is no longer settled, or that is not a benchmark's, is
    /// left as it is: an ordinary chat never matches.
    ///
    /// A session's events go [`PURGE_EVENTS`] to a transaction, and its
    /// records with the last of them, so the store's one writer is never
    /// kept for a whole chat: other sessions write between the parts. A
    /// purge the app stops in the middle leaves a settled benchmark chat
    /// with fewer events, which nothing reads any more, and the next pass
    /// removes the rest.
    pub async fn delete_benchmark_sessions(&self, ids: &[String]) -> Result<PurgeStats, String> {
        let mut stats = PurgeStats::default();
        for id in ids {
            stats.add(&self.delete_benchmark_session(id).await?);
        }
        Ok(stats)
    }

    async fn delete_benchmark_session(&self, id: &str) -> Result<PurgeStats, String> {
        let mut stats = PurgeStats::default();
        let check = format!(
            "SELECT EXISTS(SELECT 1 FROM session_execution_owners o WHERE o.session_id = ? AND {SETTLED_BENCHMARK_OWNER})"
        );
        loop {
            // Immediate: the check reads and the deletes write in one
            // snapshot.
            let mut tx = self
                .pool
                .begin_with("BEGIN IMMEDIATE")
                .await
                .map_err(|error| db_error("failed to start benchmark session purge", error))?;
            let settled: bool = sqlx::query_scalar(&check)
                .bind(id)
                .fetch_one(&mut *tx)
                .await
                .map_err(|error| db_error("failed to check a benchmark session", error))?;
            if !settled {
                return Ok(stats);
            }
            let removed: Vec<i64> = sqlx::query_scalar(
                "DELETE FROM session_events WHERE id IN \
                 (SELECT id FROM session_events WHERE session_id = ? ORDER BY id LIMIT ?) \
                 RETURNING LENGTH(payload_json)",
            )
            .bind(id)
            .bind(PURGE_EVENTS)
            .fetch_all(&mut *tx)
            .await
            .map_err(|error| db_error("failed to delete a benchmark session's events", error))?;
            stats.events += removed.len();
            stats.bytes += removed.iter().sum::<i64>() as usize;
            let last = (removed.len() as i64) < PURGE_EVENTS;
            if last {
                let snapshot: i64 = sqlx::query_scalar(
                    "SELECT COALESCE(LENGTH(snapshot_json), 0) FROM sessions WHERE id = ?",
                )
                .bind(id)
                .fetch_one(&mut *tx)
                .await
                .map_err(|error| db_error("failed to measure a benchmark session", error))?;
                // In the order the foreign keys allow.
                for (statement, what) in [
                    (
                        "DELETE FROM execution_dispatches WHERE session_id = ?",
                        "turn records",
                    ),
                    (
                        "DELETE FROM session_execution_owners WHERE session_id = ?",
                        "owner",
                    ),
                    ("DELETE FROM sessions WHERE id = ?", "session"),
                ] {
                    sqlx::query(statement)
                        .bind(id)
                        .execute(&mut *tx)
                        .await
                        .map_err(|error| {
                            db_error(
                                &format!("failed to delete a benchmark session's {what}"),
                                error,
                            )
                        })?;
                }
                stats.sessions = 1;
                stats.bytes += snapshot as usize;
            }
            tx.commit()
                .await
                .map_err(|error| db_error("failed to commit the benchmark session purge", error))?;
            if last {
                return Ok(stats);
            }
        }
    }

    /// Append several events of one session in one transaction, in the order
    /// given, and return the row ids they were stored under. One commit for a
    /// whole prompt instead of one per content block, and the ids are what
    /// makes a turn the bridge then rejects removable again.
    pub async fn append_events(
        &self,
        session_id: &str,
        payloads: &[Value],
    ) -> Result<Vec<i64>, String> {
        if payloads.is_empty() {
            return Ok(Vec::new());
        }
        let now = now_iso();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| db_error("failed to start append transaction", error))?;
        let mut ids = Vec::with_capacity(payloads.len());
        for payload in payloads {
            let inserted = sqlx::query(
                "INSERT INTO session_events (session_id, created_at, payload_json) VALUES (?, ?, ?)",
            )
            .bind(session_id)
            .bind(&now)
            .bind(payload.to_string())
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to append session event", error))?;
            ids.push(inserted.last_insert_rowid());
        }
        tx.commit()
            .await
            .map_err(|error| db_error("failed to commit session events", error))?;
        Ok(ids)
    }

    #[cfg(test)]
    pub async fn list_events(&self, session_id: &str) -> Result<Vec<Value>, String> {
        let rows = sqlx::query(
            "SELECT payload_json FROM session_events WHERE session_id = ? ORDER BY id ASC",
        )
        .bind(session_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| db_error("failed to read session events", error))?;
        Ok(rows
            .iter()
            .filter_map(|row| serde_json::from_str(&row.get::<String, _>("payload_json")).ok())
            .collect())
    }

    /// Stream only the events [`Inner::carryover_messages`] inspects (`user_message_chunk`,
    /// `agent_message_chunk`, and `tool_call`), skipping heavy `tool_call_update`
    /// and `agent_thought_chunk` payloads before JSON parsing.
    pub async fn list_carryover_events(&self, session_id: &str) -> Result<Vec<Value>, String> {
        let mut rows = sqlx::query(
            "SELECT id,payload_json FROM session_events WHERE session_id = ? ORDER BY id ASC",
        )
        .bind(session_id)
        .fetch(&self.pool);
        let mut events = Vec::new();
        while let Some(row) = rows
            .try_next()
            .await
            .map_err(|error| db_error("failed to read session events", error))?
        {
            let invalid = || format!("Invalid session event row {}", row.get::<i64, _>("id"));
            let payload: String = row.try_get("payload_json").map_err(|_| invalid())?;
            if !payload.contains("\"user_message_chunk\"")
                && !payload.contains("\"agent_message_chunk\"")
                && !payload.contains("\"tool_call\"")
            {
                continue;
            }
            events.push(serde_json::from_str::<Value>(&payload).map_err(|_| invalid())?);
        }
        Ok(events)
    }

    /// Stream text-bearing conversation messages for `"session/messages"` without
    /// materializing or parsing tool output and thought rows. When `tail_limit`
    /// is given (`flockctl session get --messages N`), scan backwards from the
    /// newest row and stop as soon as `tail_limit` non-empty messages are complete.
    pub async fn read_transcript_messages(
        &self,
        session_id: &str,
        tail_limit: Option<usize>,
    ) -> Result<Vec<Value>, String> {
        if tail_limit == Some(0) {
            return Ok(Vec::new());
        }
        if let Some(limit) = tail_limit {
            return self
                .read_recent_transcript_messages(session_id, limit)
                .await;
        }
        let mut rows = sqlx::query(
            "SELECT payload_json FROM session_events WHERE session_id = ? ORDER BY id ASC",
        )
        .bind(session_id)
        .fetch(&self.pool);
        let mut messages: Vec<(String, &'static str, Option<String>, String)> = Vec::new();
        while let Some(row) = rows
            .try_next()
            .await
            .map_err(|error| db_error("failed to read session events", error))?
        {
            let payload: String = row.get("payload_json");
            if !payload.contains("\"user_message_chunk\"")
                && !payload.contains("\"agent_message_chunk\"")
            {
                continue;
            }
            let Ok(event) = serde_json::from_str::<Value>(&payload) else {
                continue;
            };
            let Some((role, message_id, created, text)) = parse_transcript_chunk(&event) else {
                continue;
            };
            let resolved_id = message_id.unwrap_or_else(|| format!("{role}-{}", messages.len()));
            match messages.last_mut() {
                Some((id, last_role, _, body)) if *id == resolved_id && *last_role == role => {
                    body.push_str(&text);
                }
                _ => messages.push((resolved_id, role, created, text)),
            }
        }
        Ok(messages
            .into_iter()
            .map(|(id, role, created, text)| {
                serde_json::json!({
                    "id": id,
                    "role": role,
                    "created": created,
                    "content": [{ "type": "text", "text": text }],
                })
            })
            .collect())
    }

    async fn read_recent_transcript_messages(
        &self,
        session_id: &str,
        limit: usize,
    ) -> Result<Vec<Value>, String> {
        struct ReverseRun {
            key: Option<String>,
            role: &'static str,
            first_created: Option<String>,
            chunks_rev: Vec<String>,
        }
        impl ReverseRun {
            fn into_text(self) -> (Option<String>, &'static str, Option<String>, String) {
                let total_len: usize = self.chunks_rev.iter().map(String::len).sum();
                let mut text = String::with_capacity(total_len);
                for chunk in self.chunks_rev.iter().rev() {
                    text.push_str(chunk);
                }
                (self.key, self.role, self.first_created, text)
            }
        }

        let mut rows = sqlx::query(
            "SELECT payload_json FROM session_events WHERE session_id = ? ORDER BY id DESC",
        )
        .bind(session_id)
        .fetch(&self.pool);
        let mut finalized_rev: Vec<(Option<String>, &'static str, Option<String>, String)> =
            Vec::new();
        let mut non_empty_finalized = 0usize;
        let mut open: Option<ReverseRun> = None;

        while let Some(row) = rows
            .try_next()
            .await
            .map_err(|error| db_error("failed to read session events", error))?
        {
            let payload: String = row.get("payload_json");
            if !payload.contains("\"user_message_chunk\"")
                && !payload.contains("\"agent_message_chunk\"")
            {
                continue;
            }
            let Ok(event) = serde_json::from_str::<Value>(&payload) else {
                continue;
            };
            let Some((role, message_id, created, text)) = parse_transcript_chunk(&event) else {
                continue;
            };
            let joins_open = match (&open, &message_id) {
                (Some(current), Some(id)) => {
                    current.role == role && current.key.as_deref() == Some(id.as_str())
                }
                _ => false,
            };
            if joins_open {
                if let Some(current) = open.as_mut() {
                    current.first_created = created;
                    current.chunks_rev.push(text);
                }
                continue;
            }
            if let Some(finished) = open.take() {
                let entry = finished.into_text();
                if !entry.3.trim().is_empty() {
                    non_empty_finalized += 1;
                }
                finalized_rev.push(entry);
                if non_empty_finalized >= limit {
                    break;
                }
            }
            open = Some(ReverseRun {
                key: message_id,
                role,
                first_created: created,
                chunks_rev: vec![text],
            });
        }
        drop(rows);
        if non_empty_finalized < limit {
            if let Some(finished) = open.take() {
                finalized_rev.push(finished.into_text());
            }
        }
        finalized_rev.reverse();
        Ok(finalized_rev
            .into_iter()
            .enumerate()
            .map(|(idx, (id, role, created, text))| {
                let id = id.unwrap_or_else(|| format!("{role}-{idx}"));
                serde_json::json!({
                    "id": id,
                    "role": role,
                    "created": created,
                    "content": [{ "type": "text", "text": text }],
                })
            })
            .collect())
    }

    /// History readers use the same settlement as a live prompt's end to
    /// close the preceding bubble. Sending this during live delivery would
    /// tell the composer it was idle while the next reply was running.
    fn push_history(
        compactor: &mut super::replay::Compactor,
        session_id: &str,
        payload: String,
    ) -> bool {
        if payload.contains(r#""autonomousStarted":true"#)
            && payload.parse::<Value>().ok().is_some_and(|event| {
                event.pointer("/update/_meta/distill/autonomousStarted") == Some(&Value::Bool(true))
            })
        {
            compactor.push(super::protocol::run_settled_update(session_id).to_string());
        }
        compactor.push(payload)
    }

    /// Compact one consistent SQLite read while streaming rows. Only the
    /// compacted output is retained until it can be sent without interleaving
    /// live notifications. The raw transcript is never materialized as a Vec.
    pub async fn replay_payloads(&self, session_id: &str) -> Result<(Vec<String>, usize), String> {
        let mut rows = sqlx::query(
            "SELECT payload_json FROM session_events WHERE session_id = ? ORDER BY id ASC",
        )
        .bind(session_id)
        .fetch(&self.pool);
        let mut compactor = super::replay::Compactor::default();
        let mut count = 0;
        while let Some(row) = rows
            .try_next()
            .await
            .map_err(|error| db_error("failed to read session events", error))?
        {
            let payload: String = row.get("payload_json");
            // An owned session's provider extension is evidence only, never
            // shown (see the router's `mark_evidence_only`).
            if payload.contains("\"evidenceOnly\":true")
                || super::replay::is_background_task_list(&payload)
            {
                continue;
            }
            if Self::push_history(&mut compactor, session_id, payload) {
                count += 1;
            }
        }
        Ok((compactor.finish(), count))
    }

    /// Rewrite a session's stored events from `from_id` on in their replay
    /// form (see [`super::replay`]): the streamed pieces of one message
    /// become one row, and a running tool call's progress updates lose the
    /// output their final update repeats. A joined row keeps the id and time
    /// of the last event it stands for, so `MAX(id)`, the history page
    /// cursors and an owned session's event cursor stay valid. Evidence-only
    /// rows and rows that are not JSON keep their id and bytes. The rewrite
    /// covers the rows up to the last one there when it starts: anything
    /// appended meanwhile is left for the next turn's compaction.
    ///
    /// The rows are rewritten a window at a time, each window in a
    /// transaction of its own, with a pause between them (see
    /// [`COMPACTION_WINDOW_ROWS`]). One transaction over a whole turn held
    /// SQLite's write lock for as long as the rewrite took, and every other
    /// chat's history write, and so its live output, waited behind it
    /// (2026-11-25 hunt, D-3). The result is the one a single pass gives:
    /// a window never writes its last entry, which the rows after it might
    /// still join; the next window starts at that entry's first row.
    /// Stopped between windows (an error, a shutdown), the session holds the
    /// rewritten rows of the windows done and the raw rows after them, and a
    /// later compaction from `from_id` gives the same result again.
    pub async fn compact_events(
        &self,
        session_id: &str,
        from_id: i64,
    ) -> Result<CompactionStats, String> {
        self.compact_events_in_windows(
            session_id,
            from_id,
            COMPACTION_WINDOW_ROWS,
            COMPACTION_WINDOW_PAUSE,
            usize::MAX,
        )
        .await
    }

    /// [`Self::compact_events`] with windows of `window_rows`, `pause` after
    /// each window that rewrote rows, ending after `max_windows` windows
    /// that moved on (a test of a pass cut short sets it).
    async fn compact_events_in_windows(
        &self,
        session_id: &str,
        from_id: i64,
        window_rows: i64,
        pause: std::time::Duration,
        max_windows: usize,
    ) -> Result<CompactionStats, String> {
        let mut stats = CompactionStats::default();
        let last: Option<i64> = sqlx::query_scalar(
            "SELECT MAX(id) FROM session_events WHERE session_id = ? AND id >= ?",
        )
        .bind(session_id)
        .bind(from_id)
        .fetch_one(&self.pool)
        .await
        .map_err(|error| db_error("failed to read history for compaction", error))?;
        let Some(to_id) = last else {
            return Ok(stats);
        };
        let mut from = from_id;
        let mut rows = window_rows;
        let mut windows = 0;
        while windows < max_windows {
            let window = self.compact_window(session_id, from, to_id, rows).await?;
            stats.add(&window.stats);
            match window.next {
                None => break,
                // The window held one entry only, which the rows after it
                // might still join: nothing was written, and the next read
                // takes more rows.
                Some(next) if next == from => rows = rows.saturating_mul(2),
                Some(next) => {
                    windows += 1;
                    from = next;
                    rows = window_rows;
                    // Let a writer waiting for the lock in: SQLite's busy
                    // handler retries within 25 ms during its first 100 ms.
                    if window.wrote {
                        tokio::time::sleep(pause).await;
                    }
                }
            }
        }
        Ok(stats)
    }

    /// One window of [`Self::compact_events`]: the session's rows from
    /// `from_id` to `to_id`, `limit` at most, rewritten in one transaction,
    /// except the last entry when rows of the range follow the window.
    async fn compact_window(
        &self,
        session_id: &str,
        from_id: i64,
        to_id: i64,
        limit: i64,
    ) -> Result<CompactedWindow, String> {
        // Immediate: the rewrite reads and then writes, and a deferred
        // transaction that read while another connection committed cannot
        // turn into a writer (SQLITE_BUSY_SNAPSHOT).
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(|error| db_error("failed to start history compaction", error))?;
        let rows = sqlx::query(
            "SELECT id, created_at, payload_json FROM session_events WHERE session_id = ? AND id >= ? AND id <= ? ORDER BY id ASC LIMIT ?",
        )
        .bind(session_id)
        .bind(from_id)
        .bind(to_id)
        .bind(limit)
        .fetch_all(&mut *tx)
        .await
        .map_err(|error| db_error("failed to read history for compaction", error))?;
        let Some(last_read) = rows.last().map(|row| row.get::<i64, _>("id")) else {
            return Ok(CompactedWindow::default());
        };
        let complete = last_read >= to_id || (rows.len() as i64) < limit;
        let mut compactor = super::replay::Compactor::default();
        // Every row read, with its size; the rows the compactor read, in
        // order; and the rows it leaves alone.
        let mut sizes: Vec<(i64, usize)> = Vec::with_capacity(rows.len());
        let mut joined: Vec<(i64, String)> = Vec::new();
        let mut kept: Vec<(i64, String, String)> = Vec::new();
        for row in &rows {
            let id: i64 = row.get("id");
            let created_at: String = row.get("created_at");
            let payload: String = row.get("payload_json");
            sizes.push((id, payload.len()));
            if payload.contains("\"evidenceOnly\":true") {
                kept.push((id, created_at, payload));
            } else if compactor.push(payload) {
                joined.push((id, created_at));
            } else {
                kept.push((id, created_at, row.get("payload_json")));
            }
        }
        // Each entry with the first and last row it stands for.
        let mut entries: Vec<(i64, i64, String, String)> = Vec::new();
        let mut cursor = 0;
        for (payload, pieces) in compactor.finish_with_counts() {
            let (Some((first, _)), Some((last, created_at))) = (
                joined.get(cursor),
                pieces
                    .checked_sub(1)
                    .and_then(|last| joined.get(cursor + last)),
            ) else {
                return Err(
                    "history compaction lost track of the rows it joined; nothing was changed"
                        .into(),
                );
            };
            entries.push((*first, *last, created_at.clone(), payload));
            cursor += pieces;
        }
        if cursor != joined.len() {
            return Err(
                "history compaction did not account for every row; nothing was changed".into(),
            );
        }
        // Where this window's rewrite ends (exclusive): before its last
        // entry while rows of the range follow, since they might join it.
        let end = match entries.last() {
            Some((first, ..)) if !complete => *first,
            _ => last_read + 1,
        };
        let next = (!complete).then_some(end);
        if end == from_id {
            return Ok(CompactedWindow {
                next,
                ..CompactedWindow::default()
            });
        }
        let mut stats = CompactionStats::default();
        for (_, bytes) in sizes.iter().filter(|(id, _)| *id < end) {
            stats.rows_before += 1;
            stats.bytes_before += bytes;
        }
        let mut rewritten: Vec<(i64, String, String)> =
            kept.into_iter().filter(|(id, ..)| *id < end).collect();
        rewritten.extend(
            entries
                .into_iter()
                .filter(|(first, ..)| *first < end)
                .map(|(_, last, created_at, payload)| (last, created_at, payload)),
        );
        rewritten.sort_by_key(|(id, _, _)| *id);
        stats.rows_after = rewritten.len();
        stats.bytes_after = rewritten.iter().map(|(_, _, payload)| payload.len()).sum();
        if stats.rows_after == stats.rows_before && stats.bytes_after == stats.bytes_before {
            return Ok(CompactedWindow {
                stats,
                next,
                wrote: false,
            });
        }
        sqlx::query("DELETE FROM session_events WHERE session_id = ? AND id >= ? AND id < ?")
            .bind(session_id)
            .bind(from_id)
            .bind(end)
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to remove history rows for compaction", error))?;
        for (id, created_at, payload) in &rewritten {
            sqlx::query(
                "INSERT INTO session_events (id, session_id, created_at, payload_json) VALUES (?, ?, ?, ?)",
            )
            .bind(id)
            .bind(session_id)
            .bind(created_at)
            .bind(payload)
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to write compacted history", error))?;
        }
        tx.commit()
            .await
            .map_err(|error| db_error("failed to commit history compaction", error))?;
        Ok(CompactedWindow {
            stats,
            next,
            wrote: true,
        })
    }

    /// The single-transaction compaction this replaced, kept as the reference
    /// the windowed one must match (see the compaction tests).
    #[cfg(test)]
    async fn compact_events_single_pass(
        &self,
        session_id: &str,
        from_id: i64,
    ) -> Result<CompactionStats, String> {
        // Immediate: the rewrite reads and then writes, and a deferred
        // transaction that read while another connection committed cannot
        // turn into a writer (SQLITE_BUSY_SNAPSHOT).
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(|error| db_error("failed to start history compaction", error))?;
        let rows = sqlx::query(
            "SELECT id, created_at, payload_json FROM session_events WHERE session_id = ? AND id >= ? ORDER BY id ASC",
        )
        .bind(session_id)
        .bind(from_id)
        .fetch_all(&mut *tx)
        .await
        .map_err(|error| db_error("failed to read history for compaction", error))?;
        let mut stats = CompactionStats::default();
        let mut compactor = super::replay::Compactor::default();
        // The rows the compactor read, in order, and the rows it leaves alone.
        let mut joined: Vec<(i64, String)> = Vec::new();
        let mut rewritten: Vec<(i64, String, String)> = Vec::new();
        for row in &rows {
            let id: i64 = row.get("id");
            let created_at: String = row.get("created_at");
            let payload: String = row.get("payload_json");
            stats.rows_before += 1;
            stats.bytes_before += payload.len();
            if payload.contains("\"evidenceOnly\":true") {
                rewritten.push((id, created_at, payload));
            } else if compactor.push(payload) {
                joined.push((id, created_at));
            } else {
                rewritten.push((id, created_at, row.get("payload_json")));
            }
        }
        let mut cursor = 0;
        for (payload, pieces) in compactor.finish_with_counts() {
            let Some((id, created_at)) = pieces
                .checked_sub(1)
                .map(|last| cursor + last)
                .and_then(|index| joined.get(index))
            else {
                return Err(
                    "history compaction lost track of the rows it joined; nothing was changed"
                        .into(),
                );
            };
            rewritten.push((*id, created_at.clone(), payload));
            cursor += pieces;
        }
        if cursor != joined.len() {
            return Err(
                "history compaction did not account for every row; nothing was changed".into(),
            );
        }
        rewritten.sort_by_key(|(id, _, _)| *id);
        stats.rows_after = rewritten.len();
        stats.bytes_after = rewritten.iter().map(|(_, _, payload)| payload.len()).sum();
        let Some(last_id) = rows.last().map(|row| row.get::<i64, _>("id")) else {
            return Ok(stats);
        };
        if stats.rows_after == stats.rows_before && stats.bytes_after == stats.bytes_before {
            return Ok(stats);
        }
        sqlx::query("DELETE FROM session_events WHERE session_id = ? AND id >= ? AND id <= ?")
            .bind(session_id)
            .bind(from_id)
            .bind(last_id)
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to remove history rows for compaction", error))?;
        for (id, created_at, payload) in &rewritten {
            sqlx::query(
                "INSERT INTO session_events (id, session_id, created_at, payload_json) VALUES (?, ?, ?, ?)",
            )
            .bind(id)
            .bind(session_id)
            .bind(created_at)
            .bind(payload)
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to write compacted history", error))?;
        }
        tx.commit()
            .await
            .map_err(|error| db_error("failed to commit history compaction", error))?;
        Ok(stats)
    }

    /// One pass over every session's stored events through
    /// [`Self::compact_events`], oldest session first, resuming where an
    /// earlier pass stopped. `skip` names the sessions to leave for a later
    /// pass (a chat with a running turn); `progress` sees each compacted
    /// session. Each session is rewritten a window at a time, so the pass
    /// never holds the write lock for a whole long session (58 000 rows on
    /// this machine), which every chat's writes waited behind (2026-11-25
    /// hunt, D-3). A pass that skipped nothing is recorded as complete, with a
    /// VACUUM left pending for [`Self::vacuum_if_pending`], which is what
    /// gives the freed pages back to the file system.
    pub async fn compact_history<Skip, Pending>(
        &self,
        mut skip: Skip,
        mut progress: impl FnMut(&str, &CompactionStats),
    ) -> Result<CompactionStats, String>
    where
        Skip: FnMut(String) -> Pending,
        Pending: std::future::Future<Output = bool>,
    {
        let mut total = CompactionStats::default();
        let state = self
            .kv_get(KV_HOST, HISTORY_COMPACTION_KEY)
            .await?
            .filter(|state| state["version"] == HISTORY_COMPACTION_VERSION);
        if state
            .as_ref()
            .is_some_and(|state| state["complete"] == true)
        {
            return Ok(total);
        }
        let mut after = state
            .as_ref()
            .and_then(|state| state["afterRowid"].as_i64())
            .unwrap_or(0);
        let mut first_skipped: Option<i64> = None;
        loop {
            let rows = sqlx::query(
                "SELECT rowid AS row, id FROM sessions WHERE rowid > ? ORDER BY rowid ASC LIMIT 64",
            )
            .bind(after)
            .fetch_all(&self.pool)
            .await
            .map_err(|error| db_error("failed to list sessions for compaction", error))?;
            if rows.is_empty() {
                break;
            }
            for row in rows {
                let rowid: i64 = row.get("row");
                let id: String = row.get("id");
                if skip(id.clone()).await {
                    first_skipped.get_or_insert(rowid);
                } else {
                    let stats = self.compact_events(&id, 0).await?;
                    total.add(&stats);
                    progress(&id, &stats);
                }
                after = rowid;
                // A pass over a long history shares the executor with the
                // host's live work.
                tokio::task::yield_now().await;
            }
            self.kv_set(
                KV_HOST,
                HISTORY_COMPACTION_KEY,
                &serde_json::json!({"version": HISTORY_COMPACTION_VERSION, "afterRowid": after, "complete": false}),
            )
            .await?;
        }
        let state = match first_skipped {
            // The next pass starts again at the first session this one left.
            Some(rowid) => {
                serde_json::json!({"version": HISTORY_COMPACTION_VERSION, "afterRowid": rowid - 1, "complete": false})
            }
            None => {
                serde_json::json!({"version": HISTORY_COMPACTION_VERSION, "complete": true, "vacuumPending": total.vacuum_worthwhile()})
            }
        };
        self.kv_set(KV_HOST, HISTORY_COMPACTION_KEY, &state).await?;
        Ok(total)
    }

    /// Forget the recorded compaction pass, so the next
    /// [`Self::compact_history`] walks every session again: for a database
    /// that other, older builds wrote to after the pass.
    pub async fn forget_history_compaction(&self) -> Result<(), String> {
        sqlx::query("DELETE FROM kv WHERE scope = ? AND key = ?")
            .bind(KV_HOST)
            .bind(HISTORY_COMPACTION_KEY)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to forget the compaction pass", error))?;
        Ok(())
    }

    async fn freed_history_bytes(&self) -> Result<u64, String> {
        Ok(self
            .kv_get(KV_HOST, FREED_HISTORY_KEY)
            .await?
            .and_then(|state| state["bytes"].as_u64())
            .unwrap_or(0))
    }

    /// Count `bytes` of deleted history toward the next VACUUM
    /// ([`Self::vacuum_if_pending`]): SQLite reuses the freed pages, and only
    /// a VACUUM gives them back to the file system.
    pub async fn record_freed_history(&self, bytes: usize) -> Result<(), String> {
        if bytes == 0 {
            return Ok(());
        }
        let freed = self
            .freed_history_bytes()
            .await?
            .saturating_add(bytes as u64);
        self.kv_set(
            KV_HOST,
            FREED_HISTORY_KEY,
            &serde_json::json!({ "bytes": freed }),
        )
        .await
    }

    /// Run the VACUUM a completed compaction pass left pending, or that
    /// deleted history (see [`Self::record_freed_history`]) has grown worth:
    /// it rewrites the file without the freed pages. Says whether it ran.
    ///
    /// Only for a database no app has open (`flock-history compact`). The
    /// rewrite holds the write lock for as long as the copy takes, and every
    /// other writer gives up after the busy timeout: run by the host 20 s
    /// after its start on 2026-11-14, it kept a 12 GB database locked for
    /// 163 s to return 0.3 GB, and each send, steer and wave step in that
    /// time failed with "database is locked". The running host never calls
    /// this; the pages a live database frees are reused by what it stores
    /// next.
    pub async fn vacuum_if_pending(&self) -> Result<bool, String> {
        let compaction = self
            .kv_get(KV_HOST, HISTORY_COMPACTION_KEY)
            .await?
            .filter(|state| state["vacuumPending"] == true);
        let freed = self.freed_history_bytes().await? >= VACUUM_WORTH_BYTES as u64;
        if compaction.is_none() && !freed {
            return Ok(false);
        }
        sqlx::query("VACUUM")
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to vacuum the history database", error))?;
        if let Some(mut state) = compaction {
            state["vacuumPending"] = Value::Bool(false);
            self.kv_set(KV_HOST, HISTORY_COMPACTION_KEY, &state).await?;
        }
        sqlx::query("DELETE FROM kv WHERE scope = ? AND key = ?")
            .bind(KV_HOST)
            .bind(FREED_HISTORY_KEY)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to reset the freed history count", error))?;
        Ok(true)
    }

    /// Fold what the write-ahead log holds into the database without making
    /// anyone wait: a passive checkpoint takes no write lock and stops at the
    /// first page a reader still needs. Answers `(log pages, pages folded)`.
    ///
    /// The host runs it once after its start. SQLite checkpoints by itself
    /// only once a commit leaves a thousand pages in the log, so a log an
    /// earlier run left oversized and nearly empty (11.8 GB with 272 pages
    /// after the VACUUM of 2026-11-14) stayed that size until a thousand
    /// pages had been written. Folded in, it starts over at the next write,
    /// which is where the size limit cuts the file (see [`Self::open`]).
    pub async fn fold_wal(&self) -> Result<(i64, i64), String> {
        let (_busy, log, folded) =
            sqlx::query_as::<_, (i64, i64, i64)>("PRAGMA wal_checkpoint(PASSIVE)")
                .fetch_one(&self.pool)
                .await
                .map_err(|error| db_error("failed to checkpoint the history database", error))?;
        Ok((log, folded))
    }

    /// Close the connection pool: for a tool that opened the database on its
    /// own and is done with it.
    pub async fn close(&self) {
        self.pool.close().await;
    }

    /// A stable snapshot of complete turns, paged backwards by immutable row
    /// id. Legacy prompts with no identity use the entire remaining prefix.
    pub async fn history_page(
        &self,
        session_id: &str,
        before: Option<i64>,
    ) -> Result<HistoryPage, String> {
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| db_error("failed to start history read", e))?;
        let high_water: i64 = sqlx::query_scalar(
            "SELECT COALESCE(MAX(id), 0) FROM session_events WHERE session_id = ?",
        )
        .bind(session_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| db_error("failed to read history boundary", e))?;
        let end = before.unwrap_or(i64::MAX);
        let mut start = 0;
        let mut older = false;
        {
            let mut rows = sqlx::query(
                "SELECT id, json_extract(payload_json, '$.update.messageId') AS message_id,
                     json_extract(payload_json, '$.update._meta.distill.messageId') AS host_message_id,
                     json_extract(payload_json, '$.update._meta.distill.runId') AS run_id,
                     json_extract(payload_json, '$.update._meta.distill.autonomousStarted') AS autonomous_start
                 FROM session_events WHERE session_id = ? AND id < ? AND json_valid(payload_json)
                     AND (json_extract(payload_json, '$.update.sessionUpdate') = 'user_message_chunk'
                          OR autonomous_start = 1) ORDER BY id DESC",
            )
                .bind(session_id).bind(end).fetch(&mut *tx);
            let mut last = None;
            let mut turns = 0;
            let mut starts_with_autonomous = false;
            while let Some(row) = rows
                .try_next()
                .await
                .map_err(|e| db_error("failed to read prompt boundaries", e))?
            {
                // Older pages are parsed in isolation and skip session state.
                // Keep an autonomous reply at the head so no preceding answer
                // can be merged into it when those pages are prepended.
                if before.is_some() && starts_with_autonomous {
                    older = true;
                    break;
                }
                starts_with_autonomous =
                    row.get::<Option<bool>, _>("autonomous_start") == Some(true);
                let identity = row
                    .get::<Option<String>, _>("run_id")
                    .or_else(|| row.get("message_id"))
                    .or_else(|| row.get("host_message_id"));
                let Some(identity) = identity else {
                    start = 0;
                    break;
                };
                if last.as_ref() != Some(&identity) {
                    turns += 1;
                    if turns > 20 {
                        older = true;
                        break;
                    }
                    last = Some(identity);
                }
                start = row.get("id");
            }
        }
        if !older {
            start = 0;
        }
        let mut compactor = super::replay::Compactor::default();
        {
            let mut rows = sqlx::query("SELECT id, payload_json FROM session_events WHERE session_id = ? AND id >= ? AND id < ? ORDER BY id ASC")
                .bind(session_id).bind(start).bind(end).fetch(&mut *tx);
            while let Some(row) = rows
                .try_next()
                .await
                .map_err(|e| db_error("failed to read history page", e))?
            {
                let payload: String = row.get("payload_json");
                if super::replay::is_background_task_list(&payload) {
                    continue;
                }
                Self::push_history(
                    &mut compactor,
                    session_id,
                    super::replay::defer_tool_result(payload, row.get("id")),
                );
            }
        }
        tx.commit()
            .await
            .map_err(|e| db_error("failed to finish history read", e))?;
        let events = cap_page_terminal_outputs(compactor.finish())
            .into_iter()
            .filter_map(|row| serde_json::value::RawValue::from_string(row).ok())
            .collect();
        Ok(HistoryPage {
            events,
            older_cursor: older.then_some(start),
            high_water_event_id: high_water,
        })
    }

    /// Read a deferred result only from the session that owns the event.
    pub async fn history_event(&self, session_id: &str, id: i64) -> Result<Value, String> {
        let payload: Option<String> = sqlx::query_scalar(
            "SELECT payload_json FROM session_events WHERE session_id = ? AND id = ?",
        )
        .bind(session_id)
        .bind(id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| db_error("failed to read history result", e))?;
        serde_json::from_str(&payload.ok_or("History result no longer exists")?)
            .map_err(|e| e.to_string())
    }

    /// Locate the last stored piece of an exact renderer message. Row ordering
    /// distinguishes messages even when their timestamps are equal or skewed.
    pub async fn message_last_event(
        &self,
        session_id: &str,
        side: MessageSide,
        message_id: &str,
    ) -> Result<i64, String> {
        let mut rows = sqlx::query(
            "SELECT id, payload_json FROM session_events WHERE session_id = ? ORDER BY id ASC",
        )
        .bind(session_id)
        .fetch(&self.pool);
        let mut last = None;
        while let Some(row) = rows
            .try_next()
            .await
            .map_err(|error| db_error("failed to find fork message", error))?
        {
            let event: Value = serde_json::from_str(&row.get::<String, _>("payload_json"))
                .map_err(|error| format!("Cannot fork malformed history: {error}"))?;
            if event
                .get("update")
                .is_some_and(|update| belongs_to(update, side, message_id))
            {
                last = Some(row.get("id"));
            }
        }
        last.ok_or_else(|| {
            "Cannot locate an exact stored boundary for this message; fork the entire chat instead"
                .into()
        })
    }

    /// Copy history without changing source events or their original times.
    /// Timestamp boundaries remain supported for older callers; the UI uses
    /// an exact event boundary resolved from the selected message identity.
    pub async fn copy_events(
        &self,
        from: &str,
        to: &str,
        boundary: Option<ForkBoundary>,
    ) -> Result<(), String> {
        let rows = sqlx::query(
            "SELECT id, created_at, payload_json FROM session_events WHERE session_id = ? ORDER BY id ASC",
        )
        .bind(from)
        .fetch_all(&self.pool)
        .await
        .map_err(|error| db_error("failed to read session events", error))?;
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|error| db_error("failed to start fork transaction", error))?;
        let mut copied = Vec::new();
        for row in rows {
            let created_at: String = row.get("created_at");
            if boundary.is_some_and(|boundary| match boundary {
                ForkBoundary::BeforeSecond(cutoff) => !recorded_before(&created_at, cutoff),
                ForkBoundary::ThroughEvent(cutoff) => row.get::<i64, _>("id") > cutoff,
            }) {
                continue;
            }
            let mut event = serde_json::from_str::<Value>(&row.get::<String, _>("payload_json"))
                .map_err(|error| format!("Cannot fork malformed history: {error}"))?;
            if let Some(object) = event.as_object_mut() {
                object.insert("sessionId".to_string(), Value::String(to.to_string()));
            }
            if let Some(meta) = event
                .pointer_mut("/update/_meta")
                .and_then(Value::as_object_mut)
            {
                // A fork is a new ordinary conversation. The source's sealed
                // evidence remains owned, while copied text is free to continue.
                meta.remove("executionOwner");
                meta.remove("executionViolation");
            }
            sqlx::query(
                "INSERT INTO session_events (session_id, created_at, payload_json) VALUES (?, ?, ?)",
            )
            .bind(to)
            .bind(&created_at)
            .bind(event.to_string())
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to copy session event", error))?;
            copied.push(event);
        }
        let mut identities = std::collections::HashSet::new();
        // Old imports predate message identities. Group their consecutive
        // chunks by speaker for summary metadata only; keep stored bytes intact.
        let mut legacy_side = None;
        let mut legacy_message = 0;
        for event in &mut copied {
            let Some(update) = event.get_mut("update") else {
                continue;
            };
            if let Some(identity) = renderer_identity(update) {
                legacy_side = None;
                identities.insert(identity);
            } else {
                let side = match update["sessionUpdate"].as_str() {
                    Some("user_message_chunk") => MessageSide::User,
                    Some(
                        "agent_message_chunk"
                        | "agent_thought_chunk"
                        | "tool_call"
                        | "tool_call_update",
                    ) => MessageSide::Assistant,
                    _ => continue,
                };
                if legacy_side != Some(side) {
                    legacy_message += 1;
                    legacy_side = Some(side);
                }
                update["messageId"] =
                    Value::String(format!("\0legacy-fork-summary:{legacy_message}"));
            }
        }
        let snippet =
            last_text_run(copied.iter()).map(|text| text.chars().take(200).collect::<String>());
        sqlx::query("UPDATE sessions SET message_count = ?, last_snippet = ?, carryover_pending = ? WHERE id = ?")
            .bind(identities.len() as i64 + legacy_message)
            .bind(snippet)
            .bind(!copied.is_empty())
            .bind(to)
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to copy fork metadata", error))?;
        tx.commit()
            .await
            .map_err(|error| db_error("failed to commit fork", error))?;
        Ok(())
    }

    /// Every event of the session in log order, with its row.
    async fn session_events_in(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        session_id: &str,
    ) -> Result<Vec<(i64, Value)>, String> {
        let rows = sqlx::query(
            "SELECT id, payload_json FROM session_events WHERE session_id = ? ORDER BY id ASC",
        )
        .bind(session_id)
        .fetch_all(&mut **tx)
        .await
        .map_err(|error| db_error("failed to read session events", error))?;
        Ok(rows
            .into_iter()
            .filter_map(|row| {
                let event =
                    serde_json::from_str::<Value>(&row.get::<String, _>("payload_json")).ok()?;
                Some((row.get::<i64, _>("id"), event))
            })
            .collect())
    }

    /// Put new text on a message already in the log, in place and under its
    /// own time: the first chunk that carried the text being edited now
    /// carries all of it, the other chunks of that text are removed, and
    /// everything else the message holds — the other steps, images, tool
    /// calls, what the agent was told behind the user's back — stays where it
    /// was. The text being edited is the message's answer (`editable_text`),
    /// or the step `part` names. One transaction, so a chat is never read with
    /// half a message replaced. Nothing is written when no chunk answers to
    /// the id or the message has no such text.
    pub async fn rewrite_message_text(
        &self,
        session_id: &str,
        side: MessageSide,
        message_id: &str,
        text: &str,
        part: Option<&MessagePart>,
    ) -> Result<MessageRewrite, String> {
        // Immediate: the rewrite reads the chat before it writes, and SQLite
        // refuses at once, without the busy timeout, to turn a deferred read
        // into a write when another connection wrote meanwhile ("database is
        // locked"). With chats and benchmark sessions streaming into the same
        // database, an edit failed that way on 2026-11-17.
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(|error| db_error("failed to start rewrite transaction", error))?;
        let events = Self::session_events_in(&mut tx, session_id).await?;
        let (own, text_rows) = collect_own(&events, side, message_id);
        let targets = match part {
            None => {
                let pieces: Vec<Piece> = own.iter().map(|update| update.piece).collect();
                editable_text(&pieces, side)
            }
            // A tool call has no text to put words on.
            Some(MessagePart::Tool(_)) => Vec::new(),
            Some(part) => part_updates(&own, part),
        };
        let (Some(&first), Some(&last)) = (targets.first(), targets.last()) else {
            return Ok(MessageRewrite {
                chunks: 0,
                was_last: false,
            });
        };
        let last_row = own[last].row;
        let was_last = !text_rows.iter().any(|row| *row > last_row);
        let first_id = own[first].row;
        let mut event = own[first].event.clone();
        let rest: Vec<i64> = targets[1..].iter().map(|index| own[*index].row).collect();
        event["update"]["content"]["text"] = Value::String(text.to_string());
        sqlx::query("UPDATE session_events SET payload_json = ? WHERE id = ? AND session_id = ?")
            .bind(event.to_string())
            .bind(first_id)
            .bind(session_id)
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to rewrite a message", error))?;
        for id in &rest {
            sqlx::query("DELETE FROM session_events WHERE id = ? AND session_id = ?")
                .bind(id)
                .bind(session_id)
                .execute(&mut *tx)
                .await
                .map_err(|error| db_error("failed to drop a rewritten chunk", error))?;
        }
        tx.commit()
            .await
            .map_err(|error| db_error("failed to commit the rewrite", error))?;
        Ok(MessageRewrite {
            chunks: targets.len(),
            was_last,
        })
    }

    /// Permanently remove a whole message, or one text/thought/tool step.
    /// Reset the provider binding and cached context in the same transaction,
    /// leaving other messages and their timestamps unchanged. A missing target
    /// changes nothing, including the provider binding.
    pub async fn remove_message(
        &self,
        session_id: &str,
        side: MessageSide,
        message_id: &str,
        part: Option<&MessagePart>,
    ) -> Result<MessageRemoval, String> {
        // Immediate for the same reason as `rewrite_message_text`.
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(|error| db_error("failed to start removal transaction", error))?;
        let events = Self::session_events_in(&mut tx, session_id).await?;
        let (own, text_rows) = collect_own(&events, side, message_id);
        let targets = match part {
            Some(part) => part_updates(&own, part),
            None => (0..own.len()).collect(),
        };
        if targets.is_empty() {
            return Ok(MessageRemoval {
                removed: 0,
                was_last: false,
                last_text: None,
            });
        }
        let removed_rows: std::collections::HashSet<i64> =
            targets.iter().map(|index| own[*index].row).collect();
        let was_last = text_rows
            .last()
            .is_some_and(|row| removed_rows.contains(row));
        for row in &removed_rows {
            sqlx::query("DELETE FROM session_events WHERE id = ? AND session_id = ?")
                .bind(row)
                .bind(session_id)
                .execute(&mut *tx)
                .await
                .map_err(|error| db_error("failed to remove a step", error))?;
        }
        let remaining: Vec<&Value> = events
            .iter()
            .filter(|(row, _)| !removed_rows.contains(row))
            .map(|(_, event)| event)
            .collect();
        let last = last_text_run(remaining.iter().copied());
        let snippet = last.as_deref().and_then(message_snippet);
        let message_count = remaining
            .iter()
            .filter_map(|event| renderer_identity(&event["update"]))
            .collect::<std::collections::HashSet<_>>()
            .len() as i64;
        // Never resume a provider context that still contains the removed
        // content. The next prompt rebuilds context from this surviving log.
        // Commit the log, its metadata and the context reset together.
        sqlx::query("UPDATE sessions SET bridge_session_id = NULL, carryover_pending = ?, message_count = ?, last_snippet = ? WHERE id = ?")
            .bind(message_count > 0)
            .bind(message_count)
            .bind(snippet)
            .bind(session_id)
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to reset context after removal", error))?;
        // This cached import contains the original, unedited transcript.
        sqlx::query("DELETE FROM kv WHERE scope = ? AND key = ?")
            .bind(super::transcript_import::HANDOFF_SCOPE)
            .bind(session_id)
            .execute(&mut *tx)
            .await
            .map_err(|error| db_error("failed to remove stale import context", error))?;
        tx.commit()
            .await
            .map_err(|error| db_error("failed to commit the removal", error))?;
        let last_text = if was_last { last } else { None };
        Ok(MessageRemoval {
            removed: removed_rows.len(),
            was_last,
            last_text,
        })
    }

    /// Replace the session's list snippet without touching its times: a
    /// message edited in place is news about what was said, not about when.
    pub async fn set_last_snippet(&self, id: &str, snippet: Option<&str>) -> Result<(), String> {
        sqlx::query("UPDATE sessions SET last_snippet = ? WHERE id = ?")
            .bind(snippet)
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to update the session snippet", error))?;
        Ok(())
    }

    pub async fn kv_get(&self, scope: &str, key: &str) -> Result<Option<Value>, String> {
        let row = sqlx::query("SELECT value_json FROM kv WHERE scope = ? AND key = ?")
            .bind(scope)
            .bind(key)
            .fetch_optional(&self.pool)
            .await
            .map_err(|error| db_error("failed to read setting", error))?;
        Ok(row.and_then(|row| serde_json::from_str(&row.get::<String, _>("value_json")).ok()))
    }

    pub async fn kv_set(&self, scope: &str, key: &str, value: &Value) -> Result<(), String> {
        sqlx::query(
            "INSERT INTO kv (scope, key, value_json) VALUES (?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value_json = excluded.value_json",
        )
        .bind(scope)
        .bind(key)
        .bind(value.to_string())
        .execute(&self.pool)
        .await
        .map_err(|error| db_error("failed to write setting", error))?;
        Ok(())
    }

    pub async fn kv_delete(&self, scope: &str, key: &str) -> Result<(), String> {
        sqlx::query("DELETE FROM kv WHERE scope = ? AND key = ?")
            .bind(scope)
            .bind(key)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to delete setting", error))?;
        Ok(())
    }

    pub async fn kv_list(&self, scope: &str) -> Result<Vec<(String, Value)>, String> {
        let rows = sqlx::query("SELECT key, value_json FROM kv WHERE scope = ? ORDER BY key")
            .bind(scope)
            .fetch_all(&self.pool)
            .await
            .map_err(|error| db_error("failed to list settings", error))?;
        Ok(rows
            .iter()
            .filter_map(|row| {
                let value = serde_json::from_str(&row.get::<String, _>("value_json")).ok()?;
                Some((row.get::<String, _>("key"), value))
            })
            .collect())
    }

    pub async fn mcp_list(&self) -> Result<Vec<McpServerRecord>, String> {
        let rows = sqlx::query(
            "SELECT config_key, config_json, enabled FROM mcp_servers ORDER BY created_at ASC",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(|error| db_error("failed to list MCP servers", error))?;
        Ok(rows
            .iter()
            .filter_map(|row| {
                let config = serde_json::from_str(&row.get::<String, _>("config_json")).ok()?;
                Some(McpServerRecord {
                    config_key: row.get("config_key"),
                    config,
                    enabled: row.get::<i64, _>("enabled") != 0,
                })
            })
            .collect())
    }

    pub async fn mcp_upsert(
        &self,
        config_key: &str,
        config: &Value,
        enabled: bool,
    ) -> Result<(), String> {
        sqlx::query(
            "INSERT INTO mcp_servers (config_key, config_json, enabled, created_at) VALUES (?, ?, ?, ?) \
             ON CONFLICT(config_key) DO UPDATE SET config_json = excluded.config_json, enabled = excluded.enabled",
        )
        .bind(config_key)
        .bind(config.to_string())
        .bind(enabled as i64)
        .bind(now_iso())
        .execute(&self.pool)
        .await
        .map_err(|error| db_error("failed to save MCP server", error))?;
        Ok(())
    }

    pub async fn mcp_set_enabled(&self, config_key: &str, enabled: bool) -> Result<bool, String> {
        let result = sqlx::query("UPDATE mcp_servers SET enabled = ? WHERE config_key = ?")
            .bind(enabled as i64)
            .bind(config_key)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to toggle MCP server", error))?;
        Ok(result.rows_affected() > 0)
    }

    pub async fn mcp_delete(&self, config_key: &str) -> Result<bool, String> {
        let result = sqlx::query("DELETE FROM mcp_servers WHERE config_key = ?")
            .bind(config_key)
            .execute(&self.pool)
            .await
            .map_err(|error| db_error("failed to delete MCP server", error))?;
        Ok(result.rows_affected() > 0)
    }
}

/// Whether an event stored at `created_at` (RFC 3339) precedes the Unix
/// second `cutoff`. An unreadable time keeps the event.
fn recorded_before(created_at: &str, cutoff: i64) -> bool {
    chrono::DateTime::parse_from_rfc3339(created_at)
        .map(|at| at.timestamp() < cutoff)
        .unwrap_or(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn streamed(session: &str, message: &str, text: &str, created: &str) -> Value {
        json!({
            "sessionId": session,
            "update": {
                "_meta": { "distill": { "assistantMessageId": message, "created": created, "runId": "r" } },
                "content": { "type": "text", "text": text },
                "sessionUpdate": "agent_message_chunk",
            }
        })
    }

    async fn event_ids(store: &SessionStore, session: &str) -> Vec<i64> {
        sqlx::query_scalar("SELECT id FROM session_events WHERE session_id = ? ORDER BY id")
            .bind(session)
            .fetch_all(&store.pool)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn corrupt_selected_event_refuses_partial_carryover_without_quoting_the_payload() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::query(
            "CREATE TABLE session_events(id INTEGER PRIMARY KEY,session_id TEXT,payload_json TEXT);
            INSERT INTO session_events VALUES(1,'c','{\"sessionUpdate\":\"user_message_chunk\"}'),
                (2,'c','{\"sessionUpdate\":\"agent_message_chunk\",\"text\":\"private');",
        )
        .execute(&pool)
        .await
        .unwrap();
        let store = SessionStore { pool };
        assert_eq!(
            store.list_carryover_events("c").await.unwrap_err(),
            "Invalid session event row 2"
        );
    }

    #[tokio::test]
    async fn compaction_joins_streamed_rows_and_keeps_the_last_id_of_each_run() {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("compact.db"))
            .await
            .unwrap();
        dir.register(&store.pool);
        store.insert_session(&record("chat")).await.unwrap();
        let prompt = json!({"sessionId": "chat", "update": {"sessionUpdate": "user_message_chunk", "content": {"type": "text", "text": "Hi"}, "_meta": {"distill": {"messageId": "m1", "created": "t0"}}}});
        let evidence_only = json!({"sessionId": "chat", "update": {"sessionUpdate": "provider_note", "_meta": {"distill": {"evidenceOnly": true}}}});
        let final_call = json!({"sessionId": "chat", "update": {"sessionUpdate": "tool_call_update", "toolCallId": "c1", "status": "completed", "content": [{"type": "content", "content": {"type": "text", "text": "done"}}]}});
        let ids = store
            .append_events(
                "chat",
                &[
                    prompt,
                    streamed("chat", "a", "Hel", "t1"),
                    streamed("chat", "a", "lo", "t2"),
                    evidence_only.clone(),
                    streamed("chat", "a", ", world", "t3"),
                    final_call,
                    streamed("chat", "b", "Ne", "t4"),
                    streamed("chat", "b", "xt", "t5"),
                ],
            )
            .await
            .unwrap();
        // A row that is not JSON is left where it is.
        sqlx::query("INSERT INTO session_events (session_id, created_at, payload_json) VALUES ('chat', 't6', 'not json')")
            .execute(&store.pool)
            .await
            .unwrap();
        let (replay_before, _) = store.replay_payloads("chat").await.unwrap();
        let max_before: i64 =
            sqlx::query_scalar("SELECT MAX(id) FROM session_events WHERE session_id = 'chat'")
                .fetch_one(&store.pool)
                .await
                .unwrap();

        let stats = store.compact_events("chat", 0).await.unwrap();
        assert_eq!(stats.rows_before, 9);
        assert_eq!(stats.rows_after, 6);
        assert!(stats.bytes_after < stats.bytes_before);
        let max_after: i64 =
            sqlx::query_scalar("SELECT MAX(id) FROM session_events WHERE session_id = 'chat'")
                .fetch_one(&store.pool)
                .await
                .unwrap();
        assert_eq!(max_after, max_before);
        // The prompt, the evidence-only row, "Hello, world" at the id of its
        // last piece, the final call, "Next" at the id of its last piece,
        // the raw row.
        assert_eq!(
            event_ids(&store, "chat").await,
            vec![ids[0], ids[3], ids[4], ids[5], ids[7], max_before]
        );
        let (replay_after, _) = store.replay_payloads("chat").await.unwrap();
        assert_eq!(replay_after, replay_before);
        let joined: Value = serde_json::from_str(&replay_after[1]).unwrap();
        assert_eq!(joined["update"]["content"]["text"], "Hello, world");
        assert_eq!(joined["update"]["_meta"]["distill"]["created"], "t3");
        let untouched: Vec<String> = sqlx::query_scalar(
            "SELECT payload_json FROM session_events WHERE id IN (?, ?) ORDER BY id",
        )
        .bind(ids[3])
        .bind(max_before)
        .fetch_all(&store.pool)
        .await
        .unwrap();
        assert_eq!(
            untouched,
            vec![evidence_only.to_string(), "not json".to_string()]
        );

        // Compacted rows stay as they are.
        let again = store.compact_events("chat", 0).await.unwrap();
        assert_eq!((again.rows_before, again.rows_after), (6, 6));
        assert_eq!(again.bytes_after, again.bytes_before);
        assert_eq!(
            event_ids(&store, "chat").await,
            vec![ids[0], ids[3], ids[4], ids[5], ids[7], max_before]
        );
        dir.close().await;
    }

    fn compaction_chunk(
        session: &str,
        kind: &str,
        message: &str,
        text: &str,
        created: &str,
    ) -> Value {
        json!({
            "sessionId": session,
            "update": {
                "_meta": { "distill": { "assistantMessageId": message, "created": created, "runId": "r" } },
                "content": { "type": "text", "text": text },
                "sessionUpdate": kind,
            }
        })
    }

    /// A long turn in every shape compaction joins, trims or leaves alone,
    /// written the way the host writes it. The same calls give the same ids
    /// in every store, so stores compacted differently compare row for row.
    async fn write_synthetic_turn(store: &SessionStore, session: &str) {
        let mut seed: u64 = 0x5eed_1234;
        let mut random = move |bound: u64| {
            seed = seed
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) % bound
        };
        let words = [
            "Hel",
            "lo",
            " world",
            ", ",
            "\u{e9}",
            "\"quoted\"",
            "back\\slash",
            "line\n",
            "\u{65e5}\u{672c}",
            "x",
        ];
        let evidence = json!({"sessionId": session, "update": {"sessionUpdate": "provider_note", "_meta": {"distill": {"evidenceOnly": true}}}});
        let mut events: Vec<Value> = Vec::new();
        let mut tick = 0u64;
        for segment in 0..200u64 {
            let message = format!("m{segment}");
            match random(8) {
                0 => events.push(json!({"sessionId": session, "update": {"sessionUpdate": "user_message_chunk", "content": {"type": "text", "text": "Go on"}, "_meta": {"distill": {"messageId": message, "created": tick.to_string()}}}})),
                1..=3 => {
                    let kind = if random(4) == 0 { "agent_thought_chunk" } else { "agent_message_chunk" };
                    for _ in 0..1 + random(60) {
                        tick += 1;
                        let word = words[random(words.len() as u64) as usize];
                        let mut piece = compaction_chunk(session, kind, &message, word, &tick.to_string());
                        // A bridge that numbers its chunks (grok's `chunkId`).
                        if random(5) == 0 {
                            piece["_meta"] = json!({"chunkId": tick});
                        }
                        events.push(piece);
                        // Evidence rows inside a run do not end it.
                        if random(20) == 0 {
                            events.push(evidence.clone());
                        }
                    }
                }
                4 => {
                    let call = format!("c{segment}");
                    events.push(json!({"sessionId": session, "update": {"sessionUpdate": "tool_call", "toolCallId": call, "title": "Run", "status": "pending"}}));
                    let mut output = String::new();
                    for step in 0..random(12) {
                        output.push_str(&format!("step {step}\n"));
                        events.push(json!({"sessionId": session, "update": {"sessionUpdate": "tool_call_update", "toolCallId": call, "status": "in_progress", "content": [{"type": "content", "content": {"type": "text", "text": output}}], "rawOutput": {"stdout": output}}}));
                    }
                    events.push(json!({"sessionId": session, "update": {"sessionUpdate": "tool_call_update", "toolCallId": call, "status": "completed", "content": [{"type": "content", "content": {"type": "text", "text": output}}]}}));
                }
                5 => {
                    let call = format!("t{segment}");
                    for _ in 0..1 + random(40) {
                        let word = words[random(words.len() as u64) as usize];
                        events.push(json!({"sessionId": session, "update": {"sessionUpdate": "tool_call_update", "toolCallId": call, "_meta": {"terminal_output_delta": {"data": word, "terminal_id": call}}}}));
                    }
                }
                _ => events.push(json!({"sessionId": session, "update": {"sessionUpdate": "usage_update", "used": segment * 100, "size": 200_000}})),
            }
            // A message longer than a joined piece may grow, in the middle.
            if segment == 100 {
                for _ in 0..2_200 {
                    tick += 1;
                    events.push(compaction_chunk(
                        session,
                        "agent_message_chunk",
                        "long",
                        "0123456789abcdef0123456789abcdef",
                        &tick.to_string(),
                    ));
                }
            }
        }
        for (index, batch) in events.chunks(250).enumerate() {
            store.append_events(session, batch).await.unwrap();
            // A row that is not JSON, among the others.
            if index == 3 {
                sqlx::query("INSERT INTO session_events (session_id, created_at, payload_json) VALUES (?, 't', 'not json')")
                    .bind(session)
                    .execute(&store.pool)
                    .await
                    .unwrap();
            }
        }
    }

    async fn synthetic_store(dir: &crate::test_support::TempRoot, name: &str) -> SessionStore {
        let store = SessionStore::open(&dir.path().join(name)).await.unwrap();
        dir.register(&store.pool);
        store.insert_session(&record("chat")).await.unwrap();
        write_synthetic_turn(&store, "chat").await;
        // Rows are stamped with the wall clock as they are written, so two
        // stores seeded a moment apart differ in every created_at. A stamp
        // fixed per row id makes them equal, and still shows which row's
        // stamp a merged row keeps.
        sqlx::query(
            "UPDATE session_events SET created_at = printf('2026-01-01T00:00:00.%06dZ', id) WHERE session_id = ?",
        )
        .bind("chat")
        .execute(&store.pool)
        .await
        .unwrap();
        store
    }

    async fn stored_rows(store: &SessionStore, session: &str) -> Vec<(i64, String, String)> {
        sqlx::query_as(
            "SELECT id, created_at, payload_json FROM session_events WHERE session_id = ? ORDER BY id",
        )
        .bind(session)
        .fetch_all(&store.pool)
        .await
        .unwrap()
    }

    // 2026-11-25 hunt, D-3: one transaction over a whole turn held the write
    // lock for every chat. The windows must store exactly what it stored.
    #[tokio::test]
    async fn windowed_compaction_stores_exactly_what_a_single_pass_does() {
        let dir = crate::test_support::TempRoot::new();
        let reference = synthetic_store(&dir, "single.db").await;
        let raw = stored_rows(&reference, "chat").await;
        let single = reference
            .compact_events_single_pass("chat", 0)
            .await
            .unwrap();
        let expected = stored_rows(&reference, "chat").await;
        assert!(
            expected.len() * 2 < raw.len(),
            "the synthetic turn compacts: {} -> {} rows",
            raw.len(),
            expected.len()
        );
        for (name, window) in [("w2.db", 2), ("w7.db", 7), ("w64.db", 64)] {
            let store = synthetic_store(&dir, name).await;
            assert_eq!(stored_rows(&store, "chat").await, raw);
            let stats = store
                .compact_events_in_windows("chat", 0, window, std::time::Duration::ZERO, usize::MAX)
                .await
                .unwrap();
            assert_eq!(
                stored_rows(&store, "chat").await,
                expected,
                "windows of {window} rows"
            );
            assert_eq!(stats, single, "windows of {window} rows");
        }
        // The default windows and pause.
        let store = synthetic_store(&dir, "default.db").await;
        assert_eq!(store.compact_events("chat", 0).await.unwrap(), single);
        assert_eq!(stored_rows(&store, "chat").await, expected);
        // The startup pass compacts through the same windows.
        let store = synthetic_store(&dir, "pass.db").await;
        store
            .compact_history(|_| std::future::ready(false), |_, _| {})
            .await
            .unwrap();
        assert_eq!(stored_rows(&store, "chat").await, expected);
        // A turn's compaction starts at its first row, in the middle of a run.
        let from = raw[raw.len() / 3].0;
        let reference = synthetic_store(&dir, "single-from.db").await;
        let single = reference
            .compact_events_single_pass("chat", from)
            .await
            .unwrap();
        let store = synthetic_store(&dir, "w7-from.db").await;
        let stats = store
            .compact_events_in_windows("chat", from, 7, std::time::Duration::ZERO, usize::MAX)
            .await
            .unwrap();
        assert_eq!(stats, single);
        assert_eq!(
            stored_rows(&store, "chat").await,
            stored_rows(&reference, "chat").await
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn a_compaction_cut_short_is_completed_by_the_next_one() {
        let dir = crate::test_support::TempRoot::new();
        let reference = synthetic_store(&dir, "single.db").await;
        let raw = stored_rows(&reference, "chat").await;
        reference
            .compact_events_single_pass("chat", 0)
            .await
            .unwrap();
        let expected = stored_rows(&reference, "chat").await;

        // Stopped after one window (a shutdown): its rows are rewritten, the
        // rest are the raw rows, untouched.
        let store = synthetic_store(&dir, "cut.db").await;
        let first = store
            .compact_events_in_windows("chat", 0, 64, std::time::Duration::ZERO, 1)
            .await
            .unwrap();
        let cut = stored_rows(&store, "chat").await;
        assert!((1..raw.len()).contains(&first.rows_before));
        assert_ne!(cut, raw);
        assert_ne!(cut, expected);
        assert_eq!(
            cut[cut.len() - (raw.len() - first.rows_before)..],
            raw[first.rows_before..]
        );
        store.compact_events("chat", 0).await.unwrap();
        assert_eq!(stored_rows(&store, "chat").await, expected);

        // A window that fails halfway (a full disk) keeps nothing of its own
        // work; the windows before it stay, and the next compaction completes.
        let path = dir.path().join("failed.db");
        let store = synthetic_store(&dir, "failed.db").await;
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .connect_with(sqlx::sqlite::SqliteConnectOptions::new().filename(&path))
            .await
            .unwrap();
        dir.register(&pool);
        // Past the long message: a window inside it reads the whole message,
        // so a failure there would leave nothing written before it.
        let threshold = raw[raw.len() * 9 / 10].0;
        sqlx::query(&format!("CREATE TRIGGER fail_late_rows BEFORE INSERT ON session_events WHEN NEW.id >= {threshold} BEGIN SELECT RAISE(FAIL, 'simulated full disk'); END"))
            .execute(&pool)
            .await
            .unwrap();
        assert!(store
            .compact_events_in_windows("chat", 0, 64, std::time::Duration::ZERO, usize::MAX)
            .await
            .is_err());
        let failed = stored_rows(&store, "chat").await;
        assert_ne!(failed, raw);
        assert_ne!(failed, expected);
        sqlx::query("DROP TRIGGER fail_late_rows")
            .execute(&pool)
            .await
            .unwrap();
        store.compact_events("chat", 0).await.unwrap();
        assert_eq!(stored_rows(&store, "chat").await, expected);
        dir.close().await;
    }

    #[tokio::test]
    async fn a_history_pass_resumes_at_the_first_skipped_session_and_vacuums_once_complete() {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("pass.db"))
            .await
            .unwrap();
        dir.register(&store.pool);
        for id in ["one", "two", "three"] {
            store.insert_session(&record(id)).await.unwrap();
            store
                .append_events(
                    id,
                    &[streamed(id, "a", "x", "t1"), streamed(id, "a", "y", "t2")],
                )
                .await
                .unwrap();
        }
        let mut seen = Vec::new();
        let total = store
            .compact_history(
                |id| std::future::ready(id == "two"),
                |id, _| seen.push(id.to_string()),
            )
            .await
            .unwrap();
        assert_eq!(seen, vec!["one", "three"]);
        assert_eq!((total.rows_before, total.rows_after), (4, 2));
        let state = store
            .kv_get("host", "history_compaction")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(state["complete"], json!(false));
        assert!(!store.vacuum_if_pending().await.unwrap());

        let mut seen = Vec::new();
        store
            .compact_history(
                |_| std::future::ready(false),
                |id, _| seen.push(id.to_string()),
            )
            .await
            .unwrap();
        assert_eq!(seen, vec!["two", "three"]);
        let state = store
            .kv_get("host", "history_compaction")
            .await
            .unwrap()
            .unwrap();
        assert_eq!(state["complete"], json!(true));
        // Two rows of a test database are not worth rewriting the file.
        assert_eq!(state["vacuumPending"], json!(false));
        assert!(!store.vacuum_if_pending().await.unwrap());

        // A complete pass is not repeated.
        let mut seen = Vec::new();
        store
            .compact_history(
                |_| std::future::ready(false),
                |id, _| seen.push(id.to_string()),
            )
            .await
            .unwrap();
        assert!(seen.is_empty());
        dir.close().await;
    }

    fn invented_owner(owner_id: &str) -> OwnedSessionRequest {
        OwnedSessionRequest {
            owner_id: owner_id.into(),
            provider_id: "claude-acp".into(),
            account_id: "invented-account".into(),
            model_id: "invented-model".into(),
            reasoning_effort: None,
            fast_mode: None,
            cwd: "/workspace".into(),
            title: "Invented owned session".into(),
            profile: super::super::execution::ExecutionProfile::NativeTextV1,
        }
    }

    #[tokio::test]
    async fn finished_benchmark_sessions_go_with_their_records_and_nothing_else_does() {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("purge.db"))
            .await
            .unwrap();
        dir.register(&store.pool);
        for (id, purpose) in [
            ("finished", "benchmark"),
            ("running", "benchmark"),
            ("unsent", "benchmark"),
            ("task", "task"),
        ] {
            store
                .insert_owned_session_for_purpose(
                    &record(id),
                    &invented_owner(&format!("{id}:1")),
                    "policy",
                    purpose,
                )
                .await
                .unwrap();
        }
        store.insert_session(&record("ordinary")).await.unwrap();
        for id in ["finished", "running", "unsent", "task", "ordinary"] {
            store
                .append_events(id, &[streamed(id, "m", "hello", "t1")])
                .await
                .unwrap();
        }
        for id in ["finished", "running", "task"] {
            store
                .reserve_dispatch(
                    &ExecutionDispatch {
                        request_key: format!("key-{id}"),
                        session_id: id.into(),
                        run_id: format!("run-{id}"),
                        user_message_id: format!("user-{id}"),
                        phase: "reserved".into(),
                        event_cursor: 0,
                        result: None,
                        error: None,
                    },
                    "prompt",
                )
                .await
                .unwrap();
        }
        for id in ["finished", "task"] {
            store
                .settle_dispatch(&format!("key-{id}"), "terminal", Some(&json!({})), None)
                .await
                .unwrap();
        }

        let mut settled = store.settled_benchmark_sessions().await.unwrap();
        settled.sort_by(|a, b| a.session_id.cmp(&b.session_id));
        assert_eq!(
            settled
                .iter()
                .map(|entry| (entry.session_id.as_str(), entry.owner_id.as_str()))
                .collect::<Vec<_>>(),
            vec![("finished", "finished:1"), ("unsent", "unsent:1")]
        );
        assert!(settled.iter().all(|entry| !entry.last_activity.is_empty()));

        // Asked for every session, the store removes only the settled
        // benchmark ones: a running turn, a task and a chat stay whole.
        let asked: Vec<String> = ["finished", "running", "unsent", "task", "ordinary"]
            .map(String::from)
            .to_vec();
        // One of them holds more events than one transaction removes.
        let more: Vec<Value> = ["m2", "m3", "m4", "m5"]
            .map(|message| streamed("finished", message, "hello", "t1"))
            .to_vec();
        store.append_events("finished", &more).await.unwrap();
        assert!(more.len() as i64 > PURGE_EVENTS);
        let purged = store.delete_benchmark_sessions(&asked).await.unwrap();
        assert_eq!((purged.sessions, purged.events), (2, 6));
        assert!(purged.bytes > 0);
        for id in ["finished", "unsent"] {
            assert!(store.get_session(id).await.unwrap().is_none(), "{id}");
            assert!(store.list_events(id).await.unwrap().is_empty(), "{id}");
            assert!(store
                .owned_session_id(&format!("{id}:1"))
                .await
                .unwrap()
                .is_none());
        }
        assert!(store
            .execution_dispatch("key-finished")
            .await
            .unwrap()
            .is_none());
        for id in ["running", "task", "ordinary"] {
            assert!(store.get_session(id).await.unwrap().is_some(), "{id}");
            assert_eq!(store.list_events(id).await.unwrap().len(), 1, "{id}");
        }
        assert!(store
            .execution_dispatch("key-running")
            .await
            .unwrap()
            .is_some());
        assert!(store
            .execution_dispatch("key-task")
            .await
            .unwrap()
            .is_some());
        // Nothing left to remove the second time.
        assert_eq!(
            store.delete_benchmark_sessions(&asked).await.unwrap(),
            PurgeStats::default()
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn deleted_history_asks_for_a_vacuum_once_it_is_worth_one() {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("freed.db"))
            .await
            .unwrap();
        dir.register(&store.pool);
        store
            .record_freed_history(VACUUM_WORTH_BYTES - 1)
            .await
            .unwrap();
        assert!(!store.vacuum_if_pending().await.unwrap());
        store.record_freed_history(1).await.unwrap();
        assert!(store.vacuum_if_pending().await.unwrap());
        // The count starts again after the VACUUM.
        assert!(!store.vacuum_if_pending().await.unwrap());
        dir.close().await;
    }

    /// A write-ahead log that grew past its limit (a long turn, a VACUUM by
    /// `flock-history`) goes back under it by itself, with no checkpoint that
    /// would hold the write lock: 11.8 GB stayed on disk after the VACUUM of
    /// 2026-11-14 because the truncating checkpoint found the log busy.
    #[tokio::test]
    async fn the_write_ahead_log_is_cut_back_once_its_pages_are_in_the_database() {
        let dir = crate::test_support::TempRoot::new();
        let path = dir.path().join("wal.db");
        let store = SessionStore::open(&path).await.unwrap();
        dir.register(&store.pool);
        let wal = path.with_extension("db-wal");
        let wal_len = || std::fs::metadata(&wal).map(|meta| meta.len()).unwrap_or(0);
        store.insert_session(&record("chat")).await.unwrap();
        // One commit larger than the limit: the log has to hold all of it.
        let megabyte = "x".repeat(1024 * 1024);
        let burst: Vec<Value> = (0..WAL_SIZE_LIMIT_BYTES / (1024 * 1024) + 8)
            .map(|_| json!({ "text": megabyte }))
            .collect();
        store.append_events("chat", &burst).await.unwrap();
        assert!(wal_len() > WAL_SIZE_LIMIT_BYTES, "{}", wal_len());

        // The commit above folded its pages into the database; the next
        // write starts the log over and leaves the file at the limit.
        store
            .append_events("chat", &[json!({ "text": "after" })])
            .await
            .unwrap();
        assert!(wal_len() <= WAL_SIZE_LIMIT_BYTES, "{}", wal_len());
        assert_eq!(
            store.list_events("chat").await.unwrap().len(),
            burst.len() + 1
        );
        dir.close().await;
    }

    /// The same for a log an earlier run left on disk, which is how the
    /// 11.8 GB of 2026-11-14 reached the next build: the first write after
    /// the open folds the log in, the one after it starts the log over.
    #[tokio::test]
    async fn an_oversized_write_ahead_log_left_by_an_earlier_run_is_cut_back() {
        let dir = crate::test_support::TempRoot::new();
        let path = dir.path().join("first.db");
        let store = SessionStore::open(&path).await.unwrap();
        dir.register(&store.pool);
        store.insert_session(&record("chat")).await.unwrap();
        let megabyte = "x".repeat(1024 * 1024);
        let burst: Vec<Value> = (0..WAL_SIZE_LIMIT_BYTES / (1024 * 1024) + 8)
            .map(|_| json!({ "text": megabyte }))
            .collect();
        store.append_events("chat", &burst).await.unwrap();
        // What an app that did not close its database leaves: the file and
        // its log, as they are.
        let left = dir.path().join("left.db");
        let left_wal = left.with_extension("db-wal");
        std::fs::copy(&path, &left).unwrap();
        std::fs::copy(path.with_extension("db-wal"), &left_wal).unwrap();
        let wal_len = || {
            std::fs::metadata(&left_wal)
                .map(|meta| meta.len())
                .unwrap_or(0)
        };
        assert!(wal_len() > WAL_SIZE_LIMIT_BYTES, "{}", wal_len());

        let reopened = SessionStore::open(&left).await.unwrap();
        dir.register(&reopened.pool);
        for text in ["one", "two"] {
            reopened
                .append_events("chat", &[json!({ "text": text })])
                .await
                .unwrap();
        }
        assert!(wal_len() <= WAL_SIZE_LIMIT_BYTES, "{}", wal_len());
        assert_eq!(
            reopened.list_events("chat").await.unwrap().len(),
            burst.len() + 2
        );
        dir.close().await;
    }

    /// And for the log the VACUUM of 2026-11-14 really left: oversized on
    /// disk and nearly empty, far below the thousand pages SQLite's own
    /// checkpoint waits for. The fold the host runs after its start is what
    /// lets the next write start the log over.
    #[tokio::test]
    async fn folding_an_oversized_and_nearly_empty_log_lets_the_next_write_cut_it_back() {
        let dir = crate::test_support::TempRoot::new();
        let path = dir.path().join("first.db");
        let store = SessionStore::open(&path).await.unwrap();
        store.insert_session(&record("chat")).await.unwrap();
        store.close().await;
        // A build without the size limit: its log keeps the size of its
        // largest commit and is written over from the start.
        let unlimited = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(&path)
                    .journal_mode(SqliteJournalMode::Wal),
            )
            .await
            .unwrap();
        dir.register(&unlimited);
        let megabyte = "x".repeat(1024 * 1024);
        let mut burst = unlimited.begin().await.unwrap();
        for _ in 0..WAL_SIZE_LIMIT_BYTES / (1024 * 1024) + 8 {
            sqlx::query("INSERT INTO session_events (session_id, created_at, payload_json) VALUES ('chat', 't', ?)")
                .bind(&megabyte)
                .execute(&mut *burst)
                .await
                .unwrap();
        }
        burst.commit().await.unwrap();
        sqlx::query("INSERT INTO session_events (session_id, created_at, payload_json) VALUES ('chat', 't', 'after')")
            .execute(&unlimited)
            .await
            .unwrap();
        let left = dir.path().join("left.db");
        let left_wal = left.with_extension("db-wal");
        std::fs::copy(&path, &left).unwrap();
        std::fs::copy(path.with_extension("db-wal"), &left_wal).unwrap();
        let wal_len = || {
            std::fs::metadata(&left_wal)
                .map(|meta| meta.len())
                .unwrap_or(0)
        };
        assert!(wal_len() > WAL_SIZE_LIMIT_BYTES, "{}", wal_len());

        let reopened = SessionStore::open(&left).await.unwrap();
        dir.register(&reopened.pool);
        let (log, folded) = reopened.fold_wal().await.unwrap();
        assert!(log < 1000, "{log}");
        assert_eq!(folded, log);
        reopened
            .append_events("chat", &[json!({ "text": "next" })])
            .await
            .unwrap();
        assert!(wal_len() <= WAL_SIZE_LIMIT_BYTES, "{}", wal_len());
        dir.close().await;
    }

    #[tokio::test]
    async fn listed_owners_survive_restart_and_ignore_copied_snapshot_ownership() {
        let dir = crate::test_support::TempRoot::new();
        let path = dir.path().join("ownership.db");
        let store = SessionStore::open(&path).await.unwrap();
        dir.register(&store.pool);
        let forged = json!({"_meta":{"executionOwner":{"kind":"task","id":"task:copied"},"other":"preserved"}});
        for (id, purpose) in [
            ("research", "benchmark"),
            ("child", "task"),
            ("hidden", "task"),
        ] {
            let mut session = record(id);
            session.snapshot = Some(forged.clone());
            session.hidden = id == "hidden";
            let owner = OwnedSessionRequest {
                owner_id: format!("{purpose}:{id}"),
                provider_id: "claude-acp".into(),
                account_id: "invented-account".into(),
                model_id: "invented-model".into(),
                reasoning_effort: Some("high".into()),
                fast_mode: Some(false),
                cwd: session.cwd.clone(),
                title: "Invented owned session".into(),
                profile: super::super::execution::ExecutionProfile::NativeTextV1,
            };
            store
                .insert_owned_session_for_purpose(&session, &owner, "invented-policy", purpose)
                .await
                .unwrap();
        }
        let mut ordinary = record("ordinary");
        ordinary.snapshot = Some(forged);
        store.insert_session(&ordinary).await.unwrap();
        store.pool.close().await;

        let restarted = SessionStore::open(&path).await.unwrap();
        dir.register(&restarted.pool);
        let listed = restarted
            .list_sessions(SessionListPart::Active, 0, 50)
            .await
            .unwrap();
        assert_eq!(listed.len(), 3);
        assert!(listed.iter().all(|session| session.id != "hidden"));
        for session in listed {
            let direct = restarted.get_session(&session.id).await.unwrap().unwrap();
            assert_eq!(
                session.snapshot, direct.snapshot,
                "list/get ownership differs for {}",
                session.id
            );
            let snapshot = session.snapshot.unwrap();
            assert_eq!(snapshot["_meta"]["other"], "preserved");
            match session.id.as_str() {
                "research" => assert_eq!(
                    snapshot["_meta"]["executionOwner"],
                    json!({"kind":"benchmark","id":"benchmark:research"})
                ),
                "child" => assert_eq!(
                    snapshot["_meta"]["executionOwner"],
                    json!({"kind":"task","id":"task:child"})
                ),
                "ordinary" => assert!(snapshot.pointer("/_meta/executionOwner").is_none()),
                _ => panic!("Unexpected listed session"),
            }
        }
        assert_eq!(
            restarted
                .get_session("hidden")
                .await
                .unwrap()
                .unwrap()
                .snapshot
                .unwrap()["_meta"]["executionOwner"],
            json!({"kind":"task","id":"task:hidden"})
        );
        assert_eq!(
            restarted
                .list_sessions(SessionListPart::Active, 1, 1)
                .await
                .unwrap()
                .len(),
            1
        );
        dir.close().await;
    }

    /// Reads the whole list a page at a time, as a client does.
    async fn read_session_list(store: &SessionStore, page_size: i64) -> Vec<SessionListPage> {
        let mut pages = Vec::new();
        let mut from = SessionListPosition::START;
        loop {
            let page = store.list_session_page(from, page_size).await.unwrap();
            let next = page.next_cursor.clone();
            pages.push(page);
            match next {
                Some(cursor) => from = SessionListPosition::from_cursor(&cursor).unwrap(),
                None => return pages,
            }
        }
    }

    #[tokio::test]
    async fn the_session_list_reads_every_unarchived_chat_before_the_archive() {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("list.db"))
            .await
            .unwrap();
        dir.register(&store.pool);
        // Three chats nobody archived, last touched long ago, and four archived
        // later: by activity alone the archive fills the first pages.
        for (id, updated_at) in [
            ("kept-1", "2026-01-01T00:00:01.000Z"),
            ("kept-2", "2026-01-01T00:00:02.000Z"),
            ("kept-3", "2026-01-01T00:00:03.000Z"),
        ] {
            let mut session = record(id);
            session.updated_at = updated_at.into();
            store.insert_session(&session).await.unwrap();
        }
        for index in 1..=4 {
            let id = format!("archived-{index}");
            store.insert_session(&record(&id)).await.unwrap();
            store.set_archived(&id, true).await.unwrap();
        }
        let mut hidden = record("hidden");
        hidden.hidden = true;
        store.insert_session(&hidden).await.unwrap();

        let pages = read_session_list(&store, 2).await;
        let ids: Vec<Vec<&str>> = pages
            .iter()
            .map(|page| {
                page.sessions
                    .iter()
                    .map(|session| session.id.as_str())
                    .collect()
            })
            .collect();
        assert_eq!(ids[0], ["kept-3", "kept-2"]);
        assert_eq!(ids[1][0], "kept-1");
        let listed: Vec<&str> = ids.concat();
        assert_eq!(listed.len(), 7, "{listed:?}");
        assert!(listed[3..].iter().all(|id| id.starts_with("archived-")));
        let mut unique = listed.clone();
        unique.sort_unstable();
        unique.dedup();
        assert_eq!(unique.len(), 7, "a chat is listed once: {listed:?}");
        // The second page holds the last unarchived chat, so a reader after
        // those alone stops there; the archive goes on for two more pages.
        assert_eq!(
            pages
                .iter()
                .map(|page| page.active_complete)
                .collect::<Vec<_>>(),
            [false, true, true, true]
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn the_session_list_ends_on_the_page_that_holds_its_last_chat() {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("list-end.db"))
            .await
            .unwrap();
        dir.register(&store.pool);
        for id in ["first", "second"] {
            store.insert_session(&record(id)).await.unwrap();
        }
        // Nothing archived: one short page, complete, with nowhere to go on to.
        let page = store
            .list_session_page(SessionListPosition::START, 50)
            .await
            .unwrap();
        assert_eq!(page.sessions.len(), 2);
        assert!(page.active_complete);
        assert_eq!(page.next_cursor, None);
        // A page the unarchived chats fill exactly cannot say they are all
        // there; the next one can.
        let pages = read_session_list(&store, 2).await;
        assert_eq!(pages.len(), 2);
        assert!(!pages[0].active_complete);
        assert!(pages[1].sessions.is_empty());
        assert!(pages[1].active_complete);
        dir.close().await;
    }

    #[test]
    fn a_session_list_cursor_is_read_back_only_in_the_form_it_was_handed_out() {
        for position in [
            SessionListPosition::START,
            SessionListPosition {
                part: SessionListPart::Active,
                offset: 400,
            },
            SessionListPosition {
                part: SessionListPart::Archived,
                offset: 71,
            },
        ] {
            assert_eq!(
                SessionListPosition::from_cursor(&position.cursor()),
                Some(position)
            );
        }
        for foreign in ["", "200", "active", "active:", "active:-1", "recent:0"] {
            assert_eq!(SessionListPosition::from_cursor(foreign), None, "{foreign}");
        }
    }

    #[tokio::test]
    async fn task_terminal_failure_is_immutable_and_public_hash_corruption_is_refused() {
        let dir = crate::test_support::TempRoot::new();
        let path = dir.path().join("task.db");
        let store = SessionStore::open(&path).await.unwrap();
        dir.register(&store.pool);
        for (session, key) in [
            ("failed-task", "failed-key"),
            ("successful-task", "successful-key"),
        ] {
            let owner = OwnedSessionRequest {
                owner_id: format!("task:{session}"),
                provider_id: "claude-acp".into(),
                account_id: "invented-account".into(),
                model_id: "invented-model".into(),
                reasoning_effort: None,
                fast_mode: None,
                cwd: "C:/invented".into(),
                title: "Invented task".into(),
                profile: super::super::execution::ExecutionProfile::NativeTextV1,
            };
            store
                .insert_owned_session_for_purpose(&record(session), &owner, "policy", "task")
                .await
                .unwrap();
            store
                .reserve_dispatch(
                    &ExecutionDispatch {
                        request_key: key.into(),
                        session_id: session.into(),
                        run_id: format!("run:{key}"),
                        user_message_id: format!("user:{key}"),
                        phase: "running".into(),
                        event_cursor: 0,
                        result: None,
                        error: None,
                    },
                    "prompt",
                )
                .await
                .unwrap();
        }
        let failure = json!({"kind":"artifact_limit"});
        let success = json!({"stopReason":"end_turn"});
        store
            .settle_task_dispatch("failed-key", "failed-task", None, Some(&failure), None, 17)
            .await
            .unwrap();
        assert!(store
            .settle_task_dispatch(
                "failed-key",
                "failed-task",
                Some(&success),
                None,
                Some("later answer"),
                18
            )
            .await
            .is_err());
        let restarted = SessionStore::open(&path).await.unwrap();
        dir.register(&restarted.pool);
        assert_eq!(
            restarted
                .execution_dispatch("failed-key")
                .await
                .unwrap()
                .unwrap()
                .error,
            Some(failure)
        );
        assert!(restarted
            .task_public_result("failed-key", "failed-task")
            .await
            .is_err());
        store
            .settle_task_dispatch(
                "successful-key",
                "successful-task",
                Some(&success),
                None,
                Some("first answer"),
                17,
            )
            .await
            .unwrap();
        store
            .mark_unsettled_dispatch_uncertain(
                "successful-key",
                &json!({"kind":"dispatch_uncertain"}),
            )
            .await
            .unwrap();
        assert_eq!(
            store
                .task_public_result("successful-key", "successful-task")
                .await
                .unwrap()
                .0,
            "first answer"
        );
        sqlx::query("UPDATE task_terminal_outputs SET result_hash='corrupted' WHERE request_key='successful-key'").execute(&store.pool).await.unwrap();
        assert!(store
            .task_public_result("successful-key", "successful-task")
            .await
            .unwrap_err()
            .contains("integrity"));
        dir.close().await;
    }

    #[tokio::test]
    async fn owned_session_and_dispatch_survive_restart_without_duplicate_admission() {
        let dir = crate::test_support::TempRoot::new();
        let path = dir.path().join("owned.db");
        let store = SessionStore::open(&path).await.unwrap();
        dir.register(&store.pool);
        let owner = OwnedSessionRequest {
            owner_id: "attempt-1".into(),
            provider_id: "claude-acp".into(),
            account_id: "account-1".into(),
            model_id: "model-1".into(),
            reasoning_effort: Some("high".into()),
            fast_mode: Some(false),
            cwd: "C:\\fixture".into(),
            title: "Benchmark".into(),
            profile: super::super::execution::ExecutionProfile::NativeTextV1,
        };
        store
            .insert_owned_session(&record("owned"), &owner, "policy")
            .await
            .unwrap();
        assert_eq!(
            store
                .owned_session_id("attempt-1")
                .await
                .unwrap()
                .as_deref(),
            Some("owned")
        );
        assert_eq!(
            store
                .get_session("owned")
                .await
                .unwrap()
                .unwrap()
                .snapshot
                .unwrap()["_meta"]["executionOwner"]["id"],
            "attempt-1"
        );
        // The unique owner and session row commit as one transaction.
        assert!(store
            .insert_owned_session(&record("duplicate"), &owner, "policy")
            .await
            .is_err());
        assert!(store.get_session("duplicate").await.unwrap().is_none());
        let dispatch = ExecutionDispatch {
            request_key: "request-1".into(),
            session_id: "owned".into(),
            run_id: "run-1".into(),
            user_message_id: "message-1".into(),
            phase: "reserved".into(),
            event_cursor: 0,
            result: None,
            error: None,
        };
        assert!(store.reserve_dispatch(&dispatch, "prompt").await.unwrap());
        assert!(!store.reserve_dispatch(&dispatch, "prompt").await.unwrap());
        assert!(store
            .reserve_dispatch(&dispatch, "different")
            .await
            .is_err());
        let mut second = dispatch.clone();
        second.request_key = "request-2".into();
        second.run_id = "run-2".into();
        second.user_message_id = "message-2".into();
        assert!(store.reserve_dispatch(&second, "prompt").await.is_err());
        store.pool.close().await;
        let restarted = SessionStore::open(&path).await.unwrap();
        dir.register(&restarted.pool);
        restarted.reconcile_execution_dispatches().await.unwrap();
        assert_eq!(
            restarted
                .execution_dispatch("request-1")
                .await
                .unwrap()
                .unwrap()
                .phase,
            "uncertain"
        );
        assert!(!restarted
            .reserve_dispatch(&dispatch, "prompt")
            .await
            .unwrap());
        restarted
            .settle_dispatch(
                "request-1",
                "terminal",
                Some(&json!({"stopReason":"end_turn"})),
                None,
            )
            .await
            .unwrap();
        restarted.reconcile_execution_dispatches().await.unwrap();
        assert_eq!(
            restarted
                .execution_dispatch("request-1")
                .await
                .unwrap()
                .unwrap()
                .phase,
            "terminal"
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn owned_evidence_pages_preserve_unknown_usage_and_cursor() {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("host.db"))
            .await
            .unwrap();
        dir.register(&store.pool);
        let owner = OwnedSessionRequest {
            owner_id: "attempt".into(),
            provider_id: "claude-acp".into(),
            account_id: "account".into(),
            model_id: "model".into(),
            reasoning_effort: None,
            fast_mode: None,
            cwd: "C:\\fixture".into(),
            title: "Benchmark".into(),
            profile: super::super::execution::ExecutionProfile::NativeTextV1,
        };
        store
            .insert_owned_session(&record("a"), &owner, "policy")
            .await
            .unwrap();
        store.append_events("a",&[event("one"),json!({"sessionId":"a","update":{"sessionUpdate":"usage_update","inputTokens":10,"_meta":{"benchmarkRawUsage":{"inputTokens":10}}}}),event("three")]).await.unwrap();
        let page = store.owned_events("a", 0, 2).await.unwrap();
        assert!(page.has_more);
        assert_eq!(page.events.len(), 2);
        assert!(page.events[1].payload["update"]
            .get("outputTokens")
            .is_none());
        let next = store.owned_events("a", page.cursor, 2).await.unwrap();
        assert!(!next.has_more);
        assert_eq!(next.events.len(), 1);
        assert!(next.cursor > page.cursor);
        assert!(store.owned_events("ordinary", 0, 2).await.is_err());
        assert!(!store.execution_policy_violation("a").await.unwrap());
        store
            .append_events(
                "a",
                &[json!({"update":{"_meta":{"executionViolation":"tool"}}})],
            )
            .await
            .unwrap();
        assert!(store.execution_policy_violation("a").await.unwrap());
        dir.close().await;
    }

    #[tokio::test]
    async fn context_usage_is_the_newest_report_of_each_figure() {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("host.db"))
            .await
            .unwrap();
        dir.register(&store.pool);
        store.insert_session(&record("a")).await.unwrap();
        store.insert_session(&record("b")).await.unwrap();
        let usage = |update: Value| {
            let mut update = update;
            update["sessionUpdate"] = json!("usage_update");
            json!({ "sessionId": "a", "update": update })
        };

        // Nothing reported: no figure, rather than an empty window.
        store.append_events("a", &[event("one")]).await.unwrap();
        assert_eq!(store.latest_context_usage("a").await.unwrap(), None);
        // A report of cost alone names no window either.
        store
            .append_events(
                "a",
                &[usage(json!({"cost":{"amount":0.1,"currency":"USD"}}))],
            )
            .await
            .unwrap();
        assert_eq!(store.latest_context_usage("a").await.unwrap(), None);

        store
            .append_events(
                "a",
                &[
                    usage(json!({"used":120000,"size":200000})),
                    event("two"),
                    // The newer report leaves the size out; it is still the
                    // window the older one named. A real is read as its integer.
                    usage(json!({"used":150500.0})),
                    event("three"),
                ],
            )
            .await
            .unwrap();
        // Another chat's report is not this chat's.
        store
            .append_events("b", &[usage(json!({"used":7,"size":9}))])
            .await
            .unwrap();
        assert_eq!(
            store.latest_context_usage("a").await.unwrap(),
            Some(ContextUsage {
                used: 150_500,
                size: Some(200_000),
            })
        );
        assert_eq!(
            store.latest_context_usage("b").await.unwrap(),
            Some(ContextUsage {
                used: 7,
                size: Some(9),
            })
        );
        assert_eq!(store.latest_context_usage("missing").await.unwrap(), None);
        dir.close().await;
    }

    #[tokio::test]
    async fn reconcile_session_usage_sums_message_usage_and_attributes_claude_cost() {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("host.db"))
            .await
            .unwrap();
        dir.register(&store.pool);
        store.insert_session(&record("grok")).await.unwrap();
        store.insert_session(&record("switched")).await.unwrap();
        store.insert_session(&record("empty")).await.unwrap();

        store
            .append_events(
                "grok",
                &[
                    json!({
                        "sessionId": "grok",
                        "update": {
                            "sessionUpdate": "message_usage",
                            "usage": {
                                "inputTokens": 1000,
                                "outputTokens": 200,
                                "cacheReadTokens": 5000,
                                "cacheWriteTokens": 100,
                                "elapsedMs": 74_000_000u64
                            },
                            "_meta": { "xaiTurnUsage": { "modelCalls": 100 } }
                        }
                    }),
                    json!({
                        "sessionId": "grok",
                        "update": {
                            "sessionUpdate": "message_usage",
                            "usage": {
                                "inputTokens": 300,
                                "outputTokens": 50,
                                "cacheReadTokens": 400,
                                "cacheWriteTokens": 0,
                                "elapsedMs": 1500
                            },
                            "_meta": { "xaiTurnUsage": { "modelCalls": 1 } }
                        }
                    }),
                ],
            )
            .await
            .unwrap();

        store
            .append_events(
                "switched",
                &[json!({
                    "sessionId": "switched",
                    "update": {
                        "sessionUpdate": "usage_update",
                        "used": 1000,
                        "size": 200000,
                        "cost": { "amount": 9.5, "currency": "usd" },
                        "_meta": { "_claude/model": "claude-opus-5" }
                    }
                })],
            )
            .await
            .unwrap();

        let reconciled = store
            .reconcile_session_usage(&[
                "grok".to_string(),
                "switched".to_string(),
                "empty".to_string(),
            ])
            .await
            .unwrap();
        assert_eq!(reconciled.len(), 3);
        let grok_usage = reconciled[0].message_usage.as_ref().unwrap();
        assert_eq!(grok_usage.input_tokens, 1300);
        assert_eq!(grok_usage.output_tokens, 250);
        assert_eq!(grok_usage.cache_tokens, 5500);
        assert_eq!(grok_usage.cache_write_tokens, 100);
        assert_eq!(grok_usage.turns, 2);
        assert_eq!(grok_usage.elapsed_ms, 1500);
        assert!(grok_usage.last_event_at.is_some());
        assert_eq!(reconciled[0].latest_cost, None);

        assert_eq!(reconciled[1].message_usage, None);
        assert_eq!(
            reconciled[1].latest_cost,
            Some(ReconciledSessionCost {
                amount: 9.5,
                currency: Some("USD".to_string()),
                provider_id: Some("claude-acp".to_string()),
            })
        );

        assert_eq!(reconciled[2].message_usage, None);
        assert_eq!(reconciled[2].latest_cost, None);
        dir.close().await;
    }

    fn record(id: &str) -> SessionRecord {
        SessionRecord {
            id: id.to_string(),
            harness: "claude-acp".to_string(),
            account_id: None,
            bridge_session_id: None,
            cwd: "C:\\work".to_string(),
            title: None,
            user_set_name: false,
            project_id: None,
            persona_id: None,
            model_id: None,
            reasoning_effort: None,
            fast_mode: None,
            legacy_model_id: None,
            hidden: false,
            created_at: "2026-09-11T00:00:00.000Z".to_string(),
            updated_at: "2026-09-11T00:00:00.000Z".to_string(),
            last_message_at: None,
            archived_at: None,
            message_count: 0,
            last_snippet: None,
            snapshot: None,
        }
    }

    #[tokio::test]
    async fn automatic_archive_rejects_changes_and_commits_once_across_reopen() {
        let dir = crate::test_support::TempRoot::new();
        let path = dir.path().join("archive.db");
        let store = SessionStore::open(&path).await.unwrap();
        dir.register(&store.pool);
        let record = record("racer");
        store.insert_session(&record).await.unwrap();
        let mut observed = ArchiveObservation {
            created_at: record.created_at,
            updated_at: record.updated_at,
            last_message_at: None,
            message_count: 0,
            event_cursor: 0,
        };

        // Force the write between the renderer's observation and the archive.
        store
            .set_title("racer", "Received new activity", true)
            .await
            .unwrap();
        assert!(!store
            .archive_if_unchanged("racer", &observed)
            .await
            .unwrap());
        let changed = store.get_session("racer").await.unwrap().unwrap();
        assert!(changed.archived_at.is_none());
        observed.updated_at = changed.updated_at;

        // A provider-started reply can append history before its summary changes.
        store
            .append_events("racer", &[event("new message")])
            .await
            .unwrap();
        assert!(!store
            .archive_if_unchanged("racer", &observed)
            .await
            .unwrap());
        observed.event_cursor = store.archive_event_cursor("racer").await.unwrap();

        store.set_archived("racer", true).await.unwrap();
        assert!(!store
            .archive_if_unchanged("racer", &observed)
            .await
            .unwrap());
        store.set_archived("racer", false).await.unwrap();
        assert!(!store
            .archive_if_unchanged("racer", &observed)
            .await
            .unwrap());
        let restored = store.get_session("racer").await.unwrap().unwrap();
        assert!(restored.archived_at.is_none());
        observed.updated_at = restored.updated_at.clone();

        sqlx::query("CREATE TRIGGER refuse_archive AFTER UPDATE OF archived_at ON sessions BEGIN SELECT RAISE(ABORT, 'test rollback'); END")
            .execute(&store.pool).await.unwrap();
        assert!(store
            .archive_if_unchanged("racer", &observed)
            .await
            .is_err());
        let after_failure = store.get_session("racer").await.unwrap().unwrap();
        assert_eq!(after_failure.updated_at, restored.updated_at);
        assert!(after_failure.archived_at.is_none());
        sqlx::query("DROP TRIGGER refuse_archive")
            .execute(&store.pool)
            .await
            .unwrap();

        let reopened = SessionStore::open(&path).await.unwrap();
        dir.register(&reopened.pool);
        assert!(reopened
            .archive_if_unchanged("racer", &observed)
            .await
            .unwrap());
        let archived = reopened.get_session("racer").await.unwrap().unwrap();
        assert!(archived.archived_at.is_some());
        assert!(!store
            .archive_if_unchanged("racer", &observed)
            .await
            .unwrap());
        assert_eq!(
            store
                .get_session("racer")
                .await
                .unwrap()
                .unwrap()
                .archived_at,
            archived.archived_at
        );
        dir.close().await;
    }

    fn event(text: &str) -> Value {
        json!({
            "sessionId": "a",
            "update": {
                "sessionUpdate": "user_message_chunk",
                "content": { "type": "text", "text": text },
            }
        })
    }

    async fn store_with_history() -> (crate::test_support::TempRoot, SessionStore) {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("host.db"))
            .await
            .expect("open store");
        dir.register(&store.pool);
        // 2026-09-11T00:00:10Z is Unix 1789084810.
        let history = vec![
            ("2026-09-11T00:00:09.500Z".to_string(), event("one")),
            ("2026-09-11T00:00:10.000Z".to_string(), event("two")),
            ("2026-09-11T00:00:11.250Z".to_string(), event("three")),
        ];
        store
            .import_session(&record("a"), &history)
            .await
            .expect("import");
        store.insert_session(&record("b")).await.expect("insert");
        (dir, store)
    }

    async fn texts_and_times(store: &SessionStore, id: &str) -> Vec<(String, String)> {
        sqlx::query(
            "SELECT created_at, payload_json FROM session_events WHERE session_id = ? ORDER BY id",
        )
        .bind(id)
        .fetch_all(&store.pool)
        .await
        .expect("read")
        .iter()
        .map(|row| {
            let payload: Value =
                serde_json::from_str(&row.get::<String, _>("payload_json")).expect("json");
            assert_eq!(payload["sessionId"], id);
            (
                payload["update"]["content"]["text"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string(),
                row.get::<String, _>("created_at"),
            )
        })
        .collect()
    }

    #[tokio::test]
    async fn switching_accounts_preserves_history_settings_and_marks_context_for_transfer() {
        let (dir, store) = store_with_history().await;
        store.set_model("a", Some("claude-sonnet")).await.unwrap();
        store
            .set_run_settings("a", Some("high"), Some(true))
            .await
            .unwrap();
        let before = store.list_events("a").await.unwrap();
        let snapshot = json!({"models":{"currentModelId":"claude-sonnet"}});
        store
            .switch_account("a", "account-two", "native-two", &snapshot)
            .await
            .unwrap();
        let switched = store.get_session("a").await.unwrap().unwrap();
        assert_eq!(switched.account_id.as_deref(), Some("account-two"));
        assert_eq!(switched.bridge_session_id.as_deref(), Some("native-two"));
        assert_eq!(switched.model_id.as_deref(), Some("claude-sonnet"));
        assert_eq!(switched.reasoning_effort.as_deref(), Some("high"));
        assert_eq!(switched.fast_mode, Some(true));
        assert_eq!(store.list_events("a").await.unwrap(), before);
        assert!(store.carryover_pending("a").await.unwrap());
        assert_eq!(
            store.get_session("b").await.unwrap().unwrap().account_id,
            None
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn saved_account_identity_survives_store_reopen_and_unassigned_chats_stay_unbound() {
        let dir = crate::test_support::TempRoot::new();
        let path = dir.path().join("host.db");
        let store = SessionStore::open(&path).await.unwrap();
        dir.register(&store.pool);
        let mut managed = record("managed");
        managed.account_id = Some("account-one".into());
        store.insert_session(&managed).await.unwrap();
        store.insert_session(&record("legacy")).await.unwrap();
        store.pool.close().await;
        let reopened = SessionStore::open(&path).await.unwrap();
        dir.register(&reopened.pool);
        assert_eq!(
            reopened
                .get_session("managed")
                .await
                .unwrap()
                .unwrap()
                .account_id
                .as_deref(),
            Some("account-one")
        );
        assert_eq!(
            reopened
                .get_session("legacy")
                .await
                .unwrap()
                .unwrap()
                .account_id,
            None
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn adopting_an_account_hands_the_history_over_and_never_replaces_one() {
        let (dir, store) = store_with_history().await;
        store
            .set_bridge_session_id("a", Some("imported-native"))
            .await
            .unwrap();
        assert!(store.adopt_account("a", "account-one").await.unwrap());
        let adopted = store.get_session("a").await.unwrap().unwrap();
        assert_eq!(adopted.account_id.as_deref(), Some("account-one"));
        assert_eq!(adopted.bridge_session_id, None);
        assert!(store.carryover_pending("a").await.unwrap());

        assert!(!store.adopt_account("a", "account-two").await.unwrap());
        assert_eq!(
            store
                .get_session("a")
                .await
                .unwrap()
                .unwrap()
                .account_id
                .as_deref(),
            Some("account-one")
        );
        assert!(!store.adopt_account("missing", "account-one").await.unwrap());
        dir.close().await;
    }

    #[tokio::test]
    async fn switching_an_unknown_chat_cannot_reassign_another_chats_account() {
        let (dir, store) = store_with_history().await;
        assert!(store
            .switch_account("missing", "account-two", "native", &json!({}))
            .await
            .is_err());
        assert_eq!(
            store.get_session("a").await.unwrap().unwrap().account_id,
            None
        );
        assert!(!store.carryover_pending("a").await.unwrap());
        dir.close().await;
    }

    #[tokio::test]
    async fn a_fork_keeps_the_history_and_its_times() {
        let (dir, store) = store_with_history().await;
        store.copy_events("a", "b", None).await.expect("copy");
        let copied = texts_and_times(&store, "b").await;
        assert_eq!(copied, texts_and_times(&store, "a").await);
        assert_eq!(copied.len(), 3);
        assert_eq!(copied[0].1, "2026-09-11T00:00:09.500Z");
        let fork = store.get_session("b").await.unwrap().unwrap();
        assert_eq!(fork.message_count, 1);
        assert_eq!(fork.last_snippet.as_deref(), Some("onetwothree"));
        dir.close().await;
    }

    #[tokio::test]
    async fn history_pages_keep_whole_prompts_and_are_stable_after_appends() {
        let (dir, store) = store_with_history().await;
        let mut expected = Vec::new();
        for turn in 0..45 {
            for part in 0..2 {
                expected.push(serde_json::json!({"sessionId":"paged","update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":format!("{turn}:{part}")},"_meta":{"distill":{"messageId":format!("u-{turn}")}}}}));
            }
            expected.push(serde_json::json!({"sessionId":"paged","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":format!("reply-{turn}")},"_meta":{"distill":{"assistantMessageId":format!("a-{turn}")}}}}));
        }
        store.append_events("paged", &expected).await.unwrap();
        let latest = store.history_page("paged", None).await.unwrap();
        assert_eq!(latest.events.len(), 60);
        let cursor = latest.older_cursor.unwrap();
        let mut actual: Vec<Value> = latest
            .events
            .iter()
            .map(|event| serde_json::from_str(event.get()).unwrap())
            .collect();
        store.append_events("paged", &[serde_json::json!({"sessionId":"paged","update":{"sessionUpdate":"notice","title":"new"}})]).await.unwrap();
        let middle = store.history_page("paged", Some(cursor)).await.unwrap();
        assert_eq!(middle.events.len(), 60);
        let first = store
            .history_page("paged", middle.older_cursor)
            .await
            .unwrap();
        assert_eq!(first.events.len(), 15);
        assert!(first.older_cursor.is_none());
        let mut prefix: Vec<Value> = first
            .events
            .iter()
            .chain(middle.events.iter())
            .map(|event| serde_json::from_str(event.get()).unwrap())
            .collect();
        prefix.append(&mut actual);
        assert_eq!(prefix, expected);
        dir.close().await;
    }

    #[tokio::test]
    async fn background_task_lists_of_earlier_builds_are_left_out_of_an_opened_chat() {
        let (dir, store) = store_with_history().await;
        let info = |update: Value| {
            let mut update = update;
            update["sessionUpdate"] = json!("session_info_update");
            json!({"sessionId": "tasks", "update": update})
        };
        let list = |state: &str| json!([{"id": "job", "state": state, "name": "Invented build"}]);
        let between_turns = info(json!({"_meta": {"backgroundTasks": list("running")}}));
        let in_a_turn = info(json!({"_meta": {
            "backgroundTasks": list("completed"),
            "distill": {"assistantMessageId": "a", "created": "t2", "messageId": "m", "runId": "r"},
        }}));
        // What closes the reply of a bridge that went away is no mere list.
        let disconnected = info(json!({"_meta": {
            "backgroundTasks": list("interrupted"), "backgroundDisconnected": true, "activeRunId": null,
        }}));
        let prompt = json!({"sessionId": "tasks", "update": {"sessionUpdate": "user_message_chunk", "content": {"type": "text", "text": "Build it"}, "_meta": {"distill": {"messageId": "m", "created": "t0"}}}});
        let events = [
            prompt.clone(),
            streamed("tasks", "a", "Under ", "t1"),
            in_a_turn.clone(),
            between_turns.clone(),
            streamed("tasks", "a", "way", "t3"),
            disconnected.clone(),
            between_turns,
            in_a_turn,
        ];
        let ids = store.append_events("tasks", &events).await.unwrap();
        let shown = vec![
            prompt,
            streamed("tasks", "a", "Under way", "t3"),
            disconnected,
        ];

        let page = store.history_page("tasks", None).await.unwrap();
        let paged: Vec<Value> = page
            .events
            .iter()
            .map(|event| serde_json::from_str(event.get()).unwrap())
            .collect();
        assert_eq!(paged, shown);
        assert_eq!(page.high_water_event_id, ids[7]);
        let (replayed, count) = store.replay_payloads("tasks").await.unwrap();
        let replayed: Vec<Value> = replayed
            .iter()
            .map(|event| serde_json::from_str(event).unwrap())
            .collect();
        assert_eq!(replayed, shown);
        assert_eq!(count, 4);
        // Reading leaves the log as it is.
        assert_eq!(store.list_events("tasks").await.unwrap(), events);
        dir.close().await;
    }

    #[tokio::test]
    async fn deferred_results_are_read_by_session_and_leave_export_unchanged() {
        let (dir, store) = store_with_history().await;
        let original = serde_json::json!({"sessionId":"large","update":{"sessionUpdate":"tool_call_update","toolCallId":"tool","status":"completed","rawOutput":"x".repeat(100_000)}});
        let ids = store
            .append_events("large", std::slice::from_ref(&original))
            .await
            .unwrap();
        let page = store.history_page("large", None).await.unwrap();
        let event: Value = serde_json::from_str(page.events[0].get()).unwrap();
        assert!(event["update"]["rawOutput"].is_null());
        assert_eq!(event["update"]["_meta"]["distill"]["resultEventId"], ids[0]);
        assert_eq!(
            store.history_event("large", ids[0]).await.unwrap(),
            original
        );
        assert!(store.history_event("a", ids[0]).await.is_err());
        assert_eq!(store.list_events("large").await.unwrap(), vec![original]);
        dir.close().await;
    }

    #[tokio::test]
    async fn a_fork_rolls_back_instead_of_silently_omitting_corrupt_history() {
        let (dir, store) = store_with_history().await;
        sqlx::query("UPDATE session_events SET payload_json = 'malformed' WHERE id = (SELECT MAX(id) FROM session_events WHERE session_id = 'a')")
            .execute(&store.pool).await.unwrap();
        assert!(store
            .copy_events("a", "b", None)
            .await
            .unwrap_err()
            .contains("malformed"));
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM session_events WHERE session_id = 'b'")
                .fetch_one(&store.pool)
                .await
                .unwrap();
        assert_eq!(count, 0);
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM session_events WHERE session_id = 'a'")
                .fetch_one(&store.pool)
                .await
                .unwrap();
        assert_eq!(count, 3);
        dir.close().await;
    }

    #[tokio::test]
    async fn a_fork_from_a_message_drops_what_came_after_it() {
        let (dir, store) = store_with_history().await;
        store
            .copy_events("a", "b", Some(ForkBoundary::BeforeSecond(1_789_084_810)))
            .await
            .expect("copy");
        let copied: Vec<String> = texts_and_times(&store, "b")
            .await
            .into_iter()
            .map(|(text, _)| text)
            .collect();
        assert_eq!(copied, vec!["one".to_string()]);
        dir.close().await;
    }

    #[tokio::test]
    async fn exact_forks_separate_same_timestamp_messages_and_keep_all_reply_pieces() {
        let (dir, store) = store_with_history().await;
        let stamp = "2026-09-11T00:00:09.500Z".to_string();
        let mut prompt = event("prompt");
        prompt["update"]["messageId"] = json!("shared-id");
        let mut reply = event("reply");
        reply["update"]["sessionUpdate"] = json!("agent_message_chunk");
        reply["update"]["_meta"]["distill"] =
            json!({ "messageId": "shared-id", "assistantMessageId": "shared-id" });
        let mut thought = reply.clone();
        thought["update"]["sessionUpdate"] = json!("agent_thought_chunk");
        thought["update"]["content"]["text"] = json!("thinking");
        let mut later = event("next prompt");
        later["update"]["messageId"] = json!("next-id");
        let history: Vec<_> = [prompt, thought, reply, later]
            .into_iter()
            .map(|event| (stamp.clone(), event))
            .collect();
        store
            .import_session(&record("source"), &history)
            .await
            .unwrap();
        store.insert_session(&record("reply-fork")).await.unwrap();
        store.insert_session(&record("prompt-fork")).await.unwrap();
        let reply_end = store
            .message_last_event("source", MessageSide::Assistant, "shared-id")
            .await
            .unwrap();
        let prompt_end = store
            .message_last_event("source", MessageSide::User, "shared-id")
            .await
            .unwrap();
        assert!(prompt_end < reply_end);
        store
            .copy_events(
                "source",
                "reply-fork",
                Some(ForkBoundary::ThroughEvent(reply_end)),
            )
            .await
            .unwrap();
        store
            .copy_events(
                "source",
                "prompt-fork",
                Some(ForkBoundary::ThroughEvent(prompt_end)),
            )
            .await
            .unwrap();
        let texts = |rows: Vec<(String, String)>| {
            rows.into_iter().map(|(text, _)| text).collect::<Vec<_>>()
        };
        assert_eq!(
            texts(texts_and_times(&store, "reply-fork").await),
            ["prompt", "thinking", "reply"]
        );
        assert_eq!(
            texts(texts_and_times(&store, "prompt-fork").await),
            ["prompt"]
        );
        assert!(store
            .message_last_event("source", MessageSide::Assistant, "missing")
            .await
            .is_err());
        assert_eq!(store.list_events("source").await.unwrap().len(), 4);
        dir.close().await;
    }

    #[tokio::test]
    async fn streaming_replay_preserves_content_across_many_database_rows() {
        let (dir, store) = store_with_history().await;
        let events: Vec<_> = (0..5000)
            .map(|index| {
                json!({
                    "sessionId": "replay",
                    "update": { "sessionUpdate": "agent_message_chunk", "messageId": "reply",
                        "content": { "type": "text", "text": format!("piece-{index} ") } }
                })
            })
            .collect();
        store.insert_session(&record("replay")).await.unwrap();
        store.append_events("replay", &events).await.unwrap();
        let (replayed, count) = store.replay_payloads("replay").await.unwrap();
        assert_eq!(count, events.len());
        assert!(replayed.len() < 10);
        let text: String = replayed
            .iter()
            .map(|payload| {
                let event: Value = serde_json::from_str(payload).unwrap();
                event["update"]["content"]["text"]
                    .as_str()
                    .unwrap()
                    .to_string()
            })
            .collect();
        let expected: String = (0..5000).map(|index| format!("piece-{index} ")).collect();
        assert_eq!(text, expected);
        assert_eq!(store.list_events("replay").await.unwrap(), events);
        dir.close().await;
    }

    #[tokio::test]
    async fn a_directory_move_preserves_history_and_carries_it_to_the_fresh_bridge() {
        let (dir, store) = store_with_history().await;
        let history = store.list_events("a").await.unwrap();
        store
            .set_bridge_session_id("a", Some("old-bridge"))
            .await
            .unwrap();
        store.touch("a", 1, Some("history")).await.unwrap();
        store.move_working_dir("a", "C:\\new").await.unwrap();
        let moved = store.get_session("a").await.unwrap().unwrap();
        assert_eq!(moved.cwd, "C:\\new");
        assert!(moved.bridge_session_id.is_none());
        assert!(store.carryover_pending("a").await.unwrap());
        assert_eq!(store.list_events("a").await.unwrap(), history);
        dir.close().await;
    }

    #[tokio::test]
    async fn a_truncated_fork_uses_only_copied_message_metadata() {
        let (dir, store) = store_with_history().await;
        // Each source row has its own stable message identity.
        sqlx::query("UPDATE session_events SET payload_json = json_set(payload_json, '$.update.messageId', CAST(id AS TEXT)) WHERE session_id = 'a'")
            .execute(&store.pool).await.unwrap();
        store.touch("a", 30, Some("future text")).await.unwrap();
        store
            .copy_events("a", "b", Some(ForkBoundary::BeforeSecond(1_789_084_810)))
            .await
            .unwrap();
        let fork = store.get_session("b").await.unwrap().unwrap();
        assert_eq!(fork.message_count, 1);
        assert_eq!(fork.last_snippet.as_deref(), Some("one"));
        assert!(store.carryover_pending("b").await.unwrap());
        assert_eq!(
            store.get_session("a").await.unwrap().unwrap().message_count,
            30
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn an_unstarted_session_moves_to_another_harness_without_its_old_events() {
        let (dir, store) = store_with_history().await;
        store
            .append_events("b", &[event("commands")])
            .await
            .expect("event");
        let snapshot = json!({ "models": { "currentModelId": "gpt-5" } });
        let started = store
            .rebind_session("b", "codex-acp", None, "codex-1", Some("gpt-5"), &snapshot)
            .await
            .expect("rebind");
        assert!(!started);
        let moved = store.get_session("b").await.expect("read").expect("row");
        assert_eq!(moved.harness, "codex-acp");
        assert_eq!(moved.bridge_session_id.as_deref(), Some("codex-1"));
        assert_eq!(moved.model_id.as_deref(), Some("gpt-5"));
        assert_eq!(moved.snapshot, Some(snapshot));
        assert!(store.list_events("b").await.expect("events").is_empty());
        // Nothing was said, so there is nothing to hand the new agent.
        assert!(!store.carryover_pending("b").await.expect("pending"));
        dir.close().await;
    }

    #[tokio::test]
    async fn a_session_with_messages_moves_with_its_transcript_and_owes_it_to_the_new_agent() {
        let (dir, store) = store_with_history().await;
        store.touch("a", 1, Some("one")).await.expect("touch");
        store
            .set_run_settings("a", Some("xhigh"), Some(true))
            .await
            .expect("settings");
        let about_the_old_agent =
            |kind: &str| json!({ "sessionId": "a", "update": { "sessionUpdate": kind } });
        store
            .append_events(
                "a",
                &[
                    about_the_old_agent("config_option_update"),
                    about_the_old_agent("current_mode_update"),
                ],
            )
            .await
            .expect("events");
        // A row that is not JSON must not fail the move.
        sqlx::query("INSERT INTO session_events (session_id, created_at, payload_json) VALUES ('a', 'x', 'not json')")
            .execute(&store.pool)
            .await
            .expect("raw row");

        let started = store
            .rebind_session("a", "codex-acp", None, "codex-1", Some("gpt-5"), &json!({}))
            .await
            .expect("rebind");
        assert!(started);
        let moved = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(moved.harness, "codex-acp");
        assert_eq!(moved.bridge_session_id.as_deref(), Some("codex-1"));
        // The effort and fast toggle were the old harness's words.
        assert_eq!(moved.reasoning_effort, None);
        assert_eq!(moved.fast_mode, None);
        assert_eq!(moved.message_count, 1);
        // The conversation stays; what the old agent said about itself goes.
        assert_eq!(store.list_events("a").await.expect("events").len(), 3);

        assert!(store.carryover_pending("a").await.expect("pending"));
        store.clear_carryover("a").await.expect("clear");
        assert!(!store.carryover_pending("a").await.expect("pending"));
        dir.close().await;
    }

    #[tokio::test]
    async fn a_session_that_is_gone_is_not_moved_anywhere() {
        let (dir, store) = store_with_history().await;
        let moved = store
            .rebind_session("nobody", "codex-acp", None, "codex-1", None, &json!({}))
            .await;
        assert!(moved.is_err());
        // Nothing of anyone else's was touched on the way to finding that out.
        assert_eq!(store.list_events("a").await.expect("events").len(), 3);
        dir.close().await;
    }

    /// sqlx stores the checksum of every migration it applies and refuses to
    /// open a database whose applied migration no longer matches its file —
    /// comments included. A rename sweep once reworded a comment in
    /// `session_selection` and every existing install stopped starting. A
    /// migration that has shipped is frozen; this is what says so at test time
    /// instead of at the operator's next launch. New migrations are appended
    /// here once they ship.
    #[test]
    fn a_shipped_migration_is_never_edited() {
        const SHIPPED: &[(i64, &str)] = &[
            (20260904000000, "06b3b3d5988b76720d7b755b70a222241d9c81a63aa796d4eeff9cbdd7784a6347036d1a024ed549834d1fc1e4b1174e"),
            (20260914000000, "c0ce78fac3f4997f7756256844dc51018683db031fa6eef2dd19cf4c364d6a9a5ef1bef9fdb491ff226c6c51d2a5ed81"),
            (20260920000000, "2187befa6dc6279fcf5081f84f59a39442234f43c5908ced65552a3863fe7c714329f3ac5ef009419a72fb639f3b5e6c"),
            (20260921000000, "fde7069ba22b957f9764e612a98a8ce196ebe85d6fdb4a3cb84e23606bf780f2ca032ca06b102b08214fd6027d5a82da"),
            (20260922000000, "fc575418b13a5a55fb346f73e2e5e5ea61f1db988a3a16009ffce24ce80ecbffbca7d472ad2c8c8aaca91ce0d8fc8059"),
        ];
        let migrator = sqlx::migrate!("./migrations_agent_host");
        for (version, checksum) in SHIPPED {
            let migration = migrator
                .iter()
                .find(|migration| migration.version == *version)
                .unwrap_or_else(|| panic!("shipped migration {version} is gone"));
            assert_eq!(
                hex::encode(&migration.checksum),
                *checksum,
                "migration {version} changed after it shipped; restore the file and add a new migration instead"
            );
        }
    }

    #[tokio::test]
    async fn retiring_system_accounts_preserves_transcripts_and_saved_account_bindings() {
        let (dir, store) = store_with_history().await;
        let before = store.list_events("a").await.unwrap();
        sqlx::query("UPDATE sessions SET harness = 'codex-acp', account_id = 'system:codex-acp' WHERE id = 'a'")
            .execute(&store.pool).await.unwrap();
        sqlx::query("UPDATE sessions SET account_id = 'saved-account' WHERE id = 'b'")
            .execute(&store.pool)
            .await
            .unwrap();
        sqlx::query(include_str!(
            "../../../migrations_agent_host/20260929000000_retire_system_accounts.sql"
        ))
        .execute(&store.pool)
        .await
        .unwrap();
        assert_eq!(
            store.get_session("a").await.unwrap().unwrap().account_id,
            None
        );
        assert_eq!(
            store
                .get_session("b")
                .await
                .unwrap()
                .unwrap()
                .account_id
                .as_deref(),
            Some("saved-account")
        );
        assert_eq!(store.list_events("a").await.unwrap(), before);
        store
            .switch_account("a", "saved-account", "new-native-session", &json!({}))
            .await
            .unwrap();
        assert_eq!(store.list_events("a").await.unwrap(), before);
        assert!(store.carryover_pending("a").await.unwrap());
        dir.close().await;
    }

    #[tokio::test]
    async fn the_cleanup_migration_drops_command_lists_and_nothing_else() {
        let (dir, store) = store_with_history().await;
        let command_list = json!({
            "sessionId": "b",
            "update": { "sessionUpdate": "available_commands_update", "availableCommands": [] },
        });
        let quoting_it = json!({
            "sessionId": "b",
            "update": {
                "sessionUpdate": "agent_message_chunk",
                "content": { "type": "text", "text": "\"available_commands_update\"" },
            },
        });
        for payload in [
            command_list.to_string(),
            quoting_it.to_string(),
            // Not JSON at all: must neither match nor fail the statement.
            "\"available_commands_update\" {".to_string(),
        ] {
            sqlx::query(
                "INSERT INTO session_events (session_id, created_at, payload_json) VALUES ('b', '2026-09-20T00:00:00.000Z', ?)",
            )
            .bind(payload)
            .execute(&store.pool)
            .await
            .expect("insert");
        }

        sqlx::query(include_str!(
            "../../../migrations_agent_host/20260920000000_drop_command_list_events.sql"
        ))
        .execute(&store.pool)
        .await
        .expect("the migration runs over rows that are not JSON");

        let left: Vec<String> = sqlx::query(
            "SELECT payload_json FROM session_events WHERE session_id = 'b' ORDER BY id",
        )
        .fetch_all(&store.pool)
        .await
        .expect("read")
        .iter()
        .map(|row| row.get("payload_json"))
        .collect();
        assert_eq!(
            left,
            [
                quoting_it.to_string(),
                "\"available_commands_update\" {".to_string()
            ]
        );
        assert_eq!(store.list_events("a").await.expect("events").len(), 3);
        dir.close().await;
    }

    #[tokio::test]
    async fn the_rename_migration_moves_stored_names_and_leaves_prose_about_them() {
        let (dir, store) = store_with_history().await;
        let stored = json!({
            "sessionId": "b",
            "update": {
                "sessionUpdate": "user_message_chunk",
                "content": {
                    "type": "text",
                    "text": "see berd://session/abc and the \"berdctl_cross_session\" origin",
                },
                "_meta": {
                    "origin": "berdctl_cross_session",
                    "berdSenderLabel": "Planner",
                    "berdDeliveryId": "d-1",
                },
            },
        });
        sqlx::query(
            "INSERT INTO session_events (session_id, created_at, payload_json) VALUES ('b', '2026-09-20T00:00:00.000Z', ?)",
        )
        .bind(stored.to_string())
        .execute(&store.pool)
        .await
        .expect("insert");

        sqlx::query(include_str!(
            "../../../migrations_agent_host/20260921000000_rename_upstream_names.sql"
        ))
        .execute(&store.pool)
        .await
        .expect("migrate");

        let payload: String =
            sqlx::query("SELECT payload_json FROM session_events WHERE session_id = 'b'")
                .fetch_one(&store.pool)
                .await
                .expect("read")
                .get("payload_json");
        let migrated: Value = serde_json::from_str(&payload).expect("still json");
        let update = &migrated["update"];
        assert_eq!(update["_meta"]["origin"], "distillctl_cross_session");
        assert_eq!(update["_meta"]["distillSenderLabel"], "Planner");
        assert_eq!(update["_meta"]["distillDeliveryId"], "d-1");
        assert!(update["_meta"].get("berdSenderLabel").is_none());
        assert_eq!(
            update["content"]["text"],
            format!(
                "see {}://session/abc and the \"berdctl_cross_session\" origin",
                ["dis", "till"].concat()
            )
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn a_session_stored_before_the_run_settings_existed_reads_back_with_none() {
        let (dir, store) = store_with_history().await;
        let existing = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(existing.reasoning_effort, None);
        assert_eq!(existing.fast_mode, None);
        assert_eq!(existing.legacy_model_id, None);
        dir.close().await;
    }

    #[tokio::test]
    async fn the_effort_and_the_fast_toggle_are_stored_and_cleared_on_their_own() {
        let (dir, store) = store_with_history().await;
        store
            .set_run_settings("a", Some("xhigh"), Some(true))
            .await
            .expect("run settings");
        let stored = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(stored.reasoning_effort.as_deref(), Some("xhigh"));
        assert_eq!(stored.fast_mode, Some(true));

        // A model with no effort control says so; the fast toggle it does have
        // is not disturbed by that.
        store.set_reasoning_effort("a", None).await.expect("effort");
        let narrowed = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(narrowed.reasoning_effort, None);
        assert_eq!(narrowed.fast_mode, Some(true));

        store.set_fast_mode("a", Some(false)).await.expect("fast");
        assert_eq!(
            store
                .get_session("a")
                .await
                .expect("read")
                .expect("row")
                .fast_mode,
            Some(false)
        );

        // Another session is left alone by all of it.
        let untouched = store.get_session("b").await.expect("read").expect("row");
        assert_eq!(untouched.reasoning_effort, None);
        assert_eq!(untouched.fast_mode, None);
        dir.close().await;
    }

    #[tokio::test]
    async fn splitting_a_folded_model_id_keeps_the_original_and_happens_once() {
        let (dir, store) = store_with_history().await;
        store
            .set_model("a", Some("gpt-5.6-sol[xhigh]"))
            .await
            .expect("model");
        assert!(store
            .split_legacy_model_id("a", "gpt-5.6-sol", "xhigh")
            .await
            .expect("split"));
        let split = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(split.model_id.as_deref(), Some("gpt-5.6-sol"));
        assert_eq!(split.reasoning_effort.as_deref(), Some("xhigh"));
        assert_eq!(split.legacy_model_id.as_deref(), Some("gpt-5.6-sol[xhigh]"));

        // Asked again — after a move to another model, say — it changes
        // nothing and says so.
        store
            .set_model("a", Some("gpt-5.6-luna[low]"))
            .await
            .expect("model");
        assert!(!store
            .split_legacy_model_id("a", "gpt-5.6-luna", "low")
            .await
            .expect("split"));
        let kept = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(kept.model_id.as_deref(), Some("gpt-5.6-luna[low]"));
        assert_eq!(kept.reasoning_effort.as_deref(), Some("xhigh"));
        assert_eq!(kept.legacy_model_id.as_deref(), Some("gpt-5.6-sol[xhigh]"));
        dir.close().await;
    }

    #[tokio::test]
    async fn a_batch_of_events_is_stored_in_order_under_the_ids_it_reports() {
        let (dir, store) = store_with_history().await;
        let of_b = |text: &str| {
            let mut payload = event(text);
            payload["sessionId"] = json!("b");
            payload
        };
        let ids = store
            .append_events("b", &[of_b("first"), of_b("second")])
            .await
            .expect("append");
        assert_eq!(ids.len(), 2);
        assert!(ids[0] < ids[1], "{ids:?}");
        let stored: Vec<String> = texts_and_times(&store, "b")
            .await
            .into_iter()
            .map(|(text, _)| text)
            .collect();
        assert_eq!(stored, vec!["first".to_string(), "second".to_string()]);
        assert!(store
            .append_events("b", &[])
            .await
            .expect("empty append")
            .is_empty());
        dir.close().await;
    }

    #[tokio::test]
    async fn a_prompt_the_bridge_rejects_leaves_no_trace_in_the_log_or_the_count() {
        let (dir, store) = store_with_history().await;
        let of_b = |text: &str| {
            let mut payload = event(text);
            payload["sessionId"] = json!("b");
            payload
        };
        // Session b already carries one accepted message.
        store
            .append_events("b", &[of_b("accepted")])
            .await
            .expect("append");
        store.touch("b", 1, Some("accepted")).await.expect("touch");

        let undo = store
            .touch_undo("b")
            .await
            .expect("read")
            .expect("session b exists");
        assert_eq!(undo.message_count, 1);
        assert_eq!(undo.last_snippet.as_deref(), Some("accepted"));

        // A send the bridge then rejects: recorded first, withdrawn after.
        let rejected = store
            .append_events("b", &[of_b("rejected"), of_b("second block")])
            .await
            .expect("append");
        store.touch("b", 1, Some("rejected")).await.expect("touch");
        store
            .discard_prompt("b", &rejected, &undo)
            .await
            .expect("discard");

        let stored: Vec<String> = texts_and_times(&store, "b")
            .await
            .into_iter()
            .map(|(text, _)| text)
            .collect();
        assert_eq!(stored, vec!["accepted".to_string()]);
        let after = store
            .touch_undo("b")
            .await
            .expect("read")
            .expect("session b exists");
        assert_eq!(after.message_count, 1);
        assert_eq!(after.last_snippet.as_deref(), Some("accepted"));
        assert_eq!(after.updated_at, undo.updated_at);
        assert_eq!(after.last_message_at, undo.last_message_at);
        // The other session's history is none of the discard's business.
        assert_eq!(texts_and_times(&store, "a").await.len(), 3);
        dir.close().await;
    }

    #[tokio::test]
    async fn deleting_a_session_takes_its_events_with_it() {
        let (dir, store) = store_with_history().await;
        assert_eq!(texts_and_times(&store, "a").await.len(), 3);
        store.delete_session("a").await.expect("delete");
        assert!(store.get_session("a").await.expect("get").is_none());
        // The schema has no cascade, so the events only go if the delete takes
        // them: orphan rows here are never read, listed or reclaimed again.
        assert!(texts_and_times(&store, "a").await.is_empty());
        assert!(store.get_session("b").await.expect("get").is_some());
        dir.close().await;
    }

    #[tokio::test]
    async fn a_bridge_session_can_be_recorded_and_given_up_again() {
        let (dir, store) = store_with_history().await;
        store
            .set_bridge_session_id("b", Some("bridge-1"))
            .await
            .expect("record");
        assert_eq!(
            store
                .get_session("b")
                .await
                .expect("read")
                .expect("row")
                .bridge_session_id
                .as_deref(),
            Some("bridge-1")
        );

        // A chat that moved folders lets go of its bridge session for good: the
        // row must stop naming it, or the next attach resumes it and the chat
        // keeps running in the folder it was created in.
        store.set_bridge_session_id("b", None).await.expect("clear");
        assert_eq!(
            store
                .get_session("b")
                .await
                .expect("read")
                .expect("row")
                .bridge_session_id,
            None
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn the_database_syncs_each_committed_batch() {
        let (dir, store) = store_with_history().await;
        let mode: String = sqlx::query_scalar("PRAGMA journal_mode")
            .fetch_one(&store.pool)
            .await
            .expect("journal mode");
        assert_eq!(mode.to_ascii_lowercase(), "wal");
        let synchronous: i64 = sqlx::query_scalar("PRAGMA synchronous")
            .fetch_one(&store.pool)
            .await
            .expect("synchronous");
        // 2 == FULL: acknowledged WAL commits have been synced.
        assert_eq!(synchronous, 2);
        dir.close().await;
    }

    #[tokio::test]
    async fn an_agent_title_never_replaces_a_name_the_user_chose() {
        let (dir, store) = store_with_history().await;
        store
            .set_agent_title("a", "Fix the build")
            .await
            .expect("title");
        let titled = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(titled.title.as_deref(), Some("Fix the build"));
        assert!(!titled.user_set_name);

        store.set_title("a", "Mine", true).await.expect("rename");
        assert!(!store.set_agent_title("a", "Other").await.expect("title"));
        let renamed = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(renamed.title.as_deref(), Some("Mine"));
        dir.close().await;
    }

    #[tokio::test]
    async fn a_harness_title_only_names_an_untitled_chat() {
        let (dir, store) = store_with_history().await;
        assert!(store
            .set_title_if_untitled("a", "first prompt echoed back")
            .await
            .expect("title"));
        assert!(store
            .set_agent_title("a", "Model picker names")
            .await
            .expect("summary"));
        assert!(!store
            .set_title_if_untitled("a", "first prompt echoed back")
            .await
            .expect("title"));
        let titled = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(titled.title.as_deref(), Some("Model picker names"));
        dir.close().await;
    }

    #[tokio::test]
    async fn clearing_a_name_hands_the_naming_back_to_the_agent() {
        let (dir, store) = store_with_history().await;
        store.set_title("a", "Mine", true).await.expect("rename");

        // An empty rename is "I have no name for this", not "its name is the
        // empty string": it must not be stored as a name the user chose, or the
        // agent's proposed title would be blocked forever.
        store.set_title("a", "", false).await.expect("clear");
        let cleared = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(cleared.title, None);
        assert!(!cleared.user_set_name);

        store
            .set_agent_title("a", "Fix the build")
            .await
            .expect("title");
        let named = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(named.title.as_deref(), Some("Fix the build"));
        dir.close().await;
    }

    /// A stored update as the host records it: `kind` under the ids the turn
    /// was stamped with.
    fn chunk(kind: &str, stamp: Value, content: Value) -> Value {
        json!({
            "sessionId": "c",
            "update": {
                "sessionUpdate": kind,
                "content": content,
                "_meta": { "distill": stamp },
            }
        })
    }

    fn text(value: &str) -> Value {
        json!({ "type": "text", "text": value })
    }

    async fn store_with_conversation(
        events: &[Value],
    ) -> (crate::test_support::TempRoot, SessionStore) {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("host.db"))
            .await
            .expect("open store");
        dir.register(&store.pool);
        store.insert_session(&record("c")).await.expect("insert");
        store.append_events("c", events).await.expect("append");
        (dir, store)
    }

    /// The log as `(kind, text)` pairs, in order; a chunk without text reads
    /// as its kind alone.
    async fn kinds_and_texts(store: &SessionStore, id: &str) -> Vec<(String, String)> {
        store
            .list_events(id)
            .await
            .expect("read")
            .iter()
            .map(|event| {
                (
                    event["update"]["sessionUpdate"]
                        .as_str()
                        .unwrap_or_default()
                        .to_string(),
                    event["update"]["content"]["text"]
                        .as_str()
                        .unwrap_or_default()
                        .to_string(),
                )
            })
            .collect()
    }

    #[tokio::test]
    async fn editing_a_prompt_rewrites_what_the_user_saw_and_nothing_else() {
        let prompt =
            json!({ "messageId": "m1", "runId": "run-1", "created": "2026-09-21T10:00:00Z" });
        let reply = json!({ "messageId": "m1", "assistantMessageId": "r1", "runId": "run-1" });
        let (dir, store) = store_with_conversation(&[
            chunk(
                "user_message_chunk",
                prompt.clone(),
                json!({ "type": "text", "text": "skill instructions", "annotations": { "audience": ["assistant"] } }),
            ),
            chunk("user_message_chunk", prompt.clone(), text("hello")),
            chunk("user_message_chunk", prompt.clone(), text("world")),
            chunk(
                "user_message_chunk",
                prompt.clone(),
                json!({ "type": "image", "data": "aGk=", "mimeType": "image/png" }),
            ),
            chunk("agent_message_chunk", reply, text("hi")),
        ])
        .await;

        let rewrite = store
            .rewrite_message_text("c", MessageSide::User, "m1", "hello there", None)
            .await
            .expect("rewrite");
        assert_eq!(
            rewrite,
            MessageRewrite {
                chunks: 2,
                was_last: false
            }
        );
        // The block the agent alone was shown, the image and the reply are
        // untouched; the second visible block is gone, the first says it all.
        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![
                (
                    "user_message_chunk".to_string(),
                    "skill instructions".to_string()
                ),
                ("user_message_chunk".to_string(), "hello there".to_string()),
                ("user_message_chunk".to_string(), String::new()),
                ("agent_message_chunk".to_string(), "hi".to_string()),
            ]
        );
        // The stamp the renderer finds the message by survives the rewrite.
        let events = store.list_events("c").await.expect("read");
        assert_eq!(events[1]["update"]["_meta"]["distill"]["messageId"], "m1");
        assert_eq!(events[1]["sessionId"], "c");
        dir.close().await;
    }

    /// An edit or a removal that meets another writer waits for it: each
    /// reads the chat before it writes, and SQLite refuses at once to turn a
    /// deferred read into a write while another connection holds the write
    /// lock ("database is locked"). Fails that way on a deferred transaction.
    #[tokio::test]
    async fn editing_and_removing_wait_for_a_concurrent_write_instead_of_failing() {
        let prompt = json!({ "messageId": "m1", "runId": "run-1" });
        let reply = json!({ "messageId": "m1", "assistantMessageId": "r1", "runId": "run-1" });
        let (dir, store) = store_with_conversation(&[
            chunk("user_message_chunk", prompt, text("hello")),
            chunk("agent_message_chunk", reply, text("hi")),
        ])
        .await;
        let store = std::sync::Arc::new(store);

        // Another chat streaming: it holds the write lock while the edit and
        // then the removal read what they replace.
        async fn hold_the_write_lock(store: &SessionStore) -> sqlx::Transaction<'_, sqlx::Sqlite> {
            let mut writer = store
                .pool
                .begin_with("BEGIN IMMEDIATE")
                .await
                .expect("writer");
            sqlx::query("UPDATE sessions SET last_snippet = 'streaming' WHERE id = 'c'")
                .execute(&mut *writer)
                .await
                .expect("concurrent write");
            writer
        }
        let pause = std::time::Duration::from_millis(500);

        let writer = hold_the_write_lock(&store).await;
        let edit = tokio::spawn({
            let store = store.clone();
            async move {
                store
                    .rewrite_message_text("c", MessageSide::User, "m1", "hello there", None)
                    .await
            }
        });
        tokio::time::sleep(pause).await;
        writer.commit().await.expect("commit the concurrent write");
        assert_eq!(edit.await.expect("join").expect("edit").chunks, 1);

        let writer = hold_the_write_lock(&store).await;
        let removal = tokio::spawn({
            let store = store.clone();
            async move {
                store
                    .remove_message("c", MessageSide::Assistant, "r1", None)
                    .await
            }
        });
        tokio::time::sleep(pause).await;
        writer.commit().await.expect("commit the concurrent write");
        assert_eq!(removal.await.expect("join").expect("removal").removed, 1);

        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![("user_message_chunk".to_string(), "hello there".to_string())]
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn editing_a_reply_rewrites_its_answer_and_leaves_its_steps_alone() {
        let prompt = json!({ "messageId": "m1", "runId": "run-1" });
        let reply = json!({ "messageId": "m1", "assistantMessageId": "r1", "runId": "run-1" });
        let tool = |kind: &str, status: &str| {
            json!({
                "sessionId": "c",
                "update": {
                    "sessionUpdate": kind,
                    "toolCallId": "t1",
                    "title": "Read a file",
                    "status": status,
                    "_meta": { "distill": reply.clone() },
                }
            })
        };
        let (dir, store) = store_with_conversation(&[
            chunk("user_message_chunk", prompt, text("question")),
            chunk(
                "agent_message_chunk",
                reply.clone(),
                text("Mapping the codebase now."),
            ),
            tool("tool_call", "pending"),
            tool("tool_call_update", "completed"),
            chunk("agent_message_chunk", reply.clone(), text("part one, ")),
            chunk("agent_message_chunk", reply.clone(), text("part two")),
            chunk(
                "agent_thought_chunk",
                reply.clone(),
                text("a summary after the answer"),
            ),
        ])
        .await;

        let rewrite = store
            .rewrite_message_text("c", MessageSide::Assistant, "r1", "the whole reply", None)
            .await
            .expect("rewrite");
        // The answer is the text after the last step; the thought after it
        // is not text the chat ends on.
        assert_eq!(
            rewrite,
            MessageRewrite {
                chunks: 2,
                was_last: true
            }
        );
        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![
                ("user_message_chunk".to_string(), "question".to_string()),
                (
                    "agent_message_chunk".to_string(),
                    "Mapping the codebase now.".to_string()
                ),
                ("tool_call".to_string(), String::new()),
                ("tool_call_update".to_string(), String::new()),
                (
                    "agent_message_chunk".to_string(),
                    "the whole reply".to_string()
                ),
                (
                    "agent_thought_chunk".to_string(),
                    "a summary after the answer".to_string()
                ),
            ]
        );

        // The prompt is not the last word: its reply is.
        let rewrite = store
            .rewrite_message_text("c", MessageSide::User, "m1", "another question", None)
            .await
            .expect("rewrite");
        assert_eq!(
            rewrite,
            MessageRewrite {
                chunks: 1,
                was_last: false
            }
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn a_reply_that_ended_on_a_step_has_nothing_to_edit() {
        let reply = json!({ "messageId": "m1", "assistantMessageId": "r1", "runId": "run-1" });
        let (dir, store) = store_with_conversation(&[
            chunk("agent_message_chunk", reply.clone(), text("Looking.")),
            json!({
                "sessionId": "c",
                "update": {
                    "sessionUpdate": "tool_call",
                    "toolCallId": "t1",
                    "title": "Read a file",
                    "_meta": { "distill": reply },
                }
            }),
        ])
        .await;

        let rewrite = store
            .rewrite_message_text("c", MessageSide::Assistant, "r1", "nope", None)
            .await
            .expect("rewrite");
        assert_eq!(rewrite.chunks, 0);
        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![
                ("agent_message_chunk".to_string(), "Looking.".to_string()),
                ("tool_call".to_string(), String::new()),
            ]
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn a_chunk_its_agent_numbered_answers_to_the_turns_stamp_and_not_to_the_number() {
        // An agent that numbers its provider's messages: the reply is still
        // the one the host named, with its tool calls, which carry no number.
        // The renderer shows it under the host's id, live and after a reload.
        let stamp = json!({ "messageId": "m1", "assistantMessageId": "r1", "runId": "run-1" });
        let mut named = chunk("agent_message_chunk", stamp.clone(), text("reply"));
        named["update"]["messageId"] = json!("msg_1");
        let (dir, store) = store_with_conversation(&[named]).await;

        let rewrite = store
            .rewrite_message_text("c", MessageSide::Assistant, "msg_1", "hijack", None)
            .await
            .expect("rewrite");
        assert_eq!(rewrite.chunks, 0);
        let rewrite = store
            .rewrite_message_text("c", MessageSide::Assistant, "r1", "edited", None)
            .await
            .expect("rewrite");
        assert_eq!(rewrite.chunks, 1);
        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![("agent_message_chunk".to_string(), "edited".to_string())]
        );
        dir.close().await;
    }

    #[test]
    fn a_reply_keeps_one_identity_whatever_its_agent_numbers_its_pieces() {
        // One turn as claude-acp and codex-acp record it: text and thoughts
        // carry the provider's message number, a new one after every tool
        // call, and tool calls carry none.
        let piece = |kind: &str, own: Option<&str>| {
            let mut update = json!({
                "sessionUpdate": kind,
                "_meta": { "distill": { "messageId": "m1", "assistantMessageId": "r1" } }
            });
            if let Some(own) = own {
                update["messageId"] = json!(own);
            }
            update
        };
        let reply = (MessageSide::Assistant, "r1".to_string());
        for update in [
            piece("agent_thought_chunk", Some("msg_1")),
            piece("agent_message_chunk", Some("msg_1")),
            piece("tool_call", None),
            piece("tool_call_update", None),
            piece("agent_message_chunk", Some("msg_2")),
        ] {
            assert_eq!(renderer_identity(&update), Some(reply.clone()));
        }
    }

    #[tokio::test]
    async fn a_reply_from_before_replies_had_ids_answers_to_the_derived_one() {
        let stamp = json!({ "messageId": "m1", "runId": "run-1" });
        let (dir, store) = store_with_conversation(&[
            chunk("user_message_chunk", stamp.clone(), text("question")),
            chunk("agent_message_chunk", stamp.clone(), text("old ")),
            chunk("agent_message_chunk", stamp, text("answer")),
        ])
        .await;

        let rewrite = store
            .rewrite_message_text("c", MessageSide::Assistant, "m1:reply", "new answer", None)
            .await
            .expect("rewrite");
        assert_eq!(rewrite.chunks, 2);
        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![
                ("user_message_chunk".to_string(), "question".to_string()),
                ("agent_message_chunk".to_string(), "new answer".to_string()),
            ]
        );
        // The prompt's own id names the prompt, never its reply.
        let rewrite = store
            .rewrite_message_text("c", MessageSide::Assistant, "m1", "nope", None)
            .await
            .expect("rewrite");
        assert_eq!(rewrite.chunks, 0);
        dir.close().await;
    }

    #[tokio::test]
    async fn a_chunk_only_its_agent_named_is_found_under_that_name() {
        // No reply id from the host: history another app recorded, or a turn
        // from before replies had ids of their own.
        let stamp = json!({ "messageId": "m1", "runId": "run-1" });
        let mut named = chunk("agent_message_chunk", stamp, text("reply"));
        named["update"]["messageId"] = json!("agent-msg-7");
        let (dir, store) = store_with_conversation(&[named]).await;

        let rewrite = store
            .rewrite_message_text("c", MessageSide::Assistant, "agent-msg-7", "edited", None)
            .await
            .expect("rewrite");
        assert_eq!(rewrite.chunks, 1);
        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![("agent_message_chunk".to_string(), "edited".to_string())]
        );
        dir.close().await;
    }

    #[tokio::test]
    async fn an_unknown_message_leaves_the_log_as_it_was() {
        let stamp = json!({ "messageId": "m1", "runId": "run-1" });
        let (dir, store) =
            store_with_conversation(&[chunk("user_message_chunk", stamp, text("hello"))]).await;

        let rewrite = store
            .rewrite_message_text("c", MessageSide::User, "someone-else", "hijack", None)
            .await
            .expect("rewrite");
        assert_eq!(
            rewrite,
            MessageRewrite {
                chunks: 0,
                was_last: false
            }
        );
        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![("user_message_chunk".to_string(), "hello".to_string())]
        );
        // A user id does not reach the reply side either.
        let rewrite = store
            .rewrite_message_text("c", MessageSide::Assistant, "m1", "hijack", None)
            .await
            .expect("rewrite");
        assert_eq!(rewrite.chunks, 0);
        dir.close().await;
    }

    /// A reply that did work in steps: text, a tool call with its progress,
    /// a thought, more text, another tool call, then the answer.
    async fn store_with_a_stepped_reply() -> (crate::test_support::TempRoot, SessionStore) {
        let prompt = json!({ "messageId": "m1", "runId": "run-1" });
        let reply = json!({ "messageId": "m1", "assistantMessageId": "r1", "runId": "run-1" });
        let tool = |kind: &str, id: &str| {
            json!({
                "sessionId": "c",
                "update": {
                    "sessionUpdate": kind,
                    "toolCallId": id,
                    "title": "Read a file",
                    "_meta": { "distill": reply.clone() },
                }
            })
        };
        store_with_conversation(&[
            chunk("user_message_chunk", prompt, text("question")),
            chunk("agent_message_chunk", reply.clone(), text("Mapping ")),
            chunk("agent_message_chunk", reply.clone(), text("the codebase.")),
            tool("tool_call", "t1"),
            tool("tool_call_update", "t1"),
            chunk("agent_thought_chunk", reply.clone(), text("hmm")),
            chunk("agent_message_chunk", reply.clone(), text("Reading more.")),
            tool("tool_call", "t2"),
            tool("tool_call_update", "t2"),
            chunk("agent_message_chunk", reply, text("the answer")),
        ])
        .await
    }

    #[tokio::test]
    async fn a_step_is_edited_by_its_place_among_the_reply_s_runs() {
        let (dir, store) = store_with_a_stepped_reply().await;

        // The second text run is the text between the two tool calls; the
        // first is the two chunks before the first one, folded into one.
        let rewrite = store
            .rewrite_message_text(
                "c",
                MessageSide::Assistant,
                "r1",
                "Reading everything.",
                Some(&MessagePart::Text(1)),
            )
            .await
            .expect("rewrite");
        assert_eq!(
            rewrite,
            MessageRewrite {
                chunks: 1,
                was_last: false
            }
        );
        let rewrite = store
            .rewrite_message_text(
                "c",
                MessageSide::Assistant,
                "r1",
                "Mapping everything.",
                Some(&MessagePart::Text(0)),
            )
            .await
            .expect("rewrite");
        assert_eq!(rewrite.chunks, 2);
        let rewrite = store
            .rewrite_message_text(
                "c",
                MessageSide::Assistant,
                "r1",
                "a second thought",
                Some(&MessagePart::Reasoning(0)),
            )
            .await
            .expect("rewrite");
        assert_eq!(rewrite.chunks, 1);
        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![
                ("user_message_chunk".to_string(), "question".to_string()),
                (
                    "agent_message_chunk".to_string(),
                    "Mapping everything.".to_string()
                ),
                ("tool_call".to_string(), String::new()),
                ("tool_call_update".to_string(), String::new()),
                (
                    "agent_thought_chunk".to_string(),
                    "a second thought".to_string()
                ),
                (
                    "agent_message_chunk".to_string(),
                    "Reading everything.".to_string()
                ),
                ("tool_call".to_string(), String::new()),
                ("tool_call_update".to_string(), String::new()),
                ("agent_message_chunk".to_string(), "the answer".to_string()),
            ]
        );

        // A run the reply does not have, and a tool call, take no text.
        let rewrite = store
            .rewrite_message_text(
                "c",
                MessageSide::Assistant,
                "r1",
                "nope",
                Some(&MessagePart::Text(3)),
            )
            .await
            .expect("rewrite");
        assert_eq!(rewrite.chunks, 0);
        let rewrite = store
            .rewrite_message_text(
                "c",
                MessageSide::Assistant,
                "r1",
                "nope",
                Some(&MessagePart::Tool("t1".to_string())),
            )
            .await
            .expect("rewrite");
        assert_eq!(rewrite.chunks, 0);
        dir.close().await;
    }

    #[tokio::test]
    async fn a_step_is_removed_with_everything_it_was_made_of() {
        let (dir, store) = store_with_a_stepped_reply().await;

        // A tool call goes with its progress; the text around it stays.
        let removal = store
            .remove_message(
                "c",
                MessageSide::Assistant,
                "r1",
                Some(&MessagePart::Tool("t1".to_string())),
            )
            .await
            .expect("remove");
        assert_eq!(
            removal,
            MessageRemoval {
                removed: 2,
                was_last: false,
                last_text: None
            }
        );
        // A thought run goes whole, a text run with all its chunks.
        let removal = store
            .remove_message(
                "c",
                MessageSide::Assistant,
                "r1",
                Some(&MessagePart::Reasoning(0)),
            )
            .await
            .expect("remove");
        assert_eq!(removal.removed, 1);
        // With the tool call and the thought gone, the text before them and
        // the text after them sit side by side: one run now, three chunks —
        // the same run the transcript shows as one step.
        let removal = store
            .remove_message(
                "c",
                MessageSide::Assistant,
                "r1",
                Some(&MessagePart::Text(0)),
            )
            .await
            .expect("remove");
        assert_eq!(removal.removed, 3);
        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![
                ("user_message_chunk".to_string(), "question".to_string()),
                ("tool_call".to_string(), String::new()),
                ("tool_call_update".to_string(), String::new()),
                ("agent_message_chunk".to_string(), "the answer".to_string()),
            ]
        );

        // A step the reply does not have leaves the log as it is.
        let removal = store
            .remove_message(
                "c",
                MessageSide::Assistant,
                "r1",
                Some(&MessagePart::Tool("t9".to_string())),
            )
            .await
            .expect("remove");
        assert_eq!(removal.removed, 0);
        assert_eq!(kinds_and_texts(&store, "c").await.len(), 4);
        dir.close().await;
    }

    #[tokio::test]
    async fn removing_the_last_text_says_what_the_chat_ends_on_now() {
        let prompt = json!({ "messageId": "m1", "runId": "run-1" });
        let reply = json!({ "messageId": "m1", "assistantMessageId": "r1", "runId": "run-1" });
        let (dir, store) = store_with_conversation(&[
            chunk("user_message_chunk", prompt, text("question")),
            chunk("agent_message_chunk", reply.clone(), text("step ")),
            chunk("agent_message_chunk", reply.clone(), text("one")),
            json!({
                "sessionId": "c",
                "update": {
                    "sessionUpdate": "tool_call",
                    "toolCallId": "t1",
                    "title": "Read a file",
                    "_meta": { "distill": reply.clone() },
                }
            }),
            chunk("agent_message_chunk", reply.clone(), text("fin")),
            chunk("agent_message_chunk", reply, text("al")),
        ])
        .await;

        let removal = store
            .remove_message(
                "c",
                MessageSide::Assistant,
                "r1",
                Some(&MessagePart::Text(1)),
            )
            .await
            .expect("remove");
        assert_eq!(
            removal,
            MessageRemoval {
                removed: 2,
                was_last: true,
                last_text: Some("step one".to_string())
            }
        );

        // With the step gone too, the prompt is the last word.
        let removal = store
            .remove_message(
                "c",
                MessageSide::Assistant,
                "r1",
                Some(&MessagePart::Text(0)),
            )
            .await
            .expect("remove");
        assert_eq!(removal.last_text.as_deref(), Some("question"));
        dir.close().await;
    }

    #[tokio::test]
    async fn transcript_deletion_removes_a_reply_and_resets_only_its_context() {
        let (dir, store) = store_with_a_stepped_reply().await;
        store.insert_session(&record("other")).await.unwrap();
        store
            .set_bridge_session_id("c", Some("old-native"))
            .await
            .unwrap();
        store
            .set_bridge_session_id("other", Some("other-native"))
            .await
            .unwrap();
        store
            .kv_set(
                super::super::transcript_import::HANDOFF_SCOPE,
                "c",
                &json!({"text":"cached reply with removed tool output"}),
            )
            .await
            .unwrap();
        store
            .kv_set(
                super::super::transcript_import::HANDOFF_SCOPE,
                "other",
                &json!({"text":"keep this context"}),
            )
            .await
            .unwrap();
        let before = store.get_session("c").await.unwrap().unwrap();
        let removal = store
            .remove_message("c", MessageSide::Assistant, "r1", None)
            .await
            .unwrap();
        assert!(removal.removed > 1);
        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![("user_message_chunk".into(), "question".into())]
        );
        let after = store.get_session("c").await.unwrap().unwrap();
        assert_eq!(after.bridge_session_id, None);
        assert_eq!(after.message_count, 1);
        assert_eq!(after.last_snippet.as_deref(), Some("question"));
        assert_eq!(after.updated_at, before.updated_at);
        assert!(store.carryover_pending("c").await.unwrap());
        assert!(store
            .kv_get(super::super::transcript_import::HANDOFF_SCOPE, "c")
            .await
            .unwrap()
            .is_none());
        assert_eq!(
            store
                .get_session("other")
                .await
                .unwrap()
                .unwrap()
                .bridge_session_id
                .as_deref(),
            Some("other-native")
        );
        assert!(store
            .kv_get(super::super::transcript_import::HANDOFF_SCOPE, "other")
            .await
            .unwrap()
            .is_some());
        dir.close().await;
    }

    #[tokio::test]
    async fn transcript_deletion_preserves_the_reply_when_its_user_prompt_is_removed() {
        let prompt = json!({"messageId":"m1"});
        let (dir, store) = store_with_conversation(&[
            chunk(
                "user_message_chunk",
                prompt.clone(),
                text("erase this question"),
            ),
            chunk(
                "user_message_chunk",
                prompt.clone(),
                json!({"type":"image","data":"private-image","mimeType":"image/png"}),
            ),
            chunk("agent_message_chunk", prompt, text("keep this answer")),
        ])
        .await;
        store
            .set_bridge_session_id("c", Some("old-native"))
            .await
            .unwrap();
        let missing = store
            .remove_message("c", MessageSide::User, "unknown", None)
            .await
            .unwrap();
        assert_eq!(missing.removed, 0);
        assert_eq!(
            store
                .get_session("c")
                .await
                .unwrap()
                .unwrap()
                .bridge_session_id
                .as_deref(),
            Some("old-native")
        );
        let removal = store
            .remove_message("c", MessageSide::User, "m1", None)
            .await
            .unwrap();
        assert_eq!(removal.removed, 2);
        assert_eq!(
            kinds_and_texts(&store, "c").await,
            vec![("agent_message_chunk".into(), "keep this answer".into())]
        );
        store
            .remove_message("c", MessageSide::Assistant, "m1:reply", None)
            .await
            .unwrap();
        let empty = store.get_session("c").await.unwrap().unwrap();
        assert_eq!(empty.message_count, 0);
        assert_eq!(empty.last_snippet, None);
        assert!(!store.carryover_pending("c").await.unwrap());
        assert!(store.list_events("c").await.unwrap().is_empty());
        dir.close().await;
    }

    #[tokio::test]
    async fn transcript_deletion_of_a_tool_removes_its_output_and_stale_import_context() {
        let (dir, store) = store_with_a_stepped_reply().await;
        store
            .set_bridge_session_id("c", Some("old-native"))
            .await
            .unwrap();
        store
            .kv_set(
                super::super::transcript_import::HANDOFF_SCOPE,
                "c",
                &json!({"text":"stale tool output"}),
            )
            .await
            .unwrap();
        let removal = store
            .remove_message(
                "c",
                MessageSide::Assistant,
                "r1",
                Some(&MessagePart::Tool("t1".into())),
            )
            .await
            .unwrap();
        assert_eq!(removal.removed, 2);
        let events = store.list_events("c").await.unwrap();
        assert!(!events.iter().any(|e| e["update"]["toolCallId"] == "t1"));
        assert!(events.iter().any(|e| e["update"]["toolCallId"] == "t2"));
        assert!(store.carryover_pending("c").await.unwrap());
        assert!(store
            .get_session("c")
            .await
            .unwrap()
            .unwrap()
            .bridge_session_id
            .is_none());
        assert!(store
            .kv_get(super::super::transcript_import::HANDOFF_SCOPE, "c")
            .await
            .unwrap()
            .is_none());
        dir.close().await;
    }

    #[test]
    fn a_part_is_read_from_the_wire() {
        assert_eq!(
            MessagePart::from_json(&json!({ "kind": "text", "ordinal": 2 })),
            Some(MessagePart::Text(2))
        );
        assert_eq!(
            MessagePart::from_json(&json!({ "kind": "reasoning", "ordinal": 0 })),
            Some(MessagePart::Reasoning(0))
        );
        assert_eq!(
            MessagePart::from_json(&json!({ "kind": "tool", "toolCallId": " t1 " })),
            Some(MessagePart::Tool("t1".to_string()))
        );
        assert_eq!(MessagePart::from_json(&json!({ "kind": "tool" })), None);
        assert_eq!(
            MessagePart::from_json(&json!({ "kind": "image", "ordinal": 0 })),
            None
        );
        assert_eq!(MessagePart::from_json(&json!({ "kind": "text" })), None);
    }

    #[tokio::test]
    async fn the_snippet_changes_without_the_times() {
        let (dir, store) = store_with_history().await;
        let before = store.get_session("a").await.expect("read").expect("row");
        store
            .set_last_snippet("a", Some("what was said"))
            .await
            .expect("snippet");
        let after = store.get_session("a").await.expect("read").expect("row");
        assert_eq!(after.last_snippet.as_deref(), Some("what was said"));
        assert_eq!(after.updated_at, before.updated_at);
        assert_eq!(after.last_message_at, before.last_message_at);
        assert_eq!(after.message_count, before.message_count);
        dir.close().await;
    }

    #[test]
    fn a_vacuum_is_worth_only_a_pass_that_freed_a_good_share() {
        let stats = |before: usize, after: usize| CompactionStats {
            rows_before: 0,
            rows_after: 0,
            bytes_before: before,
            bytes_after: after,
        };
        // 26 MB of 5.7 GB, the 2026-10-25 pass: a four-minute rewrite for nothing.
        assert!(!stats(5_693_000_000, 5_667_000_000).vacuum_worthwhile());
        // A tenth of the file, or a quarter gigabyte, pays for the rewrite.
        assert!(stats(1_000_000_000, 900_000_000).vacuum_worthwhile());
        assert!(stats(10_000_000_000, 9_700_000_000).vacuum_worthwhile());
        assert!(!stats(0, 0).vacuum_worthwhile());
        assert!(!stats(100, 200).vacuum_worthwhile());
        // Half of a small file is still not worth a rewrite.
        assert!(!stats(100_000_000, 50_000_000).vacuum_worthwhile());
    }

    #[tokio::test]
    async fn read_transcript_messages_with_limit_reads_tail_and_skips_heavy_tool_rows() {
        let (dir, store) = store_with_history().await;
        let events = vec![
            serde_json::json!({"sessionId":"tail","update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"first "},"_meta":{"distill":{"messageId":"u1","created":"2026-12-14T01:00:00Z"}}}}),
            serde_json::json!({"sessionId":"tail","update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"prompt"},"_meta":{"distill":{"messageId":"u1","created":"2026-12-14T01:00:01Z"}}}}),
            serde_json::json!({"sessionId":"tail","update":{"sessionUpdate":"tool_call_update","toolCallId":"t1","status":"completed","rawOutput":"x".repeat(90_000)}}),
            serde_json::json!({"sessionId":"tail","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"answer "},"_meta":{"distill":{"messageId":"u1","assistantMessageId":"a1","created":"2026-12-14T01:00:02Z"}}}}),
            serde_json::json!({"sessionId":"tail","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"one"},"_meta":{"distill":{"messageId":"u1","assistantMessageId":"a1","created":"2026-12-14T01:00:03Z"}}}}),
            serde_json::json!({"sessionId":"tail","update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"second"},"_meta":{"distill":{"messageId":"u2","created":"2026-12-14T01:01:00Z"}}}}),
            serde_json::json!({"sessionId":"tail","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"two-a"},"_meta":{"distill":{"messageId":"u2","assistantMessageId":"a2","created":"2026-12-14T01:01:01Z"}}}}),
            serde_json::json!({"sessionId":"tail","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"-b"},"_meta":{"distill":{"messageId":"u2","assistantMessageId":"a2","created":"2026-12-14T01:01:02Z"}}}}),
        ];
        store.append_events("tail", &events).await.unwrap();

        let full = store.read_transcript_messages("tail", None).await.unwrap();
        assert_eq!(full.len(), 4);
        assert_eq!(full[0]["content"][0]["text"], "first prompt");
        assert_eq!(full[0]["created"], "2026-12-14T01:00:00Z");
        assert_eq!(full[1]["content"][0]["text"], "answer one");
        assert_eq!(full[1]["created"], "2026-12-14T01:00:02Z");
        assert_eq!(full[3]["content"][0]["text"], "two-a-b");
        assert_eq!(full[3]["created"], "2026-12-14T01:01:01Z");

        let tail_two = store
            .read_transcript_messages("tail", Some(2))
            .await
            .unwrap();
        assert_eq!(tail_two, full[2..].to_vec());
        dir.close().await;
    }

    #[tokio::test]
    async fn history_page_caps_megabyte_streamed_terminal_outputs_without_altering_stored_events() {
        let (dir, store) = store_with_history().await;
        let mut events = vec![
            serde_json::json!({"sessionId":"flood","update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"run"},"_meta":{"distill":{"messageId":"u1"}}}}),
            serde_json::json!({"sessionId":"flood","update":{"sessionUpdate":"tool_call","toolCallId":"cmd","title":"Run"}}),
        ];
        for i in 0..8 {
            let chunk = format!("chunk-{i}:{}\n", "z".repeat(70_000));
            events.push(serde_json::json!({
                "sessionId": "flood",
                "update": {
                    "sessionUpdate": "tool_call_update",
                    "toolCallId": "cmd",
                    "_meta": { "terminal_output_delta": { "data": chunk, "terminal_id": "cmd" } }
                }
            }));
        }
        store.append_events("flood", &events).await.unwrap();

        let page = store.history_page("flood", None).await.unwrap();
        let page_bytes: usize = page.events.iter().map(|raw| raw.get().len()).sum();
        assert!(page_bytes < 420_000, "unexpected page_bytes={page_bytes}");
        let combined: String = page
            .events
            .iter()
            .filter_map(|raw| {
                let val: Value = serde_json::from_str(raw.get()).ok()?;
                val.pointer("/update/_meta/terminal_output_delta/data")?
                    .as_str()
                    .map(str::to_string)
            })
            .collect();
        assert!(combined.contains("chunk-0:"));
        assert!(combined.contains("omitted in history preview"));
        assert!(combined.contains("chunk-7:"));
        assert_eq!(
            store.list_events("flood").await.unwrap().len(),
            events.len()
        );
        dir.close().await;
    }
}
