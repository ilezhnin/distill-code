// The focal point, lower left: the lantern in its nest of grass, with painted
// eggs that somebody has hidden beside it, and primroses.
import {
  Cast,
  disc,
  Firelight,
  Fold,
  Glow,
  Hanging,
  Lamp,
  leaf,
  MarginPiece,
  Paper,
  Sheet,
  seededRandom,
} from "../../kit";
import { LANTERN, LanternHoles, LanternLight, LanternShell } from "./lantern";
import { PaintedEgg } from "./painted";
import {
  type Blade,
  Dew,
  type Drop,
  Primrose,
  Rosette,
  strand,
  Tuft,
  turf,
} from "./plants";

const [WIDTH, HEIGHT] = [350, 300];
const BOX = `0 0 ${WIDTH} ${HEIGHT}`;
const FLOOR = HEIGHT + 2;

/** What the holes of the lantern throw on the wall: its rows of dots and petals. */
const CAST = [
  { r: 104, count: 14, length: 25, width: 12 },
  { r: 142, count: 28, dot: 4.4 },
  { r: 160, count: 20, length: 21, width: 9 },
  { r: 194, count: 40, dot: 3.6 },
]
  .map(({ r, count, dot, length = 0, width = 0 }, ring) =>
    Array.from({ length: count }, (_, index) => {
      const turn = ((index + ring / 2) * 360) / count - 7;
      const angle = (turn * Math.PI) / 180;
      const [x, y] = [Math.sin(angle) * r, -Math.cos(angle) * r];
      if (dot) return disc(x, y, dot);
      const { lit, shade } = leaf({ x, y, turn, length, width, belly: 0.55 });
      return lit + shade;
    }).join(""),
  )
  .join("");

const random = seededRandom("easter-nest");
const between = (low: number, high: number) => low + random() * (high - low);

/** The nest is woven of strands. The lowest lies first, and no two next to each
 * other lean the same way. */
const BOWL = { x: 150, y: 217, half: 88, deep: 47 };
const STRAW = [
  "herb",
  "grass",
  "straw",
  "grass-far",
  "grass",
  "herb",
  "straw",
  "grass-far",
  "grass",
];
const COUNT = 25;
const weave = Array.from({ length: COUNT }, (_, index) => {
  const share = 1 - index / (COUNT - 1);
  const half = BOWL.half - 44 * share ** 1.7;
  const y = BOWL.y + BOWL.deep * share;
  const tilt = (index % 2 ? 1 : -1) * between(2, 13);
  return {
    tone: STRAW[index % STRAW.length],
    ...strand(
      [BOWL.x - half - between(0, 19), y - tilt],
      [BOWL.x + half + between(0, 19), y + tilt],
      9 + 7 * share + between(0, 6),
      between(5.4, 8.6),
    ),
  };
});
const back = [0, 1, 2, 3, 4].map((index) => ({
  tone: ["grass-far", "straw", "herb", "grass-far", "herb"][index],
  ...strand(
    [BOWL.x - 99 + index * 5, BOWL.y + 7 - index * 4],
    [BOWL.x + 100 - index * 6, BOWL.y - 4 + index * 4],
    -10 + index * 2,
    8,
  ),
}));

const Strands = ({ of }: { of: typeof weave }) =>
  of.map(({ tone, lit, shade }) => (
    <Cast key={lit} step={1}>
      <Fold tone={tone} edge={0.6} lit={lit} shade={shade} />
    </Cast>
  ));

const behind: readonly Blade[] = [
  [106, 262, -14, 190, 12, -16],
  [100, 262, -22, 158, 13, -34],
  [92, 262, -34, 146, 13, -20],
  [86, 262, -42, 118, 12, -40],
  [76, 262, -58, 100, 11, -22],
  [192, 262, 12, 184, 12, 17],
  [200, 262, 21, 150, 13, 36],
  [206, 262, 32, 150, 13, 18],
  [214, 262, 42, 116, 12, 40],
  [224, 262, 57, 98, 11, 24],
];
/** Lighter ones between them, nearer to the lamp. */
const inner: readonly Blade[] = [
  [96, 262, -26, 116, 11, -30],
  [84, 262, -48, 92, 10, -24],
  [204, 262, 26, 112, 11, 32],
  [216, 262, 50, 88, 10, 22],
];

/** Both run out flat to both sides: on Home nothing cuts them off. */
const far = turf(
  [
    [2, 301],
    [14, 258],
    [50, 234],
    [120, 236],
    [204, 240],
    [252, 254],
    [296, 278],
    [328, 293],
    [350, 301],
  ],
  FLOOR,
  { tall: 24, step: 7, seed: "far" },
);
const near = turf(
  [
    [-4, 301],
    [16, 279],
    [60, 264],
    [130, 270],
    [200, 268],
    [256, 275],
    [302, 291],
    [340, 301],
  ],
  FLOOR,
  { tall: 19, step: 6.5, seed: "near turf" },
);

const left: readonly Blade[] = [
  [-2, 0, -30, 62, 9, -40],
  [12, 0, 26, 54, 9, 44],
  [4, 0, -10, 78, 10, -22],
  [-8, 0, -54, 38, 8, -34],
  [16, 0, 46, 38, 8, 36],
  [8, 0, 8, 62, 9, 18],
];
const right: readonly Blade[] = [
  [0, 0, -18, 54, 9, -34],
  [6, 0, 10, 68, 10, 20],
  [14, 0, 34, 48, 9, 44],
  [-6, 0, -44, 36, 8, -36],
  [10, 0, 56, 32, 8, 30],
];
const middle: readonly Blade[] = [
  [0, 0, -24, 38, 8, -40],
  [8, 0, 26, 36, 8, 40],
  [4, 0, 2, 46, 9, 10],
];

/** The blades behind the lantern in two sheaves, one on each side. They are long, so a
 * small lean carries their tips far. */
const SHEAVES = [
  {
    x: 92,
    swing: 1.3,
    blades: behind.slice(0, 5),
    inner: inner.slice(0, 2),
    dew: [
      [behind[1], 0.62, 2.1],
      [behind[2], 0.97, 2.4],
      [behind[4], 0.7, 1.8],
    ],
  },
  {
    x: 206,
    swing: 1.5,
    blades: behind.slice(5),
    inner: inner.slice(2),
    dew: [
      [behind[6], 0.98, 2.4],
      [behind[7], 0.56, 1.9],
      [behind[9], 0.82, 2],
    ],
  },
] as const satisfies readonly {
  x: number;
  swing: number;
  blades: readonly Blade[];
  inner: readonly Blade[];
  dew: readonly Drop[];
}[];

/** Primroses over their leaves: `[x, y, r, turn, step]` from their root. */
const FLOWERS = [
  {
    x: 98,
    y: 290,
    swing: 4.5,
    sway: 3.4,
    of: [
      [-18, -13, 13, 10, 2],
      [19, -9, 12, -24, 2],
      [1, -28, 16, -6, 3],
    ],
  },
  {
    x: 231,
    y: 294,
    swing: 5,
    sway: 5,
    of: [
      [-8, -10, 10, 20, 2],
      [10, -14, 12.5, -12, 2],
    ],
  },
] as const;

/** A tuft that leans in a gust, around its foot, with the dew on it. */
const Moving = ({
  x,
  y,
  swing,
  blades,
  dew,
}: {
  x: number;
  y: number;
  swing: number;
  blades: readonly Blade[];
  dew: readonly Drop[];
}) => (
  <Hanging x={x} y={y} thread={0} swing={swing}>
    <Paper viewBox="-60 -84 130 90">
      <Tuft blades={blades} glow={[0, -1]} />
      <Dew drops={dew} />
    </Paper>
  </Hanging>
);

export function Nest() {
  return (
    <span className="easter-nest">
      <MarginPiece
        side="left"
        anchor="bottom-corner"
        width={WIDTH}
        height={HEIGHT}
        least={0.43}
      >
        <Lamp
          hues={[
            "var(--easter-core)",
            "var(--easter-apricot)",
            "var(--easter-rose)",
            "var(--easter-lilac)",
          ]}
          x={LANTERN.x}
          y={LANTERN.y}
          reach={430}
          pattern={CAST}
          edge
        />
        {SHEAVES.map(({ x, swing, blades, inner, dew }) => (
          <Hanging key={x} x={x} y={262} thread={0} swing={swing}>
            <Paper viewBox="-104 -196 208 200">
              <g transform={`translate(${-x} -262)`}>
                <Tuft tone="grass-far" step={2} blades={blades} />
                <Tuft tone="herb" step={2} glow={[1, 0]} blades={inner} />
                <Dew drops={dew} />
              </g>
            </Paper>
          </Hanging>
        ))}
        <Paper grain viewBox={BOX}>
          <Cast step={2}>
            <Sheet tone="mound-far" lamp={[LANTERN.x, 220, 200]} d={far} />
          </Cast>
          <Strands of={back} />
          <LanternShell />
        </Paper>
        <Paper viewBox={BOX}>
          <LanternHoles />
        </Paper>
        <Firelight flame="lantern">
          <Paper viewBox="60 50 180 200">
            <LanternLight />
          </Paper>
          <Glow
            color="var(--easter-core)"
            x={(LANTERN.x / WIDTH) * 100}
            y={((LANTERN.y + 8) / HEIGHT) * 100}
            size={230}
            strength={0.55}
          />
        </Firelight>
        <Paper grain viewBox={BOX}>
          <PaintedEgg
            tone="sky"
            pattern="garland"
            x={44}
            y={246}
            height={58}
            turn={-19}
            glow={[1, 0]}
          />
          <PaintedEgg
            tone="rose"
            pattern="cracks"
            x={262}
            y={244}
            height={66}
            turn={17}
            step={3}
            glow={[-1, 0]}
          />
          <Strands of={weave} />
          <Cast step={2}>
            <Sheet tone="mound" lamp={[LANTERN.x, 250, 200]} d={near} />
          </Cast>
          <PaintedEgg
            tone="violet"
            pattern="daisies"
            x={308}
            y={279}
            height={34}
            turn={26}
            glow={[-1, 0]}
          />
        </Paper>
        <Firelight flame="lantern">
          <Glow
            color="var(--easter-core)"
            x={(LANTERN.x / WIDTH) * 100}
            y={91}
            size={[280, 60]}
            strength={0.85}
          />
        </Firelight>
        <Moving
          x={26}
          y={298}
          swing={2.6}
          blades={left}
          dew={[
            [left[2], 0.93, 2.6],
            [left[1], 0.7, 2.2],
            [left[0], 0.86, 2],
          ]}
        />
        <Moving
          x={276}
          y={298}
          swing={3}
          blades={right}
          dew={[
            [right[1], 0.6, 2.2],
            [right[2], 0.97, 2.6],
          ]}
        />
        <Moving
          x={176}
          y={298}
          swing={3.4}
          blades={middle}
          dew={[
            [middle[1], 0.94, 2.4],
            [middle[0], 0.66, 1.9],
          ]}
        />
        <Paper grain viewBox={BOX}>
          <Rosette
            x={98}
            y={290}
            leaves={[
              [-84, 38],
              [82, 36],
              [-56, 34],
              [56, 33],
              [-16, 28],
            ]}
          />
          <Rosette
            x={232}
            y={294}
            leaves={[
              [-78, 26],
              [80, 25],
              [-36, 23],
              [42, 22],
            ]}
          />
        </Paper>
        {FLOWERS.map(({ x, y, swing, sway, of }) => (
          <Hanging key={x} x={x} y={y} thread={0} swing={swing} sway={sway}>
            <Paper viewBox="-38 -50 78 56">
              {of.map(([dx, dy, r, turn, step]) => (
                <Primrose
                  key={dx}
                  x={dx}
                  y={dy}
                  r={r}
                  turn={turn}
                  step={step}
                />
              ))}
            </Paper>
          </Hanging>
        ))}
      </MarginPiece>
    </span>
  );
}
