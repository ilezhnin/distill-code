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
import * as rootSettings from "@/shared/preferences/rootSettings";
import * as api from "../api/plugins";
import {
  PluginSidebarNav,
  type PluginViewTarget,
} from "../contributions/PluginSidebarNav";
import { readSidebarItems } from "../lib/sidebarViewItems";
import { currentSidebarPrivacy } from "../lib/sidebarPrivacy";
import {
  resetPluginSidebarViewStore,
  usePluginSidebarViewStore,
} from "../stores/pluginSidebarViewStore";
import { resetPluginStore, usePluginStore } from "../stores/pluginStore";
import { usePluginCommandRun } from "../ui/usePluginCommandRun";
import { PluginSidebarView } from "../ui/PluginSidebarView";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "./pluginFixtures";

vi.mock("../api/plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  restorePluginChat: vi.fn(),
  sidebarStart: vi.fn(),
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
  const { unmount } = renderWithProviders(<Page />);
  return { ...props, unmount };
}

function renderNav(
  collapsed = false,
  activeSessionId?: string,
  active: PluginViewTarget | null = null,
  activeView?: "home" | "chat" | "settings" | "plugin-view",
) {
  const onOpen = vi.fn();
  const chat = {
    onCreateChat: vi.fn(async () => "chat-new"),
    onOpenChat: vi.fn(),
    isChatAvailable: vi.fn(() => true),
  };
  const resolvedView =
    activeView ?? (active ? "plugin-view" : activeSessionId ? "chat" : "home");
  const { unmount } = renderWithProviders(
    <PluginSidebarNav
      chat={chat}
      activeView={resolvedView}
      activeSessionId={activeSessionId}
      active={active}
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
    vi.mocked(api.sidebarStart).mockImplementation(async (request) => {
      if (request.op === "created")
        return {
          state: "pending",
          ticket: request.ticket,
          sessionId: request.sessionId,
        };
      if (request.op === "begin" && request.itemId === "b")
        return { state: "bound", sessionId: "chat-9" };
      return { state: "create", ticket: "host-ticket" };
    });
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
      target: { value: "567890" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save & hide" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("do not match");
    fireEvent.change(screen.getByLabelText("Confirm PIN"), {
      target: { value: "567890" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save & hide" }));
    await waitFor(() =>
      expect(api.updateSidebarVisibility).toHaveBeenCalledWith(
        "sample-plugin",
        "shelf",
        [],
        { set: "567890" },
        false,
      ),
    );
  });

  it("reads items from a list or from an object, and features one", () => {
    expect(() => readSidebarItems(null)).toThrow();
    expect(() => readSidebarItems([{ id: "a" }, { id: "a" }])).toThrow();
    expect(() => readSidebarItems([{ name: "No id" }])).toThrow();
    const prefix = "🦊".repeat(201);
    const ids = [`${prefix}  a`, `${prefix} b`];
    expect(
      readSidebarItems(ids.map((id) => ({ id, chatId: id }))).map((row) => [
        row.id,
        row.chatId,
      ]),
    ).toEqual(ids.map((id) => [id, id]));
    expect(
      readSidebarItems({
        items: [
          { id: "a", name: " Mira ", primary: true, count: 2.9 },
          { id: 7, primary: true, quiet: true, chatId: "c1" },
        ],
      }),
    ).toEqual([
      { id: "a", name: "Mira", primary: true, quiet: false, count: 2 },
      { id: "7", name: "7", primary: false, quiet: true, chatId: "c1" },
    ]);
  });

  it("audit_fe_05_regression starts the exact item behind each identical label", async () => {
    const prefix = "🦊".repeat(201);
    const ids = [`${prefix}  a`, `${prefix} a`];
    answerCommands(
      ids.map((id) => ({ id, name: "Twin" })),
      { open: { bound: true } },
    );
    vi.mocked(api.setPluginChatEnabled).mockResolvedValue(undefined);
    setPlugins([plugin()]);
    const props = renderView();
    const buttons = await screen.findAllByRole("button", {
      name: "Start a chat with Twin",
    });
    expect(buttons).toHaveLength(2);
    for (const [index, id] of ids.entries()) {
      props.onCreateChat.mockResolvedValueOnce(`chat-${index}`);
      fireEvent.click(buttons[index]);
      await waitFor(() =>
        expect(props.onOpenChat).toHaveBeenCalledWith(`chat-${index}`),
      );
      expect(api.sidebarStart).toHaveBeenCalledWith(
        expect.objectContaining({ op: "begin", itemId: id }),
      );
      expect(api.invokePluginAction).toHaveBeenCalledWith(
        expect.objectContaining({
          actionId: "open",
          sessionId: `chat-${index}`,
          args: { thing: id, bindChat: true },
        }),
      );
    }
  });

  it("audit_fe_05_regression preserves the selected id from details through delete confirmation", async () => {
    const prefix = "🦊".repeat(201);
    const id = `${prefix}  selected`;
    answerCommands(
      [
        { id: `${prefix} selected`, name: "Twin" },
        { id, name: "Twin" },
      ],
      { inspect: { name: "Twin" }, remove: null },
    );
    const sample = plugin();
    sample.contributions.sidebarViews = [
      { ...VIEW, detailCommand: "inspect", deleteCommand: "remove" },
    ];
    sample.contributions.commands.push(
      { id: "inspect", label: "Inspect", fields: [THING_FIELD] },
      { id: "remove", label: "Remove", fields: [THING_FIELD] },
    );
    setPlugins([sample]);
    renderView();
    const twins = await screen.findAllByRole("button", { name: "View Twin" });
    fireEvent.click(twins[1]);
    const target = (actionId: string) =>
      expect.objectContaining({ actionId, args: { thing: id } });
    await waitFor(() =>
      expect(api.invokePluginAction).toHaveBeenCalledWith(target("inspect")),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const confirmation = await screen.findByRole("alertdialog", {
      name: "Delete Twin?",
    });
    expect(api.invokePluginAction).not.toHaveBeenCalledWith(
      expect.objectContaining({ actionId: "remove" }),
    );
    fireEvent.click(
      within(confirmation).getByRole("button", { name: "Delete" }),
    );
    await waitFor(() =>
      expect(api.invokePluginAction).toHaveBeenCalledWith(target("remove")),
    );
  });

  it.each([
    ["duplicate", [{ id: "x" }, { id: "x" }]],
    ["invalid", [{ id: "x" }, { id: "  " }]],
  ] as const)("audit_fe_05_control disables actions for %s ids", async (_, items) => {
    answerCommands(items);
    setPlugins([plugin()]);
    const props = renderView();
    expect(await screen.findByRole("alert")).toHaveTextContent(/sidebar/i);
    expect(screen.queryByRole("button", { name: /Start a chat/ })).toBeNull();
    expect(api.sidebarStart).not.toHaveBeenCalled();
    expect(props.onCreateChat).not.toHaveBeenCalled();
    expect(api.invokePluginAction).toHaveBeenCalledTimes(1);
  });

  it("audit_fe_10_regression discards a previous activation's list and keeps privacy unresolved on malformed data", async () => {
    const sample = plugin({ activationId: "first" });
    const apply = () =>
      usePluginStore.getState().applySnapshot(
        sampleSnapshot({
          plugins: [sample],
          sidebarOwnedChats: { [sample.id]: ["chat-9"] },
          sidebarVisibility: {
            "sample-plugin/shelf": {
              hiddenIds: ["b"],
              hasPin: true,
              revealed: false,
            },
          },
        }),
      );
    apply();
    const { load } = usePluginSidebarViewStore.getState();
    let finish!: (items: typeof ITEMS) => void;
    vi.mocked(api.invokePluginAction).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const oldRead = load(sample.id, VIEW);
    setPlugins([plugin({ status: "disabled" })]);
    apply();
    expect(
      usePluginSidebarViewStore.getState().entries["sample-plugin/shelf"],
    ).toBeUndefined();
    finish(ITEMS);
    await oldRead;
    expect(
      usePluginSidebarViewStore.getState().entries["sample-plugin/shelf"],
    ).toBeUndefined();
    answerCommands({ items: null });
    await load(sample.id, VIEW);
    expect(
      usePluginSidebarViewStore.getState().entries["sample-plugin/shelf"],
    ).toMatchObject({
      state: "error",
      items: [],
      message: "Invalid sidebar list",
    });
    expect(currentSidebarPrivacy().hidden.has("chat-9")).toBe(true);
  });

  it("audit_fe_10_control loads a fresh empty view once without losing another view", async () => {
    const other = plugin({ id: "other" });
    setPlugins([plugin({ activationId: "first" }), other]);
    answerCommands(ITEMS);
    const { load } = usePluginSidebarViewStore.getState();
    await load(other.id, VIEW);
    await load("sample-plugin", VIEW);
    const before = usePluginSidebarViewStore.getState().entries["other/shelf"];
    expect(before.items).toHaveLength(ITEMS.length);
    setPlugins([plugin({ activationId: "second" }), other]);
    answerCommands([]);
    renderView();
    await screen.findByText("The shelf is empty");
    const { entries } = usePluginSidebarViewStore.getState();
    expect(entries["sample-plugin/shelf"]).toEqual({
      state: "ready",
      message: null,
      items: [],
    });
    expect(entries["other/shelf"]).toBe(before);
    expect(api.invokePluginAction).toHaveBeenCalledTimes(3);
  });

  it("lists a view in the sidebar only while its plugin runs", async () => {
    answerCommands([]);
    setPlugins([plugin()]);
    const { onOpen } = renderNav();
    await menu("Options for Shelf");
    fireEvent.click(screen.getByRole("menuitem", { name: "View Shelf" }));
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

  it("audit_fe_16_regression leaves the preview open and reports a refused write until retry", async () => {
    answerCommands(ITEMS);
    setPlugins([plugin()]);
    renderNav(false, undefined, { pluginId: "sample-plugin", viewId: "shelf" });
    const toggle = await screen.findByRole("button", {
      name: "Shelf",
    });
    const save = vi.spyOn(rootSettings, "saveSidebarDisclosure");
    try {
      save.mockRejectedValueOnce(new Error("read only"));
      fireEvent.click(toggle);
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Could not save sidebar preferences",
      );
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      save.mockRestore();
    }
  });

  it("opens the gallery and ensures the preview is expanded when clicking the header outside the gallery root", async () => {
    answerCommands(ITEMS);
    setPlugins([plugin()]);
    window.localStorage.setItem(
      "flock:sidebar-disclosures",
      '{"sample-plugin/shelf":false}',
    );
    for (const [active, activeView, activeSessionId] of [
      [null, "home", undefined],
      [null, "chat", "chat-9"],
      [null, "settings", undefined],
      [
        { pluginId: "sample-plugin", viewId: "shelf", itemId: "a" },
        "plugin-view",
        undefined,
      ],
    ] as const) {
      window.localStorage.setItem(
        "flock:sidebar-disclosures",
        '{"sample-plugin/shelf":false}',
      );
      const { onOpen, chat, unmount } = renderNav(
        false,
        activeSessionId,
        active,
        activeView,
      );
      const header = await screen.findByRole("button", { name: "Shelf" });
      expect(header).toHaveAttribute("aria-expanded", "false");
      expect(
        screen.queryByRole("button", { name: "Open Shelf: Sol" }),
      ).toBeNull();
      fireEvent.click(header);
      expect(header).toHaveAttribute("aria-expanded", "true");
      expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
        '{"sample-plugin/shelf":true}',
      );
      expect(
        screen.getByRole("button", { name: "Open Shelf: Sol" }),
      ).toBeVisible();
      expect(onOpen).toHaveBeenCalledExactlyOnceWith({
        pluginId: "sample-plugin",
        viewId: "shelf",
      });
      expect(chat.onOpenChat).not.toHaveBeenCalled();
      expect(chat.onCreateChat).not.toHaveBeenCalled();
      unmount();
    }

    // Already expanded outside the gallery root stays expanded and opens the gallery.
    const save = vi.spyOn(rootSettings, "saveSidebarDisclosure");
    try {
      const { onOpen, unmount } = renderNav(false, undefined, null, "home");
      const header = await screen.findByRole("button", { name: "Shelf" });
      expect(header).toHaveAttribute("aria-expanded", "true");
      save.mockClear();
      fireEvent.click(header);
      expect(header).toHaveAttribute("aria-expanded", "true");
      expect(save).not.toHaveBeenCalled();
      expect(onOpen).toHaveBeenCalledExactlyOnceWith({
        pluginId: "sample-plugin",
        viewId: "shelf",
      });
      unmount();
    } finally {
      save.mockRestore();
    }
  });

  it("toggles and remembers each disclosure when the gallery root is already active", async () => {
    const sample = plugin();
    sample.contributions.sidebarViews.push({
      ...VIEW,
      id: "desk",
      label: "Desk",
    });
    answerCommands(ITEMS);
    setPlugins([sample]);
    const shelfRoot = { pluginId: "sample-plugin", viewId: "shelf" };
    const { onOpen, chat, unmount } = renderNav(false, undefined, shelfRoot);
    const toggle = await screen.findByRole("button", {
      name: "Shelf",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAttribute("aria-current", "page");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
      '{"sample-plugin/shelf":false}',
    );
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
    const again = renderNav(false, undefined, shelfRoot);
    fireEvent.click(screen.getByRole("button", { name: "Shelf" }));
    expect(
      screen.getByRole("button", { name: "Open Shelf: Sol" }),
    ).toBeVisible();
    expect(again.onOpen).not.toHaveBeenCalled();
    again.unmount();
    renderNav(false, undefined, shelfRoot);
    expect(screen.getByRole("button", { name: "Shelf" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("collapses and expands the preview in place on ArrowLeft and ArrowRight outside the gallery root without navigating", async () => {
    answerCommands(ITEMS);
    setPlugins([plugin()]);
    for (const [active, activeView, activeSessionId] of [
      [null, "home", undefined],
      [null, "chat", "chat-9"],
      [null, "settings", undefined],
      [
        { pluginId: "sample-plugin", viewId: "shelf", itemId: "a" },
        "plugin-view",
        undefined,
      ],
    ] as const) {
      window.localStorage.setItem(
        "flock:sidebar-disclosures",
        '{"sample-plugin/shelf":true}',
      );
      const { onOpen, chat, unmount } = renderNav(
        false,
        activeSessionId,
        active,
        activeView,
      );
      const header = await screen.findByRole("button", { name: "Shelf" });
      expect(header).toHaveAttribute("aria-expanded", "true");
      expect(
        screen.getByRole("button", { name: "Open Shelf: Sol" }),
      ).toBeVisible();

      fireEvent.keyDown(header, { key: "ArrowLeft" });
      expect(header).toHaveAttribute("aria-expanded", "false");
      expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
        '{"sample-plugin/shelf":false}',
      );
      expect(
        screen.queryByRole("button", { name: "Open Shelf: Sol" }),
      ).toBeNull();
      expect(onOpen).not.toHaveBeenCalled();
      expect(chat.onOpenChat).not.toHaveBeenCalled();
      expect(chat.onCreateChat).not.toHaveBeenCalled();

      // ArrowLeft again while collapsed does not save or navigate.
      const save = vi.spyOn(rootSettings, "saveSidebarDisclosure");
      try {
        fireEvent.keyDown(header, { key: "ArrowLeft" });
        expect(header).toHaveAttribute("aria-expanded", "false");
        expect(save).not.toHaveBeenCalled();
        expect(onOpen).not.toHaveBeenCalled();
      } finally {
        save.mockRestore();
      }

      // ArrowRight expands in place without opening the gallery.
      fireEvent.keyDown(header, { key: "ArrowRight" });
      expect(header).toHaveAttribute("aria-expanded", "true");
      expect(window.localStorage.getItem("flock:sidebar-disclosures")).toBe(
        '{"sample-plugin/shelf":true}',
      );
      expect(
        screen.getByRole("button", { name: "Open Shelf: Sol" }),
      ).toBeVisible();
      expect(onOpen).not.toHaveBeenCalled();
      expect(chat.onOpenChat).not.toHaveBeenCalled();
      expect(chat.onCreateChat).not.toHaveBeenCalled();

      // ArrowRight again while expanded does not save or navigate.
      const saveExpanded = vi.spyOn(rootSettings, "saveSidebarDisclosure");
      try {
        fireEvent.keyDown(header, { key: "ArrowRight" });
        expect(header).toHaveAttribute("aria-expanded", "true");
        expect(saveExpanded).not.toHaveBeenCalled();
        expect(onOpen).not.toHaveBeenCalled();
      } finally {
        saveExpanded.mockRestore();
      }
      unmount();
    }

    // On the gallery root itself, ArrowLeft and ArrowRight also toggle in place.
    window.localStorage.setItem(
      "flock:sidebar-disclosures",
      '{"sample-plugin/shelf":true}',
    );
    const { onOpen, unmount } = renderNav(
      false,
      undefined,
      { pluginId: "sample-plugin", viewId: "shelf" },
      "plugin-view",
    );
    const header = await screen.findByRole("button", { name: "Shelf" });
    fireEvent.keyDown(header, { key: "ArrowLeft" });
    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.keyDown(header, { key: "ArrowRight" });
    expect(header).toHaveAttribute("aria-expanded", "true");
    expect(onOpen).not.toHaveBeenCalled();
    unmount();
  });

  it("enables and opens a verified-bound preview chat after restart when chatEnabled is empty", async () => {
    answerCommands(ITEMS);
    vi.mocked(api.setPluginChatEnabled).mockResolvedValue(undefined);
    usePluginStore.getState().applySnapshot(
      sampleSnapshot({
        plugins: [plugin()],
        chatEnabled: {},
        sidebarLinks: { "sample-plugin/shelf": { b: "chat-9" } },
        sidebarOwnedChats: { "sample-plugin": ["chat-9"] },
      }),
    );
    const { chat, onOpen } = renderNav();
    const row = await screen.findByRole("button", { name: "Open Shelf: Sol" });
    vi.mocked(api.invokePluginAction).mockClear();
    fireEvent.click(row);
    await waitFor(() => expect(chat.onOpenChat).toHaveBeenCalledWith("chat-9"));
    expect(api.restorePluginChat).toHaveBeenCalledExactlyOnceWith(
      "sample-plugin",
      "chat-9",
    );
    expect(api.setPluginChatEnabled).toHaveBeenCalledExactlyOnceWith(
      "sample-plugin",
      "chat-9",
      true,
    );
    expect(chat.onCreateChat).not.toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
    expect(api.invokePluginAction).not.toHaveBeenCalled();
  });

  it("verifies the binding before opening without invalidating the list", async () => {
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
    expect(api.sidebarStart).toHaveBeenCalledExactlyOnceWith({
      op: "begin",
      pluginId: "sample-plugin",
      viewId: "shelf",
      itemId: "b",
    });
    expect(api.invokePluginAction).not.toHaveBeenCalled();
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

  it("never replaces an unavailable chat automatically", async () => {
    answerCommands(ITEMS);
    vi.mocked(api.setPluginChatEnabled).mockResolvedValue(undefined);
    setPlugins([plugin()]);
    const { chat, onOpen } = renderNav();
    vi.mocked(api.restorePluginChat).mockResolvedValueOnce(false);
    fireEvent.click(
      await screen.findByRole("button", { name: "Open Shelf: Sol" }),
    );
    expect(await screen.findByRole("alert")).toBeVisible();
    expect(chat.onCreateChat).not.toHaveBeenCalled();
    expect(chat.onOpenChat).not.toHaveBeenCalled();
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
    expect(within(preview).queryByText("12")).toBeNull();
    expect(within(preview).queryByTitle("12 messages")).toBeNull();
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

  it.each([
    ["cancelled", "Chat connection cancelled"],
    ["review_stale", "Refresh the list"],
    ["link_conflict", "another item"],
  ])("does not grant or create on %s", async (reason, text) => {
    answerCommands(ITEMS);
    setPlugins([plugin()]);
    vi.mocked(api.sidebarStart).mockRejectedValueOnce(reason);
    const props = renderView();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Start a chat with Mira Vale",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(api.setPluginChatEnabled).not.toHaveBeenCalled();
    expect(props.onCreateChat).not.toHaveBeenCalled();
    expect(props.onOpenChat).not.toHaveBeenCalled();
  });

  it("opens a confirmed archived chat once, after binding and restoring it", async () => {
    answerCommands(ITEMS, { open: { bound: true } });
    setPlugins([plugin()]);
    vi.mocked(api.setPluginChatEnabled).mockResolvedValue(undefined);
    vi.mocked(api.sidebarStart).mockResolvedValueOnce({
      state: "pending",
      ticket: "reviewed",
      sessionId: "archive",
    });
    const props = renderView();
    const start = await screen.findByRole("button", {
      name: "Start a chat with Mira Vale",
    });
    fireEvent.click(start);
    fireEvent.click(start);
    await waitFor(() =>
      expect(props.onOpenChat).toHaveBeenCalledExactlyOnceWith("archive"),
    );
    expect(api.sidebarStart).toHaveBeenCalledTimes(1);
    expect(api.setPluginChatEnabled).toHaveBeenCalledExactlyOnceWith(
      "sample-plugin",
      "archive",
      true,
      "reviewed",
    );
    expect(api.restorePluginChat).toHaveBeenCalledExactlyOnceWith(
      "sample-plugin",
      "archive",
    );
    expect(props.onCreateChat).not.toHaveBeenCalled();
    expect(
      vi.mocked(api.restorePluginChat).mock.invocationCallOrder[0],
    ).toBeLessThan(props.onOpenChat.mock.invocationCallOrder[0]);
  });

  it("refreshes a cached preview after a manual bind without starting a chat", async () => {
    const sample = plugin();
    setPlugins([sample]);
    answerCommands(ITEMS, { open: { ok: true } });
    const { chat } = renderNav();
    await screen.findByRole("button", { name: "Open Shelf: Mira Vale" });
    vi.mocked(api.invokePluginAction).mockClear();
    function ManualBind() {
      const { start } = usePluginCommandRun({
        plugin: sample,
        command: { id: "open", label: "Bind" },
      });
      return (
        <button type="button" onClick={() => void start("other")}>
          Bind
        </button>
      );
    }
    renderWithProviders(<ManualBind />);
    fireEvent.click(screen.getByRole("button", { name: "Bind" }));
    await waitFor(() =>
      expect(api.invokePluginAction).toHaveBeenCalledWith({
        pluginId: sample.id,
        actionId: "list",
        sessionId: "",
      }),
    );
    expect(chat.onCreateChat).not.toHaveBeenCalled();
    expect(chat.onOpenChat).not.toHaveBeenCalled();
    expect(api.setPluginChatEnabled).not.toHaveBeenCalled();
  });

  it("releases the creation ticket when creating the chat throws", async () => {
    answerCommands(ITEMS);
    setPlugins([plugin()]);
    const props = renderView();
    props.onCreateChat.mockRejectedValueOnce(new Error("Creation refused"));
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Start a chat with Mira Vale",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Creation refused",
    );
    expect(api.sidebarStart).toHaveBeenCalledWith({
      op: "cancel",
      ticket: "host-ticket",
    });
    expect(api.setPluginChatEnabled).not.toHaveBeenCalled();
    expect(props.onOpenChat).not.toHaveBeenCalled();
  });

  it("audit_m_1_control starts a chat for an item: new chat, plugin on, bound, opened", async () => {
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
      "host-ticket",
    );
    expect(api.invokePluginAction).toHaveBeenCalledWith({
      pluginId: "sample-plugin",
      actionId: "open",
      sessionId: "chat-new",
      sidebarTicket: "host-ticket",
      args: { thing: "a", bindChat: true },
    });
    const order = [
      props.onCreateChat.mock.invocationCallOrder[0],
      vi.mocked(api.setPluginChatEnabled).mock.invocationCallOrder[0],
      props.onOpenChat.mock.invocationCallOrder[0],
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    props.unmount();
    vi.mocked(api.restorePluginChat).mockClear();
    vi.mocked(api.sidebarStart).mockResolvedValueOnce({
      state: "bound",
      sessionId: "chat-new",
    });
    const reopened = renderView();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Start a chat with Mira Vale",
      }),
    );
    await waitFor(() =>
      expect(reopened.onOpenChat).toHaveBeenCalledWith("chat-new"),
    );
    expect(api.restorePluginChat).toHaveBeenCalledExactlyOnceWith(
      "sample-plugin",
      "chat-new",
    );
    expect(reopened.onCreateChat).not.toHaveBeenCalled();
    expect(api.setPluginChatEnabled).toHaveBeenCalledTimes(1);
  });

  it.each([
    "bound",
    "pending",
  ] as const)("audit_fe_08_regression reconciles a lost start reply against a %s chat", async (state) => {
    let receipt = false;
    vi.mocked(api.sidebarStart).mockImplementation(async (request) => {
      if (request.op === "created") receipt = true;
      else if (receipt && state === "bound")
        return { state: "bound", sessionId: "chat-new" };
      return receipt
        ? { state: "pending", sessionId: "chat-new", ticket: "retry" }
        : { state: "create", ticket: "first" };
    });
    vi.mocked(api.invokePluginAction).mockImplementation(
      async ({ actionId }) => {
        if (actionId === "list") return ITEMS;
        throw new Error("Lost reply");
      },
    );
    vi.mocked(api.setPluginChatEnabled).mockResolvedValue(undefined);
    setPlugins([plugin()]);
    const props = renderView();
    const start = await screen.findByRole("button", {
      name: "Start a chat with Mira Vale",
    });
    fireEvent.click(start);
    if (state === "bound") {
      await waitFor(() =>
        expect(props.onOpenChat).toHaveBeenCalledWith("chat-new"),
      );
      expect(api.setPluginChatEnabled).toHaveBeenCalledTimes(1);
    } else {
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Retry to use the same chat",
      );
      expect(api.setPluginChatEnabled).toHaveBeenLastCalledWith(
        "sample-plugin",
        "chat-new",
        false,
      );
      expect(props.onOpenChat).not.toHaveBeenCalled();
      answerCommands(ITEMS, { open: { bound: true } });
      props.unmount();
      const retry = renderView();
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Start a chat with Mira Vale",
        }),
      );
      await waitFor(() =>
        expect(retry.onOpenChat).toHaveBeenCalledWith("chat-new"),
      );
      expect(retry.onCreateChat).not.toHaveBeenCalled();
    }
    expect(props.onCreateChat).toHaveBeenCalledTimes(1);
  });

  it("audit_fe_08_control reopens the chat an item is bound to", async () => {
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
