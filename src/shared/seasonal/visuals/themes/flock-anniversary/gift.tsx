// A present seen from its corner. It stands beside the cake and on the edges.
import { Cast, disc, Fold, type Point, polygon, Sheet } from "../../kit";

export interface GiftProps {
  /** The near corner, and how wide the two sides beside it are. */
  readonly x: number;
  readonly base: number;
  readonly left: number;
  readonly right: number;
  readonly height: number;
  readonly tone: string;
  readonly ribbon: string;
  readonly step?: 1 | 3;
}

/** One side has the light and the other one looks away. */
export function Gift({
  x,
  base,
  left,
  right,
  height,
  tone,
  ribbon,
  step = 1,
}: GiftProps) {
  const top = base - height;
  /** Lid, ribbon and bow grow with the box, but never under what a pixel holds. */
  const size = Math.max(0.52, height / 26);
  const lid = 6.6 * size;
  const over = 1.8 * size;
  const wide = 5.2 * size;
  const at = (dx: number, y: number): Point => [
    x + dx,
    y - Math.abs(dx) * 0.12,
  ];
  const wall = (from: number, to: number, up: number, down: number) =>
    polygon([at(from, up), at(to, up), at(to, down), at(from, down)]);
  const bands = (up: number, down: number) =>
    wall(-left * 0.5 - wide / 2, -left * 0.5 + wide / 2, up, down) +
    wall(right * 0.5 - wide * 0.4, right * 0.5 + wide * 0.4, up, down);
  const bow = (side: number) => {
    const p = (dx: number, dy: number) =>
      `${(x + side * dx * size).toFixed(2)} ${(top + dy * size).toFixed(2)}`;
    return `M${p(0, -0.6)}C${p(3, -11)} ${p(12, -12)} ${p(11.6, -5.4)}C${p(11, -1.4)} ${p(5, -0.4)} ${p(0, -0.6)}Z`;
  };
  return (
    <Cast step={step}>
      <Fold
        tone={tone}
        lit={wall(-left, 0, top, base)}
        shade={wall(0, right, top, base)}
      />
      <Sheet tone={ribbon} edge={0} d={bands(top, base)} />
      <Cast step={1}>
        <Fold
          tone={tone}
          lit={wall(-left - over, 0, top - size, top + lid)}
          shade={wall(0, right + over, top - size, top + lid)}
        />
        <Sheet tone={ribbon} edge={0} d={bands(top - size, top + lid)} />
      </Cast>
      <Cast step={1}>
        <Fold tone={ribbon} lit={bow(-1)} shade={bow(1)} />
        <Sheet tone={ribbon} edge={0} d={disc(x, top - 1.4 * size, 2 * size)} />
      </Cast>
    </Cast>
  );
}
