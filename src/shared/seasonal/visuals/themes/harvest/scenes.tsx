// The two rare scenes on the composer's edge. Their moves are the scores in
// scripts/seasonal-scenes/scores/harvest, compiled into scenes.css.
import type { SeasonalScene } from "../../theme";
import { MouseClimbs } from "./mouse";
import { ScarecrowTries } from "./scarecrow";
import "./scenes.css";

export const scenes: readonly SeasonalScene[] = [
  { id: "harvest-mouse", durationMs: 14_100, Art: MouseClimbs },
  { id: "harvest-scarecrow", durationMs: 14_800, Art: ScarecrowTries },
];
