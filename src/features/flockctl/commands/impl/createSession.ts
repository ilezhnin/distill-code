import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import type { ChatSession } from "@/features/chat/stores/chatSessionStore";
import { createDeferredQueuedMessagePayload } from "@/features/chat/lib/admittedSend";

import { CommandError, defineCommand } from "../types";

const createSessionSchema = z
  .object({
    prompt: z
      .string()
      .min(1)
      .max(50_000)
      .describe("The message to send in the new session (1-50000 chars)."),
    harness_id: z
      .string()
      .trim()
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe(
        "Agent harness to run the session on (from `flockctl info harnesses`, " +
          'e.g. "claude-acp", "codex-acp"). Defaults to the app default.',
      ),
    model_id: z
      .string()
      .trim()
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe(
        "Id of the model to use (from `flockctl info models`). An old id with " +
          'the effort folded in, like "gpt-5.6-sol[xhigh]", is still accepted ' +
          "and split, but is deprecated: pass --effort instead.",
      ),
    effort: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe(
        "Reasoning effort to run the model at, in the harness's own words " +
          '(e.g. "high", "xhigh"). Must be one of the efforts `flockctl info ' +
          "models` lists for the chosen model, so it requires --model-id. " +
          "Omit it to run at the model's default.",
      ),
    fast_mode: z
      .boolean()
      .optional()
      .describe(
        "Run the model in fast mode. Only for a model `flockctl info models` " +
          'reports with "supports_fast": true, so it requires --model-id. ' +
          "Omit it to keep the model's default.",
      ),
    computer_use: z
      .boolean()
      .optional()
      .describe(
        "Enable Flock computer use on the new session before sending its first prompt.",
      ),
    agent_id: z
      .string()
      .trim()
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe(
        "Id of the agent (persona) to use (from `flockctl agent list`).",
      ),
    project_id: z
      .string()
      .trim()
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe("Id of the project to create the session in."),
    startup_name: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe(
        "Branch/worktree name when the project's startup mode is branch or worktree; required for those modes.",
      ),
    parent_session_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe(
        "Your own session id (the Flock preamble states it) when the new " +
          "session takes on part of your work. It is shown under your chat " +
          "instead of as a chat of its own, and its result is delivered back " +
          "to your chat when its turn ends. Omit it only for an independent " +
          "chat the user asked for.",
      ),
    session_token: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id + 32)
      .optional()
      .describe(
        "Your session's token (the Flock preamble states it beside your " +
          "session id): the proof that the call is made for you. Required " +
          "when the command runs in an agent session's shell; the operator's " +
          "own terminal needs none. A script you start reads it from " +
          "FLOCK_SESSION_TOKEN in its environment instead of the flag.",
      ),
    from: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^\r\n]*$/, "Sender label must be a single line.")
      .optional()
      .describe(
        "Optional visible sender label for the initial message (1-120 chars).",
      ),
  })
  .strict();

// The margin covers the store create + send dispatch after validation, so we
// never create a session the caller has already been told timed out.
const CREATE_DEADLINE_MARGIN_MS = 3_000;

// Spawn ACL (P42): this command enforces the same ACL as the in-app
// chokepoint against the calling session (runtime/spawnGate.ts). A call
// from an agent's shell proves its session with `--session-token`; the
// session it names with `--parent-session-id` is where the new one is
// registered as a child. A call from the operator's own terminal needs no
// token, and one that names no session there is the operator.

interface CreateSessionResult {
  session_id: string;
  title: string;
  harness_id: string;
  model_id: string | null;
  effort: string | null;
  fast_mode: boolean | null;
  computer_use?: boolean;
  parent_session_id: string | null;
  send_status: "dispatched";
  deprecated?: string;
}

export const createSessionCommand = defineCommand({
  effect: "create",
  visibility: "discoverable",
  destructive: false,
  summary:
    "Create a new chat session and send a prompt in it (fire-and-forget)",
  description:
    "Create a new chat session on any installed agent harness and send the prompt in it. " +
    "Fire-and-forget: returns the session id immediately and the session runs in the " +
    "background without changing what the user sees; the user can open it themselves. " +
    "Model, reasoning effort and fast mode are separate choices, each checked against " +
    "what `flockctl info models` reports for the chosen model. " +
    "Use --from to give the delegating session or tool a concise visible label on " +
    "the initial message. " +
    "The prompt is delivered as a message: a leading /goal or /loop is text for " +
    "the new session's agent, not a chat command. " +
    "When the new session takes on part of your own work, pass your session id " +
    "as --parent-session-id: it is shown under your chat rather than as a chat of " +
    "its own, your chat shows it working, and its result is delivered back to " +
    "your chat when its turn ends, so do not ask it to report back itself. " +
    'Only check on it later (action "get") if the user asks.',
  helpFooter: `Examples:
  flockctl session create --prompt "Triage the failing nightly build" \\
    --harness-id claude-acp --parent-session-id <your-session-id> \\
    --session-token <your-session-token> \\
    --from "the release orchestrator" --json
  flockctl info models --harness-id codex-acp
  flockctl session create --prompt "Plan the migration" \\
    --harness-id codex-acp --model-id <model-id> --effort xhigh
  flockctl session create --prompt "Implement the fix" \\
    --project-id <project-id> --startup-name my-feature

Result:
  {"session_id": "...", "title": "...", "harness_id": "...",
   "model_id": "..."|null, "effort": "..."|null,
   "fast_mode": true|false|null, "parent_session_id": "..."|null,
   "send_status": "dispatched", "deprecated": "..."?}
  "model_id", "effort" and "fast_mode" echo the choices the session was
  created with; null leaves that choice to the harness or model default.
  "parent_session_id" names the chat the session was started under; null
  means it is an independent chat.
  "deprecated" appears when --model-id folded an effort in and says what to
  pass instead. The session runs in the background; the user's view does not
  change. Check progress later with
  \`flockctl session get --session-id <session_id>\`.
  When every account the session could run on has used up its allowance,
  no session is created and the call fails with provider_limit_reached,
  naming the reset time; \`flockctl info models\` shows each harness's
  "allowance".`,
  schema: createSessionSchema,
  // Backend session create is a real round-trip; everything after it is
  // fire-and-forget.
  bridgeTimeoutMs: 900_000,
  execute: async (args, ctx): Promise<CreateSessionResult> => {
    // Effort and fast mode are only meaningful for a known model: with none
    // named, the harness opens on a default the operator's own settings pick,
    // so there is nothing to check them against. Refused before any I/O.
    if (
      !args.model_id &&
      (args.effort !== undefined || args.fast_mode !== undefined)
    ) {
      throw new CommandError(
        "invalid_args",
        "--effort and --fast-mode are checked against the model they run on; pass --model-id (from `flockctl info models`) with them.",
      );
    }
    const [
      {
        enforceFlockctlSpawnAcl,
        registerFlockctlChildNode,
        resolveFlockctlSpawnCaller,
      },
      { scheduleChildCleanup },
      { loadSessionForFlockctl },
      { acceptFirstSend },
      { useChatSessionStore },
      { resolveSessionCwd },
      {
        planProjectChatWorkspaces,
        planProjectChatWorkspacesAsIs,
        projectRequiresStartupWorkspaceName,
        rollbackProjectChatWorkspacePlan,
      },
      { sendOptionsForCall },
      { DEFAULT_HARNESS_ID },
      { normalizeSessionExecutionTarget, targetFromAgentModelSelection },
      { findPersonaOrThrow },
      { findProjectOrThrow },
      {
        allowanceSpentError,
        findReadyHarnessOrThrow,
        harnessAllowance,
        harnessModelOptions,
        resolveRequestedModelSelection,
      },
    ] = await Promise.all([
      import("../runtime/spawnGate"),
      import("@/features/cron/childCleanup"),
      import("../runtime/sessions"),
      import("@/features/chat/lib/firstWorkspaceSend"),
      import("@/features/chat/stores/chatSessionStore"),
      import("@/features/projects/lib/sessionCwdSelection"),
      import("@/features/projects/lib/projectChatWorkspaces"),
      import("../runtime/sessionSend"),
      import("@/features/providers/curatedProviders"),
      import("@/features/chat/lib/sessionExecutionTarget"),
      import("../runtime/agents"),
      import("../runtime/projects"),
      import("../runtime/providers"),
    ]);
    const harnessId = args.harness_id ?? DEFAULT_HARNESS_ID;
    const caller = await resolveFlockctlSpawnCaller({
      actor: ctx.actor,
      fromAgent: ctx.fromAgent,
      parentSessionId: args.parent_session_id,
      sessionToken: args.session_token,
    });
    const parentSessionId = caller.parentSessionId;
    // A child hangs under its parent's row, so a parent that is gone or put
    // away would make it invisible: both are refused before anything exists.
    const parentPromise = parentSessionId
      ? loadSessionForFlockctl(parentSessionId).then((parent) => {
          if (parent.archivedAt != null) {
            throw new CommandError(
              "invalid_args",
              `Parent session "${parent.sessionId}" is archived; a session started under it would not be visible.`,
            );
          }
          return parent;
        })
      : null;
    // The validation legs are independent I/O; overlap them. Readiness is
    // checked for the resolved harness, default included: creating on a
    // harness that is not installed or not signed in would either run a
    // multi-minute managed install inside this call or fail as an opaque
    // `internal_error` long after the caller was told "dispatched".
    const projectPromise = args.project_id
      ? findProjectOrThrow(args.project_id)
      : Promise.resolve(null);
    const [project, , , models, persona] = await Promise.all([
      projectPromise,
      findReadyHarnessOrThrow(harnessId),
      parentPromise,
      args.model_id ? harnessModelOptions(harnessId).catch(() => []) : null,
      args.agent_id
        ? projectPromise.then((project) =>
            findPersonaOrThrow(
              args.agent_id as string,
              project?.workingDirs?.[0],
            ),
          )
        : null,
    ]);
    // Enforced after validation resolved the target persona (the named
    // allowlist needs to know WHO is being started) and before anything is
    // created, so a refusal still costs nothing to roll back.
    enforceFlockctlSpawnAcl({
      actor: caller.actor,
      verb: "create",
      targetLayer: "worker",
      targetPersona: persona,
    });
    // Soft validation: the model, its effort and fast mode are refused only
    // when the harness's model list is known and says no.
    const selection = resolveRequestedModelSelection({
      harnessId,
      models,
      modelId: args.model_id,
      effort: args.effort,
      fastMode: args.fast_mode,
    });
    // A chat whose every account has spent its allowance would hold its
    // first message until a reset, possibly hours away, while the caller was
    // told it runs. Refused before anything exists, so the caller picks a
    // harness or model that can run now.
    const allowance = await harnessAllowance(harnessId, selection.modelId);
    if (allowance.state === "spent") {
      throw allowanceSpentError(harnessId, selection.modelId, allowance);
    }
    const executionTarget = selection.modelId
      ? targetFromAgentModelSelection(harnessId, {
          modelProviderId: harnessId,
          modelId: selection.modelId,
          modelName: selection.modelName ?? selection.modelId,
        })
      : normalizeSessionExecutionTarget({ harnessId });
    const requiresStartupName = Boolean(
      project && projectRequiresStartupWorkspaceName(project),
    );
    const startupName = args.startup_name?.trim();
    let workspacePlan = project ? planProjectChatWorkspacesAsIs(project) : null;
    if (requiresStartupName) {
      if (!project || !startupName) {
        throw new CommandError(
          "workspace_name_required",
          `Project "${project?.id}" creates a branch or worktree for each new chat; pass --startup-name <name>.`,
        );
      }
      workspacePlan = await planProjectChatWorkspaces(project, startupName);
    } else if (startupName) {
      throw new CommandError(
        "invalid_args",
        "--startup-name only applies when the selected project's startup mode is branch or worktree.",
      );
    }
    // Even an as-is plan may contain a home-relative or relative project
    // folder. Keep its full attachment set, but resolve the primary cwd
    // through the same path resolver used before workspace planning existed.
    const workingDir = requiresStartupName
      ? (workspacePlan?.workingDir ?? (await resolveSessionCwd(project)))
      : await resolveSessionCwd(project);
    let session: ChatSession;
    try {
      // Past the broker deadline the agent was already told this call failed;
      // do not create a session it cannot see. The workspace plan may already
      // have created a branch/worktree, so the catch below rolls it back.
      if (
        ctx.deadlineMs != null &&
        Date.now() > ctx.deadlineMs - CREATE_DEADLINE_MARGIN_MS
      ) {
        throw new CommandError(
          "timed_out",
          "Validation took too long; no session was created. Retry once.",
        );
      }
      // Effort and fast mode go into creation itself: they are sent in
      // `session/new` with the model, so the first turn already runs on them,
      // and they become the chat's intent, so a model that turns a value down
      // keeps it and shows a notice instead of silently running at something
      // else. The selection was checked above; creation trusts it.
      session = await useChatSessionStore.getState().createSession({
        workingDir,
        projectId: args.project_id,
        executionTarget,
        runSettings: {
          ...(selection.effort !== undefined
            ? { effort: selection.effort }
            : {}),
          ...(selection.fastMode !== undefined
            ? { fast: selection.fastMode }
            : {}),
        },
        personaId: persona?.id,
        workspaceAttachments: workspacePlan?.workspaceAttachments,
        deferProviderSetup: false,
      });
    } catch (error) {
      await rollbackProjectChatWorkspacePlan(workspacePlan);
      throw error;
    }
    if (parentSessionId) {
      const { bindSessionScratch } = await import(
        "@/features/conductor/sessionScratch"
      );
      await bindSessionScratch(session.id, parentSessionId);
    }
    let computerUseEnabled: boolean | undefined;
    if (args.computer_use) {
      const [{ setComputerUse }, { notifyComputerUseChanged }] =
        await Promise.all([
          import("@/shared/api/acpApi"),
          import("@/features/chat/hooks/useComputerUse"),
        ]);
      const state = await setComputerUse(session.id, true);
      computerUseEnabled = state.enabled;
      notifyComputerUseChanged(session.id, state.enabled);
    }
    registerFlockctlChildNode({
      parentSessionId,
      sessionId: session.id,
      role: "worker",
      harnessId,
      displayName: session.title,
      projectId: args.project_id,
      modelId: selection.modelId,
      effort: selection.effort,
      fast: selection.fastMode,
      personaId: persona?.id,
      task: args.prompt.slice(0, 200),
    });
    const accepted = acceptFirstSend(
      session.id,
      createDeferredQueuedMessagePayload({
        text: args.prompt,
        persona: persona
          ? { kind: "persona", id: persona.id, name: persona.displayName }
          : { kind: "inherit" },
        sendOptions: sendOptionsForCall(ctx, {
          senderLabel: args.from,
        }),
      }),
      { project, queueReady: true },
    );
    if (!accepted.accepted) {
      throw new CommandError(
        "queue_full",
        "The new session could not accept its first message.",
      );
    }
    if (parentSessionId) scheduleChildCleanup(session.id);
    return {
      session_id: session.id,
      title: session.title,
      harness_id: harnessId,
      model_id: selection.modelId ?? null,
      effort: selection.effort ?? null,
      fast_mode: selection.fastMode ?? null,
      ...(computerUseEnabled !== undefined
        ? { computer_use: computerUseEnabled }
        : {}),
      parent_session_id: parentSessionId ?? null,
      send_status: "dispatched" as const,
      ...(selection.deprecated ? { deprecated: selection.deprecated } : {}),
    };
  },
});
