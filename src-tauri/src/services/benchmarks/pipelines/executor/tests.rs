use super::*;
use crate::services::benchmarks::selector::RoleWeights;

fn request() -> Request {
    let data = learned::tests::data();
    let candidates: Vec<_> = data.runs[0]
        .request
        .configurations
        .iter()
        .map(|configuration| RoutingCandidate {
            configuration: configuration.clone(),
            available: true,
            reason: None,
        })
        .collect();
    Request {
        request_key: "example-wave:step-0".into(),
        surface: "wave".into(),
        context_id: "example-wave".into(),
        prior_keys: candidates
            .iter()
            .rev()
            .map(|row| routing::candidate_key(&row.configuration))
            .collect(),
        model_id: None,
        prediction: learned::PredictionRequest {
            task: learned::PublicTask::from(&data.versions[0].manifest),
            target_family: "unseen-family".into(),
            target_group: "unseen-group".into(),
            candidates,
            hard_candidate_key: None,
            min_quality: 0.5,
        },
    }
}

async fn fitted(store: &Store) -> learned::FitArtifact {
    let data = learned::tests::data();
    let artifact = learned::fit(
        &data,
        learned::FitRequest {
            work_class_id: "debug".into(),
            version_ids: data
                .versions
                .iter()
                .map(|version| version.id.clone())
                .collect(),
            configurations: data.runs[0].request.configurations.clone(),
            cutoff_at: 10,
            weights: RoleWeights::default(),
            runtime_match: None,
        },
    )
    .unwrap();
    store.save_selector_fit(&artifact).await.unwrap();
    artifact
}

/// The renderer supplies executable intent, not a benchmark runtime claim.
fn ordinary_application_request(surface: &str) -> Request {
    let mut input = request();
    input.surface = surface.into();
    input.prediction.task.execution_profile = "interactive_acp".into();
    input.prediction.task.entry = None;
    input.prediction.min_quality = 0.0;
    for row in &mut input.prediction.candidates {
        let c = &mut row.configuration;
        c.account_id = None;
        c.billing_mode = "unknown".into();
        c.execution_profile = "interactive_acp".into();
        c.inventory_revision = None;
        c.id = serde_json::json!([
            c.provider_id,
            c.provider_id,
            c.model_id,
            c.effort,
            c.fast_mode.unwrap_or(false)
        ])
        .to_string();
    }
    input.prior_keys = input
        .prediction
        .candidates
        .iter()
        .rev()
        .map(|row| routing::candidate_key(&row.configuration))
        .collect();
    input
}

#[tokio::test]
async fn certified_class_maps_renderer_choices_without_attesting_their_runtime() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let fit = fitted(&store).await;
    for surface in ["chat", "wave"] {
        let input = ordinary_application_request(surface);
        // Regression: these real renderer-shaped rows cannot be exact runtime matches.
        assert!(learned::predict_for_class(&fit.model, &input.prediction)
            .unwrap()
            .chosen
            .is_none());
        let original = input.prediction.candidates[0].configuration.clone();
        let mut decision = store.preview_executor_decision(input).await.unwrap();
        assert_eq!(decision.chosen.as_ref().unwrap().model_id, "painter");
        apply_class_model(
            &mut decision,
            &fit.model,
            "verified-example-certificate",
            0.0,
            None,
        )
        .unwrap();
        assert_eq!(decision.source, "learned");
        assert_eq!(decision.chosen.as_ref().unwrap(), &original);
        assert_eq!(decision.chosen_key, Some(routing::candidate_key(&original)));
        assert!(decision.learned_dispatch_allowed);
        let evidence = decision.research_prediction.unwrap().chosen.unwrap();
        assert_eq!(evidence.model_id, original.model_id);
        assert_eq!(evidence.effort, original.effort);
        assert_eq!(evidence.execution_profile, "native_text");
        assert_eq!(evidence.inventory_revision.as_deref(), Some("runtime-hash"));
        assert_eq!(original.execution_profile, "interactive_acp");
        assert_eq!(original.billing_mode, "unknown");
        assert!(original.inventory_revision.is_none());
    }
    // A held-out certificate speaks only for its certified pool: outside it
    // the class abstains to the fallback choice.
    let mut decision = store
        .preview_executor_decision(ordinary_application_request("chat"))
        .await
        .unwrap();
    let prior = decision.chosen.clone();
    apply_class_model(
        &mut decision,
        &fit.model,
        "verified-example-certificate",
        0.0,
        Some(&[]),
    )
    .unwrap();
    assert_eq!(decision.chosen, prior);
    assert_eq!(
        decision.learned_status,
        "class_policy_abstained:no_trained_available_candidate"
    );
    directory.close().await;
}

#[tokio::test]
async fn ordinary_class_mapping_respects_pins_availability_effort_and_known_runtime() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let fit = fitted(&store).await;
    for condition in [
        "runtime",
        "effort",
        "speed",
        "provider",
        "unavailable",
        "pin",
    ] {
        let mut input = ordinary_application_request("wave");
        for row in &mut input.prediction.candidates {
            match condition {
                "runtime" => row.configuration.inventory_revision = Some("other-runtime".into()),
                "effort" => row.configuration.effort = Some("ultra".into()),
                "speed" => row.configuration.fast_mode = None,
                "provider" => row.configuration.provider_id = "another-provider".into(),
                "unavailable" => row.available = false,
                _ => {}
            }
        }
        input.prior_keys = input
            .prediction
            .candidates
            .iter()
            .rev()
            .map(|row| application_candidate_key(&row.configuration))
            .collect();
        if condition == "pin" {
            input.prediction.hard_candidate_key = Some(input.prior_keys[0].clone());
        }
        let mut decision = store.preview_executor_decision(input).await.unwrap();
        let prior = decision.chosen.clone();
        apply_class_model(
            &mut decision,
            &fit.model,
            "verified-example-certificate",
            0.0,
            None,
        )
        .unwrap();
        assert_eq!(decision.chosen, prior, "{condition}");
        assert!(!decision.learned_dispatch_allowed, "{condition}");
        if condition == "pin" {
            assert_eq!(decision.source, "pin");
            assert_eq!(decision.learned_status, EXPLICIT_PIN);
        } else {
            assert_eq!(
                decision.learned_status,
                "class_policy_abstained:no_trained_available_candidate"
            );
        }
    }
    directory.close().await;
}

#[tokio::test]
async fn ordinary_unspecified_speed_and_explicit_normal_have_distinct_dispatch_intents() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let fit = fitted(&store).await;
    let original = ordinary_application_request("wave");
    let normal = original.prediction.candidates[0].clone();
    let mut unspecified = normal.clone();
    unspecified.configuration.id = "renderer-unspecified-speed".into();
    unspecified.configuration.fast_mode = None;
    for pin in [
        None,
        Some(unspecified.configuration.id.clone()),
        Some(normal.configuration.id.clone()),
    ] {
        let input = Request::try_from(ApplicationRequest {
            request_key: "ordinary-speed-choices".into(),
            surface: "wave".into(),
            context_id: "example-wave".into(),
            task: original.prediction.task.clone(),
            target_family: "unseen-family".into(),
            target_group: "unseen-group".into(),
            candidates: vec![unspecified.clone(), normal.clone()],
            prior_ids: vec![unspecified.configuration.id.clone()],
            hard_candidate_id: pin.clone(),
            model_id: None,
            min_quality: 0.0,
        })
        .unwrap();
        assert_ne!(
            application_candidate_key(&unspecified.configuration),
            application_candidate_key(&normal.configuration)
        );
        // The benchmark identity algorithm is unchanged.
        assert_eq!(
            routing::candidate_key(&unspecified.configuration),
            routing::candidate_key(&normal.configuration)
        );
        let mut decision = store.preview_executor_decision(input).await.unwrap();
        apply_class_model(
            &mut decision,
            &fit.model,
            "verified-example-certificate",
            0.0,
            None,
        )
        .unwrap();
        let chosen = decision.chosen.as_ref().unwrap();
        if pin.as_deref() == Some(unspecified.configuration.id.as_str()) {
            assert_eq!(chosen.fast_mode, None);
            assert_eq!(chosen.id, unspecified.configuration.id);
        } else {
            assert_eq!(chosen.fast_mode, Some(false));
            assert_eq!(chosen.id, normal.configuration.id);
        }
        assert_eq!(
            decision.source,
            if pin.is_some() { "pin" } else { "learned" }
        );
    }
    directory.close().await;
}

#[tokio::test]
async fn duplicate_runnable_contexts_abstain_without_poisoning_other_choices() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let fit = fitted(&store).await;
    let mut input = ordinary_application_request("wave");
    let mut native = fit
        .model
        .candidates
        .iter()
        .find(|candidate| candidate.configuration.model_id == "parser")
        .unwrap()
        .configuration
        .clone();
    native.id = "native-parser-context".into();
    input.prediction.candidates.push(RoutingCandidate {
        configuration: native,
        available: true,
        reason: None,
    });
    let mut decision = store.preview_executor_decision(input).await.unwrap();
    apply_class_model(
        &mut decision,
        &fit.model,
        "verified-example-certificate",
        0.0,
        None,
    )
    .unwrap();
    assert_eq!(decision.chosen.as_ref().unwrap().model_id, "painter");
    let evidence = decision.research_prediction.unwrap();
    assert_eq!(evidence.scores.len(), 1);
    assert_eq!(evidence.scores[0].configuration.model_id, "painter");
    directory.close().await;
}

#[tokio::test]
async fn unchanged_legacy_ordinary_intent_reprepares_without_reselection_or_migration() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let mut current = ordinary_application_request("chat");
    for candidate in &mut current.prediction.candidates {
        candidate.configuration.fast_mode = None;
    }
    current.prior_keys = current
        .prediction
        .candidates
        .iter()
        .rev()
        .map(|candidate| application_candidate_key(&candidate.configuration))
        .collect();
    let mut legacy = store.preview_executor_decision(current).await.unwrap();
    // Before explicit normal-mode alternatives, omitted fast used the ordinary
    // benchmark key. Preserve that exact old request and its content hashes.
    legacy.request.prior_keys = legacy
        .request
        .prediction
        .candidates
        .iter()
        .rev()
        .map(|candidate| routing::candidate_key(&candidate.configuration))
        .collect();
    legacy.chosen_key = legacy.chosen.as_ref().map(routing::candidate_key);
    legacy.input_hash = hash(&legacy.request).unwrap();
    legacy.artifact_hash = artifact_hash(&legacy).unwrap();
    assert!(validate(&legacy.request).is_err());
    store
        .persist_executor_decision(legacy.clone())
        .await
        .unwrap();

    let prepared = store
        .prepare_ordinary_executor_decision(legacy.request.clone())
        .await
        .unwrap();
    assert_eq!(
        serde_json::to_value(&prepared).unwrap(),
        serde_json::to_value(&legacy).unwrap()
    );
    let saved = store
        .executor_decision(&legacy.request.request_key)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(saved.decision.artifact_hash, legacy.artifact_hash);
    assert!(saved.observations.is_empty());
    assert!(saved.host_execution.is_none());

    let mut changed = legacy.request.clone();
    changed.prediction.task.prompt.push_str(" Changed task.");
    assert_eq!(
        store
            .prepare_ordinary_executor_decision(changed)
            .await
            .unwrap_err()
            .code,
        "decision_conflict"
    );
    let mut fresh = legacy.request;
    fresh.request_key = "new-request-with-old-key-rules".into();
    assert_eq!(
        store
            .prepare_ordinary_executor_decision(fresh)
            .await
            .unwrap_err()
            .code,
        "validation"
    );
    directory.close().await;
}

#[tokio::test]
async fn ordinary_class_mapping_abstains_on_ambiguous_evidence_contexts() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let mut model = fitted(&store).await.model;
    let alternatives: Vec<_> = model
        .candidates
        .iter()
        .cloned()
        .map(|mut candidate| {
            candidate.configuration.billing_mode = "api".into();
            candidate.candidate_key = routing::candidate_key(&candidate.configuration);
            candidate
        })
        .collect();
    model.candidates.extend(alternatives);
    model.id.clear();
    model.id = hash(&model).unwrap();
    let mut decision = store
        .preview_executor_decision(ordinary_application_request("chat"))
        .await
        .unwrap();
    let prior = decision.chosen.clone();
    apply_class_model(
        &mut decision,
        &model,
        "verified-example-certificate",
        0.0,
        None,
    )
    .unwrap();
    assert_eq!(decision.chosen, prior);
    assert_eq!(
        decision.learned_status,
        "class_policy_abstained:no_trained_available_candidate"
    );
    assert!(decision.research_prediction.unwrap().scores.is_empty());
    directory.close().await;
}

fn started(decision: &Decision) -> Observation {
    Observation {
        phase: "started".into(),
        session_id: Some("example-session".into()),
        run_id: Some("example-run".into()),
        configuration: decision.chosen.clone(),
        outcome: None,
        reason: None,
    }
}

/// Invented persistence fixtures test provenance joins only. They are not
/// qualification, promotion, runtime-probe or model-performance evidence.
async fn native_journal_fixture(
    root: &crate::test_support::TempRoot,
    profile: &str,
) -> (
    Store,
    crate::services::agent_host::store::SessionStore,
    ExecutorReceipt,
    Configuration,
) {
    use crate::services::agent_host::{
        execution::{
            ExecutionDispatch, ExecutionProfile, ObservedSelection, OwnedSession,
            OwnedSessionRequest,
        },
        executor_receipts::{ExecutorLink, ReceiptFinish, ReceiptStart, ReportedSelection},
        store::{SessionRecord, SessionStore},
    };
    use crate::services::benchmarks::task_execution::{Binding, Request as TaskRequest, Session};
    let store = Store::open(&root.path().join("bench")).await.unwrap();
    root.register(&store.pool);
    let host = SessionStore::open(&root.path().join("host.db"))
        .await
        .unwrap();
    root.register(host.pool());
    let configuration = Configuration {
        id: "invented-worker".into(),
        provider_id: "claude-acp".into(),
        account_id: Some("invented-account".into()),
        model_id: "invented-model".into(),
        effort: Some("high".into()),
        fast_mode: Some(false),
        billing_mode: "subscription".into(),
        execution_profile: profile.into(),
        inventory_revision: Some("invented-verified-native-runtime".into()),
        model_name: None,
    };
    let mut input = request();
    input.request_key = format!("owned-task:journal-{profile}");
    input.prediction.task.execution_profile = profile.into();
    input.prediction.candidates = vec![RoutingCandidate {
        configuration: configuration.clone(),
        available: true,
        reason: None,
    }];
    input.prior_keys = vec![routing::candidate_key(&configuration)];
    let decision = store.prepare_executor_decision(input).await.unwrap();
    let id = format!("journal-{profile}");
    let task_request = TaskRequest {
        request_key: decision.request.request_key.clone(),
        surface: "chat".into(),
        context_id: "invented-native-context".into(),
        promotion_id: "invented-fixture".into(),
        acknowledged_certificate_hash: "invented-certificate".into(),
        prompt: decision.request.prediction.task.prompt.clone(),
        hard_candidate_key: None,
        repository: None,
        entry: None,
        wave_mode: None,
    };
    let task = decision.request.prediction.task.clone();
    let mut binding = Binding {
        id: id.clone(),
        created_at: 1,
        context_hash: hash(&(&task, &task_request.repository)).unwrap(),
        request: task_request,
        certificate_hash: "invented-certificate".into(),
        task,
        decision,
        artifact_hash: String::new(),
        context_v2: None,
    };
    binding.artifact_hash = hash(&binding).unwrap();
    sqlx::query("INSERT INTO task_context_bindings(id,request_key,request_hash,binding_json,binding_hash) VALUES(?,?,?,?,?)").bind(&id).bind(&binding.request.request_key).bind(hash(&binding.request).unwrap()).bind(serde_json::to_string(&binding).unwrap()).bind(&binding.artifact_hash).execute(&store.pool).await.unwrap();
    let owner = OwnedSessionRequest {
        owner_id: format!("task:{id}"),
        provider_id: configuration.provider_id.clone(),
        account_id: configuration.account_id.clone().unwrap(),
        model_id: configuration.model_id.clone(),
        reasoning_effort: configuration.effort.clone(),
        fast_mode: configuration.fast_mode,
        cwd: "C:/invented-native".into(),
        title: "Invented native task".into(),
        profile: if profile == "native_text" {
            ExecutionProfile::NativeTextV1
        } else {
            ExecutionProfile::ProtectedRepositoryV1
        },
    };
    let record = SessionRecord {
        id: "native-session".into(),
        harness: configuration.provider_id.clone(),
        account_id: configuration.account_id.clone(),
        bridge_session_id: Some("invented-bridge-session".into()),
        cwd: owner.cwd.clone(),
        title: Some(owner.title.clone()),
        user_set_name: false,
        project_id: None,
        persona_id: None,
        model_id: Some(configuration.model_id.clone()),
        reasoning_effort: configuration.effort.clone(),
        fast_mode: configuration.fast_mode,
        legacy_model_id: None,
        hidden: false,
        created_at: "2026-01-01T00:00:00Z".into(),
        updated_at: "2026-01-01T00:00:00Z".into(),
        last_message_at: None,
        archived_at: None,
        message_count: 0,
        last_snippet: None,
        snapshot: None,
    };
    host.insert_owned_session_for_purpose(&record, &owner, "invented-native-policy-hash", "task")
        .await
        .unwrap();
    let session = Session {
        owned: OwnedSession {
            session_id: record.id.clone(),
            owner_id: owner.owner_id.clone(),
            policy_hash: "invented-native-policy-hash".into(),
            selection: ObservedSelection {
                model_id: record.model_id.clone(),
                reasoning_effort: record.reasoning_effort.clone(),
                fast_mode: record.fast_mode,
            },
            substitutions: vec![],
        },
        observed: configuration.clone(),
        context_hash: binding.context_hash.clone(),
    };
    sqlx::query(
        "INSERT INTO task_owned_sessions(binding_id,session_json,session_hash) VALUES(?,?,?)",
    )
    .bind(&id)
    .bind(serde_json::to_string(&session).unwrap())
    .bind(hash(&session).unwrap())
    .execute(&store.pool)
    .await
    .unwrap();
    let start = ReceiptStart {
        link: ExecutorLink {
            decision_key: binding.request.request_key.clone(),
            logical_run_id: binding.request.request_key.clone(),
        },
        session_id: record.id.clone(),
        host_run_id: "native-run".into(),
        message_id: "native-user".into(),
        bridge_generation: 1,
        provider_id: configuration.provider_id.clone(),
        account_id: configuration.account_id.clone(),
        started_at: "2026-01-01T00:00:00Z".into(),
        selection: ReportedSelection {
            model_id: record.model_id.clone(),
            model_name: None,
            effort: record.reasoning_effort.clone(),
            fast: record.fast_mode,
        },
    };
    host.reserve_dispatch(
        &ExecutionDispatch {
            request_key: start.link.decision_key.clone(),
            session_id: record.id.clone(),
            run_id: start.host_run_id.clone(),
            user_message_id: start.message_id.clone(),
            phase: "reserved".into(),
            event_cursor: 0,
            result: None,
            error: None,
        },
        "invented-prompt",
    )
    .await
    .unwrap();
    host.claim_executor_receipt(&start).await.unwrap();
    host.finish_executor_receipt(
        &start,
        &ReceiptFinish {
            finished_at: "2026-01-01T00:00:01Z".into(),
            status: "completed".into(),
            selection: start.selection.clone(),
            changes: vec![],
            changes_truncated: false,
        },
    )
    .await
    .unwrap();
    host.settle_task_dispatch(
        &start.link.decision_key,
        &record.id,
        Some(&serde_json::json!({"stopReason":"end_turn"})),
        None,
        Some("invented public output"),
        1000,
    )
    .await
    .unwrap();
    let receipt = host
        .executor_receipt(&start.link.decision_key)
        .await
        .unwrap()
        .unwrap();
    (store, host, receipt, configuration)
}

#[tokio::test]
async fn owned_terminal_journal_uses_native_profile_runtime_and_billing_and_deduplicates() {
    for profile in ["native_text", "protected_repository"] {
        let dir = crate::test_support::TempRoot::new();
        let (store, host, receipt, expected) = native_journal_fixture(&dir, profile).await;
        assert!(store
            .observe_application_executor(
                &receipt.start.link.decision_key,
                Observation {
                    phase: "terminal".into(),
                    session_id: Some(receipt.start.session_id.clone()),
                    run_id: Some(receipt.start.link.logical_run_id.clone()),
                    configuration: Some(expected.clone()),
                    outcome: Some("completed".into()),
                    reason: None
                }
            )
            .await
            .is_err());
        let record = store
            .observe_native_host_outcome(
                &host,
                &receipt.start.link.decision_key,
                receipt.start.session_id.clone(),
                receipt.start.link.logical_run_id.clone(),
                "completed".into(),
                Some(receipt.clone()),
            )
            .await
            .unwrap();
        let actual = record.observations[0]
            .observation
            .configuration
            .as_ref()
            .unwrap();
        assert_eq!(actual.execution_profile, profile);
        assert_eq!(actual.inventory_revision, expected.inventory_revision);
        assert_eq!(actual.billing_mode, expected.billing_mode);
        assert_eq!(actual.model_id, expected.model_id);
        assert_eq!(actual.account_id, expected.account_id);
        assert_eq!(actual.effort, expected.effort);
        assert_eq!(actual.fast_mode, expected.fast_mode);
        assert_eq!(record.observations[0].matches_selected, Some(true));
        assert_eq!(
            store
                .observe_native_host_outcome(
                    &host,
                    &receipt.start.link.decision_key,
                    receipt.start.session_id.clone(),
                    receipt.start.link.logical_run_id.clone(),
                    "completed".into(),
                    Some(receipt.clone())
                )
                .await
                .unwrap()
                .observations
                .len(),
            1
        );
        dir.close().await;
    }
}

#[tokio::test]
async fn owned_terminal_journal_refuses_acknowledgement_policy_and_outcome_mismatches() {
    let dir = crate::test_support::TempRoot::new();
    let (store, host, receipt, _) = native_journal_fixture(&dir, "native_text").await;
    for field in ["model", "effort", "fast", "account", "session", "run"] {
        let mut wrong = receipt.clone();
        match field {
            "model" => {
                wrong.finish.as_mut().unwrap().selection.model_id = Some("other-model".into())
            }
            "effort" => wrong.finish.as_mut().unwrap().selection.effort = None,
            "fast" => wrong.finish.as_mut().unwrap().selection.fast = Some(true),
            "account" => wrong.start.account_id = Some("other-account".into()),
            "session" => wrong.start.session_id = "other-session".into(),
            "run" => wrong.start.host_run_id = "other-run".into(),
            _ => unreachable!(),
        }
        assert!(store
            .observe_native_host_outcome(
                &host,
                &receipt.start.link.decision_key,
                receipt.start.session_id.clone(),
                receipt.start.link.logical_run_id.clone(),
                "completed".into(),
                Some(wrong)
            )
            .await
            .is_err());
    }
    assert!(store
        .observe_native_host_outcome(
            &host,
            &receipt.start.link.decision_key,
            receipt.start.session_id.clone(),
            receipt.start.link.logical_run_id.clone(),
            "cancelled".into(),
            Some(receipt.clone())
        )
        .await
        .is_err());
    let id = "journal-native_text";
    let binding = store.task_binding(id).await.unwrap();
    let session = store.task_session(&binding).await.unwrap().unwrap();
    for field in ["policy", "runtime", "billing"] {
        let mut changed = session.clone();
        match field {
            "policy" => changed.owned.policy_hash = "other-native-policy".into(),
            "runtime" => changed.observed.inventory_revision = Some("other-runtime".into()),
            "billing" => changed.observed.billing_mode = "unknown".into(),
            _ => unreachable!(),
        }
        sqlx::query(
            "UPDATE task_owned_sessions SET session_json=?,session_hash=? WHERE binding_id=?",
        )
        .bind(serde_json::to_string(&changed).unwrap())
        .bind(hash(&changed).unwrap())
        .bind(id)
        .execute(&store.pool)
        .await
        .unwrap();
        assert!(store
            .observe_native_host_outcome(
                &host,
                &receipt.start.link.decision_key,
                receipt.start.session_id.clone(),
                receipt.start.link.logical_run_id.clone(),
                "completed".into(),
                Some(receipt.clone())
            )
            .await
            .is_err());
    }
    sqlx::query("UPDATE task_owned_sessions SET session_hash='corrupted'")
        .execute(&store.pool)
        .await
        .unwrap();
    assert!(store
        .observe_native_host_outcome(
            &host,
            &receipt.start.link.decision_key,
            receipt.start.session_id.clone(),
            receipt.start.link.logical_run_id.clone(),
            "completed".into(),
            Some(receipt.clone())
        )
        .await
        .is_err());
    assert!(store
        .executor_decision(&receipt.start.link.decision_key)
        .await
        .unwrap()
        .unwrap()
        .observations
        .is_empty());
    dir.close().await;
}

#[test]
fn application_ids_resolve_to_native_keys_and_invalid_references_are_rejected() {
    let canonical = request();
    let mut input = ApplicationRequest {
        request_key: canonical.request_key.clone(),
        surface: canonical.surface.clone(),
        context_id: canonical.context_id.clone(),
        task: canonical.prediction.task.clone(),
        target_family: canonical.prediction.target_family.clone(),
        target_group: canonical.prediction.target_group.clone(),
        candidates: canonical.prediction.candidates.clone(),
        prior_ids: canonical
            .prediction
            .candidates
            .iter()
            .rev()
            .map(|row| row.configuration.id.clone())
            .collect(),
        hard_candidate_id: None,
        model_id: None,
        min_quality: canonical.prediction.min_quality,
    };
    let converted = Request::try_from(input.clone()).unwrap();
    assert_eq!(hash(&converted).unwrap(), hash(&canonical).unwrap());
    input.hard_candidate_id = Some(input.candidates[0].configuration.id.clone());
    assert_eq!(
        Request::try_from(input.clone())
            .unwrap()
            .prediction
            .hard_candidate_key,
        Some(routing::candidate_key(&input.candidates[0].configuration))
    );
    input.hard_candidate_id = Some("missing".into());
    assert_eq!(
        Request::try_from(input.clone()).unwrap_err().code,
        "validation"
    );
    input.hard_candidate_id = None;
    input.candidates[1].configuration.id = input.candidates[0].configuration.id.clone();
    assert_eq!(Request::try_from(input).unwrap_err().code, "validation");
}

#[tokio::test]
async fn unknown_reported_executor_stays_unknown_even_when_execution_completes() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let decision = store.prepare_executor_decision(request()).await.unwrap();
    let mut observation = started(&decision);
    observation.configuration = None;
    assert_eq!(
        store
            .observe_executor(&decision.request.request_key, observation.clone())
            .await
            .unwrap_err()
            .code,
        "validation"
    );
    observation.reason = Some("Provider configuration not reported".into());
    store
        .observe_executor(&decision.request.request_key, observation.clone())
        .await
        .unwrap();
    observation.phase = "terminal".into();
    observation.outcome = Some("completed".into());
    let record = store
        .observe_executor(&decision.request.request_key, observation)
        .await
        .unwrap();
    assert!(record
        .observations
        .iter()
        .all(|row| row.matches_selected.is_none() && row.observation.configuration.is_none()));
    directory.close().await;
}

#[tokio::test]
async fn both_surfaces_share_the_policy_and_research_never_overrides_the_prior() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let fit = fitted(&store).await;
    for surface in ["chat", "wave"] {
        let mut input = request();
        input.surface = surface.into();
        input.model_id = Some(fit.model.id.clone());
        let result = store.preview_executor_decision(input).await.unwrap();
        assert_eq!(result.chosen.as_ref().unwrap().model_id, "painter");
        assert_eq!(
            result.research_prediction.unwrap().chosen.unwrap().model_id,
            "parser"
        );
        assert_eq!(result.learned_status, "promotion_required");
        assert!(!result.learned_dispatch_allowed);
    }
    assert!(store
        .executor_decision("example-wave:step-0")
        .await
        .unwrap()
        .is_none());
    directory.close().await;
}

#[tokio::test]
async fn ordinary_sends_record_why_learned_selection_does_not_apply() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    for surface in ["chat", "wave"] {
        let mut input = request();
        input.surface = surface.into();
        input.request_key = format!("ordinary-{surface}");
        let preview = store
            .preview_executor_decision(input.clone())
            .await
            .unwrap();
        assert_eq!(preview.learned_status, ORDINARY_CONTEXT_UNCOVERED);
        let decision = store.prepare_executor_decision(input).await.unwrap();
        assert_eq!(decision.learned_status, ORDINARY_CONTEXT_UNCOVERED);
        assert_eq!(decision.source, "prior");
        assert!(!decision.learned_dispatch_allowed);
        // The persisted record carries the same status and verifies.
        let saved = store
            .executor_decision(&format!("ordinary-{surface}"))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(saved.decision.learned_status, ORDINARY_CONTEXT_UNCOVERED);
    }
    directory.close().await;
}

#[tokio::test]
async fn explicit_pins_and_unavailability_do_not_silently_substitute() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let mut input = request();
    input.prediction.hard_candidate_key = Some(routing::candidate_key(
        &input.prediction.candidates[0].configuration,
    ));
    let pinned = store
        .preview_executor_decision(input.clone())
        .await
        .unwrap();
    assert_eq!(pinned.chosen.unwrap().model_id, "parser");
    assert_eq!(pinned.source, "pin");
    input.prediction.candidates[0].available = false;
    let refused = store
        .preview_executor_decision(input.clone())
        .await
        .unwrap();
    assert!(refused.chosen.is_none());
    assert_eq!(refused.reason, "pinned_candidate_unavailable");
    input.prediction.hard_candidate_key = None;
    input.prediction.candidates[1].available = false;
    assert!(store
        .preview_executor_decision(input)
        .await
        .unwrap()
        .chosen
        .is_none());
    directory.close().await;
}

#[tokio::test]
async fn incomplete_fit_availability_uses_declared_prior_and_does_not_load_labels() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let mut input = request();
    input.model_id = Some("missing-model".into());
    let missing = store
        .preview_executor_decision(input.clone())
        .await
        .unwrap();
    assert_eq!(missing.learned_status, "model_unavailable");
    assert_eq!(missing.chosen.unwrap().model_id, "painter");
    let artifact = fitted(&store).await;
    input.model_id = Some(artifact.model.id.clone());
    sqlx::query("UPDATE selector_fits SET snapshot_json='{}' WHERE id=?")
        .bind(&artifact.model.id)
        .execute(&store.pool)
        .await
        .unwrap();
    assert!(store.selector_fit(&artifact.model.id).await.is_err());
    assert!(store
        .preview_executor_decision(input)
        .await
        .unwrap()
        .research_prediction
        .is_some());
    directory.close().await;
}

#[tokio::test]
async fn decisions_survive_restart_are_idempotent_and_reject_changed_inputs() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let input = request();
    let (a, b) = tokio::join!(
        store.prepare_executor_decision(input.clone()),
        store.prepare_executor_decision(input.clone())
    );
    let original = a.unwrap();
    assert_eq!(original.artifact_hash, b.unwrap().artifact_hash);
    store.pool.close().await;
    let reopened = Store::open(directory.path()).await.unwrap();
    directory.register(&reopened.pool);
    assert_eq!(
        reopened
            .prepare_executor_decision(input.clone())
            .await
            .unwrap()
            .artifact_hash,
        original.artifact_hash
    );
    let mut changed = input;
    changed.prediction.task.prompt += " changed";
    assert_eq!(
        reopened
            .prepare_executor_decision(changed)
            .await
            .unwrap_err()
            .code,
        "decision_conflict"
    );
    sqlx::query("UPDATE executor_decisions SET input_hash='changed'")
        .execute(&reopened.pool)
        .await
        .unwrap();
    assert_eq!(
        reopened
            .executor_decision(&original.request.request_key)
            .await
            .unwrap_err()
            .code,
        "invalid_decision"
    );
    directory.close().await;
}

#[tokio::test]
async fn observed_execution_is_immutable_and_mismatch_is_retained() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let decision = store.prepare_executor_decision(request()).await.unwrap();
    let key = &decision.request.request_key;
    let mut start = started(&decision);
    start.configuration = Some(
        decision.request.prediction.candidates[0]
            .configuration
            .clone(),
    );
    let result = store.observe_executor(key, start.clone()).await.unwrap();
    assert_eq!(result.observations[0].matches_selected, Some(false));
    assert_eq!(
        store
            .observe_executor(key, start.clone())
            .await
            .unwrap()
            .observations
            .len(),
        1
    );
    let mut finish = start.clone();
    finish.phase = "terminal".into();
    finish.outcome = Some("completed".into());
    let result = store.observe_executor(key, finish.clone()).await.unwrap();
    assert_eq!(result.observations.len(), 2);
    finish.outcome = Some("failed".into());
    assert_eq!(
        store.observe_executor(key, finish).await.unwrap_err().code,
        "observation_conflict"
    );
    let mut substituted = start;
    substituted.session_id = Some("another-session".into());
    assert_eq!(
        store
            .observe_executor(key, substituted)
            .await
            .unwrap_err()
            .code,
        "observation_conflict"
    );
    directory.close().await;
}

#[tokio::test]
async fn changed_runtime_is_an_observed_mismatch_even_for_the_same_model() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let decision = store.prepare_executor_decision(request()).await.unwrap();
    let mut observation = started(&decision);
    observation
        .configuration
        .as_mut()
        .unwrap()
        .inventory_revision = Some("different-runtime".into());
    let record = store
        .observe_executor(&decision.request.request_key, observation)
        .await
        .unwrap();
    assert_eq!(record.observations[0].matches_selected, Some(false));
    directory.close().await;
}

#[tokio::test]
async fn concurrent_start_and_cancel_cannot_record_a_start_after_a_prestart_cancel() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let decision = store.prepare_executor_decision(request()).await.unwrap();
    let cancelled = Observation {
        phase: "terminal".into(),
        session_id: None,
        run_id: None,
        configuration: None,
        outcome: Some("cancelled".into()),
        reason: None,
    };
    let (start, cancel) = tokio::join!(
        store.observe_executor(&decision.request.request_key, started(&decision)),
        store.observe_executor(&decision.request.request_key, cancelled),
    );
    assert_ne!(start.is_ok(), cancel.is_ok());
    let record = store
        .executor_decision(&decision.request.request_key)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(record.observations.len(), 1);
    directory.close().await;
}

#[tokio::test]
async fn cancellation_before_start_refuses_late_execution_and_success_needs_observation() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let decision = store.prepare_executor_decision(request()).await.unwrap();
    let key = &decision.request.request_key;
    let mut closed = Observation {
        phase: "terminal".into(),
        session_id: None,
        run_id: None,
        configuration: None,
        outcome: Some("completed".into()),
        reason: None,
    };
    assert_eq!(
        store
            .observe_executor(key, closed.clone())
            .await
            .unwrap_err()
            .code,
        "validation"
    );
    closed.outcome = Some("cancelled".into());
    store.observe_executor(key, closed).await.unwrap();
    assert_eq!(
        store
            .observe_executor(key, started(&decision))
            .await
            .unwrap_err()
            .code,
        "decision_terminal"
    );
    directory.close().await;
}

#[tokio::test]
async fn observation_tampering_and_hidden_input_fields_are_rejected() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let input = request();
    let mut wire = serde_json::to_value(&input).unwrap();
    wire["prediction"]["task"]["evaluator"] = serde_json::json!({"expected":"invented-answer"});
    assert!(serde_json::from_value::<Request>(wire).is_err());
    let mut invalid = input.clone();
    invalid.prior_keys.push("not-a-candidate".into());
    assert_eq!(
        store
            .prepare_executor_decision(invalid)
            .await
            .unwrap_err()
            .code,
        "validation"
    );
    let decision = store.prepare_executor_decision(input).await.unwrap();
    store
        .observe_executor(&decision.request.request_key, started(&decision))
        .await
        .unwrap();
    sqlx::query("UPDATE executor_observations SET artifact_hash='changed'")
        .execute(&store.pool)
        .await
        .unwrap();
    assert_eq!(
        store
            .executor_decision(&decision.request.request_key)
            .await
            .unwrap_err()
            .code,
        "invalid_decision"
    );
    directory.close().await;
}

#[tokio::test]
async fn host_receipt_reconciles_the_actual_executor_across_store_restart() {
    use crate::services::agent_host::{
        executor_receipts::{ExecutorLink, ReceiptFinish, ReceiptStart, ReportedSelection},
        store::SessionStore,
    };
    let dir = crate::test_support::TempRoot::new();
    let store = Store::open(&dir.path().join("bench")).await.unwrap();
    dir.register(&store.pool);
    let decision = store.prepare_executor_decision(request()).await.unwrap();
    let key = &decision.request.request_key;
    let host_path = dir.path().join("host.sqlite");
    let host = SessionStore::open(&host_path).await.unwrap();
    dir.register(host.pool());
    let start = ReceiptStart {
        link: ExecutorLink {
            decision_key: key.clone(),
            logical_run_id: "example-run".into(),
        },
        session_id: "example-session".into(),
        host_run_id: "separate-native-run".into(),
        message_id: "message".into(),
        bridge_generation: 4,
        provider_id: "actual-provider".into(),
        account_id: Some("actual-account".into()),
        started_at: "2026-01-01T00:00:00Z".into(),
        selection: ReportedSelection::default(),
    };
    host.claim_executor_receipt(&start).await.unwrap();
    // The renderer can recover the native claim before recording 'started'.
    let recovered = store
        .executor_decision(key)
        .await
        .unwrap()
        .unwrap()
        .with_host_execution(host.executor_receipt(key).await.unwrap())
        .unwrap();
    assert!(recovered.observations.is_empty());
    assert!(recovered.host_execution.unwrap().finish.is_none());
    let finish = ReceiptFinish {
        finished_at: "2026-01-01T00:00:01Z".into(),
        status: "completed".into(),
        selection: ReportedSelection {
            model_id: Some("actual-model".into()),
            effort: Some("high".into()),
            ..Default::default()
        },
        changes: vec![ReportedSelection::default()],
        changes_truncated: false,
    };
    host.finish_executor_receipt(&start, &finish).await.unwrap();
    drop(host);
    let host = SessionStore::open(&host_path).await.unwrap();
    dir.register(host.pool());
    let record = store
        .observe_native_host_outcome(
            &host,
            key,
            start.session_id.clone(),
            start.link.logical_run_id.clone(),
            "completed".into(),
            host.executor_receipt(key).await.unwrap(),
        )
        .await
        .unwrap();
    let observed = &record.observations[0];
    let actual = observed.observation.configuration.as_ref().unwrap();
    assert_eq!(actual.model_id, "actual-model");
    assert_eq!(actual.provider_id, "actual-provider");
    assert_eq!(actual.account_id.as_deref(), Some("actual-account"));
    assert_eq!(actual.effort.as_deref(), Some("high"));
    assert_eq!(actual.fast_mode, None);
    assert_eq!(actual.inventory_revision, None);
    assert_eq!(actual.execution_profile, "interactive_acp");
    assert_eq!(actual.billing_mode, "unknown");
    assert_eq!(observed.matches_selected, Some(false));
    assert_eq!(
        record.host_execution.unwrap().start.host_run_id,
        "separate-native-run"
    );
    assert_eq!(observed.observation.run_id.as_deref(), Some("example-run"));
    assert_eq!(
        store
            .observe_host_outcome(
                key,
                start.session_id.clone(),
                start.link.logical_run_id.clone(),
                "completed".into(),
                host.executor_receipt(key).await.unwrap()
            )
            .await
            .unwrap()
            .observations
            .len(),
        1
    );
    assert_eq!(
        store
            .observe_host_outcome(
                key,
                "unrelated-session".into(),
                "example-run".into(),
                "completed".into(),
                host.executor_receipt(key).await.unwrap()
            )
            .await
            .unwrap_err()
            .code,
        "observation_conflict"
    );
    let mut wrong = host.executor_receipt(key).await.unwrap().unwrap();
    wrong.start.link.logical_run_id = "other-run".into();
    assert_eq!(
        store
            .executor_decision(key)
            .await
            .unwrap()
            .unwrap()
            .with_host_execution(Some(wrong))
            .unwrap_err()
            .code,
        "observation_conflict"
    );
    dir.close().await;
}

#[tokio::test]
async fn absent_host_evidence_and_partial_configuration_never_confirm_selected_defaults() {
    let dir = crate::test_support::TempRoot::new();
    let store = Store::open(dir.path()).await.unwrap();
    dir.register(&store.pool);
    let decision = store.prepare_executor_decision(request()).await.unwrap();
    let key = &decision.request.request_key;
    let mut observation = started(&decision);
    observation.configuration.as_mut().unwrap().fast_mode = None;
    assert_eq!(
        store
            .observe_executor(key, observation)
            .await
            .unwrap()
            .observations[0]
            .matches_selected,
        None
    );
    let record = store
        .observe_host_outcome(
            key,
            "example-session".into(),
            "example-run".into(),
            "failed".into(),
            None,
        )
        .await
        .unwrap();
    let terminal = &record.observations[1];
    assert!(terminal.observation.configuration.is_none());
    assert!(terminal.matches_selected.is_none());
    assert!(record.host_execution.is_none());
    dir.close().await;
}

#[tokio::test]
async fn ordinary_inventory_beyond_research_bound_keeps_priors_pins_and_learned_matches() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    let fit = fitted(&store).await;
    for surface in ["chat", "wave"] {
        let mut input = ordinary_application_request(surface);
        let trained_choice = input.prediction.candidates[0].configuration.clone();
        let mut untrained = Vec::new();
        for index in 0..40 {
            let mut row = input.prediction.candidates[0].clone();
            row.configuration.id = format!("example-inventory-{index}");
            row.configuration.model_id = format!("example-untrained-{index}");
            untrained.push(row);
        }
        untrained.append(&mut input.prediction.candidates);
        input.prediction.candidates = untrained;
        input.prior_keys = input
            .prediction
            .candidates
            .iter()
            .map(|row| application_candidate_key(&row.configuration))
            .collect();
        let mut decision = store
            .preview_executor_decision(input.clone())
            .await
            .unwrap();
        assert_eq!(
            decision.chosen.as_ref().unwrap().model_id,
            "example-untrained-0"
        );
        apply_class_model(
            &mut decision,
            &fit.model,
            "verified-example-certificate",
            0.0,
            None,
        )
        .unwrap();
        assert_eq!(decision.source, "learned");
        assert_eq!(decision.chosen, Some(trained_choice));
        input.prediction.hard_candidate_key = Some(input.prior_keys[35].clone());
        let pinned = store
            .preview_ordinary_executor_decision(input.clone())
            .await
            .unwrap();
        assert_eq!(pinned.source, "pin");
        assert_eq!(
            pinned.chosen.as_ref().unwrap().model_id,
            "example-untrained-35"
        );
        input.surface = "benchmark".into();
        assert!(validate(&input).is_err());
        input.surface = surface.into();
        input.model_id = Some("example-research-model".into());
        assert!(validate(&input).is_err());
        input.model_id = None;
        input.prediction.task.prompt = "x".repeat(2 * 1024 * 1024);
        assert!(validate(&input).is_err());
    }
    directory.close().await;
}

/// A fit a version exclusion invalidated predicts for no new step, and an
/// invalidated saved decision is neither reused, committed again nor handed
/// to a provider. Both stay readable, and what already ran is still recorded.
#[tokio::test]
async fn invalidated_fits_and_saved_decisions_give_new_dispatch_nothing() {
    use crate::services::agent_host::executor_receipts::{ExecutorLink, ReportedSelection};
    use learned::tests::{artifact_index, exclude_artifact, restore_artifacts};
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    artifact_index(&store).await;
    let fit = fitted(&store).await;
    let excluded = |result: Result<Decision>| {
        assert_eq!(result.unwrap_err().code, Store::EXCLUDED_AUTHORITY);
    };

    let mut research = request();
    research.surface = "benchmark".into();
    research.request_key = "invented-workflow:step-0".into();
    research.model_id = Some(fit.model.id.clone());
    let saved = store
        .prepare_workflow_research_decision(research.clone(), "learned")
        .await
        .unwrap();
    assert!(saved.research_prediction.is_some());

    exclude_artifact(&store, "selector_fit", &fit.model.id).await;
    let mut next = research.clone();
    next.request_key = "invented-workflow:step-1".into();
    excluded(store.preview_executor_decision(next.clone()).await);
    excluded(
        store
            .prepare_workflow_research_decision(next.clone(), "learned")
            .await,
    );
    assert!(store
        .executor_decision(&next.request_key)
        .await
        .unwrap()
        .is_none());
    // The decision committed earlier is not itself invalidated by the fit.
    assert_eq!(
        store
            .prepare_workflow_research_decision(research.clone(), "learned")
            .await
            .unwrap()
            .artifact_hash,
        saved.artifact_hash
    );
    restore_artifacts(&store).await;

    let ordinary = store
        .prepare_ordinary_executor_decision(ordinary_application_request("chat"))
        .await
        .unwrap();
    let chosen = ordinary.chosen.clone().unwrap();
    let start = ReceiptStart {
        link: ExecutorLink {
            decision_key: ordinary.request.request_key.clone(),
            logical_run_id: "invented-logical-run".into(),
        },
        session_id: "invented-session".into(),
        host_run_id: "invented-host-run".into(),
        message_id: "invented-message".into(),
        bridge_generation: 1,
        provider_id: chosen.provider_id.clone(),
        account_id: chosen.account_id.clone(),
        started_at: "2026-01-01T00:00:00Z".into(),
        selection: ReportedSelection {
            model_id: Some(chosen.model_id.clone()),
            model_name: chosen.model_name.clone(),
            effort: chosen.effort.clone(),
            fast: chosen.fast_mode,
        },
    };
    // A persona choice needs no certificate and is handed over as it is.
    assert!(store
        .admit_ordinary_executor(&start)
        .await
        .unwrap()
        .is_none());

    exclude_artifact(&store, "executor_decision", &saved.request.request_key).await;
    exclude_artifact(&store, "executor_decision", &ordinary.request.request_key).await;
    excluded(
        store
            .prepare_workflow_research_decision(research.clone(), "learned")
            .await,
    );
    excluded(store.prepare_executor_decision(research).await);
    excluded(store.persist_executor_decision(saved.clone()).await);
    excluded(
        store
            .prepare_ordinary_executor_decision(ordinary.request.clone())
            .await,
    );
    assert_eq!(
        store
            .admit_ordinary_executor(&start)
            .await
            .unwrap_err()
            .code,
        Store::EXCLUDED_AUTHORITY
    );
    // Another key with the same inputs is a new decision, not this one.
    let mut fresh = ordinary.request.clone();
    fresh.request_key = "invented-chat:next-send".into();
    assert_eq!(
        store
            .prepare_ordinary_executor_decision(fresh)
            .await
            .unwrap()
            .chosen,
        ordinary.chosen
    );
    // History: the saved decisions read back, and an execution that already
    // started under one still records what it observed.
    assert_eq!(
        store
            .executor_decision(&saved.request.request_key)
            .await
            .unwrap()
            .unwrap()
            .decision
            .artifact_hash,
        saved.artifact_hash
    );
    let observed = store
        .observe_executor(&ordinary.request.request_key, started(&ordinary))
        .await
        .unwrap();
    assert_eq!(observed.observations.len(), 1);
    directory.close().await;
}
