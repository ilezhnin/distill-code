/**
 * Persistent store for Flock's built-in cron jobs (`state/cron-jobs.json`).
 *
 * Follows the same write-hold pattern as `monitorJobStore.ts` so a startup
 * mutation never overwrites the persisted file before hydration lands.
 */

import { create } from "zustand";

import { isDesktopRuntime } from "@/shared/api/flockStore";
import { flockDocument } from "@/shared/lib/flockDocument";

import {
  CRON_DOCUMENT_PATH,
  type CronJob,
  type CronRunRecord,
  type CreateCronJobInput,
  MAX_CRON_JOBS,
  MAX_RUNS_PER_JOB,
  STOPPED_CRON_RETENTION_MS,
  cronDocumentSchema,
} from "./cronTypes";
import { parseCronSchedule } from "./cronSchedule";

const CRON_STORAGE_KEY = "flock:cron-jobs";
const EMPTY_OWNERS: ReadonlySet<string> = new Set();

interface CronStoreState {
  jobsById: Record<string, CronJob>;
  /** Chats owning at least one active cron job (for sidebar badges). */
  activeOwnerIds: ReadonlySet<string>;
}

function computeActiveOwners(
  jobsById: Readonly<Record<string, CronJob>>,
): ReadonlySet<string> {
  const owners = new Set<string>();
  for (const job of Object.values(jobsById)) {
    if (job.status === "active") {
      owners.add(job.ownerSessionId);
    }
  }
  return owners.size === 0 ? EMPTY_OWNERS : owners;
}

function sameMembers(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): boolean {
  if (left.size !== right.size) return false;
  for (const member of left) if (!right.has(member)) return false;
  return true;
}

export function parseCronJobsDocument(raw: unknown): Record<string, CronJob> {
  const parsed = cronDocumentSchema.safeParse(raw);
  if (!parsed.success) return {};
  const map: Record<string, CronJob> = {};
  for (const job of parsed.data.jobs) {
    map[job.id] = job;
  }
  return map;
}

const document = flockDocument<Record<string, CronJob>>({
  path: CRON_DOCUMENT_PATH,
  legacyStorageKey: CRON_STORAGE_KEY,
  parse: parseCronJobsDocument,
  serialize: (jobsById) => ({
    version: 1 as const,
    jobs: Object.values(jobsById),
  }),
});

export const useCronStore = create<CronStoreState>(() => ({
  jobsById: {},
  activeOwnerIds: EMPTY_OWNERS,
}));

let hydrated = false;
let writeHeld = false;
const hydrationWaiters = new Set<() => void>();

function pruneJobs(
  jobsById: Record<string, CronJob>,
  now = Date.now(),
): Record<string, CronJob> {
  const entries = Object.values(jobsById).filter(
    (job) =>
      job.mode === "cleanup" ||
      job.status === "active" ||
      job.status === "paused" ||
      job.runs.some((run) => run.state === "running") ||
      now - job.updatedAt < STOPPED_CRON_RETENTION_MS,
  );
  // Completed jobs retain their identity, and stopped cleanup jobs retain the
  // operator's opt-out. Neither can expire while history is discoverable.
  const userJobs = entries.filter((job) => job.mode !== "cleanup");
  if (userJobs.length > MAX_CRON_JOBS) {
    userJobs.sort((a, b) => {
      const liveA = a.status === "active" || a.status === "paused" ? 1 : 0;
      const liveB = b.status === "active" || b.status === "paused" ? 1 : 0;
      return liveB - liveA || b.updatedAt - a.updatedAt;
    });
    return Object.fromEntries(
      [
        ...entries.filter((job) => job.mode === "cleanup"),
        ...userJobs.slice(0, MAX_CRON_JOBS),
      ].map((job) => [job.id, job]),
    );
  }
  return Object.fromEntries(entries.map((job) => [job.id, job]));
}

function commit(jobsById: Record<string, CronJob>, now = Date.now()): void {
  const pruned = pruneJobs(jobsById, now);
  const previous = useCronStore.getState().activeOwnerIds;
  const nextOwners = computeActiveOwners(pruned);
  useCronStore.setState({
    jobsById: pruned,
    activeOwnerIds: sameMembers(previous, nextOwners) ? previous : nextOwners,
  });
  if (hydrated || !isDesktopRuntime()) {
    document.write(pruned);
  } else {
    writeHeld = true;
  }
}

export function getCronJobs(): Readonly<Record<string, CronJob>> {
  return useCronStore.getState().jobsById;
}

export function getCronJob(jobId: string): CronJob | undefined {
  return useCronStore.getState().jobsById[jobId];
}

export function findCronJobByPrefix(idOrPrefix: string): {
  job?: CronJob;
  ambiguous?: string[];
} {
  const needle = idOrPrefix.trim();
  if (!needle) return {};
  const all = getCronJobs();
  if (all[needle]) return { job: all[needle] };
  const matches = Object.values(all).filter(
    (job) =>
      job.id.startsWith(needle) ||
      job.name.toLowerCase() === needle.toLowerCase(),
  );
  if (matches.length === 1) return { job: matches[0] };
  if (matches.length > 1) return { ambiguous: matches.map((job) => job.id) };
  return {};
}

export function cronJobsForSessions(
  jobsById: Readonly<Record<string, CronJob>>,
  sessionIds: ReadonlySet<string>,
): CronJob[] {
  const list: CronJob[] = [];
  for (const job of Object.values(jobsById)) {
    if (sessionIds.has(job.ownerSessionId)) {
      list.push(job);
    }
  }
  return list.sort((left, right) => left.createdAt - right.createdAt);
}

function deriveJobName(input: CreateCronJobInput): string {
  const explicit = input.name?.trim();
  if (explicit) return explicit.slice(0, 120);
  const source =
    (input.mode === "command" ? input.command : input.prompt)?.trim() ??
    "Cron job";
  const singleLine = source.replace(/\s+/g, " ");
  return singleLine.length > 60 ? `${singleLine.slice(0, 57)}...` : singleLine;
}

export function createCronJobRecord(
  input: CreateCronJobInput,
  now = Date.now(),
  id: string = crypto.randomUUID(),
): CronJob {
  const activeCount = Object.values(getCronJobs()).filter(
    (job) =>
      job.mode !== "cleanup" &&
      (job.status === "active" || job.status === "paused"),
  ).length;
  if (input.mode !== "cleanup" && activeCount >= MAX_CRON_JOBS) {
    throw new Error(
      `Cron job limit (${MAX_CRON_JOBS}) reached; stop an existing job first.`,
    );
  }
  const parsed = parseCronSchedule(input.schedule, now, input.timezone);
  const notifyOn =
    input.notifyOn ?? (input.mode === "prompt" ? "always" : "error");
  const job: CronJob = {
    id,
    name: deriveJobName(input),
    ownerSessionId: input.ownerSessionId,
    ...(input.createdBySessionId
      ? { createdBySessionId: input.createdBySessionId }
      : {}),
    schedule: parsed.normalized,
    scheduleKind: parsed.kind,
    ...(parsed.intervalMs !== undefined
      ? { intervalMs: parsed.intervalMs }
      : {}),
    ...(input.timezone?.trim() ? { timezone: input.timezone.trim() } : {}),
    mode: input.mode,
    ...(input.mode === "cleanup"
      ? { cleanupTargets: input.cleanupTargets }
      : input.mode === "command"
        ? {
            command: input.command?.trim(),
            ...(input.cwd?.trim() ? { cwd: input.cwd.trim() } : {}),
            ...(input.timeoutSeconds !== undefined
              ? { timeoutSeconds: input.timeoutSeconds }
              : {}),
          }
        : {
            prompt: input.prompt?.trim(),
            target: input.target ?? "isolated",
            ...(input.targetSessionId?.trim()
              ? { targetSessionId: input.targetSessionId.trim() }
              : {}),
            ...(input.harnessId?.trim()
              ? { harnessId: input.harnessId.trim() }
              : {}),
            ...(input.modelId?.trim() ? { modelId: input.modelId.trim() } : {}),
            ...(input.effort?.trim() ? { effort: input.effort.trim() } : {}),
            ...(input.fastMode !== undefined
              ? { fastMode: input.fastMode }
              : {}),
            ...(input.agentId?.trim() ? { agentId: input.agentId.trim() } : {}),
            ...(input.projectId?.trim()
              ? { projectId: input.projectId.trim() }
              : {}),
          }),
    notifyOn,
    status: "active",
    createdAt: now,
    updatedAt: now,
    nextRunAt: parsed.firstRunAt,
    ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
    ...(input.maxRuns !== undefined ? { maxRuns: input.maxRuns } : {}),
    runCount: 0,
    consecutiveFailures: 0,
    runs: [],
  };
  commit({ ...getCronJobs(), [job.id]: job }, now);
  return job;
}

export function patchCronJob(
  jobId: string,
  patch: Partial<CronJob>,
  now = Date.now(),
): CronJob | undefined {
  const existing = getCronJob(jobId);
  if (!existing) return undefined;
  const updated: CronJob = {
    ...existing,
    ...patch,
    updatedAt: now,
  };
  commit({ ...getCronJobs(), [jobId]: updated }, now);
  return updated;
}

export function appendCronRun(
  jobId: string,
  run: CronRunRecord,
  patch: Partial<CronJob> = {},
  now = Date.now(),
): CronJob | undefined {
  const existing = getCronJob(jobId);
  if (!existing) return undefined;
  const runs = [...existing.runs, run].slice(-MAX_RUNS_PER_JOB);
  return patchCronJob(jobId, { ...patch, runs }, now);
}

export function updateCronRun(
  jobId: string,
  runId: string,
  runPatch: Partial<CronRunRecord>,
  jobPatch: Partial<CronJob> = {},
  now = Date.now(),
): CronJob | undefined {
  const existing = getCronJob(jobId);
  if (!existing) return undefined;
  const runs = existing.runs.map((run) =>
    run.runId === runId ? { ...run, ...runPatch } : run,
  );
  return patchCronJob(jobId, { ...jobPatch, runs }, now);
}

export function removeCronJobsForSession(sessionId: string): void {
  const current = getCronJobs();
  let changed = false;
  const next: Record<string, CronJob> = {};
  for (const [id, job] of Object.entries(current)) {
    if (job.ownerSessionId === sessionId) {
      changed = true;
      continue;
    }
    next[id] = job;
  }
  if (changed) commit(next);
}

export function isCronStoreHydrated(): boolean {
  return hydrated || !isDesktopRuntime();
}

export function whenCronStoreHydrated(callback: () => void): () => void {
  if (isCronStoreHydrated()) {
    callback();
    return () => {};
  }
  hydrationWaiters.add(callback);
  return () => {
    hydrationWaiters.delete(callback);
  };
}

export async function hydrateCronStore(now = Date.now()): Promise<void> {
  if (hydrated) return;
  const stored = await document.read();
  for (const job of Object.values(stored ?? {})) {
    if (
      job.mode === "command" &&
      (job.status === "active" || job.status === "paused")
    ) {
      const { cronCommandApproved } = await import("./cronApi");
      if (
        job.createdBySessionId ||
        !(await cronCommandApproved(job).catch(() => false))
      ) {
        job.status = "paused";
        job.nextRunAt = null;
        job.pausedReason =
          "Shell job requires operator review. Review the command and resume it to approve.";
      }
    }
  }
  const live = getCronJobs();
  const merged = pruneJobs({ ...(stored ?? {}), ...live }, now);
  hydrated = true;
  if (stored || writeHeld || Object.keys(live).length > 0) {
    writeHeld = false;
    commit(merged, now);
  }
  const waiters = [...hydrationWaiters];
  hydrationWaiters.clear();
  for (const waiter of waiters) {
    try {
      waiter();
    } catch (error) {
      console.error("A cron store waiter failed:", error);
    }
  }
}

export function flushCronWrites(): Promise<void> {
  return document.flush();
}

export function resetCronStoreForTests(
  jobsById: Record<string, CronJob> = {},
): void {
  hydrated = false;
  writeHeld = false;
  hydrationWaiters.clear();
  useCronStore.setState({
    jobsById,
    activeOwnerIds: computeActiveOwners(jobsById),
  });
}
