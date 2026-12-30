//! The text of a chat, for the plugins the operator switched on for it.
//!
//! Live: the agent host hands every stored update and the ends of a turn to
//! the taps at the bottom of this file. A tap never waits: it looks up who
//! subscribed to the chat and puts a `chat.event` notice on that backend's
//! queue. The backend's own loop writes it, and asks the authority once more
//! whether the plugin may still hear it. With no subscription anywhere a tap
//! costs one atomic load.
//!
//! Stored: [`read_turn`] and [`read_message`] cut a turn or one message out
//! of a chat's stored updates.
//!
//! Only what the agent says and what the operator wrote passes. Reasoning,
//! tool calls and their output are never forwarded. A benchmark's session, a
//! task's session and a hidden one have no feed.
//!
//! A reply that opens with an annotation marker ([`markers`]) is heard
//! without it: `segment.open` carries the `annotations`, and it is sent
//! before the first `text.delta`, which starts after the marker.

use serde_json::{json, Map, Value};
use std::collections::{BTreeSet, HashMap};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use tokio::sync::mpsc::UnboundedSender;

use super::broker::MAX_LINE_BYTES;
use super::markers::{self, Annotation, Lead};
use super::supervisor::Order;

/// The notice a subscribed plugin gets.
const EVENT: &str = "chat.event";

/// The updates that end a stretch of the agent's text.
const ENDS_A_SEGMENT: [&str; 4] = [
    "agent_thought_chunk",
    "tool_call",
    "plan",
    "user_message_chunk",
];

/// How a turn ended, as a plugin reads it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Completed,
    /// The operator stopped it.
    Cancelled,
    Failed,
}

impl Outcome {
    /// How the turn ended whose prompt the agent answered with `result`.
    pub fn of_prompt(result: &Result<Value, Value>) -> Self {
        match result {
            Ok(answer) if answer["stopReason"] == "cancelled" => Self::Cancelled,
            Ok(_) => Self::Completed,
            Err(_) => Self::Failed,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Completed => "completed",
            Self::Cancelled => "cancelled",
            Self::Failed => "failed",
        }
    }
}

struct Subscriber {
    plugin: String,
    orders: UnboundedSender<Order>,
}

/// A stretch of the agent's text that is still growing.
struct Segment {
    turn: String,
    message: String,
    number: u64,
    /// The UTF-8 bytes of its text that were sent.
    bytes: u64,
    /// Its text so far, while that may still be the start of an annotation
    /// marker. Nothing of the segment was sent until this is `None`.
    held: Option<String>,
}

/// The newest turn of a chat that is heard.
struct Turn {
    id: String,
    /// How it ended. `None` while it runs.
    outcome: Option<Outcome>,
    /// Whether its `turn.stopping` was sent.
    stopping: bool,
}

impl Turn {
    fn running(id: &str) -> Self {
        Self {
            id: id.to_string(),
            outcome: None,
            stopping: false,
        }
    }
}

#[derive(Default)]
struct State {
    /// Who hears each chat.
    subscribers: HashMap<String, Vec<Subscriber>>,
    open: HashMap<String, Segment>,
    turns: HashMap<String, Turn>,
    segments: u64,
}

/// Told of a chat whose turn the operator stopped (`true`) and of a chat in
/// which the operator went on (`false`), whoever hears that chat. It is told
/// when that changes, not of every turn.
pub type Watcher = Box<dyn Fn(&str, bool) + Send + Sync>;

#[derive(Default)]
pub struct ChatFeed {
    /// How many subscriptions there are.
    subscriptions: AtomicUsize,
    state: Mutex<State>,
    /// The chats in which the operator stopped a turn and has not gone on.
    /// Only a turn of the operator's own ends a Stop: a turn a plugin asked
    /// for neither starts after one nor ends one.
    stopped: Mutex<BTreeSet<String>>,
    watcher: OnceLock<Watcher>,
}

impl ChatFeed {
    fn state(&self) -> MutexGuard<'_, State> {
        // Every statement that holds the lock leaves the maps whole.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// `watcher` learns of every Stop and of the operator going on after
    /// one. The first one stays.
    pub fn watch(&self, watcher: Watcher) {
        let _ = self.watcher.set(watcher);
    }

    /// `plugin` hears `chat` from now on, through the queue of its backend.
    /// Its first event is `feed.state`, which names the chat's last turn when
    /// this feed saw it end.
    pub fn subscribe(&self, plugin: &str, chat: &str, orders: UnboundedSender<Order>) {
        let mut state = self.state();
        let mut members = Map::new();
        if let Some(turn) = state.turns.get(chat) {
            if let Some(outcome) = turn.outcome {
                members.insert(
                    "lastEnded".into(),
                    json!({ "turn": turn.id, "outcome": outcome.name() }),
                );
            }
        }
        let subscriber = Subscriber {
            plugin: plugin.to_string(),
            orders,
        };
        Self::tell(&subscriber, chat, "feed.state", members);
        let subscribers = state.subscribers.entry(chat.to_string()).or_default();
        subscribers.retain(|subscriber| subscriber.plugin != plugin);
        subscribers.push(subscriber);
        self.count(&state);
    }

    /// The host ends what `plugin` hears of `chat`: its last event is
    /// `feed.closed`.
    pub fn end(&self, plugin: &str, chat: &str) {
        let mut state = self.state();
        if let Some(subscribers) = state.subscribers.get_mut(chat) {
            for subscriber in subscribers.iter().filter(|known| known.plugin == plugin) {
                Self::tell(subscriber, chat, "feed.closed", Map::new());
            }
            subscribers.retain(|subscriber| subscriber.plugin != plugin);
        }
        Self::clear_unheard(&mut state);
        self.count(&state);
    }

    pub fn unsubscribe(&self, plugin: &str, chat: &str) {
        let mut state = self.state();
        if let Some(subscribers) = state.subscribers.get_mut(chat) {
            subscribers.retain(|subscriber| subscriber.plugin != plugin);
        }
        Self::clear_unheard(&mut state);
        self.count(&state);
    }

    /// The backend of `plugin` is gone, or the plugin is: it hears nothing.
    pub fn forget(&self, plugin: &str) {
        let mut state = self.state();
        for subscribers in state.subscribers.values_mut() {
            subscribers.retain(|subscriber| subscriber.plugin != plugin);
        }
        Self::clear_unheard(&mut state);
        self.count(&state);
    }

    fn clear_unheard(state: &mut State) {
        state
            .subscribers
            .retain(|_, subscribers| !subscribers.is_empty());
        let State {
            subscribers,
            open,
            turns,
            ..
        } = state;
        open.retain(|chat, _| subscribers.contains_key(chat));
        turns.retain(|chat, _| subscribers.contains_key(chat));
    }

    fn count(&self, state: &State) {
        let subscriptions = state.subscribers.values().map(Vec::len).sum();
        self.subscriptions.store(subscriptions, Ordering::Release);
    }

    fn unheard(&self) -> bool {
        self.subscriptions.load(Ordering::Acquire) == 0
    }

    /// How the turn `turn` of `chat` stands, when this feed saw it: `Some(None)`
    /// while it runs.
    pub fn outcome(&self, chat: &str, turn: &str) -> Option<Option<Outcome>> {
        let state = self.state();
        let known = state.turns.get(chat)?;
        (known.id == turn).then_some(known.outcome)
    }

    /// One update of a chat, as it was stored.
    pub fn session_update(&self, payload: &Value) {
        if self.unheard() {
            return;
        }
        let Some(chat) = payload.get("sessionId").and_then(Value::as_str) else {
            return;
        };
        let update = &payload["update"];
        let meta = &update["_meta"];
        // An owned session is a benchmark's or a task's: it has no feed.
        if !meta["executionOwner"].is_null() || meta["distill"]["evidenceOnly"] == true {
            return;
        }
        let Some(kind) = update.get("sessionUpdate").and_then(Value::as_str) else {
            return;
        };
        let mut state = self.state();
        if !state.subscribers.contains_key(chat) {
            return;
        }
        if kind != "agent_message_chunk" {
            if ENDS_A_SEGMENT.contains(&kind) {
                Self::close(&mut state, chat);
            }
            return;
        }
        let stamp = &meta["distill"];
        // The requester consumes the stored result on turn.ended. No reply
        // segment is opened, even for a listener attached mid-turn.
        if stamp["pluginActivity"].is_string() {
            return;
        }
        let (Some(turn), Some(text)) =
            (stamp["runId"].as_str(), update["content"]["text"].as_str())
        else {
            return;
        };
        let message = stamp["assistantMessageId"].as_str().unwrap_or_default();
        let continues = state
            .open
            .get(chat)
            .is_some_and(|segment| segment.turn == turn && segment.message == message);
        if !continues {
            Self::close(&mut state, chat);
            state.segments += 1;
            let segment = Segment {
                turn: turn.to_string(),
                message: message.to_string(),
                number: state.segments,
                bytes: 0,
                held: Some(String::new()),
            };
            state.open.insert(chat.to_string(), segment);
            // A stop that was told before the first text stays told.
            if state.turns.get(chat).is_none_or(|known| known.id != turn) {
                state.turns.insert(chat.to_string(), Turn::running(turn));
            }
        }
        let Some(mut segment) = state.open.remove(chat) else {
            return;
        };
        match segment.held.take() {
            None => Self::say(&state, chat, &mut segment, text),
            Some(mut held) => {
                held.push_str(text);
                match markers::lead(&held) {
                    Lead::Undecided => segment.held = Some(held),
                    Lead::Plain => {
                        Self::open(&state, chat, &segment, &[]);
                        Self::say(&state, chat, &mut segment, &held);
                    }
                    Lead::Marked { annotation, text } => {
                        Self::open(&state, chat, &segment, &[annotation]);
                        Self::say(&state, chat, &mut segment, text);
                    }
                }
            }
        }
        state.open.insert(chat.to_string(), segment);
    }

    /// Tells that `segment` began, with what its reply opened with.
    fn open(state: &State, chat: &str, segment: &Segment, annotations: &[Annotation]) {
        let mut members = segment_members(segment);
        members.insert("replay".into(), false.into());
        if !annotations.is_empty() {
            members.insert("annotations".into(), markers::annotations_json(annotations));
        }
        Self::send(state, chat, "segment.open", members);
    }

    /// Sends `text` as the next piece of `segment`.
    fn say(state: &State, chat: &str, segment: &mut Segment, text: &str) {
        let mut rest = text;
        while !rest.is_empty() {
            let mut members = segment_members(segment);
            members.insert("offset".into(), segment.bytes.into());
            let overhead = written(&json!({"jsonrpc":"2.0","method":EVENT,"params":{
                "chat":chat,"kind":"text.delta","text":"","offset":segment.bytes,"segment":members["segment"],
                "message":members["message"],"turn":members["turn"]
            }}));
            let mut budget = super::broker::MAX_LINE_BYTES.saturating_sub(overhead);
            let mut end = 0;
            for c in rest.chars() {
                let size = match c {
                    '"' | '\\' | '\n' | '\r' | '\t' | '\x08' | '\x0c' => 2,
                    '\0'..='\x1f' => 6,
                    _ => c.len_utf8(),
                };
                if size > budget {
                    break;
                }
                budget -= size;
                end += c.len_utf8();
            }
            if end == 0 {
                log::error!("[plugin-host] oversized segment metadata");
                return;
            }
            members.insert("text".into(), rest[..end].into());
            Self::send(state, chat, "text.delta", members);
            segment.bytes += end as u64;
            rest = &rest[end..];
        }
    }

    /// Whether the operator stopped a turn in `chat` and has not gone on.
    pub fn stopped(&self, chat: &str) -> bool {
        self.stopped
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .contains(chat)
    }

    /// Keeps whether `chat` is stopped and tells the watcher of a change.
    fn set_stopped(&self, chat: &str, stopped: bool) {
        let changed = {
            let mut known = self.stopped.lock().unwrap_or_else(PoisonError::into_inner);
            if stopped {
                known.insert(chat.to_string())
            } else {
                known.remove(chat)
            }
        };
        if changed {
            if let Some(watcher) = self.watcher.get() {
                watcher(chat, stopped);
            }
        }
    }

    /// The turn `turn` of `chat` began, and it is the operator's own: they
    /// went on, so a Stop they pressed before is over.
    pub fn turn_started(&self, chat: &str, turn: &str) {
        self.set_stopped(chat, false);
        self.running(chat, turn);
    }

    /// The turn `turn` of `chat` began, and a plugin asked for it
    /// (`chat.send`). It is not the operator going on: a Stop stands.
    pub fn own_turn_started(&self, chat: &str, turn: &str) {
        self.running(chat, turn);
    }

    fn running(&self, chat: &str, turn: &str) {
        if self.unheard() {
            return;
        }
        let mut state = self.state();
        if state.subscribers.contains_key(chat) {
            state.turns.insert(chat.to_string(), Turn::running(turn));
        }
    }

    /// The operator stopped the turn `turn` of `chat`, and it is winding down.
    /// The Stop itself and the agent's cancelled answer both say so: it is
    /// told once, and not for a turn that is over.
    pub fn turn_stopping(&self, chat: &str, turn: &str) {
        self.set_stopped(chat, true);
        if self.unheard() {
            return;
        }
        let mut state = self.state();
        if !state.subscribers.contains_key(chat) {
            return;
        }
        let known = state
            .turns
            .entry(chat.to_string())
            .or_insert_with(|| Turn::running(turn));
        if known.id != turn {
            *known = Turn::running(turn);
        }
        if known.stopping || known.outcome.is_some() {
            return;
        }
        known.stopping = true;
        let mut members = turn_members(turn);
        members.insert("replay".into(), false.into());
        Self::send(&state, chat, "turn.stopping", members);
    }

    /// The turn `turn` of `chat` is over.
    pub fn turn_ended(&self, chat: &str, turn: &str, outcome: Outcome) {
        if self.unheard() {
            return;
        }
        let mut state = self.state();
        if !state.subscribers.contains_key(chat) {
            return;
        }
        Self::close(&mut state, chat);
        state.turns.insert(
            chat.to_string(),
            Turn {
                id: turn.to_string(),
                outcome: Some(outcome),
                stopping: false,
            },
        );
        let mut members = turn_members(turn);
        members.insert("outcome".into(), outcome.name().into());
        Self::send(&state, chat, "turn.ended", members);
    }

    fn close(state: &mut State, chat: &str) {
        if let Some(mut segment) = state.open.remove(chat) {
            // A segment that ends while its start was still held is told now:
            // what was written is all there is.
            if let Some(held) = segment.held.take() {
                let (annotations, text) = markers::strip(&held);
                Self::open(state, chat, &segment, &annotations);
                if annotations.is_empty() || !text.is_empty() {
                    Self::say(state, chat, &mut segment, text);
                }
            }
            Self::send(state, chat, "segment.closed", segment_members(&segment));
        }
    }

    /// Queues one event for everyone who hears `chat`. A queue whose backend
    /// is gone takes nothing, and [`ChatFeed::forget`] removes it.
    fn send(state: &State, chat: &str, kind: &str, members: Map<String, Value>) {
        let Some(subscribers) = state.subscribers.get(chat) else {
            return;
        };
        for subscriber in subscribers {
            Self::tell(subscriber, chat, kind, members.clone());
        }
    }

    /// Queues one event of `chat` for one subscriber.
    fn tell(subscriber: &Subscriber, chat: &str, kind: &str, mut members: Map<String, Value>) {
        members.insert("chat".into(), chat.into());
        members.insert("kind".into(), kind.into());
        let _ = subscriber.orders.send(Order::Notify {
            method: EVENT,
            params: members,
        });
    }
}

fn turn_members(turn: &str) -> Map<String, Value> {
    let mut members = Map::new();
    members.insert("turn".into(), turn.into());
    members
}

fn segment_members(segment: &Segment) -> Map<String, Value> {
    let mut members = turn_members(&segment.turn);
    members.insert("message".into(), segment.message.as_str().into());
    members.insert("segment".into(), segment.number.into());
    members
}

/// One message of a stored chat: who wrote it, in which turn, and its text.
struct Message {
    attempt: Option<String>,
    id: String,
    role: &'static str,
    turn: String,
    created: Option<String>,
    text: String,
}

/// Whether a stored piece of a prompt is the operator's own words: one
/// addressed to nobody in particular, or to the user among others. What the
/// app tells the agent alone (its instructions for the session, a context
/// pack) is stored as a piece of the prompt too, addressed to the assistant.
fn said_by_operator(content: &Value) -> bool {
    content
        .pointer("/annotations/audience")
        .and_then(Value::as_array)
        .is_none_or(|audience| audience.iter().any(|entry| entry == "user"))
}

/// The messages of a chat's stored updates, oldest first. Reasoning, tool
/// calls and what the app told the agent alone are left out.
fn messages(events: &[Value], reader: &str) -> Vec<Message> {
    let mut messages: Vec<Message> = Vec::new();
    for event in events {
        let update = &event["update"];
        let role = match update["sessionUpdate"].as_str() {
            Some("user_message_chunk") => "user",
            Some("agent_message_chunk") => "assistant",
            _ => continue,
        };
        let stamp = &update["_meta"]["distill"];
        if stamp["evidenceOnly"] == true {
            continue;
        }
        if role == "user" && !said_by_operator(&update["content"]) {
            continue;
        }
        let id = if role == "user" {
            &stamp["messageId"]
        } else {
            &stamp["assistantMessageId"]
        };
        let (Some(id), Some(turn), Some(text)) = (
            id.as_str(),
            stamp["runId"].as_str(),
            update["content"]["text"].as_str(),
        ) else {
            continue;
        };
        match messages.last_mut() {
            Some(last) if last.id == id && last.role == role && last.turn == turn => {
                last.text.push_str(text)
            }
            _ => messages.push(Message {
                attempt: stamp["pluginAttempt"]
                    .as_str()
                    .filter(|_| role == "user" && stamp["pluginActivity"] == reader)
                    .map(str::to_owned),
                id: id.to_string(),
                role,
                turn: turn.to_string(),
                created: stamp["created"].as_str().map(str::to_string),
                text: text.to_string(),
            }),
        }
    }
    messages
}

/// What a plugin reads of a stored message: an agent's reply without the
/// annotation marker it opened with, and the annotations of that marker.
fn heard(message: &Message) -> (Vec<Annotation>, &str) {
    if message.role == "assistant" {
        markers::strip(&message.text)
    } else {
        (Vec::new(), &message.text)
    }
}

fn message_json(message: &Message) -> Value {
    let (annotations, text) = heard(message);
    let mut read = json!({
        "id": message.id,
        "role": message.role,
        "created": message.created,
        "text": text,
    });
    if !annotations.is_empty() {
        read["annotations"] = markers::annotations_json(&annotations);
    }
    read
}

/// When a message was written, in milliseconds since 1970. 0 when the stored
/// update does not say.
fn epoch_ms(created: Option<&str>) -> i64 {
    created
        .and_then(|created| chrono::DateTime::parse_from_rfc3339(created).ok())
        .map_or(0, |created| created.timestamp_millis().max(0))
}

/// Why a chat's stored text was not answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unread {
    /// The chat has no such turn or message.
    Missing,
    /// What was asked for does not fit one answer. For `chat.turns` it names
    /// the turn that is too long, so the turns before it can be asked for.
    TooLong(Option<String>),
}

/// The most bytes one turn or one message takes as it is written to the
/// backend. The line it is answered in holds [`MAX_LINE_BYTES`]; the rest is
/// for the frame around it.
pub const MAX_READ_BYTES: usize = MAX_LINE_BYTES - 4 * 1024;

/// How many bytes `read` takes as it is written to the backend: its text as
/// JSON writes it, which is longer than the text where it has to be escaped.
fn written(read: &Value) -> usize {
    // A value of maps with text keys is always written.
    serde_json::to_string(read).map_or(usize::MAX, |line| line.len())
}

fn fitting(read: Value) -> Result<Value, Unread> {
    if written(&read) > MAX_READ_BYTES {
        return Err(Unread::TooLong(None));
    }
    Ok(read)
}

/// The turn `turn` of `chat`, or its newest one, out of the chat's stored
/// `events`: `{lineage, turn, ordinal, startedAt, outcome, messages}`.
/// `lineage` is the chat the turn was written in. `ordinal` counts the chat's
/// turns from 1. `startedAt` is in milliseconds since 1970. `outcome` is
/// `unknown` for a turn this feed did not see end and `running` for one that
/// has not ended. Each message is `{id, author, revision, text}`: the author
/// is `operator` or `companion`, and the stored text has revision 1. A turn
/// that does not fit one answer is refused whole.
pub fn read_turn(
    feed: &ChatFeed,
    reader: &str,
    chat: &str,
    events: &[Value],
    turn: Option<&str>,
) -> Result<Value, Unread> {
    let messages = messages(events, reader);
    let groups = grouped(&messages);
    let id = turn
        .or_else(|| {
            groups
                .iter()
                .max_by_key(|(_, (n, _))| *n)
                .map(|(&id, _)| id)
        })
        .ok_or(Unread::Missing)?;
    fitting(turn_json(feed, chat, &groups, id).ok_or(Unread::Missing)?)
}

type Groups<'a> = std::collections::HashMap<&'a str, (usize, Vec<&'a Message>)>;
#[cfg(test)]
thread_local! {
    static GROUPING_PASSES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn grouped(messages: &[Message]) -> Groups<'_> {
    #[cfg(test)]
    GROUPING_PASSES.with(|passes| passes.set(passes.get() + 1));
    let mut groups = Groups::new();
    for message in messages {
        let ordinal = groups.len() + 1;
        groups
            .entry(&message.turn)
            .or_insert_with(|| (ordinal, Vec::new()))
            .1
            .push(message);
    }
    groups
}

fn turn_json(feed: &ChatFeed, chat: &str, groups: &Groups<'_>, turn: &str) -> Option<Value> {
    let (ordinal, of_turn) = groups.get(turn)?;
    let outcome = match feed.outcome(chat, turn) {
        Some(None) => "running",
        Some(Some(outcome)) => outcome.name(),
        None => "unknown",
    };
    let mut result = json!({
        "lineage": chat,
        "turn": turn,
        "ordinal": ordinal,
        "startedAt": epoch_ms(of_turn.first().and_then(|message| message.created.as_deref())),
        "outcome": outcome,
        "messages": of_turn
            .iter()
            .map(|message| {
                let (annotations, text) = heard(message);
                let mut read = json!({
                    "id": message.id,
                    "author": if message.role == "user" { "operator" } else { "companion" },
                    "revision": 1,
                    "text": text,
                });
                if !annotations.is_empty() {
                    read["annotations"] = markers::annotations_json(&annotations);
                }
                read
            })
            .collect::<Vec<_>>(),
    });
    // A late receipt can settle only the originating plugin's own attempt.
    if let Some(attempt) = of_turn.first().and_then(|m| m.attempt.as_deref()) {
        result["attemptId"] = json!(attempt);
    }
    Some(result)
}

/// The most turns one `chat.turns` answers.
pub const MAX_TURNS: usize = 50;
/// The most bytes one `chat.turns` answer takes as it is written to the
/// backend, well inside the line it is answered in.
pub const MAX_TURNS_REPLY_BYTES: usize = 200 * 1024;

/// The stored turns of `chat`, oldest first: at most `limit` of them, the
/// newest ones, or the newest before the turn `before`. Each is what
/// [`read_turn`] answers. `more` says that older turns were left out, by the
/// count or because the answer would pass [`MAX_TURNS_REPLY_BYTES`] with
/// them: the next page is asked for with `before`, the first turn of this
/// one. `Missing` when the chat has no turn `before`. `TooLong` names the
/// newest turn asked for when that one alone does not fit an answer.
pub fn read_turns(
    feed: &ChatFeed,
    reader: &str,
    chat: &str,
    events: &[Value],
    limit: usize,
    before: Option<&str>,
) -> Result<Value, Unread> {
    let messages = messages(events, reader);
    let groups = grouped(&messages);
    let mut seen = std::collections::HashSet::new();
    let mut ids: Vec<&str> = Vec::new();
    for event in events {
        if let Some(turn) = event["update"]["_meta"]["distill"]["runId"].as_str() {
            if seen.insert(turn) {
                ids.push(turn);
            }
        }
    }
    if let Some(before) = before {
        let end = ids
            .iter()
            .position(|known| *known == before)
            .ok_or(Unread::Missing)?;
        ids.truncate(end);
    }
    let mut turns = Vec::new();
    // What the answer takes around its turns, and a comma after each.
    let mut bytes = written(&json!({ "turns": [], "more": false }));
    let mut more = false;
    for id in ids.iter().rev() {
        // A turn without a message, such as one of tool calls only, is none.
        let Some(turn) = turn_json(feed, chat, &groups, id) else {
            continue;
        };
        if turns.len() >= limit.clamp(1, MAX_TURNS) {
            more = true;
            break;
        }
        let size = written(&turn) + 1;
        if bytes + size > MAX_TURNS_REPLY_BYTES {
            if turns.is_empty() {
                return Err(Unread::TooLong(Some((*id).to_string())));
            }
            more = true;
            break;
        }
        bytes += size;
        turns.push(turn);
    }
    turns.reverse();
    Ok(json!({ "turns": turns, "more": more }))
}

/// The message `message` out of a chat's stored `events`, with its turn. A
/// message that does not fit one answer is refused.
pub fn read_message(events: &[Value], message: &str) -> Result<Value, Unread> {
    let messages = messages(events, "");
    let found = messages
        .iter()
        .find(|known| known.id == message)
        .ok_or(Unread::Missing)?;
    let mut read = message_json(found);
    read["turn"] = found.turn.as_str().into();
    fitting(read)
}

/// The feed the agent host's taps reach. There is none until the app starts
/// its plugins, and then the taps do nothing.
static LIVE: OnceLock<Arc<ChatFeed>> = OnceLock::new();

/// Joins the agent host's taps to `feed`, once per process.
pub fn install(feed: Arc<ChatFeed>) -> Result<(), String> {
    LIVE.set(feed)
        .map_err(|_| "The plugin chat feed is already installed".to_string())
}

pub fn tap_session_update(payload: &Value) {
    if let Some(feed) = LIVE.get() {
        feed.session_update(payload);
    }
}

pub fn tap_turn_started(chat: &str, turn: &str) {
    if let Some(feed) = LIVE.get() {
        feed.turn_started(chat, turn);
    }
}

/// A turn a plugin asked for starts in `chat`.
pub fn tap_own_turn_started(chat: &str, turn: &str) {
    if let Some(feed) = LIVE.get() {
        feed.own_turn_started(chat, turn);
    }
}

/// Whether the operator stopped a turn in `chat` and has not gone on. The
/// agent host asks where a turn a plugin asked for is about to start.
pub fn stopped(chat: &str) -> bool {
    LIVE.get().is_some_and(|feed| feed.stopped(chat))
}

pub fn tap_turn_stopping(chat: &str, turn: &str) {
    if let Some(feed) = LIVE.get() {
        feed.turn_stopping(chat, turn);
    }
}

pub fn tap_turn_ended(chat: &str, turn: &str, outcome: Outcome) {
    if let Some(feed) = LIVE.get() {
        feed.turn_ended(chat, turn, outcome);
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

    /// A stored update of `chat`: `kind` with `text`, in run `turn`.
    pub fn update(chat: &str, kind: &str, turn: &str, text: &str) -> Value {
        json!({
            "sessionId": chat,
            "update": {
                "sessionUpdate": kind,
                "content": { "type": "text", "text": text },
                "_meta": { "distill": {
                    "messageId": format!("u-{turn}"),
                    "assistantMessageId": format!("a-{turn}"),
                    "runId": turn,
                    "created": "2026-01-01T00:00:00Z",
                } },
            },
        })
    }

    /// The stored updates of a chat of `turns` turns: a short question and
    /// `reply` as the answer of each.
    pub fn long_chat(chat: &str, turns: usize, reply: &str) -> Vec<Value> {
        (1..=turns)
            .flat_map(|turn| {
                let turn = format!("r{turn}");
                [
                    update(chat, "user_message_chunk", &turn, "question"),
                    update(chat, "agent_message_chunk", &turn, reply),
                ]
            })
            .collect()
    }

    /// Reads `events` page by page, newest first, the way a plugin does.
    /// Answers the ids of the turns read, oldest first, and the longest page
    /// as it is written to the backend.
    fn paged(events: &[Value], limit: usize) -> (Vec<String>, usize) {
        let feed = ChatFeed::default();
        let (mut read, mut longest, mut before) = (Vec::new(), 0, None::<String>);
        loop {
            let page = read_turns(&feed, "reader", "c1", events, limit, before.as_deref()).unwrap();
            longest = longest.max(serde_json::to_string(&page).unwrap().len());
            let turns = page["turns"].as_array().unwrap();
            assert!(!turns.is_empty(), "a page with more to come holds a turn");
            let ids: Vec<String> = turns
                .iter()
                .map(|turn| turn["turn"].as_str().unwrap().to_string())
                .collect();
            before = ids.first().cloned();
            read.splice(0..0, ids);
            if page["more"] != true {
                return (read, longest);
            }
        }
    }

    #[test]
    fn audit_native_26_control() {
        let feed = ChatFeed::default();
        let mut events = long_chat("c1", 2, "answer");
        for turn in ["r2", "r3"] {
            if turn == "r3" {
                events.push(update("c1", "user_message_chunk", turn, "new"));
            }
            let page = read_turns(&feed, "reader", "c1", &events, 1, None).unwrap();
            assert_eq!(page["turns"][0]["turn"], turn);
            assert_eq!(
                page["turns"][0],
                read_turn(&feed, "reader", "c1", &events, Some(turn)).unwrap()
            );
        }
    }

    #[test]
    fn audit_native_26_regression() {
        let expected =
            |turns: usize| -> Vec<String> { (1..=turns).map(|turn| format!("r{turn}")).collect() };
        for turns in [50, 200] {
            let mut events = long_chat("c1", turns, &"x".repeat(6000));
            events.insert(2, update("c1", "tool_call", "gap", "hidden"));
            events.push(update("c1", "agent_message_chunk", "r2", "again"));
            let feed = ChatFeed::default();
            GROUPING_PASSES.with(|passes| passes.set(0));
            let page = read_turns(&feed, "reader", "c1", &events, MAX_TURNS, None).unwrap();
            GROUPING_PASSES.with(|passes| assert_eq!(passes.get(), 1));
            assert_eq!(page["more"], true);
            let rows = page["turns"].as_array().unwrap();
            assert!(rows.len() < MAX_TURNS);
            for (n, row) in rows.iter().rev().enumerate() {
                assert_eq!(row["ordinal"], turns - n);
                assert_eq!(row["turn"], format!("r{}", turns - n));
            }
            let (read, longest) = paged(&events, MAX_TURNS);
            assert_eq!(read, expected(turns), "{turns} turns");
            assert!(longest <= MAX_TURNS_REPLY_BYTES, "{turns} turns: {longest}");
        }
    }

    #[test]
    fn a_turn_or_a_message_no_answer_holds_is_refused_and_can_be_passed_over() {
        let feed = ChatFeed::default();
        // 270 KB in one reply, between two turns that are short.
        let mut events = long_chat("c1", 1, "short");
        events.extend([
            update("c1", "user_message_chunk", "big", "question"),
            update("c1", "agent_message_chunk", "big", &"x".repeat(270_000)),
            update("c1", "user_message_chunk", "r3", "question"),
            update("c1", "agent_message_chunk", "r3", "short"),
        ]);
        assert_eq!(read_message(&events, "a-big"), Err(Unread::TooLong(None)));
        assert_eq!(
            read_turn(&feed, "reader", "c1", &events, Some("big")),
            Err(Unread::TooLong(None))
        );
        // What is short is read as before, and what is not there is missing.
        assert_eq!(read_message(&events, "u-big").unwrap()["text"], "question");
        assert_eq!(read_message(&events, "nope"), Err(Unread::Missing));
        assert_eq!(
            read_turn(&feed, "reader", "c1", &events, Some("nope")),
            Err(Unread::Missing)
        );
        assert_eq!(
            read_turns(&feed, "reader", "c1", &events, 50, Some("nope")),
            Err(Unread::Missing)
        );

        // The pages stop before the long turn, name it, and go on behind it.
        let newest = read_turns(&feed, "reader", "c1", &events, 50, None).unwrap();
        assert_eq!(newest["turns"].as_array().unwrap().len(), 1);
        assert_eq!(newest["turns"][0]["turn"], "r3");
        assert_eq!(newest["more"], true);
        assert_eq!(
            read_turns(&feed, "reader", "c1", &events, 50, Some("r3")),
            Err(Unread::TooLong(Some("big".into())))
        );
        let oldest = read_turns(&feed, "reader", "c1", &events, 50, Some("big")).unwrap();
        assert_eq!(oldest["turns"][0]["turn"], "r1");
        assert_eq!(oldest["more"], false);

        // Text of the longest size that fits is answered, escaped or not.
        for (unit, written) in [("x", 1), ("\"", 2)] {
            let frame = written_len(&[update("c1", "agent_message_chunk", "r1", "")]);
            let fits = (MAX_READ_BYTES - frame) / written;
            let events = [update(
                "c1",
                "agent_message_chunk",
                "r1",
                &unit.repeat(fits),
            )];
            let read = read_message(&events, "a-r1").unwrap();
            assert!(serde_json::to_string(&read).unwrap().len() <= MAX_READ_BYTES);
            let events = [update(
                "c1",
                "agent_message_chunk",
                "r1",
                &unit.repeat(fits + 1),
            )];
            assert_eq!(read_message(&events, "a-r1"), Err(Unread::TooLong(None)));
        }
    }

    /// How long the message `a-r1` of `events` is as it is written.
    fn written_len(events: &[Value]) -> usize {
        serde_json::to_string(&read_message(events, "a-r1").unwrap())
            .unwrap()
            .len()
    }

    #[test]
    fn only_a_turn_of_the_operators_own_ends_a_stop() {
        let feed = ChatFeed::default();
        let told = Arc::new(Mutex::new(Vec::new()));
        let record = told.clone();
        feed.watch(Box::new(move |chat, stopped| {
            record.lock().unwrap().push((chat.to_string(), stopped));
        }));
        assert!(!feed.stopped("c1"));
        // A turn that starts where nothing was stopped changes nothing.
        feed.turn_started("c1", "r1");
        feed.turn_stopping("c1", "r1");
        // The Stop itself and the agent's cancelled answer both say so.
        feed.turn_stopping("c1", "r1");
        assert!(feed.stopped("c1"));
        assert!(!feed.stopped("c2"));
        // A plugin's turn starts: the Stop stands, however many of them.
        feed.own_turn_started("c1", "p1");
        feed.own_turn_started("c1", "p2");
        assert!(feed.stopped("c1"));
        // The operator's next turn ends it, also right after a plugin's.
        feed.turn_started("c1", "r2");
        assert!(!feed.stopped("c1"));
        feed.own_turn_started("c1", "p3");
        assert!(!feed.stopped("c1"));
        assert_eq!(
            *told.lock().unwrap(),
            [("c1".to_string(), true), ("c1".to_string(), false)]
        );
    }

    #[test]
    fn text_that_json_writes_longer_still_fits_one_line() {
        // A quote is written as two bytes, a control character as six.
        for reply in ["\"".repeat(6000), "\u{1}".repeat(6000), "\n\\".repeat(3000)] {
            let events = long_chat("c1", 50, &reply);
            let (read, longest) = paged(&events, MAX_TURNS);
            assert_eq!(read.len(), 50);
            assert!(longest <= MAX_TURNS_REPLY_BYTES, "{longest}");
        }
    }

    fn heard(orders: &mut UnboundedReceiver<Order>) -> Vec<(String, Value)> {
        let mut events = Vec::new();
        while let Ok(order) = orders.try_recv() {
            let Order::Notify { method, params } = order else {
                panic!("the feed only sends notices");
            };
            assert_eq!(method, EVENT);
            assert!(!params.contains_key("type"));
            let kind = params["kind"].as_str().unwrap().to_string();
            events.push((kind, Value::Object(params)));
        }
        events
    }

    fn kinds(events: &[(String, Value)]) -> Vec<&str> {
        events.iter().map(|(kind, _)| kind.as_str()).collect()
    }

    #[test]
    fn plugin_activity_keeps_completion_and_history_without_speech_segments() {
        let feed = ChatFeed::default();
        let (orders, mut inbox) = unbounded_channel();
        feed.subscribe("reader", "c", orders);
        assert_eq!(kinds(&heard(&mut inbox)), ["feed.state"]);
        let text = "[companions:internal=sleep]";
        for activity in [true, false] {
            let id = if activity { "job" } else { "chat" };
            feed.own_turn_started("c", id);
            let mut events = vec![
                update("c", "user_message_chunk", id, text),
                update("c", "agent_message_chunk", id, text),
                update("c", "agent_message_chunk", id, "more"),
            ];
            if activity {
                events[0]["update"]["_meta"]["distill"]["pluginAttempt"] = json!("a1");
            }
            for event in &mut events {
                if activity {
                    event["update"]["_meta"]["distill"]["pluginActivity"] = json!("example");
                }
                feed.session_update(event);
            }
            feed.turn_ended("c", id, Outcome::Completed);
            let read = read_turn(&feed, "reader", "c", &events, Some(id)).unwrap();
            assert_eq!(read["messages"][0]["text"], text);
            assert_eq!(read["messages"][1]["text"], format!("{text}more"));
            assert_eq!(read["outcome"], "completed");
            assert!(read.get("attemptId").is_none());
            let owner = read_turns(&ChatFeed::default(), "example", "c", &events, 1, None).unwrap();
            let sent = heard(&mut inbox);
            if activity {
                assert_eq!(owner["turns"][0]["attemptId"], "a1");
                assert_eq!(kinds(&sent), ["turn.ended"]);
            } else {
                assert_eq!(
                    kinds(&sent),
                    [
                        "segment.open",
                        "text.delta",
                        "text.delta",
                        "segment.closed",
                        "turn.ended"
                    ]
                );
            }
        }
    }

    #[test]
    fn audit_native_13_regression() {
        let feed = ChatFeed::default();
        let (orders, mut inbox) = tokio::sync::mpsc::unbounded_channel();
        feed.subscribe("p", "c", orders);
        feed.turn_started("c", "turn");
        let text = "🦊\"\\\n".repeat(80_000);
        for part in [text.as_str(), "tail"] {
            feed.session_update(&update("c", "agent_message_chunk", "turn", part));
        }
        let mut restored = String::new();
        for (_, event) in heard(&mut inbox) {
            if event["kind"] != "text.delta" {
                continue;
            }
            let wire = crate::services::agent_host::protocol::notification(EVENT, event);
            assert!(wire.len() <= MAX_LINE_BYTES);
            let frame: Value = serde_json::from_str(&wire).unwrap();
            let event = &frame["params"];
            assert_eq!(event["offset"], restored.len());
            restored.push_str(event["text"].as_str().unwrap());
        }
        assert_eq!(restored, text + "tail");
    }

    #[test]
    fn a_leading_annotation_is_told_with_the_segment_and_cut_from_its_text() {
        let feed = ChatFeed::default();
        let (orders, mut inbox) = unbounded_channel();
        feed.subscribe("echo", "c1", orders);
        heard(&mut inbox);
        let say = |turn: &str, text: &str| {
            feed.session_update(&update("c1", "agent_message_chunk", turn, text));
        };

        // The marker comes in pieces: nothing is sent until it is read.
        say("r1", "[[annot");
        say("r1", "ation:emotion=wa");
        say("r1", "rm]]\n");
        assert!(heard(&mut inbox).is_empty());
        say("r1", "\nHel");
        say("r1", "lo [[annotation:emotion=sad]]");
        let events = heard(&mut inbox);
        assert_eq!(kinds(&events), ["segment.open", "text.delta", "text.delta"]);
        assert_eq!(
            events[0].1,
            json!({
                "chat": "c1", "kind": "segment.open", "turn": "r1", "message": "a-r1",
                "segment": 1, "replay": false,
                "annotations": [{ "key": "emotion", "value": "warm" }],
            })
        );
        assert_eq!(events[1].1["text"], "Hel");
        assert_eq!(events[1].1["offset"], 0);
        // Only the start of a reply is read for a marker.
        assert_eq!(events[2].1["text"], "lo [[annotation:emotion=sad]]");
        assert_eq!(events[2].1["offset"], 3);

        // A reply that only looked like a marker is heard whole.
        say("r2", "[[annotation:emo");
        say("r2", "ji]] hi");
        let events = heard(&mut inbox);
        assert_eq!(
            kinds(&events),
            ["segment.closed", "segment.open", "text.delta"]
        );
        assert!(events[1].1.get("annotations").is_none());
        assert_eq!(events[2].1["text"], "[[annotation:emoji]] hi");

        // A segment that ends inside a marker is told as it was written, and
        // one that was only a marker carries the annotation and no text.
        say("r3", "[[annotation:emotion=");
        say("r4", "[[annotation:emotion=playful]]");
        feed.turn_ended("c1", "r4", Outcome::Completed);
        let events = heard(&mut inbox);
        assert_eq!(
            kinds(&events),
            [
                "segment.closed",
                "segment.open",
                "text.delta",
                "segment.closed",
                "segment.open",
                "segment.closed",
                "turn.ended",
            ]
        );
        assert_eq!(events[2].1["text"], "[[annotation:emotion=");
        assert_eq!(
            events[4].1["annotations"],
            json!([{ "key": "emotion", "value": "playful" }])
        );
    }

    #[test]
    fn a_stored_reply_is_read_without_its_marker() {
        let feed = ChatFeed::default();
        let events = [
            update(
                "c1",
                "user_message_chunk",
                "r1",
                "[[annotation:emotion=sad]] mine",
            ),
            update(
                "c1",
                "agent_message_chunk",
                "r1",
                "[[annotation:emotion=sad]]",
            ),
            update("c1", "agent_message_chunk", "r1", " Sorry."),
        ];
        let turn = read_turn(&feed, "reader", "c1", &events, None).unwrap();
        // What the operator wrote is theirs, marker or not.
        assert_eq!(
            turn["messages"][0]["text"],
            "[[annotation:emotion=sad]] mine"
        );
        assert!(turn["messages"][0].get("annotations").is_none());
        assert_eq!(turn["messages"][1]["text"], "Sorry.");
        let annotations = json!([{ "key": "emotion", "value": "sad" }]);
        assert_eq!(turn["messages"][1]["annotations"], annotations);
        let message = read_message(&events, "a-r1").unwrap();
        assert_eq!(message["text"], "Sorry.");
        assert_eq!(message["annotations"], annotations);
    }

    #[test]
    fn audit_native_13_control() {
        let feed = ChatFeed::default();
        let (orders, mut inbox) = unbounded_channel();
        // Nobody listens yet: nothing is kept and nothing is sent.
        feed.session_update(&update("c1", "agent_message_chunk", "r1", "lost"));
        feed.subscribe("echo", "c1", orders);
        // The first event of a feed. No turn was seen to end yet.
        assert_eq!(
            heard(&mut inbox),
            [(
                "feed.state".to_string(),
                json!({ "chat": "c1", "kind": "feed.state" })
            )]
        );

        feed.turn_started("c1", "r1");
        assert_eq!(feed.outcome("c1", "r1"), Some(None));
        feed.session_update(&update("c1", "user_message_chunk", "r1", "question"));
        feed.session_update(&update(
            "c1",
            "agent_thought_chunk",
            "r1",
            "secret reasoning",
        ));
        feed.session_update(&update("c1", "agent_message_chunk", "r1", "H\u{e9}l"));
        feed.session_update(&update("c1", "agent_message_chunk", "r1", "lo"));
        feed.session_update(&update("c1", "tool_call", "r1", "ls"));
        feed.session_update(&update("c1", "agent_message_chunk", "r1", "Done"));
        // Another chat, and a chat a benchmark owns, are not this plugin's.
        feed.session_update(&update("c2", "agent_message_chunk", "r9", "other chat"));
        let mut owned = update("c1", "agent_message_chunk", "r1", "owned");
        owned["update"]["_meta"]["executionOwner"] = json!({ "kind": "benchmark" });
        feed.session_update(&owned);
        // The Stop and the agent's cancelled answer both say it: told once.
        feed.turn_stopping("c1", "r1");
        feed.turn_stopping("c1", "r1");
        feed.turn_ended("c1", "r1", Outcome::Cancelled);
        feed.turn_stopping("c1", "r1");

        let events = heard(&mut inbox);
        assert_eq!(
            kinds(&events),
            [
                "segment.open",
                "text.delta",
                "text.delta",
                "segment.closed",
                "segment.open",
                "text.delta",
                "turn.stopping",
                "segment.closed",
                "turn.ended",
            ]
        );
        let text: String = events
            .iter()
            .filter_map(|(_, event)| event["text"].as_str())
            .collect();
        assert_eq!(text, "H\u{e9}lloDone");
        // Exactly what Voice and Companions read, member for member.
        assert_eq!(
            events[0].1,
            json!({ "chat": "c1", "kind": "segment.open", "turn": "r1", "message": "a-r1",
                "segment": events[0].1["segment"], "replay": false })
        );
        assert!(events[0].1["segment"].is_u64());
        assert_eq!(
            events[1].1,
            json!({ "chat": "c1", "kind": "text.delta", "turn": "r1", "message": "a-r1",
                "segment": events[0].1["segment"], "offset": 0, "text": "H\u{e9}l" })
        );
        // The offset counts UTF-8 bytes, and starts anew in each segment.
        assert_eq!(events[2].1["offset"], 4);
        assert_eq!(events[5].1["offset"], 0);
        assert_eq!(
            events[3].1,
            json!({ "chat": "c1", "kind": "segment.closed", "turn": "r1", "message": "a-r1",
                "segment": events[0].1["segment"] })
        );
        assert_eq!(
            events[6].1,
            json!({ "chat": "c1", "kind": "turn.stopping", "turn": "r1", "replay": false })
        );
        assert_eq!(
            events[8].1,
            json!({ "chat": "c1", "kind": "turn.ended", "turn": "r1", "outcome": "cancelled" })
        );
        assert!(events.iter().all(|(_, event)| event["chat"] == "c1"));
        assert_eq!(events[0].1["turn"], "r1");
        assert_eq!(events[0].1["message"], "a-r1");
        assert_ne!(events[0].1["segment"], events[4].1["segment"]);
        assert_eq!(feed.outcome("c1", "r1"), Some(Some(Outcome::Cancelled)));

        // A second subscriber learns which turn ended before it listened, and
        // a feed the host ends says so last.
        let (late, mut late_inbox) = unbounded_channel();
        feed.subscribe("late", "c1", late);
        assert_eq!(
            heard(&mut late_inbox),
            [(
                "feed.state".to_string(),
                json!({ "chat": "c1", "kind": "feed.state",
                    "lastEnded": { "turn": "r1", "outcome": "cancelled" } })
            )]
        );
        feed.end("late", "c1");
        assert_eq!(
            heard(&mut late_inbox),
            [(
                "feed.closed".to_string(),
                json!({ "chat": "c1", "kind": "feed.closed" })
            )]
        );
        feed.session_update(&update("c1", "agent_message_chunk", "r2", "unheard"));
        assert!(heard(&mut late_inbox).is_empty());
        assert_eq!(kinds(&heard(&mut inbox)), ["segment.open", "text.delta"]);

        // After it unsubscribed it hears nothing, and nothing is kept.
        feed.unsubscribe("echo", "c1");
        feed.session_update(&update("c1", "agent_message_chunk", "r2", "late"));
        feed.turn_ended("c1", "r2", Outcome::Completed);
        assert!(heard(&mut inbox).is_empty());
        assert_eq!(feed.outcome("c1", "r1"), None);
    }

    #[test]
    fn a_prompts_answer_says_how_its_turn_ended() {
        let outcome = |result: Result<Value, Value>| Outcome::of_prompt(&result).name();
        assert_eq!(
            outcome(Ok(json!({ "stopReason": "end_turn" }))),
            "completed"
        );
        assert_eq!(
            outcome(Ok(json!({ "stopReason": "cancelled" }))),
            "cancelled"
        );
        assert_eq!(outcome(Err(json!({ "code": -32000 }))), "failed");
    }

    #[test]
    fn a_plugin_that_is_gone_is_forgotten_in_every_chat() {
        let feed = ChatFeed::default();
        let (echo, mut echo_inbox) = unbounded_channel();
        let (other, mut other_inbox) = unbounded_channel();
        feed.subscribe("echo", "c1", echo.clone());
        feed.subscribe("echo", "c2", echo);
        feed.subscribe("other", "c1", other);
        feed.forget("echo");
        feed.session_update(&update("c1", "agent_message_chunk", "r1", "hi"));
        feed.session_update(&update("c2", "agent_message_chunk", "r1", "hi"));
        assert_eq!(kinds(&heard(&mut echo_inbox)), ["feed.state", "feed.state"]);
        assert_eq!(
            kinds(&heard(&mut other_inbox)),
            ["feed.state", "segment.open", "text.delta"]
        );
        feed.forget("other");
        assert!(feed.unheard());
    }

    #[test]
    fn a_turn_and_a_message_are_read_from_the_stored_updates() {
        let feed = ChatFeed::default();
        let events = [
            update("c1", "user_message_chunk", "r1", "first question"),
            update("c1", "agent_thought_chunk", "r1", "secret reasoning"),
            update("c1", "agent_message_chunk", "r1", "first "),
            update("c1", "tool_call", "r1", "ls"),
            update("c1", "agent_message_chunk", "r1", "answer"),
            update("c1", "user_message_chunk", "r2", "second question"),
            update("c1", "agent_message_chunk", "r2", "second answer"),
        ];
        let newest = read_turn(&feed, "reader", "c1", &events, None).unwrap();
        assert_eq!(
            newest,
            json!({
                "lineage": "c1",
                "turn": "r2",
                "ordinal": 2,
                "startedAt": 1_767_225_600_000_i64,
                "outcome": "unknown",
                "messages": [
                    { "id": "u-r2", "author": "operator", "revision": 1,
                      "text": "second question" },
                    { "id": "a-r2", "author": "companion", "revision": 1,
                      "text": "second answer" },
                ],
            })
        );
        let first = read_turn(&feed, "reader", "c1", &events, Some("r1")).unwrap();
        assert_eq!(first["ordinal"], 1);
        assert_eq!(first["messages"][1]["text"], "first answer");
        assert!(!first.to_string().contains("secret reasoning"));
        assert_eq!(
            read_turn(&feed, "reader", "c1", &events, Some("r9")),
            Err(Unread::Missing)
        );
        assert_eq!(
            read_turn(&feed, "reader", "c1", &[], None),
            Err(Unread::Missing)
        );

        let message = read_message(&events, "a-r1").unwrap();
        assert_eq!(
            (message["text"].as_str(), message["turn"].as_str()),
            (Some("first answer"), Some("r1"))
        );
        assert_eq!(read_message(&events, "a-r9"), Err(Unread::Missing));
    }
    #[test]
    fn what_the_app_told_the_agent_alone_is_not_read_as_the_operators_words() {
        let feed = ChatFeed::default();
        let addressed = |turn: &str, text: &str, audience: Value| {
            let mut update = update("c1", "user_message_chunk", turn, text);
            update["update"]["content"]["annotations"] = json!({ "audience": audience });
            update
        };
        let preamble = "p".repeat(7800);
        let said = "Hello there, FIRSTPROMPT";
        assert_eq!(said.chars().count(), 24);
        let events = vec![
            addressed("r1", &preamble, json!(["assistant"])),
            update("c1", "user_message_chunk", "r1", said),
            update("c1", "agent_message_chunk", "r1", "reply"),
        ];
        let operator = json!({ "id": "u-r1", "author": "operator", "revision": 1, "text": said });
        let companion =
            json!({ "id": "a-r1", "author": "companion", "revision": 1, "text": "reply" });

        let turn = read_turn(&feed, "reader", "c1", &events, Some("r1")).unwrap();
        assert_eq!(turn["messages"], json!([operator, companion]));
        let page = read_turns(&feed, "reader", "c1", &events, 50, None).unwrap();
        assert_eq!(page["turns"].as_array().unwrap().len(), 1);
        assert_eq!(page["turns"][0]["messages"], json!([operator, companion]));
        let message = read_message(&events, "u-r1").unwrap();
        assert_eq!(message["text"], said);
        for read in [&turn, &page, &message] {
            assert!(!read.to_string().contains("ppp"), "{read}");
        }

        // What is addressed to the user, among others or alone, is theirs.
        let events = vec![
            addressed("r1", "one ", json!(["user"])),
            addressed("r1", "two ", json!(["assistant", "user"])),
            update("c1", "user_message_chunk", "r1", "three"),
        ];
        assert_eq!(
            read_message(&events, "u-r1").unwrap()["text"],
            "one two three"
        );
        assert_eq!(
            read_turn(&feed, "reader", "c1", &events, None).unwrap()["messages"][0]["text"],
            "one two three"
        );

        // A turn of nothing but the app's own instructions holds no message.
        let events = vec![
            update("c1", "user_message_chunk", "r1", "question"),
            addressed("r2", &preamble, json!(["assistant"])),
        ];
        assert_eq!(read_message(&events, "u-r2"), Err(Unread::Missing));
        assert_eq!(
            read_turn(&feed, "reader", "c1", &events, Some("r2")),
            Err(Unread::Missing)
        );
        assert_eq!(
            read_turn(&feed, "reader", "c1", &events, None).unwrap()["turn"],
            "r1"
        );
        let page = read_turns(&feed, "reader", "c1", &events, 50, None).unwrap();
        assert_eq!(page["turns"].as_array().unwrap().len(), 1);
    }
}
