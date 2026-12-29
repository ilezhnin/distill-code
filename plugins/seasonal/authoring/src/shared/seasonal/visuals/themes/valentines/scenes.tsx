// The two rare scenes on the composer's edge.
import type { SeasonalScene } from "../../theme";
import { LoveLetter } from "./loveLetter";
import "./scenes.css";
import { SnailMeeting } from "./snails";

export const scenes: readonly SeasonalScene[] = [
  { id: "valentines-love-letter", durationMs: 13_600, Art: LoveLetter },
  { id: "valentines-snail-meeting", durationMs: 14_600, Art: SnailMeeting },
];
