// The lamp of the picture: an egg of pierced paper that is lit from inside.
import {
  Cast,
  curve,
  disc,
  type Folded,
  Line,
  leaf,
  type Point,
  Sheet,
} from "../../kit";
import { around, egg } from "./egg";

/** Where it stands in the drawing of the nest. */
export const LANTERN = { x: 146, y: 164, height: 178, turn: -7 } as const;
const shell = egg(LANTERN);

const whole = ({ lit, shade }: Folded) => lit + shade;
/** The paper was folded once before it was cut. */
const both = (half: (side: 1 | -1) => string) => half(-1) + half(1);

/** Points of a roll around (x, y), from `start` to `end` in turns. */
const roll = (
  [x, y]: Point,
  [outer, inner]: Point,
  [start, end]: Point,
): Point[] => {
  const steps = Math.ceil(Math.abs(end - start) * 8);
  return Array.from({ length: steps + 1 }, (_, step) => {
    const share = step / steps;
    const angle = (start + (end - start) * share) * Math.PI * 2;
    const r = outer + (inner - outer) * share ** 0.8;
    return [x + Math.sin(angle) * r, y - Math.cos(angle) * r];
  });
};
const vine = (...points: readonly Point[]) =>
  both((side) => curve(points.map(([x, y]): Point => [x * side, y])));

const leaves = (
  ...places: readonly (readonly [
    x: number,
    y: number,
    turn: number,
    length: number,
  ])[]
) =>
  both((side) =>
    places
      .map(([x, y, turn, length]) =>
        whole(
          leaf({
            x: x * side,
            y,
            turn: turn * side,
            length,
            width: length * 0.46,
            belly: 0.5,
          }),
        ),
      )
      .join(""),
  );
const berries = (
  ...places: readonly (readonly [x: number, y: number, r: number])[]
) => both((side) => places.map(([x, y, r]) => disc(x * side, y, r)).join(""));

/** Petals of their own around a place, with paper between them. */
export const rosette = (
  [x, y]: Point,
  petals: number,
  [from, to]: Point,
  width: number,
  shift = 0,
) =>
  Array.from({ length: petals }, (_, index) => {
    const turn = ((index + shift) * 360) / petals;
    const angle = (turn * Math.PI) / 180;
    return whole(
      leaf({
        x: x + Math.sin(angle) * from,
        y: y - Math.cos(angle) * from,
        turn,
        length: to - from,
        width,
        belly: 0.62,
      }),
    );
  }).join("");
const TOP: Point = [0, -27];
const threads = [
  // One plant: its stem, two scrolls that roll in under the flower, and outside
  // them the stems of the side flowers with a smaller scroll each.
  curve([
    [0, 56],
    [0, 28],
    [0, -3],
  ]),
  vine(
    [0, 49],
    [14, 42],
    [33, 33],
    [44, 17],
    ...roll([31, 14], [13, 3.6], [0.24, -0.98]),
  ),
  vine([33, 33], [51, 29], [62, 13], [64, -11]),
  vine([51, 29], [71, 32], ...roll([79, 17], [14, 4], [0.42, -0.62])),
  vine([44, 17], [42, 2], [37, -8]),
].join("");

const holes = [
  rosette(TOP, 10, [8.2, 23], 7),
  rosette(TOP, 10, [20.4, 27], 3, 0.5),
  disc(...TOP, 4.3),
  both((side) => rosette([64 * side, -27], 8, [5, 14.5], 5.6)),
  berries([64, -27, 2.7]),
  leaves(
    [0, 41, 38, 12],
    [0, 27, 34, 13],
    [0, 14, 32, 12],
    [16, 42, 158, 12],
    [27, 37, 14, 11],
    [40, 24, 118, 13],
    [44, 12, 54, 12],
    [54, 26, -12, 12],
    [62, 13, 104, 12],
    [64, 0, 48, 12],
    [64, -2, -50, 12],
    [58, 30, 168, 12],
    [70, 32, 44, 11],
    [90, 8, 30, 11],
    // Buds beside the flower.
    [36.5, -8, -10, 17],
    [40, -3, 52, 9],
  ),
  berries(
    [31, 14, 1.8],
    [79, 17, 2],
    [18, 2, 1.8],
    [25, -3, 1.5],
    [14, 13, 1.4],
    [34, -36, 1.9],
    [41, -43, 1.5],
    [32, -48, 2.1],
    [22, -53, 1.4],
    [47, -34, 1.4],
    [50, -50, 1.9],
    [64, -50, 1.5],
    [80, -44, 1.8],
    [50, -14, 1.6],
    [52, 3, 1.5],
    [80, -6, 1.8],
    [10, 51, 1.6],
  ),
  around(shell, 10.6, (x, index) => disc(x, -61, index % 2 ? 1.6 : 2.4)),
  around(shell, 17.5, (x) =>
    whole(leaf({ x, y: -67, length: 24, width: 11, belly: 0.42 })),
  ),
  around(shell, 17.5, (x) => disc(x, -69, 1.9), 0.5),
  around(shell, 10.6, (x) => disc(x, 59, 2)),
].join("");

const LIGHT = shell.wrap(holes);
const THREADS = shell.wrap(threads);
const lamp = (reach: number, down = 0) =>
  [LANTERN.x, LANTERN.y + down, reach] as const;

/** The shell, in the paper with the grain. */
export const LanternShell = () => (
  <Cast step={3}>
    <Sheet tone="lantern" edge={0.9} lamp={lamp(106)} d={shell.shell} />
    <Sheet tone="lantern-heart" edge={0} lamp={lamp(78, 12)} d={shell.shell} />
  </Cast>
);

/** What the light spills on the paper around the holes. */
const Spill = () => (
  <g className="easter-spill">
    <Sheet tone="spill" edge={0} lamp={lamp(100, 6)} d={LIGHT} />
    <Line tone="spill" width={3} d={THREADS} />
  </g>
);

/** Its holes: no grain, a cut edge below right, and the light that stays in them and
 * around them when the candle behind them ducks. */
export const LanternHoles = () => (
  <>
    <g transform="translate(0.6 0.8)">
      <Sheet tone="lantern-cut" edge={0} d={LIGHT} />
      <Line tone="lantern-cut" width={2.1} d={THREADS} />
    </g>
    <Spill />
    <Sheet tone="light-low" edge={0} lamp={lamp(98, 6)} d={LIGHT} />
    <Line tone="light-low" width={1.8} d={THREADS} />
  </>
);

/** The light of that candle over it. */
export const LanternLight = () => (
  <>
    <Spill />
    <Sheet tone="light" edge={0} lamp={lamp(98, 6)} d={LIGHT} />
    <Line tone="light" width={1.8} d={THREADS} />
  </>
);
