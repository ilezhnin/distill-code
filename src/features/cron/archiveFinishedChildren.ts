import { sessionActivityAt } from "@/features/chat/lib/sessionActivity";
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
  isWaveEngineStateHydrated,
} from "@/features/conductor/waveStore";
import { findDigestMessageIndex } from "@/features/conductor/waveDigest";
import { readConductorTranscript } from "@/features/conductor/waveTranscripts";
import { archiveIdleChild } from "@/features/sessions/hooks/useAutoArchiveSessions";
import { getCronJob, getCronJobs, patchCronJob } from "./cronStore";
import {
  isCronJobVisibleInTray,
  type CronJob,
  type CleanupTarget,
} from "./cronTypes";

function ready() {
  return (
    isConductorGraphHydrated() &&
    isWaveEngineStateHydrated() &&
    isMonitorJobStoreHydrated() &&
    useChatSessionStore.getState().hasHydratedSessions &&
    useChatStore.getState().hasHydratedMessageQueues
  );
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
  if (
    owner === id ||
    node?.parentSessionId !== owner ||
    node.runId !== runId ||
    node.role !== "worker" ||
    child?.archivedAt ||
    (child &&
      node.finishedAt &&
      Date.parse(sessionActivityAt(child)) > node.finishedAt) ||
    node.status === "failed" ||
    node.status === "stopped" ||
    node.status === "cancelled" ||
    report?.needsOperator ||
    report?.operatorIntervened ||
    report?.synthesized ||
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
  if (node.status !== "completed" || !report || !handoff) return "defer";
  const chat = useChatStore.getState();
  const runtime = chat.sessionStateById[id];
  const goal = getChatGoal(id);
  if (
    chat.loadingSessionIds.has(id) ||
    chat.queuedMessageBySession[owner]?.length ||
    runtime?.streamingMessageId ||
    runtime?.pendingAssistantProviderId ||
    runtime?.pendingInterventionBoundary ||
    runtime?.accountQuotaWaitUntil != null ||
    sessionBackgroundWorkLive(id, runtime?.activeRunId) ||
    (goal && goal.status !== "reached") ||
    getChatLoops(id).length ||
    waves.roadmaps[id]?.continueTurn ||
    waves.waves.some(
      (wave) =>
        wave.conductorSessionId === id ||
        wave.waveId === node.waveId ||
        wave.steps.some((step) => step.sessionId === id),
    ) ||
    graph
      .getChildren(id)
      .some(
        (descendant) => !sessions.getSession(descendant.sessionId)?.archivedAt,
      ) ||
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
      return "leave";
  }
  return "archive";
}

export async function archiveFinishedChildren(
  job: CronJob,
  canContinue: () => boolean,
): Promise<number> {
  const owner = job.ownerSessionId;
  const running = () =>
    ready() &&
    canContinue() &&
    !!useChatSessionStore.getState().getSession(owner) &&
    !useChatSessionStore.getState().getSession(owner)?.archivedAt;
  const done = new Set<string>();
  let archived = 0;
  const failures: unknown[] = [];
  for (const target of job.cleanupTargets ?? []) {
    if (!running()) break;
    const decision = disposition(owner, target);
    if (decision === "leave") done.add(target.runId);
    if (decision !== "archive") continue;
    const finishedAt = useConductorGraphStore
      .getState()
      .getNode(target.sessionId)?.finishedAt;
    if (!finishedAt) continue;
    try {
      const result = await archiveIdleChild(
        target.sessionId,
        finishedAt,
        () => running() && disposition(owner, target) === "archive",
      );
      if (result === "archived") archived++;
      if (result !== "defer") done.add(target.runId);
    } catch (error) {
      failures.push(error);
    }
  }
  // Other delegations and reports may arrive while the archive queue drains.
  const latest = getCronJob(job.id);
  if (latest?.cleanupTargets && done.size) {
    patchCronJob(job.id, {
      cleanupTargets: latest.cleanupTargets.filter(
        (item) => !done.has(item.runId),
      ),
    });
  }
  if (failures.length) throw failures[0];
  return archived;
}
