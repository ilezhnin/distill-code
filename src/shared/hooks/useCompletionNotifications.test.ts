import { usePluginStore } from "@/features/plugins/stores/pluginStore";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@/features/chat/stores/chatStore";
import {
  type ChatState,
  INITIAL_SESSION_CHAT_RUNTIME,
  INITIAL_TOKEN_STATE,
  type SessionChatRuntime,
} from "@/shared/types/chat";
import { useCompletionNotifications } from "./useCompletionNotifications";

const mocks = vi.hoisted(() => ({
  getNotificationPrefs: vi.fn(),
  getDecorationState: vi.fn(),
  readDecorationResource: vi.fn(),
  showCompletionNotificationToast: vi.fn(),
  invoke: vi.fn(),
  onFocusChanged: vi.fn(),
  playNotificationSound: vi.fn(),
}));

vi.mock("@/shared/decorations/store", () => ({
  getDecorationState: mocks.getDecorationState,
  subscribeDecorationState: () => () => {},
}));

vi.mock("@/shared/decorations/ipc", () => ({
  readDecorationResource: mocks.readDecorationResource,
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
    usePluginStore.setState({ loadState: "ready" });
    mocks.getDecorationState.mockReturnValue({ active: null });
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
    localStorage.removeItem("flock:notifications");
    vi.clearAllMocks();
    delete window.__TAURI_INTERNALS__;
  });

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

  describe("decoration completion notifications", () => {
    const key = {
      pluginId: "paper-demo",
      contributionId: "paper",
      activationId: "17",
      revision: "31",
    };
    const active = {
      key,
      controls: { soundEnabled: true, volume: 0.5 },
      pack: { completion: { id: "pair", cues: ["first", "second"] } },
    };

    beforeEach(() => {
      mocks.getDecorationState.mockReturnValue({ active });
      mocks.getNotificationPrefs.mockReturnValue({
        ...mocks.getNotificationPrefs(),
        desktop: true,
        desktopSound: "flock-sounds-2.mp3",
      });
    });

    function finish() {
      setRuntime("s1", runtime("streaming"));
      setRuntime("s1", runtime("idle"));
      setRuntime("s1", runtime("idle", { hasUnread: true }));
    }

    it.each([
      true,
      false,
    ])("audit_fe_03_regression does not resolve title or sound while locked, focused=%s", async (focused) => {
      const focus = await renderInBackground();
      focus(focused);
      const { samplePlugin, sampleSnapshot } = await import(
        "@/features/plugins/__tests__/pluginFixtures"
      );
      const plugin = samplePlugin();
      plugin.contributions.sidebarViews = [
        { id: "view", label: "Items", listCommand: "list" },
      ];
      const snapshot = sampleSnapshot({
        plugins: [plugin],
        sidebarOwnedChats: { [plugin.id]: ["s1"] },
        sidebarVisibility: {
          "sample-plugin/view": {
            hiddenIds: ["x"],
            hasPin: true,
            revealed: false,
          },
        },
      });
      const { useChatSessionStore } = await import(
        "@/features/chat/stores/chatSessionStore"
      );
      const lookup = vi.spyOn(useChatSessionStore.getState(), "getSession");
      setRuntime("s1", runtime("streaming"));
      usePluginStore.getState().applySnapshot(snapshot);
      setRuntime("s1", runtime("idle"));
      expect(lookup).not.toHaveBeenCalled();
      expect(mocks.readDecorationResource).not.toHaveBeenCalled();
      expect(mocks.playNotificationSound).not.toHaveBeenCalled();
      expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();
      expect(mocks.invoke).not.toHaveBeenCalled();
      lookup.mockRestore();
      usePluginStore.getState().applySnapshot(sampleSnapshot());
      finish();
      if (focused) {
        expect(mocks.showCompletionNotificationToast).toHaveBeenCalledTimes(1);
        expect(mocks.readDecorationResource).toHaveBeenCalledExactlyOnceWith(
          key,
          "cue",
          "first",
        );
        expect(mocks.invoke).not.toHaveBeenCalled();
      } else {
        expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
          "show_completion_notification",
          expect.objectContaining({
            sessionId: "s1",
            decorationCue: { key, id: "first" },
          }),
        );
        expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();
      }
    });

    it("audit_fe_03_control notifies once per turn across channels even when both cues fail", async () => {
      const setFocused = await renderInBackground();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        mocks.invoke.mockResolvedValueOnce("private host detail");
        mocks.readDecorationResource.mockRejectedValueOnce(
          new Error("private read detail"),
        );
        finish();
        setFocused(true);
        finish();

        expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
          "show_completion_notification",
          {
            body: expect.any(String),
            sessionId: "s1",
            sound: null,
            decorationCue: { key, id: "first" },
          },
        );
        expect(mocks.readDecorationResource).toHaveBeenCalledExactlyOnceWith(
          key,
          "cue",
          "second",
        );
        expect(mocks.showCompletionNotificationToast).toHaveBeenCalledTimes(1);
        await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
        expect(JSON.stringify(warn.mock.calls)).not.toContain("private");
        expect(mocks.playNotificationSound).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });

    it("keeps both ordinary choices without a pack", async () => {
      mocks.getDecorationState.mockReturnValue({ active: null });
      const setFocused = await renderInBackground();
      finish();
      setFocused(true);
      finish();
      expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
        "show_completion_notification",
        {
          body: expect.any(String),
          sessionId: "s1",
          sound: "flock-sounds-2.mp3",
          decorationCue: null,
        },
      );
      expect(mocks.playNotificationSound).toHaveBeenCalledExactlyOnceWith(
        "flock-sounds-4.mp3",
      );
      expect(mocks.readDecorationResource).not.toHaveBeenCalled();
    });

    it("does not consume a cue while watched or when the channel is blocked", async () => {
      const setFocused = await renderInBackground();
      const defaults = mocks.getNotificationPrefs();
      mocks.getNotificationPrefs.mockReturnValue({
        ...defaults,
        desktop: false,
      });
      finish();
      setFocused(true);
      useChatStore.setState({
        activeSessionId: "s1",
        isViewingActiveSession: true,
      });
      finish();
      expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();
      expect(mocks.readDecorationResource).not.toHaveBeenCalled();
      setFocused(false);
      mocks.getNotificationPrefs.mockReturnValue(defaults);
      finish();
      expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith(
        "show_completion_notification",
        expect.objectContaining({ decorationCue: { key, id: "first" } }),
      );
    });
  });

  it.each([
    { enabled: false },
    { inApp: false },
    { inAppSound: "silent" },
    { foreground: true },
  ])("suppresses completion audio with %o", ({ foreground, ...prefs }) => {
    const defaults = mocks.getNotificationPrefs();
    mocks.getNotificationPrefs.mockReturnValue({ ...defaults, ...prefs });
    renderHook(() => useCompletionNotifications(() => {}));
    if (foreground) {
      useChatStore.setState({
        activeSessionId: "s1",
        isViewingActiveSession: true,
      });
    }
    setRuntime("s1", runtime("streaming"));
    setRuntime("s1", runtime("idle"));

    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    expect(mocks.showCompletionNotificationToast).toHaveBeenCalledTimes(
      prefs.enabled === false || prefs.inApp === false || foreground ? 0 : 1,
    );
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

  it("hands the host the ordinary sound from saved notification settings", async () => {
    const { getNotificationPrefs } = await vi.importActual<
      typeof import("@/features/settings/lib/notificationPrefs")
    >("@/features/settings/lib/notificationPrefs");
    localStorage.setItem(
      "flock:notifications",
      JSON.stringify({ desktopSound: "berd-sounds-4.mp3" }),
    );
    mocks.getNotificationPrefs.mockImplementation(getNotificationPrefs);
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
          decorationCue: null,
        },
      ),
    );
    expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
  });

  it.each([
    { desktopSound: "silent", expectedSound: null },
    { desktop: false, expectedSound: undefined },
    { enabled: false, expectedSound: undefined },
  ] as const)("respects desktop notification preferences with %o", async ({
    expectedSound,
    ...prefs
  }) => {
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
            decorationCue: null,
          },
        ),
      );
    }
    expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    expect(mocks.showCompletionNotificationToast).not.toHaveBeenCalled();
  });

  it("reports one desktop failure without playing a renderer sound", async () => {
    mocks.getNotificationPrefs.mockReturnValue({
      ...mocks.getNotificationPrefs(),
      desktop: true,
      desktopSound: "flock-sounds-2.mp3",
    });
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
      expect(mocks.playNotificationSound).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      mocks.invoke.mockReset();
    }
  });
});
