import type { ChatGoal } from "@/features/chat-automation/goalStore";
import { goalCounters } from "@/features/chat-automation/goalStore";
import type { ChatLoop } from "@/features/chat-automation/loopStore";
import { loopCounters } from "@/features/chat-automation/loopStore";
import type { CommandContext } from "../types";
import { CommandError } from "../types";
import {
  assertFlockctlCanControlSession,
  resolveFlockctlCaller,
} from "./spawnGate";
import { loadSessionForFlockctl } from "./sessions";

function iso(ms: number | null | undefined): string | null {
  return typeof ms === "number" ? new Date(ms).toISOString() : null;
}

export async function resolveAuthorizedTargetSession(args: {
  ctx: CommandContext;
  sessionId?: string;
  sessionToken?: string;
  actionDescription: string;
}): Promise<string> {
  let targetSessionId = args.sessionId?.trim() || undefined;
  if (!targetSessionId) {
    const caller = await resolveFlockctlCaller({
      actor: args.ctx.actor,
      fromAgent: args.ctx.fromAgent,
      sessionToken: args.sessionToken,
    });
    if (caller.kind === "session") {
      targetSessionId = caller.sessionId;
    } else {
      throw new CommandError(
        "invalid_args",
        "Pass --session-id naming the target chat (or pass --session-token from an agent session).",
      );
    }
  }
  await assertFlockctlCanControlSession({
    ctx: args.ctx,
    sessionToken: args.sessionToken,
    targetSessionId,
    actionDescription: args.actionDescription,
  });
  await loadSessionForFlockctl(targetSessionId);
  return targetSessionId;
}

export function formatLoopSummary(sessionId: string, loop: ChatLoop) {
  const { tokens, nextRunAt, expiresAt } = loopCounters(sessionId, loop);
  return {
    loop_id: loop.id,
    session_id: sessionId,
    number: loop.number,
    prompt: loop.prompt,
    interval_ms: loop.intervalMs ?? null,
    status: loop.status,
    note: loop.note || null,
    runs: loop.runs,
    tokens,
    failures: loop.failures,
    created_at: iso(loop.createdAt),
    next_run_at: iso(nextRunAt),
    expires_at: iso(expiresAt),
  };
}

export function formatGoalSummary(sessionId: string, goal: ChatGoal) {
  const { turns, tokens, elapsedMs } = goalCounters(sessionId, goal);
  return {
    goal_id: goal.id,
    session_id: sessionId,
    objective: goal.objective,
    status: goal.status,
    note: goal.note || null,
    turns,
    max_turns: goal.maxTurns,
    budget: goal.budget ?? null,
    tokens,
    elapsed_ms: elapsedMs,
  };
}
