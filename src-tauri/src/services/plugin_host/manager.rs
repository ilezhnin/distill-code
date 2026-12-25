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
use std::sync::{Arc, Mutex as StateLock, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot, Mutex};

use super::broker;
use super::chat_feed::{self, ChatFeed};
use super::context::{ContextPacks, TurnAccount};
use super::drafts::Drafts;
use super::manifest::{Host, Manifest};
use super::package::MANIFEST;
use super::permissions::Authority;
use super::registry::{self, Action, Asked, Kind, Origin, Record, Registry, RegistryError};
use super::supervisor::{Backoff, Ended, Failure, Launch, Order, Running, Service};
use super::types::{safe_line, unique, ApiVersion, PluginId};
use crate::services::agent_host::protocol;

/// The host API this app serves.
const API: [ApiVersion; 2] = [ApiVersion(1, 0), ApiVersion(1, 2)];
/// The switch of a plugin in a chat's toolbar.
const TOGGLE: &str = "chat.toggle";
const MESSAGE_ACTION: &str = "message.action";
const STATUS_PILL: &str = "chat.status";
/// The fields of a plugin's settings.
const SETTINGS: &str = "settings.schema";
/// A command the plugin runs on request.
const COMMAND: &str = "command";
/// A page the plugin adds to the app's sidebar: a list of its own items.
const SIDEBAR_VIEW: &str = "sidebar.view";
/// The contribution types this app has.
const CONTRIBUTIONS: [&str; 6] = [
    TOGGLE,
    MESSAGE_ACTION,
    STATUS_PILL,
    SETTINGS,
    COMMAND,
    SIDEBAR_VIEW,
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
];
const SETTINGS_FILE: &str = "flock-settings.json";
/// How long a plugin may take to read the message the operator pointed at.
const MESSAGE_GRANT: Duration = Duration::from_secs(30);
const INVOKE_LIMIT: Duration = Duration::from_secs(60);
const MIGRATE_LIMIT: Duration = Duration::from_secs(60);
/// How long the operator may take to answer an install question.
const QUESTION_LIMIT: Duration = Duration::from_secs(600);
const MAX_PILL_TEXT_CHARS: usize = 120;
/// The most characters a plugin writes into a message box or sends as a turn.
const MAX_MESSAGE_CHARS: usize = 32_000;
const MAX_NOTICE_TITLE_CHARS: usize = 80;
const MAX_NOTICE_TEXT_CHARS: usize = 300;
/// How many notices one plugin may show within [`NOTICE_WINDOW`].
const MAX_NOTICES: usize = 5;
const NOTICE_WINDOW: Duration = Duration::from_secs(10);
/// The turns `chat.turns` answers when the call names no number.
const DEFAULT_TURNS: usize = 20;
/// The most fields a command's form has, and characters of its group's name.
const MAX_COMMAND_FIELDS: usize = 12;
const MAX_GROUP_CHARS: usize = 40;
/// How long a title or label of a sidebar view may be, and a description.
const MAX_VIEW_LABEL_CHARS: usize = 60;
const MAX_VIEW_TEXT_CHARS: usize = 200;
/// How many tabs the dialog of a sidebar view's item may have, and how many
/// commands one tab lists.
const MAX_VIEW_SECTIONS: usize = 6;
const MAX_VIEW_SECTION_COMMANDS: usize = 12;

pub type Wait<T> = Pin<Box<dyn Future<Output = T> + Send>>;

/// What the manager needs to know about chats.
pub trait Chats: Send + Sync + 'static {
    /// Whether a plugin may be switched on for `chat`, or why not: a chat that
    /// does not exist, a hidden one, a benchmark's and a task's are refused.
    fn eligible(&self, chat: &str) -> Wait<Result<(), String>>;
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
    fn show(&self, shown: Shown);
}

/// A turn that something other than the operator starts in a chat.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SentTurn {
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

/// What the operator is asked before a package is installed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallQuestion {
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
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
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

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginHostSnapshot {
    pub plugins: Vec<PluginInfo>,
    /// Session id to the ids of the plugins switched on for that chat.
    pub chat_enabled: BTreeMap<String, Vec<String>>,
    pub status_pills: Vec<PluginActiveStatusPill>,
    /// Session id to the id of the plugin that keeps that chat's history.
    /// Such a chat writes nothing to the operator's memory.
    pub history_authorities: BTreeMap<String, String>,
}

/// A backend that is served.
struct Backend {
    orders: mpsc::UnboundedSender<Order>,
    task: tokio::task::JoinHandle<()>,
}

struct Plugin {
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
}

impl Plugin {
    /// The descriptors of its contributions of `kind` this app shows.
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

    /// The type of its contribution `id` that `command.invoke` can name, and
    /// whether that one reads the message it is used on.
    fn invoked(&self, id: &str) -> Option<(&'static str, bool)> {
        INVOKED.into_iter().find_map(|kind| {
            let known = self.contributed(kind);
            let found = known.iter().find(|known| known["id"] == id)?;
            Some((kind, found["readsMessage"] == true))
        })
    }

    /// Its commands as the app shows them: `id`, `label`, `description`, the
    /// `group` it is listed under, whether it is `advanced`, and the `fields`
    /// of its form. Whatever else a descriptor holds, and a field this app
    /// cannot show, is left out.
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
                if written["advanced"] == true {
                    command.insert("advanced".into(), true.into());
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
                for member in ["createCommand", "startChatCommand"] {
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

    /// The id of the switch it shows in a chat's toolbar: its first one.
    fn toggle(&self) -> Option<String> {
        let toggles = self.contributed(TOGGLE);
        Some(toggles.first()?["id"].as_str()?.to_string())
    }

    /// The fields of its settings.
    fn fields(&self) -> Vec<Value> {
        self.contributed(SETTINGS)
            .into_iter()
            .filter_map(|page| page.get("fields").and_then(Value::as_array).cloned())
            .flatten()
            .filter(|field| field["key"].is_string())
            .map(|mut field| {
                if field.get("label").is_none() {
                    field["label"] = field["key"].clone();
                }
                field
            })
            .collect()
    }

    /// Every setting with its value: the operator's, or else the default.
    fn settings_values(&self) -> Map<String, Value> {
        let mut values = Map::new();
        for field in self.fields() {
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
    config: Config,
    /// Held by whatever changes what is installed or running.
    registry: Mutex<Registry>,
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

/// Whether a command's form can show `field`.
fn shown_field(field: &Value) -> bool {
    match field["type"].as_str() {
        Some("boolean" | "string" | "number") => true,
        Some("select") => field["options"].as_array().is_some_and(|options| {
            !options.is_empty() && options.iter().all(|option| option["value"].is_string())
        }),
        _ => false,
    }
}

/// The operator's settings in the data folder `data`. A file that is not
/// there holds none; one that cannot be read is an error.
fn read_settings(data: &Path) -> Result<Map<String, Value>, String> {
    let path = data.join(SETTINGS_FILE);
    let bytes = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(error) => return Err(format!("{}: {error}", path.display())),
    };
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

/// Whether `key` can name a member of a command's `args`.
fn is_arg_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 40
        && key
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || char == '_' || char == '-')
}

/// What the plugin's switch is told beside its id and the chat.
fn switched(on: bool) -> Map<String, Value> {
    let mut members = Map::new();
    members.insert("on".into(), on.into());
    members
}

/// Whether `value` is one the settings field `field` takes.
fn check_setting(field: &Value, value: &Value) -> Result<(), String> {
    let fits = match field["type"].as_str() {
        Some("boolean") => value.is_boolean(),
        Some("string") => value.is_string(),
        Some("number") => value.as_f64().is_some_and(|number| {
            field["min"].as_f64().is_none_or(|min| number >= min)
                && field["max"].as_f64().is_none_or(|max| number <= max)
        }),
        Some("select") => field["options"]
            .as_array()
            .is_some_and(|options| options.iter().any(|option| option["value"] == *value)),
        _ => false,
    };
    if fits {
        Ok(())
    } else {
        Err(format!(
            "This value does not fit the setting {}",
            field["key"]
        ))
    }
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
        if folder.is_dir() {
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
            config,
            registry: Mutex::new(registry),
            plugins: StateLock::new(BTreeMap::new()),
            feed,
            context,
            drafts,
            notices: StateLock::new(BTreeMap::new()),
            chats,
            changed,
        });
        // The feed outlives nothing here: it is told through a weak hold.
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
                inner.load(&mut registry, &id)?;
            }
        }
        Ok(Self { inner })
    }

    /// Starts every plugin that is switched on, at app start.
    pub async fn start_all(&self) {
        let registry = self.inner.registry.lock().await;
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
        let host = inner.host();
        let (copy, sha256) = registry.take_copy(file)?;
        let staged = registry.stage(&copy, &sha256, host);
        let _ = std::fs::remove_file(&copy);
        let staged = staged?;
        let review = registry.review(&staged)?;
        let id = staged.manifest.id.clone();
        let question = InstallQuestion {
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
        let asked = registry.ask(
            Action::Install,
            Origin::App,
            &id,
            QUESTION_LIMIT,
            Instant::now(),
        )?;
        let consent = match asked {
            Asked::Question(asked) => {
                let confirmed = confirm(question).await;
                registry.answer(asked, confirmed, Instant::now())?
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
        let bytes = std::fs::read(folder.join(MANIFEST))
            .map_err(|error| PluginError::Failed(format!("{MANIFEST}: {error}")))?;
        let manifest = Manifest::read(&bytes, None, host)
            .map_err(|error| PluginError::Failed(error.to_string()))?;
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
                        api: manifest.api,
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
        let loaded = inner.load(&mut registry, &id);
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
        drop(registry);
        inner.emit();
        installed?;
        loaded?;
        started?;
        inner.info(&id)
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
        let changed = if enabled {
            registry.enable(&id, consent)
        } else {
            registry.disable(&id, consent)
        };
        let done = inner.reload(&mut registry, &id).await;
        drop(registry);
        inner.emit();
        changed.map_err(|error| inner.named(&id, error))?;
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
        registry
            .uninstall(&id, consent)
            .map_err(|error| inner.named(&id, error))?;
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
        inner.info(&id)?;
        inner.stop(&id).await;
        let done = inner.reload(&mut registry, &id).await;
        drop(registry);
        inner.emit();
        done?;
        inner.info(&id)
    }

    /// Switches the plugin on or off for one chat, and tells its backend
    /// through the plugin's own switch: `command.invoke` with `on`.
    pub async fn set_chat_enabled(
        &self,
        id: &str,
        chat: &str,
        enabled: bool,
    ) -> Result<(), PluginError> {
        let id = parse(id)?;
        let inner = &self.inner;
        let key = id.to_string();
        let authority = inner.authority(&id)?;
        let (toggle, running, was_on) = {
            let plugins = inner.plugins();
            let plugin = plugins
                .get(&key)
                .ok_or_else(|| PluginError::NotInstalled(key.clone()))?;
            (
                plugin.toggle(),
                plugin.backend.is_some(),
                plugin.chats.contains(chat),
            )
        };
        // A backend that does not run is told when it starts.
        let toggle = toggle.filter(|_| running);
        if enabled {
            inner
                .chats
                .eligible(chat)
                .await
                .map_err(PluginError::Refused)?;
            {
                let mut authority = authority.lock().await;
                let mut plugins = inner.plugins();
                let plugin = plugins
                    .get_mut(&key)
                    .ok_or_else(|| PluginError::NotInstalled(key.clone()))?;
                authority.enable_chat(chat);
                if inner.is_stopped(chat) {
                    authority.operator_stopped(chat);
                }
                plugin.chats.insert(chat.to_string());
            }
            let told = match &toggle {
                Some(toggle) => {
                    inner
                        .invoke(&id, TOGGLE, toggle, chat, switched(true))
                        .await
                }
                None => Ok(Value::Null),
            };
            if let Err(error) = told {
                // The backend did not take the chat, so it is not left on.
                inner.revoke(&id, &authority, chat).await;
                inner.emit();
                return Err(error);
            }
        } else {
            if was_on {
                // The chat is still on while its feed ends and the backend
                // hears of the switch: after that the backend gets nothing
                // that names the chat but `chat.revoked`.
                inner.feed.end(&key, chat);
                inner.context.release(&key, chat);
                if let Some(toggle) = &toggle {
                    let told = inner
                        .invoke(&id, TOGGLE, toggle, chat, switched(false))
                        .await;
                    if let Err(error) = told {
                        log::warn!(
                            "[plugin-host] {id} did not take its switch-off for a chat: {error}"
                        );
                    }
                }
            }
            inner.revoke(&id, &authority, chat).await;
        }
        inner.emit();
        Ok(())
    }

    /// Runs what the plugin added under the id `action`, in the chat the
    /// operator used it in: a message action, the plugin's switch or one of
    /// its commands. With `message` a message action is told which message
    /// it was used on, and one that declares `readsMessage` may read that one
    /// message once, for a short time.
    pub async fn invoke_action(
        &self,
        id: &str,
        action: &str,
        chat: &str,
        message: Option<&str>,
    ) -> Result<(), PluginError> {
        self.invoke_with(id, action, chat, message, None)
            .await
            .map(|_| ())
    }

    /// [`PluginManager::invoke_action`] with the `args` of a command, and
    /// with the backend's answer.
    pub async fn invoke_with(
        &self,
        id: &str,
        action: &str,
        chat: &str,
        message: Option<&str>,
        args: Option<Map<String, Value>>,
    ) -> Result<Value, PluginError> {
        let id = parse(id)?;
        let key = id.to_string();
        let (invoked, on) = {
            let plugins = self.inner.plugins();
            let plugin = plugins
                .get(&key)
                .ok_or_else(|| PluginError::NotInstalled(key.clone()))?;
            (plugin.invoked(action), plugin.chats.contains(chat))
        };
        let Some((kind, reads_message)) = invoked else {
            return Err(PluginError::Refused(format!(
                "{id} has no action {action:?} here"
            )));
        };
        let mut params = Map::new();
        if kind == TOGGLE {
            // The switch is told where it stands.
            params.insert("on".into(), on.into());
        }
        if let Some(message) = message.filter(|_| kind == MESSAGE_ACTION) {
            params.insert("message".into(), message.into());
            if reads_message {
                self.inner
                    .authority(&id)?
                    .lock()
                    .await
                    .grant_message(chat, message, MESSAGE_GRANT)
                    .map_err(|refusal| PluginError::Refused(refusal.text().1.to_string()))?;
            }
        }
        if kind == COMMAND {
            let plugins = self.inner.plugins();
            let checked = plugins
                .get(&key)
                .map_or(Ok(()), |plugin| plugin.check_args(action, args.as_ref()));
            checked.map_err(PluginError::Refused)?;
        }
        if let Some(args) = args {
            params.insert("args".into(), Value::Object(args));
        }
        self.inner.invoke(&id, kind, action, chat, params).await
    }

    /// Stores one setting the operator chose and tells the backend.
    pub async fn set_setting(
        &self,
        id: &str,
        key: &str,
        value: Value,
    ) -> Result<PluginInfo, PluginError> {
        let id = parse(id)?;
        let inner = &self.inner;
        let registry = inner.registry.lock().await;
        let (record, mut settings) = {
            let plugins = inner.plugins();
            let plugin = plugins
                .get(&id.to_string())
                .ok_or_else(|| PluginError::NotInstalled(id.to_string()))?;
            let fields = plugin.fields();
            let field = fields
                .iter()
                .find(|field| field["key"] == key)
                .ok_or_else(|| PluginError::Refused(format!("{id} has no setting {key:?}")))?;
            check_setting(field, &value).map_err(PluginError::Refused)?;
            (plugin.record.clone(), plugin.settings.clone())
        };
        let data = registry
            .current_data(&id, &record)
            .ok_or_else(|| PluginError::Failed(format!("{id} has no data folder")))?;
        settings.insert(key.to_string(), value.clone());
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
                params.insert("value".into(), value);
                let _ = backend.orders.send(Order::Notify {
                    method: "settings.changed",
                    params,
                });
            }
        }
        drop(registry);
        inner.emit();
        inner.info(&id)
    }
}

impl Inner {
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
        let mut snapshot = PluginHostSnapshot::default();
        for (id, plugin) in plugins.iter() {
            snapshot.plugins.push(plugin.info());
            for chat in &plugin.chats {
                snapshot
                    .chat_enabled
                    .entry(chat.clone())
                    .or_default()
                    .push(id.clone());
            }
            snapshot.status_pills.extend(plugin.pills.iter().cloned());
        }
        snapshot.history_authorities = self.context.authorities();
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
                let blocks = params.get("blocks").unwrap_or(&Value::Null);
                let held = self
                    .context
                    .set(plugin, chat, blocks, params.get("allowedAccounts"))
                    .map_err(invalid)?;
                let mut answer = json!({ "stored": true, "blocks": held });
                if let Some(account) = account {
                    answer["matchedCurrentAccount"] = json!(self.context.whole_for(chat, account));
                    answer["currentProvider"] = json!(account.provider);
                    answer["currentAccount"] = json!(account.account);
                }
                return Ok(answer);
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
            .write(chat, capture, revision)
            .map_err(|refusal| refused(refusal.text()))?;
        let (chat, capture, text) = (chat.to_string(), capture.to_string(), text.to_string());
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
        });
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
        self.chats.show(Shown::Notice {
            plugin: plugin.to_string(),
            name,
            title,
            text,
            tone,
            chat: params
                .get("chat")
                .and_then(Value::as_str)
                .map(str::to_string),
        });
        Ok(json!({ "shown": true }))
    }

    /// Carries out `chat.send`: hands the app a turn of the plugin's own to
    /// start in `chat`. Not after the operator's Stop: a turn accepted here
    /// that the operator stops the chat before is refused where it starts.
    fn send_turn(&self, chat: &str, params: &Map<String, Value>) -> Result<Value, Value> {
        if self.is_stopped(chat) {
            return Err(refused(super::types::Refusal::Stopped.text()));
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
        let turn = SentTurn {
            text: text.to_string(),
            sealed: flag("sealed")?,
            ephemeral: flag("ephemeral")?,
        };
        // The app marks the turn as a plugin's own. Where it starts, the
        // agent host asks once more whether the operator stopped the chat.
        self.chats.send(chat, turn).map_err(failed)?;
        Ok(json!({ "accepted": true }))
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
        let key = id.to_string();
        let installed = registry
            .record(id)?
            .is_some_and(|record| record.active.is_some());
        if !installed {
            self.plugins().remove(&key);
            return Ok(());
        }
        let record = registry.verify(id)?;
        let Some(active) = record.active.clone() else {
            return Err(PluginError::NotInstalled(key));
        };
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
            let path = registry.package_folder(id, &active).join(MANIFEST);
            let read = std::fs::read(&path)
                .map_err(|error| format!("{}: {error}", path.display()))
                .and_then(|bytes| {
                    Manifest::read(&bytes, Some((id, &version)), self.host())
                        .map_err(|error| error.to_string())
                });
            match read {
                Ok(read) => manifest = Some(Arc::new(read)),
                Err(reason) => {
                    status = PluginStatus::Incompatible;
                    detail = Some(reason);
                }
            }
        }
        let mut settings = Map::new();
        if let Some(data) = registry.current_data(id, &record) {
            match read_settings(&data) {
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
        let started = self
            .launch(registry, id, &record, &manifest, &authority, &settings)
            .await;
        let mut plugins = self.plugins();
        let Some(plugin) = plugins.get_mut(&key) else {
            return Ok(());
        };
        match started {
            Ok(running) => {
                let (orders, inbox) = mpsc::unbounded_channel();
                let service: Arc<dyn Service> = Arc::new(Served {
                    inner: self.clone(),
                    plugin: id.clone(),
                    orders: orders.clone(),
                });
                let turn = unique();
                let (inner, id) = (self.clone(), id.clone());
                let task = tokio::spawn(async move {
                    match running.serve(authority, inbox, service).await {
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
                            answer,
                        });
                    }
                }
                plugin.backend = Some(Backend { orders, task });
                plugin.turn = turn;
                plugin.status = PluginStatus::Enabled;
                plugin.detail = None;
                plugin.backoff.started(Instant::now());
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
    ) -> Result<Running, String> {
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
            api: manifest.api,
            ready: READY,
            step: self.config.step,
        };
        let mut authority = authority.lock().await;
        Running::start(&launch, &mut authority)
            .await
            .map_err(|failure| describe(&failure))
    }

    /// Stops the plugin's backend, if one runs, and waits until it is gone.
    /// The caller holds the registry.
    async fn stop(&self, id: &PluginId) {
        let key = id.to_string();
        let backend = {
            let mut plugins = self.plugins();
            let Some(plugin) = plugins.get_mut(&key) else {
                return;
            };
            // Whatever task still serves or waits to restart it is told
            // that the plugin is no longer its own.
            plugin.turn = unique();
            plugin.pills.clear();
            plugin.backend.take()
        };
        self.feed.forget(&key);
        self.context.forget(&key);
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
                plugin.pills.clear();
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
            self.feed.forget(&key);
            self.context.forget(&key);
            log::warn!("[plugin-host] {id} crashed: {reason}");
            self.emit();
            let Some(wait) = wait else {
                return;
            };
            tokio::time::sleep(wait).await;
            let registry = self.registry.lock().await;
            let still_ours = self
                .plugins()
                .get(&key)
                .is_some_and(|plugin| plugin.turn == turn);
            if !still_ours {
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

    /// Switches the plugin off for `chat` and tells its backend so.
    async fn revoke(&self, id: &PluginId, authority: &Mutex<Authority>, chat: &str) {
        let key = id.to_string();
        let mut authority = authority.lock().await;
        let mut plugins = self.plugins();
        authority.disable_chat(chat);
        self.feed.unsubscribe(&key, chat);
        self.context.release(&key, chat);
        let Some(plugin) = plugins.get_mut(&key) else {
            return;
        };
        plugin.chats.remove(chat);
        plugin.pills.retain(|pill| pill.session_id != chat);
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
        kind: &str,
        command: &str,
        chat: &str,
        members: Map<String, Value>,
    ) -> Result<Value, PluginError> {
        let orders = self
            .plugins()
            .get(&id.to_string())
            .and_then(|plugin| plugin.backend.as_ref())
            .map(|backend| backend.orders.clone())
            .ok_or_else(|| PluginError::Refused(format!("{id} is not running")))?;
        let (answer, answered) = oneshot::channel();
        let gone = || PluginError::Failed(describe(&Failure::Exited));
        orders
            .send(Order::Call {
                method: "command.invoke",
                params: invocation(kind, command, chat, members),
                limit: INVOKE_LIMIT,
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

impl Service for Served {
    fn prepare(
        &self,
        method: &'static str,
        params: &Map<String, Value>,
    ) -> Wait<Result<Value, Value>> {
        if matches!(method, "context.bind" | "context.set") {
            // The account the chat's turns run on, for the answer.
            let inner = self.inner.clone();
            let chat = params.get("chat").and_then(Value::as_str).map(String::from);
            return Box::pin(async move {
                let chat = chat.ok_or_else(|| invalid("The call names no chat"))?;
                let account = inner.chats.account(&chat).await.map_err(failed)?;
                serde_json::to_value(account).map_err(|error| failed(error.to_string()))
            });
        }
        if !matches!(method, "chat.readTurn" | "chat.readMessage" | "chat.turns") {
            return Box::pin(std::future::ready(Ok(Value::Null)));
        }
        let inner = self.inner.clone();
        let params = params.clone();
        Box::pin(async move {
            // The authority admitted the call, so it names a chat.
            let chat = params
                .get("chat")
                .and_then(Value::as_str)
                .ok_or_else(|| invalid("The call names no chat"))?;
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
                return chat_feed::read_turns(&inner.feed, chat, &events, limit, before)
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
            chat_feed::read_turn(&inner.feed, chat, &events, turn)
                .map_err(|unread| unread_error(unread, "turn"))
        })
    }

    fn apply(
        &self,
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
            "chat.send" => self.inner.send_turn(chat()?, &params),
            "ui.setState" => self.inner.set_pill(&self.plugin, &params),
            "context.bind" | "context.release" | "context.set" => {
                let account: Option<TurnAccount> =
                    serde_json::from_value(prepared).map_err(|error| failed(error.to_string()))?;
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
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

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
  if (method === 'migrate') {
    fs.writeFileSync(path.join(seen.hello.dataDir, 'migrated.txt'), params.from + '->' + params.to);
    return answer(id, null);
  }
  if (method === 'deactivate') {
    answer(id, null);
    return process.exit(0);
  }
  if (method !== 'command.invoke') return answer(id, null);
  if (params.command !== 'seen') seen.invoked.push(params);
  switch (params.command) {
    case 'switch':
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

    fn node() -> PathBuf {
        let path = std::env::var_os("PATH").expect("PATH");
        std::env::split_paths(&path)
            .map(|folder| folder.join("node.exe"))
            .find(|node| node.is_file())
            .expect("node.exe on PATH runs the test backends")
    }

    /// A package file of plugin `echo`.
    fn package(folder: &Path, version: &str, schema: u32) -> PathBuf {
        let manifest = json!({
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
        })
        .to_string();
        let script = format!("const VERSION = '{version}';\n{BACKEND}");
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
        shown: StateLock<Vec<Shown>>,
        sent: StateLock<Vec<(String, SentTurn)>>,
        /// The account of each chat that has a known one.
        accounts: StateLock<std::collections::HashMap<String, TurnAccount>>,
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

        fn show(&self, shown: Shown) {
            self.shown.lock().unwrap().push(shown);
        }

        fn eligible(&self, chat: &str) -> Wait<Result<(), String>> {
            let refused = (chat == "benchmark").then(|| "A benchmark's chat has no plugins".into());
            Box::pin(std::future::ready(refused.map_or(Ok(()), Err)))
        }

        fn events(&self, chat: &str) -> Wait<Result<Vec<Value>, String>> {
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
    }

    fn host() -> Host {
        let root = tempfile::tempdir().unwrap();
        let feed = Arc::new(ChatFeed::default());
        let changes = Arc::new(AtomicUsize::new(0));
        let counted = changes.clone();
        let node = node();
        let config = Config {
            root: root.path().to_path_buf(),
            app: Version::new(1, 0, 0),
            node: Box::new(move || Some(node.clone())),
            step: STEP,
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
            Box::new(move |_| {
                counted.fetch_add(1, Ordering::SeqCst);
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
        }
    }

    fn answer(confirmed: bool) -> Confirm {
        Box::new(move |_| Box::pin(std::future::ready(confirmed)))
    }

    async fn seen(host: &Host) -> Value {
        host.manager
            .invoke_with("echo", "seen", "c1", None, None)
            .await
            .unwrap()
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
        assert_eq!(manager.snapshot(), PluginHostSnapshot::default());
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
            manager.invoke_with("echo", "read", "c1", Some("a-r1"), None),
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
        // message and may not read it. Without a message it runs as well.
        let peek = manager
            .invoke_with("echo", "peek", "c1", Some("a-r1"), None)
            .await
            .unwrap();
        assert_eq!(peek["error"]["code"], "message_not_granted");
        manager
            .invoke_action("echo", "peek", "c1", None)
            .await
            .unwrap();
        // A command gets its args, and the switch is told where it stands.
        let args = json!({ "name": "Mira" });
        let echoed = manager
            .invoke_with("echo", "args", "c1", None, args.as_object().cloned())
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
            invoked[invoked.len() - 4..],
            [
                json!({ "command": "peek", "chat": "c1", "message": "a-r1" }),
                json!({ "command": "peek", "chat": "c1" }),
                json!({ "command": "args", "chat": "c1", "args": { "name": "Mira" } }),
                json!({ "command": "switch", "chat": "c1", "on": true }),
            ]
        );
        // A command run with no chat open goes to the plugin itself and
        // names no chat. The switch and a message action still need one.
        let echoed = manager
            .invoke_with("echo", "args", "", None, args.as_object().cloned())
            .await
            .unwrap();
        assert_eq!(echoed, args);
        let chatless = manager
            .invoke_with("echo", "seen", "", None, None)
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
        assert_eq!(manager.snapshot(), PluginHostSnapshot::default());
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
            .invoke_with("echo", "call", chat, None, args.as_object().cloned())
            .await
            .unwrap()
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
            .invoke_with("echo", "read", chat, Some("a-r1"), None)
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
            .invoke_with("echo", "seen", "long-50-6000", None, None)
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
                .invoke_with("echo", "form", "c1", None, args.as_object().cloned())
                .await;
            assert!(
                matches!(refused, Err(PluginError::Refused(_))),
                "{refused:?}"
            );
        }
        let args = json!({ "name": "Mira", "mood": "calm" });
        manager
            .invoke_with("echo", "form", "c1", None, args.as_object().cloned())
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

        // The plugin's turn is on its way to the window when Stop is pressed.
        assert_eq!(
            inner.send_turn("c1", params),
            Ok(json!({ "accepted": true }))
        );
        host.feed.turn_stopping("c1", "r1");
        assert!(inner.is_stopped("c1"));
        // It starts: the Stop stands, and the plugin starts nothing new.
        host.feed.own_turn_started("c1", "p1");
        assert!(inner.is_stopped("c1"));
        let refused = inner.send_turn("c1", params).unwrap_err();
        assert_eq!(refused["data"]["code"], "stopped", "{refused}");
        // The operator's turn ends the Stop, whatever the plugin asked for.
        host.feed.turn_started("c1", "r2");
        assert!(!inner.is_stopped("c1"));

        // A turn the app did not take changes nothing about the next Stop.
        let sealed = json!({ "text": "x", "sealed": true });
        assert!(inner.send_turn("c1", sealed.as_object().unwrap()).is_err());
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
    fn every_minor_of_host_api_1_agrees_on_the_newest_this_app_serves() {
        let app = Version::new(1, 0, 0);
        let host = super::super::manifest::Host {
            app: &app,
            api: &API,
            contributions: &CONTRIBUTIONS,
        };
        for wanted in ["^1.0", "^1.1", "^1.2"] {
            let manifest = json!({
                "id": "echo", "version": "1.0.0", "hostApi": wanted, "minApp": "1.0.0",
                "dataSchema": 1, "backend": { "kind": "node", "entry": "backend/main.js" },
            });
            let read = Manifest::read(manifest.to_string().as_bytes(), None, host).unwrap();
            assert_eq!(read.api, ApiVersion(1, 2), "{wanted}");
        }
        for method in [
            "chat.setDraft",
            "chat.submitAsOperator",
            "chat.turns",
            "notify.show",
            "chat.send",
        ] {
            assert!(READY.contains(&method), "{method}");
        }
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
            .invoke_with("companions", "companion-list", "c1", None, None)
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
}
