import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());
const update = vi.hoisted(() => vi.fn());
const projectRead = vi.hoisted(() => vi.fn());
const projectInit = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/flockStore", () => ({ readFlockDocument: read }));
vi.mock("@/shared/api/invokeWithStartupRetry", () => ({
  invokeWithStartupRetry: update,
}));
vi.mock("@/shared/api/projectStore", () => ({
  readProjectDocument: projectRead,
  initializeProjectContext: projectInit,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

let disk: Record<string, unknown>;
let addListener: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  localStorage.clear();
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
    writable: true,
  });
  disk = {};
  read.mockImplementation(async () => JSON.stringify(disk));
  projectRead.mockResolvedValue(null);
  projectInit.mockResolvedValue(undefined);
  update.mockImplementation(
    async (
      _command: string,
      {
        patch,
        onlyMissing,
      }: { patch: Record<string, unknown>; onlyMissing?: boolean },
    ) => {
      for (const [name, value] of Object.entries(patch)) {
        if (onlyMissing && name in disk) continue;
        if (value === null) delete disk[name];
        else disk[name] = value;
      }
    },
  );
  addListener = vi.spyOn(window, "addEventListener");
});

afterEach(() => {
  for (const [name, listener] of addListener.mock.calls)
    window.removeEventListener(name, listener);
  delete window.__TAURI_INTERNALS__;
  vi.restoreAllMocks();
});

describe("Flock root settings", () => {
  it("audit_fe_12_regression coalesces overlapping reads and waits for the trailing value", async () => {
    const prefs = await import("./rootSettings");
    await prefs.initializeRootSettings();
    let resolve!: (value: string) => void;
    const delayed = new Promise<string>((done) => {
      resolve = done;
    });
    read.mockClear().mockReturnValueOnce(delayed);
    const first = prefs.refreshRootSettings();
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    disk.locale = "es";
    const second = prefs.refreshRootSettings();
    const third = prefs.refreshRootSettings();
    prefs
      .getPreferenceStorage()
      ?.setItem("flock:notifications", '{"enabled":true}');
    resolve('{"locale":"en"}');
    await Promise.all([first, second, third]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(prefs.getPreferenceStorage()?.getItem("flock:locale")).toBe("es");
    expect(prefs.getPreferenceStorage()?.getItem("flock:notifications")).toBe(
      '{"enabled":true}',
    );
  });
  it("audit_fe_16_regression moves only the chosen disclosure after the root write succeeds", async () => {
    const prefs = await import("./rootSettings");
    await prefs.initializeRootSettings();
    const legacy = "flock:sidebar:preview-expanded:p/v";
    localStorage.setItem(legacy, "false");
    update.mockRejectedValueOnce(new Error("read only"));
    await expect(prefs.saveSidebarDisclosure("p/v")).rejects.toThrow(
      "read only",
    );
    expect(localStorage.getItem(legacy)).toBe("false");
    expect(prefs.sidebarExpanded("p/v")).toBe(true);
    await prefs.refreshRootSettings();
    await prefs.saveSidebarDisclosure("p/v");
    expect(localStorage.getItem(legacy)).toBeNull();
    expect(disk["sidebar-disclosures"]).toEqual({ "p/v": false });
  });
  it("names every browser-era preference key with the flock: prefix", async () => {
    const settings = await import("./rootSettings");
    const storage = settings.getPreferenceStorage();
    const gooseNamed = new Map([
      ["trusted-domains", "goose_trusted_domains"],
      ["theme-mode", "goose-theme-mode"],
      ["primary-color", "goose-primary-color"],
      ["zoom-level", "goose-zoom-level"],
    ]);
    const keys = settings.PREFERENCE_KEYS.map((_, index) =>
      storage?.key(index),
    );
    expect(keys).toEqual(
      settings.PREFERENCE_KEYS.map(
        (name) => gooseNamed.get(name) ?? `flock:${name}`,
      ),
    );
    expect(storage?.key(settings.PREFERENCE_KEYS.length)).toBeNull();
  });

  it("adopts a preference the previous product left in the browser", async () => {
    // main.tsx runs the legacy storage migration before this module loads,
    // so the previous product's `<old>:locale` is read as `flock:locale`.
    // The old name is spelled in halves so a rename sweep cannot rewrite it.
    const previous = ["dis", "till"].join("");
    localStorage.setItem(`${previous}:locale`, "es");
    localStorage.setItem(`${previous}:sidebar:layout`, "unchanged");
    const { migrateLegacyStorage } = await import(
      "@/app/lib/legacyStorageMigration"
    );
    migrateLegacyStorage(localStorage);
    const settings = await import("./rootSettings");
    await settings.initializeRootSettings();
    expect(disk).toEqual({ locale: "es" });
    expect(settings.getPreferenceStorage()?.getItem("flock:locale")).toBe("es");
    expect(localStorage.getItem("flock:locale")).toBeNull();
    expect(localStorage.getItem(`${previous}:locale`)).toBeNull();
    expect(localStorage.getItem("flock:sidebar:layout")).toBe("unchanged");
  });

  it("audit_fe_12_control reads once when idle and reports a failed trailing read to every caller", async () => {
    const prefs = await import("./rootSettings");
    await prefs.initializeRootSettings();
    read.mockClear();
    disk.locale = "en";
    await prefs.refreshRootSettings();
    expect(read).toHaveBeenCalledTimes(1);

    read
      .mockResolvedValueOnce('{"locale":"es"}')
      .mockRejectedValueOnce(new Error("offline"));
    const results = await Promise.allSettled([
      prefs.refreshRootSettings(),
      prefs.refreshRootSettings(),
    ]);
    expect(read).toHaveBeenCalledTimes(3);
    expect(results).toEqual([
      { status: "rejected", reason: new Error("offline") },
      { status: "rejected", reason: new Error("offline") },
    ]);
    expect(prefs.getPreferenceStorage()?.getItem("flock:locale")).toBe("en");
  });

  it("audit_fe_16_control keeps a root override and migrates only the other selected view", async () => {
    const prefs = await import("./rootSettings");
    disk["sidebar-disclosures"] = { "p/v": true };
    await prefs.initializeRootSettings();
    const legacy = "flock:sidebar:preview-expanded:";
    for (const view of ["p/v", "p/desk", "other/view"])
      localStorage.setItem(legacy + view, "false");
    await prefs.saveSidebarDisclosure("p/v");
    await prefs.saveSidebarDisclosure("p/desk");
    expect(disk["sidebar-disclosures"]).toEqual({
      "p/v": true,
      "p/desk": false,
    });
    expect(localStorage.getItem(`${legacy}p/desk`)).toBeNull();
    expect(localStorage.getItem(`${legacy}other/view`)).toBe("false");
    disk = {};
    await prefs.refreshRootSettings();
    expect(prefs.sidebarExpanded("p/desk")).toBe(true);
  });

  it("keeps a write accepted while a stale disk refresh is in flight", async () => {
    const settings = await import("./rootSettings");
    await settings.initializeRootSettings();
    let resolveRead!: (raw: string) => void;
    read.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveRead = resolve;
        }),
    );
    const refresh = settings.refreshRootSettings();
    await vi.waitFor(() => expect(resolveRead).toBeDefined());
    settings.getPreferenceStorage()?.setItem("flock:locale", "es");
    await settings.flushRootSettings();
    resolveRead('{"locale":"en"}');
    await refresh;
    expect(settings.getPreferenceStorage()?.getItem("flock:locale")).toBe("es");
    expect(disk.locale).toBe("es");
  });
  it("migrates browser preferences once, preserving disk values and UI state", async () => {
    disk = { locale: "es", custom: { retained: true } };
    localStorage.setItem("flock:locale", "en");
    localStorage.setItem("flock:notifications", '{"enabled":false}');
    localStorage.setItem("flock:sidebar:layout", "unchanged");
    const settings = await import("./rootSettings");
    await settings.initializeRootSettings();
    expect(disk).toEqual({
      locale: "es",
      custom: { retained: true },
      notifications: { enabled: false },
    });
    expect(settings.getPreferenceStorage()?.getItem("flock:locale")).toBe("es");
    expect(localStorage.getItem("flock:notifications")).toBeNull();
    expect(localStorage.getItem("flock:sidebar:layout")).toBe("unchanged");
    await settings.initializeRootSettings();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it.each([
    {},
    { "seasonal-themes:v1": { mode: "off" } },
  ])("leaves previous appearance choices intact for rollback with %o", async (previous) => {
    disk = { ...previous };
    const legacyKey = "flock:seasonal-themes:v1";
    const browser = '{"mode":"automatic"}';
    localStorage.setItem(legacyKey, browser);
    localStorage.setItem("flock:locale", "es");

    const settings = await import("./rootSettings");
    await settings.initializeRootSettings();

    expect(update).toHaveBeenCalledExactlyOnceWith("update_flock_settings", {
      patch: { locale: "es" },
      onlyMissing: true,
    });
    expect(disk).toEqual({ ...previous, locale: "es" });
    expect(localStorage.getItem(legacyKey)).toBe(browser);
  });

  it("exposes hydrated settings when it notifies storage listeners", async () => {
    const notifications = { enabled: false };
    disk = { notifications };
    const settings = await import("./rootSettings");
    const storage = settings.getPreferenceStorage();
    const onStorage = vi.fn((event: StorageEvent) => ({
      key: event.key,
      value: storage?.getItem("flock:notifications"),
    }));
    window.addEventListener("storage", onStorage);

    expect(storage?.getItem("flock:notifications")).toBeNull();
    await settings.initializeRootSettings();

    expect(read).toHaveBeenCalledWith("settings.json");
    expect(onStorage).toHaveReturnedWith({
      key: null,
      value: JSON.stringify(notifications),
    });
  });

  it("keeps the browser copy when migration fails and retries on the next start attempt", async () => {
    localStorage.setItem("flock:locale", "es");
    update.mockRejectedValueOnce(new Error("disk unavailable"));
    const settings = await import("./rootSettings");
    await expect(settings.initializeRootSettings()).rejects.toThrow(
      "disk unavailable",
    );
    expect(localStorage.getItem("flock:locale")).toBe("es");
    await settings.initializeRootSettings();
    expect(disk.locale).toBe("es");
    expect(localStorage.getItem("flock:locale")).toBeNull();
  });

  it("does not overwrite malformed operator settings", async () => {
    localStorage.setItem("flock:locale", "es");
    read.mockResolvedValueOnce("not JSON");
    const settings = await import("./rootSettings");
    await expect(settings.initializeRootSettings()).rejects.toThrow();
    expect(update).not.toHaveBeenCalled();
    expect(localStorage.getItem("flock:locale")).toBe("es");
  });

  it("writes only changed keys and keeps an unrelated edit from another window", async () => {
    const settings = await import("./rootSettings");
    await settings.initializeRootSettings();
    disk.locale = "es";
    settings
      .getPreferenceStorage()
      ?.setItem("flock:notifications", '{"enabled":false}');
    await settings.flushRootSettings();
    expect(disk).toEqual({ locale: "es", notifications: { enabled: false } });
    expect(localStorage.getItem("flock:notifications")).toBeNull();
  });

  it("retries failed writes without dropping earlier changed keys", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const settings = await import("./rootSettings");
    await settings.initializeRootSettings();
    update.mockRejectedValue(new Error("offline"));
    settings.getPreferenceStorage()?.setItem("flock:locale", "es");
    await expect(settings.flushRootSettings()).rejects.toThrow("offline");
    update.mockImplementation(async (_command, { patch }) => {
      Object.assign(disk, patch);
    });
    await settings.flushRootSettings();
    expect(disk).toEqual({ locale: "es" });
    settings
      .getPreferenceStorage()
      ?.setItem("flock:notifications", '{"enabled":false}');
    await settings.flushRootSettings();
    expect(disk).toEqual({ locale: "es", notifications: { enabled: false } });
  });

  it("merges the selected project's overrides without leaking them into another project", async () => {
    disk = { "style-guidelines": { prompt: "Global" }, locale: "es" };
    projectRead.mockImplementation(async (root: string) =>
      root === "C:/project-a"
        ? '{"style-guidelines":{"prompt":"Project A"}}'
        : null,
    );
    const settings = await import("./rootSettings");
    expect(await settings.readEffectiveSettings("C:/project-a")).toEqual({
      "style-guidelines": { prompt: "Project A" },
      locale: "es",
    });
    expect(await settings.readEffectiveSettings("C:/project-b")).toEqual(disk);
    expect(await settings.readEffectiveSettings()).toEqual(disk);
    expect(projectInit).toHaveBeenCalledWith("C:/project-a");
    expect(update).not.toHaveBeenCalled();
  });

  it("encodes an unchanged object value once, however often it is read", async () => {
    disk = { "chat-workspace-metadata": { s1: { workingDir: "C:/a" } } };
    const settings = await import("./rootSettings");
    await settings.initializeRootSettings();
    const storage = settings.getPreferenceStorage();
    const key = "flock:chat-workspace-metadata";
    const stringify = vi.spyOn(JSON, "stringify");
    const first = storage?.getItem(key);
    const second = storage?.getItem(key);
    const third = storage?.getItem(key);
    const encodes = stringify.mock.calls.length;
    stringify.mockRestore();
    expect(encodes).toBe(1);
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(JSON.parse(first ?? "null")).toEqual({
      s1: { workingDir: "C:/a" },
    });

    // A write replaces the value, so the next read encodes the new one.
    storage?.setItem(key, '{"s1":{"workingDir":"C:/b"}}');
    expect(JSON.parse(storage?.getItem(key) ?? "null")).toEqual({
      s1: { workingDir: "C:/b" },
    });
    await settings.flushRootSettings();

    // So does a refresh that picked up another window's edit.
    disk["chat-workspace-metadata"] = { s1: { workingDir: "C:/c" } };
    await settings.refreshRootSettings();
    expect(JSON.parse(storage?.getItem(key) ?? "null")).toEqual({
      s1: { workingDir: "C:/c" },
    });
  });

  it("rereads manual file edits before the next effective-settings read", async () => {
    const settings = await import("./rootSettings");
    await settings.initializeRootSettings();
    disk = { "style-guidelines": { prompt: "Edited in a text editor" } };
    expect(await settings.readEffectiveSettings()).toEqual(disk);
  });
});
