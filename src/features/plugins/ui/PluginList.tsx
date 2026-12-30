import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { RowButton } from "@/shared/ui/row-button";
import type { PluginInfo } from "../api/plugins";
import { PLUGIN_TROUBLES } from "../lib/pluginStatus";
import { pluginDisplayName } from "../stores/pluginStore";
import { PluginFailureAlert, PluginSwitch } from "./PluginControls";
import { PluginIconTile } from "./PluginIconTile";

/** Plugins that need attention, then those that are on, then the rest. */
function rank({ status }: PluginInfo): number {
  if (PLUGIN_TROUBLES[status]) return 0;
  return status === "enabled" ? 1 : 2;
}

function PluginRow({
  plugin,
  focused,
  onOpen,
}: {
  plugin: PluginInfo;
  focused: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation("plugins");
  const factsId = useId();
  const row = useRef<HTMLButtonElement>(null);
  const name = pluginDisplayName(plugin);
  const trouble = PLUGIN_TROUBLES[plugin.status];

  useEffect(() => {
    if (focused) row.current?.focus();
  }, [focused]);

  return (
    <li
      data-slot="plugin-row"
      data-plugin-status={plugin.status}
      className="space-y-2 py-1"
    >
      <div className="flex items-center gap-3">
        <RowButton
          ref={row}
          variant="list"
          className="min-w-0 flex-1"
          aria-label={t("detail.open", { name })}
          aria-describedby={factsId}
          icon={<PluginIconTile plugin={plugin} />}
          label={
            <span id={factsId} className="flex min-w-0 items-center gap-2">
              <span className="truncate">{name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {plugin.version}
              </span>
              {trouble ? (
                <Badge variant="destructive">{t(trouble.labelKey)}</Badge>
              ) : null}
            </span>
          }
          description={plugin.description}
          trailing={
            <ChevronRight
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          }
          onClick={onOpen}
        />
        <PluginSwitch plugin={plugin} />
      </div>
      <PluginFailureAlert plugin={plugin} />
    </li>
  );
}

/** The installed plugins, a line or two each. A row opens its plugin. */
export function PluginList({
  plugins,
  focusedId,
  onOpen,
}: {
  plugins: readonly PluginInfo[];
  /** The plugin the operator came back from. Its row takes the focus. */
  focusedId: string | null;
  onOpen: (pluginId: string) => void;
}) {
  const { t } = useTranslation("plugins");
  const ordered = [...plugins].sort(
    (one, other) =>
      rank(one) - rank(other) ||
      pluginDisplayName(one).localeCompare(pluginDisplayName(other)),
  );

  return (
    <ul aria-label={t("page.title")} className="divide-y divide-border">
      {ordered.map((plugin) => (
        <PluginRow
          key={plugin.id}
          plugin={plugin}
          focused={plugin.id === focusedId}
          onOpen={() => onOpen(plugin.id)}
        />
      ))}
    </ul>
  );
}
