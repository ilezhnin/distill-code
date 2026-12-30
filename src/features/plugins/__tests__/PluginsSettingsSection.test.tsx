import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import * as api from "../api/plugins";
import { resetPluginStore, usePluginStore } from "../stores/pluginStore";
import { PluginSidebarVisibilityMenu } from "../ui/PluginSidebarVisibilityDialog";
import { PluginsSettingsSection } from "../ui/PluginsSettingsSection";
import {
  loadPluginStrings,
  samplePlugin,
  sampleSnapshot,
} from "./pluginFixtures";

const dialog = vi.hoisted(() => ({ open: vi.fn() }));
/** What the page told the drop target. Its own tests cover the rest of it. */
const drop = vi.hoisted(() => ({
  isOver: false,
  options: null as null | {
    onDropPaths: (paths: string[]) => void;
    onDropFiles: (files: File[]) => void;
  },
}));
vi.mock("@/features/chat/hooks/useAttachmentDropTarget", () => ({
  useAttachmentDropTarget: (options: NonNullable<typeof drop.options>) => {
    drop.options = options;
    return { isAttachmentDragOver: drop.isOver };
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => dialog);

vi.mock("../api/plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  listPlugins: vi.fn(),
  installPluginPackage: vi.fn(),
  setPluginEnabled: vi.fn(),
  rollbackPlugin: vi.fn(),
  unlockSidebarVisibility: vi.fn(),
  updateSidebarVisibility: vi.fn(),
  uninstallPlugin: vi.fn(),
  restartPlugin: vi.fn(),
  setPluginSetting: vi.fn(),
}));

// Radix Select asks for what jsdom does not have.
if (!HTMLElement.prototype.hasPointerCapture) {
  HTMLElement.prototype.hasPointerCapture = () => false;
}
if (!HTMLElement.prototype.scrollIntoView) {
  HTMLElement.prototype.scrollIntoView = () => {};
}

function renderWith(plugins: api.PluginInfo[]) {
  vi.mocked(api.listPlugins).mockResolvedValue(
    sampleSnapshot({ plugins, chatEnabled: {} }),
  );
  return renderWithProviders(<PluginsSettingsSection />);
}

/** Opens a plugin's page from the list. */
async function openDetail(name = "Sample Plugin") {
  fireEvent.click(
    await screen.findByRole("button", { name: `Configure ${name}` }),
  );
}

/** Chooses an entry of the menu behind the three dots. */
async function choose(entry: string, name = "Sample Plugin") {
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: `More actions for ${name}` }),
  );
  await user.click(await screen.findByRole("menuitem", { name: entry }));
}

const withSettings = (overrides: Partial<api.PluginInfo> = {}) =>
  samplePlugin({
    description: "Does a thing.",
    contributions: {
      ...samplePlugin().contributions,
      settings: [
        { key: "auto", type: "boolean", label: "Start by itself" },
        {
          key: "engine",
          type: "select",
          label: "Engine",
          group: "Engines",
          default: "nano",
          options: [
            { value: "nano", label: "Nano" },
            { value: "large", label: "Large" },
          ],
        },
        {
          key: "speed",
          type: "number",
          label: "Speed",
          group: "Engines",
          default: 1,
          min: 1,
          max: 4,
          visibleWhen: { key: "engine", is: ["nano"] },
        },
        {
          key: "host",
          type: "string",
          label: "Address",
          group: "Remote",
          visibleWhen: { key: "engine", is: ["large"] },
        },
      ],
      commands: [{ id: "list", label: "List things" }],
    },
    ...overrides,
  });

describe("PluginsSettingsSection", () => {
  beforeEach(() => {
    loadPluginStrings();
    vi.clearAllMocks();
    resetPluginStore();
    drop.isOver = false;
  });

  describe("sidebar privacy", () => {
    async function openPrivacy(locked: boolean) {
      usePluginStore.setState({
        sidebarVisibility: {
          "sample-plugin/shelf": {
            hiddenIds: ["x"],
            hasPin: true,
            revealed: !locked,
          },
        },
      });
      renderWithProviders(
        <PluginSidebarVisibilityMenu
          pluginId="sample-plugin"
          viewId="shelf"
          items={[]}
          onFailure={vi.fn()}
        />,
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: "More options" }));
      await user.click(
        await screen.findByRole("menuitem", { name: "Hide / Show…" }),
      );
      return screen.findByRole("dialog");
    }

    it("audit_l_3_regression rejects a short replacement PIN and reports the host cooldown without echoing the PIN", async () => {
      const dialog = await openPrivacy(false);
      expect(dialog).toHaveTextContent("It does not encrypt chats");
      const save = screen.getByRole("button", { name: "Save & hide" });
      const setPin = (value: string) => {
        for (const label of ["Change PIN (optional)", "Confirm PIN"])
          fireEvent.change(screen.getByLabelText(label), { target: { value } });
      };
      setPin("12345");
      fireEvent.click(save);
      expect(await screen.findByRole("alert")).toHaveTextContent("6 to 32");
      expect(api.updateSidebarVisibility).not.toHaveBeenCalled();
      vi.mocked(api.updateSidebarVisibility).mockRejectedValueOnce(
        "Retry in 30 seconds",
      );
      setPin("123456");
      fireEvent.click(save);
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Retry in 30 seconds");
      expect(alert).not.toHaveTextContent("123456");
      expect(api.updateSidebarVisibility).toHaveBeenCalledExactlyOnceWith(
        "sample-plugin",
        "shelf",
        ["x"],
        { set: "123456" },
        false,
      );
    });

    it("audit_l_3_control lets the host verify a legacy PIN and retry after a refusal", async () => {
      await openPrivacy(true);
      vi.mocked(api.unlockSidebarVisibility)
        .mockRejectedValueOnce("Retry in 2 seconds")
        .mockResolvedValueOnce(undefined);
      const input = screen.getByLabelText("PIN");
      const show = screen.getByRole("button", { name: "Show hidden" });
      fireEvent.change(input, { target: { value: "0000" } });
      fireEvent.click(show);
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Retry in 2 seconds");
      expect(alert).not.toHaveTextContent("0000");
      fireEvent.change(input, { target: { value: "1234" } });
      fireEvent.click(show);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(api.unlockSidebarVisibility).toHaveBeenLastCalledWith(
        "sample-plugin",
        "shelf",
        "1234",
      );
      expect(api.updateSidebarVisibility).not.toHaveBeenCalled();
    });
  });

  describe("the list", () => {
    it("audit_native_15_regression keeps working plugins visible beside an unreadable record", async () => {
      vi.mocked(api.listPlugins).mockResolvedValueOnce(
        sampleSnapshot({
          registryErrors: [
            {
              pluginId: "broken",
              code: "registry_unavailable",
              retryable: true,
            },
          ],
        }),
      );
      vi.mocked(api.restartPlugin).mockResolvedValueOnce(
        samplePlugin({ id: "broken", name: "Repaired" }),
      );
      renderWith([
        samplePlugin(),
        samplePlugin({ id: "broken", name: "Repaired" }),
      ]);
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("broken");
      expect(
        screen.getByRole("button", { name: "Configure Sample Plugin" }),
      ).toBeVisible();
      fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
      await waitFor(() =>
        expect(api.restartPlugin).toHaveBeenCalledExactlyOnceWith("broken"),
      );
      expect(
        await screen.findByRole("button", { name: "Configure Repaired" }),
      ).toBeVisible();
      await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
      expect(api.listPlugins).toHaveBeenCalledTimes(2);
    });

    it("says so when nothing is installed", async () => {
      renderWith([]);
      expect(await screen.findByText("No plugins yet")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Install from file" }),
      ).toBeInTheDocument();
    });

    it("audit_native_15_control shows why the list could not be read and tries again", async () => {
      vi.mocked(api.listPlugins).mockRejectedValueOnce("registry is locked");
      renderWithProviders(<PluginsSettingsSection />);

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(
        "Flock could not read the list of plugins.",
      );
      expect(alert).toHaveTextContent("registry is locked");

      vi.mocked(api.listPlugins).mockResolvedValue(
        sampleSnapshot({
          plugins: [
            samplePlugin(),
            samplePlugin({ id: "other", name: "Other" }),
          ],
        }),
      );
      fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));

      expect(await screen.findByText("Sample Plugin")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Configure Other" }),
      ).toBeVisible();
      expect(api.restartPlugin).not.toHaveBeenCalled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("names each plugin in a row, and nothing of what it can do", async () => {
      renderWith([withSettings()]);
      const row = await screen.findByRole("button", {
        name: "Configure Sample Plugin",
      });
      expect(row).toHaveTextContent("Sample Plugin1.2.0Does a thing.");
      for (const text of [
        "Start by itself",
        "List things",
        "Sending messages",
        "On",
      ]) {
        expect(screen.queryByText(text)).not.toBeInTheDocument();
      }
      // The row and the switch stand side by side, and are all there is.
      const toggle = screen.getByRole("switch", {
        name: "Turn off Sample Plugin",
      });
      expect(row).not.toContainElement(toggle);
      const item = row.closest("li") as HTMLElement;
      expect(
        item.querySelectorAll("button, a, input, [role=button], [tabindex]"),
      ).toHaveLength(2);
      expect(row.querySelector(".lucide-chevron-right")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
    });

    it.each([
      ["crashed", "Stopped working"],
      ["tampered", "Files changed"],
      ["incompatible", "Not compatible"],
      ["migration-failed", "Update failed"],
    ] as const)("marks a %s plugin", async (status, label) => {
      renderWith([samplePlugin({ status, statusDetail: "host detail" })]);
      expect(await screen.findByText(label)).toBeInTheDocument();
      expect(screen.queryByText("host detail")).not.toBeInTheDocument();
    });

    it("puts first what needs attention, then what is on", async () => {
      renderWith(
        (
          [
            ["Birch", "disabled"],
            ["Cedar", "enabled"],
            ["Alder", "enabled"],
            ["Yew", "crashed"],
            ["Ash", "disabled"],
          ] as const
        ).map(([name, status]) => samplePlugin({ id: name, name, status })),
      );
      await screen.findByText("Yew");
      const rows = screen.getAllByRole("button", { name: /^Configure / });
      expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual(
        ["Yew", "Alder", "Cedar", "Ash", "Birch"].map(
          (name) => `Configure ${name}`,
        ),
      );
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

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Sample Plugin was not turned on.");
      expect(alert).toHaveTextContent("the package was changed after install");
      expect(toggle).toHaveAttribute("aria-checked", "false");
      fireEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  describe("installing", () => {
    it("asks for a package, and opens the plugin it was", async () => {
      renderWith([]);
      await screen.findByText("No plugins yet");
      dialog.open.mockResolvedValue("C:/packages/sample.flockplugin");
      vi.mocked(api.installPluginPackage).mockRejectedValueOnce(
        "plugin.json: missing id",
      );
      const install = () =>
        fireEvent.click(
          screen.getByRole("button", { name: "Install from file" }),
        );
      install();

      const alert = await screen.findByRole("alert");
      expect(dialog.open).toHaveBeenCalledWith(
        expect.objectContaining({
          filters: [{ name: "Flock plugin", extensions: ["flockplugin"] }],
        }),
      );
      expect(api.installPluginPackage).toHaveBeenCalledWith(
        "C:/packages/sample.flockplugin",
      );
      expect(alert).toHaveTextContent("The plugin was not installed.");
      expect(alert).toHaveTextContent("plugin.json: missing id");

      vi.mocked(api.installPluginPackage).mockResolvedValueOnce(samplePlugin());
      install();
      expect(
        await screen.findByRole("button", { name: "Back to plugins" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("installs nothing when no file is chosen", async () => {
      renderWith([]);
      await screen.findByText("No plugins yet");
      dialog.open.mockResolvedValue(null);
      fireEvent.click(
        screen.getByRole("button", { name: "Install from file" }),
      );
      await waitFor(() => expect(dialog.open).toHaveBeenCalled());
      expect(api.installPluginPackage).not.toHaveBeenCalled();
    });

    it("takes one dropped package and refuses anything else", async () => {
      renderWith([samplePlugin()]);
      await screen.findByText("Sample Plugin");
      const refusal = "Drop one .flockplugin file.";
      for (const paths of [
        ["C:/a.flockplugin", "C:/b.flockplugin"],
        ["C:/a.zip"],
        ["C:/flockplugin"],
      ]) {
        act(() => drop.options?.onDropPaths(paths));
        expect(screen.getByRole("alert")).toHaveTextContent(refusal);
        fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      }
      act(() => drop.options?.onDropFiles([new File([], "a.flockplugin")]));
      expect(screen.getByRole("alert")).toHaveTextContent(refusal);
      expect(api.installPluginPackage).not.toHaveBeenCalled();

      vi.mocked(api.installPluginPackage).mockResolvedValue(
        samplePlugin({ id: "new-plugin", name: "New Plugin" }),
      );
      await act(async () => drop.options?.onDropPaths(["C:/New.FlockPlugin"]));
      expect(api.installPluginPackage).toHaveBeenCalledExactlyOnceWith(
        "C:/New.FlockPlugin",
      );
      expect(
        screen.getByRole("heading", { name: "New Plugin" }),
      ).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("says where to drop while a file is over the page", async () => {
      drop.isOver = true;
      renderWith([samplePlugin()]);
      expect(await screen.findByText("Drop to install")).toBeInTheDocument();
    });
  });

  describe("one plugin", () => {
    it("opens from its row, and gives the focus back to it", async () => {
      renderWith([withSettings(), samplePlugin({ id: "b", name: "Other" })]);
      await openDetail();
      const back = screen.getByRole("button", { name: "Back to plugins" });
      expect(back).toHaveFocus();
      expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
        "Settings",
        "Actions",
        "Permissions & info",
      ]);
      fireEvent.click(back);
      expect(
        screen.getByRole("button", { name: "Configure Sample Plugin" }),
      ).toHaveFocus();
    });

    it("shows permissions by who sees to them, without a lone tab", async () => {
      renderWith([
        samplePlugin({
          permissions: ["chat.send", "network", "future.thing"],
          previousVersion: "1.1.0",
        }),
      ]);
      await openDetail();
      expect(screen.queryByRole("tab")).not.toBeInTheDocument();
      const section = (title: string) =>
        within(
          screen
            .getByRole("heading", { name: title })
            .closest("section") as HTMLElement,
        );
      const enforced = section("Allowed by you, enforced by Flock");
      expect(enforced.getByText("Sending messages")).toBeInTheDocument();
      expect(enforced.queryByText("Network")).not.toBeInTheDocument();
      const stated = section("Stated by the author, not checked by Flock");
      expect(stated.getByText("Network")).toBeInTheDocument();
      expect(
        stated.getByText(/^future\.thing \(a permission/),
      ).toBeInTheDocument();
      const about = section("About");
      for (const fact of ["sample-plugin", "1.2.0", "1.1.0"]) {
        expect(about.getByText(fact)).toBeInTheDocument();
      }
    });

    it("restarts a crashed plugin from its alert", async () => {
      renderWith([samplePlugin({ status: "crashed", statusDetail: "exit 3" })]);
      vi.mocked(api.restartPlugin).mockResolvedValue(samplePlugin());
      await openDetail();
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("exit 3");
      fireEvent.click(within(alert).getByRole("button", { name: "Restart" }));
      expect(api.restartPlugin).toHaveBeenCalledWith("sample-plugin");
      await waitFor(() =>
        expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
      );
    });

    it("asks before a rollback and before uninstalling", async () => {
      const plugin = samplePlugin({ previousVersion: "0.9.0" });
      renderWith([plugin]);
      vi.mocked(api.rollbackPlugin).mockResolvedValue({
        ...plugin,
        version: "0.9.0",
        previousVersion: undefined,
      });
      vi.mocked(api.uninstallPlugin).mockResolvedValue(undefined);
      await openDetail();

      await choose("Roll back to 0.9.0");
      expect(api.rollbackPlugin).not.toHaveBeenCalled();
      const asked = await screen.findByRole("dialog");
      expect(asked).toHaveTextContent("Data saved since the upgrade");
      fireEvent.click(within(asked).getByRole("button", { name: "Roll back" }));
      expect(api.rollbackPlugin).toHaveBeenCalledWith("sample-plugin");
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );

      await choose("Uninstall");
      expect(api.uninstallPlugin).not.toHaveBeenCalled();
      const confirm = await screen.findByRole("dialog");
      expect(confirm).toHaveTextContent(
        "Its data and settings stay on this computer",
      );
      fireEvent.click(
        within(confirm).getByRole("button", { name: "Uninstall, keep data" }),
      );
      expect(api.uninstallPlugin).toHaveBeenCalledWith("sample-plugin");
      // It is gone, so the list is shown again.
      expect(await screen.findByText("No plugins yet")).toBeInTheDocument();
    });

    it("saves a setting through the host, under its heading", async () => {
      const plugin = withSettings();
      renderWith([plugin]);
      vi.mocked(api.setPluginSetting).mockResolvedValue({
        ...plugin,
        settingsValues: { auto: true },
      });
      await openDetail();

      const auto = screen.getByRole("switch", { name: "Start by itself" });
      expect(auto).toHaveAttribute("aria-checked", "false");
      fireEvent.click(auto);
      expect(api.setPluginSetting).toHaveBeenCalledWith(
        "sample-plugin",
        "auto",
        true,
      );
      await waitFor(() => expect(auto).toHaveAttribute("aria-checked", "true"));

      const engines = screen
        .getByRole("heading", { name: "Engines" })
        .closest("section") as HTMLElement;
      const speed = within(engines).getByRole("spinbutton", { name: "Speed" });
      expect(speed).toHaveValue(1);
      fireEvent.change(speed, { target: { value: "9" } });
      fireEvent.blur(speed);
      expect(await screen.findByText("Enter 4 or less.")).toBeInTheDocument();
      expect(api.setPluginSetting).toHaveBeenCalledTimes(1);
    });

    describe("a setting that is refused", () => {
      const reason = "The large engine is not installed.";
      const row = (control: HTMLElement) =>
        control.closest('[data-slot="settings-row"]') as HTMLElement;

      it("says why under its field, which shows what is kept", async () => {
        renderWith([withSettings()]);
        vi.mocked(api.setPluginSetting).mockRejectedValue(reason);
        await openDetail();

        const auto = screen.getByRole("switch", { name: "Start by itself" });
        fireEvent.click(auto);

        // The only one on the page: no banner repeats it.
        const said = await screen.findByRole("alert");
        expect(said).toHaveTextContent(reason);
        expect(row(auto)).toContainElement(said);
        expect(auto).toHaveAccessibleDescription(reason);
        expect(auto).toHaveAttribute("aria-checked", "false");
        expect(auto).toBeEnabled();
        const speed = screen.getByRole("spinbutton", { name: "Speed" });
        expect(speed).not.toHaveAccessibleDescription();
        expect(usePluginStore.getState().failures).toEqual({});
      });

      it("leaves a list on the entry that is kept", async () => {
        const user = userEvent.setup();
        renderWith([withSettings({ settingsValues: { engine: "nano" } })]);
        vi.mocked(api.setPluginSetting).mockRejectedValue(reason);
        await openDetail();

        const engine = screen.getByRole("combobox", { name: "Engine" });
        await user.click(engine);
        await user.click(await screen.findByRole("option", { name: "Large" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(reason);
        expect(api.setPluginSetting).toHaveBeenCalledWith(
          "sample-plugin",
          "engine",
          "large",
        );
        expect(engine).toHaveTextContent("Nano");
        expect(engine).toHaveAccessibleDescription(reason);
      });

      it("keeps what was typed until the next try", async () => {
        const values = { engine: "large", host: "box:1" };
        const plugin = withSettings({ settingsValues: values });
        renderWith([plugin]);
        vi.mocked(api.setPluginSetting).mockRejectedValueOnce(reason);
        await openDetail();

        const host = screen.getByRole("textbox", { name: "Address" });
        const type = (value: string) => {
          fireEvent.change(host, { target: { value } });
          fireEvent.blur(host);
        };
        type("box:2");
        expect(await screen.findByRole("alert")).toHaveTextContent(reason);
        expect(host).toHaveValue("box:2");
        expect(host).toBeInvalid();
        expect(host).toHaveAccessibleDescription(reason);

        vi.mocked(api.setPluginSetting).mockResolvedValueOnce({
          ...plugin,
          settingsValues: { ...values, host: "box:3" },
        });
        type("box:3");
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        await waitFor(() => expect(host).toBeEnabled());
        expect(host).toHaveValue("box:3");
        expect(host).toBeValid();
      });

      it("asks a plugin that is off, and says so when no reason came", async () => {
        renderWith([withSettings({ status: "disabled" })]);
        vi.mocked(api.setPluginSetting).mockRejectedValue("");
        await openDetail();

        const auto = screen.getByRole("switch", { name: "Start by itself" });
        expect(auto).toBeEnabled();
        fireEvent.click(auto);

        expect(await screen.findByRole("alert")).toHaveTextContent(
          "The setting of Sample Plugin was not saved.",
        );
      });

      it("mentions a check only when it takes a while", async () => {
        renderWith([withSettings()]);
        let refuse: (reason: string) => void = () => {};
        vi.mocked(api.setPluginSetting).mockReturnValue(
          new Promise((_, reject) => {
            refuse = reject;
          }),
        );
        await openDetail();
        const auto = screen.getByRole("switch", { name: "Start by itself" });
        const checking =
          "Sample Plugin is checking this. It takes 5 seconds at most.";

        vi.useFakeTimers();
        try {
          fireEvent.click(auto);
          act(() => void vi.advanceTimersByTime(299));
          expect(screen.queryByText(checking)).not.toBeInTheDocument();
          act(() => void vi.advanceTimersByTime(1));
          expect(within(row(auto)).getByRole("status")).toHaveTextContent(
            checking,
          );
          expect(auto).toHaveAccessibleDescription(checking);

          await act(async () => refuse(reason));
          expect(screen.queryByText(checking)).not.toBeInTheDocument();
          expect(auto).toHaveAccessibleDescription(reason);
        } finally {
          vi.useRealTimers();
        }
      });
    });

    it("hides what does not apply and keeps its value", async () => {
      const values = { engine: "nano", speed: 3, host: "box:1" };
      renderWith([withSettings({ settingsValues: values })]);
      await openDetail();
      expect(screen.getByRole("spinbutton", { name: "Speed" })).toHaveValue(3);
      // All of "Remote" is hidden, so its heading is as well.
      expect(screen.queryByText("Remote")).not.toBeInTheDocument();

      const show = (engine: string) =>
        act(() =>
          usePluginStore.getState().applySnapshot(
            sampleSnapshot({
              plugins: [
                withSettings({ settingsValues: { ...values, engine } }),
              ],
            }),
          ),
        );
      show("large");
      expect(screen.queryByText("Speed")).not.toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue(
        "box:1",
      );
      show("nano");
      expect(screen.getByRole("spinbutton", { name: "Speed" })).toHaveValue(3);
      expect(api.setPluginSetting).not.toHaveBeenCalled();
    });
  });
});
