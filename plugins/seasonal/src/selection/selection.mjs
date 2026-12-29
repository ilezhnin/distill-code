import {
  resolveSeasonalCalendar,
  SEASONAL_EVENT_IDS,
} from "../calendar/calendar.mjs";

function flag(name, value) {
  if (typeof value !== "boolean") throw new TypeError(`Invalid ${name}`);
  return value;
}

function unitInterval(name, value) {
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new RangeError(`Invalid ${name}`);
  }
  return value;
}

function isMinute(value) {
  return Number.isInteger(value) && value >= 1 && value <= 120;
}

/** Validate local preferences without retaining any caller-owned arrays. */
export function readSeasonalPreferences(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Invalid seasonal preferences");
  }
  const {
    mode = "off",
    manualEvent = null,
    optedOut = [],
    atmosphere = true,
    surfaceDecoration = true,
    avatarDecoration = true,
    rareScenes = true,
    intensity = 0.5,
    frequencyMinutes = [5, 10],
    soundEnabled = false,
    volume = 0.5,
  } = value;
  if (!["off", "automatic", "manual"].includes(mode)) {
    throw new TypeError("Invalid seasonal mode");
  }
  if (manualEvent !== null && !SEASONAL_EVENT_IDS.includes(manualEvent)) {
    throw new TypeError("Invalid manualEvent");
  }
  if (!Array.isArray(optedOut)) throw new TypeError("Invalid optedOut");
  const exclusions = [...new Set(optedOut)];
  if (exclusions.some((id) => !SEASONAL_EVENT_IDS.includes(id))) {
    throw new TypeError("Invalid optedOut event");
  }
  if (
    !Array.isArray(frequencyMinutes) ||
    frequencyMinutes.length !== 2 ||
    !isMinute(frequencyMinutes[0]) ||
    !isMinute(frequencyMinutes[1]) ||
    frequencyMinutes[0] > frequencyMinutes[1]
  ) {
    throw new RangeError("Invalid frequencyMinutes");
  }
  return Object.freeze({
    mode,
    manualEvent,
    optedOut: Object.freeze(exclusions),
    atmosphere: flag("atmosphere", atmosphere),
    surfaceDecoration: flag("surfaceDecoration", surfaceDecoration),
    avatarDecoration: flag("avatarDecoration", avatarDecoration),
    rareScenes: flag("rareScenes", rareScenes),
    intensity: unitInterval("intensity", intensity),
    frequencyMinutes: Object.freeze([...frequencyMinutes]),
    soundEnabled: flag("soundEnabled", soundEnabled),
    volume: unitInterval("volume", volume),
  });
}

export const DEFAULT_SEASONAL_PREFERENCES = readSeasonalPreferences({});

/** Only automatic selections change with the local clock. */
export function resolveSeasonalSelection(preferences, now) {
  const { mode, manualEvent, optedOut } = readSeasonalPreferences(preferences);
  if (mode === "automatic") return resolveSeasonalCalendar(now, optedOut);
  return {
    current:
      mode === "manual" && manualEvent && !optedOut.includes(manualEvent)
        ? { id: manualEvent, stage: "celebration" }
        : null,
    upcoming: null,
  };
}
