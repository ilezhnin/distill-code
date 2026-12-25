import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import * as api from "../api/plugins";
import { resetPluginStore, usePluginStore } from "../stores/pluginStore";
import {
  PluginCommands,
  commandArgs,
  formatCommandResult,
} from "../ui/PluginCommands";
import { loadPluginStrings, samplePlugin } from "./pluginFixtures";

vi.mock("../api/plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  invokePluginAction: vi.fn(),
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

const plugin = (id = "sample-plugin") =>
  samplePlugin({
    id,
    contributions: {
      chatToolbarToggles: [],
      messageActions: [],
      statusPills: [],
      settings: [],
      commands: [
        { id: "list", label: "List things", description: "Lists them." },
        {
          id: "create",
          label: "Create thing",
          group: "Things",
          fields: [NAME_FIELD, COUNT_FIELD],
        },
        { id: "reset", label: "Reset", group: "Things", advanced: true },
      ],
      sidebarViews: [],
    },
  });

function row(label: string) {
  const item = screen
    .getAllByText(label)
    .map((found) => found.closest("li"))
    .find(Boolean);
  if (!item) throw new Error(`no command row for ${label}`);
  return within(item);
}

describe("PluginCommands", () => {
  beforeEach(() => {
    loadPluginStrings();
    vi.clearAllMocks();
    resetPluginStore();
  });

  it("shows nothing for a plugin that declared no command", () => {
    const { container } = renderWithProviders(
      <PluginCommands plugin={samplePlugin()} sessionId="chat-1" />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("runs a command without fields from its button alone", async () => {
    vi.mocked(api.invokePluginAction).mockResolvedValue({
      things: [{ name: "Mira" }, { name: "Sol" }],
      bound: true,
    });
    renderWithProviders(
      <PluginCommands plugin={plugin("other-plugin")} sessionId="chat-1" />,
    );
    expect(
      screen.getByText(/An action runs in the chat that is open\./),
    ).toBeInTheDocument();
    expect(screen.getByText("Lists them.")).toBeInTheDocument();
    // No box to type raw arguments into anywhere.
    const list = row("List things");
    expect(list.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("{}")).not.toBeInTheDocument();

    fireEvent.click(list.getByRole("button", { name: "List things" }));
    const answer = await list.findByLabelText("Answer of List things");
    expect(answer.textContent).toBe("Things:\n  • Mira\n  • Sol\nBound: Yes");
    expect(api.invokePluginAction).toHaveBeenCalledWith({
      pluginId: "other-plugin",
      actionId: "list",
      sessionId: "chat-1",
    });
    expect(usePluginStore.getState().pending).toEqual({});
  });

  it("builds a command's arguments from its labeled form", async () => {
    vi.mocked(api.invokePluginAction).mockResolvedValue(null);
    renderWithProviders(
      <PluginCommands plugin={plugin()} sessionId="chat-1" />,
    );
    expect(screen.getByText("Things")).toBeInTheDocument();
    const create = row("Create thing");
    const run = create.getByRole("button", { name: "Run Create thing" });

    // A required field left empty stops the run, in place.
    fireEvent.click(run);
    expect(create.getByRole("alert")).toHaveTextContent("Fill in Name.");
    expect(api.invokePluginAction).not.toHaveBeenCalled();

    fireEvent.change(create.getByLabelText("Name (required)"), {
      target: { value: "Mira" },
    });
    fireEvent.change(create.getByLabelText("Count"), {
      target: { value: "9" },
    });
    fireEvent.click(run);
    expect(create.getByRole("alert")).toHaveTextContent("Enter 5 or less.");
    fireEvent.change(create.getByLabelText("Count"), {
      target: { value: "3" },
    });
    fireEvent.click(run);
    expect(await create.findByText("Done.")).toBeInTheDocument();
    expect(api.invokePluginAction).toHaveBeenCalledWith({
      pluginId: "sample-plugin",
      actionId: "create",
      sessionId: "chat-1",
      args: { name: "Mira", count: 3 },
    });
  });

  it.each([
    null,
    "",
  ])("asks for an open chat and runs nothing without one (%j)", (sessionId) => {
    renderWithProviders(
      <PluginCommands plugin={plugin()} sessionId={sessionId} />,
    );
    expect(
      screen.getByText(/Open a chat to run these actions\./),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/An action runs in the chat that is open\./),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    for (const name of ["List things", "Run Create thing", "Reset"]) {
      const run = screen.getByRole("button", { name });
      expect(run).toBeDisabled();
      fireEvent.click(run);
    }
    expect(api.invokePluginAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps advanced commands under More actions and shows a refusal in place", async () => {
    vi.mocked(api.invokePluginAction).mockRejectedValueOnce(
      "No companion is bound to this chat",
    );
    renderWithProviders(
      <PluginCommands plugin={plugin()} sessionId="chat-1" />,
    );
    expect(screen.queryByText("Reset")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const reset = row("Reset");
    fireEvent.click(reset.getByRole("button", { name: "Reset" }));
    await waitFor(() =>
      expect(reset.getByRole("alert")).toHaveTextContent(
        "No companion is bound to this chat",
      ),
    );
    // The refusal is this row's: the card keeps no failure of its own for it.
    expect(usePluginStore.getState().failures).toEqual({});
  });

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
        { companionId: "c-1", is_bound: false, memories: [], owner: null },
        WORDS,
      ),
    ).toBe(
      "Companion id: c-1\nIs bound: No\nMemories: Nothing\nOwner: Nothing",
    );
  });
});
