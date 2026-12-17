import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS, sessionTokenField } from "../helpers";
import { CommandError, defineCommand } from "../types";

const runCronSchema = z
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

export const runCronCommand = defineCommand({
  effect: "update",
  visibility: "immediate",
  destructive: false,
  summary: "Trigger a built-in Flock cron job immediately",
  description:
    "Start one immediate manual run of a cron job without disturbing its " +
    "regular schedule. Returns immediately once the run starts.",
  helpFooter: `Example:
  flockctl cron run --job-id <id> --session-token <token>`,
  schema: runCronSchema,
  execute: async (args, ctx) => {
    const [
      { assertFlockctlCanControlSession },
      { executeCronJob },
      { isCronJobRunning },
      { requireCronJob },
    ] = await Promise.all([
      import("../runtime/spawnGate"),
      import("@/features/cron/cronRuntime"),
      import("@/features/cron/cronTypes"),
      import("../runtime/cron"),
    ]);
    const job = await requireCronJob(args.job_id);
    await assertFlockctlCanControlSession({
      ctx,
      sessionToken: args.session_token,
      targetSessionId: job.ownerSessionId,
      actionDescription: `trigger cron job "${job.name}"`,
    });
    if (isCronJobRunning(job)) {
      throw new CommandError(
        "cron_already_running",
        `Cron job "${job.name}" already has a run in progress.`,
      );
    }
    void executeCronJob(job.id, { manual: true }).catch((error) => {
      console.error("[cron] manual trigger failed:", error);
    });
    return {
      job_id: job.id,
      name: job.name,
      triggered: true,
    };
  },
});
