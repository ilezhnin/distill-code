import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  consumePendingPluginTarget,
  OPEN_SETTINGS_EVENT,
  requestOpenSettings,
  type OpenSettingsEventDetail,
} from "@/features/settings/lib/settingsEvents";
import * as api from "../api/plugins";
import {
  resetPluginStore,
  startPluginStateSync,
  usePluginStore,
  pluginActionKey,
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

  it.each([
    true,
    false,
  ])("audit_fe_04_regression keeps newer ownership after a late list, rejection=%s", async (reject) => {
    let fail!: (error: Error) => void;
    let resolve!: (snapshot: api.PluginHostSnapshot) => void;
    const waiting = new Promise<api.PluginHostSnapshot>((done, refuse) => {
      resolve = done;
      fail = refuse;
    });
    vi.mocked(api.listPlugins).mockReturnValueOnce(waiting);
    const load = state().load();
    state().applySnapshot(
      sampleSnapshot({
        snapshotRevision: "10",
        historyAuthorities: { chat: "owner" },
        sidebarOwnedChats: { owner: ["chat"] },
        sidebarVisibility: {
          "owner/shelf": { hiddenIds: ["x"], hasPin: true, revealed: false },
        },
      }),
    );
    if (reject) fail(new Error("late"));
    else resolve(sampleSnapshot({ snapshotRevision: "9" }));
    expect(await load).toBe(false);
    expect(state().sidebarOwnedChats).toEqual({ owner: ["chat"] });
    expect(state().sidebarVisibility["owner/shelf"].revealed).toBe(false);
    expect(state().loadState).toBe("ready");
    expect(state().historyAuthorities).toEqual({ chat: "owner" });
  });

  it("audit_fe_04_control restores access only for chats released by a newer snapshot", async () => {
    state().applySnapshot(
      sampleSnapshot({
        snapshotRevision: "10",
        historyAuthorities: { kept: "owner", released: "owner" },
        sidebarOwnedChats: { owner: ["kept", "released"] },
      }),
    );
    vi.mocked(api.listPlugins).mockResolvedValueOnce(
      sampleSnapshot({
        snapshotRevision: "11",
        historyAuthorities: { kept: "owner" },
        sidebarOwnedChats: { owner: ["kept"] },
      }),
    );
    expect(await state().load()).toBe(true);
    expect(state().historyAuthorities).toEqual({ kept: "owner" });
    expect(state().sidebarOwnedChats).toEqual({ owner: ["kept"] });
    expect(state().loadState).toBe("ready");
  });

  it("keeps confirmed plugin state when the host cannot be read", async () => {
    state().applySnapshot(sampleSnapshot());
    vi.mocked(api.listPlugins).mockRejectedValue("registry is locked");

    await expect(state().load()).resolves.toBe(false);

    expect(state().loadState).toBe("error");
    expect(state().loadError).toBe("registry is locked");
    expect(state().plugins).toHaveLength(1);
    expect(state().chatEnabled).toEqual(sampleSnapshot().chatEnabled);
  });

  it("adds an installed plugin and keeps a refused install's reason", async () => {
    vi.mocked(api.installPluginPackage).mockResolvedValueOnce(samplePlugin());
    await expect(state().install("C:/packages/sample.zip")).resolves.toBe(
      "sample-plugin",
    );
    expect(api.installPluginPackage).toHaveBeenCalledWith(
      "C:/packages/sample.zip",
      expect.any(Function),
    );
    expect(state().plugins).toHaveLength(1);

    vi.mocked(api.installPluginPackage).mockRejectedValueOnce(
      new Error("plugin.json: missing id"),
    );
    await expect(state().install("C:/packages/bad.zip")).resolves.toBeNull();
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

  describe("message actions", () => {
    const target = {
      pluginId: "sample-plugin",
      actionId: "inspect",
      sessionId: "chat-1",
      messageId: "message-7",
    };
    const key = pluginActionKey(target);
    const running = (generation: number) =>
      sampleSnapshot({
        messageActionStates: [{ ...target, generation, active: true }],
      });
    /** Leaves each call of the host open, to be answered in any order. */
    const holdCalls = () => {
      const calls: { answer: () => void; refuse: (why: string) => void }[] = [];
      vi.mocked(api.invokePluginAction).mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            calls.push({ answer: () => resolve(null), refuse: reject });
          }),
      );
      return calls;
    };

    it("records which click was refused and on which message", async () => {
      state().applySnapshot(sampleSnapshot());
      vi.mocked(api.invokePluginAction).mockRejectedValue(undefined);

      await expect(state().invokeAction(target)).resolves.toBe(false);
      expect(state().actionFailures).toEqual({
        [key]: { message: null, stop: undefined },
      });
      // It is not the plugin's failure, and holds up nothing else of it.
      expect(state().failures).toEqual({});

      vi.mocked(api.invokePluginAction).mockResolvedValue(null);
      await expect(state().invokeAction(target)).resolves.toBe(true);
      expect(state().actionFailures).toEqual({});
      expect(state().pendingActions).toEqual({});
    });

    it("waits for no other operation of the plugin", async () => {
      const calls = holdCalls();
      state().applySnapshot(sampleSnapshot());
      const command = state().runCommand({
        pluginId: "sample-plugin",
        actionId: "slow",
        sessionId: "",
      });
      const first = state().invokeAction({ ...target, on: true });
      const other = state().invokeAction({
        ...target,
        messageId: "message-8",
        on: true,
      });
      const stop = state().invokeAction({
        ...target,
        on: false,
        generation: 17,
      });
      expect(api.invokePluginAction).toHaveBeenCalledTimes(4);
      expect(state().pending).toEqual({ "sample-plugin": "command" });
      expect(state().pendingActions[key]).toEqual({ stop: 17 });
      for (const call of calls) call.answer();
      await Promise.all([command, first, other, stop]);
      expect(state().pending).toEqual({});
      expect(state().pendingActions).toEqual({});
    });

    it("shows only the outcome of the newest click", async () => {
      const calls = holdCalls();
      state().applySnapshot(sampleSnapshot());
      const first = state().invokeAction({ ...target, on: true });
      state().applySnapshot(running(17));
      const stop = state().invokeAction({
        ...target,
        on: false,
        generation: 17,
      });
      calls[1].answer();
      await stop;
      state().applySnapshot(sampleSnapshot());
      const second = state().invokeAction({ ...target, on: true });
      // The first start answers late. It is not the second one's answer.
      calls[0].refuse("Stopped");
      await expect(first).resolves.toBe(false);
      expect(state().actionFailures).toEqual({});
      expect(state().pendingActions).toEqual({ [key]: "start" });
      calls[2].answer();
      await second;
      expect(state().pendingActions).toEqual({});
    });

    it("keeps a refused stop only while its run is the one shown", async () => {
      vi.mocked(api.invokePluginAction).mockRejectedValue("Not now");
      const stop = () =>
        state().invokeAction({ ...target, on: false, generation: 17 });

      state().applySnapshot(running(17));
      await stop();
      expect(state().actionFailures[key]).toEqual({
        message: "Not now",
        stop: 17,
      });
      state().applySnapshot(running(17));
      expect(state().actionFailures).toHaveProperty([key]);
      state().applySnapshot(running(18));
      expect(state().actionFailures).toEqual({});

      // Over before the refusal came: nothing is left to stop.
      await stop();
      expect(state().actionFailures).toEqual({});
    });

    it("keeps why a start failed until the action runs again", async () => {
      vi.mocked(api.invokePluginAction).mockRejectedValue("No engine");
      // The refusal may come before the news that the run is over.
      state().applySnapshot(running(17));
      await state().invokeAction({ ...target, on: true });
      state().applySnapshot(sampleSnapshot());
      expect(state().actionFailures[key]?.message).toBe("No engine");
      state().applySnapshot(running(18));
      expect(state().actionFailures).toEqual({});

      await state().invokeAction({ ...target, messageId: "m", on: true });
      state().applySnapshot(sampleSnapshot({ plugins: [] }));
      expect(state().actionFailures).toEqual({});
    });
  });

  it("shows a setting's new value once the host has kept it", async () => {
    state().applySnapshot(sampleSnapshot());
    vi.mocked(api.setPluginSetting).mockResolvedValue(
      samplePlugin({ settingsValues: { speed: 2 } }),
    );

    await expect(
      state().setSetting("sample-plugin", "speed", 2),
    ).resolves.toEqual({ ok: true });

    expect(api.setPluginSetting).toHaveBeenCalledWith(
      "sample-plugin",
      "speed",
      2,
    );
    expect(state().plugins[0].settingsValues).toEqual({ speed: 2 });
  });

  it("hands a refused setting back and keeps no failure of it", async () => {
    state().applySnapshot(sampleSnapshot());
    vi.mocked(api.setPluginSetting).mockRejectedValue("That does not run here");

    const refused = state().setSetting("sample-plugin", "speed", 2);
    expect(state().pending).toEqual({ "sample-plugin": "setting" });
    // One thing at a time: the second one never reaches the host.
    await expect(
      state().setSetting("sample-plugin", "speed", 3),
    ).resolves.toEqual({ ok: false, message: null });

    await expect(refused).resolves.toEqual({
      ok: false,
      message: "That does not run here",
    });
    expect(api.setPluginSetting).toHaveBeenCalledTimes(1);
    expect(state().pending).toEqual({});
    expect(state().failures).toEqual({});
    expect(state().plugins).toEqual([samplePlugin()]);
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

  it("bumps dataRevision per plugin on successful runCommand and setSetting only", async () => {
    state().applySnapshot(sampleSnapshot());
    expect(state().dataRevision).toEqual({});

    vi.mocked(api.invokePluginAction).mockResolvedValueOnce({ ok: true });
    await expect(
      state().runCommand({
        pluginId: "sample-plugin",
        actionId: "refresh",
        sessionId: "",
      }),
    ).resolves.toEqual({ ok: true, result: { ok: true } });
    expect(state().dataRevision["sample-plugin"]).toBe(1);

    vi.mocked(api.setPluginSetting).mockResolvedValueOnce(
      samplePlugin({ settingsValues: { speed: 1.5 } }),
    );
    await expect(
      state().setSetting("sample-plugin", "speed", 1.5),
    ).resolves.toEqual({ ok: true });
    expect(state().dataRevision["sample-plugin"]).toBe(2);

    // Negative controls: refused command, refused setting, and busy rejection do not bump
    vi.mocked(api.invokePluginAction).mockRejectedValueOnce("refused");
    await expect(
      state().runCommand({
        pluginId: "sample-plugin",
        actionId: "bad",
        sessionId: "",
      }),
    ).resolves.toEqual({ ok: false, message: "refused" });
    expect(state().dataRevision["sample-plugin"]).toBe(2);

    vi.mocked(api.setPluginSetting).mockRejectedValueOnce("bad value");
    await expect(
      state().setSetting("sample-plugin", "speed", 99),
    ).resolves.toEqual({ ok: false, message: "bad value" });
    expect(state().dataRevision["sample-plugin"]).toBe(2);

    // Independent tracking for another plugin
    vi.mocked(api.invokePluginAction).mockResolvedValueOnce("done");
    await state().runCommand({
      pluginId: "other-plugin",
      actionId: "ping",
      sessionId: "",
    });
    expect(state().dataRevision).toEqual({
      "sample-plugin": 2,
      "other-plugin": 1,
    });
  });

  it("stores and consumes one-shot plugin deep-link targets via settingsEvents", () => {
    expect(consumePendingPluginTarget()).toBeNull();

    requestOpenSettings("plugins", {
      pluginId: "sample-plugin",
      pluginTab: "items",
    });
    expect(consumePendingPluginTarget()).toEqual({
      pluginId: "sample-plugin",
      pluginTab: "items",
    });
    // One-shot: second consume returns null
    expect(consumePendingPluginTarget()).toBeNull();

    // Calling requestOpenSettings without plugin target clears any unconsumed target
    requestOpenSettings("plugins", { pluginId: "sample-plugin" });
    requestOpenSettings("general");
    expect(consumePendingPluginTarget()).toBeNull();

    // Verify CustomEvent carries pluginId and pluginTab when window exists
    const dispatched: CustomEvent<OpenSettingsEventDetail>[] = [];
    const originalWindow = globalThis.window;
    const fakeWindow = {
      dispatchEvent: (event: Event) => {
        dispatched.push(event as CustomEvent<OpenSettingsEventDetail>);
        return true;
      },
    };
    Object.defineProperty(globalThis, "window", {
      value: fakeWindow,
      configurable: true,
    });
    try {
      requestOpenSettings("plugins", {
        pluginId: "sample-plugin",
        pluginTab: "catalog",
      });
      expect(dispatched).toHaveLength(1);
      expect(dispatched[0].type).toBe(OPEN_SETTINGS_EVENT);
      expect(dispatched[0].detail).toEqual({
        section: "plugins",
        pluginId: "sample-plugin",
        pluginTab: "catalog",
      });
      expect(consumePendingPluginTarget()).toEqual({
        pluginId: "sample-plugin",
        pluginTab: "catalog",
      });
    } finally {
      Object.defineProperty(globalThis, "window", {
        value: originalWindow,
        configurable: true,
      });
    }
  });
});
