//! What one plugin may do at this moment. A call passes only when its pipe and
//! epoch are the current ones and the method, its direction, the agreed API
//! version, the grant and the chat all allow it. Everything else is refused.

use serde_json::{Map, Value};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

use super::manifest::Manifest;
use super::types::{unique, ApiVersion, Permission, PluginId, Refusal};

/// The side a request goes to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Direction {
    ToHost,
    ToPlugin,
}

/// What opens a method, beside the checks every call goes through.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Access {
    /// Starts the plugin, so it works before the plugin is served.
    Lifecycle,
    /// Ends a process, so it reaches one whose epoch is already over.
    Teardown,
    /// Every plugin that is served has it.
    Implicit,
    Needs(Permission),
}

/// The methods of the host API: the side each goes to, the version that
/// brought it, what opens it, and whether it must name a chat. A call names
/// its chat in the `chat` param and nowhere else.
///
/// A planned method that needs a check this table cannot express is left out,
/// and so refused as unknown, until that check exists: `obligations.apply`.
/// Some rows have a check of their own beside the table: a call that names a
/// message ([`Authority::use_of`]), `chat.revoked` ([`ABOUT_A_CHAT`]) and
/// `chat.send` ([`STARTS_WORK`]).
const METHODS: [(&str, Direction, ApiVersion, Access, bool); 29] = {
    use Access::{Implicit, Lifecycle, Needs, Teardown};
    use Direction::{ToHost, ToPlugin};
    use Permission::{ChatEvents, ChatHistory, ChatInput, ChatMessage, ChatSend, Notify, Ui};
    const V1_0: ApiVersion = ApiVersion(1, 0);
    const V1_1: ApiVersion = ApiVersion(1, 1);
    const V1_2: ApiVersion = ApiVersion(1, 2);
    const V1_4: ApiVersion = ApiVersion(1, 4);
    [
        ("initialize", ToPlugin, V1_0, Lifecycle, false),
        ("activate", ToPlugin, V1_0, Lifecycle, false),
        ("migrate", ToPlugin, V1_0, Lifecycle, false),
        ("ping", ToPlugin, V1_0, Lifecycle, false),
        ("deactivate", ToPlugin, V1_0, Teardown, false),
        ("command.invoke", ToPlugin, V1_0, Needs(Ui), false),
        (
            "decoration.resolve",
            ToPlugin,
            ApiVersion(1, 6),
            Needs(Permission::DecorationRender),
            false,
        ),
        ("settings.check", ToPlugin, V1_4, Implicit, false),
        ("settings.changed", ToPlugin, V1_0, Implicit, false),
        ("chat.revoked", ToPlugin, V1_0, Implicit, false),
        ("chat.event", ToPlugin, V1_0, Needs(ChatEvents), true),
        ("ui.setState", ToHost, V1_0, Needs(Ui), false),
        ("chat.subscribe", ToHost, V1_0, Needs(ChatEvents), true),
        ("chat.unsubscribe", ToHost, V1_0, Needs(ChatEvents), true),
        ("chat.readTurn", ToHost, V1_0, Needs(ChatEvents), true),
        ("chat.readMessage", ToHost, V1_0, Needs(ChatMessage), true),
        ("chat.setDraft", ToHost, V1_1, Needs(ChatInput), true),
        (
            "chat.submitAsOperator",
            ToHost,
            V1_1,
            Needs(ChatInput),
            true,
        ),
        ("library.put", ToHost, V1_1, Implicit, false),
        ("library.verify", ToHost, V1_1, Implicit, false),
        ("library.purge", ToHost, V1_1, Implicit, false),
        ("chat.turns", ToHost, V1_2, Needs(ChatHistory), true),
        ("chat.send", ToHost, V1_2, Needs(ChatSend), true),
        ("notify.show", ToHost, V1_2, Needs(Notify), false),
        ("obligations.append", ToHost, V1_2, Implicit, false),
        ("context.bind", ToHost, V1_2, Needs(ChatHistory), true),
        ("context.release", ToHost, V1_2, Needs(ChatHistory), true),
        ("context.set", ToHost, V1_2, Needs(ChatHistory), true),
        (
            "chat.sendGuard",
            ToHost,
            ApiVersion(1, 5),
            Needs(ChatSend),
            true,
        ),
    ]
};

/// Tells the plugin that it was switched off for the chat it names, so it
/// names a chat the plugin is no longer on for.
const ABOUT_A_CHAT: [&str; 1] = ["chat.revoked"];

/// Runs one of the plugin's actions, for one on a message under its use.
const INVOKE: &str = "command.invoke";
/// Reads one message, and only under a use of that message.
const READ_MESSAGE: &str = "chat.readMessage";
/// Says what a contribution shows. From [`RUNS_SINCE`] on that can be a
/// message action, under its use.
const SET_STATE: &str = "ui.setState";
/// The version from which an action on a message can be a numbered run.
const RUNS_SINCE: ApiVersion = ApiVersion(1, 3);
/// How long after the operator's click the plugin may read the message.
const MESSAGE_GRANT: Duration = Duration::from_secs(30);

/// Calls that start new work in a chat on the plugin's own account. After the
/// operator stopped a turn there they are refused until the operator goes on.
/// `chat.submitAsOperator` is not one of them: it is the operator's dictation.
const STARTS_WORK: [&str; 2] = ["chat.send", "chat.sendGuard"];

/// Params in which a plugin could say who it is. The host knows that from the
/// pipe, so a message with one is refused even when it tells the truth.
const IDENTITY_CLAIMS: [&str; 5] = ["pluginId", "plugin", "principal", "origin", "epoch"];

/// The stdio of one started process: which plugin it is and the epoch it was
/// started in. [`Authority::attach`] is the only source of one and it cannot
/// be copied, so whoever holds it speaks for that process and for no other.
#[derive(Debug)]
pub struct Pipe {
    plugin: PluginId,
    epoch: u64,
}

/// One of the plugin's actions on one message.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ActionOn {
    pub chat: String,
    pub message: String,
    pub action: String,
}

/// How far a [`MessageUse`] has come. An ended one never becomes active again.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    /// Started, and the plugin has not said that it runs.
    Open,
    /// The plugin said it runs: the app offers to stop it.
    Active,
    Ended,
}

/// One run of an action: from the operator's click, or from the plugin's own
/// start in a chat it is on for. It opens what the action needs on its one
/// message and nothing else, also in a chat the plugin is not on for.
#[derive(Debug)]
struct MessageUse {
    /// From [`unique`]: no other run, of any plugin, has it.
    generation: u64,
    /// The action both starts and stops: every call about it names
    /// `generation`. False for a legacy action: the plugin is never told the
    /// number, and its read is found by chat and message.
    stateful: bool,
    /// When the click is too long ago to read the message.
    until: Instant,
    /// The message may still be read, once and before `until`.
    read: bool,
    /// The answers to `command.invoke` the host still waits for.
    calls: u32,
    phase: Phase,
}

impl MessageUse {
    fn readable(&self) -> bool {
        self.read && self.until > Instant::now()
    }

    /// Whether a call that names `generation`, or none, can be about it.
    fn answers_to(&self, generation: Option<u64>) -> bool {
        generation == self.stateful.then_some(self.generation)
    }

    fn end(&mut self) {
        self.phase = Phase::Ended;
        self.read = false;
    }

    /// Nothing can be asked of it any more: it ended and every answer is in,
    /// or the plugin let the time to say that it runs go by.
    fn over(&self) -> bool {
        self.calls == 0
            && match self.phase {
                Phase::Open => self.until <= Instant::now(),
                Phase::Active => false,
                Phase::Ended => true,
            }
    }
}

type Uses = HashMap<ActionOn, MessageUse>;

/// What a call is about, and what let it through.
#[derive(Debug)]
enum Scope {
    Plugin,
    /// The chat it names and the number of the grant that was in force.
    Chat {
        chat: String,
        grant: u64,
    },
    /// The run of an action it belongs to.
    Use {
        on: ActionOn,
        generation: u64,
    },
}

/// A call that passed every check, and what it passed them under.
#[derive(Debug)]
pub struct Admission {
    method: &'static str,
    epoch: u64,
    scope: Scope,
}

impl Admission {
    pub fn method(&self) -> &'static str {
        self.method
    }
}

/// The rights of one plugin. It starts with no process, no chat and nothing
/// served.
#[derive(Debug)]
pub struct Authority {
    plugin: PluginId,
    api: ApiVersion,
    #[cfg(test)]
    declared: BTreeSet<Permission>,
    granted: BTreeSet<Permission>,
    /// Changes whenever what was admitted before must stop counting.
    epoch: Arc<u64>,
    /// Whether the current process gets more than lifecycle calls.
    serving: bool,
    /// The chats the plugin is switched on for, each with its grant's number.
    chats: HashMap<String, Arc<u64>>,
    /// The open runs of its actions on messages, one for each action and
    /// message. Behind a lock because a read is used up by
    /// [`Authority::confirm`], which only reads everything else.
    uses: Mutex<Uses>,
    /// The chats in which the operator stopped a turn and has not gone on.
    stopped: HashSet<String>,
}

/// A dispatch holds neither the activation nor the chat grant alive.
pub(super) struct DispatchPermit {
    pub call: u64,
    pub deadline: std::time::Instant,
    pub epoch: Weak<u64>,
    pub grant: Weak<u64>,
}

impl Authority {
    /// `approved` is what the operator approved. A permission the manifest
    /// does not ask for is not granted by it.
    pub fn new(manifest: &Manifest, approved: &BTreeSet<Permission>) -> Self {
        Self {
            plugin: manifest.id.clone(),
            api: manifest.api,
            #[cfg(test)]
            declared: manifest.permissions.clone(),
            granted: &manifest.permissions & approved,
            epoch: Arc::new(unique()),
            serving: false,
            chats: HashMap::new(),
            uses: Mutex::new(HashMap::new()),
            stopped: HashSet::new(),
        }
    }

    /// The uses that still count.
    fn uses(&self) -> MutexGuard<'_, Uses> {
        // The map is whole after every statement that holds the lock.
        let mut uses = self.uses.lock().unwrap_or_else(PoisonError::into_inner);
        uses.retain(|_, open| !open.over());
        uses
    }

    /// The identity of a process that is about to start. It ends the epoch of
    /// the one before it.
    pub fn attach(&mut self) -> Pipe {
        self.retire();
        Pipe {
            plugin: self.plugin.clone(),
            epoch: *self.epoch,
        }
    }

    /// Opens what was granted to the process behind `pipe`, once it has
    /// started completely. An older process that finishes late opens nothing.
    pub fn serve(&mut self, pipe: &Pipe) -> Result<(), Refusal> {
        self.check(pipe)?;
        self.serving = true;
        Ok(())
    }

    /// Published resources may check for retirement without taking the
    /// async authority lock. The witness cannot keep the epoch alive.
    pub fn epoch_witness(&self) -> Weak<u64> {
        Arc::downgrade(&self.epoch)
    }

    /// Ends the epoch: the running process and everything it still has open
    /// lose their rights at once.
    pub fn retire(&mut self) {
        self.epoch = Arc::new(unique());
        self.serving = false;
        self.uses().clear();
    }

    /// Replaces the approved permissions. The process has to be started again
    /// to get them, because a running one is never downgraded in place.
    #[cfg(test)]
    pub fn approve(&mut self, approved: &BTreeSet<Permission>) {
        self.granted = &self.declared & approved;
        self.retire();
    }

    pub fn enable_chat(&mut self, chat: &str) {
        self.chats
            .entry(chat.to_string())
            .or_insert_with(|| Arc::new(unique()));
    }

    /// Switches the plugin off for `chat`. Switching it on again gives a new
    /// grant, which nothing admitted under the old one can use.
    pub fn disable_chat(&mut self, chat: &str) {
        self.chats.remove(chat);
        self.uses().retain(|on, _| on.chat != chat);
    }

    pub(super) fn grant(&self, chat: &str) -> Option<u64> {
        self.chats.get(chat).map(|g| **g)
    }
    pub(super) fn dispatch_permit(
        &self,
        chat: &str,
        call: u64,
        deadline: std::time::Instant,
    ) -> Option<DispatchPermit> {
        Some(DispatchPermit {
            call,
            deadline,
            epoch: self.epoch_witness(),
            grant: Arc::downgrade(self.chats.get(chat)?),
        })
    }
    pub(super) fn supports_guard(&self) -> bool {
        self.api.includes(ApiVersion(1, 5))
            && self.granted.contains(&Permission::ChatSend)
            && self.granted.contains(&Permission::ChatHistory)
    }

    pub fn chat_enabled(&self, chat: &str) -> bool {
        self.chats.contains_key(chat)
    }

    /// Switches the plugin off in every chat, as an uninstall does. The
    /// switches are this type's to clear, not the registry's. A chat that is
    /// switched on later gets a grant number nothing before it had.
    pub fn forget_chats(&mut self) {
        self.chats.clear();
        self.retire();
    }

    /// The operator clicked an action on a message: opens a use of it and
    /// answers its number. The click is the consent, so the chat need not be
    /// one the plugin is on for. With `read` the plugin may read the message
    /// once within [`MESSAGE_GRANT`].
    ///
    /// A `stateful` action gets a new run, and an older one of the same
    /// action and message is gone at once. A legacy action has no runs to
    /// tell apart: the click renews the use, and one read is open for a
    /// message at most, whichever action opened it.
    pub fn start_use(&mut self, on: ActionOn, stateful: bool, read: bool) -> u64 {
        let until = Instant::now() + MESSAGE_GRANT;
        let mut uses = self.uses();
        if !stateful {
            let legacy = uses
                .iter_mut()
                .filter(|(known, open)| {
                    !open.stateful && (&known.chat, &known.message) == (&on.chat, &on.message)
                })
                .map(|(_, open)| open);
            legacy.for_each(|open| open.read &= !read);
            if let Some(open) = uses.get_mut(&on).filter(|open| !open.stateful) {
                open.until = until;
                open.read = read;
                open.calls += 1;
                return open.generation;
            }
        }
        let generation = unique();
        uses.insert(
            on,
            MessageUse {
                generation,
                stateful,
                until,
                read,
                calls: 1,
                phase: Phase::Open,
            },
        );
        generation
    }

    /// Whether `generation`, the one on the button the operator clicked, is
    /// the active run of `on`. If so, withdraws a read not yet taken. If not,
    /// changes nothing.
    pub fn stop_use(&mut self, on: &ActionOn, generation: u64) -> bool {
        let mut uses = self.uses();
        let Some(open) = numbered(&mut uses, on, generation) else {
            return false;
        };
        if open.phase != Phase::Active {
            return false;
        }
        open.read = false;
        open.calls += 1;
        true
    }

    /// The plugin starts a run itself, in a chat it is on for: active at
    /// once, and without a read. Refused while a use of the same `on` is open.
    pub fn open_run(&self, on: ActionOn) -> Result<u64, Refusal> {
        let mut uses = self.uses();
        if !self.chats.contains_key(&on.chat) || uses.contains_key(&on) {
            return Err(self.closed(&on.chat));
        }
        let generation = unique();
        uses.insert(
            on,
            MessageUse {
                generation,
                stateful: true,
                until: Instant::now(),
                read: false,
                calls: 0,
                phase: Phase::Active,
            },
        );
        Ok(generation)
    }

    /// The plugin says that the run `generation` of `on` runs, or that it has
    /// ended. One that ended does not start again.
    pub fn mark(&self, on: &ActionOn, generation: u64, active: bool) -> Result<(), Refusal> {
        let mut uses = self.uses();
        let Some(open) = numbered(&mut uses, on, generation)
            .filter(|open| !(active && open.phase == Phase::Ended))
        else {
            return Err(self.closed(&on.chat));
        };
        if active {
            open.phase = Phase::Active;
        } else {
            open.end();
        }
        uses.retain(|_, open| !open.over());
        Ok(())
    }

    /// Whether `generation` is the active run of `on` at this moment.
    pub fn is_active(&self, on: &ActionOn, generation: u64) -> bool {
        numbered(&mut self.uses(), on, generation).is_some_and(|open| open.phase == Phase::Active)
    }

    /// One answer to `command.invoke` for the use `generation` of `on` is in,
    /// or is no longer waited for. `ended` says that the run ended with it.
    pub fn settle(&self, on: &ActionOn, generation: u64, ended: bool) {
        let mut uses = self.uses();
        let Some(open) = uses
            .get_mut(on)
            .filter(|open| open.generation == generation)
        else {
            return;
        };
        open.calls = open.calls.saturating_sub(1);
        // A legacy use is shared by its clicks: the last answer decides.
        if ended && (open.stateful || open.calls == 0) {
            open.end();
        }
        uses.retain(|_, open| !open.over());
    }

    /// What a call gets that names a message no open use of it covers. In a
    /// chat the plugin is not on for, that says nothing about the message.
    fn closed(&self, chat: &str) -> Refusal {
        if self.chats.contains_key(chat) {
            Refusal::MessageNotGranted
        } else {
            Refusal::ChatNotEnabled
        }
    }

    /// The operator stopped a turn in `chat`: the plugin starts no new work
    /// there until [`Authority::operator_resumed`].
    pub fn operator_stopped(&mut self, chat: &str) {
        self.stopped.insert(chat.to_string());
    }

    /// The operator went on in `chat`: with their next message, with text the
    /// plugin submitted for them, or, where they cannot write (a sealed
    /// session), with the act that resumes the work in the room or with the
    /// plugin's own control.
    pub fn operator_resumed(&mut self, chat: &str) {
        self.stopped.remove(chat);
    }

    fn check(&self, pipe: &Pipe) -> Result<(), Refusal> {
        if pipe.plugin != self.plugin {
            return Err(Refusal::ForeignPipe);
        }
        if pipe.epoch != *self.epoch {
            return Err(Refusal::StaleEpoch);
        }
        Ok(())
    }

    /// Decides whether a call that travels over `pipe` in `direction` may go
    /// on.
    pub fn admit(
        &self,
        pipe: &Pipe,
        direction: Direction,
        method: &str,
        params: &Map<String, Value>,
    ) -> Result<Admission, Refusal> {
        let known = METHODS.iter().find(|(name, ..)| *name == method);
        match self.check(pipe) {
            Err(Refusal::StaleEpoch) if matches!(known, Some((.., Access::Teardown, _))) => {}
            checked => checked?,
        }
        if direction == Direction::ToHost
            && IDENTITY_CLAIMS
                .iter()
                .any(|claim| params.contains_key(*claim))
        {
            return Err(Refusal::IdentityClaim);
        }
        let &(method, side, since, access, in_chat) = known.ok_or(Refusal::UnknownMethod)?;
        if direction != side {
            return Err(Refusal::WrongDirection);
        }
        if !self.api.includes(since) {
            return Err(Refusal::ApiVersion);
        }
        match access {
            Access::Lifecycle | Access::Teardown => {}
            Access::Implicit | Access::Needs(_) if !self.serving => {
                return Err(Refusal::NotServing);
            }
            Access::Implicit => {}
            Access::Needs(permission) => {
                if !self.granted.contains(&permission) {
                    return Err(Refusal::PermissionDenied);
                }
            }
        }
        if method == "chat.sendGuard" || (method == "chat.send" && params.contains_key("guard")) {
            if !self.api.includes(ApiVersion(1, 5)) {
                return Err(Refusal::ApiVersion);
            }
            if method == "chat.send"
                && params
                    .get("guard")
                    .is_some_and(|guard| guard["activity"] == true)
                && !self.granted.contains(&Permission::ChatActivity)
            {
                return Err(Refusal::PermissionDenied);
            }
            if !self.granted.contains(&Permission::ChatHistory) {
                return Err(Refusal::PermissionDenied);
            }
        }
        let scope = self.scope(method, in_chat, params)?;
        Ok(Admission {
            method,
            epoch: *self.epoch,
            scope,
        })
    }

    /// What a call of `method` with `params` is about, when that is open.
    fn scope(
        &self,
        method: &'static str,
        in_chat: bool,
        params: &Map<String, Value>,
    ) -> Result<Scope, Refusal> {
        let chat = match params.get("chat") {
            Some(Value::String(_)) if ABOUT_A_CHAT.contains(&method) => return Ok(Scope::Plugin),
            None if !in_chat && !ABOUT_A_CHAT.contains(&method) => return Ok(Scope::Plugin),
            Some(Value::String(chat)) => chat,
            _ => return Err(Refusal::InvalidParams),
        };
        if let Some(message) = params.get("message") {
            if let Some(scope) = self.use_of(method, chat, message, params)? {
                return Ok(scope);
            }
        }
        let grant = self.grant(chat).ok_or(Refusal::ChatNotEnabled)?;
        if STARTS_WORK.contains(&method) && self.stopped.contains(chat) {
            return Err(Refusal::Stopped);
        }
        if method == READ_MESSAGE {
            // It named no message, or it would have been decided above.
            return Err(Refusal::InvalidParams);
        }
        Ok(Scope::Chat {
            chat: chat.clone(),
            grant,
        })
    }

    /// The open use that a call of `method` about `message` belongs to. Three
    /// methods need one, whether the plugin is on for the chat or not. `None`
    /// leaves the call to the chat's own switch, as any other method is.
    ///
    /// Two kinds of use never stand in for each other. One of a stateful
    /// action is found by its number, so a call proves which click it belongs
    /// to. A legacy one has no number: a read that names none finds it by
    /// chat and message alone.
    fn use_of(
        &self,
        method: &str,
        chat: &str,
        message: &Value,
        params: &Map<String, Value>,
    ) -> Result<Option<Scope>, Refusal> {
        if ![INVOKE, READ_MESSAGE, SET_STATE].contains(&method) {
            return Ok(None);
        }
        let uses = self.uses();
        let of = |action: &Value| {
            uses.iter()
                .find(|(on, _)| *action == on.action && *message == on.message && on.chat == chat)
        };
        if method == SET_STATE {
            // A legacy action shows no state, in any version.
            let action = params.get("contribution").unwrap_or(&Value::Null);
            if of(action).is_some_and(|(_, open)| !open.stateful) {
                return Err(Refusal::InvalidParams);
            }
            // Without a number it is the plugin's own start, or a pill: both
            // need the chat's switch.
            if !self.api.includes(RUNS_SINCE) || !params.contains_key("generation") {
                return Ok(None);
            }
        }
        if !message.is_string() {
            return Err(Refusal::InvalidParams);
        }
        let generation = match params.get("generation") {
            None => None,
            Some(number) => Some(number.as_u64().ok_or(Refusal::InvalidParams)?),
        };
        let found = match method {
            INVOKE => params.get("command").and_then(of),
            SET_STATE => params.get("contribution").and_then(of),
            _ => uses.iter().find(|(on, open)| {
                *message == on.message
                    && on.chat == chat
                    && open.answers_to(generation)
                    && open.readable()
            }),
        };
        match found.filter(|(_, open)| open.answers_to(generation)) {
            Some((on, open)) => Ok(Some(Scope::Use {
                on: on.clone(),
                generation: open.generation,
            })),
            None => Err(self.closed(chat)),
        }
    }

    /// Whether what `admission` was given under still holds. The step that
    /// gives the call its effect asks this, and keeps hold of the authority
    /// until the effect is there.
    pub fn confirm(&self, admission: &Admission) -> Result<(), Refusal> {
        if admission.epoch != *self.epoch {
            return Err(Refusal::StaleEpoch);
        }
        match &admission.scope {
            Scope::Plugin => Ok(()),
            Scope::Chat { chat, grant } => {
                if self.grant(chat) != Some(*grant) {
                    return Err(Refusal::ChatNotEnabled);
                }
                if STARTS_WORK.contains(&admission.method) && self.stopped.contains(chat) {
                    return Err(Refusal::Stopped);
                }
                Ok(())
            }
            Scope::Use { on, generation } => {
                let mut uses = self.uses();
                let reads = admission.method == READ_MESSAGE;
                let open = uses
                    .get_mut(on)
                    .filter(|open| open.generation == *generation)
                    .filter(|open| !reads || open.readable())
                    .ok_or_else(|| self.closed(&on.chat))?;
                if reads {
                    // Taken out here, so one click serves one read.
                    open.read = false;
                }
                Ok(())
            }
        }
    }
}

/// The run `generation` of a stateful action.
fn numbered<'a>(uses: &'a mut Uses, on: &ActionOn, generation: u64) -> Option<&'a mut MessageUse> {
    uses.get_mut(on)
        .filter(|open| open.stateful && open.generation == generation)
}

#[cfg(test)]
mod tests {
    use super::super::manifest::Host;
    use super::*;
    use serde_json::json;
    use Direction::{ToHost, ToPlugin};

    const NEWEST: ApiVersion = ApiVersion(1, 6);
    const LIFECYCLE: [&str; 5] = ["initialize", "activate", "migrate", "ping", "deactivate"];

    fn all() -> BTreeSet<Permission> {
        Permission::ALL.map(|(permission, ..)| permission).into()
    }

    /// The authority of plugin `id`, which asks for every permission of `api`.
    fn authority(id: &str, api: ApiVersion, approved: &BTreeSet<Permission>) -> Authority {
        let names: Vec<_> = Permission::ALL
            .iter()
            .filter(|(.., since)| api.includes(*since))
            .map(|(_, name, _)| *name)
            .collect();
        let mut manifest = json!({
            "id": id,
            "version": "1.0.0",
            "hostApi": "*",
            "minApp": "1.0.0",
            "dataSchema": 1,
            "backend": { "kind": "exe", "entry": "backend/echo.exe" },
            "permissions": names,
        });
        if api.includes(ApiVersion(1, 6)) {
            manifest["backend"] = json!({"kind":"node","entry":"backend/main.js"});
            manifest["contributes"] = json!({
                "decoration.pack":[{"id":"paper","format":"DecorationPack/1"}],
                "settings.schema":[{"id":"settings","fields":[
                    {"key":"soundEnabled","type":"boolean","label":"Sounds","default":false},
                    {"key":"volume","type":"number","label":"Volume","default":0.5}
                ]}]
            });
        }
        let host = Host {
            app: &semver::Version::new(1, 0, 0),
            api: &[api],
            contributions: &["decoration.pack", "settings.schema"],
        };
        let manifest = Manifest::read(manifest.to_string().as_bytes(), None, host).unwrap();
        Authority::new(&manifest, approved)
    }

    /// A plugin that is served and switched on for the chat `c1`.
    fn served(api: ApiVersion, approved: &BTreeSet<Permission>) -> (Authority, Pipe) {
        let mut authority = authority("echo", api, approved);
        let pipe = authority.attach();
        authority.serve(&pipe).unwrap();
        authority.enable_chat("c1");
        // Ignored without the permission; with it, open for the whole test.
        authority.start_use(on("c1", "m1", "a"), false, true);
        (authority, pipe)
    }

    fn on(chat: &str, message: &str, action: &str) -> ActionOn {
        ActionOn {
            chat: chat.into(),
            message: message.into(),
            action: action.into(),
        }
    }

    fn open() -> (Authority, Pipe) {
        served(NEWEST, &all())
    }

    fn params(value: Value) -> Map<String, Value> {
        value.as_object().unwrap().clone()
    }

    fn set_state(authority: &Authority, pipe: &Pipe) -> Result<Admission, Refusal> {
        authority.admit(pipe, ToHost, "ui.setState", &Map::new())
    }

    /// The methods that end in `outcome` when each is called in its own
    /// direction for the chat `c1`. Tests compare them with lists of their
    /// own: taking those from the table would hide a slip in one of its rows.
    fn methods(
        authority: &Authority,
        pipe: &Pipe,
        outcome: Result<(), Refusal>,
    ) -> Vec<&'static str> {
        methods_with(
            json!({ "chat": "c1", "message": "m1", "command": "a" }),
            authority,
            pipe,
            outcome,
        )
    }

    fn methods_with(
        value: Value,
        authority: &Authority,
        pipe: &Pipe,
        outcome: Result<(), Refusal>,
    ) -> Vec<&'static str> {
        let params = params(value);
        METHODS
            .iter()
            .filter(|(method, direction, ..)| {
                authority
                    .admit(pipe, *direction, method, &params)
                    .map(|admission| assert_eq!(admission.method(), *method))
                    == outcome
            })
            .map(|(method, ..)| *method)
            .collect()
    }

    #[test]
    fn every_method_passes_when_nothing_is_missing() {
        let (authority, pipe) = open();
        assert_eq!(methods(&authority, &pipe, Ok(())).len(), METHODS.len());
    }

    #[test]
    fn a_plugin_that_is_still_starting_gets_lifecycle_calls_only() {
        let mut authority = authority("echo", NEWEST, &all());
        let pipe = authority.attach();
        authority.enable_chat("c1");
        assert_eq!(methods(&authority, &pipe, Ok(())), LIFECYCLE);
        assert_eq!(
            methods(&authority, &pipe, Err(Refusal::NotServing)).len(),
            METHODS.len() - LIFECYCLE.len()
        );
    }

    #[test]
    fn plugin_activity_requires_separate_approval_and_a_guarded_chat() {
        let send = |rights: &Authority, pipe: &Pipe, activity: bool| {
            done(
                rights,
                pipe,
                "chat.send",
                json!({"chat":"c1","guard":{"activity":activity}}),
            )
        };
        for missing in [
            Permission::ChatSend,
            Permission::ChatHistory,
            Permission::ChatActivity,
        ] {
            let mut grants = all();
            grants.remove(&missing);
            let (rights, pipe) = served(NEWEST, &grants);
            assert_eq!(send(&rights, &pipe, true), Err(Refusal::PermissionDenied));
            if missing == Permission::ChatActivity {
                send(&rights, &pipe, false).unwrap();
            }
        }
        let (mut rights, pipe) = served(NEWEST, &all());
        send(&rights, &pipe, true).unwrap();
        rights.disable_chat("c1");
        assert_eq!(send(&rights, &pipe, true), Err(Refusal::ChatNotEnabled));
    }

    #[test]
    fn each_permission_opens_its_own_methods_only() {
        let opened: [(Permission, &[&str]); 14] = [
            (Permission::Ui, &["command.invoke", "ui.setState"]),
            (
                Permission::ChatEvents,
                &[
                    "chat.event",
                    "chat.subscribe",
                    "chat.unsubscribe",
                    "chat.readTurn",
                ],
            ),
            (Permission::ChatMessage, &["chat.readMessage"]),
            (
                Permission::ChatInput,
                &["chat.setDraft", "chat.submitAsOperator"],
            ),
            (
                Permission::ChatHistory,
                &[
                    "chat.turns",
                    "context.bind",
                    "context.release",
                    "context.set",
                    "chat.sendGuard",
                ],
            ),
            (Permission::ChatSend, &["chat.send", "chat.sendGuard"]),
            (Permission::ChatActivity, &[]),
            (Permission::DecorationRender, &["decoration.resolve"]),
            (Permission::DecorationCompletion, &[]),
            (Permission::Notify, &["notify.show"]),
            (Permission::DeviceAudio, &[]),
            (Permission::Network, &[]),
            (Permission::ProcessSpawn, &[]),
            (Permission::Background, &[]),
        ];
        assert_eq!(
            BTreeSet::from(opened.map(|(permission, _)| permission)),
            all()
        );
        for (permission, expected) in opened {
            let mut others = all();
            others.remove(&permission);
            let (authority, pipe) = served(NEWEST, &others);
            assert_eq!(
                methods(&authority, &pipe, Err(Refusal::PermissionDenied)),
                expected,
                "without {permission:?}"
            );
        }
    }

    #[test]
    fn an_approval_grants_nothing_the_manifest_does_not_ask_for() {
        // 1.0 has no `chat.input`, so this manifest cannot ask for it.
        let mut authority = authority("echo", ApiVersion(1, 0), &all());
        assert!(!authority.granted.contains(&Permission::ChatInput));
        assert_eq!(authority.granted, authority.declared);
        authority.approve(&BTreeSet::from([Permission::Ui, Permission::ChatInput]));
        assert_eq!(authority.granted, BTreeSet::from([Permission::Ui]));
    }

    #[test]
    fn a_method_goes_one_way_only() {
        let (authority, pipe) = open();
        let refused = |direction| -> Vec<&str> {
            METHODS
                .iter()
                .map(|(method, ..)| *method)
                .filter(|method| {
                    let admitted =
                        authority.admit(&pipe, direction, method, &params(json!({ "chat": "c1" })));
                    matches!(admitted, Err(Refusal::WrongDirection))
                })
                .collect()
        };
        let for_the_plugin = [
            &LIFECYCLE[..],
            &[
                "command.invoke",
                "decoration.resolve",
                "settings.check",
                "settings.changed",
                "chat.revoked",
                "chat.event",
            ],
        ]
        .concat();
        assert_eq!(refused(ToHost), for_the_plugin);
        assert_eq!(
            refused(ToPlugin).len(),
            METHODS.len() - for_the_plugin.len()
        );
    }

    #[test]
    fn audit_native_10_control() {
        let missing = |api| {
            let (authority, pipe) = served(api, &all());
            methods(&authority, &pipe, Err(Refusal::ApiVersion))
        };
        let since_1_1 = [
            "chat.setDraft",
            "chat.submitAsOperator",
            "library.put",
            "library.verify",
            "library.purge",
        ];
        let since_1_2 = [
            "chat.turns",
            "chat.send",
            "notify.show",
            "obligations.append",
            "context.bind",
            "context.release",
            "context.set",
        ];
        // Listed first: the table has it with the other calls to a plugin.
        let since_1_4 = ["decoration.resolve", "settings.check"];
        assert_eq!(
            missing(ApiVersion(1, 0)),
            [&since_1_4[..], &since_1_1, &since_1_2, &["chat.sendGuard"]].concat()
        );
        assert_eq!(
            missing(ApiVersion(1, 1)),
            [&since_1_4[..], &since_1_2, &["chat.sendGuard"]].concat()
        );
        for minor in [2, 3] {
            assert_eq!(
                missing(ApiVersion(1, minor)),
                ["decoration.resolve", "settings.check", "chat.sendGuard"]
            );
        }
        assert_eq!(
            missing(ApiVersion(1, 4)),
            ["decoration.resolve", "chat.sendGuard"]
        );
        assert_eq!(missing(ApiVersion(1, 5)), ["decoration.resolve"]);
        assert_eq!(missing(ApiVersion(1, 6)), [""; 0]);
        // A new major has nothing until a row says so.
        assert_eq!(missing(ApiVersion(2, 5)).len(), METHODS.len());
    }

    #[test]
    fn a_method_the_table_does_not_have_is_refused_both_ways() {
        let (authority, pipe) = open();
        for method in [
            "",
            "ui",
            "ui.setstate",
            "ui.setState ",
            "UI.SETSTATE",
            "chat.*",
            "$/cancel",
            "chat.readmessage",
            "obligations.apply",
            "session.create",
        ] {
            for direction in [ToHost, ToPlugin] {
                let refused = authority
                    .admit(&pipe, direction, method, &Map::new())
                    .unwrap_err();
                assert_eq!(refused, Refusal::UnknownMethod, "{method:?}");
            }
        }
    }

    #[test]
    fn a_message_may_not_say_who_it_is_from() {
        let (authority, pipe) = open();
        for claim in ["pluginId", "plugin", "principal", "origin", "epoch"] {
            // Its own name, another plugin's, and values that are no name.
            for value in [json!("echo"), json!("echo-b"), json!(1), json!(null)] {
                let mut params = params(json!({ "chat": "c1" }));
                params.insert(claim.into(), value);
                for method in ["ui.setState", "chat.subscribe", "no.such.method"] {
                    let refused = authority.admit(&pipe, ToHost, method, &params).unwrap_err();
                    assert_eq!(refused, Refusal::IdentityClaim, "{claim} {method}");
                }
            }
        }
        // The host may tell a plugin which epoch it runs in.
        let params = params(json!({ "epoch": 1 }));
        authority
            .admit(&pipe, ToPlugin, "initialize", &params)
            .unwrap();
    }

    #[test]
    fn a_pipe_opens_its_own_plugin_only() {
        let (mut authority, pipe) = open();
        let mut other = self::authority("echo-b", NEWEST, &all());
        let other_pipe = other.attach();
        other.enable_chat("c1");
        for (authority, pipe) in [(&authority, &other_pipe), (&other, &pipe)] {
            assert_eq!(
                methods(authority, pipe, Err(Refusal::ForeignPipe)).len(),
                METHODS.len()
            );
        }
        assert_eq!(authority.serve(&other_pipe), Err(Refusal::ForeignPipe));
        assert_eq!(other.serve(&pipe), Err(Refusal::ForeignPipe));
        // What one was admitted to do, the other cannot do with it.
        let admission = set_state(&authority, &pipe).unwrap();
        assert_eq!(other.confirm(&admission), Err(Refusal::StaleEpoch));
    }

    #[test]
    fn an_old_epoch_gets_the_order_to_stop_and_nothing_else() {
        type Change = fn(&mut Authority);
        let restarted: Change = |authority| {
            let next = authority.attach();
            authority.serve(&next).unwrap();
        };
        let approved_again: Change = |authority| authority.approve(&all());
        for change in [Authority::retire, restarted, approved_again] {
            let (mut authority, pipe) = open();
            change(&mut authority);
            assert_eq!(methods(&authority, &pipe, Ok(())), ["deactivate"]);
            assert_eq!(
                methods(&authority, &pipe, Err(Refusal::StaleEpoch)).len(),
                METHODS.len() - 1
            );
            // Only the host may give that order.
            let refused = authority
                .admit(&pipe, ToHost, "deactivate", &Map::new())
                .unwrap_err();
            assert_eq!(refused, Refusal::WrongDirection);
        }
    }

    #[test]
    fn a_process_that_starts_late_does_not_open_the_next_one() {
        let mut authority = authority("echo", NEWEST, &all());
        let first = authority.attach();
        let second = authority.attach();
        assert_eq!(authority.serve(&first), Err(Refusal::StaleEpoch));
        assert_eq!(
            set_state(&authority, &second).unwrap_err(),
            Refusal::NotServing
        );
        authority.serve(&second).unwrap();
        set_state(&authority, &second).unwrap();
        // The next process starts closed again.
        let third = authority.attach();
        assert_eq!(
            set_state(&authority, &third).unwrap_err(),
            Refusal::NotServing
        );
    }

    #[test]
    fn an_admission_ends_with_its_epoch() {
        let (mut authority, pipe) = open();
        let admission = set_state(&authority, &pipe).unwrap();
        assert_eq!(authority.confirm(&admission), Ok(()));
        authority.approve(&all());
        assert_eq!(authority.confirm(&admission), Err(Refusal::StaleEpoch));
    }

    #[test]
    fn a_chat_counts_only_while_the_plugin_is_on_for_it() {
        let (mut authority, pipe) = open();
        let subscribe = |authority: &Authority, chat: &str| {
            let params = params(json!({ "chat": chat }));
            authority.admit(&pipe, ToHost, "chat.subscribe", &params)
        };
        assert_eq!(
            subscribe(&authority, "c2").unwrap_err(),
            Refusal::ChatNotEnabled
        );

        let admission = subscribe(&authority, "c1").unwrap();
        // Switching on what is on changes nothing.
        authority.enable_chat("c1");
        authority.enable_chat("c2");
        assert_eq!(authority.confirm(&admission), Ok(()));

        authority.disable_chat("c1");
        assert_eq!(
            subscribe(&authority, "c1").unwrap_err(),
            Refusal::ChatNotEnabled
        );
        assert_eq!(authority.confirm(&admission), Err(Refusal::ChatNotEnabled));
        subscribe(&authority, "c2").unwrap();

        // On again is a new grant. The old one stays over.
        authority.enable_chat("c1");
        subscribe(&authority, "c1").unwrap();
        assert_eq!(authority.confirm(&admission), Err(Refusal::ChatNotEnabled));
    }

    #[test]
    fn a_chat_is_named_as_text_and_left_out_only_where_it_may_be() {
        let (authority, pipe) = open();
        let refused = |value, refusal| methods_with(value, &authority, &pipe, Err(refusal));
        assert_eq!(
            refused(json!({}), Refusal::InvalidParams),
            [
                "chat.revoked",
                "chat.event",
                "chat.subscribe",
                "chat.unsubscribe",
                "chat.readTurn",
                "chat.readMessage",
                "chat.setDraft",
                "chat.submitAsOperator",
                "chat.turns",
                "chat.send",
                "context.bind",
                "context.release",
                "context.set",
                "chat.sendGuard"
            ]
        );
        for chat in [json!(null), json!(1), json!(["c1"]), json!({ "id": "c1" })] {
            assert_eq!(
                refused(json!({ "chat": chat }), Refusal::InvalidParams).len(),
                METHODS.len(),
                "{chat}"
            );
        }
        // A call that needs no chat may not name one that is off either. The
        // one exception tells the plugin about exactly such a chat.
        assert_eq!(
            refused(json!({ "chat": "c2" }), Refusal::ChatNotEnabled).len(),
            METHODS.len() - 1
        );
        authority
            .admit(
                &pipe,
                ToPlugin,
                "chat.revoked",
                &params(json!({ "chat": "c2" })),
            )
            .unwrap();
    }

    /// What `method` is told when the plugin calls it with `value`.
    fn call(
        authority: &Authority,
        pipe: &Pipe,
        method: &str,
        value: Value,
    ) -> Result<Admission, Refusal> {
        let side = if method == INVOKE { ToPlugin } else { ToHost };
        authority.admit(pipe, side, method, &params(value))
    }

    /// The same, with its effect: what a read or a state comes to.
    fn done(authority: &Authority, pipe: &Pipe, method: &str, value: Value) -> Result<(), Refusal> {
        authority.confirm(&call(authority, pipe, method, value)?)
    }

    fn read(authority: &Authority, pipe: &Pipe, message: &str) -> Result<Admission, Refusal> {
        let value = json!({ "chat": "c1", "message": message });
        call(authority, pipe, READ_MESSAGE, value)
    }

    /// Lets the 30 seconds after every click so far go by.
    fn let_the_clicks_age(authority: &Authority) {
        for open in authority.uses.lock().unwrap().values_mut() {
            open.until = Instant::now();
        }
    }

    fn open_uses(authority: &Authority) -> usize {
        authority.uses().len()
    }

    /// A served plugin of `api` that is on for no chat, with its rights.
    fn off(api: ApiVersion, approved: &BTreeSet<Permission>) -> (Authority, Pipe) {
        let mut authority = authority("echo", api, approved);
        let pipe = authority.attach();
        authority.serve(&pipe).unwrap();
        (authority, pipe)
    }

    #[test]
    fn a_message_is_read_once_under_its_own_grant() {
        let (mut authority, pipe) = open();
        assert_eq!(
            read(&authority, &pipe, "m2").unwrap_err(),
            Refusal::MessageNotGranted
        );
        let missing = call(&authority, &pipe, READ_MESSAGE, json!({ "chat": "c1" }));
        assert_eq!(missing.unwrap_err(), Refusal::InvalidParams);

        // Two reads are admitted while the grant is open. One takes effect.
        let (first, second) = (
            read(&authority, &pipe, "m1").unwrap(),
            read(&authority, &pipe, "m1").unwrap(),
        );
        assert_eq!(authority.confirm(&first), Ok(()));
        assert_eq!(authority.confirm(&second), Err(Refusal::MessageNotGranted));
        assert_eq!(
            read(&authority, &pipe, "m1").unwrap_err(),
            Refusal::MessageNotGranted
        );

        // A grant that ran out opens nothing, at the door or at the effect.
        authority.start_use(on("c1", "m3", "a"), false, true);
        let late = read(&authority, &pipe, "m3").unwrap();
        let_the_clicks_age(&authority);
        assert_eq!(authority.confirm(&late), Err(Refusal::MessageNotGranted));
        assert_eq!(
            read(&authority, &pipe, "m3").unwrap_err(),
            Refusal::MessageNotGranted
        );

        // It ends with the chat's switch and with the epoch.
        authority.start_use(on("c1", "m4", "a"), false, true);
        authority.disable_chat("c1");
        authority.enable_chat("c1");
        assert_eq!(
            read(&authority, &pipe, "m4").unwrap_err(),
            Refusal::MessageNotGranted
        );
        authority.start_use(on("c1", "m5", "a"), false, true);
        let next = authority.attach();
        authority.serve(&next).unwrap();
        assert_eq!(
            read(&authority, &next, "m5").unwrap_err(),
            Refusal::MessageNotGranted
        );
    }

    #[test]
    fn a_click_opens_its_own_run_in_a_chat_that_is_off() {
        let (mut authority, pipe) = off(NEWEST, &all());
        let a = on("c9", "m1", "a");
        let told = |run: u64| {
            json!({ "chat": "c9", "message": "m1", "command": "a", "contribution": "a",
                "generation": run })
        };
        // Without a click nothing about the message is open.
        for method in [INVOKE, SET_STATE, READ_MESSAGE] {
            assert_eq!(
                call(&authority, &pipe, method, told(1)).unwrap_err(),
                Refusal::ChatNotEnabled,
                "{method}"
            );
        }
        let run = authority.start_use(a.clone(), true, true);
        for method in [INVOKE, SET_STATE, READ_MESSAGE] {
            assert_eq!(
                done(&authority, &pipe, method, told(run)),
                Ok(()),
                "{method}"
            );
        }
        // The second read, and one admitted before the first took effect.
        assert_eq!(
            done(&authority, &pipe, READ_MESSAGE, told(run)),
            Err(Refusal::ChatNotEnabled)
        );
        // A read after 30 seconds.
        let run = authority.start_use(a.clone(), true, true);
        let late = call(&authority, &pipe, READ_MESSAGE, told(run)).unwrap();
        let_the_clicks_age(&authority);
        assert_eq!(authority.confirm(&late), Err(Refusal::ChatNotEnabled));
        assert_eq!(
            done(&authority, &pipe, READ_MESSAGE, told(run)),
            Err(Refusal::ChatNotEnabled)
        );
        // The rest of the run goes on: its answer is still open.
        assert_eq!(done(&authority, &pipe, SET_STATE, told(run)), Ok(()));
        // A read after Stop.
        let run = authority.start_use(a.clone(), true, true);
        authority.mark(&a, run, true).unwrap();
        let late = call(&authority, &pipe, READ_MESSAGE, told(run)).unwrap();
        assert!(authority.stop_use(&a, run));
        assert_eq!(authority.confirm(&late), Err(Refusal::ChatNotEnabled));
        assert_eq!(
            done(&authority, &pipe, READ_MESSAGE, told(run)),
            Err(Refusal::ChatNotEnabled)
        );
        // An action that does not declare `readsMessage` reads nothing.
        let run = authority.start_use(a, true, false);
        assert_eq!(done(&authority, &pipe, INVOKE, told(run)), Ok(()));
        assert_eq!(
            done(&authority, &pipe, READ_MESSAGE, told(run)),
            Err(Refusal::ChatNotEnabled)
        );
    }

    #[test]
    fn a_run_opens_nothing_but_itself() {
        let (mut authority, pipe) = off(NEWEST, &all());
        let run = authority.start_use(on("c9", "m1", "a"), true, true);
        let passes = |value: Value| methods_with(value, &authority, &pipe, Ok(()));
        let named = |chat: &str, message: &str, action: &str, generation: Value| {
            let mut value = json!({ "chat": chat, "message": message, "command": action,
                "contribution": action });
            if !generation.is_null() {
                value["generation"] = generation;
            }
            value
        };
        // Everything else a plugin or the host could call for that chat is
        // refused. The one exception says that a chat was switched off.
        assert_eq!(
            passes(named("c9", "m1", "a", json!(run))),
            [INVOKE, "chat.revoked", SET_STATE, READ_MESSAGE]
        );
        // A read finds its run by the number, whatever else it names.
        assert_eq!(
            passes(named("c9", "m1", "b", json!(run))),
            ["chat.revoked", READ_MESSAGE]
        );
        for (what, value) in [
            ("another message", named("c9", "m2", "a", json!(run))),
            ("another chat", named("c8", "m1", "a", json!(run))),
            ("an older run", named("c9", "m1", "a", json!(run - 1))),
            ("a later run", named("c9", "m1", "a", json!(run + 1))),
            ("no number", named("c9", "m1", "a", Value::Null)),
            ("a number that is none", named("c9", "m1", "a", json!("17"))),
        ] {
            assert_eq!(passes(value), ["chat.revoked"], "{what}");
        }
        // The same holds in a chat that is on: a message needs its click.
        authority.enable_chat("c9");
        for message in ["m1", "m2"] {
            for generation in [json!(run - 1), Value::Null] {
                let value = named("c9", message, "a", generation);
                let method = |method| call(&authority, &pipe, method, value.clone()).map(|_| ());
                assert_eq!(method(INVOKE), Err(Refusal::MessageNotGranted));
                assert_eq!(method(READ_MESSAGE), Err(Refusal::MessageNotGranted));
            }
        }
    }

    #[test]
    fn a_legacy_click_opens_one_read_of_its_message() {
        for api in [NEWEST, ApiVersion(1, 2)] {
            let (mut authority, pipe) = off(api, &all());
            let a = on("c9", "m1", "a");
            let about = |message: &str| json!({ "chat": "c9", "message": message, "command": "a" });
            let read =
                |authority: &Authority, value: Value| done(authority, &pipe, READ_MESSAGE, value);
            let hidden = authority.start_use(a.clone(), false, true);
            assert_eq!(done(&authority, &pipe, INVOKE, about("m1")), Ok(()));
            let refused = Err(Refusal::ChatNotEnabled);
            assert_eq!(read(&authority, about("m2")), refused);
            let other = json!({ "chat": "c8", "message": "m1" });
            assert_eq!(read(&authority, other), refused);
            // It is told no number, so a read that names one is not its own.
            for generation in [0, hidden - 1, hidden, hidden + 1] {
                let mut value = about("m1");
                value["generation"] = generation.into();
                assert_eq!(read(&authority, value), refused, "{generation}");
            }
            for value in [
                json!({ "chat": "c9", "message": "m1", "contribution": "a", "active": true }),
                json!({ "chat": "c9", "message": "m1", "contribution": "a", "generation": 1 }),
            ] {
                let state = call(&authority, &pipe, SET_STATE, value);
                assert_eq!(state.unwrap_err(), Refusal::InvalidParams, "{api}");
            }
            assert_eq!(read(&authority, about("m1")), Ok(()));
            assert_eq!(read(&authority, about("m1")), refused);

            // Two clicks renew the one read, and another action adds none.
            authority.start_use(a.clone(), false, true);
            authority.start_use(a.clone(), false, true);
            authority.start_use(on("c9", "m1", "b"), false, true);
            assert_eq!(read(&authority, about("m1")), Ok(()));
            assert_eq!(read(&authority, about("m1")), refused);
            // Both clicks are answered, whichever answer comes first.
            let run = authority.start_use(a.clone(), false, true);
            let first = call(&authority, &pipe, INVOKE, about("m1")).unwrap();
            assert_eq!(authority.start_use(a.clone(), false, true), run);
            assert_eq!(authority.confirm(&first), Ok(()));
            authority.settle(&a, run, true);
            assert_eq!(read(&authority, about("m1")), Ok(()));

            authority.start_use(a.clone(), false, true);
            let_the_clicks_age(&authority);
            assert_eq!(read(&authority, about("m1")), refused);
            authority.start_use(a.clone(), false, true);
            authority.disable_chat("c9");
            assert_eq!(read(&authority, about("m1")), refused);
            authority.start_use(a.clone(), false, true);
            authority.retire();
            assert_eq!(read(&authority, about("m1")), Err(Refusal::StaleEpoch));

            let mut others = all();
            others.remove(&Permission::ChatMessage);
            let (mut authority, pipe) = off(api, &others);
            authority.start_use(a, false, true);
            assert_eq!(
                done(&authority, &pipe, READ_MESSAGE, about("m1")),
                Err(Refusal::PermissionDenied)
            );
        }
    }

    #[test]
    fn a_run_and_a_legacy_click_never_take_each_others_read() {
        let (mut authority, pipe) = off(NEWEST, &all());
        let plain = json!({ "chat": "c9", "message": "m1" });
        let run = authority.start_use(on("c9", "m1", "a"), true, true);
        let numbered = json!({ "chat": "c9", "message": "m1", "generation": run });
        let read = |authority: &Authority, value: &Value| {
            done(authority, &pipe, READ_MESSAGE, value.clone())
        };
        // Leaving the number out gains nothing and costs the run nothing.
        assert_eq!(read(&authority, &plain), Err(Refusal::ChatNotEnabled));
        authority.start_use(on("c9", "m1", "legacy"), false, true);
        assert_eq!(read(&authority, &plain), Ok(()));
        assert_eq!(read(&authority, &plain), Err(Refusal::ChatNotEnabled));
        assert_eq!(read(&authority, &numbered), Ok(()));
        // The other way round.
        let run = authority.start_use(on("c9", "m1", "a"), true, true);
        let numbered = json!({ "chat": "c9", "message": "m1", "generation": run });
        authority.start_use(on("c9", "m1", "legacy"), false, true);
        assert_eq!(read(&authority, &numbered), Ok(()));
        assert_eq!(read(&authority, &numbered), Err(Refusal::ChatNotEnabled));
        assert_eq!(read(&authority, &plain), Ok(()));
    }

    #[test]
    fn what_comes_late_from_one_run_changes_nothing_in_the_next() {
        let (mut authority, pipe) = off(NEWEST, &all());
        let a = on("c9", "m1", "a");
        let told = |run: u64| {
            json!({ "chat": "c9", "message": "m1", "command": "a", "contribution": "a",
                "generation": run })
        };
        let first = authority.start_use(a.clone(), true, true);
        let started = call(&authority, &pipe, INVOKE, told(first)).unwrap();
        let late: Vec<Admission> = [SET_STATE, READ_MESSAGE]
            .map(|method| call(&authority, &pipe, method, told(first)).unwrap())
            .into();
        authority.mark(&a, first, true).unwrap();
        assert!(authority.stop_use(&a, first));
        let stopped = call(&authority, &pipe, INVOKE, told(first)).unwrap();
        let second = authority.start_use(a.clone(), true, true);
        assert!(second > first);
        // Both answers, both states and the read of the first run are late.
        for admission in late.iter().chain([&started, &stopped]) {
            assert_eq!(authority.confirm(admission), Err(Refusal::ChatNotEnabled));
        }
        for active in [false, true] {
            assert_eq!(
                authority.mark(&a, first, active),
                Err(Refusal::ChatNotEnabled)
            );
        }
        authority.settle(&a, first, true);
        authority.settle(&a, first, false);
        assert!(!authority.stop_use(&a, first));
        // The second is as the click left it: open, unread, not yet running.
        assert!(!authority.is_active(&a, second));
        assert_eq!(done(&authority, &pipe, READ_MESSAGE, told(second)), Ok(()));
        authority.mark(&a, second, true).unwrap();
        assert!(authority.is_active(&a, second));
    }

    #[test]
    fn an_answer_and_a_state_may_overtake_each_other() {
        let (mut authority, pipe) = off(NEWEST, &all());
        let a = on("c9", "m1", "a");
        let run = authority.start_use(a.clone(), true, false);
        let told = json!({ "chat": "c9", "message": "m1", "command": "a", "generation": run });
        // The start is answered before the plugin's word that it runs.
        authority.settle(&a, run, false);
        assert!(!authority.is_active(&a, run));
        authority.mark(&a, run, true).unwrap();
        assert!(authority.is_active(&a, run));
        // It says that it ended before it answers the stop: that answer
        // still counts, so a good stop is no error.
        assert!(authority.stop_use(&a, run));
        let stop = call(&authority, &pipe, INVOKE, told).unwrap();
        authority.mark(&a, run, false).unwrap();
        assert_eq!(authority.confirm(&stop), Ok(()));
        authority.settle(&a, run, true);
        assert_eq!(open_uses(&authority), 0);
        // A refused stop leaves it running.
        let run = authority.start_use(a.clone(), true, false);
        authority.mark(&a, run, true).unwrap();
        assert!(authority.stop_use(&a, run));
        authority.settle(&a, run, false);
        assert!(authority.is_active(&a, run));
    }

    #[test]
    fn a_plugin_starts_a_run_itself_only_in_a_chat_that_is_on() {
        let (mut authority, pipe) = off(NEWEST, &all());
        let a = on("c1", "m1", "a");
        let start = json!({ "chat": "c1", "message": "m1", "contribution": "a", "active": true });
        let state = |authority: &Authority| done(authority, &pipe, SET_STATE, start.clone());
        assert_eq!(state(&authority), Err(Refusal::ChatNotEnabled));
        assert_eq!(authority.open_run(a.clone()), Err(Refusal::ChatNotEnabled));
        authority.enable_chat("c1");
        // While the operator's own run is open it starts none beside it.
        let clicked = authority.start_use(a.clone(), true, true);
        assert_eq!(
            authority.open_run(a.clone()),
            Err(Refusal::MessageNotGranted)
        );
        authority.settle(&a, clicked, true);
        assert_eq!(state(&authority), Ok(()));
        let run = authority.open_run(a.clone()).unwrap();
        assert!(authority.is_active(&a, run));
        assert_eq!(
            authority.open_run(a.clone()),
            Err(Refusal::MessageNotGranted)
        );
        // It opens no read, and from here on it is a run like any other.
        let told = json!({ "chat": "c1", "message": "m1", "command": "a", "generation": run });
        assert_eq!(
            done(&authority, &pipe, READ_MESSAGE, told.clone()),
            Err(Refusal::MessageNotGranted)
        );
        assert!(authority.stop_use(&a, run));
        assert_eq!(done(&authority, &pipe, INVOKE, told), Ok(()));
        // The switch ends it.
        authority.disable_chat("c1");
        assert!(!authority.is_active(&a, run));
        assert_eq!(open_uses(&authority), 0);
    }

    #[test]
    fn a_run_that_ended_stays_ended_and_leaves_nothing() {
        let (mut authority, _pipe) = off(NEWEST, &all());
        let a = on("c9", "m1", "a");
        // Its start and its stop are both unanswered when it ends.
        let run = authority.start_use(a.clone(), true, true);
        authority.mark(&a, run, true).unwrap();
        assert!(authority.stop_use(&a, run));
        authority.mark(&a, run, false).unwrap();
        assert_eq!(
            authority.mark(&a, run, true),
            Err(Refusal::ChatNotEnabled),
            "it became active again"
        );
        assert!(!authority.stop_use(&a, run));
        authority.settle(&a, run, true);
        assert_eq!(open_uses(&authority), 1, "one answer is still open");
        assert_eq!(authority.mark(&a, run, true), Err(Refusal::ChatNotEnabled));
        authority.settle(&a, run, false);
        assert_eq!(open_uses(&authority), 0);
        assert_eq!(authority.mark(&a, run, true), Err(Refusal::ChatNotEnabled));
        // A start that was refused, and one the plugin never spoke of again.
        let run = authority.start_use(a.clone(), true, true);
        authority.settle(&a, run, true);
        assert_eq!(open_uses(&authority), 0);
        let run = authority.start_use(a.clone(), true, true);
        let_the_clicks_age(&authority);
        assert_eq!(open_uses(&authority), 1, "its answer is still open");
        authority.settle(&a, run, false);
        assert_eq!(open_uses(&authority), 0);
    }

    #[test]
    fn a_use_ends_with_the_switch_the_process_and_the_plugin() {
        type Change = fn(&mut Authority);
        let changes: [(&str, Change); 4] = [
            ("disable_chat", |authority| authority.disable_chat("c9")),
            ("retire", Authority::retire),
            ("forget_chats", Authority::forget_chats),
            ("approve", |authority| authority.approve(&all())),
        ];
        for (change, end) in changes {
            for enabled in [true, false] {
                let (mut authority, _pipe) = off(NEWEST, &all());
                if enabled {
                    authority.enable_chat("c9");
                }
                let a = on("c9", "m1", "a");
                let run = authority.start_use(a.clone(), true, true);
                authority.mark(&a, run, true).unwrap();
                authority.start_use(on("c9", "m2", "b"), false, true);
                end(&mut authority);
                assert_eq!(open_uses(&authority), 0, "{change}");
                assert!(!authority.stop_use(&a, run), "{change}");
            }
        }
        // Another chat's stay with that chat.
        let (mut authority, _pipe) = off(NEWEST, &all());
        let kept = authority.start_use(on("c8", "m1", "a"), true, true);
        authority.disable_chat("c9");
        authority
            .mark(&on("c8", "m1", "a"), kept, true)
            .expect("the switch of one chat ended a run in another");
    }

    #[test]
    fn a_click_opens_no_feed_and_does_not_end_the_operators_stop() {
        let (mut authority, pipe) = off(NEWEST, &all());
        let event = params(json!({ "chat": "c9", "message": "m1", "command": "a" }));
        authority.start_use(on("c9", "m1", "a"), true, true);
        for method in [
            "chat.event",
            "chat.subscribe",
            "chat.turns",
            "chat.send",
            "context.set",
        ] {
            let side = if method == "chat.event" {
                ToPlugin
            } else {
                ToHost
            };
            let refused = authority.admit(&pipe, side, method, &event).unwrap_err();
            assert_eq!(refused, Refusal::ChatNotEnabled, "{method}");
        }
        authority.enable_chat("c9");
        authority.operator_stopped("c9");
        let run = authority.start_use(on("c9", "m1", "a"), true, true);
        authority.mark(&on("c9", "m1", "a"), run, true).unwrap();
        let send = authority.admit(&pipe, ToHost, "chat.send", &params(json!({ "chat": "c9" })));
        assert_eq!(send.unwrap_err(), Refusal::Stopped);
    }

    #[test]
    fn a_stopped_chat_takes_no_new_work_until_the_operator_goes_on() {
        let (mut authority, pipe) = open();
        let call = |authority: &Authority, method: &str| {
            authority.admit(&pipe, ToHost, method, &params(json!({ "chat": "c1" })))
        };
        let queued = call(&authority, "chat.send").unwrap();
        authority.operator_stopped("c1");
        assert_eq!(call(&authority, "chat.send").unwrap_err(), Refusal::Stopped);
        assert_eq!(authority.confirm(&queued), Err(Refusal::Stopped));
        // Reading, drafting and the operator's own dictation go on.
        for method in [
            "chat.subscribe",
            "chat.turns",
            "chat.setDraft",
            "chat.submitAsOperator",
        ] {
            call(&authority, method).unwrap();
        }
        // Switching the plugin off and on is not the operator going on.
        authority.disable_chat("c1");
        authority.enable_chat("c1");
        assert_eq!(call(&authority, "chat.send").unwrap_err(), Refusal::Stopped);
        // Their next message is, and so is the act that resumes a chat they
        // cannot write in.
        authority.operator_resumed("c1");
        call(&authority, "chat.send").unwrap();
    }

    #[test]
    fn an_uninstall_switches_the_plugin_off_in_every_chat() {
        let (mut authority, pipe) = open();
        authority.enable_chat("c2");
        let admission = set_state(&authority, &pipe).unwrap();
        authority.forget_chats();
        assert!(!authority.chat_enabled("c1") && !authority.chat_enabled("c2"));
        assert_eq!(authority.confirm(&admission), Err(Refusal::StaleEpoch));
        // On again is a new grant under a new process, never the old one.
        let next = authority.attach();
        authority.serve(&next).unwrap();
        let subscribe = |authority: &Authority| {
            authority.admit(
                &next,
                ToHost,
                "chat.subscribe",
                &params(json!({ "chat": "c1" })),
            )
        };
        assert_eq!(subscribe(&authority).unwrap_err(), Refusal::ChatNotEnabled);
        authority.enable_chat("c1");
        subscribe(&authority).unwrap();
    }
}
