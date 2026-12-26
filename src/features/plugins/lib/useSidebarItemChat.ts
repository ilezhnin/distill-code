import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { PluginInfo, PluginSidebarViewDescriptor } from "../api/plugins";
import { usePluginSidebarViewStore } from "../stores/pluginSidebarViewStore";
import { isPluginActiveInChat, usePluginStore } from "../stores/pluginStore";
import { DEFAULT_ITEM_ARG, type PluginSidebarItem } from "./sidebarViewItems";

export interface SidebarChatHandlers {
  onCreateChat: () => Promise<string | null>;
  onOpenChat: (sessionId: string) => void;
  isChatAvailable?: (sessionId: string) => boolean;
}

export function useSidebarItemChat(
  plugin: PluginInfo,
  view: PluginSidebarViewDescriptor,
  chat: SidebarChatHandlers | undefined,
  setFailure: (message: string | null) => void,
) {
  const { t } = useTranslation("plugins");
  const [starting, setStarting] = useState<string | null>(null);

  const startChat = async (item: PluginSidebarItem) => {
    if (starting !== null) return;
    const refuse = (message?: string | null) =>
      setFailure(message ?? t("sidebarView.startFailed"));
    if (!chat) return refuse();
    setStarting(item.id);
    setFailure(null);
    try {
      const bound =
        item.chatId && (chat.isChatAvailable?.(item.chatId) ?? true)
          ? item.chatId
          : null;
      const sessionId = bound ?? (await chat.onCreateChat());
      if (!sessionId) return refuse();
      const store = usePluginStore.getState();
      if (!isPluginActiveInChat(store, plugin, sessionId)) {
        const switched = await store.setChatEnabled(plugin.id, sessionId, true);
        if (!switched) {
          return refuse(usePluginStore.getState().failures[plugin.id]?.message);
        }
      }
      if (!bound && view.startChatCommand) {
        const outcome = await store.runCommand({
          pluginId: plugin.id,
          actionId: view.startChatCommand,
          sessionId,
          args: {
            [view.itemArg ?? DEFAULT_ITEM_ARG]: item.id,
            bindChat: true,
          },
        });
        if (!outcome.ok) return refuse(outcome.message);
      }
      // Open a known active chat synchronously, before any list read.
      chat.onOpenChat(sessionId);
      const refresh = usePluginSidebarViewStore
        .getState()
        .load(plugin.id, view);
      // Don't allow a second creation before the new binding is listed.
      if (!bound) await refresh;
    } catch (error) {
      refuse(error instanceof Error ? error.message : null);
    } finally {
      setStarting(null);
    }
  };

  return { startChat, starting };
}
