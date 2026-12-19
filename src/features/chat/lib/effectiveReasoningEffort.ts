import type {
  ChatSessionReasoningEffortConfig,
  ChatSessionReasoningEffortOption,
} from "../stores/chatSessionStore";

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

export interface EffectiveReasoningEffort {
  /** Selectable config powering the reasoning-effort switcher. */
  config: ChatSessionReasoningEffortConfig | undefined;
  /** Applies an effort selection over the session config channel. */
  onSelect: (value: string) => void;
}

/**
 * Derives the reasoning-effort control for a composer surface from the one
 * place a harness states it: the session's own `thought_level` config — `effort`
 * on claude, `reasoning_effort` on codex and grok, `thought_level` on
 * antigravity — applied back over the same config channel under the bridge's
 * own id.
 *
 * All stops stay on one unified scale: standard stops in bridge order followed
 * by top-tier stops (`ultracode`, `ultra`, `persistent`) at the end.
 */
export function resolveEffectiveReasoningEffort(
  input: EffectiveReasoningEffortInput,
): EffectiveReasoningEffort {
  const sessionConfig = input.sessionReasoningEffort?.config;
  const ultracode = input.sessionReasoningEffort?.ultracode;
  const ultracodeCapable =
    ultracode != null && supportsUltracode(input.harnessId, sessionConfig);
  const config =
    ultracodeCapable && sessionConfig
      ? {
          ...sessionConfig,
          currentValue: ultracode.armed
            ? ULTRACODE_OPTION_ID
            : sessionConfig.currentValue,
          options: [
            ...sessionConfig.options,
            { id: ULTRACODE_OPTION_ID, name: "Ultracode" },
          ],
        }
      : sessionConfig;

  const onSelect = (value: string) => {
    const isSelectable = Boolean(
      config?.options.some((option) => option.id === value),
    );
    if (!isSelectable) return;
    if (ultracodeCapable && sessionConfig) {
      if (value === ULTRACODE_OPTION_ID) {
        // Ultracode rides on the model's top real effort; the per-send
        // keyword opt-in (see appendUltracodeKeyword) arms the standing
        // workflow orchestration the SDK couples to it.
        const top = topUltracodeEffortId(sessionConfig);
        if (top && sessionConfig.currentValue !== top) {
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
    onSelect,
  };
}

/** Codex's mutually exclusive long-running autonomous mode value on `reasoning_effort`. */
export const PERSISTENT_EFFORT_ID = "persistent";

export function isPersistentEffortId(id: string | undefined | null): boolean {
  return id != null && id.trim().toLowerCase() === PERSISTENT_EFFORT_ID;
}

/**
 * Synthetic top stop for Claude Code sessions. Selecting it pins the model's
 * highest real effort level and arms the per-send `ultracode` keyword — the
 * SDK's official per-turn opt-in that upgrades the turn to standing multi-agent
 * workflow orchestration.
 */
export const ULTRACODE_OPTION_ID = "ultracode";
export const ULTRACODE_KEYWORD = "ultracode";

/**
 * Stops that sit past the top of an ordinary effort scale and earn the accented
 * treatment at the end of the reasoning menu: Claude Code's synthetic
 * Ultracode, Codex's `ultra`, and Codex's `persistent` (always last).
 */
const TOP_TIER_EFFORT_ORDER = [
  ULTRACODE_OPTION_ID,
  "ultra",
  PERSISTENT_EFFORT_ID,
] as const;

const TOP_TIER_EFFORT_IDS: ReadonlySet<string> = new Set(TOP_TIER_EFFORT_ORDER);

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
  return Boolean(config?.configId && config.options.length > 1);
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

const KNOWN_EFFORT_STOP_IDS: ReadonlySet<string> = new Set([
  "off",
  "none",
  "default",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "ultracode",
  "persistent",
]);

const KNOWN_METER_LEVELS: Readonly<Record<string, 0 | 1 | 2 | 3 | 4>> = {
  off: 0,
  none: 0,
  default: 0,
  minimal: 1,
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 4,
  max: 4,
  ultra: 4,
  ultracode: 4,
  persistent: 4,
};

export interface EffortStop {
  id: string;
  label: string;
  description?: string;
  topTier: boolean;
  isPersistent: boolean;
  meterLevel: 0 | 1 | 2 | 3 | 4;
}

type EffortTranslate = (key: string) => string;

function resolveStopLabel(
  id: string,
  bridgeName: string | undefined,
  t?: EffortTranslate,
): string {
  const normalizedId = id.trim().toLowerCase();
  const trimmedBridgeName = bridgeName?.trim();
  const compactId = normalizedId.replace(/[\s_-]+/g, "");
  const isRedundantBridgeName =
    !trimmedBridgeName ||
    trimmedBridgeName.toLowerCase().replace(/[\s_-]+/g, "") === compactId;

  if (isRedundantBridgeName && t && KNOWN_EFFORT_STOP_IDS.has(normalizedId)) {
    const localized = t(`toolbar.effortStops.${normalizedId}.label`);
    if (
      localized &&
      localized !== `toolbar.effortStops.${normalizedId}.label`
    ) {
      return localized;
    }
  }

  if (trimmedBridgeName) {
    return toSentenceCaseLabel(trimmedBridgeName);
  }
  if (t && KNOWN_EFFORT_STOP_IDS.has(normalizedId)) {
    const localized = t(`toolbar.effortStops.${normalizedId}.label`);
    if (
      localized &&
      localized !== `toolbar.effortStops.${normalizedId}.label`
    ) {
      return localized;
    }
  }
  return toSentenceCaseLabel(id);
}

function resolveStopDescription(
  id: string,
  bridgeDescription: string | undefined,
  t?: EffortTranslate,
): string | undefined {
  const trimmed = bridgeDescription?.trim();
  if (trimmed) {
    return trimmed;
  }
  const normalizedId = id.trim().toLowerCase();
  if (t && KNOWN_EFFORT_STOP_IDS.has(normalizedId)) {
    const localized = t(`toolbar.effortStops.${normalizedId}.description`);
    if (
      localized &&
      localized !== `toolbar.effortStops.${normalizedId}.description`
    ) {
      return localized;
    }
  }
  return undefined;
}

function topTierRank(id: string): number {
  const normalized = id.trim().toLowerCase();
  const idx = TOP_TIER_EFFORT_ORDER.indexOf(
    normalized as (typeof TOP_TIER_EFFORT_ORDER)[number],
  );
  return idx >= 0 ? idx : TOP_TIER_EFFORT_ORDER.length;
}

function meterLevelForStop(
  id: string,
  standardIndex: number,
  standardCount: number,
  topTier: boolean,
): 0 | 1 | 2 | 3 | 4 {
  if (topTier) return 4;
  const known = KNOWN_METER_LEVELS[id.trim().toLowerCase()];
  if (known !== undefined) return known;
  if (standardCount <= 1) return 2;
  const ratio = (standardIndex + 1) / standardCount;
  return Math.max(1, Math.min(4, Math.ceil(ratio * 4))) as 1 | 2 | 3 | 4;
}

/**
 * Builds the ordered list of reasoning stops for display: standard stops first
 * in bridge order, followed by top-tier stops (`ultracode`, `ultra`,
 * `persistent`) in fixed order so `persistent` is always the final stop.
 */
export function buildEffortStops(
  config: ChatSessionReasoningEffortConfig,
  t?: EffortTranslate,
): EffortStop[] {
  const standardOptions: ChatSessionReasoningEffortOption[] = [];
  const topTierOptions: ChatSessionReasoningEffortOption[] = [];
  for (const option of config.options) {
    if (isTopTierEffortId(option.id)) {
      topTierOptions.push(option);
    } else {
      standardOptions.push(option);
    }
  }
  topTierOptions.sort((a, b) => topTierRank(a.id) - topTierRank(b.id));

  const stops: EffortStop[] = [];
  standardOptions.forEach((option, index) => {
    const description = resolveStopDescription(
      option.id,
      option.description,
      t,
    );
    stops.push({
      id: option.id,
      label: resolveStopLabel(option.id, option.name, t),
      ...(description ? { description } : {}),
      topTier: false,
      isPersistent: false,
      meterLevel: meterLevelForStop(
        option.id,
        index,
        standardOptions.length,
        false,
      ),
    });
  });
  for (const option of topTierOptions) {
    const description = resolveStopDescription(
      option.id,
      option.description,
      t,
    );
    stops.push({
      id: option.id,
      label: resolveStopLabel(option.id, option.name, t),
      ...(description ? { description } : {}),
      topTier: true,
      isPersistent: isPersistentEffortId(option.id),
      meterLevel: 4,
    });
  }
  return stops;
}

/** Human display label for a stop id, using known localized labels (e.g. `xhigh` -> `Extra high`). */
export function formatEffortStopLabel(
  id: string,
  options?: ReadonlyArray<ChatSessionReasoningEffortOption>,
  t?: EffortTranslate,
): string {
  const matched = options?.find((option) => option.id === id);
  return resolveStopLabel(id, matched?.name, t);
}

/** Display label for the currently selected effort. */
export function selectedReasoningEffortLabel(
  config: ChatSessionReasoningEffortConfig,
  t?: EffortTranslate,
): string {
  return formatEffortStopLabel(config.currentValue, config.options, t);
}
