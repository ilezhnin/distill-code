import type { ChatSessionReasoningEffortConfig } from "../stores/chatSessionStore";

export interface EffectiveReasoningEffortInput {
  /** The harness owning this config; option ids are not provider identities. */
  harnessId: string | undefined;
  /** Session-advertised reasoning config and its ACP change channel. */
  sessionReasoningEffort?: {
    config?: ChatSessionReasoningEffortConfig;
    onChange?: (value: string) => void;
    /** Client-held Ultracode arm state (Claude Code sessions only). */
    ultracode?: {
      armed: boolean;
      setArmed: (armed: boolean) => void;
    };
  };
}

export interface EffectivePersistentMode {
  /** The harness's own option value (`"persistent"`). */
  id: string;
  /** Display name reported by the harness (`"Persistent"`). */
  name: string;
  /** Harness description (`"Keep working on long-running tasks"`), when stated. */
  description?: string;
  /** True while the session or draft is running in Persistent mode. */
  enabled: boolean;
}

export interface EffectiveReasoningEffort {
  /** Selectable config powering the reasoning-effort stop track. */
  config: ChatSessionReasoningEffortConfig | undefined;
  /**
   * Separate Persistent-mode toggle when the harness offers `persistent` on its
   * `thought_level` option (Codex GPT-6.3 Astra+). Codex transmits Persistent
   * mode through `reasoning_effort = "persistent"` because standard reasoning
   * effort and Persistent mode are mutually exclusive on the wire, while the
   * Codex App surfaces Persistent as an infinity (`∞`) toggle beside the
   * reasoning slider rather than a stop on `Faster <-> Smarter`.
   */
  persistent?: EffectivePersistentMode;
  /** Applies an effort or Persistent selection over the session config channel. */
  onSelect: (value: string) => void;
}

/**
 * Derives the reasoning-effort control for a composer surface from the one
 * place a harness states it: the session's own `thought_level` config — `effort`
 * on claude, `reasoning_effort` on codex and grok — applied back over the same
 * config channel under the bridge's own id.
 *
 * Nothing else is a source. The model id no longer carries an effort (the host
 * stopped folding one in), so there is no model list to collapse and no model
 * id to re-compose; and grok advertises a real writable `reasoning_effort`, so
 * the static ladder that used to stand in for it would only address a config id
 * grok rejects. With no session config there is no control at all.
 */
export function resolveEffectiveReasoningEffort(
  input: EffectiveReasoningEffortInput,
): EffectiveReasoningEffort {
  const sessionConfig = input.sessionReasoningEffort?.config;
  const persistentOption = sessionConfig?.options.find((option) =>
    isPersistentEffortId(option.id),
  );
  const scaleConfig =
    sessionConfig && persistentOption
      ? {
          ...sessionConfig,
          options: sessionConfig.options.filter(
            (option) => !isPersistentEffortId(option.id),
          ),
        }
      : sessionConfig;
  const ultracode = input.sessionReasoningEffort?.ultracode;
  const ultracodeCapable =
    ultracode != null && supportsUltracode(input.harnessId, scaleConfig);
  const config =
    ultracodeCapable && scaleConfig
      ? {
          ...scaleConfig,
          currentValue: ultracode.armed
            ? ULTRACODE_OPTION_ID
            : scaleConfig.currentValue,
          options: [
            ...scaleConfig.options,
            { id: ULTRACODE_OPTION_ID, name: "Ultracode" },
          ],
        }
      : scaleConfig;
  const persistent: EffectivePersistentMode | undefined =
    persistentOption && sessionConfig
      ? {
          id: persistentOption.id,
          name: persistentOption.name,
          ...(persistentOption.description
            ? { description: persistentOption.description }
            : {}),
          enabled: isPersistentEffortId(sessionConfig.currentValue),
        }
      : undefined;

  const onSelect = (value: string) => {
    const isSelectable =
      Boolean(config?.options.some((option) => option.id === value)) ||
      (persistentOption != null && value === persistentOption.id);
    if (!isSelectable) return;
    if (ultracodeCapable && scaleConfig) {
      if (value === ULTRACODE_OPTION_ID) {
        // Ultracode rides on the model's top real effort; the per-send
        // keyword opt-in (see appendUltracodeKeyword) arms the standing
        // workflow orchestration the SDK couples to it.
        const top = topUltracodeEffortId(scaleConfig);
        if (top && scaleConfig.currentValue !== top) {
          input.sessionReasoningEffort?.onChange?.(top);
        }
        ultracode.setArmed(true);
        return;
      }
      if (ultracode.armed) {
        ultracode.setArmed(false);
      }
    }
    input.sessionReasoningEffort?.onChange?.(value);
  };

  return {
    config,
    ...(persistent ? { persistent } : {}),
    onSelect,
  };
}

/** Codex's mutually exclusive long-running autonomous mode value on `reasoning_effort`. */
export const PERSISTENT_EFFORT_ID = "persistent";

export function isPersistentEffortId(id: string | undefined | null): boolean {
  return id != null && id.trim().toLowerCase() === PERSISTENT_EFFORT_ID;
}

/**
 * Picks the standard reasoning effort to return to when Persistent mode is
 * turned off: the chat's last non-persistent effort first, then the model's
 * advertised default effort, then `"medium"` / `"high"` / the first standard stop.
 */
export function resolvePersistentRestoreEffort(input: {
  options: ReadonlyArray<{ id: string }> | undefined;
  rememberedEffort?: string | null;
  defaultEffort?: string | null;
}): string | undefined {
  const standard = (input.options ?? []).filter(
    (option) =>
      !isPersistentEffortId(option.id) && option.id !== ULTRACODE_OPTION_ID,
  );
  if (standard.length === 0) {
    return undefined;
  }
  const has = (id: string | null | undefined): id is string =>
    Boolean(id) && standard.some((option) => option.id === id);
  if (has(input.rememberedEffort)) {
    return input.rememberedEffort;
  }
  if (has(input.defaultEffort)) {
    return input.defaultEffort;
  }
  if (has("medium")) {
    return "medium";
  }
  if (has("high")) {
    return "high";
  }
  return standard[0]?.id;
}

/**
 * Synthetic top slider stop for Claude Code sessions. Selecting it pins the
 * model's highest real effort level and arms the per-send `ultracode` keyword
 * — the SDK's official per-turn opt-in that upgrades the turn to standing
 * multi-agent workflow orchestration. Flock drives it per turn through the
 * keyword rather than the bridge's session-wide `ultracode` model_config knob.
 */
export const ULTRACODE_OPTION_ID = "ultracode";
export const ULTRACODE_KEYWORD = "ultracode";

/**
 * Stops that sit past the top of an ordinary effort scale and earn the accented
 * treatment on the track. Claude Code's synthetic Ultracode is one; codex's own
 * `ultra` effort value (Astra, Sol, Terra) is the same tier by another name, and
 * looked oddly plain next to it.
 */
const TOP_TIER_EFFORT_IDS: ReadonlySet<string> = new Set([
  ULTRACODE_OPTION_ID,
  "ultra",
  "persistent",
]);

export function isTopTierEffortId(id: string | undefined | null): boolean {
  return id != null && TOP_TIER_EFFORT_IDS.has(id.trim().toLowerCase());
}

/**
 * Only the Claude Code harness qualifies. Other harnesses, including Z.ai's
 * OpenCode bridge, also use "effort" with a "max" option.
 */
export function supportsUltracode(
  harnessId: string | undefined,
  config: ChatSessionReasoningEffortConfig | undefined,
): config is ChatSessionReasoningEffortConfig {
  return (
    harnessId === "claude-acp" &&
    config?.configId === "effort" &&
    config.options.some(
      (option) => option.id === "max" || option.id === "xhigh",
    ) &&
    !config.options.some((option) => option.id === ULTRACODE_OPTION_ID)
  );
}

function topUltracodeEffortId(
  config: ChatSessionReasoningEffortConfig,
): string | null {
  return (
    config.options.find((option) => option.id === "max")?.id ??
    config.options.find((option) => option.id === "xhigh")?.id ??
    null
  );
}

/** Appends the SDK's per-turn ultracode keyword to an outgoing prompt. */
export function appendUltracodeKeyword(text: string): string {
  if (!text.trim()) {
    return text;
  }
  const lines = text.split("\n");
  if (lines[lines.length - 1]?.trim().toLowerCase() === ULTRACODE_KEYWORD) {
    return text;
  }
  return `${text}\n\n${ULTRACODE_KEYWORD}`;
}

/** True when the config offers a real choice worth showing a control for. */
export function hasSelectableReasoningEffort(
  config: ChatSessionReasoningEffortConfig | undefined,
): config is ChatSessionReasoningEffortConfig {
  if (!config?.configId) {
    return false;
  }
  const scaleCount = config.options.filter(
    (option) => !isPersistentEffortId(option.id),
  ).length;
  return scaleCount > 1;
}

export function toSentenceCaseLabel(value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    return "";
  }

  const normalized = /^[a-z0-9_-]+$/.test(trimmed)
    ? trimmed.replace(/[_-]+/g, " ")
    : trimmed;

  if (/[A-Z]{2,}/.test(normalized)) {
    return normalized;
  }

  return normalized.charAt(0).toUpperCase() + normalized.slice(1).toLowerCase();
}

/** Display label for the currently selected effort, sentence-cased. */
export function selectedReasoningEffortLabel(
  config: ChatSessionReasoningEffortConfig,
): string {
  const selected = config.options.find(
    (option) => option.id === config.currentValue,
  );
  return toSentenceCaseLabel(selected?.name ?? config.currentValue);
}
