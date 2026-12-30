import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { CommandError, defineCommand } from "../types";

const resumeCronSchema = z
  .object({
    job_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Cron job id, unambiguous prefix, or exact name."),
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
      { formatCronJobSummary, requireCronJob, checkCronTarget },
    ] = await Promise.all([
      import("../runtime/spawnGate"),
      import("@/features/cron/cronRuntime"),
      import("../runtime/cron"),
    ]);
    const job = await requireCronJob(args.job_id);
    if (ctx.principal?.kind === "agent" && job.mode === "command") {
      throw new CommandError(
        "session_not_allowed",
        "Only the operator can start or resume shell jobs.",
      );
    }
    await assertFlockctlCanControlSession({
      ctx,
      targetSessionId: job.ownerSessionId,
      actionDescription: `resume cron job "${job.name}"`,
    });
    checkCronTarget(job, args.job_id);
    if (job.status !== "paused") {
      throw new CommandError(
        "cron_invalid_state",
        `Cron job "${job.name}" is ${job.status}, not paused.`,
      );
    }
    try {
      const updated =
        (await resumeCronJob(job.id, Date.now(), ctx.requestId)) ?? job;
      return formatCronJobSummary(updated);
    } catch (error) {
      throw new CommandError(
        "cron_invalid_state",
        error instanceof Error ? error.message : String(error),
      );
    }
  },
});
