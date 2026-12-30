import { automationTurn } from "@/features/chat-automation/automationProtocol";
import { automationCopy } from "@/features/chat-automation/automationCopy";
import {
  type AutomationCommandOrigin,
  automationCommand,
  loadAutomationHandler,
} from "@/features/chat-automation/commands";
import {
  getChatGoal,
  useChatGoalStore,
} from "@/features/chat-automation/goalStore";
import {
  assertGoalDispatch,
  beginGoalTurn,
  prepareGoalDispatch,
  rollbackGoalTurn,
  settleGoalTurn,
} from "@/features/chat-automation/goalRuntime";
import {
  assertLoopDispatch,
  beginLoopTurn,
  prepareLoopDispatch,
  resolveLoopSkill,
  rollbackLoopTurn,
  settleLoopTurn,
} from "@/features/chat-automation/loopRuntime";
import { getChatLoop } from "@/features/chat-automation/loopStore";
import {
  PreCommitSendRejectedError,
  QueuedMessageStoppedError,
} from "@/features/chat/lib/preCommitSendRejection";
import {
  holdForRefusingHostRun,
  isHostRunActiveRefusal,
  SessionRunActiveError,
  sessionRunSignalMark,
} from "@/features/chat/lib/hostRunAdoption";
import { prepareChatExecutorDispatch } from "./chatExecutorDispatch";
import { chatWorkClass } from "./chatExecutorSuggestion";
import { dispatchOwnedTaskInChat } from "./ownedTaskDispatch";
import { isWaveStepSession, queueLimitContinuation } from "./limitContinuation";
import { queueSpareAccountContinuation } from "./spareAccountContinuation";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import {
  appendAttachmentPaths,
  buildAcpImages,
  buildMessageAttachments,
} from "@/features/chat/lib/attachments";
import {
  getSessionTitleFromDraft,
  isDefaultChatTitle,
} from "@/features/chat/lib/sessionTitle";
import {
  appendUltracodeKeyword,
  supportsUltracode,
} from "@/features/chat/lib/effectiveReasoningEffort";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { queuedAttemptStopSignal } from "@/features/chat/stores/queuedAttemptStore";
import {
  clearBufferedStreamingUpdatesForSession,
  clearLiveSubtitleUpdate,
  flushBufferedStreamingUpdatesForSession,
  releaseStreamingMessageOwner,
} from "@/features/chat/acp/liveStreamingUpdates";
import {
  isConductorSession,
  isLegacyOrchestratorShellSession,
  useConductorGraphStore,
} from "@/features/conductor/conductorGraphStore";
import { syncConductorDisplayNameFromTitle } from "@/features/conductor/syncConductorDisplayName";
import { composeConductorSystemPrompt } from "@/features/conductor/wavePrompts";
import { acpPrepareSessionAccount, acpSendMessage } from "@/shared/api/acp";
import {
  formatAcpErrorMessage,
  isPromptWithdrawnError,
} from "@/shared/api/acpErrors";
import {
  claimSessionPrompt,
  getSessionPromptOwner,
  ownsSessionPrompt,
  releaseSessionPrompt,
} from "@/features/chat/lib/sessionPromptOwnership";
import {
  harnessRejectedModelNotice,
  isHarnessRejectedModelError,
  recoverSessionFromRejectedModel,
} from "@/features/chat/lib/rejectedModelRecovery";
import { logSessionId, perfLog } from "@/shared/lib/perfLog";
import { completeAssistantMessage } from "@/features/chat/lib/messageCompletion";
import {
  type ChatAttachmentDraft,
  type MessageMetadata,
  type MessageChip,
  createSystemNotificationMessage,
  createUserMessage,
} from "@/shared/types/messages";
import { DEFAULT_HARNESS_ID } from "@/features/providers/curatedProviders";
import {
  accountQuotaWaitData,
  deferForAccountQuota,
  providerWaitReason,
} from "@/features/chat/lib/accountQuotaWait";

/** Persona recorded on the user message and forwarded to the ACP send. */
export interface SendCorePersona {
  id: string;
  name?: string;
}

export interface SendCoreOptions {
  ownedTaskBindingId?: string;
  executorRequestKey?: string;
  persona?: SendCorePersona;
  /** Attachment drafts included with the foreground prompt. */
  attachments?: ChatAttachmentDraft[];
  /** Assistant-audience prompt (skills/builder) merged ahead of the user text. */
  assistantPrompt?: string;
  /** Text shown in the transcript when it differs from the prompt sent. */
  displayText?: string;
  /** User-visible chips stored on the user message's metadata. */
  chips?: MessageChip[];
  /** Extra renderer-only metadata to stamp on the local user message. */
  userMessageMetadata?: Partial<MessageMetadata>;
  /** Extra metadata persisted through ACP under `_meta`. */
  acpPromptMetadata?: Record<string, unknown>;
  /** The operator's origin that lets /goal and /loop run; see ChatSendOptions. */
  commandOrigin?: AutomationCommandOrigin;
  /** Harness-native ACP slash command resolved at composer submit time. */
  nativeCommand?: { name: string; providerId: string };
  /** Pending-assistant provider; defaults to the active agent's provider. */
  providerId?: string;
  /**
   * Fire-and-forget background send used by flockctl; keeps prompt whitespace
   * intact and skips foreground dispatch perf logs.
   */
  background?: boolean;
  /**
   * System prompt forwarded verbatim to the ACP send. The caller owns fallback
   * policy; useChat falls back to the active agent's prompt before dispatching.
   */
  systemPrompt?: string;
  /**
   * Runs between the "thinking" and "streaming" transitions; a throw routes
   * through the shared error path.
   */
  prepare?: () => void | Promise<void>;
  signal?: AbortSignal;
  /** Fires immediately before the user message is committed to local stores. */
  beforeUserMessageCommitted?: () => void;
  /**
   * Fires synchronously after the user message and title patch are committed
   * to the stores, before any awaits.
   */
  onUserMessageCommitted?: () => void;
  /** Fires once preparation succeeds and the ACP prompt invocation starts. */
  onPromptDispatched?: () => void;
  /**
   * The host withdrew the committed prompt from its session's history; the
   * caller puts it back first in its queue, so the transcript gives the
   * message up instead of showing it twice. Runs before the session returns
   * to idle, so no queue sends the next message ahead of it.
   */
  onPromptWithdrawn?: (error: unknown) => void;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return;
  }

  throw new DOMException("The operation was aborted.", "AbortError");
}

/**
 * Wait for `work` until the message it prepares is stopped, then let go of it
 * and drop its answer. Only for work that leaves nothing to undo or to wait
 * out: the next message of the chat starts its own.
 */
function untilStopped<T>(
  work: Promise<T>,
  stopped: AbortSignal | undefined,
): Promise<T> {
  if (!stopped) return work;
  return new Promise<T>((resolve, reject) => {
    const letGo = () => reject(new QueuedMessageStoppedError());
    stopped.addEventListener("abort", letGo, { once: true });
    void work
      .then(resolve, reject)
      .finally(() => stopped.removeEventListener("abort", letGo));
  });
}

type AssistantPromptOutcome = "completed" | "error";

interface AssistantCancellationRace {
  sessionId: string;
  messageId: string;
  cancellationResult?: boolean;
  promptOutcome?: AssistantPromptOutcome;
}

const assistantCancellationRaces = new Map<symbol, AssistantCancellationRace>();

function completeAssistantMessageById(
  sessionId: string,
  messageId: string | null,
): void {
  if (!messageId) return;
  useChatStore
    .getState()
    .updateMessage(sessionId, messageId, completeAssistantMessage);
}

function markAssistantMessageErrored(
  sessionId: string,
  messageId: string,
): void {
  useChatStore.getState().updateMessage(sessionId, messageId, (message) => ({
    ...message,
    metadata: { ...message.metadata, completionStatus: "error" },
  }));
}

function finalizeAssistantCancellationRace(promptOwner: symbol): void {
  const race = assistantCancellationRaces.get(promptOwner);
  if (!race || race.cancellationResult === undefined) return;
  if (race.cancellationResult) {
    assistantCancellationRaces.delete(promptOwner);
    return;
  }
  if (!race.promptOutcome) return;

  if (race.promptOutcome === "completed") {
    completeAssistantMessageById(race.sessionId, race.messageId);
  } else {
    markAssistantMessageErrored(race.sessionId, race.messageId);
  }
  assistantCancellationRaces.delete(promptOwner);
}

export function registerAssistantCancellationTarget(
  sessionId: string,
  messageId: string,
): symbol | null {
  const promptOwner = getSessionPromptOwner(sessionId);
  if (!promptOwner) return null;
  assistantCancellationRaces.set(promptOwner, { sessionId, messageId });
  return promptOwner;
}

function recordAssistantPromptOutcome(
  promptOwner: symbol,
  outcome: AssistantPromptOutcome,
): void {
  const race = assistantCancellationRaces.get(promptOwner);
  if (!race) return;
  race.promptOutcome = outcome;
  finalizeAssistantCancellationRace(promptOwner);
}

export function resolveAssistantCancellation(
  promptOwner: symbol | null,
  cancelled: boolean,
): void {
  if (!promptOwner) return;
  const race = assistantCancellationRaces.get(promptOwner);
  if (!race) return;
  race.cancellationResult = cancelled;
  finalizeAssistantCancellationRace(promptOwner);
}

/**
 * Take a withdrawn prompt back out of the chat's message count. Only its own
 * message goes: the session list may have corrected an outdated count while
 * the prompt was out, and that correction stays.
 */
function uncountWithdrawnPrompt(
  sessionId: string,
  countBeforePrompt: number | undefined,
): void {
  const store = useChatSessionStore.getState();
  const count = store.getSession(sessionId)?.messageCount;
  if (countBeforePrompt === undefined || count === undefined) return;
  if (count > countBeforePrompt) {
    store.patchSession(sessionId, { messageCount: count - 1 });
  }
}

/**
 * Foreground send core: commits the user message, drives the
 * thinking-to-streaming-to-idle chat-state transitions, patches the session
 * title, and dispatches the prompt over ACP.
 * Background sends use the same store transitions without foreground perf
 * logging.
 *
 * Rejects with the original error after recording it: on failure the
 * streaming message is marked errored and a system-notification message is
 * appended to the transcript; on AbortError the session just returns to idle.
 */
export async function dispatchPrompt(
  sessionId: string,
  text: string,
  opts: SendCoreOptions,
): Promise<void> {
  // Explicitly namespaced harness-native commands (e.g. `/antigravity:goal`,
  // rewritten on the wire to `/goal`) bypass Flock's local automation parser.
  const command = opts.nativeCommand
    ? null
    : automationCommand(text, opts.commandOrigin);
  if (command) {
    throwIfAborted(opts.signal);
    const handle = await loadAutomationHandler(command.name);
    await opts.prepare?.();
    throwIfAborted(opts.signal);
    opts.beforeUserMessageCommitted?.();
    handle(sessionId, command.args, opts.userMessageMetadata);
    opts.onUserMessageCommitted?.();
    opts.onPromptDispatched?.();
    return;
  }
  const loopId = opts.acpPromptMetadata?.flockLoopId;
  const turn =
    loopId || opts.acpPromptMetadata?.flockGoalId
      ? automationTurn(text, opts.userMessageMetadata)
      : undefined;
  if (typeof loopId === "string") {
    await prepareLoopDispatch();
    assertLoopDispatch(
      sessionId,
      loopId,
      opts.userMessageMetadata?.distillDeliveryId,
    );
    const skill = await resolveLoopSkill(sessionId, loopId, opts.providerId);
    if (skill) {
      opts = {
        ...opts,
        ...skill.sendOptions,
        assistantPrompt: [skill.sendOptions?.assistantPrompt, skill.text]
          .filter(Boolean)
          .join("\n\n"),
      };
    }
  }
  if (opts.acpPromptMetadata?.flockGoalId) await prepareGoalDispatch();
  if (turn?.instructions) {
    // The host names and indexes the user-visible ACP block. Keep the state
    // contract in the assistant-audience block alongside any skill instructions.
    opts = {
      ...opts,
      assistantPrompt: [opts.assistantPrompt, turn.instructions]
        .filter(Boolean)
        .join("\n\n"),
    };
  }
  if (opts.ownedTaskBindingId)
    return dispatchOwnedTaskInChat(sessionId, text, opts);
  const sid = logSessionId(sessionId);
  const tSendStart = performance.now();
  const {
    assistantPrompt,
    acpPromptMetadata,
    attachments,
    background,
    beforeUserMessageCommitted,
    chips,
    displayText,
    onPromptDispatched,
    onUserMessageCommitted,
    persona,
    prepare,
    providerId,
    signal,
    systemPrompt,
    userMessageMetadata,
  } = opts;
  const automated = acpPromptMetadata?.flockGoalId !== undefined;
  let stopReason: string | undefined;
  const images = buildAcpImages(attachments);

  // Aborts when this prompt is a queued message and the operator stops it
  // while it is being prepared; from its commit on, a stop is a cancellation.
  const stopped = queuedAttemptStopSignal(sessionId, opts.executorRequestKey);
  const throwIfNotWanted = () => {
    throwIfAborted(signal);
    if (stopped?.aborted) throw new QueuedMessageStoppedError();
  };
  const promptOwner = claimSessionPrompt(sessionId);
  const isCurrent = () => ownsSessionPrompt(sessionId, promptOwner);
  // What the renderer had heard of this chat's run when the dispatch began;
  // see `holdForRefusingHostRun`.
  const runSignalMark = sessionRunSignalMark();
  let hostRunRefused = false;
  let stoppedUnsent = false;
  let userMessageCommitted = false;
  let preCommitRejected = false;
  let messageCountBeforePrompt: number | undefined;
  const userMessageId = crypto.randomUUID();
  let preparedExecutor:
    | Awaited<ReturnType<typeof prepareChatExecutorDispatch>>
    | undefined;

  const { addMessage, setChatState, setError, setPendingAssistantProvider } =
    useChatStore.getState();

  const agent = useAgentStore.getState().getActiveAgent();
  const pendingAssistantProvider =
    providerId ?? agent?.provider ?? DEFAULT_HARNESS_ID;

  setPendingAssistantProvider(sessionId, pendingAssistantProvider);
  clearLiveSubtitleUpdate(sessionId);

  try {
    // Preparation can be superseded or aborted. Complete it before committing
    // local transcript state so a retained queued record can retry without
    // duplicating the user turn.
    throwIfNotWanted();
    await prepare?.();
    throwIfNotWanted();

    // The message's id is chosen here and sent with the prompt, so the host
    // records the prompt's chunks under the id the transcript already shows:
    // an edit of this message can then name it to the host without waiting
    // for a reload to replay the host's ids over the renderer's.
    const commitUserMessage = () => {
      throwIfNotWanted();
      beforeUserMessageCommitted?.();
      if (typeof loopId === "string")
        assertLoopDispatch(
          sessionId,
          loopId,
          userMessageMetadata?.distillDeliveryId,
        );
      assertGoalDispatch(sessionId, acpPromptMetadata?.flockGoalId);
      preparedExecutor?.assertCurrent();
      const pluginActivity =
        acpPromptMetadata?.flockPluginTurn === true &&
        userMessageMetadata?.pluginActivity === true &&
        displayText !== undefined;
      const userMessage = pluginActivity
        ? createSystemNotificationMessage(displayText)
        : createUserMessage(
            displayText ?? text,
            buildMessageAttachments(attachments),
            chips,
          );
      userMessage.id = userMessageId;
      if (persona) {
        userMessage.metadata = {
          ...userMessage.metadata,
          targetPersonaId: persona.id,
          targetPersonaName: persona.name,
        };
      }
      if (userMessageMetadata) {
        userMessage.metadata = {
          ...userMessage.metadata,
          ...userMessageMetadata,
        };
      }
      const graphRole =
        useConductorGraphStore.getState().nodesById[sessionId]?.role;
      if (
        (graphRole === "orchestrator" || graphRole === "worker") &&
        !pluginActivity &&
        !userMessage.metadata?.origin
      ) {
        userMessage.metadata = {
          ...userMessage.metadata,
          origin: "operator_direct",
        };
      }
      // Embed image content blocks into the user message for local display.
      if (images && images.length > 0) {
        for (const img of images) {
          userMessage.content.push({
            type: "image",
            data: img.base64,
            mimeType: img.mimeType,
          });
        }
      }
      const loop = getChatLoop(sessionId, loopId);
      if (loop) beginLoopTurn(sessionId, loop, userMessageId);
      else beginGoalTurn(sessionId, userMessageId, automated);
      addMessage(sessionId, userMessage);
      userMessageCommitted = true;
      setChatState(sessionId, "thinking");
      setError(sessionId, null);

      const sessionStore = useChatSessionStore.getState();
      const session = sessionStore.getSession(sessionId);
      messageCountBeforePrompt = session?.messageCount;
      if (!pluginActivity && session && isDefaultChatTitle(session.title)) {
        const title = getSessionTitleFromDraft(turn?.task ?? text, attachments);
        sessionStore.patchSession(sessionId, {
          title,
          updatedAt: new Date().toISOString(),
        });
        syncConductorDisplayNameFromTitle(sessionId, title);
      } else {
        sessionStore.patchSession(sessionId, {
          updatedAt: new Date().toISOString(),
        });
      }
      if (!pluginActivity)
        sessionStore.updateSessionSubtitleFromText(
          sessionId,
          turn?.task ?? text,
        );
      onUserMessageCommitted?.();
      sessionStore.markWorkspaceUsedByAgent(sessionId);
      setChatState(sessionId, "streaming");
    };

    // Legacy orchestrator shells were never a model call — they exist only to
    // host a worker subtree — so their turns still short-circuit. Conductors do
    // not: since the wave engine (2a) a conductor session is a real ACP send
    // whose answer may carry the wave plan the engine executes.
    if (isLegacyOrchestratorShellSession(sessionId)) {
      commitUserMessage();
      // The committed user turn is this send's whole dispatch. Saying so
      // settles the caller: the queue lets the record go and releases its
      // dispatch leases only then, and a send left pending held every later
      // message, goal and loop of the chat for good.
      onPromptDispatched?.();
      if (loopId) {
        settleLoopTurn(
          sessionId,
          userMessageId,
          "This legacy orchestrator shell has no model to run the tick.",
        );
      }
      if (isCurrent()) {
        setChatState(sessionId, "idle");
        setPendingAssistantProvider(sessionId, null);
      }
      return;
    }

    // The wave protocol rides the keyed `client_system_prompt` channel, which
    // ACP replaces on every send rather than appending to — so re-sending it
    // each turn keeps the contract in sync without growing the context.
    const effectiveSystemPrompt = isConductorSession(sessionId)
      ? composeConductorSystemPrompt(systemPrompt)
      : systemPrompt;

    const publicText = turn?.task ?? text;
    const promptWithPaths = appendAttachmentPaths(
      background ? publicText : publicText.trim(),
      attachments,
    );
    const nativeCommandCandidate =
      opts.nativeCommand &&
      opts.commandOrigin === "composer" &&
      !opts.userMessageMetadata?.distillSenderLabel
        ? opts.nativeCommand
        : undefined;
    // Wave sends already carry the shared decision prepared by their owner.
    // Ordinary accepted chat tasks use this same native boundary here.
    if (!acpPromptMetadata?.executorSelection) {
      // Before each prompt the host moves a chat whose account has no
      // allowance left to one that has. Let it move first, so the decision
      // names the account the turn runs on: a move made at dispatch would
      // read as a superseded preparation and park the message.
      const accountId = await untilStopped(
        acpPrepareSessionAccount(sessionId),
        stopped,
      );
      throwIfNotWanted();
      if (
        accountId !== undefined &&
        accountId !==
          useChatSessionStore.getState().getSession(sessionId)?.accountId
      ) {
        useChatSessionStore.getState().patchSession(sessionId, { accountId });
      }
      preparedExecutor = await prepareChatExecutorDispatch({
        sessionId,
        acceptedPrompt: text,
        requestKey:
          opts.executorRequestKey ??
          `chat:${sessionId}:message:${userMessageId}`,
        prompt:
          promptWithPaths.trim() ||
          (images?.length ? "Image attachments" : (assistantPrompt ?? "")),
        systemPrompt: effectiveSystemPrompt,
        assistantPrompt,
        personaId: persona?.id,
        workClassId: chatWorkClass(
          persona ? useAgentStore.getState().getPersonaById(persona.id) : null,
        ),
        attachments,
      });
      throwIfNotWanted();
    }
    // Re-read the session after executor preparation so native-command tagging
    // and Ultracode opt-in match the harness the turn actually runs on.
    const sessionAtSend = useChatSessionStore.getState().getSession(sessionId);
    const activeHarnessId = (
      sessionAtSend?.executionTarget?.harnessId ??
      providerId ??
      ""
    )
      .trim()
      .toLowerCase();
    const expectedSlashPrefix = nativeCommandCandidate
      ? `/${nativeCommandCandidate.name.trim().toLowerCase()}`
      : "";
    const trimmedWireText = promptWithPaths.trimStart().toLowerCase();
    const matchesExpectedSlash =
      expectedSlashPrefix.length > 1 &&
      (trimmedWireText === expectedSlashPrefix ||
        (trimmedWireText.startsWith(expectedSlashPrefix) &&
          /\s/.test(trimmedWireText[expectedSlashPrefix.length] ?? "")));
    const activeNativeCommand =
      nativeCommandCandidate &&
      !images?.length &&
      matchesExpectedSlash &&
      activeHarnessId === nativeCommandCandidate.providerId.trim().toLowerCase()
        ? { name: nativeCommandCandidate.name }
        : undefined;
    // If a queued native command (such as `/antigravity:goal ...`) lost its
    // native target because the chat moved to another harness before dispatch,
    // send the operator's original text (`displayText`) as ordinary prose
    // rather than the stripped wire command (`/goal ...`).
    const effectiveWireBase =
      opts.nativeCommand && !activeNativeCommand && displayText
        ? appendAttachmentPaths(
            background ? displayText : displayText.trim(),
            attachments,
          )
        : promptWithPaths;
    // Armed Ultracode sessions opt every ordinary turn in through the SDK's
    // per-turn keyword trigger; the transcript keeps the user's own text
    // (displayText precedent) while the wire prompt carries the opt-in.
    // A plugin dispatch is reserved against the exact prompt text.
    const promptWithUltracode =
      acpPromptMetadata?.flockPluginTurn !== true &&
      !activeNativeCommand &&
      sessionAtSend?.ultracodeArmed &&
      supportsUltracode(
        sessionAtSend.executionTarget?.harnessId,
        sessionAtSend.reasoningEffort,
      )
        ? appendUltracodeKeyword(effectiveWireBase)
        : effectiveWireBase;
    const acpPrompt =
      promptWithUltracode || (images?.length ? " " : promptWithUltracode);
    const tAcp = performance.now();
    if (!background) {
      perfLog(
        `[perf:send] ${sid} → acpSendMessage (setup took ${(tAcp - tSendStart).toFixed(1)}ms)`,
      );
    }
    const promptPromise = acpSendMessage(sessionId, acpPrompt, {
      systemPrompt: effectiveSystemPrompt,
      ...(assistantPrompt ? { assistantPrompt } : {}),
      ...(activeNativeCommand ? { nativeCommand: activeNativeCommand } : {}),
      personaId: persona?.id,
      personaName: persona?.name,
      promptMeta: {
        ...acpPromptMetadata,
        ...(preparedExecutor
          ? { executorSelection: preparedExecutor.metadata }
          : {}),
        ...(activeNativeCommand
          ? { flockNativeCommand: activeNativeCommand }
          : {}),
        messageId: userMessageId,
      },
      images: images?.map(
        (img) => [img.base64, img.mimeType] as [string, string],
      ),
      onPromptSettled: (reason) => {
        stopReason = reason;
      },
      onPromptDispatching: commitUserMessage,
      onPromptDispatched,
    });
    await promptPromise;
    if (!background) {
      perfLog(
        `[perf:send] ${sid} acpSendMessage returned after ${(performance.now() - tAcp).toFixed(1)}ms (total dispatchPrompt ${(performance.now() - tSendStart).toFixed(1)}ms)`,
      );
    }

    const cancellationRace = assistantCancellationRaces.get(promptOwner);
    if (cancellationRace) {
      flushBufferedStreamingUpdatesForSession(sessionId, {
        flushSubtitle: true,
        owner: promptOwner,
      });
      recordAssistantPromptOutcome(promptOwner, "completed");
    } else if (isCurrent()) {
      const ownedStreamingMessageId = useChatStore
        .getState()
        .getSessionRuntime(sessionId).streamingMessageId;
      flushBufferedStreamingUpdatesForSession(sessionId, {
        flushSubtitle: true,
        owner: promptOwner,
      });
      completeAssistantMessageById(sessionId, ownedStreamingMessageId);
      // An empty reply has no first assistant chunk to consume this label.
      if (isCurrent()) setPendingAssistantProvider(sessionId, null);
      if (isCurrent()) setChatState(sessionId, "idle");
    }
    if (isCurrent() || cancellationRace) {
      const failure =
        stopReason && stopReason !== "end_turn"
          ? stopReason === "refusal"
            ? automationCopy("providerRefusal")
            : automationCopy("providerStopped", { reason: stopReason })
          : undefined;
      if (loopId) settleLoopTurn(sessionId, userMessageId, failure);
      else settleGoalTurn(sessionId, userMessageId, failure);
    }
  } catch (caught) {
    // However the preparation of a stopped message ended (a refusal, a spent
    // quota, a dead connection), it concerns a message nobody sends any more.
    stoppedUnsent = !userMessageCommitted && stopped?.aborted === true;
    // The host still runs a turn of this chat and took nothing: the session
    // is not ready, which is no failure (LAWS/CHAT.md). Every owner of the
    // send keeps the message first, and it goes out when the host settles
    // that turn; nothing in the chat says the send failed.
    hostRunRefused =
      !stoppedUnsent && !userMessageCommitted && isHostRunActiveRefusal(caught);
    const err = stoppedUnsent
      ? new QueuedMessageStoppedError()
      : hostRunRefused
        ? new SessionRunActiveError()
        : caught;
    preCommitRejected = err instanceof PreCommitSendRejectedError;
    const quotaWait = accountQuotaWaitData(err);
    const quotaDeferred =
      quotaWait !== null &&
      (!userMessageCommitted || quotaWait.promptNotAccepted === true);
    const promptRequeued =
      !quotaDeferred &&
      userMessageCommitted &&
      opts.onPromptWithdrawn !== undefined &&
      isPromptWithdrawnError(err);
    const loop = getChatLoop(sessionId, loopId);
    if (loop?.pending?.messageId === userMessageId) {
      if (quotaDeferred) rollbackLoopTurn(sessionId, loop);
      else settleLoopTurn(sessionId, userMessageId, formatAcpErrorMessage(err));
    }
    const goalAtFailure = loopId ? undefined : getChatGoal(sessionId);
    if (
      goalAtFailure?.status === "active" &&
      !preCommitRejected &&
      isCurrent()
    ) {
      if (quotaDeferred) rollbackGoalTurn(sessionId, userMessageId, automated);
      if (!(quotaDeferred && providerWaitReason(quotaWait) !== "quota")) {
        const detail = formatAcpErrorMessage(err);
        useChatGoalStore
          .getState()
          .pause(
            sessionId,
            quotaDeferred
              ? automationCopy("allowanceSpent", { detail })
              : detail,
          );
      }
    }
    if (!preCommitRejected && !quotaDeferred) {
      const cancellationRace = assistantCancellationRaces.get(promptOwner);
      if (cancellationRace) {
        recordAssistantPromptOutcome(promptOwner, "error");
      }
    }
    if (quotaDeferred && isCurrent()) {
      // Publish the wait before returning to idle, so neither queue owner can
      // dispatch the next record before the rejected head has been restored.
      deferForAccountQuota(sessionId, err);
      if (userMessageCommitted) {
        // Only the host's explicit zero-activity rollback proof permits this.
        useChatStore.getState().removeMessage(sessionId, userMessageId);
        uncountWithdrawnPrompt(sessionId, messageCountBeforePrompt);
      }
      clearBufferedStreamingUpdatesForSession(sessionId, {
        owner: promptOwner,
      });
      setError(sessionId, null);
      setChatState(sessionId, "idle");
    } else if (preCommitRejected) {
      // Ownership/readiness changed at the last reversible boundary. This
      // prompt committed nothing, so leave the newer owner's runtime intact.
    } else if (err instanceof DOMException && err.name === "AbortError") {
      if (isCurrent()) {
        flushBufferedStreamingUpdatesForSession(sessionId, {
          flushSubtitle: true,
          owner: promptOwner,
        });
        if (isCurrent()) {
          setChatState(sessionId, "idle");
        }
      }
    } else if (promptRequeued) {
      // The host withdrew the prompt from the session's history and the
      // caller puts it back first in its queue, where the error is shown with
      // it. Undo what the commit did to this window the way the host undid its
      // own record: a load that replays the history replays it without the
      // message, and must not read that as a conversation gone missing.
      const liveStore = useChatStore.getState();
      liveStore.removeMessage(sessionId, userMessageId);
      uncountWithdrawnPrompt(sessionId, messageCountBeforePrompt);
      opts.onPromptWithdrawn?.(err);
      if (isCurrent()) {
        clearBufferedStreamingUpdatesForSession(sessionId, {
          owner: promptOwner,
        });
        if (isHarnessRejectedModelError(err)) {
          const recovery = recoverSessionFromRejectedModel(sessionId);
          if (recovery) {
            liveStore.addMessage(
              sessionId,
              createSystemNotificationMessage(
                harnessRejectedModelNotice(recovery),
                "warning",
              ),
            );
          }
        }
        setError(sessionId, formatAcpErrorMessage(err));
        setChatState(sessionId, "idle");
      }
    } else if (isCurrent()) {
      flushBufferedStreamingUpdatesForSession(sessionId, {
        flushSubtitle: true,
        owner: promptOwner,
      });
      const errorMessage = formatAcpErrorMessage(err);
      const liveStore = useChatStore.getState();
      const { streamingMessageId } = liveStore.getSessionRuntime(sessionId);
      if (streamingMessageId) {
        liveStore.updateMessage(sessionId, streamingMessageId, (message) => ({
          ...message,
          metadata: {
            ...message.metadata,
            completionStatus: "error",
          },
        }));
      }

      // A reply that had started carries its own failure line: the host
      // records the reason with the turn's end (`turnFailed`), and the bubble
      // shows it under the reply, live and after a reload alike. A second
      // notice here would say the same thing twice.
      const replyCarriesReason =
        streamingMessageId !== null &&
        Boolean(
          liveStore.messagesBySession[sessionId]?.find(
            (message) => message.id === streamingMessageId,
          )?.metadata?.failureReason,
        );
      if (userMessageCommitted && !replyCarriesReason) {
        const notice = createSystemNotificationMessage(errorMessage, "error");
        notice.metadata = {
          ...notice.metadata,
          failedMessageId: userMessageId,
        };
        liveStore.addMessage(sessionId, notice);
      }

      // A model the harness refuses fails on the send path, so without this
      // the chat is dead: the same error on every attempt, and nothing in the
      // chat can clear it. Unpin the model, then SAY so — the raw ACP error
      // card stays above this one because it is what actually happened, and
      // this one is what the operator can act on. The prompt is not re-sent
      // (Q2/D5): the operator chooses whether to run it on the harness'
      // default.
      if (isHarnessRejectedModelError(err)) {
        const recovery = recoverSessionFromRejectedModel(sessionId);
        if (recovery && userMessageCommitted) {
          liveStore.addMessage(
            sessionId,
            createSystemNotificationMessage(
              harnessRejectedModelNotice(recovery),
              "warning",
            ),
          );
        }
      }
      // A wave step goes on after its account's limit cut it off: under
      // the spare account now, or on its own once the limit is back,
      // which the wave shows as a step waiting for its provider. Its
      // continuation is queued before the chat goes idle, because the
      // wave reads an idle step with no report as one to ask for it.
      const waveStep =
        Boolean(acpPromptMetadata?.executorSelection) ||
        isWaveStepSession(sessionId);
      if (userMessageCommitted && waveStep) {
        queueLimitContinuation(sessionId, err);
      }
      setError(sessionId, errorMessage);
      if (isCurrent()) {
        setChatState(sessionId, "idle");
      }
      // An ordinary chat goes on under the spare account the host found.
      if (
        userMessageCommitted &&
        !waveStep &&
        !loopId &&
        goalAtFailure?.status !== "active"
      ) {
        queueSpareAccountContinuation(sessionId, err);
      }
    }
    if (!preCommitRejected && isCurrent()) {
      setPendingAssistantProvider(sessionId, null);
    }
    throw err;
  } finally {
    if (!isCurrent()) {
      clearBufferedStreamingUpdatesForSession(sessionId, {
        owner: promptOwner,
      });
    }
    const stillOwnedSession = releaseSessionPrompt(sessionId, promptOwner);
    if (!preCommitRejected) {
      if (stillOwnedSession) {
        // Anything this prompt buffered and did not flush above belongs to a
        // turn that is over: apply it as a settled stream instead of leaving it
        // for a flush that can no longer match its owner.
        flushBufferedStreamingUpdatesForSession(sessionId, {
          owner: promptOwner,
        });
      }
      // The host can keep streaming this reply after the prompt settled (a
      // rejection does not stop the bridge). Hand the released owner's messages
      // back so those chunks are rendered instead of accumulating forever.
      releaseStreamingMessageOwner(sessionId, promptOwner);
    }
    if (stillOwnedSession && !preCommitRejected) {
      // This prompt's settlement is the renderer's turn boundary. A steer
      // during the turn stored the steer's run id on the runtime, and the host
      // drains that steer inside this same `session/prompt`, so nothing else
      // ever clears it: every send gate requires `activeRunId === null`, and
      // an unsettled run leaves the chat accepting messages into a queue that
      // never drains. Settle whenever the prompt still owns the session, not
      // only when a stop is pending. A `session_info_update` carrying
      // `_meta.activeRunId: null` for a steer the host ran as its own
      // background turn remains handled separately.
      useChatStore.getState().settleActiveRun(sessionId);
    }
    if (stillOwnedSession && (hostRunRefused || stoppedUnsent)) {
      setPendingAssistantProvider(sessionId, null);
    }
    if (hostRunRefused) holdForRefusingHostRun(sessionId, runSignalMark);
  }
}
