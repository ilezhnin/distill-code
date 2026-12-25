import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { MessageAction } from "@/shared/ui/ai-elements/message";
import type { PluginInfo, PluginMessageActionDescriptor } from "../api/plugins";
import {
  isPluginActiveInChat,
  pluginActionKey,
  shownActionOf,
  usePluginStore,
} from "../stores/pluginStore";
import { ActiveContributionIcon, ContributionIcon } from "./contributionIcon";

interface PluginMessageActionsProps {
  sessionId: string;
  messageId: string;
  messageRole: "user" | "assistant";
  /** Draws only what runs, for a reply that is still arriving. */
  onlyActive?: boolean;
}

/**
 * One action under one message. The same button starts it and, while the
 * host says it runs, stops it. A stop names the run this render was drawn
 * from, so a click never ends a run the operator has not seen.
 */
function PluginMessageActionButton({
  plugin,
  action,
  sessionId,
  messageId,
  onlyActive,
}: {
  plugin: PluginInfo;
  action: PluginMessageActionDescriptor;
  sessionId: string;
  messageId: string;
  onlyActive: boolean;
}) {
  const { t } = useTranslation("plugins");
  const target = {
    pluginId: plugin.id,
    actionId: action.id,
    sessionId,
    messageId,
  };
  const key = pluginActionKey(target);
  const shown = usePluginStore(
    useShallow((state) => shownActionOf(state, target)),
  );
  const asked = usePluginStore((state) => state.pendingActions[key]);
  const failure = usePluginStore((state) => state.actionFailures[key]);
  const invokeAction = usePluginStore((state) => state.invokeAction);

  const run = shown?.active ? shown : null;
  if (onlyActive && !run) return null;

  // A stop of an earlier run does not hold up the stop of this one.
  const waiting = run
    ? typeof asked === "object" && asked.stop === run.generation
    : asked === "start";
  const name = run ? (action.activeLabel ?? action.label) : action.label;
  const refused = failure && failure.stop === run?.generation;
  const failureText = refused
    ? (failure.message ?? t("contributions.actionFailed"))
    : (shown?.error ?? null);

  return (
    <span
      data-slot="plugin-message-action"
      className="inline-flex min-w-0 items-center gap-1"
    >
      <MessageAction
        size="icon-xs"
        variant="ghost"
        active={run !== null}
        label={name}
        tooltip={name}
        aria-label={name}
        // Not `disabled`: that would drop the focus between start and stop.
        aria-busy={waiting || undefined}
        onClick={() => {
          if (waiting) return;
          void invokeAction(
            run
              ? { ...target, on: false, generation: run.generation }
              : action.activeLabel
                ? { ...target, on: true }
                : target,
          );
        }}
      >
        {run ? (
          <ActiveContributionIcon icon={action.activeIcon} className="size-4" />
        ) : (
          <ContributionIcon icon={action.icon} className="size-3.5" />
        )}
      </MessageAction>
      {failureText ? (
        <span
          role="alert"
          className="max-w-56 truncate text-xs text-destructive"
          title={failureText}
        >
          {failureText}
        </span>
      ) : null}
    </span>
  );
}

/**
 * The actions plugins add under a message, drawn from their manifests alone.
 * A click is a request of its own, so a running plugin offers them in every
 * chat of the operator's, also where it is not switched on, unless the action
 * says it needs that. The app runs nothing of the plugin's here.
 */
export function PluginMessageActions({
  sessionId,
  messageId,
  messageRole,
  onlyActive = false,
}: PluginMessageActionsProps) {
  const plugins = usePluginStore((state) => state.plugins);
  const onHere = usePluginStore(
    useShallow((state) =>
      state.plugins
        .filter((plugin) => isPluginActiveInChat(state, plugin, sessionId))
        .map((plugin) => plugin.id),
    ),
  );
  const isOwned = useChatSessionStore((state) =>
    Boolean(state.getSession(sessionId)?.executionOwner),
  );
  if (isOwned) return null;

  return plugins
    .filter((plugin) => plugin.status === "enabled")
    .flatMap((plugin) =>
      plugin.contributions.messageActions
        .filter(
          (action) =>
            (!action.roles || action.roles.includes(messageRole)) &&
            (!action.requiresChatOn || onHere.includes(plugin.id)),
        )
        .map((action) => (
          <PluginMessageActionButton
            key={`${plugin.id}/${action.id}`}
            plugin={plugin}
            action={action}
            sessionId={sessionId}
            messageId={messageId}
            onlyActive={onlyActive}
          />
        )),
    );
}
