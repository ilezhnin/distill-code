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
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use tokio::sync::mpsc::UnboundedSender;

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
/// which a turn starts (`false`), whoever hears that chat.
pub type Watcher = Box<dyn Fn(&str, bool) + Send + Sync>;

#[derive(Default)]
pub struct ChatFeed {
    /// How many subscriptions there are.
    subscriptions: AtomicUsize,
    state: Mutex<State>,
    watcher: OnceLock<Watcher>,
}

impl ChatFeed {
    fn state(&self) -> MutexGuard<'_, State> {
        // Every statement that holds the lock leaves the maps whole.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// `watcher` learns of every Stop and of every turn that starts. The
    /// first one stays.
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
        let mut members = segment_members(segment);
        members.insert("offset".into(), segment.bytes.into());
        members.insert("text".into(), text.into());
        segment.bytes += text.len() as u64;
        Self::send(state, chat, "text.delta", members);
    }

    /// The turn `turn` of `chat` began.
    pub fn turn_started(&self, chat: &str, turn: &str) {
        if let Some(watcher) = self.watcher.get() {
            watcher(chat, false);
        }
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
        if let Some(watcher) = self.watcher.get() {
            watcher(chat, true);
        }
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
    id: String,
    role: &'static str,
    turn: String,
    created: Option<String>,
    text: String,
}

/// The messages of a chat's stored updates, oldest first. Reasoning and tool
/// calls are left out.
fn messages(events: &[Value]) -> Vec<Message> {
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
            Some(last) if last.id == id && last.role == role => last.text.push_str(text),
            _ => messages.push(Message {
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

/// The turn `turn` of `chat`, or its newest one, out of the chat's stored
/// `events`: `{lineage, turn, ordinal, startedAt, outcome, messages}`.
/// `lineage` is the chat the turn was written in. `ordinal` counts the chat's
/// turns from 1. `startedAt` is in milliseconds since 1970. `outcome` is
/// `unknown` for a turn this feed did not see end and `running` for one that
/// has not ended. Each message is `{id, author, revision, text}`: the author
/// is `operator` or `companion`, and the stored text has revision 1.
pub fn read_turn(
    feed: &ChatFeed,
    chat: &str,
    events: &[Value],
    turn: Option<&str>,
) -> Option<Value> {
    let messages = messages(events);
    let mut turns: Vec<&str> = Vec::new();
    for message in &messages {
        if !turns.contains(&message.turn.as_str()) {
            turns.push(&message.turn);
        }
    }
    let turn = match turn {
        Some(turn) => turn,
        None => turns.last().copied()?,
    };
    let ordinal = turns.iter().position(|known| *known == turn)? + 1;
    let of_turn: Vec<&Message> = messages
        .iter()
        .filter(|message| message.turn == turn)
        .collect();
    let outcome = match feed.outcome(chat, turn) {
        Some(None) => "running",
        Some(Some(outcome)) => outcome.name(),
        None => "unknown",
    };
    Some(json!({
        "lineage": chat,
        "turn": turn,
        "ordinal": ordinal,
        "startedAt": epoch_ms(of_turn.first().and_then(|message| message.created.as_deref())),
        "outcome": outcome,
        "messages": of_turn
            .into_iter()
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
    }))
}

/// The most turns one `chat.turns` answers.
pub const MAX_TURNS: usize = 50;
/// The most UTF-8 bytes of message text one `chat.turns` answers.
const MAX_TURNS_BYTES: usize = 256 * 1024;

/// The stored turns of `chat`, oldest first: at most `limit` of them, the
/// newest ones, or the newest before the turn `before`. Each is what
/// [`read_turn`] answers. `more` says that older turns were left out, by the
/// count or because the text of those answered would pass the size limit.
/// `None` when the chat has no turn `before`.
pub fn read_turns(
    feed: &ChatFeed,
    chat: &str,
    events: &[Value],
    limit: usize,
    before: Option<&str>,
) -> Option<Value> {
    let mut ids: Vec<&str> = Vec::new();
    for event in events {
        if let Some(turn) = event["update"]["_meta"]["distill"]["runId"].as_str() {
            if !ids.contains(&turn) {
                ids.push(turn);
            }
        }
    }
    if let Some(before) = before {
        let end = ids.iter().position(|known| *known == before)?;
        ids.truncate(end);
    }
    let mut turns = Vec::new();
    let mut bytes = 0;
    let mut more = false;
    for id in ids.iter().rev() {
        // A turn without a message, such as one of tool calls only, is none.
        let Some(turn) = read_turn(feed, chat, events, Some(id)) else {
            continue;
        };
        let size: usize = turn["messages"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|message| message["text"].as_str().map_or(0, str::len))
            .sum();
        // The newest turn is answered whatever its size.
        if turns.len() >= limit.clamp(1, MAX_TURNS)
            || (!turns.is_empty() && bytes + size > MAX_TURNS_BYTES)
        {
            more = true;
            break;
        }
        bytes += size;
        turns.push(turn);
    }
    turns.reverse();
    Some(json!({ "turns": turns, "more": more }))
}

/// The message `message` out of a chat's stored `events`, with its turn.
pub fn read_message(events: &[Value], message: &str) -> Option<Value> {
    let messages = messages(events);
    let found = messages.iter().find(|known| known.id == message)?;
    let mut read = message_json(found);
    read["turn"] = found.turn.as_str().into();
    Some(read)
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
        let turn = read_turn(&feed, "c1", &events, None).unwrap();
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
    fn a_subscriber_hears_the_agents_text_in_segments_and_nothing_else() {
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
        let newest = read_turn(&feed, "c1", &events, None).unwrap();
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
        let first = read_turn(&feed, "c1", &events, Some("r1")).unwrap();
        assert_eq!(first["ordinal"], 1);
        assert_eq!(first["messages"][1]["text"], "first answer");
        assert!(!first.to_string().contains("secret reasoning"));
        assert_eq!(read_turn(&feed, "c1", &events, Some("r9")), None);
        assert_eq!(read_turn(&feed, "c1", &[], None), None);

        let message = read_message(&events, "a-r1").unwrap();
        assert_eq!(
            (message["text"].as_str(), message["turn"].as_str()),
            (Some("first answer"), Some("r1"))
        );
        assert_eq!(read_message(&events, "a-r9"), None);
    }
}
