// The paper star that lights the picture: a ball of 26 faces with a hollow point on
// each of them, turned a little and projected once. The light burns in its middle, so
// every facet is brightest at its foot, and it shines out through pinholes.
import { at, disc, type Point, polygon } from "../../kit";

type Vector = readonly [x: number, y: number, z: number];

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const between = (a: Vector, b: Vector, share: number): Vector => [
  a[0] + (b[0] - a[0]) * share,
  a[1] + (b[1] - a[1]) * share,
  a[2] + (b[2] - a[2]) * share,
];
const minus = (a: Vector, b: Vector): Vector => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const times = (a: Vector, k: number): Vector => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: Vector) => times(a, 1 / Math.hypot(...a));

/** How it hangs: long points up, down and to both sides, the shorter ones between
 * them, and the highest straight up under the thread. */
const TURN = [0.68, 0.21, -0.022] as const;
function turned([x, y, z]: Vector): Vector {
  const spin = (a: number, b: number, angle: number) =>
    [
      a * Math.cos(angle) - b * Math.sin(angle),
      a * Math.sin(angle) + b * Math.cos(angle),
    ] as const;
  const [y1, z1] = spin(y, z, TURN[0]);
  const [z2, x1] = spin(z1, x, TURN[1]);
  const [x2, y2] = spin(x1, y1, TURN[2]);
  return [x2, y2, z2];
}

const signs = [-1, 1];
const steps = [-1, 0, 1];
const WIDE = 1 + Math.SQRT2;
const corners: readonly Vector[] = signs.flatMap((x) =>
  signs.flatMap((y) =>
    signs.flatMap((z): Vector[] => [
      [x * WIDE, y, z],
      [x, y * WIDE, z],
      [x, y, z * WIDE],
    ]),
  ),
);
const faces: readonly Vector[] = steps
  .flatMap((x) => steps.flatMap((y) => steps.map((z): Vector => [x, y, z])))
  .filter((face) => face.some((part) => part !== 0));

/** The room light, as everywhere from the top left and the front. */
const ROOM = unit([-0.5, -0.62, 0.6]);
/** Pinholes along a facet: the share of its length and the radius in px. */
const PINHOLES = [
  [0.35, 1.45],
  [0.51, 1.15],
  [0.66, 0.85],
] as const;

export interface Facet {
  /** From 1, the brightest, to 4. */
  readonly tone: number;
  readonly d: string;
  /** The light runs from its foot to its tip. */
  readonly foot: Point;
  readonly tip: Point;
}

export interface Spike {
  readonly facets: readonly Facet[];
  readonly pinholes: string;
  /** Open lines along its folds. */
  readonly folds: string;
}

export interface PaperStar {
  /** From the back to the front. */
  readonly spikes: readonly Spike[];
  /** y of its highest point, where the thread is fastened. */
  readonly top: number;
}

/** The star around 0 0. `reach` is how far its points stand out, measured by the
 * ball in its middle. */
export function paperStar(r: number, reach = 2.95): PaperStar {
  const ball = Math.hypot(...corners[0]);
  const scale = r / (ball * reach);
  const flat = ([x, y]: Vector): Point => [x * scale, y * scale];
  const points = faces
    .map((face) => {
      const normal = unit(face);
      const height = Math.max(...corners.map((corner) => dot(corner, normal)));
      const own = corners.filter(
        (corner) => dot(corner, normal) > height - 1e-6,
      );
      const middle = times(normal, height);
      const side = unit(minus(own[0], middle));
      const up = cross(normal, side);
      const around = (corner: Vector) => {
        const out = minus(corner, middle);
        return Math.atan2(dot(out, up), dot(out, side));
      };
      const ring = own
        .toSorted((a, b) => around(a) - around(b))
        .map((corner) => turned(corner));
      // The points with three sides are a little shorter, as on a real one.
      const length = ball * reach * (own.length === 3 ? 0.84 : 1);
      return { ring, tip: turned(times(normal, length)) };
    })
    .toSorted((a, b) => a.tip[2] - b.tip[2]);

  return {
    top: Math.min(...points.map(({ tip }) => tip[1])) * scale,
    spikes: points.map(({ ring, tip }) => {
      const next = (index: number) => ring[(index + 1) % ring.length];
      const seen = ring.map((corner, index) => {
        const normal = unit(
          cross(minus(next(index), corner), minus(tip, corner)),
        );
        return normal[2] > 0.02 ? normal : undefined;
      });
      // One looks along a point in front into the light, and at the back of one
      // behind the ball.
      const away = Math.min(1, (Math.hypot(tip[0], tip[1]) * scale) / r);
      const depth = tip[2] < 0 ? 0.1 : -0.42 * (1 - away);
      /** It points at the viewer: all light, and its holes would crowd into a stain. */
      const near = tip[2] > 0 && away < 0.4;
      let pinholes = "";
      const facets = ring.flatMap((corner, index): Facet[] => {
        const normal = seen[index];
        if (!normal) return [];
        const [a, b, top] = [flat(corner), flat(next(index)), flat(tip)];
        const base = between(corner, next(index), 0.5);
        const foot = flat(base);
        const long = Math.hypot(top[0] - foot[0], top[1] - foot[1]);
        const wide =
          Math.abs(
            (b[0] - a[0]) * (top[1] - foot[1]) -
              (b[1] - a[1]) * (top[0] - foot[0]),
          ) / long;
        for (const [share, size] of PINHOLES) {
          const hole = size * Math.max(0.6, Math.min(1, normal[2] * 1.4));
          if (near || wide * (1 - share) < hole * 3) continue;
          pinholes += disc(...flat(between(base, tip, share)), hole);
        }
        // Paper is brightest where one looks straight through it.
        const shade =
          0.62 * (1 - normal[2]) + 0.15 * (1 - dot(normal, ROOM)) + depth;
        return [
          {
            tone:
              1 + Math.max(0, Math.min(near ? 1 : 3, Math.floor(shade * 6))),
            d: polygon([a, b, top]),
            foot,
            tip: top,
          },
        ];
      });
      const folds = ring
        .filter(
          (_, index) =>
            seen[index] || seen[(index + ring.length - 1) % ring.length],
        )
        .map((corner) => `M${at(...flat(corner))}L${at(...flat(tip))}`)
        .join("");
      return { facets, pinholes, folds };
    }),
  };
}
