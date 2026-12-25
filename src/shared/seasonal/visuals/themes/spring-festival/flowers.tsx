// Flowers that set pieces and trim share, each in one Cast of its own.
import {
  blossom,
  Cast,
  curve,
  disc,
  Fold,
  leaf,
  Line,
  Paper,
  type Point,
  Sheet,
} from "../../kit";
import { cowslip, seed, tulip } from "./cuts";

export function Blossom({
  tone,
  at: [x, y],
  r,
  petals = 5,
  heart = "lemon",
  turn = 0,
}: {
  tone: string;
  at: Point;
  r: number;
  petals?: number;
  heart?: string;
  turn?: number;
}) {
  return (
    <Cast step={1}>
      <Fold
        tone={tone}
        {...blossom({ x, y, r, petals, turn, notch: petals > 6 ? 0 : 0.08 })}
      />
      <Sheet tone={heart} edge={0} d={disc(x, y, r * 0.25)} />
    </Cast>
  );
}

export interface FlowerProps {
  readonly x: number;
  readonly base: number;
  readonly height: number;
  /** Of the cup or of one bell. */
  readonly size: number;
  /** Degrees it leans to the right. */
  readonly lean?: number;
}

export function Tulip({
  x,
  base,
  height,
  size,
  tone,
  lean = 0,
}: FlowerProps & { tone: string }) {
  const top: Point = [x + lean * height * 0.02, base - height + size];
  const { back, front } = tulip({ x: top[0], y: top[1], turn: lean, size });
  const foliage = [
    { turn: -20 + lean * 0.4, length: 0.62, width: 0.42 },
    { turn: 27 + lean * 0.4, length: 0.5, width: 0.4 },
  ];
  return (
    <Cast step={2}>
      <Line
        tone="stem"
        width={size * 0.15}
        d={curve([
          [x, base],
          [x + (top[0] - x) * 0.2, base - height * 0.4],
          top,
        ])}
      />
      {foliage.map(({ turn, length, width }) => (
        <Fold
          key={turn}
          tone="leaf"
          {...leaf({
            x,
            y: base,
            turn,
            length: height * length,
            width: size * width,
            belly: 0.37,
          })}
        />
      ))}
      <Fold tone={tone} {...back} />
      <Cast step={1}>
        <Fold tone={tone} {...front} />
      </Cast>
    </Cast>
  );
}

export function Cowslip({
  x,
  base,
  height,
  size,
  lean = 20,
  bells = 6,
}: FlowerProps & { bells?: number }) {
  const top: Point = [x + lean * height * 0.006, base - height];
  const flower = cowslip({ x: top[0], y: top[1], turn: lean, size, bells });
  return (
    <Cast step={2}>
      {[-58, 52, -24, 24].map((turn, index) => (
        <Fold
          key={turn}
          tone="leaf"
          {...leaf({
            x,
            y: base,
            turn,
            length: size * (1.7 - index * 0.12),
            width: size * 0.62,
            belly: 0.6,
          })}
        />
      ))}
      <Line
        tone="stem"
        width={size * 0.16}
        d={`${curve([[x, base], [x + (top[0] - x) * 0.3, base - height * 0.5], top])}${flower.stalks}`}
      />
      <Sheet tone="stem" edge={0} d={flower.cups} />
      <Fold tone="lemon" {...flower.bells} />
    </Cast>
  );
}

/** A dandelion seed in the air, on a square of 24. The large ones have more hairs, and
 * all hairs stay about a pixel wide. It fills its box. */
export function FlyingSeed({
  tone = "seed",
  hairs = 10,
  width = 0.8,
}: {
  tone?: string;
  hairs?: number;
  width?: number;
}) {
  const down = seed(11, hairs);
  return (
    <Paper viewBox="-12 -12 24 24">
      <Cast step={1}>
        <Line tone={`${tone}-stalk`} width={width * 1.25} d={down.stalk} />
        <Sheet tone={`${tone}-web`} edge={0} d={down.web} />
        <Line tone={tone} width={width} d={down.hairs} />
        <Sheet tone={`${tone}-grain`} edge={0} d={down.grain} />
      </Cast>
    </Paper>
  );
}
