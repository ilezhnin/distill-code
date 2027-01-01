import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import { setStoredModelPreference } from "@/features/chat/lib/modelPreferences";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import type { ChatSession } from "@/features/chat/stores/chatSessionStore";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "@/features/plugins/__tests__/pluginFixtures";
import {
  invokePluginAction,
  lockSidebarVisibility,
  setPluginChatEnabled,
} from "@/features/plugins/api/plugins";
import type {
  PluginChatSend,
  PluginNotification,
} from "@/features/plugins/api/plugins";
import { SIDEBAR_ROW_ACTIVE_CLASS } from "@/shared/ui/sidebar-tokens";
import { resetPluginSidebarViewStore } from "@/features/plugins/stores/pluginSidebarViewStore";
import {
  resetPluginStore,
  usePluginStore,
} from "@/features/plugins/stores/pluginStore";
import { PluginSidebarView } from "@/features/plugins/ui/PluginSidebarView";
import { useProjectStore } from "@/features/projects/stores/projectStore";
import { acpPrepareSession } from "@/shared/api/acp";
import { setModel, setProvider } from "@/shared/api/acpApi";
import {
  isSessionPrepared,
  requireSessionInvocationSelection,
} from "@/shared/api/acpSessionRegistry";
import { useRuntimeConfigStore } from "@/shared/runtime-config/runtimeConfigStore";
import { DEFAULT_RUNTIME_CONFIG } from "@/shared/runtime-config/schema";
import { AppShell } from "./AppShell";
import { persistHomeSessionId } from "./lib/homeSessionStorage";
import type { AppShellContent as AppShellContentType } from "./ui/AppShellContent";

const mockAcpCreateSession = vi.hoisted(() => vi.fn());
const mockAcpGetSessionInfo = vi.hoisted(() => vi.fn());
const mockAcpListSessionsPage = vi.hoisted(() => vi.fn());
const mockAcpLoadSession = vi.hoisted(() => vi.fn());
const mockAcpArchiveSession = vi.hoisted(() => vi.fn());
const mockCheckDirectoriesExist = vi.hoisted(() => vi.fn());
const mockCreatePersonaSource = vi.hoisted(() => vi.fn());
const mockListPersonaSources = vi.hoisted(() => vi.fn());
const mockReadAgentSourceFile = vi.hoisted(() => vi.fn());
const mockDeletePersonaSource = vi.hoisted(() => vi.fn());
const mockLoadSessionMessages = vi.hoisted(() => vi.fn());
const mockToastError = vi.hoisted(() => vi.fn());
const mockToastMessage = vi.hoisted(() => vi.fn());
const mockSendPromptInBackground = vi.hoisted(() => vi.fn());
const mockStopPluginStateSync = vi.hoisted(() => vi.fn());
// What the plugin host tells the window, as the app shell listens for it.
const pluginHost = vi.hoisted(() => ({
  reject: "",
  registration: null as Promise<void> | null,
  notices: new Set<(notification: never) => void>(),
  sends: new Set<(sent: never) => void>(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: (...args: unknown[]) => mockToastError(...args),
    message: (...args: unknown[]) => mockToastMessage(...args),
  },
}));

vi.mock("@/features/plugins/api/plugins", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/plugins/api/plugins")>();
  return {
    ...actual,
    restorePluginChat: vi.fn().mockResolvedValue(true),
    sidebarStart: async (request: {
      op: string;
      itemId?: string;
      sessionId?: string;
    }) =>
      request.op === "created"
        ? { state: "pending", ticket: "ticket", sessionId: request.sessionId }
        : request.itemId === "a"
          ? { state: "bound", sessionId: "session-1" }
          : { state: "create", ticket: "ticket" },
    lockSidebarVisibility: vi.fn(),
    invokePluginAction: vi.fn(),
    setPluginChatEnabled: vi.fn(),
    onPluginNotification: async (
      shown: (notification: PluginNotification) => void,
    ) => {
      if (pluginHost.reject === "notices") throw new Error("No notices");
      await pluginHost.registration;
      pluginHost.notices.add(shown);
      return () => pluginHost.notices.delete(shown);
    },
    onPluginChatSend: async (sent: (sent: PluginChatSend) => void) => {
      if (pluginHost.reject === "sends") throw new Error("No sends");
      await pluginHost.registration;
      pluginHost.sends.add(sent);
      return () => pluginHost.sends.delete(sent);
    },
  };
});

vi.mock("@/features/plugins/stores/pluginStore", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/features/plugins/stores/pluginStore")
    >();
  return {
    ...actual,
    startPluginStateSync: async () => mockStopPluginStateSync,
  };
});

vi.mock("@/features/chat/lib/backgroundSend", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/chat/lib/backgroundSend")>();
  return {
    ...actual,
    sendPromptInBackground: (...args: unknown[]) =>
      mockSendPromptInBackground(...args),
  };
});

vi.mock("@/shared/lib/platform", () => ({
  getPlatform: () => "mac",
}));

vi.mock("./hooks/useAppStartup", () => ({
  useAppStartup: () => ({ ready: true }),
}));

vi.mock("@/features/benchmarks/hooks/useBenchmarks", () => ({
  useBenchmarkRuntime: () => {},
  useBenchmarkProgress: () => null,
}));

vi.mock("@/features/migration/hooks/useMigrationGate", () => ({
  useMigrationGate: () => ({ status: "ready", retry: vi.fn() }),
}));

vi.mock("@/features/migration/hooks/useDefaultModelGate", () => ({
  useDefaultModelGate: () => ({ status: "ok", retry: vi.fn() }),
}));

vi.mock("@/features/providers/hooks/useAgentUpdatesAvailable", () => ({
  useAgentUpdatesAvailable: () => false,
}));

vi.mock("@/features/sessions/capabilities/SessionListCapability", () => ({
  SessionListCapability: () => null,
}));

vi.mock("@/shared/api/acp", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/api/acp")>();
  return {
    acpGetSessionInfo: mockAcpGetSessionInfo,
    acpPrepareSession: vi.fn(actual.acpPrepareSession),
    acpCreateSession: (...args: unknown[]) => mockAcpCreateSession(...args),
    acpListSessionsPage: (...args: unknown[]) =>
      mockAcpListSessionsPage(...args),
    acpLoadSession: (...args: unknown[]) => mockAcpLoadSession(...args),
    discoverAcpProviders: vi.fn().mockResolvedValue([]),
  };
});

vi.mock("@/shared/api/acpApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/api/acpApi")>();
  return {
    ...actual,
    archiveSession: (...args: unknown[]) => mockAcpArchiveSession(...args),
    loadSession: mockAcpLoadSession,
    setProvider: vi.fn(),
    setModel: vi.fn(),
  };
});

vi.mock("@/features/chat/lib/sessionActivation", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/features/chat/lib/sessionActivation")
    >();
  return {
    ...actual,
    loadSessionMessages: (...args: unknown[]) =>
      mockLoadSessionMessages(...args),
    loadSessionMessagesAndPrepare: (...args: unknown[]) =>
      mockLoadSessionMessages(...args),
  };
});

vi.mock("@/shared/api/agents", () => ({
  createPersonaSource: (...args: unknown[]) => mockCreatePersonaSource(...args),
  listPersonaSources: (...args: unknown[]) => mockListPersonaSources(...args),
  readAgentSourceFile: (...args: unknown[]) => mockReadAgentSourceFile(...args),
  deletePersonaSource: (...args: unknown[]) => mockDeletePersonaSource(...args),
  promotePersonaSource: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/shared/api/pathResolver", () => ({
  resolvePath: async ({ parts }: { parts: string[] }) => ({
    path: parts.join("/") || "/tmp",
  }),
  checkDirectoriesExist: (...args: unknown[]) =>
    mockCheckDirectoriesExist(...args),
}));

vi.mock("@/features/status/ui/StatusBar", () => ({
  StatusBar: () => null,
}));

vi.mock("@/features/updates/ui/UpdateButton", () => ({
  UpdateButton: () => null,
}));

vi.mock("@/features/updates/ui/ChannelSwitchDialog", () => ({
  ChannelSwitchDialog: () => null,
}));

vi.mock("@/features/updates/ui/BetaBadge", () => ({
  BetaBadge: () => null,
}));

vi.mock("@/features/providers/hooks/useAgentProviderStatus", () => ({
  useAgentProviderStatus: () => ({
    readyAgentIds: new Set(["claude-acp"]),
    agentReadiness: new Map([["claude-acp", "ready"]]),
    agentChecks: new Map(),
    loading: false,
    refresh: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("./ui/AppShellContent", () => ({
  AppShellContent: ((props) =>
    props.targetLocation.view === "plugin-view" ? (
      <PluginSidebarView
        pluginId={props.targetLocation.pluginId}
        viewId={props.targetLocation.viewId}
        itemId={props.targetLocation.itemId}
        onNavigate={props.onNavigatePluginView}
        onCreateChat={props.onCreatePluginChat}
        onOpenChat={props.onSelectSession}
        isChatAvailable={props.isPluginChatAvailable}
      />
    ) : (
      <div data-testid="active-view">{props.targetLocation.view}</div>
    )) satisfies typeof AppShellContentType,
}));

function makeSession(overrides: Partial<ChatSession> = {}): ChatSession {
  const now = "2026-06-09T00:00:00.000Z";
  return {
    id: "session-1",
    title: "Calling chat",
    executionTarget: {
      harnessId: "claude-acp",
      modelProviderId: "claude-acp",
      modelId: "pinned",
      modelName: "Pinned",
    },
    workingDir: "/tmp/session-1",
    createdAt: now,
    updatedAt: now,
    messageCount: 1,
    ...overrides,
  };
}

/** The app shell with its plugin listeners attached. */
async function renderShell() {
  const shell = render(<AppShell />);
  await waitFor(() => {
    expect(pluginHost.notices.size).toBe(1);
    expect(pluginHost.sends.size).toBe(1);
  });
  return shell;
}

function notify(notification: PluginNotification) {
  act(() => {
    for (const shown of pluginHost.notices) {
      (shown as (notification: PluginNotification) => void)(notification);
    }
  });
}

async function chatSend(sent: PluginChatSend) {
  await act(async () => {
    for (const send of pluginHost.sends) {
      (send as (sent: PluginChatSend) => void)(sent);
    }
  });
}

describe("AppShell plugin notices and plugin turns", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    window.localStorage.clear();
    pluginHost.reject = "";
    pluginHost.registration = null;
    pluginHost.notices.clear();
    pluginHost.sends.clear();
    mockAcpCreateSession.mockReset();
    mockAcpCreateSession.mockResolvedValue({ sessionId: "created-session" });
    mockAcpGetSessionInfo.mockReset().mockImplementation(async (sessionId) => ({
      sessionId,
      title: "Calling chat",
      messageCount: 1,
    }));
    mockAcpListSessionsPage.mockReset();
    mockAcpListSessionsPage.mockResolvedValue({
      sessions: [],
      nextCursor: null,
    });
    mockAcpLoadSession.mockReset();
    mockAcpLoadSession.mockResolvedValue(undefined);
    mockAcpArchiveSession.mockReset();
    mockAcpArchiveSession.mockResolvedValue(undefined);
    mockCheckDirectoriesExist.mockReset();
    mockCheckDirectoriesExist.mockResolvedValue([]);
    mockCreatePersonaSource.mockReset();
    mockListPersonaSources.mockReset();
    mockListPersonaSources.mockResolvedValue([]);
    mockReadAgentSourceFile.mockReset();
    mockReadAgentSourceFile.mockRejectedValue(new Error("not found"));
    mockDeletePersonaSource.mockReset();
    mockDeletePersonaSource.mockResolvedValue(undefined);
    mockLoadSessionMessages.mockReset();
    mockLoadSessionMessages.mockResolvedValue(true);
    mockToastError.mockReset();
    mockToastMessage.mockReset();
    mockSendPromptInBackground.mockReset();
    mockSendPromptInBackground.mockResolvedValue(undefined);
    mockStopPluginStateSync.mockReset();
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      draftsBySession: {},
      queuedMessageBySession: {},
      scrollTargetMessageBySession: {},
      activeSessionId: null,
      isConnected: true,
    });
    useChatSessionStore.setState({
      sessions: [makeSession()],
      activeSessionId: null,
      isLoading: false,
      hasHydratedSessions: true,
      isRightRailOpen: false,
      activeWorkspaceBySession: {},
      archiveMutationBySessionId: {},
    });
    useAgentStore.setState({ selectedProvider: "claude-acp" });
    useProjectStore.setState({
      projects: [],
      loading: false,
      activeProjectId: null,
    });
    useRuntimeConfigStore.setState({
      loaded: true,
      result: {
        status: "ready",
        source: "fakeEndpoint",
        config: DEFAULT_RUNTIME_CONFIG,
      },
      config: DEFAULT_RUNTIME_CONFIG,
    });
  });

  afterEach(() => {
    cleanup();
    resetPluginStore();
    resetPluginSidebarViewStore();
    vi.mocked(invokePluginAction).mockReset();
    vi.mocked(setPluginChatEnabled).mockReset();
    vi.restoreAllMocks();
  });

  function setupShelf() {
    loadPluginStrings();
    persistHomeSessionId("home-draft");
    useChatSessionStore.setState({
      sessions: [
        makeSession(),
        makeSession({ id: "home-draft", title: "New chat", messageCount: 0 }),
      ],
    });
    const plugin = samplePlugin();
    plugin.contributions.sidebarViews = [
      {
        id: "shelf",
        label: "Shelf",
        listCommand: "list",
        previewInSidebar: true,
        startChatCommand: "open",
      },
    ];
    vi.mocked(setPluginChatEnabled).mockResolvedValue(undefined);
    vi.mocked(invokePluginAction).mockImplementation(async ({ actionId }) =>
      actionId === "list"
        ? [
            { id: "a", name: "Sol", chatId: "session-1" },
            { id: "b", name: "Ada" },
          ]
        : null,
    );
    usePluginStore.getState().applySnapshot(
      sampleSnapshot({
        plugins: [plugin],
        chatEnabled: { "session-1": [plugin.id] },
        sidebarOwnedChats: { [plugin.id]: ["session-1"] },
        sidebarLinks: { "sample-plugin/shelf": { a: "session-1" } },
      }),
    );
  }

  it.each([
    "avatar",
    "name",
    "row",
  ])("opens the local bound chat from Home via the %s with another item locked", async (part) => {
    setupShelf();
    usePluginStore.setState({
      sidebarVisibility: {
        "sample-plugin/shelf": {
          hiddenIds: ["b"],
          hasPin: true,
          revealed: false,
        },
      },
    });
    await renderShell();
    const row = await screen.findByRole("button", { name: "Open Shelf: Sol" });
    expect(screen.getByTestId("active-view")).toHaveTextContent("home");
    // A plugin list refresh can take longer than the navigation itself.
    vi.mocked(invokePluginAction).mockImplementationOnce(
      () => new Promise(() => {}),
    );
    const target =
      part === "avatar"
        ? row.querySelector('[data-slot="plugin-sidebar-item-mark"]')
        : part === "name"
          ? within(row).getByText("Sol")
          : row;
    if (!target) throw new Error("Missing preview target");
    await act(async () => {
      fireEvent.click(target);
    });
    expect(screen.getByTestId("active-view")).toHaveTextContent("chat");
    expect(useChatSessionStore.getState().activeSessionId).toBe("session-1");
    expect(mockLoadSessionMessages).toHaveBeenCalledWith("session-1");
    expect(mockAcpCreateSession).not.toHaveBeenCalled();
    expect(row).toHaveAttribute("aria-current", "page");
  });

  it("opens a listed binding without reloading session metadata", async () => {
    setupShelf();
    await renderShell();
    const row = await screen.findByRole("button", { name: "Open Shelf: Sol" });
    mockAcpGetSessionInfo.mockRejectedValueOnce(
      new Error("Metadata unavailable"),
    );
    await act(async () => {
      fireEvent.click(row);
    });
    expect(screen.getByTestId("active-view")).toHaveTextContent("chat");
    expect(mockAcpGetSessionInfo).not.toHaveBeenCalledWith("session-1");
    expect(mockAcpCreateSession).not.toHaveBeenCalled();
  });

  async function openShelf() {
    fireEvent.keyDown(
      await screen.findByRole("button", { name: "Options for Shelf" }),
      { key: "Enter" },
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "View Shelf" }),
    );
  }

  it("opens the gallery and expands the preview on header click, then toggles when the gallery root is active", async () => {
    setupShelf();
    window.localStorage.setItem(
      "flock:sidebar-disclosures",
      '{"sample-plugin/shelf":false}',
    );
    await renderShell();
    const toggle = await screen.findByRole("button", {
      name: "Shelf",
    });
    expect(screen.getByTestId("active-view")).toHaveTextContent("home");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("button", { name: "Open Shelf: Sol" }),
    ).toBeNull();

    // Clicking the header from Home expands the list and opens the gallery.
    fireEvent.click(toggle);
    expect(
      await screen.findByRole("button", { name: "View Sol" }),
    ).toBeVisible();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-current", "page");
    expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
      '{"sample-plugin/shelf":true}',
    );

    // Clicking again while the gallery root is active collapses the preview.
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("button", { name: "Open Shelf: Sol" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "View Sol" })).toBeVisible();

    // Navigating to an item detail page while collapsed: ArrowRight/ArrowLeft
    // expand and collapse the preview in place without navigating away, while
    // clicking the header expands and returns to the gallery root.
    fireEvent.click(screen.getByRole("button", { name: "View Sol" }));
    expect(await screen.findByRole("heading", { name: "Sol" })).toBeVisible();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(toggle, { key: "ArrowRight" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("heading", { name: "Sol" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Open Shelf: Sol" }),
    ).toBeVisible();
    fireEvent.keyDown(toggle, { key: "ArrowLeft" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("heading", { name: "Sol" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Open Shelf: Sol" }),
    ).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(
      await screen.findByRole("button", { name: "View Sol" }),
    ).toBeVisible();

    const row = screen.getByRole("button", { name: "Open Shelf: Sol" });
    expect(row).not.toHaveAttribute("aria-current");
    fireEvent.click(row);
    await waitFor(() =>
      expect(screen.getByTestId("active-view")).toHaveTextContent("chat"),
    );
    expect(useChatSessionStore.getState().activeSessionId).toBe("session-1");
    expect(row).toHaveClass(SIDEBAR_ROW_ACTIVE_CLASS);
    expect(row).toHaveAttribute("aria-current", "page");
    expect(
      screen.getByRole("button", { name: "Open Shelf: Ada" }),
    ).not.toHaveAttribute("aria-current");
    expect(mockAcpCreateSession).not.toHaveBeenCalled();
    expect(setPluginChatEnabled).not.toHaveBeenCalled();
    expect(invokePluginAction).not.toHaveBeenCalledWith(
      expect.objectContaining({ actionId: "open" }),
    );
  });

  it("opens a verified-bound preview chat directly after restart when chatEnabled is empty", async () => {
    setupShelf();
    usePluginStore.setState({ chatEnabled: {} });
    await renderShell();
    const row = await screen.findByRole("button", { name: "Open Shelf: Sol" });
    fireEvent.click(row);
    await waitFor(() =>
      expect(screen.getByTestId("active-view")).toHaveTextContent("chat"),
    );
    expect(useChatSessionStore.getState().activeSessionId).toBe("session-1");
    expect(setPluginChatEnabled).toHaveBeenCalledExactlyOnceWith(
      "sample-plugin",
      "session-1",
      true,
    );
    expect(mockAcpCreateSession).not.toHaveBeenCalled();
    expect(invokePluginAction).not.toHaveBeenCalledWith(
      expect.objectContaining({ actionId: "open" }),
    );
  });

  it("opens Settings on the Benchmarks section from the Benchmarks sidebar options menu", async () => {
    await renderShell();
    expect(screen.getByTestId("active-view")).toHaveTextContent("home");
    fireEvent.keyDown(
      await screen.findByRole("button", { name: "Options for Benchmarks" }),
      { key: "Enter" },
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Benchmark settings" }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("active-view")).toHaveTextContent("settings"),
    );
    const settingsNav = within(
      screen.getByRole("navigation", { name: "Settings navigation" }),
    );
    expect(
      settingsNav.getByRole("button", { name: "Benchmarks" }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("locks from the sidebar in a bound chat and skips the private chat and profile on Back", async () => {
    setupShelf();
    const setRevealed = (revealed: boolean) =>
      usePluginStore.setState({
        sidebarVisibility: {
          "sample-plugin/shelf": { hiddenIds: ["a"], hasPin: true, revealed },
        },
      });
    setRevealed(true);
    vi.mocked(lockSidebarVisibility).mockImplementationOnce(async () =>
      setRevealed(false),
    );
    await renderShell();
    await openShelf();
    fireEvent.click(await screen.findByRole("button", { name: "View Sol" }));
    expect(await screen.findByRole("heading", { name: "Sol" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open Shelf: Sol" }));
    await waitFor(() =>
      expect(screen.getByTestId("active-view")).toHaveTextContent("chat"),
    );
    expect(useChatSessionStore.getState().activeSessionId).toBe("session-1");
    mockLoadSessionMessages.mockClear();
    fireEvent.keyDown(
      screen.getByRole("button", { name: "Options for Shelf" }),
      {
        key: "Enter",
      },
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Hide private items" }),
    );
    expect(lockSidebarVisibility).toHaveBeenCalledWith(
      "sample-plugin",
      "shelf",
    );
    expect(screen.getByTestId("active-view")).toHaveTextContent("home");
    expect(useChatSessionStore.getState().activeSessionId).not.toBe(
      "session-1",
    );
    const back = screen.getByRole("button", { name: "Back" });
    for (let i = 0; i < 2; i++) {
      expect(back).toBeEnabled();
      fireEvent.click(back);
      expect(screen.getByTestId("active-view")).toHaveTextContent("home");
      expect(useChatSessionStore.getState().activeSessionId).not.toBe(
        "session-1",
      );
    }
    expect(mockLoadSessionMessages).not.toHaveBeenCalledWith("session-1");
    fireEvent.click(back);
    expect(
      await screen.findByRole("button", { name: "View Ada" }),
    ).toBeVisible();
    expect(screen.queryByText("Sol")).toBeNull();
  });

  it("restores an archived row and leaves it when locked without showing its notices", async () => {
    setupShelf();
    useChatSessionStore
      .getState()
      .patchSession("session-1", { archivedAt: "2026-06-30T00:00:00Z" });
    await renderShell();
    fireEvent.click(
      await screen.findByRole("button", { name: "Open Shelf: Sol" }),
    );
    await waitFor(() =>
      expect(useChatSessionStore.getState().activeSessionId).toBe("session-1"),
    );
    expect(
      useChatSessionStore.getState().getSession("session-1")?.archivedAt,
    ).toBeUndefined();
    expect(mockAcpCreateSession).not.toHaveBeenCalled();
    act(() =>
      usePluginStore.setState({
        sidebarVisibility: {
          "sample-plugin/shelf": {
            hiddenIds: ["a"],
            hasPin: true,
            revealed: false,
          },
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("active-view")).toHaveTextContent("home"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByTestId("active-view")).toHaveTextContent("home");
    expect(useChatSessionStore.getState().activeSessionId).not.toBe(
      "session-1",
    );
    notify({
      pluginId: "sample-plugin",
      sessionId: "session-1",
      text: "Private",
      tone: "neutral",
    });
    expect(mockToastMessage).not.toHaveBeenCalled();
    notify({
      pluginId: "sample-plugin",
      sessionId: "other",
      text: "Public",
      tone: "neutral",
    });
    expect(mockToastMessage).toHaveBeenCalledTimes(1);
  });

  it("refreshes and leaves an owned chat when the plugin is disabled", async () => {
    setupShelf();
    await renderShell();
    fireEvent.click(
      await screen.findByRole("button", { name: "Open Shelf: Sol" }),
    );
    await waitFor(() =>
      expect(useChatSessionStore.getState().activeSessionId).toBe("session-1"),
    );
    mockAcpListSessionsPage.mockClear();
    act(() =>
      usePluginStore.setState((s) => ({
        plugins: s.plugins.map((p) => ({ ...p, status: "disabled" as const })),
      })),
    );
    await waitFor(() =>
      expect(screen.getByTestId("active-view")).toHaveTextContent("home"),
    );
    expect(mockAcpListSessionsPage).toHaveBeenCalled();
    // Only the refreshed host row can confirm an archive.
    expect(
      useChatSessionStore.getState().getSession("session-1")?.archivedAt,
    ).toBeFalsy();
  });

  it("leaves a private profile as soon as its item is hidden", async () => {
    setupShelf();
    await renderShell();
    await openShelf();
    fireEvent.click(await screen.findByRole("button", { name: "View Sol" }));
    expect(await screen.findByRole("heading", { name: "Sol" })).toBeVisible();
    act(() =>
      usePluginStore.setState({
        sidebarVisibility: {
          "sample-plugin/shelf": {
            hiddenIds: ["a"],
            hasPin: true,
            revealed: false,
          },
        },
      }),
    );
    expect(
      await screen.findByRole("button", { name: "View Ada" }),
    ).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Sol" })).toBeNull();
  });

  it("creates, enables and binds a chat for an unbound preview", async () => {
    setupShelf();
    await renderShell();
    fireEvent.click(
      await screen.findByRole("button", { name: "Open Shelf: Ada" }),
    );
    await waitFor(() =>
      expect(useChatSessionStore.getState().activeSessionId).toBe(
        "created-session",
      ),
    );
    expect(screen.getByTestId("active-view")).toHaveTextContent("chat");
    expect(mockAcpCreateSession).toHaveBeenCalledTimes(1);
    expect(setPluginChatEnabled).toHaveBeenCalledWith(
      "sample-plugin",
      "created-session",
      true,
      "ticket",
    );
    expect(invokePluginAction).toHaveBeenCalledWith({
      pluginId: "sample-plugin",
      actionId: "open",
      sessionId: "created-session",
      sidebarTicket: "ticket",
      args: { id: "b", bindChat: true },
    });
  });

  it("opens a sidebar item and returns to its gallery via the parent breadcrumb", async () => {
    loadPluginStrings();
    const plugin = samplePlugin();
    plugin.contributions.sidebarViews = [
      {
        id: "shelf",
        label: "Shelf",
        listCommand: "list",
        previewInSidebar: true,
      },
    ];
    vi.mocked(invokePluginAction).mockResolvedValue([{ id: "a", name: "Sol" }]);
    usePluginStore
      .getState()
      .applySnapshot(sampleSnapshot({ plugins: [plugin] }));
    await renderShell();

    fireEvent.click(
      await screen.findByRole("button", { name: "Open Shelf: Sol" }),
    );
    expect(await screen.findByRole("heading", { name: "Sol" })).toBeVisible();
    const title = screen.getByTestId("app-top-bar-title");
    expect(title).toHaveTextContent(/^Shelf\s*\/\s*Sol$/);
    fireEvent.click(within(title).getByRole("link", { name: "Shelf" }));

    expect(
      await screen.findByRole("button", { name: "View Sol" }),
    ).toBeVisible();
    expect(screen.getByTestId("app-top-bar-title")).toHaveTextContent(
      /^Shelf$/,
    );
  });

  it("shows a plugin's notice as a toast under the plugin's name", async () => {
    await renderShell();

    notify({
      pluginId: "echo",
      name: " Echo Chamber ",
      text: "All set",
      tone: "neutral",
    });

    expect(mockToastMessage).toHaveBeenCalledTimes(1);
    expect(mockToastMessage).toHaveBeenCalledWith("Echo Chamber", {
      description: "All set",
    });
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it("puts the plugin's name before the text of a notice that has a title", async () => {
    await renderShell();

    notify({
      pluginId: "echo",
      name: "Echo Chamber",
      title: " Done ",
      text: "All set",
      tone: "neutral",
    });

    expect(mockToastMessage).toHaveBeenCalledWith("Done", {
      description: "Echo Chamber: All set",
    });
  });

  it("shows an error notice as an error toast, under the plugin's id when it has no name", async () => {
    await renderShell();

    notify({
      pluginId: "echo",
      name: null,
      title: "  ",
      text: "The microphone is gone",
      tone: "error",
    });

    expect(mockToastError).toHaveBeenCalledWith("echo", {
      description: "The microphone is gone",
    });
    expect(mockToastMessage).not.toHaveBeenCalled();
  });

  it("audit_f_05_regression rejects missing dispatch ids and suppresses replay without merging equal texts", async () => {
    await renderShell();
    const base = { sessionId: "session-1", text: "same" };
    await chatSend(base as PluginChatSend);
    await chatSend({ ...base, dispatchId: "invalid" });
    expect(mockSendPromptInBackground).not.toHaveBeenCalled();
    const first = "10000000-0000-4000-8000-000000000001";
    const second = "10000000-0000-4000-8000-000000000002";
    for (const dispatchId of [first, first, second])
      await chatSend({ ...base, dispatchId });
    expect(
      mockSendPromptInBackground.mock.calls.map(
        (call) => call[4].acpPromptMetadata.flockPluginDispatchId,
      ),
    ).toEqual([first, second]);
  });

  it("audit_f_05_control forwards the exact dispatch id once with the plugin turn", async () => {
    await renderShell();

    await chatSend({
      dispatchId: "10000000-0000-4000-8000-000000000001",
      sessionId: "session-1",
      text: "Good morning",
    });

    expect(mockSendPromptInBackground).toHaveBeenCalledTimes(1);
    expect(mockSendPromptInBackground).toHaveBeenCalledWith(
      "session-1",
      "Good morning",
      "claude-acp",
      undefined,
      // The host tells a plugin's turn from the operator's by this mark.
      {
        acpPromptMetadata: {
          flockPluginTurn: true,
          flockPluginDispatchId: "10000000-0000-4000-8000-000000000001",
        },
      },
    );
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it("displays the background activity while forwarding its exact prompt", async () => {
    await renderShell();
    const text = "[companions:internal=sleep]";
    await chatSend({
      dispatchId: "10000000-0000-4000-8000-000000000001",
      sessionId: "session-1",
      text,
      pluginActivity: "example",
    });
    const call = mockSendPromptInBackground.mock.calls[0];
    expect(call[1]).toBe(text);
    expect(call[4].userMessageMetadata).toEqual({ pluginActivity: true });
    expect(call[4].displayText).toContain("example");
    expect(call[4].displayText).not.toContain(text);
  });

  describe("plugin sends after restart", () => {
    const first = "10000000-0000-4000-8000-000000000001";
    const second = "10000000-0000-4000-8000-000000000002";
    const admitted = vi.fn();

    beforeEach(async () => {
      await renderShell();
      vi.mocked(acpPrepareSession).mockClear();
      mockAcpGetSessionInfo.mockClear();
      admitted.mockClear();
      // Exercise the same registry gate as a real prompt before counting a send.
      mockSendPromptInBackground.mockImplementation(
        async (id, text, harness, _, options) => {
          admitted({
            session: useChatSessionStore.getState().getSession(id),
            selection: requireSessionInvocationSelection(id),
            text,
            harness,
            dispatchId: options.acpPromptMetadata.flockPluginDispatchId,
          });
        },
      );
      setStoredModelPreference("codex-acp", {
        providerId: "codex-acp",
        modelId: "other",
        modelName: "Other",
      });
    });

    function member(id: string) {
      return makeSession({
        id,
        messageCount: 0,
        accountId: `account-${id}`,
        workingDir: `/tmp/${id}`,
        executionTargetSource: "acp",
        executionTarget: {
          harnessId: "codex-acp",
          modelProviderId: "codex-acp",
          modelId: `saved-${id}`,
          modelName: `saved-${id}`,
        },
      });
    }

    function listMembers(...members: ChatSession[]) {
      act(() => {
        useChatSessionStore.setState((state) => ({
          sessions: [...state.sessions, ...members],
        }));
      });
    }

    function expectOpening(id: string, dispatchId: string) {
      expect(acpPrepareSession).toHaveBeenCalledWith(
        id,
        "codex-acp",
        `/tmp/${id}`,
        { modelId: `saved-${id}` },
      );
      expect(admitted).toHaveBeenCalledWith({
        session: expect.objectContaining({
          id,
          accountId: `account-${id}`,
          workingDir: `/tmp/${id}`,
          executionTarget: member(id).executionTarget,
        }),
        selection: { providerId: "codex-acp", modelId: `saved-${id}` },
        text: "Open",
        harness: "codex-acp",
        dispatchId,
      });
    }

    it("prepares the listed chat's saved model once and reuses the warm selection", async () => {
      const sessionId = "listed-member";
      listMembers(member(sessionId));
      expect(isSessionPrepared(sessionId)).toBe(false);
      for (const dispatchId of [first, first, second])
        await chatSend({ sessionId, dispatchId, text: "Open" });

      expect(mockAcpGetSessionInfo).not.toHaveBeenCalledWith(sessionId);
      expect(acpPrepareSession).toHaveBeenCalledTimes(1);
      expect(admitted).toHaveBeenCalledTimes(2);
      expectOpening(sessionId, first);
      expectOpening(sessionId, second);
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it("hydrates and prepares the saved target of a chat outside the first page", async () => {
      const sessionId = "off-page";
      const active = useChatSessionStore.getState().activeSessionId;
      expect(
        useChatSessionStore.getState().getSession(sessionId),
      ).toBeUndefined();
      expect(isSessionPrepared(sessionId)).toBe(false);
      mockAcpGetSessionInfo.mockResolvedValueOnce({
        sessionId,
        providerId: "codex-acp",
        modelId: "saved-off-page",
        accountId: "account-off-page",
        workingDir: "/tmp/off-page",
        messageCount: 0,
      });
      await chatSend({ sessionId, dispatchId: first, text: "Open" });

      expect(mockAcpGetSessionInfo).toHaveBeenCalledExactlyOnceWith(sessionId);
      expectOpening(sessionId, first);
      expect(admitted).toHaveBeenCalledTimes(1);
      expect(useChatSessionStore.getState().activeSessionId).toBe(active);
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it("keeps two unopened council members on their own models and accounts", async () => {
      listMembers(member("left"), member("right"));
      expect(isSessionPrepared("left")).toBe(false);
      expect(isSessionPrepared("right")).toBe(false);
      await chatSend({ sessionId: "left", dispatchId: first, text: "Open" });
      await chatSend({ sessionId: "right", dispatchId: second, text: "Open" });

      expectOpening("left", first);
      expectOpening("right", second);
      expect(acpPrepareSession).toHaveBeenCalledTimes(2);
      expect(admitted).toHaveBeenCalledTimes(2);
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it("reports a failed model apply and retries a provider-only selection on a fresh dispatch", async () => {
      const sessionId = "retry";
      listMembers(member(sessionId));
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const failure = new Error("Model unavailable");
      vi.mocked(setModel).mockRejectedValueOnce(failure);
      await chatSend({ sessionId, dispatchId: first, text: "Open" });

      expect(mockSendPromptInBackground).not.toHaveBeenCalled();
      expect(logged).toHaveBeenCalledWith(
        "A plugin's message was not sent:",
        failure,
      );
      expect(mockToastError).toHaveBeenCalledExactlyOnceWith(
        "A plugin could not send its message.",
      );
      expect(() => requireSessionInvocationSelection(sessionId)).toThrow(
        "configured provider and model",
      );
      await chatSend({ sessionId, dispatchId: first, text: "Open" });
      expect(acpPrepareSession).toHaveBeenCalledTimes(1);
      await chatSend({ sessionId, dispatchId: second, text: "Open" });

      expect(acpPrepareSession).toHaveBeenCalledTimes(2);
      expectOpening(sessionId, second);
      expect(admitted).toHaveBeenCalledTimes(1);
      expect(mockToastError).toHaveBeenCalledTimes(1);
    });
  });

  it("shares cold plugin chat preparation and forwards each distinct dispatch once", async () => {
    await renderShell();
    const sessionId = "unopened";
    const first = "10000000-0000-4000-8000-000000000001";
    const second = "10000000-0000-4000-8000-000000000002";
    const active = useChatSessionStore.getState().activeSessionId;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockAcpGetSessionInfo.mockClear().mockImplementationOnce(async () => {
      await pending;
      return {
        sessionId,
        providerId: "codex-acp",
        modelId: null,
        workingDir: "/tmp/unopened",
        accountId: "bound-account",
        messageCount: 0,
      };
    });
    setStoredModelPreference("codex-acp", {
      providerId: "codex-acp",
      modelId: "preferred",
      modelName: "Preferred",
    });
    const atSend: (ChatSession | undefined)[] = [];
    mockSendPromptInBackground.mockImplementation(async (id) => {
      atSend.push(useChatSessionStore.getState().getSession(id));
    });
    for (const dispatchId of [first, first, second])
      await chatSend({ sessionId, dispatchId, text: "Good morning" });
    expect(mockSendPromptInBackground).not.toHaveBeenCalled();
    await act(async () => release());
    await chatSend({ sessionId, dispatchId: first, text: "Good morning" });

    expect(mockAcpGetSessionInfo).toHaveBeenCalledExactlyOnceWith(sessionId);
    expect(
      vi
        .mocked(acpPrepareSession)
        .mock.calls.filter(([id]) => id === sessionId),
    ).toEqual([
      [sessionId, "codex-acp", "/tmp/unopened", { modelId: "preferred" }],
    ]);
    expect(
      mockSendPromptInBackground.mock.calls.map(
        ([id, text, harness, , options]) => [
          id,
          text,
          harness,
          options.acpPromptMetadata,
        ],
      ),
    ).toEqual(
      [first, second].map((flockPluginDispatchId) => [
        sessionId,
        "Good morning",
        "codex-acp",
        { flockPluginTurn: true, flockPluginDispatchId },
      ]),
    );
    for (const session of atSend)
      expect(session).toMatchObject({
        accountId: "bound-account",
        messageCount: 0,
        executionTarget: { harnessId: "codex-acp", modelId: "preferred" },
      });
    expect(useChatSessionStore.getState().activeSessionId).toBe(active);
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it("keeps a concrete model selected while plugin chat metadata was in flight", async () => {
    await renderShell();
    const sessionId = "restored";
    const selected = makeSession({ id: sessionId });
    mockAcpGetSessionInfo.mockImplementationOnce(async () => {
      useChatSessionStore.setState((state) => ({
        sessions: [...state.sessions, selected],
      }));
      return { sessionId, providerId: "codex-acp", modelId: "stale" };
    });
    await chatSend({
      sessionId,
      dispatchId: "10000000-0000-4000-8000-000000000001",
      text: "Hello",
    });
    expect(
      useChatSessionStore.getState().getSession(sessionId)?.executionTarget,
    ).toEqual(selected.executionTarget);
    expect(mockSendPromptInBackground).toHaveBeenCalledExactlyOnceWith(
      sessionId,
      "Hello",
      "claude-acp",
      undefined,
      expect.anything(),
    );
  });

  it("prepares an empty listed plugin chat on its harness's reported model without a saved preference", async () => {
    await renderShell();
    const sessionId = "listed";
    act(() => {
      useChatSessionStore.setState((state) => ({
        sessions: [
          ...state.sessions,
          makeSession({
            id: sessionId,
            messageCount: 0,
            executionTarget: { harnessId: "codex-acp" },
          }),
        ],
      }));
    });
    vi.mocked(setProvider).mockResolvedValueOnce({
      model: { modelId: "reported", modelName: "Reported" },
      reasoningEffort: null,
    });
    await chatSend({
      sessionId,
      dispatchId: "10000000-0000-4000-8000-000000000001",
      text: "Hello",
    });

    expect(mockAcpGetSessionInfo).not.toHaveBeenCalledWith(sessionId);
    expect(
      useChatSessionStore.getState().getSession(sessionId)?.executionTarget,
    ).toMatchObject({ harnessId: "codex-acp", modelId: "reported" });
    expect(mockSendPromptInBackground).toHaveBeenCalledTimes(1);
    expect(mockSendPromptInBackground.mock.calls[0][2]).toBe("codex-acp");
  });

  it("refuses a plugin send if neither preferences nor ACP resolve a model", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await renderShell();
    act(() =>
      useChatSessionStore
        .getState()
        .replaceSessionExecutionTarget("session-1", {
          harnessId: "codex-acp",
        }),
    );
    await chatSend({
      dispatchId: "10000000-0000-4000-8000-000000000001",
      sessionId: "session-1",
      text: "Hello",
    });
    expect(mockSendPromptInBackground).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith(
      "A plugin could not send its message.",
    );
  });

  it("says so when the host cannot find the plugin's chat", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await renderShell();
    mockAcpGetSessionInfo.mockRejectedValueOnce(new Error("Unknown session"));

    await chatSend({
      dispatchId: "10000000-0000-4000-8000-000000000001",
      sessionId: "gone",
      text: "Good morning",
    });

    expect(mockAcpGetSessionInfo).toHaveBeenCalledWith("gone");
    expect(mockSendPromptInBackground).not.toHaveBeenCalled();
    expect(mockToastError).toHaveBeenCalledWith(
      "A plugin could not send its message.",
    );
    expect(logged).toHaveBeenCalled();
  });

  it("says so when a plugin's turn could not be sent", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockSendPromptInBackground.mockRejectedValue(new Error("agent is busy"));
    await renderShell();

    await chatSend({
      dispatchId: "10000000-0000-4000-8000-000000000001",
      sessionId: "session-1",
      text: "Good morning",
    });

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(
        "A plugin could not send its message.",
      );
    });
    expect(logged).toHaveBeenCalled();
  });

  it.each([
    ["notices", false],
    ["sends", false],
    ["notices", true],
    ["sends", true],
  ] as const)("audit_fe_11_regression disposes the surviving listener when %s fails (late %s)", async (rejected, late) => {
    pluginHost.reject = rejected;
    let finish!: () => void;
    if (late)
      pluginHost.registration = new Promise((resolve) => {
        finish = resolve;
      });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const live = rejected === "notices" ? pluginHost.sends : pluginHost.notices;
    const dispose = vi.spyOn(live, "delete");
    const shell = render(<AppShell />);
    const diagnostic = rejected === "notices" ? "notices" : "turns";
    await waitFor(() =>
      expect(errors).toHaveBeenCalledWith(
        `Failed to listen for plugin ${diagnostic}`,
        expect.any(Error),
      ),
    );
    expect(live.size).toBe(late ? 0 : 1);
    shell.unmount();
    if (late) await act(async () => finish());
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(live.size).toBe(0);
    expect(
      errors.mock.calls.filter(([message]) =>
        String(message).startsWith("Failed to listen for plugin"),
      ),
    ).toHaveLength(1);
  });

  it("audit_fe_11_control forwards once after remount and disposes both registrations each time", async () => {
    const notices = vi.spyOn(pluginHost.notices, "delete");
    const sends = vi.spyOn(pluginHost.sends, "delete");
    const first = await renderShell();
    first.unmount();
    const shell = await renderShell();
    notify({ pluginId: "echo", name: "Echo", text: "Ready", tone: "neutral" });
    expect(mockToastMessage).toHaveBeenCalledExactlyOnceWith("Echo", {
      description: "Ready",
    });
    shell.unmount();
    expect(pluginHost.notices.size).toBe(0);
    expect(pluginHost.sends.size).toBe(0);
    expect(notices).toHaveBeenCalledTimes(2);
    expect(sends).toHaveBeenCalledTimes(2);
    expect(mockStopPluginStateSync).toHaveBeenCalledTimes(2);
  });
});
