import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useChatSessionStore,
  type ChatSession,
} from "@/features/chat/stores/chatSessionStore";
import { renderWithProviders } from "@/test/render";
import * as api from "../api/plugins";
import { commandArgs, formatCommandResult } from "../lib/commandForm";
import { resetPluginStore, usePluginStore } from "../stores/pluginStore";
import { PluginActionsTab } from "../ui/PluginActionsTab";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "./pluginFixtures";

vi.mock("../api/plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  invokePluginAction: vi.fn(),
  setPluginChatEnabled: vi.fn(),
  setPluginEnabled: vi.fn(),
}));

const WORDS = { yes: "Yes", no: "No", nothing: "Nothing" };

const NAME_FIELD: api.PluginCommandField = {
  key: "name",
  label: "Name",
  type: "string",
  required: true,
};
const COUNT_FIELD: api.PluginCommandField = {
  key: "count",
  label: "Count",
  type: "number",
  min: 1,
  max: 5,
};

const COMMANDS: api.PluginCommandDescriptor[] = [
  { id: "list", label: "List things", description: "Lists them." },
  {
    id: "create",
    label: "Create thing",
    group: "Things",
    fields: [NAME_FIELD, COUNT_FIELD],
  },
  { id: "follow", label: "Follow chat", requiresChatOn: true },
  {
    id: "bind",
    label: "Bind thing",
    requiresChatOn: { key: "to", is: ["here"] },
    fields: [{ key: "to", label: "To", type: "string", default: "here" }],
  },
  { id: "reset", label: "Reset", group: "Things", advanced: true },
];

const plugin = (overrides: Partial<api.PluginInfo> = {}) =>
  samplePlugin({
    contributions: {
      chatToolbarToggles: [],
      messageActions: [],
      statusPills: [],
      settings: [],
      commands: COMMANDS,
      sidebarViews: [],
    },
    ...overrides,
  });

/** Draws the tab from the store, as the page does. */
function Tab({ sessionId }: { sessionId: string | null }) {
  const [shown] = usePluginStore((state) => state.plugins);
  return shown ? (
    <PluginActionsTab plugin={shown} sessionId={sessionId} />
  ) : null;
}

function draw({
  sessionId = null,
  onIn = [],
  ...overrides
}: Partial<api.PluginInfo> & {
  sessionId?: string | null;
  onIn?: string[];
} = {}) {
  usePluginStore.getState().applySnapshot(
    sampleSnapshot({
      plugins: [plugin(overrides)],
      chatEnabled: Object.fromEntries(
        onIn.map((chat) => [chat, ["sample-plugin"]]),
      ),
    }),
  );
  return renderWithProviders(<Tab sessionId={sessionId} />);
}

it("keeps internal reads and image updates out of the action list", () => {
  draw({
    contributions: {
      ...plugin().contributions,
      sidebarViews: [
        {
          id: "shelf",
          label: "Shelf",
          listCommand: "list",
          detailCommand: "follow",
          avatarCommand: "reset",
        },
      ],
      sidebarItemSections: [
        {
          id: "tab",
          title: "Tab",
          commands: ["create"],
          detailCommand: "bind",
        },
      ],
    },
  });
  expect(screen.getByText("Create thing")).toBeInTheDocument();
  for (const text of ["Follow chat", "Bind thing", "Reset", "More actions"])
    expect(screen.queryByText(text)).toBeNull();
});

const rowOf = (label: string) => {
  const row = screen.getByText(label).closest("button");
  if (!row) throw new Error(`no row for ${label}`);
  return row;
};
const open = (label: string) => {
  fireEvent.click(rowOf(label));
  return within(screen.getByRole("dialog"));
};

describe("PluginActionsTab", () => {
  const { sessions } = useChatSessionStore.getState();

  beforeEach(() => {
    loadPluginStrings();
    vi.clearAllMocks();
    resetPluginStore();
    useChatSessionStore.setState({
      sessions: [
        { id: "chat-1", title: "Fix the build" },
        {
          id: "owned",
          title: "Owned",
          executionOwner: { kind: "benchmark", id: "b" },
        },
      ] as ChatSession[],
    });
  });

  afterEach(() => useChatSessionStore.setState({ sessions }));

  it("lists each command as one row, with no open form", () => {
    draw();
    expect(screen.getByText("Lists them.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Things" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
    // Rarely needed ones wait under "More actions".
    expect(screen.queryByText("Reset")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByText("Reset")).toBeInTheDocument();
    // Marked only where no form can change it.
    expect(rowOf("Follow chat")).toHaveTextContent("Needs a chat");
    expect(rowOf("Bind thing")).not.toHaveTextContent("Needs a chat");
  });

  it("searches a long list, the rarely needed ones included", () => {
    draw({
      contributions: {
        ...plugin().contributions,
        commands: [
          ...COMMANDS,
          ...Array.from({ length: 9 }, (_, n) => ({
            id: `more-${n}`,
            label: `Other ${n}`,
          })),
        ],
      },
    });
    const search = screen.getByRole("searchbox", { name: "Search actions" });
    fireEvent.change(search, { target: { value: "RES" } });
    expect(screen.getByText("Reset")).toBeInTheDocument();
    expect(screen.queryByText("List things")).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText("No action matches.")).toBeInTheDocument();
  });

  it("runs a command without fields from its dialog, and shows the answer", async () => {
    vi.mocked(api.invokePluginAction).mockResolvedValue({
      things: [{ name: "Mira" }, { name: "Sol" }],
      bound: true,
    });
    draw();
    const dialog = open("List things");
    expect(api.invokePluginAction).not.toHaveBeenCalled();
    const run = dialog.getByRole("button", { name: "List things" });
    await waitFor(() => expect(run).toHaveFocus());
    fireEvent.click(run);
    const answer = await dialog.findByLabelText("Answer of List things");
    expect(answer.textContent).toBe("Things:\n  • Mira\n  • Sol\nBound: Yes");
    expect(
      dialog.getByRole("button", { name: "Run again" }),
    ).toBeInTheDocument();
    expect(usePluginStore.getState().pending).toEqual({});

    fireEvent.click(dialog.getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(rowOf("List things")).toHaveFocus());
  });

  it("refuses a wrong field in place and keeps what was typed", async () => {
    vi.mocked(api.invokePluginAction).mockRejectedValueOnce(
      "The shelf is full",
    );
    vi.mocked(api.invokePluginAction).mockResolvedValueOnce(null);
    draw();
    const dialog = open("Create thing");
    const run = dialog.getByRole("button", { name: "Create thing" });
    const name = dialog.getByLabelText("Name (required)");
    const count = dialog.getByLabelText("Count");

    fireEvent.click(run);
    expect(dialog.getByRole("alert")).toHaveTextContent("Fill in Name.");
    expect(name).toHaveFocus();
    fireEvent.change(name, { target: { value: "Mira" } });
    fireEvent.change(count, { target: { value: "9" } });
    fireEvent.click(run);
    expect(dialog.getByRole("alert")).toHaveTextContent("Enter 5 or less.");
    expect(count).toHaveFocus();
    expect(api.invokePluginAction).not.toHaveBeenCalled();

    fireEvent.change(count, { target: { value: "3" } });
    fireEvent.click(run);
    expect(await dialog.findByText("The shelf is full")).toHaveAttribute(
      "role",
      "alert",
    );
    expect(name).toHaveValue("Mira");
    // The refusal is this dialog's: the page keeps no failure for it.
    expect(usePluginStore.getState().failures).toEqual({});
    fireEvent.click(run);
    expect(await dialog.findByText("Done.")).toBeInTheDocument();
    expect(api.invokePluginAction).toHaveBeenLastCalledWith({
      pluginId: "sample-plugin",
      actionId: "create",
      sessionId: "",
      args: { name: "Mira", count: 3 },
    });
  });

  describe("says where a command runs", () => {
    const ranIn = async (label: string) => {
      vi.mocked(api.invokePluginAction).mockResolvedValue(null);
      fireEvent.click(
        within(screen.getByRole("dialog")).getByRole("button", { name: label }),
      );
      await screen.findByText("Done.");
      return vi.mocked(api.invokePluginAction).mock.lastCall?.[0].sessionId;
    };
    const refused = (label: string, why: string) => {
      const dialog = within(screen.getByRole("dialog"));
      expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
      expect(dialog.getByText(why)).toBeInTheDocument();
      fireEvent.click(dialog.getByRole("button", { name: label }));
      expect(dialog.getByRole("alert")).toHaveTextContent(why);
      expect(api.invokePluginAction).not.toHaveBeenCalled();
    };

    it("needs none, and the plugin is on in the open chat", async () => {
      draw({ sessionId: "chat-1", onIn: ["chat-1"] });
      open("List things").getByText('Runs in "Fix the build".');
      expect(await ranIn("List things")).toBe("chat-1");
    });

    it.each([
      ["no chat is open", null],
      ["the plugin is off there", "chat-1"],
      ["a benchmark owns it", "owned"],
    ])("needs none, and %s", async (_, sessionId) => {
      draw({ sessionId, onIn: ["owned"] });
      open("List things").getByText("Runs on the plugin, not in a chat.");
      expect(await ranIn("List things")).toBe("");
    });

    it("needs one, and the plugin is on there", async () => {
      draw({ sessionId: "chat-1", onIn: ["chat-1"] });
      expect(rowOf("Follow chat")).not.toHaveTextContent("Needs a chat");
      open("Follow chat").getByText('Runs in "Fix the build".');
      expect(await ranIn("Follow chat")).toBe("chat-1");
    });

    it("needs one, and the plugin is off there", async () => {
      vi.mocked(api.setPluginChatEnabled).mockRejectedValueOnce("Not here");
      vi.mocked(api.setPluginChatEnabled).mockResolvedValueOnce(undefined);
      draw({ sessionId: "chat-1" });
      open("Follow chat");
      refused("Follow chat", 'Sample Plugin is off in "Fix the build".');

      const turnOn = () =>
        fireEvent.click(
          screen.getByRole("button", { name: "Turn on in this chat" }),
        );
      turnOn();
      expect(await screen.findByText("Not here")).toBeInTheDocument();
      turnOn();
      expect(
        await screen.findByText('Runs in "Fix the build".'),
      ).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(api.setPluginChatEnabled).toHaveBeenLastCalledWith(
        "sample-plugin",
        "chat-1",
        true,
      );
      expect(await ranIn("Follow chat")).toBe("chat-1");
    });

    it.each([
      null,
      "owned",
    ])("needs one, and none is open (%j)", (sessionId) => {
      draw({ sessionId, onIn: ["owned"] });
      open("Follow chat");
      refused(
        "Follow chat",
        "This needs a chat. Open one, turn on Sample Plugin there, then run this again.",
      );
    });

    it("follows the form", async () => {
      draw();
      const dialog = open("Bind thing");
      refused(
        "Bind thing",
        "This needs a chat. Open one, turn on Sample Plugin there, then run this again.",
      );
      fireEvent.change(dialog.getByLabelText("To"), {
        target: { value: "rest" },
      });
      expect(
        dialog.getByText("Runs on the plugin, not in a chat."),
      ).toBeInTheDocument();
      expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
      expect(await ranIn("Bind thing")).toBe("");
    });
  });

  it("offers to turn on a plugin that is off, and still opens a row", async () => {
    vi.mocked(api.setPluginEnabled).mockResolvedValue(plugin());
    draw({ status: "disabled" });
    const off = "Sample Plugin is off. Turn it on to run its actions.";
    expect(screen.getByText(off)).toBeInTheDocument();
    const dialog = open("List things");
    fireEvent.click(dialog.getByRole("button", { name: "List things" }));
    expect(dialog.getByRole("alert")).toHaveTextContent(off);
    expect(api.invokePluginAction).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Turn on" }));
    });
    expect(api.setPluginEnabled).toHaveBeenCalledWith("sample-plugin", true);
    expect(screen.queryByText(off)).not.toBeInTheDocument();
  });
});

describe("tools", () => {
  const COMMANDS_17: api.PluginCommandDescriptor[] = [
    {
      id: "check",
      label: "Check parts",
      description: "Looks at each part.",
      inlineResult: true,
    },
    {
      id: "find",
      label: "Find a part",
      fields: [
        {
          key: "part",
          label: "Part",
          type: "select",
          optionsCommand: "parts",
          emptyLabel: "Any part",
        },
        {
          key: "gain",
          label: "Gain",
          type: "number",
          min: -12,
          max: 12,
          step: 0.5,
          default: 0,
          control: "slider",
          displayFormat: "signed",
          unit: "dB",
        },
      ],
    },
    { id: "parts", label: "List parts" },
    { id: "internal", label: "Internal", hidden: true },
  ];
  const draw17 = (
    commands = COMMANDS_17,
    options: Parameters<typeof draw>[0] = {},
  ) =>
    draw({
      contributions: { ...plugin().contributions, commands },
      ...options,
    });
  const invoke = vi.mocked(api.invokePluginAction);

  beforeEach(() => {
    loadPluginStrings();
    vi.clearAllMocks();
    invoke.mockReset();
    resetPluginStore();
  });

  it("lists neither hidden commands nor those another surface runs", () => {
    draw17();
    expect(screen.getByText("Find a part")).toBeInTheDocument();
    for (const label of ["List parts", "Internal"])
      expect(screen.queryByText(label)).toBeNull();
  });

  it("runs a check in place and answers under it", async () => {
    invoke.mockResolvedValue({
      kind: "status-list",
      items: [{ label: "Wheel", status: "ready", statusLabel: "Ready" }],
    });
    draw17();
    const run = screen.getByRole("button", { name: "Run check: Check parts" });
    expect(run).toHaveTextContent("Run check");
    fireEvent.click(run);
    const answer = await screen.findByLabelText("Answer of Check parts");
    expect(within(answer).getByText("Ready")).toHaveClass("text-success");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(invoke).toHaveBeenCalledExactlyOnceWith({
      pluginId: "sample-plugin",
      actionId: "check",
      sessionId: "",
    });
  });

  it("says in place why a check did not run", async () => {
    invoke.mockRejectedValue("The workshop is closed");
    draw17();
    fireEvent.click(screen.getByRole("button", { name: /^Run check/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The workshop is closed",
    );
    expect(screen.queryByLabelText("Answer of Check parts")).toBeNull();
  });

  it("refuses a check in place when the plugin is off", () => {
    draw17(COMMANDS_17, { status: "disabled" });
    fireEvent.click(screen.getByRole("button", { name: /^Run check/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("Sample Plugin is off");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("opens the form of a check that has fields", () => {
    draw17([
      {
        ...COMMANDS_17[0],
        fields: [{ key: "deep", label: "Deep", type: "boolean" }],
      },
    ]);
    expect(screen.queryByRole("button", { name: /^Run check/ })).toBeNull();
    fireEvent.click(rowOf("Check parts"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("fills a form from a live list and a slider", async () => {
    invoke.mockImplementation(async ({ actionId }) =>
      actionId === "parts"
        ? { options: [{ value: "p-1", label: "Wheel" }] }
        : null,
    );
    draw17();
    const dialog = open("Find a part");
    const part = dialog.getByRole("combobox", { name: "Part" });
    await waitFor(() => expect(part).toHaveTextContent("Any part"));
    const gain = dialog.getByRole("slider", { name: "Gain" });
    expect(gain).toHaveAttribute("aria-valuetext", "0 dB");
    fireEvent.change(gain, { target: { value: "2.5" } });
    expect(dialog.getByText("+2.5 dB")).toBeInTheDocument();
    fireEvent.click(dialog.getByRole("button", { name: "Find a part" }));
    await dialog.findByText("Done.");
    // A choice left open is not sent at all.
    const sent = invoke.mock.calls
      .map(([request]) => request)
      .filter(({ actionId }) => actionId === "find");
    expect(sent).toHaveLength(1);
    expect(sent[0].args).toEqual({ gain: 2.5 });
  });

  it("survives a list field that came without its entries", () => {
    draw17([
      {
        id: "odd",
        label: "Odd",
        fields: [
          { key: "kind", label: "Kind", type: "select" },
        ] as unknown as api.PluginCommandField[],
      },
    ]);
    const dialog = open("Odd");
    expect(dialog.getByRole("combobox", { name: "Kind" })).toBeInTheDocument();
  });
});

describe("a command's form and answer", () => {
  it("reads a form into arguments and writes an answer in plain words", () => {
    expect(commandArgs([], {})).toEqual({ ok: true });
    expect(commandArgs([COUNT_FIELD], { count: "" })).toEqual({ ok: true });
    expect(commandArgs([NAME_FIELD], { name: " " })).toEqual({
      ok: false,
      field: NAME_FIELD,
      reason: "required",
    });
    expect(commandArgs([COUNT_FIELD], { count: "x" })).toMatchObject({
      ok: false,
      reason: "number",
    });
    expect(
      commandArgs([NAME_FIELD, COUNT_FIELD], { name: "Mira", count: "2" }),
    ).toEqual({ ok: true, args: { name: "Mira", count: 2 } });

    expect(formatCommandResult(null, WORDS)).toBeNull();
    expect(formatCommandResult(undefined, WORDS)).toBeNull();
    expect(formatCommandResult({}, WORDS)).toBeNull();
    expect(formatCommandResult("plain", WORDS)).toBe("plain");
    expect(formatCommandResult([], WORDS)).toBe("Nothing");
    expect(formatCommandResult([{ id: "a", size: 2 }, "b"], WORDS)).toBe(
      "• Id: a, Size: 2\n• b",
    );
    expect(
      formatCommandResult(
        { noteId: "n-1", is_bound: false, memories: [], owner: null },
        WORDS,
      ),
    ).toBe("Note id: n-1\nIs bound: No\nMemories: Nothing\nOwner: Nothing");
  });
});
