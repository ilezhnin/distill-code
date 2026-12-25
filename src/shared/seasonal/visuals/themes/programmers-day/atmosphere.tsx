// The room at eleven in the evening: the lamp on the desk lights the lower right
// corner, the pilot lamp answers from the upper left one, and chads fall between.
import type { SeasonalAtmosphereProps } from "../../theme";
import { Chads } from "./chads";
import { Corner } from "./corner";
import { Desk, DeskLight } from "./desk";
import { Tapes, TapesLight } from "./tape";

/** The chads fall through the light and behind the paper. */
export const MachineRoom = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="programmers-paper">
    {placement === "shell" && <Corner />}
    <DeskLight />
    <TapesLight placement={placement} />
    <Chads />
    <Desk />
    <Tapes placement={placement} />
  </span>
);
