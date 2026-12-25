import { reportRendererError } from "@/app/lib/rendererDiagnostics";
import {
  type NotificationSoundId,
  playNotificationSound,
  SILENT_NOTIFICATION_SOUND,
} from "@/shared/notifications/notificationSounds";
import type { SeasonalSnapshot } from "..";
import type { SeasonalEventId } from "../calendar";
import aprilFools from "./april-fools.wav";
import silentNight from "./christmas-and-new-year-silent-night.wav";
import sugarPlum from "./christmas-and-new-year-sugar-plum.wav";
import cosmonauticsDay from "./cosmonautics-day.wav";
import earthDay from "./earth-day.wav";
import easter from "./easter.wav";
import flockAnniversary from "./flock-anniversary.wav";
import flockLanternFestival from "./flock-lantern-festival.wav";
import fridayThe13th from "./friday-the-13th.wav";
import halloween from "./halloween.wav";
import harvest from "./harvest.wav";
import lunarNewYear from "./lunar-new-year.wav";
import perseids from "./perseids.wav";
import programmersDay from "./programmers-day.wav";
import saintPatrick from "./saint-patrick.wav";
import sakura from "./sakura.wav";
import springFestival from "./spring-festival.wav";
import summerSolstice from "./summer-solstice.wav";
import talkLikeAPirateDay from "./talk-like-a-pirate-day.wav";
import tanabata from "./tanabata.wav";
import valentines from "./valentines.wav";
import winterWonderland from "./winter-wonderland.wav";

/**
 * The cues of every occasion. Several of them take turns, in this order.
 * `README.md` credits the tunes and the recordings.
 */
const completionCues: Readonly<Record<SeasonalEventId, readonly string[]>> = {
  "winter-wonderland": [winterWonderland],
  valentines: [valentines],
  "saint-patrick": [saintPatrick],
  sakura: [sakura],
  "spring-festival": [springFestival],
  "summer-solstice": [summerSolstice],
  tanabata: [tanabata],
  perseids: [perseids],
  harvest: [harvest],
  halloween: [halloween],
  "flock-lantern-festival": [flockLanternFestival],
  "christmas-and-new-year": [silentNight, sugarPlum],
  "lunar-new-year": [lunarNewYear],
  easter: [easter],
  "april-fools": [aprilFools],
  "cosmonautics-day": [cosmonauticsDay],
  "earth-day": [earthDay],
  "programmers-day": [programmersDay],
  "talk-like-a-pirate-day": [talkLikeAPirateDay],
  "flock-anniversary": [flockAnniversary],
  "friday-the-13th": [fridayThe13th],
};

let lastCue = "";

/**
 * Hands out the cue of one completion, whether the window or the host plays it.
 * After another occasion's cue the first one is next.
 */
function takeNextCue(occasion: SeasonalEventId): string {
  const cues = completionCues[occasion];
  lastCue = cues[(cues.indexOf(lastCue) + 1) % cues.length];
  return lastCue;
}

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
    const response = await fetch(takeNextCue(occasion));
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
    const audio = new Audio(takeNextCue(occasion));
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
