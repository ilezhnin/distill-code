// The goose among the stars, as somebody who lies on the hill sees it: from below.
// It is cut from a sheet that was folded along its back, so both sides are the same
// cut and only the light tells them apart.
import { type Folded, leaf, type Point } from "../../kit";

const DEGREES = Math.PI / 180;
/** Where it flies to, clockwise from straight up, and the place of its heart. */
const FLIGHT = 118;
export const HEART: Point = [132, 150];

const [SIN, COS] = [Math.sin(FLIGHT * DEGREES), Math.cos(FLIGHT * DEGREES)];
/** A place on the goose: so far towards its beak, so far to its right wing. */
export const on = (along: number, across: number): Point => [
  HEART[0] + SIN * along + COS * across,
  HEART[1] - COS * along + SIN * across,
];

const p = ([x, y]: Point) => `${x.toFixed(2)} ${y.toFixed(2)}`;
const mix = (a: Point, b: Point, share: number): Point => [
  a[0] + (b[0] - a[0]) * share,
  a[1] + (b[1] - a[1]) * share,
];
/** A point of the bow from a to b that is pulled towards `pull`. */
const bow = (a: Point, pull: Point, b: Point, share: number) =>
  mix(mix(a, pull, share), mix(pull, b, share), share);

/** A smooth line through places on the goose, as steps after its first point. */
function through(places: readonly Point[]): string {
  const points = places.map(([along, across]) => on(along, across));
  const near = (index: number) =>
    points[Math.min(points.length - 1, Math.max(0, index))];
  return points
    .slice(1)
    .map((to, index) => {
      const [before, from, after] = [
        near(index - 1),
        near(index),
        near(index + 2),
      ];
      const first = mix(
        from,
        [from[0] + to[0] - before[0], from[1] + to[1] - before[1]],
        1 / 6,
      );
      const second = mix(
        to,
        [to[0] - after[0] + from[0], to[1] - after[1] + from[1]],
        1 / 6,
      );
      return `C${p(first)} ${p(second)} ${p(to)}`;
    })
    .join("");
}

function feather(root: Point, tip: Point, width: number): Folded {
  const [x, y] = on(...root);
  const [tx, ty] = on(...tip);
  return leaf({
    x,
    y,
    turn: (((Math.atan2(tx - x, y - ty) / DEGREES) % 360) + 360) % 360,
    length: Math.hypot(tx - x, ty - y),
    width,
    belly: 0.66,
  });
}

/** The bones of a wing: its root under the body, wrist and hand. */
const [ROOT, WRIST, HAND]: Point[] = [
  [30, 12],
  [55, 66],
  [45, 104],
];

/** The front edge of the covert feathers, from the body to the hand. */
const LEADING: readonly Point[] = [
  [36, 8],
  [50, 30],
  [63, 60],
  [61, 82],
  [46, 112],
];

export interface Wing {
  /** From the hand to the body: each one lies over the one before. */
  readonly feathers: readonly Folded[];
  /** The short feathers over their roots, two rows. */
  readonly coverts: readonly string[];
}

/** `side` is 1 for the right wing and -1 for the left one. */
export function wing(side: 1 | -1): Wing {
  const own = ([along, across]: Point): Point => [along, across * side];
  const long = Array.from({ length: 9 }, (_, index) => {
    const share = index / 8;
    return feather(
      own(mix(HAND, WRIST, share)),
      own(bow([38, 154], [-4, 160], [-35, 91], share)),
      13.5 - share * 0.5,
    );
  });
  const short = Array.from({ length: 6 }, (_, index) => {
    const share = (index + 0.6) / 6;
    return feather(
      own(mix(WRIST, ROOT, share)),
      own(bow([-35, 88], [-36, 50], [-30, 18], share)),
      14.5,
    );
  });
  /** A row of scallops that ends `deep` behind the bones. */
  const row = (deep: number, scallops: number) => {
    const back = (share: number): Point => {
      const [along, across] =
        share < 0.4
          ? mix([46, 112], [52, 68], share / 0.4)
          : mix([52, 68], [30, 12], (share - 0.4) / 0.6);
      return [
        along - deep * Math.min(1, 0.3 + share * 2.2),
        across - share * 1.5,
      ];
    };
    let d = `M${p(on(...own([36, 8])))}${through(LEADING.map(own))}`;
    for (let index = 0; index < scallops; index += 1) {
      const [from, to] = [back(index / scallops), back((index + 1) / scallops)];
      const middle = mix(from, to, 0.5);
      d += `${index ? "" : `L${p(on(...own(from)))}`}Q${p(on(...own([middle[0] - 11, middle[1] + 1])))} ${p(on(...own(to)))}`;
    }
    return `${d}Z`;
  };
  return { feathers: [...long, ...short], coverts: [row(28, 9), row(13, 8)] };
}

/** Half the outline of the body from the forehead to the tail. */
const FLANK: readonly Point[] = [
  [138.5, 0],
  [137, 3.8],
  [131.5, 6.9],
  [124, 7.8],
  [114, 6.2],
  [100, 4.6],
  [82, 5],
  [62, 7.6],
  [44, 13.6],
  [24, 19],
  [2, 20],
  [-24, 16],
  [-48, 9.4],
  [-62, 5],
  [-69, 0],
];
const half = (side: 1 | -1) => {
  const flank = FLANK.map(([along, across]): Point => [along, across * side]);
  return `M${p(on(...flank[0]))}${through(flank)}Z`;
};
/** The left half looks up to the light. */
export const body: Folded = { lit: half(-1), shade: half(1) };

const mandible = (side: 1 | -1) =>
  `M${p(on(130, 5.2 * side))}Q${p(on(146, 4.4 * side))} ${p(on(156, 0))}L${p(on(130, 0))}Z`;
/** It comes out from under the head. */
export const bill: Folded = { lit: mandible(-1), shade: mandible(1) };

const TAIL: readonly Point[] = [
  [-88, 25],
  [-88, -25],
  [-96, 13],
  [-96, -13],
  [-100, 0],
];
export const tail = TAIL.map((tip) => feather([-44, tip[1] * 0.16], tip, 13));

/** The stars of the figure as [along, across, size]. They stand as in the Swan. */
export const STARS = {
  beak: [126, 0, 4.4],
  neck: [76, -0.6, 3.2],
  heart: [8, 0, 11],
  tail: [-74, 0, 5.6],
  leftWrist: [46, -62, 4.6],
  leftHand: [28, -108, 3.8],
  leftTip: [18, -147, 4.8],
  rightWrist: [40, 60, 5],
  rightHand: [32, 100, 3.6],
  rightTip: [14, 149, 4.4],
} as const satisfies Record<string, readonly [number, number, number]>;
export type StarName = keyof typeof STARS;
export const starAt = (name: StarName): Point =>
  on(STARS[name][0], STARS[name][1]);

/** Pin pricks that follow the front of a wing, larger towards the body. */
export const lace = (side: 1 | -1) =>
  Array.from({ length: 11 }, (_, index) => {
    const share = index / 10;
    const [along, across] =
      share < 0.5
        ? bow([42, 22], [60, 42], [59, 66], share * 2)
        : bow([59, 66], [58, 88], [47, 106], share * 2 - 1);
    const [x, y] = on(along - 1.5, across * side);
    return [x, y, index % 3 === 1 ? 1.15 : 0.7] as const;
  });

/** Where the hairline to each wing leaves the body. The wing turns there, so the
 * line never breaks. */
export const SHOULDER = {
  left: mix(starAt("heart"), starAt("leftWrist"), 0.29),
  right: mix(starAt("heart"), starAt("rightWrist"), 0.29),
};

/** Hairlines from star to star that stop a little before each, as on a chart. A
 * plain place gets no such gap. */
export function line(...stops: readonly (StarName | Point)[]): string {
  return stops
    .slice(1)
    .map((to, index) => {
      const ends = [stops[index], to].map((stop) =>
        typeof stop === "string"
          ? { place: starAt(stop), gap: STARS[stop][2] + 2.4 }
          : { place: stop, gap: 0 },
      );
      const [a, b] = ends.map(({ place }) => place);
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return `M${p(mix(a, b, ends[0].gap / length))}L${p(mix(b, a, ends[1].gap / length))}`;
    })
    .join("");
}
