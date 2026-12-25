import { useEffect } from "react";

import { acpGetSessionInfo } from "@/shared/api/acp";
import { formatAcpErrorMessage } from "@/shared/api/acpErrors";
import { mergeAcpSessionInfo } from "@/features/chat/lib/acpSessionMapping";
import { isSessionRunning } from "@/features/chat/lib/sessionActivity";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { syncConductorDisplayNameFromTitle } from "./syncConductorDisplayName";

import {
  isConductorGraphHydrated,
  useConductorGraphStore,
} from "./conductorGraphStore";
import { deliverEnvelope } from "./digestDelivery";
import { publishTerminalGroupDigests } from "./digestPublisher";
import { useBackgroundTasksStore } from "@/features/chat/stores/backgroundTasksStore";
import {
  onBackgroundWorkSettled,
  sessionBackgroundWorkLive,
  sessionMonitorJobLive,
} from "./backgroundWork";
import { useMonitorJobStore } from "./monitorJobStore";
import {
  RUN_FALLBACK_SUMMARIES,
  hasReportFence,
  parseStructuredReport,
} from "./orchestratorReport";
import { reconcileStaleGraphStatuses } from "./reconcileStaleGraphStatuses";
import {
  lastCompletedAssistantSummary,
  lastFailureReason,
  reportStatusFromRun,
} from "./runStatus";
import type { SessionChatRuntime } from "@/shared/types/chat";
import type { Message } from "@/shared/types/messages";

import type { RunStatus, SessionNode } from "./types";
import { BoundedSet } from "./boundedSet";
import { runWaveEngineTick } from "./waveRunner";
import { WAVE_STOP_REASONS } from "./waveStop";
import { WAVE_REPORT_NUDGE_PROMPT } from "./wavePrompts";
import {
  finishedTranscriptReady,
  readWorkerTranscript,
} from "./waveTranscripts";
import {
  isBenchmarkSession,
  taskBindingId,
} from "@/features/chat/lib/executionOwnership";
import { ownedTaskExecution } from "@/features/benchmarks/lib/ownedTaskExecution";

/** Sessions seen executing at least once. Bounded — see BoundedSet. */
const seenRunningBySession = new BoundedSet(5_000);

/**
 * How long a request for the missing report may wait for its turn to start
 * before the step is read as it stands.
 */
export const REPORT_NUDGE_START_MS = 60_000;

/**
 * The requests for a missing report that are out: when each was sent, and
 * whether its turn has been seen running. A step is held open from the
 * request until that turn ends, so nothing is built on a step that is about
 * to say what it came to.
 */
const reportNudges = new Map<string, { sentAt: number; sawRunning: boolean }>();

/** Whether a request for `sessionId`'s report is still out. */
function reportNudgeOut(sessionId: string, running: boolean): boolean {
  const nudge = reportNudges.get(sessionId);
  if (!nudge) return false;
  if (running) {
    nudge.sawRunning = true;
    return true;
  }
  // Its turn ran and ended, or never started: the step is read as it is.
  if (nudge.sawRunning || Date.now() - nudge.sentAt > REPORT_NUDGE_START_MS) {
    reportNudges.delete(sessionId);
    return false;
  }
  return true;
}

let reportNudgeTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Asks a wave step for the report block its turn ended without, once.
 * Returns whether the request went out, which holds the step open.
 */
function nudgeForReport(node: SessionNode): boolean {
  reportNudges.set(node.sessionId, { sentAt: Date.now(), sawRunning: false });
  useConductorGraphStore
    .getState()
    .patchNode(node.sessionId, { reportNudged: true });
  void deliverEnvelope(node.sessionId, WAVE_REPORT_NUDGE_PROMPT).catch(() => {
    reportNudges.delete(node.sessionId);
  });
  // A request whose turn never starts must not hold the step for ever.
  if (reportNudgeTimer === null) {
    reportNudgeTimer = setTimeout(() => {
      reportNudgeTimer = null;
      syncChildStatuses();
    }, REPORT_NUDGE_START_MS + 100);
  }
  return true;
}

/**
 * The startup reconcile is one-shot per app start: module-level, so a remount of
 * the hook (or a second mount in another view) cannot re-stomp nodes that have
 * legitimately gone back to work since.
 */
let hasReconciledStaleStatuses = false;

/**
 * Persisted `starting|running|waiting` nodes survive an app kill forever — the
 * graph has no way to learn that the process that owned them is gone. Once both
 * the sessions and the message queues are hydrated, any orchestrator/worker node
 * that claims to work while it has neither a live runtime nor a queued send that
 * would start it is demoted to `stopped`. `statusFromRuntime` stays authoritative
 * from there: as soon as a real runtime shows up it wins again.
 */
function reconcileStaleStatusesOnce(): void {
  if (hasReconciledStaleStatuses) return;
  if (!useChatSessionStore.getState().hasHydratedSessions) return;
  // One-shot, so it must see the nodes the previous run left: reconciling an
  // empty graph "succeeds", and the stale nodes the folder brings in a moment
  // later would then claim to be working forever.
  if (!isConductorGraphHydrated()) return;
  const chat = useChatStore.getState();
  // Queues hydrate from native storage after the cached snapshot; reconciling
  // earlier could stomp a child whose queued first message is still loading.
  if (!chat.hasHydratedMessageQueues) return;
  hasReconciledStaleStatuses = true;

  const graph = useConductorGraphStore.getState();
  const staleSessionIds = reconcileStaleGraphStatuses(
    Object.values(graph.nodesById).filter(
      (node) =>
        !isBenchmarkSession(node.sessionId) &&
        !(node.managedBy === "wave" && node.runId?.startsWith("owned-task:")),
    ),
    {
      sessionStateById: chat.sessionStateById,
      hasQueuedFirstSend: (sessionId) =>
        (chat.queuedMessageBySession[sessionId]?.length ?? 0) > 0,
    },
  );
  for (const sessionId of staleSessionIds) {
    // The mark is what lets the wave engine tell a step the app died under
    // from one the operator stopped: the first is resumed once, the second
    // is not. The reason rides along so the chip and the digest say it.
    graph.patchNode(sessionId, {
      status: "stopped",
      interruptedByRestart: true,
      stopReason: WAVE_STOP_REASONS.appRestart,
    });
  }
}

function isWorkingStatus(status: RunStatus): boolean {
  return status === "starting" || status === "running" || status === "waiting";
}

/**
 * Memo for the operator-intervention scan, keyed on the transcript array.
 *
 * The pass runs on every chat-store change that could matter — while a reply
 * streams, that is once per token — and this test walked the whole transcript
 * of every node each time. The store replaces the array whenever a transcript
 * changes, so an entry keyed on the array is valid exactly as long as the
 * answer is, and the map lets a replaced array be collected.
 */
const operatorInterventionByTranscript = new WeakMap<
  readonly Message[],
  boolean
>();

function childHadOperatorIntervention(
  messages: ReturnType<
    typeof useChatStore.getState
  >["messagesBySession"][string],
): boolean {
  if (!messages) return false;
  const cached = operatorInterventionByTranscript.get(messages);
  if (cached !== undefined) return cached;
  const intervened = messages.some(
    (message) =>
      message.role === "user" && message.metadata?.origin === "operator_direct",
  );
  operatorInterventionByTranscript.set(messages, intervened);
  return intervened;
}

function statusFromRuntime(
  sessionId: string,
  persisted: RunStatus,
  chatState: ReturnType<
    typeof useChatStore.getState
  >["sessionStateById"][string],
  hasAssistantOutput: boolean,
  heldOpen = false,
): RunStatus {
  // A run the operator or the app stopped stays stopped whatever still runs
  // behind it.
  const held =
    heldOpen &&
    persisted !== "failed" &&
    persisted !== "cancelled" &&
    persisted !== "stopped";
  if (!chatState) return held ? "running" : persisted;
  if (chatState.chatState === "error") return "failed";
  if (chatState.isRunCancellationPending) return "cancelled";
  if (chatState.chatState === "waiting") {
    seenRunningBySession.add(sessionId);
    return "waiting";
  }
  if (isSessionRunning(chatState.chatState)) {
    seenRunningBySession.add(sessionId);
    return "running";
  }
  // The turn ended, but work the agent left running in the background has
  // not, and the agent did not report: it is woken when that work ends and
  // reports then. Until then the run is not over.
  if (held) {
    seenRunningBySession.add(sessionId);
    return "running";
  }
  if (
    persisted === "completed" ||
    persisted === "failed" ||
    persisted === "cancelled" ||
    persisted === "stopped"
  ) {
    return persisted;
  }
  // The provider refused the message before the turn began (a 429, a spent
  // quota) and it waits first in the queue to be sent again: the agent waits
  // for the provider and has not run, whatever the refused attempt looked
  // like for a moment (LAWS/WAVES.md). Without this the idle chat read as a
  // run that had finished.
  if (chatState.accountQuotaWaitUntil != null) {
    seenRunningBySession.delete(sessionId);
    return "waiting";
  }
  if (hasAssistantOutput || seenRunningBySession.has(sessionId)) {
    return "completed";
  }
  return persisted === "starting" ? "starting" : persisted;
}

/**
 * Every orchestrator's workers, in one walk of the graph.
 *
 * `getChildren` filters the whole node map, so asking it per orchestrator made
 * the pass O(nodes x orchestrators) — on a graph at its 500-node bound, on a
 * path that runs while a reply streams. One index per pass answers the same
 * question, and the pass only ever asks about the state it started from.
 */
function indexWorkersByParent(
  nodes: readonly SessionNode[],
): Map<string, SessionNode[]> {
  const byParent = new Map<string, SessionNode[]>();
  for (const node of nodes) {
    if (node.role !== "worker" || !node.parentSessionId) continue;
    const siblings = byParent.get(node.parentSessionId);
    if (siblings) siblings.push(node);
    else byParent.set(node.parentSessionId, [node]);
  }
  return byParent;
}

const NO_WORKERS: readonly SessionNode[] = [];

function deriveOrchestratorStatus(
  node: SessionNode,
  workersByParent: Map<string, SessionNode[]>,
): RunStatus {
  const workers = workersByParent.get(node.sessionId) ?? NO_WORKERS;
  if (workers.length === 0) return node.status;
  if (workers.some((worker) => isWorkingStatus(worker.status))) {
    return "running";
  }
  if (workers.some((worker) => worker.status === "failed")) {
    return "failed";
  }
  if (workers.some((worker) => worker.status === "cancelled")) {
    return "cancelled";
  }
  if (workers.every((worker) => worker.status === "completed")) {
    return "completed";
  }
  return node.status;
}

/**
 * Re-entrancy guard for the sync pass.
 *
 * The pass writes to the graph store, and the graph store's own subscription
 * calls the pass — so a write made inside a pass re-enters it. That was
 * survivable only while every write was idempotent; a single report the pass
 * kept re-attaching turned it into unbounded recursion and a renderer crash
 * ("Maximum call stack size exceeded", 2026-08-25).
 *
 * Convergence is still the real contract — a pass must stop writing once it
 * has nothing new to say — but the recursion must not be reachable at all, so
 * nested calls are dropped and answered with at most ONE catch-up pass after
 * the outer one finishes. Bounded on purpose: a loop that ran until the state
 * settled would turn a non-converging write into a hang instead of a crash,
 * which is not an improvement.
 */
/**
 * A wave child's native context belongs to this conductor: a per-wave context
 * (bindings made before the per-request one) or its root request's, which a
 * revision inherits from an earlier wave. The request key, checked beside
 * this, already names the exact wave and step.
 */
function ownedWaveContextBelongsTo(
  contextId: string,
  parentSessionId: string,
): boolean {
  return contextId.startsWith(`${parentSessionId}:wave:`);
}

let syncing = false;
let syncRequestedWhileRunning = false;
const ownedSyncInFlight = new Set<string>();
const ownedTerminalSynced = new BoundedSet(5_000);
function syncOwnedWaveChild(node: SessionNode): void {
  const bindingId = taskBindingId(node.sessionId);
  if (
    !bindingId ||
    node.role !== "worker" ||
    node.managedBy !== "wave" ||
    !node.waveId ||
    !node.parentSessionId ||
    !node.runId
  )
    return;
  const key = `${bindingId}:${node.runId}`;
  const runId = node.runId;
  const parentSessionId = node.parentSessionId;
  if (ownedSyncInFlight.has(key) || ownedTerminalSynced.has(key)) return;
  ownedSyncInFlight.add(key);
  void (async () => {
    const prepared = await ownedTaskExecution.get(bindingId);
    if (
      prepared.session.owned.sessionId !== node.sessionId ||
      prepared.session.owned.ownerId !== `task:${bindingId}` ||
      prepared.binding.request.requestKey !== node.runId ||
      prepared.binding.request.surface !== "wave" ||
      !ownedWaveContextBelongsTo(
        prepared.binding.request.contextId,
        parentSessionId,
      ) ||
      prepared.binding.request.waveMode?.contextId !== node.parentSessionId
    )
      throw new Error(
        "The registered wave child differs from its native task binding",
      );
    const receipt = await ownedTaskExecution.status(bindingId);
    if (!receipt) return;
    if (
      receipt.sessionId !== node.sessionId ||
      receipt.requestKey !== node.runId
    )
      throw new Error("Native wave task receipt identity changed");
    const graph = useConductorGraphStore.getState();
    if (graph.getNode(node.sessionId)?.runId !== runId) return;
    if (receipt.phase === "reserved" || receipt.phase === "running") {
      if (graph.getNode(node.sessionId)?.status !== "running")
        graph.patchNode(node.sessionId, { status: "running" });
      return;
    }
    const status =
      receipt.phase === "uncertain"
        ? "failed"
        : receipt.error
          ? receipt.error.kind === "cancelled"
            ? "cancelled"
            : "failed"
          : "completed";
    // After a restart the persisted report already came from this immutable
    // native terminal. Re-attaching a fresh copy would drop its
    // publishedToParent flag and offer an already digested report again.
    if (
      receipt.phase === "terminal" &&
      graph.getReport(runId) &&
      graph.getNode(node.sessionId)?.status === status
    ) {
      ownedTerminalSynced.add(key);
      return;
    }
    let output =
      receipt.error?.message ??
      "Native task execution is unknown; inspect its receipt before retrying.";
    if (status === "completed") {
      const result = await ownedTaskExecution.publicResult(bindingId);
      const value: unknown = JSON.parse(result.text);
      if (
        !value ||
        typeof value !== "object" ||
        !("output" in value) ||
        typeof value.output !== "string"
      )
        throw new Error("Native task has no public terminal output");
      output = value.output;
    }
    if (
      useConductorGraphStore.getState().getNode(node.sessionId)?.runId !== runId
    )
      return;
    ownedTerminalSynced.add(key);
    graph.attachReport(parseStructuredReport(runId, status, output));
    graph.patchNode(node.sessionId, { status });
    runWaveEngineTick();
  })()
    .catch((error: unknown) => {
      useChatStore
        .getState()
        .setError(
          node.sessionId,
          `Native wave result is unresolved: ${formatAcpErrorMessage(error)}`,
        );
    })
    .finally(() => ownedSyncInFlight.delete(key));
}

// A token in a different chat cannot change a settled worker's report. Keep
// all other work in order, including native receipt reads and timed retries.
let unrelatedMessagePass: {
  inputs: readonly object[];
  sessionStateById: Record<string, SessionChatRuntime>;
  nodes: SessionNode[];
  workersByParent: Map<string, SessionNode[]>;
} | null = null;

function sameSyncRuntimeFields(
  left: SessionChatRuntime | undefined,
  right: SessionChatRuntime | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.chatState === right.chatState &&
    left.activeRunId === right.activeRunId &&
    left.isRunCancellationPending === right.isRunCancellationPending &&
    left.accountQuotaWaitUntil === right.accountQuotaWaitUntil &&
    left.error === right.error
  );
}

function sameSyncRuntimeMap(
  left: Record<string, SessionChatRuntime>,
  right: Record<string, SessionChatRuntime>,
): boolean {
  if (left === right) return true;
  const rightKeys = Object.keys(right);
  if (rightKeys.length !== Object.keys(left).length) return false;
  for (const key of rightKeys) {
    if (!Object.hasOwn(left, key)) return false;
    if (!sameSyncRuntimeFields(left[key], right[key])) return false;
  }
  return true;
}

function hasBudgetedTokenStateChange(
  left: Record<string, SessionChatRuntime>,
  right: Record<string, SessionChatRuntime>,
): boolean {
  const nodesById = useConductorGraphStore.getState().nodesById;
  for (const key of Object.keys(right)) {
    if (left[key]?.tokenState === right[key]?.tokenState) continue;
    if (nodesById[key]?.budget) return true;
  }
  return false;
}

function syncChildStatuses(unrelatedMessages = false): void {
  if (syncing) {
    syncRequestedWhileRunning = true;
    return;
  }
  syncing = true;
  try {
    runSyncPass(unrelatedMessages);
    if (syncRequestedWhileRunning) {
      syncRequestedWhileRunning = false;
      runSyncPass();
    }
  } finally {
    syncing = false;
    syncRequestedWhileRunning = false;
  }
}

function runSyncPass(unrelatedMessages = false): void {
  const graph = useConductorGraphStore.getState();
  const chat = useChatStore.getState();
  // A single write can change several slices before their listeners fire.
  const inputs = [
    graph,
    chat.queuedMessageBySession,
    chat.loadingSessionIds,
    useBackgroundTasksStore.getState().bySession,
    useMonitorJobStore.getState().liveOwnerIds,
  ];
  const previous =
    unrelatedMessages &&
    unrelatedMessagePass?.inputs.every((input, i) => input === inputs[i]) &&
    sameSyncRuntimeMap(
      unrelatedMessagePass.sessionStateById,
      chat.sessionStateById,
    )
      ? unrelatedMessagePass
      : null;
  unrelatedMessagePass = null;
  const nodes = previous?.nodes ?? Object.values(graph.nodesById);
  const workersByParent =
    previous?.workersByParent ?? indexWorkersByParent(nodes);
  const revisit: SessionNode[] = [];
  for (const node of nodes) {
    if (isBenchmarkSession(node.sessionId)) {
      revisit.push(node);
      syncOwnedWaveChild(node);
      continue;
    }
    if (node.role !== "orchestrator" && node.role !== "worker") continue;
    if (node.role === "orchestrator") revisit.push(node);
    const hasWorkers =
      node.role === "orchestrator" &&
      (workersByParent.get(node.sessionId)?.length ?? 0) > 0;
    if (hasWorkers) continue;
    const runtime = chat.sessionStateById[node.sessionId];
    const messages = chat.messagesBySession[node.sessionId];
    const summary = lastCompletedAssistantSummary(messages);
    // A reply without the report block leaves the run open for as long as
    // any of its background work lives. A reply that carries the block
    // closes the run over a background shell it left up, but not over
    // the hands it still has out: a session it started that is still
    // working, or a flock-monitor job that will wake it. Their end is
    // the step's end, and the report read then is the one that counts.
    const handsOut =
      (workersByParent.get(node.sessionId) ?? NO_WORKERS).some((child) =>
        isWorkingStatus(child.status),
      ) || sessionMonitorJobLive(node.sessionId);
    const heldOpen =
      node.role === "worker" &&
      (handsOut ||
        (!(summary && hasReportFence(summary)) &&
          sessionBackgroundWorkLive(node.sessionId, runtime?.activeRunId)));
    const turnRunning = Boolean(runtime && isSessionRunning(runtime.chatState));
    const nudgeOut = reportNudgeOut(node.sessionId, turnRunning);
    if (node.role === "worker") {
      const report = node.runId && graph.reportsByRunId[node.runId];
      if (
        isWorkingStatus(node.status) ||
        heldOpen ||
        nudgeOut ||
        !report ||
        (report.synthesized && report.status !== node.status) ||
        // The native receipt can arrive before the session's ownership row.
        node.runId?.startsWith("owned-task:")
      )
        revisit.push(node);
    }
    // A chat that has run and holds a message in its queue has not
    // ended: that message is sent next. It is how a turn its account's
    // limit cut off goes on (`limitContinuation.ts`), and nothing is
    // read into the cut-off turn meanwhile. A message the provider
    // holds for a reset is the wait below, shown as waiting.
    const queuedSend =
      runtime?.accountQuotaWaitUntil == null &&
      (Boolean(summary) || seenRunningBySession.has(node.sessionId)) &&
      (chat.queuedMessageBySession[node.sessionId]?.length ?? 0) > 0;
    let nextStatus = statusFromRuntime(
      node.sessionId,
      node.status,
      runtime,
      Boolean(summary),
      heldOpen || nudgeOut || queuedSend,
    );
    // A turn that ended while its chat was being loaded is read from the
    // transcript that load writes, not from the cache it is about to
    // replace: the run stays open until then.
    if (
      isWorkingStatus(node.status) &&
      reportStatusFromRun(nextStatus) !== null &&
      !finishedTranscriptReady(node.sessionId, syncChildStatuses)
    ) {
      continue;
    }
    // A wave step whose turn ended without the report block is asked for
    // it once, in its own chat, before the wave reads anything into the
    // silence. Only with its transcript in hand: a reply the cache does
    // not hold is not a reply without a report. Not when the operator
    // spoke to the step themselves, and not twice.
    if (
      nextStatus === "completed" &&
      node.role === "worker" &&
      node.managedBy === "wave" &&
      !node.reportNudged &&
      node.runId &&
      messages !== undefined &&
      !(summary && hasReportFence(summary)) &&
      !graph.getReport(node.runId) &&
      !childHadOperatorIntervention(messages) &&
      nudgeForReport(node)
    ) {
      nextStatus = "running";
    }
    if (nextStatus !== node.status) {
      graph.patchNode(node.sessionId, { status: nextStatus });
    }
    const reportStatus = reportStatusFromRun(nextStatus);
    if (!reportStatus || !node.runId) continue;
    const existing = graph.getReport(node.runId);
    const operatorIntervened = childHadOperatorIntervention(messages);
    if (existing?.publishedToParent) continue;
    if (
      !summary &&
      nextStatus === "completed" &&
      !seenRunningBySession.has(node.sessionId)
    ) {
      continue;
    }
    // No last message in the cache is not "the worker said nothing": the
    // cache holds only the sessions this window opened, and a wave child is
    // one nobody opens. Before a stand-in is written for a run that ended,
    // the transcript is read from the host; a stand-in goes in only for a
    // session that stays empty after the bounded retries.
    //
    // A run that already has its report needs no second reading: the report
    // was written from the transcript, and a cache that has since dropped it
    // says nothing new. Reading it again anyway turned every stopped step of
    // a long conductor into a replay every five seconds — the pass runs on
    // every streamed token, the cache holds ten chats, and eighteen stopped
    // steps evicted each other forever (2026-11-04), until the renderer was
    // too busy to answer `flockctl` at all.
    //
    // And a report the executor wrote is never given up for a stand-in.
    // One that says `blocked` or `failed` differs from its run's status
    // by design, so comparing the two let a cache that had dropped the
    // text trade the report for "The agent finished.": on 11-14 a step's
    // "blocked: spawn_not_allowed" reached its conductor as that, and
    // the conductor never learned why the wave had stopped.
    if (
      !summary &&
      existing &&
      (!existing.synthesized || existing.status === reportStatus)
    ) {
      continue;
    }
    if (!summary && node.managedBy === "wave") {
      const transcript = readWorkerTranscript(node.sessionId, () => undefined);
      if (transcript.kind === "unknown") continue;
    }
    const fallback =
      summary ??
      (reportStatus === "failed"
        ? runtime?.error ||
          lastFailureReason(messages) ||
          RUN_FALLBACK_SUMMARIES.failed
        : reportStatus === "cancelled"
          ? node.stopReason
            ? `${RUN_FALLBACK_SUMMARIES.cancelled} ${node.stopReason}`
            : RUN_FALLBACK_SUMMARIES.cancelled
          : RUN_FALLBACK_SUMMARIES.completed);
    // A run that ended without a word of its own gets a stand-in, flagged as
    // the app's writing: the digest needs a line for the step, but the wave
    // engine must not read "The agent was cancelled." as the step reporting.
    const next = {
      ...parseStructuredReport(node.runId, reportStatus, fallback),
      operatorIntervened,
      ...(summary ? {} : { synthesized: true }),
    };
    // Compare against the report this pass would write, not against the truth
    // of what is already stored: an existing report whose summary parsed empty
    // is still the same report, and treating it as absent re-attached it on
    // every pass — each write waking the store subscription that runs this
    // pass, until the stack gave out. Status, summary and the intervention
    // flag are the whole derivation: they all come from the same run and the
    // same message text, so equal values mean an identical report.
    // `fromReportBlock` is left out: a report stored before the app recorded
    // it stays as it was, and its worker waits for the wave to close.
    if (
      existing &&
      existing.status === next.status &&
      existing.summary === next.summary &&
      existing.operatorIntervened === next.operatorIntervened &&
      Boolean(existing.synthesized) === Boolean(next.synthesized)
    ) {
      continue;
    }
    graph.attachReport(next);
  }
  for (const node of nodes) {
    if (node.role !== "orchestrator") continue;
    const nextStatus = deriveOrchestratorStatus(node, workersByParent);
    if (nextStatus !== node.status) {
      graph.patchNode(node.sessionId, { status: nextStatus });
    }
  }
  // The engine runs on the statuses and reports this pass just wrote, so a step
  // that went terminal already has its report when an `access: "all"` successor
  // is scheduled, and a wave whose last step just landed builds its digest from
  // the reports of this same pass. Wave children publish through the engine's
  // closed loop; everything else publishes here.
  runWaveEngineTick();
  publishTerminalGroupDigests(
    (parentSessionId) => workersByParent.get(parentSessionId) ?? [],
  );
  if (!syncRequestedWhileRunning && chat === useChatStore.getState())
    unrelatedMessagePass = {
      inputs,
      sessionStateById: chat.sessionStateById,
      nodes: revisit,
      workersByParent,
    };
}

function hasPromotedSessionRelevantChange(
  previous: ReturnType<typeof useChatSessionStore.getState>["sessions"],
  next: ReturnType<typeof useChatSessionStore.getState>["sessions"],
): boolean {
  if (previous === next) return false;
  if (previous.length !== next.length) return true;
  for (let index = 0; index < next.length; index += 1) {
    const a = previous[index];
    const b = next[index];
    if (a === b) continue;
    if (
      a.id !== b.id ||
      a.clientSessionId !== b.clientSessionId ||
      a.title !== b.title ||
      a.userSetName !== b.userSetName ||
      a.executionOwner?.kind !== b.executionOwner?.kind ||
      a.executionOwner?.id !== b.executionOwner?.id
    ) {
      return true;
    }
  }
  return false;
}

function remapPromotedSessions(): void {
  const sessions = useChatSessionStore.getState().sessions;
  const graph = useConductorGraphStore.getState();
  for (const session of sessions) {
    if (session.executionOwner) continue;
    if (
      session.clientSessionId &&
      session.clientSessionId !== session.id &&
      graph.nodesById[session.clientSessionId]
    ) {
      graph.remapSessionId(session.clientSessionId, session.id);
    }
  }
  unlockConductorRolePlaceholderTitles();
  syncConductorTitlesFromSessions();
}

function syncConductorTitlesFromSessions(): void {
  const graph = useConductorGraphStore.getState();
  const sessions = useChatSessionStore.getState();
  for (const node of Object.values(graph.nodesById)) {
    if (node.role !== "conductor" && node.managedBy !== "agent-cli") {
      continue;
    }
    const session = sessions.getSession(node.sessionId);
    if (!session) {
      continue;
    }
    syncConductorDisplayNameFromTitle(node.sessionId, session.title);
  }
}

function unlockConductorRolePlaceholderTitles(): void {
  const graph = useConductorGraphStore.getState();
  for (const node of Object.values(graph.nodesById)) {
    if (node.role !== "conductor") {
      continue;
    }
    unlockConductorRolePlaceholderTitle(node.sessionId, node.displayName);
  }
}

/**
 * Older conductors were created as "Producer N" with userSetName, which
 * blocked harness title generation. If the chat title is still that role
 * placeholder, allow the next naming pass to replace it.
 */
function unlockConductorRolePlaceholderTitle(
  sessionId: string,
  displayName: string,
): void {
  const session = useChatSessionStore.getState().getSession(sessionId);
  if (!session?.userSetName) {
    return;
  }
  if (session.title.trim() !== displayName.trim()) {
    return;
  }
  useChatSessionStore.getState().patchSession(sessionId, {
    userSetName: false,
  });
}

/**
 * Nodes ACP has already said it does not know about.
 *
 * Without this the loop below asks again for every one of them on every
 * hydration pass, forever: an archived child is permanently missing from the
 * session store, so "missing" is not a condition that ever clears. On a graph
 * carrying a few dozen retired children that is a few dozen IPC round trips
 * per pass, all of them known in advance to fail.
 */
const unknownSessions = new BoundedSet(5_000);

async function hydrateMissingSessions(): Promise<void> {
  const graph = useConductorGraphStore.getState();
  const sessionStore = useChatSessionStore.getState();
  if (!sessionStore.hasHydratedSessions) return;
  const missing = Object.values(graph.nodesById).filter(
    (node) =>
      !sessionStore.getSession(node.sessionId) &&
      !unknownSessions.has(node.sessionId),
  );
  // In parallel: these are independent reads, and awaited one at a time they
  // made startup wait out the sum of every child's round trip.
  await Promise.all(
    missing.map(async (node) => {
      try {
        const session = await acpGetSessionInfo(node.sessionId);
        useChatSessionStore.setState((state) =>
          mergeAcpSessionInfo(state, session),
        );
      } catch {
        // Archived, or never persisted by ACP. Either way, asking again on
        // the next pass would fail the same way.
        unknownSessions.add(node.sessionId);
      }
    }),
  );
}

export function useConductorGraphSync(): void {
  useEffect(() => {
    remapPromotedSessions();
    reconcileStaleStatusesOnce();
    syncChildStatuses();
    void hydrateMissingSessions();

    // A restored task has no local send promise to poll it. Its final ACP
    // event may precede the atomic native terminal/output commit. Reconcile
    // only registered task-owned wave children until that commit is readable,
    // including after transient IPC failures and triggers lost to in-flight reads.
    const ownedStatusTimer = setInterval(() => {
      for (const node of Object.values(
        useConductorGraphStore.getState().nodesById,
      )) {
        syncOwnedWaveChild(node);
      }
    }, 1_000);

    const onStateChanged = () => {
      reconcileStaleStatusesOnce();
      syncChildStatuses();
    };
    // Selected rather than "any change at all". The pass derives statuses and
    // reports from exactly these six slices, while both stores are written for
    // many other reasons — a draft keystroke, a scroll target, a read flag —
    // and the chat store is written per streamed token. Each slice gets its own
    // subscription because zustand compares the selected value with `Object.is`
    // and a tuple of slices would be a new object every time, which is the same
    // as no selector at all.
    const unsubGraphNodes = useConductorGraphStore.subscribe(
      (state) => state.nodesById,
      onStateChanged,
    );
    const unsubGraphReports = useConductorGraphStore.subscribe(
      (state) => state.reportsByRunId,
      onStateChanged,
    );
    const unsubMessages = useChatStore.subscribe(
      (state) => state.messagesBySession,
      (messages, before) => {
        reconcileStaleStatusesOnce();
        const state = useChatStore.getState();
        const nodes = useConductorGraphStore.getState().nodesById;
        const ids = Object.keys(messages);
        syncChildStatuses(
          ids.length === Object.keys(before).length &&
            ids.every((id) => {
              if (messages[id] === before[id]) return true;
              const runtime = state.sessionStateById[id];
              if (
                !runtime?.streamingMessageId ||
                messages[id].length !== before[id]?.length
              ) {
                return false;
              }
              const node = nodes[id];
              return (
                !node ||
                (node.role !== "conductor" &&
                  isWorkingStatus(node.status) &&
                  isSessionRunning(runtime.chatState))
              );
            }),
        );
      },
    );
    const unsubRuntimes = useChatStore.subscribe(
      (state) => state.sessionStateById,
      (runtimes, before) => {
        if (sameSyncRuntimeMap(before, runtimes)) {
          if (hasBudgetedTokenStateChange(before, runtimes)) {
            reconcileStaleStatusesOnce();
            syncChildStatuses(true);
          }
          return;
        }
        onStateChanged();
      },
    );
    // A turn that ended under a load of its chat is read when the load is
    // done, and the loader clears this flag after it has written the
    // transcript.
    const unsubLoading = useChatStore.subscribe(
      (state) => state.loadingSessionIds,
      onStateChanged,
    );
    // The queued first send is what tells the stale-status reconcile that a
    // child with no runtime is about to get one.
    const unsubQueued = useChatStore.subscribe(
      (state) => state.queuedMessageBySession,
      onStateChanged,
    );
    const unsubSessions = useChatSessionStore.subscribe((state, previous) => {
      if (hasPromotedSessionRelevantChange(previous.sessions, state.sessions)) {
        unrelatedMessagePass = null;
        remapPromotedSessions();
      }
      if (state.hasHydratedSessions && !previous.hasHydratedSessions) {
        reconcileStaleStatusesOnce();
        void hydrateMissingSessions();
      }
    });
    // A worker's background work holds its run open, so the run settles the
    // moment that work ends, not on whatever change happens to come next.
    const unsubBackgroundTasks = useBackgroundTasksStore.subscribe(
      (state, previous) => {
        if (state.bySession !== previous.bySession) onStateChanged();
      },
    );
    const unsubMonitorJobs = useMonitorJobStore.subscribe((state, previous) => {
      if (state.liveOwnerIds !== previous.liveOwnerIds) onStateChanged();
    });
    const unsubSettled = onBackgroundWorkSettled(onStateChanged);

    return () => {
      unrelatedMessagePass = null;
      clearInterval(ownedStatusTimer);
      unsubGraphNodes();
      unsubGraphReports();
      unsubMessages();
      unsubRuntimes();
      unsubLoading();
      unsubQueued();
      unsubSessions();
      unsubBackgroundTasks();
      unsubMonitorJobs();
      unsubSettled();
    };
  }, []);
}
