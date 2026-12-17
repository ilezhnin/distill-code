import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS, sessionTokenField } from "../helpers";
import { CommandError, defineCommand } from "../types";

const pauseGoalSchema = z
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
    reason: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.shortText)
      .optional()
      .describe("Optional pause reason."),
    session_token: sessionTokenField(
      "the target session or an ancestor in its tree",
    ),
  })
  .strict();

export const pauseGoalCommand = defineCommand({
  effect: "update",
  visibility: "immediate",
  destructive: false,
  summary: "Pause an active /goal on a session",
  description: "Pause the current goal on your own session or a descendant.",
  helpFooter: `Example:
  flockctl goal pause --session-id <id> --session-token <token>`,
  schema: pauseGoalSchema,
  execute: async (args, ctx) => {
    const [
      { formatGoalSummary, resolveAuthorizedTargetSession },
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
      sessionToken: args.session_token,
      actionDescription: "pause a goal",
    });
    await prepareGoalDispatch();
    if (!getChatGoal(targetSessionId)) {
      throw new CommandError(
        "goal_not_found",
        `Session "${targetSessionId}" has no goal to pause.`,
      );
    }
    useChatGoalStore.getState().pause(targetSessionId, args.reason);
    const after = getChatGoal(targetSessionId);
    return {
      session_id: targetSessionId,
      goal: after ? formatGoalSummary(targetSessionId, after) : null,
    };
  },
});
