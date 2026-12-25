import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import * as api from "../api/plugins";
import { resetPluginStore, usePluginStore } from "../stores/pluginStore";
import {
  PluginCommands,
  formatCommandResult,
  parseCommandArgs,
} from "../ui/PluginCommands";
import { loadPluginStrings, samplePlugin } from "./pluginFixtures";

vi.mock("../api/plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  invokePluginAction: vi.fn(),
}));

const plugin = (id = "sample-plugin") =>
  samplePlugin({
    id,
    contributions: {
      chatToolbarToggles: [],
      messageActions: [],
      statusPills: [],
      settings: [],
      commands: [
        { id: "count", label: "Count things", description: "Counts them." },
        { id: "reset", label: "Reset" },
      ],
    },
  });

function row(label: string) {
  const item = screen.getByText(label).closest("li");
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

  it("runs a declared command with its arguments and shows the answer", async () => {
    vi.mocked(api.invokePluginAction).mockResolvedValue({ count: 3 });
    renderWithProviders(
      <PluginCommands plugin={plugin("other-plugin")} sessionId="chat-1" />,
    );
    expect(
      screen.getByText(/A command runs in the chat that is open\./),
    ).toBeInTheDocument();
    expect(screen.getByText("Counts them.")).toBeInTheDocument();

    const count = row("Count things");
    fireEvent.change(
      count.getByLabelText("Arguments for Count things, as a JSON object"),
      { target: { value: '{"of": "things"}' } },
    );
    fireEvent.click(count.getByRole("button", { name: "Run" }));

    const answer = await count.findByLabelText("Answer of Count things");
    expect(answer).toHaveTextContent('{ "count": 3 }');
    expect(api.invokePluginAction).toHaveBeenCalledWith({
      pluginId: "other-plugin",
      actionId: "count",
      sessionId: "chat-1",
      args: { of: "things" },
    });
    expect(usePluginStore.getState().pending).toEqual({});
  });

  it("refuses arguments that are no object before the host is asked", () => {
    renderWithProviders(<PluginCommands plugin={plugin()} sessionId={null} />);
    expect(
      screen.getByText(/No chat is open, so a command runs without one\./),
    ).toBeInTheDocument();
    const reset = row("Reset");
    fireEvent.change(reset.getByRole("textbox"), {
      target: { value: "[1, 2]" },
    });
    fireEvent.click(reset.getByRole("button", { name: "Run" }));
    expect(reset.getByRole("alert")).toHaveTextContent(
      "The arguments are not a JSON object.",
    );
    expect(api.invokePluginAction).not.toHaveBeenCalled();
  });

  it("shows the host's refusal in place, and an empty answer as done", async () => {
    vi.mocked(api.invokePluginAction).mockRejectedValueOnce(
      "sample-plugin is not running",
    );
    renderWithProviders(<PluginCommands plugin={plugin()} sessionId={null} />);
    const reset = row("Reset");
    fireEvent.click(reset.getByRole("button", { name: "Run" }));
    await waitFor(() =>
      expect(reset.getByRole("alert")).toHaveTextContent(
        "The command did not run. sample-plugin is not running",
      ),
    );
    expect(api.invokePluginAction).toHaveBeenCalledWith({
      pluginId: "sample-plugin",
      actionId: "reset",
      sessionId: "",
    });
    // The refusal is this row's: the card keeps no failure of its own for it.
    expect(usePluginStore.getState().failures).toEqual({});

    vi.mocked(api.invokePluginAction).mockResolvedValueOnce(null);
    fireEvent.click(reset.getByRole("button", { name: "Run" }));
    expect(
      await reset.findByText("The command ran and answered nothing."),
    ).toBeInTheDocument();
    expect(reset.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reads arguments and writes answers as JSON", () => {
    expect(parseCommandArgs("  ")).toEqual({ ok: true });
    expect(parseCommandArgs('{"a": 1}')).toEqual({ ok: true, args: { a: 1 } });
    for (const text of ["{", "null", "5", '"text"', "[]"]) {
      expect(parseCommandArgs(text), text).toEqual({ ok: false });
    }
    expect(formatCommandResult(null)).toBeNull();
    expect(formatCommandResult(undefined)).toBeNull();
    expect(formatCommandResult("plain")).toBe("plain");
    expect(formatCommandResult({ a: [1] })).toBe('{\n  "a": [\n    1\n  ]\n}');
  });
});
