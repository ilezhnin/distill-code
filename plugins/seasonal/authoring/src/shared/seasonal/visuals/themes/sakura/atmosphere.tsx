// The picture behind the app: a low moon behind a weeping cherry in the upper left, a
// pond that answers in the lower right, and petals in the wind between them.
import type { SeasonalAtmosphereProps } from "../../theme";
import { BoughAndMoon, LoneChime, SmallBough } from "./bough";
import { Corner } from "./corner";
import { Petals } from "./petals";
import { Pond } from "./pond";

export const SakuraStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="sakura-paper">
    {placement === "shell" && <Corner />}
    <Pond />
    <BoughAndMoon />
    {placement === "chat" ? <LoneChime /> : <SmallBough />}
    <Petals />
  </span>
);
