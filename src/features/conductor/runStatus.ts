import {
  getTextContent,
  type Message,
  type MessageContent,
} from "@/shared/types/messages";

import type { RunStatus, StructuredReport } from "./types";

const trimmedTextByContent = new WeakMap<readonly MessageContent[], string>();
const summaryByTranscript = new WeakMap<
  readonly Message[],
  {
    length: number;
    last: Message | undefined;
    lastStatus: unknown;
    value: string | null;
  }
>();

function trimmedMessageText(message: Message): string {
  const cached = trimmedTextByContent.get(message.content);
  if (cached !== undefined) return cached;
  const text = getTextContent(message).trim();
  trimmedTextByContent.set(message.content, text);
  return text;
}

export function lastCompletedAssistantSummary(
  messages: readonly Message[] | undefined,
): string | null {
  if (!messages?.length) return null;
  const last = messages[messages.length - 1];
  const lastStatus = last?.metadata?.completionStatus;
  const cached = summaryByTranscript.get(messages);
  if (
    cached &&
    cached.length === messages.length &&
    cached.last === last &&
    cached.lastStatus === lastStatus
  ) {
    return cached.value;
  }
  let summary: string | null = null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "assistant") continue;
    if (message.metadata?.completionStatus === "inProgress") continue;
    const text = trimmedMessageText(message);
    if (text.length > 0) {
      summary = text;
      break;
    }
  }
  summaryByTranscript.set(messages, {
    length: messages.length,
    last,
    lastStatus,
    value: summary,
  });
  return summary;
}

/**
 * Why the agent's last reply failed, in the host's words, or null.
 *
 * The runtime holds the same reason while the renderer that saw the failure
 * is alive; after a reload only the reply carries it (`failureReason`, which
 * the host records with the turn's end). A conductor's digest reads it from
 * here so a worker the bridge died under is reported as that, not as "the
 * agent failed".
 */
export function lastFailureReason(
  messages: readonly Message[] | undefined,
): string | null {
  if (!messages?.length) return null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "assistant") continue;
    return message.metadata?.failureReason?.trim() || null;
  }
  return null;
}

export function reportStatusFromRun(
  status: RunStatus,
): StructuredReport["status"] | null {
  if (status === "completed" || status === "failed" || status === "cancelled") {
    return status;
  }
  return null;
}
