import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import * as api from "../api/plugins";
import { resetPluginStore } from "../stores/pluginStore";
import { PluginsSettingsSection } from "../ui/PluginsSettingsSection";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "./pluginFixtures";

const dialog = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => dialog);

vi.mock("../api/plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  listPlugins: vi.fn(),
  installPluginPackage: vi.fn(),
  setPluginEnabled: vi.fn(),
  rollbackPlugin: vi.fn(),
  uninstallPlugin: vi.fn(),
  restartPlugin: vi.fn(),
  setPluginSetting: vi.fn(),
}));

function renderWith(plugins: api.PluginInfo[]) {
  vi.mocked(api.listPlugins).mockResolvedValue(
    sampleSnapshot({ plugins, chatEnabled: {} }),
  );
  return renderWithProviders(<PluginsSettingsSection />);
}

describe("PluginsSettingsSection", () => {
  beforeEach(() => {
    loadPluginStrings();
    vi.clearAllMocks();
    resetPluginStore();
  });

  it("says so when nothing is installed", async () => {
    renderWith([]);
    expect(
      await screen.findByText(/No plugins are installed/),
    ).toBeInTheDocument();
  });

  it("shows why the list could not be read and tries again", async () => {
    vi.mocked(api.listPlugins).mockRejectedValueOnce("registry is locked");
    renderWithProviders(<PluginsSettingsSection />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Flock could not read the list of plugins.",
    );
    expect(alert).toHaveTextContent("registry is locked");

    vi.mocked(api.listPlugins).mockResolvedValue(sampleSnapshot());
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Sample Plugin")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows a plugin's id, version, status and what it asks for", async () => {
    renderWith([
      samplePlugin({ permissions: ["chat.send", "network", "future.thing"] }),
    ]);

    expect(await screen.findByText("Sample Plugin")).toBeInTheDocument();
    expect(
      screen.getByText("sample-plugin · version 1.2.0"),
    ).toBeInTheDocument();
    expect(screen.getByText("On")).toBeInTheDocument();
    expect(
      screen.getByText("Send messages in chats where it is on"),
    ).toBeInTheDocument();
    expect(screen.getByText(/^Use the network/)).toBeInTheDocument();
    expect(
      screen.getByText(/^future\.thing \(a permission/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Uninstalling removes the plugin and keeps its data."),
    ).toBeInTheDocument();
  });

  it.each([
    ["disabled", "Off"],
    ["crashed", "Stopped working"],
    ["tampered", "Files changed"],
    ["incompatible", "Not compatible"],
    ["migration-failed", "Update failed"],
  ] as const)("labels a %s plugin", async (status, label) => {
    renderWith([samplePlugin({ status, statusDetail: "host detail" })]);
    expect(await screen.findByText(label)).toBeInTheDocument();
  });

  it("offers Restart only for a crashed plugin and Rollback only with an earlier version", async () => {
    renderWith([
      samplePlugin(),
      samplePlugin({
        id: "other-plugin",
        name: "Other Plugin",
        status: "crashed",
        previousVersion: "0.9.0",
      }),
    ]);
    await screen.findByText("Other Plugin");

    expect(screen.getAllByRole("button", { name: "Restart" })).toHaveLength(1);
    expect(
      screen.getAllByRole("button", { name: "Roll back to 0.9.0" }),
    ).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Uninstall" })).toHaveLength(
      2,
    );
  });

  it("installs the chosen file and shows a refusal in place", async () => {
    renderWith([]);
    await screen.findByText(/No plugins are installed/);
    dialog.open.mockResolvedValue("C:/packages/sample.zip");
    vi.mocked(api.installPluginPackage).mockRejectedValue(
      "plugin.json: missing id",
    );

    fireEvent.click(screen.getByRole("button", { name: "Install from file" }));

    const alert = await screen.findByRole("alert");
    expect(api.installPluginPackage).toHaveBeenCalledWith(
      "C:/packages/sample.zip",
    );
    expect(alert).toHaveTextContent("The plugin was not installed.");
    expect(alert).toHaveTextContent("plugin.json: missing id");
  });

  it("installs nothing when no file is chosen", async () => {
    renderWith([]);
    await screen.findByText(/No plugins are installed/);
    dialog.open.mockResolvedValue(null);

    fireEvent.click(screen.getByRole("button", { name: "Install from file" }));

    await waitFor(() => expect(dialog.open).toHaveBeenCalled());
    expect(api.installPluginPackage).not.toHaveBeenCalled();
  });

  it("keeps the switch off and says why when turning on is refused", async () => {
    renderWith([samplePlugin({ status: "tampered" })]);
    vi.mocked(api.setPluginEnabled).mockRejectedValue(
      "the package was changed after install",
    );

    const toggle = await screen.findByRole("switch", {
      name: "Turn on Sample Plugin",
    });
    fireEvent.click(toggle);

    await waitFor(() =>
      expect(
        screen.getByText("Sample Plugin was not turned on."),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByText("the package was changed after install"),
    ).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-checked", "false");
  });

  it("asks before uninstalling and says the data is kept", async () => {
    renderWith([samplePlugin()]);
    vi.mocked(api.uninstallPlugin).mockResolvedValue(undefined);

    fireEvent.click(await screen.findByRole("button", { name: "Uninstall" }));
    expect(api.uninstallPlugin).not.toHaveBeenCalled();

    const confirm = await screen.findByRole("dialog");
    expect(confirm).toHaveTextContent(
      "Its data and settings stay on this computer",
    );
    fireEvent.click(
      within(confirm).getByRole("button", { name: "Uninstall, keep data" }),
    );

    await waitFor(() =>
      expect(api.uninstallPlugin).toHaveBeenCalledWith("sample-plugin"),
    );
    await waitFor(() =>
      expect(screen.queryByText("Sample Plugin")).not.toBeInTheDocument(),
    );
  });

  it("builds the settings form from the manifest and saves through the host", async () => {
    const plugin = samplePlugin({
      contributions: {
        ...samplePlugin().contributions,
        settings: [
          { key: "auto", type: "boolean", label: "Start by itself" },
          {
            key: "speed",
            type: "number",
            label: "Speed",
            default: 1,
            min: 1,
            max: 4,
          },
        ],
      },
    });
    renderWith([plugin]);
    vi.mocked(api.setPluginSetting).mockResolvedValue({
      ...plugin,
      settingsValues: { auto: true },
    });

    const auto = await screen.findByRole("switch", { name: "Start by itself" });
    expect(auto).toHaveAttribute("aria-checked", "false");
    fireEvent.click(auto);
    expect(api.setPluginSetting).toHaveBeenCalledWith(
      "sample-plugin",
      "auto",
      true,
    );
    await waitFor(() => expect(auto).toHaveAttribute("aria-checked", "true"));

    const speed = screen.getByRole("spinbutton", { name: "Speed" });
    expect(speed).toHaveValue(1);
    fireEvent.change(speed, { target: { value: "9" } });
    fireEvent.blur(speed);
    expect(await screen.findByText("Enter 4 or less.")).toBeInTheDocument();
    expect(api.setPluginSetting).toHaveBeenCalledTimes(1);
  });
});
