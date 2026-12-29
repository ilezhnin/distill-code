// The lamp of the picture: three round lanterns on a plum bough. One of them is lit,
// and its light finds the edges of everything around it.
import {
  Cast,
  Hanging,
  Lamp,
  Line,
  MarginPiece,
  Paper,
  Sheet,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Blossoms, Buds, CandleLantern, Lantern, Tassel, tie } from "./pieces";
import { grow, type Limb } from "./shapes";
import { type BloomAt, type BudAt, plant, Twig } from "./twigs";

const HUES = [
  "var(--lunar-core)",
  "var(--lunar-vermilion)",
  "var(--lunar-wine)",
  "var(--lunar-plum)",
  "var(--lunar-dusk)",
] as const;

const [WIDTH, HEIGHT] = [430, 300];
/** The bough goes on for so many px above the panel's edge, which cuts it. On Home it
 * comes in from the window's side, see theme.css. */
const ABOVE = 60;
const LAMP = { x: 150, y: 64, thread: 32 };

/** Old wood that turns at every knot, and the straight shoots of last year. */
const WOOD: readonly Limb[] = [
  {
    thick: 16.5,
    thin: 2.6,
    line: [
      [446, -76],
      [424, -36],
      [412, -16],
      [388, 5],
      [379, 11],
      [345, 17],
      [335, 21],
      [301, 44],
      [291, 48],
      [250, 51],
      [240, 49],
      [210, 44],
      [199, 46],
      [170, 62],
      [160, 64],
      [128, 60],
      [118, 62],
      [95, 75],
      [84, 77],
      [56, 74],
      [34, 83],
      [16, 85],
    ],
  },
  {
    thick: 5.4,
    thin: 1.3,
    line: [
      [300, 42],
      [281, 31],
      [273, 14],
      [262, -8],
    ],
  },
  {
    thick: 4.8,
    thin: 1.2,
    line: [
      [207, 46],
      [189, 33],
      [183, 15],
      [174, 3],
    ],
  },
  {
    thick: 3.4,
    thin: 1.1,
    line: [
      [190, 34],
      [171, 26],
      [152, 29],
      [141, 25],
    ],
  },
  {
    thick: 4.6,
    thin: 1.2,
    line: [
      [122, 62],
      [102, 47],
      [97, 29],
      [87, 15],
    ],
  },
  {
    thick: 3.2,
    thin: 1.1,
    line: [
      [102, 48],
      [84, 41],
      [66, 46],
      [54, 43],
    ],
  },
  {
    thick: 3,
    thin: 1.1,
    line: [
      [66, 76],
      [48, 67],
      [30, 65],
      [19, 57],
    ],
  },
  {
    thick: 4.8,
    thin: 1.2,
    line: [
      [338.4, 20.2],
      [348, 42],
      [344, 66],
      [353, 88],
      [351, 99],
    ],
  },
  {
    thick: 3,
    thin: 1.1,
    line: [
      [347, 48],
      [330, 64],
      [323, 82],
      [312, 91],
    ],
  },
  {
    thick: 3,
    thin: 1.1,
    line: [
      [366, 14],
      [357, 3],
      [354, -10],
    ],
  },
];
const BLOSSOMS: readonly BloomAt[] = [
  [2, 0.74, 6.5, 0, 1],
  [3, 0.72, 5, 30, 0],
  [2, 0.32, 11, 14, 0],
  [4, 0.72, 5.5, 12, 1],
  [5, 0.62, 5, 24, 0],
  [5, 0.3, 7.5, 24, 1],
  [4, 0.34, 10, -20, 0],
  [6, 0.7, 5, 10, 1],
  [0, 0.97, 7.5, 40, 0],
  [1, 0.62, 6, 4, 0],
  [1, 0.3, 9, -10, 1],
  [0, 0.409, 11.5, 22, 0],
  [8, 0.62, 5.5, -14, 0],
  [7, 0.56, 9.5, 0, 0],
  [7, 0.8, 6, 26, 1],
  [0, 0.25, 9, 30, 0],
];
/** Over the knots of the threads. */
const KNOTS = grow(WOOD).places<[r: number, turn: number, deep: number]>([
  [0, 0.716, 8, 32, 1],
  [0, 0.75, 12.5, -6, 0],
  [0, 0.519, 6, 0, 1],
  [0, 0.488, 10, 18, 0],
  [0, 0.905, 8.5, -12, 0],
]);
/** One on each tip, and some that sit on the wood. */
const BUDS: readonly BudAt[] = [
  [0, 1, 2.6],
  [1, 0.86, 2.2],
  [2, 1, 2.5],
  [3, 1, 2.2],
  [4, 1, 2.4],
  [5, 1, 2.2],
  [6, 1, 2.3],
  [7, 1, 2.5],
  [8, 1, 2.3],
  [0, 0.814, 2.6],
  [0, 0.606, 2.6],
  [0, 0.345, 3],
  [4, 0.88, 1.8],
  [2, 0.9, 1.8],
  [8, 0.84, 1.9],
];

/** The old wood stands still. Its shoots nod, those that point up as well as the one that
 * hangs beside the right lantern. */
const TREE = plant(WOOD, BLOSSOMS, BUDS, [[1], [2, 3], [4, 5], [6], [7, 8]]);
const NODS = [
  { swing: -1.7, sway: -2 },
  { swing: -2.2, sway: -1.9 },
  { swing: -2.2, sway: -2 },
  { swing: -2, sway: -2.55 },
  { swing: 2.5, sway: 1.5 },
] as const;

const sheet = `0 ${-ABOVE} ${WIDTH} ${HEIGHT + ABOVE}`;

/** Upper right. In the chat it hangs beside the text, so that a toast never covers the
 * lamp. On Home the picture fades out under the top bar, and the light ends before. */
export function Canopy({
  placement,
}: Pick<SeasonalAtmosphereProps, "placement">) {
  return (
    <MarginPiece
      side="right"
      anchor="top-corner"
      width={WIDTH}
      height={HEIGHT + ABOVE}
      least={0.35}
    >
      <Lamp
        hues={HUES}
        x={LAMP.x}
        y={ABOVE + LAMP.y + LAMP.thread + 62}
        reach={placement === "shell" ? 340 : 430}
      />
      {TREE.loose.map((shoot, index) => (
        <Twig
          key={shoot.box}
          of={shoot}
          from={[0, ABOVE]}
          {...NODS[index]}
          shaded
        />
      ))}
      <Paper grain viewBox={sheet}>
        <Cast step={3} glow={[0, 1]}>
          <Sheet tone="bark" d={TREE.still.wood} />
          <Sheet tone="bark-under" edge={0} d={TREE.still.under} />
        </Cast>
        <Buds at={TREE.still.buds} />
        <Blossoms at={TREE.still.blossoms} />
      </Paper>
      <Hanging x={263} y={ABOVE + 51} thread={21} swing={2.6}>
        <Lantern width={84} height={67} glow={[-1, 1]} />
        <Hanging x={0} y={tie(67)} thread={5} swing={6} tone="gold">
          <Tassel size={38} glow={[-1, 0]} />
        </Hanging>
      </Hanging>
      <Hanging x={LAMP.x} y={ABOVE + LAMP.y} thread={LAMP.thread} swing={2.2}>
        <CandleLantern width={118} height={94} candle="bough" flame />
        <Hanging x={0} y={tie(94)} thread={7} swing={6} tone="gold">
          <Tassel size={52} />
        </Hanging>
      </Hanging>
      <Hanging x={56} y={ABOVE + 75} thread={16} swing={3}>
        <Lantern width={58} height={46} gores={7} glow={[1, 0]} />
        <Hanging x={0} y={tie(46)} thread={4} swing={7} tone="gold">
          <Tassel size={27} glow={[1, 0]} />
        </Hanging>
      </Hanging>
      <Paper viewBox={sheet}>
        <Blossoms at={KNOTS} />
      </Paper>
    </MarginPiece>
  );
}

/** One lantern for the strip that is too narrow for the bough. theme.css takes it away
 * as soon as there is room. Its thread is long, so that the lantern shows under a
 * first toast. */
export function Single() {
  return (
    <span className="lunar-single">
      <MarginPiece
        side="right"
        anchor="top"
        width={52}
        height={215}
        least={0.7}
      >
        <Lamp hues={HUES} x={12} y={138} reach={190} />
        <Hanging x={12} thread={112} swing={1.6}>
          <CandleLantern width={40} height={32} gores={7} candle="single" />
          {/* A sprig tied into the thread. */}
          <Paper viewBox="-12 -24 24 24">
            <Line tone="bark" width={1.2} d="M-6.6 -14.6Q-3 -8 5.8 -5.4" />
            <Buds
              at={[
                [-6.6, -14.6, 1.7],
                [5.8, -5.4, 1.5],
              ]}
            />
            <Blossoms
              at={[
                [3.4, -14, 4.2, 20, 1],
                [-1.4, -8.6, 6.4, -8, 0],
              ]}
            />
          </Paper>
          <Hanging x={0} y={tie(32)} thread={3} swing={5} tone="gold">
            <Tassel size={21} />
          </Hanging>
        </Hanging>
      </MarginPiece>
    </span>
  );
}
