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
import { currentSidebarPrivacy, isHidden } from "./sidebarPrivacy";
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

// The preview and the item page can both start the same item.
const inFlight = new Set<string>();

export function useSidebarItemChat(
  plugin: PluginInfo,
  view: PluginSidebarViewDescriptor,
  chat: SidebarChatHandlers | undefined,
  setFailure: (message: string | null) => void,
) {
  const { t } = useTranslation("plugins");
  const [starting, setStarting] = useState<string | null>(null);

  const startChat = async (item: PluginSidebarItem) => {
    const key = JSON.stringify([plugin.id, view.id, item.id]);
    if (starting !== null || inFlight.has(key)) return;
    const explain = (message: string | null | undefined) => {
      switch (message) {
        case "cancelled":
          return t("sidebarView.cancelled");
        case "start_pending":
          return t("sidebarView.pending");
        case "review_stale":
        case "Invalid sidebar ticket":
        case "Binding expired":
        case "Refresh the sidebar first":
        case "Plugin activation ended":
          return t("sidebarView.stale");
        case "link_conflict":
          return t("sidebarView.conflict");
        case "Sidebar item locked":
          return t("sidebarView.locked");
        case "review_required":
          return t("sidebarView.review");
        default:
          return message;
      }
    };
    const refuse = (message?: string | null) =>
      setFailure(message ?? t("sidebarView.startFailed"));
    if (!chat) return refuse();
    inFlight.add(key);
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
        !isHidden(
          usePluginStore.getState().sidebarVisibility[
            `${plugin.id}/${view.id}`
          ],
          item.id,
        ) &&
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
      const entry =
        usePluginSidebarViewStore.getState().entries[`${plugin.id}/${view.id}`];
      if (entry?.state !== "ready") return refuse(t("sidebarView.stale"));
      let target = await begin();
      if (target.state === "create") {
        if (!view.startChatCommand || !current()) {
          await sidebarStart({ op: "cancel", ticket: target.ticket });
          return refuse();
        }
        const ticket = target.ticket;
        try {
          const created = await chat.onCreateChat();
          if (!created) {
            await sidebarStart({ op: "cancel", ticket });
            return refuse(t("sidebarView.cancelled"));
          }
          const receipt = {
            op: "created" as const,
            ticket,
            sessionId: created,
          };
          target = await sidebarStart(receipt).catch(() =>
            sidebarStart(receipt),
          );
        } catch (error) {
          // Cancellation only releases an empty reservation, never a saved chat.
          await sidebarStart({ op: "cancel", ticket });
          throw error;
        }
      }
      if (target.state !== "bound" && target.state !== "pending")
        return refuse();
      const sessionId = target.sessionId;
      if (!current()) return refuse();
      const restore = async () => {
        if (!(await restorePluginChat(plugin.id, sessionId)))
          throw new Error(t("sidebarView.review"));
        // The host has checked ownership and restored any archived row.
        // A listed chat can go straight through normal local navigation.
        if (chat.isChatAvailable?.(sessionId)) return;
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
          throw new Error(t("sidebarView.startFailed"));
      };
      if (target.state === "bound") await restore();
      if (target.state === "pending" && !view.startChatCommand) return refuse();
      if (!current() || currentSidebarPrivacy().hidden.has(sessionId))
        return refuse();
      const store = usePluginStore.getState();
      const alreadyOn = isPluginActiveInChat(store, plugin, sessionId);
      if (!alreadyOn) {
        const switched =
          target.state === "pending"
            ? await store.setChatEnabled(
                plugin.id,
                sessionId,
                true,
                target.ticket,
              )
            : await store.setChatEnabled(plugin.id, sessionId, true);
        if (!switched) {
          const failure =
            usePluginStore.getState().failures[plugin.id]?.message;
          if (failure === "cancelled" && target.state === "pending")
            await sidebarStart({ op: "cancel", ticket: target.ticket });
          return refuse(explain(failure));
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
          const reconciled = await sidebarStart({
            op: "check",
            ticket: target.ticket,
          });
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
              [explain(outcome.message), t("sidebarView.recover")]
                .filter(Boolean)
                .join(" "),
            );
          }
        }
        if (!current()) return refuse();
        await restore();
        // Only binding changes the list. A refresh temporarily hides owned
        // chats when private items exist, so finish it before selecting.
        await usePluginSidebarViewStore.getState().load(plugin.id, view);
      }
      if (currentSidebarPrivacy().hidden.has(sessionId) || !current())
        return refuse();
      chat.onOpenChat(sessionId);
    } catch (error) {
      const message = pluginErrorText(error);
      refuse(explain(message));
    } finally {
      inFlight.delete(key);
      setStarting(null);
    }
  };

  return { startChat, starting };
}
