import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { defineCommand } from "../types";

const listLoopsSchema = z
  .object({
    session_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Session id to list active and paused chat loops for."),
  })
  .strict();

export const listLoopsCommand = defineCommand({
  effect: "read",
  visibility: "none",
  destructive: false,
  summary: "List in-chat /loop schedules on a session",
  description: "Return active and paused chat loops on the named session.",
  helpFooter: `Example:
  flockctl loop list --session-id <session-id> --json`,
  schema: listLoopsSchema,
  execute: async (args) => {
    const [{ formatLoopSummary }, { prepareLoopDispatch }, { getChatLoops }] =
      await Promise.all([
        import("../runtime/automation"),
        import("@/features/chat-automation/loopRuntime"),
        import("@/features/chat-automation/loopStore"),
      ]);
    await prepareLoopDispatch();
    const loops = getChatLoops(args.session_id).map((loop) =>
      formatLoopSummary(args.session_id, loop),
    );
    return { session_id: args.session_id, loops };
  },
});
