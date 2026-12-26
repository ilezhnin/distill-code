import { useTranslation } from "react-i18next";
import { Eye, Moon, Star, Trash2 } from "lucide-react";
import { AgentTileButton } from "@/shared/ui/agent-tile-button";
import { Badge } from "@/shared/ui/badge";
import { DropdownMenuItem } from "@/shared/ui/dropdown-menu";
import { PortraitTile, PortraitTileMenu } from "@/shared/ui/portrait-tile";
import type { PluginSidebarItem } from "../lib/sidebarViewItems";
import { PluginSidebarItemMark } from "./PluginSidebarItemMark";

export interface SidebarItemActions {
  item: PluginSidebarItem;
  busy: boolean;
  starting: boolean;
  onChat: () => void;
  onPrimary?: () => void;
  onDelete?: () => void;
}

export function ItemBadges({ item }: { item: PluginSidebarItem }) {
  const { t } = useTranslation("plugins");
  if (!item.primary && !item.quiet && item.count === undefined) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {item.primary && (
        <Badge variant="secondary">{t("sidebarView.primaryBadge")}</Badge>
      )}
      {item.count !== undefined && (
        <span className="text-xs tabular-nums text-muted-foreground">
          {t("sidebarView.messages", { count: item.count })}
        </span>
      )}
      {item.quiet && (
        <span
          role="img"
          title={t("sidebarView.quiet")}
          aria-label={t("sidebarView.quiet")}
          className="inline-flex text-muted-foreground"
        >
          <Moon aria-hidden="true" className="size-3.5" />
        </span>
      )}
    </div>
  );
}

export function PluginSidebarItemCard({
  item,
  busy,
  starting,
  onChat,
  onPrimary,
  onDelete,
  onView,
}: SidebarItemActions & { onView: () => void }) {
  const { t } = useTranslation("plugins");
  const name = item.name;
  return (
    <PortraitTile
      title={name}
      description={item.subtitle}
      onOpen={onView}
      portrait={<PluginSidebarItemMark item={item} />}
      badges={<ItemBadges item={item} />}
      actions={
        <>
          <AgentTileButton
            type="button"
            size="sm"
            className="pointer-events-auto"
            aria-label={t("sidebarView.viewItem", { name })}
            onClick={onView}
          >
            {t("sidebarView.view")}
          </AgentTileButton>
          <AgentTileButton
            type="button"
            size="sm"
            className="pointer-events-auto"
            aria-label={t("sidebarView.startChatWith", { name })}
            onClick={onChat}
            disabled={busy}
            feedbackState={starting ? "loading" : "idle"}
            loadingLabel={t("sidebarView.starting")}
          >
            {t("sidebarView.chat")}
          </AgentTileButton>
        </>
      }
      menu={
        <PortraitTileMenu label={t("sidebarView.options", { name })}>
          <DropdownMenuItem onSelect={onView}>
            <Eye />
            {t("sidebarView.view")}
          </DropdownMenuItem>
          {onPrimary && (
            <DropdownMenuItem disabled={busy} onSelect={onPrimary}>
              <Star />
              {t("sidebarView.makePrimary")}
            </DropdownMenuItem>
          )}
          {onDelete && (
            <DropdownMenuItem
              disabled={busy}
              variant="destructive"
              onSelect={onDelete}
            >
              <Trash2 />
              {t("sidebarView.delete")}
            </DropdownMenuItem>
          )}
        </PortraitTileMenu>
      }
    />
  );
}
