// Two in the morning on the hill: the goose among the stars lights the upper left
// corner, the observatory answers in the lower right one, and meteors cross between them.
import type { SeasonalAtmosphereProps } from "../../theme";
import { Observatory } from "./observatory";
import { Radiant } from "./radiant";
import { Glints, Meteors, Motes, Stars } from "./sky";
import { Valley } from "./valley";

export const NightSky = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="perseids-paper">
    <Stars />
    {placement === "shell" && <Valley />}
    <Radiant />
    <Observatory />
    <Glints />
    <Meteors />
    <Motes />
  </span>
);
