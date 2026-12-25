import { parseHistoryPage } from "@/features/chat/acp/acpNotificationHandler";
import { LIMIT_CONTINUATION_TEXT } from "@/features/chat/lib/limitContinuation";
import { FLOCKCTL_CROSS_SESSION_ORIGIN } from "@/features/chat/lib/queuedMessageOrigin";
import { SPARE_ACCOUNT_CONTINUATION_TEXT } from "@/features/chat/lib/spareAccountContinuation";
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
import { isTerminalRunStatus } from "@/features/conductor/waveEngine";
import { readConductorTranscript } from "@/features/conductor/waveTranscripts";
import { isWaveLive, isWorkerReleased } from "@/features/conductor/waveVerdict";
import { archiveIdleChild } from "@/features/sessions/hooks/useAutoArchiveSessions";
import { acpGetSessionInfo, type AcpSessionInfo } from "@/shared/api/acp";
import { readHistoryPage } from "@/shared/api/acpApi";
import { getTextContent, type Message } from "@/shared/types/messages";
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

/** What the app tells a worker whose turn an account's limit cut off. */
const LIMIT_CONTINUATIONS: readonly string[] = [
  LIMIT_CONTINUATION_TEXT,
  SPARE_ACCOUNT_CONTINUATION_TEXT,
];

function isOperatorMessage(message: Message): boolean {
  return (
    message.role === "user" &&
    message.metadata?.origin !== FLOCKCTL_CROSS_SESSION_ORIGIN &&
    !LIMIT_CONTINUATIONS.includes(getTextContent(message))
  );
}

/**
 * Whether the operator came back to a chat after its run ended: restored,
 * renamed or moved it, or wrote in it. Activity alone does not say so, since
 * monitors and the app itself also wake a worker that had finished.
 */
export async function operatorReturned(
  info: AcpSessionInfo,
  finishedAt: number,
): Promise<boolean> {
  const updatedAt = Date.parse(info.updatedAt ?? "");
  const lastMessageAt = info.lastMessageAt ? Date.parse(info.lastMessageAt) : 0;
  // A message moves both times on the host, any other change only updatedAt.
  if (!(updatedAt <= Math.max(finishedAt, lastMessageAt))) return true;
  if (lastMessageAt <= finishedAt) return false;
  let cursor: number | null = Number.MAX_SAFE_INTEGER;
  while (cursor !== null) {
    const page = await readHistoryPage(info.sessionId, cursor);
    const messages = await parseHistoryPage(
      info.sessionId,
      page.events,
      cursor,
    );
    if (
      messages.some(
        (message) => message.created > finishedAt && isOperatorMessage(message),
      )
    )
      return true;
    // The newest page comes first, so older ones hold only the run itself.
    if (messages.some((message) => message.created <= finishedAt)) return false;
    cursor = page.olderCursor;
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
  if (!node) return "defer";
  if (
    owner === id ||
    node.parentSessionId !== owner ||
    node.runId !== runId ||
    node.role !== "worker" ||
    useChatSessionStore.getState().getSession(id)?.archivedAt
  )
    return "leave";
  const waves = getWaveEngineState();
  if (node.managedBy === "wave") {
    if (!isWorkerReleased(node, waves.waves, graph.getReport(runId)))
      return "defer";
  } else {
    const report = graph.getReport(runId);
    // Its parent answers a question in that same chat.
    if (
      report?.status === "blocked" ||
      (report?.status === "completed" && report.needsOperator)
    )
      return "leave";
    if (
      !isTerminalRunStatus(node.status) ||
      !report ||
      (node.status === "completed" && report.synthesized) ||
      !handoff
    )
      return "defer";
  }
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
    isConductorHeld(waves, id) ||
    isConductorHeld(waves, node.rootConductorId) ||
    sessionBackgroundWorkLive(id, runtime?.activeRunId) ||
    (goal && goal.status !== "reached") ||
    getChatLoops(id).length ||
    waves.roadmaps[id]?.continueTurn ||
    waves.waves.some(
      (wave) =>
        wave.conductorSessionId === id ||
        // The release rule above has judged a wave worker by its own wave.
        (isWaveLive(wave) &&
          !(node.managedBy === "wave" && wave.waveId === node.waveId) &&
          wave.steps.some((step) => step.sessionId === id)),
    ) ||
    hasUnarchivedDescendant(id) ||
    Object.values(getCronJobs()).some(
      (job) =>
        (job.ownerSessionId === id || job.targetSessionId === id) &&
        isCronJobVisibleInTray(job),
    )
  )
    return "defer";
  if (handoff && handoff !== "delivered") {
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
        (info) => operatorReturned(info, finishedAt),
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
