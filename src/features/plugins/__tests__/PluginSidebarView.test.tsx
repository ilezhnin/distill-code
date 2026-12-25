import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import * as api from "../api/plugins";
import { PluginSidebarNav } from "../contributions/PluginSidebarNav";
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
  invokePluginAction: vi.fn(),
  setPluginChatEnabled: vi.fn(),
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
  renderWithProviders(
    <PluginSidebarView pluginId="sample-plugin" viewId="shelf" {...props} />,
  );
  return props;
}

function renderNav(collapsed = false) {
  const onOpen = vi.fn();
  renderWithProviders(
    <PluginSidebarNav
      active={null}
      collapsed={collapsed}
      labelTransition=""
      labelVisible={!collapsed}
      onOpen={onOpen}
    />,
  );
  return onOpen;
}

describe("plugin sidebar views", () => {
  beforeEach(() => {
    loadPluginStrings();
    vi.clearAllMocks();
    resetPluginStore();
    resetPluginSidebarViewStore();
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
    const onOpen = renderNav();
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
    const onOpen = renderNav();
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
    // Three more marks, and the rest as a count.
    expect(
      preview.querySelectorAll('[data-slot="plugin-sidebar-item-mark"]'),
    ).toHaveLength(4);
    expect(within(preview).getByText("+2")).toBeInTheDocument();
    fireEvent.click(preview);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("shows no preview in a collapsed sidebar", async () => {
    answerCommands({ items: ITEMS });
    setPlugins([plugin()]);
    renderNav(true);
    await screen.findByRole("button", { name: "Shelf" });
    expect(
      document.querySelector('[data-slot="plugin-sidebar-preview"]'),
    ).toBeNull();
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

  it("features the primary item above the others", async () => {
    answerCommands({ items: ITEMS });
    setPlugins([plugin()]);
    renderView();
    const primary = within(
      await screen.findByRole("region", { name: "Main thing" }),
    );
    expect(primary.getByText("PRIMARY")).toBeInTheDocument();
    expect(primary.getByText("Mira Vale")).toBeInTheDocument();
    expect(primary.getByText("Keeper")).toBeInTheDocument();
    expect(primary.getByText("12 messages")).toBeInTheDocument();
    expect(primary.getByText("MV")).toBeInTheDocument();
    expect(
      primary.getByRole("button", { name: "Start a chat with Mira Vale" }),
    ).toHaveTextContent("Start chat");
    expect(
      primary.getByRole("button", { name: "Configure Mira Vale" }),
    ).toBeInTheDocument();

    const others = within(screen.getByRole("region", { name: "Other things" }));
    expect(others.getAllByRole("listitem")).toHaveLength(5);
    const sol = within(others.getByText("Sol").closest("li") as HTMLElement);
    expect(sol.getByText("Runner")).toBeInTheDocument();
    expect(sol.getByRole("img", { name: "Quiet mode is on" })).toBeVisible();
    expect(
      sol.getByRole("button", { name: "Start a chat with Sol" }),
    ).toHaveTextContent("Chat");
    expect(others.getByText("1 message")).toBeInTheDocument();
    expect(others.queryByText("Mira Vale")).toBeNull();
    // Nothing a plugin answered is shown as raw data.
    expect(document.body.textContent).not.toMatch(/[{}]|"id"/);
  });

  it("configures an item in tabs, with its id filled in and hidden", async () => {
    answerCommands({ items: ITEMS }, { rename: null });
    setPlugins([plugin()]);
    renderView();
    fireEvent.click(
      await screen.findByRole("button", { name: "Configure Sol" }),
    );
    const dialog = within(
      await screen.findByRole("dialog", { name: "Configure Sol" }),
    );
    expect(dialog.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Basics",
      "Manner",
    ]);
    expect(dialog.queryByRole("textbox", { name: /Thing/ })).toBeNull();
    fireEvent.change(dialog.getByRole("textbox", { name: "Name" }), {
      target: { value: "Sol the Second" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Run Rename" }));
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
    fireEvent.click(
      await screen.findByRole("button", { name: "Configure Sol" }),
    );
    const dialog = within(
      await screen.findByRole("dialog", { name: "Configure Sol" }),
    );
    const run = async (name: string, invocation: object) => {
      const button = dialog.getByRole("button", { name });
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
    fireEvent.change(dialog.getByRole("textbox", { name: "Word" }), {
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
    for (const name of ["Main thing", "Other things"]) {
      const section = within(await screen.findByRole("region", { name }));
      expect(section.getByText("12 messages")).toBeInTheDocument();
      expect(
        section.getByRole("img", { name: "Quiet mode is on" }),
      ).toBeInTheDocument();
    }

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
    expect(api.invokePluginAction).toHaveBeenCalledWith({
      pluginId: "sample-plugin",
      actionId: "open",
      sessionId: "chat-9",
      args: { thing: "b", bindChat: true },
    });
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
    setPlugins([plugin({ status: "disabled" })]);
    await waitFor(() => expect(screen.queryByText("Mira Vale")).toBeNull());
  });
});
