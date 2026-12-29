// The two things that happen now and then above the composer.
import type { SeasonalScene } from "../../theme";
import { CatUnderLadder } from "./ladder-scene";
import { MendingMirror } from "./mirror-scene";
import "./scenes.css";

/** The times are the `seconds` of the scores. */
export const scenes: readonly SeasonalScene[] = [
  { id: "cat-under-ladder", durationMs: 14_400, Art: CatUnderLadder },
  { id: "mending-mirror", durationMs: 15_600, Art: MendingMirror },
];
