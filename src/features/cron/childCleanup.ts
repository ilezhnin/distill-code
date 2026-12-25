import { toast } from "sonner";
import { computeNextCronRun } from "./cronSchedule";
import { useConductorGraphStore } from "@/features/conductor/conductorGraphStore";
import { i18n } from "@/shared/i18n";
import {
  createCronJobRecord,
  getCronJobs,
  patchCronJob,
  whenCronStoreHydrated,
} from "./cronStore";
import type { CleanupTarget } from "./cronTypes";

const DEFAULT_CLEANUP_SCHEDULE = "30m";

function cleanupFor(ownerSessionId: string) {
  return Object.values(getCronJobs()).find(
    (job) => job.mode === "cleanup" && job.ownerSessionId === ownerSessionId,
  );
}

/** Enrol a newly delegated run before its handoff. */
export function scheduleChildCleanup(sessionId: string): void {
  const node = useConductorGraphStore.getState().getNode(sessionId);
  const ownerSessionId = node?.parentSessionId;
  if (!ownerSessionId || !node?.runId || ownerSessionId === sessionId) return;
  const target = { sessionId, runId: node.runId };
  whenCronStoreHydrated(() => enrollChildCleanup(ownerSessionId, target));
}

export function enrollChildCleanup(
  ownerSessionId: string,
  target: CleanupTarget,
): void {
  const job = cleanupFor(ownerSessionId);
  if (job?.status === "stopped") return;
  if (!job) {
    try {
      createCronJobRecord({
        name: i18n.t("chat:conductor.cron.cleanupName"),
        mode: "cleanup",
        ownerSessionId,
        schedule: DEFAULT_CLEANUP_SCHEDULE,
        cleanupTargets: [target],
        notifyOn: "never",
      });
    } catch (error) {
      // A scheduler error must not turn a successful spawn into a retry.
      toast.error(i18n.t("chat:conductor.cron.cleanupName"), {
        description: String(error),
      });
    }
    return;
  }
  const pending = job.cleanupTargets ?? [];
  const existing = pending.find((entry) => entry.runId === target.runId);
  if (existing && (existing.handoff === "delivered" || !target.handoff)) return;
  patchCronJob(job.id, {
    cleanupTargets: existing
      ? pending.map((entry) => (entry === existing ? target : entry))
      : [...pending, target],
    ...(job.status === "completed"
      ? {
          status: "active",
          nextRunAt: computeNextCronRun(job, Date.now()),
        }
      : {}),
  });
}

/** Publication is marked before sending for idempotency. Only actual delivery
 * releases a standalone child for archiving. A wave worker is released by the
 * report block it sent, or by its wave's end (`isWorkerReleased`). */
export function recordChildHandoff(
  ownerSessionId: string,
  runs: readonly { runId?: string | null }[],
  handoff: NonNullable<CleanupTarget["handoff"]> | "failed",
): void {
  const released = new Set(runs.map((run) => run.runId));
  whenCronStoreHydrated(() => {
    const job = cleanupFor(ownerSessionId);
    if (
      !job ||
      job.status === "stopped" ||
      !job.cleanupTargets?.some((target) => released.has(target.runId))
    )
      return;
    patchCronJob(job.id, {
      cleanupTargets:
        handoff === "failed"
          ? job.cleanupTargets.filter((target) => !released.has(target.runId))
          : job.cleanupTargets.map((target) =>
              released.has(target.runId) && !target.handoff
                ? { ...target, handoff }
                : target,
            ),
    });
  });
}
