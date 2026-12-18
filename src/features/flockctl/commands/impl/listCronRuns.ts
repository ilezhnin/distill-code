import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { defineCommand } from "../types";

const listCronRunsSchema = z
  .object({
    job_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Cron job id, unambiguous prefix, or exact name."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .default(10)
      .describe(
        "Maximum number of most recent runs to return (1-100, default 10).",
      ),
  })
  .strict();

export const listCronRunsCommand = defineCommand({
  effect: "read",
  visibility: "none",
  destructive: false,
  summary: "List recent run history for a built-in Flock cron job",
  description:
    "Return recent runs (newest last) with status, exit code, summary, log " +
    "path, and isolated child session id when applicable.",
  helpFooter: `Example:
  flockctl cron runs --job-id <id> --limit 10 --json`,
  schema: listCronRunsSchema,
  execute: async (args) => {
    const { formatCronRunSummary, requireCronJob } = await import(
      "../runtime/cron"
    );
    const job = await requireCronJob(args.job_id);
    const slice = job.runs.slice(-args.limit);
    return {
      job_id: job.id,
      name: job.name,
      status: job.status,
      total_runs: job.runCount,
      runs: slice.map(formatCronRunSummary),
    };
  },
});
