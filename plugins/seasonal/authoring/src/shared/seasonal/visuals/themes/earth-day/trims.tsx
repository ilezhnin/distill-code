// The small paper on the app's edges: moss, ferns and mushrooms on a strip of soil, the
// tide line on the sidebar, a leaf in front of the sun as the pin of the toast.
import {
  Cast,
  disc,
  Emblem,
  Fold,
  frame,
  Glow,
  grass,
  Hang,
  Hanging,
  hill,
  Line,
  Mat,
  Paper,
  Pivot,
  type Point,
  polygon,
  Rim,
  Sheet,
  Stand,
  star,
  stone,
  ToastTint,
} from "../../kit";
import type { ReactNode } from "react";
import { Bending } from "./bending";
import {
  coiled,
  crozier,
  type KeyCut,
  type LeafCut,
  mapleKey,
  mushroom,
  veinedLeaf,
} from "./cuts";

const PAPER = "earth-paper";

/** Ground on an edge: its foot fills the last row, and both ends run out flat. */
const Ground = ({ tone, crest }: { tone: string; crest: readonly Point[] }) => (
  <Cast step={1}>
    <Sheet tone={tone} d={hill(crest, 1)} />
  </Cast>
);

/** Cushions of moss side by side, each `[x, width, height]`. */
const Moss = ({
  tone = "turf",
  cushions,
}: {
  tone?: string;
  cushions: readonly (readonly [number, number, number])[];
}) => (
  <Cast step={1}>
    <Sheet
      tone={tone}
      d={cushions
        .map(([x, width, height]) => {
          const [left, right, top] = [
            x - width / 2,
            x + width / 2,
            1 - height * 1.33,
          ];
          return `M${left} 1C${left + width * 0.06} ${top} ${right - width * 0.06} ${top} ${right} 1Z`;
        })
        .join("")}
    />
  </Cast>
);

/** Moss in fruit: hairs with a capsule at their end, each `[x, height, lean]`. */
const Spores = ({
  y,
  hairs,
}: {
  y: number;
  hairs: readonly (readonly [number, number, number])[];
}) => (
  <Cast step={1}>
    <Line
      tone="stem"
      width={0.6}
      d={hairs
        .map(
          ([x, height, lean]) =>
            `M${x} ${y}Q${x} ${y - height * 0.7} ${x + lean} ${y - height}`,
        )
        .join("")}
    />
    <Sheet
      tone="cap"
      edge={0}
      d={hairs
        .map(([x, height, lean]) => disc(x + lean, y - height, 0.75, 1.1))
        .join("")}
    />
  </Cast>
);

const Fern = ({
  x,
  y = 1,
  height,
  coil,
  lean = 1,
  mirror,
}: {
  x: number;
  y?: number;
  height: number;
  coil: number;
  lean?: number;
  mirror?: boolean;
}) => (
  <Cast step={1}>
    <Fold
      tone="stem"
      edge={0.3}
      {...crozier({
        x,
        y,
        height,
        lean,
        coil,
        thick: coil * 0.46,
        turns: 1.2,
        mirror,
      }).stem}
    />
  </Cast>
);

const Leaf = (leaf: LeafCut & { tone?: string }) => (
  <Fold
    tone={leaf.tone ?? "sprout"}
    edge={0.35}
    {...veinedLeaf({ veins: 0, ...leaf })}
  />
);

/** Two leaves on a stem, and a third one that is about to open. */
const Sprout = ({
  x,
  y = 0.6,
  height,
}: {
  x: number;
  y?: number;
  height: number;
}) => (
  <Cast step={1}>
    <Line
      tone="sprout"
      width={1.2}
      d={`M${x} ${y}Q${x - 0.6} ${y - height * 0.4} ${x + 0.4} ${y - height * 0.62}`}
    />
    <Leaf
      x={x + 0.3}
      y={y - height * 0.6}
      turn={-52}
      length={height * 0.64}
      width={height * 0.34}
    />
    <Leaf
      x={x + 0.3}
      y={y - height * 0.6}
      turn={58}
      length={height * 0.68}
      width={height * 0.34}
    />
  </Cast>
);

const Mushroom = ({
  x,
  height,
  r,
}: {
  x: number;
  height: number;
  r: number;
}) => {
  const { stalk, cap } = mushroom({ x, base: 1, height, r });
  return (
    <Cast step={1}>
      <Sheet tone="stalk" edge={0.3} d={stalk} />
      <Fold tone="cap" edge={0.4} {...cap} />
    </Cast>
  );
};

const Key = (cut: KeyCut) => {
  const { nut, wing } = mapleKey({ veins: 0, ...cut });
  return (
    <Cast step={1}>
      <Fold tone="key" edge={0.35} {...wing} />
      <Fold tone="nut" edge={0.35} {...nut} />
    </Cast>
  );
};

const Stone = (cut: Parameters<typeof stone>[0]) => (
  <Cast step={1}>
    <Fold tone="stone" {...stone(cut)} />
  </Cast>
);

const Blades = (cut: Parameters<typeof grass>[0]) => (
  <Cast step={1}>
    <Sheet tone="turf" edge={0.3} d={grass(cut)} />
  </Cast>
);

/** How far below the top of a stand its edge is. */
const EDGE = 18;
/** They reach over the sun, and a gust presses them down to it. */
const dawnLeaves = [
  { tone: "teal", x: 125, y: 1.6, turn: -24, length: 16, width: 9 },
  { tone: "leaf", x: 117, y: 1.6, turn: -46, length: 16.5, width: 9 },
  { tone: "lime", x: 112, y: 2, turn: -70, length: 14.5, width: 7.6 },
] as const;

/** The sun of the picture in small, behind the edge with three leaves over it. It rises
 * where the panel is too narrow to show the real one. */
const Dawn = () => (
  <span className="kit-stand kit-answer earth-dawn">
    <Glow
      color="var(--earth-glare)"
      x={54}
      y={96}
      size={[74, 46]}
      strength={0.7}
      pulse="breath"
    />
    <Paper viewBox="0 -18 170 19">
      <Ground
        tone="humus"
        crest={[
          [0, 1],
          [30, -0.6],
          [60, -1.2],
          [118, -1.4],
          [146, -0.6],
          [170, 1],
        ]}
      />
      <Cast step={1}>
        <Sheet
          tone="sun"
          edge={0.4}
          lamp={[92, 1, 13]}
          d="M79 1C79-6.2 84.8-12 92-12S105-6.2 105 1Z"
        />
        <Sheet
          tone="year"
          edge={0}
          d="M84.4 1C84.4-3.2 87.8-6.6 92-6.6S99.6-3.2 99.6 1H98.6C98.6-2.6 95.6-5.6 92-5.6S85.4-2.6 85.4 1Z"
        />
      </Cast>
    </Paper>
    {dawnLeaves.map(({ tone, x, y, turn, length, width }) => (
      <Bending
        key={tone}
        x={x}
        y={EDGE + y}
        swing={3}
        sway={6}
        box={`${-length} ${-length - 1} ${length * 2} ${length + 3}`}
      >
        <Cast step={1} glow={tone === "lime" ? undefined : [-1, 0]}>
          <Leaf
            tone={tone}
            turn={turn}
            length={length}
            width={width}
            bend={-1.6}
            veins={3}
            slit={0.5}
          />
        </Cast>
      </Bending>
    ))}
    <Paper viewBox="0 -18 170 19" style={{ position: "absolute", inset: 0 }}>
      <Moss
        cushions={[
          [118, 20, 3.4],
          [134, 16, 2.4],
          [66, 18, 2.2],
        ]}
      />
    </Paper>
  </span>
);

const CROWN = { x: 125, y: 6 };
/** Beside the real sun only leaves of the tree reach over the edge. They are as large as
 * those below it. */
const Crown = () => (
  <span className="kit-stand kit-answer earth-crown">
    <Paper viewBox="0 -18 170 19">{null}</Paper>
    <Bending
      x={CROWN.x}
      y={EDGE + CROWN.y}
      swing={1.4}
      sway={2.4}
      box="-24 -25 48 27"
    >
      <g transform={`translate(${-CROWN.x} ${-CROWN.y})`}>
        <Cast step={1}>
          <Leaf
            tone="lime"
            x={126}
            y={5}
            turn={-9}
            length={21}
            width={11.5}
            bend={1.4}
            veins={4}
            slit={0.5}
          />
        </Cast>
        <Cast step={2}>
          <Leaf
            tone="teal"
            x={121}
            y={6.6}
            turn={63}
            length={45}
            width={23}
            bend={3}
            veins={5}
            slit={0.8}
          />
        </Cast>
        <Cast step={2}>
          <Leaf
            tone="leaf"
            x={128}
            y={5.6}
            turn={-73}
            length={41}
            width={21}
            bend={-2.6}
            veins={5}
            slit={0.8}
          />
        </Cast>
      </g>
    </Bending>
  </span>
);

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={330}
      life={
        <>
          <Bending x={41} y={1} swing={4} sway={4.4} box="-18 -19 36 21">
            <Fern x={0} y={0} height={18} coil={4.4} lean={0.6} />
          </Bending>
          <Bending x={53} y={1} swing={5} sway={6.4} box="-13 -14 26 16">
            <Fern x={0} y={0} height={12.5} coil={3.3} lean={1} />
          </Bending>
        </>
      }
    >
      <Ground
        tone="humus"
        crest={[
          [2, 1],
          [16, -2.6],
          [50, -4.6],
          [96, -3.8],
          [150, -3],
          [214, -2.2],
          [276, -1.2],
          [328, 1],
        ]}
      />
      <Blades
        x={27}
        base={1}
        width={12}
        height={10}
        blades={4}
        thick={1.4}
        lean={-0.3}
        seed="rim"
      />
    </Stand>
    <Stand
      width={330}
      life={
        <Bending x={180} y={-1.6} swing={7} sway={7} box="-12 -13 24 15">
          <Sprout x={0} y={0} height={11} />
        </Bending>
      }
    >
      <Mushroom x={74} height={13.5} r={5.4} />
      <Mushroom x={84} height={8.6} r={3.7} />
      <Moss
        cushions={[
          [16, 16, 3.6],
          [32, 26, 6],
          [55, 28, 7],
          [80, 26, 4.6],
          [101, 24, 5.6],
          [121, 20, 3.4],
          [172, 26, 3.6],
          [190, 18, 2.8],
        ]}
      />
      <Spores
        y={-3.4}
        hairs={[
          [94, 4.6, 0.8],
          [97.5, 6.4, 1.2],
          [101, 5.4, 1.4],
          [105, 6.8, 1.8],
          [109, 4.4, 1.6],
        ]}
      />
      <Stone x={138} base={1} width={13} height={6.4} seed="rim" />
      <Blades
        x={236}
        base={0.6}
        width={10}
        height={6.5}
        blades={4}
        thick={1.2}
        lean={0.3}
        seed="rim end"
      />
    </Stand>
    <Dawn />
    <Crown />
  </Rim>
);

/** The layers of the soil below the moss, `[x, length]` for each root that comes out
 * of them, and a leaf with a drop. */
const soil = (depth: readonly Point[]) => {
  const [left, right] = [depth[0][0], (depth.at(-1) as Point)[0]];
  const lower = hill(depth, 0);
  return { d: lower, left, right };
};
const humus = soil([
  [0, 0],
  [14, 3.6],
  [44, 5.6],
  [78, 4.2],
  [112, 5.8],
  [150, 3.8],
  [190, 4.4],
  [236, 2.2],
  [286, 0],
]);
const clay = soil([
  [10, 0],
  [28, 6],
  [58, 8.8],
  [90, 7],
  [120, 8.6],
  [148, 5.6],
  [176, 6.4],
  [206, 0],
]);
const roots = [
  "M56 5C58.6 9 53.6 11.4 56 15.8M55.8 9.6C58.6 10.6 59.6 11.8 62.4 12.2",
  "M128 5C125.6 8.6 130.4 11.4 128.4 15.2M128.6 10.2C126 11 125.2 12.2 122.6 12.4",
].join("");

export const ChatHang = () => (
  <Hang className={PAPER}>
    <Paper viewBox="0 0 330 16">
      <Cast step={2}>
        <Sheet tone="clay" d={clay.d} />
      </Cast>
      <Cast step={1}>
        <Line tone="hair" width={1} d={roots} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="humus" d={humus.d} />
      </Cast>
      <Cast step={1}>
        <Fold
          tone="stone"
          edge={0.3}
          {...stone({ x: 88, base: 7.4, width: 7, height: 3.8, seed: "s1" })}
        />
        <Fold
          tone="stone"
          edge={0.3}
          {...stone({ x: 151, base: 5.6, width: 5, height: 2.8, seed: "s2" })}
        />
      </Cast>
    </Paper>
    <Hanging x={256} thread={0} tone="stem" swing={-7} sway={6}>
      <Paper viewBox="-6 -1 12 14">
        <Cast step={1}>
          <Line tone="sprout" width={0.9} d="M0-1Q.4 1 0 2.4" />
          <Leaf y={1.6} turn={184} length={10.4} width={6} veins={0} />
        </Cast>
      </Paper>
      {/* The drop holds on to the tip and follows it late. */}
      <Hanging x={-0.7} y={11.4} thread={0} tone="stem" swing={-12} sway={9}>
        <Paper viewBox="-3 -1 6 6">
          <Cast step={1}>
            <Sheet
              tone="dew"
              edge={0.3}
              d="M0 0C1.1 1.4 1.8 2.2 1.7 3.1 1.6 4.1.8 4.5-.1 4.5-1.1 4.4-1.7 3.8-1.7 2.9-1.6 2-.7 1.4 0 0Z"
            />
          </Cast>
        </Paper>
      </Hanging>
    </Hanging>
  </Hang>
);

/** A low wave with a crest of foam. */
const Wave = ({ tone, crest }: { tone: string; crest: readonly Point[] }) => (
  <Cast step={1}>
    <Sheet tone="foam" edge={0} d={hill(crest, 1)} />
    <Sheet
      tone={tone}
      edge={0}
      d={hill(
        crest.map(([x, y]) => [x + 0.6, Math.min(1, y + 1.1)] as const),
        1,
      )}
    />
  </Cast>
);

/** Water that runs up the sand and back again, each sheet in a time of its own. */
const Running = ({ way, children }: { way: string; children: ReactNode }) => (
  <Pivot x={0} y={0} className={`earth-running earth-running-${way}`}>
    <Paper viewBox="40 -8 200 10">{children}</Paper>
  </Pivot>
);

/** The tide line: a bar of sand with what the sea has left there, and far water. */
export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={236}
      life={
        <>
          <Bending x={17} y={1} swing={8} sway={5.4} box="-16 -17 32 19">
            <Blades
              x={0}
              base={0}
              width={18}
              height={15}
              blades={6}
              thick={1.4}
              lean={0.25}
              seed="dune"
            />
          </Bending>
          <Running way="far">
            <Wave
              tone="sea-far"
              crest={[
                [92, 1],
                [108, -3],
                [122, -6.4],
                [131, -5.2],
                [140, -2.6],
                [152, -4.4],
                [164, -2.6],
                [186, -2.8],
                [208, -1],
                [236, 1],
              ]}
            />
          </Running>
        </>
      }
    >
      {null}
    </Stand>
    <Stand
      width={236}
      life={
        <Running way="near">
          <Wave
            tone="sea"
            crest={[
              [102, 1],
              [118, -1.4],
              [132, -3.6],
              [146, -1.8],
              [164, -2.2],
              [196, 1],
            ]}
          />
        </Running>
      }
    >
      <Ground
        tone="sand"
        crest={[
          [0, 1],
          [16, -4],
          [40, -5.4],
          [70, -3.4],
          [100, -1.6],
          [134, 1],
        ]}
      />
      <Cast step={1}>
        <Sheet tone="shell" edge={0.4} d={coiled(41, -6.6, 6.4, 0)} />
      </Cast>
      <Cast step={1}>
        <Fold
          tone="cap"
          edge={0.4}
          {...star({ x: 64, y: -3.4, r: 5, turn: 14, inner: 0.44 })}
        />
      </Cast>
    </Stand>
    <Stand
      side="right"
      width={130}
      life={
        <Running way="reef">
          <Wave
            tone="sea"
            crest={[
              [44, 1],
              [66, -1.4],
              [88, -1],
              [112, 1],
            ]}
          />
        </Running>
      }
    >
      <Wave
        tone="sea-far"
        crest={[
          [0, 1],
          [30, -1.6],
          [70, -1.2],
          [104, -2],
          [130, 1],
        ]}
      />
      <Stone x={74} base={1} width={16} height={9} seed="reef" />
      <Stone x={86} base={1} width={10} height={5} seed="reef b" />
    </Stand>
  </Rim>
);

/** The left wing of the composer. The scenes draw it once more in front of their
 * puppets, so it brings its own colours. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand
      width={160}
      life={
        <>
          <Bending x={13} y={1} swing={3.4} sway={3.4} box="-24 -25 48 27">
            <Fern x={0} y={0} height={24} coil={5} lean={0.6} />
          </Bending>
          <Bending x={24.6} y={1} swing={2.4} sway={3.8} box="-16 -17 32 19">
            <Fern x={0} y={0} height={16} coil={3.8} lean={1} />
          </Bending>
        </>
      }
    >
      <Ground
        tone="humus"
        crest={[
          [0, 1],
          [14, -3],
          [40, -4],
          [78, -2.4],
          [118, -1.4],
          [158, 1],
        ]}
      />
    </Stand>
    <Stand width={160}>
      <Moss
        cushions={[
          [10, 16, 4.4],
          [24, 20, 6],
          [42, 20, 4.6],
          [58, 16, 3],
          [88, 18, 2.2],
        ]}
      />
      <Mushroom x={38.5} height={12} r={4.6} />
      <Moss
        tone="fern"
        cushions={[
          [34, 13, 3.2],
          [47, 12, 2.8],
        ]}
      />
    </Stand>
  </Rim>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand
        side="right"
        width={220}
        life={
          <Bending x={171} y={-3.6} swing={6} sway={6.4} box="-13 -14 26 16">
            <Sprout x={0} y={0} height={12} />
          </Bending>
        }
      >
        <Ground
          tone="humus"
          crest={[
            [0, 1],
            [60, -1.2],
            [120, -2],
            [172, -3.4],
            [204, -2.2],
            [220, 1],
          ]}
        />
        <Moss
          cushions={[
            [150, 20, 3.2],
            [168, 24, 5],
            [188, 20, 3.6],
          ]}
        />
        <Key x={126} y={-2.8} turn={-72} length={19} veins={3} />
      </Stand>
    </Rim>
  </>
);

/** The card is glass, and here leaves in full light lie behind it: a veil keeps them
 * from the words. */
export const ToastCard = () => (
  <>
    <span className="earth-paper">
      <span className="earth-veil" />
    </span>
    <ToastTint
      className={PAPER}
      tint="var(--earth-tint)"
      line="var(--earth-line)"
    />
  </>
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={128}>
      <Ground
        tone="humus"
        crest={[
          [0, 1],
          [14, -1.8],
          [46, -2.4],
          [90, -1.2],
          [128, 1],
        ]}
      />
      <Moss
        cushions={[
          [18, 18, 3],
          [34, 22, 4.6],
          [52, 16, 3],
        ]}
      />
      <Sprout x={37} y={-1.8} height={5.4} />
    </Stand>
  </Rim>
);

/** Straight slivers of light on the free side of the pin, `[turn, from, to]`. */
const rays = [
  [-98, 10.4, 13.6],
  [-66, 10.2, 14.4],
  [-34, 10.2, 13.8],
  [-2, 10.2, 14.2],
  [30, 10.4, 13.2],
]
  .map(([turn, from, to]) => {
    const out = frame(14.4, 14.4, turn);
    return polygon([out(from, -1), out(to, 0), out(from, 1)]);
  })
  .join("");

/** A leaf in front of the sun, the whole picture in 28 px. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Sheet tone="ray" edge={0} d={rays} />
    <Cast step={2}>
      <Sheet
        tone="sun"
        edge={0.4}
        lamp={[14.4, 14.4, 9]}
        d={disc(14.4, 14.4, 8.8)}
      />
    </Cast>
    <Cast step={2} glow={[-1, -1]}>
      <Sheet tone="year" edge={0} d={disc(17.4, 18.6, 3.6)} />
      <Fold
        tone="emblem"
        edge={0.5}
        {...veinedLeaf({
          x: 8.4,
          y: 27.4,
          turn: 44,
          length: 25.5,
          width: 16.4,
          bend: 2.6,
          veins: 3,
          slit: 1.3,
        })}
      />
    </Cast>
  </Emblem>
);

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <g transform="rotate(12 6.1 32.5)">
      <Sprout x={6.1} y={32.5} height={8.1} />
    </g>
    <Cast step={1}>
      <Sheet
        tone="humus"
        d={hill(
          [
            [-1, 31.4],
            [7, 31],
            [16, 32.6],
            [26, 33.4],
            [37, 32.8],
          ],
          37,
        )}
      />
    </Cast>
    <Cast step={1}>
      <Fold
        tone="leaf"
        edge={0.35}
        {...veinedLeaf({
          x: 35.4,
          y: 1.4,
          turn: 238,
          length: 12,
          width: 6.4,
          bend: 1,
          veins: 0,
        })}
      />
    </Cast>
  </Mat>
);
