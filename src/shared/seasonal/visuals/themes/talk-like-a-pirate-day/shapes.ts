// What only this occasion cuts: twisted rope, furled canvas, breaking waves, palm
// fronds and torn chart. The rules are those of kit/paper/scissors.ts: one unit is
// one px, y grows downwards, and every outline runs clockwise.
import {
  curve,
  type Folded,
  type Place,
  type Point,
  seededRandom,
} from "../../kit";

const RADIANS = Math.PI / 180;
const p = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`;
const mix = (from: number, to: number, share: number) =>
  from + (to - from) * share;

/** A point beside a line: so far along it, and so far across to its right. */
export const beside = (
  { x, y, turn }: Place,
  along: number,
  across: number,
): Point => {
  const [sin, cos] = [Math.sin(turn * RADIANS), Math.cos(turn * RADIANS)];
  return [x + sin * along + cos * across, y - cos * along + sin * across];
};

/** Places on the smooth line through the points, `gap` px apart. */
function walk(points: readonly Point[], gap: number): Place[] {
  const near = (index: number) =>
    points[Math.min(points.length - 1, Math.max(0, index))];
  const line: Point[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const [a, b, c, d] = [-1, 0, 1, 2].map((offset) => near(index + offset));
    for (let step = 0; step < 24; step += 1) {
      const t = step / 24;
      const [x, y] = ([0, 1] as const).map(
        (axis) =>
          0.5 *
          (2 * b[axis] +
            (c[axis] - a[axis]) * t +
            (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t ** 2 +
            (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t ** 3),
      );
      line.push([x, y]);
    }
  }
  line.push(points[points.length - 1]);

  const places: Place[] = [];
  let left = gap / 2;
  for (let index = 1; index < line.length; index += 1) {
    const [[x0, y0], [x1, y1]] = [line[index - 1], line[index]];
    const length = Math.hypot(x1 - x0, y1 - y0);
    const turn = Math.atan2(x1 - x0, y0 - y1) / RADIANS;
    while (left <= length) {
      const share = left / length;
      places.push({ x: mix(x0, x1, share), y: mix(y0, y1, share), turn });
      left += gap;
    }
    left -= length;
  }
  return places;
}

interface Laid {
  /** The dark line between the strands, for a Line a little thinner than the rope. */
  readonly core: string;
  readonly strands: string;
}

/** A rope that was laid from strands. Holds from 3 px, thinner ones are a Line. */
export function laid(points: readonly Point[], width: number): Laid {
  const gap = width * 0.86;
  const strands = walk(points, gap).map((place) => {
    const at = (along: number, across: number) =>
      p(...beside(place, along * gap, across * width));
    return `M${at(-0.78, 0.4)}C${at(-0.4, 0.12)} ${at(-0.1, -0.14)} ${at(0.12, -0.46)}Q${at(0.5, -0.62)} ${at(0.78, -0.4)}C${at(0.4, -0.12)} ${at(0.1, 0.14)} ${at(-0.12, 0.46)}Q${at(-0.5, 0.62)} ${at(-0.78, 0.4)}Z`;
  });
  return { core: curve(points), strands: strands.join("") };
}

interface Furl {
  /** The layers of the roll, from the one behind to the one in front. */
  readonly layers: readonly string[];
  /** What the lashings gather. */
  readonly creases: string;
}

/** Heights of the three layers at a lashing, in the middle of a bay, and where they
 * swell most. The roll is one piece, so the lashings pinch it only a little. */
const LAYERS = [
  { tied: 0.72, swell: 1, peak: 0.46 },
  { tied: 0.5, swell: 0.66, peak: 0.66 },
  { tied: 0.24, swell: 0.3, peak: 0.34 },
];

/** Canvas rolled up along a yard. `knots` are the places of the lashings on it, 0 to
 * 1, and the roll swells between them. */
export function furl({
  from: [x0, y0],
  to: [x1, y1],
  knots,
  above,
  below,
  seed,
}: {
  readonly from: Point;
  readonly to: Point;
  readonly knots: readonly number[];
  /** How far it swells over and under the line, in px at its thick end. */
  readonly above: number;
  readonly below: number;
  readonly seed: string;
}): Furl {
  const random = seededRandom(seed);
  const slim = (share: number) => 1 - 0.42 * share;
  /** A place on the yard, and so far above it. */
  const at = (share: number, high: number): Point => [
    mix(x0, x1, share),
    mix(y0, y1, share) - high * slim(share),
  ];
  const swells = knots.slice(1).map(() => 0.88 + random() * 0.26);
  const layers = LAYERS.flatMap(({ tied, swell, peak }) =>
    knots.slice(1).map((end, bay) => {
      const start = knots[bay];
      const place = (share: number) => mix(start, end, share);
      const top = above * swell * swells[bay] * (0.94 + random() * 0.12);
      const crown = peak + (random() - 0.5) * 0.14;
      const sag = below * (0.8 + random() * 0.4);
      const upper = curve([
        at(place(0), above * tied),
        at(place(crown * 0.42), mix(above * tied, top, 0.74)),
        at(place(crown), top),
        at(place(mix(crown, 1, 0.6)), mix(above * tied, top, 0.68)),
        at(place(1), above * tied),
      ]);
      const lower = curve([
        at(place(1), below * -0.46),
        at(place(0.74), -sag * 0.94),
        at(place(0.36), -sag),
        at(place(0), below * -0.46),
      ]);
      return `${upper}${lower.replace("M", "L")}Z`;
    }),
  );
  const creases = knots
    .slice(1, -1)
    .flatMap((knot, index) =>
      [-1, 1].flatMap((side) => {
        const bay = side < 0 ? knot - knots[index] : knots[index + 2] - knot;
        return [0.62, 0.36, 0.1].map((high) => {
          const reach = side * bay * (0.16 + random() * 0.16);
          return curve([
            at(knot + side * bay * 0.045, above * high),
            at(knot + reach * 0.55, above * (high + 0.05)),
            at(knot + reach, above * (high + 0.02 + random() * 0.08)),
          ]);
        });
      }),
    )
    .join("");
  return { layers, creases };
}

interface Surf {
  readonly from: number;
  readonly to: number;
  /** Height of the still water, and how deep the sheet reaches below the edge. */
  readonly base: number;
  readonly floor: number;
  /** Average width and height of a wave. They run to the left. */
  readonly step: number;
  readonly rise: number;
  readonly seed: string;
  /** Share of the waves that break with a curled lip. */
  readonly curl?: number;
  /** The water runs out flat over so many px at the left end, or at the right one. */
  readonly fade?: number;
  readonly fadeEnd?: number;
  /** Px that all crests stand higher and wider, for the foam behind a row. */
  readonly swell?: number;
}

/** One row of waves for the machinery of a toy theatre: a sheet that slides. */
export function surf({
  from,
  to,
  base,
  floor,
  step,
  rise,
  seed,
  curl = 0.7,
  fade = 0,
  fadeEnd = 0,
  swell = 0,
}: Surf): string {
  const random = seededRandom(seed);
  /** From 0 at an open end to 1. The water sinks there together with its waves. */
  const strength = (x: number) =>
    [
      [x - from, fade],
      [to - x, fadeEnd],
    ].reduce((all, [far, wide]) => {
      const share = wide ? Math.min(1, Math.max(0, far / wide)) : 1;
      return all * share * share * (3 - 2 * share);
    }, 1);
  const level = (x: number) => floor + (base - swell - floor) * strength(x);
  let d = `M${p(from, floor)}L${p(from, level(from))}`;
  let x = from;
  while (x < to) {
    const [size, tall, breaks] = [random(), random(), random() < curl];
    const width = step * (0.78 + size * 0.5);
    const high = rise * (0.62 + tall * 0.6) * strength(x + width / 2) + swell;
    const [a, b] = [level(x), level(x + width)];
    const at = (share: number, up: number) =>
      p(x + width * share, mix(a, b, share) - high * up);
    d +=
      breaks && high > 5
        ? `C${at(0.2, -0.02)} ${at(0.41, 0.2)} ${at(0.42, 0.56)}C${at(0.42, 0.74)} ${at(0.34, 0.82)} ${at(0.22, 0.72)}C${at(0.3, 1.02)} ${at(0.55, 1.12)} ${at(0.68, 0.74)}C${at(0.77, 0.45)} ${at(0.86, 0.04)} ${at(1, 0)}`
        : `C${at(0.24, 0)} ${at(0.32, 0.7)} ${at(0.46, 0.72)}C${at(0.62, 0.74)} ${at(0.76, 0)} ${at(1, 0)}`;
    x += width;
  }
  return `${d}L${p(x, floor)}Z`;
}

/** A palm frond, folded along its rib: it leaves (x, y) towards `turn` and bends
 * down over its length. */
export function frond({
  x,
  y,
  turn,
  length,
  droop,
  width = length * 0.34,
  leaves = 8,
}: {
  readonly x: number;
  readonly y: number;
  readonly turn: number;
  readonly length: number;
  /** Px that its end hangs lower. */
  readonly droop: number;
  readonly width?: number;
  readonly leaves?: number;
}): Folded {
  const root: Place = { x, y, turn };
  const [mx, my] = beside(root, length * 0.55, 0);
  const [ex, ey] = beside(root, length, 0);
  const rib = walk(
    [
      [x, y],
      [mx, my + droop * 0.24],
      [ex, ey + droop],
    ],
    length / (leaves * 2),
  );
  const side = (mirror: number) => {
    let d = `M${p(x, y)}`;
    for (let index = 0; index + 1 < rib.length; index += 2) {
      const share = index / (rib.length - 1);
      const wide =
        (width / 2) * Math.sin(Math.PI * (0.2 + share * 0.72)) ** 0.8;
      d += `L${p(...beside(rib[index], 0, mirror * wide * 0.28))}`;
      d += `L${p(...beside(rib[index + 1], length * 0.1, mirror * wide))}`;
    }
    const tip = rib[rib.length - 1];
    d += `L${p(...beside(tip, length * 0.08, 0))}`;
    for (const place of rib.toReversed()) d += `L${p(place.x, place.y)}`;
    return `${d}Z`;
  };
  // Its left side looks up while it points to the right, and the other way round.
  const [left, right] = [side(-1), side(1)];
  return Math.sin(turn * RADIANS) >= 0
    ? { lit: left, shade: right }
    : { lit: right, shade: left };
}
