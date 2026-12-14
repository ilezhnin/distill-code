import { beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "../../stores/chatStore";
import { useBackgroundTasksStore } from "../../stores/backgroundTasksStore";
import { useChatSessionStore } from "../../stores/chatSessionStore";
import { forgetSelfStartedTurnQueue } from "../../lib/selfStartedTurnQueue";
import {
  acceptHistorySnapshot,
  beginHistorySnapshot,
  clearMessageTracking,
  failHistorySnapshot,
  handleSessionNotification,
} from "../acpNotificationHandler";
import {
  clearReplayBuffer,
  getBufferedMessage,
} from "../../hooks/replayBuffer";
import { flushBufferedStreamingUpdatesForSession } from "../liveStreamingUpdates";
import {
  claimSessionPrompt,
  ownsSessionPrompt,
  getSessionPromptOwner,
  releaseSessionPrompt,
} from "../../lib/sessionPromptOwnership";

const mockAcpSteerMessage = vi.hoisted(() => vi.fn());

vi.mock("@/shared/api/acp", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/api/acp")>()),
  acpSteerMessage: (...args: unknown[]) => mockAcpSteerMessage(...args),
}));

vi.mock("@/features/chat/lib/ownedTaskDispatch", () => ({
  reconcileOwnedTaskSession: vi.fn(async () => false),
}));

const sessionId = "background-example";
const meta = (finished = false) => ({
  distill: {
    messageId: "user",
    assistantMessageId: "followup",
    runId: "background-run",
    autonomous: true,
    autonomousFinished: finished,
  },
});
const send = (update: Record<string, unknown>) =>
  handleSessionNotification({ sessionId, update } as never);

describe("ordinary chat background work", () => {
  beforeEach(() => {
    clearMessageTracking();
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      loadingSessionIds: new Set(),
    });
    useBackgroundTasksStore.setState({ bySession: {}, dismissedBySession: {} });
  });

  it("shows and completes an autonomous reply after the user prompt has already returned", async () => {
    useChatStore.getState().addMessage(sessionId, {
      id: "foreground",
      role: "assistant",
      created: 1,
      content: [{ type: "text", text: "Packing in the background." }],
      metadata: {
        completionStatus: "completed",
        userVisible: true,
        agentVisible: true,
      },
    });
    await send({
      sessionUpdate: "agent_thought_chunk",
      content: { type: "text", text: "Check the output" },
      _meta: meta(),
    });
    await send({
      sessionUpdate: "tool_call",
      toolCallId: "verify",
      title: "Verify archive",
      status: "in_progress",
      _meta: meta(),
    });
    expect(useChatStore.getState().getSessionRuntime(sessionId).chatState).toBe(
      "streaming",
    );
    await send({
      sessionUpdate: "tool_call_update",
      toolCallId: "verify",
      status: "completed",
      _meta: meta(),
    });
    await send({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Archive verified." },
      _meta: meta(),
    });
    await send({
      sessionUpdate: "usage_update",
      used: 10,
      size: 1000,
      _meta: meta(true),
    });
    const state = useChatStore.getState();
    expect(state.getSessionRuntime(sessionId).chatState).toBe("idle");
    expect(state.getSessionRuntime(sessionId).activeRunId).toBeNull();
    const messages = state.messagesBySession[sessionId];
    expect(messages).toHaveLength(2);
    expect(messages[0].content).toEqual([
      { type: "text", text: "Packing in the background." },
    ]);
    expect(messages[1].id).toBe("followup");
    expect(messages[1].metadata?.completionStatus).toBe("completed");
    expect(messages[1].content).toContainEqual({
      type: "text",
      text: "Archive verified.",
    });
  });

  it("keeps task status independently of a finished prompt and accepts terminal updates", async () => {
    await send({
      sessionUpdate: "session_info_update",
      _meta: {
        backgroundTasks: [
          { id: "pack", state: "running", description: "Pack archive" },
        ],
      },
    });
    await send({
      sessionUpdate: "session_info_update",
      _meta: { activeRunId: null },
    });
    expect(
      useBackgroundTasksStore.getState().bySession[sessionId][0].state,
    ).toBe("running");
    await send({
      sessionUpdate: "session_info_update",
      _meta: {
        backgroundTasks: [
          { id: "pack", state: "completed", summary: "Exit 0" },
        ],
      },
    });
    expect(
      useBackgroundTasksStore.getState().bySession[sessionId][0].state,
    ).toBe("completed");
    // A newly attached runtime authoritatively clears a dead process's tasks.
    await send({
      sessionUpdate: "session_info_update",
      _meta: { backgroundTasks: [] },
    });
    expect(useBackgroundTasksStore.getState().bySession[sessionId]).toEqual([]);
  });

  it("reads when the host saw a task start and end", async () => {
    await send({
      sessionUpdate: "session_info_update",
      _meta: {
        backgroundTasks: [
          {
            id: "pack",
            state: "completed",
            startedAt: "2026-11-14T18:00:00.000Z",
            endedAt: "2026-11-14T18:00:41.000Z",
          },
          { id: "watch", state: "running", startedAt: "not a time" },
        ],
      },
    });
    const [pack, watch] =
      useBackgroundTasksStore.getState().bySession[sessionId];
    expect(pack.startedAt).toBe(Date.UTC(2026, 10, 14, 18, 0, 0));
    expect(pack.endedAt).toBe(Date.UTC(2026, 10, 14, 18, 0, 41));
    expect(watch.startedAt).toBeUndefined();
  });

  it("replays autonomous chunks without restarting live activity", async () => {
    useChatStore.setState({ loadingSessionIds: new Set([sessionId]) });
    await send({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Saved completion" },
      _meta: meta(),
    });
    await send({
      sessionUpdate: "usage_update",
      used: 10,
      size: 1000,
      _meta: meta(true),
    });
    flushBufferedStreamingUpdatesForSession(sessionId);
    expect(
      useChatStore.getState().getSessionRuntime(sessionId).activeRunId,
    ).toBeNull();
  });

  it.each([
    "waiting",
    "capturing",
    "committed",
    "failed",
  ])("settles a follow-up while history is %s", async (phase) => {
    const foreground = claimSessionPrompt(sessionId);
    const store = useChatStore.getState();
    store.setSessionLoading(sessionId, true);
    const reply = {
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk" as const,
        content: { type: "text" as const, text: "Follow-up" },
        _meta: { distill: { ...meta().distill, eventId: 101 } },
      },
    };
    const finish = {
      sessionId,
      update: {
        sessionUpdate: "session_info_update" as const,
        _meta: { distill: { ...meta(true).distill, eventId: 102 } },
      },
    };
    try {
      await handleSessionNotification(reply);
      expect(releaseSessionPrompt(sessionId, foreground)).toBe(false);
      expect(store.getSessionRuntime(sessionId).chatState).toBe("streaming");
      if (phase === "failed") {
        beginHistorySnapshot(sessionId);
        await handleSessionNotification(finish);
        await failHistorySnapshot(sessionId);
      } else if (phase !== "waiting") {
        beginHistorySnapshot(sessionId);
        if (phase === "capturing") await handleSessionNotification(finish);
        await acceptHistorySnapshot(sessionId, {
          events: phase === "committed" ? [reply, finish] : [reply],
          highWaterEventId: phase === "committed" ? 102 : 101,
          olderCursor: null,
        });
      }
      if (phase === "waiting" || phase === "committed")
        await handleSessionNotification(finish);
      expect(store.getSessionRuntime(sessionId).chatState).toBe("idle");
      expect(store.getSessionRuntime(sessionId).activeRunId).toBeNull();
      expect(getSessionPromptOwner(sessionId)).toBeNull();
      if (phase === "capturing" || phase === "committed") {
        expect(
          getBufferedMessage(sessionId, "followup")?.metadata?.completionStatus,
        ).toBe("completed");
      }
    } finally {
      store.setSessionLoading(sessionId, false);
      clearReplayBuffer(sessionId);
      clearMessageTracking();
    }
  });

  it("transfers ownership before an older foreground request can settle the follow-up", async () => {
    const foreground = claimSessionPrompt(sessionId);
    await send({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Follow-up" },
      _meta: meta(),
    });
    expect(ownsSessionPrompt(sessionId, foreground)).toBe(false);
    expect(releaseSessionPrompt(sessionId, foreground)).toBe(false);
    expect(useChatStore.getState().getSessionRuntime(sessionId).chatState).toBe(
      "streaming",
    );
    const autonomous = getSessionPromptOwner(sessionId);
    if (!autonomous) throw new Error("Missing autonomous stream owner");
    releaseSessionPrompt(sessionId, autonomous);
    useChatStore.getState().setChatState(sessionId, "idle");
    await send({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Stale after cancellation" },
      _meta: meta(),
    });
    expect(useChatStore.getState().getSessionRuntime(sessionId).chatState).toBe(
      "idle",
    );
  });
});

describe("a turn the host runs without a local prompt", () => {
  const orphan = "reloaded-chat";
  const orphanMeta = {
    distill: {
      messageId: "user-before-reload",
      assistantMessageId: "reply-after-reload",
      runId: "host-run",
    },
  };
  const sendOrphan = (update: Record<string, unknown>) =>
    handleSessionNotification({ sessionId: orphan, update } as never);

  beforeEach(() => {
    clearMessageTracking();
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      loadingSessionIds: new Set(),
    });
  });

  it("adopts the running turn as running and settles it when the host says so", async () => {
    await sendOrphan({
      sessionUpdate: "tool_call",
      toolCallId: "scan",
      title: "Scan the assets",
      status: "in_progress",
      _meta: orphanMeta,
    });
    let runtime = useChatStore.getState().getSessionRuntime(orphan);
    expect(runtime.chatState).toBe("streaming");
    expect(runtime.activeRunId).toBe("host-run");
    expect(getSessionPromptOwner(orphan)).not.toBeNull();
    await sendOrphan({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Moving meshes." },
      _meta: orphanMeta,
    });
    await sendOrphan({
      sessionUpdate: "session_info_update",
      _meta: { activeRunId: null },
    });
    runtime = useChatStore.getState().getSessionRuntime(orphan);
    expect(runtime.chatState).toBe("idle");
    expect(runtime.activeRunId).toBeNull();
    expect(getSessionPromptOwner(orphan)).toBeNull();
    const messages = useChatStore.getState().messagesBySession[orphan];
    const reply = messages.at(-1);
    expect(reply?.content).toContainEqual({
      type: "text",
      text: "Moving meshes.",
    });
    expect(reply?.metadata?.completionStatus).toBe("completed");
  });

  it("leaves a turn alone while a prompt of this renderer owns the chat", async () => {
    const owner = claimSessionPrompt(orphan);
    await sendOrphan({
      sessionUpdate: "tool_call",
      toolCallId: "scan",
      title: "Scan the assets",
      status: "in_progress",
      _meta: orphanMeta,
    });
    expect(useChatStore.getState().getSessionRuntime(orphan).chatState).toBe(
      "idle",
    );
    expect(ownsSessionPrompt(orphan, owner)).toBe(true);
    releaseSessionPrompt(orphan, owner);
  });

  it("adopts a run the host names when the chat is loaded", async () => {
    await sendOrphan({
      sessionUpdate: "session_info_update",
      _meta: { activeRunId: "host-run" },
    });
    const runtime = useChatStore.getState().getSessionRuntime(orphan);
    expect(runtime.chatState).toBe("streaming");
    expect(runtime.activeRunId).toBe("host-run");
    expect(getSessionPromptOwner(orphan)).not.toBeNull();
  });
});

// A Codex goal starts its next turn the moment the last one ends, so the
// queue's message goes into that turn instead of waiting for its end.
describe("a queue behind a Codex goal", () => {
  const goalChat = "goal-chat";
  const goalMeta = {
    distill: {
      messageId: "goal",
      assistantMessageId: "goal-reply-2",
      runId: "goal-turn-2",
      autonomous: true,
      autonomousFinished: false,
    },
  };
  const sendGoal = (update: Record<string, unknown>) =>
    handleSessionNotification({ sessionId: goalChat, update } as never);

  beforeEach(() => {
    clearMessageTracking();
    forgetSelfStartedTurnQueue();
    mockAcpSteerMessage.mockReset();
    mockAcpSteerMessage.mockResolvedValue({
      runId: "goal-turn-2",
      messageId: "steered",
      delivery: "steer",
    });
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      queuedMessageBySession: {},
      loadingSessionIds: new Set(),
    });
    useChatSessionStore.setState({
      sessions: [
        {
          id: goalChat,
          title: "Goal chat",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          messageCount: 0,
          executionTarget: { harnessId: "codex-acp" },
        },
      ],
      hasHydratedSessions: true,
    });
    useChatStore.getState().enqueueTransportReadyMessage(goalChat, {
      persona: { kind: "inherit" },
      text: "Why is nothing committed?",
    });
  });

  it("steers the queued message into the goal's turn once the turn works", async () => {
    await sendGoal({
      sessionUpdate: "session_info_update",
      _meta: { ...goalMeta, codex: { threadStatus: { type: "active" } } },
    });
    expect(mockAcpSteerMessage).not.toHaveBeenCalled();

    await sendGoal({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "Planning the next stage." },
      _meta: goalMeta,
    });
    await vi.waitFor(() =>
      expect(
        useChatStore.getState().queuedMessageBySession[goalChat] ?? [],
      ).toEqual([]),
    );
    expect(mockAcpSteerMessage).toHaveBeenCalledWith(
      goalChat,
      "goal-turn-2",
      "Why is nothing committed?",
      expect.anything(),
    );
  });
});
