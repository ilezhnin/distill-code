import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS, sessionTokenField } from "../helpers";
import { CommandError, defineCommand } from "../types";

const createLoopSchema = z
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
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(50_000)
      .describe("Prompt repeated on each loop tick."),
    interval: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .optional()
      .describe(
        "Fixed interval (e.g. '5m', '2h', minimum 1m). Omit for a self-paced loop.",
      ),
    session_token: sessionTokenField(
      "the target session or an ancestor in its tree",
    ),
  })
  .strict();

export const createLoopCommand = defineCommand({
  effect: "create",
  visibility: "immediate",
  destructive: false,
  summary: "Start an in-chat /loop on your session or a child session",
  description:
    "Create a Flock chat loop (up to 5 per chat, 7-day expiry) in your own " +
    "chat or any descendant in your subtree. For durable schedules without " +
    "7-day expiry or zero-token shell scripts, prefer `flockctl cron create`.",
  helpFooter: `Example:
  flockctl loop create --prompt "Check the build status" --interval 10m --session-token <token>`,
  schema: createLoopSchema,
  execute: async (args, ctx) => {
    const [
      { formatLoopSummary, resolveAuthorizedTargetSession },
      { prepareLoopDispatch, tickChatLoops },
      { MAX_CHAT_LOOPS, MIN_DELAY },
      { useChatLoopStore },
      { parseDurationMs },
    ] = await Promise.all([
      import("../runtime/automation"),
      import("@/features/chat-automation/loopRuntime"),
      import("@/features/chat-automation/loopCommands"),
      import("@/features/chat-automation/loopStore"),
      import("@/features/cron/cronSchedule"),
    ]);

    const targetSessionId = await resolveAuthorizedTargetSession({
      ctx,
      sessionId: args.session_id,
      sessionToken: args.session_token,
      actionDescription: "create a loop",
    });
    await prepareLoopDispatch();

    let intervalMs: number | undefined;
    if (args.interval) {
      const parsed = parseDurationMs(args.interval);
      if (parsed === null) {
        throw new CommandError(
          "invalid_args",
          `Invalid --interval "${args.interval}". Use e.g. "5m", "2h", or "1d".`,
        );
      }
      intervalMs = Math.max(MIN_DELAY, parsed);
    }

    const loop = useChatLoopStore
      .getState()
      .start(targetSessionId, args.prompt, intervalMs);
    if (!loop) {
      throw new CommandError(
        "invalid_args",
        `Session "${targetSessionId}" already has the maximum of ${MAX_CHAT_LOOPS} loops; stop one first.`,
      );
    }
    tickChatLoops(targetSessionId);
    return formatLoopSummary(targetSessionId, loop);
  },
});
