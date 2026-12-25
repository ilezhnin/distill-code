import { RequestError } from "@agentclientprotocol/sdk";
import { z } from "zod";

/**
 * The host's word on agents that work inside another chat's session: the
 * subagents its harness runs and the agents of its workflows. Each has a chat
 * of its own, and the notification carries the rows of those that changed.
 */
export const HARNESS_AGENTS_METHOD = "_flock/session/harness_agents";

const words = z
  .string()
  .nullish()
  .transform((value) => value || undefined);

const harnessAgent = z.object({
  /** The chat whose session the agent works in. */
  rootSessionId: z.string().min(1),
  /** The chat it hangs under: the root, or the agent that started it. */
  parentSessionId: z.string().min(1),
  /** What the harness calls it, and what the agent that runs it answers to. */
  agentId: z.string().min(1),
  /** The harness's word for its kind: `fork`, `general-purpose`. */
  kind: words,
  /** The call that started it, in its parent's transcript. */
  toolCallId: words,
  /** The workflow it is part of, and the phase of it. */
  runId: words,
  runName: words,
  phase: words,
  /** The background task that stops the whole workflow. */
  taskId: words,
  state: z.enum(["running", "completed", "failed", "stopped", "interrupted"]),
  /** What the provider answered in place of its last answer. */
  failure: words,
  startedAt: words,
  endedAt: words,
});

export type HarnessAgent = z.infer<typeof harnessAgent>;

/** The agent a chat's row names, or nothing for any other chat. */
export function parseHarnessAgent(value: unknown): HarnessAgent | undefined {
  if (value === undefined || value === null) return undefined;
  const parsed = harnessAgent.safeParse(value);
  if (parsed.success) return parsed.data;
  // One unreadable row must not take the whole list of chats with it.
  console.error("The host described an agent that cannot be read:", parsed);
  return undefined;
}

export function parseHarnessAgentRows(
  params: Record<string, unknown>,
): readonly unknown[] {
  if (!Array.isArray(params.sessions)) {
    throw RequestError.invalidParams(undefined, "Invalid host agent rows");
  }
  return params.sessions;
}
