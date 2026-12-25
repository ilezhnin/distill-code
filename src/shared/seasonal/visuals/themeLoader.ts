import { useEffect, useSyncExternalStore } from "react";
import { reportRendererError } from "@/app/lib/rendererDiagnostics";
import {
  getSeasonalThemes,
  type SeasonalEvent,
  type SeasonalEventId,
  type SeasonalSnapshot,
  useSeasonalThemes,
} from "..";
import type { SeasonalVisuals, SeasonalVisualTheme } from "./theme";
import { seasonalThemes } from "./themes";

/** Every occasion that has arrived. One that failed to load has no theme and is
 * not asked for again: Vite requests the stylesheet of a chunk only once, so a
 * second import would bring the art without its styles. */
const loaded = new Map<SeasonalEventId, SeasonalVisualTheme | undefined>();
const loading = new Map<SeasonalEventId, Promise<void>>();
const listeners = new Set<() => void>();
let selected: SeasonalEvent | null = null;
/** The art on screen. It stays until the art of a new selection is ready. */
let shown: SeasonalVisuals | undefined;

function show() {
  shown = selected ? loaded.get(selected.id)?.(selected.stage) : undefined;
  for (const listener of listeners) listener();
}

async function load(id: SeasonalEventId) {
  let theme: SeasonalVisualTheme | undefined;
  try {
    theme = (await seasonalThemes[id]()).default;
  } catch (error) {
    // The app goes on undecorated.
    reportRendererError("seasonal_theme_load_failed", error, { occasion: id });
  }
  loaded.set(id, theme);
  loading.delete(id);
  // Another occasion may have been selected in the meantime.
  if (selected?.id === id) show();
}

/** Loads an occasion once and shows it. The last selection wins. */
export function selectOccasion(next: SeasonalEvent | null): void {
  if (next?.id === selected?.id && next?.stage === selected?.stage) return;
  selected = next;
  if (!next || loaded.has(next.id)) show();
  else if (!loading.has(next.id)) loading.set(next.id, load(next.id));
}

function wantedOccasion({ current, preferences }: SeasonalSnapshot) {
  return preferences.intensity > 0 ? current : null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The loaded art of the current occasion, for the shell and for toasts. */
export function useSeasonalLook() {
  const snapshot = useSeasonalThemes();
  const wanted = wantedOccasion(snapshot);
  useEffect(() => selectOccasion(wanted), [wanted]);
  const visuals = useSyncExternalStore(subscribe, () => shown);
  return {
    preferences: snapshot.preferences,
    visuals: wanted ? visuals : undefined,
  };
}

selectOccasion(wantedOccasion(getSeasonalThemes()));

/** Settles when the art of this launch is there, or has failed to load. The trim
 * moves the panels it stands on, so main.tsx has it before it draws them. */
export const launchLook = Promise.all(loading.values());
