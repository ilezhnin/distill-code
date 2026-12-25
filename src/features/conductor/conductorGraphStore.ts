import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";

import type {
  NodeBudget,
  ReportPolicy,
  RunStatus,
  SessionManagedBy,
  SessionNode,
  SessionRole,
  StructuredReport,
} from "./types";
import {
  noteConductorRunStatus,
  remapSessionWorkState,
} from "@/features/stats/lib/usageLedger";
import { syncConductorNodesIntoUsageLedger } from "@/features/stats/lib/usageRecorder";
import { boundConductorGraph } from "./graphBounds";
import { isTerminalRunStatus } from "./waveEngine";
import {
  getWaveEngineState,
  updateWaveEngineState,
  withRemappedConductorSessionId,
} from "./waveStore";

import {
  CONDUCTOR_GRAPH_DOCUMENT,
  conductorDocument,
} from "./conductorDocuments";
import { notePersistFailure } from "./persistHealth";

export const CONDUCTOR_GRAPH_STORAGE_KEY = "flock:conductor-graph";

interface PersistedConductorGraph {
  version: 1;
  nodes: SessionNode[];
  reports: StructuredReport[];
}

interface ConductorGraphState {
  nodesById: Record<string, SessionNode>;
  reportsByRunId: Record<string, StructuredReport>;
}

interface ConductorGraphActions {
  registerNode: (node: SessionNode) => void;
  patchNode: (sessionId: string, patch: Partial<SessionNode>) => void;
  remapSessionId: (fromId: string, toId: string) => void;
  attachReport: (report: StructuredReport) => void;
  getNode: (sessionId: string) => SessionNode | undefined;
  getChildren: (parentSessionId: string) => SessionNode[];
  getReport: (runId: string | null | undefined) => StructuredReport | undefined;
}

export type ConductorGraphStore = ConductorGraphState & ConductorGraphActions;

function isRunStatus(value: unknown): value is RunStatus {
  return (
    value === "starting" ||
    value === "running" ||
    value === "waiting" ||
    value === "completed" ||
    value === "failed" ||
    value === "cancelled" ||
    value === "stopped"
  );
}

function isSessionRole(value: unknown): value is SessionRole {
  return (
    value === "conductor" ||
    value === "orchestrator" ||
    value === "worker" ||
    value === "plain-chat"
  );
}

function isSessionManagedBy(value: unknown): value is SessionManagedBy {
  return value === "ui" || value === "wave" || value === "agent-cli";
}

function parseNode(value: unknown): SessionNode | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<SessionNode>;
  if (
    typeof raw.sessionId !== "string" ||
    !raw.sessionId ||
    typeof raw.projectId !== "string" ||
    !isSessionRole(raw.role) ||
    typeof raw.displayName !== "string" ||
    typeof raw.harnessId !== "string" ||
    !isRunStatus(raw.status)
  ) {
    return null;
  }
  return {
    sessionId: raw.sessionId,
    projectId: raw.projectId,
    role: raw.role,
    // Migration: graphs persisted before `managedBy` existed load as "ui".
    managedBy: isSessionManagedBy(raw.managedBy) ? raw.managedBy : "ui",
    parentSessionId:
      typeof raw.parentSessionId === "string" ? raw.parentSessionId : null,
    rootConductorId:
      typeof raw.rootConductorId === "string" ? raw.rootConductorId : null,
    runId: typeof raw.runId === "string" ? raw.runId : null,
    harnessId: raw.harnessId,
    modelProviderId:
      typeof raw.modelProviderId === "string" ? raw.modelProviderId : undefined,
    modelId: typeof raw.modelId === "string" ? raw.modelId : undefined,
    effort:
      typeof raw.effort === "string" && raw.effort ? raw.effort : undefined,
    fast: typeof raw.fast === "boolean" ? raw.fast : undefined,
    displayName: raw.displayName,
    icon: typeof raw.icon === "string" ? raw.icon : undefined,
    personaId: typeof raw.personaId === "string" ? raw.personaId : undefined,
    roleId: typeof raw.roleId === "string" ? raw.roleId : undefined,
    status: raw.status,
    task: typeof raw.task === "string" ? raw.task : undefined,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : undefined,
    finishedAt: typeof raw.finishedAt === "number" ? raw.finishedAt : undefined,
    anchorMessageId:
      typeof raw.anchorMessageId === "string" ? raw.anchorMessageId : undefined,
    waveId: typeof raw.waveId === "string" ? raw.waveId : undefined,
    stepIndex:
      typeof raw.stepIndex === "number" && Number.isInteger(raw.stepIndex)
        ? raw.stepIndex
        : undefined,
    budget: parseNodeBudget(raw.budget),
    reportPolicy: isReportPolicy(raw.reportPolicy)
      ? raw.reportPolicy
      : undefined,
    taskId: typeof raw.taskId === "string" ? raw.taskId : undefined,
    parentAcknowledged: raw.parentAcknowledged === true ? true : undefined,
    stopReason:
      typeof raw.stopReason === "string" && raw.stopReason
        ? raw.stopReason.slice(0, 500)
        : undefined,
    interruptedByRestart: raw.interruptedByRestart === true ? true : undefined,
    supersededBySessionId:
      typeof raw.supersededBySessionId === "string" && raw.supersededBySessionId
        ? raw.supersededBySessionId
        : undefined,
  };
}

function isReportPolicy(value: unknown): value is ReportPolicy {
  return (
    value === "on-completion" ||
    value === "on-milestone" ||
    value === "on-request"
  );
}

/**
 * A persisted budget, keeping only the limits that are still limits.
 *
 * A field that came back as a string, a zero or a NaN is dropped rather than
 * repaired: this decides when a running agent is killed, and a ceiling nobody
 * can read is not one to guess at.
 */
function parseNodeBudget(value: unknown): NodeBudget | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  const budget: NodeBudget = {};
  for (const key of ["usd", "tokens", "minutes"] as const) {
    const amount = raw[key];
    if (typeof amount === "number" && Number.isFinite(amount) && amount > 0) {
      budget[key] = amount;
    }
  }
  return Object.keys(budget).length > 0 ? budget : undefined;
}

function parseReport(value: unknown): StructuredReport | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<StructuredReport>;
  if (
    typeof raw.runId !== "string" ||
    !raw.runId ||
    (raw.status !== "completed" &&
      raw.status !== "failed" &&
      raw.status !== "cancelled" &&
      raw.status !== "blocked") ||
    typeof raw.summary !== "string"
  ) {
    return null;
  }
  return {
    runId: raw.runId,
    status: raw.status,
    ...(typeof raw.reason === "string" && raw.reason
      ? { reason: raw.reason }
      : {}),
    summary: raw.summary,
    decisions: Array.isArray(raw.decisions)
      ? raw.decisions.filter((item): item is string => typeof item === "string")
      : [],
    artifacts: Array.isArray(raw.artifacts)
      ? raw.artifacts.flatMap((item) => {
          if (!item || typeof item !== "object") return [];
          const artifact = item as StructuredReport["artifacts"][number];
          if (typeof artifact.label !== "string") return [];
          return [
            {
              label: artifact.label,
              ...(typeof artifact.path === "string"
                ? { path: artifact.path }
                : {}),
              ...(typeof artifact.url === "string"
                ? { url: artifact.url }
                : {}),
            },
          ];
        })
      : [],
    risks: Array.isArray(raw.risks)
      ? raw.risks.filter((item): item is string => typeof item === "string")
      : [],
    needsOperator: raw.needsOperator === true,
    nextSuggestedTask:
      typeof raw.nextSuggestedTask === "string" ? raw.nextSuggestedTask : null,
    publishedToParent: raw.publishedToParent === true,
    operatorIntervened: raw.operatorIntervened === true,
    ...(raw.synthesized === true ? { synthesized: true } : {}),
    ...(raw.fromReportBlock === true ? { fromReportBlock: true } : {}),
  };
}

function loadPersistedGraph(): ConductorGraphState {
  if (typeof window === "undefined") {
    return { nodesById: {}, reportsByRunId: {} };
  }
  try {
    const stored = window.localStorage.getItem(CONDUCTOR_GRAPH_STORAGE_KEY);
    if (!stored) return { nodesById: {}, reportsByRunId: {} };
    return parsePersistedGraph(JSON.parse(stored));
  } catch {
    return { nodesById: {}, reportsByRunId: {} };
  }
}

function graphPayload(state: ConductorGraphState): PersistedConductorGraph {
  return {
    version: 1,
    nodes: Object.values(state.nodesById),
    reports: Object.values(state.reportsByRunId),
  };
}

function parsePersistedGraph(raw: unknown): ConductorGraphState {
  const parsed = raw as PersistedConductorGraph | null;
  if (!parsed || parsed.version !== 1) {
    return { nodesById: {}, reportsByRunId: {} };
  }
  const nodesById: Record<string, SessionNode> = {};
  for (const node of parsed.nodes ?? []) {
    const parsedNode = parseNode(node);
    if (parsedNode) nodesById[parsedNode.sessionId] = parsedNode;
  }
  const reportsByRunId: Record<string, StructuredReport> = {};
  for (const report of parsed.reports ?? []) {
    const parsedReport = parseReport(report);
    if (parsedReport) reportsByRunId[parsedReport.runId] = parsedReport;
  }
  return { nodesById, reportsByRunId };
}

const graphDocument = conductorDocument<ConductorGraphState>({
  path: CONDUCTOR_GRAPH_DOCUMENT,
  legacyStorageKey: CONDUCTOR_GRAPH_STORAGE_KEY,
  scope: "graph",
  parse: parsePersistedGraph,
  serialize: graphPayload,
});

function persistGraph(state: ConductorGraphState): void {
  if (typeof window === "undefined") return;
  if (graphDocument.active) {
    // Never before the folder has been read. The file is the only copy of
    // every past executor and report; a write from the in-memory copy before
    // the read landed — or after it failed — would replace them all with the
    // one node this session just registered. The change stays in memory and
    // is written the moment a read succeeds.
    if (!graphReadSucceeded) {
      graphWriteHeld = true;
      return;
    }
    // Debounced, atomic, and in the operator's own folder. A refused write
    // still reaches `persistHealth` — through the document's error hook now
    // rather than a `catch` here.
    graphDocument.write(state);
    return;
  }
  try {
    window.localStorage.setItem(
      CONDUCTOR_GRAPH_STORAGE_KEY,
      JSON.stringify(graphPayload(state)),
    );
  } catch (error) {
    // Still swallowed — a quota error must not take a running wave with it —
    // but no longer silent: P18 records it so the engine can say once that
    // the graph has stopped being durable.
    notePersistFailure("graph", error);
  }
}

/**
 * Reads the folder's copy and folds in whatever it knows and memory does not.
 *
 * Memory wins on every conflict. Between this module's synchronous
 * `localStorage` load and this read landing, a session can already have
 * registered a node — replacing the state wholesale would drop it, and the
 * node the app just created is more certainly true than the file on disk.
 *
 * Rejects when the folder has a graph that could not be read, and leaves the
 * store exactly as it was: not hydrated, writes still held. The caller may
 * try again; when it gives up it says so through
 * {@link markConductorGraphHydrationFailed}, so nothing waits forever.
 */
export async function hydrateConductorGraph(): Promise<void> {
  if (!graphDocument.active) return;
  const stored = await graphDocument.read();
  // From here the file is known, so writing over it is safe.
  graphReadSucceeded = true;
  if (stored) mergeStoredGraph(stored);
  // A write the gate refused is owed now — with the folder's entries folded
  // in, so the file gains this session's node without losing its own.
  if (graphWriteHeld) {
    graphWriteHeld = false;
    persistGraph(useConductorGraphStore.getState());
  }
  markConductorGraphHydrated();
}

/** Where the folder read stands. `pending` until it settles either way. */
let graphHydration: "pending" | "hydrated" | "failed" = "pending";
/** True once one read succeeded — the write gate, distinct from the phase. */
let graphReadSucceeded = false;
/** True when a write was refused by the gate and is owed after the read. */
let graphWriteHeld = false;
const graphHydrationWaiters = new Set<() => void>();

/**
 * True once the folder's graph has been folded in — or when there is no
 * folder to wait for.
 *
 * Until then the graph is only what this process registered, and anything
 * that reads "no node" as a fact is wrong: the memory ACL treats a session
 * with no node as the operator's own chat (so a worker's fence would be
 * honoured), the startup reconcile would run over an empty graph once and
 * never demote the stale nodes that arrive a moment later, and the wave
 * engine would reset a `spawning` step whose child is in the file.
 *
 * False after a failed read too — an unreadable file is not an empty one.
 */
export function isConductorGraphHydrated(): boolean {
  if (graphHydratedForTests !== null) return graphHydratedForTests === true;
  return graphHydration === "hydrated" || !graphDocument.active;
}

/**
 * True when the caller stopped trying to read the folder's graph. The store
 * is then neither hydrated nor going to be this session.
 */
export function hasConductorGraphHydrationFailed(): boolean {
  if (graphHydratedForTests !== null) return graphHydratedForTests === "failed";
  return graphHydration === "failed";
}

let graphHydratedForTests: boolean | "failed" | null = null;

function releaseGraphHydrationWaiters(): void {
  const waiters = [...graphHydrationWaiters];
  graphHydrationWaiters.clear();
  for (const waiter of waiters) {
    try {
      waiter();
    } catch {
      // One waiter that throws must not keep the others waiting.
    }
  }
}

function markConductorGraphHydrated(): void {
  graphHydration = "hydrated";
  releaseGraphHydrationWaiters();
}

/**
 * Records that the folder's graph will not be read this session.
 *
 * Called by the startup hydration after its last retry. The waiters run — a
 * waiter that never runs is an engine that never learns it must stay off —
 * and each one reads {@link isConductorGraphHydrated} (still false) and
 * {@link hasConductorGraphHydrationFailed} (now true) to decide.
 */
export function markConductorGraphHydrationFailed(): void {
  if (graphHydration === "hydrated") return;
  graphHydration = "failed";
  releaseGraphHydrationWaiters();
}

/** Calls `callback` once the folder read settles. Returns a way to unsubscribe. */
export function whenConductorGraphHydrated(callback: () => void): () => void {
  if (isConductorGraphHydrated() || hasConductorGraphHydrationFailed()) {
    callback();
  } else {
    graphHydrationWaiters.add(callback);
  }
  return () => {
    graphHydrationWaiters.delete(callback);
  };
}

/**
 * Pins the hydration answer — read, not read, or given up on — or (`null`)
 * returns it to the real one. When pinned to true, parked waiters run.
 * Tests only.
 */
export function setConductorGraphHydratedForTests(
  hydrated: boolean | "failed" | null,
): void {
  graphHydratedForTests = hydrated;
  // Pinning "not read" also forgets a real read, so that returning to the
  // real answer waits for the next hydration.
  if (hydrated === false) graphHydration = "pending";
  if (hydrated === true) markConductorGraphHydrated();
  if (hydrated === "failed") markConductorGraphHydrationFailed();
}

/** Forgets every read, held write and waiter. Tests only. */
export function resetConductorGraphHydrationForTests(): void {
  graphHydratedForTests = null;
  graphHydration = "pending";
  graphReadSucceeded = false;
  graphWriteHeld = false;
  graphHydrationWaiters.clear();
}

function mergeStoredGraph(stored: ConductorGraphState): void {
  // Subscribers run synchronously inside `setState`, so this flag is exactly
  // the window in which a listener is looking at the folder's entries joining
  // memory rather than at something that just happened.
  mergingStoredGraph = true;
  try {
    useConductorGraphStore.setState((current) => {
      const nodesById = { ...stored.nodesById, ...current.nodesById };
      const reportsByRunId = {
        ...stored.reportsByRunId,
        ...current.reportsByRunId,
      };
      return { nodesById, reportsByRunId };
    });
  } finally {
    mergingStoredGraph = false;
  }
}

/** True only while {@link hydrateConductorGraph} is folding the file in. */
let mergingStoredGraph = false;

/**
 * True while the notification a subscriber is handling is the folder's graph
 * joining memory.
 *
 * The wave store says the same thing through its change notice; the graph store
 * has no notice to carry it, so it is a flag. It exists for the run journal
 * (P27), which derives "what happened" from store transitions: nothing happens
 * when the file lands — those executors were spawned and those reports arrived
 * in an earlier run — and diffing them against an empty baseline wrote a
 * "spawned now" and a "report arrived now" for every one of them, timestamped
 * at startup, into the record WAVES requires to be readable without the app.
 */
export function isConductorGraphHydrating(): boolean {
  return mergingStoredGraph;
}

/** Pushes a queued graph write to disk. Shutdown, and tests. */
export function flushConductorGraphWrites(): Promise<void> {
  return graphDocument.flush();
}

function remapId(
  value: string | null | undefined,
  fromId: string,
  toId: string,
): string | null | undefined {
  if (value == null) return value;
  return value === fromId ? toId : value;
}

/**
 * Wave ids the bound must not touch.
 *
 * Every wave the engine still holds, which is the live ones *and* the ones
 * parked on `needsOperator` — `state.waves` drops accepted and superseded waves
 * and keeps precisely those two kinds. It used to be `isWaveLive` alone, so a
 * parked wave's children and reports were evictable the moment the graph went
 * over its bound: pressing the retry the parked wave exists to back then
 * digested five "result unknown" stubs instead of the work that was actually
 * done.
 */
function heldWaveIds(): ReadonlySet<string> {
  return new Set(getWaveEngineState().waves.map((wave) => wave.waveId));
}

/**
 * Applies the graph bound on a growth path, then persists.
 *
 * Bounding runs only where the store grows — `registerNode` and
 * `attachReport` — never on patches, so the hot status-flip path stays a
 * plain merge. The bound is hygiene: if it (or the wave-store read it needs)
 * fails, the write goes through unbounded rather than not at all.
 */
function boundAndPersist(state: ConductorGraphState): ConductorGraphState {
  let bounded = state;
  try {
    bounded = boundConductorGraph(state, heldWaveIds());
  } catch {
    // Fail open: an unreadable wave store must not fail the graph write.
  }
  persistGraph(bounded);
  return bounded;
}

/**
 * `subscribeWithSelector` so a subscriber can name the slice it cares about.
 *
 * The conductor sync pass derives statuses and reports from `nodesById` and
 * `reportsByRunId` only, and it runs on a path that fires while a reply streams;
 * an unselected subscription made it run for every unrelated write as well.
 */
export const useConductorGraphStore = create<ConductorGraphStore>()(
  subscribeWithSelector((set, get) => ({
    ...loadPersistedGraph(),

    registerNode: (node) => {
      set((state) =>
        boundAndPersist({
          ...state,
          nodesById: { ...state.nodesById, [node.sessionId]: node },
        }),
      );
      try {
        syncConductorNodesIntoUsageLedger([node]);
        if (node.role === "orchestrator" || node.role === "worker") {
          noteConductorRunStatus(node.sessionId, node.status);
        }
      } catch {
        // Usage tracking must never fail graph updates.
      }
    },

    patchNode: (sessionId, patch) => {
      const existing = get().nodesById[sessionId];
      set((state) => {
        const current = state.nodesById[sessionId];
        if (!current) return state;
        // First transition into a terminal status stamps `finishedAt` — the
        // run's end time, which nothing else records. First only: later
        // terminal-to-terminal patches (a reconcile demoting `completed` to
        // `stopped`, say) must not move the end of a run that already ended.
        const finishes =
          patch.status !== undefined &&
          isTerminalRunStatus(patch.status) &&
          !isTerminalRunStatus(current.status) &&
          patch.finishedAt === undefined &&
          current.finishedAt === undefined;
        const next = {
          ...state,
          nodesById: {
            ...state.nodesById,
            [sessionId]: {
              ...current,
              ...patch,
              ...(finishes ? { finishedAt: Date.now() } : {}),
              sessionId,
            },
          },
        };
        persistGraph(next);
        return next;
      });
      if (patch.status && patch.status !== existing?.status) {
        try {
          noteConductorRunStatus(sessionId, patch.status);
        } catch {
          // Usage tracking must never fail graph updates.
        }
      }
    },

    remapSessionId: (fromId, toId) => {
      if (!fromId || !toId || fromId === toId) return;
      set((state) => {
        const needsRemap =
          Boolean(state.nodesById[fromId]) ||
          Object.values(state.nodesById).some(
            (node) =>
              node.parentSessionId === fromId ||
              node.rootConductorId === fromId,
          );
        if (!needsRemap) {
          return state;
        }
        const nodesById: Record<string, SessionNode> = {};
        for (const node of Object.values(state.nodesById)) {
          const sessionId = node.sessionId === fromId ? toId : node.sessionId;
          nodesById[sessionId] = {
            ...node,
            sessionId,
            parentSessionId:
              remapId(node.parentSessionId, fromId, toId) ?? null,
            rootConductorId:
              remapId(node.rootConductorId, fromId, toId) ?? null,
          };
        }
        const next = { ...state, nodesById };
        persistGraph(next);
        return next;
      });
      remapSessionWorkState(fromId, toId);
      // The wave store keys its records by conductor session id and is pruned
      // against the graph's conductor nodes every tick, so a promotion that
      // rewrote the node but not the wave would delete a live wave.
      updateWaveEngineState((state) =>
        withRemappedConductorSessionId(state, fromId, toId),
      );
    },

    attachReport: (report) => {
      set((state) =>
        boundAndPersist({
          ...state,
          reportsByRunId: { ...state.reportsByRunId, [report.runId]: report },
        }),
      );
    },

    getNode: (sessionId) => get().nodesById[sessionId],

    getChildren: (parentSessionId) =>
      Object.values(get().nodesById).filter(
        (node) => node.parentSessionId === parentSessionId,
      ),

    getReport: (runId) => (runId ? get().reportsByRunId[runId] : undefined),
  })),
);

export function isConductorSession(
  sessionId: string | null | undefined,
): boolean {
  if (!sessionId) return false;
  return (
    useConductorGraphStore.getState().nodesById[sessionId]?.role === "conductor"
  );
}

/**
 * Legacy orchestrator shells only.
 *
 * These are the ceremonial `managedBy: "ui"` orchestrators the pre-wave
 * auto-spawn created; they were never a real model call and still must not be.
 * Conductor sessions deliberately do *not* match: since 2a a conductor is a
 * real model call that authors its own wave plan.
 */
export function isLegacyOrchestratorShellSession(
  sessionId: string | null | undefined,
): boolean {
  if (!sessionId) return false;
  const node = useConductorGraphStore.getState().nodesById[sessionId];
  return node?.role === "orchestrator" && node.managedBy !== "wave";
}

export function conductorSessionIds(): string[] {
  return Object.values(useConductorGraphStore.getState().nodesById)
    .filter((node) => node.role === "conductor")
    .map((node) => node.sessionId);
}
