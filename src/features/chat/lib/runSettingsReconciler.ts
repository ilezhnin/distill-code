import {
  acpApplySessionRunSettings,
  type AcpSessionRunSettingsWrite,
} from "@/shared/api/acp";
import type {
  AcpFastModeConfigSnapshot,
  AcpReasoningEffortConfigSnapshot,
  AcpRunSettingsSubstitution,
  AcpSessionConfigSnapshots,
  AcpSpeedTier,
} from "@/shared/api/acpSessionConfigSnapshots";
import type { AcpRunSettingsPlanner } from "@/shared/api/acpSessionRegistry";
import { sameModelIdentity } from "@/shared/lib/foldedModelId";
import { useChatSessionStore } from "../stores/chatSessionStore";
import { hostSelectionFromExecutionTarget } from "./hostExecutionTarget";
import {
  sameSessionExecutionTarget,
  type SessionExecutionTarget,
} from "./sessionExecutionTarget";
import {
  normalizeSessionRunSettings,
  sameSessionRunSettings,
  sameSessionRunSettingsNotice,
  type SessionRunSettings,
  type SessionRunSettingsNotice,
} from "./sessionRunSettings";

/**
 * Put the operator's run-settings intent back on the model the session is
 * actually on, after every model apply, session load and `config_option_update`.
 *
 * This is mandatory, not defensive. No bridge preserves the operator's choice
 * across a model change: Claude LOSES effort entirely once a session passes
 * through a model without one, codex silently clamps to the target model's
 * default, and grok keeps effort per model. Flock re-applying intent is the
 * only thing that makes a chosen effort survive a trip through Haiku.
 *
 * The two rules that make it safe to run on every snapshot:
 *
 * - a value the current model does not advertise is NEVER written. Writing an
 *   absent fast option answers `Unknown config option: fast`, and an
 *   unsupported effort errors on claude and codex. The intent is kept and a
 *   notice explains what is running instead.
 * - it is idempotent. grok DOES emit a `config_option_update` for a
 *   client-initiated set while claude and codex do not, so the same reconcile
 *   runs twice on grok and once elsewhere; the registry skips a value it has
 *   already written for the current model, so the second pass writes nothing.
 */
export interface RunSettingsMenus {
  /** The effort menu the current model advertises, or null when it has none. */
  reasoningEffort?: AcpReasoningEffortConfigSnapshot | null;
  /** The fast toggle the current model advertises, or null when it has none. */
  fastMode?: AcpFastModeConfigSnapshot | null;
}

export interface RunSettingsPlan {
  write: AcpSessionRunSettingsWrite;
  notice: SessionRunSettingsNotice | null;
}

export interface RunSettingsPlanInput {
  desired?: SessionRunSettings;
  previousNotice?: SessionRunSettingsNotice | null;
  /** An explicit speed choice applies once, to the menu the operator saw. */
  speed?: AcpSpeedTier;
  menus: RunSettingsMenus;
  /** How the picker names the current model, for the notice copy. */
  modelName?: string | null;
  /** What the host reported the bridge would not do, if anything. */
  substitutions?: AcpRunSettingsSubstitution[];
}

const FAST_WIRE_VALUES = { on: "on", off: "off" } as const;

function fastWord(enabled: boolean): string {
  return enabled ? FAST_WIRE_VALUES.on : FAST_WIRE_VALUES.off;
}

/**
 * Decide what to write and what to say, from the intent and the menus the
 * current model advertises. Pure: the caller owns the store and the wire.
 */
export function planSessionRunSettings(
  input: RunSettingsPlanInput,
): RunSettingsPlan {
  const modelName = input.modelName?.trim() || "";
  const write: AcpSessionRunSettingsWrite = {};
  let effortNotice: SessionRunSettingsNotice | null = null;
  let fastNotice: SessionRunSettingsNotice | null = null;

  const wantedEffort = input.desired?.effort;
  if (wantedEffort) {
    const menu = input.menus.reasoningEffort;
    if (!menu) {
      // No effort control at all on this model (Haiku). Not the same as "the
      // menu has not arrived yet" — the session's config is cleared on every
      // model change and refilled from what the bridge answers.
      effortNotice = {
        kind: "effort",
        wanted: wantedEffort,
        actual: null,
        modelName,
      };
    } else if (!menu.options.some((option) => option.id === wantedEffort)) {
      effortNotice = {
        kind: "effort",
        wanted: wantedEffort,
        actual: menu.currentValue,
        modelName,
      };
    } else if (menu.currentValue !== wantedEffort) {
      write.effort = { configId: menu.configId, value: wantedEffort };
    }
  }

  const wantedFast = input.desired?.fast;
  const toggle = input.menus.fastMode;
  // A resumed chat's old boolean only says it had acceleration. Its
  // acknowledged tier (or a refusal to restore that tier) is more precise.
  // An explicit new choice always wins, including Standard.
  const automatic = !input.speed && wantedFast !== false;
  const restored = automatic && toggle?.speed?.currentValue === "ultrafast";
  const previous = input.previousNotice;
  const refused =
    automatic &&
    !restored &&
    input.substitutions?.find(
      (s) =>
        s.role === "fast" &&
        s.requested === "ultrafast" &&
        s.applied !== "ultrafast",
    );
  if (refused) {
    fastNotice = {
      kind: "fast",
      wanted: "ultrafast",
      actual: refused.applied,
      modelName,
    };
  } else if (
    automatic &&
    !restored &&
    previous?.kind === "fast" &&
    previous.wanted === "ultrafast" &&
    previous.modelName === modelName
  ) {
    // Passive checks before a send lack the original substitution. They
    // cannot clear it or reinterpret the saved boolean as a new Fast request.
    fastNotice = previous;
  } else if (!restored && (wantedFast !== undefined || input.speed)) {
    const speed = input.speed ?? (wantedFast ? "fast" : "off");
    if (toggle?.speed?.options.includes(speed)) {
      if (toggle.speed.currentValue !== speed) {
        write.fast = {
          configId: toggle.configId,
          kind: "select",
          value: speed,
          ...(input.speed ? { explicit: true } : {}),
        };
      }
    } else if (!toggle || toggle.speed || input.speed) {
      // Wanting fast off on a model that has no fast mode is already true, so
      // only an unhonoured "on" is worth a notice.
      if (speed !== "off") {
        fastNotice = {
          kind: "fast",
          wanted: speed === "ultrafast" ? speed : fastWord(true),
          actual: null,
          modelName,
        };
      }
    } else if (wantedFast !== undefined && toggle.enabled !== wantedFast) {
      write.fast = {
        configId: toggle.configId,
        value: wantedFast,
        kind: toggle.kind,
      };
    }
  }

  return {
    write,
    notice:
      hostNotice(input, "effort", modelName) ??
      effortNotice ??
      hostNotice(input, "fast", modelName) ??
      fastNotice,
  };
}

/**
 * A downgrade the host watched happen, which the renderer could not have
 * inferred: codex clamping an effort to the model's default answers Ok, and
 * Claude answering a model change by dropping effort to "default" answers Ok
 * too. Only a substitution that names the value the operator asked for counts —
 * the host keeps standing substitutions across unrelated writes, and an entry
 * about someone else's request is not this chat's notice.
 */
function hostNotice(
  input: RunSettingsPlanInput,
  kind: "effort" | "fast",
  modelName: string,
): SessionRunSettingsNotice | null {
  const wanted =
    kind === "effort"
      ? input.desired?.effort
      : input.desired?.fast !== undefined
        ? fastWord(input.desired.fast)
        : undefined;
  if (!wanted) {
    return null;
  }
  const entry = input.substitutions?.find(
    (substitution) =>
      substitution.role === kind && substitution.requested === wanted,
  );
  if (!entry || entry.applied === wanted) {
    return null;
  }
  // Fast off on a model with no fast mode is exactly what was asked for.
  if (kind === "fast" && wanted === FAST_WIRE_VALUES.off && !entry.applied) {
    return null;
  }
  return { kind, wanted, actual: entry.applied, modelName };
}

/**
 * The menus a presented snapshot states, or null when it names no model and so
 * says nothing about them. A full answer always carries the model option, and
 * within one an absent effort or fast option means the model has no such
 * control — never "unknown".
 */
export function runSettingsMenusFromSnapshots(
  snapshots: AcpSessionConfigSnapshots | undefined,
): RunSettingsMenus | null {
  if (!snapshots?.model) {
    return null;
  }
  return {
    reasoningEffort: snapshots.reasoningEffort ?? null,
    fastMode: snapshots.fastMode ?? null,
  };
}

/**
 * The planner a selection hands to the registry so effort and fast are written
 * inside the model apply's own mutation. It reads the intent at the moment the
 * model has landed, and the menus from that model's answer — the store still
 * describes the model being left, or nothing at all, at that point.
 */
export function runSettingsPlannerForSession(
  sessionId: string,
  isCurrent: () => boolean = () => true,
): AcpRunSettingsPlanner {
  return (snapshots) => {
    if (!isCurrent()) {
      return undefined;
    }
    const session = useChatSessionStore.getState().getSession(sessionId);
    if (!session?.desiredRunSettings) {
      return undefined;
    }
    return planSessionRunSettings({
      desired: session.desiredRunSettings,
      previousNotice:
        !snapshots?.model ||
        sameModelIdentity(
          snapshots.model.modelId,
          session.executionTarget?.modelId,
        )
          ? session.runSettingsNotice
          : null,
      menus: runSettingsMenusFromSnapshots(snapshots) ?? {
        reasoningEffort: session.reasoningEffort ?? null,
        fastMode: session.fastMode ?? null,
      },
      modelName: session.executionTarget?.modelName,
      substitutions: snapshots?.substitutions,
    }).write;
  };
}

export interface ReconcileSessionRunSettingsInput {
  sessionId: string;
  speed?: AcpSpeedTier;
  /** What the host said it could not do, from the snapshot that triggered this. */
  substitutions?: AcpRunSettingsSubstitution[];
  /** The selection request any writes belong to, so their answers are admitted. */
  requestId?: string;
  /**
   * The intent to reconcile against, for a caller that has just chosen it and
   * must not race its own store write.
   */
  desired?: SessionRunSettings;
  /**
   * The menus to reconcile against, for a caller that has already patched the
   * session optimistically — a control that paints the chosen value
   * immediately would otherwise read back as "already applied".
   */
  menus?: RunSettingsMenus;
}

export interface RunSettingsReconcileResult extends RunSettingsPlan {
  /** Set when the bridge refused the write; the caller owns the rollback. */
  error?: unknown;
}

/** Both composers send the same live speed choice. Only a boolean can carry
 * over to another model or into session/new. False means the choice failed. */
export async function applySessionSpeed(
  sessionId: string,
  choice: boolean | "ultrafast",
): Promise<boolean> {
  const store = useChatSessionStore.getState();
  const session = store.getSession(sessionId);
  if (!session) return false;
  const current = session.fastMode;
  const speed = current?.speed;
  const tier = choice === "ultrafast" ? choice : choice ? "fast" : "off";
  if (
    (choice === "ultrafast" && (!speed || session.creationState)) ||
    (speed && !speed.options.includes(tier))
  ) {
    return false;
  }
  const desired = normalizeSessionRunSettings({
    ...session.desiredRunSettings,
    fast: choice === "ultrafast" ? undefined : choice,
  });
  // A draft or a model that has not answered yet takes the intent on create
  // or when the first menu arrives.
  if (!current || session.creationState) {
    store.patchSession(sessionId, { desiredRunSettings: desired });
    return true;
  }
  const alreadyRunning = speed
    ? speed.currentValue === tier
    : current.enabled === choice;
  store.patchSession(sessionId, {
    desiredRunSettings: desired,
    ...(alreadyRunning && session.runSettingsNotice?.kind === "fast"
      ? { runSettingsNotice: null }
      : {}),
    fastMode: {
      ...current,
      enabled: tier !== "off",
      ...(speed ? { speed: { ...speed, currentValue: tier } } : {}),
    },
  });
  if (alreadyRunning) return true;
  const result = await reconcileSessionRunSettings({
    sessionId,
    desired,
    speed: speed ? tier : undefined,
    menus: {
      reasoningEffort: session.reasoningEffort ?? null,
      fastMode: current,
    },
  });
  if (!result.error) return true;
  const live = useChatSessionStore.getState().getSession(sessionId);
  if (
    !live ||
    !sameSessionExecutionTarget(
      live.executionTarget,
      session.executionTarget,
    ) ||
    !sameSessionRunSettings(live.desiredRunSettings, desired)
  ) {
    return true;
  }
  if (
    speed
      ? live.fastMode?.speed?.currentValue === tier
      : live.fastMode?.enabled === choice
  ) {
    store.patchSession(sessionId, {
      fastMode: current,
      desiredRunSettings: session.desiredRunSettings,
      runSettingsNotice: session.runSettingsNotice ?? null,
    });
  }
  return false;
}

/**
 * Reconcile one session: store the notice, and write back anything the current
 * model both offers and is not already running at.
 *
 * Unless the caller overrides them, the menus come from the SESSION and not
 * from the snapshot that triggered the call. The coordinator has already
 * decided which snapshots are current and which are stale leftovers of a
 * superseded transition, and committed only the former; reading the store
 * means this never acts on a snapshot the coordinator dropped.
 */
export async function reconcileSessionRunSettings(
  input: ReconcileSessionRunSettingsInput,
): Promise<RunSettingsReconcileResult> {
  const store = useChatSessionStore.getState();
  const session = store.getSession(input.sessionId);
  if (!session) {
    return { write: {}, notice: null };
  }

  const desired = input.desired ?? session.desiredRunSettings;
  const plan = planSessionRunSettings({
    desired,
    speed: input.speed,
    previousNotice: session.runSettingsNotice,
    menus: input.menus ?? {
      reasoningEffort: session.reasoningEffort ?? null,
      fastMode: session.fastMode ?? null,
    },
    modelName: session.executionTarget?.modelName,
    substitutions: input.substitutions,
  });

  if (!sameSessionRunSettingsNotice(session.runSettingsNotice, plan.notice)) {
    store.patchSession(input.sessionId, { runSettingsNotice: plan.notice });
  }

  if (!plan.write.effort && !plan.write.fast) {
    return plan;
  }

  const targetAtRequest = session.executionTarget;
  const { providerId, modelId } =
    hostSelectionFromExecutionTarget(targetAtRequest);
  try {
    const answer = await acpApplySessionRunSettings(
      input.sessionId,
      plan.write,
      {
        ...(providerId ? { providerId } : {}),
        ...(modelId ? { modelId } : {}),
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
    );
    commitRunSettingsAnswer(input.sessionId, targetAtRequest, desired, answer);
    if (
      input.speed &&
      plan.write.fast &&
      answer?.fastMode?.speed?.currentValue !== input.speed
    ) {
      return {
        ...plan,
        error: new Error("The bridge did not confirm the requested speed"),
      };
    }
    return plan;
  } catch (error) {
    // A refused run setting is never fatal: the model still runs and the
    // chat's controls keep working. Attaching a chat must never fail because a
    // bridge would not take an effort, so the error is reported, not thrown.
    console.error("Failed to apply session run settings:", error);
    return { ...plan, error };
  }
}

/**
 * Store what the bridge answered to this reconcile's own write.
 *
 * The snapshot fan-out drops an effort answer whose value differs from the
 * session's current one as a stale leftover — which is exactly what a re-apply
 * looks like: the session reads "default" after a trip through Haiku, and the
 * answer reads "xhigh". Without this the bridge would run at xhigh while the
 * control kept saying "default". The answer is only taken while the session is
 * still on the model it was written for and the operator has not chosen again.
 */
function commitRunSettingsAnswer(
  sessionId: string,
  targetAtRequest: SessionExecutionTarget | undefined,
  desiredAtRequest: SessionRunSettings | undefined,
  answer: AcpSessionConfigSnapshots | undefined,
): void {
  const menus = runSettingsMenusFromSnapshots(answer);
  if (!menus || !answer?.model) {
    return;
  }
  const store = useChatSessionStore.getState();
  const live = store.getSession(sessionId);
  if (
    !live ||
    !sameSessionExecutionTarget(live.executionTarget, targetAtRequest) ||
    (live.executionTarget?.modelId !== undefined &&
      !sameModelIdentity(live.executionTarget.modelId, answer.model.modelId)) ||
    !sameSessionRunSettings(live.desiredRunSettings, desiredAtRequest)
  ) {
    return;
  }
  store.patchSession(sessionId, {
    reasoningEffort: menus.reasoningEffort ?? undefined,
    fastMode: menus.fastMode ?? undefined,
  });
}
