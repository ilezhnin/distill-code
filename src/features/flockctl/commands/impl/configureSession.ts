import { z } from "zod/v4";

import type { SessionExecutionTarget } from "@/features/chat/lib/sessionExecutionTarget";
import type { SessionRunSettings } from "@/features/chat/lib/sessionRunSettings";
import type { ChatSession } from "@/features/chat/stores/chatSessionStore";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { CommandError, defineCommand, errorText } from "../types";

/**
 * What the host answers a model change it cannot make during a turn
 * (`reopen_on_model` and `move_session_to_account`). Both come back as plain
 * `Invalid params`, so only the words tell them from a refused model.
 */
const HOST_TURN_RUNNING =
  /model cannot change while a turn is running|active turn before switching accounts/i;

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
  })
  .strict();

/** Loads what a model switch needs, so the switch itself starts at once. */
async function loadModelSwitch() {
  const [
    { useChatSessionStore },
    {
      getSessionDispatchTarget,
      getSessionTargetState,
      transitionSessionTarget,
    },
    {
      beginModelSelectionIntent,
      clearCurrentModelSelectionIntent,
      createModelSelectionRequestId,
    },
    { sameSessionExecutionTarget },
    { sameSessionRunSettings },
    { formatAcpErrorMessage },
  ] = await Promise.all([
    import("@/features/chat/stores/chatSessionStore"),
    import("@/features/chat/lib/sessionTargetCoordinator"),
    import("@/features/chat/model-selection/modelSelectionIntent"),
    import("@/features/chat/lib/sessionExecutionTarget"),
    import("@/features/chat/lib/sessionRunSettings"),
    import("@/shared/api/acpErrors"),
  ]);

  /**
   * Moves the session to `target` the way the model picker does, and puts the
   * chat back as `session` describes it when the switch fails. Call it right
   * after checking that no turn holds the session, with nothing awaited in
   * between: the transition would wait for that turn to end.
   */
  return async function switchSessionModel({
    session,
    target,
    workingDir,
    runSettings,
    armUltracode,
  }: {
    session: ChatSession;
    target: SessionExecutionTarget;
    workingDir: string;
    runSettings: SessionRunSettings | undefined;
    armUltracode: boolean;
  }): Promise<void> {
    const store = useChatSessionStore.getState();
    const liveSession = () => store.getSession(session.id);
    const requestId = createModelSelectionRequestId();

    // Recorded first: the transition writes effort and fast mode right after
    // the model, from the chat's intent.
    store.patchSession(session.id, { desiredRunSettings: runSettings });
    beginModelSelectionIntent(session.id, {
      requestId,
      target,
      previousTarget: session.executionTarget,
    });
    // Leaving a model disarms Ultracode, so it is armed on the new one.
    if (armUltracode) {
      store.patchSession(session.id, { ultracodeArmed: true });
    }

    let applied = false;
    let error: unknown;
    try {
      const outcome = await transitionSessionTarget({
        sessionId: session.id,
        target,
        workingDir,
        origin: "flockctl",
        requestId,
      });
      applied = outcome.applied;
    } catch (cause) {
      error = cause;
    }

    const isOnTarget = () =>
      sameSessionExecutionTarget(liveSession()?.executionTarget, target);
    // A message sent meanwhile prepares the session itself, on this same
    // target, and then its result decides. Clearing the selection under it
    // would supersede it and park the message, and a target put back under
    // its lease would not stay, so both wait until it is done.
    while (!applied && isOnTarget()) {
      const state = getSessionTargetState(session.id);
      applied =
        state.status === "settled" &&
        sameSessionExecutionTarget(state.committed, target);
      if (state.status === "failed") error = state.error;
      if (
        applied ||
        (state.status !== "transitioning" &&
          getSessionDispatchTarget(session.id) === undefined)
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }

    const owned = clearCurrentModelSelectionIntent(session.id, requestId);
    if (applied) return;

    let reason = "a newer model selection replaced it.";
    if (error !== undefined) {
      reason = formatAcpErrorMessage(error, errorText(error));
    } else if (!liveSession()) {
      reason = "the session is no longer open.";
    } else if (isOnTarget()) {
      reason = "another change to the session interrupted it.";
    }
    // A target chosen since then stands, whoever chose it.
    if (owned && isOnTarget()) {
      store.replaceSessionExecutionTarget(session.id, session.executionTarget);
      // Changing the target cleared what described the model it left.
      store.patchSession(session.id, {
        reasoningEffort: session.reasoningEffort,
        fastMode: session.fastMode,
        nativeAgent: session.nativeAgent,
        runSettingsNotice: session.runSettingsNotice,
        ultracodeArmed: session.ultracodeArmed,
      });
    }
    // An effort or speed chosen in the app meanwhile stands as well.
    if (
      sameSessionRunSettings(liveSession()?.desiredRunSettings, runSettings)
    ) {
      store.patchSession(session.id, {
        desiredRunSettings: session.desiredRunSettings,
      });
    }
    throw new CommandError(
      HOST_TURN_RUNNING.test(reason)
        ? "target_session_running"
        : "model_switch_failed",
      `Session "${session.id}" was not switched to "${target.modelId}": ${reason}`,
    );
  };
}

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
  // A model that reopens the session has up to 60s to answer
  // (`SESSION_MUTATION_TIMEOUT_MS`), and its refusal must still reach the
  // caller.
  bridgeTimeoutMs: 90_000,
  schema: configureSessionSchema,
  execute: async (args, ctx) => {
    if (args.computer_use === "on" && ctx.principal?.kind !== "operator") {
      throw new CommandError(
        "session_not_allowed",
        "Only the operator can enable computer use.",
      );
    }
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
      { loadSessionForFlockctl, refuseRunningTarget, requireSession },
      {
        harnessModelRows,
        modelEntryFromOption,
        resolveRequestedModelSelection,
      },
      { refusePastDeadline },
      { findProjectOrThrow },
      { DEFAULT_HARNESS_ID },
      { useChatSessionStore },
      { useChatStore },
      { listedModelId },
      { targetFromAgentModelSelection },
      { getSessionDispatchTarget },
      { hasLocalSessionPrompt },
      { reconcileSessionRunSettings },
      { normalizeSessionRunSettings },
      { ULTRACODE_OPTION_ID },
      { resolveSessionCwd },
      { baseModelId, sameModelIdentity },
      { setComputerUse },
      { notifyComputerUseChanged },
    ] = await Promise.all([
      import("../runtime/spawnGate"),
      import("../runtime/sessions"),
      import("../runtime/providers"),
      import("../runtime/deadline"),
      import("../runtime/projects"),
      import("@/features/providers/curatedProviders"),
      import("@/features/chat/stores/chatSessionStore"),
      import("@/features/chat/stores/chatStore"),
      import("@/features/chat/lib/modelAliases"),
      import("@/features/chat/lib/sessionExecutionTarget"),
      import("@/features/chat/lib/sessionTargetCoordinator"),
      import("@/features/chat/lib/sessionPromptOwnership"),
      import("@/features/chat/lib/runSettingsReconciler"),
      import("@/features/chat/lib/sessionRunSettings"),
      import("@/features/chat/lib/effectiveReasoningEffort"),
      import("@/features/projects/lib/sessionCwdSelection"),
      import("@/shared/lib/foldedModelId"),
      import("@/shared/api/acpApi"),
      import("@/features/chat/hooks/useComputerUse"),
    ]);

    await assertFlockctlCanControlSession({
      ctx,
      targetSessionId: args.session_id,
      actionDescription: "configure",
    });

    await loadSessionForFlockctl(args.session_id);
    const session = requireSession(args.session_id);
    const harnessId = session.executionTarget?.harnessId ?? DEFAULT_HARNESS_ID;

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

    // Everything that can refuse the call comes before the first change.
    const changesRunState =
      args.model_id !== undefined ||
      requestedEffort !== undefined ||
      requestedFast !== undefined ||
      wantsUltracode;
    const rows = changesRunState
      ? await harnessModelRows(harnessId).catch(() => [])
      : [];
    const models = rows.map(modelEntryFromOption);
    // Checked against every id the harness lists, then read as the row that
    // stands for it: "opus[1m]" is the Opus release `info models` shows.
    const named = resolveRequestedModelSelection({
      harnessId,
      models,
      modelId: effectiveModelId,
    });
    const selection = named.modelId
      ? resolveRequestedModelSelection({
          harnessId,
          models,
          modelId: listedModelId(rows, named.modelId),
          effort: requestedEffort ?? named.effort,
          fastMode: requestedFast,
        })
      : {
          modelId: undefined,
          modelName: undefined,
          effort: requestedEffort,
          fastMode: requestedFast,
        };
    const switchTarget =
      args.model_id !== undefined &&
      selection.modelId &&
      !sameModelIdentity(
        listedModelId(rows, baseModelId(session.executionTarget?.modelId)),
        selection.modelId,
      )
        ? targetFromAgentModelSelection(harnessId, {
            modelProviderId: harnessId,
            modelId: selection.modelId,
            modelName: selection.modelName ?? selection.modelId,
          })
        : null;
    const row = rows.find((candidate) => candidate.id === selection.modelId);

    // A turn sent from this window holds the session's target and its ACP
    // queue until it ends, and a compaction holds that queue too. Anything
    // that waits for either outlasts a call made from inside the turn.
    const isHeldByTurn = () =>
      getSessionDispatchTarget(args.session_id) !== undefined ||
      hasLocalSessionPrompt(args.session_id) ||
      useChatStore.getState().getSessionRuntime(args.session_id).chatState ===
        "compacting";
    const refuseSwitchDuringTurn = () => {
      if (!switchTarget) return;
      // The host reopens the session on such a model or moves it to another
      // account, and does neither during a turn, whoever started it.
      if (row?.opensOnModel === true || row?.accountId != null) {
        refuseRunningTarget(args.session_id, "switch the model of");
      }
      if (isHeldByTurn()) {
        throw new CommandError(
          "target_session_running",
          `Refusing to switch the model of session "${args.session_id}" while its turn or compaction is running; run this again once that has finished, or ask the user to pick the model in the app.`,
        );
      }
    };

    let workingDir = "";
    if (switchTarget) {
      // The folder the chat's next message would prepare it in.
      const path =
        useChatSessionStore.getState().activeWorkspaceBySession[args.session_id]
          ?.path ?? session.workingDir;
      workingDir = await resolveSessionCwd(
        !path && session.projectId
          ? await findProjectOrThrow(session.projectId)
          : null,
        path,
      );
    }
    const switchSessionModel = switchTarget ? await loadModelSwitch() : null;
    await assertFlockctlCanControlSession({
      ctx,
      targetSessionId: args.session_id,
      actionDescription: "configure",
    });
    refuseSwitchDuringTurn();
    refusePastDeadline(ctx, "the session was not changed");

    let computerUseResult: boolean | undefined;
    if (args.computer_use !== undefined) {
      const enabled = args.computer_use === "on";
      try {
        const state = ctx.requestId
          ? {
              enabled: await (
                await import("@tauri-apps/api/core")
              ).invoke<boolean>("flockctl_set_computer_use", {
                requestId: ctx.requestId,
                sessionId: args.session_id,
                enabled,
              }),
            }
          : await setComputerUse(args.session_id, enabled);
        computerUseResult = state.enabled;
        notifyComputerUseChanged(args.session_id, state.enabled);
      } catch (error) {
        throw new CommandError(
          "computer_use_failed",
          `Failed to set computer use to ${args.computer_use}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await ctx.recheck?.();
      refuseSwitchDuringTurn();
    }

    const before = requireSession(args.session_id);
    let resolvedEffort = before.desiredRunSettings?.effort ?? null;
    let resolvedFast = before.desiredRunSettings?.fast ?? null;

    if (changesRunState) {
      const nextDesired = normalizeSessionRunSettings({
        ...before.desiredRunSettings,
        ...(selection.effort !== undefined ? { effort: selection.effort } : {}),
        ...(selection.fastMode !== undefined
          ? { fast: selection.fastMode }
          : {}),
      });

      if (switchTarget && switchSessionModel) {
        await switchSessionModel({
          session: before,
          target: switchTarget,
          workingDir,
          runSettings: nextDesired,
          armUltracode: wantsUltracode,
        });
      } else {
        useChatSessionStore.getState().patchSession(args.session_id, {
          desiredRunSettings: nextDesired,
          ...(wantsUltracode
            ? { ultracodeArmed: true }
            : requestedEffort !== undefined && before.ultracodeArmed
              ? { ultracodeArmed: undefined }
              : {}),
        });
        const heldByTurn = isHeldByTurn();
        const reconciled = reconcileSessionRunSettings({
          sessionId: args.session_id,
          desired: nextDesired,
        });
        // Recorded and queued either way; during a turn it lands at its end.
        if (!heldByTurn) await reconciled;
      }

      resolvedEffort = wantsUltracode
        ? ULTRACODE_OPTION_ID
        : (nextDesired?.effort ?? null);
      resolvedFast = nextDesired?.fast ?? null;
    }

    return {
      session_id: args.session_id,
      harness_id: harnessId,
      model_id: selection.modelId ?? null,
      effort: resolvedEffort,
      fast_mode: resolvedFast,
      ...(computerUseResult !== undefined
        ? { computer_use: computerUseResult }
        : {}),
    };
  },
});
