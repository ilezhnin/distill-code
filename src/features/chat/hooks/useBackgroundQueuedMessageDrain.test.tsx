import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SessionDispatchContentionError } from "@/features/chat/lib/sessionDispatchAcquisition";
import { QueuedMessageAlreadyAcceptedError } from "@/features/chat/lib/preCommitSendRejection";
import type { SessionDispatchReleaseWaiter } from "@/features/chat/lib/sessionTargetCoordinator";
import {
  registerForegroundQueueOwner,
  resetForegroundQueueOwnershipForTesting,
} from "@/features/chat/lib/foregroundQueueOwnership";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { stopPreparingMessage } from "@/features/chat/lib/stopPreparingMessage";
import { useQueuedAttemptStore } from "@/features/chat/stores/queuedAttemptStore";
import * as queuePersistence from "@/features/chat/stores/queuePersistence";
import type { QueuedMessageRecord } from "@/features/chat/stores/chatStore";
import {
  clearAccountQuotaWait,
  deferForAccountQuota,
} from "@/features/chat/lib/accountQuotaWait";
import {
  resetBackgroundQueueDrainStateForTesting,
  useBackgroundQueuedMessageDrain,
} from "./useBackgroundQueuedMessageDrain";

const mocks = vi.hoisted(() => ({
  sendQueuedPromptToExistingSessionInBackground: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), {
    error: (...args: unknown[]) => mocks.toastError(...args),
  }),
}));

vi.mock("@/features/chat/lib/queuedSessionSend", () => ({
  sendQueuedPromptToExistingSessionInBackground: (...args: unknown[]) =>
    mocks.sendQueuedPromptToExistingSessionInBackground(...args),
}));

function DrainHarness({
  sessionId,
  ownerReady,
}: {
  sessionId?: string;
  ownerReady?: boolean;
} = {}) {
  useBackgroundQueuedMessageDrain(sessionId, ownerReady);
  return null;
}

function releasedRecord(): QueuedMessageRecord & { kind: "transport-ready" } {
  return {
    kind: "transport-ready",
    recordId: "record-1",
    releasedFromDeferred: true,
    payload: {
      text: "held prompt",
      persona: { kind: "persona", id: "persona-1" },
      attachments: [
        {
          id: "attachment-1",
          kind: "file",
          name: "notes.txt",
          path: "/tmp/notes.txt",
        },
      ],
      sendOptions: {
        displayText: "Visible prompt",
        assistantPrompt: "Continue",
      },
    },
  };
}

function agentBuilderRecord(): QueuedMessageRecord & {
  kind: "transport-ready";
} {
  return {
    kind: "transport-ready",
    recordId: "agent-builder-record",
    payload: {
      text: "make a reviewer",
      persona: { kind: "inherit" },
      sendOptions: {
        chips: [{ label: "agent-builder", type: "skill" }],
      },
    },
  };
}

function ordinaryRecord(): QueuedMessageRecord & { kind: "transport-ready" } {
  return {
    kind: "transport-ready",
    recordId: "ordinary-record",
    payload: {
      text: "ordinary prompt",
      persona: { kind: "inherit" },
    },
  };
}

const DRAFT_SESSION_ID = "draft-session";
const BACKEND_SESSION_ID = "backend-session";

/** A renderer-local chat whose backend session has not been created yet. */
function seedDraftSession(creationState: "pending" | "failed" = "pending") {
  useChatSessionStore.setState((state) => ({
    sessions: [
      {
        id: DRAFT_SESSION_ID,
        title: "New chat",
        createdAt: "2026-01-01T00:00:00Z",
        updatedAt: "2026-01-01T00:00:00Z",
        messageCount: 0,
        executionTarget: { harnessId: "goose" },
        clientSessionId: DRAFT_SESSION_ID,
        creationState,
      },
      ...state.sessions,
    ],
  }));
}

/** The store writes AppShell makes, in order, when creation completes. */
function promoteDraft() {
  useChatStore
    .getState()
    .promoteSessionId(DRAFT_SESSION_ID, BACKEND_SESSION_ID);
  useChatSessionStore
    .getState()
    .promoteDraftSession(DRAFT_SESSION_ID, BACKEND_SESSION_ID, {});
}

describe("useBackgroundQueuedMessageDrain", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetForegroundQueueOwnershipForTesting();
    resetBackgroundQueueDrainStateForTesting();
    vi.spyOn(queuePersistence, "loadPersistedMessageQueues").mockResolvedValue(
      {},
    );
    mocks.sendQueuedPromptToExistingSessionInBackground.mockResolvedValue(
      undefined,
    );
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      queuedMessageBySession: {},
      stoppedMessagesBySession: {},
      draftsBySession: {},
      activeSessionId: null,
      isConnected: false,
    });
    useQueuedAttemptStore.setState({ attemptBySession: {} });
    useChatSessionStore.setState({
      sessions: [
        {
          id: "session-1",
          title: "Session",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          messageCount: 0,
          executionTarget: { harnessId: "goose" },
        },
        {
          id: "main-session",
          title: "Main",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          messageCount: 0,
          executionTarget: { harnessId: "goose" },
        },
        {
          id: "detached-session",
          title: "Detached",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          messageCount: 0,
          executionTarget: { harnessId: "goose" },
        },
      ],
      hasHydratedSessions: true,
    });
  });

  it("restores a proven unaccepted head ahead of later records and waits without spinning", async () => {
    const first = releasedRecord();
    const next = ordinaryRecord();
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [first, next] },
    });
    mocks.sendQueuedPromptToExistingSessionInBackground.mockImplementationOnce(
      (
        sessionId: string,
        _record: QueuedMessageRecord,
        beforeCommit: () => void,
        dispatched: () => void,
      ) => {
        beforeCommit();
        const error = {
          data: { kind: "account_quota_wait", promptNotAccepted: true },
        };
        // A real dispatch owns a streaming runtime until sendCore receives the rejection.
        useChatStore.getState().setChatState(sessionId, "streaming");
        dispatched();
        deferForAccountQuota(sessionId, error);
        useChatStore.getState().setChatState(sessionId, "idle");
        return Promise.reject(error);
      },
    );
    const view = render(<DrainHarness />);
    await waitFor(() =>
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"]?.[0],
      ).toBe(first),
    );
    expect(useChatStore.getState().queuedMessageBySession["session-1"]).toEqual(
      [first, next],
    );
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).toHaveBeenCalledTimes(1);
    view.unmount();
    clearAccountQuotaWait("session-1");
  });

  it("restores an unaccepted head even when an account switch cleared its wait first", async () => {
    const original = releasedRecord();
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [original] },
    });
    mocks.sendQueuedPromptToExistingSessionInBackground.mockImplementationOnce(
      (
        sessionId: string,
        _record: QueuedMessageRecord,
        beforeCommit: () => void,
        dispatched: () => void,
      ) => {
        beforeCommit();
        useChatStore.getState().setChatState(sessionId, "streaming");
        dispatched();
        const error = {
          data: { kind: "account_quota_wait", promptNotAccepted: true },
        };
        deferForAccountQuota(sessionId, error);
        clearAccountQuotaWait(sessionId);
        // Keep runtime busy to inspect restoration before the next dispatch.
        return Promise.reject(error);
      },
    );
    const view = render(<DrainHarness />);
    await waitFor(() =>
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"]?.[0],
      ).toBe(original),
    );
    view.unmount();
  });

  it("parks a prompt the host withdrew first in its queue with the refusal and sends nothing after it", async () => {
    const first = releasedRecord();
    const next = ordinaryRecord();
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [first, next] },
    });
    const refusal = {
      message: "Internal error",
      data: {
        message: "The provider refuses requests.",
        promptNotAccepted: true,
      },
    };
    mocks.sendQueuedPromptToExistingSessionInBackground.mockImplementationOnce(
      (
        sessionId: string,
        _record: QueuedMessageRecord,
        beforeCommit: () => void,
        dispatched: () => void,
        withdrawn: (error: unknown) => void,
      ) => {
        beforeCommit();
        useChatStore.getState().setChatState(sessionId, "streaming");
        dispatched();
        // sendCore hands the prompt back before the session returns to idle.
        withdrawn(refusal);
        useChatStore.getState().setChatState(sessionId, "idle");
        return Promise.reject(refusal);
      },
    );
    const view = render(<DrainHarness />);
    await waitFor(() =>
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"]?.[0]?.kind,
      ).toBe("deferred"),
    );
    const queue = useChatStore.getState().queuedMessageBySession["session-1"];
    expect(queue.map((record) => record.recordId)).toEqual([
      first.recordId,
      next.recordId,
    ]);
    // Same message, sent again as a new task: the refused one stays recorded.
    expect(queue[0].payload).toEqual({
      ...first.payload,
      executorRequestKey: expect.stringMatching(/^chat:[0-9a-f-]{36}$/),
    });
    expect(queue[0].kind === "deferred" && queue[0].state).toMatchObject({
      type: "workspace-first-send",
      status: "failed",
      error: "The provider refuses requests.",
    });
    await act(async () => Promise.resolve());
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
    expect(mocks.toastError.mock.calls[0][1]).toEqual({
      description: "The provider refuses requests.",
    });
    view.unmount();
  });

  it("waits for session hydration before draining a persisted released head", async () => {
    const released = releasedRecord();
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [released] },
    });
    useChatSessionStore.setState({ sessions: [], hasHydratedSessions: false });

    render(<DrainHarness />);
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();
    expect(
      useChatStore.getState().queuedMessageBySession["session-1"]?.[0],
    ).toBe(released);

    act(() => {
      useChatSessionStore.setState({
        sessions: [
          {
            id: "session-1",
            title: "Hydrated session",
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
            messageCount: 0,
            executionTarget: { harnessId: "goose" },
          },
        ],
        hasHydratedSessions: true,
      });
    });

    await waitFor(() => {
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledOnce();
    });
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).toHaveBeenCalledWith(
      "session-1",
      released,
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
    );
  });

  it("keeps a persisted released head when hydration proves the session missing", () => {
    const released = releasedRecord();
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [released] },
    });
    useChatSessionStore.setState({ sessions: [], hasHydratedSessions: false });

    render(<DrainHarness />);
    act(() => {
      useChatSessionStore.setState({ sessions: [], hasHydratedSessions: true });
    });

    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();
    expect(
      useChatStore.getState().queuedMessageBySession["session-1"]?.[0],
    ).toBe(released);
  });

  it("drains a released deferred payload independently of the Flockctl bridge", async () => {
    const released = releasedRecord();
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [released] },
    });

    render(<DrainHarness />);

    await waitFor(() => {
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledWith(
        "session-1",
        released,
        expect.any(Function),
        expect.any(Function),
        expect.any(Function),
      );
    });
    expect(
      useChatStore.getState().queuedMessageBySession["session-1"],
    ).toBeUndefined();
  });

  it("commits only the submitted replacement when editing starts during preparation", async () => {
    const released = releasedRecord();
    released.payload.executorRequestKey = "chat:original-released-task";
    const committedPayloads: QueuedMessageRecord["payload"][] = [];
    mocks.sendQueuedPromptToExistingSessionInBackground
      .mockImplementationOnce(
        async (
          _sessionId: string,
          _record: QueuedMessageRecord,
          beforeUserMessageCommitted: () => void,
        ) => {
          useChatStore
            .getState()
            .setQueuedMessageEditing("session-1", released.recordId, true);
          beforeUserMessageCommitted();
          committedPayloads.push(released.payload);
        },
      )
      .mockImplementationOnce(
        async (
          _sessionId: string,
          record: QueuedMessageRecord,
          beforeUserMessageCommitted: () => void,
        ) => {
          beforeUserMessageCommitted();
          committedPayloads.push(record.payload);
        },
      );
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [released] },
    });

    render(<DrainHarness />);

    await waitFor(() => {
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledTimes(1);
    });
    expect(committedPayloads).toEqual([]);

    const replacementPayload = {
      ...released.payload,
      text: "submitted replacement",
    };
    act(() => {
      useChatStore
        .getState()
        .updateQueuedMessage(
          "session-1",
          released.recordId,
          replacementPayload,
        );
    });

    await waitFor(() => {
      expect(committedPayloads).toEqual([
        {
          ...replacementPayload,
          executorRequestKey: expect.stringMatching(/^chat:/),
        },
      ]);
    });
    const submittedRecord = mocks.sendQueuedPromptToExistingSessionInBackground
      .mock.calls[1][1] as QueuedMessageRecord;
    expect(committedPayloads[0]).toBe(submittedRecord.payload);
    expect(submittedRecord.recordId).toBe(released.recordId);
    expect(submittedRecord.payload.executorRequestKey).not.toBe(
      released.payload.executorRequestKey,
    );
  });

  it("serializes a synchronous contention release after attempt settlement", async () => {
    const released = releasedRecord();
    const cancel = vi.fn();
    const waiter: SessionDispatchReleaseWaiter = {
      wait: vi.fn((resume) => {
        resume();
        return cancel;
      }),
      cancel,
    };
    mocks.sendQueuedPromptToExistingSessionInBackground.mockRejectedValueOnce(
      new SessionDispatchContentionError(waiter),
    );
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [released] },
    });

    render(<DrainHarness />);

    await waitFor(() =>
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledTimes(2),
    );
    expect(waiter.wait).toHaveBeenCalledOnce();
  });

  it("keeps a head stopped while it waits for another send of its chat", async () => {
    let release: (() => void) | undefined;
    mocks.sendQueuedPromptToExistingSessionInBackground.mockRejectedValueOnce(
      new SessionDispatchContentionError({
        wait: (resume) => {
          release = resume;
          return () => undefined;
        },
        cancel: () => undefined,
      }),
    );
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [releasedRecord()] },
    });
    render(<DrainHarness />);
    await waitFor(() => expect(release).toBeDefined());
    await act(async () => {});

    expect(stopPreparingMessage("session-1")).toBe(true);
    await act(async () => release?.());
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).toHaveBeenCalledOnce();
    const { queuedMessageBySession, stoppedMessagesBySession } =
      useChatStore.getState();
    expect(queuedMessageBySession["session-1"]).toBeUndefined();
    expect(stoppedMessagesBySession["session-1"]).toEqual([
      { recordId: "record-1", payload: releasedRecord().payload },
    ]);
  });

  it("parks a failed released payload in a visible terminal state", async () => {
    const released = releasedRecord();
    mocks.sendQueuedPromptToExistingSessionInBackground.mockRejectedValueOnce(
      new Error("preparation rejected"),
    );
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [released] },
    });

    render(<DrainHarness />);

    await waitFor(() => {
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledWith(
        "session-1",
        released,
        expect.any(Function),
        expect.any(Function),
        expect.any(Function),
      );
    });
    await waitFor(() => {
      expect(
        useChatStore.getState().queuedMessageBySession["session-1"]?.[0],
      ).toMatchObject({
        kind: "deferred",
        recordId: released.recordId,
        payload: released.payload,
        state: {
          type: "workspace-first-send",
          status: "failed",
          // The operator sees why, not only that it failed.
          error: expect.stringContaining("preparation rejected"),
        },
      });
    });
    expect(mocks.toastError).toHaveBeenCalledWith(
      "Session",
      expect.objectContaining({
        description: expect.stringContaining("preparation rejected"),
      }),
    );
  });

  it.each([
    ["fails", new Error("preparation rejected")],
    [
      "is refused for a spent quota",
      { data: { kind: "account_quota_wait", promptNotAccepted: true } },
    ],
  ])("keeps a head stopped while it is prepared, also when its preparation %s later", async (_outcome, error) => {
    let fail!: (error: unknown) => void;
    mocks.sendQueuedPromptToExistingSessionInBackground.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    const next = ordinaryRecord();
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [releasedRecord(), next] },
    });
    render(<DrainHarness />);
    await waitFor(() =>
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledOnce(),
    );

    expect(stopPreparingMessage("session-1")).toBe(true);
    await act(async () => fail(error));
    await waitFor(() =>
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledTimes(2),
    );
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground.mock.calls[1][1],
    ).toBe(next);
    const { queuedMessageBySession, stoppedMessagesBySession } =
      useChatStore.getState();
    expect(stoppedMessagesBySession["session-1"]).toEqual([
      { recordId: "record-1", payload: releasedRecord().payload },
    ]);
    expect(queuedMessageBySession["session-1"]).toBeUndefined();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("lets go of a head its session already accepted and sends the next one", async () => {
    const accepted = ordinaryRecord();
    const next = {
      ...ordinaryRecord(),
      recordId: "record-next",
      payload: { ...ordinaryRecord().payload, text: "next prompt" },
    };
    mocks.sendQueuedPromptToExistingSessionInBackground.mockRejectedValueOnce(
      new QueuedMessageAlreadyAcceptedError("chat:accepted-before-restart"),
    );
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [accepted, next] },
    });

    render(<DrainHarness />);

    await waitFor(() =>
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledTimes(2),
    );
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground.mock.calls[1][1],
    ).toMatchObject({ recordId: "record-next" });
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("drains an ordinary queued head when no foreground chat owns the session", async () => {
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [ordinaryRecord()] },
    });

    render(<DrainHarness />);

    await waitFor(() =>
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledOnce(),
    );
  });

  it("defers an ordinary queued head to a mounted foreground owner", () => {
    const releaseOwner = registerForegroundQueueOwner("session-1");
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [ordinaryRecord()] },
    });

    render(<DrainHarness />);

    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();
    releaseOwner();
  });

  it("keeps excluding a restored head after an incidental load clears the flag", async () => {
    const restored = { ...ordinaryRecord(), restored: true };
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [restored] },
    });

    render(<DrainHarness />);
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();

    // Simulate markQueuedMessagesReady from a session load the user did not
    // initiate: the flag clears and a new head object appears.
    act(() => useChatStore.getState().markQueuedMessagesReady("session-1"));

    await act(async () => {
      await Promise.resolve();
    });
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();
  });

  it("drains an ordinary queued head after the foreground owner unmounts", async () => {
    const releaseOwner = registerForegroundQueueOwner("session-1");
    useChatStore.setState({
      queuedMessageBySession: { "session-1": [ordinaryRecord()] },
    });

    render(<DrainHarness />);
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();

    act(() => releaseOwner());

    await waitFor(() =>
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledOnce(),
    );
  });

  it("holds a queued head while its session is still being created, then sends it against the promoted id", async () => {
    seedDraftSession();
    useChatStore.setState({
      queuedMessageBySession: { [DRAFT_SESSION_ID]: [ordinaryRecord()] },
    });

    render(<DrainHarness />);
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();

    act(() => promoteDraft());

    await waitFor(() =>
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledOnce(),
    );
    // The draft id is renderer-local; sending against it is the reported bug.
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground.mock.calls.map(
        (call) => call[0],
      ),
    ).toEqual([BACKEND_SESSION_ID]);
  });

  it("keeps an unmounted Agent Builder head parked after promotion until its draft target is prepared", async () => {
    const builder = agentBuilderRecord();
    seedDraftSession();
    useChatStore.setState({
      queuedMessageBySession: { [DRAFT_SESSION_ID]: [builder] },
    });

    render(<DrainHarness />);
    act(() => promoteDraft());

    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();
    expect(
      useChatStore.getState().queuedMessageBySession[BACKEND_SESSION_ID]?.[0],
    ).toBe(builder);

    const releaseOwner = registerForegroundQueueOwner(BACKEND_SESSION_ID);
    act(() => {
      useChatSessionStore.getState().patchSession(BACKEND_SESSION_ID, {
        intent: "build-agent",
        agentBuilderOpen: true,
        targetAgentPath: "/Users/x/.agents/agents/reviewer.md",
        targetAgentSlug: "reviewer",
      });
    });
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();

    act(() => releaseOwner());

    await waitFor(() =>
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledOnce(),
    );
    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).toHaveBeenCalledWith(
      BACKEND_SESSION_ID,
      builder,
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
    );
  });

  it("leaves a just-promoted head to a foreground owner still keyed to the draft id", async () => {
    const ordinary = ordinaryRecord();
    seedDraftSession();
    useChatStore.setState({
      queuedMessageBySession: { [DRAFT_SESSION_ID]: [ordinary] },
    });
    // The real hand-off timeline: the mounted ChatView owns the draft id and
    // stays registered there until React commits the promoted id, which is
    // after the synchronous store writes below. Claiming the head in that
    // window makes this drain's hydration race the foreground send.
    const releaseOwner = registerForegroundQueueOwner(DRAFT_SESSION_ID);

    render(<DrainHarness />);
    act(() => promoteDraft());

    expect(
      mocks.sendQueuedPromptToExistingSessionInBackground,
    ).not.toHaveBeenCalled();
    expect(
      useChatStore.getState().queuedMessageBySession[BACKEND_SESSION_ID]?.[0],
    ).toBe(ordinary);

    // The user leaves before the foreground drain sends it: this drain takes
    // over, against the promoted id.
    act(() => releaseOwner());

    await waitFor(() =>
      expect(
        mocks.sendQueuedPromptToExistingSessionInBackground,
      ).toHaveBeenCalledWith(
        BACKEND_SESSION_ID,
        ordinary,
        expect.any(Function),
        expect.any(Function),
        expect.any(Function),
      ),
    );
  });
});
