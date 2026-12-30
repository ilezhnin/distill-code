import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import {
  type ChatSession,
  useChatSessionStore,
} from "@/features/chat/stores/chatSessionStore";
import { SearchView } from "@/features/search/ui/SearchView";
import { SessionHistoryView } from "@/features/sessions/ui/SessionHistoryView";
import { SessionListCapability } from "@/features/sessions/capabilities/SessionListCapability";
import { setSidebarGroupChatsByProjectEnabled } from "@/features/sidebar/lib/sidebarChatGroupingPreference";
import { i18n } from "@/shared/i18n";
import strings from "@/shared/i18n/locales/en/sessions.json";
import { samplePlugin, sampleSnapshot } from "./pluginFixtures";
import { resetPluginStore, usePluginStore } from "../stores/pluginStore";
import {
  resetPluginSidebarViewStore,
  usePluginSidebarViewStore,
} from "../stores/pluginSidebarViewStore";
import { currentSidebarPrivacy } from "../lib/sidebarPrivacy";

const now = "2026-06-09T00:00:00.000Z";
function session(id: string, archived = false): ChatSession {
  return {
    id,
    title: id,
    executionTarget: { harnessId: "claude-acp" },
    workingDir: "/tmp",
    createdAt: now,
    updatedAt: now,
    messageCount: 1,
    archivedAt: archived ? now : undefined,
  };
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(768);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1024);
  i18n.addResourceBundle("en", "sessions", strings, true, true);
  const plugin = samplePlugin();
  plugin.contributions.sidebarViews = [
    {
      id: "shelf",
      label: "Shelf",
      listCommand: "list",
      startChatCommand: "open",
    },
  ];
  usePluginStore.getState().applySnapshot(
    sampleSnapshot({
      plugins: [plugin],
      sidebarOwnedChats: { [plugin.id]: ["Private chat", "Private archive"] },
      historyAuthorities: { "Bound chat": plugin.id },
    }),
  );
  useChatSessionStore.setState({
    sessions: [
      session("Public chat"),
      session("Private chat"),
      session("Bound chat"),
      session("Public archive", true),
      session("Private archive", true),
    ],
    hasMoreSessions: false,
    hasMoreActiveSessions: false,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  resetPluginStore();
  resetPluginSidebarViewStore();
  setSidebarGroupChatsByProjectEnabled(true);
  useChatSessionStore.setState({ sessions: [] });
});

it("audit_m_1_regression ignores list claims and releases verified chats on disable", () => {
  usePluginSidebarViewStore.setState({
    entries: {
      "sample-plugin/shelf": {
        state: "ready",
        message: null,
        items: [
          "Public chat",
          "Bound chat",
          "Private chat",
          "Missing chat",
        ].map((chatId) => ({
          id: chatId,
          name: chatId,
          primary: false,
          quiet: false,
          chatId,
        })),
      },
    },
  });
  expect(currentSidebarPrivacy().owned).toEqual(
    new Set(["Private chat", "Private archive"]),
  );
  usePluginStore.setState((s) => ({
    plugins: s.plugins.map((p) => ({ ...p, status: "disabled" as const })),
  }));
  expect(currentSidebarPrivacy().owned.size).toBe(0);
});

it.each([
  true,
  false,
])("omits even an active owned chat from sidebar with grouping %s", async (grouped) => {
  setSidebarGroupChatsByProjectEnabled(grouped);
  renderWithProviders(
    <QueryClientProvider client={new QueryClient()}>
      <SessionListCapability
        activeSessionId="Private chat"
        collapsed={false}
        labelTransition=""
        labelVisible
        projects={[]}
        surface={{
          variant: "embedded",
          renderDragHandle: () => null,
          showTopDivider: false,
          preview: true,
        }}
      />
    </QueryClientProvider>,
  );
  await screen.findByText("Public chat");
  expect(screen.queryByText("Private chat")).toBeNull();
  expect(screen.getByText("Bound chat")).toBeVisible();
});

it("filters both history scopes including the archive count", async () => {
  renderWithProviders(<SessionHistoryView />);
  await screen.findByText("Public chat");
  expect(screen.queryByText("Private chat")).toBeNull();
  fireEvent.mouseDown(await screen.findByText("Archived (1)"), { button: 0 });
  await screen.findByText("Public archive");
  expect(screen.queryByText("Private archive")).toBeNull();
  act(() => usePluginStore.setState({ plugins: [] }));
  await screen.findByText("Private archive");
});

it("filters recent and matching chat results in search", async () => {
  renderWithProviders(
    <SearchView
      variant="dialog"
      onExit={vi.fn()}
      onSelectSearchResult={vi.fn()}
      onOpenExtension={vi.fn()}
      onOpenAgent={vi.fn()}
      onOpenSkill={vi.fn()}
    />,
  );
  await screen.findByText("Public chat");
  expect(screen.queryByText("Private chat")).toBeNull();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "chat" } });
  await screen.findByRole("tablist");
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /Public chat/i })).toBeVisible(),
  );
  expect(screen.queryByRole("button", { name: /Private chat/i })).toBeNull();
});
