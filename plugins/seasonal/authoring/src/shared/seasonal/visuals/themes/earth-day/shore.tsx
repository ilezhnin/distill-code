// The answer in the lower left corner: a slab of shore, cut open. A seedling stands in
// the light and is as long below the ground as above it.
import type { CSSProperties } from "react";
import {
  Cast,
  Fold,
  Glow,
  Line,
  curve,
  grass,
  hill,
  MarginPiece,
  Paper,
  type Point,
  Sheet,
  SidebarCorner,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Bending } from "./bending";
import {
  coiled,
  crozier,
  dots,
  frond,
  mapleKey,
  mushroom,
  pebble,
  veinedLeaf,
} from "./cuts";

const [WIDTH, HEIGHT] = [480, 236];
/** The panel ends this far above the window's bottom and right of the sidebar. */
const GUTTER = 12;
const FLOOR = HEIGHT + GUTTER + 2;

/** The top of the land, from the left edge of the panel over the beach and along the
 * bottom of the sea. */
const crest: readonly Point[] = [
  [-6, 118],
  [26, 110],
  [66, 107],
  [106, 112],
  [140, 126],
  [170, 146],
  [204, 166],
  [240, 182],
  [280, 195],
  [320, 205],
  [370, 215],
  [420, 226],
  [476, 241],
];
/** Its other flank. A chat panel cuts the land at its edge, but in the open window the
 * hill has to run out, below the sidebar. */
const WEST = -440;
const flank: readonly Point[] = [
  [WEST - 30, FLOOR + 2],
  [WEST, 242],
  [-384, 229],
  [-318, 212],
  [-240, 187],
  [-158, 157],
  [-78, 131],
];

type Lay = (line: readonly Point[]) => readonly Point[];
const straight: Lay = (line) => line;
/** The hill the other way round: high at the window's own edge, and gone 16 px before
 * the panel begins. */
const turned: Lay = (line) =>
  line.map(([x, y]) => [WEST - 46 - x, y] as const).toReversed();
/** The flank pushed together to a round end, for where a long sidebar would cut it. */
const END = 58;
const rounded: Lay = (line) =>
  line.map(([x, y]) =>
    x < 0 ? ([-END * Math.sqrt(x / (WEST - 30)), y] as const) : [x, y],
  );

/** The ground in layers. Each one goes from the top of the land down to its own lower
 * edge, which is given on both sides of the panel's edge. */
function strata(open: boolean, lay = straight) {
  const top = open ? [...flank, ...crest] : crest;
  const layer = (west: readonly Point[], east: readonly Point[]) => {
    const lower = open ? [[WEST, FLOOR] as const, ...west, ...east] : east;
    const end = lower.at(-1) as Point;
    const upper = [...top.filter(([x]) => x < end[0] - 6), end];
    return `${curve(lay(upper))}L${curve(lay(lower).toReversed()).slice(1)}Z`;
  };
  return {
    rock: hill(lay(top), FLOOR),
    sand: layer(
      [
        [-272, FLOOR],
        [-212, 240],
        [-150, 229],
        [-76, 215],
      ],
      [
        [-6, 202],
        [40, 208],
        [86, 200],
        [134, 209],
        [186, 206],
        [240, 213],
        [290, 220],
        [340, 226],
        [390, 232],
        [430, 237],
        [470, 239.4],
      ],
    ),
    clay: layer(
      [
        [-318, FLOOR],
        [-274, 238.5],
        [-226, 227],
        [-150, 208],
        [-76, 194],
      ],
      [
        [-6, 180],
        [34, 173],
        [72, 181],
        [112, 174],
        [150, 180],
        [176, 171],
        [196, 162.4],
      ],
    ),
    humus: layer(
      [
        [-384, FLOOR],
        [-340, 240],
        [-306, 232],
        [-232, 210],
        [-154, 186],
        [-76, 163],
      ],
      [
        [-6, 150],
        [30, 155],
        [66, 147],
        [102, 154],
        [134, 159],
        [158, 152],
        [174, 148.6],
      ],
    ),
    turf: layer(
      [
        [-388, 237],
        [-346, 226],
        [-318, 220],
        [-296, 217],
        [-268, 205],
        [-240, 199],
        [-216, 194],
        [-188, 179],
        [-158, 171],
        [-136, 166],
        [-112, 153],
        [-78, 144],
        [-56, 142],
        [-34, 133],
      ],
      [
        [-6, 129],
        [6, 133],
        [16, 127],
        [28, 126],
        [36, 131],
        [48, 123],
        [62, 122],
        [70, 128],
        [84, 122],
        [98, 124],
        [106, 130],
        [118, 128],
        [130, 131],
        [138, 137],
        [150, 135],
        [160, 139.4],
      ],
    ),
  };
}
const panel = strata(false);
const open = strata(true);
/** In the corner below the sidebar the land ends at the chat panel, with a round foot
 * as the panel's own corner has one. */
const corner = {
  ...open,
  rock: `${curve([...flank, crest[0]])}L0 117V${HEIGHT - 4}Q0 ${FLOOR} -18 ${FLOOR}H${WEST - 30}Z`,
};

const root = "M104 112C107 126 100 138 104 152C107 166 99 178 102 196";
const sideRoots =
  "M104 124C112 130 122 128 130 136M102 134C94 142 84 140 76 148M104 152C114 158 118 168 130 170M104 160C94 166 90 176 78 178M102 178C110 184 112 190 120 194";

/** The upper side of the beach lies in the light, down to the water. */
const beach = `${curve([
  [186, 156],
  [204, 166],
  [240, 182],
  [280, 195],
  [316, 204],
])}L${curve([
  [316, 206],
  [286, 207],
  [250, 200],
  [216, 185],
  [186, 156],
]).slice(1)}Z`;
/** Prints of flippers: two rows from the grass to the sea, smaller on the way. */
const track = Array.from({ length: 9 }, (_, step) => {
  const share = step / 8;
  const size = 1.15 - 0.55 * share;
  const [x, y] = [210 + 70 * share ** 0.86, 180.6 + 22 * share ** 0.8];
  return [-1, 1]
    .map((side) => {
      const { lit, shade } = veinedLeaf({
        x: x + side * 2.4 * size + 1.6,
        y: y - side * 3.4 * size,
        turn: -66 + side * 30,
        length: 5.4 * size,
        width: 2.5 * size,
        veins: 0,
      });
      return lit + shade;
    })
    .join("");
}).join("");

type FernCut = Parameters<typeof crozier>[0] & { readonly sway?: number };
/** The lower it is, the further it bends. */
const Fern = ({ x, y, sway, ...cut }: FernCut) => {
  const { stem, leaflets } = crozier({ x: 0, y: 0, ...cut });
  const { height, coil } = cut;
  const bend = sway ?? 1.2 + 110 / height;
  return (
    <Bending
      x={x}
      y={y}
      swing={sway ? sway * 0.4 : bend * 1.3}
      sway={bend}
      box={`${-3 * coil} ${-height - 2} ${6 * coil} ${height + 4}`}
    >
      <Cast step={2}>
        <Fold tone="fern" {...leaflets} edge={0.4} />
        <Fold tone="stem" {...stem} edge={0.4} />
      </Cast>
    </Bending>
  );
};

type TuftCut = Omit<Parameters<typeof grass>[0], "x" | "base"> & {
  readonly x: number;
  readonly base: number;
};
/** Grass is so low that it has to bend far, or nobody sees it. */
const Tuft = ({ x, base, ...cut }: TuftCut) => (
  <Bending
    x={x}
    y={base}
    swing={6}
    sway={1.5 + 110 / cut.height}
    box={`${-cut.width} ${-cut.height - 3} ${cut.width * 2} ${cut.height + 5}`}
  >
    <Cast step={2}>
      <Sheet tone="turf" d={grass({ x: 0, base: 0, ...cut })} />
    </Cast>
  </Bending>
);

const ferns: readonly FernCut[] = [
  {
    x: 26,
    y: 116,
    height: 100,
    lean: 3,
    coil: 13.5,
    thick: 4.4,
    pairs: 6,
  },
  {
    x: 46,
    y: 114,
    height: 64,
    lean: 5,
    coil: 9.5,
    thick: 3.6,
    pairs: 5,
  },
  {
    x: 12,
    y: 119,
    height: 50,
    lean: -2,
    coil: 7,
    thick: 3,
    pairs: 5,
    // The edge of the chat panel is close.
    sway: 2,
  },
];
const ARCH = { x: 138, y: 128 };
const arched = frond({
  line: [
    [138, 128],
    [150, 98],
    [180, 92],
    [204, 118],
  ],
  pairs: 13,
  size: 17,
});
const rib = "M138 128C150 98 180 92 204 118";

/** A maple in its first week. It leans to the sun in the other corner, and the husk
 * of its key still sits on one of the two seed leaves. */
const STALK = { x: 104, y: 112.8 };
const seedling = {
  stem: "M103.6 114C101 100 104 88 106 78C108 68 110 60 113 50",
  leaves: [
    { x: 105.6, y: 80, turn: -74, length: 34, width: 9.5, bend: -7, veins: 0 },
    { x: 106, y: 79, turn: 78, length: 35, width: 9.5, bend: 7, veins: 0 },
    {
      x: 112.4,
      y: 52,
      turn: -50,
      length: 33,
      width: 18,
      bend: -4,
      veins: 5,
      slit: 1,
    },
    {
      x: 113,
      y: 51,
      turn: 72,
      length: 36,
      width: 19,
      bend: 5,
      veins: 5,
      slit: 1,
    },
    { x: 113, y: 52, turn: 14, length: 17, width: 8, bend: 2, veins: 0 },
  ],
};

const husk = mapleKey({ x: 73, y: 78, turn: -104, length: 23, mirror: true });

/** The sea lies level. Each sheet laps up the beach with a tongue and runs out flat on
 * the right. The points go along its surface, then `bed` back along the ground. */
const wave = (surface: readonly Point[], bed: readonly Point[]) =>
  `${curve(surface)}L${curve(bed).slice(1)}Z`;
const waves = [
  {
    tone: "sea-far",
    d: wave(
      [
        [268, 190],
        [286, 191],
        [302, 186],
        [317, 181],
        [332, 185],
        [350, 190],
        [366, 187],
        [380, 183],
        [396, 187],
        [411, 198],
        [427, 211],
        [444, 222],
        [462, 230],
        [480, 236],
      ],
      [
        [480, 240],
        [420, 227],
        [370, 216],
        [320, 206],
        [268, 190],
      ],
    ),
  },
  {
    tone: "sea",
    d: wave(
      [
        [288, 197],
        [306, 199],
        [324, 196],
        [340, 191],
        [356, 196],
        [374, 200],
        [390, 196],
        [404, 195],
        [418, 202],
        [433, 214],
        [450, 225],
        [468, 233],
      ],
      [
        [466, 238],
        [420, 227],
        [370, 217],
        [320, 207],
        [288, 197],
      ],
    ),
  },
  {
    tone: "sea-near",
    d: wave(
      [
        [312, 204],
        [330, 206],
        [346, 203],
        [361, 200],
        [376, 205],
        [394, 208],
        [410, 206],
        [424, 212],
        [439, 223],
        [456, 232],
      ],
      [
        [456, 237],
        [420, 229],
        [370, 218],
        [336, 211],
        [312, 204],
      ],
    ),
  },
];
/** Bubbles that the last wave has left on the sand. */
const bubbles = dots([
  [261, 190.4, 1.4],
  [268, 194.6, 2],
  [276, 199.6, 1.3],
  [285, 201.4, 1.7],
  [295, 205.4, 1.1],
]);

const Pebble = ({ lies }: { lies: Readonly<Parameters<typeof pebble>> }) => (
  <Fold tone="stone" {...pebble(...lies)} />
);

/** What stands on the flank and lies in it. It is quiet there: two ferns, two
 * mushrooms, grass and two stones. */
function flanked(lay: Lay) {
  const across = (x: number) => lay([[x, 0]])[0][0];
  const mirror = lay === straight;
  return {
    ferns: [
      {
        x: across(-66),
        y: 134,
        height: 46,
        lean: -3,
        coil: 7.8,
        thick: 3.4,
        pairs: 5,
        mirror,
      },
      {
        x: across(-82),
        y: 138,
        height: 30,
        lean: -4,
        coil: 5.8,
        thick: 2.8,
        pairs: 4,
        mirror,
      },
    ] satisfies readonly FernCut[],
    caps: [
      mushroom({ x: across(-206), base: 180, height: 24, r: 9.6 }),
      mushroom({ x: across(-189), base: 173, height: 15, r: 6.4 }),
    ],
    tuft: grass({
      x: across(-262),
      base: 197,
      width: 24,
      height: 12,
      blades: 5,
      thick: 2,
      seed: "g3",
    }),
    blades: {
      x: across(-118),
      base: 146,
      width: 30,
      height: 17,
      blades: 7,
      thick: 2,
      lean: mirror ? -0.2 : 0.2,
      seed: "g4",
    } satisfies TuftCut,
    low: [across(-104), 230, 24, 13] as const,
    high: [across(-128), 193, 17, 10] as const,
  };
}

/** Grass beside the seedling and above the beach. */
const tufts: readonly TuftCut[] = [
  {
    x: 59.5,
    base: 110.3,
    width: 26,
    height: 16,
    blades: 6,
    thick: 2,
    seed: "g1",
  },
  {
    x: 134,
    base: 126,
    width: 24,
    height: 13,
    blades: 5,
    thick: 2,
    lean: 0.3,
    seed: "g2",
  },
];

/** The land as each place shows it: `from` and `to` along it, `down` to its foot. */
const views = {
  panel: { land: panel, from: 0, to: WIDTH, down: HEIGHT },
  home: {
    land: open,
    from: WEST,
    to: WIDTH,
    down: HEIGHT,
    flank: flanked(straight),
  },
  mound: {
    land: strata(true, rounded),
    from: -END - 2,
    to: WIDTH,
    down: HEIGHT,
  },
  corner: {
    land: corner,
    from: WEST,
    to: 0,
    down: HEIGHT + GUTTER,
    flank: flanked(straight),
  },
  turned: {
    land: strata(true, turned),
    from: WEST - 200,
    to: 0,
    down: HEIGHT + GUTTER,
    flank: flanked(turned),
  },
};

const Ground = ({ view }: { view: keyof typeof views }) => {
  const { land, from, to, down, flank } = { flank: undefined, ...views[view] };
  const shore = to === WIDTH;
  return (
    <span className="earth-ground">
      {flank?.ferns.map((fern) => (
        <Fern key={fern.x} {...fern} x={fern.x - from} />
      ))}
      {flank && <Tuft {...flank.blades} x={flank.blades.x - from} />}
      <Paper grain viewBox={`${from} 0 ${to - from} ${down}`}>
        {flank?.caps.map(({ stalk, cap }) => (
          <Cast key={stalk} step={2}>
            <Sheet tone="stalk" d={stalk} />
            <Fold tone="cap" {...cap} />
          </Cast>
        ))}
        <Cast step={3}>
          <Sheet tone="rock" d={land.rock} />
        </Cast>
        <Cast step={1}>
          {flank && <Pebble lies={flank.low} />}
          {shore && (
            <>
              <Pebble lies={[28, 223, 27, 15]} />
              <Pebble lies={[152, 224, 32, 16]} />
              <Pebble lies={[178, 219, 13, 8]} />
            </>
          )}
        </Cast>
        <Cast step={2}>
          <Sheet tone="sand" d={land.sand} />
        </Cast>
        {shore && (
          <>
            <Sheet tone="beach" d={beach} />
            <Sheet tone="track" edge={0} d={track} />
            <Cast step={1}>
              <Sheet tone="foam" edge={0} d={bubbles} />
            </Cast>
            <Cast step={1}>
              <Sheet tone="shell" d={coiled(42, 190, 13.5)} />
            </Cast>
          </>
        )}
        <Cast step={2}>
          <Sheet tone="clay" d={land.clay} />
        </Cast>
        <Cast step={1}>
          {flank && <Pebble lies={flank.high} />}
          {shore && <Pebble lies={[142, 168.6, 16, 10]} />}
        </Cast>
        <Cast step={2}>
          <Sheet tone="humus" d={land.humus} />
        </Cast>
        {shore && (
          <Cast step={1}>
            <Line tone="root" width={2.6} d={root} />
            <Line tone="root" width={1.2} d={sideRoots} />
          </Cast>
        )}
        <Cast step={2}>
          <Sheet tone="turf" d={land.turf + (flank?.tuft ?? "")} />
        </Cast>
      </Paper>
    </span>
  );
};

/** The hill below the sidebar, while a chat covers the rest of it. In a window so wide
 * that the panel shows the shore at its full size the layers meet. Elsewhere the hill
 * is turned round and runs out before the panel. */
export const Hillside = () => (
  <SidebarCorner className="earth-corner" height={164}>
    <span className="earth-hillside earth-hillside-meets">
      <Ground view="corner" />
    </span>
    <span className="earth-hillside earth-hillside-ends">
      <Ground view="turned" />
    </span>
  </SidebarCorner>
);

const Frond = () => (
  <Bending {...ARCH} swing={2.6} sway={2.2} box="-14 -70 104 82">
    <g transform={`translate(${-ARCH.x} ${-ARCH.y})`}>
      <Cast step={2}>
        <Fold tone="fern" {...arched} edge={0.4} />
        <Line tone="stem" width={1.3} d={rib} />
      </Cast>
    </g>
  </Bending>
);

const Seedling = () => (
  <Bending {...STALK} swing={2.6} sway={2} box="-60 -86 112 92">
    <g transform={`translate(${-STALK.x} ${-STALK.y})`}>
      <Cast step={2}>
        <Line tone="sprout" width={2.6} d={seedling.stem} />
      </Cast>
      {seedling.leaves.map((leaf) => (
        <Cast key={leaf.turn} step={2}>
          <Fold tone="sprout" {...veinedLeaf(leaf)} />
        </Cast>
      ))}
      <Cast step={1}>
        <Fold tone="key" {...husk.wing} edge={0.4} />
        <Fold tone="nut" {...husk.nut} edge={0.4} />
      </Cast>
    </g>
  </Bending>
);

export function Shore({
  placement,
}: Pick<SeasonalAtmosphereProps, "placement">) {
  const home = placement === "shell";
  return (
    <MarginPiece
      side="left"
      anchor="bottom-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.3}
    >
      <span className={home ? "earth-shore earth-shore-home" : "earth-shore"}>
        <Glow
          color="var(--earth-haze)"
          x={((STALK.x + 6) / WIDTH) * 100}
          y={(66 / HEIGHT) * 100}
          size={300}
          strength={0.75}
        />
        <Glow
          color="var(--earth-patch)"
          x={((STALK.x + 8) / WIDTH) * 100}
          y={(62 / HEIGHT) * 100}
          size={150}
          strength={0.6}
          pulse="breath"
        />
        {/* On Home no panel is near, and the low fern bends as far as the others. */}
        {ferns.map((fern) => (
          <Fern key={fern.x} {...fern} sway={home ? undefined : fern.sway} />
        ))}
        {tufts.map((tuft) => (
          <Tuft key={tuft.seed} {...tuft} />
        ))}
        <Frond />
        <Seedling />
        {(home ? (["home", "mound"] as const) : (["panel"] as const)).map(
          (view) => (
            <span
              key={view}
              className={`earth-land earth-land-${view}`}
              style={{ "--earth-from": views[view].from } as CSSProperties}
            >
              <Ground view={view} />
            </span>
          ),
        )}
        {waves.map(({ tone, d }, index) => (
          <span
            key={tone}
            className={`earth-sheet earth-wave earth-wave-${index}`}
          >
            <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
              <Cast step={2}>
                <Sheet tone="foam" d={d} edge={2.6} />
                <Sheet tone={tone} edge={0} d={d} />
              </Cast>
            </Paper>
          </span>
        ))}
      </span>
    </MarginPiece>
  );
}
