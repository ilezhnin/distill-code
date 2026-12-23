//! A republication the operator asked to keep its measured answers: the new
//! version carries the old one's cells and evaluates their saved answers
//! again, locally, beside the evaluations already on record.
use super::super::tests::{request, setup};
use super::*;
use std::sync::atomic::Ordering;

async fn finished(s: &Arc<BenchmarkService>, run_id: &str) -> BenchmarkRun {
    for _ in 0..12 {
        s.tick().await.unwrap();
        let run = s.store.run(run_id).await.unwrap();
        if run.state == "completed" {
            return run;
        }
    }
    panic!("run {run_id} did not complete");
}

#[tokio::test]
async fn a_carrying_republication_evaluates_saved_answers_again_without_a_model() {
    let (dir, s, backend) = setup().await;
    let mut req = request(&s).await;
    req.repetitions = super::super::super::analysis::REQUIRED_REPETITIONS;
    req.max_executions = super::super::super::analysis::REQUIRED_REPETITIONS;
    let run = s.start_run(req).await.unwrap();
    let run = finished(&s, &run.id).await;
    let answers = run.attempts.len() as u32;
    assert!(answers > 0);
    assert!(run
        .attempts
        .iter()
        .all(|attempt| attempt.outcome.as_deref() == Some("pass")));
    let calls = backend.calls.load(Ordering::SeqCst);
    let first = s.store.version(&run.request.version_ids[0]).await.unwrap();

    // The same task under an evaluator that expects another answer.
    let mut changed = first.manifest.clone();
    assert_eq!(first.manifest.evaluator.kind, "json");
    changed.evaluator.expected = json!({"invented": "another answer"}).to_string();
    changed.evaluator.known_good = changed.evaluator.expected.clone();
    changed.evaluator.known_bad = "null".into();
    changed.evaluator.revision = "invented-revision-2".into();
    let second = s.republish_evaluator(changed.clone()).await.unwrap();
    assert_eq!(second.carries_from.as_deref(), Some(first.id.as_str()));
    assert_eq!(second.definition_id, first.definition_id);

    // Publishing evaluated nothing: the answers wait for the operator.
    let waiting = s.carry_status(&second.id).await.unwrap();
    assert_eq!(
        (waiting.total, waiting.evaluated, waiting.running),
        (answers, 0, false)
    );
    // The activity strip shows the answers left, so the work is never
    // invisible, and stops showing them once all are evaluated.
    assert_eq!(
        s.carry_activity().await.unwrap(),
        vec![CarryActivity {
            definition_id: first.definition_id.clone(),
            name: changed.name.clone(),
            status: waiting,
        }]
    );
    let done = s.evaluate_carried(&second.id).await.unwrap();
    assert_eq!((done.total, done.evaluated), (answers, answers));
    assert_eq!((done.running, done.last_error), (false, None));
    assert!(s.carry_activity().await.unwrap().is_empty());
    assert_eq!(backend.calls.load(Ordering::SeqCst), calls);
    for attempt in &run.attempts {
        let saved = s.store.attempt(&attempt.id).await.unwrap();
        // Where it ran, with what was recorded, and the new verdict beside it.
        assert_eq!(saved.version_id, first.id);
        assert_eq!(saved.evaluations.len(), 2);
        assert_eq!(
            saved.evaluations[0].evaluator_revision,
            first.manifest.evaluator.revision
        );
        assert_eq!(saved.evaluations[0].verdict, "pass");
        assert_eq!(
            saved.evaluations[1].evaluator_revision,
            "invented-revision-2"
        );
        assert_eq!(saved.evaluations[1].verdict, "fail");
        assert_eq!(
            saved.evaluations[1].details.as_ref().unwrap()["carriedTo"],
            second.id
        );
        assert_eq!(saved.outcome.as_deref(), Some("fail"));
    }
    // The boards read them as the carrying version's cells.
    let data = s.query_data().await.unwrap();
    let report = super::super::super::analysis::leaderboard(&data, &ResultQuery::default());
    assert!(report
        .rows
        .iter()
        .any(|row| row.scored_version_ids.contains(&second.id)));

    // Asked again, nothing is left to evaluate.
    let again = s.evaluate_carried(&second.id).await.unwrap();
    assert_eq!((again.total, again.evaluated), (answers, answers));
    let id = &run.attempts[0].id;
    assert_eq!(s.store.attempt(id).await.unwrap().evaluations.len(), 2);
    // "Evaluate again" on a carried answer asks the carrying evaluator.
    let rescored = s.rescore(id).await.unwrap();
    assert_eq!(rescored.evaluations.len(), 3);
    assert_eq!(
        rescored.evaluations[2].evaluator_revision,
        "invented-revision-2"
    );
    assert_eq!(backend.calls.load(Ordering::SeqCst), calls);

    // A draft that changes the task keeps nothing and replaces no draft.
    let mut reworded = changed;
    reworded.prompt.push_str(" Answer in one line.");
    reworded.evaluator.revision = "invented-revision-3".into();
    assert_eq!(
        s.republish_evaluator(reworded).await.unwrap_err().code,
        "validation"
    );
    let definition = s.store.definition(&first.definition_id).await.unwrap();
    assert_eq!(definition.draft, second.manifest);
    assert_eq!(definition.versions.len(), 2);
    // Only a version that carries answers evaluates them.
    assert_eq!(
        s.evaluate_carried(&first.id).await.unwrap_err().code,
        "validation"
    );
    dir.close().await;
}

/// A run that holds a version an evaluator-only republication carries goes
/// on: its remaining turns are the same task, evaluated with the carrying
/// version's check (11-16: three paused runs held the six suite-writing
/// tests republished for share scoring). An ordinary republication still
/// retires the version for the run.
#[tokio::test]
async fn a_run_resumes_on_a_version_a_republication_only_carries() {
    let (dir, s, _backend) = setup().await;
    let mut req = request(&s).await;
    req.repetitions = super::super::super::analysis::REQUIRED_REPETITIONS;
    req.max_executions = super::super::super::analysis::REQUIRED_REPETITIONS;
    let run = s.start_run(req).await.unwrap();
    s.store.set_run_state(&run.id, "paused").await.unwrap();
    let first = s.store.version(&run.request.version_ids[0]).await.unwrap();
    let mut changed = first.manifest.clone();
    changed.evaluator.expected = json!({"invented": "another answer"}).to_string();
    changed.evaluator.known_good = changed.evaluator.expected.clone();
    changed.evaluator.known_bad = "null".into();
    changed.evaluator.revision = "invented-revision-2".into();
    let second = s.republish_evaluator(changed).await.unwrap();
    assert_eq!(second.carries_from.as_deref(), Some(first.id.as_str()));
    assert!(s
        .store
        .require_current_versions(&run.request.version_ids)
        .await
        .is_err());
    s.store
        .require_continuable_versions(&run.request.version_ids)
        .await
        .unwrap();
    let resumed = s.control(&run.id, "resume").await.unwrap();
    assert_eq!(resumed.state, "running");
    // Catch-up names the current version. Its repetitions are already queued
    // under the original version, so extending resumes those same attempts.
    s.store.set_run_state(&run.id, "paused").await.unwrap();
    let extended = s.extend_run(&run.id, &[second.id], &[]).await.unwrap();
    assert_eq!(extended.state, "running");
    assert_eq!(extended.request.version_ids, run.request.version_ids);
    assert_eq!(extended.attempts.len(), run.attempts.len());
    assert!(extended
        .attempts
        .iter()
        .zip(&run.attempts)
        .all(|(after, before)| after.id == before.id));
    dir.close().await;
}

#[tokio::test]
async fn a_run_that_measured_both_versions_never_combines_their_repetitions() {
    use crate::services::benchmarks::analysis;
    let (dir, s, _) = setup().await;
    let mut req = request(&s).await;
    req.repetitions = analysis::REQUIRED_REPETITIONS;
    req.max_executions = req.repetitions;
    let run = s.start_run(req).await.unwrap();
    let mut run = finished(&s, &run.id).await;
    let first = s.store.version(&run.request.version_ids[0]).await.unwrap();
    let mut changed = first.manifest.clone();
    changed.evaluator.revision = "invented-revision-2".into();
    changed.evaluator.expected = json!({"invented":"another answer"}).to_string();
    changed.evaluator.known_good = changed.evaluator.expected.clone();
    changed.evaluator.known_bad = "null".into();
    let second = s.republish_evaluator(changed).await.unwrap();
    // Older plans could add the successor while still holding its predecessor.
    run.request.version_ids.push(second.id.clone());
    s.store
        .set_run_request(&run.id, &run.request)
        .await
        .unwrap();
    let cutoff = second.published_at + 1;
    let mut added = Vec::new();
    for old in &run.attempts {
        let mut new = old.clone();
        new.version_id = second.id.clone();
        new.id = uuid::Uuid::new_v4().to_string();
        new.started_at = Some(cutoff + 1);
        new.finished_at = Some(cutoff + 2);
        s.store.insert_attempt(&new).await.unwrap();
        added.push(new.id);
        let data = s.load_query_data().await.unwrap();
        let report = analysis::leaderboard(&data, &ResultQuery::default());
        let row = &report.models[0].row;
        assert_eq!(row.result_attempt_ids.len(), added.len());
        assert!(row.result_attempt_ids.iter().all(|id| added.contains(id)));
        assert_eq!(row.suite_complete, u32::from(added.len() == 3));
        let runs = data.runs.iter().map(|r| (r.id.as_str(), r)).collect();
        let attempts = data.attempts.iter().collect::<Vec<_>>();
        let exported = analysis::latest_cell_attempts(&attempts, &runs, None);
        assert_eq!(exported.len(), added.len());
        assert!(exported.iter().all(|a| added.contains(&a.id)));
        let past = analysis::leaderboard(
            &data,
            &ResultQuery {
                as_of: Some(cutoff),
                ..Default::default()
            },
        );
        assert_eq!(past.models[0].row.result_attempt_ids.len(), 3);
        if added.len() < 3 {
            assert!(row.fully_tested_at.is_some());
            assert_eq!(row.fully_tested_at, past.models[0].row.fully_tested_at);
            assert_eq!(row.status, "preliminary");
        }
        assert_eq!(
            data.runs[0].request.version_ids,
            std::slice::from_ref(&second.id)
        );
    }
    assert_eq!(s.store.run(&run.id).await.unwrap().attempts.len(), 6);
    dir.close().await;
}

/// A publication that meets another writer waits for it: it reads the test's
/// versions before it writes the new one, and SQLite refuses at once to
/// upgrade a read another connection's write has overtaken (11-16: one of
/// six suite republications failed with "database is locked" while the
/// answers of the one before it were evaluated in the background).
#[tokio::test]
async fn a_publication_waits_for_a_concurrent_write_instead_of_failing() {
    let (dir, s, _backend) = setup().await;
    let req = request(&s).await;
    let first = s.store.version(&req.version_ids[0]).await.unwrap();
    let mut changed = first.manifest.clone();
    changed.evaluator.expected = json!({"invented": "another answer"}).to_string();
    changed.evaluator.known_good = changed.evaluator.expected.clone();
    changed.evaluator.known_bad = "null".into();
    changed.evaluator.revision = "invented-revision-2".into();
    let definition = s.store.definition(&first.definition_id).await.unwrap();
    let saved = s
        .store
        .save_draft(
            Some(&first.definition_id),
            Some(definition.draft_revision),
            changed,
        )
        .await
        .unwrap();

    let mut writer = s.store.pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
    sqlx::query("INSERT INTO benchmark_events(entity_id,kind,created_at) VALUES(?,?,?)")
        .bind("invented-writer")
        .bind("concurrent_write")
        .bind(0_i64)
        .execute(&mut *writer)
        .await
        .unwrap();
    let publishing = tokio::spawn({
        let s = s.clone();
        let id = first.definition_id.clone();
        async move { s.store.publish_carrying(&id, saved.draft_revision).await }
    });
    // Long enough for the publication to read what it checks.
    tokio::time::sleep(Duration::from_millis(500)).await;
    writer.commit().await.unwrap();
    let second = publishing.await.unwrap().unwrap();
    assert_eq!(second.carries_from.as_deref(), Some(first.id.as_str()));
    dir.close().await;
}

#[tokio::test]
async fn repository_carried_version_tracks_saved_patches_in_activity_and_status() {
    let (dir, s, _backend) = setup().await;
    let req = request(&s).await;
    let run = s.start_run(req).await.unwrap();
    let template = run.attempts[0].clone();

    let mut v1_manifest = s
        .store
        .version(&template.version_id)
        .await
        .unwrap()
        .manifest;
    v1_manifest.name = "Invented repository carry test".into();
    v1_manifest.task_family = "invented-repo-carry".into();
    v1_manifest.execution_profile = "protected_repository".into();
    v1_manifest.evaluator.kind = "repository".into();
    v1_manifest.evaluator.revision = "repo-v1".into();
    v1_manifest.evaluator.expected = r#"{"command":["python3","check.py"],"files":[]}"#.into();
    v1_manifest.facets.difficulty = Some("hard".into());
    let def = s
        .store
        .save_draft(None, None, v1_manifest.clone())
        .await
        .unwrap();

    let mut v2_manifest = v1_manifest.clone();
    v2_manifest.evaluator.revision = "repo-v2".into();
    v2_manifest.evaluator.expected = r#"{"command":["python3","check_v2.py"],"files":[]}"#.into();
    let v1_id = "invented-repo-v1";
    let v2_id = "invented-repo-v2";
    let t = now();
    sqlx::query(
        "INSERT INTO benchmark_versions(id,definition_id,content_hash,manifest_json,published_at,carries_from) VALUES(?,?,?,?,?,?)",
    )
    .bind(v1_id)
    .bind(&def.id)
    .bind("hash-repo-v1")
    .bind(serde_json::to_string(&v1_manifest).unwrap())
    .bind(t)
    .bind(Option::<String>::None)
    .execute(&s.store.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO benchmark_versions(id,definition_id,content_hash,manifest_json,published_at,carries_from) VALUES(?,?,?,?,?,?)",
    )
    .bind(v2_id)
    .bind(&def.id)
    .bind("hash-repo-v2")
    .bind(serde_json::to_string(&v2_manifest).unwrap())
    .bind(t + 1)
    .bind(Some(v1_id))
    .execute(&s.store.pool)
    .await
    .unwrap();

    let mut saved = template;
    saved.version_id = v1_id.into();
    saved.phase = "terminal".into();
    saved.outcome = Some("fail".into());
    saved.output = Some("diff --git a/planner.py b/planner.py\n".into());
    saved.evaluations = vec![Evaluation {
        id: "eval-v1".into(),
        evaluator_revision: "repo-v1".into(),
        verdict: "fail".into(),
        score: Some(0.0),
        reason: "old checker failure".into(),
        created_at: t,
        provenance: "objective".into(),
        artifacts: vec![],
        details: None,
        judge: None,
        usage: None,
    }];
    s.store.save_attempt(&saved).await.unwrap();
    sqlx::query("UPDATE attempts SET version_id=? WHERE id=?")
        .bind(v1_id)
        .bind(&saved.id)
        .execute(&s.store.pool)
        .await
        .unwrap();

    assert_eq!(s.carrying_version(v2_id).await.unwrap().id, v2_id);
    s.store
        .require_continuable_versions(&[v1_id.into()])
        .await
        .unwrap();
    let status = s.carry_status(v2_id).await.unwrap();
    assert_eq!(
        (status.total, status.evaluated, status.running),
        (1, 0, false)
    );
    assert_eq!(
        s.carry_activity().await.unwrap(),
        vec![CarryActivity {
            definition_id: def.id.clone(),
            name: v2_manifest.name.clone(),
            status,
        }]
    );

    saved.outcome = Some("pass".into());
    saved.evaluations.push(Evaluation {
        id: "eval-v2".into(),
        evaluator_revision: "repo-v2".into(),
        verdict: "pass".into(),
        score: Some(1.0),
        reason: "new checker pass".into(),
        created_at: t + 2,
        provenance: "objective".into(),
        artifacts: vec![],
        details: Some(json!({"carriedTo": v2_id})),
        judge: None,
        usage: None,
    });
    s.store.save_attempt(&saved).await.unwrap();

    let after = s.carry_status(v2_id).await.unwrap();
    assert_eq!((after.total, after.evaluated, after.running), (1, 1, false));
    assert!(s.carry_activity().await.unwrap().is_empty());

    // A non-evaluated fail attempt (provider refusal / policy violation, empty
    // evaluations) is excluded from carried re-evaluation so its refusal is
    // never overwritten with no_answer.
    let mut unevaluated = s.store.attempt(&saved.id).await.unwrap();
    unevaluated.outcome = Some("fail".into());
    unevaluated.evaluations.clear();
    unevaluated.output = Some(String::new());
    s.store.save_attempt(&unevaluated).await.unwrap();
    let skipped = s.carry_status(v2_id).await.unwrap();
    assert_eq!((skipped.total, skipped.evaluated), (0, 0));

    // A superseded carried version (v2 replaced by v3) refuses to write back
    // into saved attempts so a slow v2 carry can never overwrite v3's verdict.
    let mut v3_manifest = v2_manifest.clone();
    v3_manifest.evaluator.revision = "repo-v3".into();
    v3_manifest.evaluator.expected = r#"{"command":["python3","check_v3.py"],"files":[]}"#.into();
    let v3_id = "invented-repo-v3";
    sqlx::query(
        "INSERT INTO benchmark_versions(id,definition_id,content_hash,manifest_json,published_at,carries_from) VALUES(?,?,?,?,?,?)",
    )
    .bind(v3_id)
    .bind(&def.id)
    .bind("hash-repo-v3")
    .bind(serde_json::to_string(&v3_manifest).unwrap())
    .bind(t + 3)
    .bind(Some(v2_id))
    .execute(&s.store.pool)
    .await
    .unwrap();
    let v2 = s.store.version(v2_id).await.unwrap();
    assert_eq!(
        s.evaluate_carried_answer(&v2, &saved.id)
            .await
            .unwrap_err()
            .code,
        "version_retired"
    );

    // Candidate limit errors during carried evaluation settle as a 0-score
    // fail evaluation (preserving as_of history and future carryability)
    // recognized by evaluated_by and scoring.
    let limit_eval = super::super::super::service::candidate_limit_evaluation(
        &v3_manifest,
        BenchmarkError::new(CANDIDATE_LIMIT, "memory ceiling"),
    );
    assert_eq!(limit_eval.verdict, "fail");
    assert_eq!(limit_eval.score, Some(0.0));
    assert_eq!(
        limit_eval.details.as_ref().unwrap()["candidateLimit"],
        json!(true)
    );
    assert!(super::super::super::service::evaluated_by(
        std::slice::from_ref(&limit_eval),
        "repo-v3"
    ));
    dir.close().await;
}

#[tokio::test]
async fn recovery_evaluates_interrupted_attempt_with_carrying_version() {
    let (dir, s, _backend) = setup().await;
    let mut req = request(&s).await;
    req.repetitions = 1;
    req.max_executions = 1;
    let run = s.start_run(req).await.unwrap();
    let first = s.store.version(&run.request.version_ids[0]).await.unwrap();
    let next_answer = json!({"invented": "recovered on carrying evaluator"}).to_string();

    let mut interrupted = run.attempts[0].clone();
    interrupted.phase = "interrupted".into();
    interrupted.outcome = Some("completed".into());
    interrupted.output = Some(next_answer.clone());
    interrupted.started_at = Some(now());
    interrupted.finished_at = Some(now());
    interrupted.evidence_hash = Some(
        fixtures::seal(&s.store.root, &interrupted, &json!({}))
            .await
            .unwrap(),
    );
    s.store.save_attempt(&interrupted).await.unwrap();

    let mut changed = first.manifest.clone();
    changed.evaluator.expected = next_answer.clone();
    changed.evaluator.known_good = next_answer;
    changed.evaluator.known_bad = "null".into();
    changed.evaluator.revision = "invented-recovery-v2".into();
    let second = s.republish_evaluator(changed).await.unwrap();
    assert_eq!(second.carries_from.as_deref(), Some(first.id.as_str()));

    for _ in 0..20 {
        s.tick().await.unwrap();
        let current = s.store.attempt(&interrupted.id).await.unwrap();
        if current.phase == "terminal" {
            assert_eq!(current.outcome.as_deref(), Some("pass"));
            assert_eq!(
                current.evaluations.last().unwrap().evaluator_revision,
                "invented-recovery-v2"
            );
            dir.close().await;
            return;
        }
    }
    panic!("interrupted attempt did not settle during recovery");
}
