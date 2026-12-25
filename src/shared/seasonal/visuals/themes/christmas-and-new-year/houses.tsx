// The village: houses and a church of folded card, with snow on their roofs.
import {
  arch,
  Cast,
  Fold,
  Line,
  type Point,
  polygon,
  Sheet,
  star,
  strip,
  trace,
} from "../../kit";
import { Bloom } from "./light";
import { box } from "./shapes";

/** A window with a cross in it, its foot in the middle at (x, y). */
const WINDOW = { width: 5.4, height: 6.6, bar: 0.7 } as const;
const cross = ([x, y]: Point) => {
  const { width, height, bar } = WINDOW;
  const [wide, high] = [(width - bar) / 2, (height - bar) / 2];
  return [-width / 2, bar / 2]
    .flatMap((dx) =>
      [0, high + bar].map((dy) => box(x + dx, y - height + dy, wide, high)),
    )
    .join("");
};

export interface HouseProps {
  readonly tone: string;
  /** The near corner between the gable and the long side. */
  readonly x: number;
  readonly base: number;
  readonly gable: number;
  readonly side: number;
  readonly wall: number;
  readonly rise: number;
  /** Feet of the windows, from the near corner. */
  readonly windows: readonly Point[];
  /** Smoke from its chimney. */
  readonly smoke?: boolean;
}

/** Its gable faces the light, its long side looks away. */
export function House({
  tone,
  x,
  base,
  gable,
  side,
  wall,
  rise,
  windows,
  smoke,
}: HouseProps) {
  const top = base - wall;
  const [left, ridge] = [x - gable, top - rise];
  const peak = x - gable / 2;
  const slope = rise / (gable / 2);
  const lights = windows.map(([dx, dy]): Point => [x + dx, base - dy]);
  const stack = { x: peak + side * 0.62, y: ridge + 3 };
  return (
    <>
      {smoke && (
        <Sheet
          tone="smoke"
          edge={0.3}
          d={strip(
            trace(
              [
                [stack.x + 2, stack.y - 6],
                [stack.x + 6, stack.y - 12],
                [stack.x + 2, stack.y - 18],
                [stack.x + 7, stack.y - 25],
                [stack.x + 5, stack.y - 32],
              ],
              3,
            ),
            (share) => 1 + 2.6 * Math.sin(Math.PI * (0.1 + share * 0.9)),
          )}
        />
      )}
      <Cast step={2}>
        <Fold
          tone={tone}
          lit={polygon([
            [left, base],
            [left, top],
            [peak, ridge],
            [x, top],
            [x, base],
          ])}
          shade={polygon([
            [x, base],
            [x, top],
            [x + side, top],
            [x + side, base],
          ])}
        />
        <Sheet tone={tone} d={box(stack.x, stack.y - 6, 4.2, 9)} />
        <Sheet tone="snow" d={box(stack.x - 0.7, stack.y - 7.4, 5.6, 2)} />
        <Fold
          tone="roof"
          lit={polygon([
            [left - 2.4, top + 2.4 * slope],
            [peak, ridge],
            [x + 2.4, top + 2.4 * slope],
            [x - 0.4, top + 2.4 * slope + 0.8],
            [peak, ridge + 4.2],
            [left + 0.4, top + 2.4 * slope + 0.8],
          ])}
          shade={polygon([
            [peak, ridge],
            [peak + side, ridge],
            [x + side + 2.4, top + 2.4 * slope],
            [x + 2.4, top + 2.4 * slope],
          ])}
        />
      </Cast>
      <Bloom
        color="var(--christmas-pane)"
        strength={0.55}
        r={9}
        at={lights.map(([wx, wy]): Point => [wx, wy - 3])}
      />
      <Sheet tone="window" edge={0} d={lights.map(cross).join("")} />
      <Bloom
        color="var(--christmas-pane)"
        strength={0.5}
        r={[11, 3.4]}
        at={lights
          .filter(([, wy]) => base - wy < 8)
          .map(([wx]): Point => [wx, base + 2.6])}
      />
    </>
  );
}

export function Church({ x, base }: { x: number; base: number }) {
  const [left, right] = [x - 8, x + 8];
  const nave = right + 27;
  const windows = [8, 18].map((dx) =>
    arch({ x: right + dx, base: base - 5, width: 3.8, height: 8 }),
  );
  return (
    <>
      <Cast step={2}>
        <Sheet tone="wall-slate" edge={0} d={box(right, base - 16, 27, 16)} />
        <Sheet
          tone="roof"
          d={polygon([
            [right - 1, base - 29],
            [nave - 5, base - 29],
            [nave + 2, base - 14.4],
            [right - 1, base - 14.4],
          ])}
        />
        <Sheet tone="wall-slate" d={box(left, base - 31, right - left, 31)} />
        <Fold
          tone="spire"
          lit={polygon([
            [left - 2.2, base - 30],
            [x, base - 56],
            [x, base - 30],
          ])}
          shade={polygon([
            [x, base - 30],
            [x, base - 56],
            [right + 2.2, base - 30],
          ])}
        />
        <Line
          tone="gold"
          width={0.8}
          d={`M${x} ${base - 55}L${x} ${base - 59}`}
        />
        <Fold tone="gold" edge={0.4} {...star({ x, y: base - 60, r: 3.8 })} />
      </Cast>
      <Bloom
        color="var(--christmas-pane)"
        strength={0.5}
        r={8}
        at={[
          [right + 8, base - 9],
          [right + 18, base - 9],
          [x, base - 19],
        ]}
      />
      <Sheet
        tone="window"
        edge={0}
        d={
          windows.join("") + arch({ x, base: base - 14, width: 5, height: 10 })
        }
      />
      <Sheet
        tone="trunk"
        edge={0}
        d={arch({ x, base, width: 6, height: 9.5 })}
      />
    </>
  );
}
