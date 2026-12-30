import { invoke } from "@tauri-apps/api/core";

import type { CronJob } from "./cronTypes";
import { DEFAULT_CRON_TIMEOUT_SECONDS } from "./cronTypes";

export function commandApproval(
  job: Pick<
    CronJob,
    "id" | "ownerSessionId" | "command" | "cwd" | "timeoutSeconds"
  >,
) {
  return {
    jobId: job.id,
    ownerSessionId: job.ownerSessionId,
    command: job.command ?? "",
    cwd: job.cwd,
    timeoutSeconds: job.timeoutSeconds ?? DEFAULT_CRON_TIMEOUT_SECONDS,
  };
}

export function approveCronCommand(
  approval: ReturnType<typeof commandApproval>,
  requestId?: string,
) {
  return invoke<void>("cron_approve_command", { approval, requestId });
}

export function cronCommandApproved(job: CronJob) {
  return invoke<boolean>("cron_command_approved", {
    approval: commandApproval(job),
  });
}

export interface CronCommandRunRequest {
  runId: string;
  approval: ReturnType<typeof commandApproval>;
}

export interface CronCommandRunResult {
  exitCode: number | null;
  timedOut: boolean;
  cancelled: boolean;
  logPath: string;
  outputTail: string;
  durationMs: number;
}

export function runCronCommand(
  request: CronCommandRunRequest,
): Promise<CronCommandRunResult> {
  return invoke<CronCommandRunResult>("cron_run_command", { request });
}

export function cancelCronCommand(runId: string): Promise<boolean> {
  return invoke<boolean>("cron_cancel_run", { runId });
}
