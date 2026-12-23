use super::*;
use crate::test_support::TempRoot;
use std::fs;

async fn fixture() -> (TempRoot, Service) {
    let dir = TempRoot::new();
    let store = SessionStore::open(&dir.path().join("sessions/host.db"))
        .await
        .unwrap();
    dir.register(&store.pool);
    for id in ["chat", "child", "worker", "revision", "other", "owned"] {
        sqlx::query("INSERT INTO sessions(id,harness,cwd,created_at,updated_at) VALUES (?,'test','project','now','now')")
            .bind(id).execute(&store.pool).await.unwrap();
    }
    let service = Service::new(dir.path(), store).unwrap();
    (dir, service)
}

fn confirm(generation: &str) -> Value {
    json!({"sessionId":"chat","generation":generation,"confirmed":true,"consumersIdle":true})
}

async fn release(service: &Service, params: Value) -> Value {
    service.release(None, params).await.unwrap()
}

async fn archive(service: &Service) {
    service.store.set_archived("chat", true).await.unwrap();
}

#[tokio::test]
async fn sessions_keep_separate_prompt_blocks_and_stale_confirmation_cannot_touch_reopened_chat() {
    let (dir, s) = fixture().await;
    let (a, b) = tokio::join!(s.admit("chat", None), s.admit("other", None));
    let a = a.unwrap().unwrap();
    let b = b.unwrap().unwrap();
    assert_ne!(a.path, b.path);
    assert_eq!(a.path, s.admit("chat", None).await.unwrap().unwrap().path);
    assert!(a.block()["text"]
        .as_str()
        .unwrap()
        .contains(a.path.to_str().unwrap()));
    assert_eq!(a.block()["annotations"]["audience"], json!(["assistant"]));
    assert!(!a.block()["text"]
        .as_str()
        .unwrap()
        .contains(b.path.to_str().unwrap()));
    fs::write(a.path.join("temp"), b"123").unwrap();
    fs::write(b.path.join("keep"), b"456").unwrap();
    let request = confirm(&a.generation);
    assert_ne!(release(&s, request.clone()).await["status"], "completed");
    archive(&s).await;
    assert_ne!(release(&s, request.clone()).await["status"], "completed");
    let old = a.path.clone();
    drop(a);
    let result = release(&s, request.clone()).await;
    assert_eq!(result["status"], "completed", "{result}");
    assert_eq!(result["files"], 1);
    assert_eq!(result["bytes"], 3);
    assert!(!old.exists());
    s.store.set_archived("chat", false).await.unwrap();
    let new = s.admit("chat", None).await.unwrap().unwrap();
    assert_ne!(old, new.path);
    assert_eq!(release(&s, request).await["files"], 0);
    assert!(new.path.exists() && b.path.join("keep").exists());
    drop((new, b, s));
    dir.close().await;
}

#[tokio::test]
async fn refuses_unbound_executor_owned_session_and_untrusted_input() {
    let (dir, s) = fixture().await;
    sqlx::query("INSERT INTO session_execution_owners(session_id,owner_kind,owner_id,policy_json,policy_hash) VALUES ('owned','benchmark','test','{}','test')")
        .execute(&s.store.pool).await.unwrap();
    assert!(s.admit("owned", None).await.unwrap().is_none());
    assert!(s.admit("worker", Some("first")).await.is_err());
    assert!(s.admit("../chat", None).await.is_err());
    assert!(s
        .bind(json!({"sessionId":"chat","parentSessionId":"chat"}))
        .await
        .is_err());
    let mut request = confirm("../project");
    request["path"] = json!("project");
    assert!(s.release(None, request).await.is_err());
    assert!(!dir.path().join("scratch").exists());
    drop(s);
    dir.close().await;
}

#[tokio::test]
async fn wave_requires_exact_saved_acceptance_and_quiet_descendants_across_revisions() {
    let (dir, s) = fixture().await;
    for (id, wave, root) in [
        ("worker", "first", "r"),
        ("revision", "second", "r"),
        ("other", "third", "parallel"),
    ] {
        let binding = json!({"sessionId":id,"parentSessionId":"chat","conductorSessionId":"chat","rootRequestId":root,"waveId":wave});
        s.bind(binding.clone()).await.unwrap();
        s.bind(binding).await.unwrap();
        assert!(s.admit(id, Some("mismatched")).await.is_err());
        s.admit(id, Some(wave)).await.unwrap();
    }
    s.bind(json!({"sessionId":"child","parentSessionId":"worker"}))
        .await
        .unwrap();
    assert!(s
        .bind(json!({"sessionId":"worker","parentSessionId":"other"}))
        .await
        .is_err());
    let child = s.admit("child", None).await.unwrap().unwrap().path.clone();
    let other = s
        .admit("other", Some("third"))
        .await
        .unwrap()
        .unwrap()
        .path
        .clone();
    let members = s
        .pending(json!({"conductorSessionId":"chat","rootRequestId":"r"}))
        .await
        .unwrap();
    let ids: Vec<_> = members["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| json!({"sessionId":m["sessionId"],"generation":m["generation"]}))
        .collect();
    assert_eq!(ids.len(), 3);
    let receipt = json!({"conductorSessionId":"chat","rootRequestId":"r","acceptedWaveId":"second","verdictMessageId":"verdict","members":ids,"evidenceClear":true});
    let request = json!({"receipt":receipt,"consumersIdle":true});
    assert_ne!(release(&s, request.clone()).await["status"], "completed");
    let docs = dir.path().join("conductor");
    fs::create_dir(&docs).unwrap();
    let waves = docs.join("waves.json");
    let mut doc = json!({"version":2,"pendingScratchReleases":[receipt],"waves":[{"conductorSessionId":"chat","rootRequestId":"r","waveId":"next"}]});
    fs::write(&waves, doc.to_string()).unwrap();
    assert_ne!(release(&s, request.clone()).await["status"], "completed");
    doc["waves"] = json!([]);
    fs::write(&waves, doc.to_string()).unwrap();
    let jobs = docs.join("monitor-jobs.json");
    for (field, value) in [
        ("evidenceClear", json!(false)),
        ("members", json!([])),
        ("verdictMessageId", json!("different")),
    ] {
        let mut changed = request.clone();
        changed["receipt"][field] = value;
        assert_ne!(release(&s, changed).await["status"], "completed");
    }
    fs::write(
        &jobs,
        r#"{"version":1,"jobs":[{"ownerSessionId":"child","state":"lost"}]}"#,
    )
    .unwrap();
    assert_ne!(release(&s, request.clone()).await["status"], "completed");
    assert!(child.exists());
    fs::write(
        &jobs,
        r#"{"version":1,"jobs":[{"ownerSessionId":"chat","state":"running"}]}"#,
    )
    .unwrap();
    assert_ne!(release(&s, request.clone()).await["status"], "completed");
    assert!(child.exists());
    fs::write(&jobs, r#"{"version":1,"jobs":[]}"#).unwrap();
    let result = release(&s, request.clone()).await;
    assert_eq!(result["status"], "completed", "{result}");
    assert!(!child.exists() && other.exists());
    assert_eq!(release(&s, request).await["status"], "completed");
    drop(s);
    dir.close().await;
}

#[tokio::test]
async fn retains_tampered_or_replaced_work_and_unregistered_neighbors() {
    let (dir, s) = fixture().await;
    let prompt = s.admit("chat", None).await.unwrap().unwrap();
    let path = prompt.path.clone();
    let req = confirm(&prompt.generation);
    drop(prompt);
    archive(&s).await;
    let marker = path.parent().unwrap().join("owner.v1");
    let original = fs::read(&marker).unwrap();
    fs::write(&marker, b"not the owner").unwrap();
    let legacy = dir.path().join("legacy.tmp");
    fs::write(&legacy, b"untouched").unwrap();
    assert_ne!(release(&s, req.clone()).await["status"], "completed");
    assert!(path.exists());
    fs::write(marker, original).unwrap();
    fs::rename(&path, dir.path().join("moved")).unwrap();
    fs::create_dir(&path).unwrap();
    fs::write(path.join("sentinel"), "user").unwrap();
    assert_ne!(release(&s, req).await["status"], "completed");
    assert!(legacy.exists() && path.join("sentinel").exists());
    drop(s);
    dir.close().await;
}

/// 12-23: a chat's agent cleared up after itself and deleted `work`, and disk
/// cleanups removed whole allocations. Every later prompt of such a chat was
/// refused with "The system cannot find the file specified".
#[tokio::test]
async fn a_chat_whose_directory_was_deleted_gets_an_empty_one_in_its_place() {
    let (dir, s) = fixture().await;
    s.bind(json!({"sessionId":"worker","parentSessionId":"chat","conductorSessionId":"chat","rootRequestId":"r","waveId":"first"}))
        .await
        .unwrap();
    for (id, wave) in [("chat", None), ("worker", Some("first"))] {
        let first = s.admit(id, wave).await.unwrap().unwrap();
        let (path, generation) = (first.path.clone(), first.generation.clone());
        drop(first);
        let folder = path.parent().unwrap().to_owned();
        let scratch = dir.path().join("scratch");
        for lost in [&path, &folder, &scratch] {
            fs::write(path.join("temp"), "old").unwrap();
            fs::remove_dir_all(lost).unwrap();
            let again = s.admit(id, wave).await.unwrap().unwrap();
            assert_eq!((&again.path, &again.generation), (&path, &generation));
            assert_eq!(fs::read_dir(&path).unwrap().count(), 0);
            drop(again);
            // The new directory is registered like the first one.
            s.admit(id, wave).await.unwrap().unwrap();
        }
    }
    let request = confirm(&s.admit("chat", None).await.unwrap().unwrap().generation);
    archive(&s).await;
    let result = release(&s, request).await;
    assert_eq!(result["status"], "completed", "{result}");
    drop(s);
    dir.close().await;
}

#[tokio::test]
async fn a_directory_put_in_the_place_of_a_lost_one_is_neither_used_nor_removed() {
    let (dir, s) = fixture().await;
    let path = s.admit("chat", None).await.unwrap().unwrap().path.clone();
    fs::rename(&path, dir.path().join("moved")).unwrap();
    fs::create_dir(&path).unwrap();
    fs::write(path.join("sentinel"), "user").unwrap();
    assert!(s.admit("chat", None).await.is_err());
    assert!(path.join("sentinel").exists());
    drop(s);
    dir.close().await;
}

#[tokio::test]
async fn a_running_turn_can_empty_its_directory_but_not_delete_it() {
    let (dir, s) = fixture().await;
    let prompt = s.admit("chat", None).await.unwrap().unwrap();
    let path = prompt.path.clone();
    fs::create_dir(path.join("nested")).unwrap();
    fs::write(path.join("nested/temp"), "old").unwrap();
    assert!(fs::remove_dir_all(&path).is_err());
    assert!(fs::rename(&path, dir.path().join("moved")).is_err());
    assert_eq!(fs::read_dir(&path).unwrap().count(), 0);
    fs::write(path.join("next"), "new").unwrap();
    // A message steered into the turn is admitted beside it.
    assert_eq!(s.admit("chat", None).await.unwrap().unwrap().path, path);
    drop(prompt);
    fs::remove_dir_all(&path).unwrap();
    drop(s);
    dir.close().await;
}

#[tokio::test]
async fn blocks_junctions_and_hard_links() {
    let (dir, s) = fixture().await;
    let prompt = s.admit("chat", None).await.unwrap().unwrap();
    let path = prompt.path.clone();
    let req = confirm(&prompt.generation);
    drop(prompt);
    archive(&s).await;
    let outside = dir.path().join("project");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("sentinel"), "user").unwrap();
    let link = path.join("redirect");
    assert!(std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-Command",
            "New-Item -ItemType Junction -Path $env:LINK -Target $env:DEST | Out-Null"
        ])
        .env("LINK", &link)
        .env("DEST", &outside)
        .status()
        .unwrap()
        .success());
    assert_ne!(release(&s, req.clone()).await["status"], "completed");
    assert!(outside.join("sentinel").exists() && link.exists());
    fs::remove_dir(&link).unwrap();
    fs::hard_link(outside.join("sentinel"), path.join("alias")).unwrap();
    assert_ne!(release(&s, req).await["status"], "completed");
    assert!(path.join("alias").exists() && outside.join("sentinel").exists());
    drop(s);
    dir.close().await;
}

#[tokio::test]
async fn other_host_and_locked_file_defer_then_recover_after_restart() {
    use std::os::windows::fs::OpenOptionsExt;
    let (dir, s) = fixture().await;
    let prompt = s.admit("chat", None).await.unwrap().unwrap();
    let path = prompt.path.clone();
    let req = confirm(&prompt.generation);
    drop(prompt);
    archive(&s).await;
    let second = Service::new(dir.path(), s.store.clone()).unwrap();
    assert_eq!(release(&s, req.clone()).await["status"], "deferred");
    drop(second);
    fs::create_dir(path.join("nested")).unwrap();
    let locked = fs::OpenOptions::new()
        .share_mode(0)
        .create_new(true)
        .write(true)
        .open(path.join("nested/busy"))
        .unwrap();
    assert_eq!(release(&s, req.clone()).await["status"], "deferred");
    assert!(path.parent().unwrap().join("owner.v1").exists());
    drop(locked);
    s.store.set_archived("chat", false).await.unwrap();
    let reopened = s.admit("chat", None).await.unwrap().unwrap().path.clone();
    assert_ne!(reopened, path);
    archive(&s).await;
    let store = s.store.clone();
    drop(s);
    let s = Service::new(dir.path(), store).unwrap();
    assert_eq!(
        s.pending(json!({})).await.unwrap()["members"][0]["state"],
        "claimed"
    );
    let result = release(&s, req).await;
    assert_eq!(result["status"], "completed", "{result}");
    assert!(!path.exists());
    assert!(reopened.exists());
    drop(s);
    dir.close().await;
}

#[cfg(test)]
mod schema_tests {
    use super::SessionStore;

    #[tokio::test]
    async fn scratch_has_durable_ownership_independent_of_session_history() {
        let dir = crate::test_support::TempRoot::new();
        let store = SessionStore::open(&dir.path().join("host.db"))
            .await
            .unwrap();
        dir.register(&store.pool);
        let count = sqlx::query_scalar::<_, i64>("SELECT count(*) FROM managed_scratch")
            .fetch_one(&store.pool)
            .await;
        dir.close().await;
        assert_eq!(count.unwrap(), 0);
    }
}

#[tokio::test]
async fn recovery_requires_positive_retirement_and_grace_and_never_sweeps_siblings() {
    let (dir, s) = fixture().await;
    let prompt = s.admit("chat", None).await.unwrap().unwrap();
    let path = prompt.path.clone();
    let unregistered = path
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join(Uuid::new_v4().to_string());
    fs::create_dir(&unregistered).unwrap();
    fs::write(unregistered.join("keep"), "user").unwrap();
    let request = json!({"sessionId":"chat","generation":prompt.generation,"consumersIdle":true});
    drop(prompt);
    sqlx::query("UPDATE managed_scratch SET touched_at=0")
        .execute(&s.store.pool)
        .await
        .unwrap();
    archive(&s).await;
    assert_ne!(release(&s, request.clone()).await["status"], "completed");
    s.store.delete_session("chat").await.unwrap();
    assert_ne!(release(&s, request.clone()).await["status"], "completed");
    assert!(path.exists());
    sqlx::query("UPDATE managed_scratch SET deleted_at=unixepoch()-86401")
        .execute(&s.store.pool)
        .await
        .unwrap();
    let result = release(&s, request).await;
    assert_eq!(result["status"], "completed", "{result}");
    assert!(!path.exists());
    assert!(unregistered.join("keep").exists());
    drop(s);
    dir.close().await;
}

#[tokio::test]
async fn interrupted_reservation_and_interrupted_marker_retirement_are_recoverable() {
    let (dir, s) = fixture().await;
    let prompt = s.admit("chat", None).await.unwrap().unwrap();
    let path = prompt.path.clone();
    let req = confirm(&prompt.generation);
    drop(prompt);
    sqlx::query("UPDATE managed_scratch SET state='reserved',folder_id=NULL,work_id=NULL")
        .execute(&s.store.pool)
        .await
        .unwrap();
    assert_eq!(s.admit("chat", None).await.unwrap().unwrap().path, path);
    archive(&s).await;
    sqlx::query("UPDATE managed_scratch SET state='claimed',release_key='archived'")
        .execute(&s.store.pool)
        .await
        .unwrap();
    fs::remove_dir(&path).unwrap();
    let result = release(&s, req).await;
    assert_eq!(result["status"], "completed", "{result}");
    assert!(!path.parent().unwrap().exists());
    drop(s);
    dir.close().await;
}

#[tokio::test]
async fn workspace_and_evidence_veto_the_entire_allocation() {
    let (dir, s) = fixture().await;
    let prompt = s.admit("chat", None).await.unwrap().unwrap();
    let path = prompt.path.clone();
    let req = confirm(&prompt.generation);
    drop(prompt);
    archive(&s).await;
    fs::write(path.join("first"), "keep").unwrap();
    sqlx::query("UPDATE sessions SET cwd=? WHERE id='other'")
        .bind(path.to_str().unwrap())
        .execute(&s.store.pool)
        .await
        .unwrap();
    assert_ne!(release(&s, req.clone()).await["status"], "completed");
    sqlx::query("UPDATE sessions SET cwd='project' WHERE id='other'")
        .execute(&s.store.pool)
        .await
        .unwrap();
    fs::write(path.join("STATUS.md"), "evidence").unwrap();
    assert_ne!(release(&s, req).await["status"], "completed");
    assert!(path.join("first").exists() && path.join("STATUS.md").exists());
    drop(s);
    dir.close().await;
}

#[tokio::test]
async fn a_crash_before_mkdir_reuses_the_reservation_without_adopting_an_unknown_directory() {
    let (dir, s) = fixture().await;
    for id in ["chat", "other"] {
        let mut db = s.store.pool.acquire().await.unwrap();
        let row = reserve(
            &mut db,
            &Binding {
                session_id: id.into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        sqlx::query("UPDATE managed_scratch SET state='reserved' WHERE session_id=?")
            .bind(id)
            .execute(&mut *db)
            .await
            .unwrap();
        let folder = dir.path().join("scratch/sessions").join(&row.generation);
        if id == "chat" {
            let prompt = s.admit(id, None).await.unwrap().unwrap();
            assert_eq!(prompt.path, folder.join("work"));
        } else {
            fs::create_dir(&folder).unwrap();
            fs::write(folder.join("keep"), "unknown").unwrap();
            assert!(s.admit(id, None).await.is_err());
            assert!(folder.join("keep").exists());
            assert!(!folder.join("owner.v1").exists());
        }
    }
    drop(s);
    dir.close().await;
}

#[tokio::test]
async fn recovery_can_page_past_a_full_batch_of_blocked_claims() {
    let (dir, s) = fixture().await;
    for i in 0..65 {
        let generation = format!("00000000-0000-4000-8000-{i:012}");
        sqlx::query(
            "INSERT INTO managed_scratch(session_id,generation,nonce,state,release_key,touched_at)
                     VALUES (?,?,?,'claimed','archived',?)",
        )
        .bind(if i == 64 { "other" } else { "chat" })
        .bind(&generation)
        .bind(&generation)
        .bind(i)
        .execute(&s.store.pool)
        .await
        .unwrap();
    }
    s.store.set_archived("other", true).await.unwrap();
    let first = s.pending(json!({})).await.unwrap();
    let blocked = confirm(first["members"][0]["generation"].as_str().unwrap());
    assert_eq!(release(&s, blocked).await["status"], "deferred");
    assert_eq!(first["members"].as_array().unwrap().len(), 64);
    assert_eq!(first["nextGeneration"], first["members"][63]["generation"]);
    let repeated = s.pending(json!({})).await.unwrap();
    assert_eq!(first, repeated);
    let second = s
        .pending(json!({"afterGeneration":first["nextGeneration"]}))
        .await
        .unwrap();
    assert!(second["nextGeneration"].is_null());
    assert_eq!(second["members"].as_array().unwrap().len(), 1);
    let last = &second["members"][0];
    assert_eq!(last["generation"], "00000000-0000-4000-8000-000000000064");
    let retry = json!({"sessionId":"other","generation":last["generation"],"consumersIdle":true});
    assert_eq!(release(&s, retry).await["status"], "completed");
    drop(s);
    dir.close().await;
}

#[tokio::test]
async fn unlocked_claim_retries_in_place_once_and_respects_host_and_archive_changes() {
    use std::os::windows::fs::OpenOptionsExt;
    let (dir, s) = fixture().await;
    let prompt = s.admit("chat", None).await.unwrap().unwrap();
    let path = prompt.path.clone();
    let manual = confirm(&prompt.generation);
    let retry = json!({"sessionId":"chat","generation":prompt.generation,"consumersIdle":true});
    drop(prompt);
    archive(&s).await;
    let file = path.join("busy");
    fs::write(&file, "test").unwrap();
    let locked = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&file)
        .unwrap();
    assert_eq!(release(&s, manual.clone()).await["status"], "deferred");
    let current = s.pending(json!({"sessionId":"chat"})).await.unwrap();
    assert_eq!(current["members"][0]["state"], "claimed");
    assert_eq!(current["members"][0]["generation"], manual["generation"]);
    drop(locked);

    let second = Service::new(dir.path(), s.store.clone()).unwrap();
    let (a, b) = tokio::join!(release(&s, retry.clone()), release(&second, manual.clone()));
    assert_eq!(a["status"], "deferred");
    assert_eq!(b["status"], "deferred");
    drop(second);
    s.store.set_archived("chat", false).await.unwrap();
    assert_eq!(release(&s, retry.clone()).await["status"], "deferred");
    assert!(file.exists());
    archive(&s).await;
    let (a, b) = tokio::join!(release(&s, retry.clone()), release(&s, manual));
    assert_eq!(a["status"], "completed");
    assert_eq!(b["status"], "completed");
    assert_eq!(
        a["files"].as_u64().unwrap() + b["files"].as_u64().unwrap(),
        1
    );
    assert_eq!(
        a["bytes"].as_u64().unwrap() + b["bytes"].as_u64().unwrap(),
        4
    );
    assert!(!path.exists());

    // A crash between removing the folder and acknowledging the claim.
    sqlx::query("UPDATE managed_scratch SET state='claimed' WHERE session_id='chat'")
        .execute(&s.store.pool)
        .await
        .unwrap();
    let replay = release(&s, retry).await;
    assert_eq!(replay["status"], "completed");
    assert_eq!(replay["files"], 0);
    assert_eq!(replay["bytes"], 0);
    drop(s);
    dir.close().await;
}
