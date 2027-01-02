import type {
  PluginBadgeTone,
  PluginDynamicOption,
  PluginOptionsPayload,
} from "../api/plugins";

export const MAX_DYNAMIC_OPTIONS = 200;

const MAX_OPTION_VALUE_CHARS = 200;
const MAX_OPTION_LABEL_CHARS = 120;
const MAX_OPTION_DESCRIPTION_CHARS = 200;
const MAX_BADGE_LABEL_CHARS = 32;

const CONTROL_CHAR_PATTERN = /[\p{Cc}\p{Cs}]/u;

const BADGE_TONES = new Set<PluginBadgeTone>([
  "default",
  "success",
  "warning",
  "destructive",
  "info",
  "muted",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sanitizeLine(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value
    .replace(/[\p{Cc}\p{Cs}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return undefined;
  return Array.from(cleaned).slice(0, limit).join("");
}

function isOpaqueValue(value: unknown, allowEmpty = false): value is string {
  if (typeof value !== "string") return false;
  const length = Array.from(value).length;
  if (!allowEmpty && length === 0) return false;
  if (length > MAX_OPTION_VALUE_CHARS) return false;
  return !CONTROL_CHAR_PATTERN.test(value);
}

function parseBadge(
  value: unknown,
): { label: string; tone?: PluginBadgeTone } | undefined {
  if (!isRecord(value)) return undefined;
  const label = sanitizeLine(value.label, MAX_BADGE_LABEL_CHARS);
  if (!label) return undefined;
  const tone =
    typeof value.tone === "string" &&
    BADGE_TONES.has(value.tone as PluginBadgeTone)
      ? (value.tone as PluginBadgeTone)
      : undefined;
  return tone ? { label, tone } : { label };
}

/**
 * Parses and bounds a runtime `optionsCommand` response (`<= 200` options,
 * plain-text sanitization, deduplicated opaque values, malformed entries
 * dropped). Throws when the top-level envelope is malformed so failed loads
 * surface loudly.
 */
export function parsePluginOptions(result: unknown): PluginOptionsPayload {
  if (!isRecord(result) || !Array.isArray(result.options)) {
    throw new Error("Invalid options payload");
  }

  const options: PluginDynamicOption[] = [];
  const seen = new Set<string>();

  for (const raw of result.options) {
    if (options.length >= MAX_DYNAMIC_OPTIONS) break;
    if (!isRecord(raw)) continue;
    if (!isOpaqueValue(raw.value) || seen.has(raw.value)) continue;
    const label = sanitizeLine(raw.label, MAX_OPTION_LABEL_CHARS);
    if (!label) continue;

    seen.add(raw.value);
    const option: PluginDynamicOption = {
      value: raw.value,
      label,
    };
    const description = sanitizeLine(
      raw.description,
      MAX_OPTION_DESCRIPTION_CHARS,
    );
    if (description) option.description = description;
    const badge = parseBadge(raw.badge);
    if (badge) option.badge = badge;
    if (raw.disabled === true) option.disabled = true;
    if (raw.playable === true) option.playable = true;
    options.push(option);
  }

  const payload: PluginOptionsPayload = { options };
  if (result.selected === null) {
    payload.selected = null;
  } else if (isOpaqueValue(result.selected, true)) {
    payload.selected = result.selected;
  }
  return payload;
}
