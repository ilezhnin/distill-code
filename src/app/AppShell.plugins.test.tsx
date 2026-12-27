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
import { useRuntimeConfigStore } from "@/shared/runtime-config/runtimeConfigStore";
import { DEFAULT_RUNTIME_CONFIG } from "@/shared/runtime-config/schema";
import { AppShell } from "./AppShell";
import { persistHomeSessionId } from "./lib/homeSessionStorage";
import type { AppShellContent as AppShellContentType } from "./ui/AppShellContent";

const mockAcpCreateSession = vi.hoisted(() => vi.fn());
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
    lockSidebarVisibility: vi.fn(),
    invokePluginAction: vi.fn(),
    setPluginChatEnabled: vi.fn(),
    onPluginNotification: async (
      shown: (notification: PluginNotification) => void,
    ) => {
      pluginHost.notices.add(shown);
      return () => pluginHost.notices.delete(shown);
    },
    onPluginChatSend: async (sent: (sent: PluginChatSend) => void) => {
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

vi.mock("@/shared/api/acp", () => ({
  acpGetSessionInfo: async (sessionId: string) => ({
    sessionId,
    title: "Calling chat",
    messageCount: 1,
  }),
  acpPrepareSession: vi.fn().mockResolvedValue({}),
  acpCreateSession: (...args: unknown[]) => mockAcpCreateSession(...args),
  acpListSessionsPage: (...args: unknown[]) => mockAcpListSessionsPage(...args),
  acpLoadSession: (...args: unknown[]) => mockAcpLoadSession(...args),
  discoverAcpProviders: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/shared/api/acpApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/api/acpApi")>();
  return {
    ...actual,
    archiveSession: (...args: unknown[]) => mockAcpArchiveSession(...args),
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
    executionTarget: { harnessId: "claude-acp" },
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
    pluginHost.notices.clear();
    pluginHost.sends.clear();
    mockAcpCreateSession.mockReset();
    mockAcpCreateSession.mockResolvedValue({ sessionId: "created-session" });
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
      }),
    );
  }

  it("keeps the gallery on the parent row and opens the selected chat from its preview", async () => {
    setupShelf();
    await renderShell();
    const toggle = await screen.findByRole("button", {
      name: "Collapse Shelf",
    });
    fireEvent.click(toggle);
    expect(screen.getByTestId("active-view")).toHaveTextContent("home");
    expect(
      screen.queryByRole("button", { name: "Open Shelf: Sol" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Shelf" }));
    fireEvent.click(await screen.findByRole("button", { name: "View Sol" }));
    expect(await screen.findByRole("heading", { name: "Sol" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Expand Shelf" }));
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
    fireEvent.click(await screen.findByRole("button", { name: "Shelf" }));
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
    expect(
      useChatSessionStore.getState().getSession("session-1")?.archivedAt,
    ).toBeTruthy();
  });

  it("leaves a private profile as soon as its item is hidden", async () => {
    setupShelf();
    await renderShell();
    fireEvent.click(await screen.findByRole("button", { name: "Shelf" }));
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
    );
    expect(invokePluginAction).toHaveBeenCalledWith({
      pluginId: "sample-plugin",
      actionId: "open",
      sessionId: "created-session",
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

  it("sends a plugin's turn into its chat as a background message of the chat's agent", async () => {
    await renderShell();

    await chatSend({ sessionId: "session-1", text: "Good morning" });

    expect(mockSendPromptInBackground).toHaveBeenCalledTimes(1);
    expect(mockSendPromptInBackground).toHaveBeenCalledWith(
      "session-1",
      "Good morning",
      "claude-acp",
      undefined,
      // The host tells a plugin's turn from the operator's by this mark.
      { acpPromptMetadata: { flockPluginTurn: true } },
    );
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it("says so when a plugin's turn names a chat that is not open", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await renderShell();

    await chatSend({ sessionId: "gone", text: "Good morning" });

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

    await chatSend({ sessionId: "session-1", text: "Good morning" });

    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(
        "A plugin could not send its message.",
      );
    });
    expect(logged).toHaveBeenCalled();
  });

  it("stops listening and following plugin state when the shell goes", async () => {
    const shell = await renderShell();

    shell.unmount();

    await waitFor(() => {
      expect(pluginHost.notices.size).toBe(0);
      expect(pluginHost.sends.size).toBe(0);
    });
    expect(mockStopPluginStateSync).toHaveBeenCalledTimes(1);
  });
});
