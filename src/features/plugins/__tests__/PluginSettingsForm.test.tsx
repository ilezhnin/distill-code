import userEvent from "@testing-library/user-event";
import { fireEvent, screen } from "@testing-library/react";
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
import { loadPluginStrings, samplePlugin } from "./pluginFixtures";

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
