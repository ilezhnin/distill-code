//! flockctl broker: the in-app command broker for the flockctl CLI.
//!
//! A lazily started, loopback-only HTTP server (`GET /v1/ping`, `POST
//! /v1/call`) that forwards commands over a request/response bridge into the
//! main-window renderer. The CLI finds it through a per-instance discovery
//! file written on start and removed on stop/exit, under the base folder the
//! host app names at `init` (the Flock root).
//!
//! Without the `server` feature this crate is an inert stub: build.rs still
//! generates the command permissions (so capability validation passes in
//! non-feature builds), but no runtime broker code — including `init` —
//! exists. Only the discovery path helpers below stay unconditional so the
//! app crate can compute paths without enabling the broker.

#[cfg(feature = "server")]
mod bridge;
mod discovery;
#[cfg(feature = "server")]
mod server;

pub use discovery::{
    agent_file_path, discovery_file_path, owner_pid_from_discovery_file_name, AGENT_DIR_NAME,
    DISCOVERY_DIR_NAME,
};

#[cfg(feature = "server")]
mod plugin {
    use crate::bridge::{Authority, Principal};
    use crate::bridge::{Bridge, BridgeError, BridgeRequest, BridgeResult};
    use crate::discovery;
    use crate::server::{
        self, BridgeDispatcher, ServerContext, ServerHandle, TimeoutStore, IN_FLIGHT_LIMIT,
    };
    use serde::Serialize;
    use std::collections::HashMap;
    use std::fmt;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;
    use tauri::plugin::TauriPlugin;
    use tauri::{AppHandle, Manager, RunEvent, Runtime, State};

    /// How the broker learns the folder its discovery file goes under: the
    /// host app decides (the Flock root, registered in its own setup), the
    /// plugin owns the names inside it. Asked at every broker start, not once
    /// at `init`, because the root exists only after the host's setup has run.
    type DiscoveryBase = Box<dyn Fn() -> Result<PathBuf, String> + Send + Sync>;

    #[derive(Serialize)]
    pub struct StartedEndpoint {
        pub port: u16,
    }

    #[derive(Debug, PartialEq, Eq)]
    pub enum AppCommandDispatchError {
        PluginNotInitialized,
        BridgeUnavailable,
        RendererDropped,
        Timeout,
        Command { code: String, message: String },
    }

    impl fmt::Display for AppCommandDispatchError {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            match self {
                Self::PluginNotInitialized => write!(f, "flockctl plugin is not initialized"),
                Self::BridgeUnavailable => write!(f, "app window unavailable"),
                Self::RendererDropped => write!(f, "renderer dropped flockctl command"),
                Self::Timeout => write!(f, "renderer timed out handling flockctl command"),
                Self::Command { code, message } => {
                    write!(f, "flockctl command failed ({code}): {message}")
                }
            }
        }
    }

    impl std::error::Error for AppCommandDispatchError {}

    pub struct FlockctlState {
        bridge: Arc<Bridge>,
        server: tokio::sync::Mutex<Option<ServerHandle>>,
        timeouts: Arc<TimeoutStore>,
        // Bumped per actual server start (not idempotent re-starts) and echoed
        // by /v1/ping, so the CLI can tell a restarted broker from the one the
        // discovery file describes.
        generation: AtomicU64,
        discovery_base: DiscoveryBase,
        discovery_file: Mutex<Vec<PathBuf>>,
        grants: Mutex<Option<server::GrantStore>>,
    }

    impl FlockctlState {
        fn new(discovery_base: DiscoveryBase) -> Self {
            Self {
                bridge: Arc::new(Bridge::new()),
                server: tokio::sync::Mutex::new(None),
                timeouts: Arc::new(TimeoutStore::new()),
                generation: AtomicU64::new(0),
                discovery_base,
                discovery_file: Mutex::new(Vec::new()),
                grants: Mutex::new(None),
            }
        }

        fn remove_discovery_file(&self) {
            if let Some(store) = self.grants.lock().unwrap().take() {
                *store.lock().unwrap() = None;
            }
            for path in self.discovery_file.lock().unwrap().drain(..) {
                discovery::remove_discovery_file(&path);
            }
        }
    }

    pub fn issue_session_grant<R: Runtime>(
        app: &AppHandle<R>,
        session: &str,
        attachment: &str,
    ) -> Result<String, String> {
        let state = app
            .try_state::<FlockctlState>()
            .ok_or("Broker unavailable")?;
        let slot = state.grants.lock().unwrap();
        let mut store = slot.as_ref().ok_or("Broker stopped")?.lock().unwrap();
        store
            .as_mut()
            .ok_or("Broker stopped")?
            .issue(session, attachment)
    }

    pub fn revoke_session_grant<R: Runtime>(app: &AppHandle<R>, session: &str) {
        if let Some(state) = app.try_state::<FlockctlState>() {
            if let Some(store) = state.grants.lock().unwrap().as_ref() {
                if let Some(grants) = store.lock().unwrap().as_mut() {
                    grants.revoke(session);
                }
            }
        }
    }

    pub fn checked_request<R: Runtime>(
        app: &AppHandle<R>,
        id: &str,
    ) -> Result<(Principal, String, serde_json::Value), String> {
        app.try_state::<FlockctlState>()
            .ok_or("Broker unavailable")?
            .bridge
            .checked(id)
    }

    /// Dispatch an app command through the same renderer registry that backs
    /// the flockctl CLI, without going through the loopback HTTP broker.
    pub async fn dispatch_app_command<R: Runtime>(
        app: AppHandle<R>,
        command: String,
        args: serde_json::Value,
        timeout_override: Option<Duration>,
    ) -> Result<serde_json::Value, AppCommandDispatchError> {
        let Some(state) = app.try_state::<FlockctlState>() else {
            return Err(AppCommandDispatchError::PluginNotInitialized);
        };
        let timeout = state.timeouts.command_timeout(
            &command,
            args.get("action").and_then(serde_json::Value::as_str),
            timeout_override.map(|t| t.as_millis() as u64),
        );
        let req = BridgeRequest {
            id: uuid::Uuid::new_v4().to_string(),
            command,
            args,
            timeout_ms: timeout.as_millis() as u64,
            authority: Authority::internal(),
        };
        resolve_dispatch_result(state.bridge.dispatch(&app, req, timeout).await)
    }

    fn resolve_dispatch_result(
        result: Result<BridgeResult, BridgeError>,
    ) -> Result<serde_json::Value, AppCommandDispatchError> {
        match result {
            Ok(result) if result.ok => Ok(result.data.unwrap_or(serde_json::Value::Null)),
            Ok(result) => {
                let (code, message) = result
                    .error
                    .map(|err| (err.code, err.message))
                    .unwrap_or_else(|| ("error".to_string(), "Command failed".to_string()));
                Err(AppCommandDispatchError::Command { code, message })
            }
            Err(BridgeError::Emit(_)) => Err(AppCommandDispatchError::BridgeUnavailable),
            Err(BridgeError::RendererDropped) => Err(AppCommandDispatchError::RendererDropped),
            Err(BridgeError::Timeout) => Err(AppCommandDispatchError::Timeout),
        }
    }

    /// Idempotent: returns the existing endpoint when already running (and
    /// leaves the discovery file and generation untouched).
    #[tauri::command]
    async fn start<R: Runtime>(
        app: AppHandle<R>,
        state: State<'_, FlockctlState>,
    ) -> Result<StartedEndpoint, String> {
        let mut server_slot = state.server.lock().await;
        if let Some(handle) = server_slot.as_ref() {
            return Ok(StartedEndpoint { port: handle.port });
        }
        // The CLI can only find the broker through the discovery file, so no
        // folder to write it in means no start at all.
        let base_dir = (state.discovery_base)()
            .map_err(|err| format!("failed to resolve the flockctl discovery folder: {err}"))?;
        let pid = std::process::id();
        let path = discovery::discovery_file_path(&base_dir, pid);
        let generation = state.generation.fetch_add(1, Ordering::Relaxed) + 1;
        let token = hex::encode(server::random::<32>()?);
        // Each server gets its own semaphore: graceful shutdown lets the
        // previous server's in-flight handlers outlive `stop`, and their
        // permits must release slots on that dead instance, not free up (and
        // over-admit against) the new server's semaphore.
        let ctx = Arc::new(ServerContext::new(
            BridgeDispatcher {
                app: app.clone(),
                bridge: state.bridge.clone(),
            },
            state.timeouts.clone(),
            Arc::new(tokio::sync::Semaphore::new(IN_FLIGHT_LIMIT)),
            generation,
            token.clone(),
        )?);
        let grants = ctx.grants.clone();
        let handle = server::start_server(ctx)
            .await
            .map_err(|err| format!("failed to start flockctl server: {err}"))?;
        let port = handle.port;

        // A failed write means a failed start, for the same reason.
        if let Err(err) = discovery::write_discovery_file(&path, port, pid, generation, &token) {
            *grants.lock().unwrap() = None;
            handle.shutdown();
            return Err(format!(
                "failed to write flockctl discovery file {}: {err}",
                path.display()
            ));
        }
        let agent = discovery::agent_file_path(&base_dir, pid);
        if let Err(err) = discovery::write_endpoint(&agent, port, pid, generation, None) {
            *grants.lock().unwrap() = None;
            handle.shutdown();
            discovery::remove_discovery_file(&path);
            return Err(format!("failed to publish agent endpoint: {err}"));
        }
        *state.grants.lock().unwrap() = Some(grants);
        *state.discovery_file.lock().unwrap() = vec![path, agent];

        *server_slot = Some(handle);
        log::info!("[flockctl] listening on 127.0.0.1:{port} (generation {generation})");
        Ok(StartedEndpoint { port })
    }

    #[derive(Serialize)]
    pub struct BrokerStatus {
        pub running: bool,
    }

    /// Read-only broker liveness, for any window's renderer. The broker and
    /// its lifecycle live in the main window, but availability is an
    /// app-global fact: popped-out session windows ask here instead of
    /// keeping a renderer-local copy that the main window would never update.
    #[tauri::command]
    async fn status(state: State<'_, FlockctlState>) -> Result<BrokerStatus, String> {
        let server_slot = state.server.lock().await;
        Ok(BrokerStatus {
            running: server_slot.is_some(),
        })
    }

    #[tauri::command]
    async fn stop(state: State<'_, FlockctlState>) -> Result<(), String> {
        let mut server_slot = state.server.lock().await;
        if let Some(handle) = server_slot.take() {
            let port = handle.port;
            handle.shutdown();
            state.remove_discovery_file();
            log::info!("[flockctl] stopped server on 127.0.0.1:{port}");
        }
        Ok(())
    }

    /// Per-command bridge timeouts, pushed by the renderer at broker start
    /// (the renderer owns command knowledge; the broker only stores the
    /// map). Clamped server-side.
    #[tauri::command]
    fn set_timeouts(state: State<'_, FlockctlState>, timeouts: HashMap<String, u64>) {
        let count = timeouts.len();
        state.timeouts.set(timeouts);
        log::info!("[flockctl] timeouts updated ({count} commands)");
    }

    #[tauri::command]
    fn submit_result(state: State<'_, FlockctlState>, result: BridgeResult) {
        state.bridge.resolve(result);
    }

    /// `discovery_base` names the folder the discovery file goes under
    /// (`<base>/flockctl/control-<pid>.json`); the host app passes its Flock
    /// root. It is asked at every broker start.
    pub fn init<R: Runtime>(
        discovery_base: impl Fn(&AppHandle<R>) -> Result<PathBuf, String> + Send + Sync + 'static,
    ) -> TauriPlugin<R> {
        tauri::plugin::Builder::new("flockctl")
            .invoke_handler(tauri::generate_handler![
                start,
                stop,
                status,
                set_timeouts,
                submit_result
            ])
            .setup(move |app, _api| {
                // No server start here: the renderer starts it lazily once the
                // experiment is enabled.
                let handle = app.clone();
                app.manage(FlockctlState::new(Box::new(move || {
                    discovery_base(&handle)
                })));
                Ok(())
            })
            .on_event(|app, event| {
                if let RunEvent::Exit = event {
                    if let Some(state) = app.try_state::<FlockctlState>() {
                        state.remove_discovery_file();
                    }
                }
            })
            .build()
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use crate::bridge::BridgeErrorBody;

        fn error_result(error: Option<BridgeErrorBody>) -> BridgeResult {
            BridgeResult {
                id: "request-id".to_string(),
                ok: false,
                data: None,
                error,
            }
        }

        #[test]
        fn maps_command_dispatch_errors() {
            assert_eq!(
                resolve_dispatch_result(Ok(error_result(Some(BridgeErrorBody {
                    code: "session_not_found".to_string(),
                    message: "No session".to_string(),
                })))),
                Err(AppCommandDispatchError::Command {
                    code: "session_not_found".to_string(),
                    message: "No session".to_string(),
                })
            );
            assert_eq!(
                resolve_dispatch_result(Ok(error_result(None))),
                Err(AppCommandDispatchError::Command {
                    code: "error".to_string(),
                    message: "Command failed".to_string(),
                })
            );
            assert_eq!(
                resolve_dispatch_result(Err(BridgeError::RendererDropped)),
                Err(AppCommandDispatchError::RendererDropped)
            );
            assert_eq!(
                resolve_dispatch_result(Err(BridgeError::Timeout)),
                Err(AppCommandDispatchError::Timeout)
            );
        }
    }
}

#[cfg(feature = "server")]
pub use bridge::Principal;
#[cfg(feature = "server")]
pub use plugin::{
    checked_request, dispatch_app_command, init, issue_session_grant, revoke_session_grant,
    AppCommandDispatchError,
};
