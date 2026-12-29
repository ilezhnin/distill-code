import type { SeasonalScene } from "../../theme";
import { Kraken } from "./kraken";
import { Treasure } from "./treasure";
import "./scenes.css";

/** The scores of their puppets last as long. */
export const scenes: readonly SeasonalScene[] = [
  { id: "kraken-courtesy", durationMs: 14_000, Art: Kraken },
  { id: "buried-treasure", durationMs: 14_000, Art: Treasure },
];
