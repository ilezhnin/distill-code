import type {
  PluginBadgeTone,
  PluginCollectionChild,
  PluginCollectionItem,
  PluginConfirmDescriptor,
} from "../api/plugins";

export const MAX_COLLECTION_ITEMS = 500;
export const MAX_COLLECTION_CHILDREN = 200;
export const MAX_ITEM_BADGES = 3;

const MAX_ID_CHARS = 200;
const MAX_TITLE_CHARS = 120;
const MAX_SUBTITLE_CHARS = 200;
const MAX_META_CHARS = 120;
const MAX_WARNING_CHARS = 200;
const MAX_CHILD_TEXT_CHARS = 2000;
const MAX_BADGE_LABEL_CHARS = 32;
const MAX_CURSOR_CHARS = 256;
const MAX_FLAG_KEYS = 16;

const CONTROL_CHAR_PATTERN = /[\p{Cc}\p{Cs}]/u;
const FLAG_KEY_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

const BADGE_TONES = new Set<PluginBadgeTone>([
  "default",
  "success",
  "warning",
  "destructive",
  "info",
  "muted",
]);

export interface PluginCollectionChildrenPage {
  items: PluginCollectionChild[];
  more: boolean;
  next: string | null;
}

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

function isOpaqueId(value: unknown, limit = MAX_ID_CHARS): value is string {
  if (typeof value !== "string") return false;
  const length = Array.from(value).length;
  return length >= 1 && length <= limit && !CONTROL_CHAR_PATTERN.test(value);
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

function parseFlags(value: unknown): Record<string, boolean> | undefined {
  if (!isRecord(value)) return undefined;
  const flags: Record<string, boolean> = {};
  let count = 0;
  for (const [key, entry] of Object.entries(value)) {
    if (count >= MAX_FLAG_KEYS) break;
    if (!FLAG_KEY_PATTERN.test(key) || typeof entry !== "boolean") continue;
    flags[key] = entry;
    count += 1;
  }
  return count > 0 ? flags : undefined;
}

/**
 * Parses and bounds a collection's `listCommand` payload (`<= 500` items,
 * `<= 3` badges per item, plain-text sanitization, duplicate IDs dropped).
 * Throws on a malformed top-level envelope so load failures surface loudly.
 */
export function parseCollectionItems(result: unknown): PluginCollectionItem[] {
  if (!isRecord(result) || !Array.isArray(result.items)) {
    throw new Error("Invalid collection payload");
  }

  const items: PluginCollectionItem[] = [];
  const seen = new Set<string>();

  for (const raw of result.items) {
    if (items.length >= MAX_COLLECTION_ITEMS) break;
    if (!isRecord(raw)) continue;
    if (!isOpaqueId(raw.id) || seen.has(raw.id)) continue;
    const title = sanitizeLine(raw.title, MAX_TITLE_CHARS);
    if (!title) continue;

    seen.add(raw.id);
    const item: PluginCollectionItem = { id: raw.id, title };
    const subtitle = sanitizeLine(raw.subtitle, MAX_SUBTITLE_CHARS);
    if (subtitle) item.subtitle = subtitle;
    const meta = sanitizeLine(raw.meta, MAX_META_CHARS);
    if (meta) item.meta = meta;
    if (
      typeof raw.count === "number" &&
      Number.isInteger(raw.count) &&
      raw.count >= 0
    ) {
      item.count = raw.count;
    }
    if (Array.isArray(raw.badges)) {
      const badges: { label: string; tone?: PluginBadgeTone }[] = [];
      for (const rawBadge of raw.badges) {
        if (badges.length >= MAX_ITEM_BADGES) break;
        const badge = parseBadge(rawBadge);
        if (badge) badges.push(badge);
      }
      if (badges.length > 0) item.badges = badges;
    }
    const flags = parseFlags(raw.flags);
    if (flags) item.flags = flags;
    const warning = sanitizeLine(raw.warning, MAX_WARNING_CHARS);
    if (warning) item.warning = warning;
    if (isOpaqueId(raw.previewChild)) item.previewChild = raw.previewChild;

    items.push(item);
  }

  return items;
}

/**
 * Parses and bounds a collection's `children.listCommand` payload (`<= 200`
 * children per page, opaque pagination cursor, strictly omitting `durationMs`).
 */
export function parseCollectionChildren(
  result: unknown,
): PluginCollectionChildrenPage {
  if (!isRecord(result) || !Array.isArray(result.items)) {
    throw new Error("Invalid collection children payload");
  }

  const items: PluginCollectionChild[] = [];
  const seen = new Set<string>();

  for (const raw of result.items) {
    if (items.length >= MAX_COLLECTION_CHILDREN) break;
    if (!isRecord(raw)) continue;
    if (!isOpaqueId(raw.id) || seen.has(raw.id)) continue;

    seen.add(raw.id);
    const child: PluginCollectionChild = { id: raw.id };
    const title = sanitizeLine(raw.title, MAX_TITLE_CHARS);
    if (title) child.title = title;
    const tag = parseBadge(raw.tag);
    if (tag) child.tag = tag;
    const text = sanitizeLine(raw.text, MAX_CHILD_TEXT_CHARS);
    if (text) child.text = text;
    const meta = sanitizeLine(raw.meta, MAX_META_CHARS);
    if (meta) child.meta = meta;
    if (raw.playable === true) child.playable = true;
    const deleteWarning = sanitizeLine(raw.deleteWarning, MAX_WARNING_CHARS);
    if (deleteWarning) child.deleteWarning = deleteWarning;

    items.push(child);
  }

  const next = isOpaqueId(result.next, MAX_CURSOR_CHARS) ? result.next : null;
  const more = result.more === true && next !== null;

  return { items, more, next };
}

/**
 * Single-pass replacement of `{title}` and `{count}` so a title containing
 * `{count}` (or `{title}`) is never substituted a second time.
 */
export function interpolateConfirmText(
  template: string,
  vars: { title?: string; count?: number },
): string {
  const safeTemplate = template.replace(/[\p{Cc}\p{Cs}]+/gu, " ");
  const safeTitle = (vars.title ?? "").replace(/[\p{Cc}\p{Cs}]+/gu, " ");
  const safeCount =
    vars.count !== undefined && Number.isFinite(vars.count)
      ? String(Math.max(0, Math.floor(vars.count)))
      : "0";
  return safeTemplate.replace(/\{(title|count)\}/g, (_, token: string) =>
    token === "title" ? safeTitle : safeCount,
  );
}

/** Formats a manifest `confirm` block with single-pass `{title}`/`{count}` interpolation. */
export function formatConfirmDescriptor(
  confirm: PluginConfirmDescriptor,
  vars: { title?: string; count?: number },
): { title: string; description: string; confirmLabel?: string } {
  const confirmLabel = sanitizeLine(confirm.confirmLabel, 40);
  return {
    title: interpolateConfirmText(confirm.title, vars).trim(),
    description: interpolateConfirmText(confirm.description, vars).trim(),
    ...(confirmLabel ? { confirmLabel } : {}),
  };
}

/** Evaluates a collection action's `whenFlag` (`"flag"` or `"!flag"`) against item flags. */
export function collectionFlagMatches(
  whenFlag: string | undefined,
  flags: Readonly<Record<string, boolean>> | undefined,
): boolean {
  if (!whenFlag) return true;
  if (whenFlag.startsWith("!")) {
    return !flags?.[whenFlag.slice(1)];
  }
  return Boolean(flags?.[whenFlag]);
}
