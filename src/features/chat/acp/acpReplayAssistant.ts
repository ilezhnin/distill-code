import {
  ensureReplayBuffer,
  getBufferedMessage,
} from "@/features/chat/hooks/replayBuffer";
import { completeAssistantMessage } from "@/features/chat/lib/messageCompletion";
import { isSessionRunning } from "@/features/chat/lib/sessionActivity";
import { useChatStore } from "@/features/chat/stores/chatStore";
import type { Message } from "@/shared/types/messages";
import {
  legacyReplayReplyId,
  type ReplayAssistantMetadata,
} from "@/shared/api/acpReplayMetadata";

const replayAssistantMessageIds = new Map<string, string>();

export function getTrackedReplayAssistantMessageId(
  sessionId: string,
): string | null {
  return replayAssistantMessageIds.get(sessionId) ?? null;
}

export function ensureReplayAssistantMessage(
  sessionId: string,
  preferredMessageId?: string | null,
  created?: number,
  metadata?: ReplayAssistantMetadata,
): Message {
  const trackedMessageId = replayAssistantMessageIds.get(sessionId);

  if (preferredMessageId) {
    const preferredMessage = getBufferedMessage(sessionId, preferredMessageId);
    if (preferredMessage?.role === "assistant") {
      if (created !== undefined) {
        preferredMessage.created = created;
      }
      mergeAssistantMetadata(preferredMessage, metadata);
      replayAssistantMessageIds.set(sessionId, preferredMessageId);
      return preferredMessage;
    }
  }

  if (trackedMessageId) {
    const trackedMessage = getBufferedMessage(sessionId, trackedMessageId);
    if (trackedMessage?.role === "assistant") {
      if (preferredMessageId && trackedMessage.id !== preferredMessageId) {
        trackedMessage.id = preferredMessageId;
        replayAssistantMessageIds.set(sessionId, preferredMessageId);
      }
      if (created !== undefined) {
        trackedMessage.created = created;
      }
      mergeAssistantMetadata(trackedMessage, metadata);
      return trackedMessage;
    }
  }

  const buffer = ensureReplayBuffer(sessionId);
  // A reply with no id at all still gets the same id on every load: a random
  // one read as a brand-new reply each time, so the fences in it (a wave
  // plan, a memory, a task) were acted on again on every restart. Keyed by
  // its place in the history, and marked as derived so the scanners leave
  // it alone (`isLegacyReplayReplyId`).
  const messageId =
    preferredMessageId ??
    legacyReplayReplyId(`${sessionId}:replay-${buffer.length}`);
  const message: Message = {
    id: messageId,
    role: "assistant",
    created: created ?? Date.now(),
    content: [],
    metadata: {
      userVisible: true,
      agentVisible: true,
      completionStatus: "inProgress",
      ...metadata,
    },
  };
  buffer.push(message);
  replayAssistantMessageIds.set(sessionId, messageId);
  return message;
}

/**
 * Keeps the id an agent gave a piece of a reply the host names otherwise
 * (`MessageMetadata.agentMessageIds`): the first such id and the latest, the
 * two a reply could have been named after before the host's id came first —
 * the first while it streamed, the latest once its chat was read again.
 */
export function rememberAgentMessageId(
  message: Message,
  agentMessageId: string | null | undefined,
): void {
  if (!agentMessageId || agentMessageId === message.id) return;
  const known = message.metadata?.agentMessageIds ?? [];
  if (known[known.length - 1] === agentMessageId) return;
  message.metadata = {
    ...message.metadata,
    agentMessageIds:
      known.length === 0 || known[0] === agentMessageId
        ? [agentMessageId]
        : [known[0], agentMessageId],
  };
}

function mergeAssistantMetadata(
  message: Message,
  metadata: ReplayAssistantMetadata | undefined,
): void {
  if (!metadata) {
    return;
  }

  message.metadata = {
    ...message.metadata,
    ...metadata,
  };
}

/**
 * Closes the reply a replay left open. `fromHistory` says the history itself
 * shows the run over (a load that found no run going), so the reply in the
 * store is one the chat already had and the chat is not marked unread for
 * it; without it the close is live news that the run has just ended.
 */
export function completeReplayAssistantMessage(
  sessionId: string,
  { fromHistory = false }: { fromHistory?: boolean } = {},
): boolean {
  const trackedMessageId = replayAssistantMessageIds.get(sessionId);
  if (!trackedMessageId) return false;

  const bufferedMessage = getBufferedMessage(sessionId, trackedMessageId);
  if (bufferedMessage) {
    const completed = completeAssistantMessage(bufferedMessage);
    if (completed !== bufferedMessage) {
      Object.assign(bufferedMessage, completed);
      replayAssistantMessageIds.delete(sessionId);
      return true;
    }
  }

  let completedStoredMessage = false;
  useChatStore.getState().updateMessage(
    sessionId,
    trackedMessageId,
    (message) => {
      const completed = completeAssistantMessage(message);
      completedStoredMessage = completed !== message;
      return completed;
    },
    { fromHistory },
  );
  replayAssistantMessageIds.delete(sessionId);
  return completedStoredMessage;
}

/**
 * Takes the reply a replay left open for the one being written, once its chat
 * is known to run: the run goes on with it. Until then the transcript draws it
 * as a reply that was cut short.
 */
export function resumeReplayAssistantMessage(sessionId: string): void {
  const messageId = getTrackedReplayAssistantMessageId(sessionId);
  const store = useChatStore.getState();
  const { chatState, streamingMessageId } = store.getSessionRuntime(sessionId);
  if (
    !messageId ||
    streamingMessageId !== null ||
    !isSessionRunning(chatState)
  ) {
    return;
  }
  const reply = store.messagesBySession[sessionId]?.find(
    (message) => message.id === messageId,
  );
  if (reply?.metadata?.completionStatus === "inProgress") {
    store.setStreamingMessageId(sessionId, messageId);
  }
}

/**
 * Forgets the tracked replay reply of one session, or of every session.
 *
 * The tracking deliberately outlives the replay: a load that finds the run
 * still going leaves the last reply open, and the `session_info_update` that
 * later reports the run over completes it through this id. It is dropped when
 * the chat store lets go of the session, whose messages are gone by then.
 */
export function clearReplayAssistantTracking(sessionId?: string): void {
  if (sessionId === undefined) {
    replayAssistantMessageIds.clear();
    return;
  }
  replayAssistantMessageIds.delete(sessionId);
}
