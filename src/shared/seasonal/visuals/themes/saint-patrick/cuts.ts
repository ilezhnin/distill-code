// Shapes that only this occasion is cut from: clover, rain, dry stone and plaits.
// The rules are those of kit/paper/scissors.ts.
import {
  at,
  clockwise,
  type Folded,
  frame,
  halves,
  join,
  type Place,
  type Point,
  polygon,
  seededRandom,
  strip as stripOf,
} from "../../kit";

/** How far the wind carries rain and leaves to the right on one px down. The cuts at
 * the end of the bow follow it too. */
export const SLANT = 0.2;

interface Placed {
  readonly x?: number;
  readonly y?: number;
  /** Degrees, clockwise from straight up. */
  readonly turn?: number;
}

/** One folded heart of a clover, `broad` across as a share of its length. */
export function heart({
  x = 0,
  y = 0,
  turn = 0,
  r,
  broad = 0.5,
}: Placed & { readonly r: number; readonly broad?: number }): Folded {
  const place = frame(x, y, turn);
  const half = (side: number) => {
    const p = (along: number, across: number) =>
      at(...place(along * r, side * across * r));
    return clockwise(
      `M${p(0.02, 0)}C${p(0.14, 0.12)} ${p(0.36, broad)} ${p(0.7, broad)}C${p(1, broad)} ${p(1.07, 0.13)} ${p(0.85, 0)}Z`,
    );
  };
  return halves(turn, half(-1), half(1));
}

/** A clover leaf: three hearts around its stalk, or four for luck. */
export const clover = ({
  turn = 0,
  hearts = 3,
  ...rest
}: Placed & { readonly r: number; readonly hearts?: 3 | 4 }): Folded =>
  join(
    ...Array.from({ length: hearts }, (_, index) =>
      heart({
        ...rest,
        turn: (turn + (360 / hearts) * index) % 360,
        broad: hearts === 3 ? 0.59 : 0.5,
      }),
    ),
  );

/** A drop of rain that hangs from its tip at (x, y), folded down the middle. */
export function drop({
  x = 0,
  y = 0,
  length,
  width = length * 0.52,
}: Omit<Placed, "turn"> & {
  readonly length: number;
  readonly width?: number;
}): Folded {
  const half = (side: number) => {
    const p = (down: number, across: number) =>
      at(x + side * across * width, y + down * length);
    return clockwise(
      `M${p(0, 0)}C${p(0.3, 0.05)} ${p(0.44, 0.5)} ${p(0.72, 0.5)}C${p(0.9, 0.5)} ${p(1, 0.29)} ${p(1, 0)}Z`,
    );
  };
  return { lit: half(-1), shade: half(1) };
}

/** A paper fan: pleats around (x, y) from one turn to another. Each pleat ends in a
 * round, so half a fan is a puff of a cloud and a whole one a sun. */
export function fan({
  x,
  y,
  r,
  pleats,
  from = -90,
  to = 90,
  wave = 0.045,
  wheel = false,
}: {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly pleats: number;
  readonly from?: number;
  readonly to?: number;
  /** How deep the edge is cut between two pleats, as a share of `r`. */
  readonly wave?: number;
  /** For one that turns: all pleats are lit on the same side, so no turn shows. */
  readonly wheel?: boolean;
}): Folded {
  const step = (to - from) / pleats;
  const place = (turn: number, along: number) =>
    at(...frame(x, y, turn)(along, 0));
  return join(
    ...Array.from({ length: pleats }, (_, index) => {
      const turn = from + step * (index + 0.5);
      const half = (side: number) => {
        const valley = turn + (side * step) / 2;
        return clockwise(
          `M${at(x, y)}L${place(turn, r)}Q${place(turn + side * step * 0.32, r)} ${place(valley, r * (1 - wave))}Z`,
        );
      };
      const [left, right] = [half(-1), half(1)];
      return wheel ? { lit: left, shade: right } : halves(turn, left, right);
    }),
  );
}

/** Height of the ground at x. */
export type Ground = (x: number) => number;

/** From the lowest course to the highest: where it starts and ends, and its height. */
type Course = readonly [from: number, to: number, height: number];

/**
 * A wall without mortar. No joint stands over another one, no two stones are alike,
 * and thin slabs stand on edge along its top and lean on each other. Each string is
 * one stone.
 */
export function dryStone({
  courses,
  ground,
  seed,
  wide = [15, 31],
  gap = 1.8,
  slabs,
}: {
  readonly courses: readonly Course[];
  readonly ground: Ground;
  readonly seed: string;
  readonly wide?: readonly [number, number];
  readonly gap?: number;
  /** Where the slabs on top begin and end, how high they stand and how far they lean. */
  readonly slabs?: {
    readonly from: number;
    readonly to: number;
    readonly height: number;
    readonly width: number;
    readonly lean: number;
  };
}): {
  readonly stones: string[];
  readonly top: string[];
  /** The sheet behind the joints. */
  readonly back: string;
} {
  const random = seededRandom(seed);
  const off = (by: number) => (random() * 2 - 1) * by;
  const stones: string[] = [];
  const back: string[] = [];
  const half = gap / 2;
  let below: number[] = [];
  let low = 0;
  for (const [from, to, height] of courses) {
    const joints: number[] = [];
    const [foot, head] = [low, low + height];
    for (let left = from; left < to - 1; ) {
      let right = left + wide[0] + random() * (wide[1] - wide[0]);
      const joint = below.find((x) => Math.abs(x - right) < 5);
      if (joint !== undefined) right = joint + (right < joint ? -6 : 6);
      if (to - right < wide[0] * 0.7) right = to;
      const middle = (left + right) / 2;
      const y = (x: number, up: number) => ground(x) - up;
      stones.push(
        polygon(
          [
            [left + half + off(0.8), y(left, foot) - half],
            [left + half + off(1.3), y(left, head) + half + off(1)],
            [middle + off(4), y(middle, head) + half - 0.5 + off(1)],
            [right - half + off(1.3), y(right, head) + half + off(1)],
            [right - half + off(0.8), y(right, foot) - half],
            [middle + off(4), y(middle, foot) - half + off(0.6)],
          ],
          Math.min(right - left, height) * 0.27,
        ),
      );
      joints.push(right);
      left = right;
    }
    back.push(
      polygon([
        [from + 3, ground(from + 3) - foot],
        [from + 3, ground(from + 3) - head + 2.5],
        [to - 3, ground(to - 3) - head + 2.5],
        [to - 3, ground(to - 3) - foot],
      ]),
    );
    below = joints;
    low = head - 0.01;
  }
  const top: string[] = [];
  if (slabs) {
    for (let x = slabs.from; x < slabs.to; ) {
      const width = slabs.width * (0.75 + random() * 0.6);
      const high = slabs.height * (0.78 + random() * 0.4);
      const middle = x + width / 2;
      const place = frame(
        middle,
        ground(middle) - low + 0.6,
        slabs.lean + off(4),
      );
      top.push(
        polygon(
          [
            place(0, -width / 2),
            place(high * (0.8 + off(0.1)), -width / 2 + off(0.6)),
            place(high, off(width * 0.24)),
            place(high * (0.8 + off(0.1)), width / 2),
            place(0, width / 2),
          ],
          Math.min(2.2, width * 0.24),
        ),
      );
      x += width + 0.9;
    }
  }
  return { stones, top, back: back.join("") };
}

/** A strip of paper with its middle on `line`, cut from one place to another. */
export function strip(
  line: (along: number) => Point,
  from: number,
  to: number,
  width: number | ((along: number) => number),
  steps = 8,
): string {
  const near = (to - from) / steps / 4;
  const places = Array.from({ length: steps + 1 }, (_, step): Place => {
    const along = from + ((to - from) * step) / steps;
    const [x, y] = line(along);
    const [ax, ay] = line(along - near);
    const [bx, by] = line(along + near);
    return { x, y, turn: (Math.atan2(bx - ax, ay - by) * 180) / Math.PI };
  });
  return stripOf(
    places,
    typeof width === "number"
      ? width
      : (share) => width(from + (to - from) * share),
  );
}

interface Crossing {
  /** Counted from the beginning of the plait. */
  readonly stage: number;
  readonly over: number;
  readonly under: number;
}

/**
 * A flat plait. `lane(strand, along)` is where a strand lies: whole numbers are the
 * lanes, and one stage of the plait is one unit along it. Before it begins and after
 * it ends all strands run side by side.
 */
export function plait(strands: number, stages: number) {
  const order = Array.from({ length: strands }, (_, strand) => strand);
  const lanes = order.map((strand) => [strand]);
  const crossings: Crossing[] = [];
  for (let stage = 0; stage < stages; stage += 1) {
    for (let lane = stage % 2; lane < strands - 1; lane += 2) {
      const [right, left] = [order[lane], order[lane + 1]];
      crossings.push(
        stage % 2
          ? { stage, over: left, under: right }
          : { stage, over: right, under: left },
      );
      [order[lane], order[lane + 1]] = [left, right];
    }
    order.forEach((strand, lane) => {
      lanes[strand].push(lane);
    });
  }
  const lane = (strand: number, along: number) => {
    const places = lanes[strand];
    // It bends one stage before the first crossing and after the last one.
    const share = Math.min(stages + 1, Math.max(-1, along));
    const index = Math.min(stages, Math.floor(share));
    const [a, b, c, d] = [-1, 0, 1, 2].map(
      (step) => places[Math.min(stages, Math.max(0, index + step))],
    );
    const t = share - index;
    return (
      0.5 *
      (2 * b +
        (c - a) * t +
        (2 * a - 5 * b + 4 * c - d) * t ** 2 +
        (3 * b - a - 3 * c + d) * t ** 3)
    );
  };
  return { lane, crossings };
}
