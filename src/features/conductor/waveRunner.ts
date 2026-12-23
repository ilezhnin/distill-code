/**
 * The effectful shell of the wave engine.
 *
 * It runs from the global conductor sync (`useConductorGraphSync`), which is
 * mounted once for the whole app — so a wave keeps spawning and finishing with
 * the conductor chat closed, or never opened at all.
 *
 * Everything it decides is decided by the pure modules: `waveDetection.ts`
 * finds plan messages, `waveEngine.ts` admits plans and schedules steps,
 * `waveStore.ts` owns persistence, `waveNotices.ts` owns operator text. This
 * file only reads stores, spawns children and appends messages.
 *
 * Double-processing is impossible on two levels: a persisted tombstone per plan
 * message id (written before anything else happens, so a crash cannot lose it)
 * and in-memory in-flight sets for the async work the tombstone cannot cover —
 * the store subscription that calls this fires on every chat-store change.
 */

import { executorSelection } from "@/features/benchmarks/lib/executorSelection";
import { applicationExecutorConfiguration } from "@/features/benchmarks/lib/applicationExecutor";
import { DEFAULT_HARNESS_ID } from "@/features/providers/curatedProviders";
import { benchmarkErrorMessage } from "@/features/benchmarks/api/benchmarks";
import { formatAcpErrorMessage } from "@/shared/api/acpErrors";
import { isAppClosing } from "@/shared/lib/appClosing";
import { ownedTaskExecution } from "@/features/benchmarks/lib/ownedTaskExecution";
import { sameSessionExecutionTarget } from "@/features/chat/lib/sessionExecutionTarget";
import { sameSessionRunSettings } from "@/features/chat/lib/sessionRunSettings";
import {
  closeUnstartedWaveExecutor,
  hasPendingWaveOutcomeRetries,
  prepareWaveExecutor,
  waveExecutorAvailable,
  syncWaveExecutorOutcomes,
  resetWaveExecutorOutcomesForTests,
  waveExecutorKey,
} from "./waveExecutor";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useAccountQuotaWaitStore } from "@/features/chat/lib/accountQuotaWait";
import { isSessionRunning } from "@/features/chat/lib/sessionActivity";
import {
  noteSessionTurnEnded,
  sessionPulse,
} from "@/features/chat/lib/sessionPulse";
import { sessionBackgroundWorkLive } from "./backgroundWork";
import { attachedFoldersOf } from "./conductorFolders";
import { skipConductorNoticeRelay } from "./conductorNoticeRelay";
import { useChatStore } from "@/features/chat/stores/chatStore";
import {
  createSystemNotificationMessage,
  type Message,
} from "@/shared/types/messages";

import {
  hasConductorGraphHydrationFailed,
  isConductorGraphHydrated,
  useConductorGraphStore,
  whenConductorGraphHydrated,
} from "./conductorGraphStore";
import { stopOrchestratorSession } from "./orchestratorControls";
import { roleDisplayName, waveStepDisplayName } from "./roleLayers";
import { bindSessionScratch } from "./sessionScratch";
import { SpawnAclDeniedError } from "./spawnAcl";
import { scheduleChildCleanup } from "@/features/cron/childCleanup";
import { spawnConductorChildSession } from "./spawnOrchestrator";
import type { SessionNode } from "./types";
import { handleUnreadPlan } from "./unreadPlanBlock";
import { detectWavePlanCandidates } from "./waveDetection";
import { isBenchmarkSession } from "@/features/chat/lib/executionOwnership";
import {
  NEW_WORK_ON_HOLD_DETAIL,
  admitWavePlan,
  type WaveAdmission,
  advanceWave,
  createWaveState,
  isTerminalRunStatus,
  waveInterruptedBeforeReport,
  waveStepNode,
  withWavePhase,
  withWaveStepPhase,
  type WaveSpawnRequest,
  type WaveState,
} from "./waveEngine";
import { startWaveGitProbe } from "./waveGitProbe";
import {
  bumpWaveTelemetryCounter,
  countPlanlessConductorTurn,
  hasWaveTelemetryHydrationFailed,
  isWaveTelemetryHydrated,
  recordWaveClose,
  whenWaveTelemetryHydrated,
} from "./waveTelemetryStore";
import {
  parkInterruptedWave,
  processGoalTurns,
  processWaveDigests,
  processWaveVerdicts,
  resetWaveLifecycleForTests,
  restoreParkedWaveNotices,
  startDigestDispatch,
  startGoalDispatch,
  type PendingDigestDispatch,
  type PendingGoalDispatch,
} from "./waveLifecycle";
import { processRoadmaps, resetRoadmapSyncForTests } from "./roadmapSync";
import { verifyWaveStepReport } from "./waveReportVerification";
import {
  conductorDocumentsUnreadableNoticeText,
  waveQueuedNoticeText,
  waveQueuedStartedNoticeText,
  waveStepAdoptedNoticeText,
  waveStepInventoryFallbackNoticeText,
  waveStepResumedNoticeText,
  waveReportVerificationFailedNoticeText,
  waveStalledNoticeText,
  waveBlockedNoteUndeliveredText,
  waveStepBlockedNoticeText,
  waveStepExplicitModelNoticeText,
  waveStepModelNoticeText,
  persistFailureNoticeText,
  waveRejectionNoticeText,
  waveReportDegradedNoticeText,
  waveStepAllowanceWaitNoticeText,
  waveStepSilentNoticeText,
  waveRevisionBudgetResetNoticeText,
  waveSpawnFailureText,
  waveStepModelDowngradeNoticeText,
  waveStepLegacyModelEffortNoticeText,
  waveStepRunSettingsNoticeText,
  waveBudgetStopNotice,
  waveExecutorReconciliationFailureText,
  waveChildStopFailureText,
} from "./waveNotices";
import { BoundedSet } from "./boundedSet";
import {
  getPersistHealth,
  persistReadOutageScopes,
  resetPersistHealthForTests,
  takeUnreportedPersistFailure,
  totalPersistFailures,
  type PersistScope,
} from "./persistHealth";
import { WAVE_STOP_REASONS, stopWaveChildSessions } from "./waveStop";
import { enforceBudgets } from "./budgetGuard";
import { deliverEnvelope } from "./digestDelivery";
import { buildWaveBlockedNote } from "./waveDigest";
import { MAX_WAVE_REVISIONS, isWaveLive } from "./waveVerdict";
import { loadFailedAttemptsBlock } from "./taskMemory";
import {
  MAX_LIVE_WAVES_PER_CONDUCTOR,
  buildWaveResumePreamble,
  buildWaveStepPrompt,
} from "./wavePrompts";
import { loadWaveResumeContext } from "./waveResume";
import {
  advertisedModelForTarget,
  checkExplicitWaveStepModel,
  checkWaveStepModelDowngrade,
  checkWaveStepRunSettings,
  conductorExecutionTarget,
  judgeWaveStepRunSettings,
  modelDisplayName,
  planWaveStepRunSettings,
  resolveExplicitWaveStepModel,
  resolveWaveStepTarget,
  resolveWaveStepTargets,
  waveRoutingInputsReady,
  whenWaveRoutingInputsReady,
} from "./waveStepTarget";
import { resetConductorTranscriptsForTests } from "./waveTranscripts";
import {
  getWaveEngineState,
  hasWaveEngineStateHydrationFailed,
  hasWaveTombstone,
  isSupersededPlanMessage,
  isWaveEngineStateHydrated,
  pruneOrphanedWaves,
  setWaveEngineState,
  updateWaveEngineState,
  isConductorHeld,
  whenWaveEngineStateHydrated,
  withProcessedMessageWatermark,
  withWave,
  withWaveTombstone,
  withoutParkedWavesFor,
  type WaveEngineState,
} from "./waveStore";

/**
 * Cap on the in-memory "already looked at this message" marks.
 *
 * Comfortably more conductor turns than any session produces, and paired with
 * the persisted tombstones, which cover what a restart would otherwise forget.
 */
const MAX_REMEMBERED_PLAN_MESSAGES = 5_000;

/**
 * Plan messages taken up in this process. The tombstone is written in the same
 * synchronous block, so this only guards against re-entrancy inside one tick.
 */
const inFlightPlans = new BoundedSet(MAX_REMEMBERED_PLAN_MESSAGES);

/** `waveId:stepIndex` of spawns awaiting their child session. */
const inFlightSpawns = new Set<string>();

/**
 * The pins a conductor was already warned about: its session, the role, the
 * model the plan named and the one it ranks below. The warning says a fact
 * about the operator's ranking, and saying it for every step of every wave
 * told nobody anything new while each one woke the conductor (11-14: one per
 * step, for a pin the operator had asked for).
 */
const warnedModelPins = new BoundedSet(2_000);

/**
 * Settled conductor messages already scanned and found to carry no plan. The
 * sync subscription fires on every chat-store change, so without this the
 * engine would re-read every message of every conductor transcript per token.
 */
const scannedWithoutPlan = new BoundedSet(MAX_REMEMBERED_PLAN_MESSAGES);

interface IndexedWaveGraph {
  conductors: readonly SessionNode[];
  knownConductors: ReadonlySet<string>;
  byWaveId: ReadonlyMap<string, readonly SessionNode[]>;
  terminalWaveNodes: readonly SessionNode[];
}

const waveGraphIndexCache = new WeakMap<
  Record<string, SessionNode>,
  IndexedWaveGraph
>();

function indexWaveGraphNodes(
  nodesById: Record<string, SessionNode>,
): IndexedWaveGraph {
  const cached = waveGraphIndexCache.get(nodesById);
  if (cached) return cached;
  const conductors: SessionNode[] = [];
  const knownConductors = new Set<string>();
  const byWaveId = new Map<string, SessionNode[]>();
  const terminalWaveNodes: SessionNode[] = [];
  for (const node of Object.values(nodesById)) {
    if (node.role === "conductor" && !isBenchmarkSession(node.sessionId)) {
      conductors.push(node);
      knownConductors.add(node.sessionId);
    }
    if (node.waveId) {
      const bucket = byWaveId.get(node.waveId);
      if (bucket) bucket.push(node);
      else byWaveId.set(node.waveId, [node]);
    }
    if (
      node.managedBy === "wave" &&
      node.waveId &&
      node.stepIndex !== undefined &&
      node.runId &&
      (node.status === "completed" ||
        node.status === "failed" ||
        node.status === "cancelled" ||
        node.status === "stopped")
    ) {
      terminalWaveNodes.push(node);
    }
  }
  const indexed: IndexedWaveGraph = {
    conductors,
    knownConductors,
    byWaveId,
    terminalWaveNodes,
  };
  waveGraphIndexCache.set(nodesById, indexed);
  return indexed;
}

function nodesForWave(
  wave: WaveState,
  graphIndex: IndexedWaveGraph,
  nodesById: Record<string, SessionNode>,
): readonly SessionNode[] {
  const byWave = graphIndex.byWaveId.get(wave.waveId) ?? [];
  let extra: SessionNode[] | null = null;
  for (const step of wave.steps) {
    if (!step.sessionId) continue;
    const direct = nodesById[step.sessionId];
    if (direct && direct.waveId !== wave.waveId) {
      extra ??= [...byWave];
      if (!extra.includes(direct)) extra.push(direct);
    }
  }
  return extra ?? byWave;
}

let cleanPlanTranscripts = new WeakMap<
  readonly Message[],
  {
    held: boolean;
    length: number;
    last: Message | undefined;
    lastStatus: unknown;
  }
>();
let lastOutcomeSyncNodes: Record<string, SessionNode> | null = null;
let lastOutcomeSyncWaves: WaveEngineState["waves"] | null = null;

/** Re-entrancy guard: spawning writes stores, which call this again. */
let ticking = false;

/** True while a tick is parked until the folder's documents are read. */
let awaitingWaveHydration = false;

function conductorDocumentsHydrated(): boolean {
  return (
    isWaveEngineStateHydrated() &&
    isConductorGraphHydrated() &&
    // Telemetry too, and for a reason of its own: the first tick of a session
    // whose active chat is a conductor counts that transcript's planless turns
    // and any wave it admits, and the lifetime counters those land on used to
    // be *replaced* by this session's few when telemetry.json arrived a moment
    // later (admittedWaves 300 → 1). A counter that only ever goes up is worth
    // one wake-up. A telemetry read that gave up does not hold the engine:
    // unlike the other two, nothing about correctness depends on it.
    (isWaveTelemetryHydrated() || hasWaveTelemetryHydrationFailed())
  );
}

/**
 * True when the startup hydration gave up on either document.
 *
 * The engine then stays off for the session. A file that could not be read
 * is not a file that held nothing: a tick on the empty in-memory copy would
 * re-admit every plan in every loaded conductor transcript (no tombstones),
 * reset every `spawning` step whose child is on disk, and the first write
 * would replace the only copy of it all. Doing nothing is the only honest
 * move, and the startup log says why.
 */
function conductorDocumentsUnreadable(): boolean {
  return (
    hasWaveEngineStateHydrationFailed() || hasConductorGraphHydrationFailed()
  );
}

/**
 * Steps left `spawning` by a previous process are only adopted or reset on the
 * first tick of this one — mid-session a `spawning` step is just an awaited
 * spawn that has not registered its node yet.
 */
let hasResumedOrphanedSpawns = false;

/**
 * How long the engine waits, from the first tick that wanted to dispatch, for
 * the agent list and the provider inventories before it dispatches on
 * whatever has loaded. Startup normally settles both within seconds; the
 * bound is for a bridge whose first poll never answers.
 */
export const WAVE_ROUTING_INPUTS_WAIT_MS = 60_000;
let routingInputsReadyOverride: boolean | null = null;
let routingInputsWaitStartedAt: number | null = null;
let routingInputsWaitTimer: ReturnType<typeof setTimeout> | null = null;
let unwatchRoutingInputs: (() => void) | null = null;

/** Test seam for the dispatch gate; `null` restores the live answer. */
export function setWaveRoutingInputsReadyForTests(value: boolean | null): void {
  routingInputsReadyOverride = value;
}

function stopWaitingForRoutingInputs(): void {
  if (routingInputsWaitTimer !== null) {
    clearTimeout(routingInputsWaitTimer);
    routingInputsWaitTimer = null;
  }
  if (unwatchRoutingInputs) {
    unwatchRoutingInputs();
    unwatchRoutingInputs = null;
  }
}

/**
 * Whether a step may be dispatched on this tick.
 *
 * Routing a step reads the agent list (for its role's ranking) and the
 * provider inventories (for what each harness serves). Both load after the
 * sessions the engine waits for, so the first ticks of a restarted process
 * saw an empty world: a step left `spawning` by the previous process was
 * resumed on its recorded decision and refused for naming an "unknown
 * inventory row", and a fresh step would have inherited the conductor's
 * model with nothing said about its ranking. Until the inputs have loaded,
 * every step keeps its phase; the tick that finds them ready — woken by the
 * stores, or by the bound running out — schedules what was waiting.
 */
function waveDispatchInputsReady(): boolean {
  if (routingInputsReadyOverride !== null) return routingInputsReadyOverride;
  if (waveRoutingInputsReady()) {
    stopWaitingForRoutingInputs();
    return true;
  }
  const now = Date.now();
  if (routingInputsWaitStartedAt === null) {
    routingInputsWaitStartedAt = now;
    routingInputsWaitTimer = setTimeout(() => {
      routingInputsWaitTimer = null;
      console.warn(
        `[wave] agents or model inventories still loading after ${WAVE_ROUTING_INPUTS_WAIT_MS} ms; dispatching on what has loaded`,
      );
      runWaveEngineTick();
    }, WAVE_ROUTING_INPUTS_WAIT_MS);
    unwatchRoutingInputs = whenWaveRoutingInputsReady(() => {
      unwatchRoutingInputs = null;
      runWaveEngineTick();
    });
  }
  return now - routingInputsWaitStartedAt >= WAVE_ROUTING_INPUTS_WAIT_MS;
}

/**
 * Wave ids whose conductor was missing from the graph on the previous tick.
 * A wave is only pruned when it is orphaned on TWO consecutive ticks: the
 * draft-id remap of a conductor session lands between ticks, so a live wave
 * can legitimately be "orphaned" for exactly one of them, and pruning on the
 * first sighting erased it — running children and all — with no digest and no
 * notice (risk №3 of the wave audit).
 */
let onceOrphanedWaveIds = new Set<string>();

/**
 * Hard ceiling on one child spawn: session creation plus prompt delivery,
 * normally seconds. Without it a hung backend held the step in `spawning`
 * forever and the wave never finished. On timeout the step fails per Q2 (no
 * auto-retry, operator told why); a session that still materializes later is
 * stopped rather than adopted — the step's failure was already announced.
 */
export const WAVE_SPAWN_TIMEOUT_MS = 120_000;

/**
 * How long a completed step may stay reportless before its dependents (and
 * the digest) proceed on a synthesized "result unknown" stub. The report
 * parse routinely lands a tick after the status flip; the grace turns that
 * race into a short wait for the real report instead of a stub the verdict
 * would then be rendered on. A report that truly never comes (a worker that
 * finished without emitting `distill-report`) still degrades to the stub —
 * after the grace, not instead of it.
 */
export const WAVE_REPORT_GRACE_MS = 20_000;

/**
 * One stall sample per this much wall clock without progress (P61). A sample
 * is only taken while no child is working — none streaming, running a turn
 * or waiting on a task it backgrounded — so a long build or a long think is
 * never a stall; two such idle minutes in a row are, and any movement resets
 * the count.
 */
export const WAVE_STALL_SAMPLE_MS = 60_000;

/**
 * Consecutive stall samples that end the wave (P61). Two, following
 * Magentic-One's stall counter: one silent window is routine, two in a row
 * with literally nothing moving is a wedge — and the cheapest exit is the
 * digest/verdict cycle that already exists, with the conductor told why.
 */
export const WAVE_STALL_THRESHOLD = 2;

/**
 * How long a step's running turn may send nothing, with no tool call of its
 * own in flight, before the app says so. Long on purpose: a model at high
 * effort thinks for minutes without a token, and saying so early is the
 * noise that taught everyone to ignore the stall detector.
 */
export const WAVE_STEP_SILENCE_MS = 15 * 60_000;

/**
 * Since when each running step has been quiet, by session, and the quiet
 * it was already announced for. A step first seen running by this process
 * (after a restart) starts its clock then.
 */
const stepQuietSince = new Map<string, number>();
const stepSilenceAnnounced = new Map<string, number>();
let silenceTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSilenceTick(delayMs: number): void {
  if (silenceTimer !== null) return;
  silenceTimer = setTimeout(() => {
    silenceTimer = null;
    runWaveEngineTick();
  }, delayMs + 50);
}

/**
 * The steps of `wave` whose model has gone quiet: a turn that runs, is not
 * waiting on its provider's allowance or on a tool it started, and has sent
 * nothing for [`WAVE_STEP_SILENCE_MS`]. Each quiet spell is returned once.
 * The step is not stopped: silence is not proof, and the conductor or the
 * operator decides (see `waveStepSilentNoticeText`).
 */
export function quietWaveSteps(
  wave: WaveState,
  now = Date.now(),
): Array<{ stepIndex: number; sessionId: string; minutes: number }> {
  const chat = useChatStore.getState();
  const quiet: Array<{
    stepIndex: number;
    sessionId: string;
    minutes: number;
  }> = [];
  let nextCheckIn = Number.POSITIVE_INFINITY;
  for (const step of wave.steps) {
    if (step.phase !== "spawned" || !step.sessionId) continue;
    const sessionId = step.sessionId;
    const state = chat.sessionStateById[sessionId]?.chatState;
    const pulse = sessionPulse(sessionId);
    // A turn waiting on its provider's allowance is already shown as
    // waiting, and one with a tool call in flight waits on that tool.
    if (
      !state ||
      !isSessionRunning(state) ||
      state === "waiting" ||
      (pulse?.toolsInFlight ?? 0) > 0
    ) {
      stepQuietSince.delete(sessionId);
      stepSilenceAnnounced.delete(sessionId);
      // A turn that ended left no tool call running, whatever it reported.
      if (!state || !isSessionRunning(state)) noteSessionTurnEnded(sessionId);
      continue;
    }
    const firstSeen = stepQuietSince.get(sessionId) ?? now;
    stepQuietSince.set(sessionId, firstSeen);
    const since = Math.max(firstSeen, pulse?.lastEventAt ?? 0);
    const quietFor = now - since;
    if (quietFor < WAVE_STEP_SILENCE_MS) {
      nextCheckIn = Math.min(nextCheckIn, WAVE_STEP_SILENCE_MS - quietFor);
      continue;
    }
    if (stepSilenceAnnounced.get(sessionId) === since) continue;
    stepSilenceAnnounced.set(sessionId, since);
    quiet.push({
      stepIndex: step.stepIndex,
      sessionId,
      minutes: Math.floor(quietFor / 60_000),
    });
  }
  if (Number.isFinite(nextCheckIn)) scheduleSilenceTick(nextCheckIn);
  return quiet;
}

/** The allowance waits already told to the conductor: session → wait start. */
const allowanceWaitAnnounced = new Map<string, number>();

/**
 * The steps of `wave` whose chat waits for a spent allowance to come
 * back, each wait returned once. A rate-limit refusal or an outage is not
 * one: it is sent again within minutes and is shown on the step.
 */
export function allowanceWaitingWaveSteps(
  wave: WaveState,
): Array<{ stepIndex: number; sessionId: string; resetAt: number | null }> {
  const waits = useAccountQuotaWaitStore.getState().waits;
  const waiting: Array<{
    stepIndex: number;
    sessionId: string;
    resetAt: number | null;
  }> = [];
  for (const step of wave.steps) {
    if (step.phase !== "spawned" || !step.sessionId) continue;
    const wait = waits[step.sessionId];
    if (!wait || wait.reason !== "quota") {
      allowanceWaitAnnounced.delete(step.sessionId);
      continue;
    }
    if (allowanceWaitAnnounced.get(step.sessionId) === wait.startedAt) continue;
    allowanceWaitAnnounced.set(step.sessionId, wait.startedAt);
    waiting.push({
      stepIndex: step.stepIndex,
      sessionId: step.sessionId,
      resetAt: wait.resetAt,
    });
  }
  return waiting;
}

export function resetWaveStepSilenceForTests(): void {
  stepQuietSince.clear();
  stepSilenceAnnounced.clear();
  allowanceWaitAnnounced.clear();
  if (silenceTimer !== null) clearTimeout(silenceTimer);
  silenceTimer = null;
}

/** Single pending wake-up so a silent wave still gets its stall samples. */
let stallTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleStallTick(delayMs: number): void {
  if (stallTimer !== null) return;
  stallTimer = setTimeout(() => {
    stallTimer = null;
    runWaveEngineTick();
  }, delayMs + 50);
}

/**
 * The chat-store entries each wave child had on the previous tick, by session
 * id. The wave's own state does not move while a child works — a step that
 * streams for ten minutes is one `spawned` step the whole time — so without
 * this the stall detector counted every step longer than two sample windows
 * as wedged and stopped it mid-work. The chat store is immutable, so a new
 * reference for a child's messages or runtime is exactly "the child did
 * something since last time".
 */
const childActivitySnapshots = new Map<
  string,
  { messages: unknown; runtime: unknown }
>();

/**
 * Wall clock of the last movement seen on each running wave, in memory only.
 * Movement is frequent (every streamed token of every child), and persisting
 * it would write the wave document per token; the persisted
 * `lastProgressAt` stays the restart-safe floor and this refines it.
 */
const waveActivityAt = new Map<string, number>();

/**
 * True when any spawned child of the wave is working: it changed in the chat
 * store, its turn is still running, or a task it started in the background is.
 *
 * Silence is not a stall. A model at high effort thinks for minutes without
 * sending a token, and a worker waiting on a build it backgrounded sends
 * nothing until the build reports; both are a child at work, and on
 * 2026-10-31 the stall detector stopped exactly such a worker two quiet
 * minutes into composing its next step. A stall is a wave whose children
 * have all stopped working while the wave itself is not done.
 */
function waveChildrenWorking(wave: WaveState): boolean {
  const chat = useChatStore.getState();
  let working = false;
  for (const step of wave.steps) {
    if (step.phase !== "spawned" || !step.sessionId) continue;
    const messages = chat.messagesBySession[step.sessionId];
    const runtime = chat.sessionStateById[step.sessionId];
    // A flock-monitor job the child owns is its work as much as a background
    // shell is: both wake it when they end.
    if (
      (runtime && isSessionRunning(runtime.chatState)) ||
      sessionBackgroundWorkLive(step.sessionId, runtime?.activeRunId)
    ) {
      working = true;
    }
    const seen = childActivitySnapshots.get(step.sessionId);
    if (seen && seen.messages === messages && seen.runtime === runtime) {
      continue;
    }
    childActivitySnapshots.set(step.sessionId, { messages, runtime });
    // The first sighting is a baseline, not movement: after a restart every
    // child is "new" to this process, and that says nothing about whether it
    // is doing anything.
    if (seen) working = true;
  }
  return working;
}

/** Drops the activity marks of waves that are no longer running. */
function forgetSettledWaveActivity(state: WaveEngineState): void {
  const running = state.waves.filter((wave) => wave.phase === "running");
  const waveIds = new Set(running.map((wave) => wave.waveId));
  const sessionIds = new Set(
    running.flatMap((wave) =>
      wave.steps.flatMap((step) => (step.sessionId ? [step.sessionId] : [])),
    ),
  );
  for (const waveId of [...waveActivityAt.keys()]) {
    if (!waveIds.has(waveId)) waveActivityAt.delete(waveId);
  }
  for (const sessionId of [...childActivitySnapshots.keys()]) {
    if (!sessionIds.has(sessionId)) childActivitySnapshots.delete(sessionId);
  }
  for (const key of [...reportGraceDeadlines.keys()]) {
    const waveId = key.slice(0, key.lastIndexOf(":"));
    if (!waveIds.has(waveId)) reportGraceDeadlines.delete(key);
  }
}

/** `waveId:stepIndex` → grace deadline for a completed-but-reportless step. */
const reportGraceDeadlines = new Map<string, number>();

/** Single pending wake-up so an expired grace re-ticks a quiet app. */
let graceTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleGraceTick(delayMs: number): void {
  if (graceTimer !== null) return;
  graceTimer = setTimeout(() => {
    graceTimer = null;
    runWaveEngineTick();
  }, delayMs + 50);
}

function spawnKey(waveId: string, stepIndex: number): string {
  return `${waveId}:${stepIndex}`;
}

function conductorNodes(nodes: readonly SessionNode[]): SessionNode[] {
  return nodes.filter(
    (node) => node.role === "conductor" && !isBenchmarkSession(node.sessionId),
  );
}

function appendConductorNotice(
  sessionId: string,
  text: string,
  retryAction: boolean,
  type: "error" | "warning" = "error",
  retryDetail?: string,
): string {
  const message = createSystemNotificationMessage(
    text,
    type,
    retryAction
      ? { type: "retryWavePlan", sessionId, detail: retryDetail }
      : undefined,
  );
  useChatStore.getState().addMessage(sessionId, message);
  return message.id;
}

/** This conductor's waves that have not closed yet. */
function liveWavesFor(
  state: WaveEngineState,
  conductorSessionId: string,
): WaveState[] {
  return state.waves.filter(
    (wave) =>
      wave.conductorSessionId === conductorSessionId && isWaveLive(wave),
  );
}

/** This conductor's admitted waves still waiting for a slot, oldest first. */
function queuedWavesFor(
  state: WaveEngineState,
  conductorSessionId: string,
): WaveState[] {
  return state.waves
    .filter(
      (wave) =>
        wave.conductorSessionId === conductorSessionId &&
        wave.phase === "queued",
    )
    .sort((left, right) => left.createdAt - right.createdAt);
}

/**
 * Puts an admitted wave into the live loop: it sweeps the conductor's parked
 * waves (a new plan is a new root request), says when that resets a spent
 * revision budget, and takes the git baseline. One function for a plan
 * admitted straight into a slot and for a queued plan promoted into one, so
 * the two cannot drift.
 */
function activateWave(
  state: WaveEngineState,
  wave: WaveState,
): WaveEngineState {
  // P14: the cap is counted per plan message, so this new plan silently
  // restores a budget the previous request had spent to the last revision.
  // Read it before the parked wave is dropped — a moment later there is
  // nothing left to read it from.
  const budgetReset = state.waves.some(
    (parked) =>
      parked.conductorSessionId === wave.conductorSessionId &&
      parked.phase === "needsOperator" &&
      parked.revisionCount >= MAX_WAVE_REVISIONS,
  );
  const next = withWave(
    withoutParkedWavesFor(state, wave.conductorSessionId),
    withWavePhase(wave, "running"),
  );
  setWaveEngineState(next);
  bumpWaveTelemetryCounter("admittedWaves");
  if (budgetReset) {
    appendConductorNotice(
      wave.conductorSessionId,
      waveRevisionBudgetResetNoticeText(),
      false,
      "warning",
    );
  }
  // E3a baseline: what git saw in the working folder before any worker did
  // anything. Fire-and-forget — nothing waits on it; a baseline that never
  // lands just degrades the digest line to "not captured".
  startWaveGitProbe({
    waveId: wave.waveId,
    conductorSessionId: wave.conductorSessionId,
    point: "admission",
  });
  return next;
}

/**
 * Starts queued waves whose conductor has a free slot, oldest first.
 *
 * Runs every tick after the verdict and admission passes, so the tick that
 * closes a wave is the tick that starts the next one in its conductor's
 * queue. Nothing else wakes a queued wave, and nothing needs to.
 */
function promoteQueuedWaves(state: WaveEngineState): WaveEngineState {
  let next = state;
  const conductors = new Set(
    next.waves
      .filter((wave) => wave.phase === "queued")
      .map((wave) => wave.conductorSessionId),
  );
  for (const conductorSessionId of conductors) {
    let free =
      MAX_LIVE_WAVES_PER_CONDUCTOR -
      liveWavesFor(next, conductorSessionId).length;
    for (const queued of queuedWavesFor(next, conductorSessionId)) {
      if (free <= 0) break;
      free -= 1;
      next = activateWave(next, queued);
      appendConductorNotice(
        conductorSessionId,
        waveQueuedStartedNoticeText(),
        false,
        "warning",
      );
    }
  }
  return next;
}

function admitCandidates(state: WaveEngineState): WaveEngineState {
  const graph = useConductorGraphStore.getState();
  const chat = useChatStore.getState();
  const { conductors } = indexWaveGraphNodes(graph.nodesById);
  if (conductors.length === 0) return state;

  const conductorIdsToScan: string[] = [];
  for (const node of conductors) {
    const messages = chat.messagesBySession[node.sessionId];
    if (!messages?.length) continue;
    const held = isConductorHeld(state, node.sessionId);
    const last = messages[messages.length - 1];
    const lastStatus = last?.metadata?.completionStatus;
    const clean = cleanPlanTranscripts.get(messages);
    if (
      clean &&
      clean.held === held &&
      clean.length === messages.length &&
      clean.last === last &&
      clean.lastStatus === lastStatus
    ) {
      continue;
    }
    conductorIdsToScan.push(node.sessionId);
  }
  if (conductorIdsToScan.length === 0) return state;

  const candidates = detectWavePlanCandidates({
    conductorSessionIds: conductorIdsToScan,
    messagesBySession: chat.messagesBySession,
    isProcessed: (planMessageId, context) =>
      scannedWithoutPlan.has(planMessageId) ||
      inFlightPlans.has(planMessageId) ||
      hasWaveTombstone(state, planMessageId) ||
      // A wave that exists is proof its plan was admitted, and it is proof
      // the tombstone cannot give once the tombstone list has evicted it
      // (P19a). Without this an old plan message could be re-admitted as a
      // second wave beside the one it already produced.
      state.waves.some((wave) => wave.planMessageId === planMessageId) ||
      // The guard that outlives the tombstones: a plan older than the newest
      // message this engine has already handled for this conductor cannot be
      // new, whatever the tombstone list still remembers. Without it, opening
      // an old conductor chat after the cap evicted its tombstones replays its
      // first plan as a fresh root request and spawns real workers from it.
      // It only ever supersedes a message that predates this process, so a
      // system clock set backwards cannot silently stop plan admission.
      isSupersededPlanMessage(
        state,
        context.conductorSessionId,
        context.createdAt,
      ),
    markScanned: (messageId, context) => {
      scannedWithoutPlan.add(messageId);
      // The wave-rate denominator: a settled conductor turn that answered
      // directly. The telemetry store deduplicates re-scans after restarts.
      countPlanlessConductorTurn(context.conductorSessionId, context.createdAt);
    },
    // A plan the reply holds but does not show as its own: said, and asked
    // for once, instead of read as an answer with no plan in silence.
    onUnreadPlan: (messageId, context, reason) =>
      handleUnreadPlan({
        conductorSessionId: context.conductorSessionId,
        messageId,
        createdAt: context.createdAt,
        reason,
        held: isConductorHeld(state, context.conductorSessionId),
      }),
  });

  const candidateConductors = new Set(
    candidates.map((candidate) => candidate.conductorSessionId),
  );
  for (const conductorSessionId of conductorIdsToScan) {
    if (candidateConductors.has(conductorSessionId)) continue;
    const messages = chat.messagesBySession[conductorSessionId];
    if (!messages?.length) continue;
    const last = messages[messages.length - 1];
    cleanPlanTranscripts.set(messages, {
      held: isConductorHeld(state, conductorSessionId),
      length: messages.length,
      last,
      lastStatus: last?.metadata?.completionStatus,
    });
  }

  let next = state;
  for (const candidate of candidates) {
    if (inFlightPlans.has(candidate.planMessageId)) continue;
    inFlightPlans.add(candidate.planMessageId);

    // 4a/D5: a step's explicit model is checked against the live inventory
    // and limits HERE, while nothing is spawned — a refused plan costs the
    // conductor a replan, not a half-started wave. A conductor whose new
    // work the operator holds has its plan refused whatever it says.
    const admission: WaveAdmission = isConductorHeld(
      next,
      candidate.conductorSessionId,
    )
      ? {
          kind: "rejected",
          reason: "new-work-on-hold",
          detail: NEW_WORK_ON_HOLD_DETAIL,
        }
      : admitWavePlan(candidate.parse, {
          checkStepModel: checkExplicitWaveStepModel,
          checkStepRunSettings: (step) =>
            checkWaveStepRunSettings(step, candidate.conductorSessionId),
        });
    if (admission.kind === "rejected") {
      // Tombstone first: a rejected plan must never re-error, even if
      // appending the notice throws.
      next = withProcessedMessageWatermark(
        withWaveTombstone(next, {
          planMessageId: candidate.planMessageId,
          conductorSessionId: candidate.conductorSessionId,
          outcome: "rejected",
          at: Date.now(),
        }),
        candidate.conductorSessionId,
        candidate.createdAt,
      );
      setWaveEngineState(next);
      bumpWaveTelemetryCounter("rejectedPlans");
      appendConductorNotice(
        candidate.conductorSessionId,
        waveRejectionNoticeText(admission),
        true,
        "error",
        // Quoted back to the model when the operator asks for a new plan, so
        // the retry names the defect instead of asking blind (Q2 stays manual).
        admission.detail,
      );
      next = getWaveEngineState();
      continue;
    }

    const wave = createWaveState({
      waveId: crypto.randomUUID(),
      conductorSessionId: candidate.conductorSessionId,
      planMessageId: candidate.planMessageId,
      steps: admission.steps,
      ...(admission.parallel ? { maxParallel: admission.parallel } : {}),
      createdAt: Date.now(),
    });
    // Tombstone and watermark first, whatever happens to the wave next: an
    // admitted plan is never read as new again.
    next = withProcessedMessageWatermark(
      withWaveTombstone(next, {
        planMessageId: candidate.planMessageId,
        conductorSessionId: candidate.conductorSessionId,
        outcome: "spawned",
        at: Date.now(),
      }),
      candidate.conductorSessionId,
      candidate.createdAt,
    );
    // Several waves may be live per conductor, each with its own digest and
    // verdict; the cap bounds how many executors one conductor can put into
    // one working folder at once. Past it the plan waits its turn — in
    // order, behind anything already waiting — and the operator is told
    // where it stands. It is never dropped: a plan the conductor wrote and
    // the app silently ignored is what this replaces.
    const liveCount = liveWavesFor(next, candidate.conductorSessionId).length;
    const queuedCount = queuedWavesFor(
      next,
      candidate.conductorSessionId,
    ).length;
    if (liveCount >= MAX_LIVE_WAVES_PER_CONDUCTOR || queuedCount > 0) {
      next = withWave(next, withWavePhase(wave, "queued"));
      setWaveEngineState(next);
      appendConductorNotice(
        candidate.conductorSessionId,
        waveQueuedNoticeText({ liveCount, position: queuedCount + 1 }),
        false,
        "warning",
      );
      continue;
    }
    next = activateWave(next, wave);
  }
  return next;
}

function startSpawn(wave: WaveState, request: WaveSpawnRequest): void {
  const key = spawnKey(wave.waveId, request.stepIndex);
  inFlightSpawns.add(key);
  const stopUnadoptedChild = (sessionId: string) => {
    void stopOrchestratorSession(sessionId, WAVE_STOP_REASONS.unadopted).catch(
      (error: unknown) => {
        appendConductorNotice(
          wave.conductorSessionId,
          waveChildStopFailureText(benchmarkErrorMessage(error)),
          false,
        );
      },
    );
  };
  // 4a: an explicit step model wins over the role's ranking — the plan said
  // exactly where this step runs; the ranking is the default for steps that
  // did not. The ranking is not even consulted, so its fallback/near-limit
  // notices cannot fire about a model that is not going to be used.
  const explicitModel = request.step.model;
  const stepTarget = explicitModel
    ? undefined
    : resolveWaveStepTarget(request.step.role, request.step.modelClass);
  void (async () => {
    let timedOut = false;
    let preparedKey: string | undefined;
    let ownedBindingId: string | undefined;
    let childStarted = false;
    let closedBeforeStart = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // P33: a revision's workers are told what this same request already
      // tried and lost. It rides in the subtask rather than in the report
      // handoff because an `access: []` step gets no handoff at all, and the
      // step most likely to repeat a dead end is the one that cannot see the
      // previous wave.
      //
      // A first wave needs no historical-failure lookup. Every dispatch still
      // awaits the recorded executor decision below before creating a child.
      const failedAttempts =
        wave.revisionCount > 0
          ? await loadFailedAttemptsBlock({
              conductorSessionId: wave.conductorSessionId,
              rootRequestId: wave.rootRequestId,
              revisionCount: wave.revisionCount,
            })
          : null;
      let step = failedAttempts
        ? {
            ...request.step,
            subtask: `${request.step.subtask}\n\n${failedAttempts}`,
          }
        : request.step;
      // A step the app restart ended is continued, not redone: the new
      // executor is handed what the previous session last said and the status
      // file it named, under a line that says the brief's premises may be
      // stale. Read now, at dispatch, so it quotes the transcript as the host
      // has it rather than whatever the renderer's cache still held.
      if (request.resume) {
        const context = await loadWaveResumeContext({
          previousSessionId: request.resume.previousSessionId,
          workingDir:
            useChatSessionStore.getState().getSession(wave.conductorSessionId)
              ?.workingDir ?? undefined,
          attachedFolders: attachedFoldersOf(wave.conductorSessionId),
        });
        step = {
          ...step,
          subtask: `${buildWaveResumePreamble({
            previousSessionId: request.resume.previousSessionId,
            stepIndex: request.stepIndex,
            at: Date.now(),
            context,
          })}\n\n${step.subtask}`,
        };
        appendConductorNotice(
          wave.conductorSessionId,
          waveStepResumedNoticeText({
            stepIndex: request.stepIndex,
            name: roleDisplayName(request.step.role),
            handed: context.statusFile
              ? "status"
              : context.lastMessage
                ? "message"
                : "nothing",
          }),
          false,
          "warning",
        );
      }
      // Resolved at spawn, not carried from admission: an `access: "all"`
      // step can start long after the plan was admitted, and the inventory is
      // read fresh so the target names the model as it exists now. A model
      // that vanished in between fails the step per Q2 — the throw lands in
      // the catch below with the resolver's own explanation — never a silent
      // inherit (D5). A window that merely filled up since admission does not
      // fail a mid-flight wave: the instruction is honoured and the operator
      // warned, because killing the step over a meter that moved is worse
      // than the cut-off the meter predicts.
      let executionTarget = stepTarget?.target;
      // This is the baseline presented to executor selection. Notices below
      // are judged against the choice that actually reaches dispatch.
      let settingsModel = stepTarget
        ? advertisedModelForTarget(stepTarget.target)
        : undefined;
      let legacyEffort: string | undefined;
      if (explicitModel) {
        const resolved = resolveExplicitWaveStepModel(explicitModel);
        if (!resolved.ok) throw new Error(resolved.detail);
        executionTarget = resolved.target;
        settingsModel = resolved.model;
        legacyEffort = resolved.legacyEffort;
        if (legacyEffort) {
          // Tolerated, not taught: the step runs split, and the conductor is
          // told the shape so its next plan writes two fields.
          appendConductorNotice(
            wave.conductorSessionId,
            waveStepLegacyModelEffortNoticeText({
              stepIndex: request.stepIndex,
              name: roleDisplayName(request.step.role),
              requested: explicitModel,
              model: resolved.label,
              legacyEffort,
              effort: request.step.effort ?? legacyEffort,
            }),
            false,
            "warning",
          );
        }
        if (resolved.limit !== "clear") {
          appendConductorNotice(
            wave.conductorSessionId,
            waveStepExplicitModelNoticeText({
              stepIndex: request.stepIndex,
              name: roleDisplayName(request.step.role),
              model: resolved.label,
            }),
            false,
            "warning",
          );
        }
        // P12: a warning, never a refusal. 4a made the field legal and the
        // conductor may have a reason the ranking does not know — but a small
        // model under a JSON format constraint is where this protocol loses
        // the most, so the operator gets to see the trade being made.
        const inherited = useChatSessionStore
          .getState()
          .getSession(wave.conductorSessionId)?.executionTarget;
        // The target is a discriminated union whose model-less variants type
        // these as `never`, so read them by shape rather than by truthiness.
        const inheritedId =
          typeof inherited?.modelId === "string"
            ? inherited.modelId
            : undefined;
        const inheritedName =
          typeof inherited?.modelName === "string"
            ? inherited.modelName
            : inheritedId;
        const stepModelId =
          typeof resolved.target.modelId === "string"
            ? resolved.target.modelId
            : "";
        const downgrade = checkWaveStepModelDowngrade({
          roleId: request.step.role,
          step: { id: stepModelId, name: resolved.label },
          inherited: inheritedId
            ? { id: inheritedId, name: inheritedName ?? inheritedId }
            : undefined,
          stepLabel: resolved.label,
          inheritedLabel: inheritedName ?? "",
        });
        const pin = [
          wave.conductorSessionId,
          request.step.role,
          stepModelId,
          inheritedId ?? "",
        ].join("\0");
        if (downgrade && !warnedModelPins.has(pin)) {
          warnedModelPins.add(pin);
          appendConductorNotice(
            wave.conductorSessionId,
            waveStepModelDowngradeNoticeText({
              stepIndex: request.stepIndex,
              name: roleDisplayName(request.step.role),
              stepModel: downgrade.stepLabel,
              inheritedModel: downgrade.inheritedLabel,
            }),
            false,
            "warning",
          );
        }
      }
      if (!executionTarget) {
        settingsModel = advertisedModelForTarget(
          conductorExecutionTarget(wave.conductorSessionId),
        );
      }
      const stepRunSettings = planWaveStepRunSettings({
        step: request.step,
        ...(legacyEffort ? { legacyEffort } : {}),
        ...(stepTarget ? { ranked: stepTarget } : {}),
        model: settingsModel,
      });
      const prompt = buildWaveStepPrompt(step, request.previousReports, {
        stepIndex: request.stepIndex,
        totalSteps: request.totalSteps,
      });
      const selection = prepareWaveExecutor(wave, request, prompt, {
        target: executionTarget,
        runSettings: stepRunSettings.runSettings,
        ranked: Boolean(stepTarget),
        // A session the graph holds as ended — the one a restart killed, or
        // the operator stopped — is not an executor to adopt.
        sessionUsable: (sessionId) => {
          const node = useConductorGraphStore.getState().getNode(sessionId);
          return !node || !isTerminalRunStatus(node.status);
        },
      });
      let selectionExpired = false;
      void selection
        .then((late) => {
          if (selectionExpired) {
            if (late.owned)
              void ownedTaskExecution
                .cancel(late.owned.binding.id, true)
                .catch((failure: unknown) => {
                  appendConductorNotice(
                    wave.conductorSessionId,
                    `Native task cleanup is unresolved: ${formatAcpErrorMessage(failure)}`,
                    false,
                  );
                });
            return closeUnstartedWaveExecutor(
              late.requestKey,
              "failed",
              "Executor selection exceeded the dispatch deadline",
            );
          }
        })
        .catch(() => {
          /* The main await reports the selection failure. */
        });
      const prepared = await Promise.race([
        selection,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            selectionExpired = true;
            reject(
              new Error("Executor selection exceeded the dispatch deadline"),
            );
          }, WAVE_SPAWN_TIMEOUT_MS);
        }),
      ]);
      clearTimeout(timer);
      timer = undefined;
      preparedKey = prepared.requestKey;
      ownedBindingId = prepared.owned?.binding.id;
      if (prepared.error) throw new Error(prepared.error);
      if (prepared.adopt && !prepared.owned) {
        await bindSessionScratch(
          prepared.adopt.sessionId,
          wave.conductorSessionId,
          {
            waveId: wave.waveId,
            rootRequestId: wave.rootRequestId,
          },
        );
      }
      // Selection crosses an async storage boundary. A stopped wave must not
      // create a child just because its decision finished later.
      const current = getWaveEngineState().waves.find(
        (row) => row.waveId === wave.waveId,
      );
      if (
        !current ||
        current.phase !== "running" ||
        current.steps[request.stepIndex]?.phase !== "spawning"
      ) {
        await closeUnstartedWaveExecutor(
          preparedKey,
          "cancelled",
          "Wave stopped before dispatch",
        );
        closedBeforeStart = true;
        if (ownedBindingId)
          await ownedTaskExecution.cancel(ownedBindingId, true);
        return;
      }
      if (prepared.adopt) {
        // A session for this very step already exists — started by the
        // previous run of this app, or by a second Flock on the same folder.
        // Running a second worker beside it is the one thing worse than
        // refusing, so the existing session becomes the step's executor.
        const adopted = adoptExistingWaveSession(
          wave,
          request,
          prepared.adopt,
          preparedKey,
        );
        if (!adopted) {
          throw new Error(
            `Another Flock process started session ${prepared.adopt.sessionId} for this step, but this app does not know that session; open or stop it there before asking again`,
          );
        }
        childStarted = true;
        appendConductorNotice(
          wave.conductorSessionId,
          waveStepAdoptedNoticeText({
            stepIndex: request.stepIndex,
            name: roleDisplayName(request.step.role),
          }),
          false,
          "warning",
        );
        return;
      }
      if (
        prepared.selected &&
        !waveExecutorAvailable(request, prepared.selected, Boolean(stepTarget))
      ) {
        throw new Error(
          "Selected executor is no longer available for dispatch",
        );
      }
      const baselineTarget =
        executionTarget ?? conductorExecutionTarget(wave.conductorSessionId);
      executionTarget = prepared.selected?.target ?? executionTarget;
      // An absent settings record on a selected option means use its defaults,
      // never borrow the baseline model's effort or fast mode.
      const selectedRunSettings = prepared.selected
        ? prepared.selected.runSettings
        : stepRunSettings.runSettings;
      settingsModel = advertisedModelForTarget(
        executionTarget ?? baselineTarget,
      );
      const noticeModel = settingsModel
        ? modelDisplayName(settingsModel)
        : executionTarget?.modelName;
      if (prepared.fallbackNote) {
        appendConductorNotice(
          wave.conductorSessionId,
          waveStepInventoryFallbackNoticeText({
            stepIndex: request.stepIndex,
            name: roleDisplayName(request.step.role),
            model: noticeModel ?? "another model",
          }),
          false,
          "warning",
        );
      }
      const selectedRanking = explicitModel
        ? undefined
        : resolveWaveStepTargets(
            request.step.role,
            request.step.modelClass,
          ).find(
            (ranked) =>
              sameSessionExecutionTarget(ranked.target, executionTarget) &&
              sameSessionRunSettings(
                planWaveStepRunSettings({
                  step: request.step,
                  ranked,
                  model: settingsModel,
                }).runSettings,
                selectedRunSettings,
              ),
          );
      const selectionChanged = Boolean(
        prepared.selected &&
          !sameSessionExecutionTarget(prepared.selected.target, baselineTarget),
      );
      if (
        noticeModel &&
        !prepared.owned &&
        (selectionChanged ||
          selectedRanking?.fallback ||
          selectedRanking?.nearLimit)
      ) {
        appendConductorNotice(
          wave.conductorSessionId,
          waveStepModelNoticeText({
            stepIndex: request.stepIndex,
            name: roleDisplayName(request.step.role),
            model: noticeModel,
            nearLimit: selectedRanking?.nearLimit === true,
            selectionChanged,
            skipped: selectedRanking?.skipped,
          }),
          false,
          "warning",
        );
      }
      // WAVES: judge and name the same model/settings passed to the child,
      // after cancellation and live availability checks have succeeded.
      const dispatchedSettings = judgeWaveStepRunSettings(
        settingsModel,
        selectedRunSettings ?? {},
      );
      if (noticeModel && !prepared.owned) {
        const effort = selectedRunSettings?.effort;
        if (effort && !dispatchedSettings.effortApplied) {
          appendConductorNotice(
            wave.conductorSessionId,
            waveStepRunSettingsNoticeText({
              stepIndex: request.stepIndex,
              name: roleDisplayName(request.step.role),
              model: noticeModel,
              kind: "effort",
              effort,
            }),
            false,
            "warning",
          );
        }
        if (!dispatchedSettings.fastApplied) {
          appendConductorNotice(
            wave.conductorSessionId,
            waveStepRunSettingsNoticeText({
              stepIndex: request.stepIndex,
              name: roleDisplayName(request.step.role),
              model: noticeModel,
              kind: "fast",
            }),
            false,
            "warning",
          );
        }
      }
      const spawnPromise = spawnConductorChildSession({
        executorDecisionKey: preparedKey,
        ownedTask: prepared.owned,
        parentSessionId: wave.conductorSessionId,
        role: "worker",
        managedBy: "wave",
        waveId: wave.waveId,
        stepIndex: request.stepIndex,
        // The root request, not this wave: a revision is the same piece of
        // work, and counting it as a second one is how a task's real cost
        // gets split in half and stops looking like anything.
        taskId: wave.rootRequestId,
        ...(request.step.budget ? { budget: request.step.budget } : {}),
        anchorMessageId: wave.planMessageId,
        roleId: request.step.role,
        // "Scout · waveEngine", not three identical "Scout"s: the handle is
        // what makes chips, tabs and digests tell siblings apart. A label the
        // plan gave wins over the derived subtask handle.
        displayName: waveStepDisplayName(
          request.step.role,
          request.step.subtask,
          request.step.label,
        ),
        personaName: roleDisplayName(request.step.role),
        // The plan's explicit model when the step named one, else the role's
        // ranking walked against the live limits; `undefined` means "inherit
        // the conductor", which is what every wave child did before rankings
        // reached this path.
        ...(executionTarget ? { executionTarget } : {}),
        // P36: the effort and fast mode the step runs at — its own fields,
        // else the ranking's. A sibling of the target, never folded into the
        // model id. A step whose model came from the plan carries no ranked
        // settings: the plan pinned the model, and only its own fields say
        // how to run it.
        ...(selectedRunSettings ? { runSettings: selectedRunSettings } : {}),
        task: request.step.subtask,
        prompt,
      });
      // A spawn that beats the timeout after the step was already failed must
      // not run as an orphan worker: stop it instead of adopting it.
      spawnPromise
        .then(({ sessionId }) => {
          if (timedOut) stopUnadoptedChild(sessionId);
        })
        .catch(() => {
          // The main await below reports this rejection; nothing to do here.
        });
      const { sessionId, runId } = await Promise.race([
        spawnPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            reject(
              new Error(
                `the child session did not start within ${Math.round(WAVE_SPAWN_TIMEOUT_MS / 1000)}s`,
              ),
            );
          }, WAVE_SPAWN_TIMEOUT_MS);
        }),
      ]);
      childStarted = true;
      // Graph synchronization can adopt and finish a fast child before this
      // caller receives its processing ACK. Preserve that exact step instead
      // of recreating its bookkeeping or cancelling completed work.
      let adopted = false;
      updateWaveEngineState((state) => {
        const current = state.waves.find(
          (candidate) => candidate.waveId === wave.waveId,
        );
        const step = current?.steps.find(
          (candidate) => candidate.stepIndex === request.stepIndex,
        );
        if (!current || !step) return state;
        if (
          step.phase === "spawned" &&
          step.sessionId === sessionId &&
          step.runId === runId
        ) {
          adopted = true;
          // The graph sync adopted the node before this ACK. The step is
          // right about its session; what it still lacks are the dispatch
          // facts only this caller knows — the journal key the outcome sync
          // needs, and the note the digest prints.
          const facts = stepDispatchFacts(
            wave,
            request,
            prepared.requestKey,
            prepared.fallbackNote,
          );
          if (
            (facts.executorKey && !step.executorKey) ||
            (facts.dispatchNote && !step.dispatchNote)
          ) {
            return withWave(
              state,
              withWaveStepPhase(current, request.stepIndex, {
                phase: "spawned",
                ...facts,
              }),
            );
          }
          return state;
        }
        if (current.phase !== "running" || step.phase !== "spawning")
          return state;
        adopted = true;
        return withWave(
          state,
          withWaveStepPhase(current, request.stepIndex, {
            phase: "spawned",
            sessionId,
            runId,
            ...stepDispatchFacts(
              wave,
              request,
              prepared.requestKey,
              prepared.fallbackNote,
            ),
          }),
        );
      });
      if (!adopted) stopUnadoptedChild(sessionId);
      if (adopted && request.resume) {
        // The dead session stays in the graph for the operator to open; the
        // mark is what keeps the engine from reading it as the step again.
        useConductorGraphStore
          .getState()
          .patchNode(request.resume.previousSessionId, {
            supersededBySessionId: sessionId,
          });
      }
      if (!prepared.owned)
        await executorSelection
          .observe(preparedKey, {
            phase: "started",
            sessionId,
            runId,
            // What actually runs, which a fallback may have changed from the
            // recorded choice; the journal says so too, not only the digest.
            configuration: prepared.selected
              ? (applicationExecutorConfiguration(prepared.selected) ?? null)
              : null,
            outcome: null,
            reason:
              "Session created; the provider has not reported an executor configuration yet",
          })
          .catch((error: unknown) => {
            // The child already exists. Keep managing it even if journal storage
            // fails; treating this as a spawn failure would orphan real work.
            appendConductorNotice(
              wave.conductorSessionId,
              waveExecutorReconciliationFailureText(
                benchmarkErrorMessage(error),
              ),
              false,
            );
          });
    } catch (error) {
      if (preparedKey && !childStarted && !closedBeforeStart) {
        if (ownedBindingId)
          await ownedTaskExecution
            .cancel(ownedBindingId, true)
            .catch((failure: unknown) => {
              appendConductorNotice(
                wave.conductorSessionId,
                `Native task cleanup is unresolved: ${formatAcpErrorMessage(failure)}`,
                false,
              );
            });
        await closeUnstartedWaveExecutor(
          preparedKey,
          "failed",
          formatAcpErrorMessage(error),
        ).catch(() => {
          // The original failure is still surfaced below. No retry dispatch.
        });
      }
      // No auto-retry (Q2): the step is marked failed so later `access: "all"`
      // steps stop waiting on it, and the operator sees why.
      updateWaveEngineState((state) => {
        const current = state.waves.find(
          (candidate) => candidate.waveId === wave.waveId,
        );
        if (!current) return state;
        return withWave(
          state,
          withWaveStepPhase(current, request.stepIndex, {
            phase: "failed",
            // The notice below is transient; the step keeps the reason. The
            // host refuses with `{code, message}` objects, not `Error`s: read
            // through the shared formatter, or the reason reads
            // "[object Object]" in the digest.
            failureReason: formatAcpErrorMessage(error).slice(0, 2000),
          }),
        );
      });
      // A spawn the ACL refused already posted its own notice at the
      // chokepoint (spawnAcl.ts / spawnConductorChildSession); repeating it
      // as a generic spawn failure would say the same thing twice.
      if (!(error instanceof SpawnAclDeniedError)) {
        appendConductorNotice(
          wave.conductorSessionId,
          waveSpawnFailureText(request.stepIndex, formatAcpErrorMessage(error)),
          false,
        );
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      inFlightSpawns.delete(key);
      // The spawn's own store writes already re-entered this tick and were
      // rejected by the guard; run once more now that it has settled.
      runWaveEngineTick();
    }
  })();
}

/**
 * The dispatch facts a step keeps beside its session: the journal key when
 * it is not the default one, and the app's note about how the step was
 * routed, which the digest prints as the app's line.
 */
function stepDispatchFacts(
  wave: WaveState,
  request: WaveSpawnRequest,
  preparedKey: string,
  fallbackNote: string | undefined,
): { executorKey?: string; dispatchNote?: string } {
  const notes = [
    ...(request.resume
      ? [
          `Resumed in a new session after an app restart ended session ${request.resume.previousSessionId} (resume ${request.resume.resumeCount}); the new executor was handed that session's last message.`,
        ]
      : []),
    ...(fallbackNote ? [fallbackNote] : []),
  ];
  return {
    ...(preparedKey !== waveExecutorKey(wave.waveId, request.stepIndex)
      ? { executorKey: preparedKey }
      : {}),
    ...(notes.length > 0 ? { dispatchNote: notes.join(" ") } : {}),
  };
}

/**
 * Makes a session another process started for this step the step's executor.
 *
 * Only a session this app knows: the node needs its harness and project, and
 * a session the store has never seen is one the operator cannot open from
 * here either. Returns false then, and the caller fails the step with the
 * session named so the operator can go and look.
 */
function adoptExistingWaveSession(
  wave: WaveState,
  request: WaveSpawnRequest,
  adopt: { sessionId: string; runId: string | null },
  preparedKey: string,
): boolean {
  const session = useChatSessionStore.getState().getSession(adopt.sessionId);
  if (!session) return false;
  const graph = useConductorGraphStore.getState();
  const runId = adopt.runId ?? `adopted:${adopt.sessionId}`;
  if (!graph.getNode(adopt.sessionId)) {
    const target = session.executionTarget;
    graph.registerNode({
      sessionId: adopt.sessionId,
      projectId: session.projectId ?? "",
      role: "worker",
      managedBy: "wave",
      parentSessionId: wave.conductorSessionId,
      rootConductorId: wave.conductorSessionId,
      runId,
      harnessId: target?.harnessId ?? DEFAULT_HARNESS_ID,
      ...(typeof target?.modelId === "string"
        ? { modelId: target.modelId }
        : {}),
      displayName: waveStepDisplayName(
        request.step.role,
        request.step.subtask,
        request.step.label,
      ),
      roleId: request.step.role,
      status: "running",
      task: request.step.subtask,
      createdAt: Date.now(),
      anchorMessageId: wave.planMessageId,
      waveId: wave.waveId,
      stepIndex: request.stepIndex,
      taskId: wave.rootRequestId,
    });
  }
  const node = useConductorGraphStore.getState().getNode(adopt.sessionId);
  if (
    node?.parentSessionId === wave.conductorSessionId &&
    node.waveId === wave.waveId
  ) {
    scheduleChildCleanup(adopt.sessionId);
  }
  updateWaveEngineState((state) => {
    const current = state.waves.find(
      (candidate) => candidate.waveId === wave.waveId,
    );
    if (!current) return state;
    return withWave(
      state,
      withWaveStepPhase(current, request.stepIndex, {
        phase: "spawned",
        sessionId: adopt.sessionId,
        runId: node?.runId ?? runId,
        ...stepDispatchFacts(wave, request, preparedKey, undefined),
      }),
    );
  });
  return true;
}

function advanceWaves(state: WaveEngineState): {
  state: WaveEngineState;
  pending: Array<{ wave: WaveState; request: WaveSpawnRequest }>;
  blockedNotes: PendingBlockedNote[];
} {
  const graph = useConductorGraphStore.getState();
  const graphIndex = indexWaveGraphNodes(graph.nodesById);
  // Nothing is dispatched — neither a step left `spawning` by the previous
  // process nor a step whose turn has come — until the inputs routing reads
  // have loaded once, or the wait for them has run out. The steps keep their
  // phase; the tick that finds the inputs ready schedules them.
  const mayDispatch = waveDispatchInputsReady();
  const resumeOrphanedSpawns = mayDispatch && !hasResumedOrphanedSpawns;
  if (mayDispatch) hasResumedOrphanedSpawns = true;

  // Orphan cleanup, guarded twice. A graph that knows NO conductors while
  // waves are on the books is a hydration gap or a corrupt graph key — not a
  // world where every conductor chat vanished at once — so nothing is pruned
  // there. And a wave is only pruned on its second consecutive orphaned tick,
  // which rides out the conductor draft-id remap racing a tick.
  let next = state;
  const { knownConductors } = graphIndex;
  if (knownConductors.size > 0) {
    const orphaned = state.waves.filter(
      (wave) => !knownConductors.has(wave.conductorSessionId),
    );
    const prunable = new Set(
      orphaned
        .filter((wave) => onceOrphanedWaveIds.has(wave.waveId))
        .map((wave) => wave.waveId),
    );
    onceOrphanedWaveIds = new Set(orphaned.map((wave) => wave.waveId));
    if (prunable.size > 0) {
      // The prune erases these waves from the engine state; the telemetry
      // record is the only trace that they ran at all.
      for (const wave of orphaned) {
        if (prunable.has(wave.waveId)) recordWaveClose(wave, "pruned");
      }
      next = pruneOrphanedWaves(state, knownConductors, prunable);
    }
  } else {
    onceOrphanedWaveIds = new Set();
  }
  const pending: Array<{ wave: WaveState; request: WaveSpawnRequest }> = [];
  const blockedNotes: PendingBlockedNote[] = [];

  for (const wave of [...next.waves]) {
    // Only a running wave schedules work. Everything past `running` belongs to
    // the digest/verdict pass, which must never see a new spawn appear under it.
    if (wave.phase !== "running") continue;
    const nodes = nodesForWave(wave, graphIndex, graph.nodesById);
    const inFlight = new Set<number>();
    for (const step of wave.steps) {
      if (inFlightSpawns.has(spawnKey(wave.waveId, step.stepIndex))) {
        inFlight.add(step.stepIndex);
      }
    }
    const advanced = advanceWave(wave, {
      nodes,
      reportOf: graph.getReport,
      inFlight,
      resumeOrphanedSpawns,
      verifyStepReport: verifyWaveStepReport,
      allowSyntheticReportFor: (stepIndex) => {
        const key = spawnKey(wave.waveId, stepIndex);
        const now = Date.now();
        const deadline = reportGraceDeadlines.get(key);
        if (deadline === undefined) {
          reportGraceDeadlines.set(key, now + WAVE_REPORT_GRACE_MS);
          scheduleGraceTick(WAVE_REPORT_GRACE_MS);
          return false;
        }
        if (now < deadline) {
          scheduleGraceTick(deadline - now);
          return false;
        }
        return true;
      },
    });
    // 5b: a step that just went terminal on the "result unknown" stub is
    // announced to the operator. The engine's persisted `reportDegraded` flag
    // keeps this to one notice per step; this loop is only the messenger.
    for (const stepIndex of advanced.degraded) {
      const step = advanced.wave.steps.find(
        (candidate) => candidate.stepIndex === stepIndex,
      );
      const child = waveStepNode(advanced.wave, stepIndex, nodes);
      appendConductorNotice(
        wave.conductorSessionId,
        waveReportDegradedNoticeText(
          stepIndex,
          child?.displayName ??
            (step ? roleDisplayName(step.role) : `#${stepIndex + 1}`),
        ),
        false,
        "warning",
      );
    }
    // P62: a report the gate refused is announced where the operator is
    // looking, once — the persisted flag is the idempotency, this loop is
    // only the messenger, exactly like the degraded loop above.
    for (const stepIndex of advanced.verificationFailed) {
      const step = advanced.wave.steps.find(
        (candidate) => candidate.stepIndex === stepIndex,
      );
      const child = waveStepNode(advanced.wave, stepIndex, nodes);
      appendConductorNotice(
        wave.conductorSessionId,
        waveReportVerificationFailedNoticeText({
          stepIndex,
          name:
            child?.displayName ??
            (step ? roleDisplayName(step.role) : `#${stepIndex + 1}`),
          ...(step?.verificationDetail
            ? { detail: step.verificationDetail }
            : {}),
        }),
        false,
        "warning",
      );
    }
    // A step whose model has gone quiet is said so, to the operator and
    // through the relay to the conductor: either can steer it, stop it or
    // have it restarted, and until now neither was told anything.
    for (const quiet of quietWaveSteps(advanced.wave)) {
      const step = advanced.wave.steps.find(
        (candidate) => candidate.stepIndex === quiet.stepIndex,
      );
      const child = waveStepNode(advanced.wave, quiet.stepIndex, nodes);
      appendConductorNotice(
        wave.conductorSessionId,
        waveStepSilentNoticeText({
          stepIndex: quiet.stepIndex,
          name:
            child?.displayName ??
            (step ? roleDisplayName(step.role) : `#${quiet.stepIndex + 1}`),
          minutes: quiet.minutes,
          ...(child?.modelId ? { model: child.modelId } : {}),
        }),
        false,
        "warning",
      );
    }
    // A step whose provider's allowance ran out waits for the reset,
    // which may be hours away. The conductor is told at once, with the
    // time: waiting is one choice, and running the step on another
    // model now is the other.
    for (const waiting of allowanceWaitingWaveSteps(advanced.wave)) {
      const step = advanced.wave.steps.find(
        (candidate) => candidate.stepIndex === waiting.stepIndex,
      );
      const child = waveStepNode(advanced.wave, waiting.stepIndex, nodes);
      appendConductorNotice(
        wave.conductorSessionId,
        waveStepAllowanceWaitNoticeText({
          waveId: wave.waveId,
          stepIndex: waiting.stepIndex,
          name:
            child?.displayName ??
            (step ? roleDisplayName(step.role) : `#${waiting.stepIndex + 1}`),
          resetAt: waiting.resetAt,
          ...(child?.modelId ? { model: child.modelId } : {}),
        }),
        false,
        "warning",
      );
    }
    // A worker reported its step blocked. Nothing more of the wave starts
    // (the engine stopped scheduling), but nothing at work is killed either:
    // the running steps finish, and the wave completes into its digest with
    // the blocked report in it — the conductor judges it like any other.
    // While steps still run, the conductor is also told now, so it can
    // replan the blocked work beside them rather than after them. The
    // engine's persisted `blockedAnnounced` flag keeps both to one telling.
    if (advanced.blocked.length > 0) {
      const othersRunning = advanced.stillRunning.length > 0;
      const stepName = (stepIndex: number): string => {
        const step = advanced.wave.steps.find(
          (candidate) => candidate.stepIndex === stepIndex,
        );
        return (
          waveStepNode(advanced.wave, stepIndex, nodes)?.displayName ??
          (step ? roleDisplayName(step.role) : `#${stepIndex + 1}`)
        );
      };
      for (const blockedStep of advanced.blocked) {
        // The conductor gets the block in the note below, or in the digest
        // when nothing else runs; the notice is the operator's copy.
        skipConductorNoticeRelay(
          appendConductorNotice(
            wave.conductorSessionId,
            waveStepBlockedNoticeText({
              stepIndex: blockedStep.stepIndex,
              name: stepName(blockedStep.stepIndex),
              ...(blockedStep.reason ? { reason: blockedStep.reason } : {}),
              othersRunning,
            }),
            false,
            "warning",
          ),
        );
      }
      if (othersRunning) {
        blockedNotes.push({
          conductorSessionId: wave.conductorSessionId,
          text: buildWaveBlockedNote({
            waveId: wave.waveId,
            stepIndex: advanced.blocked[0].stepIndex,
            entries: advanced.blocked.map((blockedStep) => {
              const step = advanced.wave.steps.find(
                (candidate) => candidate.stepIndex === blockedStep.stepIndex,
              );
              const report = graph.getReport(step?.runId);
              return {
                node: { displayName: stepName(blockedStep.stepIndex) },
                report: report ?? {
                  runId:
                    step?.runId ??
                    `${wave.waveId}:step:${blockedStep.stepIndex}`,
                  status: "blocked",
                  ...(blockedStep.reason ? { reason: blockedStep.reason } : {}),
                  summary: blockedStep.reason ?? "",
                  decisions: [],
                  artifacts: [],
                  risks: [],
                  needsOperator: false,
                  nextSuggestedTask: null,
                },
              };
            }),
            stillRunning: advanced.stillRunning.map((stepIndex) => {
              const step = advanced.wave.steps.find(
                (candidate) => candidate.stepIndex === stepIndex,
              );
              return step?.label
                ? `step ${stepIndex + 1} "${step.label}"`
                : `step ${stepIndex + 1} (${stepName(stepIndex)})`;
            }),
          }),
        });
      }
    }
    // A wave that lost its working executors before anyone reported is over,
    // the way C3 ends it at digest time — but said here, before a dependent
    // step is spawned on a "result unknown" stub and before a digest of
    // nothing is sent for the conductor to judge (it judged one on 2026-11-01
    // and blamed the operator's model settings). Parked first, like the
    // blocked path; the retry offered is the operator's "ask anyway".
    if (
      waveInterruptedBeforeReport(
        advanced.wave,
        (stepIndex) => waveStepNode(advanced.wave, stepIndex, nodes)?.status,
        graph.getReport,
      )
    ) {
      const { state: parkedState, parked } = parkInterruptedWave(
        next,
        advanced.wave,
      );
      next = parkedState;
      stopWaveChildSessions(parked, WAVE_STOP_REASONS.interrupted);
      continue;
    }
    let current = advanced.wave;
    // P61: the stall detector. An advance that moved anything resets the
    // count; a run of sample-sized silent windows ends the wave through the
    // existing digest/verdict cycle — never a bigger plan, never a retry.
    // A child that streams, runs a turn or waits on a task it backgrounded is
    // working too, even though the wave's own state has nothing new to say
    // about it; only a wave whose children have all stopped can stall.
    const now = Date.now();
    const childrenWorking = waveChildrenWorking(current);
    if (!advanced.noProgress || childrenWorking) {
      waveActivityAt.set(wave.waveId, now);
    }
    if (advanced.noProgress && !childrenWorking) {
      const lastProgressAt = Math.max(
        current.lastProgressAt ?? current.createdAt,
        waveActivityAt.get(wave.waveId) ?? 0,
      );
      if (now - lastProgressAt >= WAVE_STALL_SAMPLE_MS) {
        current = {
          ...current,
          stallCount: (current.stallCount ?? 0) + 1,
          lastProgressAt: now,
        };
      }
    } else if ((current.stallCount ?? 0) > 0 || !current.lastProgressAt) {
      current = { ...current, stallCount: 0, lastProgressAt: now };
    }
    if ((current.stallCount ?? 0) >= WAVE_STALL_THRESHOLD) {
      // Phase first (crash-safe, same discipline as the blocked path), then
      // the wedged children are stopped, then the operator is told. The wave
      // is not parked: it goes to digest, where still-running steps stub as
      // "result unknown" and the digest says the wave stalled — the
      // conductor spends its verdict knowingly, inside the D4 cap.
      const stalledWave = withWavePhase(
        { ...current, stalled: true },
        "digestPending",
      );
      next = withWave(next, stalledWave);
      setWaveEngineState(next);
      stopWaveChildSessions(stalledWave, WAVE_STOP_REASONS.stalled);
      appendConductorNotice(
        wave.conductorSessionId,
        waveStalledNoticeText(current.stallCount ?? WAVE_STALL_THRESHOLD),
        false,
        "warning",
      );
      continue;
    }
    if (advanced.complete) {
      // The wave is no longer *running*, but it is far from over: its reports
      // now have to reach the conductor and come back as a verdict. The record
      // stays and moves into the closed loop.
      next = withWave(next, withWavePhase(current, "digestPending"));
      continue;
    }
    if (!mayDispatch) {
      next = withWave(next, current);
      continue;
    }
    for (const request of advanced.spawn) {
      current = withWaveStepPhase(current, request.stepIndex, {
        phase: "spawning",
      });
    }
    next = withWave(next, current);
    for (const request of advanced.spawn) {
      pending.push({ wave: current, request });
    }
  }
  forgetSettledWaveActivity(next);
  return { state: next, pending, blockedNotes };
}

/** A blocked-step note owed to a conductor, sent once the tick commits. */
interface PendingBlockedNote {
  conductorSessionId: string;
  text: string;
}

/**
 * Sends one blocked-step note. At most once: the step was flagged before the
 * tick committed, so a note lost to a failed send (or a restart) is not sent
 * again — the wave's digest still carries the report. A failed send is said
 * where the operator is looking.
 */
function startBlockedNoteDispatch(note: PendingBlockedNote): void {
  void (async () => {
    const result = await deliverEnvelope(note.conductorSessionId, note.text);
    if (result.status === "failed") {
      // About a delivery to the conductor that failed: sending it the same
      // way would only fail again.
      skipConductorNoticeRelay(
        appendConductorNotice(
          note.conductorSessionId,
          waveBlockedNoteUndeliveredText(result.detail ?? ""),
          false,
          "warning",
        ),
      );
    }
  })();
}

/**
 * One pass of the engine: admit new plans, then move every live wave forward.
 *
 * Safe to call as often as the store subscription fires. It is synchronous up
 * to the point where the persisted state records each spawn as `spawning`; only
 * then are the spawns themselves started, so a crash mid-spawn resumes rather
 * than duplicates.
 */
export function runWaveEngineTick(): void {
  // The window is closing: the host is about to stop every worker, and a
  // tick now would read those stops as steps finishing and start the next
  // ones on a process that ends in a second — a decision recorded and a
  // session half created, both orphaned. Whatever is live is resumed, or
  // parked as interrupted, by the next start.
  if (isAppClosing()) return;
  if (ticking) return;
  if (!useChatSessionStore.getState().hasHydratedSessions) return;
  if (!conductorDocumentsHydrated()) {
    // A document the startup hydration could not read, even after retrying:
    // the engine stays off rather than run on an empty copy of it.
    if (conductorDocumentsUnreadable()) {
      // Said in the chats it concerns. Without it the operator sees a
      // conductor that answers with a plan and an app that does nothing.
      reportConductorDocumentOutage();
      return;
    }
    // The folder's waves, tombstones and graph are not all in memory yet: a
    // tick now would re-admit plans the tombstones record, or reset a
    // `spawning` step whose child is in the graph file and spawn it twice.
    // One wake-up once both have landed. Each waiter fires exactly once, when
    // its document settles — read, or given up on — so the wake that finds
    // one still pending leaves the other waiter to finish the job.
    if (!awaitingWaveHydration) {
      awaitingWaveHydration = true;
      const wake = () => {
        if (conductorDocumentsUnreadable()) {
          awaitingWaveHydration = false;
          return;
        }
        if (!conductorDocumentsHydrated()) return;
        awaitingWaveHydration = false;
        runWaveEngineTick();
      };
      whenWaveEngineStateHydrated(wake);
      whenConductorGraphHydrated(wake);
      whenWaveTelemetryHydrated(wake);
    }
    return;
  }
  ticking = true;
  let pending: Array<{ wave: WaveState; request: WaveSpawnRequest }> = [];
  let blockedNotes: PendingBlockedNote[] = [];
  let digests: PendingDigestDispatch[] = [];
  let goalTurns: PendingGoalDispatch[] = [];
  try {
    // Budgets first, and before any of the phase machinery: an executor that
    // has passed its ceiling should not be given another tick of runway while
    // the engine decides what to do about everything else. Stopping it here
    // means the same tick sees it terminal and carries it through digest and
    // verdict exactly as any other stopped step.
    for (const breach of enforceBudgets()) {
      const node = useConductorGraphStore.getState().getNode(breach.sessionId);
      if (!node?.parentSessionId) continue;
      appendConductorNotice(
        node.parentSessionId,
        waveBudgetStopNotice(node.displayName, breach),
        false,
        "warning",
      );
    }
    // Verdicts first: a `revise` verdict is an assistant message with a wave
    // fence in it, and this pass tombstones that message id before the plan
    // detector below ever looks at it. Without this order the revision would be
    // admitted a second time as a fresh root wave, outside the revision cap.
    // Both passes may have to hydrate a conductor transcript that was never
    // loaded in this process; when one lands, they re-run through this same
    // tick rather than waiting for an unrelated chat-store change.
    const judged = processWaveVerdicts(getWaveEngineState(), runWaveEngineTick);
    // The roadmap the conductor publishes beside its plans and verdicts: read
    // before admission so a goal turn's answer is judged on the same tick.
    const mapped = processRoadmaps(judged, appendConductorNotice);
    const continued = processGoalTurns(mapped, runWaveEngineTick);
    const admitted = admitCandidates(continued.state);
    // A wave closed above may have freed a slot in its conductor's queue.
    const promoted = promoteQueuedWaves(admitted);
    const advanced = advanceWaves(promoted);
    const digested = processWaveDigests(advanced.state, runWaveEngineTick);
    setWaveEngineState(digested.state);
    goalTurns = continued.pending;
    restoreParkedWaveNotices(digested.state, runWaveEngineTick);
    // P61's heartbeat: a wedged child streams nothing, and nothing else
    // re-ticks a quiet engine — so as long as any wave is running, the next
    // stall sample is guaranteed a wake-up. One timer, self-rearming. A wave
    // waiting on a verdict needs the same heartbeat for the same reason: a
    // conductor that will never answer changes nothing, so without a wake-up
    // the silence samples would never be taken and the wave would sit live.
    if (
      digested.state.waves.some(
        (wave) => wave.phase === "running" || wave.phase === "awaitingVerdict",
      ) ||
      Object.values(digested.state.roadmaps).some(
        (roadmap) => roadmap.continueTurn !== undefined,
      )
    ) {
      scheduleStallTick(WAVE_STALL_SAMPLE_MS);
    }
    pending = advanced.pending;
    blockedNotes = advanced.blockedNotes;
    digests = digested.pending;
  } finally {
    ticking = false;
  }
  for (const { wave, request } of pending) {
    startSpawn(wave, request);
  }
  for (const note of blockedNotes) {
    startBlockedNoteDispatch(note);
  }
  for (const dispatch of digests) {
    startDigestDispatch(dispatch, runWaveEngineTick);
  }
  for (const dispatch of goalTurns) {
    startGoalDispatch(dispatch, runWaveEngineTick);
  }
  const engineState = getWaveEngineState();
  const currentNodesById = useConductorGraphStore.getState().nodesById;
  if (
    inFlightSpawns.size > 0 ||
    hasPendingWaveOutcomeRetries() ||
    lastOutcomeSyncNodes !== currentNodesById ||
    lastOutcomeSyncWaves !== engineState.waves
  ) {
    if (inFlightSpawns.size === 0) {
      lastOutcomeSyncNodes = currentNodesById;
      lastOutcomeSyncWaves = engineState.waves;
    } else {
      lastOutcomeSyncNodes = null;
      lastOutcomeSyncWaves = null;
    }
    const wavesById = new Map(
      engineState.waves.map((wave) => [wave.waveId, wave]),
    );
    const terminalNodes = indexWaveGraphNodes(
      currentNodesById,
    ).terminalWaveNodes.filter(
      (node) =>
        !node.waveId ||
        node.stepIndex === undefined ||
        !inFlightSpawns.has(spawnKey(node.waveId, node.stepIndex)),
    );
    syncWaveExecutorOutcomes(
      terminalNodes,
      (node, error) => {
        if (node.parentSessionId)
          appendConductorNotice(
            node.parentSessionId,
            waveExecutorReconciliationFailureText(benchmarkErrorMessage(error)),
            false,
          );
      },
      (node) =>
        node.waveId
          ? wavesById
              .get(node.waveId)
              ?.steps.find(
                (step) =>
                  step.stepIndex === node.stepIndex &&
                  step.sessionId === node.sessionId,
              )?.executorKey
          : undefined,
    );
  }
  reportPersistFailureOnce();
}

/**
 * Tells the operator, once, that the browser has stopped persisting state.
 *
 * Said after the tick's own work, in the conductor chats that have something
 * to lose — a live wave is exactly the state a restart would now drop, and a
 * conductor with none has nothing at risk to be warned about. When no wave is
 * live the report is left unclaimed, so the warning lands on the next wave
 * rather than being spent on an empty screen.
 */
function reportPersistFailureOnce(): void {
  const conductors = new Set(
    getWaveEngineState()
      .waves.filter(isWaveLive)
      .map((wave) => wave.conductorSessionId),
  );
  if (conductors.size === 0) return;
  const health = takeUnreportedPersistFailure();
  if (!health) return;
  const text = persistFailureNoticeText({
    failures: totalPersistFailures(health),
    ...(health.reason ? { reason: health.reason } : {}),
  });
  for (const sessionId of conductors) {
    appendConductorNotice(sessionId, text, false, "error");
  }
}

/** Conductor chats already told that their saved state could not be read. */
const documentOutageNoticeSentTo = new Set<string>();

/** The file each scope names, for a notice a person has to act on. */
const DOCUMENT_NAME_BY_SCOPE: Record<PersistScope, string> = {
  graph: "conductor/graph.json",
  waves: "conductor/waves.json",
  telemetry: "conductor/telemetry.json",
  "run-journal": "conductor/runs/*.json",
};

/**
 * Tells each conductor chat, once, that the engine is off for this session.
 *
 * Not gated on a live wave, unlike the write-refusal notice: the engine never
 * starts one while a document is unread, so waiting for a wave would mean
 * waiting forever. The dedup is per conductor rather than global, so a chat
 * opened later is still told rather than being the one that misses it.
 *
 * Telemetry is excluded: a telemetry read that gave up does not hold the
 * engine, so the operator has nothing to act on.
 */
function reportConductorDocumentOutage(): void {
  const documents = persistReadOutageScopes()
    .filter((scope) => scope === "graph" || scope === "waves")
    .map((scope) => DOCUMENT_NAME_BY_SCOPE[scope]);
  if (documents.length === 0) return;
  const reason = getPersistHealth().reason;
  const text = conductorDocumentsUnreadableNoticeText({
    documents,
    ...(reason ? { reason } : {}),
  });
  const nodes = Object.values(useConductorGraphStore.getState().nodesById);
  for (const node of conductorNodes(nodes)) {
    if (documentOutageNoticeSentTo.has(node.sessionId)) continue;
    documentOutageNoticeSentTo.add(node.sessionId);
    appendConductorNotice(node.sessionId, text, false, "error");
  }
}

/** Clears the process-local guards. Tests only. */
export function resetWaveRunnerForTests(): void {
  resetWaveExecutorOutcomesForTests();
  documentOutageNoticeSentTo.clear();
  resetPersistHealthForTests();
  resetWaveLifecycleForTests();
  resetConductorTranscriptsForTests();
  inFlightPlans.clear();
  inFlightSpawns.clear();
  scannedWithoutPlan.clear();
  cleanPlanTranscripts = new WeakMap();
  lastOutcomeSyncNodes = null;
  lastOutcomeSyncWaves = null;
  resetRoadmapSyncForTests();
  ticking = false;
  awaitingWaveHydration = false;
  hasResumedOrphanedSpawns = false;
  routingInputsReadyOverride = null;
  routingInputsWaitStartedAt = null;
  stopWaitingForRoutingInputs();
  onceOrphanedWaveIds = new Set();
  reportGraceDeadlines.clear();
  childActivitySnapshots.clear();
  waveActivityAt.clear();
  if (graceTimer !== null) {
    clearTimeout(graceTimer);
    graceTimer = null;
  }
  if (stallTimer !== null) {
    clearTimeout(stallTimer);
    stallTimer = null;
  }
}
