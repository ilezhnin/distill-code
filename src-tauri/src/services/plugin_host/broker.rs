//! One backend's pipe: joins the lines, the messages and the rights, and keeps
//! the calls that are open in either direction. It does no I/O. The supervisor
//! hands it the bytes it read and writes the lines it gets back, each with a
//! newline after it.
//!
//! A call takes effect in [`Broker::finish`] or [`Answer::apply`] and nowhere
//! else. Both ask the authority again and then run the effect while they hold
//! it, so nothing can be switched off in between.

use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};

use super::permissions::{Admission, Authority, Direction, Pipe};
use super::rpc::{decode_for, Id, Lines, Message};
use super::types::{unique, Refusal};
use crate::services::agent_host::protocol;

/// The longest line either side may send.
pub const MAX_LINE_BYTES: usize = 256 * 1024;
const _: () = assert!(super::context::MAX_PACK_BYTES < MAX_LINE_BYTES);
/// How many requests a backend may have open at once.
const MAX_OPEN_CALLS: usize = 32;
/// Withdraws a request, in either direction. It is the only message without an
/// id. The other side still answers the request, which acknowledges it.
const CANCEL: &str = "$/cancel";
/// What the host tells a plugin without waiting for an answer: an event of a
/// chat feed it subscribed to, a setting the operator changed, a chat it was
/// switched off for.
const NOTICES: [&str; 3] = ["chat.event", "settings.changed", "chat.revoked"];

pub struct Broker {
    pipe: Pipe,
    /// The methods this host can carry out, in either direction. Another one
    /// is refused whatever the plugin was granted.
    ready: &'static [&'static str],
    lines: Lines,
    /// The host's calls the plugin has not answered. `None` once the host has
    /// cancelled one: its answer is then dropped.
    sent: BTreeMap<u64, Option<Admission>>,
    /// The plugin's calls the host has not answered, each with a number of the
    /// host's own, because the plugin may use its ids again.
    received: HashMap<Id, u64>,
    // A withdrawal releases the RPC id, never the running preparation.
    running: std::collections::HashSet<u64>,
}

/// A call of the plugin that passed every check.
#[cfg_attr(test, derive(Debug))]
pub struct Call {
    pub params: Map<String, Value>,
    id: Id,
    number: u64,
    pub deadline: std::time::Instant,
    admission: Admission,
}

impl Call {
    pub fn method(&self) -> &'static str {
        self.admission.method()
    }

    /// The number [`Event::Cancelled`] names it by.
    pub fn number(&self) -> u64 {
        self.number
    }
}

/// The plugin's answer to a call of the host.
#[cfg_attr(test, derive(Debug))]
pub struct Answer {
    call: u64,
    admission: Admission,
    result: Result<Value, Value>,
}

impl Answer {
    /// The number [`Broker::call`] gave the call.
    pub fn call(&self) -> u64 {
        self.call
    }

    /// Hands the plugin's result, or its error, to `apply`. A late one is
    /// dropped instead: the epoch or the chat grant the host made the call
    /// under is over.
    pub fn apply<T>(
        self,
        authority: &Authority,
        apply: impl FnOnce(Result<Value, Value>) -> T,
    ) -> Result<T, Refusal> {
        authority.confirm(&self.admission)?;
        Ok(apply(self.result))
    }
}

/// What the bytes of a backend turned out to say.
#[cfg_attr(test, derive(Debug))]
pub enum Event {
    /// Carry it out and pass it to [`Broker::finish`].
    Call(Call),
    /// The plugin withdrew this call. Stop the work and write the reply.
    Cancelled {
        call: u64,
        reply: String,
    },
    Answer(Answer),
    /// Nothing was done. There is a reply only when the message was a request
    /// that can be told from the others: whatever else a backend prints is not
    /// answered, or two sides could go on refusing each other forever.
    Refused {
        #[cfg_attr(not(test), allow(dead_code))]
        refusal: Refusal,
        reply: Option<String>,
    },
    /// The backend sent a line over the limit. Nothing more can be read from
    /// this pipe, so its process has to be stopped.
    Broken,
}

/// The error a plugin reads by, in `data.code`, when the answer to its call
/// does not fit one line.
pub const TOO_LONG: &str = "too_long";

/// The answer to the call `id` when what the host has to say does not fit one
/// line of [`MAX_LINE_BYTES`].
fn too_long(id: Value) -> String {
    protocol::error_response(
        id,
        protocol::error_with_data(
            -32000,
            "The answer is too long for one message",
            json!({ "code": TOO_LONG }),
        ),
    )
}

fn refused(refusal: Refusal) -> Event {
    Event::Refused {
        refusal,
        reply: None,
    }
}

impl Broker {
    pub fn new(pipe: Pipe, ready: &'static [&'static str]) -> Self {
        Self {
            pipe,
            ready,
            lines: Lines::new(MAX_LINE_BYTES),
            sent: BTreeMap::new(),
            received: HashMap::new(),
            running: Default::default(),
        }
    }

    pub fn pipe(&self) -> &Pipe {
        &self.pipe
    }

    /// Reads what the backend sent next. A message may be spread over several
    /// reads, and one read may hold several messages.
    pub fn receive(&mut self, mut bytes: &[u8], authority: &Authority) -> Vec<Event> {
        let mut events = Vec::new();
        loop {
            match self.lines.take_line(&mut bytes) {
                Ok(Some(line)) if line.trim_ascii().is_empty() => {}
                Ok(Some(line)) => events.push(self.read(&line, authority)),
                Ok(None) => return events,
                Err(_) => {
                    events.push(Event::Broken);
                    return events;
                }
            }
        }
    }

    fn read(&mut self, line: &[u8], authority: &Authority) -> Event {
        let resolving = |id: &Id| match id {
            Id::Number(call) => self
                .sent
                .get(call)
                .and_then(Option::as_ref)
                .is_some_and(|a| a.method() == "decoration.resolve"),
            Id::Text(_) => false,
        };
        match decode_for(line, resolving) {
            None => refused(Refusal::Malformed),
            Some(Message::Request { id, method, params }) => {
                self.request(id, &method, params, authority)
            }
            Some(Message::Notification { method, params }) => self.notification(&method, params),
            Some(Message::Response { id, result }) => self.response(id, result),
        }
    }

    fn request(
        &mut self,
        id: Id,
        method: &str,
        params: Map<String, Value>,
        authority: &Authority,
    ) -> Event {
        if self.received.contains_key(&id) {
            // An answer would pass for the one the first request waits for.
            return refused(Refusal::DuplicateId);
        }
        let admitted = self
            .admit(Direction::ToHost, method, &params, authority)
            .and_then(|admission| {
                if self.running.len() < MAX_OPEN_CALLS {
                    Ok(admission)
                } else {
                    Err(Refusal::TooManyCalls)
                }
            });
        match admitted {
            Ok(admission) => {
                let number = unique();
                self.running.insert(number);
                self.received.insert(id.clone(), number);
                Event::Call(Call {
                    params,
                    id,
                    number,
                    deadline: std::time::Instant::now() + std::time::Duration::from_secs(60),
                    admission,
                })
            }
            Err(refusal) => Event::Refused {
                refusal,
                reply: Some(refusal.reply(id.into())),
            },
        }
    }

    fn admit(
        &self,
        direction: Direction,
        method: &str,
        params: &Map<String, Value>,
        authority: &Authority,
    ) -> Result<Admission, Refusal> {
        let admission = authority.admit(&self.pipe, direction, method, params)?;
        if self.ready.contains(&method) {
            Ok(admission)
        } else {
            Err(Refusal::NotAvailable)
        }
    }

    fn notification(&mut self, method: &str, mut params: Map<String, Value>) -> Event {
        if method != CANCEL {
            return refused(Refusal::RequestRequired);
        }
        let id = params.remove("id").map(Id::try_from);
        let Some(Ok(id)) = id else {
            return refused(Refusal::InvalidParams);
        };
        match self.received.remove(&id) {
            Some(call) => Event::Cancelled {
                call,
                reply: Refusal::Cancelled.reply(id.into()),
            },
            // The answer was on its way, or there never was such a request.
            None => refused(Refusal::NotOpen),
        }
    }

    fn response(&mut self, id: Id, result: Result<Value, Value>) -> Event {
        let Id::Number(call) = id else {
            return refused(Refusal::NotOpen);
        };
        match self.sent.remove(&call) {
            Some(Some(admission)) => Event::Answer(Answer {
                call,
                admission,
                result,
            }),
            Some(None) => refused(Refusal::Cancelled),
            None => refused(Refusal::NotOpen),
        }
    }

    pub fn current(&self, call: &Call, authority: &Authority) -> bool {
        self.received.get(&call.id) == Some(&call.number)
            && authority.confirm(&call.admission).is_ok()
    }

    /// Answers a call of the plugin: the line to write, or `None` when the
    /// plugin has withdrawn it. `apply` gives the call its effect and returns
    /// the result, or the error, for the plugin. It does not run when the call
    /// has lost its rights since it was admitted. Slow work belongs before
    /// this, because `apply` keeps the pipe and the authority waiting.
    pub fn finish(
        &mut self,
        call: Call,
        authority: &Authority,
        apply: impl FnOnce(Map<String, Value>) -> Result<Value, Value>,
    ) -> Option<String> {
        self.running.remove(&call.number);
        if self.received.get(&call.id) != Some(&call.number) {
            return None;
        }
        self.received.remove(&call.id);
        let id = Value::from(call.id);
        let line = match authority.confirm(&call.admission) {
            Err(refusal) => refusal.reply(id.clone()),
            Ok(()) => match apply(call.params) {
                Ok(result) => protocol::response(id.clone(), result),
                Err(error) => protocol::error_response(id.clone(), error),
            },
        };
        // An answer no line holds is an error the plugin can act on. Written
        // as it is, it would not be sent, and the backend would be ended for
        // what the host itself did.
        Some(if line.len() > MAX_LINE_BYTES {
            too_long(id)
        } else {
            line
        })
    }

    /// The host did not write the call `call` to the plugin: no answer to it
    /// is awaited.
    pub fn forget(&mut self, call: u64) {
        self.sent.remove(&call);
    }

    /// Makes a call to the plugin: its number and the line to write.
    pub fn call(
        &mut self,
        method: &str,
        params: Map<String, Value>,
        authority: &Authority,
    ) -> Result<(u64, String), Refusal> {
        let admission = self.admit(Direction::ToPlugin, method, &params, authority)?;
        let call = unique();
        self.sent.insert(call, Some(admission));
        Ok((call, protocol::request(call.into(), method, params.into())))
    }

    /// Tells the plugin something it does not answer: the line to write. It
    /// passes the same checks as a call, so an event of a chat reaches the
    /// plugin only while it is on for that chat and may read its events.
    pub fn notify(
        &mut self,
        method: &str,
        params: Map<String, Value>,
        authority: &Authority,
    ) -> Result<String, Refusal> {
        if !NOTICES.contains(&method) {
            return Err(Refusal::RequestRequired);
        }
        self.admit(Direction::ToPlugin, method, &params, authority)?;
        Ok(protocol::notification(method, params.into()))
    }

    /// Withdraws a call to the plugin: the line to write, or `None` when it is
    /// answered or withdrawn already.
    pub fn cancel(&mut self, call: u64) -> Option<String> {
        self.sent.get_mut(&call)?.take()?;
        // Keep only a bounded diagnostic window. Host ids are never reused.
        if let Some(expired) = self
            .sent
            .iter()
            .filter(|(_, v)| v.is_none())
            .rev()
            .nth(MAX_OPEN_CALLS)
            .map(|(&id, _)| id)
        {
            self.sent.remove(&expired);
        }
        Some(protocol::notification(CANCEL, json!({ "id": call })))
    }

    /// The process is gone. Returns the calls that still waited for an answer
    /// and what to tell whoever made them.
    pub fn close(self) -> Vec<(u64, Refusal)> {
        self.sent
            .into_iter()
            .filter(|(_, admission)| admission.is_some())
            .map(|(call, _)| (call, Refusal::PluginUnavailable))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::super::manifest::{Host, Manifest};
    use super::super::permissions::ActionOn;
    use super::super::types::{ApiVersion, Permission};
    use super::*;
    use std::collections::BTreeSet;

    const READY: &[&str] = &[
        "initialize",
        "deactivate",
        "command.invoke",
        "ui.setState",
        "chat.subscribe",
    ];
    /// Stands for private text. It may come back to nobody but the plugin.
    const CANARY: &str = "canary-7f3a";

    fn authority(id: &str, permissions: &[&str]) -> Authority {
        let manifest = json!({
            "id": id,
            "version": "1.0.0",
            "hostApi": "^1.0",
            "minApp": "1.0.0",
            "dataSchema": 1,
            "backend": { "kind": "exe", "entry": "backend/echo.exe" },
            "permissions": permissions,
        });
        let host = Host {
            app: &semver::Version::new(1, 0, 0),
            api: &[ApiVersion(1, 0)],
            contributions: &[],
        };
        let manifest = Manifest::read(manifest.to_string().as_bytes(), None, host).unwrap();
        let everything = Permission::ALL.map(|(permission, ..)| permission);
        Authority::new(&manifest, &BTreeSet::from(everything))
    }

    /// A started and served `echo` that may use the UI and read the chat `c1`.
    fn open() -> (Broker, Authority) {
        let mut authority = authority("echo", &["ui", "chat.events:text"]);
        let broker = Broker::new(authority.attach(), READY);
        authority.serve(broker.pipe()).unwrap();
        authority.enable_chat("c1");
        (broker, authority)
    }

    fn line(message: Value) -> Vec<u8> {
        format!("{message}\n").into_bytes()
    }

    fn request(id: impl Into<Value>, method: &str, params: Value) -> Vec<u8> {
        line(json!({ "jsonrpc": "2.0", "id": id.into(), "method": method, "params": params }))
    }

    fn cancel(id: Value) -> Vec<u8> {
        line(json!({ "jsonrpc": "2.0", "method": CANCEL, "params": { "id": id } }))
    }

    fn answer(id: u64, result: Value) -> Vec<u8> {
        line(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
    }

    /// The one event `bytes` lead to.
    fn one(broker: &mut Broker, authority: &Authority, bytes: &[u8]) -> Event {
        let mut events = broker.receive(bytes, authority);
        assert_eq!(events.len(), 1, "{events:?}");
        events.remove(0)
    }

    fn admitted(broker: &mut Broker, authority: &Authority, bytes: &[u8]) -> Call {
        match one(broker, authority, bytes) {
            Event::Call(call) => call,
            other => panic!("not admitted: {other:?}"),
        }
    }

    /// The refusal `bytes` lead to and the id its reply answers, if there is one.
    fn refusal(broker: &mut Broker, authority: &Authority, bytes: &[u8]) -> (Refusal, Value) {
        match one(broker, authority, bytes) {
            Event::Refused { refusal, reply } => {
                let id = reply.map_or(Value::Null, |reply| {
                    let reply: Value = reply.parse().unwrap();
                    let number = match refusal {
                        Refusal::UnknownMethod => -32601,
                        Refusal::InvalidParams => -32602,
                        _ => -32000,
                    };
                    assert_eq!(reply["error"]["code"], number);
                    assert_eq!(reply["error"]["data"]["code"], refusal.text().0);
                    reply["id"].clone()
                });
                (refusal, id)
            }
            other => panic!("not refused: {other:?}"),
        }
    }

    fn untouched(_: Map<String, Value>) -> Result<Value, Value> {
        panic!("a call without rights took effect")
    }

    #[test]
    fn an_answer_no_line_holds_is_an_error_the_plugin_reads() {
        let (mut broker, authority) = open();
        let bytes = request("big", "ui.setState", json!({ "chat": "c1", "on": true }));
        // The frame around the text is what takes the line over its limit.
        for text in [
            "x".repeat(MAX_LINE_BYTES - 10),
            "\"".repeat(MAX_LINE_BYTES / 2),
        ] {
            let call = admitted(&mut broker, &authority, &bytes);
            let reply = broker
                .finish(call, &authority, |_| Ok(json!({ "text": text })))
                .unwrap();
            assert!(reply.len() <= MAX_LINE_BYTES, "{}", reply.len());
            let reply: Value = reply.parse().unwrap();
            assert_eq!(reply["id"], "big");
            assert_eq!(reply["error"]["code"], -32000);
            assert_eq!(reply["error"]["data"]["code"], TOO_LONG);
        }
        // An error of the app that long is cut the same way.
        let call = admitted(&mut broker, &authority, &bytes);
        let error = json!({ "code": 1, "message": "m".repeat(MAX_LINE_BYTES) });
        let reply = broker.finish(call, &authority, |_| Err(error)).unwrap();
        let reply: Value = reply.parse().unwrap();
        assert_eq!(reply["error"]["data"]["code"], TOO_LONG);
        // What fits is written as it is.
        let call = admitted(&mut broker, &authority, &bytes);
        let text = "x".repeat(MAX_LINE_BYTES - 100);
        let reply = broker
            .finish(call, &authority, |_| Ok(json!({ "text": text })))
            .unwrap();
        assert!(reply.len() <= MAX_LINE_BYTES);
        let reply: Value = reply.parse().unwrap();
        assert_eq!(
            reply["result"]["text"].as_str().map(str::len),
            Some(MAX_LINE_BYTES - 100)
        );
    }

    #[test]
    fn a_call_that_is_allowed_takes_effect_and_is_answered() {
        let (mut broker, authority) = open();
        let bytes = request(7, "ui.setState", json!({ "chat": "c1", "on": true }));
        let call = admitted(&mut broker, &authority, &bytes);
        assert_eq!(call.method(), "ui.setState");

        let mut state = None;
        let reply = broker.finish(call, &authority, |params| {
            state = params.get("on").cloned();
            Ok(json!({ "stored": true }))
        });
        assert_eq!(state, Some(json!(true)));
        let reply: Value = reply.unwrap().parse().unwrap();
        assert_eq!(
            reply,
            json!({ "jsonrpc": "2.0", "id": 7, "result": { "stored": true } })
        );

        // The id is free again, and an error of the app reaches the plugin.
        let call = admitted(&mut broker, &authority, &bytes);
        let error = json!({ "code": 1, "message": "no such contribution" });
        let reply = broker.finish(call, &authority, |_| Err(error.clone()));
        let reply: Value = reply.unwrap().parse().unwrap();
        assert_eq!(reply, json!({ "jsonrpc": "2.0", "id": 7, "error": error }));
    }

    #[test]
    fn a_call_of_the_host_is_answered_by_the_plugin() {
        let (mut broker, authority) = open();
        let params = json!({ "command": "toggle" });
        let params = params.as_object().unwrap().clone();
        let (call, sent) = broker
            .call("command.invoke", params.clone(), &authority)
            .unwrap();
        assert!(!sent.contains('\n'));
        assert_eq!(
            sent.parse::<Value>().unwrap(),
            json!({ "jsonrpc": "2.0", "id": call, "method": "command.invoke", "params": params })
        );

        let Event::Answer(done) = one(&mut broker, &authority, &answer(call, json!("done"))) else {
            panic!("the answer was not taken");
        };
        assert_eq!(done.call(), call);
        assert_eq!(
            done.apply(&authority, |result| result),
            Ok(Ok(json!("done")))
        );
        // It is answered once.
        assert_eq!(
            refusal(&mut broker, &authority, &answer(call, json!("again"))),
            (Refusal::NotOpen, Value::Null)
        );
    }

    #[test]
    fn a_message_may_arrive_in_pieces_or_with_others() {
        let params = json!({ "text": "строка\nдве" });
        let bytes = request("a", "ui.setState", params.clone());
        for cut in 0..=bytes.len() {
            let (mut broker, authority) = open();
            let mut events = broker.receive(&bytes[..cut], &authority);
            assert_eq!(events.len(), usize::from(cut == bytes.len()), "{cut}");
            events.extend(broker.receive(&bytes[cut..], &authority));
            assert!(
                matches!(&events[..], [Event::Call(call)]
                    if call.method() == "ui.setState" && json!(call.params) == params),
                "cut at {cut}: {events:?}"
            );
        }

        let (mut broker, authority) = open();
        let together = [
            request(1, "ui.setState", json!({})),
            b"\n \r\n".to_vec(),
            request(2, "chat.subscribe", json!({ "chat": "c1" })),
            request(3, "ui.setState", json!({})),
        ]
        .concat();
        // The last one is still missing its newline.
        let events = broker.receive(&together[..together.len() - 1], &authority);
        let methods: Vec<_> = events
            .iter()
            .map(|event| match event {
                Event::Call(call) => call.method(),
                other => panic!("{other:?}"),
            })
            .collect();
        assert_eq!(methods, ["ui.setState", "chat.subscribe"]);
        assert_eq!(broker.receive(b"\n", &authority).len(), 1);
    }

    #[test]
    fn a_line_that_is_no_message_is_dropped_and_the_next_one_is_served() {
        let (mut broker, authority) = open();
        for bytes in [
            "warning: printed by a library\n",
            "{\"jsonrpc\":\"2.0\",\"id\":1,\n",
            "[{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ui.setState\"}]\n",
            "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ui.setState\",\"pluginId\":\"echo-b\"}\n",
            // How a peer says that it could not read a line. Not answered, so
            // that two such peers fall silent.
            "{\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32700,\"message\":\"?\"}}\n",
        ] {
            assert_eq!(
                refusal(&mut broker, &authority, bytes.as_bytes()),
                (Refusal::Malformed, Value::Null),
                "{bytes}"
            );
            let good = request(1, "ui.setState", json!({}));
            let call = admitted(&mut broker, &authority, &good);
            broker
                .finish(call, &authority, |_| Ok(json!(null)))
                .unwrap();
        }
    }

    #[test]
    fn a_line_over_the_limit_ends_the_pipe() {
        let (mut broker, authority) = open();
        let empty = request(1, "ui.setState", json!({ "text": "" })).len() - 1;
        let text = "x".repeat(MAX_LINE_BYTES - empty);
        let longest = request(1, "ui.setState", json!({ "text": text }));
        admitted(&mut broker, &authority, &longest);

        let too_long = request(2, "ui.setState", json!({ "text": text + "x" }));
        let bytes = [
            request(3, "ui.setState", json!({})),
            too_long,
            request(4, "ui.setState", json!({})),
        ]
        .concat();
        let events = broker.receive(&bytes, &authority);
        assert!(
            matches!(&events[..], [Event::Call(_), Event::Broken]),
            "{} events",
            events.len()
        );
        let later = request(5, "ui.setState", json!({}));
        assert!(matches!(
            one(&mut broker, &authority, &later),
            Event::Broken
        ));
    }

    #[test]
    fn a_request_without_the_right_is_refused_with_its_id() {
        let (mut broker, authority) = open();
        for (method, params, expected) in [
            ("no.such.method", json!({}), Refusal::UnknownMethod),
            ("command.invoke", json!({}), Refusal::WrongDirection),
            ("deactivate", json!({}), Refusal::WrongDirection),
            ("library.put", json!({}), Refusal::ApiVersion),
            ("chat.send", json!({ "chat": "c1" }), Refusal::ApiVersion),
            ("chat.subscribe", json!({}), Refusal::InvalidParams),
            (
                "chat.subscribe",
                json!({ "chat": "c2" }),
                Refusal::ChatNotEnabled,
            ),
            (
                "ui.setState",
                json!({ "chat": "c2" }),
                Refusal::ChatNotEnabled,
            ),
            (
                "ui.setState",
                json!({ "pluginId": "echo-b" }),
                Refusal::IdentityClaim,
            ),
        ] {
            assert_eq!(
                refusal(&mut broker, &authority, &request("r", method, params)),
                (expected, json!("r")),
                "{method}"
            );
        }
        assert!(broker.received.is_empty());
    }

    #[test]
    fn nothing_is_served_before_the_grant_and_the_start() {
        // It asked for nothing, so the operator's yes to everything is empty.
        let mut authority = authority("echo", &[]);
        let mut broker = Broker::new(authority.attach(), READY);
        let state = request(1, "ui.setState", json!({}));
        assert_eq!(
            refusal(&mut broker, &authority, &state),
            (Refusal::NotServing, json!(1))
        );
        assert_eq!(
            broker
                .call("command.invoke", Map::new(), &authority)
                .unwrap_err(),
            Refusal::NotServing
        );
        broker.call("initialize", Map::new(), &authority).unwrap();
        authority.serve(broker.pipe()).unwrap();
        assert_eq!(
            refusal(&mut broker, &authority, &state),
            (Refusal::PermissionDenied, json!(1))
        );
        assert_eq!(
            broker
                .call("command.invoke", Map::new(), &authority)
                .unwrap_err(),
            Refusal::PermissionDenied
        );
    }

    #[test]
    fn a_method_the_host_cannot_carry_out_stays_closed() {
        let mut authority = authority("echo", &["ui", "chat.events:text"]);
        let mut broker = Broker::new(authority.attach(), &[]);
        authority.serve(broker.pipe()).unwrap();
        authority.enable_chat("c1");
        for method in ["ui.setState", "chat.subscribe", "chat.readTurn"] {
            assert_eq!(
                refusal(
                    &mut broker,
                    &authority,
                    &request(1, method, json!({ "chat": "c1" }))
                ),
                (Refusal::NotAvailable, json!(1)),
                "{method}"
            );
        }
        for method in ["initialize", "command.invoke", "deactivate"] {
            assert_eq!(
                broker.call(method, Map::new(), &authority).unwrap_err(),
                Refusal::NotAvailable,
                "{method}"
            );
        }
        assert!(broker.sent.is_empty());
    }

    #[test]
    fn the_pipe_decides_whose_rights_count() {
        let (mut broker, _) = open();
        let mut other = authority("echo-b", &["ui"]);
        let other_pipe = other.attach();
        other.serve(&other_pipe).unwrap();
        // `echo` calls while the rights at hand are those of `echo-b`.
        assert_eq!(
            refusal(&mut broker, &other, &request(1, "ui.setState", json!({}))),
            (Refusal::ForeignPipe, json!(1))
        );
        assert_eq!(
            broker
                .call("command.invoke", Map::new(), &other)
                .unwrap_err(),
            Refusal::ForeignPipe
        );
    }

    #[test]
    fn a_call_the_plugin_withdraws_does_not_take_effect() {
        let (mut broker, authority) = open();
        let state = request("a", "ui.setState", json!({}));
        let call = admitted(&mut broker, &authority, &state);
        match one(&mut broker, &authority, &cancel(json!("a"))) {
            Event::Cancelled {
                call: number,
                reply,
            } => {
                assert_eq!(number, call.number());
                let reply: Value = reply.parse().unwrap();
                assert_eq!(reply["id"], "a");
                assert_eq!(reply["error"]["data"]["code"], "cancelled");
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(
            refusal(&mut broker, &authority, &cancel(json!("a"))),
            (Refusal::NotOpen, Value::Null)
        );

        // The plugin uses the id again while the first call is still at work:
        // the late end of the first is not taken for the end of the second.
        let again = admitted(&mut broker, &authority, &state);
        assert_eq!(broker.finish(call, &authority, untouched), None);
        assert!(broker
            .finish(again, &authority, |_| Ok(json!(null)))
            .is_some());
    }

    #[test]
    fn a_call_is_finished_only_on_the_pipe_it_came_from() {
        let (mut first, first_authority) = open();
        let (mut second, second_authority) = open();
        let state = request(1, "ui.setState", json!({}));
        let call = admitted(&mut first, &first_authority, &state);
        admitted(&mut second, &second_authority, &state);
        assert_eq!(second.finish(call, &second_authority, untouched), None);
        assert_eq!(second.received.len(), 1);
    }

    #[test]
    fn audit_l_2_control() {
        let (mut broker, authority) = open();
        let (call, _) = broker
            .call("command.invoke", Map::new(), &authority)
            .unwrap();
        let line: Value = broker.cancel(call).unwrap().parse().unwrap();
        assert_eq!(
            line,
            json!({ "jsonrpc": "2.0", "method": "$/cancel", "params": { "id": call } })
        );
        assert_eq!(broker.cancel(call), None);
        let (next, _) = broker
            .call("command.invoke", Map::new(), &authority)
            .unwrap();
        assert_eq!(
            refusal(&mut broker, &authority, &answer(call, json!("late"))),
            (Refusal::Cancelled, Value::Null)
        );
        assert_eq!(broker.cancel(call), None);
        assert_eq!(broker.cancel(u64::MAX), None);
        let Event::Answer(done) = one(&mut broker, &authority, &answer(next, json!("current")))
        else {
            panic!("the replacement was lost");
        };
        assert_eq!(done.call(), next);
        assert_eq!(
            done.apply(&authority, |result| result),
            Ok(Ok(json!("current")))
        );
        assert!(broker.sent.is_empty());
    }

    #[test]
    fn a_late_effect_is_dropped_when_the_rights_changed_on_the_way() {
        type Change = fn(&mut Authority);
        let nothing: Change = |_| {};
        let off: Change = |authority| authority.disable_chat("c1");
        let off_and_on: Change = |authority| {
            authority.disable_chat("c1");
            authority.enable_chat("c1");
        };
        let fewer: Change = |authority| authority.approve(&BTreeSet::from([Permission::Ui]));
        for (change, expected) in [
            (nothing, None),
            (off, Some(Refusal::ChatNotEnabled)),
            (off_and_on, Some(Refusal::ChatNotEnabled)),
            (fewer, Some(Refusal::StaleEpoch)),
            (Authority::retire, Some(Refusal::StaleEpoch)),
            (
                |authority| {
                    let next = authority.attach();
                    authority.serve(&next).unwrap();
                },
                Some(Refusal::StaleEpoch),
            ),
        ] {
            let (mut broker, mut authority) = open();
            let bytes = request(1, "ui.setState", json!({ "chat": "c1" }));
            let state = admitted(&mut broker, &authority, &bytes);
            let params = json!({ "chat": "c1" }).as_object().unwrap().clone();
            let (number, _) = broker.call("command.invoke", params, &authority).unwrap();
            let bytes = answer(number, json!("late"));
            let Event::Answer(late) = one(&mut broker, &authority, &bytes) else {
                panic!("the answer was not taken");
            };

            change(&mut authority);

            let mut effects = 0;
            let reply = broker.finish(state, &authority, |_| {
                effects += 1;
                Ok(json!(null))
            });
            let reply: Value = reply.unwrap().parse().unwrap();
            let applied = late.apply(&authority, |_| effects += 1);
            match expected {
                None => {
                    assert_eq!(reply["result"], json!(null));
                    assert_eq!((applied, effects), (Ok(()), 2));
                }
                Some(refusal) => {
                    assert_eq!(reply["error"]["data"]["code"], refusal.text().0);
                    assert_eq!((applied, effects), (Err(refusal), 0));
                }
            }
        }
    }

    #[test]
    fn an_old_process_is_only_told_to_stop() {
        let (mut broker, mut authority) = open();
        authority.retire();
        assert_eq!(
            refusal(
                &mut broker,
                &authority,
                &request(1, "ui.setState", json!({}))
            ),
            (Refusal::StaleEpoch, json!(1))
        );
        assert_eq!(
            broker
                .call("command.invoke", Map::new(), &authority)
                .unwrap_err(),
            Refusal::StaleEpoch
        );
        let (call, _) = broker.call("deactivate", Map::new(), &authority).unwrap();
        let Event::Answer(stopped) = one(&mut broker, &authority, &answer(call, json!(null)))
        else {
            panic!("the answer was not taken");
        };
        assert_eq!(
            stopped.apply(&authority, |result| result),
            Ok(Ok(json!(null)))
        );
    }

    #[test]
    fn audit_l_2_regression() {
        let (mut broker, authority) = open();
        let state = |id: usize| request(id, "ui.setState", json!({}));
        let mut calls: Vec<Call> = (0..MAX_OPEN_CALLS)
            .map(|id| admitted(&mut broker, &authority, &state(id)))
            .collect();
        assert_eq!(
            refusal(&mut broker, &authority, &state(MAX_OPEN_CALLS)),
            (Refusal::TooManyCalls, json!(MAX_OPEN_CALLS))
        );
        // The first request keeps its id to itself.
        assert_eq!(
            refusal(&mut broker, &authority, &state(0)),
            (Refusal::DuplicateId, Value::Null)
        );

        // Only finishing a preparation releases a slot.
        let last = calls.pop().unwrap();
        broker
            .finish(last, &authority, |_| Ok(json!(null)))
            .unwrap();
        broker.receive(&cancel(json!(0)), &authority);
        admitted(&mut broker, &authority, &state(100));
        assert_eq!(
            refusal(&mut broker, &authority, &state(101)).0,
            Refusal::TooManyCalls
        );
        assert!(broker
            .finish(calls.remove(0), &authority, untouched)
            .is_none());
        admitted(&mut broker, &authority, &state(101));
        assert_eq!(
            refusal(&mut broker, &authority, &state(102)),
            (Refusal::TooManyCalls, json!(102))
        );
        for _ in 0..MAX_OPEN_CALLS * 3 {
            let (id, _) = broker
                .call("command.invoke", Map::new(), &authority)
                .unwrap();
            assert!(broker.cancel(id).is_some());
            assert!(broker.sent.len() <= MAX_OPEN_CALLS);
        }
    }

    #[test]
    fn only_a_cancel_may_come_without_an_id() {
        let (mut broker, authority) = open();
        let notify = |method: &str, params: Value| {
            line(json!({ "jsonrpc": "2.0", "method": method, "params": params }))
        };
        for method in ["ui.setState", "no.such.method", "$/progress"] {
            assert_eq!(
                refusal(&mut broker, &authority, &notify(method, json!({}))),
                (Refusal::RequestRequired, Value::Null),
                "{method}"
            );
        }
        for params in [json!({}), json!({ "id": null }), json!({ "id": [1] })] {
            assert_eq!(
                refusal(&mut broker, &authority, &notify(CANCEL, params)),
                (Refusal::InvalidParams, Value::Null)
            );
        }
        // An answer nobody asked for, by number and by name.
        for id in [json!(1), json!("a")] {
            let bytes = line(json!({ "jsonrpc": "2.0", "id": id, "result": 1 }));
            assert_eq!(
                refusal(&mut broker, &authority, &bytes),
                (Refusal::NotOpen, Value::Null)
            );
        }
    }

    #[test]
    fn the_calls_a_dead_process_leaves_open_are_ended() {
        let (mut broker, authority) = open();
        let mut call = || {
            broker
                .call("command.invoke", Map::new(), &authority)
                .unwrap()
                .0
        };
        let (answered, cancelled, first, second) = (call(), call(), call(), call());
        broker.receive(&answer(answered, json!(null)), &authority);
        broker.cancel(cancelled).unwrap();
        assert_eq!(
            broker.close(),
            [
                (first, Refusal::PluginUnavailable),
                (second, Refusal::PluginUnavailable)
            ]
        );
    }

    #[test]
    fn events_and_notices_reach_a_plugin_only_while_it_may_have_them() {
        const READY: &[&str] = &["chat.event", "settings.changed", "chat.revoked", "ping"];
        let mut authority = authority("echo", &["chat.events:text"]);
        let mut broker = Broker::new(authority.attach(), READY);
        authority.enable_chat("c1");
        let event = json!({ "chat": "c1", "kind": "text", "text": "hello" });
        let event = event.as_object().unwrap().clone();
        assert_eq!(
            broker
                .notify("chat.event", event.clone(), &authority)
                .unwrap_err(),
            Refusal::NotServing
        );
        authority.serve(broker.pipe()).unwrap();

        let line = broker
            .notify("chat.event", event.clone(), &authority)
            .unwrap();
        assert!(!line.contains('\n'));
        assert_eq!(
            line.parse::<Value>().unwrap(),
            json!({ "jsonrpc": "2.0", "method": "chat.event", "params": event })
        );
        assert!(broker.sent.is_empty(), "a notice waits for no answer");
        let setting = json!({ "key": "voice", "value": "low" })
            .as_object()
            .unwrap()
            .clone();
        broker
            .notify("settings.changed", setting, &authority)
            .unwrap();
        // A call is not sent as a notice.
        assert_eq!(
            broker.notify("ping", Map::new(), &authority).unwrap_err(),
            Refusal::RequestRequired
        );

        // Switched off for the chat: told so, and no event after that.
        authority.disable_chat("c1");
        let revoked = json!({ "chat": "c1" }).as_object().unwrap().clone();
        broker.notify("chat.revoked", revoked, &authority).unwrap();
        assert_eq!(
            broker
                .notify("chat.event", event.clone(), &authority)
                .unwrap_err(),
            Refusal::ChatNotEnabled
        );
        // Without the permission no event is delivered at all.
        let mut other = self::authority("echo", &["ui"]);
        let mut broker = Broker::new(other.attach(), READY);
        other.serve(broker.pipe()).unwrap();
        other.enable_chat("c1");
        assert_eq!(
            broker.notify("chat.event", event, &other).unwrap_err(),
            Refusal::PermissionDenied
        );
    }

    #[test]
    fn a_granted_message_is_handed_over_once() {
        const READY: &[&str] = &["chat.readMessage"];
        let mut authority = authority("echo", &["chat.message:read"]);
        let mut broker = Broker::new(authority.attach(), READY);
        authority.serve(broker.pipe()).unwrap();
        authority.enable_chat("c1");
        let read = |id: u64| {
            request(
                id,
                "chat.readMessage",
                json!({ "chat": "c1", "message": "m1" }),
            )
        };
        assert_eq!(
            refusal(&mut broker, &authority, &read(1)),
            (Refusal::MessageNotGranted, json!(1))
        );
        let clicked = ActionOn {
            chat: "c1".into(),
            message: "m1".into(),
            action: "read".into(),
        };
        authority.start_use(clicked, false, true);
        let (first, second) = (
            admitted(&mut broker, &authority, &read(2)),
            admitted(&mut broker, &authority, &read(3)),
        );
        let reply = broker.finish(first, &authority, |_| Ok(json!({ "text": CANARY })));
        let reply: Value = reply.unwrap().parse().unwrap();
        assert_eq!(reply["result"]["text"], CANARY);
        let reply = broker.finish(second, &authority, untouched);
        let reply: Value = reply.unwrap().parse().unwrap();
        assert_eq!(reply["error"]["data"]["code"], "message_not_granted");
    }

    #[test]
    fn a_refusal_repeats_nothing_the_backend_sent() {
        let (mut broker, authority) = open();
        let secret = json!({ "chat": CANARY, "pluginId": CANARY, CANARY: CANARY });
        let bytes = [
            format!("{CANARY}\n").into_bytes(),
            format!("{{\"{CANARY}\":\n").into_bytes(),
            request(1, CANARY, json!({})),
            request(2, "ui.setState", secret),
            request(3, "ui.setState", json!({ "chat": CANARY })),
            line(json!({ "jsonrpc": "2.0", "method": CANARY })),
            line(json!({ "jsonrpc": "2.0", "id": CANARY, "result": CANARY })),
        ]
        .concat();
        let events = broker.receive(&bytes, &authority);
        assert_eq!(events.len(), 7);
        for event in events {
            assert!(matches!(event, Event::Refused { .. }), "{event:?}");
            let seen = format!("{event:?}");
            assert!(!seen.contains(CANARY), "{seen}");
        }
    }
}
