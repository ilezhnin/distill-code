import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearBufferedStreamingUpdatesForSession,
  clearLiveSubtitleUpdate,
  clearStreamingMessageOwners,
  enqueueStreamingTextUpdate,
  enqueueStreamingThinkingUpdate,
  enqueueStreamingTerminalUpdate,
  flushAllBufferedStreamingUpdates,
  flushBufferedStreamingUpdatesForSession,
  registerStreamingMessageOwner,
  releaseStreamingMessageOwner,
  releaseStreamingSession,
  scheduleLiveSubtitleUpdate,
} from "../liveStreamingUpdates";
import {
  type ChatSession,
  useChatSessionStore,
} from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import {
  claimSessionPrompt,
  releaseSessionPrompt,
} from "@/features/chat/lib/sessionPromptOwnership";
import type { Message } from "@/shared/types/messages";

const sessionId = "acp-session";

function seedSession(): ChatSession {
  return {
    id: sessionId,
    title: "Test Session",
    createdAt: "2026-04-01T00:00:00.000Z",
    updatedAt: "2026-04-01T00:00:00.000Z",
    messageCount: 0,
  };
}

function makeAssistantMessage(id = "assistant-1"): Message {
  return {
    id,
    role: "assistant",
    created: 1,
    content: [],
    metadata: { userVisible: true, completionStatus: "inProgress" },
  };
}

describe("liveStreamingUpdates", () => {
  beforeEach(() => {
    clearLiveSubtitleUpdate(sessionId);
    clearStreamingMessageOwners();
    clearBufferedStreamingUpdatesForSession(sessionId);
    useChatStore.setState({ messagesBySession: {}, sessionStateById: {} });
    useChatSessionStore.setState({
      sessions: [seedSession()],
      activeSessionId: null,
      isLoading: false,
      hasHydratedSessions: true,
      isRightRailOpen: false,
      activeWorkspaceBySession: {},
    });
  });

  it("flushes once when a background window stops receiving frames", () => {
    vi.useFakeTimers();
    const frame = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(7);
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    try {
      useChatStore.getState().setMessages(sessionId, [makeAssistantMessage()]);
      enqueueStreamingTextUpdate(sessionId, "assistant-1", "first");
      enqueueStreamingThinkingUpdate(sessionId, "assistant-1", "second");
      enqueueStreamingTextUpdate(sessionId, "assistant-1", "third");

      expect(frame).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1_000);
      const messages = useChatStore.getState().messagesBySession[sessionId];
      expect(messages[0].content).toEqual([
        { type: "text", text: "first" },
        { type: "thinking", text: "second" },
        { type: "text", text: "third" },
      ]);
      expect(cancel).toHaveBeenCalledWith(7);
      flushAllBufferedStreamingUpdates();
      expect(useChatStore.getState().messagesBySession[sessionId]).toBe(
        messages,
      );
    } finally {
      clearBufferedStreamingUpdatesForSession(sessionId);
      frame.mockRestore();
      cancel.mockRestore();
      vi.useRealTimers();
    }
  });

  it("keeps interleaved replies in order across partial flushes", () => {
    const other = "second-chat";
    for (const id of [sessionId, other]) {
      useChatStore.getState().setMessages(id, [makeAssistantMessage()]);
    }
    const before = useChatStore.getState().messagesBySession;
    for (let i = 0; i < 100; i++) {
      enqueueStreamingTextUpdate(sessionId, "assistant-1", String(i));
      enqueueStreamingTextUpdate(other, "assistant-1", String(99 - i));
    }
    flushBufferedStreamingUpdatesForSession(sessionId);
    const first = useChatStore.getState().messagesBySession;
    const digits = Array.from({ length: 100 }, (_, i) => i);
    expect(first[sessionId][0].content).toEqual([
      { type: "text", text: digits.join("") },
    ]);
    expect(first[other]).toBe(before[other]);
    flushAllBufferedStreamingUpdates();
    const both = useChatStore.getState().messagesBySession;
    expect(both[sessionId]).toBe(first[sessionId]);
    expect(both[other][0].content).toEqual([
      { type: "text", text: digits.reverse().join("") },
    ]);
    expect(before[sessionId][0].content).toEqual([]);
    expect(before[other][0].content).toEqual([]);
    releaseStreamingSession(other);
  });

  it("coalesces interleaved output once per chat before walking tool blocks", () => {
    const ids = Array.from({ length: 8 }, (_, index) => `worker-${index}`);
    for (const id of ids) {
      const message = makeAssistantMessage();
      message.content = Array.from({ length: 400 }, (_, index) => ({
        type: "toolRequest" as const,
        id: `cmd-${index}`,
        name: "Run",
        arguments: {},
        status: "in_progress" as const,
      }));
      useChatStore.getState().setMessages(id, [message]);
    }
    const { appendStreamingMessageUpdates } = useChatStore.getState();
    const append = vi.fn(appendStreamingMessageUpdates);
    useChatStore.setState({ appendStreamingMessageUpdates: append });
    try {
      for (let i = 0; i < 1000; i++) {
        for (const id of ids) {
          enqueueStreamingTerminalUpdate(
            id,
            "assistant-1",
            "cmd-399",
            String(i),
          );
        }
      }
      flushAllBufferedStreamingUpdates();
      const expected = Array.from({ length: 1000 }, (_, i) => i).join("");
      for (const id of ids) {
        const message = useChatStore.getState().messagesBySession[id][0];
        expect(message.content.at(-1)).toMatchObject({
          terminalOutput: expected,
        });
      }
      expect(append).toHaveBeenCalledOnce();
      expect(append.mock.calls[0][0]).toHaveLength(ids.length);
    } finally {
      useChatStore.setState({ appendStreamingMessageUpdates });
      for (const id of ids) releaseStreamingSession(id);
    }
  });

  it("shows the same truncation marker across frames as in a single batch", () => {
    const preview = (chunks: string[]) => {
      const message = makeAssistantMessage();
      message.content = [
        {
          type: "toolRequest",
          id: "cmd",
          name: "Run",
          arguments: {},
          status: "in_progress",
        },
      ];
      useChatStore.getState().setMessages(sessionId, [message]);
      for (const chunk of chunks) {
        enqueueStreamingTerminalUpdate(sessionId, message.id, "cmd", chunk);
        flushAllBufferedStreamingUpdates();
      }
      const tool =
        useChatStore.getState().messagesBySession[sessionId][0].content[0];
      if (tool.type !== "toolRequest") throw new Error("Missing tool");
      return tool.terminalOutput;
    };
    const chunks = [`start${"x".repeat(256 * 1024)}`, "end"];
    const output = preview(chunks);
    expect(output?.includes("[terminal output truncated]")).toBe(true);
    expect(output).toEqual(preview([chunks.join("")]));
  });

  it("keeps late terminal output on its owning message without moving the active stream", () => {
    claimSessionPrompt(sessionId);
    const older = makeAssistantMessage("older");
    older.content = [
      {
        type: "toolRequest",
        id: "cmd",
        name: "Run",
        arguments: {},
        status: "in_progress",
      },
    ];
    useChatStore
      .getState()
      .setMessages(sessionId, [older, makeAssistantMessage("current")]);
    useChatStore.getState().setStreamingMessageId(sessionId, "current");
    enqueueStreamingTerminalUpdate(sessionId, "older", "cmd", "one\n");
    enqueueStreamingTextUpdate(sessionId, "current", "answer");
    enqueueStreamingTerminalUpdate(sessionId, "older", "cmd", "two\n");
    flushAllBufferedStreamingUpdates();
    expect(
      useChatStore.getState().messagesBySession[sessionId][0].content[0],
    ).toMatchObject({ terminalOutput: "one\ntwo\n", status: "in_progress" });
    expect(
      useChatStore.getState().getSessionRuntime(sessionId).streamingMessageId,
    ).toBe("current");
    enqueueStreamingTerminalUpdate(sessionId, "older", "cmd", "discarded");
    clearBufferedStreamingUpdatesForSession(sessionId);
    flushAllBufferedStreamingUpdates();
    expect(
      useChatStore.getState().messagesBySession[sessionId][0].content[0],
    ).toMatchObject({ terminalOutput: "one\ntwo\n" });
  });

  // A prompt that settles while the host keeps streaming (a rejected
  // `session/prompt` does not stop the bridge) used to strand the rest of the
  // reply: every later chunk was buffered under the released owner symbol,
  // which no flush can match, so it was never rendered and never freed.
  it("renders chunks that arrive after the owning prompt was released", () => {
    const owner = claimSessionPrompt(sessionId);
    useChatStore.getState().setMessages(sessionId, [makeAssistantMessage()]);
    useChatStore.getState().setStreamingMessageId(sessionId, "assistant-1");
    enqueueStreamingTextUpdate(sessionId, "assistant-1", "before");
    flushAllBufferedStreamingUpdates();

    releaseSessionPrompt(sessionId, owner);
    releaseStreamingMessageOwner(sessionId, owner);

    enqueueStreamingTextUpdate(sessionId, "assistant-1", " after");
    enqueueStreamingThinkingUpdate(
      sessionId,
      "assistant-1",
      "trailing thought",
    );
    flushAllBufferedStreamingUpdates();

    expect(
      useChatStore.getState().messagesBySession[sessionId]?.[0]?.content,
    ).toEqual([
      { type: "text", text: "before after" },
      { type: "thinking", text: "trailing thought" },
    ]);
    // And every further chunk keeps flowing, rather than piling up for a flush
    // that can never match.
    enqueueStreamingTextUpdate(sessionId, "assistant-1", "!");
    flushAllBufferedStreamingUpdates();
    expect(
      useChatStore
        .getState()
        .messagesBySession[sessionId]?.[0]?.content?.at(-1),
    ).toEqual({ type: "text", text: "!" });
  });

  describe("per-session bookkeeping", () => {
    function contentOf(messageId: string) {
      return useChatStore
        .getState()
        .messagesBySession[sessionId]?.find(
          (message) => message.id === messageId,
        )?.content;
    }

    function subtitle() {
      return useChatSessionStore.getState().getSession(sessionId)?.subtitle;
    }

    it("keeps a message bound to the prompt it began under while it is recent", () => {
      const first = claimSessionPrompt(sessionId);
      useChatStore
        .getState()
        .setMessages(sessionId, [makeAssistantMessage("oldest")]);
      registerStreamingMessageOwner(sessionId, "oldest");
      for (let index = 0; index < 8; index += 1) {
        registerStreamingMessageOwner(sessionId, `newer-${index}`);
      }
      releaseSessionPrompt(sessionId, first);
      claimSessionPrompt(sessionId);

      enqueueStreamingTextUpdate(sessionId, "oldest", "late");
      flushAllBufferedStreamingUpdates();

      // Still the first prompt's: held back rather than applied as the
      // current prompt's stream.
      expect(contentOf("oldest")).toEqual([]);
    });

    it("binds a message that fell out of the per-session window to the prompt that owns the chat now", () => {
      const first = claimSessionPrompt(sessionId);
      useChatStore
        .getState()
        .setMessages(sessionId, [makeAssistantMessage("oldest")]);
      registerStreamingMessageOwner(sessionId, "oldest");
      for (let index = 0; index < 64; index += 1) {
        registerStreamingMessageOwner(sessionId, `newer-${index}`);
      }
      releaseSessionPrompt(sessionId, first);
      claimSessionPrompt(sessionId);

      enqueueStreamingTextUpdate(sessionId, "oldest", "late");
      flushAllBufferedStreamingUpdates();

      expect(contentOf("oldest")).toEqual([{ type: "text", text: "late" }]);
    });

    it("forgets a released session's bindings", () => {
      const first = claimSessionPrompt(sessionId);
      useChatStore
        .getState()
        .setMessages(sessionId, [makeAssistantMessage("reply")]);
      registerStreamingMessageOwner(sessionId, "reply");
      releaseSessionPrompt(sessionId, first);
      claimSessionPrompt(sessionId);

      releaseStreamingSession(sessionId);
      enqueueStreamingTextUpdate(sessionId, "reply", "trailing");
      flushAllBufferedStreamingUpdates();

      expect(contentOf("reply")).toEqual([{ type: "text", text: "trailing" }]);
    });

    it("publishes a throttled subtitle at once when the session is released", () => {
      vi.useFakeTimers();
      try {
        scheduleLiveSubtitleUpdate(sessionId, "First words");
        scheduleLiveSubtitleUpdate(sessionId, "First words and more");
        expect(subtitle()).toBe("First words");

        releaseStreamingSession(sessionId);
        expect(subtitle()).toBe("First words and more");

        // Nothing is left waiting to publish over a later subtitle.
        useChatSessionStore
          .getState()
          .patchSession(sessionId, { subtitle: "Renamed" });
        vi.runAllTimers();
        expect(subtitle()).toBe("Renamed");
      } finally {
        vi.useRealTimers();
      }
    });

    it("does not publish an already published subtitle again on release", () => {
      scheduleLiveSubtitleUpdate(sessionId, "Streamed words");
      useChatSessionStore
        .getState()
        .patchSession(sessionId, { subtitle: "Newer subtitle" });

      releaseStreamingSession(sessionId);

      expect(subtitle()).toBe("Newer subtitle");
    });
  });
});
