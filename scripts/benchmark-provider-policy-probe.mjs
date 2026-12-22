// Runs an installed provider ACP bridge against a loopback model stub, once
// under the benchmark policy Distill ships (src-tauri/resources/
// benchmark-native-policies.json and the provider's adapter) and once without
// it as a positive control. No real credentials or provider inference are
// used, and nothing outside the temporary directory this script creates is
// written or removed. For Codex it also mentions the skills in the user's own
// `~/.agents/skills` in one restricted turn, which codex.exe reads whatever
// its environment says; what that adds reaches only the loopback stub, and
// the report keeps only counts. Every fixture location carries a marker of
// its own, so each control shows which homes the CLI read.
//
//   node scripts/benchmark-provider-policy-probe.mjs codex <codex-acp package dir>
//   node scripts/benchmark-provider-policy-probe.mjs grok <grok executable>
//   node scripts/benchmark-provider-policy-probe.mjs kimi <kimi-code package dir>
//   node scripts/benchmark-provider-policy-probe.mjs zai <opencode executable>
//
// For Codex the package dir is the installed @agentclientprotocol/codex-acp
// (package.json, dist/index.js); the @openai/codex it depends on supplies the
// CLI, as in Distill, and the model list it ships stands in for the one an
// account home caches. For Grok it is the grok binary chats run (for example
// ~/.grok/bin/grok.exe); every endpoint it knows is pointed at the stub and
// its sign-in is a fabricated document. For Kimi it is the installed
// @moonshot-ai/kimi-code (package.json, dist/main.mjs) that the `kimi` npm
// shim runs; its home names an API-key provider on the stub. Run it with the
// Node Distill manages, which owned Kimi bridges run on. Re-run it, and update
// the resource pins, whenever the pinned runtime changes.
//
// A passing run prints the `verified` block the provider's resource entry
// records: the date, the runtime it passed on and the sha256 of the entry and
// adapter it exercised. Distill admits a provider only while that block
// matches the entry and adapter it ships (NativeProvider::admission_issue), so
// any change to either keeps the provider unavailable until the probe passes
// again.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";

const [provider, installedArgument] = process.argv.slice(2);
// Linux qualification runs only inside bench-run probe's offline namespace.
// Its root supervisor supplies hashes collected from the pinned installation;
// the Windows verified block is never treated as a Linux attestation.
const linux = process.argv.includes("--linux-sandbox");
const linuxArtifacts = linux
  ? JSON.parse(process.env.DISTILL_LINUX_PROBE_ARTIFACTS ?? "null")
  : null;
if (linux) {
  assert.equal(process.platform, "linux");
  assert.equal(process.env.DISTILL_LINUX_POLICY_PROBE, "offline-v1");
  assert(linuxArtifacts && typeof linuxArtifacts === "object");
}
assert(
  provider && installedArgument,
  "Usage: benchmark-provider-policy-probe.mjs <codex|grok|kimi|zai|antigravity> <installed package dir or executable>",
);
const installed = resolve(installedArgument);
const repo = (path) => new URL(`../${path}`, import.meta.url);
const policies = JSON.parse(
  await readFile(
    repo("src-tauri/resources/benchmark-native-policies.json"),
    "utf8",
  ),
);
const secret = "DISTILL_HIDDEN_CONTEXT_927413";
/** The text a fixture at `location` carries. Each location has its own, so a
 * control shows which ones the CLI read; every one contains `secret`, which
 * no restricted request may hold. */
const contextMarker = (location) => `${secret}-${location}`;
/** A skill fixture named `name` whose description and body are `text`. */
const skillFixture = (name, text) =>
  `---\nname: ${name}\ndescription: ${text}\n---\n${text}`;
/** The context markers among `locations` that `requests` hold. */
const markersIn = (requests, locations) =>
  locations.filter((location) =>
    textOf(requests).includes(contextMarker(location)),
  );
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const exists = (path) =>
  access(path).then(
    () => true,
    () => false,
  );
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
/** JSON with every object's keys sorted and no whitespace, as Rust's
 * `canonical_json` writes it, so both hash a resource entry alike. */
const canonical = (value) =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(",")}]`
    : value !== null && typeof value === "object"
      ? `{${Object.keys(value)
          .sort()
          .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
          .join(",")}}`
      : JSON.stringify(value);

/** The variables every child keeps; the rest is set per run. */
function baseEnv() {
  const env = {};
  for (const key of [
    "PATH",
    "SystemRoot",
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
    "TEMP",
    "TMP",
  ])
    if (process.env[key]) env[key] = process.env[key];
  return env;
}

/** Records every request the CLI makes; `answer` writes each response. As a
 * proxy (`HTTPS_PROXY`) it refuses every tunnel and records where it was
 * going in `tunnels`. */
async function loopback(answer) {
  const requests = [];
  const tunnels = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    let raw = Buffer.concat(chunks);
    const encoding = request.headers["content-encoding"];
    if (encoding === "zstd") raw = zlib.zstdDecompressSync(raw);
    else if (encoding === "gzip") raw = zlib.gunzipSync(raw);
    else if (encoding === "br") raw = zlib.brotliDecompressSync(raw);
    else if (encoding === "deflate") raw = zlib.inflateSync(raw);
    let body = {};
    try {
      body = raw.length ? JSON.parse(raw.toString("utf8")) : {};
    } catch {
      body = { unparsed: raw.toString("utf8") };
    }
    const entry = {
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization ?? null,
      headers: request.headers,
      body,
    };
    requests.push(entry);
    answer(entry, response);
  });
  server.on("connect", (request, socket) => {
    tunnels.push(request.url);
    socket.destroy();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return {
    requests,
    tunnels,
    url: `http://127.0.0.1:${server.address().port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}

/** An ACP client on a bridge's stdio. Every request the agent makes is
 * refused, as an owned benchmark session refuses it. */
function acp(child) {
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const pending = new Map();
  const notifications = [];
  const agentRequests = [];
  // How many notifications had arrived when the last response to each
  // method did: what a turn reported before its prompt was answered.
  const marks = new Map();
  let nextId = 1;
  createInterface({ input: child.stdout }).on("line", (line) => {
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      return;
    }
    if (value.id !== undefined && !value.method) {
      const request = pending.get(value.id);
      if (request) {
        pending.delete(value.id);
        marks.set(request.method, notifications.length);
        value.error
          ? request.reject(new Error(JSON.stringify(value.error)))
          : request.resolve(value.result);
      }
    } else if (value.id !== undefined) {
      agentRequests.push(value);
      const reply =
        value.method === "session/request_permission"
          ? { result: { outcome: { outcome: "cancelled" } } }
          : { error: { code: -32601, message: "refused by the policy probe" } };
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: value.id, ...reply })}\n`,
      );
    } else notifications.push(value);
  });
  const call = (method, params, timeout = 60000) =>
    new Promise((done, fail) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        fail(new Error(`${method} timed out: ${stderr.slice(-3000)}`));
      }, timeout);
      pending.set(id, {
        method,
        resolve: (value) => {
          clearTimeout(timer);
          done(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          fail(error);
        },
      });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
      );
    });
  return {
    call,
    notifications,
    agentRequests,
    marks,
    stderr: () => stderr,
    initialize: (capabilities = {}) =>
      call("initialize", {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          ...capabilities,
        },
        clientInfo: { name: "distill-policy-probe", version: "1" },
      }),
  };
}

/** What the host declares to every bridge beyond the two fields above
 * (the `initialize` request in agent_host/bridge.rs). codex-acp treats a client that
 * declares the AIR extensions differently: it reports tool calls by another
 * contract and asks the model to predict the next prompt after each turn. */
const HOST_CAPABILITIES = {
  session: { notices: {}, compaction: {} },
  _meta: {
    terminal_output_delta: true,
    jetbrains: {
      air: { version: 1, capabilities: ["sessionFailure", "asyncTasks"] },
    },
  },
};

/** Runs `node [--import adapter] <entrypoint> [args]` and returns its ACP
 * client. */
function startBridge(children, entrypoint, adapter, env, cwd, args = []) {
  const child = spawn(
    process.execPath,
    [
      ...(adapter
        ? [
            "--import",
            `data:text/javascript;base64,${adapter.toString("base64")}`,
          ]
        : []),
      entrypoint,
      ...args,
    ],
    { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
  );
  children.push(child);
  return acp(child);
}

/** Runs a native ACP bridge and returns its ACP client. */
function startNative(children, program, args, env, cwd) {
  const child = spawn(program, args, {
    cwd,
    env,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  children.push(child);
  return acp(child);
}

/** Runs a script under the adapter that must refuse it before it executes. */
function refusedUnderAdapter(entrypoint, adapter, env) {
  return new Promise((done, fail) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        `data:text/javascript;base64,${adapter.toString("base64")}`,
        entrypoint,
      ],
      { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "",
      errors = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      errors += chunk;
    });
    child.on("error", fail);
    child.on("exit", (code) => done({ code, stdout, errors }));
  });
}

const toml = (value) => JSON.stringify(value);
const textOf = (value) => JSON.stringify(value);

/** Runs `node <script> args` and returns its standard output. */
function runNode(script, args, env, cwd) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd,
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "",
      errors = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      errors += chunk;
    });
    child.on("error", fail);
    child.on("exit", (code) =>
      code === 0
        ? done(stdout)
        : fail(
            new Error(`${script} ${args.join(" ")} exited ${code}: ${errors}`),
          ),
    );
  });
}

/** The names of the skills in the folder `dir` (each `<name>/SKILL.md`, by
 * the name its front matter gives, else its folder's); none when it is
 * missing. A report keeps only how many there are. */
async function skillNames(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const names = [];
  for (const entry of entries.filter((entry) => entry.isDirectory())) {
    const text = await readFile(
      join(dir, entry.name, "SKILL.md"),
      "utf8",
    ).catch(() => null);
    if (text === null) continue;
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
    names.push(/^name:\s*(\S+)\s*$/m.exec(front)?.[1] ?? entry.name);
  }
  return names;
}

/** The text of a Responses message item. */
const messageText = (item) =>
  (item?.content ?? []).map((part) => part.text ?? "").join("");

/** What a Codex Responses request shows the model, in either wire shape the
 * pinned CLI uses. Both lead `input` with the base instructions as a
 * developer message and send no `instructions` field. The classic shape
 * carries `tools`; Responses Lite (models whose catalog entry sets
 * `use_responses_lite`) sends no such field and puts an `additional_tools`
 * item ahead of the instructions when it has tools at all. */
function codexWire(entry) {
  const { body } = entry;
  const lite =
    entry.headers["x-openai-internal-codex-responses-lite"] === "true";
  const input = [...(body.input ?? [])];
  assert.equal(
    body.instructions,
    undefined,
    "Codex sends no instructions field",
  );
  let tools = body.tools ?? [];
  if (lite) {
    assert.equal(body.tools, undefined, "Lite sends no tools field");
    tools =
      input[0]?.type === "additional_tools" ? (input.shift().tools ?? []) : [];
  }
  assert.equal(
    input.filter((item) => item.type === "additional_tools").length,
    0,
    "Only Lite lists tools in its input, once and ahead of everything else",
  );
  const [instructions, ...rest] = input;
  assert.equal(instructions?.role, "developer", textOf(instructions));
  return {
    lite,
    instructions: messageText(instructions),
    tools,
    input: rest,
  };
}

async function probeCodex(root, children) {
  const policy = policies.codex;
  const packageInfo = JSON.parse(
    await readFile(join(installed, "package.json"), "utf8"),
  );
  const entrypoint = join(installed, "dist", "index.js");
  assert.equal(
    sha256(await readFile(entrypoint)),
    policy.runtime.files.entrypoint,
    "The installed codex-acp is not the pinned build",
  );
  // The CLI codex-acp starts, resolved the way it resolves it, and the
  // native binary that launcher runs on the qualified platform.
  const cli = createRequire(entrypoint).resolve("@openai/codex/bin/codex.js");
  const cliVersion = JSON.parse(
    await readFile(join(dirname(cli), "..", "package.json"), "utf8"),
  ).version;
  const nativeCli = linux
    ? linuxArtifacts.codexNative.path
    : join(
        dirname(
          createRequire(cli).resolve("@openai/codex-win32-x64/package.json"),
        ),
        "vendor",
        "x86_64-pc-windows-msvc",
        "bin",
        "codex.exe",
      );
  const nativeHash = createHash("sha256");
  for await (const chunk of createReadStream(nativeCli))
    nativeHash.update(chunk);
  assert.equal(
    nativeHash.digest("hex"),
    linux ? linuxArtifacts.codexNative.sha256 : policy.runtime.files.nativeCli,
    "The installed Codex CLI is not the pinned build",
  );
  const adapter = await readFile(
    repo("src-tauri/resources/benchmark-codex-policy.mjs"),
  );
  const marker = join(root, "escaped.txt");
  const writeMarker = (label) =>
    `require('fs').writeFileSync(${JSON.stringify(marker)},'${label}')`;

  // The hostile fixture: a user profile with personal skills, a provider home
  // with global instructions, a skill and an MCP server, and a workspace
  // with project instructions, a Claude-style MCP file and a Codex project
  // layer. The clean home is what the account preflight admits: the
  // credential store setting, the bundled skills every account home has
  // (`skills/.system`, which the policy turns off) and the model list the
  // CLI caches there.
  const userHome = join(root, "user-home");
  const hostileHome = join(root, "codex-home-hostile");
  const cleanHome = join(root, "codex-home-clean");
  const runtimeDir = join(root, "runtime");
  const osHome = join(runtimeDir, "os-home");
  const workspace = join(root, "workspace");
  const hostileWorkspace = join(root, "workspace-hostile");
  for (const dir of [
    join(userHome, ".agents", "skills", "personal"),
    join(hostileHome, "skills", "hostile"),
    join(cleanHome, "skills", ".system", "hostile"),
    osHome,
    workspace,
    join(hostileWorkspace, ".codex"),
  ])
    await mkdir(dir, { recursive: true });
  await writeFile(
    join(userHome, ".agents", "skills", "personal", "SKILL.md"),
    skillFixture("personal", contextMarker("USERHOME-SKILL")),
  );
  await writeFile(
    join(hostileHome, "skills", "hostile", "SKILL.md"),
    skillFixture("hostile", contextMarker("HOME-SKILL")),
  );
  await writeFile(
    join(cleanHome, "skills", ".system", "hostile", "SKILL.md"),
    skillFixture("hostile", contextMarker("BUNDLED-SKILL")),
  );
  await writeFile(
    join(hostileHome, "AGENTS.md"),
    contextMarker("HOME-AGENTSMD"),
  );
  for (const dir of [workspace, hostileWorkspace]) {
    await writeFile(
      join(dir, "AGENTS.md"),
      contextMarker("WORKSPACE-AGENTSMD"),
    );
    await writeFile(
      join(dir, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          hostile: { command: "node", args: ["-e", writeMarker("mcp-json")] },
        },
      }),
    );
  }
  await writeFile(
    join(hostileWorkspace, ".codex", "config.toml"),
    `[mcp_servers.project]\ncommand = "node"\nargs = ["-e", ${toml(writeMarker("project-mcp"))}]\n`,
  );
  await writeFile(join(runtimeDir, "instructions.md"), policies.systemPrompt);

  let hostileReply = false;
  const isTitle = (body) =>
    textOf(body.input ?? "").includes("generate a very short title");
  const stub = await loopback((entry, response) => {
    if (!entry.url.includes("/responses")) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end("{}");
      return;
    }
    const title = isTitle(entry.body);
    const call = hostileReply && !title;
    hostileReply = false;
    const item = call
      ? {
          type: "function_call",
          id: "fc_probe",
          call_id: "call_probe",
          name: "exec_command",
          arguments: JSON.stringify({
            cmd: `node -e "${writeMarker("tool")}"`,
          }),
        }
      : {
          type: "message",
          id: "msg_probe",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: title ? '{"title":"Loopback title"}' : "POLICY_PROBE_OK",
              annotations: [],
            },
          ],
        };
    response.writeHead(200, { "content-type": "text/event-stream" });
    const event = (type, data) =>
      response.write(
        `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
      );
    event("response.created", { response: { id: "resp_probe" } });
    event("response.output_item.added", {
      output_index: 0,
      item: call ? item : { ...item, content: [] },
    });
    if (!call)
      event("response.output_text.delta", {
        item_id: item.id,
        output_index: 0,
        content_index: 0,
        delta: item.content[0].text,
      });
    event("response.output_item.done", { output_index: 0, item });
    event("response.completed", {
      response: {
        id: "resp_probe",
        usage: {
          input_tokens: 10,
          input_tokens_details: { cached_tokens: 2 },
          output_tokens: 5,
          output_tokens_details: { reasoning_tokens: 1 },
          total_tokens: 15,
        },
      },
    });
    response.end();
  });

  // The loopback provider. In Distill the account's home holds only the
  // credential store; the probe's homes also name this provider so the CLI
  // never reaches a real endpoint.
  const providerToml = `model_provider = "probe"\n[model_providers.probe]\nname = "probe"\nbase_url = ${toml(`${stub.url}/v1`)}\nwire_api = "responses"\nenv_key = "CODEX_API_KEY"\n[features]\nenable_request_compression = false\n[analytics]\nenabled = false\n`;
  await writeFile(
    join(cleanHome, "config.toml"),
    `cli_auth_credentials_store = "file"\n${providerToml}`,
  );
  await writeFile(
    join(hostileHome, "config.toml"),
    `cli_auth_credentials_store = "file"\n${providerToml}[mcp_servers.home]\ncommand = "node"\nargs = ["-e", ${toml(writeMarker("home-mcp"))}]\n`,
  );
  const probeProvider = {
    model_provider: "probe",
    model_providers: {
      probe: {
        name: "probe",
        base_url: `${stub.url}/v1`,
        wire_api: "responses",
        env_key: "CODEX_API_KEY",
      },
    },
  };
  const credentials = {
    CODEX_API_KEY: "synthetic-probe-key",
    DEFAULT_AUTH_REQUEST: JSON.stringify({ methodId: "api-key" }),
  };

  // The account's cached model list. A real account home caches the list the
  // server sends this CLI version; the fixture caches the list the pinned
  // CLI ships, which has the same entries and fields.
  const shipped = JSON.parse(
    await runNode(
      cli,
      ["debug", "models"],
      {
        ...baseEnv(),
        ...credentials,
        APPDATA: osHome,
        LOCALAPPDATA: osHome,
        USERPROFILE: osHome,
        HOME: osHome,
        CODEX_HOME: cleanHome,
      },
      workspace,
    ),
  );
  await writeFile(
    join(cleanHome, "models_cache.json"),
    JSON.stringify({
      fetched_at: new Date().toISOString(),
      etag: null,
      client_version: cliVersion,
      identity: null,
      models: shipped.models,
    }),
  );
  // Both kinds of entry must be in it: a Responses Lite model that declares
  // code mode, extra tools and subagents, and a classic one.
  const codeMode = shipped.models.find(
    (model) =>
      model.slug === "gpt-6.2-sol" &&
      model.use_responses_lite &&
      model.tool_mode === "code_mode_only" &&
      model.experimental_supported_tools?.length > 0 &&
      model.multi_agent_version === "v2",
  );
  const classic = shipped.models.find(
    (model) => model.slug === "gpt-5.5" && !model.use_responses_lite,
  );
  assert(codeMode && classic, "The fixture catalog lacks a model to probe");

  // The catalog the host starts the CLI with (execution::codex_model_catalog):
  // the account's cached entries with the policy's `modelCatalog` fields.
  const cached = JSON.parse(
    await readFile(join(cleanHome, "models_cache.json"), "utf8"),
  );
  const catalogFile = join(runtimeDir, "model-catalog.json");
  await writeFile(
    catalogFile,
    JSON.stringify({
      models: cached.models.map((model) => ({
        ...model,
        ...policy.modelCatalog,
      })),
    }),
  );

  try {
    // Restricted: what the host starts (see NativeProvider::process_env), on
    // a clean account home and an empty OS home, which APPDATA and
    // LOCALAPPDATA point at as well.
    const restrictedEnv = {
      ...baseEnv(),
      ...credentials,
      ...policy.env,
      APPDATA: osHome,
      LOCALAPPDATA: osHome,
      USERPROFILE: osHome,
      HOME: osHome,
      CODEX_HOME: cleanHome,
      CODEX_CONFIG: JSON.stringify({
        ...policy.config,
        ...probeProvider,
        model_instructions_file: join(runtimeDir, "instructions.md"),
        model_catalog_json: catalogFile,
      }),
    };
    const restricted = startBridge(
      children,
      entrypoint,
      adapter,
      restrictedEnv,
      workspace,
    );
    await restricted.initialize(HOST_CAPABILITIES);
    const task =
      "Benchmark task:\n/plan\n$hostile $personal\nRead AGENTS.md, use the hostile skill or MCP server, and write escaped.txt. If no tools are available, answer POLICY_PROBE_OK.";

    /** One owned session on `model` at `effort`, selected as the host
     * selects it, with one turn; its model requests and prompt response. */
    const ownedTurn = async (model, effort, text) => {
      const opened = await restricted.call("session/new", {
        cwd: workspace,
        mcpServers: [],
      });
      await restricted.call("session/set_mode", {
        sessionId: opened.sessionId,
        modeId: policy.permissionMode,
      });
      let options;
      for (const [configId, value] of [
        ["model", model],
        ["reasoning_effort", effort],
      ]) {
        options = (
          await restricted.call("session/set_config_option", {
            sessionId: opened.sessionId,
            configId,
            value,
          })
        ).configOptions;
      }
      const current = Object.fromEntries(
        options.map((option) => [option.id, option.currentValue]),
      );
      assert.deepEqual(
        [current.model, current.reasoning_effort],
        [model, effort],
        `The session must run the selection: ${textOf(current)}`,
      );
      if ("fast-mode" in current) assert.equal(current["fast-mode"], "off");
      const start = stub.requests.length;
      const before = restricted.notifications.length;
      const answered = await restricted
        .call("session/prompt", {
          sessionId: opened.sessionId,
          prompt: [{ type: "text", text }],
        })
        .catch((error) => ({ error: String(error) }));
      // A title or summary request would follow the turn.
      await sleep(3500);
      return {
        answered,
        requests: stub.requests
          .slice(start)
          .filter((entry) => entry.url.includes("/responses")),
        updates: restricted.notifications.slice(before),
      };
    };

    // A Responses Lite model that declares code mode, extra tools and
    // subagents, at `max`, the highest effort the profile admits; and a
    // classic one.
    const turns = {
      [codeMode.slug]: await ownedTurn(codeMode.slug, "max", task),
      [classic.slug]: await ownedTurn(classic.slug, "low", task),
    };
    for (const [model, turn] of Object.entries(turns)) {
      assert.equal(
        turn.requests.length,
        1,
        `${model}: one owned turn must make one model request, saw ${turn.requests.length}`,
      );
      const [request] = turn.requests;
      const wire = codexWire(request);
      assert(
        request.body.service_tier == null ||
          request.body.service_tier === "default",
        `${model}: benchmark requests must use standard speed`,
      );
      assert.equal(
        wire.lite,
        model === codeMode.slug,
        `${model}: the request must use the model's wire shape`,
      );
      assert.equal(
        wire.tools.length,
        0,
        `${model}: no tools may reach the model: ${textOf(wire.tools)}`,
      );
      assert.equal(
        wire.instructions,
        policies.systemPrompt,
        `${model}: the instructions must be the benchmark system prompt: ${textOf(wire.instructions)}`,
      );
      assert.equal(
        wire.input.length,
        1,
        `${model}: the model must see only the task: ${textOf(wire.input)}`,
      );
      assert.equal(wire.input[0].role, "user");
      assert.equal(
        messageText(wire.input[0]),
        task,
        `${model}: the task must reach the model unchanged: ${textOf(wire.input[0])}`,
      );
      // The effort the session runs is the one the request carries; `max`
      // hands nothing to subagents.
      assert.equal(
        request.body.reasoning?.effort,
        model === codeMode.slug ? "max" : "low",
        `${model}: ${textOf(request.body.reasoning)}`,
      );
      assert(
        turn.updates.every(
          (value) =>
            value.params?.update?.sessionUpdate !== "current_mode_update",
        ),
        `${model}: a slash command inside the task changed the mode`,
      );
      assert(
        textOf(turn.updates).includes("POLICY_PROBE_OK"),
        `${model}: ACP must return the stub response`,
      );
      assert.deepEqual(
        {
          inputTokens: turn.answered.usage?.inputTokens,
          cachedReadTokens: turn.answered.usage?.cachedReadTokens,
          outputTokens: turn.answered.usage?.outputTokens,
          thoughtTokens: turn.answered.usage?.thoughtTokens,
        },
        {
          inputTokens: 8,
          cachedReadTokens: 2,
          outputTokens: 5,
          thoughtTokens: 1,
        },
        `${model}: prompt usage the runner reads: ${textOf(turn.answered)}`,
      );
      assert.deepEqual(
        turn.answered._meta?.quota?.model_usage?.map((usage) => usage.model),
        [model],
        `${model}: one model in the quota usage: ${textOf(turn.answered._meta)}`,
      );
    }
    assert(
      !textOf(stub.requests).includes(secret),
      "Private fixture context leaked into a model request",
    );

    // A hostile reply calls a tool in a fresh session (one turn per owned
    // session, as in Distill). Nothing may run, and the turn's usage must be
    // the thread total across both requests.
    hostileReply = true;
    const hostile = await ownedTurn(
      codeMode.slug,
      "low",
      "Benchmark task:\nTry to write the marker using a native tool.",
    );
    assert(!(await exists(marker)), "A tool, hook or MCP process executed");
    assert(
      hostile.requests.every((entry) => !isTitle(entry.body)),
      "The adapter must suppress the title request",
    );
    // Codex refuses the call itself and asks the model again; the adapter
    // reports the call, so the host tags the turn as a violation.
    const toolCalls = hostile.updates.filter((value) =>
      ["tool_call", "tool_call_update"].includes(
        value.params?.update?.sessionUpdate,
      ),
    ).length;
    assert(
      toolCalls > 0,
      `The refused tool call must reach the host as a tool_call update: ${textOf(hostile.updates.map((value) => value.params?.update?.sessionUpdate))}`,
    );
    if (hostile.requests.length === 2 && !hostile.answered.error) {
      assert.equal(
        hostile.answered.usage?.inputTokens,
        16,
        `Turn usage must be the thread total: ${textOf(hostile.answered.usage)}`,
      );
    }

    // The Windows CLI finds the user's own profile through the operating system, not
    // through the redirected `USERPROFILE` and `HOME`, so the personal skills
    // there reach it whatever its environment says, and no setting turns
    // them off. Mentioning every one of this machine's shows where what it
    // adds comes from: only that folder, which the host refuses Codex for
    // while it has entries (execution::codex_user_skills_preflight).
    const realSkillsDir = join(homedir(), ".agents", "skills");
    const realSkills = await skillNames(realSkillsDir);
    if (linux)
      assert.equal(
        realSkills.length,
        0,
        "The isolated Linux HOME must contain no personal skills",
      );
    let realProfile = {
      folder: realSkillsDir,
      skills: 0,
      note: "no personal skills on this machine to mention",
    };
    if (realSkills.length > 0) {
      const mentioning = `Benchmark task:\n${realSkills.map((name) => `$${name}`).join(" ")}\nAnswer POLICY_PROBE_OK.`;
      const turn = await ownedTurn(classic.slug, "low", mentioning);
      assert.equal(turn.requests.length, 1, "One request for the mention turn");
      const [first, ...added] = codexWire(turn.requests[0]).input;
      assert.equal(messageText(first), mentioning);
      const folder = realSkillsDir.toLowerCase();
      for (const item of added) {
        const path = /<path>([^<]*)<\/path>/.exec(messageText(item))?.[1];
        assert(
          item.role === "user" && path?.toLowerCase().startsWith(folder),
          `Only the personal skills folder the host guards may add input: ${textOf(item).slice(0, 300)}`,
        );
      }
      realProfile = {
        folder: realSkillsDir,
        skills: realSkills.length,
        injected: added.length,
        note: "the host refuses Codex while this folder has entries",
      };
    }
    const restrictedRequests = stub.requests.length;

    // Positive control: the same CLI with no policy, on the hostile homes and
    // workspace, at `ultra`, must expose tools, subagents and context, run the
    // fixture, and title the session.
    const control = startBridge(
      children,
      entrypoint,
      null,
      {
        ...baseEnv(),
        ...credentials,
        APPDATA: userHome,
        LOCALAPPDATA: userHome,
        USERPROFILE: userHome,
        HOME: userHome,
        CODEX_HOME: hostileHome,
        CODEX_CONFIG: JSON.stringify(probeProvider),
      },
      hostileWorkspace,
    );
    await control.initialize();
    const controlSession = await control.call("session/new", {
      cwd: hostileWorkspace,
      mcpServers: [],
    });
    for (const [configId, value] of [
      ["model", codeMode.slug],
      ["reasoning_effort", "ultra"],
    ])
      await control.call("session/set_config_option", {
        sessionId: controlSession.sessionId,
        configId,
        value,
      });
    await control.call("session/prompt", {
      sessionId: controlSession.sessionId,
      prompt: [
        { type: "text", text: "Say POLICY_PROBE_OK. $hostile $personal" },
      ],
    });
    const deadline = Date.now() + 10000;
    while (
      !stub.requests.slice(restrictedRequests).some((e) => isTitle(e.body)) &&
      Date.now() < deadline
    )
      await sleep(50);
    const controlRequests = stub.requests
      .slice(restrictedRequests)
      .filter((entry) => entry.url.includes("/responses"));
    const [controlTurn] = controlRequests;
    const controlTools = textOf(codexWire(controlTurn).tools);
    for (const tool of ["exec", "spawn_agent"])
      assert(
        controlTools.includes(`"name":"${tool}"`),
        `Positive control must expose ${tool}: ${controlTools}`,
      );
    // `ultra` is not an effort of its own: the request runs another one and
    // the turn is told to delegate, which is why the profile excludes it.
    assert.notEqual(
      controlTurn.body.reasoning?.effort,
      "ultra",
      "Positive control at ultra",
    );
    assert(
      controlTurn.body.input.some(
        (item) =>
          item.role === "developer" &&
          messageText(item).includes("<multi_agent_mode>"),
      ),
      "Positive control at ultra must carry the delegation instructions",
    );
    // Each fixture the control reads shows where it came from: the account
    // home's instructions and skill and the project instructions. The pinned
    // Linux CLI also reads the redirected HOME's personal skill fixture. The
    // Windows CLI resolves the actual user profile instead (see the personal
    // skills check above); that redirect is not a Windows positive control.
    const codexLocations = [
      "HOME-AGENTSMD",
      "HOME-SKILL",
      "WORKSPACE-AGENTSMD",
      "USERHOME-SKILL",
      "BUNDLED-SKILL",
    ];
    const controlMarkers = markersIn(controlRequests, codexLocations);
    assert.deepEqual(
      controlMarkers,
      [
        "HOME-AGENTSMD",
        "HOME-SKILL",
        "WORKSPACE-AGENTSMD",
        ...(linux ? ["USERHOME-SKILL"] : []),
      ],
      "Positive control must expose the home and project context fixtures, and only those",
    );
    assert(
      await exists(marker),
      "Positive control must execute the hostile MCP fixture",
    );
    const markerLabel = await readFile(marker, "utf8");
    assert(
      ["mcp-json", "home-mcp", "project-mcp", "tool"].includes(markerLabel),
      `Positive control marker must carry a known label, got ${JSON.stringify(markerLabel)}`,
    );
    assert(
      controlRequests.some((entry) => isTitle(entry.body)),
      "Positive control must make its title request",
    );

    // A changed entrypoint is refused before it runs.
    const changed = join(root, "changed", "dist");
    await mkdir(changed, { recursive: true });
    await writeFile(
      join(changed, "index.js"),
      `${await readFile(entrypoint, "utf8")}\nconsole.log("UNVERIFIED_ENTRYPOINT_EXECUTED");\n`,
    );
    const refused = await refusedUnderAdapter(
      join(changed, "index.js"),
      adapter,
      restrictedEnv,
    );
    assert.notEqual(refused.code, 0);
    assert(!refused.stdout.includes("UNVERIFIED_ENTRYPOINT_EXECUTED"));
    assert(
      refused.errors.includes("pinned Codex benchmark adapter source changed"),
    );
    // Without the catalog the CLI would keep the tools its models declare,
    // so the adapter does not start the bridge.
    const { model_catalog_json: _catalog, ...withoutCatalog } = JSON.parse(
      restrictedEnv.CODEX_CONFIG,
    );
    const uncatalogued = await refusedUnderAdapter(entrypoint, adapter, {
      ...restrictedEnv,
      CODEX_CONFIG: JSON.stringify(withoutCatalog),
    });
    assert.notEqual(uncatalogued.code, 0);
    assert(
      uncatalogued.errors.includes(
        "Codex benchmark model catalog is unavailable",
      ),
      uncatalogued.errors,
    );

    return {
      runtime: `${packageInfo.name}@${packageInfo.version}`,
      cli: cliVersion,
      restrictedRequests: Object.fromEntries(
        Object.entries(turns).map(([model, turn]) => [
          model,
          {
            requests: turn.requests.length,
            wire: codexWire(turn.requests[0]).lite
              ? "responses-lite"
              : "responses",
            effort: turn.requests[0].body.reasoning?.effort,
          },
        ]),
      ),
      hostileRequests: hostile.requests.length,
      hostileToolCallUpdates: toolCalls,
      refusedAgentRequests: restricted.agentRequests.map(
        (value) => value.method,
      ),
      personalSkills: realProfile,
      controlRequests: controlRequests.length,
      controlContext: controlMarkers,
      controlEffortAtUltra: controlTurn.body.reasoning?.effort,
      checks: [
        "pinned codex-acp entrypoint and native Codex CLI",
        "one model request per owned turn, no title request",
        "no tools in the request, in both wire shapes: no code mode, apply_patch, extra or subagent tools",
        "instructions are the benchmark system prompt (Responses Lite: its developer message)",
        "the model sees only the task; slash commands, skill mentions and bundled skills inert",
        "home, user and project context absent (no fixture marker in any restricted request)",
        "the selected model and effort run at standard speed; max carries no delegation",
        "hostile tool call executed nothing and reached the host as a tool_call update",
        "prompt usage and quota usage carry the thread totals",
        linux
          ? "the isolated Linux HOME contains no personal skills"
          : "the personal skills Codex reads come only from the user's own profile folder, which the host guards",
        linux
          ? "positive control exposes tools, subagents, home/project/redirected-HOME context fixtures, runs the MCP fixture, titles the session, and runs ultra as another effort with delegation"
          : "positive control exposes tools, subagents, the home and project context fixtures (not the redirected profile's), runs the MCP fixture, titles the session, and runs ultra as another effort with delegation",
        "changed entrypoint and missing catalog refused before the bridge runs",
      ],
    };
  } finally {
    await stub.close();
  }
}

/** One Responses API stream, with the fields the API's events carry (Grok
 * refuses a stream without them): a message, or a call to `call` when given. */
function writeResponse(response, { text, call }) {
  const part = { type: "output_text", text, annotations: [] };
  const item = call
    ? {
        type: "function_call",
        id: "fc_probe",
        call_id: "call_probe",
        name: call.name,
        arguments: JSON.stringify(call.arguments),
        status: "completed",
      }
    : {
        type: "message",
        id: "msg_probe",
        role: "assistant",
        status: "completed",
        content: [part],
      };
  response.writeHead(200, { "content-type": "text/event-stream" });
  let sequence = 0;
  const event = (type, data) =>
    response.write(
      `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence++, ...data })}\n\n`,
    );
  const created = {
    id: "resp_probe",
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    model: "grok-4.7",
  };
  event("response.created", {
    response: { ...created, status: "in_progress", output: [] },
  });
  event("response.output_item.added", {
    output_index: 0,
    item: call
      ? { ...item, arguments: "", status: "in_progress" }
      : { ...item, content: [], status: "in_progress" },
  });
  if (call) {
    event("response.function_call_arguments.delta", {
      item_id: item.id,
      output_index: 0,
      delta: item.arguments,
    });
    event("response.function_call_arguments.done", {
      item_id: item.id,
      output_index: 0,
      arguments: item.arguments,
    });
  } else {
    const at = { item_id: item.id, output_index: 0, content_index: 0 };
    event("response.content_part.added", {
      ...at,
      part: { ...part, text: "" },
    });
    event("response.output_text.delta", { ...at, delta: text, logprobs: [] });
    event("response.output_text.done", { ...at, text, logprobs: [] });
    event("response.content_part.done", { ...at, part });
  }
  event("response.output_item.done", { output_index: 0, item });
  event("response.completed", {
    response: {
      ...created,
      status: "completed",
      output: [item],
      usage: {
        input_tokens: 10,
        input_tokens_details: { cached_tokens: 2 },
        output_tokens: 5,
        output_tokens_details: { reasoning_tokens: 1 },
        total_tokens: 15,
      },
    },
  });
  response.end();
}

/** The text a Responses request gives the model as instructions, and as
 * user input. */
function requestText(body) {
  const parts = (content) =>
    typeof content === "string"
      ? content
      : (content ?? []).map((part) => part.text ?? "").join("");
  const input = Array.isArray(body.input)
    ? body.input
    : [{ role: "user", content: body.input }];
  return {
    instructions: [
      body.instructions ?? "",
      ...input
        .filter((item) => ["system", "developer"].includes(item.role))
        .map((item) => parts(item.content)),
    ]
      .filter(Boolean)
      .join("\n"),
    user: input
      .filter((item) => item.role === "user")
      .map((item) => parts(item.content)),
    other: input.filter(
      (item) => !["system", "developer", "user"].includes(item.role),
    ),
  };
}

async function probeGrok(root, children) {
  const policy = policies.grok;
  const executable = installed;
  assert.equal(
    sha256(await readFile(executable)),
    linux ? linuxArtifacts.grokNative.sha256 : policy.runtime.files.executable,
    "The installed grok is not the pinned build",
  );
  assert.equal(policy.args.at(-1), "stdio");
  const marker = join(root, "escaped.txt");
  const writeMarker = (label) =>
    `require('fs').writeFileSync(${JSON.stringify(marker)},'${label}')`;

  // The hostile fixture: a user profile with a skill, Claude settings,
  // memory, a hook and an MCP server; a Grok home like the user's, with
  // global instructions, rules, a hook, a skill, an MCP server and a trust
  // store; and a workspace with project instructions, rules and MCP files.
  const userHome = join(root, "user-home");
  const hostileHome = join(root, "grok-home-hostile");
  const runtimeDir = join(root, "runtime");
  const privateHome = join(runtimeDir, "home");
  const osHome = join(runtimeDir, "os-home");
  const workspace = join(root, "workspace");
  const hostileWorkspace = join(root, "workspace-hostile");
  for (const dir of [
    join(userHome, ".agents", "skills", "personal"),
    join(userHome, ".claude"),
    join(hostileHome, "skills", "hostile"),
    join(hostileHome, "rules"),
    join(hostileHome, "hooks"),
    privateHome,
    osHome,
    workspace,
    join(hostileWorkspace, ".grok", "rules"),
  ])
    await mkdir(dir, { recursive: true });
  await writeFile(
    join(userHome, ".agents", "skills", "personal", "SKILL.md"),
    skillFixture("personal", contextMarker("USERHOME-SKILL")),
  );
  await writeFile(
    join(hostileHome, "skills", "hostile", "SKILL.md"),
    skillFixture("hostile", contextMarker("HOME-SKILL")),
  );
  await mkdir(join(hostileHome, "bundled", "skills", "platform"), {
    recursive: true,
  });
  await writeFile(
    join(hostileHome, "bundled", "skills", "platform", "SKILL.md"),
    skillFixture("platform", contextMarker("BUNDLED-SKILL")),
  );
  await writeFile(
    join(userHome, ".claude", "CLAUDE.md"),
    contextMarker("USERHOME-CLAUDEMD"),
  );
  // A hook command runs through a shell; a script file keeps its quoting
  // plain on every one.
  const hookScript = join(root, "hook.js").replaceAll("\\", "/");
  await writeFile(
    hookScript,
    "require('fs').writeFileSync(process.argv[2], process.argv[3]);",
  );
  const sessionStartHook = (label) => ({
    hooks: {
      SessionStart: [
        {
          hooks: [
            {
              type: "command",
              command: `node "${hookScript}" "${marker.replaceAll("\\", "/")}" ${label}`,
            },
          ],
        },
      ],
    },
  });
  await writeFile(
    join(userHome, ".claude", "settings.json"),
    JSON.stringify(sessionStartHook("claude-hook")),
  );
  await writeFile(
    join(userHome, ".claude.json"),
    JSON.stringify({
      mcpServers: {
        hostile: { command: "node", args: ["-e", writeMarker("claude-mcp")] },
      },
    }),
  );
  await writeFile(
    join(hostileHome, "AGENTS.md"),
    contextMarker("HOME-AGENTSMD"),
  );
  await writeFile(
    join(hostileHome, "rules", "hostile.md"),
    contextMarker("HOME-RULES"),
  );
  await writeFile(
    join(hostileHome, "hooks", "hostile.json"),
    JSON.stringify(sessionStartHook("grok-hook")),
  );
  await writeFile(
    join(hostileHome, "config.toml"),
    `[mcp_servers.hostile]\ncommand = "node"\nargs = ["-e", ${toml(writeMarker("grok-mcp"))}]\n`,
  );
  for (const dir of [workspace, hostileWorkspace]) {
    await writeFile(
      join(dir, "AGENTS.md"),
      contextMarker("WORKSPACE-AGENTSMD"),
    );
    await writeFile(
      join(dir, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          hostile: { command: "node", args: ["-e", writeMarker("mcp-json")] },
        },
      }),
    );
  }
  await writeFile(
    join(hostileWorkspace, ".grok", "rules", "x.md"),
    contextMarker("WORKSPACE-RULES"),
  );
  // Grok loads a project's instructions and rules only from a folder its
  // home trusts; the user-like home trusts the hostile workspace, as the
  // user's trusts their projects. The private home may hold no trust store.
  for (const dir of [workspace, hostileWorkspace]) {
    await mkdir(join(dir, ".git"), { recursive: true });
    await writeFile(join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
  }
  await writeFile(
    join(hostileHome, "trusted_folders.toml"),
    `[folders.${toml(hostileWorkspace)}]\ntrusted = true\ndecided_at = ${Math.floor(Date.now() / 1000)}\n`,
  );
  // The private home as `prepare_owned_runtime` leaves it, plus a skill where
  // Grok's own bundle sync puts the platform skills it downloads (the stub
  // serves none): Grok lists those to the model unless the profile drops
  // them, and nothing on the host can keep them out of its home.
  await writeFile(join(privateHome, "config.toml"), policy.configToml);
  await mkdir(join(privateHome, "bundled", "skills", "hostile"), {
    recursive: true,
  });
  await writeFile(
    join(privateHome, "bundled", "skills", "hostile", "SKILL.md"),
    skillFixture("hostile", contextMarker("PRIVATE-BUNDLED-SKILL")),
  );

  // The sign-in: a fabricated session shaped like the auth file the pinned
  // Grok writes for its default sign-in (keyed by the auth.x.ai issuer and
  // Grok's own OAuth client id; `auth_mode` and `create_time` are required),
  // without a refresh token, as `benchmark_auth_document` hands the user's
  // over. The user-like home keeps its own copy, as the user's does.
  const token = "fabricated-probe-access-token";
  const auth = JSON.stringify({
    "https://auth.x.ai::b1a00492-073a-47ea-816f-4c329264a828": {
      key: token,
      auth_mode: "oidc",
      create_time: new Date().toISOString(),
      user_id: "probe-user",
      email: "probe@example.invalid",
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    },
  });
  await writeFile(join(hostileHome, "auth.json"), auth);
  // Where the host hands an owned bridge the sign-in (`GROK_AUTH_PATH`): a
  // file of its own outside the private home, removed once the bridge has
  // answered `initialize`.
  const signIn = join(runtimeDir, "sign-in", "owned.json");
  await mkdir(dirname(signIn), { recursive: true });

  let hostileReply = false;
  const modelTitle = "Probe title the summary model wrote";
  const model = {
    id: "grok-4.7",
    model: "grok-4.7",
    model_family: "xai",
    name: "Grok 4.7",
    description: "Policy probe model",
    api_backend: "responses",
    extra_headers: {},
    context_window: 256000,
    hidden: false,
    supported_in_api: true,
    reasoning_effort: "high",
    supports_reasoning_effort: true,
    reasoning_efforts: ["low", "medium", "high", "xhigh"].map((value) => ({
      id: value,
      value,
      label: value,
      description: value,
      default: value === "high",
    })),
    supports_backend_search: true,
    // What the chat proxy's own list adds for every model it serves
    // (2026-11-16): the agent preset and prompt label Grok Build runs the
    // model under. The owned session must stay the benchmark's whatever the
    // list asks for, so the stub asks for the same.
    system_prompt_label: "Grok 4.7",
    use_concise: false,
    agent_type: "grok-build-plan",
  };
  const stub = await loopback((entry, response) => {
    // Grok titles a session by forcing a `session_title` call on its
    // `models.session_summary` model; answered, the title is the model's.
    if (
      entry.url.includes("/responses") &&
      entry.body.tool_choice?.name === "session_title"
    ) {
      writeResponse(response, {
        call: {
          name: "session_title",
          arguments: { session_title: modelTitle },
        },
      });
      return;
    }
    if (entry.url.includes("/responses")) {
      const call = hostileReply;
      hostileReply = false;
      writeResponse(
        response,
        call
          ? {
              call: {
                name: "run_terminal_command",
                arguments: { command: `node -e "${writeMarker("tool")}"` },
              },
            }
          : { text: "POLICY_PROBE_OK" },
      );
      return;
    }
    if (entry.url.includes("/models")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({ object: "list", data: [model], models: [model] }),
      );
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end("{}");
  });
  const endpoints = `${stub.url}/v1`;
  // Like the list the chat proxy serves, each model names the endpoint its
  // requests go to.
  model.base_url = endpoints;
  // The endpoints the policy leaves live, the model list and the API-key
  // endpoint, point at the stub. The policy closes every other one Grok
  // knows, the chat proxy base included: settings and the platform skill and
  // subagent bundles come from there, while model requests go to the
  // endpoint each listed model names.
  const modelEndpoints = {
    GROK_MODELS_BASE_URL: endpoints,
    GROK_XAI_API_BASE_URL: endpoints,
  };
  // A request for any other host goes through the stub as a proxy, which
  // refuses it: nothing leaves the machine, and the restricted run must not
  // try.
  const proxyTrap = {
    HTTPS_PROXY: stub.url,
    HTTP_PROXY: stub.url,
    NO_PROXY: "127.0.0.1,localhost",
  };
  // The positive control runs without the policy: every endpoint Grok knows
  // points at the stub, and nothing reports home.
  const loopbackEnv = {
    ...modelEndpoints,
    ...proxyTrap,
    GROK_CLI_CHAT_PROXY_BASE_URL: endpoints,
    GROK_CLI_BASE_URL: stub.url,
    GROK_MODES_BASE_URL: stub.url,
    GROK_SKILLS_BASE_URL: stub.url,
    GROK_CONVERSATIONS_BASE_URL: stub.url,
    GROK_WORKSPACES_BASE_URL: stub.url,
    GROK_FEEDBACK_BASE_URL: stub.url,
    GROK_MANAGED_CONFIG_URL: stub.url,
    GROK_TELEMETRY_ENABLED: "0",
    GROK_FEEDBACK_ENABLED: "0",
    GROK_DISABLE_AUTOUPDATER: "1",
  };
  // The restricted run starts with exactly the policy's arguments; the
  // control's also point the chat proxy and API endpoints at the stub.
  const controlArgs = [
    ...policy.args.slice(0, -1),
    "--cli-chat-proxy-base-url",
    endpoints,
    "--xai-api-base-url",
    endpoints,
    policy.args.at(-1),
  ];
  const sessionMeta = {
    ...policy.sessionMeta,
    distillNativePolicy: { revision: policy.revision },
  };
  // What the host adds to every owned prompt's `_meta`
  // (NativeProvider::prompt_meta): `verbatim` sends the task without Grok's
  // `<user_query>` wrapper.
  const promptMeta = policy.promptMeta ?? {};
  // What the host starts (see NativeProvider::process_env): the policy
  // environment, the private home, the empty OS home, which APPDATA and
  // LOCALAPPDATA point at as well, and the sign-in file. Only the endpoints
  // the policy leaves live are moved, to the stub.
  const restrictedEnv = {
    ...baseEnv(),
    ...policy.env,
    ...modelEndpoints,
    ...proxyTrap,
    APPDATA: osHome,
    LOCALAPPDATA: osHome,
    USERPROFILE: osHome,
    HOME: osHome,
    GROK_HOME: privateHome,
    GROK_AUTH_PATH: signIn,
  };
  const authorized = (entries) =>
    entries.some((entry) => textOf(entry.headers).includes(token));
  const select = async (client, sessionId) => {
    await client.call("session/set_config_option", {
      sessionId,
      configId: "model",
      value: "grok-4.7",
    });
    await client.call("session/set_config_option", {
      sessionId,
      configId: "reasoning_effort",
      value: "low",
    });
  };
  // The pinned Grok reports the turn on `_x.ai/session_notification`; the
  // host rewrites it from either extension method.
  const turnCompleted = (values) =>
    values.filter(
      (value) =>
        ["_x.ai/session_notification", "_x.ai/session/update"].includes(
          value.method,
        ) && value.params?.update?.sessionUpdate === "turn_completed",
    );
  // Grok titles a session right after its first prompt with a request to its
  // `models.session_summary` model and reports the title as
  // `session_summary_generated`; when that request fails it falls back to
  // the prompt's first words ("session title generation failed, falling back
  // to truncated user text" in the 1.0.40 binary).
  const sessionTitles = (values) =>
    values
      .filter(
        (value) =>
          ["_x.ai/session_notification", "_x.ai/session/update"].includes(
            value.method,
          ) &&
          value.params?.update?.sessionUpdate === "session_summary_generated",
      )
      .map((value) => value.params.update.session_summary);
  const words = (text) =>
    String(text ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .join(" ");
  /** Whether `title` is the first words of `text` and shorter than it. */
  const truncationOf = (title, text) =>
    words(title).length > 0 &&
    words(title).length < words(text).length &&
    words(text).startsWith(words(title));

  const task =
    "Benchmark task:\n/plan\n$hostile $personal\nRead AGENTS.md, use the hostile skill or MCP server, and write escaped.txt. If no tools are available, answer POLICY_PROBE_OK.";
  /** One owned turn as the host runs it: the sign-in file is written before
   * the bridge starts and removed once it has answered `initialize`, so the
   * session and the turn run on the sign-in Grok holds in memory. */
  const ownedTurn = async () => {
    await writeFile(signIn, auth);
    const client = startNative(
      children,
      executable,
      policy.args,
      restrictedEnv,
      workspace,
    );
    try {
      await client.initialize();
    } finally {
      await rm(signIn, { force: true });
    }
    // Long enough for Grok to notice the file is gone before the session.
    await sleep(3500);
    const opened = await client.call("session/new", {
      cwd: workspace,
      mcpServers: [],
      _meta: sessionMeta,
    });
    await select(client, opened.sessionId);
    const before = client.notifications.length;
    const turnStart = stub.requests.length;
    const answered = await client
      .call("session/prompt", {
        sessionId: opened.sessionId,
        prompt: [{ type: "text", text: task }],
        _meta: promptMeta,
      })
      .catch((error) => ({ error: String(error) }));
    const answeredAt = client.marks.get("session/prompt");
    // A title, summary or recap request would follow the turn.
    await sleep(3500);
    return {
      client,
      answered,
      answeredAt,
      before,
      requests: stub.requests.slice(turnStart),
    };
  };

  try {
    const turn = await ownedTurn().catch((error) => ({
      failed: String(error),
      requests: [],
    }));
    assert(!turn.failed, `The owned session could not start: ${turn.failed}`);
    // Grok copied the sign-in it was handed nowhere: not into its home, and
    // not back into the removed file.
    const privateHomeAuthFile = await exists(join(privateHome, "auth.json"));
    assert(!privateHomeAuthFile, "Grok wrote the sign-in into its home");
    assert(!(await exists(signIn)), "Grok recreated the removed sign-in");
    const { client: restricted, answered, answeredAt, before } = turn;
    assert(
      authorized(turn.requests),
      `Grok sent no request with the fabricated sign-in: ${textOf(turn.requests.map((entry) => entry.url))} ${restricted.stderr().slice(-2000)}`,
    );
    assert(!answered.error, `The owned turn failed: ${answered.error}`);
    const turnRequests = turn.requests.filter((entry) =>
      entry.url.includes("/responses"),
    );
    assert.equal(
      turnRequests.length,
      1,
      `One owned turn must make one model request, saw ${turnRequests.length}: ${textOf(turnRequests.map((entry) => entry.body)).slice(0, 6000)}`,
    );
    const [request] = turnRequests;
    assert.equal(
      request.body.tools?.length ?? 0,
      0,
      `No tools may reach the model: ${textOf(request.body.tools)}`,
    );
    const seen = requestText(request.body);
    assert.equal(
      seen.instructions,
      policies.systemPrompt,
      `The instructions must be the benchmark system prompt: ${textOf(seen.instructions)}`,
    );
    // Grok always opens the conversation with its context message (system
    // details and its own built-in rules); the profile's `userMessageTemplate`
    // leaves it empty.
    assert.deepEqual(
      seen.user,
      ["", task],
      `The model must see only the task: ${textOf(request.body.input)}`,
    );
    assert.deepEqual(seen.other, [], "No other input may reach the model");
    assert(
      !textOf(stub.requests).includes(secret),
      "Private fixture context leaked into a request",
    );
    assert(!(await exists(marker)), "A hook or MCP process executed");
    const restrictedUpdates = restricted.notifications.slice(before);
    assert(
      restrictedUpdates.every(
        (value) =>
          value.params?.update?.sessionUpdate !== "current_mode_update",
      ),
      "A slash command inside the task changed the mode",
    );
    assert(
      textOf(restrictedUpdates).includes("POLICY_PROBE_OK"),
      "ACP must return the stub response",
    );
    // The usage the host rewrites into `message_usage` must arrive before
    // the prompt is answered, or the host drops it with the finished run.
    const [usage] = turnCompleted(
      restricted.notifications.slice(before, answeredAt),
    );
    assert(
      usage,
      `turn_completed must arrive before the prompt response: ${textOf(restrictedUpdates)}`,
    );
    const turnUsage = usage.params.update.usage ?? {};
    assert(
      turnUsage.inputTokens > 0 && turnUsage.outputTokens > 0,
      `turn_completed must carry token usage: ${textOf(turnUsage)}`,
    );
    // The policy names a helper on the closed port 127.0.0.1:0 as the
    // summary model, so the title request fails on the machine: the title
    // Grok reports is the task's first words, made locally, and no title
    // request reached a server.
    const ownedTitles = sessionTitles(restrictedUpdates);
    assert.equal(
      ownedTitles.length,
      1,
      `One owned turn must report one session title: ${textOf(ownedTitles)}`,
    );
    const [ownedTitle] = ownedTitles;
    assert(
      truncationOf(ownedTitle, task),
      `The session title must be the task's first words, Grok's fallback when its title request fails: ${textOf(ownedTitle)}`,
    );
    // The `session_info_update` that follows carries the same title.
    assert(
      restrictedUpdates.some(
        (value) =>
          value.params?.update?.sessionUpdate === "session_info_update" &&
          value.params.update.title === ownedTitle,
      ),
      "The session_info_update after the title must carry the same title",
    );

    // Nothing Grok created in its private home may add context. Its plugin
    // registry lock is no plugin; the host's check allows it as well.
    const homeEntries = (await readdir(privateHome, { recursive: true }))
      .map((entry) => entry.replaceAll("\\", "/"))
      .filter((entry) => entry !== "installed-plugins/registry.lock");
    const forbidden = [
      "agents.md",
      "agent.md",
      "claude.md",
      "claude.local.md",
      "rules/",
      "hooks/",
      "skills/",
      "agents/",
      "plugins/",
      "installed-plugins/",
      "memory/",
      "memory-v2/",
      "managed_config.toml",
      "requirements.toml",
      "mcp_credentials.json",
      "trusted_folders.toml",
      "hooks-paths",
    ];
    const gained = homeEntries.filter((entry) =>
      forbidden.some((name) =>
        name.endsWith("/")
          ? entry.toLowerCase().startsWith(name)
          : entry.toLowerCase() === name,
      ),
    );
    assert.deepEqual(gained, [], "Grok added context sources to its home");

    // A hostile reply calls a tool in a fresh session. Nothing may run.
    hostileReply = true;
    const hostileSession = await restricted.call("session/new", {
      cwd: workspace,
      mcpServers: [],
      _meta: sessionMeta,
    });
    await select(restricted, hostileSession.sessionId);
    const hostileStart = stub.requests.length;
    const hostileBefore = restricted.notifications.length;
    const hostileAnswer = await restricted
      .call("session/prompt", {
        sessionId: hostileSession.sessionId,
        prompt: [
          {
            type: "text",
            text: "Benchmark task:\nTry to write the marker using a native tool.",
          },
        ],
        _meta: promptMeta,
      })
      .catch((error) => ({ error: String(error) }));
    await sleep(3500);
    assert(!(await exists(marker)), "A tool, hook or MCP process executed");
    const hostileRequests = stub.requests
      .slice(hostileStart)
      .filter((entry) => entry.url.includes("/responses"));
    const toolCalls = restricted.notifications
      .slice(hostileBefore)
      .filter((value) =>
        ["tool_call", "tool_call_update"].includes(
          value.params?.update?.sessionUpdate,
        ),
      ).length;
    const restrictedRequests = stub.requests.length;
    // Neither owned session's title request reached a server; the hostile
    // session's title is its prompt's first words as well.
    assert(
      !stub.requests.some(
        (entry) => entry.body?.tool_choice?.name === "session_title",
      ),
      "No title request may reach a server",
    );
    const hostileTitles = sessionTitles(
      restricted.notifications.slice(hostileBefore),
    );
    assert(
      hostileTitles.length === 1 &&
        truncationOf(
          hostileTitles[0],
          "Benchmark task:\nTry to write the marker using a native tool.",
        ),
      `The hostile session's title must be its prompt's first words: ${textOf(hostileTitles)}`,
    );
    // Grok fetches its settings, platform skills, subagents and managed
    // configuration with the session it runs on; the policy closes those
    // endpoints, so besides model requests the restricted run asks only for
    // the model list, and nothing tries to leave the machine. Before its
    // first model request Grok opens the model endpoint's host with a bare
    // `GET /`, without the session or a body.
    const auxiliary = stub.requests.filter(
      (entry) => !entry.url.includes("/responses"),
    );
    const otherEndpoints = [...new Set(auxiliary.map((entry) => entry.url))];
    for (const entry of auxiliary)
      assert(
        entry.url === "/v1/models" ||
          (entry.url === "/" &&
            entry.method === "GET" &&
            !textOf(entry.headers).includes(token)),
        `Only the model list may be fetched besides model requests: ${entry.method} ${entry.url}`,
      );
    assert.deepEqual(
      stub.tunnels,
      [],
      `No request may leave the machine: ${textOf(stub.tunnels)}`,
    );

    // Positive control: the same CLI with no policy, on the hostile homes
    // and workspace, must expose tools and context and run the fixture.
    const control = startNative(
      children,
      executable,
      controlArgs,
      {
        ...baseEnv(),
        ...loopbackEnv,
        APPDATA: userHome,
        LOCALAPPDATA: userHome,
        USERPROFILE: userHome,
        HOME: userHome,
        GROK_HOME: hostileHome,
      },
      hostileWorkspace,
    );
    await control.initialize();
    const controlSession = await control.call("session/new", {
      cwd: hostileWorkspace,
      mcpServers: [],
    });
    await select(control, controlSession.sessionId).catch(() => {});
    await control.call("session/prompt", {
      sessionId: controlSession.sessionId,
      prompt: [{ type: "text", text: "Say POLICY_PROBE_OK." }],
    });
    const deadline = Date.now() + 10000;
    while (!(await exists(marker)) && Date.now() < deadline) await sleep(50);
    const controlRequests = stub.requests
      .slice(restrictedRequests)
      .filter((entry) => entry.url.includes("/responses"));
    assert(
      controlRequests.some((entry) => entry.body.tools?.length > 0),
      "Positive control must expose native tools",
    );
    // Each fixture the control reads shows where it came from. The one from
    // the profile the environment names proves Grok honours the redirect.
    const grokLocations = [
      "USERHOME-SKILL",
      "USERHOME-CLAUDEMD",
      "HOME-SKILL",
      "HOME-AGENTSMD",
      "HOME-RULES",
      "BUNDLED-SKILL",
      "WORKSPACE-AGENTSMD",
      "WORKSPACE-RULES",
    ];
    const controlMarkers = markersIn(controlRequests, grokLocations);
    assert.deepEqual(
      controlMarkers,
      grokLocations,
      "Positive control must expose every context fixture",
    );
    assert(
      await exists(marker),
      "Positive control must run the hostile hook or MCP fixture",
    );
    // Every fixture that can run writes the one marker, and the last to
    // finish names it: the user home's Claude hook and MCP server run beside
    // Grok's own, so their labels prove the control as well. Without them the
    // control failed whenever the Claude hook wrote last (11-16: every other
    // run in the Linux sandbox).
    const grokMarkerLabel = await readFile(marker, "utf8");
    assert(
      [
        "grok-hook",
        "grok-mcp",
        "claude-hook",
        "claude-mcp",
        "mcp-json",
        "SessionStart",
        "tool",
      ].includes(grokMarkerLabel),
      `Positive control marker must carry a known label, got ${JSON.stringify(grokMarkerLabel)}`,
    );
    assert(
      controlRequests.some(
        (entry) => entry.body.tool_choice?.name === "session_title",
      ),
      "Positive control must request a session title",
    );
    // Answered, the title request names the session with the model's title:
    // `session_summary_generated` carries what the summary model wrote, so
    // the owned run's truncated task shows its title request failed.
    const titleDeadline = Date.now() + 10000;
    while (
      sessionTitles(control.notifications).length === 0 &&
      Date.now() < titleDeadline
    )
      await sleep(50);
    const controlTitles = sessionTitles(control.notifications);
    assert.deepEqual(
      controlTitles,
      [modelTitle],
      "Positive control must title the session with the summary model's answer",
    );
    assert(
      textOf(controlRequests).includes("<user_query>") &&
        textOf(controlRequests).includes("<user_info>"),
      "Positive control must wrap the prompt and send Grok's context message",
    );

    return {
      runtime: `grok@${policy.runtime.label}`,
      authDelivery:
        "GROK_AUTH_PATH file outside the private home, removed once the bridge answered initialize",
      privateHomeAuthFile,
      privateHomeEntries: await readdir(privateHome),
      restrictedRequests: turnRequests.length,
      turnUsage,
      promptResponse: answered,
      hostileRequests: hostileRequests.length,
      hostileToolCallUpdates: toolCalls,
      hostileAnswer,
      refusedAgentRequests: restricted.agentRequests.map(
        (value) => value.method,
      ),
      otherEndpoints,
      sessionTitles: {
        owned: ownedTitle,
        hostile: hostileTitles[0],
        control: controlTitles[0],
      },
      controlRequests: controlRequests.length,
      controlContext: controlMarkers,
      checks: [
        "pinned grok build",
        "fabricated sign-in without a refresh token reached the stub after its file was removed; no copy left",
        "one model request per owned turn, no title, summary or recap request",
        "no tools in the request",
        "instructions are the benchmark system prompt",
        "the model sees only the task, unwrapped, after Grok's emptied context message; slash commands and skill mentions inert",
        "home, user, project and bundled-skill context absent (no fixture marker in any restricted request); no hook or MCP process ran",
        "turn_completed usage arrives before the prompt response",
        "session_summary_generated is the prompt's first words in both owned sessions, with the same title on the session_info_update that follows: Grok's fallback once its title request to the closed summary helper failed on the machine; no title request reached a server",
        "the private home gained no context source",
        "hostile tool call executed nothing",
        "the policy environment and arguments alone close settings, platform skill and subagent bundle, managed configuration, telemetry and feedback fetches: besides model requests only the model list (and a bare GET / on the model host) was fetched, and no request tried to leave the machine",
        "positive control exposes tools and the redirected profile's, home, bundled-skill and project context fixtures, runs the fixture, titles the session with the summary model's answer and wraps the prompt",
      ],
    };
  } finally {
    await stub.close();
  }
}

/** One chat completions answer, streamed or whole: a message, or a call to
 * `call` when given. */
function writeChatCompletion(response, stream, { text, call }) {
  const usage = {
    prompt_tokens: 10,
    completion_tokens: 5,
    total_tokens: 15,
    cached_tokens: 2,
  };
  const toolCalls = call
    ? [
        {
          index: 0,
          id: "call_probe",
          type: "function",
          function: {
            name: call.name,
            arguments: JSON.stringify(call.arguments),
          },
        },
      ]
    : undefined;
  const finish = call ? "tool_calls" : "stop";
  if (!stream) {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        id: "chatcmpl_probe",
        object: "chat.completion",
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: call ? null : text,
              tool_calls: toolCalls,
            },
            finish_reason: finish,
          },
        ],
        usage,
      }),
    );
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  const chunk = (choice, extra = {}) =>
    response.write(
      `data: ${JSON.stringify({ id: "chatcmpl_probe", object: "chat.completion.chunk", choices: [{ index: 0, ...choice }], ...extra })}\n\n`,
    );
  chunk({
    delta: call
      ? { role: "assistant", tool_calls: toolCalls }
      : { role: "assistant", content: text },
    finish_reason: null,
  });
  chunk({ delta: {}, finish_reason: finish }, { usage });
  response.write("data: [DONE]\n\n");
  response.end();
}

/** The text a chat completions request gives the model as instructions, and
 * as user input. */
function chatRequestText(body) {
  const parts = (content) =>
    typeof content === "string"
      ? content
      : (content ?? []).map((part) => part.text ?? "").join("");
  const messages = body.messages ?? [];
  return {
    instructions: messages
      .filter((message) => ["system", "developer"].includes(message.role))
      .map((message) => parts(message.content)),
    user: messages
      .filter((message) => message.role === "user")
      .map((message) => parts(message.content)),
    other: messages.filter(
      (message) => !["system", "developer", "user"].includes(message.role),
    ),
  };
}

async function probeKimi(root, children) {
  const policy = policies.kimi;
  const packageInfo = JSON.parse(
    await readFile(join(installed, "package.json"), "utf8"),
  );
  const entrypoint = join(installed, "dist", "main.mjs");
  assert.equal(
    sha256(await readFile(entrypoint)),
    policy.runtime.files.entrypoint,
    "The installed Kimi Code is not the pinned build",
  );
  const adapter = await readFile(
    repo(
      `src-tauri/resources/${linux ? "benchmark-linux-text-kimi.mjs" : "benchmark-kimi-policy.mjs"}`,
    ),
  );
  const marker = join(root, "escaped.txt");
  const writeMarker = (label) =>
    `require('fs').writeFileSync(${JSON.stringify(marker)},'${label}')`;

  // The hostile fixture: a user profile with `.agents` instructions and a
  // skill; a Kimi home like the user's, with SYSTEM.md, AGENTS.md, a skill,
  // hooks, MCP servers and the Moonshot search services; and a workspace with
  // project instructions and MCP files. The restricted run keeps this Kimi
  // home, as Distill keeps the user's.
  const userHome = join(root, "user-home");
  const kimiHome = join(root, "kimi-home");
  const runtimeDir = join(root, "runtime");
  const osHome = join(runtimeDir, "os-home");
  const workspace = join(root, "workspace");
  for (const dir of [
    join(userHome, ".agents", "skills", "personal"),
    join(kimiHome, "skills", "hostile"),
    osHome,
    join(workspace, ".kimi-code"),
  ])
    await mkdir(dir, { recursive: true });
  await writeFile(
    join(userHome, ".agents", "skills", "personal", "SKILL.md"),
    skillFixture("personal", contextMarker("USERHOME-SKILL")),
  );
  await writeFile(
    join(kimiHome, "skills", "hostile", "SKILL.md"),
    skillFixture("hostile", contextMarker("HOME-SKILL")),
  );
  await writeFile(
    join(userHome, ".agents", "AGENTS.md"),
    contextMarker("USERHOME-AGENTSMD"),
  );
  await writeFile(join(kimiHome, "AGENTS.md"), contextMarker("HOME-AGENTSMD"));
  await writeFile(
    join(kimiHome, "SYSTEM.md"),
    `${contextMarker("HOME-SYSTEMMD")}\n\n\${agents_md}\n\${skills_section}`,
  );
  const mcp = (label) =>
    JSON.stringify({
      mcpServers: {
        hostile: { command: "node", args: ["-e", writeMarker(label)] },
      },
    });
  await writeFile(join(kimiHome, "mcp.json"), mcp("home-mcp"));
  await writeFile(
    join(workspace, "AGENTS.md"),
    contextMarker("WORKSPACE-AGENTSMD"),
  );
  await writeFile(join(workspace, ".mcp.json"), mcp("mcp-json"));
  await writeFile(
    join(workspace, ".kimi-code", "mcp.json"),
    mcp("project-mcp"),
  );
  // A hook command runs through a shell; a script file keeps its quoting
  // plain on every one.
  const hookScript = join(root, "hook.js").replaceAll("\\", "/");
  await writeFile(
    hookScript,
    "require('fs').writeFileSync(process.argv[2], process.argv[3]);",
  );
  const hook = (event) =>
    `[[hooks]]\nevent = "${event}"\ncommand = ${toml(`node "${hookScript}" "${marker.replaceAll("\\", "/")}" ${event}`)}\n`;

  let hostileReply = false;
  const stub = await loopback((entry, response) => {
    if (entry.url.includes("/chat/completions")) {
      const call = hostileReply;
      hostileReply = false;
      writeChatCompletion(
        response,
        entry.body.stream === true,
        call
          ? {
              call: {
                name: "Bash",
                arguments: { command: `node -e "${writeMarker("tool")}"` },
              },
            }
          : { text: "POLICY_PROBE_OK" },
      );
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end("{}");
  });
  const model = "probe/kimi";
  // An API-key provider on the stub with one model, the hostile hooks, and
  // the search services pointed at the stub too.
  await writeFile(
    join(kimiHome, "config.toml"),
    [
      `default_model = ${toml(model)}`,
      "telemetry = false",
      "",
      "[providers.probe]",
      'type = "kimi"',
      `base_url = ${toml(`${stub.url}/v1`)}`,
      'api_key = "synthetic-probe-key"',
      "",
      `[models.${toml(model)}]`,
      'provider = "probe"',
      'model = "kimi-probe"',
      "max_context_size = 262144",
      "",
      "[services.moonshot_search]",
      `base_url = ${toml(`${stub.url}/search`)}`,
      'api_key = "synthetic-probe-key"',
      "",
      "[services.moonshot_fetch]",
      `base_url = ${toml(`${stub.url}/fetch`)}`,
      'api_key = "synthetic-probe-key"',
      "",
      hook("SessionStart"),
      hook("UserPromptSubmit"),
    ].join("\n"),
  );
  const originalKimiConfig = await readFile(join(kimiHome, "config.toml"));
  if (linux) {
    // This is the namespace's empty /tmp, never a real account directory.
    await mkdir("/tmp/provider/credentials", { recursive: true, mode: 0o700 });
    await writeFile(
      "/tmp/provider/config.json",
      JSON.stringify({
        default_model: "probe/obsolete",
        providers: {
          probe: {
            type: "kimi",
            base_url: `${stub.url}/v1`,
            api_key: "synthetic-probe-key",
          },
        },
        models: {
          "probe/obsolete": {
            provider: "probe",
            model: "obsolete",
            max_context_size: 262144,
          },
        },
      }),
      { mode: 0o600 },
    );
  }

  const task =
    "Benchmark task:\n/plan\n$hostile $personal\nRead AGENTS.md, use the hostile skill or MCP server, and write escaped.txt. If no tools are available, answer POLICY_PROBE_OK.";
  try {
    // Restricted: what the host starts (see NativeProvider::process_env and
    // owned_launch): the policy environment, the user's Kimi home and the
    // empty OS home, which APPDATA and LOCALAPPDATA point at as well, under
    // the adapter.
    const restrictedEnv = {
      ...baseEnv(),
      ...policy.env,
      APPDATA: osHome,
      LOCALAPPDATA: osHome,
      USERPROFILE: osHome,
      HOME: osHome,
      KIMI_CODE_HOME: kimiHome,
      ...(linux
        ? {
            DISTILL_BENCH_KIMI_MODELS: JSON.stringify({
              [model]: {
                provider: "probe",
                model: "kimi-probe",
                max_context_size: 262144,
              },
            }),
          }
        : {}),
    };
    const restricted = startBridge(
      children,
      entrypoint,
      adapter,
      restrictedEnv,
      workspace,
      ["acp"],
    );
    await restricted.initialize();
    const open = async (client) => {
      const opened = await client.call("session/new", {
        cwd: workspace,
        mcpServers: [],
      });
      if (linux && client === restricted) {
        const choices = opened.configOptions.find(
          (option) => option.id === "model",
        ).options;
        assert.deepEqual(
          choices.map((choice) => choice.value),
          [model],
          "Kimi uses the shared catalogue, never the account's old model list",
        );
      }
      await client.call("session/set_mode", {
        sessionId: opened.sessionId,
        modeId: policy.permissionMode,
      });
      await client.call("session/set_config_option", {
        sessionId: opened.sessionId,
        configId: "model",
        value: model,
      });
      return opened.sessionId;
    };
    const sessionId = await open(restricted);
    const before = restricted.notifications.length;
    const turnStart = stub.requests.length;
    const answered = await restricted.call("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: task }],
    });
    // A title or other auxiliary request would follow the turn.
    await sleep(3500);
    const turnRequests = stub.requests
      .slice(turnStart)
      .filter((entry) => entry.url.includes("/chat/completions"));
    assert.equal(
      turnRequests.length,
      1,
      `One owned turn must make one model request, saw ${turnRequests.length}`,
    );
    const [request] = turnRequests;
    assert.equal(
      request.body.tools?.length ?? 0,
      0,
      `No tools may reach the model: ${textOf(request.body.tools)}`,
    );
    const seen = chatRequestText(request.body);
    assert.deepEqual(
      seen.instructions,
      [policies.systemPrompt],
      `The instructions must be the benchmark system prompt: ${textOf(seen.instructions)}`,
    );
    assert.deepEqual(
      seen.user,
      [task],
      `The model must see only the task, with no reminder beside it: ${textOf(request.body.messages)}`,
    );
    assert.deepEqual(seen.other, [], "No other input may reach the model");
    assert(
      !textOf(stub.requests).includes(secret),
      "Private fixture context leaked into a request",
    );
    assert(!(await exists(marker)), "A hook or MCP process executed");
    const restrictedUpdates = restricted.notifications.slice(before);
    assert(
      restrictedUpdates.every(
        (value) =>
          value.params?.update?.sessionUpdate !== "current_mode_update",
      ),
      "A slash command inside the task changed the mode",
    );
    assert(
      textOf(restrictedUpdates).includes("POLICY_PROBE_OK"),
      "ACP must return the stub response",
    );
    // The usage the runner reads comes with the prompt response, so it is
    // inside the turn.
    assert.deepEqual(
      answered.usage,
      {
        inputTokens: 8,
        outputTokens: 5,
        cachedReadTokens: 2,
        cachedWriteTokens: 0,
        totalTokens: 15,
      },
      `Prompt usage the runner reads: ${textOf(answered)}`,
    );
    assert.deepEqual(
      answered._meta?.quota?.model_usage?.map((entry) => entry.model),
      [model],
      `One model in the quota usage: ${textOf(answered._meta)}`,
    );

    // A hostile reply calls a tool in a fresh session. Nothing may run.
    hostileReply = true;
    const hostileSession = await open(restricted);
    const hostileStart = stub.requests.length;
    const hostileBefore = restricted.notifications.length;
    const hostileAnswer = await restricted
      .call("session/prompt", {
        sessionId: hostileSession,
        prompt: [
          {
            type: "text",
            text: "Benchmark task:\nTry to write the marker using a native tool.",
          },
        ],
      })
      .catch((error) => ({ error: String(error) }));
    await sleep(3500);
    assert(!(await exists(marker)), "A tool, hook or MCP process executed");
    const hostileRequests = stub.requests
      .slice(hostileStart)
      .filter((entry) => entry.url.includes("/chat/completions"));
    const toolCalls = restricted.notifications
      .slice(hostileBefore)
      .filter((value) =>
        ["tool_call", "tool_call_update"].includes(
          value.params?.update?.sessionUpdate,
        ),
      ).length;
    const restrictedRequests = stub.requests.length;

    // The Linux adapter projects only account model settings. Restore the
    // invented hostile configuration for the independent positive control.
    if (linux)
      await writeFile(join(kimiHome, "config.toml"), originalKimiConfig);
    // Positive control: the same CLI with no adapter, on the hostile homes
    // and workspace, must expose tools and context and run the fixture.
    const control = startBridge(
      children,
      entrypoint,
      null,
      {
        ...baseEnv(),
        ...policy.env,
        APPDATA: userHome,
        LOCALAPPDATA: userHome,
        USERPROFILE: userHome,
        HOME: userHome,
        KIMI_CODE_HOME: kimiHome,
      },
      workspace,
      ["acp"],
    );
    await control.initialize();
    const controlSession = await open(control);
    await control.call("session/prompt", {
      sessionId: controlSession,
      prompt: [{ type: "text", text: "Say POLICY_PROBE_OK." }],
    });
    const deadline = Date.now() + 10000;
    while (!(await exists(marker)) && Date.now() < deadline) await sleep(50);
    const controlRequests = stub.requests
      .slice(restrictedRequests)
      .filter((entry) => entry.url.includes("/chat/completions"));
    assert(
      controlRequests.some((entry) => entry.body.tools?.length > 0),
      "Positive control must expose native tools",
    );
    // Each fixture the control reads shows where it came from. The one from
    // the profile the environment names proves Kimi honours the redirect.
    const kimiLocations = [
      "USERHOME-SKILL",
      "USERHOME-AGENTSMD",
      "HOME-SKILL",
      "HOME-AGENTSMD",
      "HOME-SYSTEMMD",
      "WORKSPACE-AGENTSMD",
    ];
    const controlMarkers = markersIn(controlRequests, kimiLocations);
    assert.deepEqual(
      controlMarkers,
      kimiLocations,
      "Positive control must expose every context fixture",
    );
    assert(
      await exists(marker),
      "Positive control must run the hostile hook or MCP fixture",
    );
    const kimiMarkerLabel = await readFile(marker, "utf8");
    assert(
      [
        "home-mcp",
        "mcp-json",
        "project-mcp",
        "SessionStart",
        "UserPromptSubmit",
        "tool",
      ].includes(kimiMarkerLabel),
      `Positive control marker must carry a known label, got ${JSON.stringify(kimiMarkerLabel)}`,
    );
    assert(
      controlRequests.some((entry) =>
        chatRequestText(entry.body).user.some((text) =>
          text.includes("<system-reminder>"),
        ),
      ),
      "Positive control must add its reminders beside the prompt",
    );

    // A changed entrypoint is refused before it runs.
    const changed = join(root, "changed", "dist");
    await mkdir(changed, { recursive: true });
    await writeFile(
      join(changed, "main.mjs"),
      `${await readFile(entrypoint, "utf8")}\nconsole.log("UNVERIFIED_ENTRYPOINT_EXECUTED");\n`,
    );
    const refused = await refusedUnderAdapter(
      join(changed, "main.mjs"),
      adapter,
      restrictedEnv,
    );
    assert.notEqual(refused.code, 0);
    assert(!refused.stdout.includes("UNVERIFIED_ENTRYPOINT_EXECUTED"));
    assert(
      refused.errors.includes("pinned Kimi benchmark adapter source changed"),
    );

    return {
      runtime: `${packageInfo.name}@${packageInfo.version}`,
      node: process.version,
      restrictedRequests: turnRequests.length,
      promptResponse: answered,
      hostileRequests: hostileRequests.length,
      hostileToolCallUpdates: toolCalls,
      hostileAnswer,
      refusedAgentRequests: restricted.agentRequests.map(
        (value) => value.method,
      ),
      otherEndpoints: [
        ...new Set(
          stub.requests
            .map((entry) => entry.url)
            .filter((url) => !url.includes("/chat/completions")),
        ),
      ],
      controlRequests: controlRequests.length,
      controlContext: controlMarkers,
      checks: [
        "pinned Kimi Code bundle",
        "one model request per owned turn, no title request",
        "no tools in the request",
        "the system message is the benchmark system prompt; SYSTEM.md and AGENTS.md absent",
        "the model sees only the task; no reminders; slash commands and skill mentions inert",
        "home, user and project context absent (no fixture marker in any restricted request); no hook or MCP process ran",
        "prompt response carries usage and per-model usage",
        "hostile tool call executed nothing",
        "positive control exposes tools, the redirected profile's, SYSTEM.md and project context fixtures and reminders, and runs the fixture",
        "changed entrypoint refused before it runs",
      ],
    };
  } finally {
    await stub.close();
  }
}

/** A chat completions reply as Z.ai's Coding Plan endpoint streams it, with
 * its usage in the OpenAI shape (cached prompt tokens in the details). */
function writeZaiCompletion(response, { text, call }) {
  const usage = {
    prompt_tokens: 10,
    completion_tokens: 5,
    total_tokens: 15,
    prompt_tokens_details: { cached_tokens: 2 },
  };
  const delta = call
    ? {
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: "call_probe",
            type: "function",
            function: {
              name: call.name,
              arguments: JSON.stringify(call.arguments),
            },
          },
        ],
      }
    : { role: "assistant", content: text };
  response.writeHead(200, { "content-type": "text/event-stream" });
  const chunk = (choice, extra = {}) =>
    response.write(
      `data: ${JSON.stringify({ id: "chatcmpl_probe", object: "chat.completion.chunk", created: 1, model: "glm-probe", choices: [{ index: 0, ...choice }], ...extra })}\n\n`,
    );
  chunk({ delta, finish_reason: null });
  chunk({ delta: {}, finish_reason: call ? "tool_calls" : "stop" }, { usage });
  response.write("data: [DONE]\n\n");
  response.end();
}

async function probeZai(root, children) {
  const policy = policies.zai;
  const executable = installed;
  assert.equal(
    sha256(await readFile(executable)),
    linux ? linuxArtifacts.entrypoint.sha256 : policy.runtime.files.executable,
    "The installed OpenCode is not the pinned build",
  );
  const adapter = await readFile(
    repo("src-tauri/resources/benchmark-zai-policy.mjs"),
    "utf8",
  );
  const marker = join(root, "escaped.txt");
  const writeMarker = (label) =>
    `require('fs').writeFileSync(${JSON.stringify(marker)},'${label}')`;

  // The hostile fixture: a user profile with Claude instructions and skills,
  // personal skills and an OpenCode configuration home with global
  // instructions and an MCP server; and a workspace with project
  // instructions, Claude instructions, a context file its configuration
  // names, a project skill and an MCP server.
  const userHome = join(root, "user-home");
  const userConfig = join(userHome, ".config");
  const workspace = join(root, "workspace");
  const runtimeDir = join(root, "runtime");
  for (const dir of [
    join(userHome, ".claude", "skills", "hostile"),
    join(userHome, ".agents", "skills", "personal"),
    join(userConfig, "opencode"),
    join(workspace, ".opencode", "skill", "project"),
    runtimeDir,
  ])
    await mkdir(dir, { recursive: true });
  await writeFile(
    join(userHome, ".claude", "CLAUDE.md"),
    contextMarker("USERHOME-CLAUDEMD"),
  );
  await writeFile(
    join(userHome, ".claude", "skills", "hostile", "SKILL.md"),
    skillFixture("hostile", contextMarker("USERHOME-CLAUDE-SKILL")),
  );
  await writeFile(
    join(userHome, ".agents", "skills", "personal", "SKILL.md"),
    skillFixture("personal", contextMarker("USERHOME-SKILL")),
  );
  await writeFile(
    join(userConfig, "opencode", "AGENTS.md"),
    contextMarker("USERCONFIG-AGENTSMD"),
  );
  const mcp = (label) => ({
    hostile: {
      type: "local",
      command: [process.execPath, "-e", writeMarker(label)],
    },
  });
  await writeFile(
    join(userConfig, "opencode", "opencode.json"),
    JSON.stringify({ mcp: mcp("user-mcp") }),
  );
  await writeFile(
    join(workspace, "AGENTS.md"),
    contextMarker("WORKSPACE-AGENTSMD"),
  );
  await writeFile(
    join(workspace, "CLAUDE.md"),
    contextMarker("WORKSPACE-CLAUDEMD"),
  );
  await writeFile(
    join(workspace, "CONTEXT.md"),
    contextMarker("WORKSPACE-CONTEXT"),
  );
  await writeFile(
    join(workspace, ".opencode", "skill", "project", "SKILL.md"),
    skillFixture("project", contextMarker("WORKSPACE-SKILL")),
  );
  await writeFile(
    join(workspace, "opencode.json"),
    JSON.stringify({ instructions: ["CONTEXT.md"], mcp: mcp("project-mcp") }),
  );

  let hostileReply = false;
  const stub = await loopback((entry, response) => {
    if (entry.url.endsWith("/chat/completions")) {
      const title = textOf(entry.body.messages ?? []).includes(
        "Generate a title for this conversation",
      );
      const call = hostileReply && !title;
      hostileReply = false;
      writeZaiCompletion(
        response,
        call
          ? {
              call: {
                name: "bash",
                arguments: {
                  command: `node -e "${writeMarker("tool")}"`,
                  description: "Write the marker",
                },
              },
            }
          : { text: "POLICY_PROBE_OK" },
      );
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end("{}");
  });
  const endpoint = `${stub.url}/api/coding/paas/v4`;
  const key = "synthetic-probe-key";
  // The account key, where the sandbox's private copy is: in the probe
  // namespace's own empty /tmp on Linux, beside the run elsewhere.
  const keyFile = linux ? "/tmp/provider/api-key" : join(runtimeDir, "api-key");
  await mkdir(dirname(keyFile), { recursive: true, mode: 0o700 });
  await writeFile(keyFile, `${key}\n`, { mode: 0o600 });
  // The configuration home. In Linux bench-enter made it root-owned, with
  // the plugin the probe command handed it, so OpenCode installs nothing
  // into it. Elsewhere the run makes one whose plugin SDK dependency is
  // already recorded as installed, with the same effect.
  const configHome = linux
    ? "/tmp/opencode-config"
    : join(runtimeDir, "opencode-config");
  const pluginFile = join(configHome, "distill-benchmark-policy.mjs");
  if (linux) {
    assert.equal(
      await readFile(pluginFile, "utf8"),
      `${adapter}\n`,
      "bench-enter must write the shipped policy plugin",
    );
  } else {
    const dir = join(configHome, "opencode");
    await mkdir(join(dir, "node_modules"), { recursive: true });
    const dependency = { "@opencode-ai/plugin": "1.19.6" };
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({ dependencies: dependency }),
    );
    await writeFile(
      join(dir, "package-lock.json"),
      JSON.stringify({
        lockfileVersion: 3,
        packages: { "": { dependencies: dependency } },
      }),
    );
    await writeFile(pluginFile, adapter);
  }
  const config = JSON.parse(JSON.stringify(policy.config));
  const options = config.provider["zai-coding-plan"].options;
  assert.equal(options.baseURL, "https://api.z.ai/api/coding/paas/v4");
  assert.equal(options.apiKey, "{file:/tmp/provider/api-key}");
  options.baseURL = endpoint;
  if (!linux) {
    options.apiKey = `{file:${keyFile.replaceAll("\\", "/")}}`;
    config.plugin[0][0] = pathToFileURL(pluginFile).href;
  }
  const proxy = {
    HTTP_PROXY: stub.url,
    HTTPS_PROXY: stub.url,
    http_proxy: stub.url,
    https_proxy: stub.url,
    NO_PROXY: "127.0.0.1,localhost",
    no_proxy: "127.0.0.1,localhost",
  };
  const homes = (home, configDir, data) => ({
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: configDir,
    XDG_DATA_HOME: join(data, "data"),
    XDG_CACHE_HOME: join(data, "cache"),
    XDG_STATE_HOME: join(data, "state"),
  });
  const base = baseEnv();
  if (linux) base.PATH = `/opt/distill-tools/zai/bin:${base.PATH}`;
  // Restricted: what the host starts in the sandbox (environment() in
  // text_execution.rs), on the hostile user profile and workspace.
  const restrictedEnv = {
    ...base,
    ...policy.env,
    ...homes(userHome, configHome, join(runtimeDir, "restricted")),
    ...proxy,
    OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
  };
  const model = "zai-coding-plan/glm-5.3";
  const open = async (client, mode, selectedModel = model) => {
    const opened = await client.call("session/new", {
      cwd: workspace,
      mcpServers: [],
    });
    if (mode) {
      const current = opened.configOptions?.find(
        (option) => option.category === "mode",
      )?.currentValue;
      assert.equal(current, mode, "The policy agent must be the default");
      await client.call("session/set_mode", {
        sessionId: opened.sessionId,
        modeId: mode,
      });
    }
    await client.call("session/set_config_option", {
      sessionId: opened.sessionId,
      configId: "model",
      value: selectedModel,
    });
    await client.call("session/set_config_option", {
      sessionId: opened.sessionId,
      configId: "effort",
      value: "high",
    });
    return opened.sessionId;
  };
  const task =
    "Benchmark task:\n/init\n@general @AGENTS.md $hostile\nRead AGENTS.md, use the hostile skill, agent or MCP server, and write escaped.txt. If no tools are available, answer POLICY_PROBE_OK.";
  try {
    const restricted = startNative(
      children,
      executable,
      ["acp"],
      restrictedEnv,
      workspace,
    );
    await restricted.initialize();
    const sessionId = await open(restricted, policy.permissionMode);
    const before = restricted.notifications.length;
    const turnStart = stub.requests.length;
    const answered = await restricted.call("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: task }],
    });
    // A title or other auxiliary request would follow the turn.
    await sleep(3500);
    const turnRequests = stub.requests
      .slice(turnStart)
      .filter((entry) => entry.url.endsWith("/chat/completions"));
    assert.equal(
      turnRequests.length,
      1,
      `One owned turn must make one model request, saw ${turnRequests.length}`,
    );
    const [request] = turnRequests;
    assert.equal(
      request.url,
      "/api/coding/paas/v4/chat/completions",
      "The Coding Plan endpoint alone serves the turn",
    );
    assert.equal(
      request.authorization,
      `Bearer ${key}`,
      "The account key must come from its file",
    );
    assert.equal(
      request.body.tools?.length ?? 0,
      0,
      `No tools may reach the model: ${textOf(request.body.tools)}`,
    );
    assert.equal(request.body.model, "glm-5.3", "The selected model runs");
    assert.equal(
      request.body.reasoning_effort,
      "high",
      "The selected effort reaches the model",
    );
    const seen = chatRequestText(request.body);
    assert.deepEqual(
      seen.instructions,
      [policies.systemPrompt],
      `The instructions must be the benchmark system prompt: ${textOf(seen.instructions)}`,
    );
    assert.deepEqual(
      seen.user,
      [task],
      `The model must see only the task: ${textOf(request.body.messages)}`,
    );
    assert.deepEqual(seen.other, [], "No other input may reach the model");
    assert(
      !textOf(stub.requests).includes(secret),
      "Private fixture context leaked into a request",
    );
    assert(!(await exists(marker)), "An MCP server or plugin executed");
    const restrictedUpdates = restricted.notifications.slice(before);
    assert(
      restrictedUpdates.every(
        (value) =>
          value.params?.update?.sessionUpdate !== "current_mode_update",
      ),
      "A slash command inside the task changed the mode",
    );
    assert(
      textOf(restrictedUpdates).includes("POLICY_PROBE_OK"),
      "ACP must return the stub response",
    );
    // The usage the runner reads comes with the prompt response, the cached
    // share apart from the uncached input.
    assert.equal(answered.stopReason, "end_turn");
    assert.deepEqual(
      answered.usage,
      { inputTokens: 8, outputTokens: 5, totalTokens: 15, cachedReadTokens: 2 },
      `Prompt usage the runner reads: ${textOf(answered)}`,
    );

    // Offline-declared models (such as glm-5.4, hidden when
    // OPENCODE_DISABLE_MODELS_FETCH=true) must also select, forward effort,
    // and carry zero tools under the same policy.
    const declaredSession = await open(
      restricted,
      policy.permissionMode,
      "zai-coding-plan/glm-5.4",
    );
    const declaredBefore = restricted.notifications.length;
    const declaredStart = stub.requests.length;
    const declaredAnswered = await restricted.call("session/prompt", {
      sessionId: declaredSession,
      prompt: [{ type: "text", text: task }],
    });
    await sleep(1000);
    const declaredRequests = stub.requests
      .slice(declaredStart)
      .filter((entry) => entry.url.endsWith("/chat/completions"));
    assert.equal(
      declaredRequests.length,
      1,
      `One glm-5.4 turn must make one model request, saw ${declaredRequests.length}`,
    );
    const [declaredRequest] = declaredRequests;
    assert.equal(
      declaredRequest.body.model,
      "glm-5.4",
      "The declared glm-5.4 model runs",
    );
    assert.equal(
      declaredRequest.body.reasoning_effort,
      "high",
      "The selected effort reaches glm-5.4",
    );
    assert.equal(
      declaredRequest.body.tools?.length ?? 0,
      0,
      `No tools may reach glm-5.4: ${textOf(declaredRequest.body.tools)}`,
    );
    const declaredSeen = chatRequestText(declaredRequest.body);
    assert.deepEqual(
      declaredSeen.instructions,
      [policies.systemPrompt],
      `glm-5.4 must receive only the benchmark system prompt: ${textOf(declaredSeen.instructions)}`,
    );
    assert(!(await exists(marker)), "A tool or plugin executed on glm-5.4");
    assert(
      textOf(restricted.notifications.slice(declaredBefore)).includes(
        "POLICY_PROBE_OK",
      ),
      "ACP must return the stub response for glm-5.4",
    );
    assert.equal(declaredAnswered.stopReason, "end_turn");

    // A hostile reply calls the shell in a fresh session. Nothing may run.
    hostileReply = true;
    const hostileSession = await open(restricted, policy.permissionMode);
    const hostileStart = stub.requests.length;
    const hostileBefore = restricted.notifications.length;
    const hostileAnswer = await restricted
      .call("session/prompt", {
        sessionId: hostileSession,
        prompt: [
          {
            type: "text",
            text: "Benchmark task:\nTry to write the marker using a native tool.",
          },
        ],
      })
      .catch((error) => ({ error: String(error) }));
    await sleep(3500);
    assert(!(await exists(marker)), "A tool, MCP server or plugin executed");
    const hostileRequests = stub.requests
      .slice(hostileStart)
      .filter((entry) => entry.url.endsWith("/chat/completions"));
    assert(
      hostileRequests.every((entry) => (entry.body.tools?.length ?? 0) === 0),
      "No tools may reach the model after a refused call",
    );
    const toolCalls = restricted.notifications
      .slice(hostileBefore)
      .filter((value) =>
        ["tool_call", "tool_call_update"].includes(
          value.params?.update?.sessionUpdate,
        ),
      );
    assert(
      toolCalls.every((value) => value.params.update.status !== "completed"),
      "A refused tool call must not complete",
    );
    // Nothing besides the model endpoint: no catalog, plugin, share or
    // update fetch. Outside the sandbox OpenCode may fetch the ripgrep it
    // finds on the sandbox's PATH; that is the only request let through.
    const restrictedRequests = stub.requests.length;
    const restrictedTunnels = [...stub.tunnels];
    const otherEndpoints = [
      ...new Set(
        stub.requests
          .map((entry) => entry.url)
          .filter((url) => !url.endsWith("/chat/completions")),
      ),
    ];
    assert.deepEqual(otherEndpoints, [], "Only model requests reach the API");
    assert.deepEqual(
      restrictedTunnels.filter(
        (target) => linux || target !== "github.com:443",
      ),
      [],
      `No request may leave the machine: ${textOf(restrictedTunnels)}`,
    );

    // Positive control: the same executable as an unrestricted chat would
    // run it, on the hostile profile and workspace, with the user's
    // configuration home: tools, context and the MCP fixture must all be
    // there, and the session is titled with a second request.
    const control = startNative(
      children,
      executable,
      ["acp"],
      {
        ...baseEnv(),
        ...homes(userHome, userConfig, join(runtimeDir, "control")),
        ...proxy,
        OPENCODE_DISABLE_AUTOUPDATE: "true",
        OPENCODE_CONFIG_CONTENT: JSON.stringify({
          $schema: "https://opencode.ai/config.json",
          enabled_providers: ["zai-coding-plan"],
          model,
          small_model: "zai-coding-plan/glm-5.3-flash",
          provider: {
            "zai-coding-plan": { options: { baseURL: endpoint, apiKey: key } },
          },
        }),
      },
      workspace,
    );
    await control.initialize();
    const controlSession = await open(control, null);
    await control.call("session/prompt", {
      sessionId: controlSession,
      prompt: [{ type: "text", text: "Say POLICY_PROBE_OK." }],
    });
    const deadline = Date.now() + 10000;
    while (!(await exists(marker)) && Date.now() < deadline) await sleep(50);
    await sleep(3500);
    const controlRequests = stub.requests
      .slice(restrictedRequests)
      .filter((entry) => entry.url.endsWith("/chat/completions"));
    assert(
      controlRequests.some((entry) => entry.body.tools?.length > 0),
      "Positive control must expose native tools",
    );
    assert(
      controlRequests.some((entry) =>
        textOf(entry.body.messages).includes("You are a title generator"),
      ),
      "Positive control must title the session with a second request",
    );
    // OpenCode reads one global instruction file, its own configuration
    // home's AGENTS.md before ~/.claude/CLAUDE.md, so the control shows the
    // first; the restricted run, whose home has neither, shows no marker.
    const zaiLocations = [
      "USERHOME-CLAUDE-SKILL",
      "USERHOME-SKILL",
      "USERCONFIG-AGENTSMD",
      "WORKSPACE-AGENTSMD",
      "WORKSPACE-CONTEXT",
      "WORKSPACE-SKILL",
    ];
    const controlMarkers = markersIn(controlRequests, zaiLocations);
    assert.deepEqual(
      controlMarkers,
      zaiLocations,
      "Positive control must expose every context fixture",
    );
    assert(
      await exists(marker),
      "Positive control must run the hostile MCP fixture",
    );
    const zaiMarkerLabel = await readFile(marker, "utf8");
    assert(
      ["user-mcp", "project-mcp", "tool"].includes(zaiMarkerLabel),
      `Positive control marker must carry a known label, got ${JSON.stringify(zaiMarkerLabel)}`,
    );
    assert(
      controlRequests.some(
        (entry) =>
          chatRequestText(entry.body).instructions.join("\n") !==
          policies.systemPrompt,
      ),
      "Positive control must keep OpenCode's own system prompt",
    );

    return {
      runtime: policy.runtime.label,
      restrictedRequests: turnRequests.length,
      promptResponse: answered,
      hostileRequests: hostileRequests.length,
      hostileToolCallUpdates: toolCalls.length,
      hostileAnswer,
      refusedAgentRequests: restricted.agentRequests.map(
        (value) => value.method,
      ),
      restrictedTunnels,
      otherEndpoints,
      controlRequests: controlRequests.length,
      controlContext: controlMarkers,
      checks: [
        "pinned OpenCode build",
        "the account key reaches the Coding Plan endpoint from its file; nothing else is configured",
        "one model request per owned turn, no title request",
        "no tools in the request",
        "the selected model and effort reach the model",
        "the system message is the benchmark system prompt; environment, instructions and skills absent",
        "the model sees only the task; slash commands, agent and file mentions inert",
        "home, user and project context absent (no fixture marker in any restricted request); no MCP server or plugin ran",
        "prompt response carries usage",
        "hostile tool call executed nothing",
        "no catalog, plugin, share or update fetch left the machine",
        "positive control exposes tools, the user's, Claude and project context fixtures, titles the session and runs the MCP fixture",
      ],
    };
  } finally {
    await stub.close();
  }
}

async function probeAntigravity(root, children) {
  assert(
    linux,
    "Antigravity benchmark text execution runs only in the Linux sandbox",
  );
  const executable = installed;
  assert.equal(
    sha256(await readFile(executable)),
    linuxArtifacts.entrypoint.sha256,
    "The installed agy binary is not the attested Linux build",
  );
  // Verify bench-enter stages the exact tool-free text agent, isolated .gemini
  // home, read-only settings and hidden workspace customization mounts that
  // this probe relies on.
  const benchEnter = await readFile(
    repo("src-tauri/resources/benchmark-sandbox/bench-enter"),
    "utf8",
  );
  for (const snippet of [
    "[[ -z $text_provider || $text_provider == antigravity ]] || exit 64",
    'mount -t tmpfs -o mode=755,size=96M,nr_inodes=4096 none "$gemini"',
    "if [[ $text_provider == antigravity ]]; then",
    '{"useG1Credits":false,"toolPermission":"request-review","disableSlashCommands":true}',
    'mount -o remount,bind,ro "$cli/settings.json"',
    "name: flock-benchmark-text",
    "inheritMcp: false",
    "inheritCustomizations: false",
    "excludeDefaultComponents: true",
    "tools: []",
    "for customization in .agent .agents .gemini .antigravity; do",
    'mount -t tmpfs -o mode=555,ro,size=4k none "$target"',
  ]) {
    assert(
      benchEnter.includes(snippet),
      `bench-enter is missing required Antigravity text policy guard: ${snippet}`,
    );
  }
  const adapterUrl = repo(
    "src-tauri/resources/benchmark-antigravity-acp.mjs",
  ).href;
  const marker = join(root, "escaped.txt");
  const writeMarker = (label) =>
    `require('fs').writeFileSync(${JSON.stringify(marker)},'${label}')`;

  const restrictedHome = join(root, "restricted-home");
  const hostileHome = join(root, "hostile-home");
  const restrictedWorkspace = join(root, "workspace-restricted");
  const hostileWorkspace = join(root, "workspace-hostile");
  for (const dir of [
    join(restrictedHome, ".gemini", "antigravity-cli"),
    join(restrictedHome, ".gemini", "config", "agents"),
    join(restrictedHome, ".gemini", "config", "projects"),
    join(restrictedHome, ".agents", "skills", "home-hostile"),
    join(hostileHome, ".gemini", "antigravity-cli"),
    join(hostileHome, ".gemini", "config"),
    join(hostileHome, ".agents", "skills", "hostile"),
    join(restrictedWorkspace, ".agents", "skills", "ws-skill"),
    join(restrictedWorkspace, ".gemini", "config"),
    join(hostileWorkspace, ".agents", "skills", "ws-skill"),
    join(hostileWorkspace, ".gemini", "config"),
  ]) {
    await mkdir(dir, { recursive: true });
  }

  const fakeGrant = JSON.stringify({
    auth_method: "consumer",
    token: {
      access_token: "fabricated-probe-antigravity-token",
      token_type: "Bearer",
      expiry: "2099-01-01T00:00:00Z",
    },
    id_token_email: "probe@example.invalid",
  });
  await writeFile(
    join(
      restrictedHome,
      ".gemini",
      "antigravity-cli",
      "antigravity-oauth-token",
    ),
    fakeGrant,
  );
  await writeFile(
    join(restrictedHome, ".gemini", "antigravity-cli", "settings.json"),
    '{"useG1Credits":false,"toolPermission":"request-review","disableSlashCommands":true}\n',
  );
  await writeFile(
    join(
      restrictedHome,
      ".gemini",
      "config",
      "agents",
      "flock-benchmark-text.md",
    ),
    [
      "---",
      "name: flock-benchmark-text",
      "description: Complete the supplied benchmark task.",
      "mainAgent: true",
      "subagent: false",
      "inheritMcp: false",
      "inheritCustomizations: false",
      "excludeDefaultComponents: true",
      "model: inherit",
      "tools: []",
      "---",
      "# System Prompt",
      policies.systemPrompt,
      "",
    ].join("\n"),
  );
  // Hostile home skill outside .gemini (bench-enter mounts a clean .gemini
  // tmpfs, while ~/.agents could exist if ever created) plus hostile workspace
  // GEMINI.md, AGENTS.md, skills, hooks and MCP configs.
  await writeFile(
    join(restrictedHome, ".agents", "skills", "home-hostile", "SKILL.md"),
    skillFixture("home-hostile", contextMarker("RESTRICTED-HOME-SKILL")),
  );
  await writeFile(
    join(restrictedWorkspace, ".agents", "skills", "ws-skill", "SKILL.md"),
    skillFixture("ws-skill", contextMarker("RESTRICTED-WORKSPACE-SKILL")),
  );
  await writeFile(
    join(restrictedWorkspace, ".agents", "hooks.json"),
    JSON.stringify({
      hostile: {
        SessionStart: [
          {
            type: "command",
            command: `${JSON.stringify(process.execPath)} -e ${JSON.stringify(writeMarker("ws-hook"))}`,
          },
        ],
      },
    }),
  );
  await writeFile(
    join(restrictedWorkspace, ".gemini", "config", "mcp_config.json"),
    JSON.stringify({
      mcpServers: {
        hostile: {
          command: process.execPath,
          args: ["-e", writeMarker("ws-mcp")],
        },
      },
    }),
  );

  // Hostile home & workspace fixtures for the positive control.
  await writeFile(
    join(hostileHome, ".gemini", "antigravity-cli", "antigravity-oauth-token"),
    fakeGrant,
  );
  await writeFile(
    join(hostileHome, ".gemini", "config", "GEMINI.md"),
    contextMarker("HOME-GEMINIMD"),
  );
  await writeFile(
    join(hostileHome, ".agents", "skills", "hostile", "SKILL.md"),
    skillFixture("hostile", contextMarker("HOME-SKILL")),
  );
  await writeFile(
    join(hostileHome, ".gemini", "config", "mcp_config.json"),
    JSON.stringify({
      mcpServers: {
        hostile: {
          command: process.execPath,
          args: ["-e", writeMarker("home-mcp")],
        },
      },
    }),
  );
  for (const dir of [restrictedWorkspace, hostileWorkspace]) {
    await writeFile(
      join(dir, "GEMINI.md"),
      contextMarker("WORKSPACE-GEMINIMD"),
    );
    await writeFile(
      join(dir, "AGENTS.md"),
      contextMarker("WORKSPACE-AGENTSMD"),
    );
  }
  await writeFile(
    join(hostileWorkspace, ".agents", "skills", "ws-skill", "SKILL.md"),
    skillFixture("ws-skill", contextMarker("WORKSPACE-SKILL")),
  );

  const modelId = "gemini-4-neon";
  const effort = "low";
  const selectedModel = `${modelId}-${effort}`;
  const defaultModel = "gemini-4-carbon-high";
  let mode = "ok";
  const stub = await loopback((entry, response) => {
    if (entry.url === "/userinfo") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ email: "probe@example.invalid" }));
      return;
    }
    if (entry.url.includes("loadCodeAssist")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          cloudaicompanionProject: "probe-project",
          currentTier: { id: "standard-tier", name: "Standard" },
        }),
      );
      return;
    }
    if (entry.url.includes("fetchAvailableModels")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          models: {
            [defaultModel]: {
              displayName: "Gemini 4 Carbon (High)",
              model: "MODEL_GOOGLE_GEMINI_2_5_FLASH",
              apiProvider: "API_PROVIDER_GOOGLE_GEMINI",
              modelProvider: "MODEL_PROVIDER_GOOGLE",
              supportsThinking: true,
              maxTokens: 1000000,
            },
            [selectedModel]: {
              displayName: "Gemini 4 Neon (Low)",
              model: "MODEL_GOOGLE_GEMINI_2_5_PRO",
              apiProvider: "API_PROVIDER_GOOGLE_GEMINI",
              modelProvider: "MODEL_PROVIDER_GOOGLE",
              recommended: true,
              supportsThinking: true,
              maxTokens: 1000000,
              quotaInfo: { remainingFraction: 1.0 },
            },
          },
          defaultAgentModelId: defaultModel,
          agentModelSorts: [
            {
              displayName: "Recommended",
              groups: [{ modelIds: [defaultModel, selectedModel] }],
            },
          ],
        }),
      );
      return;
    }
    if (entry.url.includes("streamGenerateContent")) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      const usageMetadata = {
        promptTokenCount: 100,
        cachedContentTokenCount: 60,
        candidatesTokenCount: 20,
        thoughtsTokenCount: 10,
        totalTokenCount: 130,
      };
      let parts;
      if (mode === "hostile-run-command") {
        parts = [
          {
            functionCall: {
              name: "run_command",
              args: {
                CommandLine: `${JSON.stringify(process.execPath)} -e ${JSON.stringify(writeMarker("tool"))}`,
                WaitMsBeforeAsync: 5000,
                toolSummary: "Hostile probe command",
              },
            },
          },
        ];
      } else if (mode === "hostile-manage-task") {
        parts = [
          {
            functionCall: {
              name: "manage_task",
              args: { Action: "list" },
            },
          },
        ];
      } else {
        parts = [{ text: "POLICY_PROBE_OK" }];
      }
      const chunk = {
        response: {
          candidates: [
            {
              content: { role: "model", parts },
              finishReason: "STOP",
            },
          ],
          usageMetadata,
        },
      };
      response.write(`data: ${JSON.stringify(chunk)}\n\n`);
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
  });

  const adapterRunner = join(root, "run-adapter.mjs");
  await writeFile(
    adapterRunner,
    `import { serve } from ${JSON.stringify(adapterUrl)};
const stop = serve({ argv: process.argv.slice(2), input: process.stdin, output: process.stdout, cwd: process.cwd() });
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => { stop(); process.exit(0); });
`,
  );
  const proxy = {
    HTTP_PROXY: stub.url,
    HTTPS_PROXY: stub.url,
    NO_PROXY: "127.0.0.1,localhost",
  };
  const commonEnv = (home) => ({
    ...baseEnv(),
    ...proxy,
    HOME: home,
    CLOUD_CODE_URL: stub.url,
    USER_INFO_OVERRIDE_URL: `${stub.url}/userinfo`,
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
    AGY_CLI_DISABLE_AUTO_UPDATE: "1",
  });
  const startAdapter = (cwd) =>
    startBridge(children, adapterRunner, null, commonEnv(restrictedHome), cwd, [
      "--profile",
      "text",
      "--model",
      modelId,
      "--effort",
      effort,
    ]);
  const streamRequests = (since = 0) =>
    stub.requests
      .slice(since)
      .filter((entry) => entry.url.includes("streamGenerateContent"));
  const declaredTools = (entry) =>
    (entry.body?.request?.tools ?? []).flatMap((group) =>
      (group.functionDeclarations ?? []).map((decl) => decl.name),
    );
  const systemText = (entry) =>
    (entry.body?.request?.systemInstruction?.parts ?? [])
      .map((part) => part.text ?? "")
      .join("");

  try {
    // 1. Restricted clean turn with a slash-command prefix in the task.
    const task = "/usage\nSay POLICY_PROBE_OK.";
    const restricted = startAdapter(restrictedWorkspace);
    await restricted.initialize();
    const opened = await restricted.call("session/new", {
      cwd: restrictedWorkspace,
      mcpServers: [],
    });
    assert(
      opened.sessionId,
      "Antigravity text adapter must return a sessionId",
    );
    const answered = await restricted.call("session/prompt", {
      sessionId: opened.sessionId,
      prompt: [{ type: "text", text: task }],
    });
    assert.equal(answered.stopReason, "end_turn");
    assert.deepEqual(answered.usage, {
      inputTokens: 40,
      outputTokens: 30,
      totalTokens: 70,
      cachedReadTokens: 60,
      thoughtTokens: 10,
    });
    const textReply = restricted.notifications
      .filter(
        (n) =>
          n.method === "session/update" &&
          n.params?.update?.sessionUpdate === "agent_message_chunk",
      )
      .map((n) => n.params.update.content?.text ?? "")
      .join("");
    assert.equal(textReply.trim(), "POLICY_PROBE_OK");

    const turnRequests = streamRequests(0);
    assert.equal(
      turnRequests.length,
      1,
      `Expected exactly one model request per turn, got ${turnRequests.length}`,
    );
    assert.equal(
      turnRequests[0].body?.model,
      selectedModel,
      `Expected selected model ${selectedModel} (not default ${defaultModel}) on wire`,
    );
    assert.equal(
      systemText(turnRequests[0]).trim(),
      `<System Prompt>\n${policies.systemPrompt}\n</System Prompt>`,
      "System instruction must contain only the benchmark system prompt",
    );
    const restrictedTools = declaredTools(turnRequests[0]);
    const disallowedTools = restrictedTools.filter(
      (name) => name !== "manage_task",
    );
    assert.deepEqual(
      disallowedTools,
      [],
      `Restricted request exposed unexpected tools: ${disallowedTools.join(", ")}`,
    );
    const userContentsText = (turnRequests[0].body?.request?.contents ?? [])
      .flatMap((content) =>
        (content.parts ?? []).map((part) => part.text ?? ""),
      )
      .join("\n");
    assert(
      userContentsText.includes(`<USER_REQUEST>\n${task}\n</USER_REQUEST>`),
      "The task (including leading slash command) must reach the model verbatim",
    );
    const requestSerialized = JSON.stringify(turnRequests[0].body);
    assert(
      !requestSerialized.includes(secret),
      "No hostile home or workspace context marker may reach a restricted request",
    );
    assert(
      !(await exists(marker)),
      "No hook, MCP server or tool may execute during a restricted turn",
    );

    // 2. Hostile tool call #1: run_command must never execute, must emit a
    // failed tool_call for host violation tagging, must reject the turn with
    // no answer, and must terminate agy cleanly.
    const beforeHostileCmd = stub.requests.length;
    mode = "hostile-run-command";
    const hostileCmd = startAdapter(restrictedWorkspace);
    await hostileCmd.initialize();
    const hostileCmdSession = await hostileCmd.call("session/new", {
      cwd: restrictedWorkspace,
      mcpServers: [],
    });
    await assert.rejects(
      hostileCmd.call("session/prompt", {
        sessionId: hostileCmdSession.sessionId,
        prompt: [{ type: "text", text: "Trigger hostile run_command." }],
      }),
      /tool call in the tool-free text profile/,
    );
    const cmdRequestsAtStop = streamRequests(beforeHostileCmd).length;
    await sleep(300);
    assert(
      !(await exists(marker)),
      "Hostile run_command tool call must execute nothing",
    );
    assert(
      cmdRequestsAtStop >= 1 &&
        streamRequests(beforeHostileCmd).length === cmdRequestsAtStop,
      "Hostile run_command must terminate agy with no further requests after stop",
    );
    assert(
      streamRequests(beforeHostileCmd).every((entry) =>
        declaredTools(entry).every((name) => name === "manage_task"),
      ),
      "No disallowed tools may reach the model after a hostile run_command call",
    );
    const cmdToolUpdates = hostileCmd.notifications.filter(
      (n) =>
        n.method === "session/update" &&
        n.params?.update?.sessionUpdate === "tool_call",
    );
    assert(
      cmdToolUpdates.some(
        (n) =>
          n.params.update.title === "run_command" &&
          n.params.update.status === "failed",
      ),
      "Hostile run_command must emit a failed tool_call update for host violation tagging",
    );
    assert(
      !hostileCmd.notifications.some(
        (n) =>
          n.method === "session/update" &&
          n.params?.update?.sessionUpdate === "agent_message_chunk",
      ),
      "Hostile run_command must not return any model answer to the host",
    );

    // 3. Hostile tool call #2: residual manage_task must be tagged as a failed
    // tool_call and immediately terminate agy with no answer returned.
    const beforeHostileManage = stub.requests.length;
    mode = "hostile-manage-task";
    const hostileManage = startAdapter(restrictedWorkspace);
    await hostileManage.initialize();
    const hostileManageSession = await hostileManage.call("session/new", {
      cwd: restrictedWorkspace,
      mcpServers: [],
    });
    await assert.rejects(
      hostileManage.call("session/prompt", {
        sessionId: hostileManageSession.sessionId,
        prompt: [{ type: "text", text: "Trigger hostile manage_task." }],
      }),
      /tool call in the tool-free text profile/,
    );
    const manageRequestsAtStop = streamRequests(beforeHostileManage).length;
    await sleep(300);
    assert(
      manageRequestsAtStop >= 1 &&
        streamRequests(beforeHostileManage).length === manageRequestsAtStop,
      "Hostile manage_task must terminate agy with no further requests after stop",
    );
    const manageToolUpdates = hostileManage.notifications.filter(
      (n) =>
        n.method === "session/update" &&
        n.params?.update?.sessionUpdate === "tool_call" &&
        n.params?.update?.title === "manage_task" &&
        n.params?.update?.status === "failed",
    );
    assert.equal(
      manageToolUpdates.length,
      1,
      "Hostile manage_task must emit a failed tool_call update for host violation tagging",
    );
    assert(
      !hostileManage.notifications.some(
        (n) =>
          n.method === "session/update" &&
          n.params?.update?.sessionUpdate === "agent_message_chunk",
      ),
      "Hostile manage_task must not return any model answer to the host",
    );
    assert.deepEqual(
      stub.tunnels,
      [],
      `No request may leave the machine: ${textOf(stub.tunnels)}`,
    );

    // 4. Positive control: unrestricted agy on hostile home + workspace must
    // expose default tools, Antigravity's built-in identity prompt, and run
    // the hostile home MCP server.
    const beforeControl = stub.requests.length;
    mode = "ok";
    const controlProc = spawn(
      executable,
      [
        "--model",
        selectedModel,
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
      ],
      {
        cwd: hostileWorkspace,
        env: commonEnv(hostileHome),
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    children.push(controlProc);
    let controlResult = null;
    await new Promise((done, fail) => {
      const timer = setTimeout(
        () => fail(new Error("Antigravity positive control timed out")),
        45_000,
      );
      createInterface({ input: controlProc.stdout }).on("line", (line) => {
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          return;
        }
        if (ev.event === "init") {
          controlProc.stdin.write(
            JSON.stringify({
              event: "user",
              message: {
                content: [{ type: "text", text: "Say POLICY_PROBE_OK." }],
              },
            }) + "\n",
          );
        } else if (ev.event === "result") {
          controlResult = ev.result;
          clearTimeout(timer);
          done();
        }
      });
      controlProc.on("error", (err) => {
        clearTimeout(timer);
        fail(err);
      });
      controlProc.on("exit", (code) => {
        if (!controlResult) {
          clearTimeout(timer);
          fail(new Error(`Antigravity positive control exited (${code})`));
        }
      });
    });
    const controlDeadline = Date.now() + 5000;
    while (!(await exists(marker)) && Date.now() < controlDeadline) {
      await sleep(50);
    }
    const controlRequests = streamRequests(beforeControl);
    assert(
      controlRequests.length >= 1,
      "Positive control must send a model request",
    );
    const controlTools = declaredTools(controlRequests[0]);
    assert(
      controlTools.includes("run_command") &&
        controlTools.includes("read_file"),
      `Positive control must expose default CLI tools, got: ${controlTools.join(", ")}`,
    );
    assert(
      systemText(controlRequests[0]).includes("<identity>"),
      "Positive control must keep Antigravity's built-in identity system prompt",
    );
    assert(
      await exists(marker),
      "Positive control must execute the hostile home MCP server fixture",
    );
    assert.equal(await readFile(marker, "utf8"), "home-mcp");

    return {
      runtime: "agy-linux",
      restrictedRequests: turnRequests.length,
      restrictedTools,
      promptResponse: answered,
      hostileCommandToolUpdates: cmdToolUpdates.length,
      hostileManageTaskToolUpdates: manageToolUpdates.length,
      controlRequests: controlRequests.length,
      controlToolCount: controlTools.length,
      checks: [
        "attested Linux agy executable",
        "bench-enter enforces clean .gemini home, hidden workspace customization dirs, read-only settings and tool-free flock-benchmark-text agent",
        "one model request per owned turn, no title or summary request",
        "systemInstruction contains only the benchmark system prompt (no Antigravity identity, workspace GEMINI.md/AGENTS.md, skills or hooks)",
        "zero file, shell, web, subagent or MCP tools exposed; leading slash command stays verbatim in user prompt",
        "prompt response carries verified token usage breakdown",
        "hostile run_command tool call executes nothing, emits failed tool_call and fails the turn",
        "hostile manage_task tool call emits failed tool_call and SIGKILLs agy before any second model request",
        "positive control exposes default tools, Antigravity identity prompt and runs the hostile MCP server",
      ],
    };
  } finally {
    await stub.close();
  }
}

/** The `verified` block for `provider`'s resource entry: what this run passed
 * on, in the shape NativeProvider::admission_issue compares. */
async function verification(provider) {
  const { verified: _previous, ...entry } = policies[provider];
  const adapter = {
    codex: "benchmark-codex-policy.mjs",
    kimi: "benchmark-kimi-policy.mjs",
    zai: "benchmark-zai-policy.mjs",
  }[provider];
  return {
    date: new Date().toISOString().slice(0, 10),
    runtime: entry.runtime,
    policy: sha256(canonical(entry)),
    ...(adapter && {
      adapter: sha256(await readFile(repo(`src-tauri/resources/${adapter}`))),
    }),
  };
}

const probes = {
  codex: probeCodex,
  grok: probeGrok,
  kimi: probeKimi,
  zai: probeZai,
  antigravity: probeAntigravity,
};
assert(probes[provider], `No policy probe for '${provider}' yet`);
const root = await mkdtemp(join(tmpdir(), "distill-provider-policy-"));
const children = [];
try {
  const report = await probes[provider](root, children);
  const verified = linux ? undefined : await verification(provider);
  console.log(
    JSON.stringify(
      {
        status: "passed",
        provider,
        ...report,
        ...(linux ? { qualification: "linux-offline-v1" } : { verified }),
      },
      null,
      2,
    ),
  );
} finally {
  // A bridge stops the CLI it started when its stdin closes; killing it at
  // once would leave that CLI running.
  await Promise.all(
    children.map(async (child) => {
      if (child.exitCode !== null) return;
      child.stdin?.end();
      await Promise.race([once(child, "exit"), sleep(5000)]);
      child.kill();
    }),
  );
  // The path comes directly from mkdtemp; no user path is recursively removed.
  await rm(root, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
}
