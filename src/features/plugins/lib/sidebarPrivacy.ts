import { useMemo } from "react";
import type { SidebarVisibility } from "../api/plugins";
import {
  sidebarViewKey,
  usePluginSidebarViewStore,
} from "../stores/pluginSidebarViewStore";
import { type PluginStore, usePluginStore } from "../stores/pluginStore";

export function isHidden(
  visibility: SidebarVisibility | undefined,
  id: string,
) {
  return (
    !!visibility && !visibility.revealed && visibility.hiddenIds.includes(id)
  );
}

export function useSidebarVisibility(pluginId: string, viewId: string) {
  return usePluginStore(
    (state) => state.sidebarVisibility[sidebarViewKey(pluginId, viewId)],
  );
}

type Entries = ReturnType<typeof usePluginSidebarViewStore.getState>["entries"];

export function sidebarPrivacy(
  {
    plugins,
    sidebarOwnedChats,
    sidebarVisibility,
    historyAuthorities,
  }: Pick<
    PluginStore,
    "plugins" | "sidebarOwnedChats" | "sidebarVisibility" | "historyAuthorities"
  >,
  entries: Entries,
) {
  const owned = new Set<string>();
  const hidden = new Set<string>();
  for (const plugin of plugins) {
    if (
      plugin.status !== "enabled" ||
      !plugin.contributions.sidebarViews.length
    )
      continue;
    const chats = new Set(sidebarOwnedChats[plugin.id]);
    for (const [chat, owner] of Object.entries(historyAuthorities)) {
      if (owner === plugin.id) chats.add(chat);
    }
    let pendingPrivateList = false;
    for (const view of plugin.contributions.sidebarViews) {
      const key = sidebarViewKey(plugin.id, view.id);
      const visibility = sidebarVisibility[key];
      const entry = entries[key];
      if (
        visibility?.hiddenIds.length &&
        !visibility.revealed &&
        !entry?.items.length &&
        entry?.state !== "ready"
      )
        pendingPrivateList = true;
      for (const item of entry?.items ?? []) {
        if (!item.chatId) continue;
        chats.add(item.chatId);
        if (isHidden(visibility, item.id)) hidden.add(item.chatId);
      }
    }
    for (const chat of chats) {
      owned.add(chat);
      // Until the list identifies private items, don't expose an unknown binding.
      if (pendingPrivateList) hidden.add(chat);
    }
  }
  return { owned, hidden };
}

export function currentSidebarPrivacy() {
  return sidebarPrivacy(
    usePluginStore.getState(),
    usePluginSidebarViewStore.getState().entries,
  );
}

export function useSidebarPrivacy() {
  const plugins = usePluginStore((s) => s.plugins);
  const sidebarOwnedChats = usePluginStore((s) => s.sidebarOwnedChats);
  const sidebarVisibility = usePluginStore((s) => s.sidebarVisibility);
  const historyAuthorities = usePluginStore((s) => s.historyAuthorities);
  const entries = usePluginSidebarViewStore((s) => s.entries);
  return useMemo(
    () =>
      sidebarPrivacy(
        { plugins, sidebarOwnedChats, sidebarVisibility, historyAuthorities },
        entries,
      ),
    [
      plugins,
      sidebarOwnedChats,
      sidebarVisibility,
      historyAuthorities,
      entries,
    ],
  );
}

export function useGeneralChatFilter() {
  const { owned } = useSidebarPrivacy();
  const loading = usePluginStore((s) => s.loadState === "loading");
  return useMemo(
    () => (id: string) => !loading && !owned.has(id),
    [owned, loading],
  );
}
