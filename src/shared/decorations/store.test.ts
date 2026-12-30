import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { playNotificationSound } from "@/shared/notifications/notificationSounds";
import { createCompletionAudio } from "./audio";
import { readDecorationResource } from "./ipc";
import { getDecorationState, startDecorationSync } from "./store";
import type { Snapshot } from "./contract";

const host = vi.hoisted(() => ({
  listen: vi.fn(),
  invoke: vi.fn(),
  release: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: host.listen }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: host.invoke }));

vi.mock("@/shared/notifications/notificationSounds", () => ({
  SILENT_NOTIFICATION_SOUND: "silent",
  getNotificationSoundResource: (sound: string) => sound,
  playNotificationSound: vi.fn(),
}));

const key = {
  pluginId: "paper-demo",
  contributionId: "paper",
  activationId: "17",
  revision: "31",
};
const controls = {
  atmosphere: true,
  surfaceDecoration: true,
  avatarDecoration: true,
  rareScenes: true,
  soundEnabled: true,
  volume: 0.5,
  intensity: 1,
  minMinutes: 5,
  maxMinutes: 10,
};
const pack = {
  format: "DecorationPack/1",
  id: "blue",
  images: [{ id: "tile", width: 1, height: 1 }],
  curves: [],
  slots: [
    {
      slot: "avatar",
      layers: [
        {
          when: {},
          width: 1,
          height: 1,
          anchor: [0, 0],
          fit: "fixed",
          root: {
            kind: "image",
            image: "tile",
            x: 0,
            y: 0,
            width: 1,
            height: 1,
            source: [0, 0, 1, 1],
          },
        },
      ],
    },
  ],
  scenes: [],
  completion: { id: "pair", cues: ["first", "second"] },
};
function snapshot(
  n = 0,
  revision = "31",
  nextChangeMs: number | null = null,
): Snapshot {
  return {
    sequence: String(9007199254740992n + BigInt(n)),
    active: {
      key: { ...key, revision },
      controls: { ...controls },
      packId: "blue",
      nextChangeMs,
    },
    providers: [
      {
        pluginId: key.pluginId,
        contributionId: key.contributionId,
        status: "active",
        currentLabel: "Blue",
        nextLabel: null,
        nextChangeMs,
        message: null,
      },
    ],
  };
}
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function emit(payload: unknown) {
  host.listen.mock.calls[0][1]({ payload });
}
async function settle() {
  await vi.advanceTimersByTimeAsync(0);
}
let stop: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  host.listen.mockResolvedValue(host.release);
  host.invoke.mockImplementation(async (command: string) => {
    if (command === "plugin_decoration_state") return snapshot();
    if (command === "plugin_decoration_pack") return pack;
    throw new Error("Unexpected command");
  });
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe("decoration state", () => {
  it("audit_fe_13_regression silences both channels while a muted selection loads", async () => {
    const read = deferred();
    const selected = snapshot();
    if (selected.active) selected.active.controls.volume = 0;
    host.invoke
      .mockResolvedValueOnce(selected)
      .mockReturnValueOnce(read.promise);
    const audio = createCompletionAudio();
    stop = startDecorationSync();
    try {
      await settle();
      const silent = () => {
        audio.inApp("flock-sounds-4.mp3");
        expect(audio.desktop("flock-sounds-4.mp3")).toEqual({
          sound: null,
          decorationCue: null,
        });
        expect(playNotificationSound).not.toHaveBeenCalled();
        expect(host.invoke).toHaveBeenCalledTimes(2);
      };
      expect(getDecorationState().active).toBeNull();
      silent();
      read.resolve(pack);
      await settle();
      expect(getDecorationState().active?.pack).toEqual(pack);
      silent();
    } finally {
      audio.dispose();
    }
  });

  it("audit_fe_13_control drops a pending mute when another selection wins", async () => {
    const read = deferred();
    const selected = snapshot();
    if (selected.active) selected.active.controls.volume = 0;
    host.invoke
      .mockResolvedValueOnce(selected)
      .mockReturnValueOnce(read.promise);
    stop = startDecorationSync();
    const audio = createCompletionAudio();
    const sound = "flock-sounds-4.mp3";
    try {
      await settle();
      emit({ ...snapshot(1), active: null, providers: [] });
      expect(audio.desktop(sound).sound).toBe(sound);
      emit(snapshot(2, "32"));
      read.resolve(pack);
      await settle();
      expect(audio.desktop(sound).decorationCue?.key.revision).toBe("32");
    } finally {
      audio.dispose();
    }
  });

  it("listens first, ignores stale reads and shares one listener until final teardown", async () => {
    const read = deferred();
    host.invoke.mockReturnValueOnce(read.promise);
    stop = startDecorationSync();
    const release = startDecorationSync();
    expect(host.invoke).not.toHaveBeenCalled();
    await settle();
    emit(snapshot(1, "32"));
    read.resolve(snapshot());
    await settle();
    release();
    release();
    expect(host.release).not.toHaveBeenCalled();
    expect(getDecorationState().active?.key.revision).toBe("32");
    stop();
    expect(host.release).toHaveBeenCalledOnce();
    expect(getDecorationState().active).toBeNull();
  });
  it("applies controls immediately and atomically rebinds without a pack fetch", async () => {
    stop = startDecorationSync();
    await settle();
    const retained = getDecorationState().active?.pack;
    expect(retained).toEqual(pack);
    const resolving = snapshot(1);
    resolving.providers[0] = {
      ...resolving.providers[0],
      status: "resolving",
      currentLabel: null,
    };
    if (resolving.active) resolving.active.controls.intensity = 0;
    emit(resolving);
    expect(getDecorationState().active?.controls.intensity).toBe(0);
    emit(snapshot(2, "33"));
    emit(snapshot(1));
    emit(snapshot(2, "34"));
    expect(getDecorationState().active?.key.revision).toBe("33");
    expect(getDecorationState().active?.pack).toBe(retained);
    expect(host.invoke).toHaveBeenCalledTimes(2);
  });
  it("clears on a sequence gap and reloads even if the exact key reappears", async () => {
    stop = startDecorationSync();
    await settle();
    const old = getDecorationState().active?.pack;
    host.invoke.mockResolvedValueOnce(snapshot(3));
    emit(snapshot(3));
    expect(getDecorationState().active).toBeNull();
    await settle();
    expect(getDecorationState().active?.pack).toEqual(pack);
    expect(getDecorationState().active?.pack).not.toBe(old);
  });
  it("discards a late pack after an activation replacement and clears on malformed state", async () => {
    const first = deferred();
    host.invoke
      .mockResolvedValueOnce(snapshot())
      .mockReturnValueOnce(first.promise);
    stop = startDecorationSync();
    await settle();
    const next = snapshot(1);
    if (next.active) next.active.key.activationId = "18";
    emit(next);
    await settle();
    first.resolve(null);
    await settle();
    expect(getDecorationState().active?.key.activationId).toBe("18");
    emit({ ...snapshot(2), extra: true });
    expect(getDecorationState()).toMatchObject({
      active: null,
      error: "invalid",
    });
  });
  it("expires during a refresh and refuses a pack mismatch", async () => {
    const due = Date.now() + 100;
    host.invoke.mockResolvedValueOnce(snapshot(0, "31", due));
    stop = startDecorationSync();
    await settle();
    const next = snapshot(1, "31", due);
    next.providers[0] = {
      ...next.providers[0],
      status: "resolving",
      currentLabel: null,
      nextChangeMs: null,
    };
    emit(next);
    expect(getDecorationState().active).not.toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    expect(getDecorationState().active).toBeNull();
    host.invoke.mockResolvedValueOnce({ ...pack, id: "wrong" });
    emit(snapshot(2, "32"));
    await settle();
    expect(getDecorationState()).toMatchObject({
      active: null,
      error: "invalid",
    });
  });
  it("pauses on resume and releases the pack when the native check fails", async () => {
    stop = startDecorationSync();
    await settle();
    host.invoke.mockRejectedValueOnce(new Error("offline"));
    window.dispatchEvent(new Event("pageshow"));
    expect(getDecorationState().resuming).toBe(true);
    await settle();
    expect(getDecorationState()).toMatchObject({
      active: null,
      error: "unavailable",
    });
  });
  it("ignores callbacks after teardown, even while attaching the listener", async () => {
    const attach = deferred();
    host.listen.mockReturnValueOnce(attach.promise);
    stop = startDecorationSync();
    stop();
    attach.resolve(host.release);
    await settle();
    emit(snapshot());
    expect(host.invoke).not.toHaveBeenCalled();
    expect(host.release).toHaveBeenCalledOnce();
  });
});

describe("resource IPC", () => {
  it("restricts a read to a referenced id, its kind, opt-in and the live revision", async () => {
    stop = startDecorationSync();
    await settle();
    await expect(readDecorationResource(key, "cue", "tile")).rejects.toThrow();
    await expect(
      readDecorationResource(key, "image", "../tile"),
    ).rejects.toThrow();
    const next = snapshot(1, "32");
    if (next.active) next.active.controls.soundEnabled = false;
    emit(next);
    await expect(
      readDecorationResource(key, "image", "tile"),
    ).rejects.toThrow();
    await expect(
      readDecorationResource({ ...key, revision: "32" }, "cue", "first"),
    ).rejects.toThrow();
    expect(host.invoke).toHaveBeenCalledTimes(2);
  });
  it("never returns bytes after revocation or a temporary mute", async () => {
    stop = startDecorationSync();
    await settle();
    const first = deferred();
    host.invoke.mockReturnValueOnce(first.promise);
    const result = readDecorationResource(key, "cue", "first");
    const muted = snapshot(1);
    if (muted.active) muted.active.controls.volume = 0;
    emit(muted);
    emit(snapshot(2));
    first.resolve(new ArrayBuffer(48));
    await expect(result).rejects.toThrow("Stale");
    host.invoke.mockResolvedValueOnce([1, 2, 3]);
    await expect(readDecorationResource(key, "image", "tile")).rejects.toThrow(
      "Invalid",
    );
  });
  it("accepts a PNG matching the selected dimensions and rejects the wrong size", async () => {
    stop = startDecorationSync();
    await settle();
    const raw = atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==",
    );
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0)).buffer;
    host.invoke.mockResolvedValue(bytes);
    await expect(readDecorationResource(key, "image", "tile")).resolves.toBe(
      bytes,
    );
    new DataView(bytes).setUint32(16, 2);
    await expect(readDecorationResource(key, "image", "tile")).rejects.toThrow(
      "Invalid",
    );
  });
  it("accepts canonical PCM and rejects inconsistent lengths", async () => {
    stop = startDecorationSync();
    await settle();
    const bytes = new ArrayBuffer(48);
    const view = new DataView(bytes);
    [
      0x52494646, 0x28000000, 0x57415645, 0x666d7420, 0x10000000, 0x01000200,
      0x80bb0000, 0x00ee0200, 0x04001000, 0x64617461, 0x04000000,
    ].forEach((v, i) => {
      view.setUint32(i * 4, v);
    });
    host.invoke.mockResolvedValue(bytes);
    await expect(readDecorationResource(key, "cue", "first")).resolves.toBe(
      bytes,
    );
    expect(host.invoke).toHaveBeenLastCalledWith("plugin_decoration_resource", {
      key,
      kind: "cue",
      id: "first",
    });
    view.setUint32(40, 0);
    await expect(readDecorationResource(key, "cue", "first")).rejects.toThrow(
      "Invalid",
    );
  });
});
