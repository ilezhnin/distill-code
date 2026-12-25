import type { SeasonalEventId } from "../../calendar";
import type { SeasonalVisualTheme } from "../theme";

/** Every occasion's art. Each folder is a chunk of its own, loaded on demand. */
export const seasonalThemes: Readonly<
  Record<SeasonalEventId, () => Promise<{ default: SeasonalVisualTheme }>>
> = {
  "winter-wonderland": () => import("./winter-wonderland"),
  valentines: () => import("./valentines"),
  "saint-patrick": () => import("./saint-patrick"),
  sakura: () => import("./sakura"),
  "spring-festival": () => import("./spring-festival"),
  "summer-solstice": () => import("./summer-solstice"),
  tanabata: () => import("./tanabata"),
  perseids: () => import("./perseids"),
  harvest: () => import("./harvest"),
  halloween: () => import("./halloween"),
  "flock-lantern-festival": () => import("./flock-lantern-festival"),
  "christmas-and-new-year": () => import("./christmas-and-new-year"),
  "lunar-new-year": () => import("./lunar-new-year"),
  easter: () => import("./easter"),
  "april-fools": () => import("./april-fools"),
  "cosmonautics-day": () => import("./cosmonautics-day"),
  "earth-day": () => import("./earth-day"),
  "programmers-day": () => import("./programmers-day"),
  "talk-like-a-pirate-day": () => import("./talk-like-a-pirate-day"),
  "flock-anniversary": () => import("./flock-anniversary"),
  "friday-the-13th": () => import("./friday-the-13th"),
};
