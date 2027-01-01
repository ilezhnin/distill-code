import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppView } from "@/app/AppShell";
import type { BenchmarkProgress } from "@/features/benchmarks/lib/benchmarkActivity";
import type { BenchmarkSection } from "@/features/benchmarks/lib/benchmarkNavigation";
import type { PluginInfo } from "@/features/plugins/api/plugins";
import type { PluginViewTarget } from "@/features/plugins/contributions/PluginSidebarNav";
import {
  resetPluginSidebarViewStore,
  usePluginSidebarViewStore,
} from "@/features/plugins/stores/pluginSidebarViewStore";
import {
  resetPluginStore,
  usePluginStore,
} from "@/features/plugins/stores/pluginStore";
import { OPEN_SETTINGS_EVENT } from "@/features/settings/lib/settingsEvents";
import enAgents from "@/shared/i18n/locales/en/agents.json";
import enBenchmarks from "@/shared/i18n/locales/en/benchmarks.json";
import enSearch from "@/shared/i18n/locales/en/search.json";
import enSidebar from "@/shared/i18n/locales/en/sidebar.json";
import esAgents from "@/shared/i18n/locales/es/agents.json";
import esBenchmarks from "@/shared/i18n/locales/es/benchmarks.json";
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
  benchmarkProgress = null,
  onNavigate = vi.fn(),
  onBenchmarkSectionSelect = vi.fn(),
}: {
  activeView: AppView;
  activeBenchmarkSection?: BenchmarkSection;
  benchmarkProgress?: BenchmarkProgress | null;
  onNavigate?: (view: AppView) => void;
  onBenchmarkSectionSelect?: (section: BenchmarkSection) => void;
}) {
  const sidebar = (view: AppView, section: BenchmarkSection) => (
    <NavigationPanesView
      collapsed={false}
      width={240}
      activeView={view}
      activeBenchmarkSection={section}
      benchmarkProgress={benchmarkProgress}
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
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("defaults collapsed, highlights parent when collapsed on Benchmarks, and highlights active section when expanded", () => {
    renderSidebar({ activeView: "benchmarks" });
    const nav = mainNavigation();
    const benchmarks = nav.getByRole("button", { name: "Benchmarks" });
    expect(benchmarks).toHaveAttribute("aria-expanded", "false");
    expect(benchmarks).toHaveAttribute("aria-current", "page");
    for (const label of SECTION_LABELS) {
      expect(nav.queryByRole("button", { name: label })).toBeNull();
    }

    fireEvent.click(benchmarks);
    expect(benchmarks).toHaveAttribute("aria-expanded", "true");
    expect(benchmarks).not.toHaveAttribute("aria-current");
    expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
      '{"benchmarks":true}',
    );
    for (const label of SECTION_LABELS) {
      expect(nav.getByRole("button", { name: label })).toBeVisible();
    }
    expect(nav.getByRole("button", { name: "Leaderboard" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("expands and navigates when clicking Benchmarks outside its view, then toggles when already active", async () => {
    const onNavigate = vi.fn();
    const onBenchmarkSectionSelect = vi.fn();
    const { show } = renderSidebar({
      activeView: "home",
      onNavigate,
      onBenchmarkSectionSelect,
    });
    const nav = mainNavigation();
    const benchmarks = nav.getByRole("button", { name: "Benchmarks" });
    expect(benchmarks).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(benchmarks);
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith("benchmarks");
    expect(benchmarks).toHaveAttribute("aria-expanded", "true");
    expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
      '{"benchmarks":true}',
    );

    show("benchmarks", "leaderboard");
    await userEvent.click(nav.getByRole("button", { name: "Design Bench" }));
    expect(onBenchmarkSectionSelect).toHaveBeenCalledWith("design");

    show("benchmarks", "design");
    expect(nav.getByRole("button", { name: "Design Bench" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      nav.getByRole("button", { name: "Leaderboard" }),
    ).not.toHaveAttribute("aria-current");

    // Clicking again while on Benchmarks collapses without re-navigating.
    onNavigate.mockClear();
    await userEvent.click(benchmarks);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(benchmarks).toHaveAttribute("aria-expanded", "false");
    expect(benchmarks).toHaveAttribute("aria-current", "page");
    expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
      '{"benchmarks":false}',
    );
  });

  it("keeps the persisted disclosure open across other views for one-click section access", async () => {
    const onBenchmarkSectionSelect = vi.fn();
    const { show, unmount } = renderSidebar({
      activeView: "home",
      onBenchmarkSectionSelect,
    });
    const nav = mainNavigation();
    await userEvent.click(nav.getByRole("button", { name: "Benchmarks" }));
    expect(nav.getByRole("button", { name: "Benchmarks" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    for (const view of [
      "home",
      "agents",
      "skills",
      "chat",
      "projects",
    ] as const) {
      show(view);
      expect(nav.getByRole("button", { name: "Benchmarks" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      for (const label of SECTION_LABELS) {
        const button = nav.getByRole("button", { name: label });
        expect(button).toBeVisible();
        expect(button).not.toHaveAttribute("aria-current");
      }
    }

    await userEvent.click(nav.getByRole("button", { name: "Design Bench" }));
    expect(onBenchmarkSectionSelect).toHaveBeenCalledWith("design");

    unmount();
    renderSidebar({ activeView: "home" });
    expect(
      mainNavigation().getByRole("button", { name: "Benchmarks" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("toggles via ArrowLeft and ArrowRight on Benchmarks without leaving the view", () => {
    const onNavigate = vi.fn();
    window.localStorage.setItem(
      "flock:sidebar-disclosures",
      '{"benchmarks":true}',
    );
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
    expect(benchmarks).toHaveAttribute("aria-expanded", "false");
    expect(benchmarks).toHaveAttribute("aria-current", "page");

    fireEvent.keyDown(benchmarks, { key: "ArrowRight" });
    expect(onNavigate).not.toHaveBeenCalled();
    expect(benchmarks).toHaveAttribute("aria-expanded", "true");
    expect(
      mainNavigation().getByRole("button", { name: "Leaderboard" }),
    ).toBeVisible();
  });

  it("collapses and expands Benchmarks in place on ArrowLeft and ArrowRight outside its view without navigating", () => {
    for (const view of ["home", "chat"] as const) {
      window.localStorage.setItem(
        "flock:sidebar-disclosures",
        '{"benchmarks":true}',
      );
      const onNavigate = vi.fn();
      const { unmount } = renderSidebar({
        activeView: view,
        onNavigate,
      });
      const nav = mainNavigation();
      const benchmarks = nav.getByRole("button", { name: "Benchmarks" });
      expect(benchmarks).toHaveAttribute("aria-expanded", "true");
      expect(nav.getByRole("button", { name: "Leaderboard" })).toBeVisible();

      benchmarks.focus();
      fireEvent.keyDown(benchmarks, { key: "ArrowLeft" });
      expect(onNavigate).not.toHaveBeenCalled();
      expect(benchmarks).toHaveAttribute("aria-expanded", "false");
      expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
        '{"benchmarks":false}',
      );
      expect(nav.queryByRole("button", { name: "Leaderboard" })).toBeNull();

      // ArrowLeft again while collapsed is a no-op and never navigates.
      fireEvent.keyDown(benchmarks, { key: "ArrowLeft" });
      expect(onNavigate).not.toHaveBeenCalled();
      expect(benchmarks).toHaveAttribute("aria-expanded", "false");

      // ArrowRight expands in place without navigating to Benchmarks.
      fireEvent.keyDown(benchmarks, { key: "ArrowRight" });
      expect(onNavigate).not.toHaveBeenCalled();
      expect(benchmarks).toHaveAttribute("aria-expanded", "true");
      expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
        '{"benchmarks":true}',
      );
      expect(nav.getByRole("button", { name: "Leaderboard" })).toBeVisible();
      expect(
        nav.getByRole("button", { name: "Leaderboard" }),
      ).not.toHaveAttribute("aria-current");

      // ArrowRight again while expanded is a no-op and never navigates.
      fireEvent.keyDown(benchmarks, { key: "ArrowRight" });
      expect(onNavigate).not.toHaveBeenCalled();
      expect(benchmarks).toHaveAttribute("aria-expanded", "true");

      // ArrowDown still moves roving focus inside the sidebar.
      fireEvent.keyDown(benchmarks, { key: "ArrowDown" });
      expect(document.activeElement).toBe(
        nav.getByRole("button", { name: "Options for Benchmarks" }),
      );
      unmount();
    }
  });

  it("ignores modified arrow and navigation keys on Benchmarks so global shortcuts pass through", () => {
    const modifiers = [
      { altKey: true },
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
    ] as const;
    const keys = [
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
    ] as const;

    for (const [activeView, initialExpanded] of [
      ["benchmarks", true],
      ["benchmarks", false],
      ["home", true],
      ["home", false],
    ] as const) {
      const stored = JSON.stringify({ benchmarks: initialExpanded });
      window.localStorage.setItem("flock:sidebar-disclosures", stored);
      const onNavigate = vi.fn();
      const { unmount } = renderSidebar({ activeView, onNavigate });
      const nav = mainNavigation();
      const benchmarks = nav.getByRole("button", { name: "Benchmarks" });
      expect(benchmarks).toHaveAttribute(
        "aria-expanded",
        String(initialExpanded),
      );
      benchmarks.focus();

      for (const modifier of modifiers) {
        for (const key of keys) {
          const event = createEvent.keyDown(benchmarks, { key, ...modifier });
          fireEvent(benchmarks, event);
          expect(event.defaultPrevented).toBe(false);
          expect(onNavigate).not.toHaveBeenCalled();
          expect(benchmarks).toHaveAttribute(
            "aria-expanded",
            String(initialExpanded),
          );
          expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
            stored,
          );
          expect(document.activeElement).toBe(benchmarks);
        }
      }
      unmount();
    }
  });

  it("opens Benchmarks settings from the header options menu and coexists with progress", async () => {
    const opened: unknown[] = [];
    const listener = (event: Event) => {
      opened.push((event as CustomEvent).detail);
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, listener);
    try {
      renderSidebar({
        activeView: "home",
        benchmarkProgress: {
          total: 10,
          settled: 3,
          running: 1,
          paused: false,
        },
      });
      const nav = mainNavigation();
      expect(nav.getByText("3/10")).toBeVisible();
      const options = nav.getByRole("button", {
        name: "Options for Benchmarks",
      });
      fireEvent.keyDown(options, { key: "Enter" });
      const item = await screen.findByRole("menuitem", {
        name: "Benchmark settings",
      });
      fireEvent.click(item);
      expect(opened).toEqual([{ section: "benchmarks" }]);
      expect([
        enBenchmarks.actions.settings,
        esBenchmarks.actions.settings,
      ]).toEqual(["Benchmark settings", "Configuración de benchmarks"]);
    } finally {
      window.removeEventListener(OPEN_SETTINGS_EVENT, listener);
    }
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

  afterEach(() => {
    window.localStorage.clear();
    resetPluginStore();
    resetPluginSidebarViewStore();
  });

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

  it("collapses and expands a plugin preview group on ArrowLeft and ArrowRight outside its gallery without navigating", () => {
    const previewSnapshot = {
      ...snapshot("enabled"),
      plugins: [
        {
          ...snapshot("enabled").plugins[0],
          contributions: {
            ...snapshot("enabled").plugins[0].contributions,
            sidebarViews: [
              {
                id: "shelf",
                label: "Shelf",
                listCommand: "list",
                previewInSidebar: true,
              },
            ],
          },
        },
      ],
    };

    for (const [activeView, activePluginView] of [
      ["home", null],
      [
        "plugin-view",
        { pluginId: "sample-plugin", viewId: "shelf", itemId: "a" },
      ],
    ] as const) {
      window.localStorage.setItem(
        "flock:sidebar-disclosures",
        '{"sample-plugin/shelf":true}',
      );
      act(() => {
        usePluginStore.getState().applySnapshot(previewSnapshot);
        usePluginSidebarViewStore.setState({
          entries: {
            "sample-plugin/shelf": {
              state: "ready",
              message: null,
              items: [
                { id: "a", name: "Mira Vale", primary: true, quiet: false },
              ],
            },
          },
        });
      });

      const onOpenPluginView = vi.fn();
      const { unmount } = render(
        <NavigationPanesView
          collapsed={false}
          width={240}
          activeView={activeView}
          activePluginView={activePluginView}
          onOpenPluginView={onOpenPluginView}
          projects={[]}
        />,
      );
      const nav = mainNavigation();
      const header = nav.getByRole("button", { name: "Shelf" });
      expect(header).toHaveAttribute("aria-expanded", "true");
      expect(
        nav.getByRole("button", { name: "Open Shelf: Mira Vale" }),
      ).toBeVisible();

      header.focus();
      fireEvent.keyDown(header, { key: "ArrowLeft" });
      expect(onOpenPluginView).not.toHaveBeenCalled();
      expect(header).toHaveAttribute("aria-expanded", "false");
      expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
        '{"sample-plugin/shelf":false}',
      );
      expect(
        nav.queryByRole("button", { name: "Open Shelf: Mira Vale" }),
      ).toBeNull();

      fireEvent.keyDown(header, { key: "ArrowRight" });
      expect(onOpenPluginView).not.toHaveBeenCalled();
      expect(header).toHaveAttribute("aria-expanded", "true");
      expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
        '{"sample-plugin/shelf":true}',
      );
      expect(
        nav.getByRole("button", { name: "Open Shelf: Mira Vale" }),
      ).toBeVisible();

      fireEvent.keyDown(header, { key: "ArrowDown" });
      expect(document.activeElement).not.toBe(header);
      unmount();
    }
  });

  it("ignores modified arrow and navigation keys on a plugin preview group so global shortcuts pass through", () => {
    const previewSnapshot = {
      ...snapshot("enabled"),
      plugins: [
        {
          ...snapshot("enabled").plugins[0],
          contributions: {
            ...snapshot("enabled").plugins[0].contributions,
            sidebarViews: [
              {
                id: "shelf",
                label: "Shelf",
                listCommand: "list",
                previewInSidebar: true,
              },
            ],
          },
        },
      ],
    };
    const modifiers = [
      { altKey: true },
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
    ] as const;
    const keys = [
      "ArrowLeft",
      "ArrowRight",
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
    ] as const;

    for (const [activeView, activePluginView, initialExpanded] of [
      ["home", null, true],
      ["home", null, false],
      ["plugin-view", { pluginId: "sample-plugin", viewId: "shelf" }, true],
      ["plugin-view", { pluginId: "sample-plugin", viewId: "shelf" }, false],
    ] as const) {
      const stored = JSON.stringify({ "sample-plugin/shelf": initialExpanded });
      window.localStorage.setItem("flock:sidebar-disclosures", stored);
      act(() => {
        usePluginStore.getState().applySnapshot(previewSnapshot);
        usePluginSidebarViewStore.setState({
          entries: {
            "sample-plugin/shelf": {
              state: "ready",
              message: null,
              items: [
                { id: "a", name: "Mira Vale", primary: true, quiet: false },
              ],
            },
          },
        });
      });

      const onOpenPluginView = vi.fn();
      const { unmount } = render(
        <NavigationPanesView
          collapsed={false}
          width={240}
          activeView={activeView}
          activePluginView={activePluginView}
          onOpenPluginView={onOpenPluginView}
          projects={[]}
        />,
      );
      const nav = mainNavigation();
      const header = nav.getByRole("button", { name: "Shelf" });
      expect(header).toHaveAttribute("aria-expanded", String(initialExpanded));
      header.focus();

      for (const modifier of modifiers) {
        for (const key of keys) {
          const event = createEvent.keyDown(header, { key, ...modifier });
          fireEvent(header, event);
          expect(event.defaultPrevented).toBe(false);
          expect(onOpenPluginView).not.toHaveBeenCalled();
          expect(header).toHaveAttribute(
            "aria-expanded",
            String(initialExpanded),
          );
          expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
            stored,
          );
          expect(document.activeElement).toBe(header);
        }
      }
      unmount();
    }
  });
});
