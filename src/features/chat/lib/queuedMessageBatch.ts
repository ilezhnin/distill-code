import { isAutomationDeliveryId } from "@/features/chat-automation/automationProtocol";
import { automationCommand } from "@/features/chat-automation/commands";
import type { MessageMetadata } from "@/shared/types/messages";
import type { QueuedMessageRecord } from "../stores/chatStore";
import type { ChatSendOptions } from "../types";
import {
  FLOCKCTL_CROSS_SESSION_ORIGIN,
  isFlockctlCrossSessionQueuedMessage,
} from "./queuedMessageOrigin";

type TransportReadyRecord = QueuedMessageRecord & { kind: "transport-ready" };

/** The most queued messages one turn carries. */
export const MAX_BATCHED_MESSAGES = 50;

/**
 * The most text one batch carries, in characters. The first message always
 * goes, whatever its length; the rest wait for the next turn.
 */
export const MAX_BATCH_TEXT_LENGTH = 60_000;

/** What the transcript keeps of a sender label (`acpReplayMetadata`). */
const MAX_SENDER_LABEL_LENGTH = 120;

const PLAIN_SEND_OPTIONS = new Set<string>([
  "userMessageMetadata",
  "acpPromptMetadata",
  "executorRequestKey",
  "commandOrigin",
]);
const PLAIN_METADATA = new Set<string>([
  "origin",
  "distillSenderLabel",
  "distillDeliveryId",
]);

function onlyKeys(value: object | undefined, allowed: Set<string>): boolean {
  return Object.entries(value ?? {}).every(
    ([key, entry]) => entry === undefined || allowed.has(key),
  );
}

/**
 * Whether a queued message may share a turn with its neighbours.
 *
 * Only a plain text message another session or a tool had delivered with
 * `flockctl session send` and a sender label: a monitor's update, an agent's
 * report. One turn that reads them all costs the agent one turn; sent one by
 * one, each started a turn of its own while more arrived behind it, and a
 * busy chat's queue never emptied.
 *
 * Everything else keeps a turn of its own: the operator's messages (a
 * persona, attachments, commands), the app's own (a wave digest and a goal or
 * loop turn are read back by the turn they started), and anything that
 * carries instructions beyond its text.
 */
export function isBatchableQueuedMessage(
  record: QueuedMessageRecord | null | undefined,
): record is TransportReadyRecord {
  if (
    record?.kind !== "transport-ready" ||
    record.editing ||
    record.releasedFromDeferred ||
    !isFlockctlCrossSessionQueuedMessage(record)
  ) {
    return false;
  }
  const { payload } = record;
  const options = payload.sendOptions;
  const metadata = options?.userMessageMetadata;
  if (
    !metadata?.distillSenderLabel ||
    (metadata.distillDeliveryId !== undefined &&
      isAutomationDeliveryId(metadata.distillDeliveryId))
  ) {
    return false;
  }
  return (
    payload.persona.kind === "inherit" &&
    (payload.attachments?.length ?? 0) === 0 &&
    payload.text.trim().length > 0 &&
    onlyKeys(options, PLAIN_SEND_OPTIONS) &&
    onlyKeys(metadata, PLAIN_METADATA) &&
    onlyKeys(options?.acpPromptMetadata, PLAIN_METADATA) &&
    !automationCommand(payload.text, options?.commandOrigin)
  );
}

/**
 * The messages the next turn takes from the head of a queue: the first one,
 * and with it every message right behind it that may share its turn. Empty
 * when the head is not ready to send.
 */
export function collectQueuedMessageBatch(
  records: readonly QueuedMessageRecord[],
): TransportReadyRecord[] {
  const head = records[0];
  if (head?.kind !== "transport-ready" || head.editing) return [];
  if (!isBatchableQueuedMessage(head)) return [head];
  const batch: TransportReadyRecord[] = [head];
  if (head.payload.text.length > MAX_BATCH_TEXT_LENGTH) return batch;
  for (const record of records.slice(1, MAX_BATCHED_MESSAGES)) {
    if (!isBatchableQueuedMessage(record)) break;
    // A new digit in the total changes every sender heading.
    if (batchText([...batch, record]).length > MAX_BATCH_TEXT_LENGTH) break;
    batch.push(record);
  }
  return batch;
}

function deliveryIdOf(record: TransportReadyRecord): string | undefined {
  return record.payload.sendOptions?.userMessageMetadata?.distillDeliveryId;
}

/** The delivery ids the batch's messages were sent with. */
export function queuedMessageBatchDeliveryIds(
  batch: readonly TransportReadyRecord[],
): string[] {
  return batch.flatMap((record) => deliveryIdOf(record) ?? []);
}

function senderOf(record: TransportReadyRecord): string {
  return (
    record.payload.sendOptions?.userMessageMetadata?.distillSenderLabel ?? ""
  );
}

function batchText(batch: readonly TransportReadyRecord[]): string {
  return [
    `${batch.length} messages arrived while you were busy. They follow in the order they were sent.`,
    ...batch.map(
      (record, index) =>
        `--- Message ${index + 1} of ${batch.length}, from ${senderOf(record)} ---\n${record.payload.text.trim()}`,
    ),
  ].join("\n\n");
}

/** The batch's senders in one label, each named once, within the bound. */
function batchSenderLabel(batch: readonly TransportReadyRecord[]): string {
  const senders = [...new Set(batch.map(senderOf))];
  let label = senders[0] ?? "";
  for (let index = 1; index < senders.length; index += 1) {
    const rest = senders.length - index;
    const next = `${label}, ${senders[index]}`;
    const more = rest > 1 ? ` +${rest - 1}` : "";
    if (next.length + more.length > MAX_SENDER_LABEL_LENGTH) {
      return `${label} +${rest}`.slice(0, MAX_SENDER_LABEL_LENGTH);
    }
    label = next;
  }
  return label.slice(0, MAX_SENDER_LABEL_LENGTH);
}

// A stable, short name for the set of messages: the request key is bounded,
// and the same messages must make the same key so a turn the host already
// took is recognised after a restart.
function digest(text: string): string {
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    high = Math.imul(high ^ code, 2654435761);
    low = Math.imul(low ^ code, 1597334677);
  }
  high =
    Math.imul(high ^ (high >>> 16), 2246822507) ^
    Math.imul(low ^ (low >>> 13), 3266489909);
  low =
    Math.imul(low ^ (low >>> 16), 2246822507) ^
    Math.imul(high ^ (high >>> 13), 3266489909);
  return (
    (low >>> 0).toString(16).padStart(8, "0") +
    (high >>> 0).toString(16).padStart(8, "0")
  );
}

function requestKeyOf(sessionId: string, record: TransportReadyRecord): string {
  return (
    record.payload.executorRequestKey ??
    `chat:${sessionId}:queue:${record.recordId}`
  );
}

/**
 * The one message a batch is sent as: its text and the options of the send.
 *
 * A single message goes as it was queued. Several go as one text that numbers
 * them and names each sender, under the senders' joint label, and the
 * transcript keeps every delivery id, so a sender that repeats a delivery is
 * still told it arrived.
 */
export function queuedMessageBatchSend(
  sessionId: string,
  batch: readonly TransportReadyRecord[],
): { text: string; sendOptions: ChatSendOptions } {
  const [head] = batch;
  if (batch.length === 1) {
    return {
      text: head.payload.text,
      sendOptions: {
        ...head.payload.sendOptions,
        executorRequestKey: requestKeyOf(sessionId, head),
      },
    };
  }
  const deliveryIds = queuedMessageBatchDeliveryIds(batch);
  const metadata: Pick<
    MessageMetadata,
    "origin" | "distillSenderLabel" | "distillDeliveryIds"
  > = {
    origin: FLOCKCTL_CROSS_SESSION_ORIGIN,
    distillSenderLabel: batchSenderLabel(batch),
    ...(deliveryIds.length > 0 ? { distillDeliveryIds: deliveryIds } : {}),
  };
  return {
    text: batchText(batch),
    sendOptions: {
      userMessageMetadata: metadata,
      acpPromptMetadata: { ...metadata },
      executorRequestKey: `chat:${sessionId}:queue-batch:${digest(
        batch.map((record) => requestKeyOf(sessionId, record)).join("\n"),
      )}`,
    },
  };
}
