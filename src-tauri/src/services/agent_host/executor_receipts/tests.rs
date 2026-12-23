use super::*;
use serde_json::json;

fn start() -> ReceiptStart {
    ReceiptStart {
        link: ExecutorLink {
            decision_key: "wave:example:step:0".into(),
            logical_run_id: "logical-run".into(),
        },
        session_id: "example-session".into(),
        host_run_id: "host-run".into(),
        message_id: "example-message".into(),
        bridge_generation: 7,
        provider_id: "example-provider".into(),
        account_id: None,
        started_at: "2026-01-01T00:00:00Z".into(),
        selection: ReportedSelection::default(),
    }
}

fn finish() -> ReceiptFinish {
    ReceiptFinish {
        finished_at: "2026-01-01T00:00:01Z".into(),
        status: "completed".into(),
        selection: ReportedSelection {
            model_id: Some("reported-model".into()),
            ..Default::default()
        },
        changes: vec![],
        changes_truncated: false,
    }
}

#[test]
fn local_attribution_is_consumed_without_forwarding_it_to_the_provider() {
    let mut meta = json!({"executorSelection": start().link, "other": "preserved"});
    assert_eq!(ExecutorLink::take(&mut meta).unwrap(), Some(start().link));
    assert_eq!(meta, json!({"other":"preserved"}));
    assert!(ExecutorLink::take(&mut meta).unwrap().is_none());
    for value in [
        json!(null),
        json!({"decisionKey":"", "logicalRunId":"run"}),
        json!({"decisionKey":"key", "logicalRunId":"run", "configuration":"forged"}),
    ] {
        let mut meta = json!({"executorSelection":value});
        assert!(ExecutorLink::take(&mut meta).is_err());
        assert!(meta.get("executorSelection").is_none());
    }
}

#[tokio::test]
async fn only_one_dispatch_can_be_claimed_even_after_a_restart_and_lost_response() {
    let dir = crate::test_support::TempRoot::new();
    let path = dir.path().join("host.sqlite");
    let store = SessionStore::open(&path).await.unwrap();
    dir.register(&store.pool);
    let start = start();
    let (a, b) = tokio::join!(
        store.claim_executor_receipt(&start),
        store.claim_executor_receipt(&start)
    );
    assert_ne!(a.unwrap(), b.unwrap());
    store.pool.close().await;
    let store = SessionStore::open(&path).await.unwrap();
    dir.register(&store.pool);
    let receipt = store
        .executor_receipt(&start.link.decision_key)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(receipt.start, start);
    assert!(receipt.finish.is_none());
    let mut retry = start.clone();
    retry.session_id = "new-session".into();
    retry.host_run_id = "new-host-run".into();
    assert!(!store.claim_executor_receipt(&retry).await.unwrap());
    let mut aliased = start.clone();
    aliased.link.decision_key = "different-decision".into();
    assert!(!store.claim_executor_receipt(&aliased).await.unwrap());
    store
        .finish_executor_receipt(&start, &finish())
        .await
        .unwrap();
    assert!(!store.claim_executor_receipt(&start).await.unwrap());
    dir.close().await;
}

#[tokio::test]
async fn terminal_evidence_is_idempotent_and_bound_to_the_original_dispatch() {
    let dir = crate::test_support::TempRoot::new();
    let path = dir.path().join("host.sqlite");
    let store = SessionStore::open(&path).await.unwrap();
    dir.register(&store.pool);
    let start = start();
    assert!(store
        .finish_executor_receipt(&start, &finish())
        .await
        .is_err());
    store.claim_executor_receipt(&start).await.unwrap();
    let mut other = start.clone();
    other.message_id = "another-message".into();
    assert!(store
        .finish_executor_receipt(&other, &finish())
        .await
        .is_err());
    store
        .finish_executor_receipt(&start, &finish())
        .await
        .unwrap();
    store
        .finish_executor_receipt(&start, &finish())
        .await
        .unwrap();
    let mut changed = finish();
    changed.selection.model_id = Some("another-model".into());
    assert!(store
        .finish_executor_receipt(&start, &changed)
        .await
        .is_err());
    store.pool.close().await;
    let store = SessionStore::open(&path).await.unwrap();
    dir.register(&store.pool);
    assert_eq!(
        store
            .executor_receipt(&start.link.decision_key)
            .await
            .unwrap()
            .unwrap()
            .finish,
        Some(finish())
    );
    sqlx::query("UPDATE executor_receipts SET finish_hash='changed'")
        .execute(&store.pool)
        .await
        .unwrap();
    assert!(store
        .executor_receipt(&start.link.decision_key)
        .await
        .is_err());
    dir.close().await;
}

#[tokio::test]
async fn corrupted_dispatch_evidence_is_never_joined_as_a_valid_receipt() {
    let dir = crate::test_support::TempRoot::new();
    let store = SessionStore::open(&dir.path().join("host.sqlite"))
        .await
        .unwrap();
    dir.register(&store.pool);
    let start = start();
    store.claim_executor_receipt(&start).await.unwrap();
    sqlx::query("UPDATE executor_receipts SET session_id='other'")
        .execute(&store.pool)
        .await
        .unwrap();
    assert!(store
        .executor_receipt(&start.link.decision_key)
        .await
        .is_err());
    dir.close().await;
}

fn quota_error() -> Value {
    json!({"code":-32603,"data":{
        "errorKind":"quota_exhausted", "accountId":"account-a",
        "dispatchStarted":false, "promptNotAccepted":true,
    }})
}

async fn reject(store: &SessionStore, start: &ReceiptStart, automatic: bool) -> ReceiptRejection {
    let mut failed = finish();
    failed.status = "failed".into();
    store.finish_executor_receipt(start, &failed).await.unwrap();
    let proof = ReceiptRejection::quota_not_accepted(&quota_error(), automatic).unwrap();
    store
        .mark_executor_prompt_unaccepted(&start.link, &start.session_id, &start.host_run_id, &proof)
        .await
        .unwrap();
    proof
}

fn refused(error: EvidenceError) -> bool {
    matches!(error, EvidenceError::Refused(_))
}

#[test]
fn retry_proof_requires_the_exact_quota_and_withdrawal_gate() {
    assert!(ReceiptRejection::quota_not_accepted(&quota_error(), true).is_some());
    for (field, value) in [
        ("dispatchStarted", json!(true)),
        ("dispatchStarted", Value::Null),
        ("promptNotAccepted", json!(false)),
        ("promptNotAccepted", Value::Null),
        ("errorKind", json!("rate_limit")),
        ("accountId", Value::Null),
    ] {
        let mut error = quota_error();
        error["data"][field] = value;
        assert!(
            ReceiptRejection::quota_not_accepted(&error, true).is_none(),
            "{field}"
        );
    }
}

#[tokio::test]
async fn failed_or_unknown_receipts_do_not_authorize_retry_or_unrelated_withdrawal() {
    let dir = crate::test_support::TempRoot::new();
    let store = SessionStore::open(&dir.path().join("host.sqlite"))
        .await
        .unwrap();
    dir.register(&store.pool);
    let mut start = start();
    start.account_id = Some("account-a".into());
    assert!(store.claim_executor_receipt(&start).await.unwrap());
    let mut next = start.clone();
    next.host_run_id = "next-run".into();
    assert!(!store.claim_executor_receipt(&next).await.unwrap());
    let proof = ReceiptRejection::quota_not_accepted(&quota_error(), true).unwrap();
    assert!(store
        .mark_executor_prompt_unaccepted(&start.link, &start.session_id, &start.host_run_id, &proof)
        .await
        .is_err_and(refused));
    let mut failed = finish();
    failed.status = "failed".into();
    store
        .finish_executor_receipt(&start, &failed)
        .await
        .unwrap();
    assert!(!store.claim_executor_receipt(&next).await.unwrap());
    for (session_id, run_id) in [
        ("other-session", start.host_run_id.as_str()),
        (start.session_id.as_str(), "other-run"),
    ] {
        assert!(store
            .mark_executor_prompt_unaccepted(&start.link, session_id, run_id, &proof)
            .await
            .is_err_and(refused));
    }
    let mut wrong_account = proof.clone();
    wrong_account.account_id = "other-account".into();
    assert!(store
        .mark_executor_prompt_unaccepted(
            &start.link,
            &start.session_id,
            &start.host_run_id,
            &wrong_account
        )
        .await
        .is_err_and(refused));
    let mut wrong_link = start.link.clone();
    wrong_link.logical_run_id = "other-task".into();
    assert!(store
        .mark_executor_prompt_unaccepted(&wrong_link, &start.session_id, &start.host_run_id, &proof)
        .await
        .is_err_and(refused));
    dir.close().await;
}

#[tokio::test]
async fn proven_manual_quota_wait_retry_is_atomic_durable_and_preserves_terminal_bytes() {
    let dir = crate::test_support::TempRoot::new();
    let path = dir.path().join("host.sqlite");
    let store = SessionStore::open(&path).await.unwrap();
    dir.register(&store.pool);
    let mut first = start();
    first.account_id = Some("account-a".into());
    store.claim_executor_receipt(&first).await.unwrap();
    let proof = reject(&store, &first, false).await;
    let original = store
        .executor_receipt(&first.link.decision_key)
        .await
        .unwrap()
        .unwrap();
    store.pool.close().await;
    let store = SessionStore::open(&path).await.unwrap();
    dir.register(&store.pool);
    let mut next = first.clone();
    next.host_run_id = "retry-after-reset".into();
    next.message_id = "retry-message".into();
    let (a, b) = tokio::join!(
        store.claim_executor_receipt(&next),
        store.claim_executor_receipt(&next)
    );
    assert_ne!(a.unwrap(), b.unwrap());
    let receipt = store
        .executor_receipt(&first.link.decision_key)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(receipt.start, next);
    assert!(receipt.finish.is_none());
    assert!(receipt.rejection.is_none());
    assert_eq!(receipt.attempt_index, 1);
    assert_eq!(
        receipt.previous_attempts,
        vec![ExecutorAttempt {
            start: first.clone(),
            finish: original.finish.clone(),
            rejection: Some(proof),
            attempt_index: 0,
        }]
    );
    // A late repeat of the original terminal write cannot overwrite the retry.
    store
        .finish_executor_receipt(&first, original.finish.as_ref().unwrap())
        .await
        .unwrap();
    let mut rewritten = original.finish.unwrap();
    rewritten.status = "completed".into();
    assert!(store
        .finish_executor_receipt(&first, &rewritten)
        .await
        .is_err());
    store
        .finish_executor_receipt(&next, &finish())
        .await
        .unwrap();
    assert!(!store.claim_executor_receipt(&next).await.unwrap());
    let mut alias = first.clone();
    alias.link.decision_key = "alias-old-run".into();
    assert!(!store.claim_executor_receipt(&alias).await.unwrap());
    store.pool.close().await;
    let store = SessionStore::open(&path).await.unwrap();
    dir.register(&store.pool);
    assert_eq!(
        store
            .executor_receipt(&first.link.decision_key)
            .await
            .unwrap()
            .unwrap()
            .previous_attempts
            .len(),
        1
    );
    sqlx::query("UPDATE executor_rejected_attempts SET rejection_hash='tampered'")
        .execute(&store.pool)
        .await
        .unwrap();
    assert!(store
        .executor_receipt(&first.link.decision_key)
        .await
        .is_err());
    assert!(store.claim_executor_receipt(&next).await.is_err());
    dir.close().await;
}

#[tokio::test]
async fn immediate_account_fallback_keeps_logical_turn_and_rechecks_native_routing_policy() {
    let dir = crate::test_support::TempRoot::new();
    let store = SessionStore::open(&dir.path().join("host.sqlite"))
        .await
        .unwrap();
    dir.register(&store.pool);
    let mut first = start();
    first.account_id = Some("account-a".into());
    store.claim_executor_receipt(&first).await.unwrap();
    reject(&store, &first, true).await;
    let mut second = first.clone();
    second.account_id = Some("account-b".into());
    second.bridge_generation += 1;
    // The same host prompt invocation retains its message/run IDs.
    assert!(!store
        .claim_executor_receipt_with_routing(&second, false)
        .await
        .unwrap());
    for changed in [
        ReceiptStart {
            session_id: "other-session".into(),
            ..second.clone()
        },
        ReceiptStart {
            provider_id: "other-provider".into(),
            ..second.clone()
        },
        ReceiptStart {
            link: ExecutorLink {
                logical_run_id: "other-task".into(),
                ..second.link.clone()
            },
            ..second.clone()
        },
    ] {
        assert!(!store
            .claim_executor_receipt_with_routing(&changed, true)
            .await
            .unwrap());
    }
    assert!(store
        .claim_executor_receipt_with_routing(&second, true)
        .await
        .unwrap());
    store
        .finish_executor_receipt(&second, &finish())
        .await
        .unwrap();
    let receipt = store
        .executor_receipt(&first.link.decision_key)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(receipt.start.host_run_id, first.host_run_id);
    assert_eq!(receipt.start.message_id, first.message_id);
    assert_eq!(receipt.start.account_id.as_deref(), Some("account-b"));
    assert_eq!(
        receipt.previous_attempts[0].start.account_id.as_deref(),
        Some("account-a")
    );
    assert!(!store
        .claim_executor_receipt_with_routing(&second, true)
        .await
        .unwrap());

    let mut manual = first.clone();
    manual.link.decision_key = "manual-decision".into();
    manual.host_run_id = "manual-run".into();
    store.claim_executor_receipt(&manual).await.unwrap();
    reject(&store, &manual, false).await;
    let mut switched = manual.clone();
    switched.account_id = Some("account-b".into());
    assert!(!store
        .claim_executor_receipt_with_routing(&switched, true)
        .await
        .unwrap());
    dir.close().await;
}

/// What the router reports when a chat on a CLI sign-in is refused: the chat
/// names no account, so its receipt holds none, while the refusal names the
/// sign-in whose allowance it checked.
fn cli_sign_in_refusal() -> Value {
    json!({"code":-32603,
    "message":"Internal error: Insufficient balance or no resource package. Please recharge.",
    "data":{
        "accountId":crate::services::provider_accounts::cli_login_account_id("grok-acp"),
        "dispatchStarted":false, "promptNotAccepted":true,
    }})
}

#[tokio::test]
async fn a_cli_sign_in_refusal_lets_the_same_decision_run_again() {
    let dir = crate::test_support::TempRoot::new();
    let store = SessionStore::open(&dir.path().join("host.sqlite"))
        .await
        .unwrap();
    dir.register(&store.pool);
    let mut start = start();
    start.provider_id = "grok-acp".into();
    assert!(store.claim_executor_receipt(&start).await.unwrap());
    let mut failed = finish();
    failed.status = "failed".into();
    store
        .finish_executor_receipt(&start, &failed)
        .await
        .unwrap();
    let proof = ReceiptRejection::quota_not_accepted(&cli_sign_in_refusal(), false).unwrap();
    assert_eq!(proof.account_id, "cli-login-grok-acp");
    store
        .mark_executor_prompt_unaccepted(&start.link, &start.session_id, &start.host_run_id, &proof)
        .await
        .unwrap();
    let receipt = store
        .executor_receipt(&start.link.decision_key)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(receipt.start, start);
    assert_eq!(receipt.rejection, Some(proof));
    let mut next = start.clone();
    next.host_run_id = "retry-run".into();
    assert!(store.claim_executor_receipt(&next).await.unwrap());
    dir.close().await;
}

#[tokio::test]
async fn a_refusal_by_another_account_is_refused_for_good_and_keeps_the_decision_claimed() {
    let dir = crate::test_support::TempRoot::new();
    let store = SessionStore::open(&dir.path().join("host.sqlite"))
        .await
        .unwrap();
    dir.register(&store.pool);
    let proof = ReceiptRejection::quota_not_accepted(&cli_sign_in_refusal(), false).unwrap();
    for (provider, account) in [
        // Another CLI's sign-in, a provider whose chats always name an
        // account, and a chat that named a different one.
        ("kimi-acp", None),
        ("codex-acp", None),
        ("grok-acp", Some("account-a")),
    ] {
        let mut start = start();
        start.link.decision_key = format!("decision-{provider}");
        start.host_run_id = format!("run-{provider}");
        start.provider_id = provider.into();
        start.account_id = account.map(str::to_owned);
        assert!(store.claim_executor_receipt(&start).await.unwrap());
        let mut failed = finish();
        failed.status = "failed".into();
        store
            .finish_executor_receipt(&start, &failed)
            .await
            .unwrap();
        // Asking again never helps.
        for _ in 0..2 {
            assert_eq!(
                store
                    .mark_executor_prompt_unaccepted(
                        &start.link,
                        &start.session_id,
                        &start.host_run_id,
                        &proof
                    )
                    .await,
                Err(EvidenceError::Refused(
                    "Unaccepted prompt proof does not match the failed host attempt".into()
                ))
            );
        }
        // Without its proof the refused decision is never dispatched again.
        let mut next = start.clone();
        next.host_run_id = format!("retry-{provider}");
        assert!(!store.claim_executor_receipt(&next).await.unwrap());
        let receipt = store
            .executor_receipt(&start.link.decision_key)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(receipt.start, start);
        assert!(receipt.rejection.is_none());
    }
    dir.close().await;
}

#[tokio::test]
async fn a_proof_the_store_could_not_take_is_kept_for_a_repeat() {
    let dir = crate::test_support::TempRoot::new();
    let path = dir.path().join("host.sqlite");
    let store = SessionStore::open(&path).await.unwrap();
    dir.register(&store.pool);
    let mut start = start();
    start.account_id = Some("account-a".into());
    store.claim_executor_receipt(&start).await.unwrap();
    let mut failed = finish();
    failed.status = "failed".into();
    store
        .finish_executor_receipt(&start, &failed)
        .await
        .unwrap();
    let proof = ReceiptRejection::quota_not_accepted(&quota_error(), false).unwrap();
    store.pool.close().await;
    assert!(matches!(
        store
            .mark_executor_prompt_unaccepted(
                &start.link,
                &start.session_id,
                &start.host_run_id,
                &proof
            )
            .await,
        Err(EvidenceError::Storage(_))
    ));
    let store = SessionStore::open(&path).await.unwrap();
    dir.register(&store.pool);
    // The repeat lands, and repeating a write that landed changes nothing.
    for _ in 0..2 {
        store
            .mark_executor_prompt_unaccepted(
                &start.link,
                &start.session_id,
                &start.host_run_id,
                &proof,
            )
            .await
            .unwrap();
    }
    let mut next = start.clone();
    next.host_run_id = "retry-after-reset".into();
    assert!(store.claim_executor_receipt(&next).await.unwrap());
    // Evidence that fails its integrity check is no store hiccup either.
    sqlx::query("UPDATE executor_rejected_attempts SET rejection_hash='tampered'")
        .execute(&store.pool)
        .await
        .unwrap();
    assert!(store
        .mark_executor_prompt_unaccepted(&start.link, &start.session_id, &start.host_run_id, &proof)
        .await
        .is_err_and(refused));
    dir.close().await;
}

fn rate_limit_error() -> Value {
    json!({"code":-32603,"message":"exceeded retry limit, last status: 429 Too Many Requests","data":{
        "accountId":"account-a", "dispatchStarted":false, "promptNotAccepted":true,
    }})
}

#[test]
fn a_rate_limit_proof_requires_the_withdrawal_gate_and_a_rate_limit() {
    assert!(ReceiptRejection::rate_limit_not_accepted(&rate_limit_error(), false).is_some());
    // A spent quota has its own proof, never this one.
    assert!(ReceiptRejection::rate_limit_not_accepted(&quota_error(), false).is_none());
    assert!(ReceiptRejection::quota_not_accepted(&rate_limit_error(), false).is_none());
    for (field, value) in [
        ("dispatchStarted", json!(true)),
        ("dispatchStarted", Value::Null),
        ("promptNotAccepted", json!(false)),
        ("promptNotAccepted", Value::Null),
        ("accountId", Value::Null),
    ] {
        let mut error = rate_limit_error();
        error["data"][field] = value;
        assert!(
            ReceiptRejection::rate_limit_not_accepted(&error, false).is_none(),
            "{field}"
        );
    }
    let mut other = rate_limit_error();
    other["message"] = json!("Internal error: overloaded");
    assert!(ReceiptRejection::rate_limit_not_accepted(&other, false).is_none());
}

#[test]
fn an_outage_proof_requires_the_withdrawal_gate_and_an_outage() {
    let mut outage = rate_limit_error();
    outage["message"] = json!("Internal error: Overloaded");
    let proof = ReceiptRejection::outage_not_accepted(&outage, false).unwrap();
    assert_eq!(proof.reason, "outage_not_accepted");
    assert!(ReceiptRejection::outage_not_accepted(&rate_limit_error(), false).is_none());
    assert!(ReceiptRejection::outage_not_accepted(&quota_error(), false).is_none());
    for (field, value) in [
        ("dispatchStarted", json!(true)),
        ("promptNotAccepted", json!(false)),
        ("accountId", Value::Null),
    ] {
        let mut error = outage.clone();
        error["data"][field] = value;
        assert!(
            ReceiptRejection::outage_not_accepted(&error, false).is_none(),
            "{field}"
        );
    }
}

#[tokio::test]
async fn a_prompt_refused_before_its_turn_lets_the_same_decision_run_again() {
    let mut outage = rate_limit_error();
    outage["message"] = json!("Internal error: Overloaded");
    for proof in [
        ReceiptRejection::rate_limit_not_accepted(&rate_limit_error(), false).unwrap(),
        ReceiptRejection::outage_not_accepted(&outage, false).unwrap(),
    ] {
        runs_again_after(proof).await;
    }
}

async fn runs_again_after(proof: ReceiptRejection) {
    let dir = crate::test_support::TempRoot::new();
    let store = SessionStore::open(&dir.path().join("host.sqlite"))
        .await
        .unwrap();
    dir.register(&store.pool);
    let mut start = start();
    start.account_id = Some("account-a".into());
    assert!(store.claim_executor_receipt(&start).await.unwrap());
    let mut failed = finish();
    failed.status = "failed".into();
    store
        .finish_executor_receipt(&start, &failed)
        .await
        .unwrap();
    store
        .mark_executor_prompt_unaccepted(&start.link, &start.session_id, &start.host_run_id, &proof)
        .await
        .unwrap();
    // The proof reads back intact, and the send after the wait is admitted once.
    assert!(store
        .executor_receipt(&start.link.decision_key)
        .await
        .unwrap()
        .is_some_and(|receipt| receipt.rejection == Some(proof.clone())));
    let mut next = start.clone();
    next.host_run_id = "after-the-wait".into();
    assert!(store.claim_executor_receipt(&next).await.unwrap());
    let mut again = start.clone();
    again.host_run_id = "a-second-copy".into();
    assert!(!store.claim_executor_receipt(&again).await.unwrap());
    dir.close().await;
}
