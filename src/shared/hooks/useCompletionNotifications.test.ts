import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@/features/chat/stores/chatStore";
import {
  SEASONAL_EVENT_IDS,
  SEASONAL_STORAGE_KEY,
  updateSeasonalPreferences,
} from "@/shared/seasonal";
import {
  type ChatState,
  INITIAL_SESSION_CHAT_RUNTIME,
  INITIAL_TOKEN_STATE,
  type SessionChatRuntime,
} from "@/shared/types/chat";
import { useCompletionNotifications } from "./useCompletionNotifications";

const mocks = vi.hoisted(() => ({
  getNotificationPrefs: vi.fn(),
  showCompletionNotificationToast: vi.fn(),
  invoke: vi.fn(),
  onFocusChanged: vi.fn(),
  playNotificationSound: vi.fn(),
  reportRendererError: vi.fn(),
}));

vi.mock("@/app/lib/rendererDiagnostics", () => ({
  reportRendererError: mocks.reportRendererError,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onFocusChanged: mocks.onFocusChanged }),
}));

vi.mock("@/features/settings/lib/notificationPrefs", () => ({
  getNotificationPrefs: mocks.getNotificationPrefs,
}));

vi.mock("@/shared/notifications/CompletionNotificationToast", () => ({
  showCompletionNotificationToast: mocks.showCompletionNotificationToast,
}));

vi.mock(
  "@/shared/notifications/notificationSounds",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/shared/notifications/notificationSounds")
    >()),
    playNotificationSound: mocks.playNotificationSound,
  }),
);

vi.mock("@/shared/assistive-ux/runtime", () => ({
  recordAssistiveMomentAccepted: () => {},
  recordAssistiveMomentShown: () => {},
  shouldShowAssistiveMoment: () => false,
}));

function runtime(
  chatState: ChatState,
  overrides: Partial<SessionChatRuntime> = {},
): SessionChatRuntime {
  return {
    ...INITIAL_SESSION_CHAT_RUNTIME,
    tokenState: { ...INITIAL_TOKEN_STATE },
    chatState,
    ...overrides,
  };
}

function setRuntime(sessionId: string, next: SessionChatRuntime): void {
  useChatStore.setState((state) => ({
    sessionStateById: { ...state.sessionStateById, [sessionId]: next },
  }));
}

describe("useCompletionNotifications", () => {
  beforeEach(() => {
    localStorage.removeItem(SEASONAL_STORAGE_KEY);
    mocks.getNotificationPrefs.mockReturnValue({
      enabled: true,
      inApp: true,
      desktop: false,
      inAppSound: "flock-sounds-4.mp3",
      desktopSound: "silent",
    });
    useChatStore.setState({
      messagesBySession: {},
      sessionStateById: {},
      activeSessionId: null,
      isViewingActiveSession: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.removeItem(SEASONAL_STORAGE_KEY);
    localStorage.removeItem("flock:notifications");
    vi.clearAllMocks();
    delete window.__TAURI_INTERNALS__;
  });

  function captureAudio() {
    const play = vi.fn().mockResolvedValue(undefined);
    const clips: { url: string; volume: number }[] = [];
    vi.stubGlobal(
      "Audio",
      class extends EventTarget {
        volume = 1;
        play = play;
        constructor(readonly url: string) {
          super();
          clips.push(this);
        }
      },
    );
    return { clips, play };
  }

  const AUDIO_DIR = "src/shared/seasonal/audio";

  /** Serves the bundled cues from disk, as the app's asset origin does. */
  function serveCues(status = 200) {
    const fetchCue = vi.fn(async (url: string) => {
      const wav = await readFile(`${AUDIO_DIR}/${basename(url)}`);
      return new Response(new Uint8Array(wav), { status });
    });
    vi.stubGlobal("fetch", fetchCue);
    return fetchCue;
  }

  async function renderInBackground() {
    window.__TAURI_INTERNALS__ = {};
    let focusListener: ((event: { payload: boolean }) => void) | undefined;
    mocks.onFocusChanged.mockImplementation(
      async (listener: (event: { payload: boolean }) => void) => {
        focusListener = listener;
        return () => {};
      },
    );
    mocks.invoke.mockResolvedValue(undefined);
    renderHook(() => useCompletionNotifications(() => {}));
    await vi.waitFor(() => expect(focusListener).toBeDefined());
    const setFocused = (focused: boolean) =>
      focusListener?.({ payload: focused });
    setFocused(false);
    return setFocused;
  }

  async function useDecemberNotificationSettings(soundEnabled: boolean) {
    const { getNotificationPrefs } = await vi.importActual<
      typeof import("@/features/settings/lib/notificationPrefs")
    >("@/features/settings/lib/notificationPrefs");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-23T12:00:00-08:00"));
    localStorage.setItem(
      "flock:notifications",
      JSON.stringify({
        inAppSound: "berd-sounds-4.mp3",
        desktopSound: "berd-sounds-4.mp3",
      }),
    );
    mocks.getNotificationPrefs.mockImplementation(getNotificationPrefs);
    updateSeasonalPreferences({ mode: "automatic", soundEnabled, volume: 0.5 });
  }

  it.each([
    false,
    true,
  ])("plays the expected Dec 23 Pacific in-app cue with seasonal sound enabled=%s", async (soundEnabled) => {
    await useDecemberNotificationSettings(soundEnabled);
    const { clips, play } = captureAudio();
    renderHook(() => useCompletionNotifications(() => {}));
    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    if (soundEnabled) {
      expect(clips).toEqual([
        expect.objectContaining({
          url: expect.stringContaining("/christmas-and-new-year-"),
          volume: 0.5,
        }),
      ]);
      expect(play).toHaveBeenCalledTimes(1);
      expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    } else {
      expect(clips).toHaveLength(0);
      expect(mocks.playNotificationSound).toHaveBeenCalledExactlyOnceWith(
        "flock-sounds-4.mp3",
      );
    }
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("uses the updated occasion and volume for an already pending session", () => {
    const { clips, play } = captureAudio();
    updateSeasonalPreferences({
      mode: "manual",
      manualEvent: "halloween",
      soundEnabled: true,
    });
    renderHook(() => useCompletionNotifications(() => {}));
    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("waiting"));

    expect(clips).toHaveLength(0);
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();

    act(() =>
      updateSeasonalPreferences({ manualEvent: "sakura", volume: 0.25 }),
    );
    setRuntime("s1", runtime("idle"));

    expect(clips).toHaveLength(1);
    expect(clips[0]).toMatchObject({
      url: expect.stringContaining("sakura.wav"),
      volume: 0.25,
    });
    expect(play).toHaveBeenCalledTimes(1);
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    expect(mocks.showCompletionNotificationToast).toHaveBeenCalledTimes(1);
  });

  it("uses the new automatic occasion after a calendar boundary", () => {
    const { clips } = captureAudio();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 8, 30, 23, 59, 59));
    updateSeasonalPreferences({ mode: "automatic", soundEnabled: true });
    renderHook(() => useCompletionNotifications(() => {}));
    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("waiting"));
    act(() => vi.advanceTimersByTime(1000));
    setRuntime("s1", runtime("idle"));

    expect(clips).toHaveLength(1);
    expect(clips[0]?.url).toContain("halloween.wav");
  });

  it.each(SEASONAL_EVENT_IDS)("plays the completion cue for %s", (id) => {
    const { clips, play } = captureAudio();
    updateSeasonalPreferences({
      mode: "manual",
      manualEvent: id,
      soundEnabled: true,
    });
    renderHook(() => useCompletionNotifications(() => {}));
    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    expect(clips).toHaveLength(1);
    expect(clips[0]?.url).toMatch(new RegExp(`/${id}(-[a-z-]+)?\\.wav$`));
    expect(play).toHaveBeenCalledTimes(1);
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    expect(mocks.showCompletionNotificationToast).toHaveBeenCalledTimes(1);
  });

  it.each([
    { mode: "manual", manualEvent: "sakura", soundEnabled: false },
    { mode: "off", manualEvent: "sakura", soundEnabled: true },
    {
      mode: "manual",
      manualEvent: "sakura",
      optedOut: ["sakura"],
      soundEnabled: true,
    },
    { mode: "automatic", optedOut: SEASONAL_EVENT_IDS, soundEnabled: true },
  ] as const)("keeps the ordinary sound with %o", (preferences) => {
    const { clips } = captureAudio();
    updateSeasonalPreferences(preferences);
    renderHook(() => useCompletionNotifications(() => {}));
    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    expect(clips).toHaveLength(0);
    expect(mocks.playNotificationSound).toHaveBeenCalledExactlyOnceWith(
      "flock-sounds-4.mp3",
    );
    expect(mocks.showCompletionNotificationToast).toHaveBeenCalledTimes(1);
  });

  it.each([
    { enabled: false },
    { inApp: false },
    { inAppSound: "silent" },
    { volume: 0 },
    { foreground: true },
  ])("suppresses completion audio with %o", ({
    volume,
    foreground,
    ...prefs
  }) => {
    const { clips } = captureAudio();
    const defaults = mocks.getNotificationPrefs();
    mocks.getNotificationPrefs.mockReturnValue({ ...defaults, ...prefs });
    updateSeasonalPreferences({
      mode: "manual",
      manualEvent: "winter-wonderland",
      soundEnabled: true,
      volume: volume ?? 0.5,
    });
    renderHook(() => useCompletionNotifications(() => {}));
    if (foreground) {
      useChatStore.setState({
        activeSessionId: "s1",
        isViewingActiveSession: true,
      });
    }
    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    expect(clips).toHaveLength(0);
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    expect(mocks.showCompletionNotificationToast).toHaveBeenCalledTimes(
      prefs.enabled === false || prefs.inApp === false || foreground ? 0 : 1,
    );
  });

  it.each([
    { route: "in the window", focus: [true, true, true] },
    { route: "through the host", focus: [false, false, false] },
    { route: "in the window and through the host", focus: [true, false, true] },
  ])("takes turns between the two Christmas cues $route", async ({ focus }) => {
    mocks.getNotificationPrefs.mockReturnValue({
      ...mocks.getNotificationPrefs(),
      desktop: true,
      desktopSound: "flock-sounds-2.mp3",
    });
    const fetchCue = serveCues();
    const { clips } = captureAudio();

    // Another occasion sounds first, so Christmas starts with its first cue.
    updateSeasonalPreferences({
      mode: "manual",
      manualEvent: "sakura",
      soundEnabled: true,
    });
    renderHook(() => useCompletionNotifications(() => {}));
    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));
    expect(clips).toHaveLength(1);
    cleanup();
    updateSeasonalPreferences({ manualEvent: "christmas-and-new-year" });

    const setFocused = await renderInBackground();
    const complete = async (focused: boolean) => {
      setFocused(focused);
      const [played, sent] = [clips.length, mocks.invoke.mock.calls.length];
      setRuntime("s1", runtime("streaming"));
      setRuntime("s1", runtime("idle"));
      if (focused) {
        expect(clips).toHaveLength(played + 1);
        return basename(clips[played].url);
      }
      await vi.waitFor(() =>
        expect(mocks.invoke).toHaveBeenCalledTimes(sent + 1),
      );
      const file = basename(fetchCue.mock.lastCall?.[0] ?? "");
      const wav = await readFile(`${AUDIO_DIR}/${file}`);
      expect(wav.equals(mocks.invoke.mock.calls[sent][1].cue.wav)).toBe(true);
      return file;
    };

    const heard = [];
    for (const focused of focus) heard.push(await complete(focused));
    expect(heard).toEqual([
      "christmas-and-new-year-silent-night.wav",
      "christmas-and-new-year-sugar-plum.wav",
      "christmas-and-new-year-silent-night.wav",
    ]);
  });

  it("reports a seasonal playback failure and still shows the toast", async () => {
    const { play } = captureAudio();
    const error = new DOMException("Unsupported media", "NotSupportedError");
    play.mockRejectedValueOnce(error);
    updateSeasonalPreferences({
      mode: "manual",
      manualEvent: "christmas-and-new-year",
      soundEnabled: true,
    });
    renderHook(() => useCompletionNotifications(() => {}));
    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    expect(mocks.showCompletionNotificationToast).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(mocks.reportRendererError).toHaveBeenCalledExactlyOnceWith(
        "seasonal_completion_sound_failed",
        error,
        { occasion: "christmas-and-new-year" },
      ),
    );
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
  });

  it("notifies when a chat the operator is not watching finishes its turn", () => {
    renderHook(() => useCompletionNotifications(() => {}));

    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    expect(mocks.showCompletionNotificationToast).toHaveBeenCalledTimes(1);
  });

  it("does not read preferences for runtime writes that leave every chat state alone", () => {
    renderHook(() => useCompletionNotifications(() => {}));
    setRuntime("s1", runtime("streaming"));
    const readsWhileStarting = mocks.getNotificationPrefs.mock.calls.length;

    for (let sample = 1; sample <= 5; sample += 1) {
      setRuntime(
        "s1",
        runtime("streaming", {
          tokenState: { ...INITIAL_TOKEN_STATE, accumulatedTotal: sample },
        }),
      );
    }

    expect(mocks.getNotificationPrefs).toHaveBeenCalledTimes(
      readsWhileStarting,
    );
    expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();
  });

  it("still notifies for a chat that was working before it mounted and paused for permission", () => {
    setRuntime("s1", runtime("streaming"));
    renderHook(() => useCompletionNotifications(() => {}));

    // The first runtime write the hook sees marks the working chat pending,
    // which is what lets the idle after a permission pause notify.
    setRuntime(
      "s1",
      runtime("streaming", {
        tokenState: { ...INITIAL_TOKEN_STATE, accumulatedTotal: 1 },
      }),
    );
    setRuntime("s1", runtime("waiting"));
    setRuntime("s1", runtime("idle"));

    expect(mocks.showCompletionNotificationToast).toHaveBeenCalledTimes(1);
  });

  it("forgets a pending chat whose runtime was removed", () => {
    renderHook(() => useCompletionNotifications(() => {}));
    setRuntime("s1", runtime("streaming"));
    useChatStore.setState({ sessionStateById: {} });

    setRuntime("s1", runtime("waiting"));
    setRuntime("s1", runtime("idle"));

    expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();
  });

  it("hands the host the ordinary sound with Dec 23 seasonal sound off", async () => {
    await useDecemberNotificationSettings(false);
    const fetchCue = serveCues();
    const { clips } = captureAudio();
    await renderInBackground();

    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    // The host opens this chat when the toast is clicked, so the id is the
    // part of the payload the click depends on.
    await vi.waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
        "show_completion_notification",
        {
          body: expect.any(String),
          sessionId: "s1",
          sound: "flock-sounds-4.mp3",
          cue: null,
        },
      ),
    );
    expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();
    expect(fetchCue).not.toHaveBeenCalled();
    expect(clips).toHaveLength(0);
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
  });

  it("hands the host one Christmas cue at the set volume for a Dec 23 background completion", async () => {
    await useDecemberNotificationSettings(true);
    const fetchCue = serveCues();
    const { clips } = captureAudio();
    await renderInBackground();

    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));
    // A runtime write that leaves the chat idle is not another completion.
    setRuntime("s1", runtime("idle", { hasUnread: true }));

    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(1));
    const [command, args] = mocks.invoke.mock.calls[0];
    expect(command).toBe("show_completion_notification");
    expect(args).toEqual({
      body: expect.any(String),
      sessionId: "s1",
      sound: null,
      cue: { wav: expect.any(Uint8Array), volume: 0.5 },
    });
    expect(fetchCue).toHaveBeenCalledTimes(1);
    const file = basename(fetchCue.mock.calls[0][0]);
    expect(file).toMatch(/^christmas-and-new-year-/);
    const christmas = await readFile(`${AUDIO_DIR}/${file}`);
    expect(christmas.equals(args.cue.wav)).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    // The window is behind others: the host plays the cue, because only it
    // can ask Windows whether notifications may make a sound right now.
    expect(clips).toHaveLength(0);
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();
    expect(mocks.reportRendererError).not.toHaveBeenCalled();
  });

  it("reports a cue the host could not play once the toast is up", async () => {
    await useDecemberNotificationSettings(true);
    serveCues();
    await renderInBackground();
    mocks.invoke.mockResolvedValue("no output device");

    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    await vi.waitFor(() =>
      expect(mocks.reportRendererError).toHaveBeenCalledExactlyOnceWith(
        "seasonal_completion_sound_failed",
        "no output device",
        { occasion: "christmas-and-new-year" },
      ),
    );
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });

  it("reports a cue that does not load and still raises the toast", async () => {
    await useDecemberNotificationSettings(true);
    serveCues(404);
    await renderInBackground();

    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    await vi.waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
        "show_completion_notification",
        { body: expect.any(String), sessionId: "s1", sound: null, cue: null },
      ),
    );
    expect(mocks.reportRendererError).toHaveBeenCalledExactlyOnceWith(
      "seasonal_completion_sound_failed",
      expect.any(Error),
      { occasion: "christmas-and-new-year" },
    );
  });

  it.each([
    { preferences: { mode: "off" }, expectedSound: "flock-sounds-2.mp3" },
    {
      preferences: { optedOut: ["christmas-and-new-year"] },
      expectedSound: "flock-sounds-2.mp3",
    },
    { preferences: { volume: 0 }, expectedSound: null },
    { desktopSound: "silent", expectedSound: null },
    { desktop: false, expectedSound: undefined },
    { enabled: false, expectedSound: undefined },
  ] as const)("sends no seasonal cue in the background with %o", async ({
    preferences,
    expectedSound,
    ...prefs
  }) => {
    const fetchCue = serveCues();
    const { clips } = captureAudio();
    updateSeasonalPreferences({
      mode: "manual",
      manualEvent: "christmas-and-new-year",
      soundEnabled: true,
      ...preferences,
    });
    const defaults = mocks.getNotificationPrefs();
    mocks.getNotificationPrefs.mockReturnValue({
      ...defaults,
      desktop: true,
      desktopSound: "flock-sounds-2.mp3",
      ...prefs,
    });
    await renderInBackground();
    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    if (expectedSound === undefined) {
      expect(mocks.invoke).not.toHaveBeenCalled();
    } else {
      await vi.waitFor(() =>
        expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
          "show_completion_notification",
          {
            body: expect.any(String),
            sessionId: "s1",
            sound: expectedSound,
            cue: null,
          },
        ),
      );
    }
    expect(fetchCue).not.toHaveBeenCalled();
    expect(clips).toHaveLength(0);
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();
  });

  it("reports one desktop failure without playing a renderer sound", async () => {
    await useDecemberNotificationSettings(true);
    serveCues();
    const { clips } = captureAudio();
    await renderInBackground();
    const error = new Error("Toast unavailable");
    mocks.invoke.mockRejectedValue(error);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      setRuntime("s1", runtime("streaming"));
      setRuntime("s1", runtime("idle"));
      await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
      setRuntime("s2", runtime("streaming"));
      setRuntime("s2", runtime("idle"));
      await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(2));
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        "Desktop completion notifications are unavailable in this build:",
        error,
      );
      expect(clips).toHaveLength(0);
      expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      mocks.invoke.mockReset();
    }
  });
});
