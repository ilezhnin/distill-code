import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS, truncate } from "../helpers";
import { defineCommand } from "../types";

const getSessionSchema = z
  .object({
    session_id: z
      .string()
      .trim()
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Id of the session to read."),
    messages: z
      .number()
      .int()
      .min(0)
      .max(50)
      .default(0)
      .describe(
        "How many of the session's most recent messages to include (0-50). " +
          "Defaults to 0 (metadata only).",
      ),
  })
  .strict();

/** Per-message text cap so a few verbose turns cannot flood the caller. */
const MESSAGE_TEXT_LIMIT = 2000;

interface SessionMetadataResult {
  session_id: string;
  title: string;
  parent_session_id: string | null;
  wave_id: string | null;
  wave_step: number | null;
  harness_id: string;
  model_id: string | null;
  effort: string | null;
  fast_mode: boolean | null;
  agent_id: string | null;
  project_id: string | null;
  working_dir: string | null;
  created_at: string;
  updated_at: string;
  archived: boolean;
  is_running: boolean;
  is_open_in_window: boolean;
  chat_state:
    | "idle"
    | "thinking"
    | "streaming"
    | "waiting"
    | "compacting"
    | "error";
  message_count: number;
  queued_messages: number;
  provider_wait: {
    reason: "allowance_spent" | "rate_limited" | "service_down";
    until: string | null;
  } | null;
}

type GetSessionResult = SessionMetadataResult & {
  messages?: Array<{ role: string | null; text: string }>;
};

export const getSessionCommand = defineCommand({
  effect: "read",
  visibility: "none",
  destructive: false,
  summary: "Read one session's metadata and optionally its latest messages",
  description:
    "Read one session's metadata and optionally its most recent messages; " +
    "does not change anything on screen. Use only when the user asks about " +
    "a session's status or content.",
  helpFooter: `Example:
  flockctl session get --session-id <session-id> --messages 5 --json

Result:
  {"session_id": "...", "title": "...", "parent_session_id": "..."|null,
   "wave_id": "..."|null, "wave_step": 1|null, "harness_id": "...",
   "model_id": "..."|null, "effort": "..."|null,
   "fast_mode": true|false|null, "agent_id": "..."|null,
   "project_id": "..."|null, "working_dir": "..."|null,
   "created_at": "...", "updated_at": "...", "archived": false,
   "is_running": false, "is_open_in_window": false,
   "chat_state": "idle", "message_count": 12, "queued_messages": 0,
   "provider_wait": {"reason": "allowance_spent"|"rate_limited"|"service_down",
                     "until": "..."|null}|null,
   "messages": [{"role": "user"|"assistant"|null, "text": "..."}, ...]}
  "effort" and "fast_mode" are the reasoning effort and fast mode the
  session's model last acknowledged, in the harness's own words; null means
  none was recorded and the model runs at its own default. "messages" is
  present only when --messages > 0; each message text is truncated to 2000
  chars. "queued_messages" counts the messages waiting in its queue.
  "provider_wait" says its queue is held for its provider: "allowance_spent"
  until its account's allowance resets at "until" (null when the provider
  gives no time), or "rate_limited" or "service_down" (the provider's own
  service fails) until the app sends again at "until".
  An idle session with a provider_wait has not run its queued messages.`,
  schema: getSessionSchema,
  execute: async (args): Promise<GetSessionResult> => {
    const [
      { lastSessionMessages },
      { loadSessionForFlockctl, requireSession, sessionMetadata },
    ] = await Promise.all([
      import("@/shared/api/sessionSearch"),
      import("../runtime/sessions"),
    ]);
    const hostSession = await loadSessionForFlockctl(args.session_id);
    const session = requireSession(args.session_id);
    const metadata = sessionMetadata(session, hostSession);
    if (args.messages === 0) {
      return metadata;
    }
    const messages = await lastSessionMessages(args.session_id, args.messages);
    return {
      ...metadata,
      messages: messages.map(({ role, text }) => ({
        role,
        text: truncate(text, MESSAGE_TEXT_LIMIT),
      })),
    };
  },
});
