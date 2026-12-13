//! An accepted wave is a persisted renderer decision. Never decide from
//! transcript text, a graph omission, a closeout or the age of a chat.
use super::*;
use crate::services::agent_host::router::Inner;
use crate::{
    commands::flock_store::read_document_capped, services::flock_root::resolve_document_path,
};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Member {
    session_id: String,
    generation: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Receipt {
    conductor_session_id: String,
    root_request_id: String,
    accepted_wave_id: String,
    verdict_message_id: String,
    members: Vec<Member>,
    evidence_clear: bool,
}

#[derive(Deserialize)]
#[serde(untagged, rename_all_fields = "camelCase", deny_unknown_fields)]
enum Request {
    Accepted {
        receipt: Receipt,
        consumers_idle: bool,
    },
    Single {
        session_id: String,
        generation: String,
        confirmed: Option<bool>,
        consumers_idle: bool,
    },
}

fn document(root: &Path, name: &str) -> Result<Option<Value>> {
    let path = resolve_document_path(root, name)?;
    Ok(read_document_capped(&path)?
        .map(|s| serde_json::from_str(&s))
        .transpose()?)
}

fn validate_documents(root: &Path, consumers: &[String], request: &Request) -> Result<()> {
    if let Some(jobs) = document(root, "conductor/monitor-jobs.json")? {
        if jobs["version"] != 1 {
            return Err("Unknown monitor document".into());
        }
        for job in jobs["jobs"].as_array().ok_or("Missing job list")? {
            let owner = job["ownerSessionId"]
                .as_str()
                .ok_or("Unknown monitor owner")?;
            if consumers.iter().any(|id| id == owner)
                && !matches!(job["state"].as_str(), Some("exited" | "stopped"))
            {
                return Err("Monitor job active or unresolved".into());
            }
        }
    }
    if let Request::Accepted { receipt, .. } = request {
        let doc = document(root, "conductor/waves.json")?.ok_or("Missing acceptance document")?;
        if doc["version"] != 2 {
            return Err("Unknown wave document".into());
        }
        let expected = serde_json::to_value(receipt)?;
        let mut found = false;
        for entry in doc["pendingScratchReleases"]
            .as_array()
            .ok_or("Missing acceptance outbox")?
        {
            if entry["conductorSessionId"] == receipt.conductor_session_id
                && entry["rootRequestId"] == receipt.root_request_id
            {
                if found || entry != &expected {
                    return Err("Conflicting scratch receipts".into());
                }
                found = true;
            }
        }
        if !found {
            return Err("Uncommitted scratch receipt".into());
        }
        for wave in doc["waves"].as_array().ok_or("Missing wave list")? {
            let conductor = wave["conductorSessionId"]
                .as_str()
                .ok_or("Missing wave conductor")?;
            let root = wave["rootRequestId"]
                .as_str()
                .or_else(|| wave["planMessageId"].as_str())
                .ok_or("Missing request id")?;
            if wave["waveId"] == receipt.accepted_wave_id
                || (conductor == receipt.conductor_session_id && root == receipt.root_request_id)
            {
                return Err("Request still has a live wave".into());
            }
        }
    }
    Ok(())
}

impl Service {
    async fn candidates(
        &self,
        request: &Request,
    ) -> Result<(Vec<Allocation>, Vec<String>, String)> {
        match request {
            Request::Accepted {
                receipt: r,
                consumers_idle,
            } => {
                if !*consumers_idle
                    || !r.evidence_clear
                    || r.verdict_message_id.trim().is_empty()
                    || r.members.is_empty()
                    || r.members.len() > LIMIT
                {
                    return Err("Incomplete wave release".into());
                }
                let rows = self
                    .group(&r.conductor_session_id, &r.root_request_id)
                    .await?;
                if rows.len() != r.members.len()
                    || !rows
                        .iter()
                        .any(|a| a.wave_id.as_ref() == Some(&r.accepted_wave_id))
                    || !rows.iter().all(|a| {
                        r.members
                            .iter()
                            .any(|m| m.session_id == a.session_id && m.generation == a.generation)
                    })
                {
                    return Err("Scratch request membership mismatch".into());
                }
                // The conductor consumes the digest but its own allocation is not a target.
                let ids = std::iter::once(r.conductor_session_id.clone())
                    .chain(rows.iter().map(|r| r.session_id.clone()))
                    .collect();
                let key = serde_json::to_string(&(
                    r.accepted_wave_id.as_str(),
                    r.verdict_message_id.as_str(),
                ))?;
                Ok((rows, ids, key))
            }
            Request::Single {
                session_id,
                generation,
                confirmed,
                consumers_idle,
            } => {
                if !*consumers_idle {
                    return Err("Consumers not settled".into());
                }
                let mut db = self.store.pool.acquire().await?;
                let row: Allocation = sqlx::query_as(
                    "SELECT * FROM managed_scratch WHERE session_id=?
                     AND generation=? AND wave_id IS NULL",
                )
                .bind(session_id)
                .bind(generation)
                .fetch_optional(&mut *db)
                .await?
                .ok_or("Unknown ordinary generation")?;
                let ids = descendants(&mut db, session_id).await?;
                let key = if *confirmed == Some(true) {
                    "archived"
                } else {
                    row.release_key.as_deref().unwrap_or("orphan")
                }
                .to_owned();
                Ok((vec![row], ids, key))
            }
        }
    }

    async fn claim(&self, rows: &[Allocation], key: &str) -> Result<()> {
        let mut tx = self.store.pool.begin_with("BEGIN IMMEDIATE").await?;
        for row in rows {
            if row
                .release_key
                .as_deref()
                .is_some_and(|existing| existing != key)
            {
                return Err("Conflicting retirement decision".into());
            }
            if row.state == "retired" {
                continue;
            }
            // An unfinished reservation was never advertised. Only recover
            // a complete matching marker. Leave ambiguous partial trees alone.
            let mut folder = row.folder_id.clone();
            let mut work = row.work_id.clone();
            if row.state == "reserved" {
                let root = self.root.clone();
                let record = row.clone();
                let proof =
                    tokio::task::spawn_blocking(move || files::provision(&root, &record, false))
                        .await??;
                folder = Some(proof.folder_id);
                work = Some(proof.work_id);
            }
            let claimed = sqlx::query(
                "UPDATE managed_scratch SET state='claimed',release_key=?,folder_id=?,work_id=?
                WHERE generation=? AND session_id=? AND state=?
                AND NOT EXISTS (SELECT 1 FROM session_execution_owners WHERE session_id=managed_scratch.session_id)
                AND NOT EXISTS (SELECT 1 FROM sessions WHERE instr(lower(cwd),managed_scratch.generation)>0)
                AND (state!='reserved' OR touched_at<=unixepoch()-86400)
                AND (deleted_at IS NULL OR deleted_at<=unixepoch()-86400)
                AND CASE ?
                    WHEN 'archived' THEN EXISTS(SELECT 1 FROM sessions WHERE id=managed_scratch.session_id AND archived_at IS NOT NULL)
                    WHEN 'orphan' THEN (state='reserved' OR release_key='orphan' OR
                        (deleted_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM sessions WHERE id=managed_scratch.session_id)))
                    ELSE (deleted_at IS NOT NULL OR EXISTS(SELECT 1 FROM sessions WHERE id=managed_scratch.session_id))
                END",
            )
                .bind(key).bind(folder).bind(work).bind(&row.generation).bind(&row.session_id).bind(&row.state)
                .bind(key).execute(&mut *tx).await?;
            if claimed.rows_affected() != 1 {
                return Err("Owner is not eligible for scratch retirement".into());
            }
        }
        tx.commit().await?;
        Ok(())
    }

    pub(super) async fn release(&self, host: Option<&Inner>, params: Value) -> Result<Value> {
        let request: Request = serde_json::from_value(params)?;
        let mut removed = files::Removed::default();
        let _guard = self.changes.lock().await;
        let result = self.settle(host, request, &mut removed).await;
        let (status, reason) = match result {
            Ok(()) => ("completed", None),
            Err(error) => {
                log::warn!("[scratch] deferred: {error}");
                ("deferred", Some(error.to_string()))
            }
        };
        log::info!(
            "[scratch] {status}, {} files, {} logical bytes",
            removed.files,
            removed.bytes
        );
        Ok(json!({"status":status,"reason":reason,"files":removed.files,"bytes":removed.bytes}))
    }

    async fn settle(
        &self,
        host: Option<&Inner>,
        request: Request,
        removed: &mut files::Removed,
    ) -> Result<()> {
        let _exclusive = self.hosts.exclusive()?;
        let (rows, ids, key) = self.candidates(&request).await?;
        if rows
            .iter()
            .all(|a| a.state == "retired" && a.release_key.as_ref() == Some(&key))
        {
            return Ok(());
        }
        let _idle = match host {
            Some(h) => h.idle_scratch_sessions(&ids).await?,
            #[cfg(test)]
            None => Vec::new(),
            #[cfg(not(test))]
            None => return Err("Agent host is unavailable".into()),
        };
        let root = self.root.clone();
        tokio::task::spawn_blocking(move || validate_documents(&root, &ids, &request)).await??;
        self.claim(&rows, &key).await?;
        for row in rows {
            if row.state == "retired" {
                continue;
            }
            let claimed: Allocation = sqlx::query_as(
                "SELECT * FROM managed_scratch WHERE generation=? AND state='claimed'
                 AND release_key=?",
            )
            .bind(&row.generation)
            .bind(&key)
            .fetch_one(&self.store.pool)
            .await?;
            if claimed.folder_id.is_some() {
                let root = self.root.clone();
                let (counts, result) = tokio::task::spawn_blocking(move || {
                    let mut counts = files::Removed::default();
                    let result = files::retire(&root, &claimed, &mut counts);
                    (counts, result)
                })
                .await?;
                removed.files += counts.files;
                removed.bytes += counts.bytes;
                if let Err(error) = result {
                    sqlx::query("UPDATE managed_scratch SET last_error=?,touched_at=unixepoch() WHERE generation=?")
                        .bind(error.to_string()).bind(&row.generation).execute(&self.store.pool).await?;
                    return Err(error.into());
                }
            }
            sqlx::query("UPDATE managed_scratch SET state='retired',last_error=NULL WHERE generation=? AND state='claimed'")
                .bind(&row.generation).execute(&self.store.pool).await?;
        }
        Ok(())
    }
}
