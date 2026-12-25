import { getPreferenceStorage } from "@/shared/preferences/rootSettings";
import { useSyncExternalStore } from "react";
import { type SeasonalCalendar, resolveSeasonalCalendar } from "./calendar";
import {
  DEFAULT_SEASONAL_PREFERENCES,
  SEASONAL_STORAGE_KEY,
  type SeasonalPreferences,
  seasonalPreferencesSchema,
} from "./preferences";

export {
  type SeasonalCalendar,
  type SeasonalEvent,
  type SeasonalEventId,
  type SeasonalStage,
  SEASONAL_EVENT_IDS,
  resolveSeasonalCalendar,
} from "./calendar";
export {
  DEFAULT_SEASONAL_PREFERENCES,
  SEASONAL_STORAGE_KEY,
  type SeasonalPreferences,
} from "./preferences";

export interface SeasonalSnapshot extends SeasonalCalendar {
  readonly preferences: SeasonalPreferences;
}

const INITIAL_SNAPSHOT: SeasonalSnapshot = {
  preferences: DEFAULT_SEASONAL_PREFERENCES,
  current: null,
  upcoming: null,
};

let snapshot = INITIAL_SNAPSHOT;
let previousRaw: string | null | undefined;
const listeners = new Set<() => void>();
let timer: number | undefined;

function readPreferences(): SeasonalPreferences {
  try {
    const raw = getPreferenceStorage()?.getItem(SEASONAL_STORAGE_KEY) ?? null;
    if (raw === previousRaw) return snapshot.preferences;
    const preferences =
      raw === null
        ? DEFAULT_SEASONAL_PREFERENCES
        : seasonalPreferencesSchema.parse(JSON.parse(raw));
    previousRaw = raw;
    return preferences;
  } catch (error) {
    // A damaged or blocked preference store should leave decorations off.
    console.error("Cannot load seasonal preferences", error);
    previousRaw = undefined;
    return DEFAULT_SEASONAL_PREFERENCES;
  }
}

function resolve(
  preferences: SeasonalPreferences,
  now: Date,
): SeasonalCalendar {
  if (preferences.mode === "automatic") {
    return resolveSeasonalCalendar(now, preferences.optedOut);
  }
  const id = preferences.manualEvent;
  return {
    current:
      preferences.mode === "manual" && id && !preferences.optedOut.includes(id)
        ? { id, stage: "celebration" }
        : null,
    upcoming: null,
  };
}

function sameEvent(
  a: SeasonalCalendar["current"],
  b: SeasonalCalendar["current"],
): boolean {
  return a?.id === b?.id && a?.stage === b?.stage;
}

function cancelTimer() {
  window.clearTimeout(timer);
  timer = undefined;
}

function recompute() {
  const now = new Date();
  const preferences = readPreferences();
  const calendar = resolve(preferences, now);
  if (
    preferences !== snapshot.preferences ||
    !sameEvent(calendar.current, snapshot.current) ||
    calendar.upcoming?.at !== snapshot.upcoming?.at ||
    !sameEvent(
      calendar.upcoming?.event ?? null,
      snapshot.upcoming?.event ?? null,
    )
  ) {
    snapshot = { preferences, ...calendar };
  }

  cancelTimer();
  if (listeners.size > 0 && preferences.mode === "automatic") {
    // A local midnight check also picks up clock changes. Construct the next
    // midnight in local time so a DST transition does not shift the timer.
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const next = Math.min(+midnight, calendar.upcoming?.at ?? Infinity);
    timer = window.setTimeout(refresh, next - +now);
  }
}

function refresh() {
  const before = snapshot;
  recompute();
  if (snapshot !== before) {
    for (const listener of listeners) listener();
  }
}

function onStorage(event: StorageEvent) {
  if (event.key === SEASONAL_STORAGE_KEY || event.key === null) refresh();
}

function onVisibility() {
  if (document.visibilityState === "visible") refresh();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("resume", refresh);
    refresh();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size !== 0) return;
    cancelTimer();
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", refresh);
    window.removeEventListener("pageshow", refresh);
    document.removeEventListener("visibilitychange", onVisibility);
    document.removeEventListener("resume", refresh);
  };
}

/** Reads the current state once, for code outside React. */
export function getSeasonalThemes(): SeasonalSnapshot {
  if (listeners.size === 0) recompute();
  return snapshot;
}

/** Mount in a shared renderer surface to keep the local clock subscription active. */
export function useSeasonalThemes(): SeasonalSnapshot {
  return useSyncExternalStore(
    subscribe,
    getSeasonalThemes,
    () => INITIAL_SNAPSHOT,
  );
}

/** Patch the latest local preferences so independently controlled settings compose. */
export function updateSeasonalPreferences(
  patch: Partial<SeasonalPreferences>,
): void {
  const storage = getPreferenceStorage();
  if (!storage)
    throw new Error("Cannot save seasonal preferences without local storage");
  // Refresh the read cache before merging so each call observes the latest
  // stored value, including edits made in another renderer window.
  refresh();
  const next = seasonalPreferencesSchema.parse({
    ...snapshot.preferences,
    ...patch,
  });
  storage.setItem(SEASONAL_STORAGE_KEY, JSON.stringify(next));
  refresh();
}
