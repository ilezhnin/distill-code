#[cfg(windows)]
mod antigravity;

use clap::{Parser, Subcommand, ValueEnum};
use fs2::FileExt;
use std::env;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

// Everything the monitor persists or hands to a detached copy of itself keeps
// the names the Distill-era `distill-monitor` used: the state base, these
// variables, the pending header and the delivery-id prefix. Monitors that
// build started keep delivering through this binary, `flock-monitor stop`
// still finds them and their undelivered output is still flushed.
const FOREGROUND_ENV: &str = "DISTILL_MONITOR_FOREGROUND";
const LAUNCH_TOKEN_ENV: &str = "DISTILL_MONITOR_LAUNCH_TOKEN";
const STATE_DIR_ENV: &str = "DISTILL_MONITOR_STATE_DIR";
/// Override for the `flockctl` binary deliveries run, exported by the app
/// into every agent session; `DISTILLCTL_BIN` is the same override as the app
/// exported while it shipped as Distill, read as a fallback.
const FLOCKCTL_BIN_ENV: &str = "FLOCKCTL_BIN";
const LEGACY_FLOCKCTL_BIN_ENV: &str = "DISTILLCTL_BIN";
/// The CLI's name on PATH, and the name it shipped under as Distill: the app
/// keeps a `distillctl` shim beside `flockctl`, and an older app has only it.
const FLOCKCTL_BIN_NAME: &str = "flockctl";
const LEGACY_FLOCKCTL_BIN_NAME: &str = "distillctl";
const RETRY_INTERVAL: Duration = Duration::from_secs(15);
const CONTROL_POLL_INTERVAL: Duration = Duration::from_millis(100);
const BATCH_WINDOW: Duration = Duration::from_millis(250);
/// First cut of a pending chunk. The authoritative bound is
/// `MAX_COMMAND_LINE_CODE_UNITS` — a chunk that still does not fit is split —
/// but starting under the limit means the common case never needs splitting.
const MAX_DELIVERY_BYTES: usize = 24_000;
// A second chunk lets the splitter see whether the first one is the end
// of the output. The complete backlog lives only in pending.txt.
const PENDING_WINDOW: usize = 2 * MAX_DELIVERY_BYTES;
/// `CreateProcessW` refuses a command line of 32,767 UTF-16 units or more with
/// ERROR_FILENAME_EXCED_RANGE, and the prompt is one of its arguments. Stay
/// well below it: the flockctl path and the control-lock path are both resolved
/// at runtime and can be long.
const MAX_COMMAND_LINE_CODE_UNITS: usize = 30_000;
const MAX_PROMPT_CODE_UNITS: usize = 49_000;
const MAX_INSTRUCTIONS_CODE_UNITS: usize = 4_000;
const MAX_LABEL_CODE_UNITS: usize = 120;
const MAX_LOCK_CANDIDATES: usize = 8;
const DELIVERY_POLL_INTERVAL: Duration = Duration::from_millis(50);
const DELIVERY_TIMEOUT: Duration = Duration::from_secs(15);
const LAUNCH_TIMEOUT: Duration = Duration::from_secs(10);
const LAUNCH_TERMINATION_GRACE: Duration = Duration::from_secs(1);
const PENDING_HEADER_PREFIX: &str = "DISTILL_MONITOR_PENDING_V1 ";

static PENDING_GENERATION_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Debug, ValueEnum)]
enum RunningMode {
    Steer,
    Queue,
}

impl RunningMode {
    fn as_str(self) -> &'static str {
        match self {
            Self::Steer => "steer",
            Self::Queue => "queue",
        }
    }
}

#[derive(Debug, Parser)]
#[command(
    name = "flock-monitor",
    about = "Run a long-lived command and wake its owning Flock session"
)]
struct Cli {
    #[command(subcommand)]
    command: MonitorCommand,
}

#[derive(Debug, Subcommand)]
enum MonitorCommand {
    /// Private PreToolUse handler for the app's Windows Antigravity profile.
    #[cfg(windows)]
    #[command(hide = true)]
    AntigravityHook {
        #[arg(long)]
        capture: Option<String>,
    },
    /// Start a detached line-oriented command monitor.
    Run {
        /// Stable key used to identify and stop this monitor.
        #[arg(long)]
        state_key: String,
        /// Concise source name included with delivered events.
        #[arg(long)]
        label: String,
        /// Guidance appended to every delivered event.
        #[arg(long, default_value = "")]
        instructions: String,
        /// Flock session that owns the monitor.
        #[arg(long, env = "AGENT_SESSION_ID")]
        session_id: String,
        /// Whether events steer a running turn or queue behind it.
        #[arg(long, value_enum, default_value_t = RunningMode::Steer)]
        if_running: RunningMode,
        /// Minutes without a stdout line, while the producer still runs, after
        /// which Flock tells the owning session once (0 never; default: the
        /// app's own threshold).
        #[arg(long, value_parser = clap::value_parser!(u32).range(0..=i64::from(MAX_SILENCE_MINUTES)))]
        silence_minutes: Option<u32>,
        /// Producer command and arguments, following `--`.
        #[arg(last = true, required = true, allow_hyphen_values = true)]
        command: Vec<OsString>,
    },
    /// Request that a running monitor stop its producer.
    Stop {
        /// Stable key passed when the monitor was started.
        #[arg(long)]
        state_key: String,
        /// Flock session that owns the monitor.
        #[arg(long, env = "AGENT_SESSION_ID")]
        session_id: String,
    },
}

#[derive(Clone)]
struct StatePaths {
    root: PathBuf,
    log: PathBuf,
    pending: PathBuf,
    owner: PathBuf,
    owner_lock: PathBuf,
}

struct PendingState {
    // The cursor uses absolute positions so that replacing the payload with
    // its remaining tail never requires a simultaneous second file update.
    payload_generation: String,
    payload_start: usize,
    generation: String,
    active_len: usize,
    offset: usize,
    header_len: usize,
    payload_len: usize,
    bytes: Vec<u8>,
}

enum ProducerOutputEvent {
    Data(Vec<u8>),
    ReadError(io::Error),
}

impl PendingState {
    fn empty() -> Self {
        let generation = next_pending_generation();
        Self {
            payload_generation: generation.clone(),
            payload_start: 0,
            generation,
            active_len: 0,
            offset: 0,
            header_len: 0,
            payload_len: 0,
            bytes: Vec::new(),
        }
    }

    fn remaining(&self) -> &[u8] {
        &self.bytes
    }

    fn unread_len(&self) -> usize {
        self.payload_len - self.offset
    }

    fn fill_window(&mut self, path: &Path) -> io::Result<()> {
        let wanted = self.unread_len().min(PENDING_WINDOW);
        let have = self.bytes.len();
        if have < wanted {
            let mut file = File::open(path)?;
            file.seek(SeekFrom::Start(
                (self.header_len + self.offset + have) as u64,
            ))?;
            self.bytes.resize(wanted, 0);
            file.read_exact(&mut self.bytes[have..])?;
        }
        Ok(())
    }

    fn delivery_id(&self, paths: &StatePaths) -> String {
        let state_hash = stable_hash(paths.root.to_string_lossy().as_bytes());
        format!("distill-monitor-{state_hash:016x}-{}", self.generation)
    }
}

fn next_pending_generation() -> String {
    let timestamp = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let sequence = PENDING_GENERATION_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("{}-{timestamp}-{sequence}", std::process::id())
}

impl StatePaths {
    fn for_key(key: &str, session_id: &str) -> Self {
        Self::for_key_in(&state_base_dir(), key, session_id)
    }

    fn for_key_in(base: &Path, key: &str, session_id: &str) -> Self {
        let identity = format!("{session_id}\0{key}");
        let suffix = stable_hash(identity.as_bytes());
        let safe = key
            .chars()
            .take(80)
            .map(|character| {
                if character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-') {
                    character
                } else {
                    '-'
                }
            })
            .collect::<String>();
        let root = base.join(format!("{safe}-{suffix:016x}"));
        Self {
            log: root.join("watcher.log"),
            pending: root.join("pending.txt"),
            owner: root.join("owner.pid"),
            owner_lock: root.join("owner.lock"),
            root,
        }
    }

    fn launch_status(&self, token: &str) -> PathBuf {
        self.root.join(format!("launch-{token}.status"))
    }

    fn stop_for(&self, owner_token: &str) -> PathBuf {
        self.root.join(format!(
            "stop-{:016x}.requested",
            stable_hash(owner_token.as_bytes())
        ))
    }
}

fn state_base_dir() -> PathBuf {
    state_base_dir_from(|name| env::var_os(name))
}

/// The monitor state base, resolved from the given environment lookup. The
/// directory names are persisted state shared with monitors the Distill-era
/// build started (see the constants at the top), so they stay as they are.
fn state_base_dir_from(var: impl Fn(&str) -> Option<OsString>) -> PathBuf {
    if let Some(explicit) = var(STATE_DIR_ENV) {
        return PathBuf::from(explicit);
    }
    #[cfg(target_os = "windows")]
    if let Some(local) = var("LOCALAPPDATA") {
        return PathBuf::from(local).join("Distill").join("monitor");
    }
    #[cfg(unix)]
    {
        if let Some(runtime) = var("XDG_RUNTIME_DIR") {
            return PathBuf::from(runtime).join("distill-monitor");
        }
        if let Some(state) = var("XDG_STATE_HOME") {
            return PathBuf::from(state).join("distill").join("monitor");
        }
        if let Some(home) = var("HOME") {
            return PathBuf::from(home)
                .join(".local")
                .join("state")
                .join("distill")
                .join("monitor");
        }
    }
    env::temp_dir().join(format!("distill-monitor-{}", current_user_suffix()))
}

#[cfg(unix)]
fn current_user_suffix() -> u32 {
    unsafe { libc::geteuid() }
}

#[cfg(windows)]
fn current_user_suffix() -> u32 {
    std::process::id()
}

fn stable_hash(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf29ce484222325, |hash, byte| {
        (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3)
    })
}

fn main() -> ExitCode {
    match run_cli() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("flock-monitor: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run_cli() -> Result<(), String> {
    let cli = Cli::parse();
    match cli.command {
        #[cfg(windows)]
        MonitorCommand::AntigravityHook { capture } => {
            if let Some(id) = capture {
                let code = antigravity::capture(&id).map_err(|e| e.to_string())?;
                std::process::exit(code);
            }
            antigravity::hook();
            Ok(())
        }
        MonitorCommand::Run {
            state_key,
            label,
            instructions,
            session_id,
            if_running,
            silence_minutes,
            command,
        } => {
            validate_single_line("--label", &label)?;
            if label.encode_utf16().count() > MAX_LABEL_CODE_UNITS {
                return Err(format!(
                    "--label must not exceed {MAX_LABEL_CODE_UNITS} characters"
                ));
            }
            if instructions.encode_utf16().count() > MAX_INSTRUCTIONS_CODE_UNITS {
                return Err(format!(
                    "--instructions must not exceed {MAX_INSTRUCTIONS_CODE_UNITS} characters"
                ));
            }
            if env::var_os(FOREGROUND_ENV).is_some() {
                run_foreground(
                    &state_key,
                    &label,
                    &instructions,
                    &session_id,
                    if_running,
                    silence_minutes,
                    &command,
                    env::var(LAUNCH_TOKEN_ENV).ok().as_deref(),
                )
                .map_err(|error| error.to_string())
            } else {
                spawn_detached(&state_key, &session_id)
            }
        }
        MonitorCommand::Stop {
            state_key,
            session_id,
        } => request_stop(&state_key, &session_id).map_err(|error| error.to_string()),
    }
}

fn validate_single_line(flag: &str, value: &str) -> Result<(), String> {
    if value.trim().is_empty() {
        return Err(format!("{flag} must not be empty"));
    }
    if value.contains('\n') || value.contains('\r') {
        return Err(format!("{flag} must be a single line"));
    }
    Ok(())
}

fn spawn_detached(state_key: &str, session_id: &str) -> Result<(), String> {
    let executable =
        env::current_exe().map_err(|error| format!("resolve current executable: {error}"))?;
    let token = format!(
        "{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    );
    let paths = StatePaths::for_key(state_key, session_id);
    let status_path = paths.launch_status(&token);
    let mut child = Command::new(executable);
    child
        .args(env::args_os().skip(1))
        .env(FOREGROUND_ENV, "1")
        .env(LAUNCH_TOKEN_ENV, &token)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let (mut process, left_job) = spawn_detached_process(&mut child)
        .map_err(|error| format!("start detached monitor: {error}"))?;
    let stop_path = paths.stop_for(&token);
    let launched = wait_for_launch(
        &mut process,
        &paths,
        &status_path,
        &stop_path,
        LAUNCH_TIMEOUT,
    );
    if launched.is_ok() && !left_job {
        let _ = log_line(&paths, STAYS_IN_JOB_NOTE);
        eprintln!("flock-monitor: {STAYS_IN_JOB_NOTE}");
    }
    launched
}

/// Said when the monitor could not leave the job it was started in.
const STAYS_IN_JOB_NOTE: &str = "the process that started this monitor runs in a job that \
     does not let it leave, so the monitor and its producer end when that process does \
     (an app restart ends them)";

/// Windows refuses `CREATE_BREAKAWAY_FROM_JOB` with this when a job the
/// launcher is in does not allow breakaway.
#[cfg(windows)]
const ERROR_ACCESS_DENIED: i32 = 5;

/// Start the detached monitor outside every job its launcher is in.
///
/// An agent's shell runs in the job Flock keeps each agent bridge in, which
/// kills everything in it when Flock exits; a monitor left there would die
/// with the app and take its producer along, which is the opposite of what
/// it is for. That job allows breakaway, so the monitor asks to leave it. A
/// launcher whose job does not allow it gets the monitor started inside
/// anyway, and the second value says so.
#[cfg(windows)]
fn spawn_detached_process(command: &mut Command) -> io::Result<(std::process::Child, bool)> {
    spawn_breaking_away(command, |command, breakaway| {
        configure_detached(command, breakaway);
        command.spawn()
    })
}

#[cfg(unix)]
fn spawn_detached_process(command: &mut Command) -> io::Result<(std::process::Child, bool)> {
    configure_detached(command);
    command.spawn().map(|child| (child, true))
}

/// Spawn asking to leave the launcher's job, and again without asking when
/// that is refused; any other failure is the spawn's own.
#[cfg(windows)]
fn spawn_breaking_away<T>(
    command: &mut Command,
    mut spawn: impl FnMut(&mut Command, bool) -> io::Result<T>,
) -> io::Result<(T, bool)> {
    match spawn(command, true) {
        Ok(child) => Ok((child, true)),
        Err(error) if error.raw_os_error() == Some(ERROR_ACCESS_DENIED) => {
            spawn(command, false).map(|child| (child, false))
        }
        Err(error) => Err(error),
    }
}

fn wait_for_launch(
    process: &mut std::process::Child,
    paths: &StatePaths,
    status_path: &Path,
    stop_path: &Path,
    timeout: Duration,
) -> Result<(), String> {
    let deadline = Instant::now() + timeout;
    loop {
        if let Ok(status) = fs::read_to_string(status_path) {
            let _ = fs::remove_file(status_path);
            if status.trim() == "ready" {
                println!("{} {}", process.id(), paths.root.display());
                return Ok(());
            }
            return Err(status
                .strip_prefix("error: ")
                .unwrap_or(status.trim())
                .to_owned());
        }
        if Instant::now() >= deadline {
            terminate_timed_out_launch(process, status_path, stop_path);
            return Err(format!(
                "monitor did not become ready within {} seconds; inspect {}",
                timeout.as_secs_f64(),
                paths.log.display()
            ));
        }
        if let Ok(Some(status)) = process.try_wait() {
            let _ = fs::remove_file(status_path);
            return Err(format!("monitor exited before becoming ready ({status})"));
        }
        thread::sleep(Duration::from_millis(50));
    }
}

fn terminate_timed_out_launch(
    process: &mut std::process::Child,
    status_path: &Path,
    stop_path: &Path,
) {
    let _ = fs::write(stop_path, b"stop\n");
    let deadline = Instant::now() + LAUNCH_TERMINATION_GRACE;
    while Instant::now() < deadline {
        match process.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => thread::sleep(Duration::from_millis(50)),
            Err(_) => break,
        }
    }
    if process.try_wait().ok().flatten().is_none() {
        let _ = process.kill();
        let _ = process.wait();
    }
    let _ = fs::remove_file(status_path);
    let _ = fs::remove_file(stop_path);
}

#[cfg(unix)]
fn configure_detached(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    unsafe {
        command.pre_exec(|| {
            if libc::setsid() == -1 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
}

#[cfg(unix)]
fn configure_producer(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    unsafe {
        command.pre_exec(|| {
            if libc::setpgid(0, 0) == -1 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
}

/// The detached monitor runs without a console (`DETACHED_PROCESS`), so
/// Windows gives every console-subsystem child it starts a new, visible
/// console window unless the child is created with `CREATE_NO_WINDOW`. Its
/// output is piped or redirected anyway; the window is pure noise that stays
/// open for the producer's whole life.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(windows)]
fn configure_producer(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const CREATE_SUSPENDED: u32 = 0x0000_0004;
    command.creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_SUSPENDED | CREATE_NO_WINDOW);
}

/// The `flockctl` run for each delivery: see [`CREATE_NO_WINDOW`].
#[cfg(windows)]
fn configure_delivery(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(unix)]
fn configure_delivery(_command: &mut Command) {}

#[cfg(unix)]
fn resume_producer(_child: &std::process::Child) -> io::Result<()> {
    Ok(())
}

#[cfg(windows)]
fn resume_producer(child: &std::process::Child) -> io::Result<()> {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Thread32First, Thread32Next, TH32CS_SNAPTHREAD, THREADENTRY32,
    };
    use windows_sys::Win32::System::Threading::{OpenThread, ResumeThread, THREAD_SUSPEND_RESUME};

    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    let mut entry: THREADENTRY32 = unsafe { zeroed() };
    entry.dwSize = size_of::<THREADENTRY32>() as u32;
    let mut found = unsafe { Thread32First(snapshot, &mut entry) } != 0;
    while found && entry.th32OwnerProcessID != child.id() {
        found = unsafe { Thread32Next(snapshot, &mut entry) } != 0;
    }
    unsafe {
        CloseHandle(snapshot);
    }
    if !found {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "could not find the suspended producer thread",
        ));
    }
    let thread = unsafe { OpenThread(THREAD_SUSPEND_RESUME, 0, entry.th32ThreadID) };
    if thread.is_null() {
        return Err(io::Error::last_os_error());
    }
    let resumed = unsafe { ResumeThread(thread) };
    let resume_error = (resumed == u32::MAX).then(io::Error::last_os_error);
    unsafe {
        CloseHandle(thread);
    }
    if let Some(error) = resume_error {
        return Err(error);
    }
    Ok(())
}

#[cfg(unix)]
struct ProducerTree {
    process_group: i32,
}

#[cfg(unix)]
fn attach_producer_tree(child: &std::process::Child) -> io::Result<ProducerTree> {
    Ok(ProducerTree {
        process_group: child.id() as i32,
    })
}

#[cfg(unix)]
fn terminate_producer_tree(child: &mut std::process::Child, tree: &ProducerTree) {
    unsafe {
        libc::kill(-tree.process_group, libc::SIGKILL);
    }
    let _ = child.kill();
}

#[cfg(windows)]
struct ProducerTree {
    job: windows_sys::Win32::Foundation::HANDLE,
}

#[cfg(windows)]
fn attach_producer_tree(child: &std::process::Child) -> io::Result<ProducerTree> {
    use std::mem::{size_of, zeroed};
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    let job = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
    if job.is_null() {
        return Err(io::Error::last_os_error());
    }
    let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    let configured = unsafe {
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            (&raw const limits).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        )
    };
    let assigned = configured != 0
        && unsafe { AssignProcessToJobObject(job, child.as_raw_handle().cast()) } != 0;
    if !assigned {
        let error = io::Error::last_os_error();
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(job);
        }
        return Err(error);
    }
    Ok(ProducerTree { job })
}

#[cfg(windows)]
fn terminate_producer_tree(child: &mut std::process::Child, tree: &ProducerTree) {
    unsafe {
        windows_sys::Win32::System::JobObjects::TerminateJobObject(tree.job, 1);
    }
    let _ = child.kill();
}

#[cfg(windows)]
impl Drop for ProducerTree {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.job);
        }
    }
}

struct ProducerProcess {
    child: std::process::Child,
    tree: Option<ProducerTree>,
}

impl ProducerProcess {
    fn terminate_and_wait(&mut self) {
        self.terminate_and_wait_with(terminate_producer_tree);
    }

    fn terminate_and_wait_with(
        &mut self,
        terminate: impl FnOnce(&mut std::process::Child, &ProducerTree),
    ) {
        let Some(tree) = self.tree.take() else {
            return;
        };
        terminate(&mut self.child, &tree);
        let _ = self.child.wait();
    }
}

impl Drop for ProducerProcess {
    fn drop(&mut self) {
        self.terminate_and_wait();
    }
}

fn ensure_private_directory(path: &Path) -> io::Result<()> {
    fs::create_dir_all(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let metadata = fs::symlink_metadata(path)?;
        if metadata.file_type().is_symlink() || metadata.uid() != unsafe { libc::geteuid() } {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                format!("refusing unsafe monitor state directory {}", path.display()),
            ));
        }
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

// The lock lives in its own file, apart from the token: on Windows an exclusive
// lock is mandatory, so the owner itself could not read a locked `owner.pid`
// through a second handle (ERROR_LOCK_VIOLATION, os error 33) and every stop
// check, `flock-monitor stop` included, failed.
fn claim_owner(paths: &StatePaths, owner_token: &str) -> io::Result<File> {
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(&paths.owner_lock)?;
    lock.try_lock_exclusive().map_err(|error| {
        io::Error::new(
            error.kind(),
            format!("a monitor already owns {}: {error}", paths.root.display()),
        )
    })?;
    atomic_write(&paths.owner, format!("{owner_token}\n").as_bytes())?;
    Ok(lock)
}

fn owner_token(paths: &StatePaths) -> io::Result<String> {
    let token = fs::read_to_string(&paths.owner)?.trim().to_owned();
    if token.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "monitor owner token is empty",
        ));
    }
    Ok(token)
}

fn stop_requested(paths: &StatePaths) -> bool {
    owner_token(paths)
        .map(|token| paths.stop_for(&token).exists())
        .unwrap_or(false)
}

fn remove_active_stop(paths: &StatePaths) -> io::Result<()> {
    let stop_path = paths.stop_for(&owner_token(paths)?);
    match fs::remove_file(stop_path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

fn write_launch_status(paths: &StatePaths, token: Option<&str>, status: &str) {
    if let Some(token) = token {
        let _ = atomic_write(&paths.launch_status(token), status.as_bytes());
    }
}

#[cfg(windows)]
fn configure_detached(command: &mut Command, breakaway: bool) {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    let breakaway = if breakaway {
        CREATE_BREAKAWAY_FROM_JOB
    } else {
        0
    };
    // `creation_flags` replaces what an earlier call set, so the retry
    // without breakaway starts from these flags alone.
    command.creation_flags(CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS | breakaway);
}

fn request_stop(state_key: &str, session_id: &str) -> io::Result<()> {
    request_stop_in(&state_base_dir(), state_key, session_id)
}

fn request_stop_in(base: &Path, state_key: &str, session_id: &str) -> io::Result<()> {
    let paths = StatePaths::for_key_in(base, state_key, session_id);
    let owner = OpenOptions::new()
        .read(true)
        .write(true)
        .open(&paths.owner_lock)
        .map_err(|error| {
            if error.kind() == io::ErrorKind::NotFound {
                io::Error::new(
                    io::ErrorKind::NotFound,
                    format!("no monitor found for state key {state_key:?}"),
                )
            } else {
                error
            }
        })?;
    if owner.try_lock_exclusive().is_ok() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("no monitor found for state key {state_key:?}"),
        ));
    }
    let token = owner_token(&paths)?;
    fs::write(paths.stop_for(&token), b"stop\n")?;
    println!("stop requested for {}", paths.root.display());
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn run_foreground(
    state_key: &str,
    label: &str,
    instructions: &str,
    session_id: &str,
    if_running: RunningMode,
    silence_minutes: Option<u32>,
    producer_command: &[OsString],
    launch_token: Option<&str>,
) -> io::Result<()> {
    run_foreground_after_claim(
        state_key,
        label,
        instructions,
        session_id,
        if_running,
        silence_minutes,
        producer_command,
        launch_token,
        || {},
    )
}

#[allow(clippy::too_many_arguments)]
fn run_foreground_after_claim(
    state_key: &str,
    label: &str,
    instructions: &str,
    session_id: &str,
    if_running: RunningMode,
    silence_minutes: Option<u32>,
    producer_command: &[OsString],
    launch_token: Option<&str>,
    after_claim: impl FnOnce(),
) -> io::Result<()> {
    let paths = StatePaths::for_key(state_key, session_id);
    ensure_private_directory(&paths.root)?;
    let owner_token = launch_token
        .map(str::to_owned)
        .unwrap_or_else(next_pending_generation);
    let _owner = claim_owner(&paths, &owner_token).inspect_err(|error| {
        write_launch_status(&paths, launch_token, &format!("error: {error}"));
    })?;
    after_claim();
    if paths.stop_for(&owner_token).exists() {
        log_line(&paths, "stop requested before producer start")?;
        write_launch_status(&paths, launch_token, "ready");
        remove_active_stop(&paths)?;
        return Ok(());
    }
    let job = JobSpec {
        job_id: owner_token.clone(),
        state_key: state_key.to_owned(),
        silence_minutes,
    };
    let result = run_producer(
        &paths,
        label,
        instructions,
        session_id,
        if_running,
        &job,
        producer_command,
        launch_token,
    );
    if let Err(error) = &result {
        let _ = log_line(&paths, &format!("monitor failed: {error}"));
        write_launch_status(&paths, launch_token, &format!("error: {error}"));
    }
    result
}

#[allow(clippy::too_many_arguments)]
fn run_producer(
    paths: &StatePaths,
    label: &str,
    instructions: &str,
    session_id: &str,
    if_running: RunningMode,
    job: &JobSpec,
    producer_command: &[OsString],
    launch_token: Option<&str>,
) -> io::Result<()> {
    let diagnostics = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&paths.log)?;
    log_line(paths, "starting producer")?;
    let mut pending = read_pending(&paths.pending)?;

    let mut command = Command::new(&producer_command[0]);
    command
        .args(&producer_command[1..])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::from(diagnostics.try_clone()?));
    configure_producer(&mut command);
    let mut child = command.spawn()?;
    let producer_tree = match attach_producer_tree(&child) {
        Ok(tree) => tree,
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(io::Error::new(
                error.kind(),
                format!("attach producer process tree: {error}"),
            ));
        }
    };
    let mut producer = ProducerProcess {
        child,
        tree: Some(producer_tree),
    };
    if let Err(error) = resume_producer(&producer.child) {
        return Err(io::Error::new(
            error.kind(),
            format!("resume producer process: {error}"),
        ));
    }
    write_launch_status(paths, launch_token, "ready");
    let stdout = producer.child.stdout.take().expect("stdout was piped");
    let (sender, receiver) = mpsc::sync_channel::<ProducerOutputEvent>(64);
    thread::spawn(move || forward_producer_output(stdout, sender));

    // The app learns about the job from here on: started now, about once a
    // minute while it runs, and how it ended. Reports go through their own
    // thread, so a slow app never holds up the producer's output.
    let reporter = JobReporter::start(
        paths,
        JobIdentity {
            session_id: session_id.to_owned(),
            job_id: job.job_id.clone(),
            state_key: job.state_key.clone(),
            label: label.to_owned(),
            monitor_pid: std::process::id(),
            producer_pid: producer.child.id(),
            started_at: epoch_seconds(SystemTime::now()),
            silence_minutes: job.silence_minutes,
            log_path: paths.log.clone(),
        },
    );
    let mut last_output_at: Option<u64> = None;
    reporter.heartbeat(JobState::Running, last_output_at);
    let mut next_heartbeat = Instant::now() + JOB_HEARTBEAT_INTERVAL;

    let mut batch = Vec::new();
    let mut batch_deadline: Option<Instant> = None;
    let mut retries = DeliveryRetry::new();
    let flush = |pending: &mut PendingState, retries: &mut DeliveryRetry| {
        flush_pending(
            paths,
            pending,
            label,
            instructions,
            session_id,
            if_running,
            retries,
        )
    };
    let mut producer_status = None;
    let mut receiver_closed = false;
    let mut termination_requested = false;
    let mut stop_seen = false;
    let mut capture_failure = None;
    // The exclusive owner lock pins this token for the producer's lifetime.
    // Poll on the same clock for both a silent and a very noisy producer.
    let stop_path = paths.stop_for(&job.job_id);
    let mut next_control_poll = Instant::now();

    loop {
        let now = Instant::now();
        let poll = now >= next_control_poll;
        if poll {
            next_control_poll = now + CONTROL_POLL_INTERVAL;
            if !termination_requested && stop_path.exists() {
                log_line(paths, "stop requested")?;
                producer.terminate_and_wait();
                termination_requested = true;
                stop_seen = true;
            }
        }
        if producer_status.is_none() && Instant::now() >= next_heartbeat {
            reporter.heartbeat(JobState::Running, last_output_at);
            next_heartbeat = Instant::now() + JOB_HEARTBEAT_INTERVAL;
        }

        let now = Instant::now();
        if batch_deadline.is_some_and(|deadline| now >= deadline) {
            append_batch(paths, &mut pending, &mut batch)?;
            batch_deadline = None;
        }
        flush(&mut pending, &mut retries)?;

        if producer_status.is_none() && (poll || receiver_closed) {
            producer_status = producer.child.try_wait()?;
        }
        if producer_status.is_some() && receiver_closed {
            break;
        }

        let timeout = batch_deadline
            .unwrap_or(next_control_poll)
            .min(next_control_poll)
            .saturating_duration_since(Instant::now());
        if receiver_closed {
            // A producer may close stdout long before exiting. A disconnected
            // channel returns immediately, so wait before polling it again.
            thread::sleep(timeout);
            continue;
        }
        match receiver.recv_timeout(timeout) {
            Ok(ProducerOutputEvent::Data(line)) => {
                last_output_at = Some(epoch_seconds(SystemTime::now()));
                if !batch.is_empty() && batch.len() + line.len() > MAX_DELIVERY_BYTES {
                    append_batch(paths, &mut pending, &mut batch)?;
                    flush(&mut pending, &mut retries)?;
                }
                batch.extend_from_slice(&line);
                if batch.len() >= MAX_DELIVERY_BYTES {
                    append_batch(paths, &mut pending, &mut batch)?;
                    flush(&mut pending, &mut retries)?;
                    batch_deadline = None;
                } else {
                    batch_deadline.get_or_insert(Instant::now() + BATCH_WINDOW);
                }
            }
            Ok(ProducerOutputEvent::ReadError(error)) => {
                capture_failure = Some(record_capture_failure(paths, &mut producer, error)?);
                termination_requested = true;
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => receiver_closed = true,
        }
    }

    producer.terminate_and_wait();
    append_batch(paths, &mut pending, &mut batch)?;
    let status = producer_status.expect("producer has exited");
    let summary = capture_failure
        .as_ref()
        .map(|(_, message)| format!("[monitor] {message}\n"))
        .unwrap_or_else(|| format!("[monitor] producer exited with status {status}\n"));
    append_pending(&paths.pending, &mut pending, summary.as_bytes())?;
    flush(&mut pending, &mut retries)?;

    // Try to wake the owner before reporting the end. Never leave a process
    // behind forever just to wait for a broker. Pending data and delivery
    // IDs survive so the same session and state key can resume safely.
    let final_state = final_job_state(stop_seen, capture_failure.as_ref(), &status);
    let mut end_owed =
        reporter.report_and_wait(final_state.clone(), last_output_at) == ReportOutcome::Unreachable;
    let deadline = Instant::now() + POST_EXIT_RETRY_WINDOW;
    while (end_owed || (retries.can_retry() && !pending.remaining().is_empty()))
        && wait_for_retry(&stop_path, deadline)
    {
        flush(&mut pending, &mut retries)?;
        if end_owed {
            end_owed = reporter.report_and_wait(final_state.clone(), last_output_at)
                == ReportOutcome::Unreachable;
        }
    }
    if !pending.remaining().is_empty() && stop_path.exists() {
        clear_pending(&paths.pending)?;
        log_line(paths, "discarded undelivered output after explicit stop")?;
    } else if !pending.remaining().is_empty() {
        log_line(paths, "delivery paused; output is saved in pending.txt for the next run with this session and state key")?;
    }
    remove_active_stop(paths)?;
    if let Some((kind, message)) = capture_failure {
        return Err(io::Error::new(kind, message));
    }
    log_line(paths, &format!("producer exited with status {status}"))?;
    Ok(())
}

fn record_capture_failure(
    paths: &StatePaths,
    producer: &mut ProducerProcess,
    error: io::Error,
) -> io::Result<(io::ErrorKind, String)> {
    let message = format!("producer stdout capture failed: {error}");
    log_line(paths, &message)?;
    producer.terminate_and_wait();
    Ok((error.kind(), message))
}

fn forward_producer_output<R: Read>(mut reader: R, sender: mpsc::SyncSender<ProducerOutputEvent>) {
    let mut read_buffer = [0_u8; 8 * 1024];
    let mut record = Vec::new();
    loop {
        let read = match reader.read(&mut read_buffer) {
            Ok(0) => break,
            Ok(read) => read,
            Err(error) => {
                if !send_output_record(&sender, &mut record) {
                    return;
                }
                let _ = sender.send(ProducerOutputEvent::ReadError(error));
                return;
            }
        };
        for byte in &read_buffer[..read] {
            record.push(*byte);
            if *byte == b'\n' || record.len() == MAX_DELIVERY_BYTES {
                let end = complete_prefix(&record);
                let suffix = record.split_off(end);
                if sender.send(ProducerOutputEvent::Data(record)).is_err() {
                    return;
                }
                record = suffix;
            }
        }
    }
    let _ = send_output_record(&sender, &mut record);
}

fn send_output_record(
    sender: &mpsc::SyncSender<ProducerOutputEvent>,
    record: &mut Vec<u8>,
) -> bool {
    if !record.is_empty() {
        if !record.ends_with(b"\n") {
            record.push(b'\n');
        }
        return sender
            .send(ProducerOutputEvent::Data(std::mem::take(record)))
            .is_ok();
    }
    true
}

fn append_batch(
    paths: &StatePaths,
    pending: &mut PendingState,
    batch: &mut Vec<u8>,
) -> io::Result<()> {
    if batch.is_empty() {
        return Ok(());
    }
    append_pending(&paths.pending, pending, batch)?;
    batch.clear();
    Ok(())
}

// Keep stop responsive during backoff without re-reading the owner file.
fn wait_for_retry(stop_path: &Path, deadline: Instant) -> bool {
    let retry_at = (Instant::now() + RETRY_INTERVAL).min(deadline);
    while !stop_path.exists() {
        let now = Instant::now();
        if now >= retry_at {
            return now < deadline;
        }
        thread::sleep((retry_at - now).min(CONTROL_POLL_INTERVAL));
    }
    false
}

// A busy producer must not turn every new batch into another attempt to
// contact an unavailable broker. Reset the delay only after an actual ACK.
struct DeliveryRetry {
    next: Option<Instant>,
    delay: Duration,
}

impl DeliveryRetry {
    fn new() -> Self {
        Self {
            next: Some(Instant::now()),
            delay: RETRY_INTERVAL,
        }
    }

    fn can_retry(&self) -> bool {
        self.next.is_some()
    }

    fn failed(&mut self, now: Instant) {
        self.next = Some(now + self.delay);
        self.delay = (self.delay * 2).min(Duration::from_secs(60));
    }
}

fn flush_pending(
    paths: &StatePaths,
    pending: &mut PendingState,
    label: &str,
    instructions: &str,
    session_id: &str,
    if_running: RunningMode,
    retries: &mut DeliveryRetry,
) -> io::Result<()> {
    if pending.remaining().is_empty() || retries.next.is_none_or(|at| Instant::now() < at) {
        return Ok(());
    }
    // Resolve the candidates once: the chunk size has to fit the command line
    // of every one of them, so the choice cannot be made per attempt.
    let locks = lock_candidates();
    if locks.is_empty() {
        // The process environment cannot acquire a missing broker address.
        retries.next = None;
        return log_line(paths, "cannot deliver: restart with the same session, state key and fresh session credentials to resume pending delivery");
    }
    let binaries = flockctl_candidates();
    while !pending.remaining().is_empty() {
        let proposed = if pending.active_len == 0 {
            pending_chunk_end(pending.remaining(), MAX_DELIVERY_BYTES)
        } else {
            pending.active_len
        };
        let delivery_id = pending.delivery_id(paths);
        // A chunk whose command line exceeds the OS limit can never be spawned,
        // so retrying it verbatim wedges the buffer — and with it every later
        // event — forever. Split it instead.
        let fitted = shrink_chunk_to_fit(pending.remaining(), proposed, |chunk| {
            build_delivery_prompt(label, chunk, instructions).is_ok_and(|prompt| {
                delivery_fits_command_line(
                    &locks,
                    &binaries,
                    session_id,
                    &prompt,
                    if_running,
                    &delivery_id,
                )
            })
        });
        let Some(end) = fitted else {
            retries.next = None;
            log_line(
                paths,
                "cannot deliver: no chunk of the buffered output fits the command-line limit",
            )?;
            return Ok(());
        };
        if end != proposed {
            log_line(
                paths,
                &format!(
                    "delivery chunk exceeded the command-line limit; split from {proposed} to {end} bytes"
                ),
            )?;
        }
        if end != pending.active_len {
            pending.active_len = end;
            persist_pending(&paths.pending, pending)?;
        }
        let prompt = build_delivery_prompt(label, &pending.remaining()[..end], instructions)?;
        if !deliver_with_candidates(
            paths,
            session_id,
            &prompt,
            if_running,
            &delivery_id,
            locks.clone(),
            binaries.clone(),
            DELIVERY_TIMEOUT,
        ) {
            if retries.delay == RETRY_INTERVAL {
                log_line(paths, "delivery failed; buffered output will be retried")?;
            }
            retries.failed(Instant::now());
            return Ok(());
        }
        *retries = DeliveryRetry::new();
        acknowledge_pending(&paths.pending, pending)?;
        log_line(paths, "delivered one event batch")?;
    }
    Ok(())
}

fn build_delivery_prompt(label: &str, bytes: &[u8], instructions: &str) -> io::Result<String> {
    let text = String::from_utf8_lossy(bytes).replace('\0', "\u{fffd}");
    let mut prompt = format!(
        "[monitor: {label} | pid {}]\n{}",
        std::process::id(),
        text.trim_end()
    );
    if !instructions.is_empty() {
        prompt.push_str("\n\n");
        prompt.push_str(instructions);
    }
    if prompt.encode_utf16().count() > MAX_PROMPT_CODE_UNITS {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "monitor delivery prompt exceeded its internal size bound",
        ));
    }
    Ok(prompt)
}

/// The delivery argv, built in one place so the size estimate below and the
/// spawn in `deliver_with_candidates` can never drift apart.
fn delivery_args(
    lock: &Path,
    session_id: &str,
    prompt: &str,
    if_running: RunningMode,
    delivery_id: &str,
) -> Vec<OsString> {
    vec![
        OsString::from("--lock-path"),
        lock.as_os_str().to_os_string(),
        OsString::from("--timeout-ms"),
        OsString::from("10000"),
        OsString::from("session"),
        OsString::from("send"),
        OsString::from("--session-id"),
        OsString::from(session_id),
        OsString::from("--prompt"),
        OsString::from(prompt),
        OsString::from("--if-running"),
        OsString::from(if_running.as_str()),
        OsString::from("--delivery-id"),
        OsString::from(delivery_id),
        OsString::from("--from"),
        OsString::from("flock-monitor"),
        OsString::from("--json"),
    ]
}

/// Upper bound on the UTF-16 units one argument costs on the command line the
/// standard library builds for `CreateProcessW`.
///
/// std wraps an argument in quotes, escapes every `"` with a backslash and
/// doubles the backslashes that precede one; charging for the two quotes, the
/// separating space and every `"`/`\` therefore never under-counts.
fn quoted_arg_code_units(arg: &OsStr) -> usize {
    let text = arg.to_string_lossy();
    text.encode_utf16().count() + text.chars().filter(|ch| *ch == '"' || *ch == '\\').count() + 3
}

/// The UTF-16 length of the whole command line, as `CreateProcessW` sees it.
fn command_line_code_units(binary: &OsStr, args: &[OsString]) -> usize {
    args.iter()
        .fold(quoted_arg_code_units(binary), |total, arg| {
            total + quoted_arg_code_units(arg)
        })
}

/// Whether this prompt can actually be spawned for *every* candidate.
///
/// The same chunk is handed to each lock/binary pair in turn, so it has to fit
/// the longest of their command lines; a pair whose command line is over the
/// limit fails inside `CreateProcessW` before flockctl ever runs.
fn delivery_fits_command_line(
    locks: &[PathBuf],
    binaries: &[OsString],
    session_id: &str,
    prompt: &str,
    if_running: RunningMode,
    delivery_id: &str,
) -> bool {
    locks.iter().all(|lock| {
        let args = delivery_args(lock, session_id, prompt, if_running, delivery_id);
        binaries
            .iter()
            .all(|binary| command_line_code_units(binary, &args) <= MAX_COMMAND_LINE_CODE_UNITS)
    })
}

#[allow(clippy::too_many_arguments)]
fn deliver_with_candidates(
    paths: &StatePaths,
    session_id: &str,
    prompt: &str,
    if_running: RunningMode,
    delivery_id: &str,
    locks: Vec<PathBuf>,
    binaries: Vec<OsString>,
    timeout: Duration,
) -> bool {
    for lock in locks {
        for binary in &binaries {
            if stop_requested(paths) {
                return false;
            }
            let mut command = Command::new(binary);
            configure_delivery(&mut command);
            let mut child = match command
                .args(delivery_args(
                    &lock,
                    session_id,
                    prompt,
                    if_running,
                    delivery_id,
                ))
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                Ok(child) => child,
                Err(error) => {
                    // Without this line a spawn that can never succeed (missing
                    // binary, a command line Windows refuses) looks exactly
                    // like a busy broker in watcher.log.
                    let _ = log_line(
                        paths,
                        &format!(
                            "failed to spawn {} for delivery: {error}",
                            binary.to_string_lossy()
                        ),
                    );
                    continue;
                }
            };
            let deadline = Instant::now() + timeout;
            loop {
                if stop_requested(paths) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return false;
                }
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                match child.try_wait() {
                    Ok(Some(status)) if status.success() => return true,
                    Ok(Some(_)) | Err(_) => break,
                    Ok(None) => thread::sleep(DELIVERY_POLL_INTERVAL),
                }
            }
        }
    }
    false
}

/// How often a running job tells the app it still runs, and when it last
/// printed a line. The app judges a job silent from these reports.
const JOB_HEARTBEAT_INTERVAL: Duration = Duration::from_secs(60);
/// How long one `flockctl job report` may take before the next lock is tried.
const JOB_REPORT_TIMEOUT: Duration = Duration::from_secs(8);
/// How long the producer loop waits on one end report.
const JOB_END_REPORT_WAIT: Duration = Duration::from_secs(30);
/// After producer exit, stop scheduling delivery and end-report retries
/// after this long. Unacknowledged output stays on disk for the next run.
const POST_EXIT_RETRY_WINDOW: Duration = Duration::from_secs(10 * 60);
/// The app's bounds for the reported fields (`flockctl job report`).
const MAX_SILENCE_MINUTES: u32 = 24 * 60;
const MAX_JOB_DETAIL_CHARS: usize = 500;
/// App refusals that say nothing about the report itself: a busy or briefly
/// unready app (including `429 Too Many Requests` -> `busy` when concurrent
/// `flockctl` calls saturate the broker's in-flight semaphore). Every other
/// refusal is final for that app instance.
const TRANSIENT_REPORT_REFUSALS: [&str; 6] = [
    "busy",
    "backend_read_failed",
    "internal_error",
    "timed_out",
    "timeout",
    "app_unavailable",
];

/// What the monitor knows about its job before the producer starts.
struct JobSpec {
    /// The run's owner token: unique per run, and stable for its reports.
    job_id: String,
    state_key: String,
    silence_minutes: Option<u32>,
}

/// Everything every report of one job carries.
struct JobIdentity {
    session_id: String,
    job_id: String,
    state_key: String,
    label: String,
    monitor_pid: u32,
    producer_pid: u32,
    /// Seconds since the epoch.
    started_at: u64,
    silence_minutes: Option<u32>,
    log_path: PathBuf,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum JobState {
    Running,
    Exited { code: Option<u32>, detail: String },
    Stopped,
    Failed(String),
}

impl JobState {
    fn wire_name(&self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Exited { .. } => "exited",
            Self::Stopped => "stopped",
            Self::Failed(_) => "failed",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ReportOutcome {
    /// The app recorded it.
    Recorded,
    /// The app refused it for good (or there is no app to tell): stop reporting.
    Refused,
    /// The app could not be reached, or was not ready; try again later.
    Unreachable,
}

fn epoch_seconds(time: SystemTime) -> u64 {
    time.duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// How the job ended, from what the producer loop saw.
fn final_job_state(
    stop_seen: bool,
    capture_failure: Option<&(io::ErrorKind, String)>,
    status: &std::process::ExitStatus,
) -> JobState {
    if let Some((_, message)) = capture_failure {
        return JobState::Failed(message.clone());
    }
    if stop_seen {
        return JobState::Stopped;
    }
    JobState::Exited {
        // Windows exit codes are 32-bit unsigned values that std hands back
        // as `i32`; the cast restores them. A Unix signal has no code.
        code: status.code().map(|code| code as u32),
        detail: format!("producer exited with status {status}"),
    }
}

/// A detail as the app accepts it: one trimmed line of at most 500 characters.
fn job_detail(text: &str) -> Option<String> {
    let line = text
        .split(['\r', '\n'])
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let line = line.chars().take(MAX_JOB_DETAIL_CHARS).collect::<String>();
    (!line.is_empty()).then_some(line)
}

/// `--name=value`: the value can never be read as another flag, whatever it
/// starts with.
fn flag_arg(name: &str, value: impl AsRef<OsStr>) -> OsString {
    let mut arg = OsString::from(format!("--{name}="));
    arg.push(value);
    arg
}

/// The `flockctl job report` argv, built in one place so the contract test
/// below checks exactly what is run.
fn job_report_args(
    lock: &Path,
    identity: &JobIdentity,
    state: &JobState,
    last_output_at: Option<u64>,
) -> Vec<OsString> {
    let mut args = vec![
        flag_arg("lock-path", lock),
        flag_arg("timeout-ms", "5000"),
        OsString::from("job"),
        OsString::from("report"),
        flag_arg("session-id", &identity.session_id),
        flag_arg("job-id", &identity.job_id),
        flag_arg("state-key", &identity.state_key),
        flag_arg("label", &identity.label),
        flag_arg("state", state.wire_name()),
        flag_arg("monitor-pid", identity.monitor_pid.to_string()),
        flag_arg("producer-pid", identity.producer_pid.to_string()),
        flag_arg("started-at", identity.started_at.to_string()),
    ];
    if let Some(at) = last_output_at {
        args.push(flag_arg("last-output-at", at.to_string()));
    }
    if let Some(minutes) = identity.silence_minutes {
        args.push(flag_arg("silence-minutes", minutes.to_string()));
    }
    let detail = match state {
        JobState::Exited { code, detail } => {
            if let Some(code) = code {
                args.push(flag_arg("exit-code", code.to_string()));
            }
            job_detail(detail)
        }
        JobState::Failed(message) => job_detail(message),
        JobState::Running | JobState::Stopped => None,
    };
    if let Some(detail) = detail {
        args.push(flag_arg("detail", detail));
    }
    if !identity.log_path.as_os_str().is_empty() {
        args.push(flag_arg("log-path", &identity.log_path));
    }
    args.push(OsString::from("--json"));
    args
}

fn is_transient_report_refusal(stderr: &str) -> bool {
    let trimmed = stderr.trim_start();
    TRANSIENT_REPORT_REFUSALS
        .iter()
        .any(|code| trimmed.starts_with(&format!("{code}:")))
}

/// Sends one report. Each lock is tried with the first `flockctl` that can be
/// started: the binaries are one CLI under several names, so the first one
/// that runs speaks for all of them, and a refusal from an older copy further
/// down the list must not end the reporting of a job the app would record.
fn send_job_report(
    identity: &JobIdentity,
    state: &JobState,
    last_output_at: Option<u64>,
) -> ReportOutcome {
    let locks = lock_candidates();
    if locks.is_empty() {
        // Not started from a Flock session: there is no app to tell.
        return ReportOutcome::Refused;
    }
    let binaries = flockctl_candidates();
    let mut saw_refusal = false;
    for lock in &locks {
        for binary in &binaries {
            let mut command = Command::new(binary);
            configure_delivery(&mut command);
            let Ok(mut child) = command
                .args(job_report_args(lock, identity, state, last_output_at))
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                .spawn()
            else {
                continue;
            };
            let deadline = Instant::now() + JOB_REPORT_TIMEOUT;
            let status = loop {
                match child.try_wait() {
                    Ok(Some(status)) => break Some(status),
                    Ok(None) if Instant::now() < deadline => thread::sleep(DELIVERY_POLL_INTERVAL),
                    _ => {
                        let _ = child.kill();
                        let _ = child.wait();
                        break None;
                    }
                }
            };
            let mut stderr = String::new();
            if let Some(mut pipe) = child.stderr.take() {
                let _ = pipe.read_to_string(&mut stderr);
            }
            match status.and_then(|status| status.code()) {
                Some(0) => return ReportOutcome::Recorded,
                Some(1) if !is_transient_report_refusal(&stderr) => {
                    // Another lock in the folder (for example, the real app
                    // alongside an isolated QA instance) may own this session,
                    // so keep trying remaining locks before giving up.
                    saw_refusal = true;
                    break;
                }
                _ => break,
            }
        }
    }
    if saw_refusal {
        ReportOutcome::Refused
    } else {
        ReportOutcome::Unreachable
    }
}

struct ReportRequest {
    state: JobState,
    last_output_at: Option<u64>,
    answer: Option<mpsc::Sender<ReportOutcome>>,
}

/// Reports a job to the app from a thread of its own, so a slow or absent app
/// never holds up the producer's output or its stop.
struct JobReporter {
    requests: Option<mpsc::SyncSender<ReportRequest>>,
    refused: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

impl JobReporter {
    fn start(paths: &StatePaths, identity: JobIdentity) -> Self {
        let refused = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        // One waiting request at most: a heartbeat that finds one already
        // waiting is dropped, since the next one carries newer facts.
        let (sender, receiver) = mpsc::sync_channel::<ReportRequest>(1);
        let paths = paths.clone();
        let worker_refused = std::sync::Arc::clone(&refused);
        let spawned = thread::Builder::new()
            .name("flock-monitor-job-report".into())
            .spawn(move || run_job_reporter(&paths, &identity, &receiver, &worker_refused));
        Self {
            requests: spawned.is_ok().then_some(sender),
            refused,
        }
    }

    fn is_refused(&self) -> bool {
        self.refused.load(Ordering::Relaxed)
    }

    /// Queues a report without waiting for it.
    fn heartbeat(&self, state: JobState, last_output_at: Option<u64>) {
        if self.is_refused() {
            return;
        }
        if let Some(requests) = &self.requests {
            let _ = requests.try_send(ReportRequest {
                state,
                last_output_at,
                answer: None,
            });
        }
    }

    /// Sends a report and waits, bounded, for what became of it.
    fn report_and_wait(&self, state: JobState, last_output_at: Option<u64>) -> ReportOutcome {
        if self.is_refused() {
            return ReportOutcome::Refused;
        }
        let Some(requests) = &self.requests else {
            return ReportOutcome::Refused;
        };
        let (answer, outcome) = mpsc::channel();
        if requests
            .send(ReportRequest {
                state,
                last_output_at,
                answer: Some(answer),
            })
            .is_err()
        {
            return ReportOutcome::Unreachable;
        }
        outcome
            .recv_timeout(JOB_END_REPORT_WAIT)
            .unwrap_or(ReportOutcome::Unreachable)
    }
}

fn run_job_reporter(
    paths: &StatePaths,
    identity: &JobIdentity,
    requests: &mpsc::Receiver<ReportRequest>,
    refused: &std::sync::atomic::AtomicBool,
) {
    let mut reachable = true;
    while let Ok(request) = requests.recv() {
        let outcome = if refused.load(Ordering::Relaxed) {
            ReportOutcome::Refused
        } else {
            send_job_report(identity, &request.state, request.last_output_at)
        };
        match outcome {
            ReportOutcome::Refused if !refused.swap(true, Ordering::Relaxed) => {
                let _ = log_line(
                    paths,
                    "the app refused a report about this job (or there is no app to tell); \
                     it will not be shown as running there",
                );
            }
            ReportOutcome::Unreachable if reachable => {
                reachable = false;
                let _ = log_line(paths, "could not report the job to the app; will retry");
            }
            ReportOutcome::Recorded if !reachable => {
                reachable = true;
                let _ = log_line(paths, "reporting the job to the app again");
            }
            _ => {}
        }
        if let Some(answer) = request.answer {
            let _ = answer.send(outcome);
        }
    }
}

fn lock_candidates() -> Vec<PathBuf> {
    let Some(explicit) = ["FLOCKCTL_LOCK", "DISTILLCTL_LOCK"]
        .into_iter()
        .filter_map(env::var_os)
        .find(|value| !value.is_empty())
        .map(PathBuf::from)
    else {
        return Vec::new();
    };
    if env::var_os("FLOCK_SESSION_TOKEN").is_some()
        || env::var_os("FLOCK_AGENT_SHELL").is_some()
        || explicit
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with("agent-"))
    {
        return agent_lock(&explicit, env::var_os("FLOCK_SESSION_TOKEN").as_deref());
    }
    lock_candidates_for(&explicit)
}

fn agent_lock(explicit: &Path, proof: Option<&OsStr>) -> Vec<PathBuf> {
    if proof.is_some_and(|token| !token.is_empty())
        && explicit
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with("agent-"))
    {
        return vec![explicit.to_owned()];
    }
    Vec::new()
}

fn lock_candidates_for(explicit: &Path) -> Vec<PathBuf> {
    let mut candidates = vec![explicit.to_path_buf()];
    if let Some(parent) = explicit.parent() {
        let mut siblings = fs::read_dir(parent)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name.starts_with("control-") && name.ends_with(".json") {
                    let modified = entry
                        .metadata()
                        .ok()?
                        .modified()
                        .ok()
                        .unwrap_or(SystemTime::UNIX_EPOCH);
                    Some((modified, entry.path()))
                } else {
                    None
                }
            })
            .collect::<Vec<_>>();
        siblings.sort_by_key(|(modified, _)| std::cmp::Reverse(*modified));
        // Drop the explicit lock before taking, not after: it is already the
        // first candidate, and read_dir hands it back among the siblings. On a
        // filesystem where the whole directory shares one mtime the sort keeps
        // read_dir's order, so the explicit entry can fall inside the window
        // and cost the list one real candidate.
        for (_, sibling) in siblings
            .into_iter()
            .filter(|(_, sibling)| sibling != explicit)
            .take(MAX_LOCK_CANDIDATES.saturating_sub(1))
        {
            candidates.push(sibling);
        }
    }
    candidates
}

fn flockctl_candidates() -> Vec<OsString> {
    let mut candidates = flockctl_candidates_from(
        env::var_os(FLOCKCTL_BIN_ENV),
        env::var_os(LEGACY_FLOCKCTL_BIN_ENV),
    );
    if env::var_os("FLOCK_SESSION_TOKEN").is_some() || env::var_os("FLOCK_AGENT_SHELL").is_some() {
        // Never retry a failed authenticated call with an older binary.
        candidates.truncate(1);
    }
    candidates
}

/// The binaries a delivery is tried with, in order: the app's override, the
/// override an app that shipped as Distill exported, `flockctl` on PATH, then
/// the name the CLI shipped under as Distill. Empty values and duplicates
/// add nothing.
fn flockctl_candidates_from(explicit: Option<OsString>, legacy: Option<OsString>) -> Vec<OsString> {
    let on_path = [FLOCKCTL_BIN_NAME, LEGACY_FLOCKCTL_BIN_NAME].map(|name| {
        OsString::from(if cfg!(windows) {
            format!("{name}.exe")
        } else {
            name.to_owned()
        })
    });
    let mut candidates: Vec<OsString> = Vec::new();
    for candidate in explicit.into_iter().chain(legacy).chain(on_path) {
        if !candidate.is_empty() && !candidates.contains(&candidate) {
            candidates.push(candidate);
        }
    }
    candidates
}

/// The longest prefix of `pending[..active_len]` that `fits`, found by halving.
///
/// Each candidate length still goes through `pending_chunk_end`, so a split
/// lands on a record boundary and never inside a UTF-8 sequence. `None` means
/// nothing at all fits, which the caller must treat as undeliverable rather
/// than as something to retry.
fn shrink_chunk_to_fit(
    pending: &[u8],
    active_len: usize,
    mut fits: impl FnMut(&[u8]) -> bool,
) -> Option<usize> {
    let mut len = active_len;
    loop {
        if fits(&pending[..len]) {
            return Some(len);
        }
        let reduced = len / 2;
        if reduced == 0 {
            return None;
        }
        len = pending_chunk_end(pending, reduced);
    }
}

/// Even after invalid input, a partial final scalar may finish on the next read.
fn complete_prefix(bytes: &[u8]) -> usize {
    let Some(start) = bytes.iter().rposition(|b| b & 0xc0 != 0x80) else {
        return bytes.len();
    };
    if std::str::from_utf8(&bytes[start..]).is_err_and(|e| e.error_len().is_none()) {
        return start;
    }
    bytes.len()
}

fn pending_chunk_end(pending: &[u8], limit: usize) -> usize {
    if pending.len() <= limit {
        return pending.len();
    }
    let hard_end = complete_prefix(&pending[..limit]);
    let end = pending[..hard_end]
        .iter()
        .rposition(|byte| *byte == b'\n')
        .map(|index| index + 1)
        .unwrap_or(hard_end);
    end.max(1)
}

fn read_cursor(path: &Path) -> io::Result<String> {
    let mut cursor = String::new();
    File::open(path)?.take(1024).read_to_string(&mut cursor)?;
    if cursor.len() == 1024 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid pending cursor",
        ));
    }
    Ok(cursor)
}

fn read_pending(path: &Path) -> io::Result<PendingState> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(PendingState::empty()),
        Err(error) => return Err(error),
    };
    let file_len = usize::try_from(file.metadata()?.len())
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "pending file too large"))?;
    if file_len == 0 {
        return Ok(PendingState::empty());
    }
    let mut contents = Vec::new();
    file.take(512).read_to_end(&mut contents)?;
    if !contents.starts_with(PENDING_HEADER_PREFIX.as_bytes()) {
        // Pre-V1 output has no persistent generation to bind a cursor to.
        let mut pending = PendingState {
            payload_len: file_len,
            ..PendingState::empty()
        };
        rewrite_payload(path, &mut pending, &[])?;
        pending.fill_window(path)?;
        return Ok(pending);
    }
    let header_end = contents
        .iter()
        .position(|byte| *byte == b'\n')
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid pending header"))?;
    let header = std::str::from_utf8(&contents[PENDING_HEADER_PREFIX.len()..header_end])
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "invalid pending header"))?;
    let (generation, length) = header
        .split_once(' ')
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid pending header"))?;
    let number = |value: &str| {
        value
            .parse::<usize>()
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "invalid pending length"))
    };
    let (payload_start, active_len, legacy) = match length.strip_prefix("cursor:") {
        Some(origin) => (number(origin)?, 0, false),
        None => (0, number(length)?, true),
    };
    if generation.is_empty()
        || active_len > MAX_DELIVERY_BYTES
        || active_len > file_len - header_end - 1
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid pending delivery state",
        ));
    }
    let generation = generation.to_owned();
    let mut pending = PendingState {
        payload_generation: generation.clone(),
        payload_start,
        generation,
        active_len,
        offset: 0,
        header_len: header_end + 1,
        payload_len: file_len - header_end - 1,
        bytes: Vec::new(),
    };
    let invalid = || io::Error::new(io::ErrorKind::InvalidData, "invalid pending cursor");
    let cursor = match read_cursor(&path.with_extension("cursor")) {
        Ok(cursor) => cursor,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            if !legacy {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "pending output is missing its delivery cursor",
                ));
            }
            rewrite_payload(path, &mut pending, &[])?;
            pending.fill_window(path)?;
            return Ok(pending);
        }
        Err(error) => return Err(error),
    };
    let fields = cursor.split_whitespace().collect::<Vec<_>>();
    let [payload, generation, offset, active_len] = fields.as_slice() else {
        return Err(invalid());
    };
    if *payload != pending.payload_generation {
        // Only a legacy file can predate (and be independent of) a cursor.
        if !legacy {
            return Err(invalid());
        }
    } else {
        let position = offset.parse::<usize>().map_err(|_| invalid())?;
        pending.offset = position.checked_sub(payload_start).ok_or_else(invalid)?;
        pending.active_len = active_len.parse().map_err(|_| invalid())?;
        // A new queue has no selected chunk until its first delivery.
        if (position == 0) != (payload == generation)
            || pending.offset >= pending.payload_len
            || (position != 0 && pending.active_len == 0)
            || pending.active_len > MAX_DELIVERY_BYTES
            || pending.active_len > pending.unread_len()
        {
            return Err(invalid());
        }
        pending.generation = (*generation).to_owned();
    }
    if legacy {
        rewrite_payload(path, &mut pending, &[])?;
    }
    pending.fill_window(path)?;
    Ok(pending)
}

fn acknowledge_pending(path: &Path, pending: &mut PendingState) -> io::Result<()> {
    pending.offset += pending.active_len;
    if pending.unread_len() == 0 {
        clear_pending(path)?;
        *pending = PendingState::empty();
        return Ok(());
    }
    pending.bytes.drain(..pending.active_len);
    if pending.bytes.len() <= MAX_DELIVERY_BYTES {
        pending.fill_window(path)?;
    }
    pending.generation = next_pending_generation();
    // Checkpoint the next chunk with this ACK, before its first attempt.
    pending.active_len = pending_chunk_end(pending.remaining(), MAX_DELIVERY_BYTES);
    persist_pending(path, pending)
}

fn clear_pending(path: &Path) -> io::Result<()> {
    // Remove the payload first so a crash cannot replay the entire queue.
    for file in [path.to_owned(), path.with_extension("cursor")] {
        match fs::remove_file(file) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

fn persist_pending(path: &Path, pending: &PendingState) -> io::Result<()> {
    let position = pending
        .payload_start
        .checked_add(pending.offset)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "pending position overflow"))?;
    let cursor = format!(
        "{} {} {position} {}\n",
        pending.payload_generation, pending.generation, pending.active_len
    );
    atomic_write(&path.with_extension("cursor"), cursor.as_bytes())
}

// Migration and compaction stream directly between files. Only the next
// delivery needs to be resident, even after a long broker outage.
fn rewrite_payload(path: &Path, pending: &mut PendingState, data: &[u8]) -> io::Result<()> {
    let start = pending
        .payload_start
        .checked_add(pending.offset)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "pending position overflow"))?;
    if start == 0 {
        // A crash may leave a cursor with no file, never a payload without a cursor.
        persist_pending(path, pending)?;
    }
    // A legacy reader must refuse the tagged length rather than replay the queue.
    let header = format!(
        "{PENDING_HEADER_PREFIX}{} cursor:{start}\n",
        pending.payload_generation
    );
    let unread = pending.unread_len();
    atomic_replace(
        path,
        |file| {
            file.write_all(header.as_bytes())?;
            if unread != 0 {
                let mut old = File::open(path)?;
                old.seek(SeekFrom::Start(
                    (pending.header_len + pending.offset) as u64,
                ))?;
                if io::copy(&mut old.take(unread as u64), file)? != unread as u64 {
                    return Err(io::Error::new(
                        io::ErrorKind::UnexpectedEof,
                        "pending file truncated",
                    ));
                }
            }
            file.write_all(data)
        },
        replace_file_atomically,
    )?;
    pending.header_len = header.len();
    pending.payload_start = start;
    pending.offset = 0;
    pending.payload_len = unread;
    Ok(())
}

fn append_pending(path: &Path, pending: &mut PendingState, data: &[u8]) -> io::Result<()> {
    if data.is_empty() {
        return Ok(());
    }
    // Compact only when at least as much was acknowledged as we need to copy.
    if pending.offset >= pending.unread_len() {
        rewrite_payload(path, pending, data)?;
    } else {
        let mut file = OpenOptions::new().append(true).open(path)?;
        file.write_all(data)?;
        file.sync_data()?;
    }
    if pending.bytes.len() == pending.unread_len() {
        let keep = data.len().min(PENDING_WINDOW - pending.bytes.len());
        pending.bytes.extend_from_slice(&data[..keep]);
    }
    pending.payload_len += data.len();
    Ok(())
}

fn atomic_write(path: &Path, data: &[u8]) -> io::Result<()> {
    atomic_write_with(path, data, replace_file_atomically)
}

fn atomic_write_with(
    path: &Path,
    data: &[u8],
    replace: impl FnOnce(&Path, &Path) -> io::Result<()>,
) -> io::Result<()> {
    atomic_replace(path, |file| file.write_all(data), replace)
}

fn atomic_replace(
    path: &Path,
    write: impl FnOnce(&mut File) -> io::Result<()>,
    replace: impl FnOnce(&Path, &Path) -> io::Result<()>,
) -> io::Result<()> {
    let temporary = path.with_extension(format!("tmp.{}", std::process::id()));
    let mut file = OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .open(&temporary)?;
    let result = write(&mut file).and_then(|()| file.sync_all());
    drop(file);

    if let Err(error) = result.and_then(|()| replace(&temporary, path)) {
        let _ = fs::remove_file(&temporary);
        return Err(error);
    }

    #[cfg(unix)]
    if let Some(parent) = path.parent() {
        File::open(parent)?.sync_all()?;
    }
    Ok(())
}

#[cfg(unix)]
fn replace_file_atomically(source: &Path, destination: &Path) -> io::Result<()> {
    fs::rename(source, destination)
}

#[cfg(windows)]
fn replace_file_atomically(source: &Path, destination: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };

    let source = source
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let destination = destination
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect::<Vec<_>>();
    let result = unsafe {
        MoveFileExW(
            source.as_ptr(),
            destination.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if result == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

fn log_line(paths: &StatePaths, message: &str) -> io::Result<()> {
    writeln!(
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&paths.log)?,
        "{message}"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_atomic_replace_preserves_pending_output() {
        let root = env::temp_dir().join(format!(
            "flock-monitor-atomic-write-test-{}",
            std::process::id()
        ));
        fs::create_dir_all(&root).unwrap();
        let pending = root.join("pending");
        fs::write(&pending, b"still pending").unwrap();

        let error = atomic_write_with(&pending, b"replacement", |_, _| {
            Err(io::Error::other("injected replacement failure"))
        })
        .unwrap_err();

        assert_eq!(error.kind(), io::ErrorKind::Other);
        assert_eq!(fs::read(&pending).unwrap(), b"still pending");
        assert!(!pending
            .with_extension(format!("tmp.{}", std::process::id()))
            .exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn cursor_backed_output_is_refused_on_downgrade() {
        let base = temp_state_base("downgrade");
        let path = base.join("pending.txt");
        // A V1 reader treats any unknown prefix as raw output. It must
        // recognize the prefix but refuse the length before sending a byte.
        for original in [
            &b""[..],
            b"first\nnext\n",
            b"DISTILL_MONITOR_PENDING_V1 old 6\nfirst\nnext\n",
        ] {
            fs::write(&path, original).unwrap();
            let mut pending = read_pending(&path).unwrap();
            if original.is_empty() {
                append_pending(&path, &mut pending, b"first\nnext\n").unwrap();
            }
            pending.active_len = 6;
            persist_pending(&path, &pending).unwrap();
            acknowledge_pending(&path, &mut pending).unwrap();
            let saved = fs::read_to_string(&path).unwrap();
            let header = saved
                .lines()
                .next()
                .unwrap()
                .strip_prefix(PENDING_HEADER_PREFIX)
                .unwrap();
            assert!(header.split_once(' ').unwrap().1.parse::<usize>().is_err());
            assert_eq!(read_pending(&path).unwrap().remaining(), b"next\n");
            clear_pending(&path).unwrap();
        }
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn cursor_loss_or_mismatch_must_not_replay_acked_output() {
        let base = temp_state_base("lost-cursor");
        let path = base.join("pending.txt");
        let cursor = path.with_extension("cursor");
        let mut pending = PendingState::empty();
        append_pending(&path, &mut pending, b"first\nnext\n").unwrap();
        pending.active_len = 6;
        persist_pending(&path, &pending).unwrap();
        acknowledge_pending(&path, &mut pending).unwrap();
        fs::remove_file(&cursor).unwrap();
        assert!(matches!(read_pending(&path), Err(e) if e.kind() == io::ErrorKind::InvalidData));
        fs::write(&cursor, "other another 6 5\n").unwrap();
        assert!(matches!(read_pending(&path), Err(e) if e.kind() == io::ErrorKind::InvalidData));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn backlog_only_keeps_the_next_delivery_in_memory() {
        let base = temp_state_base("large-backlog");
        let path = base.join("pending.txt");
        let mut pending = PendingState::empty();
        let data = vec![b'x'; MAX_DELIVERY_BYTES];
        for _ in 0..12 {
            append_pending(&path, &mut pending, &data).unwrap();
        }
        let bytes_after_append = pending.bytes.capacity();
        let mut pending = read_pending(&path).unwrap();
        let bytes_after_restart = pending.bytes.capacity();
        for _ in 0..8 {
            assert_eq!(&pending.remaining()[..MAX_DELIVERY_BYTES], data);
            pending.active_len = MAX_DELIVERY_BYTES;
            persist_pending(&path, &pending).unwrap();
            acknowledge_pending(&path, &mut pending).unwrap();
        }
        let in_flight = pending.generation.clone();
        append_pending(&path, &mut pending, b"last\n").unwrap();
        let mut pending = read_pending(&path).unwrap();
        assert_eq!(pending.generation, in_flight);
        for _ in 0..4 {
            assert_eq!(&pending.remaining()[..pending.active_len], data);
            acknowledge_pending(&path, &mut pending).unwrap();
        }
        assert_eq!(pending.remaining(), b"last\n");
        acknowledge_pending(&path, &mut pending).unwrap();
        assert!(!path.exists());
        fs::remove_dir_all(base).unwrap();
        assert!(
            bytes_after_append <= 4 * MAX_DELIVERY_BYTES,
            "{bytes_after_append}"
        );
        assert!(
            bytes_after_restart <= 4 * MAX_DELIVERY_BYTES,
            "{bytes_after_restart}"
        );
    }

    #[test]
    fn a_line_queue_does_not_reserve_a_full_batch_for_every_short_line() {
        let (tx, rx) = mpsc::sync_channel(32);
        forward_producer_output("ok\n".repeat(32).as_bytes(), tx);
        let reserved: usize = rx
            .into_iter()
            .map(|event| match event {
                ProducerOutputEvent::Data(bytes) => bytes.capacity(),
                ProducerOutputEvent::ReadError(e) => panic!("{e}"),
            })
            .sum();
        assert!(reserved < MAX_DELIVERY_BYTES, "{reserved}");
    }

    #[test]
    fn acknowledging_chunks_does_not_rewrite_the_backlog() {
        let base = temp_state_base("chunk-writes");
        let path = base.join("pending.txt");
        let mut pending = PendingState::empty();
        let batch = vec![b'x'; MAX_DELIVERY_BYTES];
        for _ in 0..6 {
            append_pending(&path, &mut pending, &batch).unwrap();
        }
        let original = fs::read(&path).unwrap();
        for _ in 0..5 {
            pending.active_len = MAX_DELIVERY_BYTES;
            persist_pending(&path, &pending).unwrap();
            acknowledge_pending(&path, &mut pending).unwrap();
        }
        let after = fs::read(&path).unwrap();
        fs::remove_dir_all(base).unwrap();
        assert_eq!(
            after.len(),
            original.len(),
            "payload size changed during delivery"
        );
        assert!(after == original, "delivery must only checkpoint progress");
    }

    #[test]
    fn restart_and_compaction_keep_the_in_flight_chunk_and_its_id() {
        let base = temp_state_base("resume");
        let path = base.join("pending.txt");
        fs::write(&path, b"DISTILL_MONITOR_PENDING_V1 first 6\nfirst\nnext\n").unwrap();
        let mut pending = read_pending(&path).unwrap();
        let cursor = path.with_extension("cursor");
        let initial = fs::read(&cursor).unwrap();
        acknowledge_pending(&path, &mut pending).unwrap();
        let id = pending.generation.clone();
        assert_ne!(id, "first");
        let mut pending = read_pending(&path).unwrap();
        assert_eq!(pending.generation, id);
        assert_eq!(pending.active_len, 5);
        assert_eq!(pending.remaining(), b"next\n");

        // Delivery of "next" fails. The same cursor must work immediately
        // before and after the atomic replacement that compacts the payload.
        let before = fs::read(&cursor).unwrap();
        append_pending(&path, &mut pending, b"later\n").unwrap();
        assert_eq!(pending.offset, 0);
        assert_eq!(fs::read(&cursor).unwrap(), before);
        // A stale checkpoint from before the retained tail must not replay it.
        fs::write(&cursor, initial).unwrap();
        assert!(matches!(read_pending(&path), Err(e) if e.kind() == io::ErrorKind::InvalidData));
        fs::write(&cursor, before).unwrap();
        let mut pending = read_pending(&path).unwrap();
        assert_eq!(pending.generation, id);
        assert_eq!(pending.active_len, 5);
        assert_eq!(pending.remaining(), b"next\nlater\n");
        acknowledge_pending(&path, &mut pending).unwrap();
        let mut pending = read_pending(&path).unwrap();
        assert_ne!(pending.generation, id);
        assert_eq!(pending.remaining(), b"later\n");
        acknowledge_pending(&path, &mut pending).unwrap();
        assert!(!path.exists() && !cursor.exists());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_headerless_backlog_gains_a_stable_id_before_any_delivery() {
        let base = temp_state_base("no-header");
        let path = base.join("pending.txt");
        fs::write(&path, b"event\n").unwrap();
        let mut pending = read_pending(&path).unwrap();
        pending.active_len = pending.remaining().len();
        persist_pending(&path, &pending).unwrap();
        append_pending(&path, &mut pending, b"later\n").unwrap();
        let retry = read_pending(&path).unwrap();
        assert_eq!(retry.generation, pending.generation);
        assert_eq!(retry.active_len, 6);
        assert_eq!(retry.remaining(), b"event\nlater\n");
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn invalid_cursor_bounds_and_generations_are_refused() {
        let base = temp_state_base("invalid-cursor");
        let path = base.join("pending.txt");
        let payload = b"DISTILL_MONITOR_PENDING_V1 first 6\nhello\n";
        fs::write(&path, payload).unwrap();
        for cursor in [
            "",
            "partial",
            "first first 1 1",
            "first second 0 1",
            "first second 1 0",
            "first second 6 1",
            "first second 2 5",
            "first second 7 0",
        ] {
            fs::write(path.with_extension("cursor"), cursor).unwrap();
            assert!(
                matches!(read_pending(&path), Err(e) if e.kind() == io::ErrorKind::InvalidData)
            );
            assert_eq!(fs::read(&path).unwrap(), payload);
        }
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_failed_checkpoint_retries_the_same_id_instead_of_skipping_the_chunk() {
        let base = temp_state_base("failed-checkpoint");
        let path = base.join("pending.txt");
        let mut pending = PendingState::empty();
        append_pending(&path, &mut pending, b"first\nsecond\n").unwrap();
        pending.active_len = 6;
        persist_pending(&path, &pending).unwrap();
        let id = pending.generation.clone();
        // Prevent the next atomic replacement from creating its staging file.
        fs::create_dir(path.with_extension(format!("tmp.{}", std::process::id()))).unwrap();
        assert!(acknowledge_pending(&path, &mut pending).is_err());
        let retry = read_pending(&path).unwrap();
        assert_eq!(retry.generation, id);
        assert_eq!(retry.active_len, 6);
        assert_eq!(retry.remaining(), b"first\nsecond\n");
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn pending_delivery_id_survives_restart_and_rotates_after_ack() {
        let key = format!(
            "pending-id-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let paths = StatePaths::for_key(&key, "test-session");
        ensure_private_directory(&paths.root).unwrap();
        let mut pending = PendingState::empty();
        append_pending(&paths.pending, &mut pending, b"same event\n").unwrap();
        pending.active_len = pending.bytes.len();
        persist_pending(&paths.pending, &pending).unwrap();
        let first_id = pending.delivery_id(&paths);

        let mut restarted = read_pending(&paths.pending).unwrap();
        assert_eq!(restarted.delivery_id(&paths), first_id);
        assert_eq!(restarted.active_len, restarted.bytes.len());

        acknowledge_pending(&paths.pending, &mut restarted).unwrap();
        append_pending(&paths.pending, &mut restarted, b"same event\n").unwrap();
        restarted.active_len = restarted.bytes.len();
        persist_pending(&paths.pending, &restarted).unwrap();

        assert_ne!(restarted.delivery_id(&paths), first_id);
        fs::remove_dir_all(paths.root).unwrap();
    }

    #[test]
    fn chunk_never_exceeds_limit_for_a_long_line() {
        let input = vec![b'x'; MAX_DELIVERY_BYTES + 10_000];
        assert_eq!(
            pending_chunk_end(&input, MAX_DELIVERY_BYTES),
            MAX_DELIVERY_BYTES
        );
    }

    /// The lock and binary a real delivery would use, at a length that is
    /// realistic for an installed app (long user name, versioned install dir).
    fn delivery_candidates() -> (Vec<PathBuf>, Vec<OsString>) {
        (
            vec![PathBuf::from(
                "C:\\Users\\a-fairly-long-user-name\\AppData\\Local\\Flock\\control-0123456789abcdef.json",
            )],
            vec![OsString::from(
                "C:\\Program Files\\Flock\\resources\\flockctl.exe",
            )],
        )
    }

    fn fits(chunk: &[u8], instructions: &str) -> bool {
        let (locks, binaries) = delivery_candidates();
        build_delivery_prompt("build", chunk, instructions).is_ok_and(|prompt| {
            delivery_fits_command_line(
                &locks,
                &binaries,
                "11111111-2222-3333-4444-555555555555",
                &prompt,
                RunningMode::Queue,
                "distill-monitor-0123456789abcdef-4242-1757000000000000000-7",
            )
        })
    }

    #[test]
    fn the_first_chunk_of_a_huge_burst_can_actually_be_spawned() {
        // A compiler dumping 1 MB of warnings in one batch window: the first
        // chunk the buffer hands out must be deliverable, or nothing ever is.
        let mut burst = Vec::new();
        while burst.len() < 1_000_000 {
            burst.extend_from_slice(b"warning: unused variable `x` in a moderately long line\n");
        }
        let end = pending_chunk_end(&burst, MAX_DELIVERY_BYTES);
        assert!(
            fits(&burst[..end], ""),
            "a {end}-byte chunk must fit the command line"
        );
        // Also with the largest instructions the CLI accepts.
        let instructions = "i".repeat(MAX_INSTRUCTIONS_CODE_UNITS);
        assert!(
            fits(&burst[..end], &instructions),
            "a {end}-byte chunk must fit alongside 4k of instructions"
        );
    }

    #[test]
    fn a_chunk_windows_would_refuse_is_reported_as_not_fitting() {
        let (locks, binaries) = delivery_candidates();
        let oversized = "x".repeat(MAX_COMMAND_LINE_CODE_UNITS + 1);
        assert!(!delivery_fits_command_line(
            &locks,
            &binaries,
            "session",
            &oversized,
            RunningMode::Steer,
            "delivery",
        ));
        assert!(delivery_fits_command_line(
            &locks,
            &binaries,
            "session",
            "a short line of output",
            RunningMode::Steer,
            "delivery",
        ));
    }

    #[test]
    fn escaped_characters_are_charged_against_the_command_line_budget() {
        // Every `"` costs two UTF-16 units once std escapes it, so a chunk of
        // quotes half the size of the limit still does not fit.
        let quotes = vec![b'"'; MAX_COMMAND_LINE_CODE_UNITS * 2 / 3];
        assert!(!fits(&quotes, ""));
        assert!(
            quoted_arg_code_units(OsStr::new("\"\\")) > quoted_arg_code_units(OsStr::new("ab"))
        );
    }

    #[test]
    fn an_unspawnable_chunk_is_split_instead_of_retried_verbatim() {
        let quotes = vec![b'"'; 20_000];
        let start = pending_chunk_end(&quotes, MAX_DELIVERY_BYTES);
        assert_eq!(start, 20_000, "the whole buffer is the first chunk");
        assert!(!fits(&quotes[..start], ""), "and it cannot be spawned");

        let fitted = shrink_chunk_to_fit(&quotes, start, |chunk| fits(chunk, "")).unwrap();
        assert!(fitted < start, "the chunk must shrink, not repeat");
        assert!(fitted > 0, "and must still carry output forward");
        assert!(fits(&quotes[..fitted], ""));
    }

    #[test]
    fn a_chunk_that_can_never_fit_is_reported_rather_than_shrunk_forever() {
        let bytes = vec![b'x'; 64];
        assert!(shrink_chunk_to_fit(&bytes, bytes.len(), |_| false).is_none());
    }

    #[test]
    fn audit_f1_regression() {
        let agent = Path::new("agent-42.json");
        for missing in [None, Some(OsStr::new(""))] {
            assert!(agent_lock(agent, missing).is_empty());
        }
    }

    #[test]
    fn audit_f1_control() {
        let identity = sample_identity();
        let proof = OsStr::new("synthetic");
        let locks = agent_lock(Path::new("agent-42.json"), Some(proof));
        assert_eq!(locks.len(), 1);
        let lock = &locks[0];
        let report = job_report_args(lock, &identity, &JobState::Running, None);
        let send = delivery_args(
            lock,
            &identity.session_id,
            "result",
            RunningMode::Queue,
            "id",
        );
        assert!(report.contains(&flag_arg("session-id", &identity.session_id)));
        assert!(report.contains(&flag_arg("lock-path", lock)));
        assert_eq!(send[1], lock.as_os_str());
        assert_eq!(send[7], identity.session_id.as_str());
        assert!(!report.iter().chain(&send).any(|arg| arg == proof));
    }

    #[test]
    fn audit_f2_regression() {
        let dir = temp_state_base("agent-discovery");
        let operator = dir.join("control-42.json");
        fs::write(&operator, "operator").unwrap();
        let agent = dir.join("agent-42.json");
        let proof = Some(OsStr::new("synthetic"));
        assert!(agent_lock(&operator, proof).is_empty());
        assert_eq!(agent_lock(&agent, proof), [agent]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn audit_f2_control() {
        let dir = temp_state_base("operator-discovery");
        let current = dir.join("control-42.json");
        let next = dir.join("control-43.json");
        fs::write(&next, "replacement").unwrap();
        fs::write(dir.join("agent-43.json"), "agent").unwrap();
        assert_eq!(lock_candidates_for(&current), [current, next]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn audit_native_16_regression() {
        for ch in ['Ж', '界', '🦊'] {
            for split in 1..ch.len_utf8() {
                let input = format!("{}{ch}\n", "a".repeat(MAX_DELIVERY_BYTES - split));
                let (tx, rx) = mpsc::sync_channel(4);
                forward_producer_output(input.as_bytes(), tx);
                let prompts: Vec<_> = rx
                    .into_iter()
                    .map(|event| {
                        let ProducerOutputEvent::Data(bytes) = event else {
                            panic!()
                        };
                        assert!(bytes.len() <= MAX_DELIVERY_BYTES);
                        build_delivery_prompt("test", &bytes, "").unwrap()
                    })
                    .collect();
                assert_eq!(prompts.len(), 2);
                let body = |i: usize| prompts[i].split_once('\n').unwrap().1;
                assert_eq!(body(0), "a".repeat(MAX_DELIVERY_BYTES - split));
                assert_eq!(body(1), ch.to_string());
            }
        }
    }

    #[test]
    fn audit_native_16_control() {
        let line = format!("{}\n", "a".repeat(MAX_DELIVERY_BYTES - 1));
        let input = format!("{line}tail");
        let (tx, rx) = mpsc::sync_channel(4);
        forward_producer_output(input.as_bytes(), tx);
        let dir = temp_state_base("ascii-fit");
        let path = dir.join("pending");
        let mut pending = PendingState::empty();
        let events = rx.into_iter().collect::<Vec<_>>();
        assert_eq!(events.len(), 2);
        for event in events {
            let ProducerOutputEvent::Data(bytes) = event else {
                panic!("unexpected read failure");
            };
            append_pending(&path, &mut pending, &bytes).unwrap();
        }
        pending.active_len = pending_chunk_end(pending.remaining(), MAX_DELIVERY_BYTES);
        persist_pending(&path, &pending).unwrap();
        let mut pending = read_pending(&path).unwrap();
        assert_eq!(pending.active_len, MAX_DELIVERY_BYTES);
        assert_eq!(&pending.remaining()[..pending.active_len], line.as_bytes());
        acknowledge_pending(&path, &mut pending).unwrap();
        assert_eq!(pending.remaining(), b"tail\n");
        acknowledge_pending(&path, &mut pending).unwrap();
        assert!(!path.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn producer_output_splits_unterminated_records_before_they_can_grow_unbounded() {
        let input = vec![b'x'; MAX_DELIVERY_BYTES * 3 + 17];
        let (sender, receiver) = mpsc::sync_channel(8);

        forward_producer_output(io::Cursor::new(&input), sender);
        let records = receiver
            .into_iter()
            .map(|event| match event {
                ProducerOutputEvent::Data(record) => record,
                ProducerOutputEvent::ReadError(error) => {
                    panic!("unexpected capture failure: {error}")
                }
            })
            .collect::<Vec<_>>();

        assert_eq!(records.len(), 4);
        assert!(records
            .iter()
            .all(|record| record.len() <= MAX_DELIVERY_BYTES));
        let mut output = records.concat();
        assert_eq!(output.pop(), Some(b'\n'));
        assert_eq!(output, input);
    }

    #[test]
    fn producer_output_preserves_partial_record_before_read_error() {
        struct BytesThenError(bool);

        impl Read for BytesThenError {
            fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
                if self.0 {
                    return Err(io::Error::other("injected stdout read failure"));
                }
                self.0 = true;
                let bytes = b"partial output";
                buffer[..bytes.len()].copy_from_slice(bytes);
                Ok(bytes.len())
            }
        }

        let (sender, receiver) = mpsc::sync_channel(2);
        forward_producer_output(BytesThenError(false), sender);
        let events = receiver.into_iter().collect::<Vec<_>>();

        assert_eq!(events.len(), 2);
        assert!(matches!(
            &events[0],
            ProducerOutputEvent::Data(bytes) if bytes == b"partial output\n"
        ));
        assert!(matches!(
            &events[1],
            ProducerOutputEvent::ReadError(error)
                if error.to_string() == "injected stdout read failure"
        ));
    }

    #[test]
    fn state_key_path_is_stable_and_safe() {
        let first = StatePaths::for_key("pr/123 checks", "session-a");
        let second = StatePaths::for_key("pr/123 checks", "session-a");
        assert_eq!(first.root, second.root);
        assert!(first.root.to_string_lossy().contains("pr-123-checks-"));
        assert_ne!(
            first.root,
            StatePaths::for_key("pr/123 checks", "session-b").root
        );
    }

    #[test]
    fn active_owner_rejects_a_duplicate_monitor() {
        let key = format!(
            "owner-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let paths = StatePaths::for_key(&key, "test-session");
        ensure_private_directory(&paths.root).unwrap();
        let owner = claim_owner(&paths, "owner-a").unwrap();
        // A contended lock does not look the same everywhere: Unix returns
        // EWOULDBLOCK, which std maps to WouldBlock, while Windows returns
        // ERROR_LOCK_VIOLATION, which std leaves uncategorized. Ask fs2 what
        // contention looks like here rather than pinning the Unix answer.
        assert_eq!(
            claim_owner(&paths, "owner-b").unwrap_err().kind(),
            fs2::lock_contended_error().kind()
        );
        drop(owner);
        claim_owner(&paths, "owner-b").unwrap();
        fs::remove_dir_all(&paths.root).unwrap();
    }

    #[test]
    fn a_running_owner_can_be_asked_to_stop() {
        let key = format!(
            "owner-stop-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let paths = StatePaths::for_key(&key, "test-session");
        ensure_private_directory(&paths.root).unwrap();
        let owner = claim_owner(&paths, "owner-a").unwrap();
        assert_eq!(owner_token(&paths).unwrap(), "owner-a");
        assert!(!stop_requested(&paths));
        request_stop(&key, "test-session").unwrap();
        assert!(stop_requested(&paths));
        remove_active_stop(&paths).unwrap();
        assert!(!stop_requested(&paths));
        drop(owner);
        fs::remove_dir_all(&paths.root).unwrap();
    }

    #[test]
    fn simultaneous_owner_claims_have_one_winner() {
        use std::sync::{Arc, Barrier};

        let key = format!(
            "owner-race-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let paths = StatePaths::for_key(&key, "test-session");
        ensure_private_directory(&paths.root).unwrap();
        let barrier = Arc::new(Barrier::new(3));
        let mut workers = Vec::new();
        for _ in 0..2 {
            let barrier = Arc::clone(&barrier);
            let key = key.clone();
            workers.push(thread::spawn(move || {
                barrier.wait();
                let owner = claim_owner(&StatePaths::for_key(&key, "test-session"), "race-owner");
                if owner.is_ok() {
                    thread::sleep(Duration::from_millis(100));
                }
                owner.is_ok()
            }));
        }
        barrier.wait();
        let winners = workers
            .into_iter()
            .map(|worker| worker.join().unwrap())
            .filter(|won| *won)
            .count();
        assert_eq!(winners, 1);
        fs::remove_dir_all(&paths.root).unwrap();
    }

    #[test]
    fn running_mode_matches_flockctl_values() {
        assert_eq!(RunningMode::Steer.as_str(), "steer");
        assert_eq!(RunningMode::Queue.as_str(), "queue");
    }

    #[test]
    fn deliveries_are_labeled_as_coming_from_flock_monitor() {
        let args = delivery_args(
            Path::new("control-1.json"),
            "session",
            "prompt",
            RunningMode::Queue,
            "delivery",
        );
        let from = args
            .iter()
            .position(|arg| arg == "--from")
            .expect("--from is passed");
        assert_eq!(args[from + 1], OsString::from("flock-monitor"));
    }

    fn sample_identity() -> JobIdentity {
        JobIdentity {
            session_id: "session-1".into(),
            job_id: "4242-1762600000".into(),
            state_key: "--looks-like-a-flag".into(),
            label: "nightly build".into(),
            monitor_pid: 4242,
            producer_pid: 4250,
            started_at: 1_762_600_000,
            silence_minutes: Some(20),
            log_path: PathBuf::from("watcher.log"),
        }
    }

    /// The flags of `flockctl job report` as the app's generated contract
    /// declares them: `(name, required)` per wire field.
    fn report_contract_fields() -> Vec<(String, bool)> {
        let surface: serde_json::Value =
            serde_json::from_str(include_str!("../../flockctl/api-surface.json")).unwrap();
        surface["groups"]["jobs"]["actions"]["report"]["fields"]
            .as_array()
            .expect("the app's contract has `flockctl job report`")
            .iter()
            .map(|field| {
                (
                    field["name"].as_str().unwrap().replace('_', "-"),
                    field["required"].as_bool().unwrap(),
                )
            })
            .collect()
    }

    fn report_flags(args: &[OsString]) -> Vec<String> {
        let report = args.iter().position(|arg| arg == "report").unwrap();
        args[report + 1..]
            .iter()
            .filter_map(|arg| {
                let text = arg.to_string_lossy();
                text.strip_prefix("--")
                    .map(|flag| flag.split('=').next().unwrap().to_owned())
            })
            .filter(|flag| flag != "json")
            .collect()
    }

    /// Compatibility pin with the app: every flag the monitor sends is one
    /// `flockctl job report` takes, and every flag it requires is sent, for
    /// each state a job can end in.
    #[test]
    fn job_reports_match_the_apps_contract() {
        let fields = report_contract_fields();
        let states = [
            JobState::Running,
            JobState::Exited {
                code: Some(3),
                detail: "producer exited with status exit code: 3".into(),
            },
            JobState::Stopped,
            JobState::Failed("producer stdout capture failed".into()),
        ];
        for state in states {
            let args = job_report_args(
                Path::new("control-1.json"),
                &sample_identity(),
                &state,
                Some(1_762_600_060),
            );
            assert_eq!(
                &args[2..4],
                &[OsString::from("job"), OsString::from("report")]
            );
            let flags = report_flags(&args);
            for flag in &flags {
                assert!(
                    fields.iter().any(|(name, _)| name == flag),
                    "`--{flag}` is not a field of `flockctl job report`"
                );
            }
            for (name, required) in &fields {
                if *required {
                    assert!(
                        flags.contains(name),
                        "required `--{name}` is missing for {state:?}"
                    );
                }
            }
            let state_arg = flag_arg("state", state.wire_name());
            assert!(args.contains(&state_arg));
        }
    }

    #[test]
    fn report_values_are_bound_to_their_flags() {
        let args = job_report_args(
            Path::new("control-1.json"),
            &sample_identity(),
            &JobState::Running,
            None,
        );
        // A value that starts like a flag is still the value.
        assert!(args.contains(&OsString::from("--state-key=--looks-like-a-flag")));
        assert!(args.contains(&OsString::from("--silence-minutes=20")));
        assert!(!report_flags(&args).contains(&"last-output-at".to_owned()));
        assert!(!report_flags(&args).contains(&"exit-code".to_owned()));
    }

    #[test]
    fn a_job_ends_in_the_state_the_loop_saw() {
        let status = Command::new(env::current_exe().unwrap())
            .arg("--list")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert_eq!(
            final_job_state(true, None, &status),
            JobState::Stopped,
            "a stop wins over the exit it caused"
        );
        assert_eq!(
            final_job_state(
                true,
                Some(&(io::ErrorKind::Other, "capture failed".into())),
                &status
            ),
            JobState::Failed("capture failed".into())
        );
        match final_job_state(false, None, &status) {
            JobState::Exited { code, detail } => {
                assert_eq!(code, Some(0));
                assert!(detail.starts_with("producer exited with status"));
            }
            other => panic!("expected an exit, got {other:?}"),
        }
    }

    #[test]
    fn details_are_one_bounded_line() {
        assert_eq!(
            job_detail("first\r\n  second \n"),
            Some("first second".into())
        );
        assert_eq!(job_detail(" \n "), None);
        assert_eq!(
            job_detail(&"x".repeat(MAX_JOB_DETAIL_CHARS + 10))
                .unwrap()
                .chars()
                .count(),
            MAX_JOB_DETAIL_CHARS
        );
    }

    #[test]
    fn delivery_retries_back_off_and_stop_waiting_at_the_deadline() {
        let mut retry = DeliveryRetry::new();
        let mut now = Instant::now();
        for seconds in [15, 30, 60, 60] {
            retry.failed(now);
            now += Duration::from_secs(seconds);
            assert_eq!(retry.next, Some(now));
        }
        assert!(!wait_for_retry(Path::new(""), Instant::now()));
    }

    #[test]
    fn a_monitor_outside_flock_has_no_app_to_report_to() {
        if !lock_candidates().is_empty() {
            return;
        }
        assert_eq!(
            send_job_report(&sample_identity(), &JobState::Running, None),
            ReportOutcome::Refused
        );
    }

    #[test]
    fn broker_busy_429_is_treated_as_transient_rather_than_permanent_refusal() {
        assert!(is_transient_report_refusal(
            "busy: too many concurrent app commands; retry shortly\n"
        ));
        assert!(is_transient_report_refusal(
            "backend_read_failed: socket closed\n"
        ));
        assert!(!is_transient_report_refusal(
            "session_not_found: No session \"abc\"\n"
        ));
    }

    #[cfg(windows)]
    #[test]
    fn a_monitor_that_may_not_leave_its_job_starts_inside_it() {
        let mut command = Command::new("flock-monitor-test-never-run");
        let mut asked = Vec::new();
        let started = spawn_breaking_away(&mut command, |_, breakaway| {
            asked.push(breakaway);
            if breakaway {
                Err(io::Error::from_raw_os_error(ERROR_ACCESS_DENIED))
            } else {
                Ok("started")
            }
        })
        .unwrap();
        assert_eq!(started, ("started", false));
        assert_eq!(asked, [true, false]);

        let mut asked = Vec::new();
        let left = spawn_breaking_away(&mut command, |_, breakaway| {
            asked.push(breakaway);
            Ok(breakaway)
        })
        .unwrap();
        assert_eq!(left, (true, true));
        assert_eq!(asked, [true]);

        // Any other failure is not about the job, and a second try would
        // only fail the same way.
        let mut tries = 0;
        let missing = spawn_breaking_away(&mut command, |_, _| -> io::Result<()> {
            tries += 1;
            Err(io::Error::from(io::ErrorKind::NotFound))
        });
        assert_eq!(missing.unwrap_err().kind(), io::ErrorKind::NotFound);
        assert_eq!(tries, 1);
    }

    fn temp_state_base(name: &str) -> PathBuf {
        let base = env::temp_dir().join(format!(
            "flock-monitor-{name}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&base).unwrap();
        base
    }

    /// The state base is the one the Distill-era build used, name for name:
    /// a monitor that build started is found under this build without any
    /// migration. A rename sweep that touches these names fails here.
    /// Compatibility pin: the handoff variables between a monitor and its own
    /// detached child keep the spelling monitors of the previous build use.
    #[test]
    fn the_handoff_variables_keep_their_old_names() {
        let old = ["DIS", "TILL"].concat();
        assert_eq!(FOREGROUND_ENV, format!("{old}_MONITOR_FOREGROUND"));
        assert_eq!(LAUNCH_TOKEN_ENV, format!("{old}_MONITOR_LAUNCH_TOKEN"));
    }

    #[test]
    fn state_base_keeps_the_layout_of_the_old_build() {
        let explicit = state_base_dir_from(|name| {
            (name == "DISTILL_MONITOR_STATE_DIR").then(|| OsString::from("explicit-base"))
        });
        assert_eq!(explicit, PathBuf::from("explicit-base"));

        let mut rendered = Vec::new();
        #[cfg(windows)]
        {
            let base = state_base_dir_from(|name| {
                (name == "LOCALAPPDATA").then(|| OsString::from("local-app-data"))
            });
            assert_eq!(
                base,
                PathBuf::from("local-app-data")
                    .join("Distill")
                    .join("monitor")
            );
            rendered.push(base);
        }
        #[cfg(unix)]
        {
            let runtime = state_base_dir_from(|name| {
                (name == "XDG_RUNTIME_DIR").then(|| OsString::from("runtime"))
            });
            assert_eq!(runtime, PathBuf::from("runtime").join("distill-monitor"));
            let state = state_base_dir_from(|name| {
                (name == "XDG_STATE_HOME").then(|| OsString::from("state"))
            });
            assert_eq!(
                state,
                PathBuf::from("state").join("distill").join("monitor")
            );
            let home = state_base_dir_from(|name| (name == "HOME").then(|| OsString::from("home")));
            assert_eq!(
                home,
                PathBuf::from("home")
                    .join(".local")
                    .join("state")
                    .join("distill")
                    .join("monitor")
            );
            rendered.extend([runtime, state, home]);
        }
        let fallback = state_base_dir_from(|_| None);
        assert!(fallback.starts_with(env::temp_dir()));
        rendered.push(
            fallback
                .strip_prefix(env::temp_dir())
                .unwrap()
                .to_path_buf(),
        );
        for path in rendered {
            let path = path.to_string_lossy();
            assert!(
                !path.contains("Flock") && !path.contains("flock"),
                "the state base is persisted shared state, not the product name: {path}"
            );
        }
        assert_eq!(STATE_DIR_ENV, "DISTILL_MONITOR_STATE_DIR");
    }

    /// A `pending.txt` the old build left behind, byte for byte as it wrote
    /// it: this build reads it from the same place, with the same header, and
    /// delivers it under the same delivery-id prefix so the app's dedupe
    /// survives the upgrade.
    #[test]
    fn pending_output_of_the_old_build_is_read_and_keeps_its_delivery_id() {
        let base = temp_state_base("old-pending");
        let paths = StatePaths::for_key_in(&base, "pr/123 checks", "session-a");
        ensure_private_directory(&paths.root).unwrap();
        assert_eq!(paths.pending.file_name().unwrap(), "pending.txt");
        let old =
            b"DISTILL_MONITOR_PENDING_V1 4242-1757000000000000000-7 11\nsame event\nlater line\n";
        fs::write(&paths.pending, old).unwrap();

        let pending = read_pending(&paths.pending).unwrap();
        assert_eq!(pending.generation, "4242-1757000000000000000-7");
        assert_eq!(pending.active_len, 11);
        assert_eq!(pending.bytes, b"same event\nlater line\n");

        let id = pending.delivery_id(&paths);
        assert!(id.starts_with("distill-monitor-"), "{id}");
        assert!(id.ends_with("-4242-1757000000000000000-7"), "{id}");
        assert!(
            !id.starts_with("flock-monitor-"),
            "the delivery-id prefix is persisted dedupe state, not the binary name: {id}"
        );
        assert_eq!(PENDING_HEADER_PREFIX, "DISTILL_MONITOR_PENDING_V1 ");
        fs::remove_dir_all(base).unwrap();
    }

    /// `owner.lock` and `owner.pid` as the old build leaves them while its
    /// monitor runs: `flock-monitor stop` finds that monitor and asks it to
    /// stop through the same files.
    #[test]
    fn stop_finds_a_monitor_the_old_build_started() {
        let base = temp_state_base("old-owner");
        let paths = StatePaths::for_key_in(&base, "nightly build", "session-a");
        ensure_private_directory(&paths.root).unwrap();
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(paths.root.join("owner.lock"))
            .unwrap();
        lock.try_lock_exclusive().unwrap();
        fs::write(paths.root.join("owner.pid"), "31337-1757000000000000000\n").unwrap();

        request_stop_in(&base, "nightly build", "session-a").unwrap();
        assert!(stop_requested(&paths));
        assert!(paths.stop_for("31337-1757000000000000000").exists());

        drop(lock);
        let error = request_stop_in(&base, "nightly build", "session-a").unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::NotFound);
        fs::remove_dir_all(base).unwrap();
    }

    /// Delivery binaries in order: the app's override, the override an app
    /// that shipped as Distill exported, `flockctl` on PATH, then the name
    /// the CLI shipped under as Distill. The old names are compatibility
    /// pins: a rename sweep that rewrites them collapses the list.
    #[test]
    fn flockctl_candidates_prefer_the_new_names_and_keep_the_old_ones() {
        let on_path = |name: &str| {
            OsString::from(if cfg!(windows) {
                format!("{name}.exe")
            } else {
                name.to_owned()
            })
        };
        assert_eq!(
            flockctl_candidates_from(None, None),
            vec![on_path("flockctl"), on_path("distillctl")]
        );
        assert_eq!(
            flockctl_candidates_from(
                Some(OsString::from("app/flockctl.exe")),
                Some(OsString::from("old-app/distillctl.exe")),
            ),
            vec![
                OsString::from("app/flockctl.exe"),
                OsString::from("old-app/distillctl.exe"),
                on_path("flockctl"),
                on_path("distillctl"),
            ]
        );
        assert_eq!(
            flockctl_candidates_from(Some(on_path("flockctl")), Some(OsString::new())),
            vec![on_path("flockctl"), on_path("distillctl")],
            "duplicates and empty overrides add nothing"
        );
        assert_eq!(FLOCKCTL_BIN_ENV, "FLOCKCTL_BIN");
        assert_ne!(LEGACY_FLOCKCTL_BIN_ENV, FLOCKCTL_BIN_ENV);
        assert!(!LEGACY_FLOCKCTL_BIN_ENV.contains("FLOCK"));
        assert_eq!(FLOCKCTL_BIN_NAME, "flockctl");
        assert_ne!(LEGACY_FLOCKCTL_BIN_NAME, FLOCKCTL_BIN_NAME);
        assert!(!LEGACY_FLOCKCTL_BIN_NAME.contains("flock"));
    }
}
