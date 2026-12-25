import { useEffect, useCallback, useMemo, useRef } from "react";
import type { ChatState } from "@/shared/types/chat";
import { isPromiseLike } from "@/shared/lib/isPromiseLike";
import { isAccountQuotaWaiting } from "../lib/accountQuotaWait";
import { isAgentBuilderQueuePreparationReady } from "../lib/agentBuilderQueueReadiness";
import {
  letGoOfAcceptedQueuedMessage,
  parkWithdrawnQueuedMessage,
} from "../lib/queuedMessageFailure";
import { QueuedMessageAlreadyAcceptedError } from "../lib/preCommitSendRejection";
import {
  needsInitialChatExecutor,
  prepareQueuedInitialChatExecutor,
} from "../lib/chatExecutorDispatch";
import { formatAcpErrorMessage } from "@/shared/api/acpErrors";
import type { ChatAttachmentDraft } from "@/shared/types/messages";
import {
  assertQueuedMessageAttemptOwned,
  becameQueuedMessageTargetAttemptable,
  isQueuedMessageAttemptable,
  isQueuedMessageTargetAttemptable,
} from "../lib/queuedMessageAttemptOwnership";
import {
  assertQueuedSessionReady,
  isQueuedSessionReady,
} from "../lib/queuedMessageReadiness";
import { type StoppedMessage, useChatStore } from "../stores/chatStore";
import { useChatSessionStore } from "../stores/chatSessionStore";
import {
  beginQueuedAttempt,
  endQueuedAttempt,
  holdQueuedAttempt,
} from "../stores/queuedAttemptStore";
import {
  acquireSessionDispatchTarget,
  getSessionDispatchTarget,
  type SessionDispatchTargetLease,
} from "../lib/sessionTargetCoordinator";
import { registerForegroundQueueOwner } from "../lib/foregroundQueueOwnership";
import { isFlockctlCrossSessionQueuedMessage } from "../lib/queuedMessageOrigin";
import type { QueuedMessageRecord } from "../stores/chatStore";
import type { ChatSendOptions } from "../types";
import type { SessionExecutionTarget } from "../lib/sessionExecutionTarget";
import {
  admitComposerQueuedMessage,
  personaIntentToOverride,
} from "../lib/admittedSend";

const EMPTY_QUEUED_RECORDS: QueuedMessageRecord[] = [];
const NO_STOPPED_MESSAGES: StoppedMessage[] = [];

/** The messages of a chat the operator stopped before they were sent. */
export interface StoppedMessages {
  messages: StoppedMessage[];
  /** Queue the message again, as one sent now. */
  resend: (recordId: string) => boolean;
  remove: (recordId: string) => void;
}

interface QueueAttemptLease {
  recordId: string;
  payload: QueuedMessageRecord["payload"];
  targetLease: SessionDispatchTargetLease;
}

// Queue ownership must outlive any one React owner. Detached/reattached views can
// remount while a transport promise is unresolved; a module-scoped lease keeps
// the replacement owner from overlapping the still-live attempt.
const queueAttemptLeaseBySession = new Map<string, QueueAttemptLease>();

// LAWS/CHAT.md: the queue must resume sending when the session becomes ready.
// Rejected attempts back off but never abandon the record — a rejection can be
// silent (pre-commit ownership/readiness races around draft promotion) with no
// follow-up store transition to re-trigger the drain.
const MAX_AUTO_RETRY_DELAY_MS = 30_000;

// Waiting for readiness is unbounded; actually dispatching and being rejected
// is not. A persistent pre-commit failure is not a race: auto-compaction
// returns false on every failed compaction and appends an error notification
// per failure, and the failure itself sets the session back to idle, which
// reads as a readiness edge and re-triggers the drain. Without a ceiling that
// spins as fast as compaction can fail, growing the transcript every pass.
// The ceiling holds until the session becomes ready by itself (a run ends),
// which the law answers with a new attempt.
const MAX_CONSECUTIVE_REJECTIONS = 5;

function getQueuedMessageKey(
  queuedMessage: QueuedMessageRecord | null,
): string | null {
  return queuedMessage?.kind === "transport-ready"
    ? queuedMessage.recordId
    : null;
}

/** The operator's message that goes out by itself once its chat is ready. */
function isSentWhenReady(
  record: QueuedMessageRecord | null | undefined,
): record is QueuedMessageRecord & { kind: "transport-ready" } {
  return (
    isQueuedMessageAttemptable(record) &&
    !record.restored &&
    !isFlockctlCrossSessionQueuedMessage(record)
  );
}

/**
 * Single-slot message queue that holds one pending message while the agent is
 * busy and auto-sends it when the chat transitions back to idle.
 *
 * State lives in the Zustand store (keyed by session) so it survives tab
 * switches. While mounted, this hook registers as the session's foreground
 * queue owner; when the user navigates away and it unmounts, the background
 * drain (`useBackgroundQueuedMessageDrain`) takes over so queued messages
 * still send without the chat being open.
 *
 * A direct Zustand store subscription ensures the drain fires even when the
 * webview is backgrounded and React defers re-renders (e.g. rAF paused,
 * visibility-hidden throttling). The subscription detects ready-to-send
 * transitions synchronously and invokes the drain without waiting for the next
 * paint frame.
 */
export function useMessageQueue(
  sessionId: string,
  chatState: ChatState,
  sendMessage: (
    text: string,
    overridePersona?: { id: string | null; name?: string },
    attachments?: ChatAttachmentDraft[],
    sendOptions?: ChatSendOptions,
  ) => boolean | Promise<boolean>,
  readOnly = false,
  isSendBlocked = false,
  isPreparationReady = true,
) {
  const ownerRef = useRef({ sessionId, active: true });
  if (ownerRef.current.sessionId !== sessionId) {
    ownerRef.current = { sessionId, active: true };
  }
  const queuedRecords = useChatStore(
    (s) => s.queuedMessageBySession[sessionId] ?? EMPTY_QUEUED_RECORDS,
  );
  const queuedRecord = queuedRecords[0] ?? null;
  const queuedMessage =
    queuedRecord?.kind === "transport-ready" ? queuedRecord.payload : null;
  const previousChatStateRef = useRef(chatState);
  const idleCycleRef = useRef(0);
  const lastAttemptRef = useRef<{
    key: string;
    payload: QueuedMessageRecord["payload"];
    idleCycle: number;
  } | null>(null);
  const inFlightAttemptKeyRef = useRef<string | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dispatchReleaseUnsubscribeRef = useRef<(() => void) | null>(null);
  const dispatchReleasePayloadRef = useRef<
    QueuedMessageRecord["payload"] | null
  >(null);
  const autoRetryRef = useRef<{
    payload: QueuedMessageRecord["payload"];
    attempts: number;
  } | null>(null);
  // Survives the readiness transitions a failed send causes itself, unlike
  // autoRetryRef: those must not hand it a fresh retry budget. A session that
  // becomes ready while no attempt is in flight resets it.
  const consecutiveRejectionsRef = useRef<{
    payload: QueuedMessageRecord["payload"];
    count: number;
  } | null>(null);
  const suppressNextRenderIdleCycleRef = useRef(false);
  const dismissedRecordIdRef = useRef<string | null>(null);
  useEffect(() => {
    const owner = ownerRef.current;
    if (owner.sessionId !== sessionId) return;
    owner.active = true;
    // These markers belong to the mounted view's session. Real transport
    // ownership stays in queueAttemptLeaseBySession across a view change.
    lastAttemptRef.current = null;
    inFlightAttemptKeyRef.current = null;
    return () => {
      owner.active = false;
    };
  }, [sessionId]);
  const queuedMessageKey = useMemo(
    () => getQueuedMessageKey(queuedRecord),
    [queuedRecord],
  );

  // Claim foreground ownership of this session's queue so the background
  // drain defers to this hook while the chat is open and interactive.
  useEffect(() => {
    if (readOnly) return;
    return registerForegroundQueueOwner(sessionId);
  }, [readOnly, sessionId]);

  // --- Background-safe store subscription ---
  // When the webview is hidden/minimized, React may not schedule re-renders
  // for Zustand selector updates because requestAnimationFrame is paused.
  // This direct store subscription fires synchronously on state changes and
  // triggers the queued message send immediately, bypassing React's render
  // cycle. Uses a ref to always call the latest sendMessage callback.
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const isPreparationReadyRef = useRef(isPreparationReady);
  isPreparationReadyRef.current = isPreparationReady;

  const tryDrainQueuedMessage = useCallback(
    (queuedMsg: QueuedMessageRecord | null | undefined) => {
      if (
        readOnlyRef.current ||
        !isSentWhenReady(queuedMsg) ||
        queuedMsg.releasedFromDeferred ||
        !isQueuedMessageTargetAttemptable(
          queuedMsg,
          useChatSessionStore.getState().getSession(sessionId),
        )
      ) {
        return false;
      }
      const liveRuntime = useChatStore.getState().getSessionRuntime(sessionId);
      if (!isQueuedSessionReady(liveRuntime, isPreparationReadyRef.current)) {
        return false;
      }

      const { payload } = queuedMsg;

      const key = getQueuedMessageKey(queuedMsg);
      if (!key) {
        return false;
      }

      // Single choke point for the rejection ceiling, so every drain trigger
      // (retry timer, readiness edge, lease release, store subscription) is
      // covered rather than just the timer.
      if (
        consecutiveRejectionsRef.current?.payload === payload &&
        consecutiveRejectionsRef.current.count >= MAX_CONSECUTIVE_REJECTIONS
      ) {
        return false;
      }

      const alreadyAttemptedThisIdleCycle =
        lastAttemptRef.current?.key === key &&
        lastAttemptRef.current.payload === payload &&
        lastAttemptRef.current.idleCycle === idleCycleRef.current;
      const activeLease = queueAttemptLeaseBySession.get(sessionId);
      const alreadySending =
        (activeLease?.recordId === key && activeLease.payload === payload) ||
        inFlightAttemptKeyRef.current === key;
      if (alreadyAttemptedThisIdleCycle || alreadySending) {
        return false;
      }

      if (dispatchReleaseUnsubscribeRef.current) {
        return false;
      }
      if (
        needsInitialChatExecutor(sessionId, queuedMsg) &&
        // A stopped message may still be letting go of the session. The choice
        // for this one waits for that, below, like any other dispatch.
        !getSessionDispatchTarget(sessionId)
      ) {
        const owner = ownerRef.current;
        const stillOwnsQueue = () => ownerRef.current === owner && owner.active;
        lastAttemptRef.current = {
          key,
          payload,
          idleCycle: idleCycleRef.current,
        };
        inFlightAttemptKeyRef.current = key;
        const attempt = beginQueuedAttempt(sessionId, queuedMsg);
        const settleAttempt = () => {
          endQueuedAttempt(sessionId, attempt);
          // The next message may be in flight already when a stopped one ends,
          // so an attempt clears its own marker only.
          if (inFlightAttemptKeyRef.current === key) {
            inFlightAttemptKeyRef.current = null;
          }
        };
        void prepareQueuedInitialChatExecutor(sessionId, queuedMsg)
          .then(() => {
            if (!stillOwnsQueue()) return;
            settleAttempt();
            lastAttemptRef.current = null;
            tryDrainQueuedMessage(
              useChatStore.getState().queuedMessageBySession[sessionId]?.[0],
            );
          })
          .catch((error) => {
            if (!stillOwnsQueue()) return;
            settleAttempt();
            const state = useChatStore.getState();
            const head = state.queuedMessageBySession[sessionId]?.[0];
            if (head?.payload !== payload) {
              lastAttemptRef.current = null;
              tryDrainQueuedMessage(head);
            } else if (error instanceof QueuedMessageAlreadyAcceptedError) {
              // The session already holds this message; the copy is stale.
              lastAttemptRef.current = null;
              letGoOfAcceptedQueuedMessage(sessionId, queuedMsg, error);
              tryDrainQueuedMessage(
                useChatStore.getState().queuedMessageBySession[sessionId]?.[0],
              );
            } else {
              state.setError(sessionId, formatAcpErrorMessage(error));
            }
          });
        return true;
      }
      const acquisition = acquireSessionDispatchTarget(sessionId);
      if (acquisition.status === "contended") {
        // It goes out by itself once the session is let go: Stop reaches it.
        holdQueuedAttempt(sessionId, queuedMsg);
        dispatchReleasePayloadRef.current = payload;
        dispatchReleaseUnsubscribeRef.current = acquisition.waiter.wait(() => {
          dispatchReleaseUnsubscribeRef.current = null;
          dispatchReleasePayloadRef.current = null;
          const state = useChatStore.getState();
          const currentHead = state.queuedMessageBySession[sessionId]?.[0];
          if (
            currentHead &&
            isQueuedSessionReady(
              state.getSessionRuntime(sessionId),
              isPreparationReadyRef.current,
            )
          ) {
            tryDrainQueuedMessage(currentHead);
          }
        });
        return false;
      }
      if (acquisition.status !== "acquired") {
        return false;
      }
      const targetLease = acquisition;
      lastAttemptRef.current = {
        key,
        payload,
        idleCycle: idleCycleRef.current,
      };
      inFlightAttemptKeyRef.current = key;
      queueAttemptLeaseBySession.set(sessionId, {
        recordId: key,
        payload,
        targetLease,
      });
      const attempt = beginQueuedAttempt(sessionId, queuedMsg);

      const { text, persona, attachments, sendOptions } = payload;
      const queuedPersona = personaIntentToOverride(persona);
      let userMessageCommitted = false;
      let promptNotAccepted = false;
      const queuedSendOptions = {
        ...sendOptions,
        executorRequestKey: attempt.requestKey,
        beforeUserMessageCommitted: () => {
          const state = useChatStore.getState();
          const latestQueuedMessage =
            state.queuedMessageBySession[sessionId]?.[0];
          assertQueuedMessageAttemptOwned(latestQueuedMessage, queuedMsg);
          assertQueuedSessionReady(
            state.getSessionRuntime(sessionId),
            isPreparationReadyRef.current,
          );
        },
        onUserMessageCommitted: () => {
          userMessageCommitted = true;
          sendOptions?.onUserMessageCommitted?.();
        },
        onPromptNotAccepted: () => {
          promptNotAccepted = true;
          userMessageCommitted = false;
          useChatStore
            .getState()
            .restoreUnacceptedQueuedMessage(sessionId, queuedMsg);
          sendOptions?.onPromptNotAccepted?.();
        },
        onPromptWithdrawn: (error: unknown) => {
          promptNotAccepted = true;
          userMessageCommitted = false;
          parkWithdrawnQueuedMessage(sessionId, queuedMsg, error);
        },
        sessionSelection: targetLease.target,
        sessionSelectionToken: targetLease.token,
      };
      const sendFn = sendMessageRef.current;

      const finalize = (accepted: boolean | undefined) => {
        if (userMessageCommitted) {
          accepted = true;
        }
        endQueuedAttempt(sessionId, attempt);
        if (inFlightAttemptKeyRef.current === key) {
          inFlightAttemptKeyRef.current = null;
        }
        const activeLease = queueAttemptLeaseBySession.get(sessionId);
        if (activeLease?.recordId === key && activeLease.payload === payload) {
          queueAttemptLeaseBySession.delete(sessionId);
          activeLease.targetLease.release();
        }

        if (promptNotAccepted || isAccountQuotaWaiting(sessionId)) {
          // Quota deferrals consume no rejection budget. The quota timer or an
          // account change publishes the next readiness edge.
          lastAttemptRef.current = null;
          autoRetryRef.current = null;
          if (retryTimerRef.current !== null) {
            clearTimeout(retryTimerRef.current);
            retryTimerRef.current = null;
          }
          if (!isAccountQuotaWaiting(sessionId)) {
            queueMicrotask(() => {
              const head =
                useChatStore.getState().queuedMessageBySession[sessionId]?.[0];
              if (head) tryDrainQueuedMessage(head);
            });
          }
          return;
        }

        const latestQueuedMessage =
          useChatStore.getState().queuedMessageBySession[sessionId]?.[0] ??
          null;
        if (
          getQueuedMessageKey(latestQueuedMessage) !== key ||
          latestQueuedMessage?.payload !== payload ||
          latestQueuedMessage.editing
        ) {
          if (
            latestQueuedMessage?.kind === "transport-ready" &&
            !latestQueuedMessage.editing
          ) {
            queueMicrotask(() => tryDrainQueuedMessage(latestQueuedMessage));
          }
          return;
        }

        if (
          accepted === false &&
          !isQueuedSessionReady(
            useChatStore.getState().getSessionRuntime(sessionId),
          )
        ) {
          // Refused because the session is not ready, which the store now
          // says (the host still runs a turn, `SessionRunActiveError`). Its
          // readiness edge in the store sends the message (LAWS/CHAT.md), so
          // this costs no rejection and arms no timer.
          lastAttemptRef.current = null;
          autoRetryRef.current = null;
          if (retryTimerRef.current !== null) {
            clearTimeout(retryTimerRef.current);
            retryTimerRef.current = null;
          }
          return;
        }

        if (accepted === false) {
          let retryPayload = latestQueuedMessage.payload;
          if (retryPayload.showInComposer === false) {
            retryPayload = {
              ...retryPayload,
              showInComposer: true,
            };
            lastAttemptRef.current = {
              key,
              payload: retryPayload,
              idleCycle: idleCycleRef.current,
            };
            useChatStore
              .getState()
              .updateQueuedMessage(
                sessionId,
                latestQueuedMessage.recordId,
                retryPayload,
              );
          }
          if (autoRetryRef.current?.payload !== retryPayload) {
            autoRetryRef.current = { payload: retryPayload, attempts: 0 };
          }
          const rejections =
            consecutiveRejectionsRef.current?.payload === retryPayload
              ? consecutiveRejectionsRef.current.count + 1
              : 1;
          consecutiveRejectionsRef.current = {
            payload: retryPayload,
            count: rejections,
          };
          if (rejections >= MAX_CONSECUTIVE_REJECTIONS) {
            // Stop automatically. The record stays queued and showInComposer
            // was forced true above, so it is visible and the user can resend.
            autoRetryRef.current = null;
            if (retryTimerRef.current !== null) {
              clearTimeout(retryTimerRef.current);
              retryTimerRef.current = null;
            }
            return;
          }
          const scheduleAutoRetry = () => {
            if (retryTimerRef.current !== null) return;
            const attempts = autoRetryRef.current?.attempts ?? 0;
            const delayMs = Math.min(
              1_000 * 2 ** attempts,
              MAX_AUTO_RETRY_DELAY_MS,
            );
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              const state = useChatStore.getState();
              const runtime = state.getSessionRuntime(sessionId);
              const retryHead = state.queuedMessageBySession[sessionId]?.[0];
              if (
                getQueuedMessageKey(retryHead) !== key ||
                retryHead?.payload !== retryPayload
              ) {
                return;
              }
              if (
                !isQueuedSessionReady(runtime, isPreparationReadyRef.current)
              ) {
                // Readiness can return without a transition this hook
                // observes; keep the retry armed instead of abandoning the
                // record. No dispatch was attempted, so this costs no rejection
                // budget — but it must still back off, or an unready session
                // polls at a flat one second forever.
                lastAttemptRef.current = null;
                if (autoRetryRef.current?.payload === retryPayload) {
                  autoRetryRef.current = {
                    payload: retryPayload,
                    attempts: autoRetryRef.current.attempts + 1,
                  };
                }
                scheduleAutoRetry();
                return;
              }
              if (autoRetryRef.current?.payload === retryPayload) {
                autoRetryRef.current = {
                  payload: retryPayload,
                  attempts: autoRetryRef.current.attempts + 1,
                };
              }
              idleCycleRef.current += 1;
              tryDrainQueuedMessage(retryHead);
            }, delayMs);
          };
          scheduleAutoRetry();
          // The next try is seconds away, and Stop has to reach it as well.
          holdQueuedAttempt(sessionId, {
            recordId: key,
            payload: retryPayload,
          });
          return;
        }

        autoRetryRef.current = null;
        consecutiveRejectionsRef.current = null;
        lastAttemptRef.current = null;
        useChatStore
          .getState()
          .dismissQueuedMessage(sessionId, queuedMsg.recordId);
      };

      let sendResult: boolean | Promise<boolean>;
      try {
        sendResult = sendFn(
          text,
          queuedPersona,
          attachments,
          queuedSendOptions,
        );
      } catch {
        finalize(false);
        return true;
      }

      if (isPromiseLike<boolean>(sendResult)) {
        void sendResult
          .then((accepted) => finalize(accepted))
          .catch(() => finalize(false));
      } else {
        finalize(sendResult);
      }

      return true;
    },
    [sessionId],
  );

  useEffect(() => {
    return useChatStore.subscribe((state, previousState) => {
      const runtime = state.sessionStateById[sessionId];
      const previousRuntime = previousState.sessionStateById[sessionId];
      const currentChatState = runtime?.chatState ?? "idle";
      const prevChatState = previousRuntime?.chatState ?? "idle";
      const isLiveSendBlocked = !isQueuedSessionReady(runtime);
      const wasSendBlocked = !isQueuedSessionReady(previousRuntime);
      const becameIdle =
        currentChatState === "idle" && prevChatState !== "idle";
      const becameReadyWhileIdle =
        currentChatState === "idle" && wasSendBlocked && !isLiveSendBlocked;
      const queuedMessage = state.queuedMessageBySession[sessionId]?.[0];
      const previousQueuedMessage =
        previousState.queuedMessageBySession[sessionId]?.[0];
      const becameTransportReady =
        queuedMessage?.kind === "transport-ready" &&
        previousQueuedMessage?.kind === "deferred" &&
        previousQueuedMessage.recordId === queuedMessage.recordId;
      const becameReadyAfterRestore =
        queuedMessage?.kind === "transport-ready" &&
        !queuedMessage.restored &&
        previousQueuedMessage?.recordId === queuedMessage.recordId &&
        previousQueuedMessage.restored === true;
      const editedCurrentRecord =
        queuedMessage?.kind === "transport-ready" &&
        previousQueuedMessage?.recordId === queuedMessage.recordId &&
        previousQueuedMessage.payload !== queuedMessage.payload &&
        previousQueuedMessage.editing === true &&
        !queuedMessage.editing;
      const advancedToNextRecord =
        queuedMessage?.recordId !== previousQueuedMessage?.recordId &&
        previousQueuedMessage !== undefined;
      const advancedAfterDismiss =
        advancedToNextRecord &&
        previousQueuedMessage?.recordId === dismissedRecordIdRef.current;
      if (advancedAfterDismiss) {
        dismissedRecordIdRef.current = null;
      }

      if (editedCurrentRecord || advancedToNextRecord) {
        // A user edit or a new head is a materially different send, so the
        // rejection budget resets here. Readiness edges below reset it only
        // when no attempt of this queue caused them.
        autoRetryRef.current = null;
        consecutiveRejectionsRef.current = null;
        if (retryTimerRef.current !== null) {
          clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
      }

      if (becameIdle || becameReadyWhileIdle) {
        autoRetryRef.current = null;
        if (retryTimerRef.current !== null) {
          clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        if (
          inFlightAttemptKeyRef.current === null &&
          !queueAttemptLeaseBySession.has(sessionId)
        ) {
          // The session became ready by itself (a run ended), not as the
          // fallout of this queue's own failed attempt: LAWS/CHAT.md has the
          // queue resume with its first message, so the budget starts over.
          consecutiveRejectionsRef.current = null;
        }
        idleCycleRef.current += 1;
        suppressNextRenderIdleCycleRef.current = true;
      }

      if (
        !becameIdle &&
        !becameReadyWhileIdle &&
        !becameTransportReady &&
        !becameReadyAfterRestore &&
        !editedCurrentRecord &&
        !advancedToNextRecord
      ) {
        return;
      }

      if (advancedAfterDismiss) {
        return;
      }

      if (currentChatState !== "idle" || isLiveSendBlocked) {
        return;
      }

      tryDrainQueuedMessage(queuedMessage);
    });
  }, [sessionId, tryDrainQueuedMessage]);

  useEffect(() => {
    return () => {
      dispatchReleaseUnsubscribeRef.current?.();
      dispatchReleaseUnsubscribeRef.current = null;
      dispatchReleasePayloadRef.current = null;
      if (retryTimerRef.current !== null) {
        clearTimeout(retryTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (dispatchReleasePayloadRef.current !== queuedRecord?.payload) {
      dispatchReleaseUnsubscribeRef.current?.();
      dispatchReleaseUnsubscribeRef.current = null;
      dispatchReleasePayloadRef.current = null;
    }
    if (queuedMessageKey !== lastAttemptRef.current?.key) {
      lastAttemptRef.current = null;
      autoRetryRef.current = null;
      consecutiveRejectionsRef.current = null;
      if (retryTimerRef.current !== null) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    }
  }, [queuedMessageKey, queuedRecord]);

  useEffect(() => {
    return useChatSessionStore.subscribe((state, previousState) => {
      const currentSession = state.getSession(sessionId);
      if (!currentSession) {
        dispatchReleaseUnsubscribeRef.current?.();
        dispatchReleaseUnsubscribeRef.current = null;
        dispatchReleasePayloadRef.current = null;
        return;
      }
      const currentHead =
        useChatStore.getState().queuedMessageBySession[sessionId]?.[0];
      if (
        becameQueuedMessageTargetAttemptable(
          currentHead,
          currentHead,
          currentSession,
          previousState.sessions.find((session) => session.id === sessionId),
        )
      ) {
        tryDrainQueuedMessage(currentHead);
      }
    });
  }, [sessionId, tryDrainQueuedMessage]);

  useEffect(() => {
    if (chatState === "idle" && previousChatStateRef.current !== "idle") {
      if (suppressNextRenderIdleCycleRef.current) {
        suppressNextRenderIdleCycleRef.current = false;
      } else {
        idleCycleRef.current += 1;
      }
    }
    previousChatStateRef.current = chatState;
  }, [chatState]);

  useEffect(() => {
    if (chatState !== "idle" || isSendBlocked || readOnly) {
      return;
    }

    tryDrainQueuedMessage(queuedRecord);
  }, [chatState, isSendBlocked, queuedRecord, readOnly, tryDrainQueuedMessage]);

  // A chat that is still being created or set up sends its first message by
  // itself as soon as it is ready, so Stop has to reach that message already.
  // Agent Builder is left out: the draft it makes for a message can fail, and
  // the message then waits for the operator.
  const isHeadWaitingForChat = useChatSessionStore((state) => {
    const session = state.getSession(sessionId);
    return (
      !readOnly &&
      !isSendBlocked &&
      isSentWhenReady(queuedRecord) &&
      session !== undefined &&
      session.creationState !== "failed" &&
      (session.creationState === "pending" || !isPreparationReady) &&
      session.intent !== "build-agent" &&
      isAgentBuilderQueuePreparationReady(queuedRecord, session)
    );
  });
  useEffect(() => {
    if (!queuedRecord || !isHeadWaitingForChat) return;
    const attempt = holdQueuedAttempt(sessionId, queuedRecord);
    return () => {
      if (!attempt.underWay) endQueuedAttempt(sessionId, attempt);
    };
  }, [isHeadWaitingForChat, queuedRecord, sessionId]);

  const enqueue = useCallback(
    (
      text: string,
      personaId?: string | null,
      attachments?: ChatAttachmentDraft[],
      sendOptions?: ChatSendOptions,
      personaName?: string,
      _legacyExecutionTarget?: SessionExecutionTarget,
    ) => {
      if (readOnly) {
        return false;
      }
      return useChatStore.getState().enqueueTransportReadyMessage(
        sessionId,
        admitComposerQueuedMessage({
          text,
          personaId,
          personaName,
          attachments,
          sendOptions,
        }),
      );
    },
    [readOnly, sessionId],
  );

  const dismiss = useCallback(
    (recordId?: string) => {
      const targetId = recordId ?? queuedRecord?.recordId;
      if (targetId) {
        dismissedRecordIdRef.current = targetId;
        useChatStore.getState().dismissQueuedMessage(sessionId, targetId);
      }
    },
    [queuedRecord, sessionId],
  );

  const update = useCallback(
    (recordId: string, payload: QueuedMessageRecord["payload"]) =>
      useChatStore.getState().updateQueuedMessage(sessionId, recordId, payload),
    [sessionId],
  );

  const beginEditing = useCallback(
    (recordId: string) =>
      useChatStore
        .getState()
        .setQueuedMessageEditing(sessionId, recordId, true),
    [sessionId],
  );

  const cancelEditing = useCallback(
    (recordId: string) =>
      useChatStore
        .getState()
        .setQueuedMessageEditing(sessionId, recordId, false),
    [sessionId],
  );

  const stoppedMessages = useChatStore(
    (s) => s.stoppedMessagesBySession[sessionId] ?? NO_STOPPED_MESSAGES,
  );
  const stopped = useMemo(
    (): StoppedMessages => ({
      messages: stoppedMessages,
      resend: (recordId) =>
        useChatStore.getState().resendStoppedMessage(sessionId, recordId),
      remove: (recordId) =>
        useChatStore.getState().removeStoppedMessage(sessionId, recordId),
    }),
    [sessionId, stoppedMessages],
  );

  return {
    queuedMessage,
    queuedRecord,
    queuedRecords,
    stopped,
    enqueue,
    dismiss,
    update,
    beginEditing,
    cancelEditing,
  } as const;
}
