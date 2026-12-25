// The answer in the lower right: a garden pond with a small arched bridge. The moon
// lies in the water, and the fallen petals gather at the bank.
import { useId } from "react";
import {
  at,
  Cast,
  clockwise,
  curve,
  disc,
  Firelight,
  Flame,
  Fold,
  Glow,
  grass,
  Hanging,
  hill,
  Line,
  MarginPiece,
  Paper,
  Pivot,
  type Point,
  polygon,
  Sheet,
  stone,
} from "../../kit";
import { bridge, mirrored } from "./bridge";
import { crown, lying, mist } from "./cuts";
import { Bloom, WeepingTwigs, Weeper } from "./flowers";
import { Warmth } from "./light";

const [WIDTH, HEIGHT] = [310, 224];
const SHEET = `0 0 ${WIDTH} ${HEIGHT}`;
/** Where the far bank meets the water. */
const LEVEL = 158;
const FLOOR = HEIGHT + 4;

const BRIDGE = bridge({ from: 50, to: 218, base: LEVEL, rise: 42, rail: 17 });

/** The shore on the left, where the bridge begins. The land runs out flat beyond the
 * piece. */
const LEFT_BANK = hill(
  [
    [-46, FLOOR],
    [-24, 220],
    [-2, 212],
    [12, 196],
    [22, 177],
    [36, 163],
    [54, LEVEL - 1],
    [76, LEVEL - 1],
    [112, LEVEL - 2],
  ],
  FLOOR,
);

/** The water lies over the land and has a shore of its own. It gives way to the small
 * headland that the bridge ends on. */
const WATER = clockwise(
  `${curve([
    [58, FLOOR],
    [40, 206],
    [38, 190],
    [50, 176],
    [68, 166],
    [92, 160],
    [140, LEVEL - 3],
    [184, LEVEL - 3],
    [203, LEVEL + 5],
    [228, LEVEL + 7],
    [250, LEVEL - 1],
    [276, LEVEL - 6],
    [WIDTH + 4, LEVEL - 6],
  ])}L${at(WIDTH + 4, FLOOR)}Z`,
);

const FAR_BANK = hill(
  [
    [104, LEVEL],
    [128, 150],
    [156, 147],
    [196, 149],
    [240, 145],
    [280, 143],
    [WIDTH + 4, 141],
  ],
  LEVEL + 12,
);

const NEAR_BANK = hill(
  [
    [16, FLOOR],
    [40, 213],
    [74, 210],
    [112, 214],
    [152, 216],
    [188, 210],
    [218, 197],
    [246, 185],
    [276, 177],
    [WIDTH + 4, 172],
  ],
  FLOOR,
);

/** The grove across the water, and the garden's own tree. */
const GROVE = [
  { x: 142, base: 151, width: 44, height: 34, seed: "grove-1" },
  { x: 190, base: 150, width: 58, height: 48, seed: "grove-2" },
].map((tree) => ({ seed: tree.seed, ...crown(tree) }));
const TREE = { x: 246, base: 150, width: 98, height: 100, seed: "tree" };

const MIST = mist([
  [2, 88, 122, 6.4],
  [30, 126, 128, 6.4],
  [210, 306, 139, 4],
]);

/** A stroke of light on the water: thin at both ends. */
const lens = (x: number, y: number, half: number, thick: number) =>
  `M${at(x - half, y)}Q${at(x, y - thick)} ${at(x + half, y)}Q${at(x, y + thick)} ${at(x - half, y)}Z`;

/** Where the moon in the water begins. The nearer to us, the wider it runs. */
const MOON = { x: 134, y: 158 };
/** `[down, across, half width, half height]`, every second one in the other drawing:
 * the water moves them against each other. */
const GLIMMER = (
  [
    [163, 1, 9, 1.1],
    [165.8, -2, 12, 1.3],
    [169, 3, 11, 1.4],
    [172.6, -3, 16, 1.7],
    [172.4, 20, 4, 0.8],
    [176.8, 4, 14, 1.8],
    [181, -4, 19, 2],
    [180.6, 24, 5, 0.9],
    [186, 3, 17, 2.1],
    [186.4, -23, 5, 0.9],
    [191.2, -2, 21, 2.3],
    [196.6, 6, 18, 2.2],
    [197, -22, 6, 1],
    [202, -3, 22, 2.2],
    [207.4, 4, 16, 1.8],
  ] as const
).reduce(
  (sheets, [y, dx, half, thick], index) => {
    sheets[index % 2] += lens(dx, y - MOON.y, half, thick);
    return sheets;
  },
  ["", ""],
);

/** The middle of the open water. */
const WATERS = { x: 160, y: 176 };
const RIPPLES = (
  [
    [98, 168, 17],
    [186, 163, 22],
    [238, 162, 18],
    [78, 184, 15],
    [186, 178, 19],
    [66, 198, 12],
    [222, 172, 13],
    [284, 159, 14],
  ] as const
)
  .map(([x, y, half]) => lens(x - WATERS.x, y - WATERS.y, half, 0.8))
  .join("");

const bankAt = (x: number) =>
  x < 186 ? 212 : 212 - ((x - 186) / (WIDTH - 186)) ** 0.8 * 38;
const RAFT = lying("raft", 74, [3, 5.8], (random) => {
  const x = 104 + random() * 200;
  return [x, bankAt(x) - 1.5 - random() ** 2.2 * 20];
});
const LOOSE = lying("loose", 14, [3, 5.6], (random) => [
  60 + random() * 200,
  168 + random() * 32,
]);
const FALLEN = lying("fallen", 26, [3, 5.6], (random) => {
  const x = 190 + random() * 116;
  return [x, bankAt(x) + 5 + random() * 32];
});

/** Two petals that the water carries slowly below the bridge. */
const AFLOAT = [
  { x: 214, y: 173 },
  { x: 176, y: 189 },
].map((place) => ({
  ...place,
  petal: lying(`afloat${place.x}`, 1, [6, 6], () => [0, 0]),
}));

/** Reeds that stand on their own foot: the wind bends them over the water. */
const REEDS = [
  {
    x: 17,
    y: 194,
    swing: -6.4,
    box: "-14 -27 28 29",
    d: grass({
      x: 0,
      base: 0,
      width: 20,
      height: 25,
      blades: 5,
      thick: 1.8,
      lean: 0.3,
      seed: "left",
    }),
  },
  {
    x: 222,
    y: 203,
    swing: -4.4,
    box: "-22 -37 42 39",
    d: grass({
      x: 0,
      base: 0,
      width: 30,
      height: 35,
      blades: 7,
      thick: 2,
      lean: -0.3,
      seed: "r1",
    }),
  },
] as const;

const LANTERN = { x: 283, base: 192, size: 58 } as const;

/** A garden lantern of stone. Its foot stands at (x, base). Its window is the dark
 * paper behind the flame. */
function StoneLantern({
  x,
  base,
  size,
}: {
  x: number;
  base: number;
  size: number;
}) {
  const cutOut = (round: number, ...points: Point[]) =>
    polygon(
      points.map(([dx, up]): Point => [x + dx * size, base - up * size]),
      round,
    );
  return (
    <Cast step={3} glow={[-1, 0]}>
      <Sheet
        tone="stone"
        d={
          cutOut(0.6, [-0.2, 0], [-0.13, 0.1], [0.13, 0.1], [0.2, 0]) +
          cutOut(0, [-0.075, 0.08], [-0.06, 0.4], [0.06, 0.4], [0.075, 0.08])
        }
      />
      <Sheet
        tone="stone"
        d={
          cutOut(0.6, [-0.2, 0.46], [-0.13, 0.38], [0.13, 0.38], [0.2, 0.46]) +
          cutOut(0, [-0.14, 0.45], [-0.13, 0.68], [0.13, 0.68], [0.14, 0.45])
        }
      />
      <Sheet
        tone="amber"
        edge={0}
        d={cutOut(
          0.8,
          [-0.078, 0.49],
          [-0.078, 0.645],
          [0.078, 0.645],
          [0.078, 0.49],
        )}
      />
      <Sheet
        tone="stone"
        d={
          cutOut(
            1.2,
            [-0.34, 0.7],
            [-0.31, 0.66],
            [0.31, 0.66],
            [0.34, 0.7],
            [0.15, 0.79],
            [0.07, 0.87],
            [-0.07, 0.87],
            [-0.15, 0.79],
          ) + disc(x, base - 0.91 * size, size * 0.055)
        }
      />
    </Cast>
  );
}

export function Pond() {
  const shore = useId();
  return (
    <MarginPiece
      side="right"
      anchor="bottom-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.3}
    >
      <Glow
        color="var(--sakura-answer)"
        x={46}
        y={76}
        size={560}
        strength={0.55}
      />
      <Paper grain viewBox={SHEET}>
        <Cast step={1}>
          {GROVE.map(({ seed, trunk, puffs, light }) => (
            <g key={seed}>
              <Sheet tone="grove-wood" edge={0} d={trunk} />
              <Sheet tone="grove" edge={0.4} d={puffs} />
              <Sheet tone="grove-light" edge={0} d={light} />
            </g>
          ))}
          <Sheet tone="haze" edge={0.4} d={MIST} />
        </Cast>
        <Weeper {...TREE} />
        <Cast step={2}>
          <Sheet tone="bank-far" d={FAR_BANK} />
          <Sheet tone="bank" d={LEFT_BANK} />
        </Cast>
        <Cast step={1}>
          <Sheet tone="water" d={WATER} />
        </Cast>
        <clipPath id={shore}>
          <path d={WATER} />
        </clipPath>
        <g clipPath={`url(#${shore})`}>
          <Sheet
            tone="bridge-wet"
            edge={0}
            d={mirrored(BRIDGE.whole, LEVEL + 4, 0.84)}
          />
        </g>
      </Paper>
      <Pivot {...WATERS} className="sakura-lap">
        <Paper viewBox="-108 -19 250 42">
          <Sheet tone="ripple" edge={0} d={RIPPLES} />
        </Paper>
      </Pivot>
      {GLIMMER.map((d) => (
        <Pivot key={d} {...MOON} className="sakura-shimmer">
          <Paper viewBox="-30 3 62 50">
            <Sheet tone="glimmer" edge={0} d={d} />
          </Paper>
        </Pivot>
      ))}
      <WeepingTwigs {...TREE} swing={4} sway={3} />
      {AFLOAT.map(({ x, y, petal }) => (
        <Pivot key={x} x={x} y={y} className="sakura-afloat">
          <Paper viewBox="-6 -5 12 10">
            <Cast step={1}>
              <Fold tone="petal" edge={0.2} {...petal} />
            </Cast>
          </Paper>
        </Pivot>
      ))}
      <Glow
        color="var(--sakura-lantern)"
        x={91.3}
        y={71}
        size={150}
        strength={1}
      />
      <Paper grain viewBox={SHEET}>
        <Cast step={1}>
          <Fold tone="petal" edge={0.2} {...LOOSE} />
        </Cast>
        <Cast step={3} glow={[-1, 0]}>
          <Sheet tone="bridge-far" edge={0} d={BRIDGE.piers} />
          <Sheet tone="bridge-far" edge={0.3} d={BRIDGE.far} />
          <Sheet tone="plank" edge={0} d={BRIDGE.planks} />
          <Line tone="bridge-far" width={0.5} d={BRIDGE.joints} />
          <Sheet tone="bridge" d={BRIDGE.beam} />
          <Sheet tone="bridge-far" edge={0} d={BRIDGE.under} />
          <Sheet tone="bridge" edge={0.4} d={BRIDGE.rails} />
          <Fold tone="bridge" edge={0.4} {...BRIDGE.posts} />
          <Sheet tone="cap" edge={0.3} d={BRIDGE.caps} />
        </Cast>
        <Cast step={2}>
          <Fold
            tone="stone"
            {...stone({ x: 30, base: 184, width: 27, height: 15, seed: "l1" })}
          />
          <Fold
            tone="stone"
            {...stone({ x: 47, base: 184, width: 14, height: 7, seed: "l2" })}
          />
        </Cast>
        <Cast step={1}>
          <Fold tone="petal" edge={0.2} {...RAFT} />
        </Cast>
        <Bloom x={174} y={202} r={7.5} turn={10} flat={0.6} step={1} />
        <Bloom x={118} y={196} r={6} turn={50} flat={0.6} step={1} />
        <Cast step={3}>
          <Sheet tone="bank" d={NEAR_BANK} />
        </Cast>
        <Cast step={2}>
          <Sheet
            tone="reed"
            edge={0.3}
            d={grass({
              x: 304,
              base: 186,
              width: 20,
              height: 30,
              blades: 6,
              thick: 2,
              lean: -0.4,
              seed: "r2",
            })}
          />
        </Cast>
      </Paper>
      {REEDS.map(({ x, y, swing, box, d }) => (
        <Hanging key={x} x={x} y={y} thread={0} swing={swing}>
          <Paper viewBox={box}>
            <Cast step={2}>
              <Sheet tone="reed" edge={0.3} d={d} />
            </Cast>
          </Paper>
        </Hanging>
      ))}
      <Glow
        color="var(--sakura-lantern)"
        x={90}
        y={89}
        size={[170, 50]}
        strength={0.45}
      />
      <Firelight flame="stone lantern">
        <Glow
          color="var(--sakura-lantern)"
          x={90}
          y={89}
          size={[170, 50]}
          strength={0.6}
        />
      </Firelight>
      <Paper grain viewBox={SHEET}>
        <StoneLantern {...LANTERN} />
        <Cast step={3} glow={[1, 0]}>
          <Fold
            tone="stone"
            {...stone({ x: 243, base: 200, width: 37, height: 19, seed: "n1" })}
          />
          <Fold
            tone="stone"
            {...stone({ x: 262, base: 199, width: 17, height: 9, seed: "n2" })}
          />
          <Fold
            tone="stone"
            {...stone({ x: 214, base: 210, width: 16, height: 8, seed: "n3" })}
          />
        </Cast>
        <Cast step={1}>
          <Fold tone="petal" edge={0.2} {...FALLEN} />
        </Cast>
      </Paper>
      <Flame
        x={LANTERN.x}
        y={LANTERN.base - 0.5 * LANTERN.size}
        height={7.4}
        name="stone lantern"
      >
        <Warmth y={-4} size={[14, 14]} strength={0.75} />
      </Flame>
    </MarginPiece>
  );
}
