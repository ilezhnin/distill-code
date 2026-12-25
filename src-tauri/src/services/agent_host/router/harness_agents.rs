//! Following the agents chats run inside their harness, each shown as a chat
//! of its own (`agent_host/harness_agents.rs` reads and keeps them).
use super::*;
use crate::services::agent_host::harness_agents::{
    follows, AgentSession, AgentState, Follow, HarnessAgent,
};
use crate::services::agent_host::{antigravity, kimi};
use crate::services::flock_root;
use std::collections::hash_map::Entry;
use std::collections::HashSet;
use std::time::{Duration, Instant, SystemTime};

/// How often the host checks whose agents to look at. An agent at work is
/// looked at every time.
const TICK: Duration = Duration::from_secs(1);
/// How long the host leaves a chat no agent of which is at work, while the
/// chat's own agent is and may start some, and while it is not.
const TURN_LOOK_INTERVAL: Duration = Duration::from_secs(2);
const IDLE_LOOK_INTERVAL: Duration = Duration::from_secs(20);
/// How long an agent that ended stays in the list of chats.
const LISTED_AFTER_END: Duration = Duration::from_secs(30 * 60);
const TIDY_INTERVAL: Duration = Duration::from_secs(60);
/// Looks under way at a time. The first one at an old chat may read gigabytes.
static LOOKS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);

/// What the host holds in memory of the agents chats run in their harnesses.
#[derive(Default)]
pub(super) struct HarnessFollows {
    /// Each chat looked at since the app started. A look holds the chat's, so
    /// two never store the same work twice.
    chats: Mutex<HashMap<String, Arc<Mutex<Follow>>>>,
    /// The agents' chats the app has open, which it gets live updates of.
    shown: StdMutex<HashSet<String>>,
}

/// A chat whose agent session is open.
struct Watch {
    session: AgentSession,
    generation: u64,
    /// The process of `generation` took the chat no earlier than this.
    since: SystemTime,
    look: Option<tokio::task::JoinHandle<bool>>,
    looked: Option<Instant>,
    at_work: bool,
}

impl Watch {
    fn new(session: AgentSession, generation: u64) -> Self {
        Self {
            session,
            generation,
            since: SystemTime::now() - 2 * TICK,
            look: None,
            looked: None,
            at_work: false,
        }
    }

    /// Whether it is time for another look. `in_turn`: the chat's own agent is
    /// at work.
    async fn is_due(&mut self, in_turn: bool) -> bool {
        if let Some(look) = self.look.take_if(|look| look.is_finished()) {
            self.at_work = look.await.unwrap_or(false);
            self.looked = Some(Instant::now());
        }
        let interval = match (self.at_work, in_turn) {
            (true, _) => Duration::ZERO,
            (false, true) => TURN_LOOK_INTERVAL,
            (false, false) => IDLE_LOOK_INTERVAL,
        };
        self.look.is_none()
            && self
                .looked
                .is_none_or(|looked| looked.elapsed() >= interval)
    }
}

impl Inner {
    pub(super) async fn follow_harness_agents_periodically(host: Weak<Inner>) {
        if let Some(host) = host.upgrade() {
            host.close_harness_agents_left_at_work().await;
        }
        let mut watches: HashMap<String, Watch> = HashMap::new();
        let mut tidied = Instant::now();
        loop {
            tokio::time::sleep(TICK).await;
            let Some(host) = host.upgrade() else {
                return;
            };
            host.watch_harness_agents(&mut watches).await;
            if tidied.elapsed() >= TIDY_INTERVAL {
                tidied = Instant::now();
                match host.put_ended_harness_agents_away().await {
                    Ok(away) => host.announce_harness_agents(&away).await,
                    Err(error) => log::warn!("[agent-host] {error}"),
                }
            }
        }
    }

    /// The agents the last run of the app left at work went down with it.
    async fn close_harness_agents_left_at_work(self: &Arc<Self>) {
        let chats = match self.store.chats_with_harness_agents_at_work().await {
            Ok(chats) => chats,
            Err(error) => {
                log::warn!("[agent-host] {error}");
                return;
            }
        };
        for chat in chats {
            match self.store.get_session(&chat).await {
                Ok(Some(record)) => {
                    let session = self.stored_agent_session(&record).await;
                    tokio::spawn(Arc::clone(self).look_at_harness_agents(chat, session, None));
                }
                Ok(None) => {}
                Err(error) => log::warn!("[agent-host] {error}"),
            }
        }
    }

    /// Look at the agents of every chat it is time for, and once more at those
    /// of a chat that let go of its agent session: they went down with it.
    async fn watch_harness_agents(self: &Arc<Self>, watches: &mut HashMap<String, Watch>) {
        struct Open {
            harness: String,
            account_id: Option<String>,
            bridge_session_id: String,
            generation: u64,
            in_turn: bool,
        }
        let open: HashMap<String, Open> = {
            let mut sessions = self.sessions.lock().await;
            for (id, watch) in watches.iter() {
                if watch.at_work {
                    // A chat let go of as idle would take its agents along.
                    if let Some(runtime) = sessions.get_mut(id) {
                        runtime.touch();
                    }
                }
            }
            sessions
                .iter()
                .filter(|(_, runtime)| {
                    follows(&runtime.harness)
                        && runtime.execution_profile.is_none()
                        && !runtime.loading
                })
                .map(|(id, runtime)| {
                    let open = Open {
                        harness: runtime.harness.clone(),
                        account_id: runtime.account_id.clone(),
                        bridge_session_id: runtime.bridge_session_id.clone(),
                        generation: runtime.generation,
                        in_turn: runtime.run.is_some() || runtime.background.is_busy(),
                    };
                    (id.clone(), open)
                })
                .collect()
        };
        watches.retain(|id, watch| {
            let kept = open.get(id).is_some_and(|open| {
                open.generation == watch.generation && open.bridge_session_id == watch.session.id
            });
            if !kept {
                let session = Some(watch.session.clone());
                tokio::spawn(Arc::clone(self).look_at_harness_agents(id.clone(), session, None));
            }
            kept
        });
        for (id, open) in open {
            let watch = match watches.entry(id.clone()) {
                Entry::Occupied(watch) => watch.into_mut(),
                Entry::Vacant(none) => {
                    let session = self
                        .agent_session(open.bridge_session_id, open.harness, open.account_id)
                        .await;
                    none.insert(Watch::new(session, open.generation))
                }
            };
            if watch.is_due(open.in_turn).await {
                let look = Arc::clone(self).look_at_harness_agents(
                    id,
                    Some(watch.session.clone()),
                    Some(watch.since),
                );
                watch.look = Some(tokio::spawn(look));
            }
        }
    }

    async fn agent_session(
        &self,
        id: String,
        harness: String,
        account_id: Option<String>,
    ) -> AgentSession {
        let home = self
            .cli_home(&harness, account_id.as_deref())
            .await
            .unwrap_or_else(|error| {
                log::warn!("[agent-host] no home to read the agents of {harness} from: {error}");
                None
            });
        AgentSession {
            id,
            harness,
            account_id,
            home,
        }
    }

    /// Where the CLI of `harness` keeps its sessions: a home of the account
    /// where Flock gives it one, else the CLI's own.
    async fn cli_home(
        &self,
        harness: &str,
        account_id: Option<&str>,
    ) -> Result<Option<PathBuf>, String> {
        match (harness, account_id) {
            ("grok-acp", _) => Ok(Some(grok::grok_home())),
            ("kimi-acp", _) => Ok(kimi::home(&self.spawn_env().await.shell_env)),
            ("antigravity-acp", _) => {
                flock_root::app_root(&self.app).map(|root| Some(antigravity::home(&root)))
            }
            (_, Some(account_id)) => provider_accounts::account(&self.app, account_id)
                .and_then(|account| provider_accounts::account_home(&self.app, &account))
                .map(Some),
            // A chat from before accounts: where its records are is not known.
            (_, None) => Ok(None),
        }
    }

    /// The agent session a chat that is not attached would resume.
    async fn stored_agent_session(&self, record: &SessionRecord) -> Option<AgentSession> {
        let id = record.bridge_session_id.clone()?;
        if !follows(&record.harness) {
            return None;
        }
        let (harness, account_id) = (record.harness.clone(), record.account_id.clone());
        Some(self.agent_session(id, harness, account_id).await)
    }

    /// Keep what the agents of chat `session_id` did in `session` since the
    /// last look, and tell the app. `working_since` is when the process they
    /// could be working in took the chat, `None` when there is none. Returns
    /// whether one is at work.
    async fn look_at_harness_agents(
        self: Arc<Self>,
        session_id: String,
        session: Option<AgentSession>,
        working_since: Option<SystemTime>,
    ) -> bool {
        let chat = Arc::clone(
            self.harness_follows
                .chats
                .lock()
                .await
                .entry(session_id.clone())
                .or_default(),
        );
        let mut held = chat.lock().await;
        let follow = std::mem::take(&mut *held);
        match self
            .read_harness_agents(&session_id, session, working_since, follow)
            .await
        {
            Ok(follow) => {
                let at_work = follow.at_work();
                if working_since.is_some() {
                    *held = follow;
                }
                at_work
            }
            Err(error) => {
                log::warn!(
                    "[agent-host] could not follow the agents inside session {session_id}: {error}"
                );
                false
            }
        }
    }

    async fn read_harness_agents(
        &self,
        session_id: &str,
        session: Option<AgentSession>,
        working_since: Option<SystemTime>,
        follow: Follow,
    ) -> Result<Follow, String> {
        let Some(chat) = self.store.get_session(session_id).await? else {
            return Ok(Follow::default());
        };
        let known = self.store.harness_agents_of(session_id).await?;
        let _permit = LOOKS.acquire().await.map_err(|error| error.to_string())?;
        let failed = |error: tokio::task::JoinError| error.to_string();
        let mut look = tokio::task::spawn_blocking(move || {
            follow.look(chat, session, known, working_since, SystemTime::now())
        })
        .await
        .map_err(failed)?;
        loop {
            let part;
            (look, part) = tokio::task::spawn_blocking(move || {
                let part = look.next_part();
                (look, part)
            })
            .await
            .map_err(failed)?;
            let Some(part) = part else {
                return Ok(look.end());
            };
            if part.is_empty() {
                continue;
            }
            let stored = self.store.store_harness_advances(&part).await?;
            let mut news = Vec::new();
            let mut ended = false;
            for (advance, event_ids) in part.iter().zip(stored) {
                // Its chat was deleted while the look was under way.
                let Some(event_ids) = event_ids else { continue };
                let agent = &advance.agent;
                if self.shows_harness_agent(&agent.session_id) {
                    for (event, id) in advance.events().zip(event_ids) {
                        if let Some(event) = Self::frontend_event(event.clone(), id) {
                            self.notify_frontend("session/update", event);
                        }
                    }
                }
                if advance.news {
                    news.push(agent.session_id.clone());
                    ended |= agent.state != AgentState::Running;
                }
            }
            if ended {
                news.extend(self.put_ended_harness_agents_away().await?);
            }
            self.announce_harness_agents(&news).await;
        }
    }

    async fn put_ended_harness_agents_away(&self) -> Result<Vec<String>, String> {
        let before = chrono::DateTime::<chrono::Utc>::from(SystemTime::now() - LISTED_AFTER_END)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        self.store.put_ended_harness_agents_away(&before).await
    }

    /// Tell the app how the agents of the chats `ids` stand, with the row of
    /// each chat: it may not have it yet. An open one's turn ends here.
    async fn announce_harness_agents(&self, ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        let ids: Vec<&str> = ids.iter().map(String::as_str).collect();
        let chats = match self.store.harness_agent_chats_among(&ids).await {
            Ok(chats) => chats,
            Err(error) => {
                log::warn!("[agent-host] {error}");
                return;
            }
        };
        let rows: Vec<Value> = chats
            .iter()
            .map(|(record, agent)| Self::harness_agent_info(record, agent))
            .collect();
        self.notify_frontend("_flock/session/harness_agents", json!({ "sessions": rows }));
        for (record, agent) in &chats {
            if agent.active_run_id().is_none() && self.shows_harness_agent(&record.id) {
                let settled = protocol::run_settled_update(&record.id);
                self.notify_frontend("session/update", settled);
            }
        }
    }

    /// The row of an agent's chat.
    fn harness_agent_info(record: &SessionRecord, agent: &HarnessAgent) -> Value {
        let mut info = Self::session_info(record, None);
        agent.describe(&mut info);
        info
    }

    fn shows_harness_agent(&self, session_id: &str) -> bool {
        self.harness_follows
            .shown
            .lock()
            .is_ok_and(|shown| shown.contains(session_id))
    }

    /// Nothing is open in a renderer that has just connected.
    pub(super) fn forget_shown_harness_agents(&self) {
        if let Ok(mut shown) = self.harness_follows.shown.lock() {
            shown.clear();
        }
    }

    /// As a chat opens, before its history is read: one that is an agent's own
    /// gets live updates from now on. One that may have run agents while
    /// nothing followed them is looked at once, without holding it up.
    pub(super) async fn open_harness_agents(
        self: &Arc<Self>,
        record: &SessionRecord,
    ) -> Result<(), String> {
        if self.store.harness_agent(&record.id).await?.is_some() {
            if let Ok(mut shown) = self.harness_follows.shown.lock() {
                shown.insert(record.id.clone());
            }
            return Ok(());
        }
        if self
            .harness_follows
            .chats
            .lock()
            .await
            .contains_key(&record.id)
            || self.runtime_route(&record.id).await.is_some()
        {
            return Ok(());
        }
        let (host, record) = (Arc::clone(self), record.clone());
        tokio::spawn(async move {
            let session = host.stored_agent_session(&record).await;
            if session.is_some() {
                host.look_at_harness_agents(record.id, session, None).await;
            }
        });
        Ok(())
    }

    /// The rows of the chats of the agents that belong to the chat
    /// `session_id`, or that belong with it when it is an agent's own.
    /// Archived ones are among them: the transcript leads to each.
    pub(super) async fn harness_agent_rows(&self, session_id: &str) -> Result<Vec<Value>, String> {
        let agent = self.store.harness_agent(session_id).await?;
        let root = agent.map_or_else(|| session_id.to_string(), |agent| agent.root_session_id);
        let chats = self.store.harness_agent_chats_of(&root).await?;
        Ok(chats
            .iter()
            .map(|(record, agent)| Self::harness_agent_info(record, agent))
            .collect())
    }

    /// Name the agents among the rows of the list of chats.
    pub(in crate::services::agent_host) async fn describe_harness_agents(
        &self,
        rows: &mut [Value],
    ) -> Result<(), String> {
        let ids: Vec<&str> = rows
            .iter()
            .filter_map(|row| row["sessionId"].as_str())
            .collect();
        let chats = self.store.harness_agent_chats_among(&ids).await?;
        let agents: HashMap<String, HarnessAgent> = chats
            .into_iter()
            .map(|(record, agent)| (record.id, agent))
            .collect();
        for row in rows {
            if let Some(agent) = row["sessionId"].as_str().and_then(|id| agents.get(id)) {
                agent.describe(row);
            }
        }
        Ok(())
    }

    /// The agents of a chat go to the archive with it.
    pub(super) async fn archive_harness_agents_under(&self, session_id: &str) {
        match self.store.put_harness_agents_under_away(session_id).await {
            Ok(away) => self.announce_harness_agents(&away).await,
            Err(error) => log::warn!("[agent-host] {error}"),
        }
    }

    /// An agent works inside the session of the chat it belongs to, so its
    /// own chat has none to attach.
    pub(super) async fn refuse_harness_agent(&self, session_id: &str) -> Result<(), Value> {
        match self.store.harness_agent(session_id).await {
            Ok(None) => Ok(()),
            Ok(Some(_)) => Err(invalid_params(
                "This agent works inside the chat that started it. Write to that chat, or fork this one to go on from here.",
            )),
            Err(error) => Err(protocol::internal(error)),
        }
    }
}
