import {
  Fragment,
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ComponentProps,
  type KeyboardEventHandler,
  type ReactNode,
  type Ref,
} from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpCircle, MoreHorizontal, Pause } from "lucide-react";
import type { SidebarChatHandlers } from "@/features/plugins/lib/useSidebarItemChat";
import type { AppView } from "@/app/AppShell";
import { PaneSurface } from "@/app/layout/panes/paneChrome";
import type { BenchmarkProgress } from "@/features/benchmarks/lib/benchmarkActivity";
import {
  BENCHMARK_SECTIONS,
  type BenchmarkSection,
} from "@/features/benchmarks/lib/benchmarkNavigation";
import { SIDEBAR_SECTION_HEADER_ACTION_REVEAL_CLASS } from "@/features/sessions/ui/session-list/SidebarSectionHeader";
import { requestOpenSettings } from "@/features/settings/lib/settingsEvents";
import {
  DEFAULT_SETTINGS_SECTION,
  type SETTINGS_SECTIONS,
  type SectionId,
} from "@/features/settings/ui/settingsSections";
import {
  PluginSidebarNav,
  type PluginViewTarget,
} from "@/features/plugins/contributions/PluginSidebarNav";
import { cn } from "@/shared/lib/cn";
import {
  saveSidebarDisclosure,
  sidebarExpanded,
} from "@/shared/preferences/rootSettings";
import { Button } from "@/shared/ui/button";
import { CollapseReveal } from "@/shared/ui/collapse-reveal";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Spinner } from "@/shared/ui/spinner";
import {
  SIDEBAR_PANEL_ELEVATED_HOVER_SHADOW_CLASS,
  SIDEBAR_PANEL_ELEVATED_SHADOW_CLASS,
  SIDEBAR_PRIMARY_NAV_TOP_INSET_CLASS,
  SIDEBAR_SECTION_DIVIDER_INSET_CLASS,
} from "@/shared/ui/sidebar-tokens";
import { SidebarNavItem } from "./SidebarNavItem";
import { SidebarNavSubItem } from "./SidebarNavSubItem";
import {
  SidebarNavAgentsIcon,
  SidebarNavHomeIcon,
  SidebarNavSettingsIcon,
  SidebarNavSkillsIcon,
  SidebarNavBenchmarksIcon,
} from "./sidebarNavIcons";
import { SidebarPinnedSection } from "./SidebarPinnedSection";

const BENCHMARKS_DISCLOSURE_KEY = "benchmarks";

type SidebarNavItemIcon = NonNullable<
  ComponentProps<typeof SidebarNavItem>["icon"]
>;

interface PrimaryNavigationSurfaceProps {
  activeBenchmarkSection?: BenchmarkSection;
  /** Progress retained while benchmarks run or a campaign is paused. */
  benchmarkProgress?: BenchmarkProgress | null;
  activeSettingsSection?: SectionId;
  activeView?: AppView;
  /** The plugin's page that is open, while one is. */
  activePluginView?: PluginViewTarget | null;
  pluginChat?: SidebarChatHandlers;
  activeSessionId?: string | null;
  agentUpdatesAvailable: boolean;
  bottomMaskStyle: CSSProperties;
  topMaskStyle: CSSProperties;
  bothEdgeMaskStyle: CSSProperties;
  elevatedShadow?: boolean;
  isSecondarySurface: boolean;
  labelTransition: string;
  mainNavRef: Ref<HTMLElement>;
  navCollapsed: boolean;
  navLabelVisible: boolean;
  onKeyDown: KeyboardEventHandler<HTMLElement>;
  onBenchmarkSectionSelect?: (section: BenchmarkSection) => void;
  onNavigate?: (view: AppView) => void;
  onOpenPluginView?: (target: PluginViewTarget) => void;
  onSettingsClick?: () => void;
  onSettingsSectionChange?: (section: SectionId) => void;
  renderInlineSessionList?: () => ReactNode;
  secondaryNavRef: Ref<HTMLElement>;
  settingsSections: readonly (typeof SETTINGS_SECTIONS)[number][];
  showBottomMask: boolean;
  showTopMask: boolean;
  showSecondaryBottomMask: boolean;
  width: number;
}

export const PrimaryNavigationSurface = forwardRef<
  HTMLDivElement,
  PrimaryNavigationSurfaceProps
>(function PrimaryNavigationSurface(
  {
    activeBenchmarkSection = "leaderboard",
    benchmarkProgress,
    activeSettingsSection = DEFAULT_SETTINGS_SECTION,
    activeView = "home",
    activePluginView = null,
    pluginChat,
    activeSessionId,
    agentUpdatesAvailable,
    bottomMaskStyle,
    topMaskStyle,
    bothEdgeMaskStyle,
    elevatedShadow = false,
    isSecondarySurface,
    labelTransition,
    mainNavRef,
    navCollapsed,
    navLabelVisible,
    onKeyDown,
    onBenchmarkSectionSelect,
    onNavigate,
    onOpenPluginView,
    onSettingsClick,
    onSettingsSectionChange,
    renderInlineSessionList,
    secondaryNavRef,
    settingsSections,
    showBottomMask,
    showTopMask,
    showSecondaryBottomMask,
    width,
  },
  ref,
) {
  const { t } = useTranslation(["sidebar", "settings", "benchmarks"]);
  const benchmarksListId = useId();
  const [benchmarksOpen, setBenchmarksOpen] = useState(() =>
    sidebarExpanded(BENCHMARKS_DISCLOSURE_KEY, false),
  );
  const pendingBenchmarksWrite = useRef<Promise<void> | null>(null);
  useEffect(() => {
    const read = () => {
      if (!pendingBenchmarksWrite.current) {
        setBenchmarksOpen(sidebarExpanded(BENCHMARKS_DISCLOSURE_KEY, false));
      }
    };
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
  }, []);
  const setBenchmarksDisclosure = (next: boolean) => {
    setBenchmarksOpen(next);
    const write = saveSidebarDisclosure(BENCHMARKS_DISCLOSURE_KEY, next);
    pendingBenchmarksWrite.current = write;
    void write
      .catch(() => {})
      .finally(() => {
        if (pendingBenchmarksWrite.current !== write) return;
        pendingBenchmarksWrite.current = null;
        setBenchmarksOpen(sidebarExpanded(BENCHMARKS_DISCLOSURE_KEY, false));
      });
  };
  const benchmarksExpanded = !navCollapsed && benchmarksOpen;
  const handleBenchmarksClick = () => {
    if (activeView !== "benchmarks") {
      if (!benchmarksOpen) {
        setBenchmarksDisclosure(true);
      }
      onNavigate?.("benchmarks");
      return;
    }
    setBenchmarksDisclosure(!benchmarksOpen);
  };
  const mainNavItems: readonly {
    id: AppView;
    label: string;
    icon: SidebarNavItemIcon;
  }[] = [
    { id: "agents", label: t("navigation.agents"), icon: SidebarNavAgentsIcon },
    { id: "skills", label: t("navigation.skills"), icon: SidebarNavSkillsIcon },
    {
      id: "benchmarks",
      label: t("navigation.benchmarks"),
      icon: SidebarNavBenchmarksIcon,
    },
  ];

  return (
    <PaneSurface
      ref={ref}
      testId="sidebar-primary-nav-panel"
      className={cn(
        "transition-[height,box-shadow] duration-200 ease-out",
        // A group hover on the shell invalidates styles for every chat row.
        elevatedShadow
          ? SIDEBAR_PANEL_ELEVATED_SHADOW_CLASS
          : SIDEBAR_PANEL_ELEVATED_HOVER_SHADOW_CLASS,
      )}
      fullHeight
      width={width}
    >
      <div
        className={cn("flex-shrink-0", SIDEBAR_PRIMARY_NAV_TOP_INSET_CLASS)}
        aria-hidden="true"
      />

      <div className="relative min-h-0 flex-1 overflow-hidden">
        <div
          className={cn(
            "absolute inset-0 flex flex-col transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none",
            isSecondarySurface
              ? "pointer-events-none -translate-x-full opacity-0"
              : "translate-x-0 opacity-100",
          )}
          inert={isSecondarySurface ? true : undefined}
          aria-hidden={isSecondarySurface}
        >
          <nav
            ref={mainNavRef}
            onKeyDown={onKeyDown}
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1.5 py-1 pb-1 scrollbar-none"
            style={
              showTopMask && showBottomMask
                ? bothEdgeMaskStyle
                : showTopMask
                  ? topMaskStyle
                  : showBottomMask
                    ? bottomMaskStyle
                    : undefined
            }
            aria-label={t("navigation.main")}
          >
            <div className="relative z-10 space-y-0">
              <SidebarNavItem
                testId="nav-home"
                navId="home"
                icon={SidebarNavHomeIcon}
                label={t("navigation.home")}
                collapsed={navCollapsed}
                labelTransition={labelTransition}
                labelVisible={navLabelVisible}
                isActive={activeView === "home"}
                onClick={() => onNavigate?.("home")}
              />

              {mainNavItems.map((item) => {
                const hasSections = item.id === "benchmarks" && !navCollapsed;
                // While the list is open its section carries the highlight,
                // the way a project's selected chat does; when collapsed the
                // parent row carries it.
                const isActive =
                  activeView === item.id &&
                  !(hasSections && benchmarksExpanded);
                const navButton = (
                  <SidebarNavItem
                    navId={item.id}
                    icon={item.icon}
                    label={item.label}
                    collapsed={navCollapsed}
                    labelTransition={labelTransition}
                    labelVisible={navLabelVisible}
                    isActive={isActive}
                    listId={hasSections ? benchmarksListId : undefined}
                    listExpanded={hasSections ? benchmarksExpanded : undefined}
                    onListExpandedChange={
                      hasSections ? setBenchmarksDisclosure : undefined
                    }
                    onClick={
                      hasSections
                        ? handleBenchmarksClick
                        : () => onNavigate?.(item.id)
                    }
                    trailingIcon={
                      item.id === "benchmarks" && benchmarkProgress ? (
                        <span className="inline-flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
                          {benchmarkProgress.paused ? (
                            <Pause aria-hidden="true" className="size-3" />
                          ) : (
                            <Spinner
                              decorative
                              className="size-3 text-chart-1"
                            />
                          )}
                          {benchmarkProgress.settled}/{benchmarkProgress.total}
                        </span>
                      ) : undefined
                    }
                    trailingLabel={
                      item.id === "benchmarks" && benchmarkProgress
                        ? [
                            benchmarkProgress.paused
                              ? t("benchmarks:states.paused")
                              : null,
                            t("benchmarks:activity.sidebar", {
                              settled: benchmarkProgress.settled,
                              total: benchmarkProgress.total,
                            }),
                          ]
                            .filter(Boolean)
                            .join(" · ")
                        : undefined
                    }
                  />
                );
                return (
                  <Fragment key={item.id}>
                    {hasSections ? (
                      <div className="group/section-header flex items-center">
                        <div className="min-w-0 flex-1">{navButton}</div>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              flush
                              className={cn(
                                "size-5 shrink-0",
                                SIDEBAR_SECTION_HEADER_ACTION_REVEAL_CLASS,
                              )}
                              aria-label={t("sidebar:menu.optionsFor", {
                                label: item.label,
                              })}
                            >
                              <MoreHorizontal
                                aria-hidden="true"
                                className="size-4"
                              />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onSelect={() => requestOpenSettings("benchmarks")}
                            >
                              {t("benchmarks:actions.settings")}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    ) : (
                      navButton
                    )}
                    {hasSections ? (
                      <CollapseReveal
                        id={benchmarksListId}
                        open={benchmarksExpanded}
                      >
                        <div data-sidebar-benchmark-sections>
                          {BENCHMARK_SECTIONS.map((section) => (
                            <SidebarNavSubItem
                              key={section}
                              navId={`benchmarks-${section}`}
                              label={t(`benchmarks:sections.${section}`)}
                              isActive={
                                activeView === "benchmarks" &&
                                benchmarksExpanded &&
                                activeBenchmarkSection === section
                              }
                              onClick={() =>
                                onBenchmarkSectionSelect?.(section)
                              }
                            />
                          ))}
                        </div>
                      </CollapseReveal>
                    ) : null}
                    {item.id === "skills" ? (
                      <PluginSidebarNav
                        active={
                          activeView === "plugin-view" ? activePluginView : null
                        }
                        collapsed={navCollapsed}
                        labelTransition={labelTransition}
                        labelVisible={navLabelVisible}
                        onOpen={onOpenPluginView}
                        chat={pluginChat}
                        activeSessionId={activeSessionId}
                        activeView={activeView}
                      />
                    ) : null}
                  </Fragment>
                );
              })}
            </div>

            {!navCollapsed && <SidebarPinnedSection />}

            {renderInlineSessionList?.()}
          </nav>
          <div className="flex-shrink-0 px-1.5 py-1.5">
            <div
              aria-hidden="true"
              className={cn(
                "mb-1.5 h-px bg-border/70",
                SIDEBAR_SECTION_DIVIDER_INSET_CLASS,
              )}
            />
            <SidebarNavItem
              testId="nav-settings"
              navId="settings"
              icon={SidebarNavSettingsIcon}
              label={t("settings:title")}
              collapsed={navCollapsed}
              labelTransition={labelTransition}
              labelVisible={navLabelVisible}
              isActive={activeView === "settings"}
              onClick={() => onSettingsClick?.()}
            />
          </div>
        </div>

        <div
          className={cn(
            "absolute inset-0 flex flex-col transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none",
            isSecondarySurface
              ? "translate-x-0 opacity-100"
              : "pointer-events-none translate-x-full opacity-0",
          )}
          inert={!isSecondarySurface ? true : undefined}
          aria-hidden={!isSecondarySurface}
        >
          <nav
            ref={secondaryNavRef}
            onKeyDown={onKeyDown}
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1.5 py-1 pb-1 scrollbar-none"
            style={showSecondaryBottomMask ? bottomMaskStyle : undefined}
            aria-label={t("settings:navigationLabel")}
          >
            <div className="space-y-0">
              {settingsSections.map((item) => {
                const showUpdate =
                  item.id === "providers" && agentUpdatesAvailable;
                return (
                  <SidebarNavItem
                    key={item.id}
                    navId={`settings-${item.id}`}
                    icon={item.icon}
                    label={t(`settings:${item.labelKey}`)}
                    collapsed={navCollapsed}
                    labelTransition={labelTransition}
                    labelVisible={navLabelVisible}
                    isActive={activeSettingsSection === item.id}
                    onClick={() => onSettingsSectionChange?.(item.id)}
                    trailingIcon={
                      showUpdate ? (
                        <ArrowUpCircle
                          aria-hidden="true"
                          className="size-3.5 text-warning"
                        />
                      ) : undefined
                    }
                    trailingLabel={
                      showUpdate
                        ? t("settings:nav.providersUpdateAvailable")
                        : undefined
                    }
                  />
                );
              })}
            </div>
          </nav>
        </div>
      </div>
    </PaneSurface>
  );
});
