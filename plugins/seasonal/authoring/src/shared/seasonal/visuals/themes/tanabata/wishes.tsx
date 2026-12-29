// What hangs in the bamboo: the wishes, the lantern and the paper chain.
import {
  Cast,
  curve,
  cut,
  Firelight,
  Line,
  Paper,
  type Point,
  polygon,
  rope,
  Sheet,
} from "../../kit";
import { type Kiriko, kiriko } from "./kiriko";

/** A place on a strip, from its top edge down and from its middle to the right. */
type Place = (down: number, out: number) => Point;

const spark = (place: Place, down: number, r: number) =>
  polygon(
    Array.from({ length: 8 }, (_, index) => {
      const angle = (index / 8) * Math.PI * 2;
      const reach = index % 2 ? r * 0.34 : r;
      return place(down - Math.cos(angle) * reach, Math.sin(angle) * reach);
    }),
  );
const diamond = (place: Place, down: number, tall: number, wide: number) =>
  polygon([
    place(down - tall / 2, 0),
    place(down, wide / 2),
    place(down + tall / 2, 0),
    place(down, -wide / 2),
  ]);
const chevron = (place: Place, down: number, rise: number, wide: number) =>
  polygon([
    place(down, 0),
    place(down + rise, wide / 2),
    place(down + rise + 2.6, wide / 2),
    place(down + 2.6, 0),
    place(down + rise + 2.6, -wide / 2),
    place(down + rise, -wide / 2),
  ]);
/** A stem with a leaf to each side. */
const sprout = (place: Place, down: number) =>
  [-1, 1]
    .map((side) =>
      polygon([
        place(down, side * 0.5),
        place(down - 1, side * 3),
        place(down - 5.4, side * 5.2),
        place(down - 3.6, side * 1.6),
      ]),
    )
    .join("");

/** The patterns, without a word on them. */
const patterns = {
  stars: (p: Place) => [
    spark(p, 30, 5.4),
    spark(p, 47, 3.4),
    spark(p, 59, 2.4),
  ],
  waves: (p: Place) => [34, 41, 48].map((down) => chevron(p, down, 3.4, 10)),
  diamonds: (p: Place) =>
    [24, 36, 47, 57].map((down, index) =>
      diamond(p, down, 9 - index, 6.6 - index * 0.7),
    ),
  leaves: (p: Place) => [34, 44, 54].map((down) => sprout(p, down)),
  moon: (p: Place) => [
    diamond(p, 34, 14, 8.4),
    spark(p, 50, 3),
    spark(p, 21, 2.4),
  ],
} satisfies Record<string, (place: Place) => readonly string[]>;
export type Pattern = keyof typeof patterns;

/** A strip that bows in the wind by `bow` px, and its end, which is turned up. */
function strip(length: number, width: number, bow: number, pattern: Pattern) {
  const top = 4;
  const half = width / 2;
  const place: Place = (down, out) => {
    const share = down / length;
    return [out - bow * Math.sin((Math.PI / 2) * share) * share, top + down];
  };
  const crease = length * 0.87;
  const tilt = 1.7;
  const edge = (side: number) =>
    [0, 0.2, 0.4, 0.6, 0.8, 1].map((share) =>
      place(share * (crease - side * tilt), side * half),
    );
  const [left, right] = [edge(-1), edge(1)];
  const [low, high] = [left[5], right[5]];
  const end = length - crease;
  return {
    face: cut(
      `${curve(left.toReversed())}L${curve(right).slice(1)}Z`,
      spark(place, 4.6, 1.5),
      ...patterns[pattern](place),
    ),
    flap: polygon([
      low,
      high,
      [high[0] - 4 - bow * 0.16, high[1] + end * 1.05],
      [low[0] - 3 - bow * 0.16, low[1] + end * 0.98],
    ]),
  };
}

export interface WishProps {
  /** A tone with a second one for its back, `<tone>-back`. */
  readonly tone: string;
  readonly length: number;
  readonly width?: number;
  /** How far the wind bows it, in px. */
  readonly bow?: number;
  readonly pattern: Pattern;
  /** The way to the lantern, as for a Cast. */
  readonly glow?: readonly [number, number];
}

/** One wish. Its 0 0 is the end of the thread. */
export function Wish({
  tone,
  length,
  width = 15,
  bow = 6,
  pattern,
  glow,
}: WishProps) {
  const { face, flap } = strip(length, width, bow, pattern);
  return (
    <Paper viewBox={`${-width - bow} 0 ${(width + bow) * 2} ${length + 8}`}>
      <Line tone="thread" width={0.9} d="M0 0V8" />
      <Cast step={3} glow={glow}>
        <Sheet tone={tone} edge={0.6} d={face} />
        <Sheet tone={`${tone}-back`} edge={0.6} d={flap} />
      </Cast>
    </Paper>
  );
}

/** The faces of a paper box and the stars in them. `lamp` lights them from inside, and
 * a `low` one is what the bright one lies on when the candle in it burns low. */
export const Skin = ({
  box: { faces, stars },
  lamp,
  low,
}: {
  box: Kiriko;
  lamp?: readonly [x: number, y: number, reach: number];
  low?: boolean;
}) => (
  <>
    {faces.map(({ tone, d }) => (
      <Sheet key={d} tone={`lamp${tone}`} edge={0} lamp={lamp} d={d} />
    ))}
    <Sheet tone="flame" edge={0} d={stars} />
    {low && (
      <Sheet tone="low" edge={0} d={faces.map(({ d }) => d).join("") + stars} />
    )}
  </>
);

const box = kiriko(30);

/** The lantern: the lamp of the picture. Its skin lies over the same skin with less
 * light in it, so it wavers and never goes out. */
export function Lantern() {
  const { top, foot } = box;
  const y = 5 - top;
  const [view, at] = [`-34 0 68 ${foot - top + 12}`, `translate(0 ${y})`];
  const lamp = [2, 3, 31] as const;
  return (
    <>
      <Paper viewBox={view} className="tanabata-lamp">
        <Cast step={3}>
          <g transform={at}>
            <Sheet
              tone="cap"
              d={polygon([
                [-1.4, top - 6],
                [1.4, top - 6],
                [1.4, top + 5],
                [-1.4, top + 5],
              ])}
            />
            <Skin box={box} lamp={lamp} low />
          </g>
        </Cast>
      </Paper>
      <Firelight flame="lantern">
        <Paper viewBox={view}>
          <g transform={at}>
            <Skin box={box} lamp={lamp} />
          </g>
        </Paper>
      </Firelight>
    </>
  );
}

/** A streamer below the lantern: a long ribbon in waves. Where it turns away from
 * the light, the paper shows its darker side. */
export function Streamer({
  tone,
  length,
  width = 5.4,
  wave = 3,
}: {
  tone: string;
  length: number;
  width?: number;
  wave?: number;
}) {
  const steps = 12;
  const middle = (share: number): Point => [
    wave * share ** 0.6 * Math.sin(share * Math.PI * 2.2),
    share * length,
  ];
  const edge = (side: number) =>
    Array.from({ length: steps + 1 }, (_, index): Point => {
      const [x, y] = middle(index / steps);
      return [x + (side * width) / 2, y];
    });
  const [left, right] = [edge(-1), edge(1)];
  // The end is cut like the tail of a swallow.
  const [endX, endY] = middle(1);
  const d = `${curve(left.toReversed())}L${curve(right).slice(1)}L${endX} ${endY - width * 0.7}Z`;
  return (
    <Paper viewBox={`${-width - wave} 0 ${(width + wave) * 2} ${length + 4}`}>
      <Cast step={2}>
        <Sheet tone={tone} d={d} />
      </Cast>
    </Paper>
  );
}

/** A paper chain between two points: rings in two colours, seen by turns from the
 * front and from the side. */
export function chain(from: Point, to: Point, sag: number, size: number) {
  const line = rope(from, to, sag);
  const count = Math.round(
    (Math.hypot(to[0] - from[0], to[1] - from[1]) + sag * 0.9) / (size * 0.74),
  );
  return Array.from({ length: count }, (_, index) => {
    const { x, y, turn } = line.at((index + 0.5) / count);
    const angle = (turn * Math.PI) / 180;
    const flat = index % 2 === 1;
    const oval = (long: number, wide: number) =>
      polygon(
        Array.from({ length: 14 }, (_, step) => {
          const around = (step / 14) * Math.PI * 2;
          const [a, b] = [Math.cos(around) * long, Math.sin(around) * wide];
          return [
            x + Math.sin(angle) * a + Math.cos(angle) * b,
            y - Math.cos(angle) * a + Math.sin(angle) * b,
          ] as const;
        }),
        1,
      );
    return {
      flat,
      d: flat
        ? oval(size * 0.52, size * 0.17)
        : cut(oval(size * 0.56, size * 0.44), oval(size * 0.33, size * 0.22)),
    };
  });
}
