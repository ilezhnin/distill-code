// The small paper on the app's edges: sheaves and apples on the chat, the farm on the
// sidebar, wheat at the composer, and the moon as the pin of the toast.
import {
  arch,
  Cast,
  disc,
  Emblem,
  Fold,
  Glow,
  grass,
  Hang,
  Hanging,
  hill,
  house,
  Line,
  leaf,
  Mat,
  Paper,
  Pivot,
  type Point,
  polygon,
  Rim,
  Sheet,
  Stand,
  ToastTint,
} from "../../kit";
import {
  acorn,
  apple,
  birchLeaf,
  boxOf,
  cob,
  ear,
  husk,
  oakLeaf,
  type Stalk,
  sheaf,
  stalk,
} from "./cuts";
import { Disc } from "./land";
import { Lit, Standing } from "./wind";

const PAPER = "harvest-paper";

/** Stubble on an edge: its foot fills the last row, and both ends run out flat. */
const Stubble = ({
  tone = "ground",
  crest,
}: {
  tone?: "ground" | "stubble";
  crest: readonly Point[];
}) => (
  <Cast step={1}>
    <Sheet tone={tone} d={hill(crest, 1)} />
  </Cast>
);

const Bundle = ({
  x,
  height,
  ears = 7,
  base = 0,
}: {
  x: number;
  height: number;
  ears?: number;
  base?: number;
}) => {
  const cut = sheaf({ x, base, height, ears, width: height * 0.7 });
  return (
    <Cast step={1}>
      <Fold tone="straw" {...cut.straw} />
      <Fold tone="wheat" {...cut.ears} />
      <Sheet tone="apple" edge={0} d={cut.band} />
    </Cast>
  );
};

const Fruit = ({
  x,
  y,
  r,
  turn = 0,
  tone = "apple",
}: {
  x: number;
  y: number;
  r: number;
  turn?: number;
  tone?: "apple" | "russet";
}) => {
  const { skin, stalk: stem } = apple(x, y, r, turn);
  return (
    <Cast step={1}>
      <Fold tone={tone} {...skin} />
      <Line tone="twig" width={0.9} d={stem} />
    </Cast>
  );
};

const Nut = ({
  x,
  y,
  length,
  turn,
}: {
  x: number;
  y: number;
  length: number;
  turn?: number;
}) => {
  const cut = acorn(x, y, length, turn);
  return (
    <Cast step={1}>
      <Line tone="twig" width={0.9} d={cut.stalk} />
      <Fold tone="nut" {...cut.nut} />
      <Sheet tone="twig" d={cut.cup} />
    </Cast>
  );
};

/** An ear that lies on the ground, drawn with fewer and fuller grains. */
const Lying = ({
  x,
  y,
  turn,
  length,
}: {
  x: number;
  y: number;
  turn: number;
  length: number;
}) => {
  const cut = ear(
    { x, y, turn },
    { length, nod: 8, rows: 5, awn: 0.36, plump: 0.5 },
  );
  return (
    <Cast step={1}>
      <Line tone="wheat" width={0.45} d={cut.awns} />
      <Sheet tone="straw" edge={0} d={cut.core} />
      <Fold tone="wheat" {...cut.grains} />
    </Cast>
  );
};

/** Three sheaves lean together, apples lie beside them, and somebody lives below. */
const Shocks = () => (
  <Stand width={330}>
    <Stubble
      tone="stubble"
      crest={[
        [2, 1],
        [16, -3.4],
        [48, -5.6],
        [92, -5],
        [120, -8.4],
        [142, -5.2],
        [196, -2.6],
        [246, -3.4],
        [292, -1.2],
        [328, 1],
      ]}
    />
    <Bundle x={31} height={13} ears={5} />
    <Bundle x={57} height={14.5} />
    <Bundle x={44} height={17} ears={9} base={1} />
    <Cast step={1}>
      <Sheet
        tone="hole"
        edge={0}
        d={arch({ x: 121, base: 0, width: 8.6, height: 6.8 })}
      />
      <circle className="harvest-glint" cx="119.2" cy="-3" r="0.75" />
      <circle className="harvest-glint" cx="122.4" cy="-3" r="0.75" />
    </Cast>
    <Fruit x={77} y={-3.8} r={4.2} turn={-14} />
    <Fruit x={93.4} y={-3.2} r={3.7} turn={58} tone="russet" />
    <Fruit x={85.6} y={-3.4} r={4} turn={12} />
    <Cast step={1}>
      <Sheet
        tone="straw"
        edge={0.3}
        d={
          grass({
            x: 136,
            base: 1,
            width: 9,
            height: 8,
            blades: 5,
            seed: "door",
          }) +
          grass({
            x: 216,
            base: 1,
            width: 12,
            height: 7,
            blades: 6,
            seed: "far",
          })
        }
      />
    </Cast>
    <Lying x={188} y={-1.6} turn={-83} length={24} />
    <Stubble
      crest={[
        [6, 1],
        [40, -1.6],
        [86, -1],
        [122, -0.4],
        [150, -1.4],
        [204, -1],
        [250, -1.4],
        [316, 1],
      ]}
    />
  </Stand>
);

/** The light answer: what the oak let go. */
const Windfall = () => (
  <Stand side="right" width={150}>
    <Stubble
      tone="stubble"
      crest={[
        [0, 1],
        [34, -1.8],
        [84, -3.6],
        [122, -2],
        [150, 1],
      ]}
    />
    <Cast step={1}>
      <Fold tone="oak" {...oakLeaf(19, -74, 90, -1.8)} />
      <Fold tone="birch" {...birchLeaf(13, 66, 88, -2)} />
    </Cast>
    <Nut x={97} y={-6.6} length={7.4} turn={-52} />
    <Stubble
      crest={[
        [16, 1],
        [58, -1.2],
        [96, -1.6],
        [138, 1],
      ]}
    />
  </Stand>
);

/** The picture of this occasion in small: the moon behind the sheaves. theme.css shows it
 * where the panel has no room for the large one. */
const LowMoon = () => (
  <Pivot x={71} y={8} className="harvest-low-moon">
    <Glow
      color="var(--harvest-halo)"
      x={0}
      y={0}
      size={[190, 36]}
      strength={0.9}
      pulse="breath"
    />
    <Paper viewBox="-14 -18 28 19">
      <Cast step={1}>
        <Disc x={0} y={-3.6} r={12.6} />
      </Cast>
    </Paper>
  </Pivot>
);

export const ChatRim = () => (
  <Rim className={PAPER}>
    <LowMoon />
    <Shocks />
    <Windfall />
  </Rim>
);

const barn = house({ x: 40, base: 0, width: 23, height: 15.5 });
const shed = house({ x: 24, base: 0, width: 13, height: 10 });
const tree = (x: number, height: number) =>
  leaf({ x, y: 1, length: height, width: height * 0.42, belly: 0.5 });

/** Far away it still does its best. */
const Scarecrow = ({ x }: { x: number }) => (
  <Cast step={1}>
    <Sheet
      tone="twig"
      edge={0}
      d={polygon([
        [x - 0.7, 1],
        [x - 0.7, -8],
        [x + 0.7, -8],
        [x + 0.7, 1],
      ])}
    />
    <Sheet
      tone="slate"
      edge={0.3}
      d={polygon(
        [
          [x - 6.6, -9.6],
          [x + 6.6, -9.2],
          [x + 6.4, -7],
          [x + 2.4, -6.8],
          [x + 3, -2.4],
          [x - 3, -2.4],
          [x - 2.4, -6.8],
          [x - 6.8, -7.4],
        ],
        0.7,
      )}
    />
    <Sheet tone="shuck" edge={0.3} d={disc(x, -11, 2.2, 2.4)} />
    <Sheet
      tone="ember"
      edge={0.3}
      d={polygon(
        [
          [x - 4, -12.2],
          [x - 1.9, -12.6],
          [x - 1.3, -16],
          [x + 1.5, -15.6],
          [x + 1.9, -12.6],
          [x + 4, -12],
        ],
        0.5,
      )}
    />
  </Cast>
);

/** What lives on the farm stands behind the last strip of stubble. */
const Farm = () => (
  <>
    <Stand
      width={230}
      life={
        <>
          <Lit room="shed" box="20 -6 8 6">
            <Sheet tone="pane" edge={0} d={shed.panes} />
          </Lit>
          <Standing x={66} sway={5} box="-10 -20 20 22">
            <Cast step={1}>
              <Fold tone="grove" {...tree(-3, 18)} />
              <Fold tone="grove" {...tree(5, 13)} />
            </Cast>
          </Standing>
          <Standing x={166} sway={5.2} box="-10 -20 20 22">
            <Scarecrow x={1} />
          </Standing>
        </>
      }
    >
      <Stubble
        tone="stubble"
        crest={[
          [0, 1],
          [16, -2.6],
          [54, -3.6],
          [110, -3],
          [166, -4],
          [204, -1.6],
          [230, 1],
        ]}
      />
      <Cast step={1}>
        <Fold tone="grove" {...tree(10, 11)} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="farm" d={shed.wall} />
        <Sheet tone="unlit" edge={0} d={shed.panes} />
        <Sheet tone="roof" d={shed.roof} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="apple" d={barn.wall} />
        <Sheet
          tone="hole"
          edge={0}
          d={polygon(
            [
              [36.6, 0],
              [36.6, -6],
              [43.4, -6],
              [43.4, 0],
            ],
            0.6,
          )}
        />
        <Sheet tone="roof" d={barn.roof} />
      </Cast>
      <Bundle x={94} height={11.5} ears={5} />
      <Bundle x={105} height={9.5} ears={5} />
      <Bundle x={129} height={8} ears={5} />
    </Stand>
    <Stand width={230}>
      <Stubble
        crest={[
          [4, 1],
          [40, -1.2],
          [92, -1],
          [150, -1.4],
          [218, 1],
        ]}
      />
    </Stand>
  </>
);

/** Half the width of a heap of hay, from its foot at 0 to its top at 1. */
const girth = (up: number) => Math.sqrt(1 - up ** 1.7) / 2;

/** Straws on a heap: how far from its middle, and between which heights. They stay
 * short, because long ones from the foot to the top make a pumpkin of it. */
const STRAWS = [
  [-0.8, 0.2, 0.04],
  [-0.72, 0.52, 0.28],
  [-0.4, 0.86, 0.6],
  [-0.28, 0.42, 0.14],
  [0.2, 0.72, 0.46],
  [0.48, 0.5, 0.2],
  [0.72, 0.3, 0.06],
] as const;

/** A haystack with a rough outline. */
const rick = (x: number, height: number, width: number) => {
  const at = (across: number, up: number): Point => [
    x + across * girth(up) * width,
    -up * height,
  ];
  const half = (side: number) =>
    polygon([
      [x, 0.6],
      ...Array.from({ length: 13 }, (_, step): Point => {
        const [outX, outY] = at(side, step / 12);
        if (step === 0 || step === 12) return [outX, outY];
        return step % 2
          ? [outX + side * 0.45, outY + 0.35]
          : [outX - side * 0.25, outY];
      }),
    ]);
  return {
    heap: { lit: half(-1), shade: half(1) },
    straws: STRAWS.map(
      ([across, from, to]) =>
        `M${at(across, from).join(" ")}L${at(across, to).join(" ")}`,
    ).join(""),
  };
};

const Rick = ({ cut }: { cut: ReturnType<typeof rick> }) => (
  <Cast step={1}>
    <Fold tone="hay" {...cut.heap} />
    <Line tone="straw" width={0.55} d={cut.straws} />
  </Cast>
);
const [largeRick, smallRick] = [rick(64, 14, 18), rick(86, 9.2, 12.4)];

/** The last hay of the year at the other end of the field. */
const Ricks = () => (
  <Stand side="right" width={110}>
    <Stubble
      tone="stubble"
      crest={[
        [0, 1],
        [30, -1.8],
        [70, -3],
        [110, 1],
      ]}
    />
    <Rick cut={largeRick} />
    <Cast step={1}>
      <Line tone="twig" width={0.9} d="M76 0.2L68.6 -13.4" />
      <Line
        tone="twig"
        width={0.6}
        d="M65.8 -15.5L67 -13.1L67.8 -13L69.4 -13.8L69.7 -14.6L68.4 -16.9M68.6 -13.4L67.1 -16.2"
      />
    </Cast>
    <Rick cut={smallRick} />
    <Stubble
      crest={[
        [14, 1],
        [52, -1],
        [84, -1.4],
        [104, 1],
      ]}
    />
  </Stand>
);

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Farm />
    <Ricks />
  </Rim>
);

const maize = cob({
  x: 0,
  y: 5.2,
  length: 9.8,
  width: 4.6,
  rows: 6,
  seed: "small",
});
/** A tuft that points up. Beside the cob they would be the wings of a bee. */
const shucks = [
  husk({ x: 0.7, y: 6.4, turn: 24 }, { length: 6, width: 2.6, nod: 14 }),
  husk({ x: -0.7, y: 6.4, turn: -24 }, { length: 6.4, width: 2.6, nod: -14 }),
  husk({ x: 0, y: 6.6, turn: 0 }, { length: 5.6, width: 2.4 }),
];

export const ChatHang = () => (
  <Hang className={PAPER}>
    <Hanging x={62} thread={0.8} swing={6} sway={5.4}>
      <Paper viewBox="-7 -1 14 17">
        <Cast step={1}>
          <Sheet tone="cob" edge={0} d={maize.core} />
          <Sheet tone="maize" edge={0.25} d={maize.grains} />
          <Sheet tone="ember" edge={0.25} d={maize.odd} />
          {shucks.map((cut) => (
            <Fold key={cut.lit} tone="shuck" edge={0.35} {...cut} />
          ))}
        </Cast>
      </Paper>
    </Hanging>
    <Hanging x={92.8} thread={0} swing={5} sway={6.2}>
      <Paper viewBox="-6.8 0 14 16">
        <Cast step={1}>
          <Line tone="thread" width={0.8} d="M-1.8 0V4" />
          <Fold tone="oak" {...oakLeaf(12, 158, -1.8, 2.4)} />
        </Cast>
        <Nut x={2.2} y={3.6} length={8.4} turn={-8} />
      </Paper>
    </Hanging>
    <Hanging x={113} thread={0} swing={8} sway={7.6}>
      <Paper viewBox="-7 0 14 14">
        <Cast step={1}>
          <Line tone="thread" width={0.8} d="M0 0V2" />
          <Fold tone="birch" {...birchLeaf(10, 194, 0, 1.6)} />
        </Cast>
      </Paper>
    </Hanging>
  </Hang>
);

const small = { rows: 5, awn: 0.38, plump: 0.54, thick: 1.5 };
/** With its awns the tallest ear ends 25 px above the edge. Without a scene the slot
 * is no higher than that and would cut it. */
const clump = {
  first: [
    stalk({
      x: 0.2,
      base: 1,
      height: 13,
      lean: -4,
      bend: -40,
      length: 10.4,
      nod: -20,
      ...small,
    }),
    stalk({
      x: 2.2,
      base: 1,
      height: 15.4,
      lean: 0,
      bend: 40,
      length: 11.8,
      nod: 20,
      ...small,
    }),
  ],
  second: [
    stalk({
      x: 1,
      base: 1,
      height: 16,
      lean: 5,
      bend: 56,
      length: 11.4,
      nod: 22,
      ...small,
    }),
  ],
  // Its ear lies on the apple, so it stays.
  resting: [
    stalk({
      x: 29,
      base: 1,
      height: 10,
      lean: 14,
      bend: 58,
      length: 10.6,
      nod: 22,
      ...small,
    }),
  ],
};
const Stalks = ({ of }: { of: readonly Stalk[] }) =>
  of.map(({ straw, core, awns, grains }) => (
    <Cast key={straw} step={1}>
      <Sheet tone="straw" edge={0.3} d={straw + core} />
      <Line tone="wheat" width={0.45} d={awns} />
      <Fold tone="wheat" {...grains} />
    </Cast>
  ));
const around = (stalks: readonly Stalk[]) =>
  boxOf(2, ...stalks.flatMap(({ straw, awns }) => [straw, awns]));

/** The left wing of the composer. The scenes draw it once more in front of their
 * puppets, so it brings its own colours. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand
      width={300}
      life={
        <Standing
          x={14}
          sway={2.8}
          box={around(clump.first)}
          late={
            <Standing x={8} sway={0.8} box={around(clump.second)}>
              <Stalks of={clump.second} />
            </Standing>
          }
        >
          <Stalks of={clump.first} />
        </Standing>
      }
    >
      <Stubble
        tone="stubble"
        crest={[
          [0, 1],
          [10, -3],
          [32, -4.6],
          [70, -2.6],
          [140, -1.7],
          [220, -2.2],
          [298, 1],
        ]}
      />
    </Stand>
    <Stand width={300}>
      <Stalks of={clump.resting} />
      <Fruit x={41} y={-3.4} r={4.2} turn={12} />
      <Stubble
        crest={[
          [4, 1],
          [22, -2.6],
          [60, -1.4],
          [110, -0.8],
          [180, -1.3],
          [262, 1],
        ]}
      />
    </Stand>
  </Rim>
);

/** An oak leaf that lies along the edge, with its rib and its stalk. */
const fallenLeaf = oakLeaf(24, -84, 177, -6.8);
const fallenRib = "M182.4-4.6Q178-6.6 172-7.3L156-9";

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand side="right" width={240}>
        <Stubble
          tone="stubble"
          crest={[
            [0, 1],
            [70, -1.2],
            [120, -1.8],
            [172, -2.8],
            [206, -2],
            [240, 1],
          ]}
        />
        <Cast step={1}>
          <Fold tone="oak" {...fallenLeaf} />
          <Line tone="oak" width={0.6} d={fallenRib} />
        </Cast>
        <Nut x={195} y={-7.4} length={7.6} turn={-30} />
        <Nut x={186.6} y={-8.2} length={8.6} turn={16} />
        <Stubble
          crest={[
            [40, 1],
            [110, -0.9],
            [162, -1.4],
            [200, -1.7],
            [234, 1],
          ]}
        />
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--harvest-tint)"
    line="var(--harvest-line)"
  />
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={132}>
      <Stubble
        tone="stubble"
        crest={[
          [0, 1],
          [14, -2.2],
          [44, -3.2],
          [86, -1.6],
          [132, 1],
        ]}
      />
      <Lying x={49} y={-1.8} turn={-80} length={21} />
      <Lying x={44} y={-1.4} turn={78} length={20} />
      <Fruit x={46.4} y={-3.6} r={3.7} turn={-8} />
      <Stubble
        crest={[
          [6, 1],
          [38, -1.2],
          [74, -1],
          [118, 1],
        ]}
      />
    </Stand>
  </Rim>
);

const sprig = stalk({
  x: 5.8,
  base: 26.4,
  height: 12.6,
  lean: 6,
  bend: 30,
  length: 17.4,
  nod: 32,
  thick: 1.8,
  rows: 6,
  awn: 0.32,
  plump: 0.5,
});

/** The lamp of the picture as a pin, with the wheat in front of it. */
export const ToastEmblem = () => (
  <Emblem className={`${PAPER} harvest-pin`}>
    <Cast step={2}>
      <Disc x={14.2} y={13} r={11.4} />
    </Cast>
    <Cast step={2}>
      <Sheet tone="straw" edge={0.3} d={sprig.straw + sprig.core} />
      <Line tone="wheat" width={0.55} d={sprig.awns} />
      <Fold tone="wheat" {...sprig.grains} />
    </Cast>
  </Emblem>
);

const corner = ear(
  { x: 4.8, y: 31.6, turn: 84 },
  { length: 16, nod: 6, rows: 5, awn: 0.3, plump: 0.5 },
);
const windfall = apple(29.8, 29.4, 3.5, 14);

export const Avatar = () => (
  <Mat className={`${PAPER} harvest-frame`} tone="mat">
    <Cast step={1}>
      <Line tone="wheat" width={0.45} d={corner.awns} />
      <Sheet tone="straw" edge={0} d={corner.core} />
      <Fold tone="wheat" {...corner.grains} />
    </Cast>
    <Cast step={1}>
      <Fold tone="apple" {...windfall.skin} />
      <Line tone="twig" width={0.9} d={windfall.stalk} />
      <Fold
        tone="olive"
        {...leaf({ x: 30.6, y: 26, turn: 58, length: 4.2, width: 2.3 })}
      />
    </Cast>
  </Mat>
);
