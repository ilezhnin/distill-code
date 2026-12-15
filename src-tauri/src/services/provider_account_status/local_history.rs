//! Recover older provider measurements on first use of a chart. Only typed
//! quota values leave the native process. Never return paths or raw records.
use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{ErrorKind, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::{now_ms, timestamp};
use crate::services::{flock_root, provider_accounts};

const DAY: i64 = 86_400_000;
const BLOCK: u64 = 32 * 1024;
const MAX_FILES: usize = 2048;

#[derive(serde::Serialize)]
pub struct Reading {
    at: i64,
    end: i64,
    minutes: u32,
    used: f64,
    fable: bool,
}

pub fn for_account(app: &tauri::AppHandle, id: &str) -> Result<Vec<Reading>, String> {
    let account = provider_accounts::account(app, id)?;
    if !account.enabled || account.auth_method != provider_accounts::AuthMethod::OAuth {
        return Err("Quota history requires an enabled subscription account".into());
    }
    let home = provider_accounts::account_home(app, &account)?;
    read_history(&home, &account.provider_id, now_ms())
}

#[derive(Default)]
struct Samples(BTreeMap<(u32, bool, i64), Reading>);

impl Samples {
    fn add(&mut self, at: i64, end: i64, minutes: u32, used: f64, fable: bool) {
        if !(0.0..=100.0).contains(&used) || at >= end || end - at > i64::from(minutes) * 60_000 {
            return;
        }
        // Timestamps of the same reset often differ by a second. Deduplicate
        // concurrent threads by observation time, separately for each window.
        let bucket = if minutes == 300 { 60_000 } else { 300_000 };
        let key = (minutes, fable, at / bucket);
        if self.0.get(&key).is_none_or(|previous| previous.at < at) {
            self.0.insert(
                key,
                Reading {
                    at,
                    end,
                    minutes,
                    used,
                    fable,
                },
            );
        }
    }
}

fn read_history(home: &Path, provider: &str, now: i64) -> Result<Vec<Reading>, String> {
    let mut samples = Samples::default();
    match provider {
        "codex-acp" => codex(home, now, &mut samples)?,
        "claude-acp" => claude(home, now, &mut samples)?,
        _ => return Err("No local quota history for this provider".into()),
    }
    Ok(samples.0.into_values().collect())
}

fn read_error(_: std::io::Error) -> String {
    "Could not read local quota history".into()
}

fn files(
    home: &Path,
    dir: &Path,
    prefix: &str,
    suffix: &str,
    limit: usize,
) -> Result<Vec<PathBuf>, String> {
    flock_root::reject_document_links(home, dir)?;
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(read_error(e)),
    };
    let mut paths = Vec::new();
    for entry in entries.take(8192) {
        let entry = entry.map_err(read_error)?;
        let name = entry.file_name();
        let s = name.to_string_lossy();
        if s.starts_with(prefix)
            && s.ends_with(suffix)
            && entry.file_type().map_err(read_error)?.is_file()
        {
            paths.push(entry.path());
        }
    }
    paths.sort_unstable_by(|a, b| b.cmp(a));
    paths.truncate(limit);
    Ok(paths)
}

fn open(home: &Path, path: &Path) -> Result<Option<File>, String> {
    flock_root::reject_document_links(home, path)?;
    match File::open(path) {
        Ok(file) => Ok(Some(file)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(read_error(e)),
    }
}

fn codex(home: &Path, now: i64, samples: &mut Samples) -> Result<(), String> {
    let mut paths = Vec::new();
    // Only the date partitions containing this and the three comparison
    // weeks. Allow for local time in the directory name.
    for days in -1..=29 {
        let day = chrono::DateTime::from_timestamp_millis(now - days * DAY)
            .ok_or("Invalid history date")?;
        let dir = home
            .join("sessions")
            .join(day.format("%Y/%m/%d").to_string());
        paths.extend(files(
            home,
            &dir,
            "rollout-",
            ".jsonl",
            MAX_FILES - paths.len(),
        )?);
        if paths.len() == MAX_FILES {
            break;
        }
    }
    // Bounded even for multi-GB homes. One tail per thread, plus a few
    // evenly spaced samples for long threads on less busy accounts.
    let blocks = (MAX_FILES / paths.len().max(1)).min(32) as u64;
    let mut bytes = vec![0; BLOCK as usize];
    for path in paths {
        let Some(mut file) = open(home, &path)? else {
            continue;
        };
        let len = file.metadata().map_err(read_error)?.len();
        let count = blocks.min(len.div_ceil(BLOCK));
        for i in 0..count {
            let offset = if count == 1 {
                len.saturating_sub(BLOCK)
            } else {
                (len - BLOCK) / (count - 1) * i
            };
            file.seek(SeekFrom::Start(offset)).map_err(read_error)?;
            let n = file.read(&mut bytes).map_err(read_error)?;
            for line in bytes[..n]
                .split(|b| *b == b'\n')
                .skip(usize::from(offset != 0))
            {
                // JSON object fields can appear in any order.
                if !std::str::from_utf8(line).is_ok_and(|s| s.contains("\"token_count\"")) {
                    continue;
                }
                let Ok(row) = serde_json::from_slice::<Value>(line) else {
                    continue;
                };
                let Some(at) = timestamp(&row["timestamp"]) else {
                    continue;
                };
                let event = &row["payload"];
                let quota = &event["rate_limits"];
                if at < now - 29 * DAY
                    || at > now
                    || row["type"] != "event_msg"
                    || event["type"] != "token_count"
                    || quota["limit_id"] != "codex"
                {
                    continue;
                }
                for slot in ["primary", "secondary"] {
                    let w = &quota[slot];
                    if let (Some(minutes @ (300 | 10080)), Some(used), Some(end)) = (
                        w["window_minutes"].as_u64(),
                        w["used_percent"].as_f64(),
                        timestamp(&w["resets_at"]),
                    ) {
                        samples.add(at, end, minutes as u32, used, false);
                    }
                }
            }
        }
    }
    Ok(())
}

fn config(home: &Path, path: &Path) -> Result<Option<Value>, String> {
    let Some(file) = open(home, path)? else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    file.take(2 * 1024 * 1024)
        .read_to_end(&mut bytes)
        .map_err(read_error)?;
    // The CLI can be partway through writing a temporary snapshot.
    Ok(serde_json::from_slice(&bytes).ok())
}

fn claude(home: &Path, now: i64, samples: &mut Samples) -> Result<(), String> {
    let Some(current) = config(home, &home.join(".claude.json"))? else {
        return Ok(());
    };
    let Some(account) = current
        .pointer("/oauthAccount/accountUuid")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
    else {
        return Ok(());
    };
    let mut record = |json: &Value| {
        let cached = &json["cachedUsageUtilization"];
        let Some(at) = cached["fetchedAtMs"].as_i64() else {
            return;
        };
        if at < now - 29 * DAY || at > now || cached["accountUuid"] != account {
            return;
        }
        let Some(windows) = cached["utilization"]["limits"].as_array() else {
            return;
        };
        for w in windows {
            let model = w
                .pointer("/scope/model/display_name")
                .and_then(Value::as_str);
            let (minutes, fable) = match (w["kind"].as_str(), model) {
                (Some("weekly_all"), None) => (10080, false),
                (Some("weekly_scoped"), Some(m)) if m.eq_ignore_ascii_case("fable") => {
                    (10080, true)
                }
                (Some("session"), None) => (300, false),
                _ => continue,
            };
            if let (Some(used), Some(end)) = (
                w["percent_precise"]
                    .as_f64()
                    .or_else(|| w["percent"].as_f64()),
                timestamp(&w["resets_at"]),
            ) {
                samples.add(at, end, minutes, used, fable);
            }
        }
    };
    record(&current);
    for path in files(home, home, ".claude.json.tmp.", "", 32)?
        .into_iter()
        .chain(files(
            home,
            &home.join("backups"),
            ".claude.json.backup.",
            "",
            8,
        )?)
    {
        if let Some(json) = config(home, &path)? {
            record(&json)
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const NOW: i64 = 1_800_000_000_000;

    #[test]
    fn recovers_only_codex_quota_events_from_account_rollouts() {
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join("sessions/2027/01/15");
        std::fs::create_dir_all(&dir).unwrap();
        let event = json!({"timestamp":"2027-01-15T07:59:00Z","type":"event_msg","payload":{
            "type":"token_count","rate_limits":{"limit_id":"codex","primary":{
            "window_minutes":10080,"used_percent":29.0,"resets_at":1800010000},
            "secondary":{"window_minutes":300,"used_percent":12.0,"resets_at":1800001000}}}});
        let invalid = event.to_string().replace("\"codex\"", "\"other\"");
        let text = format!(
            "{}\n{event}\n{invalid}\n{event}\n{{\"incomplete\"",
            "x".repeat(90000)
        );
        std::fs::write(dir.join("rollout-example.jsonl"), text).unwrap();
        std::fs::write(
            dir.join("unrelated.jsonl"),
            event.to_string().replace("29.0", "89.0"),
        )
        .unwrap();
        let result = read_history(home.path(), "codex-acp", NOW).unwrap();
        assert_eq!(result.len(), 2);
        assert!(result.iter().any(|r| r.at == NOW - 60000
            && r.minutes == 10080
            && r.used == 29.
            && r.end == 1_800_010_000_000));
        assert!(result.iter().any(|r| r.minutes == 300 && r.used == 12.));
        assert!(read_history(home.path(), "codex-acp", NOW - 120000)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn claude_history_requires_matching_identity_and_preserves_model_scope() {
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join("backups");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            home.path().join(".claude.json"),
            r#"{"oauthAccount":{"accountUuid":"local"}}"#,
        )
        .unwrap();
        let data = json!({"cachedUsageUtilization":{"accountUuid":"local","fetchedAtMs": NOW-120000,"utilization":{"limits":[
            {"percent":87,"percent_precise":87.2,"kind":"weekly_all","resets_at":1800001500},
            {"percent":98,"percent_precise":97.6,"kind":"weekly_scoped","scope":{"model":{"display_name":"Fable"}},"resets_at":1800001500}
        ]}}});
        std::fs::write(dir.join(".claude.json.backup.1"), data.to_string()).unwrap();
        std::fs::write(
            home.path().join(".claude.json.tmp.2"),
            data.to_string()
                .replace("local", "other")
                .replace("87.2", "99.9"),
        )
        .unwrap();
        let rows = read_history(home.path(), "claude-acp", NOW).unwrap();
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().any(|r| r.used == 87.2 && !r.fable));
        assert!(rows.iter().any(|r| r.used == 97.6 && r.fable));
    }
}
