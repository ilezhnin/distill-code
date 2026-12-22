import { z } from "zod/v4";

import type { CronScheduleKind } from "./cronSchedule";

export const CRON_DOCUMENT_PATH = "state/cron-jobs.json";
export const MAX_CRON_JOBS = 100;
export const MAX_RUNS_PER_JOB = 100;
export const CRON_CONSECUTIVE_FAILURE_PAUSE = 5;
export const DEFAULT_CRON_TIMEOUT_SECONDS = 300;
export const MAX_CRON_TIMEOUT_SECONDS = 3600;
export const STOPPED_CRON_RETENTION_MS = 7 * 24 * 60 * 60_000;

export type CronJobStatus = "active" | "paused" | "completed" | "stopped";
export type CronJobMode = "command" | "prompt" | "cleanup";
export type CronPromptTarget = "isolated" | "session";
export type CronNotifyPolicy = "error" | "output" | "always" | "never";
export type CronRunState =
  | "running"
  | "completed"
  | "failed"
  | "stopped"
  | "interrupted";

export interface CronRunRecord {
  runId: string;
  startedAt: number;
  endedAt?: number;
  state: CronRunState;
  exitCode?: number | null;
  summary?: string;
  logPath?: string;
  childSessionId?: string;
  manual?: boolean;
}

const cleanupTargetSchema = z.object({
  sessionId: z.string().min(1),
  runId: z.string().min(1),
  // A queued report needs a matching message in the parent's transcript.
  handoff: z
    .union([z.literal("delivered"), z.object({ marker: z.string().min(1) })])
    .optional(),
});

export type CleanupTarget = z.infer<typeof cleanupTargetSchema>;

export interface CronJob {
  id: string;
  name: string;
  ownerSessionId: string;
  /** Agent session id that created the job; omitted for operator-created jobs. */
  createdBySessionId?: string;
  schedule: string;
  scheduleKind: CronScheduleKind;
  intervalMs?: number;
  timezone?: string;
  mode: CronJobMode;
  cleanupTargets?: CleanupTarget[];
  command?: string;
  cwd?: string;
  timeoutSeconds?: number;
  prompt?: string;
  target?: CronPromptTarget;
  targetSessionId?: string;
  harnessId?: string;
  modelId?: string;
  effort?: string;
  fastMode?: boolean;
  agentId?: string;
  projectId?: string;
  notifyOn: CronNotifyPolicy;
  status: CronJobStatus;
  pausedReason?: string;
  createdAt: number;
  updatedAt: number;
  nextRunAt: number | null;
  expiresAt?: number;
  maxRuns?: number;
  runCount: number;
  consecutiveFailures: number;
  runs: CronRunRecord[];
}

export interface CreateCronJobInput {
  name?: string;
  ownerSessionId: string;
  createdBySessionId?: string;
  schedule: string;
  timezone?: string;
  mode: CronJobMode;
  cleanupTargets?: CleanupTarget[];
  command?: string;
  cwd?: string;
  timeoutSeconds?: number;
  prompt?: string;
  target?: CronPromptTarget;
  targetSessionId?: string;
  harnessId?: string;
  modelId?: string;
  effort?: string;
  fastMode?: boolean;
  agentId?: string;
  projectId?: string;
  notifyOn?: CronNotifyPolicy;
  maxRuns?: number;
  expiresAt?: number;
}

const nonNegativeInt = z.number().int().nonnegative();

const cronRunRecordSchema = z.object({
  runId: z.string().min(1),
  startedAt: nonNegativeInt,
  endedAt: nonNegativeInt.optional(),
  state: z.enum(["running", "completed", "failed", "stopped", "interrupted"]),
  exitCode: z.number().int().nullable().optional(),
  summary: z.string().optional(),
  logPath: z.string().optional(),
  childSessionId: z.string().optional(),
  manual: z.boolean().optional(),
});

const cronJobSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  ownerSessionId: z.string().min(1),
  createdBySessionId: z.string().min(1).optional(),
  schedule: z.string().min(1),
  scheduleKind: z.enum(["cron", "interval", "once"]),
  intervalMs: nonNegativeInt.optional(),
  timezone: z.string().optional(),
  mode: z.enum(["command", "prompt", "cleanup"]),
  cleanupTargets: z.array(cleanupTargetSchema).optional(),
  command: z.string().optional(),
  cwd: z.string().optional(),
  timeoutSeconds: nonNegativeInt.optional(),
  prompt: z.string().optional(),
  target: z.enum(["isolated", "session"]).optional(),
  targetSessionId: z.string().optional(),
  harnessId: z.string().optional(),
  modelId: z.string().optional(),
  effort: z.string().optional(),
  fastMode: z.boolean().optional(),
  agentId: z.string().optional(),
  projectId: z.string().optional(),
  notifyOn: z.enum(["error", "output", "always", "never"]),
  status: z.enum(["active", "paused", "completed", "stopped"]),
  pausedReason: z.string().optional(),
  createdAt: nonNegativeInt,
  updatedAt: nonNegativeInt,
  nextRunAt: nonNegativeInt.nullable(),
  expiresAt: nonNegativeInt.optional(),
  maxRuns: z.number().int().positive().optional(),
  runCount: nonNegativeInt,
  consecutiveFailures: nonNegativeInt,
  runs: z.array(cronRunRecordSchema).max(MAX_RUNS_PER_JOB),
});

export const cronDocumentSchema = z.object({
  version: z.literal(1),
  jobs: z.array(cronJobSchema),
});

export function isCronJobVisibleInTray(
  job: Pick<CronJob, "status" | "runs">,
): boolean {
  return (
    job.status === "active" ||
    job.status === "paused" ||
    job.runs.some((run) => run.state === "running")
  );
}

export function isCronJobRunning(job: Pick<CronJob, "runs">): boolean {
  return job.runs.some((run) => run.state === "running");
}

export function activeCronRun(job: CronJob): CronRunRecord | undefined {
  return job.runs.findLast((run) => run.state === "running");
}
