// The window's own corner under the sidebar: hills in the mist with a few old
// trees, pierced like the lantern, and a burrow where somebody has left an egg.
import type { ReactNode } from "react";
import {
  arch,
  bough,
  Cast,
  cloud,
  cut,
  hill,
  leaf,
  Paper,
  Pivot,
  type Point,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { PaintedEgg } from "./painted";
import { turf } from "./plants";

const [WIDTH, HEIGHT] = [430, 150];

/** A round tree: a short trunk that forks into a crown with leaves cut out of it.
 * `lean` is where the wind has bent it, -1 to 1. */
function tree(x: number, base: number, size: number, lean: number): string {
  const heart: Point = [x + lean * size * 0.14, base - size * 0.44];
  const place = (turn: number, out: number): Point => {
    const angle = ((turn + lean * 8) * Math.PI) / 180;
    return [
      heart[0] + Math.sin(angle) * out * size,
      heart[1] - Math.cos(angle) * out * size,
    ];
  };
  const crown = cloud({
    x: heart[0],
    y: heart[1] - size * 0.2,
    width: size * 0.98,
    height: size * 0.86,
    bumps: size > 40 ? 13 : 9,
    seed: `${x}`,
  });
  const ring = (count: number, from: number, spread: number, length: number) =>
    Array.from({ length: count }, (_, index) => {
      const turn = (index / (count - 1) - 0.5) * spread;
      const [leafX, leafY] = place(turn, from);
      const { lit, shade } = leaf({
        x: leafX,
        y: leafY,
        turn: turn + lean * 8,
        length: length * size,
        width: length * size * 0.46,
        belly: 0.5,
      });
      return lit + shade;
    });
  const holes =
    size > 40
      ? [...ring(5, 0.13, 164, 0.16), ...ring(8, 0.33, 150, 0.15)]
      : ring(5, 0.17, 164, 0.24);
  const trunk = bough({
    line: [
      [x - lean * size * 0.05, base + 4],
      [x + lean * size * 0.03, base - size * 0.18],
      heart,
    ],
    thick: size * 0.13,
    thin: size * 0.05,
  }).d;
  return trunk + cut(crown, ...holes);
}

/** A poplar, slim beside the round ones. */
const poplar = (x: number, base: number, size: number) => {
  const { lit, shade } = leaf({
    x,
    y: base + 2,
    turn: 0,
    length: size,
    width: size * 0.25,
    belly: 0.42,
  });
  return lit + shade;
};

const far =
  hill(
    [
      [-8, 78],
      [50, 70],
      [120, 82],
      [200, 94],
      [290, 112],
      [380, 151],
    ],
    HEIGHT,
  ) +
  tree(92, 78, 34, 0.3) +
  tree(172, 91, 30, 0.4) +
  poplar(118, 82, 34) +
  poplar(128, 84, 40) +
  poplar(138, 86, 32) +
  poplar(244, 103, 25) +
  poplar(252, 105, 20);
const middle =
  hill(
    [
      [-8, 96],
      [36, 93],
      [100, 106],
      [180, 114],
      [270, 126],
      [384, 151],
    ],
    HEIGHT,
  ) +
  tree(28, 95, 74, 0.4) +
  tree(206, 118, 44, 0.3) +
  tree(296, 132, 26, -0.3);
const near = turf(
  [
    [-8, 124],
    [52, 112],
    [118, 128],
    [210, 138],
    [300, 145],
    [380, 151],
  ],
  HEIGHT,
  { tall: 9, step: 5, seed: "meadow" },
);
const burrow = arch({ x: 62, base: 146, width: 32, height: 24 });

const doorstep = turf(
  [
    [28, 151],
    [44, 146],
    [74, 145],
    [108, 151],
  ],
  HEIGHT,
  { tall: 5, step: 4, seed: "doorstep" },
);

/** Somebody is still here, and listens: theme.css has what these ears do. */
const EARS = { x: 218, y: 140 } as const;
const ears = [
  [-3, 0, -13],
  [3, 0, 9],
]
  .map(([x, y, turn]) => {
    const { lit, shade } = leaf({
      x,
      y,
      turn,
      length: 20,
      width: 5.6,
      belly: 0.56,
    });
    return lit + shade;
  })
  .join("");

/** What stands before them, over the same box. */
const Still = ({ children }: { children: ReactNode }) => (
  <Pivot x={0} y={0}>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>{children}</Paper>
  </Pivot>
);

export const Corner = () => (
  <SidebarCorner height={HEIGHT}>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={2}>
        <Sheet tone="land-far" d={far} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-middle" d={middle} />
      </Cast>
    </Paper>
    <Pivot {...EARS} className="easter-ears">
      <Paper viewBox="-10 -22 20 23">
        <Cast step={1}>
          <Sheet tone="hare-far" d={ears} />
        </Cast>
      </Paper>
    </Pivot>
    <Still>
      <Cast step={2}>
        <Sheet tone="land-near" d={near} />
      </Cast>
      <Sheet tone="burrow" edge={0} d={burrow} />
      <PaintedEgg
        tone="rose"
        pattern="cracks"
        x={58}
        y={139}
        height={18}
        turn={-14}
        step={1}
      />
      <Cast step={1}>
        <Sheet tone="land-near" d={doorstep} />
      </Cast>
    </Still>
  </SidebarCorner>
);
