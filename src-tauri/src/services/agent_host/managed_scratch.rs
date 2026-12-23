//! Disposable files for ordinary Windows agent sessions. Native registrations
//! own the names. Renderer receipts may retire a specific generation only.
mod files;
mod release;
#[cfg(test)]
mod tests;

use super::store::SessionStore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::SqliteConnection;
use std::path::{Path, PathBuf};
use uuid::Uuid;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const LIMIT: usize = 1024;

pub(super) struct Service {
    root: PathBuf,
    store: SessionStore,
    hosts: files::Hosts,
    // Serialize changing the graph and claiming a snapshot. The OS lease
    // additionally excludes other hosts, including their background events.
    changes: tokio::sync::Mutex<()>,
}

pub(super) struct Prompt {
    path: PathBuf,
    generation: String,
    folder_id: String,
    work_id: String,
    // Refuse DELETE access even if the runtime is forgotten mid-turn: the
    // agent can empty its directory, but not take it from the chat.
    _lease: std::fs::File,
    _work: std::fs::File,
}

impl Prompt {
    pub(super) fn block(&self) -> Value {
        json!({"type":"text","annotations":{"audience":["assistant"]},"text":format!(
            "Flock session scratch directory (disposable intermediate files only): {}\nYou may delete what you put inside, never the directory itself: this chat uses it again on its next message. Flock may clear it after final acceptance or session retirement. Keep deliverables, evidence, cited artifacts, STATUS.md, handoffs, logs, repositories, credentials and long-lived inputs outside it. This grants no extra access. Report denied access and respect existing sandbox and approval rules.",
            self.path.display())})
    }
}

#[derive(Clone, sqlx::FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
struct Allocation {
    session_id: String,
    generation: String,
    parent_session_id: Option<String>,
    conductor_session_id: Option<String>,
    root_request_id: Option<String>,
    wave_id: Option<String>,
    state: String,
    #[serde(skip)]
    nonce: String,
    #[serde(skip)]
    folder_id: Option<String>,
    #[serde(skip)]
    work_id: Option<String>,
    #[serde(skip)]
    release_key: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Binding {
    session_id: String,
    parent_session_id: String,
    conductor_session_id: Option<String>,
    root_request_id: Option<String>,
    wave_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Filter {
    after_generation: Option<String>,
    session_id: Option<String>,
    conductor_session_id: Option<String>,
    root_request_id: Option<String>,
}

async fn current(db: &mut SqliteConnection, id: &str) -> Result<Option<Allocation>> {
    Ok(sqlx::query_as(
        "SELECT * FROM managed_scratch WHERE session_id=? AND state!='retired'
            ORDER BY state='claimed',created_at DESC,rowid DESC LIMIT 1",
    )
    .bind(id)
    .fetch_optional(db)
    .await?)
}

async fn reserve(db: &mut SqliteConnection, b: &Binding) -> Result<Allocation> {
    Ok(sqlx::query_as(
        "INSERT INTO managed_scratch(session_id,generation,nonce,parent_session_id,
         conductor_session_id,root_request_id,wave_id,state)
         VALUES (?,?,?,NULLIF(?,''),?,?,?,'bound') RETURNING *",
    )
    .bind(&b.session_id)
    .bind(Uuid::new_v4().to_string())
    .bind(Uuid::new_v4().to_string())
    .bind(&b.parent_session_id)
    .bind(&b.conductor_session_id)
    .bind(&b.root_request_id)
    .bind(&b.wave_id)
    .fetch_one(db)
    .await?)
}

async fn descendants(db: &mut SqliteConnection, id: &str) -> Result<Vec<String>> {
    let list = sqlx::query_scalar(
        "WITH RECURSIVE tree(id) AS (SELECT ? UNION
        SELECT s.session_id FROM managed_scratch s JOIN tree t ON s.parent_session_id=t.id
        WHERE s.state!='retired' LIMIT ?)
        SELECT id FROM tree ORDER BY id",
    )
    .bind(id)
    .bind((LIMIT + 1) as i64)
    .fetch_all(db)
    .await?;
    if list.len() > LIMIT {
        return Err("Too many potential scratch consumers".into());
    }
    Ok(list)
}

impl Service {
    pub(super) fn new(root: &Path, store: SessionStore) -> Result<Self> {
        Ok(Self {
            root: root.to_owned(),
            store,
            hosts: files::Hosts::join(root)?,
            changes: Default::default(),
        })
    }

    pub(super) async fn bind(&self, params: Value) -> Result<Value> {
        let mut b: Binding = serde_json::from_value(params)?;
        let _guard = self.changes.lock().await;
        let mut tx = self.store.pool.begin_with("BEGIN IMMEDIATE").await?;
        for id in [&b.session_id, &b.parent_session_id] {
            let exists: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM sessions WHERE id=?
                 AND NOT EXISTS (SELECT 1 FROM session_execution_owners WHERE session_id=sessions.id))",
            )
                .bind(id).fetch_one(&mut *tx).await?;
            if !exists {
                return Err("Scratch binding requires known ordinary sessions".into());
            }
        }
        if descendants(&mut tx, &b.session_id)
            .await?
            .contains(&b.parent_session_id)
        {
            return Err("Scratch ancestry cycle".into());
        }
        let parent = current(&mut tx, &b.parent_session_id).await?;
        if parent.as_ref().is_some_and(|p| p.state == "claimed") {
            return Err("Scratch parent is retiring".into());
        }
        match (&b.conductor_session_id, &b.root_request_id, &b.wave_id) {
            (Some(c), Some(r), Some(w))
                if c == &b.parent_session_id
                    && !r.trim().is_empty()
                    && !w.trim().is_empty()
                    && parent.as_ref().is_none_or(|p| p.wave_id.is_none()) => {}
            (None, None, None) => {
                if let Some(p) = parent {
                    b.conductor_session_id = p.conductor_session_id;
                    b.root_request_id = p.root_request_id;
                    b.wave_id = p.wave_id;
                }
            }
            _ => return Err("Invalid scratch wave binding".into()),
        }
        if let Some(existing) = current(&mut tx, &b.session_id).await? {
            if existing.parent_session_id.as_ref() != Some(&b.parent_session_id)
                || existing.conductor_session_id != b.conductor_session_id
                || existing.root_request_id != b.root_request_id
                || existing.wave_id != b.wave_id
                || existing.state == "claimed"
            {
                return Err("Conflicting scratch binding".into());
            }
        } else {
            let conflict: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM managed_scratch
                WHERE session_id=? OR parent_session_id=? OR
                (conductor_session_id=? AND root_request_id=? AND release_key IS NOT NULL))",
            )
            .bind(&b.session_id)
            .bind(&b.session_id)
            .bind(&b.conductor_session_id)
            .bind(&b.root_request_id)
            .fetch_one(&mut *tx)
            .await?;
            if conflict {
                return Err("Cannot rebind scratch history".into());
            }
            reserve(&mut tx, &b).await?;
        }
        tx.commit().await?;
        Ok(json!({}))
    }

    pub(super) async fn admit(&self, id: &str, wave: Option<&str>) -> Result<Option<Prompt>> {
        if self.store.owned_session_purpose(id).await?.is_some() {
            return Ok(None);
        }
        let _guard = self.changes.lock().await;
        let mut tx = self.store.pool.begin_with("BEGIN IMMEDIATE").await?;
        let ordinary: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM sessions WHERE id=? AND archived_at IS NULL
            AND NOT EXISTS(SELECT 1 FROM session_execution_owners WHERE session_id=sessions.id))",
        )
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
        if !ordinary {
            return Err("Unknown or unavailable scratch owner".into());
        }
        let row = match current(&mut tx, id).await? {
            Some(row)
                if row.state != "claimed" && (wave.is_none() || row.wave_id.as_deref() == wave) =>
            {
                row
            }
            _ if wave.is_some() => {
                return Err("Wave executor needs a scratch binding before dispatch".into())
            }
            _ => {
                reserve(
                    &mut tx,
                    &Binding {
                        session_id: id.into(),
                        ..Default::default()
                    },
                )
                .await?
            }
        };
        if row.state == "bound" {
            sqlx::query("UPDATE managed_scratch SET state='reserved' WHERE generation=?")
                .bind(&row.generation)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        let root = self.root.clone();
        let (row, provisioned) = tokio::task::spawn_blocking(move || {
            let provisioned = files::provision(&root, &row, true);
            (row, provisioned)
        })
        .await?;
        let prompt = match provisioned {
            Err(error) if row.state == "ready" && error.kind() == std::io::ErrorKind::NotFound => {
                self.lay_out_again(row).await?
            }
            provisioned => provisioned?,
        };
        let updated = sqlx::query(
            "UPDATE managed_scratch SET state='ready',folder_id=?,work_id=?,touched_at=unixepoch()
            WHERE generation=? AND state IN ('reserved','ready') AND deleted_at IS NULL",
        )
        .bind(&prompt.folder_id)
        .bind(&prompt.work_id)
        .bind(&prompt.generation)
        .execute(&self.store.pool)
        .await?;
        if updated.rows_affected() != 1 {
            return Err("Scratch owner changed during registration".into());
        }
        Ok(Some(prompt))
    }

    /// The directory of `lost`, a ready allocation, was deleted: by the chat's
    /// own agent clearing up after itself, or by a disk cleanup. It held
    /// disposable files only, so the same generation gets an empty one at the
    /// same path instead of refusing every prompt of the chat from here on.
    async fn lay_out_again(&self, lost: Allocation) -> Result<Prompt> {
        log::warn!(
            "[scratch] the directory of session {} was deleted; laying it out again",
            lost.session_id
        );
        let generation = lost.generation.clone();
        let root = self.root.clone();
        tokio::task::spawn_blocking(move || files::clear_lost(&root, &lost)).await??;
        // Reserved again first: a crash from here on resumes as one.
        let row: Allocation = sqlx::query_as(
            "UPDATE managed_scratch SET state='reserved',folder_id=NULL,work_id=NULL,
            touched_at=unixepoch() WHERE generation=? AND state='ready' AND deleted_at IS NULL
            RETURNING *",
        )
        .bind(&generation)
        .fetch_optional(&self.store.pool)
        .await?
        .ok_or("Scratch owner changed during registration")?;
        let root = self.root.clone();
        Ok(tokio::task::spawn_blocking(move || files::provision(&root, &row, true)).await??)
    }

    async fn group(&self, conductor: &str, root: &str) -> Result<Vec<Allocation>> {
        let rows = sqlx::query_as(
            "SELECT * FROM managed_scratch WHERE conductor_session_id=?
            AND root_request_id=? ORDER BY generation LIMIT ?",
        )
        .bind(conductor)
        .bind(root)
        .bind((LIMIT + 1) as i64)
        .fetch_all(&self.store.pool)
        .await?;
        if rows.len() > LIMIT {
            return Err("Scratch group exceeds recovery limit".into());
        }
        Ok(rows)
    }

    pub(super) async fn pending(&self, params: Value) -> Result<Value> {
        let f: Filter = serde_json::from_value(params)?;
        let mut consumers = Vec::new();
        let mut next_generation = None;
        let members = match (
            f.session_id,
            f.conductor_session_id,
            f.root_request_id,
            f.after_generation,
        ) {
            (None, Some(c), Some(r), None) => self.group(&c, &r).await?,
            (Some(id), None, None, None) => {
                let mut db = self.store.pool.acquire().await?;
                consumers = descendants(&mut db, &id).await?;
                current(&mut db, &id).await?.into_iter().collect()
            }
            (None, None, None, after) => {
                // A failed attempt can change touched_at. Page by immutable identity
                // so neither a blocked prefix nor a retiring row hides later work.
                const PAGE: usize = 64;
                let mut rows: Vec<Allocation> = sqlx::query_as(
                    "SELECT * FROM managed_scratch WHERE generation>? AND wave_id IS NULL AND
                (state='claimed' OR (state IN ('ready','bound','reserved')
                    AND deleted_at<=unixepoch()-86400)
                OR (state='reserved' AND touched_at<=unixepoch()-86400))
                ORDER BY generation LIMIT ?",
                )
                .bind(after.unwrap_or_default())
                .bind((PAGE + 1) as i64)
                .fetch_all(&self.store.pool)
                .await?;
                if rows.len() > PAGE {
                    rows.truncate(PAGE);
                    next_generation = Some(rows[PAGE - 1].generation.clone());
                }
                rows
            }
            _ => return Err("Invalid scratch query".into()),
        };
        Ok(
            json!({"members":members,"consumerSessionIds":consumers,"nextGeneration":next_generation}),
        )
    }
}

pub(super) async fn handle(
    host: &std::sync::Arc<super::router::Inner>,
    method: &str,
    params: Value,
) -> Result<Value> {
    match method {
        "session/scratch/bind" => host.scratch.bind(params).await,
        "scratch/pending" => host.scratch.pending(params).await,
        "session/scratch/confirm_archived"
            if params.get("confirmed") != Some(&Value::Bool(true)) =>
        {
            Err("Explicit archived session confirmation required".into())
        }
        "scratch/settle" if params.get("confirmed").is_some() => {
            Err("Unexpected confirmation".into())
        }
        "session/scratch/confirm_archived" | "scratch/settle" => {
            // A dropped socket must not release the gates out from under a
            // blocking filesystem operation. The task owns them to completion.
            let host = host.clone();
            tokio::spawn(async move { host.scratch.release(Some(&host), params).await }).await?
        }
        _ => Err("Unknown scratch request".into()),
    }
}
