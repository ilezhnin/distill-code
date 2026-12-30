import { useTranslation } from "react-i18next";
import { ComposerActionButton } from "@/shared/ui/composer-action-button";
import { NO_PLUGIN_IDS, usePluginStore } from "../stores/pluginStore";
import { ContributionIcon } from "./contributionIcon";

interface PluginChatToolbarTogglesProps {
  sessionId: string;
  disabled?: boolean;
}

/**
 * The switches running plugins add to the composer toolbar. Each one turns
 * its plugin on or off for this chat. Everything shown comes from the
 * plugin's manifest; a switch shows as on only once the host has said so.
 */
export function PluginChatToolbarToggles({
  sessionId,
  disabled = false,
}: PluginChatToolbarTogglesProps) {
  const { t } = useTranslation("plugins");
  const plugins = usePluginStore((state) => state.plugins);
  const enabledIds = usePluginStore(
    (state) => state.chatEnabled[sessionId] ?? NO_PLUGIN_IDS,
  );
  const pending = usePluginStore((state) => state.pending);
  const failures = usePluginStore((state) => state.failures);
  const setChatEnabled = usePluginStore((state) => state.setChatEnabled);

  return plugins
    .filter((plugin) => plugin.status === "enabled")
    .flatMap((plugin) => {
      const on = enabledIds.includes(plugin.id);
      const failure = failures[plugin.id];
      const failed =
        failure?.operation === "chatToggle" && failure.sessionId === sessionId;
      const failureText = failed
        ? (failure.message ?? t("contributions.toggleFailed"))
        : null;

      return plugin.contributions.chatToolbarToggles.map((toggle) => (
        <span
          key={`${plugin.id}/${toggle.id}`}
          data-slot="plugin-chat-toggle"
          className="inline-flex min-w-0 items-center gap-1.5"
        >
          <ComposerActionButton
            type="button"
            size="icon-pill-sm"
            aria-pressed={on}
            aria-label={toggle.label}
            tooltip={
              plugin.permissions.includes("chat.history:read")
                ? (toggle.description ?? toggle.label) +
                  " " +
                  t("permissions.chatHistory.detail")
                : (toggle.description ?? toggle.label)
            }
            visualState={failed ? "error" : on ? "on" : undefined}
            disabled={disabled || Boolean(pending[plugin.id])}
            onClick={() => void setChatEnabled(plugin.id, sessionId, !on)}
          >
            <ContributionIcon icon={toggle.icon} />
          </ComposerActionButton>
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
      ));
    });
}
