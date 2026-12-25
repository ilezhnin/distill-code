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

/** How many other items the preview shows as marks before it counts them. */
const MAX_PREVIEW_MARKS = 3;

/** One plugin's sidebar view, as the sidebar and the page address it. */
export interface PluginViewTarget {
  pluginId: string;
  viewId: string;
}

function Preview({
  plugin,
  view,
  onOpen,
}: {
  plugin: PluginInfo;
  view: PluginSidebarViewDescriptor;
  onOpen: () => void;
}) {
  const { t } = useTranslation("plugins");
  const entry = usePluginSidebarViewItems(plugin.id, view);
  const items = entry?.items ?? [];
  if (items.length === 0) return null;
  const first = primaryItem(items) ?? items[0];
  const others = items.filter((item) => item !== first);
  const shown = others.slice(0, MAX_PREVIEW_MARKS);
  const more = others.length - shown.length;
  return (
    <button
      type="button"
      data-slot="plugin-sidebar-preview"
      aria-label={t("sidebarView.openPreview", {
        label: view.label,
        name: first.name,
      })}
      className={cn(
        "mx-1.5 mt-0.5 mb-1 flex w-[calc(100%-0.75rem)] items-center gap-2 rounded-md border bg-background/60 px-2 py-1.5 text-left",
        "outline-none transition-colors hover:bg-accent focus-visible:ring-1 focus-visible:ring-sidebar-ring",
      )}
      onClick={onOpen}
    >
      <PluginSidebarItemMark item={first} size="xs" />
      <span className="min-w-0 flex-1 truncate text-xs font-medium">
        {first.name}
      </span>
      {first.count !== undefined ? (
        <span
          title={t("sidebarView.messages", { count: first.count })}
          className="shrink-0 text-[10px] tabular-nums text-muted-foreground"
        >
          {first.count}
        </span>
      ) : null}
      {first.quiet ? (
        <Moon
          aria-hidden="true"
          className="size-3 shrink-0 text-muted-foreground"
        />
      ) : null}
      {shown.length > 0 ? (
        <span className="flex shrink-0 items-center -space-x-1.5">
          {shown.map((item) => (
            <PluginSidebarItemMark
              key={item.id}
              item={item}
              size="xs"
              className="ring-1 ring-background"
            />
          ))}
          {more > 0 ? (
            <span className="pl-2.5 text-[10px] tabular-nums text-muted-foreground">
              {t("sidebarView.more", { count: more })}
            </span>
          ) : null}
        </span>
      ) : null}
    </button>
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
                  <Preview plugin={plugin} view={view} onOpen={open} />
                ) : null}
              </Fragment>
            );
          }),
        )}
    </>
  );
}
