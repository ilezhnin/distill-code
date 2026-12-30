//! Loopback-only HTTP broker for the flockctl CLI.
//!
//! Serves `GET /v1/ping` (generation/protocol handshake, and proof of the
//! selected credential for the caller's nonce) and `POST /v1/call`
//! (command dispatch over the renderer bridge). The browser header filter (any `Origin`, any `Sec-Fetch-*`, `Host`
//! mismatch) is a defense against browser-JS-to-localhost and DNS
//! rebinding, so it applies to every route.

use crate::bridge::{Authority, Bridge, BridgeError, BridgeRequest, BridgeResult, Principal};
use crate::discovery::PROTOCOL_VERSION;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::header::{HOST, ORIGIN};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use hmac::{Hmac, Mac};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, OnceLock, RwLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Runtime};
use tokio::sync::{oneshot, Semaphore};

pub const IN_FLIGHT_LIMIT: usize = 4;

const DEFAULT_COMMAND_TIMEOUT: Duration = Duration::from_secs(30);
const MIN_REQUEST_TIMEOUT: Duration = Duration::from_secs(1);
const MAX_COMMAND_TIMEOUT: Duration = Duration::from_secs(900);

/// Resolve the bridge timeout for a call: a request `timeout_ms` wins
/// (clamped to [`MIN_REQUEST_TIMEOUT`]..=[`MAX_COMMAND_TIMEOUT`]); otherwise
/// the renderer-pushed per-command timeout; otherwise the default.
fn command_timeout(request_timeout_ms: Option<u64>, configured: Option<Duration>) -> Duration {
    if let Some(ms) = request_timeout_ms {
        return Duration::from_millis(ms).clamp(MIN_REQUEST_TIMEOUT, MAX_COMMAND_TIMEOUT);
    }
    configured.map_or(DEFAULT_COMMAND_TIMEOUT, |timeout| {
        timeout.min(MAX_COMMAND_TIMEOUT)
    })
}

/// Abstraction over the bridge so the server is testable with a stub.
pub trait CommandDispatcher: Send + Sync + 'static {
    fn dispatch(
        &self,
        req: BridgeRequest,
        timeout: Duration,
    ) -> impl Future<Output = Result<BridgeResult, BridgeError>> + Send;
}

/// Production dispatcher: forwards through the bridge into the main window.
pub struct BridgeDispatcher<R: Runtime> {
    pub app: AppHandle<R>,
    pub bridge: Arc<Bridge>,
}

impl<R: Runtime> CommandDispatcher for BridgeDispatcher<R> {
    fn dispatch(
        &self,
        req: BridgeRequest,
        timeout: Duration,
    ) -> impl Future<Output = Result<BridgeResult, BridgeError>> + Send {
        let app = self.app.clone();
        let bridge = self.bridge.clone();
        async move { bridge.dispatch(&app, req, timeout).await }
    }
}

/// Per-command bridge timeouts pushed by the renderer via `set_timeouts`.
/// Without an entry a command falls back to [`DEFAULT_COMMAND_TIMEOUT`], so
/// the renderer pushes the map at broker start, before the first call.
#[derive(Default)]
pub struct TimeoutStore {
    timeouts: RwLock<HashMap<String, Duration>>,
}

impl TimeoutStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// Replaces the map; values are clamped to [`MAX_COMMAND_TIMEOUT`].
    pub fn set(&self, timeouts: HashMap<String, u64>) {
        let clamped = timeouts
            .into_iter()
            .map(|(command, ms)| (command, Duration::from_millis(ms).min(MAX_COMMAND_TIMEOUT)))
            .collect();
        *self.timeouts.write().unwrap() = clamped;
    }

    pub fn timeout_for(&self, command: &str) -> Option<Duration> {
        self.timeouts.read().unwrap().get(command).copied()
    }

    pub fn command_timeout(
        &self,
        command: &str,
        action: Option<&str>,
        request_timeout_ms: Option<u64>,
    ) -> Duration {
        let configured = action
            .and_then(|action| self.timeout_for(&format!("{command}.{action}")))
            .or_else(|| self.timeout_for(command));
        command_timeout(request_timeout_ms, configured)
    }
}

struct Grant {
    id: [u8; 16],
    session: String,
    attachment: String,
    lifetime: Arc<()>,
}

pub struct Grants {
    generation: u64,
    lifetime: Arc<()>,
    key: [u8; 32],
    live: HashMap<String, Grant>,
}

pub fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes)
        .map_err(|_| "Cannot obtain randomness for broker authentication".to_owned())?;
    Ok(bytes)
}

impl Grants {
    fn new(generation: u64) -> Result<Self, String> {
        Ok(Self {
            generation,
            lifetime: Arc::new(()),
            key: random()?,
            live: HashMap::new(),
        })
    }

    fn mac(&self, g: &Grant) -> Hmac<Sha256> {
        let mut mac = Hmac::<Sha256>::new_from_slice(&self.key).expect("fixed key size");
        mac.update(b"flockctl/session/v9\0");
        mac.update(&self.generation.to_be_bytes());
        mac.update(&(g.session.len() as u32).to_be_bytes());
        mac.update(g.session.as_bytes());
        mac.update(&g.id);
        mac
    }

    fn credential(&self, id: &str, g: &Grant) -> String {
        format!(
            "v9.{id}.{}",
            hex::encode(self.mac(g).finalize().into_bytes())
        )
    }

    pub fn revoke(&mut self, session: &str) {
        self.live.retain(|_, g| g.session != session);
    }

    pub fn issue(&mut self, session: &str, attachment: &str) -> Result<String, String> {
        if session.is_empty() || attachment.is_empty() || session.len() > u32::MAX as usize {
            return Err("Missing session attachment".into());
        }
        if let Some((id, g)) = self
            .live
            .iter()
            .find(|(_, g)| g.session == session && g.attachment == attachment)
        {
            return Ok(self.credential(id, g));
        }
        self.revoke(session);
        let g = Grant {
            id: random()?,
            session: session.into(),
            attachment: attachment.into(),
            lifetime: Arc::new(()),
        };
        let id = hex::encode(g.id);
        let token = self.credential(&id, &g);
        self.live.insert(id, g);
        Ok(token)
    }

    fn verify(&self, token: &str) -> Option<Authority> {
        let (id, tag) = token.strip_prefix("v9.")?.split_once('.')?;
        let g = self.live.get(id)?;
        if tag.len() != 64 || tag.bytes().any(|c| c.is_ascii_uppercase()) {
            return None;
        }
        self.mac(g).verify_slice(&hex::decode(tag).ok()?).ok()?;
        Some(Authority {
            principal: Principal::Agent {
                session_id: g.session.clone(),
            },
            generation: Some(Arc::downgrade(&self.lifetime)),
            grant: Some(Arc::downgrade(&g.lifetime)),
        })
    }
}

pub type GrantStore = Arc<std::sync::Mutex<Option<Grants>>>;

pub struct ServerContext<D> {
    pub grants: GrantStore,
    dispatcher: D,
    timeouts: Arc<TimeoutStore>,
    // Global in-flight cap: the bridge holds a permit for the full command
    // timeout, so an unresponsive renderer can pin at most the semaphore's
    // size ([`IN_FLIGHT_LIMIT`] in production) in calls. Owned permits stay
    // bound to this semaphore, so handlers outliving a server restart release
    // against their own instance, never the next server's.
    inflight: Arc<Semaphore>,
    generation: u64,
    // What a call must carry: written to the discovery file, which only
    // the operator's own processes can read. Never logged, never echoed.
    token: String,
    // Set by `start_server` once the listener is bound, before any request.
    port: OnceLock<u16>,
}

impl<D: CommandDispatcher> ServerContext<D> {
    pub fn new(
        dispatcher: D,
        timeouts: Arc<TimeoutStore>,
        inflight: Arc<Semaphore>,
        generation: u64,
        token: String,
    ) -> Result<Self, String> {
        Ok(Self {
            grants: Arc::new(std::sync::Mutex::new(Some(Grants::new(generation)?))),
            dispatcher,
            timeouts,
            inflight,
            generation,
            token,
            port: OnceLock::new(),
        })
    }
}

/// Handle to a running server. Dropping it (or calling [`Self::shutdown`])
/// gracefully shuts the server down.
pub struct ServerHandle {
    pub port: u16,
    shutdown: oneshot::Sender<()>,
}

impl ServerHandle {
    pub fn shutdown(self) {
        let _ = self.shutdown.send(());
    }
}

/// Bind 127.0.0.1:0 and serve the v1 router until shut down.
pub async fn start_server<D: CommandDispatcher>(
    ctx: Arc<ServerContext<D>>,
) -> std::io::Result<ServerHandle> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await?;
    let port = listener.local_addr()?.port();
    let _ = ctx.port.set(port);
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let router = build_router(ctx);
    tokio::spawn(async move {
        let serve = axum::serve(listener, router).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        if let Err(err) = serve.await {
            log::error!("[flockctl] server error: {err}");
        }
    });
    Ok(ServerHandle {
        port,
        shutdown: shutdown_tx,
    })
}

pub fn build_router<D: CommandDispatcher>(ctx: Arc<ServerContext<D>>) -> Router {
    Router::new()
        .route("/v1/ping", get(handle_ping::<D>))
        .route("/v1/call", post(handle_call::<D>))
        .with_state(ctx)
}

/// Reject requests that look like they came from a browser (any `Origin` or
/// `Sec-Fetch-*` header) or through DNS rebinding (`Host` other than our
/// loopback bind). Applied by every handler before anything else.
fn forbidden_header_response<D>(ctx: &ServerContext<D>, headers: &HeaderMap) -> Option<Response> {
    let violation = if headers.contains_key(ORIGIN) {
        Some("Origin header not allowed".to_string())
    } else if headers
        .keys()
        .any(|name| name.as_str().starts_with("sec-fetch-"))
    {
        Some("Sec-Fetch-* headers not allowed".to_string())
    } else {
        let expected = format!("127.0.0.1:{}", ctx.port.get().copied().unwrap_or(0));
        match headers.get(HOST).and_then(|value| value.to_str().ok()) {
            Some(host) if host == expected => None,
            _ => Some(format!("Host must be {expected}")),
        }
    };
    violation.map(|message| {
        log::warn!("[flockctl] rejected request: {message}");
        error_response(StatusCode::FORBIDDEN, "forbidden", &message)
    })
}

/// The header a call carries the discovery file's token in.
pub const TOKEN_HEADER: &str = "x-flock-token";

const SESSION_HEADER: &str = "x-flock-session-token";
const GRANT_HEADER: &str = "x-flock-grant";

fn unauthorized() -> Response {
    error_response(
        StatusCode::UNAUTHORIZED,
        "unauthorized",
        "Invalid or expired credential. Refresh the session and use the current session token.",
    )
}

fn authenticate<D>(ctx: &ServerContext<D>, headers: &HeaderMap) -> Option<Authority> {
    if headers.contains_key(GRANT_HEADER)
        || headers.get_all(TOKEN_HEADER).iter().count()
            + headers.get_all(SESSION_HEADER).iter().count()
            != 1
    {
        return None;
    }
    let store = ctx.grants.lock().unwrap();
    let grants = store.as_ref()?;
    if let Some(value) = headers.get(SESSION_HEADER) {
        return grants.verify(value.to_str().ok()?);
    }
    (!ctx.token.is_empty()
        && same_bytes(ctx.token.as_bytes(), headers.get(TOKEN_HEADER)?.as_bytes()))
    .then(|| Authority {
        principal: Principal::Operator,
        generation: Some(Arc::downgrade(&grants.lifetime)),
        grant: None,
    })
}

/// Compares without stopping at the first difference, so the time a
/// refusal takes says nothing about how much of a guess was right.
fn same_bytes(expected: &[u8], given: &[u8]) -> bool {
    expected.len() == given.len()
        && expected
            .iter()
            .zip(given)
            .fold(0u8, |difference, (a, b)| difference | (a ^ b))
            == 0
}

/// The header a ping carries the caller's nonce in.
pub const NONCE_HEADER: &str = "x-flock-nonce";

const NONCE_HEX_DIGITS: usize = 64;

/// What only a holder of `token` can answer to `nonce`: lowercase hex
/// SHA-256 of `<token>:<nonce>`. The CLI checks it before it sends the token
/// anywhere, so a process that took the port of an app that quit cannot pass
/// for the app its discovery file names. The CLI's copy of the formula is in
/// crates/flockctl/src/broker_proof.rs; a test below holds the two together.
fn ping_proof(token: &str, nonce: &str) -> String {
    format!("{:x}", Sha256::digest(format!("{token}:{nonce}")))
}

async fn handle_ping<D: CommandDispatcher>(
    State(ctx): State<Arc<ServerContext<D>>>,
    headers: HeaderMap,
) -> Response {
    if let Some(rejection) = forbidden_header_response(&ctx, &headers) {
        return rejection;
    }
    let mut answer = json!({
        "generation": ctx.generation,
        "protocolVersion": PROTOCOL_VERSION,
    });
    if headers.contains_key(TOKEN_HEADER)
        || headers.contains_key(SESSION_HEADER)
        || headers.get_all(GRANT_HEADER).iter().count() > 1
        || headers.get_all(NONCE_HEADER).iter().count() > 1
    {
        return unauthorized();
    }
    let store = ctx.grants.lock().unwrap();
    let Some(grants) = store.as_ref() else {
        return unauthorized();
    };
    let credential = if let Some(value) = headers.get(GRANT_HEADER) {
        let Some((id, g)) = value
            .to_str()
            .ok()
            .and_then(|id| grants.live.get_key_value(id))
        else {
            return unauthorized();
        };
        grants.credential(id, g)
    } else {
        ctx.token.clone()
    };
    if let Some(value) = headers.get(NONCE_HEADER) {
        let Some(nonce) = value.to_str().ok().filter(|n| {
            n.len() == NONCE_HEX_DIGITS
                && n.bytes()
                    .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        }) else {
            return error_response(
                StatusCode::BAD_REQUEST,
                "bad_request",
                "Expected 64 lowercase hex digits for the nonce",
            );
        };
        if !credential.is_empty() {
            answer["proof"] = Value::String(ping_proof(&credential, nonce));
        }
    }
    Json(answer).into_response()
}

// Unknown body fields are ignored (serde's default), so additions to the wire
// format stay backward-compatible with older brokers.
#[derive(Deserialize)]
struct CallBody {
    command: String,
    #[serde(default = "empty_object")]
    args: Value,
    #[serde(default)]
    timeout_ms: Option<u64>,
    // Ignore all outer identity claims. Only the authenticated headers count.
}

fn empty_object() -> Value {
    json!({})
}

async fn handle_call<D: CommandDispatcher>(
    State(ctx): State<Arc<ServerContext<D>>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Some(rejection) = forbidden_header_response(&ctx, &headers) {
        return rejection;
    }
    let Some(authority) = authenticate(&ctx, &headers) else {
        return unauthorized();
    };

    let call = match serde_json::from_slice::<CallBody>(&body) {
        Ok(call) => call,
        Err(_) => {
            return error_response(
                StatusCode::BAD_REQUEST,
                "bad_request",
                "invalid request body",
            );
        }
    };
    if [
        "session_token",
        "sessionToken",
        "actor",
        "agent",
        "principal",
        "fromAgent",
    ]
    .iter()
    .any(|key| call.args.get(key).is_some())
    {
        return unauthorized();
    }
    if !call.args.is_object() {
        return error_response(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "args must be an object",
        );
    }

    let command = call.command;
    let started = Instant::now();

    let Some(_permit) = ctx.inflight.clone().try_acquire_owned().ok() else {
        log_call(&command, "busy", started);
        return error_response(
            StatusCode::TOO_MANY_REQUESTS,
            "busy",
            "too many concurrent app commands; retry shortly",
        );
    };

    let action = call.args.get("action").and_then(Value::as_str);
    let timeout = ctx
        .timeouts
        .command_timeout(&command, action, call.timeout_ms);
    let request = BridgeRequest {
        id: uuid::Uuid::new_v4().to_string(),
        command: command.clone(),
        args: call.args,
        // The renderer derives its deadline from the same resolved timeout
        // the broker waits on, so a request override cannot skew them apart.
        timeout_ms: timeout.as_millis() as u64,
        authority,
    };
    let outcome = ctx.dispatcher.dispatch(request, timeout).await;

    match outcome {
        Ok(result) if result.ok => {
            log_call(&command, "ok", started);
            Json(json!({ "ok": true, "result": result.data.unwrap_or(Value::Null) }))
                .into_response()
        }
        Ok(result) => {
            let (code, message) = result
                .error
                .map(|err| (err.code, err.message))
                .unwrap_or_else(|| ("error".to_string(), "Command failed".to_string()));
            if code == "unauthorized" {
                return unauthorized();
            }
            let (code, message) = match code.as_str() {
                "session_not_allowed" => ("forbidden", message.as_str()),
                "unknown_command" => ("unknown_command", "Unknown command"),
                "invalid_args" => (
                    "invalid_args",
                    "Invalid command arguments. Check the command help.",
                ),
                _ => (code.as_str(), message.as_str()),
            };
            log_call(&command, code, started);
            // Command-level failures are a successful broker exchange: 200.
            error_response(StatusCode::OK, code, message)
        }
        Err(BridgeError::Timeout) => {
            log_call(&command, "timeout", started);
            error_response(
                StatusCode::GATEWAY_TIMEOUT,
                "timeout",
                "App did not respond (renderer busy or closed)",
            )
        }
        Err(err @ (BridgeError::Emit(_) | BridgeError::RendererDropped)) => {
            if let BridgeError::Emit(err) = &err {
                log::warn!("[flockctl] emit to main window failed: {err}");
            }
            log_call(&command, "renderer_unavailable", started);
            error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "app_unavailable",
                "App window unavailable",
            )
        }
    }
}

fn error_response(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(json!({ "ok": false, "error": { "code": code, "message": message } })),
    )
        .into_response()
}

/// Caller-controlled text reaches logs only truncated and with control
/// characters replaced, so it cannot forge log lines or dump prompt text.
fn sanitize_for_log(text: &str, max_chars: usize) -> String {
    text.chars()
        .take(max_chars)
        .map(|c| if c.is_control() { '?' } else { c })
        .collect()
}

// Never log raw args (they may contain prompt text). `command` is
// caller-controlled free text, so it is sanitized.
fn log_call(command: &str, result_code: &str, started: Instant) {
    let command = sanitize_for_log(command, 32);
    let duration_ms = started.elapsed().as_millis();
    log::info!(
        "[flockctl] /v1/call command={command} result={result_code} duration_ms={duration_ms}"
    );
}

// The CLI's side of the ping proof, compiled from the CLI crate's own source
// so the test below runs the CLI's check against this broker.
#[cfg(test)]
#[path = "../../../crates/flockctl/src/broker_proof.rs"]
mod cli_broker_proof;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bridge::BridgeErrorBody;
    use tokio::sync::{mpsc, Notify};

    const TEST_GENERATION: u64 = 3;
    const TEST_TOKEN: &str = "invented-control-token";

    #[derive(Clone)]
    enum StubBehavior {
        Echo,
        CommandError {
            code: String,
            message: String,
        },
        BridgeTimeout,
        RendererDropped,
        Block {
            entered: mpsc::UnboundedSender<()>,
            release: Arc<Notify>,
        },
    }

    struct StubDispatcher(StubBehavior);

    impl CommandDispatcher for StubDispatcher {
        fn dispatch(
            &self,
            req: BridgeRequest,
            timeout: Duration,
        ) -> impl Future<Output = Result<BridgeResult, BridgeError>> + Send {
            let behavior = self.0.clone();
            async move {
                match behavior {
                    StubBehavior::Echo => Ok(BridgeResult {
                        id: req.id,
                        ok: true,
                        data: Some(json!({
                            "command": req.command,
                            "args": req.args,
                            "timeoutMs": timeout.as_millis() as u64,
                            "requestTimeoutMs": req.timeout_ms,
                            "principal":req.authority.principal,
                        })),
                        error: None,
                    }),
                    StubBehavior::CommandError { code, message } => Ok(BridgeResult {
                        id: req.id,
                        ok: false,
                        data: None,
                        error: Some(BridgeErrorBody { code, message }),
                    }),
                    StubBehavior::BridgeTimeout => Err(BridgeError::Timeout),
                    StubBehavior::RendererDropped => Err(BridgeError::RendererDropped),
                    StubBehavior::Block { entered, release } => {
                        // Register the wakeup before signaling `entered` so the
                        // test can use `notify_waiters()` to release every
                        // parked call without a registration race.
                        let notified = release.notified();
                        tokio::pin!(notified);
                        notified.as_mut().enable();
                        let _ = entered.send(());
                        notified.await;
                        Ok(BridgeResult {
                            id: req.id,
                            ok: true,
                            data: Some(json!("released")),
                            error: None,
                        })
                    }
                }
            }
        }
    }

    struct TestServer {
        base: String,
        _handle: ServerHandle,
        grants: GrantStore,
    }

    struct Limits {
        permits: usize,
    }

    impl Default for Limits {
        fn default() -> Self {
            Self {
                permits: IN_FLIGHT_LIMIT,
            }
        }
    }

    async fn spawn_server(behavior: StubBehavior, limits: Limits) -> TestServer {
        let timeouts = Arc::new(TimeoutStore::new());
        timeouts.set(HashMap::from([("sessions".to_string(), 60_000)]));
        let ctx = Arc::new(
            ServerContext::new(
                StubDispatcher(behavior),
                timeouts,
                Arc::new(Semaphore::new(limits.permits)),
                TEST_GENERATION,
                TEST_TOKEN.to_string(),
            )
            .unwrap(),
        );
        let grants = ctx.grants.clone();
        let handle = start_server(ctx).await.unwrap();
        TestServer {
            base: format!("http://127.0.0.1:{}", handle.port),
            _handle: handle,
            grants,
        }
    }

    async fn post_call(base: &str, body: &Value) -> reqwest::Response {
        reqwest::Client::new()
            .post(format!("{base}/v1/call"))
            .header(TOKEN_HEADER, TEST_TOKEN)
            .json(body)
            .send()
            .await
            .unwrap()
    }

    fn call_body(command: &str, args: Value) -> Value {
        json!({ "command": command, "args": args })
    }

    #[tokio::test]
    async fn ping_echoes_generation_and_protocol_version() {
        let server = spawn_server(StubBehavior::Echo, Limits::default()).await;
        let response = reqwest::get(format!("{}/v1/ping", server.base))
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        let body: Value = response.json().await.unwrap();
        assert_eq!(body["generation"], TEST_GENERATION);
        assert_eq!(body["protocolVersion"], PROTOCOL_VERSION);
        // No nonce, no proof.
        assert!(body.get("proof").is_none());
    }

    /// The two sides of the proof in one test: the CLI's own nonce, header
    /// name, answer shape and check, compiled from the CLI crate's source,
    /// against this broker over a real socket. A change to the formula or a
    /// name on either side fails here.
    #[tokio::test]
    async fn the_clis_proof_check_accepts_this_broker_and_only_for_its_nonce() {
        use super::cli_broker_proof as cli;

        let server = spawn_server(StubBehavior::Echo, Limits::default()).await;
        let nonce = cli::new_nonce().unwrap();
        let response = reqwest::Client::new()
            .get(format!("{}/v1/ping", server.base))
            .header(cli::NONCE_HEADER, &nonce)
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
        let text = response.text().await.unwrap();
        assert!(!text.contains(TEST_TOKEN));
        let ping: cli::PingResponse = serde_json::from_str(&text).unwrap();
        assert_eq!(ping.generation, TEST_GENERATION);
        assert_eq!(ping.protocol_version, PROTOCOL_VERSION);
        let proof = ping.proof.as_deref();
        assert!(cli::proves_token(TEST_TOKEN, &nonce, proof));
        assert!(proof == Some(cli::expected_proof(TEST_TOKEN, &nonce).as_str()));

        // It proves this token for this nonce, and nothing else.
        assert!(!cli::proves_token("another-token", &nonce, proof));
        let other_nonce = cli::new_nonce().unwrap();
        assert_ne!(other_nonce, nonce);
        assert!(!cli::proves_token(TEST_TOKEN, &other_nonce, proof));
    }

    /// The proof is only ever computed over the nonce shape the CLI sends.
    #[tokio::test]
    async fn a_nonce_that_is_not_bounded_hex_is_refused() {
        let server = spawn_server(StubBehavior::Echo, Limits::default()).await;
        let client = reqwest::Client::new();
        for nonce in [
            String::new(),
            "not-hex".to_string(),
            "a".repeat(NONCE_HEX_DIGITS - 1),
            "g".repeat(64),
            "a".repeat(NONCE_HEX_DIGITS + 1),
        ] {
            let response = client
                .get(format!("{}/v1/ping", server.base))
                .header(NONCE_HEADER, &nonce)
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), 400, "{nonce:?}");
            let body: Value = response.json().await.unwrap();
            assert_eq!(body["error"]["code"], "bad_request");
            assert!(body.get("proof").is_none());
        }
    }

    #[tokio::test]
    async fn origin_header_is_rejected_on_all_routes() {
        let server = spawn_server(StubBehavior::Echo, Limits::default()).await;
        let client = reqwest::Client::new();

        // A browser gets no proof either, nonce or not.
        let ping = client
            .get(format!("{}/v1/ping", server.base))
            .header("Origin", "https://evil.example")
            .header(NONCE_HEADER, "ab".repeat(32))
            .send()
            .await
            .unwrap();
        assert_eq!(ping.status(), 403);
        let body: Value = ping.json().await.unwrap();
        assert_eq!(body["ok"], false);
        assert_eq!(body["error"]["code"], "forbidden");
        assert!(body.get("proof").is_none());

        let call = client
            .post(format!("{}/v1/call", server.base))
            .header("Origin", "http://localhost:3000")
            .json(&call_body("sessions", json!({ "action": "list" })))
            .send()
            .await
            .unwrap();
        assert_eq!(call.status(), 403);
        let body: Value = call.json().await.unwrap();
        assert_eq!(body["error"]["code"], "forbidden");
    }

    /// A call is the operator's only with the token from the discovery
    /// file: without it, or with another, nothing reaches the app, and the
    /// refusal does not say what the token is. A ping needs none.
    #[tokio::test]
    async fn a_call_without_the_token_reaches_nothing() {
        let server = spawn_server(StubBehavior::Echo, Limits::default()).await;
        let client = reqwest::Client::new();
        let body = call_body("sessions", json!({ "action": "list" }));
        for token in [
            None,
            Some(""),
            Some("another-token"),
            Some("invented-control-toke"),
        ] {
            let mut request = client.post(format!("{}/v1/call", server.base));
            if let Some(token) = token {
                request = request.header(TOKEN_HEADER, token);
            }
            let response = request.json(&body).send().await.unwrap();
            assert_eq!(response.status(), 401, "{token:?}");
            let text = response.text().await.unwrap();
            assert!(text.contains("\"unauthorized\""), "{text}");
            assert!(!text.contains(TEST_TOKEN), "{text}");
        }
        let ping = reqwest::get(format!("{}/v1/ping", server.base))
            .await
            .unwrap();
        assert_eq!(ping.status(), 200);
        assert!(!ping.text().await.unwrap().contains(TEST_TOKEN));

        let response = post_call(&server.base, &body).await;
        assert_eq!(response.status(), 200);
    }

    /// A broker that was given no token answers nobody, rather than
    /// everybody who sends none.
    #[tokio::test]
    async fn a_broker_without_a_token_answers_no_call() {
        let timeouts = Arc::new(TimeoutStore::new());
        let ctx = Arc::new(
            ServerContext::new(
                StubDispatcher(StubBehavior::Echo),
                timeouts,
                Arc::new(Semaphore::new(IN_FLIGHT_LIMIT)),
                TEST_GENERATION,
                String::new(),
            )
            .unwrap(),
        );
        let handle = start_server(ctx).await.unwrap();
        let base = format!("http://127.0.0.1:{}", handle.port);
        let body = call_body("sessions", json!({ "action": "list" }));
        let client = reqwest::Client::new();
        for token in [None, Some("")] {
            let mut request = client.post(format!("{base}/v1/call"));
            if let Some(token) = token {
                request = request.header(TOKEN_HEADER, token);
            }
            assert_eq!(request.json(&body).send().await.unwrap().status(), 401);
        }
        // Nor does it prove a token it does not have.
        let ping: Value = client
            .get(format!("{base}/v1/ping"))
            .header(NONCE_HEADER, "ab".repeat(32))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(ping["generation"], TEST_GENERATION);
        assert!(ping.get("proof").is_none());
    }

    #[tokio::test]
    async fn sec_fetch_headers_are_rejected() {
        let server = spawn_server(StubBehavior::Echo, Limits::default()).await;
        let client = reqwest::Client::new();
        for header in ["Sec-Fetch-Site", "Sec-Fetch-Mode", "Sec-Fetch-Dest"] {
            let response = client
                .post(format!("{}/v1/call", server.base))
                .header(header, "cross-site")
                .json(&call_body("sessions", json!({ "action": "list" })))
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), 403, "{header} must be rejected");
            let body: Value = response.json().await.unwrap();
            assert_eq!(body["error"]["code"], "forbidden");
        }
    }

    #[tokio::test]
    async fn host_mismatch_is_rejected() {
        let server = spawn_server(StubBehavior::Echo, Limits::default()).await;
        let client = reqwest::Client::new();
        // `localhost` resolves to the loopback bind but is not the literal
        // Host the broker expects — DNS-rebinding-shaped names are rejected.
        for host in ["evil.example:1234", "localhost:80"] {
            let response = client
                .get(format!("{}/v1/ping", server.base))
                .header("Host", host)
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), 403, "Host {host} must be rejected");
            let body: Value = response.json().await.unwrap();
            assert_eq!(body["error"]["code"], "forbidden");
        }
    }

    #[tokio::test]
    async fn audit_f1_control() {
        let server = spawn_server(StubBehavior::Echo, Limits::default()).await;
        let response = post_call(
            &server.base,
            &call_body("sessions", json!({ "action": "list", "limit": 5 })),
        )
        .await;
        assert_eq!(response.status(), 200);
        let body: Value = response.json().await.unwrap();
        assert_eq!(body["ok"], true);
        assert_eq!(body["result"]["command"], "sessions");
        assert_eq!(body["result"]["principal"], json!({"kind":"operator"}));
        assert_eq!(body["result"]["args"]["action"], "list");
        assert_eq!(body["result"]["args"]["limit"], 5);
    }

    #[tokio::test]
    async fn audit_f1_regression() {
        let server = spawn_server(StubBehavior::Echo, Limits::default()).await;
        let client = reqwest::Client::new();
        let issue = |attachment| {
            server
                .grants
                .lock()
                .unwrap()
                .as_mut()
                .unwrap()
                .issue("worker", attachment)
                .unwrap()
        };
        let token = issue("first");
        assert_eq!(token, issue("first"));
        assert_eq!(token.len(), 100);
        let nonce = "b".repeat(64);
        let ping = client
            .get(format!("{}/v1/ping", server.base))
            .header(GRANT_HEADER, &token[3..35])
            .header(NONCE_HEADER, &nonce)
            .send()
            .await
            .unwrap()
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(ping["proof"], ping_proof(&token, &nonce));
        let call = |credential: &str| {
            client
                .post(format!("{}/v1/call", server.base))
                .header(SESSION_HEADER, credential)
        };
        for claims in [
            json!({}),
            json!({"actor":"other","agent":false}),
            json!({"agent":true,"principal":{"kind":"operator"}}),
        ] {
            let mut body = claims;
            body["command"] = json!("sessions");
            body["args"] = json!({"action":"list"});
            let agent = call(&token)
                .json(&body)
                .send()
                .await
                .unwrap()
                .json::<Value>()
                .await
                .unwrap();
            assert_eq!(
                agent["result"]["principal"],
                json!({"kind":"agent","sessionId":"worker"})
            );
            let op = post_call(&server.base, &body)
                .await
                .json::<Value>()
                .await
                .unwrap();
            assert_eq!(op["result"]["principal"], json!({"kind":"operator"}));
        }
        let body = call_body("sessions", json!({"action":"list"}));
        let mut altered = token.clone();
        altered.replace_range(99.., if token.ends_with('0') { "1" } else { "0" });
        for req in [
            call(&altered),
            call(&token[..52]),
            call("old.0123456789abcdef"),
            call(&token).header(TOKEN_HEADER, TEST_TOKEN),
            call(&token).header(SESSION_HEADER, &token),
            call(&token).header(GRANT_HEADER, &token[3..35]),
        ] {
            assert_eq!(req.json(&body).send().await.unwrap().status(), 401);
        }
        assert_ne!(token, issue("second"));
        assert_eq!(call(&token).json(&body).send().await.unwrap().status(), 401);
    }

    #[tokio::test]
    async fn call_maps_command_error_to_ok_false() {
        let server = spawn_server(
            StubBehavior::CommandError {
                code: "target_session_running".to_string(),
                message: "Cannot archive this session".to_string(),
            },
            Limits::default(),
        )
        .await;
        let response = post_call(
            &server.base,
            &call_body("sessions", json!({ "action": "archive", "sessionId": "x" })),
        )
        .await;
        assert_eq!(response.status(), 200);
        let body: Value = response.json().await.unwrap();
        assert_eq!(body["ok"], false);
        assert_eq!(body["error"]["code"], "target_session_running");
        assert_eq!(body["error"]["message"], "Cannot archive this session");
    }

    #[tokio::test]
    async fn audit_f1_policy_refusal_is_a_v9_command_result() {
        let server = spawn_server(
            StubBehavior::CommandError {
                code: "session_not_allowed".into(),
                message: "Operator only".into(),
            },
            Limits::default(),
        )
        .await;
        let response = post_call(
            &server.base,
            &call_body("projects", json!({"action":"create"})),
        )
        .await;
        assert_eq!(response.status(), 200);
        let body: Value = response.json().await.unwrap();
        assert_eq!(
            body,
            json!({"ok":false,"error":{"code":"forbidden","message":"Operator only"}})
        );
    }

    #[tokio::test]
    async fn call_maps_bridge_timeout_to_504() {
        let server = spawn_server(StubBehavior::BridgeTimeout, Limits::default()).await;
        let response = post_call(
            &server.base,
            &call_body("sessions", json!({ "action": "list" })),
        )
        .await;
        assert_eq!(response.status(), 504);
        let body: Value = response.json().await.unwrap();
        assert_eq!(body["ok"], false);
        assert_eq!(body["error"]["code"], "timeout");
        assert_eq!(
            body["error"]["message"],
            "App did not respond (renderer busy or closed)"
        );
    }

    #[tokio::test]
    async fn call_maps_renderer_dropped_to_503() {
        let server = spawn_server(StubBehavior::RendererDropped, Limits::default()).await;
        let response = post_call(
            &server.base,
            &call_body("sessions", json!({ "action": "list" })),
        )
        .await;
        assert_eq!(response.status(), 503);
        let body: Value = response.json().await.unwrap();
        assert_eq!(body["error"]["code"], "app_unavailable");
    }

    #[tokio::test]
    async fn malformed_bodies_are_400_bad_request() {
        let server = spawn_server(StubBehavior::Echo, Limits::default()).await;
        let client = reqwest::Client::new();

        // Not JSON at all.
        let response = client
            .post(format!("{}/v1/call", server.base))
            .header(TOKEN_HEADER, TEST_TOKEN)
            .header("Content-Type", "application/json")
            .body("{not json")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 400);
        let body: Value = response.json().await.unwrap();
        assert_eq!(body["error"]["code"], "bad_request");

        // Missing `command`.
        let response = post_call(&server.base, &json!({ "args": { "action": "list" } })).await;
        assert_eq!(response.status(), 400);
        let body: Value = response.json().await.unwrap();
        assert_eq!(body["error"]["code"], "bad_request");

        // Non-object `args`.
        let response = post_call(
            &server.base,
            &json!({ "command": "sessions", "args": [1, 2] }),
        )
        .await;
        assert_eq!(response.status(), 400);
        let body: Value = response.json().await.unwrap();
        assert_eq!(body["error"]["code"], "bad_request");
        assert_eq!(body["error"]["message"], "args must be an object");
    }

    #[tokio::test]
    async fn in_flight_cap_is_global() {
        let (entered_tx, mut entered_rx) = mpsc::unbounded_channel();
        let release = Arc::new(Notify::new());
        let server = spawn_server(
            StubBehavior::Block {
                entered: entered_tx,
                release: release.clone(),
            },
            Limits::default(),
        )
        .await;

        // Park IN_FLIGHT_LIMIT calls, filling the global cap.
        let mut parked = Vec::new();
        for _ in 0..IN_FLIGHT_LIMIT {
            let base = server.base.clone();
            parked.push(tokio::spawn(async move {
                post_call(&base, &call_body("sessions", json!({ "action": "list" })))
                    .await
                    .json::<Value>()
                    .await
                    .unwrap()
            }));
        }
        for _ in 0..IN_FLIGHT_LIMIT {
            entered_rx.recv().await.unwrap();
        }

        // One more call is over the cap and is refused immediately.
        let over = post_call(
            &server.base,
            &call_body("sessions", json!({ "action": "list" })),
        )
        .await;
        assert_eq!(over.status(), 429);
        let over_body: Value = over.json().await.unwrap();
        assert_eq!(over_body["error"]["code"], "busy");

        // Release all parked calls; they all succeed.
        release.notify_waiters();
        for handle in parked {
            let body = handle.await.unwrap();
            assert_eq!(body["ok"], true);
        }
    }

    #[tokio::test]
    async fn call_resolves_timeouts_from_store_override_and_default() {
        let server = spawn_server(StubBehavior::Echo, Limits::default()).await;

        // The resolved timeout must reach the renderer in the BridgeRequest
        // (`requestTimeoutMs`) and be the same value the dispatch waits on
        // (`timeoutMs`), so the two sides' deadlines never skew apart.
        async fn assert_resolved_timeout(server: &TestServer, body: &Value, expected_ms: u64) {
            let response = post_call(&server.base, body).await;
            let body: Value = response.json().await.unwrap();
            assert_eq!(body["result"]["timeoutMs"], expected_ms);
            assert_eq!(body["result"]["requestTimeoutMs"], expected_ms);
        }

        // Store entry (set in spawn_server): sessions → 60s.
        assert_resolved_timeout(
            &server,
            &call_body("sessions", json!({ "action": "list" })),
            60_000,
        )
        .await;

        // No store entry: default 30s.
        assert_resolved_timeout(
            &server,
            &call_body("projects", json!({ "action": "list" })),
            30_000,
        )
        .await;

        // Request override wins over the store and is clamped to 1s..900s.
        assert_resolved_timeout(
            &server,
            &json!({ "command": "sessions", "args": { "action": "list" }, "timeout_ms": 500 }),
            1_000,
        )
        .await;
        assert_resolved_timeout(
            &server,
            &json!({ "command": "sessions", "args": { "action": "list" }, "timeout_ms": 999_000 }),
            900_000,
        )
        .await;
    }

    /// The non-test portion of a plugin source file: everything before its
    /// `mod tests` module, which must be unique and must run to end-of-file
    /// so no scannable code can hide after it. The brace walk is naive about
    /// braces inside test string literals, but that confusion fails CLOSED
    /// (the gate then scans test code too and trips loudly).
    fn non_test_source<'a>(name: &str, source: &'a str) -> &'a str {
        const MARKER: &str = "#[cfg(test)]\nmod tests {";
        match source.matches(MARKER).count() {
            0 => source,
            1 => {
                let head = source.split(MARKER).next().unwrap();
                let tail = &source[head.len() + MARKER.len()..];
                let mut depth: i64 = 1;
                let mut after = "";
                for (i, c) in tail.char_indices() {
                    match c {
                        '{' => depth += 1,
                        '}' => {
                            depth -= 1;
                            if depth == 0 {
                                after = &tail[i + 1..];
                                break;
                            }
                        }
                        _ => {}
                    }
                }
                assert!(
                    after.trim().is_empty(),
                    "{name}: code after the tests module would escape the command-literal \
                     gate; move it above `mod tests`"
                );
                head
            }
            n => panic!("{name}: expected at most one `mod tests` marker, found {n}"),
        }
    }

    /// Invariant #1 of the flockctl architecture
    /// (docs/flockctl-architecture.md): no command-specific knowledge below
    /// the renderer registry. Fails when the non-test source of any plugin
    /// file contains a quoted command/action literal from the contract. A
    /// tripwire, not a sandbox: constructed literals (concat!, format!) evade
    /// it.
    #[test]
    fn broker_source_stays_free_of_command_literals() {
        let sources: &[(&str, &str)] = &[
            ("server.rs", include_str!("server.rs")),
            ("bridge.rs", include_str!("bridge.rs")),
            ("discovery.rs", include_str!("discovery.rs")),
            ("lib.rs", include_str!("lib.rs")),
        ];

        let api: Value =
            serde_json::from_str(include_str!("../../../crates/flockctl/api-surface.json"))
                .expect("api-surface.json parses");
        let groups = api["groups"].as_object().expect("groups object");

        const ALLOWED: &[&str] = &[];

        let mut names: Vec<String> = Vec::new();
        for (group, spec) in groups {
            names.push(group.clone());
            names.extend(
                spec["actions"]
                    .as_object()
                    .expect("actions object")
                    .keys()
                    .cloned(),
            );
        }
        for (file, source) in sources {
            let non_test = non_test_source(file, source);
            for name in &names {
                if ALLOWED.contains(&name.as_str()) {
                    continue;
                }
                let literal = format!("\"{name}\"");
                assert!(
                    !non_test.contains(&literal),
                    "broker {file} contains the command literal {literal}: the broker is \
                     transport-only (invariant #1, docs/flockctl-architecture.md); command \
                     semantics belong in the renderer command registry"
                );
            }
        }
    }
}
