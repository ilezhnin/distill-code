import type { SeasonalScene } from "../../theme";
import { Crackers } from "./crackers";
import { Dragon } from "./dragon";
// Compiled from scripts/seasonal-scenes/scores/lunar-new-year.
import "./scenes.css";

export const scenes: readonly SeasonalScene[] = [
  { id: "lunar-dragon", durationMs: 14_000, Art: Dragon },
  { id: "lunar-plum", durationMs: 14_000, Art: Crackers },
];
