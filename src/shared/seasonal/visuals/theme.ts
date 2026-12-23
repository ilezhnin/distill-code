import type { ComponentType } from "react";
import type { SeasonalStage } from "../calendar";

export type SeasonalSlot = "composer" | "ledge" | "avatar" | "toast";
export interface SeasonalArtProps {
  readonly intensity: number;
}

export interface SeasonalScene {
  readonly id: string;
  readonly durationMs: number;
  readonly Art: ComponentType<SeasonalArtProps>;
}

/** Resolve stable artwork for a calendar stage. Art is decorative and fits its slot. */
export interface SeasonalVisuals {
  readonly Atmosphere?: ComponentType<SeasonalArtProps>;
  readonly ornaments?: Readonly<
    Partial<Record<SeasonalSlot, ComponentType<SeasonalArtProps>>>
  >;
  /** Scenes paint inside the composer ledge, including their entire motion path.
   * The runtime clips the art to this space and defers scenes when it cannot fit.
   * CSS motion obeys --seasonal-play-state. */
  readonly scenes?: readonly SeasonalScene[];
}

export type SeasonalVisualTheme = (stage: SeasonalStage) => SeasonalVisuals;
