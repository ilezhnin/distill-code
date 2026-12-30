import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SessionDispatchContentionError } from "@/features/chat/lib/sessionDispatchAcquisition";
import {
  collectQueuedMessageBatch,
  queuedMessageBatchSend,
} from "@/features/chat/lib/queuedMessageBatch";
import type { SessionDispatchReleaseWaiter } from "@/features/chat/lib/sessionTargetCoordinator";
import {
  type QueuedMessageRecord,
  useChatStore,
} from "@/features/chat/stores/chatStore";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useFlockctlQueuedMessageDrain } from "@/features/flockctl/bridge/useFlockctlQueuedMessageDrain";
import { createUserMessage } from "@/shared/types/messages";
import {
  clearAccountQuotaWait,
  deferForAccountQuota,
} from "@/features/chat/lib/accountQuotaWait";

const mocks = vi.hoisted(() => ({
  sendPromptToExistingSessionInBackground: vi.fn(),
  sendQueuedPromptToExistingSessionInBackground: vi.fn(),
}));

vi.mock(
  "@/features/flockctl/commands/runtime/sessionSend",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/features/flockctl/commands/runtime/sessionSend")
      >();
    return {
      ...actual,
      sendPromptToExistingSessionInBackground: (...args: unknown[]) =>
        mocks.sendPromptToExistingSessionInBackground(...args),
      sendQueuedPromptToExistingSessionInBackground: (...args: unknown[]) =>
        mocks.sendQueuedPromptToExistingSessionInBackground(...args),
    };
  },
);

function DrainHarness({
  sessionId,
  ownerReady,
}: {
  sessionId?: string;
  ownerReady?: boolean;
}) {
  useFlockctlQueuedMessageDrain(sessionId, ownerReady);
  return null;
}

function resetChatStore(): void {
  useChatStore.setState({
    messagesBySession: {},
    sessionStateById: {},
    queuedMessageBySession: {},
    hasHydratedMessageQueues: true,
    draftsBySession: {},
    skillDraftsBySession: {},
    activeSessionId: null,
    isViewingActiveSession: false,
    isConnected: false,
    loadingSessionIds: new Set(),
    scrollTargetMessageBySession: {},
  });
}

function expectedDispatchOptions(
  executorRequestKey: unknown = expect.stringMatching(/^chat:/),
) {
  return {
    returnOnDispatch: true,
    onPromptNotAccepted: expect.any(Function),
    onPromptWithdrawn: expect.any(Function),
    sendOptions: {
      executorRequestKey,
      userMessageMetadata: { origin: "distillctl_cross_session" },
      acpPromptMetadata: { origin: "distillctl_cross_session" },
    },
  };
}

describe("useFlockctlQueuedMessageDrain", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sendPromptToExistingSessionInBackground.mockResolvedValue(undefined);
    mocks.sendQueuedPromptToExistingSessionInBackground.mockResolvedValue(
      undefined,
    );
    resetChatStore();
    useChatSessionStore.setState({
      sessions: [
        "session-1",
        "other-session",
        "main-session",
        "detached-session",
        "owned-session",
      ].map((id) => ({
        id,
        title: "Session",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        messageCount: 0,
        executionTarget: { harnessId: "claude-acp" },
      })),
      hasHydratedSessions: true,
    });
  });

  afterEach(() => {
    clearAccountQuotaWait("session-1");
    vi.restoreAllMocks();
  });

  it("keeps a quota-deferred cross-session message ready for its reset instead of parking it as failed", async () => {
    useChatStore.getState().enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "cross-session task",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" },
      },
    });
    const original =
      useChatStore.getState().queuedMessageBySession["session-1"][0];
    mocks.sendPromptToExistingSessionInBackground.mockImplementationOnce(() => {
      const error = {
        data: { kind: "account_quota_wait", promptNotAccepted: true },
      };
      deferForAccountQuota("session-1", error);
      return Promise.reject(error);
    });
    const view = render(<DrainHarness />);
    await waitFor(() =>
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenCalledTimes(1),
    );
    expect(useChatStore.getState().queuedMessageBySession["session-1"][0]).toBe(
      original,
    );
    expect(original.kind).toBe("transport-ready");
    view.unmount();
  });

  it("restores the same delivery after an optimistic dispatch was proven unaccepted", async () => {
    useChatStore.getState().enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "cross-session task",
      sendOptions: {
        userMessageMetadata: {
          origin: "distillctl_cross_session",
          distillDeliveryId: "once",
        },
      },
    });
    const original =
      useChatStore.getState().queuedMessageBySession["session-1"][0];
    let rollback: (() => void) | undefined;
    mocks.sendPromptToExistingSessionInBackground.mockImplementationOnce(
      (
        _sessionId: string,
        _text: string,
        _before: unknown,
        options: { onPromptNotAccepted(): void },
      ) => {
        rollback = options.onPromptNotAccepted;
        useChatStore.getState().setChatState("session-1", "streaming");
        return Promise.resolve();
      },
    );
    const view = render(<DrainHarness />);
    await waitFor(() =>
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"],
      ).toBeUndefined(),
    );
    act(() => {
      deferForAccountQuota("session-1", {
        data: { kind: "account_quota_wait", promptNotAccepted: true },
      });
      useChatStore.getState().setChatState("session-1", "idle");
      rollback?.();
    });
    expect(useChatStore.getState().queuedMessageBySession["session-1"][0]).toBe(
      original,
    );
    expect(mocks.sendPromptToExistingSessionInBackground).toHaveBeenCalledTimes(
      1,
    );
    view.unmount();
  });

  it("leaves the next report queued when headings would exceed the turn budget", async () => {
    const text = "x".repeat(30_000);
    enqueueFrom("a", text);
    enqueueFrom("b", "b".repeat(30_000));
    mocks.sendPromptToExistingSessionInBackground.mockImplementationOnce(
      async () => {
        useChatStore.getState().setChatState("session-1", "streaming");
      },
    );
    const view = render(<DrainHarness />);
    await waitFor(() =>
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"],
      ).toHaveLength(1),
    );
    expect(mocks.sendPromptToExistingSessionInBackground.mock.calls[0][1]).toBe(
      text,
    );
    view.unmount();
  });

  it("keeps every report of a turn the provider refused, first in the queue with the reason", async () => {
    // 12-23: Google's service was down when two child reports reached their
    // orchestrator; the queue had let both go at dispatch.
    enqueueFrom("child one", "report one", "one");
    enqueueFrom("child two", "report two", "two");
    let withdraw: ((error: unknown) => void) | undefined;
    mocks.sendPromptToExistingSessionInBackground.mockImplementationOnce(
      (
        _sessionId: string,
        _text: string,
        _before: unknown,
        options: { onPromptWithdrawn(error: unknown): void },
      ) => {
        withdraw = options.onPromptWithdrawn;
        useChatStore.getState().setChatState("session-1", "streaming");
        return Promise.resolve();
      },
    );
    const view = render(<DrainHarness />);
    await waitFor(() =>
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"],
      ).toBeUndefined(),
    );
    await act(async () => {
      withdraw?.({
        message: "Google's model service did not answer",
        data: { dispatchStarted: false, promptNotAccepted: true },
      });
      useChatStore.getState().setChatState("session-1", "idle");
    });
    const queue = useChatStore.getState().queuedMessageBySession["session-1"];
    expect(queue.map((record) => record.payload.text)).toEqual([
      "report one",
      "report two",
    ]);
    expect(queue[0]).toMatchObject({
      kind: "deferred",
      state: {
        status: "failed",
        error: expect.stringContaining("Google's model service did not answer"),
      },
    });
    expect(queue[1].kind).toBe("transport-ready");
    // Parked: nothing goes out again until the operator sends it.
    expect(mocks.sendPromptToExistingSessionInBackground).toHaveBeenCalledTimes(
      1,
    );
    view.unmount();
  });

  it("keeps a rejected delivery when rollback arrives before dispatch acknowledgment", async () => {
    useChatStore.getState().enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "rollback before acknowledgment",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" },
      },
    });
    const original =
      useChatStore.getState().queuedMessageBySession["session-1"][0];
    mocks.sendPromptToExistingSessionInBackground.mockImplementationOnce(
      (
        _sessionId: string,
        _text: string,
        _before: unknown,
        options: { onPromptNotAccepted(): void },
      ) => {
        deferForAccountQuota("session-1", {
          data: { kind: "account_quota_wait", promptNotAccepted: true },
        });
        options.onPromptNotAccepted();
        return Promise.resolve();
      },
    );
    const view = render(<DrainHarness />);
    await act(async () => Promise.resolve());
    expect(useChatStore.getState().queuedMessageBySession["session-1"][0]).toBe(
      original,
    );
    expect(mocks.sendPromptToExistingSessionInBackground).toHaveBeenCalledTimes(
      1,
    );
    view.unmount();
  });

  it("serializes a synchronous contention release after attempt settlement", async () => {
    useChatSessionStore.setState({
      sessions: [
        {
          id: "session-1",
          title: "Session",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          messageCount: 0,
          executionTarget: { harnessId: "claude-acp" },
        },
      ],
      hasHydratedSessions: true,
    });
    useChatStore.getState().enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "original",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" as const },
      },
    });
    const cancel = vi.fn();
    const waiter: SessionDispatchReleaseWaiter = {
      wait: vi.fn((resume) => {
        resume();
        return cancel;
      }),
      cancel,
    };
    mocks.sendPromptToExistingSessionInBackground.mockRejectedValueOnce(
      new SessionDispatchContentionError(waiter),
    );

    render(<DrainHarness />);

    await waitFor(() =>
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenCalledTimes(2),
    );
    expect(waiter.wait).toHaveBeenCalledOnce();
    const attempts = mocks.sendPromptToExistingSessionInBackground.mock.calls;
    expect(attempts[0][3].sendOptions.executorRequestKey).toMatch(/^chat:/);
    expect(attempts[1][3].sendOptions.executorRequestKey).toBe(
      attempts[0][3].sendOptions.executorRequestKey,
    );
  });

  it("waits for session-list hydration before draining restored flockctl queues", async () => {
    const chatStore = useChatStore.getState();
    chatStore.enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "restored prompt",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" as const },
      },
    });
    useChatSessionStore.setState({ hasHydratedSessions: false });

    render(<DrainHarness />);
    expect(
      mocks.sendPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();

    act(() => useChatSessionStore.setState({ hasHydratedSessions: true }));

    await waitFor(() => {
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenCalledWith(
        "session-1",
        "restored prompt",
        expect.any(Function),
        expectedDispatchOptions(),
      );
    });
  });

  it("dismisses a stale queued delivery already accepted in the transcript", async () => {
    const accepted = createUserMessage("queued delivery");
    accepted.metadata = {
      origin: "distillctl_cross_session",
      distillDeliveryId: "monitor-event-1",
    };
    const chatStore = useChatStore.getState();
    chatStore.addMessage("session-1", accepted);
    chatStore.enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "queued delivery",
      sendOptions: {
        userMessageMetadata: {
          origin: "distillctl_cross_session" as const,
          distillDeliveryId: "monitor-event-1",
        },
      },
    });

    render(<DrainHarness />);

    await waitFor(() => {
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"],
      ).toBeUndefined();
    });
    expect(
      mocks.sendPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();
    expect(useChatStore.getState().messagesBySession["session-1"]).toHaveLength(
      1,
    );
  });

  it("drains consecutive flockctl records in FIFO order while idle", async () => {
    const chatStore = useChatStore.getState();
    chatStore.enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "first prompt",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" as const },
      },
    });
    chatStore.enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "second prompt",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" as const },
      },
    });
    const [first, second] =
      useChatStore.getState().queuedMessageBySession["session-1"];

    render(<DrainHarness />);

    await waitFor(() => {
      expect(mocks.sendPromptToExistingSessionInBackground.mock.calls).toEqual([
        [
          "session-1",
          "first prompt",
          expect.any(Function),
          expectedDispatchOptions(first.payload.executorRequestKey),
        ],
        [
          "session-1",
          "second prompt",
          expect.any(Function),
          expectedDispatchOptions(second.payload.executorRequestKey),
        ],
      ]);
    });
    expect(
      useChatStore.getState().queuedMessageBySession["session-1"],
    ).toBeUndefined();
  });

  function enqueueFrom(sender: string, text: string, deliveryId?: string) {
    const metadata = {
      origin: "distillctl_cross_session" as const,
      distillSenderLabel: sender,
      ...(deliveryId ? { distillDeliveryId: deliveryId } : {}),
    };
    useChatStore.getState().enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text,
      sendOptions: {
        userMessageMetadata: metadata,
        acpPromptMetadata: { ...metadata },
      },
    });
  }

  it.each([
    ["audit_fe_18_control", 0],
    ["audit_fe_18_regression", 1],
  ] as const)("%s drains exactly what fits with %i extra characters", async (_, extra) => {
    const sender = "s".repeat(120);
    const queue = () =>
      useChatStore.getState().queuedMessageBySession["session-1"] ?? [];
    const prompt = () =>
      queuedMessageBatchSend("session-1", collectQueuedMessageBatch(queue()))
        .text;
    for (let i = 1; i <= 10; i++) enqueueFrom(sender, String(i));
    const room = 60_000 - prompt().length;
    resetChatStore();
    for (let i = 1; i < 10; i++) enqueueFrom(sender, String(i));
    const tail = `10${"x".repeat(room + extra)}`;
    enqueueFrom(sender, tail);
    const selected = prompt();
    expect(selected.length).toBeLessThanOrEqual(60_000);
    if (!extra) expect(selected).toHaveLength(60_000);
    mocks.sendPromptToExistingSessionInBackground.mockImplementationOnce(
      async () => {
        useChatStore.getState().setChatState("session-1", "streaming");
      },
    );
    render(<DrainHarness />);
    await waitFor(() => expect(queue()).toHaveLength(extra));
    expect(mocks.sendPromptToExistingSessionInBackground).toHaveBeenCalledTimes(
      1,
    );
    expect(mocks.sendPromptToExistingSessionInBackground.mock.calls[0][1]).toBe(
      selected,
    );
    if (extra) expect(prompt()).toBe(tail);
  });

  it("sends the messages other sessions and tools queued as one turn", async () => {
    enqueueFrom("flock-monitor", "build passed", "event-1");
    enqueueFrom("crew sky", "report ready");
    enqueueFrom("flock-monitor", "tests passed", "event-2");

    render(<DrainHarness />);

    await waitFor(() => {
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"],
      ).toBeUndefined();
    });
    expect(mocks.sendPromptToExistingSessionInBackground).toHaveBeenCalledTimes(
      1,
    );
    const [sessionId, text, , options] =
      mocks.sendPromptToExistingSessionInBackground.mock.calls[0];
    expect(sessionId).toBe("session-1");
    expect(text).toContain("3 messages arrived while you were busy.");
    expect(text).toContain(
      "--- Message 1 of 3, from flock-monitor ---\nbuild passed",
    );
    expect(text).toContain(
      "--- Message 2 of 3, from crew sky ---\nreport ready",
    );
    expect(text).toContain(
      "--- Message 3 of 3, from flock-monitor ---\ntests passed",
    );
    expect(options.sendOptions.userMessageMetadata).toEqual({
      origin: "distillctl_cross_session",
      distillSenderLabel: "flock-monitor, crew sky",
      distillDeliveryIds: ["event-1", "event-2"],
    });
    expect(options.sendOptions.executorRequestKey).toMatch(
      /^chat:session-1:queue-batch:/,
    );
  });

  it("stops the shared turn at the operator's message", async () => {
    enqueueFrom("flock-monitor", "before one");
    enqueueFrom("flock-monitor", "before two");
    const queued = useChatStore.getState().queuedMessageBySession["session-1"];
    // A queue saved by an older build can hold the operator's message
    // behind messages other sessions sent.
    useChatStore.setState({
      queuedMessageBySession: {
        "session-1": [
          ...queued,
          {
            kind: "transport-ready",
            recordId: "typed",
            payload: { text: "typed", persona: { kind: "inherit" } },
          },
        ],
      },
    });

    render(<DrainHarness />);

    await waitFor(() => {
      expect(
        useChatStore
          .getState()
          .queuedMessageBySession["session-1"]?.map(
            (record) => record.payload.text,
          ),
      ).toEqual(["typed"]);
    });
    expect(mocks.sendPromptToExistingSessionInBackground).toHaveBeenCalledTimes(
      1,
    );
  });

  it("lets a sent batch go when the operator's message was queued ahead of it during the send", async () => {
    enqueueFrom("flock-monitor", "one");
    enqueueFrom("flock-monitor", "two");
    let acknowledge: (() => void) | undefined;
    mocks.sendPromptToExistingSessionInBackground.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          useChatStore.getState().setChatState("session-1", "streaming");
          acknowledge = resolve;
        }),
    );

    render(<DrainHarness />);
    await waitFor(() => expect(acknowledge).toBeDefined());
    act(() => {
      useChatStore.getState().enqueueTransportReadyMessage("session-1", {
        persona: { kind: "inherit" },
        text: "typed while it was sending",
      });
    });
    expect(
      useChatStore
        .getState()
        .queuedMessageBySession["session-1"].map(
          (record) => record.payload.text,
        ),
    ).toEqual(["typed while it was sending", "one", "two"]);
    await act(async () => {
      acknowledge?.();
    });

    await waitFor(() => {
      expect(
        useChatStore
          .getState()
          .queuedMessageBySession["session-1"].map(
            (record) => record.payload.text,
          ),
      ).toEqual(["typed while it was sending"]);
    });
    expect(mocks.sendPromptToExistingSessionInBackground).toHaveBeenCalledTimes(
      1,
    );
  });

  it("lets go of the batch's deliveries the transcript already holds and sends the rest", async () => {
    const accepted = createUserMessage("earlier turn");
    accepted.metadata = {
      origin: "distillctl_cross_session",
      distillSenderLabel: "flock-monitor",
      distillDeliveryIds: ["event-1", "event-2"],
    };
    useChatStore.getState().addMessage("session-1", accepted);
    enqueueFrom("flock-monitor", "already delivered", "event-2");
    enqueueFrom("flock-monitor", "new", "event-3");

    render(<DrainHarness />);

    await waitFor(() => {
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"],
      ).toBeUndefined();
    });
    expect(
      mocks.sendPromptToExistingSessionInBackground.mock.calls.map(
        (call) => call[1],
      ),
    ).toEqual(["new"]);
  });

  it("keeps flockctl-origin queued messages when the background send fails", async () => {
    const sendError = new Error("prepare failed");
    const consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    mocks.sendPromptToExistingSessionInBackground.mockRejectedValueOnce(
      sendError,
    );
    const chatStore = useChatStore.getState();
    chatStore.setChatState("session-1", "streaming");
    chatStore.enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "queued prompt",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" as const },
        acpPromptMetadata: { origin: "distillctl_cross_session" },
      },
    });
    const original =
      useChatStore.getState().queuedMessageBySession["session-1"][0];
    expect(original.payload.executorRequestKey).toMatch(/^chat:/);
    render(<DrainHarness />);

    act(() => {
      useChatStore.getState().setChatState("session-1", "idle");
    });

    await waitFor(() => {
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenCalledWith(
        "session-1",
        "queued prompt",
        expect.any(Function),
        expectedDispatchOptions(original.payload.executorRequestKey),
      );
    });
    await waitFor(() => {
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        "[flockctl-queue] failed to send queued prompt for session session-1",
        sendError,
      );
    });
    const head =
      useChatStore.getState().queuedMessageBySession["session-1"]?.[0];
    expect(head?.payload).toEqual({
      executorRequestKey: original.payload.executorRequestKey,
      persona: { kind: "inherit" },
      text: "queued prompt",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" as const },
        acpPromptMetadata: { origin: "distillctl_cross_session" },
      },
    });
    expect(head?.payload).toBe(original.payload);
    // Parked as failed, so neither this run nor the next start retries it.
    expect(head).toMatchObject({
      kind: "deferred",
      state: { status: "failed" },
    });
  });

  it("waits for authoritative queue hydration before draining cached records", async () => {
    const cached: QueuedMessageRecord = {
      kind: "transport-ready",
      recordId: "cached-record",
      payload: {
        persona: { kind: "inherit" },
        text: "cached prompt",
        sendOptions: {
          userMessageMetadata: { origin: "distillctl_cross_session" as const },
        },
      },
    };
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [cached] },
      hasHydratedMessageQueues: false,
    });

    render(<DrainHarness />);
    expect(
      mocks.sendPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();

    act(() => {
      useChatStore.getState().replaceQueuedMessages({
        "session-1": [cached],
      });
    });

    await waitFor(() => {
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenCalledTimes(1);
    });
    expect(mocks.sendPromptToExistingSessionInBackground).toHaveBeenCalledWith(
      "session-1",
      "cached prompt",
      expect.any(Function),
      expectedDispatchOptions("chat:session-1:queue:cached-record"),
    );
  });

  it("waits until a detached window owns the session before scoped draining", async () => {
    const chatStore = useChatStore.getState();
    chatStore.setChatState("owned-session", "streaming");
    chatStore.enqueueTransportReadyMessage("owned-session", {
      persona: { kind: "inherit" },
      text: "queued while source runs",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" as const },
      },
    });
    const { rerender } = render(
      <DrainHarness sessionId="owned-session" ownerReady={false} />,
    );

    act(() => {
      useChatStore.setState({
        sessionStateById: {},
        hasHydratedMessageQueues: true,
      });
    });
    expect(
      mocks.sendPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();

    rerender(<DrainHarness sessionId="owned-session" ownerReady />);

    await waitFor(() => {
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenCalledWith(
        "owned-session",
        "queued while source runs",
        expect.any(Function),
        expectedDispatchOptions(),
      );
    });
  });

  it("retains and retries when a run starts during background preparation", async () => {
    mocks.sendPromptToExistingSessionInBackground
      .mockImplementationOnce(
        async (
          _sessionId: string,
          _prompt: string,
          beforeUserMessageCommitted: () => void,
        ) => {
          useChatStore.getState().setActiveRunId("session-1", "racing-run");
          beforeUserMessageCommitted();
        },
      )
      .mockResolvedValueOnce(undefined);
    useChatStore.getState().enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "race-safe prompt",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" as const },
      },
    });

    render(<DrainHarness />);

    await waitFor(() => {
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenCalledTimes(1);
    });
    expect(
      useChatStore.getState().queuedMessageBySession["session-1"]?.[0]?.payload
        .text,
    ).toBe("race-safe prompt");

    act(() => {
      useChatStore.getState().setActiveRunId("session-1", null);
    });

    await waitFor(() => {
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenCalledTimes(2);
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"],
      ).toBeUndefined();
    });
  });

  it("dismisses at acknowledged dispatch while the held turn fences a replacement", async () => {
    let settleTurn!: () => void;
    const heldSettlement = new Promise<void>((resolve) => {
      settleTurn = resolve;
    });
    mocks.sendPromptToExistingSessionInBackground.mockImplementation(
      async (
        _sessionId: string,
        _prompt: string,
        beforeUserMessageCommitted: () => void,
        options?: { returnOnDispatch?: boolean },
      ) => {
        expect(options).toEqual(expectedDispatchOptions());
        beforeUserMessageCommitted();
        useChatStore.getState().setActiveRunId("session-1", "held-turn");
        // Match the real helper's split contract: queue ownership completes
        // now while the detached turn keeps the runtime blocked until settlement.
        void heldSettlement.then(() => {
          useChatStore.getState().setActiveRunId("session-1", null);
        });
      },
    );
    const chatStore = useChatStore.getState();
    chatStore.enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "original prompt",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" as const },
      },
    });

    render(<DrainHarness />);

    await waitFor(() => {
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"],
      ).toBeUndefined();
    });
    expect(mocks.sendPromptToExistingSessionInBackground).toHaveBeenCalledTimes(
      1,
    );

    act(() => {
      useChatStore.getState().enqueueTransportReadyMessage("session-1", {
        persona: { kind: "inherit" },
        text: "replacement prompt",
        sendOptions: {
          userMessageMetadata: { origin: "distillctl_cross_session" as const },
        },
      });
    });
    expect(mocks.sendPromptToExistingSessionInBackground).toHaveBeenCalledTimes(
      1,
    );
    expect(
      useChatStore.getState().queuedMessageBySession["session-1"]?.[0]?.payload
        .text,
    ).toBe("replacement prompt");

    act(() => {
      settleTurn();
    });

    await waitFor(() => {
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenCalledTimes(2);
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenLastCalledWith(
        "session-1",
        "replacement prompt",
        expect.any(Function),
        expectedDispatchOptions(),
      );
    });
  });

  it("retains an edited replacement when an older background send resolves", async () => {
    let resolveSend!: () => void;
    mocks.sendPromptToExistingSessionInBackground.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveSend = resolve;
      }),
    );
    const chatStore = useChatStore.getState();
    chatStore.enqueueTransportReadyMessage("session-1", {
      persona: { kind: "inherit" },
      text: "original prompt",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" as const },
      },
    });
    const recordId =
      useChatStore.getState().queuedMessageBySession["session-1"]?.[0]
        ?.recordId;
    expect(recordId).toBeDefined();
    if (!recordId) throw new Error("expected queued record fixture");
    render(<DrainHarness />);
    await waitFor(() => {
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenCalledWith(
        "session-1",
        "original prompt",
        expect.any(Function),
        expectedDispatchOptions(),
      );
    });

    act(() => {
      expect(
        useChatStore
          .getState()
          .setQueuedMessageEditing("session-1", recordId, true),
      ).toBe(true);
      expect(
        useChatStore.getState().updateQueuedMessage("session-1", recordId, {
          persona: { kind: "inherit" },
          text: "replacement prompt",
          sendOptions: {
            userMessageMetadata: {
              origin: "distillctl_cross_session" as const,
            },
          },
        }),
      ).toBe(true);
      resolveSend();
    });

    await waitFor(() => {
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"]?.[0]
          ?.payload.text,
      ).toBe("replacement prompt");
    });
  });

  it("holds a Flockctl head while its session is still being created", async () => {
    useChatSessionStore.setState({
      sessions: [
        {
          id: "draft-session",
          title: "New chat",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          messageCount: 0,
          executionTarget: { harnessId: "claude-acp" },
          clientSessionId: "draft-session",
          creationState: "pending" as const,
        },
      ],
      hasHydratedSessions: true,
    });
    useChatStore.getState().enqueueTransportReadyMessage("draft-session", {
      persona: { kind: "inherit" },
      text: "cross-session prompt",
      sendOptions: {
        userMessageMetadata: { origin: "distillctl_cross_session" as const },
      },
    });

    render(<DrainHarness />);
    expect(
      mocks.sendPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();

    act(() => {
      useChatStore
        .getState()
        .promoteSessionId("draft-session", "backend-session");
      useChatSessionStore
        .getState()
        .promoteDraftSession("draft-session", "backend-session", {});
    });

    await waitFor(() =>
      expect(
        mocks.sendPromptToExistingSessionInBackground,
      ).toHaveBeenCalledOnce(),
    );
    expect(
      mocks.sendPromptToExistingSessionInBackground.mock.calls.map(
        (call) => call[0],
      ),
    ).toEqual(["backend-session"]);
  });
});
