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

fn reported_windows(groups: &[Value]) -> Vec<AccountLimitWindow> {
    let mut windows = Vec::new();
    for bucket in groups
        .iter()
        .flat_map(|group| group["buckets"].as_array().into_iter().flatten())
    {
        let (id, label, minutes) = match bucket["id"].as_str() {
            Some("gemini-5h") => ("gemini-5h", "Session", SESSION_WINDOW_MINUTES),
            Some("gemini-weekly") => ("gemini-weekly", "Weekly", WEEKLY_WINDOW_MINUTES),
            _ => continue,
        };
        if bucket["disabled"] == true || windows.iter().any(|w: &AccountLimitWindow| w.id == id) {
            continue;
        }
        let used = bucket["remaining_fraction"]
            .as_f64()
            .filter(|n| (0.0..=1.0).contains(n))
            .map(|n| (1.0 - n) * 100.0);
        if let Some(mut window) = limit_window(
            id,
            label,
            used,
            minutes,
            parse_reset_timestamp(&bucket["reset_time"]),
        ) {
            window.model_id = Some("Gemini".into());
            windows.push(window);
        }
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
    // A spent Gemini window gates matching model IDs in the shared router.
    // Other families on the same personal account have independent allowances.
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
