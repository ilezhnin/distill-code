import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  consumePendingPluginTarget,
  requestOpenSettings,
} from "@/features/settings/lib/settingsEvents";
import { runDoctorFix } from "@/shared/api/doctor";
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
vi.mock("@/shared/api/doctor", () => ({ runDoctorFix: vi.fn() }));

vi.mock("../api/plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  listPlugins: vi.fn(),
  installPluginPackage: vi.fn(),
  finishPackageReview: vi.fn(),
  invokePluginAction: vi.fn(),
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
    consumePendingPluginTarget();
  });

  describe("the page of a plugin", () => {
    const shelves = (id: string, label: string) => ({
      id,
      label,
      singularLabel: "thing",
      itemArg: "thing",
      listCommand: "list-things",
    });
    const withShelves = (overrides: Partial<api.PluginInfo> = {}) => {
      const base = withSettings();
      return {
        ...base,
        contributions: {
          ...base.contributions,
          commands: [
            { id: "list-things", label: "List" },
            { id: "check", label: "Check" },
          ],
          // A plugin may name a collection as the page names a tab of its own.
          collections: [shelves("boxes", "Boxes"), shelves("info", "Crates")],
        },
        ...overrides,
      };
    };
    const tabs = () => screen.getAllByRole("tab").map((tab) => tab.textContent);
    const active = () => screen.getByRole("tab", { selected: true });
    beforeEach(() => {
      vi.mocked(api.invokePluginAction).mockResolvedValue({ items: [] });
    });

    it("orders its tabs, with the plugin's lists after the settings", async () => {
      renderWith([withShelves()]);
      await openDetail();
      expect(tabs()).toEqual(["Settings", "Boxes", "Crates", "Tools", "Info"]);
      expect(active()).toHaveTextContent("Settings");
    });

    it("has no Tools tab when every command belongs elsewhere", async () => {
      const plugin = withShelves();
      plugin.contributions.commands = [{ id: "list-things", label: "List" }];
      renderWith([plugin]);
      await openDetail();
      expect(tabs()).toEqual(["Settings", "Boxes", "Crates", "Info"]);
    });

    it.each([
      ["enabled", "Enabled"],
      ["disabled", "Off"],
      ["crashed", "Stopped working"],
      ["tampered", "Files changed"],
    ] as const)("names the state and version of a plugin that is %s", async (status, label) => {
      renderWith([withShelves({ status })]);
      await openDetail();
      const heading = screen.getByRole("heading", { name: "Sample Plugin" });
      const line = within(heading.parentElement as HTMLElement);
      expect(line.getByText(label)).toBeInTheDocument();
      expect(line.getByText("v1.2.0")).toHaveClass("font-mono");
    });

    it("names an operation while it goes on", async () => {
      renderWith([withShelves()]);
      let finish!: (plugin: api.PluginInfo) => void;
      vi.mocked(api.setPluginEnabled).mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      await openDetail();
      fireEvent.click(
        screen.getByRole("switch", { name: "Turn off Sample Plugin" }),
      );
      expect(screen.getByText("Turning off…")).toHaveAttribute(
        "role",
        "status",
      );
      await act(async () => finish(withShelves({ status: "disabled" })));
      expect(screen.queryByText("Turning off…")).toBeNull();
      expect(screen.getByText("Off")).toBeInTheDocument();
    });

    it("opens where a link that came before it leads, once", async () => {
      requestOpenSettings("plugins", {
        pluginId: "sample-plugin",
        pluginTab: "boxes",
      });
      const { unmount } = renderWith([withShelves()]);
      await waitFor(() => expect(active()).toHaveTextContent("Boxes"));
      unmount();
      renderWith([withShelves()]);
      expect(
        await screen.findByRole("button", { name: "Configure Sample Plugin" }),
      ).toBeInTheDocument();
    });

    it("follows a link, and the same one again, while it is open", async () => {
      renderWith([withShelves(), samplePlugin({ id: "b", name: "Other" })]);
      await openDetail("Other");
      const follow = (pluginTab?: string) =>
        act(async () =>
          requestOpenSettings("plugins", {
            pluginId: "sample-plugin",
            pluginTab,
          }),
        );
      await follow("boxes");
      expect(active()).toHaveTextContent("Boxes");
      fireEvent.mouseDown(screen.getByRole("tab", { name: "Tools" }), {
        button: 0,
      });
      expect(active()).toHaveTextContent("Tools");
      await follow("boxes");
      expect(active()).toHaveTextContent("Boxes");
      // The plugin's own list wins over the page's tab of the same name.
      await follow("info");
      expect(active()).toHaveTextContent("Crates");
      // A link to no tab in particular leaves the one that is open.
      await follow();
      expect(active()).toHaveTextContent("Crates");
    });

    it("forgets the link once the operator goes back", async () => {
      requestOpenSettings("plugins", {
        pluginId: "sample-plugin",
        pluginTab: "boxes",
      });
      renderWith([withShelves()]);
      await waitFor(() => expect(active()).toHaveTextContent("Boxes"));
      fireEvent.click(screen.getByRole("button", { name: "Back to plugins" }));
      await openDetail();
      expect(active()).toHaveTextContent("Settings");
    });

    it("shows the list for a link to a plugin that is not installed", async () => {
      requestOpenSettings("plugins", { pluginId: "gone", pluginTab: "boxes" });
      renderWith([withShelves()]);
      expect(
        await screen.findByRole("button", { name: "Configure Sample Plugin" }),
      ).toBeInTheDocument();
    });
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
    const timeout = "The backend did not answer initialize in time";
    const crashed = samplePlugin({
      version: "2.0.0",
      activationId: "new",
      status: "crashed",
      statusDetail: timeout,
    });

    it("opens the installed version with recovery when activation times out", async () => {
      renderWith([samplePlugin()]);
      await screen.findByText("Sample Plugin");
      vi.mocked(api.installPluginPackage).mockResolvedValueOnce(crashed);
      await act(async () =>
        drop.options?.onDropPaths(["C:/upgrade.flockplugin"]),
      );
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Sample Plugin 2.0.0 is installed");
      expect(alert).toHaveTextContent(timeout);
      expect(
        within(alert).getByRole("button", { name: "Restart" }),
      ).toBeVisible();
    });

    it("leaves no stale installation error after restarting a committed upgrade", async () => {
      renderWith([samplePlugin()]);
      await screen.findByText("Sample Plugin");
      const store = usePluginStore.getState();
      vi.mocked(api.installPluginPackage).mockImplementationOnce(
        async (_, show) => {
          show({
            id: crashed.id,
            version: crashed.version,
            files: [],
            summary: "Review",
            replyTo: "1",
          });
          store.applySnapshot(sampleSnapshot({ plugins: [crashed] }));
          throw new Error(timeout);
        },
      );
      vi.mocked(api.restartPlugin).mockResolvedValueOnce(
        samplePlugin({ version: crashed.version, activationId: "recovered" }),
      );
      await act(async () => {
        await store.install("C:/upgrade.flockplugin");
      });
      await openDetail();
      fireEvent.click(screen.getByRole("button", { name: "Restart" }));
      await waitFor(() =>
        expect(usePluginStore.getState().plugins[0].status).toBe("enabled"),
      );
      expect(screen.queryByText("The plugin was not installed.")).toBeNull();
      expect(screen.queryByText(timeout)).toBeNull();
    });

    it("keeps an unrelated package rejection after restarting another plugin", async () => {
      renderWith([crashed]);
      await screen.findByText("Sample Plugin");
      vi.mocked(api.installPluginPackage).mockRejectedValueOnce(
        "Invalid package",
      );
      vi.mocked(api.restartPlugin).mockResolvedValueOnce(samplePlugin());
      await act(async () => {
        await usePluginStore.getState().install("C:/other.flockplugin");
      });
      await openDetail();
      fireEvent.click(screen.getByRole("button", { name: "Restart" }));
      await waitFor(() => expect(screen.queryByText(timeout)).toBeNull());
      expect(screen.getByText("Invalid package")).toBeVisible();
    });

    it.each([
      true,
      false,
    ])("shows local terms as text before native confirmation (continue: %s)", async (proceed) => {
      const review = {
        id: "sample-plugin",
        version: "2.0.0",
        summary: "Section 2 applies to use and redistribution.",
        replyTo: "review-1",
        files: [
          { path: "NOTICE.md", text: "Notice from publisher" },
          {
            path: "LICENSE",
            text: "<a href='https://example.org'>Section 2</a>",
          },
        ],
      };
      let refuse!: (reason: string) => void;
      vi.mocked(api.installPluginPackage).mockImplementationOnce(
        (_, show) =>
          new Promise((_, reject) => {
            refuse = reject;
            show(review);
          }),
      );
      renderWith([samplePlugin()]);
      await screen.findByText("Sample Plugin");
      await act(async () =>
        drop.options?.onDropPaths(["C:/upgrade.flockplugin"]),
      );
      const modal = within(await screen.findByRole("dialog"));
      expect(modal.getByText(review.summary)).toBeVisible();
      for (const file of review.files) {
        expect(
          modal.getByRole("region", { name: file.path }),
        ).toHaveTextContent(file.text);
      }
      expect(modal.queryByRole("link")).toBeNull();
      expect(api.finishPackageReview).not.toHaveBeenCalled();
      const user = userEvent.setup();
      if (proceed)
        await user.click(
          modal.getByRole("button", { name: "Review permissions" }),
        );
      else await user.keyboard("{Escape}");
      expect(api.finishPackageReview).toHaveBeenCalledExactlyOnceWith(
        review,
        proceed,
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      await act(async () =>
        refuse("The install was cancelled. Nothing was changed"),
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        "Installation cancelled. Nothing changed.",
      );
      expect(usePluginStore.getState().plugins).toEqual([samplePlugin()]);
    });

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
        expect.any(Function),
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
        expect.any(Function),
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

  describe("optional setup on a select setting", () => {
    const fixture = (activationId = "1") => {
      const plugin = withSettings({
        activationId,
        version: `1.0.${activationId}`,
        permissions: ["ui", "network"],
      });
      const field = plugin.contributions.settings[1];
      if (field.type !== "select")
        throw new Error("Expected the engine picker");
      field.setupCommand = "prepare";
      plugin.contributions.commands = [
        { id: "prepare", label: "Internal setup" },
      ];
      return plugin;
    };
    const offer = {
      state: "installed",
      terms: "For personal use only",
      requirements: "4 GB RAM",
      downloadBytes: 250000000,
      token: "offer-1",
    };
    const progress = {
      state: "preparing",
      stage: "downloading",
      percent: 31,
      token: "run-1",
    };
    const invoke = vi.mocked(api.invokePluginAction);
    beforeEach(() => {
      invoke.mockReset();
      vi.mocked(api.setPluginSetting).mockReset();
    });
    const click = async (name: string) =>
      fireEvent.click(await screen.findByRole("button", { name }));
    const needed = (name = "Nano") =>
      screen.findByText(
        `Setup needed before using ${name} (~250 MB download).`,
      );
    const setupDialog = (name = "Nano") =>
      screen.findByRole("dialog", { name: `Set up ${name}` });
    const closed = () =>
      waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    it("keeps the terms off the page, and shows them only in the setup dialog", async () => {
      invoke
        .mockResolvedValueOnce(offer)
        .mockResolvedValueOnce({ ...offer, token: "offer-2" });
      renderWith([fixture()]);
      await openDetail();
      // A kept choice opens nothing by itself: one line and one button.
      expect(await needed()).toBeVisible();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.body).not.toHaveTextContent(offer.terms);
      expect(document.body).not.toHaveTextContent(offer.requirements);
      expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
      expect(
        screen.queryByRole("button", { name: "Accept and prepare" }),
      ).toBeNull();

      await click("Set up…");
      const dialog = await setupDialog();
      // The offer is asked for anew: one from before may have run out.
      expect(invoke.mock.lastCall?.[0].args).toEqual({
        op: "review",
        key: "engine",
        value: "nano",
      });
      expect(within(dialog).getByText(offer.terms)).toBeVisible();
      expect(dialog).toHaveTextContent(/250 MB/);
      expect(dialog).toHaveTextContent(offer.requirements);
      const page = document.querySelector("[data-slot=plugin-settings-form]");
      expect(page).not.toBeNull();
      expect(page).not.toHaveTextContent(offer.terms);

      fireEvent.click(within(dialog).getByRole("button", { name: "Not now" }));
      await closed();
      expect(document.body).not.toHaveTextContent(offer.terms);
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Set up…" })).toHaveFocus(),
      );
      expect(invoke).toHaveBeenCalledTimes(2);
      expect(api.setPluginSetting).not.toHaveBeenCalled();
    });

    it("opens the dialog for a newly picked option, and closing it keeps the old one", async () => {
      const user = userEvent.setup();
      invoke
        .mockResolvedValueOnce({ state: "ready" })
        .mockResolvedValueOnce(offer)
        .mockResolvedValueOnce({ state: "ready" });
      renderWith([fixture()]);
      await openDetail();
      await screen.findByText(/Ready to use Nano/);
      const picker = screen.getByRole("combobox", { name: "Engine" });
      await user.click(picker);
      await user.click(await screen.findByRole("option", { name: "Large" }));
      const dialog = await setupDialog("Large");
      expect(within(dialog).getByText(offer.terms)).toBeVisible();
      await user.keyboard("{Escape}");
      await closed();
      expect(picker).toHaveTextContent("Nano");
      await waitFor(() => expect(picker).toHaveFocus());
      expect(await screen.findByText(/Ready to use Nano/)).toBeVisible();
      expect(invoke.mock.calls.map(([{ args }]) => args)).toEqual([
        { op: "status", key: "engine", value: "nano" },
        { op: "status", key: "engine", value: "large" },
        { op: "status", key: "engine", value: "nano" },
      ]);
      expect(api.setPluginSetting).not.toHaveBeenCalled();
    });

    it("does not open by itself for a choice left unfinished", async () => {
      const user = userEvent.setup();
      let answer!: (result: unknown) => void;
      invoke
        .mockResolvedValueOnce({ state: "ready" })
        .mockReturnValueOnce(
          new Promise((resolve) => {
            answer = resolve;
          }),
        )
        .mockResolvedValueOnce({ state: "ready" });
      renderWith([fixture()]);
      await openDetail();
      await screen.findByText(/Ready to use Nano/);
      await user.click(screen.getByRole("combobox", { name: "Engine" }));
      await user.click(await screen.findByRole("option", { name: "Large" }));
      await click("Back to plugins");
      await act(async () => answer(offer));
      await openDetail();
      expect(await needed("Large")).toBeVisible();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.body).not.toHaveTextContent(offer.terms);
      // It can be finished, or given up in place.
      expect(screen.getByRole("button", { name: "Set up…" })).toBeEnabled();
      await click("Not now");
      expect(
        screen.getByRole("combobox", { name: "Engine" }),
      ).toHaveTextContent("Nano");
    });

    it("shows the failed check and safe guidance before a new review", async () => {
      invoke
        .mockResolvedValueOnce({
          state: "failed",
          reason: "unavailable",
          stage: "checking",
          detail: "private process output",
        })
        .mockResolvedValueOnce(offer);
      renderWith([fixture()]);
      await openDetail();
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Checking the installation");
      expect(alert).toHaveTextContent(/resource-intensive/);
      expect(alert).not.toHaveTextContent("private process output");
      await click("Try again");
      expect(await screen.findByText(/For personal use only/)).toBeVisible();
      expect(invoke.mock.lastCall?.[0].args).toMatchObject({ op: "review" });
    });

    it.each([
      ["checking", "hardware", "Checking the installation", "required devices"],
      ["verifying", "integrity", "Verifying files", "failed verification"],
      ["installing", "unavailable", "Installing components", "free disk space"],
    ])("keeps the safe reason for a failure during %s", async (stage, reason, label, guidance) => {
      invoke.mockResolvedValueOnce({ state: "failed", stage, reason });
      renderWith([fixture()]);
      await openDetail();
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(label);
      expect(alert).toHaveTextContent(guidance);
    });

    it("retains the last download stage when a status poll fails", async () => {
      invoke
        .mockResolvedValueOnce({ ...progress, downloadKind: "model" })
        .mockRejectedValueOnce("private process output");
      renderWith([fixture()]);
      await openDetail();
      const alert = await screen.findByRole("alert", {}, { timeout: 3000 });
      expect(alert).toHaveTextContent("Downloading model");
      expect(alert).toHaveTextContent(/could not reach/i);
      expect(alert).not.toHaveTextContent("private process output");
    });

    it.each([
      false,
      true,
    ])("offers the managed runtime in place (already prepared by Flock: %s)", async (prepared) => {
      if (prepared)
        vi.mocked(runDoctorFix).mockRejectedValueOnce("No fix offered");
      const statusDetail =
        "The backend could not be started: No managed Node is installed to run this backend";
      renderWith([]);
      await screen.findByText("No plugins yet");
      vi.mocked(api.installPluginPackage).mockRejectedValueOnce(statusDetail);
      vi.mocked(api.listPlugins).mockResolvedValueOnce(
        sampleSnapshot({
          plugins: [{ ...fixture(), status: "crashed", statusDetail }],
        }),
      );
      vi.mocked(api.restartPlugin).mockResolvedValueOnce(fixture("2"));
      invoke.mockResolvedValueOnce(offer);
      await act(async () =>
        drop.options?.onDropPaths(["C:/sample.flockplugin"]),
      );
      expect(runDoctorFix).not.toHaveBeenCalled();
      await click("Download Node.js and start");
      expect(await needed()).toBeVisible();
      expect(runDoctorFix).toHaveBeenCalledExactlyOnceWith(
        "node-runtime",
        "command",
      );
      expect(api.restartPlugin).toHaveBeenCalledExactlyOnceWith(
        "sample-plugin",
      );
    });

    it("shares a single offer with a dependent picker using the same command", async () => {
      const plugin = fixture();
      plugin.contributions.settings.push({
        key: "profile",
        type: "select",
        label: "Profile",
        visibleWhen: { key: "engine", is: ["nano"] },
        options: [
          { value: "basic", label: "Basic" },
          { value: "extra", label: "Extra" },
        ],
        default: "basic",
        setupCommand: "prepare",
      });
      invoke.mockResolvedValue(offer);
      renderWith([plugin]);
      await openDetail();
      await needed();
      expect(invoke).toHaveBeenCalledTimes(1);
      const user = userEvent.setup();
      await user.click(screen.getByRole("combobox", { name: "Profile" }));
      await user.click(await screen.findByRole("option", { name: "Extra" }));
      expect(invoke.mock.calls[1][0].args).toEqual({
        op: "status",
        key: "profile",
        value: "extra",
      });
      await setupDialog("Extra");
      await click("Not now");
      expect(invoke.mock.calls[2][0].args).toEqual({
        op: "status",
        key: "engine",
        value: "nano",
      });
    });

    it("opens the package offer without starting, allows refusal and hides its internal action", async () => {
      renderWith([]);
      await screen.findByText("No plugins yet");
      vi.mocked(api.installPluginPackage).mockResolvedValueOnce(fixture());
      invoke.mockResolvedValue(offer);
      await act(async () =>
        drop.options?.onDropPaths(["C:/sample.flockplugin"]),
      );
      await needed();
      expect(invoke).toHaveBeenCalledExactlyOnceWith({
        pluginId: "sample-plugin",
        sessionId: "",
        actionId: "prepare",
        args: { op: "status", key: "engine", value: "nano" },
      });
      expect(screen.queryByRole("tab", { name: "Tools" })).toBeNull();
      await click("Set up…");
      await setupDialog();
      expect(screen.getByText(/250 MB.*cache/i)).toBeVisible();
      expect(screen.getByText(/4 GB RAM/)).toBeVisible();
      await click("Not now");
      await closed();
      expect(invoke.mock.calls.map(([{ args }]) => args?.op)).toEqual([
        "status",
        "review",
      ]);
      expect(api.setPluginSetting).not.toHaveBeenCalled();
      expect(await needed()).toBeVisible();
    });

    it.each([
      { fileIndex: 1 },
      { fileCount: 2 },
      { fileIndex: 3, fileCount: 2 },
      { fileIndex: 0, fileCount: 2 },
      { downloadKind: "unknown" },
      { stage: "checking", fileIndex: 1, fileCount: 2 },
    ])("refuses inconsistent download progress %o", async (fields) => {
      invoke.mockResolvedValueOnce({ ...progress, ...fields });
      renderWith([fixture()]);
      await openDetail();
      expect(await screen.findByRole("alert")).toHaveTextContent(
        /supports setup/,
      );
      expect(screen.queryByText(/31%/)).toBeNull();
    });

    it("labels each download stage and file when the percentage restarts", async () => {
      const model = {
        ...progress,
        downloadKind: "model",
        fileCount: 2,
      };
      invoke
        .mockResolvedValueOnce({ ...progress, downloadKind: "runtime" })
        .mockResolvedValueOnce({ ...model, fileIndex: 1, percent: 100 })
        .mockResolvedValueOnce({ ...model, fileIndex: 2, percent: 0 })
        .mockResolvedValueOnce({ state: "failed", reason: "interrupted" });
      renderWith([fixture()]);
      await openDetail();
      expect(await screen.findByText(/Downloading runtime.*31%/)).toBeVisible();
      for (const label of [
        /Downloading model.*File 1 of 2.*100%/,
        /Downloading model.*File 2 of 2.*0%/,
      ]) {
        expect(
          await screen.findByText(label, {}, { timeout: 2500 }),
        ).toBeVisible();
      }
      await click("Cancel");
      expect(invoke.mock.lastCall?.[0].args).toMatchObject({
        op: "cancel",
        token: "run-1",
      });
    });

    it("cancels the displayed run, reviews an interrupted download and retries with fresh consent", async () => {
      invoke
        .mockResolvedValueOnce({ ...offer, token: "offer-0" })
        .mockResolvedValueOnce(offer)
        .mockResolvedValueOnce(progress)
        .mockResolvedValueOnce({ state: "failed", reason: "interrupted" })
        .mockResolvedValueOnce({ ...offer, token: "offer-2" })
        .mockResolvedValueOnce(progress)
        .mockResolvedValueOnce({ state: "ready" });
      renderWith([fixture()]);
      await openDetail();
      await click("Set up…");
      await click("Accept and prepare");
      expect(invoke.mock.calls[2][0].args).toEqual({
        op: "start",
        key: "engine",
        value: "nano",
        token: "offer-1",
      });
      const progressLine = await screen.findByText(/Downloading.*31%/);
      expect(progressLine).toBeVisible();
      // The dialog is gone, and the keyboard goes on where the progress is.
      expect(screen.queryByRole("dialog")).toBeNull();
      await waitFor(() =>
        expect(document.activeElement).toContainElement(progressLine),
      );
      expect(document.activeElement).not.toBe(document.body);
      await click("Cancel");
      expect(invoke.mock.calls[3][0].args).toEqual({
        op: "cancel",
        key: "engine",
        value: "nano",
        token: "run-1",
      });
      expect(await screen.findByRole("alert")).toHaveTextContent(/interrupted/);
      await click("Try again");
      await click("Accept and prepare");
      expect(invoke.mock.calls[5][0].args).toEqual({
        op: "start",
        key: "engine",
        value: "nano",
        token: "offer-2",
      });
      await click("Back to plugins");
      await openDetail();
      expect(
        await screen.findByText(/Ready to use Nano/, {}, { timeout: 2500 }),
      ).toBeVisible();
      expect(api.setPluginSetting).not.toHaveBeenCalled();
    });

    it("keeps the current choice until ready and still respects settings validation", async () => {
      const user = userEvent.setup();
      invoke
        .mockResolvedValueOnce({ state: "ready" })
        .mockResolvedValueOnce(offer)
        .mockResolvedValueOnce({ state: "ready" });
      vi.mocked(api.setPluginSetting).mockRejectedValueOnce(
        "Choose a profile first.",
      );
      renderWith([fixture()]);
      await openDetail();
      await screen.findByText(/Ready to use Nano/);
      const picker = screen.getByRole("combobox", { name: "Engine" });
      await user.click(picker);
      await user.click(await screen.findByRole("option", { name: "Large" }));
      expect(await screen.findByText(/For personal use only/)).toBeVisible();
      // The picker shows what is being prepared, and nothing is saved yet.
      expect(picker).toHaveTextContent("Large");
      expect(api.setPluginSetting).not.toHaveBeenCalled();
      await click("Accept and prepare");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Choose a profile first.",
      );
      expect(api.setPluginSetting).toHaveBeenCalledExactlyOnceWith(
        "sample-plugin",
        "engine",
        "large",
      );
      expect(picker).toHaveTextContent("Large");
      // Giving up goes back to the kept choice, without a write.
      invoke.mockResolvedValueOnce({ state: "ready" });
      await click("Not now");
      expect(picker).toHaveTextContent("Nano");
      expect(api.setPluginSetting).toHaveBeenCalledTimes(1);
    });

    it.each([
      "network",
      "ui",
      "undeclared",
      "chat",
    ])("does not invoke a command missing its prerequisites (%s)", async (missing) => {
      const plugin = fixture();
      plugin.permissions = plugin.permissions.filter(
        (name) => name !== missing,
      );
      if (missing === "undeclared") plugin.contributions.commands = [];
      if (missing === "chat")
        plugin.contributions.commands[0].requiresChatOn = true;
      renderWith([plugin]);
      await openDetail();
      expect(await screen.findByRole("alert")).toHaveTextContent(
        /supports setup/,
      );
      expect(invoke).not.toHaveBeenCalled();
    });

    it("never runs a disabled plugin or shows a process error as setup instructions", async () => {
      const plugin = fixture();
      renderWith([{ ...plugin, status: "disabled" }]);
      await openDetail();
      expect(invoke).not.toHaveBeenCalled();
      invoke
        .mockRejectedValueOnce("internal command line")
        .mockResolvedValueOnce({ ...offer, terms: "  " });
      act(() =>
        usePluginStore
          .getState()
          .applySnapshot(sampleSnapshot({ plugins: [plugin] })),
      );
      expect(await screen.findByRole("alert")).not.toHaveTextContent(
        "internal command line",
      );
      await click("Try again");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        /supports setup/,
      );
      expect(
        screen.queryByRole("button", { name: "Accept and prepare" }),
      ).toBeNull();
      expect(invoke).toHaveBeenCalledTimes(2);
    });

    it("saves the new option once after setup while the operator is elsewhere", async () => {
      const user = userEvent.setup();
      const plugin = fixture();
      invoke
        .mockResolvedValueOnce({ state: "ready" })
        .mockResolvedValueOnce(offer)
        .mockResolvedValueOnce(progress)
        .mockResolvedValue({ state: "ready" });
      vi.mocked(api.setPluginSetting).mockResolvedValueOnce({
        ...plugin,
        settingsValues: { engine: "large" },
      });
      renderWith([plugin]);
      await openDetail();
      await screen.findByText(/Ready to use Nano/);
      await user.click(screen.getByRole("combobox", { name: "Engine" }));
      await user.click(await screen.findByRole("option", { name: "Large" }));
      await click("Accept and prepare");
      await click("Back to plugins");
      await waitFor(
        () => expect(api.setPluginSetting).toHaveBeenCalledTimes(1),
        { timeout: 2500 },
      );
      expect(invoke.mock.calls[3][0].args).toEqual({
        op: "status",
        key: "engine",
        value: "large",
        token: "run-1",
      });
      await openDetail();
      expect(await screen.findByText(/Ready to use Large/)).toBeVisible();
      expect(
        screen.getByRole("combobox", { name: "Engine" }),
      ).toHaveTextContent("Large");
    });

    it("discards late results across an upgrade and checks the replacement", async () => {
      let finish!: (result: unknown) => void;
      const pending = new Promise((resolve) => {
        finish = resolve;
      });
      invoke
        .mockResolvedValueOnce(offer)
        .mockResolvedValueOnce(offer)
        .mockReturnValueOnce(pending)
        .mockResolvedValue({ ...offer, terms: "Updated terms" });
      renderWith([fixture()]);
      await openDetail();
      await click("Set up…");
      await click("Accept and prepare");
      vi.mocked(api.installPluginPackage).mockResolvedValueOnce(fixture("2"));
      await act(async () =>
        drop.options?.onDropPaths(["C:/upgrade.flockplugin"]),
      );
      await needed();
      await act(async () => finish({ state: "ready" }));
      expect(await needed()).toBeVisible();
      expect(screen.queryByText(/Ready to use Nano/)).toBeNull();
      // The terms of the new version are read when they are asked for.
      expect(screen.queryByRole("dialog")).toBeNull();
      await click("Set up…");
      expect(await screen.findByText(/Updated terms/)).toBeVisible();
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
        "Tools",
        "Info",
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
