import { beforeEach, expect, it } from "vitest";
import { isQueuedMessageAttemptable } from "../../lib/queuedMessageAttemptOwnership";
import { useChatSessionStore } from "../chatSessionStore";
import { type QueuedMessagePayload, useChatStore } from "../chatStore";
import {
  loadCachedMessageQueues,
  loadPersistedMessageQueues,
} from "../queuePersistence";

const store = () => useChatStore.getState();
const payload = (
  text: string,
  extra: Partial<QueuedMessagePayload> = {},
): QueuedMessagePayload => ({ text, persona: { kind: "inherit" }, ...extra });
const queue = (...texts: string[]) => {
  for (const text of texts)
    store().enqueueTransportReadyMessage("chat", payload(text));
};
const queued = (id = "chat") => store().queuedMessageBySession[id] ?? [];
const stopped = (id = "chat") => store().stoppedMessagesBySession[id] ?? [];
const texts = (list: { payload: { text: string } }[]) =>
  list.map((entry) => entry.payload.text);

beforeEach(() => {
  window.localStorage.clear();
  useChatSessionStore.setState({ sessions: [] });
  useChatStore.setState({
    queuedMessageBySession: {},
    stoppedMessagesBySession: {},
    sessionStateById: {},
    draftsBySession: {},
  });
});

it("takes the stopped message out of the queue and leaves the others in order", () => {
  queue("a", "b", "c");
  expect(store().stopQueuedMessage("chat", queued()[1].recordId)).toBe(true);
  expect(texts(queued())).toEqual(["a", "c"]);
  expect(texts(stopped())).toEqual(["b"]);
});

it("does not stop what is not on its way: gone, open in an edit or parked", () => {
  queue("a");
  const [{ recordId }] = queued();
  store().setQueuedMessageEditing("chat", recordId, true);
  expect(store().stopQueuedMessage("chat", recordId)).toBe(false);
  store().setQueuedMessageEditing("chat", recordId, false);
  store().dismissQueuedMessage("chat", recordId);
  expect(store().stopQueuedMessage("chat", recordId)).toBe(false);
  const parked = store().enqueueDeferredMessage("chat", payload("b"), {
    type: "workspace-first-send",
    status: "choice",
  });
  expect(store().stopQueuedMessage("chat", parked?.recordId ?? "")).toBe(false);
  expect(stopped()).toEqual([]);
});

it("queues it again as a message sent now: behind the others, under a new identity", () => {
  store().enqueueTransportReadyMessage(
    "chat",
    payload("a", {
      executorRequestKey: "first-attempt",
      runSettings: { effort: "low" },
      showInComposer: false,
      attachments: [
        { id: "file", kind: "file", name: "notes.txt", path: "/notes.txt" },
      ],
    }),
  );
  store().stopQueuedMessage("chat", queued()[0].recordId);
  queue("b");
  const [{ recordId }] = stopped();
  expect(store().resendStoppedMessage("chat", recordId)).toBe(true);

  expect(texts(queued())).toEqual(["b", "a"]);
  const again = queued()[1];
  expect(again.recordId).not.toBe(recordId);
  expect(again.payload).toEqual({
    text: "a",
    persona: { kind: "inherit" },
    attachments: [expect.objectContaining({ name: "notes.txt" })],
    executorRequestKey: expect.stringMatching(/^chat:/),
  });
  expect(again.payload.executorRequestKey).not.toBe("first-attempt");
  expect(stopped()).toEqual([]);
  // It is sent once however often it is asked for.
  expect(store().resendStoppedMessage("chat", recordId)).toBe(false);
  expect(queued()).toHaveLength(2);
});

it("keeps it through a restart, apart from the queue", async () => {
  queue("a", "b");
  store().stopQueuedMessage("chat", queued()[0].recordId);
  const kept = stopped();
  const waiting = queued();
  // An app version without stopped messages reads the same file: it shows the
  // message parked behind the queue and never sends it by itself.
  const written = loadCachedMessageQueues().chat;
  expect(texts(written)).toEqual(["b", "a"]);
  expect(isQueuedMessageAttemptable(written[1])).toBe(false);

  useChatStore.setState({
    queuedMessageBySession: {},
    stoppedMessagesBySession: {},
  });
  store().replaceQueuedMessages(await loadPersistedMessageQueues());
  expect(stopped()).toEqual(kept);
  expect(queued()).toEqual([{ ...waiting[0], restored: true }]);

  store().removeStoppedMessage("chat", kept[0].recordId);
  expect(stopped()).toEqual([]);
  expect(texts(loadCachedMessageQueues().chat)).toEqual(["b"]);
});

it("follows its chat when the chat is created, and goes with it when it is dropped", () => {
  queue("a");
  store().stopQueuedMessage("chat", queued()[0].recordId);
  expect(queued()).toEqual([]);
  store().promoteSessionId("chat", "created");
  expect(texts(stopped("created"))).toEqual(["a"]);
  expect(stopped()).toEqual([]);
  expect(Object.keys(loadCachedMessageQueues())).toEqual(["created"]);

  store().cleanupSession("created");
  expect(stopped("created")).toEqual([]);
  expect(loadCachedMessageQueues()).toEqual({});
});
