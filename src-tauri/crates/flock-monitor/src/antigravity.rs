//! Antigravity snapshots the whole command stream each second it changes.
//! Feed it a bounded preview and put overflow alongside its own task logs.
use serde_json::{json, Value};
use std::env;
use std::fs::{self, File};
use std::io::{self, BufWriter, Read, Seek, SeekFrom, Write};
use std::os::windows::fs::MetadataExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc;
use std::time::{Duration, Instant};
use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

const PREVIEW: usize = 16 * 1024;
const FLUSH_INTERVAL: Duration = Duration::from_millis(200);
const SCRIPT: &str = "FLOCK_AGY_COMMAND";

/// Only return a decision here. The shell starts after agy's ordinary
/// permission check, in the workspace and process tree agy selected.
pub(super) fn hook() {
    let mut input = Vec::new();
    let decision = io::stdin()
        .take(8 * 1024 * 1024)
        .read_to_end(&mut input)
        .ok()
        .and_then(|_| serde_json::from_slice::<Value>(&input).ok())
        .and_then(|request| protect(&request))
        .unwrap_or_else(|| {
            json!({
                "decision": "deny",
                "reason": "Flock could not prepare the command output. Try a shorter command."
            })
        });
    println!("{decision}");
}

fn protect(request: &Value) -> Option<Value> {
    let tool = &request["toolCall"];
    if tool["name"] != "run_command" {
        return None;
    }
    let script = tool["args"]["CommandLine"].as_str()?;
    let id = request["conversationId"].as_str()?;
    if script.contains('\0') || script.is_empty() || !valid_id(id) {
        return None;
    }
    // A literal environment value avoids Windows PowerShell 5.1 re-parsing
    // native arguments, including embedded double quotes and newlines. It
    // treats curly single quotes as delimiters as well as the ASCII one.
    let mut command = format!("$ErrorActionPreference='Stop'; $env:{SCRIPT}='");
    for c in script.chars() {
        if matches!(c, '\'' | '\u{2018}'..='\u{201b}') {
            command.push(c);
        }
        command.push(c);
    }
    command.push_str(&format!(
        "'; & $env:FLOCK_AGY_MONITOR antigravity-hook --capture={id}; exit $LASTEXITCODE"
    ));
    if super::quoted_arg_code_units(command.as_ref()) > super::MAX_COMMAND_LINE_CODE_UNITS {
        return None;
    }
    Some(json!({"decision":"allow","overwrite":{"CommandLine":command}}))
}

// A trajectory and its conversation can have different ids. Only the latter
// names the directory containing agy's task log.
fn valid_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

fn log_path(id: &str) -> io::Result<PathBuf> {
    let home = env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .ok_or_else(|| io::Error::other("Missing Antigravity profile"))?;
    let mut dir = home;
    for name in [
        ".gemini",
        "antigravity-cli",
        "brain",
        id,
        ".system_generated",
        "tasks",
    ] {
        dir.push(name);
        if matches!(name, ".system_generated" | "tasks") {
            fs::create_dir_all(&dir)?;
        }
        let meta = fs::symlink_metadata(&dir)?;
        if !meta.is_dir() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(io::Error::other("Unsafe Antigravity output directory"));
        }
    }
    Ok(dir.join(format!("flock-{}.log", super::next_pending_generation())))
}

/// Stream short commands directly. Bound both bytes and time: even one
/// byte per second would otherwise trigger thousands of full snapshots.
#[derive(Default)]
struct Output {
    prefix: Vec<u8>,
    sent: usize,
    started: Option<Instant>,
    log: Option<BufWriter<File>>,
}

impl Output {
    fn push(
        &mut self,
        bytes: &[u8],
        out: &mut impl Write,
        path: impl FnOnce() -> io::Result<PathBuf>,
    ) -> io::Result<()> {
        if let Some(log) = &mut self.log {
            return log.write_all(bytes);
        }
        let elapsed = self.started.get_or_insert_with(Instant::now).elapsed();
        let take = bytes.len().min(PREVIEW - self.prefix.len());
        self.prefix.extend_from_slice(&bytes[..take]);
        self.publish(out, false)?;
        if take == bytes.len() && elapsed < Duration::from_secs(1) {
            return Ok(());
        }
        let path = path()?;
        // Windows PowerShell can send thousands of tiny writes per MiB.
        let mut log = BufWriter::with_capacity(64 * 1024, File::create_new(&path)?);
        log.write_all(&self.prefix)?;
        log.write_all(&bytes[take..])?;
        log.flush()?;
        self.log = Some(log);
        writeln!(
            out,
            "\n[Flock] Full command output is being saved to {}",
            path.display()
        )?;
        out.flush()
    }

    fn publish(&mut self, out: &mut impl Write, final_chunk: bool) -> io::Result<()> {
        let mut part = &self.prefix[self.sent..];
        if !final_chunk {
            if let Err(error) = std::str::from_utf8(part) {
                if error.error_len().is_none() {
                    part = &part[..error.valid_up_to()];
                }
            }
        }
        out.write_all(part)?;
        self.sent += part.len();
        out.flush()
    }

    // Return the final result once. Never re-publish a moving tail, which
    // would make agy snapshot its task log every second again.
    fn finish(&mut self, out: &mut impl Write) -> io::Result<()> {
        let Some(log) = &mut self.log else {
            return self.publish(out, true);
        };
        log.flush()?;
        let log = log.get_mut();
        let mut tail = [0; 2048];
        let unseen = log.stream_position()?.saturating_sub(self.sent as u64);
        let n = unseen.min(tail.len() as u64) as usize;
        if n == 0 {
            return Ok(());
        }
        log.seek(SeekFrom::End(-(n as i64)))?;
        log.read_exact(&mut tail[..n])?;
        let mut part = &tail[..n];
        if unseen > n as u64 {
            while matches!(part.first(), Some(0x80..=0xbf)) {
                part = &part[1..];
            }
            writeln!(out, "[Flock] End of command output:")?;
        }
        out.write_all(part)?;
        out.flush()
    }
}

pub(super) fn capture(id: &str) -> io::Result<i32> {
    if !valid_id(id) {
        return Err(io::Error::other("Invalid Antigravity conversation"));
    }
    let script = env::var(SCRIPT).map_err(|_| io::Error::other("Missing Antigravity command"))?;
    let windows =
        env::var_os("SystemRoot").ok_or_else(|| io::Error::other("Missing Windows directory"))?;
    let shell = Path::new(&windows).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
    // Match the CLI's UTF-8 PowerShell command. Redirect handles, not a
    // PowerShell pipeline: console writes and the shell exit code both matter.
    let (mut reader, writer) = io::pipe()?;
    let mut child = Command::new(shell)
        .env_remove(SCRIPT)
        // The outer PowerShell has already run the startup profiles.
        .arg("-NoProfile")
        .arg("-Command")
        .arg(format!("try {{ $OutputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::OutputEncoding = $OutputEncoding }} catch {{}}; {script}"))
        .creation_flags(CREATE_NO_WINDOW)
        .stdout(writer.try_clone()?)
        .stderr(writer)
        .spawn()?;
    // A server started by the shell can retain the pipe after the shell exits.
    // Only the reader may block on it, never the process waiting for the exit.
    let (tx, rx) = mpsc::sync_channel(2);
    std::thread::spawn(move || loop {
        let mut bytes = vec![0; 16 * 1024];
        match reader.read(&mut bytes) {
            Ok(0) => return,
            Ok(n) => bytes.truncate(n),
            Err(error) => {
                let _ = tx.send(Err(error));
                return;
            }
        }
        if tx.send(Ok(bytes)).is_err() {
            return;
        }
    });
    let mut output = Output::default();
    let mut stdout = io::stdout().lock();
    let mut exited = None;
    let mut failed = false;
    let mut next_flush = Instant::now() + FLUSH_INTERVAL;
    loop {
        let mut result = match rx.recv_timeout(next_flush.saturating_duration_since(Instant::now()))
        {
            Ok(chunk) if !failed => {
                chunk.and_then(|bytes| output.push(&bytes, &mut stdout, || log_path(id)))
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Ok(_) | Err(mpsc::RecvTimeoutError::Timeout) => Ok(()),
        };
        // Readers of the full log should see progress even if the command
        // pauses or continues writing at a trickle.
        if Instant::now() >= next_flush {
            next_flush = Instant::now() + FLUSH_INTERVAL;
            if !failed {
                result = result.and_then(|()| output.log.as_mut().map_or(Ok(()), Write::flush));
            }
        }
        if let Err(error) = result {
            // Keep draining: the command may have side effects and must not
            // be blocked, re-run or reported as a different exit.
            eprintln!(
                "\n[Flock] The command started but some output could not be saved ({error})."
            );
            failed = true;
        }
        // A flush deadline can coincide with the shell exiting. Give the
        // reader time to hand over the last bytes before abandoning an open pipe.
        if child.try_wait()?.is_some()
            && exited.get_or_insert_with(Instant::now).elapsed() >= Duration::from_secs(1)
        {
            break;
        }
    }
    let code = child.wait()?.code().unwrap_or(1);
    if !failed {
        if let Err(error) = output.finish(&mut stdout) {
            eprintln!(
                "\n[Flock] Could not save or display the last lines of command output ({error})."
            );
        }
    }
    Ok(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_does_not_hide_a_second_prompt_waiting_for_input() {
        let mut output = Output::default();
        let mut shown = vec![];
        for line in [b"Starting...\n".as_slice(), b"Ready? "] {
            output
                .push(line, &mut shown, || panic!("short command wrote a log"))
                .unwrap();
        }
        assert_eq!(shown, b"Starting...\nReady? ");
    }

    #[test]
    fn a_slow_trickle_only_publishes_a_preview_and_the_result_once() {
        let path = env::temp_dir().join(format!(
            "flock-{}.log",
            super::super::next_pending_generation()
        ));
        let mut output = Output::default();
        let mut shown = Vec::new();
        output.push(b"start\n", &mut shown, || panic!()).unwrap();
        output.started = Some(Instant::now() - Duration::from_secs(2));
        output
            .push(b"running\n", &mut shown, || Ok(path.clone()))
            .unwrap();
        let preview = shown.clone();
        for _ in 0..32 {
            output.push(b"tick\n", &mut shown, || panic!()).unwrap();
        }
        assert_eq!(shown, preview);
        output.finish(&mut shown).unwrap();
        assert_eq!(shown[preview.len()..], b"tick\n".repeat(32));
        drop(output);
        let full = fs::read(&path).unwrap();
        fs::remove_file(path).unwrap();
        assert_eq!(
            full,
            format!("start\nrunning\n{}", "tick\n".repeat(32)).as_bytes()
        );
    }

    #[test]
    fn overflow_retains_exact_bytes_without_more_preview_writes_or_split_utf8() {
        let path = env::temp_dir().join(format!(
            "flock-{}.log",
            super::super::next_pending_generation()
        ));
        let mut output = Output::default();
        let mut shown = Vec::new();
        let mut bytes = vec![b'x'; PREVIEW - 1];
        bytes.extend_from_slice("界".as_bytes());
        output
            .push(&bytes[..PREVIEW], &mut shown, || panic!("premature spill"))
            .unwrap();
        output
            .push(&bytes[PREVIEW..], &mut shown, || Ok(path.clone()))
            .unwrap();
        let preview = shown.clone();
        for _ in 0..64 {
            output
                .push(&bytes, &mut shown, || panic!("opened the same log again"))
                .unwrap();
        }
        drop(output);
        let full = fs::read(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!(shown, preview);
        assert!(std::str::from_utf8(&shown)
            .unwrap()
            .contains(path.to_str().unwrap()));
        assert!(shown.len() < PREVIEW + 1024);
        assert!(full == bytes.repeat(65));
    }

    #[test]
    fn invalid_requests_cannot_select_a_path_or_overflow_windows_argv() {
        let mut request = json!({"conversationId":"../elsewhere", "toolCall":{
            "name":"run_command", "args":{"CommandLine":"Get-Date"}
        }});
        assert!(protect(&request).is_none());
        request["conversationId"] = json!("13579ace-0000-4321-8765-010203040506");
        assert!(protect(&request).is_some());
        request["toolCall"]["args"]["CommandLine"] = json!("\"".repeat(20_000));
        assert!(protect(&request).is_none());
    }
}
