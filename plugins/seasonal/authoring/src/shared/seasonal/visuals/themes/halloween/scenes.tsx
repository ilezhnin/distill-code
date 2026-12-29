import type { SeasonalScene } from "../../theme";
import { BlinkingEyes } from "./eyes";
import { PumpkinVigil } from "./vigil";
import "./puppets.css";
import "./scenes.css";

// How long they last is in their scores too.
export const blinkingEyes: SeasonalScene = {
  id: "blinking-eyes",
  durationMs: 14_000,
  Art: BlinkingEyes,
};
export const pumpkinVigil: SeasonalScene = {
  id: "pumpkin-vigil",
  durationMs: 14_200,
  Art: PumpkinVigil,
};
