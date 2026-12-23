import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { getChatGoal } from "@/features/chat-automation/goalStore";
import { getChatLoops } from "@/features/chat-automation/loopStore";
import { sessionBackgroundWorkLive } from "@/features/conductor/backgroundWork";
import {
  isConductorGraphHydrated,
  useConductorGraphStore,
} from "@/features/conductor/conductorGraphStore";
import { isMonitorJobStoreHydrated } from "@/features/conductor/monitorJobStore";
import {
  getWaveEngineState,
  isConductorHeld,
  isWaveEngineStateHydrated,
} from "@/features/conductor/waveStore";
import { findDigestMessageIndex } from "@/features/conductor/waveDigest";
import { getWaveTelemetry } from "@/features/conductor/waveTelemetryStore";
import { readConductorTranscript } from "@/features/conductor/waveTranscripts";
import {
  archiveIdleChild,
  childChangedSinceFinish,
} from "@/features/sessions/hooks/useAutoArchiveSessions";
import { acpGetSessionInfo } from "@/shared/api/acp";
import { getCronJob, getCronJobs, patchCronJob } from "./cronStore";
import {
  isCronJobVisibleInTray,
  type CronJob,
  type CleanupTarget,
} from "./cronTypes";

export function childCleanupReady() {
  return (
    isConductorGraphHydrated() &&
    isWaveEngineStateHydrated() &&
    isMonitorJobStoreHydrated() &&
    useChatSessionStore.getState().hasHydratedSessions &&
    useChatStore.getState().hasHydratedMessageQueues
  );
}

function hasUnarchivedDescendant(id: string): boolean {
  const graph = useConductorGraphStore.getState();
  const sessions = useChatSessionStore.getState();
  const visited = new Set([id]);
  const pending = graph.getChildren(id);
  for (const child of pending) {
    if (visited.has(child.sessionId)) continue;
    visited.add(child.sessionId);
    if (!sessions.getSession(child.sessionId)?.archivedAt) return true;
    pending.push(...graph.getChildren(child.sessionId));
  }
  return false;
}

function disposition(
  owner: string,
  target: CleanupTarget,
): "leave" | "defer" | "archive" {
  const { sessionId: id, runId, handoff } = target;
  const graph = useConductorGraphStore.getState();
  const node = graph.getNode(id);
  const sessions = useChatSessionStore.getState();
  const child = sessions.getSession(id);
  const report = graph.getReport(runId);
  if (!node) return "defer";
  if (
    owner === id ||
    node?.parentSessionId !== owner ||
    node.runId !== runId ||
    node.role !== "worker" ||
    child?.archivedAt ||
    (child &&
      node.finishedAt &&
      childChangedSinceFinish(child, node.finishedAt)) ||
    node.status === "failed" ||
    node.status === "stopped" ||
    node.status === "cancelled" ||
    report?.needsOperator ||
    report?.operatorIntervened ||
    (report && report.status !== "completed")
  )
    return "leave";
  const waves = getWaveEngineState();
  if (
    node.managedBy === "wave" &&
    !handoff &&
    !waves.waves.some(
      (wave) =>
        wave.waveId === node.waveId && wave.conductorSessionId === owner,
    )
  ) {
    // Retired without an acceptance, e.g. replaced by a revision.
    return "leave";
  }
  if (node.status !== "completed" || !report || report.synthesized || !handoff)
    return "defer";
  const chat = useChatStore.getState();
  const runtime = chat.sessionStateById[id];
  const goal = getChatGoal(id);
  const rootRequestId =
    node.taskId ??
    (node.waveId
      ? getWaveTelemetry().records.find(
          (record) =>
            record.conductorSessionId === owner &&
            record.waveId === node.waveId,
        )?.rootRequestId
      : undefined);
  if (
    chat.loadingSessionIds.has(id) ||
    chat.queuedMessageBySession[owner]?.length ||
    runtime?.streamingMessageId ||
    runtime?.pendingAssistantProviderId ||
    runtime?.pendingInterventionBoundary ||
    runtime?.accountQuotaWaitUntil != null ||
    isConductorHeld(waves, id) ||
    isConductorHeld(waves, node.rootConductorId) ||
    sessionBackgroundWorkLive(id, runtime?.activeRunId) ||
    (goal && goal.status !== "reached") ||
    getChatLoops(id).length ||
    waves.roadmaps[id]?.continueTurn ||
    waves.waves.some(
      (wave) =>
        wave.conductorSessionId === id ||
        wave.waveId === node.waveId ||
        (wave.conductorSessionId === owner &&
          wave.rootRequestId === rootRequestId) ||
        wave.steps.some((step) => step.sessionId === id),
    ) ||
    hasUnarchivedDescendant(id) ||
    Object.values(getCronJobs()).some(
      (job) =>
        (job.ownerSessionId === id || job.targetSessionId === id) &&
        isCronJobVisibleInTray(job),
    )
  )
    return "defer";
  if (handoff !== "delivered") {
    const transcript = readConductorTranscript(owner, () => undefined);
    if (transcript.kind === "unknown") return "defer";
    if (findDigestMessageIndex(transcript.messages, handoff.marker) < 0)
      return "defer";
  }
  return "archive";
}

export async function archiveFinishedChildren(
  job: CronJob,
  canContinue: () => boolean,
): Promise<number> {
  const owner = job.ownerSessionId;
  if (!childCleanupReady() || !canContinue()) return 0;
  const ownerAvailable = async () => {
    const current = useChatSessionStore.getState().getSession(owner);
    if (current) return !current.archivedAt;
    const info = await acpGetSessionInfo(owner);
    return info?.sessionId === owner && !info.archivedAt;
  };
  if (!(await ownerAvailable())) return 0;
  const running = () =>
    childCleanupReady() &&
    canContinue() &&
    !useChatSessionStore.getState().getSession(owner)?.archivedAt;
  const done = new Set<CleanupTarget>();
  const processed = new Set<CleanupTarget>();
  let archived = 0;
  const failures: unknown[] = [];
  for (const target of (job.cleanupTargets ?? []).slice(0, 16)) {
    if (!running()) break;
    processed.add(target);
    const decision = disposition(owner, target);
    if (decision === "leave") done.add(target);
    if (decision !== "archive") continue;
    const finishedAt = useConductorGraphStore
      .getState()
      .getNode(target.sessionId)?.finishedAt;
    if (!finishedAt) continue;
    try {
      const result = await archiveIdleChild(
        target.sessionId,
        finishedAt,
        () =>
          running() &&
          getCronJob(job.id)?.cleanupTargets?.includes(target) === true &&
          useConductorGraphStore.getState().getNode(target.sessionId)
            ?.finishedAt === finishedAt &&
          disposition(owner, target) === "archive",
        ownerAvailable,
      );
      if (result === "archived") archived++;
      if (result !== "defer") done.add(target);
    } catch (error) {
      failures.push(error);
    }
  }
  // Other delegations and reports may arrive while the archive queue drains.
  const latest = getCronJob(job.id);
  if (latest?.cleanupTargets && processed.size) {
    const pending = latest.cleanupTargets.filter((item) => !done.has(item));
    patchCronJob(job.id, {
      cleanupTargets: [
        ...pending.filter((item) => !processed.has(item)),
        ...pending.filter((item) => processed.has(item)),
      ],
    });
  }
  if (failures.length) throw failures[0];
  return archived;
}
