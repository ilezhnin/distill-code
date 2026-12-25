import { create, type StateCreator } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import {
  type AgentMessageSegment,
  appendSegmentedTextBlock,
  rememberTextBlockSegment,
} from "@/features/chat/lib/agentMessageSegments";
import type {
  ChatAttachmentDraft,
  Message,
  MessageContent,
  TextContent,
} from "@/shared/types/messages";
import {
  completeAssistantMessage,
  settleAbandonedToolCalls,
} from "@/features/chat/lib/messageCompletion";
import { clearReplayBuffer } from "../hooks/replayBuffer";
import { forgetTranscriptItemDescriptorSession } from "@/features/chat/transcript/projection/buildTranscriptItems";
import { isSessionRunning } from "../lib/sessionActivity";
import { getSessionPromptOwner } from "../lib/sessionPromptOwnership";
import { isFlockctlCrossSessionQueuedMessage } from "../lib/queuedMessageOrigin";
import { mergeTokenState } from "@/features/chat/lib/tokenState";
import { clearTranscriptHydration } from "@/features/chat/lib/transcriptHydration";
import type {
  ChatState,
  SessionChatRuntime,
  TokenState,
} from "@/shared/types/chat";
import {
  INITIAL_SESSION_CHAT_RUNTIME,
  INITIAL_TOKEN_STATE,
} from "@/shared/types/chat";
import type { ChatSkillDraft } from "../types";
import { loadCachedDrafts, persistDrafts } from "./draftPersistence";
import {
  loadCachedMessageQueues,
  persistMessageQueues,
  splitStoppedMessages,
  withQueuedRunSettings,
  withStoppedMessages,
} from "./queuePersistence";
import {
  loadCachedUnreadSessionIds,
  persistUnreadSessionIds,
} from "./unreadPersistence";
import {
  isAdmittedQueuedMessagePayload,
  type AdmittedQueuedMessagePayload,
  type QueuedMessagePayload,
} from "../lib/admittedSend";
import { noteSessionWorkState } from "@/features/stats/lib/usageLedger";
import { appendTerminalOutputToMessage } from "../lib/terminalOutput";
import { useChildChatTabsStore } from "./childChatTabsStore";

const MESSAGE_SESSION_CACHE_LIMIT = 10;
// Chats the operator left stay in memory so switching back is instant, but a
// long agent chat holds tens of megabytes of tool output, and ten of them kept
// the renderer at gigabytes. Past this much transcript text the least recently
// opened settled chats are dropped; opening one again replays it from the host.
const MESSAGE_SESSION_CACHE_CHAR_BUDGET = 48_000_000;

const transcriptCharCounts = new WeakMap<Message[], number>();

// The coordinator imports this store. Register its existing release listener
// here so trimming can defer to a live dispatch without a second lease table.
type DispatchReleaseObserver =
  typeof import("../lib/sessionTargetCoordinator").onSessionDispatchReleased;
let observeDispatchRelease: DispatchReleaseObserver | undefined;
let isRetainedBackgroundTranscript:
  | ((sessionId: string) => boolean)
  | undefined;

export function registerDispatchReleaseObserver(
  observer: DispatchReleaseObserver,
) {
  observeDispatchRelease = observer;
}

export function registerRetainedTranscriptPredicate(
  predicate: (sessionId: string) => boolean,
) {
  isRetainedBackgroundTranscript = predicate;
}

function countTranscriptChars(messages: Message[]): number {
  const cached = transcriptCharCounts.get(messages);
  if (cached !== undefined) return cached;
  let chars = 0;
  for (const message of messages) {
    chars += countValueChars(message.content);
  }
  transcriptCharCounts.set(messages, chars);
  return chars;
}

function countValueChars(value: unknown): number {
  if (typeof value === "string") return value.length;
  if (typeof value !== "object" || value === null) return 0;
  let chars = 0;
  for (const item of Array.isArray(value) ? value : Object.values(value)) {
    chars += countValueChars(item);
  }
  return chars;
}

function createInitialSessionRuntime(): SessionChatRuntime {
  return {
    ...INITIAL_SESSION_CHAT_RUNTIME,
    tokenState: { ...INITIAL_TOKEN_STATE },
  };
}

export function isSessionRuntimeSettled(runtime: SessionChatRuntime): boolean {
  return (
    runtime.chatState === "idle" &&
    runtime.activeRunId === null &&
    !runtime.isRunCancellationPending
  );
}

// Both fields are read from this store on purpose: pairing
// `isViewingActiveSession` with another store's `activeSessionId` only works
// while every call site updates both stores in lockstep.
export function isSessionActivelyViewed(
  state: Pick<ChatStoreState, "activeSessionId" | "isViewingActiveSession">,
  sessionId: string,
): boolean {
  return state.activeSessionId === sessionId && state.isViewingActiveSession;
}

function canEvictSessionMessages(
  state: ChatStoreState,
  sessionId: string,
): boolean {
  if (state.loadingSessionIds.has(sessionId)) return false;

  const runtime = state.sessionStateById[sessionId];
  if (!runtime) return true;

  return (
    isSessionRuntimeSettled(runtime) &&
    runtime.streamingMessageId === null &&
    runtime.pendingInterventionBoundary === null
  );
}

function updateRecentMessageSessionIds(
  recentSessionIds: string[] | undefined,
  sessionId: string,
): string[] {
  return [
    sessionId,
    ...(recentSessionIds ?? []).filter((id) => id !== sessionId),
  ].slice(0, MESSAGE_SESSION_CACHE_LIMIT);
}

function removeRecentMessageSessionId(
  recentSessionIds: string[] | undefined,
  sessionId: string,
): string[] {
  return (recentSessionIds ?? []).filter((id) => id !== sessionId);
}

function replaceRecentMessageSessionId(
  recentSessionIds: string[] | undefined,
  fromSessionId: string,
  toSessionId: string,
): string[] {
  return Array.from(
    new Set(
      (recentSessionIds ?? []).map((id) =>
        id === fromSessionId ? toSessionId : id,
      ),
    ),
  ).slice(0, MESSAGE_SESSION_CACHE_LIMIT);
}

function buildNonEmptyDraftSessionIds(
  draftsBySession: Record<string, string>,
): Set<string> {
  const sessionIds = new Set<string>();
  for (const [sessionId, draft] of Object.entries(draftsBySession)) {
    if (draft.length > 0) {
      sessionIds.add(sessionId);
    }
  }
  return sessionIds;
}

function trimMessageSessionCache(
  state: ChatStoreState,
  recentMessageSessionIds = state.recentMessageSessionIds,
  writtenSessionId?: string,
): {
  messagesBySession: Record<string, Message[]>;
  evictedSessionIds: string[];
} {
  const cachedSessionIds = Object.keys(state.messagesBySession);
  const evictedSessionIds: string[] = [];
  const { activeSessionId } = state;
  const displayedChild = activeSessionId
    ? useChildChatTabsStore.getState().activeChildIdBySession[activeSessionId]
    : null;
  const recentSessionIds = new Set(recentMessageSessionIds);
  const charCountBySession = new Map<string, number>();
  let cachedSessionCount = cachedSessionIds.length;
  let cachedChars = 0;
  let recentCachedChars = 0;
  for (const sessionId of cachedSessionIds) {
    const chars = countTranscriptChars(state.messagesBySession[sessionId]);
    charCountBySession.set(sessionId, chars);
    cachedChars += chars;
    if (
      recentSessionIds.has(sessionId) ||
      sessionId === activeSessionId ||
      sessionId === displayedChild
    ) {
      recentCachedChars += chars;
    }
  }
  let messagesBySession = state.messagesBySession;

  if (
    cachedSessionCount <= MESSAGE_SESSION_CACHE_LIMIT &&
    cachedChars <= MESSAGE_SESSION_CACHE_CHAR_BUDGET
  ) {
    return { messagesBySession, evictedSessionIds };
  }

  // Least recently opened first: chats that fell out of the recent list, then
  // the recent ones from the oldest, and active background wave conductors
  // last. Un-opened background workers that cannot be evicted while running do
  // not evict the operator's recent settled chats or active wave conductors
  // unless `MESSAGE_SESSION_CACHE_CHAR_BUDGET` is exceeded; settled background
  // workers still trim down to `MESSAGE_SESSION_CACHE_LIMIT`.
  const retainedConductorIds = new Set<string>();
  for (const sessionId of cachedSessionIds) {
    if (
      !recentSessionIds.has(sessionId) &&
      isRetainedBackgroundTranscript?.(sessionId)
    ) {
      retainedConductorIds.add(sessionId);
    }
  }

  const evictionOrder = [
    ...cachedSessionIds.filter(
      (id) => !recentSessionIds.has(id) && !retainedConductorIds.has(id),
    ),
    ...recentMessageSessionIds
      .filter((id) => Object.hasOwn(state.messagesBySession, id))
      .reverse(),
    ...cachedSessionIds.filter((id) => retainedConductorIds.has(id)),
  ];
  for (const sessionId of evictionOrder) {
    const isRecent = recentSessionIds.has(sessionId);
    const isRetainedConductor = retainedConductorIds.has(sessionId);
    const overCharBudget = isRecent
      ? recentCachedChars > MESSAGE_SESSION_CACHE_CHAR_BUDGET
      : cachedChars > MESSAGE_SESSION_CACHE_CHAR_BUDGET;
    if (!overCharBudget && cachedSessionCount <= MESSAGE_SESSION_CACHE_LIMIT) {
      break;
    }
    // Too many chats alone never drops a recent one or an active wave
    // conductor: only exceeding MESSAGE_SESSION_CACHE_CHAR_BUDGET may evict them.
    if (!overCharBudget && (isRecent || isRetainedConductor)) continue;
    if (
      sessionId === activeSessionId ||
      sessionId === displayedChild ||
      sessionId === writtenSessionId ||
      !canEvictSessionMessages(state, sessionId) ||
      observeDispatchRelease?.(sessionId, scheduleTranscriptTrim) ||
      getSessionPromptOwner(sessionId)
    ) {
      continue;
    }

    if (messagesBySession === state.messagesBySession) {
      messagesBySession = { ...state.messagesBySession };
    }
    const evictedChars = charCountBySession.get(sessionId) ?? 0;
    cachedChars -= evictedChars;
    if (isRecent) {
      recentCachedChars -= evictedChars;
    }
    delete messagesBySession[sessionId];
    evictedSessionIds.push(sessionId);
    cachedSessionCount -= 1;
  }

  return { messagesBySession, evictedSessionIds };
}

type ChatSessionReleaseListener = (sessionId: string) => void;

const sessionReleaseListeners = new Set<ChatSessionReleaseListener>();

/**
 * Registers a callback for when this store lets go of a session: its messages
 * were evicted from the transcript cache, or the session was cleaned up.
 *
 * Several modules keep bookkeeping per session id at module level (streaming
 * owners, replay tracking, pending tool calls) and were only ever cleared all
 * at once by test helpers, so every chat opened in a long run left its entries
 * behind. This store is the one place that sees every eviction. Modules it can
 * import are released directly in `releaseChatSession`; this hook is for the
 * ones that import the store, which it cannot import back.
 */
export function onChatSessionReleased(
  listener: ChatSessionReleaseListener,
): () => void {
  sessionReleaseListeners.add(listener);
  return () => {
    sessionReleaseListeners.delete(listener);
  };
}

function releaseChatSession(sessionId: string): void {
  // Discard any orphaned replay buffer so the module-level map doesn't leak.
  clearReplayBuffer(sessionId);
  // Whatever fills this chat's messages next is not a loaded transcript.
  clearTranscriptHydration(sessionId);
  forgetTranscriptItemDescriptorSession(sessionId);
  for (const listener of sessionReleaseListeners) {
    listener(sessionId);
  }
}

/**
 * Sessions this window has archived or deleted.
 *
 * A trailing host update can still arrive for one of them — `session/delete`
 * does not cancel a running turn, and archiving a running chat is allowed — and
 * it re-creates the session's rows on its way in. Marking such a session unread
 * persists an id no session owns: nothing can ever open it to mark it read, so
 * the entry stays in `flock:unread-sessions` forever and is rehydrated as
 * unread on every start. The id is forgotten again the moment the session is
 * genuinely back (a load, or the user marking it read or unread).
 */
const cleanedUpSessionIds = new Set<string>();

function rememberCleanedUpSession(sessionId: string): void {
  cleanedUpSessionIds.add(sessionId);
}

function forgetCleanedUpSession(sessionId: string): void {
  cleanedUpSessionIds.delete(sessionId);
}

function shouldMarkSessionUnread(
  state: ChatStoreState,
  sessionId: string,
  message: Message,
): boolean {
  return (
    message.role === "assistant" &&
    message.metadata?.userVisible !== false &&
    !cleanedUpSessionIds.has(sessionId) &&
    !isSessionActivelyViewed(state, sessionId)
  );
}

function buildInitialSessionStateById(): Record<string, SessionChatRuntime> {
  return Object.fromEntries(
    loadCachedUnreadSessionIds().map((sessionId) => [
      sessionId,
      {
        ...createInitialSessionRuntime(),
        hasUnread: true,
      },
    ]),
  );
}

function getUnreadSessionIds(
  sessionStateById: Record<string, SessionChatRuntime>,
): string[] {
  return Object.entries(sessionStateById)
    .filter(([, runtime]) => runtime.hasUnread)
    .map(([sessionId]) => sessionId);
}

function areSessionIdListsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const bIds = new Set(b);
  return a.every((id) => bIds.has(id));
}

function persistUnreadStateIfChanged(
  previousSessionStateById: Record<string, SessionChatRuntime>,
  nextSessionStateById: Record<string, SessionChatRuntime>,
): void {
  // Most writes that reach here (every streamed chunk among them) leave the
  // runtimes untouched; comparing the unread sets would walk every session
  // twice to find nothing.
  if (previousSessionStateById === nextSessionStateById) return;
  const previousUnreadIds = getUnreadSessionIds(previousSessionStateById);
  const nextUnreadIds = getUnreadSessionIds(nextSessionStateById);
  if (areSessionIdListsEqual(previousUnreadIds, nextUnreadIds)) return;
  persistUnreadSessionIds(nextUnreadIds);
}

function createAssistantContinuationMessage(
  previousMessage?: Message,
): Message {
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    created: Date.now(),
    content: [],
    metadata: {
      userVisible: true,
      agentVisible: true,
      completionStatus: "inProgress",
      ...(previousMessage?.metadata?.personaId
        ? { personaId: previousMessage.metadata.personaId }
        : {}),
      ...(previousMessage?.metadata?.personaName
        ? { personaName: previousMessage.metadata.personaName }
        : {}),
      ...(previousMessage?.metadata?.providerId
        ? { providerId: previousMessage.metadata.providerId }
        : {}),
    },
  };
}

function appendTextToMessage(
  message: Message,
  text: string,
  segment?: AgentMessageSegment,
): Message {
  if (text.length === 0) return message;

  const lastContent = message.content[message.content.length - 1];
  if (lastContent?.type === "text") {
    const nextContent = [...message.content];
    nextContent[nextContent.length - 1] = appendSegmentedTextBlock(
      lastContent,
      text,
      segment,
    );
    return { ...message, content: nextContent };
  }

  const newBlock: TextContent = { type: "text" as const, text };
  rememberTextBlockSegment(newBlock, segment);
  return {
    ...message,
    content: [...message.content, newBlock],
  };
}

function appendThinkingChunksToMessage(
  message: Message,
  chunks: readonly string[],
): Message {
  let nextContent = message.content;
  let changed = false;

  for (const text of chunks) {
    const lastContent = nextContent[nextContent.length - 1];
    if (lastContent?.type !== "thinking") {
      nextContent = [...nextContent, { type: "thinking" as const, text }];
      changed = true;
      continue;
    }

    // Thought chunks are token deltas, appended as they arrive: a chunk that
    // repeats what the reasoning already ends with (a second `1`, a closing
    // bracket, a repeated word) is real text, not a duplicate.
    const updatedContent = [...nextContent];
    updatedContent[updatedContent.length - 1] = {
      type: "thinking" as const,
      text: lastContent.text + text,
    };
    nextContent = updatedContent;
    changed = true;
  }

  return changed ? { ...message, content: nextContent } : message;
}

function insertMessageAfter(
  messages: Message[],
  afterMessageId: string,
  message: Message,
): Message[] {
  const index = messages.findIndex((item) => item.id === afterMessageId);
  if (index === -1) {
    return [...messages, message];
  }

  return [
    ...messages.slice(0, index + 1),
    message,
    ...messages.slice(index + 1),
  ];
}

function findLatestInterventionMessageId(messages: Message[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === "user" && message.metadata?.delivery === "steer") {
      return message.id;
    }
  }
  return null;
}

function isDeliveredInterventionMessage(message: Message | undefined): boolean {
  return message?.role === "user" && message.metadata?.delivery === "steer";
}

function findInterventionInsertionAnchorIndex(
  messages: Message[],
  interventionIndex: number,
): number {
  let anchorIndex = interventionIndex;
  for (
    let index = interventionIndex + 1;
    index < messages.length && isDeliveredInterventionMessage(messages[index]);
    index += 1
  ) {
    anchorIndex = index;
  }
  return anchorIndex;
}

export type { QueuedMessagePayload, AdmittedQueuedMessagePayload };

export type QueuedMessageRecord =
  | {
      kind: "transport-ready";
      recordId: string;
      payload: AdmittedQueuedMessagePayload;
      releasedFromDeferred?: boolean;
      restored?: boolean;
      editing?: boolean;
    }
  | {
      kind: "deferred";
      recordId: string;
      payload: QueuedMessagePayload;
      state: unknown;
      restored?: boolean;
      editing?: boolean;
    };

/**
 * A queued message the operator stopped before it was sent. It stays with its
 * chat until they send it again, edit it or remove it; nothing sends it by
 * itself.
 */
export interface StoppedMessage {
  recordId: string;
  payload: QueuedMessagePayload;
}

export interface ScrollTargetMessage {
  messageId: string;
  query?: string;
}

export type StreamingMessageUpdate =
  | {
      kind: "text";
      sessionId: string;
      messageId: string;
      text: string;
      segment?: AgentMessageSegment;
    }
  | {
      kind: "thinking";
      sessionId: string;
      messageId: string;
      chunks: string[];
    }
  | {
      kind: "terminal";
      sessionId: string;
      messageId: string;
      toolCallId: string;
      data: string;
    };

export type StreamingMessageUpdateMode = "active-stream" | "settled-stream";

export interface MessageUpdateOptions {
  /**
   * The change restores what the chat's history already holds — a load
   * closing the reply it replayed, a tool result read back on demand — rather
   * than carrying new work. It never marks the chat unread: such reads happen
   * off screen (the wave lifecycle reads transcripts in the background, and a
   * chat dropped from the message cache is read again), and a reply the
   * operator has already seen would otherwise light the sidebar dot again.
   */
  fromHistory?: boolean;
}

interface ChatStoreState {
  messagesBySession: Record<string, Message[]>;
  sessionStateById: Record<string, SessionChatRuntime>;
  queuedMessageBySession: Record<string, QueuedMessageRecord[]>;
  stoppedMessagesBySession: Record<string, StoppedMessage[]>;
  hasHydratedMessageQueues: boolean;
  draftsBySession: Record<string, string>;
  nonEmptyDraftSessionIds: Set<string>;
  skillDraftsBySession: Record<string, ChatSkillDraft[]>;
  draftAttachmentsBySession: Record<string, ChatAttachmentDraft[]>;
  activeSessionId: string | null;
  recentMessageSessionIds: string[];
  isViewingActiveSession: boolean;
  isConnected: boolean;
  loadingSessionIds: Set<string>;
  scrollTargetMessageBySession: Record<string, ScrollTargetMessage | null>;
}

interface ChatStoreActions {
  setActiveSession: (sessionId: string) => void;
  setActiveSessionViewing: (isViewing: boolean) => void;
  addMessage: (sessionId: string, message: Message) => void;
  updateMessage: (
    sessionId: string,
    messageId: string,
    updater: (msg: Message) => Message,
    options?: MessageUpdateOptions,
  ) => void;
  replaceMessageId: (
    sessionId: string,
    messageId: string,
    replacementId: string,
  ) => void;
  removeMessage: (sessionId: string, messageId: string) => void;
  setMessages: (sessionId: string, messages: Message[]) => void;
  clearMessages: (sessionId: string) => void;
  getActiveMessages: () => Message[];
  getSessionRuntime: (sessionId: string) => SessionChatRuntime;
  setStreamingMessageId: (sessionId: string, id: string | null) => void;
  clearSettledStreamingMessage: (sessionId: string) => boolean;
  settleActiveRun: (sessionId: string) => void;
  /** Close the tool calls a run that is over left waiting or running. */
  settleAbandonedToolCalls: (sessionId: string) => void;
  setActiveRunId: (sessionId: string, runId: string | null) => void;
  setRunCancellationPending: (sessionId: string, pending: boolean) => void;
  setAccountQuotaWaitUntil: (sessionId: string, until: number | null) => void;
  setPendingInterventionBoundary: (
    sessionId: string,
    boundary: SessionChatRuntime["pendingInterventionBoundary"],
  ) => void;
  setPendingAssistantProvider: (
    sessionId: string,
    providerId: string | null,
  ) => void;
  appendToStreamingMessage: (
    sessionId: string,
    content: MessageContent,
  ) => void;
  appendStreamingText: (
    sessionId: string,
    messageId: string,
    text: string,
  ) => void;
  appendStreamingMessageUpdates: (
    updates: StreamingMessageUpdate[],
    options: { mode: StreamingMessageUpdateMode },
  ) => void;
  updateStreamingText: (sessionId: string, text: string) => void;
  updateStreamingThinking: (sessionId: string, text: string) => void;
  startAssistantStreamAfterIntervention: (sessionId: string) => void;
  setChatState: (sessionId: string, state: ChatState) => void;
  setError: (sessionId: string, error: string | null) => void;
  setConnected: (connected: boolean) => void;
  markSessionRead: (sessionId: string) => void;
  markSessionUnread: (sessionId: string) => void;
  /**
   * Record whether this window still considers the session gone. Archiving or
   * deleting sets it (see `cleanedUpSessionIds`); unarchiving clears it, so a
   * reply that arrives before the chat is ever opened again marks it unread
   * instead of being swallowed. A failed unarchive sets it back.
   */
  setSessionCleanedUp: (sessionId: string, cleanedUp: boolean) => void;
  /** Whether this window currently treats the session as archived or deleted. */
  isSessionCleanedUp: (sessionId: string) => boolean;
  /**
   * Drop unread flags for sessions that no longer exist. Callers pass the
   * complete set of live session ids — a partial page would clear flags of
   * sessions that are merely not loaded yet.
   */
  pruneUnreadSessions: (liveSessionIds: Iterable<string>) => void;
  updateTokenState: (sessionId: string, state: Partial<TokenState>) => void;
  replaceTokenState: (
    sessionId: string,
    tokenState: TokenState,
    hasUsageSnapshot?: boolean,
  ) => void;
  resetTokenState: (sessionId: string) => void;
  enqueueDeferredMessage: (
    sessionId: string,
    payload: QueuedMessagePayload,
    state: unknown,
  ) => QueuedMessageRecord | null;
  updateDeferredMessage: (
    sessionId: string,
    recordId: string,
    state: unknown,
  ) => boolean;
  deferTransportReadyMessage: (
    sessionId: string,
    recordId: string,
    state: unknown,
    payload?: QueuedMessagePayload,
  ) => boolean;
  releaseDeferredMessage: (sessionId: string, recordId: string) => boolean;
  enqueueTransportReadyMessage: (
    sessionId: string,
    payload: AdmittedQueuedMessagePayload,
  ) => boolean;
  updateQueuedMessage: (
    sessionId: string,
    recordId: string,
    payload: QueuedMessagePayload,
  ) => boolean;
  setQueuedMessageEditing: (
    sessionId: string,
    recordId: string,
    editing: boolean,
  ) => boolean;
  replaceQueuedMessages: (
    queues: Record<string, QueuedMessageRecord[]>,
  ) => void;
  markQueuedMessagesReady: (sessionId: string) => void;
  dismissQueuedMessage: (sessionId: string, expectedRecordId?: string) => void;
  /**
   * Take a message out of the queue and keep it, as last edited, among the
   * chat's stopped messages. False when it is not there to be stopped: gone
   * already, parked, or open in an edit.
   */
  stopQueuedMessage: (sessionId: string, recordId: string) => boolean;
  /** Queue a stopped message again, as a message sent now. */
  resendStoppedMessage: (sessionId: string, recordId: string) => boolean;
  removeStoppedMessage: (sessionId: string, recordId: string) => void;
  /** Restore only after the host proves the optimistic dispatch was not accepted. */
  restoreUnacceptedQueuedMessage: (
    sessionId: string,
    record: QueuedMessageRecord,
  ) => void;
  moveQueuedMessage: (
    sourceSessionId: string,
    destinationSessionId: string,
    recordId?: string,
  ) => boolean;
  setDraft: (sessionId: string, text: string) => void;
  clearDraft: (sessionId: string) => void;
  setSkillDrafts: (sessionId: string, skills: ChatSkillDraft[]) => void;
  clearSkillDrafts: (sessionId: string) => void;
  setDraftAttachments: (
    sessionId: string,
    attachments: ChatAttachmentDraft[],
  ) => void;
  clearDraftAttachments: (sessionId: string) => void;
  setSessionLoading: (sessionId: string, loading: boolean) => void;
  setScrollTargetMessage: (
    sessionId: string,
    messageId: string,
    query?: string,
  ) => void;
  clearScrollTargetMessage: (sessionId: string) => void;
  promoteSessionId: (draftSessionId: string, backendSessionId: string) => void;
  cleanupSession: (
    sessionId: string,
    options?: { preserveUnsent?: boolean },
  ) => void;
}

export type ChatStore = ChatStoreState & ChatStoreActions;

const cachedDrafts = loadCachedDrafts();
const cachedMessageQueues = splitStoppedMessages(
  typeof window !== "undefined" && window.__TAURI_INTERNALS__
    ? {}
    : loadCachedMessageQueues(),
);

/** Write the chats' unsent messages, queued and stopped. */
function persistUnsentMessages(
  {
    queuedMessageBySession: queues,
    stoppedMessagesBySession: stopped,
  }: Pick<
    ChatStoreState,
    "queuedMessageBySession" | "stoppedMessagesBySession"
  >,
  sessionIds: string[],
): void {
  persistMessageQueues(
    Object.fromEntries(
      sessionIds.map((id) => [
        id,
        withStoppedMessages(queues[id], stopped[id]),
      ]),
    ),
    sessionIds,
  );
}

/** The chat's entry with `items`, or without the chat when none are left. */
function withSessionItems<T>(
  bySession: Record<string, T[]>,
  sessionId: string,
  items: T[],
): Record<string, T[]> {
  if (items.length > 0) return { ...bySession, [sessionId]: items };
  const { [sessionId]: _emptied, ...rest } = bySession;
  return rest;
}

/**
 * The session's messages with every call its finished run left open closed,
 * as a store patch; `null` when there is nothing to close.
 */
function settledToolCallsPatch(
  state: Pick<ChatStore, "messagesBySession">,
  sessionId: string,
): Pick<ChatStore, "messagesBySession"> | null {
  const messages = state.messagesBySession[sessionId];
  if (!messages) return null;
  let settled = false;
  const settledMessages = messages.map((message) => {
    const next = settleAbandonedToolCalls(message);
    settled ||= next !== message;
    return next;
  });
  if (!settled) return null;
  return {
    messagesBySession: {
      ...state.messagesBySession,
      [sessionId]: settledMessages,
    },
  };
}

const createChatStore: StateCreator<
  ChatStore,
  [["zustand/subscribeWithSelector", never]]
> = (set, get) => ({
  // State
  messagesBySession: {},
  sessionStateById: buildInitialSessionStateById(),
  queuedMessageBySession: cachedMessageQueues.queues,
  stoppedMessagesBySession: cachedMessageQueues.stopped,
  hasHydratedMessageQueues: false,
  draftsBySession: cachedDrafts,
  nonEmptyDraftSessionIds: buildNonEmptyDraftSessionIds(cachedDrafts),
  skillDraftsBySession: {},
  draftAttachmentsBySession: {},
  activeSessionId: null,
  recentMessageSessionIds: [],
  isViewingActiveSession: false,
  isConnected: false,
  loadingSessionIds: new Set<string>(),
  scrollTargetMessageBySession: {},

  // Session management
  setActiveSession: (sessionId) => {
    let evictedSessionIds: string[] = [];
    set((state) => {
      const recentMessageSessionIds = updateRecentMessageSessionIds(
        state.recentMessageSessionIds,
        sessionId,
      );
      const trimmedCache = trimMessageSessionCache(
        { ...state, activeSessionId: sessionId },
        recentMessageSessionIds,
      );
      evictedSessionIds = trimmedCache.evictedSessionIds;

      return {
        activeSessionId: sessionId,
        recentMessageSessionIds,
        messagesBySession: trimmedCache.messagesBySession,
        sessionStateById: state.sessionStateById[sessionId]
          ? state.sessionStateById
          : {
              ...state.sessionStateById,
              [sessionId]: createInitialSessionRuntime(),
            },
      };
    });
    evictedSessionIds.forEach(releaseChatSession);
  },

  setActiveSessionViewing: (isViewingActiveSession) =>
    set({ isViewingActiveSession }),

  // Message management
  addMessage: (sessionId, message) => {
    const previousSessionStateById = get().sessionStateById;
    let evictedSessionIds: string[] = [];
    set((state) => {
      const current =
        state.sessionStateById[sessionId] ?? createInitialSessionRuntime();
      const shouldMarkUnread = shouldMarkSessionUnread(
        state,
        sessionId,
        message,
      );
      const recentMessageSessionIds =
        state.activeSessionId === sessionId
          ? updateRecentMessageSessionIds(
              state.recentMessageSessionIds,
              sessionId,
            )
          : state.recentMessageSessionIds;
      const nextMessagesBySession = {
        ...state.messagesBySession,
        [sessionId]: [...(state.messagesBySession[sessionId] ?? []), message],
      };
      const trimmedCache = trimMessageSessionCache(
        { ...state, messagesBySession: nextMessagesBySession },
        recentMessageSessionIds,
        sessionId,
      );
      evictedSessionIds = trimmedCache.evictedSessionIds;

      return {
        messagesBySession: trimmedCache.messagesBySession,
        recentMessageSessionIds,
        ...(shouldMarkUnread
          ? {
              sessionStateById: {
                ...state.sessionStateById,
                [sessionId]: {
                  ...current,
                  hasUnread: true,
                },
              },
            }
          : {}),
      };
    });
    evictedSessionIds.forEach(releaseChatSession);
    persistUnreadStateIfChanged(
      previousSessionStateById,
      get().sessionStateById,
    );
  },

  updateMessage: (sessionId, messageId, updater, options) => {
    const previousSessionStateById = get().sessionStateById;
    set((state) => {
      const messages = state.messagesBySession[sessionId];
      if (!messages) return state;

      let shouldMarkUnread = false;
      const updatedMessages = messages.map((message) => {
        if (message.id !== messageId) return message;

        const updated = updater(message);
        shouldMarkUnread =
          updated !== message &&
          !options?.fromHistory &&
          shouldMarkSessionUnread(state, sessionId, updated);
        return updated;
      });

      const current =
        state.sessionStateById[sessionId] ?? createInitialSessionRuntime();

      return {
        messagesBySession: {
          ...state.messagesBySession,
          [sessionId]: updatedMessages,
        },
        ...(shouldMarkUnread
          ? {
              sessionStateById: {
                ...state.sessionStateById,
                [sessionId]: {
                  ...current,
                  hasUnread: true,
                },
              },
            }
          : {}),
      };
    });
    persistUnreadStateIfChanged(
      previousSessionStateById,
      get().sessionStateById,
    );
    if (options?.fromHistory) scheduleTranscriptTrim();
  },

  replaceMessageId: (sessionId, messageId, replacementId) =>
    set((state) => {
      const messages = state.messagesBySession[sessionId];
      if (!messages || messageId === replacementId) return state;

      const current =
        state.sessionStateById[sessionId] ?? createInitialSessionRuntime();
      const nextPendingInterventionBoundary =
        current.pendingInterventionBoundary?.interventionMessageId === messageId
          ? { interventionMessageId: replacementId }
          : current.pendingInterventionBoundary;

      return {
        messagesBySession: {
          ...state.messagesBySession,
          [sessionId]: messages.map((message) =>
            message.id === messageId
              ? { ...message, id: replacementId }
              : message,
          ),
        },
        ...(nextPendingInterventionBoundary !==
        current.pendingInterventionBoundary
          ? {
              sessionStateById: {
                ...state.sessionStateById,
                [sessionId]: {
                  ...current,
                  pendingInterventionBoundary: nextPendingInterventionBoundary,
                },
              },
            }
          : {}),
      };
    }),

  removeMessage: (sessionId, messageId) =>
    set((state) => {
      const messages = state.messagesBySession[sessionId];
      if (!messages) return state;
      return {
        messagesBySession: {
          ...state.messagesBySession,
          [sessionId]: messages.filter((m) => m.id !== messageId),
        },
      };
    }),

  setMessages: (sessionId, messages) => {
    let evictedSessionIds: string[] = [];
    set((state) => {
      const recentMessageSessionIds =
        state.activeSessionId === sessionId
          ? updateRecentMessageSessionIds(
              state.recentMessageSessionIds,
              sessionId,
            )
          : state.recentMessageSessionIds;
      const nextMessagesBySession = {
        ...state.messagesBySession,
        [sessionId]: messages.map((message) => ({
          ...message,
          content: [...message.content],
        })),
      };
      const trimmedCache = trimMessageSessionCache(
        { ...state, messagesBySession: nextMessagesBySession },
        recentMessageSessionIds,
        sessionId,
      );
      evictedSessionIds = trimmedCache.evictedSessionIds;

      return {
        messagesBySession: trimmedCache.messagesBySession,
        recentMessageSessionIds,
      };
    });
    evictedSessionIds.forEach(releaseChatSession);
  },

  clearMessages: (sessionId) => {
    noteSessionWorkState(sessionId, "idle");
    const previousSessionStateById = get().sessionStateById;
    set((state) => ({
      messagesBySession: {
        ...state.messagesBySession,
        [sessionId]: [],
      },
      sessionStateById: {
        ...state.sessionStateById,
        [sessionId]: createInitialSessionRuntime(),
      },
    }));
    persistUnreadStateIfChanged(
      previousSessionStateById,
      get().sessionStateById,
    );
  },

  // Active session helpers
  getActiveMessages: () => {
    const { activeSessionId, messagesBySession } = get();
    if (!activeSessionId) return [];
    const messages = messagesBySession[activeSessionId] ?? [];
    return messages.filter((m) => m.metadata?.userVisible);
  },

  getSessionRuntime: (sessionId) =>
    get().sessionStateById[sessionId] ?? createInitialSessionRuntime(),

  // Streaming
  setStreamingMessageId: (sessionId, id) =>
    set((state) => {
      const existing = state.sessionStateById[sessionId];
      if (!existing && id === null) {
        return state;
      }

      const current = existing ?? createInitialSessionRuntime();
      const nextPendingInterventionBoundary =
        id === null ? null : current.pendingInterventionBoundary;
      if (
        current.streamingMessageId === id &&
        current.pendingInterventionBoundary === nextPendingInterventionBoundary
      ) {
        return state;
      }

      return {
        sessionStateById: {
          ...state.sessionStateById,
          [sessionId]: {
            ...current,
            streamingMessageId: id,
            pendingInterventionBoundary: nextPendingInterventionBoundary,
          },
        },
      };
    }),

  clearSettledStreamingMessage: (sessionId) => {
    let cleared = false;
    set((state) => {
      const runtime = state.sessionStateById[sessionId];
      if (
        !runtime ||
        !isSessionRuntimeSettled(runtime) ||
        (runtime.streamingMessageId === null &&
          runtime.pendingInterventionBoundary === null)
      ) {
        return state;
      }

      cleared = true;
      return {
        sessionStateById: {
          ...state.sessionStateById,
          [sessionId]: {
            ...runtime,
            streamingMessageId: null,
            pendingInterventionBoundary: null,
          },
        },
      };
    });
    return cleared;
  },

  settleAbandonedToolCalls: (sessionId) =>
    set((state) => settledToolCallsPatch(state, sessionId) ?? state),

  settleActiveRun: (sessionId) =>
    set((state) => {
      const current = state.sessionStateById[sessionId];
      if (!current) return state;
      const shouldClearStreamTracking = !isSessionRunning(current.chatState);
      // A chat already streaming its next turn has live calls in it; only one
      // that has gone quiet can have left any behind.
      const toolCallsPatch = shouldClearStreamTracking
        ? settledToolCallsPatch(state, sessionId)
        : null;
      if (
        current.activeRunId === null &&
        !current.isRunCancellationPending &&
        (!shouldClearStreamTracking ||
          (current.streamingMessageId === null &&
            current.pendingInterventionBoundary === null))
      ) {
        return toolCallsPatch ?? state;
      }

      return {
        ...toolCallsPatch,
        sessionStateById: {
          ...state.sessionStateById,
          [sessionId]: {
            ...current,
            activeRunId: null,
            isRunCancellationPending: false,
            ...(shouldClearStreamTracking
              ? {
                  streamingMessageId: null,
                  pendingInterventionBoundary: null,
                }
              : {}),
          },
        },
      };
    }),

  setActiveRunId: (sessionId, activeRunId) =>
    set((state) => ({
      sessionStateById: {
        ...state.sessionStateById,
        [sessionId]: {
          ...(state.sessionStateById[sessionId] ??
            createInitialSessionRuntime()),
          activeRunId,
        },
      },
    })),

  setRunCancellationPending: (sessionId, isRunCancellationPending) =>
    set((state) => ({
      sessionStateById: {
        ...state.sessionStateById,
        [sessionId]: {
          ...(state.sessionStateById[sessionId] ??
            createInitialSessionRuntime()),
          isRunCancellationPending,
        },
      },
    })),

  setPendingInterventionBoundary: (sessionId, pendingInterventionBoundary) =>
    set((state) => ({
      sessionStateById: {
        ...state.sessionStateById,
        [sessionId]: {
          ...(state.sessionStateById[sessionId] ??
            createInitialSessionRuntime()),
          pendingInterventionBoundary,
        },
      },
    })),

  setPendingAssistantProvider: (sessionId, pendingAssistantProviderId) =>
    set((state) => ({
      sessionStateById: {
        ...state.sessionStateById,
        [sessionId]: {
          ...(state.sessionStateById[sessionId] ??
            createInitialSessionRuntime()),
          pendingAssistantProviderId,
        },
      },
    })),

  appendToStreamingMessage: (sessionId, content) => {
    const previousSessionStateById = get().sessionStateById;
    set((state) => {
      const streamingMessageId =
        state.sessionStateById[sessionId]?.streamingMessageId ?? null;
      if (!streamingMessageId) return state;
      const messages = state.messagesBySession[sessionId];
      if (!messages) return state;

      let shouldMarkUnread = false;
      const updatedMessages = messages.map((message) => {
        if (message.id !== streamingMessageId) return message;

        shouldMarkUnread = shouldMarkSessionUnread(state, sessionId, message);
        return { ...message, content: [...message.content, content] };
      });

      const current =
        state.sessionStateById[sessionId] ?? createInitialSessionRuntime();

      return {
        messagesBySession: {
          ...state.messagesBySession,
          [sessionId]: updatedMessages,
        },
        ...(shouldMarkUnread
          ? {
              sessionStateById: {
                ...state.sessionStateById,
                [sessionId]: {
                  ...current,
                  hasUnread: true,
                },
              },
            }
          : {}),
      };
    });
    persistUnreadStateIfChanged(
      previousSessionStateById,
      get().sessionStateById,
    );
  },

  appendStreamingText: (sessionId, messageId, text) => {
    const previousSessionStateById = get().sessionStateById;
    let didUnreadStateChange = false;
    set((state) => {
      const messages = state.messagesBySession[sessionId];
      if (!messages) return state;

      const messageIndex = messages.findLastIndex(
        (message) => message.id === messageId,
      );
      const message = messages[messageIndex];
      if (!message) return state;

      const updatedMessage = appendTextToMessage(message, text);

      const current =
        state.sessionStateById[sessionId] ?? createInitialSessionRuntime();
      const nextHasUnread =
        current.hasUnread || shouldMarkSessionUnread(state, sessionId, message);
      didUnreadStateChange = current.hasUnread !== nextHasUnread;
      const shouldUpdateRuntime =
        current.streamingMessageId !== messageId ||
        current.hasUnread !== nextHasUnread;
      const shouldUpdateMessage = updatedMessage !== message;

      if (!shouldUpdateMessage && !shouldUpdateRuntime) {
        return state;
      }

      const nextMessages = shouldUpdateMessage ? [...messages] : messages;
      if (shouldUpdateMessage) {
        nextMessages[messageIndex] = updatedMessage;
      }

      return {
        ...(shouldUpdateMessage
          ? {
              messagesBySession: {
                ...state.messagesBySession,
                [sessionId]: nextMessages,
              },
            }
          : {}),
        ...(shouldUpdateRuntime
          ? {
              sessionStateById: {
                ...state.sessionStateById,
                [sessionId]: {
                  ...current,
                  streamingMessageId: messageId,
                  hasUnread: nextHasUnread,
                },
              },
            }
          : {}),
      };
    });
    if (didUnreadStateChange) {
      persistUnreadStateIfChanged(
        previousSessionStateById,
        get().sessionStateById,
      );
    }
  },

  appendStreamingMessageUpdates: (updates, { mode }) => {
    if (updates.length === 0) return;

    const isActiveStream = mode === "active-stream";
    const previousSessionStateById = get().sessionStateById;
    let didUnreadStateChange = false;
    set((state) => {
      let messagesBySession = state.messagesBySession;
      let sessionStateById = state.sessionStateById;

      for (const update of updates) {
        const messages = messagesBySession[update.sessionId];
        if (!messages) continue;

        const messageIndex = messages.findLastIndex(
          (message) => message.id === update.messageId,
        );
        const message = messages[messageIndex];
        if (!message) continue;

        const updatedMessage =
          update.kind === "terminal"
            ? appendTerminalOutputToMessage(
                message,
                update.toolCallId,
                update.data,
              )
            : update.kind === "text"
              ? appendTextToMessage(message, update.text, update.segment)
              : appendThinkingChunksToMessage(message, update.chunks);
        const shouldUpdateMessage = updatedMessage !== message;
        const current =
          sessionStateById[update.sessionId] ?? createInitialSessionRuntime();
        const shouldMarkUnread =
          shouldUpdateMessage &&
          (update.kind !== "thinking" || mode === "settled-stream") &&
          shouldMarkSessionUnread(state, update.sessionId, updatedMessage);
        const nextHasUnread = current.hasUnread || shouldMarkUnread;
        didUnreadStateChange ||= current.hasUnread !== nextHasUnread;
        const ownsActiveStream = isActiveStream && update.kind !== "terminal";
        const shouldUpdateRuntime =
          (ownsActiveStream &&
            current.streamingMessageId !== update.messageId) ||
          current.hasUnread !== nextHasUnread;

        if (!shouldUpdateMessage && !shouldUpdateRuntime) continue;

        if (shouldUpdateMessage) {
          // Copy each transcript only once per batch, even for interleaved streams.
          if (messagesBySession === state.messagesBySession) {
            messagesBySession = { ...messagesBySession };
          }
          if (messages === state.messagesBySession[update.sessionId]) {
            messagesBySession[update.sessionId] = [...messages];
          }
          messagesBySession[update.sessionId][messageIndex] = updatedMessage;
        }

        if (shouldUpdateRuntime) {
          if (sessionStateById === state.sessionStateById) {
            sessionStateById = { ...sessionStateById };
          }
          sessionStateById[update.sessionId] = {
            ...current,
            streamingMessageId: ownsActiveStream
              ? update.messageId
              : current.streamingMessageId,
            hasUnread: nextHasUnread,
          };
        }
      }

      if (
        messagesBySession === state.messagesBySession &&
        sessionStateById === state.sessionStateById
      ) {
        return state;
      }
      return { messagesBySession, sessionStateById };
    });

    if (didUnreadStateChange) {
      persistUnreadStateIfChanged(
        previousSessionStateById,
        get().sessionStateById,
      );
    }
  },

  updateStreamingText: (sessionId, text) => {
    const streamingMessageId =
      get().sessionStateById[sessionId]?.streamingMessageId ?? null;
    if (!streamingMessageId) return;
    get().appendStreamingText(sessionId, streamingMessageId, text);
  },

  updateStreamingThinking: (sessionId, text) => {
    set((state) => {
      const streamingMessageId =
        state.sessionStateById[sessionId]?.streamingMessageId ?? null;
      if (!streamingMessageId) return state;
      const messages = state.messagesBySession[sessionId];
      if (!messages) return state;

      let changed = false;
      const updatedMessages = messages.map((message) => {
        if (message.id !== streamingMessageId) return message;
        const updatedMessage = appendThinkingChunksToMessage(message, [text]);
        changed ||= updatedMessage !== message;
        return updatedMessage;
      });

      if (!changed) return state;

      return {
        messagesBySession: {
          ...state.messagesBySession,
          [sessionId]: updatedMessages,
        },
      };
    });
  },

  startAssistantStreamAfterIntervention: (sessionId) => {
    set((state) => {
      const messages = state.messagesBySession[sessionId];
      if (!messages) return state;

      const current =
        state.sessionStateById[sessionId] ?? createInitialSessionRuntime();
      const interventionMessageId =
        current.pendingInterventionBoundary?.interventionMessageId ??
        findLatestInterventionMessageId(messages);
      if (!interventionMessageId) return state;

      const interventionIndex = messages.findIndex(
        (message) => message.id === interventionMessageId,
      );
      const insertionAnchorIndex =
        interventionIndex >= 0
          ? findInterventionInsertionAnchorIndex(messages, interventionIndex)
          : -1;
      const insertionAnchorId = messages[insertionAnchorIndex]?.id;
      const existingContinuationMessage =
        insertionAnchorIndex >= 0
          ? messages[insertionAnchorIndex + 1]
          : undefined;
      if (
        existingContinuationMessage?.role === "assistant" &&
        existingContinuationMessage.metadata?.completionStatus === "inProgress"
      ) {
        return {
          sessionStateById: {
            ...state.sessionStateById,
            [sessionId]: {
              ...current,
              streamingMessageId: existingContinuationMessage.id,
              pendingInterventionBoundary: null,
            },
          },
        };
      }

      const streamingMessage = messages.find(
        (message) => message.id === current.streamingMessageId,
      );
      const assistantContinuationMessage =
        createAssistantContinuationMessage(streamingMessage);
      const completedMessages = streamingMessage
        ? messages.map((message) =>
            message.id === streamingMessage.id
              ? completeAssistantMessage(message)
              : message,
          )
        : messages;

      return {
        messagesBySession: {
          ...state.messagesBySession,
          [sessionId]: insertionAnchorId
            ? insertMessageAfter(
                completedMessages,
                insertionAnchorId,
                assistantContinuationMessage,
              )
            : [...completedMessages, assistantContinuationMessage],
        },
        sessionStateById: {
          ...state.sessionStateById,
          [sessionId]: {
            ...current,
            streamingMessageId: assistantContinuationMessage.id,
            pendingInterventionBoundary: null,
          },
        },
      };
    });
  },

  // State
  setChatState: (sessionId, chatState) =>
    set((state) => {
      const current =
        state.sessionStateById[sessionId] ?? createInitialSessionRuntime();
      if (current.chatState !== chatState) {
        noteSessionWorkState(sessionId, chatState);
      }
      const isIdle = chatState === "idle";
      const streamingMessageId = isIdle ? null : current.streamingMessageId;
      const pendingInterventionBoundary = isIdle
        ? null
        : current.pendingInterventionBoundary;
      if (
        current.chatState === chatState &&
        current.streamingMessageId === streamingMessageId &&
        current.pendingInterventionBoundary === pendingInterventionBoundary
      ) {
        return state;
      }

      return {
        sessionStateById: {
          ...state.sessionStateById,
          [sessionId]: {
            ...current,
            chatState,
            streamingMessageId,
            pendingInterventionBoundary,
          },
        },
      };
    }),

  setError: (sessionId, error) =>
    set((state) => {
      const current =
        state.sessionStateById[sessionId] ?? createInitialSessionRuntime();
      const clearParkedStream =
        error === null &&
        current.chatState === "error" &&
        current.activeRunId === null &&
        !current.isRunCancellationPending;
      return {
        sessionStateById: {
          ...state.sessionStateById,
          [sessionId]: {
            ...current,
            error,
            // Setting an error parks the session in "error"; clearing it must
            // return that parked state to "idle" so consumers that gate on
            // idle (the message queue, send routing) come back to life.
            // Clearing while in any other live state leaves it untouched.
            chatState: error
              ? ("error" as const)
              : current.chatState === "error"
                ? ("idle" as const)
                : current.chatState,
            ...(clearParkedStream
              ? {
                  streamingMessageId: null,
                  pendingInterventionBoundary: null,
                }
              : {}),
          },
        },
      };
    }),

  setConnected: (isConnected) => set({ isConnected }),

  markSessionRead: (sessionId) => {
    forgetCleanedUpSession(sessionId);
    const previousSessionStateById = get().sessionStateById;
    set((state) => {
      const current =
        state.sessionStateById[sessionId] ?? createInitialSessionRuntime();
      if (!current.hasUnread) {
        return state;
      }
      return {
        sessionStateById: {
          ...state.sessionStateById,
          [sessionId]: {
            ...current,
            hasUnread: false,
          },
        },
      };
    });
    persistUnreadStateIfChanged(
      previousSessionStateById,
      get().sessionStateById,
    );
  },

  markSessionUnread: (sessionId) => {
    forgetCleanedUpSession(sessionId);
    const previousSessionStateById = get().sessionStateById;
    set((state) => {
      const current =
        state.sessionStateById[sessionId] ?? createInitialSessionRuntime();
      if (current.hasUnread) {
        return state;
      }
      return {
        sessionStateById: {
          ...state.sessionStateById,
          [sessionId]: {
            ...current,
            hasUnread: true,
          },
        },
      };
    });
    persistUnreadStateIfChanged(
      previousSessionStateById,
      get().sessionStateById,
    );
  },

  setSessionCleanedUp: (sessionId, cleanedUp) => {
    if (cleanedUp) {
      rememberCleanedUpSession(sessionId);
    } else {
      forgetCleanedUpSession(sessionId);
    }
  },

  isSessionCleanedUp: (sessionId) => cleanedUpSessionIds.has(sessionId),

  pruneUnreadSessions: (liveSessionIds) => {
    const live = new Set(liveSessionIds);
    const previousSessionStateById = get().sessionStateById;
    const staleSessionIds = Object.entries(previousSessionStateById)
      .filter(
        ([sessionId, runtime]) => runtime.hasUnread && !live.has(sessionId),
      )
      .map(([sessionId]) => sessionId);
    if (staleSessionIds.length === 0) return;
    set((state) => {
      const sessionStateById = { ...state.sessionStateById };
      for (const sessionId of staleSessionIds) {
        const runtime = sessionStateById[sessionId];
        if (!runtime?.hasUnread) continue;
        sessionStateById[sessionId] = { ...runtime, hasUnread: false };
      }
      return { sessionStateById };
    });
    persistUnreadStateIfChanged(
      previousSessionStateById,
      get().sessionStateById,
    );
  },

  // Token tracking
  updateTokenState: (sessionId, partial) =>
    set((state) => {
      const current =
        state.sessionStateById[sessionId]?.tokenState ?? INITIAL_TOKEN_STATE;
      return {
        sessionStateById: {
          ...state.sessionStateById,
          [sessionId]: {
            ...(state.sessionStateById[sessionId] ??
              createInitialSessionRuntime()),
            tokenState: mergeTokenState(current, partial),
            hasUsageSnapshot: true,
          },
        },
      };
    }),

  replaceTokenState: (sessionId, tokenState, hasUsageSnapshot = true) =>
    set((state) => ({
      sessionStateById: {
        ...state.sessionStateById,
        [sessionId]: {
          ...(state.sessionStateById[sessionId] ??
            createInitialSessionRuntime()),
          tokenState: { ...tokenState },
          hasUsageSnapshot,
        },
      },
    })),

  resetTokenState: (sessionId) =>
    set((state) => ({
      sessionStateById: {
        ...state.sessionStateById,
        [sessionId]: {
          ...(state.sessionStateById[sessionId] ??
            createInitialSessionRuntime()),
          tokenState: { ...INITIAL_TOKEN_STATE },
          hasUsageSnapshot: false,
        },
      },
    })),

  // Message queue
  enqueueDeferredMessage: (sessionId, payload, deferredState) => {
    const queue = get().queuedMessageBySession[sessionId] ?? [];
    const steeringReview =
      (deferredState as { type?: unknown } | null)?.type === "steering-review";
    if (!steeringReview && queue.some((record) => record.kind === "deferred"))
      return null;
    const record: QueuedMessageRecord = {
      kind: "deferred",
      recordId: crypto.randomUUID(),
      payload: withQueuedRunSettings(sessionId, payload),
      state: deferredState,
    };
    set((state) => ({
      queuedMessageBySession: {
        ...state.queuedMessageBySession,
        [sessionId]: steeringReview ? [record, ...queue] : [...queue, record],
      },
    }));
    persistUnsentMessages(get(), [sessionId]);
    return record;
  },

  updateDeferredMessage: (sessionId, recordId, deferredState) => {
    const queue = get().queuedMessageBySession[sessionId] ?? [];
    const index = queue.findIndex(
      (record) => record.kind === "deferred" && record.recordId === recordId,
    );
    if (index < 0) return false;
    const next = [...queue];
    next[index] = {
      ...queue[index],
      state: deferredState,
    } as QueuedMessageRecord;
    set((state) => ({
      queuedMessageBySession: {
        ...state.queuedMessageBySession,
        [sessionId]: next,
      },
    }));
    persistUnsentMessages(get(), [sessionId]);
    return true;
  },

  deferTransportReadyMessage: (sessionId, recordId, deferredState, payload) => {
    const queue = get().queuedMessageBySession[sessionId] ?? [];
    const index = queue.findIndex(
      (record) =>
        record.kind === "transport-ready" && record.recordId === recordId,
    );
    if (index < 0) return false;
    const record = queue[index];
    const next = [...queue];
    // A replacement payload is the same message prepared for a different send
    // (workspace setup drops its execution prompt), not a re-queue: it keeps
    // the run settings the message was queued under.
    const replacement =
      payload && !payload.runSettings && record.payload.runSettings
        ? { ...payload, runSettings: record.payload.runSettings }
        : payload;
    next[index] = {
      kind: "deferred",
      recordId,
      payload: replacement ?? record.payload,
      state: deferredState,
      ...(record.editing ? { editing: true } : {}),
    };
    set((state) => ({
      queuedMessageBySession: {
        ...state.queuedMessageBySession,
        [sessionId]: next,
      },
    }));
    persistUnsentMessages(get(), [sessionId]);
    return true;
  },

  releaseDeferredMessage: (sessionId, recordId) => {
    const queue = get().queuedMessageBySession[sessionId] ?? [];
    const index = queue.findIndex(
      (record) => record.kind === "deferred" && record.recordId === recordId,
    );
    if (index < 0) return false;
    const record = queue[index];
    const next = [...queue];
    next[index] = {
      kind: "transport-ready",
      recordId,
      payload: record.payload,
      releasedFromDeferred: true,
      ...(record.editing ? { editing: true } : {}),
    };
    set((state) => ({
      queuedMessageBySession: {
        ...state.queuedMessageBySession,
        [sessionId]: next,
      },
    }));
    persistUnsentMessages(get(), [sessionId]);
    return true;
  },

  enqueueTransportReadyMessage: (sessionId, payload) => {
    const record: QueuedMessageRecord = {
      kind: "transport-ready",
      recordId: crypto.randomUUID(),
      payload: withQueuedRunSettings(sessionId, payload),
    };
    set((state) => {
      const queue = state.queuedMessageBySession[sessionId] ?? [];
      // LAWS/CHAT.md: a message of the chat's own (the operator's) waits
      // behind the chat's own messages only. What other sessions and tools
      // sent stays behind it, in the order it arrived: a chat that monitors
      // and agents write to all day would otherwise never reach the
      // operator's message.
      const index = isFlockctlCrossSessionQueuedMessage(record)
        ? queue.length
        : queue.findLastIndex(
            (queued) => !isFlockctlCrossSessionQueuedMessage(queued),
          ) + 1;
      return {
        queuedMessageBySession: {
          ...state.queuedMessageBySession,
          [sessionId]: [
            ...queue.slice(0, index),
            record,
            ...queue.slice(index),
          ],
        },
      };
    });
    persistUnsentMessages(get(), [sessionId]);
    return true;
  },

  updateQueuedMessage: (sessionId, recordId, editedPayload) => {
    const queue = get().queuedMessageBySession[sessionId] ?? [];
    const index = queue.findIndex((record) => record.recordId === recordId);
    if (index < 0) return false;
    const next = [...queue];
    const { editing: _editing, ...record } = queue[index];
    // Editing the text is not re-queueing: the message keeps the run settings
    // it was queued under.
    const editedSnapshot =
      editedPayload.runSettings || !record.payload.runSettings
        ? editedPayload
        : { ...editedPayload, runSettings: record.payload.runSettings };
    const acceptedContent = (value: QueuedMessagePayload) =>
      JSON.stringify([
        value.text,
        value.persona,
        value.attachments,
        value.runSettings,
        value.sendOptions?.systemPrompt,
        value.sendOptions?.executionSystemPrompt,
        value.sendOptions?.capturedPersonaSystemPrompt,
        value.sendOptions?.assistantPrompt,
        value.sendOptions?.acpPromptMetadata,
        value.sendOptions?.initialExecutorIntent,
      ]);
    const payload = {
      ...editedSnapshot,
      // Retry visibility is not a new accepted task. Preserve its receipt join.
      executorRequestKey:
        !_editing &&
        acceptedContent(record.payload) === acceptedContent(editedSnapshot)
          ? record.payload.executorRequestKey
          : `chat:${crypto.randomUUID()}`,
    };
    if (
      record.kind === "deferred" &&
      (record.state as { type?: unknown }).type === "steering-review" &&
      payload.sendOptions
    ) {
      // Editing a held input is explicit review. Give the reviewed send its
      // own identity instead of deduplicating it against uncertain history.
      const {
        delivery: _delivery,
        steeringRequestId: _steeringRequestId,
        distillDeliveryId: _deliveryId,
        ...metadata
      } = payload.sendOptions.userMessageMetadata ?? {};
      const { distillDeliveryId: _promptDeliveryId, ...promptMetadata } =
        payload.sendOptions.acpPromptMetadata ?? {};
      payload.sendOptions = {
        ...payload.sendOptions,
        userMessageMetadata: metadata,
        acpPromptMetadata: promptMetadata,
      };
    }
    const deferredState =
      record.kind === "deferred"
        ? (record.state as { status?: unknown })
        : undefined;
    if (
      record.kind === "deferred" &&
      (deferredState?.status === "held" || deferredState?.status === "failed")
    ) {
      if (!isAdmittedQueuedMessagePayload(payload)) return false;
      next[index] = {
        kind: "transport-ready",
        recordId,
        payload,
        releasedFromDeferred: true,
      };
    } else if (record.kind === "transport-ready") {
      if (!isAdmittedQueuedMessagePayload(payload)) return false;
      next[index] = { ...record, payload };
    } else {
      next[index] = { ...record, payload };
    }
    set((state) => ({
      queuedMessageBySession: {
        ...state.queuedMessageBySession,
        [sessionId]: next,
      },
    }));
    persistUnsentMessages(get(), [sessionId]);
    return true;
  },

  setQueuedMessageEditing: (sessionId, recordId, editing) => {
    const queue = get().queuedMessageBySession[sessionId] ?? [];
    const index = queue.findIndex((record) => record.recordId === recordId);
    if (index < 0) return false;
    const next = [...queue];
    const record = queue[index];
    if (editing) {
      next[index] = { ...record, editing: true };
    } else {
      const { editing: _editing, ...rest } = record;
      next[index] = rest as QueuedMessageRecord;
    }
    set((state) => ({
      queuedMessageBySession: {
        ...state.queuedMessageBySession,
        [sessionId]: next,
      },
    }));
    persistUnsentMessages(get(), [sessionId]);
    return true;
  },

  replaceQueuedMessages: (stored) => {
    const { queues, stopped } = splitStoppedMessages(stored);
    set({
      queuedMessageBySession: queues,
      stoppedMessagesBySession: stopped,
      hasHydratedMessageQueues: true,
    });
  },

  markQueuedMessagesReady: (sessionId) => {
    set((state) => {
      const queue = state.queuedMessageBySession[sessionId];
      if (!queue?.some((record) => record.restored)) return state;
      return {
        queuedMessageBySession: {
          ...state.queuedMessageBySession,
          [sessionId]: queue.map((record) => {
            const { restored: _restored, ...ready } = record;
            return ready as QueuedMessageRecord;
          }),
        },
      };
    });
  },

  restoreUnacceptedQueuedMessage: (sessionId, record) => {
    set((state) => {
      const queue = state.queuedMessageBySession[sessionId] ?? [];
      // A retained or edited record wins. Never replace the latest user intent.
      if (queue.some((entry) => entry.recordId === record.recordId))
        return state;
      return {
        queuedMessageBySession: {
          ...state.queuedMessageBySession,
          [sessionId]: [record, ...queue],
        },
      };
    });
    persistUnsentMessages(get(), [sessionId]);
  },

  setAccountQuotaWaitUntil: (sessionId, until) =>
    set((state) => ({
      sessionStateById: {
        ...state.sessionStateById,
        [sessionId]: {
          ...(state.sessionStateById[sessionId] ??
            createInitialSessionRuntime()),
          accountQuotaWaitUntil: until,
        },
      },
    })),

  dismissQueuedMessage: (sessionId, expectedRecordId) => {
    set((state) => {
      const queue = state.queuedMessageBySession[sessionId] ?? [];
      if (queue.length === 0) return state;
      const next = expectedRecordId
        ? queue.filter((record) => record.recordId !== expectedRecordId)
        : queue.slice(1);
      if (next.length === queue.length) return state;
      if (next.length > 0) {
        return {
          queuedMessageBySession: {
            ...state.queuedMessageBySession,
            [sessionId]: next,
          },
        };
      }
      const { [sessionId]: _, ...rest } = state.queuedMessageBySession;
      return { queuedMessageBySession: rest };
    });
    persistUnsentMessages(get(), [sessionId]);
  },

  stopQueuedMessage: (sessionId, recordId) => {
    const queue = get().queuedMessageBySession[sessionId] ?? [];
    const record = queue.find((entry) => entry.recordId === recordId);
    if (record?.kind !== "transport-ready" || record.editing) return false;
    // One change: a queue owner that reacts to the new first message already
    // finds the stopped one kept.
    set((state) => ({
      queuedMessageBySession: withSessionItems(
        state.queuedMessageBySession,
        sessionId,
        queue.filter((entry) => entry !== record),
      ),
      stoppedMessagesBySession: {
        ...state.stoppedMessagesBySession,
        [sessionId]: [
          ...(state.stoppedMessagesBySession[sessionId] ?? []),
          { recordId, payload: record.payload },
        ],
      },
    }));
    persistUnsentMessages(get(), [sessionId]);
    return true;
  },

  resendStoppedMessage: (sessionId, recordId) => {
    const message = get().stoppedMessagesBySession[sessionId]?.find(
      (entry) => entry.recordId === recordId,
    );
    if (!message) return false;
    get().removeStoppedMessage(sessionId, recordId);
    // Sent now: behind what is queued already, under an identity of its own
    // (the stopped attempt may have left a decision record under the old one),
    // at the chat's current run settings, and shown while it waits.
    const {
      executorRequestKey: _stoppedAttempt,
      runSettings: _runSettings,
      showInComposer: _showInComposer,
      ...payload
    } = message.payload;
    return get().enqueueTransportReadyMessage(sessionId, payload);
  },

  removeStoppedMessage: (sessionId, recordId) => {
    set((state) => {
      const stopped = state.stoppedMessagesBySession[sessionId] ?? [];
      const next = stopped.filter((entry) => entry.recordId !== recordId);
      if (next.length === stopped.length) return state;
      return {
        stoppedMessagesBySession: withSessionItems(
          state.stoppedMessagesBySession,
          sessionId,
          next,
        ),
      };
    });
    persistUnsentMessages(get(), [sessionId]);
  },

  moveQueuedMessage: (sourceSessionId, destinationSessionId, recordId) => {
    const state = get();
    const source = state.queuedMessageBySession[sourceSessionId] ?? [];
    const moved = recordId
      ? source.filter((record) => record.recordId === recordId)
      : source;
    if (moved.length === 0) return false;
    const remaining = recordId
      ? source.filter((record) => record.recordId !== recordId)
      : [];
    const destination =
      state.queuedMessageBySession[destinationSessionId] ?? [];
    set(({ queuedMessageBySession }) => {
      const next = { ...queuedMessageBySession };
      if (remaining.length > 0) {
        next[sourceSessionId] = remaining;
      } else {
        delete next[sourceSessionId];
      }
      next[destinationSessionId] = [...destination, ...moved];
      return { queuedMessageBySession: next };
    });
    persistUnsentMessages(get(), [sourceSessionId, destinationSessionId]);
    return true;
  },

  // Drafts
  setDraft: (sessionId, text) => {
    set((state) => {
      const previousDraft = state.draftsBySession[sessionId] ?? "";
      const hadDraft = previousDraft.length > 0;
      const hasDraft = text.length > 0;
      const nextDraftsBySession = {
        ...state.draftsBySession,
        [sessionId]: text,
      };

      if (hadDraft === hasDraft) {
        return { draftsBySession: nextDraftsBySession };
      }

      const nextNonEmptyDraftSessionIds = new Set(
        state.nonEmptyDraftSessionIds,
      );
      if (hasDraft) {
        nextNonEmptyDraftSessionIds.add(sessionId);
      } else {
        nextNonEmptyDraftSessionIds.delete(sessionId);
      }

      return {
        draftsBySession: nextDraftsBySession,
        nonEmptyDraftSessionIds: nextNonEmptyDraftSessionIds,
      };
    });
    persistDrafts(get().draftsBySession);
  },

  clearDraft: (sessionId) => {
    set((state) => {
      const { [sessionId]: _, ...rest } = state.draftsBySession;
      if (!state.nonEmptyDraftSessionIds.has(sessionId)) {
        return { draftsBySession: rest };
      }

      const nextNonEmptyDraftSessionIds = new Set(
        state.nonEmptyDraftSessionIds,
      );
      nextNonEmptyDraftSessionIds.delete(sessionId);
      return {
        draftsBySession: rest,
        nonEmptyDraftSessionIds: nextNonEmptyDraftSessionIds,
      };
    });
    persistDrafts(get().draftsBySession);
  },

  setSkillDrafts: (sessionId, skills) =>
    set((state) => {
      if (skills.length === 0) {
        const { [sessionId]: _, ...rest } = state.skillDraftsBySession;
        return { skillDraftsBySession: rest };
      }

      return {
        skillDraftsBySession: {
          ...state.skillDraftsBySession,
          [sessionId]: skills,
        },
      };
    }),

  clearSkillDrafts: (sessionId) =>
    set((state) => {
      const { [sessionId]: _, ...rest } = state.skillDraftsBySession;
      return { skillDraftsBySession: rest };
    }),

  setDraftAttachments: (sessionId, attachments) =>
    set((state) => {
      if (attachments.length === 0) {
        const { [sessionId]: _, ...rest } = state.draftAttachmentsBySession;
        return { draftAttachmentsBySession: rest };
      }

      return {
        draftAttachmentsBySession: {
          ...state.draftAttachmentsBySession,
          [sessionId]: attachments,
        },
      };
    }),

  clearDraftAttachments: (sessionId) =>
    set((state) => {
      const { [sessionId]: _, ...rest } = state.draftAttachmentsBySession;
      return { draftAttachmentsBySession: rest };
    }),

  // Session loading (replay)
  setSessionLoading: (sessionId, loading) =>
    set((state) => {
      const next = new Set(state.loadingSessionIds);
      if (loading) {
        // A session being loaded exists again (it was unarchived, or this is a
        // different session that reused nothing but the id space).
        forgetCleanedUpSession(sessionId);
        next.add(sessionId);
      } else {
        next.delete(sessionId);
      }
      return { loadingSessionIds: next };
    }),

  setScrollTargetMessage: (sessionId, messageId, query) =>
    set((state) => ({
      scrollTargetMessageBySession: {
        ...state.scrollTargetMessageBySession,
        [sessionId]: { messageId, query },
      },
    })),

  clearScrollTargetMessage: (sessionId) =>
    set((state) => {
      if (!state.scrollTargetMessageBySession[sessionId]) {
        return state;
      }

      const nextTargets = { ...state.scrollTargetMessageBySession };
      delete nextTargets[sessionId];

      return {
        scrollTargetMessageBySession: nextTargets,
      };
    }),

  promoteSessionId: (draftSessionId, backendSessionId) => {
    const previousSessionStateById = get().sessionStateById;
    set((state) => {
      const { [draftSessionId]: messages, ...remainingMessages } =
        state.messagesBySession;
      const { [draftSessionId]: runtime, ...remainingRuntime } =
        state.sessionStateById;
      const { [draftSessionId]: queuedMessage, ...remainingQueued } =
        state.queuedMessageBySession;
      const destinationQueue = remainingQueued[backendSessionId] ?? [];
      const { [draftSessionId]: stopped, ...remainingStopped } =
        state.stoppedMessagesBySession;
      const { [draftSessionId]: draft, ...remainingDrafts } =
        state.draftsBySession;
      const nonEmptyDraftSessionIds = new Set(state.nonEmptyDraftSessionIds);
      if (nonEmptyDraftSessionIds.delete(draftSessionId) && draft) {
        nonEmptyDraftSessionIds.add(backendSessionId);
      }
      const { [draftSessionId]: skillDrafts, ...remainingSkillDrafts } =
        state.skillDraftsBySession;
      const {
        [draftSessionId]: draftAttachments,
        ...remainingDraftAttachments
      } = state.draftAttachmentsBySession;
      const { [draftSessionId]: scrollTarget, ...remainingTargets } =
        state.scrollTargetMessageBySession;
      const loadingSessionIds = new Set(state.loadingSessionIds);
      const wasLoading = loadingSessionIds.delete(draftSessionId);
      if (wasLoading) {
        loadingSessionIds.add(backendSessionId);
      }

      return {
        messagesBySession: messages
          ? { ...remainingMessages, [backendSessionId]: messages }
          : remainingMessages,
        sessionStateById: runtime
          ? { ...remainingRuntime, [backendSessionId]: runtime }
          : remainingRuntime,
        queuedMessageBySession: queuedMessage?.length
          ? {
              ...remainingQueued,
              [backendSessionId]: [...destinationQueue, ...queuedMessage],
            }
          : remainingQueued,
        stoppedMessagesBySession: stopped
          ? {
              ...remainingStopped,
              [backendSessionId]: [
                ...(remainingStopped[backendSessionId] ?? []),
                ...stopped,
              ],
            }
          : remainingStopped,
        draftsBySession:
          draft !== undefined
            ? { ...remainingDrafts, [backendSessionId]: draft }
            : remainingDrafts,
        nonEmptyDraftSessionIds,
        skillDraftsBySession: skillDrafts
          ? { ...remainingSkillDrafts, [backendSessionId]: skillDrafts }
          : remainingSkillDrafts,
        draftAttachmentsBySession: draftAttachments
          ? {
              ...remainingDraftAttachments,
              [backendSessionId]: draftAttachments,
            }
          : remainingDraftAttachments,
        scrollTargetMessageBySession: scrollTarget
          ? { ...remainingTargets, [backendSessionId]: scrollTarget }
          : remainingTargets,
        loadingSessionIds,
        activeSessionId:
          state.activeSessionId === draftSessionId
            ? backendSessionId
            : state.activeSessionId,
        recentMessageSessionIds: replaceRecentMessageSessionId(
          state.recentMessageSessionIds,
          draftSessionId,
          backendSessionId,
        ),
      };
    });
    persistUnsentMessages(get(), [draftSessionId, backendSessionId]);
    persistDrafts(get().draftsBySession);
    persistUnreadStateIfChanged(
      previousSessionStateById,
      get().sessionStateById,
    );
  },

  // Cleanup
  cleanupSession: (sessionId, { preserveUnsent = false } = {}) => {
    noteSessionWorkState(sessionId, "idle");
    releaseChatSession(sessionId);
    rememberCleanedUpSession(sessionId);
    const previousSessionStateById = get().sessionStateById;
    set((state) => {
      const { [sessionId]: _, ...rest } = state.messagesBySession;
      const { [sessionId]: __, ...remainingSessionState } =
        state.sessionStateById;
      const { [sessionId]: ___, ...remainingQueued } =
        state.queuedMessageBySession;
      const { [sessionId]: _stopped, ...remainingStopped } =
        state.stoppedMessagesBySession;
      const { [sessionId]: ____, ...remainingDrafts } = state.draftsBySession;
      // Home may release an already-empty pending session on every mount.
      // Keep sidebar subscribers stable unless a visible draft was removed.
      let nonEmptyDraftSessionIds = state.nonEmptyDraftSessionIds;
      if (!preserveUnsent && nonEmptyDraftSessionIds.has(sessionId)) {
        nonEmptyDraftSessionIds = new Set(nonEmptyDraftSessionIds);
        nonEmptyDraftSessionIds.delete(sessionId);
      }
      const { [sessionId]: removedSkillDrafts, ...remainingSkillDrafts } =
        state.skillDraftsBySession;
      void removedSkillDrafts;
      const {
        [sessionId]: removedDraftAttachments,
        ...remainingDraftAttachments
      } = state.draftAttachmentsBySession;
      void removedDraftAttachments;
      const { [sessionId]: removedTarget, ...remainingTargets } =
        state.scrollTargetMessageBySession;
      void removedTarget;
      return {
        messagesBySession: rest,
        sessionStateById: remainingSessionState,
        queuedMessageBySession: preserveUnsent
          ? state.queuedMessageBySession
          : remainingQueued,
        stoppedMessagesBySession: preserveUnsent
          ? state.stoppedMessagesBySession
          : remainingStopped,
        draftsBySession: preserveUnsent
          ? state.draftsBySession
          : remainingDrafts,
        nonEmptyDraftSessionIds: preserveUnsent
          ? state.nonEmptyDraftSessionIds
          : nonEmptyDraftSessionIds,
        skillDraftsBySession: preserveUnsent
          ? state.skillDraftsBySession
          : remainingSkillDrafts,
        draftAttachmentsBySession: preserveUnsent
          ? state.draftAttachmentsBySession
          : remainingDraftAttachments,
        scrollTargetMessageBySession: remainingTargets,
        activeSessionId:
          state.activeSessionId === sessionId ? null : state.activeSessionId,
        recentMessageSessionIds: removeRecentMessageSessionId(
          state.recentMessageSessionIds,
          sessionId,
        ),
        isViewingActiveSession:
          state.activeSessionId === sessionId
            ? false
            : state.isViewingActiveSession,
      };
    });
    persistUnsentMessages(get(), [sessionId]);
    persistDrafts(get().draftsBySession);
    persistUnreadStateIfChanged(
      previousSessionStateById,
      get().sessionStateById,
    );
  },
});

export const useChatStore = create<ChatStore>()(
  subscribeWithSelector(createChatStore),
);

// A wave can exceed both limits while all workers are busy. Let reply readers
// and replay continuations run first, then trim once against the latest owners.
let trimScheduled = false;
function scheduleTranscriptTrim(): void {
  if (trimScheduled) return;
  trimScheduled = true;
  setTimeout(() => {
    trimScheduled = false;
    const { messagesBySession, evictedSessionIds } = trimMessageSessionCache(
      useChatStore.getState(),
    );
    if (!evictedSessionIds.length) return;
    useChatStore.setState({ messagesBySession });
    evictedSessionIds.forEach(releaseChatSession);
  }, 0);
}

useChatStore.subscribe((state, previous) => {
  if (
    trimScheduled ||
    (state.sessionStateById === previous.sessionStateById &&
      state.loadingSessionIds === previous.loadingSessionIds)
  )
    return;
  for (const id of Object.keys(state.messagesBySession)) {
    if (
      canEvictSessionMessages(state, id) &&
      !canEvictSessionMessages(previous, id)
    ) {
      scheduleTranscriptTrim();
      return;
    }
  }
});

useChildChatTabsStore.subscribe((state, previous) => {
  const host = useChatStore.getState().activeSessionId;
  if (
    host &&
    previous.activeChildIdBySession[host] &&
    state.activeChildIdBySession[host] !== previous.activeChildIdBySession[host]
  )
    scheduleTranscriptTrim();
});
