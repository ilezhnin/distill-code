// The sky lantern: pleated paper around a bamboo ring, projected once. It flies, so one
// looks up at it from a little below and into its open mouth.
import { curve, disc, type Point, polygon } from "../../kit";
import { birdPoints, type Flying } from "./bird";

/** How far the paper stands from the axis at a height, both as shares of the height:
 * a tall bag over a wide ring, with a crown that is gathered in. */
const PROFILE: readonly Point[] = [
  [0, 0.222],
  [0.1, 0.243],
  [0.25, 0.268],
  [0.42, 0.289],
  [0.58, 0.302],
  [0.73, 0.303],
  [0.84, 0.282],
  [0.92, 0.232],
  [0.973, 0.158],
  [1, 0.075],
];
/** The angle from below. */
const TILT = 0.27;
const [SIN, COS] = [Math.sin(TILT), Math.cos(TILT)];

const reachAt = (level: number) => {
  const next = Math.max(
    1,
    PROFILE.findIndex(([at]) => at >= level),
  );
  const [[a, from], [b, to]] = [PROFILE[next - 1], PROFILE[next]];
  const share = (level - a) / (b - a);
  // Eased between the points: the pleats have no knees.
  const [before, after] = [
    PROFILE[Math.max(0, next - 2)][1],
    PROFILE[Math.min(PROFILE.length - 1, next + 1)][1],
  ];
  return (
    0.5 *
    (2 * from +
      (to - before) * share +
      (2 * before - 5 * from + 4 * to - after) * share ** 2 +
      (3 * from - before - 3 * to + after) * share ** 3)
  );
};

interface Facet {
  /** From 1, the brightest, to 6. */
  readonly tone: number;
  readonly d: string;
}

interface SkyLantern {
  readonly facets: readonly Facet[];
  /** The whole outside as one sheet. */
  readonly skin: string;
  /** The folds that stand out, as open lines. */
  readonly ridges: string;
  /** What one sees through the mouth, and the ring around it: its far half runs
   * behind the flame. */
  readonly mouth: string;
  readonly ringBack: string;
  readonly ringFront: string;
  /** The two wires that carry the flame. */
  readonly wires: string;
  bird(at: { angle: number; level: number } & Omit<Flying, "x" | "y">): string;
  /** A row of slits along the hem, cut like ripples. */
  readonly ripples: string;
}

/** 0 0 is the middle of the mouth. `pleats` is their number all around. */
export function skyLantern(
  height: number,
  { pleats = 14, deep = 0.085, turn = 0.1 } = {},
): SkyLantern {
  const place = (angle: number, level: number, out = 1): Point => {
    const r = reachAt(level) * height * out;
    return [
      Math.sin(angle) * r,
      -level * height * COS - Math.cos(angle) * r * SIN,
    ];
  };
  const step = (2 * Math.PI) / pleats;
  const levels = [
    0, 0.08, 0.18, 0.3, 0.42, 0.54, 0.66, 0.76, 0.84, 0.9, 0.95, 0.985, 1,
  ];
  /** A fold from the mouth to the crown: a ridge stands out, a valley lies in. */
  const fold = (index: number) => ({
    angle: turn + (index * step) / 2,
    out: index % 2 ? 1 - deep : 1,
  });
  const line = (index: number) => {
    const { angle, out } = fold(index);
    return levels.map((level) => place(angle, level, out));
  };
  const strip = (from: readonly Point[], to: readonly Point[]) =>
    `${curve(from)}L${curve([...to].reverse()).slice(1)}Z`;

  const facets: { depth: number; tone: number; d: string }[] = [];
  for (let index = -pleats; index < pleats; index += 1) {
    const [a, b] = [fold(index).angle, fold(index + 1).angle];
    const middle = (a + b) / 2;
    if (Math.cos(middle) <= 0.02) continue;
    const [left, right] = [line(index), line(index + 1)];
    // Turned away: only its back would show.
    if (right[6][0] - left[6][0] < 0.4) continue;
    // The paper is lit from inside, so it is darkest where one looks along it. The
    // room adds a little on the flanks that face left.
    const along = Math.abs(Math.sin(middle));
    const facing = index % 2 ? 0 : 1;
    const shade =
      0.06 + 0.62 * along ** 2.1 + 0.2 * facing + 0.08 * Math.sin(middle);
    facets.push({
      depth: Math.cos(middle),
      tone: 1 + Math.max(0, Math.min(5, Math.floor(shade * 6))),
      d: strip(left, right),
    });
  }
  facets.sort((a, b) => a.depth - b.depth);

  const around = (from: number, to: number, level: number, out = 1) =>
    Array.from({ length: 13 }, (_, at) =>
      place(from + ((to - from) * at) / 12, level, out),
    );
  const half = Math.PI / 2;
  const near = curve(around(-half, half, 0));
  const far = curve(around(half, 3 * half, 0));
  /** A lens of paper that is cut out around the hem. */
  const slit = (from: number, to: number, level: number, thick: number) => {
    const at = (share: number, up: number) =>
      place(from + (to - from) * share, level + up, 1 - deep / 2);
    return `${curve([at(0, 0), at(0.3, thick * 0.8), at(0.6, thick), at(1, 0)])}L${curve([at(1, 0), at(0.6, -thick * 0.3), at(0.3, -thick * 0.2), at(0, 0)]).slice(1)}Z`;
  };
  return {
    facets: facets.map(({ tone, d }) => ({ tone, d })),
    skin: facets.map(({ d }) => d).join(""),
    ridges: Array.from({ length: pleats }, (_, index) => index * 2 - pleats)
      .filter((index) => index % 2 === 0)
      .filter((index) => Math.cos(fold(index).angle) > 0.16)
      .map((index) => curve(line(index)))
      .join(""),
    mouth: `${near}L${far.slice(1)}Z`,
    ringBack: far,
    ringFront: near,
    wires: [0.7, -0.75]
      .map((angle) => {
        const [a, b] = [place(angle, 0), place(angle + Math.PI, 0)];
        return `M${a.map((value) => value.toFixed(2)).join(" ")}L${b.map((value) => value.toFixed(2)).join(" ")}`;
      })
      .join(""),
    bird({ angle, level, ...flying }) {
      const { left, right } = birdPoints(flying);
      const outline = [...right, ...left.slice(1, -1).reverse()];
      const r = reachAt(level) * height;
      // Bent around the paper: across is an angle, along is a height.
      return polygon(
        outline.map(([dx, dy]) =>
          place(angle + dx / r, level - dy / height, 0.96),
        ),
      );
    },
    ripples: [-1.28, -0.86, -0.44, -0.02, 0.4, 0.82]
      .map((from, index) =>
        slit(from, from + 0.34, index % 2 ? 0.052 : 0.066, 0.016),
      )
      .join(""),
  };
}

/** The same lantern where it is small: two halves of paper and the light in its mouth.
 * It hangs or flies with the middle of the mouth at (x, y). Holds from 8 px. */
export function smallLantern({
  x = 0,
  y = 0,
  height,
  broad = 1,
}: {
  readonly x?: number;
  readonly y?: number;
  readonly height: number;
  readonly broad?: number;
}): { lit: string; shade: string; mouth: string } {
  const side = (mirror: number) => {
    const points = [0, 0.18, 0.42, 0.66, 0.84, 0.94, 1].map(
      (level): Point => [
        x + mirror * reachAt(level) * height * 1.08 * broad,
        y - level * height,
      ],
    );
    return curve(points);
  };
  const fold = x + height * 0.05;
  const half = (mirror: number) =>
    `${side(mirror)}L${fold.toFixed(2)} ${(y - height * 1.005).toFixed(2)}L${fold.toFixed(2)} ${y.toFixed(2)}Z`;
  return {
    lit: half(-1),
    shade: half(1),
    mouth: disc(x, y, reachAt(0) * height * 1.02 * broad, height * 0.062),
  };
}
