import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SEASONAL_PREFERENCES,
  SEASONAL_STORAGE_KEY,
  updateSeasonalPreferences,
  useSeasonalThemes,
} from "./index";

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 31, 22, 59, 59));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("local seasonal preferences", () => {
  it("starts off with no timer and preserves theme and accent preferences", () => {
    localStorage.setItem("goose-theme-mode", "dark");
    localStorage.setItem("goose-primary-color", "#123abc");
    const schedule = vi.spyOn(window, "setTimeout");
    const { result } = renderHook(useSeasonalThemes);
    expect(result.current).toEqual({
      preferences: DEFAULT_SEASONAL_PREFERENCES,
      current: null,
      upcoming: null,
    });
    expect(result.current.preferences.frequencyMinutes).toEqual([5, 10]);
    expect(schedule).not.toHaveBeenCalledWith(expect.any(Function), 1000);
    act(() => updateSeasonalPreferences({ mode: "automatic" }));
    expect(localStorage.getItem("goose-theme-mode")).toBe("dark");
    expect(localStorage.getItem("goose-primary-color")).toBe("#123abc");
  });

  it("persists independent settings, restores them on mount and honors manual opt-out", () => {
    const settings = {
      mode: "manual",
      manualEvent: "perseids",
      optedOut: ["halloween"],
      atmosphere: false,
      surfaceDecoration: true,
      avatarDecoration: false,
      rareScenes: false,
      intensity: 0.7,
      frequencyMinutes: [6, 9],
      soundEnabled: true,
      volume: 0.2,
    } as const;
    const first = renderHook(useSeasonalThemes);
    act(() => updateSeasonalPreferences(settings));
    expect(first.result.current.current).toEqual({
      id: "perseids",
      stage: "celebration",
    });
    first.unmount();
    expect(
      JSON.parse(localStorage.getItem(SEASONAL_STORAGE_KEY) ?? ""),
    ).toEqual(settings);
    const { result } = renderHook(useSeasonalThemes);
    expect(result.current.preferences).toEqual(settings);
    expect(result.current.upcoming).toBeNull();
    act(() => updateSeasonalPreferences({ optedOut: ["perseids"] }));
    expect(result.current.current).toBeNull();
    expect(result.current.preferences.manualEvent).toBe("perseids");
    expect(result.current.preferences.surfaceDecoration).toBe(true);
  });

  it("ticks at the next boundary and recalculates when the renderer resumes", () => {
    updateSeasonalPreferences({ mode: "automatic" });
    const schedule = vi.spyOn(window, "setTimeout");
    const cancel = vi.spyOn(window, "clearTimeout");
    const { result, unmount } = renderHook(useSeasonalThemes);
    expect(result.current.current?.stage).toBe("buildup");
    expect(schedule).toHaveBeenCalledWith(expect.any(Function), 1000);
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.current?.stage).toBe("new-year-countdown");
    act(() => vi.advanceTimersByTime(60 * 60 * 1000));
    expect(result.current.current?.stage).toBe("new-year");
    vi.setSystemTime(new Date(2027, 0, 8, 14));
    act(() => document.dispatchEvent(new Event("resume")));
    expect(result.current.current?.id).toBe("winter-wonderland");
    vi.setSystemTime(new Date(2027, 1, 10, 14));
    act(() => window.dispatchEvent(new Event("focus")));
    expect(result.current.current?.id).toBe("valentines");
    const timer = schedule.mock.results.at(-1)?.value;
    unmount();
    expect(cancel).toHaveBeenLastCalledWith(timer);
  });

  it("reacts to cross-window edits and clearing the preference", () => {
    const { result } = renderHook(useSeasonalThemes);
    act(() => {
      localStorage.setItem(
        SEASONAL_STORAGE_KEY,
        JSON.stringify({ mode: "manual", manualEvent: "sakura" }),
      );
      window.dispatchEvent(
        new StorageEvent("storage", { key: SEASONAL_STORAGE_KEY }),
      );
    });
    expect(result.current.current?.id).toBe("sakura");
    act(() => {
      localStorage.clear();
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    });
    expect(result.current.current).toBeNull();
  });

  it("reports corrupt storage, rejects invalid updates and propagates write errors", () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem(SEASONAL_STORAGE_KEY, "{");
    const { result } = renderHook(useSeasonalThemes);
    expect(result.current.preferences.mode).toBe("off");
    expect(report).toHaveBeenCalledWith(
      "Cannot load seasonal preferences",
      expect.any(SyntaxError),
    );
    expect(() =>
      updateSeasonalPreferences({ frequencyMinutes: [10, 5] }),
    ).toThrow();
    expect(() => updateSeasonalPreferences({ volume: 1.1 })).toThrow();
    expect(localStorage.getItem(SEASONAL_STORAGE_KEY)).toBe("{");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is blocked", "SecurityError");
    });
    expect(() => updateSeasonalPreferences({ mode: "automatic" })).toThrow(
      "Storage is blocked",
    );
    expect(result.current.current).toBeNull();
  });
});
