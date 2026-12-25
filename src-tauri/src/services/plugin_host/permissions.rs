//! What one plugin may do at this moment. A call passes only when its pipe and
//! epoch are the current ones and the method, its direction, the agreed API
//! version, the grant and the chat all allow it. Everything else is refused.

use serde_json::{Map, Value};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::Mutex;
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
/// Three rows have a check of their own beside the table: `chat.readMessage`
/// ([`Authority::grant_message`]), `chat.revoked` ([`ABOUT_A_CHAT`]) and
/// `chat.send` ([`STARTS_WORK`]).
const METHODS: [(&str, Direction, ApiVersion, Access, bool); 26] = {
    use Access::{Implicit, Lifecycle, Needs, Teardown};
    use Direction::{ToHost, ToPlugin};
    use Permission::{ChatEvents, ChatHistory, ChatInput, ChatMessage, ChatSend, Notify, Ui};
    const V1_0: ApiVersion = ApiVersion(1, 0);
    const V1_1: ApiVersion = ApiVersion(1, 1);
    const V1_2: ApiVersion = ApiVersion(1, 2);
    [
        ("initialize", ToPlugin, V1_0, Lifecycle, false),
        ("activate", ToPlugin, V1_0, Lifecycle, false),
        ("migrate", ToPlugin, V1_0, Lifecycle, false),
        ("ping", ToPlugin, V1_0, Lifecycle, false),
        ("deactivate", ToPlugin, V1_0, Teardown, false),
        ("command.invoke", ToPlugin, V1_0, Needs(Ui), false),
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
    ]
};

/// Tells the plugin that it was switched off for the chat it names, so it
/// names a chat the plugin is no longer on for.
const ABOUT_A_CHAT: [&str; 1] = ["chat.revoked"];

/// Reads one message, and only under a grant for that message.
const READ_MESSAGE: &str = "chat.readMessage";

/// Calls that start new work in a chat on the plugin's own account. After the
/// operator stopped a turn there they are refused until the operator goes on.
/// `chat.submitAsOperator` is not one of them: it is the operator's dictation.
const STARTS_WORK: [&str; 1] = ["chat.send"];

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

/// A call that passed every check, and what it passed them under.
#[derive(Debug)]
pub struct Admission {
    method: &'static str,
    epoch: u64,
    /// The chat it names and the number of the grant that was in force.
    chat: Option<(String, u64)>,
    /// The message it reads. The grant for it is used up when the call takes
    /// effect.
    message: Option<String>,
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
    declared: BTreeSet<Permission>,
    granted: BTreeSet<Permission>,
    /// Changes whenever what was admitted before must stop counting.
    epoch: u64,
    /// Whether the current process gets more than lifecycle calls.
    serving: bool,
    /// The chats the plugin is switched on for, each with its grant's number.
    chats: HashMap<String, u64>,
    /// The messages the plugin may read once, by chat and message, each with
    /// the moment its grant ends. Behind a lock because a grant is used up by
    /// [`Authority::confirm`], which only reads everything else.
    messages: Mutex<HashMap<(String, String), Instant>>,
    /// The chats in which the operator stopped a turn and has not gone on.
    stopped: HashSet<String>,
}

impl Authority {
    /// `approved` is what the operator approved. A permission the manifest
    /// does not ask for is not granted by it.
    pub fn new(manifest: &Manifest, approved: &BTreeSet<Permission>) -> Self {
        Self {
            plugin: manifest.id.clone(),
            api: manifest.api,
            declared: manifest.permissions.clone(),
            granted: &manifest.permissions & approved,
            epoch: unique(),
            serving: false,
            chats: HashMap::new(),
            messages: Mutex::new(HashMap::new()),
            stopped: HashSet::new(),
        }
    }

    fn messages(&self) -> std::sync::MutexGuard<'_, HashMap<(String, String), Instant>> {
        // The map is whole after every statement that holds the lock.
        self.messages
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The identity of a process that is about to start. It ends the epoch of
    /// the one before it.
    pub fn attach(&mut self) -> Pipe {
        self.retire();
        Pipe {
            plugin: self.plugin.clone(),
            epoch: self.epoch,
        }
    }

    /// Opens what was granted to the process behind `pipe`, once it has
    /// started completely. An older process that finishes late opens nothing.
    pub fn serve(&mut self, pipe: &Pipe) -> Result<(), Refusal> {
        self.check(pipe)?;
        self.serving = true;
        Ok(())
    }

    /// Ends the epoch: the running process and everything it still has open
    /// lose their rights at once.
    pub fn retire(&mut self) {
        self.epoch = unique();
        self.serving = false;
        self.messages().clear();
    }

    /// Replaces the approved permissions. The process has to be started again
    /// to get them, because a running one is never downgraded in place.
    pub fn approve(&mut self, approved: &BTreeSet<Permission>) {
        self.granted = &self.declared & approved;
        self.retire();
    }

    pub fn enable_chat(&mut self, chat: &str) {
        self.chats.entry(chat.to_string()).or_insert_with(unique);
    }

    /// Switches the plugin off for `chat`. Switching it on again gives a new
    /// grant, which nothing admitted under the old one can use.
    pub fn disable_chat(&mut self, chat: &str) {
        self.chats.remove(chat);
        self.messages().retain(|(of, _), _| of != chat);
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

    /// Lets the plugin read `message` of `chat` once within `ttl`. The plugin
    /// has to be on for the chat. The grant ends with the first read that
    /// takes effect, with `ttl`, with the epoch and with the chat's switch.
    pub fn grant_message(
        &mut self,
        chat: &str,
        message: &str,
        ttl: Duration,
    ) -> Result<(), Refusal> {
        if !self.chats.contains_key(chat) {
            return Err(Refusal::ChatNotEnabled);
        }
        let now = Instant::now();
        let mut messages = self.messages();
        messages.retain(|_, ends| *ends > now);
        messages.insert((chat.to_string(), message.to_string()), now + ttl);
        Ok(())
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
        if pipe.epoch != self.epoch {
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
        let chat = match params.get("chat") {
            Some(Value::String(_)) if ABOUT_A_CHAT.contains(&method) => None,
            None if !in_chat && !ABOUT_A_CHAT.contains(&method) => None,
            Some(Value::String(chat)) => {
                let grant = self.chats.get(chat).ok_or(Refusal::ChatNotEnabled)?;
                Some((chat.clone(), *grant))
            }
            _ => return Err(Refusal::InvalidParams),
        };
        let mut message = None;
        if let Some((chat, _)) = &chat {
            if STARTS_WORK.contains(&method) && self.stopped.contains(chat) {
                return Err(Refusal::Stopped);
            }
            if method == READ_MESSAGE {
                let Some(Value::String(named)) = params.get("message") else {
                    return Err(Refusal::InvalidParams);
                };
                let key = (chat.clone(), named.clone());
                if self
                    .messages()
                    .get(&key)
                    .is_none_or(|ends| *ends <= Instant::now())
                {
                    return Err(Refusal::MessageNotGranted);
                }
                message = Some(key.1);
            }
        }
        Ok(Admission {
            method,
            epoch: self.epoch,
            chat,
            message,
        })
    }

    /// Whether what `admission` was given under still holds. The step that
    /// gives the call its effect asks this, and keeps hold of the authority
    /// until the effect is there.
    pub fn confirm(&self, admission: &Admission) -> Result<(), Refusal> {
        if admission.epoch != self.epoch {
            return Err(Refusal::StaleEpoch);
        }
        let Some((chat, grant)) = &admission.chat else {
            return Ok(());
        };
        if self.chats.get(chat) != Some(grant) {
            return Err(Refusal::ChatNotEnabled);
        }
        if STARTS_WORK.contains(&admission.method) && self.stopped.contains(chat) {
            return Err(Refusal::Stopped);
        }
        if let Some(message) = &admission.message {
            // Taken out here, so the grant serves one read and no second.
            let ends = self.messages().remove(&(chat.clone(), message.clone()));
            if ends.is_none_or(|ends| ends <= Instant::now()) {
                return Err(Refusal::MessageNotGranted);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::super::manifest::Host;
    use super::*;
    use serde_json::json;
    use Direction::{ToHost, ToPlugin};

    const NEWEST: ApiVersion = ApiVersion(1, 2);
    const LIFECYCLE: [&str; 5] = ["initialize", "activate", "migrate", "ping", "deactivate"];
    const HOUR: Duration = Duration::from_secs(3600);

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
        let manifest = json!({
            "id": id,
            "version": "1.0.0",
            "hostApi": "*",
            "minApp": "1.0.0",
            "dataSchema": 1,
            "backend": { "kind": "exe", "entry": "backend/echo.exe" },
            "permissions": names,
        });
        let host = Host {
            app: &semver::Version::new(1, 0, 0),
            api: &[api],
            contributions: &[],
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
        authority.grant_message("c1", "m1", HOUR).unwrap();
        (authority, pipe)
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
            json!({ "chat": "c1", "message": "m1" }),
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
    fn each_permission_opens_its_own_methods_only() {
        let opened: [(Permission, &[&str]); 11] = [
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
                ],
            ),
            (Permission::ChatSend, &["chat.send"]),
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
    fn a_method_starts_with_the_api_version_that_brought_it() {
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
        assert_eq!(
            missing(ApiVersion(1, 0)),
            [&since_1_1[..], &since_1_2].concat()
        );
        assert_eq!(missing(ApiVersion(1, 1)), since_1_2);
        assert_eq!(missing(ApiVersion(1, 2)), [""; 0]);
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
                "context.set"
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

    fn read(authority: &Authority, pipe: &Pipe, message: &str) -> Result<Admission, Refusal> {
        let params = params(json!({ "chat": "c1", "message": message }));
        authority.admit(pipe, ToHost, "chat.readMessage", &params)
    }

    #[test]
    fn a_message_is_read_once_under_its_own_grant() {
        let (mut authority, pipe) = open();
        assert_eq!(
            read(&authority, &pipe, "m2").unwrap_err(),
            Refusal::MessageNotGranted
        );
        let missing = params(json!({ "chat": "c1" }));
        assert_eq!(
            authority
                .admit(&pipe, ToHost, "chat.readMessage", &missing)
                .unwrap_err(),
            Refusal::InvalidParams
        );
        assert_eq!(
            authority.grant_message("c2", "m1", HOUR),
            Err(Refusal::ChatNotEnabled)
        );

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
        authority.grant_message("c1", "m2", Duration::ZERO).unwrap();
        assert_eq!(
            read(&authority, &pipe, "m2").unwrap_err(),
            Refusal::MessageNotGranted
        );
        authority
            .grant_message("c1", "m3", Duration::from_millis(40))
            .unwrap();
        let late = read(&authority, &pipe, "m3").unwrap();
        std::thread::sleep(Duration::from_millis(60));
        assert_eq!(authority.confirm(&late), Err(Refusal::MessageNotGranted));

        // It ends with the chat's switch and with the epoch.
        authority.grant_message("c1", "m4", HOUR).unwrap();
        authority.disable_chat("c1");
        authority.enable_chat("c1");
        assert_eq!(
            read(&authority, &pipe, "m4").unwrap_err(),
            Refusal::MessageNotGranted
        );
        authority.grant_message("c1", "m5", HOUR).unwrap();
        let next = authority.attach();
        authority.serve(&next).unwrap();
        assert_eq!(
            read(&authority, &next, "m5").unwrap_err(),
            Refusal::MessageNotGranted
        );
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
