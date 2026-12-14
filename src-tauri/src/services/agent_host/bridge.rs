//! One running ACP bridge process (claude-agent-acp, codex-acp, ...). The host
//! talks JSON-RPC over the child's stdin/stdout; responses are matched back to
//! their callers here, while notifications and agent-initiated requests are
//! handed to the host's event loop.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot, watch, OwnedSemaphorePermit, Semaphore};

use super::harness::HarnessSpec;
use super::protocol::{self, Message};
use crate::services::path_env::resolve_executable;
use crate::services::process::ProcessTree;
use crate::services::{env_key, managed_acp_tools};

/// How long a freshly started bridge gets to answer `initialize`. A process
/// that is alive but silent — a CLI waiting on a login prompt or a TTY,
/// reading our JSON as its input — never closes stdout, so without a
/// deadline it would hold its harness (and every caller queued on the spawn
/// lock) forever.
const INITIALIZE_TIMEOUT: Duration = Duration::from_secs(60);
/// The deadline for every other request but `session/prompt`, which runs
/// for as long as the agent works on the turn.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
/// How long a `session/close` gets. It is a courtesy call — the host has
/// already stopped using the session — and it happens while the user waits for
/// a chat to be deleted or moved, so a bridge that accepts the request and then
/// goes quiet must cost seconds, not the full request deadline.
const CLOSE_SESSION_TIMEOUT: Duration = Duration::from_secs(5);

const OWNED_FRAME_BYTES: usize = 16 * 1024 * 1024;
const CHAT_FRAME_BYTES: usize = 64 * 1024 * 1024;
const MAX_RETAINED_FRAME_BYTES: usize = 256 * 1024;

/// The longest message the TypeScript ACP SDK bridges read. Both
/// `claude-agent-acp` and `codex-acp` serve ACP through `@agentclientprotocol/sdk`'s
/// `ndJsonStream`, which closes the connection on a line over its default of
/// 32 MiB (`DEFAULT_MAX_MESSAGE_BYTES`, SDK 2.x); the bridge then exits, and
/// every session it serves goes with it.
const TS_SDK_BRIDGE_MESSAGE_BYTES: usize = 32 * 1024 * 1024;

/// What a request adds to its params on the wire: the JSON-RPC envelope with
/// its id and method name.
const ENVELOPE_BYTES: usize = 256;

/// The longest message `spec`'s bridge reads, with the name a refusal calls
/// it by, where the bridge has such a limit.
fn message_limit(spec: &HarnessSpec) -> Option<(usize, &'static str)> {
    matches!(spec.id, "claude-acp" | "codex-acp")
        .then_some((TS_SDK_BRIDGE_MESSAGE_BYTES, spec.label))
}

/// The length of `value` written as JSON, counted without building it.
fn json_len(value: &Value) -> usize {
    struct Count(usize);
    impl std::io::Write for Count {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0 += bytes.len();
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut count = Count(0);
    let _ = serde_json::to_writer(&mut count, value);
    count.0
}
const TRANSPORT_UNIT: usize = 1024;
const OWNED_QUEUE_UNITS: usize = 32 * 1024;
const OWNED_EVENT_SLOTS: usize = 256;
const OWNED_WRITE_SLOTS: usize = 8;
const OWNED_STDERR_LINE_BYTES: usize = 16 * 1024;
const OWNED_STDERR_TOTAL_BYTES: usize = 2 * 1024 * 1024;
const TRANSPORT_WAIT: Duration = Duration::from_secs(30);

/// Protocol traffic may be much larger than the retained answer: repository
/// turns stream tool progress for hours. Bound each minute rather than the
/// bridge's lifetime; frame and queue limits separately bound resident memory.
const OWNED_STDOUT_WINDOW: Duration = Duration::from_secs(60);
const OWNED_STDOUT_WINDOW_BYTES: usize = 128 * 1024 * 1024;

struct StdoutBudget {
    started: Instant,
    bytes: usize,
}

impl StdoutBudget {
    fn new(started: Instant) -> Self {
        Self { started, bytes: 0 }
    }

    fn admit(&mut self, bytes: usize, now: Instant) -> bool {
        if now.saturating_duration_since(self.started) >= OWNED_STDOUT_WINDOW {
            self.started = now;
            self.bytes = 0;
        }
        self.bytes = self.bytes.saturating_add(bytes);
        self.bytes <= OWNED_STDOUT_WINDOW_BYTES
    }
}

fn outgoing_budget() -> Arc<Semaphore> {
    static BUDGET: OnceLock<Arc<Semaphore>> = OnceLock::new();
    BUDGET
        .get_or_init(|| Arc::new(Semaphore::new(OWNED_QUEUE_UNITS)))
        .clone()
}

fn event_budget() -> Arc<Semaphore> {
    static BUDGET: OnceLock<Arc<Semaphore>> = OnceLock::new();
    BUDGET
        .get_or_init(|| Arc::new(Semaphore::new(OWNED_QUEUE_UNITS)))
        .clone()
}

fn event_slots() -> Arc<Semaphore> {
    static SLOTS: OnceLock<Arc<Semaphore>> = OnceLock::new();
    SLOTS
        .get_or_init(|| Arc::new(Semaphore::new(OWNED_EVENT_SLOTS)))
        .clone()
}

fn frame_units(bytes: usize) -> u32 {
    bytes.div_ceil(TRANSPORT_UNIT).max(1) as u32
}

struct QueuedFrame {
    line: String,
    _lease: OwnedSemaphorePermit,
}

enum BridgeWriter {
    Chat(mpsc::UnboundedSender<String>),
    Owned(mpsc::Sender<QueuedFrame>),
}

impl BridgeWriter {
    fn send(&self, line: String) -> Result<(), &'static str> {
        match self {
            Self::Chat(sender) => sender.send(line).map_err(|_| "bridge stdin closed"),
            Self::Owned(sender) => {
                if line.len() > OWNED_FRAME_BYTES {
                    return Err("benchmark outbound protocol frame exceeds limit");
                }
                let lease = outgoing_budget()
                    .try_acquire_many_owned(frame_units(line.len()))
                    .map_err(|_| "benchmark outgoing byte budget exhausted")?;
                sender
                    .try_send(QueuedFrame {
                        line,
                        _lease: lease,
                    })
                    .map_err(|_| "benchmark outgoing queue unavailable or full")
            }
        }
    }
}

fn bounded_json(value: &Value, cap: usize) -> Result<String, &'static str> {
    struct Frame {
        bytes: Vec<u8>,
        cap: usize,
    }
    impl std::io::Write for Frame {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            if bytes.len() > self.cap.saturating_sub(self.bytes.len()) {
                return Err(std::io::Error::other("protocol frame exceeds limit"));
            }
            self.bytes.extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut frame = Frame {
        bytes: Vec::new(),
        cap,
    };
    serde_json::to_writer(&mut frame, value)
        .map_err(|_| "benchmark outbound protocol frame exceeds limit")?;
    String::from_utf8(frame.bytes).map_err(|_| "invalid outbound protocol encoding")
}

/// How long a bridge gets to answer `method`; `None` is unbounded.
fn request_deadline(method: &str) -> Option<Duration> {
    match method {
        // The agent works on the turn for as long as it takes.
        "session/prompt" => None,
        "initialize" => Some(INITIALIZE_TIMEOUT),
        "session/close" => Some(CLOSE_SESSION_TIMEOUT),
        _ => Some(REQUEST_TIMEOUT),
    }
}

pub enum BridgeEvent {
    /// Admission follows the event into the shared router queue and is released
    /// only after processing. Ordinary interactive bridges retain their API.
    Bounded {
        event: Box<BridgeEvent>,
        bytes: OwnedSemaphorePermit,
        slot: OwnedSemaphorePermit,
    },
    Notification {
        harness: String,
        generation: u64,
        run_id: Option<String>,
        method: String,
        params: Value,
    },
    Request {
        harness: String,
        generation: u64,
        id: Value,
        method: String,
        params: Value,
    },
    /// A `session/update` the host read from the provider's own record of a
    /// session rather than from the bridge (see `kimi_relay`): a turn the
    /// bridge never forwards. Only the host queues one, so the router can
    /// trust the reply identity it is stamped with.
    Relayed {
        harness: String,
        generation: u64,
        params: Value,
    },
    Exited {
        harness: String,
        /// Which bridge process for that harness died — see
        /// [`Bridge::generation`]. A replacement may already be running and
        /// serving sessions by the time this is handled.
        generation: u64,
        /// Whether the host ended it through [`Bridge::kill`] — an idle bridge
        /// shut down, the app quitting, a bridge that would not initialize —
        /// rather than the process dying on its own.
        stopped: bool,
    },
    ExpireContinuations,
    BackgroundFinished {
        session_id: String,
        params: Value,
    },
    /// Not a bridge event at all: a marker the host puts in the same queue to
    /// learn when everything queued before it has been handled. Answering
    /// `ack` is the event loop's only work for it.
    Drained {
        ack: oneshot::Sender<Result<(), String>>,
    },
}

impl BridgeEvent {
    pub(super) fn into_admitted(
        self,
    ) -> (Self, Option<(OwnedSemaphorePermit, OwnedSemaphorePermit)>) {
        match self {
            Self::Bounded { event, bytes, slot } => (*event, Some((bytes, slot))),
            event => (event, None),
        }
    }
}

async fn admit_event(
    event: BridgeEvent,
    bytes: usize,
    owned: bool,
    events: &mpsc::UnboundedSender<BridgeEvent>,
    cancelled: &mut watch::Receiver<bool>,
) -> Result<(), &'static str> {
    if !owned {
        return events.send(event).map_err(|_| "bridge event loop closed");
    }
    admit_bounded_event(
        event,
        bytes,
        events,
        cancelled,
        event_slots(),
        event_budget(),
    )
    .await
}

/// Queues a benchmark bridge's event once it holds a slot from `slots` and its
/// bytes from `budget`. The bridge always passes the process-wide pair; tests
/// pass their own so that concurrent tests never see each other's permits.
async fn admit_bounded_event(
    event: BridgeEvent,
    bytes: usize,
    events: &mpsc::UnboundedSender<BridgeEvent>,
    cancelled: &mut watch::Receiver<bool>,
    slots: Arc<Semaphore>,
    budget: Arc<Semaphore>,
) -> Result<(), &'static str> {
    let admission = async {
        let slot = slots
            .acquire_owned()
            .await
            .map_err(|_| "benchmark event budget closed")?;
        let lease = budget
            .acquire_many_owned(frame_units(bytes))
            .await
            .map_err(|_| "benchmark event byte budget closed")?;
        events
            .send(BridgeEvent::Bounded {
                event: Box::new(event),
                bytes: lease,
                slot,
            })
            .map_err(|_| "bridge event loop closed")
    };
    if *cancelled.borrow() {
        return Err("benchmark bridge stopped");
    }
    tokio::select! {
        _ = cancelled.changed() => Err("benchmark bridge stopped"),
        result = tokio::time::timeout(TRANSPORT_WAIT, admission) =>
            result.unwrap_or(Err("benchmark event backpressure deadline exceeded")),
    }
}

struct PendingRequest {
    reply: oneshot::Sender<Result<Value, Value>>,
    turn: Option<(String, String)>,
    config_context: Option<(String, Option<String>)>,
}

type Pending = Mutex<HashMap<u64, PendingRequest>>;

fn received_run(pending: &Pending, params: &Value) -> Option<String> {
    let session_id = protocol::session_id(params)?;
    pending.lock().ok()?.values().find_map(|request| {
        let (session, run) = request.turn.as_ref()?;
        (session == &session_id).then(|| run.clone())
    })
}

/// Prompts the host stopped waiting for (see [`Bridge::abandon_turn`]) whose
/// answer the agent still owes, by request id, with their bridge session, run
/// and when the host ended them.
type Abandoned = Mutex<HashMap<u64, (String, String, Instant)>>;

/// How long an abandoned prompt keeps its session's updates after the host
/// ended it (see [`update_run`]). An agent answers a cancel in well under a
/// second (claude-agent-acp settles every cancelled prompt at once), and the
/// host already gave it 15 s (the router's `CANCEL_ANSWER_GRACE`) before
/// abandoning the prompt; one still silent a minute after that has dropped
/// the prompt rather than being slow to stop it. Without a bound such an
/// agent had every later update of the chat credited to the dead run, and
/// the router dropped them until the bridge exited (2026-11-25 audit, X-2);
/// with it, it costs at most the first minute of the next turn.
const ABANDONED_ANSWER_WAIT: Duration = Duration::from_secs(60);

/// The run an update read off the bridge at `now` belongs to. An abandoned
/// turn of its session comes first: the agent was told to stop and did not
/// answer, so it is still at work on that turn, and what it says about the
/// session until it answers, or for [`ABANDONED_ANSWER_WAIT`] at most,
/// belongs to that turn. A prompt sent after it is only started once the
/// agent has answered the old one, yet its pending entry used to claim that
/// output, and the old turn's reply was stored as the reply to the next
/// message (2026-11-25 hunt, D-2). The router drops a turn update whose run
/// is not the one running.
fn update_run(
    pending: &Pending,
    abandoned: &Abandoned,
    params: &Value,
    now: Instant,
) -> Option<String> {
    let session_id = protocol::session_id(params)?;
    let owed = abandoned.lock().ok().and_then(|mut abandoned| {
        // Past `ABANDONED_ANSWER_WAIT` the agent has dropped the prompt: it
        // is forgotten, claims nothing more, and a late answer to it is an
        // unknown id.
        abandoned.retain(|_, (_, _, since)| {
            now.saturating_duration_since(*since) < ABANDONED_ANSWER_WAIT
        });
        abandoned
            .values()
            .find_map(|(session, run, _)| (session == &session_id).then(|| run.clone()))
    });
    owed.or_else(|| received_run(pending, params))
}

/// Whether response `id` answers an abandoned prompt, which is forgotten if
/// so: the agent has finished that turn, and what it says next is the next
/// turn's.
fn answered_abandoned(abandoned: &Abandoned, id: &Value) -> bool {
    id.as_u64().is_some_and(|key| {
        abandoned
            .lock()
            .ok()
            .and_then(|mut abandoned| abandoned.remove(&key))
            .is_some()
    })
}

/// Where the prompt of every turn the host has claimed and not yet ended
/// stands, by run id. A Stop decides here under the same lock a turn's prompt
/// is written under (see [`Bridge::cancel_turn`]), so it can no longer reach
/// the agent ahead of the prompt it cancels: one pressed before the prompt is
/// written ends the turn without writing it, one pressed later is sent behind
/// it. A cancel that went first found an idle agent, which then ran the whole
/// turn while the host ended it as cancelled after the grace and showed the
/// chat idle (2026-11-25 hunt, D-2). The ledger also tells a Stop that a run
/// has no turn behind it any more (D-1).
///
/// One ledger for the process, keyed by run id rather than kept per bridge:
/// a Stop reaches a chat through its current route, and a run id names one
/// turn whatever process it was started on.
static TURNS: LazyLock<Mutex<HashMap<String, TurnPhase>>> = LazyLock::new(Default::default);

fn turn_ledger() -> std::sync::MutexGuard<'static, HashMap<String, TurnPhase>> {
    TURNS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum TurnPhase {
    /// Claimed; its prompt has not been written.
    Preparing,
    /// Stopped before its prompt was written. The prompt is never written.
    Stopped,
    /// Its prompt is in the bridge's writer queue, ahead of any later cancel.
    Written,
}

/// A claimed turn's entry in the turn ledger, held by whoever runs the turn
/// for as long as it runs. However the owner ends (an answer, an error, a
/// panic, a dropped task), dropping this closes the entry.
pub struct OpenTurn {
    run_id: String,
}

impl OpenTurn {
    pub fn open(run_id: &str) -> Self {
        turn_ledger().insert(run_id.to_string(), TurnPhase::Preparing);
        Self {
            run_id: run_id.to_string(),
        }
    }

    /// Moves the hold to the next turn the same owner runs (a steered one).
    pub fn reopen(&mut self, run_id: &str) {
        let mut ledger = turn_ledger();
        ledger.remove(&self.run_id);
        ledger.insert(run_id.to_string(), TurnPhase::Preparing);
        self.run_id = run_id.to_string();
    }

    /// Whether a live turn owns `run_id`.
    pub fn is_open(run_id: &str) -> bool {
        turn_ledger().contains_key(run_id)
    }

    /// Stops this turn before its prompt is written, for a Stop that came
    /// before the turn was claimed and so found nothing to stop.
    pub fn stop(&self) {
        let mut ledger = turn_ledger();
        if ledger.get(&self.run_id) == Some(&TurnPhase::Preparing) {
            ledger.insert(self.run_id.clone(), TurnPhase::Stopped);
        }
    }
}

impl Drop for OpenTurn {
    fn drop(&mut self) {
        turn_ledger().remove(&self.run_id);
    }
}

/// What a Stop did to a chat's turn; see [`Bridge::cancel_turn`].
#[derive(Debug, PartialEq, Eq)]
pub enum CancelOutcome {
    /// `session/cancel` was sent; where the turn had a prompt, behind it.
    Sent,
    /// The turn's prompt was not written yet. It never will be, and nothing
    /// was sent: nothing of this turn is in the agent to cancel.
    Withheld,
    /// `session/cancel` was sent, but no live turn owns the run the chat
    /// still names. Nothing ends that run unless the caller does.
    Unowned,
}

/// The answer to a prompt a Stop kept from being written. The agent never
/// saw it; `promptWithheld` tells the host so (a transcript the prompt was to
/// carry over is still owed) and means nothing to the renderer.
fn withheld_answer() -> Value {
    json!({"stopReason": "cancelled", "_meta": {"distill": {"promptWithheld": true}}})
}

/// Whether a prompt's answer is the one a Stop gave it before it was written.
pub fn prompt_withheld(answer: &Value) -> bool {
    answer.pointer("/_meta/distill/promptWithheld") == Some(&Value::Bool(true))
}

/// Whether a bridge's output ended because the host stopped it: `kill`
/// clears `alive` before it ends the process, and `stop_sandbox` sets
/// `stop_requested` before it waits for `bench-kill` to end it from outside.
fn ended_by_host(alive: &AtomicBool, stop_requested: &AtomicBool) -> bool {
    !alive.load(Ordering::SeqCst) || stop_requested.load(Ordering::SeqCst)
}

/// What [`Bridge::spawn_scoped`] says when the process started but did not
/// answer `initialize`; see [`failed_to_initialize`].
const INITIALIZE_FAILED: &str = "bridge failed to initialize: ";

/// Whether a [`Bridge::spawn_scoped`] error is a process that started and
/// then failed `initialize`, rather than a CLI that was not found or could
/// not be started at all.
pub fn failed_to_initialize(error: &str) -> bool {
    error.contains(INITIALIZE_FAILED)
}

/// The bridge's stdout has ended: mark it dead and fail every request still
/// waiting for an answer that will never come.
///
/// `alive` is set while the `pending` lock is held, which is the same lock
/// [`Bridge::register_owned`] registers under. That is what closes the race:
/// a request either registers before this drain (and is failed by it) or sees
/// the bridge as gone. Registering *after* the drain would wait forever — the
/// writer channel is still open so nothing errors, and `session/prompt` has no
/// deadline to rescue it.
fn fail_pending_on_exit(pending: &Pending, alive: &AtomicBool) {
    let guard = pending.lock();
    alive.store(false, Ordering::SeqCst);
    if let Ok(mut pending) = guard {
        for (_, request) in pending.drain() {
            // Read by the operator too: a turn this cuts short keeps this text
            // as the reason it stops where it does.
            let _ = request.reply.send(Err(protocol::internal(
                "The agent's bridge exited before this turn finished",
            )));
        }
    }
}

fn transport_failed(
    pending: &Pending,
    alive: &AtomicBool,
    cancelled: &watch::Sender<bool>,
    reason: &str,
) {
    fail_bounded_pending(
        pending,
        alive,
        cancelled,
        "transport_budget_exceeded",
        reason,
    );
}

fn fail_bounded_pending(
    pending: &Pending,
    alive: &AtomicBool,
    cancelled: &watch::Sender<bool>,
    kind: &str,
    reason: &str,
) {
    alive.store(false, Ordering::SeqCst);
    if let Ok(mut pending) = pending.lock() {
        for (_, request) in pending.drain() {
            let _ = request.reply.send(Err(protocol::error_with_data(
                -32000,
                reason,
                json!({"kind":kind}),
            )));
        }
    }
    cancelled.send_replace(true);
}

fn startup_supervision_issue(line: &str) -> Option<(&'static str, &'static str)> {
    if line.starts_with("resource_busy:") {
        Some(("resource_busy","resource_busy: Linux resource reservation expired or was unavailable before provider startup"))
    } else {
        None
    }
}

/// Hands out [`Bridge::generation`]. Process-wide, so no two bridges of a run
/// ever share one, whatever harness they belong to.
static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);

pub struct Bridge {
    pub harness: String,
    /// Which bridge process this is. A session's runtime records the
    /// generation it was accepted by, so the exit of an older process cannot
    /// be mistaken for the exit of the one now serving the harness (and a
    /// session attached to the old process is never routed at the new one,
    /// which has never heard of its session id).
    generation: u64,
    /// The file this process runs, as [`executable_fingerprint`] describes
    /// it: what the model inventory probed through this bridge was read from.
    executable: Value,
    agent_capabilities: RwLock<Value>,
    zai: Option<Arc<Mutex<super::zai::ConfigAdapter>>>,
    writer: BridgeWriter,
    /// See [`message_limit`]: a request past it is refused, never written.
    message_limit: Option<(usize, &'static str)>,
    transport_cancelled: watch::Sender<bool>,
    startup_failure: Arc<Mutex<Option<Value>>>,
    pending: Arc<Pending>,
    /// See [`Abandoned`].
    abandoned: Arc<Abandoned>,
    next_id: AtomicU64,
    alive: Arc<AtomicBool>,
    /// Set while the host waits for a stop it asked for (`stop_sandbox`);
    /// see [`ended_by_host`].
    stop_requested: Arc<AtomicBool>,
    /// When the host last used this process: handed it out for work (see
    /// [`Bridge::touch`]), or sent it a request or got an answer back. What the
    /// host measures an idle bridge by before shutting it down.
    last_used: Mutex<Instant>,
    child: Mutex<Option<Child>>,
    /// The bridge and everything it started — the agent CLI a node bridge
    /// spawns is a grandchild no kill of `child` reaches.
    tree: Option<ProcessTree>,
    sandbox_id: Option<String>,
    sandbox_stopped: AtomicBool,
}

/// Everything a bridge process inherits: the user's login-shell environment,
/// the directories to put in front of PATH (managed bridge shims, the flockctl
/// shim), and host-provided variables such as `FLOCKCTL_LOCK`.
#[derive(Clone)]
pub struct SpawnEnv {
    pub shell_env: HashMap<String, String>,
    pub prepend_dirs: Vec<PathBuf>,
    pub extra_env: Vec<(String, String)>,
    pub remove_env: Vec<String>,
}

/// The file `spec.command` runs as it stands on disk right now, or `None`
/// where the harness is not installed.
///
/// A harness CLI is updated underneath Flock — by its own updater, by npm,
/// by the doctor — and the models it serves change with it. This is the cheap
/// question the model inventory asks before trusting its cache: the path the
/// command resolves to, plus the size and modification time of what runs
/// there (the node entrypoint behind a managed launcher, the binary or shim
/// otherwise). Comparing the answer costs a `stat`, never a bridge process.
pub fn executable_fingerprint(spec: &HarnessSpec, env: &SpawnEnv) -> Option<Value> {
    let executable = resolve_executable(
        spec.command,
        &env.prepend_dirs,
        env_key::get(&env.shell_env, "PATH"),
    )?;
    Some(fingerprint_of(spec.id, &executable))
}

fn fingerprint_of(harness_id: &str, executable: &Path) -> Value {
    let target = managed_launcher(harness_id, executable)
        .map(|(_, entrypoint)| entrypoint)
        .unwrap_or_else(|| executable.to_path_buf());
    let metadata = std::fs::metadata(&target).ok();
    let modified = metadata
        .as_ref()
        .and_then(|metadata| metadata.modified().ok())
        .and_then(|modified| modified.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|since| since.as_secs());
    let mut fingerprint = json!({
        "path": target.to_string_lossy(),
        "len": metadata.as_ref().map(std::fs::Metadata::len),
        "modified": modified,
    });
    if harness_id == "zai-acp" {
        fingerprint["configAdapter"] = json!(super::zai::ADAPTER_REVISION);
    }
    fingerprint
}

/// The `node <entrypoint>` pair a managed bridge's Windows `.cmd` launcher
/// runs, read out of the launcher itself so the bridge can be started without
/// it.
///
/// `Command::new("x.cmd")` on Windows runs the batch file through `cmd.exe /c`,
/// which makes the tokio `Child` — and everything `start_kill`, `kill_on_drop`
/// and the app-exit sweep can reach — `cmd.exe` rather than node. Killing it
/// leaves node (and the agent CLI it spawned) running the turn, which is what
/// users see as orphaned `node.exe` in Task Manager after quitting. Spawning
/// node directly makes the child the process we actually want to kill.
///
/// The agent CLI node spawns (`claude.exe`, `codex`) is a grandchild either
/// way; the bridge's [`ProcessTree`] is what ends that one.
///
/// Returns `None` for anything that is not a launcher we wrote (see
/// `managed_acp_tools::shim_contents`), so an unrecognised or hand-edited
/// `.cmd` keeps being launched the old way. Callers apply it only to harnesses
/// we installed ourselves — see [`Bridge::spawn`].
/// The `node <entrypoint>` pair to start `harness_id` with, or `None` to start
/// the resolved executable itself. Only a harness this build installs is read as
/// a launcher: the shim shape is one *we* write, and a third-party `.cmd` that
/// happens to match it would be re-spelled with any further arguments on its
/// line silently dropped.
fn managed_launcher(harness_id: &str, executable: &Path) -> Option<(PathBuf, PathBuf)> {
    if managed_acp_tools::is_managed(harness_id) {
        return managed_cmd_launcher(executable);
    }
    // An explicit tools directory disables managed installation. An isolated
    // app-driver fixture can still name a Node entrypoint, but only its exact
    // validated path and bytes authorize bypassing this deliberately simple
    // wrapper. Production pins and arbitrary third-party launchers stay on the
    // existing path above.
    #[cfg(feature = "app-test-driver")]
    {
        fixture_cmd_launcher(harness_id, executable, |entrypoint| {
            matches!(super::execution_fixture::verified(entrypoint), Ok(Some(_)))
        })
    }
    #[cfg(not(feature = "app-test-driver"))]
    {
        None
    }
}

#[cfg(feature = "app-test-driver")]
fn fixture_cmd_launcher(
    harness_id: &str,
    shim: &Path,
    verified: impl FnOnce(&Path) -> bool,
) -> Option<(PathBuf, PathBuf)> {
    if harness_id != "claude-acp"
        || !shim
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("cmd"))
    {
        return None;
    }
    let body = std::fs::read_to_string(shim).ok()?;
    let mut lines = body.lines().map(str::trim).filter(|line| !line.is_empty());
    if !lines.next()?.eq_ignore_ascii_case("@echo off") {
        return None;
    }
    let line = lines.next()?;
    if lines.next().is_some() {
        return None;
    }
    let (node, entrypoint) = line
        .strip_prefix('"')?
        .strip_suffix("\" %*")?
        .split_once("\" \"")?;
    // Never silently drop shell commands or extra launcher arguments. Only
    // the two quoted paths and literal argument forwarding are accepted.
    if node.contains('"') || entrypoint.contains('"') {
        return None;
    }
    let node = cmd_launcher_target(node, shim.parent()?);
    let entrypoint = cmd_launcher_target(entrypoint, shim.parent()?);
    (node.is_file() && verified(&entrypoint)).then_some((node, entrypoint))
}

fn managed_cmd_launcher(shim: &Path) -> Option<(PathBuf, PathBuf)> {
    if !shim
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("cmd"))
    {
        return None;
    }
    let body = std::fs::read_to_string(shim).ok()?;
    parse_cmd_launcher(&body, shim.parent()?)
}

/// The command line out of a managed `.cmd` launcher's body. `shim_dir` is the
/// directory the launcher lives in, which is what `%~dp0` stands for.
fn parse_cmd_launcher(body: &str, shim_dir: &Path) -> Option<(PathBuf, PathBuf)> {
    let line = body.lines().map(str::trim).rfind(|line| {
        !line.is_empty()
            && !line.starts_with('@')
            && !line[..3.min(line.len())].eq_ignore_ascii_case("rem")
    })?;
    // `%*` forwards the bridge's own arguments; `spec.args` supplies those.
    let line = line.strip_suffix("%*").unwrap_or(line).trim_end();
    let mut quoted = line.split('"').skip(1).step_by(2);
    let node = cmd_launcher_target(quoted.next()?, shim_dir);
    let entrypoint = cmd_launcher_target(quoted.next()?, shim_dir);
    if quoted.next().is_some() {
        // More than the two paths we write: not our launcher.
        return None;
    }
    // The launcher is only worth bypassing if it points at a node that is
    // really there; otherwise let cmd.exe report the failure as before.
    node.is_file().then_some((node, entrypoint))
}

/// One double-quoted path out of a launcher body: `%%` is cmd's escape for a
/// literal `%`, and a `%~dp0` prefix means "relative to the launcher".
fn cmd_launcher_target(quoted: &str, shim_dir: &Path) -> PathBuf {
    let unescaped = quoted.replace("%%", "%");
    match unescaped.strip_prefix("%~dp0") {
        Some(relative) => shim_dir.join(relative.replace('\\', std::path::MAIN_SEPARATOR_STR)),
        None => PathBuf::from(unescaped),
    }
}

/// What a host-owned benchmark bridge runs in place of the harness command.
pub struct OwnedLaunch {
    pub program: PathBuf,
    pub args: Vec<String>,
    /// The file the executable fingerprint describes: the pinned entrypoint or
    /// binary the profile was verified against.
    pub fingerprint_target: PathBuf,
    pub sandbox: Option<(String, String)>,
}

fn missing_bridge(spec: &HarnessSpec) -> String {
    format!(
        "The {} bridge (`{}`) is not installed. Set it up from Settings → AI providers.",
        spec.label, spec.command
    )
}

/// Installs `env` on a bridge `command`. An `owned` launch starts from a
/// cleared environment, so nothing of Flock's own process reaches it, and
/// the launcher-identity scrub is skipped: it removes by name, after
/// everything below, and would also take away what the host set under such a
/// name (a provider home that Orca redirects for Flock itself, say).
pub(super) fn apply_env(
    command: &mut std::process::Command,
    spec: &HarnessSpec,
    env: &SpawnEnv,
    owned: bool,
) {
    if owned {
        command.env_clear();
    }
    // Remove inherited credentials before installing this account's own
    // environment. Filtering only shell_env would still inherit the host.
    for key in &env.remove_env {
        command.env_remove(key);
    }
    let extended_path = crate::services::path_env::build_extended_path_with_prepended_dirs(
        env_key::get(&env.shell_env, "PATH"),
        &env.prepend_dirs,
    );
    for (key, value) in &env.shell_env {
        if env_key::matches(key, "PATH") {
            continue;
        }
        command.env(key, value);
    }
    command.env("PATH", extended_path);
    for (key, value) in &env.extra_env {
        command.env(key, value);
    }
    for key in spec.env_remove {
        command.env_remove(key);
    }
    for (key, value) in spec.env {
        command.env(key, value);
    }
    // `RUST_LOG` configures Flock's own log. Handed down, it turns a
    // Rust-built bridge (grok) into an INFO firehose whose stderr lands in
    // flock.log and rotates it every few minutes, taking crash history
    // with it.
    command.env_remove("RUST_LOG");
    if !owned {
        crate::services::shell_env::remove_inherited_launcher_env(command);
    }
}

impl Bridge {
    pub async fn spawn(
        spec: &HarnessSpec,
        env: &SpawnEnv,
        events: mpsc::UnboundedSender<BridgeEvent>,
    ) -> Result<Arc<Bridge>, String> {
        Self::spawn_scoped(spec, env, events, spec.id, None).await
    }

    /// Starts the bridge for `route_key`. A benchmark route runs only an
    /// `owned` launch, in a cleared environment.
    pub async fn spawn_scoped(
        spec: &HarnessSpec,
        env: &SpawnEnv,
        events: mpsc::UnboundedSender<BridgeEvent>,
        route_key: &str,
        owned: Option<&OwnedLaunch>,
    ) -> Result<Arc<Bridge>, String> {
        if route_key.contains("\u{1f}benchmark:") && owned.is_none() {
            return Err("capability_missing: benchmark execution requires an owned launch".into());
        }
        // A chat's Kimi Code bridge loads the preload that lets the host steer
        // it (see `kimi_steering`); a benchmark's owned launch never does.
        let mut node_options = None;
        let (program, args, executable_fingerprint) = match owned {
            Some(launch) => (
                launch.program.clone(),
                launch.args.clone(),
                launch.sandbox.as_ref().map_or_else(
                    || fingerprint_of(spec.id, &launch.fingerprint_target),
                    |(_, revision)| json!({"sandbox":"distill-bench","revision":revision}),
                ),
            ),
            None => {
                let executable = resolve_executable(
                    spec.command,
                    &env.prepend_dirs,
                    env_key::get(&env.shell_env, "PATH"),
                )
                .ok_or_else(|| missing_bridge(spec))?;
                // A managed bridge resolves to a `.cmd` launcher we wrote
                // ourselves; run what it runs, so the child we hold (and kill)
                // is node rather than the `cmd.exe` that would leave node
                // behind. Only for harnesses we installed: a third-party `.cmd`
                // on the user's PATH whose last line happens to hold two quoted
                // paths must keep being launched the way `cmd.exe` reads it,
                // arguments and all.
                let fingerprint = fingerprint_of(spec.id, &executable);
                if spec.id == "codex-acp" && managed_acp_tools::is_managed(spec.id) {
                    node_options = Some(super::harness_env::bridge_node_options(
                        env,
                        include_str!("codex_usage.mjs"),
                    ));
                }
                if spec.id == "kimi-acp" {
                    node_options = super::kimi_steering::bridge_node_options(&executable, env);
                    if node_options.is_some() {
                        log::info!("[agent-host] the Kimi Code bridge loads the steering preload");
                    }
                }
                let mut args = Vec::new();
                let program = match managed_launcher(spec.id, &executable) {
                    Some((node, entrypoint)) => {
                        args.push(entrypoint.to_string_lossy().into_owned());
                        node
                    }
                    None => executable,
                };
                args.extend(spec.args.iter().map(|arg| (*arg).to_string()));
                (program, args, fingerprint)
            }
        };
        let mut command = Command::new(&program);
        apply_env(command.as_std_mut(), spec, env, owned.is_some());
        if let Some(options) = &node_options {
            command.env("NODE_OPTIONS", options);
        }
        command.args(&args);
        crate::services::process::apply_no_window_async(&mut command);
        command
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true);
        // An owned launch's arguments include the preload, a long data URL.
        log::info!(
            "[agent-host] spawning {} bridge: {} {}",
            spec.id,
            program.display(),
            args.iter()
                .map(|arg| if arg.starts_with("data:") {
                    "<preload>"
                } else {
                    arg.as_str()
                })
                .collect::<Vec<_>>()
                .join(" ")
        );
        let mut child = command.spawn().map_err(|error| {
            format!(
                "failed to start the {} bridge ({}): {error}",
                spec.label,
                program.display()
            )
        })?;

        // Before the bridge has had time to start the agent CLI, so that lands
        // in the tree as well.
        let tree = ProcessTree::contain(&child);
        if tree.is_none() && cfg!(windows) {
            log::warn!(
                "[agent-host] the {} bridge runs outside a job; what it starts can outlive it",
                spec.id
            );
        }

        let stdin = child.stdin.take().ok_or("bridge stdin unavailable")?;
        let stdout = child.stdout.take().ok_or("bridge stdout unavailable")?;
        let stderr = child.stderr.take();

        let bounded = owned.is_some();
        let starting = Arc::new(AtomicBool::new(true));
        let startup_failure = Arc::new(Mutex::new(None));
        let (transport_cancelled, mut writer_cancelled) = watch::channel(false);
        let pending: Arc<Pending> = Arc::new(Mutex::new(HashMap::new()));
        let abandoned: Arc<Abandoned> = Arc::new(Mutex::new(HashMap::new()));
        let alive = Arc::new(AtomicBool::new(true));
        let stop_requested = Arc::new(AtomicBool::new(false));
        let generation = NEXT_GENERATION.fetch_add(1, Ordering::SeqCst);
        let zai = (spec.id == "zai-acp")
            .then(|| Arc::new(Mutex::new(super::zai::ConfigAdapter::default())));

        let (writer_tx, mut writer_rx) = mpsc::unbounded_channel::<String>();
        let (owned_writer_tx, mut owned_writer_rx) =
            mpsc::channel::<QueuedFrame>(OWNED_WRITE_SLOTS);
        let writer = if bounded {
            BridgeWriter::Owned(owned_writer_tx)
        } else {
            BridgeWriter::Chat(writer_tx)
        };
        // The bounded writer retains its byte lease through the OS write, and
        // cancellation interrupts a full pipe instead of waiting on shutdown.
        let writer_pending = Arc::clone(&pending);
        let writer_alive = Arc::clone(&alive);
        let writer_failed = transport_cancelled.clone();
        tokio::spawn(async move {
            let mut stdin = stdin;
            loop {
                let queued = tokio::select! {
                    _ = writer_cancelled.changed() => break,
                    frame = owned_writer_rx.recv(), if bounded => match frame {
                        Some(frame) => (frame.line, Some(frame._lease)), None => break,
                    },
                    line = writer_rx.recv(), if !bounded => match line {
                        Some(line) => (line, None), None => break,
                    },
                };
                let write = async {
                    stdin.write_all(queued.0.as_bytes()).await?;
                    stdin.write_all(b"\n").await?;
                    stdin.flush().await
                };
                let result = tokio::select! {
                    _ = writer_cancelled.changed() => break,
                    result = write => result,
                };
                if result.is_err() {
                    if bounded {
                        transport_failed(
                            &writer_pending,
                            &writer_alive,
                            &writer_failed,
                            "benchmark stdin write failed",
                        );
                    }
                    break;
                }
            }
        });

        // stderr: keep the bridge's own logging visible in Flock's log.
        if let Some(stderr) = stderr {
            let harness = route_key.to_string();
            let pending = Arc::clone(&pending);
            let alive = Arc::clone(&alive);
            let failed = transport_cancelled.clone();
            let starting = Arc::clone(&starting);
            let startup_failure = Arc::clone(&startup_failure);
            let mut cancelled = failed.subscribe();
            tokio::spawn(async move {
                let mut reader = BufReader::new(stderr);
                let mut buf = Vec::new();
                let mut total = 0usize;
                let mut window = Instant::now();
                let mut window_bytes = 0usize;
                loop {
                    let line = tokio::select! {
                        _ = cancelled.changed() => break,
                        line = next_frame_lossy(&mut reader, &mut buf, if bounded { OWNED_STDERR_LINE_BYTES } else { CHAT_FRAME_BYTES }) => line,
                    };
                    match line {
                        Ok(Some(line)) if bounded => {
                            // Only a pre-initialize supervisor refusal can be
                            // deferred. Never interpret candidate-era stderr as
                            // permission to replay a paid model submission.
                            if starting.load(Ordering::SeqCst) {
                                if let Some((kind, message)) = startup_supervision_issue(&line) {
                                    if let Ok(mut failure) = startup_failure.lock() {
                                        *failure = Some(protocol::error_with_data(
                                            -32000,
                                            message,
                                            json!({"kind":kind}),
                                        ));
                                    }
                                    fail_bounded_pending(&pending, &alive, &failed, kind, message);
                                    break;
                                }
                            }
                            total = total.saturating_add(buf.len());
                            if window.elapsed() >= Duration::from_secs(1) {
                                window = Instant::now();
                                window_bytes = 0;
                            }
                            window_bytes = window_bytes.saturating_add(buf.len());
                            if total > OWNED_STDERR_TOTAL_BYTES || window_bytes > 128 * 1024 {
                                transport_failed(
                                    &pending,
                                    &alive,
                                    &failed,
                                    "benchmark stderr budget exceeded",
                                );
                                break;
                            }
                            // Provider stderr can contain private task material.
                            // Keep bounded diagnostics without copying it to app logs.
                            log::debug!("[{harness}] benchmark stderr: {} bytes", line.len());
                        }
                        // A provider CLI prints what it likes on stderr, and the
                        // log is readable by the agents of every provider: what
                        // looks like a credential is masked before it is kept.
                        Ok(Some(line)) => log::info!(
                            "[{harness}] {}",
                            crate::services::log_redaction::redact_log_line(&line)
                        ),
                        Ok(None) => break,
                        Err(_) => {
                            transport_failed(
                                &pending,
                                &alive,
                                &failed,
                                "bridge stderr frame exceeds limit or pipe failed",
                            );
                            break;
                        }
                    }
                }
            });
        }

        // Reader: demultiplex responses, requests, and notifications.
        {
            let harness = route_key.to_string();
            let pending = Arc::clone(&pending);
            let abandoned = Arc::clone(&abandoned);
            let alive = Arc::clone(&alive);
            let stop_requested = Arc::clone(&stop_requested);
            let zai = zai.clone();
            let failed = transport_cancelled.clone();
            let mut cancelled = failed.subscribe();
            tokio::spawn(async move {
                let mut reader = BufReader::new(stdout);
                let mut buf = Vec::new();
                let mut budget = StdoutBudget::new(Instant::now());
                loop {
                    let line = tokio::select! {
                        _ = cancelled.changed() => break,
                        line = next_frame_lossy(&mut reader, &mut buf, if bounded { OWNED_FRAME_BYTES } else { CHAT_FRAME_BYTES }) => line,
                    };
                    let line = match line {
                        Ok(Some(line)) => line,
                        Ok(None) => break,
                        Err(_) => {
                            transport_failed(
                                &pending,
                                &alive,
                                &failed,
                                "bridge stdout frame exceeds limit or pipe failed",
                            );
                            break;
                        }
                    };
                    if bounded && !budget.admit(buf.len(), Instant::now()) {
                        transport_failed(
                            &pending,
                            &alive,
                            &failed,
                            "benchmark stdout rate budget exceeded",
                        );
                        break;
                    }
                    if line.trim().is_empty() {
                        continue;
                    }
                    match protocol::parse(&line) {
                        Some(Message::Response { id, mut result }) => {
                            let sender = id
                                .as_u64()
                                .and_then(|key| pending.lock().ok()?.remove(&key));
                            match sender {
                                Some(request) => {
                                    if let (Some(adapter), Some((method, session)), Ok(answer)) =
                                        (&zai, &request.config_context, &mut result)
                                    {
                                        if let Ok(mut adapter) = adapter.lock() {
                                            adapter.response(method, session.as_deref(), answer);
                                        }
                                    }
                                    let _ = request.reply.send(result);
                                }
                                // The late answer of a turn the host ended
                                // when the agent would not: expected, and
                                // the agent is free for the next prompt now.
                                None if answered_abandoned(&abandoned, &id) => log::info!(
                                    "[{harness}] the agent answered a turn the host had already ended"
                                ),
                                // Every id the host issues is a number, so a
                                // response under any other id answers a request
                                // the bridge made of itself and let out on its
                                // stdout (grok's `"skills-reload"`, every time
                                // its skill watcher fires). Nothing of ours is
                                // waiting on it.
                                None if bounded => log::debug!(
                                    "[{harness}] response for an unknown benchmark request id"
                                ),
                                None if !id.is_u64() => {
                                    log::debug!(
                                        "[{harness}] response for a foreign request id {id}"
                                    )
                                }
                                None => {
                                    log::warn!("[{harness}] response for unknown request id {id}")
                                }
                            }
                        }
                        Some(Message::Request { id, method, params }) => {
                            let event = BridgeEvent::Request {
                                harness: harness.clone(),
                                generation,
                                id,
                                method,
                                params,
                            };
                            if let Err(reason) =
                                admit_event(event, line.len(), bounded, &events, &mut cancelled)
                                    .await
                            {
                                if reason != "benchmark bridge stopped" {
                                    transport_failed(&pending, &alive, &failed, reason);
                                }
                                break;
                            }
                        }
                        Some(Message::Notification { method, mut params }) => {
                            if let Some(adapter) = &zai {
                                if let Ok(mut adapter) = adapter.lock() {
                                    adapter.notification(&method, &mut params);
                                }
                            }
                            let event = BridgeEvent::Notification {
                                harness: harness.clone(),
                                generation,
                                run_id: update_run(&pending, &abandoned, &params, Instant::now()),
                                method,
                                params,
                            };
                            if let Err(reason) =
                                admit_event(event, line.len(), bounded, &events, &mut cancelled)
                                    .await
                            {
                                if reason != "benchmark bridge stopped" {
                                    transport_failed(&pending, &alive, &failed, reason);
                                }
                                break;
                            }
                        }
                        None if bounded => {
                            transport_failed(
                                &pending,
                                &alive,
                                &failed,
                                "invalid benchmark protocol frame",
                            );
                            break;
                        }
                        // Masked like a stderr line, and before it is cut: half
                        // a credential is no shape the redactor knows.
                        None => log::warn!(
                            "[{harness}] unparseable line on stdout: {}",
                            truncate(&crate::services::log_redaction::redact_log_line(&line), 200)
                        ),
                    }
                }
                // `kill` marks the bridge dead before it ends the process, and
                // `stop_sandbox` marks the stop it waits for, so one still
                // marked alive and not stopping here ended on its own.
                let stopped = ended_by_host(&alive, &stop_requested);
                fail_pending_on_exit(&pending, &alive);
                let _ = events.send(BridgeEvent::Exited {
                    harness,
                    generation,
                    stopped,
                });
            });
        }

        let bridge = Arc::new(Bridge {
            harness: spec.id.to_string(),
            generation,
            executable: executable_fingerprint,
            agent_capabilities: RwLock::new(Value::Null),
            zai,
            writer,
            message_limit: message_limit(spec),
            transport_cancelled,
            startup_failure,
            pending,
            abandoned,
            next_id: AtomicU64::new(1),
            alive,
            stop_requested,
            last_used: Mutex::new(Instant::now()),
            child: Mutex::new(Some(child)),
            tree,
            sandbox_id: owned.and_then(|launch| launch.sandbox.as_ref().map(|(id, _)| id.clone())),
            sandbox_stopped: AtomicBool::new(false),
        });
        // A weak reference does not keep an idle bridge alive. Failure that
        // arrived before construction is retained by the watch channel.
        let weak = Arc::downgrade(&bridge);
        let mut failed = bridge.transport_cancelled.subscribe();
        tokio::spawn(async move {
            if !*failed.borrow() {
                let _ = failed.changed().await;
            }
            if *failed.borrow() {
                if let Some(bridge) = weak.upgrade() {
                    bridge.kill();
                }
            }
        });

        let init = bridge
            .request(
                "initialize",
                json!({
                    "protocolVersion": 1,
                    "clientCapabilities": {
                        "fs": { "readTextFile": false, "writeTextFile": false },
                        "terminal": false,
                        "session": { "notices": {}, "compaction": {} },
                        "_meta": {
                            "terminal_output_delta": true,
                            "jetbrains": { "air": { "version": 1, "capabilities": ["sessionFailure", "asyncTasks"] } }
                        }
                    },
                    "clientInfo": {
                        "name": "distill",
                        "version": env!("CARGO_PKG_VERSION")
                    }
                }),
            )
            .await
            .map_err(|error| {
                // Whatever the process is doing, it is not speaking ACP to
                // us: do not leave it running behind the error.
                bridge.kill();
                if bounded && error.pointer("/data/kind").and_then(Value::as_str)==Some("resource_busy") {
                    return error_text(&error);
                }
                format!(
                    "{} {INITIALIZE_FAILED}{}",
                    spec.label,
                    error_text(&error)
                )
            })?;
        starting.store(false, Ordering::SeqCst);
        if let Ok(mut capabilities) = bridge.agent_capabilities.write() {
            *capabilities = init
                .get("agentCapabilities")
                .cloned()
                .unwrap_or(Value::Null);
            if !capabilities.is_object() {
                *capabilities = json!({});
            }
            capabilities["_steering"] = init
                .pointer("/_meta/steering")
                .cloned()
                .unwrap_or(Value::Null);
        }
        Ok(bridge)
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }

    pub fn supports_steering(&self) -> bool {
        self.agent_capabilities
            .read()
            .ok()
            .is_some_and(|caps| caps.pointer("/_steering/supported") == Some(&Value::Bool(true)))
    }

    /// Which bridge process this is; see the field's comment.
    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// The file this process runs; see the field's comment.
    pub fn executable(&self) -> Value {
        self.executable.clone()
    }

    /// Record that the host is using this bridge now, which restarts its idle
    /// clock (see the `last_used` field).
    pub fn touch(&self) {
        if let Ok(mut last_used) = self.last_used.lock() {
            *last_used = Instant::now();
        }
    }

    /// When the host last used this bridge; see [`Bridge::touch`].
    pub fn last_used(&self) -> Instant {
        self.last_used
            .lock()
            .map_or_else(|_| Instant::now(), |last_used| *last_used)
    }

    /// How many of the host's requests are still waiting for an answer.
    pub fn in_flight(&self) -> usize {
        self.pending.lock().map_or(0, |pending| pending.len())
    }

    pub fn supports_load_session(&self) -> bool {
        self.agent_capabilities
            .read()
            .ok()
            .and_then(|capabilities| capabilities.get("loadSession")?.as_bool())
            .unwrap_or(false)
    }

    /// Whether the agent advertised `sessionCapabilities.<name>` (`close`,
    /// `delete`, ...) in its `initialize` answer.
    pub fn supports_session_capability(&self, name: &str) -> bool {
        self.agent_capabilities
            .read()
            .ok()
            .is_some_and(|capabilities| {
                capabilities
                    .pointer(&format!("/sessionCapabilities/{name}"))
                    .is_some()
            })
    }

    /// Whether the bridge advertises `session/close`, which cancels whatever
    /// the session is doing and frees the agent-side resources behind it. The
    /// capability is an object, so its mere presence is the answer.
    pub fn supports_close_session(&self) -> bool {
        self.agent_capabilities
            .read()
            .ok()
            .is_some_and(|capabilities| {
                capabilities
                    .pointer("/sessionCapabilities/close")
                    .is_some_and(|close| !close.is_null())
            })
    }

    /// Let go of a bridge session we will never talk to again. Best effort:
    /// bridges without the capability keep it until the process exits, which
    /// is the behaviour we had for every session. Bounded by
    /// [`CLOSE_SESSION_TIMEOUT`], because the host has already stopped using
    /// the session and nothing it could answer changes what happens next.
    pub async fn close_session(&self, bridge_session_id: &str) {
        if !self.supports_close_session() {
            return;
        }
        if let Err(error) = self
            .request("session/close", json!({ "sessionId": bridge_session_id }))
            .await
        {
            log::debug!(
                "[agent-host] {} could not close session {bridge_session_id}: {}",
                self.harness,
                error_text(&error)
            );
        }
    }

    /// Send `method` and wait for its answer, for as long as a request of
    /// that method is allowed to take (see [`request_deadline`]).
    pub async fn request(&self, method: &str, params: Value) -> Result<Value, Value> {
        let deadline = if self.is_sandbox() && method == "initialize" {
            Some(INITIALIZE_TIMEOUT + Duration::from_secs(300))
        } else {
            request_deadline(method)
        };
        self.request_within(method, params, deadline).await
    }

    /// [`request`](Self::request) with an explicit deadline; `None` waits
    /// until the bridge answers or exits. A request that runs out of time
    /// fails and is forgotten: a late answer is logged as unknown.
    pub async fn request_within(
        &self,
        method: &str,
        params: Value,
        deadline: Option<Duration>,
    ) -> Result<Value, Value> {
        let Some(adapter) = &self.zai else {
            return self.request_owned(method, params, deadline, None).await;
        };
        let session = protocol::session_id(&params);
        let fast_write = method == "session/set_config_option" && params["configId"] == "fast";
        let (params, effort) = {
            let adapter = adapter
                .lock()
                .map_err(|_| protocol::internal("Z.ai configuration unavailable"))?;
            let effort = fast_write
                .then(|| session.as_deref().and_then(|id| adapter.effort_to_keep(id)))
                .flatten();
            (adapter.request(method, params)?, effort)
        };
        let mut answer = self.request_owned(method, params, deadline, None).await?;
        if let (Some(session), Some((config_id, effort))) = (session, effort) {
            let needs_restore = answer["configOptions"].as_array().is_some_and(|options| {
                options.iter().any(|option| {
                    option["id"] == config_id
                        && option["currentValue"] != effort
                        && option["options"].as_array().is_some_and(|choices| {
                            choices.iter().any(|choice| choice["value"] == effort)
                        })
                })
            });
            if needs_restore {
                answer = self
                    .request_owned(
                        "session/set_config_option",
                        json!({
                            "sessionId": session, "configId": config_id, "value": effort
                        }),
                        deadline,
                        None,
                    )
                    .await?;
            }
        }
        Ok(answer)
    }

    /// Capture turn ownership at stdout receipt, before notifications can
    /// wait behind another session's disk writes in the host event queue.
    pub async fn prompt(&self, params: Value, run_id: String) -> Result<Value, Value> {
        self.prompt_with_admission(params, run_id, None, None).await
    }

    pub(super) async fn prompt_with_admission(
        &self,
        params: Value,
        run_id: String,
        admission: Option<tokio::sync::OwnedMutexGuard<()>>,
        owned_deadline: Option<tokio::time::Instant>,
    ) -> Result<Value, Value> {
        let session_id = protocol::session_id(&params)
            .ok_or_else(|| protocol::invalid_params("sessionId required"))?;
        self.request_owned_with_admission(
            "session/prompt",
            params,
            None,
            Some((session_id, run_id)),
            admission,
            owned_deadline,
        )
        .await
    }

    async fn request_owned(
        &self,
        method: &str,
        params: Value,
        deadline: Option<Duration>,
        turn: Option<(String, String)>,
    ) -> Result<Value, Value> {
        self.request_owned_with_admission(method, params, deadline, turn, None, None)
            .await
    }

    async fn request_owned_with_admission(
        &self,
        method: &str,
        params: Value,
        deadline: Option<Duration>,
        turn: Option<(String, String)>,
        admission: Option<tokio::sync::OwnedMutexGuard<()>>,
        owned_deadline: Option<tokio::time::Instant>,
    ) -> Result<Value, Value> {
        let run_id = turn.as_ref().map(|(_, run_id)| run_id.clone());
        let (id, rx) = {
            // A turn's prompt is checked and written under the turn ledger's
            // lock, which a Stop takes as well (`cancel_turn`): a Stop that
            // came first keeps the prompt from being written at all, and one
            // that comes later finds it written and is queued behind it. No
            // await happens while the lock is held.
            let mut ledger = run_id.as_ref().map(|_| turn_ledger());
            if let (Some(ledger), Some(run_id)) = (&ledger, &run_id) {
                if ledger.get(run_id) == Some(&TurnPhase::Stopped) {
                    return Ok(withheld_answer());
                }
            }
            if !self.is_alive() {
                if let Ok(failure) = self.startup_failure.lock() {
                    if let Some(failure) = failure.as_ref() {
                        return Err(failure.clone());
                    }
                }
                return Err(protocol::internal(format!(
                    "{} bridge is not running",
                    self.harness
                )));
            }
            if let Some(refusal) = self.oversized(&params) {
                return Err(refusal);
            }
            self.touch();
            let id = self.next_id.fetch_add(1, Ordering::SeqCst);
            let (tx, rx) = oneshot::channel();
            let config_context = self
                .zai
                .as_ref()
                .map(|_| (method.to_string(), protocol::session_id(&params)));
            if !self.register_owned(id, tx, turn, config_context) {
                if let Ok(failure) = self.startup_failure.lock() {
                    if let Some(failure) = failure.as_ref() {
                        return Err(failure.clone());
                    }
                }
                return Err(protocol::internal(format!(
                    "{} bridge is not running",
                    self.harness
                )));
            }
            if owned_deadline.is_some_and(|deadline| tokio::time::Instant::now() >= deadline) {
                self.forget(id);
                return Err(protocol::error_with_data(
                    -32000,
                    "Native root budget expired before provider submission",
                    json!({"kind":"budget_timeout"}),
                ));
            }
            let mut envelope = json!({"jsonrpc":"2.0","id":id,"method":method});
            envelope["params"] = params;
            if let Err(reason) = self.enqueue(envelope) {
                self.forget(id);
                if self.is_sandbox() {
                    transport_failed(
                        &self.pending,
                        &self.alive,
                        &self.transport_cancelled,
                        reason,
                    );
                    self.kill();
                }
                let message = format!("{} {reason}", self.harness);
                return Err(if self.is_sandbox() {
                    protocol::error_with_data(
                        -32000,
                        message,
                        json!({"kind":"transport_budget_exceeded"}),
                    )
                } else {
                    protocol::internal(message)
                });
            }
            if let (Some(ledger), Some(run_id)) = (ledger.as_mut(), &run_id) {
                if let Some(phase) = ledger.get_mut(run_id) {
                    *phase = TurnPhase::Written;
                }
            }
            (id, rx)
        };
        // Revocation linearizes against this synchronous native RPC submission,
        // after the receipt claim and every awaited host preparation step.
        // Already submitted work retains its durable identity; no lock is held
        // while waiting for a provider answer.
        drop(admission);
        let answer = match deadline {
            Some(deadline) => match tokio::time::timeout(deadline, rx).await {
                Ok(answer) => answer,
                Err(_) => {
                    self.forget(id);
                    return Err(protocol::internal(format!(
                        "{} bridge did not answer {method} within {} seconds",
                        self.harness,
                        deadline.as_secs()
                    )));
                }
            },
            None => rx.await,
        };
        // The idle clock starts when the bridge finished its work, not when it
        // was given it: a turn that ran for an hour was not an hour of idling.
        self.touch();
        answer.unwrap_or_else(|_| {
            Err(protocol::internal(format!(
                "{} bridge dropped the request",
                self.harness
            )))
        })
    }

    /// Claim a slot for request `id`'s answer, or report that the bridge is
    /// already gone. The liveness check happens under the `pending` lock, the
    /// same one [`fail_pending_on_exit`] drains under, so a request can never
    /// end up registered behind the drain with nothing left to answer it.
    #[cfg(test)]
    fn register_pending(&self, id: u64, tx: oneshot::Sender<Result<Value, Value>>) -> bool {
        self.register_owned(id, tx, None, None)
    }

    fn register_owned(
        &self,
        id: u64,
        tx: oneshot::Sender<Result<Value, Value>>,
        turn: Option<(String, String)>,
        config_context: Option<(String, Option<String>)>,
    ) -> bool {
        let Ok(mut pending) = self.pending.lock() else {
            return false;
        };
        if !self.alive.load(Ordering::SeqCst) {
            return false;
        }
        pending.insert(
            id,
            PendingRequest {
                reply: tx,
                turn,
                config_context,
            },
        );
        true
    }

    fn forget(&self, id: u64) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.remove(&id);
        }
    }

    /// End the turn `run_id` here, as cancelled, without the bridge's answer.
    ///
    /// For a turn the bridge was told to cancel and never ended: an agent
    /// stuck retrying a provider whose quota is spent, or one that has
    /// stopped reading, keeps `session/prompt` open forever, since a prompt
    /// has no deadline. The host's prompt then returns the way a cancelled
    /// turn does, and a late answer is logged as unknown. Reports whether the
    /// turn was still waiting.
    pub fn abandon_turn(&self, run_id: &str) -> bool {
        let request = self.pending.lock().ok().and_then(|mut pending| {
            let key = pending.iter().find_map(|(key, request)| {
                let (_, run) = request.turn.as_ref()?;
                (run == run_id).then_some(*key)
            })?;
            let request = pending.remove(&key)?;
            // The agent never ended the turn, so it is still at work on it:
            // until it answers, or for `ABANDONED_ANSWER_WAIT` at most, what
            // it says about the session is this turn's (see `update_run`),
            // and its answer is expected.
            if let (Some((session, run)), Ok(mut abandoned)) =
                (request.turn.clone(), self.abandoned.lock())
            {
                abandoned.insert(key, (session, run, Instant::now()));
            }
            Some(request)
        });
        let Some(request) = request else {
            return false;
        };
        let _ = request.reply.send(Ok(json!({ "stopReason": "cancelled" })));
        true
    }

    /// Stops turn `run_id` of the chat whose bridge session `params` names,
    /// as the operator's Stop does; `None` for a chat whose own prompt runs
    /// no turn. Decided under the lock a turn's prompt is written under (see
    /// [`TURNS`]), so the agent never receives the cancel ahead of the prompt
    /// it cancels: a prompt not written yet never will be, and nothing is
    /// sent; a prompt written already is followed by `session/cancel`.
    pub fn cancel_turn(&self, run_id: Option<&str>, params: Value) -> CancelOutcome {
        let mut ledger = turn_ledger();
        let outcome = match run_id {
            None => CancelOutcome::Sent,
            Some(run_id) => match ledger.get_mut(run_id) {
                None => CancelOutcome::Unowned,
                Some(TurnPhase::Written) => CancelOutcome::Sent,
                Some(phase) => {
                    *phase = TurnPhase::Stopped;
                    return CancelOutcome::Withheld;
                }
            },
        };
        self.notify("session/cancel", params);
        outcome
    }

    pub fn notify(&self, method: &str, params: Value) {
        if let Err(reason) = self.enqueue(json!({"jsonrpc":"2.0","method":method,"params":params}))
        {
            if self.is_sandbox() {
                transport_failed(
                    &self.pending,
                    &self.alive,
                    &self.transport_cancelled,
                    reason,
                );
                self.kill();
            }
        }
    }

    /// Answer a request the bridge made of its client (permission prompts and
    /// the like), using the bridge's own request id.
    pub fn respond(&self, id: Value, result: Result<Value, Value>) {
        let envelope = match result {
            Ok(result) => json!({"jsonrpc":"2.0","id":id,"result":result}),
            Err(error) => json!({"jsonrpc":"2.0","id":id,"error":error}),
        };
        if let Err(reason) = self.enqueue(envelope) {
            if self.is_sandbox() {
                transport_failed(
                    &self.pending,
                    &self.alive,
                    &self.transport_cancelled,
                    reason,
                );
                self.kill();
            }
        }
    }

    /// The refusal of a request this bridge could not read. Writing it would
    /// close the bridge's connection and end every session on it; refusing
    /// leaves the prompt unsent, to be sent again with less attached.
    fn oversized(&self, params: &Value) -> Option<Value> {
        let (limit, name) = self.message_limit?;
        let bytes = json_len(params) + ENVELOPE_BYTES;
        if bytes <= limit {
            return None;
        }
        let megabytes = |bytes: usize| bytes as f64 / (1024.0 * 1024.0);
        Some(protocol::error_with_data(
            -32602,
            format!(
                "This message is {:.1} MB, and {name} reads at most {:.0} MB in one message. \
                 Remove some attachments, or attach their folder so the agent opens the files itself.",
                megabytes(bytes),
                megabytes(limit),
            ),
            json!({"kind":"message_too_large","messageBytes":bytes,"limitBytes":limit}),
        ))
    }

    fn enqueue(&self, envelope: Value) -> Result<(), &'static str> {
        let line = if matches!(&self.writer, BridgeWriter::Owned(_)) {
            bounded_json(&envelope, OWNED_FRAME_BYTES)?
        } else {
            envelope.to_string()
        };
        self.writer.send(line)
    }

    pub fn is_sandbox(&self) -> bool {
        self.sandbox_id.is_some()
    }

    pub async fn stop_sandbox(&self) -> Result<(), String> {
        if let Some(id) = &self.sandbox_id {
            // `bench-kill` ends the processes from outside, so the bridge's
            // output closes while this still waits for it: the stop is marked
            // as asked for first, or that end reads as the bridge dying on its
            // own (2026-11-25 hunt, D-5: 294 WARN lines for normal ends).
            self.stop_requested.store(true, Ordering::SeqCst);
            if let Err(error) = crate::services::benchmark_sandbox::kill("session", id).await {
                // The stop failed, so an end that comes later was not this one.
                self.stop_requested.store(false, Ordering::SeqCst);
                return Err(error.to_string());
            }
            self.sandbox_stopped.store(true, Ordering::SeqCst);
            self.kill();
        }
        Ok(())
    }

    pub fn kill(&self) {
        self.transport_cancelled.send_replace(true);
        if !self.sandbox_stopped.swap(true, Ordering::SeqCst) {
            if let Some(id) = &self.sandbox_id {
                crate::services::benchmark_sandbox::kill_detached(id);
            }
        }
        self.alive.store(false, Ordering::SeqCst);
        if let Ok(mut child) = self.child.lock() {
            if let Some(child) = child.as_mut() {
                let _ = child.start_kill();
            }
        }
        if let Some(tree) = &self.tree {
            tree.kill();
        }
    }
}

impl Drop for Bridge {
    fn drop(&mut self) {
        self.kill();
    }
}

pub fn error_text(error: &Value) -> String {
    let message = error
        .get("message")
        .and_then(Value::as_str)
        .unwrap_or("unknown error");
    match error.get("data") {
        Some(Value::String(data)) if !data.is_empty() => format!("{message}: {data}"),
        Some(data) if data.is_object() => format!("{message}: {data}"),
        _ => message.to_string(),
    }
}

/// The next line of a bridge pipe, or `None` at end of stream. Bytes that
/// are not UTF-8 (a Windows tool writing in the OEM code page) are replaced
/// rather than ending the stream: `lines()` stops at the first such line,
/// which on stdout cut the bridge off as if it had exited and on stderr
/// stopped draining the pipe until the bridge blocked writing to it.
#[cfg(test)]
async fn next_line_lossy<R: AsyncBufRead + Unpin>(
    reader: &mut R,
    buf: &mut Vec<u8>,
) -> Option<String> {
    next_frame_lossy(reader, buf, CHAT_FRAME_BYTES)
        .await
        .ok()
        .flatten()
}

/// Inspect each borrowed pipe chunk before extending the retained allocation.
/// A peer that never sends a newline cannot allocate an unbounded line.
async fn next_frame_lossy<R: AsyncBufRead + Unpin>(
    reader: &mut R,
    buf: &mut Vec<u8>,
    cap: usize,
) -> std::io::Result<Option<String>> {
    // Release exceptional image or tool frames before an idle pipe waits for more data.
    if buf.capacity() > MAX_RETAINED_FRAME_BYTES {
        *buf = Vec::new();
    } else {
        buf.clear();
    }
    loop {
        let chunk = reader.fill_buf().await?;
        if chunk.is_empty() {
            return Ok((!buf.is_empty()).then(|| {
                String::from_utf8_lossy(buf)
                    .trim_end_matches(['\r', '\n'])
                    .to_string()
            }));
        }
        let end = chunk
            .iter()
            .position(|byte| *byte == b'\n')
            .map(|index| index + 1);
        let count = end.unwrap_or(chunk.len());
        if count > cap.saturating_sub(buf.len()) {
            return Err(std::io::Error::other("protocol frame limit exceeded"));
        }
        buf.extend_from_slice(&chunk[..count]);
        reader.consume(count);
        if end.is_some() {
            return Ok(Some(
                String::from_utf8_lossy(buf)
                    .trim_end_matches(['\r', '\n'])
                    .to_string(),
            ));
        }
    }
}

fn truncate(text: &str, max: usize) -> &str {
    match text.char_indices().nth(max) {
        Some((index, _)) => &text[..index],
        None => text,
    }
}

/// Executable presence check used by the provider inventory.
pub fn is_installed(spec: &HarnessSpec, env: &SpawnEnv) -> bool {
    resolve_executable(
        spec.command,
        &env.prepend_dirs,
        env_key::get(&env.shell_env, "PATH"),
    )
    .is_some()
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    #[test]
    fn long_repository_protocol_streams_outlive_the_old_total_limit() {
        let start = Instant::now();
        let mut budget = StdoutBudget::new(start);
        // Five minutes of tool progress, exceeding twice the former lifetime allowance.
        for second in (0..300).step_by(15) {
            assert!(budget.admit(OWNED_FRAME_BYTES, start + Duration::from_secs(second)));
        }
    }

    #[test]
    fn stdout_flood_is_bounded_and_the_next_window_recovers() {
        let start = Instant::now();
        let mut budget = StdoutBudget::new(start);
        assert!(budget.admit(OWNED_STDOUT_WINDOW_BYTES, start));
        assert!(!budget.admit(1, start + OWNED_STDOUT_WINDOW - Duration::from_millis(1)));
        assert!(budget.admit(OWNED_FRAME_BYTES, start + OWNED_STDOUT_WINDOW));
        assert!(!budget.admit(usize::MAX, start + OWNED_STDOUT_WINDOW));
    }

    #[tokio::test]
    async fn protocol_frames_stop_before_allocating_oversized_or_unterminated_lines() {
        for input in [b"123456789\n".as_slice(), b"123456789".as_slice()] {
            let mut reader = BufReader::with_capacity(3, input);
            let mut buffer = Vec::new();
            assert!(next_frame_lossy(&mut reader, &mut buffer, 8).await.is_err());
            assert!(buffer.len() <= 8);
        }
        let mut reader = BufReader::with_capacity(3, b"okay\nnext".as_slice());
        let mut buffer = Vec::new();
        assert_eq!(
            next_frame_lossy(&mut reader, &mut buffer, 8)
                .await
                .unwrap()
                .as_deref(),
            Some("okay")
        );
        assert_eq!(
            next_frame_lossy(&mut reader, &mut buffer, 8)
                .await
                .unwrap()
                .as_deref(),
            Some("next")
        );
        assert!(next_frame_lossy(&mut reader, &mut buffer, 8)
            .await
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn large_image_frames_release_their_buffer_before_the_next_read() {
        let message = format!("{{\"image\":\"{}\"}}\n", "a".repeat(3 * 1024 * 1024));
        let mut reader = BufReader::new(message.as_bytes());
        let mut buffer = Vec::new();
        assert_eq!(
            next_frame_lossy(&mut reader, &mut buffer, OWNED_FRAME_BYTES)
                .await
                .unwrap()
                .as_deref(),
            Some(message.trim_end())
        );
        assert_eq!(buffer.len(), message.len());

        // Budgets count wire bytes, including CRLF, before lossy decoding.
        let mut next = b"\xff\xfe\r\n".as_slice();
        assert_eq!(
            next_frame_lossy(&mut next, &mut buffer, 4)
                .await
                .unwrap()
                .as_deref(),
            Some("\u{fffd}\u{fffd}")
        );
        assert_eq!(buffer.len(), 4);
        assert!(buffer.capacity() <= MAX_RETAINED_FRAME_BYTES);
    }

    #[test]
    fn protocol_serialization_caps_escaped_payloads_before_allocation() {
        assert!(bounded_json(&json!({"text":"\n".repeat(16)}), 16).is_err());
        assert_eq!(
            bounded_json(&json!({"text":"okay"}), 32).unwrap(),
            "{\"text\":\"okay\"}"
        );
    }

    #[tokio::test]
    async fn pre_initialize_resource_refusals_survive_exit_before_request_registration() {
        let (bridge, _written) = silent_bridge();
        let (kind, message) =
            startup_supervision_issue("resource_busy: private startup diagnostics").unwrap();
        assert!(!message.contains("private startup diagnostics"));
        assert!(startup_supervision_issue("ordinary log: resource_busy:").is_none());
        *bridge.startup_failure.lock().unwrap() = Some(protocol::error_with_data(
            -32000,
            message,
            json!({"kind":kind}),
        ));
        bridge.alive.store(false, Ordering::SeqCst);
        let error = bridge.request("initialize", json!({})).await.unwrap_err();
        assert_eq!(error["data"]["kind"], "resource_busy");
        assert!(error["message"]
            .as_str()
            .unwrap()
            .starts_with("resource_busy:"));
    }

    #[tokio::test]
    async fn bounded_outgoing_queue_rejects_overflow_and_returns_byte_leases() {
        let budget_before = outgoing_budget().available_permits();
        let (tx, rx) = mpsc::channel(1);
        let writer = BridgeWriter::Owned(tx);
        assert!(writer.send("first".into()).is_ok());
        assert!(writer.send("second".into()).is_err());
        assert!(writer.send("a".repeat(OWNED_FRAME_BYTES + 1)).is_err());
        drop(rx);
        assert_eq!(outgoing_budget().available_permits(), budget_before);
    }

    /// A slot pool and byte budget sized like the process-wide pair but owned
    /// by one test, so its permit counts stay exact while other tests run.
    fn private_admission() -> (Arc<Semaphore>, Arc<Semaphore>) {
        (
            Arc::new(Semaphore::new(OWNED_EVENT_SLOTS)),
            Arc::new(Semaphore::new(OWNED_QUEUE_UNITS)),
        )
    }

    #[tokio::test]
    async fn queued_events_hold_global_admission_and_cancel_without_deadlocking() {
        let (events, mut received) = mpsc::unbounded_channel();
        let (cancel, mut cancelled) = watch::channel(false);
        let (slots, budget) = private_admission();
        let held = slots
            .clone()
            .acquire_many_owned(OWNED_EVENT_SLOTS as u32)
            .await
            .unwrap();
        let (ack, _rx) = oneshot::channel();
        cancel.send_replace(true);
        assert!(admit_bounded_event(
            BridgeEvent::Drained { ack },
            1,
            &events,
            &mut cancelled,
            slots.clone(),
            budget.clone(),
        )
        .await
        .is_err());
        assert!(received.try_recv().is_err());
        drop(held);
        cancel.send_replace(false);
        cancelled.borrow_and_update();
        let (ack, _rx) = oneshot::channel();
        admit_bounded_event(
            BridgeEvent::Drained { ack },
            1,
            &events,
            &mut cancelled,
            slots.clone(),
            budget,
        )
        .await
        .unwrap();
        assert_eq!(slots.available_permits(), OWNED_EVENT_SLOTS - 1);
        let (event, lease) = received.recv().await.unwrap().into_admitted();
        assert!(matches!(event, BridgeEvent::Drained { .. }));
        assert_eq!(slots.available_permits(), OWNED_EVENT_SLOTS - 1);
        drop(lease);
        assert_eq!(slots.available_permits(), OWNED_EVENT_SLOTS);
    }

    #[tokio::test]
    async fn stopped_event_router_releases_global_transport_admission() {
        let (slots, budget) = private_admission();
        let (events, received) = mpsc::unbounded_channel();
        let (_cancel, mut cancelled) = watch::channel(false);
        drop(received);
        let (ack, _rx) = oneshot::channel();
        // Only the send fails, so the event held its slot and bytes by then.
        assert_eq!(
            admit_bounded_event(
                BridgeEvent::Drained { ack },
                2048,
                &events,
                &mut cancelled,
                slots.clone(),
                budget.clone(),
            )
            .await,
            Err("bridge event loop closed")
        );
        assert_eq!(budget.available_permits(), OWNED_QUEUE_UNITS);
        assert_eq!(slots.available_permits(), OWNED_EVENT_SLOTS);
    }

    #[tokio::test]
    async fn transport_failure_fails_waiters_with_explicit_budget_evidence() {
        let (bridge, _written) = silent_bridge();
        let (tx, rx) = oneshot::channel();
        assert!(bridge.register_pending(1, tx));
        transport_failed(
            &bridge.pending,
            &bridge.alive,
            &bridge.transport_cancelled,
            "test frame exceeded",
        );
        let error = rx.await.unwrap().unwrap_err();
        assert_eq!(error["data"]["kind"], "transport_budget_exceeded");
        assert_eq!(pending_count(&bridge), 0);
        assert!(!bridge.is_alive());
    }

    /// A request past the longest message the bridge reads is refused before
    /// it is written, and the bridge stays up for the sessions it serves; one
    /// within the limit is written as before.
    #[tokio::test]
    async fn a_message_the_bridge_cannot_read_is_refused_unwritten() {
        let (mut bridge, mut written) = silent_bridge();
        bridge.message_limit = Some((64 * 1024, "Test Agent"));
        let image =
            |chars: usize| json!({"type":"image","mimeType":"image/png","data":"x".repeat(chars)});

        let error = bridge
            .request_within(
                "session/prompt",
                json!({"sessionId":"s","prompt":[image(70 * 1024)]}),
                None,
            )
            .await
            .expect_err("an oversized prompt is refused");
        assert_eq!(error["code"], -32602);
        assert_eq!(error["data"]["kind"], "message_too_large");
        assert_eq!(error["data"]["limitBytes"], 64 * 1024);
        assert!(
            error_text(&error).contains("Test Agent reads at most"),
            "{error}"
        );
        assert!(written.try_recv().is_err());
        assert_eq!(pending_count(&bridge), 0);
        assert!(bridge.is_alive());

        let _ = bridge
            .request_within(
                "session/prompt",
                json!({"sessionId":"s","prompt":[image(60 * 1024)]}),
                Some(Duration::from_millis(10)),
            )
            .await;
        assert!(written.try_recv().unwrap().contains("session/prompt"));
    }

    #[test]
    fn ts_sdk_bridges_carry_the_32_mib_message_limit() {
        let claude = super::super::harness::harness("claude-acp").unwrap();
        let codex = super::super::harness::harness("codex-acp").unwrap();
        let grok = super::super::harness::harness("grok-acp").unwrap();
        assert_eq!(
            message_limit(claude),
            Some((TS_SDK_BRIDGE_MESSAGE_BYTES, claude.label))
        );
        assert_eq!(
            message_limit(codex),
            Some((TS_SDK_BRIDGE_MESSAGE_BYTES, codex.label))
        );
        assert_eq!(message_limit(grok), None);
    }

    /// A bridge with no process behind it: whatever is written to it lands
    /// in the returned receiver, and nothing ever answers.
    pub(crate) fn silent_bridge() -> (Bridge, mpsc::UnboundedReceiver<String>) {
        let (writer, written) = mpsc::unbounded_channel();
        let bridge = Bridge {
            harness: "test-acp".to_string(),
            generation: NEXT_GENERATION.fetch_add(1, Ordering::SeqCst),
            executable: Value::Null,
            agent_capabilities: RwLock::new(Value::Null),
            zai: None,
            writer: BridgeWriter::Chat(writer),
            message_limit: None,
            transport_cancelled: watch::channel(false).0,
            startup_failure: Arc::new(Mutex::new(None)),
            pending: Arc::new(Mutex::new(HashMap::new())),
            abandoned: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
            alive: Arc::new(AtomicBool::new(true)),
            stop_requested: Arc::new(AtomicBool::new(false)),
            last_used: Mutex::new(Instant::now()),
            child: Mutex::new(None),
            tree: None,
            sandbox_id: None,
            sandbox_stopped: AtomicBool::new(false),
        };
        (bridge, written)
    }

    fn pending_count(bridge: &Bridge) -> usize {
        bridge
            .pending
            .lock()
            .map(|pending| pending.len())
            .unwrap_or(0)
    }

    #[test]
    fn queued_notifications_keep_their_turn_when_the_next_prompt_starts() {
        let (bridge, _written) = silent_bridge();
        let params = json!({"sessionId":"s"});
        let (tx, _rx) = oneshot::channel();
        assert!(bridge.register_owned(1, tx, Some(("s".into(), "first".into())), None));
        let queued = received_run(&bridge.pending, &params);
        assert_eq!(queued.as_deref(), Some("first"));
        assert!(received_run(&bridge.pending, &json!({"sessionId":"other"})).is_none());
        bridge.forget(1);
        assert!(received_run(&bridge.pending, &params).is_none());
        let (tx, _rx) = oneshot::channel();
        assert!(bridge.register_owned(2, tx, Some(("s".into(), "second".into())), None));
        assert_eq!(
            received_run(&bridge.pending, &params).as_deref(),
            Some("second")
        );
        assert_eq!(queued.as_deref(), Some("first"));
    }

    #[tokio::test]
    async fn an_abandoned_turn_ends_as_cancelled_and_leaves_other_turns_waiting() {
        let (bridge, _written) = silent_bridge();
        let (stuck_tx, stuck_rx) = oneshot::channel();
        assert!(bridge.register_owned(1, stuck_tx, Some(("s".into(), "stuck".into())), None));
        let (other_tx, mut other_rx) = oneshot::channel();
        assert!(bridge.register_owned(2, other_tx, Some(("t".into(), "other".into())), None));

        assert!(bridge.abandon_turn("stuck"));
        assert_eq!(
            stuck_rx.await.unwrap().unwrap(),
            json!({ "stopReason": "cancelled" })
        );
        assert!(!bridge.abandon_turn("stuck"));
        assert!(other_rx.try_recv().is_err());
        assert_eq!(pending_count(&bridge), 1);
    }

    // 2026-11-25 hunt, D-2: a Stop pressed before the prompt was written
    // reached the agent first, and the agent then ran the whole turn.
    #[tokio::test]
    async fn a_stop_before_the_prompt_is_written_keeps_the_prompt_from_the_agent() {
        let (bridge, mut written) = silent_bridge();
        let _turn = OpenTurn::open("h2-stopped-before-write");
        assert_eq!(
            bridge.cancel_turn(Some("h2-stopped-before-write"), json!({"sessionId": "s"})),
            CancelOutcome::Withheld
        );
        // No cancel for an agent that has nothing of this turn to cancel.
        assert!(written.try_recv().is_err());
        let answer = bridge
            .prompt(
                json!({"sessionId": "s", "prompt": []}),
                "h2-stopped-before-write".into(),
            )
            .await
            .expect("a turn stopped before its prompt ends as cancelled");
        assert_eq!(answer["stopReason"], "cancelled");
        assert!(prompt_withheld(&answer));
        // And no prompt either: the agent never starts the turn.
        assert!(written.try_recv().is_err());
        assert_eq!(pending_count(&bridge), 0);
    }

    #[tokio::test]
    async fn a_stop_after_the_prompt_is_written_is_sent_behind_it() {
        let (bridge, mut written) = silent_bridge();
        let bridge = Arc::new(bridge);
        let _turn = OpenTurn::open("h2-stopped-after-write");
        let prompting = Arc::clone(&bridge);
        let prompt = tokio::spawn(async move {
            prompting
                .prompt(
                    json!({"sessionId": "s", "prompt": []}),
                    "h2-stopped-after-write".into(),
                )
                .await
        });
        let first = written.recv().await.expect("the prompt is written");
        assert!(first.contains("\"method\":\"session/prompt\""), "{first}");
        assert_eq!(
            bridge.cancel_turn(Some("h2-stopped-after-write"), json!({"sessionId": "s"})),
            CancelOutcome::Sent
        );
        let second = written.recv().await.expect("the cancel is written");
        assert!(second.contains("\"method\":\"session/cancel\""), "{second}");
        // An answer the agent never gives is still ended by the host.
        assert!(bridge.abandon_turn("h2-stopped-after-write"));
        let answer = prompt.await.unwrap().expect("ended as cancelled");
        assert_eq!(answer["stopReason"], "cancelled");
        assert!(!prompt_withheld(&answer));
    }

    // 2026-11-25 hunt, D-1: a run whose turn ended without letting go of it
    // was refused every prompt, and Stop could not clear it.
    #[test]
    fn a_stop_of_a_run_no_live_turn_owns_says_so() {
        let (bridge, mut written) = silent_bridge();
        let turn = OpenTurn::open("h1-orphaned-run");
        assert!(OpenTurn::is_open("h1-orphaned-run"));
        // Its owner is gone (it returned, failed or was dropped).
        drop(turn);
        assert!(!OpenTurn::is_open("h1-orphaned-run"));
        assert_eq!(
            bridge.cancel_turn(Some("h1-orphaned-run"), json!({"sessionId": "s"})),
            CancelOutcome::Unowned
        );
        assert!(written.try_recv().unwrap().contains("session/cancel"));
        // A Stop of a chat with no run of its own still reaches the agent:
        // a turn the agent began by itself is stopped that way.
        assert_eq!(
            bridge.cancel_turn(None, json!({"sessionId": "s"})),
            CancelOutcome::Sent
        );
        assert!(written.try_recv().unwrap().contains("session/cancel"));
    }

    // 2026-11-25 hunt, D-2: a Stop that reached the host before the turn was
    // claimed went to the idle agent, and the whole turn ran.
    #[tokio::test]
    async fn a_turn_stopped_before_its_claim_never_writes_its_prompt() {
        let (bridge, mut written) = silent_bridge();
        let turn = OpenTurn::open("h2-stopped-before-claim");
        turn.stop();
        let answer = bridge
            .prompt(
                json!({"sessionId": "s", "prompt": []}),
                "h2-stopped-before-claim".into(),
            )
            .await
            .expect("ends as cancelled");
        assert!(prompt_withheld(&answer));
        assert!(written.try_recv().is_err());
        // A turn whose prompt is written already is not stopped this way: its
        // Stop sends a cancel behind the prompt.
        let (bridge, mut written) = silent_bridge();
        let bridge = Arc::new(bridge);
        let turn = OpenTurn::open("h2-written-before-stop");
        let prompting = Arc::clone(&bridge);
        let prompt = tokio::spawn(async move {
            prompting
                .prompt(
                    json!({"sessionId": "s", "prompt": []}),
                    "h2-written-before-stop".into(),
                )
                .await
        });
        assert!(written.recv().await.unwrap().contains("session/prompt"));
        turn.stop();
        assert_eq!(
            bridge.cancel_turn(Some("h2-written-before-stop"), json!({"sessionId": "s"})),
            CancelOutcome::Sent
        );
        assert!(bridge.abandon_turn("h2-written-before-stop"));
        assert!(!prompt_withheld(&prompt.await.unwrap().unwrap()));
    }

    #[test]
    fn a_steered_turn_takes_over_its_owners_hold() {
        let mut turn = OpenTurn::open("h1-first-run");
        turn.reopen("h1-steered-run");
        assert!(!OpenTurn::is_open("h1-first-run"));
        assert!(OpenTurn::is_open("h1-steered-run"));
        drop(turn);
        assert!(!OpenTurn::is_open("h1-steered-run"));
    }

    // 2026-11-25 hunt, D-2: what an agent still said about a turn the host had
    // ended was stored under the run of the next prompt.
    #[test]
    fn what_the_agent_says_after_an_abandoned_turn_stays_that_turns() {
        let (bridge, _written) = silent_bridge();
        let params = json!({"sessionId": "s"});
        let (tx, _rx) = oneshot::channel();
        assert!(bridge.register_owned(1, tx, Some(("s".into(), "old".into())), None));
        assert!(bridge.abandon_turn("old"));
        let (tx, _rx) = oneshot::channel();
        assert!(bridge.register_owned(2, tx, Some(("s".into(), "new".into())), None));
        assert_eq!(
            update_run(&bridge.pending, &bridge.abandoned, &params, Instant::now()).as_deref(),
            Some("old")
        );
        assert!(update_run(
            &bridge.pending,
            &bridge.abandoned,
            &json!({"sessionId": "t"}),
            Instant::now()
        )
        .is_none());
        // The agent answers the old prompt at last: what follows is the new turn's.
        assert!(!answered_abandoned(&bridge.abandoned, &json!(2)));
        assert!(answered_abandoned(&bridge.abandoned, &json!(1)));
        assert_eq!(
            update_run(&bridge.pending, &bridge.abandoned, &params, Instant::now()).as_deref(),
            Some("new")
        );
    }

    // 2026-11-25 audit, X-2: an agent that never answered a prompt the host
    // had abandoned kept every later update of its chat credited to that dead
    // run, which the router dropped, until the bridge exited.
    #[test]
    fn an_abandoned_prompt_holds_its_chats_updates_for_a_bounded_time_only() {
        let (bridge, _written) = silent_bridge();
        let params = json!({"sessionId": "s"});
        let (tx, _rx) = oneshot::channel();
        assert!(bridge.register_owned(1, tx, Some(("s".into(), "x2-old".into())), None));
        assert!(bridge.abandon_turn("x2-old"));
        let abandoned = Instant::now();
        let (tx, _rx) = oneshot::channel();
        assert!(bridge.register_owned(2, tx, Some(("s".into(), "x2-next".into())), None));
        // Within the bound the agent may still be winding the old turn down:
        // what it says is that turn's, never the next message's reply.
        let within = abandoned + ABANDONED_ANSWER_WAIT - Duration::from_secs(1);
        assert_eq!(
            update_run(&bridge.pending, &bridge.abandoned, &params, within).as_deref(),
            Some("x2-old")
        );
        // Past it the agent has dropped the old prompt: the chat's next turn
        // is credited to its own run.
        let past = abandoned + ABANDONED_ANSWER_WAIT + Duration::from_secs(1);
        assert_eq!(
            update_run(&bridge.pending, &bridge.abandoned, &params, past).as_deref(),
            Some("x2-next")
        );
        // And the dead run claims nothing any more, with no prompt waiting
        // either; its answer is no longer expected.
        bridge.forget(2);
        assert!(update_run(&bridge.pending, &bridge.abandoned, &params, past).is_none());
        assert!(!answered_abandoned(&bridge.abandoned, &json!(1)));
    }

    // 2026-11-25 hunt, D-5: a benchmark bridge the host stopped was logged as
    // having exited on its own, because `bench-kill` ends it before `kill`.
    #[test]
    fn an_end_the_host_waits_for_reads_as_a_stop() {
        let (bridge, _written) = silent_bridge();
        assert!(!ended_by_host(&bridge.alive, &bridge.stop_requested));
        bridge.stop_requested.store(true, Ordering::SeqCst);
        assert!(bridge.is_alive());
        assert!(ended_by_host(&bridge.alive, &bridge.stop_requested));
        bridge.stop_requested.store(false, Ordering::SeqCst);
        bridge.kill();
        assert!(ended_by_host(&bridge.alive, &bridge.stop_requested));
    }

    #[test]
    fn a_failed_initialize_is_told_apart_from_a_cli_that_never_started() {
        assert!(failed_to_initialize(&format!(
            "GitHub Copilot {INITIALIZE_FAILED}The agent's bridge exited before this turn finished"
        )));
        assert!(!failed_to_initialize(
            "failed to start the GitHub Copilot bridge (copilot.exe): not found"
        ));
    }

    #[test]
    fn only_a_prompt_may_run_for_as_long_as_it_takes() {
        assert_eq!(request_deadline("session/prompt"), None);
        assert_eq!(request_deadline("session/new"), Some(REQUEST_TIMEOUT));
        assert_eq!(request_deadline("session/load"), Some(REQUEST_TIMEOUT));
        assert_eq!(request_deadline("session/set_mode"), Some(REQUEST_TIMEOUT));
        // `initialize` and `session/close` have deadlines of their own, and the
        // calls make them through this one function rather than passing their
        // own value, so the deadline a method runs under is readable here.
        assert_eq!(request_deadline("initialize"), Some(INITIALIZE_TIMEOUT));
        assert_eq!(
            request_deadline("session/close"),
            Some(CLOSE_SESSION_TIMEOUT)
        );
    }

    #[tokio::test]
    async fn letting_go_of_a_session_gives_up_long_before_an_ordinary_request_would() {
        // Deleting a chat or moving it to another folder waits on nothing else:
        // a bridge that takes the `session/close` and never answers costs
        // seconds, not the two minutes every other request is allowed.
        assert!(
            CLOSE_SESSION_TIMEOUT <= Duration::from_secs(5)
                && CLOSE_SESSION_TIMEOUT * 10 < REQUEST_TIMEOUT,
            "{CLOSE_SESSION_TIMEOUT:?} is not a short deadline next to {REQUEST_TIMEOUT:?}"
        );

        let (bridge, mut written) = silent_bridge();
        *bridge.agent_capabilities.write().expect("capabilities") =
            json!({ "sessionCapabilities": { "close": {} } });
        // Nothing answers: the request is given up on and its slot released, so
        // the caller is not left holding a turn's worth of time.
        tokio::time::timeout(Duration::from_millis(20), bridge.close_session("bridge-1"))
            .await
            .unwrap_or(());
        assert!(written
            .recv()
            .await
            .is_some_and(|line| line.contains("\"method\":\"session/close\"")));
    }

    #[tokio::test]
    async fn a_request_the_bridge_never_answers_fails_at_its_deadline() {
        let (bridge, mut written) = silent_bridge();
        let error = bridge
            .request_within(
                "session/new",
                json!({ "cwd": "C:\\work" }),
                Some(Duration::from_millis(20)),
            )
            .await
            .expect_err("no answer");
        assert!(
            error_text(&error).contains("did not answer session/new"),
            "{error}"
        );
        // The request went out, and its slot is not kept for a late answer.
        let line = written.recv().await.expect("written");
        assert!(line.contains("\"method\":\"session/new\""));
        assert_eq!(pending_count(&bridge), 0);
    }

    /// The exact body `managed_acp_tools::shim_contents` writes on Windows.
    fn windows_shim_body(node: &str, entrypoint: &str) -> String {
        format!(
            "@echo off\r\nREM Written by Flock's managed ACP tools installer; do not edit.\r\n\"{node}\" \"{entrypoint}\" %*\r\n"
        )
    }

    #[test]
    fn a_managed_launcher_resolves_to_the_node_and_entrypoint_it_runs() {
        let packages = tempfile::tempdir().expect("temp dir");
        let shim_dir = packages.path().join("bin");
        let node = packages.path().join("node").join("node.exe");
        std::fs::create_dir_all(&shim_dir).expect("bin");
        std::fs::create_dir_all(node.parent().expect("parent")).expect("node dir");
        std::fs::write(&node, b"").expect("node");

        // Both paths written relative to the launcher, and a `%` doubled the way
        // cmd.exe needs it.
        let body = windows_shim_body(
            "%~dp0..\\node\\node.exe",
            "%~dp0..\\tools\\100%%\\dist\\index.js",
        );
        let (program, entrypoint) = parse_cmd_launcher(&body, &shim_dir).expect("our launcher");
        assert_eq!(
            std::fs::canonicalize(&program).expect("node"),
            std::fs::canonicalize(&node).expect("node")
        );
        assert!(
            entrypoint.ends_with("dist/index.js") || entrypoint.ends_with("dist\\index.js"),
            "{}",
            entrypoint.display()
        );
        // `%%` is cmd's escape for one literal `%`.
        assert!(entrypoint.to_string_lossy().contains("100%"));
        assert!(!entrypoint.to_string_lossy().contains("100%%"));
        // `%*` is the launcher's own argument forwarding, not a path.
        assert!(!entrypoint.to_string_lossy().contains('*'));
    }

    #[test]
    fn anything_but_a_launcher_we_wrote_is_started_the_ordinary_way() {
        let dir = tempfile::tempdir().expect("temp dir");
        let shim_dir = dir.path().join("bin");
        std::fs::create_dir_all(&shim_dir).expect("bin");

        // A node that is not there: let cmd.exe report the failure as before.
        assert!(parse_cmd_launcher(
            &windows_shim_body("%~dp0..\\node\\node.exe", "%~dp0..\\dist\\index.js"),
            &shim_dir
        )
        .is_none());

        // Not the shape we write.
        for body in [
            "@echo off\r\n".to_string(),
            "@echo off\r\nnode index.js %*\r\n".to_string(),
            windows_shim_body("%~dp0..\\node\\node.exe", "%~dp0a\" \"%~dp0b\" \"%~dp0c"),
        ] {
            assert!(
                parse_cmd_launcher(&body, &shim_dir).is_none(),
                "{body:?} must not be treated as our launcher"
            );
        }

        // A non-`.cmd` executable is never read as one.
        let plain = dir.path().join("claude-agent-acp");
        std::fs::write(&plain, b"#!/bin/sh\nexec node x\n").expect("write");
        assert!(managed_cmd_launcher(&plain).is_none());
    }

    #[tokio::test]
    async fn benchmark_route_without_owned_launch_is_refused() {
        let spec = super::super::harness::harness("claude-acp").unwrap();
        let env = SpawnEnv {
            shell_env: HashMap::new(),
            prepend_dirs: Vec::new(),
            extra_env: Vec::new(),
            remove_env: Vec::new(),
        };
        let (events, _received) = mpsc::unbounded_channel();
        let refused = Bridge::spawn_scoped(
            spec,
            &env,
            events,
            "claude-acp\u{1f}account\u{1f}benchmark:profile",
            None,
        )
        .await
        .err();
        assert_eq!(
            refused.as_deref(),
            Some("capability_missing: benchmark execution requires an owned launch")
        );
    }

    /// Flock started from an Orca pane carries Orca's redirect of a
    /// provider home with its `ORCA_` twin. The owned process must still get
    /// the private home the host set, not lose it to the launcher scrub.
    #[test]
    fn an_owned_launch_keeps_what_the_host_set_under_a_launcher_name() {
        const NAME: &str = "FLOCK_OWNED_HOME_TEST_5E2B";
        const TWIN: &str = "ORCA_FLOCK_OWNED_HOME_TEST_5E2B";
        std::env::set_var(NAME, "orca-redirect");
        std::env::set_var(TWIN, "orca-redirect");
        let spec = super::super::harness::harness("grok-acp").unwrap();
        let env = SpawnEnv {
            shell_env: HashMap::new(),
            prepend_dirs: Vec::new(),
            extra_env: vec![(NAME.to_string(), "private-home".to_string())],
            remove_env: Vec::new(),
        };
        let value = |command: &std::process::Command| {
            command
                .get_envs()
                .find(|(key, _)| *key == NAME)
                .map(|(_, value)| value.map(|value| value.to_string_lossy().into_owned()))
        };
        let mut owned = std::process::Command::new("grok");
        apply_env(&mut owned, spec, &env, true);
        assert_eq!(value(&owned), Some(Some("private-home".to_string())));
        // A chat bridge inherits Flock's own environment, so the scrub stays.
        let mut chat = std::process::Command::new("grok");
        apply_env(&mut chat, spec, &env, false);
        assert_eq!(value(&chat), Some(None));
        std::env::remove_var(NAME);
        std::env::remove_var(TWIN);
    }

    #[test]
    fn only_a_harness_we_installed_has_its_launcher_rewritten() {
        let packages = tempfile::tempdir().expect("temp dir");
        let shim_dir = packages.path().join("bin");
        let shim = shim_dir.join("third-party.cmd");
        let node = packages.path().join("node").join("node.exe");
        std::fs::create_dir_all(&shim_dir).expect("bin");
        std::fs::create_dir_all(node.parent().expect("parent")).expect("node dir");
        std::fs::write(&node, b"").expect("node");
        std::fs::write(
            &shim,
            windows_shim_body("%~dp0..\\node\\node.exe", "%~dp0..\\dist\\index.js"),
        )
        .expect("shim");
        std::fs::create_dir_all(packages.path().join("dist")).expect("dist");
        std::fs::write(packages.path().join("dist").join("index.js"), b"").expect("entrypoint");

        // A `.cmd` on the user's own PATH keeps being launched the way cmd.exe
        // reads it, whatever its last line looks like — the re-spelling is for
        // the shims this build writes itself.
        assert!(!managed_acp_tools::is_managed("grok-acp"));
        assert!(managed_launcher("grok-acp", &shim).is_none());
        // The body itself is one we would have written, so the gate is the only
        // thing refusing it.
        assert!(managed_cmd_launcher(&shim).is_some());
    }

    #[cfg(feature = "app-test-driver")]
    #[test]
    fn fixture_launcher_requires_exact_authority_and_preserves_other_shell_behavior() {
        let dir = tempfile::tempdir().unwrap();
        let node = dir.path().join("node.exe");
        let entrypoint = dir.path().join("invented.mjs");
        let shim = dir.path().join("fixture.cmd");
        std::fs::write(&node, "not executed").unwrap();
        std::fs::write(&entrypoint, "invented protocol fixture").unwrap();
        let body = format!(
            "@echo off\r\n\"{}\" \"{}\" %*\r\n",
            node.display(),
            entrypoint.display()
        );
        std::fs::write(&shim, &body).unwrap();
        let expected = (node.clone(), entrypoint.clone());
        assert_eq!(
            fixture_cmd_launcher("claude-acp", &shim, |path| path == entrypoint),
            Some(expected)
        );
        assert!(fixture_cmd_launcher("claude-acp", &shim, |_| false).is_none());
        assert!(fixture_cmd_launcher("codex-acp", &shim, |_| true).is_none());
        assert!(fixture_cmd_launcher("grok-acp", &shim, |_| true).is_none());
        for changed in [
            body.replace(" %*", " --other %*"),
            body.replace(" %*", " %* & echo other"),
            format!("{body}echo other\r\n"),
            body.replace("@echo off", "@echo off\r\necho other"),
            body.replace(" %*", ""),
        ] {
            std::fs::write(&shim, changed).unwrap();
            assert!(fixture_cmd_launcher("claude-acp", &shim, |_| {
                panic!("unrecognized shell behavior must be refused before fixture verification")
            })
            .is_none());
        }
    }

    #[cfg(all(feature = "app-test-driver", windows))]
    #[test]
    fn an_isolated_fixture_override_fingerprints_and_launches_the_attested_entrypoint() {
        const CHILD_ENV: &str = "FLOCK_FIXTURE_LAUNCHER_REGRESSION_CHILD";
        if std::env::var_os(CHILD_ENV).is_none() {
            // Isolate startup-only fixture state and the tools override from
            // every other test. This child never starts Node or a provider.
            let temporary = tempfile::tempdir().unwrap();
            let root = temporary.path().join("fixture-launcher-regression");
            std::fs::create_dir(&root).unwrap();
            let mut command = std::process::Command::new(std::env::current_exe().unwrap());
            command
                .args([
                    "--exact",
                    "services::agent_host::bridge::tests::an_isolated_fixture_override_fingerprints_and_launches_the_attested_entrypoint",
                    "--nocapture",
                ])
                .env(CHILD_ENV, "1")
                .env("FLOCK_E2E_MODE", "1")
                .env("FLOCK_E2E_RUN_ID", "fixture-launcher-regression")
                .env("FLOCK_E2E_RUN_ROOT", &root)
                .env("APP_TEST_DRIVER_TOKEN", "a".repeat(32))
                .env("FLOCK_ACP_TOOLS_DIR", &root)
                .env_remove("FLOCK_E2E_RUNTIME_CONFIG");
            crate::services::process::apply_no_window(&mut command);
            let output = command.output().unwrap();
            assert!(
                output.status.success()
                    && String::from_utf8_lossy(&output.stdout).contains("1 passed"),
                "fixture regression child failed: {}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            return;
        }
        let root = PathBuf::from(std::env::var_os("FLOCK_E2E_RUN_ROOT").unwrap());
        let node = root.join("node.exe");
        let entrypoint = root.join("invented.mjs");
        let shim = root.join("claude-agent-acp.cmd");
        let manifest = root.join("fixture.json");
        std::fs::write(&node, "not executed").unwrap();
        std::fs::write(&entrypoint, "invented protocol fixture").unwrap();
        std::fs::write(
            &shim,
            format!(
                "@echo off\r\n\"{}\" \"{}\" %*\r\n",
                node.display(),
                entrypoint.display()
            ),
        )
        .unwrap();
        assert!(managed_launcher("claude-acp", &shim).is_none());
        assert_eq!(
            fingerprint_of("claude-acp", &shim)["path"],
            shim.to_string_lossy().as_ref()
        );
        std::fs::write(
            &manifest,
            serde_json::to_vec(&json!({
                "schemaVersion":1,"kind":"invented-native-text","entrypoint":entrypoint,
                "sha256":super::super::execution::digest(std::fs::read(&entrypoint).unwrap())
            }))
            .unwrap(),
        )
        .unwrap();
        std::env::set_var("FLOCK_E2E_NATIVE_FIXTURE_MANIFEST", &manifest);
        let mode = crate::services::e2e_mode::E2eMode::from_process_env(
            "com.levocat.flock.e2e.fixture-launcher-regression",
        )
        .unwrap()
        .unwrap();
        super::super::execution_fixture::initialize(&mode).unwrap();
        assert!(!managed_acp_tools::is_managed("claude-acp"));
        assert!(managed_launcher("codex-acp", &shim).is_none());
        assert_eq!(
            fingerprint_of("claude-acp", &shim)["path"],
            entrypoint.to_string_lossy().as_ref()
        );
        let other = root.join("other.mjs");
        std::fs::copy(&entrypoint, &other).unwrap();
        let body = std::fs::read_to_string(&shim).unwrap();
        std::fs::write(
            &shim,
            body.replace(entrypoint.to_str().unwrap(), other.to_str().unwrap()),
        )
        .unwrap();
        assert!(managed_launcher("claude-acp", &shim).is_none());
        std::fs::write(&shim, body).unwrap();
        // Missing/changed attestation cannot preserve entrypoint provenance,
        // even while a cached inventory exists.
        std::fs::write(&entrypoint, "changed fixture").unwrap();
        assert_eq!(
            fingerprint_of("claude-acp", &shim)["path"],
            shim.to_string_lossy().as_ref()
        );
    }

    #[tokio::test]
    async fn a_request_cannot_register_behind_the_exit_drain() {
        let pending: Arc<Pending> = Arc::new(Mutex::new(HashMap::new()));
        let alive = Arc::new(AtomicBool::new(true));
        let bridge = Bridge {
            harness: "test-acp".to_string(),
            generation: NEXT_GENERATION.fetch_add(1, Ordering::SeqCst),
            executable: Value::Null,
            agent_capabilities: RwLock::new(Value::Null),
            zai: None,
            writer: BridgeWriter::Chat(mpsc::unbounded_channel().0),
            message_limit: None,
            transport_cancelled: watch::channel(false).0,
            startup_failure: Arc::new(Mutex::new(None)),
            pending: Arc::clone(&pending),
            abandoned: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
            alive: Arc::clone(&alive),
            stop_requested: Arc::new(AtomicBool::new(false)),
            last_used: Mutex::new(Instant::now()),
            child: Mutex::new(None),
            tree: None,
            sandbox_id: None,
            sandbox_stopped: AtomicBool::new(false),
        };

        // A request that got in before the drain is failed by it.
        let (tx, rx) = oneshot::channel();
        assert!(bridge.register_pending(1, tx));
        assert_eq!(pending_count(&bridge), 1);
        fail_pending_on_exit(&pending, &alive);
        assert!(!bridge.is_alive());
        assert_eq!(pending_count(&bridge), 0);
        let answer = rx.await.expect("the drain answers").expect_err("failed");
        assert!(error_text(&answer).contains("bridge exited"), "{answer}");

        // One that arrives after it is refused instead of waiting for an answer
        // nothing is left to send.
        let (tx, mut rx) = oneshot::channel();
        assert!(!bridge.register_pending(2, tx));
        assert_eq!(pending_count(&bridge), 0);
        assert!(rx.try_recv().is_err());
        let error = bridge
            .request_within("session/prompt", json!({}), None)
            .await
            .expect_err("a dead bridge answers nothing");
        assert!(error_text(&error).contains("is not running"), "{error}");
    }

    #[tokio::test]
    async fn a_session_is_only_handed_back_to_a_bridge_that_offers_to_take_it() {
        let (bridge, mut written) = silent_bridge();
        assert!(!bridge.supports_close_session());
        // No capability: nothing is sent, and nothing is waited for either.
        bridge.close_session("bridge-1").await;
        assert!(written.try_recv().is_err());

        *bridge.agent_capabilities.write().expect("capabilities") =
            json!({ "sessionCapabilities": { "close": {} } });
        assert!(bridge.supports_close_session());
        // Nothing answers, so this returns at its deadline rather than hanging;
        // the request still went out.
        tokio::time::timeout(Duration::from_millis(50), bridge.close_session("bridge-1"))
            .await
            .unwrap_or(());
        let line = written.recv().await.expect("written");
        assert!(line.contains("\"method\":\"session/close\""), "{line}");
        assert!(line.contains("bridge-1"), "{line}");
    }

    #[test]
    fn a_bridge_that_says_nothing_about_closing_sessions_cannot_close_them() {
        let (bridge, _written) = silent_bridge();
        for capabilities in [
            json!({}),
            json!({ "sessionCapabilities": {} }),
            json!({ "sessionCapabilities": { "close": null } }),
        ] {
            *bridge.agent_capabilities.write().expect("capabilities") = capabilities.clone();
            assert!(
                !bridge.supports_close_session(),
                "{capabilities} must not count as support"
            );
        }
    }

    #[tokio::test]
    async fn a_line_that_is_not_utf8_does_not_end_the_stream() {
        let bytes: &[u8] = b"{\"a\":1}\r\n\xcf\xf0\xe8\n{\"b\":2}";
        let mut reader = BufReader::new(bytes);
        let mut buf = Vec::new();
        assert_eq!(
            next_line_lossy(&mut reader, &mut buf).await.as_deref(),
            Some("{\"a\":1}")
        );
        let garbled = next_line_lossy(&mut reader, &mut buf).await;
        assert!(garbled.is_some_and(|line| line.contains('\u{fffd}')));
        assert_eq!(
            next_line_lossy(&mut reader, &mut buf).await.as_deref(),
            Some("{\"b\":2}")
        );
        assert_eq!(next_line_lossy(&mut reader, &mut buf).await, None);
    }
}
