import { useTranslation } from "react-i18next";
import { pluginDisplayName } from "../stores/pluginStore";
import { Badge } from "@/shared/ui/badge";
import { isPluginActiveInChat, usePluginStore } from "../stores/pluginStore";
import { ContributionIcon } from "./contributionIcon";

interface PluginStatusPillsProps {
  sessionId: string;
}

/**
 * The status pills plugins are showing in this chat. A pill appears only
 * while its plugin is running and switched on for the chat, and only when
 * the plugin's manifest declares it: the host's word alone draws nothing.
 */
export function PluginStatusPills({ sessionId }: PluginStatusPillsProps) {
  const plugins = usePluginStore((state) => state.plugins);
  const chatEnabled = usePluginStore((state) => state.chatEnabled);
  const statusPills = usePluginStore((state) => state.statusPills);

  const { t } = useTranslation("plugins");
  const context = usePluginStore((state) => state.contextByChat[sessionId]);
  const owner = plugins.find((p) => p.id === context?.pluginId);
  const pills = statusPills
    .filter((pill) => pill.sessionId === sessionId)
    .flatMap((pill) => {
      const plugin = plugins.find((known) => known.id === pill.pluginId);
      if (
        !plugin ||
        !isPluginActiveInChat({ chatEnabled }, plugin, sessionId)
      ) {
        return [];
      }
      const descriptor = plugin.contributions.statusPills.find(
        (known) => known.id === pill.pillId,
      );
      if (!descriptor) return [];

      return [
        <Badge
          key={`${pill.pluginId}/${pill.pillId}`}
          data-slot="plugin-status-pill"
          variant={pill.tone === "error" ? "destructive" : "secondary"}
          title={descriptor.label}
        >
          <ContributionIcon icon={descriptor.icon} />
          {pill.text ?? descriptor.label}
        </Badge>,
      ];
    });
  return (
    <>
      {context && owner ? (
        <Badge
          data-slot="plugin-context"
          variant="secondary"
          title={t("permissions.chatHistory.detail")}
        >
          {t(`context.${context.state}`, {
            name: pluginDisplayName(owner),
            blocks: context.includedBlocks,
            chars: context.includedChars,
          })}
          {context.state === "active" && context.withheld
            ? t("context.partial")
            : null}
        </Badge>
      ) : null}
      {pills}
    </>
  );
}
