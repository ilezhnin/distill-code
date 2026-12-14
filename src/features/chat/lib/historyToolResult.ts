import { getClient } from "@/shared/api/acpConnection";
import type { Message, ToolResponseContent } from "@/shared/types/messages";
import { useChatStore } from "../stores/chatStore";
import { getTerminalOutputData } from "../acp/acpTerminalOutput";
import { appendTerminalOutputToMessage } from "./terminalOutput";
import {
  extractToolResultText,
  extractToolStructuredContent,
  extractToolResultImages,
  hydrateToolResultImages,
} from "../acp/acpToolCallContent";

type ResultRef = NonNullable<ToolResponseContent["historyResult"]>;
type Result = Awaited<ReturnType<typeof readResult>>;
const inFlight = new Map<string, Promise<Result>>();

async function readResult(ref: ResultRef) {
  const event = await (await getClient()).host.sessionHistoryResult(ref);
  const update = event.update;
  if (
    event.sessionId !== ref.sessionId ||
    update.sessionUpdate !== "tool_call_update"
  )
    throw new Error("The saved tool result does not match this chat");
  return {
    toolCallId: update.toolCallId,
    terminal: getTerminalOutputData(update),
    text: extractToolResultText(update),
    structuredContent: extractToolStructuredContent(update),
    images: await hydrateToolResultImages(extractToolResultImages(update)),
  };
}

// An expansion or live turn may have changed the transcript during the read.
// Only replace references that are still present, in transcript order.
function publishResults(sessionId: string, results: Map<number, Result>) {
  const store = useChatStore.getState();
  const messages = store.messagesBySession[sessionId] ?? [];
  const changed = new Map<string, Message>();
  for (const message of messages) {
    let next = message;
    for (const [index, content] of message.content.entries()) {
      if (
        content.type !== "toolResponse" ||
        content.historyResult?.sessionId !== sessionId
      )
        continue;
      const result = results.get(content.historyResult.eventId);
      if (!result) continue;
      if (next === message)
        next = { ...message, content: [...message.content] };
      next = appendTerminalOutputToMessage(
        next,
        result.toolCallId,
        result.terminal,
      );
      let text = result.text;
      if (!text) {
        const tool = next.content.find(
          (block) =>
            block.type === "toolRequest" && block.id === result.toolCallId,
        );
        if (tool?.type === "toolRequest") text = tool.terminalOutput ?? "";
      }
      const { historyResult: _, ...response } = content;
      next.content[index] = {
        ...response,
        result: text,
        structuredContent: result.structuredContent,
      };
      next.content.push(...result.images);
    }
    if (next !== message) changed.set(message.id, next);
  }
  if (changed.size === 1) {
    const [[id, message]] = changed;
    store.updateMessage(sessionId, id, () => message, { fromHistory: true });
  } else if (changed.size) {
    store.setMessages(
      sessionId,
      messages.map((message) => changed.get(message.id) ?? message),
    );
  }
}

async function hydrateResults(
  sessionId: string,
  refs: ResultRef[],
  cancelled?: () => boolean,
): Promise<void> {
  const results = new Map<number, Result>();
  // Keep reads shared with explicit expansions until their owner publishes.
  const owned = new Map<string, Promise<Result>>();
  const load = async (ref: ResultRef) => {
    const key = `${ref.sessionId}:${ref.eventId}`;
    let pending = inFlight.get(key);
    if (!pending) {
      pending = readResult(ref).catch((error) => {
        // An expansion can retry while another read in the batch still waits.
        inFlight.delete(key);
        throw error;
      });
      inFlight.set(key, pending);
      owned.set(key, pending);
    }
    results.set(ref.eventId, await pending);
  };
  try {
    for (let index = 0; index < refs.length; index += 4) {
      if (cancelled?.()) return;
      const batch = await Promise.allSettled(
        refs.slice(index, index + 4).map(load),
      );
      for (const result of batch)
        if (result.status === "rejected") throw result.reason;
    }
  } finally {
    for (const [key, pending] of owned)
      if (inFlight.get(key) === pending) inFlight.delete(key);
    if (results.size && !cancelled?.()) publishResults(sessionId, results);
  }
}

export function loadHistoryToolResult(ref: ResultRef): Promise<void> {
  return hydrateResults(ref.sessionId, [ref]);
}

export function loadHistoryToolResults(
  sessionId: string,
  cancelled: () => boolean,
): Promise<void> {
  const refs: ResultRef[] = [];
  const messages = useChatStore.getState().messagesBySession[sessionId] ?? [];
  for (const message of messages)
    for (const content of message.content)
      if (content.type === "toolResponse" && content.historyResult)
        refs.push(content.historyResult);
  return hydrateResults(sessionId, refs, cancelled);
}
