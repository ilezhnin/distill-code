import { useEffect, useId, useRef, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { Moon } from "lucide-react";
import type { AppView } from "@/app/AppShell";
import { SidebarNavItem } from "@/features/navigation/ui/SidebarNavItem";
import {
  sidebarExpanded,
  saveSidebarDisclosure,
} from "@/shared/preferences/rootSettings";
import { SidebarNavSubItem } from "@/features/navigation/ui/SidebarNavSubItem";
import { DropdownMenuItem } from "@/shared/ui/dropdown-menu";
import { CollapseReveal } from "@/shared/ui/collapse-reveal";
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
  header,
  isGalleryActive,
  chat,
  activeSessionId,
  activeView,
  plugin,
  view,
  onOpen,
}: {
  header: Omit<ComponentProps<typeof SidebarNavItem>, "onClick">;
  isGalleryActive: boolean;
  plugin: PluginInfo;
  view: PluginSidebarViewDescriptor;
  onOpen: (itemId?: string) => void;
} & SidebarChatProps) {
  const { t } = useTranslation("plugins");
  const listId = useId();
  const key = sidebarViewKey(plugin.id, view.id);
  const [failure, setFailure] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(() => sidebarExpanded(key));
  const pendingWrite = useRef<Promise<void> | null>(null);
  const failed = t("sidebarView.saveFailed");
  useEffect(() => {
    const read = () => {
      if (!pendingWrite.current) setExpanded(sidebarExpanded(key));
    };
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
  const setDisclosure = (next: boolean) => {
    setFailure(null);
    setExpanded(next);
    const write = saveSidebarDisclosure(key, next);
    pendingWrite.current = write;
    void write
      .catch(() => setFailure(failed))
      .finally(() => {
        if (pendingWrite.current !== write) return;
        pendingWrite.current = null;
        setExpanded(sidebarExpanded(key));
      });
  };
  const handleHeaderClick = () => {
    if (!isGalleryActive) {
      if (!expanded) {
        setDisclosure(true);
      }
      onOpen();
      return;
    }
    setDisclosure(!expanded);
  };
  return (
    <>
      <div className="group/section-header flex items-center">
        <div className="min-w-0 flex-1">
          <SidebarNavItem
            {...header}
            listId={listId}
            listExpanded={expanded}
            onListExpandedChange={setDisclosure}
            title={
              isGalleryActive
                ? toggleLabel
                : t("sidebarView.viewItem", { name: view.label })
            }
            onClick={handleHeaderClick}
          />
        </div>
        <PluginSidebarVisibilityMenu
          pluginId={plugin.id}
          viewId={view.id}
          items={allItems}
          sidebarLabel={view.label}
          onFailure={setFailure}
        >
          <DropdownMenuItem onSelect={() => onOpen()}>
            {t("sidebarView.viewItem", { name: view.label })}
          </DropdownMenuItem>
        </PluginSidebarVisibilityMenu>
      </div>
      {failure && (
        <p role="alert" className="px-2 text-xs text-destructive">
          {failure}
        </p>
      )}
      <CollapseReveal id={listId} open={expanded}>
        {items.length > 0 && (
          <div data-slot="plugin-sidebar-preview">
            {shown.map((item) => {
              const selected =
                activeView === "chat" &&
                !!item.chatId &&
                activeSessionId === item.chatId;
              return (
                <SidebarNavSubItem
                  key={item.id}
                  label={item.name}
                  ariaLabel={t("sidebarView.openPreview", {
                    label: view.label,
                    name: item.name,
                  })}
                  isActive={selected}
                  busy={starting === item.id}
                  disabled={starting !== null}
                  leading={<PluginSidebarItemMark item={item} size="xs" />}
                  trailing={
                    item.quiet && (
                      <Moon
                        aria-hidden="true"
                        className="size-3 shrink-0 text-muted-foreground"
                      />
                    )
                  }
                  onClick={() => {
                    if (view.startChatCommand || item.chatId) {
                      void startChat(item);
                    } else {
                      onOpen(item.id);
                    }
                  }}
                />
              );
            })}
            {more > 0 && (
              <SidebarNavSubItem
                label={t("sidebarView.more", { count: more })}
                isActive={false}
                onClick={() => onOpen()}
              />
            )}
          </div>
        )}
      </CollapseReveal>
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
            const header = {
              navId: `plugin-view-${plugin.id}-${view.id}`,
              icon: contributionIconComponent(view.icon),
              label: view.label,
              collapsed,
              labelTransition,
              labelVisible,
              isActive:
                active?.pluginId === plugin.id && active.viewId === view.id,
            };
            if (!view.previewInSidebar || collapsed)
              return (
                <SidebarNavItem
                  key={key}
                  {...header}
                  onClick={() => onOpen?.(target)}
                />
              );
            const isGalleryActive =
              active?.pluginId === plugin.id &&
              active.viewId === view.id &&
              !active.itemId;
            return (
              <PreviewGroup
                key={key}
                header={header}
                isGalleryActive={isGalleryActive}
                plugin={plugin}
                view={view}
                {...chatProps}
                onOpen={(itemId) =>
                  onOpen?.(itemId ? { ...target, itemId } : target)
                }
              />
            );
          }),
        )}
    </>
  );
}
