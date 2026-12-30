//! The app executes Trello calls. The stdio and shell adapters only relay
//! tool requests over the private channel of a live chat or turn.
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
pub fn add_server(
    servers: &mut Vec<Value>,
    root: &Path,
    session: &str,
    cwd: &str,
) -> Result<Option<Launch>, String> {
    if !credentials::path(root)
        .try_exists()
        .map_err(|_| "Could not check the Trello connection.")?
    {
        return Ok(None);
    }
    let exe = std::env::current_exe().map_err(|_| "Could not locate Flock.")?;
    let mut name = "flock_trello".to_owned();
    let mut suffix = 2;
    while servers.iter().any(|server| server["name"] == name) {
        name = format!("flock_trello_{suffix}");
        suffix += 1;
    }
    let (ticket, launch) = channel::start(root, session, cwd, None)?;
    servers.push(json!({
        "name": name,
        "command": exe,
        "args": [FLAG, ticket],
        "env": [],
    }));
    Ok(Some(launch))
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
    channel::change(root, || credentials::save(root, &client.credentials)).map_err(|_| "storage")
}

pub fn disconnect(root: &Path) -> Result<(), String> {
    channel::change(root, || credentials::remove(root))
}

/// The owner drops this on detach, failed attach or turn completion. Dropping
/// the sender also interrupts a pending request, not just the next handshake.
pub struct Launch {
    session: String,
    workspace: PathBuf,
    active: std::sync::Arc<std::sync::OnceLock<()>>,
    _stop: tokio::sync::oneshot::Sender<()>,
    _file: Option<tempfile::NamedTempFile>,
}

impl Launch {
    /// The helper can negotiate MCP during attachment. Only a successful
    /// host attachment (or admission of this turn) enables tool execution.
    pub fn activate(&self, session: &str, cwd: &str) -> Result<(), String> {
        if self.session != session
            || dunce::canonicalize(cwd).ok().as_ref() != Some(&self.workspace)
        {
            return Err("Trello launch does not match this chat and workspace.".into());
        }
        self.active
            .set(())
            .map_err(|_| "Trello launch is already in use.".into())
    }
}

#[cfg(windows)]
mod channel {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::{
        collections::HashMap,
        io::{self, Seek, Write},
        sync::{LazyLock, Mutex},
        time::Duration,
    };
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::windows::named_pipe::{
            ClientOptions, NamedPipeClient, NamedPipeServer, ServerOptions,
        },
        sync::{oneshot, watch},
        time::timeout,
    };

    const REFUSED: &str = "Invalid or expired Trello launch. Use the current chat's command.";
    const CLOSED: &str = "Trello channel closed. Check the connection in Flock.";
    const LIFETIME: Duration = Duration::from_secs(120);
    const MAX_CALL: usize = 1024 * 1024;
    const MAX_REPLY: usize = 32 * 1024 * 1024;

    // Reconnecting with another account must not revive existing helpers.
    static CONNECTIONS: LazyLock<Mutex<HashMap<PathBuf, watch::Sender<()>>>> =
        LazyLock::new(Default::default);

    pub(super) fn change(
        root: &Path,
        write: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let mut connections = CONNECTIONS.lock().unwrap_or_else(|e| e.into_inner());
        write()?;
        connections.remove(root);
        Ok(())
    }

    // The pipe name is public. Each side proves a different random half of
    // the private ticket before any tool data crosses this one connection.
    fn name(ticket: &[u8; 64], once: bool) -> String {
        format!(
            r"\\.\pipe\flock-trello-{}-{}",
            u8::from(once),
            hex::encode(Sha256::digest(ticket))
        )
    }

    pub(super) struct Pending {
        pipe: NamedPipeServer,
        pub(super) ticket: [u8; 64],
        expires: tokio::time::Instant,
    }

    impl Pending {
        pub(super) fn new(file: Option<&mut std::fs::File>) -> Result<Self, String> {
            let ticket = credentials::random_ticket()?;
            let pipe = ServerOptions::new()
                .reject_remote_clients(true)
                .first_pipe_instance(true)
                .max_instances(1)
                .create(name(&ticket, file.is_some()))
                .map_err(|_| CLOSED)?;
            if let Some(file) = file {
                file.rewind()
                    .and_then(|()| file.write_all(hex::encode(ticket).as_bytes()))
                    .map_err(|_| "Could not publish the Trello command.")?;
            }
            Ok(Self {
                pipe,
                ticket,
                expires: tokio::time::Instant::now() + LIFETIME,
            })
        }

        async fn accept(mut self) -> io::Result<NamedPipeServer> {
            self.pipe.connect().await?;
            self.pipe.write_all(&self.ticket[..32]).await?;
            let mut proof = [0; 32];
            self.pipe.read_exact(&mut proof).await?;
            if tokio::time::Instant::now() >= self.expires || proof != self.ticket[32..] {
                return Err(io::ErrorKind::PermissionDenied.into());
            }
            Ok(self.pipe)
        }
    }

    #[cfg(test)]
    #[tokio::test]
    async fn audit_f4_expired_handshake_is_rejected_even_if_already_readable() {
        let mut pending = Pending::new(None).unwrap();
        pending.expires = tokio::time::Instant::now();
        let reference = hex::encode(pending.ticket);
        let (host, helper) = tokio::join!(pending.accept(), Helper::open(&reference, false));
        assert!(host.is_err());
        assert!(helper.is_err());
    }

    pub(super) fn start(
        root: &Path,
        session: &str,
        cwd: &str,
        file: Option<tempfile::NamedTempFile>,
    ) -> Result<(String, Launch), String> {
        let mut changed = CONNECTIONS
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entry(root.into())
            .or_default()
            .subscribe();
        if session.is_empty() || !Path::new(cwd).is_absolute() || !credentials::path(root).is_file()
        {
            return Err(REFUSED.into());
        }
        let server = Server {
            root: root.into(),
            workspace: dunce::canonicalize(cwd)
                .map_err(|_| "Could not open the chat working directory.")?,
        };
        let mut writer = file
            .as_ref()
            .map(|file| file.as_file().try_clone())
            .transpose()
            .map_err(|_| CLOSED)?;
        let pending = Pending::new(writer.as_mut())?;
        let reference = hex::encode(pending.ticket);
        let (stop, stopped) = oneshot::channel();
        let launch = Launch {
            session: session.to_owned(),
            workspace: server.workspace.clone(),
            active: Default::default(),
            _stop: stop,
            _file: file,
        };
        let active = std::sync::Arc::downgrade(&launch.active);
        let connection = changed.clone();
        tokio::spawn(async move {
            tokio::select! {
                biased;
                _ = stopped => (),
                _ = changed.changed() => (),
                _ = serve(pending, writer, &server, || {
                    if !active.upgrade().is_some_and(|a| a.get().is_some()) {
                        return Err(REFUSED.into());
                    }
                    let client = server.client()?;
                    connection.has_changed().map_err(|_| CLOSED)?;
                    Ok(client)
                }) => (),
            }
        });
        Ok((reference, launch))
    }

    pub(super) async fn serve(
        mut pending: Pending,
        mut writer: Option<std::fs::File>,
        server: &Server,
        client: impl Fn() -> Result<Client, String>,
    ) -> Result<(), String> {
        loop {
            let accepted = tokio::time::timeout_at(pending.expires, pending.accept()).await;
            // A shell command starts a separate helper each time. Publish
            // its successor before acknowledging this one, even for list.
            let next = writer.as_mut().map(|f| Pending::new(Some(f))).transpose()?;
            if let Ok(Ok(mut pipe)) = accepted {
                pipe.write_u8(1).await.map_err(|_| CLOSED)?;
                while let Ok(len) = pipe.read_u32().await {
                    if len as usize > MAX_CALL {
                        return Err(REFUSED.into());
                    }
                    let mut bytes = vec![0; len as usize];
                    pipe.read_exact(&mut bytes).await.map_err(|_| CLOSED)?;
                    let request = serde_json::from_slice(&bytes).map_err(|_| REFUSED)?;
                    let result = match client() {
                        Ok(client) => server.call(&client, request).await,
                        Err(error) => Err(error),
                    };
                    let reply = serde_json::to_vec(&result).map_err(|_| CLOSED)?;
                    if reply.len() > MAX_REPLY {
                        return Err(CLOSED.into());
                    }
                    pipe.write_u32(reply.len() as u32)
                        .await
                        .map_err(|_| CLOSED)?;
                    pipe.write_all(&reply).await.map_err(|_| CLOSED)?;
                    if next.is_some() {
                        break;
                    }
                }
            }
            let Some(fresh) = next else { return Ok(()) };
            pending = fresh;
        }
    }

    pub(super) struct Helper(tokio::sync::Mutex<Option<NamedPipeClient>>);

    impl Helper {
        pub(super) async fn open(reference: &str, once: bool) -> Result<Self, String> {
            let mut ticket = [0; 64];
            hex::decode_to_slice(reference, &mut ticket).map_err(|_| REFUSED)?;
            let mut pipe = ClientOptions::new()
                .open(name(&ticket, once))
                .map_err(|_| REFUSED)?;
            timeout(Duration::from_secs(5), async {
                let mut proof = [0; 32];
                pipe.read_exact(&mut proof).await.map_err(|_| REFUSED)?;
                if proof != ticket[..32] {
                    return Err(REFUSED);
                }
                pipe.write_all(&ticket[32..]).await.map_err(|_| REFUSED)?;
                if pipe.read_u8().await.map_err(|_| REFUSED)? != 1 {
                    return Err(REFUSED);
                }
                Ok(Self(tokio::sync::Mutex::new(Some(pipe))))
            })
            .await
            .map_err(|_| REFUSED)?
            .map_err(String::from)
        }

        pub(super) async fn execute(
            &self,
            request: CallToolRequestParams,
        ) -> Result<String, String> {
            let bytes = serde_json::to_vec(&request).map_err(|_| REFUSED)?;
            if bytes.len() > MAX_CALL {
                return Err("Trello request exceeds 1 MiB.".into());
            }
            // A cancelled read cannot leave a reply for the next tool.
            let mut slot = self.0.lock().await;
            let mut pipe = slot.take().ok_or(CLOSED)?;
            pipe.write_u32(bytes.len() as u32)
                .await
                .map_err(|_| CLOSED)?;
            pipe.write_all(&bytes).await.map_err(|_| CLOSED)?;
            let len = pipe.read_u32().await.map_err(|_| CLOSED)? as usize;
            if len > MAX_REPLY {
                return Err(CLOSED.into());
            }
            let mut reply = vec![0; len];
            pipe.read_exact(&mut reply).await.map_err(|_| CLOSED)?;
            *slot = Some(pipe);
            serde_json::from_slice(&reply).map_err(|_| CLOSED)?
        }
    }
}

#[cfg(not(windows))]
mod channel {
    use super::*;
    pub(super) fn change(
        _: &Path,
        write: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        write()
    }
    pub(super) fn start(
        _: &Path,
        _: &str,
        _: &str,
        _: Option<tempfile::NamedTempFile>,
    ) -> Result<(String, Launch), String> {
        Err("Trello requires Windows.".into())
    }
    pub(super) struct Helper;
    impl Helper {
        pub(super) async fn open(_: &str, _: bool) -> Result<Self, String> {
            Err("Trello requires Windows.".into())
        }
        pub(super) async fn execute(&self, _: CallToolRequestParams) -> Result<String, String> {
            Err("Trello requires Windows.".into())
        }
    }
}

use channel::Helper;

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
    session: &str,
    cwd: &str,
) -> Result<Option<(Value, Launch)>, String> {
    if !credentials::path(root)
        .try_exists()
        .map_err(|_| "Could not check the Trello connection.")?
    {
        return Ok(None);
    }
    let exe = std::env::current_exe().map_err(|_| "Could not locate Flock.")?;
    let turn = tempfile::Builder::new()
        .prefix("trello-")
        .tempfile_in(root.join("extensions"))
        .map_err(|_| "Could not prepare the Trello command.")?;
    let path = powershell_literal(turn.path())?;
    let (_, launch) = channel::start(root, session, cwd, Some(turn))?;
    launch.activate(session, cwd)?;
    let command = format!(
        "& {} {FLAG} (Get-Content -Raw -LiteralPath {}) {CALL} | Out-String",
        powershell_literal(&exe)?,
        path
    );
    let hint = json!({
        "type":"text","annotations":{"audience":["assistant"]},
        "text": format!("Trello is connected. If MCP tools are missing, use the same Flock Trello tools through run_command in PowerShell. Use this turn's command with UTF-8 JSON:\n$OutputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)\n'{{\"list\":true}}' | {command}\nReplace the JSON with {{\"describe\":\"trello_get_card\"}} for a schema or {{\"name\":\"trello_list_boards\",\"arguments\":{{}}}} to call. Use trello_download_attachment for files. Respect all tool permissions. Never request or read credentials.")
    });
    Ok(Some((hint, launch)))
}

struct Server {
    root: PathBuf,
    workspace: PathBuf,
}

impl Helper {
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
}

impl Server {
    #[cfg(windows)]
    fn client(&self) -> Result<Client, String> {
        let credentials = credentials::load(&self.root)?
            .ok_or("Trello is disconnected. Connect in Flock Settings.")?;
        Client::new(credentials)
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

impl ServerHandler for Helper {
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
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    else {
        return Some(1);
    };
    let Some(reference) = context.to_str() else {
        return Some(2);
    };
    let Ok(server) = runtime.block_on(Helper::open(reference, once.is_some())) else {
        eprintln!("Invalid or expired Trello context. Use the current chat's launch command.");
        return Some(2);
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
