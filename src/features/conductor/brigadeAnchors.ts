import type { Message } from "@/shared/types/messages";

import { latestConductorFooterHostId } from "./ConductorTranscriptContext";
import type { SessionNode } from "./types";

/**
 * Brigade children grouped by the transcript message that hosts their chip
 * row. Built once per transcript render so every bubble is an O(1) lookup.
 */
export type BrigadeNodesByMessageId = ReadonlyMap<
  string,
  readonly SessionNode[]
>;

/** Shared empty result so bubbles that host nothing keep a stable identity. */
export const NO_BRIGADE_NODES: readonly SessionNode[] = Object.freeze([]);

export const EMPTY_BRIGADE_NODES_BY_MESSAGE_ID: BrigadeNodesByMessageId =
  new Map<string, readonly SessionNode[]>();

// Grouping runs on every streamed token, and all messages but the streaming
// one are the same objects each time.
const callIdsByMessage = new WeakMap<Message, readonly string[]>();

function toolCallIdsOf(message: Message): readonly string[] {
  let ids = callIdsByMessage.get(message);
  if (!ids) {
    ids = message.content.flatMap((block) =>
      block.type === "toolRequest" ? block.id : [],
    );
    callIdsByMessage.set(message, ids);
  }
  return ids;
}

/** The message that made each of the calls the nodes were started by. */
function hostIdsByToolCall(
  nodes: readonly SessionNode[],
  messages: readonly Message[],
): ReadonlyMap<string, string> {
  const hostIds = new Map<string, string>();
  const wanted = new Set(nodes.flatMap((node) => node.anchorToolCallIds ?? []));
  if (wanted.size === 0) return hostIds;
  for (const message of messages) {
    for (const id of toolCallIdsOf(message)) {
      if (wanted.has(id)) hostIds.set(id, message.id);
    }
  }
  return hostIds;
}

/**
 * Assign every brigade child to the message whose chip row owns it.
 *
 * A child anchored to a message that exists in this transcript
 * (`anchorMessageId`) stays on that message forever — historical waves keep
 * their own row. Children without an anchor (or anchored to a message this
 * transcript does not contain) fall back to the single latest host message,
 * which is the pre-per-message behavior.
 *
 * An anchor may name a reply by an id its agent gave it
 * (`MessageMetadata.agentMessageIds`): a wave planned while replies went by
 * those ids is anchored under one, and stays on the reply that planned it.
 *
 * An agent that a harness runs is anchored by the call that started it.
 */
export function groupBrigadeNodesByHostMessage(
  nodes: readonly SessionNode[],
  messages: readonly Message[],
): BrigadeNodesByMessageId {
  if (nodes.length === 0) return EMPTY_BRIGADE_NODES_BY_MESSAGE_ID;

  const hostIdByAnchor = new Map<string, string>();
  for (const message of messages) hostIdByAnchor.set(message.id, message.id);
  for (const message of messages) {
    for (const former of message.metadata?.agentMessageIds ?? []) {
      if (!hostIdByAnchor.has(former)) hostIdByAnchor.set(former, message.id);
    }
  }

  const hostIdByToolCall = hostIdsByToolCall(nodes, messages);

  let fallbackHostId: string | null | undefined;
  const grouped = new Map<string, SessionNode[]>();

  for (const node of nodes) {
    let hostId: string | null;
    const callId = node.anchorToolCallIds?.find((id) =>
      hostIdByToolCall.has(id),
    );
    const anchored = node.anchorMessageId
      ? hostIdByAnchor.get(node.anchorMessageId)
      : callId && hostIdByToolCall.get(callId);
    if (anchored) {
      hostId = anchored;
    } else {
      if (fallbackHostId === undefined) {
        fallbackHostId = latestConductorFooterHostId(messages);
      }
      hostId = fallbackHostId;
    }
    if (!hostId) continue;
    const bucket = grouped.get(hostId);
    if (bucket) {
      bucket.push(node);
    } else {
      grouped.set(hostId, [node]);
    }
  }

  return grouped;
}

/** Chips a single message owns; a shared empty array when it owns none. */
export function brigadeNodesForMessage(
  grouped: BrigadeNodesByMessageId,
  messageId: string,
): readonly SessionNode[] {
  return grouped.get(messageId) ?? NO_BRIGADE_NODES;
}
