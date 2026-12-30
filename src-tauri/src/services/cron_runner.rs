//! Native command execution for Flock's built-in cron scheduler.
//!
//! Each command-mode cron tick runs detached from any LLM harness (zero tokens)
//! with `CREATE_NO_WINDOW` on Windows and inside a Windows Job Object
//! (`ProcessTree`), so Cancel/Stop, timeout, or app exit terminates the entire
//! subprocess tree cleanly. Every tick receives the live app's `flockctl`
//! shims and discovery lock on `PATH` / env so `flockctl` calls inside a
//! scheduled script keep working across Flock restarts.

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tokio::io::AsyncReadExt;
use tokio::sync::watch;

use crate::services::agent_host::harness_env;
use crate::services::process::{apply_no_window_async, ProcessTree};
use crate::services::{env_key, flock_root};

const MIN_TIMEOUT_SECONDS: u64 = 1;
const MAX_TIMEOUT_SECONDS: u64 = 3600;
const MAX_TAIL_BYTES: usize = 8 * 1024;
const MAX_LOG_BYTES: usize = 4 * 1024 * 1024;
const MAX_LOGS_PER_JOB: usize = 100;
const MAX_SEGMENT_LEN: usize = 96;

#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommandApproval {
    pub job_id: String,
    pub owner_session_id: String,
    pub command: String,
    pub cwd: Option<String>,
    pub timeout_seconds: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CronCommandRequest {
    pub run_id: String,
    pub approval: CommandApproval,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CronCommandResult {
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub cancelled: bool,
    pub log_path: String,
    pub output_tail: String,
    pub duration_ms: u64,
}

struct ActiveRun {
    cancel_tx: watch::Sender<bool>,
    tree: Arc<Mutex<Option<ProcessTree>>>,
}

impl ActiveRun {
    fn cancel(&self) {
        let _ = self.cancel_tx.send(true);
        if let Ok(guard) = self.tree.lock() {
            if let Some(tree) = guard.as_ref() {
                tree.kill();
            }
        }
    }
}

#[derive(Default)]
pub struct CronRunnerState {
    approvals: Mutex<HashMap<String, CommandApproval>>,
    active: Mutex<HashMap<String, ActiveRun>>,
}

impl CronRunnerState {
    pub fn approve(&self, approval: CommandApproval) -> Result<(), String> {
        if approval.job_id.is_empty()
            || approval.owner_session_id.is_empty()
            || approval.command.trim().is_empty()
            || !(MIN_TIMEOUT_SECONDS..=MAX_TIMEOUT_SECONDS).contains(&approval.timeout_seconds)
        {
            return Err("Invalid shell job approval".into());
        }
        let mut approvals = self.approvals.lock().unwrap();
        approvals.insert(approval.job_id.clone(), approval);
        Ok(())
    }

    pub fn approved(&self, approval: &CommandApproval) -> bool {
        self.approvals.lock().unwrap().get(&approval.job_id) == Some(approval)
    }

    pub fn cancel_run(&self, run_id: &str) -> bool {
        let guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(active) = guard.get(run_id) {
            active.cancel();
            true
        } else {
            false
        }
    }

    pub fn stop_all(&self) {
        let mut guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
        for (_, active) in guard.drain() {
            active.cancel();
        }
    }

    fn register(&self, run_id: String, active: ActiveRun) -> Result<(), String> {
        let mut guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
        if guard.contains_key(&run_id) {
            return Err(format!("Cron run '{run_id}' is already active"));
        }
        guard.insert(run_id, active);
        Ok(())
    }

    fn unregister(&self, run_id: &str) {
        let mut guard = self.active.lock().unwrap_or_else(|e| e.into_inner());
        guard.remove(run_id);
    }
}

fn sanitize_segment(raw: &str, label: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(format!("{label} must not be empty"));
    }
    let cleaned: String = trimmed
        .chars()
        .take(MAX_SEGMENT_LEN)
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." || cleaned.chars().all(|c| c == '.')
    {
        return Err(format!("{label} is not a valid identifier"));
    }
    Ok(cleaned)
}

fn prepare_log_path(root: &Path, job_id: &str, run_id: &str) -> Result<PathBuf, String> {
    let job_dir_name = sanitize_segment(job_id, "jobId")?;
    let run_file_stem = sanitize_segment(run_id, "runId")?;
    let job_dir = root.join("state").join("cron-logs").join(job_dir_name);
    flock_root::reject_document_links(root, &job_dir)?;
    fs::create_dir_all(&job_dir).map_err(|error| {
        format!(
            "Failed to create cron log directory '{}': {error}",
            job_dir.display()
        )
    })?;
    prune_old_logs(&job_dir);
    let log_path = job_dir.join(format!("{run_file_stem}.log"));
    flock_root::reject_document_links(root, &log_path)?;
    Ok(log_path)
}

fn prune_old_logs(job_dir: &Path) {
    let Ok(entries) = fs::read_dir(job_dir) else {
        return;
    };
    let mut files: Vec<(PathBuf, std::time::SystemTime)> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("log") {
                return None;
            }
            let modified = entry
                .metadata()
                .ok()
                .and_then(|meta| meta.modified().ok())
                .unwrap_or(std::time::UNIX_EPOCH);
            Some((path, modified))
        })
        .collect();
    if files.len() < MAX_LOGS_PER_JOB {
        return;
    }
    files.sort_by_key(|(_, modified)| *modified);
    let to_remove = files.len().saturating_sub(MAX_LOGS_PER_JOB - 1);
    for (path, _) in files.into_iter().take(to_remove) {
        let _ = fs::remove_file(path);
    }
}

fn resolve_cwd(raw: Option<&str>, fallback: &Path) -> Result<PathBuf, String> {
    match raw.map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => {
            let path = PathBuf::from(value);
            if !path.is_dir() {
                return Err(format!(
                    "Cron working directory does not exist: {}",
                    path.display()
                ));
            }
            Ok(path)
        }
        None => Ok(fallback.to_path_buf()),
    }
}

fn build_shell_command(command_text: &str) -> tokio::process::Command {
    #[cfg(windows)]
    {
        let powershell =
            crate::services::process::system_program(r"WindowsPowerShell\v1.0\powershell.exe");
        let mut cmd = tokio::process::Command::new(powershell);
        cmd.args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            command_text,
        ]);
        apply_no_window_async(&mut cmd);
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = tokio::process::Command::new("sh");
        cmd.args(["-c", command_text]);
        apply_no_window_async(&mut cmd);
        cmd
    }
}

struct OutputSink {
    file: Option<fs::File>,
    written: usize,
    truncated: bool,
    tail: Vec<u8>,
}

impl OutputSink {
    fn open(path: &Path) -> Result<Self, String> {
        let file = fs::File::create(path)
            .map_err(|error| format!("Failed to create cron log '{}': {error}", path.display()))?;
        Ok(Self {
            file: Some(file),
            written: 0,
            truncated: false,
            tail: Vec::new(),
        })
    }

    fn push(&mut self, chunk: &[u8]) {
        if chunk.is_empty() {
            return;
        }
        if let Some(file) = self.file.as_mut() {
            if self.written < MAX_LOG_BYTES {
                let allowed = (MAX_LOG_BYTES - self.written).min(chunk.len());
                let _ = file.write_all(&chunk[..allowed]);
                self.written += allowed;
                if allowed < chunk.len() && !self.truncated {
                    self.truncated = true;
                    let _ = file.write_all(b"\n[cron output truncated at 4 MiB]\n");
                }
            }
        }
        if chunk.len() >= MAX_TAIL_BYTES {
            self.tail.clear();
            self.tail
                .extend_from_slice(&chunk[chunk.len() - MAX_TAIL_BYTES..]);
        } else {
            let overflow = (self.tail.len() + chunk.len()).saturating_sub(MAX_TAIL_BYTES);
            if overflow > 0 {
                self.tail.drain(0..overflow);
            }
            self.tail.extend_from_slice(chunk);
        }
    }

    fn finish(mut self) -> String {
        if let Some(mut file) = self.file.take() {
            let _ = file.flush();
        }
        String::from_utf8_lossy(&self.tail).trim().to_string()
    }
}

async fn pump_stream<R: tokio::io::AsyncRead + Unpin>(mut reader: R, sink: Arc<Mutex<OutputSink>>) {
    let mut buf = [0u8; 4096];
    loop {
        match reader.read(&mut buf).await {
            Ok(0) => break,
            Ok(n) => {
                if let Ok(mut guard) = sink.lock() {
                    guard.push(&buf[..n]);
                }
            }
            Err(_) => break,
        }
    }
}

fn apply_env(
    cmd: &mut tokio::process::Command,
    mut env_map: HashMap<String, String>,
    prepend_dirs: &[PathBuf],
    extra_env: &[(String, String)],
) {
    env_map.retain(|key, _| !harness_env::broker_variable(key));
    for (key, value) in extra_env {
        if !harness_env::broker_variable(key)
            || matches!(key.as_str(), "FLOCKCTL_LOCK" | "DISTILLCTL_LOCK")
        {
            env_key::upsert_map(&mut env_map, key, value.clone());
        }
    }
    if !prepend_dirs.is_empty() {
        let existing_path = env_key::get(&env_map, "PATH").unwrap_or("");
        let mut dirs: Vec<PathBuf> = prepend_dirs.to_vec();
        dirs.extend(std::env::split_paths(existing_path));
        if let Ok(joined) = std::env::join_paths(dirs) {
            env_key::upsert_map(&mut env_map, "PATH", joined.to_string_lossy().into_owned());
        }
    }
    cmd.env_clear();
    cmd.envs(env_map);
}

pub async fn run_command(
    app: &tauri::AppHandle,
    state: &CronRunnerState,
    request: CronCommandRequest,
) -> Result<CronCommandResult, String> {
    let approval = &request.approval;
    if !state.approved(approval) {
        return Err("Shell job requires operator review.".into());
    }
    let root = flock_root::app_root(app)?;
    let mut spawn_env = harness_env::build_spawn_env(app).await;
    if !state.approved(approval) {
        return Err("Shell job approval changed.".into());
    }
    let lock = tauri_plugin_flockctl::discovery_file_path(&root, std::process::id());
    for (key, value) in &mut spawn_env.extra_env {
        if matches!(key.as_str(), "FLOCKCTL_LOCK" | "DISTILLCTL_LOCK") {
            *value = lock.to_string_lossy().into_owned();
        }
    }
    let log_path = prepare_log_path(&root, &approval.job_id, &request.run_id)?;
    let fallback_cwd = dirs::home_dir().unwrap_or_else(|| root.clone());
    let cwd = resolve_cwd(approval.cwd.as_deref(), &fallback_cwd)?;
    run_command_with_env(
        state,
        &request.run_id,
        &approval.command,
        &cwd,
        log_path,
        Duration::from_secs(approval.timeout_seconds),
        spawn_env.shell_env,
        &spawn_env.prepend_dirs,
        &spawn_env.extra_env,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn run_command_with_env(
    state: &CronRunnerState,
    run_id: &str,
    command_text: &str,
    cwd: &Path,
    log_path: PathBuf,
    timeout: Duration,
    shell_env: HashMap<String, String>,
    prepend_dirs: &[PathBuf],
    extra_env: &[(String, String)],
) -> Result<CronCommandResult, String> {
    let sink = Arc::new(Mutex::new(OutputSink::open(&log_path)?));
    let mut cmd = build_shell_command(command_text);
    cmd.current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    apply_env(&mut cmd, shell_env, prepend_dirs, extra_env);

    let (cancel_tx, mut cancel_rx) = watch::channel(false);
    let tree_slot: Arc<Mutex<Option<ProcessTree>>> = Arc::new(Mutex::new(None));
    state.register(
        run_id.to_string(),
        ActiveRun {
            cancel_tx,
            tree: Arc::clone(&tree_slot),
        },
    )?;

    let started = Instant::now();
    let spawn_result = cmd.spawn();
    let mut child = match spawn_result {
        Ok(child) => child,
        Err(error) => {
            state.unregister(run_id);
            return Err(format!("Failed to start cron command: {error}"));
        }
    };

    if let Some(tree) = ProcessTree::contain(&child) {
        if let Ok(mut guard) = tree_slot.lock() {
            *guard = Some(tree);
        }
    }

    let stdout_task = child
        .stdout
        .take()
        .map(|stdout| tokio::spawn(pump_stream(stdout, Arc::clone(&sink))));
    let stderr_task = child
        .stderr
        .take()
        .map(|stderr| tokio::spawn(pump_stream(stderr, Arc::clone(&sink))));

    let mut timed_out = false;
    let mut cancelled = false;
    let mut exit_code: Option<i32> = None;

    tokio::select! {
        status = child.wait() => {
            if let Ok(status) = status {
                exit_code = status.code();
            }
        }
        _ = tokio::time::sleep(timeout) => {
            timed_out = true;
            if let Ok(guard) = tree_slot.lock() {
                if let Some(tree) = guard.as_ref() {
                    tree.kill();
                }
            }
            let _ = child.kill().await;
            let _ = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
        }
        _ = async {
            while !*cancel_rx.borrow() {
                if cancel_rx.changed().await.is_err() {
                    break;
                }
            }
        } => {
            cancelled = true;
            if let Ok(guard) = tree_slot.lock() {
                if let Some(tree) = guard.as_ref() {
                    tree.kill();
                }
            }
            let _ = child.kill().await;
            let _ = tokio::time::timeout(Duration::from_secs(2), child.wait()).await;
        }
    }

    state.unregister(run_id);
    if let Ok(mut guard) = tree_slot.lock() {
        *guard = None;
    }

    if let Some(task) = stdout_task {
        let _ = tokio::time::timeout(Duration::from_secs(2), task).await;
    }
    if let Some(task) = stderr_task {
        let _ = tokio::time::timeout(Duration::from_secs(2), task).await;
    }

    let output_tail = match Arc::try_unwrap(sink) {
        Ok(mutex) => mutex
            .into_inner()
            .unwrap_or_else(|e| e.into_inner())
            .finish(),
        Err(arc) => {
            let guard = arc.lock().unwrap_or_else(|e| e.into_inner());
            String::from_utf8_lossy(&guard.tail).trim().to_string()
        }
    };

    Ok(CronCommandResult {
        exit_code,
        timed_out,
        cancelled,
        log_path: log_path.to_string_lossy().into_owned(),
        output_tail,
        duration_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_env() -> HashMap<String, String> {
        env_key::process_vars_lossy().into_iter().collect()
    }

    #[test]
    fn sanitize_segment_rejects_traversal_and_blanks() {
        assert!(sanitize_segment("", "id").is_err());
        assert!(sanitize_segment("   ", "id").is_err());
        assert!(sanitize_segment("..", "id").is_err());
        assert_eq!(
            sanitize_segment("job-1/../../x", "id").unwrap(),
            "job-1_.._.._x"
        );
    }

    #[tokio::test]
    async fn runs_command_captures_output_and_writes_log() {
        let dir = tempfile::tempdir().unwrap();
        let state = CronRunnerState::default();
        let log_path = prepare_log_path(dir.path(), "job-alpha", "run-1").unwrap();
        let result = run_command_with_env(
            &state,
            "run-1",
            "Write-Output 'cron-ok'",
            dir.path(),
            log_path.clone(),
            Duration::from_secs(30),
            test_env(),
            &[],
            &[("FLOCK_AGENT_SHELL".into(), "1".into())],
        )
        .await
        .unwrap();

        assert_eq!(result.exit_code, Some(0));
        assert!(!result.timed_out);
        assert!(!result.cancelled);
        assert_eq!(result.output_tail, "cron-ok");
        assert!(log_path.is_file());
        assert!(fs::read_to_string(&log_path).unwrap().contains("cron-ok"));
    }

    #[tokio::test]
    async fn cancels_live_command_immediately() {
        let dir = tempfile::tempdir().unwrap();
        let state = Arc::new(CronRunnerState::default());
        let log_path = prepare_log_path(dir.path(), "job-cancel", "run-cancel").unwrap();
        let state_bg = Arc::clone(&state);
        let dir_path = dir.path().to_path_buf();
        let handle = tokio::spawn(async move {
            run_command_with_env(
                &state_bg,
                "run-cancel",
                "Start-Sleep -Seconds 60",
                &dir_path,
                log_path,
                Duration::from_secs(60),
                test_env(),
                &[],
                &[],
            )
            .await
        });

        for _ in 0..50 {
            if state.cancel_run("run-cancel") {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let result = handle.await.unwrap().unwrap();
        assert!(result.cancelled);
        assert!(!result.timed_out);
    }

    #[test]
    fn audit_f1_native_cron_approval_binds_all_fields() {
        let state = CronRunnerState::default();
        let approval = CommandApproval {
            job_id: "j".into(),
            owner_session_id: "s".into(),
            command: "echo ok".into(),
            cwd: None,
            timeout_seconds: 300,
        };
        assert!(!state.approved(&approval));
        state.approve(approval.clone()).unwrap();
        assert!(state.approved(&approval));
        for changed in [
            CommandApproval {
                job_id: "k".into(),
                ..approval.clone()
            },
            CommandApproval {
                owner_session_id: "other".into(),
                ..approval.clone()
            },
            CommandApproval {
                command: "echo changed".into(),
                ..approval.clone()
            },
            CommandApproval {
                cwd: Some("other".into()),
                ..approval.clone()
            },
            CommandApproval {
                timeout_seconds: 600,
                ..approval.clone()
            },
        ] {
            assert!(!state.approved(&changed));
        }
    }

    #[tokio::test]
    async fn operator_command_scrubs_session_environment() {
        let dir = tempfile::tempdir().unwrap();
        let state = CronRunnerState::default();
        let log_op = prepare_log_path(dir.path(), "job-env", "run-op").unwrap();
        let res_op = run_command_with_env(
            &state,
            "run-op",
            "Write-Output \"$env:FLOCK_AGENT_SHELL|$env:FLOCK_SESSION_TOKEN\"",
            dir.path(),
            log_op,
            Duration::from_secs(30),
            test_env(),
            &[],
            &[("FLOCK_AGENT_SHELL".into(), "1".into())],
        )
        .await
        .unwrap();
        assert_eq!(res_op.output_tail, "|");
    }
}
