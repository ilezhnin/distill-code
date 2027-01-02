//! Runs one backend process: starts it in a job it cannot leave, with a short
//! environment of its own, joins its stdio to a [`Broker`], takes it through
//! `initialize` and `activate`, and ends it.
//!
//! Rights end before the process does: stopping retires the epoch first, so
//! nothing the old process still sends takes effect while it is told to
//! `deactivate`, given time to close, and then ended with everything it
//! started. What a backend prints never reaches an error or a log from here.

use serde_json::{Map, Value};
use std::collections::{HashMap, VecDeque};
use std::ffi::OsString;
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::{mpsc, oneshot, Mutex};

use super::broker::{Broker, Call, Event, MAX_LINE_BYTES};
use super::manifest::{Backend, BackendKind};
use super::permissions::Authority;
use super::types::{safe_line, ApiVersion, Refusal};
use crate::services::process::{apply_no_window_async, StrictJob};

/// How long the backend may take to accept one line. One that stopped reading
/// its stdin is ended instead of holding the host.
pub(super) const WRITE_LIMIT: Duration = Duration::from_secs(if cfg!(test) { 2 } else { 10 });
/// Time to read final answers after exit, even if a descendant holds stdout.
pub(super) const EXIT_DRAIN: Duration = Duration::from_millis(250);
/// The least time a call is written with. A write that is cut off ends the
/// process, and a healthy one must not end because a call reached it in the
/// last moment.
const LEAST_WRITE: Duration = Duration::from_millis(100);
/// How long a line may hold the pipe past the deadline of an open check.
pub(super) const WITHDRAW_LIMIT: Duration =
    Duration::from_millis(if cfg!(test) { 500 } else { 250 });
/// The most that one `$/cancel` of a check may take.
const CANCEL_CAP: Duration = WITHDRAW_LIMIT;
/// When nothing of a check is left, counted from its own deadline. A fixed
/// point in time: no other line and no other `$/cancel` moves it.
pub(super) const WITHDRAW_CUTOFF: Duration =
    Duration::from_millis(if cfg!(test) { 1000 } else { 500 });
const READ_CHUNK_BYTES: usize = 16 * 1024;

/// The variables a backend gets, when this process has them. Everything else
/// is left out: the app's sign-ins, provider keys, `FLOCK_*` and `DISTILL_*`
/// variables and session tokens among it. This keeps secrets from being
/// handed over by accident. It is not a boundary: the process runs as the
/// user and can read the user's files.
const ENVIRONMENT: [&str; 21] = [
    "SystemRoot",
    "SystemDrive",
    "windir",
    "ComSpec",
    "PATHEXT",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "ProgramData",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "CommonProgramFiles",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
    "OS",
    "USERNAME",
    "COMPUTERNAME",
];

/// Privacy opt-outs always exported to every plugin backend (and its child
/// processes, such as Python or Node workers) so third-party libraries cannot
/// phone home after a clean install or plugin reinstall.
const PRIVACY_ENVIRONMENT: [(&str, &str); 3] = [
    ("DO_NOT_TRACK", "1"),
    ("OTEL_SDK_DISABLED", "true"),
    ("HF_HUB_DISABLE_TELEMETRY", "1"),
];

/// The environment of a backend, picked from `inherited`. `PATH` is not
/// inherited: it names the Windows folders only. Fixed telemetry opt-outs are
/// always appended so plugins never inherit opt-in tracking settings.
pub fn environment(
    inherited: impl IntoIterator<Item = (OsString, OsString)>,
) -> Vec<(OsString, OsString)> {
    let mut environment: Vec<(OsString, OsString)> = inherited
        .into_iter()
        .filter(|(name, _)| {
            name.to_str().is_some_and(|name| {
                ENVIRONMENT
                    .iter()
                    .any(|allowed| allowed.eq_ignore_ascii_case(name))
            })
        })
        .collect();
    let root = environment
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case("SystemRoot"))
        .map(|(_, root)| root.clone());
    if let Some(root) = root {
        let mut path = Path::new(&root).join("System32").into_os_string();
        path.push(";");
        path.push(&root);
        environment.push(("PATH".into(), path));
    }
    for (name, value) in PRIVACY_ENVIRONMENT {
        environment.push((name.into(), value.into()));
    }
    environment
}

/// What to start and how.
pub struct Launch<'a> {
    pub backend: &'a Backend,
    /// The verified package folder. The backend starts in it.
    pub package: &'a Path,
    /// The plugin's current data generation, which `initialize` names.
    pub data: &'a Path,
    /// A folder for what the plugin can make again. `initialize` names it
    /// as `cacheDir` when there is one.
    pub cache: Option<&'a Path>,
    /// The plugin's settings at the start, which `initialize` hands over as
    /// `settings` when there are any to hand over.
    pub settings: Option<&'a Map<String, Value>>,
    /// The managed Node that runs a `node` backend.
    pub node: Option<&'a Path>,
    pub api: ApiVersion,
    /// The methods this host can carry out.
    pub ready: &'static [&'static str],
    /// The time limit of each of `initialize` and `activate`.
    pub step: Duration,
}

/// Why a backend did not start, or a call to it did not end well. It names
/// the step and never repeats what the backend sent.
#[derive(Debug, PartialEq, Eq)]
pub enum Failure {
    /// The process could not be started.
    Spawn(String),
    /// It could not be put in its job, and was ended.
    Job(String),
    Refused(Refusal),
    /// No answer to this method within its time limit.
    Timeout(&'static str),
    /// The backend answered this method with an error. With it comes what
    /// the error says, as one bounded line without a path, when the method
    /// is one whose refusal the operator reads.
    Plugin(&'static str, Option<String>),
    /// The process is gone, or closed its side of the pipe.
    Exited,
    /// It sent a line over the limit or stopped reading, and was ended.
    Broken,
    /// The host's own line is over the limit. Nothing was sent.
    TooLong,
}

/// A backend process that was started.
pub struct Running {
    child: Child,
    job: StrictJob,
    stdin: Option<ChildStdin>,
    stdout: ChildStdout,
    broker: Broker,
    buffer: Vec<u8>,
    /// What the backend sent while the host waited for something else.
    events: VecDeque<Event>,
}

/// What the app does for the calls of a backend that is served.
pub trait Service: Send + Sync + 'static {
    /// The slow part of a call, which changes nothing: what it reads. It runs
    /// beside the pipe, so other calls are served meanwhile.
    fn prepare(
        &self,
        method: &'static str,
        params: &Map<String, Value>,
    ) -> Pin<Box<dyn Future<Output = Result<Value, Value>> + Send>>;

    /// The effect of a call and its answer. It runs only while the rights the
    /// call was admitted under still hold, and must not wait for anything.
    /// `authority` is held until the effect is there.
    fn apply(
        &self,
        authority: &Authority,
        method: &'static str,
        params: Map<String, Value>,
        prepared: Value,
    ) -> Result<Value, Value>;

    fn dispatch_guarded(
        &self,
        _authority: &Authority,
        _call: u64,
        _deadline: std::time::Instant,
        _params: &Map<String, Value>,
        _prepared: &Value,
    ) -> Result<oneshot::Receiver<Result<Value, Value>>, Value> {
        Err(serde_json::json!({"code":-32601,"message":"Unavailable"}))
    }
    fn cancelled(&self, _call: u64) {}

    /// The answer [`Service::apply`] gave last is written to the backend, and
    /// nothing else was since. What the backend has to know first, such as
    /// the number of a run it started, takes effect for the app here.
    fn answered(&self, _authority: &Authority) {}
    /// Invalidate process-bound state before waiting for any cleanup.
    fn ended(&self) {}
}

/// The most characters of a backend's error the operator is shown.
const MAX_SAID_CHARS: usize = 200;

/// What a backend's error says, as one line the operator may read.
fn said(error: &Value) -> Option<String> {
    safe_line(error.get("message")?.as_str()?, MAX_SAID_CHARS, true)
}

/// What the owner asks of a backend that is served.
pub enum Order {
    /// Call it and hand its answer to `answer`, `limit` at the longest.
    Call {
        method: &'static str,
        params: Map<String, Value>,
        limit: Duration,
        /// When the caller stops waiting, queue and pipe included. `None`:
        /// `limit` from the moment the order leaves the queue.
        deadline: Option<tokio::time::Instant>,
        /// The call is worth nothing without its caller and is not written
        /// once nobody waits. Used by settings checks and decoration resolution.
        cancel_if_abandoned: bool,
        answer: oneshot::Sender<Result<Value, Failure>>,
    },
    /// Tell it something it does not answer. One it may not hear is dropped.
    Notify {
        method: &'static str,
        params: Map<String, Value>,
    },
    Stop {
        grace: Duration,
    },
}

/// How serving a backend ended.
#[derive(Debug)]
pub enum Ended {
    /// The owner stopped it.
    Stopped(Stopped),
    /// It left, broke its pipe or stopped reading. Nothing is left of it.
    Crashed(Failure),
}

/// A call of the host the backend has not answered.
struct Waiting {
    method: &'static str,
    deadline: tokio::time::Instant,
    /// It is a check, as its order said.
    cancel_if_abandoned: bool,
    answer: oneshot::Sender<Result<Value, Failure>>,
}

/// Until when the next line may be written. `until` is its own limit. Only an
/// open check shortens it: without one this is `until`, whatever else is
/// waited for.
fn allowed(until: tokio::time::Instant, waiting: &HashMap<u64, Waiting>) -> tokio::time::Instant {
    waiting
        .values()
        .filter(|call| call.cancel_if_abandoned)
        .map(|call| call.deadline + WITHDRAW_LIMIT)
        .fold(until, tokio::time::Instant::min)
}

/// The overdue call to withdraw next, and until when its `$/cancel` may be
/// written: `None` once its cutoff has come. Checks go first, the earliest
/// deadline in front. `now` is handed in, so a test needs no clock.
fn next_late(
    waiting: &HashMap<u64, Waiting>,
    now: tokio::time::Instant,
) -> Option<(u64, Option<tokio::time::Instant>)> {
    let (is_other, deadline, number) = waiting
        .iter()
        .filter(|(_, call)| call.deadline <= now)
        .map(|(number, call)| (!call.cancel_if_abandoned, call.deadline, *number))
        .min()?;
    if is_other {
        return Some((number, Some(allowed(now + WRITE_LIMIT, waiting))));
    }
    let cutoff = deadline + WITHDRAW_CUTOFF;
    if now >= cutoff {
        return Some((number, None));
    }
    Some((number, Some(cutoff.min(now + CANCEL_CAP))))
}

/// How a backend ended.
#[derive(Debug)]
pub struct Stopped {
    /// It answered `deactivate` and left by itself in time.
    pub clean: bool,
    /// The calls it never answered, and what to tell whoever made them.
    #[cfg_attr(not(test), allow(dead_code))]
    pub unanswered: Vec<(u64, Refusal)>,
}

impl Running {
    /// Starts the backend and takes it through `initialize` and `activate`.
    /// It is served only after both. A start that fails leaves no process.
    pub async fn start(launch: &Launch<'_>, authority: &mut Authority) -> Result<Self, Failure> {
        let mut running = Self::spawn(launch, authority)?;
        if let Err(failure) = running.handshake(launch, authority).await {
            running.crashed(authority).await;
            return Err(failure);
        }
        Ok(running)
    }

    /// Has the package of `launch` bring the data folder it names from schema
    /// `from` to `to`: the backend is started, gets `initialize` and `migrate`
    /// and is ended. It is never activated and never served.
    pub async fn migrate(
        launch: &Launch<'_>,
        authority: &mut Authority,
        from: u32,
        to: u32,
        limit: Duration,
    ) -> Result<(), Failure> {
        let mut running = Self::spawn(launch, authority)?;
        let mut params = Map::new();
        params.insert("from".into(), from.into());
        params.insert("to".into(), to.into());
        let migrated = match running
            .request(authority, "initialize", hello(launch), launch.step)
            .await
        {
            Ok(_) => running.request(authority, "migrate", params, limit).await,
            Err(failure) => Err(failure),
        };
        running.stop(authority, launch.step).await;
        migrated.map(|_| ())
    }

    /// Starts the process in its job and joins its stdio to a broker.
    fn spawn(launch: &Launch<'_>, authority: &mut Authority) -> Result<Self, Failure> {
        let entry = launch
            .backend
            .locate(launch.package)
            .map_err(Failure::Spawn)?;
        let mut command = match launch.backend.kind {
            BackendKind::Exe => Command::new(&entry),
            BackendKind::Node => {
                let node = launch.node.ok_or_else(|| {
                    Failure::Spawn("No managed Node is installed to run this backend".into())
                })?;
                let mut command = Command::new(node);
                command.arg(&entry);
                command
            }
        };
        command
            .current_dir(launch.package)
            .env_clear()
            .envs(environment(std::env::vars_os()))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            // Not a protocol stream, and never read into a log.
            .stderr(Stdio::null())
            .kill_on_drop(true);
        apply_no_window_async(&mut command);
        let mut child = command
            .spawn()
            .map_err(|error| Failure::Spawn(error.to_string()))?;
        let job =
            StrictJob::contain(&mut child).map_err(|error| Failure::Job(error.to_string()))?;
        let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            job.kill();
            return Err(Failure::Spawn("The backend has no stdio".into()));
        };
        Ok(Self {
            child,
            job,
            stdin: Some(stdin),
            stdout,
            broker: Broker::new(authority.attach(), launch.ready),
            buffer: vec![0; READ_CHUNK_BYTES],
            events: VecDeque::new(),
        })
    }

    async fn handshake(
        &mut self,
        launch: &Launch<'_>,
        authority: &mut Authority,
    ) -> Result<(), Failure> {
        let mut params = hello(launch);
        if authority.supports_guard() && launch.ready.contains(&"chat.sendGuard") {
            params.insert("methods".into(), serde_json::json!(["chat.sendGuard"]));
        }
        self.request(authority, "initialize", params, launch.step)
            .await?;
        self.request(authority, "activate", Map::new(), launch.step)
            .await?;
        authority
            .serve(self.broker.pipe())
            .map_err(Failure::Refused)
    }

    /// Writes one line to the backend. A line over the limit is not sent. A
    /// backend that does not take it in time is ended.
    pub async fn send(&mut self, line: String) -> Result<(), Failure> {
        self.send_until(line, tokio::time::Instant::now() + WRITE_LIMIT)
            .await
    }

    /// [`Running::send`] with the point in time at which the backend must
    /// have taken the line. A duration would start to count some time after
    /// the clock was read; a point in time does not move.
    async fn send_until(
        &mut self,
        line: String,
        until: tokio::time::Instant,
    ) -> Result<(), Failure> {
        if line.len() > MAX_LINE_BYTES || line.contains('\n') {
            return Err(Failure::TooLong);
        }
        let Some(stdin) = self.stdin.as_mut() else {
            return Err(Failure::Exited);
        };
        let written = tokio::time::timeout_at(until, async {
            stdin.write_all(line.as_bytes()).await?;
            stdin.write_all(b"\n").await?;
            stdin.flush().await
        })
        .await;
        match written {
            Ok(Ok(())) => Ok(()),
            Ok(Err(_)) => Err(Failure::Exited),
            Err(_) => {
                self.job.kill();
                Err(Failure::Broken)
            }
        }
    }

    /// Reads once, until `deadline` at the latest, and turns what came into
    /// events. A refusal is answered here. `None` when nothing came in time.
    async fn read(
        &mut self,
        authority: &Authority,
        deadline: tokio::time::Instant,
    ) -> Result<Option<Vec<Event>>, Failure> {
        let read = tokio::time::timeout_at(deadline, self.stdout.read(&mut self.buffer)).await;
        let length = match read {
            Err(_) => return Ok(None),
            Ok(Err(_)) | Ok(Ok(0)) => return Err(Failure::Exited),
            Ok(Ok(length)) => length,
        };
        let mut events = Vec::new();
        for event in self.broker.receive(&self.buffer[..length], authority) {
            match event {
                Event::Refused { reply, .. } => {
                    if let Some(reply) = reply {
                        self.send(reply).await?;
                    }
                }
                Event::Broken => {
                    self.job.kill();
                    return Err(Failure::Broken);
                }
                other => events.push(other),
            }
        }
        Ok(Some(events))
    }

    /// Calls the backend and waits for its answer, `limit` at the longest.
    /// A call that runs out of time is withdrawn. What else the backend sends
    /// meanwhile is kept for [`Running::events`].
    pub async fn request(
        &mut self,
        authority: &Authority,
        method: &'static str,
        params: Map<String, Value>,
        limit: Duration,
    ) -> Result<Value, Failure> {
        let (call, line) = self
            .broker
            .call(method, params, authority)
            .map_err(Failure::Refused)?;
        self.send(line).await?;
        let deadline = tokio::time::Instant::now() + limit;
        loop {
            let Some(events) = self.read(authority, deadline).await? else {
                if let Some(line) = self.broker.cancel(call) {
                    self.send(line).await?;
                }
                return Err(Failure::Timeout(method));
            };
            let mut answered = None;
            for event in events {
                match event {
                    Event::Answer(answer) if answer.call() == call => {
                        answered = Some(answer.apply(authority, |result| result));
                    }
                    other => self.events.push_back(other),
                }
            }
            match answered {
                None => {}
                Some(Err(refusal)) => return Err(Failure::Refused(refusal)),
                Some(Ok(Ok(result))) => return Ok(result),
                Some(Ok(Err(_))) => return Err(Failure::Plugin(method, None)),
            }
        }
    }

    /// Asks the backend whether it still answers.
    #[cfg(test)]
    pub async fn ping(&mut self, authority: &Authority, limit: Duration) -> Result<(), Failure> {
        self.request(authority, "ping", Map::new(), limit)
            .await
            .map(|_| ())
    }

    /// What the backend sent: its calls, its withdrawals and answers nobody
    /// waited for here. Waits up to `wait` when nothing is at hand. The owner
    /// carries a call out and writes the line of [`Broker::finish`] with
    /// [`Running::send`]. `Failure::Exited` says the process is gone.
    #[cfg(test)]
    pub async fn events(
        &mut self,
        authority: &Authority,
        wait: Duration,
    ) -> Result<Vec<Event>, Failure> {
        if self.events.is_empty() {
            let deadline = tokio::time::Instant::now() + wait;
            if let Some(events) = self.read(authority, deadline).await? {
                self.events.extend(events);
            }
        }
        Ok(self.events.drain(..).collect())
    }

    #[cfg(test)]
    pub fn broker(&mut self) -> &mut Broker {
        &mut self.broker
    }

    /// Writes one line of the serving loop, in the time an open check leaves
    /// it.
    async fn pass(&mut self, line: String, waiting: &HashMap<u64, Waiting>) -> Result<(), Failure> {
        let until = allowed(tokio::time::Instant::now() + WRITE_LIMIT, waiting);
        self.send_until(line, until).await
    }

    /// Withdraws every call whose time is up. It looks again after each write:
    /// a check that ended meanwhile is taken now, with a cutoff of its own.
    /// So at its own deadline + [`WITHDRAW_CUTOFF`] at the latest the
    /// `$/cancel` of a check is written, or the process is told to end.
    async fn withdraw_late(&mut self, waiting: &mut HashMap<u64, Waiting>) -> Result<(), Failure> {
        while let Some((number, until)) = next_late(waiting, tokio::time::Instant::now()) {
            if let Some(call) = waiting.remove(&number) {
                let _ = call.answer.send(Err(Failure::Timeout(call.method)));
            }
            let Some(line) = self.broker.cancel(number) else {
                continue;
            };
            let written = match until {
                Some(until) => self.send_until(line, until).await,
                // The cutoff has come: nothing is written.
                None => Err(Failure::Broken),
            };
            if let Err(failure) = written {
                // For a broken pipe too: `end` gets there only after the
                // authority.
                self.job.kill();
                return Err(failure);
            }
        }
        Ok(())
    }

    /// Serves the backend until the owner stops it or it is gone. The pipe is
    /// read the whole time, so a call of the backend is carried out and
    /// answered while calls of the host are still open, and the other way
    /// round. The authority is held only between two waits, never across one.
    ///
    /// `alive` goes out with the first sign that the backend ends, before
    /// anything is waited for: what it said until then is not acted on any
    /// more, although its queue is still open.
    pub async fn serve(
        mut self,
        authority: Arc<Mutex<Authority>>,
        mut orders: mpsc::UnboundedReceiver<Order>,
        service: Arc<dyn Service>,
        alive: Arc<AtomicBool>,
    ) -> Ended {
        let (prepared, mut finished) = mpsc::unbounded_channel::<(Call, Result<Value, Value>)>();
        let mut waiting: HashMap<u64, Waiting> = HashMap::new();
        let mut drain = None;
        let failure = loop {
            if drain.is_some_and(|end| tokio::time::Instant::now() >= end) {
                break Failure::Exited;
            }
            // Before anything else is written, whatever is queued: `select!`
            // picks at random among what is ready.
            if let Err(failure) = self.withdraw_late(&mut waiting).await {
                break failure;
            }
            let next = waiting
                .values()
                .map(|call| call.deadline)
                .chain(drain)
                .min();
            let timeout = async {
                match next {
                    Some(deadline) => tokio::time::sleep_until(deadline).await,
                    None => std::future::pending().await,
                }
            };
            tokio::select! {
                read = self.stdout.read(&mut self.buffer) => {
                    let length = match read {
                        Ok(0) | Err(_) => break Failure::Exited,
                        Ok(length) => length,
                    };
                    let events = {
                        let authority = authority.lock().await;
                        self.broker.receive(&self.buffer[..length], &authority)
                    };
                    if let Err(failure) = self
                        .dispatch(events, &authority, &service, &prepared, &mut waiting)
                        .await
                    {
                        break failure;
                    }
                }
                // The process itself is gone. Something it started may keep
                // the pipe open. Allow queued final answers a short drain.
                _ = self.child.wait(), if alive.load(Ordering::Acquire) => {
                    alive.store(false, Ordering::Release);
                    drain = Some(tokio::time::Instant::now() + EXIT_DRAIN);
                    service.ended();
                }
                order = orders.recv() => match order {
                    None => {
                        alive.store(false, Ordering::Release);
                        let mut authority = authority.lock().await;
                        return Ended::Stopped(self.stop(&mut authority, Duration::ZERO).await);
                    }
                    Some(Order::Stop { grace }) => {
                        alive.store(false, Ordering::Release);
                        let mut authority = authority.lock().await;
                        return Ended::Stopped(self.stop(&mut authority, grace).await);
                    }
                    Some(Order::Call {
                        method,
                        params,
                        limit,
                        deadline,
                        cancel_if_abandoned,
                        answer,
                    }) => {
                        // A refresh abandons the previous receiver before
                        // enqueueing its replacement. Withdraw it on the wire
                        // before sending another resolve on this pipe.
                        if method == "decoration.resolve" {
                            for call in waiting.values_mut().filter(|c| c.method == method && c.answer.is_closed()) {
                                call.deadline = tokio::time::Instant::now();
                            }
                            if let Err(failure) = self.withdraw_late(&mut waiting).await {
                                break failure;
                            }
                        }
                        let called = {
                            let authority = authority.lock().await;
                            self.broker.call(method, params, &authority)
                        };
                        match called {
                            Err(refusal) => {
                                let _ = answer.send(Err(Failure::Refused(refusal)));
                            }
                            Ok((call, line)) => {
                                let now = tokio::time::Instant::now();
                                let deadline = deadline.unwrap_or(now + limit);
                                let remaining = deadline.saturating_duration_since(now);
                                if remaining < LEAST_WRITE
                                    || (cancel_if_abandoned && answer.is_closed())
                                {
                                    // Not one byte of it was written.
                                    self.broker.forget(call);
                                    let _ = answer.send(Err(Failure::Timeout(method)));
                                    continue;
                                }
                                let until = allowed(deadline.min(now + WRITE_LIMIT), &waiting);
                                match self.send_until(line, until).await {
                                    Ok(()) => {
                                        waiting.insert(
                                            call,
                                            Waiting {
                                                method,
                                                deadline,
                                                cancel_if_abandoned,
                                                answer,
                                            },
                                        );
                                    }
                                    // The host's own line was too long: the
                                    // backend did nothing wrong and goes on.
                                    Err(Failure::TooLong) => {
                                        self.broker.forget(call);
                                        let _ = answer.send(Err(Failure::TooLong));
                                    }
                                    Err(failure) => {
                                        if deadline <= tokio::time::Instant::now() {
                                            let _ = answer.send(Err(Failure::Timeout(method)));
                                        }
                                        break failure;
                                    }
                                }
                            }
                        }
                    }
                    Some(Order::Notify { method, params }) => {
                        let line = {
                            let authority = authority.lock().await;
                            self.broker.notify(method, params, &authority)
                        };
                        // A refusal means the plugin may not hear this any
                        // more: it was switched off for the chat meanwhile.
                        if let Ok(line) = line {
                            match self.pass(line, &waiting).await {
                                Ok(()) => {}
                                Err(Failure::TooLong) => log::warn!(
                                    "[plugin-host] {method} was too long for one message and was not told"
                                ),
                                Err(failure) => break failure,
                            }
                        }
                    }
                },
                Some((call, mut result)) = finished.recv() => {
                    // Reserve only after the read, under the original admission. The
                    // pipe keeps processing cancellations while the window responds.
                    if call.method()=="chat.send" && call.params.contains_key("guard") {
                        if let Ok(read)=&result {
                            if read.get("accepted").is_none(){
                                let rights=authority.lock().await;
                                if self.broker.current(&call,&rights){
                                    match service.dispatch_guarded(&rights,call.number(),call.deadline,&call.params,read){
                                        Err(error)=>result=Err(error),
                                        Ok(answer)=>{
                                            let prepared=prepared.clone();
                                            tokio::spawn(async move{
                                                let settled=answer.await.unwrap_or_else(|_|Err(super::context::rejected("guard_stale")));
                                                let _=prepared.send((call,settled));
                                            });
                                            continue;
                                        }
                                    }
                                }
                            }
                        }
                    }
                    let reply = {
                        let authority = authority.lock().await;
                        let method = call.method();
                        self.broker.finish(call, &authority, |params| {
                            result.and_then(|read| service.apply(&authority, method, params, read))
                        })
                    };
                    if let Some(reply) = reply {
                        match self.pass(reply, &waiting).await {
                            Ok(()) => service.answered(&*authority.lock().await),
                            // The broker answers within the limit. A line it
                            // did not bound is not the backend's fault.
                            Err(Failure::TooLong) => log::error!(
                                "[plugin-host] an answer was too long for one message and was not sent"
                            ),
                            Err(failure) => break failure,
                        }
                    }
                }
                // The next round withdraws what is late.
                () = timeout => {}
            }
        };
        // The sign goes out and the job is ended before anything is waited
        // for. A line that found the pipe broken has not ended it yet, and
        // `end` gets there only after the authority, which someone else may
        // hold past the cutoff of an open check.
        alive.store(false, Ordering::Release);
        self.job.kill();
        service.ended();
        // Whoever still waits learns from the closed channel that it is gone.
        drop(waiting);
        let mut authority = authority.lock().await;
        self.crashed(&mut authority).await;
        Ended::Crashed(failure)
    }

    /// Acts on what one read brought: answers go to whoever waits for them, a
    /// call is prepared beside the pipe, a refusal is written back.
    async fn dispatch(
        &mut self,
        events: Vec<Event>,
        authority: &Mutex<Authority>,
        service: &Arc<dyn Service>,
        prepared: &mpsc::UnboundedSender<(Call, Result<Value, Value>)>,
        waiting: &mut HashMap<u64, Waiting>,
    ) -> Result<(), Failure> {
        for event in events {
            match event {
                Event::Call(call) => {
                    let service = service.clone();
                    let prepared = prepared.clone();
                    tokio::spawn(async move {
                        let result = service.prepare(call.method(), &call.params).await;
                        // The loop is gone when the backend is: nobody is
                        // left to answer.
                        let _ = prepared.send((call, result));
                    });
                }
                Event::Answer(answer) => {
                    let Some(call) = waiting.remove(&answer.call()) else {
                        continue;
                    };
                    let applied = {
                        let authority = authority.lock().await;
                        answer.apply(&authority, |result| result)
                    };
                    let _ = call.answer.send(match applied {
                        Err(refusal) => Err(Failure::Refused(refusal)),
                        Ok(Ok(result)) => Ok(result),
                        Ok(Err(error)) => Err(Failure::Plugin(call.method, said(&error))),
                    });
                }
                Event::Cancelled { call, reply } => {
                    service.cancelled(call);
                    self.pass(reply, waiting).await?;
                }
                Event::Refused { reply, .. } => {
                    if let Some(reply) = reply {
                        self.pass(reply, waiting).await?;
                    }
                }
                Event::Broken => {
                    self.job.kill();
                    return Err(Failure::Broken);
                }
            }
        }
        Ok(())
    }

    /// Switches the backend off: its rights end at once, it is told to
    /// `deactivate` and gets `grace` to answer and as long again to leave.
    /// Then every process it started is ended, whatever it answered.
    pub async fn stop(mut self, authority: &mut Authority, grace: Duration) -> Stopped {
        authority.retire();
        let answered = self
            .request(authority, "deactivate", Map::new(), grace)
            .await
            .is_ok();
        // Its stdin closes, which a backend that reads to the end also takes
        // as the order to leave.
        self.stdin = None;
        let left = answered
            && tokio::time::timeout(grace, self.child.wait())
                .await
                .is_ok_and(|waited| waited.is_ok());
        Stopped {
            clean: left,
            unanswered: self.end().await,
        }
    }

    /// Clears away a backend that is gone or cannot be used: its rights end,
    /// whatever is left of its process tree is ended, and the calls it never
    /// answered are returned.
    pub async fn crashed(self, authority: &mut Authority) -> Vec<(u64, Refusal)> {
        authority.retire();
        self.end().await
    }

    async fn end(mut self) -> Vec<(u64, Refusal)> {
        self.stdin = None;
        self.job.kill();
        let _ = self.child.wait().await;
        self.broker.close()
    }

    /// How many processes of the backend's job still run.
    #[cfg(all(test, windows))]
    fn processes(&self) -> u32 {
        self.job.active_processes().unwrap()
    }
}

/// What `initialize` tells the backend.
fn hello(launch: &Launch<'_>) -> Map<String, Value> {
    let mut hello = Map::new();
    hello.insert("hostApi".into(), launch.api.to_string().into());
    hello.insert("dataDir".into(), launch.data.to_string_lossy().into());
    if let Some(cache) = launch.cache {
        hello.insert("cacheDir".into(), cache.to_string_lossy().into());
    }
    if let Some(settings) = launch.settings {
        hello.insert("settings".into(), Value::Object(settings.clone()));
    }
    hello
}

/// When a backend that crashed may be started again. Each crash in a row
/// doubles the wait, and after [`Backoff::MAX_CRASHES`] of them it stays
/// stopped until the operator switches it on again. A run that lasted
/// [`Backoff::STABLE`] counts as healthy and starts the count anew.
#[derive(Debug, Default)]
pub struct Backoff {
    crashes: u32,
    started: Option<Instant>,
}

impl Backoff {
    pub const MAX_CRASHES: u32 = 5;
    pub const STABLE: Duration = Duration::from_secs(300);
    const FIRST_WAIT: Duration = Duration::from_secs(1);
    const LONGEST_WAIT: Duration = Duration::from_secs(60);

    pub fn started(&mut self, now: Instant) {
        self.started = Some(now);
    }

    /// The backend crashed at `now`: how long to wait before the next start,
    /// or `None` when it has crashed too often to be started again.
    pub fn crashed(&mut self, now: Instant) -> Option<Duration> {
        let stable = self
            .started
            .take()
            .is_some_and(|started| now.duration_since(started) >= Self::STABLE);
        self.crashes = if stable { 1 } else { self.crashes + 1 };
        if self.crashes > Self::MAX_CRASHES {
            return None;
        }
        let wait = Self::FIRST_WAIT * 2_u32.pow(self.crashes - 1);
        Some(wait.min(Self::LONGEST_WAIT))
    }

    /// The operator switched the plugin on again.
    pub fn reset(&mut self) {
        *self = Self::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_backend_gets_a_short_environment_without_the_apps_secrets() {
        let inherited = [
            ("SystemRoot", "C:\\Windows"),
            ("systemdrive", "C:"),
            ("TEMP", "C:\\Temp"),
            ("Path", "C:\\flock\\bin;C:\\tools"),
            ("FLOCK_SESSION_TOKEN", "secret"),
            ("FLOCK_ROOT", "C:\\Users\\someone\\.flock"),
            ("DISTILL_ROOT", "C:\\Users\\someone\\.distill"),
            ("ANTHROPIC_API_KEY", "secret"),
            ("OPENAI_API_KEY", "secret"),
            ("GITHUB_TOKEN", "secret"),
            ("NODE_OPTIONS", "--require evil.js"),
            ("DO_NOT_TRACK", "0"),
        ]
        .map(|(name, value)| (OsString::from(name), OsString::from(value)));
        let passed: Vec<(String, String)> = environment(inherited)
            .into_iter()
            .map(|(name, value)| (name.into_string().unwrap(), value.into_string().unwrap()))
            .collect();
        let expected = [
            ("SystemRoot", "C:\\Windows"),
            ("systemdrive", "C:"),
            ("TEMP", "C:\\Temp"),
            ("PATH", "C:\\Windows\\System32;C:\\Windows"),
            ("DO_NOT_TRACK", "1"),
            ("OTEL_SDK_DISABLED", "true"),
            ("HF_HUB_DISABLE_TELEMETRY", "1"),
        ]
        .map(|(name, value)| (name.to_string(), value.to_string()));
        assert_eq!(passed, expected);
    }

    #[test]
    fn each_crash_in_a_row_waits_longer_until_the_backend_stays_stopped() {
        let start = Instant::now();
        let mut backoff = Backoff::default();
        let mut waits = Vec::new();
        for _ in 0..=Backoff::MAX_CRASHES {
            backoff.started(start);
            waits.push(backoff.crashed(start + Duration::from_secs(1)));
        }
        let seconds = |seconds| Some(Duration::from_secs(seconds));
        assert_eq!(
            waits,
            [
                seconds(1),
                seconds(2),
                seconds(4),
                seconds(8),
                seconds(16),
                None
            ]
        );
        // The operator switches it on again, and a long run forgives.
        backoff.reset();
        backoff.started(start);
        assert_eq!(backoff.crashed(start), seconds(1));
        backoff.started(start);
        assert_eq!(backoff.crashed(start), seconds(2));
        backoff.started(start);
        assert_eq!(backoff.crashed(start + Backoff::STABLE), seconds(1));
    }

    const fn ms(ms: u64) -> Duration {
        Duration::from_millis(ms)
    }

    fn open_call(deadline: tokio::time::Instant, cancel_if_abandoned: bool) -> Waiting {
        Waiting {
            method: "settings.check",
            deadline,
            cancel_if_abandoned,
            answer: oneshot::channel().0,
        }
    }

    /// Withdraws checks with these deadlines on a pipe that takes `takes` for
    /// one `$/cancel`, on points in time without a clock. When each of them
    /// was settled, in the order of the deadlines, and when `kill()` came.
    fn withdrawn(deadlines: [Duration; 3], takes: Duration) -> ([Duration; 3], Option<Duration>) {
        let start = tokio::time::Instant::now();
        let mut waiting: HashMap<u64, Waiting> = (0..)
            .zip(deadlines)
            .map(|(number, deadline)| (number, open_call(start + deadline, true)))
            .collect();
        let mut settled = [Duration::MAX; 3];
        let mut now = start;
        loop {
            let Some((number, until)) = next_late(&waiting, now) else {
                // The loop sleeps until the next deadline.
                match waiting.values().map(|call| call.deadline).min() {
                    Some(next) => now = next,
                    None => return (settled, None),
                }
                continue;
            };
            waiting.remove(&number);
            let killed = match until {
                Some(until) if now + takes <= until => {
                    now += takes;
                    settled[number as usize] = now - start;
                    continue;
                }
                Some(until) => until - start,
                None => now - start,
            };
            // `kill()` settles this one and all that are still open.
            for open in &mut settled {
                *open = (*open).min(killed);
            }
            return (settled, Some(killed));
        }
    }

    #[test]
    fn no_check_outlives_its_own_cutoff() {
        let together = [ms(0); 3];
        let staggered = [ms(0), ms(0), ms(200)];
        for deadlines in [together, staggered] {
            for takes in (0..=600).map(ms) {
                let (settled, _) = withdrawn(deadlines, takes);
                for (settled, deadline) in settled.into_iter().zip(deadlines) {
                    assert!(
                        settled <= deadline + WITHDRAW_CUTOFF,
                        "{takes:?} for each of {deadlines:?}: {settled:?}"
                    );
                }
            }
        }
        let at = |settled: [u64; 3], killed| (settled.map(ms), Some(ms(killed)));
        assert_eq!(withdrawn(together, ms(450)), at([450, 900, 1000], 1000));
        assert_eq!(withdrawn(staggered, ms(450)), at([450, 900, 1200], 1200));
        // The limits of a test are twice those of the app. So this is what the
        // app does in half the time: 240 ms for each `$/cancel`, written at
        // 240 and 480 ms, ended at 500 ms, or at 700 ms when the third check
        // ends 200 ms after the others.
        let later = [ms(0), ms(0), ms(400)];
        assert_eq!(withdrawn(together, ms(480)), at([480, 960, 1000], 1000));
        assert_eq!(withdrawn(later, ms(480)), at([480, 960, 1400], 1400));
        // A blocked pipe, and one that moves.
        assert_eq!(withdrawn(together, ms(501)), at([500; 3], 500));
        assert_eq!(
            withdrawn(together, ms(50)),
            ([ms(50), ms(100), ms(150)], None)
        );
    }

    #[test]
    fn only_an_open_check_shortens_the_time_of_a_line() {
        let now = tokio::time::Instant::now();
        let until = now + WRITE_LIMIT;
        let mut waiting = HashMap::from([(1, open_call(now, false))]);
        assert_eq!(allowed(until, &waiting), until);
        // Another call that is late goes after the checks and has the limit
        // of any line.
        assert_eq!(next_late(&waiting, now), Some((1, Some(until))));
        waiting.insert(3, open_call(now + ms(20), true));
        waiting.insert(2, open_call(now + ms(10), true));
        assert_eq!(allowed(until, &waiting), now + ms(10) + WITHDRAW_LIMIT);
        assert_eq!(allowed(now, &waiting), now);
        let later = now + ms(20);
        assert_eq!(
            next_late(&waiting, later),
            Some((2, Some(later + CANCEL_CAP)))
        );
        // Its cutoff has come: nothing is written any more.
        let cutoff = now + ms(10) + WITHDRAW_CUTOFF;
        assert_eq!(next_late(&waiting, cutoff), Some((2, None)));
    }
}

#[cfg(all(test, windows))]
mod process_tests {
    use super::super::manifest::{Host, Manifest};
    use super::super::types::Permission;
    use super::*;
    use crate::services::process::{process_is_alive, ProcessId};
    use serde_json::json;
    use std::collections::BTreeSet;
    use std::path::PathBuf;

    const READY: &[&str] = &[
        "initialize",
        "activate",
        "ping",
        "deactivate",
        "command.invoke",
        "ui.setState",
    ];
    const STEP: Duration = Duration::from_secs(20);

    /// Answers the lifecycle calls and does what `command.invoke` names.
    const ECHO: &str = r#"
const { spawn } = require('child_process');
const lines = require('readline').createInterface({ input: process.stdin });
const send = (message, then) => process.stdout.write(JSON.stringify(message) + '\n', then);
const answer = (id, result, then) => send({ jsonrpc: '2.0', id, result }, then);
let hello = null;
lines.on('line', (line) => {
  const message = JSON.parse(line);
  if (!message.method) return;
  if (message.method === 'initialize' && FLAGS.includes('--mute')) return;
  if (message.method === 'initialize') hello = message.params;
  if (message.method === 'deactivate') {
    if (FLAGS.includes('--stay')) return;
    return answer(message.id, null, () => process.exit(0));
  }
  if (message.method !== 'command.invoke') return answer(message.id, { method: message.method });
  switch (message.params.command) {
    case 'env':
      return answer(message.id, { names: Object.keys(process.env), cwd: process.cwd() });
    case 'hello':
      return answer(message.id, hello);
    case 'crash':
      return process.exit(3);
    case 'spawn': {
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return answer(message.id, { pid: child.pid });
    }
    case 'call':
      send({ jsonrpc: '2.0', id: 'a', method: 'ui.setState', params: { on: true } });
      send({ jsonrpc: '2.0', id: 'b', method: 'chat.send', params: { chat: 'c1' } });
      return answer(message.id, null);
    case 'flood':
      return process.stdout.write('x'.repeat(300 * 1024) + '\n');
    case 'sleep':
      return answer(message.id, null, () =>
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000));
    default:
      return answer(message.id, null);
  }
});
"#;

    fn node() -> PathBuf {
        let path = std::env::var_os("PATH").expect("PATH");
        std::env::split_paths(&path)
            .map(|folder| folder.join("node.exe"))
            .find(|node| node.is_file())
            .expect("node.exe on PATH runs the test backends")
    }

    struct Plugin {
        folder: tempfile::TempDir,
        manifest: Manifest,
        authority: Authority,
        node: PathBuf,
    }

    /// An unpacked package whose backend is the echo script with `flag` set.
    fn plugin(flag: &str) -> Plugin {
        let folder = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(folder.path().join("package/backend")).unwrap();
        std::fs::create_dir_all(folder.path().join("data")).unwrap();
        // The flag is written into the script, because the host passes a
        // backend no arguments.
        let script = format!("const FLAGS = ['{flag}'];\n{ECHO}");
        std::fs::write(folder.path().join("package/backend/main.js"), script).unwrap();
        let manifest = json!({
            "id": "echo",
            "version": "1.0.0",
            "hostApi": "^1.0",
            "minApp": "1.0.0",
            "dataSchema": 1,
            "backend": { "kind": "node", "entry": "backend/main.js" },
            "permissions": ["ui"],
        });
        let host = Host {
            app: &semver::Version::new(1, 0, 0),
            api: &[ApiVersion(1, 0)],
            contributions: &[],
        };
        let manifest = Manifest::read(manifest.to_string().as_bytes(), None, host).unwrap();
        let authority = Authority::new(&manifest, &BTreeSet::from([Permission::Ui]));
        Plugin {
            folder,
            manifest,
            authority,
            node: node(),
        }
    }

    async fn start(plugin: &mut Plugin, step: Duration) -> Result<Running, Failure> {
        let package = plugin.folder.path().join("package");
        let data = plugin.folder.path().join("data");
        let launch = Launch {
            backend: &plugin.manifest.backend,
            package: &package,
            data: &data,
            cache: None,
            settings: None,
            node: Some(&plugin.node),
            api: plugin.manifest.api,
            ready: READY,
            step,
        };
        Running::start(&launch, &mut plugin.authority).await
    }

    async fn invoke(
        running: &mut Running,
        authority: &Authority,
        command: &str,
    ) -> Result<Value, Failure> {
        let params = json!({ "command": command }).as_object().unwrap().clone();
        running
            .request(authority, "command.invoke", params, STEP)
            .await
    }

    async fn gone(pid: ProcessId) -> bool {
        for _ in 0..100 {
            if !process_is_alive(pid) {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        false
    }

    #[tokio::test]
    async fn a_backend_starts_is_served_and_stops_cleanly() {
        let mut plugin = plugin("");
        let mut running = start(&mut plugin, STEP).await.unwrap();
        running.ping(&plugin.authority, STEP).await.unwrap();

        // Its own short environment, in its own package folder.
        let seen = invoke(&mut running, &plugin.authority, "env")
            .await
            .unwrap();
        let names: Vec<&str> = seen["names"]
            .as_array()
            .unwrap()
            .iter()
            .map(|name| name.as_str().unwrap())
            .collect();
        assert!(!names.is_empty());
        for (privacy_name, _) in PRIVACY_ENVIRONMENT {
            assert!(
                names
                    .iter()
                    .any(|name| name.eq_ignore_ascii_case(privacy_name)),
                "{privacy_name} was not passed"
            );
        }
        for name in names {
            let allowed = ENVIRONMENT
                .iter()
                .any(|allowed| allowed.eq_ignore_ascii_case(name))
                || PRIVACY_ENVIRONMENT
                    .iter()
                    .any(|(allowed, _)| allowed.eq_ignore_ascii_case(name));
            assert!(
                allowed || name.eq_ignore_ascii_case("PATH"),
                "{name} was passed"
            );
        }
        let cwd = std::fs::canonicalize(seen["cwd"].as_str().unwrap()).unwrap();
        let package = std::fs::canonicalize(plugin.folder.path().join("package")).unwrap();
        assert_eq!(cwd, package);

        // `initialize` named the data folder and the API, and nothing that
        // was not given to the start.
        let hello = invoke(&mut running, &plugin.authority, "hello")
            .await
            .unwrap();
        let data = plugin.folder.path().join("data");
        assert_eq!(
            hello,
            json!({ "hostApi": "1.0", "dataDir": data.to_string_lossy() })
        );

        // What it calls goes through the broker: one call is admitted, the
        // other is refused, and the refusal is written back here.
        invoke(&mut running, &plugin.authority, "call")
            .await
            .unwrap();
        let mut calls = Vec::new();
        for _ in 0..20 {
            let events = running
                .events(&plugin.authority, Duration::from_millis(250))
                .await
                .unwrap();
            calls.extend(events.into_iter().filter_map(|event| match event {
                Event::Call(call) => Some(call),
                _ => None,
            }));
            if !calls.is_empty() {
                break;
            }
        }
        assert_eq!(calls.len(), 1);
        let call = calls.remove(0);
        assert_eq!(call.method(), "ui.setState");
        let reply = running
            .broker()
            .finish(call, &plugin.authority, |_| Ok(json!(null)))
            .unwrap();
        running.send(reply).await.unwrap();
        assert_eq!(
            running.send("x".repeat(MAX_LINE_BYTES + 1)).await,
            Err(Failure::TooLong)
        );
        running.ping(&plugin.authority, STEP).await.unwrap();

        let stopped = running.stop(&mut plugin.authority, STEP).await;
        assert!(
            stopped.clean && stopped.unanswered.is_empty(),
            "{stopped:?}"
        );
    }

    #[tokio::test]
    async fn initialize_hands_over_the_cache_folder_and_the_settings() {
        let mut plugin = plugin("");
        let package = plugin.folder.path().join("package");
        let data = plugin.folder.path().join("data");
        let cache = plugin.folder.path().join("cache");
        let settings = json!({ "voice": "aria", "speed": 1.25, "muted": false });
        let launch = Launch {
            backend: &plugin.manifest.backend,
            package: &package,
            data: &data,
            cache: Some(&cache),
            settings: settings.as_object(),
            node: Some(&plugin.node),
            api: plugin.manifest.api,
            ready: READY,
            step: STEP,
        };
        let mut running = Running::start(&launch, &mut plugin.authority)
            .await
            .unwrap();
        let hello = invoke(&mut running, &plugin.authority, "hello")
            .await
            .unwrap();
        assert_eq!(
            hello,
            json!({
                "hostApi": "1.0",
                "dataDir": data.to_string_lossy(),
                "cacheDir": cache.to_string_lossy(),
                "settings": settings,
            })
        );
        assert!(running.stop(&mut plugin.authority, STEP).await.clean);
    }

    #[tokio::test]
    async fn a_backend_that_does_not_start_leaves_no_process_and_no_rights() {
        let mut plugin = plugin("--mute");
        let failed = start(&mut plugin, Duration::from_millis(500)).await;
        assert_eq!(failed.err(), Some(Failure::Timeout("initialize")));
        // Nothing is served, and the next start is a new process.
        let params = Map::new();
        let pipe = plugin.authority.attach();
        let refused = plugin.authority.admit(
            &pipe,
            super::super::permissions::Direction::ToHost,
            "ui.setState",
            &params,
        );
        assert_eq!(refused.unwrap_err(), Refusal::NotServing);

        // No Node to run it with, and no entry file: said, not worked around.
        let mut plugin = self::plugin("");
        let package = plugin.folder.path().join("package");
        let launch = Launch {
            backend: &plugin.manifest.backend,
            package: &package,
            data: &package,
            cache: None,
            settings: None,
            node: None,
            api: plugin.manifest.api,
            ready: READY,
            step: STEP,
        };
        let failed = Running::start(&launch, &mut plugin.authority).await;
        assert!(matches!(failed.err(), Some(Failure::Spawn(_))));
        std::fs::remove_file(package.join("backend/main.js")).unwrap();
        let failed = start(&mut plugin, STEP).await;
        assert!(matches!(failed.err(), Some(Failure::Spawn(_))));
    }

    #[tokio::test]
    async fn a_crash_ends_the_open_calls_and_the_rights() {
        let mut plugin = plugin("");
        let mut running = start(&mut plugin, STEP).await.unwrap();
        let crashed = invoke(&mut running, &plugin.authority, "crash").await;
        assert_eq!(crashed, Err(Failure::Exited));
        let unanswered = running.crashed(&mut plugin.authority).await;
        assert!(
            matches!(&unanswered[..], [(_, Refusal::PluginUnavailable)]),
            "{unanswered:?}"
        );

        // A line over the limit ends the backend as well.
        let mut running = start(&mut plugin, STEP).await.unwrap();
        let flooded = invoke(&mut running, &plugin.authority, "flood").await;
        assert_eq!(flooded, Err(Failure::Broken));
        running.crashed(&mut plugin.authority).await;

        // After a crash the plugin starts again as a new process.
        let mut running = start(&mut plugin, STEP).await.unwrap();
        running.ping(&plugin.authority, STEP).await.unwrap();
        assert!(running.stop(&mut plugin.authority, STEP).await.clean);
    }

    /// Withdraws a check whose deadline passed `overdue` ago from a backend
    /// that reads no more and whose pipe is full: how long that took.
    async fn withdraw_blocked(overdue: Duration) -> Duration {
        let mut plugin = plugin("");
        let mut running = start(&mut plugin, STEP).await.unwrap();
        invoke(&mut running, &plugin.authority, "sleep")
            .await
            .unwrap();
        running.send("x".repeat(64 * 1024 - 1)).await.unwrap();
        let (number, _) = running
            .broker()
            .call("ping", Map::new(), &plugin.authority)
            .unwrap();
        let (answer, mut answered) = oneshot::channel();
        let now = tokio::time::Instant::now();
        let check = Waiting {
            method: "settings.check",
            deadline: now - overdue,
            cancel_if_abandoned: true,
            answer,
        };
        let mut waiting = HashMap::from([(number, check)]);
        let ended = running.withdraw_late(&mut waiting).await;
        let took = now.elapsed();
        assert_eq!(ended, Err(Failure::Broken));
        let told = answered.try_recv().unwrap();
        assert_eq!(told, Err(Failure::Timeout("settings.check")));
        assert!(waiting.is_empty());
        running.crashed(&mut plugin.authority).await;
        took
    }

    #[tokio::test]
    async fn a_blocked_cancel_has_what_is_left_until_the_cutoff() {
        // The timer tick and the scheduler of Windows, and nothing else.
        const SLACK: Duration = Duration::from_millis(300);
        let left = Duration::from_millis(100);
        let took = withdraw_blocked(WITHDRAW_CUTOFF - left).await;
        assert!(took >= left && took <= left + SLACK, "{took:?}");
        // Nothing is left: ended at once.
        let took = withdraw_blocked(WITHDRAW_CUTOFF + left).await;
        assert!(took < left, "{took:?}");
    }

    #[tokio::test]
    async fn stopping_ends_everything_the_backend_started() {
        // One that leaves when told, and one that ignores the order.
        for (flag, clean) in [("", true), ("--stay", false)] {
            let mut plugin = plugin(flag);
            let mut running = start(&mut plugin, STEP).await.unwrap();
            let spawned = invoke(&mut running, &plugin.authority, "spawn")
                .await
                .unwrap();
            let grandchild = spawned["pid"].as_u64().unwrap() as ProcessId;
            assert!(process_is_alive(grandchild));
            assert!(running.processes() >= 2, "the grandchild left the job");

            let stopped = running
                .stop(&mut plugin.authority, Duration::from_millis(1500))
                .await;
            assert_eq!(stopped.clean, clean, "{flag}");
            assert!(
                gone(grandchild).await,
                "the grandchild outlived the backend"
            );
        }
    }

    #[tokio::test]
    async fn a_strict_job_holds_a_detached_grandchild_until_it_is_dropped() {
        let folder = tempfile::tempdir().unwrap();
        let script = folder.path().join("echo.js");
        let source = r#"
const { spawn } = require('child_process');
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
  detached: true,
  stdio: 'ignore',
});
child.unref();
process.stdout.write(child.pid + '\n');
process.stdin.on('data', (data) => process.stdout.write(data));
"#;
        std::fs::write(&script, source).unwrap();
        let mut command = Command::new(node());
        command
            .arg(&script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true);
        apply_no_window_async(&mut command);
        let mut child = command.spawn().unwrap();
        let job = StrictJob::contain(&mut child).unwrap();

        let mut stdout = tokio::io::BufReader::new(child.stdout.take().unwrap());
        let mut line = String::new();
        tokio::io::AsyncBufReadExt::read_line(&mut stdout, &mut line)
            .await
            .unwrap();
        let grandchild: ProcessId = line.trim().parse().unwrap();
        // It echoes, so it runs; and both processes are in the job.
        let mut stdin = child.stdin.take().unwrap();
        stdin.write_all(b"echo\n").await.unwrap();
        line.clear();
        tokio::io::AsyncBufReadExt::read_line(&mut stdout, &mut line)
            .await
            .unwrap();
        assert_eq!(line, "echo\n");
        assert!(process_is_alive(grandchild));
        assert!(job.active_processes().unwrap() >= 2);

        // Closing the only handle is what a dying supervisor does.
        let pid = child.id().unwrap();
        drop(job);
        assert!(gone(grandchild).await, "the grandchild outlived its job");
        assert!(gone(pid).await, "the child outlived its job");

        // A process that is already gone cannot be contained, and that is an
        // error instead of a child running loose.
        let mut ended = Command::new(node());
        ended.arg("-e").arg("").kill_on_drop(true);
        apply_no_window_async(&mut ended);
        let mut ended = ended.spawn().unwrap();
        ended.wait().await.unwrap();
        assert!(StrictJob::contain(&mut ended).is_err());
    }
}
