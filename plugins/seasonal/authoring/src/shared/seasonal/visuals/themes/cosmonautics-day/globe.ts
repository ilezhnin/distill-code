// The Earth: one large circle with the sun at its edge, and how to lay things on it.
import { curve, disc, type Point } from "../../kit";

/** The box of the set piece. Its lower left corner is the corner of the panel. */
export const WIDTH = 440;
export const HEIGHT = 300;
/** Where the sun comes up, in degrees from the top of the globe. */
const SUNRISE = 27;

const RADIANS = Math.PI / 180;
const spot = (point: Point) => point.map((value) => value.toFixed(2)).join(" ");

export function globe(x: number, y: number, r: number) {
  /** The point over the limb at `turn`, so many px above it. Below 0 it lies on the
   * surface. */
  const over = (turn: number, height: number): Point => {
    const far = r + height;
    return [
      x + Math.sin(turn * RADIANS) * far,
      y - Math.cos(turn * RADIANS) * far,
    ];
  };

  /** The circle that lies `thick` px over the limb at the sunrise and meets it `reach`
   * degrees to both sides. With a negative `thick` it lies on the globe. */
  const shifted = (thick: number, reach: number) => {
    const top = r + thick;
    const shift =
      (top ** 2 - r ** 2) / (2 * (top - r * Math.cos(reach * RADIANS)));
    return {
      x: x + Math.sin(SUNRISE * RADIANS) * shift,
      y: y - Math.cos(SUNRISE * RADIANS) * shift,
      r: top - shift,
    };
  };

  /** The edge of a shifted circle between the two places where it meets the limb. */
  const crossing = (circle: ReturnType<typeof shifted>, reach: number) => {
    const steps = 14;
    // Seen from the middle of the shifted circle the two ends lie nearer together.
    const half = Math.asin((r * Math.sin(reach * RADIANS)) / circle.r);
    return Array.from({ length: steps + 1 }, (_, index): Point => {
      const turn = SUNRISE * RADIANS - half + (2 * half * index) / steps;
      return [
        circle.x + Math.sin(turn) * circle.r,
        circle.y - Math.cos(turn) * circle.r,
      ];
    });
  };

  return {
    r,
    /** Half of it is up. */
    sun: over(SUNRISE, 1),
    /** The middle of the globe, around which everything over it turns. */
    middle: { x, y },
    ground: disc(x, y, r),

    /** A sheet of air, thickest over the sunrise. The globe covers the rest of it. */
    air(thick: number, reach: number): string {
      const sheet = shifted(thick, reach);
      return disc(sheet.x, sheet.y, sheet.r);
    },

    /** What the globe leaves of that sheet: a sickle that runs out in a point at both
     * ends. For light that lies over the globe. */
    sickle(thick: number, reach: number): string {
      const steps = 14;
      const limb = Array.from({ length: steps + 1 }, (_, index) =>
        over(SUNRISE + reach - (2 * reach * index) / steps, 0),
      );
      const outer = curve(crossing(shifted(thick, reach), reach));
      return `${outer}${curve(limb).replace(/^M[^C]*/, "")}Z`;
    },

    /** The part of the globe where it is not day yet: it begins `deep` px under the
     * sunrise and touches the limb `reach` degrees to both sides. */
    shadow(deep: number, reach: number): string {
      const day = crossing(shifted(-deep, reach), reach);
      const back = Array.from({ length: 31 }, (_, index) =>
        over(SUNRISE + reach + ((360 - 2 * reach) * index) / 30, 0),
      );
      return `${curve(day)}${curve(back).replace(/^M[^C]*/, "")}Z`;
    },

    /** Lays a flat drawing on the globe: its x runs along the limb from `turn` on, its
     * y is the depth under it. Both in px. */
    lay(d: string, turn: number): string {
      return d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, along, depth) =>
        spot(over(turn + Number(along) / r / RADIANS, -Number(depth))),
      );
    },

    /** A bar of cloud with round ends along the limb, from `from` to `to` degrees. */
    bar(from: number, to: number, depth: number, thick: number): string {
      const steps = 7;
      const round = (thick * 0.5) / r / RADIANS;
      const line = (start: number, end: number, height: number) =>
        curve(
          Array.from({ length: steps + 1 }, (_, index) =>
            over(start + ((end - start) * index) / steps, height),
          ),
        );
      const middle = -depth - thick / 2;
      const tip = (turn: number, way: number) =>
        spot(over(turn + way * round * 1.05, middle));
      const corner = (turn: number, height: number, way: number) =>
        spot(over(turn + way * round * 0.95, height));
      const [top, foot] = [-depth, -depth - thick];
      return `${line(from, to, top)}Q${corner(to, top, 1)} ${tip(to, 1)}Q${corner(to, foot, 1)} ${spot(over(to, foot))}${line(to, from, foot).replace(/^M[^C]*/, "")}Q${corner(from, foot, -1)} ${tip(from, -1)}Q${corner(from, top, -1)} ${spot(over(from, top))}Z`;
    },
  };
}
export type Globe = ReturnType<typeof globe>;
