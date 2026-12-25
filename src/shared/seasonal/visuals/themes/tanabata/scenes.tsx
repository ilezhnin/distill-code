import type { SeasonalScene } from "../../theme";
import { MagpieBridge } from "./magpieBridge";
import { WishOnWind } from "./wishOnWind";
import "./scenes.css";

export const scenes: readonly SeasonalScene[] = [
  { id: "tanabata-wish-on-wind", durationMs: 13_600, Art: WishOnWind },
  { id: "tanabata-magpie-bridge", durationMs: 15_400, Art: MagpieBridge },
];
