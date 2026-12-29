import type { SeasonalScene } from "../../theme";
import { CarryTheOne } from "./carry";
import { DuckUntangles } from "./untangle";
import "./scenes.css";

export const scenes: readonly SeasonalScene[] = [
  { id: "carry-the-one", durationMs: 13_600, Art: CarryTheOne },
  { id: "duck-untangles", durationMs: 14_700, Art: DuckUntangles },
];
