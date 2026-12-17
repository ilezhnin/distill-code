import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { defineCommand } from "../types";

const listCronsSchema = z
  .object({
    session_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe(
        "Only list cron jobs owned by this session. Omit for all jobs.",
      ),
    include_stopped: z
      .boolean()
      .default(false)
      .describe(
        "Include stopped and completed jobs retained from the last seven days.",
      ),
  })
  .strict();

export const listCronsCommand = defineCommand({
  effect: "read",
  visibility: "none",
  destructive: false,
  summary: "List built-in Flock cron jobs",
  description:
    "List active and paused built-in cron jobs (add --include-stopped for " +
    "recently stopped or completed jobs). Does not modify app state.",
  helpFooter: `Example:
  flockctl cron list --json
  flockctl cron list --session-id <session-id> --include-stopped --json`,
  schema: listCronsSchema,
  execute: async (args) => {
    const [{ getCronJobs, hydrateCronStore }, { formatCronJobSummary }] =
      await Promise.all([
        import("@/features/cron/cronStore"),
        import("../runtime/cron"),
      ]);
    await hydrateCronStore();
    const jobs = Object.values(getCronJobs())
      .filter((job) =>
        args.session_id ? job.ownerSessionId === args.session_id : true,
      )
      .filter(
        (job) =>
          args.include_stopped ||
          job.status === "active" ||
          job.status === "paused",
      )
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(formatCronJobSummary);
    return { jobs };
  },
});
