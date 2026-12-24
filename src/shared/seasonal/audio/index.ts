import { reportRendererError } from "@/app/lib/rendererDiagnostics";
import {
  type NotificationSoundId,
  playNotificationSound,
  SILENT_NOTIFICATION_SOUND,
} from "@/shared/notifications/notificationSounds";
import type { SeasonalSnapshot } from "..";
import type { SeasonalEventId } from "../calendar";
import { additionalCues } from "./events";
import halloween from "./halloween.wav";
import sakura from "./sakura.wav";
import winter from "./winter.wav";

const completionCues: Readonly<Record<SeasonalEventId, string>> = {
  ...additionalCues,
  "winter-wonderland": winter,
  "christmas-and-new-year": winter,
  halloween,
  sakura,
};

export function getSeasonalCompletionEvent({
  current,
  preferences,
}: SeasonalSnapshot): SeasonalEventId | undefined {
  return preferences.soundEnabled ? current?.id : undefined;
}

/** A bundled cue for the host to play beside the OS notification. */
export interface SeasonalDesktopCue {
  readonly occasion: SeasonalEventId;
  readonly wav: Uint8Array;
  readonly volume: number;
}

export function reportSeasonalCueFailure(
  occasion: SeasonalEventId,
  error: unknown,
): void {
  reportRendererError("seasonal_completion_sound_failed", error, { occasion });
}

/**
 * The cue a background completion sounds, or null when the channel, the
 * seasonal settings or the calendar ask for none.
 *
 * The renderer only supplies the bytes. Whether Windows lets a notification
 * make a sound at this moment is known to the host, which plays them.
 */
export async function loadSeasonalDesktopCue(
  sound: NotificationSoundId,
  seasonal: SeasonalSnapshot,
): Promise<SeasonalDesktopCue | null> {
  const occasion = getSeasonalCompletionEvent(seasonal);
  const { volume } = seasonal.preferences;
  if (sound === SILENT_NOTIFICATION_SOUND || !occasion || volume === 0) {
    return null;
  }
  try {
    const response = await fetch(completionCues[occasion]);
    if (!response.ok) {
      throw new Error(`The cue did not load: HTTP ${response.status}`);
    }
    const wav = new Uint8Array(await response.arrayBuffer());
    return { occasion, wav, volume };
  } catch (error) {
    // The finished chat is still worth its notification without the cue.
    reportSeasonalCueFailure(occasion, error);
    return null;
  }
}

export async function playSeasonalCompletionSound(
  sound: NotificationSoundId,
  seasonal: SeasonalSnapshot,
): Promise<void> {
  if (sound === SILENT_NOTIFICATION_SOUND) return;

  const occasion = getSeasonalCompletionEvent(seasonal);
  if (!occasion) {
    playNotificationSound(sound);
    return;
  }
  const { volume } = seasonal.preferences;
  if (volume === 0) return;

  const reportFailure = (error: unknown) =>
    reportSeasonalCueFailure(occasion, error);
  try {
    const audio = new Audio(completionCues[occasion]);
    audio.volume = volume;
    await audio.play();
    audio.addEventListener(
      "error",
      () => reportFailure(audio.error?.message || "Media playback failed"),
      { once: true },
    );
  } catch (error) {
    reportFailure(error);
  }
}
