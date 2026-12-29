// The small paper on the app's edges: a climbing rose, an airmail band that folds over
// the edge, letters tied with string, and roofs in the evening on the sidebar.
import type { ReactNode } from "react";
import {
  bough,
  Cast,
  cut,
  disc,
  Emblem,
  Firelight,
  Fold,
  Glow,
  Hang,
  Hanging,
  leaf,
  Line,
  Mat,
  Paper,
  Pivot,
  type Point,
  polygon,
  Rim,
  Sheet,
  Smoke,
  Stand,
  ToastTint,
} from "../../kit";
import { Bud, Rose, SealedLetter } from "./paper";
import { airmail, card, heart, lace, turned, wholeHeart } from "./shapes";

const PAPER = "valentines-paper";

type Leaf = readonly [x: number, y: number, turn: number, length: number];
const Leaves = ({ at }: { at: readonly Leaf[] }) => (
  <Cast step={1}>
    {at.map(([x, y, turn, length]) => (
      <Fold
        key={`${x}/${turn}`}
        tone="leaf"
        {...leaf({ x, y, turn, length, width: length * 0.54, belly: 0.46 })}
      />
    ))}
  </Cast>
);
const Stem = ({
  line,
  thick = 1.9,
  thin = 0.8,
}: {
  line: readonly Point[];
  thick?: number;
  thin?: number;
}) => (
  <Cast step={1}>
    <Sheet tone="stem" edge={0} d={bough({ line, thick, thin }).d} />
  </Cast>
);

/** A house on the sidebar with its gable to the street, and where its roof ends:
 * `[middle, half its width, eaves, ridge]`. */
function Gable({
  at: [x, half, eaves, ridge],
  tone,
}: {
  at: readonly [number, number, number, number];
  tone: string;
}) {
  const out = half + 1.4;
  const drop = ((ridge - eaves) * 1.4) / half;
  return (
    <Cast step={1}>
      <Sheet
        tone={tone}
        d={polygon([
          [x - half, 1],
          [x - half, -eaves],
          [x, -ridge],
          [x + half, -eaves],
          [x + half, 1],
        ])}
      />
      <Sheet
        tone="tile"
        d={polygon([
          [x - out, -eaves + drop],
          [x, -ridge - 1.4],
          [x + out, -eaves + drop],
          [x + out - 1, -eaves + drop + 1.5],
          [x, -ridge + 1.6],
          [x - out + 1, -eaves + drop + 1.5],
        ])}
      />
    </Cast>
  );
}
/** One with its long side to the street and a chimney: `[from, to, eaves, ridge]`. */
function Long({
  at: [from, to, eaves, ridge],
  tone,
  chimney,
}: {
  at: readonly [number, number, number, number];
  tone: string;
  chimney: number;
}) {
  return (
    <Cast step={1}>
      <Sheet
        tone="tile"
        d={polygon([
          [chimney - 1.6, -eaves],
          [chimney - 1.6, -ridge - 3.2],
          [chimney + 1.6, -ridge - 3.2],
          [chimney + 1.6, -eaves],
        ])}
      />
      <Sheet
        tone={tone}
        d={polygon([
          [from, 1],
          [from, -eaves],
          [to, -eaves],
          [to, 1],
        ])}
      />
      <Sheet
        tone="tile"
        d={polygon([
          [from - 1.2, -eaves + 0.6],
          [from + 2.6, -ridge],
          [to - 2.6, -ridge],
          [to + 1.2, -eaves + 0.6],
        ])}
      />
    </Cast>
  );
}
/** One with steps in its gable. */
function Stepped({ x, tone }: { x: number; tone: string }) {
  const side = (mirror: number): Point[] => [
    [x + mirror * 8.4, 1],
    [x + mirror * 8.4, -8],
    [x + mirror * 5.8, -8],
    [x + mirror * 5.8, -11],
    [x + mirror * 3.2, -11],
    [x + mirror * 3.2, -14],
    [x + mirror * 1.4, -14],
    [x + mirror * 1.4, -16.4],
  ];
  return (
    <Cast step={1}>
      <Sheet tone={tone} d={polygon([...side(-1), ...side(1).reverse()])} />
    </Cast>
  );
}
/** The window of the sidebar's street. Its panes are dark in the drawing, and what is
 * lit lies over them. */
const WINDOW = { x: 67, y: -4 };
const Pane = ({ tone }: { tone: "hollow" | "window" }) => (
  <Sheet
    tone={tone}
    edge={0}
    d={[-1.45, 1.45]
      .map((dx) =>
        card({ ...WINDOW, x: WINDOW.x + dx, width: 2.2, height: 4.2 }),
      )
      .join("")}
  />
);

/** The vane on the highest roof is an arrow. The wind turns it a little on its mast. */
const Vane = () => (
  <Pivot x={67} y={-11.8} className="valentines-vane">
    <Paper viewBox="-10 -7 20 9">
      <Cast step={1}>
        <Line tone="iron" width={1} d="M0 0V-5.4" />
        <Line tone="iron" width={1} d="M-5.6 -3.6H4.6" />
        <Sheet
          tone="iron"
          edge={0}
          d={
            polygon([
              [3.8, -5.5],
              [7.8, -3.6],
              [3.8, -1.7],
            ]) +
            polygon([
              [-7.8, -5.4],
              [-5.2, -5.4],
              [-3.8, -3.6],
              [-5.2, -1.8],
              [-7.8, -1.8],
              [-6.4, -3.6],
            ])
          }
        />
      </Cast>
    </Paper>
  </Pivot>
);

const Roofs = () => (
  <Stand
    width={226}
    life={
      <>
        <Halo {...WINDOW} size={[44, 17]} strength={0.43} />
        <Firelight room="writer">
          <Paper viewBox="63 -7 8 6">
            <Pane tone="window" />
          </Paper>
        </Firelight>
        <Vane />
        <Smoke tone="wisp" x={141} y={-9} rise={5} drift={19} size={3.6} />
      </>
    }
  >
    <Gable at={[12, 8, 3.4, 8]} tone="wall-slate" />
    <Gable at={[47, 9, 7, 12.8]} tone="wall-slate" />
    <Stepped x={29} tone="wall-dusk" />
    <Long at={[78, 112, 4.6, 9]} tone="wall-dusk" chimney={103} />
    <Gable at={[67, 12, 5, 10.8]} tone="wall-plum" />
    <Pane tone="hollow" />
    <Gable at={[122, 10, 3.6, 8.6]} tone="wall-plum" />
    <Long at={[134, 158, 2.6, 6]} tone="wall-slate" chimney={141} />
  </Stand>
);
/** The street lamp of the picture in small, `high` px to the tip of its hat. */
interface SmallLampProps {
  readonly x: number;
  readonly high: number;
}
const smallGlass = ({ x, high }: SmallLampProps) =>
  polygon([
    [x - 3, 3.4 - high],
    [x + 3, 3.4 - high],
    [x + 2, 8.4 - high],
    [x - 2, 8.4 - high],
  ]);
const smallHat = ({ x, high }: SmallLampProps) =>
  polygon([
    [x - 4.2, 3.8 - high],
    [x, -high],
    [x + 4.2, 3.8 - high],
  ]);
const SmallLamp = ({ x, high }: SmallLampProps) => (
  <Cast step={1}>
    <Sheet
      tone="iron"
      edge={0}
      d={polygon([
        [x - 1.5, 1],
        [x - 0.7, 8 - high],
        [x + 0.7, 8 - high],
        [x + 1.5, 1],
      ])}
    />
    <Sheet tone="glass-low" edge={0} d={smallGlass({ x, high })} />
    <Sheet tone="iron" edge={0} d={smallHat({ x, high })} />
  </Cast>
);
/** Its glass while the flame with the name `candle` burns behind it, and the hat once
 * more, which lies over the glass. */
const SmallFlame = ({
  candle,
  ...lamp
}: SmallLampProps & { readonly candle: string }) => (
  <Firelight flame={candle}>
    <Paper viewBox={`${lamp.x - 5} ${-lamp.high - 1} 10 10`}>
      <Sheet tone="glass" edge={0} d={smallGlass(lamp)} />
      <Sheet tone="iron" edge={0} d={smallHat(lamp)} />
    </Paper>
  </Firelight>
);
/** The light around a small lamp or a lit window. It is flat, because the slot has only a
 * few px above them. `y` counts from the edge, as in a Stand. */
const Halo = ({
  x,
  y,
  size,
  strength,
}: {
  x: number;
  y: number;
  size: readonly [number, number];
  strength: number;
}) => (
  <Pivot x={x} y={y}>
    <Glow
      color="var(--valentines-halo)"
      x={0}
      y={0}
      size={size}
      strength={strength}
    />
  </Pivot>
);
/** The light around a small lamp. Most of it stays, the rest wavers with the flame. */
const LampHalo = ({
  candle,
  ...at
}: {
  candle: string;
  x: number;
  y: number;
  size: readonly [number, number];
}) => (
  <>
    <Halo {...at} strength={0.56} />
    <Firelight flame={candle}>
      <Halo {...at} strength={0.32} />
    </Firelight>
  </>
);

/** The answer at the other end: the lamp of the picture, and one more roof. The light in
 * the air lies behind them. */
const LAMP = { x: 57.5, high: 17.6 };
const Answer = () => (
  <>
    <Stand
      side="right"
      width={120}
      life={<LampHalo candle="far lamp" x={LAMP.x} y={-8.6} size={[60, 21]} />}
    >
      {null}
    </Stand>
    <Stand
      side="right"
      width={120}
      life={<SmallFlame {...LAMP} candle="far lamp" />}
    >
      <Long at={[66, 92, 3, 7]} tone="wall-slate" chimney={85} />
      <SmallLamp {...LAMP} />
    </Stand>
  </>
);
export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Roofs />
    <Answer />
  </Rim>
);

/** Where the airmail band runs along the edge, and where it folds over it. */
const BAND = { from: 72, to: 300, wide: 9 };
function Band() {
  const { from, to } = BAND;
  const [red, blue] = airmail([from, -2.8], [to, -2.8], 3.8, 4.4);
  return (
    <Cast step={1}>
      <Sheet
        tone="ivory"
        d={polygon([
          [from, -2.8],
          [to, -2.8],
          [to, 1],
          [from, 1],
        ])}
      />
      <Sheet tone="cranberry" edge={0} d={red} />
      <Sheet tone="air" edge={0} d={blue} />
    </Cast>
  );
}

interface NodProps {
  /** Where its stalk leaves the stem. */
  readonly x: number;
  readonly y: number;
  /** Room for the drawing around that place. */
  readonly box: string;
  readonly swing: number;
  readonly sway: number;
  readonly children: ReactNode;
}
/** A bud that nods on its stalk. Its drawing has 0 0 there. */
const Nod = ({ box, swing, sway, children, ...place }: NodProps) => (
  <Hanging {...place} thread={0} swing={-swing} sway={-sway}>
    <Paper viewBox={box}>{children}</Paper>
  </Hanging>
);
/** The buds on the chat's edge. */
const Buds = () => (
  <>
    <Nod x={32} y={-5} box="-4 -15 22 19" swing={3} sway={4}>
      <Stem
        line={[
          [0, 0],
          [6, -2],
          [8.8, -4.4],
        ]}
        thick={1.2}
      />
      <Bud x={8.4} y={-3.4} turn={22} size={8.8} />
    </Nod>
    <Nod x={110} y={-4.6} box="-8 -14 18 18" swing={5} sway={7.4}>
      <Bud x={0} y={0} turn={16} size={10.5} />
    </Nod>
    <Nod x={174} y={-4} box="-4 -14 34 20" swing={2.4} sway={3.4}>
      <Stem
        line={[
          [0, 0],
          [18, -1],
        ]}
        thick={1.1}
      />
      <Leaves at={[[6, -0.2, 88, 8]]} />
      <Bud x={17} y={-0.8} turn={72} size={9} />
    </Nod>
  </>
);

/** The climbing rose: one open flower. Its buds are on their way, see Buds. */
const RoseBranch = () => (
  <>
    <Leaves
      at={[
        [25, -4, -36, 13],
        [58, -6, -62, 15],
        [84, -6, 38, 14],
        [103, -4.6, -22, 11],
        [150, -5.6, -30, 10],
      ]}
    />
    <Stem
      line={[
        [3, 0.6],
        [16, -3],
        [38, -5.6],
        [66, -6],
        [94, -4],
        [122, -5],
        [150, -6],
        [174, -4],
      ]}
    />
    <Leaves
      at={[
        [16, -3, 84, 11],
        [46, -5.8, 107, 12],
        [90, -4.6, 86, 13],
        [120, -5, 58, 11],
        [134, -5.6, 98, 10],
        [168, -4.6, 40, 9],
      ]}
    />
    <Rose x={72} y={-7.8} r={8.4} turn={12} />
  </>
);

/** A few letters tied with string, and a cut rose beside them. */
const Letters = () => {
  const sheet = (x: number, y: number, turn: number, width: number) =>
    card({ x, y, turn, width, height: 3.5, round: 0.6 });
  return (
    <Stand side="right" width={170}>
      <Cast step={1}>
        <Sheet tone="ivory-back" d={sheet(92, -1, 0, 33)} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="blush" d={sheet(90.6, -4.4, 0.6, 29)} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="air" d={sheet(92.6, -7.8, -0.8, 31)} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="ivory" d={sheet(91, -11.2, 1.2, 27)} />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="ribbon"
          edge={0}
          d={card({ x: 95, y: -6, width: 1.9, height: 14 })}
        />
        <Fold
          tone="ribbon"
          lit="M95-13C93.6-17.6 88.6-18 88.4-15.4 88.4-13.4 92.4-12.8 95-13Z"
          shade="M95-13C97.6-12.8 101.6-13.4 101.6-15.4 101.4-18 96.4-17.6 95-13Z"
        />
      </Cast>
      <SealedLetter x={66} y={-6.6} width={20} height={13} turn={-17} />
      <Leaves at={[[126, -1.6, 46, 10]]} />
      <Stem
        line={[
          [112, -0.4],
          [124, -1.8],
          [137, -1.4],
          [150, -3.8],
        ]}
        thick={1.7}
        thin={1.2}
      />
      <Leaves at={[[133, -1.5, 82, 9]]} />
      <Bud x={149} y={-3.7} turn={66} size={11} />
    </Stand>
  );
};

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Stand width={330} life={<Buds />}>
      <Band />
      <RoseBranch />
    </Stand>
    <Letters />
  </Rim>
);

/** An old key. Its bow is a heart, and its 0 0 is where the thread holds it. */
const Key = () => (
  <Paper viewBox="-5 -1 10 14">
    <Cast step={2}>
      <Sheet
        tone="brass"
        d={
          cut(
            wholeHeart({ y: 2.9, size: 6.8 }),
            wholeHeart({ y: 2.7, size: 3.3 }),
          ) +
          polygon([
            [-0.75, 5],
            [0.75, 5],
            [0.75, 7.6],
            [3, 7.6],
            [3, 9.2],
            [0.75, 9.2],
            [0.75, 10],
            [2.4, 10],
            [2.4, 11.4],
            [-0.75, 11.4],
          ])
        }
      />
    </Cast>
  </Paper>
);

/** The lace below the edge. It ends before the threads of the plane, so that those hang
 * from the band. */
const shelf = lace(
  [0, 0],
  [138, 0],
  3.4,
  [6, 7, 8.4, 9.6, 8.6, 9.4, 9, 10, 8.4, 9, 8.6, 8, 7.4],
  0.52,
);
/** The end of the airmail band, folded over the edge. */
function BandEnd() {
  const { to, wide } = BAND;
  const from = to - wide;
  const end: readonly Point[] = [
    [from, 0],
    [to, 0],
    [to, 12.4],
    [to - wide / 2, 9],
    [from, 12.4],
  ];
  const slant = (y: number) =>
    polygon([
      [from, y + 3.4],
      [to, y],
      [to, y + 2],
      [from, y + 5.4],
    ]);
  return (
    <Cast step={2}>
      <Sheet tone="ivory" d={polygon(end)} />
      <Sheet tone="cranberry" edge={0} d={slant(0.6)} />
      <Sheet tone="air" edge={0} d={slant(4.4)} />
    </Cast>
  );
}

export const ChatHang = () => (
  <Hang className={PAPER}>
    <Paper viewBox="0 0 320 16">
      <Cast step={2}>
        <Sheet
          tone="lace"
          d={cut(
            shelf.d,
            ...shelf.middles.map(([x, y]) => disc(x, y - 0.2, 0.85)),
          )}
        />
      </Cast>
      <BandEnd />
    </Paper>
    {/* Over the heart of the ribbon, and in the narrow cut between the threads. Its
        place gives the key its pace: at 3 and 1 it keeps step with the bud beside it. */}
    <Hanging x={61.8} y={3.0625} thread={0.9375} swing={5} sway={9.6}>
      <Key />
    </Hanging>
    <Hanging x={98} y={4} thread={2.6} swing={5} sway={13}>
      <Paper viewBox="-4 -1 8 10">
        <Cast step={2}>
          <Fold tone="cranberry" {...heart({ y: 2.2, size: 8, open: 0.86 })} />
        </Cast>
      </Paper>
    </Hanging>
  </Hang>
);

/** The left wing of the composer: the lamp of the picture in small, with its climbing
 * rose. The scenes draw it once more in front of their puppets, so it brings its own
 * colours. */
const WING = { x: 25, high: 24.6 };
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand
      width={230}
      life={
        <>
          <SmallFlame {...WING} candle="wing lamp" />
          <Nod x={20} y={-2} box="-4 -20 26 24" swing={2.4} sway={3}>
            <Stem
              line={[
                [0, 0],
                [4.4, -4.4],
                [7.8, -8],
                [9.6, -11],
              ]}
              thick={1.2}
            />
            <Leaves at={[[6, -6, 78, 6.6]]} />
            <Bud x={9.2} y={-10} turn={16} size={6.4} />
          </Nod>
        </>
      }
    >
      <Stem
        line={[
          [36, 0],
          [58, -2.2],
          [86, -0.8],
          [116, -2.4],
          [146, -0.8],
          [172, -2],
        ]}
        thick={1.5}
        thin={0.7}
      />
      <Leaves
        at={[
          [56, -1.9, 74, 9],
          [78, -1.2, 84, 8],
          [113, -2.2, 64, 8],
          [132, -1.6, 82, 7.6],
          [146, -1, 66, 7],
          [171, -1.9, 82, 7],
        ]}
      />
      <Leaves
        at={[
          [14, -8, -26, 13],
          [35, -6, 30, 13],
          [10, -4, -64, 12],
          [37, -4, 62, 13],
        ]}
      />
      <SmallLamp {...WING} />
    </Stand>
    <Stand width={230}>
      <Leaves
        at={[
          [12, 0.6, -84, 12],
          [11, 0.6, -44, 10],
          [38, 0.6, 82, 13],
          [35, 0.6, 38, 10],
          [24, 0.6, 6, 8],
        ]}
      />
      <Rose x={15.4} y={-8} r={6.4} turn={-10} />
      <Rose x={35.4} y={-5.8} r={5} turn={30} />
    </Stand>
  </Rim>
);

/** Ink and a quill: this is where letters are written. The feather stands loosely in the
 * bottle, which lies over its foot. */
const Feather = () => {
  const own = turned({ x: 0, y: 0, turn: 30 });
  const p = (across: number, along: number) =>
    own(across, -along)
      .map((value) => value.toFixed(2))
      .join(" ");
  return (
    <Hanging x={118} y={-9} thread={0} swing={-3} sway={-4}>
      <Paper viewBox="-6 -20 24 24">
        <Cast step={1}>
          <Fold
            tone="sheet"
            lit={`M${p(0, 1)}L${p(-1.4, 3)}C${p(-3.8, 6)} ${p(-3.4, 12)} ${p(-0.4, 17.6)}L${p(0, 17)}Z`}
            shade={`M${p(0, 1)}L${p(0, 17)}L${p(-0.4, 17.6)}C${p(3, 14)} ${p(3.4, 10.4)} ${p(2.2, 8)}L${p(3.2, 7.4)}C${p(2.8, 5.4)} ${p(1.6, 4)} ${p(1, 2.4)}Z`}
          />
          <Line tone="honey" width={0.9} d={`M${p(0, -3)}L${p(-0.1, 14)}`} />
        </Cast>
      </Paper>
    </Hanging>
  );
};
const InkBottle = () => (
  <Cast step={1}>
    <Sheet
      tone="iron"
      d="M111.4 1C110.2-1.6 110.2-5 113.6-6.6L114.8-7.2V-9.4H114V-11.2H122V-9.4H121.2V-7.2L122.4-6.6C125.8-5 125.8-1.6 124.6 1Z"
    />
    <Sheet
      tone="ivory"
      edge={0}
      d={card({ x: 118, y: -3, width: 7.6, height: 4, round: 0.7 })}
    />
    <Sheet
      tone="cranberry"
      edge={0}
      d={wholeHeart({ x: 118, y: -3, size: 3 })}
    />
  </Cast>
);

export const Composer = () => (
  <>
    <Rim className={PAPER}>
      <Stand
        width={0}
        life={
          <LampHalo candle="wing lamp" x={WING.x} y={-13.6} size={[50, 23]} />
        }
      >
        {null}
      </Stand>
    </Rim>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand side="right" width={150} life={<Feather />}>
        <Stem
          line={[
            [20, 0.6],
            [44, -1.8],
            [70, -0.6],
            [94, -1.8],
            [106, 0],
          ]}
          thick={0.7}
          thin={1.4}
        />
        <Leaves
          at={[
            [26, -0.6, -78, 7],
            [48, -1.7, -64, 8],
            [68, -0.9, -80, 7.4],
            [88, -1.5, -60, 9],
          ]}
        />
      </Stand>
      <Stand side="right" width={150}>
        <InkBottle />
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--valentines-tint)"
    line="var(--valentines-line)"
  />
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={128}>
      <Stem
        line={[
          [4, 0.6],
          [24, -2.6],
          [52, -1.4],
          [80, -2.6],
          [102, -1.2],
        ]}
        thick={1.5}
      />
      <Leaves
        at={[
          [14, -1.7, -62, 8.6],
          [24, -2.5, 82, 9],
          [56, -1.6, 66, 8.6],
          [74, -2.3, 86, 8],
          [88, -2.2, 60, 7],
          [101, -1.4, 84, 7],
        ]}
      />
      <Bud x={40} y={-1.6} turn={62} size={10} />
    </Stand>
  </Rim>
);

/** The letter that everything is about, as a pin. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <SealedLetter x={14} y={14.4} width={25} height={17.4} turn={-6} />
  </Emblem>
);

/** A message's avatar is so round that its corners end at 4 and 32: a rose and a heart
 * further out would be cut. */
export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Leaves
      at={[
        [27.6, 32.3, -87, 6.8],
        [32.3, 27.6, -3, 6.6],
      ]}
    />
    <Rose x={29.4} y={29.6} r={3.5} turn={14} />
    <Cast step={1}>
      <Fold
        tone="cranberry"
        {...heart({ x: 6.6, y: 6.7, turn: -14, size: 3.9 })}
      />
    </Cast>
  </Mat>
);
