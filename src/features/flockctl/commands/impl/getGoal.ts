import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { defineCommand } from "../types";

const getGoalSchema = z
  .object({
    session_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Session id to inspect the current /goal for."),
  })
  .strict();

export const getGoalCommand = defineCommand({
  effect: "read",
  visibility: "none",
  destructive: false,
  summary: "Read the current /goal status on a session",
  description:
    "Return the active, paused, or reached goal on a chat, or null if none.",
  helpFooter: `Example:
  flockctl goal status --session-id <session-id> --json`,
  schema: getGoalSchema,
  execute: async (args) => {
    const [{ formatGoalSummary }, { prepareGoalDispatch }, { getChatGoal }] =
      await Promise.all([
        import("../runtime/automation"),
        import("@/features/chat-automation/goalRuntime"),
        import("@/features/chat-automation/goalStore"),
      ]);
    await prepareGoalDispatch();
    const goal = getChatGoal(args.session_id);
    return {
      session_id: args.session_id,
      goal: goal ? formatGoalSummary(args.session_id, goal) : null,
    };
  },
});
