import userEvent from "@testing-library/user-event";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import { useDecorationState } from "@/shared/decorations/store";
import type { Provider } from "@/shared/decorations/contract";
import en from "@/shared/i18n/locales/en/plugins.json";
import es from "@/shared/i18n/locales/es/plugins.json";
import * as plugins from "../api/plugins";
import { PLUGIN_PERMISSIONS } from "../lib/pluginPermissions";
import { usePluginStore, resetPluginStore } from "../stores/pluginStore";
import { PluginDetail } from "../ui/PluginDetail";
import { PluginSettingsForm } from "../ui/PluginSettingsForm";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "./pluginFixtures";

if (!HTMLElement.prototype.hasPointerCapture)
  HTMLElement.prototype.hasPointerCapture = () => false;
if (!HTMLElement.prototype.scrollIntoView)
  HTMLElement.prototype.scrollIntoView = () => {};

vi.mock("@/shared/decorations/store", () => ({ useDecorationState: vi.fn() }));

const plugin = samplePlugin({
  permissions: ["decoration.render", "decoration.completion"],
  contributions: {
    ...samplePlugin().contributions,
    settings: [
      { type: "number", key: "minMinutes", label: "Minimum", default: 5 },
      { type: "number", key: "maxMinutes", label: "Maximum", default: 10 },
      { type: "number", key: "intensity", label: "Intensity", default: 0.5 },
      { type: "boolean", key: "soundEnabled", label: "Switch", default: false },
    ],
  },
});
const provider: Provider = {
  pluginId: plugin.id,
  contributionId: "paper",
  status: "active",
  message: null,
  currentLabel: "Blue",
  nextLabel: "Green",
  nextChangeMs: 1900000000000,
};
const setSetting = vi.fn();

function show(providers: Provider[]) {
  vi.mocked(useDecorationState).mockReturnValue({
    active: null,
    providers,
    error: null,
    sequence: "1",
  });
}
function edit(name: string, value: string) {
  const input = screen.getByRole("spinbutton", { name });
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
  return input;
}

describe("decoration settings", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    loadPluginStrings();
    resetPluginStore();
    setSetting.mockReset().mockResolvedValue({ ok: true });
    usePluginStore.setState({
      plugins: [plugin, samplePlugin({ id: "other", name: "Other Plugin" })],
      setSetting,
    });
    show([provider]);
  });
  it("localizes both enforced permissions", () => {
    for (const permission of plugin.permissions) {
      const entry = PLUGIN_PERMISSIONS[permission];
      expect(entry.enforced).toBe(true);
      for (const strings of [en, es]) {
        expect(strings).toHaveProperty(entry.titleKey, expect.any(String));
        expect(strings).toHaveProperty(entry.detailKey, expect.any(String));
      }
    }
  });
  it("names the current and next decoration and describes consent beside the switch", () => {
    renderWithProviders(<PluginSettingsForm plugin={plugin} />);
    expect(screen.getByText("Blue")).toBeInTheDocument();
    expect(screen.getByText(/Green on/)).toHaveTextContent("2030");
    const consent = screen.getByRole("switch", { name: en.decoration.sound });
    expect(consent).toHaveAccessibleDescription(en.decoration.purpose);
    expect(consent).not.toBeChecked();
  });
  it("audit_fe_21_control restarts only the selected conflicting plugin", async () => {
    const conflict = {
      ...provider,
      status: "conflict" as const,
      message: "Conflict",
    };
    show([conflict, { ...conflict, pluginId: "other" }]);
    const restart = vi
      .spyOn(plugins, "restartPlugin")
      .mockResolvedValue(plugin);
    renderWithProviders(
      <PluginDetail plugin={plugin} sessionId={null} onBack={vi.fn()} />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Sample Plugin and Other Plugin",
    );
    expect(restart).not.toHaveBeenCalled();
    const user = userEvent.setup();
    await user.click(
      screen.getByRole("button", { name: "More actions for Sample Plugin" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Restart" }));
    expect(restart).toHaveBeenCalledExactlyOnceWith(plugin.id);
  });
  it("audit_fe_21_regression runs Restart from the detail menu after a refusal", async () => {
    const user = userEvent.setup();
    const restart = vi
      .spyOn(plugins, "restartPlugin")
      .mockRejectedValue(new Error("The package is invalid."));
    renderWithProviders(
      <PluginDetail plugin={plugin} sessionId={null} onBack={vi.fn()} />,
    );
    edit("Minimum", "12");
    expect(screen.getByRole("alert")).toHaveTextContent(en.decoration.order);
    expect(screen.queryByText("The package is invalid.")).toBeNull();
    expect(restart).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "More actions for Sample Plugin" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Restart" }));
    expect(restart).toHaveBeenCalledExactlyOnceWith(plugin.id);
    const refusal = await screen.findByText("The package is invalid.");
    expect(refusal.closest('[role="alert"]')).toHaveTextContent(
      "Sample Plugin did not restart.",
    );
  });
  it("shows a host refusal", () => {
    show([
      { ...provider, status: "error", message: "The package is invalid." },
    ]);
    renderWithProviders(<PluginSettingsForm plugin={plugin} />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The package is invalid. Restart",
    );
  });
  it("shows a refusal in plugin details even without declared settings", () => {
    show([
      { ...provider, status: "error", message: "The package is invalid." },
    ]);
    renderWithProviders(
      <PluginDetail
        plugin={samplePlugin({ permissions: ["decoration.render"] })}
        sessionId={null}
        onBack={vi.fn()}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The package is invalid. Restart",
    );
  });
  it.each([
    ["Minimum", "5.5", en.decoration.minutes],
    ["Minimum", "0", en.decoration.minutes],
    ["Maximum", "121", en.decoration.minutes],
    ["Maximum", "4", en.decoration.order],
    ["Minimum", "11", en.decoration.order],
    ["Intensity", "1.1", en.decoration.unit],
  ])("refuses %s = %s before saving", (name, value, message) => {
    renderWithProviders(<PluginSettingsForm plugin={plugin} />);
    expect(edit(name, value)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(setSetting).not.toHaveBeenCalled();
  });
  it("clears the refusal when restoring the saved value without a write", () => {
    renderWithProviders(<PluginSettingsForm plugin={plugin} />);
    edit("Minimum", "12");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    edit("Minimum", "5");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(setSetting).not.toHaveBeenCalled();
  });
  it("checks proposed offline resets against the saved partner", () => {
    renderWithProviders(
      <PluginSettingsForm
        plugin={{
          ...plugin,
          status: "disabled",
          settingsValues: { minMinutes: 15, maxMinutes: 20 },
        }}
      />,
    );
    edit("Maximum", "10");
    expect(screen.getByRole("alert")).toHaveTextContent(en.decoration.order);
    expect(setSetting).not.toHaveBeenCalled();
  });
  it("leaves other plugins' fractional numbers unchanged", async () => {
    renderWithProviders(
      <PluginSettingsForm plugin={{ ...plugin, permissions: ["ui"] }} />,
    );
    edit("Minimum", "5.5");
    expect(setSetting).toHaveBeenCalledWith(plugin.id, "minMinutes", 5.5);
    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

/** Draws the form from the store, as the plugin's page does. */
function Form({ onOpenTab }: { onOpenTab?: (id: string) => void }) {
  const [current] = usePluginStore((state) => state.plugins);
  return <PluginSettingsForm plugin={current} onOpenTab={onOpenTab} />;
}
function drawForm(
  settings: plugins.PluginSettingField[],
  {
    onOpenTab,
    contributions,
    ...overrides
  }: Partial<Omit<plugins.PluginInfo, "contributions">> & {
    onOpenTab?: (id: string) => void;
    contributions?: Partial<plugins.PluginContributions>;
  } = {},
) {
  const shown = samplePlugin({
    activationId: "1",
    permissions: ["ui", "network"],
    ...overrides,
    contributions: {
      ...samplePlugin().contributions,
      ...contributions,
      settings,
    },
  });
  usePluginStore
    .getState()
    .applySnapshot(sampleSnapshot({ plugins: [shown], chatEnabled: {} }));
  renderWithProviders(<Form onOpenTab={onOpenTab} />);
  return shown;
}
/** A host that keeps what it is told, unless `refuse` says why not. */
function host(refuse: (key: string, value: unknown) => string | null) {
  return vi
    .spyOn(plugins, "setPluginSetting")
    .mockImplementation(async (_, key, value) => {
      const reason = refuse(key, value);
      if (reason) throw reason;
      const [current] = usePluginStore.getState().plugins;
      return {
        ...current,
        settingsValues: { ...current.settingsValues, [key]: value },
      };
    });
}

describe("plugin settings controls", () => {
  const realSetSetting = usePluginStore.getInitialState().setSetting;
  beforeEach(() => {
    loadPluginStrings();
    resetPluginStore();
    usePluginStore.setState({ setSetting: realSetSetting });
    show([]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("a slider", () => {
    const level: plugins.PluginSettingField = {
      key: "level",
      type: "number",
      label: "Level",
      min: 0,
      max: 1,
      step: 0.1,
      default: 0.5,
      control: "slider",
      displayFormat: "percent",
    };
    const slider = () => screen.getByRole("slider", { name: "Level" });
    const drag = (value: string) =>
      fireEvent.change(slider(), { target: { value } });

    it("tells its value while it moves and saves once at the end", async () => {
      const save = host(() => null);
      drawForm([level]);
      expect(slider()).toHaveAttribute("aria-valuetext", "50%");
      drag("0.6");
      drag("0.8");
      expect(screen.getByText("80%")).toBeInTheDocument();
      expect(save).not.toHaveBeenCalled();
      await act(async () => fireEvent.pointerUp(slider()));
      expect(save).toHaveBeenCalledExactlyOnceWith(
        "sample-plugin",
        "level",
        0.8,
      );
      expect(slider()).toHaveValue("0.8");
      expect(slider()).toBeEnabled();
    });

    it("goes back to what is kept when it is refused, and says why", async () => {
      host(() => "Too loud");
      drawForm([level], { settingsValues: { level: 0.3 } });
      drag("0.9");
      await act(async () => fireEvent.pointerUp(slider()));
      expect(slider()).toHaveValue("0.3");
      expect(screen.getByText("30%")).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("Too loud");
      expect(slider()).toHaveAttribute("aria-invalid", "true");
      expect(slider()).toHaveAccessibleDescription("Too loud");
      drag("0.4");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("saves a move made during a save after it", async () => {
      const save = host(() => null);
      let finish!: () => void;
      save.mockImplementationOnce(
        (_, key, value) =>
          new Promise((resolve) => {
            finish = () => {
              const [current] = usePluginStore.getState().plugins;
              resolve({ ...current, settingsValues: { [key]: value } });
            };
          }),
      );
      drawForm([level]);
      drag("0.6");
      fireEvent.pointerUp(slider());
      expect(slider()).toBeEnabled();
      drag("0.9");
      fireEvent.pointerUp(slider());
      expect(save).toHaveBeenCalledTimes(1);
      await act(async () => finish());
      await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
      expect(save.mock.lastCall?.[2]).toBe(0.9);
      expect(slider()).toHaveValue("0.9");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("claims no value where there is none", () => {
      drawForm([{ ...level, default: undefined }]);
      expect(slider()).toHaveAttribute("aria-valuetext", "Not set");
      expect(screen.queryByText("0%")).toBeNull();
    });

    it("stays a number field without the hint or without an end", () => {
      drawForm([
        { ...level, control: undefined },
        { ...level, key: "open", label: "Open", max: undefined },
      ]);
      expect(screen.queryByRole("slider")).toBeNull();
      expect(screen.getAllByRole("spinbutton")).toHaveLength(2);
    });
  });

  describe("a group of switches", () => {
    const switches = (
      count: number,
      group = "Left out",
    ): plugins.PluginSettingField[] =>
      Array.from({ length: count }, (_, n) => ({
        key: `s${n}`,
        type: "boolean",
        label: `Entry ${n}`,
        group,
      }));
    const header = () => screen.getByRole("button", { name: /^Left out/ });

    it("folds from eight on, and tells how many are on", () => {
      drawForm(switches(8), { settingsValues: { s1: true, s2: true } });
      expect(header()).toHaveAttribute("aria-expanded", "false");
      expect(header()).toHaveTextContent("2 on");
      expect(screen.queryByRole("switch")).toBeNull();
      fireEvent.click(header());
      expect(screen.getAllByRole("switch")).toHaveLength(8);
      expect(screen.queryByRole("searchbox")).toBeNull();
      expect(
        screen.getAllByRole("switch")[0].closest(".sm\\:grid-cols-2"),
      ).not.toBeNull();
    });

    it.each([
      ["seven", switches(7), undefined],
      ["eight that opted out", switches(8), { collapsible: false }],
      [
        "eight with one of another kind",
        [
          ...switches(7),
          {
            key: "text",
            type: "string",
            label: "Text",
            group: "Left out",
          } as const,
        ],
        undefined,
      ],
    ])("does not fold %s", (_, settings, options) => {
      drawForm(settings, {
        contributions: {
          settingsGroups: options && { "Left out": options },
        },
      });
      expect(screen.queryByRole("button", { name: /^Left out/ })).toBeNull();
      expect(screen.getAllByRole("switch").length).toBeGreaterThanOrEqual(7);
    });

    it("follows the manifest's own words for it", () => {
      drawForm(switches(2), {
        settingsValues: { s0: true },
        contributions: {
          settingsGroups: {
            "Left out": {
              collapsible: true,
              defaultOpen: true,
              summaryLabel: "skipped",
            },
          },
        },
      });
      expect(header()).toHaveAttribute("aria-expanded", "true");
      expect(header()).toHaveTextContent("1 skipped");
    });

    it("filters more than ten", () => {
      drawForm(switches(11));
      fireEvent.click(header());
      const filter = screen.getByRole("searchbox");
      fireEvent.change(filter, { target: { value: "entry 1" } });
      expect(
        screen
          .getAllByRole("switch")
          .map((one) => one.closest('[data-slot="settings-row"]')?.textContent),
      ).toEqual(["Entry 1", "Entry 10"]);
      fireEvent.change(filter, { target: { value: "zzz" } });
      expect(screen.getByText("No matching options")).toBeInTheDocument();
    });

    it("clears one by one, and then has nothing to clear", async () => {
      let running = 0;
      let most = 0;
      vi.spyOn(plugins, "setPluginSetting").mockImplementation(
        async (_, key, value) => {
          most = Math.max(most, ++running);
          await Promise.resolve();
          running--;
          const [current] = usePluginStore.getState().plugins;
          return {
            ...current,
            settingsValues: { ...current.settingsValues, [key]: value },
          };
        },
      );
      drawForm(switches(9), {
        settingsValues: { s1: true, s4: true, s7: true, s8: false },
      });
      expect(screen.queryByRole("button", { name: /^Clear all/ })).toBeNull();
      fireEvent.click(header());
      fireEvent.click(screen.getByRole("button", { name: /^Clear all/ }));
      expect(screen.getByText("Clearing…")).toBeInTheDocument();
      for (const one of screen.getAllByRole("switch")) {
        expect(one).toBeDisabled();
      }
      await waitFor(() => expect(header()).toHaveTextContent("0 on"));
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /^Clear all/ })).toBeNull(),
      );
      expect(vi.mocked(plugins.setPluginSetting).mock.calls).toEqual(
        ["s1", "s4", "s7"].map((key) => ["sample-plugin", key, false]),
      );
      expect(most).toBe(1);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("names what was not cleared, and clears the rest", async () => {
      host((key) => (key === "s1" ? "It is in use" : null));
      drawForm(switches(8), { settingsValues: { s1: true, s2: true } });
      fireEvent.click(header());
      fireEvent.click(screen.getByRole("button", { name: /^Clear all/ }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Not cleared: Entry 1. It is in use",
      );
      expect(screen.getByRole("switch", { name: "Entry 1" })).toBeChecked();
      expect(screen.getByRole("switch", { name: "Entry 2" })).not.toBeChecked();
      expect(screen.getByRole("button", { name: /^Clear all/ })).toBeEnabled();
    });
  });

  describe("a choice the plugin lists", () => {
    const style: plugins.PluginSettingField = {
      key: "style",
      type: "select",
      label: "Style",
      setupCommand: "prepare",
      default: "plain",
      options: [
        { value: "plain", label: "Plain" },
        { value: "own", label: "Your own" },
      ],
    };
    const part: plugins.PluginSettingField = {
      key: "part",
      type: "select",
      label: "Main part",
      optionsCommand: "parts",
      saveCommand: "bind",
      saveArgKey: "part",
      saveFixedArgs: { to: "main" },
      manageCollectionId: "parts-list",
      visibleWhen: { key: "style", is: ["own"] },
    };
    const contributions: Partial<plugins.PluginContributions> = {
      commands: [
        { id: "prepare", label: "Prepare" },
        { id: "parts", label: "Parts" },
        { id: "bind", label: "Bind" },
      ],
      collections: [
        {
          id: "parts-list",
          label: "Parts",
          singularLabel: "part",
          itemArg: "part",
          listCommand: "parts",
        },
      ],
    };
    const parts = [
      { value: "p-1", label: "First part" },
      { value: "p-2", label: "Second part" },
    ];
    let bound: string | null;
    let bind: () => unknown;
    const sent = (actionId: string) =>
      vi
        .mocked(plugins.invokePluginAction)
        .mock.calls.filter(([request]) => request.actionId === actionId)
        .map(([request]) => request.args);
    const pick = async (name: string, option: string) => {
      const user = userEvent.setup();
      await user.click(screen.getByRole("combobox", { name }));
      await user.click(await screen.findByRole("option", { name: option }));
    };
    const picker = (name: string) => screen.getByRole("combobox", { name });

    beforeEach(() => {
      bound = null;
      bind = () => null;
      vi.spyOn(plugins, "invokePluginAction").mockImplementation(
        async ({ actionId, args }) => {
          if (actionId === "prepare") return { state: "ready" };
          if (actionId === "parts") return { options: parts, selected: bound };
          const answer = await bind();
          bound = String(args?.part);
          return answer;
        },
      );
    });

    it("saves through its own command, never as a setting", async () => {
      const save = host(() => null);
      drawForm([{ ...part, visibleWhen: undefined }], { contributions });
      await waitFor(() =>
        expect(picker("Main part")).toHaveTextContent("Choose…"),
      );
      await pick("Main part", "Second part");
      await waitFor(() =>
        expect(picker("Main part")).toHaveTextContent("Second part"),
      );
      expect(sent("bind")).toEqual([{ to: "main", part: "p-2" }]);
      expect(save).not.toHaveBeenCalled();
      // The list is read again and tells the choice back.
      await waitFor(() => expect(sent("parts")).toHaveLength(2));
      await waitFor(() => expect(picker("Main part")).toBeEnabled());
    });

    it("keeps a choice without a command as a setting", async () => {
      const save = host(() => null);
      drawForm(
        [
          {
            key: "part",
            type: "select",
            label: "Main part",
            optionsCommand: "parts",
          },
        ],
        { contributions },
      );
      await waitFor(() => expect(picker("Main part")).toBeEnabled());
      await pick("Main part", "First part");
      await waitFor(() =>
        expect(save).toHaveBeenCalledExactlyOnceWith(
          "sample-plugin",
          "part",
          "p-1",
        ),
      );
      expect(picker("Main part")).toHaveTextContent("First part");
    });

    it("goes back when it is refused", async () => {
      bound = "p-1";
      bind = () => Promise.reject("Second part is broken");
      drawForm([{ ...part, visibleWhen: undefined }], { contributions });
      await waitFor(() =>
        expect(picker("Main part")).toHaveTextContent("First part"),
      );
      await pick("Main part", "Second part");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Second part is broken",
      );
      expect(picker("Main part")).toHaveTextContent("First part");
    });

    it("leads to the tab where its entries are made", async () => {
      const onOpenTab = vi.fn();
      drawForm([{ ...part, visibleWhen: undefined }], {
        contributions,
        onOpenTab,
      });
      fireEvent.click(
        await screen.findByRole("button", { name: "Manage Parts" }),
      );
      expect(onOpenTab).toHaveBeenCalledExactlyOnceWith("parts-list");
    });

    it("shows what a refused choice needs, and finishes it once it is there", async () => {
      const save = host((key, value) =>
        key === "style" && value === "own" && bound === null
          ? "Choose a main part first."
          : null,
      );
      drawForm([style, part], { contributions });
      expect(screen.queryByText("Main part")).toBeNull();
      await pick("Style", "Your own");
      // The refusal is the plugin's own, and the way out is on screen.
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Choose a main part first.",
      );
      expect(picker("Style")).toHaveTextContent("Your own");
      await waitFor(() => expect(picker("Main part")).toBeEnabled());
      expect(
        usePluginStore.getState().plugins[0].settingsValues.style,
      ).toBeUndefined();

      await pick("Main part", "First part");
      await waitFor(() =>
        expect(usePluginStore.getState().plugins[0].settingsValues).toEqual({
          style: "own",
        }),
      );
      expect(save).toHaveBeenCalledTimes(2);
      expect(sent("prepare").at(-1)).toMatchObject({
        op: "status",
        key: "style",
        value: "own",
      });
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
      expect(picker("Main part")).toHaveTextContent("First part");
    });

    it("checks nothing again after a refused save", async () => {
      host(() => "Choose a main part first.");
      bind = () => Promise.reject("No");
      drawForm([style, part], { contributions });
      await pick("Style", "Your own");
      await waitFor(() => expect(picker("Main part")).toBeEnabled());
      const before = sent("prepare").length;
      await pick("Main part", "First part");
      expect(await screen.findByText("No")).toBeInTheDocument();
      expect(sent("prepare")).toHaveLength(before);
    });

    it("holds a dependent setup back while its parent is being prepared", async () => {
      vi.mocked(plugins.invokePluginAction).mockImplementation(
        async ({ args }) =>
          args?.value === "own"
            ? { state: "failed", reason: "network" }
            : { state: "ready" },
      );
      drawForm(
        [
          style,
          {
            ...style,
            key: "shade",
            label: "Shade",
            default: "light",
            options: [
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ],
            visibleWhen: { key: "style", is: ["own"] },
          },
        ],
        { contributions },
      );
      await pick("Style", "Your own");
      expect(
        await screen.findByText("Finish setting up Style first."),
      ).toBeInTheDocument();
      expect(picker("Shade")).toBeDisabled();
    });

    it("draws a bar only for a known percentage", async () => {
      const run = { state: "preparing", stage: "installing", token: "r" };
      vi.mocked(plugins.invokePluginAction)
        .mockResolvedValueOnce(run)
        .mockResolvedValue({ ...run, percent: 40 });
      drawForm([style], { contributions });
      expect(
        await screen.findByText(/Installing components/),
      ).toBeInTheDocument();
      expect(screen.queryByRole("progressbar")).toBeNull();
      const bar = await screen.findByRole("progressbar", {}, { timeout: 2500 });
      expect(
        within(bar.parentElement as HTMLElement).getByText(/40%/),
      ).toBeInTheDocument();
    });

    it("leaves a choice without a kept one when its setup is given up", async () => {
      vi.mocked(plugins.invokePluginAction).mockResolvedValue({
        state: "installed",
        token: "offer",
        terms: "For personal use only",
        requirements: "4 GB RAM",
        downloadBytes: 1_250_000_000,
      });
      drawForm([{ ...style, default: undefined }], { contributions });
      expect(plugins.invokePluginAction).not.toHaveBeenCalled();
      await pick("Style", "Your own");
      const dialog = await screen.findByRole("dialog", {
        name: "Set up Your own",
      });
      expect(dialog).toHaveTextContent("About 1.25 GB.");
      fireEvent.click(within(dialog).getByRole("button", { name: "Not now" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(picker("Style")).not.toHaveTextContent("Your own");
      expect(screen.queryByRole("button", { name: "Set up…" })).toBeNull();
      expect(sent("prepare")).toHaveLength(1);
    });

    it("omits the entries of a list that came without them", () => {
      const { options: _dropped, ...bare } = style;
      drawForm([
        {
          ...bare,
          setupCommand: undefined,
        } as unknown as plugins.PluginSettingField,
      ]);
      expect(picker("Style")).toBeInTheDocument();
    });
  });

  describe("a choice that can be tried out", () => {
    const shade: plugins.PluginSettingField = {
      key: "shade",
      type: "select",
      label: "Shade",
      default: "light",
      previewCommand: "try",
      previewArg: "shade",
      options: [
        { value: "light", label: "Light", playable: true },
        { value: "dark", label: "Dark", playable: true },
        { value: "own", label: "Your own" },
      ],
    };
    const part: plugins.PluginSettingField = {
      key: "part",
      type: "select",
      label: "Main part",
      optionsCommand: "parts",
      previewCommand: "try",
      previewArg: "part",
    };
    const contributions: Partial<plugins.PluginContributions> = {
      commands: [
        { id: "parts", label: "Parts" },
        { id: "try", label: "Try" },
      ],
    };
    let answer: (args: Record<string, unknown>) => unknown;
    const tries = () =>
      vi
        .mocked(plugins.invokePluginAction)
        .mock.calls.filter(([request]) => request.actionId === "try")
        .map(([request]) => request.args);
    const button = (name: string) => screen.getByRole("button", { name });
    const press = async (name: string) =>
      act(async () => fireEvent.click(button(name)));
    const pick = async (name: string, option: string) => {
      const user = userEvent.setup();
      await user.click(screen.getByRole("combobox", { name }));
      await user.click(await screen.findByRole("option", { name: option }));
    };
    const rowOf = (name: string) =>
      screen
        .getByRole("combobox", { name })
        .closest<HTMLElement>("[data-slot=settings-row]") ?? document.body;

    beforeEach(() => {
      answer = ({ action }) => ({
        playing: action === "play",
        durationMs: 1000,
      });
      vi.spyOn(plugins, "invokePluginAction").mockImplementation(
        async ({ actionId, args }) =>
          actionId === "parts"
            ? {
                options: [
                  { value: "p-1", label: "First part", playable: true },
                  { value: "p-2", label: "Second part" },
                ],
              }
            : answer(args ?? {}),
      );
    });

    it("plays what its picker shows, and stops it", async () => {
      drawForm([shade], { contributions });
      expect(rowOf("Shade")).toContainElement(button("Play Light"));
      expect(button("Play Light")).toHaveTextContent("Play");
      await press("Play Light");
      expect(plugins.invokePluginAction).toHaveBeenCalledExactlyOnceWith({
        pluginId: "sample-plugin",
        actionId: "try",
        sessionId: "",
        args: { shade: "light", action: "play" },
      });
      expect(button("Stop preview")).toHaveTextContent("Stop");
      await press("Stop preview");
      expect(tries().at(-1)).toEqual({ action: "stop" });
      expect(button("Play Light")).toBeEnabled();
    });

    it("is offered only for a choice that says it can be played", async () => {
      host(() => null);
      // A field that names no argument could not say what to play.
      const half = {
        ...shade,
        key: "old",
        label: "Old",
        previewArg: undefined,
      };
      drawForm([shade, half], {
        contributions,
        settingsValues: { shade: "own" },
      });
      expect(screen.queryByRole("button", { name: /^Play/ })).toBeNull();
      await pick("Shade", "Dark");
      expect(
        await screen.findByRole("button", { name: "Play Dark" }),
      ).toBeEnabled();
    });

    it("plays a choice that the plugin lists", async () => {
      drawForm([part], { contributions, settingsValues: { part: "p-1" } });
      expect(
        await screen.findByRole("button", { name: "Play First part" }),
      ).toBeEnabled();
      await press("Play First part");
      expect(tries()).toEqual([{ part: "p-1", action: "play" }]);
    });

    it("has no button for a listed choice that cannot be played", async () => {
      drawForm([part], { contributions, settingsValues: { part: "p-2" } });
      await waitFor(() =>
        expect(
          screen.getByRole("combobox", { name: "Main part" }),
        ).toHaveTextContent("Second part"),
      );
      expect(screen.queryByRole("button", { name: /^Play/ })).toBeNull();
    });

    it("ends with the choice it was for", async () => {
      host(() => null);
      drawForm([shade], { contributions });
      await press("Play Light");
      await pick("Shade", "Dark");
      await waitFor(() => expect(button("Play Dark")).toBeEnabled());
      expect(tries()).toEqual([
        { shade: "light", action: "play" },
        { action: "stop" },
      ]);
      await press("Play Dark");
      await pick("Shade", "Your own");
      await waitFor(() => expect(tries()).toHaveLength(4));
      expect(tries().at(-1)).toEqual({ action: "stop" });
      expect(screen.queryByRole("button", { name: /^(Play|Stop)/ })).toBeNull();
    });

    it("plays one at a time on the whole page", async () => {
      drawForm([shade, part], {
        contributions,
        settingsValues: { part: "p-1" },
      });
      await screen.findByRole("button", { name: "Play First part" });
      await press("Play Light");
      await press("Play First part");
      expect(tries()).toEqual([
        { shade: "light", action: "play" },
        { action: "stop" },
        { part: "p-1", action: "play" },
      ]);
      expect(rowOf("Main part")).toContainElement(button("Stop preview"));
    });

    it("says in its row why it does not play", async () => {
      answer = () => Promise.reject("Set something up first.");
      host(() => null);
      drawForm([shade], { contributions });
      await press("Play Light");
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Set something up first.");
      expect(rowOf("Shade")).toContainElement(alert);
      expect(button("Play Light")).toBeEnabled();
      // The next choice has not failed.
      await pick("Shade", "Dark");
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    });

    it("is not offered while the plugin is off", () => {
      drawForm([shade], { contributions, status: "disabled" });
      expect(screen.queryByRole("button", { name: /^Play/ })).toBeNull();
    });
  });
});
