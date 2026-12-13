import { getClient } from "@/shared/api/acpConnection";
import type {
  ScratchAcceptance,
  ScratchAllocation,
  ScratchMember,
  ScratchReceipt,
  ScratchRelease,
  ScratchRoot,
} from "@/shared/api/hostTypes";
import { logRendererEvent } from "@/shared/api/rendererLog";
import {
  getChatSessionIdsWithTerminals,
  subscribeTerminalSessionRegistry,
} from "@/features/terminal/lib/terminalSessionManager";
import { isAccountQuotaWaiting } from "@/features/chat/lib/accountQuotaWait";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { flushMessageQueues } from "@/features/chat/stores/queuePersistence";
import { useBackgroundTasksStore } from "@/features/chat/stores/backgroundTasksStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import {
  getChatGoal,
  hydrateChatGoals,
  useChatGoalStore,
} from "@/features/chat-automation/goalStore";
import {
  getChatLoops,
  hydrateChatLoops,
  useChatLoopStore,
} from "@/features/chat-automation/loopStore";
import {
  BACKGROUND_WORK_SETTLE_MS,
  onBackgroundWorkSettled,
  sessionBackgroundWorkLive,
} from "./backgroundWork";
import {
  flushConductorGraphWrites,
  isConductorGraphHydrated,
  useConductorGraphStore,
  whenConductorGraphHydrated,
} from "./conductorGraphStore";
import {
  flushMonitorJobWrites,
  getMonitorJobs,
  useMonitorJobStore,
  isMonitorJobStoreHydrated,
  whenMonitorJobStoreHydrated,
} from "./monitorJobStore";
import { scratchAvailable } from "./sessionScratch";
import { isTerminalRunStatus } from "./waveEngine";
import {
  flushWaveEngineWrites,
  getWaveEngineState,
  isWaveEngineStateHydrated,
  subscribeWaveEngineState,
  updateWaveEngineState,
  whenWaveEngineStateHydrated,
} from "./waveStore";

function ready() {
  return (
    isConductorGraphHydrated() &&
    isWaveEngineStateHydrated() &&
    isMonitorJobStoreHydrated() &&
    useChatSessionStore.getState().hasHydratedSessions &&
    useChatStore.getState().hasHydratedMessageQueues
  );
}

function sameRoot(a: ScratchRoot, b: ScratchRoot) {
  return (
    a.conductorSessionId === b.conductorSessionId &&
    a.rootRequestId === b.rootRequestId
  );
}

// Recheck after the last await. The host serializes admission and validates
// the persisted receipt, current membership, live runs and monitor document.
function idle(
  members: ScratchMember[],
  consumers: string[],
  wave?: ScratchReceipt,
) {
  if (!ready()) return false;
  const state = getWaveEngineState();
  const graph = useConductorGraphStore.getState();
  const chat = useChatStore.getState();
  const sessions = useChatSessionStore.getState();
  const ids = new Set(consumers);
  for (const member of members) ids.add(member.sessionId);
  if (wave) {
    if (
      !state.pendingScratchReleases?.includes(wave) ||
      state.pendingScratchChecks?.some((entry) => sameRoot(entry, wave)) ||
      state.pendingScratchReleases.some(
        (entry) => entry !== wave && sameRoot(entry, wave),
      )
    )
      return false;
    // Include replaced executors and sandbox siblings, even though sandbox
    // sessions have no scratch allocation of their own.
    for (const node of Object.values(graph.nodesById)) {
      if (
        node.waveId === wave.acceptedWaveId ||
        (node.rootConductorId === wave.conductorSessionId &&
          node.taskId === wave.rootRequestId)
      )
        ids.add(node.sessionId);
    }
  }
  const children = new Map<string, string[]>();
  for (const node of Object.values(graph.nodesById)) {
    if (!node.parentSessionId) continue;
    const list = children.get(node.parentSessionId) ?? [];
    list.push(node.sessionId);
    children.set(node.parentSessionId, list);
  }
  for (const id of ids) {
    for (const child of children.get(id) ?? []) ids.add(child);
  }
  if (
    state.waves.some(
      (live) =>
        (wave && sameRoot(live, wave)) ||
        ids.has(live.conductorSessionId) ||
        live.steps.some((step) => step.sessionId && ids.has(step.sessionId)),
    )
  )
    return false;
  if (wave) ids.add(wave.conductorSessionId);
  const terminals = getChatSessionIdsWithTerminals();
  for (const id of ids) {
    const node = graph.getNode(id);
    const runtime = chat.sessionStateById[id];
    const goal = getChatGoal(id);
    if (node?.runId && graph.getReport(node.runId)?.needsOperator) return false;
    const session = sessions.getSession(id);
    if (
      (node && !isTerminalRunStatus(node.status)) ||
      (node?.interruptedByRestart && !node.supersededBySessionId) ||
      (wave && !node) ||
      session?.activeRunId ||
      session?.creationState ||
      sessions.archiveMutationBySessionId[id]?.status === "pending" ||
      chat.loadingSessionIds.has(id) ||
      chat.nonEmptyDraftSessionIds.has(id) ||
      chat.draftAttachmentsBySession[id]?.length ||
      chat.skillDraftsBySession[id]?.length ||
      chat.queuedMessageBySession[id]?.length ||
      terminals.has(id) ||
      (runtime &&
        runtime.chatState !== "idle" &&
        runtime.chatState !== "error") ||
      runtime?.isRunCancellationPending ||
      runtime?.streamingMessageId ||
      runtime?.pendingAssistantProviderId ||
      runtime?.pendingInterventionBoundary ||
      runtime?.accountQuotaWaitUntil != null ||
      isAccountQuotaWaiting(id) ||
      sessionBackgroundWorkLive(id, runtime?.activeRunId) ||
      (goal && goal.status !== "reached") ||
      getChatLoops(id).length ||
      state.roadmaps[id]?.continueTurn
    )
      return false;
  }
  if (
    Object.values(getMonitorJobs()).some(
      (job) =>
        ids.has(job.ownerSessionId) &&
        ((job.state !== "stopped" && job.state !== "exited") ||
          Date.now() - (job.endedAt ?? job.lastReportAt) <
            BACKGROUND_WORK_SETTLE_MS),
    )
  )
    return false;

  return true;
}

function evidenceClear(members: ScratchMember[]) {
  const state = getWaveEngineState();
  const graph = useConductorGraphStore.getState();
  const sessions = useChatSessionStore.getState();
  // A later report, workspace attachment or roadmap can still cite evidence.
  const references = JSON.stringify([
    state.roadmaps,
    state.waves,
    graph.reportsByRunId,
    sessions.sessions.map((s) => [s.workingDir, s.workspaceAttachments]),
  ]).toLowerCase();
  return !members.some(({ generation }) =>
    references.includes(generation.toLowerCase()),
  );
}

async function prepare() {
  await Promise.all([
    hydrateChatGoals(),
    hydrateChatLoops(),
    flushMessageQueues(),
    flushConductorGraphWrites(),
    flushMonitorJobWrites(),
    flushWaveEngineWrites(),
  ]);
}

async function resolveAcceptance(check: ScratchAcceptance) {
  const { host } = await getClient();
  const { conductorSessionId, rootRequestId } = check;
  const { members } = await host.scratchPending({
    conductorSessionId,
    rootRequestId,
  });
  if (
    members.length &&
    !members.some((m) => m.waveId === check.acceptedWaveId)
  ) {
    throw new Error("No allocation for the accepted wave");
  }
  updateWaveEngineState((state) => {
    if (!state.pendingScratchChecks?.includes(check)) return state;
    const next = {
      ...state,
      pendingScratchChecks: state.pendingScratchChecks.filter(
        (item) => item !== check,
      ),
    };
    if (members.length) {
      next.pendingScratchReleases = [
        ...(state.pendingScratchReleases ?? []),
        {
          ...check,
          members: members.map(({ sessionId, generation }) => ({
            sessionId,
            generation,
          })),
        },
      ];
    }
    return next;
  });
}

async function releaseWave(receipt: ScratchReceipt) {
  if (!idle(receipt.members, [], receipt)) return "busy";
  const { host } = await getClient();
  await prepare();
  if (!idle(receipt.members, [], receipt) || !evidenceClear(receipt.members))
    return "busy";
  const result = await host.scratchSettle({ receipt, consumersIdle: true });
  if (result.status === "completed") {
    updateWaveEngineState((state) => ({
      ...state,
      pendingScratchReleases: state.pendingScratchReleases?.filter(
        (item) => item !== receipt,
      ),
    }));
  }
  return result.status;
}

function canConfirm(row: ScratchAllocation, sessionId: string) {
  return (
    row.sessionId === sessionId &&
    row.waveId === null &&
    (row.state === "ready" || row.state === "claimed")
  );
}

/** Only the archived chat confirmation dialog supplies a confirmed generation. */
export async function archivedScratch(
  sessionId: string,
): Promise<ScratchMember | null> {
  const { host } = await getClient();
  const { members } = await host.scratchPending({ sessionId });
  const current = members[0];
  if (!current || !canConfirm(current, sessionId)) return null;
  return { sessionId, generation: current.generation };
}

async function releaseSingle(
  member: ScratchMember,
  confirmed: boolean,
): Promise<ScratchRelease | null> {
  if (!idle([member], [])) return null;
  const { host } = await getClient();
  const { sessionId, generation } = member;
  const { consumerSessionIds, members } = await host.scratchPending({
    sessionId,
  });
  if (
    confirmed &&
    (!members.some(
      (m) => m.generation === generation && canConfirm(m, sessionId),
    ) ||
      !useChatSessionStore.getState().getSession(sessionId)?.archivedAt)
  )
    return null;
  await prepare();
  if (
    !idle([member], consumerSessionIds) ||
    !evidenceClear([member]) ||
    (confirmed &&
      !useChatSessionStore.getState().getSession(sessionId)?.archivedAt)
  )
    return null;
  return confirmed
    ? host.scratchConfirmArchived({
        sessionId,
        generation,
        consumersIdle: true,
        confirmed: true,
      })
    : host.scratchSettle({ sessionId, generation, consumersIdle: true });
}

type ReleaseListener = (
  member: ScratchMember,
  status: ScratchRelease["status"],
) => void;
const listeners = new Set<ReleaseListener>();
const releasing = new Set<string>();

export function onScratchRelease(listener: ReleaseListener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// A manual retry and the timer can race. Never share a confirmation with
// another generation or replay it automatically, even after a lost reply.
async function trySingle(member: ScratchMember, confirmed: boolean) {
  if (releasing.has(member.generation)) return null;
  releasing.add(member.generation);
  try {
    const result = await releaseSingle(member, confirmed);
    if (result && (confirmed || result.status === "completed")) {
      for (const notify of listeners) notify(member, result.status);
    }
    return result;
  } catch (error) {
    if (confirmed) {
      for (const notify of listeners) notify(member, "deferred");
    }
    throw error;
  } finally {
    releasing.delete(member.generation);
  }
}

export function confirmArchivedScratch(member: ScratchMember) {
  return trySingle(member, true);
}

// One drain in the main renderer. Debounce through the host's quiet period.
// Only native ownership records are queried; no temp-folder enumeration.
export function startScratchRecovery() {
  if (!scratchAvailable()) return;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;
  let waiting = false;
  const candidates = new Map<string, ScratchMember>();
  let afterGeneration: string | null | undefined;
  const failures = new WeakMap<object, number>();
  const startup = {};
  const schedule = () => {
    if (stopped || timer || !ready()) return;
    if (running) {
      again = true;
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      void drain();
    }, BACKGROUND_WORK_SETTLE_MS + 1000);
  };

  async function attempt(key: object, action: () => Promise<unknown>) {
    const count = failures.get(key) ?? 0;
    if (stopped || count >= 3) return;
    try {
      const status = await action();
      if (status === "busy") {
        waiting = true;
        return;
      }
      if (status !== "deferred") {
        failures.delete(key);
        return;
      }
    } catch (error) {
      void logRendererEvent(
        "warn",
        `[scratch] Recovery deferred: ${String(error)}`,
      );
    }
    failures.set(key, count + 1);
    again = count + 1 < 3 || again;
  }

  async function drain() {
    if (!ready()) return;
    running = true;
    again = false;
    waiting = false;
    try {
      if (afterGeneration !== null)
        await attempt(startup, async () => {
          const { host } = await getClient();
          const page = await host.scratchPending(
            afterGeneration ? { afterGeneration } : {},
          );
          for (const member of page.members) {
            if (!candidates.has(member.generation))
              candidates.set(member.generation, member);
          }
          if (
            page.nextGeneration &&
            afterGeneration &&
            page.nextGeneration <= afterGeneration
          )
            throw new Error("Scratch recovery cursor did not advance");
          afterGeneration = page.nextGeneration ?? null;
          if (afterGeneration) again = true;
        });
      for (const check of getWaveEngineState().pendingScratchChecks ?? []) {
        await attempt(check, () => resolveAcceptance(check));
      }
      for (const receipt of getWaveEngineState().pendingScratchReleases ?? []) {
        await attempt(receipt, () => releaseWave(receipt));
      }
      for (const member of [...candidates.values()]) {
        if (candidates.get(member.generation) !== member) continue;
        await attempt(member, async () => {
          const result = await trySingle(member, false);
          return result?.status ?? "busy";
        });
      }
    } finally {
      running = false;
      if (again) schedule();
    }
  }

  let checks = getWaveEngineState().pendingScratchChecks;
  // Wake a blocked release on consumer changes. No IPC on streamed tokens.
  const wake = () => {
    if (waiting || running) schedule();
  };
  const subscriptions = [
    onScratchRelease((member, status) => {
      if (status === "completed") {
        candidates.delete(member.generation);
        return;
      }
      // Only settle can replay a durable native claim. A deferred confirmation
      // that never reached claim cannot authorize disposal of a ready chat.
      candidates.set(member.generation, { ...member });
      schedule();
    }),
    subscribeWaveEngineState((state, change) => {
      if (
        waiting ||
        change.hydration ||
        state.pendingScratchChecks !== checks
      ) {
        checks = state.pendingScratchChecks;
        schedule();
      }
    }),
    useChatSessionStore.subscribe((state, previous) => {
      if (
        waiting ||
        (state.hasHydratedSessions && !previous.hasHydratedSessions)
      )
        schedule();
    }),
    useChatStore.subscribe((s) => s.hasHydratedMessageQueues, schedule),
    whenConductorGraphHydrated(schedule),
    whenMonitorJobStoreHydrated(schedule),
    useChatStore.subscribe((s, prev) => {
      if (
        s.sessionStateById !== prev.sessionStateById ||
        s.queuedMessageBySession !== prev.queuedMessageBySession ||
        s.loadingSessionIds !== prev.loadingSessionIds ||
        s.nonEmptyDraftSessionIds !== prev.nonEmptyDraftSessionIds ||
        s.skillDraftsBySession !== prev.skillDraftsBySession ||
        s.draftAttachmentsBySession !== prev.draftAttachmentsBySession
      )
        wake();
    }),
    useConductorGraphStore.subscribe(wake),
    useMonitorJobStore.subscribe(wake),
    useBackgroundTasksStore.subscribe(wake),
    onBackgroundWorkSettled(wake),
    subscribeTerminalSessionRegistry(wake),
    useChatGoalStore.subscribe(wake),
    useChatLoopStore.subscribe(wake),
  ];
  whenWaveEngineStateHydrated(schedule);
  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const unsubscribe of subscriptions) unsubscribe();
  };
}
