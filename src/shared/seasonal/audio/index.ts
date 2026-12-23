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

export async function playSeasonalCompletionSound(
  sound: NotificationSoundId,
  { current, preferences }: SeasonalSnapshot,
): Promise<void> {
  if (sound === SILENT_NOTIFICATION_SOUND) return;

  if (!preferences.soundEnabled || !current) {
    playNotificationSound(sound);
    return;
  }
  if (preferences.volume === 0) return;

  const reportFailure = (error: unknown) =>
    reportRendererError("seasonal_completion_sound_failed", error, {
      occasion: current.id,
    });
  try {
    const audio = new Audio(completionCues[current.id]);
    audio.volume = preferences.volume;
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
