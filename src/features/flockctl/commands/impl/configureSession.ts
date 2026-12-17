import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS, sessionTokenField } from "../helpers";
import { CommandError, defineCommand } from "../types";

const configureSessionSchema = z
  .object({
    session_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .describe(
        "Session id to configure (your own session or any descendant started under your subtree).",
      ),
    computer_use: z
      .enum(["on", "off"])
      .optional()
      .describe(
        "Turn Flock computer use on or off for this chat (applies from its next turn).",
      ),
    model_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe(
        "Model id to switch this chat to (from `flockctl info models`).",
      ),
    effort: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .optional()
      .describe(
        "Reasoning effort to apply (e.g. 'high', 'xhigh', 'persistent' on Codex models that advertise it, or 'ultracode' on Claude Code).",
      ),
    fast_mode: z
      .enum(["on", "off"])
      .optional()
      .describe(
        "Turn fast mode on or off (for models that support fast mode).",
      ),
    session_token: sessionTokenField(
      "the target session or an ancestor in its tree",
    ),
  })
  .strict();

export const configureSessionCommand = defineCommand({
  effect: "update",
  visibility: "immediate",
  destructive: false,
  summary: "Configure computer use, model, effort, or fast mode on a session",
  description:
    "Update runtime settings on your own session or any descendant started " +
    "under your subtree (e.g. an orchestrator enabling computer use or setting " +
    "effort on a child worker). Refused for parents, siblings, or unrelated " +
    "chats: send them a request via `flockctl session send` instead.",
  helpFooter: `Examples:
  flockctl session configure --session-id <child-id> --computer-use on --session-token <token>
  flockctl session configure --session-id <id> --effort high --fast-mode off --session-token <token>`,
  schema: configureSessionSchema,
  execute: async (args, ctx) => {
    if (
      args.computer_use === undefined &&
      args.model_id === undefined &&
      args.effort === undefined &&
      args.fast_mode === undefined
    ) {
      throw new CommandError(
        "invalid_args",
        "Pass at least one setting to change: --computer-use, --model-id, --effort, or --fast-mode.",
      );
    }
    const [
      { assertFlockctlCanControlSession },
      { loadSessionForFlockctl, requireSession },
      { harnessModelOptions, resolveRequestedModelSelection },
      { DEFAULT_HARNESS_ID },
      { useChatSessionStore },
      { targetFromAgentModelSelection },
      { reconcileSessionRunSettings },
      { ULTRACODE_OPTION_ID },
      { setComputerUse },
      { notifyComputerUseChanged },
    ] = await Promise.all([
      import("../runtime/spawnGate"),
      import("../runtime/sessions"),
      import("../runtime/providers"),
      import("@/features/providers/curatedProviders"),
      import("@/features/chat/stores/chatSessionStore"),
      import("@/features/chat/lib/sessionExecutionTarget"),
      import("@/features/chat/lib/runSettingsReconciler"),
      import("@/features/chat/lib/effectiveReasoningEffort"),
      import("@/shared/api/acpApi"),
      import("@/features/chat/hooks/useComputerUse"),
    ]);

    await assertFlockctlCanControlSession({
      ctx,
      sessionToken: args.session_token,
      targetSessionId: args.session_id,
      actionDescription: "configure",
    });

    await loadSessionForFlockctl(args.session_id);
    const session = requireSession(args.session_id);
    const harnessId = session.executionTarget?.harnessId ?? DEFAULT_HARNESS_ID;

    let computerUseResult: boolean | undefined;
    if (args.computer_use !== undefined) {
      const enabled = args.computer_use === "on";
      try {
        const state = await setComputerUse(args.session_id, enabled);
        computerUseResult = state.enabled;
        notifyComputerUseChanged(args.session_id, state.enabled);
      } catch (error) {
        throw new CommandError(
          "computer_use_failed",
          `Failed to set computer use to ${args.computer_use}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const wantsUltracode =
      args.effort?.trim().toLowerCase() === ULTRACODE_OPTION_ID;
    const effectiveModelId =
      args.model_id ?? session.executionTarget?.modelId ?? undefined;
    const requestedEffort = wantsUltracode ? undefined : args.effort;
    const requestedFast =
      args.fast_mode !== undefined ? args.fast_mode === "on" : undefined;

    if (wantsUltracode && harnessId !== "claude-acp") {
      throw new CommandError(
        "effort_not_available",
        `Ultracode is only supported on claude-acp sessions (this session runs on ${harnessId}).`,
      );
    }

    let resolvedModelId = effectiveModelId ?? null;
    let resolvedEffort = session.desiredRunSettings?.effort ?? null;
    let resolvedFast = session.desiredRunSettings?.fast ?? null;

    if (
      args.model_id !== undefined ||
      requestedEffort !== undefined ||
      requestedFast !== undefined ||
      wantsUltracode
    ) {
      const models = await harnessModelOptions(harnessId).catch(() => []);
      const selection = effectiveModelId
        ? resolveRequestedModelSelection({
            harnessId,
            models,
            modelId: effectiveModelId,
            effort: requestedEffort,
            fastMode: requestedFast,
          })
        : {
            modelId: undefined,
            modelName: undefined,
            effort: requestedEffort,
            fastMode: requestedFast,
          };

      const nextDesired = {
        ...session.desiredRunSettings,
        ...(selection.effort !== undefined ? { effort: selection.effort } : {}),
        ...(selection.fastMode !== undefined
          ? { fast: selection.fastMode }
          : {}),
      };

      const patch: Partial<typeof session> = {
        desiredRunSettings: nextDesired,
      };
      if (args.model_id !== undefined && selection.modelId) {
        patch.executionTarget = targetFromAgentModelSelection(harnessId, {
          modelProviderId: harnessId,
          modelId: selection.modelId,
          modelName: selection.modelName ?? selection.modelId,
        });
      }
      if (wantsUltracode) {
        patch.ultracodeArmed = true;
      } else if (requestedEffort !== undefined && session.ultracodeArmed) {
        patch.ultracodeArmed = undefined;
      }

      useChatSessionStore.getState().patchSession(args.session_id, patch);
      await reconcileSessionRunSettings({
        sessionId: args.session_id,
        desired: nextDesired,
      });

      resolvedModelId = selection.modelId ?? resolvedModelId;
      resolvedEffort = wantsUltracode
        ? ULTRACODE_OPTION_ID
        : (nextDesired.effort ?? null);
      resolvedFast = nextDesired.fast ?? null;
    }

    return {
      session_id: args.session_id,
      harness_id: harnessId,
      model_id: resolvedModelId,
      effort: resolvedEffort,
      fast_mode: resolvedFast,
      ...(computerUseResult !== undefined
        ? { computer_use: computerUseResult }
        : {}),
    };
  },
});
