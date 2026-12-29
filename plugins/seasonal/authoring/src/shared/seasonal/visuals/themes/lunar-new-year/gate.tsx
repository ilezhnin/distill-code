// The answer in the lower left corner: a garden wall whose tiled ridge runs like a
// wave, a moon gate in it, and the plum tree that grows behind.
import {
  at,
  Cast,
  cloud,
  curve,
  cut,
  disc,
  Firelight,
  Fold,
  frame,
  Glow,
  Hanging,
  hill,
  Line,
  MarginPiece,
  Paper,
  type Place,
  type Point,
  polygon,
  Sheet,
  strip,
  trace,
} from "../../kit";
import { Blossoms, Buds, CandleLantern } from "./pieces";
import { box, type Limb, plum, roof } from "./shapes";
import { type BloomAt, type BudAt, plant, Twig } from "./twigs";

const [WIDTH, HEIGHT] = [318, 232];
const GATE = { x: 146, y: 148, r: 55 };

/** A window of slanting bars in the low part of the wall. */
const PANE = { x: 38, y: 177, r: 17 };
const octagon = (r: number) =>
  polygon(
    Array.from({ length: 8 }, (_, index): Point => {
      const angle = ((index + 0.5) * Math.PI) / 4;
      return [PANE.x + Math.cos(angle) * r, PANE.y + Math.sin(angle) * r];
    }),
  );
const bars = [-12, -6, 0, 6, 12]
  .flatMap((off) => {
    const half = Math.sqrt(PANE.r ** 2 - off ** 2) * 0.96;
    const q = Math.SQRT1_2;
    return [1, -1].map((side) => {
      const p = (reach: number) =>
        at(PANE.x + (off + reach) * q, PANE.y + (reach - off) * q * side);
      return `M${p(-half)}L${p(half)}`;
    });
  })
  .join("");

/** How the ridge of the wall runs, and the end where it curls up, as all roofs do. */
const RIDGE: readonly Point[] = [
  [14, 142],
  [44, 141],
  [70, 118],
  [96, 84],
  [122, 66],
  [146, 61],
  [170, 66],
  [194, 84],
  [220, 116],
  [246, 137],
  [268, 142],
  [286, 138],
  [299, 127],
  [303, 114],
  [297, 106],
  [290, 110],
];
const TILE = 7;
/** The tiles reach from one corner post to the other. */
const EAVES = [-1, 278] as const;
/** The wall goes on behind the panel's edge, or it stands `free` with two ends. */
function garden(free: boolean) {
  const line: readonly Point[] = free
    ? [[-9, 110], [-16, 106], [-22, 114], [-18, 127], [-5, 138], ...RIDGE]
    : [[-10, 132], ...RIDGE];
  const way = trace(line, 0.5);
  /** Thinner where it curls, and it keeps its strength at the root of the curl. */
  const slender = (wide: number) => (share: number) => {
    const end = Math.min(1 - share, free ? share : 1) / 0.13;
    return end < 1 ? wide * (0.3 + 0.7 * end ** 0.6) : wide;
  };
  return {
    /** Round tile ends in a row, square to the ridge. The curl has none: it would look
     * like an arm with suckers. */
    tiles: way
      .filter(
        ({ x }, index) =>
          index % (TILE * 2) === 6 && x > EAVES[0] && x < EAVES[1],
      )
      .map(({ x, y, turn }) => disc(...frame(x, y, turn)(0, 4.7), 2.75))
      .join(""),
    /** Gold on the tips of the curls. */
    caps: disc(290, 110, 2.7) + (free ? disc(-9, 110, 2.7) : ""),
    crown: strip(trace(line, 5), slender(7.6)),
    /** The round tiles that cover the seam on top. */
    cover: strip(
      trace(line, 5).map(({ x, y, turn }, index, all): Place => {
        const [upX, upY] = frame(
          x,
          y,
          turn,
        )(0, -slender(3)(index / (all.length - 1)));
        return { x: upX, y: upY, turn };
      }),
      slender(3.4),
    ),
    // The wall ends before the curl.
    wall: cut(
      `${curve(free ? [[-6, 137], ...RIDGE.slice(0, 12)] : line.slice(0, 13))}L${at(286, 226)}L${at(free ? -6 : -10, 226)}Z`,
      disc(GATE.x, GATE.y, GATE.r),
      octagon(PANE.r),
    ),
    /** It ends in a post. */
    piers: box(276, 140, 13, 88) + (free ? box(-9, 140, 13, 88) : ""),
    ground: hill(
      [
        ...(free
          ? ([
              [-34, 234],
              [-10, 222],
              [14, 215],
            ] as const)
          : ([[-10, 212]] as const)),
        [40, 215],
        [96, 219],
        [150, 220],
        [206, 218.5],
        [256, 217.5],
        [290, 221],
        [318, 233],
      ],
      HEIGHT + 2,
    ),
  };
}
const inPanel = garden(false);
const onHome = garden(true);
/** On Home the garden slopes down to the last hill of the town. Left of -34 the kit cuts
 * the strip off at the foot of a long sidebar, so there it stays lower than that. */
const SLOPE = hill(
  [
    [-186, 234],
    [-132, 231.5],
    [-82, 229],
    [-34, 226.5],
    [-6, 219.5],
    [70, 218],
  ],
  HEIGHT + 2,
);

const ring = cut(
  disc(GATE.x, GATE.y, GATE.r + 7),
  disc(GATE.x, GATE.y, GATE.r),
);

const TREE: readonly Limb[] = [
  {
    thick: 12,
    thin: 2,
    line: [
      [212, 216],
      [198, 186],
      [180, 160],
      [181, 134],
      [194, 104],
      [205, 78],
      [222, 58],
      [225, 40],
      [240, 20],
      [244, 10],
    ],
  },
  {
    thick: 5,
    thin: 1.2,
    line: [
      [181, 162],
      [162, 150],
      [146, 135],
      [124, 131],
      [106, 119],
    ],
  },
  {
    thick: 4,
    thin: 1.1,
    line: [
      [181, 136],
      [168, 119],
      [150, 113],
      [139, 102],
    ],
  },
  {
    thick: 5,
    thin: 1.2,
    line: [
      [208, 74],
      [197, 52],
      [178, 46],
      [163, 30],
      [148, 27],
    ],
  },
  {
    thick: 4.4,
    thin: 1.1,
    line: [
      [221, 60],
      [245, 51],
      [263, 58],
      [285, 51],
    ],
  },
  {
    thick: 3,
    thin: 1,
    line: [
      [246, 51],
      [258, 35],
      [276, 28],
    ],
  },
  {
    thick: 3,
    thin: 1,
    line: [
      [180, 47],
      [176, 60],
      [164, 68],
    ],
  },
];
/** `[limb, share of its length, ...]`. They crowd at the knots and leave the shoots
 * between them bare. */
const BLOSSOMS: readonly BloomAt[] = [
  [1, 0.46, 6, 10, 0],
  [1, 0.56, 4.6, 34, 1],
  [1, 0.93, 6.5, 0, 0],
  [2, 0.88, 7, -8, 0],
  [2, 0.7, 4.4, 20, 1],
  [3, 0.93, 6, 0, 0],
  [3, 0.66, 5.4, 40, 1],
  [3, 0.58, 9, 16, 0],
  [6, 0.62, 5, 14, 0],
  [3, 0.24, 5.6, 30, 0],
  [5, 0.9, 5.4, 0, 0],
  [5, 0.5, 5, 24, 1],
  [4, 0.9, 7, 10, 0],
  [4, 0.78, 4.6, -20, 1],
  [4, 0.24, 6.2, 46, 1],
  [4, 0.36, 10, 6, 0],
  [0, 0.955, 6.4, 0, 0],
  [0, 0.84, 5.6, 28, 1],
  [0, 0.79, 9.5, 4, 0],
];
const BUDS: readonly BudAt[] = [
  [0, 1, 1.9],
  [0, 0.9, 1.7],
  [1, 1, 1.7],
  [1, 0.76, 1.6],
  [2, 1, 1.6],
  [2, 0.42, 1.6],
  [3, 1, 1.8],
  [3, 0.8, 1.8],
  [3, 0.4, 1.7],
  [4, 1, 1.8],
  [4, 0.6, 1.8],
  [5, 1, 1.7],
  [5, 0.72, 1.6],
  [6, 1, 1.7],
];
/** The two crowns that look over the wall nod. The shoots in the gate stay still, for a
 * lantern hangs from one of them. */
const PLUM = plant(TREE, BLOSSOMS, BUDS, [
  [3, 6],
  [4, 5],
]);
const NODS = [
  { swing: -2, sway: -1.8 },
  { swing: -2.4, sway: -1.9 },
] as const;

/** The kumquat tree that stands at every door this evening. */
const KUMQUAT = { x: 247, base: 220 };
const crowns = [
  cloud({
    x: KUMQUAT.x,
    y: KUMQUAT.base - 36,
    width: 45,
    height: 34,
    bumps: 9,
    seed: "low",
  }),
  cloud({
    x: KUMQUAT.x - 1,
    y: KUMQUAT.base - 48,
    width: 33,
    height: 28,
    bumps: 8,
    seed: "high",
  }),
];
const fruits = [
  [-14, 33, 2.9],
  [-5, 27, 2.8],
  [6, 31, 3.1],
  [15, 38, 2.8],
  [-10, 43, 3],
  [2, 41, 2.7],
  [10, 49, 2.9],
  [-4, 54, 2.8],
  [4, 61, 2.4],
] as const;

/** A hall far behind the garden, with its lights on. */
const HALL = 117;
const hallPanes = [-10.4, -2.2, 6]
  .map((dx) => box(HALL + dx, 185, 4.6, 7))
  .join("");

/** The stalk leaves the pot so far above the ground. The tree nods around that place. */
const STALK = 13.6;
const Kumquat = () => (
  <Paper grain viewBox="-28 -62 56 64">
    <g transform={`translate(${-KUMQUAT.x} ${STALK - KUMQUAT.base})`}>
      <Cast step={2}>
        <Sheet
          tone="bark"
          d={box(KUMQUAT.x - 1.4, KUMQUAT.base - 26, 2.8, 14)}
        />
        {crowns.map((d) => (
          <Cast key={d} step={1}>
            <Sheet tone="leaf" d={d} />
          </Cast>
        ))}
        <Cast step={1}>
          {fruits.map(([dx, up, r]) => (
            <Sheet
              key={dx}
              tone="fruit"
              edge={0.4}
              d={disc(KUMQUAT.x + dx, KUMQUAT.base - up, r)}
            />
          ))}
        </Cast>
      </Cast>
    </g>
  </Paper>
);

/** Where the evening behind the wall is brightest. */
const [SKY_X, SKY_Y] = [124, 180];

/** Up to the gate. The light of the garden falls over them. */
const STEPS = [
  polygon(
    [
      [114, 206],
      [178, 206],
      [181, 213],
      [111, 213],
    ],
    1,
  ),
  polygon(
    [
      [104, 212.6],
      [188, 212.6],
      [192, 221],
      [100, 221],
    ],
    1,
  ),
];

/** Petals on the ground: `[x, y, turn]`. */
const FALLEN = [
  [78, 224, 70],
  [92, 228, 200],
  [206, 224, 110],
  [219, 228, 300],
  [30, 222, 40],
] as const;

/** The one small light, in the tree. */
const LIGHT = { x: 149.9, y: 139 };

/** Lower left. The gate is a whole circle, and the crown breaks the outline. */
export function Gate({ free }: { readonly free: boolean }) {
  const { wall, piers, tiles, crown, cover, caps, ground } = free
    ? onHome
    : inPanel;
  const left = free ? 34 : 0;
  const width = left + WIDTH;
  const sheet = `${-left} 0 ${width} ${HEIGHT}`;
  return (
    <MarginPiece
      side="left"
      anchor="bottom-corner"
      width={width}
      height={HEIGHT}
      least={0.43}
    >
      {/* Without grain, which would cut it off so far beside the box. */}
      {free && (
        <Paper viewBox={sheet}>
          <Cast step={2}>
            <Sheet tone="ground" d={SLOPE} />
          </Cast>
        </Paper>
      )}
      {PLUM.loose.map((crown, index) => (
        <Twig key={crown.box} of={crown} from={[left, 0]} {...NODS[index]} />
      ))}
      <Paper grain viewBox={sheet}>
        <Sheet
          tone="sky"
          edge={0}
          lamp={[SKY_X, SKY_Y, 104]}
          d={disc(GATE.x, GATE.y, GATE.r + 3)}
        />
        <Sheet
          tone="sky"
          edge={0}
          lamp={[PANE.x + 10, PANE.y + 8, 44]}
          d={octagon(PANE.r + 1)}
        />
        <Sheet
          tone="dusk"
          edge={0}
          lamp={[SKY_X, SKY_Y, 58]}
          d={disc(GATE.x, GATE.y, GATE.r + 3)}
        />
        <Cast step={2}>
          <Sheet
            tone="far"
            d={
              roof({ x: HALL, y: 181, width: 46, height: 10 }) +
              box(HALL - 14, 181, 28, 18) +
              roof({ x: HALL, y: 169, width: 30, height: 10 }) +
              box(HALL - 7.6, 168, 15.2, 8)
            }
          />
          <Sheet tone="unlit" edge={0} d={hallPanes} />
        </Cast>
        <Cast step={2}>
          <Sheet
            tone="garden"
            d={hill(
              [
                [84, 197],
                [112, 192],
                [146, 196],
                [176, 189],
                [208, 194],
              ],
              212,
            )}
          />
        </Cast>
        <Cast step={2}>
          <Sheet tone="bark" d={PLUM.still.wood} />
        </Cast>
        <Buds at={PLUM.still.buds} />
        <Blossoms at={PLUM.still.blossoms} />
      </Paper>
      <Firelight room="pavilion">
        <Paper viewBox={`${left + HALL - 12} 183 24 11`}>
          <g transform={`translate(${left} 0)`}>
            <Sheet tone="flame" edge={0} d={hallPanes} />
          </g>
        </Paper>
      </Firelight>
      <Firelight flame="gate">
        <Glow
          color="var(--lunar-core)"
          x={((left + LIGHT.x) / width) * 100}
          y={((LIGHT.y + 18) / HEIGHT) * 100}
          size={86}
          strength={0.8}
        />
      </Firelight>
      <Hanging x={left + LIGHT.x} y={LIGHT.y} thread={8} swing={3.4} sway={3.6}>
        <CandleLantern width={19} height={15} gores={5} candle="gate" />
      </Hanging>
      <Paper grain viewBox={sheet}>
        <Cast step={3}>
          <Sheet tone="wall" d={wall} />
        </Cast>
        <Line tone="ring" width={1.5} d={bars} />
        <Cast step={1}>
          <Sheet tone="ring" d={cut(octagon(PANE.r + 3.4), octagon(PANE.r))} />
          <Sheet tone="ring" d={ring} />
        </Cast>
        <Sheet
          tone="kiss"
          edge={0}
          lamp={[SKY_X, SKY_Y, 96]}
          d={cut(
            disc(GATE.x, GATE.y, GATE.r + 1.3),
            disc(GATE.x, GATE.y, GATE.r),
          )}
        />
        <Cast step={2}>
          <Sheet tone="ring" d={piers} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="tile" edge={0.5} d={tiles} />
          <Sheet tone="tile" d={crown} />
          <Cast step={1}>
            <Sheet tone="ridge" d={cover} />
            <Sheet tone="gold" d={caps} />
          </Cast>
        </Cast>
        <Cast step={2}>
          {STEPS.map((d) => (
            <Sheet key={d} tone="ring" d={d} />
          ))}
        </Cast>
        <Cast step={2}>
          <Sheet tone="ground" d={ground} />
        </Cast>
        <Sheet
          tone="spill"
          edge={0}
          lamp={[SKY_X + 12, 211, 82]}
          d={STEPS.join("") + ground}
        />
      </Paper>
      <Hanging
        x={left + KUMQUAT.x}
        y={KUMQUAT.base - STALK}
        thread={0}
        swing={-1.5}
        sway={-2.2}
      >
        <Kumquat />
      </Hanging>
      <Paper grain viewBox={sheet}>
        <Cast step={2}>
          <Sheet
            tone="skin"
            d={polygon(
              [
                [KUMQUAT.x - 12, KUMQUAT.base - 13],
                [KUMQUAT.x + 12, KUMQUAT.base - 13],
                [KUMQUAT.x + 8.6, KUMQUAT.base + 3],
                [KUMQUAT.x - 8.6, KUMQUAT.base + 3],
              ],
              1.6,
            )}
          />
          <Sheet
            tone="gold"
            d={box(KUMQUAT.x - 13, KUMQUAT.base - 16, 26, 4.4)}
          />
        </Cast>
        {FALLEN.map(([x, y, turn]) => (
          <Cast key={x} step={1}>
            <Fold
              tone="plum"
              edge={0.3}
              {...plum({ x, y, r: 5, turn, petals: 1, wide: 0.42 })}
            />
          </Cast>
        ))}
      </Paper>
    </MarginPiece>
  );
}
