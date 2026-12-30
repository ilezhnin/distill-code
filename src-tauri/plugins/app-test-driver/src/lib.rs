use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager, Runtime};

const READY_FILE_NAME: &str = "app-test-driver.json";
const SERVER_POLL_INTERVAL: Duration = Duration::from_millis(50);
const MAX_COMMAND_BYTES: usize = 1024 * 1024;
const MAX_TIMEOUT_MS: u64 = 60_000;
const MAX_CONNECTIONS: usize = 16;

const SUPPORTED_ACTIONS: &[&str] = &[
    "snapshot",
    "active",
    "click",
    "fill",
    "keypress",
    "getText",
    "waitForText",
    "count",
    "scroll",
    "screenshot",
];

#[derive(Deserialize)]
struct TestCommand {
    #[serde(default)]
    token: String,
    action: String,
    selector: Option<String>,
    value: Option<String>,
    timeout: Option<u64>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
struct TestResult {
    success: bool,
    data: Option<String>,
    error: Option<String>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
struct DriverReady {
    host: &'static str,
    port: u16,
    pid: u32,
}

pub struct DriverConfig {
    token: String,
    ready_file: PathBuf,
}

impl DriverConfig {
    pub fn new(token: String, run_root: impl AsRef<Path>) -> Self {
        Self {
            token,
            ready_file: run_root.as_ref().join(READY_FILE_NAME),
        }
    }
}

enum DriverMode {
    Legacy,
    Isolated(DriverConfig),
}

#[derive(Debug)]
struct DriverServer {
    ready_file: Option<PathBuf>,
    shutdown_tx: Mutex<Option<mpsc::Sender<()>>>,
    worker: Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl DriverServer {
    fn new(
        ready_file: Option<PathBuf>,
        shutdown_tx: mpsc::Sender<()>,
        worker: std::thread::JoinHandle<()>,
    ) -> Self {
        Self {
            ready_file,
            shutdown_tx: Mutex::new(Some(shutdown_tx)),
            worker: Mutex::new(Some(worker)),
        }
    }

    fn signal_shutdown(&self) {
        if let Some(shutdown_tx) = self
            .shutdown_tx
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
        {
            let _ = shutdown_tx.send(());
        }
        if let Some(ready_file) = &self.ready_file {
            remove_ready_file(ready_file);
        }
    }

    fn shutdown(&self) {
        self.signal_shutdown();
        if let Some(worker) = self
            .worker
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
        {
            if let Err(error) = worker.join() {
                log::warn!("[app-test-driver] Server thread panicked: {error:?}");
            }
        }
    }
}

impl Drop for DriverServer {
    fn drop(&mut self) {
        self.shutdown();
    }
}

impl TestResult {
    fn success(data: impl Into<String>) -> Self {
        Self {
            success: true,
            data: Some(data.into()),
            error: None,
        }
    }

    fn failure(error: impl Into<String>) -> Self {
        Self {
            success: false,
            data: None,
            error: Some(error.into()),
        }
    }
}

#[tauri::command]
fn driver_result(state: tauri::State<'_, DriverState>, request_id: u64, value: String) {
    state.submit(request_id, value);
}

struct DriverState {
    command_lock: Mutex<()>,
    pending_result: Mutex<(u64, Option<String>)>,
    signal: std::sync::Condvar,
}

impl DriverState {
    fn new() -> Self {
        Self {
            command_lock: Mutex::new(()),
            pending_result: Mutex::new((0, None)),
            signal: std::sync::Condvar::new(),
        }
    }

    fn wait_for_result(&self, timeout_ms: u64) -> Option<String> {
        let timeout = std::time::Duration::from_millis(timeout_ms + 1000);
        let guard = self.pending_result.lock().unwrap();
        let (mut guard, _) = self
            .signal
            .wait_timeout_while(guard, timeout, |result| result.1.is_none())
            .unwrap();
        guard.1.take()
    }

    fn reset(&self) -> u64 {
        let mut result = self.pending_result.lock().unwrap();
        *result = (result.0.wrapping_add(1), None);
        result.0
    }

    fn submit(&self, request_id: u64, value: String) {
        let mut result = self.pending_result.lock().unwrap();
        if result.0 == request_id && result.1.is_none() {
            result.1 = Some(value);
            self.signal.notify_one();
        }
    }
}

fn escape_js_string(s: &str) -> String {
    // JSON string escaping also covers CR, NUL and the other control bytes.
    let quoted = serde_json::to_string(s).expect("strings serialize to JSON");
    quoted[1..quoted.len() - 1].to_owned()
}

fn with_wait_for(selector: &str, action_js: &str, timeout_ms: u64) -> String {
    let escaped = escape_js_string(selector);
    format!(
        r#"(async function() {{
            const sel = "{escaped}";
            const start = Date.now();
            while (Date.now() - start < {timeout_ms}) {{
                const el = document.querySelector(sel);
                if (el) {{
                    {action_js}
                }}
                await new Promise(r => setTimeout(r, 100));
            }}
            return "ERROR: timeout waiting for element: " + sel;
        }})()"#
    )
}

fn build_js(cmd: &TestCommand, request_id: u64) -> Result<String, String> {
    let timeout_ms = cmd.timeout.unwrap_or(5000);
    let inner_js = match cmd.action.as_str() {
        "snapshot" => r#"
            (function() {
                for (const el of document.querySelectorAll('[data-tid]')) {
                    el.removeAttribute('data-tid');
                }
                const result = [];
                let eIdx = 0;
                let tIdx = 0;

                function isVisible(el) {
                    const style = window.getComputedStyle(el);
                    return style.display !== 'none'
                        && style.visibility !== 'hidden'
                        && style.opacity !== '0';
                }

                function isInteractive(tag) {
                    return ['INPUT','BUTTON','SELECT','TEXTAREA','A'].includes(tag);
                }

                function walk(node, depth) {
                    if (node.nodeType === Node.ELEMENT_NODE) {
                        const tag = node.tagName;
                        if (['SCRIPT','STYLE','META','LINK','NOSCRIPT'].includes(tag)) return;
                        if (!isVisible(node)) return;

                        const indent = '  '.repeat(depth);
                        const tagLower = tag.toLowerCase();

                        if (isInteractive(tag) && elVisible(node)) {
                            eIdx++;
                            node.setAttribute('data-tid', 'e' + eIdx);
                            let info = '[e' + eIdx + '] ' + tagLower;
                            if (node.type) info += ' type="' + node.type + '"';
                            if (node.placeholder) info += ' placeholder="' + node.placeholder + '"';
                            if (node.value) info += ' value="' + (node.type === 'password' ? '[redacted]' : node.value) + '"';
                            if (node.href) info += ' href="' + node.href + '"';
                            const text = node.innerText?.trim();
                            if (text && text.length < 100) info += ' "' + text + '"';
                            result.push(indent + info);
                        } else {
                            const directText = Array.from(node.childNodes)
                                .filter(n => n.nodeType === Node.TEXT_NODE)
                                .map(n => n.textContent.trim())
                                .join(' ')
                                .trim();
                            if (directText && directText.length > 0 && directText.length < 200) {
                                tIdx++;
                                result.push(indent + '[t' + tIdx + '] ' + tagLower + ' "' + directText + '"');
                            }
                        }

                        for (const child of node.children) {
                            walk(child, depth + 1);
                        }
                    }
                }

                walk(document.body, 0);
                return result.join('\n');
            })()
        "#
        .to_string(),
        "active" => r#"
            (function() {
                const el = document.activeElement;
                if (!el) return "";
                const parts = [el.tagName.toLowerCase()];
                if (el.getAttribute("data-testid")) parts.push("data-testid=" + el.getAttribute("data-testid"));
                if (el.getAttribute("aria-label")) parts.push("aria-label=" + el.getAttribute("aria-label"));
                if (el.getAttribute("placeholder")) parts.push("placeholder=" + el.getAttribute("placeholder"));
                if (el.className && typeof el.className === "string") parts.push("class=" + el.className);
                return parts.join(" ");
            })()
        "#
        .to_string(),
        "click" => {
            let sel = cmd.selector.as_deref().unwrap_or("body");
            with_wait_for(sel, r#"
                if (!elVisible(el) || el.matches(':disabled') || el.closest('[inert], [aria-disabled="true"]'))
                    return "ERROR: element is hidden or disabled: " + sel;
                el.click();
                return "clicked";
            "#, timeout_ms)
        }
        "fill" => {
            let sel = cmd.selector.as_deref().unwrap_or("input");
            let val = escape_js_string(cmd.value.as_deref().unwrap_or(""));
            with_wait_for(
                sel,
                &format!(
                    r#"const proto = el instanceof HTMLTextAreaElement
                    ? HTMLTextAreaElement.prototype
                    : HTMLInputElement.prototype;
                const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
                setter.call(el, "{val}");
                el.dispatchEvent(new Event('input', {{ bubbles: true }}));
                el.dispatchEvent(new Event('change', {{ bubbles: true }}));
                return "filled";"#
                ),
                timeout_ms,
            )
        }
        "keypress" => {
            let sel = cmd.selector.as_deref().unwrap_or("body");
            let raw_key = cmd.value.as_deref().unwrap_or("Enter");
            let mut key = raw_key;
            let mut ctrl_key = false;
            let mut meta_key = false;
            let mut alt_key = false;
            let mut shift_key = false;
            if raw_key.contains('+') {
                for part in raw_key.split('+') {
                    match part {
                        "Control" | "Ctrl" => ctrl_key = true,
                        "Meta" | "Command" | "Cmd" => meta_key = true,
                        "Alt" | "Option" => alt_key = true,
                        "Shift" => shift_key = true,
                        value => key = value,
                    }
                }
            }
            let escaped_key = escape_js_string(key);
            with_wait_for(
                sel,
                &format!(
                    r#"const opts = {{ key: "{escaped_key}", code: "{escaped_key}", keyCode: "{escaped_key}" === "Enter" ? 13 : 0, ctrlKey: {ctrl_key}, metaKey: {meta_key}, altKey: {alt_key}, shiftKey: {shift_key}, bubbles: true, cancelable: true }};
                el.dispatchEvent(new KeyboardEvent('keydown', opts));
                el.dispatchEvent(new KeyboardEvent('keypress', opts));
                el.dispatchEvent(new KeyboardEvent('keyup', opts));
                return "keypressed";"#
                ),
                timeout_ms,
            )
        }
        "getText" => {
            let sel = cmd.selector.as_deref().unwrap_or("body");
            with_wait_for(sel, "return el.innerText;", timeout_ms)
        }
        "waitForText" => {
            let sel = cmd.selector.as_deref().unwrap_or("body");
            let text = escape_js_string(cmd.value.as_deref().unwrap_or(""));
            let escaped_sel = escape_js_string(sel);
            format!(
                r#"(async function() {{
                    const sel = "{escaped_sel}";
                    const text = "{text}";
                    const start = Date.now();
                    while (Date.now() - start < {timeout_ms}) {{
                        const el = document.querySelector(sel);
                        if (el && el.innerText.includes(text)) {{
                            return el.innerText;
                        }}
                        await new Promise(r => setTimeout(r, 100));
                    }}
                    return "ERROR: timeout waiting for text: " + text;
                }})()"#
            )
        }
        "count" => {
            let sel = cmd.selector.as_deref().unwrap_or("*");
            let escaped_sel = escape_js_string(sel);
            format!("String(document.querySelectorAll(\"{escaped_sel}\").length)")
        }
        "scroll" => {
            let direction = cmd.value.as_deref().unwrap_or("down");
            let (operation, label) = match direction {
                "up" => ("scrollBy(0, -window.innerHeight)", "up"),
                "down" => ("scrollBy(0, window.innerHeight)", "down"),
                "top" => ("scrollTo(0, 0)", "to top"),
                "bottom" => ("scrollTo(0, document.body.scrollHeight)", "to bottom"),
                _ => return Err(format!("Unsupported scroll direction: {direction}")),
            };
            format!("(window.{operation}, 'scrolled {label}')")
        }
        action => return Err(format!("Unsupported test driver action: {action}")),
    };

    Ok(format!(
        r#"
        (async function() {{
            function elVisible(el) {{
                return el.isConnected && Array.from(el.getClientRects()).some(r => r.width > 0 && r.height > 0)
                    && el.checkVisibility({{checkOpacity: true, checkVisibilityCSS: true}});
            }}
            let value;
            try {{
                value = String(await Promise.resolve({inner_js}));
            }} catch(e) {{
                value = 'ERROR: ' + e.message;
            }}
            await window.__TAURI_INTERNALS__.invoke('plugin:app-test-driver|driver_result', {{ requestId: {request_id}, value }});
        }})();
        "#
    ))
}

fn constant_time_token_matches(expected: &[u8], actual: &[u8]) -> bool {
    let mut difference = expected.len() ^ actual.len();
    for index in 0..expected.len().max(actual.len()) {
        let expected_byte = expected.get(index).copied().unwrap_or_default();
        let actual_byte = actual.get(index).copied().unwrap_or_default();
        difference |= usize::from(expected_byte ^ actual_byte);
    }
    difference == 0
}

fn validate_command(cmd: &TestCommand, expected_token: &str) -> Result<(), TestResult> {
    if expected_token.is_empty()
        || !constant_time_token_matches(expected_token.as_bytes(), cmd.token.as_bytes())
    {
        return Err(TestResult::failure("Unauthorized test driver request"));
    }
    if !SUPPORTED_ACTIONS.contains(&cmd.action.as_str()) {
        return Err(TestResult::failure(format!(
            "Unsupported test driver action: {}",
            cmd.action
        )));
    }
    if cmd.action == "screenshot" {
        return Err(TestResult::failure(
            "Test driver screenshots are not supported on this platform",
        ));
    }
    if cmd.timeout.is_some_and(|timeout| timeout > MAX_TIMEOUT_MS) {
        return Err(TestResult::failure("Test driver timeout exceeds 60000 ms"));
    }
    Ok(())
}

fn valid_driver_token(token: &str) -> bool {
    (32..=128).contains(&token.len()) && token.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

fn read_command_line(reader: &mut impl BufRead) -> std::io::Result<Option<String>> {
    let mut line = String::new();
    let size = reader
        .take((MAX_COMMAND_BYTES + 1) as u64)
        .read_line(&mut line)?;
    if size > MAX_COMMAND_BYTES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Test driver command exceeds the size limit",
        ));
    }
    Ok((size > 0).then_some(line))
}

struct ConnectionGuard(Arc<AtomicUsize>);

impl Drop for ConnectionGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

fn write_result(stream: &mut impl Write, result: &TestResult) {
    let _ = writeln!(stream, "{}", serde_json::to_string(result).unwrap());
}

fn write_ready_file(path: &Path, port: u16) -> Result<(), Box<dyn std::error::Error>> {
    let parent = path.parent().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!(
                "test driver readiness path has no parent: {}",
                path.display()
            ),
        )
    })?;
    std::fs::create_dir_all(parent)?;

    let ready = DriverReady {
        host: "127.0.0.1",
        port,
        pid: std::process::id(),
    };
    let temporary_path = path.with_extension(format!("json.tmp-{}", std::process::id()));
    let contents = serde_json::to_vec(&ready)?;
    std::fs::write(&temporary_path, contents)?;
    if let Err(error) = std::fs::rename(&temporary_path, path) {
        let _ = std::fs::remove_file(path);
        std::fs::rename(&temporary_path, path).map_err(|replacement_error| {
            std::io::Error::new(
                replacement_error.kind(),
                format!(
                    "failed to publish test driver readiness {} after replacing an existing file ({error}): {replacement_error}",
                    path.display()
                ),
            )
        })?;
    }
    Ok(())
}

fn remove_ready_file(path: &Path) {
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            log::warn!(
                "[app-test-driver] Failed to remove readiness file {}: {error}",
                path.display()
            );
        }
    }
}

fn start_server<R: Runtime>(
    app_handle: AppHandle<R>,
    token: String,
    listener: TcpListener,
    shutdown_rx: mpsc::Receiver<()>,
) -> std::thread::JoinHandle<()> {
    let connections = Arc::new(AtomicUsize::new(0));
    std::thread::spawn(move || loop {
        if shutdown_rx.try_recv().is_ok() {
            break;
        }

        let (mut stream, _) = match listener.accept() {
            Ok(connection) => connection,
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(SERVER_POLL_INTERVAL);
                continue;
            }
            Err(error) => {
                log::error!("[app-test-driver] Failed to accept connection: {error}");
                break;
            }
        };

        if connections.load(Ordering::Relaxed) >= MAX_CONNECTIONS {
            continue;
        }
        connections.fetch_add(1, Ordering::Relaxed);
        let connection = ConnectionGuard(Arc::clone(&connections));

        let app = app_handle.clone();
        let token = token.clone();

        std::thread::spawn(move || {
            let _connection = connection;
            if stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .is_err()
                || stream
                    .set_write_timeout(Some(Duration::from_secs(5)))
                    .is_err()
            {
                return;
            }
            let read_stream = match stream.try_clone() {
                Ok(stream) => stream,
                Err(error) => {
                    write_result(
                        &mut stream,
                        &TestResult::failure(format!(
                            "Failed to initialize test driver connection: {error}"
                        )),
                    );
                    return;
                }
            };
            let mut reader = BufReader::new(read_stream);

            while let Ok(Some(line)) = read_command_line(&mut reader) {
                if line.trim().is_empty() {
                    continue;
                }

                let cmd: TestCommand = match serde_json::from_str(&line) {
                    Ok(command) => command,
                    Err(error) => {
                        write_result(
                            &mut stream,
                            &TestResult::failure(format!("Invalid JSON: {error}")),
                        );
                        continue;
                    }
                };

                if let Err(result) = validate_command(&cmd, &token) {
                    write_result(&mut stream, &result);
                    break;
                }
                log::info!("[app-test-driver] Received action: {}", cmd.action);

                let window = match app.get_webview_window("main") {
                    Some(window) => window,
                    None => {
                        write_result(&mut stream, &TestResult::failure("Main window not found"));
                        continue;
                    }
                };

                let state = app.state::<DriverState>();
                let _command_guard = state.command_lock.lock().unwrap();

                let request_id = state.reset();
                let js = match build_js(&cmd, request_id) {
                    Ok(js) => js,
                    Err(error) => {
                        write_result(&mut stream, &TestResult::failure(error));
                        continue;
                    }
                };
                if let Err(error) = window.eval(&js) {
                    write_result(
                        &mut stream,
                        &TestResult::failure(format!("eval failed: {error}")),
                    );
                    continue;
                }

                let timeout_ms = cmd.timeout.unwrap_or(5000);
                let result = state.wait_for_result(timeout_ms);
                let response = match result {
                    Some(data) if data.starts_with("ERROR:") => TestResult::failure(data),
                    Some(data) => TestResult::success(data),
                    None => TestResult::failure("Timeout waiting for result"),
                };
                write_result(&mut stream, &response);
            }
        });
    })
}

fn plugin<R: Runtime>(mode: DriverMode) -> tauri::plugin::TauriPlugin<R> {
    let mode = Arc::new(mode);
    tauri::plugin::Builder::new("app-test-driver")
        .invoke_handler(tauri::generate_handler![driver_result])
        .setup(move |app, _api| {
            let (listener, token, ready_file) = match mode.as_ref() {
                DriverMode::Legacy => {
                    let token = std::env::var("APP_TEST_DRIVER_TOKEN").unwrap_or_default();
                    if !valid_driver_token(&token) {
                        log::warn!("[app-test-driver] Disabled: set APP_TEST_DRIVER_TOKEN to 32-128 ASCII letters or digits to enable local control");
                        return Ok(());
                    }
                    let port = std::env::var("APP_TEST_DRIVER_PORT")
                        .unwrap_or_else(|_| "9999".to_string());
                    let address = format!("127.0.0.1:{port}");
                    let listener = match TcpListener::bind(&address) {
                        Ok(listener) => listener,
                        Err(error) => {
                            eprintln!("[app-test-driver] Failed to bind {address}: {error}");
                            return Ok(());
                        }
                    };
                    (listener, token, None)
                }
                DriverMode::Isolated(config) => {
                    if !valid_driver_token(&config.token) {
                        return Err("Invalid test driver token".into());
                    }
                    remove_ready_file(&config.ready_file);
                    (
                        TcpListener::bind(("127.0.0.1", 0))?,
                        config.token.clone(),
                        Some(config.ready_file.clone()),
                    )
                }
            };
            listener.set_nonblocking(true)?;
            let port = listener.local_addr()?.port();
            let (shutdown_tx, shutdown_rx) = mpsc::channel();

            app.manage(DriverState::new());
            let worker = start_server(app.clone(), token, listener, shutdown_rx);
            if let Some(ready_file) = &ready_file {
                if let Err(error) = write_ready_file(ready_file, port) {
                    let _ = shutdown_tx.send(());
                    let _ = worker.join();
                    return Err(error);
                }
            }

            app.manage(Arc::new(DriverServer::new(ready_file, shutdown_tx, worker)));
            log::info!("[app-test-driver] Listening on 127.0.0.1:{port}");
            Ok(())
        })
        .on_event(|app, event| {
            if matches!(
                event,
                tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }
            ) {
                if let Some(server) = app.try_state::<Arc<DriverServer>>() {
                    server.signal_shutdown();
                }
            }
        })
        .build()
}

/// Start the legacy local driver on `APP_TEST_DRIVER_PORT` (default `9999`).
///
/// Keeps the normal profile. Disabled unless APP_TEST_DRIVER_TOKEN is valid;
/// every request must carry that token, just like an isolated run.
pub fn init<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    plugin(DriverMode::Legacy)
}

/// Start an authenticated driver with run-scoped readiness discovery.
pub fn init_isolated<R: Runtime>(config: DriverConfig) -> tauri::plugin::TauriPlugin<R> {
    plugin(DriverMode::Isolated(config))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn command(token: &str, action: &str) -> TestCommand {
        TestCommand {
            token: token.to_string(),
            action: action.to_string(),
            selector: None,
            value: None,
            timeout: None,
        }
    }

    // Evaluate the actual wrapper, including the callback, in a fresh JS process.
    fn run_js(script: &str) {
        let output = std::process::Command::new("node")
            .args(["-e", script])
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn scroll(direction: &str) -> Result<String, String> {
        let mut cmd = command("test", "scroll");
        cmd.value = Some(direction.into());
        build_js(&cmd, 7)
    }

    #[test]
    fn audit_native_20_regression() {
        let mut script = String::from(
            r#"
            const assert = require('node:assert/strict');
            const replies = [];
            let y = 50;
            const document = { body: { scrollHeight: 100 } };
            const window = {
                innerHeight: 10,
                scrollBy: (_, dy) => y = Math.min(90, Math.max(0, y + dy)),
                scrollTo: (_, v) => y = Math.min(90, v),
                __TAURI_INTERNALS__: { invoke: (_, r) => replies.push(r) }
            };
            (async () => {
        "#,
        );
        for (direction, y, message) in [
            ("down", 60, "down"),
            ("up", 50, "up"),
            ("top", 0, "to top"),
            ("up", 0, "up"),
            ("bottom", 90, "to bottom"),
            ("down", 90, "down"),
        ] {
            script.push_str(&format!(r#"
                await {}
                assert.equal(y, {y});
                assert.deepEqual(replies.splice(0), [{{requestId: 7, value: "scrolled {message}"}}]);
            "#,scroll(direction).unwrap()));
        }
        script.push_str("})();");
        run_js(&script);
    }

    #[test]
    fn audit_native_20_control() {
        assert!(scroll("sideways").is_err());
    }

    fn click_fixture(hide: &str, expected: &str) {
        let mut click = command("test", "click");
        click.selector = Some("[data-tid=e1]".into());
        let snapshot = build_js(&command("test", "snapshot"), 1).unwrap();
        let click = build_js(&click, 2).unwrap();
        run_js(&format!(
            r#"
            const assert = require('node:assert/strict');
            const replies = [], clicked = [];
            const Node = {{ ELEMENT_NODE: 1 }};
            const window = {{
                getComputedStyle: el => el,
                __TAURI_INTERNALS__: {{ invoke: (_, r) => replies.push(r.value) }}
            }};
            const element = (tagName, id) => ({{
                tagName, nodeType: 1, children: [], childNodes: [], isConnected: true,
                setAttribute(k,v) {{ this[k] = v }}, removeAttribute(k) {{ delete this[k] }},
                checkVisibility() {{ return this.display !== "none" }},
                getClientRects() {{ return this.display === 'none' ? [] : [{{width:10,height:10}}] }},
                matches() {{ return this.disabled }}, closest() {{ return null }},
                click() {{ clicked.push(id) }}
            }});
            const first = element('BUTTON',1), second = element('BUTTON',2);
            const body = element('BODY',0);
            body.children = [first,second];
            const document = {{
                body, querySelectorAll: () => body.children.filter(el => el['data-tid']),
                querySelector: () => body.children.find(el => el['data-tid'] === 'e1')
            }};
            (async () => {{
                await {snapshot}
                assert.equal(first['data-tid'],'e1');
                first.display = 'none';
                await {snapshot}
                assert.equal(first['data-tid'],undefined);
                assert.equal(second['data-tid'],'e1');
                {hide}
                await {click}
                assert.deepEqual(clicked, {expected});
                assert.equal(replies.length,3);
                assert.equal(replies[2].startsWith('ERROR:'), clicked.length === 0);
            }})();
        "#
        ));
    }

    #[test]
    fn audit_native_22_regression() {
        click_fixture("", "[2]");
    }

    #[test]
    fn audit_native_22_control() {
        click_fixture("second.display = 'none';", "[]");
        click_fixture("second.disabled = true;", "[]");
    }

    #[test]
    fn token_match_checks_content_and_length() {
        assert!(constant_time_token_matches(b"secret", b"secret"));
        assert!(!constant_time_token_matches(b"secret", b"secrex"));
        assert!(!constant_time_token_matches(b"secret", b"secret-longer"));
        assert!(!constant_time_token_matches(b"secret-longer", b"secret"));
    }

    #[test]
    fn invalid_token_is_rejected_before_action_dispatch() {
        let error = validate_command(&command("wrong", "snapshot"), "right").unwrap_err();
        assert_eq!(
            error.error.as_deref(),
            Some("Unauthorized test driver request")
        );
    }

    #[test]
    fn driver_requires_a_token_and_bounds_timeouts() {
        assert!(validate_command(&command("", "snapshot"), "").is_err());
        assert!(!valid_driver_token(""));
        assert!(!valid_driver_token(&"x".repeat(129)));
        assert!(!valid_driver_token(&"!".repeat(32)));
        assert!(valid_driver_token(&"x".repeat(32)));
        let mut request = command("test", "click");
        request.timeout = Some(u64::MAX);
        assert!(validate_command(&request, "test").is_err());
        request.timeout = Some(MAX_TIMEOUT_MS);
        assert!(validate_command(&request, "test").is_ok());
    }

    #[test]
    fn command_reader_rejects_oversized_lines_before_reading_the_rest() {
        let bytes = vec![b'x'; MAX_COMMAND_BYTES * 2];
        let mut reader = std::io::Cursor::new(bytes);
        assert!(read_command_line(&mut reader).is_err());
        assert_eq!(reader.position(), (MAX_COMMAND_BYTES + 1) as u64);
        let mut reader = std::io::Cursor::new(b"first\nsecond\n");
        assert_eq!(
            read_command_line(&mut reader).unwrap().as_deref(),
            Some("first\n")
        );
        assert_eq!(
            read_command_line(&mut reader).unwrap().as_deref(),
            Some("second\n")
        );
        assert_eq!(read_command_line(&mut reader).unwrap(), None);
    }

    #[test]
    fn javascript_arguments_roundtrip_control_characters() {
        let input = "quote\"\\\r\n\0\t apostrophe'";
        let encoded = format!("\"{}\"", escape_js_string(input));
        assert_eq!(serde_json::from_str::<String>(&encoded).unwrap(), input);
    }

    #[test]
    fn late_results_cannot_complete_the_next_command() {
        let state = DriverState::new();
        let first = state.reset();
        let second = state.reset();
        state.submit(first, "late response".into());
        assert!(state.pending_result.lock().unwrap().1.is_none());
        state.submit(second, "current response".into());
        state.submit(first, "another late response".into());
        assert_eq!(
            state.wait_for_result(0).as_deref(),
            Some("current response")
        );
    }
}
