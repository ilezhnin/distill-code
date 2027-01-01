//! Only a trusted start promotes a link. Reconnection never proves creation.
use super::registry::Registry;
use super::types::PluginId;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{json, Value};
use sqlx::{Row, SqlitePool};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

pub(super) fn read<T: DeserializeOwned + Default>(path: &Path) -> Result<T, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| format!("{}: {e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

pub(super) fn save(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = fs::create_dir_all(path.parent().unwrap())
        .and_then(|()| fs::write(&temp, bytes))
        .and_then(|()| fs::rename(&temp, path));
    if let Err(e) = result {
        let _ = fs::remove_file(temp);
        return Err(format!("{}: {e}", path.display()));
    }
    Ok(())
}

type Chats = BTreeSet<String>;
#[derive(Default)]
pub(super) struct SidebarChats {
    links: BTreeMap<String, Chats>,
    by_item: BTreeMap<String, BTreeMap<String, String>>,
    // A refresh that changes a claim or a lock invalidates the open dialog
    // and the permission request, even if the claim later changes back.
    requests: BTreeMap<(String, String, String), String>,
    listed: BTreeMap<(String, String), BTreeMap<String, Option<String>>>,
}

#[derive(serde::Deserialize, Clone)]
#[serde(
    tag = "op",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum Request {
    Begin {
        plugin_id: String,
        view_id: String,
        item_id: String,
    },
    Created {
        ticket: String,
        session_id: String,
    },
    Check {
        ticket: String,
    },
    Cancel {
        ticket: String,
    },
}

fn opaque(v: &Value) -> Result<String, String> {
    match v {
        Value::String(s)
            if !s.trim().is_empty()
                && s.chars().count() <= 1024
                && !s.chars().any(char::is_control) =>
        {
            Ok(s.clone())
        }
        Value::Number(n)
            if n.as_i64()
                .is_some_and(|i| i.unsigned_abs() <= 9_007_199_254_740_991) =>
        {
            Ok(n.to_string())
        }
        _ => Err("Invalid sidebar identifier".into()),
    }
}

impl SidebarChats {
    // The old sidebar-chats.json contains only untrusted claims. Never read it
    // as evidence for or against an operator-approved reconnection.
    pub fn get(&self, plugin: &str) -> Chats {
        self.links.get(plugin).cloned().unwrap_or_default()
    }
    pub fn forget(&mut self, plugin: &str) {
        self.links.remove(plugin);
        self.by_item
            .retain(|k, _| !k.starts_with(&format!("{plugin}/")));
        self.reset(plugin);
    }
    pub fn reset(&mut self, plugin: &str) {
        self.listed.retain(|(id, _), _| id != plugin);
        self.invalidate(plugin);
    }
    pub fn invalidate(&mut self, plugin: &str) {
        self.requests.retain(|(id, _, _), _| id != plugin);
    }
    pub fn remember(&mut self, plugin: &str, view: &str, item: &str, ticket: &str) {
        self.requests
            .insert((plugin.into(), view.into(), item.into()), ticket.into());
    }
    pub fn check(&self, plugin: &str, view: &str, item: &str, ticket: &str) -> Result<(), String> {
        if self
            .requests
            .get(&(plugin.into(), view.into(), item.into()))
            .is_some_and(|t| t == ticket)
        {
            Ok(())
        } else {
            Err("review_stale".into())
        }
    }
    pub fn list(&mut self, plugin: &str, view: &str, result: &mut Value) -> Result<(), String> {
        let key = (plugin.into(), view.into());
        let previous = self.listed.remove(&key);
        let list = if result.is_array() {
            result
        } else {
            result.get_mut("items").ok_or("Invalid sidebar list")?
        };
        let rows = list
            .as_array_mut()
            .filter(|a| a.len() <= 200)
            .ok_or("Invalid sidebar list")?;
        let mut items = BTreeMap::new();
        let mut chats = Chats::new();
        for row in rows {
            let id = opaque(&row["id"])?;
            let chat = if row["chatId"].is_null() {
                None
            } else {
                Some(opaque(&row["chatId"])?)
            };
            if items.insert(id.clone(), chat.clone()).is_some() {
                return Err("Duplicate sidebar item".into());
            }
            let verified = self
                .by_item
                .get(&format!("{plugin}/{view}"))
                .and_then(|map| map.get(&id));
            if let Some(chat) = chat {
                if !chats.insert(chat.clone()) {
                    return Err("Duplicate sidebar chat".into());
                }
                // A changed claim needs review. Do not project either chat
                // into item commands until the operator resolves the conflict.
                row.as_object_mut()
                    .ok_or("Invalid sidebar item")?
                    .remove("chatId");
            }
            if let Some(chat) =
                verified.filter(|current| items[&id].as_ref().is_none_or(|s| s == *current))
            {
                row["chatId"] = json!(chat);
            }
        }
        self.requests.retain(|(p, v, id), _| {
            p != plugin
                || v != view
                || items.get(id).is_some_and(|claim| {
                    previous.as_ref().and_then(|rows| rows.get(id)) == Some(claim)
                })
        });
        self.listed.insert(key, items);
        Ok(())
    }
    pub fn claim(&self, plugin: &str, view: &str, item: &str) -> Result<Option<String>, String> {
        self.listed
            .get(&(plugin.into(), view.into()))
            .and_then(|rows| rows.get(item))
            .cloned()
            .ok_or("Refresh the sidebar first".into())
    }
    pub fn publish(&self, plugin: &str, to: &mut BTreeMap<String, BTreeMap<String, String>>) {
        for (key, map) in &self.by_item {
            if key.starts_with(&format!("{plugin}/")) {
                to.insert(key.clone(), map.clone());
            }
        }
    }
    pub fn restore_links(&mut self, rows: Vec<(String, String, String, String)>) -> bool {
        let before = std::mem::take(&mut self.by_item);
        self.links.clear();
        for (plugin, chat, view, item) in rows {
            self.by_item
                .entry(format!("{plugin}/{view}"))
                .or_default()
                .insert(item, chat.clone());
            self.links.entry(plugin).or_default().insert(chat);
        }
        before != self.by_item
    }
}

fn failure(error: sqlx::Error) -> String {
    format!("Sidebar database error: {error}")
}
pub(crate) async fn initialize(pool: &SqlitePool) -> Result<(), String> {
    sqlx::query(r#"
            CREATE VIEW IF NOT EXISTS plugin_eligible_chats AS
                SELECT id,harness,account_id,archived_at,updated_at,json_array(harness,account_id) AS selection
                FROM sessions s WHERE hidden=0 AND NOT EXISTS(
                    SELECT 1 FROM session_execution_owners WHERE session_id=s.id
                );
            CREATE TABLE IF NOT EXISTS plugin_links (
                plugin TEXT NOT NULL, view TEXT NOT NULL, item TEXT NOT NULL,
                ticket TEXT NOT NULL UNIQUE, activation TEXT NOT NULL,
                session TEXT UNIQUE, selection TEXT, created_here INTEGER NOT NULL DEFAULT 1, verified INTEGER NOT NULL DEFAULT 0,
                archived_by TEXT, expires INTEGER NOT NULL,
                PRIMARY KEY(plugin,view,item)
            );
            CREATE TABLE IF NOT EXISTS plugin_switches (
                prior TEXT PRIMARY KEY REFERENCES plugin_links(ticket) ON DELETE CASCADE,
                ticket TEXT NOT NULL UNIQUE, session TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
                activation TEXT NOT NULL, selection TEXT NOT NULL, expires INTEGER NOT NULL
            );
            CREATE VIEW IF NOT EXISTS plugin_pending AS
                SELECT plugin,view,item,ticket,session,activation,selection,expires FROM plugin_links WHERE verified=0
                UNION ALL
                SELECT l.plugin,l.view,l.item,r.ticket,r.session,r.activation,r.selection,r.expires
                FROM plugin_switches r JOIN plugin_links l ON l.ticket=r.prior;
            CREATE TABLE IF NOT EXISTS plugin_inserts (
                ticket TEXT NOT NULL, session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                harness TEXT NOT NULL, account TEXT, PRIMARY KEY(ticket,session)
            );
            CREATE TRIGGER IF NOT EXISTS plugin_capture AFTER INSERT ON sessions WHEN NEW.hidden=0
            BEGIN
                INSERT INTO plugin_inserts SELECT ticket, NEW.id, NEW.harness, NEW.account_id
                    FROM plugin_links WHERE session IS NULL AND expires>=unixepoch();
            END;
            CREATE TABLE IF NOT EXISTS plugin_transitions (
                plugin TEXT PRIMARY KEY, operation TEXT NOT NULL,
                previous TEXT NOT NULL, generation TEXT NOT NULL UNIQUE
            );
            CREATE TABLE IF NOT EXISTS plugin_archive_changes (
                plugin TEXT NOT NULL REFERENCES plugin_transitions(plugin) ON DELETE CASCADE,
                session TEXT PRIMARY KEY, prior TEXT, applied TEXT, attribution TEXT, updated TEXT NOT NULL
            );
            CREATE TRIGGER IF NOT EXISTS plugin_archive_hold BEFORE UPDATE OF archived_at ON sessions
            WHEN EXISTS(SELECT 1 FROM plugin_archive_changes WHERE session=OLD.id)
            BEGIN SELECT RAISE(ABORT,'Plugin archive transition pending'); END;
            CREATE TRIGGER IF NOT EXISTS plugin_delete_hold BEFORE DELETE ON sessions
            WHEN EXISTS(SELECT 1 FROM plugin_archive_changes WHERE session=OLD.id)
            BEGIN SELECT RAISE(ABORT,'Plugin archive transition pending'); END;
            CREATE TRIGGER IF NOT EXISTS plugin_archive_edit AFTER UPDATE OF archived_at ON sessions
            BEGIN UPDATE plugin_links SET archived_by=NULL WHERE session=OLD.id; END;
            CREATE TRIGGER IF NOT EXISTS plugin_delete_link AFTER DELETE ON sessions
            BEGIN DELETE FROM plugin_links WHERE session=OLD.id; END;
        "#).execute(pool).await.map_err(failure)?;
    Ok(())
}

pub(super) async fn links(
    pool: &SqlitePool,
) -> Result<Vec<(String, String, String, String)>, String> {
    sqlx::query_as("SELECT l.plugin,l.session,l.view,l.item FROM plugin_links l JOIN plugin_eligible_chats s ON s.id=l.session WHERE verified=1")
        .fetch_all(pool).await.map_err(failure)
}

pub(super) async fn verified_link(
    pool: &SqlitePool,
    plugin: &str,
    chat: &str,
) -> Result<Option<(String, String)>, String> {
    sqlx::query_as(
        "SELECT l.view, l.item
        FROM plugin_links l
        JOIN plugin_eligible_chats s ON s.id = l.session
        WHERE l.plugin = ? AND l.session = ? AND l.verified = 1",
    )
    .bind(plugin)
    .bind(chat)
    .fetch_optional(pool)
    .await
    .map_err(failure)
}

pub(super) async fn pending_created_link(
    pool: &SqlitePool,
    plugin: &str,
    ticket: &str,
    chat: &str,
    activation: &str,
) -> Result<Option<(String, String)>, String> {
    sqlx::query_as(
        "SELECT l.view, l.item
        FROM plugin_links l
        JOIN plugin_eligible_chats s ON s.id = l.session AND s.selection = l.selection
        WHERE l.plugin = ?
          AND l.ticket = ?
          AND l.session = ?
          AND l.activation = ?
          AND l.verified = 0
          AND l.created_here = 1
          AND l.expires >= unixepoch()",
    )
    .bind(plugin)
    .bind(ticket)
    .bind(chat)
    .bind(activation)
    .fetch_optional(pool)
    .await
    .map_err(failure)
}

// Empty reservations cannot have an owner after process restart. Attached
// pending chats, including failed starts, must survive and be reused.
pub(super) async fn restart(pool: &SqlitePool) -> Result<(), String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(failure)?;
    sqlx::query(
        "DELETE FROM plugin_inserts; DELETE FROM plugin_switches;
        DELETE FROM plugin_links WHERE session IS NULL AND verified=0;
        UPDATE plugin_links SET expires=0 WHERE verified=0",
    )
    .execute(&mut *tx)
    .await
    .map_err(failure)?;
    tx.commit().await.map_err(failure)
}

pub(super) async fn begin(
    pool: &SqlitePool,
    plugin: &str,
    view: &str,
    item: &str,
    activation: &str,
    claim: Option<String>,
    review: Option<&Value>,
) -> Result<Value, String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(failure)?;
    sqlx::query("DELETE FROM plugin_links WHERE plugin=? AND activation<>? AND session IS NULL AND verified=0")
        .bind(plugin).bind(activation).execute(&mut *tx).await.map_err(failure)?;
    sqlx::query("DELETE FROM plugin_switches WHERE expires<unixepoch();
        DELETE FROM plugin_links WHERE verified=0 AND session IS NULL AND expires<unixepoch();
        DELETE FROM plugin_inserts WHERE ticket NOT IN (SELECT ticket FROM plugin_links WHERE session IS NULL)")
        .execute(&mut *tx).await.map_err(failure)?;
    let row = sqlx::query(
        "SELECT session,verified,created_here,selection,ticket,(SELECT ticket FROM plugin_switches WHERE prior=l.ticket) AS switching FROM plugin_links l WHERE plugin=? AND view=? AND item=?",
    )
    .bind(plugin).bind(view).bind(item)
    .fetch_optional(&mut *tx).await.map_err(failure)?;
    let ticket = uuid::Uuid::new_v4().to_string();
    let previous = row
        .as_ref()
        .and_then(|r| r.get::<Option<String>, _>("session"));
    let prior = row.as_ref().map(|r| r.get::<String, _>("ticket"));
    let switching = row
        .as_ref()
        .and_then(|r| r.get::<Option<String>, _>("switching"));
    let verified = row.as_ref().is_some_and(|r| r.get::<bool, _>("verified"));
    if row.is_some() && previous.is_none() {
        return Err("start_pending".into());
    }
    if row.is_none() {
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM plugin_links WHERE plugin=?")
            .bind(plugin)
            .fetch_one(&mut *tx)
            .await
            .map_err(failure)?;
        if count >= 2048 {
            return Err("Sidebar link limit reached".into());
        }
    }
    let mut target = claim.as_ref().or(previous.as_ref());
    let mut missing = false;
    let mut reconnect_previous = false;
    if let Some(chat) = target {
        missing =
            !sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM sessions WHERE id=?)")
                .bind(chat)
                .fetch_one(&mut *tx)
                .await
                .map_err(failure)?;
        if missing && previous.is_some() {
            // A replacement may have been created but its binding interrupted.
            // Never replace an existing verified link with a missing claim.
            reconnect_previous = verified;
            target = previous.as_ref();
            missing = false;
        }
    }
    let mut proposal = json!({"state":"review","plugin":plugin,"view":view,"item":item,
        "activation":activation,"claim":claim,"prior":prior,"switching":switching,"previous":previous,"verified":verified});
    let response = if let Some(chat) = target.filter(|_| !missing) {
        // Refuse foreign links before loading any display metadata.
        let taken: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM plugin_links WHERE session=? AND ticket IS NOT ?)
            OR EXISTS(SELECT 1 FROM plugin_switches WHERE session=? AND prior IS NOT ?)",
        )
        .bind(chat)
        .bind(&prior)
        .bind(chat)
        .bind(&prior)
        .fetch_one(&mut *tx)
        .await
        .map_err(failure)?;
        if taken {
            return Err("link_conflict".into());
        }
        let identity = sqlx::query(
            "SELECT e.selection, s.title, s.created_at, s.updated_at, s.archived_at
            FROM plugin_eligible_chats e JOIN sessions s ON s.id=e.id WHERE e.id=?",
        )
        .bind(chat)
        .fetch_optional(&mut *tx)
        .await
        .map_err(failure)?
        .ok_or("review_required")?;
        let selection: String = identity.get("selection");
        let same = previous.as_ref() == Some(chat);
        if same && verified && !reconnect_previous {
            if switching.is_some() {
                sqlx::query("DELETE FROM plugin_switches WHERE prior=?")
                    .bind(&prior)
                    .execute(&mut *tx)
                    .await
                    .map_err(failure)?;
            }
            if review.is_some() {
                return Err("review_stale".into());
            }
            json!({"state":"bound","sessionId":chat})
        } else {
            let resume = same
                && row
                    .as_ref()
                    .is_some_and(|r| r.get::<bool, _>("created_here"))
                && row
                    .as_ref()
                    .and_then(|r| r.get::<Option<String>, _>("selection"))
                    .as_ref()
                    == Some(&selection);
            if !resume {
                proposal["sessionId"] = json!(chat);
                proposal["selection"] = json!(selection);
                proposal["title"] = json!(identity.get::<Option<String>, _>("title"));
                proposal["created"] = json!(identity.get::<String, _>("created_at"));
                proposal["updated"] = json!(identity.get::<String, _>("updated_at"));
                proposal["archived"] = json!(identity.get::<Option<String>, _>("archived_at"));
                if review.is_none() {
                    return Ok(proposal);
                }
                if review != Some(&proposal) {
                    return Err("review_stale".into());
                }
            } else if review.is_some() {
                return Err("review_stale".into());
            }
            if let Some(prior) = &prior {
                sqlx::query("DELETE FROM plugin_switches WHERE prior=?")
                    .bind(prior)
                    .execute(&mut *tx)
                    .await
                    .map_err(failure)?;
                if same && !verified {
                    sqlx::query("UPDATE plugin_links SET ticket=?,activation=?,selection=?,created_here=?,expires=unixepoch()+600 WHERE ticket=?")
                        .bind(&ticket).bind(activation).bind(selection).bind(resume).bind(prior).execute(&mut *tx).await.map_err(failure)?;
                } else {
                    // Keep the old receipt and privacy filters until binding succeeds.
                    sqlx::query("INSERT INTO plugin_switches(prior,ticket,session,activation,selection,expires) VALUES(?,?,?,?,?,unixepoch()+600)")
                        .bind(prior).bind(&ticket).bind(chat).bind(activation).bind(selection).execute(&mut *tx).await.map_err(failure)?;
                }
            } else {
                sqlx::query("INSERT INTO plugin_links(plugin,view,item,ticket,activation,session,selection,created_here,expires) VALUES(?,?,?,?,?,?,?,0,unixepoch()+600)")
                    .bind(plugin).bind(view).bind(item).bind(&ticket).bind(activation).bind(chat).bind(selection).execute(&mut *tx).await.map_err(failure)?;
            }
            json!({"state":"pending","sessionId":chat,"ticket":ticket})
        }
    } else {
        if missing {
            proposal["state"] = json!("replace");
            if review.is_none() {
                return Ok(proposal);
            }
            if review != Some(&proposal) {
                return Err("review_stale".into());
            }
        } else if review.is_some() {
            return Err("review_stale".into());
        }
        sqlx::query("INSERT INTO plugin_links(plugin,view,item,ticket,activation,expires) VALUES(?,?,?,?,?,unixepoch()+600)")
            .bind(plugin).bind(view).bind(item).bind(&ticket).bind(activation).execute(&mut *tx).await.map_err(failure)?;
        json!({"state":"create","ticket":ticket})
    };
    tx.commit().await.map_err(failure)?;
    Ok(response)
}

pub(super) async fn created(
    pool: &SqlitePool,
    ticket: &str,
    chat: Option<&str>,
    activation: &str,
) -> Result<Value, String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(failure)?;
    let response = if let Some(chat) = chat {
        let result=sqlx::query("UPDATE plugin_links SET session=?,selection=COALESCE(selection,(SELECT json_array(harness,account_id) FROM sessions WHERE id=?)) WHERE ticket=? AND activation=? AND verified=0 AND expires>=unixepoch() AND
            NOT EXISTS(SELECT 1 FROM plugin_switches WHERE session=?) AND (session=? OR (session IS NULL AND EXISTS(SELECT 1 FROM plugin_inserts i JOIN plugin_eligible_chats s ON s.id=i.session
             WHERE i.ticket=? AND i.session=? AND s.harness=i.harness AND s.account_id IS i.account)))")
            .bind(chat).bind(chat).bind(ticket).bind(activation).bind(chat).bind(chat).bind(ticket).bind(chat).execute(&mut *tx).await.map_err(failure)?;
        if result.rows_affected() != 1 {
            return Err("review_required".into());
        }
        json!({"state":"pending","ticket":ticket,"sessionId":chat})
    } else {
        sqlx::query("DELETE FROM plugin_switches WHERE ticket=?")
            .bind(ticket)
            .execute(&mut *tx)
            .await
            .map_err(failure)?;
        sqlx::query("DELETE FROM plugin_links WHERE ticket=? AND verified=0 AND (session IS NULL OR created_here=0)")
            .bind(ticket)
            .execute(&mut *tx)
            .await
            .map_err(failure)?;
        json!({"state":"cancelled"})
    };
    sqlx::query("DELETE FROM plugin_inserts WHERE ticket=?")
        .bind(ticket)
        .execute(&mut *tx)
        .await
        .map_err(failure)?;
    tx.commit().await.map_err(failure)?;
    Ok(response)
}

pub(super) async fn transition(
    pool: &SqlitePool,
    id: &str,
    op: &str,
    previous: &str,
    next: &str,
) -> Result<(), String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(failure)?;
    sqlx::query("INSERT INTO plugin_transitions VALUES(?,?,?,?)")
        .bind(id)
        .bind(op)
        .bind(previous)
        .bind(next)
        .execute(&mut *tx)
        .await
        .map_err(failure)?;
    let candidates=sqlx::query("SELECT s.id,s.archived_at,s.updated_at,l.archived_by FROM plugin_links l JOIN plugin_eligible_chats s ON s.id=l.session
        WHERE l.plugin=? AND l.verified=1 AND l.created_here=1")
        .bind(id).fetch_all(&mut *tx).await.map_err(failure)?;
    let now = crate::services::agent_host::protocol::now_iso();
    for row in candidates {
        let chat: String = row.get("id");
        let before: Option<String> = row.get("archived_at");
        let by: Option<String> = row.get("archived_by");
        let after = if op == "enable" {
            if by.is_none() || before != by {
                continue;
            }
            None
        } else {
            if before.is_some() {
                continue;
            }
            Some(&now)
        };
        archive(&mut tx, &chat, after, after, &now).await?;
        sqlx::query("INSERT INTO plugin_archive_changes VALUES(?,?,?,?,?,?)")
            .bind(id)
            .bind(chat)
            .bind(before)
            .bind(after)
            .bind(by)
            .bind(row.get::<String, _>("updated_at"))
            .execute(&mut *tx)
            .await
            .map_err(failure)?;
    }
    tx.commit().await.map_err(failure)
}

async fn archive(
    tx: &mut sqlx::SqliteConnection,
    chat: &str,
    at: Option<&String>,
    by: Option<&String>,
    updated: &str,
) -> Result<(), String> {
    let result = sqlx::query("UPDATE sessions SET archived_at=?,updated_at=? WHERE id=?")
        .bind(at)
        .bind(updated)
        .bind(chat)
        .execute(&mut *tx)
        .await
        .map_err(failure)?;
    if result.rows_affected() != 1 {
        return Err("Sidebar recovery required".into());
    }
    sqlx::query("UPDATE plugin_links SET archived_by=? WHERE session=?")
        .bind(by)
        .bind(chat)
        .execute(&mut *tx)
        .await
        .map_err(failure)?;
    Ok(())
}

pub(super) async fn recover(pool: &SqlitePool, registry: &Registry) -> Result<(), String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(failure)?;
    for row in sqlx::query("SELECT * FROM plugin_transitions")
        .fetch_all(&mut *tx)
        .await
        .map_err(failure)?
    {
        let id: String = row.get("plugin");
        let record = registry
            .record(&PluginId::parse(&id).ok_or("Invalid transition")?)
            .map_err(|_| "Sidebar recovery required")?
            .ok_or("Sidebar recovery required")?;
        let committed = record.generation == row.get::<String, _>("generation");
        if !committed && record.generation != row.get::<String, _>("previous") {
            return Err("Sidebar recovery required".into());
        }
        let changes=sqlx::query("SELECT c.*,s.archived_at FROM plugin_archive_changes c LEFT JOIN sessions s ON s.id=c.session WHERE c.plugin=?")
            .bind(&id).fetch_all(&mut *tx).await.map_err(failure)?;
        sqlx::query("DELETE FROM plugin_transitions WHERE plugin=?")
            .bind(&id)
            .execute(&mut *tx)
            .await
            .map_err(failure)?;
        if !committed {
            for change in changes {
                if change.get::<Option<String>, _>("applied")
                    != change.get::<Option<String>, _>("archived_at")
                {
                    return Err("Sidebar recovery required".into());
                }
                archive(
                    &mut tx,
                    change.get("session"),
                    change.get::<Option<String>, _>("prior").as_ref(),
                    change.get::<Option<String>, _>("attribution").as_ref(),
                    change.get("updated"),
                )
                .await?;
            }
        } else if row.get::<String, _>("operation") == "uninstall" {
            sqlx::query("DELETE FROM plugin_inserts WHERE ticket IN (SELECT ticket FROM plugin_links WHERE plugin=?)").bind(&id).execute(&mut *tx).await.map_err(failure)?;
            sqlx::query("DELETE FROM plugin_links WHERE plugin=?")
                .bind(&id)
                .execute(&mut *tx)
                .await
                .map_err(failure)?;
        }
    }
    tx.commit().await.map_err(failure)
}

pub(crate) async fn restore(pool: &SqlitePool, plugin: &str, chat: &str) -> Result<bool, String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(failure)?;
    let ok:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM plugin_eligible_chats s JOIN plugin_links l ON l.session=s.id WHERE s.id=? AND l.plugin=? AND verified=1)")
            .bind(chat).bind(plugin).fetch_one(&mut *tx).await.map_err(failure)?;
    if !ok {
        return Err("review_required".into());
    }
    sqlx::query(
        "UPDATE sessions SET archived_at=NULL,updated_at=? WHERE id=? AND archived_at IS NOT NULL",
    )
    .bind(crate::services::agent_host::protocol::now_iso())
    .bind(chat)
    .execute(&mut *tx)
    .await
    .map_err(failure)?;
    tx.commit().await.map_err(failure)?;
    Ok(true)
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::registry::{
        tests::{install, yes},
        Action,
    };
    use super::*;

    pub async fn fixture() -> SqlitePool {
        let db = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::query("CREATE TABLE sessions(id TEXT PRIMARY KEY,title TEXT DEFAULT 'Garden notes',created_at TEXT DEFAULT '2026-04-02',harness TEXT DEFAULT 'local',account_id TEXT,hidden INTEGER DEFAULT 0,archived_at TEXT,updated_at TEXT DEFAULT 'original');
            CREATE TABLE session_execution_owners(session_id TEXT);INSERT INTO sessions(id) VALUES('ordinary')").execute(&db).await.unwrap();
        initialize(&db).await.unwrap();
        db
    }

    #[tokio::test]
    async fn audit_m_1_regression() {
        let db = fixture().await;
        let dir = tempfile::tempdir().unwrap();
        save(
            &dir.path().join("sidebar-chats.json"),
            &json!({"echo":["ordinary"]}),
        )
        .unwrap();
        sqlx::query(
            "INSERT INTO sessions(id, hidden) VALUES('hidden',1),('task',0),('benchmark',0);
            INSERT INTO session_execution_owners VALUES('task'),('benchmark')",
        )
        .execute(&db)
        .await
        .unwrap();
        for _ in 0..2 {
            let mut state = SidebarChats::default();
            for chat in ["ordinary", "hidden", "task", "benchmark", "missing"] {
                let mut rows = json!([{"id":"claim","chatId":chat}]);
                state.list("echo", "view", &mut rows).unwrap();
                assert_eq!(rows, json!([{"id":"claim"}]));
                let claim = state.claim("echo", "view", "claim").unwrap();
                let decision = begin(&db, "echo", "view", "claim", "1", claim, None).await;
                match chat {
                    "ordinary" => assert_eq!(decision.unwrap()["state"], "review"),
                    "missing" => assert_eq!(decision.unwrap()["state"], "replace"),
                    _ => assert!(decision.is_err()),
                }
                assert_eq!(
                    sqlx::query_scalar::<_, i64>("SELECT count(*) FROM plugin_links")
                        .fetch_one(&db)
                        .await
                        .unwrap(),
                    0
                );
                assert!(restore(&db, "echo", chat).await.is_err());
            }
            assert!(state.get("echo").is_empty());
            assert!(links(&db).await.unwrap().is_empty());
        }
    }

    #[tokio::test]
    async fn only_new_eligible_chat_can_be_attached_to_a_pending_item() {
        let db = fixture().await;
        let mut state = SidebarChats::default();
        let mut rows = json!([{"id":" item ","chatId":"ordinary"}]);
        state.list("echo", "view", &mut rows).unwrap();
        assert_eq!(rows, json!([{"id":" item "}]));
        assert_eq!(
            begin(
                &db,
                "echo",
                "view",
                " item ",
                "1",
                state.claim("echo", "view", " item ").unwrap(),
                None
            )
            .await
            .unwrap()["state"],
            "review"
        );
        assert!(state.list("echo", "view", &mut json!(42)).is_err());
        assert!(state
            .list("echo", "view", &mut json!([{"id":"a"},{"id":"a"}]))
            .is_err());
        let receipt = begin(&db, "echo", "view", " item ", "1", None, None)
            .await
            .unwrap();
        let ticket = receipt["ticket"].as_str().unwrap();
        assert!(created(&db, ticket, Some("ordinary"), "1").await.is_err());
        sqlx::query("INSERT INTO sessions(id) VALUES('fresh'),('owned'); INSERT INTO session_execution_owners VALUES('owned')").execute(&db).await.unwrap();
        assert!(created(&db, ticket, Some("owned"), "1").await.is_err());
        assert!(created(&db, ticket, Some("fresh"), "2").await.is_err());
        created(&db, ticket, Some("fresh"), "1").await.unwrap();
        assert!(links(&db).await.unwrap().is_empty());
        let retry = begin(&db, "echo", "view", " item ", "2", None, None)
            .await
            .unwrap();
        assert_eq!(retry["sessionId"], "fresh");
        sqlx::query("UPDATE sessions SET account_id='different' WHERE id='fresh'")
            .execute(&db)
            .await
            .unwrap();
        assert_eq!(
            begin(&db, "echo", "view", " item ", "2", None, None)
                .await
                .unwrap()["state"],
            "review"
        );
        assert!(restore(&db, "echo", "fresh").await.is_err());
    }

    #[tokio::test]
    async fn expired_empty_start_releases_its_capture_and_allows_retry() {
        let db = fixture().await;
        let start = || begin(&db, "echo", "view", "item", "1", None, None);
        let first = start().await.unwrap();
        assert!(start().await.is_err());
        sqlx::query("INSERT INTO sessions(id) VALUES('other'); UPDATE plugin_links SET expires=0")
            .execute(&db)
            .await
            .unwrap();
        let next = start().await.unwrap();
        assert_ne!(first["ticket"], next["ticket"]);
        assert!(
            created(&db, next["ticket"].as_str().unwrap(), Some("other"), "1")
                .await
                .is_err()
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM plugin_inserts")
                .fetch_one(&db)
                .await
                .unwrap(),
            0
        );
    }

    #[tokio::test]
    async fn deleted_chat_requires_explicit_replacement_and_resumes_only_its_own_start() {
        let db = fixture().await;
        sqlx::query("INSERT INTO plugin_links(plugin,view,item,ticket,activation,session,verified,expires) VALUES('echo','view','other','old','1','ordinary',1,0)")
            .execute(&db).await.unwrap();
        let start = |approval| {
            begin(
                &db,
                "echo",
                "view",
                "item",
                "1",
                Some("ordinary".into()),
                approval,
            )
        };
        assert_eq!(start(None).await.unwrap_err(), "link_conflict");
        sqlx::query("DELETE FROM sessions WHERE id='ordinary'")
            .execute(&db)
            .await
            .unwrap();
        let missing = start(None).await.unwrap();
        assert_eq!(missing["state"], "replace");
        assert!(missing.get("title").is_none());
        sqlx::query("INSERT INTO sessions(id,hidden) VALUES('ordinary',1)")
            .execute(&db)
            .await
            .unwrap();
        assert!(start(Some(&missing)).await.is_err());
        sqlx::query("DELETE FROM sessions WHERE id='ordinary'")
            .execute(&db)
            .await
            .unwrap();
        let empty = start(Some(&missing)).await.unwrap();
        assert_eq!(empty["state"], "create");
        created(&db, empty["ticket"].as_str().unwrap(), None, "")
            .await
            .unwrap();
        let abandoned = start(Some(&missing)).await.unwrap();
        restart(&db).await.unwrap();
        let receipt = start(Some(&missing)).await.unwrap();
        assert_ne!(abandoned["ticket"], receipt["ticket"]);
        sqlx::query("INSERT INTO sessions(id) VALUES('replacement')")
            .execute(&db)
            .await
            .unwrap();
        let ticket = receipt["ticket"].as_str().unwrap();
        created(&db, ticket, Some("replacement"), "1")
            .await
            .unwrap();
        restart(&db).await.unwrap();
        let resumed = start(None).await.unwrap();
        assert_eq!(resumed["sessionId"], "replacement");
        assert_ne!(resumed["ticket"], ticket);
        assert!(links(&db).await.unwrap().is_empty());
    }

    async fn archive_fixture() -> SqlitePool {
        let db = fixture().await;
        sqlx::query(
            "INSERT INTO sessions(id) VALUES('a'),('b'),('owned'),('hidden'),('prior');
            UPDATE sessions SET archived_at='prior' WHERE id='prior';
            UPDATE sessions SET hidden=1 WHERE id='hidden';
            INSERT INTO session_execution_owners VALUES('owned');
            INSERT INTO plugin_links(plugin,view,item,ticket,activation,session,verified,expires)
            SELECT 'echo','view',id,id,'1',id,1,0 FROM sessions WHERE id!='ordinary';",
        )
        .execute(&db)
        .await
        .unwrap();
        let review = begin(
            &db,
            "echo",
            "view",
            "legacy",
            "1",
            Some("ordinary".into()),
            None,
        )
        .await
        .unwrap();
        begin(
            &db,
            "echo",
            "view",
            "legacy",
            "1",
            Some("ordinary".into()),
            Some(&review),
        )
        .await
        .unwrap();
        sqlx::query("UPDATE plugin_links SET verified=1 WHERE item='legacy'")
            .execute(&db)
            .await
            .unwrap();
        db
    }

    #[tokio::test]
    async fn audit_native_09_regression() {
        let db = archive_fixture().await;
        let dir = tempfile::tempdir().unwrap();
        let mut registry = Registry::new(dir.path());
        let first = install(&mut registry, dir.path(), "1.0.0", 1, &["ui"]);
        sqlx::query(
            "CREATE TRIGGER fault BEFORE UPDATE OF archived_at ON sessions
            WHEN (SELECT COUNT(*) FROM plugin_archive_changes) = 1
            BEGIN SELECT RAISE(ABORT,'write refused'); END;",
        )
        .execute(&db)
        .await
        .unwrap();
        let consent = yes(&mut registry, Action::Disable);
        let disable = || {
            transition(
                &db,
                "echo",
                "disable",
                &first.generation,
                &consent.generation,
            )
        };
        assert!(disable().await.is_err());
        let changed = || {
            sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM sessions WHERE updated_at!='original'",
            )
            .fetch_one(&db)
        };
        assert_eq!(changed().await.unwrap(), 0);
        sqlx::query("DROP TRIGGER fault")
            .execute(&db)
            .await
            .unwrap();
        disable().await.unwrap();
        assert_eq!(changed().await.unwrap(), 2);
        assert!(sqlx::query("DELETE FROM sessions WHERE id='a'")
            .execute(&db)
            .await
            .is_err());
        let record = dir.path().join("plugins/echo/registry.json");
        let previous = std::fs::read(&record).unwrap();
        std::fs::write(&record, b"{").unwrap();
        assert!(recover(&db, &registry).await.is_err());
        assert_eq!(changed().await.unwrap(), 2);
        std::fs::write(&record, previous).unwrap();
        recover(&db, &Registry::new(dir.path())).await.unwrap();
        assert_eq!(changed().await.unwrap(), 0);
        let archived: Vec<String> =
            sqlx::query_scalar("SELECT id FROM sessions WHERE archived_at IS NOT NULL")
                .fetch_all(&db)
                .await
                .unwrap();
        assert_eq!(archived, ["prior"]);
    }

    #[tokio::test]
    async fn audit_native_09_control() {
        let db = archive_fixture().await;
        let dir = tempfile::tempdir().unwrap();
        let mut registry = Registry::new(dir.path());
        let first = install(&mut registry, dir.path(), "1.0.0", 1, &["ui"]);
        let id = PluginId::parse("echo").unwrap();
        let consent = yes(&mut registry, Action::Disable);
        transition(
            &db,
            "echo",
            "disable",
            &first.generation,
            &consent.generation,
        )
        .await
        .unwrap();
        let off = registry.disable(&id, consent).unwrap();
        recover(&db, &registry).await.unwrap();
        sqlx::query("UPDATE sessions SET archived_at=archived_at WHERE id='a'")
            .execute(&db)
            .await
            .unwrap();
        let consent = yes(&mut registry, Action::Enable);
        transition(&db, "echo", "enable", &off.generation, &consent.generation)
            .await
            .unwrap();
        let on = registry.enable(&id, consent).unwrap();
        recover(&db, &registry).await.unwrap();
        let archived: Vec<String> =
            sqlx::query_scalar("SELECT id FROM sessions WHERE archived_at IS NOT NULL ORDER BY id")
                .fetch_all(&db)
                .await
                .unwrap();
        assert_eq!(archived, ["a", "prior"]);
        assert!(restore(&db, "echo", "owned").await.is_err());
        assert!(restore(&db, "echo", "a").await.unwrap());
        let consent = yes(&mut registry, Action::Uninstall);
        transition(
            &db,
            "echo",
            "uninstall",
            &on.generation,
            &consent.generation,
        )
        .await
        .unwrap();
        registry.uninstall(&id, consent).unwrap();
        recover(&db, &registry).await.unwrap();
        assert!(links(&db).await.unwrap().is_empty());
        let archived: Vec<String> =
            sqlx::query_scalar("SELECT id FROM sessions WHERE archived_at IS NOT NULL ORDER BY id")
                .fetch_all(&db)
                .await
                .unwrap();
        assert_eq!(archived, ["a", "b", "prior"]);
    }
}
