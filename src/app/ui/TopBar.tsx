import {
  IconArrowLeft,
  IconArrowRight,
  IconLayoutSidebar,
  IconLayoutSidebarFilled,
  IconLayoutSidebarRight,
  IconLayoutSidebarRightFilled,
  IconSearch,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/shared/lib/cn";
import { BreadcrumbTrail } from "@/shared/ui/breadcrumb";
import { TopBarIconButton } from "@/shared/ui/top-bar-icon-button";

type TopBarLeadingChromeInset = "compact" | "trafficLights";
export interface TopBarChromeInsets {
  leading: TopBarLeadingChromeInset;
}

interface TopBarProps {
  breadcrumbs: TopBarBreadcrumb[];
  canGoBack?: boolean;
  canGoForward?: boolean;
  className?: string;
  rightRailLabel?: string;
  rightRailOpen?: boolean;
  chromeInsets?: TopBarChromeInsets;
  showRightRailToggle?: boolean;
  sidebarCollapsed?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  onToggleRightRail?: () => void;
  onToggleSidebar?: () => void;
  onSearchClick?: () => void;
}

export interface TopBarBreadcrumb {
  id?: string;
  label: string;
  onClick?: () => void;
}

export function TopBar({
  breadcrumbs,
  canGoBack = false,
  canGoForward = false,
  className,
  rightRailLabel,
  rightRailOpen = false,
  chromeInsets = { leading: "trafficLights" },
  showRightRailToggle = false,
  sidebarCollapsed = false,
  onGoBack,
  onGoForward,
  onToggleRightRail,
  onToggleSidebar,
  onSearchClick,
}: TopBarProps) {
  const { t } = useTranslation("sidebar");
  const current = breadcrumbs.at(-1);
  const showProfileTrail =
    current?.id === "plugin-item" || current?.id === "agent-detail";
  // The product name fills the title slot when no view names the page.
  const topBarTitle =
    breadcrumbs.find((breadcrumb) => breadcrumb.id === "chat-session")?.label ??
    current?.label ??
    t("appName");
  const sidebarLabel = sidebarCollapsed
    ? t("actions.expand")
    : t("actions.collapse");
  const SidebarIcon = sidebarCollapsed
    ? IconLayoutSidebar
    : IconLayoutSidebarFilled;
  const RightRailIcon = rightRailOpen
    ? IconLayoutSidebarRightFilled
    : IconLayoutSidebarRight;
  const leadingSpaceClassName =
    chromeInsets.leading === "trafficLights"
      ? "w-[var(--spacing-app-top-bar-leading)]"
      : "w-4";
  return (
    // The whole top bar is a window drag surface (`deep`). Tauri's drag
    // script exempts semantic controls (buttons, links, roles) automatically,
    // so any interactive content rendered here must use semantic elements, or
    // it will start window drags on click.
    <header
      className={cn(
        "relative grid h-[var(--spacing-app-top-bar)] min-w-0 select-none items-center gap-2 pr-4",
        "grid-cols-[minmax(0,1fr)_auto]",
        className,
      )}
      data-tauri-drag-region="deep"
    >
      <div className="flex min-w-0 items-center gap-2">
        <div className={cn("h-full shrink-0", leadingSpaceClassName)} />
        <div className="flex shrink-0 items-center gap-[var(--spacing-app-top-bar-button-gap)]">
          <TopBarIconButton
            type="button"
            size="icon-top-bar"
            onClick={onToggleSidebar}
            aria-label={sidebarLabel}
            tooltip={sidebarLabel}
          >
            <SidebarIcon aria-hidden="true" />
          </TopBarIconButton>
          <div className="flex items-center gap-0.5">
            <TopBarIconButton
              type="button"
              size="icon-top-bar"
              onClick={onGoBack}
              disabled={!canGoBack}
              aria-label={t("actions.back")}
              tooltip={t("actions.back")}
            >
              <IconArrowLeft aria-hidden="true" />
            </TopBarIconButton>
            <TopBarIconButton
              type="button"
              size="icon-top-bar"
              onClick={onGoForward}
              disabled={!canGoForward}
              aria-label={t("actions.forward")}
              tooltip={t("actions.forward")}
            >
              <IconArrowRight aria-hidden="true" />
            </TopBarIconButton>
          </div>
        </div>
        <div
          data-testid="app-top-bar-title"
          className="block min-w-0 flex-1 truncate pl-2 text-[length:var(--text-app-top-bar-title)] font-normal text-foreground"
        >
          {showProfileTrail ? (
            <BreadcrumbTrail
              variant="top-bar"
              items={breadcrumbs}
              listClassName="[&>li:first-child]:max-w-1/2"
            />
          ) : (
            topBarTitle
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 text-app-top-bar-control-fg [&_svg]:size-[length:var(--text-app-top-bar-icon)]">
        {onSearchClick ? (
          <TopBarIconButton
            type="button"
            size="icon-top-bar"
            onClick={onSearchClick}
            aria-label={t("actions.search")}
            tooltip={t("actions.search")}
          >
            <IconSearch aria-hidden="true" />
          </TopBarIconButton>
        ) : null}
        {showRightRailToggle && (
          <TopBarIconButton
            type="button"
            size="icon-top-bar"
            onClick={onToggleRightRail}
            aria-pressed={rightRailOpen}
            aria-label={rightRailLabel}
            tooltip={rightRailLabel}
            data-right-rail-toggle="true"
          >
            <RightRailIcon aria-hidden="true" />
          </TopBarIconButton>
        )}
      </div>
    </header>
  );
}
