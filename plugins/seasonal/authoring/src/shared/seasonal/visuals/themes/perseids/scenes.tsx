// The two rare scenes on the composer's edge.
import type { SeasonalScene } from "../../theme";
import { FoxScene } from "./foxScene";
import { GooseScene } from "./gooseScene";
import "./scenes.css";

export const scenes: readonly SeasonalScene[] = [
  { id: "perseids-goose", durationMs: 14_000, Art: GooseScene },
  { id: "perseids-observatory", durationMs: 14_000, Art: FoxScene },
];
