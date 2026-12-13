import { isRecord } from "@/shared/lib/isRecord";
import type { TextContent } from "@/shared/types/messages";

/**
 * Identifies which provider message item an `agent_message_chunk` belongs to
 * within a turn.
 *
 * A single host turn (`_meta.distill.assistantMessageId`) can carry multiple
 * distinct assistant message items from the bridge — for example Codex's
 * `commentary` item followed directly by its `final_answer` item (each with
 * its own `msg_...` id and `_meta.jetbrains.air.phase`), or back-to-back
 * Claude API messages, with no tool call or thought chunk between them.
 * Streaming deltas of one item share the same segment; a new item needs a
 * paragraph break so protocol fences (`distill-wave`, `distill-roadmap`,
 * `distill-verdict`, `distill-report`, `distill-memory`, `distill-recall`)
 * and prose do not glue onto the end of the previous item's last line.
 */
export interface AgentMessageSegment {
  readonly itemId: string | null;
  readonly phase: string | null;
}

type ChunkSegmentSource = {
  messageId?: unknown;
  _meta?: Record<string, unknown> | null;
};

const segmentByTextBlock = new WeakMap<TextContent, AgentMessageSegment>();

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function hasSegmentIdentity(
  segment: AgentMessageSegment | undefined,
): segment is AgentMessageSegment {
  return Boolean(
    segment && (segment.itemId !== null || segment.phase !== null),
  );
}

/**
 * Extracts the provider's own item id and AIR phase from an ACP chunk.
 *
 * On self-started turns the host rewrites `update.messageId` to the host
 * reply id and preserves the bridge's native item id under
 * `_meta.providerMessageId`, so that field wins when present.
 */
export function getAgentMessageSegment(
  update: ChunkSegmentSource,
): AgentMessageSegment {
  const meta = isRecord(update._meta) ? update._meta : null;
  const itemId =
    nonEmptyString(meta?.providerMessageId) ?? nonEmptyString(update.messageId);
  const jetbrains = isRecord(meta?.jetbrains) ? meta.jetbrains : null;
  const air = isRecord(jetbrains?.air) ? jetbrains.air : null;
  const phase = nonEmptyString(air?.phase);
  return { itemId, phase };
}

/**
 * True when `previous` and `incoming` provably belong to two different
 * provider message items rather than two delta chunks of one item.
 */
export function isDistinctAgentMessageSegment(
  previous: AgentMessageSegment | undefined,
  incoming: AgentMessageSegment | undefined,
): boolean {
  if (!previous || !incoming) return false;
  const itemChanged =
    previous.itemId !== null &&
    incoming.itemId !== null &&
    previous.itemId !== incoming.itemId;
  const phaseChanged =
    previous.phase !== null &&
    incoming.phase !== null &&
    previous.phase !== incoming.phase;
  return itemChanged || phaseChanged;
}

export function mergeAgentMessageSegments(
  previous: AgentMessageSegment | undefined,
  incoming: AgentMessageSegment | undefined,
): AgentMessageSegment | undefined {
  if (!hasSegmentIdentity(previous)) {
    return hasSegmentIdentity(incoming) ? incoming : undefined;
  }
  if (!hasSegmentIdentity(incoming)) return previous;
  return {
    itemId: incoming.itemId ?? previous.itemId,
    phase: incoming.phase ?? previous.phase,
  };
}

/**
 * Newlines needed to guarantee a blank-line paragraph boundary between two
 * distinct provider message items inside one `TextContent` block.
 */
export function agentMessageBoundarySeparator(
  existingText: string,
  incomingText: string,
): string {
  if (existingText.length === 0 || incomingText.length === 0) return "";
  const trailingNewlines = /(?:\r?\n){2}$/.test(existingText)
    ? 2
    : /\r?\n$/.test(existingText)
      ? 1
      : 0;
  const leadingNewlines = /^(?:\r?\n){2}/.test(incomingText)
    ? 2
    : /^\r?\n/.test(incomingText)
      ? 1
      : 0;
  const needed = 2 - (trailingNewlines + leadingNewlines);
  return needed <= 0 ? "" : "\n".repeat(needed);
}

/**
 * Records the segment that produced a non-empty `TextContent` block so a later
 * chunk landing on the same trailing block can distinguish delta continuation
 * from a new provider message item.
 */
export function rememberTextBlockSegment(
  block: TextContent,
  segment: AgentMessageSegment | undefined,
): void {
  if (block.text.length === 0 || !hasSegmentIdentity(segment)) return;
  segmentByTextBlock.set(block, segment);
}

/**
 * Appends `incomingText` onto `existingBlock`, inserting a paragraph break
 * when `segment` marks a new provider message item, and returns the updated
 * `TextContent` block with its segment tracked.
 */
export function appendSegmentedTextBlock(
  existingBlock: TextContent,
  incomingText: string,
  segment?: AgentMessageSegment,
): TextContent {
  if (incomingText.length === 0) return existingBlock;
  const previous = segmentByTextBlock.get(existingBlock);
  const distinct = isDistinctAgentMessageSegment(previous, segment);
  const separator = distinct
    ? agentMessageBoundarySeparator(existingBlock.text, incomingText)
    : "";
  const nextBlock: TextContent = {
    ...existingBlock,
    text: existingBlock.text + separator + incomingText,
  };
  rememberTextBlockSegment(
    nextBlock,
    distinct ? segment : mergeAgentMessageSegments(previous, segment),
  );
  return nextBlock;
}

/**
 * In-place counterpart of {@link appendSegmentedTextBlock} for the replay
 * buffer, which mutates its uncommitted `TextContent` blocks directly.
 */
export function appendSegmentedTextBlockInPlace(
  existingBlock: TextContent,
  incomingText: string,
  segment?: AgentMessageSegment,
): void {
  if (incomingText.length === 0) return;
  const previous = segmentByTextBlock.get(existingBlock);
  const distinct = isDistinctAgentMessageSegment(previous, segment);
  const separator = distinct
    ? agentMessageBoundarySeparator(existingBlock.text, incomingText)
    : "";
  existingBlock.text += separator + incomingText;
  rememberTextBlockSegment(
    existingBlock,
    distinct ? segment : mergeAgentMessageSegments(previous, segment),
  );
}
