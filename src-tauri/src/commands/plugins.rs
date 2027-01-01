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
use tauri::{ipc::Channel, AppHandle, Emitter, Listener, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tokio::sync::OnceCell;

#[cfg(test)]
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

/// The plugin host of the running app. It is registered at once and reads
/// what is installed on first use, off the thread that sets the app up.
pub struct PluginHost {
    app: AppHandle,
    root: PathBuf,
    feed: Arc<ChatFeed>,
    context: Arc<ContextPacks>,
    drafts: Arc<Drafts>,
    manager: OnceCell<PluginManager>,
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
        self.manager
            .get_or_try_init(|| async {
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
                let host = self
                    .app
                    .state::<AgentHost>()
                    .get_or_start(&self.app)
                    .await?;
                let pool = host.store.pool().clone();
                let links = PluginManager::prepare_store(&self.root, &pool).await?;
                let manager = tokio::task::spawn_blocking(move || {
                    PluginManager::open(config, chats, feed, context, drafts, changed)
                })
                .await
                .map_err(|error| format!("The plugin host did not open: {error}"))?
                .map_err(|error| format!("The plugin host did not open: {error}"))?;
                manager.attach_store(pool, links)?;
                let startup = manager.clone();
                tokio::spawn(async move {
                    startup.start_all().await;
                });
                Ok::<_, String>(manager)
            })
            .await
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
        self.manager.get().ok_or(DecorationError::UNAVAILABLE)
    }

    /// Starts every plugin that is switched on, at app start.
    pub async fn start(&self) {
        if let Err(error) = self.manager().await {
            log::error!("[plugin-host] {error}");
        }
    }

    /// The page of the window `window` loads anew, or the window is gone:
    /// the message boxes it showed are off screen, though none said so.
    pub fn window_left(&self, window: &str) {
        self.drafts.window_left(window);
    }

    /// Stops every backend, at app exit. A host that never opened has none.
    pub async fn shutdown(&self) {
        if let Some(manager) = self.manager.get() {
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
            .emit_to(
                tauri::EventTarget::webview("main"),
                CHAT_SEND_EVENT,
                json!({ "sessionId": chat, "text": turn.text,"dispatchId":turn.dispatch_id,"pluginActivity":turn.plugin_activity }),
            )
            .map_err(|error| format!("The turn did not reach the app's window: {error}"))
    }

    fn show(&self, shown: Shown) -> Result<(), String> {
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
        self.app
            .emit(event, payload)
            .map_err(|_| format!("{event} was not sent"))
    }
}

// The renderer sends i18n.resolvedLanguage, never the wording of a trusted prompt.
fn spanish(language: Option<&str>) -> bool {
    language == Some("es")
}

fn history_disclosure(es: bool) -> &'static str {
    if es {
        "Lee mensajes anteriores, sustituye el historial habitual y puede añadir instrucciones ocultas en cada turno. Pueden influir en el uso de herramientas y no aparecen como mensajes tuyos."
    } else {
        "Reads earlier messages, replaces normal history and can add hidden background instructions each turn. These can influence tool use and do not appear as your messages."
    }
}

/// What the install question says.
fn install_text(question: &InstallQuestion, es: bool) -> String {
    let tr = |en: &'static str, spanish: &'static str| if es { spanish } else { en };
    let mut text = format!(
        "{} {} {}?",
        tr("Install the plugin", "¿Instalar el complemento"),
        question.id,
        question.version
    );
    if let Some(from) = &question.replaces {
        text.push_str(&format!(
            "\n{} {from}.",
            tr("It replaces version", "Sustituye a la versión")
        ));
    }
    if question.not_the_approved_package {
        text.push_str(tr(
            "\nThis is not the package that was approved for this version.",
            "\nEl paquete difiere del aprobado para esta versión.",
        ));
    }
    if let Some(terms) = &question.terms {
        text.push_str(tr(
            "\n\nPublisher's terms and restrictions\n",
            "\n\nCondiciones y restricciones del autor\n",
        ));
        text.push_str(if es { &terms.es } else { &terms.en });
    }
    let shown = question
        .sha256
        .as_bytes()
        .chunks(8)
        .map(String::from_utf8_lossy)
        .collect::<Vec<_>>()
        .join(" ");
    text.push_str(&format!(
        "\n\n{}: {shown}",
        tr("Package SHA-256", "SHA-256 del paquete")
    ));
    text.push_str(tr("\n\nPermissions:", "\n\nPermisos:"));
    if question.permissions.is_empty() {
        text.push_str(tr("\n  none", "\n  ninguno"));
    }
    for permission in &question.permissions {
        let new = if question.added.contains(permission) {
            tr(" (new)", " (nuevo)")
        } else {
            ""
        };
        text.push_str(&format!("\n  {permission}{new}"));
    }
    if question
        .permissions
        .iter()
        .any(|p| p == "chat.history:read")
    {
        text.push('\n');
        text.push_str(history_disclosure(es));
    }
    text.push_str(tr(
        "\nReview expires in 10 minutes.",
        "\nLa confirmación caduca en 10 minutos.",
    ));
    if let Some(version) = &question.discards_data_of {
        text.push_str(&if es {
            format!("\n\nSe eliminarán los datos guardados para volver a la versión {version}.")
        } else {
            format!("\n\nThe data kept for going back to version {version} will be deleted.")
        });
    }
    text.push_str(tr(
        "\n\nA native plugin runs with your user rights and without an OS sandbox: \
         it can read and change everything you can. Install it only if you trust where it comes from.",
        "\n\nUn complemento nativo se ejecuta con tus permisos y sin aislamiento del sistema operativo. Puede leer y cambiar todo lo que tú puedes. Instálalo solo si confías en su origen.",
    ));
    text
}

// The first button is the native default. Only the explicitly named action
// accepts, including when the platform reports a close or Escape as Cancel.
fn confirmation_buttons(action: &str, es: bool) -> MessageDialogButtons {
    let (cancel, close) = if es {
        ("Cancelar", "Cerrar")
    } else {
        ("Cancel", "Close")
    };
    MessageDialogButtons::YesNoCancelCustom(cancel.into(), action.into(), close.into())
}

fn confirmed(result: tauri_plugin_dialog::MessageDialogResult, action: &str) -> bool {
    matches!(result, tauri_plugin_dialog::MessageDialogResult::Custom(s) if s == action)
}

struct Confirmation {
    title: &'static str,
    message: String,
    action: &'static str,
    es: bool,
}

fn install_confirmation(question: &InstallQuestion, es: bool) -> Confirmation {
    Confirmation {
        title: if es {
            "Instalar complemento"
        } else {
            "Install plugin"
        },
        message: install_text(question, es),
        action: match (es, question.terms.is_some()) {
            (true, true) => "Aceptar e instalar",
            (true, false) => "Instalar",
            (false, true) => "Accept and install",
            (false, false) => "Install",
        },
        es,
    }
}

fn enable_confirmation(plugin_id: &str, es: bool) -> Confirmation {
    let question = if es {
        format!("¿Activar {plugin_id} en este chat?")
    } else {
        format!("Enable {plugin_id} in this chat?")
    };
    Confirmation {
        title: if es {
            "Activar complemento"
        } else {
            "Enable plugin"
        },
        message: format!("{question}\n\n{}", history_disclosure(es)),
        action: if es { "Activar" } else { "Enable" },
        es,
    }
}

async fn confirm_action(app: &AppHandle, prompt: Confirmation) -> bool {
    let Confirmation {
        title,
        message,
        action,
        es,
    } = prompt;
    let (answer, answered) = tokio::sync::oneshot::channel();
    let mut dialog = app
        .dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(confirmation_buttons(action, es));
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.parent(&window);
    }
    dialog.show_with_result(move |result| {
        let _ = answer.send(confirmed(result, action));
    });
    answered.await.unwrap_or(false)
}

// Dropping the confirmation future on timeout or shutdown also removes
// the listener, even if the renderer never answered.
struct ReviewListener<'a>(&'a AppHandle, tauri::EventId);

impl Drop for ReviewListener<'_> {
    fn drop(&mut self) {
        self.0.unlisten(self.1);
    }
}

fn confirm_install(app: AppHandle, review: Option<Channel<Value>>, es: bool) -> Confirm {
    Box::new(move |question| {
        Box::pin(async move {
            if let Some(terms) = &question.terms {
                let Some(review) = review else {
                    log::error!("Package terms require the review window");
                    return false;
                };
                let reply_to = format!("plugin-review-{}", uuid::Uuid::new_v4());
                let (send, receive) = tokio::sync::oneshot::channel();
                let _listener = ReviewListener(
                    &app,
                    app.once(reply_to.clone(), move |event| {
                        let _ = send.send(event.payload() == "true");
                    }),
                );
                if let Err(error) = review.send(json!({
                    "id": question.id, "version": question.version,
                    "summary": if es { &terms.es } else { &terms.en },
                    "files": terms.files, "replyTo": reply_to,
                })) {
                    log::error!("Could not display package terms: {error}");
                    return false;
                }
                if receive.await != Ok(true) {
                    return false;
                }
            }
            confirm_action(&app, install_confirmation(&question, es)).await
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

fn linked_chat_confirmation(result: &Value, es: bool) -> Result<Option<Confirmation>, String> {
    let prompt = match result["state"].as_str() {
        Some("review") => {
            let name = result["title"]
                .as_str()
                .unwrap_or_default()
                .chars()
                .filter(|c| {
                    !c.is_control()
                        && !matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
                })
                .take(120)
                .collect::<String>();
            let created = result["created"].as_str().ok_or("review_required")?;
            let chat = result["sessionId"].as_str().ok_or("review_required")?;
            let plugin = result["plugin"].as_str().ok_or("review_required")?;
            let switching = result["previous"].as_str().is_some_and(|old| old != chat);
            let mut message = String::new();
            if !result["archived"].is_null() {
                message.push_str(if es {
                    "Restaurar chat archivado\n"
                } else {
                    "Restore archived chat\n"
                });
            }
            let label = if es { "Creado" } else { "Created" };
            message.push_str(&format!("{name}\n{label}: {created}\nID: {chat}\n\n"));
            if switching {
                message.push_str(if es {
                    "Se sustituirá el vínculo anterior y se conservará el chat.\n"
                } else {
                    "This replaces the previous link. The old chat is kept.\n"
                });
            }
            message.push_str(&if es {
                format!("¿Conectar el elemento seleccionado de {plugin} a este chat y abrirlo? Saldrá de la lista general y no se archivará automáticamente.")
            } else {
                format!("Connect the selected {plugin} item to this chat and open it? It will leave the general list and stay out of automatic archiving.")
            });
            Confirmation {
                title: if es { "Reconectar chat" } else { "Reconnect chat" },
                message,
                action: if es { "Reconectar" } else { "Reconnect" },
                es,
            }
        }
        Some("replace") => Confirmation {
            title: if es { "Crear un chat nuevo" } else { "Create a new chat" },
            message: if es {
                "El chat vinculado ya no existe. ¿Crear otro chat para este elemento? Se conservará el historial guardado."
            } else {
                "The linked chat no longer exists. Create a new chat for this item? Saved history will be kept."
            }.into(),
            action: if es { "Crear chat" } else { "Create chat" },
            es,
        },
        _ => return Ok(None),
    };
    Ok(Some(prompt))
}

#[tauri::command]
pub(crate) async fn plugin_sidebar_start(
    webview: tauri::Webview,
    host: State<'_, PluginHost>,
    request: crate::services::plugin_host::sidebar_chats::Request,
    language: Option<String>,
) -> Result<Value, String> {
    if webview.label() != "main" || webview.window().label() != "main" {
        return Err("Main window required".into());
    }
    let manager = host.manager().await?;
    let result = manager.sidebar_start(request.clone(), None).await?;
    let Some(prompt) = linked_chat_confirmation(&result, spanish(language.as_deref()))? else {
        return Ok(result);
    };
    if !tokio::time::timeout(
        std::time::Duration::from_secs(600),
        confirm_action(&host.app, prompt),
    )
    .await
    .map_err(|_| "review_stale")?
    {
        return Err("cancelled".into());
    }
    manager.sidebar_start(request, Some(&result)).await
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
    webview: tauri::Webview,
    host: State<'_, PluginHost>,
    package_path: String,
    language: Option<String>,
    review: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<PluginInfo, String> {
    let review = review.map(|id| id.channel_on(webview));
    host.manager()
        .await?
        .install(
            Path::new(&package_path),
            confirm_install(app, review, spanish(language.as_deref())),
        )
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

fn is_main_webview(webview_label: &str, window_label: &str) -> bool {
    webview_label == "main" && window_label == "main"
}

async fn needs_chat_enable_confirmation(
    manager: &PluginManager,
    plugin: &PluginInfo,
    session_id: &str,
    enabled: bool,
    sidebar_ticket: Option<&str>,
    webview_label: &str,
    window_label: &str,
) -> bool {
    if !enabled || !plugin.permissions.iter().any(|p| p == "chat.history:read") {
        return false;
    }
    if !is_main_webview(webview_label, window_label) {
        return true;
    }
    !manager
        .can_skip_chat_enable_confirmation(
            &plugin.id,
            session_id,
            sidebar_ticket,
            &plugin.activation_id,
        )
        .await
}

#[tauri::command]
pub async fn plugin_set_chat_enabled(
    webview: tauri::Webview,
    host: State<'_, PluginHost>,
    plugin_id: String,
    session_id: String,
    enabled: bool,
    sidebar_ticket: Option<String>,
    language: Option<String>,
) -> Result<(), String> {
    let manager = host.manager().await?;
    let plugin = manager.get(&plugin_id).map_err(|e| e.to_string())?;
    if needs_chat_enable_confirmation(
        manager,
        &plugin,
        &session_id,
        enabled,
        sidebar_ticket.as_deref(),
        webview.label(),
        webview.window().label(),
    )
    .await
    {
        let prompt = enable_confirmation(&plugin_id, spanish(language.as_deref()));
        if !confirm_action(&host.app, prompt).await {
            return Err("cancelled".into());
        }
    }
    if let Some(ticket) = sidebar_ticket {
        if !enabled {
            return Err("Invalid sidebar ticket".into());
        }
        return manager
            .enable_pending(&plugin_id, &session_id, &ticket, &plugin.activation_id)
            .await;
    }
    manager
        .change_chat_enabled(&plugin_id, &session_id, enabled, &plugin.activation_id)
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
    webview: tauri::Webview,
    sidebar_ticket: Option<String>,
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
    if let Some(ticket) = sidebar_ticket {
        if webview.label() != "main"
            || webview.window().label() != "main"
            || message_id.is_some()
            || on.is_some()
            || generation.is_some()
        {
            return Err("Invalid sidebar start".into());
        }
        return host
            .manager()
            .await?
            .bind_item(
                &plugin_id,
                &action_id,
                &session_id,
                args.ok_or("Missing item")?,
                &ticket,
            )
            .await;
    }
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
    fn audit_l_5_control() {
        use tauri_plugin_dialog::MessageDialogResult::{Cancel, Custom};
        let MessageDialogButtons::YesNoCancelCustom(default, install, close) =
            confirmation_buttons("Install", false)
        else {
            panic!("expected the native three-button confirmation");
        };
        assert_eq!(default, "Cancel");
        for result in [Custom(default), Custom(close), Cancel] {
            assert!(!confirmed(result, "Install"));
        }
        assert!(confirmed(Custom(install), "Install"));
        let mut question = InstallQuestion {
            terms: None,
            id: "echo".into(),
            version: "2.0.0".into(),
            sha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".into(),
            permissions: vec!["ui".into(), "chat.events:text".into()],
            added: vec!["chat.events:text".into()],
            replaces: Some("1.0.0".into()),
            not_the_approved_package: false,
            discards_data_of: None,
        };
        let text = install_text(&question, false);
        for part in [
            "echo 2.0.0",
            "replaces version 1.0.0",
            "SHA-256: 01234567 89abcdef 01234567 89abcdef 01234567 89abcdef 01234567 89abcdef",
            "\n  ui\n",
            "chat.events:text (new)",
            "user rights",
            "without an OS sandbox",
        ] {
            assert!(text.contains(part), "{part:?} is missing from:\n{text}");
        }
        assert!(!text.contains("0123456789abcdef0"));
        question.sha256.replace_range(63.., "0");
        let changed = install_text(&question, false);
        assert_ne!(text, changed);
        assert!(changed.contains("01234567 89abcde0"));
        question.terms = Some(crate::services::plugin_host::manager::PackageTerms {
            en: "Uses are restricted.".into(),
            es: "Hay restricciones de uso.".into(),
            files: vec![],
        });
        let text = install_text(&question, false);
        assert!(text.contains("Uses are restricted."));
        assert!(text.contains("chat.events:text (new)"));
        let text = install_text(&question, true);
        for part in [
            "Hay restricciones de uso.",
            "versión 1.0.0",
            "SHA-256",
            "chat.events:text (nuevo)",
            "sin aislamiento",
        ] {
            assert!(text.contains(part), "{text}");
        }
        assert!(!confirmed(Cancel, "Aceptar e instalar"));
        assert!(!confirmed(Custom("Cerrar".into()), "Aceptar e instalar"));
    }

    fn check_prompt(prompt: &Confirmation, es: bool, english: (&str, &str), spanish: (&str, &str)) {
        use tauri_plugin_dialog::MessageDialogResult::{Cancel, Custom};

        let (title, action) = if es { spanish } else { english };
        assert_eq!(prompt.title, title);
        assert_eq!(prompt.action, action);
        let MessageDialogButtons::YesNoCancelCustom(default, accept, close) =
            confirmation_buttons(prompt.action, prompt.es)
        else {
            panic!("expected the native three-button confirmation");
        };
        assert_eq!(default, if es { "Cancelar" } else { "Cancel" });
        assert_eq!(close, if es { "Cerrar" } else { "Close" });
        for result in [Custom(default), Custom(close), Cancel] {
            assert!(!confirmed(result, action));
        }
        assert!(confirmed(Custom(accept), action));
    }

    fn check_language(text: &str, es: bool, pairs: &[(&str, &str)]) {
        for &(english, spanish) in pairs {
            let (expected, unwanted) = if es {
                (spanish, english)
            } else {
                (english, spanish)
            };
            assert!(text.contains(expected), "missing {expected:?} in {text}");
            assert!(
                !text.contains(unwanted),
                "unexpected {unwanted:?} in {text}"
            );
        }
    }

    #[test]
    fn history_consent_and_upgrade_use_only_the_resolved_language() {
        for (language, es) in [
            (None, false),
            (Some("fr"), false),
            (Some("en"), false),
            (Some("es"), true),
        ] {
            let resolved = spanish(language);
            let mut question = InstallQuestion {
                id: "echo".into(),
                version: "2.0.0".into(),
                sha256: "ab".repeat(32),
                permissions: vec!["chat.history:read".into()],
                added: vec!["chat.history:read".into()],
                replaces: Some("1.0.0".into()),
                not_the_approved_package: true,
                discards_data_of: Some("0.9.0".into()),
                terms: None,
            };
            check_prompt(
                &install_confirmation(&question, resolved),
                es,
                ("Install plugin", "Install"),
                ("Instalar complemento", "Instalar"),
            );
            question.terms = Some(crate::services::plugin_host::manager::PackageTerms {
                en: "Terms apply.".into(),
                es: "Se aplican condiciones.".into(),
                files: vec![],
            });
            let install = install_confirmation(&question, resolved);
            check_prompt(
                &install,
                es,
                ("Install plugin", "Accept and install"),
                ("Instalar complemento", "Aceptar e instalar"),
            );
            check_language(
                &install.message,
                es,
                &[
                    ("Install the plugin", "¿Instalar el complemento"),
                    ("replaces version 1.0.0", "Sustituye a la versión 1.0.0"),
                    ("not the package", "El paquete difiere"),
                    ("Publisher's terms", "Condiciones y restricciones"),
                    ("Terms apply.", "Se aplican condiciones."),
                    ("Package SHA-256", "SHA-256 del paquete"),
                    ("Permissions:", "Permisos:"),
                    ("chat.history:read (new)", "chat.history:read (nuevo)"),
                    (
                        "Review expires in 10 minutes.",
                        "La confirmación caduca en 10 minutos.",
                    ),
                    ("version 0.9.0 will be deleted", "Se eliminarán los datos"),
                    ("without an OS sandbox", "sin aislamiento"),
                ],
            );
            let enable = enable_confirmation("echo", resolved);
            check_prompt(
                &enable,
                es,
                ("Enable plugin", "Enable"),
                ("Activar complemento", "Activar"),
            );
            check_language(
                &enable.message,
                es,
                &[("Enable echo in this chat?", "¿Activar echo en este chat?")],
            );
            for prompt in [install, enable] {
                check_language(
                    &prompt.message,
                    es,
                    &[
                        ("Reads earlier messages", "Lee mensajes anteriores"),
                        ("hidden background instructions", "instrucciones ocultas"),
                        ("influence tool use", "influir en el uso de herramientas"),
                        (
                            "do not appear as your messages",
                            "no aparecen como mensajes tuyos",
                        ),
                    ],
                );
            }
        }
    }

    #[test]
    fn linked_chat_prompts_keep_metadata_and_warnings_in_one_language() {
        let review = json!({
            "state": "review", "sessionId": "c2", "previous": "c1", "plugin": "echo",
            "title": "A\n\u{202e}B", "created": "2026-01-01", "archived": "2026-03-01"
        });
        for es in [false, true] {
            let link = linked_chat_confirmation(&review, es).unwrap().unwrap();
            check_prompt(
                &link,
                es,
                ("Reconnect chat", "Reconnect"),
                ("Reconectar chat", "Reconectar"),
            );
            assert!(link.message.contains("\nAB\n"));
            assert!(link.message.contains("ID: c2"));
            check_language(
                &link.message,
                es,
                &[
                    ("Restore archived chat", "Restaurar chat archivado"),
                    ("Created: 2026-01-01", "Creado: 2026-01-01"),
                    ("The old chat is kept.", "se conservará el chat."),
                    (
                        "Connect the selected echo",
                        "¿Conectar el elemento seleccionado de echo",
                    ),
                    ("automatic archiving", "archivará automáticamente"),
                ],
            );
            let replace = linked_chat_confirmation(&json!({"state":"replace"}), es)
                .unwrap()
                .unwrap();
            check_prompt(
                &replace,
                es,
                ("Create a new chat", "Create chat"),
                ("Crear un chat nuevo", "Crear chat"),
            );
            check_language(
                &replace.message,
                es,
                &[
                    (
                        "The linked chat no longer exists.",
                        "El chat vinculado ya no existe.",
                    ),
                    (
                        "Saved history will be kept.",
                        "Se conservará el historial guardado.",
                    ),
                ],
            );
        }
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
    use crate::services::plugin_host::sidebar_chats::restore;
    sqlx::query("INSERT INTO plugin_links(plugin,view,item,ticket,activation,session,verified,expires) VALUES ('test','v','i','t','a','test',1,0)").execute(store.pool()).await.unwrap();
    store.set_archived("test", true).await.unwrap();
    assert!(store
        .get_session("test")
        .await
        .unwrap()
        .unwrap()
        .archived_at
        .is_some());
    assert!(restore(store.pool(), "test", "test").await.unwrap());
    let row = store.get_session("test").await.unwrap().unwrap();
    assert!(row.archived_at.is_none());
    assert!(restore(store.pool(), "test", "test").await.unwrap());
    assert_eq!(
        store.get_session("test").await.unwrap().unwrap().updated_at,
        row.updated_at
    );
    assert!(restore(store.pool(), "test", "missing").await.is_err());
    dir.close().await;
}

#[cfg(all(test, windows))]
#[tokio::test]
async fn chat_enable_confirmation_gates_webview_labels_and_sidebar_link_states() {
    use crate::services::plugin_host::sidebar_chats::Request;
    let (root, manager, db) =
        PluginManager::test_sidebar_manager_fixture(&[("other", true), ("plain", false)]).await;
    let echo = manager.get("echo").unwrap();
    let other = manager.get("other").unwrap();
    let plain = manager.get("plain").unwrap();

    // Disabling or plugins without chat.history:read never prompt.
    assert!(
        !needs_chat_enable_confirmation(&manager, &echo, "ordinary", false, None, "other", "other")
            .await
    );
    assert!(
        !needs_chat_enable_confirmation(&manager, &plain, "ordinary", true, None, "other", "other")
            .await
    );

    // Ordinary chat always prompts, even on main/main.
    assert!(
        needs_chat_enable_confirmation(&manager, &echo, "ordinary", true, None, "main", "main")
            .await
    );

    // Brand-new dedicated chat (created_here = 1, verified = 0).
    let mut list = json!([{"id":"item"},{"id":"reconnect","chatId":"ordinary"}]);
    manager
        .test_record_sidebar_list("echo", "seen", &mut list)
        .unwrap();
    let begin_item = || Request::Begin {
        plugin_id: "echo".into(),
        view_id: "shelf".into(),
        item_id: "item".into(),
    };
    let receipt = manager.sidebar_start(begin_item(), None).await.unwrap();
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

    // Main webview + main window skips for valid pending created_here = 1.
    assert!(
        !needs_chat_enable_confirmation(
            &manager,
            &echo,
            "fresh",
            true,
            Some(&ticket),
            "main",
            "main"
        )
        .await
    );
    // Non-main webview or non-main window MUST still prompt.
    assert!(
        needs_chat_enable_confirmation(
            &manager,
            &echo,
            "fresh",
            true,
            Some(&ticket),
            "child",
            "main"
        )
        .await
    );
    assert!(
        needs_chat_enable_confirmation(
            &manager,
            &echo,
            "fresh",
            true,
            Some(&ticket),
            "main",
            "secondary"
        )
        .await
    );
    // Cross-plugin attempt MUST still prompt.
    assert!(
        needs_chat_enable_confirmation(
            &manager,
            &other,
            "fresh",
            true,
            Some(&ticket),
            "main",
            "main"
        )
        .await
    );

    // Complete binding so verified = 1, then simulate real app restart so plugin.chats is empty.
    manager
        .enable_pending("echo", "fresh", &ticket, &echo.activation_id)
        .await
        .unwrap();
    let args = json!({"name":"item","bindChat":true})
        .as_object()
        .unwrap()
        .clone();
    manager
        .bind_item("echo", "args", "fresh", args, &ticket)
        .await
        .unwrap();
    manager.shutdown().await;
    let manager = PluginManager::test_reopen_sidebar_manager(root.path(), &db).await;
    let echo = manager.get("echo").unwrap();
    let other = manager.get("other").unwrap();
    assert!(manager.snapshot().chat_enabled.is_empty());

    // Verified link skips ONLY on main/main when unlocked and same plugin.
    assert!(
        !needs_chat_enable_confirmation(&manager, &echo, "fresh", true, None, "main", "main").await
    );
    assert!(
        needs_chat_enable_confirmation(&manager, &echo, "fresh", true, None, "other", "main").await
    );
    assert!(
        needs_chat_enable_confirmation(&manager, &echo, "fresh", true, None, "main", "other").await
    );
    assert!(
        needs_chat_enable_confirmation(&manager, &other, "fresh", true, None, "main", "main").await
    );

    // PIN-locked item MUST prompt; unlocking allows skip again.
    manager
        .change_visibility(
            "echo",
            "shelf",
            Change::Update {
                hidden_ids: vec!["item".into()],
                pin_action: PinAction::Set("123456".into()),
                current_pin: None,
                reveal: false,
            },
        )
        .await
        .unwrap();
    assert!(
        needs_chat_enable_confirmation(&manager, &echo, "fresh", true, None, "main", "main").await
    );
    manager
        .change_visibility("echo", "shelf", Change::Unlock("123456".into()))
        .await
        .unwrap();
    assert!(
        !needs_chat_enable_confirmation(&manager, &echo, "fresh", true, None, "main", "main").await
    );

    // Unverified created_here = 0 reconnection MUST prompt even on main/main.
    let mut list = json!([{"id":"item","chatId":"fresh"},{"id":"reconnect","chatId":"ordinary"}]);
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
    let pending_reconnect = manager
        .sidebar_start(begin_reconnect(), Some(&review))
        .await
        .unwrap();
    let reconnect_ticket = pending_reconnect["ticket"].as_str().unwrap();
    assert!(
        needs_chat_enable_confirmation(
            &manager,
            &echo,
            "ordinary",
            true,
            Some(reconnect_ticket),
            "main",
            "main"
        )
        .await
    );

    // plugin_switches reconnection MUST prompt even on main/main.
    sqlx::query("INSERT INTO sessions(id) VALUES('next')")
        .execute(&db)
        .await
        .unwrap();
    let mut list = json!([{"id":"item","chatId":"next"}]);
    manager
        .test_record_sidebar_list("echo", "seen", &mut list)
        .unwrap();
    let switch_review = manager.sidebar_start(begin_item(), None).await.unwrap();
    let pending_switch = manager
        .sidebar_start(begin_item(), Some(&switch_review))
        .await
        .unwrap();
    let switch_ticket = pending_switch["ticket"].as_str().unwrap();
    assert!(
        needs_chat_enable_confirmation(
            &manager,
            &echo,
            "next",
            true,
            Some(switch_ticket),
            "main",
            "main"
        )
        .await
    );

    manager.shutdown().await;
}
