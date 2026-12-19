import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { serve } from "../src-tauri/resources/benchmark-antigravity-acp.mjs";

function fixture({
  argv = ["--model", "test-google-model", "--effort", "high"],
  expectedAgent = "flock-benchmark",
  expectedSettings = {
    useG1Credits: false,
    toolPermission: "always-proceed",
  },
} = {}) {
  const input = new PassThrough();
  const frames = [];
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    killed: false,
    kill() {
      this.killed = true;
    },
  });
  const prompts = [];
  child.stdin.on("data", (b) => prompts.push(JSON.parse(b)));
  const send = (id, method, params) =>
    input.write(JSON.stringify({ id, method, params }) + "\n");
  const emit = (event) => child.stdout.write(JSON.stringify(event) + "\n");
  serve({
    argv,
    input,
    launch(bin, args, opts) {
      assert.equal(bin, "/opt/distill-tools/antigravity/agy");
      assert.equal(opts.cwd, "/workspace");
      assert.deepEqual(args.slice(0, 4), [
        "--agent",
        expectedAgent,
        "--model",
        "test-google-model-high",
      ]);
      const settingsIndex = args.indexOf("--settings");
      assert.notEqual(settingsIndex, -1);
      assert.deepEqual(JSON.parse(args[settingsIndex + 1]), expectedSettings);
      return child;
    },
    output: {
      write(line) {
        frames.push(JSON.parse(line));
      },
    },
  });
  send(1, "initialize", { protocolVersion: 1 });
  send(2, "session/new", { cwd: "/workspace", mcpServers: [] });
  const init = (agent = expectedAgent, model = "test-google-model-high") =>
    emit({
      event: "init",
      conversation_id: "session",
      init: { agent, cwd: "/workspace", model },
    });
  const prompt = (id = 3) =>
    send(id, "session/prompt", {
      sessionId: "session",
      prompt: [{ type: "text", text: "A\nB" }],
    });
  return { child, input, frames, prompts, send, emit, init, prompt };
}

test("repository prompt waits for the named agent, reports activity and reconciles the final usage", () => {
  const f = fixture();
  assert.equal(f.frames.length, 1);
  f.init();
  assert.equal(f.frames.at(-1).result.configOptions[1].currentValue, "high");
  f.prompt();
  f.prompt(4);
  assert.equal(f.prompts.length, 1);
  assert.equal(f.prompts[0].message.content[0].text, "A\nB");
  assert.equal(f.frames.at(-1).error.code, -32602);
  f.emit({
    event: "step_update",
    step_update: {
      conversation_id: "session",
      step_type: "tool",
      step_index: 1,
      tool_name: "read_file",
      state: "DONE",
    },
  });
  assert.equal(f.frames.at(-1).params.update.kind, "read");
  f.emit({
    event: "result",
    result: {
      status: "SUCCESS",
      num_turns: 1,
      conversation_id: "session",
      response: "answer",
      usage: { input_tokens: 6, output_tokens: 2, total_tokens: 8 },
    },
  });
  assert.equal(f.frames.at(-2).params.update.content.text, "answer");
  assert.equal(f.frames.at(-1).result.usage.totalTokens, 8);
  f.input.end();
});

test("a missing custom agent prevents transmission of the task", () => {
  const f = fixture();
  f.init("default");
  f.prompt();
  assert.equal(f.child.killed, true);
  assert.equal(f.prompts.length, 0);
  assert.equal(f.frames.find((v) => v.id === 2).error.code, -32603);
  f.input.end();
});

test("an unavailable tool can fail, but a completed tool must belong to the profile", () => {
  const f = fixture();
  f.init();
  f.prompt();
  const step = {
    conversation_id: "session",
    step_type: "tool",
    step_index: 1,
    tool_name: "unregistered_tool",
  };
  f.emit({ event: "step_update", step_update: { ...step, state: "ERROR" } });
  assert.equal(f.frames.at(-1).params.update.status, "failed");
  assert.equal(f.child.killed, false);
  f.emit({ event: "step_update", step_update: { ...step, state: "DONE" } });
  assert.equal(f.frames.at(-1).error.code, -32603);
  assert.equal(f.child.killed, true);
  f.input.end();
});

test("a rejected effort fails session creation before the first turn", () => {
  const f = fixture();
  f.emit({ event: "result", result: { status: "ERROR", num_turns: 0 } });
  assert.match(f.frames.at(-1).error.message, /capability_missing/);
  assert.equal(f.child.killed, true);
  assert.equal(f.prompts.length, 0);
  f.input.end();
});

test("an acknowledgement of the base model cannot attest a requested effort", () => {
  const f = fixture();
  f.init("flock-benchmark", "test-google-model");
  f.prompt();
  assert.equal(f.child.killed, true);
  assert.equal(f.prompts.length, 0);
  assert.equal(f.frames.find((v) => v.id === 2).error.code, -32603);
  f.input.end();
});

test("an unfinished tool call prevents capturing a successful answer", () => {
  const f = fixture();
  f.init();
  f.prompt();
  f.emit({
    event: "step_update",
    step_update: {
      conversation_id: "session",
      step_type: "tool",
      step_index: 1,
      tool_name: "read_file",
      state: "ACTIVE",
    },
  });
  f.emit({
    event: "result",
    result: {
      status: "SUCCESS",
      conversation_id: "session",
      response: "answer",
      num_turns: 1,
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    },
  });
  assert.equal(f.frames.at(-1).error.code, -32603);
  assert.equal(f.child.killed, true);
  f.input.end();
});

test("cancel ends the running CLI and returns exactly one cancelled prompt result", () => {
  const f = fixture();
  f.init();
  f.prompt();
  f.send(undefined, "session/cancel", { sessionId: "session" });
  f.child.emit("close", null, "SIGKILL");
  assert.equal(f.child.killed, true);
  assert.deepEqual(
    f.frames.filter((r) => r.id === 3).map((r) => r.result.stopReason),
    ["cancelled"],
  );
  f.input.end();
});

test("text profile uses flock-benchmark-text without always-proceed and accepts one clean response", () => {
  const f = fixture({
    argv: [
      "--profile",
      "text",
      "--model",
      "test-google-model",
      "--effort",
      "high",
    ],
    expectedAgent: "flock-benchmark-text",
    expectedSettings: {
      useG1Credits: false,
      toolPermission: "request-review",
      disableSlashCommands: true,
    },
  });
  f.init();
  f.prompt();
  f.emit({
    event: "step_update",
    step_update: {
      conversation_id: "session",
      step_type: "agent_response",
      step_index: 1,
      state: "ACTIVE",
    },
  });
  f.emit({
    event: "step_update",
    step_update: {
      conversation_id: "session",
      step_type: "agent_response",
      step_index: 1,
      state: "DONE",
    },
  });
  f.emit({
    event: "result",
    result: {
      status: "SUCCESS",
      num_turns: 1,
      conversation_id: "session",
      response: "clean answer",
      usage: {
        input_tokens: 40,
        output_tokens: 30,
        thinking_tokens: 10,
        cache_read_tokens: 60,
        total_tokens: 70,
      },
    },
  });
  assert.equal(f.frames.at(-2).params.update.content.text, "clean answer");
  assert.deepEqual(f.frames.at(-1).result.usage, {
    inputTokens: 40,
    outputTokens: 30,
    totalTokens: 70,
    cachedReadTokens: 60,
    thoughtTokens: 10,
  });
  f.input.end();
});

test("text profile rejects repository agent on init", () => {
  const f = fixture({
    argv: [
      "--profile",
      "text",
      "--model",
      "test-google-model",
      "--effort",
      "high",
    ],
    expectedAgent: "flock-benchmark-text",
    expectedSettings: {
      useG1Credits: false,
      toolPermission: "request-review",
      disableSlashCommands: true,
    },
  });
  f.init("flock-benchmark");
  assert.equal(f.child.killed, true);
  assert.equal(f.frames.find((v) => v.id === 2).error.code, -32603);
  f.input.end();
});

test("text profile emits failed tool_call and immediately kills CLI on any tool event including manage_task", () => {
  for (const toolName of ["manage_task", "run_command", "unknown_tool"]) {
    const f = fixture({
      argv: [
        "--profile",
        "text",
        "--model",
        "test-google-model",
        "--effort",
        "high",
      ],
      expectedAgent: "flock-benchmark-text",
      expectedSettings: {
        useG1Credits: false,
        toolPermission: "request-review",
        disableSlashCommands: true,
      },
    });
    f.init();
    f.prompt();
    f.emit({
      event: "step_update",
      step_update: {
        conversation_id: "session",
        step_type: "tool",
        step_index: 1,
        tool_name: toolName,
        state: "ACTIVE",
      },
    });
    assert.equal(f.child.killed, true, toolName);
    const updates = f.frames.filter(
      (frame) => frame.method === "session/update",
    );
    assert.equal(updates.length, 1, toolName);
    assert.equal(updates[0].params.update.sessionUpdate, "tool_call");
    assert.equal(updates[0].params.update.title, toolName);
    assert.equal(updates[0].params.update.status, "failed");
    assert.equal(f.frames.find((v) => v.id === 3).error.code, -32603);
    f.input.end();
  }
});

test("text profile rejects multiple agent_response steps or multiple turns", () => {
  const f = fixture({
    argv: [
      "--profile",
      "text",
      "--model",
      "test-google-model",
      "--effort",
      "high",
    ],
    expectedAgent: "flock-benchmark-text",
    expectedSettings: {
      useG1Credits: false,
      toolPermission: "request-review",
      disableSlashCommands: true,
    },
  });
  f.init();
  f.prompt();
  f.emit({
    event: "step_update",
    step_update: {
      conversation_id: "session",
      step_type: "agent_response",
      step_index: 1,
      state: "DONE",
    },
  });
  f.emit({
    event: "step_update",
    step_update: {
      conversation_id: "session",
      step_type: "agent_response",
      step_index: 3,
      state: "ACTIVE",
    },
  });
  assert.equal(f.child.killed, true);
  assert.equal(f.frames.find((v) => v.id === 3).error.code, -32603);
  f.input.end();
});

test("error classification distinguishes quota, rate limit, auth expiry and generic errors without leaking details", () => {
  const cases = [
    [
      "You have exhausted your capacity on this model. Quota resets in 2h (/secret/path)",
      -32603,
      "Antigravity quota limit reached",
      { errorKind: "quota_exhausted" },
    ],
    [
      "HTTP 429 RESOURCE_EXHAUSTED: rate limit exceeded for /secret/path",
      -32603,
      "Antigravity rate limit reached",
      undefined,
    ],
    [
      "UNAUTHENTICATED: HTTP 401 token expired at /secret/path",
      -32000,
      "Authentication required: Antigravity sign-in expired",
      undefined,
    ],
    [
      "Unexpected internal error touching /secret/path",
      -32603,
      "Antigravity did not complete this benchmark turn",
      undefined,
    ],
  ];
  for (const [detail, code, message, data] of cases) {
    const f = fixture();
    f.init();
    f.prompt();
    f.emit({
      event: "result",
      result: {
        status: "ERROR",
        conversation_id: "session",
        num_turns: 1,
        error: detail,
      },
    });
    const reply = f.frames.find((v) => v.id === 3);
    assert.equal(reply.error.code, code, detail);
    assert.equal(reply.error.message, message, detail);
    assert.deepEqual(reply.error.data, data, detail);
    assert(!JSON.stringify(reply).includes("/secret/path"));
    f.input.end();
  }
});

test("text profile fails closed on foreign conversations, unexpected step types, and preserves pre-init auth/quota errors", () => {
  const foreign = fixture({
    argv: [
      "--profile",
      "text",
      "--model",
      "test-google-model",
      "--effort",
      "high",
    ],
    expectedAgent: "flock-benchmark-text",
    expectedSettings: {
      useG1Credits: false,
      toolPermission: "request-review",
      disableSlashCommands: true,
    },
  });
  foreign.init();
  foreign.prompt();
  foreign.emit({
    event: "step_update",
    step_update: {
      conversation_id: "subagent-conv",
      step_type: "agent_response",
      step_index: 1,
      state: "DONE",
    },
  });
  assert.equal(foreign.child.killed, true);
  assert.equal(foreign.frames.find((v) => v.id === 3).error.code, -32603);
  foreign.input.end();

  const unexpected = fixture({
    argv: [
      "--profile",
      "text",
      "--model",
      "test-google-model",
      "--effort",
      "high",
    ],
    expectedAgent: "flock-benchmark-text",
    expectedSettings: {
      useG1Credits: false,
      toolPermission: "request-review",
      disableSlashCommands: true,
    },
  });
  unexpected.init();
  unexpected.prompt();
  unexpected.emit({
    event: "step_update",
    step_update: {
      conversation_id: "session",
      step_type: "subagent",
      step_index: 1,
      state: "ACTIVE",
    },
  });
  assert.equal(unexpected.child.killed, true);
  assert.equal(unexpected.frames.find((v) => v.id === 3).error.code, -32603);
  unexpected.input.end();

  const authFail = fixture();
  authFail.emit({
    event: "result",
    result: {
      status: "ERROR",
      num_turns: 0,
      error: "UNAUTHENTICATED: HTTP 401 token expired",
    },
  });
  assert.equal(authFail.frames.find((v) => v.id === 2).error.code, -32000);
  authFail.input.end();
});
