// One sandboxed Antigravity attempt (protected repository or tool-free text).
// Flock selects the account, model and effort before launch. Antigravity's
// headless CLI loads the runner's agent profile and identifies it before seeing
// the task.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REPOSITORY_AGENT = "flock-benchmark";
const TEXT_AGENT = "flock-benchmark-text";
const MAX_LINE = 16 * 1024 * 1024;
const toolKinds = new Map([
  ["read_file", "read"],
  ["write_file", "edit"],
  ["edit_file", "edit"],
  ["run_command", "execute"],
  ["manage_task", "other"],
]);

// Do not relay command output, prompts or credential paths in errors.
function classifyError(detail) {
  if (
    /UNAUTHENTICATED|\b401\b|authentication required|authentication failed|invalid_grant/i.test(
      detail,
    )
  ) {
    return {
      code: -32000,
      message: "Authentication required: Antigravity sign-in expired",
    };
  }
  if (/quota|exhausted your capacity|usage limit/i.test(detail)) {
    return {
      code: -32603,
      message: "Antigravity quota limit reached",
      data: { errorKind: "quota_exhausted" },
    };
  }
  if (
    /RESOURCE_EXHAUSTED|\b429\b|rate limit|overloaded|too many requests/i.test(
      detail,
    )
  ) {
    return {
      code: -32603,
      message: "Antigravity rate limit reached",
    };
  }
  return {
    code: -32603,
    message: "Antigravity did not complete this benchmark turn",
  };
}

// Both pipes are NDJSON. Bound even an unterminated line.
function readLines(stream, consume, fail) {
  let pending = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    try {
      const lines = (pending + chunk).split("\n");
      pending = lines.pop();
      if (pending.length > MAX_LINE) throw Error();
      for (const line of lines) {
        if (line.length > MAX_LINE) throw Error();
        if (line.trim()) consume(JSON.parse(line));
      }
    } catch {
      stream.pause();
      fail();
    }
  });
  stream.on("error", fail);
}

export function serve({
  argv,
  input,
  output,
  launch = spawn,
  cwd = "/workspace",
}) {
  let profile = "repository";
  let rest = argv;
  if (rest[0] === "--profile") {
    if (rest[1] !== "repository" && rest[1] !== "text") {
      throw Error("Expected --profile repository or text");
    }
    profile = rest[1];
    rest = rest.slice(2);
  }
  const [modelFlag, model, effortFlag, effort] = rest;
  if (
    modelFlag !== "--model" ||
    !model ||
    model.startsWith("-") ||
    !(
      rest.length === 2 ||
      (rest.length === 4 &&
        effortFlag === "--effort" &&
        ["low", "medium", "high", "xhigh", "max"].includes(effort))
    )
  ) {
    throw Error(
      "Expected one benchmark model and an optional supported effort",
    );
  }
  const isText = profile === "text";
  const agent = isText ? TEXT_AGENT : REPOSITORY_AGENT;
  // The CLI acknowledges only its model ID in the init event. Select the
  // effort-qualified model itself so init can attest the complete selection.
  const selectedModel =
    effort && !model.endsWith(`-${effort}`) ? `${model}-${effort}` : model;
  let child, session, opening, turn;
  const toolCalls = new Map();
  const responseSteps = new Set();
  const option = (id, category, value) => ({
    id,
    category,
    name: id,
    type: "select",
    currentValue: value,
    options: [{ value, name: value }],
  });
  const configOptions = [option("model", "model", model)];
  if (effort)
    configOptions.push(option("thought_level", "thought_level", effort));
  const send = (obj) =>
    output.write(JSON.stringify({ jsonrpc: "2.0", ...obj }) + "\n");
  const ok = (id, result) => send({ id, result });
  const reject = (id, message, code = -32602, data) =>
    send({
      id,
      error: data === undefined ? { code, message } : { code, message, data },
    });
  const update = (payload) =>
    send({
      method: "session/update",
      params: { sessionId: session, update: payload },
    });
  function stop(reason, code = -32603, data) {
    const running = child;
    child = session = undefined;
    running?.kill("SIGKILL");
    if (opening !== undefined) reject(opening, reason, code, data);
    if (turn !== undefined) reject(turn, reason, code, data);
    opening = turn = undefined;
  }
  function onEvent(event) {
    if (opening !== undefined && event.event === "result") {
      const detail =
        typeof event.result?.error === "string" ? event.result.error : "";
      const classified = classifyError(detail);
      if (
        classified.code === -32000 ||
        classified.data?.errorKind === "quota_exhausted" ||
        classified.message === "Antigravity rate limit reached"
      ) {
        stop(classified.message, classified.code, classified.data);
      } else {
        stop(
          "capability_missing: Antigravity could not start the selected benchmark model, effort and agent",
        );
      }
      return;
    }
    if (event.event === "init") {
      if (
        opening === undefined ||
        event.init?.agent !== agent ||
        event.init?.cwd !== cwd ||
        event.init?.model !== selectedModel ||
        typeof event.conversation_id !== "string" ||
        !event.conversation_id
      ) {
        stop(
          "Antigravity did not acknowledge the benchmark agent, workspace and model",
        );
        return;
      }
      session = event.conversation_id;
      ok(opening, { sessionId: session, configOptions });
      opening = undefined;
      return;
    }
    if (turn === undefined) return;
    if (event.event === "step_update") {
      const step = event.step_update;
      if (step?.conversation_id !== session) {
        if (isText) {
          stop(
            "Antigravity reported an event from another conversation in the tool-free text profile",
          );
        }
        return;
      }
      if (isText) {
        if (
          step.step_type === "user_input" ||
          step.step_type === "error_message"
        ) {
          return;
        }
        if (step.step_type === "agent_response") {
          if (!Number.isSafeInteger(step.step_index) || step.step_index < 0) {
            stop("Antigravity reported an invalid text response event");
            return;
          }
          responseSteps.add(step.step_index);
          if (responseSteps.size > 1) {
            stop(
              "Antigravity produced multiple responses in one tool-free text turn",
            );
          }
          return;
        }
        if (step.step_type === "tool") {
          const name =
            (typeof step.tool_name === "string" && step.tool_name) ||
            (typeof step.tool_info?.name === "string" && step.tool_info.name) ||
            "unknown_tool";
          const toolCallId =
            Number.isSafeInteger(step.step_index) && step.step_index >= 0
              ? String(step.step_index)
              : "text-tool-violation";
          update({
            sessionUpdate: "tool_call",
            toolCallId,
            title: name,
            kind: toolKinds.get(name) ?? "other",
            status: "failed",
          });
          toolCalls.set(toolCallId, { name, status: "failed" });
          // Terminate immediately before agy can send a follow-up model request
          // (for example after executing its built-in manage_task tool).
          stop(
            "Antigravity attempted a tool call in the tool-free text profile",
          );
          return;
        }
        stop(
          "Antigravity reported an unexpected step type in the tool-free text profile",
        );
        return;
      }
      if (step.step_type !== "tool") return;
      const name = step.tool_name ?? step.tool_info?.name;
      if (
        typeof name !== "string" ||
        !name ||
        !Number.isSafeInteger(step.step_index) ||
        step.step_index < 0 ||
        !["ACTIVE", "DONE", "ERROR"].includes(step.state)
      ) {
        stop("Antigravity reported an invalid repository tool event");
        return;
      }
      const toolCallId = String(step.step_index);
      if (
        toolCalls.has(toolCallId) &&
        toolCalls.get(toolCallId).name !== name
      ) {
        stop("Antigravity changed the identity of a repository tool call");
        return;
      }
      const status =
        step.state === "DONE"
          ? "completed"
          : step.state === "ERROR"
            ? "failed"
            : "in_progress";
      if (status === "completed" && !toolKinds.has(name)) {
        stop(
          "Antigravity reported a tool outside the protected repository profile",
        );
        return;
      }
      update({
        sessionUpdate: toolCalls.has(toolCallId)
          ? "tool_call_update"
          : "tool_call",
        toolCallId,
        title: name,
        kind: toolKinds.get(name) ?? "other",
        status,
      });
      toolCalls.set(toolCallId, { name, status });
      return;
    }
    if (event.event !== "result") return;
    const r = event.result;
    if (
      r?.status !== "SUCCESS" ||
      r.conversation_id !== session ||
      typeof r.response !== "string" ||
      !Number.isSafeInteger(r.num_turns) ||
      r.num_turns < 1 ||
      (isText &&
        (r.num_turns !== 1 || toolCalls.size > 0 || responseSteps.size > 1)) ||
      Array.from(toolCalls.values()).some((t) => t.status === "in_progress")
    ) {
      const detail = typeof r?.error === "string" ? r.error : "";
      const classified = classifyError(detail);
      stop(classified.message, classified.code, classified.data);
      return;
    }
    const u = r.usage;
    if (
      !u ||
      ![
        u.input_tokens,
        u.output_tokens,
        u.total_tokens,
        u.cache_read_tokens ?? 0,
        u.thinking_tokens ?? 0,
      ].every((n) => Number.isSafeInteger(n) && n >= 0)
    ) {
      stop("Antigravity did not report valid token usage");
      return;
    }
    update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: r.response },
    });
    ok(turn, {
      stopReason: "end_turn",
      usage: {
        inputTokens: u.input_tokens,
        outputTokens: u.output_tokens,
        totalTokens: u.total_tokens,
        cachedReadTokens: u.cache_read_tokens ?? 0,
        thoughtTokens: u.thinking_tokens ?? 0,
      },
    });
    turn = undefined;
  }
  function request({ id, method, params = {} }) {
    if (method === "initialize") {
      ok(id, { protocolVersion: 1, agentCapabilities: {}, authMethods: [] });
    } else if (method === "session/new") {
      if (
        child ||
        params.cwd !== cwd ||
        !Array.isArray(params.mcpServers) ||
        params.mcpServers.length
      ) {
        reject(id, "Expected a new isolated benchmark session");
        return;
      }
      opening = id;
      const settings = isText
        ? {
            useG1Credits: false,
            toolPermission: "request-review",
            disableSlashCommands: true,
          }
        : {
            useG1Credits: false,
            toolPermission: "always-proceed",
          };
      const proc = launch(
        "/opt/distill-tools/antigravity/agy",
        [
          "--agent",
          agent,
          "--model",
          selectedModel,
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
          "--disable-slash-commands",
          "--settings",
          JSON.stringify(settings),
        ],
        {
          cwd,
          stdio: ["pipe", "pipe", "ignore"],
          env: {
            ...process.env,
            AGY_CLI_DISABLE_AUTO_UPDATE: "1",
            AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
          },
        },
      );
      child = proc;
      const ended = () => {
        if (child === proc)
          stop("Antigravity CLI stopped before completing its request");
      };
      proc.on("close", ended);
      proc.on("error", ended);
      proc.stdin.on("error", ended);
      readLines(
        proc.stdout,
        (event) => {
          if (child === proc) onEvent(event);
        },
        ended,
      );
    } else if (!session || params.sessionId !== session) {
      if (id !== undefined) reject(id, "Unknown Antigravity benchmark session");
    } else if (method === "session/set_config_option") {
      if (
        configOptions.some(
          (o) => o.id === params.configId && o.currentValue === params.value,
        )
      )
        ok(id, { configOptions });
      else reject(id, "This benchmark session has a fixed selection");
    } else if (method === "session/prompt") {
      if (
        turn !== undefined ||
        !Array.isArray(params.prompt) ||
        !params.prompt.length ||
        !params.prompt.every(
          (p) => p?.type === "text" && typeof p.text === "string",
        )
      ) {
        reject(id, "Expected one text prompt in an idle benchmark session");
        return;
      }
      turn = id;
      toolCalls.clear();
      responseSteps.clear();
      child.stdin.write(
        JSON.stringify({
          event: "user",
          message: {
            content: params.prompt.map((p) => ({ type: "text", text: p.text })),
          },
        }) + "\n",
      );
    } else if (method === "session/cancel" || method === "session/close") {
      if (turn !== undefined) ok(turn, { stopReason: "cancelled" });
      turn = undefined;
      stop("Antigravity benchmark session closed");
      if (id !== undefined) ok(id, {});
    } else if (id !== undefined)
      reject(id, "Unsupported benchmark operation", -32601);
  }
  readLines(input, request, () => stop("Invalid benchmark request"));
  input.on("end", () => stop("Benchmark client disconnected"));
  return () => stop("Benchmark adapter stopped");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const stop = serve({
    argv: process.argv.slice(2),
    input: process.stdin,
    output: process.stdout,
  });
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => {
      stop();
      process.exit(0);
    });
}
