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

    const cue =
      id === "winter-wonderland" || id === "christmas-and-new-year"
        ? "winter"
        : id;
    expect(clips).toHaveLength(1);
    expect(clips[0]?.url).toMatch(new RegExp(`/${cue}\\.wav$`));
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

  it("asks the host for an OS toast that names the finished chat when the window is not in front", async () => {
    const { clips } = captureAudio();
    updateSeasonalPreferences({
      mode: "manual",
      manualEvent: "halloween",
      soundEnabled: true,
    });
    mocks.getNotificationPrefs.mockReturnValue({
      enabled: true,
      inApp: true,
      desktop: true,
      inAppSound: "flock-sounds-4.mp3",
      desktopSound: "flock-sounds-2.mp3",
    });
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
    focusListener?.({ payload: false });

    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    // The host opens this chat when the toast is clicked, so the id is the
    // part of the payload the click depends on.
    await vi.waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        "show_completion_notification",
        {
          body: expect.any(String),
          sessionId: "s1",
          sound: "flock-sounds-2.mp3",
        },
      ),
    );
    expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();
    expect(clips).toHaveLength(0);
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
  });
});
