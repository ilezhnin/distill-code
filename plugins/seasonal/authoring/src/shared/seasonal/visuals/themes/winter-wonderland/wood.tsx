// A street lantern among spruces on a snow bank, and the haze between the trees.
import { useId } from "react";
import {
  at,
  Cast,
  disc,
  Firelight,
  Flame,
  Fold,
  type Folded,
  Glow,
  halves,
  join,
  Lamp,
  Paper,
  type Point,
  polygon,
  Sheet,
  Spindrift,
  type SpindriftProps,
} from "../../kit";
import { flat, type Spruce, spruce, type Torn, tornHill } from "./shapes";

function Ground({
  torn,
  tone,
  step = 3,
}: {
  torn: Torn;
  tone: string;
  step?: 1 | 2 | 3;
}) {
  return (
    <Cast step={step}>
      <Sheet tone="fibre" d={torn.fibre} />
      <Sheet tone={tone} edge={0} d={torn.face} />
    </Cast>
  );
}

/** The light on the folds of one stock, as the kit's Fold has it. A gradient fits
 * itself to each shape it fills, so one pair serves a whole tree. With a pair for every
 * fold half of a wood would be gradients. */
function FoldLight({ id, tone }: { id: string; tone: string }) {
  const lit = `var(--tone-${tone}-lit, #f0f)`;
  const shade = `var(--tone-${tone}-shade, #f0f)`;
  return (
    <>
      <linearGradient id={`${id}l`} x1="0" y1="0" x2="0.62" y2="1">
        <stop offset="0" stopColor={lit} />
        <stop
          offset="1"
          stopColor={`color-mix(in oklab, ${lit} 45%, ${shade})`}
        />
      </linearGradient>
      <linearGradient id={`${id}s`} x1="0" y1="0" x2="0.62" y2="1">
        <stop offset="0" stopColor={shade} />
        <stop
          offset="1"
          stopColor={`oklch(from ${shade} calc(l - 0.085) c h)`}
        />
      </linearGradient>
    </>
  );
}

/** One fold of a tree in the light of its stock. */
const Bough = ({
  light,
  tone,
  lit,
  shade,
}: Folded & { light: string; tone: string }) => (
  <>
    <path
      className="kit-edge"
      fill={`var(--tone-${tone}-edge, #f0f)`}
      d={lit + shade}
    />
    <path fill={`url(#${light}l)`} d={lit} />
    <path fill={`url(#${light}s)`} d={shade} />
  </>
);

/** A spruce close by: every tier lies over the one below it. */
export function Tree({
  tree: { trunk, tiers },
  depth = "",
  glow,
}: {
  tree: Spruce;
  depth?: "" | "-middle";
  glow?: readonly [number, number];
}) {
  const id = useId();
  const needles = { light: `${id}n`, tone: `spruce${depth}` };
  const white = { light: `${id}w`, tone: `snow${depth}` };
  return (
    <Cast step={2} glow={glow}>
      <FoldLight id={needles.light} tone={needles.tone} />
      <FoldLight id={white.light} tone={white.tone} />
      <Sheet tone="iron" edge={0} d={trunk} />
      {tiers.map(({ boughs, snow }) => (
        <Cast key={snow.lit} step={1}>
          <Bough {...needles} {...boughs} />
          <Bough {...white} {...snow} />
        </Cast>
      ))}
    </Cast>
  );
}

/** Spruces far away: a few flat sheets. */
function FarTrees({ trees }: { trees: readonly Spruce[] }) {
  return trees.map((tree) => {
    const { boughs, snow } = flat(tree);
    return (
      <Cast key={snow} step={1}>
        <Sheet tone="spruce-far" d={boughs} />
        <Sheet tone="snow-far" d={snow} />
      </Cast>
    );
  });
}

/** Both sides of a thing that stands on 0 0, from its right outline. */
const both = (outline: readonly Point[], round?: number) =>
  halves(
    0,
    polygon(
      [
        [0, outline[0][1]],
        ...outline.map(([x, y]): Point => [-x, y]),
        [0, (outline.at(-1) as Point)[1]],
      ],
      round,
    ),
    polygon(
      [[0, outline[0][1]], ...outline, [0, (outline.at(-1) as Point)[1]]],
      round,
    ),
  );

const iron = join(
  both([
    [7.6, 1],
    [7.6, -3.4],
    [5.6, -5],
    [4.8, -16],
    [5.8, -18],
    [5.8, -20.4],
    [3, -23],
    [2.1, -27],
    [1.75, -60],
    [3.1, -61.4],
    [3.1, -63.8],
    [1.7, -65],
    [1.5, -94],
    [3.4, -96],
    [3.4, -98],
    [2, -99.6],
    [7.6, -103],
    [7.6, -105.4],
  ]),
);
const bar = polygon(
  [
    [-13, -88.6],
    [13, -88.6],
    [13, -87],
    [-13, -87],
  ],
  0.8,
);
const roof = join(
  both([
    [15.4, -133.4],
    [15.4, -135.6],
    [13, -136.4],
    [8.4, -141],
    [5, -147],
    [5, -149],
    [3, -149.6],
    [3, -152.6],
    [1.2, -153.6],
    [1, -158],
  ]),
);
const head = polygon([
  [-7, -105],
  [-13.4, -134],
  [13.4, -134],
  [7, -105],
]);
const pane = (from: number, to: number, low: number, high: number) =>
  polygon([
    [from, low],
    [from * 1.9, high],
    [to * 1.9, high],
    [to, low],
  ]);
const panes =
  pane(-6.4, -4.7, -106, -132.6) +
  pane(-3.9, 3.9, -106, -132.6) +
  pane(4.7, 6.4, -106, -132.6);
const caps =
  // On the roof, on the crossbar and at its foot.
  `M${at(-15.6, -135)}C${at(-15, -139)} ${at(-11.6, -139.4)} ${at(-9.8, -142.6)}C${at(-8, -146)} ${at(-7, -151)} ${at(-1.4, -151.6)}C${at(4, -152)} ${at(5.6, -148.6)} ${at(7.6, -145)}C${at(9.4, -141.4)} ${at(13.6, -140)} ${at(15.4, -135.4)}C${at(13.4, -133.2)} ${at(11.6, -135.6)} ${at(9.4, -135.4)}C${at(7.4, -135)} ${at(6.4, -131.8)} ${at(4.2, -132.6)}C${at(2.2, -133.4)} ${at(1, -137)} ${at(-2, -136.6)}C${at(-5, -136.2)} ${at(-6.6, -133.4)} ${at(-9, -133.8)}C${at(-11.4, -134.4)} ${at(-13.6, -132.6)} ${at(-15.6, -135)}Z` +
  `M${at(-13.4, -88)}C${at(-12.6, -91.6)} ${at(-7.6, -91.8)} ${at(-3, -89.6)}C${at(-6, -87.6)} ${at(-11, -87)} ${at(-13.4, -88)}Z` +
  `M${at(3.4, -89.4)}C${at(6, -91.4)} ${at(11.4, -91.4)} ${at(13.4, -88)}C${at(10.6, -87)} ${at(6, -87.6)} ${at(3.4, -89.4)}Z`;

/** The street lantern. It stands on 0 0 and is 158 px high. Its flame is a part of its
 * own, because it burns: see Wood. */
function StreetLantern() {
  return (
    <Cast step={2}>
      <Fold tone="iron" {...iron} />
      <Sheet
        tone="iron"
        d={bar + disc(-13.4, -87.8, 1.6) + disc(13.4, -87.8, 1.6)}
      />
      <Sheet tone="iron" d={head} />
      <Sheet tone="pane" edge={0} d={panes} lamp={[0, -118, 21]} />
      <Fold tone="iron" {...roof} />
      <Cast step={1}>
        <Sheet tone="snow" d={caps} />
      </Cast>
    </Cast>
  );
}

/** The prints of a fox: one in front of the other, the next a little beside. */
function Tracks({
  places,
}: {
  places: readonly (readonly [...Point, size: number])[];
}) {
  return (
    <Sheet
      tone="print"
      edge={0}
      d={places.map(([x, y, size]) => disc(x, y, size, size * 0.56)).join("")}
    />
  );
}

type Lit = { readonly tree: Spruce; readonly glow: readonly [number, number] };

export interface WoodPlan {
  /** The box in px. It stands in the lower left corner. */
  readonly size: readonly [width: number, height: number];
  readonly lantern: Point;
  readonly far: readonly Spruce[];
  readonly middle: readonly Spruce[];
  /** The near ones have a lit edge on the side of the lantern. */
  readonly near: readonly Lit[];
  readonly bank: Torn;
  readonly drift: Torn;
  readonly tracks: readonly (readonly [...Point, size: number])[];
  /** The boughs that the wind takes snow from. */
  readonly loose: readonly SpindriftProps[];
}

/** One wood for each width of the strip beside the text. Both ends of the ground run out
 * inside the box: on Home the strip begins at the sidebar and cuts off the rest. */
export const woods = {
  wide: {
    size: [300, 250],
    lantern: [148, 207],
    far: [
      spruce({ x: 42, base: 212, height: 112 }),
      spruce({ x: 124, base: 206, height: 86 }),
      spruce({ x: 178, base: 206, height: 98 }),
    ],
    middle: [
      spruce({ x: 100, base: 212, height: 134 }),
      spruce({ x: 206, base: 214, height: 128 }),
    ],
    near: [
      { tree: spruce({ x: 62, base: 219, height: 188 }), glow: [1, 0] },
      { tree: spruce({ x: 236, base: 222, height: 152 }), glow: [-1, 0] },
      { tree: spruce({ x: 266, base: 233, height: 64 }), glow: [-1, 0] },
    ],
    bank: tornHill(
      [
        [1, 251],
        [14, 236],
        [36, 221],
        [70, 211],
        [116, 211],
        [148, 203],
        [180, 211],
        [216, 212],
        [254, 221],
        [302, 250],
      ],
      251,
      { seed: "bank" },
    ),
    drift: tornHill(
      [
        [10, 251],
        [34, 238],
        [70, 230],
        [124, 236],
        [192, 250],
      ],
      251,
      { seed: "drift" },
    ),
    tracks: [
      [174, 220, 2.4],
      [187, 224.4, 2.4],
      [200, 223.8, 2.3],
      [214, 228.6, 2.2],
      [227, 228.4, 2.1],
      [239, 233.4, 2],
      [251, 234.6, 1.9],
      [262, 239.6, 1.8],
    ],
    loose: [
      { x: 46, y: 62, width: 34, height: 96, blow: 84, fall: 40 },
      { x: 224, y: 92, width: 26, height: 70, blow: 56, fall: 34, specks: 4 },
    ],
  },
  narrow: {
    size: [140, 216],
    lantern: [96, 184],
    far: [
      spruce({ x: 24, base: 188, height: 98 }),
      spruce({ x: 124, base: 186, height: 92 }),
    ],
    middle: [spruce({ x: 68, base: 186, height: 112 })],
    near: [
      { tree: spruce({ x: 38, base: 192, height: 160 }), glow: [1, 0] },
      { tree: spruce({ x: 122, base: 197, height: 56 }), glow: [-1, 0] },
    ],
    bank: tornHill(
      [
        [0.5, 217],
        [9, 205],
        [26, 193],
        [48, 187],
        [70, 187],
        [96, 180],
        [118, 189],
        [141, 216],
      ],
      217,
      { seed: "bank" },
    ),
    drift: tornHill(
      [
        [6, 217],
        [22, 208],
        [44, 203],
        [76, 208],
        [112, 216],
      ],
      217,
      { seed: "drift" },
    ),
    tracks: [
      [110, 198, 2.2],
      [118, 202, 2.1],
      [125, 203, 1.9],
    ],
    loose: [{ x: 24, y: 56, width: 28, height: 84, blow: 62, fall: 34 }],
  },
} as const satisfies Record<string, WoodPlan>;

export function Wood({
  size: [width, height],
  lantern: [x, y],
  far,
  middle,
  near,
  bank,
  drift,
  tracks,
  loose,
}: WoodPlan) {
  const box = `0 0 ${width} ${height}`;
  return (
    <>
      <Glow
        color="var(--wonderland-mist)"
        x={54}
        y={76}
        size={[width * 1.15, height * 1.3]}
        strength={0.75}
      />
      <Paper viewBox={box} grain>
        <FarTrees trees={far} />
      </Paper>
      <Glow
        color="var(--wonderland-mist)"
        x={54}
        y={86}
        size={[width * 1.15, height * 0.6]}
        strength={0.8}
      />
      <Paper viewBox={box} grain>
        {middle.map((tree) => (
          <Tree key={tree.trunk} tree={tree} depth="-middle" />
        ))}
      </Paper>
      <Lamp
        x={x}
        y={y - 118}
        reach={Math.min(150, x * 1.25)}
        strength={0.95}
        hues={[
          "var(--wonderland-amber)",
          "var(--wonderland-copper)",
          "var(--wonderland-rose)",
          "var(--wonderland-dusk)",
        ]}
      />
      <Paper viewBox={box} grain>
        {near.map(({ tree, glow }) => (
          <Tree key={tree.trunk} tree={tree} glow={glow} />
        ))}
        <g transform={`translate(${x} ${y})`}>
          <StreetLantern />
        </g>
        <Ground torn={bank} tone="near" />
        <Tracks places={tracks} />
        <Ground torn={drift} tone="front" step={2} />
      </Paper>
      <Flame x={x} y={y - 112.6} height={13} name="street lantern">
        <Sheet
          tone="blaze"
          edge={0}
          d={disc(0, -5.4, 17)}
          lamp={[0, -5.4, 17]}
        />
      </Flame>
      <Firelight flame="street lantern">
        <Glow
          color="var(--wonderland-pool)"
          x={(x / width) * 100}
          y={(y / height) * 100 + 3}
          size={[width * 0.7, 44]}
          strength={0.85}
        />
      </Firelight>
      {loose.map((bough) => (
        <Spindrift key={bough.x} {...bough} />
      ))}
    </>
  );
}

const ridge = tornHill(
  [
    [40, 60],
    [150, 34],
    [260, 24],
    [350, 32],
    [440, 56],
    [530, 86],
  ],
  91,
  { seed: "ridge", rough: 1.2, lip: 1.3 },
);
const plain = tornHill(
  [
    [60, 91],
    [90, 58],
    [140, 46],
    [250, 40],
    [350, 56],
    [450, 72],
    [560, 90],
  ],
  91,
  { seed: "plain" },
);
const distance = [
  spruce({ x: 282, base: 34, height: 62 }),
  spruce({ x: 304, base: 34, height: 44 }),
  spruce({ x: 326, base: 36, height: 54 }),
  spruce({ x: 390, base: 48, height: 34 }),
  spruce({ x: 404, base: 50, height: 24 }),
];

/** The wide land behind the wood, for a box of 560 by 130 in the same corner. */
export function Horizon() {
  return (
    <>
      <Glow
        color="var(--wonderland-mist)"
        x={52}
        y={66}
        size={[680, 260]}
        strength={0.8}
      />
      <Paper viewBox="0 -39 560 130" grain>
        <FarTrees trees={distance} />
        <Ground torn={ridge} tone="far" step={2} />
      </Paper>
      <Glow
        color="var(--wonderland-mist)"
        x={56}
        y={86}
        size={[560, 90]}
        strength={0.7}
      />
      <Paper viewBox="0 -39 560 130" grain>
        <Ground torn={plain} tone="middle" step={2} />
      </Paper>
    </>
  );
}
