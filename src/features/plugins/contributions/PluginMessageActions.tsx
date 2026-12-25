import { useTranslation } from "react-i18next";
import { MessageAction } from "@/shared/ui/ai-elements/message";
import { isPluginActiveInChat, usePluginStore } from "../stores/pluginStore";
import { ContributionIcon } from "./contributionIcon";

interface PluginMessageActionsProps {
  sessionId: string;
  messageId: string;
  messageRole: "user" | "assistant";
}

/**
 * The actions plugins add under a message. Only a plugin that is running and
 * switched on for this chat gets one, and each is drawn from its manifest
 * alone. A click asks the host to run the action; the app runs nothing of
 * the plugin's here.
 */
export function PluginMessageActions({
  sessionId,
  messageId,
  messageRole,
}: PluginMessageActionsProps) {
  const { t } = useTranslation("plugins");
  const plugins = usePluginStore((state) => state.plugins);
  const chatEnabled = usePluginStore((state) => state.chatEnabled);
  const pending = usePluginStore((state) => state.pending);
  const failures = usePluginStore((state) => state.failures);
  const invokeAction = usePluginStore((state) => state.invokeAction);

  return plugins
    .filter((plugin) =>
      isPluginActiveInChat({ chatEnabled }, plugin, sessionId),
    )
    .flatMap((plugin) =>
      plugin.contributions.messageActions
        .filter((action) => !action.roles || action.roles.includes(messageRole))
        .map((action) => {
          const failure = failures[plugin.id];
          const failureText =
            failure?.operation === "action" &&
            failure.sessionId === sessionId &&
            failure.messageId === messageId &&
            failure.actionId === action.id
              ? (failure.message ?? t("contributions.actionFailed"))
              : null;

          return (
            <span
              key={`${plugin.id}/${action.id}`}
              data-slot="plugin-message-action"
              className="inline-flex min-w-0 items-center gap-1"
            >
              <MessageAction
                size="icon-xs"
                variant="ghost"
                label={action.label}
                tooltip={action.label}
                disabled={Boolean(pending[plugin.id])}
                onClick={() =>
                  void invokeAction({
                    pluginId: plugin.id,
                    actionId: action.id,
                    sessionId,
                    messageId,
                  })
                }
              >
                <ContributionIcon icon={action.icon} className="size-3.5" />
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
        }),
    );
}
