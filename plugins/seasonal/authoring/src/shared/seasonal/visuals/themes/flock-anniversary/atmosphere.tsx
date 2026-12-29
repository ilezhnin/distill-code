// The picture behind the app: the flock tows a balloon into a clear morning in the
// upper right corner, and the cake waits for them in the lower left one.
import type { SeasonalAtmosphereProps } from "../../theme";
import { Balloon } from "./balloon";
import { Cake } from "./cake";
import { Confetti } from "./confetti";
import { Corner } from "./corner";

export const Morning = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="anniversary-paper">
    {/* Behind the paper, so that no curl ever lies across the balloon or the cake. */}
    <span className="anniversary-confetti">
      <Confetti />
    </span>
    {placement === "shell" && <Corner />}
    <Cake />
    <Balloon low={placement === "shell"} />
  </span>
);
