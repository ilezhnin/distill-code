use super::*;
use crate::services::benchmarks::{analysis, runner, seeds, types::PoolRelease, BenchmarkService};
use crate::test_support::TempRoot;
use serde_json::json;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePool};

// Start with the actual preceding SQLx migration history and a published
// version in it. The second case has a new, independent live head.
async fn legacy() -> (TempRoot, ExclusionBatch) {
    let dir = TempRoot::new();
    let pool = SqlitePool::connect_with(
        SqliteConnectOptions::new()
            .filename(dir.path().join("benchmarks.db"))
            .create_if_missing(true)
            .foreign_keys(true),
    )
    .await
    .unwrap();
    dir.register(&pool);
    let mut previous = sqlx::migrate!("./migrations_benchmarks");
    previous
        .migrations
        .to_mut()
        .retain(|m| m.version <= 20261023000000);
    previous.run(&pool).await.unwrap();
    assert!(
        sqlx::query("SELECT version_id FROM benchmark_version_exclusions")
            .fetch_all(&pool)
            .await
            .is_err()
    );
    sqlx::raw_sql(
        "INSERT INTO benchmark_definitions(id,draft_json,revision,archived,archived_at)
         VALUES('one','{}',3,1,40),('two','{}',3,0,NULL);
         INSERT INTO catalog_seed_sets VALUES('work-classes-2026-10-05',1);",
    )
    .execute(&pool)
    .await
    .unwrap();
    let mut entries = Vec::new();
    for (definition, id, head, time) in [
        ("one", "archived", "archived", 10),
        ("two", "old", "replacement", 10),
        ("two", "replacement", "replacement", 20),
    ] {
        let mut draft = seeds::definitions().remove(0);
        draft.split = "train".into();
        draft.name = format!("Invented task {id}");
        let hash = fixtures::publish_blob(dir.path(), &draft).await.unwrap();
        sqlx::query(
            "INSERT INTO benchmark_versions(id,definition_id,content_hash,manifest_json,published_at)
             VALUES(?,?,?,?,?)",
        )
        .bind(id).bind(definition).bind(&hash).bind(serde_json::to_string(&draft).unwrap())
        .bind(time).execute(&pool).await.unwrap();
        if id != "replacement" {
            entries.push(Entry {
                version_id: id.into(),
                definition_id: definition.into(),
                expected_revision: 3,
                expected_head: head.into(),
                expected_archived: definition == "one",
                content_hash: hash,
                reason: format!("Invented scoring defect in {id}"),
            });
        }
    }
    sqlx::raw_sql(
        r#"INSERT INTO run_plans(id,request_key,state,revision,created_at,updated_at,request_json)
         VALUES('run','key','completed',1,1,2,'{}');
         INSERT INTO attempts(id,run_id,version_id,configuration_id,repetition,phase,data_json)
         VALUES('attempt','run','old','config',1,'terminal','{"score":1}');
         INSERT INTO usage_observations VALUES('usage','run','{"tokens":5}');"#,
    )
    .execute(&pool)
    .await
    .unwrap();
    pool.close().await;
    (
        dir,
        ExclusionBatch {
            id: "corrections".into(),
            action: Action::Exclude,
            entries,
        },
    )
}

async fn setup() -> (TempRoot, Store, OfflineExclusions, ExclusionBatch) {
    let (dir, batch) = legacy().await;
    let offline = OfflineExclusions::open(dir.path()).unwrap();
    let store = Store::open(dir.path()).await.unwrap();
    dir.register(&store.pool);
    sqlx::raw_sql(
        "INSERT INTO report_cache VALUES('board','{}'),('hidden','{}');
         INSERT INTO usage_ledger_cache VALUES(1,2,3,4,'[5]');",
    )
    .execute(&store.pool)
    .await
    .unwrap();
    (dir, store, offline, batch)
}

#[tokio::test]
async fn preview_preserves_the_unmigrated_database() {
    let (dir, batch) = legacy().await;
    let path = dir.path().join("benchmarks.db");
    let before = std::fs::read(&path).unwrap();
    let offline = OfflineExclusions::open(dir.path()).unwrap();
    assert!(!offline.preview(&batch).await.unwrap().already_applied);
    let mut stale = batch.clone();
    stale.entries[0].expected_revision += 1;
    assert!(offline.preview(&stale).await.is_err());
    let mut lift = batch.clone();
    lift.action = Action::Lift {
        original: batch.id.clone(),
    };
    assert!(offline.preview(&lift).await.is_err());
    assert!(
        std::fs::read(&path).unwrap() == before,
        "preview changed SQLite"
    );
    drop(offline);
    dir.close().await;
}

#[tokio::test]
async fn refused_apply_preserves_the_unmigrated_database() {
    let (dir, mut stale) = legacy().await;
    stale.entries[0].expected_revision += 1;
    let path = dir.path().join("benchmarks.db");
    let before = std::fs::read(&path).unwrap();
    let mut offline = OfflineExclusions::open(dir.path()).unwrap();
    assert_eq!(offline.apply(&stale).await.unwrap_err().code, "validation");
    assert!(
        std::fs::read(&path).unwrap() == before,
        "refused apply changed SQLite"
    );
    drop(offline);
    dir.close().await;
}

#[tokio::test]
async fn exact_retry_after_revision_bump_only_checks_the_journal() {
    let (dir, store, mut offline, batch) = setup().await;
    assert!(offline.apply(&batch).await.unwrap());
    sqlx::query("UPDATE benchmark_definitions SET revision=revision+1 WHERE id='two'")
        .execute(&store.pool)
        .await
        .unwrap();
    assert!(offline.preview(&batch).await.unwrap().already_applied);
    assert!(!offline.apply(&batch).await.unwrap());
    assert_eq!(counts(&store.pool).await, (1, 2, 2, 0));
    drop(offline);
    dir.close().await;
}

async fn counts(pool: &SqlitePool) -> (i64, i64, i64, i64) {
    sqlx::query_as(
        "SELECT (SELECT count(*) FROM benchmark_exclusion_batches),
                (SELECT count(*) FROM benchmark_version_exclusions),
                (SELECT count(*) FROM benchmark_events),
                (SELECT count(*) FROM report_cache)",
    )
    .fetch_one(pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn upgrade_preview_apply_and_retry_keep_physical_evidence() {
    let (dir, store, mut offline, mut batch) = setup().await;
    assert!(OfflineExclusions::open(dir.path()).is_err());
    let pool = store.pool.clone();
    assert!(store.excluded_version_ids().await.unwrap().is_empty());
    let preview = offline.preview(&batch).await.unwrap();
    assert!(!preview.already_applied);
    assert_eq!(
        preview.version_ids,
        BTreeSet::from(["archived".into(), "old".into()])
    );
    assert_eq!(counts(&pool).await, (0, 0, 0, 2));
    assert!(offline.apply(&batch).await.unwrap());
    assert_eq!(counts(&pool).await, (1, 2, 2, 0));
    let events = store.events_since(0).await.unwrap();
    assert!(events.iter().all(|e| e.kind == "version_excluded"));
    assert_eq!(
        events
            .iter()
            .map(|e| e.entity_id.clone())
            .collect::<BTreeSet<_>>(),
        preview.version_ids
    );
    sqlx::query("INSERT INTO report_cache VALUES('rebuilt','{}')")
        .execute(&pool)
        .await
        .unwrap();
    pool.close().await;
    drop(offline);

    let mut offline = OfflineExclusions::open(dir.path()).unwrap();
    let store = Store::open(dir.path()).await.unwrap();
    dir.register(&store.pool);
    let pool = store.pool.clone();
    assert_eq!(
        store.excluded_version_ids().await.unwrap(),
        preview.version_ids
    );
    batch.entries.reverse();
    assert!(offline.preview(&batch).await.unwrap().already_applied);
    assert!(!offline.apply(&batch).await.unwrap());
    batch.entries.pop();
    assert!(offline.apply(&batch).await.is_err());
    batch.id = "overlap".into();
    assert!(offline.apply(&batch).await.is_err());
    assert_eq!(counts(&pool).await, (1, 2, 2, 1));
    let kept: (String, String, String, String, i64) = sqlx::query_as(
        "SELECT version_id, data_json, (SELECT data_json FROM usage_observations),
         (SELECT runs_json FROM usage_ledger_cache), (SELECT count(*) FROM benchmark_versions)
         FROM attempts WHERE id='attempt'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(
        kept,
        (
            "old".into(),
            r#"{"score":1}"#.into(),
            r#"{"tokens":5}"#.into(),
            "[5]".into(),
            3
        )
    );
    assert!(sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(&pool)
        .await
        .unwrap()
        .is_empty());
    drop(offline);
    dir.close().await;
}

#[tokio::test]
async fn invalid_ambiguous_or_stale_batches_fail_closed() {
    let (dir, store, mut offline, batch) = setup().await;
    let pool = store.pool.clone();
    let mutations: &[fn(&mut ExclusionBatch)] = &[
        |b| b.id.clear(),
        |b| b.entries.clear(),
        |b| b.entries.push(b.entries[0].clone()),
        |b| b.entries[1].reason = "  ".into(),
        |b| b.entries[1].definition_id = "one".into(),
        |b| b.entries[1].expected_head = "old".into(),
        |b| b.entries[1].expected_archived = true,
        |b| b.entries[1].content_hash = "0".repeat(64),
        |b| b.entries[1].version_id = "missing".into(),
        |b| b.entries[0].expected_archived = false,
    ];
    for mutate in mutations {
        let mut bad = batch.clone();
        mutate(&mut bad);
        assert!(offline.preview(&bad).await.is_err());
        assert!(offline.apply(&bad).await.is_err());
    }
    offline.preview(&batch).await.unwrap();
    sqlx::query("UPDATE benchmark_definitions SET revision=4 WHERE id='two'")
        .execute(&pool)
        .await
        .unwrap();
    assert!(offline.apply(&batch).await.is_err());
    sqlx::raw_sql(
        "UPDATE benchmark_definitions SET revision=3,archived=0;
         UPDATE benchmark_versions SET published_at=10 WHERE id='replacement';",
    )
    .execute(&pool)
    .await
    .unwrap();
    let mut live = batch.clone();
    live.entries[0].expected_archived = false;
    live.entries.truncate(1);
    assert!(offline.apply(&live).await.is_err());
    let mut tied = batch.clone();
    tied.entries.remove(0);
    assert!(offline.apply(&tied).await.is_err());
    sqlx::query("UPDATE benchmark_versions SET published_at=20 WHERE id='replacement'")
        .execute(&pool)
        .await
        .unwrap();
    offline.preview(&tied).await.unwrap();
    tokio::fs::write(
        dir.path()
            .join("versions")
            .join(&tied.entries[0].content_hash)
            .join("manifest.json"),
        "changed",
    )
    .await
    .unwrap();
    assert_eq!(
        offline.apply(&tied).await.unwrap_err().code,
        "evidence_missing"
    );
    assert_eq!(counts(&pool).await, (0, 0, 0, 2));
    drop(offline);
    dir.close().await;
}

#[tokio::test]
async fn cache_failure_rolls_back_journal_events_and_reports_together() {
    let (dir, store, mut offline, batch) = setup().await;
    let pool = store.pool.clone();
    sqlx::query(
        "CREATE TRIGGER fail_clear AFTER DELETE ON report_cache
                BEGIN SELECT RAISE(ABORT,'injected cache failure'); END",
    )
    .execute(&pool)
    .await
    .unwrap();
    assert!(offline
        .apply(&batch)
        .await
        .unwrap_err()
        .message
        .contains("injected cache failure"));
    assert_eq!(counts(&pool).await, (0, 0, 0, 2));
    sqlx::query("DROP TRIGGER fail_clear")
        .execute(&pool)
        .await
        .unwrap();
    assert!(offline.apply(&batch).await.unwrap());
    drop(offline);
    dir.close().await;
}

#[tokio::test]
async fn lift_records_its_own_reason_and_cannot_undo_a_later_exclusion() {
    let (dir, store, mut offline, batch) = setup().await;
    let pool = store.pool.clone();
    offline.apply(&batch).await.unwrap();
    sqlx::query("INSERT INTO report_cache VALUES('rebuilt','{}')")
        .execute(&pool)
        .await
        .unwrap();
    let mut lift = batch.clone();
    lift.entries.truncate(1);
    lift.entries[0].reason = "Review overturned".into();
    lift.id = "reversal".into();
    lift.action = Action::Lift {
        original: "wrong".into(),
    };
    assert!(offline.apply(&lift).await.is_err());
    lift.action = Action::Lift {
        original: batch.id.clone(),
    };
    assert!(offline.apply(&lift).await.unwrap());
    assert!(!offline.apply(&lift).await.unwrap());
    assert_eq!(counts(&pool).await, (2, 2, 3, 0));
    assert_eq!(
        store.events_since(2).await.unwrap()[0].kind,
        "version_exclusion_lifted"
    );
    assert_eq!(
        store.excluded_version_ids().await.unwrap(),
        BTreeSet::from(["old".into()])
    );
    let audit: (String, String, String, String, i64, i64) = sqlx::query_as(
        "SELECT batch_id,reason,lift_batch_id,lift_reason,recorded_at,lifted_at
         FROM benchmark_version_exclusions WHERE version_id='archived'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(audit.0, batch.id);
    assert_eq!(audit.1, batch.entries[0].reason);
    assert_eq!(audit.2, lift.id);
    assert_eq!(audit.3, lift.entries[0].reason);
    assert!(audit.4 > 0 && audit.5 >= audit.4);
    assert!(offline.apply(&batch).await.is_err());
    let mut later = batch.clone();
    later.entries.truncate(1);
    later.id = "later".into();
    assert!(offline.apply(&later).await.unwrap());
    assert!(offline.apply(&lift).await.is_err());
    lift.id = "stale".into();
    assert!(offline.apply(&lift).await.is_err());
    assert_eq!(counts(&pool).await, (3, 3, 4, 0));
    drop(offline);
    dir.close().await;
}

#[tokio::test]
async fn cli_requires_an_explicit_store_and_does_not_recover_runs() {
    use std::ffi::OsString;
    let (dir, batch) = legacy().await;
    let path = dir.path().join("review batch.json");
    std::fs::write(&path, serde_json::to_vec(&batch).unwrap()).unwrap();
    let db = dir.path().join("benchmarks.db");
    let mut conn = SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(&db))
        .await
        .unwrap();
    sqlx::query("UPDATE run_plans SET state='running'")
        .execute(&mut conn)
        .await
        .unwrap();
    conn.close().await.unwrap();
    let before = std::fs::read(&db).unwrap();
    let mut args: [OsString; 5] = [
        "preview".into(),
        "--root".into(),
        dir.path().into(),
        "--batch".into(),
        path.into(),
    ];
    assert!(
        command(&[args[0].clone(), args[3].clone(), args[4].clone()])
            .await
            .is_err()
    );
    args[2] = "".into();
    assert!(command(&args).await.is_err());
    args[2] = dir.path().into();
    let result = command(&args).await.unwrap();
    assert_eq!(
        result,
        json!({"versionIds":["archived","old"], "alreadyApplied":false})
    );
    assert!(std::fs::read(&db).unwrap() == before);
    args[0] = "apply".into();
    assert_eq!(command(&args).await.unwrap()["applied"], true);
    assert_eq!(command(&args).await.unwrap()["alreadyApplied"], true);
    let store = Store::open(dir.path()).await.unwrap();
    dir.register(&store.pool);
    assert_eq!(store.run_state("run").await.unwrap(), "running");
    assert_eq!(counts(&store.pool).await, (1, 2, 2, 0));
    dir.close().await;
}

fn service(store: Store) -> BenchmarkService {
    BenchmarkService {
        store,
        backend: std::sync::Arc::new(runner::FakeBackend::default()),
        wake: Default::default(),
        active: Default::default(),
        queries: Default::default(),
        app: None,
    }
}

#[tokio::test]
async fn load_query_data_and_create_release_rebuild_the_cold_report_cache() {
    let (dir, store, mut offline, batch) = setup().await;
    let data = analysis::tests::dataset();
    let mut request = data.runs[0].request.clone();
    request.version_ids = vec!["old".into()];
    request.request_key = "key".into();
    let mut attempt = data.attempts[0].clone();
    attempt.run_id = "run".into();
    attempt.id = "attempt".into();
    attempt.version_id = "old".into();
    sqlx::query("UPDATE run_plans SET request_json=?")
        .bind(serde_json::to_string(&request).unwrap())
        .execute(&store.pool)
        .await
        .unwrap();
    sqlx::query("UPDATE attempts SET data_json=?")
        .bind(serde_json::to_string(&attempt).unwrap())
        .execute(&store.pool)
        .await
        .unwrap();
    sqlx::query("UPDATE benchmark_versions SET carries_from='old' WHERE id='replacement'")
        .execute(&store.pool)
        .await
        .unwrap();
    store
        .save_release(&PoolRelease {
            id: "frozen".into(),
            name: "first".into(),
            created_at: 15,
            version_ids: request.version_ids,
        })
        .await
        .unwrap();

    let before = service(store);
    let board = before.leaderboard(vec![]).await.unwrap();
    assert_eq!(board.cohort.unwrap().version_ids, ["replacement"]);
    assert_eq!(before.load_query_data().await.unwrap().attempts.len(), 1);
    assert!(before.create_release(None).await.is_err());
    before.store.write_reports().await.unwrap();
    assert_eq!(counts(&before.store.pool).await.3, 3);
    before.store.pool.close().await;
    drop(before);

    assert!(offline.apply(&batch).await.unwrap());
    drop(offline);
    let after = service(Store::open(dir.path()).await.unwrap());
    dir.register(&after.store.pool);
    assert!(after.stored_leaderboard(&[]).await.unwrap().is_none());
    let data = after.load_query_data().await.unwrap();
    assert_eq!(
        data.excluded_version_ids,
        BTreeSet::from(["archived".into(), "old".into()])
    );
    assert!(data.runs[0].request.version_ids.is_empty());
    assert!(data.runs[0].attempts.is_empty() && data.attempts.is_empty());
    assert_eq!(
        after.store.run("run").await.unwrap().attempts[0].version_id,
        "old"
    );
    assert!(after.leaderboard(vec![]).await.unwrap().cohort.is_none());
    let release = after.create_release(None).await.unwrap();
    assert_eq!(release.version_ids, ["replacement"]);
    assert!(after.create_release(None).await.is_err());
    let rebuilt = after.leaderboard(vec![]).await.unwrap();
    assert_eq!(rebuilt.cohort.unwrap().version_ids, ["replacement"]);
    assert!(rebuilt.rows.is_empty());
    after.store.write_reports().await.unwrap();
    after.store.pool.close().await;
    drop(after);
    let reopened = service(Store::open(dir.path()).await.unwrap());
    dir.register(&reopened.store.pool);
    let stored = reopened.stored_leaderboard(&[]).await.unwrap().unwrap();
    assert_eq!(stored.cohort.unwrap().version_ids, ["replacement"]);
    assert!(stored.rows.is_empty());
    dir.close().await;
}

async fn blocked(pool: &SqlitePool) -> Vec<String> {
    sqlx::query_scalar(
        "SELECT artifact_kind || '/' || artifact_id FROM benchmark_excluded_artifacts ORDER BY 1",
    )
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn insert_fits(pool: &SqlitePool, fits: &[(&str, &str, &str)]) {
    // Keep the real fit wire format, shrinking each example to the one
    // physical repetition needed to distinguish the dependency paths.
    let data = learned::tests::data();
    let mut fit = learned::fit(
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
    fit.snapshot.examples.truncate(1);
    for &(id, version, attempt) in fits {
        fit.model.id = id.into();
        fit.snapshot.request.version_ids = vec![version.into()];
        let example = &mut fit.snapshot.examples[0];
        example.version_id = version.into();
        for target in &mut example.targets {
            target.evidence = json!({"outcomes":[{"attemptId":attempt}]});
        }
        let snapshot = serde_json::to_string(&fit.snapshot).unwrap();
        fit.model.snapshot_hash = fixtures::hash(snapshot.as_bytes());
        sqlx::query("INSERT INTO selector_fits VALUES(?,1,'debug',?,?)")
            .bind(id)
            .bind(serde_json::to_string(&fit.model).unwrap())
            .bind(snapshot)
            .execute(pool)
            .await
            .unwrap();
    }
}

#[tokio::test]
async fn unrelated_second_batch_preserves_direct_evidence_after_a_carry_break() {
    let (dir, store, mut offline, mut first) = setup().await;
    let pool = &store.pool;
    sqlx::raw_sql(
        "INSERT INTO benchmark_versions(id,definition_id,content_hash,manifest_json,published_at)
         VALUES('origin','two','h','{}',1);
         UPDATE benchmark_versions SET carries_from='origin' WHERE id='old';
         UPDATE benchmark_versions SET carries_from='old' WHERE id='replacement';
         INSERT INTO attempts(id,run_id,version_id,configuration_id,repetition,phase,data_json)
         VALUES('early','run','origin','config',1,'terminal','{}'),
               ('late','run','replacement','config',1,'terminal','{}');",
    )
    .execute(pool)
    .await
    .unwrap();
    let second = ExclusionBatch {
        id: "unrelated".into(),
        action: Action::Exclude,
        entries: vec![first.entries.remove(0)],
    };
    insert_fits(
        pool,
        &[
            ("before", "origin", "early"),
            ("crossing", "replacement", "early"),
        ],
    )
    .await;
    assert!(offline.apply(&first).await.unwrap());
    insert_fits(pool, &[("clean", "replacement", "late")]).await;
    let expected = ["selector_fit/before", "selector_fit/crossing"];
    assert_eq!(blocked(pool).await, expected);
    assert!(offline.apply(&second).await.unwrap());
    assert_eq!(blocked(pool).await, expected);
    drop(offline);
    dir.close().await;
}

#[tokio::test]
async fn exclude_and_partial_lifts_recompute_all_artifact_dependencies() {
    let (dir, store, mut offline, batch) = setup().await;
    let pool = &store.pool;
    sqlx::raw_sql(
        "UPDATE benchmark_versions SET carries_from='old' WHERE id='replacement';
         INSERT INTO attempts(id,run_id,version_id,configuration_id,repetition,phase,data_json)
         VALUES('direct','run','archived','config',1,'terminal','{}'),
               ('fresh','run','replacement','config',1,'terminal','{}');
         INSERT INTO selector_qualifications
         (id,request_key,request_hash,version_id,content_hash,manifest_hash,evaluator_revision,
          created_at,phase,status,record_json,record_hash)
         VALUES ('q','key','hash','replacement','h','h','r',0,'terminal','attested','{}','h');",
    )
    .execute(pool)
    .await
    .unwrap();
    insert_fits(
        pool,
        &[
            ("base", "archived", "direct"),
            ("step", "replacement", "fresh"),
            ("inherited", "replacement", "attempt"),
            ("unknown", "archived", "missing"),
            ("mismatch", "archived", "attempt"),
        ],
    )
    .await;
    let report = json!({"modelId":"base","qualificationIds":["q"],"cases":[{
        "versionId":"replacement","group":"g","learnedKey":"l","aggregateKey":"a",
        "usedFallback":false,"cells":[{"candidateKey":"l","runId":"run","quality":1.0,"utility":1.0,
        "repeats":[{"attemptId":"attempt","repetition":1,"scoredAt":1,"quality":1.0,"evaluationsHash":"h"}]}]
    }]});
    sqlx::query(
        "INSERT INTO selector_certifications VALUES('evaluation','debug','base','h',1,?,'h')",
    )
    .bind(report.to_string())
    .execute(pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO selector_previews VALUES('held','base','debug',1,?)")
        .bind(report.to_string())
        .execute(pool)
        .await
        .unwrap();
    let plan = json!({"id":"comparison","createdAt":1,"modelSnapshotHash":"h",
        "request":{"requestKey":"key","modelId":"base","versionIds":["archived"],
            "candidates":[],"personaPriorIds":[],"minQuality":0.5,"repetitions":1,"timeoutSeconds":60,"maxExecutions":4},
        "cases":[{"versionId":"archived","contentHash":"c","manifestHash":"h","family":"f","group":"g",
            "evaluatorRevision":"r","steps":2}],
        "policies":[{"modelId":"base","mode":"learned","candidates":[],"priorIds":[],"minQuality":0.5,
            "classModelIds":{"second":"inherited"}}],"cells":[],"orderAlgorithm":"test","aggregateRecipe":"test",
        "evaluation":learned::report::ReportProtocol::new(Default::default())});
    serde_json::from_value::<workflow_campaign::Plan>(plan.clone()).unwrap();
    sqlx::query(
        "INSERT INTO workflow_campaigns
        (id,request_key,request_hash,plan_hash,created_at,plan_json,state)
        VALUES('comparison','c','h','h',1,?,'completed')",
    )
    .bind(plan.to_string())
    .execute(pool)
    .await
    .unwrap();
    for model in ["base", "step", "inherited"] {
        let decision = json!({"request":{"modelId":null},"source":"research_learned","reason":"research",
            "researchPrediction":{"modelId":model},"learnedDispatchAllowed":false});
        sqlx::query("INSERT INTO executor_decisions VALUES(?,'h',1,?)")
            .bind(model)
            .bind(decision.to_string())
            .execute(pool)
            .await
            .unwrap();
    }
    assert!(offline.apply(&batch).await.unwrap());
    let all = blocked(pool).await;
    assert_eq!(all.len(), 9);
    let mut lift = batch.clone();
    lift.action = Action::Lift {
        original: batch.id.clone(),
    };
    lift.id = "restore-first".into();
    lift.entries.truncate(1);
    assert!(offline.apply(&lift).await.unwrap());
    assert_eq!(
        blocked(pool).await,
        [
            "executor_decision/inherited",
            "selector_certification/evaluation",
            "selector_fit/inherited",
            "selector_fit/mismatch",
            "selector_fit/unknown",
            "selector_preview/held",
            "workflow_campaign/comparison",
        ]
    );
    lift.entries = vec![batch.entries[1].clone()];
    lift.id = "restore-last".into();
    assert!(offline.apply(&lift).await.unwrap());
    assert!(blocked(pool).await.is_empty());
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM selector_fits")
            .fetch_one(pool)
            .await
            .unwrap(),
        5
    );
    drop(offline);
    dir.close().await;
}
