import { z } from "zod/v4";

import { MAX_CRON_TIMEOUT_SECONDS } from "@/features/cron/cronTypes";
import { FLOCKCTL_BOUNDS } from "../helpers";
import { CommandError, defineCommand } from "../types";

const createCronSchema = z
  .object({
    schedule: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .describe(
        "When to run: 5-field cron ('*/30 * * * *', '0 7 * * *'), @hourly/@daily/@weekly, interval ('30m', '2h', 'every 30m', minimum 1m), or one-shot ('in 2h', ISO timestamp).",
      ),
    command: z
      .string()
      .trim()
      .min(1)
      .max(16_384)
      .optional()
      .describe(
        "Shell command to run directly with zero LLM tokens (mutually exclusive with --prompt).",
      ),
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(50_000)
      .optional()
      .describe(
        "Prompt to run on an LLM harness (mutually exclusive with --command).",
      ),
    name: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("Short human label shown in the Jobs timeline."),
    session_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe(
        "Owning session id (defaults to your own session proven by --session-token; required from the operator's terminal).",
      ),
    cwd: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.path)
      .optional()
      .describe("Working directory for command or isolated prompt runs."),
    timeout_seconds: z
      .number()
      .int()
      .min(1)
      .max(MAX_CRON_TIMEOUT_SECONDS)
      .optional()
      .describe("Timeout in seconds for --command runs (1-3600, default 300)."),
    target: z
      .enum(["isolated", "session"])
      .optional()
      .describe(
        "For --prompt jobs: 'isolated' (default, fresh child session per run) or 'session' (queue a turn into --target-session-id / owning chat).",
      ),
    target_session_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe("Target chat id when --target session is used."),
    harness_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe("Agent harness override for isolated --prompt runs."),
    model_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe("Model id override for isolated --prompt runs."),
    effort: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe("Reasoning effort override for isolated --prompt runs."),
    fast_mode: z
      .boolean()
      .optional()
      .describe("Enable fast mode for isolated --prompt runs."),
    agent_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe("Agent/persona id override for isolated --prompt runs."),
    project_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe("Project id override for isolated --prompt runs."),
    notify_on: z
      .enum(["error", "output", "always", "never"])
      .optional()
      .describe(
        "When to notify the owning chat: error (default for --command), output, always (default for --prompt), or never.",
      ),
    max_runs: z
      .number()
      .int()
      .min(1)
      .max(10_000)
      .optional()
      .describe("Stop automatically after this many runs."),
    expires_in: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .optional()
      .describe(
        "Optional lifetime from now (e.g. '7d', '24h'). Omit for no expiry.",
      ),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe(
        "Optional IANA timezone for 5-field cron schedules (e.g. 'America/Los_Angeles').",
      ),
  })
  .strict();

export const createCronCommand = defineCommand({
  effect: "create",
  visibility: "immediate",
  destructive: false,
  summary: "Create a recurring or one-shot built-in Flock cron job",
  description:
    "Schedule a recurring or one-shot task in Flock's built-in cron scheduler " +
    "and display it in the Jobs timeline with Pause/Resume and Stop controls. " +
    "Only the operator can use --command for shell execution. Use --prompt for " +
    "LLM execution in a fresh isolated session (default) or target chat. " +
    "An agent may schedule jobs only for its own session or descendants in its subtree.",
  helpFooter: `Examples:
  flockctl cron create --name "Operator report" --schedule "*/30 * * * *" \\
    --command "pwsh -File C:/scripts/report.ps1" --session-id <id>
  flockctl cron create --name "CI triage" --schedule "every 2h" \\
    --prompt "Check recent red CI runs and summarize root causes." --session-token <token>`,
  schema: createCronSchema,
  execute: async (args, ctx) => {
    const hasCmd = Boolean(args.command);
    const hasPrompt = Boolean(args.prompt);
    if (hasCmd === hasPrompt) {
      throw new CommandError(
        "invalid_args",
        "Pass exactly one of --command (zero-token script) or --prompt (LLM run).",
      );
    }
    const [
      {
        assertFlockctlCanControlSession,
        enforceFlockctlSpawnAcl,
        resolveFlockctlCaller,
      },
      { loadSessionForFlockctl },
      { useAgentStore },
      { hydrateCronStore },
      { createCronJob },
      { parseDurationMs },
      { formatCronJobSummary },
    ] = await Promise.all([
      import("../runtime/spawnGate"),
      import("../runtime/sessions"),
      import("@/features/agents/stores/agentStore"),
      import("@/features/cron/cronStore"),
      import("@/features/cron/cronRuntime"),
      import("@/features/cron/cronSchedule"),
      import("../runtime/cron"),
    ]);

    await hydrateCronStore();

    let ownerSessionId = args.session_id;
    if (!ownerSessionId) {
      const caller = resolveFlockctlCaller(ctx);
      if (caller.kind === "session") {
        ownerSessionId = caller.sessionId;
      } else {
        throw new CommandError(
          "invalid_args",
          "Pass --session-id naming the chat that owns this cron job (or pass --session-token from an agent session).",
        );
      }
    }

    const caller = await assertFlockctlCanControlSession({
      ctx,
      targetSessionId: ownerSessionId,
      actionDescription: "create a cron job",
    });

    const effectiveTarget = hasPrompt ? (args.target ?? "isolated") : undefined;
    const targetSessionId =
      hasPrompt && effectiveTarget === "session"
        ? (args.target_session_id ?? ownerSessionId)
        : undefined;
    if (targetSessionId && targetSessionId !== ownerSessionId) {
      await assertFlockctlCanControlSession({
        ctx,
        targetSessionId,
        actionDescription: "target a cron job at",
      });
    }

    await loadSessionForFlockctl(ownerSessionId);
    if (targetSessionId && targetSessionId !== ownerSessionId) {
      await loadSessionForFlockctl(targetSessionId);
    }

    let expiresAt: number | undefined;
    if (args.expires_in) {
      const ms = parseDurationMs(args.expires_in);
      if (ms === null) {
        throw new CommandError(
          "invalid_args",
          `Invalid --expires-in duration "${args.expires_in}". Use e.g. "24h" or "7d".`,
        );
      }
      expiresAt = Date.now() + ms;
    }

    try {
      await assertFlockctlCanControlSession({
        ctx,
        targetSessionId: ownerSessionId,
        actionDescription: "schedule",
      });
      if (targetSessionId && targetSessionId !== ownerSessionId) {
        await assertFlockctlCanControlSession({
          ctx,
          targetSessionId,
          actionDescription: "schedule",
        });
      }
      if (
        hasPrompt &&
        effectiveTarget === "isolated" &&
        caller.kind === "session"
      ) {
        const targetPersona = args.agent_id
          ? (useAgentStore
              .getState()
              .personas.find((candidate) => candidate.id === args.agent_id) ??
            null)
          : null;
        enforceFlockctlSpawnAcl({
          principal: ctx.principal,
          verb: "create",
          targetLayer: "worker",
          targetPersona,
        });
      }

      const job = await createCronJob(
        {
          name: args.name,
          ownerSessionId,
          createdBySessionId:
            caller.kind === "session" ? caller.sessionId : undefined,
          schedule: args.schedule,
          timezone: args.timezone,
          mode: hasCmd ? "command" : "prompt",
          command: args.command,
          cwd: args.cwd,
          timeoutSeconds: args.timeout_seconds,
          prompt: args.prompt,
          target: hasPrompt ? (args.target ?? "isolated") : undefined,
          targetSessionId,
          harnessId: args.harness_id,
          modelId: args.model_id,
          effort: args.effort,
          fastMode: args.fast_mode,
          agentId: args.agent_id,
          projectId: args.project_id,
          notifyOn: args.notify_on,
          maxRuns: args.max_runs,
          expiresAt,
        },
        ctx.requestId,
      );
      return formatCronJobSummary(job);
    } catch (error) {
      throw new CommandError(
        "invalid_args",
        error instanceof Error ? error.message : String(error),
      );
    }
  },
});
