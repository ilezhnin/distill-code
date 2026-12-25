// The picture behind the app, once for each stage: the lamp in the upper left corner,
// the village in the lower right one, and what falls between them.
import type { ComponentType, ReactNode } from "react";
import { cn } from "@/shared/lib/cn";
import type { SeasonalStage } from "../../../calendar";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner, type CornerProps } from "./corner";
import { Fireworks } from "./fireworks";
import { Confetti, FeastSnow, FewFlakes, QuietSnow, Snowfall } from "./snow";
import { type LampProps, StarLamp } from "./star";
import { Village } from "./village";
import { WatchLamp } from "./watch";

const picture = (
  /** The class that sets the colours of its evening. */
  evening: string,
  lamp: (hang: Omit<LampProps, "strength">) => ReactNode,
  village: ReactNode,
  Falling: ComponentType,
  sky?: CornerProps["sky"],
) =>
  function ChristmasStage({ placement }: SeasonalAtmosphereProps) {
    const shell = placement === "shell";
    return (
      <span className={cn("christmas-paper", evening)}>
        {shell && <Corner sky={sky} />}
        {lamp({
          drop: shell ? 56 : 0,
          children: (
            <>
              <Falling />
              <QuietSnow />
            </>
          ),
        })}
        {village}
      </span>
    );
  };

/** Advent begins with little light, the feast has all of it, and the last days are
 * quiet again. */
export const atmospheres: Readonly<
  Record<SeasonalStage, ComponentType<SeasonalAtmosphereProps>>
> = {
  ambient: picture(
    "christmas-ambient",
    (hang) => <StarLamp strength={0.6} {...hang} />,
    <Village candles={{ lit: 1, wax: 14 }} sky="stars" tree={{ snow: true }} />,
    FewFlakes,
  ),
  buildup: picture(
    "christmas-buildup",
    (hang) => <StarLamp strength={0.8} {...hang} />,
    <Village
      candles={{ lit: 3, wax: 13 }}
      sky="stars"
      tree={{ snow: true, trim: "half" }}
      crown="plain"
      presents={1}
    />,
    Snowfall,
  ),
  celebration: picture(
    "christmas-feast",
    (hang) => <StarLamp strength={1} lace {...hang} />,
    <Village
      candles={{ lit: 6, wax: 12 }}
      sky="stars"
      tree={{ trim: "all", lit: true }}
      crown="lit"
      presents={3}
    />,
    FeastSnow,
  ),
  "new-year-countdown": picture(
    "christmas-midnight",
    (hang) => <WatchLamp strength={0.8} left={3} {...hang} />,
    <Village
      candles={{ lit: 6, wax: 8 }}
      sky="stars"
      tree={{ trim: "all", lit: true }}
      crown="lit"
    />,
    Snowfall,
  ),
  "new-year": picture(
    "christmas-midnight",
    (hang) => <WatchLamp strength={1} left={0} shining {...hang} />,
    <>
      <Fireworks />
      <Village
        candles={{ lit: 6, wax: 6 }}
        sky="bursts"
        tree={{ trim: "all", lit: true }}
        crown="lit"
      />
    </>,
    Confetti,
    "bursts",
  ),
  afterglow: picture(
    "christmas-afterglow",
    (hang) => <StarLamp strength={0.38} {...hang} />,
    <Village
      candles={{ lit: 0, wax: 4 }}
      sky="moon"
      tree={{ snow: true, trim: "all" }}
      crown="plain"
    />,
    FewFlakes,
    "moon",
  ),
};
