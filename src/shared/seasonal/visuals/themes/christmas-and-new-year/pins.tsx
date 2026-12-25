// The lamps of the picture in small: as a pin on the toast, and lit on the chat's edge
// where the panel has no room for the large one.
import type { ComponentType, ReactNode } from "react";
import type { SeasonalStage } from "../../../calendar";
import {
  Cast,
  disc,
  Emblem,
  Firelight,
  Fold,
  frame,
  Hanging,
  Paper,
  polygon,
  Sheet,
  star,
} from "../../kit";
import type { SeasonalArtProps } from "../../theme";
import { Bloom } from "./light";
import { box } from "./shapes";

/** Marks at the hours, longer at the quarters. */
const HOURS = Array.from({ length: 12 }, (_, hour) => {
  const p = frame(0, 0, hour * 30);
  const [near, half] = hour % 3 ? [6.5, 0.4] : [5.5, 0.55];
  return polygon([p(near, -half), p(7.7, -half), p(7.7, half), p(near, half)]);
}).join("");
const hand = (turn: number, long: number, wide: number) => {
  const p = frame(0, 0, turn);
  return polygon([
    p(-1.5, -wide / 2),
    p(long, -wide / 3),
    p(long, wide / 3),
    p(-1.5, wide / 2),
  ]);
};

/** `left` minutes to twelve. Around 0 0, 10.4 px to the rim and 13.7 up to the crown. */
const Watch = ({ left }: { left: number }) => (
  <>
    <Sheet
      tone="gold-back"
      d={disc(0, -11.4, 2.3) + box(-1.6, -11.2, 3.2, 2)}
    />
    <Sheet tone="gold" d={disc(0, 0, 10.4)} />
    <Sheet tone="dial" edge={0.4} d={disc(0, 0, 8.6)} />
    <Sheet tone="numeral" edge={0} d={HOURS} />
    <Sheet
      tone="hand"
      edge={0}
      d={hand(-left / 2, 5.1, 1.9) + hand(-left * 6, 7.2, 1.3)}
    />
    <Sheet tone="gold" edge={0} d={disc(0, 0, 1.1)} />
  </>
);

/** A pin fills its slot, so its shadow is shorter than that of a Cast. */
const Pin = ({ y, children }: { y: number; children: ReactNode }) => (
  <Emblem className="christmas-paper">
    <g className="christmas-pin" transform={`translate(14 ${y})`}>
      {children}
    </g>
  </Emblem>
);

const StarPin = () => (
  <Pin y={13.4}>
    <Fold
      tone="gold-back"
      {...star({ r: 10, points: 8, turn: 22.5, inner: 0.5 })}
    />
    <Fold tone="gold" {...star({ r: 12.9, points: 8, inner: 0.38 })} />
  </Pin>
);
const watchPin = (left: number) =>
  function WatchPin() {
    return (
      <Pin y={14.6}>
        <Watch left={left} />
      </Pin>
    );
  };
export const toastPins: Readonly<
  Record<SeasonalStage, ComponentType<SeasonalArtProps>>
> = {
  ambient: StarPin,
  buildup: StarPin,
  celebration: StarPin,
  "new-year-countdown": watchPin(4),
  "new-year": watchPin(0),
  afterglow: StarPin,
};

/** Where the small lamp hangs, from the left end of the chat's edge. */
export const LAMPLET = { x: 217, y: 9.4 } as const;

export interface LampletProps {
  /** Minutes to twelve on the watch. Without it the lamp is the star. */
  readonly left?: number;
  readonly strength: number;
}

/** It hangs behind the snow of the edge, in the 17 px above the transcript. */
export function Lamplet({ left, strength }: LampletProps) {
  return (
    <span className="christmas-lamplet">
      <Firelight room="lamplet">
        <Paper viewBox={`${LAMPLET.x - 22} ${LAMPLET.y - 9} 44 18`}>
          <Bloom
            color="var(--christmas-flame)"
            strength={strength}
            r={[20, 8.4]}
            at={[[LAMPLET.x, LAMPLET.y]]}
          />
        </Paper>
      </Firelight>
      <Hanging x={LAMPLET.x} thread={2.6} swing={8}>
        <Paper viewBox="-8 -1 16 15">
          {left === undefined ? (
            <g transform="translate(0 6.6)">
              <Cast step={1}>
                <Fold
                  tone="ray3"
                  edge={0}
                  {...star({ r: 5.8, points: 8, turn: 22.5, inner: 0.55 })}
                />
                <Fold
                  tone="ray1"
                  edge={0.3}
                  {...star({ r: 6.8, points: 8, inner: 0.46 })}
                />
              </Cast>
              <Bloom
                color="var(--christmas-heart)"
                strength={1}
                r={5.2}
                at={[[0, 0]]}
              />
            </g>
          ) : (
            <g transform="translate(0 7) scale(0.53)">
              <Cast step={1}>
                <Watch left={left} />
              </Cast>
            </g>
          )}
        </Paper>
      </Hanging>
    </span>
  );
}
