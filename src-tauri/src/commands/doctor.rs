//! Tauri command wrappers for the doctor health-check system.

use std::{
    collections::HashMap,
    fs,
    future::Future,
    path::{Path, PathBuf},
    process::{Output, Stdio},
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
#[cfg(windows)]
use tokio::process::Command;
use tokio::time::timeout;

use crate::services::{
    distro_bundle::DistroBundleState, env_key, managed_acp_tools, managed_node, path_env,
    provider_account_status::grok, shell_env,
};

use crate::commands::runtime_config::{RuntimeConfig, RuntimeConfigState, RuntimeDoctorConfig};

use doctor::types::{AuthStatus, InstallSource};
use doctor::CheckStatus;
pub use doctor::FixType;

const TOOLS_CATEGORY: &str = "tools";
const TOOLS_CATEGORY_LABEL: &str = "Tools";
const AGENTS_CATEGORY: &str = "agents";
const AGENTS_CATEGORY_LABEL: &str = "Agents";
const ENVIRONMENT_HEALTH_CATEGORY: &str = "environment-health";
const ENVIRONMENT_HEALTH_CATEGORY_LABEL: &str = "Environment Health";
// App-side safety net while the upstream doctor crate adds per-command
// timeouts. Keep these centralized so future tuning is a one-line change.
const DOCTOR_REPORT_TIMEOUT: Duration = Duration::from_secs(60);
const DOCTOR_FRESH_REPORT_TIMEOUT: Duration = Duration::from_secs(45);
const LOCAL_DOCTOR_COMMAND_TIMEOUT: Duration = Duration::from_secs(10);
const DOCTOR_TIMEOUT_CHECK_ID: &str = "doctor-timeout";
/// Local mirror of the crate's `AgentVersionInfo`, carried so the per-binary
/// (main CLI vs ACP bridge) version/install-source readout survives the
/// serialization boundary into the frontend. Field names and serde rename
/// match the crate exactly so the TS `AgentVersionInfo` deserializes correctly.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentVersionInfo {
    pub install_source: Option<InstallSource>,
    pub installed_version: Option<String>,
    pub latest_version: Option<String>,
    pub update_available: Option<bool>,
    pub self_updating: Option<bool>,
    /// Source-aware update command derived per readout from
    /// `(install_source, package_id)`. `Some` only when an update is both
    /// computable and actionable. Paired with `update_fix_type`.
    pub update_command: Option<String>,
    /// `FixType::UpdateMain` or `FixType::UpdateBridge`, matching the slot this
    /// readout occupies. Always paired with `update_command`.
    pub update_fix_type: Option<FixType>,
    /// Whether this binary resolves from Flock's managed ACP tools dir rather
    /// than a user install. Stamped by the doctor
    /// crate alongside `install_source == Bundled` when the caller supplies
    /// `RunChecksOptions::bundled_tools_dir`.
    pub bundled: Option<bool>,
}

impl From<doctor::types::AgentVersionInfo> for AgentVersionInfo {
    fn from(info: doctor::types::AgentVersionInfo) -> Self {
        Self {
            install_source: info.install_source,
            installed_version: info.installed_version,
            latest_version: info.latest_version,
            update_available: info.update_available,
            self_updating: info.self_updating,
            update_command: info.update_command,
            update_fix_type: info.update_fix_type,
            bundled: info.bundled,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorCheck {
    pub id: String,
    pub label: String,
    pub status: CheckStatus,
    pub message: String,
    pub fix_url: Option<String>,
    pub fix_command: Option<String>,
    pub fix_type: Option<FixType>,
    pub path: Option<String>,
    pub bridge_path: Option<String>,
    pub raw_output: Option<String>,
    pub auth_status: Option<AuthStatus>,
    pub installed_version: Option<String>,
    pub latest_version: Option<String>,
    pub update_available: Option<bool>,
    pub install_source: Option<InstallSource>,
    pub self_updating: Option<bool>,
    pub main: Option<AgentVersionInfo>,
    pub bridge: Option<AgentVersionInfo>,
    pub category: String,
    pub category_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorReport {
    pub checks: Vec<DoctorCheck>,
}

#[derive(Clone)]
struct LocalDoctorFix {
    fix_type: FixType,
    command: &'static str,
}

struct LocalCheckMeta {
    id: &'static str,
    label: &'static str,
    category: &'static str,
    category_label: &'static str,
    fix: Option<LocalDoctorFix>,
    fix_url: Option<&'static str>,
    debug_output: Option<&'static str>,
}

struct LocalPathCheck {
    meta: LocalCheckMeta,
    binary_name: &'static str,
    pass_message: &'static str,
    fail_message: &'static str,
    /// A sign-in probe for an agent CLI the doctor crate doesn't know. With
    /// one, an installed agent reports `auth_status` and offers `Auth` when
    /// signed out, exactly as the crate's probe-capable agents do.
    auth: Option<LocalAuthProbe>,
}

struct LocalAuthProbe {
    status: LocalAuthStatusProbe,
    /// Run by agent setup's sign-in action; never taken from the renderer.
    login_command: Option<&'static str>,
    signed_out_message: &'static str,
}

enum LocalAuthStatusProbe {
    Environment(fn(&HashMap<String, String>) -> AuthStatus),
    KimiAcp,
    Antigravity,
}

struct LocalCommandCheck {
    meta: LocalCheckMeta,
    command: &'static str,
    args: &'static [&'static str],
    pass_message_suffix: Option<&'static str>,
    fail_message: &'static str,
}

struct LocalCustomCheck {
    meta: LocalCheckMeta,
    run: fn(&LocalCheckMeta, &HashMap<String, String>) -> DoctorCheck,
}

struct LocalDoctorRegistry<'a> {
    path_checks: &'a [LocalPathCheck],
    command_checks: &'a [LocalCommandCheck],
    custom_checks: &'a [LocalCustomCheck],
}

const LOCAL_COMMAND_CHECKS: &[LocalCommandCheck] = &[];

// The vendor installer verifies the release checksum. Keep the PowerShell
// expression a single argument: cmd /c otherwise quotes it as literal text.
#[cfg(windows)]
const INSTALL_ANTIGRAVITY: &str = "powershell.exe -NoProfile -NonInteractive -Command Invoke-Expression(Invoke-RestMethod('https://antigravity.google/cli/install.ps1'))";
#[cfg(not(windows))]
const INSTALL_ANTIGRAVITY: &str = "curl -fsSL https://antigravity.google/cli/install.sh | bash";

const LOCAL_PATH_CHECKS: &[LocalPathCheck] = &[LocalPathCheck {
    meta: LocalCheckMeta {
        id: "ai-agent-zai",
        label: "Z.ai Coding Plan",
        category: AGENTS_CATEGORY,
        category_label: AGENTS_CATEGORY_LABEL,
        fix: Some(LocalDoctorFix {
            fix_type: FixType::Command,
            command: "npm install -g opencode-ai@1.19.6",
        }),
        fix_url: Some("https://docs.z.ai/devpack/tool/opencode"),
        debug_output: None,
    },
    binary_name: "opencode",
    pass_message: "OpenCode is available; connect a Z.ai Coding Plan account in Providers",
    fail_message: "Install OpenCode to use Z.ai Coding Plan",
    auth: None,
}, LocalPathCheck {
    meta: LocalCheckMeta {
        id: "ai-agent-grok",
        label: "Grok",
        category: AGENTS_CATEGORY,
        category_label: AGENTS_CATEGORY_LABEL,
        fix: Some(LocalDoctorFix {
            fix_type: FixType::Command,
            command: "npm install -g @xai-official/grok",
        }),
        fix_url: Some("https://docs.x.ai/build/cli/reference"),
        debug_output: None,
    },
    binary_name: "grok",
    pass_message: "Grok CLI is available for ACP sessions",
    fail_message: "Grok CLI is not on PATH; install the xAI Grok CLI, then run `grok login` or set XAI_API_KEY",
    auth: Some(LocalAuthProbe {
        status: LocalAuthStatusProbe::Environment(grok_auth_status),
        // A bare name: agent setup runs it through cmd.exe on the same
        // extended PATH this check resolves `grok` on.
        login_command: Some("grok login --oauth"),
        signed_out_message: "Grok CLI is installed but not signed in; sign in or set XAI_API_KEY",
    }),
}, LocalPathCheck {
    meta: LocalCheckMeta {
        id: "ai-agent-kimi",
        label: "Kimi Code",
        category: AGENTS_CATEGORY,
        category_label: AGENTS_CATEGORY_LABEL,
        fix: Some(LocalDoctorFix {
            fix_type: FixType::Command,
            command: "npm install -g @moonshot-ai/kimi-code",
        }),
        fix_url: Some("https://www.kimi.com/code/docs/en/kimi-code-cli/guides/getting-started"),
        debug_output: None,
    },
    binary_name: "kimi",
    pass_message: "Kimi Code is ready for ACP sessions",
    fail_message: "Kimi Code is not on PATH; install Kimi Code, then sign in",
    auth: Some(LocalAuthProbe {
        status: LocalAuthStatusProbe::KimiAcp,
        login_command: Some("kimi login"),
        signed_out_message: "Kimi Code is installed but not signed in; sign in to load your models",
    }),
}, LocalPathCheck {
    meta: LocalCheckMeta {
        id: "ai-agent-antigravity",
        label: "Google Antigravity",
        category: AGENTS_CATEGORY,
        category_label: AGENTS_CATEGORY_LABEL,
        fix: Some(LocalDoctorFix { fix_type: FixType::Command, command: INSTALL_ANTIGRAVITY }),
        fix_url: Some("https://antigravity.google/docs/getting-started"),
        debug_output: None,
    },
    binary_name: "agy",
    pass_message: "Antigravity CLI is signed in with a personal Google account",
    fail_message: "Install Antigravity CLI to sign in with your Google account",
    auth: Some(LocalAuthProbe {
        status: LocalAuthStatusProbe::Antigravity,
        login_command: None,
        signed_out_message: "Sign in with your personal Google account to load your Antigravity models",
    }),
}];

const XAI_API_KEY: &str = "XAI_API_KEY";

/// Grok has no status subcommand, so its sign-in state is read the way the
/// CLI keeps it: an `XAI_API_KEY` in the environment sessions start with, or a
/// fresh session in `~/.grok/auth.json`.
fn grok_auth_status(env: &HashMap<String, String>) -> AuthStatus {
    grok_auth_status_at(&grok::grok_auth_path(), env)
}

fn grok_auth_status_at(auth_path: &Path, env: &HashMap<String, String>) -> AuthStatus {
    // Same fallback as the spawn env: an empty capture means the process env.
    let api_key = if env.is_empty() {
        shell_env::user_env_var(XAI_API_KEY)
    } else {
        env_key::get(env, XAI_API_KEY).map(str::to_string)
    };
    if api_key.is_some_and(|key| !key.trim().is_empty())
        || grok::has_fresh_grok_sign_in(&grok::read_grok_auth_session_at(auth_path))
    {
        AuthStatus::Authenticated
    } else {
        AuthStatus::NotAuthenticated
    }
}

const LOCAL_CUSTOM_CHECKS: &[LocalCustomCheck] = &[];

const NODE_RUNTIME_CHECK: LocalCheckMeta = LocalCheckMeta {
    id: "node-runtime",
    label: "Node.js Runtime",
    category: ENVIRONMENT_HEALTH_CATEGORY,
    category_label: ENVIRONMENT_HEALTH_CATEGORY_LABEL,
    // The fix is native (ensure_managed_node_runtime), routed by check id in
    // `run_doctor_fix` — no shell command, no external download page.
    fix: None,
    fix_url: None,
    debug_output: None,
};

const LOCAL_DOCTOR_REGISTRY: LocalDoctorRegistry<'static> = LocalDoctorRegistry {
    path_checks: LOCAL_PATH_CHECKS,
    command_checks: LOCAL_COMMAND_CHECKS,
    custom_checks: LOCAL_CUSTOM_CHECKS,
};

impl From<doctor::DoctorCheck> for DoctorCheck {
    fn from(check: doctor::DoctorCheck) -> Self {
        let (category, category_label) = upstream_category(&check.id);
        Self {
            id: check.id,
            label: check.label,
            status: check.status,
            message: check.message,
            fix_url: check.fix_url,
            fix_command: check.fix_command,
            fix_type: check.fix_type,
            path: check.path,
            bridge_path: check.bridge_path,
            raw_output: check.raw_output,
            auth_status: check.auth_status,
            installed_version: check.installed_version,
            latest_version: check.latest_version,
            update_available: check.update_available,
            install_source: check.install_source,
            self_updating: check.self_updating,
            main: check.main.map(AgentVersionInfo::from),
            bridge: check.bridge.map(AgentVersionInfo::from),
            category: category.to_string(),
            category_label: category_label.to_string(),
        }
    }
}

impl From<AgentVersionInfo> for doctor::types::AgentVersionInfo {
    fn from(info: AgentVersionInfo) -> Self {
        Self {
            install_source: info.install_source,
            installed_version: info.installed_version,
            latest_version: info.latest_version,
            update_available: info.update_available,
            self_updating: info.self_updating,
            update_command: info.update_command,
            update_fix_type: info.update_fix_type,
            bundled: info.bundled,
        }
    }
}

impl From<DoctorCheck> for doctor::DoctorCheck {
    fn from(check: DoctorCheck) -> Self {
        Self {
            id: check.id,
            label: check.label,
            status: check.status,
            message: check.message,
            fix_url: check.fix_url,
            fix_command: check.fix_command,
            fix_type: check.fix_type,
            path: check.path,
            bridge_path: check.bridge_path,
            raw_output: check.raw_output,
            auth_status: check.auth_status,
            installed_version: check.installed_version,
            latest_version: check.latest_version,
            update_available: check.update_available,
            install_source: check.install_source,
            self_updating: check.self_updating,
            main: check.main.map(Into::into),
            bridge: check.bridge.map(Into::into),
        }
    }
}

fn upstream_category(check_id: &str) -> (&'static str, &'static str) {
    if check_id.starts_with("ai-agent-") {
        (AGENTS_CATEGORY, AGENTS_CATEGORY_LABEL)
    } else {
        (TOOLS_CATEGORY, TOOLS_CATEGORY_LABEL)
    }
}

async fn run_local_checks(
    app: &AppHandle,
    registry: &LocalDoctorRegistry<'_>,
    captured_shell_env: &HashMap<String, String>,
    check_freshness: bool,
) -> Vec<DoctorCheck> {
    let check_count =
        registry.path_checks.len() + registry.command_checks.len() + registry.custom_checks.len();
    if check_count == 0 {
        return Vec::new();
    }

    let extended_path = env_key::get(captured_shell_env, "PATH").unwrap_or_default();
    let mut results = Vec::with_capacity(check_count);

    for check in registry.path_checks {
        results.push(
            run_local_path_check(
                app,
                check,
                extended_path,
                captured_shell_env,
                check_freshness,
            )
            .await,
        );
    }
    for check in registry.command_checks {
        results.push(run_local_command_check(check, extended_path).await);
    }
    for check in registry.custom_checks {
        results.push((check.run)(&check.meta, captured_shell_env));
    }

    results
}

async fn run_local_path_check(
    app: &AppHandle,
    check: &LocalPathCheck,
    extended_path: &str,
    captured_shell_env: &HashMap<String, String>,
    check_freshness: bool,
) -> DoctorCheck {
    let path = resolve_binary_path(check.binary_name, extended_path).await;
    let auth_status = match (&path, &check.auth) {
        (Some(_), Some(probe)) => Some(match probe.status {
            LocalAuthStatusProbe::Environment(status) => status(captured_shell_env),
            LocalAuthStatusProbe::Antigravity => {
                crate::services::agent_host::antigravity::auth_status(
                    app,
                    captured_shell_env.clone(),
                )
                .await
            }
            LocalAuthStatusProbe::KimiAcp => {
                crate::services::agent_host::kimi::auth_status(captured_shell_env.clone()).await
            }
        }),
        _ => None,
    };
    let mut result = local_path_check_result(check, path.clone(), auth_status);
    if check.meta.id == "ai-agent-antigravity" {
        if let Some(binary_path) = path.as_deref() {
            let installed = crate::services::agent_host::antigravity::installed_version(
                Path::new(binary_path),
                captured_shell_env,
            )
            .await;
            let latest = if check_freshness {
                crate::services::agent_host::antigravity::latest_release_version().await
            } else {
                None
            };
            apply_antigravity_version_info(&mut result, installed, latest);
        }
    }
    result
}

fn apply_antigravity_version_info(
    result: &mut DoctorCheck,
    installed: Option<String>,
    latest: Option<String>,
) {
    let update_available = match (&installed, &latest) {
        (Some(cur), Some(lat)) => {
            Some(crate::services::agent_host::antigravity::version_update_available(cur, lat))
        }
        _ => None,
    };
    let below_min = installed
        .as_deref()
        .is_some_and(|v| !crate::services::agent_host::antigravity::supports_usage(v.as_bytes()));
    let actionable_update = update_available == Some(true) || below_min;
    if below_min && result.status == CheckStatus::Pass {
        result.status = CheckStatus::Warn;
        if let Some(version) = installed.as_deref() {
            result.message = format!(
                "Antigravity CLI {version} is outdated (requires >= {}); update to enable usage and latest models",
                crate::services::agent_host::antigravity::MIN_SUPPORTED_VERSION
            );
        }
    }
    result.installed_version = installed.clone();
    result.latest_version = latest.clone();
    result.update_available = if below_min {
        Some(true)
    } else {
        update_available
    };
    result.self_updating = Some(false);
    if actionable_update && result.fix_type.is_none() {
        result.fix_type = Some(FixType::UpdateMain);
        result.fix_command =
            Some(crate::services::agent_host::antigravity::UPDATE_COMMAND.to_string());
    }
    if installed.is_some() || latest.is_some() {
        result.main = Some(AgentVersionInfo {
            install_source: None,
            installed_version: installed,
            latest_version: latest,
            update_available: result.update_available,
            self_updating: Some(false),
            update_command: actionable_update
                .then(|| crate::services::agent_host::antigravity::UPDATE_COMMAND.to_string()),
            update_fix_type: actionable_update.then_some(FixType::UpdateMain),
            bundled: Some(false),
        });
    }
}

/// A missing binary offers its install fix; an installed agent with a sign-in
/// probe that reports signed out offers `Auth` instead of passing.
fn local_path_check_result(
    check: &LocalPathCheck,
    path: Option<String>,
    auth_status: Option<AuthStatus>,
) -> DoctorCheck {
    if path.is_none() {
        return build_local_result(
            &check.meta,
            CheckStatus::Fail,
            check.fail_message,
            None,
            None,
        );
    }
    let mut result = build_local_result(
        &check.meta,
        CheckStatus::Pass,
        check.pass_message,
        path,
        None,
    );
    if let (Some(probe), Some(auth_status)) = (&check.auth, auth_status) {
        if auth_status == AuthStatus::NotAuthenticated {
            result.status = CheckStatus::Warn;
            result.message = probe.signed_out_message.to_string();
            result.fix_type = Some(FixType::Auth);
            result.fix_command = probe.login_command.map(str::to_string);
        } else if auth_status == AuthStatus::Unknown
            && matches!(probe.status, LocalAuthStatusProbe::Antigravity)
        {
            result.status = CheckStatus::Warn;
            result.message = "Antigravity CLI could not verify your Google sign-in".into();
        }
        result.auth_status = Some(auth_status);
    }
    result
}

/// A local agent check (Grok) in the crate's check type, so agent setup finds,
/// authorizes and verifies it like a crate agent. It is probed with the same
/// captured env and extended PATH the report's local checks use.
pub(crate) async fn run_local_agent_check(
    app: &AppHandle,
    check_id: &str,
    env: &HashMap<String, String>,
    check_freshness: bool,
) -> Option<doctor::DoctorCheck> {
    let check = LOCAL_PATH_CHECKS
        .iter()
        .find(|check| check.meta.id == check_id && check.meta.category == AGENTS_CATEGORY)?;
    let result = run_local_path_check(
        app,
        check,
        env_key::get(env, "PATH").unwrap_or_default(),
        env,
        check_freshness,
    )
    .await;
    Some(result.into())
}

/// The backend-owned sign-in command of a local agent check with a sign-in
/// probe, or `None` when the check has no sign-in flow.
pub(crate) fn local_agent_login_command(check_id: &str) -> Option<&'static str> {
    local_auth_probe(check_id)?.login_command
}

fn local_auth_probe(check_id: &str) -> Option<&'static LocalAuthProbe> {
    LOCAL_PATH_CHECKS
        .iter()
        .find(|check| check.meta.id == check_id)?
        .auth
        .as_ref()
}

pub(crate) fn local_agent_has_auth(check_id: &str) -> bool {
    local_auth_probe(check_id).is_some()
}

pub(crate) fn local_agent_fix_command(check_id: &str, fix_type: &FixType) -> Option<&'static str> {
    if *fix_type == FixType::Auth {
        return local_agent_login_command(check_id);
    }
    if check_id == "ai-agent-antigravity" && *fix_type == FixType::UpdateMain {
        return Some(crate::services::agent_host::antigravity::UPDATE_COMMAND);
    }
    find_local_fix(&LOCAL_DOCTOR_REGISTRY, check_id, fix_type).map(|fix| fix.command)
}

/// Whether the CLI sign-in of `provider_id` can be ended by Flock, as the
/// provider table says. Codex, Claude and Z.ai accounts sign out through
/// their own account command instead.
pub(crate) fn provider_supports_logout(provider_id: &str) -> bool {
    use crate::services::provider_accounts::{spec, CliSignOut};
    spec(provider_id).is_some_and(|spec| spec.cli_sign_out != CliSignOut::None)
}

/// The shell command that ends a CLI sign-in, when the provider table names
/// one (Grok); Kimi signs out through ACP instead.
pub(crate) fn provider_logout_command(provider_id: &str) -> Option<&'static str> {
    use crate::services::provider_accounts::{spec, CliSignOut};
    match spec(provider_id)?.cli_sign_out {
        CliSignOut::Command(command) => Some(command),
        CliSignOut::None | CliSignOut::Acp => None,
    }
}

async fn resolve_binary_path(binary_name: &str, extended_path: &str) -> Option<String> {
    resolve_binary_path_with_timeout(binary_name, extended_path, LOCAL_DOCTOR_COMMAND_TIMEOUT).await
}

async fn resolve_binary_path_with_timeout(
    binary_name: &str,
    extended_path: &str,
    command_timeout: Duration,
) -> Option<String> {
    let binary_name = binary_name.to_owned();
    let extended_path = extended_path.to_owned();
    timeout(
        command_timeout,
        tokio::task::spawn_blocking(move || {
            path_env::resolve_executable(&binary_name, &[], Some(&extended_path))
        }),
    )
    .await
    .ok()?
    .ok()?
    .map(|path| path.to_string_lossy().into_owned())
}

async fn run_local_command_check(check: &LocalCommandCheck, extended_path: &str) -> DoctorCheck {
    run_local_command_check_with_timeout(check, extended_path, LOCAL_DOCTOR_COMMAND_TIMEOUT).await
}

async fn run_local_command_check_with_timeout(
    check: &LocalCommandCheck,
    extended_path: &str,
    command_timeout: Duration,
) -> DoctorCheck {
    let mut command = tokio::process::Command::new(check.command);
    command
        .args(check.args)
        .env("PATH", extended_path)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let output = run_timed_command(
        command,
        &format!("{} {}", check.command, check.args.join(" ")),
        command_timeout,
    )
    .await;

    let path =
        resolve_binary_path_with_timeout(check.command, extended_path, command_timeout).await;
    let (status, message, raw_output) = match output {
        Ok(output) if output.status.success() => {
            let version = String::from_utf8_lossy(&output.stdout)
                .lines()
                .rev()
                .map(str::trim)
                .find(|line| !line.is_empty())
                .unwrap_or(check.meta.label)
                .to_string();
            let message = match check.pass_message_suffix {
                Some(suffix) => format!("{version} - {suffix}"),
                None => version,
            };
            (
                CheckStatus::Pass,
                message,
                Some(format_command_output(&output)),
            )
        }
        Ok(output) => (
            CheckStatus::Fail,
            check.fail_message.to_string(),
            Some(format_command_output(&output)),
        ),
        Err(error) => (
            CheckStatus::Fail,
            check.fail_message.to_string(),
            Some(format!("failed to run command: {error}")),
        ),
    };

    build_local_result(&check.meta, status, &message, path, raw_output)
}

async fn run_timed_command(
    mut command: tokio::process::Command,
    command_label: &str,
    command_timeout: Duration,
) -> Result<Output, String> {
    command.kill_on_drop(true);
    command.stdin(Stdio::null());
    crate::services::process::apply_no_window_async(&mut command);
    timeout(command_timeout, command.output())
        .await
        .map_err(|_| {
            format!(
                "{command_label} timed out after {} seconds",
                command_timeout.as_secs()
            )
        })?
        .map_err(|error| format!("failed to run command: {error}"))
}

fn format_command_output(output: &std::process::Output) -> String {
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    format!(
        "exit status: {}\nstdout:\n{}\nstderr:\n{}",
        output.status, stdout, stderr
    )
}

fn build_local_result(
    check: &LocalCheckMeta,
    status: CheckStatus,
    message: &str,
    path: Option<String>,
    raw_output: Option<String>,
) -> DoctorCheck {
    let offered_fix = if status == CheckStatus::Pass {
        None
    } else {
        check.fix.as_ref()
    };
    DoctorCheck {
        id: check.id.to_string(),
        label: check.label.to_string(),
        status,
        message: message.to_string(),
        fix_url: check.fix_url.map(String::from),
        fix_command: offered_fix.map(|fix| fix.command.to_string()),
        fix_type: offered_fix.map(|fix| fix.fix_type.clone()),
        path,
        bridge_path: None,
        raw_output: raw_output.or_else(|| check.debug_output.map(String::from)),
        auth_status: None,
        installed_version: None,
        latest_version: None,
        update_available: None,
        install_source: None,
        // Local sq-agent-tools checks are not AI agents, so they carry no
        // per-binary main/bridge readout and aren't self-updating.
        self_updating: None,
        main: None,
        bridge: None,
        category: check.category.to_string(),
        category_label: check.category_label.to_string(),
    }
}

/// Disk states of the Flock-managed Node.js runtime the check reports on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ManagedNodeRuntimeState {
    /// The pinned version is installed and answers the readiness probe.
    Ready,
    /// The pinned install dir exists but the probe fails — a crashed install
    /// or damaged tree that a reinstall repairs.
    Broken,
    /// The pinned version is not on disk (fresh profile, or a pin bump left
    /// only a superseded version behind).
    Missing,
}

/// Report the state of the Flock-managed Node.js runtime that npm-installed
/// agent tools run on, with a native fix that (re)installs the pinned
/// version. Silent when there is nothing to report: an unsupported target,
/// or a runtime that was never installed and no Flock-installed npm tools
/// that would need it.
async fn run_node_runtime_check(
    managed_node_root: Option<PathBuf>,
    npm_prefix_bin_dir: Option<PathBuf>,
    shim_bin_dir: Option<PathBuf>,
) -> Option<DoctorCheck> {
    let root = managed_node_root?;
    let install_dir = managed_node::pinned_install_dir(&root)?;
    let state = if managed_node::pinned_runtime_ready(&root).await {
        ManagedNodeRuntimeState::Ready
    } else if install_dir.exists() {
        ManagedNodeRuntimeState::Broken
    } else {
        ManagedNodeRuntimeState::Missing
    };
    // Both install families depend on the runtime: the private-prefix npm
    // tools (copilot, amp-acp) and the managed bridge shims, whose embedded
    // node paths break silently without it.
    let mut npm_tools: Vec<String> = [npm_prefix_bin_dir, shim_bin_dir]
        .into_iter()
        .flatten()
        .flat_map(|dir| installed_npm_tool_names(&dir))
        .collect();
    npm_tools.sort();
    npm_tools.dedup();
    build_managed_node_runtime_check(state, &install_dir, &npm_tools)
}

/// Names of the bin shims npm wrote into the Flock-private prefix — the tools
/// that need the managed runtime to run at all.
fn installed_npm_tool_names(bin_dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(bin_dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| !name.starts_with('.'))
        .collect();
    names.sort();
    names
}

fn build_managed_node_runtime_check(
    state: ManagedNodeRuntimeState,
    install_dir: &Path,
    npm_tools: &[String],
) -> Option<DoctorCheck> {
    let version = &managed_node::node_runtime_lock().version;
    let (status, message) = match state {
        ManagedNodeRuntimeState::Ready => (
            CheckStatus::Pass,
            format!("Flock-managed Node.js {version} is installed"),
        ),
        ManagedNodeRuntimeState::Broken => (
            CheckStatus::Warn,
            format!("Flock-managed Node.js {version} is damaged; run the fix to reinstall it"),
        ),
        ManagedNodeRuntimeState::Missing if npm_tools.is_empty() => return None,
        ManagedNodeRuntimeState::Missing => (
            CheckStatus::Warn,
            format!(
                "Flock-managed Node.js {version} is not installed; Flock-installed agent tools require it"
            ),
        ),
    };

    let state_label = match state {
        ManagedNodeRuntimeState::Ready => "ready",
        ManagedNodeRuntimeState::Broken => "broken",
        ManagedNodeRuntimeState::Missing => "missing",
    };
    let mut detail = vec![
        "checked: Flock-managed Node.js runtime".to_string(),
        format!("pinned version: {version}"),
        format!("install dir: {}", install_dir.display()),
        format!("state: {state_label}"),
    ];
    if npm_tools.is_empty() {
        detail.push("Flock-installed npm tools: none".to_string());
    } else {
        detail.push("Flock-installed npm tools:".to_string());
        detail.extend(npm_tools.iter().map(|name| format!("- {name}")));
    }

    let node_path =
        (state == ManagedNodeRuntimeState::Ready).then(
            || match managed_node::RuntimeLayout::current() {
                Some(layout) => layout.node_exe(install_dir).display().to_string(),
                None => install_dir.join("bin").join("node").display().to_string(),
            },
        );
    let offers_fix = status != CheckStatus::Pass;
    let mut check = build_local_result(
        &NODE_RUNTIME_CHECK,
        status,
        &message,
        node_path,
        Some(detail.join("\n")),
    );
    if offers_fix {
        // Native fix: `run_doctor_fix` routes this check id to
        // `ensure_managed_node_runtime`. The command string is what the fix
        // confirmation dialog displays, not a shell command.
        check.fix_type = Some(FixType::Command);
        check.fix_command = Some(format!(
            "download and install Node.js {version} into Flock's app data"
        ));
    }
    Some(check)
}

fn find_local_fix<'a>(
    registry: &'a LocalDoctorRegistry<'_>,
    check_id: &str,
    fix_type: &FixType,
) -> Option<&'a LocalDoctorFix> {
    registry
        .path_checks
        .iter()
        .map(|check| &check.meta)
        .chain(registry.command_checks.iter().map(|check| &check.meta))
        .chain(registry.custom_checks.iter().map(|check| &check.meta))
        .find(|check| check.id == check_id)
        .and_then(|check| check.fix.as_ref())
        .filter(|fix| &fix.fix_type == fix_type)
}

async fn execute_local_fix(
    command: &'static str,
    env_vars: Vec<(String, String)>,
) -> Result<(), String> {
    let (shell, flag) = if cfg!(target_os = "windows") {
        ("cmd", "/C")
    } else {
        ("sh", "-c")
    };

    let mut process = tokio::process::Command::new(shell);
    process.arg(flag).arg(command).envs(env_vars);
    shell_env::remove_inherited_launcher_env(process.as_std_mut());
    crate::services::process::apply_no_window_async(&mut process);
    let output = process
        .output()
        .await
        .map_err(|error| format!("Failed to run command: {error}"))?;

    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        Err(if stderr.is_empty() {
            format!("Command failed with exit code {}", output.status)
        } else {
            stderr
        })
    }
}

/// Locations inspected by the managed Node runtime check. The npm prefix's
/// executable directory is `<prefix>` on Windows and `<prefix>/bin` on Unix.
#[derive(Default)]
struct ManagedRuntimePaths {
    node_root: Option<PathBuf>,
    npm_prefix_bin_dir: Option<PathBuf>,
    shim_bin_dir: Option<PathBuf>,
}

impl ManagedRuntimePaths {
    fn resolve(app_handle: &AppHandle) -> Self {
        Self {
            node_root: managed_node::managed_node_root(app_handle),
            npm_prefix_bin_dir: managed_acp_tools::npm_prefix_bin_dir(app_handle),
            shim_bin_dir: managed_acp_tools::managed_shim_bin_dir(app_handle),
        }
    }
}

#[cfg(windows)]
fn managed_bridge_probe(
    tool: managed_acp_tools::ManagedTool,
) -> (&'static [&'static str], &'static str) {
    match tool.id {
        "claude-acp" => (&["--cli", "--version"], "version"),
        "codex-acp" => (&["cli", "--version"], "version"),
        _ => (&[], "probe"),
    }
}

/// The upstream doctor resolver joins bare executable names onto PATH entries.
/// Windows does not apply PATHEXT to that manual join, so Flock's intentional
/// `<binary>.cmd` shims are invisible there. Re-probe Windows bridge identities
/// from the exact managed or developer override directory and repair those results;
/// other checks and platforms remain upstream-owned.
pub(crate) async fn repair_windows_managed_bridge_checks(
    checks: &mut [doctor::DoctorCheck],
    bundled_tools_dir: &Path,
    env_vars: &[(String, String)],
) {
    #[cfg(not(windows))]
    let _ = (checks, bundled_tools_dir, env_vars);

    #[cfg(windows)]
    for tool in managed_acp_tools::MANAGED_TOOLS {
        let check_id = crate::commands::agent_setup::crate_check_id(tool.id);
        let Some(check) = checks.iter_mut().find(|check| check.id == check_id) else {
            continue;
        };
        let shim_path = bundled_tools_dir.join(format!("{}.cmd", tool.binary));
        let explicit_override =
            managed_acp_tools::dev_tools_override_dir().is_some_and(|dir| dir == bundled_tools_dir);
        if !shim_path.is_file() {
            if explicit_override {
                check.status = CheckStatus::Fail;
                check.message = "Developer override provider runtime is missing".into();
                check.path = None;
                check.bridge_path = None;
                check.auth_status = None;
                check.fix_url = None;
                check.fix_type = None;
                check.fix_command = None;
                check.install_source = None;
                check.main = None;
                check.bridge = None;
                check.raw_output = Some(format!(
                    "Missing developer override: {}",
                    shim_path.display()
                ));
            }
            continue;
        }

        let (args, probe_label) = managed_bridge_probe(*tool);
        let mut command = Command::new(&shim_path);
        command
            .args(args)
            .envs(env_vars.iter().map(|(key, value)| (key, value)))
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let command_label = format!("{} {}", shim_path.display(), args.join(" "));
        let (status, message, auth_status, fix_type, fix_command, probe_output) =
            match run_timed_command(command, &command_label, LOCAL_DOCTOR_COMMAND_TIMEOUT).await {
                Ok(output) if output.status.success() => (
                    CheckStatus::Pass,
                    "Installed".to_string(),
                    None,
                    None,
                    None,
                    format_command_output(&output),
                ),
                Ok(output) => (
                    CheckStatus::Fail,
                    "Provider runtime could not start".to_string(),
                    None,
                    Some(FixType::Command),
                    None,
                    format_command_output(&output),
                ),
                Err(error) => (
                    CheckStatus::Fail,
                    "Provider runtime check failed".to_string(),
                    Some(AuthStatus::Unknown),
                    Some(FixType::Command),
                    None,
                    format!("failed to run command: {error}"),
                ),
            };

        check.status = status;
        check.message = message;
        check.fix_url = None;
        check.fix_type = if explicit_override { None } else { fix_type };
        check.fix_command = fix_command;
        check.path = Some(shim_path.to_string_lossy().into_owned());
        check.bridge_path = None;
        check.auth_status = auth_status;
        check.install_source = Some(InstallSource::Bundled);
        check.main = Some(doctor::types::AgentVersionInfo {
            install_source: Some(InstallSource::Bundled),
            bundled: Some(true),
            ..Default::default()
        });
        check.bridge = None;
        check.raw_output = Some(format!(
            "# Flock Windows managed bridge repair\npath: {}\nprobe: {}\n{}",
            shim_path.display(),
            probe_label,
            probe_output
        ));
    }
}

#[cfg(windows)]
async fn windows_override_bridge_checks(
    override_dir: &Path,
    env_vars: &[(String, String)],
) -> Vec<doctor::DoctorCheck> {
    // The explicit directory supplies these identities independently of the
    // install-enabled set. Do not probe another install, auth CLI or registry.
    let mut checks = managed_acp_tools::MANAGED_TOOLS
        .iter()
        .map(|tool| {
            let meta = LocalCheckMeta {
                id: tool.id,
                label: crate::services::agent_host::harness::harness(tool.id)
                    .map_or(tool.id, |spec| spec.label),
                category: AGENTS_CATEGORY,
                category_label: AGENTS_CATEGORY_LABEL,
                fix: None,
                fix_url: None,
                debug_output: None,
            };
            let mut check: doctor::DoctorCheck = build_local_result(
                &meta,
                CheckStatus::Fail,
                "Developer override runtime not checked",
                None,
                None,
            )
            .into();
            check.id = crate::commands::agent_setup::crate_check_id(tool.id);
            check
        })
        .collect::<Vec<_>>();
    repair_windows_managed_bridge_checks(&mut checks, override_dir, env_vars).await;
    checks
}

#[cfg(windows)]
async fn windows_override_system_checks(env_vars: &[(String, String)]) -> Vec<doctor::DoctorCheck> {
    let mut vars = env_vars.to_vec();
    // The upstream resolver's snapshot lookup is case-sensitive. Windows's
    // captured `Path` must be visible as `PATH` for the same discovery view.
    if let Some((_, value)) = vars
        .iter()
        .find(|(key, _)| key.eq_ignore_ascii_case("PATH"))
    {
        let value = value.clone();
        vars.retain(|(key, _)| !key.eq_ignore_ascii_case("PATH"));
        vars.push(("PATH".into(), value));
    }
    tokio::task::spawn_blocking(move || {
        let env = doctor::DoctorEnv::new(vars);
        let git = doctor::resolve::resolve_binary_with_env("git", &env);
        let gh = doctor::resolve::resolve_binary_with_env("gh", &env);
        let lfs = doctor::resolve::resolve_binary_with_env("git-lfs", &env);
        vec![
            doctor::checks::check_git(&git, Some(&env)),
            doctor::checks::check_gh(&gh, Some(&env)),
            doctor::checks::check_gh_auth(&gh, Some(&env)),
            doctor::checks::check_git_lfs(&git, &lfs, Some(&env)),
        ]
    })
    .await
    .unwrap_or_else(|error| {
        let meta = LocalCheckMeta {
            id: "doctor-override-health",
            label: "Environment health",
            category: ENVIRONMENT_HEALTH_CATEGORY,
            category_label: ENVIRONMENT_HEALTH_CATEGORY_LABEL,
            fix: None,
            fix_url: None,
            debug_output: None,
        };
        vec![build_local_result(
            &meta,
            CheckStatus::Fail,
            "Environment health checks failed",
            None,
            Some(error.to_string()),
        )
        .into()]
    })
}

/// Account authorization belongs to Flock's registry, independently of any
/// login discovered by the upstream CLI diagnostics.
pub(crate) fn apply_managed_account_checks(app: &AppHandle, checks: &mut [doctor::DoctorCheck]) {
    use crate::services::provider_accounts;
    let accounts = provider_accounts::snapshot(app);
    for provider in provider_accounts::PROVIDERS
        .iter()
        .filter(|spec| spec.stores_accounts())
        .map(|spec| spec.id)
    {
        let id = crate::commands::agent_setup::crate_check_id(provider);
        let Some(check) = checks.iter_mut().find(|check| check.id == id) else {
            continue;
        };
        if check.path.is_none() || check.status == CheckStatus::Fail {
            continue;
        }
        let connected = accounts.as_ref().ok().is_some_and(|snapshot| {
            snapshot
                .accounts
                .iter()
                .filter(|account| account.provider_id == provider)
                .any(|account| {
                    provider_accounts::account_has_credentials(app, account).unwrap_or(false)
                })
        });
        apply_managed_account_authorization(check, connected);
    }
}

fn apply_managed_account_authorization(check: &mut doctor::DoctorCheck, connected: bool) {
    // Credentials cannot make a missing or failed runtime executable usable.
    if check.path.is_none() || check.status == CheckStatus::Fail {
        return;
    }
    check.auth_status = Some(if connected {
        AuthStatus::Authenticated
    } else {
        AuthStatus::NotAuthenticated
    });
    if check.fix_type == Some(FixType::Auth) {
        check.fix_type = None;
        check.fix_command = None;
    }
    if check.fix_type.is_none() {
        check.status = if connected {
            CheckStatus::Pass
        } else {
            CheckStatus::Warn
        };
        check.message = if connected {
            "Installed"
        } else {
            "Sign in to an account in Settings > AI providers"
        }
        .into();
    }
}

async fn run_doctor_impl(
    app: &AppHandle,
    registry: &LocalDoctorRegistry<'_>,
    distro_state: &DistroBundleState,
    runtime_config: &RuntimeConfig,
    check_freshness: bool,
) -> DoctorReport {
    if !doctor_enabled(runtime_config) {
        return DoctorReport { checks: Vec::new() };
    }

    #[cfg(windows)]
    if let Some(planted) = planted_unix_tool_path() {
        log::warn!(
            "[doctor] not running the health check: {}",
            planted_unix_tool_message(&planted)
        );
        return DoctorReport {
            checks: vec![DoctorCheck::from(planted_unix_tool_check(&planted))],
        };
    }
    // Checks probe npm state (`npm prefix -g`, version lookups) with the same
    // private-prefix view the fixes install into, so a check never contradicts
    // the fix that just ran.
    let doctor_env_vars = managed_acp_tools::provider_setup_env(app).await;
    #[cfg(windows)]
    let override_checks = if let Some(override_dir) = managed_acp_tools::dev_tools_override_dir() {
        // An explicit override owns these two ACP identities. Upstream has no
        // selective provider API and would probe auth/fallback installations;
        // retain its general health checks without that provider fan-out.
        let mut checks = windows_override_bridge_checks(&override_dir, &doctor_env_vars).await;
        checks.extend(windows_override_system_checks(&doctor_env_vars).await);
        Some(checks)
    } else {
        None
    };
    #[cfg(not(windows))]
    let override_checks: Option<Vec<doctor::DoctorCheck>> = None;
    let bundled_tools_dir = managed_acp_tools::bundled_tools_dir_for_checks(app);
    let managed_runtime = ManagedRuntimePaths::resolve(app);
    let mut checks = if let Some(checks) = override_checks {
        checks
    } else {
        let mut report = doctor::run_checks_with_options(
            doctor::RunChecksOptions {
                npm_registry: crate::commands::agent_setup::npm_registry_for_distro(distro_state),
                check_freshness,
                // Freshness, when enabled, runs against the network (and the crate's
                // 1-hour disk cache); `offline` would suppress the registry lookups we
                // want here.
                offline: false,
                env: None,
                // The crate labels binaries resolving from this dir as bundled
                // (install source + readout flag) and suppresses registry
                // install/update fixes for them — Flock installs and upgrades these
                // bridges itself, so no manual update nag is shown.
                bundled_tools_dir: bundled_tools_dir.clone(),
            }
            .with_env_snapshot(doctor_env_vars.clone()),
        )
        .await;
        if let Some(dir) = bundled_tools_dir.as_deref() {
            repair_windows_managed_bridge_checks(&mut report.checks, dir, &doctor_env_vars).await;
        }
        report.checks
    };
    if doctor_internal_tooling_checks_enabled(runtime_config) {
        let local_checks = run_local_checks(
            app,
            registry,
            &doctor_env_vars.into_iter().collect(),
            check_freshness,
        )
        .await;
        checks.extend(local_checks.into_iter().map(doctor::DoctorCheck::from));
    }
    apply_managed_account_checks(app, &mut checks);
    let mut checks: Vec<DoctorCheck> = checks.into_iter().map(DoctorCheck::from).collect();
    if let Some(check) = run_node_runtime_check(
        managed_runtime.node_root.clone(),
        managed_runtime.npm_prefix_bin_dir.clone(),
        managed_runtime.shim_bin_dir.clone(),
    )
    .await
    {
        checks.push(check);
    }
    DoctorReport { checks }
}

/// The Unix paths the upstream doctor crate runs or reads from, and on
/// Windows should never find.
///
/// The crate looks a missing binary up through `/bin/zsh -l -c` and
/// `/bin/bash`, then in `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin` and
/// linuxbrew's folder, and runs its fixes and sign-in probes through the same
/// shells. On Windows a rooted path without a drive is that path on the
/// current drive, and any account on the machine may create a folder in a
/// drive's root: a `C:\bin\zsh.exe` another account left there was run as
/// the operator, with the provider environment, on every health check.
///
/// The crate has no switch for this, so the app does not call it while any
/// of those paths exists. That stops a file left in wait; it does not stop
/// one created in the moment between this look and the crate's own, which
/// only a change in the crate can.
#[cfg(windows)]
pub(crate) fn planted_unix_tool_path() -> Option<PathBuf> {
    let current = std::env::current_dir().ok()?;
    let root = current.ancestors().last()?;
    planted_unix_tool_path_under(root)
}

#[cfg(windows)]
fn planted_unix_tool_path_under(root: &Path) -> Option<PathBuf> {
    const SHELLS: [&str; 4] = ["zsh", "zsh.exe", "bash", "bash.exe"];
    const TOOL_FOLDERS: [&[&str]; 4] = [
        &["opt", "homebrew", "bin"],
        &["usr", "local", "bin"],
        &["usr", "bin"],
        &["home", "linuxbrew", ".linuxbrew", "bin"],
    ];
    SHELLS
        .iter()
        .map(|shell| root.join("bin").join(shell))
        .chain(TOOL_FOLDERS.iter().map(|parts| {
            parts
                .iter()
                .fold(root.to_path_buf(), |path, part| path.join(part))
        }))
        .find(|path| path.exists())
}

/// What the operator is told instead of a health check that would have run
/// a program nobody chose.
#[cfg(windows)]
pub(crate) fn planted_unix_tool_message(planted: &Path) -> String {
    format!(
        "{} exists. The health check would run programs from it without asking, so it was not run. Remove or move it, then check again.",
        planted.display()
    )
}

#[cfg(windows)]
pub(crate) fn planted_unix_tool_check(planted: &Path) -> doctor::DoctorCheck {
    doctor::DoctorCheck {
        id: "unsafe-unix-tool-path".to_string(),
        label: "Health check".to_string(),
        status: CheckStatus::Fail,
        message: planted_unix_tool_message(planted),
        fix_url: None,
        fix_command: None,
        fix_type: None,
        path: Some(planted.to_string_lossy().into_owned()),
        bridge_path: None,
        raw_output: None,
        auth_status: None,
        installed_version: None,
        latest_version: None,
        update_available: None,
        install_source: None,
        self_updating: None,
        main: None,
        bridge: None,
    }
}

fn doctor_config(runtime_config: &RuntimeConfig) -> Option<&RuntimeDoctorConfig> {
    runtime_config.doctor.as_ref()
}

fn doctor_enabled(runtime_config: &RuntimeConfig) -> bool {
    doctor_config(runtime_config)
        .and_then(|doctor| doctor.enabled)
        .unwrap_or(true)
}

fn doctor_internal_tooling_checks_enabled(runtime_config: &RuntimeConfig) -> bool {
    doctor_config(runtime_config)
        .and_then(|doctor| doctor.internal_tooling_checks)
        .unwrap_or(true)
}

async fn run_doctor_or_timeout<F>(future: F, timeout_duration: Duration) -> DoctorReport
where
    F: Future<Output = DoctorReport>,
{
    match timeout(timeout_duration, future).await {
        Ok(report) => report,
        Err(_) => doctor_timeout_report(timeout_duration),
    }
}

async fn run_doctor_fresh_or_timeout<F>(
    future: F,
    timeout_duration: Duration,
) -> Result<DoctorReport, String>
where
    F: Future<Output = DoctorReport>,
{
    timeout(timeout_duration, future).await.map_err(|_| {
        format!(
            "Doctor freshness checks timed out after {} seconds",
            timeout_duration.as_secs()
        )
    })
}

fn doctor_timeout_report(timeout_duration: Duration) -> DoctorReport {
    DoctorReport {
        checks: vec![DoctorCheck {
            id: DOCTOR_TIMEOUT_CHECK_ID.to_string(),
            label: "Doctor Checks".to_string(),
            status: CheckStatus::Warn,
            message: format!(
                "Doctor timed out after {} seconds; a tool probe may be hanging",
                timeout_duration.as_secs()
            ),
            fix_url: None,
            fix_command: None,
            fix_type: None,
            path: None,
            bridge_path: None,
            raw_output: Some(format!(
                "checked: app-side doctor timeout\ntimeout_seconds: {}\nmessage: Flock stopped waiting for Doctor checks so the page could render. The upstream doctor crate may still have an unbounded subprocess running.",
                timeout_duration.as_secs()
            )),
            auth_status: None,
            installed_version: None,
            latest_version: None,
            update_available: None,
            install_source: None,
            self_updating: None,
            main: None,
            bridge: None,
            category: ENVIRONMENT_HEALTH_CATEGORY.to_string(),
            category_label: ENVIRONMENT_HEALTH_CATEGORY_LABEL.to_string(),
        }],
    }
}

/// Run all health checks and return the report.
///
/// This is the fast, offline status read that paints the settings screen: it
/// skips the freshness pass (`check_freshness: false`), so no binary
/// version-probing or registry lookups happen on the synchronous path.
#[tauri::command]
pub async fn run_doctor(
    app_handle: AppHandle,
    distro_state: State<'_, DistroBundleState>,
    runtime_config_state: State<'_, RuntimeConfigState>,
) -> Result<DoctorReport, String> {
    let runtime_config = runtime_config_state.ready_config().await?;
    Ok(run_doctor_or_timeout(
        run_doctor_impl(
            &app_handle,
            &LOCAL_DOCTOR_REGISTRY,
            distro_state.inner(),
            &runtime_config,
            false,
        ),
        DOCTOR_REPORT_TIMEOUT,
    )
    .await)
}

/// Run all health checks *with the freshness pass enabled*.
///
/// This is the slower, network-touching variant: it populates
/// installed/latest version and update-available fields by probing binaries
/// and the relevant registries. The frontend runs this off the synchronous
/// path (in the background once Settings opens) and seeds the result into the
/// shared report cache, so version/update badges fill in progressively without
/// regressing first-paint latency. The crate's 1-hour disk cache at
/// `<cache_dir>/doctor/freshness.json` keeps repeated calls cheap.
#[tauri::command]
pub async fn run_doctor_fresh(
    app_handle: AppHandle,
    distro_state: State<'_, DistroBundleState>,
    runtime_config_state: State<'_, RuntimeConfigState>,
) -> Result<DoctorReport, String> {
    let runtime_config = runtime_config_state.ready_config().await?;
    run_doctor_fresh_or_timeout(
        run_doctor_impl(
            &app_handle,
            &LOCAL_DOCTOR_REGISTRY,
            distro_state.inner(),
            &runtime_config,
            true,
        ),
        DOCTOR_FRESH_REPORT_TIMEOUT,
    )
    .await
}

/// Run a fix command for a doctor check, identified by check ID and fix type.
///
/// The renderer sends only the typed `(check_id, fix_type)` identity; the exact
/// command (or native operation) is resolved here from trusted backend state —
/// the managed installer, the local check registry, or the crate's static
/// `lookup_fix_command`. There is no renderer-supplied command string: an
/// unknown check id or a check/fix-type combination with no registered fix is
/// rejected by the crate with an `Unknown check …` error rather than executing
/// arbitrary text.
#[tauri::command]
pub async fn run_doctor_fix(
    app_handle: AppHandle,
    runtime_config_state: State<'_, RuntimeConfigState>,
    check_id: String,
    fix_type: FixType,
) -> Result<(), String> {
    // Feature-policy gate: when Doctor is disabled by runtime config,
    // `run_doctor`/`run_doctor_fresh` return an empty report, so no check is
    // offered — but this command never loaded that config, so a renderer could
    // invoke it directly and drive a native/managed/local/crate fix. Enforce the
    // same policy here, before resolving offered state or any side effect.
    // Hiding Doctor in the frontend is not a backend authorization boundary.
    let runtime_config = runtime_config_state.ready_config().await?;
    if !doctor_enabled(&runtime_config) {
        return Err("Doctor is disabled by runtime configuration".to_string());
    }

    // Resolve the fix the check *currently offers* from trusted state, then let
    // the pure planner authorize the request and pick the dispatch target in
    // one step. A forged, stale, or mismatched `(check_id, fix_type)` pair (an
    // install fix against a healthy check, an `Auth` fix against a check that
    // offers `Command`, an unknown check id) yields an `Err` and no dispatch
    // target, so it can never reach a shell/native side effect.
    let offered = offered_fix_for_check(&app_handle, &check_id).await?;
    match plan_doctor_fix(&check_id, &fix_type, offered)? {
        // The node-runtime fix is native — (re)install the pinned managed
        // runtime — not a shell command.
        DoctorFixDispatch::AntigravityLogin => {
            crate::commands::agent_setup::run_setup_now(
                &app_handle,
                crate::services::agent_host::antigravity::ID,
                crate::commands::agent_setup::SetupAction::Auth,
                crate::commands::agent_setup::SetupPlan::account_action(),
            )
            .await
        }
        // The Node.js runtime is installed by the native managed installer.
        DoctorFixDispatch::NodeRuntime => ensure_managed_node_runtime_logged(&app_handle).await,
        // Managed bridge installs (claude, codex) go through the managed
        // installer so the floating `<pkg>@latest` install lands in
        // `packages/tools` with an absolute-path shim, rather than the crate's
        // `npm install -g`.
        DoctorFixDispatch::ManagedInstall(provider_id) => {
            let log_prefix = format!("[doctor fix {check_id}]");
            managed_acp_tools::install_managed_tool(&app_handle, provider_id, &|line| {
                log::info!("{log_prefix} {line}");
            })
            .await
            .map_err(|error| error.to_string())
        }
        DoctorFixDispatch::LocalCommand(command) => {
            // npm-backed local fixes use the same private prefix and managed
            // runtime as upstream doctor-crate npm fixes.
            if managed_acp_tools::is_npm_backed_command(command) {
                ensure_managed_node_runtime_logged(&app_handle).await?;
            }
            let mut env_vars = managed_acp_tools::provider_setup_env(&app_handle).await;
            if let Some(registry) = crate::commands::agent_setup::npm_registry(&app_handle) {
                env_key::upsert_vec(&mut env_vars, "NPM_CONFIG_REGISTRY", registry.clone());
                env_key::upsert_vec(&mut env_vars, "npm_config_registry", registry);
            }
            execute_local_fix(command, env_vars).await
        }
        DoctorFixDispatch::CrateCommand => {
            #[cfg(windows)]
            if let Some(planted) = planted_unix_tool_path() {
                return Err(planted_unix_tool_message(&planted));
            }
            // npm-backed fixes run the managed npm into the private prefix, so
            // the managed runtime must exist before the command does.
            let resolved_command = doctor::agents::lookup_fix_command(&check_id, &fix_type);
            if resolved_command
                .as_deref()
                .is_some_and(managed_acp_tools::is_npm_backed_command)
            {
                ensure_managed_node_runtime_logged(&app_handle).await?;
            }
            let env_vars = managed_acp_tools::provider_setup_env(&app_handle).await;
            doctor::execute_fix_with_env_options(
                check_id,
                fix_type,
                doctor::ExecuteFixOptions {
                    command_override: None,
                    npm_registry: crate::commands::agent_setup::npm_registry(&app_handle),
                    env: None,
                }
                .with_env_snapshot(env_vars),
            )
            .await
        }
    }
}

/// Where an authorized `run_doctor_fix` request dispatches. Selecting the target
/// is pure (it reads only static registries), so [`plan_doctor_fix`] can decide
/// it — and reject an unauthorized request before any target is chosen — under
/// unit test without a Tauri runtime.
#[derive(Debug, PartialEq, Eq)]
enum DoctorFixDispatch {
    AntigravityLogin,
    /// Native (re)install of the managed Node.js runtime.
    NodeRuntime,
    /// Managed bridge install through the managed installer (provider id).
    ManagedInstall(&'static str),
    /// A local-registry fix command run through `execute_local_fix`.
    LocalCommand(&'static str),
    /// A crate AI-agent static command run through `execute_fix_with_env_options`.
    CrateCommand,
}

/// Authorize a `run_doctor_fix` request against the fix the check currently
/// offers, then select its dispatch target — the single backend-owned check/fix
/// gate for every dispatch path. `offered` is the check's currently-offered fix
/// from trusted state (`None` when it offers none, e.g. a healthy check). The
/// request is rejected (and no target is returned) unless it matches, so a
/// forged/stale/mismatched pair can never reach a shell/native side effect. The
/// selection reads only static registries, so it is pure and testable.
fn plan_doctor_fix(
    check_id: &str,
    fix_type: &FixType,
    offered: Option<FixType>,
) -> Result<DoctorFixDispatch, String> {
    ensure_offered_fix(check_id, fix_type, offered)?;

    if check_id == "ai-agent-antigravity" && *fix_type == FixType::Auth {
        return Ok(DoctorFixDispatch::AntigravityLogin);
    }
    if check_id == NODE_RUNTIME_CHECK.id {
        return Ok(DoctorFixDispatch::NodeRuntime);
    }
    if matches!(fix_type, FixType::Command | FixType::Bridge) {
        if let Some(provider_id) = managed_provider_for_check(check_id) {
            return Ok(DoctorFixDispatch::ManagedInstall(provider_id));
        }
    }
    if let Some(command) = local_agent_fix_command(check_id, fix_type) {
        return Ok(DoctorFixDispatch::LocalCommand(command));
    }
    Ok(DoctorFixDispatch::CrateCommand)
}

/// The fix a doctor check currently offers from trusted backend state, resolved
/// per check family so the [`ensure_offered_fix`] gate authorizes every
/// `run_doctor_fix` dispatch against the same current state the renderer's
/// report reflects:
///
/// - `node-runtime`: the native runtime check (`Some(Command)` when
///   missing/broken, `None` when healthy).
/// - local-registry checks: their own currently offered fix, when the check is
///   failing.
/// - `ai-agent-*`: the crate check's currently-offered top-level fix
///   (`Command`/`Bridge` when missing, `Auth` when installed-but-signed-out,
///   `None` when healthy), resolved from the crate report — this covers both
///   managed bridges and the static-command agents.
/// - anything else: no runtime fix is offered, so the gate rejects.
async fn offered_fix_for_check(
    app_handle: &AppHandle,
    check_id: &str,
) -> Result<Option<FixType>, String> {
    if check_id == NODE_RUNTIME_CHECK.id {
        return Ok(node_runtime_offered_fix(app_handle).await);
    }
    if local_registry_has_check(check_id) {
        return Ok(offered_local_fix_for_check(app_handle, check_id).await);
    }
    if check_id.starts_with("ai-agent-") {
        return crate::commands::agent_setup::offered_crate_check_fix(app_handle, check_id).await;
    }
    Ok(None)
}

fn local_registry_has_check(check_id: &str) -> bool {
    LOCAL_DOCTOR_REGISTRY
        .path_checks
        .iter()
        .any(|check| check.meta.id == check_id)
        || LOCAL_DOCTOR_REGISTRY
            .command_checks
            .iter()
            .any(|check| check.meta.id == check_id)
        || LOCAL_DOCTOR_REGISTRY
            .custom_checks
            .iter()
            .any(|check| check.meta.id == check_id)
}

async fn offered_local_fix_for_check(app_handle: &AppHandle, check_id: &str) -> Option<FixType> {
    let check = LOCAL_DOCTOR_REGISTRY
        .path_checks
        .iter()
        .find(|check| check.meta.id == check_id)?;
    let env = managed_acp_tools::provider_env(app_handle).await;
    if check_id == "ai-agent-antigravity" {
        return run_local_agent_check(app_handle, check_id, &env, true)
            .await?
            .fix_type;
    }
    let fix = check.meta.fix.as_ref()?;
    match resolve_binary_path(
        check.binary_name,
        env_key::get(&env, "PATH").unwrap_or_default(),
    )
    .await
    {
        Some(_) => None,
        None => Some(fix.fix_type.clone()),
    }
}

/// Reject a fix request whose typed identity doesn't match the fix the check
/// currently offers from trusted backend state. `offered` is the check's
/// current fix type (`None` when it offers no fix — e.g. already healthy); the
/// request is authorized only when the requested `fix_type` equals it. This is
/// the backend-owned check/fix-combination gate that keeps a compromised
/// renderer from driving a native or managed operation outside the check's
/// registered, currently-actionable identity.
fn ensure_offered_fix(
    check_id: &str,
    requested: &FixType,
    offered: Option<FixType>,
) -> Result<(), String> {
    match offered {
        Some(ref offered) if offered == requested => Ok(()),
        Some(offered) => Err(format!(
            "'{requested:?}' does not match the '{offered:?}' fix currently offered for '{check_id}'"
        )),
        None => Err(format!(
            "'{check_id}' offers no '{requested:?}' fix in its current state"
        )),
    }
}

/// The fix the managed Node runtime check currently offers, resolved from the
/// same trusted state the report is built from: `Some(Command)` when the
/// runtime is missing/broken (the native reinstall), `None` when it is healthy
/// or unreported. Mirrors `build_managed_node_runtime_check`'s `offers_fix`
/// decision so the fix gate can't disagree with the report the renderer saw.
async fn node_runtime_offered_fix(app_handle: &AppHandle) -> Option<FixType> {
    let paths = ManagedRuntimePaths::resolve(app_handle);
    let check = run_node_runtime_check(
        paths.node_root,
        paths.npm_prefix_bin_dir,
        paths.shim_bin_dir,
    )
    .await?;
    check.fix_type
}

/// The provider id of a managed bridge, when this crate check id maps to one
/// on this target — `ai-agent-claude` → `claude-acp`, unless the dev override
/// has emptied the managed set.
fn managed_provider_for_check(check_id: &str) -> Option<&'static str> {
    managed_acp_tools::managed_tools()
        .into_iter()
        .map(|tool| tool.id)
        .find(|id| crate::commands::agent_setup::crate_check_id(id) == check_id)
}

/// Install (or repair) the managed Node.js runtime, reporting progress to
/// the log — doctor fixes have no streamed-output channel, only a spinner.
async fn ensure_managed_node_runtime_logged(app_handle: &AppHandle) -> Result<(), String> {
    let progress = managed_node::progress_line_reporter(|line| {
        log::info!("[node-runtime fix] {line}");
    });
    managed_node::ensure_managed_node_runtime(app_handle, &progress)
        .await
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The upstream crate would run `\bin\zsh.exe` and read tools from the
    /// Unix folders on the current drive; the app does not call it while one
    /// of them is there, and an ordinary `bin` folder of the operator's own
    /// is not one of them.
    #[cfg(windows)]
    #[test]
    fn a_unix_tool_path_on_the_drive_stops_the_upstream_health_check() {
        let drive = tempfile::tempdir().unwrap();
        let root = drive.path();
        assert_eq!(planted_unix_tool_path_under(root), None);

        // The operator's own tools folder, with no shell in it.
        fs::create_dir_all(root.join("bin")).unwrap();
        fs::write(root.join("bin").join("invented-tool.exe"), b"").unwrap();
        assert_eq!(planted_unix_tool_path_under(root), None);

        for shell in ["zsh.exe", "bash.exe", "zsh", "bash"] {
            let planted = root.join("bin").join(shell);
            fs::write(&planted, b"").unwrap();
            assert_eq!(planted_unix_tool_path_under(root), Some(planted.clone()));
            fs::remove_file(&planted).unwrap();
        }
        assert_eq!(planted_unix_tool_path_under(root), None);

        for folder in [
            root.join("opt").join("homebrew").join("bin"),
            root.join("usr").join("local").join("bin"),
            root.join("home")
                .join("linuxbrew")
                .join(".linuxbrew")
                .join("bin"),
        ] {
            fs::create_dir_all(&folder).unwrap();
            assert_eq!(planted_unix_tool_path_under(root), Some(folder.clone()));
            fs::remove_dir(&folder).unwrap();
        }
        // `usr\local\bin` is gone; `usr\bin` alone is one too.
        fs::create_dir_all(root.join("usr").join("bin")).unwrap();
        assert_eq!(
            planted_unix_tool_path_under(root),
            Some(root.join("usr").join("bin"))
        );

        let check = planted_unix_tool_check(&root.join("bin").join("zsh.exe"));
        assert_eq!(check.status, CheckStatus::Fail);
        assert!(check.message.contains("zsh.exe"), "{}", check.message);
        assert!(check.fix_command.is_none() && check.fix_type.is_none());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn provider_checks_and_launches_resolve_the_same_private_install() {
        let root = tempfile::tempdir().unwrap();
        let managed = root.path().join("managed npm prefix");
        let host = root.path().join("host bin");
        fs::create_dir_all(&managed).unwrap();
        fs::create_dir_all(&host).unwrap();
        fs::write(managed.join("kimi.cmd"), "@echo off\r\n").unwrap();
        fs::write(host.join("kimi.exe"), "host installation").unwrap();
        let captured = HashMap::from([("Path".into(), host.to_string_lossy().into_owned())]);
        let env: HashMap<_, _> = path_env::env_vars_with_extended_path_and_prepended_dirs(
            &captured,
            std::slice::from_ref(&managed),
        )
        .into_iter()
        .collect();
        let path = env_key::get(&env, "PATH").unwrap();
        let setup = resolve_binary_path("kimi", path).await.unwrap();
        let launch = path_env::resolve_executable("kimi", &[], Some(path)).unwrap();
        assert_eq!(PathBuf::from(setup), managed.join("kimi.cmd"));
        assert_eq!(launch, managed.join("kimi.cmd"));
        assert!(crate::services::agent_host::bridge::is_installed(
            crate::services::agent_host::harness::harness("kimi-acp").unwrap(),
            &crate::services::agent_host::bridge::SpawnEnv {
                shell_env: env,
                prepend_dirs: vec![],
                extra_env: vec![],
                remove_env: vec![],
            },
        ));
    }

    #[cfg(windows)]
    fn upstream_check(id: &str) -> doctor::DoctorCheck {
        doctor::DoctorCheck {
            id: id.to_string(),
            label: "Check".to_string(),
            status: CheckStatus::Pass,
            message: "ok".to_string(),
            fix_url: None,
            fix_command: None,
            fix_type: None,
            path: None,
            bridge_path: None,
            raw_output: None,
            auth_status: None,
            installed_version: None,
            latest_version: None,
            update_available: None,
            install_source: None,
            self_updating: None,
            main: None,
            bridge: None,
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn repairs_windows_managed_cmd_bridges_without_probing_external_auth() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("claude-agent-acp.cmd"),
            "@echo off\r\nif \"%1 %2\"==\"--cli --version\" exit /b 0\r\nexit /b 9\r\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("codex-acp.cmd"),
            "@echo off\r\nif \"%1 %2\"==\"cli --version\" exit /b 1\r\nexit /b 9\r\n",
        )
        .unwrap();
        let mut checks = vec![
            upstream_check("ai-agent-claude"),
            upstream_check("ai-agent-codex"),
        ];
        for check in &mut checks {
            check.status = CheckStatus::Warn;
            check.message = "Not installed".to_string();
        }

        repair_windows_managed_bridge_checks(&mut checks, dir.path(), &[]).await;

        let claude = checks
            .iter()
            .find(|check| check.id == "ai-agent-claude")
            .unwrap();
        assert_eq!(claude.status, CheckStatus::Pass);
        assert_eq!(claude.auth_status, None);
        assert_eq!(claude.install_source, Some(InstallSource::Bundled));
        assert!(claude
            .path
            .as_deref()
            .is_some_and(|path| path.ends_with("claude-agent-acp.cmd")));
        assert!(claude.fix_type.is_none());

        let codex = checks
            .iter()
            .find(|check| check.id == "ai-agent-codex")
            .unwrap();
        assert_eq!(codex.status, CheckStatus::Fail);
        assert_eq!(codex.auth_status, None);
        assert_eq!(codex.fix_type, Some(FixType::Command));
        assert_eq!(codex.fix_command, None);
        assert!(codex.raw_output.as_deref().is_some_and(
            |output| output.contains("exit code: 1") || output.contains("exit status: 1")
        ));
    }

    #[cfg(windows)]
    #[test]
    fn checks_explicit_windows_override_without_managed_install_or_external_fallback() {
        let _guard = crate::test_support::env_lock().lock().expect("env lock");
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("codex-acp.cmd"),
            "@echo off\r\necho %1 %2>>\"%~dp0probes.txt\"\r\nif \"%1 %2\"==\"cli --version\" exit /b 0\r\nexit /b 9\r\n",
        )
        .unwrap();
        let saved = std::env::var_os(managed_acp_tools::ACP_TOOLS_DIR_ENV);
        // SAFETY: this test holds the crate-wide environment lock.
        unsafe { std::env::set_var(managed_acp_tools::ACP_TOOLS_DIR_ENV, dir.path()) };
        assert!(managed_acp_tools::managed_tools().is_empty());
        let mut checks = vec![
            upstream_check("ai-agent-claude"),
            upstream_check("ai-agent-codex"),
        ];
        checks[0].path = Some("C:\\invented-external-cli\\claude.exe".into());
        checks[1].status = CheckStatus::Warn;
        checks[1].message = "Not installed".into();
        tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(repair_windows_managed_bridge_checks(
                &mut checks,
                dir.path(),
                &[],
            ));
        let healthy = checks[1].clone();
        let probes = fs::read_to_string(dir.path().join("probes.txt")).unwrap();
        fs::write(dir.path().join("codex-acp.cmd"), "@exit /b 9\r\n").unwrap();
        tokio::runtime::Runtime::new()
            .unwrap()
            .block_on(repair_windows_managed_bridge_checks(
                &mut checks,
                dir.path(),
                &[],
            ));
        // Restore before assertions, including when the regression fails.
        unsafe {
            match saved {
                Some(value) => std::env::set_var(managed_acp_tools::ACP_TOOLS_DIR_ENV, value),
                None => std::env::remove_var(managed_acp_tools::ACP_TOOLS_DIR_ENV),
            }
        }
        let codex = &healthy;
        assert_eq!(codex.status, CheckStatus::Pass);
        assert!(codex.path.as_deref().unwrap().ends_with("codex-acp.cmd"));
        assert_eq!(codex.auth_status, None);
        assert!(codex.fix_type.is_none());
        assert_eq!(probes.trim(), "cli --version");
        let broken = &checks[1];
        assert_eq!(broken.status, CheckStatus::Fail);
        assert!(broken.path.as_deref().unwrap().ends_with("codex-acp.cmd"));
        assert!(broken.fix_type.is_none());
        assert!(broken.fix_command.is_none());
        let missing = &checks[0];
        assert_eq!(missing.status, CheckStatus::Fail);
        assert!(missing.path.is_none());
        assert!(missing.fix_type.is_none());
        assert!(missing.fix_command.is_none());
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn override_keeps_system_health_without_provider_probe_fanout() {
        let dir = tempfile::tempdir().unwrap();
        for command in ["git", "gh", "git-lfs"] {
            fs::write(dir.path().join(command), "invented inert executable").unwrap();
        }
        fs::write(
            dir.path().join("codex-acp.cmd"),
            "@echo provider-probed>\"%~dp0provider.txt\"\r\nexit /b 9\r\n",
        )
        .unwrap();
        let vars = vec![("Path".into(), dir.path().to_string_lossy().into_owned())];
        let checks = windows_override_system_checks(&vars).await;
        assert_eq!(
            checks
                .iter()
                .map(|check| check.id.as_str())
                .collect::<Vec<_>>(),
            vec!["git", "gh", "gh-auth", "git-lfs"]
        );
        assert!(checks.iter().all(|check| check.status != CheckStatus::Pass));
        assert!(!dir.path().join("provider.txt").exists());
        assert!(checks[0]
            .path
            .as_deref()
            .is_some_and(|path| path.starts_with(dir.path().to_str().unwrap())));
    }

    #[cfg(windows)]
    #[test]
    fn connected_account_cannot_mask_a_failed_override_runtime() {
        let mut check = upstream_check("ai-agent-codex");
        check.status = CheckStatus::Fail;
        check.path = Some("C:\\invented-override\\codex-acp.cmd".into());
        check.message = "Provider runtime could not start".into();
        apply_managed_account_authorization(&mut check, true);
        assert_eq!(check.status, CheckStatus::Fail);
        assert_eq!(check.auth_status, None);
        assert!(check.fix_type.is_none());
        assert_eq!(check.message, "Provider runtime could not start");
    }

    fn grok_path_check() -> &'static LocalPathCheck {
        LOCAL_PATH_CHECKS
            .iter()
            .find(|check| check.meta.id == "ai-agent-grok")
            .unwrap()
    }

    fn seconds_from_now(offset_seconds: i64) -> i64 {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        now + offset_seconds
    }

    fn write_grok_auth(dir: &Path, expires_at_seconds: i64) -> PathBuf {
        let path = dir.join("auth.json");
        let auth = serde_json::json!({
            "https://auth.x.ai": {
                "key": "test-access-token",
                "email": "dev@example.com",
                "expires_at": expires_at_seconds,
            }
        });
        fs::write(&path, auth.to_string()).unwrap();
        path
    }

    fn env_with(entries: &[(&str, &str)]) -> HashMap<String, String> {
        let mut env = HashMap::from([("PATH".to_string(), "C:\\tools".to_string())]);
        for (key, value) in entries {
            env.insert((*key).to_string(), (*value).to_string());
        }
        env
    }

    fn installed_grok_check(auth_status: AuthStatus) -> DoctorCheck {
        local_path_check_result(
            grok_path_check(),
            Some("C:\\Users\\dev\\.grok\\bin\\grok.exe".to_string()),
            Some(auth_status),
        )
    }

    #[test]
    fn grok_check_offers_sign_in_when_there_is_no_auth_file() {
        let dir = tempfile::tempdir().unwrap();
        let status = grok_auth_status_at(&dir.path().join("auth.json"), &env_with(&[]));
        assert_eq!(status, AuthStatus::NotAuthenticated);

        let check = installed_grok_check(status);
        assert_eq!(check.status, CheckStatus::Warn);
        assert_eq!(check.auth_status, Some(AuthStatus::NotAuthenticated));
        assert_eq!(check.fix_type, Some(FixType::Auth));
        assert_eq!(check.fix_command.as_deref(), Some("grok login --oauth"));
    }

    #[test]
    fn grok_check_offers_sign_in_when_the_token_has_expired() {
        let dir = tempfile::tempdir().unwrap();
        let auth_path = write_grok_auth(dir.path(), seconds_from_now(-60 * 60));
        let status = grok_auth_status_at(&auth_path, &env_with(&[]));
        assert_eq!(status, AuthStatus::NotAuthenticated);

        let check = installed_grok_check(status);
        assert_eq!(check.fix_type, Some(FixType::Auth));
        assert!(!format!("{check:?}").contains("test-access-token"));
    }

    #[test]
    fn grok_check_passes_with_a_fresh_token() {
        let dir = tempfile::tempdir().unwrap();
        let auth_path = write_grok_auth(dir.path(), seconds_from_now(60 * 60));
        let status = grok_auth_status_at(&auth_path, &env_with(&[]));
        assert_eq!(status, AuthStatus::Authenticated);

        let check = installed_grok_check(status);
        assert_eq!(check.status, CheckStatus::Pass);
        assert_eq!(check.auth_status, Some(AuthStatus::Authenticated));
        assert!(check.fix_type.is_none());
        assert!(check.fix_command.is_none());
        assert!(!format!("{check:?}").contains("test-access-token"));
    }

    #[test]
    fn grok_check_passes_with_an_api_key_and_no_sign_in() {
        let dir = tempfile::tempdir().unwrap();
        let status = grok_auth_status_at(
            &dir.path().join("auth.json"),
            &env_with(&[("XAI_API_KEY", "xai-test-key")]),
        );
        assert_eq!(status, AuthStatus::Authenticated);
        // A blank key is not a key.
        let blank = grok_auth_status_at(
            &dir.path().join("auth.json"),
            &env_with(&[("XAI_API_KEY", "  ")]),
        );
        assert_eq!(blank, AuthStatus::NotAuthenticated);
    }

    #[test]
    fn grok_check_offers_install_and_no_sign_in_when_grok_is_not_on_path() {
        let check = local_path_check_result(grok_path_check(), None, None);
        assert_eq!(check.status, CheckStatus::Fail);
        assert_eq!(check.fix_type, Some(FixType::Command));
        assert!(check.auth_status.is_none());
    }

    #[test]
    fn managed_accounts_have_no_provider_wide_sign_out() {
        assert_eq!(provider_logout_command("claude-acp"), None);
        assert_eq!(provider_logout_command("codex-acp"), None);
        assert_eq!(provider_logout_command("grok-acp"), Some("grok logout"));
        assert_eq!(provider_logout_command("copilot-acp"), None);
        assert_eq!(provider_logout_command("amp-acp"), None);
    }

    #[test]
    fn local_agents_have_backend_owned_sign_in_commands() {
        assert_eq!(
            local_agent_login_command("ai-agent-grok"),
            Some("grok login --oauth")
        );
        assert_eq!(local_agent_login_command("ai-agent-claude"), None);
        assert_eq!(
            local_agent_login_command("ai-agent-kimi"),
            Some("kimi login")
        );
        assert_eq!(local_agent_login_command("node-runtime"), None);
    }

    #[test]
    fn antigravity_setup_offers_the_installer_and_personal_oauth_only_when_needed() {
        let spec = LOCAL_PATH_CHECKS
            .iter()
            .find(|c| c.meta.id == "ai-agent-antigravity")
            .unwrap();
        let missing = local_path_check_result(spec, None, None);
        assert_eq!(missing.fix_command.as_deref(), Some(INSTALL_ANTIGRAVITY));
        let signed_out = local_path_check_result(
            spec,
            Some("agy.exe".into()),
            Some(AuthStatus::NotAuthenticated),
        );
        assert_eq!(signed_out.fix_type, Some(FixType::Auth));
        assert_eq!(signed_out.fix_command, None);
        assert_eq!(
            plan_doctor_fix(spec.meta.id, &FixType::Auth, signed_out.fix_type).unwrap(),
            DoctorFixDispatch::AntigravityLogin
        );
        let ready = local_path_check_result(
            spec,
            Some("agy.exe".into()),
            Some(AuthStatus::Authenticated),
        );
        assert_eq!(ready.status, CheckStatus::Pass);
        assert!(plan_doctor_fix(spec.meta.id, &FixType::Auth, ready.fix_type).is_err());
        assert!(provider_supports_logout("antigravity-acp"));
    }

    #[test]
    fn kimi_setup_tracks_missing_signed_out_and_authenticated_states() {
        let spec = LOCAL_PATH_CHECKS
            .iter()
            .find(|check| check.meta.id == "ai-agent-kimi")
            .unwrap();
        let missing = local_path_check_result(spec, None, None);
        assert_eq!(missing.fix_type, Some(FixType::Command));
        assert_eq!(
            missing.fix_command.as_deref(),
            Some("npm install -g @moonshot-ai/kimi-code")
        );

        let signed_out = local_path_check_result(
            spec,
            Some("kimi.cmd".into()),
            Some(AuthStatus::NotAuthenticated),
        );
        assert_eq!(signed_out.status, CheckStatus::Warn);
        assert_eq!(signed_out.fix_type, Some(FixType::Auth));
        assert_eq!(signed_out.fix_command.as_deref(), Some("kimi login"));

        let ready = local_path_check_result(
            spec,
            Some("kimi.cmd".into()),
            Some(AuthStatus::Authenticated),
        );
        assert_eq!(ready.status, CheckStatus::Pass);
        assert!(ready.fix_type.is_none());
        assert!(provider_supports_logout("kimi-acp"));
        assert_eq!(provider_logout_command("kimi-acp"), None);
    }

    #[test]
    fn kimi_fixes_use_local_commands_only_when_currently_offered() {
        for (fix, expected) in [
            (FixType::Command, "npm install -g @moonshot-ai/kimi-code"),
            (FixType::Auth, "kimi login"),
        ] {
            assert_eq!(
                local_agent_fix_command("ai-agent-kimi", &fix),
                Some(expected)
            );
            assert!(
                matches!(plan_doctor_fix("ai-agent-kimi", &fix, Some(fix.clone())).unwrap(), DoctorFixDispatch::LocalCommand(command) if command == expected)
            );
            assert!(plan_doctor_fix("ai-agent-kimi", &fix, None).is_err());
        }
        assert_eq!(
            local_agent_fix_command("ai-agent-kimi", &FixType::Bridge),
            None
        );
    }

    fn runtime_config_with_doctor(doctor: Option<RuntimeDoctorConfig>) -> RuntimeConfig {
        RuntimeConfig {
            schema_version: 2,
            customer: None,
            workspace: None,
            feature_toggles: None,
            doctor,
        }
    }

    #[test]
    fn run_doctor_fix_policy_gate_rejects_when_doctor_disabled() {
        // `run_doctor_fix` guards on `doctor_enabled(&runtime_config)` before it
        // resolves offered state or dispatches any fix. This pins the decision
        // core of that guard: a config that disables Doctor selects no dispatch
        // (the command returns `Err` before `offered_fix_for_check`), while the
        // default (absent config) keeps fixes runnable.
        let disabled = runtime_config_with_doctor(Some(RuntimeDoctorConfig {
            enabled: Some(false),
            internal_tooling_checks: None,
        }));
        assert!(!doctor_enabled(&disabled));

        let explicitly_enabled = runtime_config_with_doctor(Some(RuntimeDoctorConfig {
            enabled: Some(true),
            internal_tooling_checks: None,
        }));
        assert!(doctor_enabled(&explicitly_enabled));

        // Absent config defaults to enabled so the fix path keeps working.
        assert!(doctor_enabled(&runtime_config_with_doctor(None)));
    }

    #[test]
    fn ensure_offered_fix_rejects_a_mismatched_fix_identity() {
        // Concrete mismatch from the review: the managed Claude check offers
        // `Command`, so `(ai-agent-claude, Bridge)` must reject before the
        // networked native install, not silently install.
        assert!(
            ensure_offered_fix("ai-agent-claude", &FixType::Bridge, Some(FixType::Command))
                .is_err()
        );
        // Any non-Command identity against node-runtime is a forged pair.
        for forged in [
            FixType::Bridge,
            FixType::Auth,
            FixType::UpdateMain,
            FixType::UpdateBridge,
        ] {
            assert!(
                ensure_offered_fix("node-runtime", &forged, Some(FixType::Command)).is_err(),
                "expected {forged:?} against a Command-only check to reject"
            );
        }
    }

    #[test]
    fn ensure_offered_fix_rejects_when_the_check_offers_no_fix() {
        // A passing runtime (or an already-installed managed agent) offers no
        // fix, so every request must fail closed rather than trigger a
        // privileged reinstall.
        assert!(ensure_offered_fix("node-runtime", &FixType::Command, None).is_err());
        assert!(ensure_offered_fix("ai-agent-claude", &FixType::Command, None).is_err());
        assert!(ensure_offered_fix("ai-agent-claude", &FixType::Bridge, None).is_err());
    }

    #[test]
    fn plan_doctor_fix_forged_auth_rejects_before_selecting_the_static_command() {
        // Regression for the auth/command bypass: a forged `(ai-agent-claude,
        // Auth)` request when the check currently offers `Command` (missing
        // install) must return an `Err` from the planner — no dispatch target —
        // so `run_doctor_fix` never reaches the `CrateCommand` branch that would
        // resolve and run `claude-agent-acp --cli auth login`.
        assert!(
            plan_doctor_fix("ai-agent-claude", &FixType::Auth, Some(FixType::Command)).is_err()
        );
        // An `Auth` request against a healthy (already-authenticated) check that
        // offers nothing also rejects before target selection.
        assert!(plan_doctor_fix("ai-agent-claude", &FixType::Auth, None).is_err());
    }

    #[test]
    fn plan_doctor_fix_static_command_rejects_while_the_check_is_passing() {
        // A registered static/local `Command` fix must not be callable while the
        // check is passing: a healthy check offers no fix, so the planner rejects
        // before returning any dispatch target.
        assert!(plan_doctor_fix("ai-agent-copilot", &FixType::Command, None).is_err());
        // A `Command` request against a check that currently offers `Auth`
        // (installed but signed out) is a mismatch and also rejects.
        assert!(
            plan_doctor_fix("ai-agent-copilot", &FixType::Command, Some(FixType::Auth)).is_err()
        );
    }

    #[test]
    fn plan_doctor_fix_authorizes_and_routes_the_currently_offered_fix() {
        // The valid currently-offered paths still resolve to their exact
        // dispatch target, so legitimate fixes keep working after the gate.
        assert_eq!(
            plan_doctor_fix("node-runtime", &FixType::Command, Some(FixType::Command)).unwrap(),
            DoctorFixDispatch::NodeRuntime
        );
        // A currently-offered `Auth` on a static-command agent routes to the
        // crate command executor (which then resolves `<agent> login`).
        assert_eq!(
            plan_doctor_fix("ai-agent-copilot", &FixType::Auth, Some(FixType::Auth)).unwrap(),
            DoctorFixDispatch::CrateCommand
        );
    }

    #[test]
    fn plan_doctor_fix_rejects_forged_node_runtime_pairs() {
        // Any non-`Command` identity against node-runtime is a forged pair, and
        // a request against a healthy runtime (offers nothing) fails closed —
        // neither ever reaches the native reinstall target.
        for forged in [
            FixType::Bridge,
            FixType::Auth,
            FixType::UpdateMain,
            FixType::UpdateBridge,
        ] {
            assert!(
                plan_doctor_fix("node-runtime", &forged, Some(FixType::Command)).is_err(),
                "expected {forged:?} against a Command-only runtime to reject"
            );
        }
        assert!(plan_doctor_fix("node-runtime", &FixType::Command, None).is_err());
    }

    #[test]
    fn run_doctor_fix_cannot_resolve_update_fix_types_without_an_override() {
        // Regression for the renderer-command-override removal: `run_doctor_fix`
        // no longer accepts a command string, so the only command source for an
        // agent check is the crate's static table. Update fixes are derived
        // per-readout and are intentionally absent from that table, so a forged
        // `updateMain` / `updateBridge` request resolves to nothing and the
        // executor rejects it rather than running arbitrary text.
        for check_id in ["ai-agent-claude", "ai-agent-codex", "ai-agent-amp"] {
            assert_eq!(
                doctor::agents::lookup_fix_command(check_id, &FixType::UpdateMain),
                None
            );
            assert_eq!(
                doctor::agents::lookup_fix_command(check_id, &FixType::UpdateBridge),
                None
            );
        }
    }

    #[test]
    fn run_doctor_fix_rejects_unknown_check_ids() {
        // An unknown check id has no static fix and no local-registry fix, so
        // there is nothing for the renderer to trigger — the executor path
        // resolves `None` and fails closed.
        assert_eq!(
            doctor::agents::lookup_fix_command("totally-made-up-check", &FixType::Command),
            None
        );
        assert!(find_local_fix(
            &LOCAL_DOCTOR_REGISTRY,
            "totally-made-up-check",
            &FixType::Command
        )
        .is_none());
    }
}
