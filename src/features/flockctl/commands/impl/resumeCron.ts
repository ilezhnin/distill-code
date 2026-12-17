import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS, sessionTokenField } from "../helpers";
import { CommandError, defineCommand } from "../types";

const resumeCronSchema = z
  .object({
    job_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Cron job id, unambiguous prefix, or exact name."),
    session_token: sessionTokenField(
      "the job's owning session or an ancestor in its tree",
    ),
  })
  .strict();

export const resumeCronCommand = defineCommand({
  effect: "update",
  visibility: "immediate",
  destructive: false,
  summary: "Resume a paused built-in Flock cron job",
  description:
    "Resume a paused cron job, resetting its consecutive failure count and " +
    "computing the next scheduled run time from now.",
  helpFooter: `Example:
  flockctl cron resume --job-id <id> --session-token <token>`,
  schema: resumeCronSchema,
  execute: async (args, ctx) => {
    const [
      { assertFlockctlCanControlSession },
      { resumeCronJob },
      { formatCronJobSummary, requireCronJob },
    ] = await Promise.all([
      import("../runtime/spawnGate"),
      import("@/features/cron/cronRuntime"),
      import("../runtime/cron"),
    ]);
    const job = await requireCronJob(args.job_id);
    await assertFlockctlCanControlSession({
      ctx,
      sessionToken: args.session_token,
      targetSessionId: job.ownerSessionId,
      actionDescription: `resume cron job "${job.name}"`,
    });
    if (job.status !== "paused") {
      throw new CommandError(
        "cron_invalid_state",
        `Cron job "${job.name}" is ${job.status}, not paused.`,
      );
    }
    try {
      const updated = resumeCronJob(job.id) ?? job;
      return formatCronJobSummary(updated);
    } catch (error) {
      throw new CommandError(
        "cron_invalid_state",
        error instanceof Error ? error.message : String(error),
      );
    }
  },
});
