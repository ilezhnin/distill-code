import type { SeasonalEventId } from "../../calendar";
import aprilFools from "./april-fools.wav";
import cosmonauticsDay from "./cosmonautics-day.wav";
import earthDay from "./earth-day.wav";
import easter from "./easter.wav";
import flockAnniversary from "./flock-anniversary.wav";
import flockLanternFestival from "./flock-lantern-festival.wav";
import fridayThe13th from "./friday-the-13th.wav";
import harvest from "./harvest.wav";
import lunarNewYear from "./lunar-new-year.wav";
import perseids from "./perseids.wav";
import programmersDay from "./programmers-day.wav";
import saintPatrick from "./saint-patrick.wav";
import springFestival from "./spring-festival.wav";
import summerSolstice from "./summer-solstice.wav";
import talkLikeAPirateDay from "./talk-like-a-pirate-day.wav";
import tanabata from "./tanabata.wav";
import valentines from "./valentines.wav";

export type AdditionalSeasonalCueId = Exclude<
  SeasonalEventId,
  "winter-wonderland" | "christmas-and-new-year" | "halloween" | "sakura"
>;

export const additionalCues: Readonly<Record<AdditionalSeasonalCueId, string>> =
  {
    valentines,
    "saint-patrick": saintPatrick,
    "spring-festival": springFestival,
    "summer-solstice": summerSolstice,
    tanabata,
    perseids,
    harvest,
    "flock-lantern-festival": flockLanternFestival,
    "lunar-new-year": lunarNewYear,
    easter,
    "april-fools": aprilFools,
    "cosmonautics-day": cosmonauticsDay,
    "earth-day": earthDay,
    "programmers-day": programmersDay,
    "talk-like-a-pirate-day": talkLikeAPirateDay,
    "flock-anniversary": flockAnniversary,
    "friday-the-13th": fridayThe13th,
  };
