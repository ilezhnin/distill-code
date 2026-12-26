import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { Moon } from "lucide-react";
import { SidebarNavItem } from "@/features/navigation/ui/SidebarNavItem";
import { cn } from "@/shared/lib/cn";
import type { PluginInfo, PluginSidebarViewDescriptor } from "../api/plugins";
import { primaryItem } from "../lib/sidebarViewItems";
import { usePluginSidebarViewItems } from "../stores/pluginSidebarViewStore";
import { usePluginStore } from "../stores/pluginStore";
import { PluginSidebarItemMark } from "../ui/PluginSidebarItemMark";
import { contributionIconComponent } from "./contributionIcon";

const MAX_PREVIEW_ITEMS = 4;

/** One plugin's sidebar view, as the sidebar and the page address it. */
export interface PluginViewTarget {
  pluginId: string;
  viewId: string;
  itemId?: string;
}

function Preview({
  plugin,
  view,
  onOpen,
}: {
  plugin: PluginInfo;
  view: PluginSidebarViewDescriptor;
  onOpen: (itemId?: string) => void;
}) {
  const { t } = useTranslation("plugins");
  const entry = usePluginSidebarViewItems(plugin.id, view);
  const items = entry?.items ?? [];
  if (items.length === 0) return null;
  const first = primaryItem(items) ?? items[0];
  const shown = [first, ...items.filter((item) => item !== first)].slice(
    0,
    MAX_PREVIEW_ITEMS,
  );
  const more = items.length - shown.length;
  const rowClass = cn(
    "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs",
    "outline-none transition-colors hover:bg-accent focus-visible:ring-1 focus-visible:ring-sidebar-ring",
  );
  return (
    <div data-slot="plugin-sidebar-preview" className="mx-1.5 mt-0.5 mb-1 pl-4">
      {shown.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-label={t("sidebarView.openPreview", {
            label: view.label,
            name: item.name,
          })}
          className={rowClass}
          onClick={() => onOpen(item.id)}
        >
          <PluginSidebarItemMark item={item} size="xs" />
          <span className="min-w-0 flex-1 truncate">{item.name}</span>
          {item.count !== undefined && (
            <span
              title={t("sidebarView.messages", { count: item.count })}
              className="shrink-0 text-[10px] tabular-nums text-muted-foreground"
            >
              {item.count}
            </span>
          )}
          {item.quiet && (
            <Moon
              aria-hidden="true"
              className="size-3 shrink-0 text-muted-foreground"
            />
          )}
        </button>
      ))}
      {more > 0 && (
        <button type="button" className={rowClass} onClick={() => onOpen()}>
          {t("sidebarView.more", { count: more })}
        </button>
      )}
    </div>
  );
}

/**
 * The sidebar entries of the views that running plugins contribute. An entry
 * is there only while its plugin runs. A view that asks for a preview shows
 * its first items under the entry while the sidebar is open.
 */
export function PluginSidebarNav({
  active,
  collapsed,
  labelTransition,
  labelVisible,
  onOpen,
}: {
  active: PluginViewTarget | null;
  collapsed: boolean;
  labelTransition: string;
  labelVisible: boolean;
  onOpen?: (target: PluginViewTarget) => void;
}) {
  const plugins = usePluginStore((state) => state.plugins);
  return (
    <>
      {plugins
        .filter((plugin) => plugin.status === "enabled")
        .flatMap((plugin) =>
          plugin.contributions.sidebarViews.map((view) => {
            const target = { pluginId: plugin.id, viewId: view.id };
            const open = () => onOpen?.(target);
            return (
              <Fragment key={`${plugin.id}/${view.id}`}>
                <SidebarNavItem
                  navId={`plugin-view-${plugin.id}-${view.id}`}
                  icon={contributionIconComponent(view.icon)}
                  label={view.label}
                  collapsed={collapsed}
                  labelTransition={labelTransition}
                  labelVisible={labelVisible}
                  isActive={
                    active?.pluginId === plugin.id && active.viewId === view.id
                  }
                  onClick={open}
                />
                {view.previewInSidebar && !collapsed ? (
                  <Preview
                    plugin={plugin}
                    view={view}
                    onOpen={(itemId) =>
                      onOpen?.(itemId ? { ...target, itemId } : target)
                    }
                  />
                ) : null}
              </Fragment>
            );
          }),
        )}
    </>
  );
}
