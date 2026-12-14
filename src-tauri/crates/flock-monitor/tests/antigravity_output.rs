//! Run the hook and its returned command under the same PowerShell as agy.
//! No agent, network, sign-in or change to a real profile.
#![cfg(windows)]

use serde_json::{json, Value};
use std::env;
use std::fs;
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::{Command, Output, Stdio};

const MONITOR: &str = env!("CARGO_BIN_EXE_flock-monitor");
const CONVERSATION: &str = "13579ace-0000-4321-8765-010203040506";

fn run(script: &str) -> Output {
    run_in(script, &env::temp_dir().join("flock-missing-profile"))
}

fn run_in(script: &str, home: &Path) -> Output {
    let mut hook = Command::new(MONITOR)
        .arg("antigravity-hook")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .creation_flags(0x0800_0000)
        .spawn()
        .unwrap();
    let input = json!({
        "conversationId":CONVERSATION,
        "toolCall":{"name":"run_command","args":{"CommandLine":script,"WaitMsBeforeAsync":500}}
    });
    hook.stdin
        .take()
        .unwrap()
        .write_all(input.to_string().as_bytes())
        .unwrap();
    let result = hook.wait_with_output().unwrap();
    assert!(result.status.success());
    let response: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(response["decision"], "allow");
    assert_eq!(response["overwrite"].as_object().unwrap().len(), 1);
    let mut shell = Command::new("powershell.exe");
    shell
        .env("FLOCK_AGY_MONITOR", MONITOR)
        .env("USERPROFILE", home)
        .args([
            "-NoProfile",
            "-Command",
            response["overwrite"]["CommandLine"].as_str().unwrap(),
        ])
        .creation_flags(0x0800_0000)
        .output()
        .unwrap()
}

#[test]
fn the_result_of_a_long_build_is_visible_without_reopening_its_full_log() {
    let home = env::temp_dir().join(format!("flock-output-test-{}", std::process::id()));
    fs::create_dir(&home).unwrap();
    let dir = home
        .join(".gemini/antigravity-cli/brain")
        .join(CONVERSATION);
    fs::create_dir_all(&dir).unwrap();
    let result = run_in(
        "[Console]::Out.Write(('x' * 1048576)); [Console]::Error.Write('Build failed'); exit 37",
        &home,
    );
    let mut logs = fs::read_dir(dir.join(".system_generated/tasks")).unwrap();
    let full = fs::read(logs.next().unwrap().unwrap().path()).unwrap();
    assert!(logs.next().is_none());
    drop(logs);
    fs::remove_dir_all(home).unwrap();
    assert_eq!(result.status.code(), Some(37));
    assert_eq!(full.len(), 1048576 + b"Build failed".len());
    assert!(full.ends_with(b"Build failed"));
    assert!(result.stdout.len() < 20 * 1024);
    assert!(result.stdout.ends_with(b"Build failed"));
}

#[test]
fn preserves_console_streams_quoting_and_shell_exit_status() {
    let result = run(r#"[Console]::Out.Write("a ‘é’ ‚x‛")
[Console]::Error.Write('it''s "quoted"')
if (Test-Path Env:FLOCK_AGY_COMMAND) { exit 11 }
exit 37"#);
    assert_eq!(result.status.code(), Some(37));
    assert_eq!(
        String::from_utf8(result.stdout).unwrap(),
        r#"a ‘é’ ‚x‛it's "quoted""#
    );
}

#[test]
fn a_failed_spill_reports_the_loss_without_changing_the_commands_exit_status() {
    let result = run("[Console]::Out.Write(('x' * 1048576)); exit 37");
    assert_eq!(result.status.code(), Some(37));
    assert!(String::from_utf8_lossy(&result.stderr).contains("output"));
    assert!(result.stdout.len() < 32 * 1024);
}
