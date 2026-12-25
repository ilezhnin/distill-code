import { useEffect } from "react";
import { create } from "zustand";
import {
  invokePluginAction,
  type PluginSidebarViewDescriptor,
} from "../api/plugins";
import {
  readSidebarItems,
  type PluginSidebarItem,
} from "../lib/sidebarViewItems";
import { pluginErrorText } from "./pluginStore";

/** What is known of one sidebar view's items. */
export interface PluginSidebarViewEntry {
  state: "loading" | "ready" | "error";
  items: readonly PluginSidebarItem[];
  /** The host's own words for a failed read, when it gave any. */
  message: string | null;
}

interface PluginSidebarViewStore {
  entries: Readonly<Record<string, PluginSidebarViewEntry>>;
  /** Reads the view's items from its list command, run with no chat. */
  load: (pluginId: string, view: PluginSidebarViewDescriptor) => Promise<void>;
}

const NO_ITEMS: readonly PluginSidebarItem[] = [];
const reads = new Map<string, number>();

export function sidebarViewKey(pluginId: string, viewId: string): string {
  return `${pluginId}/${viewId}`;
}

export const usePluginSidebarViewStore = create<PluginSidebarViewStore>(
  (set, get) => ({
    entries: {},
    load: async (pluginId, view) => {
      const key = sidebarViewKey(pluginId, view.id);
      const read = (reads.get(key) ?? 0) + 1;
      reads.set(key, read);
      const put = (entry: PluginSidebarViewEntry) => {
        // An older read that ends late does not replace a newer one.
        if (reads.get(key) !== read) return;
        set((state) => ({ entries: { ...state.entries, [key]: entry } }));
      };
      const known = get().entries[key];
      put({ state: "loading", items: known?.items ?? NO_ITEMS, message: null });
      try {
        const result = await invokePluginAction({
          pluginId,
          actionId: view.listCommand,
          sessionId: "",
        });
        put({ state: "ready", items: readSidebarItems(result), message: null });
      } catch (error) {
        put({
          state: "error",
          items: NO_ITEMS,
          message: pluginErrorText(error),
        });
      }
    },
  }),
);

/** Puts the store back to its first state. For tests. */
export function resetPluginSidebarViewStore() {
  reads.clear();
  usePluginSidebarViewStore.setState({ entries: {} });
}

/**
 * The items of a plugin's sidebar view, read once when first asked for while
 * `wanted` is true. `undefined` until a read has started.
 */
export function usePluginSidebarViewItems(
  pluginId: string,
  view: PluginSidebarViewDescriptor,
  wanted = true,
): PluginSidebarViewEntry | undefined {
  const entry = usePluginSidebarViewStore(
    (state) => state.entries[sidebarViewKey(pluginId, view.id)],
  );
  const load = usePluginSidebarViewStore((state) => state.load);
  const missing = entry === undefined;
  useEffect(() => {
    if (wanted && missing) void load(pluginId, view);
  }, [wanted, missing, load, pluginId, view]);
  return entry;
}
