import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  invokePluginAction,
  type PluginCommandDescriptor,
  type PluginInfo,
} from "../api/plugins";
import type { FormValues } from "../lib/commandForm";
import { commandNeedsChat } from "../lib/pluginRules";
import type { PluginSidebarItem } from "../lib/sidebarViewItems";
import {
  isPluginActiveInChat,
  pluginDisplayName,
  pluginErrorText,
  usePluginStore,
} from "../stores/pluginStore";

export function itemFields(
  command: PluginCommandDescriptor,
  item: PluginSidebarItem,
  itemArg?: string,
) {
  const context = itemArg
    ? { [itemArg]: item.id }
    : { itemId: item.id, itemName: item.name };
  return Object.fromEntries(
    Object.entries(context).filter(([key]) =>
      command.fields?.some((field) => field.key === key),
    ),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readValues(result: unknown): FormValues | null {
  if (!isRecord(result)) return null;
  const fields = isRecord(result.values) ? result.values : result;
  return Object.fromEntries(
    Object.entries(fields).filter(
      (entry): entry is [string, string | boolean | number] =>
        typeof entry[1] === "string" ||
        typeof entry[1] === "boolean" ||
        typeof entry[1] === "number",
    ),
  );
}

interface Read {
  seed?: FormValues;
  error?: string;
}

/** The owner shares a single read across tabs. Other sections read only while selected. */
export function useSidebarDetails(
  plugin: PluginInfo,
  item: PluginSidebarItem,
  actionId?: string,
  itemArg?: string,
  active = true,
) {
  const { t } = useTranslation("plugins");
  const [read, setRead] = useState<Read>({});
  const [revision, setRevision] = useState(0);
  const pluginId = plugin.id;
  const command = plugin.contributions.commands.find(
    (one) => one.id === actionId,
  );
  const args = itemArg
    ? { [itemArg]: item.id }
    : command
      ? itemFields(command, item)
      : {};
  const needsChat = command && commandNeedsChat(command, args);
  const sessionId = !itemArg || needsChat ? (item.chatId ?? "") : "";
  const granted = usePluginStore(
    (state) => !!sessionId && isPluginActiveInChat(state, plugin, sessionId),
  );
  const blocked = Boolean(needsChat && !granted);
  const unavailable = Boolean(actionId && !command);
  const idKey = itemArg ?? "itemId";
  const id = args[idKey];
  const name = !itemArg ? args.itemName : undefined;
  const failed = t("sidebarView.detailFailed");

  // biome-ignore lint/correctness/useExhaustiveDependencies: revision refreshes the same request after a save or retry
  useEffect(() => {
    if (!active || !actionId || blocked || unavailable) return;
    let stale = false;
    setRead({});
    const fixed = {
      ...(id !== undefined ? { [idKey]: id } : {}),
      ...(name !== undefined ? { itemName: name } : {}),
    };
    void invokePluginAction({
      pluginId,
      actionId,
      sessionId,
      ...(Object.keys(fixed).length ? { args: fixed } : {}),
    }).then(
      (result) => {
        if (stale) return;
        const seed = readValues(result);
        setRead(seed ? { seed } : { error: failed });
      },
      (error) => {
        if (!stale) setRead({ error: pluginErrorText(error) ?? failed });
      },
    );
    return () => {
      stale = true;
    };
  }, [
    active,
    actionId,
    blocked,
    unavailable,
    pluginId,
    plugin.activationId,
    plugin.version,
    sessionId,
    idKey,
    id,
    name,
    failed,
    revision,
  ]);

  const error = blocked
    ? t("sidebarView.chatRequired", { name: pluginDisplayName(plugin) })
    : unavailable
      ? failed
      : read.error;
  return {
    seed: actionId && !error ? read.seed : undefined,
    loading: Boolean(actionId && !error && !read.seed),
    error,
    retry: () => setRevision((value) => value + 1),
    blocked,
  };
}
