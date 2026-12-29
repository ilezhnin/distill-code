// The lamp of the picture: a low spring sun with the rings of a trunk, seen through
// three sheets of leaves that bend in from the top edge.
import type { ReactNode } from "react";
import {
  Cast,
  disc,
  Fold,
  Glow,
  Hanging,
  Lamp,
  Line,
  MarginPiece,
  Paper,
  type Point,
  Sheet,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import {
  type LeafCut,
  mapleKey,
  spray,
  trunk,
  veinedLeaf,
  years,
} from "./cuts";

const [WIDTH, HEIGHT] = [470, 310];
const SUN = { x: 112, y: 148, r: 48 };

const slice = trunk(SUN.x, SUN.y, SUN.r);
const slits = years(SUN.x, SUN.y, SUN.r, [
  [0.88, 96, 206, 1.5],
  [0.87, 236, 292, 1.2],
  [0.73, 40, 138, 1.6],
  [0.72, 168, 300, 1.4],
  [0.56, 84, 236, 1.6],
  [0.55, 276, 384, 1.3],
  [0.38, 10, 128, 1.5],
  [0.37, 176, 310, 1.3],
]);

/** On Home the window fades in below its top bar. There the leaves begin lower, and only
 * bare twigs run up into the fade. */
const DROP = 44;
type Place = SeasonalAtmosphereProps["placement"];
const above = (placement: Place) => (placement === "shell" ? DROP : 0);
const box = (placement: Place) =>
  `0 ${-above(placement)} ${WIDTH} ${HEIGHT + above(placement)}`;

/** Where each sheet of leaves is held, a little above the edge, and how the wind moves
 * it: the light twigs further than the heavy ones in front. */
const HOLD = -12;
const sheets = {
  far: { x: 329, swing: 1.6, sway: 0.62 },
  middle: { x: 348, swing: 1.3, sway: 0.54 },
  near: { x: 368, swing: 1, sway: 0.6 },
} as const;

/** A sheet of the picture that swings around its hold. What a gap throws on the wall
 * swings with it in the same time, `far` times as wide. */
const Swaying = ({
  children,
  className,
  far = 1,
  name,
  placement,
}: {
  children: ReactNode;
  className?: string;
  far?: number;
  name: keyof typeof sheets;
  placement: Place;
}) => {
  const { x, swing, sway } = sheets[name];
  const drop = above(placement);
  return (
    <Hanging
      x={x}
      y={HOLD}
      thread={0}
      tone="stem"
      swing={-swing * far}
      sway={sway * far}
    >
      <span className={className}>
        <Paper
          viewBox={`${-x} ${-HOLD} ${WIDTH} ${HEIGHT + drop}`}
          style={{
            position: "absolute",
            left: `calc(${-x} * var(--unit))`,
            top: `calc(${-HOLD} * var(--unit))`,
          }}
        >
          <g transform={`translate(${-x} ${drop - HOLD})`}>{children}</g>
        </Paper>
      </span>
    </Hanging>
  );
};

/** Round spots of sun on the wall: each gap between the leaves throws a picture of the
 * disc, away from it and to the same side. They count from its middle. Each sheet of
 * leaves throws its own and takes them along. */
const spots = {
  far: [
    [-22, 80, 12],
    [-58, 96, 7],
    [22, 104, 9],
    [-86, 132, 11],
  ],
  middle: [
    [-40, 118, 6],
    [-8, 132, 13],
    [-52, 158, 8],
    [34, 152, 5],
  ],
} as const;

const Dapple = ({
  name,
  placement,
}: {
  name: keyof typeof spots;
  placement: Place;
}) => (
  <Swaying
    className={`earth-dapple earth-dapple-${name}`}
    far={1.8}
    name={name}
    placement={placement}
  >
    {spots[name].map(([x, y, r]) => (
      <g key={`${x}/${y}`} opacity={1.6 - Math.hypot(x, y) / 135}>
        <Sheet
          tone="spot"
          edge={0}
          lamp={[SUN.x + x, SUN.y + y, r]}
          d={disc(SUN.x + x, SUN.y + y, r)}
        />
      </g>
    ))}
  </Swaying>
);

const Disc = ({ placement }: { placement: Place }) => (
  <Paper viewBox={box(placement)}>
    <Sheet tone="sun" lamp={[SUN.x, SUN.y, SUN.r * 1.04]} d={slice} />
    <Sheet tone="year" edge={0} lamp={[SUN.x, SUN.y, SUN.r]} d={slits} />
  </Paper>
);

/** How far from the middle of the sun its light still comes through a leaf. */
const THROUGH = SUN.r + 90;

/** A leaf lit from behind by the sun: both halves fade with the way from it. Close to
 * the disc its veins shine and the paper lets the light through like stained glass. */
function Lit({
  tone,
  leaf,
  reach,
}: {
  tone: string;
  leaf: LeafCut;
  reach: number;
}) {
  const { lit, shade } = veinedLeaf(leaf);
  const lamp = [SUN.x, SUN.y, reach] as const;
  const angle = ((leaf.turn ?? 0) * Math.PI) / 180;
  const [x, y] = [
    SUN.x - (leaf.x ?? 0) - (Math.sin(angle) * leaf.length) / 2,
    SUN.y - (leaf.y ?? 0) + (Math.cos(angle) * leaf.length) / 2,
  ];
  const way = Math.hypot(x, y);
  const near = way < THROUGH;
  const whole = near && veinedLeaf({ ...leaf, veins: 0 });
  return (
    <Cast
      step={2}
      glow={near ? [Math.round(x / way), Math.round(y / way)] : undefined}
    >
      {whole && (
        <Sheet
          tone="vein"
          edge={0}
          lamp={[SUN.x, SUN.y, THROUGH]}
          d={whole.lit + whole.shade}
        />
      )}
      <Sheet tone={tone} lamp={lamp} d={lit} />
      <Sheet tone={`${tone}-fold`} edge={0} lamp={lamp} d={shade} />
      {whole && (
        <Sheet
          tone="glass"
          edge={0}
          lamp={[SUN.x, SUN.y, SUN.r * 2]}
          d={lit + shade}
        />
      )}
    </Cast>
  );
}

function Leaves({
  tone,
  reach,
  sprays,
  extra = [],
}: {
  tone: string;
  reach: number;
  sprays: readonly ReturnType<typeof spray>[];
  extra?: readonly LeafCut[];
}) {
  const leaf = (cut: LeafCut) => (
    <Lit
      key={`${cut.x}/${cut.y}/${cut.turn}`}
      tone={tone}
      leaf={cut}
      reach={reach}
    />
  );
  return (
    <>
      {sprays.map(({ twig, leaves, bare }) => (
        <g key={twig}>
          <Cast step={1}>
            <Sheet tone="bark" d={twig + bare} />
          </Cast>
          {leaves.map(leaf)}
        </g>
      ))}
      {extra.map(leaf)}
    </>
  );
}

const p = (x: number, y: number): Point => [x, y];

const far = [
  spray({
    line: [p(196, -10), p(140, 14), p(84, 20), p(38, 62)],
    thick: 3.4,
    leaves: 8,
    size: 46,
    seed: "far a",
  }),
  spray({
    line: [p(316, -10), p(250, 34), p(170, 66), p(96, 84)],
    thick: 3.6,
    leaves: 9,
    size: 46,
    seed: "far b",
  }),
  spray({
    line: [p(372, -10), p(330, 74), p(250, 134), p(176, 156)],
    thick: 3.6,
    leaves: 10,
    size: 46,
    seed: "far c",
  }),
];
const middle = [
  spray({
    line: [p(262, -12), p(196, 6), p(130, 14), p(76, 46)],
    thick: 5,
    leaves: 7,
    size: 64,
    seed: "mid a",
  }),
  spray({
    line: [p(384, -12), p(320, 34), p(252, 60), p(186, 92)],
    thick: 6.4,
    leaves: 8,
    size: 66,
    seed: "mid b",
  }),
  spray({
    line: [p(396, -12), p(384, 80), p(330, 150), p(268, 190)],
    thick: 5,
    leaves: 9,
    size: 60,
    seed: "mid c",
  }),
];
const near = [
  spray({
    line: [p(396, -14), p(372, 10), p(330, 24), p(294, 44)],
    thick: 5,
    leaves: 4,
    size: 92,
    seed: "near a",
  }),
  spray({
    line: [p(236, -18), p(212, -6), p(180, -4), p(156, 4)],
    thick: 4,
    leaves: 3,
    size: 82,
    seed: "near b",
  }),
];

/** What the falling keys have come from: pairs on long stalks. */
const stalks = [
  { x: 2, y: 20, turn: 10, length: 17 },
  { x: -9, y: 33, turn: 5, length: 20 },
  { x: 9, y: 45, turn: -6, length: 21 },
].map(({ x, y, turn, length }) => ({
  line: `M0-2C${x * 0.2} ${y * 0.3} ${x} ${y * 0.5} ${x} ${y}`,
  keys: [-1, 1].map((side) =>
    mapleKey({
      x: x + side * 1.7,
      y,
      length,
      turn: side * 126 + turn,
      mirror: side < 0,
      veins: 3,
    }),
  ),
}));

const Bunch = ({ drop }: { drop: number }) => (
  <Hanging x={42} y={60 + drop} thread={2} tone="stem" swing={-5}>
    <Paper viewBox="-32 -4 66 68">
      {stalks.map(({ line, keys }) => (
        <Cast key={line} step={2}>
          <Line tone="stem" width={1.1} d={line} />
          {keys.map(({ wing, nut }) => (
            <g key={wing.lit}>
              <Fold tone="key" {...wing} />
              <Fold tone="nut" {...nut} />
            </g>
          ))}
        </Cast>
      ))}
    </Paper>
  </Hanging>
);

const Piece = ({
  children,
  placement,
}: {
  children: ReactNode;
  placement: Place;
}) => (
  <MarginPiece
    side="right"
    anchor="top"
    width={WIDTH}
    height={HEIGHT + above(placement)}
    least={0.3}
  >
    <span className={`earth-tree earth-tree-${placement}`}>{children}</span>
  </MarginPiece>
);

/** The disc and its light on the wall. What falls passes before it and behind the
 * leaves. */
export const Sun = ({ placement }: { placement: Place }) => (
  <Piece placement={placement}>
    <Lamp
      hues={[
        "var(--earth-core)",
        "var(--earth-lime)",
        "var(--earth-green)",
        "var(--earth-blue)",
      ]}
      x={SUN.x}
      y={SUN.y + above(placement)}
      reach={320}
    />
    <Dapple name="far" placement={placement} />
    <Dapple name="middle" placement={placement} />
    <Disc placement={placement} />
  </Piece>
);

export const Canopy = ({ placement }: { placement: Place }) => (
  <Piece placement={placement}>
    <Swaying name="far" placement={placement}>
      <Leaves tone="lime" reach={260} sprays={far} />
    </Swaying>
    <Glow
      color="var(--earth-glare)"
      x={(SUN.x / WIDTH) * 100}
      y={((SUN.y + above(placement)) / (HEIGHT + above(placement))) * 100}
      size={170}
      strength={0.6}
      pulse="breath"
    />
    <Bunch drop={above(placement)} />
    <Swaying name="middle" placement={placement}>
      <Leaves tone="leaf" reach={290} sprays={middle} />
    </Swaying>
    <Swaying name="near" placement={placement}>
      <Leaves tone="teal" reach={330} sprays={near} />
    </Swaying>
  </Piece>
);
