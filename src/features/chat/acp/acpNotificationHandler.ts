import {
  adoptSessionRun,
  claimSessionPrompt,
  clearAdoptedSessionRuns,
  getSessionPromptOwner,
  hasLocalSessionPrompt,
  ownsSessionPrompt,
  releaseSessionPrompt,
} from "../lib/sessionPromptOwnership";
import { isSessionRunning } from "../lib/sessionActivity";
import {
  clearWorkspaceToolCallObservations,
  observeWorkspaceToolCall,
} from "./acpWorkspaceObservation";
import type {
  SessionNotification,
  SessionUpdate,
} from "@agentclientprotocol/sdk";
import { i18n } from "@/shared/i18n";
import type { SessionCostBilling, TokenState } from "@/shared/types/chat";
import { createSystemNotificationMessage } from "@/shared/types/messages";
import {
  readUsageCostBilledFlag,
  sessionCostBillingForAmount,
} from "@/features/chat/lib/sessionCostBilling";
import {
  onChatSessionReleased,
  useChatStore,
} from "@/features/chat/stores/chatStore";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import {
  parseAvailableCommands,
  useNativeCommandStore,
} from "@/features/chat/stores/nativeCommandStore";
import {
  bufferReplayTokenState,
  clearReplayBuffer,
  ensureReplayBuffer,
  getBufferedMessage,
  getReplayBuffer,
} from "@/features/chat/hooks/replayBuffer";
import {
  appendSegmentedTextBlockInPlace,
  getAgentMessageSegment,
  rememberTextBlockSegment,
} from "@/features/chat/lib/agentMessageSegments";
import type {
  Message,
  ImageContent,
  MessageContent,
  MessageMetadata,
  TextContent,
  ToolCallLocation,
  ToolKind,
  ToolRequestContent,
  ToolResponseContent,
} from "@/shared/types/messages";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import {
  clearActiveMessageId,
  clearActiveMessageTracking,
  getActiveMessagePreset,
  recordLiveAgentMessageChunk,
} from "@/shared/api/acpActiveMessageTracking";
import type {
  AcpNotificationHandler,
  AcpPermissionAnswerReport,
} from "@/shared/api/acpConnection";
import { acpSessionInfos } from "@/shared/api/acpApi";
import type { HostMessageUsageNotification } from "@/shared/api/hostMessageUsage";
import {
  clearSkillReplayChips,
  handleReplayUserMessageChunk,
} from "./acpSkillReplayChips";
import {
  extractToolStructuredContent,
  extractToolResultText,
  extractToolResultImages,
  findReplayMessageWithToolCall,
  hydrateToolResultImages,
} from "./acpToolCallContent";
import {
  clearReplayAssistantTracking,
  completeReplayAssistantMessage,
  ensureReplayAssistantMessage,
  rememberAgentMessageId,
  getTrackedReplayAssistantMessageId,
} from "./acpReplayAssistant";
import {
  getHostAssistantMessageId,
  getReplayAssistantMessageId,
  getReplayAssistantMetadata,
  getReplayCreated,
  getReplayMessageId,
  getReplayUserMetadata,
} from "@/shared/api/acpReplayMetadata";
import { handleSessionInfoUpdate } from "./acpSessionInfoUpdate";
import {
  CODEX_SUBAGENT_ACTIVITY,
  getParentToolCallId,
  getToolCallIdentity,
  isCodexCollaborationInput,
} from "@/shared/api/acpToolCallIdentity";
import {
  getSubagentToolCallContext,
  resolveSubagentContext,
} from "@/features/chat/lib/subagentToolCalls";
import { applyChatSessionConfigOptionsSnapshot } from "./sessionConfigSnapshotAdapter";
import { logSessionId, perfLog } from "@/shared/lib/perfLog";
import {
  enqueueStreamingTextUpdate,
  enqueueStreamingThinkingUpdate,
  enqueueStreamingTerminalUpdate,
  flushBufferedStreamingUpdatesForSession,
  clearStreamingMessageOwners,
  isStreamingMessageOwnedByCurrentPrompt,
  registerStreamingMessageOwner,
  releaseStreamingSession,
} from "./liveStreamingUpdates";
import { recordTurnElapsedMs } from "@/features/stats/lib/usageLedger";
import { recordAcpSessionUsage } from "@/features/stats/lib/usageRecorder";
import { finishGoalReply } from "@/features/chat-automation/goalRuntime";
import { mergeAcpSessions } from "@/features/chat/lib/acpSessionMapping";
import { isHarnessAgentChat } from "@/features/chat/lib/harnessAgentChat";
import { deliverQueueIntoSelfStartedTurn } from "@/features/chat/lib/selfStartedTurnQueue";
import { isRecord } from "@/shared/lib/isRecord";
import { completeAssistantMessage } from "@/features/chat/lib/messageCompletion";
import {
  observeExecutionOwner,
  isBenchmarkExecutionSession,
  taskBindingId,
} from "@/features/chat/lib/executionOwnership";
import { handleSessionEvent } from "./acpSessionEvents";
import {
  noteSessionUpdate,
  reconcileToolCompletion,
} from "../lib/sessionPulse";
import { setStreamedToolOutputOnMessage } from "../lib/terminalOutput";
import {
  appendTerminalOutput,
  getTerminalOutputData,
  hasTerminalOutput,
} from "./acpTerminalOutput";

// Per-session perf counters for replay streaming.
interface ReplayPerf {
  firstAt: number;
  lastAt: number;
  count: number;
}
const replayPerf = new Map<string, ReplayPerf>();
const loadingLiveUpdates = new Map<string, SessionNotification[]>();
const historyBoundaries = new Map<string, number>();

const REPLAY_YIELD_CHECK_INTERVAL = 64;
const REPLAY_YIELD_BUDGET_MS = 12;

function shouldYieldReplaySlice(
  sliceStartedAt: number,
  processedCount: number,
): boolean {
  if (processedCount % REPLAY_YIELD_CHECK_INTERVAL !== 0) return false;
  // Fake timers replace global setTimeout with a manual clock; never suspend on
  // an unscheduled real-time yield when tests own the clock.
  if ("clock" in globalThis.setTimeout) return false;
  return performance.now() - sliceStartedAt >= REPLAY_YIELD_BUDGET_MS;
}

function yieldReplayToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function abortStaleHistorySnapshot(sessionId: string): false {
  if (!loadingLiveUpdates.has(sessionId)) {
    clearReplayBuffer(sessionId);
    clearReplaySessionTracking(sessionId);
    clearReplayAssistantTracking(sessionId);
    clearSkillReplayChips(sessionId);
  }
  return false;
}

export function beginHistorySnapshot(sessionId: string): void {
  loadingLiveUpdates.set(sessionId, []);
}

export async function acceptHistorySnapshot(
  sessionId: string,
  page: import("@/shared/api/acpHistory").HistoryPage,
): Promise<boolean> {
  const live = loadingLiveUpdates.get(sessionId);
  if (!live) return false;
  clearReplayBuffer(sessionId);
  clearReplaySessionTracking(sessionId);
  clearReplayAssistantTracking(sessionId);
  clearSkillReplayChips(sessionId);
  ensureReplayBuffer(sessionId);
  const started = performance.now();
  let sliceStartedAt = started;
  let processed = 0;
  for (const event of page.events) {
    if (loadingLiveUpdates.get(sessionId) !== live)
      return abortStaleHistorySnapshot(sessionId);
    await handleReplay(sessionId, event.update);
    reconcileToolCompletion(sessionId, event.update);
    settleAutonomousReply(sessionId, event.update);
    processed += 1;
    if (shouldYieldReplaySlice(sliceStartedAt, processed)) {
      await yieldReplayToEventLoop();
      if (loadingLiveUpdates.get(sessionId) !== live)
        return abortStaleHistorySnapshot(sessionId);
      sliceStartedAt = performance.now();
    }
  }
  // Notifications are published only after commit. Rows at or below the
  // snapshot's boundary have already been replayed, even if delivered later.
  for (let index = 0; index < live.length; index++) {
    if (loadingLiveUpdates.get(sessionId) !== live)
      return abortStaleHistorySnapshot(sessionId);
    const update = live[index].update;
    const meta = update._meta?.distill;
    const id = isRecord(meta) ? meta.eventId : undefined;
    if (typeof id === "number" && id <= page.highWaterEventId) continue;
    await handleReplay(sessionId, update);
    settleAutonomousReply(sessionId, update);
    processed += 1;
    if (shouldYieldReplaySlice(sliceStartedAt, processed)) {
      await yieldReplayToEventLoop();
      if (loadingLiveUpdates.get(sessionId) !== live)
        return abortStaleHistorySnapshot(sessionId);
      sliceStartedAt = performance.now();
    }
  }
  loadingLiveUpdates.delete(sessionId);
  historyBoundaries.set(sessionId, page.highWaterEventId);
  replayPerf.set(sessionId, {
    firstAt: started,
    lastAt: performance.now(),
    count: page.events.length,
  });
  return true;
}

export async function failHistorySnapshot(sessionId: string): Promise<void> {
  const live = loadingLiveUpdates.get(sessionId) ?? [];
  loadingLiveUpdates.delete(sessionId);
  for (const event of live) {
    await handleLive(sessionId, event.update);
    settleAutonomousReply(sessionId, updateOf(event));
  }
}

function updateOf(notification: SessionNotification): SessionUpdate {
  return notification.update;
}

/** Older pages use an isolated replay buffer and never publish old session state. */
export async function parseHistoryPage(
  sessionId: string,
  events: SessionNotification[],
  cursor: number,
): Promise<Message[]> {
  const bufferId = `${sessionId}:history:${cursor}`;
  let sliceStartedAt = performance.now();
  let processed = 0;
  try {
    for (const event of events) {
      if (
        [
          "session_info_update",
          "config_option_update",
          "usage_update",
        ].includes(event.update.sessionUpdate)
      )
        continue;
      await handleReplay(bufferId, event.update, sessionId);
      processed += 1;
      if (shouldYieldReplaySlice(sliceStartedAt, processed)) {
        await yieldReplayToEventLoop();
        sliceStartedAt = performance.now();
      }
    }
    completeReplayAssistantMessage(bufferId);
    return getReplayBuffer(bufferId) ?? [];
  } finally {
    clearReplayBuffer(bufferId);
    clearReplaySessionTracking(bufferId);
    clearReplayAssistantTracking(bufferId);
    clearSkillReplayChips(bufferId);
  }
}
interface ReplayAgentBoundaryCandidate {
  messageId: string;
  precedingAssistantMessageId: string | null;
}
const pendingReplayAgentBoundaryCandidates = new Map<
  string,
  ReplayAgentBoundaryCandidate[]
>();
const replayAssistantMessageIds = new Map<string, string>();
const replayAgentBoundaryActive = new Set<string>();
interface ReplayToolLocation {
  msg: Message;
  index: number;
}
const replayToolLocations = new Map<string, Map<string, ReplayToolLocation>>();

function rememberReplayToolLocation(
  sessionId: string,
  toolCallId: string,
  msg: Message,
  index: number,
): void {
  let byTool = replayToolLocations.get(sessionId);
  if (!byTool) {
    byTool = new Map();
    replayToolLocations.set(sessionId, byTool);
  }
  byTool.set(toolCallId, { msg, index });
}

function findReplayToolLocation(
  sessionId: string,
  toolCallId: string,
): ReplayToolLocation | undefined {
  const cached = replayToolLocations.get(sessionId)?.get(toolCallId);
  const cachedBlock = cached?.msg.content[cached.index];
  if (
    cached &&
    cachedBlock?.type === "toolRequest" &&
    cachedBlock.id === toolCallId
  ) {
    return cached;
  }
  const msg = findReplayMessageWithToolCall(sessionId, toolCallId);
  if (!msg) return undefined;
  const index = msg.content.findIndex(
    (c) => c.type === "toolRequest" && c.id === toolCallId,
  );
  if (index < 0) return undefined;
  rememberReplayToolLocation(sessionId, toolCallId, msg, index);
  return { msg, index };
}

/** Child tool calls belong to the agent that launched them. Resolve the
 * launch by id, since concurrent agents can interleave their updates. */
function toolSubagentContext(
  sessionId: string,
  update: SessionUpdate,
  toolName: string | undefined,
  args: Record<string, unknown>,
  source: "live" | "replay",
) {
  const direct = getSubagentToolCallContext(toolName, args);
  if (
    direct &&
    toolName !== CODEX_SUBAGENT_ACTIVITY &&
    (toolName === "spawn_agent" || !isCodexCollaborationInput(args))
  )
    return direct;
  const parentId = getParentToolCallId(update);
  if (parentId) {
    let parent: MessageContent | undefined;
    if (source === "replay") {
      const location = findReplayToolLocation(sessionId, parentId);
      parent = location?.msg.content[location.index];
    } else {
      const owner = findLiveMessageIdWithToolCall(sessionId, parentId);
      if (owner) parent = findLiveToolRequest(sessionId, owner, parentId);
    }
    if (
      parent?.type === "toolRequest" &&
      (parent.toolName === "Agent" || parent.toolName === "Task")
    ) {
      return getSubagentToolCallContext(parent.toolName, parent.arguments);
    }
  }
  return (
    resolveSubagentContext(
      toolName,
      args,
      source === "replay"
        ? (getReplayBuffer(sessionId) ?? [])
        : (useChatStore.getState().messagesBySession[sessionId] ?? []),
    ) ?? direct
  );
}

/** The replay bookkeeping above, for one session. */
function clearReplaySessionTracking(sessionId: string): void {
  replayPerf.delete(sessionId);
  pendingReplayAgentBoundaryCandidates.delete(sessionId);
  replayAssistantMessageIds.delete(sessionId);
  replayAgentBoundaryActive.delete(sessionId);
  replayToolLocations.delete(sessionId);
}

/**
 * A replay ends when its loader clears the session's loading flag, whether the
 * history was committed to the transcript or discarded. The bookkeeping above
 * only means something while that replay runs: left behind, it kept an entry
 * per chat ever opened, and the next load of the same chat started from the
 * last one's boundary candidates and timings instead of a clean slate. The
 * loader reads the replay's timings before it clears the flag.
 */
useChatStore.subscribe(
  (state) => state.loadingSessionIds,
  (loadingSessionIds, previousLoadingSessionIds) => {
    for (const sessionId of previousLoadingSessionIds) {
      if (!loadingSessionIds.has(sessionId)) {
        clearReplaySessionTracking(sessionId);
      }
    }
  },
);

function enqueueReplayAgentBoundaryCandidate(
  sessionId: string,
  messageId: string,
): void {
  const candidates = pendingReplayAgentBoundaryCandidates.get(sessionId) ?? [];
  if (!candidates.some((candidate) => candidate.messageId === messageId)) {
    candidates.push({
      messageId,
      precedingAssistantMessageId:
        replayAssistantMessageIds.get(sessionId) ?? null,
    });
    pendingReplayAgentBoundaryCandidates.set(sessionId, candidates);
  }
  replayAgentBoundaryActive.delete(sessionId);
}

function removeReplayAgentBoundaryCandidate(
  sessionId: string,
  messageId: string,
): void {
  const candidates = pendingReplayAgentBoundaryCandidates.get(sessionId);
  if (!candidates?.some((candidate) => candidate.messageId === messageId)) {
    return;
  }
  const remainingCandidates = candidates.filter(
    (candidate) => candidate.messageId !== messageId,
  );
  if (remainingCandidates.length === 0) {
    pendingReplayAgentBoundaryCandidates.delete(sessionId);
  } else {
    pendingReplayAgentBoundaryCandidates.set(sessionId, remainingCandidates);
  }
}

function handleReplayAssistantBoundary(
  sessionId: string,
  update: SessionUpdate,
): void {
  const replayMessageId = getReplayAssistantMessageId(update);
  const assistantMessageId =
    replayMessageId ?? replayAssistantMessageIds.get(sessionId) ?? "anonymous";
  const previousAssistantMessageId =
    replayAssistantMessageIds.get(sessionId) ?? null;
  const isNewAssistantMessage =
    previousAssistantMessageId !== assistantMessageId;
  const isInterventionBoundary = isRunInterventionBoundary(update);

  if (!isInterventionBoundary) {
    replayAgentBoundaryActive.delete(sessionId);
    if (isNewAssistantMessage) {
      const candidates = pendingReplayAgentBoundaryCandidates.get(sessionId);
      const remainingCandidates = candidates?.filter(
        (candidate) =>
          candidate.precedingAssistantMessageId !== previousAssistantMessageId,
      );
      if (remainingCandidates?.length) {
        pendingReplayAgentBoundaryCandidates.set(
          sessionId,
          remainingCandidates,
        );
      } else {
        pendingReplayAgentBoundaryCandidates.delete(sessionId);
      }
    }
    replayAssistantMessageIds.set(sessionId, assistantMessageId);
    return;
  }

  replayAssistantMessageIds.set(sessionId, assistantMessageId);
  if (replayAgentBoundaryActive.has(sessionId)) return;
  replayAgentBoundaryActive.add(sessionId);

  const candidates = pendingReplayAgentBoundaryCandidates.get(sessionId);
  const deliveredCandidate = candidates?.shift();
  if (!candidates || candidates.length === 0) {
    pendingReplayAgentBoundaryCandidates.delete(sessionId);
  }
  if (!deliveredCandidate) return;

  const deliveredMessage = getReplayBuffer(sessionId)?.find(
    (message) => message.id === deliveredCandidate.messageId,
  );
  if (deliveredMessage) {
    deliveredMessage.metadata = {
      ...deliveredMessage.metadata,
      delivery: "steer",
    };
  }
}

/**
 * The host saves a steered prompt before echoing its first block live, so a
 * load that overlaps the echo sees that block twice: once from the log, once
 * as the live boundary. The seen blocks live with the replay buffer, so every
 * load starts with a clean slate.
 */
const replayedSteerBlocks = new WeakMap<object, Set<string>>();

function isRepeatedReplaySteerBlock(
  sessionId: string,
  messageId: string,
  content: unknown,
): boolean {
  const buffer = ensureReplayBuffer(sessionId);
  let seen = replayedSteerBlocks.get(buffer);
  if (!seen) {
    seen = new Set();
    replayedSteerBlocks.set(buffer, seen);
  }
  const key = `${messageId}\0${JSON.stringify(content)}`;
  if (seen.has(key)) {
    return true;
  }
  seen.add(key);
  return false;
}

function rawInputToArguments(rawInput: unknown): Record<string, unknown> {
  return isRecord(rawInput) ? rawInput : {};
}

function toolKindFromUpdate(update: SessionUpdate): ToolKind | undefined {
  const record: Record<string, unknown> = update;
  const value = record.kind;
  return typeof value === "string" ? (value as ToolKind) : undefined;
}

function locationsFromUpdate(
  update: SessionUpdate,
): ToolCallLocation[] | undefined {
  const record: Record<string, unknown> = update;
  const value = record.locations;
  if (!Array.isArray(value)) return undefined;

  return value
    .filter(
      (location): location is { path: string; line?: number | null } =>
        isRecord(location) && typeof location.path === "string",
    )
    .map((location) => ({
      path: location.path,
      ...(typeof location.line === "number" || location.line === null
        ? { line: location.line }
        : {}),
    }));
}

type ToolCallUpdatePatch = Pick<
  Partial<ToolRequestContent>,
  "toolKind" | "locations" | "arguments"
>;

/**
 * The tool input an update carries, when it carries one.
 *
 * A bridge may open a call before it knows the input and send the input in a
 * later `tool_call_update`: claude-agent-acp opens every Bash call as
 * "Terminal" with an empty `rawInput`, and the command and its one-line
 * description arrive with the next update. An empty record says nothing and
 * never replaces what is already known.
 */
function argumentsFromUpdate(
  update: SessionUpdate,
): Record<string, unknown> | undefined {
  const record: Record<string, unknown> = update;
  const input = rawInputToArguments(record.rawInput);
  return Object.keys(input).length > 0 ? input : undefined;
}

function toolCallUpdatePatch(update: SessionUpdate): ToolCallUpdatePatch {
  const toolKind = toolKindFromUpdate(update);
  const locations = locationsFromUpdate(update);
  const toolArguments = argumentsFromUpdate(update);

  return {
    ...(toolKind ? { toolKind } : {}),
    ...(locations ? { locations } : {}),
    ...(toolArguments ? { arguments: toolArguments } : {}),
  };
}

/**
 * The patch to apply onto a tool request that already exists.
 *
 * `other` is ACP's default kind — "no better category" — so an update that
 * carries it after the `tool_call` already named a specific kind is saying
 * less, not correcting itself, and the specific kind stays. The grok bridge
 * does exactly this: its `list_dir` arrives as `kind: "list"` (off-spec, but
 * clearly a read) and every following `tool_call_update` says `other`. Letting
 * the update win turned a directory listing into "the conductor changed
 * something itself" and picked the generic icon for a call the bridge had
 * classified.
 */
function toolCallUpdatePatchFor(
  update: SessionUpdate,
  existing: Pick<ToolRequestContent, "toolKind"> | undefined,
): ToolCallUpdatePatch {
  const patch = toolCallUpdatePatch(update);
  const keepsSpecificKind =
    patch.toolKind === "other" &&
    existing?.toolKind !== undefined &&
    existing.toolKind !== "other";
  if (!keepsSpecificKind) return patch;
  const { toolKind: _vaguerKind, ...rest } = patch;
  return rest;
}

const autonomousOwners = new Map<string, { runId: string; owner: symbol }>();

function forgetAutonomousOwner(sessionId: string): void {
  const current = autonomousOwners.get(sessionId);
  if (current) releaseSessionPrompt(sessionId, current.owner);
  autonomousOwners.delete(sessionId);
}

// The finish may reach the renderer in a snapshot before its live copy.
// Only the follow-up that still owns this chat can settle it.
function settleAutonomousReply(sessionId: string, update: SessionUpdate): void {
  const meta = update._meta?.distill;
  if (
    !isRecord(meta) ||
    meta.autonomousFinished !== true ||
    meta.autonomous !== true
  )
    return;
  const current = autonomousOwners.get(sessionId);
  if (
    !current ||
    current.runId !== meta.runId ||
    !ownsSessionPrompt(sessionId, current.owner)
  )
    return;
  flushBufferedStreamingUpdatesForSession(sessionId, { flushSubtitle: true });
  const store = useChatStore.getState();
  const replyId = meta.assistantMessageId;
  if (typeof replyId === "string") {
    if (getTrackedReplayAssistantMessageId(sessionId) === replyId) {
      completeReplayAssistantMessage(sessionId);
    }
    store.updateMessage(sessionId, replyId, completeAssistantMessage);
    finishGoalReply(
      sessionId,
      getBufferedMessage(sessionId, replyId) ??
        store.messagesBySession[sessionId]?.find(
          (message) => message.id === replyId,
        ),
    );
  }
  forgetAutonomousOwner(sessionId);
  store.setChatState(sessionId, "idle");
  store.settleActiveRun(sessionId);
}

/** The updates that are a turn's own work, not session bookkeeping. */
function isAdoptableTurnUpdate(update: SessionUpdate): boolean {
  return (
    update.sessionUpdate === "agent_message_chunk" ||
    update.sessionUpdate === "agent_thought_chunk" ||
    update.sessionUpdate === "tool_call" ||
    update.sessionUpdate === "tool_call_update" ||
    update.sessionUpdate === "plan"
  );
}

export async function handleSessionNotification(
  notification: SessionNotification,
): Promise<void> {
  observeExecutionOwner(
    notification.sessionId,
    notification._meta?.executionOwner ??
      notification.update._meta?.executionOwner,
  );
  const sessionId = notification.sessionId;
  const { update } = notification;
  if (isAtHistoryBoundary(sessionId, update)) return;
  const captured = loadingLiveUpdates.get(sessionId);
  if (!captured && isReplayNotification(sessionId, update)) {
    const sid = logSessionId(sessionId);
    let perf = replayPerf.get(sessionId);
    const now = performance.now();
    if (!perf) {
      perf = { firstAt: now, lastAt: now, count: 0 };
      replayPerf.set(sessionId, perf);
      perfLog(`[perf:replay] ${sid} first notification received`);
    }
    perf.lastAt = now;
    perf.count += 1;
    await handleReplay(sessionId, update);
  } else {
    // Usage is recorded only while the turn is live. Replay re-feeds every
    // `usage_update` the host persisted, and the ledger would take each one
    // as activity happening now: `lastActivityAt` jumps to today (Stats moves
    // the whole chat into today's bucket) and the whole ledger is serialized
    // to localStorage once per replayed turn. The chat's own token/cost
    // display is restored by `handleShared` on the replay path instead.
    recordUsageNotification(sessionId, update);
    observeWorkspaceToolCall(sessionId, update);
    // Loading a chat also sends status and task metadata. Only the agent's
    // own work counts, including work arriving while we take a snapshot.
    if (isAdoptableTurnUpdate(update) && !isRunInterventionBoundary(update)) {
      noteSessionUpdate(sessionId, update);
    }
    if (captured) {
      captured.push(notification);
      return;
    }
    if (update.sessionUpdate === "agent_message_chunk") {
      recordLiveAgentMessageChunk(sessionId);
    }
    const hostMeta = isRecord(update._meta?.distill)
      ? update._meta.distill
      : null;
    const autonomous = hostMeta?.autonomous === true;
    const hostRunId =
      hostMeta !== null && typeof hostMeta.runId === "string"
        ? hostMeta.runId
        : null;
    if (autonomous && typeof hostMeta.runId === "string") {
      const previous = autonomousOwners.get(sessionId);
      if (previous?.runId !== hostMeta.runId) {
        // A provider follow-up can beat the foreground prompt's response back
        // to the renderer. Transfer stream ownership before its finally block
        // runs, so that old completion cannot settle the new reply.
        flushBufferedStreamingUpdatesForSession(sessionId, {
          flushSubtitle: true,
        });
        const store = useChatStore.getState();
        const priorMessage =
          store.getSessionRuntime(sessionId).streamingMessageId;
        if (priorMessage)
          store.updateMessage(
            sessionId,
            priorMessage,
            completeAssistantMessage,
          );
        if (priorMessage)
          finishGoalReply(
            sessionId,
            store.messagesBySession[sessionId]?.find(
              (message) => message.id === priorMessage,
            ),
          );
        store.setStreamingMessageId(sessionId, null);
        clearActiveMessageId(sessionId);
        autonomousOwners.set(sessionId, {
          runId: hostMeta.runId,
          owner: claimSessionPrompt(sessionId, "host"),
        });
      } else if (!ownsSessionPrompt(sessionId, previous.owner)) {
        // Cancellation or a newer send already owns this surface.
        return;
      }
      useChatStore.getState().setActiveRunId(sessionId, hostMeta.runId);
      useChatStore.getState().setChatState(sessionId, "streaming");
    } else if (
      hostRunId !== null &&
      isAdoptableTurnUpdate(update) &&
      taskBindingId(sessionId) === null &&
      getSessionPromptOwner(sessionId) === null
    ) {
      // A turn the host is running that no prompt of this renderer owns: the
      // prompt went out before a reload, or from another frontend. The host's
      // own updates say the work is on, so the chat shows it as running and
      // offers Stop instead of looking idle while its sends queue up. The
      // host's settlement (`activeRunId: null`) ends the adoption.
      adoptSessionRun(sessionId, hostRunId);
      const store = useChatStore.getState();
      store.setActiveRunId(sessionId, hostRunId);
      if (!isSessionRunning(store.getSessionRuntime(sessionId).chatState)) {
        store.setChatState(sessionId, "streaming");
      }
    }
    await handleLive(sessionId, update);
    if (
      autonomous &&
      hostMeta.autonomousFinished !== true &&
      hostRunId !== null &&
      isAdoptableTurnUpdate(update)
    ) {
      // A turn the agent started by itself does not hold the chat's queue.
      // Its own work, not its status, says the bridge knows the turn by now.
      deliverQueueIntoSelfStartedTurn(sessionId, hostRunId);
    }
    if (autonomous) settleAutonomousReply(sessionId, update);
  }
}

// A load can be queued before the local prompt takes ownership. Until the
// host snapshot actually starts, its committed live events must still reach
// the timeline. Legacy replay notifications have no live event id.
function isReplayNotification(
  sessionId: string,
  update: { _meta?: Record<string, unknown> | null },
): boolean {
  if (!useChatStore.getState().loadingSessionIds.has(sessionId)) return false;
  const meta = update._meta?.distill;
  if (!isRecord(meta) || typeof meta.eventId !== "number") return true;
  if (hasLocalSessionPrompt(sessionId)) return false;
  const followup = autonomousOwners.get(sessionId);
  return (
    !followup ||
    followup.runId !== meta.runId ||
    !ownsSessionPrompt(sessionId, followup.owner)
  );
}

function isAtHistoryBoundary(
  sessionId: string,
  update: { _meta?: Record<string, unknown> | null },
): boolean {
  const meta = update._meta?.distill;
  return (
    isRecord(meta) &&
    typeof meta.eventId === "number" &&
    meta.eventId <= (historyBoundaries.get(sessionId) ?? 0)
  );
}

/** Per-turn deltas use the host extension, not ACP's cumulative usage update. */
export async function handleMessageUsageNotification(
  notification: HostMessageUsageNotification,
): Promise<void> {
  const { sessionId, update } = notification;
  observeExecutionOwner(
    sessionId,
    notification._meta?.executionOwner ?? update._meta?.executionOwner,
  );
  // A snapshot request buffers genuinely live notifications while loading.
  // Count their usage once on arrival; there is no transcript row to replay.
  // An ordinary history load, or an already committed boundary, is not use.
  if (
    isAtHistoryBoundary(sessionId, update) ||
    (!loadingLiveUpdates.has(sessionId) &&
      isReplayNotification(sessionId, update))
  ) {
    return;
  }
  recordMessageUsageNotification(sessionId, update.usage);
}

export function getReplayPerf(
  sessionId: string,
): { count: number; spanMs: number } | null {
  const perf = replayPerf.get(sessionId);
  if (!perf) return null;
  return { count: perf.count, spanMs: perf.lastAt - perf.firstAt };
}

export function clearReplayPerf(sessionId: string): void {
  replayPerf.delete(sessionId);
}

function getChunkMessageId(update: SessionUpdate): string | null {
  return "messageId" in update && typeof update.messageId === "string"
    ? update.messageId
    : null;
}

/**
 * The assistant message a live agent-side update streams into: the reply id
 * the host stamps on every update of a turn (`hostTurn`), otherwise the ACP
 * chunk's own `messageId` when the agent sends one.
 *
 * In that order, the same as a replay reads them (`getReplayAssistantMessageId`
 * says why): a reply that streamed under one id and came back from the log
 * under another was a new reply to everything that remembers replies by id,
 * and its wave plan was admitted a second time.
 */
interface LiveAssistantMessageId {
  id: string;
  hostTurn: boolean;
}

function getLiveAssistantMessageId(
  update: SessionUpdate,
): LiveAssistantMessageId | null {
  const hostMessageId = getHostAssistantMessageId(update);
  if (hostMessageId) {
    return { id: hostMessageId, hostTurn: true };
  }
  const chunkMessageId = getChunkMessageId(update);
  return chunkMessageId ? { id: chunkMessageId, hostTurn: false } : null;
}

function isRunInterventionBoundary(update: SessionUpdate): boolean {
  const record: Record<string, unknown> = update;
  const meta = record._meta;
  if (!isRecord(meta)) {
    return false;
  }
  // The host marks a mid-run steer echo as the intervention boundary.
  const host = meta.distill;
  return isRecord(host) && host.steer === true;
}

function markSteerDelivered(sessionId: string, update: SessionUpdate): void {
  const store = useChatStore.getState();
  const messages = store.messagesBySession[sessionId];
  const deliveredMessageId =
    update.sessionUpdate === "user_message_chunk"
      ? getChunkMessageId(update)
      : null;
  const messageId =
    deliveredMessageId &&
    messages?.some((message) => message.id === deliveredMessageId)
      ? deliveredMessageId
      : messages?.find(
          // Goose picks up queued steers in request order. Match a boundary
          // that beats its response to the oldest steer still awaiting pickup
          // rather than the latest session-wide intervention boundary.
          (message) =>
            message.role === "user" &&
            message.metadata?.delivery === "steering",
        )?.id;
  if (!messageId) return;

  const resolvedMessageId = deliveredMessageId ?? messageId;
  store.replaceMessageId(sessionId, messageId, resolvedMessageId);
  store.updateMessage(sessionId, resolvedMessageId, (message) => ({
    ...message,
    metadata: {
      ...message.metadata,
      delivery: "steer",
    },
  }));
  store.setPendingInterventionBoundary(sessionId, {
    interventionMessageId: resolvedMessageId,
  });
}

function getReplayAssistantMessageMetadata(
  sessionId: string,
  update: SessionUpdate,
): Pick<MessageMetadata, "personaId" | "personaName"> | undefined {
  const updateMetadata = getReplayAssistantMetadata(update);
  if (updateMetadata) {
    return updateMetadata;
  }

  const personaId = useChatSessionStore
    .getState()
    .getSession(sessionId)?.personaId;
  if (!personaId) {
    return undefined;
  }

  const personaName = useAgentStore
    .getState()
    .getPersonaById(personaId)?.displayName;
  return {
    personaId,
    ...(personaName ? { personaName } : {}),
  };
}

/**
 * Thought chunks are token deltas: the bridges the app hosts stream reasoning
 * the same way they stream text, and the host persists every chunk verbatim,
 * so replay re-feeds those deltas. They are appended as they arrive — a delta
 * that repeats the tail of the reasoning so far (a second `1` after `…201`, a
 * closing `)` after `…(baz)`) is real text, not a duplicate.
 */
function upsertThinkingContent(content: MessageContent[], text: string): void {
  const last = content[content.length - 1];
  if (last?.type !== "thinking") {
    content.push({ type: "thinking", text });
    return;
  }

  last.text += text;
}

/**
 * Images a tool returned inline go to the message at once, in stream order.
 * Only a tool that named an image file waits for the file's bytes, and those
 * land after whatever the stream delivered meanwhile.
 */
function appendToolResultImages(
  update: Extract<
    SessionUpdate,
    { sessionUpdate: "tool_call" | "tool_call_update" }
  >,
  sink: (images: ImageContent[]) => void,
): Promise<void> | undefined {
  const images = extractToolResultImages(update);
  if (images.length === 0) return undefined;
  const inline = images.filter(
    (image): image is ImageContent =>
      typeof image.data === "string" && image.data.length > 0,
  );
  if (inline.length === images.length) {
    sink(inline);
    return undefined;
  }
  return hydrateToolResultImages(images).then((loaded) => {
    if (loaded.length > 0) sink(loaded);
  });
}

// Only the host can stamp replies to an admitted plugin job. Preserve tools,
// usage, failures and run lifecycle even when the reply text is private.
function isPluginActivityReply(update: SessionUpdate): boolean {
  return (
    (update.sessionUpdate === "agent_message_chunk" ||
      update.sessionUpdate === "agent_thought_chunk") &&
    typeof hostMeta(update)?.pluginActivity === "string"
  );
}

async function handleReplay(
  sessionId: string,
  update: SessionUpdate,
  sourceSessionId = sessionId,
): Promise<void> {
  if (handleSessionEvent(sessionId, update, true)) return;
  if (isPluginActivityReply(update)) return;
  switch (update.sessionUpdate) {
    case "agent_message_chunk": {
      handleReplayAssistantBoundary(sessionId, update);
      const msg = ensureReplayAssistantMessage(
        sessionId,
        getReplayAssistantMessageId(update),
        getReplayCreated(update),
        getReplayAssistantMessageMetadata(sourceSessionId, update),
      );
      rememberAgentMessageId(msg, getChunkMessageId(update));
      if (update.content.type === "text" && "text" in update.content) {
        const segment = getAgentMessageSegment(update);
        const last = msg.content[msg.content.length - 1];
        if (last?.type === "text") {
          appendSegmentedTextBlockInPlace(last, update.content.text, segment);
        } else {
          const block: TextContent = {
            type: "text",
            text: update.content.text,
          };
          rememberTextBlockSegment(block, segment);
          msg.content.push(block);
        }
      } else if (update.content.type === "image") {
        msg.content.push({ ...update.content });
      }
      break;
    }

    case "agent_thought_chunk": {
      handleReplayAssistantBoundary(sessionId, update);
      if (update.content.type === "text" && "text" in update.content) {
        const msg = ensureReplayAssistantMessage(
          sessionId,
          getReplayAssistantMessageId(update),
          getReplayCreated(update),
          getReplayAssistantMessageMetadata(sourceSessionId, update),
        );
        rememberAgentMessageId(msg, getChunkMessageId(update));
        upsertThinkingContent(msg.content, update.content.text);
      }
      break;
    }

    case "user_message_chunk": {
      completeReplayAssistantMessage(sessionId);
      replayAssistantMessageIds.delete(sessionId);
      replayAgentBoundaryActive.delete(sessionId);
      if (update.content.type !== "text" && update.content.type !== "image") {
        break;
      }
      const messageId = getReplayMessageId(update) ?? crypto.randomUUID();
      const metadata = getReplayUserMetadata(update);
      if (
        metadata?.delivery === "steer" &&
        isRepeatedReplaySteerBlock(sessionId, messageId, update.content)
      ) {
        break;
      }
      const plugin = hostMeta(update)?.pluginActivity;
      if (typeof plugin === "string") {
        const buffer = ensureReplayBuffer(sessionId);
        if (!getBufferedMessage(sessionId, messageId)) {
          const activity = createSystemNotificationMessage(
            i18n.t("plugins:notifications.activity", { plugin }),
          );
          activity.metadata = { ...activity.metadata, pluginActivity: true };
          activity.id = messageId;
          activity.created = getReplayCreated(update) ?? activity.created;
          buffer.push(activity);
        }
        break;
      }
      handleReplayUserMessageChunk(
        sessionId,
        messageId,
        update.content,
        getReplayCreated(update),
        metadata,
      );
      if (metadata?.delivery === "steer") {
        removeReplayAgentBoundaryCandidate(sessionId, messageId);
      } else {
        enqueueReplayAgentBoundaryCandidate(sessionId, messageId);
      }
      break;
    }

    case "tool_call": {
      handleReplayAssistantBoundary(sessionId, update);
      const created = getReplayCreated(update);
      const identity = getToolCallIdentity(update);
      const chainSummary = undefined;
      const msg = ensureReplayAssistantMessage(
        sessionId,
        getReplayAssistantMessageId(update),
        created,
        getReplayAssistantMessageMetadata(sourceSessionId, update),
      );
      const replayArguments = rawInputToArguments(update.rawInput);
      const replaySubagentContext = toolSubagentContext(
        sessionId,
        update,
        identity.toolName,
        replayArguments,
        "replay",
      );
      const terminalData = getTerminalOutputData(update);
      msg.content.push({
        type: "toolRequest",
        id: update.toolCallId,
        name: update.title,
        ...identity,
        arguments: replayArguments,
        status: update.status ?? "in_progress",
        ...toolCallUpdatePatch(update),
        startedAt: created ?? Date.now(),
        ...(terminalData ? { terminalOutput: terminalData } : {}),
        ...(chainSummary ? { chainSummary } : {}),
        ...(replaySubagentContext ?? {}),
      });
      rememberReplayToolLocation(
        sessionId,
        update.toolCallId,
        msg,
        msg.content.length - 1,
      );
      break;
    }

    case "tool_call_update": {
      handleReplayAssistantBoundary(sessionId, update);
      const created = getReplayCreated(update);
      const replayMessageId = getReplayAssistantMessageId(update);
      const identity = getToolCallIdentity(update);
      const chainSummary = undefined;
      const trackedMessageId = getTrackedReplayAssistantMessageId(sessionId);
      const replayMsg = replayMessageId
        ? getBufferedMessage(sessionId, replayMessageId)
        : undefined;
      const trackedMsg =
        trackedMessageId && trackedMessageId !== replayMessageId
          ? getBufferedMessage(sessionId, trackedMessageId)
          : undefined;
      const toolLocation = findReplayToolLocation(sessionId, update.toolCallId);
      const existingMsg = toolLocation?.msg;
      const msg = existingMsg ?? replayMsg ?? trackedMsg;
      if (msg) {
        const tcIndex =
          toolLocation?.msg === msg
            ? toolLocation.index
            : msg.content.findIndex(
                (c) => c.type === "toolRequest" && c.id === update.toolCallId,
              );
        let tc =
          tcIndex >= 0
            ? (msg.content[tcIndex] as ToolRequestContent)
            : undefined;
        const terminalData = getTerminalOutputData(update);
        if (terminalData && tc) {
          tc.terminalOutput = `${tc.terminalOutput ?? ""}${terminalData}`;
        }
        if (update.status !== "completed" && update.status !== "failed") {
          const reported = extractToolResultText(update);
          if (reported && tc && tc.terminalOutput !== reported) {
            tc.terminalOutput = reported;
          }
        }
        if (created !== undefined && !existingMsg && msg === replayMsg) {
          msg.created = created;
        }
        const patch = toolCallUpdatePatch(update);
        if (
          tc &&
          (update.title ||
            Object.keys(identity).length > 0 ||
            Object.keys(patch).length > 0 ||
            chainSummary)
        ) {
          Object.assign(tc, {
            ...(update.title ? { name: update.title } : {}),
            ...identity,
            ...toolCallUpdatePatchFor(update, tc),
            ...(chainSummary ? { chainSummary } : {}),
          });
          // The wire tool name can arrive after the initial tool_call
          // (identity patched in by a later update); resolve the subagent
          // label now that we know what the tool is.
          if (
            identity.toolName &&
            (tc.subagentAgentName === undefined ||
              tc.subagentTaskLabel === undefined)
          ) {
            const lateContext = toolSubagentContext(
              sessionId,
              update,
              tc.toolName,
              tc.arguments,
              "replay",
            );
            if (lateContext) Object.assign(tc, lateContext);
          }
        }
        if (update.status === "completed" || update.status === "failed") {
          if (tc && tcIndex >= 0) {
            tc = {
              ...tc,
              ...identity,
              ...toolCallUpdatePatchFor(update, tc),
              status: update.status,
            };
            msg.content[tcIndex] = tc;
          }
          const resultText =
            extractToolResultText(update) || (tc?.terminalOutput ?? "");
          msg.content.push({
            type: "toolResponse",
            ...(isRecord(update._meta?.distill) &&
            typeof update._meta.distill.resultEventId === "number"
              ? {
                  historyResult: {
                    sessionId: sourceSessionId,
                    eventId: update._meta.distill.resultEventId,
                  },
                }
              : {}),
            id: update.toolCallId,
            name: tc?.name ?? "",
            result: resultText,
            structuredContent: extractToolStructuredContent(update),
            isError: update.status === "failed",
          });
          // Mirror the live branch: surface image blocks returned by the tool
          // so image-producing MCPs render inline on replay too. A tool-written
          // file is read from disk, and the ACP SDK does not wait for this
          // handler: the load can commit the replay before the read returns,
          // and then the image goes to the committed message in the store.
          await appendToolResultImages(update, (images) => {
            if (getReplayBuffer(sessionId)?.includes(msg)) {
              msg.content.push(...images);
              return;
            }
            useChatStore
              .getState()
              .updateMessage(sessionId, msg.id, (message) => ({
                ...message,
                content: [...message.content, ...images],
              }));
          });
        }
      }
      break;
    }

    case "session_info_update":
    case "config_option_update":
    case "usage_update":
    case "available_commands_update":
      handleShared(sessionId, update, true);
      break;

    default:
      break;
  }
}

async function handleLive(
  sessionId: string,
  update: SessionUpdate,
): Promise<void> {
  if (handleSessionEvent(sessionId, update, false)) return;
  if (isPluginActivityReply(update)) return;
  const store = useChatStore.getState();

  switch (update.sessionUpdate) {
    case "agent_message_chunk": {
      if (isRunInterventionBoundary(update)) {
        flushBufferedStreamingUpdatesForSession(sessionId);
        markSteerDelivered(sessionId, update);
        store.startAssistantStreamAfterIntervention(sessionId);
        break;
      }

      const messageId = ensureLiveAssistantMessage(
        sessionId,
        getLiveAssistantMessageId(update),
      );

      if (update.content.type === "text" && "text" in update.content) {
        enqueueStreamingTextUpdate(
          sessionId,
          messageId,
          update.content.text,
          getAgentMessageSegment(update),
        );
      } else if (update.content.type === "image") {
        if (!isStreamingMessageOwnedByCurrentPrompt(sessionId, messageId)) {
          break;
        }
        // Live counterpart to the replay path (see the replay
        // agent_message_chunk handler above): append an image content block to
        // the streaming assistant message so agent-emitted images render inline
        // during the turn, not only after reload. Without this branch image
        // chunks were silently dropped live. Ensure buffered text lands before
        // the image so content order stays identical to notification order.
        flushBufferedStreamingUpdatesForSession(sessionId);
        store.setStreamingMessageId(sessionId, messageId);
        store.appendToStreamingMessage(sessionId, { ...update.content });
      }
      break;
    }

    case "agent_thought_chunk": {
      if (update.content.type === "text" && "text" in update.content) {
        const messageId = ensureLiveAssistantMessage(
          sessionId,
          getLiveAssistantMessageId(update),
        );
        enqueueStreamingThinkingUpdate(
          sessionId,
          messageId,
          update.content.text,
        );
      }
      break;
    }

    case "user_message_chunk": {
      if (isRunInterventionBoundary(update)) {
        flushBufferedStreamingUpdatesForSession(sessionId);
        markSteerDelivered(sessionId, update);
        store.startAssistantStreamAfterIntervention(sessionId);
      } else if (isHarnessAgentChat(sessionId)) {
        addAgentPrompt(sessionId, update);
      }
      break;
    }

    case "tool_call": {
      flushBufferedStreamingUpdatesForSession(sessionId);
      const messageId = ensureLiveAssistantMessage(
        sessionId,
        getLiveAssistantMessageId(update),
      );
      const identity = getToolCallIdentity(update);
      const chainSummary = undefined;

      const liveArguments = rawInputToArguments(update.rawInput);
      const liveSubagentContext = toolSubagentContext(
        sessionId,
        update,
        identity.toolName,
        liveArguments,
        "live",
      );
      const toolRequest: ToolRequestContent = {
        type: "toolRequest",
        id: update.toolCallId,
        name: update.title,
        ...identity,
        arguments: liveArguments,
        status: update.status ?? "in_progress",
        ...toolCallUpdatePatch(update),
        startedAt: Date.now(),
        ...(chainSummary ? { chainSummary } : {}),
        ...(liveSubagentContext ?? {}),
      };
      store.setStreamingMessageId(sessionId, messageId);
      store.appendToStreamingMessage(sessionId, toolRequest);
      if (hasTerminalOutput(update))
        store.updateMessage(sessionId, messageId, (msg) =>
          appendTerminalOutput(msg, update),
        );
      break;
    }

    case "tool_call_update": {
      const identity = getToolCallIdentity(update);
      const chainSummary = undefined;
      // Late-arriving updates (chain summaries, async titles) can target a
      // tool call whose request lives in an older message than the currently
      // streaming one. Patch the message that actually owns the tool call,
      // falling back to ensureLiveAssistantMessage only if we can't find it.
      const ownerMessageId = findLiveMessageIdWithToolCall(
        sessionId,
        update.toolCallId,
      );
      const messageId =
        ownerMessageId ??
        ensureLiveAssistantMessage(
          sessionId,
          getLiveAssistantMessageId(update),
        );

      const patch = toolCallUpdatePatch(update);
      const terminalData = getTerminalOutputData(update);
      if (
        terminalData &&
        !update.title &&
        !update.status &&
        Object.keys(identity).length === 0 &&
        Object.keys(patch).length === 0 &&
        !update.content?.length &&
        update.rawOutput == null
      ) {
        enqueueStreamingTerminalUpdate(
          sessionId,
          messageId,
          update.toolCallId,
          terminalData,
        );
        break;
      }
      // Completion and structural changes must observe all preceding output.
      // Coalesce terminal output, metadata patches, status flip and toolResponse
      // into a single store mutation so Zustand subscribers run once per update.
      flushBufferedStreamingUpdatesForSession(sessionId);
      const isTerminalStatus =
        update.status === "completed" || update.status === "failed";
      const streamedOutput = !isTerminalStatus
        ? extractToolResultText(update)
        : "";
      const hasMetadataPatch = Boolean(
        update.title ||
          Object.keys(identity).length > 0 ||
          Object.keys(patch).length > 0 ||
          chainSummary,
      );
      const storedArguments =
        hasMetadataPatch && identity.toolName
          ? (patch.arguments ??
            findLiveToolRequest(sessionId, messageId, update.toolCallId)
              ?.arguments ??
            {})
          : {};
      const lateSubagentContext =
        hasMetadataPatch && identity.toolName
          ? toolSubagentContext(
              sessionId,
              update,
              identity.toolName,
              storedArguments,
              "live",
            )
          : undefined;
      const terminalResultText = isTerminalStatus
        ? extractToolResultText(update)
        : "";
      const terminalStructuredContent = isTerminalStatus
        ? extractToolStructuredContent(update)
        : undefined;

      if (
        terminalData ||
        streamedOutput ||
        hasMetadataPatch ||
        isTerminalStatus
      ) {
        store.updateMessage(sessionId, messageId, (msg) => {
          let nextMsg = terminalData ? appendTerminalOutput(msg, update) : msg;
          if (!isTerminalStatus && streamedOutput) {
            nextMsg = setStreamedToolOutputOnMessage(
              nextMsg,
              update.toolCallId,
              streamedOutput,
            );
          }
          if (hasMetadataPatch) {
            nextMsg = {
              ...nextMsg,
              content: nextMsg.content.map((c) =>
                c.type === "toolRequest" && c.id === update.toolCallId
                  ? {
                      ...c,
                      ...(update.title ? { name: update.title } : {}),
                      ...identity,
                      ...toolCallUpdatePatchFor(update, c),
                      ...(chainSummary ? { chainSummary } : {}),
                      ...(lateSubagentContext ?? {}),
                    }
                  : c,
              ),
            };
          }
          if (isTerminalStatus) {
            const resolvedStatus = update.status as "completed" | "failed";
            // Look up the request by exact id: sibling tools can complete out
            // of order, so the latest unpaired request is not necessarily ours.
            let matchedRequest: ToolRequestContent | null = null;
            const updatedContent = nextMsg.content.map((block) => {
              if (
                block.type === "toolRequest" &&
                block.id === update.toolCallId
              ) {
                const updatedBlock: ToolRequestContent = {
                  ...block,
                  ...identity,
                  ...toolCallUpdatePatchFor(update, block),
                  status: resolvedStatus,
                };
                matchedRequest = updatedBlock;
                return updatedBlock;
              }
              return block;
            });
            const req = matchedRequest as ToolRequestContent | null;
            const toolResponse: ToolResponseContent = {
              type: "toolResponse",
              id: update.toolCallId,
              name: req?.name ?? update.title ?? "",
              result: terminalResultText || req?.terminalOutput || "",
              structuredContent: terminalStructuredContent,
              isError: resolvedStatus === "failed",
            };
            updatedContent.push(toolResponse);
            nextMsg = {
              ...nextMsg,
              content: updatedContent,
            };
          }
          return nextMsg;
        });
      }

      if (isTerminalStatus) {
        // Append any image blocks the tool returned so image-producing MCPs
        // (e.g. imagegenerator) and file-path generators (Grok image_gen)
        // render inline rather than only as text/JSON.
        await appendToolResultImages(update, (images) => {
          useChatStore
            .getState()
            .updateMessage(sessionId, messageId, (msg) => ({
              ...msg,
              content: [...msg.content, ...images],
            }));
        });
      }
      break;
    }

    case "session_info_update":
    case "config_option_update":
    case "usage_update":
      flushBufferedStreamingUpdatesForSession(sessionId);
      handleShared(sessionId, update, false);
      break;

    case "available_commands_update":
      handleShared(sessionId, update, false);
      break;

    default:
      break;
  }
}

function readNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function hostMeta(update: SessionUpdate): Record<string, unknown> | null {
  if (
    !isRecord(update) ||
    !isRecord(update._meta) ||
    !isRecord(update._meta.distill)
  ) {
    return null;
  }
  return update._meta.distill;
}

function recordUsageNotification(
  sessionId: string,
  update: SessionUpdate,
): void {
  const kind = (update as { sessionUpdate?: string }).sessionUpdate;
  if (kind === "usage_update") {
    const usage = update as SessionUpdate & {
      sessionUpdate: "usage_update";
      used?: number;
      cost?: { amount?: number | null; currency?: string | null } | null;
      accumulatedInputTokens?: number;
      accumulatedOutputTokens?: number;
      accumulatedCost?: number | null;
    };
    const meta = hostMeta(update);
    const inputTokens =
      readNumber(usage.accumulatedInputTokens) ??
      readNumber(meta?.accumulatedInputTokens);
    const outputTokens =
      readNumber(usage.accumulatedOutputTokens) ??
      readNumber(meta?.accumulatedOutputTokens);
    let costUsd: number | null | undefined;
    if (usage.cost === undefined) {
      costUsd =
        readNumber(usage.accumulatedCost) ?? readNumber(meta?.accumulatedCost);
    } else if (typeof usage.cost?.amount === "number") {
      costUsd = usage.cost.amount;
    } else {
      costUsd = null;
    }
    if (inputTokens == null && outputTokens == null && costUsd === undefined) {
      return;
    }
    recordAcpSessionUsage(sessionId, {
      mode: "replace",
      inputTokens,
      outputTokens,
      totalTokens:
        inputTokens != null || outputTokens != null
          ? (inputTokens ?? 0) + (outputTokens ?? 0)
          : undefined,
      costUsd,
      // The ledger needs the unit: a bridge reporting credits or EUR must not
      // have its amounts summed into the "$" figures on the stats page.
      costCurrency: usage.cost?.currency ?? null,
    });
    return;
  }
}

function recordMessageUsageNotification(
  sessionId: string,
  usage: HostMessageUsageNotification["update"]["usage"],
): void {
  const cacheTokens =
    (readNumber(usage.cacheReadTokens) ?? 0) +
    (readNumber(usage.cacheWriteTokens) ?? 0);
  const elapsedMs = readNumber(usage.elapsedMs);
  recordAcpSessionUsage(sessionId, {
    mode: "add",
    inputTokens: readNumber(usage.inputTokens) ?? 0,
    outputTokens: readNumber(usage.outputTokens) ?? 0,
    cacheTokens,
    costUsd: readNumber(usage.cost),
    turnsDelta: 1,
  });
  if (elapsedMs && elapsedMs > 0) {
    if (!isBenchmarkExecutionSession(sessionId))
      recordTurnElapsedMs(sessionId, elapsedMs);
  }
}

function handleShared(
  sessionId: string,
  update: SessionUpdate,
  isReplay: boolean,
): void {
  switch (update.sessionUpdate) {
    case "session_info_update": {
      const receipt = update._meta?.steeringDelivery as
        | { messageId?: unknown; delivery?: unknown }
        | undefined;
      if (
        receipt &&
        typeof receipt.messageId === "string" &&
        (receipt.delivery === "steer" ||
          receipt.delivery === "steer_failed" ||
          receipt.delivery === "steer_unconfirmed")
      ) {
        const delivery = receipt.delivery;
        const buffered = getBufferedMessage(sessionId, receipt.messageId);
        if (buffered) buffered.metadata = { ...buffered.metadata, delivery };
        const store = useChatStore.getState();
        store.updateMessage(sessionId, receipt.messageId, (message) => ({
          ...message,
          metadata: { ...message.metadata, delivery },
        }));
        if (
          store.getSessionRuntime(sessionId).pendingInterventionBoundary
            ?.interventionMessageId === receipt.messageId
        ) {
          store.setPendingInterventionBoundary(sessionId, null);
        }
        break;
      }
      handleSessionInfoUpdate(sessionId, update);
      break;
    }

    case "config_option_update": {
      applyChatSessionConfigOptionsSnapshot(sessionId, update, {
        origin: "notification",
      });
      break;
    }

    case "available_commands_update": {
      const parsed = parseAvailableCommands(
        (update as { availableCommands?: unknown }).availableCommands,
      );
      if (parsed) {
        useNativeCommandStore.getState().setSessionCommands(sessionId, parsed);
      }
      break;
    }

    case "usage_update": {
      const usage = update as SessionUpdate & {
        sessionUpdate: "usage_update";
        used?: number;
        size?: number;
        contextLimit?: number;
        cost?: {
          amount?: number | null;
          currency?: string | null;
          _meta?: Record<string, unknown> | null;
        } | null;
        accumulatedInputTokens?: number;
        accumulatedOutputTokens?: number;
        accumulatedCost?: number | null;
      };

      // The standard ACP usage_update carries cumulative session cost (USD)
      // in `cost.amount`. Distinguish three cases so we don't drop a
      // previously-displayed cost when the backend simply omits cost on a
      // later usage update:
      //   - `cost` omitted (undefined)        -> preserve existing value
      //   - explicit `cost: null` / null amount -> clear (no pricing)
      //   - finite amount                      -> update
      // Only including `accumulatedCost` in the partial when cost is present
      // lets the store's preserve-on-`undefined` behavior kick in.
      let accumulatedCost: number | null | undefined;
      let costBilling: SessionCostBilling | null | undefined;
      if (usage.cost === undefined) {
        accumulatedCost =
          typeof usage.accumulatedCost === "number"
            ? usage.accumulatedCost
            : undefined;
        costBilling =
          accumulatedCost === undefined
            ? undefined
            : sessionCostBillingForAmount(accumulatedCost);
      } else if (typeof usage.cost?.amount === "number") {
        accumulatedCost = usage.cost.amount;
        costBilling = sessionCostBillingForAmount(
          accumulatedCost,
          readUsageCostBilledFlag(usage.cost),
        );
      } else {
        accumulatedCost = null;
        costBilling = null;
      }

      const contextLimit = usage.size ?? usage.contextLimit;
      const partial: Partial<TokenState> = {
        ...(typeof usage.used === "number"
          ? { accumulatedTotal: usage.used }
          : {}),
        ...(typeof contextLimit === "number" ? { contextLimit } : {}),
        ...(typeof usage.accumulatedInputTokens === "number"
          ? { accumulatedInput: usage.accumulatedInputTokens }
          : {}),
        ...(typeof usage.accumulatedOutputTokens === "number"
          ? { accumulatedOutput: usage.accumulatedOutputTokens }
          : {}),
        ...(accumulatedCost !== undefined ? { accumulatedCost } : {}),
        ...(costBilling !== undefined ? { costBilling } : {}),
      };
      const turn = usage._meta?.codexTurnUsage;
      const runId = hostMeta(update)?.runId;
      if (typeof runId === "string" && isRecord(turn)) {
        const inputTokens = readNumber(turn.inputTokens);
        const outputTokens = readNumber(turn.outputTokens);
        if (inputTokens !== undefined && outputTokens !== undefined) {
          partial.turnUsage = {
            runId,
            inputTokens,
            outputTokens,
            cacheTokens:
              (readNumber(turn.cachedReadTokens) ?? 0) +
              (readNumber(turn.cachedWriteTokens) ?? 0),
          };
        }
      }
      const store = useChatStore.getState();
      if (isReplay) {
        bufferReplayTokenState(
          sessionId,
          partial,
          store.sessionStateById[sessionId]?.tokenState,
        );
      } else {
        store.updateTokenState(sessionId, partial);
      }
      break;
    }

    default:
      break;
  }
}

/**
 * What an agent inside another chat's session was told. Any other prompt is in
 * the transcript before it is sent; this one was not sent from here.
 */
function addAgentPrompt(
  sessionId: string,
  {
    content,
    ...update
  }: Extract<SessionUpdate, { sessionUpdate: "user_message_chunk" }>,
): void {
  const messageId = getReplayMessageId(update);
  if (!messageId || (content.type !== "text" && content.type !== "image")) {
    return;
  }
  flushBufferedStreamingUpdatesForSession(sessionId);
  const store = useChatStore.getState();
  const answeredId = findStreamingMessageId(sessionId);
  if (answeredId) {
    store.updateMessage(sessionId, answeredId, completeAssistantMessage);
    store.setStreamingMessageId(sessionId, null);
    clearActiveMessageId(sessionId);
  }
  const messages = store.messagesBySession[sessionId] ?? [];
  if (messages.some((message) => message.id === messageId)) {
    store.updateMessage(sessionId, messageId, (message) => ({
      ...message,
      content: [...message.content, content],
    }));
    return;
  }
  store.addMessage(sessionId, {
    id: messageId,
    role: "user",
    created: getReplayCreated(update) ?? Date.now(),
    content: [content],
    metadata: { userVisible: true, agentVisible: true },
  });
}

function findStreamingMessageId(sessionId: string): string | null {
  return useChatStore.getState().getSessionRuntime(sessionId)
    .streamingMessageId;
}

// Late terminal deltas can arrive by the thousand before the next frame.
// Remember one successful lookup per immutable transcript. A store write or
// history replacement supplies a new array, and old arrays can be collected.
const lastToolOwner = new WeakMap<
  Message[],
  { toolCallId: string; messageId: string }
>();

/**
 * Locate the live message that owns a given tool call id by scanning
 * `messagesBySession` from the most recent message backwards. Used by
 * `tool_call_update` to keep late-arriving updates (chain summaries, async
 * titles, status flips) anchored on the request's original message even when
 * the streaming pointer has moved on to the next assistant turn.
 */
function findLiveMessageIdWithToolCall(
  sessionId: string,
  toolCallId: string,
): string | null {
  const messages = useChatStore.getState().messagesBySession[sessionId];
  if (!messages) return null;
  const cached = lastToolOwner.get(messages);
  if (cached?.toolCallId === toolCallId) return cached.messageId;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (
      messages[i].content.some(
        (c) => c.type === "toolRequest" && c.id === toolCallId,
      )
    ) {
      const messageId = messages[i].id;
      lastToolOwner.set(messages, { toolCallId, messageId });
      return messageId;
    }
  }
  return null;
}

function findLiveToolRequest(
  sessionId: string,
  messageId: string,
  toolCallId: string,
): ToolRequestContent | undefined {
  const messages = useChatStore.getState().messagesBySession[sessionId];
  const message = messages?.find((m) => m.id === messageId);
  return message?.content.find(
    (c): c is ToolRequestContent =>
      c.type === "toolRequest" && c.id === toolCallId,
  );
}

function ensureLiveAssistantMessage(
  sessionId: string,
  preferred?: LiveAssistantMessageId | null,
): string {
  const store = useChatStore.getState();
  const existingStreamingMessageId = findStreamingMessageId(sessionId);
  const messages = store.messagesBySession[sessionId] ?? [];
  const activePreset = getActiveMessagePreset(sessionId);
  const preferredMessageId = preferred?.id ?? null;

  if (
    preferredMessageId &&
    preferredMessageId !== existingStreamingMessageId &&
    messages.some((message) => message.id === preferredMessageId)
  ) {
    registerStreamingMessageOwner(sessionId, preferredMessageId);
    return preferredMessageId;
  }

  if (
    existingStreamingMessageId &&
    messages.some((message) => message.id === existingStreamingMessageId)
  ) {
    const hostTurnMessageId =
      preferred?.hostTurn && preferred.id !== existingStreamingMessageId
        ? preferred.id
        : null;
    if (!hostTurnMessageId) {
      if (activePreset?.metadata) {
        store.updateMessage(
          sessionId,
          existingStreamingMessageId,
          (message) => ({
            ...message,
            metadata: {
              ...message.metadata,
              ...activePreset.metadata,
            },
          }),
        );
      }
      return existingStreamingMessageId;
    }
    if (adoptHostTurnMessageId(sessionId, hostTurnMessageId)) {
      return hostTurnMessageId;
    }
  }

  const messageId =
    preferredMessageId ??
    activePreset?.messageId ??
    existingStreamingMessageId ??
    crypto.randomUUID();

  if (!messages.some((message) => message.id === messageId)) {
    store.addMessage(sessionId, {
      id: messageId,
      role: "assistant",
      created: Date.now(),
      content: [],
      metadata: {
        userVisible: true,
        agentVisible: true,
        completionStatus: "inProgress",
        ...activePreset?.metadata,
      },
    });
  }

  registerStreamingMessageOwner(sessionId, messageId);
  store.setPendingAssistantProvider(sessionId, null);
  store.setStreamingMessageId(sessionId, messageId);
  clearActiveMessageId(sessionId);

  return messageId;
}

/**
 * The host names each turn's reply (`assistantMessageId`). When the message
 * the renderer is streaming into has no content yet (the placeholder started
 * at a steer boundary), it becomes that reply: it is renamed so everything
 * keyed by message id (wave plans, brigade nodes, a later reload) agrees on
 * the host's id. A streaming message that already has content belongs to an
 * earlier turn: it is completed, and the caller starts the new reply.
 */
function adoptHostTurnMessageId(
  sessionId: string,
  hostTurnMessageId: string,
): boolean {
  flushBufferedStreamingUpdatesForSession(sessionId);
  const store = useChatStore.getState();
  const streamingMessageId = findStreamingMessageId(sessionId);
  const streamingMessage = streamingMessageId
    ? store.messagesBySession[sessionId]?.find(
        (message) => message.id === streamingMessageId,
      )
    : undefined;
  if (!streamingMessage || streamingMessage.role !== "assistant") {
    return false;
  }
  if (streamingMessage.content.length > 0) {
    store.updateMessage(
      sessionId,
      streamingMessage.id,
      completeAssistantMessage,
    );
    return false;
  }

  const activePreset = getActiveMessagePreset(sessionId);
  store.replaceMessageId(sessionId, streamingMessage.id, hostTurnMessageId);
  if (activePreset?.metadata) {
    store.updateMessage(sessionId, hostTurnMessageId, (message) => ({
      ...message,
      metadata: {
        ...message.metadata,
        ...activePreset.metadata,
      },
    }));
  }
  registerStreamingMessageOwner(sessionId, hostTurnMessageId);
  store.setStreamingMessageId(sessionId, hostTurnMessageId);
  return true;
}

export function clearMessageTracking(): void {
  for (const sessionId of autonomousOwners.keys())
    forgetAutonomousOwner(sessionId);
  clearAdoptedSessionRuns();
  loadingLiveUpdates.clear();
  historyBoundaries.clear();
  replayPerf.clear();
  pendingReplayAgentBoundaryCandidates.clear();
  replayAssistantMessageIds.clear();
  replayAgentBoundaryActive.clear();
  replayToolLocations.clear();
  clearStreamingMessageOwners();
  clearActiveMessageTracking();
  clearReplayAssistantTracking();
  clearSkillReplayChips();
  clearWorkspaceToolCallObservations();
  useNativeCommandStore.setState({ bySession: {} });
}

/**
 * The per-session counterpart of `clearMessageTracking`, for a session the
 * chat store let go of. An evicted session is settled and not loading; a
 * cleaned-up one was archived or deleted. A chunk that still trails in for
 * either is bound again to whoever owns the session at that point.
 */
export function forgetSessionMessageTracking(sessionId: string): void {
  forgetAutonomousOwner(sessionId);
  loadingLiveUpdates.delete(sessionId);
  historyBoundaries.delete(sessionId);
  clearSkillReplayChips(sessionId);
  clearReplaySessionTracking(sessionId);
  clearReplayAssistantTracking(sessionId);
  releaseStreamingSession(sessionId);
  clearWorkspaceToolCallObservations(sessionId);
  useNativeCommandStore.getState().clearSessionCommands(sessionId);
}

onChatSessionReleased(forgetSessionMessageTracking);

/**
 * The app answers permission requests itself (`answerPermissionRequest`), and
 * one of those answers is worth a transcript row: when a harness offers only
 * permanent options there is nothing to refuse once with, and the `cancelled`
 * outcome ACP leaves us ends the whole turn. Without this the operator sees a
 * turn that simply stopped, and the only trace is a line in flock.log.
 */
export function reportPermissionAnswer(
  report: AcpPermissionAnswerReport,
): void {
  if (report.answer !== "cancelled" || !report.sessionId) return;
  useChatStore.getState().addMessage(
    report.sessionId,
    createSystemNotificationMessage(
      i18n.t("chat:permissionRequest.cancelledTurn", {
        tool: report.toolLabel ?? "",
      }),
      "warning",
    ),
  );
}

function handleHarnessAgentRows(rows: readonly unknown[]): void {
  useChatSessionStore.setState((state) =>
    mergeAcpSessions(state, acpSessionInfos(rows)),
  );
}

const handler: AcpNotificationHandler = {
  handleSessionNotification,
  handleMessageUsageNotification,
  handleHarnessAgentRows,
  reportPermissionAnswer,
};

export default handler;
