//! The host's rows of the agents that run inside harnesses, and their chats.

use std::collections::HashMap;

use serde_json::json;
use sqlx::{sqlite::SqliteRow, Row};

use super::{Advance, AgentState, HarnessAgent, Outcome};
use crate::services::agent_host::protocol::now_iso;
use crate::services::agent_host::store::{SessionRecord, SessionStore};

type Result<T> = std::result::Result<T, String>;

/// The chats of the agents under the chat bound to it, at any depth.
const UNDER: &str = "WITH RECURSIVE under(id) AS (SELECT session_id FROM harness_agents WHERE parent_session_id = ? UNION SELECT a.session_id FROM harness_agents a JOIN under ON a.parent_session_id = under.id) SELECT id FROM under";

fn failed_to(what: &'static str) -> impl Fn(sqlx::Error) -> String {
    move |error| format!("failed to {what}: {error}")
}

fn read_state(value: &str) -> Result<AgentState> {
    [
        AgentState::Running,
        AgentState::Completed,
        AgentState::Failed,
        AgentState::Stopped,
        AgentState::Interrupted,
    ]
    .into_iter()
    .find(|state| state.as_str() == value)
    .ok_or_else(|| format!("unknown state of an agent: {value}"))
}

fn read_outcome(value: &str) -> Result<Outcome> {
    [Outcome::Answered, Outcome::Failed, Outcome::Interrupted]
        .into_iter()
        .find(|outcome| outcome.as_str() == value)
        .ok_or_else(|| format!("unknown outcome of an agent: {value}"))
}

fn read_agent(row: &SqliteRow) -> Result<HarnessAgent> {
    Ok(HarnessAgent {
        session_id: row.get("session_id"),
        root_session_id: row.get("root_session_id"),
        parent_session_id: row.get("parent_session_id"),
        agent_id: row.get("agent_id"),
        kind: row.get("kind"),
        tool_call_id: row.get("tool_call_id"),
        run_id: row.get("run_id"),
        run_name: row.get("run_name"),
        phase: row.get("phase"),
        task_id: row.get("task_id"),
        state: read_state(row.get("state"))?,
        failure: row.get("failure"),
        record_path: row.get("record_path"),
        record_offset: row.get::<i64, _>("record_offset").max(0) as u64,
        message_id: row.get("message_id"),
        outcome: row
            .get::<Option<&str>, _>("outcome")
            .map(read_outcome)
            .transpose()?,
        started_at: row.get("started_at"),
        ended_at: row.get("ended_at"),
        removed: row.get::<i64, _>("removed") != 0,
        open_calls: HashMap::new(),
    })
}

impl SessionStore {
    /// Every agent of the chat `root` at any depth, those whose chat was
    /// deleted included.
    pub(in crate::services::agent_host) async fn harness_agents_of(
        &self,
        root: &str,
    ) -> Result<Vec<HarnessAgent>> {
        sqlx::query("SELECT * FROM harness_agents WHERE root_session_id = ? ORDER BY started_at")
            .bind(root)
            .fetch_all(&self.pool)
            .await
            .map_err(failed_to("read the agents of a chat"))?
            .iter()
            .map(read_agent)
            .collect()
    }

    /// The agent whose own chat `session_id` is, if it is one's.
    pub(in crate::services::agent_host) async fn harness_agent(
        &self,
        session_id: &str,
    ) -> Result<Option<HarnessAgent>> {
        sqlx::query("SELECT * FROM harness_agents WHERE session_id = ? AND removed = 0")
            .bind(session_id)
            .fetch_optional(&self.pool)
            .await
            .map_err(failed_to("read an agent"))?
            .as_ref()
            .map(read_agent)
            .transpose()
    }

    /// The chats of the agents of the chat `root` at any depth, archived ones
    /// included, each with its agent.
    pub(in crate::services::agent_host) async fn harness_agent_chats_of(
        &self,
        root: &str,
    ) -> Result<Vec<(SessionRecord, HarnessAgent)>> {
        self.harness_agent_chats("a.root_session_id = ?", root)
            .await
    }

    /// Those of the chats `ids` that are agents' own, each with its agent.
    pub(in crate::services::agent_host) async fn harness_agent_chats_among(
        &self,
        ids: &[&str],
    ) -> Result<Vec<(SessionRecord, HarnessAgent)>> {
        self.harness_agent_chats(
            "a.session_id IN (SELECT value FROM json_each(?))",
            &json!(ids).to_string(),
        )
        .await
    }

    async fn harness_agent_chats(
        &self,
        which: &'static str,
        bound: &str,
    ) -> Result<Vec<(SessionRecord, HarnessAgent)>> {
        sqlx::query(&format!(
            "SELECT s.*, a.* FROM harness_agents a JOIN sessions s ON s.id = a.session_id WHERE {which} AND a.removed = 0 ORDER BY a.started_at"
        ))
        .bind(bound)
        .fetch_all(&self.pool)
        .await
        .map_err(failed_to("read the chats of agents"))?
        .iter()
        .map(|row| Ok((Self::row_to_session(row), read_agent(row)?)))
        .collect()
    }

    /// The chats that have an agent kept as at work.
    pub(in crate::services::agent_host) async fn chats_with_harness_agents_at_work(
        &self,
    ) -> Result<Vec<String>> {
        sqlx::query_scalar(
            "SELECT DISTINCT root_session_id FROM harness_agents WHERE state = 'running' AND removed = 0",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(failed_to("list the chats with agents at work"))
    }

    /// Store what a part of a look adds, all of it or nothing. Returns the ids
    /// of each advance's events, `None` for an agent whose chat was deleted
    /// meanwhile, which gains nothing.
    pub(in crate::services::agent_host) async fn store_harness_advances(
        &self,
        part: &[Advance],
    ) -> Result<Vec<Option<Vec<i64>>>> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(failed_to("start storing agents"))?;
        let mut stored = Vec::with_capacity(part.len());
        for advance in part {
            let Advance {
                agent, chat, gain, ..
            } = advance;
            if let Some(chat) = chat {
                Self::insert_session_query(chat)
                    .execute(&mut *tx)
                    .await
                    .map_err(failed_to("add the chat of an agent"))?;
                sqlx::query("INSERT INTO harness_agents (session_id, root_session_id, parent_session_id, agent_id, kind, run_id, state, record_path, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
                    .bind(&agent.session_id)
                    .bind(&agent.root_session_id)
                    .bind(&agent.parent_session_id)
                    .bind(&agent.agent_id)
                    .bind(&agent.kind)
                    .bind(&agent.run_id)
                    .bind(agent.state.as_str())
                    .bind(&agent.record_path)
                    .bind(&agent.started_at)
                    .execute(&mut *tx)
                    .await
                    .map_err(failed_to("add an agent"))?;
            }
            let updated = sqlx::query("UPDATE harness_agents SET tool_call_id = ?, run_name = ?, phase = ?, task_id = ?, state = ?, failure = ?, record_offset = ?, message_id = ?, outcome = ?, ended_at = ? WHERE session_id = ? AND removed = 0")
                .bind(&agent.tool_call_id)
                .bind(&agent.run_name)
                .bind(&agent.phase)
                .bind(&agent.task_id)
                .bind(agent.state.as_str())
                .bind(&agent.failure)
                .bind(agent.record_offset as i64)
                .bind(&agent.message_id)
                .bind(agent.outcome.map(Outcome::as_str))
                .bind(&agent.ended_at)
                .bind(&agent.session_id)
                .execute(&mut *tx)
                .await
                .map_err(failed_to("update an agent"))?;
            if updated.rows_affected() == 0 {
                stored.push(None);
                continue;
            }
            let mut ids = Vec::with_capacity(gain.events.len());
            for (created_at, event) in &gain.events {
                let inserted = sqlx::query("INSERT INTO session_events (session_id, created_at, payload_json) VALUES (?, ?, ?)")
                    .bind(&agent.session_id)
                    .bind(created_at)
                    .bind(event.to_string())
                    .execute(&mut *tx)
                    .await
                    .map_err(failed_to("store what an agent did"))?;
                ids.push(inserted.last_insert_rowid());
            }
            if let (None, Some(last_at)) = (chat, &gain.last_at) {
                sqlx::query("UPDATE sessions SET updated_at = MAX(updated_at, ?), last_message_at = ?, message_count = message_count + ?, last_snippet = COALESCE(?, last_snippet), model_id = COALESCE(?, model_id), reasoning_effort = COALESCE(?, reasoning_effort) WHERE id = ?")
                    .bind(last_at)
                    .bind(last_at)
                    .bind(gain.messages)
                    .bind(&gain.snippet)
                    .bind(&gain.model)
                    .bind(&gain.effort)
                    .bind(&agent.session_id)
                    .execute(&mut *tx)
                    .await
                    .map_err(failed_to("update the chat of an agent"))?;
            }
            stored.push(Some(ids));
        }
        tx.commit().await.map_err(failed_to("store agents"))?;
        Ok(stored)
    }

    /// Archive the chats of agents that ended before `before`, each once: one
    /// the operator takes back out of the archive stays. Returns them.
    pub(in crate::services::agent_host) async fn put_ended_harness_agents_away(
        &self,
        before: &str,
    ) -> Result<Vec<String>> {
        self.put_harness_agents_away(
            "state != 'running' AND put_away = 0 AND ended_at < ?",
            before,
        )
        .await
    }

    /// Archive the chats of the agents under the chat `id`, which is archived
    /// itself. Returns them.
    pub(in crate::services::agent_host) async fn put_harness_agents_under_away(
        &self,
        id: &str,
    ) -> Result<Vec<String>> {
        self.put_harness_agents_away(&format!("session_id IN ({UNDER})"), id)
            .await
    }

    async fn put_harness_agents_away(&self, which: &str, bound: &str) -> Result<Vec<String>> {
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(failed_to("start archiving agents"))?;
        let away: Vec<String> = sqlx::query_scalar(&format!(
            "UPDATE harness_agents SET put_away = 1 WHERE {which} AND removed = 0 RETURNING session_id"
        ))
        .bind(bound)
        .fetch_all(&mut *tx)
        .await
        .map_err(failed_to("choose the agents to archive"))?;
        sqlx::query("UPDATE sessions SET archived_at = ? WHERE archived_at IS NULL AND id IN (SELECT value FROM json_each(?))")
            .bind(now_iso())
            .bind(json!(away).to_string())
            .execute(&mut *tx)
            .await
            .map_err(failed_to("archive the chats of agents"))?;
        tx.commit().await.map_err(failed_to("archive agents"))?;
        Ok(away)
    }

    /// The chats of the agents under the chat `id`, at any depth.
    pub(in crate::services::agent_host) async fn harness_agent_chats_under(
        connection: &mut sqlx::SqliteConnection,
        id: &str,
    ) -> Result<Vec<String>> {
        sqlx::query_scalar(UNDER)
            .bind(id)
            .fetch_all(connection)
            .await
            .map_err(failed_to("list the agents under a chat"))
    }
}
