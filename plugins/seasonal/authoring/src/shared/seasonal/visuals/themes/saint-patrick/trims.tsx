// The small paper on the app's edges: clover turf, field stones, a knotwork band, a
// cottage behind its wall, and a horseshoe that keeps the luck in.
import {
  Cast,
  disc,
  Emblem,
  Firelight,
  Fold,
  Glow,
  grass,
  Hang,
  Hanging,
  hill,
  join,
  Line,
  Mat,
  Paper,
  type Point,
  polygon,
  Rim,
  Sheet,
  Smoke,
  Stand,
  stone,
  ToastTint,
} from "../../kit";
import { Band, LOOP } from "./band";
import { clover, drop, dryStone, fan, strip } from "./cuts";

const PAPER = "patrick-paper";

/** Turf on an edge: its foot fills the last row, and both ends run out flat. */
const Turf = ({
  tone = "turf",
  crest,
}: {
  tone?: "turf" | "field";
  crest: readonly Point[];
}) => (
  <Cast step={1}>
    <Sheet tone={tone} d={hill(crest, 1)} />
  </Cast>
);

const Tuft = ({ x, size }: { x: number; size: number }) => (
  <Sheet
    tone="blade"
    d={grass({
      x,
      base: 1,
      width: size * 1.3,
      height: size,
      blades: 5,
      thick: 1.7,
      seed: `rim${x}`,
    })}
  />
);

type Leaf = readonly [x: number, y: number, r: number, turn?: number];

/** Clover leaves on their stalks, `[x, y, r, turn]`. */
const Clovers = ({ leaves }: { leaves: readonly Leaf[] }) => (
  <Cast step={1}>
    <Line
      tone="stalk"
      width={0.9}
      d={leaves
        .map(([x, y]) => `M${x - 0.6} 1Q${x - 1.4} ${y * 0.45} ${x} ${y}`)
        .join("")}
    />
    {leaves.map(([x, y, r, turn]) => (
      <Fold key={x} tone="clover" {...clover({ x, y, r, turn })} />
    ))}
  </Cast>
);

/** Some of them in the wind. They turn around `foot`, the middle between their feet unless
 * you say so, `sway` degrees to each side and `swing` more in the strongest gust. What
 * stands closer than 2 px nods as one, or its leaves would touch. */
function Nodding({
  leaves,
  sway,
  swing = sway,
  foot = leaves.reduce((sum, [x]) => sum + x, 0) / leaves.length - 0.6,
}: {
  leaves: readonly Leaf[];
  sway: number;
  swing?: number;
  foot?: number;
}) {
  const own = leaves.map(([x, ...rest]): Leaf => [x - foot, ...rest]);
  const [left, top, right] = [
    Math.min(...own.map(([x, , r]) => x - r)),
    Math.min(...own.map(([, y, r]) => y - r)),
    Math.max(...own.map(([x, , r]) => x + r)),
  ];
  return (
    <Hanging x={foot} thread={0} swing={-swing} sway={sway}>
      <Paper viewBox={`${left} ${top} ${right - left} ${1 - top}`}>
        <Clovers leaves={own} />
      </Paper>
    </Hanging>
  );
}

type Rock = readonly [
  tone: string,
  x: number,
  width: number,
  height: number,
  /** As a share of the width. */
  lean?: number,
];

const Rocks = ({ rocks }: { rocks: readonly Rock[] }) =>
  rocks.map(([tone, x, width, height, lean]) => (
    <Cast key={x} step={1}>
      <Fold
        tone={tone}
        {...stone({ x, base: 1, width, height, lean, seed: `rock${x}` })}
      />
    </Cast>
  ));

/** A low wall on the edge, from the left to the right. */
function Wall({ from, to, seed }: { from: number; to: number; seed: string }) {
  const { stones, top } = dryStone({
    seed,
    ground: () => 1,
    courses: [
      [from, to, 3.4],
      [from + 2.5, to - 5, 3],
    ],
    wide: [6, 10.5],
    gap: 0.8,
    slabs: { from: from + 3.5, to: to - 9, width: 3.4, height: 5.4, lean: 13 },
  });
  // Stones first, so that the slabs stand on them.
  return [stones, top].map((row) => (
    <Cast key={row[0]} step={1}>
      {["slate", "lime", "basalt"].map((tone, own) => (
        <Sheet
          key={tone}
          tone={tone}
          edge={0.3}
          d={row.filter((_, index) => (index * 2) % 3 === own).join("")}
        />
      ))}
    </Cast>
  ));
}

const box = (from: number, to: number, low: number, high: number) =>
  polygon([
    [from, high],
    [to, high],
    [to, low],
    [from, low],
  ]);
/** Its two panes, or what of them is `inside` a frame of so many px. They end where the
 * turf in front begins, for Hearth lies over it. */
const panes = (left: number, inside = 0) =>
  [
    [5.4, -2.8],
    [21, -2.3],
  ]
    .map(([at, low]) =>
      box(
        left + at + inside,
        left + at + 3 - inside,
        low - inside,
        -5 + inside,
      ),
    )
    .join("");

/** Whitewash under thatch, with a red half door. The panes are in Hearth. */
function Cottage({ x }: { x: number }) {
  const [left, right] = [x, x + 29];
  return (
    <Cast step={1}>
      <Sheet
        tone="chalk"
        d={
          box(left + 2.4, left + 5.4, -9, -17) +
          box(right - 5.6, right - 2.6, -9, -17)
        }
      />
      <Sheet tone="chalk" d={box(left, right, 1, -8.4)} />
      <Sheet
        tone="thatch"
        d={`M${left - 1.8} -7.4C${left - 0.6} -11.4 ${left + 1.4} -14.6 ${left + 4} -15.2L${right - 4} -15.2C${right - 1.4} -14.6 ${right + 0.6} -11.4 ${right + 1.8} -7.4C${right - 6} -6.2 ${left + 6} -6.2 ${left - 1.8} -7.4Z`}
      />
      <Sheet tone="bow1" edge={0} d={box(left + 13, left + 16.6, 0, -5.8)} />
      <Sheet tone="room" edge={0} d={panes(left, 0.4)} />
    </Cast>
  );
}

/** Somebody is at home: a turf fire plays on the panes. The slot ends a px over the
 * chimneys, so the wind presses the smoke down behind the right one. */
const Hearth = ({ x }: { x: number }) => (
  <>
    <Firelight room="cottage">
      <Paper viewBox={`${x} -8 29 9`}>
        <Sheet tone="pane" edge={0} d={panes(x)} />
      </Paper>
    </Firelight>
    <Smoke
      tone="wisp"
      x={x + 26.4}
      y={-13.8}
      rise={0.6}
      drift={16}
      size={2.2}
    />
  </>
);

/** The hawthorn that the wind has bent, and its crown, which still gives way. It turns
 * around the fork. */
const HAWTHORN = 62;
const FORK: Point = [HAWTHORN + 4.6, -7];
const Hawthorn = () => (
  <Cast step={1}>
    <Sheet
      tone="wood"
      d={`M${HAWTHORN} 1C${HAWTHORN + 1.6} -2.6 ${HAWTHORN + 1} -5 ${HAWTHORN + 4} -8.4L${HAWTHORN + 5.6} -7.6C${HAWTHORN + 3.4} -4.6 ${HAWTHORN + 3.8} -2 ${HAWTHORN + 3.4} 1Z`}
    />
  </Cast>
);
const HawthornCrown = () => (
  <Hanging x={FORK[0]} y={FORK[1]} thread={0} swing={-5} sway={5}>
    <Paper viewBox="-7 -9 27 12">
      <Cast step={1}>
        <Sheet
          tone="clover"
          d={(
            [
              [-3.2, -1.4, 3.4],
              [0.8, -4.2, 4.2],
              [5.8, -5.2, 4],
              [10.6, -4.4, 3.4],
              [14.6, -3, 2.5],
              [17.8, -1.6, 1.7],
              [4, -1.6, 4],
            ] as const
          )
            .map(([dx, y, r]) => disc(dx, y, r, r * 0.8))
            .join("")}
        />
      </Cast>
    </Paper>
  </Hanging>
);

/** The lamp of the picture in small, low behind the end of the wall. A window without
 * room for the picture still has this one. Its light is .patrick-dawn. */
const LowSun = () => (
  <Cast step={1}>
    <Fold
      tone="sun"
      {...fan({ x: 149, y: -2.4, r: 10, pleats: 11, wave: 0.05 })}
    />
  </Cast>
);

const Farm = () => (
  <Stand
    width={226}
    life={
      <>
        <Hearth x={38} />
        <Nodding
          sway={9}
          leaves={[
            [20, -6.4, 3.8, 12],
            [28.6, -4.6, 2.9, -20],
          ]}
        />
      </>
    }
  >
    <LowSun />
    <Turf
      tone="field"
      crest={[
        [0, 1],
        [22, -4.6],
        [66, -7.2],
        [118, -4.6],
        [170, -2.8],
        [226, 1],
      ]}
    />
    <Cottage x={38} />
    <Wall from={76} to={146} seed="croft" />
    <Turf
      crest={[
        [2, 1],
        [26, -2.6],
        [60, -1.6],
        [104, -2.8],
        [160, -1],
        [214, 1],
      ]}
    />
  </Stand>
);

/** The light answer at the other end of the field. */
const Ridge = () => (
  <Stand side="right" width={140} life={<HawthornCrown />}>
    <Turf
      tone="field"
      crest={[
        [0, 1],
        [34, -2.4],
        [76, -4],
        [112, -2],
        [140, 1],
      ]}
    />
    <Hawthorn />
    <Turf
      crest={[
        [16, 1],
        [58, -1.6],
        [96, -2.2],
        [134, 1],
      ]}
    />
  </Stand>
);

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <span className="patrick-dawn">
      <Glow
        color="var(--glow)"
        x={0}
        y={0}
        size={[124, 38]}
        strength={1}
        pulse="breath"
      />
    </span>
    <Farm />
    <Ridge />
  </Rim>
);

/** Two stones that carry a third one, older than all saints. */
const Dolmen = ({ x }: { x: number }) => (
  <>
    <Cast step={1}>
      <Fold
        tone="basalt"
        {...stone({
          x: x + 6,
          base: 1,
          width: 5.4,
          height: 10.4,
          lean: 0.2,
          seed: "west",
        })}
      />
      <Fold
        tone="slate"
        {...stone({
          x: x + 21,
          base: 1,
          width: 5.6,
          height: 9,
          lean: -0.25,
          seed: "east",
        })}
      />
    </Cast>
    <Cast step={1}>
      <Sheet
        tone="lime"
        d={polygon(
          [
            [x - 1, -10.6],
            [x + 8, -14.6],
            [x + 22, -13.2],
            [x + 30, -9.4],
            [x + 27, -7],
            [x + 12, -8.6],
            [x + 1, -8],
          ],
          1.6,
        )}
      />
    </Cast>
  </>
);

/** The second bow, far away and whole. Where the window has no room for the large one
 * it is the only one. */
const FarBow = ({ x }: { x: number }) => (
  <Cast step={1}>
    {["bow1", "bow2", "bow3", "bow4", "bow5"].map((tone, lane) => (
      <Sheet
        key={tone}
        tone={tone}
        edge={0}
        d={strip(
          (degrees) => {
            const angle = (degrees * Math.PI) / 180;
            const r = 17.2 - lane * 1.95;
            return [x - Math.cos(angle) * r, 1 - Math.sin(angle) * r];
          },
          0,
          180,
          1.75,
          28,
        )}
      />
    ))}
  </Cast>
);

const Portal = () => (
  <Stand side="right" width={200}>
    <FarBow x={122} />
    <Turf
      tone="field"
      crest={[
        [0, 1],
        [40, -2.6],
        [82, -3.6],
        [140, -1.6],
        [200, 1],
      ]}
    />
    <Dolmen x={40} />
    <Turf
      crest={[
        [14, 1],
        [58, -1.8],
        [104, -2],
        [172, 1],
      ]}
    />
    <Clovers leaves={[[84, -5.4, 3.4, 16]]} />
  </Stand>
);

export const ChatRim = () => (
  <Rim className={PAPER} run="turf">
    <Stand
      width={270}
      life={
        <>
          <Nodding
            foot={21.4}
            sway={4.3}
            swing={2.6}
            leaves={[
              [22, -10.2, 6.2, -8],
              [13.4, -6.4, 4.4, 20],
              [32.4, -6, 4, -26],
            ]}
          />
          <Nodding
            sway={8}
            leaves={[
              [88, -6.6, 4.4, 14],
              [96.6, -4.4, 3.2, -18],
            ]}
          />
        </>
      }
    >
      <Band />
      <Turf
        tone="field"
        crest={[
          [0, 1],
          [16, -5],
          [48, -8],
          [92, -4.6],
          [140, -2.4],
          [210, 1],
        ]}
      />
      <Rocks
        rocks={[
          ["slate", 41, 22, 14.5, -0.08],
          ["lime", 60, 19, 10, 0.06],
          ["basalt", 76, 13, 7, 0.1],
        ]}
      />
      <Cast step={1}>
        <Tuft x={30} size={9} />
        <Tuft x={70} size={7} />
      </Cast>
      <Turf
        crest={[
          [2, 1],
          [24, -3.6],
          [60, -2.6],
          [110, -3.2],
          [160, -1.2],
          [240, 1],
        ]}
      />
    </Stand>
    <Portal />
  </Rim>
);

/** A shoe with its open end up, so that no luck runs out. */
const Shoe = () => {
  const arm = (side: number) =>
    `M0 13.6C${side * 5.6} 13.6 ${side * 8.2} 8.6 ${side * 5.4} 2.6L${side * 3} 3.2C${side * 4.6} 7.4 ${side * 3.4} 10.2 0 10.2Z`;
  const nails = [-1, 1].flatMap((side) =>
    (
      [
        [4.9, 5.2],
        [5.2, 7.8],
        [3.6, 10.6],
      ] as const
    ).map(([x, y]) => disc(side * x, y, 0.5)),
  );
  return (
    <Paper viewBox="-8 0 16 15">
      <Line tone="thread" width={0.5} d="M0 0L-4 3.4M0 0L4 3.4" />
      <Cast step={1}>
        <Fold tone="shoe" lit={arm(-1)} shade={arm(1)} />
        <Sheet tone="ink" edge={0} d={nails.join("")} />
      </Cast>
    </Paper>
  );
};

/** Two drops of the shower, and like there one that the light has caught. */
const Drops = () =>
  (
    [
      ["rain", -7.5, 2.6, 7.5, 9],
      ["sundrop", 7.5, 6.6, 8, 6.6],
    ] as const
  ).map(([tone, x, thread, length, sway]) => (
    <Hanging key={tone} x={x} thread={thread} swing={7} sway={sway}>
      <Paper viewBox="-3 -1 6 10">
        <Cast step={1}>
          <Fold tone={tone} edge={0.3} {...drop({ y: -0.1, length })} />
        </Cast>
      </Paper>
    </Hanging>
  ));

export const ChatHang = () => (
  <Hang className={PAPER}>
    <Hanging x={LOOP.x} thread={2} swing={7} sway={6}>
      <Shoe />
    </Hanging>
    <span className="patrick-drops">
      <Drops />
    </span>
  </Hang>
);

/** The left wing of the composer. The scenes draw it once more in front of their
 * puppets, so it brings its own colours. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand
      width={300}
      life={
        <>
          <Nodding
            sway={3.3}
            swing={3.2}
            leaves={[
              [23, -17.6, 6.8, 6],
              [11, -12, 5.4, -20],
            ]}
          />
          <Nodding sway={7} leaves={[[42, -9.6, 4.6, 22]]} />
        </>
      }
    >
      <Turf
        tone="field"
        crest={[
          [0, 1],
          [12, -4.4],
          [36, -6],
          [78, -3.6],
          [140, -2],
          [220, -2.2],
          [298, 1],
        ]}
      />
      <Rocks
        rocks={[
          ["slate", 35, 19, 13.6, 0.05],
          ["lime", 17, 15, 8.6, -0.06],
        ]}
      />
    </Stand>
    {/* The feet of the clovers stand behind it. */}
    <Stand width={300}>
      <Turf
        crest={[
          [3, 1],
          [22, -3.4],
          [58, -2],
          [112, -1],
          [184, -1.5],
          [264, 1],
        ]}
      />
      <Cast step={1}>
        <Fold
          tone="clover"
          {...join(
            clover({ x: 62, y: -2.8, r: 2.6, turn: 10 }),
            clover({ x: 244, y: -1.6, r: 2.4, turn: -24 }),
          )}
        />
      </Cast>
    </Stand>
  </Rim>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand
        side="right"
        width={240}
        life={
          <Nodding
            sway={6.6}
            leaves={[
              [178, -9, 4.8, -10],
              [170, -5, 3.4, 24],
            ]}
          />
        }
      >
        <Turf
          tone="field"
          crest={[
            [0, 1],
            [70, -1.2],
            [134, -2.2],
            [180, -4],
            [214, -2.8],
            [240, 1],
          ]}
        />
        <Rocks rocks={[["lime", 190, 14, 7.4, 0.06]]} />
      </Stand>
      <Stand side="right" width={240}>
        <Turf
          crest={[
            [46, 1],
            [112, -1],
            [164, -2],
            [204, -1.8],
            [234, 1],
          ]}
        />
      </Stand>
    </Rim>
  </>
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={170}>
      <Turf
        tone="field"
        crest={[
          [2, 1],
          [22, -3.4],
          [52, -4],
          [98, -1.8],
          [168, 1],
        ]}
      />
      <Rocks rocks={[["slate", 46, 13, 6.6, -0.05]]} />
      <Clovers
        leaves={[
          [31, -3.9, 3.5, -8],
          [23, -2.8, 2.7, 22],
        ]}
      />
      <Turf
        crest={[
          [6, 1],
          [30, -2],
          [70, -1.4],
          [120, -1.2],
          [156, 1],
        ]}
      />
    </Stand>
  </Rim>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--patrick-tint)"
    line="var(--patrick-line)"
  />
);

/** The cockade of the day: the pleated sun with a clover on it. Its slot clips, so the
 * shadow needs air below and on the right. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Cast step={2}>
      <Fold
        tone="sun"
        {...fan({
          x: 13.2,
          y: 12.2,
          r: 11.4,
          pleats: 20,
          from: -180,
          to: 180,
          wave: 0.05,
        })}
      />
    </Cast>
    <Cast step={2}>
      <Line tone="stalk" width={1.4} d="M13.2 12.8Q13.6 17 10.9 20.4" />
      <Fold tone="clover" {...clover({ x: 13.2, y: 11.8, r: 7.6 })} />
    </Cast>
  </Emblem>
);

export const Avatar = () => (
  <Mat className={PAPER} tone="turf">
    <Cast step={1}>
      <Fold
        tone="sun"
        {...fan({
          x: 4.4,
          y: 4.4,
          r: 6.4,
          pleats: 16,
          from: -180,
          to: 180,
          wave: 0.05,
        })}
      />
    </Cast>
    <Cast step={1}>
      <Line tone="stalk" width={0.9} d="M30.4 29Q30.8 32 28.8 34.6" />
      <Fold tone="clover" {...clover({ x: 30.4, y: 28.6, r: 5.2, turn: 8 })} />
    </Cast>
  </Mat>
);
