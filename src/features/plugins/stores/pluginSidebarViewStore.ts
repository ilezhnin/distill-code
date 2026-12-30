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
import { pluginErrorText, usePluginStore } from "./pluginStore";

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
const reads = new Map<string, symbol>();

export function sidebarViewKey(pluginId: string, viewId: string): string {
  return `${pluginId}/${viewId}`;
}

export const usePluginSidebarViewStore = create<PluginSidebarViewStore>(
  (set, get) => ({
    entries: {},
    load: async (pluginId, view) => {
      const key = sidebarViewKey(pluginId, view.id);
      const read = Symbol();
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

usePluginStore.subscribe((state, previous) => {
  if (state.plugins === previous.plugins) return;
  const entries = { ...usePluginSidebarViewStore.getState().entries };
  let changed = false;
  for (const old of previous.plugins) {
    const next = state.plugins.find((p) => p.id === old.id);
    for (const view of old.contributions.sidebarViews) {
      if (
        next &&
        next.status === old.status &&
        next.version === old.version &&
        next.activationId === old.activationId &&
        next.contributions.sidebarViews.some(
          (v) => v.id === view.id && v.listCommand === view.listCommand,
        )
      )
        continue;
      const key = sidebarViewKey(old.id, view.id);
      reads.delete(key);
      delete entries[key];
      changed = true;
    }
  }
  if (changed) usePluginSidebarViewStore.setState({ entries });
});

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
