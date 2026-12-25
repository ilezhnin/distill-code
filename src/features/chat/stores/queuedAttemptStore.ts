import { create } from "zustand";
import { queuedMessageRequestKey } from "../lib/queuedMessageAttemptOwnership";
import type { QueuedMessageRecord } from "./chatStore";

/**
 * The queued message a chat is getting ready to send. Nothing of it has
 * reached the session, so it can be stopped without asking the host.
 */
export interface QueuedAttempt {
  recordId: string;
  requestKey: string;
  stop: AbortController;
  /**
   * False while the message only waits for its next attempt: its chat is still
   * being created, another send holds the session, or a refused attempt is
   * repeated in seconds. It goes out by itself then, so it can be stopped too.
   */
  underWay: boolean;
}

interface QueuedAttemptStoreState {
  /** One per chat: only the first message of a queue is ever prepared. */
  attemptBySession: Record<string, QueuedAttempt>;
}

export const useQueuedAttemptStore = create<QueuedAttemptStoreState>(() => ({
  attemptBySession: {},
}));

type AttemptedRecord = Pick<QueuedMessageRecord, "recordId" | "payload">;

function registerAttempt(
  sessionId: string,
  record: AttemptedRecord,
  underWay: boolean,
): QueuedAttempt {
  const requestKey = queuedMessageRequestKey(sessionId, record);
  const current = useQueuedAttemptStore.getState().attemptBySession[sessionId];
  // A chat opened or closed while its message is being prepared gives that
  // message a second owner. Both share the attempt, so one stop reaches both.
  if (
    current?.recordId === record.recordId &&
    current.requestKey === requestKey &&
    (current.underWay || !underWay)
  ) {
    return current;
  }
  const attempt: QueuedAttempt = {
    recordId: record.recordId,
    requestKey,
    stop: new AbortController(),
    underWay,
  };
  useQueuedAttemptStore.setState(({ attemptBySession }) => ({
    attemptBySession: { ...attemptBySession, [sessionId]: attempt },
  }));
  return attempt;
}

/** A queue owner starts preparing this message. */
export function beginQueuedAttempt(
  sessionId: string,
  record: AttemptedRecord,
): QueuedAttempt {
  return registerAttempt(sessionId, record, true);
}

/** This message will be attempted by itself as soon as a wait is over. */
export function holdQueuedAttempt(
  sessionId: string,
  record: AttemptedRecord,
): QueuedAttempt {
  return registerAttempt(sessionId, record, false);
}

/** Ends this attempt only: a late end never removes the one that followed. */
export function endQueuedAttempt(
  sessionId: string,
  attempt: QueuedAttempt,
): void {
  useQueuedAttemptStore.setState((state) => {
    if (state.attemptBySession[sessionId] !== attempt) return state;
    const { [sessionId]: _ended, ...attemptBySession } = state.attemptBySession;
    return { attemptBySession };
  });
}

/** Whether this queued message is being prepared, so that Stop ends it. */
export function useIsMessageBeingPrepared(
  recordId: string | undefined,
): boolean {
  return useQueuedAttemptStore(({ attemptBySession }) =>
    Object.values(attemptBySession).some(
      (attempt) => attempt.recordId === recordId,
    ),
  );
}

/** Aborts when the operator stops the queued message sent under this key. */
export function queuedAttemptStopSignal(
  sessionId: string,
  requestKey: string | undefined,
): AbortSignal | undefined {
  const attempt = useQueuedAttemptStore.getState().attemptBySession[sessionId];
  return attempt && attempt.requestKey === requestKey
    ? attempt.stop.signal
    : undefined;
}
