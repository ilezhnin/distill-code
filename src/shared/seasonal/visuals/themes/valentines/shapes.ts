// What this occasion cuts with its own scissors: hearts, lace, stamps, letters and
// roses. The rules are those of the kit: one unit is one px, y grows downwards and
// every outline runs clockwise.
import { at, curve, type Folded, frame, type Point, polygon } from "../../kit";

const spot = ([x, y]: Point) => at(x, y);

interface Place {
  readonly x?: number;
  readonly y?: number;
  readonly turn?: number;
}

/** Points of a sheet around (x, y) that is turned by `turn` degrees: so far to its
 * right and so far down. The kit's frame is for what grows upwards from a foot. */
export function turned({ x = 0, y = 0, turn = 0 }: Place) {
  const own = frame(x, y, turn);
  return (across: number, down: number): Point => own(-down, across);
}

/** The right half of a heart that is 1 wide: from the cleft over the lobe to the
 * tip, as the points of three cubic curves. */
const HALF: readonly Point[] = [
  [0, -0.262],
  [0.04, -0.375],
  [0.135, -0.455],
  [0.258, -0.455],
  [0.396, -0.455],
  [0.5, -0.352],
  [0.5, -0.212],
  [0.5, 0.045],
  [0.2, 0.215],
  [0, 0.485],
];

const curves = (points: readonly string[]) =>
  [1, 4, 7]
    .map((from) => `C${points.slice(from, from + 3).join(" ")}`)
    .join("");

export interface HeartProps extends Place {
  readonly size: number;
  /** How wide the half on the right looks: 1 when the heart lies open, less when it
   * stands half folded. */
  readonly open?: number;
}

/** A heart that was folded once down its middle. */
export function heart({ size, open = 1, ...place }: HeartProps): Folded {
  const own = turned(place);
  const half = (side: number) =>
    HALF.map(([across, down]) => spot(own(across * side * size, down * size)));
  const [right, left] = [half(open), half(-1).reverse()];
  const lobes = [
    `M${left[0]}${curves(left)}Z`,
    `M${right[0]}${curves(right)}Z`,
  ] as const;
  const angle = ((place.turn ?? 0) * Math.PI) / 180;
  const [lit, shade] =
    Math.cos(angle) * 0.62 + Math.sin(angle) * 0.78 >= 0
      ? lobes
      : [lobes[1], lobes[0]];
  return { lit, shade };
}

/** A heart that was not folded, or the hole for one. */
export function wholeHeart({
  size,
  ...place
}: Place & { size: number }): string {
  const own = turned(place);
  const half = (side: number) =>
    HALF.map(([across, down]) => spot(own(across * side * size, down * size)));
  const [right, left] = [half(1), half(-1).reverse()];
  return `M${right[0]}${curves(right)}${curves(left)}Z`;
}

/** Points on the outline of a heart, clockwise from its cleft and evenly spaced. */
function outline(size: number, count: number): Point[] {
  const bezier = (from: number, t: number, axis: 0 | 1) => {
    const [a, b, c, d] = [0, 1, 2, 3].map((step) => HALF[from + step][axis]);
    const s = 1 - t;
    return s ** 3 * a + 3 * s * s * t * b + 3 * s * t * t * c + t ** 3 * d;
  };
  const right: Point[] = [0, 3, 6].flatMap((from) =>
    Array.from({ length: 24 }, (_, step): Point => {
      const t = step / 24;
      return [bezier(from, t, 0) * size, bezier(from, t, 1) * size];
    }),
  );
  const line: Point[] = [
    ...right,
    [0, HALF[9][1] * size],
    ...right
      .slice(1)
      .reverse()
      .map(([x, y]): Point => [-x, y]),
  ];
  const lengths = [0];
  for (let index = 1; index <= line.length; index += 1) {
    const [ax, ay] = line[index - 1];
    const [bx, by] = line[index % line.length];
    lengths.push(lengths[index - 1] + Math.hypot(bx - ax, by - ay));
  }
  return Array.from({ length: count }, (_, step) => {
    const way = (lengths[line.length] * step) / count;
    const index = lengths.findIndex((length) => length > way) - 1;
    const share =
      (way - lengths[index]) / (lengths[index + 1] - lengths[index]);
    const [ax, ay] = line[index];
    const [bx, by] = line[(index + 1) % line.length];
    return [ax + (bx - ax) * share, ay + (by - ay) * share];
  });
}

/** One bump of lace from a to b. It stands out to the left of the way. */
const bump = ([ax, ay]: Point, [bx, by]: Point, high: number) => {
  const [dx, dy] = [bx - ax, by - ay];
  return `C${spot([ax + dy * high, ay - dx * high])} ${spot([bx + dy * high, by - dx * high])} ${spot([bx, by])}`;
};

/** Stitches along the outline of a heart, clockwise from its cleft, each one an open
 * line of its own. */
export function stitches(size: number, count: number): readonly string[] {
  const steps = 5;
  const line = outline(size, count * steps);
  return Array.from({ length: count }, (_, index) =>
    curve(line.slice(index * steps + 1, index * steps + 5)),
  );
}

/** The way a plane flies a heart: up its right side, over both bows and down the left
 * side. The tip is missing: there the line comes from elsewhere and crosses itself. */
export function heartLoop({
  size,
  ...place
}: Place & { readonly size: number }): readonly Point[] {
  const own = turned(place);
  const line = outline(size, 24);
  return [...line.slice(0, 11).reverse(), ...line.slice(14).reverse()].map(
    ([x, y]) => own(x, y),
  );
}

/** The left, the front and the right face of a pillar box around x, between two
 * heights over its base. The outer faces lie `back` px further away. */
export const faces = (
  { x, base, back }: { x: number; base: number; back: number },
  [outer, inner]: readonly [number, number],
  [low, high]: readonly [number, number],
): readonly string[] => {
  const p = (dx: number, dy: number): Point => [x + dx, base - dy];
  return [
    [
      p(-outer, low + back),
      p(-outer, high + back),
      p(-inner, high),
      p(-inner, low),
    ],
    [p(-inner, low), p(-inner, high), p(inner, high), p(inner, low)],
    [
      p(inner, low),
      p(inner, high),
      p(outer, high + back),
      p(outer, low + back),
    ],
  ].map((face) => polygon(face));
};

/** A strip that hangs from the line between two points, `band` px deep, with a
 * scalloped lower edge that runs up to the line at both ends. The scallops may differ
 * in width: `shares` has one number for each. `middles` is where they have their pin
 * holes. */
export function lace(
  from: Point,
  to: Point,
  band: number,
  shares: readonly number[],
  high = 0.5,
): { readonly d: string; readonly middles: readonly Point[] } {
  const total = shares.reduce((sum, share) => sum + share, 0);
  const on = (share: number): Point => [
    from[0] + ((to[0] - from[0]) * share) / total,
    from[1] + ((to[1] - from[1]) * share) / total + band,
  ];
  const feet = [on(0)];
  let way = 0;
  for (const share of shares) {
    way += share;
    feet.push(on(way));
  }
  // The lower edge runs back from the right to the left.
  const edge = [from, ...feet.slice(1, -1), to]
    .map((foot, index, all) => (index ? bump(foot, all[index - 1], high) : ""))
    .reverse()
    .join("");
  return {
    d: `M${spot(from)}L${spot(to)}${edge}Z`,
    middles: shares.map((_, index) => {
      const [[ax, ay], [bx, by]] = [feet[index], feet[index + 1]];
      return [(ax + bx) / 2, (ay + by) / 2];
    }),
  };
}

/** A sheet with the teeth of a postage stamp, around (x, y). */
export function stamp({
  width,
  height,
  tooth,
  ...place
}: Place & {
  readonly width: number;
  readonly height: number;
  /** From one tooth to the next, about. */
  readonly tooth: number;
}): string {
  const own = turned(place);
  const side = (from: Point, to: Point) => {
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const length = Math.hypot(dx, dy);
    const count = Math.round(length / tooth);
    const bite = 0.27 / count;
    const on = (share: number): Point => [
      from[0] + dx * share,
      from[1] + dy * share,
    ];
    return Array.from({ length: count }, (_, index) => {
      const middle = (index + 0.5) / count;
      const [a, b] = [on(middle - bite), on(middle + bite)];
      const [sx, sy] = [(b[0] - a[0]) * 0.62, (b[1] - a[1]) * 0.62];
      return `L${spot(own(...a))}C${spot(own(a[0] - sy, a[1] + sx))} ${spot(own(b[0] - sy, b[1] + sx))} ${spot(own(...b))}`;
    }).join("");
  };
  const [w, h] = [width / 2, height / 2];
  const corners: readonly Point[] = [
    [-w, -h],
    [w, -h],
    [w, h],
    [-w, h],
  ];
  return `M${spot(own(-w, -h))}${corners
    .map(
      (corner, index) =>
        `${side(corner, corners[(index + 1) % 4])}L${spot(own(...corners[(index + 1) % 4]))}`,
    )
    .join("")}Z`;
}

/** Petals around a middle as one sheet, `r` px to the top of the broadest. `shares` is
 * how broad each one is: a rose has no two alike. */
export function whorl({
  r,
  shares,
  ...place
}: Place & {
  readonly r: number;
  readonly shares: readonly number[];
}): string {
  const own = turned(place);
  const turn = (Math.PI * 2) / shares.reduce((sum, share) => sum + share, 0);
  const high = 0.46;
  const half = (Math.max(...shares) * turn) / 2;
  // How far the petals stand out over the line between their feet.
  const foot = r / (Math.cos(half) + 1.5 * high * Math.sin(half));
  let angle = 0;
  const feet = shares.map((share) => {
    angle += share * turn;
    return own(Math.sin(angle) * foot, -Math.cos(angle) * foot);
  });
  return `M${spot(feet[0])}${feet
    .map((point, index) => bump(point, feet[(index + 1) % feet.length], high))
    .join("")}Z`;
}

/** A four sided sheet around (x, y). */
export const card = ({
  width,
  height,
  round = 0,
  ...place
}: Place & {
  readonly width: number;
  readonly height: number;
  readonly round?: number;
}): string => {
  const own = turned(place);
  const [w, h] = [width / 2, height / 2];
  return polygon([own(-w, -h), own(w, -h), own(w, h), own(-w, h)], round);
};

/** The slanted stripes of airmail along an edge from a to b, `deep` px wide and
 * inside of the way. The two colours take turns. */
export function airmail(
  a: Point,
  b: Point,
  deep: number,
  stripe: number,
): readonly [string, string] {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const length = Math.hypot(dx, dy);
  const [ux, uy] = [dx / length, dy / length];
  const p = (along: number, in_: number): Point => [
    a[0] + ux * along - uy * in_,
    a[1] + uy * along + ux * in_,
  ];
  const count = Math.round((length - deep) / (stripe * 2));
  const step = (length - deep) / count;
  const colours: [string, string] = ["", ""];
  for (let index = 0; index < count; index += 1) {
    const from = deep + step * (index + 0.22);
    const to = from + step * 0.56;
    colours[index % 2] += polygon([
      p(from, 0),
      p(to, 0),
      p(to - deep, deep),
      p(from - deep, deep),
    ]);
  }
  return colours;
}

/** A short curl of ribbon around 0 0, wound twice like a corkscrew: its front runs down
 * to the right, its back the other way behind it. */
export function curl(side: 1 | -1): {
  readonly front: string;
  readonly back: string;
} {
  // How far the ribbon reaches out where it turns, from its first end to its last.
  const turns = [3, 5.6, 5.6, 3];
  const [fall, wide, bend] = [4.7, 3.7, 2.1];
  const way = (index: number) => {
    const front = index % 2 === 0;
    const mirror = side * (front ? 1 : -1);
    const p = (x: number, y: number) =>
      spot([mirror * x, y - 9 + index * fall]);
    const sag = front ? bend : -bend;
    const [a, b] = [-turns[index], turns[index + 1]];
    const upper = [
      p(a, 0),
      p(a * 0.4, sag),
      p(b * 0.4, fall + sag),
      p(b, fall),
    ];
    const lower = [
      p(b, fall + wide),
      p(b * 0.4, fall + sag + wide),
      p(a * 0.4, sag + wide),
      p(a, wide),
    ];
    const [there, back] =
      mirror > 0
        ? [upper, lower]
        : [[...lower].reverse(), [...upper].reverse()];
    return `M${there[0]}C${there.slice(1).join(" ")}L${back[0]}C${back.slice(1).join(" ")}Z`;
  };
  return { front: way(0) + way(2), back: way(1) };
}
