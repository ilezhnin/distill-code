import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  claimSessionPrompt,
  releaseSessionPrompt,
} from "@/features/chat/lib/sessionPromptOwnership";
import {
  acquireSessionDispatchTarget,
  cancelSessionTarget,
} from "@/features/chat/lib/sessionTargetCoordinator";
import {
  isTranscriptHydrated,
  markTranscriptHydrated,
} from "@/features/chat/lib/transcriptHydration";
import { buildTranscriptItems } from "@/features/chat/transcript/projection/buildTranscriptItems";
import type { SessionChatRuntime } from "@/shared/types/chat";
import type { Message } from "@/shared/types/messages";
import { useChatSessionStore } from "../chatSessionStore";
import {
  onChatSessionReleased,
  registerRetainedTranscriptPredicate,
  useChatStore,
} from "../chatStore";
import { useChildChatTabsStore } from "../childChatTabsStore";
import { loadCachedDrafts } from "../draftPersistence";
import { loadCachedUnreadSessionIds } from "../unreadPersistence";

function makeMessage(overrides: Partial<Message> = {}): Message {
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    created: Date.now(),
    content: [{ type: "text", text: "hello" }],
    metadata: { userVisible: true },
    ...overrides,
  };
}

function getRuntime(sessionId: string) {
  return useChatStore.getState().getSessionRuntime(sessionId);
}

function oversizedMessage() {
  return makeMessage({
    content: [{ type: "text", text: "x".repeat(49_000_000) }],
  });
}

function nextTask() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("chatStore", () => {
  beforeEach(() => {
    window.localStorage.removeItem("flock:unread-sessions");
    window.localStorage.removeItem("flock:chat-message-queues:v1");
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      queuedMessageBySession: {},
      draftsBySession: {},
      nonEmptyDraftSessionIds: new Set(),
      skillDraftsBySession: {},
      draftAttachmentsBySession: {},
      activeSessionId: null,
      recentMessageSessionIds: [],
      isViewingActiveSession: false,
      isConnected: false,
      loadingSessionIds: new Set(),
      scrollTargetMessageBySession: {},
    });
  });

  it("does not evict inactive messages for a running session", () => {
    useChatStore.getState().setActiveSession("running");
    useChatStore
      .getState()
      .setMessages("running", [makeMessage({ id: "running-message" })]);
    useChatStore.getState().setStreamingMessageId("running", "running-message");
    useChatStore.getState().setChatState("running", "streaming");

    for (let index = 1; index <= 11; index += 1) {
      const sessionId = `s${index}`;
      useChatStore.getState().setActiveSession(sessionId);
      useChatStore
        .getState()
        .setMessages(sessionId, [makeMessage({ id: `message-${index}` })]);
    }

    expect(useChatStore.getState().messagesBySession.running).toHaveLength(1);
  });

  it("drops the least recently opened chat once cached transcripts outgrow their budget", () => {
    const heavy = (id: string) =>
      makeMessage({
        id,
        content: [{ type: "text", text: "x".repeat(20_000_000) }],
      });
    const store = useChatStore.getState();
    store.setActiveSession("oldest");
    store.setMessages("oldest", [heavy("oldest-message")]);
    store.setActiveSession("older");
    store.setMessages("older", [heavy("older-message")]);
    store.setActiveSession("open");
    store.setMessages("open", [heavy("open-message")]);

    const cached = useChatStore.getState().messagesBySession;
    expect(cached.oldest).toBeUndefined();
    expect(cached.older).toHaveLength(1);
    expect(cached.open).toHaveLength(1);
  });

  it("keeps recent settled user chats cached while busy un-opened workers exceed the budget, then trims the workers once settled", async () => {
    const chunk = (id: string, chars: number) =>
      makeMessage({
        id,
        content: [{ type: "text", text: "x".repeat(chars) }],
      });
    const store = useChatStore.getState();
    store.setActiveSession("conductor-a");
    store.setMessages("conductor-a", [chunk("msg-a", 10_000_000)]);
    store.setActiveSession("conductor-b");
    store.setMessages("conductor-b", [chunk("msg-b", 10_000_000)]);
    store.setActiveSession("chat-c");
    store.setMessages("chat-c", [chunk("msg-c", 8_000_000)]);

    for (let i = 0; i < 8; i += 1) {
      const workerId = `worker-${i}`;
      store.setChatState(workerId, "streaming");
      store.setMessages(workerId, [chunk(`w-msg-${i}`, 4_000_000)]);
    }

    const whileRunning = useChatStore.getState().messagesBySession;
    expect(whileRunning["conductor-a"]).toHaveLength(1);
    expect(whileRunning["conductor-b"]).toHaveLength(1);
    expect(whileRunning["chat-c"]).toHaveLength(1);

    for (let i = 0; i < 8; i += 1) {
      store.setChatState(`worker-${i}`, "idle");
    }
    await nextTask();

    const afterSettled = useChatStore.getState().messagesBySession;
    expect(afterSettled["conductor-a"]).toHaveLength(1);
    expect(afterSettled["conductor-b"]).toHaveLength(1);
    expect(afterSettled["chat-c"]).toHaveLength(1);
    const remainingWorkers = Object.keys(afterSettled).filter((id) =>
      id.startsWith("worker-"),
    );
    expect(remainingWorkers.length).toBeLessThanOrEqual(5);
  });

  it("trims a settled wave after its reply readers finish, without another navigation", async () => {
    const store = useChatStore.getState();
    store.setActiveSession("w0");
    for (let i = 0; i < 12; i++) {
      store.setChatState(`w${i}`, "streaming");
      store.setMessages(`w${i}`, [makeMessage()]);
    }
    store.setActiveRunId("w1", "next-run");
    store.setRunCancellationPending("w2", true);
    store.setStreamingMessageId("w3", "still-writing");
    store.setSessionLoading("w4", true);
    const owner = claimSessionPrompt("w5");
    const released = vi.fn();
    const stop = onChatSessionReleased(released);
    try {
      for (let i = 0; i < 12; i++) {
        if (i !== 3) store.setChatState(`w${i}`, "idle");
      }
      expect(released).not.toHaveBeenCalled();
      store.setChatState("w6", "thinking");
      await nextTask();
      const cached = useChatStore.getState().messagesBySession;
      expect(Object.keys(cached)).toHaveLength(10);
      expect(released.mock.calls).toEqual([["w7"], ["w8"]]);
    } finally {
      stop();
      releaseSessionPrompt("w5", owner);
    }
  });

  it("releases a finished background replay only after its caller can read the transcript", async () => {
    const store = useChatStore.getState();
    store.setActiveSession("front");
    store.setSessionLoading("history", true);
    store.setMessages("history", [oversizedMessage()]);
    markTranscriptHydrated("history");
    store.setSessionLoading("history", false);
    await Promise.resolve();
    expect(useChatStore.getState().messagesBySession.history).toHaveLength(1);
    await nextTask();
    expect(isTranscriptHydrated("history")).toBe(false);
    expect(useChatStore.getState().messagesBySession.history).toBeUndefined();
  });

  it("keeps replay through asynchronous dispatch preparation, then trims a parked queue", async () => {
    const id = "background";
    const store = useChatStore.getState();
    store.setActiveSession("front");
    store.setMessages("front", [oversizedMessage()]);
    store.enqueueTransportReadyMessage(id, {
      persona: { kind: "inherit" },
      text: "continue",
    });
    const { sessions } = useChatSessionStore.getState();
    useChatSessionStore.setState({
      sessions: [
        {
          id,
          title: "Background chat",
          createdAt: "2026-08-17T00:00:00.000Z",
          updatedAt: "2026-08-17T00:00:00.000Z",
          messageCount: 1,
          executionTarget: { harnessId: "goose" },
        },
      ],
    });
    const lease = acquireSessionDispatchTarget(id);
    try {
      expect(lease.status).toBe("acquired");
      store.setSessionLoading(id, true);
      store.setMessages(id, [makeMessage()]);
      markTranscriptHydrated(id);
      store.setSessionLoading(id, false);
      await nextTask();
      expect(isTranscriptHydrated(id)).toBe(true);
      expect(useChatStore.getState().messagesBySession[id]).toHaveLength(1);
      lease.release?.();
      // A target change can acquire the next lease before the trim runs.
      expect(acquireSessionDispatchTarget(id).status).toBe("acquired");
      await nextTask();
      expect(isTranscriptHydrated(id)).toBe(true);
      cancelSessionTarget(id);
      await Promise.resolve();
      await nextTask();
      const { messagesBySession, queuedMessageBySession } =
        useChatStore.getState();
      expect(messagesBySession[id]).toBeUndefined();
      expect(queuedMessageBySession[id]).toHaveLength(1);
    } finally {
      cancelSessionTarget(id);
      useChatSessionStore.setState({ sessions });
    }
  });

  it("drops a large previous transcript when returning to a cached chat", () => {
    const store = useChatStore.getState();
    store.setActiveSession("previous");
    store.setMessages("previous", [oversizedMessage()]);
    store.setMessages("next", [makeMessage()]);
    store.setActiveSession("next");
    expect(Object.keys(useChatStore.getState().messagesBySession)).toEqual([
      "next",
    ]);
  });

  it("rechecks the budget after a tool result expands in an open transcript", async () => {
    const store = useChatStore.getState();
    store.setActiveSession("front");
    store.setMessages("other", [makeMessage()]);
    store.setMessages("front", [makeMessage({ id: "tool" })]);
    store.updateMessage(
      "front",
      "tool",
      (message) => ({ ...message, content: oversizedMessage().content }),
      { fromHistory: true },
    );
    await nextTask();
    expect(Object.keys(useChatStore.getState().messagesBySession)).toEqual([
      "front",
    ]);
  });

  it("keeps parked errors and a pending intervention under cache pressure", async () => {
    const store = useChatStore.getState();
    store.setError("notice", "Awaiting review");
    store.addMessage("notice", makeMessage({ role: "system" }));
    store.addMessage(
      "steer",
      makeMessage({
        id: "pending",
        role: "user",
        metadata: { delivery: "steering" },
      }),
    );
    store.setPendingInterventionBoundary("steer", {
      interventionMessageId: "pending",
    });
    store.setActiveSession("large");
    store.setMessages("large", [oversizedMessage()]);
    expect(Object.keys(useChatStore.getState().messagesBySession)).toEqual([
      "notice",
      "steer",
      "large",
    ]);
    store.removeMessage("steer", "pending");
    store.setPendingInterventionBoundary("steer", null);
    await nextTask();
    expect(Object.keys(useChatStore.getState().messagesBySession)).toEqual([
      "notice",
      "large",
    ]);
  });

  it("keeps the displayed worker through replay and trims it after the panel closes", async () => {
    const store = useChatStore.getState();
    const tabs = useChildChatTabsStore.getState();
    store.setActiveSession("parent");
    tabs.open("parent", { sessionId: "worker", name: "Worker" });
    try {
      store.setSessionLoading("worker", true);
      store.setMessages("worker", [oversizedMessage()]);
      store.setSessionLoading("worker", false);
      await nextTask();
      expect(useChatStore.getState().messagesBySession.worker).toHaveLength(1);
    } finally {
      tabs.closeAll("parent");
    }
    await nextTask();
    expect(Object.keys(useChatStore.getState().messagesBySession)).toEqual([]);
  });

  it("appends streamed text only within the targeted session", () => {
    const streaming = makeMessage({
      id: "stream-1",
      content: [{ type: "text", text: "" }],
    });

    useChatStore.getState().setMessages("s1", [streaming]);
    useChatStore.getState().setStreamingMessageId("s1", "stream-1");
    useChatStore.getState().updateStreamingText("s1", "Hello");
    useChatStore.getState().updateStreamingText("s1", " world");

    const updated = useChatStore.getState().messagesBySession.s1[0];
    expect(updated.content[0]).toEqual({ type: "text", text: "Hello world" });
    expect(getRuntime("s2").streamingMessageId).toBeNull();
  });

  it("does not remeasure historical content on streaming updates", async () => {
    const store = useChatStore.getState();
    const readText = vi.fn(() => "previous reply");
    const previous = makeMessage({
      content: [
        {
          type: "text",
          get text() {
            return readText();
          },
        },
      ],
    });
    store.setChatState("live", "streaming");
    store.setMessages("live", [previous, makeMessage({ id: "tail" })]);
    expect(readText).toHaveBeenCalledOnce();
    store.appendStreamingText("live", "tail", "first");
    store.appendStreamingText("live", "tail", "second");
    await nextTask();
    expect(readText).toHaveBeenCalledOnce();
  });

  it("inserts a continuation assistant after a contiguous delivered steer batch", () => {
    const store = useChatStore.getState();
    store.setMessages("s1", [
      makeMessage({
        id: "assistant-before-steer",
        role: "assistant",
        created: 1,
        content: [{ type: "text", text: "First answer" }],
        metadata: {
          userVisible: true,
          agentVisible: true,
          completionStatus: "inProgress",
        },
      }),
      makeMessage({
        id: "steer-1",
        role: "user",
        created: 2,
        content: [{ type: "text", text: "first steer" }],
        metadata: { userVisible: true, delivery: "steer" },
      }),
      makeMessage({
        id: "steer-2",
        role: "user",
        created: 2,
        content: [{ type: "text", text: "second steer" }],
        metadata: { userVisible: true, delivery: "steer" },
      }),
    ]);
    store.setStreamingMessageId("s1", "assistant-before-steer");
    store.setPendingInterventionBoundary("s1", {
      interventionMessageId: "steer-1",
    });

    store.startAssistantStreamAfterIntervention("s1");
    store.updateStreamingText("s1", "Second answer");

    const messages = useChatStore.getState().messagesBySession.s1;
    expect(messages.map((message) => message.id)).toEqual([
      "assistant-before-steer",
      "steer-1",
      "steer-2",
      messages[3].id,
    ]);
    expect(messages[0].metadata?.completionStatus).toBe("completed");
    expect(messages[3]).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Second answer" }],
      metadata: { completionStatus: "inProgress" },
    });
    expect(getRuntime("s1").streamingMessageId).toBe(messages[3].id);
    expect(getRuntime("s1").pendingInterventionBoundary).toBeNull();
  });

  it("transitions a session to error without affecting another session", () => {
    const store = useChatStore.getState();

    store.setChatState("s1", "streaming");
    store.setChatState("s2", "thinking");
    store.setError("s1", "boom");

    expect(getRuntime("s1").chatState).toBe("error");
    expect(getRuntime("s1").error).toBe("boom");
    expect(getRuntime("s2").chatState).toBe("thinking");
    expect(getRuntime("s2").error).toBeNull();
  });

  function replyWithAnOpenToolCall(): Message {
    return {
      id: "reply-1",
      role: "assistant",
      created: 1,
      content: [
        {
          type: "toolRequest",
          id: "tool-1",
          name: "Edit agent_skills.rs",
          arguments: {},
          status: "in_progress",
          startedAt: 1,
        },
      ],
      metadata: { userVisible: true, agentVisible: true },
    };
  }

  function toolCallStatus(sessionId: string): string | undefined {
    const block =
      useChatStore.getState().messagesBySession[sessionId]?.[0]?.content[0];
    return block?.type === "toolRequest" ? block.status : undefined;
  }

  it("stops the tool calls a settled run left running, in the same write", () => {
    const store = useChatStore.getState();
    store.setMessages("s1", [replyWithAnOpenToolCall()]);
    store.setActiveRunId("s1", "run-1");

    let writes = 0;
    const unsubscribe = useChatStore.subscribe(() => {
      writes += 1;
    });
    store.settleActiveRun("s1");
    unsubscribe();

    expect(writes).toBe(1);
    expect(toolCallStatus("s1")).toBe("stopped");
  });

  it("leaves the calls of a chat that is already streaming its next turn", () => {
    const store = useChatStore.getState();
    store.setMessages("s1", [replyWithAnOpenToolCall()]);
    store.setChatState("s1", "streaming");
    store.setActiveRunId("s1", "run-1");

    store.settleActiveRun("s1");

    expect(toolCallStatus("s1")).toBe("in_progress");
  });

  it("promotes all local chat state to a real ACP session id", () => {
    const message = makeMessage({ id: "message-1" });
    const store = useChatStore.getState();

    store.setActiveSession("local-session");
    store.setMessages("local-session", [message]);
    store.setChatState("local-session", "thinking");
    store.setDraft("local-session", "draft text");
    store.setSkillDrafts("local-session", [{ id: "skill-1", name: "Skill" }]);
    const queuedAttachment = {
      id: "queued-attachment-1",
      kind: "file" as const,
      name: "queued-notes.txt",
      path: "/tmp/queued-notes.txt",
    };
    const queuedSendOptions = {
      assistantPrompt: "Use these skills for this request: code-review.",
      displayText: "@Reviewer queued text",
      chips: [
        {
          id: "reviewer",
          label: "Reviewer",
          agentRole: "active" as const,
          type: "agent" as const,
        },
        { label: "code-review", type: "skill" as const },
      ],
    };
    store.setDraftAttachments("local-session", [
      {
        id: "attachment-1",
        kind: "file",
        name: "report.pdf",
        path: "/tmp/report.pdf",
      },
    ]);
    store.enqueueTransportReadyMessage("local-session", {
      persona: { kind: "persona", id: "reviewer" },
      text: "@Reviewer queued text",
      attachments: [queuedAttachment],
      sendOptions: queuedSendOptions,
    });
    const queuedBeforePromotion =
      useChatStore.getState().queuedMessageBySession["local-session"][0];
    expect(queuedBeforePromotion.payload.executorRequestKey).toMatch(/^chat:/);
    store.setSessionLoading("local-session", true);
    store.setScrollTargetMessage("local-session", "message-1", "query");

    store.promoteSessionId("local-session", "acp-session");

    const state = useChatStore.getState();
    expect(state.activeSessionId).toBe("acp-session");
    expect(state.messagesBySession["acp-session"]).toEqual([message]);
    expect(state.messagesBySession["local-session"]).toBeUndefined();
    expect(state.sessionStateById["acp-session"].chatState).toBe("thinking");
    expect(state.sessionStateById["local-session"]).toBeUndefined();
    expect(state.draftsBySession["acp-session"]).toBe("draft text");
    expect(state.draftsBySession["local-session"]).toBeUndefined();
    expect(state.skillDraftsBySession["acp-session"]).toEqual([
      { id: "skill-1", name: "Skill" },
    ]);
    expect(state.draftAttachmentsBySession["acp-session"]).toEqual([
      {
        id: "attachment-1",
        kind: "file",
        name: "report.pdf",
        path: "/tmp/report.pdf",
      },
    ]);
    expect(state.draftAttachmentsBySession["local-session"]).toBeUndefined();
    expect(state.queuedMessageBySession["acp-session"]?.[0]?.payload).toEqual({
      executorRequestKey: queuedBeforePromotion.payload.executorRequestKey,
      persona: { kind: "persona", id: "reviewer" },
      text: "@Reviewer queued text",
      attachments: [queuedAttachment],
      sendOptions: queuedSendOptions,
    });
    expect(state.queuedMessageBySession["acp-session"]?.[0]).toBe(
      queuedBeforePromotion,
    );
    expect(state.loadingSessionIds.has("acp-session")).toBe(true);
    expect(state.loadingSessionIds.has("local-session")).toBe(false);
    expect(state.scrollTargetMessageBySession["acp-session"]).toEqual({
      messageId: "message-1",
      query: "query",
    });
  });

  it("queues the chat's own message ahead of what other sessions and tools sent", () => {
    const store = useChatStore.getState();
    const fromAnotherSession = (text: string) => ({
      persona: { kind: "inherit" as const },
      text,
      sendOptions: {
        userMessageMetadata: {
          origin: "distillctl_cross_session" as const,
          distillSenderLabel: "flock-monitor",
        },
      },
    });
    const texts = () =>
      useChatStore
        .getState()
        .queuedMessageBySession.s1?.map((record) => record.payload.text);

    store.enqueueTransportReadyMessage("s1", fromAnotherSession("update 1"));
    store.enqueueTransportReadyMessage("s1", fromAnotherSession("update 2"));
    store.enqueueTransportReadyMessage("s1", {
      persona: { kind: "inherit" },
      text: "typed first",
    });
    expect(texts()).toEqual(["typed first", "update 1", "update 2"]);

    // The chat's own messages keep the order they were accepted in, and a
    // later update still joins the end.
    store.enqueueTransportReadyMessage("s1", {
      persona: { kind: "inherit" },
      text: "typed second",
    });
    store.enqueueTransportReadyMessage("s1", fromAnotherSession("update 3"));
    expect(texts()).toEqual([
      "typed first",
      "typed second",
      "update 1",
      "update 2",
      "update 3",
    ]);
  });

  it("updates and removes queue records by stable ID without reordering", () => {
    const store = useChatStore.getState();
    store.enqueueTransportReadyMessage("s1", {
      persona: { kind: "inherit" },
      text: "first",
    });
    store.enqueueTransportReadyMessage("s1", {
      persona: { kind: "inherit" },
      text: "second",
    });
    store.enqueueTransportReadyMessage("s1", {
      persona: { kind: "inherit" },
      text: "third",
    });
    const queue = useChatStore.getState().queuedMessageBySession.s1 ?? [];

    expect(
      store.updateQueuedMessage("s1", queue[1].recordId, {
        persona: { kind: "inherit" },
        text: "edited",
      }),
    ).toBe(true);
    expect(
      useChatStore.getState().queuedMessageBySession.s1?.map((record) => ({
        id: record.recordId,
        text: record.payload.text,
      })),
    ).toEqual([
      { id: queue[0].recordId, text: "first" },
      { id: queue[1].recordId, text: "edited" },
      { id: queue[2].recordId, text: "third" },
    ]);

    store.dismissQueuedMessage("s1", queue[1].recordId);
    expect(
      useChatStore
        .getState()
        .queuedMessageBySession.s1?.map((record) => record.payload.text),
    ).toEqual(["first", "third"]);
  });

  it("preserves an edit lock through defer and release", () => {
    const store = useChatStore.getState();
    store.enqueueTransportReadyMessage("s1", {
      persona: { kind: "inherit" },
      text: "original",
    });
    const recordId =
      useChatStore.getState().queuedMessageBySession.s1?.[0]?.recordId ?? "";

    expect(store.setQueuedMessageEditing("s1", recordId, true)).toBe(true);
    expect(
      store.deferTransportReadyMessage("s1", recordId, {
        type: "workspace-first-send",
        status: "creating",
      }),
    ).toBe(true);
    expect(store.releaseDeferredMessage("s1", recordId)).toBe(true);
    expect(
      useChatStore.getState().queuedMessageBySession.s1?.[0],
    ).toMatchObject({
      kind: "transport-ready",
      recordId,
      payload: { text: "original" },
      editing: true,
    });
  });

  it("parks interrupted workspace creation, clears edit locks, and restores targetless transport records", async () => {
    window.localStorage.setItem(
      "flock:chat-message-queues:v1",
      JSON.stringify({
        s1: [
          {
            kind: "deferred",
            recordId: "workspace",
            payload: { text: "build it" },
            editing: true,
            state: {
              type: "workspace-first-send",
              status: "creating",
              projectId: "project-1",
              desired: [],
            },
          },
          {
            kind: "transport-ready",
            recordId: "tail",
            payload: { text: "after setup" },
          },
        ],
      }),
    );

    vi.resetModules();
    const { useChatStore: freshChatStore } = await import("../chatStore");
    const queue = freshChatStore.getState().queuedMessageBySession.s1 ?? [];

    expect(queue).toHaveLength(2);
    expect(queue[0]).not.toHaveProperty("editing");
    expect(queue[0]).toMatchObject({
      kind: "deferred",
      recordId: "workspace",
      restored: true,
      state: {
        type: "workspace-first-send",
        status: "held",
      },
    });
    expect(queue[1]).toMatchObject({
      kind: "transport-ready",
      recordId: "tail",
      restored: true,
      payload: {
        text: "after setup",
        persona: { kind: "inherit" },
      },
    });
  });

  it("persists queue changes for restart recovery", () => {
    const store = useChatStore.getState();
    store.enqueueTransportReadyMessage("s1", {
      persona: { kind: "inherit" },
      text: "durable",
    });
    const record = useChatStore.getState().queuedMessageBySession.s1?.[0];
    expect(
      JSON.parse(
        window.localStorage.getItem("flock:chat-message-queues:v1") ?? "{}",
      ),
    ).toMatchObject({
      s1: [{ recordId: record?.recordId, payload: { text: "durable" } }],
    });

    store.dismissQueuedMessage("s1", record?.recordId);
    expect(
      window.localStorage.getItem("flock:chat-message-queues:v1"),
    ).toBeNull();
  });

  it("appends promoted records after an occupied destination queue", () => {
    const store = useChatStore.getState();
    store.enqueueTransportReadyMessage("acp-session", {
      persona: { kind: "inherit" },
      text: "existing",
    });
    store.enqueueTransportReadyMessage("local-session", {
      persona: { kind: "inherit" },
      text: "promoted-1",
    });
    store.enqueueTransportReadyMessage("local-session", {
      persona: { kind: "inherit" },
      text: "promoted-2",
    });

    store.promoteSessionId("local-session", "acp-session");

    expect(
      useChatStore
        .getState()
        .queuedMessageBySession["acp-session"]?.map(
          (record) => record.payload.text,
        ),
    ).toEqual(["existing", "promoted-1", "promoted-2"]);
    expect(
      useChatStore.getState().queuedMessageBySession["local-session"],
    ).toBeUndefined();
  });

  it("moves one record without disturbing either queue", () => {
    const store = useChatStore.getState();
    store.enqueueTransportReadyMessage("pending", {
      persona: { kind: "inherit" },
      text: "first",
    });
    store.enqueueTransportReadyMessage("pending", {
      persona: { kind: "inherit" },
      text: "second",
    });
    store.enqueueDeferredMessage(
      "session-1",
      { persona: { kind: "inherit" }, text: "existing deferred" },
      { type: "workspace-first-send", status: "held" },
    );
    const movedId =
      useChatStore.getState().queuedMessageBySession.pending?.[0]?.recordId ??
      "";

    expect(store.moveQueuedMessage("pending", "session-1", movedId)).toBe(true);
    expect(
      useChatStore
        .getState()
        .queuedMessageBySession.pending?.map((record) => record.payload.text),
    ).toEqual(["second"]);
    expect(
      useChatStore
        .getState()
        .queuedMessageBySession["session-1"]?.map(
          (record) => record.payload.text,
        ),
    ).toEqual(["existing deferred", "first"]);

    expect(store.moveQueuedMessage("session-1", "pending", movedId)).toBe(true);
    expect(
      useChatStore
        .getState()
        .queuedMessageBySession["session-1"]?.map(
          (record) => record.payload.text,
        ),
    ).toEqual(["existing deferred"]);
    expect(
      useChatStore
        .getState()
        .queuedMessageBySession.pending?.map((record) => record.payload.text),
    ).toEqual(["second", "first"]);
  });

  it("removes session data during cleanup including queued messages and drafts", () => {
    const store = useChatStore.getState();

    store.addMessage("s1", makeMessage());
    store.setChatState("s1", "streaming");
    store.enqueueTransportReadyMessage("s1", {
      persona: { kind: "inherit" },
      text: "queued",
    });
    store.setDraft("s1", "draft text");
    store.setSkillDrafts("s1", [{ id: "skill-1", name: "code-review" }]);
    store.setDraftAttachments("s1", [
      {
        id: "attachment-1",
        kind: "file",
        name: "report.pdf",
        path: "/tmp/report.pdf",
      },
    ]);
    store.markSessionUnread("s1");
    store.markSessionUnread("s2");
    store.setActiveSession("s1");
    store.cleanupSession("s1");

    const state = useChatStore.getState();
    expect(state.messagesBySession.s1).toBeUndefined();
    expect(state.sessionStateById.s1).toBeUndefined();
    expect(state.queuedMessageBySession.s1).toBeUndefined();
    expect(state.draftsBySession.s1).toBeUndefined();
    expect(useChatStore.getState().skillDraftsBySession.s1).toBeUndefined();
    expect(
      useChatStore.getState().draftAttachmentsBySession.s1,
    ).toBeUndefined();
    expect(store.activeSessionId).toBeNull();
    expect(loadCachedUnreadSessionIds()).toEqual(["s2"]);
  });

  it("does not notify draft-list subscribers when repeatedly cleaning an absent session", () => {
    const store = useChatStore.getState();
    store.setDraft("retained-draft", "unsent text");
    const before = useChatStore.getState().nonEmptyDraftSessionIds;
    const onChange = vi.fn();
    const stop = useChatStore.subscribe(
      (state) => state.nonEmptyDraftSessionIds,
      onChange,
    );
    try {
      for (let index = 0; index < 10; index += 1) {
        store.cleanupSession("absent-pending-session");
      }
      expect(useChatStore.getState().nonEmptyDraftSessionIds).toBe(before);
      expect(onChange).not.toHaveBeenCalled();
      expect(useChatStore.getState().draftsBySession["retained-draft"]).toBe(
        "unsent text",
      );
    } finally {
      stop();
    }
  });

  it("notifies draft-list subscribers only when cleanup removes a draft", () => {
    const store = useChatStore.getState();
    store.setDraft("removed-draft", "unsent text");
    store.setDraft("retained-draft", "keep this");
    const before = useChatStore.getState().nonEmptyDraftSessionIds;
    const onChange = vi.fn();
    const stop = useChatStore.subscribe(
      (state) => state.nonEmptyDraftSessionIds,
      onChange,
    );
    try {
      store.cleanupSession("removed-draft", { preserveUnsent: true });
      expect(useChatStore.getState().nonEmptyDraftSessionIds).toBe(before);
      expect(onChange).not.toHaveBeenCalled();

      store.cleanupSession("removed-draft");
      const after = useChatStore.getState().nonEmptyDraftSessionIds;
      expect(after).not.toBe(before);
      expect(after).toEqual(new Set(["retained-draft"]));
      expect(before).toEqual(new Set(["removed-draft", "retained-draft"]));
      expect(onChange).toHaveBeenCalledTimes(1);

      store.cleanupSession("removed-draft");
      expect(useChatStore.getState().nonEmptyDraftSessionIds).toBe(after);
      expect(onChange).toHaveBeenCalledTimes(1);
    } finally {
      stop();
    }
  });

  it("releases every chat it evicts or cleans up to the session release listeners", () => {
    const released: string[] = [];
    const stopListening = onChatSessionReleased((sessionId) =>
      released.push(sessionId),
    );
    try {
      for (let index = 1; index <= 11; index += 1) {
        const sessionId = `s${index}`;
        useChatStore.getState().setActiveSession(sessionId);
        useChatStore
          .getState()
          .setMessages(sessionId, [makeMessage({ id: `message-${index}` })]);
      }

      expect(useChatStore.getState().messagesBySession.s1).toBeUndefined();
      expect(released).toEqual(["s1"]);

      useChatStore.getState().cleanupSession("s11");
      expect(released).toEqual(["s1", "s11"]);
    } finally {
      stopListening();
    }
  });

  it("drops an evicted chat's transcript linkage along with its messages", () => {
    const delegateTurn = [
      makeMessage({
        id: "delegate",
        content: [
          {
            type: "toolRequest",
            id: "delegate-1",
            name: "delegate",
            toolName: "delegate",
            arguments: {},
            status: "completed",
          },
        ],
        metadata: { userVisible: true, completionStatus: "completed" },
      }),
      makeMessage({
        id: "load",
        content: [
          {
            type: "toolRequest",
            id: "load-1",
            name: "load",
            toolName: "load",
            arguments: {},
            status: "completed",
          },
        ],
        metadata: { userVisible: true, completionStatus: "completed" },
      }),
    ];
    const linkageOf = () => {
      const items = buildTranscriptItems({
        sessionId: "s1",
        messages: delegateTurn,
        streamingMessageId: null,
        nowBucket: "2026-06-04",
        localeKey: "en-US",
        calendarRevisionToken: "0:",
      });
      for (const item of items) {
        if ("subagentLinkage" in item && item.subagentLinkage) {
          return item.subagentLinkage;
        }
      }
      return undefined;
    };
    const before = linkageOf();
    expect(before).toBeDefined();
    expect(linkageOf()).toBe(before);

    for (let index = 1; index <= 11; index += 1) {
      const sessionId = `s${index}`;
      useChatStore.getState().setActiveSession(sessionId);
      useChatStore
        .getState()
        .setMessages(sessionId, [makeMessage({ id: `message-${index}` })]);
    }

    expect(linkageOf()).not.toBe(before);
  });

  it("does not walk the session runtimes on writes that leave them untouched", () => {
    let runtimeScans = 0;
    const sessionStateById = new Proxy<Record<string, SessionChatRuntime>>(
      {},
      {
        ownKeys(target) {
          runtimeScans += 1;
          return Reflect.ownKeys(target);
        },
      },
    );
    useChatStore.setState({ sessionStateById });
    const store = useChatStore.getState();

    store.addMessage("s1", makeMessage({ id: "prompt", role: "user" }));
    store.updateMessage("s1", "prompt", (message) => ({
      ...message,
      created: message.created + 1,
    }));

    expect(useChatStore.getState().sessionStateById).toBe(sessionStateById);
    expect(runtimeScans).toBe(0);
  });

  it("keeps active background wave conductors cached alongside 9 running workers without evicting recent chats", () => {
    const retained = new Set(["conductor-1", "conductor-2", "conductor-3"]);
    registerRetainedTranscriptPredicate((id) => retained.has(id));
    try {
      const store = useChatStore.getState();
      for (let i = 1; i <= 4; i += 1) {
        const recentId = `recent-${i}`;
        store.setActiveSession(recentId);
        store.setMessages(recentId, [makeMessage({ id: `m-r-${i}` })]);
      }
      for (let i = 1; i <= 9; i += 1) {
        const workerId = `worker-${i}`;
        store.setChatState(workerId, "streaming");
        store.setMessages(workerId, [makeMessage({ id: `m-w-${i}` })]);
      }
      for (const conductorId of retained) {
        store.setMessages(conductorId, [
          makeMessage({ id: `m-${conductorId}` }),
        ]);
      }

      const cached = useChatStore.getState().messagesBySession;
      for (const conductorId of retained) {
        expect(cached[conductorId]).toHaveLength(1);
      }
      for (let i = 1; i <= 4; i += 1) {
        expect(cached[`recent-${i}`]).toHaveLength(1);
      }
    } finally {
      registerRetainedTranscriptPredicate(() => false);
    }
  });
});

describe("chatStore draft localStorage persistence", () => {
  const STORAGE_KEY = "flock:chat-drafts";

  beforeEach(() => {
    window.localStorage.removeItem(STORAGE_KEY);
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      queuedMessageBySession: {},
      draftsBySession: {},
      nonEmptyDraftSessionIds: new Set(),
      skillDraftsBySession: {},
      draftAttachmentsBySession: {},
      activeSessionId: null,
      recentMessageSessionIds: [],
      isViewingActiveSession: false,
      isConnected: false,
    });
  });

  afterEach(() => {
    window.localStorage.removeItem(STORAGE_KEY);
  });

  it("removes draft from localStorage on cleanupSession", () => {
    useChatStore.getState().setDraft("s1", "hello");
    useChatStore.getState().setDraft("s2", "world");
    useChatStore.getState().cleanupSession("s1");

    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(stored).toEqual({ s2: "world" });
  });

  it("preserves other session drafts when one is cleared", () => {
    useChatStore.getState().setDraft("s1", "hello");
    useChatStore.getState().setDraft("s2", "world");
    useChatStore.getState().clearDraft("s1");

    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(stored).toEqual({ s2: "world" });
  });

  it("ignores malformed cached draft values", () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ s1: "hello", s2: null, s3: 42, s4: false }),
    );

    expect(loadCachedDrafts()).toEqual({ s1: "hello" });
  });
});
