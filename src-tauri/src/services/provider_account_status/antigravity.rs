//! Personal subscription limits reported by the CLI's local /usage command.
use std::time::Duration;

use super::types::{AccountLimitWindow, AccountState, ProviderAccountStatus};
use super::windows::{
    limit_window, parse_reset_timestamp, SESSION_WINDOW_MINUTES, WEEKLY_WINDOW_MINUTES,
};
use crate::services::{
    agent_host::antigravity, credential_lease, flock_root, provider_accounts::ProviderAccount,
};
use serde_json::Value;
use tauri::AppHandle;

const LICENSES_URL: &str = "https://aicode.googleapis.com/v1alpha:fetchLicenses";
const MAX_LICENSE_BYTES: usize = 64 * 1024;

/// The usage window behind a bucket id. Google keeps one allowance for its own
/// models and one for its partners' ("Claude and GPT models", 12-23). Flock
/// offers none of the partners' models, so only a refused turn of an older
/// Claude chat still names theirs (see [`spent_window`]).
fn family_window(
    bucket: &str,
    used_percent: Option<f64>,
    resets_at: Option<i64>,
) -> Option<AccountLimitWindow> {
    let (label, minutes, family) = match bucket {
        "gemini-5h" => ("Session", SESSION_WINDOW_MINUTES, "Gemini"),
        "gemini-weekly" => ("Weekly", WEEKLY_WINDOW_MINUTES, "Gemini"),
        "3p-5h" => ("Session", SESSION_WINDOW_MINUTES, "Claude"),
        "3p-weekly" => ("Weekly", WEEKLY_WINDOW_MINUTES, "Claude"),
        _ => return None,
    };
    let mut window = limit_window(bucket, label, used_percent, minutes, resets_at)?;
    window.model_id = Some(family.into());
    Some(window)
}

/// "... Resets in 3h41m34s." as a time.
fn stated_reset(reason: &str, now: i64) -> Option<i64> {
    let (_, stated) = reason.split_once("resets in ")?;
    let mut seconds = 0i64;
    let mut number = String::new();
    for letter in stated.chars() {
        let unit = match letter {
            '0'..='9' => {
                number.push(letter);
                continue;
            }
            'd' => 86_400,
            'h' => 3_600,
            'm' => 60,
            's' => 1,
            _ => break,
        };
        let count: i64 = std::mem::take(&mut number).parse().ok()?;
        seconds = seconds.checked_add(count.checked_mul(unit)?)?;
    }
    (seconds > 0).then(|| now.saturating_add(seconds.saturating_mul(1000)))
}

/// The allowance a turn of `model_id` was refused for, from the words `agy`
/// ended it on (`agent_host::antigravity::turn_error`; a benchmark run passes
/// none on). The other family of the account goes on, so the account itself is
/// not spent. `None` when neither the words nor the model say which it was.
pub(super) fn spent_window(
    model_id: Option<&str>,
    error: &Value,
    now: i64,
) -> Option<AccountLimitWindow> {
    let reason = error
        .pointer("/data/antigravityTurnError")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    let model = model_id.unwrap_or_default().to_ascii_lowercase();
    let family = if reason.contains("third-party") || model.contains("claude") {
        "3p"
    } else if model.contains("gemini") {
        "gemini"
    } else {
        return None;
    };
    let resets_at = stated_reset(&reason, now);
    // A reset further off than a session lasts is the week's.
    let session_ends = now + i64::from(SESSION_WINDOW_MINUTES) * 60_000;
    let period = if reason.contains("weekly") || resets_at.is_some_and(|at| at > session_ends) {
        "weekly"
    } else {
        "5h"
    };
    family_window(&format!("{family}-{period}"), Some(100.0), resets_at)
}

/// The windows of Google's own models. The partners' are left out with the
/// models themselves (`harness::merge_inventory`).
fn reported_windows(groups: &[Value]) -> Vec<AccountLimitWindow> {
    let mut windows = Vec::new();
    for bucket in groups
        .iter()
        .flat_map(|group| group["buckets"].as_array().into_iter().flatten())
    {
        let Some(id) = bucket["id"].as_str().filter(|id| !id.starts_with("3p-")) else {
            continue;
        };
        if bucket["disabled"] == true || windows.iter().any(|w: &AccountLimitWindow| w.id == id) {
            continue;
        }
        let used = bucket["remaining_fraction"]
            .as_f64()
            .filter(|n| (0.0..=1.0).contains(n))
            .map(|n| (1.0 - n) * 100.0);
        windows.extend(family_window(
            id,
            used,
            parse_reset_timestamp(&bucket["reset_time"]),
        ));
    }
    windows
}

fn apply_usage(status: &mut ProviderAccountStatus, reply: &Value) -> Result<(), String> {
    if reply["num_turns"].as_u64() != Some(0) {
        return Err("Antigravity did not return a zero-turn usage report".into());
    }
    if reply["status"] == "ERROR" && reply["error"] == "authentication failed or timed out" {
        status.state = AccountState::NeedsAuth;
        return Ok(());
    }
    if reply["status"] != "SUCCESS"
        || reply.pointer("/command/name").and_then(Value::as_str) != Some("usage")
    {
        return Err("Antigravity could not report account usage".into());
    }
    let groups = reply
        .pointer("/command/data/groups")
        .and_then(Value::as_array)
        .ok_or("Invalid Antigravity usage report")?;
    status.limits = reported_windows(groups);
    // A spent window gates the model IDs of its family in the shared router;
    // the other family on the same personal account keeps its own allowance.
    status.state = AccountState::Ready;
    Ok(())
}

/// The Google AI plan name as the provider card displays it (`"Google AI Ultra"`
/// reads as `"Ultra"` beside the Google Antigravity header).
fn plan_label(body: &Value) -> Option<String> {
    for license in body["licenses"].as_array().into_iter().flatten() {
        if let Some(display) = license["tierDisplayName"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let short = display
                .strip_prefix("Google AI ")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(display);
            return Some(short.to_owned());
        }
        if let Some(tier) = license["userTier"].as_str().map(str::trim) {
            let mapped = match tier {
                "g1-ultra-tier" => Some("Ultra"),
                "g1-pro-tier" => Some("Pro"),
                "g1-plus-tier" => Some("Plus"),
                "consumer-free" | "free-tier" => Some("Free"),
                _ => None,
            };
            if let Some(label) = mapped {
                return Some(label.to_owned());
            }
        }
    }
    None
}

async fn fetch_plan(url: &str, access_token: &str) -> Option<String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .ok()?;
    let mut response = client
        .get(url)
        .bearer_auth(access_token)
        .header("Accept", "application/json")
        .send()
        .await
        .ok()?;
    if response.status().as_u16() != 200 {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len().saturating_add(chunk.len()) > MAX_LICENSE_BYTES {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    let body: Value = serde_json::from_slice(&bytes).ok()?;
    plan_label(&body)
}

pub(super) async fn fetch(
    app: &AppHandle,
    account: &ProviderAccount,
) -> Result<ProviderAccountStatus, String> {
    let mut status =
        ProviderAccountStatus::empty(&account.id, &account.provider_id, super::now_ms());
    let root = flock_root::app_root(app)?;
    if !antigravity::personal_grant(&root)? {
        status.state = AccountState::NeedsAuth;
        return Ok(status);
    }
    apply_usage(&mut status, &antigravity::usage(app).await?)?;
    // The native `/usage` pass refreshes the saved consumer grant when due;
    // read the fresh token afterward to query the subscription tier. A failed
    // license read leaves the plan unreported without discarding valid quota.
    if status.state == AccountState::Ready {
        if let Ok(Some(token)) = antigravity::personal_access_token(&root) {
            status.subscription = fetch_plan(LICENSES_URL, &token).await;
            let mut bytes = token.into_bytes();
            credential_lease::wipe(&mut bytes);
        }
    }
    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn antigravity_exhausted_gemini_window_leaves_other_models_available() {
        let mut status = ProviderAccountStatus::empty("test-account", antigravity::ID, 1);
        let response = json!({"status":"SUCCESS","num_turns":0,"command":{"name":"usage","data":{"groups":[{"buckets":[
            {"id":"other-5h","remaining_fraction":0},
            {"id":"gemini-5h","remaining_fraction":1.5},
            {"id":"gemini-5h","disabled":true,"remaining_fraction":0},
            {"id":"gemini-5h","remaining_fraction":0,"reset_time":"2026-12-01T00:00:00Z"},
            {"id":"gemini-weekly","remaining_fraction":0.25}
        ]}]}}});
        apply_usage(&mut status, &response).unwrap();
        assert_eq!(status.state, AccountState::Ready);
        assert_eq!(status.limits.len(), 2);
        assert_eq!(status.limits[0].model_id.as_deref(), Some("Gemini"));
        assert_eq!(status.limits[1].used_percent, Some(75.0));
        assert_eq!(
            super::super::blocked(&status, Some("gemini-example"), false, 1),
            (true, Some(1796083200000))
        );
        assert_eq!(
            super::super::blocked(&status, Some("different-family"), false, 1),
            (false, None)
        );
    }

    #[test]
    fn the_partner_models_allowance_is_not_reported() {
        // The report of 12-23, with the third-party session window spent.
        let mut status = ProviderAccountStatus::empty("test-account", antigravity::ID, 1);
        let response = json!({"status":"SUCCESS","num_turns":0,"command":{"name":"usage","data":{"groups":[
            {"name":"Gemini Models","buckets":[
                {"id":"gemini-weekly","window":"weekly","remaining_fraction":0.93},
                {"id":"gemini-5h","window":"5h","remaining_fraction":0.98}]},
            {"name":"Claude and GPT models","buckets":[
                {"id":"3p-weekly","window":"weekly","remaining_fraction":0.5},
                {"id":"3p-5h","window":"5h","remaining_fraction":0,"reset_time":"2026-12-01T00:00:00Z"}]}
        ]}}});
        apply_usage(&mut status, &response).unwrap();
        let reported: Vec<_> = status.limits.iter().map(|w| w.id.as_str()).collect();
        assert_eq!(reported, ["gemini-weekly", "gemini-5h"]);
        assert_eq!(
            super::super::blocked(&status, Some("gemini-4-neon"), false, 1),
            (false, None)
        );
    }

    #[test]
    fn a_refusal_names_the_allowance_it_was_refused_for() {
        const NOW: i64 = 1_000_000;
        let spent = |model: Option<&str>, reason: &str| {
            spent_window(model, &json!({"data":{"antigravityTurnError":reason}}), NOW)
                .map(|window| (window.id, window.used_percent, window.resets_at))
        };
        let third_party = "5-hour third-party usage limit reached. Switch to Gemini models or wait for your limit to reset. Resets in 3h41m34s.";
        let individual = "Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 4h20m34s.";
        assert_eq!(
            spent(Some("claude-opus-5-5"), third_party),
            Some(("3p-5h".into(), Some(100.0), Some(NOW + 13_294_000)))
        );
        assert_eq!(
            spent(Some("gemini-4-neon"), individual),
            Some(("gemini-5h".into(), Some(100.0), Some(NOW + 15_634_000)))
        );
        assert_eq!(
            spent(Some("gemini-4-neon"), "Quota reached. Resets in 2d3h."),
            Some(("gemini-weekly".into(), Some(100.0), Some(NOW + 183_600_000)))
        );
        assert_eq!(
            spent(Some("gemini-4-neon"), "Weekly usage limit reached."),
            Some(("gemini-weekly".into(), Some(100.0), None))
        );
        // Neither the words nor the model name an allowance: the account's.
        assert_eq!(spent(None, individual), None);
        // A benchmark run reports the kind alone; its model still says.
        assert_eq!(
            spent_window(Some("claude-opus-5-5"), &json!({"data":{}}), NOW).map(|w| w.id),
            Some("3p-5h".into())
        );
    }

    #[test]
    fn antigravity_signed_out_usage_and_unexpected_responses_stay_distinct() {
        let mut status = ProviderAccountStatus::empty("test-account", antigravity::ID, 1);
        apply_usage(
            &mut status,
            &json!({"status":"ERROR","num_turns":0,"error":"authentication failed or timed out"}),
        )
        .unwrap();
        assert_eq!(status.state, AccountState::NeedsAuth);
        for unexpected in [
            json!({"status":"ERROR","num_turns":0,"error":"fictional detail"}),
            json!({"status":"SUCCESS","num_turns":1,"command":{"name":"usage"}}),
            json!({"status":"SUCCESS","num_turns":0,"command":{"name":"other"}}),
            json!({"status":"SUCCESS","num_turns":0,"command":{"name":"usage","data":{}}}),
        ] {
            assert!(apply_usage(&mut status, &unexpected).is_err());
        }
    }

    #[test]
    fn antigravity_plan_label_strips_google_ai_prefix_and_falls_back_to_tier_ids() {
        assert_eq!(
            plan_label(
                &json!({"licenses":[{"userTier":"g1-ultra-tier","tierDisplayName":"Google AI Ultra"}]})
            ),
            Some("Ultra".into())
        );
        assert_eq!(
            plan_label(
                &json!({"licenses":[{"userTier":"g1-pro-tier","tierDisplayName":"Google AI Pro"}]})
            ),
            Some("Pro".into())
        );
        assert_eq!(
            plan_label(&json!({"licenses":[{"tierDisplayName":"Gemini Enterprise"}]})),
            Some("Gemini Enterprise".into())
        );
        assert_eq!(
            plan_label(&json!({"licenses":[{"userTier":"g1-ultra-tier"}]})),
            Some("Ultra".into())
        );
        assert_eq!(
            plan_label(&json!({"licenses":[{"userTier":"consumer-free"}]})),
            Some("Free".into())
        );
        assert_eq!(plan_label(&json!({"licenses":[]})), None);
        assert_eq!(plan_label(&json!({})), None);
    }

    #[tokio::test]
    async fn antigravity_fetch_plan_reads_license_endpoint_and_ignores_failures() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            for (status, body) in [
                (
                    "200 OK",
                    r#"{"licenses":[{"userTier":"g1-ultra-tier","tierDisplayName":"Google AI Ultra"}]}"#,
                ),
                ("503 Service Unavailable", ""),
            ] {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                let mut chunk = [0_u8; 1024];
                while !request.windows(4).any(|part| part == b"\r\n\r\n") {
                    let count = socket.read(&mut chunk).await.unwrap();
                    if count == 0 {
                        break;
                    }
                    request.extend_from_slice(&chunk[..count]);
                }
                let head = String::from_utf8_lossy(&request).to_ascii_lowercase();
                assert!(head.contains("authorization: bearer test-token"));
                let reply = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(reply.as_bytes()).await;
            }
        });
        let url = format!("http://{addr}/v1alpha:fetchLicenses");
        let plan = fetch_plan(&url, "test-token").await;
        let failed = fetch_plan(&url, "test-token").await;
        server.await.unwrap();
        assert_eq!(plan.as_deref(), Some("Ultra"));
        assert_eq!(failed, None);
    }
}
