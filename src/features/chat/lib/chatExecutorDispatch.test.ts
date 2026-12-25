import { beforeEach, expect, it, vi } from "vitest";
import {
  executorSelection,
  type ApplicationExecutorRequest,
  type ExecutorDecision,
  type ExecutorHostReceipt,
} from "@/features/benchmarks/lib/executorSelection";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import { useChatSessionStore } from "../stores/chatSessionStore";
import { useChatStore } from "../stores/chatStore";
import { useProviderModelCacheStore } from "@/features/providers/stores/providerModelCacheStore";
import { resetSessionTargetCoordinatorsForTests } from "./sessionTargetCoordinator";
import {
  captureInitialChatExecutorIntent,
  prepareChatExecutorDispatch,
  selectInitialChatExecutor,
  prepareQueuedInitialChatExecutor,
  needsInitialChatExecutor,
} from "./chatExecutorDispatch";
import { dispatchPrompt } from "./sendCore";
import { QueuedMessageAlreadyAcceptedError } from "./preCommitSendRejection";

const mocks = vi.hoisted(() => ({ send: vi.fn(), prepareAccount: vi.fn() }));
vi.mock("@/shared/api/acp", async (original) => ({
  ...(await original<typeof import("@/shared/api/acp")>()),
  acpSendMessage: mocks.send,
  acpPrepareSessionAccount: mocks.prepareAccount,
}));
vi.mock("@/features/benchmarks/lib/executorSelection", () => ({
  executorSelection: { get: vi.fn(), select: vi.fn(), prepare: vi.fn() },
}));

function decision(request: ApplicationExecutorRequest): ExecutorDecision {
  return {
    request: {
      requestKey: request.requestKey,
      surface: "chat",
      contextId: request.contextId,
      prediction: {
        task: request.task,
        targetFamily: request.targetFamily,
        targetGroup: request.targetGroup,
        candidates: request.candidates,
        hardCandidateKey: request.hardCandidateId,
        minQuality: 0,
      },
      priorKeys: request.priorIds,
      modelId: null,
    },
    chosen: request.candidates[0]?.configuration ?? null,
    chosenKey: "native-key",
    source: request.hardCandidateId ? "pin" : "none",
    reason: "bound_session",
    inputHash: "input",
    artifactHash: "artifact",
    createdAt: 1,
    policyVersion: "test",
    learnedStatus: "unavailable",
    researchPrediction: null,
    learnedDispatchAllowed: false,
  };
}

function rejectedReceipt(
  requestKey: string,
  automaticAccountRouting: boolean,
  reason: NonNullable<
    ExecutorHostReceipt["rejection"]
  >["reason"] = "quota_not_accepted",
): ExecutorHostReceipt {
  return {
    start: {
      link: { decisionKey: requestKey, logicalRunId: requestKey },
      sessionId: "example-chat",
      hostRunId: "native-rejected-run",
      messageId: "native-rejected-message",
      bridgeGeneration: 1,
      providerId: "codex-acp",
      accountId: "example-account",
      startedAt: "2026-01-01T00:00:00Z",
      selection: {
        modelId: "example-model",
        modelName: null,
        effort: "xhigh",
        fast: false,
      },
    },
    finish: {
      finishedAt: "2026-01-01T00:00:01Z",
      status: "failed",
      selection: {
        modelId: "example-model",
        modelName: null,
        effort: "xhigh",
        fast: false,
      },
      changes: [],
      changesTruncated: false,
    },
    rejection: {
      reason,
      confirmedAt: "2026-01-01T00:00:02Z",
      accountId: "example-account",
      automaticAccountRouting,
    },
    attemptIndex: 0,
    previousAttempts: [],
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  resetSessionTargetCoordinatorsForTests();
  useChatSessionStore.setState({
    sessions: [
      {
        id: "example-chat",
        title: "Example",
        createdAt: "2026-01-01",
        updatedAt: "2026-01-01",
        messageCount: 1,
        accountId: "example-account",
        executionTarget: {
          harnessId: "codex-acp",
          modelProviderId: "codex-acp",
          modelId: "example-model",
          modelName: "Example model",
        },
        reasoningEffort: {
          configId: "effort",
          currentValue: "xhigh",
          options: [{ id: "xhigh", name: "Extra high" }],
        },
        desiredRunSettings: { effort: "ultra" },
        fastMode: { configId: "fast", enabled: false, kind: "boolean" },
      },
    ],
  });
  useChatStore.setState({
    messagesBySession: {},
    sessionStateById: {},
    queuedMessageBySession: {},
  });
  vi.mocked(executorSelection.get).mockResolvedValue(null);
  vi.mocked(executorSelection.select).mockImplementation(async (request) =>
    decision(request),
  );
  mocks.send.mockImplementation(async (_id, _text, options) => {
    options.onPromptDispatching();
    options.onPromptDispatched?.();
  });
  mocks.prepareAccount.mockResolvedValue(undefined);
});

it("lets the host move a chat off a spent account before the decision names one", async () => {
  // The host moves a chat whose account has no allowance left, tells the
  // renderer, and is asked again right before the prompt is dispatched.
  const hostRoutesAccount = (sessionId: string) => {
    const store = useChatSessionStore.getState();
    if (store.getSession(sessionId)?.accountId === "example-account")
      store.patchSession(sessionId, { accountId: "spare-account" });
    return "spare-account";
  };
  mocks.prepareAccount.mockImplementation(async (sessionId: string) =>
    hostRoutesAccount(sessionId),
  );
  mocks.send.mockImplementation(async (sessionId, _text, options) => {
    hostRoutesAccount(sessionId);
    options.onPromptDispatching();
    options.onPromptDispatched?.();
  });
  await dispatchPrompt("example-chat", "Example", {
    executorRequestKey: "chat:spent-account",
  });
  expect(mocks.send).toHaveBeenCalledTimes(1);
  expect(
    vi.mocked(executorSelection.select).mock.calls[0][0].candidates[0]
      ?.configuration.accountId,
  ).toBe("spare-account");
  expect(
    useChatStore.getState().messagesBySession["example-chat"]?.[0]?.role,
  ).toBe("user");
});

it("takes the account the host names even before its notice arrives", async () => {
  mocks.prepareAccount.mockResolvedValue("spare-account");
  await dispatchPrompt("example-chat", "Example", {
    executorRequestKey: "chat:named-account",
  });
  expect(
    useChatSessionStore.getState().getSession("example-chat")?.accountId,
  ).toBe("spare-account");
  expect(
    vi.mocked(executorSelection.select).mock.calls[0][0].candidates[0]
      ?.configuration.accountId,
  ).toBe("spare-account");
});

function seedAutomaticFirstTask() {
  useChatSessionStore.getState().patchSession("example-chat", {
    messageCount: 0,
    initialExecutorMode: "automatic",
  });
  const option = {
    target: {
      harnessId: "grok-acp",
      modelProviderId: "grok-acp",
      modelId: "task-model",
      modelName: "Task model",
    },
    runSettings: { effort: "low", fast: false },
  };
  useProviderModelCacheStore.setState({
    providers: new Map([
      [
        "grok-acp",
        {
          providerId: "grok-acp",
          fetchedAt: Date.now(),
          schemaVersion: 3,
          models: [
            {
              id: "task-model",
              name: "Task model",
              providerId: "grok-acp",
              efforts: [{ id: "low", name: "Low" }],
            },
          ],
        },
      ],
    ]),
  });
  useChatStore.getState().enqueueTransportReadyMessage("example-chat", {
    text: "Solve the accepted algorithm task.",
    persona: { kind: "persona", id: "accepted-role" },
    sendOptions: {
      initialExecutorIntent: {
        options: [option],
        priorIds: [],
        roleId: "accepted-role",
        rolePrompt: "Check invariants.",
        workClassId: "algorithms",
      },
    },
  });
  return useChatStore.getState().queuedMessageBySession["example-chat"][0];
}

it("routes the accepted first task and preserves learned provenance through the native dispatch join", async () => {
  const record = seedAutomaticFirstTask();
  useChatStore.setState({
    draftsBySession: { "example-chat": "A later unrelated draft" },
  });
  let saved: ExecutorDecision | undefined;
  vi.mocked(executorSelection.select).mockImplementation(async (request) => {
    saved = {
      ...decision(request),
      source: "learned",
      learnedDispatchAllowed: true,
    };
    return saved;
  });
  await Promise.all([
    prepareQueuedInitialChatExecutor("example-chat", record),
    prepareQueuedInitialChatExecutor("example-chat", record),
  ]);
  expect(executorSelection.select).toHaveBeenCalledTimes(1);
  expect(executorSelection.select).toHaveBeenCalledWith(
    expect.objectContaining({
      requestKey: record.payload.executorRequestKey,
      hardCandidateId: null,
      task: expect.objectContaining({
        prompt: record.payload.text,
        roleId: "accepted-role",
        rolePrompt: "Check invariants.",
      }),
    }),
    true,
  );
  expect(
    useChatSessionStore.getState().getSession("example-chat"),
  ).toMatchObject({
    executionTarget: { harnessId: "grok-acp", modelId: "task-model" },
    desiredRunSettings: { effort: "low", fast: false },
  });
  expect(
    useChatStore.getState().queuedMessageBySession["example-chat"][0],
  ).toBe(record);
  expect(mocks.send).not.toHaveBeenCalled();
  if (!saved) throw new Error("Missing committed selection");
  const savedRecord = {
    decision: saved,
    hostExecution: null,
    observations: [],
  };
  vi.mocked(executorSelection.get).mockImplementation(async (key) =>
    key === record.payload.executorRequestKey ? savedRecord : null,
  );
  vi.mocked(executorSelection.prepare).mockResolvedValue(saved);
  const input = {
    sessionId: "example-chat",
    requestKey: record.payload.executorRequestKey ?? "",
    prompt: record.payload.text,
    personaId: "accepted-role",
  };
  // The bridge still runs other settings than the saved decision chose. The
  // message is not held to that decision: it goes out under the next target
  // key, pinned to what the session runs now.
  vi.mocked(executorSelection.select).mockImplementation(async (request) =>
    decision(request),
  );
  await expect(prepareChatExecutorDispatch(input)).resolves.toMatchObject({
    metadata: {
      decisionKey: `${record.payload.executorRequestKey}:target:1`,
      logicalRunId: `${record.payload.executorRequestKey}:target:1`,
    },
  });
  expect(executorSelection.select).toHaveBeenLastCalledWith(
    expect.objectContaining({
      requestKey: `${record.payload.executorRequestKey}:target:1`,
      hardCandidateId: expect.stringContaining("task-model"),
    }),
    true,
  );
  // A host model/effort acknowledgement matching the saved decision runs it.
  useChatSessionStore.getState().patchSession("example-chat", {
    reasoningEffort: {
      configId: "effort",
      currentValue: "low",
      options: [{ id: "low", name: "Low" }],
    },
    fastMode: { configId: "fast", enabled: false, kind: "boolean" },
  });
  await dispatchPrompt("example-chat", record.payload.text, {
    executorRequestKey: record.payload.executorRequestKey,
    persona: { id: "accepted-role" },
    systemPrompt: "Actual workspace context, composed after the accepted role.",
  });
  expect(executorSelection.prepare).toHaveBeenCalledWith(saved.request);
  expect(saved.source).toBe("learned");
  expect(mocks.send).toHaveBeenCalledTimes(1);
  expect(mocks.send.mock.calls[0][2].promptMeta.executorSelection).toEqual({
    decisionKey: record.payload.executorRequestKey,
    logicalRunId: record.payload.executorRequestKey,
  });
});

it.each([
  "manual",
  "history",
] as const)("does not reroute an initial-looking task after %s binding", async (binding) => {
  const record = seedAutomaticFirstTask();
  useChatSessionStore
    .getState()
    .patchSession(
      "example-chat",
      binding === "manual"
        ? { initialExecutorMode: "manual" }
        : { messageCount: 1 },
    );
  expect(needsInitialChatExecutor("example-chat", record)).toBe(false);
  await prepareQueuedInitialChatExecutor("example-chat", record);
  expect(executorSelection.select).not.toHaveBeenCalled();
  expect(
    useChatSessionStore.getState().getSession("example-chat")?.executionTarget
      ?.modelId,
  ).toBe("example-model");
});

it("keeps the edited queue head and the current model when an older selection resolves", async () => {
  const record = seedAutomaticFirstTask();
  let resolve!: () => void;
  vi.mocked(executorSelection.select).mockImplementation(
    (request) =>
      new Promise((done) => {
        resolve = () => done({ ...decision(request), source: "prior" });
      }),
  );
  const pending = prepareQueuedInitialChatExecutor("example-chat", record);
  await Promise.resolve();
  useChatStore.getState().updateQueuedMessage("example-chat", record.recordId, {
    ...record.payload,
    text: "Explicitly edited task",
  });
  resolve();
  await expect(pending).rejects.toThrow();
  expect(
    useChatStore.getState().queuedMessageBySession["example-chat"][0].payload
      .text,
  ).toBe("Explicitly edited task");
  expect(
    useChatSessionStore.getState().getSession("example-chat")?.executionTarget
      ?.modelId,
  ).toBe("example-model");
  expect(mocks.send).not.toHaveBeenCalled();
});

it("chooses an agent for the next message although the choice for a stopped one failed", async () => {
  const first = seedAutomaticFirstTask();
  useChatStore.getState().enqueueTransportReadyMessage("example-chat", {
    ...first.payload,
    executorRequestKey: undefined,
  });
  let answer!: () => void;
  vi.mocked(executorSelection.select)
    .mockImplementation(async (request) => ({
      ...decision(request),
      source: "prior",
    }))
    .mockImplementationOnce(
      (request) =>
        new Promise((done) => {
          answer = () => done({ ...decision(request), source: "prior" });
        }),
    );
  const stopped = prepareQueuedInitialChatExecutor("example-chat", first);
  await Promise.resolve();
  useChatStore.getState().stopQueuedMessage("example-chat", first.recordId);
  const [next] = useChatStore.getState().queuedMessageBySession["example-chat"];
  const following = prepareQueuedInitialChatExecutor("example-chat", next);
  answer();

  await expect(stopped).rejects.toThrow();
  await expect(following).resolves.toBeUndefined();
  expect(needsInitialChatExecutor("example-chat", next)).toBe(false);
});

it.each([
  false,
  true,
])("replays native-shaped initial decisions after marker loss (proven quota withdrawal: %s)", async (quotaWithdrawal) => {
  const record = seedAutomaticFirstTask();
  let saved: ExecutorDecision | undefined;
  vi.mocked(executorSelection.select).mockImplementation(async (request) => {
    saved = {
      ...decision(request),
      source: "learned",
      learnedDispatchAllowed: true,
    };
    return saved;
  });
  await prepareQueuedInitialChatExecutor("example-chat", record);
  if (!saved) throw new Error("Missing initial decision");
  const task = saved.request.prediction.task;
  // Exact Rust PublicTask field order and null-default TaskFacets shape.
  saved.request.prediction.task = {
    workClassId: task.workClassId,
    prompt: task.prompt,
    fixtures: task.fixtures,
    facets: {
      language: null,
      domain: null,
      difficulty: null,
      inputBytes: task.facets.inputBytes,
      outputFormat: null,
    },
    roleId: task.roleId,
    rolePrompt: task.rolePrompt,
    permissions: task.permissions,
    executionProfile: task.executionProfile,
    limits: task.limits,
    entry: null,
  };
  const receipt = quotaWithdrawal
    ? rejectedReceipt(record.payload.executorRequestKey ?? "", true)
    : null;
  if (receipt) {
    receipt.start.providerId = "grok-acp";
    receipt.start.selection = {
      modelId: "task-model",
      modelName: "Task model",
      effort: "low",
      fast: false,
    };
    if (receipt.finish) receipt.finish.selection = receipt.start.selection;
  }
  vi.mocked(executorSelection.get).mockResolvedValue({
    decision: saved,
    hostExecution: receipt,
    observations: [],
  });
  vi.mocked(executorSelection.prepare).mockResolvedValue(saved);
  useChatSessionStore
    .getState()
    .patchSession("example-chat", { initialExecutorRequestKey: undefined });
  await prepareQueuedInitialChatExecutor("example-chat", record);
  expect(executorSelection.select).toHaveBeenCalledTimes(1);
  expect(executorSelection.prepare).toHaveBeenCalledWith(saved.request);
  expect(
    useChatSessionStore.getState().getSession("example-chat")
      ?.initialExecutorRequestKey,
  ).toBe(record.payload.executorRequestKey);
  expect(mocks.send).not.toHaveBeenCalled();
});

it("does not dispatch or commit a user turn after an initial certificate is revoked", async () => {
  const record = seedAutomaticFirstTask();
  let saved: ExecutorDecision | undefined;
  vi.mocked(executorSelection.select).mockImplementation(async (request) => {
    saved = {
      ...decision(request),
      source: "learned",
      learnedDispatchAllowed: true,
    };
    return saved;
  });
  await prepareQueuedInitialChatExecutor("example-chat", record);
  if (!saved) throw new Error("Missing committed selection");
  useChatSessionStore.getState().patchSession("example-chat", {
    reasoningEffort: {
      configId: "effort",
      currentValue: "low",
      options: [{ id: "low", name: "Low" }],
    },
    fastMode: { configId: "fast", enabled: false, kind: "boolean" },
  });
  vi.mocked(executorSelection.get).mockResolvedValue({
    decision: saved,
    hostExecution: null,
    observations: [],
  });
  vi.mocked(executorSelection.prepare).mockRejectedValue(
    new Error("Certificate revoked"),
  );
  await expect(
    dispatchPrompt("example-chat", record.payload.text, {
      executorRequestKey: record.payload.executorRequestKey,
      persona: { id: "accepted-role" },
    }),
  ).rejects.toThrow("Certificate revoked");
  expect(mocks.send).not.toHaveBeenCalled();
  expect(
    (useChatStore.getState().messagesBySession["example-chat"] ?? []).filter(
      (message) => message.role === "user",
    ),
  ).toHaveLength(0);
  expect(
    useChatStore.getState().queuedMessageBySession["example-chat"][0],
  ).toBe(record);
});

it("resolves a certified advertised effort choice into the initial chat target", async () => {
  vi.mocked(executorSelection.select).mockImplementationOnce(
    async (request) => {
      const candidate = request.candidates.find(
        (row) =>
          row.configuration.effort === "low" &&
          row.configuration.fastMode === false,
      );
      if (!candidate) throw new Error("Advertised low effort is missing");
      expect(request.priorIds).not.toContain(candidate.configuration.id);
      return {
        ...decision(request),
        chosen: candidate.configuration,
        source: "learned",
      };
    },
  );
  const selected = await selectInitialChatExecutor({
    contextId: "new-example-chat",
    prompt: "Inspect the example parser.",
    persona: {
      id: "example-agent",
      displayName: "Example",
      systemPrompt: "Inspect source.",
      isBuiltin: false,
      writable: true,
      modelRanking: JSON.stringify({
        version: 1,
        entries: [
          {
            platform: "codex-acp",
            modelId: "example-model",
            label: "Example",
            effort: "high",
          },
        ],
      }),
    },
    context: {
      providers: [{ id: "codex-acp" }],
      rateLimits: [],
      getModelsForHarness: () => [
        {
          id: "example-model",
          providerId: "codex-acp",
          efforts: [{ id: "high" }, { id: "low" }],
          supportsFast: true,
        },
      ],
    },
  });
  expect(selected).toMatchObject({
    target: { harnessId: "codex-acp", modelId: "example-model" },
    runSettings: { effort: "low", fast: false },
  });
});

it("prepares the actual accepted prompt before dispatch and forwards a durable native receipt join", async () => {
  await dispatchPrompt("example-chat", "Inspect the attached example.", {
    executorRequestKey: "chat:accepted-example",
    persona: { id: "example-role" },
    systemPrompt: "Actual role and workspace context.",
    assistantPrompt: "Use the supplied skill.",
    attachments: [
      {
        id: "file",
        kind: "file",
        name: "example.txt",
        path: "E:/Example/example.txt",
      },
    ],
  });
  expect(executorSelection.select).toHaveBeenCalledWith(
    expect.objectContaining({
      requestKey: "chat:accepted-example",
      hardCandidateId: expect.any(String),
      modelId: null,
      task: expect.objectContaining({
        roleId: "example-role",
        rolePrompt: "Actual role and workspace context.",
        executionProfile: "interactive_acp",
      }),
    }),
    true,
  );
  const request = vi.mocked(executorSelection.select).mock.calls[0][0];
  expect(request.task.prompt).toContain("Use the supplied skill.");
  expect(request.task.prompt).toContain('"E:/Example/example.txt"');
  expect(request.task.fixtures).toEqual([]);
  expect(request.task.entry?.conversationPrefix).toContain(
    '"reportedMessageCount":1',
  );
  expect(request.candidates[0].configuration).toMatchObject({
    providerId: "codex-acp",
    modelId: "example-model",
    accountId: "example-account",
    effort: "xhigh",
    fastMode: false,
  });
  expect(
    vi.mocked(executorSelection.select).mock.invocationCallOrder[0],
  ).toBeLessThan(mocks.send.mock.invocationCallOrder[0]);
  expect(mocks.send).toHaveBeenCalledWith(
    "example-chat",
    expect.any(String),
    expect.objectContaining({
      promptMeta: expect.objectContaining({
        executorSelection: {
          decisionKey: "chat:accepted-example",
          logicalRunId: "chat:accepted-example",
        },
      }),
    }),
  );
});

it("records the agent's work class so a certified class selector can answer", async () => {
  useAgentStore.setState({
    personas: [
      {
        id: "example-debugger",
        displayName: "Example debugger",
        systemPrompt: "Find the cause.",
        modelRanking: "debug",
        isBuiltin: false,
        writable: true,
        createdAt: "2026-01-01",
        updatedAt: "2026-01-01",
      },
    ],
  });
  await dispatchPrompt("example-chat", "Why does the example fail?", {
    executorRequestKey: "chat:class-example",
    persona: { id: "example-debugger" },
  });
  expect(
    vi.mocked(executorSelection.select).mock.calls[0][0].task.workClassId,
  ).toBe("debug");
});

it("does not commit or call ACP when preparation fails, and reuses the accepted identity", async () => {
  vi.mocked(executorSelection.select).mockRejectedValueOnce(
    new Error("decision store unavailable"),
  );
  const options = { executorRequestKey: "chat:retry-example" };
  await expect(
    dispatchPrompt("example-chat", "Do the example.", options),
  ).rejects.toThrow("decision store unavailable");
  expect(mocks.send).not.toHaveBeenCalled();
  expect(
    useChatStore.getState().messagesBySession["example-chat"] ?? [],
  ).toEqual([]);
  await dispatchPrompt("example-chat", "Do the example.", options);
  expect(
    vi
      .mocked(executorSelection.select)
      .mock.calls.map(([request]) => request.requestKey),
  ).toEqual(["chat:retry-example", "chat:retry-example"]);
});

it("reuses the original immutable preparation when only live history and composed context change", async () => {
  const input = {
    sessionId: "example-chat",
    requestKey: "chat:prepared-retry",
    prompt: "Accepted example",
    systemPrompt: "Original accepted context",
  };
  await prepareChatExecutorDispatch(input);
  const saved = decision(vi.mocked(executorSelection.select).mock.calls[0][0]);
  vi.mocked(executorSelection.get).mockResolvedValue({
    decision: saved,
    hostExecution: null,
    observations: [],
  });
  vi.mocked(executorSelection.prepare).mockResolvedValue(saved);
  useChatStore.getState().addMessage("example-chat", {
    id: "history",
    role: "assistant",
    created: 2,
    content: [{ type: "text", text: "Later visible history" }],
    metadata: { userVisible: true, agentVisible: true },
  });
  await prepareChatExecutorDispatch({
    ...input,
    systemPrompt: "Newly loaded context",
  });
  expect(executorSelection.select).toHaveBeenCalledOnce();
  expect(executorSelection.prepare).toHaveBeenCalledWith(saved.request);
  expect(saved.request.prediction.task.rolePrompt).toBe(
    "Original accepted context",
  );
  expect(saved.request.prediction.task.entry?.conversationPrefix).not.toContain(
    "Later visible history",
  );
});

it("sends a message prepared for a spent account under the account the chat runs now", async () => {
  const input = {
    sessionId: "example-chat",
    requestKey: "chat:prepared-account",
    prompt: "Accepted example",
  };
  await prepareChatExecutorDispatch(input);
  const saved = decision(vi.mocked(executorSelection.select).mock.calls[0][0]);
  vi.mocked(executorSelection.get).mockImplementation(async (key) =>
    key === input.requestKey
      ? { decision: saved, hostExecution: null, observations: [] }
      : null,
  );
  useChatSessionStore
    .getState()
    .patchSession("example-chat", { accountId: "new-account" });
  await dispatchPrompt("example-chat", input.prompt, {
    executorRequestKey: input.requestKey,
  });
  expect(executorSelection.select).toHaveBeenLastCalledWith(
    expect.objectContaining({
      requestKey: "chat:prepared-account:target:1",
      candidates: [
        expect.objectContaining({
          configuration: expect.objectContaining({ accountId: "new-account" }),
        }),
      ],
    }),
    true,
  );
  expect(mocks.send).toHaveBeenCalledTimes(1);
  expect(mocks.send.mock.calls[0][2].promptMeta.executorSelection).toEqual({
    decisionKey: "chat:prepared-account:target:1",
    logicalRunId: "chat:prepared-account:target:1",
  });
});

it("sends a message prepared for another provider to the provider the chat was switched to", async () => {
  const input = {
    sessionId: "example-chat",
    requestKey: "chat:switched-provider",
    prompt: "Accepted example",
  };
  await prepareChatExecutorDispatch(input);
  const spent = decision(vi.mocked(executorSelection.select).mock.calls[0][0]);
  // The operator moved the chat to another provider and model after the
  // first provider ran out; the message never ran anywhere.
  useChatSessionStore.getState().replaceSessionExecutionTarget("example-chat", {
    harnessId: "claude-acp",
    modelProviderId: "claude-acp",
    modelId: "other-model",
    modelName: "Other model",
  });
  vi.mocked(executorSelection.get).mockImplementation(async (key) =>
    key === input.requestKey
      ? { decision: spent, hostExecution: null, observations: [] }
      : null,
  );
  await dispatchPrompt("example-chat", input.prompt, {
    executorRequestKey: input.requestKey,
  });
  expect(mocks.send).toHaveBeenCalledTimes(1);
  expect(mocks.send.mock.calls[0][2].promptMeta.executorSelection).toEqual({
    decisionKey: "chat:switched-provider:target:1",
    logicalRunId: "chat:switched-provider:target:1",
  });
  expect(executorSelection.select).toHaveBeenLastCalledWith(
    expect.objectContaining({
      requestKey: "chat:switched-provider:target:1",
      hardCandidateId: expect.stringContaining("claude-acp"),
    }),
    true,
  );
});

it("finds the target a crashed dispatch ran under instead of sending the message again", async () => {
  const input = {
    sessionId: "example-chat",
    requestKey: "chat:retargeted",
    prompt: "Accepted example",
  };
  await prepareChatExecutorDispatch(input);
  const first = decision(vi.mocked(executorSelection.select).mock.calls[0][0]);
  useChatSessionStore
    .getState()
    .patchSession("example-chat", { accountId: "new-account" });
  vi.mocked(executorSelection.get).mockImplementation(async (key) => {
    if (key === input.requestKey)
      return { decision: first, hostExecution: null, observations: [] };
    if (key === `${input.requestKey}:target:1`)
      return {
        hostExecution: { start: {}, finish: { status: "completed" } },
        observations: [],
      } as never;
    return null;
  });
  await expect(
    dispatchPrompt("example-chat", input.prompt, {
      executorRequestKey: input.requestKey,
    }),
  ).rejects.toBeInstanceOf(QueuedMessageAlreadyAcceptedError);
  expect(mocks.send).not.toHaveBeenCalled();
});

it("refuses a restored or unknown-outcome dispatch when the host already recorded execution", async () => {
  vi.mocked(executorSelection.get).mockResolvedValue({
    hostExecution: { start: {}, finish: { status: "completed" } },
    observations: [],
  } as never);
  await expect(
    dispatchPrompt("example-chat", "Do not duplicate.", {
      executorRequestKey: "chat:already-started",
    }),
  ).rejects.toBeInstanceOf(QueuedMessageAlreadyAcceptedError);
  expect(executorSelection.select).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
  expect(
    useChatStore.getState().messagesBySession["example-chat"] ?? [],
  ).toEqual([]);
});

it.each([
  ["quota_not_accepted", false],
  ["quota_not_accepted", true],
  ["rate_limit_not_accepted", false],
  ["outage_not_accepted", false],
] as const)("retries a host-proven withdrawal with immutable decision identity (%s, automatic routing: %s)", async (reason, automatic) => {
  const input = {
    sessionId: "example-chat",
    requestKey: "chat:withdrawn-retry",
    prompt: "Accepted example",
  };
  await prepareChatExecutorDispatch(input);
  const saved = decision(vi.mocked(executorSelection.select).mock.calls[0][0]);
  vi.mocked(executorSelection.get).mockResolvedValue({
    decision: saved,
    hostExecution: rejectedReceipt(input.requestKey, automatic, reason),
    observations: [],
  });
  vi.mocked(executorSelection.prepare).mockResolvedValue(saved);
  if (automatic)
    useChatSessionStore
      .getState()
      .patchSession("example-chat", { accountId: "native-routed-account" });
  await dispatchPrompt("example-chat", input.prompt, {
    executorRequestKey: input.requestKey,
  });
  expect(executorSelection.select).toHaveBeenCalledOnce();
  expect(executorSelection.prepare).toHaveBeenCalledWith(saved.request);
  expect(saved.chosen?.accountId).toBe("example-account");
  expect(mocks.send).toHaveBeenCalledOnce();
  expect(mocks.send.mock.calls[0][2].promptMeta.executorSelection).toEqual({
    decisionKey: input.requestKey,
    logicalRunId: input.requestKey,
  });
});

it("retries a withdrawal of a chat on a CLI sign-in, whose attempt names no account", async () => {
  useChatSessionStore
    .getState()
    .patchSession("example-chat", { accountId: undefined });
  const input = {
    sessionId: "example-chat",
    requestKey: "chat:cli-sign-in-retry",
    prompt: "Accepted example",
  };
  await prepareChatExecutorDispatch(input);
  const saved = decision(vi.mocked(executorSelection.select).mock.calls[0][0]);
  const receipt = rejectedReceipt(
    input.requestKey,
    false,
    "outage_not_accepted",
  );
  receipt.start.accountId = null;
  if (receipt.rejection) receipt.rejection.accountId = "cli-login-kimi-acp";
  vi.mocked(executorSelection.get).mockResolvedValue({
    decision: saved,
    hostExecution: receipt,
    observations: [],
  });
  vi.mocked(executorSelection.prepare).mockResolvedValue(saved);
  await dispatchPrompt("example-chat", input.prompt, {
    executorRequestKey: input.requestKey,
  });
  expect(mocks.send).toHaveBeenCalledOnce();
});

it.each([
  "unknown",
  "ordinary-failure",
  "wrong-account",
  "wrong-session",
  "wrong-task",
  "manual-account",
  "changed-model",
  "changed-settings",
  "observed",
] as const)("refuses a prepared retry with %s evidence before ACP", async (change) => {
  const input = {
    sessionId: "example-chat",
    requestKey: "chat:unsafe-retry",
    prompt: "Accepted example",
  };
  await prepareChatExecutorDispatch(input);
  const saved = decision(vi.mocked(executorSelection.select).mock.calls[0][0]);
  const receipt = rejectedReceipt(
    input.requestKey,
    change !== "manual-account",
  );
  if (change === "unknown") receipt.finish = null;
  if (change === "ordinary-failure") receipt.rejection = null;
  if (change === "wrong-account" && receipt.rejection)
    receipt.rejection.accountId = "other-account";
  if (change === "wrong-session") receipt.start.sessionId = "other-chat";
  if (change === "wrong-task") receipt.start.link.logicalRunId = "other-task";
  if (change === "manual-account")
    useChatSessionStore
      .getState()
      .patchSession("example-chat", { accountId: "manual-new-account" });
  if (change === "changed-model")
    useChatSessionStore
      .getState()
      .replaceSessionExecutionTarget("example-chat", {
        harnessId: "codex-acp",
        modelProviderId: "codex-acp",
        modelId: "other-model",
        modelName: "Other model",
      });
  if (change === "changed-settings")
    useChatSessionStore.getState().patchSession("example-chat", {
      fastMode: { configId: "fast", enabled: true, kind: "boolean" },
    });
  vi.mocked(executorSelection.get).mockResolvedValue({
    decision: saved,
    hostExecution: receipt,
    observations:
      change === "observed"
        ? [
            {
              createdAt: 1,
              matchesSelected: null,
              observation: {
                phase: "started",
                sessionId: "example-chat",
                runId: input.requestKey,
                configuration: null,
                outcome: null,
                reason: null,
              },
            },
          ]
        : [],
  });
  await expect(
    dispatchPrompt("example-chat", input.prompt, {
      executorRequestKey: input.requestKey,
    }),
  ).rejects.toThrow();
  expect(executorSelection.prepare).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});

it("rejects native substitution of a bound manual target and catches configuration changes before commit", async () => {
  vi.mocked(executorSelection.select).mockImplementationOnce(
    async (request) => ({ ...decision(request), source: "prior" }),
  );
  await expect(
    prepareChatExecutorDispatch({
      sessionId: "example-chat",
      requestKey: "chat:pin",
      prompt: "Example",
    }),
  ).rejects.toThrow("preserve the prepared chat target");
  const prepared = await prepareChatExecutorDispatch({
    sessionId: "example-chat",
    requestKey: "chat:race",
    prompt: "Example",
  });
  useChatSessionStore
    .getState()
    .patchSession("example-chat", { accountId: "changed-account" });
  expect(prepared.assertCurrent).toThrow("superseded");
});

it("keeps an existing wave receipt link without creating a second chat decision", async () => {
  await dispatchPrompt("example-chat", "Existing wave task.", {
    acpPromptMetadata: {
      executorSelection: {
        decisionKey: "wave:example:step:0",
        logicalRunId: "wave-run",
      },
    },
  });
  expect(executorSelection.select).not.toHaveBeenCalled();
  expect(executorSelection.get).not.toHaveBeenCalled();
  expect(mocks.send).toHaveBeenCalledWith(
    "example-chat",
    expect.any(String),
    expect.objectContaining({
      promptMeta: expect.objectContaining({
        executorSelection: {
          decisionKey: "wave:example:step:0",
          logicalRunId: "wave-run",
        },
      }),
    }),
  );
});

it("gives accepted edits a new decision identity without changing queue position or later payloads", () => {
  const chat = useChatStore.getState();
  chat.enqueueTransportReadyMessage("example-chat", {
    text: "Original",
    persona: { kind: "inherit" },
  });
  chat.enqueueTransportReadyMessage("example-chat", {
    text: "Later",
    persona: { kind: "none" },
  });
  const [head, later] =
    useChatStore.getState().queuedMessageBySession["example-chat"];
  expect(head.payload.executorRequestKey).toMatch(/^chat:/);
  chat.updateQueuedMessage("example-chat", head.recordId, {
    ...head.payload,
    text: "Edited",
    persona: { kind: "none" },
  });
  const [edited, untouched] =
    useChatStore.getState().queuedMessageBySession["example-chat"];
  expect(edited.recordId).toBe(head.recordId);
  expect(edited.payload.executorRequestKey).not.toBe(
    head.payload.executorRequestKey,
  );
  expect(untouched).toBe(later);
});

it("preserves the accepted decision identity when a failed dispatch only reveals the queued composer text", () => {
  const chat = useChatStore.getState();
  chat.enqueueTransportReadyMessage("example-chat", {
    text: "Retry the accepted task",
    persona: { kind: "inherit" },
    showInComposer: false,
  });
  const head =
    useChatStore.getState().queuedMessageBySession["example-chat"][0];
  chat.updateQueuedMessage("example-chat", head.recordId, {
    ...head.payload,
    showInComposer: true,
  });
  const revealed =
    useChatStore.getState().queuedMessageBySession["example-chat"][0];
  expect(revealed.payload.executorRequestKey).toBe(
    head.payload.executorRequestKey,
  );
});

it("captures the full automatic inventory independently of the saved fallback order", () => {
  const current = {
    target: {
      harnessId: "codex-acp",
      modelProviderId: "codex-acp",
      modelId: "fictional-0",
      modelName: "Fictional model 0",
    },
    runSettings: { effort: "high", fast: false },
  };
  const intent = captureInitialChatExecutorIntent({
    current,
    context: {
      providers: [{ id: "codex-acp" }],
      getModelsForHarness: () =>
        Array.from({ length: 40 }, (_, index) => ({
          id: `fictional-${index}`,
          efforts: [{ id: "low" }, { id: "high" }],
          supportsFast: true,
        })),
      rateLimits: [],
    },
  });
  expect(intent.priorIds).toHaveLength(1);
  expect(intent.options[0]).toEqual(current);
  expect(
    intent.options.some(
      (option) =>
        option.target.modelId === "fictional-39" &&
        option.runSettings?.effort === "low" &&
        option.runSettings?.fast === true,
    ),
  ).toBe(true);
});
