// What only this occasion cuts. Everything in it has grown: leaves with their veins
// pierced, rings of a trunk, croziers of a fern, a coiled shell, maple keys. The rules
// are those of kit/paper/scissors.ts: px, y down, `turn` clockwise from straight up.
import {
  curve,
  cut,
  disc,
  type Folded,
  type Point,
  polygon,
  seededRandom,
} from "../../kit";

const at = ([x, y]: Point) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/** Turns an outline round if it runs against the clock, so that sheets can be joined
 * and holes be cut. */
function clockwise(points: readonly Point[]): readonly Point[] {
  const area = points.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    return sum + x * nextY - nextX * y;
  }, 0);
  return area < 0 ? points.toReversed() : points;
}

/** A smooth closed outline. */
function blob(points: readonly Point[]): string {
  const ring = clockwise(points);
  const near = (index: number) =>
    ring[((index % ring.length) + ring.length) % ring.length];
  let d = `M${at(ring[0])}`;
  for (let index = 0; index < ring.length; index += 1) {
    const [a, b, c, e] = [-1, 0, 1, 2].map((step) => near(index + step));
    d += `C${at([b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6])} ${at([c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6])} ${at(c)}`;
  }
  return `${d}Z`;
}

/** A strip between two lines that meet at both ends. */
function lens(there: readonly Point[], back: readonly Point[]): string {
  const forward = [...there, ...back.toReversed()];
  const [first, second] =
    clockwise(forward) === forward
      ? [there, back.toReversed()]
      : [back, there.toReversed()];
  return `${curve(first)}L${curve(second).slice(1)}Z`;
}

/** Places on a midrib that leaves (x, y) towards `turn` and bends aside by `bend` px. */
function rib(x: number, y: number, turn: number, length: number, bend: number) {
  const angle = (turn * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  return (along: number, across: number): Point => {
    const aside = bend * along * along;
    const slope = (2 * bend * along) / length;
    const size = Math.hypot(1, slope);
    const u = length * along - (across * slope) / size;
    const v = aside + across / size;
    return [x + sin * u + cos * v, y - cos * u + sin * v];
  };
}

export interface LeafCut {
  readonly x?: number;
  readonly y?: number;
  readonly turn?: number;
  readonly length: number;
  readonly width?: number;
  /** How far its tip bends aside, in px to the right of its way. */
  readonly bend?: number;
  /** Pairs of side veins that are cut out. */
  readonly veins?: number;
  /** Width of these slits in px. */
  readonly slit?: number;
}

const BELLY = 0.42;
const HALF = [0, 0.05, 0.14, 0.28, 0.42, 0.58, 0.74, 0.88, 1];
/** Half the width of the leaf along its rib, 0 to 1. */
const outline = (along: number) => {
  const rise = 0.62;
  const fall = (rise * (1 - BELLY)) / BELLY;
  const form = (t: number) => t ** rise * (1 - t) ** fall;
  return form(along) / form(BELLY);
};

/** One leaf, folded along its rib, with the side veins cut out of both halves. */
export function veinedLeaf({
  x = 0,
  y = 0,
  turn = 0,
  length,
  width = length * 0.56,
  bend = 0,
  veins = 5,
  slit = length * 0.02,
}: LeafCut): Folded {
  const place = rib(x, y, turn, length, bend);
  const half = (side: number) => {
    const sheet = lens(
      HALF.map((along) => place(along, 0)),
      HALF.map((along) => place(along, (side * width * outline(along)) / 2)),
    );
    const holes = Array.from({ length: veins }, (_, vein) => {
      const from = 0.1 + (0.66 * vein) / veins;
      const to = Math.min(0.94, from + 0.23 - 0.02 * vein);
      const end = (width * outline(to) * 0.76) / 2;
      const across = (share: number) => side * (length * 0.018 + end * share);
      const line = (thick: number) =>
        [0, 0.35, 0.7, 1].map((share) => {
          const along =
            from + (to - from) * (share * 0.72 + share * share * 0.28);
          const wide =
            thick * Math.sin(Math.PI * Math.min(1, share * 0.8 + 0.1));
          return place(
            along + (share === 1 ? 0 : wide / length),
            across(share),
          );
        });
      return lens(line(0), line(slit * (1 - vein * 0.08)));
    });
    return cut(sheet, ...holes);
  };
  const [left, right] = [half(-1), half(1)];
  // The half that faces the light at the top left is the lit one.
  const angle = ((turn + (bend / length) * 57) * Math.PI) / 180;
  return Math.cos(angle) * 0.62 + Math.sin(angle) * 0.78 >= 0
    ? { lit: left, shade: right }
    : { lit: right, shade: left };
}

/** The wobble that all rings of one trunk share, more of it further out. */
const grown = (angle: number) =>
  Math.sin(2 * angle + 0.6) * 0.5 +
  Math.sin(3 * angle + 2.1) * 0.35 +
  Math.sin(5 * angle + 4) * 0.15;

/** A slice of a trunk around (x, y). */
export const trunk = (x: number, y: number, r: number) =>
  blob(
    Array.from({ length: 16 }, (_, step): Point => {
      const angle = (step / 16) * Math.PI * 2;
      const radius = r * (1 + 0.03 * grown(angle));
      return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];
    }),
  );

/** Its years as slits: each `[share of r, from, to, width]`, angles in degrees
 * clockwise from the right. Their middle lies a little off that of the slice. */
export const years = (
  x: number,
  y: number,
  r: number,
  slits: readonly (readonly [number, number, number, number])[],
) =>
  slits
    .map(([share, from, to, width]) => {
      const steps = Math.max(3, Math.round((to - from) / 24));
      const line = (thick: number) =>
        Array.from({ length: steps + 1 }, (_, step): Point => {
          const part = step / steps;
          const angle = ((from + (to - from) * part) * Math.PI) / 180;
          const radius =
            r * share * (1 + 0.05 * grown(angle)) +
            thick * Math.sin(Math.PI * part) ** 0.5;
          return [
            x - r * 0.05 * (1 - share) + Math.cos(angle) * radius,
            y + r * 0.06 * (1 - share) + Math.sin(angle) * radius,
          ];
        });
      return lens(line(-width / 2), line(width / 2));
    })
    .join("");

/** Round pin holes and dots as one sheet. */
export const dots = (
  places: readonly (readonly [x: number, y: number, r: number])[],
) => places.map(([x, y, r]) => disc(x, y, r)).join("");

/** Points close together on a cubic curve, with the way it runs at each. */
function trace(
  [a, b, c, d]: readonly [Point, Point, Point, Point],
  steps = 16,
) {
  return Array.from({ length: steps + 1 }, (_, step) => {
    const t = step / steps;
    const s = 1 - t;
    const [x, y] = ([0, 1] as const).map(
      (axis) =>
        s ** 3 * a[axis] +
        3 * s * s * t * b[axis] +
        3 * s * t * t * c[axis] +
        t ** 3 * d[axis],
    );
    const [dx, dy] = ([0, 1] as const).map(
      (axis) =>
        s * s * (b[axis] - a[axis]) +
        2 * s * t * (c[axis] - b[axis]) +
        t * t * (d[axis] - c[axis]),
    );
    return { x, y, turn: (Math.atan2(dx, -dy) * 180) / Math.PI };
  });
}

/** A twig along a cubic curve, thick at its foot, with leaves to both sides in turn
 * and one at its end. */
export function spray({
  line,
  thick,
  leaves,
  size,
  seed,
  from = 0.2,
}: {
  readonly line: readonly [Point, Point, Point, Point];
  readonly thick: number;
  readonly leaves: number;
  readonly size: number;
  readonly seed: string;
  /** Where on the twig the first leaf sits, 0 to 1. */
  readonly from?: number;
}): {
  readonly twig: string;
  /** Its way on above the first point, for where the edge does not cut it. */
  readonly bare: string;
  readonly leaves: readonly LeafCut[];
} {
  const random = seededRandom(seed);
  const places = trace(line);
  const side = (across: number) =>
    places.map(({ x, y, turn }, index): Point => {
      const half =
        (across * thick * (1 - 0.72 * (index / (places.length - 1)))) / 2;
      const angle = (turn * Math.PI) / 180;
      return [x + Math.cos(angle) * half, y + Math.sin(angle) * half];
    });
  const cuts = Array.from({ length: leaves }, (_, index): LeafCut => {
    const last = index === leaves - 1;
    const share = last
      ? 1
      : from + ((0.94 - from) * (index + random() * 0.5)) / (leaves - 1);
    const place = places[Math.round(share * (places.length - 1))];
    const hand = index % 2 ? 1 : -1;
    const length =
      size * (0.82 + random() * 0.3) * (last ? 1.05 : 1.08 - 0.25 * share);
    return {
      x: place.x,
      y: place.y,
      turn:
        place.turn +
        (last ? (random() - 0.5) * 20 : hand * (38 + random() * 24)),
      length,
      bend: -hand * length * (0.06 + random() * 0.1),
      veins: length < 46 ? 4 : length < 80 ? 5 : 6,
    };
  });
  // It bends up to the limb, the flatter it lies the further on.
  const [[x, y], [towardsX, towardsY]] = line;
  const flat = Math.min(2.2, (x - towardsX) / (towardsY - y));
  const way = trace([
    [x + (towardsX - x) * 0.1, y + (towardsY - y) * 0.1],
    [x + 14 * flat, y - 14],
    [x + 14 + 26 * flat, y - 34],
    [x + 20 + 34 * flat, y - 70],
  ]);
  const { left, right } = strip(
    way,
    (share) => (thick / 2) * (1 + 0.4 * share),
  );
  const bare = left + right;
  return { twig: lens(side(-1), side(1)), bare, leaves: cuts };
}

/** Two halves of a strip along places that know their turn. `half` says how wide
 * it is on each side, by its share of the way. */
function strip(
  places: readonly { x: number; y: number; turn: number }[],
  half: (share: number) => number,
): { readonly left: string; readonly right: string } {
  const side = (hand: number) =>
    places.map(({ x, y, turn }, index): Point => {
      const angle = (turn * Math.PI) / 180;
      const off = hand * half(index / (places.length - 1));
      return [x + Math.cos(angle) * off, y + Math.sin(angle) * off];
    });
  const middle = places.map(({ x, y }): Point => [x, y]);
  return { left: lens(middle, side(-1)), right: lens(middle, side(1)) };
}

/**
 * A fern that still uncurls: a stem from (x, y) up to a coil of `coil` px that turns
 * to the right, `lean` px beside its foot. `mirror` turns it to the left.
 */
export function crozier({
  x,
  y,
  height,
  lean,
  coil,
  thick,
  turns = 1.45,
  pairs = 0,
  mirror = false,
}: {
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly lean: number;
  readonly coil: number;
  readonly thick: number;
  readonly turns?: number;
  /** Leaflets that are open already, from the ground up. */
  readonly pairs?: number;
  readonly mirror?: boolean;
}): { readonly stem: Folded; readonly leaflets: Folded } {
  const hand = mirror ? -1 : 1;
  const top = y - height + coil;
  // The stem comes in on the left of the coil and goes straight up there.
  const left = x + hand * lean;
  const rise = trace(
    [
      [x, y],
      [x - hand * height * 0.05, y - height * 0.38],
      [left - hand * coil * 0.12, top + height * 0.24],
      [left, top],
    ],
    14,
  );
  const steps = 34;
  const roll = Array.from({ length: steps }, (_, step) => {
    const share = (step + 1) / steps;
    const angle = Math.PI + share * turns * Math.PI * 2;
    const radius = coil * (1 - 0.84 * share ** 0.86);
    return [
      left + hand * (coil + Math.cos(angle) * radius * 0.98),
      top + Math.sin(angle) * radius,
    ] as const;
  });
  const line = [...rise.map(({ x: px, y: py }) => [px, py] as const), ...roll];
  const places = line.map(([px, py], index) => {
    const [ax, ay] = line[Math.max(0, index - 1)];
    const [bx, by] = line[Math.min(line.length - 1, index + 1)];
    return {
      x: px,
      y: py,
      turn: (Math.atan2(bx - ax, ay - by) * 180) / Math.PI,
    };
  });
  const { left: outer, right: inner } = strip(
    places,
    (share) => (thick / 2) * (1 - 0.62 * share ** 1.4),
  );
  // The lowest leaflets are open already, the coil is still smooth.
  const leaflets: Folded[] = [];
  for (let pair = 0; pair < pairs; pair += 1) {
    const share = pair / pairs;
    const { x: px, y: py, turn } = places[Math.round(3 + share * 12)];
    const length =
      coil * (0.5 + 0.62 * Math.sin(Math.PI * (0.18 + 0.72 * share)));
    for (const side of [-1, 1]) {
      leaflets.push(
        veinedLeaf({
          x: px,
          y: py,
          turn: turn + side * (66 - 22 * share),
          length: side * hand > 0 ? length * 0.86 : length,
          width: length * 0.34,
          bend: -side * length * 0.2,
          veins: 0,
        }),
      );
    }
  }
  return {
    stem: mirror ? { lit: inner, shade: outer } : { lit: outer, shade: inner },
    leaflets: {
      lit: leaflets.map(({ lit }) => lit).join(""),
      shade: leaflets.map(({ shade }) => shade).join(""),
    },
  };
}

/** An open frond along a cubic curve: pairs of leaflets that get shorter to the tip. */
export function frond({
  line,
  pairs,
  size,
}: {
  readonly line: readonly [Point, Point, Point, Point];
  readonly pairs: number;
  /** Length of the longest leaflets. */
  readonly size: number;
}): Folded {
  const places = trace(line, pairs + 3);
  const cuts = places.slice(1, -1).flatMap(({ x, y, turn }, pair) => {
    const share = pair / (pairs + 1);
    const length = size * Math.sin(Math.PI * (0.2 + 0.78 * share)) ** 0.8;
    return [-1, 1].map((side) =>
      veinedLeaf({
        x,
        y,
        turn: turn + side * (74 - 26 * share),
        length,
        width: length * 0.3 + 1,
        bend: -side * length * 0.16,
        veins: 0,
      }),
    );
  });
  const last = places.at(-2) ?? places[0];
  cuts.push(
    veinedLeaf({ ...last, length: size * 0.5, width: size * 0.16, veins: 0 }),
  );
  return {
    lit: cuts.map(({ lit }) => lit).join(""),
    shade: cuts.map(({ shade }) => shade).join(""),
  };
}

/** A coiled shell in the ground: the slice, its coil and ribs as slits. A small one
 * goes without ribs. */
export function coiled(x: number, y: number, r: number, count = 13): string {
  const steps = 40;
  const turns = 2.1;
  const reach = (share: number) => r * (0.14 + 0.86 * share ** 1.25);
  const on = (share: number, factor = 1): Point => {
    const angle = 0.5 + share * turns * Math.PI * 2;
    const radius = reach(share) * factor;
    return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius * 0.94];
  };
  // The last whole turn is the outline, with the open mouth where it began.
  const first = 1 - 1 / turns;
  const outside = Array.from({ length: 22 }, (_, step) =>
    on(first + ((1 - first) * step) / 21),
  );
  const slit = (from: number, to: number, wide: number) => {
    const line = (hand: number) =>
      Array.from({ length: steps + 1 }, (_, step) => {
        const share = from + ((to - from) * step) / steps;
        const thick = wide * Math.sin(Math.PI * (step / steps)) ** 0.4;
        return on(share, 1 + (hand * thick) / (2 * reach(share)));
      });
    return lens(line(-1), line(1));
  };
  const ribs = Array.from({ length: count }, (_, rib) => {
    const share = first + 0.03 + ((0.95 - first) * rib) / count;
    const inner = reach(share - 1 / turns) / reach(share);
    const end = (factor: number, shift: number) => on(share + shift, factor);
    const [from, to] = [inner + (1 - inner) * 0.26, inner + (1 - inner) * 0.86];
    return lens(
      [end(from, 0), end((from + to) / 2, 0.006), end(to, 0.012)],
      [end(from, 0), end((from + to) / 2, 0.015), end(to, 0.012)],
    );
  });
  return cut(`${curve(outside)}Z`, slit(0.08, first, r * 0.09), ...ribs);
}

export interface KeyCut {
  readonly x?: number;
  readonly y?: number;
  readonly turn?: number;
  readonly length: number;
  readonly mirror?: boolean;
  /** Slits along the wing. Below 16 px they are only noise. */
  readonly veins?: number;
}

/** One maple key: the nut around (x, y) and its wing towards `turn`, `length` px
 * long and two fifths as wide. The front edge of the wing is a straight stiff rib, the
 * other one bulges, and the veins fan out to it from the nut. */
export function mapleKey({
  x = 0,
  y = 0,
  turn = 0,
  length,
  mirror = false,
  veins = 5,
}: KeyCut): { readonly nut: Folded; readonly wing: Folded } {
  const angle = (turn * Math.PI) / 180;
  const hand = mirror ? -1 : 1;
  const p = (along: number, across: number): Point => {
    const [u, v] = [along * length, hand * across * length];
    return [
      x + Math.sin(angle) * u + Math.cos(angle) * v,
      y - Math.cos(angle) * u + Math.sin(angle) * v,
    ];
  };
  const front = [
    p(0.02, -0.07),
    p(0.3, -0.115),
    p(0.62, -0.125),
    p(0.86, -0.1),
    p(0.985, -0.02),
  ];
  const spine = [
    p(0.02, -0.01),
    p(0.3, -0.045),
    p(0.62, -0.055),
    p(0.86, -0.045),
    p(0.985, -0.02),
  ];
  const back = [
    p(0.02, -0.01),
    p(0.1, 0.045),
    p(0.24, 0.1),
    p(0.42, 0.215),
    p(0.62, 0.3),
    p(0.8, 0.29),
    p(0.93, 0.19),
    p(1, 0.08),
    p(0.985, -0.02),
  ];
  const slits = Array.from({ length: veins }, (_, vein) => {
    const share = vein / Math.max(1, veins - 1);
    // They leave the rib one after the other and bend away from it.
    const from = 0.17 + 0.4 * share;
    const to = 0.38 + 0.5 * share;
    const reach = 0.085 + 0.13 * Math.sin(Math.PI * (0.22 + 0.6 * share));
    const line = (thick: number) => [
      p(from, 0.005),
      p(from + (to - from) * 0.55 + thick, reach * 0.36),
      p(to, reach),
    ];
    return lens(line(0), line(0.026));
  });
  const nut = (side: number) =>
    lens(
      [p(-0.16, 0.02), p(-0.02, 0.025), p(0.15, -0.025)],
      [
        p(-0.16, 0.02),
        p(-0.13, 0.02 + side * 0.085),
        p(-0.01, 0.005 + side * 0.12),
        p(0.1, side * 0.075 - 0.01),
        p(0.15, -0.025),
      ],
    );
  return {
    nut: { lit: nut(-1), shade: nut(1) },
    wing: { lit: cut(lens(spine, back), ...slits), shade: lens(spine, front) },
  };
}

/** A round pebble around (x, y), for what lies in the ground and not on it. */
export function pebble(
  x: number,
  y: number,
  width: number,
  height: number,
): Folded {
  const line = (...points: readonly Point[]) =>
    ([[-0.5, 0.06], ...points, [0.5, -0.04]] as const).map(
      ([across, down]): Point => [x + across * width, y + down * height],
    );
  const fold = line([-0.16, 0.2], [0.2, 0.14]);
  return {
    lit: lens(line([-0.36, -0.36], [-0.04, -0.52], [0.32, -0.38]), fold),
    shade: lens(fold, line([-0.34, 0.4], [0.02, 0.52], [0.37, 0.32])),
  };
}

/** A mushroom that stands on `base` with a cap of `r` px to each side. */
export function mushroom({
  x,
  base,
  height,
  r,
}: {
  readonly x: number;
  readonly base: number;
  readonly height: number;
  readonly r: number;
}): { readonly stalk: string; readonly cap: Folded } {
  const y = base - height + r * 1.2;
  const p = (u: number, v: number): Point => [x + r * u, y + r * v];
  // The fold runs down from the top a little to the right of the middle.
  const fold = `${at(p(0.3, -0.5))} ${at(p(0.2, 0.08))}`;
  return {
    stalk: polygon([
      [x - r * 0.3, base],
      [x - r * 0.2, y - 0.6],
      [x + r * 0.2, y - 0.6],
      [x + r * 0.3, base],
    ]),
    cap: {
      lit: `M${at(p(-1, 0))}C${at(p(-1, -0.9))} ${at(p(-0.5, -1.2))} ${at(p(0.1, -1.2))}Q${fold}Q${at(p(-0.4, 0.14))} ${at(p(-1, 0))}Z`,
      shade: `M${at(p(0.1, -1.2))}C${at(p(0.6, -1.15))} ${at(p(1, -0.8))} ${at(p(1, 0))}Q${at(p(0.6, 0.12))} ${at(p(0.2, 0.08))}Q${at(p(0.3, -0.5))} ${at(p(0.1, -1.2))}Z`,
    },
  };
}
