// Stars, clouds, lanterns and houses cut from paper. The rules are in scissors.ts.
import { seededRandom } from "../field";
import {
  at,
  clockwise,
  cut,
  type Folded,
  frame,
  halves,
  join,
  type Point,
  polygon,
} from "./scissors";
import type { Growing } from "./plants";

/** A folded star around (x, y). `inner` is how far the notches lie from the
 * middle, as a share of `r`. Holds from 8 px. */
export function star({
  x = 0,
  y = 0,
  turn = 0,
  r,
  points = 5,
  inner = 0.42,
}: Growing & {
  readonly r: number;
  readonly points?: number;
  readonly inner?: number;
}): Folded {
  const step = 360 / points;
  return join(
    ...Array.from({ length: points }, (_, index) => {
      const own = (turn + step * index) % 360;
      const notch = (side: number) =>
        frame(x, y, own + (side * step) / 2)(r * inner, 0);
      const facet = (side: number) =>
        polygon([[x, y], frame(x, y, own)(r, 0), notch(side)]);
      return halves(own, facet(-1), facet(1));
    }),
  );
}

type Profile = readonly (readonly [along: number, across: number])[];

/** Half an arm from the joint with the next arm to the tip, and the holes: on the
 * arm or `between` two arms. */
interface FlakeCut {
  readonly arm: Profile;
  readonly holes: readonly {
    readonly between?: boolean;
    readonly points: Profile;
  }[];
}

const flakeCuts = {
  /** Broad arms with two barbs, for a hanging one. */
  barbed: {
    arm: [
      [0.3, 0.173],
      [0.43, 0.1],
      [0.52, 0.29],
      [0.64, 0.25],
      [0.6, 0.085],
      [0.73, 0.075],
      [0.8, 0.2],
      [0.89, 0.16],
      [0.88, 0.055],
      [1, 0],
    ],
    holes: [
      {
        points: [
          [0.2, 0],
          [0.33, 0.055],
          [0.47, 0],
        ],
      },
      {
        between: true,
        points: [
          [0.13, 0],
          [0.19, 0.03],
          [0.26, 0],
        ],
      },
    ],
  },
  /** A rounder one, for a hanging one too. */
  petal: {
    arm: [
      [0.36, 0.208],
      [0.5, 0.13],
      [0.66, 0.235],
      [0.8, 0.2],
      [0.93, 0.07],
      [1, 0],
    ],
    holes: [
      {
        points: [
          [0.56, 0],
          [0.7, 0.075],
          [0.86, 0],
        ],
      },
      {
        points: [
          [0.16, 0],
          [0.3, 0.06],
          [0.42, 0],
        ],
      },
      {
        between: true,
        points: [
          [0.2, 0],
          [0.265, 0.035],
          [0.33, 0],
        ],
      },
    ],
  },
  /** Slim necks and one hole for each arm: these three hold from 14 px. */
  leaf: {
    arm: [
      [0.24, 0.139],
      [0.42, 0.075],
      [0.58, 0.225],
      [0.78, 0.18],
      [0.93, 0.06],
      [1, 0],
    ],
    holes: [
      {
        points: [
          [0.54, 0],
          [0.69, 0.09],
          [0.86, 0],
        ],
      },
    ],
  },
  spear: {
    arm: [
      [0.22, 0.127],
      [0.48, 0.06],
      [0.66, 0.21],
      [0.8, 0.14],
      [1, 0],
    ],
    holes: [
      {
        points: [
          [0.6, 0],
          [0.7, 0.085],
          [0.85, 0],
        ],
      },
    ],
  },
  lace: {
    arm: [
      [0.3, 0.173],
      [0.42, 0.09],
      [0.5, 0.29],
      [0.62, 0.25],
      [0.6, 0.08],
      [0.75, 0.07],
      [0.86, 0.13],
      [1, 0],
    ],
    holes: [
      {
        points: [
          [0.13, 0],
          [0.25, 0.06],
          [0.42, 0],
        ],
      },
    ],
  },
} satisfies Record<string, FlakeCut>;

/** A paper flake as scissors cut it from a sheet that was folded six times: one
 * half of every arm lies in shade. */
export function flake({
  x = 0,
  y = 0,
  turn = 0,
  r,
  cut: name = "leaf",
}: Growing & {
  readonly r: number;
  readonly cut?: keyof typeof flakeCuts;
}): Folded {
  const { arm, holes }: FlakeCut = flakeCuts[name];
  return join(
    ...[0, 60, 120, 180, 240, 300].map((step) => {
      const own = (turn + step) % 360;
      const shape = (points: Profile, side: number, towards = own) => {
        const place = frame(x, y, towards);
        return polygon(
          points.map(([along, across]) => place(along * r, side * across * r)),
        );
      };
      // Half of a hole between two arms belongs to each of them.
      const half = (side: number) =>
        cut(
          shape([[0, 0], ...arm], side),
          ...holes.map(({ points, between }) =>
            between
              ? shape(points, -side, own + side * 30)
              : shape(points, side),
          ),
        );
      return halves(own, half(-1), half(1));
    }),
  );
}

/** A cloud with uneven bumps around (x, y). With `flat` it lies on a line and
 * (x, y) is the middle of its foot. */
export function cloud({
  x,
  y,
  width,
  height,
  bumps = 7,
  flat = false,
  seed = "cloud",
}: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly bumps?: number;
  readonly flat?: boolean;
  readonly seed?: string;
}): string {
  const random = seededRandom(seed);
  const shares = Array.from({ length: bumps }, () => 0.72 + random() * 0.6);
  const total = shares.reduce((sum, share) => sum + share, 0);
  const round = flat ? Math.PI : Math.PI * 2;
  // The bumps stand out by about a tenth of the width.
  const [rx, ry] = [width * 0.42, height * (flat ? 0.8 : 0.4)];
  let angle = flat ? Math.PI : random();
  const points: Point[] = [angle, ...shares].map((share, index) => {
    if (index) angle += (share / total) * round;
    return [x + Math.cos(angle) * rx, y + Math.sin(angle) * ry];
  });
  const bump = ([ax, ay]: Point, [bx, by]: Point) => {
    const [dx, dy] = [bx - ax, by - ay];
    return `C${at(ax + dy * 0.46 + dx * 0.02, ay - dx * 0.46 + dy * 0.02)} ${at(bx + dy * 0.46 - dx * 0.02, by - dx * 0.46 - dy * 0.02)} ${at(bx, by)}`;
  };
  return `M${at(...points[0])}${points
    .slice(1)
    .map((point, index) => bump(points[index], point))
    .join("")}Z`;
}

interface Round {
  readonly x?: number;
  readonly y?: number;
  readonly width: number;
  readonly height: number;
}

/** The skin of a paper lantern around (x, y): `ribs` hoops with the paper folded
 * between them. Holds from 14 px. Its caps are polygons of yours. */
export function lantern({
  x = 0,
  y = 0,
  width,
  height,
  ribs = 8,
}: Round & { readonly ribs?: number }): Folded {
  const [half, tall] = [width / 2, height / 2];
  /** Half the width at a height, -1 to 1. Both ends stay open for the caps. */
  const wide = (level: number) => half * Math.sqrt(1 - (level * 0.93) ** 2);
  const sag = height * 0.036;
  return join(
    ...Array.from({ length: ribs }, (_, rib) => {
      const [top, foot] = [rib, rib + 1].map((hoop) => (hoop / ribs) * 2 - 1);
      const middle = (top + foot) / 2;
      const [a, m, b] = [top, middle, foot].map((level) => y + level * tall);
      // The paper stands out between two hoops.
      const [wa, wm, wb] = [wide(top), wide(middle) + half * 0.04, wide(foot)];
      return {
        lit: `M${at(x - wa, a)}Q${at(x, a + sag)} ${at(x + wa, a)}Q${at(x + wm, a + (m - a) * 0.6)} ${at(x + wm, m)}Q${at(x, m + sag)} ${at(x - wm, m)}Q${at(x - wm, a + (m - a) * 0.6)} ${at(x - wa, a)}Z`,
        shade: `M${at(x - wm, m)}Q${at(x, m + sag)} ${at(x + wm, m)}Q${at(x + wm, b - (b - m) * 0.6)} ${at(x + wb, b)}Q${at(x, b + sag)} ${at(x - wb, b)}Q${at(x - wm, b - (b - m) * 0.6)} ${at(x - wm, m)}Z`,
      };
    }),
  );
}

/** A ball of folded slices around (x, y): a honeycomb ball, a balloon, a pumpkin.
 * Holds from 10 px. */
export function gores({
  x = 0,
  y = 0,
  width,
  height,
  slices = 7,
}: Round & { readonly slices?: number }): Folded {
  const tall = height / 2;
  const seam = (index: number) =>
    (-Math.cos((Math.PI * index) / slices) * width) / 2;
  const [top, foot] = [at(x, y - tall), at(x, y + tall)];
  const slice = (left: number, right: number) => {
    const k = 0.5523;
    return `M${top}C${at(x + right * k, y - tall)} ${at(x + right, y - tall * k)} ${at(x + right, y)}C${at(x + right, y + tall * k)} ${at(x + right * k, y + tall)} ${foot}C${at(x + left * k, y + tall)} ${at(x + left, y + tall * k)} ${at(x + left, y)}C${at(x + left, y - tall * k)} ${at(x + left * k, y - tall)} ${top}Z`;
  };
  const all = Array.from({ length: slices }, (_, index) =>
    slice(seam(index), seam(index + 1)),
  );
  return {
    lit: all.filter((_, index) => index % 2 === 0).join(""),
    shade: all.filter((_, index) => index % 2).join(""),
  };
}

/** A shape with a round top that stands on the ground: a door, a window, a
 * gravestone, a dome, or the hole for one. */
export function arch({
  x,
  base,
  width,
  height,
}: {
  readonly x: number;
  readonly base: number;
  readonly width: number;
  readonly height: number;
}): string {
  const half = width / 2;
  const round = Math.min(half, height);
  const [crown, spring] = [base - height, base - height + round];
  const [kx, ky] = [half * 0.5523, round * 0.5523];
  return `M${at(x - half, base)}L${at(x - half, spring)}C${at(x - half, spring - ky)} ${at(x - kx, crown)} ${at(x, crown)}C${at(x + kx, crown)} ${at(x + half, spring - ky)} ${at(x + half, spring)}L${at(x + half, base)}Z`;
}

export interface House {
  readonly wall: string;
  /** What lies on the gable: snow, thatch, tiles. */
  readonly roof: string;
  /** The windows, for a tone that glows and no edge. */
  readonly panes: string;
  readonly chimney: string;
}

/** The front of a small house. `height` goes up to the ridge. Holds from 10 px. */
export function house({
  x,
  base,
  width,
  height,
  windows = 1,
}: {
  readonly x: number;
  readonly base: number;
  readonly width: number;
  readonly height: number;
  readonly windows?: 1 | 2;
}): House {
  const half = width / 2;
  const eaves = base - height * 0.52;
  const ridge = base - height;
  const slope = (eaves - ridge) / half;
  const out = Math.max(1.3, width * 0.09);
  const thick = Math.max(1.6, height * 0.12);
  const pane = Math.max(2.4, width * 0.2);
  const foot = base - height * 0.13;
  const middles = windows === 1 ? [x] : [x - width * 0.23, x + width * 0.23];
  const side = x + width * 0.24;
  return {
    wall: polygon([
      [x - half, base],
      [x - half, eaves],
      [x, ridge],
      [x + half, eaves],
      [x + half, base],
    ]),
    roof: polygon([
      [x - half - out, eaves + out * slope],
      [x, ridge - thick * 0.5],
      [x + half + out, eaves + out * slope],
      [x + half + out * 0.1, eaves + out * slope + thick * 0.4],
      [x, ridge + thick],
      [x - half - out * 0.1, eaves + out * slope + thick * 0.4],
    ]),
    panes: middles
      .map((middle) =>
        polygon([
          [middle - pane / 2, foot],
          [middle - pane / 2, foot - pane * 1.2],
          [middle + pane / 2, foot - pane * 1.2],
          [middle + pane / 2, foot],
        ]),
      )
      .join(""),
    chimney: polygon([
      [side, eaves],
      [side, ridge - thick * 0.6],
      [side + width * 0.16, ridge - thick * 0.6],
      [side + width * 0.16, eaves],
    ]),
  };
}

/** Pickets with two rails as one sheet. `wild` from 0 to 1 is how crooked they
 * stand, `slope` how much the ground falls on a px. Holds from 8 px. */
export function fence({
  from,
  to,
  base,
  height,
  step = 6,
  slat = 1.8,
  wild = 0,
  slope = 0,
  seed = "fence",
}: {
  readonly from: number;
  readonly to: number;
  readonly base: number;
  readonly height: number;
  readonly step?: number;
  readonly slat?: number;
  readonly wild?: number;
  readonly slope?: number;
  readonly seed?: string;
}): string {
  const random = seededRandom(seed);
  const off = () => (random() * 2 - 1) * wild;
  const foot = (x: number) => base + (x - from) * slope;
  const half = slat / 2;
  let d = "";
  for (let x = from; x <= to; x += step) {
    const lean = off() * height * 0.1;
    const top = foot(x) - height * (1 - 0.12 * Math.abs(off()));
    d += polygon([
      [x - half, foot(x)],
      [x - half + lean, top + slat],
      [x + lean, top - slat * 0.2],
      [x + half + lean, top + slat],
      [x + half, foot(x)],
    ]);
  }
  const thick = Math.max(0.9, height * 0.08);
  const [left, right] = [from - step * 0.5, to + step * 0.5];
  for (const level of [0.3, 0.68]) {
    const sag = off() * height * 0.06;
    const [a, b] = [foot(left), foot(right) - sag].map(
      (y) => y - height * level,
    );
    d += polygon([
      [left, a],
      [right, b],
      [right, b + thick],
      [left, a + thick],
    ]);
  }
  return d;
}

/** A candle flame on (x, base). Draw a smaller one inside it for its core. */
export function flame({
  x,
  base,
  height,
  lean = 0,
}: {
  readonly x: number;
  readonly base: number;
  readonly height: number;
  /** How far its tip is blown aside, as a share of the height. */
  readonly lean?: number;
}): string {
  const p = (dx: number, dy: number) => at(x + dx * height, base - dy * height);
  return clockwise(
    `M${p(0, 0)}C${p(-0.3, 0.02)} ${p(-0.36, 0.36)} ${p(-0.16, 0.58)}C${p(-0.08, 0.68)} ${p(lean * 0.4 - 0.03, 0.82)} ${p(lean, 1)}C${p(lean + 0.08, 0.8)} ${p(0.34, 0.56)} ${p(0.28, 0.28)}C${p(0.25, 0.1)} ${p(0.14, 0)} ${p(0, 0)}Z`,
  );
}

/** A slab with one broken face that looks away from the light: a boulder when it
 * is broad, a standing stone when it is tall. Holds from 8 px. */
export function stone({
  x,
  base,
  width,
  height,
  lean = 0,
  seed = "stone",
}: {
  readonly x: number;
  readonly base: number;
  readonly width: number;
  readonly height: number;
  /** How far its top stands aside, as a share of the width. */
  readonly lean?: number;
  readonly seed?: string;
}): Folded {
  const random = seededRandom(seed);
  const off = () => (random() - 0.5) * 0.1;
  const p = (across: number, up: number): Point => [
    x + (across + lean * up) * width,
    base - up * height,
  ];
  // The two faces share these three, so they stay sharp.
  const [crown, knee, foot] = [
    [...p(0.1 + off(), 1), 0],
    [...p(0.14 + off(), 0.3), 0],
    [...p(0.2, 0), 0],
  ] as const;
  const [shoulder, brow, cheek] = [
    p(-0.44 + off(), 0.66 + off()),
    p(-0.2 + off(), 0.97 + off() * 0.3),
    p(0.4 + off(), 0.7 + off()),
  ];
  const round = Math.min(width, height) * 0.14;
  return {
    lit: polygon([p(-0.5, 0), shoulder, brow, crown, knee, foot], round),
    shade: polygon([crown, cheek, p(0.5, 0), foot, knee], round),
  };
}
