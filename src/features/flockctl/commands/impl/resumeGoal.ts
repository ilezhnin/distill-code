import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS, sessionTokenField } from "../helpers";
import { CommandError, defineCommand } from "../types";

const resumeGoalSchema = z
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
    session_token: sessionTokenField(
      "the target session or an ancestor in its tree",
    ),
  })
  .strict();

export const resumeGoalCommand = defineCommand({
  effect: "update",
  visibility: "immediate",
  destructive: false,
  summary: "Resume a paused /goal on a session",
  description:
    "Resume a paused goal on your own session or a descendant, renewing its turn and token allowances.",
  helpFooter: `Example:
  flockctl goal resume --session-id <id> --session-token <token>`,
  schema: resumeGoalSchema,
  execute: async (args, ctx) => {
    const [
      { formatGoalSummary, resolveAuthorizedTargetSession },
      { prepareGoalDispatch, tickChatGoal },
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
      actionDescription: "resume a goal",
    });
    await prepareGoalDispatch();
    if (!getChatGoal(targetSessionId)) {
      throw new CommandError(
        "goal_not_found",
        `Session "${targetSessionId}" has no goal to resume.`,
      );
    }
    useChatGoalStore.getState().resume(targetSessionId);
    tickChatGoal(targetSessionId);
    const after = getChatGoal(targetSessionId);
    return {
      session_id: targetSessionId,
      goal: after ? formatGoalSummary(targetSessionId, after) : null,
    };
  },
});
