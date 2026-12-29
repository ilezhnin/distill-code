// The lantern of the picture: a kiriko, a paper box with six square and eight
// three-cornered faces, turned a little, projected once and shaded face by face.
import { cut, type Point, polygon } from "../../kit";

type Vector = readonly [x: number, y: number, z: number];

const plus = (a: Vector, b: Vector): Vector => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
const times = (a: Vector, k: number): Vector => [a[0] * k, a[1] * k, a[2] * k];
const middleOf = (points: readonly Vector[]) =>
  times(points.reduce(plus), 1 / points.length);
const unit = (a: Vector) => times(a, 1 / Math.hypot(...a));
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const spin = (a: number, b: number, angle: number) =>
  [
    a * Math.cos(angle) - b * Math.sin(angle),
    a * Math.sin(angle) + b * Math.cos(angle),
  ] as const;
/** Turned so that one square almost faces the reader and its underside shows. */
function turned([x, y, z]: Vector): Vector {
  const [z1, x1] = spin(z, x, -0.42);
  const [y2, z2] = spin(y, z1, 0.2);
  return [x1, y2, z2];
}

const signs = [-1, 1] as const;
/** Going round: the corners of a square lie on its two other axes in turn. */
const squares = [0, 1, 2].flatMap((axis) =>
  signs.map((side) =>
    [0, 1, 2, 3].map((quarter): Vector => {
      const corner = [0, 0, 0];
      corner[axis] = side;
      corner[(axis + 1 + (quarter % 2)) % 3] = quarter < 2 ? 1 : -1;
      return corner as unknown as Vector;
    }),
  ),
);
const triangles = signs.flatMap((x) =>
  signs.flatMap((y) =>
    signs.map((z): readonly Vector[] => [
      [x, y, 0],
      [0, y, z],
      [x, 0, z],
    ]),
  ),
);

/** Light through paper: a face that looks at the reader is the brightest, and the
 * room adds a little from the top left. */
const LIGHT = unit([-0.34, -0.3, 0.89]);

export interface Face {
  /** From 1, the brightest, to 5. */
  readonly tone: number;
  readonly d: string;
}

export interface Kiriko {
  readonly faces: readonly Face[];
  /** The star that is cut out of each square face. */
  readonly stars: string;
  readonly top: number;
  readonly foot: number;
}

/** The box around 0 0, `r` px from its middle to a corner. */
export function kiriko(r: number): Kiriko {
  const scale = r / Math.SQRT2;
  const flat = ([x, y]: Vector): Point => [x * scale, y * scale];
  const seen = [...squares, ...triangles]
    .map((corners) => {
      const ring = corners.map(turned);
      const middle = middleOf(ring);
      return { ring, middle, normal: unit(middle) };
    })
    .filter(({ normal }) => normal[2] > 0.04);
  const heights = seen.flatMap(({ ring }) => ring.map(([, y]) => y * scale));
  /** A point of a square, by its corners: 0 is the middle, 1 a corner. */
  const star = (ring: readonly Vector[], middle: Vector) =>
    polygon(
      Array.from({ length: 8 }, (_, index) => {
        const corner = plus(ring[(index >> 1) % 4], times(middle, -1));
        const next = plus(ring[((index >> 1) + 1) % 4], times(middle, -1));
        const spoke =
          index % 2 ? times(plus(corner, next), 0.13) : times(corner, 0.62);
        return flat(plus(middle, spoke));
      }),
    );
  const holes = seen
    .filter(({ ring }) => ring.length === 4)
    .map(({ ring, middle }) => star(ring, middle));
  return {
    faces: seen.map(({ ring, middle, normal }) => {
      const dark = 1 - dot(normal, LIGHT);
      const sheet = polygon(ring.map(flat));
      return {
        tone: 1 + Math.max(0, Math.min(4, Math.floor(dark * 5.2))),
        d: ring.length === 4 ? cut(sheet, star(ring, middle)) : sheet,
      };
    }),
    stars: holes.join(""),
    top: Math.min(...heights),
    foot: Math.max(...heights),
  };
}
