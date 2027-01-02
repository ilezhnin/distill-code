import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useChatSessionStore,
  type ChatSession,
} from "@/features/chat/stores/chatSessionStore";
import { renderWithProviders } from "@/test/render";
import * as api from "../api/plugins";
import { resetPluginStore, usePluginStore } from "../stores/pluginStore";
import { PluginCollectionView } from "../ui/PluginCollectionView";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "./pluginFixtures";

vi.mock("../api/plugins", async (original) => ({
  ...(await original<typeof api>()),
  invokePluginAction: vi.fn(),
  setPluginChatEnabled: vi.fn(),
  setPluginEnabled: vi.fn(),
}));

const invoke = vi.mocked(api.invokePluginAction);
const ID = (name: string) => `opaque-${name}`;

const children: api.PluginCollectionChildrenDescriptor = {
  label: "Notes",
  singularLabel: "note",
  emptyText: "Add a note so that this shelf can be used.",
  listCommand: "notes",
  parentArg: "shelf",
  cursorArg: "after",
  createCommand: "note-add",
  createLabel: "Add note",
  deleteCommand: "note-delete",
  deleteArg: "note",
  previewCommand: "note-preview",
  previewArg: "note",
};
const collection: api.PluginCollectionDescriptor = {
  id: "shelves",
  label: "Shelves",
  singularLabel: "shelf",
  description: "Where things are kept.",
  emptyTitle: "No shelves yet",
  itemArg: "shelf",
  listCommand: "shelves",
  createCommand: "shelf-add",
  createLabel: "New shelf",
  createPromptChild: true,
  deleteCommand: "shelf-delete",
  deleteConfirm: {
    title: "Delete {title}?",
    description: "{title} and its {count} notes are deleted.",
    confirmLabel: "Delete shelf",
  },
  actions: [
    {
      id: "main",
      label: "Make main",
      command: "shelf-main",
      fixedArgs: { to: "main" },
      placement: "inline",
      mode: "instant",
      whenFlag: "!isMain",
    },
    {
      id: "rename",
      label: "Rename",
      command: "shelf-rename",
      seedTitleArg: "name",
    },
    {
      id: "assign",
      label: "Assign to this chat",
      command: "shelf-main",
      fixedArgs: { to: "chat" },
      mode: "instant",
      requiresChat: true,
    },
    {
      id: "wipe",
      label: "Wipe",
      command: "shelf-wipe",
      mode: "instant",
      destructive: true,
    },
  ],
  children,
};
const text = (key: string, label: string, required = true) =>
  ({ key, label, type: "string", required }) as const;
const plugin = (overrides: Partial<api.PluginInfo> = {}) =>
  samplePlugin({
    activationId: "1",
    contributions: {
      ...samplePlugin().contributions,
      collections: [collection],
      commands: [
        { id: "shelf-add", label: "Add", fields: [text("name", "Name")] },
        {
          id: "shelf-rename",
          label: "Rename",
          fields: [text("shelf", "Shelf ID"), text("name", "Name")],
        },
        { id: "shelf-main", label: "Main", fields: [text("shelf", "ID")] },
        { id: "shelf-wipe", label: "Wipe", fields: [text("shelf", "ID")] },
        {
          id: "note-add",
          label: "Add",
          fields: [text("shelf", "Shelf ID"), text("words", "Words")],
        },
      ],
    },
    ...overrides,
  });

type Row = Partial<api.PluginCollectionItem> & { title: string };
let items: Row[];
let notes: Partial<api.PluginCollectionChild>[];
const shelf = (title: string, more: Partial<Row> = {}): Row => ({
  id: ID(title),
  title,
  ...more,
});
const note = (name: string, more: Partial<api.PluginCollectionChild> = {}) => ({
  id: ID(name),
  title: name,
  playable: true,
  ...more,
});
/** What the plugin answers, by command. Anything else answers nothing. */
let answers: Record<string, (args: Record<string, unknown>) => unknown>;

const calls = (actionId: string) =>
  invoke.mock.calls
    .filter(([request]) => request.actionId === actionId)
    .map(([request]) => request);
const previews = () => calls("note-preview").map(({ args }) => args);

function View({
  sessionId,
  shown,
}: {
  sessionId: string | null;
  shown: api.PluginCollectionDescriptor;
}) {
  const [current] = usePluginStore((state) => state.plugins);
  return (
    <PluginCollectionView
      plugin={current}
      collection={shown}
      sessionId={sessionId}
    />
  );
}
function draw({
  sessionId = null,
  onIn = [],
  shown = collection,
  ...overrides
}: Partial<api.PluginInfo> & {
  sessionId?: string | null;
  onIn?: string[];
  shown?: api.PluginCollectionDescriptor;
} = {}) {
  usePluginStore.getState().applySnapshot(
    sampleSnapshot({
      plugins: [plugin(overrides)],
      chatEnabled: Object.fromEntries(
        onIn.map((chat) => [chat, ["sample-plugin"]]),
      ),
    }),
  );
  return renderWithProviders(<View sessionId={sessionId} shown={shown} />);
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const rowOf = (title: string) => {
  const row = screen
    .getByText(title, { selector: "span" })
    .closest('[data-slot="plugin-collection-item"]');
  if (!row) throw new Error(`no row for ${title}`);
  return row as HTMLElement;
};
const noteOf = (title: string) => {
  const row = screen
    .getByText(title)
    .closest('[data-slot="plugin-collection-child"]');
  if (!row) throw new Error(`no entry ${title}`);
  return row as HTMLElement;
};
async function openShelf(title: string) {
  fireEvent.click(
    await screen.findByRole("button", { name: `${title}: Notes` }),
  );
  return screen.findByRole("list", { name: `${title}: Notes` });
}
async function choose(title: string, entry: string | RegExp) {
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: `Actions for ${title}` }),
  );
  await user.click(await screen.findByRole("menuitem", { name: entry }));
}
const confirm = async (name: string) => {
  const dialog = within(await screen.findByRole("dialog"));
  await act(async () => fireEvent.click(dialog.getByRole("button", { name })));
};
function pending() {
  let finish!: (value: unknown) => void;
  const promise = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  return { promise, finish };
}

describe("PluginCollectionView", () => {
  const { sessions } = useChatSessionStore.getState();
  beforeEach(() => {
    loadPluginStrings();
    vi.clearAllMocks();
    resetPluginStore();
    useChatSessionStore.setState({
      sessions: [{ id: "chat-1", title: "Fix the build" }] as ChatSession[],
    });
    items = [
      shelf("Alpha", {
        meta: "2 notes · dry",
        count: 2,
        badges: [
          { label: "Ready", tone: "success" },
          { label: "Main", tone: "info" },
        ],
        flags: { isMain: true },
      }),
      shelf("Beta", { count: 0, subtitle: "Empty for now" }),
      shelf("Gamma", { warning: "One note is damaged" }),
    ];
    notes = [
      note("One", { tag: { label: "Short" }, meta: "0:06.4", text: "First." }),
      note("Two", { deleteWarning: "Nothing is left to read." }),
      note("Three", { playable: undefined }),
    ];
    answers = {
      shelves: () => ({ items }),
      notes: () => ({ items: notes }),
      "note-preview": ({ action }) => ({
        playing: action === "play",
        durationMs: 1000,
      }),
    };
    invoke
      .mockReset()
      .mockImplementation(async ({ actionId, args }) =>
        (answers[actionId] ?? (() => null))(args ?? {}),
      );
  });
  afterEach(() => {
    vi.useRealTimers();
    useChatSessionStore.setState({ sessions });
  });

  describe("the list", () => {
    it("shows names, badges and facts, and no id anywhere", async () => {
      draw();
      expect(await screen.findByText("Alpha")).toBeInTheDocument();
      expect(within(rowOf("Alpha")).getByText("Ready")).toHaveClass(
        "text-success",
      );
      expect(within(rowOf("Alpha")).getByText("2 notes · dry")).toHaveClass(
        "font-mono",
      );
      expect(rowOf("Beta")).toHaveTextContent("Empty for nowNotes (0)");
      expect(screen.getByText("One note is damaged")).toHaveClass(
        "text-warning",
      );
      await openShelf("Alpha");
      expect(document.body.innerHTML).not.toContain("opaque-");
      expect(calls("shelves")[0]).toEqual({
        pluginId: "sample-plugin",
        actionId: "shelves",
        sessionId: "",
      });
      expect(screen.queryByRole("searchbox")).toBeNull();
    });

    it("keeps to two buttons with words, all of one size", async () => {
      draw();
      await screen.findByText("Alpha");
      const words = (title: string) =>
        within(rowOf(title))
          .getAllByRole("button")
          .map((one) => one.getAttribute("aria-label"))
          .filter(Boolean);
      // The main one cannot be made main again.
      expect(words("Alpha")).toEqual([
        "Alpha: Notes",
        "Add note: Alpha",
        "Actions for Alpha",
      ]);
      expect(words("Beta")).toEqual([
        "Beta: Notes",
        "Make main: Beta",
        "Add note: Beta",
        "Actions for Beta",
      ]);
      for (const name of words("Beta")) {
        expect(button(name ?? "")).toHaveClass("h-7");
      }
      expect(button("New shelf")).toHaveClass("h-8");
    });

    it("searches a list of more than eight", async () => {
      items = Array.from({ length: 9 }, (_, n) => shelf(`Shelf ${n}`));
      draw();
      const search = await screen.findByRole("searchbox");
      fireEvent.change(search, { target: { value: "shelf 7" } });
      expect(screen.getByText("Shelf 7")).toBeInTheDocument();
      expect(screen.queryByText("Shelf 1")).toBeNull();
      fireEvent.change(search, { target: { value: "zzz" } });
      expect(screen.getByText("Nothing matches.")).toBeInTheDocument();
    });

    it("offers one way in when it is empty", async () => {
      items = [];
      draw();
      expect(await screen.findByText("No shelves yet")).toBeInTheDocument();
      expect(screen.getAllByRole("button")).toEqual([button("New shelf")]);
    });

    it("says why it was not read, and reads it again", async () => {
      invoke.mockRejectedValueOnce("The shelf file is locked");
      draw();
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("The shelf file is locked");
      fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
      expect(await screen.findByText("Alpha")).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("asks nothing of a plugin that is off", async () => {
      vi.mocked(api.setPluginEnabled).mockResolvedValue(
        plugin({ activationId: "2" }),
      );
      draw({ status: "disabled" });
      expect(invoke).not.toHaveBeenCalled();
      expect(button("New shelf")).toBeDisabled();
      fireEvent.click(button("Turn on"));
      expect(await screen.findByText("Alpha")).toBeInTheDocument();
    });

    it("drops what an earlier activation answers", async () => {
      const old = pending();
      answers.shelves = () => old.promise;
      draw();
      answers.shelves = () => ({ items: [shelf("New one")] });
      act(() =>
        usePluginStore
          .getState()
          .applySnapshot(
            sampleSnapshot({ plugins: [plugin({ activationId: "2" })] }),
          ),
      );
      expect(await screen.findByText("New one")).toBeInTheDocument();
      await act(async () => old.finish({ items }));
      expect(screen.queryByText("Alpha")).toBeNull();
    });
  });

  describe("making and changing", () => {
    it("makes an item and opens it, asking for its first entry", async () => {
      notes = [];
      answers["shelf-add"] = () => {
        items = [...items, shelf("Delta")];
        return { shelf: ID("Delta") };
      };
      draw();
      fireEvent.click(await screen.findByRole("button", { name: "New shelf" }));
      const dialog = within(screen.getByRole("dialog"));
      fireEvent.change(dialog.getByLabelText("Name (required)"), {
        target: { value: "Delta" },
      });
      fireEvent.click(dialog.getByRole("button", { name: "New shelf" }));
      expect(
        await screen.findByText(children.emptyText ?? ""),
      ).toBeInTheDocument();
      expect(rowOf("Delta")).toHaveTextContent(children.emptyText ?? "");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByText("Created: shelf.")).toHaveAttribute(
        "role",
        "status",
      );
      expect(calls("shelf-add")[0].args).toEqual({ name: "Delta" });
      expect(calls("notes")[0].args).toEqual({ shelf: ID("Delta") });
    });

    it("adds an entry with its parent bound out of sight", async () => {
      answers["note-add"] = () => {
        notes = [...notes, note("Four")];
      };
      draw();
      fireEvent.click(
        await screen.findByRole("button", { name: "Add note: Alpha" }),
      );
      const dialog = within(screen.getByRole("dialog"));
      expect(
        dialog.getByRole("heading", { name: "Add note for Alpha" }),
      ).toBeInTheDocument();
      expect(dialog.queryByLabelText(/Shelf ID/)).toBeNull();
      // The form asks for what is missing and keeps what was typed.
      fireEvent.click(dialog.getByRole("button", { name: "Add note" }));
      expect(dialog.getByRole("alert")).toHaveTextContent("Fill in Words.");
      fireEvent.change(dialog.getByLabelText("Words (required)"), {
        target: { value: "Hello" },
      });
      fireEvent.click(dialog.getByRole("button", { name: "Add note" }));
      expect(await screen.findByText("Four")).toBeInTheDocument();
      expect(calls("note-add")[0].args).toEqual({
        words: "Hello",
        shelf: ID("Alpha"),
      });
      expect(screen.getByText("Added to Alpha: note.")).toBeInTheDocument();
    });

    it("renames from the name there is", async () => {
      draw();
      await choose("Beta", "Rename");
      const dialog = within(await screen.findByRole("dialog"));
      const name = dialog.getByLabelText("Name (required)");
      expect(name).toHaveValue("Beta");
      fireEvent.change(name, { target: { value: "Better" } });
      fireEvent.click(dialog.getByRole("button", { name: "Rename" }));
      await waitFor(() =>
        expect(calls("shelf-rename")[0].args).toEqual({
          name: "Better",
          shelf: ID("Beta"),
        }),
      );
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(button("Actions for Beta")).toHaveFocus());
    });

    it("runs an instant action through the store's lock and reads again", async () => {
      const run = pending();
      answers["shelf-main"] = () => run.promise;
      draw();
      fireEvent.click(
        await screen.findByRole("button", { name: "Make main: Beta" }),
      );
      expect(usePluginStore.getState().pending).toEqual({
        "sample-plugin": "command",
      });
      expect(button("Make main: Gamma")).toBeDisabled();
      expect(screen.queryByRole("dialog")).toBeNull();
      await act(async () => run.finish(null));
      expect(calls("shelf-main")[0].args).toEqual({
        shelf: ID("Beta"),
        to: "main",
      });
      expect(calls("shelves")).toHaveLength(2);
      expect(button("Make main: Gamma")).toBeEnabled();
    });

    it("says a refusal under its own row", async () => {
      answers["shelf-main"] = () => Promise.reject("Beta has no notes");
      draw();
      fireEvent.click(
        await screen.findByRole("button", { name: "Make main: Beta" }),
      );
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Beta has no notes");
      expect(rowOf("Beta")).toContainElement(alert);
      expect(calls("shelves")).toHaveLength(1);
    });

    it("needs an open chat for what is about one", async () => {
      draw();
      const user = userEvent.setup();
      await user.click(
        await screen.findByRole("button", { name: "Actions for Beta" }),
      );
      const entry = await screen.findByRole("menuitem", {
        name: /Assign to this chat/,
      });
      expect(entry).toHaveAttribute("aria-disabled", "true");
      expect(entry).toHaveTextContent("Open a chat first.");
    });

    it("turns the plugin on in the chat where it is refused", async () => {
      vi.mocked(api.setPluginChatEnabled).mockResolvedValue(undefined);
      draw({ sessionId: "chat-1" });
      await choose("Beta", /Assign to this chat.*Fix the build/);
      const row = within(rowOf("Beta"));
      expect(row.getByRole("alert")).toHaveTextContent(
        'Sample Plugin is off in "Fix the build".',
      );
      expect(calls("shelf-main")).toHaveLength(0);
      fireEvent.click(
        row.getByRole("button", { name: "Turn on in this chat" }),
      );
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
      await choose("Beta", /Assign to this chat/);
      await waitFor(() =>
        expect(calls("shelf-main")[0]).toMatchObject({
          sessionId: "chat-1",
          args: { shelf: ID("Beta"), to: "chat" },
        }),
      );
    });
  });

  describe("deleting", () => {
    const remove = (title: string) => () => {
      items = items.filter((item) => item.title !== title);
    };

    it("asks first, and does nothing when that is refused", async () => {
      draw();
      await choose("Alpha", "Delete shelf");
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent("Delete Alpha?");
      expect(dialog).toHaveTextContent("Alpha and its 2 notes are deleted.");
      await confirm("Cancel");
      await waitFor(() => expect(button("Actions for Alpha")).toHaveFocus());
      expect(calls("shelf-delete")).toHaveLength(0);
    });

    it.each([
      ["Alpha", "Beta"],
      ["Beta", "Gamma"],
      ["Gamma", "Beta"],
    ])("moves the focus from %s to %s", async (title, next) => {
      answers["shelf-delete"] = remove(title);
      draw();
      await choose(title, "Delete shelf");
      await confirm("Delete shelf");
      await waitFor(() => expect(rowOf(next)).toHaveFocus());
      expect(calls("shelf-delete")).toEqual([
        expect.objectContaining({ args: { shelf: ID(title) }, sessionId: "" }),
      ]);
      expect(screen.queryByText(title)).toBeNull();
      expect(screen.getByText(`Deleted: ${title}.`)).toBeInTheDocument();
    });

    it("moves the focus to the way in after the last one", async () => {
      items = [shelf("Alpha")];
      answers["shelf-delete"] = remove("Alpha");
      draw();
      await choose("Alpha", "Delete shelf");
      await confirm("Delete shelf");
      await waitFor(() => expect(button("New shelf")).toHaveFocus());
      expect(screen.getByText("No shelves yet")).toBeInTheDocument();
    });

    it("keeps the row and says why when it is refused", async () => {
      answers["shelf-delete"] = () => Promise.reject("It is in use");
      draw();
      await choose("Alpha", "Delete shelf");
      await confirm("Delete shelf");
      expect(await screen.findByText("It is in use")).toHaveAttribute(
        "role",
        "alert",
      );
      expect(rowOf("Alpha")).toHaveTextContent("It is in use");
      await waitFor(() => expect(button("Actions for Alpha")).toHaveFocus());
    });

    it("asks also where the manifest wrote no question", async () => {
      draw({ shown: { ...collection, deleteConfirm: undefined } });
      await choose("Alpha", "Delete shelf");
      expect(await screen.findByRole("dialog")).toHaveTextContent(
        "Delete Alpha?",
      );
      await confirm("Cancel");
      await choose("Alpha", "Wipe");
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent("Wipe: Alpha?");
      expect(calls("shelf-wipe")).toHaveLength(0);
      await confirm("Wipe");
      await waitFor(() =>
        expect(calls("shelf-wipe")[0].args).toEqual({ shelf: ID("Alpha") }),
      );
      await waitFor(() => expect(rowOf("Alpha")).toHaveFocus());
    });

    it("deletes an entry with its warning, and can take the same id again", async () => {
      answers["note-delete"] = ({ note: gone }) => {
        notes = notes.filter((one) => one.id !== gone);
      };
      draw();
      await openShelf("Alpha");
      fireEvent.click(button("Delete Two"));
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent("Delete Two?");
      expect(dialog).toHaveTextContent("Nothing is left to read.");
      expect(calls("note-delete")).toHaveLength(0);
      await confirm("Delete note");
      await waitFor(() => expect(noteOf("Three")).toHaveFocus());
      expect(screen.queryByText("Two")).toBeNull();
      expect(calls("note-delete")[0].args).toEqual({ note: ID("Two") });

      // An id made from the content comes back with the same content.
      notes = [...notes, note("Two")];
      await act(async () => {
        await usePluginStore.getState().runCommand({
          pluginId: "sample-plugin",
          actionId: "note-add",
          sessionId: "",
        });
      });
      expect(await screen.findByText("Two")).toBeInTheDocument();
    });

    it("moves the focus to the add button after the last entry", async () => {
      notes = [note("One")];
      answers["note-delete"] = () => {
        notes = [];
      };
      draw();
      await openShelf("Alpha");
      fireEvent.click(button("Delete One"));
      await confirm("Delete note");
      await waitFor(() => expect(button("Add note")).toHaveFocus());
    });
  });

  describe("entries of an item", () => {
    it("reads them only when the item is open", async () => {
      draw();
      await screen.findByText("Alpha");
      expect(calls("notes")).toHaveLength(0);
      const arrow = button("Alpha: Notes");
      expect(arrow).toHaveAttribute("aria-expanded", "false");
      const list = await openShelf("Alpha");
      expect(arrow).toHaveAttribute("aria-expanded", "true");
      expect(within(list).getAllByRole("listitem")).toHaveLength(3);
      expect(screen.getByText("Notes (3)")).toBeInTheDocument();
      // The name opens and closes as well.
      fireEvent.click(screen.getByText("Alpha", { selector: "span" }));
      expect(arrow).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByText("Notes (3)")).toBeNull();
    });

    it("loads more with a cursor it never shows, and keeps the pages", async () => {
      const pages: Record<string, unknown> = {
        "": { items: [note("One")], more: true, next: "cursor-xyz" },
        "cursor-xyz": { items: [note("Two")], more: false },
      };
      answers.notes = ({ after = "" }) => pages[String(after)];
      draw();
      await openShelf("Alpha");
      expect(screen.getByText("Notes (1+)")).toBeInTheDocument();
      fireEvent.click(button("Load more"));
      expect(await screen.findByText("Two")).toBeInTheDocument();
      expect(screen.getByText("One")).toBeInTheDocument();
      expect(calls("notes").map(({ args }) => args)).toEqual([
        { shelf: ID("Alpha") },
        { shelf: ID("Alpha"), after: "cursor-xyz" },
      ]);
      expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
      expect(document.body.innerHTML).not.toContain("cursor-xyz");

      await act(async () => {
        await usePluginStore.getState().runCommand({
          pluginId: "sample-plugin",
          actionId: "other",
          sessionId: "",
        });
      });
      await waitFor(() => expect(calls("notes")).toHaveLength(4));
      expect(screen.getByText("Two")).toBeInTheDocument();
    });

    it("says when more could not be loaded, and keeps what there is", async () => {
      answers.notes = ({ after }) =>
        after
          ? Promise.reject("Cursor expired")
          : { items: [note("One")], more: true, next: "n" };
      draw();
      await openShelf("Alpha");
      fireEvent.click(button("Load more"));
      expect(await screen.findByText("Cursor expired")).toHaveAttribute(
        "role",
        "alert",
      );
      expect(screen.getByText("One")).toBeInTheDocument();
      expect(button("Load more")).toBeEnabled();
    });

    it("unfolds a text only when it is cut", async () => {
      const height = vi
        .spyOn(HTMLElement.prototype, "scrollHeight", "get")
        .mockReturnValue(0);
      draw();
      await openShelf("Alpha");
      expect(screen.getByText("First.")).toHaveClass("line-clamp-2");
      expect(screen.queryByRole("button", { name: "Show full" })).toBeNull();
      fireEvent.click(button("Alpha: Notes"));
      height.mockReturnValue(80);
      await openShelf("Alpha");
      fireEvent.click(button("Show full"));
      expect(screen.getByText("First.")).not.toHaveClass("line-clamp-2");
      fireEvent.click(button("Show less"));
      expect(screen.getByText("First.")).toHaveClass("line-clamp-2");
      height.mockRestore();
    });
  });

  describe("the preview", () => {
    const play = async (name: string) =>
      act(async () => fireEvent.click(button(`Play ${name}`)));

    it("is offered only for what can be played", async () => {
      draw();
      await openShelf("Alpha");
      expect(button("Play One")).toHaveClass("h-7", "w-7");
      expect(button("Play One")).toHaveAttribute("title", "Play One");
      expect(screen.queryByRole("button", { name: "Play Three" })).toBeNull();
    });

    it("plays one at a time, and stops the first before the next", async () => {
      draw();
      await openShelf("Alpha");
      await play("One");
      expect(button("Stop preview")).toHaveAttribute("aria-pressed", "true");
      const stopping = pending();
      answers["note-preview"] = ({ action }) =>
        action === "stop" ? stopping.promise : { playing: true };
      await play("Two");
      expect(previews()).toEqual([
        { note: ID("One"), action: "play" },
        { action: "stop" },
      ]);
      await act(async () => stopping.finish({ playing: false }));
      expect(previews()[2]).toEqual({ note: ID("Two"), action: "play" });
      expect(screen.getAllByRole("button", { name: "Stop preview" })).toEqual([
        within(noteOf("Two")).getByRole("button", { name: "Stop preview" }),
      ]);
      await act(async () => fireEvent.click(button("Stop preview")));
      expect(previews()).toHaveLength(4);
      expect(button("Play Two")).toBeInTheDocument();
    });

    it("can be stopped while it is only starting", async () => {
      const start = pending();
      answers["note-preview"] = ({ action }) =>
        action === "play" ? start.promise : { playing: false };
      draw();
      await openShelf("Alpha");
      await play("One");
      await act(async () => fireEvent.click(button("Stop preview")));
      expect(previews()).toEqual([
        { note: ID("One"), action: "play" },
        { action: "stop" },
      ]);
      await act(async () => start.finish({ playing: true, durationMs: 1000 }));
      expect(button("Play One")).toBeEnabled();
      expect(screen.queryByRole("button", { name: "Stop preview" })).toBeNull();
    });

    it("tells of a start that takes long, with its limit", async () => {
      answers["note-preview"] = () => new Promise(() => undefined);
      draw();
      await openShelf("Alpha");
      vi.useFakeTimers();
      await play("One");
      expect(within(noteOf("One")).queryByRole("status")).toBeNull();
      act(() => void vi.advanceTimersByTime(300));
      expect(within(noteOf("One")).getByRole("status")).toHaveTextContent(
        "Starting the preview. This can take up to a minute.",
      );
    });

    it("waits for a stop that is on its way before it plays again", async () => {
      draw();
      await openShelf("Alpha");
      await play("One");
      const stopping = pending();
      answers["note-preview"] = ({ action }) =>
        action === "stop" ? stopping.promise : { playing: true };
      await act(async () => fireEvent.click(button("Stop preview")));
      await play("Two");
      expect(previews()).toHaveLength(2);
      await act(async () => stopping.finish({ playing: false }));
      expect(previews()[2]).toEqual({ note: ID("Two"), action: "play" });
    });

    describe("of an item", () => {
      beforeEach(() => {
        items = [
          shelf("Alpha", { count: 2, previewChild: ID("One") }),
          shelf("Beta", { count: 0 }),
        ];
      });

      it("plays the entry it names without opening the item", async () => {
        draw();
        const lead = await screen.findByRole("button", { name: "Play Alpha" });
        expect(lead).toHaveTextContent("Play");
        expect(rowOf("Alpha")).toContainElement(lead);
        expect(screen.queryByRole("button", { name: "Play Beta" })).toBeNull();
        await play("Alpha");
        expect(previews()).toEqual([{ note: ID("One"), action: "play" }]);
        expect(calls("notes")).toHaveLength(0);
        // Opening and folding the item leaves the button, and so the sound.
        await openShelf("Alpha");
        expect(button("Play One")).toBeInTheDocument();
        fireEvent.click(button("Alpha: Notes"));
        expect(previews()).toHaveLength(1);
        await act(async () => fireEvent.click(button("Stop preview")));
        expect(previews().at(-1)).toEqual({ action: "stop" });
        expect(button("Play Alpha")).toBeEnabled();
      });

      it("says under the item why it does not play", async () => {
        answers["note-preview"] = () => Promise.reject("The device is busy");
        draw();
        await screen.findByText("Alpha");
        await play("Alpha");
        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("The device is busy");
        expect(rowOf("Alpha")).toContainElement(alert);
        // The entry inside has a button of its own, which did not fail.
        await openShelf("Alpha");
        expect(screen.getAllByRole("alert")).toEqual([alert]);
      });

      it("stops before the entry it plays is deleted", async () => {
        draw();
        await screen.findByText("Alpha");
        await play("Alpha");
        await openShelf("Alpha");
        answers["note-delete"] = () => {
          expect(previews().at(-1)).toEqual({ action: "stop" });
          notes = notes.slice(1);
        };
        fireEvent.click(button("Delete One"));
        await confirm("Delete note");
        await waitFor(() => expect(calls("note-delete")).toHaveLength(1));
        expect(previews()).toHaveLength(2);
      });

      it("is not offered by a list that can play nothing", async () => {
        draw({
          shown: {
            ...collection,
            children: { ...children, previewCommand: undefined },
          },
        });
        await screen.findByText("Alpha");
        expect(screen.queryByRole("button", { name: "Play Alpha" })).toBeNull();
      });
    });

    it("does not wait for the form lock", async () => {
      draw();
      await openShelf("Alpha");
      act(() =>
        usePluginStore.setState({ pending: { "sample-plugin": "command" } }),
      );
      await play("One");
      await act(async () => fireEvent.click(button("Stop preview")));
      expect(previews()).toHaveLength(2);
    });

    it.each([
      ["its length and a quarter second", 1000, 1250],
      ["the limit for a longer one", 900_000, 32_250],
      ["the limit for an unknown length", undefined, 32_250],
    ])("gives the button back after %s", async (_, durationMs, after) => {
      answers["note-preview"] = () => ({ playing: true, durationMs });
      draw();
      await openShelf("Alpha");
      vi.useFakeTimers();
      await play("One");
      act(() => void vi.advanceTimersByTime(after - 1));
      expect(button("Stop preview")).toBeInTheDocument();
      act(() => void vi.advanceTimersByTime(1));
      expect(button("Play One")).toBeInTheDocument();
      // It ended by itself: there is nothing to stop.
      expect(previews()).toHaveLength(1);
    });

    it("stops when the page is left, also while it is starting", async () => {
      const start = pending();
      answers["note-preview"] = ({ action }) =>
        action === "play" ? start.promise : { playing: false };
      const { unmount } = draw();
      await openShelf("Alpha");
      await play("One");
      expect(previews()).toHaveLength(1);
      vi.useFakeTimers();
      unmount();
      expect(previews()).toEqual([
        { note: ID("One"), action: "play" },
        { action: "stop" },
      ]);
      await act(async () => start.finish({ playing: true, durationMs: 1000 }));
      // The late answer starts no timer.
      expect(vi.getTimerCount()).toBe(0);
      expect(previews()).toHaveLength(2);
    });

    it("stops with its activation and ignores the late answer", async () => {
      const start = pending();
      answers["note-preview"] = ({ action }) =>
        action === "play" ? start.promise : { playing: false };
      draw();
      await openShelf("Alpha");
      await play("One");
      await act(async () =>
        usePluginStore
          .getState()
          .applySnapshot(
            sampleSnapshot({ plugins: [plugin({ activationId: "2" })] }),
          ),
      );
      expect(previews().filter((args) => args?.action === "stop")).toHaveLength(
        1,
      );
      await act(async () => start.finish({ playing: true, durationMs: 1000 }));
      await screen.findByText("One");
      expect(screen.queryByRole("button", { name: "Stop preview" })).toBeNull();
    });

    it("stops when its item is folded or deleted", async () => {
      draw();
      await openShelf("Alpha");
      await play("One");
      await act(async () => fireEvent.click(button("Alpha: Notes")));
      expect(previews()).toHaveLength(2);

      await openShelf("Alpha");
      await play("One");
      answers["note-delete"] = () => {
        // By now nothing plays.
        expect(previews().at(-1)).toEqual({ action: "stop" });
        notes = notes.slice(1);
      };
      fireEvent.click(button("Delete One"));
      await confirm("Delete note");
      await waitFor(() => expect(calls("note-delete")).toHaveLength(1));
      expect(previews()).toHaveLength(4);
    });

    it.each([
      [
        "a refusal",
        () => Promise.reject("The device is busy"),
        /device is busy/,
      ],
      ["an answer that plays nothing", () => null, /did not play/],
    ])("says under its entry when there is %s", async (_, answer, message) => {
      answers["note-preview"] = answer;
      draw();
      await openShelf("Alpha");
      await play("One");
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(message);
      expect(noteOf("One")).toContainElement(alert);
      expect(button("Play One")).toBeEnabled();
    });
  });
});
