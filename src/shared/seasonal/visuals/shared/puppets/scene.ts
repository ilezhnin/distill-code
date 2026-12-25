import type { ComponentType } from "react";
import type { SeasonalArtProps } from "../../theme";

export interface SceneArtProps extends SeasonalArtProps {
  /** The left wing of the occasion's composer trim. */
  readonly front: ComponentType<SeasonalArtProps>;
}
