import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { defineCommand } from "../types";

const getCronSchema = z
  .object({
    job_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Cron job id, unambiguous id prefix, or exact job name."),
  })
  .strict();

export const getCronCommand = defineCommand({
  effect: "read",
  visibility: "none",
  destructive: false,
  summary: "Inspect one built-in Flock cron job and its recent runs",
  description:
    "Return full configuration, status, next run time, and recent run history " +
    "for one built-in cron job.",
  helpFooter: `Example:
  flockctl cron get --job-id <id-or-prefix> --json`,
  schema: getCronSchema,
  execute: async (args) => {
    const { formatCronJobSummary, formatCronRunSummary, requireCronJob } =
      await import("../runtime/cron");
    const job = await requireCronJob(args.job_id);
    return {
      ...formatCronJobSummary(job),
      runs: job.runs.map(formatCronRunSummary),
    };
  },
});
