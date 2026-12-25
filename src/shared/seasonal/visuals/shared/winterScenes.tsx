// Rare scenes that Winter Wonderland and Christmas share.
import type { ComponentType } from "react";
import type { SeasonalArtProps, SeasonalScene } from "../theme";
import { Bullfinch } from "./puppets/bullfinch";
import { FoxPounce } from "./puppets/fox";
import type { SceneArtProps } from "./puppets/scene";
import { SnowmanBuild } from "./puppets/snowman";
import "./winterScenes.css";
import "./scenes.css";

/**
 * The three scenes of an occasion. `front` is the left wing of its composer trim with
 * the class that sets its colours: the puppets come up from behind it. Call this once,
 * at module level.
 */
export function winterScenes(front: ComponentType<SeasonalArtProps>) {
  const scene = (
    id: string,
    durationMs: number,
    Puppets: ComponentType<SceneArtProps>,
  ): SeasonalScene => ({
    id,
    durationMs,
    Art: ({ intensity }) => <Puppets front={front} intensity={intensity} />,
  });
  return [
    scene("snowman-build", 14_000, SnowmanBuild),
    scene("bullfinch", 12_800, Bullfinch),
    scene("fox-pounce", 14_000, FoxPounce),
  ] as const;
}
