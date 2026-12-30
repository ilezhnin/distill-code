import { isUserAvatarRef } from "@/shared/avatars/catalog";
import type { PluginInfo, PluginSidebarViewDescriptor } from "../api/plugins";

/** One item a plugin lists on its sidebar page. */
export interface PluginSidebarItem {
  id: string;
  name: string;
  subtitle?: string;
  avatar?: string;
  primary: boolean;
  /** How many messages it has, when the plugin counts them. */
  count?: number;
  /** Whether it is set not to speak up on its own. */
  quiet: boolean;
  /** The chat it is already bound to. */
  chatId?: string;
}

export function isSidebarAvatar(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value === value.trim() &&
    isUserAvatarRef(value)
  );
}

const MAX_ITEMS = 200;
const MAX_NAME_CHARS = 80;
const MAX_SUBTITLE_CHARS = 160;
/** The member of `args` that carries an item's id when the view names none. */
export const DEFAULT_ITEM_ARG = "id";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `value` as one line of at most `limit` characters, or nothing. */
function line(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/\s+/g, " ").trim();
  return text === "" ? undefined : text.slice(0, limit);
}

/**
 * The items in what a view's list command answered: a list, or an object
 * with `items`. Malformed or ambiguous results invalidate the entire read. Only one item is the primary one. A plugin may
 * write `count` and `quiet` as `messageCount` and `quietMode`.
 */
export function readSidebarItems(result: unknown): PluginSidebarItem[] {
  const entries = Array.isArray(result)
    ? result
    : isRecord(result) && Array.isArray(result.items)
      ? result.items
      : null;
  if (!entries || entries.length > MAX_ITEMS)
    throw new Error("Invalid sidebar list");
  const opaque = (value: unknown) => {
    const id =
      typeof value === "number" && Number.isSafeInteger(value)
        ? String(value)
        : value;
    if (
      typeof id !== "string" ||
      !id.trim() ||
      Array.from(id).length > 1024 ||
      /[\p{Cc}\p{Cs}]/u.test(id)
    )
      throw new Error("Invalid sidebar identifier");
    return id;
  };
  const chats = new Set<string>();
  const items: PluginSidebarItem[] = [];
  const seen = new Set<string>();
  let hasPrimary = false;
  for (const entry of entries) {
    if (!isRecord(entry)) throw new Error("Invalid sidebar entry");
    const id = opaque(entry.id);
    if (seen.has(id)) throw new Error("Duplicate sidebar item");
    seen.add(id);
    const primary: boolean = entry.primary === true && !hasPrimary;
    if (primary) hasPrimary = true;
    const item: PluginSidebarItem = {
      id,
      name: line(entry.name, MAX_NAME_CHARS) ?? id,
      primary,
      quiet: (entry.quiet ?? entry.quietMode) === true,
    };
    if (isSidebarAvatar(entry.avatar)) item.avatar = entry.avatar;
    const subtitle = line(entry.subtitle, MAX_SUBTITLE_CHARS);
    if (subtitle) item.subtitle = subtitle;
    const count = entry.count ?? entry.messageCount;
    if (typeof count === "number" && Number.isFinite(count) && count >= 0) {
      item.count = Math.floor(count);
    }
    if (entry.chatId != null) {
      const chatId = opaque(entry.chatId);
      if (chats.has(chatId)) throw new Error("Duplicate sidebar chat");
      chats.add(chatId);
      item.chatId = chatId;
    }
    items.push(item);
  }
  return items;
}

/** The item a page features: the one marked primary, when one is. */
export function primaryItem(
  items: readonly PluginSidebarItem[],
): PluginSidebarItem | undefined {
  return items.find((item) => item.primary);
}

/** One or two capital letters that stand for `name`. */
export function monogram(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? "")
    .join("");
  return (letters || "?").toUpperCase();
}

const TONES = [
  "bg-chart-1/20 text-chart-1",
  "bg-chart-2/20 text-chart-2",
  "bg-chart-3/20 text-chart-3",
  "bg-chart-4/20 text-chart-4",
  "bg-chart-5/20 text-chart-5",
] as const;

/** The colour of an item's mark: always the same one for the same id. */
export function itemToneClass(id: string): string {
  let sum = 0;
  for (const char of id) sum = (sum * 31 + (char.codePointAt(0) ?? 0)) % 9973;
  return TONES[sum % TONES.length];
}

/** The sidebar view `viewId` of `pluginId`, while that plugin is running. */
export function findSidebarView(
  plugins: readonly PluginInfo[],
  pluginId: string,
  viewId: string,
): { plugin: PluginInfo; view: PluginSidebarViewDescriptor } | undefined {
  const plugin = plugins.find(
    (known) => known.id === pluginId && known.status === "enabled",
  );
  const view = plugin?.contributions.sidebarViews.find(
    (known) => known.id === viewId,
  );
  return plugin && view ? { plugin, view } : undefined;
}
