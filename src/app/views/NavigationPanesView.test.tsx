import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppView } from "@/app/AppShell";
import type { BenchmarkSection } from "@/features/benchmarks/lib/benchmarkNavigation";
import type { PluginInfo } from "@/features/plugins/api/plugins";
import type { PluginViewTarget } from "@/features/plugins/contributions/PluginSidebarNav";
import {
  resetPluginStore,
  usePluginStore,
} from "@/features/plugins/stores/pluginStore";
import enAgents from "@/shared/i18n/locales/en/agents.json";
import enSearch from "@/shared/i18n/locales/en/search.json";
import enSidebar from "@/shared/i18n/locales/en/sidebar.json";
import esAgents from "@/shared/i18n/locales/es/agents.json";
import esSearch from "@/shared/i18n/locales/es/search.json";
import esSidebar from "@/shared/i18n/locales/es/sidebar.json";
import { NavigationPanesView } from "./NavigationPanesView";

vi.mock("@/features/providers/hooks/useAgentUpdatesAvailable", () => ({
  useAgentUpdatesAvailable: () => false,
}));

vi.mock("@/features/sessions/capabilities/SessionListCapability", () => ({
  SessionListCapability: () => null,
}));

function renderSidebar({
  activeView,
  activeBenchmarkSection = "leaderboard",
  onNavigate = vi.fn(),
  onBenchmarkSectionSelect = vi.fn(),
}: {
  activeView: AppView;
  activeBenchmarkSection?: BenchmarkSection;
  onNavigate?: (view: AppView) => void;
  onBenchmarkSectionSelect?: (section: BenchmarkSection) => void;
}) {
  const sidebar = (view: AppView, section: BenchmarkSection) => (
    <NavigationPanesView
      collapsed={false}
      width={240}
      activeView={view}
      activeBenchmarkSection={section}
      onNavigate={onNavigate}
      onBenchmarkSectionSelect={onBenchmarkSectionSelect}
      projects={[]}
    />
  );
  const result = render(sidebar(activeView, activeBenchmarkSection));
  return {
    ...result,
    show: (view: AppView, section: BenchmarkSection = activeBenchmarkSection) =>
      result.rerender(sidebar(view, section)),
  };
}

function mainNavigation() {
  return within(screen.getByRole("navigation", { name: "Main navigation" }));
}

const SECTION_LABELS = ["Leaderboard", "Design Bench", "Bench development"];

describe("NavigationPanesView benchmark sections", () => {
  it("lists the sections under Benchmarks while a benchmark page is open", () => {
    renderSidebar({ activeView: "benchmarks" });
    const nav = mainNavigation();
    const benchmarks = nav.getByRole("button", { name: "Benchmarks" });
    expect(benchmarks).toHaveAttribute("aria-expanded", "true");
    // The open section carries the highlight, like a project's chat does.
    expect(benchmarks).not.toHaveAttribute("aria-current");
    for (const label of SECTION_LABELS) {
      expect(nav.getByRole("button", { name: label })).toBeVisible();
    }
    expect(nav.getByRole("button", { name: "Leaderboard" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("opens Benchmarks from its row and a section from the list", async () => {
    const onNavigate = vi.fn();
    const onBenchmarkSectionSelect = vi.fn();
    const { show } = renderSidebar({
      activeView: "home",
      onNavigate,
      onBenchmarkSectionSelect,
    });
    await userEvent.click(
      mainNavigation().getByRole("button", { name: "Benchmarks" }),
    );
    expect(onNavigate).toHaveBeenCalledWith("benchmarks");

    show("benchmarks", "leaderboard");
    await userEvent.click(
      mainNavigation().getByRole("button", { name: "Design Bench" }),
    );
    expect(onBenchmarkSectionSelect).toHaveBeenCalledWith("design");

    show("benchmarks", "design");
    const nav = mainNavigation();
    expect(nav.getByRole("button", { name: "Design Bench" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      nav.getByRole("button", { name: "Leaderboard" }),
    ).not.toHaveAttribute("aria-current");
  });

  it("closes the list once another destination is open", () => {
    const { show } = renderSidebar({ activeView: "benchmarks" });
    for (const view of [
      "home",
      "agents",
      "skills",
      "chat",
      "projects",
    ] as const) {
      show(view);
      const nav = mainNavigation();
      expect(nav.getByRole("button", { name: "Benchmarks" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      for (const label of SECTION_LABELS) {
        expect(
          nav.queryByRole("button", { name: label }),
        ).not.toBeInTheDocument();
      }
      show("benchmarks");
    }
  });

  it("does not leave the open section on ArrowLeft", () => {
    const onNavigate = vi.fn();
    renderSidebar({
      activeView: "benchmarks",
      activeBenchmarkSection: "development",
      onNavigate,
    });
    const benchmarks = mainNavigation().getByRole("button", {
      name: "Benchmarks",
    });
    benchmarks.focus();
    fireEvent.keyDown(benchmarks, { key: "ArrowLeft" });
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.keyDown(benchmarks, { key: "ArrowDown" });
    expect(
      mainNavigation().getByRole("button", { name: "Leaderboard" }),
    ).toHaveFocus();
  });
});

describe("NavigationPanesView roles and plugin pages", () => {
  const snapshot = (status: PluginInfo["status"]) => ({
    plugins: [
      {
        id: "sample-plugin",
        name: "Sample Plugin",
        version: "1.0.0",
        status,
        permissions: [],
        contributions: {
          chatToolbarToggles: [],
          messageActions: [],
          statusPills: [],
          settings: [],
          commands: [{ id: "list", label: "List" }],
          sidebarViews: [{ id: "shelf", label: "Shelf", listCommand: "list" }],
        },
        settingsValues: {},
      } satisfies PluginInfo,
    ],
    chatEnabled: {},
    statusPills: [],
    messageActionStates: [],
    historyAuthorities: {},
  });

  afterEach(() => resetPluginStore());

  it("calls the roles page Roles, in the sidebar and on the page", () => {
    renderSidebar({ activeView: "home" });
    const nav = mainNavigation();
    expect(nav.getByRole("button", { name: "Roles" })).toBeInTheDocument();
    expect(nav.queryByRole("button", { name: "Agents" })).toBeNull();
    expect([enSidebar.navigation.agents, esSidebar.navigation.agents]).toEqual([
      "Roles",
      "Roles",
    ]);
    expect(enAgents.view).toMatchObject({
      title: "Roles",
      backToAgents: "Back to roles",
      searchPlaceholder: "Search roles",
    });
    expect(esAgents.view).toMatchObject({
      title: "Roles",
      backToAgents: "Volver a roles",
      searchPlaceholder: "Buscar roles",
    });
    expect([enSearch.sections.agents, esSearch.sections.agents]).toEqual([
      "Roles",
      "Roles",
    ]);
  });

  it("opens the roles page under the route it always had", async () => {
    const onNavigate = vi.fn();
    renderSidebar({ activeView: "home", onNavigate });
    await userEvent.click(
      mainNavigation().getByRole("button", { name: "Roles" }),
    );
    expect(onNavigate).toHaveBeenCalledWith("agents");
  });

  it("lists a running plugin's page after Skills and drops it with the plugin", () => {
    const onOpenPluginView = vi.fn();
    const sidebar = (activePluginView: PluginViewTarget | null) => (
      <NavigationPanesView
        collapsed={false}
        width={240}
        activeView={activePluginView ? "plugin-view" : "home"}
        activePluginView={activePluginView}
        onOpenPluginView={onOpenPluginView}
        projects={[]}
      />
    );
    const view = render(sidebar(null));
    const nav = mainNavigation();
    expect(nav.queryByRole("button", { name: "Shelf" })).toBeNull();

    act(() => usePluginStore.getState().applySnapshot(snapshot("enabled")));
    const labels = nav
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(labels.slice(0, 5)).toEqual([
      "Home",
      "Roles",
      "Skills",
      "Shelf",
      "Benchmarks",
    ]);
    fireEvent.click(nav.getByRole("button", { name: "Shelf" }));
    const target = { pluginId: "sample-plugin", viewId: "shelf" };
    expect(onOpenPluginView).toHaveBeenCalledWith(target);
    expect(nav.getByRole("button", { name: "Shelf" })).not.toHaveAttribute(
      "aria-current",
    );
    view.rerender(sidebar(target));
    expect(nav.getByRole("button", { name: "Shelf" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    for (const status of ["disabled", "crashed"] as const) {
      act(() => usePluginStore.getState().applySnapshot(snapshot(status)));
      expect(nav.queryByRole("button", { name: "Shelf" })).toBeNull();
    }
    act(() => usePluginStore.getState().applySnapshot(snapshot("enabled")));
    expect(nav.getByRole("button", { name: "Shelf" })).toBeInTheDocument();
    act(() =>
      usePluginStore
        .getState()
        .applySnapshot({ ...snapshot("enabled"), plugins: [] }),
    );
    expect(nav.queryByRole("button", { name: "Shelf" })).toBeNull();
  });
});
