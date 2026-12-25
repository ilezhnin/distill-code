import { useChatStore } from "../stores/chatStore";
import {
  endQueuedAttempt,
  useQueuedAttemptStore,
} from "../stores/queuedAttemptStore";

/**
 * Stop the message this chat is getting ready to send, and only that one. It
 * is kept among the chat's stopped messages.
 *
 * It leaves the queue before its attempt is aborted. Every queue owner commits
 * the first message of the queue only, so whatever the attempt still waits
 * for, a late answer cannot send it, and the next message goes as soon as the
 * attempt lets go of the session. The host has nothing to cancel: the prompt
 * never reached it.
 *
 * False when no message is being prepared, or it is open in an edit.
 */
export function stopPreparingMessage(sessionId: string): boolean {
  const attempt = useQueuedAttemptStore.getState().attemptBySession[sessionId];
  if (
    !attempt ||
    !useChatStore.getState().stopQueuedMessage(sessionId, attempt.recordId)
  ) {
    return false;
  }
  attempt.stop.abort();
  endQueuedAttempt(sessionId, attempt);
  return true;
}
