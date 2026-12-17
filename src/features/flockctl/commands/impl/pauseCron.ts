import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS, sessionTokenField } from "../helpers";
import { defineCommand } from "../types";

const pauseCronSchema = z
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
      .describe("Optional reason recorded on the paused job."),
    session_token: sessionTokenField(
      "the job's owning session or an ancestor in its tree",
    ),
  })
  .strict();

export const pauseCronCommand = defineCommand({
  effect: "update",
  visibility: "immediate",
  destructive: false,
  summary: "Pause a built-in Flock cron job",
  description:
    "Pause future scheduled runs of a cron job while keeping it visible in " +
    "the Jobs timeline so it can be resumed later.",
  helpFooter: `Example:
  flockctl cron pause --job-id <id> --reason "Waiting on deploy" --session-token <token>`,
  schema: pauseCronSchema,
  execute: async (args, ctx) => {
    const [
      { assertFlockctlCanControlSession },
      { pauseCronJob },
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
      actionDescription: `pause cron job "${job.name}"`,
    });
    const updated = pauseCronJob(job.id, args.reason ?? "Paused.") ?? job;
    return formatCronJobSummary(updated);
  },
});
