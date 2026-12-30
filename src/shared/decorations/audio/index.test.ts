import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActiveDecoration } from "../store";
import { createCompletionAudio } from "./index";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  ordinary: vi.fn(),
  getState: vi.fn(),
  subscribe: vi.fn(),
}));

vi.mock("../store", () => ({
  getDecorationState: mocks.getState,
  subscribeDecorationState: mocks.subscribe,
}));
vi.mock("../ipc", () => ({ readDecorationResource: mocks.read }));
vi.mock(
  "@/shared/notifications/notificationSounds",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/shared/notifications/notificationSounds")
    >()),
    playNotificationSound: mocks.ordinary,
  }),
);

const sound = "flock-sounds-4.mp3";
const key = {
  pluginId: "paper-demo",
  contributionId: "paper",
  activationId: "17",
  revision: "31",
};
const pack: ActiveDecoration["pack"] = {
  id: "blue",
  format: "DecorationPack/1",
  images: [],
  curves: [],
  scenes: [],
  slots: [
    {
      slot: "toast-card",
      light: { line: [1, 0, 0, 1], tint: [1, 0, 0, 1] },
      dark: { line: [0, 0, 0, 1], tint: [0, 0, 0, 1] },
    },
  ],
  completion: { id: "pair", cues: ["first", "second"] },
};
const initial: ActiveDecoration = {
  key,
  pack,
  packId: pack.id,
  nextChangeMs: null,
  controls: {
    soundEnabled: true,
    volume: 0.5,
    intensity: 0,
    atmosphere: false,
    surfaceDecoration: false,
    avatarDecoration: false,
    rareScenes: false,
    minMinutes: 5,
    maxMinutes: 10,
  },
};
const revision = { ...initial, key: { ...key, revision: "32" } };
const muted = { ...initial, controls: { ...initial.controls, volume: 0 } };
const disabled = {
  ...initial,
  controls: { ...initial.controls, soundEnabled: false },
};
const other = { ...revision, packId: "green", pack: { ...pack, id: "green" } };

describe("completion audio", () => {
  const revoke = vi.fn();
  const create = vi.fn(() => "blob:host");
  const play = vi.fn();
  const players: Player[] = [];
  class Player {
    volume = 1;
    pause = vi.fn();
    removeAttribute = vi.fn();
    load = vi.fn();
    onended?: () => void;
    onerror?: () => void;
    play = play;
    constructor(readonly url: string) {
      players.push(this);
    }
  }
  let audio: ReturnType<typeof createCompletionAudio>;
  let update: () => void;
  const unsubscribe = vi.fn();
  function publish(active: ActiveDecoration | null) {
    mocks.getState.mockReturnValue({ active });
    update();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    players.length = 0;
    vi.stubGlobal("Audio", Player);
    vi.stubGlobal("URL", { createObjectURL: create, revokeObjectURL: revoke });
    mocks.read.mockResolvedValue(new ArrayBuffer(48));
    mocks.subscribe.mockImplementation((listener) => {
      update = listener;
      return unsubscribe;
    });
    audio = createCompletionAudio();
    publish(initial);
  });
  afterEach(() => {
    audio.dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("rotates across channels and revisions, resets only for a new list, set or activation", async () => {
    audio.inApp(sound);
    await Promise.resolve();
    await Promise.resolve();
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith(key, "cue", "first");
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ type: "audio/wav" }),
    );
    expect(players[0]).toMatchObject({ url: "blob:host", volume: 0.5 });
    publish(revision);
    expect(audio.desktop(sound)).toEqual({
      sound: null,
      decorationCue: { key: revision.key, id: "second" },
    });
    publish(other);
    expect(audio.desktop(sound).decorationCue?.id).toBe("first");
    publish({ ...other, key: { ...key, activationId: "18" } });
    expect(audio.desktop(sound).decorationCue?.id).toBe("first");
    publish({
      ...initial,
      pack: { ...pack, completion: { id: "new", cues: ["first", "second"] } },
    });
    expect(audio.desktop(sound).decorationCue?.id).toBe("first");
    publish({
      ...initial,
      pack: { ...pack, completion: { id: "new", cues: ["second", "first"] } },
    });
    expect(audio.desktop(sound).decorationCue?.id).toBe("second");
    expect(play).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    disabled,
    { ...initial, nextChangeMs: Date.now() - 1 },
    { ...initial, pack: { ...pack, completion: null } },
    { ...muted, pack: { ...pack, completion: null } },
  ])("keeps ordinary choices without an eligible set %#", (active) => {
    publish(active);
    audio.inApp(sound);
    expect(mocks.ordinary).toHaveBeenCalledExactlyOnceWith(sound);
    expect(audio.desktop(sound)).toEqual({ sound, decorationCue: null });
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("keeps silence and the cursor on mute or a silent channel", () => {
    audio.inApp("silent");
    expect(audio.desktop("silent")).toEqual({
      sound: null,
      decorationCue: null,
    });
    mocks.getState.mockReturnValue({ active: initial, resuming: true });
    audio.inApp(sound);
    expect(audio.desktop(sound)).toEqual({ sound: null, decorationCue: null });
    publish(muted);
    audio.inApp(sound);
    expect(audio.desktop(sound)).toEqual({ sound: null, decorationCue: null });
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.ordinary).not.toHaveBeenCalled();
    publish(initial);
    expect(audio.desktop(sound).decorationCue?.id).toBe("first");
  });

  it("reissues an unfinished read without rotating or replaying a stale response", async () => {
    let finish!: (bytes: ArrayBuffer) => void;
    const pending = new Promise<ArrayBuffer>((resolve) => {
      finish = resolve;
    });
    mocks.read.mockReturnValueOnce(pending);
    audio.inApp(sound);
    publish(revision);
    publish({ ...revision, controls: { ...initial.controls, volume: 0.25 } });
    finish(new ArrayBuffer(48));
    await pending;
    expect(mocks.read.mock.calls).toEqual([
      [key, "cue", "first"],
      [revision.key, "cue", "first"],
    ]);
    expect(play).toHaveBeenCalledTimes(1);
    expect(players[0].volume).toBe(0.25);
    expect(audio.desktop(sound).decorationCue?.id).toBe("second");
  });

  it.each([
    null,
    disabled,
    muted,
    other,
  ])("cancels pending and playing cues on revocation %#", async (active) => {
    audio.inApp(sound);
    await Promise.resolve();
    audio.inApp(sound);
    publish(active);
    publish(initial);
    await Promise.resolve();
    expect(play).toHaveBeenCalledTimes(1);
    expect(players[0].pause).toHaveBeenCalledOnce();
    expect(players[0].removeAttribute).toHaveBeenCalledWith("src");
    expect(players[0].load).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:host");
    expect(mocks.ordinary).not.toHaveBeenCalled();
  });

  it("updates a retained player and releases on completion or teardown", async () => {
    audio.inApp(sound);
    await Promise.resolve();
    await Promise.resolve();
    publish({ ...revision, controls: { ...initial.controls, volume: 0.2 } });
    expect(players[0].volume).toBe(0.2);
    expect(players[0].pause).not.toHaveBeenCalled();
    players[0].onended?.();
    expect(revoke).toHaveBeenCalledOnce();
    audio.inApp(sound);
    await Promise.resolve();
    audio.dispose();
    expect(players[1].pause).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("reports media rejection once without exposing the error or playing another sound", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    play.mockRejectedValueOnce(new Error("private"));
    audio.inApp(sound);
    await Promise.resolve();
    players[0].onerror?.();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "The completion cue could not be loaded or played.",
    );
    expect(revoke).toHaveBeenCalledOnce();
    expect(mocks.ordinary).not.toHaveBeenCalled();
  });
});
