import { useEffect, useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { IconChevronRight } from "@tabler/icons-react";
import { Moon } from "lucide-react";
import type { AppView } from "@/app/AppShell";
import { SidebarNavItem } from "@/features/navigation/ui/SidebarNavItem";
import {
  sidebarExpanded,
  saveSidebarDisclosure,
} from "@/shared/preferences/rootSettings";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { CollapseReveal } from "@/shared/ui/collapse-reveal";
import { SIDEBAR_ROW_ACTIVE_CLASS } from "@/shared/ui/sidebar-tokens";
import type { PluginInfo, PluginSidebarViewDescriptor } from "../api/plugins";
import { isHidden, useSidebarVisibility } from "../lib/sidebarPrivacy";
import { primaryItem } from "../lib/sidebarViewItems";
import {
  useSidebarItemChat,
  type SidebarChatHandlers,
} from "../lib/useSidebarItemChat";
import {
  sidebarViewKey,
  usePluginSidebarViewItems,
} from "../stores/pluginSidebarViewStore";
import { usePluginStore } from "../stores/pluginStore";
import { PluginSidebarItemMark } from "../ui/PluginSidebarItemMark";
import { PluginSidebarVisibilityMenu } from "../ui/PluginSidebarVisibilityDialog";
import { contributionIconComponent } from "./contributionIcon";

const MAX_PREVIEW_ITEMS = 4;

/** One plugin's sidebar view, as the sidebar and the page address it. */
export interface PluginViewTarget {
  pluginId: string;
  viewId: string;
  itemId?: string;
}

interface SidebarChatProps {
  chat?: SidebarChatHandlers;
  activeSessionId?: string | null;
  activeView?: AppView;
}

function PreviewGroup({
  children,
  chat,
  activeSessionId,
  activeView,
  plugin,
  view,
  onOpen,
}: {
  children: ReactNode;
  plugin: PluginInfo;
  view: PluginSidebarViewDescriptor;
  onOpen: (itemId?: string) => void;
} & SidebarChatProps) {
  const { t } = useTranslation("plugins");
  const listId = useId();
  const key = sidebarViewKey(plugin.id, view.id);
  const [failure, setFailure] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(() => sidebarExpanded(key));
  const failed = t("sidebarView.saveFailed");
  useEffect(() => {
    const read = () => setExpanded(sidebarExpanded(key));
    window.addEventListener("storage", read);
    void saveSidebarDisclosure(key).catch(() => setFailure(failed));
    return () => window.removeEventListener("storage", read);
  }, [key, failed]);
  const { startChat, starting } = useSidebarItemChat(
    plugin,
    view,
    chat,
    setFailure,
  );
  const entry = usePluginSidebarViewItems(plugin.id, view);
  const visibility = useSidebarVisibility(plugin.id, view.id);
  const allItems = entry?.items ?? [];
  const items = allItems.filter((item) => !isHidden(visibility, item.id));
  const toggleLabel = expanded
    ? t("sidebarView.collapsePreview", { label: view.label })
    : t("sidebarView.expandPreview", { label: view.label });
  const first = primaryItem(items) ?? items[0];
  const shown = first
    ? [first, ...items.filter((item) => item !== first)].slice(
        0,
        MAX_PREVIEW_ITEMS,
      )
    : [];
  const more = items.length - shown.length;
  const rowClass = cn(
    "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs",
    "outline-none transition-colors hover:bg-accent focus-visible:ring-1 focus-visible:ring-sidebar-ring",
  );
  return (
    <>
      <div className="group/section-header flex items-center">
        <div className="min-w-0 flex-1">{children}</div>
        <PluginSidebarVisibilityMenu
          pluginId={plugin.id}
          viewId={view.id}
          items={allItems}
          sidebarLabel={view.label}
          onFailure={setFailure}
        />
        {items.length > 0 && (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={toggleLabel}
            title={toggleLabel}
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => {
              setFailure(null);
              void saveSidebarDisclosure(key, !expanded).catch(() =>
                setFailure(failed),
              );
            }}
          >
            <IconChevronRight
              aria-hidden="true"
              className={cn(
                "transition-transform duration-300 motion-reduce:transition-none",
                expanded && "rotate-90",
              )}
            />
          </Button>
        )}
      </div>
      {failure && (
        <p role="alert" className="px-2 text-xs text-destructive">
          {failure}
        </p>
      )}
      {items.length > 0 && (
        <CollapseReveal id={listId} open={expanded}>
          <div
            data-slot="plugin-sidebar-preview"
            className="mx-1.5 mt-0.5 mb-1 pl-4"
          >
            {shown.map((item) => {
              const selected =
                activeView === "chat" &&
                !!item.chatId &&
                activeSessionId === item.chatId;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={t("sidebarView.openPreview", {
                    label: view.label,
                    name: item.name,
                  })}
                  className={cn(rowClass, selected && SIDEBAR_ROW_ACTIVE_CLASS)}
                  aria-current={selected ? "page" : undefined}
                  aria-busy={starting === item.id}
                  disabled={starting !== null}
                  onClick={() => {
                    if (view.startChatCommand || item.chatId) {
                      void startChat(item);
                    } else {
                      onOpen(item.id);
                    }
                  }}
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
              );
            })}
            {more > 0 && (
              <button
                type="button"
                className={rowClass}
                onClick={() => onOpen()}
              >
                {t("sidebarView.more", { count: more })}
              </button>
            )}
          </div>
        </CollapseReveal>
      )}
    </>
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
  ...chatProps
}: {
  active: PluginViewTarget | null;
  collapsed: boolean;
  labelTransition: string;
  labelVisible: boolean;
  onOpen?: (target: PluginViewTarget) => void;
} & SidebarChatProps) {
  const plugins = usePluginStore((state) => state.plugins);
  return (
    <>
      {plugins
        .filter((plugin) => plugin.status === "enabled")
        .flatMap((plugin) =>
          plugin.contributions.sidebarViews.map((view) => {
            const target = { pluginId: plugin.id, viewId: view.id };
            const key = sidebarViewKey(plugin.id, view.id);
            const row = (
              <SidebarNavItem
                key={key}
                navId={`plugin-view-${plugin.id}-${view.id}`}
                icon={contributionIconComponent(view.icon)}
                label={view.label}
                collapsed={collapsed}
                labelTransition={labelTransition}
                labelVisible={labelVisible}
                isActive={
                  active?.pluginId === plugin.id && active.viewId === view.id
                }
                onClick={() => onOpen?.(target)}
              />
            );
            if (!view.previewInSidebar || collapsed) return row;
            return (
              <PreviewGroup
                key={key}
                plugin={plugin}
                view={view}
                {...chatProps}
                onOpen={(itemId) =>
                  onOpen?.(itemId ? { ...target, itemId } : target)
                }
              >
                {row}
              </PreviewGroup>
            );
          }),
        )}
    </>
  );
}
