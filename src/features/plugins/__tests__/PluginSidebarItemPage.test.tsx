import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import userEvent from "@testing-library/user-event";
import {
  consumePendingPluginTarget,
  OPEN_SETTINGS_EVENT,
} from "@/features/settings/lib/settingsEvents";
import { deleteUserAvatar } from "@/shared/api/avatars";
import { useAvatarMedia } from "@/shared/hooks/useAvatarSrc";
import { renderWithProviders } from "@/test/render";
import * as api from "../api/plugins";
import { PluginSidebarNav } from "../contributions/PluginSidebarNav";
import { readSidebarItems } from "../lib/sidebarViewItems";
import { resetPluginSidebarViewStore } from "../stores/pluginSidebarViewStore";
import { resetPluginStore, usePluginStore } from "../stores/pluginStore";
import { PluginSidebarView } from "../ui/PluginSidebarView";
import { PluginSidebarItemMark } from "../ui/PluginSidebarItemMark";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "./pluginFixtures";

vi.mock("../api/plugins", async (original) => ({
  ...(await original<typeof api>()),
  invokePluginAction: vi.fn(),
  setPluginChatEnabled: vi.fn(),
}));
if (!HTMLElement.prototype.hasPointerCapture)
  HTMLElement.prototype.hasPointerCapture = () => false;
if (!HTMLElement.prototype.scrollIntoView)
  HTMLElement.prototype.scrollIntoView = () => {};
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  invoke: vi.fn(),
}));
vi.mock("@/shared/api/avatars", async (original) => ({
  ...(await original<typeof import("@/shared/api/avatars")>()),
  deleteUserAvatar: vi.fn(),
}));
vi.mock("@/shared/hooks/useAvatarSrc", () => ({ useAvatarMedia: vi.fn() }));

const items = [
  { id: "x", name: "First Item", chatId: "one", avatar: "user-avatar:old" },
  { id: "y", name: "Second Item", chatId: "two" },
];
const key: api.PluginCommandField = {
  key: "entry",
  label: "Entry",
  type: "string",
};
const view: api.PluginSidebarViewDescriptor = {
  id: "library",
  label: "Library",
  itemArg: "entry",
  listCommand: "list",
  detailCommand: "read",
  avatarCommand: "image",
  primaryCommand: "prefer",
  deleteCommand: "remove",
  previewInSidebar: true,
  configureSections: [
    { title: "General", commands: ["save"] },
    { title: "Other", commands: ["more"] },
  ],
};
const owner = samplePlugin({
  id: "owner",
  contributions: {
    ...samplePlugin().contributions,
    sidebarViews: [view],
    commands: [
      ...["list", "read", "image", "prefer", "remove"].map((id) => ({
        id,
        label: id,
        fields: [key],
      })),
      {
        id: "save",
        label: "Save",
        fields: [
          key,
          { key: "title", label: "Title", type: "string", default: "Untitled" },
          { key: "notes", label: "Notes", type: "string", multiline: true },
          {
            key: "path",
            label: "File",
            type: "string",
            fileExtensions: ["txt", "md"],
          },
          { key: "size", label: "Size", type: "number", default: 3 },
          { key: "enabled", label: "Enabled", type: "boolean", default: true },
          { key: "tag", label: "Tag", type: "string", default: "preset" },
        ],
      },
      {
        id: "more",
        label: "Apply",
        fields: [{ key: "extra", type: "string", label: "Extra" }],
      },
    ],
  },
});
const context: api.PluginCommandField[] = [
  { key: "itemId", type: "string", label: "ID" },
  { key: "itemName", type: "string", label: "Name" },
];
const contributor = samplePlugin({
  id: "extra",
  name: "Tools",
  contributions: {
    ...samplePlugin().contributions,
    sidebarItemSections: [
      {
        id: "settings",
        title: "Extras",
        commands: ["apply"],
        detailCommand: "inspect",
      },
    ],
    commands: [
      {
        id: "inspect",
        label: "Inspect",
        fields: context,
        requiresChatOn: true,
      },
      {
        id: "apply",
        label: "Apply",
        fields: [
          ...context,
          { key: "amount", type: "number", label: "Amount" },
        ],
        requiresChatOn: true,
      },
    ],
  },
});
const live = {
  entry: "wrong",
  title: "Local",
  notes: "  text\n\n",
  path: "old.txt",
  size: 0,
  enabled: false,
  tag: "",
  extra: "More",
};
const mockAction = vi.mocked(api.invokePluginAction);
const calls = (id: string) =>
  mockAction.mock.calls
    .filter(([request]) => request.actionId === id)
    .map(([request]) => request);

function snapshot(plugins = [owner], grant = false) {
  usePluginStore
    .getState()
    .applySnapshot(
      sampleSnapshot({ plugins, chatEnabled: grant ? { one: ["extra"] } : {} }),
    );
}
function draw(itemId?: string) {
  const onNavigate = vi.fn();
  const page = (id?: string) => (
    <PluginSidebarView
      pluginId="owner"
      viewId="library"
      itemId={id}
      onNavigate={onNavigate}
      onCreateChat={vi.fn()}
      onOpenChat={vi.fn()}
    />
  );
  const rendered = renderWithProviders(page(itemId));
  return { onNavigate, go: (id?: string) => rendered.rerender(page(id)) };
}
function tab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0 });
}
const button = (name: string) => screen.getByRole("button", { name });
function pending() {
  let finish: (value: unknown) => void = () => {
    throw new Error("No pending read");
  };
  const promise = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  return { promise, finish };
}

beforeEach(() => {
  loadPluginStrings();
  vi.resetAllMocks();
  resetPluginStore();
  resetPluginSidebarViewStore();
  snapshot();
  mockAction.mockImplementation(async ({ actionId }) =>
    actionId === "list" ? items : actionId === "read" ? live : null,
  );
});

describe("item settings", () => {
  it("uses the same page read for all tabs, keeps edits and separates context from live fields", async () => {
    draw("x");
    const title = await screen.findByDisplayValue("Local");
    expect(calls("read")).toEqual([
      {
        actionId: "read",
        pluginId: "owner",
        sessionId: "",
        args: { entry: "x" },
      },
    ]);
    expect(screen.queryByRole("textbox", { name: "Entry" })).toBeNull();
    const notes = screen.getByRole("textbox", { name: "Notes" });
    expect(notes.tagName).toBe("TEXTAREA");
    expect(notes).toHaveValue(live.notes);
    expect(screen.getByRole("spinbutton", { name: "Size" })).toHaveValue(0);
    expect(screen.getByRole("switch", { name: "Enabled" })).not.toBeChecked();
    expect(screen.getByRole("textbox", { name: "Tag" })).toHaveValue("");
    fireEvent.change(title, { target: { value: "" } });
    tab("Other");
    expect(screen.getByRole("textbox", { name: "Extra" })).toHaveValue("More");
    tab("General");
    expect(calls("read")).toHaveLength(1);
    expect(title).toHaveValue("");
    fireEvent.click(button("Run Save"));
    await waitFor(() =>
      expect(calls("save")).toEqual([
        {
          pluginId: "owner",
          actionId: "save",
          sessionId: "",
          args: {
            entry: "x",
            title: "",
            notes: live.notes,
            path: "old.txt",
            size: 0,
            enabled: false,
          },
        },
      ]),
    );
  });

  it("audit_fe_09_regression uses the normalized title and preserves an edit made while saving", async () => {
    const save = pending();
    let current = live;
    mockAction.mockImplementation(async ({ actionId }) =>
      actionId === "list"
        ? items
        : actionId === "read"
          ? current
          : save.promise,
    );
    draw("x");
    fireEvent.change(await screen.findByDisplayValue("Local"), {
      target: { value: "B" },
    });
    fireEvent.click(button("Run Save"));
    await waitFor(() => expect(calls("save")).toHaveLength(1));
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), {
      target: { value: "Later" },
    });
    current = { ...live, title: "C" };
    await act(async () => save.finish(null));
    await screen.findByDisplayValue("C");
    fireEvent.click(button("Run Save"));
    await waitFor(() =>
      expect(calls("save")[1]?.args).toMatchObject({
        title: "C",
        notes: "Later",
      }),
    );
  });

  it("protects edits during delayed reads and rejects stale replies for another item", async () => {
    const first = pending(),
      second = pending();
    mockAction.mockImplementation(async ({ actionId, args }) =>
      actionId === "list"
        ? items
        : args?.entry === "x"
          ? first.promise
          : second.promise,
    );
    const { go } = draw("x");
    await screen.findByRole("heading", { name: "First Item" });
    expect(button("Run Save")).toBeDisabled();
    go("y");
    const title = await screen.findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Typed" } });
    await act(async () => second.finish({ ...live, notes: "Second" }));
    await act(async () => first.finish(live));
    expect(title).toHaveValue("Typed");
    expect(screen.getByRole("textbox", { name: "Notes" })).toHaveValue(
      "Second",
    );
    expect(button("Run Save")).toBeEnabled();
  });

  it("audit_fe_09_control blocks writes after a failed read and retries without replacing typed values", async () => {
    mockAction
      .mockResolvedValueOnce(items)
      .mockRejectedValueOnce("Read refused");
    draw("x");
    expect(await screen.findByRole("alert")).toHaveTextContent("Read refused");
    expect(button("Run Save")).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), {
      target: { value: "   " },
    });
    fireEvent.click(button("Try again"));
    await screen.findByDisplayValue("Local");
    mockAction.mockRejectedValueOnce("Save refused");
    fireEvent.click(button("Run Save"));
    await waitFor(() => expect(calls("save")[0].args?.notes).toBe("   "));
    expect(await screen.findByRole("alert")).toHaveTextContent("Save refused");
    const notes = screen.getByRole("textbox", { name: "Notes" });
    expect(notes).toHaveValue("   ");
    fireEvent.change(notes, { target: { value: "Revised" } });
    fireEvent.click(button("Run Save"));
    await waitFor(() => expect(calls("save")[1].args?.notes).toBe("Revised"));
  });

  it("filters single files and preserves the path on cancel or picker failure", async () => {
    draw("x");
    const path = await screen.findByDisplayValue("old.txt");
    expect(path).toHaveClass("w-full");
    vi.mocked(open)
      .mockResolvedValueOnce("D:/New file.md")
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce("Picker closed");
    fireEvent.click(button("Browse"));
    await waitFor(() => expect(path).toHaveValue("D:/New file.md"));
    expect(open).toHaveBeenCalledWith({
      multiple: false,
      directory: false,
      filters: [{ name: "File", extensions: ["txt", "md"] }],
    });
    await act(async () => fireEvent.click(button("Browse")));
    expect(path).toHaveValue("D:/New file.md");
    fireEvent.click(button("Browse"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Picker closed");
    expect(path).toHaveValue("D:/New file.md");
  });

  it("loads a contributed tab only after selection and its own chat grant", async () => {
    const plugins = [
      owner,
      contributor,
      { ...contributor, id: "off", status: "disabled" as const },
    ];
    snapshot(plugins);
    mockAction.mockImplementation(async ({ actionId }) =>
      actionId === "list"
        ? items
        : actionId === "inspect"
          ? { values: { amount: 7, itemId: "wrong" } }
          : live,
    );
    draw("x");
    await screen.findByDisplayValue("Local");
    expect(screen.getAllByRole("tab").map((el) => el.textContent)).toEqual([
      "General",
      "Other",
      "Extras",
    ]);
    expect(calls("inspect")).toHaveLength(0);
    expect(screen.queryByText(/turn on Tools/)).toBeNull();
    tab("Extras");
    expect(screen.getByRole("alert")).toHaveTextContent("turn on Tools");
    expect(calls("inspect")).toHaveLength(0);
    act(() => snapshot(plugins, true));
    expect(
      await screen.findByRole("spinbutton", { name: "Amount" }),
    ).toHaveValue(7);
    const request = {
      pluginId: "extra",
      sessionId: "one",
      args: { itemId: "x", itemName: "First Item" },
    };
    expect(calls("inspect")).toEqual([{ actionId: "inspect", ...request }]);
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(button("Run Apply"));
    await waitFor(() =>
      expect(calls("apply")).toEqual([
        { ...request, actionId: "apply", args: { ...request.args, amount: 7 } },
      ]),
    );
    expect(calls("read")).toHaveLength(1);
    act(() => snapshot(plugins, false));
    expect(screen.queryByRole("spinbutton")).toBeNull();
    act(() => snapshot([owner]));
    expect(screen.queryByRole("tab", { name: "Extras" })).toBeNull();
    expect(screen.getByRole("tab", { name: "General" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("drops an outstanding section read when the grant is revoked", async () => {
    const plugins = [owner, contributor];
    snapshot(plugins, true);
    const previous = pending();
    draw("x");
    await screen.findByDisplayValue("Local");
    mockAction.mockReturnValueOnce(previous.promise);
    tab("Extras");
    expect(calls("inspect")).toHaveLength(1);
    act(() => snapshot(plugins, false));
    expect(screen.queryByRole("spinbutton")).toBeNull();
    mockAction.mockResolvedValueOnce({ amount: 4 });
    act(() => snapshot(plugins, true));
    await screen.findByDisplayValue("4");
    await act(async () => previous.finish({ amount: 99 }));
    expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(4);
  });

  it("does not send context keys that a contributor did not declare", async () => {
    snapshot([
      owner,
      {
        ...contributor,
        contributions: {
          ...contributor.contributions,
          commands: [
            { id: "apply", label: "Run tool", fields: [context[1]] },
            { id: "inspect", label: "Inspect", fields: [context[0]] },
          ],
        },
      },
    ]);
    draw("x");
    await screen.findByDisplayValue("Local");
    mockAction.mockResolvedValueOnce({});
    tab("Extras");
    await waitFor(() => expect(button("Run tool")).toBeEnabled());
    expect(calls("inspect")[0]).toMatchObject({
      args: { itemId: "x" },
      sessionId: "one",
    });
    fireEvent.click(button("Run tool"));
    expect(calls("apply")[0]).toMatchObject({
      args: { itemName: "First Item" },
      sessionId: "one",
    });
    expect(calls("apply")[0].args).not.toHaveProperty("itemId");
  });
});

describe("a section with one bound choice", () => {
  const binding: api.PluginItemSectionBinding = {
    label: "Kit",
    description: "Used in this item's chat.",
    optionsCommand: "kits",
    valueKey: "kit",
    saveCommand: "bind",
    saveArgKey: "kit",
    fixedArgs: { to: "chat" },
    allowEmpty: true,
    emptyLabel: "Use the default kit",
    requiresChatOn: true,
  };
  const binder = (
    section: Partial<api.PluginSidebarItemSectionDescriptor> = {},
  ) =>
    samplePlugin({
      id: "extra",
      name: "Tools",
      contributions: {
        ...samplePlugin().contributions,
        sidebarItemSections: [
          {
            id: "kits",
            title: "Extras",
            commands: [],
            detailCommand: "inspect",
            binding,
            quickActions: [
              {
                command: "part-add",
                label: "Add part",
                requiresSelection: true,
                bindArgKey: "kit",
              },
              {
                command: "kit-add",
                label: "New kit",
                variant: "ghost",
                selectCreated: true,
                createdIdKey: "kit",
              },
            ],
            manageLink: { label: "Manage all kits", collectionId: "kits" },
            ...section,
          },
        ],
        commands: [
          { id: "inspect", label: "Inspect", requiresChatOn: true },
          { id: "kits", label: "Kits" },
          {
            id: "bind",
            label: "Bind",
            fields: [
              context[1],
              { key: "kit", label: "Kit ID", type: "string" },
            ],
          },
          {
            id: "part-add",
            label: "Add",
            fields: [
              { key: "kit", label: "Kit ID", type: "string", required: true },
              { key: "words", label: "Words", type: "string" },
            ],
          },
          {
            id: "kit-add",
            label: "Add",
            fields: [{ key: "name", label: "Kit name", type: "string" }],
          },
        ],
      },
    });
  let kit: string;
  let kits: { value: string; label: string; description?: string }[];
  let list: { id: string; name: string; chatId?: string }[];
  let made: unknown;
  const picker = () => screen.getByRole("combobox", { name: "Kit" });
  const show = async (plugin = binder(), grant = true) => {
    snapshot([owner, plugin], grant);
    draw("x");
    await screen.findByDisplayValue("Local");
    tab("Extras");
  };
  const create = async (name = "Third") => {
    fireEvent.click(button("New kit"));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Kit name"), {
      target: { value: name },
    });
    await act(async () =>
      fireEvent.click(dialog.getByRole("button", { name: "New kit" })),
    );
  };

  beforeEach(() => {
    consumePendingPluginTarget();
    kit = "k-1";
    kits = [
      { value: "k-1", label: "First kit", description: "3 parts" },
      { value: "k-2", label: "Second kit" },
    ];
    list = items;
    made = { kit: "k-3" };
    mockAction.mockImplementation(async ({ actionId, args }) => {
      switch (actionId) {
        case "list":
          return list;
        case "read":
          return live;
        case "inspect":
          return { values: { kit } };
        case "kits":
          return { options: kits };
        case "bind":
          kit = String(args?.kit);
          return null;
        case "kit-add":
          kits = [...kits, { value: "k-3", label: "Third kit" }];
          return made;
        default:
          return null;
      }
    });
  });

  it("shows one picker in place of the forms, and saves a choice at once", async () => {
    const user = userEvent.setup();
    await show(binder({ commands: ["part-add"] }));
    await waitFor(() => expect(picker()).toHaveTextContent("First kit"));
    expect(
      screen.getByText("Current choice: First kit (3 parts)."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.body.innerHTML).not.toMatch(/k-1|k-2/);
    await user.click(picker());
    await user.click(await screen.findByRole("option", { name: "Second kit" }));
    await waitFor(() =>
      expect(calls("bind")).toEqual([
        {
          pluginId: "extra",
          actionId: "bind",
          sessionId: "one",
          args: { itemName: "First Item", to: "chat", kit: "k-2" },
        },
      ]),
    );
    expect(
      await screen.findByText("Current choice: Second kit."),
    ).toBeInTheDocument();
    // The plugin is asked again what it keeps.
    await waitFor(() => expect(calls("inspect")).toHaveLength(2));
  });

  it("saves the empty choice as an empty value", async () => {
    const user = userEvent.setup();
    await show();
    await waitFor(() => expect(picker()).toHaveTextContent("First kit"));
    await user.click(picker());
    await user.click(
      await screen.findByRole("option", { name: "Use the default kit" }),
    );
    await waitFor(() => expect(calls("bind")[0].args?.kit).toBe(""));
    expect(
      await screen.findByText("Current choice: Use the default kit."),
    ).toBeInTheDocument();
    expect(button("Add part")).toBeDisabled();
  });

  it("goes back and says why when it is refused", async () => {
    const user = userEvent.setup();
    await show();
    await waitFor(() => expect(picker()).toHaveTextContent("First kit"));
    await user.click(picker());
    const option = await screen.findByRole("option", { name: "Second kit" });
    mockAction.mockRejectedValueOnce("Second kit is empty");
    await user.click(option);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Second kit is empty",
    );
    expect(picker()).toHaveTextContent("First kit");
  });

  it("asks for a chat first when the item has none", async () => {
    list = [{ id: "x", name: "First Item" }];
    await show(binder(), false);
    expect(
      screen.getByText("Start a chat with this item first to configure this."),
    ).toHaveAttribute("role", "status");
    expect(picker()).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Turn on/ })).toBeNull();
    expect(calls("inspect")).toHaveLength(0);
    expect(calls("kits")).toHaveLength(0);

    // Something made now can only be chosen later.
    await create();
    expect(
      await screen.findByText(/You can select it here once the chat is active/),
    ).toHaveAttribute("role", "status");
    expect(calls("kit-add")[0]).toMatchObject({
      sessionId: "",
      args: { name: "Third" },
    });
    expect(calls("bind")).toHaveLength(0);
  });

  it("turns the plugin on for the item's chat in place", async () => {
    vi.mocked(api.setPluginChatEnabled)
      .mockRejectedValueOnce("Not in this chat")
      .mockResolvedValueOnce(undefined);
    await show(binder(), false);
    expect(
      screen.getByText("Tools is turned off for this item's chat."),
    ).toBeInTheDocument();
    expect(picker()).toBeDisabled();
    expect(calls("inspect")).toHaveLength(0);
    const turnOn = button("Turn on Tools for this chat");
    fireEvent.click(turnOn);
    expect(await screen.findByText("Not in this chat")).toBeInTheDocument();
    fireEvent.click(turnOn);
    await waitFor(() => expect(picker()).toHaveTextContent("First kit"));
    expect(picker()).toBeEnabled();
    expect(api.setPluginChatEnabled).toHaveBeenLastCalledWith(
      "extra",
      "one",
      true,
    );
    expect(screen.queryByText(/is turned off/)).toBeNull();
  });

  it("works without a chat when it does not need one", async () => {
    list = [{ id: "x", name: "First Item" }];
    await show(
      binder({
        binding: { ...binding, requiresChatOn: undefined },
        detailCommand: undefined,
      }),
      false,
    );
    await waitFor(() => expect(picker()).toBeEnabled());
    expect(screen.queryByText(/Start a chat/)).toBeNull();
    await create();
    await waitFor(() =>
      expect(calls("bind")[0]).toMatchObject({
        sessionId: "",
        args: { kit: "k-3" },
      }),
    );
  });

  it("opens an action with the choice bound out of sight", async () => {
    await show();
    await waitFor(() => expect(button("Add part")).toBeEnabled());
    fireEvent.click(button("Add part"));
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByRole("heading", { name: "Add part for First kit" }),
    ).toBeInTheDocument();
    expect(dialog.queryByLabelText(/Kit ID/)).toBeNull();
    fireEvent.change(dialog.getByLabelText("Words"), {
      target: { value: "Hello" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Add part" }));
    await waitFor(() =>
      expect(calls("part-add")[0].args).toEqual({ words: "Hello", kit: "k-1" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(button("Add part")).toHaveFocus());
    expect(calls("bind")).toHaveLength(0);
  });

  it("chooses what was just made", async () => {
    await show();
    await waitFor(() => expect(picker()).toHaveTextContent("First kit"));
    await create();
    await waitFor(() => expect(calls("bind")).toHaveLength(1));
    expect(calls("bind")[0]).toMatchObject({
      sessionId: "one",
      args: { kit: "k-3", to: "chat" },
    });
    await waitFor(() => expect(picker()).toHaveTextContent("Third kit"));
  });

  it("says so when the answer does not name what was made", async () => {
    made = { id: "k-3" };
    await show();
    await waitFor(() => expect(picker()).toHaveTextContent("First kit"));
    await create();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "could not be selected",
    );
    expect(calls("bind")).toHaveLength(0);
  });

  it("reads `id` unless the manifest names another key", async () => {
    made = { id: "k-3" };
    await show(
      binder({
        quickActions: [
          { command: "kit-add", label: "New kit", selectCreated: true },
        ],
      }),
    );
    await waitFor(() => expect(picker()).toHaveTextContent("First kit"));
    await create();
    await waitFor(() => expect(calls("bind")[0].args?.kit).toBe("k-3"));
  });

  it("leads to the plugin's own list", async () => {
    const asked = vi.fn();
    window.addEventListener(OPEN_SETTINGS_EVENT, asked);
    try {
      await show();
      fireEvent.click(button("Manage all kits"));
      expect(asked).toHaveBeenCalledOnce();
      expect(asked.mock.calls[0][0].detail).toMatchObject({
        section: "plugins",
      });
      expect(consumePendingPluginTarget()).toEqual({
        pluginId: "extra",
        pluginTab: "kits",
      });
    } finally {
      window.removeEventListener(OPEN_SETTINGS_EVENT, asked);
    }
  });

  it("survives a section that came without either", async () => {
    const plugin = binder({ binding: undefined });
    delete (
      plugin.contributions.sidebarItemSections as { commands?: string[] }[]
    )[0].commands;
    await show(plugin);
    expect(
      screen.getByText("This item has no additional settings."),
    ).toBeInTheDocument();
  });
});

describe("gallery and profile actions", () => {
  it("centers a short gallery and opens the declared actions in its menu", async () => {
    const { onNavigate } = draw();
    await screen.findByText("First Item");
    expect(
      screen.getByRole("region", { name: "Library" }).closest(".my-auto"),
    ).not.toBeNull();
    fireEvent.keyDown(button("Options for First Item"), { key: "Enter" });
    const menu = within(await screen.findByRole("menu"));
    expect(menu.getByRole("menuitem", { name: "View" })).toBeInTheDocument();
    expect(menu.getByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
    fireEvent.click(menu.getByRole("menuitem", { name: "Make primary" }));
    await waitFor(() =>
      expect(calls("prefer")).toEqual([
        {
          pluginId: "owner",
          actionId: "prefer",
          args: { entry: "x" },
          sessionId: "",
        },
      ]),
    );
    fireEvent.click(button("First Item"));
    expect(onNavigate).toHaveBeenCalledWith({
      pluginId: "owner",
      viewId: "library",
      itemId: "x",
    });
  });

  it("goes back to the gallery and deletes only with confirmation", async () => {
    const { onNavigate } = draw("x");
    await screen.findByDisplayValue("Local");
    fireEvent.click(button("Back to Library"));
    expect(onNavigate).toHaveBeenCalledWith({
      pluginId: "owner",
      viewId: "library",
    });
    onNavigate.mockClear();
    fireEvent.click(button("Delete"));
    const alert = await screen.findByRole("alertdialog", {
      name: "Delete First Item?",
    });
    expect(calls("remove")).toHaveLength(0);
    fireEvent.click(within(alert).getByRole("button", { name: "Cancel" }));
    expect(calls("remove")).toHaveLength(0);
    fireEvent.click(button("Delete"));
    mockAction.mockRejectedValueOnce("Cannot remove");
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot remove");
    expect(onNavigate).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith({
        pluginId: "owner",
        viewId: "library",
      }),
    );
    expect(calls("remove")[1]).toEqual({
      pluginId: "owner",
      actionId: "remove",
      sessionId: "",
      args: { entry: "x" },
    });
  });
});

describe("item images", () => {
  it("allows only exact local user refs", () => {
    for (const avatar of [
      "user-avatar:a",
      "user-avatar:9_a-b",
      `user-avatar:${"x".repeat(64)}`,
    ]) {
      expect(readSidebarItems([{ id: "x", avatar }])[0].avatar).toBe(avatar);
    }
    for (const avatar of [
      "https://example.test/icon.png",
      "data:image/png,hi",
      "file:///x",
      "agent-avatar:x",
      "user-avatar:",
      "user-avatar:_x",
      "user-avatar:../x",
      "user-avatar:X",
      "user-avatar:x\n",
      " user-avatar:x",
      `user-avatar:${"x".repeat(65)}`,
      true,
      {},
    ]) {
      expect(readSidebarItems([{ id: "x", avatar }])[0]).not.toHaveProperty(
        "avatar",
      );
    }
  });

  it("recovers after an image error and never resolves a supplied URL", () => {
    vi.mocked(useAvatarMedia).mockImplementation((ref) =>
      ref ? { mediaType: "image", src: `asset://localhost/${ref}` } : undefined,
    );
    const mark = (avatar: string) => (
      <PluginSidebarItemMark item={{ ...items[0], avatar }} />
    );
    const rendered = renderWithProviders(mark("user-avatar:first"));
    fireEvent.error(screen.getByRole("img"));
    expect(screen.getByText("FI")).toBeInTheDocument();
    rendered.rerender(mark("user-avatar:second"));
    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      "asset://localhost/user-avatar:second",
    );
    rendered.rerender(mark("https://example.test/picture"));
    expect(useAvatarMedia).toHaveBeenLastCalledWith(undefined);
    expect(screen.getByText("FI")).toBeInTheDocument();
  });

  it("uses the same owned image in the gallery, rail and circular preview", async () => {
    vi.mocked(useAvatarMedia).mockImplementation((ref) =>
      ref
        ? { mediaType: "image", src: "asset://localhost/file.png" }
        : undefined,
    );
    const { go } = draw();
    expect(await screen.findByRole("img", { name: "First Item" })).toHaveClass(
      "object-contain",
    );
    go("x");
    await screen.findByDisplayValue("Local");
    expect(
      screen
        .getByRole("img", { name: "First Item" })
        .closest('[data-agent-layout-slot="identity-rail"]'),
    ).not.toBeNull();
    renderWithProviders(
      <PluginSidebarNav
        active={null}
        collapsed={false}
        labelVisible
        labelTransition=""
      />,
    );
    const img = screen
      .getByRole("button", { name: "Open Library: First Item" })
      .querySelector("img");
    expect(img?.parentElement).toHaveClass("rounded-full", "size-5");
  });

  it("imports the chosen file once and sends only its new ref", async () => {
    draw("x");
    await screen.findByDisplayValue("Local");
    vi.mocked(open)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("D:/Image.png");
    vi.mocked(invoke).mockResolvedValue("user-avatar:new");
    await act(async () => fireEvent.click(button("Change avatar")));
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.click(button("Change avatar"));
    await waitFor(() =>
      expect(calls("image")).toEqual([
        {
          pluginId: "owner",
          actionId: "image",
          sessionId: "",
          args: { entry: "x", avatar: "user-avatar:new" },
        },
      ]),
    );
    expect(open).toHaveBeenCalledWith({
      multiple: false,
      directory: false,
      filters: [
        { name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp"] },
      ],
    });
    expect(invoke).toHaveBeenCalledWith("import_user_avatar_file", {
      sourcePath: "D:/Image.png",
    });
    expect(calls("list")).toHaveLength(2);
    expect(deleteUserAvatar).not.toHaveBeenCalled();
  });

  it("discards only a newly refused import and keeps it on a lost reply", async () => {
    draw("x");
    await screen.findByDisplayValue("Local");
    vi.mocked(open).mockResolvedValue("D:/Image.png");
    vi.mocked(invoke)
      .mockResolvedValueOnce("user-avatar:new")
      .mockResolvedValueOnce("user-avatar:uncertain");
    mockAction
      .mockResolvedValueOnce({ ok: false, message: "Refused" })
      .mockRejectedValueOnce("The backend exited");
    fireEvent.click(button("Change avatar"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Refused");
    expect(deleteUserAvatar).toHaveBeenCalledWith("user-avatar:new");
    fireEvent.click(button("Change avatar"));
    await screen.findByText("The backend exited");
    expect(deleteUserAvatar).toHaveBeenCalledTimes(1);
  });
});
