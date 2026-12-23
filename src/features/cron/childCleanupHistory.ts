import { parseHistoryPage } from "@/features/chat/acp/acpNotificationHandler";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import {
  hasCompletedReportClaim,
  isSynthesizedStepReport,
  parseStructuredReport,
} from "@/features/conductor/orchestratorReport";
import {
  groupPublishableTurns,
  type PublishGroup,
} from "@/features/conductor/publishGroups";
import { lastCompletedAssistantSummary } from "@/features/conductor/runStatus";
import { readTaskMemory } from "@/features/conductor/taskMemory";
import type { SessionNode } from "@/features/conductor/types";
import {
  buildGroupDigest,
  isDeliveredDigest,
  parseDigestEnvelope,
} from "@/features/conductor/waveDigest";
import { getWaveEngineState } from "@/features/conductor/waveStore";
import {
  getWaveTelemetry,
  hasWaveTelemetryHydrationFailed,
  isWaveTelemetryHydrated,
} from "@/features/conductor/waveTelemetryStore";
import { childChangedSinceFinish } from "@/features/sessions/hooks/useAutoArchiveSessions";
import { acpGetSessionInfo } from "@/shared/api/acp";
import { readHistoryPage } from "@/shared/api/acpApi";
import { getTextContent } from "@/shared/types/messages";
import { childCleanupReady } from "./archiveFinishedChildren";
import { enrollChildCleanup } from "./childCleanup";
import { getCronJobs } from "./cronStore";

async function acceptedWave(
  node: SessionNode,
  owner: string,
): Promise<boolean> {
  if (!node.waveId) return false;
  const records = getWaveTelemetry().records.filter(
    (record) => record.conductorSessionId === owner,
  );
  const own = records.find((record) => record.waveId === node.waveId);
  if (own && node.taskId && own.rootRequestId !== node.taskId) return false;
  const root = node.taskId ?? own?.rootRequestId;
  if (!root) return false;
  if (
    getWaveEngineState().waves.some(
      (wave) =>
        wave.conductorSessionId === owner &&
        (wave.waveId === node.waveId || wave.rootRequestId === root),
    )
  )
    return false;
  const attempts = new Map<
    number,
    { waveId: string; verdict: string; closedAt?: number }
  >();
  for (const record of records) {
    if (record.rootRequestId !== root) continue;
    if (attempts.has(record.revisionIndex + 1)) return false;
    attempts.set(record.revisionIndex + 1, {
      waveId: record.waveId,
      verdict:
        record.outcome === "accepted"
          ? "accept"
          : record.outcome === "revised"
            ? "revise"
            : record.outcome,
      closedAt: record.closedAt,
    });
  }
  // Task memory retains engine verdicts and lineage after telemetry rolls off.
  const memory = await readTaskMemory(owner, root);
  for (const entry of memory.waves) {
    const known = attempts.get(entry.attempt);
    if (
      known &&
      (known.waveId !== entry.waveId || known.verdict !== entry.verdict)
    )
      return false;
    if (!known) attempts.set(entry.attempt, entry);
  }
  const ordered = [...attempts].sort(([left], [right]) => left - right);
  const index = ordered.findIndex(([, entry]) => entry.waveId === node.waveId);
  if (index < 0 || ordered.at(-1)?.[1].verdict !== "accept") return false;
  return ordered.slice(index, -1).every(([number, entry], offset) => {
    const [nextNumber, next] = ordered[index + offset + 1];
    return (
      entry.verdict === "revise" &&
      nextNumber === number + 1 &&
      (entry.closedAt === undefined ||
        next.closedAt === undefined ||
        entry.closedAt < next.closedAt)
    );
  });
}

async function hasWorkerReport(node: SessionNode): Promise<boolean> {
  const runId = node.runId;
  const report = useConductorGraphStore.getState().getReport(runId);
  if (!runId || !report) return false;
  const cursor = Number.MAX_SAFE_INTEGER;
  const page = await readHistoryPage(node.sessionId, cursor);
  const messages = await parseHistoryPage(node.sessionId, page.events, cursor);
  if (
    messages.some((message) => message.metadata?.origin === "operator_direct")
  )
    return false;
  const text = lastCompletedAssistantSummary(messages);
  if (!text || !hasCompletedReportClaim(text)) return false;
  const parsed = parseStructuredReport(runId, "completed", text);
  return (
    !parsed.needsOperator &&
    parsed.summary === report.summary &&
    useConductorGraphStore.getState().getReport(runId) === report
  );
}

async function deliveredGroups(
  parent: string,
  groups: ReadonlySet<PublishGroup>,
  cancelled: () => boolean,
): Promise<Set<PublishGroup>> {
  const graph = useConductorGraphStore.getState();
  const expected = new Map<string, { group: PublishGroup; text: string }>();
  for (const group of groups) {
    const entries = group.leaves.flatMap((node) => {
      const report = node.runId && graph.getReport(node.runId);
      return report ? [{ node, report }] : [];
    });
    if (entries.length !== group.leaves.length) continue;
    const text = buildGroupDigest({ digestId: group.key, entries });
    const key = parseDigestEnvelope(text)?.digestKey;
    if (key) expected.set(key, { group, text });
  }
  const delivered = new Set<PublishGroup>();
  // Read SQLite history directly, without replaying into an open chat or
  // preparing a provider session. The page size is bounded by the host.
  let cursor: number | null = Number.MAX_SAFE_INTEGER;
  while (cursor !== null && expected.size && !cancelled()) {
    const page = await readHistoryPage(parent, cursor);
    if (cancelled()) break;
    const messages = await parseHistoryPage(parent, page.events, cursor);
    for (const message of messages) {
      if (message.role !== "user") continue;
      const text = getTextContent(message);
      const digest = parseDigestEnvelope(text);
      if (!digest) continue;
      const match = expected.get(digest.digestKey);
      const lineEnd = text.indexOf("\n");
      // The full body ties the delivered envelope to these reports.
      if (
        match &&
        text.trim() === match.text &&
        isDeliveredDigest(text, message.metadata, text.slice(0, lineEnd))
      ) {
        delivered.add(match.group);
        expected.delete(digest.digestKey);
      }
    }
    if (page.olderCursor != null && page.olderCursor >= cursor) {
      throw new Error("History cursor did not advance");
    }
    cursor = page.olderCursor;
    if (cursor !== null) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return delivered;
}

function candidate(node: SessionNode): node is SessionNode & {
  parentSessionId: string;
  runId: string;
  finishedAt: number;
} {
  if (
    !node.parentSessionId ||
    node.parentSessionId === node.sessionId ||
    node.role !== "worker" ||
    !node.runId ||
    !node.finishedAt ||
    node.status !== "completed"
  )
    return false;
  const report = useConductorGraphStore.getState().getReport(node.runId);
  if (
    !report ||
    report.status !== "completed" ||
    isSynthesizedStepReport(report) ||
    report.needsOperator ||
    report.operatorIntervened
  )
    return false;
  const child = useChatSessionStore.getState().getSession(node.sessionId);
  return (
    !child ||
    (!child.archivedAt && !childChangedSinceFinish(child, node.finishedAt))
  );
}

/** One background scan at a time, yielding between bounded batches. There is
 * no history I/O in the scheduler's startup or store update callbacks. */
export function startChildCleanupHistory(): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const schedule = (delay: number) => {
    if (!stopped) timer = setTimeout(() => void scan(), delay);
  };
  async function scan() {
    if (
      !childCleanupReady() ||
      (!isWaveTelemetryHydrated() && !hasWaveTelemetryHydrationFailed())
    ) {
      schedule(500);
      return;
    }
    try {
      const graph = useConductorGraphStore.getState();
      const nodes = Object.values(graph.nodesById);
      const workersByParent = new Map<string, SessionNode[]>();
      for (const node of nodes) {
        const parent = node.parentSessionId;
        if (!parent || node.role !== "worker" || node.managedBy === "wave")
          continue;
        const siblings = workersByParent.get(parent) ?? [];
        siblings.push(node);
        workersByParent.set(parent, siblings);
      }
      const groups = new Map<string, PublishGroup>();
      for (const group of groupPublishableTurns(
        nodes,
        (id) => workersByParent.get(id) ?? [],
      )) {
        for (const leaf of group.leaves) groups.set(leaf.sessionId, group);
      }
      const jobs = new Map(
        Object.values(getCronJobs())
          .filter((job) => job.mode === "cleanup")
          .map((job) => [job.ownerSessionId, job]),
      );
      const cronChildren = new Set(
        Object.values(getCronJobs()).flatMap((job) =>
          job.runs.map((run) => run.childSessionId),
        ),
      );
      const candidates = nodes.filter(candidate).filter((node) => {
        if (cronChildren.has(node.sessionId)) return false;
        const job = jobs.get(node.parentSessionId);
        return (
          job?.status !== "stopped" &&
          !job?.cleanupTargets?.some(
            (target) =>
              target.runId === node.runId && target.handoff === "delivered",
          )
        );
      });
      const groupsByParent = new Map<string, Set<PublishGroup>>();
      for (const node of candidates) {
        const group = groups.get(node.sessionId);
        if (!group) continue;
        const siblings = groupsByParent.get(group.parentSessionId) ?? new Set();
        siblings.add(group);
        groupsByParent.set(group.parentSessionId, siblings);
      }
      const deliveries = new Map<string, Set<PublishGroup>>();
      for (const [index, node] of candidates.entries()) {
        if (index && index % 16 === 0)
          await new Promise((resolve) => setTimeout(resolve, 0));
        if (stopped) return;
        const { parentSessionId: owner, runId, finishedAt } = node;
        try {
          const report = graph.getReport(runId);
          if (node.managedBy === "wave") {
            if (!(await acceptedWave(node, owner))) continue;
          } else {
            const group = groups.get(node.sessionId);
            if (!group) continue;
            const parent = group.parentSessionId;
            const parentGroups = groupsByParent.get(parent);
            if (!parentGroups) continue;
            if (!deliveries.has(parent)) {
              // A failed read will be retried in the next sweep, once per parent.
              deliveries.set(parent, new Set());
              deliveries.set(
                parent,
                await deliveredGroups(parent, parentGroups, () => stopped),
              );
            }
            if (!deliveries.get(parent)?.has(group)) continue;
          }
          if (!(await hasWorkerReport(node))) continue;
          const sessions = useChatSessionStore.getState();
          const parent =
            sessions.getSession(owner) ?? (await acpGetSessionInfo(owner));
          if (!parent || parent.archivedAt) continue;
          if (!sessions.getSession(node.sessionId)) {
            const child = await acpGetSessionInfo(node.sessionId);
            if (
              !child ||
              child.sessionId !== node.sessionId ||
              child.archivedAt ||
              childChangedSinceFinish(
                {
                  updatedAt: child.updatedAt ?? "",
                  lastMessageAt: child.lastMessageAt ?? undefined,
                },
                finishedAt,
              )
            )
              continue;
          }
          const current = useConductorGraphStore
            .getState()
            .getNode(node.sessionId);
          if (
            !stopped &&
            current === node &&
            useConductorGraphStore.getState().getReport(runId) === report &&
            candidate(current)
          ) {
            enrollChildCleanup(owner, {
              sessionId: node.sessionId,
              runId,
              handoff: "delivered",
            });
          }
        } catch (error) {
          console.error("Failed to reconcile historical child cleanup:", error);
        }
      }
    } catch (error) {
      console.error("Failed to scan historical child cleanup:", error);
    } finally {
      schedule(30 * 60_000);
    }
  }
  schedule(0);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
