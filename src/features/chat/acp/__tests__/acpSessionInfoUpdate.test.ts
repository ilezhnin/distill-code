import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearReplayBuffer,
  getReplayBuffer,
} from "@/features/chat/hooks/replayBuffer";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { buildPersonaHandoffPreamble } from "@/shared/api/acpPersonaHandoff";
import { parseHarnessAgent } from "@/shared/api/harnessAgents";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import { clearReplayAssistantTracking } from "../acpReplayAssistant";
import {
  acceptHistorySnapshot,
  beginHistorySnapshot,
  handleSessionNotification,
} from "../acpNotificationHandler";

const reconcile = vi.hoisted(() => vi.fn(async (_sessionId: string) => false));
vi.mock("@/features/chat/lib/ownedTaskDispatch", () => ({
  reconcileOwnedTaskSession: reconcile,
}));

describe("ACP session info updates", () => {
  beforeEach(() => {
    reconcile.mockClear();
    clearReplayAssistantTracking();
    clearReplayBuffer("goose-session-replay-run");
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
      hasHydratedSessions: false,
      isRightRailOpen: false,
      activeWorkspaceBySession: {},
    });
    useConductorGraphStore.setState({ nodesById: {}, reportsByRunId: {} });
  });

  it("ignores generated titles for user-named sessions", async () => {
    useChatSessionStore.getState().addSession({
      id: "goose-session-user-title",
      title: "My Custom Title",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      messageCount: 0,
      userSetName: true,
    });

    await handleSessionNotification({
      sessionId: "goose-session-user-title",
      update: {
        sessionUpdate: "session_info_update",
        title: "Generated Test Title",
        updatedAt: "2026-01-01T00:01:00.000Z",
        _meta: {
          messageCount: 1,
          userSetName: true,
        },
      },
    } as never);

    expect(
      useChatSessionStore.getState().getSession("goose-session-user-title"),
    ).toMatchObject({
      title: "My Custom Title",
      updatedAt: "2026-01-01T00:01:00.000Z",
      messageCount: 1,
      userSetName: true,
    });
  });

  it("ignores bridge titles derived from the in-band persona handoff", async () => {
    useChatSessionStore.getState().addSession({
      id: "handoff-title-session",
      title: "New Chat",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      messageCount: 0,
      userSetName: false,
    });

    await handleSessionNotification({
      sessionId: "handoff-title-session",
      update: {
        sessionUpdate: "session_info_update",
        title: buildPersonaHandoffPreamble("Be terse.").slice(0, 120),
        updatedAt: "2026-01-01T00:01:00.000Z",
      },
    } as never);

    expect(
      useChatSessionStore.getState().getSession("handoff-title-session"),
    ).toMatchObject({
      title: "New Chat",
      updatedAt: "2026-01-01T00:01:00.000Z",
    });
  });

  it("settles late idle stream state when the active run ends", async () => {
    const store = useChatStore.getState();
    store.setActiveRunId("goose-session-late-stream", "run-123");
    store.setRunCancellationPending("goose-session-late-stream", true);
    store.setStreamingMessageId("goose-session-late-stream", "assistant-late");
    store.setPendingInterventionBoundary("goose-session-late-stream", {
      interventionMessageId: "user-steer",
    });

    await handleSessionNotification({
      sessionId: "goose-session-late-stream",
      update: {
        sessionUpdate: "session_info_update",
        _meta: { activeRunId: null },
      },
    } as never);

    expect(
      useChatStore.getState().getSessionRuntime("goose-session-late-stream"),
    ).toMatchObject({
      chatState: "idle",
      activeRunId: null,
      isRunCancellationPending: false,
      streamingMessageId: null,
      pendingInterventionBoundary: null,
    });
  });

  it("hydrates native task ownership and waits for verified terminal reconciliation before completing an open reply", async () => {
    const id = "native-owned-terminal-notification";
    useChatSessionStore.getState().addSession({
      id,
      title: "Fictional task",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      messageCount: 2,
      userSetName: true,
    });
    const store = useChatStore.getState();
    store.addMessage(id, {
      id: "native-reply",
      role: "assistant",
      created: 1,
      content: [{ type: "text", text: "Unsettled native reply" }],
      metadata: { completionStatus: "inProgress" },
    });
    store.setActiveRunId(id, "native-run");
    store.setRunCancellationPending(id, true);
    await handleSessionNotification({
      sessionId: id,
      update: {
        sessionUpdate: "session_info_update",
        _meta: {
          executionOwner: { kind: "task", id: "task:fictional-binding" },
          activeRunId: null,
        },
      },
    } as never);
    expect(reconcile).toHaveBeenCalledWith(id);
    expect(
      useChatSessionStore.getState().getSession(id)?.executionOwner,
    ).toEqual({ kind: "task", id: "task:fictional-binding" });
    expect(
      useChatStore.getState().messagesBySession[id][0].metadata
        ?.completionStatus,
    ).toBe("inProgress");
    expect(useChatStore.getState().getSessionRuntime(id)).toMatchObject({
      activeRunId: "native-run",
      isRunCancellationPending: true,
    });
  });

  it("keeps the host's reason for a turn that failed after it started, on the reply it cut short", async () => {
    const id = "turn-failed-session";
    useChatSessionStore.getState().addSession({
      id,
      title: "Fictional worker",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      messageCount: 2,
      userSetName: true,
    });
    const store = useChatStore.getState();
    store.addMessage(id, {
      id: "cut-reply",
      role: "assistant",
      created: 1,
      content: [{ type: "text", text: "Reading the fixture…" }],
      metadata: { completionStatus: "inProgress" },
    });
    store.setStreamingMessageId(id, "cut-reply");
    store.setChatState(id, "streaming");
    store.setActiveRunId(id, "run-1");
    await handleSessionNotification({
      sessionId: id,
      update: {
        sessionUpdate: "session_info_update",
        _meta: {
          activeRunId: null,
          turnFailed: {
            reason: "The agent's bridge exited before this turn finished",
          },
        },
      },
    } as never);
    // The reply is marked where it stops, with the reason kept on it for the
    // bubble to show — after a reload as much as live — and the chat parks in
    // error the way a live failure parks it, so a conductor reads the reason
    // off the runtime instead of a bare "the agent failed".
    expect(useChatStore.getState().messagesBySession[id][0].metadata).toEqual({
      completionStatus: "error",
      failureReason: "The agent's bridge exited before this turn finished",
    });
    expect(useChatStore.getState().getSessionRuntime(id)).toMatchObject({
      chatState: "error",
      error: "The agent's bridge exited before this turn finished",
      activeRunId: null,
    });
  });

  it("keeps that reason on the same reply when the chat is read again", async () => {
    const id = "turn-failed-history";
    const said = (kind: string, messageId: string, text: string) => ({
      sessionId: id,
      update: {
        sessionUpdate: kind,
        content: { type: "text", text },
        _meta: { distill: { messageId, assistantMessageId: messageId } },
      },
    });
    beginHistorySnapshot(id);
    await acceptHistorySnapshot(id, {
      events: [
        said("user_message_chunk", "ask", "Read the fixture"),
        said("agent_message_chunk", "cut-reply", "Reading the fixture…"),
        {
          sessionId: id,
          update: {
            sessionUpdate: "session_info_update",
            _meta: {
              activeRunId: null,
              turnFailed: { reason: "API Error: 529 Overloaded" },
            },
          },
        },
        said("user_message_chunk", "again", "Once more"),
        said("agent_message_chunk", "whole-reply", "Done"),
      ],
      highWaterEventId: 5,
    } as never);
    const replies = (getReplayBuffer(id) ?? []).filter(
      (message) => message.role === "assistant",
    );
    expect(replies.map(({ id, metadata }) => [id, metadata])).toEqual([
      [
        "cut-reply",
        expect.objectContaining({
          completionStatus: "error",
          failureReason: "API Error: 529 Overloaded",
        }),
      ],
      [
        "whole-reply",
        expect.not.objectContaining({ failureReason: expect.anything() }),
      ],
    ]);
  });

  it("gives the reason a line of its own when an agent failed before it said anything", async () => {
    const id = "agent-refused";
    const harnessAgent = parseHarnessAgent({
      rootSessionId: "chat",
      parentSessionId: "chat",
      agentId: "a1",
      state: "failed",
    });
    useChatSessionStore.getState().addSession({
      id,
      title: "Easter",
      createdAt: "2026-12-24T20:00:00.000Z",
      updatedAt: "2026-12-24T20:00:00.000Z",
      messageCount: 1,
      harnessAgent,
    });
    const refused = {
      sessionId: id,
      update: {
        sessionUpdate: "session_info_update",
        _meta: {
          activeRunId: null,
          turnFailed: { reason: "API Error: 529 Overloaded" },
        },
      },
    };
    const line = expect.objectContaining({
      role: "system",
      content: [
        {
          type: "systemNotification",
          notificationType: "error",
          text: "API Error: 529 Overloaded",
        },
      ],
    });

    await handleSessionNotification(refused as never);
    expect(useChatStore.getState().messagesBySession[id]).toEqual([line]);

    beginHistorySnapshot(id);
    await acceptHistorySnapshot(id, {
      events: [
        {
          sessionId: id,
          update: {
            sessionUpdate: "user_message_chunk",
            content: { type: "text", text: "Design one concept" },
            _meta: { distill: { messageId: "brief" } },
          },
        },
        refused,
      ],
      highWaterEventId: 2,
    } as never);
    expect(getReplayBuffer(id)).toEqual([
      expect.objectContaining({ id: "brief", role: "user" }),
      line,
    ]);
  });
});
