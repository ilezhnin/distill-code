import type { SeasonalScene } from "../../theme";
import { ChickHatches } from "./chick";
import { HareHidesEgg } from "./hare";
import "./scenes.css";

/** The times are the `seconds` of the scores. */
export const scenes: readonly SeasonalScene[] = [
  { id: "hare-hides-egg", durationMs: 19_600, Art: HareHidesEgg },
  { id: "chick-hatches", durationMs: 17_100, Art: ChickHatches },
];
