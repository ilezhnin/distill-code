// Paper fireworks above the candle arch, one at a time. The heart of a burst climbs as
// a spark and opens, and its rim follows. Between two of them the sky is still.
import { Cast, Fold, MarginPiece, Paper, Pivot, Sheet, star } from "../../kit";
import { Bloom } from "./light";
import { dots, petals } from "./shapes";

interface BurstProps {
  readonly r: number;
  /** The tone of its rim, of its heart, and the light it gives. */
  readonly rim: string;
  readonly heart: string;
  readonly glow: string;
}

const Rim = ({ r, rim, heart }: BurstProps) => (
  <Paper viewBox={`${-r * 1.2} ${-r * 1.2} ${r * 2.4} ${r * 2.4}`}>
    <Cast step={2}>
      <Fold
        tone={rim}
        edge={0.4}
        {...petals(16, r * 0.56, r * 0.94, r * 0.078)}
      />
      <Fold
        tone={heart}
        edge={0.3}
        {...petals(16, r * 0.66, r * 0.84, r * 0.05, 0.5)}
      />
      <Sheet tone={heart} edge={0.3} d={dots(16, r, r * 0.022)} />
      <Sheet tone={rim} edge={0.3} d={dots(16, r * 0.92, r * 0.018, 0.5)} />
    </Cast>
  </Paper>
);

const Heart = ({ r, rim, heart, glow }: BurstProps) => (
  <Paper viewBox={`${-r * 1.4} ${-r * 1.4} ${r * 2.8} ${r * 2.8}`}>
    <Bloom color={glow} strength={0.75} r={r * 1.35} at={[[0, 0]]} />
    <Cast step={2}>
      <Fold
        tone={heart}
        edge={0.4}
        {...petals(16, r * 0.27, r * 0.54, r * 0.062, 0.5)}
      />
      <Fold
        tone={rim}
        edge={0.3}
        {...petals(16, r * 0.3, r * 0.44, r * 0.04)}
      />
      <Sheet tone={rim} edge={0.3} d={dots(16, r * 0.5, r * 0.02)} />
      <Fold
        tone="hung"
        edge={0.3}
        {...petals(8, r * 0.07, r * 0.23, r * 0.05)}
      />
      <Fold
        tone={heart}
        edge={0}
        {...star({ r: r * 0.07, points: 8, inner: 0.5 })}
      />
    </Cast>
  </Paper>
);

const BURSTS = [
  {
    x: 132,
    y: 128,
    r: 74,
    rim: "gold",
    heart: "berry",
    glow: "var(--christmas-burst-gold)",
  },
  {
    x: 254,
    y: 236,
    r: 54,
    rim: "teal",
    heart: "gold",
    glow: "var(--christmas-burst-teal)",
  },
  {
    x: 70,
    y: 262,
    r: 60,
    rim: "berry",
    heart: "ice",
    glow: "var(--christmas-burst-berry)",
  },
] as const;

export function Fireworks() {
  return (
    <MarginPiece
      side="right"
      anchor="bottom-corner"
      width={344}
      height={560}
      least={0.28}
    >
      {BURSTS.map(({ x, y, ...burst }, index) => (
        <Pivot key={burst.rim} x={x} y={y} className="christmas-burst">
          <span className="christmas-burst-rim" data-order={index}>
            <Rim {...burst} />
          </span>
          <span className="christmas-burst-heart" data-order={index}>
            <Heart {...burst} />
          </span>
        </Pivot>
      ))}
    </MarginPiece>
  );
}
