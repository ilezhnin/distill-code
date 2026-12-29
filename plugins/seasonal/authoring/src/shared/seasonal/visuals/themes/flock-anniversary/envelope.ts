// The skin of the balloon: a round body cut into twelve gores and projected once, as
// somebody sees it who stands below.
import { curve, type Folded, type Point } from "../../kit";

interface Skin {
  /** The middle of the balloon and the height of its crown. */
  readonly x: number;
  readonly top: number;
  /** Half its largest width, and the way from the crown to the mouth. */
  readonly half: number;
  readonly tall: number;
}

/** The outline from the crown, 0 0, to the mouth, in shares of `half` and `tall`. */
const OUTLINE: readonly (readonly [Point, Point, Point, Point])[] = [
  [
    [0, 0],
    [0.6, 0],
    [1, 0.17],
    [1, 0.4],
  ],
  [
    [1, 0.4],
    [1, 0.63],
    [0.5, 0.79],
    [0.25, 1],
  ],
];
/** How far the front of a hoop stands above its sides, as a share of its radius. */
const TILT = 0.09;
const GORE = 30;

/** Half the width, and the height, at a share of the way along the outline. */
function outline(way: number): Point {
  const place = Math.min(1.9999, Math.max(0, way * 2));
  const [a, b, c, d] = OUTLINE[Math.floor(place)];
  const t = place % 1;
  const mix = (axis: 0 | 1) =>
    (1 - t) ** 3 * a[axis] +
    3 * (1 - t) ** 2 * t * b[axis] +
    3 * (1 - t) * t ** 2 * c[axis] +
    t ** 3 * d[axis];
  return [mix(0), mix(1)];
}

export function skin({ x, top, half, tall }: Skin) {
  /** A point on the skin: `turn` is 0 towards the reader and 90 on the right. */
  const at = (turn: number, way: number): Point => {
    const [wide, down] = outline(way);
    const angle = (turn * Math.PI) / 180;
    return [
      x + half * wide * Math.sin(angle),
      top + tall * down - TILT * half * wide * Math.cos(angle),
    ];
  };
  const seam = (turn: number, from: number, to: number): Point[] =>
    Array.from({ length: 10 }, (_, step) =>
      at(turn, from + ((to - from) * step) / 9),
    );
  /** What lies between two seams, from `high` down to `low` on each of them. */
  const strip = (
    [left, right]: readonly [number, number],
    high: number,
    low: readonly [number, number],
  ) => {
    const down = curve(seam(right, high, low[1]));
    const up = curve(seam(left, high, low[0]).reverse());
    return `${down}L${up.slice(1)}Z`;
  };
  return {
    /** The whole silhouette. */
    whole: strip([-90, 90], 0, [1, 1]),
    /** A sheet over all gores, each folded along its middle. It ends at `onSeam` and
     * at `onFold`: two values make a hem of points. */
    sheet(high: number, onSeam: number, onFold: number): Folded {
      const halves = { lit: "", shade: "" };
      for (let gore = -3; gore <= 3; gore += 1) {
        const fold = gore * GORE;
        if (fold > -90) {
          const from = Math.max(-90, fold - GORE / 2);
          halves.lit += strip([from, fold], high, [onSeam, onFold]);
        }
        if (fold < 90) {
          const to = Math.min(90, fold + GORE / 2);
          halves.shade += strip([fold, to], high, [onFold, onSeam]);
        }
      }
      return halves;
    },
  };
}
