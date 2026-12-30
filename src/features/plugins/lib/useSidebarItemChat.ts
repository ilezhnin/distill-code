import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  restorePluginChat,
  sidebarStart,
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
      const begin = () =>
        sidebarStart({
          op: "begin",
          pluginId: plugin.id,
          viewId: view.id,
          itemId: item.id,
        });
      const current = () =>
        usePluginStore.getState().loadState === "ready" &&
        usePluginStore
          .getState()
          .plugins.some(
            (p) =>
              p.id === plugin.id &&
              p.status === "enabled" &&
              p.version === plugin.version &&
              p.activationId === plugin.activationId,
          );
      if (!current()) return refuse();
      let target = await begin();
      if (target.state === "create") {
        if (!view.startChatCommand || !current()) {
          await sidebarStart({ op: "cancel", ticket: target.ticket });
          return refuse();
        }
        const created = await chat.onCreateChat();
        if (!created) {
          await sidebarStart({ op: "cancel", ticket: target.ticket });
          return refuse();
        }
        const receipt = {
          op: "created" as const,
          ticket: target.ticket,
          sessionId: created,
        };
        target = await sidebarStart(receipt).catch(() => sidebarStart(receipt));
      }
      if (target.state !== "bound" && target.state !== "pending")
        return refuse();
      const sessionId = target.sessionId;
      if (!current()) return refuse();
      if (target.state === "bound") {
        if (!(await restorePluginChat(plugin.id, sessionId)))
          return refuse(t("sidebarView.review"));
        const info = await acpGetSessionInfo(sessionId);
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
        if (chat.isChatAvailable && !chat.isChatAvailable(sessionId))
          return refuse();
      }
      if (!current()) return refuse();
      const store = usePluginStore.getState();
      const alreadyOn = isPluginActiveInChat(store, plugin, sessionId);
      if (!alreadyOn) {
        const switched = await store.setChatEnabled(plugin.id, sessionId, true);
        if (!switched) {
          return refuse(usePluginStore.getState().failures[plugin.id]?.message);
        }
      }
      if (!current()) return refuse();
      if (target.state === "pending" && view.startChatCommand) {
        const outcome = await store.runCommand({
          sidebarTicket: target.ticket,
          pluginId: plugin.id,
          actionId: view.startChatCommand,
          sessionId,
          args: {
            [view.itemArg ?? DEFAULT_ITEM_ARG]: item.id,
            bindChat: true,
          },
        });
        if (!outcome.ok) {
          // A lost answer may already have committed. Only the host can decide.
          const reconciled = await begin();
          if (
            reconciled.state !== "bound" ||
            reconciled.sessionId !== sessionId
          ) {
            if (
              current() &&
              !alreadyOn &&
              reconciled.state === "pending" &&
              reconciled.sessionId === sessionId
            )
              await store.setChatEnabled(plugin.id, sessionId, false);
            return refuse(
              [outcome.message, t("sidebarView.recover")]
                .filter(Boolean)
                .join(" "),
            );
          }
        }
      }
      if (currentSidebarPrivacy().hidden.has(sessionId) || !current())
        return refuse();
      chat.onOpenChat(sessionId);
      const refresh = usePluginSidebarViewStore
        .getState()
        .load(plugin.id, view);
      // Don't allow a second creation before the new binding is listed.
      if (target.state === "pending") await refresh;
    } catch (error) {
      const message = pluginErrorText(error);
      refuse(
        message === "review_required" || message === "start_pending"
          ? t("sidebarView.review")
          : message,
      );
    } finally {
      setStarting(null);
    }
  };

  return { startChat, starting };
}
