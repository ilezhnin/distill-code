import { beforeEach, describe, expect, it, vi } from "vitest";

import { clearMessageTracking } from "@/features/chat/acp/acpNotificationHandler";
import { clearBufferedStreamingUpdatesForSession } from "@/features/chat/acp/liveStreamingUpdates";
import {
  clearReplayBuffer,
  ensureReplayBuffer,
} from "@/features/chat/hooks/replayBuffer";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { useProjectStore } from "@/features/projects/stores/projectStore";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import { resetProjectWikiPresenceForTests } from "@/features/memory/lib/projectWikiPrompt";
import { MEMORY_PROTOCOL_PROMPT } from "@/features/memory/lib/memoryFence";
import { useMemoryStore } from "@/features/memory/stores/memoryStore";
import { createUserMessage } from "@/shared/types/messages";
import { clearAccountQuotaWait } from "@/features/chat/lib/accountQuotaWait";
import {
  acquireSessionDispatchTarget,
  observeSessionTargetModelSnapshot,
  resetSessionTargetCoordinatorsForTests,
  transitionSessionTarget,
} from "@/features/chat/lib/sessionTargetCoordinator";
import { beginModelSelectionIntent } from "@/features/chat/model-selection/modelSelectionIntent";
import type { ApplicationExecutorRequest } from "@/features/benchmarks/lib/executorSelection";
import {
  sendPromptToExistingSessionInBackground,
  sendQueuedPromptToExistingSessionInBackground,
  SessionDispatchCreationIncompleteError,
} from "./sessionSend";

const mocks = vi.hoisted(() => ({
  acpGetSessionInfo: vi.fn(),
  acpLoadSession: vi.fn(),
  acpPrepareSession: vi.fn(),
  acpSendMessage: vi.fn(),
  executorGet: vi.fn(),
  executorSelect: vi.fn(),
  preparedProviderBySession: new Map<string, string>(),
  transportProviders: [] as string[],
  resolveSessionCwd: vi.fn(),
  loadWorkspaceInstructionFiles: vi.fn(),
  listSkills: vi.fn(),
  listProjectDocuments: vi.fn(),
  listProjects: vi.fn(),
}));

// Cold hydration checks directories before loading the provider transcript.
vi.mock("@/shared/api/pathResolver", () => ({
  resolvePath: async ({ parts }: { parts: string[] }) => ({
    path: parts.join("/"),
  }),
  checkDirectoriesExist: async () => [],
}));

vi.mock("@/features/benchmarks/lib/executorSelection", () => ({
  executorSelection: {
    get: (...args: unknown[]) => mocks.executorGet(...args),
    select: (...args: unknown[]) => mocks.executorSelect(...args),
  },
}));

vi.mock("@/shared/api/acp", () => ({
  acpPrepareSessionAccount: vi.fn(async () => undefined),
  acpGetSessionInfo: (...args: unknown[]) => mocks.acpGetSessionInfo(...args),
  acpLoadSession: (...args: unknown[]) => mocks.acpLoadSession(...args),
  acpPrepareSession: (...args: unknown[]) => {
    const [sessionId, providerId] = args as [string, string];
    return Promise.resolve(mocks.acpPrepareSession(...args)).then((value) => {
      mocks.preparedProviderBySession.set(sessionId, providerId);
      return value;
    });
  },
  acpSendMessage: (...args: unknown[]) => {
    const [sessionId] = args as [string];
    const providerId = mocks.preparedProviderBySession.get(sessionId);
    if (!providerId) throw new Error("transport used an unprepared session");
    mocks.transportProviders.push(providerId);
    const result = mocks.acpSendMessage(...args);
    const options = args[2] as
      | {
          onPromptDispatching?: () => void;
          onPromptDispatched?: () => void;
        }
      | undefined;
    options?.onPromptDispatching?.();
    return Promise.resolve(result).then((value) => {
      options?.onPromptDispatched?.();
      return value;
    });
  },
}));

vi.mock("@/features/chat/api/workspaceContext", () => ({
  loadWorkspaceInstructionFiles: (...args: unknown[]) =>
    mocks.loadWorkspaceInstructionFiles(...args),
}));

vi.mock("@/features/skills/api/skills", () => ({
  listSkills: (...args: unknown[]) => mocks.listSkills(...args),
}));

vi.mock("@/shared/api/projectStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/api/projectStore")>()),
  listProjectDocuments: (...args: unknown[]) =>
    mocks.listProjectDocuments(...args),
}));

vi.mock("@/features/projects/api/projects", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/features/projects/api/projects")
  >()),
  listProjects: (...args: unknown[]) => mocks.listProjects(...args),
}));

vi.mock(
  "@/features/projects/lib/sessionCwdSelection",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/features/projects/lib/sessionCwdSelection")
    >()),
    resolveSessionCwd: (...args: unknown[]) => mocks.resolveSessionCwd(...args),
  }),
);

const SESSION_ID = "old-monitor-session";
const INITIAL_TARGET = {
  harnessId: "claude-acp",
  modelProviderId: "claude-acp",
  modelId: "goose-gpt-5-5",
  modelName: "GPT-5.5",
} as const;
const UPDATED_TARGET = {
  harnessId: "claude-acp",
  modelProviderId: "claude-acp",
  modelId: "goose-gpt-5-6-sol",
  modelName: "GPT-5.6 Sol",
} as const;
const UPDATED_TARGET_FROM_ACP = {
  ...UPDATED_TARGET,
  modelName: UPDATED_TARGET.modelId,
} as const;

function beginUpdatedTargetSelection(requestId: string) {
  beginModelSelectionIntent(SESSION_ID, {
    requestId,
    target: UPDATED_TARGET,
    previousTarget: INITIAL_TARGET,
  });
  return transitionSessionTarget({
    sessionId: SESSION_ID,
    target: UPDATED_TARGET,
    workingDir: "/tmp/project",
    requestId,
  });
}

describe("sendPromptToExistingSessionInBackground", () => {
  beforeEach(() => {
    resetSessionTargetCoordinatorsForTests();
    vi.resetAllMocks();
    window.localStorage.clear();
    resetProjectWikiPresenceForTests();
    useConductorGraphStore.setState({ nodesById: {}, reportsByRunId: {} });
    useMemoryStore.setState({
      entries: [],
      archived: [],
      waveExecutorSessionIds: [],
    });
    mocks.listProjectDocuments.mockResolvedValue([]);
    mocks.listProjects.mockResolvedValue([]);
    mocks.preparedProviderBySession.clear();
    mocks.transportProviders.length = 0;
    clearMessageTracking();
    clearReplayBuffer(SESSION_ID);
    clearBufferedStreamingUpdatesForSession(SESSION_ID);
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      queuedMessageBySession: {},
      draftsBySession: {},
      activeSessionId: null,
      isViewingActiveSession: false,
      loadingSessionIds: new Set(),
      scrollTargetMessageBySession: {},
    });
    useChatSessionStore.setState({
      sessions: [
        {
          id: SESSION_ID,
          title: "Old monitored session",
          executionTarget: INITIAL_TARGET,
          createdAt: "2026-07-10T00:00:00.000Z",
          updatedAt: "2026-07-10T00:00:00.000Z",
          messageCount: 0,
        },
      ],
      activeSessionId: null,
      activeWorkspaceBySession: {},
      hasHydratedSessions: true,
    });
    useProjectStore.setState({ projects: [], hasFetchedProjects: true });
    useAgentStore.setState({ personas: [] });

    mocks.acpGetSessionInfo.mockResolvedValue(null);
    mocks.executorGet.mockResolvedValue(null);
    mocks.executorSelect.mockImplementation(
      async (request: ApplicationExecutorRequest) => ({
        source: request.hardCandidateId ? "pin" : "none",
        chosen: request.candidates[0]?.configuration ?? null,
      }),
    );
    mocks.acpLoadSession.mockResolvedValue(undefined);
    mocks.acpSendMessage.mockResolvedValue(undefined);
    mocks.resolveSessionCwd.mockResolvedValue("/tmp/project");
    mocks.loadWorkspaceInstructionFiles.mockResolvedValue([]);
    mocks.listSkills.mockResolvedValue([]);
  });

  describe("project instructions and memory on flockctl sends", () => {
    const fact = "Keep this standing operator fact.";
    beforeEach(async () => {
      useChatStore.setState({
        messagesBySession: {
          [SESSION_ID]: [createUserMessage("Earlier turn.")],
        },
      });
      useChatSessionStore.getState().patchSession(SESSION_ID, {
        projectId: "p-1",
      });
      useProjectStore.setState({
        projects: [
          {
            id: "p-1",
            path: "/projects/sample-project",
            name: "Sample Project",
            description: "",
            prompt: "Follow Sample Project's project instructions.",
            icon: "",
            color: "",
            projectWorkspaces: [],
            workingDirs: ["/work/sample-project"],
            useWorktrees: false,
            order: 0,
            archivedAt: null,
          },
        ],
      });
      useMemoryStore.setState({
        entries: [
          {
            id: "m-1",
            text: fact,
            scope: "global",
            projectId: null,
            createdAt: 0,
          },
        ],
      });
      mocks.listProjects.mockResolvedValue(useProjectStore.getState().projects);
      mocks.acpLoadSession.mockImplementation(async () => {
        ensureReplayBuffer(SESSION_ID).push(
          ...(
            useChatStore.getState().messagesBySession[SESSION_ID] ?? []
          ).filter((message) => message.role !== "system"),
        );
      });
    });

    function dispatchedSystemPrompt(): string {
      expect(mocks.acpSendMessage).toHaveBeenCalledTimes(1);
      return mocks.acpSendMessage.mock.calls[0][2].systemPrompt;
    }

    it.each([
      "managedBy wave",
      "waveExecutorSessionIds",
    ] as const)("delivers project instructions without memory to a wave executor identified by %s", async (identity) => {
      if (identity === "managedBy wave") {
        useConductorGraphStore.setState({
          nodesById: {
            [SESSION_ID]: {
              sessionId: SESSION_ID,
              projectId: "p-1",
              role: "worker",
              managedBy: "wave",
              parentSessionId: "conductor-1",
              rootConductorId: "conductor-1",
              runId: "run-1",
              harnessId: "claude-acp",
              displayName: "Scout",
              status: "running",
            },
          },
        });
      } else {
        useMemoryStore.setState({ waveExecutorSessionIds: [SESSION_ID] });
      }

      await sendPromptToExistingSessionInBackground(SESSION_ID, "hello");

      const prompt = dispatchedSystemPrompt();
      expect(prompt).toContain("Follow Sample Project's project instructions.");
      for (const part of ["<memory>", fact, MEMORY_PROTOCOL_PROMPT])
        expect(prompt).not.toContain(part);
    });

    it("awaits workspace instructions before dispatching a cold send", async () => {
      useChatSessionStore.getState().patchSession(SESSION_ID, {
        workspaceAttachments: [
          {
            id: "included",
            path: "/work/sample-project",
            kind: "directory",
            source: "selected",
            usedByAgent: false,
          },
        ],
      });
      type InstructionFile = {
        path: string;
        content: string;
        workspacePaths: string[];
      };
      let resolveRead!: (files: InstructionFile[]) => void;
      mocks.loadWorkspaceInstructionFiles.mockReturnValue(
        new Promise<InstructionFile[]>((resolve) => {
          resolveRead = resolve;
        }),
      );
      const send = sendPromptToExistingSessionInBackground(SESSION_ID, "hello");
      await vi.waitFor(() =>
        expect(mocks.loadWorkspaceInstructionFiles).toHaveBeenCalledTimes(1),
      );
      expect(mocks.acpSendMessage).not.toHaveBeenCalled();
      resolveRead([
        {
          path: "/work/sample-project/AGENTS.md",
          content: "Repository working rules.",
          workspacePaths: ["/work/sample-project"],
        },
      ]);
      await send;
      expect(dispatchedSystemPrompt()).toContain("Repository working rules.");
    });
  });
  it("returns at dispatch for a turn still running past 60 seconds and retains ownership through failure", async () => {
    let failTurn!: (error: Error) => void;
    let signalDispatched!: () => void;
    mocks.acpSendMessage.mockImplementation(
      (...args: unknown[]) =>
        new Promise<void>((_resolve, reject) => {
          failTurn = reject;
          signalDispatched = () => {
            const options = args[2] as {
              onPromptDispatched?: () => void;
            };
            options.onPromptDispatched?.();
          };
        }),
    );

    const send = sendPromptToExistingSessionInBackground(
      SESSION_ID,
      "long-running turn",
      undefined,
      { returnOnDispatch: true },
    );
    await vi.waitFor(() => expect(signalDispatched).toBeTypeOf("function"));

    let commandReturned = false;
    void send.then(() => {
      commandReturned = true;
    });
    signalDispatched();
    await expect(send).resolves.toBeUndefined();
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(commandReturned).toBe(true);
    expect(acquireSessionDispatchTarget(SESSION_ID)).toMatchObject({
      status: "contended",
    });

    failTurn(new Error("post-dispatch transport failed"));
    await vi.waitFor(() => {
      const nextLease = acquireSessionDispatchTarget(SESSION_ID);
      expect(nextLease).not.toBeNull();
      nextLease.release?.();
    });
    vi.useRealTimers();
  });

  it("reports rollback proof to the queue owner after a direct dispatch acknowledgement", async () => {
    let failTurn!: (error: unknown) => void;
    let signalDispatched!: () => void;
    mocks.acpSendMessage.mockImplementation(
      (...args: unknown[]) =>
        new Promise<void>((_resolve, reject) => {
          failTurn = reject;
          signalDispatched = () =>
            (args[2] as { onPromptDispatched?(): void }).onPromptDispatched?.();
        }),
    );
    const onPromptNotAccepted = vi.fn();
    const send = sendPromptToExistingSessionInBackground(
      SESSION_ID,
      "retry exactly once",
      undefined,
      { returnOnDispatch: true, onPromptNotAccepted },
    );
    await vi.waitFor(() => expect(signalDispatched).toBeTypeOf("function"));
    signalDispatched();
    await send;
    failTurn({ data: { kind: "account_quota_wait", promptNotAccepted: true } });
    await vi.waitFor(() =>
      expect(onPromptNotAccepted).toHaveBeenCalledTimes(1),
    );
    expect(
      useChatStore
        .getState()
        .messagesBySession[SESSION_ID]?.some(
          (message) => message.role === "user",
        ) ?? false,
    ).toBe(false);
    clearAccountQuotaWait(SESSION_ID);
  });

  it.each([
    ["after the caller was told it went out", true],
    ["while the caller waits for the turn", false],
  ])("keeps a message nobody queued for the resend when the provider is down %s", async (_when, returnOnDispatch) => {
    const outage = {
      data: { kind: "provider_outage_wait", promptNotAccepted: true },
    };
    let failTurn!: (error: unknown) => void;
    let signalDispatched!: () => void;
    mocks.acpSendMessage.mockImplementation(
      (...args: unknown[]) =>
        new Promise<void>((_resolve, reject) => {
          failTurn = reject;
          signalDispatched = () =>
            (args[2] as { onPromptDispatched?(): void }).onPromptDispatched?.();
        }),
    );
    const send = sendPromptToExistingSessionInBackground(
      SESSION_ID,
      "report from a child chat",
      undefined,
      { returnOnDispatch },
    ).catch((error: unknown) => error);
    await vi.waitFor(() => expect(signalDispatched).toBeTypeOf("function"));
    signalDispatched();
    if (returnOnDispatch) await send;
    failTurn(outage);
    await vi.waitFor(() =>
      expect(
        useChatStore.getState().queuedMessageBySession[SESSION_ID],
      ).toHaveLength(1),
    );
    expect(await send).toBe(returnOnDispatch ? undefined : outage);
    const [held] = useChatStore.getState().queuedMessageBySession[SESSION_ID];
    // Ready to go again by itself, not parked for the operator.
    expect(held).toMatchObject({
      kind: "transport-ready",
      payload: {
        text: "report from a child chat",
        sendOptions: {
          userMessageMetadata: { origin: "distillctl_cross_session" },
        },
      },
    });
    clearAccountQuotaWait(SESSION_ID);
  });

  it("keeps a message nobody queued when the provider refuses it before the dispatch", async () => {
    const outage = {
      data: { kind: "provider_outage_wait", promptNotAccepted: true },
    };
    mocks.acpSendMessage.mockRejectedValue(outage);
    await expect(
      sendPromptToExistingSessionInBackground(SESSION_ID, "plan again"),
    ).rejects.toBe(outage);
    expect(
      useChatStore.getState().queuedMessageBySession[SESSION_ID],
    ).toMatchObject([
      { kind: "transport-ready", payload: { text: "plan again" } },
    ]);
    clearAccountQuotaWait(SESSION_ID);
  });

  it("leaves a refusal before the dispatch to a caller that waits for it", async () => {
    const outage = {
      data: { kind: "provider_outage_wait", promptNotAccepted: true },
    };
    mocks.acpSendMessage.mockRejectedValue(outage);
    await expect(
      sendPromptToExistingSessionInBackground(
        SESSION_ID,
        "the digest",
        undefined,
        { returnOnDispatch: true },
      ),
    ).rejects.toBe(outage);
    expect(
      useChatStore.getState().queuedMessageBySession[SESSION_ID] ?? [],
    ).toEqual([]);
    clearAccountQuotaWait(SESSION_ID);
  });

  it("parks a message nobody queued when the host withdraws it after dispatch", async () => {
    let failTurn!: (error: unknown) => void;
    let signalDispatched!: () => void;
    mocks.acpSendMessage.mockImplementation(
      (...args: unknown[]) =>
        new Promise<void>((_resolve, reject) => {
          failTurn = reject;
          signalDispatched = () =>
            (args[2] as { onPromptDispatched?(): void }).onPromptDispatched?.();
        }),
    );
    const send = sendPromptToExistingSessionInBackground(
      SESSION_ID,
      "report from a child chat",
      undefined,
      { returnOnDispatch: true },
    );
    await vi.waitFor(() => expect(signalDispatched).toBeTypeOf("function"));
    signalDispatched();
    await send;
    failTurn({
      message: "Google's model service did not answer",
      data: { dispatchStarted: false, promptNotAccepted: true },
    });
    await vi.waitFor(() =>
      expect(
        useChatStore.getState().queuedMessageBySession[SESSION_ID],
      ).toHaveLength(1),
    );
    const [parked] = useChatStore.getState().queuedMessageBySession[SESSION_ID];
    expect(parked).toMatchObject({
      kind: "deferred",
      payload: {
        text: "report from a child chat",
        sendOptions: {
          userMessageMetadata: { origin: "distillctl_cross_session" },
        },
      },
      state: {
        status: "failed",
        error: expect.stringContaining("Google's model service did not answer"),
      },
    });
    expect(
      useChatStore
        .getState()
        .messagesBySession[SESSION_ID]?.some(
          (message) => message.role === "user",
        ) ?? false,
    ).toBe(false);
  });

  it("refuses to reach the wire while the target session is still being created", async () => {
    const onUserMessageCommitted = vi.fn();
    useChatSessionStore
      .getState()
      .patchSession(SESSION_ID, { creationState: "pending" });

    await expect(
      sendPromptToExistingSessionInBackground(
        SESSION_ID,
        "cross-session prompt",
        onUserMessageCommitted,
      ),
    ).rejects.toBeInstanceOf(SessionDispatchCreationIncompleteError);

    // The id is renderer-local until promotion, so any wire call would be
    // made against a session the backend never created.
    expect(mocks.acpLoadSession).not.toHaveBeenCalled();
    expect(mocks.acpPrepareSession).not.toHaveBeenCalled();
    expect(mocks.acpSendMessage).not.toHaveBeenCalled();
    expect(onUserMessageCommitted).not.toHaveBeenCalled();
  });

  it("rejects when ACP setup fails before background transport dispatch", async () => {
    const onUserMessageCommitted = vi.fn();
    mocks.acpLoadSession.mockResolvedValue(undefined);
    mocks.acpPrepareSession.mockResolvedValue(undefined);
    mocks.acpSendMessage.mockImplementationOnce(() => {
      throw new Error("ACP setup failed");
    });

    await expect(
      sendPromptToExistingSessionInBackground(
        SESSION_ID,
        "queued monitor event",
        onUserMessageCommitted,
      ),
    ).rejects.toThrow("ACP setup failed");

    expect(onUserMessageCommitted).not.toHaveBeenCalled();
  });

  it("suppresses the session persona when the composer captured no persona", async () => {
    useAgentStore.setState({
      personas: [
        {
          id: "session-reviewer",
          displayName: "Session Reviewer",
          systemPrompt: "Review from the session persona.",
          isBuiltin: false,
          writable: true,
        },
      ],
    });
    useChatSessionStore.getState().patchSession(SESSION_ID, {
      personaId: "session-reviewer",
    });
    mocks.acpLoadSession.mockResolvedValue(undefined);
    mocks.acpPrepareSession.mockResolvedValue(undefined);

    await sendQueuedPromptToExistingSessionInBackground(SESSION_ID, {
      kind: "transport-ready",
      recordId: "explicit-no-persona",
      payload: {
        text: "send without a persona",
        persona: { kind: "none" },
      },
    });

    expect(mocks.acpSendMessage).toHaveBeenCalledWith(
      SESSION_ID,
      "send without a persona",
      expect.objectContaining({
        personaId: undefined,
        personaName: undefined,
      }),
    );
    expect(
      mocks.acpSendMessage.mock.calls[0]?.[2]?.systemPrompt ?? "",
    ).not.toContain("Review from the session persona.");
  });

  it("uses the deferred message's captured persona name after the persona is renamed", async () => {
    useAgentStore.setState({
      personas: [
        {
          id: "claude-reviewer",
          displayName: "Renamed Reviewer",
          systemPrompt: "Review with Claude.",
          provider: "claude-acp",
          isBuiltin: false,
          writable: true,
        },
      ],
    });
    mocks.acpLoadSession.mockResolvedValue(undefined);
    mocks.acpPrepareSession.mockResolvedValue(undefined);
    useChatSessionStore
      .getState()
      .replaceSessionExecutionTarget(SESSION_ID, { harnessId: "claude-acp" });

    await sendQueuedPromptToExistingSessionInBackground(SESSION_ID, {
      kind: "transport-ready",
      recordId: "deferred-persona-name",
      releasedFromDeferred: true,
      payload: {
        text: "review this",
        persona: {
          kind: "persona",
          id: "claude-reviewer",
          name: "Original Reviewer",
        },
      },
    });

    expect(mocks.acpSendMessage).toHaveBeenCalledWith(
      SESSION_ID,
      "review this",
      expect.objectContaining({
        personaId: "claude-reviewer",
        personaName: "Original Reviewer",
      }),
    );
  });

  it("replays a captured persona after the persona is deleted", async () => {
    mocks.acpLoadSession.mockResolvedValue(undefined);
    mocks.acpPrepareSession.mockResolvedValue(undefined);
    useChatSessionStore.getState().patchSession(SESSION_ID, {
      personaId: "deleted-reviewer",
    });
    useChatSessionStore
      .getState()
      .replaceSessionExecutionTarget(SESSION_ID, { harnessId: "claude-acp" });

    await sendQueuedPromptToExistingSessionInBackground(SESSION_ID, {
      kind: "transport-ready",
      recordId: "deferred-deleted-persona",
      releasedFromDeferred: true,
      payload: {
        text: "review this",
        persona: {
          kind: "persona",
          id: "deleted-reviewer",
          name: "Deleted Reviewer",
        },
        sendOptions: {
          executionSystemPrompt: "Captured persona instructions.",
        },
      },
    });

    expect(mocks.acpSendMessage).toHaveBeenCalledWith(
      SESSION_ID,
      "review this",
      expect.objectContaining({
        personaId: "deleted-reviewer",
        personaName: "Deleted Reviewer",
        systemPrompt: "Captured persona instructions.",
      }),
    );
  });

  it("recomposes released deferred workspace context at execution", async () => {
    mocks.acpLoadSession.mockResolvedValue(undefined);
    mocks.acpPrepareSession.mockResolvedValue(undefined);
    mocks.loadWorkspaceInstructionFiles.mockResolvedValue([
      {
        path: "/tmp/project/AGENTS.md",
        workspacePaths: ["/tmp/project"],
        content: "Fresh workspace rules.",
      },
    ]);
    mocks.listSkills.mockResolvedValue([
      {
        name: "fresh-skill",
        description: "Use the fresh workspace skill.",
        fileLocation: "/tmp/project/.agents/skills/fresh-skill/SKILL.md",
        sourceLabel: "Project",
        projectLinks: [{ workingDir: "/tmp/project" }],
      },
    ]);
    useChatSessionStore.getState().patchSession(SESSION_ID, {
      workingDir: "/tmp/project",
    });
    useChatStore
      .getState()
      .setMessages(SESSION_ID, [createUserMessage("existing prompt")]);

    await sendQueuedPromptToExistingSessionInBackground(SESSION_ID, {
      kind: "transport-ready",
      recordId: "released-workspace-send",
      releasedFromDeferred: true,
      payload: {
        text: "use fresh context",
        persona: {
          kind: "persona",
          id: "captured-reviewer",
          name: "Captured Reviewer",
        },
        sendOptions: {
          capturedPersonaSystemPrompt:
            "<active-persona>\nCaptured persona instructions.\n</active-persona>",
          executionSystemPrompt: undefined,
        },
      },
    });

    const systemPrompt = mocks.acpSendMessage.mock.calls[0]?.[2]?.systemPrompt;
    expect(systemPrompt).toContain("Fresh workspace rules.");
    expect(systemPrompt).toContain("fresh-skill");
    expect(systemPrompt).toContain("Captured persona instructions.");
    expect(systemPrompt?.match(/<active-persona>/g)).toHaveLength(1);
    expect(systemPrompt?.match(/<\/active-persona>/g)).toHaveLength(1);
  });

  it("does not dispatch queued work while the live session target is unresolved", async () => {
    useChatSessionStore
      .getState()
      .replaceSessionExecutionTarget(SESSION_ID, undefined);
    mocks.acpLoadSession.mockResolvedValue(undefined);
    mocks.acpPrepareSession.mockResolvedValue(undefined);
    const queuedMessage = {
      kind: "transport-ready",
      recordId: "unresolved-send",
      payload: {
        text: "keep the backend model",
        persona: { kind: "inherit" },
        // Compatibility debris from an older persisted record must not supply
        // execution intent when the authoritative session is unresolved.
        executionTarget: { harnessId: "claude-acp" },
      },
    } as const;

    await expect(
      sendQueuedPromptToExistingSessionInBackground(SESSION_ID, queuedMessage),
    ).rejects.toThrow(
      "Select a model before sending to this unresolved session.",
    );
    expect(mocks.acpPrepareSession).not.toHaveBeenCalled();
    expect(mocks.acpSendMessage).not.toHaveBeenCalled();
  });

  it.each([
    ["ACP load", "load"],
    ["pinned session info", "info"],
    ["an observed model snapshot", "snapshot"],
  ] as const)("keeps A through preparation and transport when %s reports divergent B", async (_boundary, source) => {
    useChatSessionStore.setState((state) => ({
      sessions: state.sessions.map((session) => ({
        ...session,
        executionTargetSource: "acp" as const,
        ...(source === "info" ? { pinnedLoadState: "loading" as const } : {}),
      })),
    }));
    if (source === "load") {
      mocks.acpLoadSession.mockResolvedValue({
        providerId: UPDATED_TARGET.modelProviderId,
        modelId: UPDATED_TARGET.modelId,
      });
    } else {
      mocks.acpLoadSession.mockResolvedValue(undefined);
    }
    if (source === "info") {
      mocks.acpGetSessionInfo.mockResolvedValue({
        providerId: UPDATED_TARGET.modelProviderId,
        modelId: UPDATED_TARGET.modelId,
        messageCount: 0,
      });
    }
    mocks.acpPrepareSession.mockImplementation(async () => {
      if (source === "snapshot") {
        observeSessionTargetModelSnapshot({
          sessionId: SESSION_ID,
          snapshot: {
            modelId: UPDATED_TARGET.modelId,
            modelName: UPDATED_TARGET.modelName,
          },
          context: {
            origin: "response",
            providerId: UPDATED_TARGET.modelProviderId,
            modelId: UPDATED_TARGET.modelId,
          },
        });
      }
    });

    await sendQueuedPromptToExistingSessionInBackground(SESSION_ID, {
      kind: "transport-ready",
      recordId: `external-${source}`,
      payload: {
        text: "keep the attempt target",
        persona: { kind: "inherit" },
      },
    });

    expect(mocks.acpPrepareSession.mock.calls.at(-1)).toEqual([
      SESSION_ID,
      INITIAL_TARGET.modelProviderId,
      "/tmp/project",
      { modelId: INITIAL_TARGET.modelId },
    ]);
    expect(mocks.transportProviders).toEqual([INITIAL_TARGET.modelProviderId]);
    expect(
      useChatSessionStore.getState().getSession(SESSION_ID)?.executionTarget,
    ).toEqual(source === "snapshot" ? UPDATED_TARGET : UPDATED_TARGET_FROM_ACP);
  });

  it("holds the lease from before hydration through transport", async () => {
    const order: string[] = [];
    let resolveLoad: (() => void) | undefined;
    let resolveTransport: (() => void) | undefined;
    mocks.acpLoadSession.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          order.push("load-start");
          resolveLoad = () => {
            order.push("load-end");
            resolve();
          };
        }),
    );
    mocks.acpPrepareSession.mockImplementationOnce(() => {
      order.push("prepare");
    });
    mocks.executorSelect.mockImplementationOnce(
      async (request: ApplicationExecutorRequest) => {
        order.push("executor-decision");
        expect(acquireSessionDispatchTarget(SESSION_ID)).toMatchObject({
          status: "contended",
        });
        expect(request).toMatchObject({
          requestKey: "chat:accepted-during-hydration",
          surface: "chat",
          contextId: SESSION_ID,
          task: {
            executionProfile: "interactive_acp",
            prompt: "resume after hydration",
          },
        });
        expect(request.candidates[0].configuration).toMatchObject({
          modelId: INITIAL_TARGET.modelId,
          providerId: INITIAL_TARGET.modelProviderId,
        });
        return { source: "pin", chosen: request.candidates[0].configuration };
      },
    );
    mocks.acpSendMessage.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          order.push("transport");
          resolveTransport = resolve;
        }),
    );

    const send = sendQueuedPromptToExistingSessionInBackground(SESSION_ID, {
      kind: "transport-ready",
      recordId: "load-before-acquire",
      releasedFromDeferred: true,
      payload: {
        executorRequestKey: "chat:accepted-during-hydration",
        text: "resume after hydration",
        persona: { kind: "inherit" },
      },
    });
    await vi.waitFor(() => expect(mocks.acpLoadSession).toHaveBeenCalledOnce());

    // The hydration window must already be contended: a prompt dispatched
    // while `session/load` is in flight has its live turn classified as replay
    // and then discarded when the load replaces the transcript.
    expect(acquireSessionDispatchTarget(SESSION_ID)).toMatchObject({
      status: "contended",
    });

    resolveLoad?.();
    await vi.waitFor(() => expect(mocks.acpSendMessage).toHaveBeenCalledOnce());
    expect(order).toEqual([
      "load-start",
      "load-end",
      "prepare",
      "executor-decision",
      "transport",
    ]);
    expect(
      mocks.acpSendMessage.mock.calls[0][2].promptMeta.executorSelection,
    ).toEqual({
      decisionKey: "chat:accepted-during-hydration",
      logicalRunId: "chat:accepted-during-hydration",
    });
    expect(mocks.acpLoadSession).toHaveBeenCalledOnce();
    expect(acquireSessionDispatchTarget(SESSION_ID)).toMatchObject({
      status: "contended",
    });

    resolveTransport?.();
    await send;
    const leaseAfterTransport = acquireSessionDispatchTarget(SESSION_ID);
    expect(leaseAfterTransport).not.toBeNull();
    leaseAfterTransport.release?.();
  });

  it("defers a real model selection during preparation until the attempt settles", async () => {
    let resolvePrepare: (() => void) | undefined;
    mocks.acpLoadSession.mockResolvedValue(undefined);
    mocks.acpPrepareSession.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolvePrepare = resolve;
      }),
    );
    const queuedMessage = {
      kind: "transport-ready",
      recordId: "selection-during-prepare",
      payload: {
        text: "finish with the attempt target",
        persona: { kind: "inherit" },
      },
    } as const;

    const send = sendQueuedPromptToExistingSessionInBackground(
      SESSION_ID,
      queuedMessage,
    );
    await vi.waitFor(() => {
      expect(mocks.acpPrepareSession).toHaveBeenCalledTimes(1);
    });

    const applySelection = beginUpdatedTargetSelection(
      "select-updated-during-prepare",
    );
    expect(
      useChatSessionStore.getState().getSession(SESSION_ID)?.executionTarget,
    ).toEqual(INITIAL_TARGET);

    resolvePrepare?.();
    await send;
    await applySelection;

    expect(mocks.acpPrepareSession).toHaveBeenNthCalledWith(
      1,
      SESSION_ID,
      INITIAL_TARGET.modelProviderId,
      "/tmp/project",
      { modelId: INITIAL_TARGET.modelId },
    );
    expect(mocks.acpPrepareSession.mock.calls.at(-1)).toEqual([
      SESSION_ID,
      UPDATED_TARGET.modelProviderId,
      "/tmp/project",
      expect.objectContaining({
        modelId: UPDATED_TARGET.modelId,
        requestId: "select-updated-during-prepare",
      }),
    ]);
    expect(mocks.acpSendMessage).toHaveBeenCalledTimes(1);
    expect(mocks.transportProviders).toEqual([INITIAL_TARGET.modelProviderId]);
    expect(
      useChatSessionStore.getState().getSession(SESSION_ID)?.executionTarget,
    ).toEqual(UPDATED_TARGET);
  });

  it("releases the attempt and applies a deferred selection after transport fails", async () => {
    let rejectTransport: ((error: Error) => void) | undefined;
    mocks.acpLoadSession.mockResolvedValue(undefined);
    mocks.acpPrepareSession.mockResolvedValue(undefined);
    mocks.acpSendMessage.mockReturnValueOnce(
      new Promise<void>((_resolve, reject) => {
        rejectTransport = reject;
      }),
    );

    const send = sendPromptToExistingSessionInBackground(
      SESSION_ID,
      "fail this attempt",
    );
    await vi.waitFor(() => {
      expect(mocks.acpSendMessage).toHaveBeenCalledTimes(1);
    });
    const applySelection = beginUpdatedTargetSelection(
      "select-updated-before-failure",
    );
    expect(
      useChatSessionStore.getState().getSession(SESSION_ID)?.executionTarget,
    ).toEqual(INITIAL_TARGET);
    rejectTransport?.(new Error("transport failed"));

    await expect(send).rejects.toThrow("transport failed");
    await applySelection;
    expect(mocks.acpSendMessage).toHaveBeenCalledTimes(1);
    expect(
      useChatSessionStore.getState().getSession(SESSION_ID)?.executionTarget,
    ).toEqual(UPDATED_TARGET);
  });
});
