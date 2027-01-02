//! Owns every installed plugin for the app.
//!
//! The packages are below `<root>/plugins/`, what a plugin can make again
//! below `<root>/cache/plugins/<id>/`, and the settings the operator chose in
//! `flock-settings.json` in the plugin's current data generation, so an
//! upgrade copies them and a rollback finds the old ones.
//!
//! One change to what is installed runs at a time: it holds the registry.
//! Each running backend has a task of its own that reads its pipe the whole
//! time ([`Running::serve`]), so what the backend calls is carried out while
//! a call to it is still open. A backend that crashes is started again after
//! the wait [`Backoff`] names, until it has crashed too often.
//!
//! Which chats a plugin is switched on for is kept for this run of the app
//! only: after a restart of the app the operator switches it on again.

use semver::Version;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StateLock, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot, Mutex};

use super::broker;
use super::chat_feed::{self, ChatFeed};
use super::context::{ContextPacks, TurnAccount};
use super::descriptors::{
    self, COLLECTION, COMMAND, ITEM_COMMANDS, MAX_GROUP_CHARS, MESSAGE_ACTION, SETTINGS,
    SIDEBAR_ITEM_SECTION, SIDEBAR_VIEW,
};
use super::drafts::Drafts;
use super::manifest::{
    is_arg_key, Host, Manifest, MAX_VIEW_LABEL_CHARS, MAX_VIEW_SECTIONS, MAX_VIEW_SECTION_COMMANDS,
};
use super::package::{ApprovedPackage, MANIFEST};
use super::permissions::{ActionOn, Authority};
use super::registry::{self, Action, Asked, Kind, Origin, Record, Registry, RegistryError};
use super::sidebar_chats::{self, SidebarChats};
use super::sidebar_visibility::{Change, SidebarVisibility, Visibility};
use super::supervisor::{Backoff, Ended, Failure, Launch, Order, Running, Service};
use super::types::{safe_line, unique, ApiVersion, PluginId, Refusal};
use crate::services::agent_host::protocol;

#[path = "decoration.rs"]
pub(crate) mod decoration;

/// The host API this app serves.
const API: [ApiVersion; 8] = [
    ApiVersion(1, 0),
    ApiVersion(1, 1),
    ApiVersion(1, 2),
    ApiVersion(1, 3),
    ApiVersion(1, 4),
    ApiVersion(1, 5),
    ApiVersion(1, 6),
    ApiVersion(1, 7),
];
/// The switch of a plugin in a chat's toolbar.
const TOGGLE: &str = "chat.toggle";
const STATUS_PILL: &str = "chat.status";
/// The contribution types this app has.
const CONTRIBUTIONS: [&str; 9] = [
    descriptors::DECORATION,
    TOGGLE,
    MESSAGE_ACTION,
    STATUS_PILL,
    SETTINGS,
    COMMAND,
    SIDEBAR_VIEW,
    SIDEBAR_ITEM_SECTION,
    COLLECTION,
];
/// The contribution types whose id `command.invoke` can name.
const INVOKED: [&str; 3] = [TOGGLE, MESSAGE_ACTION, COMMAND];
/// The methods this app carries out.
const READY: &[&str] = &[
    "initialize",
    "activate",
    "migrate",
    "deactivate",
    "command.invoke",
    "decoration.resolve",
    "settings.check",
    "settings.changed",
    "chat.revoked",
    "chat.event",
    "ui.setState",
    "chat.subscribe",
    "chat.unsubscribe",
    "chat.readTurn",
    "chat.readMessage",
    "context.bind",
    "context.release",
    "context.set",
    "chat.setDraft",
    "chat.submitAsOperator",
    "chat.turns",
    "notify.show",
    "chat.send",
    "chat.sendGuard",
];
const SETTINGS_FILE: &str = "flock-settings.json";
/// How long an answer to `command.invoke` may take. A test can wait it out.
const INVOKE_LIMIT: Duration = Duration::from_secs(if cfg!(test) { 5 } else { 60 });
/// The version from which a plugin is asked before a setting is saved.
const CHECKS_SINCE: ApiVersion = ApiVersion(1, 4);
/// From the click to the answer. A test can wait it out.
const CHECK_LIMIT: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 5 });
/// Why a setting was not saved, when the plugin itself did not say so.
const NOT_RUNNING: &str = "It is not running, so it cannot check this setting. \
    Turn it on or restart it first, or choose the default.";
const NO_ANSWER: &str = "It did not say within 5 seconds whether this works. Nothing was changed.";
const NO_REASON: &str = "It refused this setting without saying why. Nothing was changed.";
const STOPPED: &str = "It stopped while it checked this setting. Nothing was changed.";
const COMMAND_BACKED: &str = "This setting is managed by its command";
const ANOTHER_CHANGE: &str =
    "Another plugin change is still open. Nothing was changed. Finish it and try again.";
const ANOTHER_SETTING: &str =
    "Another setting was changed meanwhile. Nothing was changed here, try again.";
const MIGRATE_LIMIT: Duration = Duration::from_secs(60);
/// How long the operator may take to answer an install question.
const QUESTION_LIMIT: Duration = Duration::from_secs(600);
/// The most characters a plugin shows about its state: in a pill, or why a
/// run of a message action failed.
const MAX_PILL_TEXT_CHARS: usize = 120;
/// How many runs of its message actions one plugin may show at once.
const MAX_ACTION_STATES: usize = 32;
const MAX_MESSAGE_ID_CHARS: usize = 128;
/// The most characters a plugin writes into a message box or sends as a turn.
const MAX_MESSAGE_CHARS: usize = 32_000;
const MAX_NOTICE_TITLE_CHARS: usize = 80;
const MAX_NOTICE_TEXT_CHARS: usize = 300;
/// How many notices one plugin may show within [`NOTICE_WINDOW`].
const MAX_NOTICES: usize = 5;
const NOTICE_WINDOW: Duration = Duration::from_secs(10);
/// The turns `chat.turns` answers when the call names no number.
const DEFAULT_TURNS: usize = 20;
/// The most fields a command's form has.
const MAX_COMMAND_FIELDS: usize = 12;
/// How long the description of a sidebar view may be.
const MAX_VIEW_TEXT_CHARS: usize = 200;

pub type Wait<T> = Pin<Box<dyn Future<Output = T> + Send>>;

/// What the manager needs to know about chats.
pub trait Chats: Send + Sync + 'static {
    /// Whether a plugin may be used in `chat` at this moment, or why not: a
    /// chat that does not exist, a hidden one, a benchmark's and a task's are
    /// refused.
    fn eligible(&self, chat: &str) -> Wait<Result<(), Ineligible>>;
    /// The stored updates of `chat`, oldest first.
    fn events(&self, chat: &str) -> Wait<Result<Vec<Value>, String>>;
    /// The provider account the turns of `chat` run on now, under every name
    /// it goes by; none for a chat that does not exist. It reads only, and
    /// holds no secret.
    fn account(&self, chat: &str) -> Wait<Result<Option<TurnAccount>, String>>;
    /// Hands the app a turn to start in `chat` that is not the operator's
    /// own. It does not wait for the turn: it answers whether the app took
    /// it, or why not.
    fn send(&self, chat: &str, turn: SentTurn) -> Result<(), String>;
    /// Shows `shown` in the app's window. It does not wait.
    fn show(&self, shown: Shown) -> Result<(), String>;
    fn decoration_changed(&self, _state: decoration::DecorationState) {}
}

/// Why a plugin was not let into a chat.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ineligible {
    /// The chat is not one for plugins, or no longer.
    Chat(String),
    /// The store could not tell. That says nothing about the chat.
    Unknown(String),
}

impl Ineligible {
    fn reason(self) -> String {
        let (Self::Chat(reason) | Self::Unknown(reason)) = self;
        reason
    }
}

/// A turn that something other than the operator starts in a chat.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SentTurn {
    pub dispatch_id: String,
    pub plugin_activity: Option<String>,
    pub text: String,
    /// The operator cannot write in the chat while the turn runs.
    pub sealed: bool,
    /// The turn is not kept in the chat's history.
    pub ephemeral: bool,
}

/// What the app's window is asked to show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Shown {
    /// Dictated text for the message box of `chat`, which now has `revision`.
    Draft {
        chat: String,
        capture: String,
        text: String,
        revision: u64,
    },
    /// Dictated text to send in `chat` as the operator's own message.
    Submit {
        chat: String,
        capture: String,
        text: String,
        revision: u64,
    },
    /// A notice of the plugin `plugin`, whose name for people is `name`.
    Notice {
        plugin: String,
        name: Option<String>,
        title: Option<String>,
        text: String,
        /// `neutral` or `error`.
        tone: &'static str,
        /// The chat it is about, when it named one.
        chat: Option<String>,
    },
}

pub struct Config {
    /// The Flock root.
    pub root: PathBuf,
    pub app: Version,
    /// The managed Node that runs a `node` backend, when it is installed.
    pub node: Box<dyn Fn() -> Option<PathBuf> + Send + Sync>,
    /// The time limit of each step of a start.
    pub step: Duration,
    /// How long a backend gets to leave when it is stopped.
    pub grace: Duration,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TermsFile {
    pub path: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackageTerms {
    pub en: String,
    pub es: String,
    pub files: Vec<TermsFile>,
}

fn package_terms(staged: &registry::Staged) -> Result<Option<PackageTerms>, PluginError> {
    let Some(terms) = &staged.manifest.install_terms else {
        return Ok(None);
    };
    let folder = staged
        .folder()
        .ok_or_else(|| PluginError::Failed("The staged package is gone".into()))?;
    let package =
        ApprovedPackage::open(folder, &staged.digests.sums).map_err(RegistryError::from)?;
    let mut files = Vec::new();
    for path in &terms.files {
        let bytes = package
            .read(path, 64 * 1024)
            .map_err(|error| PluginError::Failed(format!("installTerms {path}: {error}")))?;
        let invalid =
            || PluginError::Failed(format!("installTerms {path}: expected nonempty UTF-8 text"));
        let text = String::from_utf8(bytes).map_err(|_| invalid())?;
        if text.trim().is_empty()
            || text
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
        {
            return Err(invalid());
        }
        files.push(TermsFile {
            path: path.clone(),
            text,
        });
    }
    Ok(Some(PackageTerms {
        en: terms.en.clone(),
        es: terms.es.clone(),
        files,
    }))
}

/// What the operator is asked before a package is installed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallQuestion {
    pub terms: Option<PackageTerms>,
    pub id: String,
    pub version: String,
    /// SHA-256 of the package file.
    pub sha256: String,
    pub permissions: Vec<String>,
    /// The permissions among them the installed version was not approved for.
    pub added: Vec<String>,
    /// The installed version this one replaces.
    pub replaces: Option<String>,
    /// This version is installed, from another package than this one.
    pub not_the_approved_package: bool,
    /// The version whose set-aside data the install discards.
    pub discards_data_of: Option<String>,
}

/// Asks the operator. Only `true` installs.
pub type Confirm = Box<dyn FnOnce(InstallQuestion) -> Wait<bool> + Send>;

#[derive(Debug, PartialEq, Eq)]
pub enum PluginError {
    /// The operator did not say yes. Nothing was changed.
    Cancelled,
    NotInstalled(String),
    /// The plugin's state, or the request, does not allow this.
    Refused(String),
    Failed(String),
}

impl std::fmt::Display for PluginError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Cancelled => f.write_str("The install was cancelled. Nothing was changed"),
            Self::NotInstalled(id) => write!(f, "The plugin {id} is not installed"),
            Self::Refused(reason) | Self::Failed(reason) => f.write_str(reason),
        }
    }
}

impl From<RegistryError> for PluginError {
    fn from(error: RegistryError) -> Self {
        match error {
            RegistryError::ConfirmationRequired => Self::Cancelled,
            RegistryError::Refused(reason) => Self::Refused(reason),
            other => Self::Failed(other.to_string()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PluginStatus {
    Enabled,
    Disabled,
    Crashed,
    Tampered,
    Incompatible,
    MigrationFailed,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginContributions {
    pub chat_toolbar_toggles: Vec<Value>,
    pub message_actions: Vec<Value>,
    pub status_pills: Vec<Value>,
    pub settings: Vec<Value>,
    /// The commands it runs on request, as it declared them.
    pub commands: Vec<Value>,
    /// The pages it adds to the sidebar.
    pub sidebar_views: Vec<Value>,
    /// Tabs this plugin contributes to sidebar items.
    pub sidebar_item_sections: Vec<Value>,
    /// The lists it lets people browse, as it declared them.
    pub collections: Vec<Value>,
    /// How the groups of its settings are shown, by the name of the group.
    pub settings_groups: Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub activation_id: String,
    pub id: String,
    /// The name its manifest gives for people.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// What it is for, in its manifest's words.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub version: String,
    pub status: PluginStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_detail: Option<String>,
    pub permissions: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_version: Option<String>,
    pub contributions: PluginContributions,
    pub settings_values: Map<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginActiveStatusPill {
    pub plugin_id: String,
    pub pill_id: String,
    pub session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tone: Option<String>,
}

/// A run of a message action the app shows: one that can be stopped, or one
/// that ended with an error.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginActiveMessageAction {
    pub plugin_id: String,
    pub action_id: String,
    pub session_id: String,
    pub message_id: String,
    /// The run this entry shows, from the host's [`unique`]. Never optional:
    /// the button that stops it sends it back.
    pub generation: u64,
    pub active: bool,
    /// Why it ended, when it failed after it had started.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl PluginActiveMessageAction {
    fn is_on(&self, on: &ActionOn) -> bool {
        (&self.session_id, &self.message_id, &self.action_id) == (&on.chat, &on.message, &on.action)
    }

    fn on(&self) -> ActionOn {
        ActionOn {
            chat: self.session_id.clone(),
            message: self.message_id.clone(),
            action: self.action_id.clone(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginHostSnapshot {
    pub plugins: Vec<PluginInfo>,
    pub snapshot_revision: String,
    pub registry_errors: Vec<Value>,
    pub context_by_chat: BTreeMap<String, Value>,
    /// Session id to the ids of the plugins switched on for that chat.
    pub chat_enabled: BTreeMap<String, Vec<String>>,
    pub status_pills: Vec<PluginActiveStatusPill>,
    pub message_action_states: Vec<PluginActiveMessageAction>,
    /// Session id to the id of the plugin that keeps that chat's history.
    /// Such a chat writes nothing to the operator's memory.
    pub history_authorities: BTreeMap<String, String>,
    pub sidebar_links: BTreeMap<String, BTreeMap<String, String>>,
    pub sidebar_owned_chats: BTreeMap<String, BTreeSet<String>>,
    pub sidebar_visibility: BTreeMap<String, Visibility>,
}

/// A backend that is served.
struct Backend {
    /// The number of this one process.
    id: u64,
    orders: mpsc::UnboundedSender<Order>,
    task: tokio::task::JoinHandle<()>,
    /// Goes out with the first sign that the process ends. Its queue is open
    /// and this entry is here until everything it left is cleared away.
    alive: Arc<AtomicBool>,
}

/// Which process was asked about a setting, and about which settings.
struct Checked {
    decoration: bool,
    turn: u64,
    backend_id: u64,
    orders: mpsc::UnboundedSender<Order>,
    settings: Map<String, Value>,
}

/// What a setting needs before it may be stored.
enum Leave {
    /// Nothing: the plugin also runs with a host that asks no questions.
    NotNeeded,
    /// Nothing: the plugin does not run, and this is the field's default.
    Default,
    /// The yes of this process.
    Yes(Checked),
}

struct Plugin {
    decoration: Option<decoration::Session>,
    id: PluginId,
    record: Record,
    /// `None` when this app cannot read the installed manifest.
    manifest: Option<Arc<Manifest>>,
    status: PluginStatus,
    detail: Option<String>,
    authority: Option<Arc<Mutex<Authority>>>,
    backend: Option<Backend>,
    /// The number of the last start or stop. A task that ended learns from
    /// it whether the plugin is still its own to restart.
    turn: u64,
    backoff: Backoff,
    /// What the operator chose, without the defaults.
    settings: Map<String, Value>,
    /// The chats it is switched on for, as its authority has them.
    chats: BTreeSet<String>,
    pills: Vec<PluginActiveStatusPill>,
    /// The runs of its message actions the app shows, oldest first.
    action_states: Vec<PluginActiveMessageAction>,
    /// Runs it started itself and has not been told the number of. No
    /// snapshot shows them: a Stop must not name a run it does not know.
    untold: Vec<PluginActiveMessageAction>,
}

/// A contribution `command.invoke` can name.
struct Invoked {
    kind: &'static str,
    /// It may read the message it is used on.
    reads_message: bool,
    /// It both starts and stops, so each call about it names its run.
    stateful: bool,
    /// It is a message action for chats the plugin is switched on for only.
    requires_chat_on: bool,
}

impl Plugin {
    /// Whether it is asked before a setting is saved. The oldest version it
    /// takes decides, not the agreed one: a plugin from before the check may
    /// well agree on a version that has it, and would not know the question.
    fn checks_settings(&self) -> bool {
        self.manifest
            .as_ref()
            .is_some_and(|manifest| manifest.oldest_api.includes(CHECKS_SINCE))
    }

    /// The process that said yes is the one that is served, and nothing says
    /// that it ends.
    fn still_serves(&self, checked: &Checked) -> bool {
        self.turn == checked.turn
            && self.backend.as_ref().is_some_and(|backend| {
                backend.id == checked.backend_id
                    && backend.alive.load(Ordering::Acquire)
                    && !backend.orders.is_closed()
            })
    }

    /// The descriptors of its contributions of `kind` this app shows, with
    /// the members that count in the agreed version of the host API.
    fn contributed(&self, kind: &str) -> Vec<Value> {
        let Some(manifest) = &self.manifest else {
            return Vec::new();
        };
        manifest
            .contributions
            .iter()
            .filter(|contribution| contribution.available && contribution.kind == kind)
            .map(|contribution| {
                let mut descriptor = contribution.descriptor.clone();
                if let Some(members) = descriptor.as_object_mut() {
                    members.remove("optional");
                    descriptors::agreed(manifest.api, kind, members);
                }
                descriptor
            })
            .collect()
    }

    fn contributes(&self, kinds: &[&str], id: &str) -> bool {
        kinds
            .iter()
            .any(|kind| self.contributed(kind).iter().any(|known| known["id"] == id))
    }

    /// What `command.invoke` can name under `id`.
    fn invoked(&self, id: &str) -> Option<Invoked> {
        INVOKED.into_iter().find_map(|kind| {
            let known = self.contributed(kind);
            let found = known.iter().find(|known| known["id"] == id)?;
            let action = kind == MESSAGE_ACTION;
            Some(Invoked {
                kind,
                reads_message: action && found["readsMessage"] == true,
                stateful: action && found["activeLabel"].is_string(),
                requires_chat_on: action && found["requiresChatOn"] == true,
            })
        })
    }

    /// Leaves nothing on screen, as a process that is gone.
    fn clear_shown(&mut self) {
        self.pills.clear();
        self.action_states.clear();
        self.untold.clear();
    }

    /// Whether one more run can be shown beside those that run already. An
    /// error is no reason against it: it gives way.
    fn has_room(&self, on: &ActionOn) -> bool {
        let shown = self.action_states.iter().chain(&self.untold);
        let running = shown.filter(|shown| shown.active && !shown.is_on(on));
        running.count() < MAX_ACTION_STATES
    }

    /// Shows `run` in place of what its action and message showed. The oldest
    /// error gives way when all places are taken. Whether anything changed.
    fn show(&mut self, run: PluginActiveMessageAction) -> bool {
        let on = run.on();
        let states = &mut self.action_states;
        if let Some(known) = states.iter_mut().find(|shown| shown.is_on(&on)) {
            let changed = *known != run;
            *known = run;
            return changed;
        }
        if states.len() >= MAX_ACTION_STATES {
            if let Some(oldest) = states.iter().position(|shown| !shown.active) {
                states.remove(oldest);
            }
        }
        states.push(run);
        true
    }

    /// Its commands as the app shows them: `id`, `label`, `description`, the
    /// `group` it is listed under, whether it is `advanced`, when it needs a
    /// chat (`requiresChatOn`), whether another surface runs it (`hidden`) or
    /// its answer is shown in place (`inlineResult`), and the `fields` of its
    /// form. Whatever else a descriptor holds, and a field this app cannot
    /// show, is left out.
    fn commands(&self) -> Vec<Value> {
        self.contributed(COMMAND)
            .into_iter()
            .map(|written| {
                let mut command = Map::new();
                for member in ["id", "label", "description"] {
                    if let Some(text) = written[member].as_str() {
                        command.insert(member.into(), text.into());
                    }
                }
                let group = written["group"].as_str();
                if let Some(group) =
                    group.and_then(|group| safe_line(group, MAX_GROUP_CHARS, false))
                {
                    command.insert("group".into(), group.into());
                }
                for member in ["advanced", "hidden", "inlineResult"] {
                    if written[member] == true {
                        command.insert(member.into(), true.into());
                    }
                }
                if let Some(rule) = written.get("requiresChatOn") {
                    command.insert("requiresChatOn".into(), rule.clone());
                }
                let fields: Vec<Value> = written["fields"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|field| field["key"].is_string() && shown_field(field))
                    .take(MAX_COMMAND_FIELDS)
                    .map(|field| {
                        let mut field = field.clone();
                        if field.get("label").is_none() {
                            field["label"] = field["key"].clone();
                        }
                        field
                    })
                    .collect();
                if !fields.is_empty() {
                    command.insert("fields".into(), fields.into());
                }
                Value::Object(command)
            })
            .collect()
    }

    /// Its sidebar views as the app shows them: `id`, `label`, the texts of
    /// the page, the commands the page runs and the tabs of an item's dialog.
    /// A command named here is one of its own commands; a view whose
    /// `listCommand` is not is left out, and so is any other unknown command.
    fn sidebar_views(&self) -> Vec<Value> {
        let commands = self.contributed(COMMAND);
        let known = |id: &str| commands.iter().any(|command| command["id"] == id);
        let line = |text: &Value, limit: usize| {
            text.as_str().and_then(|text| safe_line(text, limit, false))
        };
        self.contributed(SIDEBAR_VIEW)
            .into_iter()
            .filter_map(|written| {
                let list = written["listCommand"].as_str().filter(|id| known(id))?;
                let mut view = Map::new();
                view.insert("id".into(), written["id"].clone());
                let label = line(&written["label"], MAX_VIEW_LABEL_CHARS)
                    .or_else(|| written["id"].as_str().map(str::to_string))?;
                view.insert("label".into(), label.into());
                for (member, limit) in [
                    ("description", MAX_VIEW_TEXT_CHARS),
                    ("emptyTitle", MAX_VIEW_LABEL_CHARS),
                    ("emptyDescription", MAX_VIEW_TEXT_CHARS),
                    ("createLabel", MAX_VIEW_LABEL_CHARS),
                    ("primarySectionTitle", MAX_VIEW_LABEL_CHARS),
                    ("primarySectionDescription", MAX_VIEW_TEXT_CHARS),
                    ("secondarySectionTitle", MAX_VIEW_LABEL_CHARS),
                    ("secondarySectionDescription", MAX_VIEW_TEXT_CHARS),
                ] {
                    if let Some(text) = line(&written[member], limit) {
                        view.insert(member.into(), text.into());
                    }
                }
                if let Some(icon) = written["icon"].as_str() {
                    view.insert("icon".into(), icon.into());
                }
                if written["previewInSidebar"] == true {
                    view.insert("previewInSidebar".into(), true.into());
                }
                view.insert("listCommand".into(), list.into());
                for member in ["createCommand", "startChatCommand"]
                    .into_iter()
                    .chain(ITEM_COMMANDS)
                {
                    if let Some(id) = written[member].as_str().filter(|id| known(id)) {
                        view.insert(member.into(), id.into());
                    }
                }
                if let Some(arg) = written["itemArg"].as_str().filter(|arg| is_arg_key(arg)) {
                    view.insert("itemArg".into(), arg.into());
                }
                let sections: Vec<Value> = written["configureSections"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|section| {
                        let title = line(&section["title"], MAX_VIEW_LABEL_CHARS)?;
                        let commands: Vec<Value> = section["commands"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(Value::as_str)
                            .filter(|id| known(id))
                            .take(MAX_VIEW_SECTION_COMMANDS)
                            .map(Value::from)
                            .collect();
                        (!commands.is_empty())
                            .then(|| json!({ "title": title, "commands": commands }))
                    })
                    .take(MAX_VIEW_SECTIONS)
                    .collect();
                if !sections.is_empty() {
                    view.insert("configureSections".into(), sections.into());
                }
                Some(Value::Object(view))
            })
            .collect()
    }

    /// The manifest has checked the limits and resolved each command locally.
    /// One with a `binding` may have written no `commands`.
    fn sidebar_item_sections(&self) -> Vec<Value> {
        self.contributed(SIDEBAR_ITEM_SECTION)
            .into_iter()
            .map(|written| {
                let mut section = json!({
                    "id": written["id"],
                    "title": written["title"],
                    "commands": written.get("commands").cloned().unwrap_or_else(|| json!([])),
                });
                for member in ["detailCommand", "binding", "quickActions", "manageLink"] {
                    if let Some(value) = written.get(member) {
                        section[member] = value.clone();
                    }
                }
                section
            })
            .collect()
    }

    /// Whether `args` fit the form of its command `id`: each field it names
    /// takes its value, and no required one is missing.
    fn check_args(&self, id: &str, args: Option<&Map<String, Value>>) -> Result<(), String> {
        let commands = self.commands();
        let Some(command) = commands.iter().find(|command| command["id"] == id) else {
            return Ok(());
        };
        for field in command["fields"].as_array().into_iter().flatten() {
            let key = field["key"].as_str().unwrap_or_default();
            match args.and_then(|args| args.get(key)) {
                Some(value) => check_setting(field, value)?,
                None if field["required"] == true => {
                    let label = field["label"].as_str().unwrap_or(key);
                    return Err(format!("{label} is required"));
                }
                None => {}
            }
        }
        Ok(())
    }

    /// Whether its command `id`, run with `args`, works in a chat the plugin
    /// is on for and nowhere else.
    fn needs_chat(&self, id: &str, args: Option<&Map<String, Value>>) -> bool {
        self.contributed(COMMAND)
            .iter()
            .find(|command| command["id"] == id)
            .is_some_and(|command| descriptors::needs_chat(command, args))
    }

    /// The id of the switch it shows in a chat's toolbar: its first one.
    fn toggle(&self) -> Option<String> {
        let toggles = self.contributed(TOGGLE);
        Some(toggles.first()?["id"].as_str()?.to_string())
    }

    /// The fields of its settings this app can show.
    fn fields(&self) -> Vec<Value> {
        self.contributed(SETTINGS)
            .into_iter()
            .filter_map(|page| page.get("fields").and_then(Value::as_array).cloned())
            .flatten()
            .filter(|field| field["key"].is_string() && shown_field(field))
            .map(|mut field| {
                if field.get("label").is_none() {
                    field["label"] = field["key"].clone();
                }
                field
            })
            .collect()
    }

    /// How the groups of its settings are shown.
    fn settings_groups(&self) -> Map<String, Value> {
        self.contributed(SETTINGS)
            .iter()
            .filter_map(|page| page["groupOptions"].as_object().cloned())
            .flatten()
            .collect()
    }

    /// Every setting with its value: the operator's, or else the default. One
    /// a command keeps is not among them: the plugin has its value.
    fn settings_values(&self) -> Map<String, Value> {
        let mut values = Map::new();
        for field in self.fields() {
            if descriptors::is_command_backed(&field) {
                continue;
            }
            let Some(key) = field["key"].as_str() else {
                continue;
            };
            let value = self.settings.get(key).or_else(|| field.get("default"));
            if let Some(value) = value {
                values.insert(key.to_string(), value.clone());
            }
        }
        values
    }

    fn info(&self) -> PluginInfo {
        let active = self.record.active.as_ref();
        PluginInfo {
            activation_id: self.turn.to_string(),
            id: self.id.to_string(),
            name: self.manifest.as_ref().and_then(|known| known.name.clone()),
            description: self
                .manifest
                .as_ref()
                .and_then(|known| known.description.clone()),
            version: active
                .map(|active| active.version.clone())
                .unwrap_or_default(),
            status: self.status,
            status_detail: self.detail.clone(),
            permissions: active
                .map(|active| active.permissions.clone())
                .unwrap_or_default(),
            previous_version: self
                .record
                .retained
                .as_ref()
                .map(|retained| retained.version.clone()),
            contributions: PluginContributions {
                chat_toolbar_toggles: self.contributed(TOGGLE),
                message_actions: self.contributed(MESSAGE_ACTION),
                status_pills: self.contributed(STATUS_PILL),
                settings: self.fields(),
                commands: self.commands(),
                sidebar_views: self.sidebar_views(),
                sidebar_item_sections: self.sidebar_item_sections(),
                collections: self.contributed(COLLECTION),
                settings_groups: self.settings_groups(),
            },
            settings_values: self.settings_values(),
        }
    }
}

/// When one plugin last showed notices: no more than [`MAX_NOTICES`] within
/// any [`NOTICE_WINDOW`], so a plugin cannot bury the operator in toasts.
#[derive(Default)]
struct NoticeWindow(VecDeque<Instant>);

impl NoticeWindow {
    /// Whether a notice may be shown at `now`. One that may is counted.
    fn admit(&mut self, now: Instant) -> bool {
        while self
            .0
            .front()
            .is_some_and(|shown| now.duration_since(*shown) >= NOTICE_WINDOW)
        {
            self.0.pop_front();
        }
        if self.0.len() >= MAX_NOTICES {
            return false;
        }
        self.0.push_back(now);
        true
    }
}

struct Inner {
    decoration_sequence: std::sync::atomic::AtomicU64,
    decoration_validation: Arc<Mutex<()>>,
    hold: AtomicBool,
    closing: AtomicBool,
    shutdown: tokio::sync::Notify,
    failures: StateLock<BTreeSet<String>>,
    apply: StateLock<()>,
    switches: Mutex<()>,
    config: Config,
    /// Held by whatever changes what is installed or running.
    registry: Mutex<Registry>,
    pool: std::sync::OnceLock<sqlx::SqlitePool>,
    owned: StateLock<SidebarChats>,
    visibility: StateLock<SidebarVisibility>,
    plugins: StateLock<BTreeMap<String, Plugin>>,
    feed: Arc<ChatFeed>,
    context: Arc<ContextPacks>,
    drafts: Arc<Drafts>,
    /// When each plugin last showed notices.
    notices: StateLock<BTreeMap<String, NoticeWindow>>,
    chats: Arc<dyn Chats>,
    changed: Box<dyn Fn(PluginHostSnapshot) + Send + Sync>,
}

#[derive(Clone)]
pub struct PluginManager {
    inner: Arc<Inner>,
    #[cfg(test)]
    install_question_age: Duration,
}

fn parse(id: &str) -> Result<PluginId, PluginError> {
    PluginId::parse(id).ok_or_else(|| PluginError::Refused(format!("{id:?} is no plugin id")))
}

/// What went wrong with a backend, without anything it sent.
fn describe(failure: &Failure) -> String {
    match failure {
        Failure::Spawn(reason) => format!("The backend could not be started: {reason}"),
        Failure::Job(reason) => format!("The backend could not be contained: {reason}"),
        Failure::Refused(refusal) => refusal.text().1.to_string(),
        Failure::Timeout(method) => format!("The backend did not answer {method} in time"),
        Failure::Plugin(method, _) => format!("The backend answered {method} with an error"),
        Failure::Exited => "The backend exited".to_string(),
        Failure::Broken => "The backend sent a line over the limit or stopped reading".to_string(),
        Failure::TooLong => "The message is too long for the backend".to_string(),
    }
}

fn failed(message: impl Into<String>) -> Value {
    protocol::error(-32000, message)
}

fn invalid(message: impl Into<String>) -> Value {
    protocol::error(protocol::INVALID_PARAMS, message)
}

/// A refusal of this module's own: `code` for a program, `message` for the
/// plugin's author.
fn refused((code, message): (&str, &str)) -> Value {
    protocol::error_with_data(-32000, message, json!({ "code": code }))
}

/// Why a `what` (a turn or a message) of a chat's history was not answered.
/// One that is too long for an answer is refused by a code, and `chat.turns`
/// names the turn, so a plugin asks for the turns before it.
fn unread_error(unread: chat_feed::Unread, what: &str) -> Value {
    match unread {
        chat_feed::Unread::Missing => failed(format!("The chat has no such {what}")),
        chat_feed::Unread::TooLong(turn) => {
            let mut data = json!({ "code": broker::TOO_LONG });
            if let Some(turn) = turn {
                data["turn"] = turn.into();
            }
            protocol::error_with_data(
                -32000,
                format!("The {what} is too long for one answer"),
                data,
            )
        }
    }
}

/// The member `name` of a call's params: a text of 1 to `limit` characters.
fn text_of<'a>(params: &'a Map<String, Value>, name: &str, limit: usize) -> Result<&'a str, Value> {
    match params.get(name).and_then(Value::as_str) {
        Some(text) if !text.is_empty() && text.chars().count() <= limit => Ok(text),
        _ => Err(invalid(format!(
            "{name} is a text of 1 to {limit} characters"
        ))),
    }
}

/// Whether a form can show `field`.
fn shown_field(field: &Value) -> bool {
    match field["type"].as_str() {
        Some("boolean" | "string" | "number") => true,
        Some("select") => {
            descriptors::has_dynamic_options(field)
                || field["options"].as_array().is_some_and(|options| {
                    !options.is_empty() && options.iter().all(|option| option["value"].is_string())
                })
        }
        _ => false,
    }
}

/// The host API a backend is told. A decoration pack that also takes 1.6 may
/// know that version alone: 1.7 brought such a pack nothing it is called
/// with, so it hears what it was built for.
fn launch_api(manifest: &Manifest) -> ApiVersion {
    let known = ApiVersion(1, 6);
    if decoration::contributes(manifest) && manifest.oldest_api == known {
        known
    } else {
        manifest.api
    }
}

fn approved_manifest(folder: &Path, sums: &str) -> Result<Vec<u8>, String> {
    ApprovedPackage::open(folder, sums)
        .and_then(|package| package.read(MANIFEST, super::manifest::MAX_MANIFEST_BYTES as u64))
        .map_err(|_| "The approved decoration manifest could not be verified.".into())
}

/// The operator's settings in the data folder `data`. A file that is not
/// there holds none; one that cannot be read is an error.
fn read_settings(data: &Path, manifest: Option<&Manifest>) -> Result<Map<String, Value>, String> {
    let path = data.join(SETTINGS_FILE);
    let bytes = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(error) => return Err(format!("{}: {error}", path.display())),
    };
    if let Some(manifest) = manifest.filter(|m| decoration::contributes(m)) {
        if !super::rpc::unique_members(&bytes) {
            return Err("Invalid JSON or duplicate decoration setting".into());
        }
        let stored = serde_json::from_slice(&bytes).map_err(|_| "Invalid decoration settings")?;
        decoration::effective(manifest, &stored)?;
        return Ok(stored);
    }
    serde_json::from_slice(&bytes).map_err(|error| format!("{}: {error}", path.display()))
}

/// Replaces the settings file: written beside it, then renamed over it.
fn write_settings(data: &Path, settings: &Map<String, Value>) -> Result<(), String> {
    let path = data.join(SETTINGS_FILE);
    let temporary = data.join(format!("{SETTINGS_FILE}.{}.tmp", unique()));
    let bytes = serde_json::to_vec_pretty(settings).map_err(|error| error.to_string())?;
    let written =
        std::fs::write(&temporary, bytes).and_then(|()| std::fs::rename(&temporary, &path));
    written.map_err(|error| {
        let _ = std::fs::remove_file(&temporary);
        format!("{}: {error}", path.display())
    })
}

/// The params of `command.invoke` for `command` of type `kind` in `chat`. A
/// command run with no chat open carries no `chat` member: it is a call to
/// the plugin itself, and no chat's grant is asked for it. A switch and a
/// message action always name their chat.
fn invocation(
    kind: &str,
    command: &str,
    chat: &str,
    mut members: Map<String, Value>,
) -> Map<String, Value> {
    members.insert("command".into(), command.into());
    if kind != COMMAND || !chat.is_empty() {
        members.insert("chat".into(), chat.into());
    }
    members
}

/// What the plugin's switch is told beside its id and the chat.
fn switched(on: bool) -> Map<String, Value> {
    let mut members = Map::new();
    members.insert("on".into(), on.into());
    members
}

/// Whether `value` is one the settings field `field` takes.
fn check_setting(field: &Value, value: &Value) -> Result<(), String> {
    if descriptors::takes(field, value) {
        Ok(())
    } else {
        Err(format!(
            "This value does not fit the setting {}",
            field["key"]
        ))
    }
}

/// Whether `value` is the default of the settings field `field`. A number is
/// compared as one: the window sends 1 for the default 1.0.
fn is_default(field: &Value, value: &Value) -> bool {
    let default = &field["default"];
    default == value || (default.is_number() && default.as_f64() == value.as_f64())
}

/// Calls `method` and waits until `deadline`, whatever holds the queue or the
/// pipe. The serving loop then finds that nobody waits and withdraws the call.
async fn ask(
    orders: &mpsc::UnboundedSender<Order>,
    method: &'static str,
    params: Map<String, Value>,
    deadline: tokio::time::Instant,
) -> Result<Value, Failure> {
    let (answer, answered) = oneshot::channel();
    orders
        .send(Order::Call {
            method,
            params,
            limit: CHECK_LIMIT,
            deadline: Some(deadline),
            cancel_if_abandoned: true,
            answer,
        })
        .map_err(|_| Failure::Exited)?;
    match tokio::time::timeout_at(deadline, answered).await {
        Ok(Ok(result)) => result,
        Ok(Err(_)) => Err(Failure::Exited),
        Err(_) => Err(Failure::Timeout(method)),
    }
}

/// Why a setting is not saved when its check did not end with a yes.
fn no_leave(failure: Failure) -> PluginError {
    PluginError::Refused(match failure {
        // The plugin's own refusal, which the operator reads in place.
        Failure::Plugin(_, Some(said)) => said,
        Failure::Plugin(_, None) => NO_REASON.into(),
        Failure::Timeout(_) => NO_ANSWER.into(),
        Failure::Exited | Failure::Broken => STOPPED.into(),
        Failure::Refused(refusal) => return not_allowed(refusal),
        other => return PluginError::Failed(describe(&other)),
    })
}

/// What the operator reads when the host itself refuses a call.
fn not_allowed(refusal: Refusal) -> PluginError {
    PluginError::Refused(refusal.text().1.to_string())
}

impl PluginManager {
    /// Reads what is installed below `config.root`. Nothing is started yet:
    /// [`PluginManager::start_all`] does that. `changed` gets the whole state
    /// after every change.
    pub fn open(
        config: Config,
        chats: Arc<dyn Chats>,
        feed: Arc<ChatFeed>,
        context: Arc<ContextPacks>,
        drafts: Arc<Drafts>,
        changed: Box<dyn Fn(PluginHostSnapshot) + Send + Sync>,
    ) -> Result<Self, PluginError> {
        let registry = Registry::new(&config.root);
        registry.clear_staging()?;
        let folder = config.root.join("plugins");
        let mut ids = Vec::new();
        if folder
            .try_exists()
            .map_err(|e| PluginError::Failed(e.to_string()))?
        {
            let entries = std::fs::read_dir(&folder)
                .map_err(|error| PluginError::Failed(format!("{}: {error}", folder.display())))?;
            for entry in entries {
                let entry = entry.map_err(|error| PluginError::Failed(error.to_string()))?;
                // Whatever else lies there is not a plugin's folder.
                if let Some(id) = PluginId::parse(&entry.file_name().to_string_lossy()) {
                    ids.push(id);
                }
            }
        }
        let inner = Arc::new(Inner {
            decoration_sequence: std::sync::atomic::AtomicU64::new(1),
            decoration_validation: Arc::new(Mutex::new(())),
            hold: AtomicBool::new(false),
            closing: AtomicBool::new(false),
            shutdown: Default::default(),
            failures: Default::default(),
            apply: Default::default(),
            switches: Default::default(),
            config,
            registry: Mutex::new(registry),
            pool: Default::default(),
            owned: StateLock::new(SidebarChats::default()),
            visibility: StateLock::new(
                SidebarVisibility::open(&folder).map_err(PluginError::Failed)?,
            ),
            plugins: StateLock::new(BTreeMap::new()),
            feed,
            context,
            drafts,
            notices: StateLock::new(BTreeMap::new()),
            chats,
            changed,
        });
        // The feed outlives nothing here: it is told through a weak hold.
        let observer = Arc::downgrade(&inner);
        inner.context.watch(Box::new(move || {
            if let Some(inner) = observer.upgrade() {
                inner.emit();
            }
        }));
        let watching: Weak<Inner> = Arc::downgrade(&inner);
        inner.feed.watch(Box::new(move |chat, stopped| {
            if let Some(inner) = watching.upgrade() {
                inner.operator_turn(chat, stopped);
            }
        }));
        {
            let mut registry = inner.registry.try_lock().map_err(|_| {
                PluginError::Failed("The plugin registry is in use before it was opened".into())
            })?;
            for id in ids {
                let _ = inner.load(&mut registry, &id);
            }
        }
        Ok(Self {
            inner,
            #[cfg(test)]
            install_question_age: Duration::ZERO,
        })
    }

    /// Starts every plugin that is switched on, at app start.
    pub async fn start_all(&self) {
        let registry = self.inner.registry.lock().await;
        if self.inner.closing.load(Ordering::Acquire) {
            return;
        }
        let ids: Vec<PluginId> = self
            .inner
            .plugins()
            .values()
            .map(|plugin| plugin.id.clone())
            .collect();
        for id in ids {
            if let Err(error) = self.inner.start(&registry, &id).await {
                log::warn!("[plugin-host] {id} did not start: {error}");
            }
        }
        drop(registry);
        self.inner.emit();
    }

    /// Stops every backend, at app exit.
    pub async fn shutdown(&self) {
        self.inner.closing.store(true, Ordering::Release);
        self.inner.shutdown.notify_waiters();
        self.inner.publish_decorations(self.inner.plugins(), false);
        let _registry = self.inner.registry.lock().await;
        let ids: Vec<PluginId> = self
            .inner
            .plugins()
            .values()
            .map(|plugin| plugin.id.clone())
            .collect();
        for id in ids {
            self.inner.stop(&id).await;
        }
    }

    pub fn snapshot(&self) -> PluginHostSnapshot {
        self.inner.snapshot()
    }

    pub fn get(&self, id: &str) -> Result<PluginInfo, PluginError> {
        self.inner.info(&parse(id)?)
    }

    /// Installs the package at `file` after `confirm` said yes to what it is.
    /// Anything but a yes changes nothing.
    pub async fn install(&self, file: &Path, confirm: Confirm) -> Result<PluginInfo, PluginError> {
        let inner = &self.inner;
        let mut registry = inner.registry.lock().await;
        if inner.hold.load(Ordering::Acquire) {
            return Err(PluginError::Failed("Sidebar recovery required".into()));
        }
        let host = inner.host();
        let (copy, sha256) = registry.take_copy(file)?;
        let staged = registry.stage(&copy, &sha256, host);
        let _ = std::fs::remove_file(&copy);
        let staged = staged?;
        let review = registry.review(&staged)?;
        let id = staged.manifest.id.clone();
        let question = InstallQuestion {
            terms: package_terms(&staged)?,
            id: id.to_string(),
            version: staged.manifest.version.to_string(),
            sha256,
            permissions: staged
                .manifest
                .permissions
                .iter()
                .map(|permission| permission.name().to_string())
                .collect(),
            added: review
                .added
                .iter()
                .map(|permission| permission.name().to_string())
                .collect(),
            replaces: match &review.kind {
                Kind::Update { from } => Some(from.clone()),
                Kind::First | Kind::SameVersion => None,
            },
            not_the_approved_package: review.not_the_approved_package,
            discards_data_of: review.discards_data_of.clone(),
        };
        let previous = registry.record(&id)?;
        let asked_at = Instant::now();
        #[cfg(test)]
        let asked_at = asked_at - self.install_question_age;
        let asked = registry.ask(Action::Install, Origin::App, &id, QUESTION_LIMIT, asked_at)?;
        let consent = match asked {
            Asked::Question(asked) => {
                let deadline = asked.deadline;
                let closing = inner.shutdown.notified();
                drop(registry);
                let confirmed = tokio::select! {
                    _=closing=>None,
                    _=tokio::time::sleep_until(deadline.into())=>None,
                    answer=confirm(question), if !inner.closing.load(Ordering::Acquire)=>Some(answer),
                    _=std::future::ready(()), if inner.closing.load(Ordering::Acquire)=>None,
                };
                registry = inner.registry.lock().await;
                let now = Instant::now();
                let answer = registry.answer(asked, confirmed == Some(true), now);
                if inner.closing.load(Ordering::Acquire) {
                    return Err(PluginError::Cancelled);
                }
                if confirmed.is_none() || now >= deadline {
                    return Err(PluginError::Refused("confirmation_timeout".into()));
                }
                if confirmed == Some(false) {
                    return Err(PluginError::Cancelled);
                }
                if registry.record(&id)? != previous || answer.is_err() {
                    return Err(PluginError::Refused("review_stale".into()));
                }
                answer?
            }
            Asked::Consent(_) => {
                return Err(PluginError::Failed(
                    "An install was about to go ahead unasked".into(),
                ))
            }
        };

        // The package that takes the data over is the one being installed.
        let folder = staged
            .folder()
            .ok_or_else(|| PluginError::Failed("The staged package is gone".into()))?
            .to_path_buf();
        super::package::verify_installed(&folder, &staged.digests.sums)
            .map_err(|_| PluginError::Refused("review_stale".into()))?;
        let bytes = if decoration::contributes(&staged.manifest) {
            approved_manifest(&folder, &staged.digests.sums).map_err(PluginError::Failed)?
        } else {
            std::fs::read(folder.join(MANIFEST))
                .map_err(|error| PluginError::Failed(format!("{MANIFEST}: {error}")))?
        };
        let manifest = Manifest::read(&bytes, None, host)
            .map_err(|error| PluginError::Failed(error.to_string()))?;
        if manifest != staged.manifest {
            return Err(PluginError::Refused(
                "The manifest changed after review.".into(),
            ));
        }
        let node = (inner.config.node)();
        let step = inner.config.step;
        let runtime = tokio::runtime::Handle::current();
        let migrate = |copy: &Path, from: u32, to: u32| -> Result<(), String> {
            // The registry does its file work on this thread and waits here
            // for the backend, so the thread is handed to that wait.
            tokio::task::block_in_place(|| {
                runtime.block_on(async {
                    let mut authority = Authority::new(&manifest, &BTreeSet::new());
                    let launch = Launch {
                        backend: &manifest.backend,
                        package: &folder,
                        data: copy,
                        cache: None,
                        settings: None,
                        node: node.as_deref(),
                        api: launch_api(&manifest),
                        ready: READY,
                        step,
                    };
                    Running::migrate(&launch, &mut authority, from, to, MIGRATE_LIMIT)
                        .await
                        .map_err(|failure| describe(&failure))
                })
            })
        };

        // The data is copied, so the version that runs on it stops first.
        inner.stop(&id).await;
        let installed = registry.install(staged, consent, migrate);
        if let Err(error) = inner.load(&mut registry, &id) {
            drop(registry);
            inner.emit();
            return Err(error);
        }
        if let Some(plugin) = inner.plugins().get_mut(&id.to_string()) {
            plugin.backoff.reset();
        }
        let started = inner.start(&registry, &id).await;
        if let Err(RegistryError::MigrationFailed(reason)) = &installed {
            // The version that was there runs on. The list says why it is
            // still that one until the operator does the next thing.
            if let Some(plugin) = inner.plugins().get_mut(&id.to_string()) {
                plugin.status = PluginStatus::MigrationFailed;
                plugin.detail = Some(format!(
                    "The update could not take over the plugin's data, so it was not installed: {reason}"
                ));
            }
        }
        // Capture this commit before another registry operation can replace it.
        // A launch failure already lives on the installed plugin, alongside
        // its version and restart action. A failed migration is still an error.
        let info = inner.info(&id);
        drop(registry);
        inner.emit();
        installed?;
        let info = info?;
        if info.status != PluginStatus::Crashed {
            started?;
        }
        Ok(info)
    }

    // Recover before installing the process-wide feed and context callbacks.
    pub(crate) async fn prepare_store(
        root: &Path,
        pool: &sqlx::SqlitePool,
    ) -> Result<Vec<(String, String, String, String)>, String> {
        sidebar_chats::recover(pool, &Registry::new(root)).await?;
        sidebar_chats::restart(pool).await?;
        sidebar_chats::links(pool).await
    }

    pub(crate) fn attach_store(
        &self,
        pool: sqlx::SqlitePool,
        links: Vec<(String, String, String, String)>,
    ) -> Result<(), String> {
        self.inner.owned().restore_links(links);
        self.inner
            .pool
            .set(pool)
            .map_err(|_| "Store already attached".into())
    }

    pub(crate) async fn sidebar_start(
        &self,
        request: sidebar_chats::Request,
        review: Option<&Value>,
    ) -> Result<Value, String> {
        use sidebar_chats::Request::*;
        let inner = &self.inner;
        let _registry = inner.registry.lock().await;
        let pool = inner.pool.get().ok_or("Sidebar unavailable")?;
        if inner.hold.load(Ordering::Acquire) {
            return Err("Sidebar recovery required".into());
        }
        match request {
            Begin {
                plugin_id,
                view_id,
                item_id,
            } => {
                let turn = inner.activation(&plugin_id)?;
                if !inner.plugins().get(&plugin_id).is_some_and(|p| {
                    p.sidebar_views()
                        .iter()
                        .any(|v| v["id"] == view_id && v["startChatCommand"].is_string())
                }) {
                    return Err("Unknown sidebar view".into());
                }
                let claim = inner.owned().claim(&plugin_id, &view_id, &item_id)?;
                if !inner
                    .visibility()
                    .visible(&format!("{plugin_id}/{view_id}"), &item_id)
                {
                    return Err("Sidebar item locked".into());
                }
                self.refresh_sidebar_links().await?;
                let mut approved = review.cloned();
                if let Some(answer) = approved.as_mut() {
                    let nonce = answer
                        .as_object_mut()
                        .and_then(|o| o.remove("nonce"))
                        .ok_or("review_stale")?;
                    inner.owned().check(
                        &plugin_id,
                        &view_id,
                        &item_id,
                        nonce.as_str().ok_or("review_stale")?,
                    )?;
                    inner.owned().remember(&plugin_id, &view_id, &item_id, "");
                }
                let mut result = sidebar_chats::begin(
                    pool,
                    &plugin_id,
                    &view_id,
                    &item_id,
                    &turn.to_string(),
                    claim,
                    approved.as_ref(),
                )
                .await?;
                if inner.activation(&plugin_id)? != turn {
                    return Err("Plugin activation ended".into());
                }
                if result["state"] == "review" || result["state"] == "replace" {
                    result["nonce"] = json!(uuid::Uuid::new_v4().to_string());
                }
                if let Some(token) = result["nonce"].as_str().or(result["ticket"].as_str()) {
                    inner
                        .owned()
                        .remember(&plugin_id, &view_id, &item_id, token);
                }
                Ok(result)
            }
            Created { ticket, session_id } => {
                let plugin: String =
                    sqlx::query_scalar("SELECT plugin FROM plugin_links WHERE ticket=?")
                        .bind(&ticket)
                        .fetch_one(pool)
                        .await
                        .map_err(|_| "Unknown ticket")?;
                let turn = inner.activation(&plugin)?;
                sidebar_chats::created(pool, &ticket, Some(&session_id), &turn.to_string()).await
            }
            Check { ticket } => {
                let (plugin, view, item, session, verified, activation):(String,String,String,String,bool,String) =
                    sqlx::query_as("SELECT plugin,view,item,session,verified,activation FROM plugin_links WHERE ticket=?
                        UNION ALL SELECT l.plugin,l.view,l.item,r.session,0,r.activation FROM plugin_switches r JOIN plugin_links l ON l.ticket=r.prior WHERE r.ticket=?")
                    .bind(&ticket).bind(&ticket).fetch_optional(pool).await.map_err(|e|e.to_string())?.ok_or("Invalid sidebar ticket")?;
                if inner.activation(&plugin)?.to_string() != activation
                    || !inner
                        .visibility()
                        .visible(&format!("{plugin}/{view}"), &item)
                {
                    return Err("review_stale".into());
                }
                Ok(if verified {
                    json!({"state":"bound","sessionId":session})
                } else {
                    json!({"state":"pending","sessionId":session,"ticket":ticket})
                })
            }
            Cancel { ticket } => sidebar_chats::created(pool, &ticket, None, "").await,
        }
    }

    async fn refresh_sidebar_links(&self) -> Result<(), String> {
        let inner = &self.inner;
        let pool = inner.pool.get().ok_or("Sidebar unavailable")?;
        let links = sidebar_chats::links(pool).await?;
        let changed = inner.owned().restore_links(links);
        if changed {
            inner.emit();
        }
        Ok(())
    }

    // Called under the registry lock, both after the enable dialog and just
    // before invoking a start command. Neither an old ticket nor a changed
    // provider selection can authorize a new grant.
    async fn pending_item(
        &self,
        plugin: &str,
        chat: &str,
        ticket: &str,
        activation: &str,
    ) -> Result<(String, String), String> {
        let inner = &self.inner;
        let pool = inner.pool.get().ok_or("Sidebar unavailable")?;
        let (view,item):(String,String)=sqlx::query_as("SELECT view,item FROM plugin_pending p JOIN plugin_eligible_chats s ON s.id=p.session AND s.selection=p.selection
            WHERE plugin=? AND ticket=? AND session=? AND activation=? AND expires>=unixepoch()")
            .bind(plugin).bind(ticket).bind(chat).bind(activation).fetch_optional(pool).await.map_err(|e|e.to_string())?.ok_or("Invalid sidebar ticket")?;
        if !inner
            .visibility()
            .visible(&format!("{plugin}/{view}"), &item)
        {
            return Err("Sidebar item locked".into());
        }
        inner.owned().claim(plugin, &view, &item)?;
        inner.owned().check(plugin, &view, &item, ticket)?;
        Ok((view, item))
    }

    pub(crate) async fn can_skip_chat_enable_confirmation(
        &self,
        plugin: &str,
        chat: &str,
        ticket: Option<&str>,
        activation: &str,
    ) -> bool {
        let inner = &self.inner;
        let _registry = inner.registry.lock().await;
        if inner.hold.load(Ordering::Acquire) {
            return false;
        }
        let Ok(turn) = inner.activation(plugin) else {
            return false;
        };
        if turn.to_string() != activation {
            return false;
        }
        let Some(pool) = inner.pool.get() else {
            return false;
        };
        let found = match ticket {
            None => sidebar_chats::verified_link(pool, plugin, chat)
                .await
                .ok()
                .flatten(),
            Some(ticket) => {
                sidebar_chats::pending_created_link(pool, plugin, ticket, chat, activation)
                    .await
                    .ok()
                    .flatten()
                    .filter(|(view, item)| {
                        inner.owned().claim(plugin, view, item).is_ok()
                            && inner.owned().check(plugin, view, item, ticket).is_ok()
                    })
            }
        };
        found.is_some_and(|(view, item)| {
            inner
                .visibility()
                .visible(&format!("{plugin}/{view}"), &item)
        })
    }

    pub(crate) async fn enable_pending(
        &self,
        plugin: &str,
        chat: &str,
        ticket: &str,
        activation: &str,
    ) -> Result<(), String> {
        let _registry = self.inner.registry.lock().await;
        self.pending_item(plugin, chat, ticket, activation).await?;
        self.change_chat_enabled(plugin, chat, true, activation)
            .await
            .map_err(|e| e.to_string())
    }

    pub(crate) async fn bind_item(
        &self,
        plugin: &str,
        action: &str,
        chat: &str,
        args: Map<String, Value>,
        ticket: &str,
    ) -> Result<Value, String> {
        let inner = &self.inner;
        let _registry = inner.registry.lock().await;
        let _switch = inner.switches.lock().await;
        let pool = inner.pool.get().ok_or("Sidebar unavailable")?;
        let turn = inner.activation(plugin)?;
        let (view, item) = self
            .pending_item(plugin, chat, ticket, &turn.to_string())
            .await?;
        if !inner.plugins().get(plugin).is_some_and(|p| {
            !p.sidebar_views().iter().any(|v| v["listCommand"] == action)
                && p.sidebar_views().iter().any(|v| {
                    v["id"] == view
                        && v["startChatCommand"] == action
                        && args.len() == 2
                        && args.get("bindChat") == Some(&Value::Bool(true))
                        && args
                            .get(v["itemArg"].as_str().unwrap_or("id"))
                            .and_then(Value::as_str)
                            == Some(&item)
                })
        }) {
            return Err("Invalid sidebar start".into());
        }
        let authority = inner
            .authority(&parse(plugin).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        let grant = authority.lock().await.grant(chat).ok_or("Chat disabled")?;
        let result = self
            .invoke_with(plugin, action, chat, None, Some(args), None, None)
            .await
            .map_err(|e| e.to_string())?;
        if result.get("ok") == Some(&Value::Bool(false)) || result == false {
            return Err("Binding refused".into());
        }
        let mut tx = pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(|e| e.to_string())?;
        // A switch keeps the previous verified link intact through the RPC.
        // Move it only in the transaction that verifies the new one.
        if let Some((prior,selection,expires)) = sqlx::query_as::<_,(String,String,i64)>("SELECT prior,selection,expires FROM plugin_switches WHERE ticket=? AND activation=? AND session=?")
            .bind(ticket).bind(turn.to_string()).bind(chat).fetch_optional(&mut *tx).await.map_err(|e|e.to_string())? {
            sqlx::query("DELETE FROM plugin_switches WHERE ticket=?").bind(ticket).execute(&mut *tx).await.map_err(|e|e.to_string())?;
            sqlx::query("UPDATE plugin_links SET ticket=?,session=?,activation=?,selection=?,expires=?,verified=0,created_here=0,archived_by=NULL WHERE ticket=?")
                .bind(ticket).bind(chat).bind(turn.to_string()).bind(selection).bind(expires).bind(prior)
                .execute(&mut *tx).await.map_err(|e|e.to_string())?;
        }
        let changed=sqlx::query("UPDATE plugin_links SET verified=1 WHERE plugin=? AND ticket=? AND session=? AND activation=? AND expires>=unixepoch() AND verified=0 AND EXISTS(SELECT 1 FROM plugin_eligible_chats s WHERE s.id=plugin_links.session AND plugin_links.selection=s.selection)")
            .bind(plugin).bind(ticket).bind(chat).bind(turn.to_string()).execute(&mut *tx).await.map_err(|e|e.to_string())?;
        let held = authority.lock().await;
        if changed.rows_affected() != 1
            || held.grant(chat) != Some(grant)
            || inner.activation(plugin)? != turn
        {
            return Err("Binding expired".into());
        }
        tx.commit().await.map_err(|e| e.to_string())?;
        drop(held);
        self.refresh_sidebar_links().await?;
        Ok(result)
    }

    pub async fn restore_chat(&self, plugin: &str, chat: &str) -> Result<bool, String> {
        let inner = &self.inner;
        let _registry = inner.registry.lock().await;
        let snapshot = inner.snapshot();
        if snapshot.sidebar_links.iter().any(|(key, items)| {
            items
                .iter()
                .any(|(item, id)| id == chat && !inner.visibility().visible(key, item))
        }) {
            return Err("Sidebar item locked".into());
        }
        if !snapshot
            .sidebar_owned_chats
            .get(plugin)
            .is_some_and(|ids| ids.contains(chat))
        {
            return Err("This chat does not belong to the active sidebar".into());
        }
        let pool = inner.pool.get().ok_or("Sidebar unavailable")?;
        sidebar_chats::restore(pool, plugin, chat).await
    }

    pub(crate) async fn change_visibility(
        &self,
        plugin: &str,
        view: &str,
        change: Change,
    ) -> Result<(), String> {
        let inner = &self.inner;
        let registry = inner.registry.lock().await;
        if !inner.plugins().get(plugin).is_some_and(|p| {
            p.status == PluginStatus::Enabled && p.sidebar_views().iter().any(|v| v["id"] == view)
        }) {
            return Err("This sidebar view is unavailable".into());
        }
        let key = format!("{plugin}/{view}");
        // Keep snapshots responsive while the worker verifies the PIN.
        let mut next = inner.visibility().clone();
        let (saved, result) = tokio::task::spawn_blocking(move || {
            let result = next.change(key, change);
            (next, result)
        })
        .await
        .map_err(|e| e.to_string())?;
        *inner.visibility() = saved;
        result?;
        inner.owned().invalidate(plugin);
        drop(registry);
        inner.emit();
        Ok(())
    }

    /// Switches the plugin on or off as a whole.
    pub async fn set_enabled(&self, id: &str, enabled: bool) -> Result<PluginInfo, PluginError> {
        let id = parse(id)?;
        let inner = &self.inner;
        let mut registry = inner.registry.lock().await;
        let action = if enabled {
            Action::Enable
        } else {
            Action::Disable
        };
        let consent = inner.consent(&mut registry, action, &id)?;
        inner.stop(&id).await;
        let changed = inner.transition(&mut registry, &id, action, consent).await;
        let done = inner.reload(&mut registry, &id).await;
        drop(registry);
        inner.emit();
        changed?;
        done?;
        inner.info(&id)
    }

    /// Goes back to the version the last upgrade replaced, on its own data.
    pub async fn rollback(&self, id: &str) -> Result<PluginInfo, PluginError> {
        let id = parse(id)?;
        let inner = &self.inner;
        let mut registry = inner.registry.lock().await;
        let consent = inner.consent(&mut registry, Action::Rollback, &id)?;
        inner.stop(&id).await;
        let changed = registry.rollback(&id, consent);
        let done = inner.reload(&mut registry, &id).await;
        drop(registry);
        inner.emit();
        changed.map_err(|error| inner.named(&id, error))?;
        done?;
        inner.info(&id)
    }

    /// Removes the plugin's program and every approval. Its data stays.
    pub async fn uninstall(&self, id: &str) -> Result<(), PluginError> {
        let id = parse(id)?;
        let inner = &self.inner;
        let mut registry = inner.registry.lock().await;
        let consent = inner.consent(&mut registry, Action::Uninstall, &id)?;
        inner.stop(&id).await;
        if let Err(error) = inner
            .transition(&mut registry, &id, Action::Uninstall, consent)
            .await
        {
            let result = inner.reload(&mut registry, &id).await;
            inner.emit();
            result?;
            return Err(error);
        }
        inner.owned().forget(&id.to_string());
        let removed = inner.plugins().remove(&id.to_string());
        if let Some(authority) = removed.and_then(|plugin| plugin.authority) {
            authority.lock().await.forget_chats();
        }
        inner.feed.forget(&id.to_string());
        inner.context.forget(&id.to_string());
        // What the plugin can make again goes with its program.
        let cache = inner.cache(&id);
        let cleared = match std::fs::remove_dir_all(&cache) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                Err(PluginError::Failed(format!("{}: {error}", cache.display())))
            }
            _ => Ok(()),
        };
        drop(registry);
        inner.emit();
        cleared
    }

    /// Stops the backend and starts it again, as the operator asks after a
    /// crash. The crash count starts anew.
    pub async fn restart(&self, id: &str) -> Result<PluginInfo, PluginError> {
        let id = parse(id)?;
        let inner = &self.inner;
        let mut registry = inner.registry.lock().await;
        if !inner
            .failures
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .contains(&id.to_string())
        {
            inner.info(&id)?;
        }
        inner.stop(&id).await;
        let done = inner.reload(&mut registry, &id).await;
        drop(registry);
        inner.emit();
        done?;
        inner.info(&id)
    }

    /// Switches the plugin on or off for one chat, and tells its backend
    /// through the plugin's own switch: `command.invoke` with `on`.
    #[cfg(test)]
    pub async fn set_chat_enabled(
        &self,
        id: &str,
        chat: &str,
        enabled: bool,
    ) -> Result<(), PluginError> {
        let activation = self.get(id)?.activation_id;
        self.change_chat_enabled(id, chat, enabled, &activation)
            .await
    }

    pub(crate) async fn change_chat_enabled(
        &self,
        id: &str,
        chat: &str,
        enabled: bool,
        activation: &str,
    ) -> Result<(), PluginError> {
        let id = parse(id)?;
        let inner = &self.inner;
        let key = id.to_string();
        let authority = inner.authority(&id)?;
        let _switch = inner.switches.lock().await;
        let (toggle, running, was_on, turn) = {
            let plugins = inner.plugins();
            let plugin = plugins
                .get(&key)
                .ok_or_else(|| PluginError::NotInstalled(key.clone()))?;
            (
                plugin.toggle(),
                plugin.backend.is_some(),
                plugin.chats.contains(chat),
                plugin.turn,
            )
        };
        let current = |plugin: &Plugin| {
            plugin.turn == turn
                && plugin
                    .authority
                    .as_ref()
                    .is_some_and(|a| Arc::ptr_eq(a, &authority))
        };
        let stale = || PluginError::Refused("Plugin activation changed".into());
        if turn.to_string() != activation {
            return Err(stale());
        }
        // A backend that does not run is told when it starts.
        let toggle = toggle.filter(|_| running);
        if enabled {
            inner
                .chats
                .eligible(chat)
                .await
                .map_err(|no| PluginError::Refused(no.reason()))?;
            let grant = {
                let mut held = authority.lock().await;
                let plugins = inner.plugins();
                let plugin = plugins
                    .get(&key)
                    .ok_or_else(|| PluginError::NotInstalled(key.clone()))?;
                if !current(plugin) {
                    return Err(stale());
                }
                held.enable_chat(chat);
                if inner.is_stopped(chat) {
                    held.operator_stopped(chat);
                } else {
                    held.operator_resumed(chat);
                }
                held.grant(chat)
            };
            let told = match &toggle {
                Some(toggle) => {
                    inner
                        .invoke(&id, turn, TOGGLE, toggle, chat, switched(true))
                        .await
                }
                None => Ok(Value::Null),
            };
            if let Err(error) = told {
                // The backend did not take the chat, so it is not left on.
                if !was_on {
                    inner.revoke(&id, &authority, chat, turn, grant).await;
                }
                inner.emit();
                return Err(error);
            }
            let mut held = authority.lock().await;
            let mut plugins = inner.plugins();
            let plugin = plugins
                .get_mut(&key)
                .filter(|p| current(p))
                .ok_or_else(stale)?;
            if held.grant(chat) != grant {
                return Err(stale());
            }
            if inner.is_stopped(chat) {
                held.operator_stopped(chat);
            } else {
                held.operator_resumed(chat);
            }
            plugin.chats.insert(chat.to_string());
        } else {
            let grant = authority.lock().await.grant(chat);
            if was_on {
                // The chat is still on while its feed ends and the backend
                // hears of the switch: after that the backend gets nothing
                // that names the chat but `chat.revoked`.
                {
                    let plugins = inner.plugins();
                    if !plugins.get(&key).is_some_and(current) {
                        return Err(stale());
                    }
                    inner.feed.end(&key, chat);
                    inner.context.release(&key, chat);
                }
                if let Some(toggle) = &toggle {
                    let told = inner
                        .invoke(&id, turn, TOGGLE, toggle, chat, switched(false))
                        .await;
                    if let Err(error) = told {
                        log::warn!(
                            "[plugin-host] {id} did not take its switch-off for a chat: {error}"
                        );
                    }
                }
            }
            inner.revoke(&id, &authority, chat, turn, grant).await;
        }
        if !inner.plugins().get(&key).is_some_and(current) {
            return Err(stale());
        }
        inner.emit();
        Ok(())
    }

    /// Runs what the plugin added under the id `action`, in the chat the
    /// operator used it in: a message action, the plugin's switch or one of
    /// its commands.
    #[cfg(test)]
    pub async fn invoke_action(
        &self,
        id: &str,
        action: &str,
        chat: &str,
        message: Option<&str>,
    ) -> Result<(), PluginError> {
        self.invoke_with(id, action, chat, message, None, None, None)
            .await
            .map(|_| ())
    }

    /// Runs a plugin's message action, toolbar switch, or command with optional
    /// `args` and returns the backend's answer.
    ///
    /// A message action names its message. The click is the consent: the
    /// action runs on that message also in a chat the plugin is not on for,
    /// and one that declares `readsMessage` may read it once, for a short
    /// time ([`Authority::start_use`]). An action with an `activeLabel` both
    /// starts and stops. A start (`on`, or nothing said) gets a number from
    /// the host. A stop names the number its button was drawn with: it ends
    /// that run or nothing, and answers `null` when that run is over.
    #[allow(clippy::too_many_arguments)]
    pub async fn invoke_with(
        &self,
        id: &str,
        action: &str,
        chat: &str,
        message: Option<&str>,
        args: Option<Map<String, Value>>,
        on: Option<bool>,
        generation: Option<u64>,
    ) -> Result<Value, PluginError> {
        let refuse = |reason: &str| Err(PluginError::Refused(reason.to_string()));
        let id = parse(id)?;
        let key = id.to_string();
        let inner = &self.inner;
        let (turn, invoked) = {
            let plugins = inner.plugins();
            let plugin = plugins
                .get(&key)
                .ok_or_else(|| PluginError::NotInstalled(key.clone()))?;
            let action = plugin.invoked(action).ok_or_else(|| {
                PluginError::Refused(format!("{id} has no action {action:?} here"))
            })?;
            (plugin.turn, action)
        };
        let target = match message {
            _ if invoked.kind != MESSAGE_ACTION => None,
            Some(message) if (1..=MAX_MESSAGE_ID_CHARS).contains(&message.chars().count()) => {
                Some(ActionOn {
                    chat: chat.to_string(),
                    message: message.to_string(),
                    action: action.to_string(),
                })
            }
            _ => return refuse("A message action names the message it is used on"),
        };
        if !chat.is_empty() {
            inner.usable(&id, chat, turn).await?;
        } else if invoked.kind != COMMAND {
            return Err(not_allowed(Refusal::ChatNotEnabled));
        }
        let mut params = Map::new();
        {
            let plugins = inner.plugins();
            let plugin = plugins
                .get(&key)
                .ok_or_else(|| PluginError::NotInstalled(key.clone()))?;
            let on_here = plugin.chats.contains(chat);
            let mut needs_chat = invoked.requires_chat_on;
            if invoked.kind == COMMAND {
                plugin
                    .check_args(action, args.as_ref())
                    .map_err(PluginError::Refused)?;
                needs_chat = plugin.needs_chat(action, args.as_ref());
            }
            if needs_chat && !on_here {
                return Err(not_allowed(Refusal::ChatNotEnabled));
            }
            if invoked.kind == TOGGLE {
                // The switch is told where it stands.
                params.insert("on".into(), on_here.into());
            }
        }
        let stop = on == Some(false);
        if !invoked.stateful && (on.is_some() || generation.is_some()) {
            return refuse("This action does not start and stop");
        }
        if invoked.stateful && stop != generation.is_some() {
            return refuse("A stop names the run it ends, and a start names none");
        }
        if let Some(args) = args {
            params.insert("args".into(), Value::Object(args));
        }
        let Some(target) = target else {
            let mut result = inner
                .invoke(&id, turn, invoked.kind, action, chat, params)
                .await?;
            if invoked.kind == COMMAND
                && inner.pool.get().is_some()
                && inner
                    .plugins()
                    .get(&key)
                    .is_some_and(|p| p.sidebar_views().iter().any(|v| v["listCommand"] == action))
            {
                let _registry = inner.registry.lock().await;
                self.refresh_sidebar_links()
                    .await
                    .map_err(PluginError::Failed)?;
                inner
                    .record_sidebar(&key, turn, action, &mut result)
                    .map_err(PluginError::Failed)?;
            }
            return Ok(result);
        };

        let authority = inner.authority(&id)?;
        let (run, replaced) = {
            let mut held = authority.lock().await;
            if invoked.requires_chat_on && !held.chat_enabled(chat) {
                return Err(not_allowed(Refusal::ChatNotEnabled));
            }
            if let Some(shown) = generation {
                if !held.stop_use(&target, shown) {
                    // The run the button showed is over: there is nothing to
                    // stop, and what runs there now is not what was clicked.
                    return Ok(Value::Null);
                }
                (shown, false)
            } else {
                let run = held.start_use(target.clone(), invoked.stateful, invoked.reads_message);
                (run, inner.hide(&key, |shown| shown.is_on(&target)))
            }
        };
        if replaced {
            inner.emit();
        }
        params.insert("message".into(), target.message.clone().into());
        if invoked.stateful {
            params.insert("on".into(), (!stop).into());
            params.insert("generation".into(), run.into());
        }
        let answered = inner
            .invoke(&id, turn, MESSAGE_ACTION, action, chat, params)
            .await;
        // A start that was refused does not run, and an accepted stop ended
        // the run, whether or not the plugin says so as well.
        let ended = answered.is_ok() == stop;
        let hidden = {
            let held = authority.lock().await;
            held.settle(&target, run, ended);
            ended && inner.hide(&key, |shown| shown.generation == run)
        };
        if hidden {
            inner.emit();
        }
        answered
    }

    /// Stores one setting the operator chose and tells the backend. A plugin
    /// that can check a setting is asked first: without its yes nothing is
    /// stored.
    pub async fn set_setting(
        &self,
        id: &str,
        key: &str,
        value: Value,
    ) -> Result<PluginInfo, PluginError> {
        let id = parse(id)?;
        let deadline = tokio::time::Instant::now() + CHECK_LIMIT;
        // The plugin may be another one, or run again, once the registry is
        // free: then it is looked at anew, once.
        for _ in 0..2 {
            if let Some(info) = self.try_setting(&id, key, &value, deadline).await? {
                return Ok(info);
            }
        }
        Err(PluginError::Refused(ANOTHER_CHANGE.into()))
    }

    /// [`PluginManager::set_setting`] once. `None` when what was true of the
    /// plugin before the registry was free no longer is, and nothing was
    /// stored.
    async fn try_setting(
        &self,
        id: &PluginId,
        key: &str,
        value: &Value,
        deadline: tokio::time::Instant,
    ) -> Result<Option<PluginInfo>, PluginError> {
        let inner = &self.inner;
        let leave = inner.leave(id, key, value)?;
        // The registry stays free while the plugin thinks: one that hangs can
        // be switched off at once.
        if let Leave::Yes(checked) = &leave {
            let mut params = Map::new();
            params.insert("key".into(), key.into());
            params.insert("value".into(), value.clone());
            let answer = ask(&checked.orders, "settings.check", params, deadline)
                .await
                .map_err(no_leave)?;
            if checked.decoration && !answer.as_object().is_some_and(Map::is_empty) {
                return Err(PluginError::Refused(
                    "Invalid settings check response.".into(),
                ));
            }
        }
        let registry = match &leave {
            Leave::NotNeeded => inner.registry.lock().await,
            // Do not keep an old approval past its deadline.
            Leave::Default | Leave::Yes(_) => {
                tokio::time::timeout_at(deadline, inner.registry.lock())
                    .await
                    .map_err(|_| PluginError::Refused(ANOTHER_CHANGE.into()))?
            }
        };
        match &leave {
            Leave::Yes(_) => {}
            Leave::NotNeeded | Leave::Default => {
                let now = inner.leave(id, key, value)?;
                if std::mem::discriminant(&now) != std::mem::discriminant(&leave) {
                    return Ok(None);
                }
            }
        }
        let (record, settings, controls) = {
            let plugins = inner.plugins();
            let plugin = plugins
                .get(&id.to_string())
                .ok_or_else(|| PluginError::NotInstalled(id.to_string()))?;
            if let Leave::Yes(checked) = &leave {
                // A start, a stop and another setting need the registry, so
                // none of them fits between here and the write.
                if !plugin.still_serves(checked) {
                    return Err(PluginError::Refused(STOPPED.into()));
                }
                if plugin.settings != checked.settings {
                    return Err(PluginError::Refused(ANOTHER_SETTING.into()));
                }
            }
            let mut merged = plugin.settings.clone();
            merged.insert(key.to_string(), value.clone());
            let controls = plugin
                .manifest
                .as_deref()
                .filter(|m| decoration::contributes(m))
                .map(|m| decoration::effective(m, &merged).map(|(_, c)| c))
                .transpose()
                .map_err(PluginError::Refused)?;
            (plugin.record.clone(), merged, controls)
        };
        let data = registry
            .current_data(id, &record)
            .ok_or_else(|| PluginError::Failed(format!("{id} has no data folder")))?;
        write_settings(&data, &settings).map_err(PluginError::Failed)?;
        {
            let mut plugins = inner.plugins();
            let plugin = plugins
                .get_mut(&id.to_string())
                .ok_or_else(|| PluginError::NotInstalled(id.to_string()))?;
            plugin.settings = settings;
            if let Some(backend) = &plugin.backend {
                let mut params = Map::new();
                params.insert("key".into(), key.into());
                params.insert("value".into(), value.clone());
                let _ = backend.orders.send(Order::Notify {
                    method: "settings.changed",
                    params,
                });
            }
            if let (Some(session), Some(controls)) = (&mut plugin.decoration, controls) {
                session.settings_changed(controls);
                inner.publish_decorations(plugins, true);
            }
        }
        drop(registry);
        inner.emit();
        inner.info(id).map(Some)
    }
}

impl Inner {
    fn owned(&self) -> MutexGuard<'_, SidebarChats> {
        self.owned.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn visibility(&self) -> MutexGuard<'_, SidebarVisibility> {
        self.visibility
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    async fn transition(
        &self,
        registry: &mut Registry,
        id: &PluginId,
        action: Action,
        consent: registry::Consent,
    ) -> Result<(), PluginError> {
        let key = id.to_string();
        if let Some(pool) = self.pool.get() {
            let old = registry
                .record(id)?
                .ok_or_else(|| PluginError::NotInstalled(key.clone()))?;
            let op = match action {
                Action::Enable => "enable",
                Action::Disable => "disable",
                _ => "uninstall",
            };
            sidebar_chats::transition(pool, &key, op, &old.generation, &consent.generation)
                .await
                .map_err(PluginError::Failed)?;
        }
        let result = match action {
            Action::Enable => registry.enable(id, consent),
            Action::Disable => registry.disable(id, consent),
            _ => registry.uninstall(id, consent),
        };
        if let Some(pool) = self.pool.get() {
            if let Err(error) = sidebar_chats::recover(pool, registry).await {
                self.hold.store(true, Ordering::Release);
                return Err(PluginError::Failed(error));
            }
        }
        result.map_err(|e| self.named(id, e))?;
        if action != Action::Enable {
            self.visibility().lock_plugin(&key);
        }
        Ok(())
    }

    fn activation(&self, key: &str) -> Result<u64, String> {
        self.plugins()
            .get(key)
            .filter(|p| {
                p.backend
                    .as_ref()
                    .is_some_and(|b| b.alive.load(Ordering::Acquire))
            })
            .map(|p| p.turn)
            .ok_or("Plugin activation ended".into())
    }

    fn record_sidebar(
        &self,
        key: &str,
        turn: u64,
        action: &str,
        result: &mut Value,
    ) -> Result<(), String> {
        let plugins = self.plugins();
        let plugin = plugins
            .get(key)
            .filter(|p| {
                p.turn == turn
                    && p.backend
                        .as_ref()
                        .is_some_and(|b| b.alive.load(Ordering::Acquire))
            })
            .ok_or("Plugin activation ended")?;
        for view in plugin
            .sidebar_views()
            .iter()
            .filter(|v| v["listCommand"] == action)
        {
            let Some(view_id) = view["id"].as_str() else {
                return Err("Invalid sidebar view".into());
            };
            self.owned().list(key, view_id, result)?;
        }
        Ok(())
    }

    fn plugins(&self) -> MutexGuard<'_, BTreeMap<String, Plugin>> {
        // Every statement that holds the lock leaves the map whole.
        self.plugins.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn host(&self) -> Host<'_> {
        Host {
            app: &self.config.app,
            api: &API,
            contributions: &CONTRIBUTIONS,
        }
    }

    fn cache(&self, id: &PluginId) -> PathBuf {
        self.config
            .root
            .join("cache")
            .join("plugins")
            .join(id.to_string())
    }

    fn emit(&self) {
        (self.changed)(self.snapshot());
    }

    fn snapshot(&self) -> PluginHostSnapshot {
        let plugins = self.plugins();
        let mut snapshot = PluginHostSnapshot {
            snapshot_revision: unique().to_string(),
            registry_errors: self
                .failures
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .iter()
                .map(|id| json!({"pluginId":id,"code":"registry_unavailable","retryable":true}))
                .collect(),
            context_by_chat: self.context.summary(),
            history_authorities: self.context.authorities(),
            sidebar_visibility: self.visibility().snapshot(),
            ..Default::default()
        };
        for (id, plugin) in plugins.iter() {
            let info = plugin.info();
            if info.status == PluginStatus::Enabled && !info.contributions.sidebar_views.is_empty()
            {
                let chats = self.owned().get(id);
                snapshot.sidebar_owned_chats.insert(id.clone(), chats);
                self.owned().publish(id, &mut snapshot.sidebar_links);
            }
            snapshot.plugins.push(info);
            for chat in &plugin.chats {
                snapshot
                    .chat_enabled
                    .entry(chat.clone())
                    .or_default()
                    .push(id.clone());
            }
            snapshot.status_pills.extend(plugin.pills.iter().cloned());
            snapshot
                .message_action_states
                .extend(plugin.action_states.iter().cloned());
        }
        snapshot
    }

    /// Carries out `context.bind`, `context.release` and `context.set` for
    /// `plugin` in `chat`, whose turns run on `account` now, when that is
    /// known. Binding answers that account, and a pack whether it is for a
    /// turn on it (`matchedCurrentAccount`): no block of it is withheld from
    /// that account, and the accounts the pack itself names
    /// (`allowedAccounts` next to `blocks`), when it names any, include it.
    /// A plugin can tell the operator at once that the accounts they allowed
    /// are not the chat's, also while it has no block to keep from anyone.
    fn keep_history(
        &self,
        method: &str,
        plugin: &str,
        chat: &str,
        params: &Map<String, Value>,
        account: Option<&TurnAccount>,
    ) -> Result<Value, Value> {
        let answer = match method {
            "context.bind" => {
                self.context.bind(plugin, chat).map_err(failed)?;
                self.context.select(chat, account.cloned(), false);
                let mut answer = json!({ "bound": true });
                if let Some(account) = account {
                    answer["provider"] = json!(account.provider);
                    answer["account"] = json!(account.account);
                }
                answer
            }
            "context.release" => {
                self.context.release(plugin, chat);
                json!({ "bound": false })
            }
            _ => {
                let held = self
                    .context
                    .set_params(plugin, chat, params)
                    .map_err(invalid)?;
                let mut answer = json!({ "stored": true, "blocks": held });
                if let Some(account) = account {
                    answer["matchedCurrentAccount"] = json!(self.context.whole_for(chat, account));
                    answer["currentProvider"] = json!(account.provider);
                    answer["currentAccount"] = json!(account.account);
                }
                self.context.select(chat, account.cloned(), false);
                answer
            }
        };
        self.emit();
        Ok(answer)
    }

    /// The operator stopped a turn in `chat` (`stopped`), or went on there
    /// with a turn of their own: every plugin that is on for the chat is held
    /// to it. The feed keeps which chats are stopped and tells of a change.
    /// A turn a plugin asked for (`chat.send`) is not the operator going on:
    /// the agent host marks it where it starts, and the feed tells nothing.
    /// Called from the agent host's taps, which do not wait.
    fn operator_turn(self: &Arc<Self>, chat: &str, stopped: bool) {
        self.context.invalidate(chat);
        self.emit();
        let authorities: Vec<Arc<Mutex<Authority>>> = self
            .plugins()
            .values()
            .filter(|plugin| plugin.chats.contains(chat))
            .filter_map(|plugin| plugin.authority.clone())
            .collect();
        let set = move |authority: &mut Authority, chat: &str| {
            if stopped {
                authority.operator_stopped(chat);
            } else {
                authority.operator_resumed(chat);
            }
        };
        for authority in authorities {
            if let Ok(mut held) = authority.try_lock() {
                set(&mut held, chat);
                continue;
            }
            // A call of the plugin is being decided this moment. This one
            // follows it, and `chat.send` asks `stopped` itself meanwhile.
            let (inner, chat) = (self.clone(), chat.to_string());
            let Ok(runtime) = tokio::runtime::Handle::try_current() else {
                log::error!("[plugin-host] a Stop could not be told to a plugin's rights");
                continue;
            };
            runtime.spawn(async move {
                let mut held = authority.lock().await;
                // What is true by now counts, not what was when this waited.
                let stopped = inner.is_stopped(&chat);
                if stopped {
                    held.operator_stopped(&chat);
                } else {
                    held.operator_resumed(&chat);
                }
            });
        }
    }

    fn is_stopped(&self, chat: &str) -> bool {
        self.feed.stopped(chat)
    }

    /// Carries out `chat.setDraft` and `chat.submitAsOperator` of `capture`
    /// in `chat`: the text goes to the message box only with the revision the
    /// plugin was last told.
    fn dictate(
        &self,
        method: &str,
        chat: &str,
        params: &Map<String, Value>,
    ) -> Result<Value, Value> {
        let capture = text_of(params, "capture", 64)?;
        let revision = match params.get("revision") {
            None | Some(Value::Null) => None,
            Some(Value::Number(revision)) if revision.is_u64() => revision.as_u64(),
            Some(_) => return Err(invalid("revision is the one the host answered, or null")),
        };
        let submit = method == "chat.submitAsOperator";
        let text = match params.get("text").and_then(Value::as_str) {
            // An empty draft clears what the capture wrote. Nothing empty is sent.
            Some(text)
                if text.chars().count() <= MAX_MESSAGE_CHARS
                    && !(submit && text.trim().is_empty()) =>
            {
                text
            }
            _ => {
                return Err(invalid(format!(
                    "text is a text of at most {MAX_MESSAGE_CHARS} characters"
                )))
            }
        };
        let revision = self
            .drafts
            .deliver(chat, capture, revision, |revision| {
                let (chat, capture, text) =
                    (chat.to_string(), capture.to_string(), text.to_string());
                self.chats.show(if submit {
                    Shown::Submit {
                        chat,
                        capture,
                        text,
                        revision,
                    }
                } else {
                    Shown::Draft {
                        chat,
                        capture,
                        text,
                        revision,
                    }
                })
            })
            .map_err(|refusal| refused(refusal.text()))?;
        Ok(json!({ "revision": revision }))
    }

    /// Carries out `notify.show` of `plugin`: one bounded line, and a title.
    fn notify(&self, plugin: &PluginId, params: &Map<String, Value>) -> Result<Value, Value> {
        let text = text_of(params, "text", MAX_NOTICE_TEXT_CHARS)?;
        let text = safe_line(text, MAX_NOTICE_TEXT_CHARS, false)
            .ok_or_else(|| invalid("text has nothing to read in it"))?;
        let title = match params.get("title") {
            None | Some(Value::Null) => None,
            Some(_) => safe_line(
                text_of(params, "title", MAX_NOTICE_TITLE_CHARS)?,
                MAX_NOTICE_TITLE_CHARS,
                false,
            ),
        };
        let tone = match params.get("tone").and_then(Value::as_str) {
            None if params.get("tone").is_none() => "neutral",
            Some("neutral") => "neutral",
            Some("error") => "error",
            _ => return Err(invalid("tone is neutral or error")),
        };
        let admitted = self
            .notices
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .entry(plugin.to_string())
            .or_default()
            .admit(Instant::now());
        if !admitted {
            return Err(refused((
                "rate_limited",
                "The plugin shows notices too fast: at most 5 in 10 seconds",
            )));
        }
        let name = self
            .plugins()
            .get(&plugin.to_string())
            .and_then(|known| known.manifest.as_ref()?.name.clone());
        self.chats
            .show(Shown::Notice {
                plugin: plugin.to_string(),
                name,
                title,
                text,
                tone,
                chat: params
                    .get("chat")
                    .and_then(Value::as_str)
                    .map(str::to_string),
            })
            .map_err(failed)?;
        Ok(json!({ "shown": true }))
    }

    /// Carries out `chat.send`: hands the app a turn of the plugin's own to
    /// start in `chat`. Not after the operator's Stop: a turn accepted here
    /// that the operator stops the chat before is refused where it starts.
    fn send_turn(
        &self,
        plugin: &str,
        chat: &str,
        params: &Map<String, Value>,
        permit: super::permissions::DispatchPermit,
        account: Option<&TurnAccount>,
    ) -> Result<oneshot::Receiver<Result<Value, Value>>, Value> {
        if self.is_stopped(chat) {
            return Err(refused(Refusal::Stopped.text()));
        }
        let text = text_of(params, "text", MAX_MESSAGE_CHARS)?;
        if text.trim().is_empty() {
            return Err(invalid("text has nothing to read in it"));
        }
        let flag = |name: &str| match params.get(name) {
            None => Ok(false),
            Some(Value::Bool(flag)) => Ok(*flag),
            Some(_) => Err(invalid(format!("{name} is true or false"))),
        };
        let guard = if let Some(raw) = params.get("guard") {
            let g: super::types::ChatSendGuard =
                serde_json::from_value(raw.clone()).map_err(|_| invalid("Invalid send guard"))?;
            if g.version != 1
                || [&g.revision, &g.account, &g.provider, &g.attempt_id]
                    .iter()
                    .any(|s| s.trim().is_empty())
            {
                return Err(invalid("Invalid send guard"));
            }
            Some(g)
        } else {
            None
        };
        let plugin_activity = guard
            .as_ref()
            .filter(|g| g.activity)
            .map(|_| plugin.to_owned());
        let sealed = flag("sealed")?;
        let ephemeral = flag("ephemeral")?;
        let call = permit.call;
        let deadline = permit.deadline;
        let (dispatch_id, answer) = self
            .context
            .reserve(plugin, chat, text, permit, guard, account)?;
        let turn = SentTurn {
            dispatch_id,
            plugin_activity,
            text: text.to_string(),
            sealed,
            ephemeral,
        };
        // The app marks the turn as a plugin's own. Where it starts, the
        // agent host asks once more whether the operator stopped the chat.
        if let Err(error) = self.chats.send(chat, turn) {
            self.context.cancel(call);
            return Err(failed(error));
        }
        let packs = self.context.clone();
        tokio::spawn(async move {
            tokio::time::sleep_until(deadline.into()).await;
            packs.cancel(call);
        });
        Ok(answer)
    }

    fn info(&self, id: &PluginId) -> Result<PluginInfo, PluginError> {
        self.plugins()
            .get(&id.to_string())
            .map(Plugin::info)
            .ok_or_else(|| PluginError::NotInstalled(id.to_string()))
    }

    fn authority(&self, id: &PluginId) -> Result<Arc<Mutex<Authority>>, PluginError> {
        let plugins = self.plugins();
        let plugin = plugins
            .get(&id.to_string())
            .ok_or_else(|| PluginError::NotInstalled(id.to_string()))?;
        plugin.authority.clone().ok_or_else(|| {
            PluginError::Refused(format!("{id} cannot run in this app: reinstall it"))
        })
    }

    /// What `value` needs before it may be stored as the setting `key`, as
    /// the plugin is now. One the setting does not take needs nothing more.
    fn leave(&self, id: &PluginId, key: &str, value: &Value) -> Result<Leave, PluginError> {
        let plugins = self.plugins();
        let plugin = plugins
            .get(&id.to_string())
            .ok_or_else(|| PluginError::NotInstalled(id.to_string()))?;
        let fields = plugin.fields();
        let field = fields
            .iter()
            .find(|field| field["key"] == key)
            .ok_or_else(|| PluginError::Refused(format!("{id} has no setting {key:?}")))?;
        if descriptors::is_command_backed(field) {
            return Err(PluginError::Refused(COMMAND_BACKED.into()));
        }
        check_setting(field, value).map_err(PluginError::Refused)?;
        let decoration = plugin
            .manifest
            .as_deref()
            .filter(|m| decoration::contributes(m));
        if let Some(manifest) = decoration {
            let mut proposed = plugin.settings.clone();
            proposed.insert(key.to_string(), value.clone());
            decoration::effective(manifest, &proposed).map_err(PluginError::Refused)?;
        }
        if !plugin.checks_settings() {
            return Ok(Leave::NotNeeded);
        }
        match &plugin.backend {
            Some(backend) => Ok(Leave::Yes(Checked {
                decoration: decoration.is_some(),
                turn: plugin.turn,
                backend_id: backend.id,
                orders: backend.orders.clone(),
                settings: plugin.settings.clone(),
            })),
            // The way out when a stored value keeps the plugin from starting.
            None if is_default(field, value) => Ok(Leave::Default),
            None => Err(PluginError::Refused(NOT_RUNNING.into())),
        }
    }

    fn named(&self, id: &PluginId, error: RegistryError) -> PluginError {
        match error {
            RegistryError::NotInstalled => PluginError::NotInstalled(id.to_string()),
            other => other.into(),
        }
    }

    /// The right to do `action` on the operator's own click in the app.
    fn consent(
        &self,
        registry: &mut Registry,
        action: Action,
        id: &PluginId,
    ) -> Result<registry::Consent, PluginError> {
        if self.hold.load(Ordering::Acquire) {
            return Err(PluginError::Failed("Sidebar recovery required".into()));
        }
        match registry.ask(action, Origin::App, id, QUESTION_LIMIT, Instant::now())? {
            Asked::Consent(consent) => Ok(consent),
            Asked::Question(_) => Err(PluginError::Failed(format!(
                "{action:?} asks the operator, and nothing here shows the question"
            ))),
        }
    }

    /// Reads the plugin's record and package anew and holds its state to
    /// them. A plugin without an installed version is no longer listed.
    fn load(&self, registry: &mut Registry, id: &PluginId) -> Result<(), PluginError> {
        let result = self.read_entry(registry, id);
        if result.is_err() {
            self.plugins().remove(&id.to_string());
            self.failures
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .insert(id.to_string());
        } else {
            self.failures
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .remove(&id.to_string());
        }
        result
    }

    fn read_entry(&self, registry: &mut Registry, id: &PluginId) -> Result<(), PluginError> {
        let key = id.to_string();
        let record = registry.record(id)?;
        let installed = record.as_ref().is_some_and(|r| r.active.is_some());
        if let Some(record) = record.filter(|_| !installed) {
            registry.cleanup(id, &record);
        }
        if !installed {
            self.plugins().remove(&key);
            return Ok(());
        }
        let record = registry.verify(id)?;
        let Some(active) = record.active.clone() else {
            return Err(PluginError::NotInstalled(key));
        };
        if !record
            .data
            .current
            .as_ref()
            .is_some_and(|g| g.version == active.version && g.schema == active.data_schema)
            || !registry
                .current_data(id, &record)
                .is_some_and(|path| path.is_dir())
        {
            return Err(PluginError::Failed(
                "Plugin program and data do not match".into(),
            ));
        }
        let mut status = if record.enabled {
            PluginStatus::Enabled
        } else {
            PluginStatus::Disabled
        };
        let mut detail = None;
        let mut manifest = None;
        if let Some(reason) = &record.tampered {
            status = PluginStatus::Tampered;
            detail = Some(reason.clone());
        } else {
            let version = registry::version(&active)?;
            let folder = registry.package_folder(id, &active);
            let read = if active
                .permissions
                .iter()
                .any(|name| name == super::types::Permission::DecorationRender.name())
            {
                approved_manifest(&folder, &active.sums)
            } else {
                let path = folder.join(MANIFEST);
                std::fs::read(&path).map_err(|error| format!("{}: {error}", path.display()))
            }
            .and_then(|bytes| {
                Manifest::read(&bytes, Some((id, &version)), self.host())
                    .map_err(|error| error.to_string())
            });
            match read {
                Ok(read) if read.data_schema != active.data_schema => {
                    return Err(PluginError::Failed(
                        "Plugin schema does not match its data".into(),
                    ))
                }
                Ok(read) => manifest = Some(Arc::new(read)),
                Err(reason) => {
                    status = PluginStatus::Incompatible;
                    detail = Some(reason);
                }
            }
        }
        let mut settings = Map::new();
        if let Some(data) = registry.current_data(id, &record) {
            match read_settings(&data, manifest.as_deref()) {
                Ok(read) => settings = read,
                Err(reason) => {
                    // Not started on settings nobody chose.
                    status = PluginStatus::Crashed;
                    detail = Some(reason);
                    manifest = None;
                }
            }
        }
        let mut plugins = self.plugins();
        let chats = plugins
            .get(&key)
            .map(|plugin| plugin.chats.clone())
            .unwrap_or_default();
        let authority = match &manifest {
            Some(manifest) => {
                let mut authority = Authority::new(manifest, &active.approved()?);
                for chat in &chats {
                    authority.enable_chat(chat);
                    if self.is_stopped(chat) {
                        authority.operator_stopped(chat);
                    }
                }
                Some(Arc::new(Mutex::new(authority)))
            }
            None => None,
        };
        plugins.insert(
            key,
            Plugin {
                decoration: None,
                id: id.clone(),
                record,
                manifest,
                status,
                detail,
                authority,
                backend: None,
                turn: unique(),
                backoff: Backoff::default(),
                settings,
                chats,
                pills: Vec::new(),
                action_states: Vec::new(),
                untold: Vec::new(),
            },
        );
        Ok(())
    }

    /// Loads the plugin anew and starts it when it is switched on.
    async fn reload(
        self: &Arc<Self>,
        registry: &mut Registry,
        id: &PluginId,
    ) -> Result<(), PluginError> {
        if self.hold.load(Ordering::Acquire) {
            return Err(PluginError::Failed("Sidebar recovery required".into()));
        }
        self.load(registry, id)?;
        self.start(registry, id).await
    }

    /// Starts the backend of a plugin that is switched on and can run. One
    /// that is running, switched off or unusable is left as it is.
    async fn start(
        self: &Arc<Self>,
        registry: &Registry,
        id: &PluginId,
    ) -> Result<(), PluginError> {
        let key = id.to_string();
        let (record, manifest, authority, settings) = {
            let plugins = self.plugins();
            let Some(plugin) = plugins.get(&key) else {
                return Ok(());
            };
            let (Some(manifest), Some(authority)) = (&plugin.manifest, &plugin.authority) else {
                return Ok(());
            };
            if plugin.backend.is_some() || !plugin.record.startable() {
                return Ok(());
            }
            (
                plugin.record.clone(),
                manifest.clone(),
                authority.clone(),
                plugin.settings_values(),
            )
        };
        if decoration::contributes(&manifest) {
            let grants = record
                .active
                .as_ref()
                .ok_or_else(|| PluginError::NotInstalled(key.clone()))?
                .approved()?;
            if !manifest.permissions.is_subset(&grants) {
                let reason = "The installed decoration permissions are not approved.";
                if let Some(plugin) = self.plugins().get_mut(&key) {
                    plugin.status = PluginStatus::Incompatible;
                    plugin.detail = Some(reason.into());
                }
                return Err(PluginError::Refused(reason.into()));
            }
        }
        let started = self
            .launch(registry, id, &record, &manifest, &authority, &settings)
            .await;
        let mut plugins = self.plugins();
        let Some(plugin) = plugins.get_mut(&key) else {
            return Ok(());
        };
        match started {
            Ok((running, epoch)) => {
                let (orders, inbox) = mpsc::unbounded_channel();
                let service: Arc<dyn Service> = Arc::new(Served {
                    inner: self.clone(),
                    plugin: id.clone(),
                    orders: orders.clone(),
                });
                let turn = unique();
                let alive = Arc::new(AtomicBool::new(true));
                let sign = alive.clone();
                let (inner, id) = (self.clone(), id.clone());
                let task = tokio::spawn(async move {
                    match running.serve(authority, inbox, service, sign).await {
                        Ended::Crashed(failure) => {
                            inner.crashed(id, turn, describe(&failure)).await;
                        }
                        Ended::Stopped(stopped) if !stopped.clean => log::warn!(
                            "[plugin-host] {id} did not leave when it was told to and was ended"
                        ),
                        Ended::Stopped(_) => {}
                    }
                });
                // The new process knows of no chat. Each one the plugin is
                // on for is switched on in it; nobody waits for its answer.
                if let Some(toggle) = plugin.toggle() {
                    for chat in &plugin.chats {
                        let (answer, _) = oneshot::channel();
                        let _ = orders.send(Order::Call {
                            method: "command.invoke",
                            params: invocation(TOGGLE, &toggle, chat, switched(true)),
                            limit: INVOKE_LIMIT,
                            deadline: None,
                            cancel_if_abandoned: false,
                            answer,
                        });
                    }
                }
                plugin.backend = Some(Backend {
                    id: unique(),
                    orders,
                    task,
                    alive,
                });
                plugin.turn = turn;
                plugin.status = PluginStatus::Enabled;
                plugin.detail = None;
                plugin.backoff.started(Instant::now());
                if decoration::contributes(&manifest) {
                    self.start_decoration(plugins, registry, &key, epoch)?;
                }
                Ok(())
            }
            Err(reason) => {
                plugin.status = PluginStatus::Crashed;
                plugin.detail = Some(reason.clone());
                Err(PluginError::Failed(reason))
            }
        }
    }

    async fn launch(
        &self,
        registry: &Registry,
        id: &PluginId,
        record: &Record,
        manifest: &Manifest,
        authority: &Mutex<Authority>,
        settings: &Map<String, Value>,
    ) -> Result<(Running, Weak<u64>), String> {
        let active = record
            .active
            .as_ref()
            .ok_or_else(|| format!("{id} is not installed"))?;
        let package = registry.package_folder(id, active);
        let data = registry
            .current_data(id, record)
            .ok_or_else(|| format!("{id} has no data folder"))?;
        let cache = self.cache(id);
        std::fs::create_dir_all(&cache).map_err(|error| format!("{}: {error}", cache.display()))?;
        let node = (self.config.node)();
        let launch = Launch {
            backend: &manifest.backend,
            package: &package,
            data: &data,
            cache: Some(&cache),
            settings: Some(settings),
            node: node.as_deref(),
            api: launch_api(manifest),
            ready: READY,
            step: self.config.step,
        };
        let mut authority = authority.lock().await;
        Running::start(&launch, &mut authority)
            .await
            .map(|running| (running, authority.epoch_witness()))
            .map_err(|failure| describe(&failure))
    }

    /// Stops the plugin's backend, if one runs, and waits until it is gone.
    /// The caller holds the registry.
    async fn stop(&self, id: &PluginId) {
        let key = id.to_string();
        let backend = {
            let _apply = self.apply.lock().unwrap_or_else(PoisonError::into_inner);
            let mut plugins = self.plugins();
            let Some(plugin) = plugins.get_mut(&key) else {
                return;
            };
            // Whatever task still serves or waits to restart it is told
            // that the plugin is no longer its own.
            self.context.forget(&key);
            self.feed.forget(&key);
            self.owned().reset(&key);
            plugin.turn = unique();
            plugin.clear_shown();
            let backend = plugin.backend.take();
            if plugin.decoration.is_some() {
                self.publish_decorations(plugins, false);
            }
            backend
        };
        let Some(backend) = backend else {
            return;
        };
        // A backend that crashed this moment has no loop left to take it.
        let _ = backend.orders.send(Order::Stop {
            grace: self.config.grace,
        });
        if let Err(error) = backend.task.await {
            log::error!("[plugin-host] the task that served {id} failed: {error}");
        }
    }

    /// The backend started as `turn` is gone, or did not start again. The
    /// crash is recorded and the plugin started again after its wait, unless
    /// something else took the plugin over meanwhile.
    fn crashed(self: Arc<Self>, id: PluginId, turn: u64, reason: String) -> Wait<()> {
        Box::pin(async move {
            let key = id.to_string();
            let wait = {
                let mut plugins = self.plugins();
                let Some(plugin) = plugins.get_mut(&key).filter(|plugin| plugin.turn == turn)
                else {
                    return;
                };
                plugin.backend = None;
                self.feed.forget(&key);
                self.context.forget(&key);
                plugin.clear_shown();
                plugin.status = PluginStatus::Crashed;
                let wait = plugin.backoff.crashed(Instant::now());
                plugin.detail = Some(match wait {
                    Some(_) => reason.clone(),
                    None => format!(
                        "{reason}. It crashed too often and stays stopped until it is restarted"
                    ),
                });
                wait
            };
            log::warn!("[plugin-host] {id} crashed: {reason}");
            self.emit();
            let Some(wait) = wait else {
                return;
            };
            tokio::time::sleep(wait).await;
            let mut registry = self.registry.lock().await;
            let approval = {
                let plugins = self.plugins();
                let Some(plugin) = plugins.get(&key).filter(|p| p.turn == turn) else {
                    return;
                };
                plugin.record.clone()
            };
            if !registry.verify(&id).is_ok_and(|record| record == approval) {
                if let Some(plugin) = self.plugins().get_mut(&key) {
                    plugin.status = PluginStatus::Tampered;
                    plugin.detail = Some(
                        "The plugin could not be verified after exit. Reinstall the plugin.".into(),
                    );
                    plugin.manifest = None;
                    plugin.authority = None;
                }
                drop(registry);
                self.emit();
                return;
            }
            let started = self.start(&registry, &id).await;
            drop(registry);
            match started {
                Ok(()) => self.emit(),
                // A start that fails counts as the next crash.
                Err(error) => self.clone().crashed(id, turn, error.to_string()).await,
            }
        })
    }

    /// Asks whether plugins may be used in `chat` at this moment. A chat that
    /// is not one for plugins, or no longer, takes with it every right this
    /// plugin had there. A store that cannot tell takes none.
    async fn usable(&self, id: &PluginId, chat: &str, turn: u64) -> Result<(), PluginError> {
        let original = self.authority(id)?;
        let grant = original.lock().await.grant(chat);
        let Err(no) = self.chats.eligible(chat).await else {
            return Ok(());
        };
        if matches!(no, Ineligible::Chat(_)) {
            self.revoke(id, &original, chat, turn, grant).await;
            self.emit();
        }
        Err(PluginError::Refused(no.reason()))
    }

    /// Switches the plugin off for `chat` and tells its backend so.
    async fn revoke(
        &self,
        id: &PluginId,
        authority: &Mutex<Authority>,
        chat: &str,
        turn: u64,
        grant: Option<u64>,
    ) {
        let key = id.to_string();
        let mut held = authority.lock().await;
        let mut plugins = self.plugins();
        if held.grant(chat) != grant
            || !plugins
                .get(&key)
                .filter(|p| p.turn == turn)
                .and_then(|p| p.authority.as_deref())
                .is_some_and(|a| std::ptr::eq(a, authority))
        {
            return;
        }
        held.disable_chat(chat);
        self.feed.unsubscribe(&key, chat);
        self.context.release(&key, chat);
        let Some(plugin) = plugins.get_mut(&key) else {
            return;
        };
        plugin.chats.remove(chat);
        plugin.pills.retain(|pill| pill.session_id != chat);
        for shown in [&mut plugin.action_states, &mut plugin.untold] {
            shown.retain(|shown| shown.session_id != chat);
        }
        if let Some(backend) = &plugin.backend {
            let mut params = Map::new();
            params.insert("chat".into(), chat.into());
            // A backend that is gone needs no word about it.
            let _ = backend.orders.send(Order::Notify {
                method: "chat.revoked",
                params,
            });
        }
    }

    /// Calls `command.invoke` for `command` in `chat`, with whatever else
    /// `members` names, and waits for the answer.
    async fn invoke(
        &self,
        id: &PluginId,
        turn: u64,
        kind: &str,
        command: &str,
        chat: &str,
        members: Map<String, Value>,
    ) -> Result<Value, PluginError> {
        let orders = self
            .plugins()
            .get(&id.to_string())
            .filter(|p| p.turn == turn)
            .and_then(|plugin| plugin.backend.as_ref())
            .filter(|b| b.alive.load(Ordering::Acquire))
            .map(|backend| backend.orders.clone())
            .ok_or_else(|| PluginError::Refused(format!("{id} is not running")))?;
        let (answer, answered) = oneshot::channel();
        let gone = || PluginError::Failed(describe(&Failure::Exited));
        orders
            .send(Order::Call {
                method: "command.invoke",
                params: invocation(kind, command, chat, members),
                limit: INVOKE_LIMIT,
                deadline: None,
                cancel_if_abandoned: false,
                answer,
            })
            .map_err(|_| gone())?;
        match answered.await {
            Ok(Ok(result)) => Ok(result),
            Ok(Err(Failure::Refused(refusal))) => {
                Err(PluginError::Refused(refusal.text().1.to_string()))
            }
            // The plugin's own refusal, which the operator reads in place.
            Ok(Err(Failure::Plugin(_, Some(said)))) => Err(PluginError::Refused(said)),
            Ok(Err(failure)) => Err(PluginError::Failed(describe(&failure))),
            Err(_) => Err(gone()),
        }
    }

    /// Takes the runs `which` names off the screen. Whether there was one.
    fn hide(&self, plugin: &str, which: impl Fn(&PluginActiveMessageAction) -> bool) -> bool {
        let mut plugins = self.plugins();
        let Some(state) = plugins.get_mut(plugin) else {
            return false;
        };
        let before = state.action_states.len();
        state.action_states.retain(|shown| !which(shown));
        state.action_states.len() != before
    }

    /// Carries out `ui.setState`: the state of a message action that starts
    /// and stops, or a status pill.
    fn set_state(
        &self,
        plugin: &PluginId,
        authority: &Authority,
        params: &Map<String, Value>,
    ) -> Result<Value, Value> {
        let named = params.get("contribution").and_then(Value::as_str);
        let invoked = named.and_then(|id| self.plugins().get(&plugin.to_string())?.invoked(id));
        if invoked.is_some_and(|invoked| invoked.stateful) {
            self.set_action(plugin, authority, params)
        } else {
            self.set_pill(plugin, params)
        }
    }

    /// Takes what `plugin` says about one run of a message action: that it
    /// runs, that it ended, or that it failed. A run it starts itself, in a
    /// chat it is on for, names no number and is answered the host's.
    fn set_action(
        &self,
        plugin: &PluginId,
        authority: &Authority,
        params: &Map<String, Value>,
    ) -> Result<Value, Value> {
        let on = ActionOn {
            chat: text_of(params, "chat", MAX_MESSAGE_ID_CHARS)?.to_string(),
            message: text_of(params, "message", MAX_MESSAGE_ID_CHARS)?.to_string(),
            action: text_of(params, "contribution", MAX_MESSAGE_ID_CHARS)?.to_string(),
        };
        let Some(active) = params.get("active").and_then(Value::as_bool) else {
            return Err(invalid("active is true or false"));
        };
        let generation = match params.get("generation") {
            None if active => None,
            Some(number) if number.is_u64() => number.as_u64(),
            _ => return Err(invalid("generation is the one the host gave the run")),
        };
        let error = match (params.get("text"), params.get("tone")) {
            (None, None) => None,
            (Some(Value::String(text)), Some(tone)) if !active && *tone == "error" => Some(
                safe_line(text, MAX_PILL_TEXT_CHARS, true)
                    .ok_or_else(|| invalid("text has nothing to read in it"))?,
            ),
            _ => {
                return Err(invalid(
                    "text says why a run failed: with active false and the tone error",
                ))
            }
        };
        let changed = {
            let mut plugins = self.plugins();
            let Some(state) = plugins.get_mut(&plugin.to_string()) else {
                return Err(failed("The plugin is not installed"));
            };
            let kept = active || error.is_some();
            if kept && !state.has_room(&on) {
                return Err(failed(format!(
                    "The plugin shows {MAX_ACTION_STATES} runs already"
                )));
            }
            let run = |generation| PluginActiveMessageAction {
                plugin_id: plugin.to_string(),
                action_id: on.action.clone(),
                session_id: on.chat.clone(),
                message_id: on.message.clone(),
                generation,
                active,
                error: error.clone(),
            };
            let Some(generation) = generation else {
                let started = authority
                    .open_run(on.clone())
                    .map_err(|refusal| refused(refusal.text()))?;
                // Shown once the plugin knows the number: see `show_told`.
                state.untold.push(run(started));
                return Ok(json!({ "generation": started }));
            };
            authority
                .mark(&on, generation, active)
                .map_err(|refusal| refused(refusal.text()))?;
            if kept {
                state.show(run(generation))
            } else {
                let before = state.action_states.len();
                state.action_states.retain(|shown| !shown.is_on(&on));
                state.action_states.len() != before
            }
        };
        if changed {
            self.emit();
        }
        Ok(Value::Null)
    }

    /// Shows the runs `plugin` started itself now that it was told their
    /// numbers, when they still run. The first button that can stop such a
    /// run so names a number the plugin already knows.
    fn show_told(&self, plugin: &PluginId, authority: &Authority) {
        let shown = {
            let mut plugins = self.plugins();
            let Some(state) = plugins.get_mut(&plugin.to_string()) else {
                return;
            };
            let mut told = std::mem::take(&mut state.untold);
            told.retain(|run| authority.is_active(&run.on(), run.generation));
            told.into_iter()
                .fold(false, |changed, run| state.show(run) || changed)
        };
        if shown {
            self.emit();
        }
    }

    /// Shows or hides a status pill of `plugin`, as `ui.setState` asks.
    fn set_pill(&self, plugin: &PluginId, params: &Map<String, Value>) -> Result<Value, Value> {
        let key = plugin.to_string();
        let (Some(pill), Some(chat)) = (
            params.get("contribution").and_then(Value::as_str),
            params.get("chat").and_then(Value::as_str),
        ) else {
            return Err(invalid("ui.setState names a contribution and a chat"));
        };
        let visible = match params.get("visible") {
            None => true,
            Some(Value::Bool(visible)) => *visible,
            Some(_) => return Err(invalid("visible is true or false")),
        };
        let text = match params.get("text") {
            None | Some(Value::Null) => None,
            Some(Value::String(text)) if text.chars().count() <= MAX_PILL_TEXT_CHARS => {
                Some(text.clone())
            }
            Some(_) => return Err(invalid("text is a short string")),
        };
        let tone = match params.get("tone").and_then(Value::as_str) {
            None if params.get("tone").is_none() => None,
            Some(tone @ ("neutral" | "error")) => Some(tone.to_string()),
            _ => return Err(invalid("tone is neutral or error")),
        };
        {
            let mut plugins = self.plugins();
            let Some(state) = plugins.get_mut(&key) else {
                return Err(failed("The plugin is not installed"));
            };
            if !state.contributes(&[STATUS_PILL], pill) {
                return Err(invalid("The plugin has no such chat.status contribution"));
            }
            state
                .pills
                .retain(|shown| !(shown.pill_id == pill && shown.session_id == chat));
            if visible {
                state.pills.push(PluginActiveStatusPill {
                    plugin_id: key,
                    pill_id: pill.to_string(),
                    session_id: chat.to_string(),
                    text,
                    tone,
                });
            }
        }
        self.emit();
        Ok(Value::Null)
    }
}

/// Carries out what one backend calls.
struct Served {
    inner: Arc<Inner>,
    plugin: PluginId,
    /// The backend's own queue, which a subscription sends its events to.
    orders: mpsc::UnboundedSender<Order>,
}

impl Served {
    fn live(&self) -> Result<MutexGuard<'_, ()>, Value> {
        let apply = self
            .inner
            .apply
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if !self
            .inner
            .plugins()
            .get(&self.plugin.to_string())
            .and_then(|p| p.backend.as_ref())
            .is_some_and(|b| b.orders.same_channel(&self.orders) && b.alive.load(Ordering::Acquire))
        {
            return Err(failed("Plugin activation ended"));
        }
        Ok(apply)
    }
    fn account(&self, prepared: &Value) -> Result<Option<TurnAccount>, Value> {
        if prepared["selection"] != self.inner.context.selection() {
            return Err(super::context::rejected("guard_stale"));
        }
        serde_json::from_value(prepared["account"].clone())
            .map_err(|_| failed("Account unavailable"))
    }
}

impl Service for Served {
    fn ended(&self) {
        let _apply = self
            .inner
            .apply
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let key = self.plugin.to_string();
        let plugins = self.inner.plugins();
        if !plugins
            .get(&key)
            .and_then(|p| p.backend.as_ref())
            .is_some_and(|b| b.orders.same_channel(&self.orders))
        {
            return;
        }
        self.inner.context.forget(&key);
        self.inner.feed.forget(&key);
        self.inner.owned().reset(&key);
        self.inner.publish_decorations(plugins, false);
        self.inner.emit();
    }

    fn prepare(
        &self,
        method: &'static str,
        params: &Map<String, Value>,
    ) -> Wait<Result<Value, Value>> {
        if matches!(method, "context.bind" | "context.set" | "chat.sendGuard")
            || (method == "chat.send" && params.contains_key("guard"))
        {
            // The account the chat's turns run on, for the answer.
            let inner = self.inner.clone();
            let chat = params.get("chat").and_then(Value::as_str).map(String::from);
            return Box::pin(async move {
                let chat = chat.ok_or_else(|| invalid("The call names no chat"))?;
                let selection = inner.context.selection();
                inner
                    .chats
                    .eligible(&chat)
                    .await
                    .map_err(|_| failed("Chat unavailable"))?;
                let account = inner.chats.account(&chat).await.map_err(failed)?;
                Ok(json!({"account":account,"selection":selection}))
            });
        }
        if !matches!(method, "chat.readTurn" | "chat.readMessage" | "chat.turns") {
            return Box::pin(std::future::ready(Ok(Value::Null)));
        }
        let (inner, plugin) = (self.inner.clone(), self.plugin.clone());
        let turn = inner
            .plugins()
            .get(&plugin.to_string())
            .filter(|p| {
                p.backend
                    .as_ref()
                    .is_some_and(|b| b.orders.same_channel(&self.orders))
            })
            .map(|p| p.turn);
        let params = params.clone();
        Box::pin(async move {
            // The authority admitted the call, so it names a chat.
            let chat = params
                .get("chat")
                .and_then(Value::as_str)
                .ok_or_else(|| invalid("The call names no chat"))?;
            if method == "chat.readMessage" {
                // The chat may have become another's since the click.
                let usable = inner
                    .usable(
                        &plugin,
                        chat,
                        turn.ok_or_else(|| failed("Plugin activation ended"))?,
                    )
                    .await;
                usable.map_err(|error| failed(error.to_string()))?;
            }
            if method == "chat.turns" {
                let limit = match params.get("limit") {
                    None => DEFAULT_TURNS,
                    Some(limit) => limit
                        .as_u64()
                        .and_then(|limit| usize::try_from(limit).ok())
                        .filter(|limit| (1..=chat_feed::MAX_TURNS).contains(limit))
                        .ok_or_else(|| {
                            invalid(format!("limit is 1 to {}", chat_feed::MAX_TURNS))
                        })?,
                };
                let before = match params.get("before") {
                    None | Some(Value::Null) => None,
                    Some(Value::String(turn)) => Some(turn.as_str()),
                    Some(_) => return Err(invalid("before is the id of a turn")),
                };
                let events = inner.chats.events(chat).await.map_err(failed)?;
                return chat_feed::read_turns(
                    &inner.feed,
                    &plugin.to_string(),
                    chat,
                    &events,
                    limit,
                    before,
                )
                .map_err(|unread| unread_error(unread, "turn"));
            }
            let events = inner.chats.events(chat).await.map_err(failed)?;
            if method == "chat.readMessage" {
                let message = params
                    .get("message")
                    .and_then(Value::as_str)
                    .ok_or_else(|| invalid("The call names no message"))?;
                return chat_feed::read_message(&events, message)
                    .map_err(|unread| unread_error(unread, "message"));
            }
            let turn = match params.get("turn") {
                None => None,
                Some(Value::String(turn)) => Some(turn.as_str()),
                Some(_) => return Err(invalid("turn is the id of a turn")),
            };
            chat_feed::read_turn(&inner.feed, &plugin.to_string(), chat, &events, turn)
                .map_err(|unread| unread_error(unread, "turn"))
        })
    }

    fn cancelled(&self, call: u64) {
        self.inner.context.cancel(call);
    }
    fn dispatch_guarded(
        &self,
        authority: &Authority,
        call: u64,
        deadline: Instant,
        params: &Map<String, Value>,
        prepared: &Value,
    ) -> Result<oneshot::Receiver<Result<Value, Value>>, Value> {
        let _apply = self.live()?;
        let account = self.account(prepared)?;
        let chat = params
            .get("chat")
            .and_then(Value::as_str)
            .ok_or_else(|| invalid("Missing chat"))?;
        let permit = authority
            .dispatch_permit(chat, call, deadline)
            .ok_or_else(|| super::context::rejected("guard_stale"))?;
        self.inner.send_turn(
            &self.plugin.to_string(),
            chat,
            params,
            permit,
            account.as_ref(),
        )
    }

    fn answered(&self, authority: &Authority) {
        if let Ok(_apply) = self.live() {
            self.inner.show_told(&self.plugin, authority);
        }
    }

    fn apply(
        &self,
        authority: &Authority,
        method: &'static str,
        params: Map<String, Value>,
        prepared: Value,
    ) -> Result<Value, Value> {
        let chat = || {
            params
                .get("chat")
                .and_then(Value::as_str)
                .ok_or_else(|| invalid("The call names no chat"))
        };
        let _apply = self.live()?;
        let plugin = self.plugin.to_string();
        match method {
            "chat.subscribe" => {
                self.inner
                    .feed
                    .subscribe(&plugin, chat()?, self.orders.clone());
                Ok(json!({ "subscribed": true }))
            }
            "chat.unsubscribe" => {
                self.inner.feed.unsubscribe(&plugin, chat()?);
                Ok(json!({ "subscribed": false }))
            }
            "chat.readTurn" | "chat.readMessage" | "chat.turns" => Ok(prepared),
            "chat.setDraft" | "chat.submitAsOperator" => {
                self.inner.dictate(method, chat()?, &params)
            }
            "notify.show" => self.inner.notify(&self.plugin, &params),
            "chat.sendGuard" => {
                let account = self
                    .account(&prepared)?
                    .ok_or_else(|| super::context::rejected("guard_stale"))?;
                if self.inner.is_stopped(chat()?) {
                    return Err(super::context::rejected("guard_stale"));
                }
                self.inner.context.probe(&plugin, chat()?, &account)
            }
            "chat.send" if params.contains_key("guard") => Ok(prepared),
            "chat.send" => {
                let permit = authority
                    .dispatch_permit(chat()?, unique(), Instant::now() + Duration::from_secs(60))
                    .ok_or_else(|| failed("Chat disabled"))?;
                drop(
                    self.inner
                        .send_turn(&plugin, chat()?, &params, permit, None)?,
                );
                Ok(json!({"accepted":true}))
            }
            "ui.setState" => self.inner.set_state(&self.plugin, authority, &params),
            "context.bind" | "context.release" | "context.set" => {
                let account = if method == "context.release" {
                    None
                } else {
                    self.account(&prepared)?
                };
                self.inner
                    .keep_history(method, &plugin, chat()?, &params, account.as_ref())
            }
            _ => Err(failed("This host cannot carry the method out")),
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::super::chat_feed::tests::{long_chat, update};
    use super::super::package::fixture;
    use super::super::supervisor::{WITHDRAW_CUTOFF, WITHDRAW_LIMIT, WRITE_LIMIT};
    use super::*;
    use crate::services::process::{process_is_alive, ProcessId};
    use std::sync::atomic::AtomicUsize;

    const STEP: Duration = Duration::from_secs(20);

    /// Records what the host tells it and does what `command.invoke` names.
    /// `read` calls the host back before it answers: the host has to serve
    /// those calls while its own call is still open.
    const BACKEND: &str = r#"
const fs = require('fs');
const path = require('path');
const lines = require('readline').createInterface({ input: process.stdin });
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n');
const answer = (id, result) => send({ jsonrpc: '2.0', id, result });
const waiting = new Map();
let next = 1;
const call = (method, params) => new Promise((resolve) => {
  const id = 'c' + next++;
  waiting.set(id, resolve);
  send({ jsonrpc: '2.0', id, method, params });
});
const seen = { hello: null, events: [], settings: [], revoked: [], invoked: [], order: [] };
const held = [];
const refusal = (id, message) => send({ jsonrpc: '2.0', id, error: { code: -32000, message } });
lines.on('line', async (line) => {
  const message = JSON.parse(line);
  if (!message.method) {
    const resolve = waiting.get(message.id);
    waiting.delete(message.id);
    return resolve && resolve(message.error ? { error: message.error.data || message.error } : message.result);
  }
  const { method, params, id } = message;
  if (method === 'chat.event') {
    if (params.kind === 'feed.closed') seen.order.push('feed.closed');
    return seen.events.push(params);
  }
  if (method === 'settings.changed') return seen.settings.push(params);
  if (method === 'chat.revoked') {
    seen.order.push('revoked');
    return seen.revoked.push(params);
  }
  if (method === 'initialize') seen.hello = params;
  if (method === 'initialize' && VERSION === '2.0.0-timeout' && params.cacheDir) {
    const marker = path.join(params.cacheDir, 'first-start');
    if (!fs.existsSync(marker)) return fs.writeFileSync(marker, '');
  }
  if (method === 'migrate') {
    fs.writeFileSync(path.join(seen.hello.dataDir, 'migrated.txt'), params.from + '->' + params.to);
    if (VERSION === '2.0.0-refuse') return refusal(id, 'Migration refused');
    return answer(id, null);
  }
  if (method === 'deactivate') {
    answer(id, null);
    return process.exit(0);
  }
  if (method !== 'command.invoke') return answer(id, null);
  if (!['seen', 'release'].includes(params.command)) seen.invoked.push(params);
  switch (params.command) {
    case 'switch':
      if (params.chat === 'reject-toggle') return refusal(id, 'Switch refused');
      seen.order.push('switch:' + params.on);
      return answer(id, null);
    case 'read': {
      const subscribed = await call('chat.subscribe', { chat: params.chat });
      const read = await call('chat.readMessage', { chat: params.chat, message: params.message });
      const again = await call('chat.readMessage', { chat: params.chat, message: params.message });
      const turn = await call('chat.readTurn', { chat: params.chat, turn: 'r1' });
      return answer(id, { subscribed, read, again, turn });
    }
    case 'peek':
      return answer(id, await call('chat.readMessage', { chat: params.chat, message: params.message }));
    case 'args':
      return answer(id, params.args);
    case 'call':
      return answer(id, await call(params.args.method, { chat: params.chat, ...params.args.params }));
    case 'refuse':
      return send({ jsonrpc: '2.0', id, error: { code: -32000,
        message: 'No companion\nis bound. See C:\\Users\\mira\\plugin\\state.json' } });
    case 'hold':
      return held.push(id);
    case 'release':
      for (const open of held.splice(0)) {
        if (params.args.error) refusal(open, params.args.error);
        else answer(open, null);
      }
      return answer(id, null);
    case 'run':
      return params.on || !REFUSES_STOP ? answer(id, null) : refusal(id, 'Not now');
    case 'pill':
      return answer(id, await call('ui.setState',
        { contribution: 'speaking', chat: params.chat, visible: true, text: 'Speaking', tone: 'neutral' }));
    case 'seen':
      return answer(id, { ...seen, version: VERSION });
    case 'crash':
      return process.exit(3);
    default:
      return answer(id, null);
  }
});
"#;

    fn paper(folder: &Path, id: &str) -> PathBuf {
        paper_for(folder, id, ("1.0.0", 1), "^1.6", "1.6")
    }

    /// A decoration pack for the versions `host_api` of the host API. Its
    /// backend ends when it is told another one than `told`.
    fn paper_for(
        folder: &Path,
        id: &str,
        (version, schema): (&str, u32),
        host_api: &str,
        told: &str,
    ) -> PathBuf {
        let manifest = json!({
            "id":id,"version":version,"hostApi":host_api,"minApp":"0.6.2","dataSchema":schema,
            "backend":{"kind":"node","entry":"backend/index.mjs"},
            "permissions":["decoration.render","decoration.completion"],
            "contributes":{
                "decoration.pack":[{"id":"paper","format":"DecorationPack/1"}],
                "settings.schema":[{"id":"controls","fields":[
                    {"key":"soundEnabled","type":"boolean","label":"Sounds","default":false},
                    {"key":"volume","type":"number","label":"Volume","min":0,"max":1,"default":0.5},
                    {"key":"minMinutes","type":"number","label":"Minimum","default":5},
                    {"key":"maxMinutes","type":"number","label":"Maximum","default":10}
                ]}]
            }
        })
        .to_string();
        let script = r#"
import {createInterface} from 'node:readline';
let saved, scheduled=false;
for await (const line of createInterface({input:process.stdin})) {
  const {method,id,params}=JSON.parse(line);
  if(method==='initialize') {
    if(params.hostApi!=='1.6') process.exit(2);
    saved=params.settings;
  }
  if(method==='settings.changed') saved[params.key]=params.value;
  if(id===undefined) continue;
  let result={};
  if(method==='decoration.resolve') {
    const {key,settings}=params;
    if(JSON.stringify(saved)!==JSON.stringify(settings)) process.exit(3);
    if(settings.volume===0.2) continue;
    const active=settings.volume!==0.3;
    result={key,packId:active?'blue':null,currentLabel:active?'Blue':null,nextChangeMs:null,nextLabel:null};
    if(settings.volume===0.4) result.key.revision='0';
    if(settings.volume===0.6 && !scheduled) {
      scheduled=true;
      result.packId=result.currentLabel=null;
      result.nextChangeMs=params.nowMs+250;
      result.nextLabel='Blue';
    }
    if(settings.volume===0.7) {
      result.nextChangeMs=params.nowMs+1;
      await new Promise(resolve=>setTimeout(resolve,30));
    }
  }
  console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
  if(method==='deactivate') process.exit(0);
}
"#
        .replace("'1.6'", &format!("'{told}'"));
        let card = json!({"tint":[0.93,0.07,78,0.75],"line":[0.78,0.13,70,0.9]});
        let pack=json!({"format":"DecorationPack/1","id":"blue","images":[],"curves":[],"scenes":[],
            "slots":[{"slot":"toast-card","light":card,"dark":card}],"completion":{"id":"pair","cues":["first","second"]}}).to_string();
        let wav=hex::decode("524946462800000057415645666d7420100000000100020080bb000000ee020004001000646174610400000000000000").unwrap();
        let bytes = fixture::package_of(&[
            (MANIFEST, manifest.as_bytes()),
            ("backend/index.mjs", script.as_bytes()),
            ("decorations/paper/packs/blue.json", pack.as_bytes()),
            ("decorations/paper/cues/first.wav", &wav),
            ("decorations/paper/cues/second.wav", &wav),
        ]);
        let name = format!("{id}-{version}-{}.flockplugin", unique());
        fixture::write(folder, &name, &bytes).0
    }

    #[test]
    fn a_decoration_pack_that_takes_1_6_is_told_1_6() {
        let app = Version::new(1, 0, 0);
        let host = super::super::manifest::Host {
            app: &app,
            api: &API,
            contributions: &CONTRIBUTIONS,
        };
        for (decorates, wanted, agreed, told) in [
            (true, "^1.6", ApiVersion(1, 7), ApiVersion(1, 6)),
            (true, "~1.6", ApiVersion(1, 6), ApiVersion(1, 6)),
            (true, "^1.7", ApiVersion(1, 7), ApiVersion(1, 7)),
            (false, "^1.6", ApiVersion(1, 7), ApiVersion(1, 7)),
            (false, "^1.0", ApiVersion(1, 7), ApiVersion(1, 7)),
            (false, "~1.5", ApiVersion(1, 5), ApiVersion(1, 5)),
        ] {
            let mut manifest = json!({
                "id": "echo", "version": "1.0.0", "hostApi": wanted, "minApp": "1.0.0",
                "dataSchema": 1, "backend": { "kind": "node", "entry": "backend/main.js" },
            });
            if decorates {
                manifest["permissions"] = json!(["decoration.render"]);
                manifest["contributes"] = json!({
                    "decoration.pack": [{ "id": "paper", "format": "DecorationPack/1" }] });
            }
            let read = Manifest::read(manifest.to_string().as_bytes(), None, host).unwrap();
            assert_eq!(
                (read.api, launch_api(&read)),
                (agreed, told),
                "{decorates} {wanted}"
            );
        }
    }

    /// The start and the migration of an upgrade tell a pack the same version.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_decoration_pack_starts_and_migrates_on_the_version_it_was_built_for() {
        let id = "paper-demo";
        for (wanted, told, other) in [("^1.6", "1.6", "1.7"), ("^1.7", "1.7", "1.6")] {
            let host = host();
            let manager = &host.manager;
            let pack = |release, told| paper_for(host.root.path(), id, release, wanted, told);
            let first = pack(("1.0.0", 1), told);
            let info = manager.install(&first, answer(true)).await.unwrap();
            assert_eq!(info.status, PluginStatus::Enabled, "{wanted}");
            decoration_status(manager, "active").await;

            // One that waits for the other version ends in its migration.
            let wrong = pack(("2.0.0", 2), other);
            manager.install(&wrong, answer(true)).await.unwrap_err();
            let info = manager.get(id).unwrap();
            assert_eq!(info.status, PluginStatus::MigrationFailed, "{wanted}");
            assert_eq!(info.version, "1.0.0", "{wanted}");

            let next = pack(("2.0.1", 2), told);
            let info = manager.install(&next, answer(true)).await.unwrap();
            assert_eq!(info.status, PluginStatus::Enabled, "{wanted}");
            assert_eq!(info.version, "2.0.1", "{wanted}");
            decoration_status(manager, "active").await;

            // And without one to migrate, in its start.
            let wrong = pack(("2.0.2", 2), other);
            let info = manager.install(&wrong, answer(true)).await.unwrap();
            assert_eq!(info.status, PluginStatus::Crashed, "{wanted}");
            manager.shutdown().await;
        }
    }

    async fn decoration_status(manager: &PluginManager, status: &str) -> Value {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let state = json!(manager.decoration_state());
            if state["providers"][0]["status"] == status {
                return state;
            }
            assert!(Instant::now() < deadline, "expected {status}: {state}");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn decoration_keys_bind_grants_edits_conflict_and_restart() {
        use decoration::{Key, ResourceKind};
        let host = host();
        let manager = &host.manager;
        let id = "paper-demo";
        manager
            .install(&paper(host.root.path(), id), answer(true))
            .await
            .unwrap();
        let active = decoration_status(manager, "active").await;
        let key =
            |state: &Value| serde_json::from_value::<Key>(state["active"]["key"].clone()).unwrap();
        let first = key(&active);
        assert_eq!(manager.decoration_pack(&first).unwrap()["id"], "blue");
        assert!(manager.decoration_cue(&first, "first").is_err());
        assert!(manager
            .set_setting(id, "minMinutes", json!(5.5))
            .await
            .is_err());
        assert_eq!(active, json!(manager.decoration_state()));
        manager
            .set_setting(id, "soundEnabled", json!(true))
            .await
            .unwrap();
        let second = key(&decoration_status(manager, "active").await);
        assert_eq!(first.activation_id, second.activation_id);
        assert_ne!(first.revision, second.revision);
        assert!(manager.decoration_pack(&first).is_err());
        assert_eq!(
            manager.decoration_cue(&second, "first").unwrap().0.len(),
            48
        );
        assert!(manager
            .decoration_resource(&second, ResourceKind::Image, "first")
            .is_err());
        manager.set_setting(id, "volume", json!(0.2)).await.unwrap();
        let refreshing = decoration_status(manager, "resolving").await;
        assert_eq!(key(&refreshing), second);
        assert_eq!(manager.decoration_volume(&second, "second").unwrap(), 0.2);
        manager
            .set_setting(id, "soundEnabled", json!(false))
            .await
            .unwrap();
        assert!(manager.decoration_cue(&second, "first").is_err());
        manager.set_setting(id, "volume", json!(0.4)).await.unwrap();
        assert!(decoration_status(manager, "error").await["active"].is_null());
        manager.restart(id).await.unwrap();
        decoration_status(manager, "error").await;
        manager.set_setting(id, "volume", json!(0.5)).await.unwrap();
        let fresh = key(&decoration_status(manager, "active").await);
        assert_ne!(second.activation_id, fresh.activation_id);
        manager
            .install(&paper(host.root.path(), "paper-other"), answer(true))
            .await
            .unwrap();
        let conflict = decoration_status(manager, "conflict").await;
        assert!(conflict["active"].is_null());
        assert_eq!(conflict["providers"][1]["status"], "conflict");
        assert!(manager.decoration_pack(&fresh).is_err());
        manager
            .set_setting("paper-other", "volume", json!(0.3))
            .await
            .unwrap();
        let restored = key(&decoration_status(manager, "active").await);
        assert_ne!(fresh, restored);
        manager.set_setting(id, "volume", json!(0.6)).await.unwrap();
        let inactive = decoration_status(manager, "inactive").await;
        assert_eq!(inactive["providers"][0]["nextLabel"], "Blue");
        assert!(inactive["active"].is_null());
        let transitioned = key(&decoration_status(manager, "active").await);
        decoration::clock_changed();
        assert!(manager.decoration_pack(&transitioned).is_err());
        assert_ne!(
            key(&decoration_status(manager, "active").await),
            transitioned
        );
        manager.set_setting(id, "volume", json!(0.7)).await.unwrap();
        assert!(decoration_status(manager, "error").await["active"].is_null());
        manager.set_setting(id, "volume", json!(0.5)).await.unwrap();
        manager
            .set_setting(id, "maxMinutes", json!(20))
            .await
            .unwrap();
        manager
            .set_setting(id, "minMinutes", json!(15))
            .await
            .unwrap();
        let approved = key(&decoration_status(manager, "active").await);
        manager
            .inner
            .authority(&parse(id).unwrap())
            .unwrap()
            .lock()
            .await
            .approve(&BTreeSet::new());
        assert!(manager.decoration_pack(&approved).is_err());
        manager.set_enabled(id, false).await.unwrap();
        assert!(manager
            .set_setting(id, "maxMinutes", json!(10))
            .await
            .is_err());
        assert_eq!(manager.get(id).unwrap().settings_values["maxMinutes"], 20);
        assert!(json!(manager.decoration_state())["active"].is_null());
        manager.shutdown().await;
        assert_eq!(json!(manager.decoration_state())["providers"], json!([]));
    }

    fn node() -> PathBuf {
        let path = std::env::var_os("PATH").expect("PATH");
        std::env::split_paths(&path)
            .map(|folder| folder.join("node.exe"))
            .find(|node| node.is_file())
            .expect("node.exe on PATH runs the test backends")
    }

    /// A package file of plugin `echo`.
    fn package(folder: &Path, version: &str, schema: u32) -> PathBuf {
        package_with(folder, version, schema, |_| {})
    }

    /// The same with its manifest changed by `edit`.
    fn package_with(
        folder: &Path,
        version: &str,
        schema: u32,
        edit: impl FnOnce(&mut Value),
    ) -> PathBuf {
        let mut manifest = json!({
            "id": "echo",
            "version": version,
            "name": "Echo Chamber",
            "description": "Says it again.",
            "hostApi": "^1.2",
            "minApp": "1.0.0",
            "dataSchema": schema,
            "backend": { "kind": "node", "entry": "backend/main.js" },
            "permissions": ["ui", "chat.events:text", "chat.message:read", "chat.input",
                "chat.history:read", "chat.send", "notify"],
            "contributes": {
                "chat.toggle": [{ "id": "switch", "label": "Echo" }],
                "message.action": [
                    { "id": "read", "label": "Read aloud", "roles": ["assistant"], "readsMessage": true },
                    { "id": "peek", "label": "Peek", "roles": ["assistant"] }],
                "chat.status": [{ "id": "speaking", "label": "Speaking", "optional": true }],
                "command": [{ "id": "seen", "label": "Seen", "optional": true }, { "id": "pill", "label": "Pill" },
                    { "id": "args", "label": "Args" }, { "id": "crash", "label": "Crash" },
                    { "id": "call", "label": "Call" }, { "id": "refuse", "label": "Refuse" },
                    { "id": "form", "label": "Form", "group": "Setup\n now", "advanced": true, "secret": 1,
                      "fields": [
                        { "key": "name", "type": "string", "required": true, "label": "Name" },
                        { "key": "mood", "type": "select",
                          "options": [{ "value": "calm", "label": "Calm" }] },
                        { "key": "odd", "type": "colour" }] }],
                "sidebar.view": [
                    { "id": "shelf", "label": "Shelf", "description": "Things\n kept.", "icon": "sparkles",
                      "previewInSidebar": true, "emptyTitle": "Nothing yet", "createLabel": "Add",
                      "listCommand": "seen", "createCommand": "form", "startChatCommand": "args",
                      "itemArg": "name", "secret": 1, "optional": true,
                      "configureSections": [
                        { "title": "Basics", "commands": ["form", "missing"] },
                        { "title": "Gone", "commands": ["missing"] }] },
                    { "id": "lost", "label": "Lost", "listCommand": "missing", "optional": true }],
                "settings.schema": [{ "id": "settings", "optional": true, "fields": [
                    { "key": "speed", "type": "number", "default": 1, "min": 0.5, "max": 2 },
                    { "key": "voice", "type": "select", "default": "aria",
                      "options": [{ "value": "aria", "label": "Aria" }, { "value": "sol", "label": "Sol" }] },
                ] }],
            },
        });
        edit(&mut manifest);
        let refuses = manifest["name"] == "Stubborn";
        let manifest = manifest.to_string();
        let script =
            format!("const VERSION = '{version}';\nconst REFUSES_STOP = {refuses};\n{BACKEND}");
        let bytes = fixture::package_of(&[
            (MANIFEST, manifest.as_bytes()),
            ("backend/main.js", script.as_bytes()),
        ]);
        fixture::write(
            folder,
            &format!("echo-{version}-{}.flockplugin", unique()),
            &bytes,
        )
        .0
    }

    /// What the app's window was asked to show and to send.
    #[derive(Default)]
    struct TestChats {
        archived: StateLock<BTreeMap<String, bool>>,
        shown: StateLock<Vec<Shown>>,
        reject_show: AtomicBool,
        sent: StateLock<Vec<(String, SentTurn)>>,
        /// The account of each chat that has a known one.
        accounts: StateLock<std::collections::HashMap<String, TurnAccount>>,
        /// The chats plugins are not let into, beside `benchmark`.
        closed: StateLock<std::collections::HashMap<String, Ineligible>>,
        /// Every chat [`Chats::eligible`] was asked about.
        asked: StateLock<Vec<String>>,
        pending_eligibility: StateLock<Option<Wait<Result<(), Ineligible>>>>,
        /// Every chat whose text was loaded.
        loaded: StateLock<Vec<String>>,
    }

    impl Chats for TestChats {
        fn account(&self, chat: &str) -> Wait<Result<Option<TurnAccount>, String>> {
            let account = self.accounts.lock().unwrap().get(chat).cloned();
            Box::pin(std::future::ready(Ok(account)))
        }

        fn send(&self, chat: &str, turn: SentTurn) -> Result<(), String> {
            if turn.sealed {
                return Err("No sealed turn here".into());
            }
            self.sent.lock().unwrap().push((chat.to_string(), turn));
            Ok(())
        }

        fn show(&self, shown: Shown) -> Result<(), String> {
            if self.reject_show.load(Ordering::Acquire) {
                return Err("window closed".into());
            }
            self.shown.lock().unwrap().push(shown);
            Ok(())
        }

        fn eligible(&self, chat: &str) -> Wait<Result<(), Ineligible>> {
            self.asked.lock().unwrap().push(chat.to_string());
            if let Some(pending) = self.pending_eligibility.lock().unwrap().take() {
                return pending;
            }
            let benchmark = || Ineligible::Chat("A benchmark's chat has no plugins".into());
            let closed = self.closed.lock().unwrap().get(chat).cloned();
            let refused = closed.or_else(|| (chat == "benchmark").then(benchmark));
            Box::pin(std::future::ready(refused.map_or(Ok(()), Err)))
        }

        fn events(&self, chat: &str) -> Wait<Result<Vec<Value>, String>> {
            self.loaded.lock().unwrap().push(chat.to_string());
            // A chat named `long-TURNS-BYTES` has that many turns, each with
            // a reply that long.
            let long = chat.strip_prefix("long-").and_then(|size| {
                let (turns, bytes) = size.split_once('-')?;
                Some((turns.parse().ok()?, bytes.parse().ok()?))
            });
            if let Some((turns, bytes)) = long {
                let events = long_chat(chat, turns, &"x".repeat(bytes));
                return Box::pin(std::future::ready(Ok(events)));
            }
            let events = vec![
                update(chat, "user_message_chunk", "r1", "question"),
                update(chat, "agent_thought_chunk", "r1", "secret reasoning"),
                update(chat, "agent_message_chunk", "r1", "the answer"),
                update(chat, "user_message_chunk", "r2", "And my dog is Rex."),
                update(chat, "agent_message_chunk", "r2", "Hello there. Good dog."),
            ];
            Box::pin(std::future::ready(Ok(events)))
        }
    }

    struct Host {
        root: tempfile::TempDir,
        manager: PluginManager,
        feed: Arc<ChatFeed>,
        chats: Arc<TestChats>,
        drafts: Arc<Drafts>,
        changes: Arc<AtomicUsize>,
        /// Every state the app's window was sent.
        sent: Arc<StateLock<Vec<PluginHostSnapshot>>>,
    }

    fn host() -> Host {
        host_with_step(STEP)
    }

    fn host_with_step(step: Duration) -> Host {
        let root = tempfile::tempdir().unwrap();
        let feed = Arc::new(ChatFeed::default());
        let changes = Arc::new(AtomicUsize::new(0));
        let counted = changes.clone();
        let sent = Arc::new(StateLock::new(Vec::new()));
        let kept = sent.clone();
        let node = node();
        let config = Config {
            root: root.path().to_path_buf(),
            app: Version::new(1, 0, 0),
            node: Box::new(move || Some(node.clone())),
            step,
            grace: STEP,
        };
        let chats = Arc::new(TestChats::default());
        let drafts = Arc::new(Drafts::default());
        let manager = PluginManager::open(
            config,
            chats.clone(),
            feed.clone(),
            Arc::new(ContextPacks::default()),
            drafts.clone(),
            Box::new(move |snapshot| {
                counted.fetch_add(1, Ordering::SeqCst);
                kept.lock().unwrap().push(snapshot);
            }),
        )
        .unwrap();
        Host {
            root,
            manager,
            feed,
            chats,
            drafts,
            changes,
            sent,
        }
    }

    fn answer(confirmed: bool) -> Confirm {
        Box::new(move |_| Box::pin(std::future::ready(confirmed)))
    }

    async fn seen(host: &Host) -> Value {
        host.manager
            .invoke_with("echo", "seen", "c1", None, None, None, None)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn audit_native_03_regression() {
        let host = hosted(|_| {}, &["c1"]).await;
        let inner = &host.manager.inner;
        let before = process(&host);
        let old = data_of(&host).await;
        host.manager
            .set_setting("echo", "voice", json!("sol"))
            .await
            .unwrap();
        let settings = stored(&old);
        let file = package(host.root.path(), "2.0.0", 1);
        let path = host.root.path().join("plugins/echo/registry.json");
        let mut registry = inner.registry.lock().await;
        let digest = super::super::package::file_digest(&file).unwrap();
        let staged = registry.stage(&file, &digest, inner.host()).unwrap();
        let consent = registry::tests::yes(&mut registry, Action::Install);
        inner.stop(&echo()).await;
        let committed = registry
            .install(staged, consent, |_, _, _| panic!("same schema"))
            .unwrap();
        let fresh = registry.current_data(&echo(), &committed).unwrap();
        assert_ne!(fresh, old);
        let bytes = std::fs::read(&path).unwrap();
        std::fs::write(&path, b"{").unwrap();
        assert!(inner.reload(&mut registry, &echo()).await.is_err());
        drop(registry);
        assert!(!before.alive.load(Ordering::Acquire));
        assert!(host.manager.get("echo").is_err());
        assert_eq!(
            host.manager.snapshot().registry_errors[0]["pluginId"],
            "echo"
        );
        assert!(host
            .manager
            .set_setting("echo", "voice", json!("aria"))
            .await
            .is_err());
        assert_eq!(stored(&old), settings);
        std::fs::write(&path, bytes).unwrap();
        host.manager.restart("echo").await.unwrap();
        host.manager
            .set_chat_enabled("echo", "c1", true)
            .await
            .unwrap();
        let reply = seen(&host).await;
        assert_eq!(reply["version"], "2.0.0");
        assert_eq!(reply["hello"]["dataDir"], fresh.to_string_lossy().as_ref());
        assert!(host.manager.snapshot().registry_errors.is_empty());
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn committed_upgrade_reports_initialize_timeout_and_recovers_on_restart() {
        let host = host_with_step(Duration::from_secs(3));
        let first = package(host.root.path(), "1.0.0", 1);
        let next = package(host.root.path(), "2.0.0-timeout", 2);
        host.manager.install(&first, answer(true)).await.unwrap();
        let result = host.manager.install(&next, answer(true)).await;
        let info = host.manager.get("echo").unwrap();
        assert_eq!(info.version, "2.0.0-timeout");
        assert_eq!(info.previous_version.as_deref(), Some("1.0.0"));
        assert_eq!(info.status, PluginStatus::Crashed);
        assert_eq!(
            info.status_detail.as_deref(),
            Some("The backend did not answer initialize in time")
        );
        assert_eq!(result.unwrap(), info);
        let recovered = host.manager.restart("echo").await.unwrap();
        assert_eq!(recovered.version, info.version);
        assert_eq!(recovered.status, PluginStatus::Enabled);
        assert_eq!(recovered.status_detail, None);
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn audit_native_03_control() {
        let host = hosted(|_| {}, &["c1"]).await;
        let before = process(&host);
        let old = data_of(&host).await;
        let file = package(host.root.path(), "2.0.0-refuse", 2);
        assert!(host.manager.install(&file, answer(true)).await.is_err());
        assert_eq!(
            host.manager.get("echo").unwrap().status,
            PluginStatus::MigrationFailed
        );
        assert_ne!(process(&host).id, before.id);
        assert_eq!(seen(&host).await["version"], "1.0.0");
        assert_eq!(data_of(&host).await, old);
        assert!(!old.join("migrated.txt").exists());
        host.manager.shutdown().await;
    }

    fn deny_delete(path: &Path) -> std::fs::File {
        use std::os::windows::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .read(true)
            .share_mode(1)
            .open(path)
            .unwrap()
    }

    #[tokio::test]
    async fn audit_native_05_regression() {
        let host = hosted(|_| {}, &["c1"]).await;
        let manager = &host.manager;
        let obsolete = host.root.path().join("plugins/echo/obsolete.tmp");
        std::fs::write(&obsolete, b"obsolete").unwrap();
        let held = deny_delete(&obsolete);
        let file = package(host.root.path(), "2.0.0", 1);
        manager.install(&file, answer(true)).await.unwrap();
        assert!(obsolete.exists());
        assert_eq!(seen(&host).await["version"], "2.0.0");
        let registry = Registry::new(host.root.path());
        let record = registry.record(&echo()).unwrap().unwrap();
        assert_eq!(
            record.active.unwrap().version,
            manager.get("echo").unwrap().version
        );
        manager.inner.owned().restore_links(vec![(
            "echo".into(),
            "c1".into(),
            "shelf".into(),
            "item".into(),
        )]);
        manager.uninstall("echo").await.unwrap();
        assert!(obsolete.exists());
        assert!(manager.snapshot().plugins.is_empty());
        let removed = registry.record(&echo()).unwrap().unwrap();
        assert!(removed.active.is_none());
        drop(held);
        registry.cleanup(&echo(), &removed);
        assert!(!obsolete.exists());
        assert_eq!(registry.record(&echo()).unwrap(), Some(removed));
        manager.install(&file, answer(true)).await.unwrap();
        assert!(manager.snapshot().chat_enabled.is_empty());
        assert!(manager.snapshot().sidebar_owned_chats["echo"].is_empty());
        manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_native_05_control() {
        let host = hosted(|_| {}, &["c1"]).await;
        let registry = Registry::new(host.root.path());
        let before = registry.record(&echo()).unwrap();
        let held = deny_delete(&host.root.path().join("plugins/echo/registry.json"));
        assert!(host.manager.uninstall("echo").await.is_err());
        assert_eq!(registry.record(&echo()).unwrap(), before);
        assert_eq!(seen(&host).await["version"], "1.0.0");
        drop(held);
        host.manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_native_15_regression() {
        let host = hosted(|_| {}, &["c1"]).await;
        let other = package_with(host.root.path(), "1.0.0", 1, |m| m["id"] = json!("other"));
        host.manager.install(&other, answer(true)).await.unwrap();
        let healthy = process(&host);
        let path = host.root.path().join("plugins/other/registry.json");
        let saved = std::fs::read(&path).unwrap();
        std::fs::write(&path, b"malformed").unwrap();
        assert!(host.manager.restart("other").await.is_err());
        let snapshot = host.manager.snapshot();
        assert_eq!(snapshot.plugins.len(), 1);
        assert_eq!(
            snapshot.registry_errors,
            [json!({"pluginId":"other","code":"registry_unavailable","retryable":true})]
        );
        assert_eq!(seen(&host).await["version"], "1.0.0");
        std::fs::write(&path, saved).unwrap();
        assert_eq!(
            host.manager.restart("other").await.unwrap().status,
            PluginStatus::Enabled
        );
        assert!(host.manager.snapshot().registry_errors.is_empty());
        assert_eq!(process(&host).id, healthy.id);
        host.manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_native_15_control() {
        let host = hosted(|_| {}, &[]).await;
        let other = package_with(host.root.path(), "1.0.0", 1, |m| m["id"] = json!("other"));
        host.manager.install(&other, answer(true)).await.unwrap();
        host.manager
            .set_setting("echo", "voice", json!("sol"))
            .await
            .unwrap();
        let ids = || {
            host.manager
                .inner
                .plugins()
                .values()
                .map(|p| p.backend.as_ref().unwrap().id)
                .collect::<Vec<_>>()
        };
        let started = ids();
        assert_eq!(started.len(), 2);
        host.manager.start_all().await;
        assert_eq!(ids(), started);
        assert_eq!(
            host.manager.get("echo").unwrap().settings_values["voice"],
            "sol"
        );
        host.manager.shutdown().await;
    }

    fn terms_fixture(host: &Host, path: &str, text: &[u8]) -> (PathBuf, String) {
        let manifest = json!({
            "id":"echo", "version":"2.0.0", "hostApi":"^1.2", "minApp":"1.0.0",
            "backend":{"kind":"node", "entry":"backend/main.js"}, "dataSchema":1,
            "permissions":["ui","network"],
            "installTerms":{"en":"Read this", "es":"Lee esto", "files":["NOTICE",path]}
        });
        let bytes = fixture::package_of(&[
            (MANIFEST, manifest.to_string().as_bytes()),
            ("backend/main.js", b"throw Error('Must not start')"),
            ("NOTICE", b"Publisher notice"),
            ("docs/LICENSE.md", text),
        ]);
        fixture::write(host.root.path(), "candidate.flockplugin", &bytes)
    }

    #[tokio::test]
    async fn install_terms_are_verified_before_review_or_launch() {
        let host = host();
        let oversized = vec![b'x'; 65537];
        for (path, text) in [
            ("docs/missing.md", &b"ok"[..]),
            ("docs/license.md", b"ok"),
            ("docs/LICENSE.md", b" \n"),
            ("docs/LICENSE.md", b"bad\0text"),
            ("docs/LICENSE.md", b"\xff"),
            ("docs/LICENSE.md", oversized.as_slice()),
        ] {
            let (file, _) = terms_fixture(&host, path, text);
            let error = host
                .manager
                .install(&file, Box::new(|_| panic!("invalid review")))
                .await
                .unwrap_err();
            assert!(error.to_string().contains("installTerms"), "{error}");
        }
        assert!(host.manager.snapshot().plugins.is_empty());
    }

    #[tokio::test]
    async fn install_terms_and_permissions_are_shown_on_first_install_and_upgrade() {
        let host = host();
        let (file, digest) = terms_fixture(&host, "docs/LICENSE.md", b"Full terms");
        for upgrade in [false, true] {
            if upgrade {
                let old = package(host.root.path(), "1.0.0", 1);
                host.manager.install(&old, answer(true)).await.unwrap();
            }
            let digest = digest.clone();
            let cancel: Confirm = Box::new(move |q| {
                assert_eq!(q.sha256, digest);
                assert_eq!(q.replaces.as_deref(), upgrade.then_some("1.0.0"));
                assert_eq!(q.permissions, ["ui", "network"]);
                assert_eq!(q.added.contains(&"network".to_owned()), upgrade);
                let terms = q.terms.unwrap();
                assert_eq!(terms.en, "Read this");
                assert_eq!(terms.es, "Lee esto");
                assert_eq!(terms.files[0].text, "Publisher notice");
                assert_eq!(terms.files[1].path, "docs/LICENSE.md");
                assert_eq!(terms.files[1].text, "Full terms");
                Box::pin(std::future::ready(false))
            });
            assert_eq!(
                host.manager.install(&file, cancel).await,
                Err(PluginError::Cancelled)
            );
            if upgrade {
                assert_eq!(host.manager.get("echo").unwrap().version, "1.0.0");
            } else {
                assert!(host.manager.snapshot().plugins.is_empty());
            }
        }
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_plugin_is_installed_served_upgraded_rolled_back_and_uninstalled() {
        let host = host();
        let manager = &host.manager;
        let file = package(host.root.path(), "1.0.0", 1);

        // Cancel changes nothing, and the question says what is installed.
        let asked = Arc::new(StateLock::new(None));
        let kept = asked.clone();
        let cancelled = manager
            .install(
                &file,
                Box::new(move |question| {
                    *kept.lock().unwrap() = Some(question);
                    Box::pin(std::future::ready(false))
                }),
            )
            .await;
        assert_eq!(cancelled, Err(PluginError::Cancelled));
        let question = asked.lock().unwrap().clone().unwrap();
        assert_eq!(
            (question.id.as_str(), question.version.as_str()),
            ("echo", "1.0.0")
        );
        assert_eq!(question.sha256.len(), 64);
        assert_eq!(
            question.permissions,
            [
                "ui",
                "chat.events:text",
                "chat.message:read",
                "chat.input",
                "chat.history:read",
                "chat.send",
                "notify"
            ]
        );
        let snapshot = manager.snapshot();
        assert!(snapshot.snapshot_revision.parse::<u64>().is_ok());
        assert_eq!(
            snapshot,
            PluginHostSnapshot {
                snapshot_revision: snapshot.snapshot_revision.clone(),
                ..Default::default()
            }
        );
        assert!(!host.root.path().join("plugins/echo").exists());
        assert_eq!(host.changes.load(Ordering::SeqCst), 0);

        // Yes installs, switches on and starts it.
        let info = manager.install(&file, answer(true)).await.unwrap();
        assert_eq!(
            (info.version.as_str(), info.status, info.previous_version),
            ("1.0.0", PluginStatus::Enabled, None)
        );
        let contributions = serde_json::to_value(&info.contributions).unwrap();
        let ids = |list: &str, member: &str| -> Vec<String> {
            let list = contributions[list].as_array().unwrap();
            list.iter()
                .map(|entry| entry[member].as_str().unwrap().to_string())
                .collect()
        };
        assert_eq!(ids("chatToolbarToggles", "id"), ["switch"]);
        assert_eq!(ids("messageActions", "id"), ["read", "peek"]);
        assert_eq!(ids("statusPills", "id"), ["speaking"]);
        assert_eq!(ids("settings", "key"), ["speed", "voice"]);
        // A sidebar view keeps what the app shows and the commands the
        // plugin really has. One that lists through no command is left out.
        assert_eq!(
            contributions["sidebarViews"],
            json!([{
                "id": "shelf", "label": "Shelf", "description": "Things kept.",
                "icon": "sparkles", "previewInSidebar": true,
                "emptyTitle": "Nothing yet", "createLabel": "Add",
                "listCommand": "seen", "createCommand": "form",
                "startChatCommand": "args", "itemArg": "name",
                "configureSections": [{ "title": "Basics", "commands": ["form"] }],
            }])
        );
        assert!(!contributions.to_string().contains("optional"));
        assert_eq!(
            Value::Object(info.settings_values),
            json!({ "speed": 1, "voice": "aria" })
        );
        assert!(host.changes.load(Ordering::SeqCst) > 0);
        let wire = serde_json::to_value(manager.snapshot()).unwrap();
        assert_eq!(wire["plugins"][0]["status"], "enabled");
        assert_eq!(wire["plugins"][0]["settingsValues"]["voice"], "aria");
        assert_eq!(wire["chatEnabled"], json!({}));
        assert_eq!(wire["statusPills"], json!([]));
        // Not switched on for the chat yet: the call is refused.
        assert!(matches!(
            manager.invoke_action("echo", "seen", "c1", None).await,
            Err(PluginError::Refused(_))
        ));

        // Switched on for a chat. A benchmark's chat is refused.
        assert!(matches!(
            manager.set_chat_enabled("echo", "benchmark", true).await,
            Err(PluginError::Refused(_))
        ));
        manager.set_chat_enabled("echo", "c1", true).await.unwrap();
        assert_eq!(
            manager.snapshot().chat_enabled,
            BTreeMap::from([("c1".to_string(), vec!["echo".to_string()])])
        );
        let started = seen(&host).await;
        // The backend heard of the switch while the chat was on.
        assert_eq!(
            started["invoked"],
            json!([{ "command": "switch", "chat": "c1", "on": true }])
        );
        assert_eq!(started["hello"]["settings"]["voice"], "aria");
        let cache = host.root.path().join("cache").join("plugins").join("echo");
        assert_eq!(
            started["hello"]["cacheDir"],
            cache.to_string_lossy().as_ref()
        );
        assert!(cache.is_dir());

        // Inside one open command.invoke the backend subscribes and reads the
        // message the operator pointed at, once, and the turn without its
        // reasoning.
        let read = tokio::time::timeout(
            STEP,
            manager.invoke_with("echo", "read", "c1", Some("a-r1"), None, None, None),
        )
        .await
        .expect("the host served no call while its own was open")
        .unwrap();
        assert_eq!(read["subscribed"], json!({ "subscribed": true }));
        assert_eq!(read["read"]["text"], "the answer");
        assert_eq!(read["again"]["error"]["code"], "message_not_granted");
        assert_eq!(
            read["turn"],
            json!({
                "lineage": "c1",
                "turn": "r1",
                "ordinal": 1,
                "startedAt": 1_767_225_600_000_i64,
                "outcome": "unknown",
                "messages": [
                    { "id": "u-r1", "author": "operator", "revision": 1, "text": "question" },
                    { "id": "a-r1", "author": "companion", "revision": 1, "text": "the answer" },
                ],
            })
        );
        assert!(!read.to_string().contains("secret reasoning"));
        // What this plugin cannot be asked to run is refused before any call.
        for action in ["speaking", "settings", "nothing"] {
            assert!(matches!(
                manager.invoke_action("echo", action, "c1", None).await,
                Err(PluginError::Refused(_))
            ));
        }
        manager
            .invoke_action("echo", "read", "c1", Some("a-r1"))
            .await
            .unwrap();
        // A message action that does not declare `readsMessage` is told the
        // message and may not read it. Without a message it is not run.
        let peek = manager
            .invoke_with("echo", "peek", "c1", Some("a-r1"), None, None, None)
            .await
            .unwrap();
        assert_eq!(peek["error"]["code"], "message_not_granted");
        assert!(matches!(
            manager.invoke_action("echo", "peek", "c1", None).await,
            Err(PluginError::Refused(_))
        ));
        // A command gets its args, and the switch is told where it stands.
        let args = json!({ "name": "Mira" });
        let echoed = manager
            .invoke_with(
                "echo",
                "args",
                "c1",
                None,
                args.as_object().cloned(),
                None,
                None,
            )
            .await
            .unwrap();
        assert_eq!(echoed, args);
        manager
            .invoke_action("echo", "switch", "c1", None)
            .await
            .unwrap();
        let invoked = seen(&host).await["invoked"].clone();
        let invoked = invoked.as_array().unwrap();
        assert_eq!(
            invoked[invoked.len() - 3..],
            [
                json!({ "command": "peek", "chat": "c1", "message": "a-r1" }),
                json!({ "command": "args", "chat": "c1", "args": { "name": "Mira" } }),
                json!({ "command": "switch", "chat": "c1", "on": true }),
            ]
        );
        // A command run with no chat open goes to the plugin itself and
        // names no chat. The switch and a message action still need one.
        let echoed = manager
            .invoke_with(
                "echo",
                "args",
                "",
                None,
                args.as_object().cloned(),
                None,
                None,
            )
            .await
            .unwrap();
        assert_eq!(echoed, args);
        let chatless = manager
            .invoke_with("echo", "seen", "", None, None, None, None)
            .await
            .unwrap();
        assert_eq!(
            chatless["invoked"].as_array().unwrap().last(),
            Some(&json!({ "command": "args", "args": { "name": "Mira" } }))
        );
        for needs_chat in ["switch", "peek"] {
            assert!(matches!(
                manager.invoke_action("echo", needs_chat, "", None).await,
                Err(PluginError::Refused(_))
            ));
        }

        // What the chat says now reaches the subscriber, and only that.
        host.feed.turn_started("c1", "r2");
        host.feed
            .session_update(&update("c1", "agent_thought_chunk", "r2", "hidden"));
        host.feed
            .session_update(&update("c1", "agent_message_chunk", "r2", "Hello"));
        host.feed
            .session_update(&update("c2", "agent_message_chunk", "r9", "other chat"));
        host.feed
            .turn_ended("c1", "r2", chat_feed::Outcome::Completed);
        let mut heard = Vec::new();
        for _ in 0..100 {
            heard = seen(&host).await["events"].as_array().unwrap().clone();
            if heard.len() >= 6 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let kinds: Vec<&str> = heard
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        assert_eq!(
            kinds,
            [
                // One for each time `read` subscribed.
                "feed.state",
                "feed.state",
                "segment.open",
                "text.delta",
                "segment.closed",
                "turn.ended"
            ]
        );
        assert_eq!(heard[2]["replay"], false);
        assert_eq!(
            (&heard[3]["text"], &heard[3]["offset"]),
            (&json!("Hello"), &json!(0))
        );
        assert_eq!(heard[5]["outcome"], "completed");
        assert!(heard.iter().all(|event| event["chat"] == "c1"));

        // A status pill, shown by the backend.
        manager
            .invoke_action("echo", "pill", "c1", None)
            .await
            .unwrap();
        assert_eq!(
            manager.snapshot().status_pills,
            [PluginActiveStatusPill {
                plugin_id: "echo".into(),
                pill_id: "speaking".into(),
                session_id: "c1".into(),
                text: Some("Speaking".into()),
                tone: Some("neutral".into()),
            }]
        );

        // A setting is checked, stored in the data folder and announced.
        for (key, value) in [
            ("speed", json!(9)),
            ("voice", json!("nobody")),
            ("none", json!(1)),
        ] {
            assert!(matches!(
                manager.set_setting("echo", key, value).await,
                Err(PluginError::Refused(_))
            ));
        }
        let info = manager
            .set_setting("echo", "voice", json!("sol"))
            .await
            .unwrap();
        assert_eq!(info.settings_values["voice"], "sol");
        let told = seen(&host).await["settings"].clone();
        assert_eq!(told, json!([{ "key": "voice", "value": "sol" }]));
        let data = host.root.path().join("plugins/echo/data");
        let stored = |generation: &str| {
            let text = std::fs::read_to_string(data.join(generation).join(SETTINGS_FILE)).unwrap();
            serde_json::from_str::<Value>(&text).unwrap()
        };
        let generations = || -> Vec<String> {
            let mut names: Vec<String> = std::fs::read_dir(&data)
                .unwrap()
                .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            names.sort();
            names
        };
        let first = generations();
        assert_eq!(first.len(), 1);
        assert_eq!(stored(&first[0]), json!({ "voice": "sol" }));

        // Switching the chat off ends its feed and tells the backend through
        // its switch while the chat is still on, and only then revokes it.
        manager.set_chat_enabled("echo", "c1", false).await.unwrap();
        assert!(manager.snapshot().status_pills.is_empty());
        assert!(manager.snapshot().chat_enabled.is_empty());
        manager.set_chat_enabled("echo", "c1", true).await.unwrap();
        let told = seen(&host).await;
        assert_eq!(told["revoked"], json!([{ "chat": "c1" }]));
        assert_eq!(
            told["order"],
            json!([
                "switch:true",
                "switch:true",
                "feed.closed",
                "switch:false",
                "revoked",
                "switch:true"
            ])
        );
        assert_eq!(
            told["events"].as_array().unwrap().last().unwrap(),
            &json!({ "chat": "c1", "kind": "feed.closed" })
        );
        host.feed
            .session_update(&update("c1", "agent_message_chunk", "r3", "unheard"));

        // An upgrade to another schema has the new package migrate a copy.
        let newer = package(host.root.path(), "2.0.0", 2);
        let info = manager.install(&newer, answer(true)).await.unwrap();
        assert_eq!(
            (
                info.version.as_str(),
                info.status,
                info.previous_version.as_deref()
            ),
            ("2.0.0", PluginStatus::Enabled, Some("1.0.0"))
        );
        assert_eq!(info.settings_values["voice"], "sol");
        let upgraded = seen(&host).await;
        assert_eq!(upgraded["version"], "2.0.0");
        assert_eq!(upgraded["events"], json!([]));
        // The new process was told which chat it is switched on for.
        assert_eq!(
            upgraded["invoked"],
            json!([{ "command": "switch", "chat": "c1", "on": true }])
        );
        let after = generations();
        assert_eq!(after.len(), 2);
        let second = after.iter().find(|name| !first.contains(name)).unwrap();
        assert_eq!(
            std::fs::read_to_string(data.join(second).join("migrated.txt")).unwrap(),
            "1->2"
        );
        assert!(!data.join(&first[0]).join("migrated.txt").exists());
        // The chat switch outlived the upgrade.
        assert!(manager.snapshot().chat_enabled.contains_key("c1"));

        // A rollback runs the old version on the data it left.
        manager
            .set_setting("echo", "voice", json!("aria"))
            .await
            .unwrap();
        let info = manager.rollback("echo").await.unwrap();
        assert_eq!(
            (info.version.as_str(), info.previous_version.as_deref()),
            ("1.0.0", Some("2.0.0"))
        );
        assert_eq!(info.settings_values["voice"], "sol");
        assert_eq!(seen(&host).await["version"], "1.0.0");

        // Switched off it does not run; switched on it runs again.
        let info = manager.set_enabled("echo", false).await.unwrap();
        assert_eq!(info.status, PluginStatus::Disabled);
        assert!(matches!(
            manager.invoke_action("echo", "seen", "c1", None).await,
            Err(PluginError::Refused(_))
        ));
        let info = manager.set_enabled("echo", true).await.unwrap();
        assert_eq!(info.status, PluginStatus::Enabled);
        assert_eq!(
            manager.restart("echo").await.unwrap().status,
            PluginStatus::Enabled
        );

        // An uninstall removes the program, the chat switches and the cache,
        // and keeps the data.
        manager.uninstall("echo").await.unwrap();
        let snapshot = manager.snapshot();
        assert!(snapshot.snapshot_revision.parse::<u64>().is_ok());
        assert_eq!(
            snapshot,
            PluginHostSnapshot {
                snapshot_revision: snapshot.snapshot_revision.clone(),
                ..Default::default()
            }
        );
        assert_eq!(
            manager.get("echo"),
            Err(PluginError::NotInstalled("echo".into()))
        );
        assert!(
            !host.root.path().join("plugins/echo/packages").exists()
                || std::fs::read_dir(host.root.path().join("plugins/echo/packages"))
                    .unwrap()
                    .next()
                    .is_none()
        );
        assert!(!cache.exists());
        assert_eq!(stored(&first[0]), json!({ "voice": "sol" }));
        assert!(matches!(
            manager.uninstall("echo").await,
            Err(PluginError::NotInstalled(_))
        ));

        // A later install finds the data, and no chat is switched on.
        let info = manager.install(&file, answer(true)).await.unwrap();
        assert_eq!(info.settings_values["voice"], "sol");
        assert!(manager.snapshot().chat_enabled.is_empty());
        manager.shutdown().await;
    }

    fn serving(host: &Host) -> Served {
        Served {
            inner: host.manager.inner.clone(),
            plugin: echo(),
            orders: process(host).orders,
        }
    }

    #[tokio::test]
    async fn audit_native_04_regression() {
        let host = hosted(|_| {}, &["c1"]).await;
        let service = serving(&host);
        let authority = service.inner.authority(&echo()).unwrap();
        let permit = authority
            .lock()
            .await
            .dispatch_permit("c1", unique(), Instant::now() + STEP)
            .unwrap();
        let params = json!({"chat":"c1"}).as_object().unwrap().clone();
        let bind = service.prepare("context.bind", &params).await.unwrap();
        let subscribe = service.prepare("chat.subscribe", &params).await.unwrap();
        host.manager.set_enabled("echo", false).await.unwrap();
        assert!(permit.epoch.upgrade().is_none());
        {
            let held = authority.lock().await;
            for (method, prepared) in [("context.bind", bind), ("chat.subscribe", subscribe)] {
                let error = service
                    .apply(&held, method, params.clone(), prepared)
                    .unwrap_err();
                assert_eq!(error["message"], "Plugin activation ended");
            }
        }
        host.feed.turn_started("c1", "new");
        assert_eq!(host.feed.outcome("c1", "new"), None);
        let snapshot = host.manager.snapshot();
        assert!(snapshot.context_by_chat.is_empty());
        assert!(snapshot.history_authorities.is_empty());
        host.manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_native_04_control() {
        let host = hosted(|_| {}, &["c1"]).await;
        let old = serving(&host);
        host.manager.restart("echo").await.unwrap();
        assert_eq!(
            called(&host, "context.bind", json!({})).await["bound"],
            true
        );
        assert_eq!(
            called(&host, "chat.subscribe", json!({})).await["subscribed"],
            true
        );
        old.ended();
        assert_eq!(host.manager.snapshot().history_authorities["c1"], "echo");
        host.feed.turn_started("c1", "new");
        assert_eq!(host.feed.outcome("c1", "new"), Some(None));
        assert_eq!(seen(&host).await["events"].as_array().unwrap().len(), 1);
        host.manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_native_07_regression() {
        let host = hosted(|_| {}, &["c1"]).await;
        host.feed.turn_stopping("c1", "stopped");
        host.manager
            .set_chat_enabled("echo", "c1", false)
            .await
            .unwrap();
        host.feed.turn_started("c1", "operator");
        host.manager
            .set_chat_enabled("echo", "c1", true)
            .await
            .unwrap();
        assert_eq!(
            called(&host, "chat.send", json!({"text":"hello"})).await,
            json!({"accepted":true})
        );
        assert_eq!(host.chats.sent.lock().unwrap().len(), 1);
        host.manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_native_07_control() {
        let host = hosted(|_| {}, &["c1"]).await;
        host.feed.turn_stopping("c1", "stopped");
        for own_turn in [false, true] {
            host.manager
                .set_chat_enabled("echo", "c1", false)
                .await
                .unwrap();
            if own_turn {
                host.feed.own_turn_started("c1", "plugin");
            }
            host.manager
                .set_chat_enabled("echo", "c1", true)
                .await
                .unwrap();
            let denied = called(&host, "chat.send", json!({"text":"hello"})).await;
            assert_eq!(denied["error"]["code"], "stopped");
        }
        assert!(host.chats.sent.lock().unwrap().is_empty());
        host.manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_native_08_regression() {
        let host = hosted(|_| {}, &["c1"]).await;
        let old = process(&host);
        let authority = host.manager.inner.authority(&echo()).unwrap();
        let grant = authority.lock().await.grant("c1");
        let (started, waiting) = oneshot::channel();
        let (resume, paused) = oneshot::channel();
        *host.chats.pending_eligibility.lock().unwrap() = Some(Box::pin(async move {
            started.send(()).unwrap();
            paused.await.unwrap();
            Ok(())
        }));
        let manager = host.manager.clone();
        let enable =
            tokio::spawn(async move { manager.set_chat_enabled("echo", "new", true).await });
        tokio::time::timeout(STEP, waiting).await.unwrap().unwrap();
        host.manager.restart("echo").await.unwrap();
        resume.send(()).unwrap();
        assert_eq!(
            enable.await.unwrap(),
            Err(PluginError::Refused("Plugin activation changed".into()))
        );
        let replacement = host.manager.inner.authority(&echo()).unwrap();
        let current = replacement.lock().await.grant("c1");
        assert!(current.is_some());
        assert!(host
            .manager
            .change_chat_enabled("echo", "c1", false, &old.turn.to_string())
            .await
            .is_err());
        host.manager
            .inner
            .revoke(&echo(), &authority, "c1", old.turn, grant)
            .await;
        assert_eq!(replacement.lock().await.grant("c1"), current);
        assert!(!replacement.lock().await.chat_enabled("new"));
        let snapshot = host.manager.snapshot();
        assert_eq!(snapshot.chat_enabled["c1"], ["echo"]);
        assert!(!snapshot.chat_enabled.contains_key("new"));
        host.manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_native_08_control() {
        let host = hosted(|_| {}, &[]).await;
        let authority = host.manager.inner.authority(&echo()).unwrap();
        host.manager
            .set_chat_enabled("echo", "c1", true)
            .await
            .unwrap();
        assert!(authority.lock().await.chat_enabled("c1"));
        assert!(host
            .manager
            .set_chat_enabled("echo", "reject-toggle", true)
            .await
            .is_err());
        assert!(!authority.lock().await.chat_enabled("reject-toggle"));
        assert_eq!(host.manager.snapshot().chat_enabled["c1"], ["echo"]);
        host.manager
            .set_chat_enabled("echo", "c1", false)
            .await
            .unwrap();
        assert!(!authority.lock().await.chat_enabled("c1"));
        assert!(host.manager.snapshot().chat_enabled.is_empty());
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_backend_that_crashes_is_started_again() {
        let host = host();
        let manager = &host.manager;
        let file = package(host.root.path(), "1.0.0", 1);
        manager.install(&file, answer(true)).await.unwrap();
        manager.set_chat_enabled("echo", "c1", true).await.unwrap();
        let crashed = manager.invoke_action("echo", "crash", "c1", None).await;
        assert!(
            matches!(crashed, Err(PluginError::Failed(_))),
            "{crashed:?}"
        );
        let mut statuses = Vec::new();
        for _ in 0..200 {
            let status = manager.get("echo").unwrap().status;
            if statuses.last() != Some(&status) {
                statuses.push(status);
            }
            if statuses.len() > 1 && status == PluginStatus::Enabled {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert_eq!(
            statuses.last(),
            Some(&PluginStatus::Enabled),
            "{statuses:?}"
        );
        assert!(statuses.contains(&PluginStatus::Crashed), "{statuses:?}");
        // The new process answers, and the chat is still switched on.
        assert_eq!(seen(&host).await["version"], "1.0.0");

        // A reopened manager lists it from disk without starting it.
        manager.shutdown().await;
        let config = Config {
            root: host.root.path().to_path_buf(),
            app: Version::new(1, 0, 0),
            node: Box::new(|| None),
            step: STEP,
            grace: STEP,
        };
        let reopened = PluginManager::open(
            config,
            Arc::new(TestChats::default()),
            Arc::new(ChatFeed::default()),
            Arc::new(ContextPacks::default()),
            Arc::new(Drafts::default()),
            Box::new(|_| {}),
        )
        .unwrap();
        assert_eq!(reopened.get("echo").unwrap().version, "1.0.0");
        // No Node to run it with: said, not worked around.
        reopened.start_all().await;
        let info = reopened.get("echo").unwrap();
        assert_eq!(info.status, PluginStatus::Crashed);
        assert!(info.status_detail.unwrap().contains("Node"));
    }

    /// What the host answers the backend's call of `method` in the chat `c1`.
    async fn called(host: &Host, method: &str, params: Value) -> Value {
        called_in(host, "c1", method, params).await
    }

    /// The same in the chat `chat`.
    async fn called_in(host: &Host, chat: &str, method: &str, params: Value) -> Value {
        let args = json!({ "method": method, "params": params });
        host.manager
            .invoke_with(
                "echo",
                "call",
                chat,
                None,
                args.as_object().cloned(),
                None,
                None,
            )
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn sidebar_review_without_legacy_file_is_local_and_non_mutating() {
        use sidebar_chats::Request;
        let host = hosted(|_| {}, &[]).await;
        let manager = &host.manager;
        let db = sidebar_chats::tests::fixture().await;
        manager.attach_store(db.clone(), vec![]).unwrap();
        let mut list = json!([{"id":"item","chatId":"ordinary"}]);
        manager
            .inner
            .record_sidebar("echo", process(&host).turn, "seen", &mut list)
            .unwrap();
        assert_eq!(list, json!([{"id":"item"}]));
        let begin = || Request::Begin {
            plugin_id: "echo".into(),
            view_id: "shelf".into(),
            item_id: "item".into(),
        };
        let review = manager.sidebar_start(begin(), None).await.unwrap();
        assert_eq!(review["state"], "review");
        assert_eq!(review["title"], "Garden notes");
        assert!(manager.snapshot().sidebar_owned_chats["echo"].is_empty());
        assert!(manager.restore_chat("echo", "ordinary").await.is_err());
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM plugin_links")
                .fetch_one(&db)
                .await
                .unwrap(),
            0
        );
        assert!(manager.snapshot().chat_enabled.is_empty());
        sqlx::query("UPDATE sessions SET title='Renamed'")
            .execute(&db)
            .await
            .unwrap();
        assert!(manager.sidebar_start(begin(), Some(&review)).await.is_err());
        let review = manager.sidebar_start(begin(), None).await.unwrap();
        let listed = |chat: &str| {
            let mut list = json!([{"id":"item","chatId":chat}]);
            manager
                .inner
                .record_sidebar("echo", process(&host).turn, "seen", &mut list)
                .unwrap();
            list
        };
        listed("missing");
        assert!(manager.sidebar_start(begin(), Some(&review)).await.is_err());
        listed("ordinary");
        assert!(manager.sidebar_start(begin(), Some(&review)).await.is_err());
        let superseded = manager.sidebar_start(begin(), None).await.unwrap();
        let review = manager.sidebar_start(begin(), None).await.unwrap();
        assert!(manager
            .sidebar_start(begin(), Some(&superseded))
            .await
            .is_err());
        let target = manager.sidebar_start(begin(), Some(&review)).await.unwrap();
        assert!(manager.sidebar_start(begin(), Some(&review)).await.is_err());
        let ticket = target["ticket"].as_str().unwrap();
        let activation = process(&host).turn.to_string();
        sqlx::query("UPDATE sessions SET account_id='new'")
            .execute(&db)
            .await
            .unwrap();
        assert!(manager
            .enable_pending("echo", "ordinary", ticket, &activation)
            .await
            .is_err());
        assert!(manager.snapshot().chat_enabled.is_empty());
        let review = manager.sidebar_start(begin(), None).await.unwrap();
        let target = manager.sidebar_start(begin(), Some(&review)).await.unwrap();
        let ticket = target["ticket"].as_str().unwrap();
        let args = || {
            json!({"name":"item","bindChat":true})
                .as_object()
                .unwrap()
                .clone()
        };
        manager
            .enable_pending("echo", "ordinary", ticket, &activation)
            .await
            .unwrap();
        manager
            .bind_item("echo", "args", "ordinary", args(), ticket)
            .await
            .unwrap();
        assert_eq!(
            manager.sidebar_start(begin(), None).await.unwrap()["state"],
            "bound"
        );
        sqlx::query("INSERT INTO sessions(id,archived_at) VALUES('next','prior')")
            .execute(&db)
            .await
            .unwrap();
        assert_eq!(listed("next"), json!([{"id":"item"}]));
        let review = manager.sidebar_start(begin(), None).await.unwrap();
        assert_eq!(review["archived"], "prior");
        let target = manager.sidebar_start(begin(), Some(&review)).await.unwrap();
        let ticket = target["ticket"].as_str().unwrap();
        assert!(manager
            .bind_item("echo", "args", "next", args(), ticket)
            .await
            .is_err());
        assert_eq!(
            manager.snapshot().sidebar_links["echo/shelf"]["item"],
            "ordinary"
        );
        manager
            .enable_pending("echo", "next", ticket, &activation)
            .await
            .unwrap();
        manager
            .bind_item("echo", "args", "next", args(), ticket)
            .await
            .unwrap();
        assert_eq!(
            manager.snapshot().sidebar_links["echo/shelf"]["item"],
            "next"
        );
        assert!(manager.restore_chat("echo", "next").await.unwrap());
        assert_eq!(
            manager
                .sidebar_start(
                    Request::Check {
                        ticket: ticket.into()
                    },
                    None
                )
                .await
                .unwrap()["state"],
            "bound"
        );
        manager.set_enabled("echo", false).await.unwrap();
        assert!(manager.sidebar_start(begin(), None).await.is_err());
        assert!(manager.snapshot().sidebar_links.is_empty());
        manager.set_enabled("echo", true).await.unwrap();
        assert!(manager.sidebar_start(begin(), None).await.is_err());
        assert_eq!(listed("next")[0]["chatId"], "next");
        assert_eq!(
            manager.sidebar_start(begin(), None).await.unwrap()["state"],
            "bound"
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM plugin_links WHERE verified AND NOT created_here"
            )
            .fetch_one(&db)
            .await
            .unwrap(),
            1
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sessions WHERE archived_at IS NULL")
                .fetch_one(&db)
                .await
                .unwrap(),
            2
        );
        manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_m_1_control() {
        use sidebar_chats::Request;
        let host = hosted(|_| {}, &[]).await;
        let manager = &host.manager;
        let db = sidebar_chats::tests::fixture().await;
        manager.attach_store(db.clone(), vec![]).unwrap();
        manager
            .inner
            .record_sidebar(
                "echo",
                process(&host).turn,
                "seen",
                &mut json!([{"id":"item"}]),
            )
            .unwrap();
        let begin = || Request::Begin {
            plugin_id: "echo".into(),
            view_id: "shelf".into(),
            item_id: "item".into(),
        };
        let receipt = manager.sidebar_start(begin(), None).await.unwrap();
        assert_eq!(receipt["state"], "create");
        let ticket = receipt["ticket"].as_str().unwrap().to_owned();
        sqlx::query("INSERT INTO sessions(id) VALUES('fresh')")
            .execute(&db)
            .await
            .unwrap();
        manager
            .sidebar_start(
                Request::Created {
                    ticket: ticket.clone(),
                    session_id: "fresh".into(),
                },
                None,
            )
            .await
            .unwrap();
        assert!(manager.snapshot().sidebar_owned_chats["echo"].is_empty());
        manager
            .set_chat_enabled("echo", "fresh", true)
            .await
            .unwrap();
        let args = json!({"name":"item","bindChat":true});
        manager
            .bind_item(
                "echo",
                "args",
                "fresh",
                args.as_object().unwrap().clone(),
                &ticket,
            )
            .await
            .unwrap();
        assert_eq!(
            manager.snapshot().sidebar_links["echo/shelf"]["item"],
            "fresh"
        );
        assert_eq!(
            manager.sidebar_start(begin(), None).await.unwrap(),
            json!({"state":"bound","sessionId":"fresh"})
        );
        assert_eq!(sidebar_chats::links(&db).await.unwrap().len(), 1);
        manager.shutdown().await;
    }

    impl PluginManager {
        pub(crate) async fn test_sidebar_manager_fixture(
            extra_plugins: &[(&str, bool)],
        ) -> (tempfile::TempDir, PluginManager, sqlx::SqlitePool) {
            let host = hosted(|_| {}, &[]).await;
            let db = sidebar_chats::tests::fixture().await;
            host.manager.attach_store(db.clone(), vec![]).unwrap();
            for &(id, with_history) in extra_plugins {
                let file = package_with(host.root.path(), "1.0.0", 1, |manifest| {
                    manifest["id"] = json!(id);
                    if !with_history {
                        manifest["permissions"] = json!(["ui", "chat.events:text"]);
                    }
                });
                host.manager.install(&file, answer(true)).await.unwrap();
            }
            (host.root, host.manager, db)
        }

        pub(crate) async fn test_reopen_sidebar_manager(
            root: &Path,
            db: &sqlx::SqlitePool,
        ) -> PluginManager {
            let node = node();
            let config = Config {
                root: root.to_path_buf(),
                app: Version::new(1, 0, 0),
                node: Box::new(move || Some(node.clone())),
                step: STEP,
                grace: STEP,
            };
            let links = PluginManager::prepare_store(root, db).await.unwrap();
            let manager = PluginManager::open(
                config,
                Arc::new(TestChats::default()),
                Arc::new(ChatFeed::default()),
                Arc::new(ContextPacks::default()),
                Arc::new(Drafts::default()),
                Box::new(|_| {}),
            )
            .unwrap();
            manager.attach_store(db.clone(), links).unwrap();
            manager.start_all().await;
            manager
        }

        pub(crate) fn test_record_sidebar_list(
            &self,
            plugin: &str,
            action: &str,
            list: &mut Value,
        ) -> Result<(), String> {
            let turn = self.inner.activation(plugin)?;
            self.inner.record_sidebar(plugin, turn, action, list)
        }
    }

    #[tokio::test]
    async fn sidebar_verified_and_created_links_skip_enable_confirmation_only_when_host_verified() {
        use sidebar_chats::Request;
        let host = hosted(|_| {}, &[]).await;
        let manager = &host.manager;
        let db = sidebar_chats::tests::fixture().await;
        manager.attach_store(db.clone(), vec![]).unwrap();
        let other_file = package_with(host.root.path(), "1.0.0", 1, |manifest| {
            manifest["id"] = json!("other");
        });
        manager.install(&other_file, answer(true)).await.unwrap();

        let activation = manager.get("echo").unwrap().activation_id;
        let other_activation = manager.get("other").unwrap().activation_id;
        let list_items = |items: Value| {
            let mut list = items;
            manager
                .inner
                .record_sidebar("echo", process(&host).turn, "seen", &mut list)
                .unwrap();
            list
        };
        list_items(json!([{"id":"item"},{"id":"reconnect","chatId":"ordinary"}]));

        // Ordinary chat never skips confirmation.
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "ordinary", None, &activation)
                .await
        );
        assert!(
            !manager
                .can_skip_chat_enable_confirmation(
                    "echo",
                    "ordinary",
                    Some("missing-ticket"),
                    &activation
                )
                .await
        );

        // Brand-new dedicated chat (created_here = 1, verified = 0).
        let begin_item = || Request::Begin {
            plugin_id: "echo".into(),
            view_id: "shelf".into(),
            item_id: "item".into(),
        };
        let receipt = manager.sidebar_start(begin_item(), None).await.unwrap();
        assert_eq!(receipt["state"], "create");
        let ticket = receipt["ticket"].as_str().unwrap().to_owned();
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", Some(&ticket), &activation)
                .await
        );
        sqlx::query("INSERT INTO sessions(id) VALUES('fresh')")
            .execute(&db)
            .await
            .unwrap();
        manager
            .sidebar_start(
                Request::Created {
                    ticket: ticket.clone(),
                    session_id: "fresh".into(),
                },
                None,
            )
            .await
            .unwrap();

        // Valid pending created_here = 1 link skips ONLY for matching (plugin, ticket, session, activation).
        assert!(
            manager
                .can_skip_chat_enable_confirmation("echo", "fresh", Some(&ticket), &activation)
                .await
        );
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", None, &activation)
                .await
        );
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", Some("wrong"), &activation)
                .await
        );
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", Some(&ticket), "wrong-turn")
                .await
        );
        assert!(
            !manager
                .can_skip_chat_enable_confirmation(
                    "other",
                    "fresh",
                    Some(&ticket),
                    &other_activation
                )
                .await
        );

        // Changed selection, expiration, hidden/owned session all refuse skip.
        sqlx::query("UPDATE sessions SET account_id='changed' WHERE id='fresh'")
            .execute(&db)
            .await
            .unwrap();
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", Some(&ticket), &activation)
                .await
        );
        sqlx::query("UPDATE sessions SET account_id=NULL WHERE id='fresh'")
            .execute(&db)
            .await
            .unwrap();
        assert!(
            manager
                .can_skip_chat_enable_confirmation("echo", "fresh", Some(&ticket), &activation)
                .await
        );

        sqlx::query("UPDATE plugin_links SET expires=0 WHERE ticket=?")
            .bind(&ticket)
            .execute(&db)
            .await
            .unwrap();
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", Some(&ticket), &activation)
                .await
        );
        sqlx::query("UPDATE plugin_links SET expires=unixepoch()+600 WHERE ticket=?")
            .bind(&ticket)
            .execute(&db)
            .await
            .unwrap();
        assert!(
            manager
                .can_skip_chat_enable_confirmation("echo", "fresh", Some(&ticket), &activation)
                .await
        );

        sqlx::query("UPDATE sessions SET hidden=1 WHERE id='fresh'")
            .execute(&db)
            .await
            .unwrap();
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", Some(&ticket), &activation)
                .await
        );
        sqlx::query("UPDATE sessions SET hidden=0 WHERE id='fresh'")
            .execute(&db)
            .await
            .unwrap();

        // Locking the item with a PIN blocks skip and invalidates the pending ticket.
        manager
            .change_visibility(
                "echo",
                "shelf",
                Change::Update {
                    hidden_ids: vec!["item".into()],
                    pin_action: super::super::sidebar_visibility::PinAction::Set("123456".into()),
                    current_pin: None,
                    reveal: false,
                },
            )
            .await
            .unwrap();
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", Some(&ticket), &activation)
                .await
        );
        manager
            .change_visibility("echo", "shelf", Change::Unlock("123456".into()))
            .await
            .unwrap();
        // Old ticket stays invalidated after visibility change; resuming issues a valid created_here = 1 ticket.
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", Some(&ticket), &activation)
                .await
        );
        let resumed = manager.sidebar_start(begin_item(), None).await.unwrap();
        assert_eq!(resumed["state"], "pending");
        let resumed_ticket = resumed["ticket"].as_str().unwrap().to_owned();
        assert!(
            manager
                .can_skip_chat_enable_confirmation(
                    "echo",
                    "fresh",
                    Some(&resumed_ticket),
                    &activation
                )
                .await
        );

        // Enable and bind the dedicated chat so verified = 1.
        manager
            .enable_pending("echo", "fresh", &resumed_ticket, &activation)
            .await
            .unwrap();
        let args = json!({"name":"item","bindChat":true})
            .as_object()
            .unwrap()
            .clone();
        manager
            .bind_item("echo", "args", "fresh", args.clone(), &resumed_ticket)
            .await
            .unwrap();

        // Verified link skips with ticket = None (not with Some(old_ticket)).
        assert!(
            !manager
                .can_skip_chat_enable_confirmation(
                    "echo",
                    "fresh",
                    Some(&resumed_ticket),
                    &activation
                )
                .await
        );
        assert!(
            manager
                .can_skip_chat_enable_confirmation("echo", "fresh", None, &activation)
                .await
        );
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("other", "fresh", None, &other_activation)
                .await
        );

        // Lock and unlock PIN visibility for a verified link.
        manager
            .change_visibility("echo", "shelf", Change::Lock)
            .await
            .unwrap();
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", None, &activation)
                .await
        );
        manager
            .change_visibility("echo", "shelf", Change::Unlock("123456".into()))
            .await
            .unwrap();
        assert!(
            manager
                .can_skip_chat_enable_confirmation("echo", "fresh", None, &activation)
                .await
        );

        // Simulate real app restart: fresh PluginManager starts with empty plugin.chats
        // and re-locked PIN visibility, then skips confirmation once unlocked.
        manager.shutdown().await;
        let manager = PluginManager::test_reopen_sidebar_manager(host.root.path(), &db).await;
        let restarted_activation = manager.get("echo").unwrap().activation_id;
        let restarted_other_activation = manager.get("other").unwrap().activation_id;
        assert!(manager.snapshot().chat_enabled.is_empty());
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", None, &restarted_activation)
                .await
        );
        manager
            .change_visibility("echo", "shelf", Change::Unlock("123456".into()))
            .await
            .unwrap();
        assert!(
            manager
                .can_skip_chat_enable_confirmation("echo", "fresh", None, &restarted_activation)
                .await
        );
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", None, "999")
                .await
        );
        assert!(
            !manager
                .can_skip_chat_enable_confirmation(
                    "other",
                    "fresh",
                    None,
                    &restarted_other_activation
                )
                .await
        );

        // Execution-owned chat refuses verified skip.
        sqlx::query("INSERT INTO session_execution_owners VALUES('fresh')")
            .execute(&db)
            .await
            .unwrap();
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "fresh", None, &restarted_activation)
                .await
        );
        sqlx::query("DELETE FROM session_execution_owners WHERE session_id='fresh'")
            .execute(&db)
            .await
            .unwrap();

        // Unverified created_here = 0 reconnection of a pre-existing chat MUST NOT skip.
        let mut list =
            json!([{"id":"item","chatId":"fresh"},{"id":"reconnect","chatId":"ordinary"}]);
        manager
            .test_record_sidebar_list("echo", "seen", &mut list)
            .unwrap();
        let begin_reconnect = || Request::Begin {
            plugin_id: "echo".into(),
            view_id: "shelf".into(),
            item_id: "reconnect".into(),
        };
        let review = manager
            .sidebar_start(begin_reconnect(), None)
            .await
            .unwrap();
        assert_eq!(review["state"], "review");
        let pending_reconnect = manager
            .sidebar_start(begin_reconnect(), Some(&review))
            .await
            .unwrap();
        let reconnect_ticket = pending_reconnect["ticket"].as_str().unwrap();
        assert!(
            !manager
                .can_skip_chat_enable_confirmation(
                    "echo",
                    "ordinary",
                    Some(reconnect_ticket),
                    &restarted_activation
                )
                .await
        );
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "ordinary", None, &restarted_activation)
                .await
        );

        // plugin_switches reconnection to another pre-existing chat MUST NOT skip.
        sqlx::query("INSERT INTO sessions(id) VALUES('next')")
            .execute(&db)
            .await
            .unwrap();
        let mut list = json!([{"id":"item","chatId":"next"}]);
        manager
            .test_record_sidebar_list("echo", "seen", &mut list)
            .unwrap();
        let switch_review = manager.sidebar_start(begin_item(), None).await.unwrap();
        assert_eq!(switch_review["state"], "review");
        let pending_switch = manager
            .sidebar_start(begin_item(), Some(&switch_review))
            .await
            .unwrap();
        let switch_ticket = pending_switch["ticket"].as_str().unwrap();
        assert!(
            !manager
                .can_skip_chat_enable_confirmation(
                    "echo",
                    "next",
                    Some(switch_ticket),
                    &restarted_activation
                )
                .await
        );
        assert!(
            !manager
                .can_skip_chat_enable_confirmation("echo", "next", None, &restarted_activation)
                .await
        );

        manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_m_2_regression() {
        for api in ["^1.5", "^1.6"] {
            let host = hosted(
                |manifest| {
                    manifest["hostApi"] = json!(api);
                    manifest["contributes"]
                        .as_object_mut()
                        .unwrap()
                        .remove("chat.status");
                },
                &["c1"],
            )
            .await;
            let account = TurnAccount::resolve("grok-acp", None, &[]);
            host.chats
                .accounts
                .lock()
                .unwrap()
                .insert("c1".into(), account.clone());
            assert_eq!(
                called(&host, "context.bind", json!({})).await["bound"],
                true
            );
            let pack = json!({"blocks":[{"text":"α🦊","allowedAccounts":["grok:default"]},{"text":"other","allowedAccounts":["claude:other"]}]});
            assert_eq!(called(&host, "context.set", pack).await["stored"], true);
            let snapshot = host.manager.snapshot();
            assert!(snapshot.status_pills.is_empty());
            let summary = &snapshot.context_by_chat["c1"];
            assert_eq!(summary["pluginId"], "echo");
            assert_eq!(summary["state"], "active");
            assert_eq!(summary["includedBlocks"], 1);
            assert_eq!(summary["includedChars"], 2);
            assert_eq!(summary["withheld"], true);
            let context = &host.manager.inner.context;
            let prompt = context.prompt_block("c1", Some(&account)).unwrap();
            assert_eq!(prompt["annotations"]["audience"], json!(["assistant"]));
            assert_eq!(
                prompt["text"]
                    .as_str()
                    .unwrap()
                    .split_once("\n\n")
                    .unwrap()
                    .1,
                "α🦊"
            );
            context.select("c1", None, true);
            assert_eq!(
                host.manager.snapshot().context_by_chat["c1"]["state"],
                "withheld"
            );
            assert!(context.prompt_block("c1", None).is_none());
            assert_eq!(
                called(&host, "context.release", json!({})).await["bound"],
                false
            );
            assert!(host.manager.snapshot().context_by_chat.is_empty());
            host.manager.shutdown().await;
        }
    }

    #[tokio::test]
    async fn audit_m_2_control() {
        let host = hosted(|_| {}, &["c1"]).await;
        assert_eq!(
            called(&host, "context.bind", json!({})).await["bound"],
            true
        );
        let snapshot = host.manager.snapshot();
        assert_eq!(snapshot.context_by_chat["c1"]["state"], "empty");
        assert_eq!(snapshot.context_by_chat["c1"]["includedChars"], 0);
        assert!(host
            .manager
            .inner
            .context
            .prompt_block("c1", None)
            .is_none());
        let denied = called(&host, "chat.readTurn", json!({"chat":"off","turn":"r1"})).await;
        assert!(denied["error"].is_object(), "{denied}");
        assert!(host.chats.loaded.lock().unwrap().is_empty());
        host.manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_native_12_regression() {
        let host = host();
        host.drafts.operator_changed("c1", "main", "v1");
        let mut revision = host.drafts.write("c1", "capture", None).unwrap();
        for method in ["chat.setDraft", "chat.submitAsOperator"] {
            let params = json!({"capture":"capture","text":"hello","revision":revision});
            let send = || {
                host.manager
                    .inner
                    .dictate(method, "c1", params.as_object().unwrap())
            };
            host.chats.reject_show.store(true, Ordering::Release);
            assert_eq!(send().unwrap_err()["data"]["code"], "delivery_failed");
            host.chats.reject_show.store(false, Ordering::Release);
            assert_eq!(send().unwrap()["revision"], revision + 1);
            assert_eq!(send().unwrap_err()["data"]["code"], "stale_draft");
            revision += 1;
        }
        assert!(matches!(
            &host.chats.shown.lock().unwrap()[..],
            [Shown::Draft { .. }, Shown::Submit { .. }]
        ));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn audit_m_1_generic_commands_give_no_ownership_or_reveal() {
        use super::super::sidebar_visibility::PinAction;
        let host = hosted(|_| {}, &["c1"]).await;
        let manager = &host.manager;
        manager
            .invoke_with("echo", "args", "c1", None, Some(Map::new()), None, None)
            .await
            .unwrap();
        manager
            .change_visibility(
                "echo",
                "shelf",
                Change::Update {
                    hidden_ids: vec!["item".into()],
                    pin_action: PinAction::Set("123456".into()),
                    current_pin: None,
                    reveal: true,
                },
            )
            .await
            .unwrap();
        assert!(manager.snapshot().sidebar_visibility["echo/shelf"].revealed);
        manager.shutdown().await;
        let bad = host.root.path().join("plugins").join("corrupt");
        std::fs::create_dir_all(&bad).unwrap();
        std::fs::write(bad.join("registry.json"), "private malformed record").unwrap();
        let config = Config {
            root: host.root.path().to_path_buf(),
            app: Version::new(1, 0, 0),
            node: Box::new(|| None),
            step: STEP,
            grace: STEP,
        };
        let reopened = PluginManager::open(
            config,
            Arc::new(TestChats::default()),
            Arc::new(ChatFeed::default()),
            Arc::new(ContextPacks::default()),
            Arc::new(Drafts::default()),
            Box::new(|_| {}),
        )
        .unwrap();
        let wire = serde_json::to_value(reopened.snapshot()).unwrap();
        assert_eq!(
            wire["registryErrors"],
            json!([{"pluginId":"corrupt","code":"registry_unavailable","retryable":true}])
        );
        assert_eq!(wire["sidebarOwnedChats"]["echo"], json!([]));
        assert_eq!(
            wire["sidebarVisibility"]["echo/shelf"],
            json!({"hasPin":true,"hiddenIds":["item"],"revealed":false})
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn audit_m_1_context_does_not_authorize_restore_or_archive() {
        let host = hosted(|_| {}, &["c1", "gone"]).await;
        let manager = &host.manager;
        for chat in ["c1", "gone"] {
            assert_eq!(
                called_in(&host, chat, "context.bind", json!({})).await["bound"],
                true
            );
        }
        host.chats
            .archived
            .lock()
            .unwrap()
            .insert("c1".into(), true);
        assert!(manager.restore_chat("echo", "c1").await.is_err());
        assert!(manager.restore_chat("echo", "gone").await.is_err());
        manager.set_enabled("echo", false).await.unwrap();
        manager.set_enabled("echo", true).await.unwrap();
        assert!(host.chats.archived.lock().unwrap()["c1"]);
        assert!(manager.snapshot().sidebar_owned_chats["echo"].is_empty());
        manager.uninstall("echo").await.unwrap();
        assert!(host.chats.archived.lock().unwrap()["c1"]);
        assert!(manager.inner.owned().get("echo").is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn context_set_refuses_one_extra_byte_without_replacing_the_pack_or_losing_the_pipe() {
        let host = hosted(|_| {}, &["c1"]).await;
        assert_eq!(
            called(&host, "context.bind", json!({})).await["bound"],
            true
        );
        let mut params = json!({
            "chat": "c1", "allowedAccounts": ["example:local"],
            "blocks": [
                {"text": "🦊".repeat(32_000)}, {"text": "я".repeat(32_000)},
                {"text": "\"".repeat(25_000)}, {"text": ""}
            ]
        });
        let remaining = 245_760 - serde_json::to_vec(&params).unwrap().len();
        params["blocks"][3]["text"] = json!("x".repeat(remaining));
        assert_eq!(serde_json::to_vec(&params).unwrap().len(), 245_760);
        assert_eq!(
            called(&host, "context.set", params.clone()).await["blocks"],
            4
        );
        let context = &host.manager.inner.context;
        let previous = context.prompt_block("c1", None).unwrap();
        params["blocks"][3]["text"] = json!("y".repeat(remaining + 1));
        let refused = called(&host, "context.set", params).await;
        assert_eq!(refused["error"]["code"], -32602);
        assert!(refused["error"]["message"]
            .as_str()
            .unwrap()
            .contains("245760"));
        assert_eq!(context.prompt_block("c1", None), Some(previous));
        assert_eq!(
            called(&host, "context.set", json!({"blocks": []})).await["blocks"],
            0
        );
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_pack_names_the_accounts_it_is_for_without_withholding_a_block() {
        let host = host();
        let manager = &host.manager;
        let file = package(host.root.path(), "1.0.0", 1);
        manager.install(&file, answer(true)).await.unwrap();
        manager.set_chat_enabled("echo", "c1", true).await.unwrap();
        let account = TurnAccount::resolve("grok-acp", None, &[]);
        host.chats
            .accounts
            .lock()
            .unwrap()
            .insert("c1".into(), account.clone());
        assert_eq!(
            called(&host, "context.bind", json!({})).await,
            json!({ "bound": true, "provider": "grok", "account": "default" })
        );
        // The pack holds one block every turn gets, and names the accounts
        // the operator allowed the rest for.
        let pack = |allowed: &[&str]| {
            json!({
                "blocks": [{ "label": "character", "text": "You are Nova." }],
                "allowedAccounts": allowed,
            })
        };
        let answered = |matched: bool| {
            json!({ "stored": true, "blocks": 1, "matchedCurrentAccount": matched,
                "currentProvider": "grok", "currentAccount": "default" })
        };
        let given = || {
            let block = manager
                .inner
                .context
                .prompt_block("c1", Some(&account))
                .unwrap();
            block["text"].as_str().unwrap().to_string()
        };
        // Another account is allowed: the answer says so, and the block that
        // names no account still reaches the chat's turns.
        for allowed in [&["claude:other"][..], &[]] {
            assert_eq!(
                called(&host, "context.set", pack(allowed)).await,
                answered(false),
                "{allowed:?}"
            );
            assert!(
                given().ends_with("[character]\nYou are Nova."),
                "{}",
                given()
            );
        }
        // The chat's account is among the allowed ones.
        for allowed in [&["claude:other", "grok:default"][..], &["Grok-ACP:Default"]] {
            assert_eq!(
                called(&host, "context.set", pack(allowed)).await,
                answered(true),
                "{allowed:?}"
            );
            assert!(
                given().ends_with("[character]\nYou are Nova."),
                "{}",
                given()
            );
        }
        // A block withheld from the chat's account is not made up for by the
        // pack naming that account.
        let withheld = json!({
            "blocks": [
                { "text": "You are Nova." },
                { "text": "The cat is Miso.", "allowedAccounts": ["claude:other"] },
            ],
            "allowedAccounts": ["grok:default"],
        });
        assert_eq!(
            called(&host, "context.set", withheld).await["matchedCurrentAccount"],
            false
        );
        // The next pack names no account: what the last one named is gone.
        assert_eq!(
            called(&host, "context.set", json!({ "blocks": [{ "text": "t" }] })).await,
            answered(true)
        );
        // The accounts of a pack are held to what those of a block are.
        let many: Vec<String> = (0..33).map(|n| format!("grok:a{n}")).collect();
        for accounts in [
            json!("grok:default"),
            json!([""]),
            json!(["a\nb"]),
            json!(many),
        ] {
            let pack = json!({ "blocks": [{ "text": "t" }], "allowedAccounts": accounts });
            let refused = called(&host, "context.set", pack).await;
            assert_eq!(refused["error"]["code"], -32602, "{accounts}: {refused}");
            let why = refused["error"]["message"].as_str().unwrap();
            assert!(why.contains("pack"), "{accounts}: {why}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn keeping_a_chat_answers_the_account_its_turns_run_on() {
        let host = host();
        let manager = &host.manager;
        let file = package(host.root.path(), "1.0.0", 1);
        manager.install(&file, answer(true)).await.unwrap();
        for chat in ["c1", "c2"] {
            manager.set_chat_enabled("echo", chat, true).await.unwrap();
        }
        let uuid = "5f0c1d0e-0000-4000-8000-000000000001";
        host.chats.accounts.lock().unwrap().insert(
            "c1".into(),
            TurnAccount::resolve(
                "claude-acp",
                Some(uuid),
                &["Personal", "operator@example.test"],
            ),
        );
        assert_eq!(
            called(&host, "context.bind", json!({})).await,
            json!({ "bound": true, "provider": "claude", "account": uuid })
        );
        let pack = |allowed: &[&str]| {
            json!({ "blocks": [
                { "text": "You are Otto." },
                { "text": "The cat is Miso.", "allowedAccounts": allowed },
            ] })
        };
        // Allowed the way the operator names it: the chat's account matches.
        for allowed in ["claude:operator@example.test", "Claude:Personal"] {
            assert_eq!(
                called(&host, "context.set", pack(&[allowed])).await,
                json!({ "stored": true, "blocks": 2, "matchedCurrentAccount": true,
                    "currentProvider": "claude", "currentAccount": uuid }),
                "{allowed}"
            );
        }
        // Another account is allowed: the plugin can say so at once. The
        // answer names the chat's account by its id, never by its email.
        for allowed in [&["claude:other@example.test", "codex:personal"][..], &[]] {
            assert_eq!(
                called(&host, "context.set", pack(allowed)).await,
                json!({ "stored": true, "blocks": 2, "matchedCurrentAccount": false,
                    "currentProvider": "claude", "currentAccount": uuid }),
                "{allowed:?}"
            );
        }
        // A pack that names no account is every account's.
        assert_eq!(
            called(&host, "context.set", json!({ "blocks": [{ "text": "t" }] })).await,
            json!({ "stored": true, "blocks": 1, "matchedCurrentAccount": true,
                "currentProvider": "claude", "currentAccount": uuid })
        );
        // A chat whose account is not known answers without one.
        assert_eq!(
            called_in(&host, "c2", "context.bind", json!({})).await,
            json!({ "bound": true })
        );
        assert_eq!(
            called_in(&host, "c2", "context.set", pack(&["claude:personal"])).await,
            json!({ "stored": true, "blocks": 2 })
        );
        assert_eq!(
            called(&host, "context.release", json!({})).await,
            json!({ "bound": false })
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_long_history_is_read_in_pages_and_an_answer_too_long_is_an_error() {
        let host = host();
        let manager = &host.manager;
        let file = package(host.root.path(), "1.0.0", 1);
        manager.install(&file, answer(true)).await.unwrap();

        // Long chats are read to their first turn, a page at a time.
        for (chat, turns) in [("long-50-6000", 50), ("long-200-6000", 200)] {
            manager.set_chat_enabled("echo", chat, true).await.unwrap();
            let (mut read, mut before) = (0, Value::Null);
            loop {
                let page = called_in(
                    &host,
                    chat,
                    "chat.turns",
                    json!({ "limit": 50, "before": before }),
                )
                .await;
                let got = page["turns"]
                    .as_array()
                    .unwrap_or_else(|| panic!("{chat}: {page}"));
                assert!(!got.is_empty(), "{chat}: {page}");
                assert!(page.to_string().len() <= 200 * 1024, "{chat}");
                read += got.len();
                before = got[0]["turn"].clone();
                if page["more"] != true {
                    break;
                }
            }
            assert_eq!(read, turns, "{chat}");
        }

        // One message that no line holds: each way to read it says so, and
        // the backend goes on.
        let chat = "long-1-270000";
        manager.set_chat_enabled("echo", chat, true).await.unwrap();
        // The message action that may read its message reads it and its turn.
        let read = manager
            .invoke_with("echo", "read", chat, Some("a-r1"), None, None, None)
            .await
            .unwrap();
        assert_eq!(read["read"]["error"]["code"], "too_long", "{read}");
        assert_eq!(read["turn"]["error"]["code"], "too_long", "{read}");
        let turns = called_in(&host, chat, "chat.turns", json!({})).await;
        assert_eq!(turns["error"]["code"], "too_long", "{turns}");
        // The page names the turn, so the turns before it can be asked for.
        assert_eq!(turns["error"]["turn"], "r1", "{turns}");
        assert_eq!(manager.get("echo").unwrap().status, PluginStatus::Enabled);
        let short = called_in(&host, "long-50-6000", "chat.turns", json!({ "limit": 1 })).await;
        assert_eq!(short["turns"].as_array().map(Vec::len), Some(1), "{short}");
        // It is the process that was started first: it still knows its calls.
        let seen = manager
            .invoke_with("echo", "seen", "long-50-6000", None, None, None, None)
            .await
            .unwrap();
        assert_eq!(seen["invoked"][0]["chat"], "long-50-6000", "{seen}");
        manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_plugin_dictates_reads_turns_notifies_and_sends_until_a_stop() {
        let host = host();
        let manager = &host.manager;
        let file = package(host.root.path(), "1.0.0", 1);
        let info = manager.install(&file, answer(true)).await.unwrap();

        // The manifest's own words for people, and a command's form.
        assert_eq!(info.name.as_deref(), Some("Echo Chamber"));
        assert_eq!(info.description.as_deref(), Some("Says it again."));
        let wire = serde_json::to_value(&info).unwrap();
        assert_eq!(wire["name"], "Echo Chamber");
        let form = info
            .contributions
            .commands
            .iter()
            .find(|command| command["id"] == "form")
            .unwrap();
        assert_eq!(
            form,
            &json!({
                "id": "form", "label": "Form", "group": "Setup now", "advanced": true,
                "fields": [
                    { "key": "name", "type": "string", "required": true, "label": "Name" },
                    { "key": "mood", "type": "select", "label": "mood",
                      "options": [{ "value": "calm", "label": "Calm" }] }],
            })
        );
        manager.set_chat_enabled("echo", "c1", true).await.unwrap();

        // A form's args are checked before the backend is asked.
        for args in [
            json!({}),
            json!({ "name": 7 }),
            json!({ "name": "Mira", "mood": "wild" }),
        ] {
            let refused = manager
                .invoke_with(
                    "echo",
                    "form",
                    "c1",
                    None,
                    args.as_object().cloned(),
                    None,
                    None,
                )
                .await;
            assert!(
                matches!(refused, Err(PluginError::Refused(_))),
                "{refused:?}"
            );
        }
        let args = json!({ "name": "Mira", "mood": "calm" });
        manager
            .invoke_with(
                "echo",
                "form",
                "c1",
                None,
                args.as_object().cloned(),
                None,
                None,
            )
            .await
            .unwrap();

        // The backend's own refusal reaches the operator as one safe line.
        let refused = manager.invoke_action("echo", "refuse", "c1", None).await;
        assert_eq!(
            refused,
            Err(PluginError::Refused(
                "No companion is bound. See [path]".into()
            ))
        );

        // Dictation: nothing is written while the box is not on screen.
        let dictated = json!({ "capture": "k1", "revision": null, "text": "Hello" });
        let closed = called(&host, "chat.setDraft", dictated.clone()).await;
        assert_eq!(closed["error"]["code"], "draft_not_open");
        host.drafts.operator_changed("c1", "main", "v1");
        let first = called(&host, "chat.setDraft", dictated).await;
        let revision = first["revision"].as_u64().unwrap();
        let second = called(
            &host,
            "chat.setDraft",
            json!({ "capture": "k1", "revision": revision, "text": "Hello there" }),
        )
        .await;
        let revision = second["revision"].as_u64().unwrap();
        // The operator typed: what was heard before is late.
        host.drafts.operator_changed("c1", "main", "v1");
        let late = called(
            &host,
            "chat.submitAsOperator",
            json!({ "capture": "k1", "revision": revision, "text": "Hello there" }),
        )
        .await;
        assert_eq!(late["error"]["code"], "stale_draft");
        let bad = called(
            &host,
            "chat.setDraft",
            json!({ "capture": "k1", "revision": "7", "text": "x" }),
        )
        .await;
        assert_eq!(bad["error"]["code"], protocol::INVALID_PARAMS, "{bad}");

        // Stored turns, bounded, newest last.
        let turns = called(&host, "chat.turns", json!({ "limit": 1 })).await;
        assert_eq!(turns["more"], true);
        assert_eq!(turns["turns"][0]["turn"], "r2");
        let turns = called(&host, "chat.turns", json!({ "before": "r2" })).await;
        assert_eq!(
            (&turns["turns"][0]["turn"], &turns["more"]),
            (&json!("r1"), &json!(false))
        );
        assert!(!turns.to_string().contains("secret reasoning"));
        let all = called(&host, "chat.turns", json!({})).await;
        assert_eq!(all["turns"].as_array().unwrap().len(), 2);
        let over = called(&host, "chat.turns", json!({ "limit": 51 })).await;
        assert_eq!(over["error"]["code"], protocol::INVALID_PARAMS, "{over}");

        // A notice is one bounded line.
        let shown = called(
            &host,
            "notify.show",
            json!({ "title": "Done", "text": "All\u{7} set\nnow", "tone": "error" }),
        )
        .await;
        assert_eq!(shown, json!({ "shown": true }));
        let long = called(&host, "notify.show", json!({ "text": "a".repeat(301) })).await;
        assert_eq!(long["error"]["code"], protocol::INVALID_PARAMS, "{long}");
        // No more than a handful at once: the next one is refused, and what
        // was refused is not shown.
        for _ in 1..MAX_NOTICES {
            let again = called(&host, "notify.show", json!({ "text": "Again" })).await;
            assert_eq!(again, json!({ "shown": true }));
        }
        let flood = called(&host, "notify.show", json!({ "text": "Once more" })).await;
        assert_eq!(flood["error"]["code"], "rate_limited", "{flood}");

        // A turn of the plugin's own, and none the app cannot run.
        let sent = called(&host, "chat.send", json!({ "text": "Good morning" })).await;
        assert_eq!(sent, json!({ "accepted": true }));
        let sealed = called(&host, "chat.send", json!({ "text": "x", "sealed": true })).await;
        assert!(
            sealed["error"]["message"]
                .as_str()
                .unwrap()
                .contains("sealed"),
            "{sealed}"
        );

        // After the operator's Stop the plugin starts nothing, in a process
        // started later as well. Dictation is the operator's and goes on.
        host.feed.turn_stopping("c1", "r2");
        let stopped = called(&host, "chat.send", json!({ "text": "And again" })).await;
        assert_eq!(stopped["error"]["code"], "stopped", "{stopped}");
        manager.restart("echo").await.unwrap();
        let stopped = called(&host, "chat.send", json!({ "text": "And again" })).await;
        assert_eq!(stopped["error"]["code"], "stopped", "{stopped}");
        let submitted = called(
            &host,
            "chat.submitAsOperator",
            json!({ "capture": "k2", "revision": null, "text": "Go on" }),
        )
        .await;
        assert!(submitted["revision"].is_u64(), "{submitted}");
        // The plugin's own turn, asked for before the Stop, starts only now.
        // It is not the operator going on: the Stop stands.
        host.feed.own_turn_started("c1", "p1");
        let stopped = called(&host, "chat.send", json!({ "text": "And again" })).await;
        assert_eq!(stopped["error"]["code"], "stopped", "{stopped}");
        // The operator's next turn starts: the plugin may send again.
        host.feed.turn_started("c1", "r3");
        let sent = called(&host, "chat.send", json!({ "text": "Welcome back" })).await;
        assert_eq!(sent, json!({ "accepted": true }));

        let sent: Vec<String> = host
            .chats
            .sent
            .lock()
            .unwrap()
            .iter()
            .map(|(chat, turn)| format!("{chat}:{}", turn.text))
            .collect();
        assert_eq!(sent, ["c1:Good morning", "c1:Welcome back"]);
        let shown = host.chats.shown.lock().unwrap().clone();
        let notices =
            |shown: &Shown| matches!(shown, Shown::Notice { text, .. } if text == "Again");
        assert_eq!(shown.iter().filter(|shown| notices(shown)).count(), 4);
        let shown: Vec<Shown> = shown.into_iter().filter(|shown| !notices(shown)).collect();
        assert_eq!(shown.len(), 4, "{shown:?}");
        assert!(matches!(&shown[0], Shown::Draft { chat, capture, text, .. }
            if chat == "c1" && capture == "k1" && text == "Hello"));
        assert!(matches!(&shown[1], Shown::Draft { text, .. } if text == "Hello there"));
        assert_eq!(
            shown[2],
            Shown::Notice {
                plugin: "echo".into(),
                name: Some("Echo Chamber".into()),
                title: Some("Done".into()),
                text: "All set now".into(),
                tone: "error",
                chat: Some("c1".into()),
            }
        );
        assert!(matches!(&shown[3], Shown::Submit { capture, text, .. }
            if capture == "k2" && text == "Go on"));
        manager.shutdown().await;
    }

    #[test]
    fn a_plugin_shows_a_handful_of_notices_in_a_window_and_no_more() {
        let start = Instant::now();
        let mut window = NoticeWindow::default();
        for shown in 0..MAX_NOTICES {
            assert!(window.admit(start + Duration::from_millis(shown as u64)));
        }
        // The window is full: nothing more, however often it is asked.
        let late = start + NOTICE_WINDOW - Duration::from_millis(1);
        assert!(!window.admit(late));
        assert!(!window.admit(late));
        // The first notice leaves the window: one more fits, and only one.
        assert!(window.admit(start + NOTICE_WINDOW));
        assert!(!window.admit(start + NOTICE_WINDOW));
        // Long after, the window is empty again.
        let later = start + NOTICE_WINDOW * 3;
        for _ in 0..MAX_NOTICES {
            assert!(window.admit(later));
        }
        assert!(!window.admit(later));
    }

    /// A Stop the operator pressed stands when a plugin's own turn starts
    /// after it, and ends with the operator's next turn. No backend runs.
    #[tokio::test]
    async fn only_an_operators_turn_ends_the_operators_stop() {
        let host = host();
        let inner = &host.manager.inner;
        let params = json!({ "text": "Good morning" });
        let params = params.as_object().unwrap();

        let rights = Arc::new(1);
        let permit = || super::super::permissions::DispatchPermit {
            call: unique(),
            deadline: Instant::now() + Duration::from_secs(60),
            epoch: Arc::downgrade(&rights),
            grant: Arc::downgrade(&rights),
        };
        // The plugin's turn is on its way to the window when Stop is pressed.
        assert!(inner
            .send_turn("echo", "c1", params, permit(), None)
            .is_ok());
        host.feed.turn_stopping("c1", "r1");
        assert!(inner.is_stopped("c1"));
        // It starts: the Stop stands, and the plugin starts nothing new.
        host.feed.own_turn_started("c1", "p1");
        assert!(inner.is_stopped("c1"));
        let refused = inner
            .send_turn("echo", "c1", params, permit(), None)
            .unwrap_err();
        assert_eq!(refused["data"]["code"], "stopped", "{refused}");
        // The operator's turn ends the Stop, whatever the plugin asked for.
        host.feed.turn_started("c1", "r2");
        assert!(!inner.is_stopped("c1"));

        // A turn the app did not take changes nothing about the next Stop.
        let sealed = json!({ "text": "x", "sealed": true });
        assert!(inner
            .send_turn("echo", "c1", sealed.as_object().unwrap(), permit(), None)
            .is_err());
        host.feed.turn_stopping("c1", "r2");
        host.feed.turn_started("c1", "r3");
        assert!(!inner.is_stopped("c1"));
        assert_eq!(host.chats.sent.lock().unwrap().len(), 1);
    }

    /// The race of the preparation window: a plugin's turn is accepted while
    /// the operator's own turn is still being prepared, the operator's turn
    /// starts and is stopped, and only then the plugin's turn gets through.
    /// It is asked about the Stop again where it would start, and starting
    /// it would not end the Stop either. A backend runs to hold the rights.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_plugins_turn_on_its_way_neither_starts_after_a_stop_nor_ends_it() {
        let host = host();
        let manager = &host.manager;
        let file = package(host.root.path(), "1.0.0", 1);
        manager.install(&file, answer(true)).await.unwrap();
        manager.set_chat_enabled("echo", "c1", true).await.unwrap();
        let inner = &manager.inner;

        // Accepted: nothing is stopped yet.
        let sent = called(&host, "chat.send", json!({ "text": "Good morning" })).await;
        assert_eq!(sent, json!({ "accepted": true }));
        // The operator's turn was prepared first: it starts, and is stopped.
        host.feed.turn_started("c1", "r1");
        host.feed.turn_stopping("c1", "r1");
        // Where the plugin's turn would start now, the host says no.
        assert!(host.feed.stopped("c1"));
        assert!(inner.is_stopped("c1"));
        // A turn of the plugin's that did start would not end the Stop: the
        // plugin still starts nothing.
        host.feed.own_turn_started("c1", "p1");
        assert!(inner.is_stopped("c1"), "a plugin's turn ended the Stop");
        let refused = called(&host, "chat.send", json!({ "text": "And again" })).await;
        assert_eq!(refused["error"]["code"], "stopped", "{refused}");

        // The operator goes on: the Stop is over at once, for the host and
        // for the plugin's rights, also with a plugin's turn started before.
        host.feed.turn_started("c1", "r2");
        assert!(!inner.is_stopped("c1"));
        let sent = called(&host, "chat.send", json!({ "text": "Welcome back" })).await;
        assert_eq!(sent, json!({ "accepted": true }));
        assert_eq!(host.chats.sent.lock().unwrap().len(), 2);
        manager.shutdown().await;
    }

    #[test]
    fn audit_native_10_regression() {
        let app = Version::new(1, 0, 0);
        let host = super::super::manifest::Host {
            app: &app,
            api: &API,
            contributions: &CONTRIBUTIONS,
        };
        for (wanted, agreed) in [
            ("^1.0", ApiVersion(1, 7)),
            ("^1.1", ApiVersion(1, 7)),
            ("^1.2", ApiVersion(1, 7)),
            ("^1.3", ApiVersion(1, 7)),
            ("^1.4", ApiVersion(1, 7)),
            ("^1.5", ApiVersion(1, 7)),
            ("^1.6", ApiVersion(1, 7)),
            ("^1.7", ApiVersion(1, 7)),
            ("~1.6", ApiVersion(1, 6)),
            ("~1.5", ApiVersion(1, 5)),
            ("~1.4", ApiVersion(1, 4)),
            ("~1.3", ApiVersion(1, 3)),
            ("~1.2", ApiVersion(1, 2)),
            ("~1.0", ApiVersion(1, 0)),
            ("~1.1", ApiVersion(1, 1)),
            ("=1.1.0", ApiVersion(1, 1)),
        ] {
            let manifest = json!({
                "id": "echo", "version": "1.0.0", "hostApi": wanted, "minApp": "1.0.0",
                "dataSchema": 1, "backend": { "kind": "node", "entry": "backend/main.js" },
                "permissions": if agreed == ApiVersion(1, 1) { vec!["chat.input"] } else { vec![] },
            });
            let read = Manifest::read(manifest.to_string().as_bytes(), None, host).unwrap();
            assert_eq!(read.api, agreed, "{wanted}");
            if agreed == ApiVersion(1, 1) {
                use super::super::permissions::Direction;
                let mut authority = Authority::new(&read, &read.permissions);
                let pipe = authority.attach();
                authority.serve(&pipe).unwrap();
                authority.enable_chat("c1");
                let params = json!({"chat":"c1"});
                for method in ["chat.setDraft", "chat.submitAsOperator"] {
                    let admission = authority
                        .admit(
                            &pipe,
                            Direction::ToHost,
                            method,
                            params.as_object().unwrap(),
                        )
                        .unwrap();
                    authority.confirm(&admission).unwrap();
                }
            }
            // Only one that takes nothing older is asked about its settings.
            let asked = read.oldest_api.includes(CHECKS_SINCE);
            assert_eq!(
                asked,
                matches!(
                    wanted,
                    "^1.4" | "^1.5" | "^1.6" | "^1.7" | "~1.6" | "~1.5" | "~1.4"
                ),
                "{wanted}"
            );
        }
        for method in [
            "settings.check",
            "chat.setDraft",
            "chat.submitAsOperator",
            "chat.turns",
            "notify.show",
            "chat.send",
        ] {
            assert!(READY.contains(&method), "{method}");
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn sidebar_item_sections_are_display_only_and_projected_for_1_5() {
        for wanted in ["^1.5", "~1.4"] {
            let host = hosted(|manifest| {
                manifest["hostApi"] = json!(wanted);
                let contributes = &mut manifest["contributes"];
                for member in ITEM_COMMANDS {
                    contributes[SIDEBAR_VIEW][0][member] = json!("form");
                }
                contributes[SIDEBAR_ITEM_SECTION] = json!([
                    {"id": "tab", "title": "Tab", "commands": ["form"], "detailCommand": "seen", "optional": true, "secret": 1},
                    {"id": "extra", "title": "Extra", "commands": ["args"], "optional": true}
                ]);
                contributes[COMMAND][6]["fields"][0]["multiline"] = json!(true);
            }, &[]).await;
            let wire = serde_json::to_value(host.manager.snapshot()).unwrap();
            let shown = &wire["plugins"][0]["contributions"];
            let current = wanted == "^1.5";
            for member in ITEM_COMMANDS {
                assert_eq!(
                    shown["sidebarViews"][0].get(member),
                    current.then_some(&json!("form"))
                );
            }
            assert_eq!(
                shown["commands"][6]["fields"][0].get("multiline"),
                current.then_some(&json!(true))
            );
            let expected = if current {
                json!([
                    {"id": "tab", "title": "Tab", "commands": ["form"], "detailCommand": "seen"},
                    {"id": "extra", "title": "Extra", "commands": ["args"]}
                ])
            } else {
                json!([])
            };
            assert_eq!(shown["sidebarItemSections"], expected);
            assert!(host.manager.inner.plugins()["echo"]
                .invoked("tab")
                .is_none());
            assert!(!READY.contains(&SIDEBAR_ITEM_SECTION));
            assert!(host.manager.inner.plugins()["echo"].checks_settings());
            host.manager.shutdown().await;
        }
    }

    /// Adds to a package what host API 1.7 brought.
    fn workbench(manifest: &mut Value) {
        manifest["hostApi"] = json!("^1.7");
        let contributes = &mut manifest["contributes"];
        for command in [
            json!({ "id": "keep", "label": "Keep", "hidden": true, "fields": [
                { "key": "item", "type": "string", "required": true }] }),
            json!({ "id": "look", "label": "Look", "inlineResult": true }),
            json!({ "id": "pick", "label": "Pick", "hidden": false, "fields": [
                { "key": "item", "type": "select", "optionsCommand": "args" }] }),
        ] {
            contributes[COMMAND].as_array_mut().unwrap().push(command);
        }
        contributes[COLLECTION] = json!([{ "id": "items", "optional": true, "label": "Items",
            "singularLabel": "item", "itemArg": "item", "listCommand": "args",
            "deleteCommand": "keep" }]);
        let page = &mut contributes[SETTINGS][0];
        page["groupOptions"] = json!({ "Pace": { "collapsible": true } });
        page["fields"][0]["group"] = json!("Pace");
        page["fields"][0]["control"] = json!("slider");
        page["fields"].as_array_mut().unwrap().push(json!({
            "key": "kept", "type": "select", "optionsCommand": "args", "allowEmpty": true,
            "saveCommand": "keep", "saveArgKey": "item", "manageCollectionId": "items" }));
        contributes[SIDEBAR_ITEM_SECTION] = json!([
            { "id": "bound", "title": "Bound", "optional": true,
              "binding": { "label": "Item", "optionsCommand": "args", "valueKey": "item",
                "saveCommand": "keep", "saveArgKey": "item" },
              "quickActions": [{ "command": "keep", "label": "New" }],
              "manageLink": { "label": "All", "collectionId": "items" } },
            { "id": "both", "title": "Both", "commands": ["pill"], "optional": true,
              "manageLink": { "label": "All" } },
        ]);
    }

    fn contributions_of(host: &Host) -> Value {
        let mut wire = serde_json::to_value(host.manager.snapshot()).unwrap();
        wire["plugins"][0]["contributions"].take()
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn what_1_7_brought_is_shown_as_it_was_declared() {
        let host = hosted(workbench, &[]).await;
        let shown = contributions_of(&host);
        assert_eq!(
            shown["collections"],
            json!([{ "id": "items", "label": "Items", "singularLabel": "item",
                "itemArg": "item", "listCommand": "args", "deleteCommand": "keep" }])
        );
        assert_eq!(
            shown["settingsGroups"],
            json!({ "Pace": { "collapsible": true } })
        );
        assert_eq!(shown["settings"][0]["control"], "slider");
        assert_eq!(
            shown["settings"][2],
            json!({ "key": "kept", "label": "kept", "type": "select", "optionsCommand": "args",
                "allowEmpty": true, "saveCommand": "keep", "saveArgKey": "item",
                "manageCollectionId": "items" })
        );
        assert_eq!(
            shown["sidebarItemSections"],
            json!([
                { "id": "bound", "title": "Bound", "commands": [],
                  "binding": { "label": "Item", "optionsCommand": "args", "valueKey": "item",
                    "saveCommand": "keep", "saveArgKey": "item" },
                  "quickActions": [{ "command": "keep", "label": "New" }],
                  "manageLink": { "label": "All", "collectionId": "items" } },
                { "id": "both", "title": "Both", "commands": ["pill"],
                  "manageLink": { "label": "All" } },
            ])
        );
        let command = |id: &str| {
            let commands = shown["commands"].as_array().unwrap();
            commands.iter().find(|known| known["id"] == id).unwrap()
        };
        assert_eq!(command("keep")["hidden"], true);
        assert_eq!(command("look")["inlineResult"], true);
        for id in ["look", "pick"] {
            assert!(command(id).get("hidden").is_none(), "{id}");
        }
        assert_eq!(command("pick")["fields"][0]["optionsCommand"], "args");
        // A collection is a page of the app, and no command runs it.
        assert!(host.manager.inner.plugins()["echo"]
            .invoked("items")
            .is_none());

        // The value is one the command answered, so its text is not checked.
        let pick = |item: Value| {
            let args = json!({ "item": item }).as_object().cloned();
            host.manager
                .invoke_with("echo", "pick", "", None, args, None, None)
        };
        pick(json!("any-id")).await.unwrap();
        for wrong in [json!("v".repeat(201)), json!(7), json!("")] {
            let refused = pick(wrong).await.unwrap_err();
            assert!(refused.to_string().contains("does not fit"), "{refused}");
        }
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_older_agreement_shows_nothing_1_7_brought() {
        let host = hosted(
            |manifest| {
                workbench(manifest);
                manifest["hostApi"] = json!("~1.6");
                let contributes = &mut manifest["contributes"];
                // Without a command 1.6 has nothing to show in a section.
                contributes[SIDEBAR_ITEM_SECTION]
                    .as_array_mut()
                    .unwrap()
                    .remove(0);
            },
            &[],
        )
        .await;
        let shown = contributions_of(&host);
        assert_eq!(shown["collections"], json!([]));
        assert_eq!(shown["settingsGroups"], json!({}));
        // A select nobody can give options to is left out, not shown broken.
        let keys: Vec<_> = shown["settings"]
            .as_array()
            .unwrap()
            .iter()
            .map(|field| field["key"].as_str().unwrap())
            .collect();
        assert_eq!(keys, ["speed", "voice"]);
        assert!(shown["settings"][0].get("control").is_none());
        assert_eq!(
            shown["sidebarItemSections"],
            json!([{ "id": "both", "title": "Both", "commands": ["pill"] }])
        );
        for command in shown["commands"].as_array().unwrap() {
            assert!(command.get("hidden").is_none(), "{command}");
            assert!(command.get("inlineResult").is_none(), "{command}");
        }
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_setting_its_command_keeps_is_in_no_settings_file() {
        let host = hosted(workbench, &[]).await;
        let manager = &host.manager;
        let refused = manager.set_setting("echo", "kept", json!("a")).await;
        assert_eq!(refused, refusal(COMMAND_BACKED));
        // Neither is it stored when the plugin does not run.
        manager.set_enabled("echo", false).await.unwrap();
        let refused = manager.set_setting("echo", "kept", json!("")).await;
        assert_eq!(refused, refusal(COMMAND_BACKED));
        manager.set_enabled("echo", true).await.unwrap();

        // One beside it is stored as ever, and alone.
        let info = manager
            .set_setting("echo", "voice", json!("sol"))
            .await
            .unwrap();
        let expected = json!({ "speed": 1, "voice": "sol" });
        assert_eq!(Value::Object(info.settings_values), expected);
        let file = data_of(&host).await.join(SETTINGS_FILE);
        let stored: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(stored, json!({ "voice": "sol" }));

        // A value an older package left there reaches neither side.
        std::fs::write(&file, r#"{"voice":"sol","kept":"old"}"#).unwrap();
        let info = manager.restart("echo").await.unwrap();
        assert_eq!(Value::Object(info.settings_values), expected);
        manager.set_chat_enabled("echo", "c1", true).await.unwrap();
        assert_eq!(seen(&host).await["hello"]["settings"], expected);
        manager.shutdown().await;
    }

    /// Adds to a package what host API 1.3 brought: `run` starts and stops,
    /// `hold` answers only when `release` says so, `mine` is for chats that
    /// are on, and `ask` needs a chat by a rule.
    fn starts_and_stops(manifest: &mut Value) {
        manifest["hostApi"] = json!("^1.3");
        let actions = &mut manifest["contributes"]["message.action"];
        for (id, more) in [
            ("run", json!({ "readsMessage": true })),
            ("hold", json!({ "readsMessage": true })),
            ("mine", json!({ "requiresChatOn": true })),
        ] {
            let mut action = json!({ "id": id, "label": "Go", "icon": "volume",
                "activeLabel": "Stop it", "activeIcon": "stop", "roles": ["assistant"] });
            let members = more.as_object().unwrap().clone();
            action.as_object_mut().unwrap().extend(members);
            actions.as_array_mut().unwrap().push(action);
        }
        let commands = &mut manifest["contributes"]["command"];
        for command in [
            json!({ "id": "release", "label": "Release" }),
            json!({ "id": "always", "label": "Always", "requiresChatOn": true }),
            json!({ "id": "ask", "label": "Ask", "requiresChatOn": { "key": "to", "is": "here" },
                "fields": [{ "key": "to", "type": "select", "default": "here",
                    "options": [{ "value": "here", "label": "Here" },
                        { "value": "rest", "label": "Rest" }] }] }),
        ] {
            commands.as_array_mut().unwrap().push(command);
        }
    }

    /// A host with `echo` installed and switched on for the chats `on`.
    async fn hosted(edit: impl FnOnce(&mut Value), on: &[&str]) -> Host {
        let host = host();
        let file = package_with(host.root.path(), "1.0.0", 1, edit);
        host.manager.install(&file, answer(true)).await.unwrap();
        for chat in on {
            host.manager
                .set_chat_enabled("echo", chat, true)
                .await
                .unwrap();
        }
        host
    }

    type Told = Result<Value, PluginError>;

    async fn start(host: &Host, action: &str, chat: &str, message: &str) -> Told {
        host.manager
            .invoke_with("echo", action, chat, Some(message), None, Some(true), None)
            .await
    }

    async fn stop(host: &Host, action: &str, chat: &str, message: &str, run: u64) -> Told {
        host.manager
            .invoke_with(
                "echo",
                action,
                chat,
                Some(message),
                None,
                Some(false),
                Some(run),
            )
            .await
    }

    /// What the host answers the backend's call, whatever chat it names. The
    /// command that makes the backend call runs in no chat.
    async fn plugin_calls(host: &Host, method: &str, params: Value) -> Value {
        let args = json!({ "method": method, "params": params });
        host.manager
            .invoke_with(
                "echo",
                "call",
                "",
                None,
                args.as_object().cloned(),
                None,
                None,
            )
            .await
            .unwrap()
    }

    /// The backend's word about the run `run` of `action`.
    async fn says(host: &Host, action: &str, chat: &str, message: &str, more: Value) -> Value {
        let mut params = json!({ "contribution": action, "chat": chat, "message": message });
        let more = more.as_object().unwrap().clone();
        params.as_object_mut().unwrap().extend(more);
        plugin_calls(host, "ui.setState", params).await
    }

    /// What the backend heard, without the commands that make it act.
    async fn heard(host: &Host) -> Vec<Value> {
        let seen = host
            .manager
            .invoke_with("echo", "seen", "", None, None, None, None)
            .await
            .unwrap();
        let acts = |call: &&Value| call["command"] != "call" && call["command"] != "switch";
        let invoked = seen["invoked"].as_array().unwrap();
        invoked.iter().filter(acts).cloned().collect()
    }

    async fn revoked(host: &Host) -> Value {
        host.manager
            .invoke_with("echo", "seen", "", None, None, None, None)
            .await
            .unwrap()["revoked"]
            .clone()
    }

    /// The number the backend was last told for `action`.
    async fn told_run(host: &Host, action: &str) -> u64 {
        for _ in 0..200 {
            let heard = heard(host).await;
            let last = heard.iter().rev().find(|call| call["command"] == action);
            if let Some(run) = last.and_then(|call| call["generation"].as_u64()) {
                return run;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("the backend was not told of {action}");
    }

    fn states(host: &Host) -> Vec<PluginActiveMessageAction> {
        host.manager.snapshot().message_action_states
    }

    fn code(answer: &Value) -> &Value {
        &answer["error"]["code"]
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn one_button_starts_and_stops_in_a_chat_the_plugin_is_not_on_for() {
        let host = hosted(starts_and_stops, &[]).await;
        assert_eq!(start(&host, "run", "c9", "a-r1").await, Ok(Value::Null));
        let run = told_run(&host, "run").await;
        let begun = json!({ "command": "run", "chat": "c9", "message": "a-r1", "on": true,
            "generation": run });
        assert_eq!(heard(&host).await, std::slice::from_ref(&begun));
        assert!(states(&host).is_empty(), "nothing is shown before it runs");

        // The message is read once, with the number and not without it.
        let read = json!({ "chat": "c9", "message": "a-r1" });
        let without = plugin_calls(&host, "chat.readMessage", read.clone()).await;
        assert_eq!(code(&without), "chat_not_enabled");
        let mut numbered = read;
        numbered["generation"] = run.into();
        let text = plugin_calls(&host, "chat.readMessage", numbered.clone()).await;
        assert_eq!(text["text"], "the answer");
        let again = plugin_calls(&host, "chat.readMessage", numbered).await;
        assert_eq!(code(&again), "chat_not_enabled");

        // The plugin says that it runs: the app shows the run to stop.
        let active = json!({ "active": true, "generation": run });
        let before = host.changes.load(Ordering::SeqCst);
        assert_eq!(
            says(&host, "run", "c9", "a-r1", active.clone()).await,
            Value::Null
        );
        assert_eq!(host.changes.load(Ordering::SeqCst), before + 1);
        assert_eq!(
            serde_json::to_value(host.manager.snapshot()).unwrap()["messageActionStates"],
            json!([{ "pluginId": "echo", "actionId": "run", "sessionId": "c9",
                "messageId": "a-r1", "generation": run, "active": true }])
        );
        // Saying it again changes nothing, and nothing is sent.
        assert_eq!(says(&host, "run", "c9", "a-r1", active).await, Value::Null);
        assert_eq!(host.changes.load(Ordering::SeqCst), before + 1);

        assert_eq!(stop(&host, "run", "c9", "a-r1", run).await, Ok(Value::Null));
        let mut ended = begun.clone();
        ended["on"] = false.into();
        assert_eq!(heard(&host).await, [begun, ended]);
        // The plugin never said that it ended. The stop did.
        assert!(states(&host).is_empty());
        // The click opened nothing else in the chat.
        assert!(host.manager.snapshot().chat_enabled.is_empty());
        for (method, params) in [
            ("chat.subscribe", json!({})),
            ("chat.turns", json!({})),
            ("chat.send", json!({ "text": "Hello" })),
            ("context.bind", json!({})),
            (
                "ui.setState",
                json!({ "contribution": "speaking", "message": "a-r1" }),
            ),
        ] {
            start(&host, "run", "c9", "a-r1").await.unwrap();
            let mut params = params;
            params["chat"] = json!("c9");
            let refused = plugin_calls(&host, method, params).await;
            assert_eq!(code(&refused), "chat_not_enabled", "{method}");
        }
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_stop_ends_the_run_its_button_showed_and_no_other() {
        let host = hosted(starts_and_stops, &[]).await;
        let running = |run: u64| json!({ "active": true, "generation": run });
        start(&host, "run", "c9", "a-r1").await.unwrap();
        let first = told_run(&host, "run").await;
        says(&host, "run", "c9", "a-r1", running(first)).await;
        says(
            &host,
            "run",
            "c9",
            "a-r1",
            json!({ "active": false, "generation": first }),
        )
        .await;
        assert!(states(&host).is_empty());
        // Ended: a click that comes now stops nothing and is no error.
        let calls = heard(&host).await.len();
        assert_eq!(
            stop(&host, "run", "c9", "a-r1", first).await,
            Ok(Value::Null)
        );
        start(&host, "run", "c9", "a-r1").await.unwrap();
        let second = told_run(&host, "run").await;
        assert!(second > first);
        says(&host, "run", "c9", "a-r1", running(second)).await;
        let shown = states(&host);
        assert_eq!(shown[0].generation, second);

        for (what, action, chat, message, run) in [
            ("the run before", "run", "c9", "a-r1", first),
            ("a number never given out", "run", "c9", "a-r1", u64::MAX),
            ("another message", "run", "c9", "a-r2", second),
            ("another chat", "run", "c8", "a-r1", second),
            ("another action", "hold", "c9", "a-r1", second),
        ] {
            let stopped = stop(&host, action, chat, message, run).await;
            assert_eq!(stopped, Ok(Value::Null), "{what}");
        }
        assert_eq!(heard(&host).await.len(), calls + 1, "a stale stop was sent");
        assert_eq!(states(&host), shown);
        // Another plugin has no such run either: its rights are its own.
        let other = package_with(host.root.path(), "1.0.0", 1, |manifest| {
            starts_and_stops(manifest);
            manifest["id"] = json!("other");
        });
        host.manager.install(&other, answer(true)).await.unwrap();
        let elsewhere = host
            .manager
            .invoke_with(
                "other",
                "run",
                "c9",
                Some("a-r1"),
                None,
                Some(false),
                Some(second),
            )
            .await;
        assert_eq!(elsewhere, Ok(Value::Null));
        assert_eq!(states(&host), shown);

        assert_eq!(
            stop(&host, "run", "c9", "a-r1", second).await,
            Ok(Value::Null)
        );
        assert_eq!(
            heard(&host).await.last(),
            Some(
                &json!({ "command": "run", "chat": "c9", "message": "a-r1", "on": false,
                    "generation": second })
            )
        );
        assert!(states(&host).is_empty());
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_start_names_no_run_and_a_stop_names_one() {
        let host = hosted(starts_and_stops, &["c1"]).await;
        for (action, message, on, run) in [
            ("run", Some("a-r1"), Some(false), None),
            ("run", Some("a-r1"), Some(true), Some(1)),
            ("run", Some("a-r1"), None, Some(1)),
            ("peek", Some("a-r1"), Some(true), None),
            ("peek", Some("a-r1"), Some(false), None),
            ("peek", Some("a-r1"), None, Some(1)),
            ("args", None, Some(true), None),
            ("args", None, None, Some(1)),
            ("switch", None, Some(true), None),
            // A message action names a message of a sane length.
            ("run", None, Some(true), None),
            ("run", Some(""), Some(true), None),
            ("peek", None, None, None),
        ] {
            let refused = host
                .manager
                .invoke_with("echo", action, "c1", message, None, on, run)
                .await;
            assert!(
                matches!(refused, Err(PluginError::Refused(_))),
                "{action} {on:?} {run:?}: {refused:?}"
            );
        }
        let long = "m".repeat(129);
        assert!(start(&host, "run", "c1", &long).await.is_err());
        assert!(start(&host, "run", "", "a-r1").await.is_err());
        assert_eq!(heard(&host).await, [] as [Value; 0]);
        // Left out, `on` is a start.
        host.manager
            .invoke_action("echo", "run", "c1", Some("a-r1"))
            .await
            .unwrap();
        assert_eq!(heard(&host).await[0]["on"], true);
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_legacy_action_runs_as_before_and_reads_once_in_any_chat() {
        for wanted in ["^1.0", "~1.2"] {
            // Before 1.3 the new members mean nothing, so `run` is legacy too.
            let older = |manifest: &mut Value| {
                starts_and_stops(manifest);
                manifest["hostApi"] = json!(wanted);
                if wanted == "^1.0" {
                    let actions = &mut manifest["contributes"]["message.action"];
                    for action in actions.as_array_mut().unwrap() {
                        for member in ["activeLabel", "activeIcon", "requiresChatOn"] {
                            action.as_object_mut().unwrap().remove(member);
                        }
                    }
                }
            };
            let host = hosted(older, &[]).await;
            let shown = host.manager.get("echo").unwrap().contributions;
            let shown = serde_json::to_string(&shown.message_actions).unwrap();
            assert!(!shown.contains("active"), "{wanted}: {shown}");
            let click = || {
                host.manager
                    .invoke_action("echo", "run", "c9", Some("a-r1"))
            };
            click().await.unwrap();
            click().await.unwrap();
            let bare = json!({ "command": "run", "chat": "c9", "message": "a-r1" });
            assert_eq!(heard(&host).await, [bare.clone(), bare], "{wanted}");
            let read = json!({ "chat": "c9", "message": "a-r1" });
            let mut numbered = read.clone();
            numbered["generation"] = json!(1);
            let refused = plugin_calls(&host, "chat.readMessage", numbered).await;
            assert_eq!(code(&refused), "chat_not_enabled", "{wanted}");
            // No state, whatever it names.
            for more in [
                json!({ "active": true }),
                json!({ "active": true, "generation": 1 }),
            ] {
                let refused = says(&host, "run", "c9", "a-r1", more).await;
                assert_eq!(code(&refused), "invalid_params", "{wanted}: {refused}");
            }
            let text = plugin_calls(&host, "chat.readMessage", read.clone()).await;
            assert_eq!(text["text"], "the answer", "{wanted}");
            let again = plugin_calls(&host, "chat.readMessage", read).await;
            assert_eq!(code(&again), "chat_not_enabled", "{wanted}");
            // In a chat that is on it is refused as it always was.
            host.manager
                .set_chat_enabled("echo", "c1", true)
                .await
                .unwrap();
            let refused = says(&host, "run", "c1", "a-r1", json!({ "active": true })).await;
            assert_eq!(code(&refused), protocol::INVALID_PARAMS, "{refused}");
            assert!(states(&host).is_empty());
            host.manager.shutdown().await;
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_chat_is_asked_about_at_every_click_and_loses_its_rights_with_its_place() {
        let host = hosted(starts_and_stops, &["c1"]).await;
        let asked = || std::mem::take(&mut *host.chats.asked.lock().unwrap());
        asked();
        for chat in ["c1", "c9"] {
            start(&host, "run", chat, "a-r1").await.unwrap();
            let run = told_run(&host, "run").await;
            let active = json!({ "active": true, "generation": run });
            says(&host, "run", chat, "a-r1", active).await;
            stop(&host, "run", chat, "a-r1", run).await.unwrap();
            host.manager
                .invoke_action("echo", "peek", chat, Some("a-r1"))
                .await
                .unwrap();
            // Start, stop and the legacy action. `peek` reads and is refused
            // before the chat is asked about again.
            assert_eq!(asked(), [chat; 3], "{chat}");
        }

        for (reason, chat) in [
            ("hidden", "c1"),
            ("a benchmark's", "c8"),
            ("a task's", "c9"),
        ] {
            start(&host, "run", chat, "a-r1").await.unwrap();
            let run = told_run(&host, "run").await;
            let active = json!({ "active": true, "generation": run });
            says(&host, "run", chat, "a-r1", active.clone()).await;
            assert_eq!(states(&host).len(), 1);
            let calls = heard(&host).await.len();
            let close = |why: Ineligible| {
                let mut closed = host.chats.closed.lock().unwrap();
                closed.insert(chat.to_string(), why);
            };
            // The store could not tell: refused, and nothing is lost.
            close(Ineligible::Unknown("The database is locked".into()));
            for told in [
                start(&host, "run", chat, "a-r1").await,
                stop(&host, "run", chat, "a-r1", run).await,
            ] {
                assert_eq!(
                    told,
                    Err(PluginError::Refused("The database is locked".into()))
                );
            }
            assert_eq!(states(&host).len(), 1, "a database error took a right");
            let before = revoked(&host).await.as_array().unwrap().len();

            close(Ineligible::Chat(reason.into()));
            let refused = stop(&host, "run", chat, "a-r1", run).await;
            assert_eq!(refused, Err(PluginError::Refused(reason.into())));
            assert!(states(&host).is_empty(), "{reason}");
            let after = revoked(&host).await;
            let after = after.as_array().unwrap();
            assert_eq!(after.len(), before + 1, "{reason}");
            assert_eq!(after.last(), Some(&json!({ "chat": chat })));
            for told in [
                start(&host, "run", chat, "a-r1").await,
                host.manager
                    .invoke_action("echo", "peek", chat, Some("a-r1"))
                    .await
                    .map(|()| Value::Null),
            ] {
                assert_eq!(told, Err(PluginError::Refused(reason.into())));
            }
            let late = says(&host, "run", chat, "a-r1", active).await;
            assert_eq!(code(&late), "chat_not_enabled");
            assert_eq!(heard(&host).await.len(), calls, "{reason}");
            assert!(!host.manager.snapshot().chat_enabled.contains_key(chat));
        }
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_chat_that_became_a_tasks_after_the_click_is_not_read() {
        let host = hosted(starts_and_stops, &[]).await;
        for (action, chat) in [("run", "c8"), ("read", "c9")] {
            let mut read = json!({ "chat": chat, "message": "a-r1" });
            if action == "run" {
                start(&host, action, chat, "a-r1").await.unwrap();
                read["generation"] = told_run(&host, action).await.into();
            } else {
                // This one reads by itself while its call is open. A second
                // click renews the read, and only the click.
                let authority = host.manager.inner.authority(&parse("echo").unwrap());
                let on = ActionOn {
                    chat: chat.into(),
                    message: "a-r1".into(),
                    action: action.into(),
                };
                authority.unwrap().lock().await.start_use(on, false, true);
            }
            let owned = Ineligible::Chat("A task owns this chat".into());
            host.chats.closed.lock().unwrap().insert(chat.into(), owned);
            let refused = plugin_calls(&host, "chat.readMessage", read).await;
            assert_eq!(code(&refused), "chat_not_enabled", "{action}: {refused}");
        }
        let loaded = host.chats.loaded.lock().unwrap().clone();
        assert_eq!(loaded, [] as [String; 0], "a task's text was loaded");
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_run_the_plugin_starts_is_shown_once_it_knows_the_number() {
        let host = hosted(starts_and_stops, &["c1"]).await;
        host.sent.lock().unwrap().clear();
        let started = says(&host, "run", "c1", "a-r1", json!({ "active": true })).await;
        let run = started["generation"].as_u64().unwrap();
        assert_eq!(started, json!({ "generation": run }));
        // The backend has the answer by now, so the run is shown, or will be
        // this moment: with the number of the answer.
        for _ in 0..200 {
            if !states(&host).is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(states(&host)[0].generation, run);
        let sent = host.sent.lock().unwrap().clone();
        let with_it = sent
            .iter()
            .filter(|sent| !sent.message_action_states.is_empty());
        assert_eq!(with_it.count(), 1);
        // A second one of the same message is refused and shows nothing new.
        let refused = says(&host, "run", "c1", "a-r1", json!({ "active": true })).await;
        assert_eq!(code(&refused), "message_not_granted");
        assert_eq!(states(&host).len(), 1);
        // The stop names what the plugin was told, after it was told.
        stop(&host, "run", "c1", "a-r1", run).await.unwrap();
        assert_eq!(
            heard(&host).await,
            [
                json!({ "command": "run", "chat": "c1", "message": "a-r1", "on": false,
                "generation": run })
            ]
        );
        // It has to be on for the chat, and an end names its run.
        let off = says(&host, "run", "c9", "a-r1", json!({ "active": true })).await;
        assert_eq!(code(&off), "chat_not_enabled");
        let end = says(&host, "run", "c1", "a-r1", json!({ "active": false })).await;
        assert_eq!(code(&end), protocol::INVALID_PARAMS);
        assert!(states(&host).is_empty());
        host.manager.shutdown().await;
    }

    /// The three steps of a run the plugin starts, taken one by one: the
    /// effect, a change elsewhere, and the answer written.
    #[tokio::test(flavor = "multi_thread")]
    async fn no_state_sent_before_the_answer_shows_the_plugins_own_run() {
        let host = hosted(starts_and_stops, &["c1"]).await;
        let inner = host.manager.inner.clone();
        let id = parse("echo").unwrap();
        let authority = inner.authority(&id).unwrap();
        let service = Served {
            inner: inner.clone(),
            plugin: id.clone(),
            orders: inner.plugins()["echo"]
                .backend
                .as_ref()
                .unwrap()
                .orders
                .clone(),
        };
        let own = |message: &str| {
            json!({ "contribution": "run", "chat": "c1", "message": message, "active": true })
                .as_object()
                .cloned()
                .unwrap()
        };
        let shown = || states(&host).len();
        {
            let held = authority.lock().await;
            let answer = service
                .apply(&held, "ui.setState", own("m1"), Value::Null)
                .unwrap();
            let run = answer["generation"].as_u64().unwrap();
            inner.emit();
            assert_eq!(shown(), 0, "the run was shown before the answer");
            service.answered(&held);
            assert_eq!(shown(), 1);
            assert_eq!(states(&host)[0].generation, run);
            let last = host.sent.lock().unwrap().last().cloned().unwrap();
            assert_eq!(last.message_action_states[0].generation, run);
            // Nothing is told twice.
            let sent = host.changes.load(Ordering::SeqCst);
            service.answered(&held);
            assert_eq!(host.changes.load(Ordering::SeqCst), sent);
        }
        // One that is over before the plugin knows its number is not shown.
        {
            let held = authority.lock().await;
            service
                .apply(&held, "ui.setState", own("m2"), Value::Null)
                .unwrap();
        }
        let turn = inner.plugins()[&id.to_string()].turn;
        let grant = authority.lock().await.grant("c1");
        inner.revoke(&id, &authority, "c1", turn, grant).await;
        service.answered(&*authority.lock().await);
        assert_eq!(shown(), 0);
        // Nor is one a click on the same message replaced.
        authority.lock().await.enable_chat("c1");
        let mut held = authority.lock().await;
        service
            .apply(&held, "ui.setState", own("m3"), Value::Null)
            .unwrap();
        let on = ActionOn {
            chat: "c1".into(),
            message: "m3".into(),
            action: "run".into(),
        };
        held.start_use(on, true, true);
        service.answered(&held);
        assert_eq!(shown(), 0);
        drop(held);
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_run_leaves_no_stop_behind_however_it_ends() {
        let host = hosted(
            |manifest| {
                starts_and_stops(manifest);
                manifest["name"] = json!("Stubborn");
            },
            &[],
        )
        .await;
        let running = |run: u64| json!({ "active": true, "generation": run });
        // Stop works while the start is unanswered.
        let manager = host.manager.clone();
        let opened = tokio::spawn(async move {
            manager
                .invoke_with("echo", "hold", "c9", Some("a-r1"), None, Some(true), None)
                .await
        });
        let run = told_run(&host, "hold").await;
        says(&host, "hold", "c9", "a-r1", running(run)).await;
        assert_eq!(states(&host)[0].generation, run);
        let manager = host.manager.clone();
        let stopping = tokio::spawn(async move {
            manager
                .invoke_with(
                    "echo",
                    "hold",
                    "c9",
                    Some("a-r1"),
                    None,
                    Some(false),
                    Some(run),
                )
                .await
        });
        while heard(&host).await.len() < 2 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let release = |args: Value| {
            let manager = host.manager.clone();
            async move {
                let args = args.as_object().cloned();
                manager
                    .invoke_with("echo", "release", "", None, args, None, None)
                    .await
                    .unwrap()
            }
        };
        release(json!({})).await;
        assert_eq!(opened.await.unwrap(), Ok(Value::Null));
        assert_eq!(stopping.await.unwrap(), Ok(Value::Null));
        assert!(states(&host).is_empty());

        // A stop the plugin refuses leaves the run and its button.
        start(&host, "run", "c9", "a-r1").await.unwrap();
        let run = told_run(&host, "run").await;
        says(&host, "run", "c9", "a-r1", running(run)).await;
        assert_eq!(
            stop(&host, "run", "c9", "a-r1", run).await,
            Err(PluginError::Refused("Not now".into()))
        );
        assert_eq!(states(&host)[0].generation, run);

        // A start that fails after the plugin said it runs.
        let manager = host.manager.clone();
        let opened = tokio::spawn(async move {
            manager
                .invoke_with("echo", "hold", "c8", Some("a-r1"), None, Some(true), None)
                .await
        });
        while heard(&host).await.last().unwrap()["chat"] != "c8" {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let run = told_run(&host, "hold").await;
        says(&host, "hold", "c8", "a-r1", running(run)).await;
        assert_eq!(states(&host).len(), 2);
        release(json!({ "error": "No engine" })).await;
        assert_eq!(
            opened.await.unwrap(),
            Err(PluginError::Refused("No engine".into()))
        );
        assert_eq!(states(&host).len(), 1);
        let late = says(&host, "hold", "c8", "a-r1", running(run)).await;
        assert_eq!(code(&late), "chat_not_enabled");
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_start_nobody_answers_in_time_leaves_no_run() {
        let host = hosted(starts_and_stops, &[]).await;
        let manager = host.manager.clone();
        let opened = tokio::spawn(async move {
            manager
                .invoke_with("echo", "hold", "c9", Some("a-r1"), None, Some(true), None)
                .await
        });
        let run = told_run(&host, "hold").await;
        let active = json!({ "active": true, "generation": run });
        says(&host, "hold", "c9", "a-r1", active.clone()).await;
        assert_eq!(states(&host).len(), 1);
        assert!(!opened.is_finished());
        assert!(matches!(opened.await.unwrap(), Err(PluginError::Failed(_))));
        assert!(states(&host).is_empty());
        // The plugin is still there, and too late.
        let late = says(&host, "hold", "c9", "a-r1", active).await;
        assert_eq!(code(&late), "chat_not_enabled");
        let args = Some(Map::new());
        host.manager
            .invoke_with("echo", "release", "", None, args, None, None)
            .await
            .unwrap();
        assert!(states(&host).is_empty());
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_backend_that_goes_away_leaves_no_run() {
        let host = hosted(starts_and_stops, &[]).await;
        let manager = host.manager.clone();
        let opened = tokio::spawn(async move {
            manager
                .invoke_with("echo", "hold", "c9", Some("a-r1"), None, Some(true), None)
                .await
        });
        let run = told_run(&host, "hold").await;
        let active = json!({ "active": true, "generation": run });
        says(&host, "hold", "c9", "a-r1", active).await;
        assert_eq!(states(&host).len(), 1);
        let gone = host.manager.invoke_action("echo", "crash", "", None).await;
        assert!(gone.is_err());
        assert!(matches!(opened.await.unwrap(), Err(PluginError::Failed(_))));
        assert!(states(&host).is_empty());
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn what_a_plugin_shows_of_its_runs_is_bounded_and_goes_with_it() {
        let host = hosted(starts_and_stops, &["c1"]).await;
        let own = json!({ "active": true });
        for n in 0..MAX_ACTION_STATES {
            let told = says(&host, "run", "c1", &format!("m{n}"), own.clone()).await;
            assert!(told["generation"].is_u64(), "{n}: {told}");
        }
        let told = says(&host, "run", "c1", "m-more", own.clone()).await;
        assert!(told["error"]["code"].is_i64(), "{told}");
        // The two calls after an own start give the host time to show it.
        heard(&host).await;
        assert_eq!(states(&host).len(), MAX_ACTION_STATES);
        // One fails: its reason is one safe line, and the next run may take
        // its place.
        let failing = states(&host)[4].clone();
        let failed = json!({ "active": false, "generation": failing.generation,
            "tone": "error", "text": "It stopped.\nSee C:\\Users\\mira\\log.txt" });
        assert_eq!(
            says(&host, "run", "c1", &failing.message_id, failed).await,
            Value::Null
        );
        let error = states(&host)[4].clone();
        assert_eq!(
            (error.active, error.error.as_deref()),
            (false, Some("It stopped. See [path]"))
        );
        let told = says(&host, "run", "c1", "m-more", own.clone()).await;
        assert!(told["generation"].is_u64(), "{told}");
        heard(&host).await;
        assert_eq!(states(&host).len(), MAX_ACTION_STATES);
        assert!(states(&host).iter().all(|shown| shown.active));

        // A new click clears the error of its message.
        let run = states(&host)[0].generation;
        let failed = |run: u64| json!({ "active": false, "generation": run, "tone": "error", "text": "It stopped" });
        says(&host, "run", "c1", "m0", failed(run)).await;
        assert_eq!(states(&host)[0].error.as_deref(), Some("It stopped"));
        start(&host, "run", "c1", "m0").await.unwrap();
        assert!(states(&host).iter().all(|shown| shown.active));
        // Words that do not go together are no state.
        let run = told_run(&host, "run").await;
        for wrong in [
            json!({ "generation": run }),
            json!({ "generation": run, "active": "yes" }),
            json!({ "generation": run, "active": true, "tone": "error", "text": "x" }),
            json!({ "generation": run, "active": false, "text": "x" }),
            json!({ "generation": run, "active": false, "tone": "error" }),
            json!({ "generation": run, "active": false, "tone": "neutral", "text": "x" }),
            json!({ "generation": run, "active": false, "tone": "error", "text": "\n " }),
        ] {
            let refused = says(&host, "run", "c1", "m0", wrong.clone()).await;
            assert_eq!(code(&refused), protocol::INVALID_PARAMS, "{wrong}");
        }

        // They go with the switch, a stop, a crash and an uninstall.
        let manager = &host.manager;
        manager.set_chat_enabled("echo", "c1", false).await.unwrap();
        assert!(states(&host).is_empty());
        let again = || async {
            manager.set_chat_enabled("echo", "c1", true).await.unwrap();
            says(&host, "run", "c1", "m1", own.clone()).await;
            heard(&host).await;
            assert_eq!(states(&host).len(), 1);
        };
        again().await;
        manager.restart("echo").await.unwrap();
        assert!(states(&host).is_empty());
        again().await;
        manager.set_enabled("echo", false).await.unwrap();
        assert!(states(&host).is_empty());
        manager.set_enabled("echo", true).await.unwrap();
        again().await;
        assert!(manager
            .invoke_action("echo", "crash", "", None)
            .await
            .is_err());
        while manager.get("echo").unwrap().status == PluginStatus::Enabled
            && !states(&host).is_empty()
        {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert!(states(&host).is_empty());
        while manager.get("echo").unwrap().status != PluginStatus::Enabled {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        again().await;
        manager.uninstall("echo").await.unwrap();
        assert!(states(&host).is_empty());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn what_needs_a_chat_is_refused_before_the_plugin_hears_of_it() {
        let host = hosted(starts_and_stops, &["c1"]).await;
        let run = |action: &'static str, chat: &'static str, args: Value| {
            let manager = host.manager.clone();
            async move {
                let args = args.as_object().cloned();
                manager
                    .invoke_with("echo", action, chat, None, args, None, None)
                    .await
            }
        };
        let refused = Err(not_allowed(Refusal::ChatNotEnabled));
        for chat in ["", "c9"] {
            assert_eq!(run("always", chat, json!({})).await, refused);
            assert_eq!(run("ask", chat, json!({})).await, refused, "the default");
            assert_eq!(run("ask", chat, json!({ "to": "here" })).await, refused);
        }
        // The form is checked first, and says what is wrong with it.
        let wrong = run("ask", "", json!({ "to": "nowhere" })).await;
        assert!(wrong.is_err() && wrong != refused, "{wrong:?}");
        // A message action for chats that are on is refused in any other.
        assert_eq!(start(&host, "mine", "c9", "a-r1").await, refused);
        assert_eq!(heard(&host).await, [] as [Value; 0]);

        run("ask", "", json!({ "to": "rest" })).await.unwrap();
        run("ask", "c1", json!({ "to": "here" })).await.unwrap();
        run("always", "c1", json!({})).await.unwrap();
        start(&host, "mine", "c1", "a-r1").await.unwrap();
        assert_eq!(heard(&host).await.len(), 4);
        // The app is told the rule, with its values as a list.
        let commands = host.manager.get("echo").unwrap().contributions.commands;
        let of = |id: &str| commands.iter().find(|command| command["id"] == id).unwrap();
        assert_eq!(of("always")["requiresChatOn"], true);
        assert_eq!(
            of("ask")["requiresChatOn"],
            json!({ "key": "to", "is": ["here"] })
        );
        assert!(of("args").get("requiresChatOn").is_none());
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_package_that_gets_a_new_member_wrong_is_not_installed() {
        type Edit = fn(&mut Value);
        let wrong: [(&str, Edit); 6] = [
            ("no activeIcon \"pause\"", |manifest| {
                manifest["contributes"]["message.action"][2]["activeIcon"] = json!("pause");
            }),
            ("activeLabel", |manifest| {
                let action = &mut manifest["contributes"]["message.action"][2];
                action.as_object_mut().unwrap().remove("activeLabel");
            }),
            ("nothing else", |manifest| {
                manifest["contributes"]["settings.schema"][0]["fields"][1]["visibleWhen"] =
                    json!({ "key": "speed", "in": [1] });
            }),
            ("an earlier field", |manifest| {
                manifest["contributes"]["settings.schema"][0]["fields"][0]["visibleWhen"] =
                    json!({ "key": "voice", "is": "sol" });
            }),
            ("cannot have", |manifest| {
                manifest["contributes"]["settings.schema"][0]["fields"][1]["visibleWhen"] =
                    json!({ "key": "speed", "is": 9 });
            }),
            ("a field of this command", |manifest| {
                manifest["contributes"]["command"][0]["requiresChatOn"] =
                    json!({ "key": "to", "is": 1 });
            }),
        ];
        for (named, edit) in wrong {
            let host = host();
            let file = package_with(host.root.path(), "1.0.0", 1, |manifest| {
                starts_and_stops(manifest);
                edit(manifest);
            });
            let refused = host.manager.install(&file, answer(true)).await;
            let Err(error) = refused else {
                panic!("{named}: it was installed");
            };
            assert!(error.to_string().contains(named), "{named}: {error}");
            let snapshot = host.manager.snapshot();
            assert!(snapshot.snapshot_revision.parse::<u64>().is_ok());
            assert_eq!(
                snapshot,
                PluginHostSnapshot {
                    snapshot_revision: snapshot.snapshot_revision.clone(),
                    ..Default::default()
                }
            );
            assert!(!host.root.path().join("plugins/echo").exists(), "{named}");

            // Pinned to a version that has none of them, the package loads.
            let older = package_with(host.root.path(), "1.0.0", 1, |manifest| {
                starts_and_stops(manifest);
                edit(manifest);
                manifest["hostApi"] = json!("~1.2");
            });
            let info = host.manager.install(&older, answer(true)).await.unwrap();
            assert_eq!(info.status, PluginStatus::Enabled, "{named}");
            let shown = serde_json::to_string(&info.contributions).unwrap();
            for member in ["activeIcon", "visibleWhen", "requiresChatOn"] {
                assert!(!shown.contains(member), "{named}: {shown}");
            }
            host.manager.shutdown().await;
        }
    }

    /// A package that was installed when the app did not look, as an older
    /// build of it would have: this one says what is wrong and runs nothing.
    #[test]
    fn an_installed_package_that_gets_a_new_member_wrong_is_incompatible() {
        let app = Version::new(1, 0, 0);
        let host = super::super::manifest::Host {
            app: &app,
            api: &API,
            contributions: &CONTRIBUTIONS,
        };
        let id = parse("echo").unwrap();
        let version = Version::new(1, 0, 0);
        let manifest = json!({
            "id": "echo", "version": "1.0.0", "hostApi": "^1.3", "minApp": "1.0.0",
            "dataSchema": 1, "backend": { "kind": "node", "entry": "backend/main.js" },
            "contributes": { "message.action": [
                { "id": "speak", "label": "Go", "activeLabel": "Stop", "activeIcon": "pause" }] },
        })
        .to_string();
        let error = Manifest::read(manifest.as_bytes(), Some((&id, &version)), host).unwrap_err();
        assert_eq!(
            error.to_string(),
            "message.action \"speak\": this app has no activeIcon \"pause\""
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_click_changes_nothing_about_which_account_gets_a_block() {
        let host = hosted(starts_and_stops, &["c1"]).await;
        let of = |provider: &str| TurnAccount::resolve(provider, None, &[]);
        let (a, b) = (of("claude-acp"), of("grok-acp"));
        let name = |account: &TurnAccount| format!("{}:{}", account.provider, account.account);
        let (only_a, only_b) = (json!([name(&a)]), json!([name(&b)]));
        let given = |account: Option<&TurnAccount>| {
            let block = host.manager.inner.context.prompt_block("c1", account);
            block.map_or(String::new(), |block| block["text"].to_string())
        };
        let accounts = |account: &TurnAccount| {
            let mut accounts = host.chats.accounts.lock().unwrap();
            accounts.insert("c1".into(), account.clone());
        };
        called(&host, "context.bind", json!({})).await;
        for clicked in [false, true] {
            if clicked {
                start(&host, "run", "c1", "a-r1").await.unwrap();
                let run = told_run(&host, "run").await;
                let active = json!({ "active": true, "generation": run });
                says(&host, "run", "c1", "a-r1", active).await;
            }
            // A block that names A reaches turns on A and no others.
            accounts(&a);
            let block = json!({ "blocks": [{ "text": "Miso", "allowedAccounts": only_a }] });
            called(&host, "context.set", block).await;
            assert!(given(Some(&a)).contains("Miso"), "{clicked}");
            for other in [Some(&b), None] {
                assert!(!given(other).contains("Miso"), "{clicked}: {other:?}");
            }
            // A pack that names A withholds none of its unlisted blocks.
            accounts(&b);
            let pack = json!({ "blocks": [{ "text": "Nova" }], "allowedAccounts": only_a });
            let told = called(&host, "context.set", pack).await;
            assert_eq!(told["matchedCurrentAccount"], false, "{clicked}");
            assert!(given(Some(&b)).contains("Nova"), "{clicked}");
            // A pack that names B does not make up for a block that names A.
            let pack = json!({ "blocks": [{ "text": "Miso", "allowedAccounts": only_a }],
                "allowedAccounts": only_b });
            let told = called(&host, "context.set", pack).await;
            assert_eq!(told["matchedCurrentAccount"], false, "{clicked}");
            assert!(!given(Some(&b)).contains("Miso"), "{clicked}");
        }
        host.manager.shutdown().await;
    }

    /// The ids, or keys, of what a plugin shows.
    fn shown(list: &[Value], member: &str) -> Vec<String> {
        list.iter()
            .map(|entry| entry[member].as_str().unwrap_or("?").to_string())
            .collect()
    }

    async fn pill_of(host: &Host, plugin: &str) -> Option<PluginActiveStatusPill> {
        for _ in 0..200 {
            let pills = host.manager.snapshot().status_pills;
            if let Some(pill) = pills.into_iter().find(|pill| pill.plugin_id == plugin) {
                return Some(pill);
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        None
    }

    /// A turn as the agent host reports it while it runs.
    fn live_turn(feed: &ChatFeed, turn: &str) {
        feed.turn_started("c1", turn);
        feed.session_update(&update("c1", "agent_message_chunk", turn, "Hello there. "));
        feed.session_update(&update("c1", "agent_message_chunk", turn, "Good dog."));
        feed.turn_ended("c1", turn, chat_feed::Outcome::Completed);
    }

    /// The text of every file below `folder`.
    fn texts(folder: &Path, read: &mut String) {
        for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
            if entry.path().is_dir() {
                texts(&entry.path(), read);
            } else if let Ok(text) = std::fs::read_to_string(entry.path()) {
                read.push_str(&text);
            }
        }
    }

    /// Installs and uses the Voice and Companions packages as they were
    /// built, from the folder `FLOCK_TEST_PLUGIN_PACKAGES` names. Without it
    /// nothing is run, and the test says so.
    #[tokio::test(flavor = "multi_thread")]
    async fn the_voice_and_companions_packages_run_as_they_were_built() {
        let Some(packages) = std::env::var_os("FLOCK_TEST_PLUGIN_PACKAGES").map(PathBuf::from)
        else {
            eprintln!("FLOCK_TEST_PLUGIN_PACKAGES names no folder: no real package was run");
            return;
        };
        let host = host();
        let manager = &host.manager;

        let info = manager
            .install(&packages.join("voice-0.1.0.flockplugin"), answer(true))
            .await
            .unwrap();
        assert_eq!(info.status, PluginStatus::Enabled);
        let shows = &info.contributions;
        assert_eq!(shown(&shows.chat_toolbar_toggles, "id"), ["speak-replies"]);
        assert_eq!(shown(&shows.message_actions, "id"), ["speak", "stop"]);
        assert_eq!(shown(&shows.status_pills, "id"), ["speech"]);
        assert_eq!(
            shown(&shows.settings, "key"),
            ["voice", "speed", "speakMode"]
        );
        assert_eq!(
            Value::Object(info.settings_values),
            json!({ "voice": "olga", "speed": 1, "speakMode": "live" })
        );
        // Voice answers its switch only after the host took `chat.subscribe`.
        manager.set_chat_enabled("voice", "c1", true).await.unwrap();
        manager
            .invoke_action("voice", "speak-replies", "c1", None)
            .await
            .unwrap();
        // Voice checks `replay`, `offset` and `kind` of every event, and tells
        // what it does about the turn in its status: speaking, or why not.
        live_turn(&host.feed, "r2");
        let pill = pill_of(&host, "voice").await;
        let pill = pill.expect("Voice showed nothing for a live turn");
        assert_eq!(
            (pill.pill_id.as_str(), pill.session_id.as_str()),
            ("speech", "c1")
        );
        println!("voice status after a live turn: {pill:?}");
        // Speak reads its one message. Without the speech engine on this
        // computer Voice refuses, which is its own answer and not the host's.
        let spoken = manager
            .invoke_action("voice", "speak", "c1", Some("a-r1"))
            .await;
        println!("voice speak: {spoken:?}");
        assert!(
            !matches!(spoken, Err(PluginError::Refused(_))),
            "{spoken:?}"
        );
        let info = manager
            .set_setting("voice", "speed", json!(1.5))
            .await
            .unwrap();
        assert_eq!(info.settings_values["speed"], 1.5);
        manager
            .invoke_action("voice", "stop", "c1", Some("a-r1"))
            .await
            .unwrap();
        manager
            .set_chat_enabled("voice", "c1", false)
            .await
            .unwrap();
        assert_eq!(manager.get("voice").unwrap().status, PluginStatus::Enabled);

        let info = manager
            .install(&packages.join("companions-0.1.0.flockplugin"), answer(true))
            .await
            .unwrap();
        assert_eq!(info.status, PluginStatus::Enabled);
        let shows = &info.contributions;
        assert_eq!(shown(&shows.chat_toolbar_toggles, "id"), ["enabled"]);
        assert_eq!(shown(&shows.status_pills, "id"), ["status"]);
        assert_eq!(shown(&shows.settings, "key"), ["contextBytes"]);
        assert_eq!(
            Value::Object(info.settings_values),
            json!({ "contextBytes": 8000 })
        );
        manager
            .set_chat_enabled("companions", "c1", true)
            .await
            .unwrap();
        let args = json!({ "name": "Mira" });
        let created = manager
            .invoke_with(
                "companions",
                "companion-create",
                "c1",
                None,
                args.as_object().cloned(),
                None,
                None,
            )
            .await
            .unwrap();
        assert_eq!(created["name"], "Mira");
        let args = json!({ "companion": created["companion"] });
        manager
            .invoke_with(
                "companions",
                "companion-bind",
                "c1",
                None,
                args.as_object().cloned(),
                None,
                None,
            )
            .await
            .unwrap();
        // Bound and subscribed, it names its companion in the chat's status.
        let pill = pill_of(&host, "companions").await;
        assert_eq!(
            pill,
            Some(PluginActiveStatusPill {
                plugin_id: "companions".into(),
                pill_id: "status".into(),
                session_id: "c1".into(),
                text: Some("Mira".into()),
                tone: Some("neutral".into()),
            })
        );
        // It reads the turn that ended and keeps it. A turn it refused would
        // show in the status instead.
        live_turn(&host.feed, "r2");
        let data = host.root.path().join("plugins/companions/data");
        let mut kept = String::new();
        for _ in 0..200 {
            kept.clear();
            texts(&data, &mut kept);
            if kept.contains("And my dog is Rex.") {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(
            kept.contains("And my dog is Rex.") && kept.contains("Hello there. Good dog."),
            "the turn was not kept: {:?}",
            manager.snapshot().status_pills
        );
        assert_eq!(
            pill_of(&host, "companions").await.unwrap().tone.as_deref(),
            Some("neutral")
        );
        let info = manager
            .set_setting("companions", "contextBytes", json!(16000))
            .await
            .unwrap();
        assert_eq!(info.settings_values["contextBytes"], 16000);
        let listed = manager
            .invoke_with("companions", "companion-list", "c1", None, None, None, None)
            .await
            .unwrap();
        assert_eq!(listed["companions"][0]["name"], "Mira");
        manager
            .invoke_action("companions", "enabled", "c1", None)
            .await
            .unwrap();
        manager
            .set_chat_enabled("companions", "c1", false)
            .await
            .unwrap();
        assert!(manager.snapshot().status_pills.is_empty());
        assert_eq!(
            manager
                .set_enabled("companions", false)
                .await
                .unwrap()
                .status,
            PluginStatus::Disabled
        );
        manager.shutdown().await;
    }

    /// Reads its pipe itself, one line at a time, and does what the value it
    /// is asked about says: `yes`, `no`, `exit` and so on, one step after the
    /// other. While it sleeps it takes nothing off the pipe. Every line it
    /// takes is written to `lines.jsonl` in its data folder, which outlives
    /// the process.
    const CHECKER: &str = r#"
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const sleep = (ms) => ms > 0 && Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let rest = Buffer.alloc(0);
const take = (most) => {
  const chunk = Buffer.alloc(most);
  let length = 0;
  try { length = fs.readSync(0, chunk, 0, most, null); } catch { length = 0; }
  if (length === 0) process.exit(0);
  rest = Buffer.concat([rest, chunk.subarray(0, length)]);
};
const next = () => {
  let end;
  while ((end = rest.indexOf(10)) < 0) take(65536);
  const line = rest.subarray(0, end).toString();
  rest = rest.subarray(end + 1);
  return JSON.parse(line);
};
const send = (message) => fs.writeSync(1, JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
const checks = [];
const held = [];
let data = null;
const note = (line) => fs.appendFileSync(path.join(data, 'lines.jsonl'), JSON.stringify(line) + '\n');
const run = (id, program) => {
  for (const step of String(program).split(';')) {
    const [verb, number] = step.trim().split(' ');
    switch (verb) {
      case 'no':
        send({ id, error: { code: -32000,
          message: 'The model\nis missing. See C:\\Users\\mira\\model.bin' } });
        break;
      case 'mute': break;
      case 'hold': held.push(id); break;
      case 'release': for (const open of held.splice(0)) send({ id: open, result: null }); break;
      case 'sleep': sleep(Number(number)); break;
      case 'at': sleep(Number(number) - Date.now()); break;
      // Room in a full pipe for one `$/cancel` with its line break.
      case 'take': take(1 + JSON.stringify(
        { jsonrpc: '2.0', method: '$/cancel', params: { id: Math.max(...checks) } }).length); break;
      case 'exit': process.exit(1); break;
      case 'final':
        send({ id, result: "last" });
        process.exit(0);
        break;
      case 'orphan':
      case 'leave': {
        const inherit = verb === 'orphan';
        const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'],
          { detached: true, stdio: inherit ? ['ignore', 'inherit', 'ignore'] : 'ignore' });
        // Acknowledge the call or take the first byte of the blocked notice.
        if (inherit) send({ id, result: "ready" });
        else {
          note({ method: 'spawned' });
          take(1);
        }
        note({ method: 'waiting', pid: child.pid });
        const until = Date.now() + 20000;
        while (!fs.existsSync(path.join(data, 'release')) && Date.now() < until) sleep(5);
        process.exit(1);
      }
      default: send({ id, result: null });
    }
  }
};
for (;;) {
  const { method, params = {}, id } = next();
  if (method === 'initialize') data = params.dataDir;
  const settings = path.join(data, 'flock-settings.json');
  const { value, key, command, chat, args, on, id: called } = params;
  const shown = typeof value === 'string' && value.length > 200 ? value.length : value;
  note({
    pid: process.pid, method, id, key, value: shown, command, chat, args, on, called,
    settings: params.settings,
    file: method === 'settings.changed' && fs.existsSync(settings)
      ? JSON.parse(fs.readFileSync(settings, 'utf8')) : undefined,
  });
  if (method === 'settings.check') checks.push(id);
  if (method === 'deactivate') {
    send({ id, result: null });
    process.exit(0);
  }
  if (method === 'migrate' || id === undefined) continue;
  if (method === 'settings.check') run(id, value);
  else if (method === 'command.invoke' && args) run(id, args.do);
  else send({ id, result: null });
}
"#;

    /// A package file of plugin `echo` with the backend [`CHECKER`], for the
    /// versions `host_api` of the host API.
    fn checker(folder: &Path, version: &str, host_api: &str) -> PathBuf {
        let manifest = json!({
            "id": "echo", "version": version, "hostApi": host_api, "minApp": "1.0.0",
            "dataSchema": 1, "backend": { "kind": "node", "entry": "backend/main.js" },
            "permissions": ["ui"],
            "contributes": {
                "chat.toggle": [{ "id": "switch", "label": "Echo" }],
                "command": [{ "id": "do", "label": "Do" }],
                "settings.schema": [{ "id": "settings", "fields": [
                    { "key": "engine", "type": "string", "default": "plain" },
                    { "key": "second", "type": "string", "default": "plain" },
                    { "key": "speed", "type": "number", "default": 1.0, "min": 0.5, "max": 2 },
                ] }],
            },
        })
        .to_string();
        let bytes = fixture::package_of(&[
            (MANIFEST, manifest.as_bytes()),
            ("backend/main.js", CHECKER.as_bytes()),
        ]);
        let name = format!("echo-{version}-{}.flockplugin", unique());
        fixture::write(folder, &name, &bytes).0
    }

    /// A host with [`checker`] installed and one setting kept already, which
    /// the plugin has heard of: there is a settings file to compare.
    async fn checking(host_api: &str) -> Host {
        let host = host();
        let file = checker(host.root.path(), "1.0.0", host_api);
        host.manager.install(&file, answer(true)).await.unwrap();
        host.manager
            .set_setting("echo", "second", json!("kept"))
            .await
            .unwrap();
        taken(&data_of(&host).await, "settings.changed", 1).await;
        host
    }

    /// The folder of the data the plugin works on now.
    async fn data_of(host: &Host) -> PathBuf {
        let id = PluginId::parse("echo").unwrap();
        let record = host.manager.inner.plugins()["echo"].record.clone();
        let registry = host.manager.inner.registry.lock().await;
        registry.current_data(&id, &record).unwrap()
    }

    /// Every line a backend took off its pipe, oldest first.
    fn lines(data: &Path) -> Vec<Value> {
        let text = std::fs::read_to_string(data.join("lines.jsonl")).unwrap_or_default();
        text.lines()
            .filter_map(|line| serde_json::from_str(line).ok())
            .collect()
    }

    fn lines_of(data: &Path, method: &str) -> Vec<Value> {
        let mut lines = lines(data);
        lines.retain(|line| line["method"] == method);
        lines
    }

    /// The most the timer tick and the scheduler of Windows add to a point in
    /// time, and nothing else.
    const SLACK: Duration = Duration::from_millis(300);
    /// A line this long blocks the pipe until the backend reads.
    const LONG: usize = 200 * 1024;
    /// What the pipe of a backend holds.
    const PIPE: usize = 64 * 1024;

    fn on_time(took: Duration, point: Duration) {
        assert!(
            took >= point && took <= point + SLACK,
            "{took:?} instead of {point:?}"
        );
    }

    fn echo() -> PluginId {
        PluginId::parse("echo").unwrap()
    }

    fn refusal(text: &str) -> Result<PluginInfo, PluginError> {
        Err(PluginError::Refused(text.into()))
    }

    /// The clock the backend has as well, in ms.
    fn clock() -> u64 {
        let now = std::time::SystemTime::now();
        let since = now.duration_since(std::time::UNIX_EPOCH).unwrap();
        since.as_millis() as u64
    }

    fn stored(data: &Path) -> Vec<u8> {
        std::fs::read(data.join(SETTINGS_FILE)).unwrap()
    }

    /// The lines of `method` once the backend has taken `count` of them.
    async fn taken(data: &Path, method: &str, count: usize) -> Vec<Value> {
        let start = Instant::now();
        loop {
            let lines = lines_of(data, method);
            if lines.len() >= count {
                return lines;
            }
            let all = self::lines(data);
            assert!(start.elapsed() < STEP, "{method} is missing: {all:?}");
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    /// Chooses a setting beside the test: the answer, and how long it took.
    fn setting(
        host: &Host,
        key: &'static str,
        value: impl Into<String>,
    ) -> tokio::task::JoinHandle<(Result<PluginInfo, PluginError>, Duration)> {
        let manager = host.manager.clone();
        let value = Value::String(value.into());
        let start = Instant::now();
        tokio::spawn(async move {
            let answer = manager.set_setting("echo", key, value).await;
            (answer, start.elapsed())
        })
    }

    /// Has the backend do `program` as a command, beside the test.
    fn does(
        host: &Host,
        program: impl Into<String>,
    ) -> tokio::task::JoinHandle<Result<Value, PluginError>> {
        let manager = host.manager.clone();
        let args = json!({ "do": program.into() }).as_object().cloned();
        tokio::spawn(async move {
            manager
                .invoke_with("echo", "do", "", None, args, None, None)
                .await
        })
    }

    /// The text that makes the line of a notice, with its line break,
    /// `bytes` long.
    fn padding(bytes: usize) -> String {
        let bare = json!({ "key": "pad", "value": "" });
        let bare = protocol::notification("settings.changed", bare);
        "x".repeat(bytes - bare.len() - 1)
    }

    fn notice(bytes: usize) -> Order {
        let params = json!({ "key": "pad", "value": padding(bytes) });
        Order::Notify {
            method: "settings.changed",
            params: params.as_object().unwrap().clone(),
        }
    }

    /// The process of the plugin that is served now.
    struct Process {
        turn: u64,
        id: u64,
        orders: mpsc::UnboundedSender<Order>,
        alive: Arc<AtomicBool>,
    }

    fn process(host: &Host) -> Process {
        let plugins = host.manager.inner.plugins();
        let plugin = &plugins["echo"];
        let backend = plugin.backend.as_ref().expect("the backend runs");
        Process {
            turn: plugin.turn,
            id: backend.id,
            orders: backend.orders.clone(),
            alive: backend.alive.clone(),
        }
    }

    /// When the serving loop told `process` to end, counted from `since`. Its
    /// sign goes out together with that, and not when Windows reports the exit.
    async fn ended(process: &Process, since: Instant) -> Duration {
        while process.alive.load(Ordering::Acquire) {
            assert!(since.elapsed() < STEP, "the process was not ended");
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        since.elapsed()
    }

    /// Waits until nothing of the process that crashed is left.
    async fn cleared(host: &Host) {
        let start = Instant::now();
        while host.manager.inner.plugins()["echo"].backend.is_some() {
            assert!(start.elapsed() < STEP, "the crash was not seen");
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    /// Waits until the plugin is served by another process than `before`.
    async fn restarted(host: &Host, before: &Process) {
        let start = Instant::now();
        loop {
            let backend = host.manager.inner.plugins()["echo"]
                .backend
                .as_ref()
                .map(|backend| backend.id);
            if backend.is_some_and(|id| id != before.id) {
                return;
            }
            assert!(start.elapsed() < STEP, "it was not started again");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    /// Its own words, as the operator reads them: one line without a path.
    const ITS_WORDS: &str = "The model is missing. See [path]";

    #[tokio::test(flavor = "multi_thread")]
    async fn a_setting_the_plugin_refuses_is_not_saved() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = stored(&data);

        let refused = host
            .manager
            .set_setting("echo", "engine", json!("no"))
            .await;

        assert_eq!(refused, refusal(ITS_WORDS));
        assert_eq!(stored(&data), before);
        let info = host.manager.get("echo").unwrap();
        assert_eq!(info.settings_values["engine"], "plain");
        // It was asked, and heard of no change: its next line is a command.
        does(&host, "yes").await.unwrap().unwrap();
        let heard = lines(&data);
        let [.., check, command] = &heard[..] else {
            panic!("{heard:?}");
        };
        assert_eq!(check["method"], "settings.check");
        assert_eq!(
            (&check["key"], &check["value"]),
            (&json!("engine"), &json!("no"))
        );
        assert_eq!(command["method"], "command.invoke");
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_accepted_setting_is_in_the_file_before_the_plugin_hears_of_it() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let info = host
            .manager
            .set_setting("echo", "engine", json!("yes"))
            .await
            .unwrap();
        assert_eq!(info.settings_values["engine"], "yes");
        taken(&data, "settings.changed", 2).await;
        let heard = lines(&data);
        let [.., asked, told] = &heard[..] else {
            panic!("{heard:?}");
        };
        for (line, method) in [(asked, "settings.check"), (told, "settings.changed")] {
            assert_eq!(line["method"], method);
            assert_eq!(line["key"], "engine");
            assert_eq!(line["value"], "yes");
        }
        assert_eq!(told["file"], json!({ "engine": "yes", "second": "kept" }));
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_plugin_that_takes_an_older_host_api_is_told_and_never_asked() {
        for host_api in ["^1.0", "^1.3", "~1.2"] {
            let host = checking(host_api).await;
            let data = data_of(&host).await;
            let info = host
                .manager
                .set_setting("echo", "engine", json!("no"))
                .await
                .unwrap();
            assert_eq!(info.settings_values["engine"], "no", "{host_api}");
            let told = taken(&data, "settings.changed", 2).await;
            assert_eq!(told[1]["value"], "no", "{host_api}");
            // Switched off, it takes a setting for its next start.
            host.manager.set_enabled("echo", false).await.unwrap();
            let info = host
                .manager
                .set_setting("echo", "engine", json!("later"))
                .await
                .unwrap();
            assert_eq!(info.settings_values["engine"], "later", "{host_api}");
            assert_eq!(lines_of(&data, "settings.check"), [Value::Null; 0]);
            host.manager.shutdown().await;
        }
    }

    /// Runs every package in the folder `FLOCK_TEST_PLUGIN_PACKAGES` names
    /// that was built before the check, changes each of its settings and
    /// starts it anew on them. Without the folder the test says so.
    #[tokio::test(flavor = "multi_thread")]
    async fn packages_from_before_the_check_keep_their_settings_as_before() {
        let Some(packages) = std::env::var_os("FLOCK_TEST_PLUGIN_PACKAGES").map(PathBuf::from)
        else {
            eprintln!("FLOCK_TEST_PLUGIN_PACKAGES names no folder: no real package was run");
            return;
        };
        for entry in std::fs::read_dir(packages).unwrap() {
            let file = entry.unwrap().path();
            if file.extension().is_none_or(|kind| kind != "flockplugin") {
                continue;
            }
            let host = host();
            let manager = &host.manager;
            let info = manager.install(&file, answer(true)).await.unwrap();
            let id = info.id.as_str();
            assert!(!manager.inner.plugins()[id].checks_settings(), "{file:?}");
            let mut chosen = Map::new();
            for field in &info.contributions.settings {
                let key = field["key"].as_str().unwrap();
                let options = field["options"].as_array().into_iter().flatten();
                let other = options
                    .map(|option| &option["value"])
                    .find(|value| **value != info.settings_values[key]);
                let value = other.unwrap_or(&info.settings_values[key]).clone();
                manager.set_setting(id, key, value.clone()).await.unwrap();
                chosen.insert(key.into(), value);
            }
            let info = manager.restart(id).await.unwrap();
            assert_eq!(info.status, PluginStatus::Enabled, "{file:?}");
            assert_eq!(info.settings_values, chosen, "{file:?}");
            println!("{id} {}: {} settings", info.version, chosen.len());
            manager.shutdown().await;
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_plugin_that_does_not_run_takes_only_the_default() {
        let host = checking("^1.4").await;
        let manager = &host.manager;
        let data = data_of(&host).await;
        let set = |key: &'static str, value: Value| manager.set_setting("echo", key, value);
        set("engine", json!("yes")).await.unwrap();

        manager.set_enabled("echo", false).await.unwrap();
        let before = stored(&data);
        assert_eq!(set("engine", json!("other")).await, refusal(NOT_RUNNING));
        assert_eq!(stored(&data), before);
        let info = set("engine", json!("plain")).await.unwrap();
        assert_eq!(info.settings_values["engine"], "plain");
        // The window sends 1 for the default 1.0.
        set("speed", json!(1)).await.unwrap();
        assert_eq!(set("speed", json!(2)).await, refusal(NOT_RUNNING));

        // The same while it waits to be started again after a crash.
        manager.set_enabled("echo", true).await.unwrap();
        let process = process(&host);
        assert!(does(&host, "exit").await.unwrap().is_err());
        cleared(&host).await;
        let before = stored(&data);
        assert_eq!(set("engine", json!("other")).await, refusal(NOT_RUNNING));
        assert_eq!(stored(&data), before);
        set("engine", json!("plain")).await.unwrap();
        restarted(&host, &process).await;
        manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_check_whose_time_ran_out_in_the_queue_is_never_sent() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = stored(&data);
        let process = process(&host);
        let sleeps = format!("yes; at {}", clock() + 1500);
        does(&host, sleeps).await.unwrap().unwrap();
        assert!(process.orders.send(notice(LONG)).is_ok());

        let (refused, after) = setting(&host, "engine", "yes").await.unwrap();

        assert_eq!(refused, refusal(NO_ANSWER));
        on_time(after, CHECK_LIMIT);
        // The queue moves again, and the plugin lives on and answers.
        does(&host, "yes").await.unwrap().unwrap();
        assert_eq!(lines_of(&data, "settings.check").len(), 1);
        assert_eq!(stored(&data), before);
        assert!(process.alive.load(Ordering::Acquire));
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_write_ends_with_the_deadline_of_its_call() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = stored(&data);
        let asks = |text: String| {
            let params = json!({ "key": "engine", "value": text });
            params.as_object().unwrap().clone()
        };

        // The check itself does not fit into the pipe.
        let process = process(&host);
        does(&host, "yes; sleep 60000").await.unwrap().unwrap();
        let start = Instant::now();
        let deadline = tokio::time::Instant::now() + CHECK_LIMIT;
        let long = asks("x".repeat(LONG));
        let refused = ask(&process.orders, "settings.check", long, deadline).await;
        on_time(start.elapsed(), CHECK_LIMIT);
        assert_eq!(refused, Err(Failure::Timeout("settings.check")));
        on_time(ended(&process, start).await, CHECK_LIMIT);
        assert_eq!(stored(&data), before);
        restarted(&host, &process).await;

        // The same line of a call without a deadline has its whole limit.
        let process = self::process(&host);
        does(&host, "yes; sleep 60000").await.unwrap().unwrap();
        let (answer, _answered) = oneshot::channel();
        let start = Instant::now();
        let order = Order::Call {
            method: "settings.check",
            params: asks("x".repeat(LONG)),
            limit: INVOKE_LIMIT,
            deadline: None,
            cancel_if_abandoned: false,
            answer,
        };
        assert!(process.orders.send(order).is_ok());
        on_time(ended(&process, start).await, WRITE_LIMIT);
        host.manager.restart("echo").await.unwrap();

        // With next to nothing left it is not written, and nothing ends.
        let process = self::process(&host);
        let sent = lines_of(&data, "settings.check").len();
        let soon = tokio::time::Instant::now() + Duration::from_millis(60);
        let refused = ask(&process.orders, "settings.check", asks("yes".into()), soon).await;
        assert_eq!(refused, Err(Failure::Timeout("settings.check")));
        does(&host, "yes").await.unwrap().unwrap();
        assert_eq!(lines_of(&data, "settings.check").len(), sent);
        assert!(process.alive.load(Ordering::Acquire));
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_check_nobody_answers_is_withdrawn() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = stored(&data);
        let process = process(&host);

        let (refused, after) = setting(&host, "engine", "mute").await.unwrap();
        let refused_at = Instant::now();
        let withdrawn = taken(&data, "$/cancel", 1).await;
        let late = refused_at.elapsed();

        assert_eq!(refused, refusal(NO_ANSWER));
        on_time(after, CHECK_LIMIT);
        assert!(late <= Duration::from_millis(200), "{late:?}");
        let check = lines_of(&data, "settings.check").pop().unwrap();
        assert_eq!(withdrawn[0]["called"], check["id"]);
        assert_eq!(stored(&data), before);
        let info = host.manager.get("echo").unwrap();
        assert_eq!(info.settings_values["engine"], "plain");
        does(&host, "yes").await.unwrap().unwrap();
        assert!(process.alive.load(Ordering::Acquire));
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_line_behind_a_check_does_not_outlast_it() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = stored(&data);

        // It takes the check and then nothing any more.
        let process = process(&host);
        let start = Instant::now();
        let check = setting(&host, "engine", "mute; sleep 60000");
        taken(&data, "settings.check", 2).await;
        assert!(process.orders.send(notice(LONG)).is_ok());
        let (refused, after) = check.await.unwrap();
        assert_eq!(refused, refusal(NO_ANSWER));
        on_time(after, CHECK_LIMIT);
        on_time(ended(&process, start).await, CHECK_LIMIT + WITHDRAW_LIMIT);
        assert_eq!(stored(&data), before);
        restarted(&host, &process).await;

        // It reads again soon enough: the line whole, then the withdrawal,
        // and only then what was queued before the check ran out of time.
        let process = self::process(&host);
        let check = setting(&host, "engine", format!("mute; at {}", clock() + 1100));
        taken(&data, "settings.check", 3).await;
        assert!(process.orders.send(notice(LONG)).is_ok());
        let queued = does(&host, "yes");
        let (refused, after) = check.await.unwrap();
        assert_eq!(refused, refusal(NO_ANSWER));
        on_time(after, CHECK_LIMIT);
        queued.await.unwrap().unwrap();
        let heard = lines(&data);
        let [.., check, line, withdrawn, command] = &heard[..] else {
            panic!("{heard:?}");
        };
        assert_eq!(check["method"], "settings.check");
        assert_eq!(line["value"], json!(padding(LONG).len()));
        assert_eq!(withdrawn["method"], "$/cancel");
        assert_eq!(withdrawn["called"], check["id"]);
        assert_eq!(command["method"], "command.invoke");
        assert!(process.alive.load(Ordering::Acquire));
        assert_eq!(stored(&data), before);
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_line_with_no_check_before_it_has_its_whole_limit() {
        // The second one leaves a call open that is not a check.
        for program in ["yes; sleep 60000", "mute; sleep 60000"] {
            let host = checking("^1.4").await;
            let data = data_of(&host).await;
            let process = process(&host);
            let command = does(&host, program);
            taken(&data, "command.invoke", 1).await;
            let start = Instant::now();
            assert!(process.orders.send(notice(LONG)).is_ok());
            on_time(ended(&process, start).await, WRITE_LIMIT);
            assert_eq!(command.await.unwrap().is_ok(), program.starts_with("yes"));
            restarted(&host, &process).await;
            host.manager.shutdown().await;
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_blocked_cancel_ends_with_the_cutoff() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = stored(&data);
        let process = process(&host);
        let start = Instant::now();
        let check = setting(&host, "engine", "mute");
        taken(&data, "settings.check", 2).await;
        does(&host, "yes; sleep 60000").await.unwrap().unwrap();
        assert!(process.orders.send(notice(PIPE)).is_ok());

        let (refused, after) = check.await.unwrap();

        assert_eq!(refused, refusal(NO_ANSWER));
        on_time(after, CHECK_LIMIT);
        on_time(ended(&process, start).await, CHECK_LIMIT + WITHDRAW_LIMIT);
        assert_eq!(stored(&data), before);
        assert_eq!(lines_of(&data, "$/cancel"), [Value::Null; 0]);
        restarted(&host, &process).await;
        host.manager.shutdown().await;
    }

    /// Three checks the backend takes and leaves open, the third one `later`
    /// than the others, and then a notice that fills its pipe to the last
    /// byte. What it does from then on is up to `program`, which gets the
    /// moment of the first check on the clock both sides have.
    async fn slow_pipe(
        later: Duration,
        program: impl Fn(u64) -> String,
    ) -> (Host, PathBuf, Process, Instant) {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = stored(&data);
        let process = process(&host);
        let (clock, start) = (clock(), Instant::now());
        let mut checks = vec![
            setting(&host, "engine", "mute"),
            setting(&host, "second", "mute"),
        ];
        if !later.is_zero() {
            tokio::time::sleep_until((start + later).into()).await;
        }
        checks.push(setting(&host, "engine", "mute"));
        taken(&data, "settings.check", 4).await;
        does(&host, program(clock)).await.unwrap().unwrap();
        assert!(process.orders.send(notice(PIPE)).is_ok());
        for check in checks {
            let (refused, after) = check.await.unwrap();
            assert_eq!(refused, refusal(NO_ANSWER));
            on_time(after, CHECK_LIMIT);
        }
        assert_eq!(stored(&data), before);
        (host, data, process, start)
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_slow_pipe_ends_at_the_cutoff() {
        let ms = Duration::from_millis;
        // One `$/cancel` every 400 ms: two get through, the third does not.
        let (host, _, process, start) = slow_pipe(Duration::ZERO, |first| {
            let (one, two) = (first + 1400, first + 1800);
            format!("yes; at {one}; take; at {two}; take; sleep 60000")
        })
        .await;
        on_time(ended(&process, start).await, CHECK_LIMIT + WITHDRAW_CUTOFF);
        restarted(&host, &process).await;
        host.manager.shutdown().await;

        // The third check ends while the first two are withdrawn, and has a
        // cutoff of its own.
        let (host, _, process, start) = slow_pipe(ms(200), |first| {
            let (one, two) = (first + 1400, first + 1800);
            format!("yes; at {one}; take; at {two}; take; sleep 60000")
        })
        .await;
        on_time(
            ended(&process, start).await,
            CHECK_LIMIT + ms(200) + WITHDRAW_CUTOFF,
        );
        restarted(&host, &process).await;
        host.manager.shutdown().await;

        // Nothing gets through.
        let (host, _, process, start) =
            slow_pipe(Duration::ZERO, |_| "yes; sleep 60000".into()).await;
        on_time(ended(&process, start).await, CHECK_LIMIT + WITHDRAW_LIMIT);
        restarted(&host, &process).await;
        host.manager.shutdown().await;

        // All three get through, and the plugin lives on.
        let (host, data, process, _) = slow_pipe(Duration::ZERO, |first| {
            let [one, two, three] = [1050, 1100, 1150].map(|after| first + after);
            format!("yes; at {one}; take; at {two}; take; at {three}; take")
        })
        .await;
        let withdrawn = taken(&data, "$/cancel", 3).await;
        let sorted = |lines: Vec<Value>, member: &str| {
            let mut ids: Vec<u64> = lines
                .iter()
                .map(|line| line[member].as_u64().unwrap())
                .collect();
            ids.sort_unstable();
            ids
        };
        let checks = lines_of(&data, "settings.check").split_off(1);
        assert_eq!(sorted(withdrawn, "called"), sorted(checks, "id"));
        does(&host, "yes").await.unwrap().unwrap();
        assert!(process.alive.load(Ordering::Acquire));
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn audit_native_14_regression() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = process(&host);
        // Keep the replacement from starting until we observe the crash.
        let registry = host.manager.inner.registry.lock().await;
        assert_eq!(does(&host, "orphan").await.unwrap().unwrap(), "ready");
        let waiting = taken(&data, "waiting", 1).await;
        let child = waiting[0]["pid"].as_u64().unwrap() as ProcessId;
        assert!(process_is_alive(child));
        // No open call can wake the server. The silent writer lives for 60 s.
        let start = Instant::now();
        std::fs::write(data.join("release"), b"").unwrap();
        tokio::time::timeout(Duration::from_secs(8), cleared(&host))
            .await
            .expect("exit drain waited for the inherited writer");
        assert!(start.elapsed() >= super::super::supervisor::EXIT_DRAIN);
        assert!(!before.alive.load(Ordering::Acquire));
        assert_eq!(
            host.manager.get("echo").unwrap().status,
            PluginStatus::Crashed
        );
        drop(registry);
        restarted(&host, &before).await;
        assert!(!process_is_alive(child));
        host.manager.shutdown().await;
        let snapshots = host.sent.lock().unwrap();
        assert_eq!(
            snapshots
                .iter()
                .flat_map(|s| &s.plugins)
                .filter(|p| p.status == PluginStatus::Crashed)
                .count(),
            1
        );
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn audit_native_14_control() {
        let host = checking("^1.4").await;
        let before = process(&host);
        let data = data_of(&host).await;
        assert_eq!(does(&host, "final").await.unwrap().unwrap(), "last");
        restarted(&host, &before).await;
        assert_eq!(lines_of(&data, "command.invoke").len(), 1);
        let replacement = process(&host);
        host.manager.shutdown().await;
        assert!(!replacement.alive.load(Ordering::Acquire));
        assert!(host.manager.inner.plugins()["echo"].backend.is_none());
        assert_eq!(lines_of(&data, "deactivate").len(), 1);
        assert_eq!(lines_of(&data, "initialize").len(), 2);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_broken_pipe_is_ended_before_the_authority_is_free() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = stored(&data);
        let process = process(&host);
        let authority = host.manager.inner.authority(&echo()).unwrap();
        // Start the write before taking the authority. Only release the child
        // once the write is blocked, regardless of how long spawning it took.
        let manager = host.manager.clone();
        let check = tokio::spawn(async move {
            manager
                .try_setting(
                    &echo(),
                    "engine",
                    &json!("leave"),
                    tokio::time::Instant::now() + STEP,
                )
                .await
        });
        taken(&data, "spawned", 1).await;
        assert!(process.orders.send(notice(LONG)).is_ok());
        let waiting = taken(&data, "waiting", 1).await;
        let left = waiting[0]["pid"].as_u64().unwrap() as ProcessId;
        let held = authority.lock().await;
        assert!(process.alive.load(Ordering::Acquire));
        assert!(process_is_alive(left));
        std::fs::write(data.join("release"), b"").unwrap();
        tokio::time::timeout(Duration::from_secs(8), async {
            ended(&process, Instant::now()).await;
            while process_is_alive(left) {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .expect("the job was not ended while the authority was held");
        assert_eq!(
            check.await.unwrap(),
            Err(PluginError::Refused(STOPPED.into()))
        );
        assert_eq!(stored(&data), before);
        drop(held);
        restarted(&host, &process).await;
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_call_nobody_waits_for_is_still_written() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let process = process(&host);
        for (program, cancel_if_abandoned) in [("yes dropped", true), ("yes kept", false)] {
            let (answer, answered) = oneshot::channel();
            drop(answered);
            let members = json!({ "args": { "do": program } });
            let order = Order::Call {
                method: "command.invoke",
                params: invocation(COMMAND, "do", "", members.as_object().unwrap().clone()),
                limit: INVOKE_LIMIT,
                deadline: None,
                cancel_if_abandoned,
                answer,
            };
            assert!(process.orders.send(order).is_ok());
        }
        does(&host, "yes last").await.unwrap().unwrap();
        let written: Vec<Value> = lines_of(&data, "command.invoke")
            .into_iter()
            .map(|line| line["args"]["do"].clone())
            .collect();
        assert_eq!(written, ["yes kept", "yes last"]);

        // Nobody waits for the answers of a new process that is told of the
        // chats its plugin is on for either.
        for chat in ["c1", "c2"] {
            host.manager
                .set_chat_enabled("echo", chat, true)
                .await
                .unwrap();
        }
        host.manager.restart("echo").await.unwrap();
        does(&host, "yes").await.unwrap().unwrap();
        let mut heard = lines(&data);
        let started = heard
            .iter()
            .rposition(|line| line["method"] == "initialize")
            .unwrap();
        let mut told: Vec<Value> = heard
            .split_off(started)
            .into_iter()
            .filter(|line| line["command"] == "switch")
            .map(|line| json!([line["chat"], line["on"]]))
            .collect();
        told.sort_by_key(Value::to_string);
        assert_eq!(told, [json!(["c1", true]), json!(["c2", true])]);
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_yes_is_not_taken_while_the_dead_process_is_cleared_away() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = stored(&data);
        let process = process(&host);
        let inner = &host.manager.inner;
        let authority = inner.authority(&echo()).unwrap();
        let registry = inner.registry.lock().await;
        let check = setting(&host, "engine", "yes; sleep 300; exit");
        taken(&data, "settings.check", 2).await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        let held = authority.lock().await;
        ended(&process, Instant::now()).await;

        // The gap: everything but its sign of life says that it runs.
        {
            let plugins = inner.plugins();
            let plugin = &plugins["echo"];
            let backend = plugin.backend.as_ref().unwrap();
            assert_eq!((plugin.turn, backend.id), (process.turn, process.id));
            assert!(!backend.orders.is_closed());
            assert!(!backend.alive.load(Ordering::Acquire));
        }
        // It has its yes and waits for the registry only.
        assert!(!check.is_finished());
        drop(registry);
        let (refused, after) = check.await.unwrap();
        assert_eq!(refused, refusal(STOPPED));
        assert!(after < CHECK_LIMIT, "{after:?}");
        assert_eq!(stored(&data), before);
        drop(held);
        restarted(&host, &process).await;
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_backend_that_exits_during_the_check_saves_nothing() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = stored(&data);
        let process = process(&host);
        let (refused, after) = setting(&host, "engine", "exit").await.unwrap();
        assert_eq!(refused, refusal(STOPPED));
        assert!(after < CHECK_LIMIT, "{after:?}");
        assert_eq!(stored(&data), before);
        restarted(&host, &process).await;
        let hello = lines_of(&data, "initialize").pop().unwrap();
        assert_eq!(hello["settings"]["engine"], "plain");
        assert_eq!(hello["settings"]["second"], "kept");
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_yes_of_a_process_that_is_gone_is_not_taken() {
        for starts_again in [false, true] {
            let host = checking("^1.4").await;
            let data = data_of(&host).await;
            let before = stored(&data);
            let process = process(&host);
            let inner = &host.manager.inner;
            let registry = inner.registry.lock().await;
            let program = if starts_again { "yes" } else { "yes; exit" };
            let check = setting(&host, "engine", program);
            taken(&data, "settings.check", 2).await;
            if starts_again {
                tokio::time::sleep(Duration::from_millis(100)).await;
                inner.stop(&echo()).await;
                inner.start(&registry, &echo()).await.unwrap();
                let other = self::process(&host);
                assert_ne!((other.turn, other.id), (process.turn, process.id));
            } else {
                cleared(&host).await;
            }
            // It has its yes and waits for the registry only.
            assert!(!check.is_finished());
            drop(registry);
            let (refused, _) = check.await.unwrap();
            assert_eq!(refused, refusal(STOPPED), "{program}");
            assert_eq!(stored(&data), before);
            restarted(&host, &process).await;
            host.manager.shutdown().await;
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_check_does_not_hold_the_registry() {
        for change in ["off", "restart", "rollback"] {
            let host = checking("^1.4").await;
            let manager = &host.manager;
            if change == "rollback" {
                let newer = checker(host.root.path(), "1.1.0", "^1.4");
                manager.install(&newer, answer(true)).await.unwrap();
            }
            let data = data_of(&host).await;
            let before = stored(&data);
            let sent = lines_of(&data, "settings.check").len();
            let check = setting(&host, "engine", "mute");
            taken(&data, "settings.check", sent + 1).await;
            let changed = match change {
                "off" => manager.set_enabled("echo", false).await,
                "restart" => manager.restart("echo").await,
                _ => manager.rollback("echo").await,
            };
            let info = changed.unwrap();
            let (refused, after) = check.await.unwrap();
            assert_eq!(refused, refusal(STOPPED), "{change}");
            assert!(after < CHECK_LIMIT, "{change}: {after:?}");
            assert_eq!(info.settings_values["engine"], "plain", "{change}");
            assert_eq!(stored(&data), before, "{change}");
            manager.shutdown().await;
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_second_setting_saved_during_the_check_refuses_the_first() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let first = setting(&host, "engine", "hold");
        taken(&data, "settings.check", 2).await;
        host.manager
            .set_setting("echo", "second", json!("yes"))
            .await
            .unwrap();
        does(&host, "release; yes").await.unwrap().unwrap();
        let (refused, _) = first.await.unwrap();
        assert_eq!(refused, refusal(ANOTHER_SETTING));
        let kept: Value = serde_json::from_slice(&stored(&data)).unwrap();
        assert_eq!(kept, json!({ "second": "yes" }));
        host.manager.shutdown().await;
    }

    #[tokio::test]
    async fn audit_native_11_regression() {
        let host = host();
        let start = Instant::now();
        let mut registry = host.manager.inner.registry.lock().await;
        let Asked::Question(question) = registry
            .ask(Action::Install, Origin::App, &echo(), QUESTION_LIMIT, start)
            .unwrap()
        else {
            panic!("install did not ask");
        };
        let deadline = start + Duration::from_secs(600);
        assert_eq!(question.deadline, deadline);
        assert!(registry.answer(question, true, deadline).is_err());
        drop(registry);
        let mut manager = host.manager.clone();
        // Leave the last second to the manager's real timer and keep the reply pending.
        manager.install_question_age = Duration::from_secs(599);
        let (install, answer) = unanswered_install(&host, manager).await;
        let staging = host.root.path().join("plugins/.staging");
        assert_ne!(std::fs::read_dir(&staging).unwrap().count(), 0);
        let while_open = Instant::now();
        let result = tokio::time::timeout(STEP, install).await.unwrap().unwrap();
        assert_eq!(result, refusal("confirmation_timeout"));
        assert_eq!(std::fs::read_dir(staging).unwrap().count(), 0);
        assert!(answer.send(true).is_err());
        assert!(host.manager.snapshot().plugins.is_empty());

        // At the earlier instant a leaked question would still block the next one.
        let mut registry = host.manager.inner.registry.lock().await;
        let Asked::Question(next) = registry
            .ask(
                Action::Install,
                Origin::App,
                &echo(),
                QUESTION_LIMIT,
                while_open,
            )
            .unwrap()
        else {
            panic!("install did not ask");
        };
        assert!(registry.answer(next, false, Instant::now()).is_err());
        drop(registry);
        tokio::time::timeout(STEP, host.manager.shutdown())
            .await
            .unwrap();
    }

    async fn unanswered_install(
        host: &Host,
        manager: PluginManager,
    ) -> (
        tokio::task::JoinHandle<Result<PluginInfo, PluginError>>,
        oneshot::Sender<bool>,
    ) {
        let file = package(host.root.path(), "1.0.0", 1);
        let (show, shown) = oneshot::channel();
        let (answer, answered) = oneshot::channel();
        let install = tokio::spawn(async move {
            manager
                .install(
                    &file,
                    Box::new(move |_| {
                        Box::pin(async move {
                            show.send(()).unwrap();
                            answered.await.unwrap()
                        })
                    }),
                )
                .await
        });
        shown.await.unwrap();
        (install, answer)
    }

    #[tokio::test]
    async fn shutdown_cancels_an_unanswered_install() {
        let host = host();
        let (install, answer) = unanswered_install(&host, host.manager.clone()).await;
        tokio::time::timeout(STEP, host.manager.shutdown())
            .await
            .unwrap();
        assert_eq!(install.await.unwrap(), Err(PluginError::Cancelled));
        assert!(answer.send(true).is_err());
        assert!(host.manager.snapshot().plugins.is_empty());
        assert_eq!(
            std::fs::read_dir(host.root.path().join("plugins/.staging"))
                .unwrap()
                .count(),
            0
        );
    }

    #[tokio::test]
    async fn audit_native_11_control() {
        let host = hosted(|_| {}, &["c1"]).await;
        let manager = host.manager.clone();
        let file = package(host.root.path(), "2.0.0", 1);
        let confirm: Confirm = Box::new(move |_| {
            Box::pin(async move {
                manager.set_enabled("echo", false).await.unwrap();
                true
            })
        });
        assert_eq!(
            host.manager.install(&file, confirm).await,
            refusal("review_stale")
        );
        assert_eq!(host.manager.get("echo").unwrap().version, "1.0.0");
        host.manager.set_enabled("echo", true).await.unwrap();
        let installed = host.manager.install(&file, answer(true)).await.unwrap();
        assert_eq!(installed.version, "2.0.0");
        assert_eq!(installed.previous_version.as_deref(), Some("1.0.0"));
        assert_eq!(seen(&host).await["version"], "2.0.0");
        host.manager.shutdown().await;
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn audit_native_11_an_open_install_question_releases_the_registry() {
        let host = checking("^1.4").await;
        let data = data_of(&host).await;
        let before = stored(&data);
        let (answers, answered) = oneshot::channel::<bool>();
        let (shows, shown) = oneshot::channel::<()>();
        let newer = checker(host.root.path(), "1.1.0", "^1.4");
        let manager = host.manager.clone();
        let install = tokio::spawn(async move {
            let confirm: Confirm = Box::new(move |_| {
                let _ = shows.send(());
                Box::pin(async move { answered.await.unwrap_or(false) })
            });
            manager.install(&newer, confirm).await
        });
        shown.await.unwrap();

        let (saved, _) = setting(&host, "engine", "yes").await.unwrap();
        saved.unwrap();
        let check = lines_of(&data, "settings.check").pop().unwrap();
        assert_eq!(check["value"], "yes");
        answers.send(false).unwrap();
        assert_eq!(install.await.unwrap(), Err(PluginError::Cancelled));
        assert_ne!(stored(&data), before);
        host.manager.shutdown().await;
    }
}
