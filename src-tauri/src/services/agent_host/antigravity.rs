//! Antigravity owns Google's OAuth flow and refreshes its own personal grant.
//! All Flock entry points give it the same private home and provider environment.
use super::{
    bridge::{Bridge, SpawnEnv},
    execution, harness, protocol,
};
use crate::services::{credential_lease, flock_root, managed_acp_tools, provider_accounts};
use doctor::types::AuthStatus;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::AppHandle;
use tokio::{
    sync::{mpsc, Mutex},
    time::timeout,
};

pub(crate) const ID: &str = "antigravity-acp";
pub(crate) const ACCOUNT_ID: &str = "cli-login-antigravity-acp";
pub(crate) const GRANT: &str = ".gemini/antigravity-cli/antigravity-oauth-token";
// A new agy process can refresh the canonical grant while it starts. Serialize
// explicit account requests so Doctor, quota reads and sign-in cannot race.
static ACCOUNT_REQUEST: Mutex<()> = Mutex::const_new(());
const SIGN_IN: &str =
    "Sign in to Google Antigravity with your personal Google account in Settings > AI providers";
const USAGE_ARGS: &[&str] = &[
    "--settings",
    r#"{"disableSlashCommands":false,"useG1Credits":false,"modelProvider":""}"#,
    "-p",
    "/usage",
    "--output-format",
    "json",
    "--print-timeout",
    "12s",
];

/// Whether a model `agy` lists is Google's own: every one of them, the
/// orchestrators included, carries a Gemini id.
pub(super) fn is_google_model(model_id: &str) -> bool {
    model_id.starts_with("gemini")
}

fn profile(root: &Path) -> PathBuf {
    root.join("provider-accounts").join(ACCOUNT_ID)
}

/// Only the chat bridge runs tools. Login, usage and credential renewal do
/// not require the monitor sidecar or change the provider's hook file.
pub(super) fn scope(root: &Path, env: &mut SpawnEnv) -> Result<(), String> {
    account_scope(root, env)?;
    #[cfg(all(windows, feature = "flockctl"))]
    {
        let monitor = super::harness_env::monitor_bin()
            .filter(|path| path.is_absolute() && path.is_file())
            .ok_or("Flock cannot protect Antigravity command output. Reinstall the missing Flock monitor.")?;
        protect_command_output(root, env, &monitor)?;
    }
    Ok(())
}

#[cfg(all(windows, feature = "flockctl"))]
fn protect_command_output(root: &Path, env: &mut SpawnEnv, monitor: &Path) -> Result<(), String> {
    const NAME: &str = "flock-command-output";
    let path = profile(root).join(".gemini/config/hooks.json");
    flock_root::reject_document_links(root, &path)?;
    let guard = json!({"PreToolUse": [{
        "matcher": "run_command",
        "hooks": [{"type": "command", "command": r#""%FLOCK_AGY_MONITOR%" antigravity-hook"#}]
    }]});
    let mut hooks: serde_json::Map<String, Value> = match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| {
            "Invalid Antigravity hooks.json in the Flock profile. The file was preserved."
        })?,
        Err(error) if error.kind() == ErrorKind::NotFound => Default::default(),
        Err(error) => return Err(format!("Cannot read Antigravity hooks.json: {error}")),
    };
    match hooks.get(NAME) {
        Some(existing) if existing != &guard => {
            return Err("An existing Antigravity hook uses the name flock-command-output. Rename it in the Flock profile's hooks.json.".into());
        }
        Some(_) => {}
        None => {
            fs::create_dir_all(path.parent().expect("profile config directory"))
                .map_err(|error| format!("Cannot prepare Antigravity hooks: {error}"))?;
            hooks.insert(NAME.into(), guard);
            let bytes = serde_json::to_vec_pretty(&hooks).map_err(|error| error.to_string())?;
            provider_accounts::atomic_write(&path, &bytes)?;
        }
    }
    env.extra_env.push((
        "FLOCK_AGY_MONITOR".into(),
        monitor.to_string_lossy().into_owned(),
    ));
    Ok(())
}

/// Never fall back to the desktop's shared Google sign-in or OS keyring.
fn account_scope(root: &Path, env: &mut SpawnEnv) -> Result<(), String> {
    let home = profile(root);
    flock_root::reject_document_links(root, &home.join(GRANT))?;
    fs::create_dir_all(&home).map_err(|_| "Cannot create the Antigravity account directory")?;
    provider_accounts::protect_directory(&home)?;
    for key in ["HOME", "USERPROFILE"] {
        env.extra_env
            .push((key.to_owned(), home.to_string_lossy().into_owned()));
    }
    Ok(())
}

pub(crate) fn read_grant(root: &Path) -> Result<Option<Vec<u8>>, String> {
    let path = profile(root).join(GRANT);
    flock_root::reject_document_links(root, &path)?;
    let file = match fs::File::open(&path) {
        Ok(file) => file,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Cannot read the Antigravity sign-in".into()),
    };
    let mut raw = Vec::new();
    let read = file.take(256 * 1024 + 1).read_to_end(&mut raw);
    if read.is_err() || raw.len() > 256 * 1024 {
        credential_lease::wipe(&mut raw);
        return Err("Invalid Antigravity sign-in file".into());
    }
    Ok(Some(raw))
}

pub(crate) fn personal_access_token(root: &Path) -> Result<Option<String>, String> {
    let Some(mut raw) = read_grant(root)? else {
        return Ok(None);
    };
    let grant = serde_json::from_slice::<Value>(&raw);
    credential_lease::wipe(&mut raw);
    let grant = grant.map_err(|_| "Cannot parse the Antigravity sign-in")?;
    if grant["auth_method"] != "consumer" {
        return Ok(None);
    }
    Ok(grant
        .pointer("/token/access_token")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned))
}

pub(crate) fn personal_grant(root: &Path) -> Result<bool, String> {
    Ok(personal_access_token(root)?.is_some())
}

pub(crate) fn require_personal_grant(root: &Path) -> Result<(), String> {
    if personal_grant(root)? {
        Ok(())
    } else {
        Err(SIGN_IN.into())
    }
}

/// Which sign-in the stored grant is: a digest of its refresh token, which
/// stays the same while the CLI renews the access token.
fn grant_identity(root: &Path) -> Option<String> {
    let mut raw = read_grant(root).ok()??;
    let grant = serde_json::from_slice::<Value>(&raw);
    credential_lease::wipe(&mut raw);
    grant
        .ok()?
        .pointer("/token/refresh_token")
        .and_then(Value::as_str)
        .filter(|token| !token.is_empty())
        .map(execution::digest)
}

/// The sign-in the CLI last verified in this run of the app.
static VERIFIED_GRANT: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// What a sign-in check says once `verified`, the last sign-in the CLI
/// confirmed, is taken into account. The CLI asks Google, and Google's
/// service goes silent for minutes at a time (12-23): a check nobody answered
/// says nothing about a sign-in that was confirmed before it, and reading it
/// as "sign-in required" took every Google model out of the app.
fn settle_sign_in(
    verified: &mut Option<String>,
    grant: Option<String>,
    answer: AuthStatus,
) -> AuthStatus {
    match answer {
        AuthStatus::Authenticated => *verified = grant,
        AuthStatus::NotAuthenticated => *verified = None,
        _ if grant.is_some() && *verified == grant => return AuthStatus::Authenticated,
        _ => {}
    }
    answer
}

async fn request(
    root: &Path,
    shell_env: HashMap<String, String>,
    method: &str,
    params: Value,
    limit: Duration,
) -> Result<Value, Value> {
    let unavailable = || json!({"code": -32603, "message":"Antigravity CLI did not answer"});
    let operation = async {
        let _account = ACCOUNT_REQUEST.lock().await;
        let mut env = SpawnEnv {
            shell_env,
            extra_env: vec![],
            remove_env: vec![],
            prepend_dirs: vec![],
        };
        account_scope(root, &mut env).map_err(|_| unavailable())?;
        let (events, _rx) = mpsc::unbounded_channel();
        let bridge = Bridge::spawn(
            harness::harness(ID).expect("registered Antigravity harness"),
            &env,
            events,
        )
        .await
        .map_err(|_| unavailable())?;
        let result = bridge.request_within(method, params, Some(limit)).await;
        bridge.kill();
        result
    };
    timeout(limit, operation)
        .await
        .unwrap_or_else(|_| Err(unavailable()))
}

pub(crate) async fn auth_status(app: &AppHandle, env: HashMap<String, String>) -> AuthStatus {
    let Ok(root) = flock_root::app_root(app) else {
        return AuthStatus::Unknown;
    };
    match personal_grant(&root) {
        Ok(false) => return AuthStatus::NotAuthenticated,
        Err(_) => return AuthStatus::Unknown,
        Ok(true) => {}
    }
    let answer = match request(
        &root,
        env,
        "session/list",
        json!({}),
        Duration::from_secs(15),
    )
    .await
    {
        Ok(answer) if answer["sessions"].is_array() => AuthStatus::Authenticated,
        Err(error) if error["code"] == -32000 && error["message"] == "Authentication required" => {
            AuthStatus::NotAuthenticated
        }
        _ => AuthStatus::Unknown,
    };
    let settled = settle_sign_in(
        &mut VERIFIED_GRANT
            .lock()
            .unwrap_or_else(|error| error.into_inner()),
        grant_identity(&root),
        answer.clone(),
    );
    if settled != answer {
        log::warn!(
            "[agent-host] Antigravity CLI did not answer the sign-in check; the sign-in it verified before stands"
        );
    }
    settled
}

/// The text of a failure `agy` writes into the reply. It reports a turn that
/// failed as an agent message of its own, "\n\u{26a0} <reason>\n", and then answers
/// the prompt with a plain `end_turn`, so the failure would read as the
/// model's answer (12-23: "failed to construct executor: unknown model key").
pub(super) fn failure_notice(update: &Value) -> Option<&str> {
    if update["sessionUpdate"] != "agent_message_chunk" || update["content"]["type"] != "text" {
        return None;
    }
    failure_text(update["content"]["text"].as_str()?)
}

/// The reason in a message that is nothing but `agy`'s failure notice.
pub(super) fn failure_text(said: &str) -> Option<&str> {
    said.strip_prefix("\n\u{26a0} ")?
        .strip_suffix('\n')
        .map(str::trim)
        .filter(|reason| !reason.is_empty())
}

/// The prompt error the host answers with instead of the `end_turn` of a turn
/// that ended on [`failure_notice`] `reason`: the kinds the Claude and Codex
/// bridges report, so account routing and the renderer treat all alike.
pub(super) fn turn_error(reason: &str) -> Value {
    let said = reason.to_ascii_lowercase();
    // "5-hour third-party usage limit reached. ... Resets in 3h41m34s."
    // "Individual quota reached. ... Resets in 4h20m34s."
    let quota = said.contains("usage limit reached") || said.contains("quota reached");
    // The CLI resolves a model against the list Google sends it. Without one
    // it knows no model at all, whichever the chat is on.
    let no_models = said.starts_with("failed to construct executor");
    let mut error = protocol::error_with_data(
        protocol::INTERNAL_ERROR,
        if no_models {
            NO_MODEL_SERVICE.to_string()
        } else {
            format!("Google Antigravity: {reason}")
        },
        json!({
            "errorKind": if quota { "quota_exhausted" } else { "provider_failure" },
            "antigravityTurnError": reason,
        }),
    );
    if no_models {
        error["data"]["modelsUnavailable"] = json!(true);
    }
    error
}

const NO_MODEL_SERVICE: &str = "Google's model service did not answer, so Antigravity has no \
     models to run. The Google sign-in and the chat's model are unchanged. Try again in a \
     few minutes.";

/// `agy` opened a session that lists no model: Google's model service did not
/// answer it. Such a session refuses every model and every prompt, so whatever
/// message was waiting for it is still the sender's: it stays first in the
/// chat's queue and is sent again (LAWS/CHAT.md), which is why the renderer
/// gets the kind of a wait whichever request met the outage.
pub(super) fn no_models_error() -> Value {
    protocol::error_with_data(
        protocol::INTERNAL_ERROR,
        NO_MODEL_SERVICE,
        json!({
            "kind": protocol::OUTAGE_WAIT,
            "type": protocol::OUTAGE_WAIT,
            "errorKind": "provider_failure",
            "modelsUnavailable": true,
            "dispatchStarted": false,
            "promptNotAccepted": true,
        }),
    )
}

pub(super) fn is_no_models_error(error: &Value) -> bool {
    error["data"]["modelsUnavailable"] == true
}

pub(crate) const MIN_SUPPORTED_VERSION: &str = "1.5.18";
pub(crate) const UPDATE_COMMAND: &str = "agy update";

fn parse_version_text(raw: &str) -> Option<semver::Version> {
    let token = raw.trim().strip_prefix('v').unwrap_or(raw.trim());
    semver::Version::parse(token).ok()
}

pub(crate) fn supports_usage(version: &[u8]) -> bool {
    std::str::from_utf8(version)
        .ok()
        .and_then(parse_version_text)
        .is_some_and(|v| v >= semver::Version::new(1, 5, 18))
}

pub(crate) fn version_update_available(installed: &str, latest: &str) -> bool {
    match (parse_version_text(installed), parse_version_text(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

fn manifest_platform() -> Option<&'static str> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => Some("windows_amd64"),
        ("windows", "aarch64") => Some("windows_arm64"),
        ("macos", "aarch64") => Some("darwin_arm64"),
        ("macos", "x86_64") => Some("darwin_amd64"),
        ("linux", "x86_64") => Some("linux_amd64"),
        ("linux", "aarch64") => Some("linux_arm64"),
        _ => None,
    }
}

/// Read the installed `agy` semver locally without touching the network.
pub(crate) async fn installed_version(
    executable: &Path,
    shell_env: &HashMap<String, String>,
) -> Option<String> {
    let env = SpawnEnv {
        shell_env: shell_env.clone(),
        prepend_dirs: vec![],
        extra_env: vec![],
        remove_env: vec![],
    };
    let cwd = std::env::temp_dir();
    let (ok, out) = tokio::time::timeout(
        Duration::from_secs(5),
        cli_output(executable, &env, &cwd, &["--version"], 256),
    )
    .await
    .ok()?
    .ok()?;
    if !ok {
        return None;
    }
    let raw = std::str::from_utf8(&out).ok()?;
    parse_version_text(raw).map(|v| v.to_string())
}

/// Query the official Antigravity CLI auto-updater manifest (`agy update`
/// endpoint embedded in the Google Antigravity CLI) for the latest release.
/// Called only on explicit freshness checks, never on local-first doctor reads.
pub(crate) async fn latest_release_version() -> Option<String> {
    let platform = manifest_platform()?;
    let url = format!(
        "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/{platform}.json"
    );
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .ok()?;
    let mut response = client
        .get(url)
        .header("Accept", "application/json")
        .send()
        .await
        .ok()?;
    if response.status().as_u16() != 200 {
        return None;
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if body.len().saturating_add(chunk.len()) > 16 * 1024 {
            return None;
        }
        body.extend_from_slice(&chunk);
    }
    let doc: Value = serde_json::from_slice(&body).ok()?;
    let version = doc.get("version").and_then(Value::as_str)?;
    parse_version_text(version).map(|v| v.to_string())
}

/// Capture only the bounded stdout of a native agy command. Stderr can
/// include a login URL and must not reach Flock's logs or renderer.
async fn cli_output(
    executable: &Path,
    env: &SpawnEnv,
    cwd: &Path,
    args: &[&str],
    max_bytes: u64,
) -> Result<(bool, Vec<u8>), String> {
    use std::process::Stdio;
    use tokio::io::AsyncReadExt;
    let spec = harness::harness(ID).expect("registered Antigravity harness");
    let mut command = tokio::process::Command::new(executable);
    super::bridge::apply_env(command.as_std_mut(), spec, env, false);
    command
        .current_dir(cwd)
        .args(args)
        // The CLI's SSH login flow prints a code URL instead of opening a
        // browser. With no stdin a background status read cannot complete it.
        .env("SSH_CONNECTION", "127.0.0.1 1 127.0.0.1 22")
        .env("AGY_CLI_NONINTERACTIVE_HEADLESS", "1")
        .env("AGY_CLI_DISABLE_AUTO_UPDATE", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    crate::services::process::apply_no_window_async(&mut command);
    let mut child = command
        .spawn()
        .map_err(|_| "Cannot start Antigravity CLI for usage")?;
    let _tree = crate::services::process::ProcessTree::contain(&child);
    let stdout = child
        .stdout
        .take()
        .ok_or("Cannot read Antigravity CLI output")?;
    let mut bytes = Vec::new();
    stdout
        .take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| "Cannot read Antigravity CLI output")?;
    if bytes.len() as u64 > max_bytes {
        return Err("Antigravity CLI usage response exceeded the size limit".into());
    }
    let status = child
        .wait()
        .await
        .map_err(|_| "Cannot read Antigravity CLI exit status")?;
    Ok((status.success(), bytes))
}

/// agy implements /usage itself. Older binaries may forward a slash command
/// as a model prompt, so check the same executable before invoking it. Explicit
/// session settings enable the built-in even if slash commands are disabled in
/// the saved CLI settings.
pub(crate) async fn usage(app: &AppHandle) -> Result<Value, String> {
    use crate::services::{env_key, path_env};
    let root = flock_root::app_root(app)?;
    let operation = async {
        let _account = ACCOUNT_REQUEST.lock().await;
        require_personal_grant(&root)?;
        let mut env = SpawnEnv {
            shell_env: managed_acp_tools::provider_env(app).await,
            extra_env: vec![],
            prepend_dirs: vec![],
            remove_env: vec![],
        };
        account_scope(&root, &mut env)?;
        let spec = harness::harness(ID).expect("registered Antigravity harness");
        let executable = path_env::resolve_executable(
            spec.command,
            &env.prepend_dirs,
            env_key::get(&env.shell_env, "PATH"),
        )
        .ok_or("Antigravity CLI is not installed")?;
        let cwd = profile(&root).join("usage");
        flock_root::reject_document_links(&root, &cwd)?;
        fs::create_dir_all(&cwd).map_err(|_| "Cannot create Antigravity usage directory")?;
        let (ok, version) = cli_output(&executable, &env, &cwd, &["--version"], 256).await?;
        if !ok || !supports_usage(&version) {
            return Err("Reading usage requires Antigravity CLI 1.5.18 or newer".into());
        }
        let (ok, bytes) = cli_output(&executable, &env, &cwd, USAGE_ARGS, 1024 * 1024).await?;
        let value: Value =
            serde_json::from_slice(&bytes).map_err(|_| "Invalid Antigravity CLI usage response")?;
        if !ok && value["status"] != "ERROR" {
            return Err("Antigravity CLI could not report usage".into());
        }
        Ok(value)
    };
    timeout(Duration::from_secs(25), operation)
        .await
        .map_err(|_| "Antigravity CLI usage request timed out")?
}

/// Private staging folder inside the Flock Antigravity profile that wipes its
/// staged OAuth grant copy in place and removes itself on drop.
struct RenewalStaging {
    root: PathBuf,
    dir: PathBuf,
}

fn wipe_and_remove_staging(root: &Path, dir: &Path) {
    use std::io::Write;
    let grant = dir.join(GRANT);
    if flock_root::reject_document_links(root, &grant).is_ok() {
        if let Ok(meta) = fs::symlink_metadata(&grant) {
            if meta.is_file() {
                let len = usize::try_from(meta.len().min(256 * 1024)).unwrap_or(0);
                if let Ok(mut file) = fs::OpenOptions::new().write(true).open(&grant) {
                    let _ = file.write_all(&vec![0_u8; len]);
                    let _ = file.sync_data();
                }
            }
            if let Err(error) = fs::remove_file(&grant) {
                log::warn!("[antigravity] could not remove staged renewal grant: {error}");
            }
        }
    }
    if let Err(error) = fs::remove_dir_all(dir) {
        if error.kind() != ErrorKind::NotFound {
            log::warn!(
                "[antigravity] could not remove staging directory {}: {error}",
                dir.display()
            );
        }
    }
}

impl Drop for RenewalStaging {
    fn drop(&mut self) {
        wipe_and_remove_staging(&self.root, &self.dir);
    }
}

/// Removes any leftover `.renew-*` staging folders left behind by a prior
/// crash or process kill before starting a new renewal.
fn cleanup_stale_renewals(root: &Path) {
    let home = profile(root);
    let Ok(entries) = fs::read_dir(&home) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if !name.starts_with(".renew-") {
            continue;
        }
        let path = entry.path();
        if fs::symlink_metadata(&path).is_ok_and(|meta| meta.is_dir()) {
            wipe_and_remove_staging(root, &path);
        }
    }
}

fn parse_grant_expiry_ms(grant: &Value) -> Option<i64> {
    grant
        .pointer("/token/expiry")
        .and_then(Value::as_str)
        .and_then(|stamp| chrono::DateTime::parse_from_rfc3339(stamp).ok())
        .map(|stamp| stamp.timestamp_millis())
}

/// Rewrites a consumer grant copy with an empty access token and epoch expiry
/// so `agy -p /usage` refreshes it immediately in an isolated staging home
/// without touching the live grant until the refreshed file is validated.
fn prepare_forced_refresh_grant(raw: &[u8]) -> Result<(Vec<u8>, i64, String), String> {
    let mut doc: Value =
        serde_json::from_slice(raw).map_err(|_| "Cannot parse the Antigravity sign-in")?;
    if doc["auth_method"] != "consumer" {
        return Err(SIGN_IN.into());
    }
    let before_expiry = parse_grant_expiry_ms(&doc).unwrap_or(0);
    let token = doc
        .get_mut("token")
        .and_then(Value::as_object_mut)
        .ok_or("Cannot parse the Antigravity sign-in")?;
    let before_refresh = token
        .get("refresh_token")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .ok_or(
            "Antigravity sign-in has no refresh token; sign in again in Settings > AI providers",
        )?;
    token.insert("access_token".into(), json!(""));
    token.insert("expiry".into(), json!("1970-01-01T00:00:00Z"));
    let bytes = serde_json::to_vec(&doc).map_err(|error| error.to_string())?;
    Ok((bytes, before_expiry, before_refresh))
}

/// Decides whether the refreshed grant may replace the current canonical grant:
/// fails closed if the canonical grant was deleted, unreadable, or switched to
/// a different Google account while renewal ran; skips writing when another
/// process already saved an equal or newer expiry for the same account.
fn canonical_commit_allowed(
    current_raw: Option<&[u8]>,
    expected_refresh_token: &str,
    after_expiry_ms: i64,
) -> Result<bool, String> {
    let Some(current_raw) = current_raw else {
        return Err(SIGN_IN.into());
    };
    let doc: Value =
        serde_json::from_slice(current_raw).map_err(|_| "Cannot parse the Antigravity sign-in")?;
    if doc["auth_method"] != "consumer" {
        return Err(SIGN_IN.into());
    }
    let current_refresh = doc
        .pointer("/token/refresh_token")
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or("Antigravity sign-in changed during renewal")?;
    if current_refresh != expected_refresh_token {
        return Err(provider_accounts::AUTHORIZATION_CHANGING.into());
    }
    let current_expiry = parse_grant_expiry_ms(&doc).unwrap_or(0);
    Ok(after_expiry_ms > current_expiry)
}

fn validate_refreshed_grant(raw: &[u8], before_expiry_ms: i64, now_ms: i64) -> Result<i64, String> {
    let doc: Value = serde_json::from_slice(raw)
        .map_err(|_| "Antigravity CLI wrote an unreadable refreshed sign-in")?;
    if doc["auth_method"] != "consumer"
        || doc.pointer("/token/token_type").and_then(Value::as_str) != Some("Bearer")
    {
        return Err("Antigravity CLI did not return a personal Google sign-in".into());
    }
    if doc
        .pointer("/token/access_token")
        .and_then(Value::as_str)
        .is_none_or(str::is_empty)
    {
        return Err("Antigravity CLI did not return a new access token".into());
    }
    if doc
        .pointer("/token/refresh_token")
        .and_then(Value::as_str)
        .is_none_or(str::is_empty)
    {
        return Err("Antigravity CLI dropped the refresh token during renewal".into());
    }
    let after_expiry =
        parse_grant_expiry_ms(&doc).ok_or("Antigravity CLI returned an invalid token expiry")?;
    if after_expiry <= before_expiry_ms || after_expiry <= now_ms {
        return Err("Antigravity CLI returned no newer Google access token".into());
    }
    Ok(after_expiry)
}

/// Refreshes the Flock Antigravity consumer OAuth grant in a private staging
/// directory via `agy -p /usage` (zero model calls) and atomically replaces
/// the canonical grant once validated. Google consumer refresh tokens are
/// non-rotating and issuing a fresh access token does not revoke active tokens
/// held by open chats or live sandbox leases.
pub(crate) async fn renew_grant(app: &AppHandle) -> Result<(), String> {
    use crate::services::{env_key, path_env};
    let root = flock_root::app_root(app)?;
    let operation = async {
        let _account = ACCOUNT_REQUEST.lock().await;
        cleanup_stale_renewals(&root);
        if provider_accounts::account_change_in_progress(ACCOUNT_ID) {
            return Err(provider_accounts::AUTHORIZATION_CHANGING.into());
        }
        let mut before_raw = read_grant(&root)?.ok_or_else(|| SIGN_IN.to_owned())?;
        let prepared = prepare_forced_refresh_grant(&before_raw);
        credential_lease::wipe(&mut before_raw);
        let (mut staged_bytes, before_expiry, before_refresh) = prepared?;
        let mut before_refresh_bytes = before_refresh.into_bytes();

        let home = profile(&root);
        flock_root::reject_document_links(&root, &home.join(GRANT))?;
        fs::create_dir_all(&home).map_err(|_| "Cannot create the Antigravity account directory")?;
        provider_accounts::protect_directory(&home)?;

        let staging_dir = home.join(format!(".renew-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&staging_dir).map_err(|_| "Cannot create Antigravity renewal directory")?;
        let _cleanup = RenewalStaging {
            root: root.clone(),
            dir: staging_dir.clone(),
        };
        provider_accounts::protect_directory(&staging_dir)?;

        let staged_grant = staging_dir.join(GRANT);
        flock_root::reject_document_links(&root, &staged_grant)?;
        fs::create_dir_all(staged_grant.parent().expect("staged grant directory"))
            .map_err(|_| "Cannot prepare Antigravity renewal directory")?;
        let write_staged = provider_accounts::atomic_write(&staged_grant, &staged_bytes);
        credential_lease::wipe(&mut staged_bytes);
        write_staged?;

        let mut env = SpawnEnv {
            shell_env: managed_acp_tools::provider_env(app).await,
            extra_env: vec![],
            prepend_dirs: vec![],
            remove_env: vec![],
        };
        for key in ["HOME", "USERPROFILE"] {
            env.extra_env
                .push((key.to_owned(), staging_dir.to_string_lossy().into_owned()));
        }
        let spec = harness::harness(ID).expect("registered Antigravity harness");
        let executable = path_env::resolve_executable(
            spec.command,
            &env.prepend_dirs,
            env_key::get(&env.shell_env, "PATH"),
        )
        .ok_or("Antigravity CLI is not installed")?;
        let (ok, version) =
            cli_output(&executable, &env, &staging_dir, &["--version"], 256).await?;
        if !ok || !supports_usage(&version) {
            return Err("Renewing Google sign-in requires Antigravity CLI 1.5.18 or newer".into());
        }
        let _ = cli_output(&executable, &env, &staging_dir, USAGE_ARGS, 1024 * 1024).await?;

        flock_root::reject_document_links(&root, &staged_grant)?;
        let file = fs::File::open(&staged_grant)
            .map_err(|_| "Antigravity CLI did not produce a refreshed sign-in")?;
        let mut refreshed_raw = Vec::new();
        let read = file.take(256 * 1024 + 1).read_to_end(&mut refreshed_raw);
        if read.is_err() || refreshed_raw.len() > 256 * 1024 {
            credential_lease::wipe(&mut refreshed_raw);
            return Err("Invalid Antigravity refreshed sign-in file".into());
        }
        let now_ms = chrono::Utc::now().timestamp_millis();
        let validated = validate_refreshed_grant(&refreshed_raw, before_expiry, now_ms);
        let after_expiry = match validated {
            Ok(expiry) => expiry,
            Err(error) => {
                credential_lease::wipe(&mut refreshed_raw);
                return Err(error);
            }
        };

        if provider_accounts::account_change_in_progress(ACCOUNT_ID) {
            credential_lease::wipe(&mut refreshed_raw);
            credential_lease::wipe(&mut before_refresh_bytes);
            return Err(provider_accounts::AUTHORIZATION_CHANGING.into());
        }
        // Fail closed if the canonical grant was deleted, unreadable, or
        // replaced by another Google sign-in while renewal ran; skip writing
        // if another active process already saved a newer expiry.
        let current = read_grant(&root);
        let expected_refresh = std::str::from_utf8(&before_refresh_bytes).unwrap_or("");
        let should_commit = match current {
            Ok(Some(mut current_raw)) => {
                let decision =
                    canonical_commit_allowed(Some(&current_raw), expected_refresh, after_expiry);
                credential_lease::wipe(&mut current_raw);
                decision
            }
            Ok(None) => canonical_commit_allowed(None, expected_refresh, after_expiry),
            Err(error) => Err(error),
        };
        credential_lease::wipe(&mut before_refresh_bytes);
        match should_commit {
            Ok(false) => {
                credential_lease::wipe(&mut refreshed_raw);
                return Ok(());
            }
            Err(error) => {
                credential_lease::wipe(&mut refreshed_raw);
                return Err(error);
            }
            Ok(true) => {}
        }
        let canonical = home.join(GRANT);
        flock_root::reject_document_links(&root, &canonical)?;
        let commit = provider_accounts::atomic_write(&canonical, &refreshed_raw);
        credential_lease::wipe(&mut refreshed_raw);
        commit
    };
    timeout(Duration::from_secs(25), operation)
        .await
        .map_err(|_| "Antigravity CLI sign-in renewal timed out")?
}

pub(crate) async fn login(app: &AppHandle) -> Result<(), String> {
    let root = flock_root::app_root(app)?;
    let env = managed_acp_tools::provider_env(app).await;
    request(
        &root,
        env.clone(),
        "authenticate",
        json!({"methodId":"oauth-personal"}),
        Duration::from_secs(300),
    )
    .await
    .map_err(|_| {
        "Google Antigravity sign-in did not complete. Retry sign-in in Settings > AI providers."
    })?;
    if auth_status(app, env).await != AuthStatus::Authenticated {
        return Err("The Antigravity CLI could not verify the personal Google sign-in.".into());
    }
    Ok(())
}

pub(crate) async fn logout(app: &AppHandle) -> Result<(), String> {
    let root = flock_root::app_root(app)?;
    request(
        &root,
        managed_acp_tools::provider_env(app).await,
        "logout",
        json!({}),
        Duration::from_secs(20),
    )
    .await
    .map(|_| ())
    .map_err(|_| "The Antigravity CLI could not sign out.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn antigravity_usage_requires_a_cli_with_native_usage_support() {
        assert!(supports_usage(b"1.5.18\r\n"));
        assert!(supports_usage(b"1.6.0"));
        for invalid in [b"1.5.17".as_slice(), b"1.5.18-alpha", b"unknown"] {
            assert!(!supports_usage(invalid));
        }
    }

    #[cfg(all(windows, feature = "flockctl"))]
    #[test]
    fn chat_commands_have_a_scoped_output_guard_and_keep_existing_hooks() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let hooks = profile(root).join(".gemini/config/hooks.json");
        fs::create_dir_all(hooks.parent().unwrap()).unwrap();
        let existing = json!({"enabled": false, "Stop": []});
        fs::write(&hooks, json!({"custom": existing}).to_string()).unwrap();
        let mut env = SpawnEnv {
            shell_env: HashMap::new(),
            prepend_dirs: vec![],
            extra_env: vec![],
            remove_env: vec![],
        };
        account_scope(root, &mut env).unwrap();
        let monitor = root.join("Flock Tools/flock-monitor.exe");
        protect_command_output(root, &mut env, &monitor).unwrap();
        let content = fs::read(&hooks).unwrap();
        let document: Value = serde_json::from_slice(&content).unwrap();
        assert_eq!(document["custom"], existing);
        let guard = &document["flock-command-output"]["PreToolUse"][0];
        assert_eq!(guard["matcher"], "run_command");
        assert_eq!(
            guard["hooks"][0]["command"],
            r#""%FLOCK_AGY_MONITOR%" antigravity-hook"#
        );
        assert!(env
            .extra_env
            .iter()
            .any(|(key, value)| key == "FLOCK_AGY_MONITOR" && Path::new(value).is_absolute()));
        // A second chat must not replace the document with identical bytes.
        fs::File::options()
            .write(true)
            .open(&hooks)
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH)
            .unwrap();
        protect_command_output(root, &mut env, &monitor).unwrap();
        assert_eq!(
            fs::metadata(&hooks).unwrap().modified().unwrap(),
            std::time::UNIX_EPOCH
        );
        assert_eq!(fs::read(hooks).unwrap(), content);
    }

    #[cfg(all(windows, feature = "flockctl"))]
    #[test]
    fn new_profile_gets_a_guard_but_unrecognized_hooks_are_preserved() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let hooks = profile(root).join(".gemini/config/hooks.json");
        let monitor = root.join("flock-monitor.exe");
        let mut env = SpawnEnv {
            shell_env: HashMap::new(),
            prepend_dirs: vec![],
            extra_env: vec![],
            remove_env: vec![],
        };
        account_scope(root, &mut env).unwrap();
        assert!(!hooks.exists());
        protect_command_output(root, &mut env, &monitor).unwrap();
        assert!(hooks.is_file());
        for original in ["{", r#"{"flock-command-output":{"enabled":false}}"#] {
            fs::write(&hooks, original).unwrap();
            env.extra_env.clear();
            assert!(protect_command_output(root, &mut env, &monitor).is_err());
            assert!(env.extra_env.is_empty());
            assert_eq!(fs::read_to_string(&hooks).unwrap(), original);
        }
    }

    #[test]
    fn only_the_private_consumer_profile_counts_as_an_antigravity_sign_in() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert!(!personal_grant(root).unwrap());
        let path = profile(root).join(GRANT);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        for method in ["gemini-api-key", "oauth-business", "agent-platform"] {
            fs::write(
                &path,
                json!({"auth_method":method, "token":{"access_token":"fixture"}}).to_string(),
            )
            .unwrap();
            assert!(require_personal_grant(root).is_err());
        }
        fs::write(
            &path,
            br#"{"auth_method":"consumer","token":{"access_token":"fixture"}}"#,
        )
        .unwrap();
        require_personal_grant(root).unwrap();
        let mut env = SpawnEnv {
            shell_env: HashMap::new(),
            prepend_dirs: vec![],
            extra_env: vec![],
            remove_env: vec![],
        };
        account_scope(root, &mut env).unwrap();
        for key in ["HOME", "USERPROFILE"] {
            assert!(env
                .extra_env
                .contains(&(key.into(), profile(root).to_string_lossy().into_owned())));
        }
        let harness = harness::harness(ID).unwrap();
        assert!(harness.models.is_empty());
        assert_eq!(harness.command, "agy");
        assert!(harness.env_remove.contains(&"GEMINI_API_KEY"));
        assert!(harness.env_remove.contains(&"AGY_ADC_AUTH"));
        assert!(harness
            .env
            .contains(&("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "1")));
        // With auto-update on, the bridge launches a second agy on its first
        // session, and Windows hands that console to a terminal window.
        assert!(harness.env.contains(&("AGY_CLI_DISABLE_AUTO_UPDATE", "1")));
    }

    #[test]
    fn forced_refresh_staging_and_validation_preserve_consumer_grant() {
        let original = json!({
            "auth_method": "consumer",
            "id_token_email": "test@example.invalid",
            "token": {
                "access_token": "old-access",
                "refresh_token": "kept-refresh",
                "token_type": "Bearer",
                "expiry": "2026-12-19T06:00:00Z"
            }
        });
        let (staged, before, before_refresh) =
            prepare_forced_refresh_grant(original.to_string().as_bytes()).unwrap();
        let staged_doc: Value = serde_json::from_slice(&staged).unwrap();
        assert_eq!(staged_doc["auth_method"], "consumer");
        assert_eq!(staged_doc["id_token_email"], "test@example.invalid");
        assert_eq!(staged_doc["token"]["access_token"], "");
        assert_eq!(staged_doc["token"]["refresh_token"], "kept-refresh");
        assert_eq!(before_refresh, "kept-refresh");
        assert_eq!(staged_doc["token"]["expiry"], "1970-01-01T00:00:00Z");

        // Refreshed grant with newer expiry succeeds.
        let refreshed = json!({
            "auth_method": "consumer",
            "id_token_email": "test@example.invalid",
            "token": {
                "access_token": "new-access",
                "refresh_token": "kept-refresh",
                "token_type": "Bearer",
                "expiry": "2026-12-19T07:00:00Z"
            }
        });
        let now = before - 10 * 60_000;
        let after =
            validate_refreshed_grant(refreshed.to_string().as_bytes(), before, now).unwrap();
        assert!(after > before);

        // Canonical commit fails closed if deleted or switched to another
        // refresh token, and skips overwriting a newer token for the same account.
        assert!(canonical_commit_allowed(None, "kept-refresh", after).is_err());
        assert_eq!(
            canonical_commit_allowed(Some(original.to_string().as_bytes()), "kept-refresh", after),
            Ok(true)
        );
        assert_eq!(
            canonical_commit_allowed(
                Some(refreshed.to_string().as_bytes()),
                "kept-refresh",
                after
            ),
            Ok(false)
        );
        let mut other_account = original.clone();
        other_account["token"]["refresh_token"] = json!("different-account-refresh");
        assert!(canonical_commit_allowed(
            Some(other_account.to_string().as_bytes()),
            "kept-refresh",
            after
        )
        .is_err());

        // Stale `.renew-*` staging folders are cleaned up safely.
        let dir = tempfile::tempdir().unwrap();
        let stale = profile(dir.path()).join(".renew-stale-test");
        let stale_grant = stale.join(GRANT);
        fs::create_dir_all(stale_grant.parent().unwrap()).unwrap();
        fs::write(&stale_grant, original.to_string()).unwrap();
        cleanup_stale_renewals(dir.path());
        assert!(!stale.exists());

        // Missing refresh token, dropped refresh token, or non-advancing expiry are refused.
        let mut no_refresh = original.clone();
        no_refresh["token"]["refresh_token"] = json!("");
        assert!(prepare_forced_refresh_grant(no_refresh.to_string().as_bytes()).is_err());
        assert!(validate_refreshed_grant(no_refresh.to_string().as_bytes(), before, now).is_err());
        assert!(validate_refreshed_grant(original.to_string().as_bytes(), before, now).is_err());

        let mut wrong_method = refreshed.clone();
        wrong_method["auth_method"] = json!("oauth-business");
        assert!(
            validate_refreshed_grant(wrong_method.to_string().as_bytes(), before, now).is_err()
        );
    }

    #[test]
    fn only_the_clis_own_failure_message_reads_as_one() {
        let chunk = |text: &str| json!({"sessionUpdate":"agent_message_chunk","messageId":"step-1","content":{"type":"text","text":text}});
        assert_eq!(
            failure_notice(&chunk(
                "\n\u{26a0} failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found\n"
            )),
            Some("failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found")
        );
        for ordinary in [
            "OK",
            "\u{26a0} Check the backup first.",
            "The build passed.\n\u{26a0} One warning is left.\n",
            "\n\u{26a0} \n",
        ] {
            assert_eq!(failure_notice(&chunk(ordinary)), None, "{ordinary:?}");
        }
        let mut thought = chunk("\n\u{26a0} failed\n");
        thought["sessionUpdate"] = json!("agent_thought_chunk");
        assert_eq!(failure_notice(&thought), None);
    }

    #[test]
    fn a_failure_message_becomes_the_error_it_reports() {
        use crate::services::provider_account_status::{is_quota_error, is_rate_limit_error};
        for limit in [
            "5-hour third-party usage limit reached. Switch to Gemini models or wait for your limit to reset. Resets in 3h41m34s.",
            "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 4h20m34s.",
        ] {
            let error = turn_error(limit);
            assert!(is_quota_error(&error), "{limit}");
            assert_eq!(error["message"], format!("Google Antigravity: {limit}"));
        }
        // Google's service sent the CLI no model list: the operator reads
        // what happened, not the CLI's internal key.
        for lost in [
            "failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found",
            "failed to construct executor: plan model not specified; you must specify a valid model",
        ] {
            let error = turn_error(lost);
            assert!(!is_quota_error(&error) && !is_rate_limit_error(&error));
            let message = error["message"].as_str().unwrap();
            assert!(message.starts_with("Google's model service did not answer"));
            assert!(!message.contains("MODEL_PLACEHOLDER"));
            // Whether the message was taken shows only after the turn.
            assert!(!message.contains("sent"));
            assert_eq!(error["data"]["antigravityTurnError"], lost);
            assert!(is_no_models_error(&error));
        }
        let other = turn_error("NOT_FOUND (code 404): Requested entity was not found.");
        assert_eq!(other["data"]["errorKind"], "provider_failure");
        assert_eq!(
            other["message"],
            "Google Antigravity: NOT_FOUND (code 404): Requested entity was not found."
        );
    }

    #[test]
    fn a_session_without_models_leaves_the_message_to_its_queue() {
        let error = no_models_error();
        assert!(is_no_models_error(&error));
        assert_eq!(error["data"]["dispatchStarted"], false);
        assert_eq!(error["data"]["promptNotAccepted"], true);
        assert_eq!(error["data"]["kind"], "provider_outage_wait");
    }

    #[test]
    fn a_sign_in_check_nobody_answered_keeps_the_sign_in_verified_before_it() {
        let grant = |name: &str| Some(name.to_string());
        let mut verified = None;
        // Nothing was confirmed yet, so silence stays silence.
        assert_eq!(
            settle_sign_in(&mut verified, grant("a"), AuthStatus::Unknown),
            AuthStatus::Unknown
        );
        settle_sign_in(&mut verified, grant("a"), AuthStatus::Authenticated);
        assert_eq!(
            settle_sign_in(&mut verified, grant("a"), AuthStatus::Unknown),
            AuthStatus::Authenticated
        );
        // Another account's sign-in, or none, was not the one confirmed.
        for other in [grant("b"), None] {
            assert_eq!(
                settle_sign_in(&mut verified, other, AuthStatus::Unknown),
                AuthStatus::Unknown
            );
        }
        // Google refusing the sign-in ends it.
        assert_eq!(
            settle_sign_in(&mut verified, grant("a"), AuthStatus::NotAuthenticated),
            AuthStatus::NotAuthenticated
        );
        assert_eq!(
            settle_sign_in(&mut verified, grant("a"), AuthStatus::Unknown),
            AuthStatus::Unknown
        );
    }

    #[test]
    fn antigravity_version_checks_handle_prereleases_and_updates() {
        assert!(supports_usage(b"1.6.1\n"));
        assert!(supports_usage(b"1.6.1-rc.1"));
        assert!(!supports_usage(b"1.5.18-beta.1"));
        assert!(!supports_usage(b"1.5.17"));
        assert!(version_update_available("1.6.0", "1.6.1"));
        assert!(!version_update_available("1.6.1", "1.6.1"));
        assert!(!version_update_available("1.6.2", "1.6.1"));
    }
}
