import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS, sessionTokenField } from "../helpers";
import { CommandError, defineCommand } from "../types";

const setGoalSchema = z
  .object({
    session_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe(
        "Target session id (defaults to your own session from --session-token; may also be any descendant in your subtree).",
      ),
    objective: z
      .string()
      .trim()
      .min(1)
      .max(50_000)
      .describe("Objective the chat keeps working toward across turns."),
    max_turns: z
      .number()
      .int()
      .min(1)
      .max(200)
      .default(30)
      .describe("Turn allowance before the goal pauses (1-200, default 30)."),
    budget: z
      .number()
      .int()
      .min(1)
      .max(100_000_000)
      .optional()
      .describe("Optional token budget cap before the goal pauses."),
    session_token: sessionTokenField(
      "the target session or an ancestor in its tree",
    ),
  })
  .strict();

export const setGoalCommand = defineCommand({
  effect: "create",
  visibility: "immediate",
  destructive: false,
  summary: "Set or replace an autonomous /goal objective on a chat",
  description:
    "Set an autonomous multi-turn objective on your own session or a " +
    "descendant session in your subtree. Replaces any existing goal on that chat.",
  helpFooter: `Example:
  flockctl goal set --objective "Fix all failing tests" --max-turns 12 --session-token <token>`,
  schema: setGoalSchema,
  execute: async (args, ctx) => {
    const [
      { formatGoalSummary, resolveAuthorizedTargetSession },
      { prepareGoalDispatch, tickChatGoal },
      { roadmapActive },
      { getChatGoal, useChatGoalStore },
    ] = await Promise.all([
      import("../runtime/automation"),
      import("@/features/chat-automation/goalRuntime"),
      import("@/features/chat-automation/automationReadiness"),
      import("@/features/chat-automation/goalStore"),
    ]);

    const targetSessionId = await resolveAuthorizedTargetSession({
      ctx,
      sessionId: args.session_id,
      sessionToken: args.session_token,
      actionDescription: "set a goal",
    });
    await prepareGoalDispatch();
    if (roadmapActive(targetSessionId)) {
      throw new CommandError(
        "invalid_args",
        `Session "${targetSessionId}" has an active conductor roadmap in progress; finish or pause the roadmap before starting a /goal.`,
      );
    }
    useChatGoalStore
      .getState()
      .start(targetSessionId, args.objective, args.max_turns, args.budget);
    tickChatGoal(targetSessionId);
    const goal = getChatGoal(targetSessionId);
    if (!goal) {
      throw new CommandError("internal_error", "Failed to persist chat goal.");
    }
    return formatGoalSummary(targetSessionId, goal);
  },
});
