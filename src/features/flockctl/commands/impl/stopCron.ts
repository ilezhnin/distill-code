import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { defineCommand } from "../types";

const stopCronSchema = z
  .object({
    job_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Cron job id, unambiguous prefix, or exact name."),
    reason: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.shortText)
      .optional()
      .describe("Optional reason recorded on the stopped job."),
  })
  .strict();

export const stopCronCommand = defineCommand({
  effect: "update",
  visibility: "immediate",
  destructive: false,
  summary: "Stop and cancel a built-in Flock cron job",
  description:
    "Cancel any in-flight run of this cron job and stop future scheduled runs. " +
    "The job leaves the active Jobs timeline while keeping its recent run history.",
  helpFooter: `Example:
  flockctl cron stop --job-id <id> --reason "No longer needed" --session-token <token>`,
  schema: stopCronSchema,
  execute: async (args, ctx) => {
    const [
      { assertFlockctlCanControlSession },
      { stopCronJob },
      { formatCronJobSummary, requireCronJob, checkCronTarget },
    ] = await Promise.all([
      import("../runtime/spawnGate"),
      import("@/features/cron/cronRuntime"),
      import("../runtime/cron"),
    ]);
    const job = await requireCronJob(args.job_id);
    await assertFlockctlCanControlSession({
      ctx,
      targetSessionId: job.ownerSessionId,
      actionDescription: `stop cron job "${job.name}"`,
    });
    checkCronTarget(job, args.job_id);
    const updated =
      (await stopCronJob(job.id, args.reason ?? "Stopped.")) ?? job;
    return formatCronJobSummary(updated);
  },
});
