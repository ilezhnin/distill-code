import { invoke } from "@tauri-apps/api/core";

export interface CronCommandRunRequest {
  runId: string;
  jobId: string;
  command: string;
  cwd?: string;
  timeoutSeconds?: number;
  sessionToken?: string;
  fromAgent: boolean;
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
