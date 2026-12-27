import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  restorePluginChat,
  type PluginInfo,
  type PluginSidebarViewDescriptor,
} from "../api/plugins";
import { acpGetSessionInfo } from "@/shared/api/acp";
import { mergeAcpSessionInfo } from "@/features/chat/lib/acpSessionMapping";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { currentSidebarPrivacy } from "./sidebarPrivacy";
import { usePluginSidebarViewStore } from "../stores/pluginSidebarViewStore";
import {
  isPluginActiveInChat,
  usePluginStore,
  pluginErrorText,
} from "../stores/pluginStore";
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
      let bound: string | null = null;
      if (item.chatId && (await restorePluginChat(plugin.id, item.chatId))) {
        bound = item.chatId;
        const info = await acpGetSessionInfo(bound);
        useChatSessionStore.setState((state) => {
          const { [info.sessionId]: previous, ...rest } =
            state.archiveMutationBySessionId;
          return mergeAcpSessionInfo(
            {
              ...state,
              archiveMutationBySessionId:
                previous?.status === "succeeded"
                  ? rest
                  : state.archiveMutationBySessionId,
            },
            info,
          );
        });
        if (chat.isChatAvailable && !chat.isChatAvailable(bound))
          return refuse();
      }
      if (!bound && !view.startChatCommand) return refuse();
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
      if (
        currentSidebarPrivacy().hidden.has(sessionId) ||
        !usePluginStore
          .getState()
          .plugins.some((p) => p.id === plugin.id && p.status === "enabled")
      )
        return refuse();
      chat.onOpenChat(sessionId);
      const refresh = usePluginSidebarViewStore
        .getState()
        .load(plugin.id, view);
      // Don't allow a second creation before the new binding is listed.
      if (!bound) await refresh;
    } catch (error) {
      refuse(pluginErrorText(error));
    } finally {
      setStarting(null);
    }
  };

  return { startChat, starting };
}
