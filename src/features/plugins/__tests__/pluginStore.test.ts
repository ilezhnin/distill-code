import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api/plugins";
import {
  resetPluginStore,
  startPluginStateSync,
  usePluginStore,
} from "../stores/pluginStore";
import { samplePlugin, sampleSnapshot } from "./pluginFixtures";

vi.mock("../api/plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  listPlugins: vi.fn(),
  installPluginPackage: vi.fn(),
  setPluginEnabled: vi.fn(),
  rollbackPlugin: vi.fn(),
  uninstallPlugin: vi.fn(),
  restartPlugin: vi.fn(),
  setPluginChatEnabled: vi.fn(),
  invokePluginAction: vi.fn(),
  setPluginSetting: vi.fn(),
  onPluginStateChanged: vi.fn(),
}));

const state = () => usePluginStore.getState();

describe("pluginStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetPluginStore();
  });

  it("loads the host's state", async () => {
    vi.mocked(api.listPlugins).mockResolvedValue(sampleSnapshot());

    await expect(state().load()).resolves.toBe(true);

    expect(state().loadState).toBe("ready");
    expect(state().plugins.map((plugin) => plugin.id)).toEqual([
      "sample-plugin",
    ]);
    expect(state().chatEnabled["chat-1"]).toEqual(["sample-plugin"]);
  });

  it("shows no plugin when the host's state cannot be read", async () => {
    state().applySnapshot(sampleSnapshot());
    vi.mocked(api.listPlugins).mockRejectedValue("registry is locked");

    await expect(state().load()).resolves.toBe(false);

    expect(state().loadState).toBe("error");
    expect(state().loadError).toBe("registry is locked");
    expect(state().plugins).toEqual([]);
    expect(state().chatEnabled).toEqual({});
  });

  it("adds an installed plugin and keeps a refused install's reason", async () => {
    vi.mocked(api.installPluginPackage).mockResolvedValueOnce(samplePlugin());
    await expect(state().install("C:/packages/sample.zip")).resolves.toBe(true);
    expect(api.installPluginPackage).toHaveBeenCalledWith(
      "C:/packages/sample.zip",
    );
    expect(state().plugins).toHaveLength(1);

    vi.mocked(api.installPluginPackage).mockRejectedValueOnce(
      new Error("plugin.json: missing id"),
    );
    await expect(state().install("C:/packages/bad.zip")).resolves.toBe(false);
    expect(state().installFailure).toEqual({
      message: "plugin.json: missing id",
    });
    expect(state().installing).toBe(false);
    expect(state().plugins).toHaveLength(1);

    state().dismissInstallFailure();
    expect(state().installFailure).toBeNull();
  });

  it("changes a plugin only to what the host answers", async () => {
    state().applySnapshot(sampleSnapshot());
    let answer: (plugin: api.PluginInfo) => void = () => {};
    vi.mocked(api.setPluginEnabled).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );

    const done = state().setEnabled("sample-plugin", false);

    // Still on while the host has not answered.
    expect(state().plugins[0].status).toBe("enabled");
    expect(state().pending["sample-plugin"]).toBe("disable");

    answer(samplePlugin({ status: "disabled" }));
    await expect(done).resolves.toBe(true);
    expect(state().plugins[0].status).toBe("disabled");
    expect(state().pending).toEqual({});
  });

  it("leaves a plugin as it was when the host refuses", async () => {
    state().applySnapshot(
      sampleSnapshot({ plugins: [samplePlugin({ status: "disabled" })] }),
    );
    vi.mocked(api.setPluginEnabled).mockRejectedValue({
      message: "the package was changed after install",
    });

    await expect(state().setEnabled("sample-plugin", true)).resolves.toBe(
      false,
    );

    expect(state().plugins[0].status).toBe("disabled");
    expect(state().failures["sample-plugin"]).toEqual({
      operation: "enable",
      message: "the package was changed after install",
    });
    expect(state().pending).toEqual({});

    state().dismissFailure("sample-plugin");
    expect(state().failures).toEqual({});
  });

  it("refuses a second operation on a busy plugin", async () => {
    state().applySnapshot(sampleSnapshot());
    vi.mocked(api.restartPlugin).mockReturnValue(new Promise(() => {}));
    void state().restart("sample-plugin");

    await expect(state().rollback("sample-plugin")).resolves.toBe(false);

    expect(api.rollbackPlugin).not.toHaveBeenCalled();
    expect(state().pending["sample-plugin"]).toBe("restart");
  });

  it("rolls back and restarts through the host", async () => {
    state().applySnapshot(
      sampleSnapshot({
        plugins: [
          samplePlugin({ status: "crashed", previousVersion: "1.1.0" }),
        ],
      }),
    );
    vi.mocked(api.restartPlugin).mockResolvedValue(
      samplePlugin({ previousVersion: "1.1.0" }),
    );
    vi.mocked(api.rollbackPlugin).mockResolvedValue(
      samplePlugin({ version: "1.1.0" }),
    );

    await state().restart("sample-plugin");
    expect(state().plugins[0].status).toBe("enabled");

    await state().rollback("sample-plugin");
    expect(state().plugins[0].version).toBe("1.1.0");
    expect(state().plugins[0].previousVersion).toBeUndefined();
  });

  it("removes an uninstalled plugin from every chat", async () => {
    state().applySnapshot(
      sampleSnapshot({
        statusPills: [
          { pluginId: "sample-plugin", pillId: "busy", sessionId: "chat-1" },
        ],
      }),
    );
    vi.mocked(api.uninstallPlugin).mockResolvedValue(undefined);

    await expect(state().uninstall("sample-plugin")).resolves.toBe(true);

    expect(state().plugins).toEqual([]);
    expect(state().chatEnabled["chat-1"]).toEqual([]);
    expect(state().statusPills).toEqual([]);
  });

  it("keeps a plugin whose uninstall failed", async () => {
    state().applySnapshot(sampleSnapshot());
    vi.mocked(api.uninstallPlugin).mockRejectedValue("files are in use");

    await expect(state().uninstall("sample-plugin")).resolves.toBe(false);

    expect(state().plugins).toHaveLength(1);
    expect(state().failures["sample-plugin"]).toEqual({
      operation: "uninstall",
      message: "files are in use",
    });
  });

  it("switches a plugin for one chat after the host agrees", async () => {
    state().applySnapshot(sampleSnapshot({ chatEnabled: {} }));
    vi.mocked(api.setPluginChatEnabled).mockResolvedValue(undefined);

    await state().setChatEnabled("sample-plugin", "chat-1", true);
    expect(api.setPluginChatEnabled).toHaveBeenCalledWith(
      "sample-plugin",
      "chat-1",
      true,
    );
    expect(state().chatEnabled).toEqual({ "chat-1": ["sample-plugin"] });

    await state().setChatEnabled("sample-plugin", "chat-1", false);
    expect(state().chatEnabled).toEqual({ "chat-1": [] });
  });

  it("keeps a chat switch off when the host refuses it", async () => {
    state().applySnapshot(sampleSnapshot({ chatEnabled: {} }));
    vi.mocked(api.setPluginChatEnabled).mockRejectedValue("not granted");

    await expect(
      state().setChatEnabled("sample-plugin", "chat-1", true),
    ).resolves.toBe(false);

    expect(state().chatEnabled).toEqual({});
    expect(state().failures["sample-plugin"]).toEqual({
      operation: "chatToggle",
      message: "not granted",
      sessionId: "chat-1",
    });
  });

  it("records which action failed and on which message", async () => {
    state().applySnapshot(sampleSnapshot());
    vi.mocked(api.invokePluginAction).mockRejectedValue(undefined);

    await expect(
      state().invokeAction({
        pluginId: "sample-plugin",
        actionId: "inspect",
        sessionId: "chat-1",
        messageId: "message-7",
      }),
    ).resolves.toBe(false);

    expect(state().failures["sample-plugin"]).toEqual({
      operation: "action",
      message: null,
      sessionId: "chat-1",
      actionId: "inspect",
      messageId: "message-7",
    });
  });

  it("shows a setting's new value once the host has kept it", async () => {
    state().applySnapshot(sampleSnapshot());
    vi.mocked(api.setPluginSetting).mockResolvedValue(
      samplePlugin({ settingsValues: { speed: 2 } }),
    );

    await state().setSetting("sample-plugin", "speed", 2);

    expect(api.setPluginSetting).toHaveBeenCalledWith(
      "sample-plugin",
      "speed",
      2,
    );
    expect(state().plugins[0].settingsValues).toEqual({ speed: 2 });
  });

  it("drops failures of plugins the host no longer lists", async () => {
    state().applySnapshot(sampleSnapshot());
    vi.mocked(api.restartPlugin).mockRejectedValue("gone");
    await state().restart("sample-plugin");

    state().applySnapshot(sampleSnapshot({ plugins: [], chatEnabled: {} }));

    expect(state().failures).toEqual({});
  });

  it("follows the host's state updates until stopped", async () => {
    const unlisten = vi.fn();
    let push: (snapshot: api.PluginHostSnapshot) => void = () => {};
    vi.mocked(api.onPluginStateChanged).mockImplementation(async (callback) => {
      push = callback;
      return unlisten;
    });
    vi.mocked(api.listPlugins).mockResolvedValue(
      sampleSnapshot({ plugins: [], chatEnabled: {} }),
    );

    const stop = await startPluginStateSync();
    expect(state().plugins).toEqual([]);

    push(sampleSnapshot());
    expect(state().plugins).toHaveLength(1);

    stop();
    expect(unlisten).toHaveBeenCalled();
  });
});
