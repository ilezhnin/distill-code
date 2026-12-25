// The stage behind the app: the moon and the northern light in the upper right corner,
// a street lantern among spruces in the lower left one, and snow between them.
import { MarginPiece } from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner } from "./corner";
import { Sky, type SkyPlan, skies } from "./sky";
import { Snow } from "./snow";
import { Horizon, Wood, type WoodPlan, woods } from "./wood";

const SkyPiece = ({ sky, least }: { sky: SkyPlan; least: number }) => (
  <MarginPiece
    side="right"
    anchor="top-corner"
    width={sky.size[0]}
    height={sky.size[1]}
    least={least}
  >
    <Sky {...sky} />
  </MarginPiece>
);

const WoodPiece = ({ wood, least }: { wood: WoodPlan; least: number }) => (
  <MarginPiece
    side="left"
    anchor="bottom-corner"
    width={wood.size[0]}
    height={wood.size[1]}
    least={least}
  >
    <Wood {...wood} />
  </MarginPiece>
);

/** Only one sky and one wood show at a time. theme.css has the widths. */
export const WonderlandStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="wonderland-paper">
    {placement === "shell" && <Corner />}
    <SkyPiece sky={skies.wide} least={0.8} />
    <span className="wonderland-middle">
      <SkyPiece sky={skies.middle} least={0.72} />
    </span>
    <span className="wonderland-small">
      <SkyPiece sky={skies.small} least={0.64} />
      <WoodPiece wood={woods.narrow} least={0.686} />
    </span>
    <MarginPiece
      side="left"
      anchor="bottom-corner"
      width={560}
      height={130}
      least={0.85}
    >
      <Horizon />
    </MarginPiece>
    <WoodPiece wood={woods.wide} least={0.672} />
    <Snow />
  </span>
);
