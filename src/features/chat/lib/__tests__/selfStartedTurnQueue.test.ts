import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";

const mockAcpSteerMessage = vi.fn();

vi.mock("@/shared/api/acp", () => ({
  acpSteerMessage: (...args: unknown[]) => mockAcpSteerMessage(...args),
}));

vi.mock("@/shared/i18n", () => ({
  i18n: { t: (key: string) => key },
}));

import {
  SELF_STARTED_TURN_RETRY_MS,
  deliverQueueIntoSelfStartedTurn,
  forgetSelfStartedTurnQueue,
} from "../selfStartedTurnQueue";
import { acquireSessionDispatchTarget } from "../sessionTargetCoordinator";

const SESSION = "goal-chat";
const GOAL_TURN = "goal-turn-2";

function chatOn(harnessId: string) {
  useChatSessionStore.setState({
    sessions: [
      {
        id: SESSION,
        title: "Goal chat",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        messageCount: 0,
        executionTarget: { harnessId },
      },
    ],
    hasHydratedSessions: true,
  });
}

function queue(text: string, sender?: string) {
  useChatStore.getState().enqueueTransportReadyMessage(SESSION, {
    persona: { kind: "inherit" },
    text,
    ...(sender
      ? {
          sendOptions: {
            userMessageMetadata: {
              origin: "distillctl_cross_session",
              distillSenderLabel: sender,
            },
            acpPromptMetadata: {
              origin: "distillctl_cross_session",
              distillSenderLabel: sender,
            },
          },
        }
      : {}),
  });
}

function queuedTexts(): string[] {
  return (useChatStore.getState().queuedMessageBySession[SESSION] ?? []).map(
    (record) => record.payload.text,
  );
}

async function settle() {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

describe("deliverQueueIntoSelfStartedTurn", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    forgetSelfStartedTurnQueue();
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      queuedMessageBySession: {},
      hasHydratedMessageQueues: true,
      activeSessionId: null,
      isConnected: true,
    });
    chatOn("codex-acp");
    useChatStore.getState().setActiveRunId(SESSION, GOAL_TURN);
    useChatStore.getState().setChatState(SESSION, "streaming");
    mockAcpSteerMessage.mockImplementation(async () => ({
      runId: GOAL_TURN,
      messageId: `host-${mockAcpSteerMessage.mock.calls.length}`,
      delivery: "steer",
    }));
  });

  afterEach(() => {
    forgetSelfStartedTurnQueue();
  });

  it("steers the operator's message into a goal turn, then what other sessions sent, as one", async () => {
    queue("Why is nothing committed?");
    queue("Monitor: build 1 done", "flock-monitor");
    queue("Monitor: build 2 done", "flock-monitor");

    deliverQueueIntoSelfStartedTurn(SESSION, GOAL_TURN);
    await settle();

    expect(mockAcpSteerMessage).toHaveBeenCalledTimes(2);
    expect(mockAcpSteerMessage.mock.calls[0]).toEqual([
      SESSION,
      GOAL_TURN,
      "Why is nothing committed?",
      expect.anything(),
    ]);
    expect(mockAcpSteerMessage.mock.calls[1][2]).toContain(
      "2 messages arrived while you were busy.",
    );
    expect(queuedTexts()).toEqual([]);
    const shown = useChatStore.getState().messagesBySession[SESSION] ?? [];
    expect(shown.map((message) => message.metadata?.delivery)).toEqual([
      "steer",
      "steer",
    ]);
  });

  it("keeps the message first when the bridge has no turn to take it, and tries again later", async () => {
    queue("Commit your work");
    mockAcpSteerMessage.mockResolvedValueOnce({
      runId: "queued-run",
      messageId: "queued-message",
      delivery: "queued",
    });

    deliverQueueIntoSelfStartedTurn(SESSION, GOAL_TURN, 1_000);
    await settle();
    expect(queuedTexts()).toEqual(["Commit your work"]);
    expect(useChatStore.getState().messagesBySession[SESSION] ?? []).toEqual(
      [],
    );

    // Every update of the turn asks again; the bridge is not asked again at once.
    deliverQueueIntoSelfStartedTurn(SESSION, GOAL_TURN, Date.now());
    await settle();
    expect(mockAcpSteerMessage).toHaveBeenCalledTimes(1);

    deliverQueueIntoSelfStartedTurn(
      SESSION,
      GOAL_TURN,
      Date.now() + SELF_STARTED_TURN_RETRY_MS,
    );
    await settle();
    expect(mockAcpSteerMessage).toHaveBeenCalledTimes(2);
    expect(queuedTexts()).toEqual([]);
  });

  it("leaves the queue alone where the bridge steers only a prompt's turn, after the turn, or during an edit", async () => {
    queue("Commit your work");

    for (const harness of ["grok-acp", "claude-acp", "kimi-acp"]) {
      chatOn(harness);
      deliverQueueIntoSelfStartedTurn(SESSION, GOAL_TURN);
    }
    chatOn("codex-acp");
    deliverQueueIntoSelfStartedTurn(SESSION, "an-earlier-turn");
    const [record] = useChatStore.getState().queuedMessageBySession[SESSION];
    useChatStore.setState({
      queuedMessageBySession: {
        [SESSION]: [{ ...record, editing: true }],
      },
    });
    deliverQueueIntoSelfStartedTurn(SESSION, GOAL_TURN);
    await settle();

    expect(mockAcpSteerMessage).not.toHaveBeenCalled();
    expect(queuedTexts()).toEqual(["Commit your work"]);
  });

  it("does not steer while a send holds the chat's dispatch", async () => {
    queue("Commit your work");
    const lease = acquireSessionDispatchTarget(SESSION);
    expect(lease.status).toBe("acquired");

    deliverQueueIntoSelfStartedTurn(SESSION, GOAL_TURN);
    await settle();
    expect(mockAcpSteerMessage).not.toHaveBeenCalled();

    if (lease.status === "acquired") lease.release();
    deliverQueueIntoSelfStartedTurn(SESSION, GOAL_TURN);
    await settle();
    expect(mockAcpSteerMessage).toHaveBeenCalledTimes(1);
    expect(queuedTexts()).toEqual([]);
  });
});
