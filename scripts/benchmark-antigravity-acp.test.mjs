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

function repositoryResult(calls, patch = {}) {
  const f = openedTurn(false);
  for (const [step_index, state, tool_name = "run_command"] of calls) {
    f.emit({
      event: "step_update",
      step_update: {
        conversation_id: "session",
        step_type: "tool",
        step_index,
        state,
        tool_name,
      },
    });
  }
  f.emit({
    event: "result",
    result: {
      status: "SUCCESS",
      conversation_id: "session",
      num_turns: 1,
      response: "answer",
      usage,
      ...patch,
    },
  });
  f.input.end();
  return f.frames;
}

const resumedCommands = [
  [4, "ACTIVE"],
  [4, "DONE"],
  [6, "ACTIVE"],
  [6, "DONE"],
];

test("a missing command update stays visible as failed after later commands and a successful turn", () => {
  const frames = repositoryResult([[2, "ACTIVE"], ...resumedCommands]);
  assert.equal(frames.at(-1).result?.stopReason, "end_turn");
  assert.equal(frames.at(-1).result.usage.totalTokens, usage.total_tokens);
  assert.equal(frames.at(-2).params.update.content.text, "answer");
  assert.deepEqual(frames.at(-3).params.update, {
    sessionUpdate: "tool_call_update",
    toolCallId: "2",
    title: "run_command",
    kind: "execute",
    status: "failed",
  });
});

test("reversed command indices and contradictory states cannot establish recovery", () => {
  for (const calls of [
    [
      [2, "ACTIVE"],
      ...resumedCommands.slice(2),
      ...resumedCommands.slice(0, 2),
    ],
    [[2, "ACTIVE"], [4, "ACTIVE"], [4, "ERROR"], ...resumedCommands.slice(1)],
    [[2, "DONE"], [2, "ACTIVE"], ...resumedCommands],
  ]) {
    const frames = repositoryResult(calls);
    assert.match(frames.at(-1).error.message, /could not finish/);
    assert(!frames.some((x) => x.params?.update.content));
  }
});

test("parallel, trailing, unknown and failed calls cannot establish command recovery", () => {
  for (const calls of [
    [
      [2, "ACTIVE"],
      [3, "ACTIVE"],
      [3, "DONE"],
    ],
    [
      [2, "ACTIVE"],
      [4, "DONE"],
      [6, "DONE"],
    ],
    [[1, "ACTIVE"], [2, "ACTIVE"], ...resumedCommands],
    [...resumedCommands, [8, "ACTIVE"]],
    [[2, "ACTIVE", "unknown"], ...resumedCommands],
    [[2, "ACTIVE", "write_file"], ...resumedCommands],
    [
      [2, "ACTIVE"],
      [4, "ERROR"],
      [6, "DONE"],
    ],
    [
      [2, "ACTIVE"],
      [4, "ACTIVE"],
      [6, "ACTIVE"],
      [4, "DONE"],
      [6, "DONE"],
    ],
  ]) {
    const frames = repositoryResult(calls);
    assert.match(frames.at(-1).error.message, /could not finish/);
    assert(!frames.some((x) => x.params?.update.content));
  }
  for (const patch of [
    { status: "ERROR" },
    { error: "interrupted" },
    { finished_reason: "cancelled" },
    { finished_reason: "CANCELLED" },
    { conversation_id: "other" },
    { usage: null },
    { response: null },
  ]) {
    const frames = repositoryResult([[2, "ACTIVE"], ...resumedCommands], patch);
    assert.equal(frames.at(-1).error.code, -32603);
    assert(!frames.some((x) => x.params?.update.content));
  }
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

function openedTurn(text) {
  const f = fixture(
    text
      ? {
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
        }
      : {},
  );
  f.init();
  f.prompt();
  return f;
}

const safety =
  "agent executor error: generating and executing: A response attempt was blocked by content safety filters";
const outputCap =
  "agent executor error: generating and executing: A response attempt was discarded because its combined reasoning and output exceeded the output token limit";
const exhausted = "\nOutput retries exhausted after 4 attempts";
const usage = {
  input_tokens: 200,
  output_tokens: 150,
  total_tokens: 350,
  cache_read_tokens: 300,
  thinking_tokens: 50,
};

function retryEvents(f, count, start = 0) {
  for (let i = 0; i < count; i++) {
    for (const [step_type, state, offset] of [
      ["agent_response", "ERROR", 1],
      ["error_message", "DONE", 2],
    ]) {
      f.emit({
        event: "step_update",
        step_update: {
          conversation_id: "session",
          step_index: start + i * 2 + offset,
          step_type,
          state,
        },
      });
    }
  }
}

function failedGeneration(f, error, patch = {}) {
  f.emit({
    event: "result",
    result: {
      status: "ERROR",
      conversation_id: "session",
      num_turns: 1,
      response: "",
      error,
      usage,
      finished_reason: "error",
      ...patch,
    },
  });
  return f.frames.at(-1).error;
}

test("discarded CLI generations are not answers and the terminal reason survives in both profiles", () => {
  for (const text of [true, false]) {
    for (const [detail, kind] of [
      [safety, "antigravity_content_refusal"],
      [`${safety}: SAFETY`, "antigravity_content_refusal"],
      [`${safety}: PROHIBITED_CONTENT`, "antigravity_content_refusal"],
      [`${safety}: Synthetic filter message`, "antigravity_content_refusal"],
      [outputCap, "max_tokens_truncation"],
      [`${outputCap}: Fixture detail /private/path`, "max_tokens_truncation"],
    ]) {
      const f = openedTurn(text);
      f.emit({
        event: "step_update",
        step_update: {
          conversation_id: "session",
          step_index: 0,
          step_type: "user_input",
          state: "DONE",
        },
      });
      retryEvents(f, 5);
      assert.equal(f.child.killed, false);
      const error = failedGeneration(f, detail + exhausted);
      assert.equal(error.data.errorKind, kind);
      assert.doesNotMatch(
        JSON.stringify(f.frames),
        /Synthetic filter message|Fixture detail|private\/path|PROHIBITED_CONTENT/,
      );
      const updates = f.frames
        .filter((x) => x.method === "session/update")
        .map((x) => x.params.update);
      assert.deepEqual(updates, [
        {
          sessionUpdate: "message_usage",
          usage: {
            inputTokens: 200,
            outputTokens: 150,
            totalTokens: 350,
            cachedReadTokens: 300,
            thoughtTokens: 50,
          },
        },
      ]);
      f.input.end();
    }
  }
});

test("only retries following a completed repository tool count toward exhaustion", () => {
  for (const retries of [4, 5]) {
    const f = openedTurn(false);
    for (const [step_index, step_type, state] of [
      [1, "agent_response", "DONE"],
      [2, "tool", "ACTIVE"],
      [2, "tool", "DONE"],
    ]) {
      f.emit({
        event: "step_update",
        step_update: {
          conversation_id: "session",
          step_index,
          step_type,
          state,
          tool_name: step_type === "tool" ? "run_command" : undefined,
        },
      });
    }
    retryEvents(f, retries, 2);
    const error = failedGeneration(f, `${safety}: detail${exhausted}`);
    assert.equal(
      error.data?.errorKind,
      retries === 5 ? "antigravity_content_refusal" : undefined,
    );
    f.input.end();
  }
});

test("failed and overlapping repository calls can precede a verified stop", () => {
  for (const calls of [
    [[1, "ERROR", "unavailable"]],
    [
      [1, "ACTIVE"],
      [1, "ERROR"],
    ],
    [
      [1, "ACTIVE"],
      [2, "ACTIVE"],
      [2, "DONE"],
      [1, "DONE"],
    ],
  ]) {
    for (const detail of [safety, `${safety}: detail`]) {
      const f = openedTurn(false);
      for (const [step_index, state, tool_name = "run_command"] of calls) {
        f.emit({
          event: "step_update",
          step_update: {
            conversation_id: "session",
            step_index,
            step_type: "tool",
            state,
            tool_name,
          },
        });
      }
      retryEvents(f, 5, Math.max(...calls.map(([id]) => id)));
      const error = failedGeneration(f, detail + exhausted);
      assert.equal(error.data?.errorKind, "antigravity_content_refusal");
      f.input.end();
    }
  }
});

test("bare CLI stops need no provider detail or retry evidence", () => {
  for (const [reason, kind] of [
    [safety, "antigravity_content_refusal"],
    [`${safety}: SAFETY`, "antigravity_content_refusal"],
    [outputCap, "max_tokens_truncation"],
  ]) {
    const f = openedTurn(true);
    assert.equal(failedGeneration(f, reason).data.errorKind, kind);
    f.input.end();
  }
});

test("provider details require an exact CLI reason and matching retry count", () => {
  for (const text of [true, false]) {
    for (const [count, detail, patch] of [
      [0, `${safety}: detail${exhausted}`],
      [4, `${outputCap}: detail${exhausted}`],
      [6, `${safety}: detail${exhausted}`],
      [5, `${safety}: detail`],
      [5, `${safety}:   ${exhausted}`],
      [5, `${safety}: detail\nextra line${exhausted}`],
      [5, `${safety} extra: detail${exhausted}`],
      [5, `other ${safety}: detail${exhausted}`],
      [5, `${safety}: detail${exhausted}`, { conversation_id: "other" }],
      [5, `${safety}: detail${exhausted}`, { response: "partial" }],
    ]) {
      const f = openedTurn(text);
      retryEvents(f, count);
      const error = failedGeneration(f, detail, patch);
      assert.equal(error.code, -32603);
      assert.equal(error.data?.errorKind, undefined);
      f.input.end();
    }
  }
});

test("interrupted retry sequences cannot attest a repository stop", () => {
  for (const extra of [
    { step_type: "agent_response", state: "ACTIVE" },
    { step_type: "agent_response", state: "DONE" },
    { step_type: "agent_response", state: "ERROR", step_index: 9 },
    { step_type: "agent_response", state: "ERROR", step_index: 13 },
    { step_type: "error_message", state: "DONE", conversation_id: "other" },
    { step_type: "tool", state: "DONE", tool_name: "read_file" },
    { step_type: "tool", state: "ACTIVE", tool_name: "read_file" },
  ]) {
    const f = openedTurn(false);
    retryEvents(f, 5);
    f.emit({
      event: "step_update",
      step_update: { conversation_id: "session", step_index: 11, ...extra },
    });
    const error = failedGeneration(f, `${safety}: detail${exhausted}`);
    assert.equal(error.code, -32603);
    assert.equal(error.data?.errorKind, undefined);
    f.input.end();
  }
});

test("one verified final answer after a discarded step stays a single text turn", () => {
  const f = openedTurn(true);
  retryEvents(f, 1);
  f.emit({
    event: "step_update",
    step_update: {
      conversation_id: "session",
      step_index: 3,
      step_type: "agent_response",
      state: "DONE",
    },
  });
  f.emit({
    event: "result",
    result: {
      status: "SUCCESS",
      conversation_id: "session",
      num_turns: 1,
      response: "ok",
      usage,
    },
  });
  assert.equal(f.frames.at(-1).result.stopReason, "end_turn");
  assert.equal(f.frames.at(-2).params.update.content.text, "ok");
  f.input.end();
});

test("untrusted, incomplete and ambiguous results never create a content or budget verdict", () => {
  for (const patch of [
    { conversation_id: "other", error: "quota exceeded" },
    { num_turns: 2 },
    { num_turns: 2, status: "SUCCESS", response: "ok" },
    { status: "SUCCESS", response: "" },
    { status: "CANCELLED" },
    { finished_reason: "cancelled" },
    { response: "partial" },
    { error: `unrelated /private/path ${safety}${exhausted}` },
    { error: `${safety}: /private/path${exhausted}` },
    { error: "internal error", usage: { ...usage, input_tokens: -1 } },
  ]) {
    const f = openedTurn(true);
    f.emit({
      event: "result",
      result: {
        status: "ERROR",
        conversation_id: "session",
        num_turns: 1,
        response: "",
        error: safety + exhausted,
        finished_reason: "error",
        usage,
        ...patch,
      },
    });
    const reply = f.frames.at(-1);
    assert.equal(reply.error.code, -32603);
    assert.equal(reply.error.data?.errorKind, undefined);
    assert(!JSON.stringify(f.frames).includes("/private/path"));
    if (patch.conversation_id || patch.usage || patch.num_turns)
      assert(!f.frames.some((x) => x.method === "session/update"));
    f.input.end();
  }
});

test("an unfinished or completed answer cannot become a refusal", () => {
  for (const final of ["ERROR", "DONE", "ACTIVE"]) {
    const f = openedTurn(true);
    const step = {
      conversation_id: "session",
      step_index: 1,
      step_type: "agent_response",
    };
    f.emit({
      event: "step_update",
      step_update: { ...step, state: final === "ACTIVE" ? final : "DONE" },
    });
    if (final === "ERROR")
      f.emit({
        event: "step_update",
        step_update: { ...step, state: "ERROR" },
      });
    f.emit({
      event: "result",
      result: {
        status: "ERROR",
        conversation_id: "session",
        num_turns: 1,
        response: "",
        error: safety + exhausted,
        usage,
        finished_reason: "error",
      },
    });
    assert.equal(f.frames.at(-1).error.code, -32603);
    assert.equal(f.frames.at(-1).error.data?.errorKind, undefined);
    f.input.end();
  }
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
      "Individual quota reached. Resets in 1h.",
      -32603,
      "Antigravity quota limit reached",
      { errorKind: "quota_exhausted" },
    ],
    [
      "You have exhausted your quota on this model.",
      -32603,
      "Antigravity quota limit reached",
      { errorKind: "quota_exhausted" },
    ],
    [
      "QUOTA_EXCEEDED",
      -32603,
      "Antigravity quota limit reached",
      { errorKind: "quota_exhausted" },
    ],
    [
      "HTTP 429: You exceeded your current quota",
      -32603,
      "Antigravity quota limit reached",
      { errorKind: "quota_exhausted" },
    ],
    [
      "5-hour third-party usage limit reached.",
      -32603,
      "Antigravity quota limit reached",
      { errorKind: "quota_exhausted" },
    ],
    [
      "HTTP 429: rate limit exceeded while fetching quota",
      -32603,
      "Antigravity rate limit reached",
      undefined,
    ],
    [
      "Failed to read /secret/path/quota.json",
      -32603,
      "Antigravity did not complete this benchmark turn",
      undefined,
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
