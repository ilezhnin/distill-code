import { describe, expect, it } from "vitest";

import type { QueuedMessageRecord } from "../../stores/chatStore";
import {
  collectQueuedMessageBatch,
  isBatchableQueuedMessage,
  MAX_BATCH_TEXT_LENGTH,
  MAX_BATCHED_MESSAGES,
  queuedMessageBatchDeliveryIds,
  queuedMessageBatchSend,
} from "../queuedMessageBatch";

type ReadyRecord = QueuedMessageRecord & { kind: "transport-ready" };

let nextRecord = 0;

function sent(
  text: string,
  sender: string | null = "flock-monitor",
  deliveryId?: string,
): ReadyRecord {
  nextRecord += 1;
  const metadata = {
    origin: "distillctl_cross_session" as const,
    ...(sender ? { distillSenderLabel: sender } : {}),
    ...(deliveryId ? { distillDeliveryId: deliveryId } : {}),
  };
  return {
    kind: "transport-ready",
    recordId: `record-${nextRecord}`,
    payload: {
      text,
      persona: { kind: "inherit" },
      executorRequestKey: `chat:key-${nextRecord}`,
      sendOptions: {
        userMessageMetadata: metadata,
        acpPromptMetadata: { ...metadata },
        executorRequestKey: `chat:key-${nextRecord}`,
      },
    },
  };
}

function typed(text: string): ReadyRecord {
  nextRecord += 1;
  return {
    kind: "transport-ready",
    recordId: `record-${nextRecord}`,
    payload: { text, persona: { kind: "inherit" } },
  };
}

describe("queued messages that share a turn", () => {
  it("takes every message other sessions and tools sent, up to the operator's", () => {
    const queue = [
      sent("build passed", "flock-monitor", "d-1"),
      sent("report ready", "crew sky"),
      sent("tests passed", "flock-monitor", "d-2"),
      typed("how is it going?"),
      sent("late update"),
    ];
    const batch = collectQueuedMessageBatch(queue);
    expect(batch).toEqual(queue.slice(0, 3));
    expect(queuedMessageBatchDeliveryIds(batch)).toEqual(["d-1", "d-2"]);
  });

  it("sends the operator's message alone, and nothing while the head is edited", () => {
    const own = typed("mine");
    expect(collectQueuedMessageBatch([own, sent("update")])).toEqual([own]);
    expect(
      collectQueuedMessageBatch([{ ...sent("update"), editing: true }]),
    ).toEqual([]);
  });

  it("keeps the app's own messages and anything beyond plain text on a turn of their own", () => {
    // A wave digest names no sender; its reply is read back as the verdict.
    expect(isBatchableQueuedMessage(sent("[flock-digest:w#1]", null))).toBe(
      false,
    );
    // A goal turn is known by its delivery id and its prompt metadata.
    const goalTurn = sent("work on the goal", "Flock", "goal-turn:g1:3");
    expect(isBatchableQueuedMessage(goalTurn)).toBe(false);
    const withInstructions = sent("update");
    withInstructions.payload.sendOptions = {
      ...withInstructions.payload.sendOptions,
      assistantPrompt: "hidden instructions",
    };
    expect(isBatchableQueuedMessage(withInstructions)).toBe(false);
    const withPromptMetadata = sent("update");
    withPromptMetadata.payload.sendOptions = {
      ...withPromptMetadata.payload.sendOptions,
      acpPromptMetadata: { flockLoopId: "loop-1" },
    };
    expect(isBatchableQueuedMessage(withPromptMetadata)).toBe(false);
    const withFile = sent("update");
    withFile.payload.attachments = [
      { id: "a", kind: "file", name: "log.txt", path: "C:/fixture/log.txt" },
    ];
    expect(isBatchableQueuedMessage(withFile)).toBe(false);
    // The operator's own terminal may send a command; it runs as one.
    const command = sent("/goal pause", "flockctl");
    command.payload.sendOptions = {
      ...command.payload.sendOptions,
      commandOrigin: "operator-terminal",
    };
    expect(isBatchableQueuedMessage(command)).toBe(false);
    expect(
      isBatchableQueuedMessage({
        ...sent("update"),
        releasedFromDeferred: true,
      }),
    ).toBe(false);
    expect(isBatchableQueuedMessage(sent("update"))).toBe(true);
  });

  it("audit_fe_18_regression charges sender labels, separators and double-digit counts exactly", () => {
    const half = sent("a".repeat(30_000));
    expect(collectQueuedMessageBatch([half, half])).toHaveLength(1);
    const records = Array.from({ length: 10 }, () =>
      sent("ok", "y".repeat(120)),
    );
    const room =
      MAX_BATCH_TEXT_LENGTH - queuedMessageBatchSend("s", records).text.length;
    records[9].payload.text += "a".repeat(room);
    expect(
      queuedMessageBatchSend("s", collectQueuedMessageBatch(records)).text
        .length,
    ).toBe(MAX_BATCH_TEXT_LENGTH);
    records[9].payload.text += "x";
    expect(collectQueuedMessageBatch(records)).toHaveLength(9);
    expect(
      collectQueuedMessageBatch([sent("x".repeat(60_001)), half]),
    ).toHaveLength(1);
  });

  it("stops at the batch bounds and leaves the rest for the next turn", () => {
    const many = Array.from({ length: MAX_BATCHED_MESSAGES + 5 }, (_, index) =>
      sent(`update ${index}`),
    );
    expect(collectQueuedMessageBatch(many)).toHaveLength(MAX_BATCHED_MESSAGES);

    const long = "x".repeat(MAX_BATCH_TEXT_LENGTH);
    const oversized = [sent(long), sent("small")];
    // The first message always goes, whatever its length.
    expect(collectQueuedMessageBatch(oversized)).toEqual([oversized[0]]);
  });

  it("sends a single message exactly as it was queued", () => {
    const only = sent("build passed", "flock-monitor", "d-1");
    const send = queuedMessageBatchSend("session-1", [only]);
    expect(send.text).toBe("build passed");
    expect(send.sendOptions).toEqual(only.payload.sendOptions);
  });

  it("writes several messages as one text that numbers them and names each sender", () => {
    const batch = [
      sent("build passed\n", "flock-monitor", "d-1"),
      sent("report ready", "crew sky"),
      sent("tests passed", "flock-monitor", "d-2"),
    ];
    const send = queuedMessageBatchSend("session-1", batch);
    expect(send.text).toBe(
      [
        "3 messages arrived while you were busy. They follow in the order they were sent.",
        "--- Message 1 of 3, from flock-monitor ---\nbuild passed",
        "--- Message 2 of 3, from crew sky ---\nreport ready",
        "--- Message 3 of 3, from flock-monitor ---\ntests passed",
      ].join("\n\n"),
    );
    const metadata = {
      origin: "distillctl_cross_session",
      distillSenderLabel: "flock-monitor, crew sky",
      distillDeliveryIds: ["d-1", "d-2"],
    };
    expect(send.sendOptions.userMessageMetadata).toEqual(metadata);
    expect(send.sendOptions.acpPromptMetadata).toEqual(metadata);
    expect(send.sendOptions.userMessageMetadata).not.toHaveProperty(
      "distillDeliveryId",
    );
  });

  it("names the same messages with the same bounded request key", () => {
    const batch = [sent("one"), sent("two")];
    const key = queuedMessageBatchSend("session-1", batch).sendOptions
      .executorRequestKey;
    expect(key).toMatch(/^chat:session-1:queue-batch:[0-9a-f]{16}$/);
    expect(
      queuedMessageBatchSend("session-1", batch).sendOptions.executorRequestKey,
    ).toBe(key);
    expect(
      queuedMessageBatchSend("session-1", [...batch, sent("three")]).sendOptions
        .executorRequestKey,
    ).not.toBe(key);
  });

  it("keeps the joint sender label within what the transcript keeps", () => {
    const batch = Array.from({ length: 30 }, (_, index) =>
      sent("update", `agent with a long name ${index}`),
    );
    const label = queuedMessageBatchSend("session-1", batch).sendOptions
      .userMessageMetadata?.distillSenderLabel;
    expect(label?.length).toBeLessThanOrEqual(120);
    expect(label).toMatch(/^agent with a long name 0, .* \+\d+$/);
    expect(label).not.toContain("\n");
  });
});
