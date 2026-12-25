// Shapes that several pieces of the occasion are cut in.
import {
  cut,
  disc,
  type Folded,
  frame,
  halves,
  join,
  type Point,
  polygon,
} from "../../kit";

/** A straight cut from its upper left corner. */
export const box = (
  x: number,
  y: number,
  width: number,
  height: number,
  round = 0,
) =>
  polygon(
    [
      [x, y],
      [x + width, y],
      [x + width, y + height],
      [x, y + height],
    ],
    round,
  );

/** A ring of slim folded petals around a middle, from `near` to `far`: rays, a burst. */
export const petals = (
  count: number,
  near: number,
  far: number,
  wide: number,
  shift = 0,
  [x, y]: Point = [0, 0],
): Folded =>
  join(
    ...Array.from({ length: count }, (_, index) => {
      const turn = (((index + shift) * 360) / count) % 360;
      const place = frame(x, y, turn);
      const knee = near + (far - near) * 0.6;
      const half = (hand: 1 | -1) =>
        polygon([
          place(near, 0),
          place(knee, (hand * wide) / 2),
          place(far, 0),
        ]);
      return halves(turn, half(-1), half(1));
    }),
  );

/** A ring of dots around 0 0. */
export const dots = (count: number, r: number, size: number, shift = 0) =>
  Array.from({ length: count }, (_, index) =>
    disc(...frame(0, 0, ((index + shift) * 360) / count)(r, 0), size),
  ).join("");

/** Half an arm of the large flake, from the joint with the next one to its tip:
 * along and across. */
const ARM: readonly Point[] = [
  [0.21, 0.121],
  [0.27, 0.05],
  [0.36, 0.04],
  [0.46, 0.165],
  [0.545, 0.29],
  [0.55, 0.17],
  [0.475, 0.038],
  [0.565, 0.036],
  [0.64, 0.13],
  [0.72, 0.225],
  [0.715, 0.125],
  [0.66, 0.036],
  [0.75, 0.034],
  [0.8, 0.09],
  [0.85, 0.135],
  [0.855, 0.075],
  [0.835, 0.045],
  [0.9, 0.055],
  [1, 0],
];
const SLIT: readonly Point[] = [
  [0.07, 0],
  [0.13, 0.032],
  [0.24, 0],
];

/** A large paper flake with arms as slim as scissors can cut them. The flakes of the
 * kit are broader, for small ones. Holds from 18 px. */
export function crystal({ y = 0, r }: { y?: number; r: number }): Folded {
  return join(
    ...[0, 60, 120, 180, 240, 300].map((turn) => {
      const place = frame(0, y, turn);
      const shape = (points: readonly Point[], side: number) =>
        polygon(
          points.map(([along, across]) => place(along * r, side * across * r)),
        );
      const half = (side: number) =>
        cut(shape([[0, 0], ...ARM], side), shape(SLIT, side));
      return halves(turn, half(-1), half(1));
    }),
  );
}
