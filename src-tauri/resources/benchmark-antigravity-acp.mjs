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
  if (
    /\b(?:quota_(?:exhausted|exceeded)|exhausted your capacity|(?:quota(?: limit)?|usage limit) (?:reached|exceeded|exhausted))\b/i.test(
      detail,
    ) ||
    /\b(?:reached|exceeded|exhausted) (?:your|the) (?:current )?(?:quota|usage limit)\b/i.test(
      detail,
    )
  ) {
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

// agy can omit a command's terminal update. Require two later completed
// commands in step order, one started after the other finished. Parallel
// siblings and contradictory histories cannot establish recovery.
function commandsResumed(calls, id, pending) {
  if (pending.name !== "run_command") return false;
  let lastIndex = Number(id);
  let firstFinish = Infinity;
  let resumed = false;
  for (const [key, tool] of calls) {
    if (tool.conflict) return false;
    if (
      tool.name === "run_command" &&
      tool.status === "completed" &&
      tool.started > pending.updated
    ) {
      if (Number(key) <= lastIndex) return false;
      lastIndex = Number(key);
      if (tool.started > firstFinish) resumed = true;
      firstFinish = Math.min(firstFinish, tool.updated);
    }
  }
  return resumed;
}

// The pinned CLI alternates a discarded generation with its error notice.
// A repository tool request also has an agent_response, followed by the
// tool itself. Only count consecutive pairs after the last settled tool.
function observeRetry(sequence, step, isText, tools) {
  if (!sequence) return;
  const { through, active, steps } = sequence;
  if (
    through === 0 &&
    !active &&
    step.step_type === "user_input" &&
    step.step_index === 0 &&
    step.state === "DONE"
  )
    return sequence;
  const { step_index: index, step_type: type, state } = step;
  if (active && active !== type) return;
  if (!isText && type === "tool") {
    // Several tool calls may finish out of order. The tool handler validates
    // identities and states. A retry verdict requires all calls settled.
    if (
      index !== through + 1 &&
      tools.get(String(index))?.status !== "in_progress"
    )
      return;
    return { through: Math.max(through, index), steps: 0 };
  }
  if (index !== through + 1) return;
  const response = steps % 2 === 0;
  if (type !== (response ? "agent_response" : "error_message")) return;
  if (response && state === "ACTIVE") return { ...sequence, active: type };
  if (!isText && response && state === "DONE")
    return { through: index, steps: 0, active: "tool" };
  if (step.state !== (response ? "ERROR" : "DONE")) return;
  return { through: index, steps: steps + 1 };
}

// agy appends the provider's free-form finish message to its fixed reason.
// Only accept that variant after a complete, corroborated retry sequence.
// Never forward the detail or interpret its contents as a verdict.
function generationStop(result, sequence) {
  if (
    !sequence ||
    sequence.active ||
    result.status !== "ERROR" ||
    result.finished_reason !== "error" ||
    result.response !== "" ||
    typeof result.error !== "string"
  )
    return;
  const footer = /\nOutput retries exhausted after (\d+) attempts$/.exec(
    result.error,
  );
  const detail = footer ? result.error.slice(0, footer.index) : result.error;
  const matches = (reason, knownCode) => {
    if (
      detail === reason ||
      (knownCode && detail === `${reason}: ${knownCode}`)
    )
      return true;
    if (
      !footer ||
      sequence.steps < 4 ||
      sequence.steps % 2 !== 0 ||
      footer[1] !== String(sequence.steps / 2 - 1) ||
      !detail.startsWith(`${reason}: `)
    )
      return false;
    const suffix = detail.slice(reason.length + 2);
    return suffix.trim().length > 0 && !/[\r\n]/.test(suffix);
  };
  if (
    matches(
      "agent executor error: generating and executing: A response attempt was blocked by content safety filters",
      "SAFETY",
    )
  ) {
    return {
      message:
        "Antigravity blocked the response through its content safety filters",
      data: { errorKind: "antigravity_content_refusal" },
    };
  }
  if (
    matches(
      "agent executor error: generating and executing: A response attempt was discarded because its combined reasoning and output exceeded the output token limit",
    )
  ) {
    return {
      message:
        "Antigravity reached the combined reasoning and output token limit",
      data: { errorKind: "max_tokens_truncation" },
    };
  }
}

function usageOf(u) {
  if (
    !u ||
    ![
      u.input_tokens,
      u.output_tokens,
      u.total_tokens,
      u.cache_read_tokens ?? 0,
      u.thinking_tokens ?? 0,
    ].every((n) => Number.isSafeInteger(n) && n >= 0)
  )
    return;
  return {
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    totalTokens: u.total_tokens,
    cachedReadTokens: u.cache_read_tokens ?? 0,
    thoughtTokens: u.thinking_tokens ?? 0,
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
  let toolEvent = 0;
  let retrySequence;
  let responseStep;
  let discardedThrough = -1;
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
        retrySequence = undefined;
        if (isText) {
          stop(
            "Antigravity reported an event from another conversation in the tool-free text profile",
          );
        }
        return;
      }
      retrySequence = observeRetry(retrySequence, step, isText, toolCalls);
      if (isText) {
        if (
          step.step_type === "user_input" ||
          step.step_type === "error_message"
        ) {
          return;
        }
        if (step.step_type === "agent_response") {
          const index = step.step_index;
          if (
            !Number.isSafeInteger(index) ||
            index <= discardedThrough ||
            !["ACTIVE", "DONE", "ERROR"].includes(step.state)
          ) {
            stop("Antigravity reported an invalid text response event");
            return;
          }
          if (responseStep && responseStep.index !== index) {
            stop(
              "Antigravity produced multiple responses in one tool-free text turn",
            );
            return;
          }
          // agy can retry an ERROR within one turn. Never discard a completed
          // answer, splice steps or forward any text before the final result.
          if (step.state === "ERROR") {
            if (responseStep?.done) {
              stop("Antigravity reported an invalid text response event");
              return;
            }
            responseStep = undefined;
            discardedThrough = index;
          } else {
            responseStep = {
              index,
              done: responseStep?.done || step.state === "DONE",
            };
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
      const previous = toolCalls.get(toolCallId);
      if (previous && previous.name !== name) {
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
        sessionUpdate: previous ? "tool_call_update" : "tool_call",
        toolCallId,
        title: name,
        kind: toolKinds.get(name) ?? "other",
        status,
      });
      const order = ++toolEvent;
      toolCalls.set(toolCallId, {
        name,
        status,
        started:
          previous?.started ?? (step.state === "ACTIVE" ? order : undefined),
        updated: order,
        conflict:
          previous?.conflict ||
          (previous &&
            previous.status !== "in_progress" &&
            previous.status !== status),
      });
      return;
    }
    if (event.event !== "result") return;
    const r = event.result;
    const detail = typeof r?.error === "string" ? r.error : "";
    if (r?.conversation_id && r.conversation_id !== session) {
      stop("Antigravity returned a result for another conversation");
      return;
    }
    if (
      r?.conversation_id !== session ||
      !Number.isSafeInteger(r?.num_turns) ||
      r.num_turns < 1
    ) {
      const classified = classifyError(detail);
      stop(classified.message, classified.code, classified.data);
      return;
    }
    if (isText && r.num_turns !== 1) {
      stop("Antigravity reported more than one model turn");
      return;
    }
    const usage = usageOf(r.usage);
    const unfinished = [...toolCalls].filter(
      ([, tool]) => tool.status === "in_progress",
    );
    if (r.status !== "SUCCESS") {
      if (usage) update({ sessionUpdate: "message_usage", usage });
      const classified =
        (!unfinished.length &&
          !responseStep &&
          r.num_turns === 1 &&
          generationStop(r, retrySequence)) ||
        classifyError(detail);
      stop(classified.message, classified.code, classified.data);
      return;
    }
    if (
      typeof r.response !== "string" ||
      (isText && discardedThrough >= 0 && !responseStep?.done)
    ) {
      stop("Antigravity returned an incomplete result");
      return;
    }
    if (isText && !r.response.trim()) {
      stop("Antigravity returned no final answer");
      return;
    }
    if (!usage) {
      stop("Antigravity did not report valid token usage");
      return;
    }
    if (unfinished.length) {
      const [id, pending] = unfinished[0];
      if (
        r.error ||
        /^(?:error|cancelled|canceled)$/i.test(r.finished_reason) ||
        unfinished.length !== 1 ||
        !commandsResumed(toolCalls, id, pending)
      ) {
        stop("Antigravity could not finish a repository tool");
        return;
      }
      update({
        sessionUpdate: "tool_call_update",
        toolCallId: id,
        title: pending.name,
        kind: toolKinds.get(pending.name),
        status: "failed",
      });
    }
    update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: r.response },
    });
    ok(turn, { stopReason: "end_turn", usage });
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
      toolEvent = 0;
      retrySequence = { through: 0, steps: 0 };
      responseStep = undefined;
      discardedThrough = -1;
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
