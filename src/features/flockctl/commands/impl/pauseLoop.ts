import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS, sessionTokenField } from "../helpers";
import { CommandError, defineCommand } from "../types";

const pauseLoopSchema = z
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
    number: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe("Loop number to pause. Omit to pause every loop in the chat."),
    reason: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.shortText)
      .optional()
      .describe("Optional reason recorded on the paused loop."),
    session_token: sessionTokenField(
      "the target session or an ancestor in its tree",
    ),
  })
  .strict();

export const pauseLoopCommand = defineCommand({
  effect: "update",
  visibility: "immediate",
  destructive: false,
  summary: "Pause one or all in-chat /loop schedules",
  description:
    "Pause one numbered loop or all loops on your session or a descendant.",
  helpFooter: `Example:
  flockctl loop pause --session-id <id> --number 1 --session-token <token>`,
  schema: pauseLoopSchema,
  execute: async (args, ctx) => {
    const [
      { formatLoopSummary, resolveAuthorizedTargetSession },
      { prepareLoopDispatch },
      { getChatLoops, useChatLoopStore },
    ] = await Promise.all([
      import("../runtime/automation"),
      import("@/features/chat-automation/loopRuntime"),
      import("@/features/chat-automation/loopStore"),
    ]);
    const targetSessionId = await resolveAuthorizedTargetSession({
      ctx,
      sessionId: args.session_id,
      sessionToken: args.session_token,
      actionDescription: "pause a loop",
    });
    await prepareLoopDispatch();
    const loops = getChatLoops(targetSessionId);
    const targets = loops.filter(
      (loop) => args.number === undefined || loop.number === args.number,
    );
    if (targets.length === 0) {
      throw new CommandError(
        "loop_not_found",
        args.number !== undefined
          ? `No loop #${args.number} on session "${targetSessionId}".`
          : `No loops on session "${targetSessionId}".`,
      );
    }
    const store = useChatLoopStore.getState();
    for (const loop of targets) {
      store.pause(targetSessionId, loop.id, args.reason);
    }
    return {
      session_id: targetSessionId,
      loops: getChatLoops(targetSessionId).map((loop) =>
        formatLoopSummary(targetSessionId, loop),
      ),
    };
  },
});
