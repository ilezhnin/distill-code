//! Offline policy renewal from the app: asked for by the operator, or by
//! judging when a judge's check went stale. Only bundled public probe inputs
//! enter the sandbox; no account, candidate artifact or paid model is used.
use super::{
    agent_host::{
        execution::{self, NativeProvider},
        text_execution,
    },
    benchmark_sandbox as sandbox,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::Duration;

const ATTESTATION: &str = include_str!("../../resources/benchmark-linux-text-attestation.py");
const PREPARE: &str = include_str!("../../resources/benchmark-linux-text-probe-prepare.py");
const DEADLINE: Duration = Duration::from_secs(12 * 60);
static CHECK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

// Preserve the paths the existing offline suites import, even in an installed
// app without a checkout or a host Node installation.
const INPUTS: &[(&str, &str)] = &[
    (
        "scripts/benchmark-native-policy-probe.mjs",
        include_str!("../../../scripts/benchmark-native-policy-probe.mjs"),
    ),
    (
        "scripts/benchmark-provider-policy-probe.mjs",
        include_str!("../../../scripts/benchmark-provider-policy-probe.mjs"),
    ),
    (
        "scripts/benchmark-linux-text-probe-entry.mjs",
        include_str!("../../../scripts/benchmark-linux-text-probe-entry.mjs"),
    ),
    (
        "src-tauri/src/services/agent_host/execution.rs",
        include_str!("agent_host/execution.rs"),
    ),
    (
        "src-tauri/src/services/agent_host/text_execution.rs",
        include_str!("agent_host/text_execution.rs"),
    ),
    (
        "src-tauri/resources/benchmark-native-policies.json",
        include_str!("../../resources/benchmark-native-policies.json"),
    ),
    (
        "src-tauri/resources/benchmark-claude-policy.mjs",
        include_str!("../../resources/benchmark-claude-policy.mjs"),
    ),
    (
        "src-tauri/resources/benchmark-codex-policy.mjs",
        include_str!("../../resources/benchmark-codex-policy.mjs"),
    ),
    (
        "src-tauri/resources/benchmark-kimi-policy.mjs",
        include_str!("../../resources/benchmark-kimi-policy.mjs"),
    ),
    (
        "src-tauri/resources/benchmark-linux-text-kimi.mjs",
        include_str!("../../resources/benchmark-linux-text-kimi.mjs"),
    ),
    (
        "src-tauri/resources/benchmark-linux-text-bootstrap.mjs",
        include_str!("../../resources/benchmark-linux-text-bootstrap.mjs"),
    ),
    (
        "src-tauri/resources/benchmark-zai-policy.mjs",
        include_str!("../../resources/benchmark-zai-policy.mjs"),
    ),
    (
        "src-tauri/resources/benchmark-antigravity-acp.mjs",
        include_str!("../../resources/benchmark-antigravity-acp.mjs"),
    ),
    (
        "src-tauri/resources/benchmark-sandbox/bench-enter",
        include_str!("../../resources/benchmark-sandbox/bench-enter"),
    ),
];

fn archive() -> Result<Vec<u8>, String> {
    let mut tar = tar::Builder::new(Vec::new());
    for (path, text) in INPUTS {
        let mut header = tar::Header::new_gnu();
        header.set_size(text.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        tar.append_data(&mut header, path, text.as_bytes())
            .map_err(|e| e.to_string())?;
    }
    tar.into_inner().map_err(|e| e.to_string())
}

async fn call(
    program: &str,
    args: &[&str],
    input: Option<&[u8]>,
    timeout: Duration,
) -> Result<Vec<u8>, String> {
    let out = sandbox::invoke_bounded(program, args, input, 256 * 1024, timeout)
        .await
        .map_err(|e| e.to_string())?;
    if !out.success() {
        return Err(format!("Sandbox check failed: {}", out.reason()));
    }
    if out.truncated {
        return Err("Sandbox check exceeded its output limit".into());
    }
    Ok(out.stdout)
}

async fn attest(args: &[&str], input: Option<&[u8]>) -> Result<Vec<u8>, String> {
    let mut command = vec!["control", "--", "/usr/bin/python3", "-c", ATTESTATION];
    command.extend_from_slice(args);
    call(
        "/usr/local/sbin/bench-budget",
        &command,
        input,
        Duration::from_secs(120),
    )
    .await
}

fn decode(bytes: &[u8]) -> Result<Value, String> {
    serde_json::from_slice(bytes).map_err(|e| format!("Invalid sandbox check report: {e}"))
}

fn receipt(
    provider: NativeProvider,
    revision: &str,
    artifacts: &Value,
    report: &Value,
    after_revision: &str,
    after_artifacts: &Value,
) -> Result<Value, String> {
    if report["status"] != "passed" || report["checks"].as_array().is_none_or(|c| c.len() < 5) {
        return Err("The offline sandbox policy check did not pass".into());
    }
    if revision != after_revision || artifacts != after_artifacts {
        return Err("The sandbox runtime changed during the check. Check again.".into());
    }
    Ok(json!({
        "schemaVersion": 1, "recipe": text_execution::RECIPE,
        "provider": provider.key(), "sandboxRevision": revision,
        "policyFingerprint": text_execution::policy_fingerprint(provider),
        "runtimeArtifacts": artifacts, "status": "passed",
        "qualifiedAt": chrono::Utc::now().to_rfc3339(),
        "probeReportHash": hex::encode(Sha256::digest(execution::canonical_json(report))),
    }))
}

/// What an automatic renewal asked for by judging is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Automatic {
    /// Running or queued behind another check: judging can wait for it.
    Running,
    /// The last one failed recently: only the operator can act now.
    Failed,
}

/// A failed automatic renewal is not tried again for this long, so a sandbox
/// that cannot pass the check does not keep judging waiting on it.
const AUTOMATIC_RETRY: Duration = Duration::from_secs(30 * 60);

/// Per provider: `None` while a renewal runs, the time of its failure after.
type AutomaticState = std::collections::HashMap<&'static str, Option<std::time::Instant>>;
static AUTOMATIC: std::sync::LazyLock<std::sync::Mutex<AutomaticState>> =
    std::sync::LazyLock::new(Default::default);

/// Whether to start an automatic renewal, given the provider's last one.
fn automatic_start(last: Option<&Option<std::time::Instant>>) -> Result<(), Automatic> {
    match last {
        Some(None) => Err(Automatic::Running),
        Some(Some(failed)) if failed.elapsed() < AUTOMATIC_RETRY => Err(Automatic::Failed),
        _ => Ok(()),
    }
}

/// Renews `provider`'s check without the operator, for a judge panel that is
/// short only because the check went stale, as every update of the app makes
/// it. It is the check **Update sandbox check** runs: bundled probe inputs,
/// synthetic credentials and a loopback endpoint, no account and no paid
/// model. It waits for a check already running rather than refusing.
pub(crate) fn renew_automatically(provider: NativeProvider) -> Automatic {
    {
        let mut state = AUTOMATIC
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Err(now) = automatic_start(state.get(provider.key())) {
            return now;
        }
        state.insert(provider.key(), None);
    }
    tauri::async_runtime::spawn(async move {
        let result = renew_if_stale(provider).await;
        let mut state = AUTOMATIC
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        match result {
            Ok(()) => {
                log::info!(
                    "[benchmarks] renewed the {} sandbox check for judging",
                    provider.key()
                );
                state.remove(provider.key());
            }
            // A busy sandbox says nothing about the check: the next judging
            // pass asks for it again.
            Err(error) if error.contains("resource_busy") => {
                log::info!(
                    "[benchmarks] the automatic {} sandbox check waits for the sandbox: {error}",
                    provider.key()
                );
                state.remove(provider.key());
            }
            Err(error) => {
                log::warn!(
                    "[benchmarks] the automatic {} sandbox check failed: {error}",
                    provider.key()
                );
                state.insert(provider.key(), Some(std::time::Instant::now()));
            }
        }
    });
    Automatic::Running
}

/// Renews `provider`'s check unless it is current, for the app's own
/// renewals: a Resume, or judging. It waits for a check already running,
/// the operator's or an automatic one, rather than refusing.
pub(crate) async fn renew_if_stale(provider: NativeProvider) -> Result<(), String> {
    let _lock = CHECK.lock().await;
    let status = sandbox::observe_now().await.map_err(|e| e.to_string())?;
    if text_execution::require_proof(provider, &status)
        .await
        .is_ok()
    {
        return Ok(());
    }
    let result = check(provider, status).await;
    if result.is_ok() {
        forget_automatic_failure(provider);
    }
    result
}

/// A check that passed ends an automatic one's failure wait.
fn forget_automatic_failure(provider: NativeProvider) {
    let mut state = AUTOMATIC
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if matches!(state.get(provider.key()), Some(Some(_))) {
        state.remove(provider.key());
    }
}

pub(crate) async fn renew(provider: NativeProvider) -> Result<(), String> {
    let _lock = CHECK
        .try_lock()
        .map_err(|_| "resource_busy: a sandbox check is already running")?;
    let status = sandbox::observe_now().await.map_err(|e| e.to_string())?;
    let result = check(provider, status).await;
    if result.is_ok() {
        forget_automatic_failure(provider);
    }
    result
}

/// Runs the offline check under `CHECK`, which the caller holds.
async fn check(provider: NativeProvider, status: sandbox::Status) -> Result<(), String> {
    let artifacts = decode(&attest(&["inspect", provider.key()], None).await?)?;
    let id = format!("policy-{}-{}", provider.key(), uuid::Uuid::new_v4());
    let mut cleanup = sandbox::Cleanup(Some(id.clone()));
    let result = async {
        call(
            "/usr/local/sbin/bench-budget",
            &["prep", &id, "--", "/usr/bin/python3", "-c", PREPARE, &id],
            Some(&archive()?),
            Duration::from_secs(120),
        )
        .await?;
        let installed = match provider {
            NativeProvider::Claude => {
                "/opt/distill-tools/claude-acp/node_modules/@agentclientprotocol/claude-agent-acp"
            }
            NativeProvider::Codex => {
                "/opt/distill-tools/codex-acp/node_modules/@agentclientprotocol/codex-acp"
            }
            NativeProvider::Kimi => "/opt/distill-tools/kimi/node_modules/@moonshot-ai/kimi-code",
            NativeProvider::Grok => artifacts["grokNative"]["path"]
                .as_str()
                .ok_or("Missing Grok runtime")?,
            NativeProvider::Antigravity => artifacts["entrypoint"]["path"]
                .as_str()
                .ok_or("Missing Antigravity runtime")?,
            NativeProvider::Zai => artifacts["entrypoint"]["path"]
                .as_str()
                .ok_or("Missing Z.ai runtime")?,
        };
        let deadline = format!(
            "DISTILL_BENCH_DEADLINE_MS={}",
            chrono::Utc::now().timestamp_millis() + DEADLINE.as_millis() as i64
        );
        let native = format!("DISTILL_LINUX_PROBE_ARTIFACTS={artifacts}");
        let plugin = format!(
            "DISTILL_BENCH_OPENCODE_PLUGIN={}",
            provider.adapter().unwrap_or("")
        );
        let mut args = vec![
            "probe",
            &id,
            "DISTILL_BENCH_RESOURCE_CLASS=text",
            &deadline,
            "DISTILL_LINUX_POLICY_PROBE=offline-v1",
            &native,
        ];
        if provider == NativeProvider::Zai {
            args.push(&plugin);
        }
        args.extend([
            "--",
            "/usr/local/bin/node",
            "/workspace/scripts/benchmark-linux-text-probe-entry.mjs",
            provider.key(),
        ]);
        if provider == NativeProvider::Claude {
            args.push("/workspace/scripts/benchmark-native-policy-probe.mjs");
        } else {
            args.extend([
                "/workspace/scripts/benchmark-provider-policy-probe.mjs",
                provider.key(),
            ]);
        }
        args.extend([installed, "--linux-sandbox"]);
        let report = decode(&call("/usr/local/sbin/bench-run", &args, None, DEADLINE).await?)?;
        let after = sandbox::observe_now().await.map_err(|e| e.to_string())?;
        let after_artifacts = decode(&attest(&["inspect", provider.key()], None).await?)?;
        let proof = receipt(
            provider,
            &status.revision,
            &artifacts,
            &report,
            &after.revision,
            &after_artifacts,
        )?;
        let fingerprint = text_execution::policy_fingerprint(provider);
        attest(
            &["write", provider.key(), &status.revision, &fingerprint],
            Some(proof.to_string().as_bytes()),
        )
        .await?;
        // Read the protected receipt through the same gate used by dispatch.
        text_execution::require_proof(provider, &after).await?;
        Ok(())
    }
    .await;
    if sandbox::clean(&id).await.is_ok() {
        cleanup.0 = None;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packaged_probe_contains_only_the_public_allowlist() {
        let bytes = archive().unwrap();
        let mut tar = tar::Archive::new(bytes.as_slice());
        let paths: Vec<_> = tar
            .entries()
            .unwrap()
            .map(|e| e.unwrap().path().unwrap().into_owned())
            .collect();
        assert_eq!(paths.len(), INPUTS.len());
        for (path, (expected, _)) in paths.iter().zip(INPUTS) {
            assert_eq!(path.to_str().unwrap(), *expected);
            assert!(!path.is_absolute());
            assert!(!path
                .components()
                .any(|c| c == std::path::Component::ParentDir));
        }
    }

    #[test]
    fn packaged_probe_includes_every_repo_file_the_probe_scripts_read() {
        let packaged: std::collections::BTreeSet<&str> =
            INPUTS.iter().map(|(path, _)| *path).collect();
        let mut referenced = std::collections::BTreeSet::new();
        let is_path_byte =
            |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'/' | b'-');
        let is_name_byte = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_');
        for (script, source) in INPUTS
            .iter()
            .filter(|(path, _)| path.starts_with("scripts/"))
        {
            // Scan directly from each `src-tauri/` occurrence so escaped quotes
            // or single-quoted strings earlier in the file never desynchronize
            // extraction.
            for (start, _) in source.match_indices("src-tauri/") {
                let rest = &source[start..];
                let end = rest.bytes().take_while(|&b| is_path_byte(b)).count();
                let path = rest[..end].trim_end_matches('.');
                let is_sandbox_helper = path.starts_with("src-tauri/resources/benchmark-sandbox/")
                    && path.len() > "src-tauri/resources/benchmark-sandbox/".len();
                if (path.contains('.') || is_sandbox_helper) && !path.ends_with('/') {
                    referenced.insert(path.to_owned());
                    assert!(
                        packaged.contains(path),
                        "{script} reads {path}, which is missing from benchmark_policy_check::INPUTS"
                    );
                }
            }
            // Also catch resource adapters selected inside template literals
            // such as `src-tauri/resources/${linux ? "benchmark-linux-text-kimi.mjs" : ...}`.
            for (start, _) in source.match_indices("benchmark-") {
                if start > 0 && is_name_byte(source.as_bytes()[start - 1]) {
                    continue;
                }
                let rest = &source[start..];
                let end = rest.bytes().take_while(|&b| is_name_byte(b)).count();
                let name = &rest[..end];
                if name.ends_with(".mjs") || name.ends_with(".json") {
                    let is_script = packaged.contains(&format!("scripts/{name}") as &str);
                    let resource = format!("src-tauri/resources/{name}");
                    if !is_script {
                        referenced.insert(resource.clone());
                        assert!(
                            packaged.contains(resource.as_str()),
                            "{script} references {resource}, which is missing from benchmark_policy_check::INPUTS"
                        );
                    }
                }
            }
        }
        assert!(
            referenced.contains("src-tauri/src/services/agent_host/text_execution.rs"),
            "expected text_execution.rs among referenced probe inputs: {referenced:?}"
        );
        assert!(
            referenced.contains("src-tauri/resources/benchmark-linux-text-kimi.mjs"),
            "expected template-literal Kimi adapter among referenced probe inputs: {referenced:?}"
        );
        assert!(
            referenced.contains("src-tauri/resources/benchmark-antigravity-acp.mjs"),
            "expected Antigravity adapter among referenced probe inputs: {referenced:?}"
        );
        assert!(
            referenced.contains("src-tauri/resources/benchmark-sandbox/bench-enter"),
            "expected bench-enter among referenced probe inputs: {referenced:?}"
        );
        assert!(referenced.len() >= 11, "{referenced:?}");
    }

    /// Every fixture of the Grok control writes the one marker file, and the
    /// one that finishes last names it. A label the control does not know
    /// fails the whole check whenever its fixture writes last: the Claude
    /// hook's did so every other run in the Linux sandbox (11-16), which left
    /// Grok's sandbox check unrenewed until someone asked again.
    #[test]
    fn the_grok_control_knows_every_label_its_fixtures_write() {
        let probe = INPUTS
            .iter()
            .find(|(path, _)| path.ends_with("benchmark-provider-policy-probe.mjs"))
            .unwrap()
            .1;
        let grok = &probe[probe.find("async function probeGrok").unwrap()
            ..probe.find("async function probeKimi").unwrap()];
        let known = &grok[grok.find("const grokMarkerLabel").unwrap()..];
        let known = &known[..known.find(".includes(grokMarkerLabel)").unwrap()];
        let mut labels = Vec::new();
        for call in ["writeMarker(\"", "sessionStartHook(\""] {
            for (at, _) in grok.match_indices(call) {
                let rest = &grok[at + call.len()..];
                labels.push(&rest[..rest.find('"').unwrap()]);
            }
        }
        assert!(labels.len() >= 5, "{labels:?}");
        for label in labels {
            assert!(
                known.contains(&format!("\"{label}\"")),
                "the Grok control fails when the {label} fixture writes the marker last"
            );
        }
    }

    #[test]
    fn automatic_renewal_runs_once_and_backs_off_after_a_failure() {
        use std::time::Instant;
        assert_eq!(automatic_start(None), Ok(()));
        assert_eq!(automatic_start(Some(&None)), Err(Automatic::Running));
        assert_eq!(
            automatic_start(Some(&Some(Instant::now()))),
            Err(Automatic::Failed)
        );
        let long_ago = Instant::now().checked_sub(AUTOMATIC_RETRY + Duration::from_secs(1));
        if let Some(long_ago) = long_ago {
            assert_eq!(automatic_start(Some(&Some(long_ago))), Ok(()));
        }
    }

    #[test]
    fn receipt_requires_a_pass_and_unchanged_runtime() {
        let artifacts = json!({"entrypoint": {"sha256": "fixture"}});
        let report = json!({"status":"passed", "checks":["a","b","c","d","e"]});
        let make = |report: &Value, revision: &str, after: &Value| {
            receipt(
                NativeProvider::Zai,
                "revision",
                &artifacts,
                report,
                revision,
                after,
            )
        };
        assert!(make(&report, "revision", &artifacts).is_ok());
        assert!(make(
            &json!({"status":"failed", "checks":[1,2,3,4,5]}),
            "revision",
            &artifacts
        )
        .is_err());
        assert!(make(
            &json!({"status":"passed", "checks":[]}),
            "revision",
            &artifacts
        )
        .is_err());
        assert!(make(&report, "changed", &artifacts).is_err());
        assert!(make(&report, "revision", &json!({})).is_err());
    }
}
