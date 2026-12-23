import { useEffect } from "react";

import {
  assertQueuedSessionReady,
  isQueuedSessionReady,
} from "@/features/chat/lib/queuedMessageReadiness";
import {
  PreCommitSendRejectedError,
  QueuedMessageAlreadyAcceptedError,
} from "@/features/chat/lib/preCommitSendRejection";
import {
  assertQueuedMessageAttemptOwned,
  becameQueuedMessageTargetAttemptable,
  isQueuedMessageTargetAttemptable,
} from "@/features/chat/lib/queuedMessageAttemptOwnership";
import {
  type QueuedMessageRecord,
  useChatStore,
} from "@/features/chat/stores/chatStore";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import {
  FlockctlDeliveryAlreadyAcceptedError,
  flockctlCrossSessionSendOptions,
  hasAcceptedFlockctlDeliveryInTranscript,
  isFlockctlCrossSessionQueuedMessage,
  sendPromptToExistingSessionInBackground,
} from "@/features/flockctl/commands/runtime/sessionSend";
import { SessionDispatchContentionError } from "@/features/chat/lib/sessionDispatchAcquisition";
import {
  letGoOfAcceptedQueuedMessage,
  parkFailedQueuedMessage,
  parkWithdrawnQueuedMessage,
} from "@/features/chat/lib/queuedMessageFailure";
import { accountQuotaWaitData } from "@/features/chat/lib/accountQuotaWait";
import {
  collectQueuedMessageBatch,
  queuedMessageBatchDeliveryIds,
  queuedMessageBatchSend,
} from "@/features/chat/lib/queuedMessageBatch";

const drainingSessionIds = new Set<string>();
const activeOwners = new Set<string>();
type ContentionWaiter = {
  ownerId: string;
  record: QueuedMessageRecord;
  cancel: () => void;
  releaseObserved: boolean;
  attemptSettled: boolean;
  resumeScheduled: boolean;
};

const contentionWaiters = new Map<string, ContentionWaiter>();

function ownerIdFor(scopedSessionId?: string): string {
  return scopedSessionId ? `session:${scopedSessionId}` : "global";
}

function cancelContentionWaiter(sessionId: string): void {
  contentionWaiters.get(sessionId)?.cancel();
  contentionWaiters.delete(sessionId);
}

function scheduleContentionResume(
  sessionId: string,
  waiter: ContentionWaiter,
): void {
  if (
    !waiter.releaseObserved ||
    !waiter.attemptSettled ||
    waiter.resumeScheduled ||
    contentionWaiters.get(sessionId) !== waiter
  ) {
    return;
  }
  waiter.resumeScheduled = true;
  contentionWaiters.delete(sessionId);
  queueMicrotask(() => drainQueuedMessage(sessionId, waiter.ownerId));
}

function drainQueuedMessage(queuedSessionId: string, ownerId: string): void {
  if (!activeOwners.has(ownerId)) return;
  const sessionExists = Boolean(
    useChatSessionStore.getState().getSession(queuedSessionId),
  );
  const currentRecord =
    useChatStore.getState().queuedMessageBySession[queuedSessionId]?.[0];
  const pendingWaiter = contentionWaiters.get(queuedSessionId);
  if (pendingWaiter) {
    if (sessionExists && pendingWaiter.record === currentRecord) return;
    cancelContentionWaiter(queuedSessionId);
  }
  if (drainingSessionIds.has(queuedSessionId)) {
    return;
  }

  const chatStore = useChatStore.getState();
  const queue = chatStore.queuedMessageBySession[queuedSessionId] ?? [];
  const queuedMessage = queue[0];
  const runtime = chatStore.getSessionRuntime(queuedSessionId);
  if (
    !isQueuedMessageTargetAttemptable(
      queuedMessage,
      useChatSessionStore.getState().getSession(queuedSessionId),
    ) ||
    !isFlockctlCrossSessionQueuedMessage(queuedMessage) ||
    queuedMessage.releasedFromDeferred ||
    !isQueuedSessionReady(runtime)
  ) {
    return;
  }

  // One turn takes the first message and every message right behind it that
  // may share its turn, so a busy chat's queue empties when the agent is free
  // instead of starting a turn per message while more arrive.
  const batch = collectQueuedMessageBatch(queue);
  const deliveredIds = () =>
    queuedMessageBatchDeliveryIds(batch).filter((id) =>
      hasAcceptedFlockctlDeliveryInTranscript(queuedSessionId, id),
    );
  const dismissDelivered = () => {
    const delivered = new Set(deliveredIds());
    for (const record of batch) {
      const id =
        record.payload.sendOptions?.userMessageMetadata?.distillDeliveryId;
      if (id && delivered.has(id)) {
        dismissQueuedMessageIfCurrent(queuedSessionId, record);
      }
    }
  };
  if (deliveredIds().length > 0) {
    dismissDelivered();
    queueMicrotask(() => drainQueuedMessage(queuedSessionId, ownerId));
    return;
  }
  const restoreBatch = () => {
    // Each goes back first, so the last of the batch is restored first.
    for (const record of [...batch].reverse()) {
      useChatStore
        .getState()
        .restoreUnacceptedQueuedMessage(queuedSessionId, record);
    }
  };

  drainingSessionIds.add(queuedSessionId);
  let promptNotAccepted = false;
  const batchSend = queuedMessageBatchSend(queuedSessionId, batch);
  const send = sendPromptToExistingSessionInBackground(
    queuedSessionId,
    batchSend.text,
    () => {
      const state = useChatStore.getState();
      const current = state.queuedMessageBySession[queuedSessionId] ?? [];
      batch.forEach((record, index) => {
        assertQueuedMessageAttemptOwned(current[index], record);
      });
      assertQueuedSessionReady(state.getSessionRuntime(queuedSessionId));
    },
    {
      returnOnDispatch: true,
      sendOptions: {
        ...flockctlCrossSessionSendOptions(),
        ...batchSend.sendOptions,
      },
      onPromptNotAccepted: () => {
        promptNotAccepted = true;
        restoreBatch();
      },
      onPromptWithdrawn: (error) => {
        // The refused turn held the whole batch. Its first message waits for
        // the operator with the reason, and the rest wait behind it.
        promptNotAccepted = true;
        restoreBatch();
        parkWithdrawnQueuedMessage(queuedSessionId, queuedMessage, error, {
          notify: true,
        });
      },
      ...(queuedMessageBatchDeliveryIds(batch).length > 0
        ? {
            validateHydratedTranscript: () => {
              if (deliveredIds().length > 0) {
                throw new FlockctlDeliveryAlreadyAcceptedError();
              }
            },
          }
        : {}),
    },
  );
  let sendSucceeded = false;
  let shouldResumeDrain = false;
  let waitingForContention = false;
  void send
    .then(() => {
      sendSucceeded = true;
      if (!promptNotAccepted) {
        for (const record of batch) {
          dismissQueuedMessageIfCurrent(queuedSessionId, record);
        }
      }
    })
    .catch((error) => {
      if (accountQuotaWaitData(error)?.promptNotAccepted === true) {
        restoreBatch();
        shouldResumeDrain = true;
        return;
      }
      if (error instanceof FlockctlDeliveryAlreadyAcceptedError) {
        // Only what the transcript already holds is let go; the rest of the
        // batch goes out with the next attempt.
        dismissDelivered();
        shouldResumeDrain = true;
        return;
      }
      if (error instanceof SessionDispatchContentionError) {
        waitingForContention = true;
        const waiter: ContentionWaiter = {
          ownerId,
          record: queuedMessage,
          cancel: () => undefined,
          releaseObserved: false,
          attemptSettled: false,
          resumeScheduled: false,
        };
        contentionWaiters.set(queuedSessionId, waiter);
        waiter.cancel = error.waiter.wait(() => {
          if (contentionWaiters.get(queuedSessionId) !== waiter) return;
          waiter.releaseObserved = true;
          scheduleContentionResume(queuedSessionId, waiter);
        });
        return;
      }
      if (error instanceof QueuedMessageAlreadyAcceptedError) {
        // The session holds the whole turn; each record leaves in turn, as
        // the one before it makes it first.
        for (const record of batch) {
          letGoOfAcceptedQueuedMessage(queuedSessionId, record, error);
        }
        shouldResumeDrain = true;
        return;
      }
      if (error instanceof PreCommitSendRejectedError) {
        shouldResumeDrain = true;
        return;
      }
      console.error(
        `[flockctl-queue] failed to send queued prompt for session ${queuedSessionId}`,
        error,
      );
      parkFailedQueuedMessage(queuedSessionId, queuedMessage, error);
    })
    .finally(() => {
      drainingSessionIds.delete(queuedSessionId);
      if (waitingForContention) {
        const waiter = contentionWaiters.get(queuedSessionId);
        if (waiter?.record === queuedMessage) {
          waiter.attemptSettled = true;
          scheduleContentionResume(queuedSessionId, waiter);
        } else {
          queueMicrotask(() => drainQueuedMessage(queuedSessionId, ownerId));
        }
      } else if (sendSucceeded || shouldResumeDrain) {
        drainQueuedMessage(queuedSessionId, ownerId);
      }
    });
}

/**
 * Lets a sent record go wherever it now sits: a message accepted while the
 * send was under way (the operator's, or an input held for review) may stand
 * ahead of it, and a record left behind for that would be sent a second time.
 * A record the operator has since edited is theirs and stays.
 */
function dismissQueuedMessageIfCurrent(
  sessionId: string,
  queuedMessage: QueuedMessageRecord,
): boolean {
  const latestQueuedMessage = useChatStore
    .getState()
    .queuedMessageBySession[sessionId]?.find(
      (record) => record.recordId === queuedMessage.recordId,
    );
  if (
    !latestQueuedMessage ||
    latestQueuedMessage.payload !== queuedMessage.payload ||
    latestQueuedMessage.editing
  ) {
    return false;
  }
  useChatStore
    .getState()
    .dismissQueuedMessage(sessionId, queuedMessage.recordId);
  return true;
}

function getQueuedSessionIds(
  queuedMessageBySession: Record<string, unknown>,
  queuedSessionId?: string,
): string[] {
  const chatStore = useChatStore.getState();
  if (!chatStore.hasHydratedMessageQueues) return [];
  if (!useChatSessionStore.getState().hasHydratedSessions) return [];
  if (queuedSessionId) return [queuedSessionId];
  return Object.keys(queuedMessageBySession);
}

function reconcileContentionWaiters(scopedSessionId?: string): void {
  const sessionStore = useChatSessionStore.getState();
  const queue = useChatStore.getState().queuedMessageBySession;
  const owned = new Set(getQueuedSessionIds(queue, scopedSessionId));
  for (const [sessionId, waiter] of contentionWaiters) {
    if (
      (!scopedSessionId || sessionId === scopedSessionId) &&
      (!owned.has(sessionId) ||
        !sessionStore.getSession(sessionId) ||
        queue[sessionId]?.[0] !== waiter.record)
    ) {
      cancelContentionWaiter(sessionId);
    }
  }
}

function drainReadyQueuedMessages(scopedSessionId?: string): void {
  const ownerId = ownerIdFor(scopedSessionId);
  if (!activeOwners.has(ownerId)) return;
  reconcileContentionWaiters(scopedSessionId);
  const { queuedMessageBySession } = useChatStore.getState();
  for (const queuedSessionId of getQueuedSessionIds(
    queuedMessageBySession,
    scopedSessionId,
  )) {
    drainQueuedMessage(queuedSessionId, ownerId);
  }
}

export function useFlockctlQueuedMessageDrain(
  queuedSessionId?: string,
  ownerReady = true,
): void {
  useEffect(() => {
    if (!ownerReady) return;
    const ownerId = ownerIdFor(queuedSessionId);
    activeOwners.add(ownerId);
    drainReadyQueuedMessages(queuedSessionId);
    const unsubscribeSessionStore = useChatSessionStore.subscribe(
      (state, previousState) => {
        reconcileContentionWaiters(queuedSessionId);
        for (const sessionId of getQueuedSessionIds(
          useChatStore.getState().queuedMessageBySession,
          queuedSessionId,
        )) {
          const currentHead =
            useChatStore.getState().queuedMessageBySession[sessionId]?.[0];
          if (
            becameQueuedMessageTargetAttemptable(
              currentHead,
              currentHead,
              state.getSession(sessionId),
              previousState.sessions.find(
                (session) => session.id === sessionId,
              ),
            )
          ) {
            drainQueuedMessage(sessionId, ownerId);
          }
        }
        if (state.hasHydratedSessions && !previousState.hasHydratedSessions) {
          drainReadyQueuedMessages(queuedSessionId);
        }
      },
    );
    const unsubscribeChatStore = useChatStore.subscribe(
      (state, previousState) => {
        reconcileContentionWaiters(queuedSessionId);
        if (
          state.hasHydratedMessageQueues &&
          !previousState.hasHydratedMessageQueues
        ) {
          drainReadyQueuedMessages(queuedSessionId);
          return;
        }
        const queuedSessionIds = getQueuedSessionIds(
          state.queuedMessageBySession,
          queuedSessionId,
        );
        for (const queuedSessionId of queuedSessionIds) {
          const queuedMessage =
            state.queuedMessageBySession[queuedSessionId]?.[0];
          if (
            !isQueuedMessageTargetAttemptable(
              queuedMessage,
              useChatSessionStore.getState().getSession(queuedSessionId),
            ) ||
            !isFlockctlCrossSessionQueuedMessage(queuedMessage) ||
            queuedMessage.releasedFromDeferred
          ) {
            continue;
          }

          const currentRuntime = state.sessionStateById[queuedSessionId];
          const previousRuntime =
            previousState.sessionStateById[queuedSessionId];
          const currentBlocked = !isQueuedSessionReady(currentRuntime);
          const previousBlocked = !isQueuedSessionReady(previousRuntime);
          // Match the composer queue: failed/cancelling runs leave the prompt
          // parked until every blocking runtime signal clears.
          const previousQueuedMessage =
            previousState.queuedMessageBySession[queuedSessionId]?.[0];
          const becameTransportReady =
            previousQueuedMessage?.kind !== "transport-ready" ||
            previousQueuedMessage.recordId !== queuedMessage.recordId;
          const becameReadyAfterEditing =
            previousQueuedMessage?.recordId === queuedMessage.recordId &&
            previousQueuedMessage.editing === true &&
            !queuedMessage.editing;
          if (
            !currentBlocked &&
            (previousBlocked || becameTransportReady || becameReadyAfterEditing)
          ) {
            drainQueuedMessage(queuedSessionId, ownerId);
          }
        }
      },
    );
    return () => {
      unsubscribeSessionStore();
      unsubscribeChatStore();
      activeOwners.delete(ownerId);
      for (const [sessionId, waiter] of contentionWaiters) {
        if (waiter.ownerId === ownerId) cancelContentionWaiter(sessionId);
      }
    };
  }, [ownerReady, queuedSessionId]);
}
