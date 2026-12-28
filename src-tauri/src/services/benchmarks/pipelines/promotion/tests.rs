use super::*;
use crate::services::benchmarks::{
    runner::{ExecutionBackend, JudgeStop},
    seeds::definitions as seed_definitions,
    BenchmarkService,
};
use futures_util::future::BoxFuture;
use std::sync::Arc;
use tokio::sync::watch;

struct NoProvider;
impl ExecutionBackend for NoProvider {
    fn unsupported(&self, _: &Configuration, _: &BenchmarkDraft) -> Option<String> {
        None
    }
    fn inventory<'a>(
        &'a self,
        _: &'a str,
        _: Option<&'a str>,
        _: bool,
    ) -> BoxFuture<'a, Result<Vec<InventoryModel>>> {
        Box::pin(async { panic!("Qualification must not discover providers") })
    }
    fn execute<'a>(
        &'a self,
        _: &'a Store,
        _: Attempt,
        _: BenchmarkVersion,
        _: u32,
        _: watch::Receiver<bool>,
    ) -> BoxFuture<'a, Result<Attempt>> {
        Box::pin(async { panic!("Qualification must not invoke providers") })
    }
    fn judge<'a>(
        &'a self,
        _: &'a Store,
        _: Attempt,
        _: &'a BenchmarkVersion,
        _: JudgeStop,
    ) -> BoxFuture<'a, Result<Attempt>> {
        Box::pin(async { panic!("Qualification must not invoke judges") })
    }
}
async fn fixture(
    root: &crate::test_support::TempRoot,
) -> (BenchmarkService, qualification::Request) {
    let store = Store::open(root.path()).await.unwrap();
    root.register(&store.pool);
    let mut draft = seed_definitions().remove(0);
    draft.split = "train".into();
    draft.task_family = "invented-control-boundary".into();
    draft.evaluator = Evaluator {
        kind: "exact".into(),
        expected: "ok".into(),
        known_good: "ok".into(),
        known_bad: "wrong".into(),
        rubric: String::new(),
        revision: "invented-v1".into(),
    };
    let definition = store.save_draft(None, None, draft).await.unwrap();
    let version = store
        .publish(&definition.id, definition.draft_revision)
        .await
        .unwrap();
    let request = qualification::Request {
        rubric: None,
        request_key: "panel-one".into(),
        version_id: version.id,
        content_hash: version.content_hash,
        evaluator_revision: "invented-v1".into(),
        reviewer: "fixture operator".into(),
        contract_review: "Invented exact text contract".into(),
        alternative_review: "Whitespace is explicitly immaterial".into(),
        family_review: "Independent fixture; no empirical claim".into(),
        exposure_review: "Development fixture only".into(),
        requirements: vec![qualification::Requirement {
            id: "value".into(),
            statement: "Return the required value".into(),
            positive_controls: vec!["a".into(), "b".into()],
            negative_controls: vec!["c".into(), "d".into()],
        }],
        controls: [
            ("a", "ok", "pass"),
            ("b", " ok ", "pass"),
            ("c", "wrong", "fail"),
            ("d", "missing", "fail"),
        ]
        .into_iter()
        .map(|(id, output, expected)| qualification::Control {
            id: id.into(),
            output: output.into(),
            expected: expected.into(),
            rationale: "Explicit invented outcome".into(),
        })
        .collect(),
    };
    (
        BenchmarkService {
            store,
            backend: Arc::new(NoProvider),
            wake: Default::default(),
            active: Default::default(),
            queries: Default::default(),
            app: None,
        },
        request,
    )
}
#[tokio::test]
async fn failed_first_qualification_is_durable_and_cannot_be_replaced() {
    let dir = crate::test_support::TempRoot::new();
    let (service, mut request) = fixture(&dir).await;
    request.controls[2].output = "ok\n".into();
    let failed = service.qualify_version(request.clone()).await.unwrap();
    assert_eq!(failed.status, "failed");
    assert_eq!(failed.controls.len(), 3);
    assert!(failed.failure.is_some());
    let retry = service.qualify_version(request.clone()).await.unwrap();
    assert_eq!(hash(&retry).unwrap(), hash(&failed).unwrap());
    let reopened = Store::open(dir.path()).await.unwrap();
    dir.register(&reopened.pool);
    assert_eq!(
        hash(&reopened.qualification(&failed.id).await.unwrap()).unwrap(),
        hash(&failed).unwrap()
    );
    request.request_key = "different-key".into();
    request.controls[2].output = "wrong".into();
    assert!(service.qualify_version(request).await.is_err());
    dir.close().await;
}
#[tokio::test]
async fn qualifications_keep_request_identity_and_revocation() {
    let dir = crate::test_support::TempRoot::new();
    let (service, request) = fixture(&dir).await;
    let record = service.qualify_version(request.clone()).await.unwrap();
    assert_eq!(record.status, "controls_verified_review_attested");
    let mut changed = request;
    changed.contract_review = "Changed review".into();
    assert!(service.qualify_version(changed).await.is_err());
    service
        .store
        .revoke_qualification(&record.id, "Control invalidated")
        .await
        .unwrap();
    let binding = service
        .store
        .qualification_bindings(&record.request.version_id)
        .await
        .unwrap()
        .remove(0);
    assert!(binding.revoked_at.is_some());
    dir.close().await;
}

use crate::services::benchmarks::learned::certify::{self, ClassEvaluation};
use crate::services::benchmarks::learned::tests::{
    artifact_index, exclude_artifact, exclude_version, lift_version_exclusion, restore_artifacts,
};
use crate::services::benchmarks::workflow_campaign;

/// What the invented certificates below stand on: the fixture's qualified
/// version, a saved fit and the contract of that version.
struct Evidence {
    bindings: Vec<qualification::Binding>,
    fit: learned::FitArtifact,
    contract: Contract,
}

async fn evidence(service: &BenchmarkService, request: qualification::Request) -> Evidence {
    let store = &service.store;
    artifact_index(store).await;
    let record = service.qualify_version(request).await.unwrap();
    assert_eq!(record.status, "controls_verified_review_attested");
    let data = learned::tests::data();
    let fit = learned::fit(
        &data,
        learned::FitRequest {
            work_class_id: "debug".into(),
            version_ids: data.versions.iter().map(|v| v.id.clone()).collect(),
            configurations: data.runs[0].request.configurations.clone(),
            cutoff_at: 10,
            weights: Default::default(),
            runtime_match: None,
        },
    )
    .unwrap();
    store.save_selector_fit(&fit).await.unwrap();
    let version = store.version(&record.request.version_id).await.unwrap();
    Evidence {
        bindings: store
            .qualification_bindings(&record.request.version_id)
            .await
            .unwrap(),
        fit,
        contract: Contract::from_task(&learned::PublicTask::from(&version.manifest)),
    }
}

fn passed() -> acceptance::Assessment {
    acceptance::Assessment {
        rule: certify::rule(),
        groups: 8,
        observed_quality: 1.0,
        comparisons: vec![],
        passed: true,
        reasons: vec![],
        limitations: vec![],
    }
}

/// The class certificate of a passing held-out look, written directly: the
/// invented look judged nothing.
async fn class_certificate(store: &Store, evidence: &Evidence) -> (Certificate, ClassEvaluation) {
    let model = &evidence.fit.model;
    let mut evaluation = ClassEvaluation {
        id: String::new(),
        work_class_id: evidence.contract.work_class_id.clone(),
        created_at: 30,
        recipe: certify::RECIPE.into(),
        fit_recipe: model.recipe.clone(),
        model_id: model.id.clone(),
        model_snapshot_hash: model.snapshot_hash.clone(),
        look: 1,
        persona_order: vec![],
        persona_keys: vec![],
        pool_keys: vec![],
        aggregate_keys: vec![],
        excluded_providers: vec![],
        candidates: vec![],
        cases: vec![],
        unqualified_cases: 0,
        ungraded_cells: 0,
        snapshot_hash: "invented-look".into(),
        assessment: Some(passed()),
        status: "certified".into(),
        limitations: vec![],
        qualification_ids: evidence.bindings.iter().map(|b| b.id.clone()).collect(),
        certificate_id: None,
        artifact_hash: String::new(),
    };
    evaluation.id = hash(&evaluation).unwrap();
    let certificate = held_out_certificate(
        &evaluation,
        model,
        evidence.bindings.clone(),
        evidence.contract.clone(),
    )
    .unwrap();
    evaluation.certificate_id = Some(certificate.id.clone());
    evaluation.artifact_hash = hash(&evaluation).unwrap();
    sqlx::query("INSERT INTO selector_certifications(id,work_class_id,model_id,snapshot_hash,created_at,data_json,artifact_hash) VALUES(?,?,?,?,?,?,?)")
        .bind(&evaluation.id).bind(&evaluation.work_class_id).bind(&evaluation.model_id)
        .bind(&evaluation.snapshot_hash).bind(evaluation.created_at)
        .bind(serde_json::to_string(&evaluation).unwrap()).bind(&evaluation.artifact_hash)
        .execute(&store.pool).await.unwrap();
    sqlx::query("INSERT INTO selector_class_certificates(id,evaluation_id,created_at,artifact_json,artifact_hash) VALUES(?,?,?,?,?)")
        .bind(&certificate.id).bind(&evaluation.id).bind(certificate.created_at)
        .bind(serde_json::to_string(&certificate).unwrap()).bind(&certificate.artifact_hash)
        .execute(&store.pool).await.unwrap();
    (certificate, evaluation)
}

/// A completed frozen campaign without cells over the fixture's version and
/// fit and, when `certified`, the certificate it issued.
async fn campaign(
    store: &Store,
    id: &str,
    created_at: i64,
    evidence: &Evidence,
    certified: bool,
) -> Option<Certificate> {
    let model = &evidence.fit.model;
    let plan = workflow_campaign::Plan {
        id: id.into(),
        created_at,
        request: workflow_campaign::Request {
            execution_limits: None,
            parallelism: None,
            account_slots: None,
            request_key: format!("invented-{id}"),
            model_id: model.id.clone(),
            version_ids: evidence
                .bindings
                .iter()
                .map(|b| b.version_id.clone())
                .collect(),
            candidates: vec![],
            persona_prior_ids: vec![],
            min_quality: 0.5,
            repetitions: 1,
            timeout_seconds: 60,
            max_executions: 1,
            class_model_ids: Default::default(),
        },
        model_snapshot_hash: model.snapshot_hash.clone(),
        cases: vec![],
        policies: vec![],
        cells: vec![],
        order_algorithm: "sha256-campaign-cell-v1".into(),
        aggregate_recipe: "invented".into(),
        evaluation: learned::report::ReportProtocol::new(model.weights),
        class_snapshot_hashes: Default::default(),
        supersedes: vec![],
    };
    let plan_hash = hash(&plan).unwrap();
    sqlx::query("INSERT INTO workflow_campaigns(id,request_key,request_hash,plan_hash,created_at,plan_json,state) VALUES(?,?,?,?,?,?,'completed')")
        .bind(id).bind(&plan.request.request_key).bind(hash(&plan.request).unwrap())
        .bind(&plan_hash).bind(created_at).bind(serde_json::to_string(&plan).unwrap())
        .execute(&store.pool).await.unwrap();
    if !certified {
        return None;
    }
    let mut certificate = Certificate {
        id: String::new(),
        created_at,
        model_id: model.id.clone(),
        model_snapshot_hash: model.snapshot_hash.clone(),
        campaign_id: id.into(),
        campaign_plan_hash: plan_hash,
        report_hash: "invented-report".into(),
        rule_hash: "invented-rule".into(),
        contract: evidence.contract.clone(),
        assessment: passed(),
        qualifications: evidence.bindings.clone(),
        prior_keys: vec![],
        min_prediction_quality: 0.5,
        artifact_hash: String::new(),
        native_inventory: None,
        trajectory: None,
        source: None,
        pool_keys: None,
    };
    certificate.id = hash(&certificate).unwrap();
    certificate.artifact_hash = hash(&certificate).unwrap();
    sqlx::query("INSERT INTO selector_promotions(id,campaign_id,created_at,artifact_json,artifact_hash) VALUES(?,?,?,?,?)")
        .bind(&certificate.id).bind(id).bind(created_at)
        .bind(serde_json::to_string(&certificate).unwrap()).bind(&certificate.artifact_hash)
        .execute(&store.pool).await.unwrap();
    Some(certificate)
}

async fn withdrawn_by_exclusion(store: &Store, certificate: &Certificate) {
    let refused = store
        .require_active_promotion(&certificate.id)
        .await
        .unwrap_err();
    assert_eq!(refused.code, "invalid_promotion");
    assert!(
        refused.message.contains("Invented defect"),
        "{}",
        refused.message
    );
    // The certificate itself stays readable and is not revoked.
    assert!(store
        .promotion(&certificate.id)
        .await
        .unwrap()
        .revoked_at
        .is_none());
}

#[tokio::test]
async fn an_invalidated_look_fit_or_version_withdraws_a_class_certificate() {
    let dir = crate::test_support::TempRoot::new();
    let (service, request) = fixture(&dir).await;
    let store = &service.store;
    let evidence = evidence(&service, request).await;
    let (certificate, evaluation) = class_certificate(store, &evidence).await;
    let class = certificate.contract.work_class_id.clone();
    let active = || async {
        store
            .class_certificate(&class)
            .await
            .unwrap()
            .map(|(active, _)| active.id)
    };
    assert_eq!(active().await.as_ref(), Some(&certificate.id));

    // A campaign of the same name is not this certificate's evidence.
    exclude_artifact(store, "workflow_campaign", &evaluation.id).await;
    assert_eq!(active().await.as_ref(), Some(&certificate.id));
    for (kind, id) in [
        ("selector_certification", &evaluation.id),
        ("selector_fit", &certificate.model_id),
    ] {
        restore_artifacts(store).await;
        exclude_artifact(store, kind, id).await;
        withdrawn_by_exclusion(store, &certificate).await;
        // The class returns to its own order; the look stays readable.
        assert_eq!(active().await, None);
        assert_eq!(
            store.class_evaluation(&evaluation.id).await.unwrap().status,
            "certified"
        );
    }
    restore_artifacts(store).await;
    assert_eq!(active().await.as_ref(), Some(&certificate.id));

    let version_id = &certificate.qualifications[0].version_id;
    exclude_version(store, version_id).await;
    withdrawn_by_exclusion(store, &certificate).await;
    assert_eq!(active().await, None);
    lift_version_exclusion(store, version_id).await;
    assert_eq!(active().await.as_ref(), Some(&certificate.id));

    // A store that cannot answer is an error, never a silent fallback.
    sqlx::query("ALTER TABLE benchmark_excluded_artifacts RENAME TO moved_artifact_index")
        .execute(&store.pool)
        .await
        .unwrap();
    assert_eq!(
        store.class_certificate(&class).await.unwrap_err().code,
        "storage_unavailable"
    );
    dir.close().await;
}

#[tokio::test]
async fn a_class_falls_back_only_to_an_older_certificate_that_is_still_eligible() {
    let dir = crate::test_support::TempRoot::new();
    let (service, request) = fixture(&dir).await;
    let store = &service.store;
    let evidence = evidence(&service, request).await;
    let older = campaign(store, "older-campaign", 10, &evidence, true)
        .await
        .unwrap();
    let newer = campaign(store, "newer-campaign", 20, &evidence, true)
        .await
        .unwrap();
    let class = newer.contract.work_class_id.clone();
    let active = || async {
        store
            .class_certificate(&class)
            .await
            .unwrap()
            .map(|(active, _)| active.id)
    };
    assert_eq!(active().await.as_ref(), Some(&newer.id));

    exclude_artifact(store, "workflow_campaign", "newer-campaign").await;
    withdrawn_by_exclusion(store, &newer).await;
    assert_eq!(active().await.as_ref(), Some(&older.id));
    exclude_artifact(store, "workflow_campaign", "older-campaign").await;
    assert_eq!(active().await, None);

    // The fit and the qualified version are shared: either withdraws both.
    restore_artifacts(store).await;
    exclude_artifact(store, "selector_fit", &newer.model_id).await;
    withdrawn_by_exclusion(store, &newer).await;
    withdrawn_by_exclusion(store, &older).await;
    assert_eq!(active().await, None);
    restore_artifacts(store).await;
    exclude_version(store, &newer.qualifications[0].version_id).await;
    withdrawn_by_exclusion(store, &newer).await;
    withdrawn_by_exclusion(store, &older).await;
    assert_eq!(active().await, None);
    dir.close().await;
}

#[tokio::test]
async fn invalidated_campaigns_models_and_versions_take_no_new_comparison_rule_report_or_certificate(
) {
    let dir = crate::test_support::TempRoot::new();
    let (service, request) = fixture(&dir).await;
    let store = &service.store;
    let evidence = evidence(&service, request).await;
    let version_id = evidence.bindings[0].version_id.clone();
    let fit_id = evidence.fit.model.id.clone();
    campaign(store, "open-campaign", 10, &evidence, false).await;
    let issued = campaign(store, "issued-campaign", 20, &evidence, true)
        .await
        .unwrap();

    let mut contract = evidence.contract.clone();
    contract.execution_profile = "native_text".into();
    contract.permissions = Permissions {
        tools: vec![],
        network: false,
        context: "clean".into(),
    };
    contract.limits = Limits {
        timeout_seconds: 60,
        max_turns: 1,
        max_artifact_bytes: 1024,
    };
    contract.entry_present = true;
    contract.budget_recipe = None;
    contract.repository_recipe = None;
    let registration = Registration {
        request_key: "invented-rule".into(),
        campaign_id: "open-campaign".into(),
        operator: "fixture operator".into(),
        rule: certify::rule(),
        contract,
        qualification_ids: evidence.bindings.iter().map(|b| b.id.clone()).collect(),
        trajectory: None,
    };
    let mut versions = vec![version_id.clone()];
    versions.extend((0..7).map(|index| format!("invented-version-{index}")));
    let comparison = workflow_campaign::Request {
        execution_limits: None,
        parallelism: None,
        account_slots: None,
        request_key: "invented-comparison".into(),
        model_id: fit_id.clone(),
        version_ids: versions,
        candidates: vec![],
        persona_prior_ids: vec![],
        min_quality: 0.5,
        repetitions: 1,
        timeout_seconds: 60,
        max_executions: 100,
        class_model_ids: Default::default(),
    };
    let mut mixed = comparison.clone();
    mixed.request_key = "invented-mixed-comparison".into();
    mixed.class_model_ids = [
        ("debug".to_owned(), fit_id.clone()),
        ("review".to_owned(), "invented-step-model".to_owned()),
    ]
    .into();

    // Each new authority fails for its own reason while nothing is excluded.
    let codes = || {
        let (registration, comparison) = (registration.clone(), comparison.clone());
        let service = &service;
        async move {
            [
                service
                    .store
                    .promote_selector("open-campaign")
                    .await
                    .unwrap_err()
                    .code,
                service
                    .store
                    .register_promotion_rule(registration)
                    .await
                    .unwrap_err()
                    .code,
                service
                    .freeze_workflow_campaign(comparison)
                    .await
                    .unwrap_err()
                    .code,
            ]
        }
    };
    assert!(codes()
        .await
        .iter()
        .all(|code| code.as_str() != Store::EXCLUDED_AUTHORITY));

    let excluded = [Store::EXCLUDED_AUTHORITY; 3].map(str::to_owned);
    exclude_artifact(store, "selector_fit", &fit_id).await;
    assert_eq!(codes().await, excluded);
    assert_eq!(
        store
            .workflow_campaign_report("open-campaign")
            .await
            .unwrap_err()
            .code,
        Store::EXCLUDED_AUTHORITY
    );
    restore_artifacts(store).await;
    exclude_version(store, &version_id).await;
    assert_eq!(codes().await, excluded);
    lift_version_exclusion(store, &version_id).await;

    // An invalidated step model refuses a mixed comparison of clean versions.
    exclude_artifact(store, "selector_fit", "invented-step-model").await;
    assert_eq!(
        service
            .freeze_workflow_campaign(mixed.clone())
            .await
            .unwrap_err()
            .code,
        Store::EXCLUDED_AUTHORITY
    );
    assert_ne!(codes().await[2], Store::EXCLUDED_AUTHORITY);
    restore_artifacts(store).await;

    // An invalidated campaign takes no rule, report or certificate; another
    // comparison of the same clean inputs is not affected.
    exclude_artifact(store, "workflow_campaign", "open-campaign").await;
    exclude_artifact(store, "workflow_campaign", "issued-campaign").await;
    let refused = codes().await;
    assert_eq!(refused[..2], excluded[..2]);
    assert_ne!(refused[2], Store::EXCLUDED_AUTHORITY);
    assert_eq!(
        store
            .workflow_campaign_report("open-campaign")
            .await
            .unwrap_err()
            .code,
        Store::EXCLUDED_AUTHORITY
    );

    // History stays readable: the frozen plan, the issued certificate and a
    // report sealed before the exclusion.
    assert_eq!(
        store
            .workflow_campaign("open-campaign")
            .await
            .unwrap()
            .state,
        "completed"
    );
    assert_eq!(
        store
            .promote_selector("issued-campaign")
            .await
            .unwrap()
            .certificate
            .id,
        issued.id
    );
    let sealed = store.workflow_campaign("issued-campaign").await.unwrap();
    let mut report = workflow_campaign::report::Report {
        campaign_id: sealed.plan.id.clone(),
        plan_hash: sealed.plan_hash.clone(),
        artifact_hash: String::new(),
        created_at: 25,
        protocol: sealed.plan.evaluation.clone(),
        trace_hashes: vec![],
        cases: vec![],
        policies: vec![],
        groups: 0,
        dispatch_allowed: false,
        limitations: vec![],
        supersedes: vec![],
        judging: vec![],
        timing: vec![],
    };
    report.artifact_hash = hash(&report).unwrap();
    sqlx::query(
        "INSERT INTO workflow_campaign_reports(campaign_id,report_json,report_hash) VALUES(?,?,?)",
    )
    .bind(&report.campaign_id)
    .bind(serde_json::to_string(&report).unwrap())
    .bind(&report.artifact_hash)
    .execute(&store.pool)
    .await
    .unwrap();
    assert_eq!(
        store
            .workflow_campaign_report("issued-campaign")
            .await
            .unwrap()
            .artifact_hash,
        report.artifact_hash
    );
    dir.close().await;
}
