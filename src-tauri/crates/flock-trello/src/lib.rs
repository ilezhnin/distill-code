//! Trello is served by the Flock binary in stdio mode, before the GUI starts.
mod attachments;
mod client;
mod credentials;
mod rest;
#[cfg(test)]
mod tests;
mod tools;

use client::Client;
use credentials::Credentials;
use rmcp::{model::*, service::RequestContext, ErrorData, RoleServer, ServerHandler, ServiceExt};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const FLAG: &str = "--flock-trello-mcp";
const CALL: &str = "--call";

/// ACP stdio descriptors omit the transport type. Keep the user's own
/// servers intact even when one already uses the built-in name.
pub fn add_server(servers: &mut Vec<Value>, root: &Path, cwd: &str) -> Result<(), String> {
    if !credentials::path(root)
        .try_exists()
        .map_err(|_| "Could not check the Trello connection.")?
    {
        return Ok(());
    }
    let exe = std::env::current_exe().map_err(|_| "Could not locate Flock.")?;
    let mut name = "flock_trello".to_owned();
    let mut suffix = 2;
    while servers.iter().any(|server| server["name"] == name) {
        name = format!("flock_trello_{suffix}");
        suffix += 1;
    }
    servers.push(json!({
        "name": name,
        "command": exe,
        "args": [FLAG, launch_context(root, cwd, None)?],
        "env": [],
    }));
    Ok(())
}

pub fn connected(root: &Path) -> Result<bool, String> {
    credentials::load(root).map(|credentials| credentials.is_some())
}

pub async fn connect(root: &Path, key: String, token: String) -> Result<(), &'static str> {
    let credentials = Credentials::new(key, token).map_err(|_| "invalidCredentials")?;
    let client = Client::new(credentials).map_err(|_| "network")?;
    let response = client
        .request(reqwest::Method::GET, &["members", "me"])
        .map_err(|_| "connectionFailed")?
        .query(&[("fields", "id")])
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "timeout"
            } else {
                "network"
            }
        })?;
    match response.status().as_u16() {
        401 => return Err("invalidCredentials"),
        403 => return Err("permissionDenied"),
        429 => return Err("rateLimited"),
        _ => {}
    }
    let member = Client::read_json(response)
        .await
        .map_err(|_| "connectionFailed")?;
    if member["id"].as_str().is_none_or(str::is_empty) {
        return Err("connectionFailed");
    }
    credentials::save(root, &client.credentials).map_err(|_| "storage")
}

pub fn disconnect(root: &Path) -> Result<(), String> {
    credentials::remove(root)
}

fn launch_context(root: &Path, cwd: &str, turn: Option<&Path>) -> Result<String, String> {
    let mut bytes = serde_json::to_vec(&Launch {
        server: Server {
            root: root.into(),
            workspace: cwd.into(),
        },
        turn: turn.map(PathBuf::from),
    })
    .map_err(|_| "Cannot encode the Trello launch context.")?;
    credentials::protect_context(&mut bytes)
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Launch {
    server: Server,
    turn: Option<PathBuf>,
}

impl Launch {
    fn open(context: &str, once: bool) -> Option<Server> {
        let bytes = credentials::open_context(context).ok()?;
        let launch: Self = serde_json::from_slice(&bytes).ok()?;
        if once != launch.turn.is_some() {
            return None;
        }
        if let Some(path) = launch.turn {
            use std::io::Read;
            let file = std::fs::File::open(path).ok()?;
            // The host holds a shared lock for this turn. Windows releases
            // it on process exit, even if a crash left the file on disk.
            if !matches!(file.try_lock(), Err(std::fs::TryLockError::WouldBlock)) {
                return None;
            }
            let mut current = String::new();
            file.take(context.len() as u64 + 1)
                .read_to_string(&mut current)
                .ok()?;
            if current != context {
                return None;
            }
        }
        Some(launch.server)
    }
}

fn powershell_literal(path: &Path) -> Result<String, String> {
    let path = path
        .to_str()
        .filter(|s| !s.chars().any(char::is_control))
        .ok_or("Invalid Trello command path.")?;
    let mut literal = String::from("'");
    for ch in path.chars() {
        // Windows PowerShell recognizes typographic quotation marks too.
        if matches!(ch, '\'' | '\u{2018}'..='\u{201b}') {
            literal.push('\'');
        }
        literal.push(ch);
    }
    literal.push('\'');
    Ok(literal)
}

/// Some Antigravity CLI versions fetch tools/list but omit both the tools
/// and call_mcp_tool from the model request. Let the model reach the same
/// dispatcher through its run_command tool, under its usual shell policy.
pub fn command_hint(
    root: &Path,
    cwd: &str,
) -> Result<Option<(Value, tempfile::NamedTempFile)>, String> {
    use std::io::Write;
    if !credentials::path(root)
        .try_exists()
        .map_err(|_| "Could not check the Trello connection.")?
    {
        return Ok(None);
    }
    let exe = std::env::current_exe().map_err(|_| "Could not locate Flock.")?;
    // Hold this file only while the turn is active. It contains sealed
    // launch paths, never the user's credentials or a Trello response.
    let mut turn = tempfile::Builder::new()
        .prefix("trello-")
        .tempfile_in(root.join("extensions"))
        .map_err(|_| "Could not prepare the Trello command.")?;
    let context = launch_context(root, cwd, Some(turn.path()))?;
    turn.write_all(context.as_bytes())
        .and_then(|()| {
            turn.as_file()
                .try_lock_shared()
                .map_err(std::io::Error::from)
        })
        .map_err(|_| "Could not save the Trello command context.")?;
    let command = format!(
        "& {} {FLAG} (Get-Content -Raw -LiteralPath {}) {CALL} | Out-String",
        powershell_literal(&exe)?,
        powershell_literal(turn.path())?
    );
    let hint = json!({
        "type":"text","annotations":{"audience":["assistant"]},
        "text": format!("Trello is connected. If MCP tools are missing, use the same Flock Trello tools through run_command in PowerShell. Use this turn's command with UTF-8 JSON:\n$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n'{{\"list\":true}}' | {command}\nReplace the JSON with {{\"describe\":\"trello_get_card\"}} for a schema or {{\"name\":\"trello_list_boards\",\"arguments\":{{}}}} to call. Use trello_download_attachment for files. Respect all tool permissions. Never request or read credentials.")
    });
    Ok(Some((hint, turn)))
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Server {
    root: PathBuf,
    workspace: PathBuf,
}

impl Server {
    async fn one_call(&self) -> Result<String, String> {
        use std::io::Read;
        let request: Value = serde_json::from_reader(std::io::stdin().lock().take(1024 * 1024))
            .map_err(|_| "Expected a UTF-8 JSON request on stdin.")?;
        if request["list"] == true {
            return Ok(definitions()
                .map_err(|_| "Could not list Trello tools.")?
                .into_iter()
                .map(|tool| tool.name.into_owned())
                .collect::<Vec<_>>()
                .join("\n"));
        }
        if let Some(name) = request["describe"].as_str() {
            let tool = definitions()
                .map_err(|_| "Could not list Trello tools.")?
                .into_iter()
                .find(|tool| tool.name == name)
                .ok_or("Unknown Trello tool.")?;
            return serde_json::to_string(&tool)
                .map_err(|_| "Could not describe the Trello tool.".into());
        }
        self.execute(serde_json::from_value(request).map_err(|_| "Expected name and arguments.")?)
            .await
    }

    async fn execute(&self, request: CallToolRequestParams) -> Result<String, String> {
        // Reread on every call so disconnect also takes effect on live bridges.
        let credentials = credentials::load(&self.root)?
            .ok_or("Trello is disconnected. Connect in Flock Settings.")?;
        let client = Client::new(credentials)?;
        self.call(&client, request).await
    }

    async fn call(
        &self,
        client: &Client,
        request: CallToolRequestParams,
    ) -> Result<String, String> {
        let args = request.arguments.unwrap_or_default();
        let result = match request.name.as_ref() {
            rest::NAME => rest::call(client, args).await,
            attachments::DOWNLOAD | attachments::UPLOAD => {
                attachments::call(client, &self.workspace, &request.name, args).await
            }
            name => tools::call(client, name, args).await,
        };
        result
            .map(|value| client.redact(&value.to_string()))
            .map_err(|error| client.redact(&error))
    }
}

fn definitions() -> Result<Vec<Tool>, ErrorData> {
    tools::definitions()
        .into_iter()
        .chain(attachments::definitions())
        .chain([rest::definition()])
        .map(|tool| {
            serde_json::from_value(tool)
                .map_err(|_| ErrorData::internal_error("Invalid Trello tool definition.", None))
        })
        .collect()
}

impl ServerHandler for Server {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("flock-trello", env!("CARGO_PKG_VERSION")))
            .with_instructions("Use Trello attachment IDs with trello_download_attachment for authenticated file downloads. Paths are relative to this chat's working directory.")
    }

    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(definitions()?))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        Ok(match self.execute(request).await {
            Ok(data) => CallToolResult::success(vec![ContentBlock::text(data)]),
            Err(message) => CallToolResult::error(vec![ContentBlock::text(message)]),
        }
        .into())
    }
}

pub fn run_if_requested() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    if args.next()?.as_os_str() != FLAG {
        return None;
    }
    let Some(context) = args.next() else {
        return Some(2);
    };
    let once = args.next();
    if once.as_ref().is_some_and(|mode| mode != CALL) || args.next().is_some() {
        return Some(2);
    }
    let Some(server) = context
        .to_str()
        .and_then(|text| Launch::open(text, once.is_some()))
    else {
        eprintln!("Invalid or expired Trello context. Use the current chat's launch command.");
        return Some(2);
    };
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    else {
        return Some(1);
    };
    if once.is_some() {
        return Some(match runtime.block_on(server.one_call()) {
            Ok(data) => {
                println!("{data}");
                0
            }
            Err(message) => {
                eprintln!("{message}");
                1
            }
        });
    }
    let result = runtime.block_on(async {
        let running = server
            .serve(rmcp::transport::stdio())
            .await
            .map_err(|_| ())?;
        running.waiting().await.map_err(|_| ())
    });
    Some(if result.is_ok() { 0 } else { 1 })
}
