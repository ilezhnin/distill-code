import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearReplayBuffer,
  getReplayBuffer,
} from "@/features/chat/hooks/replayBuffer";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { selectHarnessBrigade } from "@/features/chat/lib/harnessBrigade";
import { replaceMessagesFromSessionReplay } from "@/features/chat/lib/sessionReplayReplacement";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import handler, {
  clearMessageTracking,
  beginHistorySnapshot,
  acceptHistorySnapshot,
  failHistorySnapshot,
  parseHistoryPage,
  getReplayPerf,
  handleSessionNotification,
  reportPermissionAnswer,
} from "../acpNotificationHandler";
import { getTrackedReplayAssistantMessageId } from "../acpReplayAssistant";
import { flushBufferedStreamingUpdatesForSession } from "../liveStreamingUpdates";
import { setActiveMessageId } from "@/shared/api/acpActiveMessageTracking";
import { isLegacyReplayReplyId } from "@/shared/api/acpReplayMetadata";
import { registerPreparedSession } from "@/shared/api/acpSessionRegistry";
import {
  claimSessionPrompt,
  releaseSessionPrompt,
} from "@/features/chat/lib/sessionPromptOwnership";
import {
  noteSessionUpdate,
  sessionPulse,
} from "@/features/chat/lib/sessionPulse";
import {
  getUsageLedger,
  resetUsageLedgerForTests,
} from "@/features/stats/lib/usageLedger";
import { parseFlockRoadmap } from "@/features/conductor/flockRoadmap";
import { parseFlockWave } from "@/features/conductor/flockWave";
import { unreadProtocolBlocks } from "@/shared/lib/protocolFences";
import { getTextContent } from "@/shared/types/messages";

const workspaceObservationMocks = vi.hoisted(() => ({
  clearWorkspaceToolCallObservations: vi.fn(),
  observeWorkspaceToolCall: vi.fn(),
}));
vi.mock("../acpWorkspaceObservation", () => workspaceObservationMocks);

const imageAttachmentMocks = vi.hoisted(() => ({
  readImageAttachment: vi.fn(),
}));
vi.mock("@/shared/api/system", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/api/system")>();
  return {
    ...actual,
    readImageAttachment: imageAttachmentMocks.readImageAttachment,
  };
});

function markSessionReplayLoading(sessionId = "acp-session") {
  useChatStore.setState({
    loadingSessionIds: new Set([sessionId]),
  });
}

describe("agents that work inside another chat's session", () => {
  const row = (state: string, title = "Snow ideas") => ({
    sessionId: "agent-chat",
    cwd: "C:/work",
    title,
    updatedAt: "2026-12-24T20:32:00.000Z",
    _meta: {
      createdAt: "2026-12-24T20:32:00.000Z",
      messageCount: 1,
      harnessAgent: {
        rootSessionId: "chat",
        parentSessionId: "chat",
        agentId: "a1b2",
        kind: null,
        state,
      },
    },
  });
  const agentChat = () =>
    useChatSessionStore.getState().getSession("agent-chat");

  beforeEach(() => {
    useChatSessionStore.setState({ sessions: [] });
    useChatStore.getState().cleanupSession("agent-chat");
  });

  it("become chats as the host tells of them, and change with its word", () => {
    handler.handleHarnessAgentRows([row("running")]);
    expect(agentChat()).toMatchObject({
      title: "Snow ideas",
      harnessAgent: { rootSessionId: "chat", state: "running" },
    });

    handler.handleHarnessAgentRows([row("completed")]);
    expect(agentChat()?.harnessAgent?.state).toBe("completed");
    expect(useChatSessionStore.getState().sessions).toHaveLength(1);
  });

  it("are not lost with one row that cannot be read", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    handler.handleHarnessAgentRows([
      { ...row("dreaming"), sessionId: "unreadable" },
      row("running"),
    ]);
    expect(agentChat()?.harnessAgent?.state).toBe("running");
  });

  it("show what each was told next, after what it had answered", async () => {
    handler.handleHarnessAgentRows([row("running")]);
    const send = (
      messageId: string,
      update: Record<string, unknown>,
    ): Promise<void> =>
      handleSessionNotification({
        sessionId: "agent-chat",
        update: {
          ...update,
          _meta: {
            distill: {
              messageId,
              runId: `agent-run:${messageId}`,
              assistantMessageId: `agent-reply:${messageId}`,
              created: 1_766_608_320,
            },
          },
        } as never,
      });
    const told = (messageId: string, content: Record<string, unknown>) =>
      send(messageId, { sessionUpdate: "user_message_chunk", content });
    const answered = (messageId: string, text: string) =>
      send(messageId, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text },
      });

    await told("m1", { type: "text", text: "Draw snow." });
    await told("m1", { type: "image", data: "AA==", mimeType: "image/png" });
    await answered("m1", "Drawn.");
    await told("m2", { type: "text", text: "Now rain." });
    await answered("m2", "Raining.");
    flushBufferedStreamingUpdatesForSession("agent-chat");

    const messages =
      useChatStore.getState().messagesBySession["agent-chat"] ?? [];
    expect(
      messages.map(({ role, content }) => [
        role,
        ...content.map((block) =>
          block.type === "text" ? block.text : block.type,
        ),
      ]),
    ).toEqual([
      ["user", "Draw snow.", "image"],
      ["assistant", "Drawn."],
      ["user", "Now rain."],
      ["assistant", "Raining."],
    ]);
    expect(messages[1]?.metadata?.completionStatus).toBe("completed");
  });
});

describe("acpNotificationHandler", () => {
  it("keeps a local prompt live while an earlier request for history is still waiting", async () => {
    const sessionId = "waiting-for-the-prompt";
    const store = useChatStore.getState();
    const owner = claimSessionPrompt(sessionId);
    store.setChatState(sessionId, "streaming");
    store.setSessionLoading(sessionId, true);
    const stamp = {
      runId: "foreground",
      messageId: "original",
      assistantMessageId: "notice:steered",
    };
    try {
      await handleSessionNotification({
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Checking the result" },
          _meta: { distill: { ...stamp, eventId: 101 } },
        },
      });
      await handleSessionNotification({
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "check",
          title: "Read test results",
          status: "in_progress",
          _meta: { distill: { ...stamp, eventId: 102 } },
        },
      });
      await handleSessionNotification({
        sessionId,
        update: {
          sessionUpdate: "usage_update",
          used: 125,
          size: 2000,
          _meta: { distill: { ...stamp, eventId: 103 } },
        },
      });
      flushBufferedStreamingUpdatesForSession(sessionId);
      expect(
        store.getSessionRuntime(sessionId).tokenState?.accumulatedTotal,
      ).toBe(125);
      expect(
        useChatStore.getState().messagesBySession[sessionId],
      ).toMatchObject([
        {
          id: stamp.assistantMessageId,
          content: [
            { type: "text", text: "Checking the result" },
            { type: "toolRequest", id: "check" },
          ],
        },
      ]);
      expect(sessionPulse(sessionId)?.toolsInFlight).toBe(1);
      expect(getReplayBuffer(sessionId)).toBeUndefined();
    } finally {
      store.setSessionLoading(sessionId, false);
      releaseSessionPrompt(sessionId, owner);
      clearReplayBuffer(sessionId);
      store.cleanupSession(sessionId);
    }
  });

  it("does not mistake load metadata or a steer echo for model activity", async () => {
    const sessionId = "no-reply-yet";
    noteSessionUpdate(sessionId, { sessionUpdate: "agent_thought_chunk" }, 10);
    beginHistorySnapshot(sessionId);
    try {
      await handleSessionNotification({
        sessionId,
        update: {
          sessionUpdate: "session_info_update",
          _meta: { backgroundTasks: [] },
        },
      });
      await acceptHistorySnapshot(sessionId, {
        events: [],
        olderCursor: null,
        highWaterEventId: 1,
      });
      expect(sessionPulse(sessionId)?.lastEventAt).toBe(10);
      await handleSessionNotification({
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "" },
          _meta: { distill: { eventId: 2, steer: true } },
        },
      });
      expect(sessionPulse(sessionId)?.lastEventAt).toBe(10);
    } finally {
      await failHistorySnapshot(sessionId);
      clearReplayBuffer(sessionId);
      useChatStore.getState().cleanupSession(sessionId);
    }
  });

  it.each([
    false,
    true,
  ])("tracks a live tool when the snapshot includes its completion: %s", async (included) => {
    const sessionId = `live-tool-during-snapshot-${included}`;
    const tool = {
      sessionId,
      update: {
        sessionUpdate: "tool_call" as const,
        toolCallId: "current",
        title: "Check results",
        _meta: {
          distill: { runId: "live", eventId: 42, assistantMessageId: "reply" },
        },
      },
    };
    const done = {
      sessionId,
      update: {
        sessionUpdate: "tool_call_update" as const,
        toolCallId: "current",
        status: "completed" as const,
        _meta: {
          distill: { runId: "live", eventId: 43, assistantMessageId: "reply" },
        },
      },
    };
    beginHistorySnapshot(sessionId);
    try {
      await handleSessionNotification(tool);
      const received = sessionPulse(sessionId);
      expect(received?.toolsInFlight).toBe(1);
      const previous = {
        sessionId,
        update: {
          ...done.update,
          _meta: { distill: { runId: "old", assistantMessageId: "old-reply" } },
        },
      };
      await acceptHistorySnapshot(sessionId, {
        events: included ? [previous, tool, done] : [previous, tool],
        olderCursor: null,
        highWaterEventId: included ? 43 : 42,
      });
      expect(sessionPulse(sessionId)?.toolsInFlight).toBe(included ? 0 : 1);
      await handleSessionNotification(done);
      if (included)
        expect(sessionPulse(sessionId)?.lastEventAt).toBe(
          received?.lastEventAt,
        );
      expect(sessionPulse(sessionId)?.toolsInFlight).toBe(0);
      beginHistorySnapshot(sessionId);
      await handleSessionNotification(tool);
      expect(sessionPulse(sessionId)?.toolsInFlight).toBe(0);
    } finally {
      await failHistorySnapshot(sessionId);
      clearReplayBuffer(sessionId);
      useChatStore.getState().cleanupSession(sessionId);
    }
  });

  it("deduplicates committed live updates against a history snapshot and preserves its newer tail", async () => {
    clearMessageTracking();
    clearReplayBuffer("paged");
    useChatStore.getState().setSessionLoading("paged", true);
    const chunk = (text: string, eventId: number) => ({
      sessionId: "paged",
      update: {
        sessionUpdate: "agent_message_chunk" as const,
        content: { type: "text" as const, text },
        _meta: { distill: { assistantMessageId: "reply", eventId } },
      },
    });
    beginHistorySnapshot("paged");
    await handleSessionNotification(chunk("old", 10));
    await handleSessionNotification(chunk("new", 11));
    await acceptHistorySnapshot("paged", {
      events: [chunk("old", 10)],
      olderCursor: 1,
      highWaterEventId: 10,
    });
    await handleSessionNotification(chunk("old", 10));
    expect(getReplayBuffer("paged")?.[0].content).toEqual([
      { type: "text", text: "oldnew" },
    ]);
    clearReplayBuffer("paged");
    useChatStore.getState().setSessionLoading("paged", false);
  });

  it("keeps plugin activity out of streaming and paged text while identical ordinary messages survive", async () => {
    const sessionId = "activity";
    const exchange = (activity: boolean) => {
      const id = activity ? "job" : "regular";
      const distill = {
        messageId: id,
        assistantMessageId: `${id}-reply`,
        runId: id,
        ...(activity ? { pluginActivity: "example" } : {}),
      };
      return (["user_message_chunk", "agent_message_chunk"] as const).map(
        (sessionUpdate) => ({
          sessionId,
          update: {
            sessionUpdate,
            content: {
              type: "text" as const,
              text:
                sessionUpdate === "user_message_chunk"
                  ? "[companions:internal=sleep]"
                  : "[companions:internal=council]",
            },
            _meta: { distill },
          },
        }),
      );
    };
    const events = [...exchange(true), ...exchange(false)];
    const messages = await parseHistoryPage(sessionId, events, 42);
    const content = JSON.stringify(messages.map((message) => message.content));
    expect(content.match(/internal=sleep/g)).toHaveLength(1);
    expect(content.match(/internal=council/g)).toHaveLength(1);
    expect(content).toContain("example");
    expect(messages.map((m) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
    ]);
    for (const event of exchange(true)) await handleSessionNotification(event);
    flushBufferedStreamingUpdatesForSession(sessionId);
    expect(
      useChatStore.getState().messagesBySession[sessionId] ?? [],
    ).toHaveLength(0);
    for (const event of exchange(false)) await handleSessionNotification(event);
    flushBufferedStreamingUpdatesForSession(sessionId);
    expect(
      JSON.stringify(useChatStore.getState().messagesBySession[sessionId]),
    ).toContain("internal=council");
  });

  it("accepts cold history containing only a background job and its repeated prompt blocks", async () => {
    const sessionId = "only-activity";
    markSessionReplayLoading(sessionId);
    const distill = {
      runId: "job",
      messageId: "job",
      pluginActivity: "example",
    };
    for (const text of ["instructions", "request"]) {
      await handleSessionNotification({
        sessionId,
        update: {
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text },
          _meta: { distill },
        },
      });
    }
    await handleSessionNotification({
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "result" },
        _meta: { distill: { ...distill, assistantMessageId: "reply" } },
      },
    });
    const result = replaceMessagesFromSessionReplay(sessionId, {
      historyExpectation: "nonempty",
    });
    expect(result).toMatchObject({
      status: "replaced",
      messages: [{ id: "job", role: "system" }],
    });
  });

  it("parses an older page without replacing the active replay buffer or session state", async () => {
    const event = {
      sessionId: "paged",
      update: {
        sessionUpdate: "user_message_chunk" as const,
        content: { type: "text" as const, text: "earlier" },
        _meta: { distill: { messageId: "user-1" } },
      },
    };
    const before = useChatStore.getState().messagesBySession;
    const messages = await parseHistoryPage("paged", [event], 42);
    expect(messages[0].id).toBe("user-1");
    expect(useChatStore.getState().messagesBySession).toBe(before);
    expect(getReplayBuffer("paged:history:42")).toBeUndefined();
  });
  beforeEach(() => {
    resetUsageLedgerForTests();
    workspaceObservationMocks.clearWorkspaceToolCallObservations.mockClear();
    workspaceObservationMocks.observeWorkspaceToolCall.mockClear();
    imageAttachmentMocks.readImageAttachment.mockReset();
    imageAttachmentMocks.readImageAttachment.mockRejectedValue(
      new Error("unexpected image read"),
    );
    clearMessageTracking();
    clearReplayBuffer("acp-session");
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      queuedMessageBySession: {},
      draftsBySession: {},
      activeSessionId: null,
      isConnected: false,
      loadingSessionIds: new Set<string>(),
      scrollTargetMessageBySession: {},
    });
    useChatSessionStore.setState({
      sessions: [],
      activeSessionId: null,
      isLoading: false,
      hasHydratedSessions: true,
      isRightRailOpen: false,
      activeWorkspaceBySession: {},
    });
    useAgentStore.setState({ personas: [] });
  });

  // Reopening a chat replays every usage_update the host persisted. Feeding
  // those to the ledger moves the chat's activity to today and rewrites the
  // whole ledger once per replayed turn; only the live turn is real usage.
  it.each([
    "steer",
    "steer_failed",
    "steer_unconfirmed",
  ] as const)("replays native steering receipt %s without duplicating the input", async (delivery) => {
    markSessionReplayLoading();
    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "user_message_chunk",
        content: { type: "text", text: "background event" },
        _meta: {
          origin: "distillctl_cross_session",
          distillSenderLabel: "flock-monitor",
          distillDeliveryId: "event-1",
          distill: { messageId: "native-input", delivery: "steer_unconfirmed" },
        },
      },
    } as never);
    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "session_info_update",
        _meta: { steeringDelivery: { messageId: "native-input", delivery } },
      },
    } as never);
    const messages = getReplayBuffer("acp-session");
    expect(messages).toHaveLength(1);
    expect(messages?.[0].metadata).toMatchObject({
      delivery,
      distillSenderLabel: "flock-monitor",
      distillDeliveryId: "event-1",
    });
    expect(messages?.[0].content).toEqual([
      { type: "text", text: "background event" },
    ]);
  });

  it("does not record usage into the ledger while replaying history", async () => {
    const usageUpdate = {
      sessionUpdate: "usage_update",
      used: 1200,
      size: 200000,
      cost: { amount: 0.42, currency: "USD" },
      accumulatedInputTokens: 1000,
      accumulatedOutputTokens: 200,
    } as const;

    markSessionReplayLoading();
    await handleSessionNotification({
      sessionId: "acp-session",
      update: usageUpdate,
    } as never);

    expect(getUsageLedger().sessions["acp-session"]).toBeUndefined();
    replaceMessagesFromSessionReplay("acp-session", {
      historyExpectation: "empty",
    });
    // The chat's own context/cost readout is still restored on replay.
    expect(
      useChatStore.getState().sessionStateById["acp-session"]?.tokenState,
    ).toMatchObject({
      accumulatedTotal: 1200,
      accumulatedInput: 1000,
      accumulatedOutput: 200,
      accumulatedCost: 0.42,
      costBilling: "estimate",
    });

    useChatStore.setState({ loadingSessionIds: new Set<string>() });
    await handleSessionNotification({
      sessionId: "acp-session",
      update: usageUpdate,
    } as never);

    expect(getUsageLedger().sessions["acp-session"]).toMatchObject({
      inputTokens: 1000,
      outputTokens: 200,
      costUsd: 0.42,
      started: true,
    });
  });

  it("publishes historical usage once after replay instead of waking the chat for every update", async () => {
    markSessionReplayLoading();
    const changed = vi.fn();
    const unsubscribe = useChatStore.subscribe(
      (state) => state.sessionStateById["acp-session"]?.tokenState,
      changed,
    );
    try {
      for (let index = 1; index <= 150; index += 1) {
        await handleSessionNotification({
          sessionId: "acp-session",
          update: {
            sessionUpdate: "usage_update",
            used: index * 10,
            size: 200000,
            cost: { amount: index / 100, currency: "USD" },
          },
        } as never);
      }
      expect(changed).not.toHaveBeenCalled();
      replaceMessagesFromSessionReplay("acp-session", {
        historyExpectation: "empty",
      });
      expect(changed).toHaveBeenCalledTimes(1);
      expect(
        useChatStore.getState().sessionStateById["acp-session"]?.tokenState,
      ).toMatchObject({
        accumulatedTotal: 1500,
        contextLimit: 200000,
        accumulatedCost: 1.5,
      });
    } finally {
      unsubscribe();
    }
  });

  it("folds partial replay usage in order, including an explicit cost reset", async () => {
    const store = useChatStore.getState();
    store.updateTokenState("acp-session", {
      accumulatedInput: 100,
      accumulatedOutput: 20,
      contextLimit: 200000,
      accumulatedCost: 9,
    });
    markSessionReplayLoading();
    for (const update of [
      {
        accumulatedInputTokens: 150,
        cost: { amount: 1, currency: "USD", _meta: { billed: true } },
      },
      { accumulatedOutputTokens: 30 },
      { cost: null },
      { used: 500 },
    ]) {
      await handleSessionNotification({
        sessionId: "acp-session",
        update: { sessionUpdate: "usage_update", ...update },
      } as never);
    }
    replaceMessagesFromSessionReplay("acp-session", {
      historyExpectation: "empty",
    });
    expect(
      useChatStore.getState().sessionStateById["acp-session"]?.tokenState,
    ).toMatchObject({
      accumulatedInput: 150,
      accumulatedOutput: 30,
      accumulatedTotal: 500,
      contextLimit: 200000,
      accumulatedCost: null,
      costBilling: null,
    });
  });

  it.each([
    "failed",
    "invalid",
  ])("discards usage from a %s replay before retrying", async (outcome) => {
    markSessionReplayLoading();
    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "usage_update",
        used: 900,
        size: 200000,
        cost: { amount: 9, currency: "USD" },
      },
    } as never);
    if (outcome === "failed") {
      clearReplayBuffer("acp-session");
    } else {
      expect(
        replaceMessagesFromSessionReplay("acp-session", {
          historyExpectation: "nonempty",
        }),
      ).toEqual({ status: "invalid", reason: "empty" });
    }
    expect(
      useChatStore.getState().sessionStateById["acp-session"]?.hasUsageSnapshot,
    ).not.toBe(true);
    await handleSessionNotification({
      sessionId: "acp-session",
      update: { sessionUpdate: "usage_update", used: 10 },
    } as never);
    replaceMessagesFromSessionReplay("acp-session", {
      historyExpectation: "empty",
    });
    expect(
      useChatStore.getState().sessionStateById["acp-session"]?.tokenState,
    ).toMatchObject({
      accumulatedTotal: 10,
      contextLimit: 0,
      accumulatedCost: null,
    });
  });

  it("marks session cost billed only when usage cost meta says so", async () => {
    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "usage_update",
        used: 100,
        size: 1000,
        cost: {
          amount: 1.5,
          currency: "USD",
          _meta: { billed: true },
        },
      },
    } as never);

    expect(
      useChatStore.getState().sessionStateById["acp-session"]?.tokenState,
    ).toMatchObject({
      accumulatedCost: 1.5,
      costBilling: "billed",
    });
  });

  it("keeps assistant responses in canonical order when multiple steers arrive before the next response", async () => {
    useChatStore.getState().setMessages("acp-session", [
      {
        id: "assistant-before-steers",
        role: "assistant",
        created: 1,
        content: [{ type: "text", text: "Browser-level echo cancellation" }],
        metadata: {
          userVisible: true,
          agentVisible: true,
          completionStatus: "inProgress",
          personaId: "persona-a",
        },
      },
      {
        id: "steer-1",
        role: "user",
        created: 2,
        content: [{ type: "text", text: "is it based on the browser?" }],
        metadata: {
          userVisible: true,
          agentVisible: true,
          delivery: "steer",
        },
      },
      {
        id: "steer-2",
        role: "user",
        created: 2,
        content: [{ type: "text", text: "are we using a browser?" }],
        metadata: {
          userVisible: true,
          agentVisible: true,
          delivery: "steer",
        },
      },
    ]);
    useChatStore
      .getState()
      .setStreamingMessageId("acp-session", "assistant-before-steers");
    useChatStore.getState().setPendingInterventionBoundary("acp-session", {
      interventionMessageId: "steer-1",
    });

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "user_message_chunk",
        messageId: "steer-1",
        content: { type: "text", text: "is it based on the browser?" },
        _meta: { distill: { steer: true } },
      },
    } as never);

    const continuationMessageId =
      useChatStore.getState().getSessionRuntime("acp-session")
        .streamingMessageId ?? "";

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "assistant-after-steers",
        content: { type: "text", text: "Tauri desktop app" },
      },
    } as never);

    flushBufferedStreamingUpdatesForSession("acp-session", {
      flushSubtitle: true,
    });

    const messages = useChatStore.getState().messagesBySession["acp-session"];
    expect(messages).toMatchObject([
      { id: "assistant-before-steers", role: "assistant" },
      { id: "steer-1", role: "user" },
      { id: "steer-2", role: "user" },
      {
        id: continuationMessageId,
        role: "assistant",
        content: [{ type: "text", text: "Tauri desktop app" }],
      },
    ]);
    expect(messages[0].metadata?.completionStatus).toBe("completed");
    expect(
      useChatStore.getState().getSessionRuntime("acp-session")
        .streamingMessageId,
    ).toBe(continuationMessageId);
  });

  it("correlates overlapping delivery-before-ack steers in send order", async () => {
    useChatStore.getState().setMessages("acp-session", [
      {
        id: "local-steer-1",
        role: "user",
        created: 1,
        content: [{ type: "text", text: "first steer" }],
        metadata: {
          userVisible: true,
          agentVisible: true,
          delivery: "steering",
        },
      },
      {
        id: "local-steer-2",
        role: "user",
        created: 2,
        content: [{ type: "text", text: "second steer" }],
        metadata: {
          userVisible: true,
          agentVisible: true,
          delivery: "steering",
        },
      },
    ]);
    useChatStore.getState().setPendingInterventionBoundary("acp-session", {
      interventionMessageId: "local-steer-2",
    });

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "user_message_chunk",
        messageId: "backend-steer-1",
        content: { type: "text", text: "first steer" },
        _meta: { distill: { steer: true } },
      },
    } as never);

    expect(
      useChatStore.getState().messagesBySession["acp-session"],
    ).toMatchObject([
      { id: "backend-steer-1", metadata: { delivery: "steer" } },
      { role: "assistant" },
      { id: "local-steer-2", metadata: { delivery: "steering" } },
    ]);
    expect(
      useChatStore.getState().getSessionRuntime("acp-session")
        .pendingInterventionBoundary,
    ).toBeNull();
  });

  it("restores overlapping replayed agent-boundary steers in send order", async () => {
    markSessionReplayLoading();

    for (const [messageId, text] of [
      ["steer-replay-1", "first steer"],
      ["steer-replay-2", "second steer"],
    ]) {
      await handleSessionNotification({
        sessionId: "acp-session",
        update: {
          sessionUpdate: "user_message_chunk",
          messageId,
          content: { type: "text", text },
        },
      } as never);
    }
    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "assistant-replay-1",
        content: { type: "text", text: "First revised answer" },
        _meta: { distill: { steer: true } },
      },
    } as never);

    const replayMessages = getReplayBuffer("acp-session") ?? [];
    expect(replayMessages).toMatchObject([
      {
        id: "steer-replay-1",
        metadata: { delivery: "steer" },
      },
      { id: "steer-replay-2" },
      { id: "assistant-replay-1", role: "assistant" },
    ]);
    expect(replayMessages[1].metadata?.delivery).toBeUndefined();
  });

  it.each([
    "live",
    "replay",
  ] as const)("projects Codex subagent lifecycle events in %s", async (mode) => {
    const sessionId = "acp-session";
    registerPreparedSession(sessionId, "codex-acp", "/Users/test");
    setActiveMessageId(sessionId, "assistant-1");
    if (mode === "replay") markSessionReplayLoading();

    async function publish(activityKind: string, agentThreadId: string) {
      const toolCallId = `${activityKind}-${agentThreadId}`;
      const distill = { assistantMessageId: "assistant-1" };
      await handleSessionNotification({
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId,
          kind: "other",
          title: `Subagent ${activityKind}`,
          status: "in_progress",
          rawInput: { activityKind, agentThreadId, agentPath: "/root/review" },
          _meta: {
            distill,
            jetbrains: { air: { version: 1, subagent: true } },
          },
        },
      });
      await handleSessionNotification({
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId,
          status: "completed",
          _meta: { distill },
        },
      });
    }

    const brigade = () => {
      const messages =
        mode === "replay"
          ? getReplayBuffer(sessionId)
          : useChatStore.getState().messagesBySession[sessionId];
      return selectHarnessBrigade({
        content: messages?.flatMap((message) => message.content) ?? [],
        turnFinished: false,
      });
    };

    // Codex can publish a completed sleep as a single tool_call.
    await handleSessionNotification({
      sessionId,
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "pause",
        title: "Sleep 1250ms",
        kind: "other",
        status: "completed",
        rawInput: { durationMs: 1250 },
        _meta: { distill: { assistantMessageId: "assistant-1" } },
      },
    });

    // The collaboration call carries the task and the activity event
    // carries the name. A wait acknowledges a call, not the worker's end.
    async function collaborate(title: string, prompt: string | null) {
      await handleSessionNotification({
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: title,
          title,
          kind: "other",
          status: "completed",
          rawInput: {
            senderThreadId: "parent",
            receiverThreadIds: ["thread-a"],
            agentsStates: {},
            prompt,
          },
          _meta: { distill: { assistantMessageId: "assistant-1" } },
        },
      });
    }
    await collaborate("spawnAgent", "Review the menu");
    await publish("started", "thread-a");
    await publish("started", "thread-b");
    await collaborate("wait", null);
    const messages =
      mode === "replay"
        ? getReplayBuffer(sessionId)
        : useChatStore.getState().messagesBySession[sessionId];
    const requests = messages
      ?.flatMap((message) => message.content)
      .filter((block) => block.type === "toolRequest");
    expect(requests).toMatchObject([
      { id: "pause", status: "completed" },
      { toolName: "spawn_agent", subagentTaskLabel: "Review the menu" },
      { subagentAgentName: "review", subagentTaskLabel: "Review the menu" },
      { subagentAgentName: "review" },
      {
        toolName: "wait_agent",
        subagentAgentName: "review",
        subagentTaskLabel: "Review the menu",
      },
    ]);
    expect(requests?.[3].subagentTaskLabel).toBeUndefined();
    expect(brigade()).toMatchObject([
      {
        key: "codex:thread-a",
        name: "review",
        label: "Review the menu",
        status: "running",
      },
      { key: "codex:thread-b", name: "review", status: "running" },
    ]);

    await publish("interacted", "thread-a");
    await publish("completed", "thread-a");
    await publish("interrupted", "thread-b");
    expect(brigade()).toMatchObject([
      {
        key: "codex:thread-a",
        status: "completed",
        latestToolCallId: "completed-thread-a",
      },
      {
        key: "codex:thread-b",
        status: "cancelled",
        latestToolCallId: "interrupted-thread-b",
      },
    ]);
  });

  it("attributes a completed live tool response to the matching request when a sibling is still executing", async () => {
    // Regression: with two sibling tool requests, completing the first
    // while the second is still unpaired must label the response with the
    // first request's name. Previously the live path used the latest
    // unpaired request, which could swap names across siblings.
    registerPreparedSession("acp-session", "goose", "/Users/test");
    setActiveMessageId("acp-session", "assistant-1");

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "tool-a",
        title: "read_file",
        rawInput: { path: "/tmp/notes.md" },
      },
    } as never);

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "tool-b",
        title: "grep",
        rawInput: { pattern: "TODO" },
      },
    } as never);

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "tool-a",
        status: "completed",
        content: [
          {
            type: "content",
            content: { type: "text", text: "file contents" },
          },
        ],
      },
    } as never);

    const [message] = useChatStore.getState().messagesBySession["acp-session"];
    expect(message.content.map((block) => block.type)).toEqual([
      "toolRequest",
      "toolRequest",
      "toolResponse",
    ]);
    expect(message.content[0]).toMatchObject({
      type: "toolRequest",
      id: "tool-a",
      name: "read_file",
      status: "completed",
    });
    expect(message.content[1]).toMatchObject({
      type: "toolRequest",
      id: "tool-b",
      name: "grep",
      status: "in_progress",
    });
    expect(message.content[2]).toMatchObject({
      type: "toolResponse",
      id: "tool-a",
      name: "read_file",
      result: "file contents",
      isError: false,
    });
  });

  it("does not redirect a late chunk with its original message id into the current stream", async () => {
    registerPreparedSession("acp-session", "goose", "/Users/test");
    claimSessionPrompt("acp-session");
    setActiveMessageId("acp-session", "assistant-1");

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "assistant-1",
        content: { type: "text", text: "first response" },
      },
    } as never);
    flushBufferedStreamingUpdatesForSession("acp-session");

    const firstMessages =
      useChatStore.getState().messagesBySession["acp-session"] ?? [];
    useChatStore.setState((state) => ({
      ...state,
      messagesBySession: {
        ...state.messagesBySession,
        "acp-session": [
          ...firstMessages,
          {
            id: "assistant-2",
            role: "assistant",
            created: Date.now(),
            content: [],
            metadata: {
              userVisible: true,
              agentVisible: true,
              completionStatus: "inProgress",
            },
          },
        ],
      },
    }));
    useChatStore.getState().setStreamingMessageId("acp-session", "assistant-2");
    claimSessionPrompt("acp-session");

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "assistant-1",
        content: { type: "text", text: " late stale text" },
      },
    } as never);
    flushBufferedStreamingUpdatesForSession("acp-session");

    const messages = useChatStore.getState().messagesBySession["acp-session"];
    expect(
      messages.find((message) => message.id === "assistant-1")?.content,
    ).toEqual([{ type: "text", text: "first response" }]);
    expect(
      messages.find((message) => message.id === "assistant-2")?.content,
    ).toEqual([]);
    expect(
      useChatStore.getState().getSessionRuntime("acp-session")
        .streamingMessageId,
    ).toBe("assistant-2");
  });

  it("keeps the output a running tool has reported so far on its request", async () => {
    registerPreparedSession("acp-session", "goose", "/Users/test");
    setActiveMessageId("acp-session", "assistant-1");
    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "tool-a",
        title: "bash",
        rawInput: { command: "python build.py" },
      },
    } as never);
    const reported = (text: string) =>
      ({
        sessionId: "acp-session",
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "tool-a",
          status: "in_progress",
          content: [{ type: "content", content: { type: "text", text } }],
        },
      }) as never;

    await handleSessionNotification(reported("mat: 4000 materials\n"));
    let [message] = useChatStore.getState().messagesBySession["acp-session"];
    expect(message.content[0]).toMatchObject({
      type: "toolRequest",
      id: "tool-a",
      status: "in_progress",
      terminalOutput: "mat: 4000 materials\n",
    });
    // Each report is the whole output so far: it replaces, never appends.
    await handleSessionNotification(
      reported("mat: 4000 materials\nmat: 10000 materials\n"),
    );
    [message] = useChatStore.getState().messagesBySession["acp-session"];
    expect(message.content[0]).toMatchObject({
      terminalOutput: "mat: 4000 materials\nmat: 10000 materials\n",
    });
    expect(message.content.map((block) => block.type)).toEqual(["toolRequest"]);

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "tool-a",
        status: "completed",
        content: [
          {
            type: "content",
            content: { type: "text", text: "mat: 30000 materials\ndone\n" },
          },
        ],
      },
    } as never);
    [message] = useChatStore.getState().messagesBySession["acp-session"];
    expect(message.content[0]).toMatchObject({ status: "completed" });
    expect(message.content[1]).toMatchObject({
      type: "toolResponse",
      id: "tool-a",
      result: "mat: 30000 materials\ndone\n",
      isError: false,
    });
  });

  it("preserves structured tool output when ACP provides rawOutput", async () => {
    registerPreparedSession(
      "acp-session",
      "goose",
      "/Users/aharvard/.goose/artifacts",
    );
    setActiveMessageId("acp-session", "assistant-1");

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "tool-1",
        title: "mcp_app_bench__inspect_host_info",
      },
    } as never);

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "tool-1",
        status: "completed",
        content: [
          {
            type: "content",
            content: {
              type: "text",
              text: "Opened the Host Info inspector.",
            },
          },
        ],
        rawOutput: {
          inspector: "host-info",
          supported: true,
        },
      },
    } as never);

    const [message] = useChatStore.getState().messagesBySession["acp-session"];
    expect(message.content[1]).toMatchObject({
      type: "toolResponse",
      id: "tool-1",
      result: "Opened the Host Info inspector.",
      structuredContent: {
        inspector: "host-info",
        supported: true,
      },
      isError: false,
    });
  });

  it("inlines a tool-written image file from rawOutput", async () => {
    const path = "C:\\Users\\Example\\.grok\\sessions\\cwd\\images\\1.jpg";
    imageAttachmentMocks.readImageAttachment.mockResolvedValue({
      base64: "Zm9v",
      mimeType: "image/jpeg",
    });
    registerPreparedSession("acp-session", "grok-acp", "/tmp/artifacts");
    setActiveMessageId("acp-session", "assistant-1");

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "tool-image",
        title: "image_gen",
      },
    } as never);

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "tool-image",
        status: "completed",
        content: [
          {
            type: "content",
            content: {
              type: "text",
              text: JSON.stringify({
                path,
                filename: "1.jpg",
                session_folder: "images",
              }),
            },
          },
        ],
        rawOutput: {
          type: "ImageGen",
          path,
          filename: "1.jpg",
          session_folder: "images",
        },
      },
    } as never);

    const [message] = useChatStore.getState().messagesBySession["acp-session"];
    expect(message.content.map((block) => block.type)).toEqual([
      "toolRequest",
      "toolResponse",
      "image",
    ]);
    expect(message.content[2]).toMatchObject({
      type: "image",
      data: "Zm9v",
      mimeType: "image/jpeg",
      uri: path,
    });
    expect(imageAttachmentMocks.readImageAttachment).toHaveBeenCalledWith(path);
  });

  it("keeps an inline tool image before the text that streams after it", async () => {
    // The ACP SDK does not wait for a handler before starting the next one,
    // so an image that already came with its bytes is placed at once.
    markSessionReplayLoading();
    const updates = [
      {
        sessionUpdate: "tool_call",
        messageId: "assistant-replay-1",
        toolCallId: "tool-image",
        title: "generate_image",
      },
      {
        sessionUpdate: "tool_call_update",
        messageId: "assistant-replay-1",
        toolCallId: "tool-image",
        status: "completed",
        content: [
          {
            type: "content",
            content: { type: "image", mimeType: "image/png", data: "Zm9v" },
          },
        ],
      },
      {
        sessionUpdate: "agent_message_chunk",
        messageId: "assistant-replay-1",
        content: { type: "text", text: "Here it is" },
      },
    ];
    const handled = updates.map((update) =>
      handleSessionNotification({
        sessionId: "acp-session",
        update,
      } as never),
    );
    await Promise.all(handled);

    replaceMessagesFromSessionReplay("acp-session", {
      historyExpectation: "nonempty",
    });
    const [message] = useChatStore.getState().messagesBySession["acp-session"];
    expect(message.content.map((block) => block.type)).toEqual([
      "toolRequest",
      "toolResponse",
      "image",
      "text",
    ]);
    expect(imageAttachmentMocks.readImageAttachment).not.toHaveBeenCalled();
  });

  it("adds a replayed tool image whose file loads after the replay was committed", async () => {
    // The ACP SDK does not wait for this handler, so the host's load response
    // can commit the replay while the image file is still being read.
    const path = "C:\\Users\\Example\\.grok\\sessions\\cwd\\images\\1.jpg";
    let finishRead: (payload: { base64: string; mimeType: string }) => void =
      () => {};
    imageAttachmentMocks.readImageAttachment.mockReturnValue(
      new Promise((resolve) => {
        finishRead = resolve;
      }),
    );
    markSessionReplayLoading();
    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "assistant-replay-1",
        content: { type: "text", text: "Drawing it" },
      },
    } as never);
    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "tool-image",
        title: "image_gen",
      },
    } as never);
    const imageUpdate = handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "tool-image",
        status: "completed",
        rawOutput: { type: "ImageGen", path, filename: "1.jpg" },
      },
    } as never);

    replaceMessagesFromSessionReplay("acp-session", {
      historyExpectation: "nonempty",
    });
    useChatStore.setState({ loadingSessionIds: new Set<string>() });
    const [committed] =
      useChatStore.getState().messagesBySession["acp-session"];
    finishRead({ base64: "Zm9v", mimeType: "image/jpeg" });
    await imageUpdate;

    const [message] = useChatStore.getState().messagesBySession["acp-session"];
    expect(message.content.at(-1)).toMatchObject({
      type: "image",
      data: "Zm9v",
      uri: path,
    });
    // Added through the store, not by mutating what it already holds.
    expect(committed.content.some((block) => block.type === "image")).toBe(
      false,
    );
  });

  it("replay preserves ordered user text and image chunks", async () => {
    const replaySessionId = "replay-user-image-session";
    useChatStore.setState({
      loadingSessionIds: new Set<string>([replaySessionId]),
    });

    await handleSessionNotification({
      sessionId: replaySessionId,
      update: {
        sessionUpdate: "user_message_chunk",
        messageId: "user-1",
        content: {
          type: "text",
          text: "what is in this image?",
        },
      },
    } as never);

    await handleSessionNotification({
      sessionId: replaySessionId,
      update: {
        sessionUpdate: "user_message_chunk",
        messageId: "user-1",
        content: {
          type: "image",
          data: "iVBORw0KGgo=",
          mimeType: "image/png",
        },
      },
    } as never);

    const buffer = getReplayBuffer(replaySessionId);
    expect(buffer).toHaveLength(1);
    expect(buffer?.[0]).toMatchObject({
      id: "user-1",
      role: "user",
      content: [
        { type: "text", text: "what is in this image?" },
        { type: "image", data: "iVBORw0KGgo=", mimeType: "image/png" },
      ],
      metadata: {
        userVisible: true,
        agentVisible: true,
      },
    });
  });

  it("replay keeps image-only user messages visible", async () => {
    const replaySessionId = "replay-user-image-only-session";
    useChatStore.setState({
      loadingSessionIds: new Set<string>([replaySessionId]),
    });

    await handleSessionNotification({
      sessionId: replaySessionId,
      update: {
        sessionUpdate: "user_message_chunk",
        messageId: "user-image-only",
        content: {
          type: "image",
          uri: "file:///tmp/screenshot.png",
          mimeType: "image/png",
        },
      },
    } as never);

    const buffer = getReplayBuffer(replaySessionId);
    expect(buffer).toHaveLength(1);
    expect(buffer?.[0]).toMatchObject({
      id: "user-image-only",
      role: "user",
      content: [
        {
          type: "image",
          uri: "file:///tmp/screenshot.png",
          mimeType: "image/png",
        },
      ],
      metadata: {
        userVisible: true,
        agentVisible: true,
      },
    });
  });

  it("replays two turns with a steer as prompt, reply, steer, reply", async () => {
    markSessionReplayLoading();
    const turn = (
      sessionUpdate: string,
      distill: Record<string, unknown>,
      extra: Record<string, unknown>,
    ) => ({
      sessionId: "acp-session",
      update: { sessionUpdate, ...extra, _meta: { distill } },
    });
    const firstTurn = { messageId: "user-1", assistantMessageId: "reply-1" };
    const steeredTurn = { messageId: "user-2", assistantMessageId: "reply-2" };

    for (const notification of [
      turn(
        "user_message_chunk",
        { messageId: "user-1" },
        { content: { type: "text", text: "write a poem" } },
      ),
      turn("agent_thought_chunk", firstTurn, {
        content: { type: "text", text: "thinking" },
      }),
      turn("agent_message_chunk", firstTurn, {
        content: { type: "text", text: "Roses " },
      }),
      turn("tool_call", firstTurn, { toolCallId: "tool-1", title: "search" }),
      turn("tool_call_update", firstTurn, {
        toolCallId: "tool-1",
        status: "completed",
      }),
      turn("agent_message_chunk", firstTurn, {
        content: { type: "text", text: "are red" },
      }),
      turn(
        "user_message_chunk",
        { messageId: "user-2", steer: true },
        { content: { type: "text", text: "make it shorter" } },
      ),
      turn("agent_message_chunk", steeredTurn, {
        content: { type: "text", text: "Roses." },
      }),
    ]) {
      await handleSessionNotification(notification as never);
    }

    const replayMessages = getReplayBuffer("acp-session") ?? [];
    expect(replayMessages.map(({ id, role }) => ({ id, role }))).toEqual([
      { id: "user-1", role: "user" },
      { id: "reply-1", role: "assistant" },
      { id: "user-2", role: "user" },
      { id: "reply-2", role: "assistant" },
    ]);
    expect(replayMessages[1].content.map((block) => block.type)).toEqual([
      "thinking",
      "text",
      "toolRequest",
      "toolResponse",
      "text",
    ]);
    expect(replayMessages[1].metadata?.completionStatus).toBe("completed");
    expect(replayMessages[2].metadata?.delivery).toBe("steer");
    expect(replayMessages[3].content).toEqual([
      { type: "text", text: "Roses." },
    ]);
  });

  it("replays history without reply ids as one reply per prompt", async () => {
    markSessionReplayLoading();

    for (const [sessionUpdate, text] of [
      ["user_message_chunk", "hi"],
      ["agent_message_chunk", "hel"],
      ["agent_message_chunk", "lo"],
    ]) {
      await handleSessionNotification({
        sessionId: "acp-session",
        update: {
          sessionUpdate,
          content: { type: "text", text },
          _meta: { distill: { messageId: "user-1" } },
        },
      } as never);
    }

    expect(getReplayBuffer("acp-session")).toMatchObject([
      { id: "user-1", role: "user", content: [{ type: "text", text: "hi" }] },
      {
        id: "user-1:reply",
        role: "assistant",
        content: [{ type: "text", text: "hello" }],
      },
    ]);
  });

  it("gives an id-less reply the same derived id on every load", async () => {
    // A random id read as a brand-new reply on each load, so a fence in it
    // (a wave plan, a memory, a task) was acted on again after every restart.
    const load = async () => {
      clearMessageTracking();
      clearReplayBuffer("acp-session");
      markSessionReplayLoading();
      for (const [sessionUpdate, text] of [
        ["user_message_chunk", "hi"],
        ["agent_message_chunk", "hel"],
        ["agent_message_chunk", "lo"],
      ]) {
        await handleSessionNotification({
          sessionId: "acp-session",
          update: { sessionUpdate, content: { type: "text", text } },
        } as never);
      }
      return (getReplayBuffer("acp-session") ?? []).filter(
        (message) => message.role === "assistant",
      );
    };

    const first = await load();
    const second = await load();

    expect(first).toHaveLength(1);
    expect(first[0].content).toEqual([{ type: "text", text: "hello" }]);
    expect(second.map((message) => message.id)).toEqual(
      first.map((message) => message.id),
    );
    expect(isLegacyReplayReplyId(first[0].id)).toBe(true);
  });

  it("does not repeat a steered prompt whose live echo overlaps a load", async () => {
    markSessionReplayLoading();
    const steerBlock = {
      sessionUpdate: "user_message_chunk",
      content: { type: "text", text: "make it shorter" },
      _meta: { distill: { messageId: "user-2", steer: true } },
    };

    await handleSessionNotification({
      sessionId: "acp-session",
      update: steerBlock,
    } as never);
    await handleSessionNotification({
      sessionId: "acp-session",
      update: { ...steerBlock, messageId: "user-2" },
    } as never);

    expect(getReplayBuffer("acp-session")).toMatchObject([
      {
        id: "user-2",
        content: [{ type: "text", text: "make it shorter" }],
        metadata: { delivery: "steer" },
      },
    ]);
    expect(getReplayBuffer("acp-session")?.[0].content).toHaveLength(1);
  });

  it("continues a replayed reply when its live stream resumes after a load", async () => {
    useChatStore.getState().setMessages("acp-session", [
      {
        id: "user-1",
        role: "user",
        created: 1,
        content: [{ type: "text", text: "write a poem" }],
        metadata: { userVisible: true, agentVisible: true },
      },
      {
        id: "reply-1",
        role: "assistant",
        created: 2,
        content: [{ type: "text", text: "Roses " }],
        metadata: {
          userVisible: true,
          agentVisible: true,
          completionStatus: "inProgress",
        },
      },
    ]);

    await handleSessionNotification({
      sessionId: "acp-session",
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "are red" },
        _meta: {
          distill: { messageId: "user-1", assistantMessageId: "reply-1" },
        },
      },
    } as never);
    flushBufferedStreamingUpdatesForSession("acp-session");

    const messages = useChatStore.getState().messagesBySession["acp-session"];
    expect(messages).toHaveLength(2);
    expect(messages[1].content).toEqual([
      { type: "text", text: "Roses are red" },
    ]);
  });

  describe("a reply whose agent numbers its own messages", () => {
    // One turn as claude-acp and codex-acp send it, and as the host stores
    // it: text and thoughts carry the provider's message id, a new one after
    // every tool call; a tool call carries none; the host stamps the turn's
    // reply id on all of them.
    const distill = { messageId: "user-1", assistantMessageId: "reply-1" };
    const turn = [
      {
        sessionUpdate: "agent_thought_chunk",
        messageId: "msg_1",
        content: { type: "text", text: "Check what is running first." },
        _meta: { distill },
      },
      {
        sessionUpdate: "agent_message_chunk",
        messageId: "msg_1",
        content: { type: "text", text: "Checking the waves. " },
        _meta: { distill },
      },
      {
        sessionUpdate: "tool_call",
        toolCallId: "tool-1",
        title: "flockctl wave list",
        status: "in_progress",
        _meta: { distill },
      },
      {
        sessionUpdate: "tool_call_update",
        toolCallId: "tool-1",
        status: "completed",
        _meta: { distill },
      },
      {
        sessionUpdate: "agent_message_chunk",
        messageId: "msg_2",
        content: {
          type: "text",
          text: "Nothing is running; here is the plan.",
        },
        _meta: { distill },
      },
    ];

    async function deliver(updates: readonly object[]) {
      for (const update of updates) {
        await handleSessionNotification({
          sessionId: "acp-session",
          update,
        } as never);
      }
    }

    it("streams into one message under the host's reply id", async () => {
      registerPreparedSession("acp-session", "claude-acp", "/Users/test");
      setActiveMessageId("acp-session", "renderer-made-id");

      await deliver(turn);
      flushBufferedStreamingUpdatesForSession("acp-session");

      const messages = useChatStore.getState().messagesBySession["acp-session"];
      expect(messages.map((message) => message.id)).toEqual(["reply-1"]);
      expect(messages[0].content.map((block) => block.type)).toEqual([
        "thinking",
        "text",
        "toolRequest",
        "toolResponse",
        "text",
      ]);
    });

    it("comes back from the log under the id it streamed under", async () => {
      // The id a wave plan, a memory fence or a recall question in this reply
      // was filed under while it streamed. Read again under any other id, the
      // reply was new to all of them, and the plan started a second wave.
      registerPreparedSession("acp-session", "claude-acp", "/Users/test");
      await deliver(turn);
      flushBufferedStreamingUpdatesForSession("acp-session");
      const live = useChatStore.getState().messagesBySession["acp-session"];

      markSessionReplayLoading();
      await deliver(turn);
      const replayed = getReplayBuffer("acp-session") ?? [];

      expect(replayed.map((message) => message.id)).toEqual(
        live.map((message) => message.id),
      );
      expect(replayed.map((message) => message.id)).toEqual(["reply-1"]);
    });

    it("remembers the first and the latest of the agent's ids on replay", async () => {
      // What the reply went by before the host's id came first: the first
      // while it streamed, the latest once its chat had been read again.
      markSessionReplayLoading();
      await deliver([
        ...turn,
        {
          sessionUpdate: "agent_message_chunk",
          messageId: "msg_3",
          content: { type: "text", text: " Done." },
          _meta: { distill },
        },
      ]);

      const [reply] = getReplayBuffer("acp-session") ?? [];
      expect(reply.metadata?.agentMessageIds).toEqual(["msg_1", "msg_3"]);
    });

    it("keeps the agent's id for a reply the host never named", async () => {
      markSessionReplayLoading();
      await deliver([
        {
          sessionUpdate: "agent_message_chunk",
          messageId: "agent-msg-7",
          content: { type: "text", text: "From another app's history." },
        },
      ]);

      const [reply] = getReplayBuffer("acp-session") ?? [];
      expect(reply.id).toBe("agent-msg-7");
      expect(reply.metadata?.agentMessageIds).toBeUndefined();
    });

    it.each([
      "live-same-frame",
      "live-separate-frames",
      "replay",
    ] as const)("separates consecutive commentary and final_answer items without a tool call (%s) so protocol fences stay top-level", async (mode) => {
      const waveAndRoadmap = [
        "```distill-wave",
        '{"steps":[{"role":"scout","label":"Inspect","subtask":"Check state","access":[]}]}',
        "```",
        "",
        "```distill-roadmap",
        '{"goal":"Ship cleanly","status":"in-progress","stages":[{"title":"Inspect","status":"active"}]}',
        "```",
      ].join("\n");

      const commentaryChunks = [
        {
          sessionUpdate: "agent_message_chunk",
          messageId: "msg_commentary",
          content: { type: "text", text: "Found 18 finished chats; " },
          _meta: {
            distill,
            jetbrains: { air: { version: 1, phase: "commentary" } },
          },
        },
        {
          sessionUpdate: "agent_message_chunk",
          messageId: "msg_commentary",
          content: {
            type: "text",
            text: "two unresolved sessions stay open.",
          },
          _meta: {
            distill,
            jetbrains: { air: { version: 1, phase: "commentary" } },
          },
        },
      ];
      const finalChunks = [
        {
          sessionUpdate: "agent_message_chunk",
          messageId: "msg_final",
          content: { type: "text", text: waveAndRoadmap.slice(0, 18) },
          _meta: {
            distill,
            jetbrains: { air: { version: 1, phase: "final_answer" } },
          },
        },
        {
          sessionUpdate: "agent_message_chunk",
          messageId: "msg_final",
          content: { type: "text", text: waveAndRoadmap.slice(18) },
          _meta: {
            distill,
            jetbrains: { air: { version: 1, phase: "final_answer" } },
          },
        },
      ];

      let replyText = "";
      if (mode === "replay") {
        markSessionReplayLoading();
        await deliver([...commentaryChunks, ...finalChunks]);
        const [reply] = getReplayBuffer("acp-session") ?? [];
        replyText = getTextContent(reply);
      } else {
        registerPreparedSession("acp-session", "codex-acp", "/Users/test");
        await deliver(commentaryChunks);
        if (mode === "live-separate-frames") {
          flushBufferedStreamingUpdatesForSession("acp-session");
        }
        await deliver(finalChunks);
        flushBufferedStreamingUpdatesForSession("acp-session");
        const [reply] =
          useChatStore.getState().messagesBySession["acp-session"] ?? [];
        replyText = getTextContent(reply);
      }

      expect(replyText).toBe(
        `Found 18 finished chats; two unresolved sessions stay open.\n\n${waveAndRoadmap}`,
      );
      const wave = parseFlockWave(replyText);
      expect(wave.kind).toBe("plan");
      const roadmap = parseFlockRoadmap(replyText);
      expect(roadmap.kind).toBe("roadmap");
      expect(unreadProtocolBlocks(replyText, "distill-roadmap")).toEqual([]);
    });

    it.each([
      "live",
      "replay",
    ] as const)("separates distinct providerMessageId items on self-started turns (%s) where messageId was rewritten to the host reply id", async (mode) => {
      const autonomousDistill = {
        messageId: "user-1",
        assistantMessageId: "steered-reply",
        runId: "auto-run-1",
        autonomous: true,
        autonomousFinished: false,
      };
      const updates = [
        {
          sessionUpdate: "agent_message_chunk",
          messageId: "steered-reply",
          content: {
            type: "text",
            text: "Comparison now requires identical RNG state.",
          },
          _meta: {
            distill: autonomousDistill,
            providerMessageId: "msg_auto_1",
            jetbrains: { air: { version: 1, phase: "commentary" } },
          },
        },
        {
          sessionUpdate: "agent_message_chunk",
          messageId: "steered-reply",
          content: {
            type: "text",
            text: '```distill-wave\n{"steps":[{"role":"qa","subtask":"Verify RNG","access":[]}]}\n```',
          },
          _meta: {
            distill: autonomousDistill,
            providerMessageId: "msg_auto_2",
            jetbrains: { air: { version: 1, phase: "final_answer" } },
          },
        },
      ];

      let replyText = "";
      if (mode === "replay") {
        markSessionReplayLoading();
        await deliver(updates);
        const [reply] = getReplayBuffer("acp-session") ?? [];
        replyText = getTextContent(reply);
      } else {
        registerPreparedSession("acp-session", "codex-acp", "/Users/test");
        await deliver(updates);
        flushBufferedStreamingUpdatesForSession("acp-session");
        const [reply] =
          useChatStore.getState().messagesBySession["acp-session"] ?? [];
        replyText = getTextContent(reply);
      }

      expect(parseFlockWave(replyText)).toMatchObject({
        kind: "plan",
        steps: [{ role: "qa", subtask: "Verify RNG" }],
      });
    });
  });
});

// The app answers permission requests itself. A `cancelled` answer ends the
// harness's turn, so the transcript has to say what happened — otherwise the
// operator sees a turn that stopped for no visible reason.
describe("permission answers the operator never saw", () => {
  beforeEach(() => {
    useChatStore.setState({ messagesBySession: {} });
  });

  it("records a system notice when the app could only cancel the request", () => {
    reportPermissionAnswer({
      sessionId: "acp-session",
      toolLabel: "Bash(rm -rf /)",
      answer: "cancelled",
    });

    const messages =
      useChatStore.getState().messagesBySession["acp-session"] ?? [];
    expect(messages).toHaveLength(1);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content[0]).toMatchObject({
      type: "systemNotification",
      notificationType: "warning",
      text: expect.stringContaining("Bash(rm -rf /)"),
    });
  });
});

describe("per-session tracking", () => {
  const SESSION = "released-session";

  beforeEach(() => {
    clearMessageTracking();
    clearReplayBuffer(SESSION);
    workspaceObservationMocks.clearWorkspaceToolCallObservations.mockClear();
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      loadingSessionIds: new Set<string>(),
    });
  });

  async function replayReply(): Promise<void> {
    useChatStore.getState().setSessionLoading(SESSION, true);
    await handleSessionNotification({
      sessionId: SESSION,
      update: {
        sessionUpdate: "agent_message_chunk",
        messageId: "reply-1",
        content: { type: "text", text: "Still working" },
      },
    } as never);
  }

  it("drops a replay's bookkeeping once its loader clears the loading flag", async () => {
    await replayReply();
    expect(getReplayPerf(SESSION)).toMatchObject({ count: 1 });

    replaceMessagesFromSessionReplay(SESSION, {
      historyExpectation: "nonempty",
    });
    useChatStore.getState().setSessionLoading(SESSION, false);

    expect(getReplayPerf(SESSION)).toBeNull();
    // The open reply stays tracked past the replay: the update that later
    // reports the run over completes it through this id.
    expect(getTrackedReplayAssistantMessageId(SESSION)).toBe("reply-1");
  });

  it("forgets a session's tracking when the chat store cleans it up", async () => {
    await replayReply();
    replaceMessagesFromSessionReplay(SESSION, {
      historyExpectation: "nonempty",
    });
    useChatStore.getState().setSessionLoading(SESSION, false);

    useChatStore.getState().cleanupSession(SESSION);

    expect(getTrackedReplayAssistantMessageId(SESSION)).toBeNull();
    expect(
      workspaceObservationMocks.clearWorkspaceToolCallObservations,
    ).toHaveBeenCalledWith(SESSION);
  });

  it("coalesces a completed live tool_call_update into a single transcript store write", async () => {
    const sessionId = "live-coalesced-tool";
    await handleSessionNotification({
      sessionId,
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "call-1",
        title: "Terminal",
        _meta: { distill: { assistantMessageId: "reply-1" } },
      },
    });
    let messageStoreWrites = 0;
    const unsub = useChatStore.subscribe(
      (state) => state.messagesBySession,
      () => {
        messageStoreWrites += 1;
      },
    );
    try {
      await handleSessionNotification({
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "call-1",
          title: "Run focused tests",
          kind: "execute",
          rawInput: { command: "pnpm vitest run" },
          status: "completed",
          _meta: {
            claudeCode: { toolName: "Bash" },
            terminal_output_delta: { data: "All green\n" },
            distill: { assistantMessageId: "reply-1" },
          },
        } as never,
      });
    } finally {
      unsub();
    }

    expect(messageStoreWrites).toBe(1);
    const content =
      useChatStore.getState().messagesBySession[sessionId]?.[0]?.content ?? [];
    expect(content).toEqual([
      expect.objectContaining({
        type: "toolRequest",
        id: "call-1",
        name: "Run focused tests",
        toolName: "Bash",
        toolKind: "execute",
        status: "completed",
        terminalOutput: "All green\n",
      }),
      expect.objectContaining({
        type: "toolResponse",
        id: "call-1",
        name: "Run focused tests",
        result: "All green\n",
        isError: false,
      }),
    ]);
  });

  it.each([
    "live",
    "replay",
  ])("attributes interleaved Claude tools to their named parent during %s", async (source) => {
    const sessionId = `nested-tools-${source}`;
    const call = (
      toolCallId: string,
      toolName: string,
      rawInput: Record<string, string>,
      parentToolUseId?: string,
    ) => ({
      sessionId,
      update: {
        sessionUpdate: "tool_call" as const,
        toolCallId,
        title: toolName,
        rawInput,
        _meta: {
          claudeCode: { toolName, parentToolUseId },
          distill: { assistantMessageId: "reply" },
        },
      },
    });
    const events = [
      call("one", "Agent", { name: "Scout", description: "Review changes" }),
      call("two", "Agent", { name: "Builder", description: "Compile app" }),
      call("three", "Read", { file_path: "README.md" }, "one"),
      call("four", "Skill", { skill: "claude-api" }, "two"),
      call("five", "Read", { file_path: "notes.md" }, "unknown"),
    ];
    if (source === "replay") {
      useChatStore.getState().setSessionLoading(sessionId, true);
      beginHistorySnapshot(sessionId);
      await acceptHistorySnapshot(sessionId, {
        events,
        olderCursor: null,
        highWaterEventId: events.length,
      });
      replaceMessagesFromSessionReplay(sessionId, {
        historyExpectation: "nonempty",
      });
      useChatStore.getState().setSessionLoading(sessionId, false);
    } else {
      for (const event of events) await handleSessionNotification(event);
    }
    const requests = useChatStore
      .getState()
      .messagesBySession[sessionId]?.flatMap((m) => m.content);
    expect(requests?.[2]).toMatchObject({
      subagentAgentName: "Scout",
      subagentTaskLabel: "Review changes",
    });
    expect(requests?.[3]).toMatchObject({
      subagentAgentName: "Builder",
      subagentTaskLabel: "Compile app",
    });
    expect(requests?.[4]).not.toHaveProperty("subagentAgentName");
  });

  it("replays large multi-hundred tool snapshots in indexed order", async () => {
    const sessionId = "large-tool-replay";
    useChatStore.getState().setSessionLoading(sessionId, true);
    beginHistorySnapshot(sessionId);
    const toolCount = 600;
    const events = [];
    for (let i = 0; i < toolCount; i += 1) {
      events.push({
        sessionId,
        update: {
          sessionUpdate: "tool_call" as const,
          toolCallId: `tool-${i}`,
          title: `Step ${i}`,
          _meta: {
            terminal_output: { data: `start-${i};` },
            distill: { assistantMessageId: "big-reply", eventId: i + 1 },
          },
        },
      });
    }
    for (let i = toolCount - 1; i >= 0; i -= 1) {
      events.push({
        sessionId,
        update: {
          sessionUpdate: "tool_call_update" as const,
          toolCallId: `tool-${i}`,
          status: "completed" as const,
          _meta: {
            terminal_output_delta: { data: `end-${i}` },
            distill: {
              assistantMessageId: "big-reply",
              eventId: toolCount + (toolCount - i),
            },
          },
        },
      });
    }

    const accepted = await acceptHistorySnapshot(sessionId, {
      events: events as never,
      olderCursor: null,
      highWaterEventId: toolCount * 2,
    });
    expect(accepted).toBe(true);
    replaceMessagesFromSessionReplay(sessionId, {
      historyExpectation: "nonempty",
    });
    useChatStore.getState().setSessionLoading(sessionId, false);

    const message = useChatStore.getState().messagesBySession[sessionId]?.[0];
    expect(message?.content).toHaveLength(toolCount * 2);
    expect(message?.content[0]).toMatchObject({
      type: "toolRequest",
      id: "tool-0",
      status: "completed",
      terminalOutput: "start-0;end-0",
    });
    expect(message?.content[toolCount]).toMatchObject({
      type: "toolResponse",
      id: `tool-${toolCount - 1}`,
      result: `start-${toolCount - 1};end-${toolCount - 1}`,
    });
  });
});
