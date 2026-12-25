import type { PluginInfo } from "../api/plugins";
import { ContributionIcon } from "../contributions/contributionIcon";

/** A plugin's mark: the first icon among the things it adds to the app. */
export function PluginIconTile({ plugin }: { plugin: PluginInfo }) {
  const { sidebarViews, chatToolbarToggles, messageActions, statusPills } =
    plugin.contributions;
  const icon = [
    ...sidebarViews,
    ...chatToolbarToggles,
    ...messageActions,
    ...statusPills,
  ].find((contribution) => contribution.icon)?.icon;

  return (
    <span
      data-slot="plugin-icon-tile"
      className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
    >
      <ContributionIcon icon={icon} className="size-4" />
    </span>
  );
}
