import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { CommandError, defineCommand } from "../types";

const clearGoalSchema = z
  .object({
    session_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe(
        "Target session id (defaults to your own session from --session-token).",
      ),
  })
  .strict();

export const clearGoalCommand = defineCommand({
  effect: "update",
  visibility: "immediate",
  destructive: false,
  summary: "Clear the /goal on a session",
  description: "Remove the current goal from your own session or a descendant.",
  helpFooter: `Example:
  flockctl goal clear --session-id <id> --session-token <token>`,
  schema: clearGoalSchema,
  execute: async (args, ctx) => {
    const [
      { resolveAuthorizedTargetSession },
      { prepareGoalDispatch },
      { getChatGoal, useChatGoalStore },
    ] = await Promise.all([
      import("../runtime/automation"),
      import("@/features/chat-automation/goalRuntime"),
      import("@/features/chat-automation/goalStore"),
    ]);
    const targetSessionId = await resolveAuthorizedTargetSession({
      ctx,
      sessionId: args.session_id,

      actionDescription: "clear a goal",
    });
    await prepareGoalDispatch();
    await ctx.recheck?.();
    if (!getChatGoal(targetSessionId)) {
      throw new CommandError(
        "goal_not_found",
        `Session "${targetSessionId}" has no goal to clear.`,
      );
    }
    useChatGoalStore.getState().clear(targetSessionId);
    return {
      session_id: targetSessionId,
      cleared: true,
    };
  },
});
