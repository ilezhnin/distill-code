import { beforeEach, expect, it, vi } from "vitest";
import type { Message } from "@/shared/types/messages";
import { useChatStore } from "../stores/chatStore";
import {
  cancelCompleteHistory,
  loadCompleteHistory,
} from "../stores/chatHistoryStore";
import {
  loadHistoryToolResult,
  loadHistoryToolResults,
} from "./historyToolResult";
const read = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/acpApi", () => ({ readHistoryPage: vi.fn() }));
vi.mock("../acp/acpNotificationHandler", () => ({ parseHistoryPage: vi.fn() }));
vi.mock("@/shared/api/acpConnection", () => ({
  getClient: async () => ({ host: { sessionHistoryResult: read } }),
}));

function reply(eventId: number, id = "t"): Message {
  return {
    id: `reply-${eventId}`,
    role: "assistant",
    created: 0,
    content: [
      {
        type: "toolRequest",
        id,
        name: "Read",
        arguments: {},
        status: "completed",
      },
      {
        type: "toolResponse",
        id,
        name: "Read",
        result: "",
        isError: false,
        historyResult: { sessionId: "one", eventId },
      },
    ],
  };
}

beforeEach(() => {
  read.mockReset();
  useChatStore.getState().cleanupSession("one");
  useChatStore.getState().setMessages("one", [reply(3)]);
});

function seedDeferredResults(count = 17) {
  const messages = Array.from({ length: count }, (_, eventId) =>
    reply(eventId),
  );
  useChatStore.getState().setMessages("one", messages);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  read.mockImplementation(({ eventId }) =>
    pending.then(() => ({
      sessionId: "one",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "t",
        status: "completed",
        rawOutput: `result ${eventId}`,
      },
    })),
  );
  return finish;
}

it("does not request more tool results after releasing a searching chat", async () => {
  const finish = seedDeferredResults();
  const search = loadCompleteHistory("one");
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4));
  useChatStore.getState().cleanupSession("one");
  finish();
  await search;
  expect(read).toHaveBeenCalledTimes(4);
});

it("keeps an expanded result when a shared search is cancelled", async () => {
  const finish = seedDeferredResults();
  const search = loadCompleteHistory("one");
  const expansion = loadHistoryToolResult({ sessionId: "one", eventId: 0 });
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4));
  cancelCompleteHistory("one");
  finish();
  await Promise.all([search, expansion]);
  expect(read).toHaveBeenCalledTimes(4);
  const [opened, closed] = useChatStore.getState().messagesBySession.one;
  expect(opened.content[1]).toMatchObject({ result: "result 0" });
  expect(closed.content[1]).toHaveProperty("historyResult");
});

it("keeps successful results on a failed batch and allows retry", async () => {
  const finish = seedDeferredResults();
  read.mockRejectedValueOnce(new Error("missing result"));
  finish();
  await expect(loadHistoryToolResults("one", () => false)).rejects.toThrow(
    "missing result",
  );
  const [failed, loaded] = useChatStore.getState().messagesBySession.one;
  expect(failed.content[1]).toHaveProperty("historyResult");
  expect(loaded.content[1]).toMatchObject({ result: "result 1" });
  await loadCompleteHistory("one");
  expect(
    useChatStore.getState().messagesBySession.one[0].content[1],
  ).toMatchObject({ result: "result 0" });
});

it("retries a failed shared read while a sibling is still pending", async () => {
  const finish = seedDeferredResults(2);
  read.mockRejectedValueOnce(new Error("missing result"));
  const search = loadHistoryToolResults("one", () => false);
  const ref = { sessionId: "one", eventId: 0 };
  try {
    await expect(loadHistoryToolResult(ref)).rejects.toThrow("missing result");
    read.mockResolvedValueOnce({
      sessionId: "one",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "t",
        rawOutput: "retried",
      },
    });
    await loadHistoryToolResult(ref);
    expect(read).toHaveBeenCalledTimes(3);
    expect(
      useChatStore.getState().messagesBySession.one[0].content[1],
    ).toMatchObject({ result: "retried" });
  } finally {
    finish();
    await expect(search).rejects.toThrow("missing result");
  }
});

it("publishes the complete set of deferred search results together", async () => {
  const finish = seedDeferredResults();
  const search = loadCompleteHistory("one");
  useChatStore.getState().addMessage("one", {
    id: "live",
    role: "user",
    created: 1,
    content: [{ type: "text", text: "new turn" }],
  });
  const changed = vi.fn();
  const unsubscribe = useChatStore.subscribe(changed);
  try {
    finish();
    await search;
  } finally {
    unsubscribe();
  }
  expect(read).toHaveBeenCalledTimes(17);
  expect(changed).toHaveBeenCalledTimes(1);
  const messages = useChatStore.getState().messagesBySession.one;
  expect(messages).toHaveLength(18);
  expect(messages.at(-1)?.id).toBe("live");
  for (const [i, message] of messages.slice(0, -1).entries())
    expect(message.content[1]).toMatchObject({ result: `result ${i}` });
});

it("merges terminal output and images from multiple tools in one reply", async () => {
  const message = reply(3);
  message.content.push(...reply(4, "image").content);
  useChatStore.getState().setMessages("one", [message]);
  const image = { type: "image", data: "AQID", mimeType: "image/png" };
  read
    .mockResolvedValueOnce({
      sessionId: "one",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "t",
        _meta: { terminal_output_delta: { data: "done" } },
      },
    })
    .mockResolvedValueOnce({
      sessionId: "one",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "image",
        content: [{ type: "content", content: image }],
      },
    });
  await loadCompleteHistory("one");
  expect(
    useChatStore.getState().messagesBySession.one[0].content,
  ).toMatchObject([
    { terminalOutput: "done" },
    { result: "done" },
    { type: "toolRequest", id: "image" },
    { type: "toolResponse", id: "image" },
    image,
  ]);
});

it("coalesces explicit result reads and hydrates the original response once", async () => {
  read.mockResolvedValue({
    sessionId: "one",
    update: {
      sessionUpdate: "tool_call_update",
      toolCallId: "t",
      status: "completed",
      rawOutput: "saved output",
    },
  });
  const ref = { sessionId: "one", eventId: 3 };
  await Promise.all([loadHistoryToolResult(ref), loadHistoryToolResult(ref)]);
  expect(read).toHaveBeenCalledTimes(1);
  expect(
    useChatStore.getState().messagesBySession.one[0].content[1],
  ).toMatchObject({ result: "saved output" });
  expect(
    useChatStore.getState().messagesBySession.one[0].content[1],
  ).not.toHaveProperty("historyResult");
});

it("does not replace content with a response from a different session", async () => {
  read.mockResolvedValue({
    sessionId: "two",
    update: { sessionUpdate: "tool_call_update", toolCallId: "t" },
  });
  await expect(
    loadHistoryToolResult({ sessionId: "one", eventId: 3 }),
  ).rejects.toThrow("does not match");
  expect(
    useChatStore.getState().messagesBySession.one[0].content[1],
  ).toHaveProperty("historyResult");
});
