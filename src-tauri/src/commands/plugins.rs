//! The renderer's side of the plugin host: the commands of the Plugins page
//! and of the plugin controls in a chat, and the `plugin-state-changed` event
//! that carries the whole state after every change.
//!
//! Installing asks the operator in a native window first, which no script in
//! the app window can answer. Everything else here is the operator's own
//! click in Settings or in a chat.

use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tokio::sync::OnceCell;

use crate::services::agent_host::store::SessionStore;
use crate::services::agent_host::AgentHost;
use crate::services::managed_node::managed_node_bin_dir;
use crate::services::plugin_host::chat_feed::{self, ChatFeed};
use crate::services::plugin_host::context::{self, ContextPacks, TurnAccount};
use crate::services::plugin_host::decoration::{
    DecorationError, DecorationState, Key, ResourceKind,
};
use crate::services::plugin_host::drafts::Drafts;
use crate::services::plugin_host::manager::{
    Chats, Config, Confirm, Ineligible, InstallQuestion, PluginHostSnapshot, PluginInfo,
    PluginManager, SentTurn, Shown, Wait,
};
use crate::services::plugin_host::sidebar_visibility::{Change, PinAction};

/// Carries a [`PluginHostSnapshot`] to the renderer after every change.
pub const PLUGIN_STATE_EVENT: &str = "plugin-state-changed";
/// Dictated text for a chat's message box.
const DRAFT_SET_EVENT: &str = "plugin-draft-set";
/// Dictated text to send as the operator's own message.
const OPERATOR_SUBMIT_EVENT: &str = "plugin-operator-submit";
/// A notice a plugin shows.
const NOTIFICATION_EVENT: &str = "plugin-notification";
/// A turn a plugin starts in a chat on its own account.
const CHAT_SEND_EVENT: &str = "plugin-chat-send";
/// The time limit of each of a backend's start steps.
const START_STEP: Duration = Duration::from_secs(20);
/// How long a backend gets to leave when it is stopped.
const STOP_GRACE: Duration = Duration::from_secs(3);
/// How much of the package's SHA-256 the install question shows.
const SHOWN_DIGEST_CHARS: usize = 16;

/// The plugin host of the running app. It is registered at once and reads
/// what is installed on first use, off the thread that sets the app up.
pub struct PluginHost {
    app: AppHandle,
    root: PathBuf,
    feed: Arc<ChatFeed>,
    context: Arc<ContextPacks>,
    drafts: Arc<Drafts>,
    manager: OnceCell<Result<PluginManager, String>>,
}

impl PluginHost {
    /// Joins the agent host's taps to the feed. Nothing is read from disk.
    pub fn new(app: &AppHandle, root: &Path) -> Result<Self, String> {
        let feed = Arc::new(ChatFeed::default());
        chat_feed::install(feed.clone())?;
        let context = Arc::new(ContextPacks::default());
        context::install(context.clone())?;
        Ok(Self {
            app: app.clone(),
            root: root.to_path_buf(),
            feed,
            context,
            drafts: Arc::new(Drafts::default()),
            manager: OnceCell::new(),
        })
    }

    /// The manager, or why what is installed could not be read.
    async fn manager(&self) -> Result<&PluginManager, String> {
        let opened = self
            .manager
            .get_or_init(|| async {
                let config = Config {
                    root: self.root.clone(),
                    app: self.app.package_info().version.clone(),
                    node: Box::new({
                        let app = self.app.clone();
                        move || managed_node(&app)
                    }),
                    step: START_STEP,
                    grace: STOP_GRACE,
                };
                let chats = Arc::new(AppChats {
                    app: self.app.clone(),
                });
                let feed = self.feed.clone();
                let context = self.context.clone();
                let drafts = self.drafts.clone();
                let app = self.app.clone();
                let changed = Box::new(move |snapshot: PluginHostSnapshot| {
                    if let Err(error) = app.emit(PLUGIN_STATE_EVENT, snapshot) {
                        log::error!("[plugin-host] the plugin state was not sent: {error}");
                    }
                });
                // Checking each installed package against its hashes reads
                // every file of it.
                tokio::task::spawn_blocking(move || {
                    PluginManager::open(config, chats, feed, context, drafts, changed)
                })
                .await
                .map_err(|error| format!("The plugin host did not open: {error}"))?
                .map_err(|error| format!("The plugin host did not open: {error}"))
            })
            .await;
        opened.as_ref().map_err(Clone::clone)
    }

    /// Native notifications must not wait for startup or call the provider.
    pub(crate) fn decoration_cue(
        &self,
        key: &Key,
        id: &str,
    ) -> Result<(Vec<u8>, f64), DecorationError> {
        self.ready()?.decoration_cue(key, id)
    }

    pub(crate) fn decoration_volume(&self, key: &Key, id: &str) -> Result<f64, DecorationError> {
        self.ready()?.decoration_volume(key, id)
    }

    fn ready(&self) -> Result<&PluginManager, DecorationError> {
        self.manager
            .get()
            .and_then(|result| result.as_ref().ok())
            .ok_or(DecorationError::UNAVAILABLE)
    }

    /// Starts every plugin that is switched on, at app start.
    pub async fn start(&self) {
        match self.manager().await {
            Ok(manager) => manager.start_all().await,
            Err(error) => log::error!("[plugin-host] {error}"),
        }
    }

    /// The page of the window `window` loads anew, or the window is gone:
    /// the message boxes it showed are off screen, though none said so.
    pub fn window_left(&self, window: &str) {
        self.drafts.window_left(window);
    }

    /// Stops every backend, at app exit. A host that never opened has none.
    pub async fn shutdown(&self) {
        if let Some(Ok(manager)) = self.manager.get() {
            manager.shutdown().await;
        }
    }
}

/// The managed Node, when it is installed.
fn managed_node(app: &AppHandle) -> Option<PathBuf> {
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    Some(managed_node_bin_dir(app)?.join(name)).filter(|node| node.is_file())
}

/// What the chats of this app say about themselves.
struct AppChats {
    app: AppHandle,
}

async fn restore_stored_chat(store: &SessionStore, chat: &str) -> Result<bool, String> {
    let Some(record) = store.get_session(chat).await? else {
        return Ok(false);
    };
    if record.archived_at.is_some() {
        store.set_archived(chat, false).await?;
    }
    Ok(true)
}

impl Chats for AppChats {
    fn decoration_changed(&self, state: DecorationState) {
        if self
            .app
            .emit_to(
                tauri::EventTarget::webview("main"),
                "plugin-decoration-changed",
                state,
            )
            .is_err()
        {
            log::error!("[plugin-host] Decoration state delivery failed");
        }
    }

    fn set_archived(&self, chat: &str, archived: bool) -> Wait<Result<(), String>> {
        let (app, chat) = (self.app.clone(), chat.to_owned());
        Box::pin(async move {
            let host = app.state::<AgentHost>().get_or_start(&app).await?;
            host.store.set_archived(&chat, archived).await
        })
    }

    fn restore_chat(&self, chat: &str) -> Wait<Result<bool, String>> {
        let (app, chat) = (self.app.clone(), chat.to_owned());
        Box::pin(async move {
            let host = app.state::<AgentHost>().get_or_start(&app).await?;
            restore_stored_chat(&host.store, &chat).await
        })
    }

    fn eligible(&self, chat: &str) -> Wait<Result<(), Ineligible>> {
        let (app, chat) = (self.app.clone(), chat.to_string());
        Box::pin(async move {
            use Ineligible::{Chat, Unknown};
            let host = app.state::<AgentHost>().get_or_start(&app).await;
            let host = host.map_err(Unknown)?;
            let Some(record) = host.store.get_session(&chat).await.map_err(Unknown)? else {
                return Err(Chat("This chat does not exist".into()));
            };
            if record.hidden {
                return Err(Chat("Plugins cannot be used in a hidden chat".into()));
            }
            let owner = host.store.execution_owner(&chat).await.map_err(Unknown)?;
            if owner.is_some() {
                return Err(Chat(
                    "Plugins cannot be used in a chat a benchmark or a task owns".into(),
                ));
            }
            Ok(())
        })
    }

    fn events(&self, chat: &str) -> Wait<Result<Vec<Value>, String>> {
        let (app, chat) = (self.app.clone(), chat.to_string());
        Box::pin(async move {
            let host = app.state::<AgentHost>().get_or_start(&app).await?;
            // The chat's messages and tool calls. Reasoning and tool output
            // are left in the database.
            host.store.list_carryover_events(&chat).await
        })
    }

    fn account(&self, chat: &str) -> Wait<Result<Option<TurnAccount>, String>> {
        let (app, chat) = (self.app.clone(), chat.to_string());
        Box::pin(async move {
            let host = app.state::<AgentHost>().get_or_start(&app).await?;
            let Some(record) = host.store.get_session(&chat).await? else {
                return Ok(None);
            };
            let account = host
                .turn_account(&record.harness, record.account_id.as_deref())
                .await;
            Ok(Some(account))
        })
    }

    fn send(&self, chat: &str, turn: SentTurn) -> Result<(), String> {
        // The window sends it the way it sends any message that is not typed
        // there, so the chat shows it. It has no turn yet that the operator
        // cannot write beside, and none that leaves no history.
        if turn.sealed || turn.ephemeral {
            return Err("This app cannot run a sealed or an unrecorded turn yet".into());
        }
        self.app
            .emit(
                CHAT_SEND_EVENT,
                json!({ "sessionId": chat, "text": turn.text }),
            )
            .map_err(|error| format!("The turn did not reach the app's window: {error}"))
    }

    fn show(&self, shown: Shown) {
        let (event, payload) = match shown {
            Shown::Draft {
                chat,
                capture,
                text,
                revision,
            } => (
                DRAFT_SET_EVENT,
                json!({ "sessionId": chat, "capture": capture, "text": text, "revision": revision }),
            ),
            Shown::Submit {
                chat,
                capture,
                text,
                revision,
            } => (
                OPERATOR_SUBMIT_EVENT,
                json!({ "sessionId": chat, "capture": capture, "text": text, "revision": revision }),
            ),
            Shown::Notice {
                plugin,
                name,
                title,
                text,
                tone,
                chat,
            } => (
                NOTIFICATION_EVENT,
                json!({
                    "pluginId": plugin,
                    "name": name,
                    "title": title,
                    "text": text,
                    "tone": tone,
                    "sessionId": chat,
                }),
            ),
        };
        if let Err(error) = self.app.emit(event, payload) {
            log::error!("[plugin-host] {event} was not sent: {error}");
        }
    }
}

/// What the install question says.
fn install_text(question: &InstallQuestion) -> String {
    let mut text = format!("Install the plugin {} {}?", question.id, question.version);
    if let Some(from) = &question.replaces {
        text.push_str(&format!("\nIt replaces version {from}."));
    }
    if question.not_the_approved_package {
        text.push_str("\nThis is not the package that was approved for this version.");
    }
    let shown: String = question.sha256.chars().take(SHOWN_DIGEST_CHARS).collect();
    text.push_str(&format!("\n\nPackage SHA-256: {shown}…"));
    text.push_str("\n\nPermissions:");
    if question.permissions.is_empty() {
        text.push_str("\n  none");
    }
    for permission in &question.permissions {
        let new = if question.added.contains(permission) {
            " (new)"
        } else {
            ""
        };
        text.push_str(&format!("\n  {permission}{new}"));
    }
    if let Some(version) = &question.discards_data_of {
        text.push_str(&format!(
            "\n\nThe data kept for going back to version {version} will be deleted."
        ));
    }
    text.push_str(
        "\n\nA native plugin runs with your user rights and without an OS sandbox: \
         it can read and change everything you can. Install it only if you trust where it comes from.",
    );
    text
}

/// Asks the operator in a native window. Only the Install button installs:
/// Cancel, Esc and closing the window all refuse.
fn confirm_install(app: AppHandle) -> Confirm {
    Box::new(move |question| {
        Box::pin(async move {
            let (answer, answered) = tokio::sync::oneshot::channel();
            let mut dialog = app
                .dialog()
                .message(install_text(&question))
                .title("Install plugin")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "Install".into(),
                    "Cancel".into(),
                ));
            if let Some(window) = app.get_webview_window("main") {
                dialog = dialog.parent(&window);
            }
            dialog.show(move |confirmed| {
                let _ = answer.send(confirmed);
            });
            // A window that went away without an answer is a Cancel.
            answered.await.unwrap_or(false)
        })
    })
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PackRequest {
    key: Key,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct ResourceRequest {
    key: Key,
    kind: ResourceKind,
    id: String,
}

fn decoration_request<'a>(
    webview: &tauri::Webview,
    request: &'a tauri::ipc::Request<'_>,
) -> Result<&'a Value, DecorationError> {
    if webview.label() != "main" || webview.window().label() != "main" {
        return Err(DecorationError::DENIED);
    }
    match request.body() {
        tauri::ipc::InvokeBody::Json(body)
            if body.is_object() && body.get("key").is_none_or(Value::is_object) =>
        {
            Ok(body)
        }
        _ => Err(DecorationError::INVALID),
    }
}

#[tauri::command]
pub(crate) async fn plugin_decoration_state(
    webview: tauri::Webview,
    host: State<'_, PluginHost>,
    request: tauri::ipc::Request<'_>,
) -> Result<DecorationState, DecorationError> {
    if !decoration_request(&webview, &request)?
        .as_object()
        .is_some_and(Map::is_empty)
    {
        return Err(DecorationError::INVALID);
    }
    Ok(host
        .manager()
        .await
        .map_err(|_| DecorationError::UNAVAILABLE)?
        .decoration_state())
}

#[tauri::command]
pub(crate) async fn plugin_decoration_pack(
    webview: tauri::Webview,
    host: State<'_, PluginHost>,
    request: tauri::ipc::Request<'_>,
) -> Result<Value, DecorationError> {
    let body = decoration_request(&webview, &request)?;
    let PackRequest { key } =
        serde::Deserialize::deserialize(body).map_err(|_| DecorationError::INVALID)?;
    host.ready()?.decoration_pack(&key)
}

#[tauri::command]
pub(crate) async fn plugin_decoration_resource(
    webview: tauri::Webview,
    host: State<'_, PluginHost>,
    request: tauri::ipc::Request<'_>,
) -> Result<tauri::ipc::Response, DecorationError> {
    let body = decoration_request(&webview, &request)?;
    let ResourceRequest { key, kind, id } =
        serde::Deserialize::deserialize(body).map_err(|_| DecorationError::INVALID)?;
    host.ready()?
        .decoration_resource(&key, kind, &id)
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn plugin_list(host: State<'_, PluginHost>) -> Result<PluginHostSnapshot, String> {
    Ok(host.manager().await?.snapshot())
}

#[tauri::command]
pub async fn plugin_restore_chat(
    host: State<'_, PluginHost>,
    plugin_id: String,
    session_id: String,
) -> Result<bool, String> {
    host.manager()
        .await?
        .restore_chat(&plugin_id, &session_id)
        .await
}

#[tauri::command]
pub async fn plugin_sidebar_visibility_update(
    host: State<'_, PluginHost>,
    plugin_id: String,
    view_id: String,
    hidden_ids: Vec<String>,
    pin_action: PinAction,
    current_pin: Option<String>,
    reveal_after_save: Option<bool>,
) -> Result<(), String> {
    host.manager()
        .await?
        .change_visibility(
            &plugin_id,
            &view_id,
            Change::Update {
                hidden_ids,
                pin_action,
                current_pin,
                reveal: reveal_after_save.unwrap_or(false),
            },
        )
        .await
}

#[tauri::command]
pub async fn plugin_sidebar_visibility_unlock(
    host: State<'_, PluginHost>,
    plugin_id: String,
    view_id: String,
    pin: String,
) -> Result<(), String> {
    host.manager()
        .await?
        .change_visibility(&plugin_id, &view_id, Change::Unlock(pin))
        .await
}

#[tauri::command]
pub async fn plugin_sidebar_visibility_lock(
    host: State<'_, PluginHost>,
    plugin_id: String,
    view_id: String,
) -> Result<(), String> {
    host.manager()
        .await?
        .change_visibility(&plugin_id, &view_id, Change::Lock)
        .await
}

#[tauri::command]
pub async fn plugin_get(
    host: State<'_, PluginHost>,
    plugin_id: String,
) -> Result<PluginInfo, String> {
    host.manager()
        .await?
        .get(&plugin_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_install_package(
    app: AppHandle,
    host: State<'_, PluginHost>,
    package_path: String,
) -> Result<PluginInfo, String> {
    host.manager()
        .await?
        .install(Path::new(&package_path), confirm_install(app))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_set_enabled(
    host: State<'_, PluginHost>,
    plugin_id: String,
    enabled: bool,
) -> Result<PluginInfo, String> {
    host.manager()
        .await?
        .set_enabled(&plugin_id, enabled)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_rollback(
    host: State<'_, PluginHost>,
    plugin_id: String,
) -> Result<PluginInfo, String> {
    host.manager()
        .await?
        .rollback(&plugin_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_uninstall(
    host: State<'_, PluginHost>,
    plugin_id: String,
) -> Result<(), String> {
    host.manager()
        .await?
        .uninstall(&plugin_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_restart(
    host: State<'_, PluginHost>,
    plugin_id: String,
) -> Result<PluginInfo, String> {
    host.manager()
        .await?
        .restart(&plugin_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn plugin_set_chat_enabled(
    host: State<'_, PluginHost>,
    plugin_id: String,
    session_id: String,
    enabled: bool,
) -> Result<(), String> {
    host.manager()
        .await?
        .set_chat_enabled(&plugin_id, &session_id, enabled)
        .await
        .map_err(|error| error.to_string())
}

/// Runs a message action, the plugin's switch or one of its commands, and
/// answers what the backend answered. `args` is the object a command takes.
/// `on` starts or stops an action that does both, and a stop names in
/// `generation` the run its button was drawn from.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn plugin_invoke_action(
    host: State<'_, PluginHost>,
    plugin_id: String,
    action_id: String,
    session_id: String,
    message_id: Option<String>,
    args: Option<Value>,
    on: Option<bool>,
    generation: Option<u64>,
) -> Result<Value, String> {
    let args = command_args(args)?;
    host.manager()
        .await?
        .invoke_with(
            &plugin_id,
            &action_id,
            &session_id,
            message_id.as_deref(),
            args,
            on,
            generation,
        )
        .await
        .map_err(|error| error.to_string())
}

/// The `args` of a command: an object, or none.
fn command_args(args: Option<Value>) -> Result<Option<Map<String, Value>>, String> {
    match args {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Object(args)) => Ok(Some(args)),
        Some(_) => Err("The args of a plugin command are an object".into()),
    }
}

#[tauri::command]
pub async fn plugin_set_setting(
    host: State<'_, PluginHost>,
    plugin_id: String,
    key: String,
    value: Value,
) -> Result<PluginInfo, String> {
    host.manager()
        .await?
        .set_setting(&plugin_id, &key, value)
        .await
        .map_err(|error| error.to_string())
}

/// The operator changed the text of a chat's message box in the view
/// `view_id`, or the box came on screen there (`open`) or left it. A change
/// ends the capture that wrote there: what it heard before is refused. A
/// chat open in several views stays open until the last of them leaves. A
/// view belongs to the window that names it, and goes with that window's
/// page (see [`PluginHost::window_left`]). Answers the text's new revision.
#[tauri::command]
pub fn plugin_sync_draft(
    webview: tauri::Webview,
    host: State<'_, PluginHost>,
    session_id: String,
    view_id: String,
    open: bool,
) -> Option<u64> {
    let window = webview.label();
    if open {
        Some(host.drafts.operator_changed(&session_id, window, &view_id))
    } else {
        host.drafts.closed(&session_id, window, &view_id);
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_install_question_names_the_package_its_rights_and_the_risk() {
        let question = InstallQuestion {
            id: "echo".into(),
            version: "2.0.0".into(),
            sha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".into(),
            permissions: vec!["ui".into(), "chat.events:text".into()],
            added: vec!["chat.events:text".into()],
            replaces: Some("1.0.0".into()),
            not_the_approved_package: false,
            discards_data_of: None,
        };
        let text = install_text(&question);
        for part in [
            "echo 2.0.0",
            "replaces version 1.0.0",
            "SHA-256: 0123456789abcdef…",
            "\n  ui\n",
            "chat.events:text (new)",
            "user rights",
            "without an OS sandbox",
        ] {
            assert!(text.contains(part), "{part:?} is missing from:\n{text}");
        }
        assert!(!text.contains("0123456789abcdef0"));
    }

    #[test]
    fn the_args_of_a_command_are_an_object_or_none() {
        assert_eq!(command_args(None), Ok(None));
        assert_eq!(command_args(Some(Value::Null)), Ok(None));
        let args = serde_json::json!({ "name": "Mira" });
        assert_eq!(
            command_args(Some(args.clone())),
            Ok(args.as_object().cloned())
        );
        assert!(command_args(Some(serde_json::json!(["Mira"]))).is_err());
    }
}

#[cfg(test)]
#[tokio::test]
async fn plugin_host_restores_the_same_sqlite_row_and_reports_missing_chats() {
    let dir = crate::test_support::TempRoot::new();
    let store = SessionStore::open(&dir.path().join("sidebar.db"))
        .await
        .unwrap();
    dir.register(store.pool());
    sqlx::query("INSERT INTO sessions (id,harness,cwd,created_at,updated_at) VALUES ('test','test','.',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)")
        .execute(store.pool()).await.unwrap();
    store.set_archived("test", true).await.unwrap();
    assert!(store
        .get_session("test")
        .await
        .unwrap()
        .unwrap()
        .archived_at
        .is_some());
    assert!(restore_stored_chat(&store, "test").await.unwrap());
    let row = store.get_session("test").await.unwrap().unwrap();
    assert!(row.archived_at.is_none());
    assert!(restore_stored_chat(&store, "test").await.unwrap());
    assert_eq!(
        store.get_session("test").await.unwrap().unwrap().updated_at,
        row.updated_at
    );
    assert!(!restore_stored_chat(&store, "missing").await.unwrap());
    dir.close().await;
}
