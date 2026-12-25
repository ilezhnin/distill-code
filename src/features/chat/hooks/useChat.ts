import { useCallback, useLayoutEffect, useRef } from "react";
import { pauseStoppedAutomationTurn } from "@/features/chat-automation/pauseStoppedAutomationTurn";
import { isSessionRuntimeSettled, useChatStore } from "../stores/chatStore";
import { useChatSessionStore } from "../stores/chatSessionStore";
import { useQueuedAttemptStore } from "../stores/queuedAttemptStore";
import { clearReplayBuffer } from "./replayBuffer";
import {
  type ChatAttachmentDraft,
  type Message,
  createSystemNotificationMessage,
} from "@/shared/types/messages";
import type { ChatState, TokenState } from "@/shared/types/chat";
import { INITIAL_SESSION_CHAT_RUNTIME } from "@/shared/types/chat";
import {
  acpSendMessage,
  acpCancelSession,
  acpLoadSession,
} from "@/shared/api/acp";
import { resetPersonaHandoff } from "@/shared/api/acpPersonaHandoff";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import {
  dispatchPrompt,
  registerAssistantCancellationTarget,
  resolveAssistantCancellation,
} from "../lib/sendCore";
import { logSessionId, perfLog } from "@/shared/lib/perfLog";
import { settleAbandonedToolCalls } from "../lib/messageCompletion";
import { replaceMessagesFromSessionReplay } from "../lib/sessionReplayReplacement";
import { i18n } from "@/shared/i18n";
import type { ChatSendOptions } from "../types";
import { formatAcpErrorMessage } from "@/shared/api/acpErrors";
import { steerPromptInSession } from "../lib/steerCore";
import { getSessionPromptOwner } from "../lib/sessionPromptOwnership";
import { stopPreparingMessage } from "../lib/stopPreparingMessage";
import {
  clearBufferedStreamingUpdatesForSession,
  flushBufferedStreamingUpdatesForSession,
} from "../acp/liveStreamingUpdates";
import { useWorkspaceRepository } from "@/features/workspaces/workspaceRepository";
import { DEFAULT_HARNESS_ID } from "@/features/providers/curatedProviders";
import { accountQuotaWaitData } from "../lib/accountQuotaWait";
import { QueuedMessageAlreadyAcceptedError } from "../lib/preCommitSendRejection";
import { logRendererEvent } from "@/shared/api/rendererLog";

// Compaction is requested by sending this text as a prompt.
const MANUAL_COMPACT_TRIGGER = "/compact";
// A press this soon after a turn or a preparation ended was meant for what
// ended: a second press, or one already on its way when the turn finished.
const LATE_STOP_PRESS_MS = 500;
const EMPTY_MESSAGES: Message[] = [];
const cancellationOwnerBySession = new Map<string, symbol>();
const cancellationPromiseBySession = new Map<string, Promise<boolean>>();
type CompactConversationResult =
  | "completed"
  | "completed-with-refresh-warning"
  | "failed"
  | "skipped";
type EnsurePrepared = (
  personaId?: string,
  sessionSelection?: ChatSendOptions["sessionSelection"],
  sessionSelectionToken?: ChatSendOptions["sessionSelectionToken"],
) => Promise<boolean | undefined>;

function createCompactionConfirmationMessage() {
  return createSystemNotificationMessage(
    i18n.t("chat:notifications.compactionComplete"),
    "compaction",
  );
}

async function ensurePreparedForPrompt(
  ensurePrepared: EnsurePrepared | undefined,
  personaId?: string,
  sessionSelection?: ChatSendOptions["sessionSelection"],
  sessionSelectionToken?: ChatSendOptions["sessionSelectionToken"],
) {
  const prepared = sessionSelection
    ? await ensurePrepared?.(personaId, sessionSelection, sessionSelectionToken)
    : await ensurePrepared?.(personaId);
  if (prepared === false) {
    throw new Error(i18n.t("chat:errors.sessionPreparationSuperseded"));
  }
}

function markMessageStopped(sessionId: string, messageId: string) {
  useChatStore.getState().updateMessage(sessionId, messageId, (message) => {
    if (
      message.metadata?.completionStatus === "completed" ||
      message.metadata?.completionStatus === "error" ||
      message.metadata?.completionStatus === "stopped"
    ) {
      return message;
    }

    return {
      ...settleAbandonedToolCalls(message),
      metadata: {
        ...message.metadata,
        completionStatus: "stopped",
      },
    };
  });
}

/**
 * Hook for managing a chat session -- sending messages, handling streaming,
 * and managing chat lifecycle.
 */
export function useChat(
  sessionId: string,
  providerOverride?: string,
  systemPromptOverride?: string,
  personaInfo?: { id: string; name: string },
  options?: {
    onMessageAccepted?: (
      sessionId: string,
      text: string,
    ) => boolean | undefined;
    ensurePrepared?: EnsurePrepared;
  },
) {
  const abortRef = useRef<AbortController | null>(null);
  const workspaceRepository = useWorkspaceRepository();

  const messages = useChatStore(
    (s) => s.messagesBySession[sessionId] ?? EMPTY_MESSAGES,
  );
  const runtime = useChatStore(
    (s) => s.sessionStateById[sessionId] ?? INITIAL_SESSION_CHAT_RUNTIME,
  );
  const setActiveSession = useChatStore((s) => s.setActiveSession);
  const addMessage = useChatStore((s) => s.addMessage);
  const clearMessages = useChatStore((s) => s.clearMessages);
  const setChatState = useChatStore((s) => s.setChatState);
  const setError = useChatStore((s) => s.setError);
  const setStreamingMessageId = useChatStore((s) => s.setStreamingMessageId);
  const setPendingAssistantProvider = useChatStore(
    (s) => s.setPendingAssistantProvider,
  );
  const clearDraft = useChatStore((s) => s.clearDraft);
  const setSessionLoading = useChatStore((s) => s.setSessionLoading);

  const { chatState, tokenState, error, streamingMessageId } = runtime;
  const isStreaming = chatState === "streaming" || streamingMessageId !== null;

  const resolvePersonaInfo = useCallback(
    (overridePersonaId?: string | null, overridePersonaName?: string) => {
      if (overridePersonaId === null) {
        return undefined;
      }
      if (overridePersonaId) {
        // Read the latest persona snapshot at call time so override lookups
        // still work even if the agent store changed after this hook rendered.
        const personaName =
          overridePersonaName ??
          useAgentStore.getState().getPersonaById(overridePersonaId)
            ?.displayName ??
          overridePersonaId;
        return { id: overridePersonaId, name: personaName };
      }

      return personaInfo;
    },
    [personaInfo],
  );

  const sendMessage = useCallback(
    async (
      text: string,
      overridePersona?: { id: string | null; name?: string },
      attachments?: ChatAttachmentDraft[],
      sendOptions?: ChatSendOptions,
    ) => {
      const sid = logSessionId(sessionId);
      const hasAttachments = (attachments?.length ?? 0) > 0;
      const hasAssistantPrompt = Boolean(sendOptions?.assistantPrompt?.trim());
      const currentChatState = useChatStore
        .getState()
        .getSessionRuntime(sessionId).chatState;
      const isRunCancellationPending = useChatStore
        .getState()
        .getSessionRuntime(sessionId).isRunCancellationPending;
      if (
        (!text.trim() && !hasAttachments && !hasAssistantPrompt) ||
        isRunCancellationPending ||
        currentChatState === "streaming" ||
        currentChatState === "thinking" ||
        currentChatState === "compacting"
      )
        return false;
      perfLog(
        `[perf:send] ${sid} useChat.sendMessage start (textLen=${text.length}, attachments=${attachments?.length ?? 0})`,
      );

      const effectivePersonaInfo = resolvePersonaInfo(
        overridePersona?.id,
        overridePersona?.name,
      );
      const agent = useAgentStore.getState().getActiveAgent();
      const providerId =
        providerOverride ?? agent?.provider ?? DEFAULT_HARNESS_ID;
      const systemPrompt =
        sendOptions?.executionSystemPrompt ??
        systemPromptOverride ??
        agent?.systemPrompt;

      // Ensure active session
      setActiveSession(sessionId);

      const abort = new AbortController();
      abortRef.current = abort;

      let accepted = false;
      let userMessageCommitted = false;
      const acceptedPromise = new Promise<boolean>((resolve) => {
        void dispatchPrompt(sessionId, text, {
          persona: effectivePersonaInfo,
          attachments,
          assistantPrompt: sendOptions?.assistantPrompt,
          displayText: sendOptions?.displayText,
          chips: sendOptions?.chips,
          userMessageMetadata: sendOptions?.userMessageMetadata,
          acpPromptMetadata: sendOptions?.acpPromptMetadata,
          commandOrigin: sendOptions?.commandOrigin,
          nativeCommand: sendOptions?.nativeCommand,
          executorRequestKey: sendOptions?.executorRequestKey,
          providerId,
          systemPrompt,
          beforeUserMessageCommitted: sendOptions?.beforeUserMessageCommitted,
          onPromptWithdrawn: sendOptions?.onPromptWithdrawn
            ? (error) => {
                userMessageCommitted = false;
                sendOptions.onPromptWithdrawn?.(error);
              }
            : undefined,
          signal: abort.signal,
          prepare: () =>
            ensurePreparedForPrompt(
              options?.ensurePrepared,
              effectivePersonaInfo?.id,
              sendOptions?.sessionSelection,
              sendOptions?.sessionSelectionToken,
            ),
          onUserMessageCommitted: () => {
            userMessageCommitted = true;
            sendOptions?.onUserMessageCommitted?.();
            const shouldClearDraft =
              options?.onMessageAccepted?.(sessionId, text) !== false;
            if (shouldClearDraft) {
              clearDraft(sessionId);
            }
          },
          onPromptDispatched: () => {
            accepted = true;
            // Queue ownership ends once preparation succeeds and the ACP
            // prompt invocation starts. Later run failure cannot retry a turn
            // that has already crossed the transport boundary.
            resolve(true);
          },
        })
          .catch((error) => {
            if (error instanceof QueuedMessageAlreadyAcceptedError) {
              // The session already holds this message: the queue lets its
              // stale copy go instead of sending it a second time.
              void logRendererEvent(
                "info",
                `[queue] session ${sessionId} already holds the message for ${error.requestKey}; letting go of the stale copy`,
              );
              if (!accepted) resolve(true);
              return;
            }
            if (accountQuotaWaitData(error)?.promptNotAccepted === true) {
              if (userMessageCommitted) sendOptions?.onPromptNotAccepted?.();
              userMessageCommitted = false;
              if (!accepted) resolve(false);
              return;
            }
            // dispatchPrompt records the failure in the chat stores. A failure
            // before commitment is a rejection; a later run failure does not
            // make the already-committed user turn retryable.
            if (!accepted) {
              resolve(userMessageCommitted);
            }
          })
          .finally(() => {
            if (abortRef.current === abort) {
              abortRef.current = null;
            }
          });
      });
      return acceptedPromise;
    },
    [
      sessionId,
      setActiveSession,
      clearDraft,
      providerOverride,
      systemPromptOverride,
      resolvePersonaInfo,
      options,
    ],
  );

  const steerMessage = useCallback(
    async (
      text: string,
      attachments?: ChatAttachmentDraft[],
      sendOptions?: ChatSendOptions,
      options?: { queueIfUnavailable?: boolean },
    ) => {
      return steerPromptInSession(
        sessionId,
        text,
        attachments,
        sendOptions,
        options,
      );
    },
    [sessionId],
  );

  // When what Stop was last offered for ended: a turn this view showed, or a
  // preparation it stopped. The next message may be in preparation right after.
  const stopTargetEndedAtRef = useRef(Number.NEGATIVE_INFINITY);
  const isTurnShown = chatState !== "idle";
  useLayoutEffect(() => {
    if (!isTurnShown) return;
    return () => {
      stopTargetEndedAtRef.current = Date.now();
    };
  }, [isTurnShown]);

  const stopGeneration = useCallback(() => {
    const chatStore = useChatStore.getState();
    const runtime = chatStore.getSessionRuntime(sessionId);
    const pendingCancellation = cancellationPromiseBySession.get(sessionId);
    if (runtime.isRunCancellationPending && pendingCancellation) {
      return pendingCancellation;
    }

    // No turn runs and a queued message is being prepared: that message is what
    // Stop ends. Nothing of it was written, so the host has nothing to cancel.
    if (
      isSessionRuntimeSettled(runtime) &&
      useQueuedAttemptStore.getState().attemptBySession[sessionId]
    ) {
      if (
        Date.now() - stopTargetEndedAtRef.current < LATE_STOP_PRESS_MS ||
        !stopPreparingMessage(sessionId)
      ) {
        return Promise.resolve(false);
      }
      stopTargetEndedAtRef.current = Date.now();
      return Promise.resolve(true);
    }

    pauseStoppedAutomationTurn(sessionId);
    abortRef.current?.abort();
    const activeStreamingMessageId = runtime.streamingMessageId;
    // Nothing but a prompt of this window settles a pending stop (its send
    // releases the prompt and settles the run). A reply this window does not
    // drive — a turn the host started for a steer that found the session
    // idle, or one still running when the chat was loaded — has no such
    // prompt, so the stop must settle itself or the chat refuses every send.
    const shouldClearPendingAfterCancel =
      runtime.activeRunId === null &&
      (runtime.chatState === "thinking" ||
        getSessionPromptOwner(sessionId) === null);
    const cancellationOwner = Symbol(sessionId);
    cancellationOwnerBySession.set(sessionId, cancellationOwner);
    const ownsCancellation = () =>
      cancellationOwnerBySession.get(sessionId) === cancellationOwner;
    const ownsPendingCancellation = () =>
      ownsCancellation() &&
      useChatStore.getState().getSessionRuntime(sessionId)
        .isRunCancellationPending;
    const clearPendingIfNoActiveRun = () => {
      if (!ownsPendingCancellation()) return;
      const latestStore = useChatStore.getState();
      const latestRuntime = latestStore.getSessionRuntime(sessionId);
      if (
        latestRuntime.isRunCancellationPending &&
        latestRuntime.activeRunId === null
      ) {
        latestStore.settleActiveRun(sessionId);
      }
    };

    chatStore.setRunCancellationPending(sessionId, true);
    const cancelledPromptOwner = activeStreamingMessageId
      ? registerAssistantCancellationTarget(sessionId, activeStreamingMessageId)
      : null;
    flushBufferedStreamingUpdatesForSession(sessionId, { flushSubtitle: true });
    setChatState(sessionId, "idle");
    setPendingAssistantProvider(sessionId, null);
    // Cancel the backend ACP session to stop orphaned streaming/tool events. We
    // send cancellation even while still "thinking" before ACP has created a
    // visible assistant message; that is exactly when users need interruption
    // most for long-running tool calls.
    const cancellation = acpCancelSession(sessionId)
      .then((wasCancelled) => {
        if (!ownsCancellation()) return wasCancelled;
        if (activeStreamingMessageId) {
          if (wasCancelled) {
            markMessageStopped(sessionId, activeStreamingMessageId);
          }
          resolveAssistantCancellation(cancelledPromptOwner, wasCancelled);
        }
        if (
          ownsPendingCancellation() &&
          (!wasCancelled || shouldClearPendingAfterCancel)
        ) {
          clearPendingIfNoActiveRun();
        }
        return wasCancelled;
      })
      .catch((err) => {
        if (!ownsCancellation()) return false;
        if (activeStreamingMessageId) {
          resolveAssistantCancellation(cancelledPromptOwner, false);
        }
        if (!ownsPendingCancellation()) return false;
        const errorMessage = formatAcpErrorMessage(err);
        const latestStore = useChatStore.getState();
        latestStore.addMessage(
          sessionId,
          createSystemNotificationMessage(errorMessage, "error"),
        );
        latestStore.setError(sessionId, errorMessage);
        clearPendingIfNoActiveRun();
        return false;
      })
      .finally(() => {
        if (cancellationOwnerBySession.get(sessionId) === cancellationOwner) {
          cancellationOwnerBySession.delete(sessionId);
          cancellationPromiseBySession.delete(sessionId);
        }
      });

    cancellationPromiseBySession.set(sessionId, cancellation);
    return cancellation;
  }, [setChatState, setPendingAssistantProvider, sessionId]);

  const clearChat = useCallback(() => {
    abortRef.current?.abort();
    clearBufferedStreamingUpdatesForSession(sessionId);
    clearMessages(sessionId);
    resetPersonaHandoff(sessionId);
    useChatStore.getState().setRunCancellationPending(sessionId, false);
    setChatState(sessionId, "idle");
    useChatStore.getState().setActiveRunId(sessionId, null);
    setPendingAssistantProvider(sessionId, null);
  }, [sessionId, clearMessages, setChatState, setPendingAssistantProvider]);

  const getWorkingDir = useCallback(() => {
    const sessionStore = useChatSessionStore.getState();
    return workspaceRepository.chatWorkspaces(
      sessionStore.getSession(sessionId),
      {
        activePath: sessionStore.activeWorkspaceBySession[sessionId]?.path,
      },
    ).primary?.path;
  }, [sessionId, workspaceRepository]);

  const compactConversation = useCallback(
    async (
      overridePersona?: { id: string | null; name?: string },
      dispatch?: Pick<
        ChatSendOptions,
        "sessionSelection" | "sessionSelectionToken"
      >,
    ) => {
      const currentRuntime = useChatStore
        .getState()
        .getSessionRuntime(sessionId);
      if (
        currentRuntime.chatState !== "idle" ||
        currentRuntime.activeRunId !== null ||
        currentRuntime.isRunCancellationPending
      ) {
        return "skipped" as CompactConversationResult;
      }

      const effectivePersonaInfo = resolvePersonaInfo(
        overridePersona?.id,
        overridePersona?.name,
      );

      flushBufferedStreamingUpdatesForSession(sessionId, {
        flushSubtitle: true,
      });
      setActiveSession(sessionId);
      setChatState(sessionId, "compacting");
      setStreamingMessageId(sessionId, null);
      setError(sessionId, null);

      try {
        await ensurePreparedForPrompt(
          options?.ensurePrepared,
          effectivePersonaInfo?.id,
          dispatch?.sessionSelection,
          dispatch?.sessionSelectionToken,
        );
      } catch (err) {
        const errorMessage = formatAcpErrorMessage(err);
        addMessage(
          sessionId,
          createSystemNotificationMessage(errorMessage, "error"),
        );
        setError(sessionId, errorMessage);
        setChatState(sessionId, "idle");
        return "failed" as CompactConversationResult;
      }

      setSessionLoading(sessionId, true);
      clearReplayBuffer(sessionId);

      let compactionCommitted = false;
      try {
        const sendOptions = effectivePersonaInfo?.id
          ? { personaId: effectivePersonaInfo.id }
          : undefined;
        await acpSendMessage(sessionId, MANUAL_COMPACT_TRIGGER, sendOptions);
        compactionCommitted = true;

        // Command responses are streamed via prompt notifications, but the ACP
        // layer does not currently forward history replacement events. Drop those
        // transient chunks and refresh the session from replay instead.
        clearBufferedStreamingUpdatesForSession(sessionId);
        clearReplayBuffer(sessionId);
        const workingDir = getWorkingDir();
        await acpLoadSession(sessionId, workingDir ?? undefined);

        setSessionLoading(sessionId, false);

        const replayResult = replaceMessagesFromSessionReplay(sessionId, {
          historyExpectation: "nonempty",
          trailingMessages: [createCompactionConfirmationMessage()],
        });
        if (replayResult.status === "invalid") {
          const errorMessage = i18n.t(
            "chat:notifications.compactionReplayIncomplete",
          );
          addMessage(
            sessionId,
            createSystemNotificationMessage(errorMessage, "error"),
          );
          return "completed-with-refresh-warning" as CompactConversationResult;
        }
        return "completed" as CompactConversationResult;
      } catch (err) {
        clearReplayBuffer(sessionId);
        setSessionLoading(sessionId, false);

        if (compactionCommitted) {
          const errorMessage = i18n.t(
            "chat:notifications.compactionReplayIncomplete",
          );
          addMessage(
            sessionId,
            createSystemNotificationMessage(errorMessage, "error"),
          );
          return "completed-with-refresh-warning" as CompactConversationResult;
        }

        const errorMessage = formatAcpErrorMessage(err);
        addMessage(
          sessionId,
          createSystemNotificationMessage(errorMessage, "error"),
        );
        setError(sessionId, errorMessage);
        return "failed" as CompactConversationResult;
      } finally {
        clearBufferedStreamingUpdatesForSession(sessionId);
        setChatState(sessionId, "idle");
        setPendingAssistantProvider(sessionId, null);
        setSessionLoading(sessionId, false);
      }
    },
    [
      getWorkingDir,
      options,
      resolvePersonaInfo,
      sessionId,
      setActiveSession,
      setChatState,
      setStreamingMessageId,
      setError,
      addMessage,
      setSessionLoading,
      setPendingAssistantProvider,
    ],
  );

  const stopStreaming = stopGeneration;

  return {
    messages,
    chatState: chatState as ChatState,
    tokenState: tokenState as TokenState,
    error,
    streamingMessageId,
    activeRunId: runtime.activeRunId,
    isRunCancellationPending: runtime.isRunCancellationPending,
    sendMessage,
    steerMessage,
    stopGeneration,
    stopStreaming,
    clearChat,
    compactConversation,
    isStreaming,
  };
}
