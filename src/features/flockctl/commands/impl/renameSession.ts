import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { defineCommand } from "../types";

const renameSessionSchema = z
  .object({
    session_id: z
      .string()
      .trim()
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Id of the session to rename."),
    title: z
      .string()
      .min(1)
      .max(FLOCKCTL_BOUNDS.name)
      .describe("The new session title."),
  })
  .strict();

export const renameSessionCommand = defineCommand({
  effect: "update",
  visibility: "immediate",
  destructive: false,
  summary: "Rename a chat session",
  description:
    "Rename a chat session; the new title appears immediately in the app's session list.",
  helpFooter: `Example:
  flockctl session rename --session-id <session-id> --title "CI triage"

Result:
  {"ok": true} — the new title appears immediately in the app's session list.`,
  schema: renameSessionSchema,
  execute: async (args, ctx) => {
    const [{ updateSessionTitle }, { loadSessionForFlockctl, requireSession }] =
      await Promise.all([
        import("@/features/chat/stores/chatSessionOperations"),
        import("../runtime/sessions"),
      ]);
    await loadSessionForFlockctl(args.session_id);
    await ctx.recheck?.();
    requireSession(args.session_id);
    await updateSessionTitle(args.session_id, args.title);
    return { ok: true as const };
  },
});
