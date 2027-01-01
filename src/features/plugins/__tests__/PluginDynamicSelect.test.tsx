import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import * as api from "../api/plugins";
import { resetPluginStore, usePluginStore } from "../stores/pluginStore";
import {
  PluginDynamicSelect,
  PluginDynamicSelectNotice,
} from "../ui/PluginDynamicSelect";
import { usePluginOptions } from "../ui/usePluginOptions";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "./pluginFixtures";

vi.mock("../api/plugins", async (original) => ({
  ...(await original<typeof api>()),
  invokePluginAction: vi.fn(),
  setPluginEnabled: vi.fn(),
}));
if (!HTMLElement.prototype.hasPointerCapture)
  HTMLElement.prototype.hasPointerCapture = () => false;
if (!HTMLElement.prototype.scrollIntoView)
  HTMLElement.prototype.scrollIntoView = () => {};

const invoke = vi.mocked(api.invokePluginAction);
const onChange = vi.fn();
const openManage = vi.fn();
const OPAQUE_VALUE = "5f0c-opaque-9a";
const options = [
  {
    value: "a-1",
    label: "Alpha",
    description: "3 parts",
    badge: { label: "Ready", tone: "success" },
  },
  { value: "b-2", label: "Beta", disabled: true },
  {
    value: "c-3",
    label: "Gamma",
    description: "Needs a part",
    badge: { label: "Draft", tone: "warning" },
  },
];

interface PickerProps {
  plugin: api.PluginInfo;
  value?: string;
  allowEmpty?: boolean;
  manage?: boolean;
  inForm?: boolean;
}
function Picker({ plugin, value, allowEmpty, manage, inForm }: PickerProps) {
  const choices = usePluginOptions({ plugin, optionsCommand: "choices" });
  const shared = { choices, value, allowEmpty, emptyStateText: "No parts yet" };
  const Frame = inForm ? "form" : "div";
  return (
    <Frame>
      <span id="name">Part</span>
      <PluginDynamicSelect
        {...shared}
        labelId="name"
        emptyLabel="Use the default"
        onChange={onChange}
      />
      <PluginDynamicSelectNotice
        {...shared}
        plugin={plugin}
        manage={
          manage ? { label: "Manage Parts", open: openManage } : undefined
        }
      />
    </Frame>
  );
}
const plugin = (overrides: Partial<api.PluginInfo> = {}) =>
  samplePlugin({ activationId: "1", ...overrides });
const draw = (props: Partial<PickerProps> = {}) =>
  renderWithProviders(<Picker plugin={plugin()} {...props} />);
const trigger = () => screen.getByRole("combobox", { name: "Part" });
const bump = () =>
  act(() =>
    usePluginStore.setState(({ dataRevision }) => ({
      dataRevision: {
        ...dataRevision,
        "sample-plugin": (dataRevision["sample-plugin"] ?? 0) + 1,
      },
    })),
  );
function pending() {
  let finish!: (value: unknown) => void;
  const promise = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  return { promise, finish };
}

describe("PluginDynamicSelect", () => {
  beforeEach(() => {
    loadPluginStrings();
    vi.clearAllMocks();
    resetPluginStore();
    usePluginStore
      .getState()
      .applySnapshot(sampleSnapshot({ plugins: [plugin()] }));
    invoke.mockReset().mockResolvedValue({ options });
  });

  it("lists human names with badges and descriptions, and sends the value", async () => {
    const user = userEvent.setup();
    draw({ value: "a-1" });
    await waitFor(() => expect(trigger()).toHaveTextContent("AlphaReady"));
    expect(invoke).toHaveBeenCalledExactlyOnceWith({
      pluginId: "sample-plugin",
      actionId: "choices",
      sessionId: "",
    });
    await user.click(trigger());
    const shown = await screen.findAllByRole("option");
    expect(shown.map((one) => one.textContent)).toEqual([
      "AlphaReady3 parts",
      "Beta",
      "GammaDraftNeeds a part",
    ]);
    expect(shown[1]).toHaveAttribute("aria-disabled", "true");
    expect(document.body.textContent).not.toMatch(/a-1|b-2|c-3/);
    await user.click(shown[2]);
    expect(onChange).toHaveBeenCalledExactlyOnceWith("c-3");
  });

  it("reads past the form lock of a busy plugin", async () => {
    usePluginStore.setState({ pending: { "sample-plugin": "command" } });
    draw({ value: "a-1" });
    await waitFor(() => expect(trigger()).toHaveTextContent("Alpha"));
  });

  it("mentions the wait only when it lasts", async () => {
    vi.useFakeTimers();
    try {
      const read = pending();
      invoke.mockReturnValueOnce(read.promise);
      draw();
      expect(trigger()).toBeDisabled();
      act(() => void vi.advanceTimersByTime(299));
      expect(trigger()).not.toHaveTextContent("Loading options…");
      act(() => void vi.advanceTimersByTime(1));
      expect(trigger()).toHaveTextContent("Loading options…");
      await act(async () => read.finish({ options }));
      expect(trigger()).toHaveTextContent("Choose…");
      expect(trigger()).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("never shows the raw value of a choice that is gone", async () => {
    draw({ value: OPAQUE_VALUE, manage: true });
    await waitFor(() =>
      expect(trigger()).toHaveTextContent("Unavailable selection"),
    );
    expect(
      screen.getByText(
        "The previously selected item no longer exists. Choose another.",
      ),
    ).toHaveClass("text-warning");
    expect(document.body.innerHTML).not.toContain(OPAQUE_VALUE);
    fireEvent.click(screen.getByRole("button", { name: "Manage Parts" }));
    expect(openManage).toHaveBeenCalledOnce();
  });

  it("does not call the newest choice gone before the list is read again", async () => {
    const { rerender } = draw({ value: "a-1" });
    await waitFor(() => expect(trigger()).toHaveTextContent("Alpha"));
    const read = pending();
    invoke.mockReturnValueOnce(read.promise);
    bump();
    rerender(<Picker plugin={plugin()} value="n-9" />);
    expect(trigger()).not.toHaveTextContent("Unavailable selection");
    await act(async () =>
      read.finish({ options: [...options, { value: "n-9", label: "New" }] }),
    );
    expect(trigger()).toHaveTextContent("New");
  });

  it("names an empty list and leads to where entries are made", async () => {
    invoke.mockResolvedValue({ options: [] });
    draw({ manage: true });
    await waitFor(() => expect(trigger()).toHaveTextContent("No parts yet"));
    expect(trigger()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Manage Parts" }));
    expect(openManage).toHaveBeenCalledOnce();
  });

  it("offers the empty choice as an empty value", async () => {
    const user = userEvent.setup();
    draw({ value: "a-1", allowEmpty: true, inForm: true });
    await waitFor(() => expect(trigger()).toHaveTextContent("Alpha"));
    await user.click(trigger());
    await user.click(
      await screen.findByRole("option", { name: "Use the default" }),
    );
    expect(onChange).toHaveBeenCalledExactlyOnceWith("");
  });

  it("does not take a change of the list inside a form for a choice", async () => {
    draw({ value: "a-1", inForm: true });
    await waitFor(() => expect(trigger()).toHaveTextContent("Alpha"));
    invoke.mockResolvedValue({ options: [options[2]] });
    bump();
    await waitFor(() =>
      expect(trigger()).toHaveTextContent("Unavailable selection"),
    );
    expect(onChange).not.toHaveBeenCalled();
  });

  it("warns about a chosen entry that is not ready", async () => {
    draw({ value: "c-3" });
    expect(await screen.findByText("Needs a part")).toHaveClass("text-warning");
  });

  it("says why the list was not read, and reads it again", async () => {
    invoke.mockReset().mockRejectedValueOnce("The shelf is locked");
    invoke.mockResolvedValue({ options });
    draw({ value: "a-1" });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The shelf is locked",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(trigger()).toHaveTextContent("Alpha"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reports a malformed answer in plain words", async () => {
    invoke.mockResolvedValue(["a-1"]);
    draw();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The options could not be read.");
    expect(alert).not.toHaveTextContent("payload");
  });

  it("reads again after a change, and drops an older answer", async () => {
    const first = pending();
    invoke.mockReset().mockReturnValueOnce(first.promise);
    invoke.mockResolvedValue({ options: [{ value: "a-1", label: "Renamed" }] });
    draw({ value: "a-1" });
    bump();
    await waitFor(() => expect(trigger()).toHaveTextContent("Renamed"));
    await act(async () => first.finish({ options }));
    expect(trigger()).toHaveTextContent("Renamed");
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["activation", { activationId: "2" }],
    ["version", { version: "9.0.0" }],
  ])("drops what an earlier %s answers", async (_, change) => {
    const old = pending();
    invoke.mockReset().mockReturnValueOnce(old.promise);
    invoke.mockResolvedValue({ options: [{ value: "a-1", label: "Fresh" }] });
    const { rerender } = draw({ value: "a-1" });
    rerender(<Picker plugin={plugin(change)} value="a-1" />);
    await waitFor(() => expect(trigger()).toHaveTextContent("Fresh"));
    await act(async () => old.finish({ options }));
    expect(trigger()).toHaveTextContent("Fresh");
  });

  it("asks nothing of a plugin that is off, and turns it on", async () => {
    vi.mocked(api.setPluginEnabled).mockResolvedValue(plugin());
    draw({ plugin: plugin({ status: "disabled" }), value: OPAQUE_VALUE });
    expect(trigger()).toBeDisabled();
    expect(invoke).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Turn on Sample Plugin to load choices/),
    ).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(OPAQUE_VALUE);
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Turn on" })),
    );
    expect(api.setPluginEnabled).toHaveBeenCalledWith("sample-plugin", true);
  });
});
