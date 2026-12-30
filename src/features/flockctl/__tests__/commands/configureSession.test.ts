import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  acpGetSessionInfo: vi.fn(),
  acpPrepareSession: vi.fn(),
  acpApplySessionRunSettings: vi.fn(),
  setComputerUse: vi.fn(),
}));

vi.mock("@/shared/api/acp", () => ({
  acpGetSessionInfo: (...args: unknown[]) => mocks.acpGetSessionInfo(...args),
  acpListSessionsPage: vi.fn().mockResolvedValue({ sessions: [] }),
  acpPrepareSession: (...args: unknown[]) => mocks.acpPrepareSession(...args),
  acpApplySessionRunSettings: (...args: unknown[]) =>
    mocks.acpApplySessionRunSettings(...args),
}));

vi.mock("@/shared/api/acpApi", () => ({
  setComputerUse: (...args: unknown[]) => mocks.setComputerUse(...args),
}));

vi.mock("@/shared/api/pathResolver", () => ({
  resolvePath: async ({ parts }: { parts: string[] }) => ({
    path: parts.join("/"),
  }),
}));

import {
  claimSessionPrompt,
  releaseSessionPrompt,
} from "@/features/chat/lib/sessionPromptOwnership";
import {
  acquireSessionDispatchTarget,
  getSessionTargetSelection,
  resetSessionTargetCoordinatorsForTests,
  transitionSessionTarget,
} from "@/features/chat/lib/sessionTargetCoordinator";
import { beginModelSelectionIntent } from "@/features/chat/model-selection/modelSelectionIntent";
import {
  type ChatSession,
  useChatSessionStore,
} from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import type { ModelOption } from "@/features/chat/types";
import { dispatchCommand } from "@/features/flockctl/commands/registry";
import { useProviderModelCacheStore } from "@/features/providers/stores/providerModelCacheStore";

const SESSION_ID = "session-1";
const HARNESS_ID = "claude-acp";
const EFFORTS = ["low", "high", "xhigh"].map((id) => ({ id, name: id }));

function row(id: string, name: string, extra: Partial<ModelOption> = {}) {
  return {
    id,
    name,
    providerId: HARNESS_ID,
    efforts: EFFORTS,
    supportsFast: true,
    ...extra,
  } satisfies ModelOption;
}

const ROWS: ModelOption[] = [
  row("claude-opus-5-6", "Opus 5.6"),
  row("opus[1m]", "Opus 5.6", { aliasOf: "claude-opus-5-6" }),
  row("opus", "Opus 5.6", { aliasOf: "opus[1m]" }),
  row("default", "Opus 5.6"),
  row("claude-sonnet-5-6", "Sonnet 5.6"),
  row("sonnet", "Sonnet 5.6", { aliasOf: "claude-sonnet-5-6" }),
  row("claude-fable-5-2[1m]", "Fable 5.2", { opensOnModel: true }),
  row("fable", "Fable 5.2", { aliasOf: "claude-fable-5-2[1m]" }),
  row("claude-haiku-5-5", "Haiku 5.5", { accountId: "second-account" }),
];

function target(modelId: string, modelName = modelId) {
  return {
    harnessId: HARNESS_ID,
    modelProviderId: HARNESS_ID,
    modelId,
    modelName,
  };
}

function effortMenu(currentValue: string) {
  return { configId: "effort", currentValue, options: EFFORTS };
}

function seedSession(modelId: string, overrides: Partial<ChatSession> = {}) {
  const session: ChatSession = {
    id: SESSION_ID,
    title: "Chat",
    workingDir: "C:/work",
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    messageCount: 0,
    executionTarget: target(modelId),
    executionTargetSource: "ui",
    ...overrides,
  };
  useChatSessionStore.setState({
    sessions: [session],
    activeWorkspaceBySession: {},
  });
}

function live(): ChatSession {
  const session = useChatSessionStore.getState().getSession(SESSION_ID);
  if (!session) throw new Error("session missing");
  return session;
}

/** The part of a chat a refused or failed switch must leave as it was. */
function selectionState() {
  const session = live();
  return {
    modelId: session.executionTarget?.modelId,
    desiredRunSettings: session.desiredRunSettings,
    ultracodeArmed: session.ultracodeArmed,
    reasoningEffort: session.reasoningEffort,
    fastMode: session.fastMode,
    nativeAgent: session.nativeAgent,
  };
}

function configure(args: Record<string, unknown>) {
  return dispatchCommand(
    "sessions",
    { action: "configure", session_id: SESSION_ID, ...args },
    { principal: { kind: "operator" } },
  ) as Promise<Record<string, unknown>>;
}

/** Fails instead of hanging when a call waits for the turn to end. */
function promptly<T>(call: Promise<T>): Promise<T> {
  return Promise.race([
    call,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("the call hung on the turn")), 1_000),
    ),
  ]);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function streaming() {
  useChatStore.getState().setChatState(SESSION_ID, "streaming");
}

describe("flockctl session configure --model-id", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetSessionTargetCoordinatorsForTests();
    useChatStore.getState().setChatState(SESSION_ID, "idle");
    useProviderModelCacheStore.setState({
      providers: new Map([
        [
          HARNESS_ID,
          { providerId: HARNESS_ID, models: ROWS, fetchedAt: Date.now() },
        ],
      ]),
      refreshingProviderIds: new Set(),
    });
    mocks.acpGetSessionInfo.mockImplementation(async () => ({
      sessionId: SESSION_ID,
      title: "Chat",
      workingDir: "C:/work",
      providerId: HARNESS_ID,
      modelId: live().executionTarget?.modelId,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
      messageCount: 0,
    }));
    mocks.acpPrepareSession.mockResolvedValue(undefined);
    mocks.acpApplySessionRunSettings.mockResolvedValue(undefined);
    mocks.setComputerUse.mockImplementation(
      async (_sessionId: string, enabled: boolean) => ({ enabled }),
    );
  });

  it("audit_f3_regression blocks a delayed mixed desktop enable before applying any settings", async () => {
    seedSession("claude-opus-5-6");
    const before = selectionState();
    const permission = deferred<undefined>();
    const attempt = dispatchCommand(
      "sessions",
      {
        action: "configure",
        session_id: SESSION_ID,
        computer_use: "on",
        model_id: "claude-sonnet-5-6",
        effort: "high",
      },
      {
        viaBroker: true,
        requestId: "pending",
        principal: { kind: "agent", sessionId: SESSION_ID },
        recheck: () => permission.promise,
      },
    );
    permission.resolve(undefined);
    await expect(attempt).rejects.toMatchObject({
      code: "session_not_allowed",
    });
    expect(selectionState()).toEqual(before);
    expect(mocks.setComputerUse).not.toHaveBeenCalled();
    expect(mocks.acpPrepareSession).not.toHaveBeenCalled();
    expect(mocks.acpApplySessionRunSettings).not.toHaveBeenCalled();
  });

  it("audit_f3_control lets the operator enable computer use on the idle session", async () => {
    seedSession("claude-opus-5-6");
    await expect(configure({ computer_use: "on" })).resolves.toMatchObject({
      computer_use: true,
    });
    expect(mocks.setComputerUse).toHaveBeenCalledTimes(1);
  });

  it("moves the session to the model over ACP and answers with it", async () => {
    seedSession("claude-opus-5-6");

    const result = await configure({
      model_id: "claude-sonnet-5-6",
      effort: "high",
      fast_mode: "on",
    });

    expect(result).toMatchObject({
      session_id: SESSION_ID,
      model_id: "claude-sonnet-5-6",
      effort: "high",
      fast_mode: true,
    });
    expect(mocks.acpPrepareSession).toHaveBeenCalledTimes(1);
    expect(mocks.acpPrepareSession).toHaveBeenCalledWith(
      SESSION_ID,
      HARNESS_ID,
      "C:/work",
      expect.objectContaining({
        modelId: "claude-sonnet-5-6",
        planRunSettings: expect.any(Function),
      }),
    );
    expect(live().executionTarget).toEqual(
      target("claude-sonnet-5-6", "Sonnet 5.6"),
    );
    expect(live().desiredRunSettings).toEqual({ effort: "high", fast: true });
    expect(getSessionTargetSelection(SESSION_ID)).toBeUndefined();
  });

  it("puts an alias of another model on that model's own row", async () => {
    seedSession("claude-opus-5-6");

    const result = await configure({ model_id: "sonnet" });

    expect(result.model_id).toBe("claude-sonnet-5-6");
    expect(live().executionTarget?.modelId).toBe("claude-sonnet-5-6");
  });

  it.each([
    ["claude-opus-5-6", "opus[1m]"],
    ["claude-opus-5-6", "opus"],
    ["claude-opus-5-6", "default"],
    ["claude-opus-5-6", "claude-opus-5-6"],
    ["opus[1m]", "claude-opus-5-6"],
    ["claude-opus-5-6[high]", "opus"],
  ])("on %s treats %s as the model it already runs, even mid-turn", async (current, requested) => {
    seedSession(current, { reasoningEffort: effortMenu("low") });
    streaming();
    const lease = acquireSessionDispatchTarget(SESSION_ID);
    const owner = claimSessionPrompt(SESSION_ID);
    // The turn holds the session's ACP queue, so the write lands after it.
    const write = deferred<undefined>();
    mocks.acpApplySessionRunSettings.mockReturnValue(write.promise);

    try {
      const result = await promptly(
        configure({ model_id: requested, effort: "high" }),
      );

      expect(result).toMatchObject({
        model_id: "claude-opus-5-6",
        effort: "high",
      });
      expect(mocks.acpPrepareSession).not.toHaveBeenCalled();
      expect(live().executionTarget?.modelId).toBe(current);
      expect(live().desiredRunSettings).toEqual({ effort: "high" });
      expect(mocks.acpApplySessionRunSettings).toHaveBeenCalledWith(
        SESSION_ID,
        { effort: { configId: "effort", value: "high" } },
        expect.anything(),
      );
    } finally {
      write.resolve(undefined);
      lease.release?.();
      releaseSessionPrompt(SESSION_ID, owner);
    }
  });

  it("waits for the run settings of an idle session to be applied", async () => {
    seedSession("claude-opus-5-6", { reasoningEffort: effortMenu("low") });
    const write = deferred<undefined>();
    mocks.acpApplySessionRunSettings.mockReturnValue(write.promise);
    let answered = false;

    const call = configure({ effort: "high" }).then(() => {
      answered = true;
    });
    await vi.waitFor(() =>
      expect(mocks.acpApplySessionRunSettings).toHaveBeenCalledTimes(1),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(answered).toBe(false);
    write.resolve(undefined);
    await call;
    expect(answered).toBe(true);
  });

  it.each([
    ["reopens the session", "claude-fable-5-2[1m]"],
    ["reopens the session, asked for by alias", "fable"],
    ["moves it to another account", "claude-haiku-5-5"],
  ])("refuses mid-turn a model that %s before changing anything", async (_why, modelId) => {
    seedSession("claude-opus-5-6", {
      desiredRunSettings: { effort: "low" },
      reasoningEffort: effortMenu("low"),
      ultracodeArmed: true,
    });
    streaming();
    const before = selectionState();

    await expect(
      configure({ model_id: modelId, effort: "high", computer_use: "on" }),
    ).rejects.toMatchObject({ code: "target_session_running" });

    expect(selectionState()).toEqual(before);
    expect(mocks.setComputerUse).not.toHaveBeenCalled();
    expect(mocks.acpPrepareSession).not.toHaveBeenCalled();
    expect(mocks.acpApplySessionRunSettings).not.toHaveBeenCalled();
  });

  it("reopens an idle session on a model that needs it", async () => {
    seedSession("claude-opus-5-6");

    const result = await configure({ model_id: "fable" });

    expect(result.model_id).toBe("claude-fable-5-2[1m]");
    expect(live().executionTarget?.modelId).toBe("claude-fable-5-2[1m]");
  });

  it.each([
    ["dispatch lease", true, false],
    ["prompt sent without a lease", false, true],
  ])("refuses at once while a turn holds the session (%s)", async (_what, leased, prompting) => {
    seedSession("claude-opus-5-6", { desiredRunSettings: { effort: "low" } });
    const lease = leased ? acquireSessionDispatchTarget(SESSION_ID) : undefined;
    const owner = prompting ? claimSessionPrompt(SESSION_ID) : undefined;
    const before = selectionState();

    try {
      await expect(
        promptly(
          configure({
            model_id: "claude-sonnet-5-6",
            effort: "high",
            computer_use: "on",
          }),
        ),
      ).rejects.toMatchObject({ code: "target_session_running" });
      expect(selectionState()).toEqual(before);
      expect(mocks.setComputerUse).not.toHaveBeenCalled();
      expect(mocks.acpPrepareSession).not.toHaveBeenCalled();
    } finally {
      lease?.release?.();
      if (owner) releaseSessionPrompt(SESSION_ID, owner);
    }
    // Nothing was left behind for the end of the turn to apply.
    expect(getSessionTargetSelection(SESSION_ID)).toBeUndefined();
    expect(selectionState()).toEqual(before);
  });

  it("refuses at once while the chat compacts, which holds its ACP queue", async () => {
    seedSession("claude-opus-5-6", { reasoningEffort: effortMenu("low") });
    useChatStore.getState().setChatState(SESSION_ID, "compacting");
    // Both wait for the compaction to end.
    mocks.acpPrepareSession.mockReturnValue(new Promise(() => {}));
    mocks.acpApplySessionRunSettings.mockReturnValue(new Promise(() => {}));

    await expect(
      promptly(configure({ model_id: "claude-sonnet-5-6" })),
    ).rejects.toMatchObject({ code: "target_session_running" });
    await expect(
      promptly(configure({ effort: "high" })),
    ).resolves.toMatchObject({ effort: "high" });
  });

  it("switches in place during a turn this window did not send", async () => {
    seedSession("claude-opus-5-6");
    streaming();

    const result = await configure({ model_id: "claude-sonnet-5-6" });

    expect(result.model_id).toBe("claude-sonnet-5-6");
  });

  it.each([
    [
      "target_session_running",
      {
        code: -32602,
        message: "The model cannot change while a turn is running",
      },
    ],
    [
      "target_session_running",
      {
        code: -32602,
        message: "Finish or stop the active turn before switching accounts",
      },
    ],
    ["model_switch_failed", new Error("The bridge refused the model")],
  ])("answers %s and restores the chat when the host refuses", async (code, refusal) => {
    seedSession("claude-opus-5-6", {
      desiredRunSettings: { effort: "low" },
      reasoningEffort: effortMenu("low"),
      fastMode: {
        configId: "fast",
        name: "Fast",
        enabled: false,
        kind: "boolean",
      },
      ultracodeArmed: true,
    });
    const before = selectionState();
    mocks.acpPrepareSession.mockRejectedValue(refusal);

    await expect(
      configure({ model_id: "claude-sonnet-5-6", effort: "high" }),
    ).rejects.toMatchObject({
      name: "CommandError",
      code,
      message: expect.stringContaining(refusal.message),
    });

    expect(selectionState()).toEqual(before);
    expect(getSessionTargetSelection(SESSION_ID)).toBeUndefined();
  });

  it("keeps Ultracode armed through the switch it came with", async () => {
    seedSession("claude-opus-5-6");

    const result = await configure({
      model_id: "claude-sonnet-5-6",
      effort: "ultracode",
    });

    expect(result).toMatchObject({
      model_id: "claude-sonnet-5-6",
      effort: "ultracode",
    });
    expect(live().ultracodeArmed).toBe(true);
  });

  it("does not roll back over a model picked in the app meanwhile", async () => {
    seedSession("claude-opus-5-6", { desiredRunSettings: { effort: "low" } });
    const prepared = deferred<undefined>();
    mocks.acpPrepareSession.mockReturnValueOnce(prepared.promise);

    const call = configure({ model_id: "claude-sonnet-5-6", effort: "high" });
    const settled = expect(call).rejects.toMatchObject({
      code: "model_switch_failed",
    });
    await vi.waitFor(() =>
      expect(mocks.acpPrepareSession).toHaveBeenCalledTimes(1),
    );
    beginModelSelectionIntent(SESSION_ID, {
      requestId: "picked-in-the-app",
      target: target("claude-fable-5-2[1m]"),
    });
    prepared.reject(new Error("The bridge refused the model"));
    await settled;

    expect(live().executionTarget?.modelId).toBe("claude-fable-5-2[1m]");
    expect(live().desiredRunSettings).toEqual({ effort: "low" });
    expect(getSessionTargetSelection(SESSION_ID)?.operationId).toBe(
      "picked-in-the-app",
    );
  });

  it("counts a send that takes over with the same model as the switch", async () => {
    seedSession("claude-opus-5-6");
    const prepared = deferred<undefined>();
    mocks.acpPrepareSession.mockReturnValueOnce(prepared.promise);

    const call = configure({ model_id: "claude-sonnet-5-6" });
    await vi.waitFor(() =>
      expect(mocks.acpPrepareSession).toHaveBeenCalledTimes(1),
    );
    const lease = acquireSessionDispatchTarget(SESSION_ID);
    if (lease.status !== "acquired") throw new Error("lease refused");
    const send = transitionSessionTarget({
      sessionId: SESSION_ID,
      target: lease.target,
      workingDir: "C:/work",
      dispatchToken: lease.token,
    });
    prepared.resolve(undefined);

    await expect(call).resolves.toMatchObject({
      model_id: "claude-sonnet-5-6",
    });
    await expect(send).resolves.toMatchObject({ status: "committed" });
    lease.release();
    expect(live().executionTarget?.modelId).toBe("claude-sonnet-5-6");
  });

  describe("when a message sent meanwhile takes the switch over", () => {
    const menus = {
      desiredRunSettings: { effort: "low" },
      reasoningEffort: effortMenu("low"),
      fastMode: {
        configId: "fast",
        name: "Fast",
        enabled: false,
        kind: "boolean",
      },
      nativeAgent: {
        id: "agent",
        currentValue: "default",
        options: [{ id: "default", name: "Default" }],
      },
      ultracodeArmed: true,
    } satisfies Partial<ChatSession>;

    /** Starts a switch to Sonnet and lets a send take it over mid-flight. */
    async function takeOver() {
      const own = deferred<undefined>();
      const taken = deferred<undefined>();
      mocks.acpPrepareSession
        .mockReturnValueOnce(own.promise)
        .mockReturnValueOnce(taken.promise);
      const call = configure({ model_id: "claude-sonnet-5-6", effort: "high" });
      // Observed at once, so a rejection never counts as unhandled.
      const outcome = call.then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
      await vi.waitFor(() =>
        expect(mocks.acpPrepareSession).toHaveBeenCalledTimes(1),
      );
      const lease = acquireSessionDispatchTarget(SESSION_ID);
      if (lease.status !== "acquired") throw new Error("lease refused");
      const send = transitionSessionTarget({
        sessionId: SESSION_ID,
        target: lease.target,
        workingDir: "C:/work",
        dispatchToken: lease.token,
      }).then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
      own.resolve(undefined);
      await vi.waitFor(() =>
        expect(mocks.acpPrepareSession).toHaveBeenCalledTimes(2),
      );
      return { outcome, lease, send, taken };
    }

    it.each([
      ["model_switch_failed", new Error("The bridge refused the model")],
      [
        "target_session_running",
        {
          code: -32602,
          message: "The model cannot change while a turn is running",
        },
      ],
    ])("answers %s and restores the chat when that send cannot prepare it", async (code, refusal) => {
      seedSession("claude-opus-5-6", menus);
      const before = selectionState();
      const { outcome, lease, send, taken } = await takeOver();

      taken.reject(refusal);
      await expect(send).resolves.toEqual({ error: refusal });
      // The send lets go of the chat a little after its preparation failed.
      await new Promise((resolve) => setTimeout(resolve, 80));
      lease.release();

      await expect(outcome).resolves.toMatchObject({
        error: {
          name: "CommandError",
          code,
          message: expect.stringContaining(refusal.message),
        },
      });
      expect(selectionState()).toEqual(before);
      expect(getSessionTargetSelection(SESSION_ID)).toBeUndefined();
    });

    it("lets a send that holds the chat decide after its own switch failed", async () => {
      seedSession("claude-opus-5-6", menus);
      const own = deferred<undefined>();
      mocks.acpPrepareSession.mockReturnValueOnce(own.promise);
      const call = configure({ model_id: "claude-sonnet-5-6" });
      await vi.waitFor(() =>
        expect(mocks.acpPrepareSession).toHaveBeenCalledTimes(1),
      );
      const lease = acquireSessionDispatchTarget(SESSION_ID);
      if (lease.status !== "acquired") throw new Error("lease refused");
      own.reject(new Error("The bridge refused the model"));
      await new Promise((resolve) => setTimeout(resolve, 80));

      await expect(
        transitionSessionTarget({
          sessionId: SESSION_ID,
          target: lease.target,
          workingDir: "C:/work",
          dispatchToken: lease.token,
        }),
      ).resolves.toMatchObject({ status: "committed" });

      // Answered while the send still runs its turn on the new model.
      await expect(promptly(call)).resolves.toMatchObject({
        model_id: "claude-sonnet-5-6",
      });
      lease.release();
      expect(live().executionTarget?.modelId).toBe("claude-sonnet-5-6");
    });

    it("fails when the chat settles on another model instead", async () => {
      seedSession("claude-opus-5-6", menus);
      const { outcome, lease, send, taken } = await takeOver();
      lease.release();

      const picked = target("claude-fable-5-2[1m]", "Fable 5.2");
      beginModelSelectionIntent(SESSION_ID, {
        requestId: "picked-in-the-app",
        target: picked,
      });
      const pick = transitionSessionTarget({
        sessionId: SESSION_ID,
        target: picked,
        workingDir: "C:/work",
        requestId: "picked-in-the-app",
      });
      taken.resolve(undefined);
      await expect(send).resolves.toMatchObject({
        result: { status: "superseded" },
      });
      await expect(pick).resolves.toMatchObject({ status: "committed" });

      await expect(outcome).resolves.toMatchObject({
        error: { name: "CommandError", code: "model_switch_failed" },
      });
      // The model picked in the app stands, with the effort chosen before.
      expect(live().executionTarget).toEqual(picked);
      expect(live().desiredRunSettings).toEqual({ effort: "low" });
      expect(getSessionTargetSelection(SESSION_ID)?.operationId).toBe(
        "picked-in-the-app",
      );
    });

    it("restores the chat when that send is superseded in turn", async () => {
      seedSession("claude-opus-5-6", menus);
      const before = selectionState();
      const { outcome, lease, send, taken } = await takeOver();

      // Neither op applies: the last one asks for a model nobody selected.
      const last = transitionSessionTarget({
        sessionId: SESSION_ID,
        target: target("claude-fable-5-2[1m]"),
        workingDir: "C:/work",
        dispatchToken: lease.token,
      });
      taken.resolve(undefined);
      await expect(send).resolves.toMatchObject({
        result: { status: "superseded" },
      });
      await expect(last).resolves.toMatchObject({ status: "superseded" });
      lease.release();

      await expect(outcome).resolves.toMatchObject({
        error: { name: "CommandError", code: "model_switch_failed" },
      });
      expect(selectionState()).toEqual(before);
      expect(getSessionTargetSelection(SESSION_ID)).toBeUndefined();
    });
  });

  it("restores the chat when its own switch is superseded and nothing replaced it", async () => {
    seedSession("claude-opus-5-6", {
      desiredRunSettings: { effort: "low" },
      reasoningEffort: effortMenu("low"),
      ultracodeArmed: true,
    });
    const before = selectionState();
    const own = deferred<undefined>();
    mocks.acpPrepareSession.mockReturnValueOnce(own.promise);

    const call = configure({ model_id: "claude-sonnet-5-6", effort: "high" });
    const settled = expect(call).rejects.toMatchObject({
      name: "CommandError",
      code: "model_switch_failed",
    });
    await vi.waitFor(() =>
      expect(mocks.acpPrepareSession).toHaveBeenCalledTimes(1),
    );
    const other = transitionSessionTarget({
      sessionId: SESSION_ID,
      target: target("claude-fable-5-2[1m]"),
      workingDir: "C:/work",
    });
    own.resolve(undefined);
    await settled;
    await expect(other).resolves.toMatchObject({ applied: false });

    expect(selectionState()).toEqual(before);
    expect(getSessionTargetSelection(SESSION_ID)).toBeUndefined();
  });

  it("keeps a target written over its own while the switch was in flight", async () => {
    seedSession("claude-opus-5-6", { desiredRunSettings: { effort: "low" } });
    const own = deferred<undefined>();
    mocks.acpPrepareSession.mockReturnValueOnce(own.promise);

    const call = configure({ model_id: "claude-sonnet-5-6", effort: "high" });
    const settled = expect(call).rejects.toMatchObject({
      code: "model_switch_failed",
    });
    await vi.waitFor(() =>
      expect(mocks.acpPrepareSession).toHaveBeenCalledTimes(1),
    );
    useChatSessionStore
      .getState()
      .replaceSessionExecutionTarget(
        SESSION_ID,
        target("claude-fable-5-2[1m]"),
      );
    own.resolve(undefined);
    await settled;

    expect(live().executionTarget?.modelId).toBe("claude-fable-5-2[1m]");
    expect(live().desiredRunSettings).toEqual({ effort: "low" });
    expect(getSessionTargetSelection(SESSION_ID)).toBeUndefined();
  });

  it("records no run settings when only the model was named", async () => {
    seedSession("claude-opus-5-6");

    const result = await configure({ model_id: "claude-sonnet-5-6" });

    expect(result).toMatchObject({
      model_id: "claude-sonnet-5-6",
      effort: null,
      fast_mode: null,
    });
    expect(live().desiredRunSettings).toBeUndefined();

    // Nor when the model named is the one the chat already runs.
    await configure({ model_id: "sonnet" });
    expect(live().desiredRunSettings).toBeUndefined();
  });

  it("refuses a model the harness does not list before changing anything", async () => {
    seedSession("claude-opus-5-6");

    await expect(
      configure({ model_id: "claude-nope", computer_use: "on" }),
    ).rejects.toMatchObject({ code: "model_not_found" });

    expect(mocks.setComputerUse).not.toHaveBeenCalled();
    expect(live().executionTarget?.modelId).toBe("claude-opus-5-6");
  });
});
