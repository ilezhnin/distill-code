import { useState } from "react";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import * as api from "../api/plugins";
import {
  PluginSidebarNav,
  type PluginViewTarget,
} from "../contributions/PluginSidebarNav";
import { readSidebarItems } from "../lib/sidebarViewItems";
import { resetPluginSidebarViewStore } from "../stores/pluginSidebarViewStore";
import { resetPluginStore, usePluginStore } from "../stores/pluginStore";
import { PluginSidebarView } from "../ui/PluginSidebarView";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "./pluginFixtures";

vi.mock("../api/plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  restorePluginChat: vi.fn(),
  lockSidebarVisibility: vi.fn(),
  unlockSidebarVisibility: vi.fn(),
  updateSidebarVisibility: vi.fn(),
  invokePluginAction: vi.fn(),
  setPluginChatEnabled: vi.fn(),
}));

vi.mock("@/shared/api/acp", async (original) => ({
  ...(await original<typeof import("@/shared/api/acp")>()),
  acpGetSessionInfo: async (sessionId: string) => ({
    sessionId,
    title: "Restored",
    messageCount: 2,
  }),
}));

const VIEW: api.PluginSidebarViewDescriptor = {
  id: "shelf",
  label: "Shelf",
  description: "Things kept on the shelf.",
  icon: "sparkles",
  previewInSidebar: true,
  emptyTitle: "The shelf is empty",
  emptyDescription: "Put the first thing on it.",
  createLabel: "Add a thing",
  primarySectionTitle: "Main thing",
  secondarySectionTitle: "Other things",
  listCommand: "list",
  createCommand: "create",
  startChatCommand: "open",
  itemArg: "thing",
  configureSections: [
    { title: "Basics", commands: ["rename"] },
    { title: "Manner", commands: ["hush"] },
  ],
};

const THING_FIELD: api.PluginCommandField = {
  key: "thing",
  label: "Thing",
  type: "string",
  required: true,
};

function plugin(overrides: Partial<api.PluginInfo> = {}) {
  return samplePlugin({
    contributions: {
      chatToolbarToggles: [],
      messageActions: [],
      statusPills: [],
      settings: [],
      commands: [
        { id: "list", label: "List" },
        {
          id: "create",
          label: "Create thing",
          fields: [{ key: "name", label: "Name", type: "string" }],
        },
        { id: "open", label: "Open" },
        {
          id: "rename",
          label: "Rename",
          fields: [THING_FIELD, { key: "name", label: "Name", type: "string" }],
        },
        { id: "hush", label: "Hush", fields: [THING_FIELD] },
      ],
      sidebarViews: [VIEW],
    },
    ...overrides,
  });
}

const ITEMS = [
  { id: "a", name: "Mira Vale", subtitle: "Keeper", primary: true, count: 12 },
  { id: "b", name: "Sol", subtitle: "Runner", quiet: true, chatId: "chat-9" },
  { id: "c", name: "Ada", count: 1 },
  { id: "d", name: "Bea" },
  { id: "e", name: "Cy" },
  { id: "f", name: "Dov" },
];

/** Answers each command by its id. `list` answers `items`. */
function answerCommands(items: unknown, others: Record<string, unknown> = {}) {
  vi.mocked(api.invokePluginAction).mockImplementation(async (invocation) =>
    invocation.actionId === "list" ? items : others[invocation.actionId],
  );
}

function setPlugins(plugins: api.PluginInfo[]) {
  usePluginStore.getState().applySnapshot(sampleSnapshot({ plugins }));
}

function renderView() {
  const props = {
    onCreateChat: vi.fn(async () => "chat-new"),
    onOpenChat: vi.fn(),
    isChatAvailable: vi.fn(() => true),
  };
  function Page() {
    const [target, navigate] = useState<PluginViewTarget>({
      pluginId: "sample-plugin",
      viewId: "shelf",
    });
    return <PluginSidebarView {...target} {...props} onNavigate={navigate} />;
  }
  renderWithProviders(<Page />);
  return props;
}

function renderNav(collapsed = false, activeSessionId?: string) {
  const onOpen = vi.fn();
  const chat = {
    onCreateChat: vi.fn(async () => "chat-new"),
    onOpenChat: vi.fn(),
    isChatAvailable: vi.fn(() => true),
  };
  const { unmount } = renderWithProviders(
    <PluginSidebarNav
      chat={chat}
      activeView={activeSessionId ? "chat" : "home"}
      activeSessionId={activeSessionId}
      active={null}
      collapsed={collapsed}
      labelTransition=""
      labelVisible={!collapsed}
      onOpen={onOpen}
    />,
  );
  return { onOpen, chat, unmount };
}

describe("plugin sidebar views", () => {
  beforeEach(() => {
    window.localStorage.clear();
    loadPluginStrings();
    vi.clearAllMocks();
    vi.mocked(api.restorePluginChat).mockResolvedValue(true);
    resetPluginStore();
    resetPluginSidebarViewStore();
  });

  function lockState(revealed: boolean) {
    usePluginStore.setState({
      sidebarVisibility: {
        "sample-plugin/shelf": { hiddenIds: ["b"], hasPin: true, revealed },
      },
    });
  }

  async function menu(name = "More options") {
    const button = screen.getByRole("button", { name });
    fireEvent.keyDown(button, { key: "Enter" });
    return screen.findByRole("menuitem", { name: "Hide / Show…" });
  }

  it("locks the active preview from its header and keeps Hide / Show when all items disappear", async () => {
    setPlugins([plugin()]);
    answerCommands([ITEMS[1]]);
    lockState(true);
    const { onOpen } = renderNav(false, "chat-9");
    expect(
      await screen.findByRole("button", { name: "Open Shelf: Sol" }),
    ).toHaveAttribute("aria-current", "page");
    await menu("Options for Shelf");
    expect(screen.queryByRole("menuitem", { name: "Add a thing" })).toBeNull();
    vi.mocked(api.lockSidebarVisibility).mockImplementationOnce(async () =>
      lockState(false),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Hide private items" }),
    );
    expect(api.lockSidebarVisibility).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Sol")).toBeNull();
    expect(screen.queryByRole("button", { name: "Collapse Shelf" })).toBeNull();
    const manage = await menu("Options for Shelf");
    expect(
      screen.queryByRole("menuitem", { name: "Hide private items" }),
    ).toBeNull();
    fireEvent.click(manage);
    expect(await screen.findByLabelText("PIN")).toBeVisible();
    vi.mocked(api.unlockSidebarVisibility).mockImplementationOnce(async () =>
      lockState(true),
    );
    fireEvent.change(screen.getByLabelText("PIN"), {
      target: { value: "1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Unlock & manage" }));
    expect(
      await screen.findByRole("checkbox", { name: "Hide Sol" }),
    ).toBeChecked();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("keeps the menu when every item is hidden, refuses a wrong PIN and locks again", async () => {
    setPlugins([plugin()]);
    answerCommands([ITEMS[1]]);
    lockState(false);
    renderNav();
    renderView();
    expect(await screen.findByText("The shelf is empty")).toBeVisible();
    expect(screen.queryByText("Sol")).toBeNull();
    expect(screen.queryByRole("button", { name: "Collapse Shelf" })).toBeNull();
    const manage = await menu();
    expect(screen.getByRole("menuitem", { name: "Add a thing" })).toBeVisible();
    fireEvent.click(manage);
    const pin = await screen.findByLabelText("PIN");
    expect(pin).toHaveAttribute("type", "password");
    expect(screen.queryByText("Hide Sol")).toBeNull();
    vi.mocked(api.unlockSidebarVisibility)
      .mockRejectedValueOnce("Incorrect PIN")
      .mockImplementationOnce(async () => lockState(true));
    fireEvent.change(pin, { target: { value: "1111" } });
    fireEvent.click(screen.getByRole("button", { name: "Show hidden" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect PIN");
    fireEvent.change(pin, { target: { value: "1234" } });
    const form = pin.closest("form");
    if (!form) throw new Error("Missing PIN form");
    fireEvent.submit(form);
    expect(
      await screen.findByRole("button", { name: "View Sol" }),
    ).toBeVisible();
    await menu();
    vi.mocked(api.lockSidebarVisibility).mockImplementationOnce(async () =>
      lockState(false),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Hide private items" }),
    );
    await waitFor(() => expect(screen.queryByText("Sol")).toBeNull());
    expect(api.lockSidebarVisibility).toHaveBeenCalledWith(
      "sample-plugin",
      "shelf",
    );
  });

  it("unlocks into the checklist and checks PIN confirmation before saving", async () => {
    setPlugins([plugin()]);
    answerCommands([ITEMS[1]]);
    lockState(false);
    renderView();
    await screen.findByText("The shelf is empty");
    fireEvent.click(await menu());
    vi.mocked(api.unlockSidebarVisibility).mockImplementationOnce(async () =>
      lockState(true),
    );
    fireEvent.change(await screen.findByLabelText("PIN"), {
      target: { value: "1234" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Unlock & manage" }));
    const check = await screen.findByRole("checkbox", { name: "Hide Sol" });
    expect(check).toBeChecked();
    fireEvent.click(check);
    fireEvent.change(screen.getByLabelText("Change PIN (optional)"), {
      target: { value: "5678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save & hide" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("do not match");
    fireEvent.change(screen.getByLabelText("Confirm PIN"), {
      target: { value: "5678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save & hide" }));
    await waitFor(() =>
      expect(api.updateSidebarVisibility).toHaveBeenCalledWith(
        "sample-plugin",
        "shelf",
        [],
        { set: "5678" },
        false,
      ),
    );
  });

  it("reads items from a list or from an object, and features one", () => {
    expect(readSidebarItems(null)).toEqual([]);
    expect(
      readSidebarItems({
        items: [
          { id: "a", name: " Mira ", primary: true, count: 2.9 },
          { id: "a", name: "Twice" },
          { name: "No id" },
          { id: 7, primary: true, quiet: true, chatId: "c1" },
        ],
      }),
    ).toEqual([
      { id: "a", name: "Mira", primary: true, quiet: false, count: 2 },
      { id: "7", name: "7", primary: false, quiet: true, chatId: "c1" },
    ]);
  });

  it("lists a view in the sidebar only while its plugin runs", async () => {
    answerCommands([]);
    setPlugins([plugin()]);
    const { onOpen } = renderNav();
    fireEvent.click(screen.getByRole("button", { name: "Shelf" }));
    expect(onOpen).toHaveBeenCalledWith({
      pluginId: "sample-plugin",
      viewId: "shelf",
    });
    // No item yet: no preview under the entry.
    await waitFor(() => expect(api.invokePluginAction).toHaveBeenCalled());
    expect(
      document.querySelector('[data-slot="plugin-sidebar-preview"]'),
    ).toBeNull();

    for (const status of ["disabled", "crashed"] as const) {
      setPlugins([plugin({ status })]);
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: "Shelf" })).toBeNull(),
      );
      setPlugins([plugin()]);
      await screen.findByRole("button", { name: "Shelf" });
    }
    setPlugins([]);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Shelf" })).toBeNull(),
    );
  });

  it("previews the first items under the entry while the sidebar is open", async () => {
    answerCommands({ items: ITEMS });
    setPlugins([plugin()]);
    const { onOpen } = renderNav();
    const preview = await screen.findByRole("button", {
      name: "Open Shelf: Mira Vale",
    });
    expect(api.invokePluginAction).toHaveBeenCalledWith({
      pluginId: "sample-plugin",
      actionId: "list",
      sessionId: "",
    });
    expect(within(preview).getByText("Mira Vale")).toBeInTheDocument();
    expect(within(preview).getByText("MV")).toBeInTheDocument();
    // The count opens the whole gallery.
    expect(
      document.querySelectorAll('[data-slot="plugin-sidebar-item-mark"]'),
    ).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "+2" }));
    expect(onOpen).toHaveBeenLastCalledWith({
      pluginId: "sample-plugin",
      viewId: "shelf",
    });
  });

  it("remembers each disclosure without opening the gallery or a chat", async () => {
    const sample = plugin();
    sample.contributions.sidebarViews.push({
      ...VIEW,
      id: "desk",
      label: "Desk",
    });
    answerCommands(ITEMS);
    setPlugins([sample]);
    const { onOpen, chat, unmount } = renderNav();
    const toggle = await screen.findByRole("button", {
      name: "Collapse Shelf",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(
      window.localStorage.getItem(
        "flock:sidebar:preview-expanded:sample-plugin/shelf",
      ),
    ).toBe("false");
    expect(
      screen.queryByRole("button", { name: "Open Shelf: Sol" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Open Desk: Sol" }),
    ).toBeVisible();
    expect(onOpen).not.toHaveBeenCalled();
    expect(chat.onOpenChat).not.toHaveBeenCalled();
    expect(chat.onCreateChat).not.toHaveBeenCalled();
    unmount();
    const again = renderNav();
    fireEvent.click(screen.getByRole("button", { name: "Expand Shelf" }));
    expect(
      screen.getByRole("button", { name: "Open Shelf: Sol" }),
    ).toBeVisible();
    expect(again.onOpen).not.toHaveBeenCalled();
    again.unmount();
    renderNav();
    expect(
      screen.getByRole("button", { name: "Collapse Shelf" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("restores a bound chat before opening and refreshing the list", async () => {
    answerCommands(ITEMS);
    usePluginStore.getState().applySnapshot(
      sampleSnapshot({
        plugins: [plugin()],
        chatEnabled: { "chat-9": ["sample-plugin"] },
      }),
    );
    const { chat, onOpen } = renderNav();
    const row = await screen.findByRole("button", { name: "Open Shelf: Sol" });
    vi.mocked(api.invokePluginAction).mockClear();
    fireEvent.click(row);
    await waitFor(() => expect(chat.onOpenChat).toHaveBeenCalledWith("chat-9"));
    expect(api.restorePluginChat).toHaveBeenCalledWith(
      "sample-plugin",
      "chat-9",
    );
    expect(api.restorePluginChat).toHaveBeenCalledBefore(chat.onOpenChat);
    expect(chat.onCreateChat).not.toHaveBeenCalled();
    expect(api.setPluginChatEnabled).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    expect(api.invokePluginAction).toHaveBeenCalledExactlyOnceWith({
      pluginId: "sample-plugin",
      actionId: "list",
      sessionId: "",
    });
    expect(chat.onOpenChat).toHaveBeenCalledBefore(
      vi.mocked(api.invokePluginAction),
    );
  });

  it("does not replace a chat when SQLite could not answer", async () => {
    answerCommands(ITEMS);
    setPlugins([plugin()]);
    vi.mocked(api.restorePluginChat).mockRejectedValueOnce(
      "Could not read the chat",
    );
    const { chat } = renderNav();
    fireEvent.click(
      await screen.findByRole("button", { name: "Open Shelf: Sol" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not read the chat",
    );
    expect(chat.onCreateChat).not.toHaveBeenCalled();
    expect(chat.onOpenChat).not.toHaveBeenCalled();
  });

  it("replaces an unavailable chat and binds the item before opening", async () => {
    answerCommands(ITEMS);
    vi.mocked(api.setPluginChatEnabled).mockResolvedValue(undefined);
    setPlugins([plugin()]);
    const { chat, onOpen } = renderNav();
    vi.mocked(api.restorePluginChat).mockResolvedValueOnce(false);
    fireEvent.click(
      await screen.findByRole("button", { name: "Open Shelf: Sol" }),
    );
    await waitFor(() =>
      expect(chat.onOpenChat).toHaveBeenCalledWith("chat-new"),
    );
    expect(api.restorePluginChat).toHaveBeenCalledWith(
      "sample-plugin",
      "chat-9",
    );
    expect(api.setPluginChatEnabled).toHaveBeenCalledWith(
      "sample-plugin",
      "chat-new",
      true,
    );
    expect(api.invokePluginAction).toHaveBeenCalledWith({
      pluginId: "sample-plugin",
      actionId: "open",
      sessionId: "chat-new",
      args: { thing: "b", bindChat: true },
    });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("reports a denied activation in the preview without navigating", async () => {
    answerCommands(ITEMS);
    vi.mocked(api.setPluginChatEnabled).mockRejectedValue("Access denied");
    const sample = plugin();
    sample.contributions.sidebarViews = [
      { ...VIEW, startChatCommand: undefined },
    ];
    setPlugins([sample]);
    const { chat, onOpen } = renderNav();
    fireEvent.click(
      await screen.findByRole("button", { name: "Open Shelf: Sol" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Access denied");
    expect(chat.onOpenChat).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("shows no preview in a collapsed sidebar", async () => {
    answerCommands({ items: ITEMS });
    setPlugins([plugin()]);
    renderNav(true);
    await screen.findByRole("button", { name: "Shelf" });
    expect(
      document.querySelector('[data-slot="plugin-sidebar-preview"]'),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Collapse Shelf" })).toBeNull();
    expect(api.invokePluginAction).not.toHaveBeenCalled();
  });

  it("shows an empty page with a way to create the first item", async () => {
    answerCommands([]);
    setPlugins([plugin()]);
    renderView();
    expect(
      await screen.findByRole("heading", { name: "The shelf is empty" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Put the first thing on it.")).toBeInTheDocument();

    // The create command takes a name: its form opens in a dialog.
    answerCommands({ items: [ITEMS[0]] }, { create: { id: "a" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a thing" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a thing" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
      target: { value: "Mira Vale" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Run Create thing" }),
    );
    await waitFor(() =>
      expect(api.invokePluginAction).toHaveBeenCalledWith({
        pluginId: "sample-plugin",
        actionId: "create",
        sessionId: "",
        args: { name: "Mira Vale" },
      }),
    );
    // The dialog closes and the page lists what the plugin has now.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Mira Vale")).toBeInTheDocument();
    expect(screen.queryByText("The shelf is empty")).toBeNull();
  });

  it("shows a single square gallery with an add tile and item facts", async () => {
    answerCommands({ items: ITEMS });
    setPlugins([plugin()]);
    renderView();
    const gallery = await screen.findByRole("region", { name: "Shelf" });
    const grid = gallery.querySelector('[data-slot="plugin-gallery"]');
    if (!grid) throw new Error("Missing gallery");
    expect(grid).toHaveClass(
      "-mx-2",
      "grid",
      "gap-x-8",
      "gap-y-10",
      "grid-cols-2",
      "sm:grid-cols-3",
      "xl:grid-cols-[repeat(4,minmax(0,16rem))]",
      "xl:justify-between",
    );
    expect(grid.children).toHaveLength(7);
    expect(grid.firstElementChild).toContainElement(
      screen.getByRole("button", { name: "Add a thing" }),
    );
    expect(grid.closest(".my-auto")).toBeNull();
    expect(
      grid.querySelectorAll(
        '[data-slot="plugin-sidebar-item-mark"].aspect-square',
      ),
    ).toHaveLength(6);
    for (const label of [
      "PRIMARY",
      "Mira Vale",
      "Keeper",
      "12 messages",
      "MV",
      "1 message",
      "Runner",
    ])
      expect(within(gallery).getByText(label)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Start a chat with Mira Vale" }),
    ).toHaveTextContent("Chat");
    expect(
      screen.getByRole("button", { name: "View Sol" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Quiet mode is on" })).toBeVisible();
    expect(document.body.textContent).not.toMatch(/[{}]|"id"/);
  });

  it("configures an item in tabs, with its id filled in and hidden", async () => {
    answerCommands({ items: ITEMS }, { rename: null });
    setPlugins([plugin()]);
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "View Sol" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await screen.findByRole("heading", { name: "Sol" });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Basics",
      "Manner",
    ]);
    expect(screen.queryByRole("textbox", { name: /Thing/ })).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Sol the Second" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Run Rename" }));
    await waitFor(() =>
      expect(api.invokePluginAction).toHaveBeenCalledWith({
        pluginId: "sample-plugin",
        actionId: "rename",
        sessionId: "",
        args: { name: "Sol the Second", thing: "b" },
      }),
    );
  });

  it("sends an item's id only to the commands that take it", async () => {
    answerCommands({ items: ITEMS }, { hush: null, tally: null, seek: null });
    const base = plugin();
    setPlugins([
      plugin({
        contributions: {
          ...base.contributions,
          commands: [
            ...base.contributions.commands,
            { id: "tally", label: "Tally" },
            {
              id: "seek",
              label: "Seek",
              fields: [{ key: "word", label: "Word", type: "string" }],
            },
          ],
          sidebarViews: [
            {
              ...VIEW,
              configureSections: [
                { title: "Basics", commands: ["hush", "tally", "seek"] },
              ],
            },
          ],
        },
      }),
    ]);
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "View Sol" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await screen.findByRole("heading", { name: "Sol" });
    const run = async (name: string, invocation: object) => {
      const button = screen.getByRole("button", { name });
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
      await waitFor(() =>
        expect(api.invokePluginAction).toHaveBeenCalledWith({
          pluginId: "sample-plugin",
          sessionId: "",
          ...invocation,
        }),
      );
    };
    await run("Hush", { actionId: "hush", args: { thing: "b" } });
    await run("Tally", { actionId: "tally" });
    fireEvent.change(screen.getByRole("textbox", { name: "Word" }), {
      target: { value: "lamp" },
    });
    await run("Run Seek", { actionId: "seek", args: { word: "lamp" } });
  });

  it.each([
    ["count and quiet", { count: 12, quiet: true }],
    ["messageCount and quietMode", { messageCount: 12, quietMode: true }],
  ])("shows the messages and the quiet mark of an item with %s", async (_, facts) => {
    answerCommands({
      items: [
        { id: "a", name: "Mira Vale", primary: true, ...facts },
        { id: "b", name: "Sol", ...facts },
      ],
    });
    setPlugins([plugin()]);
    renderView();
    expect(await screen.findAllByText("12 messages")).toHaveLength(2);
    expect(
      screen.getAllByRole("img", { name: "Quiet mode is on" }),
    ).toHaveLength(2);

    renderNav();
    const preview = await screen.findByRole("button", {
      name: "Open Shelf: Mira Vale",
    });
    expect(within(preview).getByTitle("12 messages")).toHaveTextContent("12");
    expect(preview.querySelector(".lucide-moon")).not.toBeNull();
  });

  it("prefers count and quiet, and leaves out what is no count or flag", () => {
    const [both, wrong] = readSidebarItems([
      { id: "a", count: 0, messageCount: 5, quiet: false, quietMode: true },
      { id: "b", messageCount: -1, quietMode: "yes" },
    ]);
    expect(both).toMatchObject({ count: 0, quiet: false });
    expect(wrong.count).toBeUndefined();
    expect(wrong.quiet).toBe(false);
  });

  it("starts a chat for an item: new chat, plugin on, bound, opened", async () => {
    answerCommands({ items: ITEMS }, { open: { bound: true } });
    vi.mocked(api.setPluginChatEnabled).mockResolvedValue(undefined);
    setPlugins([plugin()]);
    const props = renderView();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Start a chat with Mira Vale",
      }),
    );
    await waitFor(() =>
      expect(props.onOpenChat).toHaveBeenCalledWith("chat-new"),
    );
    expect(props.onCreateChat).toHaveBeenCalledTimes(1);
    expect(api.setPluginChatEnabled).toHaveBeenCalledWith(
      "sample-plugin",
      "chat-new",
      true,
    );
    expect(api.invokePluginAction).toHaveBeenCalledWith({
      pluginId: "sample-plugin",
      actionId: "open",
      sessionId: "chat-new",
      args: { thing: "a", bindChat: true },
    });
    const order = [
      props.onCreateChat.mock.invocationCallOrder[0],
      vi.mocked(api.setPluginChatEnabled).mock.invocationCallOrder[0],
      props.onOpenChat.mock.invocationCallOrder[0],
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("reopens the chat an item is bound to", async () => {
    answerCommands({ items: ITEMS }, { open: null });
    vi.mocked(api.setPluginChatEnabled).mockResolvedValue(undefined);
    setPlugins([plugin()]);
    const props = renderView();
    fireEvent.click(
      await screen.findByRole("button", { name: "Start a chat with Sol" }),
    );
    await waitFor(() =>
      expect(props.onOpenChat).toHaveBeenCalledWith("chat-9"),
    );
    expect(props.onCreateChat).not.toHaveBeenCalled();
    expect(api.setPluginChatEnabled).toHaveBeenCalledWith(
      "sample-plugin",
      "chat-9",
      true,
    );
    expect(api.invokePluginAction).not.toHaveBeenCalledWith(
      expect.objectContaining({ actionId: "open" }),
    );
  });

  it("says in place why a chat did not start, and opens none", async () => {
    answerCommands({ items: ITEMS });
    vi.mocked(api.setPluginChatEnabled).mockRejectedValue(
      "This chat cannot take a plugin.",
    );
    setPlugins([plugin()]);
    const props = renderView();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Start a chat with Mira Vale",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This chat cannot take a plugin.",
    );
    expect(props.onOpenChat).not.toHaveBeenCalled();
  });

  it("shows nothing once the plugin is switched off", async () => {
    answerCommands({ items: ITEMS });
    setPlugins([plugin()]);
    renderView();
    await screen.findByText("Mira Vale");
    act(() => setPlugins([plugin({ status: "disabled" })]));
    await waitFor(() => expect(screen.queryByText("Mira Vale")).toBeNull());
  });
});
