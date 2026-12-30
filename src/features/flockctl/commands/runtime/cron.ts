import type { CronJob, CronRunRecord } from "@/features/cron/cronTypes";
import {
  findCronJobByPrefix,
  getCronJob,
  hydrateCronStore,
} from "@/features/cron/cronStore";
import { CommandError } from "../types";

function iso(ms: number | null | undefined): string | null {
  return typeof ms === "number" ? new Date(ms).toISOString() : null;
}

export function formatCronRunSummary(run: CronRunRecord) {
  return {
    run_id: run.runId,
    state: run.state,
    started_at: iso(run.startedAt),
    ended_at: iso(run.endedAt),
    exit_code: run.exitCode ?? null,
    summary: run.summary ?? null,
    log_path: run.logPath ?? null,
    child_session_id: run.childSessionId ?? null,
    manual: run.manual === true,
  };
}

export function formatCronJobSummary(job: CronJob) {
  const latest = job.runs.at(-1);
  return {
    job_id: job.id,
    name: job.name,
    owner_session_id: job.ownerSessionId,
    created_by_session_id: job.createdBySessionId ?? null,
    schedule: job.schedule,
    schedule_kind: job.scheduleKind,
    timezone: job.timezone ?? null,
    mode: job.mode,
    command: job.command ?? null,
    cwd: job.cwd ?? null,
    timeout_seconds: job.timeoutSeconds ?? null,
    prompt: job.prompt ?? null,
    target: job.target ?? null,
    target_session_id: job.targetSessionId ?? null,
    harness_id: job.harnessId ?? null,
    model_id: job.modelId ?? null,
    effort: job.effort ?? null,
    fast_mode: job.fastMode ?? null,
    agent_id: job.agentId ?? null,
    project_id: job.projectId ?? null,
    notify_on: job.notifyOn,
    status: job.status,
    paused_reason: job.pausedReason ?? null,
    created_at: iso(job.createdAt),
    updated_at: iso(job.updatedAt),
    next_run_at: iso(job.nextRunAt),
    expires_at: iso(job.expiresAt),
    max_runs: job.maxRuns ?? null,
    run_count: job.runCount,
    consecutive_failures: job.consecutiveFailures,
    latest_run: latest ? formatCronRunSummary(latest) : null,
  };
}

export async function requireCronJob(jobIdOrPrefix: string): Promise<CronJob> {
  await hydrateCronStore();
  const found = findCronJobByPrefix(jobIdOrPrefix);
  if (found.ambiguous) {
    throw new CommandError(
      "invalid_args",
      `Multiple cron jobs match "${jobIdOrPrefix}": ${found.ambiguous.join(", ")}. Pass a longer id prefix.`,
    );
  }
  if (!found.job) {
    throw new CommandError(
      "cron_not_found",
      `No cron job "${jobIdOrPrefix}"; list jobs with \`flockctl cron list\`.`,
    );
  }
  return found.job;
}

/** The prefix must still name the same job after asynchronous authorization. */
export function checkCronTarget(job: CronJob, prefix: string) {
  if (getCronJob(job.id) !== job || findCronJobByPrefix(prefix).job !== job) {
    throw new CommandError(
      "cron_invalid_state",
      "The selected job changed. Read it again before retrying.",
    );
  }
}
