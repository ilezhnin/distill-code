// What the scissors of the kit cannot cut: fog, a bent post, the shade of the street
// lamp, a ladder and a horseshoe. The rules are in kit/paper/scissors.ts.
import {
  at,
  clockwise,
  curve,
  cut,
  disc,
  type Folded,
  frame,
  halves,
  type Point,
  polygon,
  strip,
  trace,
} from "../../kit";

/** One finger of fog: a bar with round ends. */
const finger = (from: number, to: number, y: number, high: number) => {
  const r = high / 2;
  const k = r * 0.5523;
  const [a, b] = [from + r, to - r];
  return `M${at(a, y - r)}L${at(b, y - r)}C${at(b + k, y - r)} ${at(to, y - k)} ${at(to, y)}C${at(to, y + k)} ${at(b + k, y + r)} ${at(b, y + r)}L${at(a, y + r)}C${at(a - k, y + r)} ${at(from, y + k)} ${at(from, y)}C${at(from, y - k)} ${at(a - k, y - r)} ${at(a, y - r)}Z`;
};

/** A sheet of fog: fingers of `[from, to, height]` that lie on each other from `top`
 * down. */
export function fog(
  top: number,
  ...fingers: readonly (readonly [from: number, to: number, high: number])[]
): string {
  let y = top;
  return fingers
    .map(([from, to, high]) => {
      const d = finger(from, to, y + high / 2, high);
      // They share a hairline, or a slit of the wall shows between them.
      y += high - 0.6;
      return d;
    })
    .join("");
}

/** Fog on a rim: thin sheets `[from, to, foot, height]` that taper to both ends. Bars as
 * low as these would look like steps. */
export const wisps = (
  ...sheets: readonly (readonly [
    from: number,
    to: number,
    foot: number,
    high: number,
  ])[]
): string =>
  sheets
    .map(([from, to, foot, high]) => {
      const p = (share: number, up: number) =>
        at(from + (to - from) * share, foot - high * up);
      return `M${p(0, 0)}C${p(0.14, 0.1)} ${p(0.22, 1)} ${p(0.42, 1)}C${p(0.64, 1)} ${p(0.78, 0.24)} ${p(1, 0)}C${p(0.8, -0.2)} ${p(0.18, -0.2)} ${p(0, 0)}Z`;
    })
    .join("");

/** A rod along a bent line, `width` as a number or as a function of the way. */
export const rod = (
  line: readonly Point[],
  width: number | ((share: number) => number),
) => strip(trace(line, 5), width);

/** The outline of the shade from its collar to its brim, for the right half. Seen from
 * below: the brim rises in the middle by `LIFT`. */
const PROFILE = [
  [2, 5.4],
  [-6, 7],
  [-15, 11.4],
  [-25, 19.6],
  [-34, 30.6],
  [-40, 41],
  [-43, 46],
] as const;
const LIFT = 8;

export interface Shade {
  /** The folded cone. */
  readonly skin: Folded;
  /** The turned up edge of the enamel. */
  readonly brim: string;
  /** Its mouth from below, where the light shows. */
  readonly mouth: string;
  readonly collar: string;
  /** The middle of the mouth and its two ends. */
  readonly middle: Point;
  readonly left: Point;
  readonly right: Point;
}

/** A pointed enamel shade that hangs on (x, y) and leans by `turn`. */
export function shade(x: number, y: number, turn: number, size = 1): Shade {
  const place = frame(x, y, turn);
  const p = (along: number, across: number) =>
    place(along * size, across * size);
  const [end, half] = PROFILE[PROFILE.length - 1];
  /** The line of a fold, from the collar to the brim. */
  const fold = (share: number) =>
    PROFILE.map(([along, across], index) => {
      const low = index / (PROFILE.length - 1);
      const lift = LIFT * Math.sqrt(1 - share * share) * low ** 2;
      return p(along + lift, across * share);
    });
  const folds = [-1, -0.8, -0.44, 0, 0.46, 0.82, 1];
  const facets = folds.slice(1).map((to, index) => {
    const [a, b] = [fold(folds[index]), fold(to).reverse()];
    const line = (points: readonly Point[]) =>
      curve(points)
        .replace("M", "")
        .replace(/^[^C]*/, "");
    return clockwise(`M${at(...a[0])}${line(a)}L${at(...b[0])}${line(b)}Z`);
  });
  const ring = (share: number, drop: number, high = LIFT) => {
    const c = 0.5523;
    const [w, h] = [half * share, high * share];
    const q = (across: number, along: number) =>
      at(...p(end + along - drop, across));
    return clockwise(
      `M${q(-w, 0)}C${q(-w, h * c)} ${q(-w * c, h)} ${q(0, h)}C${q(w * c, h)} ${q(w, h * c)} ${q(w, 0)}C${q(w, -h * c)} ${q(w * c, -h)} ${q(0, -h)}C${q(-w * c, -h)} ${q(-w, -h * c)} ${q(-w, 0)}Z`,
    );
  };
  return {
    skin: {
      lit: facets.filter((_, index) => index % 2 === 0).join(""),
      shade: facets.filter((_, index) => index % 2).join(""),
    },
    brim: cut(ring(1.045, 0.2, LIFT + 1.2), ring(0.955, 0.2)),
    mouth: ring(0.98, 0.2),
    collar:
      polygon([p(12, -3.6), p(12, 3.6), p(8, 4.4), p(8, -4.4)], 1) +
      polygon([p(8.4, -5.6), p(8.4, 5.6), p(0.6, 7.4), p(0.6, -7.4)], 1.6),
    middle: p(end, 0),
    left: p(end, -half),
    right: p(end, half),
  };
}

export interface Ladder {
  readonly rails: string;
  readonly rungs: string;
}

/** A ladder with its foot at (x, base) that leans to the left by `lean` degrees. One
 * rung has come loose on its right side. */
export function ladder({
  x,
  base,
  length,
  width,
  lean,
  rungs,
  loose,
  rail = 4,
}: {
  readonly x: number;
  readonly base: number;
  readonly length: number;
  readonly width: number;
  readonly lean: number;
  readonly rungs: number;
  readonly loose?: number;
  readonly rail?: number;
}): Ladder {
  const p = frame(x, base, -lean);
  const half = width / 2;
  /** A rail from the ground up. Its foot is cut level, or square when it lies. */
  const slope = Math.abs(lean) > 60 ? 0 : Math.tan((lean * Math.PI) / 180);
  const bar = (across: number, to: number) =>
    polygon([
      p(-slope * (across - rail / 2), across - rail / 2),
      p(to, across - rail / 2),
      p(to, across + rail / 2),
      p(-slope * (across + rail / 2), across + rail / 2),
    ]);
  const gap = length / (rungs + 0.6);
  const thick = rail * 0.62;
  return {
    rails: bar(-half, length) + bar(half, length + rail * 0.8),
    rungs: Array.from({ length: rungs }, (_, index) => {
      const up = gap * (index + 0.8);
      const drop = index + 1 === loose ? -gap * 0.52 : 0;
      return polygon([
        p(up, -half),
        p(up + thick, -half),
        p(up + thick + drop, half + (drop ? 1 : 0)),
        p(up + drop, half + (drop ? 1 : 0)),
      ]);
    }).join(""),
  };
}

/** A narrow house on `base`. Its ridge leans by `lean` px. `chimney` is how far the
 * chimney rises above it, on the left when it is negative. */
export function crooked(
  x: number,
  base: number,
  wide: number,
  high: number,
  lean: number,
  chimney = 0,
): string {
  const eaves = base - high * 0.62;
  const [ridge, top] = [x + wide / 2 + lean, base - high];
  const side = x + wide * (chimney > 0 ? 0.68 : 0.14);
  const over = wide * 0.08;
  const tilt = lean * 0.35;
  return (
    polygon([
      [x + 2, base],
      [x + tilt, eaves],
      [x - over + tilt, eaves + 3],
      [ridge, top],
      [x + wide + over + tilt, eaves + 3],
      [x + wide + tilt, eaves],
      [x + wide - 2, base],
    ]) +
    (chimney
      ? polygon([
          [side + lean * 0.6, eaves],
          [side + lean * 0.9 - 1, top - Math.abs(chimney)],
          [side + lean * 0.9 + wide * 0.13, top - Math.abs(chimney) + 1],
          [side + wide * 0.13 + lean * 0.6, eaves],
        ])
      : "")
  );
}

/** A horseshoe around (x, y), `r` to its outside. Its ends point along `turn`. */
export function horseshoe({
  x = 0,
  y = 0,
  r,
  turn = 180,
}: {
  readonly x?: number;
  readonly y?: number;
  readonly r: number;
  readonly turn?: number;
}): { readonly iron: Folded; readonly nails: string } {
  const p = frame(x, y, turn);
  const side = (hand: number) => {
    const q = (along: number, across: number) =>
      at(...p(along * r, across * hand * r));
    return clockwise(
      `M${q(-1, 0)}C${q(-1, 0.62)} ${q(-0.56, 1)} ${q(0.06, 0.96)}C${q(0.5, 0.92)} ${q(0.8, 0.76)} ${q(1.04, 0.62)}L${q(0.94, 0.3)}C${q(0.66, 0.42)} ${q(0.42, 0.52)} ${q(0.1, 0.52)}C${q(-0.26, 0.54)} ${q(-0.5, 0.34)} ${q(-0.5, 0)}Z`,
    );
  };
  const nails = [
    [-0.62, 0.5],
    [-0.16, 0.75],
    [0.34, 0.72],
  ].flatMap(([along, across]) =>
    [-1, 1].map((hand) => disc(...p(along * r, across * hand * r), r * 0.075)),
  );
  return { iron: halves(turn, side(-1), side(1)), nails: nails.join("") };
}

/** A piece of broken glass, a hair smaller than its place: the dark back shows between
 * two of them. */
export const shard = (points: readonly Point[], gap: number) => {
  const mean = (axis: 0 | 1) =>
    points.reduce((sum, point) => sum + point[axis], 0) / points.length;
  const middle: Point = [mean(0), mean(1)];
  const size = Math.max(
    ...points.map(([x, y]) => Math.hypot(x - middle[0], y - middle[1])),
  );
  const share = 1 - gap / size;
  return {
    middle,
    points: points.map(
      ([x, y]): Point => [
        middle[0] + (x - middle[0]) * share,
        middle[1] + (y - middle[1]) * share,
      ],
    ),
  };
};

/** A moth from above: two pairs of wings, half open, and a body. */
export const moth: Folded & { readonly body: string } = (() => {
  const wings = (hand: number) => {
    const q = (x: number, y: number) => at(x * hand, y);
    return clockwise(
      `M${q(0.5, -2.2)}C${q(3, -6.4)} ${q(6.6, -7)} ${q(8.2, -5.6)}C${q(8.4, -2.8)} ${q(6.6, -0.8)} ${q(4.4, 0)}C${q(6.4, 0.8)} ${q(6.8, 3.4)} ${q(5, 5)}C${q(2.8, 5.2)} ${q(1, 3)} ${q(0.5, 1)}Z`,
    );
  };
  return {
    lit: wings(-1),
    shade: wings(1),
    body: polygon(
      [
        [0, -4.4],
        [1.1, -1.6],
        [0.7, 4],
        [0, 5.2],
        [-0.7, 4],
        [-1.1, -1.6],
      ],
      0.8,
    ),
  };
})();

/** The street lamp for trim, with the middle of its foot at (x, base). `hood` is how
 * much larger its shade is than on the large one. */
export function smallLamp(
  x: number,
  base: number,
  height: number,
  hood = 1.35,
) {
  const k = height / 258;
  const p = (px: number, py: number): Point => [
    x + (px - 92) * k,
    base + (py - 306) * k,
  ];
  const line = (
    [
      [92, 306],
      [90, 262],
      [74, 214],
      [72, 158],
      [98, 92],
      [142, 52],
      [186, 52],
      [205, 78],
    ] as const
  ).map(([px, py]) => p(px, py));
  // Thicker for its size than the large one, or it is only a hair.
  const thick = Math.max(1.3, 12 * k);
  const head = shade(...p(205, 78), 13, k * hood);
  const [bx, by] = head.middle;
  return {
    post:
      strip(trace(line, 1.5), (share) => thick * (1.15 - 0.35 * share)) +
      polygon(
        [
          [x - thick * 1.5, base],
          [x - thick * 1.1, base - thick * 1.5],
          [x + thick * 1.1, base - thick * 1.5],
          [x + thick * 1.5, base],
        ],
        0.4,
      ),
    head,
    bulb: disc(bx, by + 0.4, 8.8 * k * hood),
    /** The corners of its light, see `Beam`. */
    light: [
      head.left,
      head.right,
      [bx + 139 * k, base],
      [bx - 168 * k, base],
    ] as readonly [Point, Point, Point, Point],
    /** Where that light lies on the ground, for a `Bloom`. */
    pool: {
      x: bx - 14.5 * k,
      y: base - 13 * k,
      r: [176 * k, 28 * k] as Point,
    },
  };
}

/** An open umbrella that lies on the ground at (x, base), `r` from its middle to its
 * edge. */
export function umbrella(x: number, base: number, r: number) {
  const turn = -50;
  const p = frame(x, base - r * 0.766, turn);
  const q = (along: number, across: number) => at(...p(along * r, across * r));
  const ribs = [-1, -0.52, 0.04, 0.58, 1];
  const gores = ribs.slice(1).map((to, index) => {
    const from = ribs[index];
    const middle = (from + to) / 2;
    return clockwise(
      `M${q(1, 0)}C${q(0.98, from * 0.62)} ${q(0.62, from)} ${q(0, from)}Q${q(0.2, middle)} ${q(0, to)}C${q(0.62, to)} ${q(0.98, to * 0.62)} ${q(1, 0)}Z`,
    );
  });
  const stick = curve([
    p(0, 0),
    p(-r * 0.62, 0),
    p(-r * 1.02, r * 0.02),
    p(-r * 1.2, r * 0.16),
    p(-r * 1.1, r * 0.34),
  ]);
  return {
    canopy: {
      lit: gores.filter((_, index) => index % 2 === 0).join(""),
      shade: gores.filter((_, index) => index % 2).join(""),
    } satisfies Folded,
    spike: polygon([p(r * 0.96, -0.5), p(r * 1.22, 0), p(r * 0.96, 0.5)]),
    stick,
  };
}
