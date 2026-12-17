import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS, sessionTokenField } from "../helpers";
import { CommandError, defineCommand } from "../types";

const stopLoopSchema = z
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
      .describe("Loop number to stop (required unless --all is passed)."),
    all: z
      .boolean()
      .optional()
      .describe("Stop every loop on the target session."),
    session_token: sessionTokenField(
      "the target session or an ancestor in its tree",
    ),
  })
  .strict();

export const stopLoopCommand = defineCommand({
  effect: "update",
  visibility: "immediate",
  destructive: false,
  summary: "Stop one or all in-chat /loop schedules",
  description:
    "End one numbered loop or all loops on your session or a descendant.",
  helpFooter: `Example:
  flockctl loop stop --session-id <id> --number 1 --session-token <token>
  flockctl loop stop --session-id <id> --all --session-token <token>`,
  schema: stopLoopSchema,
  execute: async (args, ctx) => {
    if (args.number === undefined && !args.all) {
      throw new CommandError(
        "invalid_args",
        "Pass --number <n> to stop one loop, or --all to stop every loop on the chat.",
      );
    }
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
      actionDescription: "stop a loop",
    });
    await prepareLoopDispatch();
    const loops = getChatLoops(targetSessionId);
    const targets = args.all
      ? loops
      : loops.filter((loop) => loop.number === args.number);
    if (targets.length === 0) {
      throw new CommandError(
        "loop_not_found",
        args.all
          ? `No loops on session "${targetSessionId}".`
          : `No loop #${args.number} on session "${targetSessionId}".`,
      );
    }
    const store = useChatLoopStore.getState();
    for (const loop of targets) {
      store.stop(targetSessionId, loop.id);
    }
    return {
      session_id: targetSessionId,
      stopped_count: targets.length,
      remaining: getChatLoops(targetSessionId).map((loop) =>
        formatLoopSummary(targetSessionId, loop),
      ),
    };
  },
});
