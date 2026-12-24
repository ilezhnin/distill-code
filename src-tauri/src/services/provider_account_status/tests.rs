use super::*;
use provider_accounts::AuthMethod;
use serde_json::json;
use std::time::Duration;

#[tokio::test]
async fn account_responses_are_bounded_before_a_newline_arrives() {
    let bytes = vec![b'x'; MAX_RESPONSE_BYTES * 2];
    let mut reader = &bytes[..];
    assert!(read_response_line(&mut reader).await.is_err());
    assert_eq!(reader.len(), bytes.len() - MAX_RESPONSE_BYTES - 1);
    let mut reader = &b"first\nsecond\n"[..];
    assert_eq!(
        read_response_line(&mut reader).await.unwrap().as_deref(),
        Some("first\n")
    );
    assert_eq!(
        read_response_line(&mut reader).await.unwrap().as_deref(),
        Some("second\n")
    );
    assert!(read_response_line(&mut reader).await.unwrap().is_none());
}

fn account(id: &str) -> ProviderAccount {
    ProviderAccount {
        id: id.into(),
        provider_id: "codex-acp".into(),
        label: id.into(),
        auth_method: AuthMethod::OAuth,
        enabled: true,
        auto_switch: true,
        created_at: 0,
        updated_at: 0,
    }
}

fn status(id: &str, used: f64, reset: i64) -> ProviderAccountStatus {
    let mut status = ProviderAccountStatus::empty(id, "codex-acp", 1000);
    status.state = if used >= 100.0 {
        AccountState::Limited
    } else {
        AccountState::Ready
    };
    status.limits.push(AccountLimitWindow {
        id: "session".into(),
        label: "Session".into(),
        used_percent: Some(used),
        remaining: Some(100.0 - used),
        resets_at: Some(reset),
        window_minutes: Some(300),
        model_id: None,
        covered_by_credits: false,
    });
    status
}

#[test]
fn a_fresh_current_account_is_admitted_without_polling_other_accounts() {
    let ready = status("a", 20.0, 5000);
    assert!(current_status_ready(&ready, None, 2000));
    let mut unknown = ready.clone();
    unknown.state = AccountState::Unknown;
    unknown.limits.clear();
    assert!(current_status_ready(&unknown, None, 2000));
    // An expired, invalidated, failed, or model-limited cache must still refresh.
    assert!(!current_status_ready(&ready, None, 1000 + CACHE_MS));
    let mut invalidated = ready.clone();
    invalidated.last_attempt_at = 0;
    assert!(!current_status_ready(&invalidated, None, 2000));
    let mut failed = ready.clone();
    failed.stale = true;
    assert!(!current_status_ready(&failed, None, 2000));
    let mut scoped = ready;
    scoped.limits[0].used_percent = Some(100.0);
    scoped.limits[0].model_id = Some("opus".into());
    assert!(!current_status_ready(&scoped, Some("claude-opus"), 2000));
    assert!(current_status_ready(&scoped, Some("claude-sonnet"), 2000));
}

#[test]
fn failed_refresh_preserves_runtime_reported_exhaustion_without_numeric_limits() {
    let mut limited = status("a", 20.0, 5000);
    limited.state = AccountState::Limited;
    limited.error = Some("The provider reported an exhausted usage allowance".into());
    let mut failed = ProviderAccountStatus::empty("a", "codex-acp", 2000);
    failed.state = AccountState::Error;
    failed.error = Some("Status service is unavailable".into());
    let merged = merge_refresh(Some(&limited), failed.clone());
    assert_eq!(merged.state, AccountState::Limited);
    assert!(merged.stale);
    assert_eq!(merged.error, failed.error);
    assert_eq!(merged.last_updated_at, limited.last_updated_at);
    assert_eq!(merged.last_attempt_at, 2000);
    assert_eq!(
        choose_account(
            &[account("a")],
            std::slice::from_ref(&merged),
            "a",
            true,
            None,
            2000
        )
        .unwrap(),
        AccountSelection::Wait {
            account_id: "a".into(),
            next_reset: None,
            reset_tokens_available: false
        }
    );
    failed.last_attempt_at = 3000;
    assert_eq!(
        merge_refresh(Some(&merged), failed).state,
        AccountState::Limited
    );
}

#[test]
fn a_successful_fresh_refresh_can_clear_the_reported_limit() {
    let mut limited = status("a", 20.0, 5000);
    limited.state = AccountState::Limited;
    let mut ready = status("a", 0.0, 5000);
    ready.last_attempt_at = 2000;
    ready.last_updated_at = 2500;
    let merged = merge_refresh(Some(&limited), ready);
    assert_eq!(merged.state, AccountState::Ready);
    assert!(!merged.stale);
    assert!(current_status_ready(&merged, None, 2600));
}

#[test]
fn an_inflight_refresh_cannot_erase_a_newer_quota_rejection() {
    let mut limited = status("a", 20.0, 5000);
    limited.state = AccountState::Limited;
    limited.last_updated_at = 2000;
    limited.last_attempt_at = 2000;
    let mut older_request = status("a", 10.0, 5000);
    older_request.last_attempt_at = 1000;
    older_request.last_updated_at = 3000;
    assert_eq!(merge_refresh(Some(&limited), older_request), limited);
}

fn fresh_status(id: &str) -> ProviderAccountStatus {
    let mut result = status(id, 20.0, now_ms() + 5000);
    result.last_attempt_at = now_ms();
    result.last_updated_at = now_ms();
    result
}

#[tokio::test]
async fn usage_cooldown_blocks_cli_refresh_until_the_deadline_even_when_forced() {
    let state = AccountStatusCache::default();
    let target = account("a");
    let mut paused = fresh_status("a");
    paused.state = AccountState::Error;
    paused.stale = true;
    paused.last_attempt_at = now_ms() - CACHE_MS * 2;
    paused.usage_retry_at = Some(now_ms() + 60_000);
    state.cache.lock().await.insert("a".into(), paused.clone());
    for force in [false, true] {
        let cached = state
            .refresh(&target, force, async {
                panic!("cooldown must prevent the entire probe, including CLI initialization")
            })
            .await;
        assert_eq!(cached, paused);
    }
    state
        .cache
        .lock()
        .await
        .get_mut("a")
        .unwrap()
        .usage_retry_at = Some(now_ms() - 1);
    let refreshed = state
        .refresh(&target, false, async { fresh_status("a") })
        .await;
    assert_eq!(refreshed.state, AccountState::Ready);
    assert_eq!(refreshed.usage_retry_at, None);
}

#[tokio::test]
async fn a_finished_claude_turn_asks_for_a_new_read_only_near_the_limit() {
    let state = AccountStatusCache::default();
    let target = account("a");
    let claude = || {
        let mut status = fresh_status("a");
        status.provider_id = "claude-acp".into();
        status
    };
    let scoped = |used: f64| {
        let mut status = claude();
        let mut window = status.limits[0].clone();
        window.id = "fable-weekly".into();
        window.model_id = Some("fable".into());
        window.used_percent = Some(used);
        status.limits.push(window);
        status
    };
    let mut paused = claude();
    paused.state = AccountState::Error;
    paused.stale = true;
    let mut limited = claude();
    limited.state = AccountState::Limited;
    let mut near = claude();
    near.limits[0].used_percent = Some(90.5);
    let mut unread = claude();
    unread.limits.clear();
    for (status, model, read_again) in [
        // Codex answers every read, and a spent plan there draws on credits.
        (fresh_status("a"), None, true),
        (claude(), None, false),
        // A failed read waits for the schedule too: asking again as soon as
        // each pause ends is what keeps the provider refusing.
        (paused, None, false),
        (scoped(95.0), Some("claude-opus"), false),
        (scoped(95.0), Some("claude-fable"), true),
        (near, None, true),
        (limited, None, true),
        (unread, None, true),
    ] {
        state.cache.lock().await.insert("a".into(), status.clone());
        state.turn_ended("a", model).await;
        let asked = AtomicU64::new(0);
        state
            .refresh(&target, false, async {
                asked.fetch_add(1, Ordering::SeqCst);
                fresh_status("a")
            })
            .await;
        assert_eq!(
            asked.load(Ordering::SeqCst) == 1,
            read_again,
            "{model:?} {status:?}"
        );
    }
}

#[tokio::test]
async fn expired_authorization_releases_the_usage_pause() {
    let state = AccountStatusCache::default();
    let target = account("a");
    let mut paused = fresh_status("a");
    paused.state = AccountState::Error;
    paused.stale = true;
    paused.usage_retry_at = Some(now_ms() + 60_000);
    state.cache.lock().await.insert("a".into(), paused.clone());
    state
        .release_cooldown_for_expired_authorization("a", false)
        .await;
    let cached = state
        .refresh(&target, true, async {
            panic!("a live authorization keeps the pause")
        })
        .await;
    assert_eq!(cached, paused);
    state
        .release_cooldown_for_expired_authorization("a", true)
        .await;
    let refreshed = state
        .refresh(&target, false, async { fresh_status("a") })
        .await;
    assert_eq!(refreshed.state, AccountState::Ready);
    assert_eq!(refreshed.usage_retry_at, None);
}

#[tokio::test]
async fn an_account_change_forgets_its_status_and_usage_pause() {
    let state = AccountStatusCache::default();
    let id = "account-change-forgets";
    let _ = claude_resets::record_usage_result(
        id,
        now_ms(),
        Err(claude_resets::RequestError::RateLimited(600)),
    );
    state.cache.lock().await.insert(id.into(), fresh_status(id));
    state.forget_account(id).await;
    assert!(!state.cache.lock().await.contains_key(id));
    assert_eq!(claude_resets::usage_backoff_remaining(id, now_ms()), None);
}

#[test]
fn failed_usage_keeps_the_new_identity_and_previous_quota() {
    let mut old = status("a", 59.0, 5000);
    old.subscription = Some("Pro".into());
    let mut failed = ProviderAccountStatus::empty("a", "codex-acp", 2000);
    failed.state = AccountState::Error;
    failed.subscription = Some("Max (5x)".into());
    failed.account_label = Some("Current account".into());
    failed.usage_retry_at = Some(60_000);
    let merged = merge_refresh(Some(&old), failed);
    assert_eq!(merged.subscription.as_deref(), Some("Max (5x)"));
    assert_eq!(merged.account_label.as_deref(), Some("Current account"));
    assert_eq!(merged.limits, old.limits);
    assert_eq!(merged.usage_retry_at, Some(60_000));
    assert!(merged.stale);
}

#[tokio::test]
async fn a_slow_account_does_not_block_another_accounts_refresh() {
    let state = Arc::new(AccountStatusCache::default());
    let (entered_tx, entered_rx) = tokio::sync::oneshot::channel();
    let (release_tx, release_rx) = tokio::sync::oneshot::channel();
    let slow_state = state.clone();
    let slow = tokio::spawn(async move {
        slow_state
            .refresh(&account("slow"), false, async {
                entered_tx.send(()).unwrap();
                release_rx.await.unwrap();
                fresh_status("slow")
            })
            .await
    });
    entered_rx.await.unwrap();
    let ready = tokio::time::timeout(
        Duration::from_secs(1),
        state.refresh(&account("current"), false, async {
            fresh_status("current")
        }),
    )
    .await
    .expect("another account's request must not wait for the slow account");
    assert_eq!(ready.account_id, "current");
    release_tx.send(()).unwrap();
    slow.await.unwrap();
}

#[tokio::test]
async fn concurrent_forced_refreshes_share_the_same_account_request() {
    let state = Arc::new(AccountStatusCache::default());
    let (entered_tx, entered_rx) = tokio::sync::oneshot::channel();
    let (release_tx, release_rx) = tokio::sync::oneshot::channel();
    let first_state = state.clone();
    let first = tokio::spawn(async move {
        first_state
            .refresh(&account("a"), true, async {
                entered_tx.send(()).unwrap();
                release_rx.await.unwrap();
                fresh_status("a")
            })
            .await
    });
    entered_rx.await.unwrap();
    let target = account("a");
    let duplicate = state.refresh(&target, true, async {
        panic!("a simultaneous forced request must reuse the completed sample")
    });
    tokio::pin!(duplicate);
    assert!(futures_util::poll!(&mut duplicate).is_pending());
    release_tx.send(()).unwrap();
    let expected = first.await.unwrap();
    assert_eq!(duplicate.await, expected);
}

#[tokio::test]
async fn a_quota_observation_wins_even_when_refresh_started_in_the_same_millisecond() {
    let state = AccountStatusCache::default();
    let target = account("a");
    let slot = state.refresh_slot(&target.id).await;
    let ready = fresh_status("a");
    let mut limited = ready.clone();
    limited.state = AccountState::Limited;
    let expected = limited.clone();
    let result = state
        .refresh(&target, false, async {
            let mut cache = state.cache.lock().await;
            cache.insert(target.id.clone(), limited);
            slot.observations.fetch_add(1, Ordering::SeqCst);
            ready
        })
        .await;
    assert_eq!(result, expected);
}

#[tokio::test]
async fn a_turn_finishing_during_refresh_requires_a_newer_sample() {
    let state = AccountStatusCache::default();
    let target = account("a");
    let slot = state.refresh_slot(&target.id).await;
    let result = state
        .refresh(&target, false, async {
            let mut old = fresh_status("a");
            old.last_attempt_at = 0;
            state.cache.lock().await.insert(target.id.clone(), old);
            slot.observations.fetch_add(1, Ordering::SeqCst);
            fresh_status("a")
        })
        .await;
    assert_eq!(result.last_attempt_at, 0);
    let result = state
        .refresh(&target, false, async {
            let mut newer = fresh_status("a");
            newer.limits[0].used_percent = Some(30.0);
            newer
        })
        .await;
    assert_eq!(result.limits[0].used_percent, Some(30.0));
    assert!(result.last_attempt_at > 0);
}

#[test]
fn routing_only_probes_enabled_eligible_accounts_of_the_same_provider() {
    let current = account("current");
    let mut candidate = account("spare");
    assert!(fallback_candidate(&candidate, &current, false));
    assert!(!fallback_candidate(&current, &current, false));
    candidate.provider_id = "claude-acp".into();
    assert!(!fallback_candidate(&candidate, &current, false));
    candidate.provider_id = current.provider_id.clone();
    candidate.auto_switch = false;
    assert!(!fallback_candidate(&candidate, &current, false));
    candidate.auto_switch = true;
    candidate.enabled = false;
    assert!(!fallback_candidate(&candidate, &current, false));
    candidate.enabled = true;
    candidate.auth_method = AuthMethod::ApiKey;
    assert!(!fallback_candidate(&candidate, &current, false));
    assert!(fallback_candidate(&candidate, &current, true));
    candidate.auth_method = AuthMethod::OAuth;
    assert!(fallback_candidate(&candidate, &current, false));
    assert!(!fallback_candidate(&candidate, &current, true));
}

#[test]
fn zai_keys_use_subscription_routing_and_keep_exhaustion_on_failed_refresh() {
    let mut current = account("current");
    current.provider_id = "zai-acp".into();
    current.auth_method = AuthMethod::ApiKey;
    let mut spare = current.clone();
    spare.id = "spare".into();
    assert!(!api_billed(&current, None));
    assert!(fallback_candidate(&spare, &current, false));
    assert!(!fallback_candidate(&spare, &current, true));
    let mut blocked = status("current", 100.0, 5000);
    blocked.provider_id = "zai-acp".into();
    let mut ready = status("spare", 20.0, 5000);
    ready.provider_id = "zai-acp".into();
    assert_eq!(
        choose_account(
            &[current.clone(), spare],
            &[blocked.clone(), ready],
            "current",
            true,
            None,
            2000
        )
        .unwrap(),
        AccountSelection::Ready {
            account_id: "spare".into()
        }
    );
    let mut failed = ProviderAccountStatus::empty("current", "zai-acp", 3000);
    failed.state = AccountState::Error;
    failed.error = Some("Z.ai usage unavailable".into());
    let merged = merge_refresh(Some(&blocked), failed);
    assert_eq!(merged.state, AccountState::Limited);
    assert_eq!(merged.limits, blocked.limits);
    assert!(merged.stale);
    assert!(matches!(
        choose_account(&[current], &[merged], "current", false, None, 3500).unwrap(),
        AccountSelection::Wait { .. }
    ));
}

#[test]
fn typed_quota_errors_are_distinct_from_temporary_rate_and_context_limits() {
    assert!(is_quota_error(
        &json!({"data":{"codexErrorInfo":"usageLimitExceeded"}})
    ));
    assert!(is_quota_error(
        &json!({"data":{"errorKind":"quota_exhausted"}})
    ));
    assert!(!is_quota_error(
        &json!({"code":429,"data":{"codexErrorInfo":"rateLimitExceeded"}})
    ));
    assert!(!is_quota_error(&json!({"data":{"errorKind":"rate_limit"}})));
    assert!(!is_quota_error(
        &json!({"data":{"codexErrorInfo":"contextWindowExceeded"}})
    ));
}

#[test]
fn a_refusal_of_too_many_requests_is_a_rate_limit_not_a_spent_quota() {
    // Codex after it gave up retrying (2026-11-05, a burst of agents).
    assert!(is_rate_limit_error(&json!({
        "code":-32603,"message":"exceeded retry limit, last status: 429 Too Many Requests"
    })));
    // Typed: Codex's error info, either shape, and a kind or an HTTP status.
    assert!(is_rate_limit_error(&json!({"data":{"codexErrorInfo":{
        "responseTooManyFailedAttempts":{"httpStatusCode":429}}}})));
    assert!(is_rate_limit_error(&json!({"data":{"codexErrorInfo":{
        "response_too_many_failed_attempts":{"http_status_code":429}}}})));
    assert!(is_rate_limit_error(
        &json!({"code":429,"data":{"codexErrorInfo":"rateLimitExceeded"}})
    ));
    assert!(is_rate_limit_error(
        &json!({"data":{"errorKind":"rate_limit"}})
    ));
    assert!(is_rate_limit_error(&json!({"data":{"http_status":429}})));
    assert!(is_rate_limit_error(&json!({
        "message":"Internal error: Rate limit reached for requests"
    })));
    // A spent quota is not one, whatever else it says.
    assert!(!is_rate_limit_error(&json!({
        "message":"Internal error: You've hit your usage limit (429)"
    })));
    assert!(!is_rate_limit_error(
        &json!({"data":{"codexErrorInfo":"usageLimitExceeded","http_status":429}})
    ));
    // Nor is another failure that happens to carry the digits.
    assert!(!is_rate_limit_error(
        &json!({"message":"Internal error: overloaded"})
    ));
    assert!(!is_rate_limit_error(
        &json!({"message":"request 14290 failed"})
    ));
    assert!(!is_rate_limit_error(&json!({"data":{"codexErrorInfo":{
        "responseTooManyFailedAttempts":{"httpStatusCode":503}}}})));
}

#[test]
fn a_failure_of_the_providers_own_service_is_an_outage() {
    for outage in [
        // Claude Code names the kind, Codex its error info in either shape.
        json!({"message":"Internal error: Overloaded","data":{"errorKind":"overloaded"}}),
        json!({"data":{"errorKind":"server_error"}}),
        json!({"data":{"codexErrorInfo":"serverOverloaded"}}),
        json!({"data":{"codexErrorInfo":{"responseTooManyFailedAttempts":{"httpStatusCode":503}}}}),
        json!({"data":{"kimiTurnError":{"statusCode":502}}}),
        json!({"data":{"error":{"type":"overloaded_error"}}}),
        // Only words, or a kind that says no more than "failed".
        json!({"message":"exceeded retry limit, last status: 503 Service Unavailable"}),
        json!({"message":"API Error: 529","data":{"errorKind":"unknown"}}),
        json!({"message":"Google Antigravity: UNAVAILABLE (code 503)","data":{"errorKind":"provider_failure"}}),
        json!({"data":{"modelsUnavailable":true}}),
        // What Codex says when its model is overloaded, and `agy` on a 500.
        json!({"message":"Selected model is at capacity. Please try a different model."}),
        json!({"message":"We're currently experiencing high demand, which may cause temporary errors."}),
        json!({"message":"Google Antigravity: INTERNAL (code 500): Internal error encountered."}),
    ] {
        assert!(is_outage_error(&outage), "{outage}");
        assert!(!is_rate_limit_error(&outage), "{outage}");
    }
    for other in [
        // Waits of their own.
        json!({"message":"exceeded retry limit, last status: 429 Too Many Requests"}),
        json!({"data":{"errorKind":"quota_exhausted","http_status":503}}),
        // The bridges' wrapper is no HTTP 500, nor are digits in a longer number.
        json!({"message":"Internal error: prompt is too long"}),
        json!({"message":"request 15030 failed"}),
        json!({"message":"the prompt has 500 lines"}),
        json!({"data":{"http_status":400}}),
        // A 5xx that answers the same request the same way every time.
        json!({"data":{"http_status":501}}),
        json!({"data":{"codexErrorInfo":{"other":{"httpStatusCode":505}}}}),
        // The kind is the bridge's own finding, the words are only words.
        json!({"message":"overloaded operator at line 503","data":{"errorKind":"invalid_request"}}),
        json!({"data":{"transcript":"503 Service Unavailable"}}),
    ] {
        assert!(!is_outage_error(&other), "{other}");
    }
}

#[test]
fn a_refusal_the_bridge_states_as_one_is_no_outage_whatever_numbers_its_words_hold() {
    let failed = |category: &str, title: &str| {
        json!({"code":-32603,"message":title,"data":{"errorKind":"provider_failure",
            "sessionFailure":{"category":category,"severity":"error","title":title,
                "actions":["retry"]}}})
    };
    // Claude and Codex name the message of a long history a request is refused
    // over by its place, and the bridges' only typed finding is the category.
    for refused in [
        failed(
            "request",
            "API Error: 400 messages.503.content.0: unexpected `tool_use_id`",
        ),
        failed("request", "Invalid 'input[502].id': string too long."),
        failed("access", "Sign in again (request 504)."),
        // An HTTP status in a field of its own, from Kimi and from Grok.
        json!({"message":"Kimi Code: messages[503] must not be empty",
            "data":{"errorKind":"provider_failure","kimiTurnError":{"statusCode":400}}}),
        json!({"message":"Internal error","data":{"http_status":400,
            "message":"messages[529]: invalid role"}}),
    ] {
        assert!(!is_outage_error(&refused), "{refused}");
    }
    // The same bridges put an outage under these categories.
    for outage in [
        failed("service", "Claude is temporarily overloaded."),
        failed(
            "connection",
            "exceeded retry limit, last status: 503 Service Unavailable",
        ),
    ] {
        assert!(is_outage_error(&outage), "{outage}");
    }
}

#[test]
fn a_proxy_status_named_only_in_words_is_an_outage() {
    // Codex's own words: its bridge passes on neither the status nor a kind,
    // and these numbers have no standard name.
    for status in [520, 522, 524, 530] {
        for said in [
            format!("exceeded retry limit, last status: {status} <unknown status code>"),
            format!(
                "unexpected status {status} <unknown status code>: error, url: https://example.com"
            ),
        ] {
            let error = json!({"message":said,"data":{"errorKind":"provider_failure"}});
            assert!(is_outage_error(&error), "{error}");
        }
    }
    let other = json!({"message":"unexpected status 531 <unknown status code>"});
    assert!(!is_outage_error(&other));
}

#[test]
fn zai_exhausted_subscription_window_is_quota_not_a_temporary_rate_limit() {
    let mut error = json!({"code":-32603,"data":{
        "errorName":"APIError","dispatchStarted":true,"promptNotAccepted":false
    },"message":"Internal error: Weekly/Monthly Limit Exhausted. Your limit will reset at 2030-01-02 12:00:00"});
    assert!(is_quota_error(&error));
    error["data"]["errorKind"] = json!("rate_limit");
    assert!(!is_quota_error(&error));
    assert!(!is_quota_error(&json!({
        "message":"Internal error: Rate limit reached for requests"
    })));
    assert!(!is_quota_error(&json!({
        "data":{"transcript":"Weekly/Monthly Limit Exhausted"}
    })));
}

/// Z.ai's refusal of a key with nothing to spend (a Standard key on an empty
/// balance, or a Coding Plan key without a plan), as OpenCode's ACP agent
/// reports it (the provider's HTTP 429 body is code 1113).
fn zai_refusal() -> Value {
    json!({"code":-32603,"data":{
        "service":"session","errorName":"APIError","dispatchStarted":true,"promptNotAccepted":false
    },"message":"Internal error: Insufficient balance or no resource package. Please recharge."})
}

#[test]
fn zai_insufficient_balance_is_a_quota_refusal_no_reset_lifts() {
    let error = zai_refusal();
    assert!(is_quota_error(&error));
    assert!(is_lasting_quota_error(&error));
    assert_eq!(
        refusal_words(&error),
        "Insufficient balance or no resource package. Please recharge."
    );
    assert!(is_lasting_quota_error(
        &json!({"data":{"errorKind":"billing_error"}})
    ));
    assert!(is_lasting_quota_error(
        &json!({"message":"no resource package"})
    ));
    // A spent window that resets is quota, but not a lasting one.
    let weekly = json!({"message":"Internal error: Weekly/Monthly Limit Exhausted. Your limit will reset at 2030-01-02 12:00:00"});
    assert!(is_quota_error(&weekly));
    assert!(!is_lasting_quota_error(&weekly));
    // A typed non-quota kind still wins over the words.
    let mut typed = error.clone();
    typed["data"]["errorKind"] = json!("rate_limit");
    assert!(!is_quota_error(&typed));
    // The host's notice keeps the provider's words apart.
    let mut explained = error;
    explained["data"]["message"] = json!(refusal_notice("zai-acp", "Insufficient balance."));
    explained["data"]["refused"] = json!("Insufficient balance.");
    assert_eq!(refusal_words(&explained), "Insufficient balance.");
}

fn zai_ready(id: &str) -> ProviderAccountStatus {
    let mut ready = fresh_status(id);
    ready.provider_id = "zai-acp".into();
    ready.subscription = Some("Lite".into());
    ready.limits[0].used_percent = Some(0.0);
    ready
}

#[tokio::test]
async fn a_refusal_outlasts_usage_reads_that_show_room_until_a_turn_is_served() {
    let state = AccountStatusCache::default();
    let mut target = account("zai");
    target.provider_id = "zai-acp".into();
    target.auth_method = AuthMethod::ApiKey;
    state
        .refresh(&target, false, async { zai_ready("zai") })
        .await;
    state
        .record_refused(&target, refusal_words(&zai_refusal()))
        .await;
    // Z.ai's usage read still reports the plan with its allowance untouched.
    state.invalidate(&target.id).await;
    let read = state
        .refresh(&target, true, async { zai_ready("zai") })
        .await;
    assert_eq!(read.state, AccountState::Error);
    assert_eq!(
        read.refused.as_deref(),
        Some("Insufficient balance or no resource package. Please recharge.")
    );
    assert!(read
        .error
        .as_deref()
        .is_some_and(|error| error.contains("Insufficient balance")
            && error.contains("Top up the balance or use a Coding Plan key")));
    assert_eq!(read.subscription.as_deref(), Some("Lite"));
    assert_eq!(read.limits[0].used_percent, Some(0.0));
    // A failed read keeps it too, with the last windows.
    let mut failed = ProviderAccountStatus::empty("zai", "zai-acp", now_ms());
    failed.state = AccountState::Error;
    failed.error = Some("Z.ai could not return usage".into());
    let merged = merge_refresh(Some(&read), failed);
    assert!(merged.refused.is_some());
    assert_eq!(merged.limits, read.limits);
    // A sign-in that ended outranks it.
    let mut signed_out = ProviderAccountStatus::empty("zai", "zai-acp", now_ms());
    signed_out.state = AccountState::NeedsAuth;
    assert!(merge_refresh(Some(&read), signed_out).refused.is_none());
    // A served turn ends it.
    assert!(state.record_served(&target.id).await);
    assert!(!state.record_served(&target.id).await);
    let served = state.cache.lock().await.get("zai").cloned().unwrap();
    assert_eq!(served.state, AccountState::Ready);
    assert!(served.refused.is_none() && served.error.is_none());
    assert_eq!(served.last_attempt_at, 0);
}

#[test]
fn a_refused_account_gives_way_to_a_spare_and_is_never_waited_for() {
    let mut current = account("current");
    current.provider_id = "zai-acp".into();
    current.auth_method = AuthMethod::ApiKey;
    let mut spare = current.clone();
    spare.id = "spare".into();
    let mut refused = zai_ready("current");
    refuse(&mut refused, "Insufficient balance".into());
    let ready = zai_ready("spare");
    let now = now_ms();
    assert_eq!(
        choose_account(
            &[current.clone(), spare.clone()],
            &[refused.clone(), ready],
            "current",
            true,
            None,
            now
        )
        .unwrap(),
        AccountSelection::Ready {
            account_id: "spare".into()
        }
    );
    // A refused spare is no spare.
    let mut refused_spare = zai_ready("spare");
    refuse(&mut refused_spare, "Insufficient balance".into());
    for (auto_switch, statuses) in [
        (false, vec![refused.clone()]),
        (true, vec![refused.clone(), refused_spare]),
    ] {
        assert_eq!(
            choose_account(
                &[current.clone(), spare.clone()],
                &statuses,
                "current",
                auto_switch,
                None,
                now
            )
            .unwrap(),
            AccountSelection::Ready {
                account_id: "current".into()
            }
        );
    }
    // A spare that waits for a reset is still worth waiting for.
    let spent = {
        let mut spent = zai_ready("spare");
        spent.state = AccountState::Limited;
        spent.limits[0].used_percent = Some(100.0);
        spent
    };
    assert!(matches!(
        choose_account(&[current, spare], &[refused, spent], "current", true, None, now)
            .unwrap(),
        AccountSelection::Wait { ref account_id, .. } if account_id == "spare"
    ));
}

#[test]
fn exhausted_usage_balance_is_quota_but_payment_status_alone_is_not() {
    let mut error = json!({"code":-32603,"message":"Internal error","data":{
        "http_status":402,"message":"API error (status 402 Payment Required): Grok Build usage balance exhausted"
    }});
    assert!(is_quota_error(&error));
    error["data"]["errorKind"] = json!("authentication_failed");
    assert!(!is_quota_error(&error));
    for other in [
        json!({"data":{"http_status":402,"message":"Payment Required"}}),
        json!({"data":{"http_status":500,"message":"usage balance exhausted"}}),
        json!({"data":{"http_status":402},"transcript":"usage balance exhausted"}),
    ] {
        assert!(!is_quota_error(&other));
    }
}

#[test]
fn typed_nonquota_failures_override_conflicting_usage_limit_prose() {
    for kind in [
        "provider_failure",
        "rate_limit",
        "authentication_failed",
        "budget_exhausted",
        "context_exhausted",
    ] {
        assert!(
            !is_quota_error(
                &json!({"message":"usage limit reached; quota_exhausted", "data":{"errorKind":kind}})
            ),
            "{kind}"
        );
    }
    for kind in [
        "rateLimitExceeded",
        "contextWindowExceeded",
        "sessionBudgetExceeded",
        "unauthorized",
    ] {
        assert!(
            !is_quota_error(
                &json!({"data":{"message":"usage limit reached", "codexErrorInfo":kind}})
            ),
            "{kind}"
        );
    }
    for actions in [json!(["retry"]), json!(["new_session"])] {
        assert!(!is_quota_error(&json!({"message":"usage limit", "data":{
            "sessionFailure":{"severity":"error","category":"limit","actions":actions,"title":"usage limit"}
        }})));
    }
    // Contradictory typed fields also fail closed; no prose or other quota
    // marker may override a definite temporary-rate-limit policy.
    assert!(!is_quota_error(
        &json!({"data":{"errorKind":"quota_exhausted",
            "sessionFailure":{"severity":"error","category":"limit","actions":["retry"]}
        }})
    ));
    assert!(is_quota_error(&json!({"message":"usage limit reached"})));
    assert!(!is_quota_error(
        &json!({"data":{"transcript":"usage limit reached"}})
    ));
    assert!(is_quota_error(
        &json!({"data":{"errorKind":"quota_exhausted",
            "sessionFailure":{"severity":"error","category":"limit","actions":[]}
        }})
    ));
}

#[test]
fn automatic_routing_keeps_usable_account_then_falls_back_when_exhausted() {
    let accounts = [account("a"), account("b")];
    let mut statuses = [status("a", 20.0, 3000), status("b", 0.0, 2000)];
    assert_eq!(
        choose_account(&accounts, &statuses, "a", true, None, 1000).unwrap(),
        AccountSelection::Ready {
            account_id: "a".into()
        }
    );
    statuses[0] = status("a", 100.0, 3000);
    assert_eq!(
        choose_account(&accounts, &statuses, "a", true, None, 1000).unwrap(),
        AccountSelection::Ready {
            account_id: "b".into()
        }
    );
    assert_eq!(
        choose_account(&accounts, &statuses, "a", false, None, 1000).unwrap(),
        AccountSelection::Wait {
            account_id: "a".into(),
            next_reset: Some(3000),
            reset_tokens_available: false
        }
    );
}

#[test]
fn wait_uses_latest_blocking_window_per_account_then_earliest_account() {
    let accounts = [account("a"), account("b")];
    let mut a = status("a", 100.0, 2000);
    let mut weekly = a.limits[0].clone();
    weekly.id = "weekly".into();
    weekly.resets_at = Some(9000);
    a.limits.push(weekly);
    let b = status("b", 100.0, 5000);
    assert_eq!(
        choose_account(&accounts, &[a, b], "a", true, None, 1000).unwrap(),
        AccountSelection::Wait {
            account_id: "b".into(),
            next_reset: Some(5000),
            reset_tokens_available: false
        }
    );
}

#[test]
fn earned_resets_never_make_an_exhausted_account_automatically_ready() {
    let accounts = [account("a"), account("b")];
    let a = status("a", 100.0, 5000);
    let mut b = status("b", 100.0, 9000);
    b.reset_tokens = Some(ResetTokens {
        available: 2,
        expires_at: None,
        supported: true,
        credits: None,
    });
    assert_eq!(
        choose_account(&accounts, &[a, b], "a", true, None, 1000).unwrap(),
        AccountSelection::Wait {
            account_id: "a".into(),
            next_reset: Some(5000),
            reset_tokens_available: true
        }
    );
}

#[test]
fn unavailable_stale_disabled_and_excluded_accounts_do_not_receive_fallback() {
    let mut accounts = [account("a"), account("b"), account("c"), account("d")];
    accounts[2].enabled = false;
    accounts[3].auto_switch = false;
    let mut statuses = [
        status("a", 100.0, 5000),
        status("b", 0.0, 9000),
        status("c", 0.0, 9000),
        status("d", 0.0, 9000),
    ];
    statuses[1].stale = true;
    assert!(
        matches!(choose_account(&accounts,&statuses,"a",true,None,1000).unwrap(),AccountSelection::Wait {account_id,..} if account_id == "a")
    );
}

#[test]
fn oauth_fallback_never_enables_api_billing_or_another_provider() {
    let mut accounts = [account("a"), account("api"), account("claude")];
    accounts[1].auth_method = AuthMethod::ApiKey;
    accounts[2].provider_id = "claude-acp".into();
    let statuses = [
        status("a", 100.0, 5000),
        status("api", 0.0, 9000),
        status("claude", 0.0, 9000),
    ];
    assert!(matches!(
        choose_account(&accounts, &statuses, "a", true, None, 1000).unwrap(),
        AccountSelection::Wait { .. }
    ));
}

#[test]
fn api_fallback_stays_in_the_same_provider_and_billing_mode() {
    let mut accounts = [
        account("api"),
        account("other-provider"),
        account("oauth"),
        account("backup"),
    ];
    accounts[0].auth_method = AuthMethod::ApiKey;
    accounts[1].auth_method = AuthMethod::ApiKey;
    accounts[1].provider_id = "claude-acp".into();
    accounts[3].auth_method = AuthMethod::ApiKey;
    let statuses = [
        status("api", 100.0, 5000),
        status("other-provider", 0.0, 9000),
        status("oauth", 0.0, 9000),
        status("backup", 0.0, 9000),
    ];
    assert_eq!(
        choose_account(&accounts, &statuses, "api", true, None, 1000).unwrap(),
        AccountSelection::Ready {
            account_id: "backup".into()
        }
    );
    assert!(matches!(
        choose_account(&accounts[..3], &statuses[..3], "api", true, None, 1000).unwrap(),
        AccountSelection::Wait { .. }
    ));
}

#[test]
fn scoped_model_limit_does_not_block_other_models() {
    let accounts = [account("a")];
    let mut a = status("a", 100.0, 5000);
    a.state = AccountState::Ready;
    a.limits[0].model_id = Some("opus".into());
    assert!(matches!(
        choose_account(
            &accounts,
            &[a.clone()],
            "a",
            false,
            Some("claude-sonnet"),
            1000
        )
        .unwrap(),
        AccountSelection::Ready { .. }
    ));
    assert!(matches!(
        choose_account(&accounts, &[a], "a", false, Some("claude-opus"), 1000).unwrap(),
        AccountSelection::Wait { .. }
    ));
}

#[test]
fn the_last_good_usage_read_is_kept_through_failed_reads_until_the_account_changes() {
    let native = AccountStatusCache::default();
    let good = status("invented-good-read", 40.0, 5000);
    native.remember_good_read(&good);
    let read = || native.good_read("invented-good-read");
    let (limits, at) = read().unwrap();
    assert_eq!(windows_headroom(&limits, None), Some(60.0));
    assert_eq!(at, good.last_updated_at);
    // A failed, stale or windowless read replaces nothing.
    let mut failed = status("invented-good-read", 90.0, 5000);
    failed.state = AccountState::Error;
    native.remember_good_read(&failed);
    let mut stale = status("invented-good-read", 95.0, 5000);
    stale.stale = true;
    native.remember_good_read(&stale);
    let mut empty = status("invented-good-read", 0.0, 5000);
    empty.limits.clear();
    native.remember_good_read(&empty);
    assert_eq!(windows_headroom(&read().unwrap().0, None), Some(60.0));
    native.forget_good_read("invented-good-read");
    assert!(read().is_none());
}

#[test]
fn headroom_is_the_least_share_left_in_the_windows_a_model_draws_on() {
    let mut a = status("a", 30.0, 5000);
    let mut weekly = a.limits[0].clone();
    weekly.id = "weekly-opus".into();
    weekly.used_percent = Some(85.0);
    weekly.model_id = Some("opus".into());
    a.limits.push(weekly);
    assert_eq!(headroom(&a, Some("opus[1m]")), Some(15.0));
    assert_eq!(headroom(&a, Some("sonnet")), Some(70.0));
    assert_eq!(headroom(&a, None), Some(70.0));
    // Overspent windows leave none; unknown usage gives no headroom at all.
    a.limits[1].used_percent = Some(120.0);
    assert_eq!(headroom(&a, Some("opus[1m]")), Some(0.0));
    a.limits
        .iter_mut()
        .for_each(|window| window.used_percent = None);
    assert_eq!(headroom(&a, Some("opus[1m]")), None);
}

#[test]
fn elapsed_cached_reset_needs_fresh_evidence() {
    assert_eq!(
        choose_account(
            &[account("a")],
            &[status("a", 100.0, 900)],
            "a",
            true,
            None,
            1000
        )
        .unwrap(),
        AccountSelection::Wait {
            account_id: "a".into(),
            next_reset: None,
            reset_tokens_available: false
        }
    );
}

#[test]
fn codex_preserves_all_buckets_and_authoritative_reset_count() {
    let identity = json!({"account":{"type":"chatgpt","email":"a@example.test","planType":"pro"}});
    let usage = json!({"rateLimitsByLimitId":{
        "codex":{"primary":{"usedPercent":100,"resetsAt":1800000000,"windowDurationMins":300},"secondary":{"usedPercent":10,"resetsAt":1800100000,"windowDurationMins":10080}},
        "codex_other":{"limitName":"Other","primary":{"usedPercent":50,"resetsAt":1800000500,"windowDurationMins":60}}
    },"rateLimitResetCredits":{"availableCount":3,"credits":[{"id":"credit-1","resetType":"codexRateLimits","status":"available","grantedAt":1790000000,"expiresAt":1810000000}]}});
    let result = codex::map_usage("a", &identity, &usage, 1000);
    assert_eq!(result.state, AccountState::Limited);
    assert_eq!(result.limits.len(), 3);
    assert_eq!(result.limits[0].resets_at, Some(1_800_000_000_000));
    assert_eq!(result.subscription.as_deref(), Some("Pro 200"));
    let tokens = result.reset_tokens.unwrap();
    assert_eq!(tokens.available, 3);
    let credits = tokens.credits.unwrap();
    assert_eq!(credits.len(), 1);
    // Codex's own type and state names never reach the renderer.
    assert_eq!(credits[0].reset_type, ResetKind::Usage);
    assert_eq!(credits[0].status, ResetCreditStatus::Available);
    assert_eq!(credits[0].uses_left, 1);
}

#[test]
fn codex_reset_credits_use_the_shared_states_and_offer_the_first_to_expire() {
    let identity = json!({"account":{"type":"chatgpt"}});
    let credit = |id: &str, status: &str, expires_at: Value| {
        json!({"id":id,"resetType":"codexRateLimits","status":status,
            "grantedAt":1790000000,"expiresAt":expires_at,"title":"Usage limit reset"})
    };
    let credits = json!([
        credit("later", "available", json!(1830000000)),
        credit("spent", "redeemed", json!(1820000000)),
        credit("lapsed", "available", json!(1700000000)),
        credit("sooner", "available", json!(1810000000)),
        credit("in-flight", "redeeming", json!(1840000000)),
        credit("later-state", "held", Value::Null),
    ]);
    let usage = json!({"rateLimits":{"primary":{"usedPercent":10}},
        "rateLimitResetCredits":{"availableCount":2,"credits":credits}});
    let result = codex::map_usage("a", &identity, &usage, 1_800_000_000_000);
    let tokens = result.reset_tokens.unwrap();
    let shown: Vec<_> = tokens
        .credits
        .unwrap()
        .into_iter()
        .map(|credit| (credit.id, credit.status, credit.uses_left))
        .collect();
    assert_eq!(
        shown,
        [
            ("lapsed".to_string(), ResetCreditStatus::Expired, 1),
            ("sooner".to_string(), ResetCreditStatus::Available, 1),
            ("spent".to_string(), ResetCreditStatus::Used, 0),
            ("later".to_string(), ResetCreditStatus::Available, 1),
            ("in-flight".to_string(), ResetCreditStatus::Redeeming, 1),
            ("later-state".to_string(), ResetCreditStatus::Unavailable, 1),
        ]
    );
    assert_eq!(tokens.expires_at, Some(1_810_000_000_000));
}

#[test]
fn missing_quota_or_reset_inventory_is_not_zero_or_unlimited() {
    let result = codex::map_usage(
        "a",
        &json!({"account":{"type":"chatgpt"}}),
        &json!({}),
        1000,
    );
    assert_eq!(result.state, AccountState::Unknown);
    assert!(result.limits.is_empty());
    assert!(result.reset_tokens.is_none());
    assert!(result.credits.is_none());
}

#[test]
fn claude_model_windows_and_unknown_reset_tokens_stay_distinct() {
    let mut result = ProviderAccountStatus::empty("a", "claude-acp", 1000);
    claude::map_usage(
        &mut result,
        &json!({"five_hour":{"utilization":50,"resets_at":"2026-09-28T18:00:00Z"},"seven_day_sonnet":{"utilization":100,"resets_at":"2026-10-01T18:00:00Z"},"extra_usage":{"utilization":100}}),
    );
    assert_eq!(result.state, AccountState::Ready);
    assert_eq!(result.limits.len(), 2);
    assert!(result.reset_tokens.is_none());
    assert!(!exhausted(&result, Some("claude-opus"), 1000).0);
    assert!(exhausted(&result, Some("claude-sonnet"), 1000).0);
}

#[test]
fn reset_outcomes_keep_idempotent_success_distinct() {
    let result: ResetResult = serde_json::from_value(json!({"outcome":"alreadyRedeemed"})).unwrap();
    assert_eq!(result.outcome, ResetOutcome::AlreadyRedeemed);
    assert!(serde_json::from_value::<ResetResult>(json!({"outcome":"unknown"})).is_err());
}

#[tokio::test]
async fn a_sandbox_quota_rejection_blocks_the_accounts_one_status() {
    // A sandbox session runs on a lease of the app's own sign-in and spends
    // the same allowance: its rejection lands in the status dispatch reads.
    let state = ProviderAccountStatusState::default();
    let target = account("same-account");
    let ready = state
        .native
        .refresh(&target, false, async { fresh_status(&target.id) })
        .await;
    assert!(matches!(
        choose_account(
            std::slice::from_ref(&target),
            &[ready],
            &target.id,
            false,
            None,
            now_ms()
        ),
        Ok(AccountSelection::Ready { .. })
    ));
    state.native.record_limited(&target).await;
    let limited = state
        .native
        .refresh(&target, false, async {
            panic!("fresh rejection must block dispatch without polling")
        })
        .await;
    assert!(matches!(
        choose_account(
            std::slice::from_ref(&target),
            &[limited],
            &target.id,
            false,
            None,
            now_ms()
        ),
        Ok(AccountSelection::Wait { .. })
    ));
    // Failed telemetry cannot undo a known quota rejection.
    state.native.invalidate(&target.id).await;
    let failed = state
        .native
        .refresh(&target, false, async {
            let mut status = fresh_status(&target.id);
            status.state = AccountState::Error;
            status
        })
        .await;
    assert!(matches!(
        choose_account(
            std::slice::from_ref(&target),
            &[failed],
            &target.id,
            false,
            None,
            now_ms()
        ),
        Ok(AccountSelection::Wait { .. })
    ));
}

fn on_credits(id: &str, reset: i64) -> ProviderAccountStatus {
    let mut status = status(id, 100.0, reset);
    status.state = AccountState::Ready;
    status.on_credits = true;
    status.limits[0].covered_by_credits = true;
    status
}

fn ready(id: &str, credits: bool) -> (AccountSelection, bool) {
    (
        AccountSelection::Ready {
            account_id: id.into(),
        },
        credits,
    )
}

#[test]
fn plan_usage_on_a_spare_goes_before_credits_on_the_current_account() {
    let accounts = [account("a"), account("b")];
    let statuses = [on_credits("a", 5000), status("b", 20.0, 5000)];
    assert_eq!(
        choose(&accounts, &statuses, "a", true, None, true, 1000).unwrap(),
        ready("b", false)
    );
    // With every spare spent too, the current account goes on on credits.
    let statuses = [on_credits("a", 5000), status("b", 100.0, 6000)];
    assert_eq!(
        choose(&accounts, &statuses, "a", true, None, true, 1000).unwrap(),
        ready("a", true)
    );
    // A spare's credits serve only when the current account has none.
    let statuses = [status("a", 100.0, 5000), on_credits("b", 6000)];
    assert_eq!(
        choose(&accounts, &statuses, "a", true, None, true, 1000).unwrap(),
        ready("b", true)
    );
    // Credit-free routing never uses them, and the wait names the plan reset.
    assert_eq!(
        choose(&accounts, &statuses, "a", true, None, false, 1000)
            .unwrap()
            .0,
        AccountSelection::Wait {
            account_id: "a".into(),
            next_reset: Some(5000),
            reset_tokens_available: false
        }
    );
}

#[test]
fn a_turn_that_may_not_use_credits_waits_for_plan_usage_to_reset() {
    let accounts = [account("a")];
    let statuses = [on_credits("a", 5000)];
    assert_eq!(
        choose(&accounts, &statuses, "a", false, None, true, 1000).unwrap(),
        ready("a", true)
    );
    assert_eq!(
        choose_account(&accounts, &statuses, "a", false, None, 1000).unwrap(),
        ready("a", true).0
    );
    assert_eq!(
        choose(&accounts, &statuses, "a", false, None, false, 1000)
            .unwrap()
            .0,
        AccountSelection::Wait {
            account_id: "a".into(),
            next_reset: Some(5000),
            reset_tokens_available: false
        }
    );
    // The dispatch fast path admits plan usage only; credits go through
    // selection, where a spare with plan usage left can still win.
    assert!(!current_status_ready(&statuses[0], None, 2000));
    assert!(credits_only(&statuses[0], None, 1000).0);
}

#[tokio::test]
async fn a_spent_family_on_a_google_account_holds_back_only_its_own_models() {
    // The host reads agy's refusal of a Claude turn. It once marked the whole
    // account spent, which parked every Gemini chat with no reset to wait for.
    let error = json!({"code":-32603,"message":"Google Antigravity: limit","data":{
        "errorKind":"quota_exhausted",
        "antigravityTurnError":"5-hour third-party usage limit reached. Resets in 3h41m34s."}});
    assert!(is_quota_error(&error));
    let mut target = account("google");
    target.provider_id = "antigravity-acp".into();
    for read_before in [true, false] {
        let state = AccountStatusCache::default();
        if read_before {
            let mut ready = ProviderAccountStatus::empty("google", "antigravity-acp", now_ms());
            ready.state = AccountState::Ready;
            state.cache.lock().await.insert("google".into(), ready);
        }
        let window = antigravity::spent_window(Some("claude-opus-5-5"), &error, now_ms()).unwrap();
        state.record_spent(&target, window.clone()).await;
        state.record_spent(&target, window).await;
        let status = state.cache.lock().await.get("google").cloned().unwrap();
        assert_eq!(status.limits.len(), 1);
        assert_ne!(status.state, AccountState::Limited);
        // An account nothing was read for is read at the next turn.
        assert_eq!(status.last_attempt_at > 0, read_before);
        let (spent, reset) = blocked(&status, Some("claude-opus-5-5"), false, now_ms());
        assert!(spent && reset.is_some());
        assert_eq!(
            blocked(&status, Some("gemini-4-neon"), false, now_ms()),
            (false, None)
        );
    }
}

#[tokio::test]
async fn a_provider_refusal_outranks_the_credits_it_last_reported() {
    let state = AccountStatusCache::default();
    let target = account("a");
    state
        .cache
        .lock()
        .await
        .insert("a".into(), on_credits("a", now_ms() + 60_000));
    state.record_limited(&target).await;
    let refused = state.cache.lock().await.get("a").cloned().unwrap();
    assert_eq!(refused.state, AccountState::Limited);
    assert!(!refused.on_credits);
    assert!(matches!(
        choose(&[target], &[refused], "a", false, None, true, now_ms())
            .unwrap()
            .0,
        AccountSelection::Wait { .. }
    ));
}

/// A refusal keeps the windows read before it, which still show room: they
/// say nothing of what is left now, until a read after it does.
#[tokio::test]
async fn a_refusal_leaves_no_headroom_until_the_next_good_read() {
    let state = AccountStatusCache::default();
    let target = account("a");
    let read = status("a", 30.0, now_ms() + 60_000);
    let shown = Headroom {
        share: 70.0,
        read_at: read.last_updated_at,
    };
    assert_eq!(ready_headroom(&read, Some("opus")), Some(shown));
    state.cache.lock().await.insert("a".into(), read.clone());
    state.record_limited(&target).await;
    let refused = state.cache.lock().await.get("a").cloned().unwrap();
    assert_eq!(headroom(&refused, Some("opus")), Some(70.0));
    assert_eq!(ready_headroom(&refused, Some("opus")), None);
    // A refresh that failed keeps the old windows too.
    let mut failed = ProviderAccountStatus::empty("a", "codex-acp", now_ms());
    failed.state = AccountState::Error;
    let failed = merge_refresh(Some(&refused), failed);
    assert_eq!(ready_headroom(&failed, Some("opus")), None);
    let mut next = read;
    next.last_attempt_at = now_ms();
    next.last_updated_at = now_ms();
    let next = merge_refresh(Some(&failed), next);
    assert_eq!(
        ready_headroom(&next, Some("opus")).map(|left| left.share),
        Some(70.0)
    );
}

#[test]
fn a_failed_refresh_keeps_the_credits_state_it_had() {
    let old = on_credits("a", 5000);
    let mut failed = ProviderAccountStatus::empty("a", "codex-acp", 2000);
    failed.state = AccountState::Error;
    let merged = merge_refresh(Some(&old), failed);
    assert!(merged.on_credits);
    assert_eq!(merged.state, AccountState::Error);
    assert!(merged.limits[0].covered_by_credits);
}

/// A signed-out account is offered nowhere: one whose status says so, and one
/// that stores no sign-in whatever its status says.
#[test]
fn an_account_without_a_sign_in_is_not_put_to_work() {
    for state in [AccountState::NeedsAuth, AccountState::Disabled] {
        assert!(!signed_in_by(Some(state), || true));
    }
    for state in [
        AccountState::Ready,
        AccountState::Limited,
        AccountState::Unknown,
        AccountState::Error,
    ] {
        assert!(signed_in_by(Some(state), || true));
        // A status read that failed leaves a missing sign-in missing.
        assert!(!signed_in_by(Some(state), || false));
    }
    // Before the first read, what the account stores decides.
    assert!(signed_in_by(None, || true));
    assert!(!signed_in_by(None, || false));
}
