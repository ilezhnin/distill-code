// The small paper on the app's edges: a bamboo fence with lashed poles, a veranda with a
// wind bell on the sidebar, tiny wishes below the panel, and the family of the composer,
// the toast and the avatar.
import {
  Cast,
  cut,
  disc,
  Emblem,
  Firelight,
  Fold,
  Glow,
  grass,
  Hang,
  hill,
  Line,
  Mat,
  Paper,
  Pivot,
  type Point,
  polygon,
  Rim,
  rope,
  Sheet,
  Stand,
  star,
  stone,
  ToastTint,
} from "../../kit";
import { blade, bunch, cane, join } from "./bamboo";
import { kiriko } from "./kiriko";
import { Bending, Blown, Tied } from "./wind";
import { chain, Skin } from "./wishes";

const PAPER = "tanabata-paper";

/** Moss on an edge: its foot fills the last row, and both ends run out flat. */
const Moss = ({
  tone = "moss",
  crest,
}: {
  tone?: "moss" | "moss-far";
  crest: readonly Point[];
}) => (
  <Cast step={1}>
    <Sheet tone={tone} d={hill(crest, 1)} />
  </Cast>
);

/** A straight piece of bamboo. */
const stick = (from: Point, to: Point, thick: number) =>
  cane({ line: [from, to], thick, thin: thick * 0.92, joint: [15, 13] });

/** A lattice fence: two poles across, uprights by turns behind and in front of them,
 * and a dark lashing on every crossing. */
function Fence({
  from,
  to,
  height,
  step = 10,
}: {
  from: number;
  to: number;
  height: number;
  step?: number;
}) {
  const count = Math.round((to - from) / step);
  const uprights = Array.from({ length: count + 1 }, (_, index) => ({
    x: from + ((to - from) * index) / count,
    top: height * (index % 2 ? 0.88 : 1),
  }));
  const rails = [0.3, 0.68].map((share) => height * share);
  const upright = (odd: number) =>
    join(
      ...uprights
        .filter((_, index) => index % 2 === odd)
        .map(({ x, top }) => stick([x, 1], [x, -top], 2.5)),
    );
  const lashings = uprights
    .flatMap(({ x }) =>
      rails.map((up) => {
        const [top, foot] = [-up - 1.2, -up + 1.2];
        return `M${x - 1.2} ${top}L${x + 1.2} ${foot}M${x + 1.2} ${top}L${x - 1.2} ${foot}`;
      }),
    )
    .join("");
  return (
    <Cast step={1}>
      <Fold tone="cane" edge={0.35} {...upright(1)} />
      <Fold
        tone="cane"
        edge={0.35}
        {...join(
          ...rails.map((up) => stick([from - 4, -up], [to + 4, -up], 2.2)),
        )}
      />
      <Fold tone="cane" edge={0.35} {...upright(0)} />
      <Line tone="lash" width={0.75} d={lashings} />
    </Cast>
  );
}

/** A young cane, almost straight, with hands of leaves that hang down and out. No hand
 * grows above 0.85: a bow with a crown at its tip is a palm. */
function Shoot({
  x,
  height,
  lean,
  thick = 2,
  hands,
  tone = "leaf",
}: {
  x: number;
  height: number;
  /** How far the tip stands beside the foot, in px. */
  lean: number;
  thick?: number;
  /** Where the leaves grow: `[share, turn, length]`. */
  hands: readonly (readonly [number, number, number])[];
  tone?: "leaf" | "leaf-lamp" | "leaf-far";
}) {
  const stem = cane({
    line: [
      [x, 1],
      [x + lean * 0.3, height * -0.48],
      [x + lean, -height],
    ],
    thick,
    thin: thick * 0.5,
    joint: [8, 6],
  });
  return (
    <Cast step={1}>
      <Fold
        tone={tone === "leaf-far" ? "cane-far" : "cane"}
        edge={0.35}
        {...stem}
      />
      <Fold
        tone={tone}
        edge={0.4}
        {...join(
          ...hands.map(([share, turn, length], index) => {
            const node = stem.at(share);
            return bunch({
              x: node.x,
              y: node.y,
              turn,
              reach: 2.4,
              count: 3,
              length,
              fan: 96,
              seed: `${x} ${index}`,
            }).leaves;
          }),
        )}
      />
    </Cast>
  );
}

/** Leaves that lie on an edge: `[x, turn, length]`. */
const Fallen = ({
  y = -1.4,
  leaves,
}: {
  y?: number;
  leaves: readonly (readonly [number, number, number])[];
}) => (
  <Cast step={1}>
    <Fold
      tone="leaf"
      edge={0.4}
      {...join(
        ...leaves.map(([x, turn, length]) =>
          blade({ x, y, turn, length, width: length * 0.2, droop: 0.12 }),
        ),
      )}
    />
  </Cast>
);

const tuft = (x: number, height: number, seed: string) =>
  grass({ x, base: 1, width: 7, height, blades: 5, thick: 1.4, seed });

/** Where the strip of the wind bell is tied, below its glass. */
const BELL = [56, -7.4] as const;
/** The strip catches the wind, and the bell above it rings. It is so short that it has
 * to swing far. */
const BellStrip = () => (
  <Blown x={BELL[0]} y={BELL[1]} rest={12} swing={14} sway={13}>
    <Paper viewBox="-3 0 6 8">
      <Line tone="thread" width={0.6} d="M0 0V1.6" />
      <Sheet
        tone="rose"
        edge={0}
        d={polygon([
          [-1.1, 1.2],
          [1.1, 1.2],
          [1.1, 5.7],
          [-1.1, 5.7],
        ])}
      />
    </Paper>
  </Blown>
);

const [LEFT, RIGHT] = [26, 104];
const [DECK, EAVES] = [-3.4, -13];
const door = (from: number, to: number) =>
  polygon([
    [from, EAVES],
    [to, EAVES],
    [to, DECK],
    [from, DECK],
  ]);
const beam = (x: number, width: number, top: number, foot: number) =>
  polygon([
    [x, top],
    [x + width, top],
    [x + width, foot],
    [x, foot],
  ]);
const room = door(LEFT + 2, RIGHT - 2);

/** The light behind the paper doors and in the open room between them. */
const Lit = () => (
  <Firelight room="veranda">
    <Paper viewBox="0 -18 230 19">
      <Sheet tone="room" edge={0} d={room} />
      <Sheet
        tone="shoji"
        edge={0}
        d={door(LEFT + 40, LEFT + 57) + door(LEFT + 58.4, RIGHT - 3)}
      />
    </Paper>
  </Firelight>
);

/** A veranda on short legs: the paper doors are lit, a blind is half way down, and a
 * wind bell hangs from the eaves. It stands around its light. */
function Veranda() {
  const slats = [0, 1, 2, 3, 4]
    .map((row) => `M${LEFT + 3} ${EAVES + 1.2 + row * 1.25}H${LEFT + 21}`)
    .join("");
  return (
    <>
      <Line
        tone="wood"
        width={0.6}
        d={[45.6, 51.3, 63.8, 69.3]
          .map((x) => `M${LEFT + x} ${EAVES}V${DECK}`)
          .join("")
          .concat(`M${LEFT + 40} ${EAVES + 4.8}H${RIGHT - 3}`)}
      />
      <Line tone="blind" width={0.8} d={slats} />
      <Cast step={1}>
        <Sheet
          tone="wood"
          d={[LEFT + 1, LEFT + 38.6, RIGHT - 3]
            .map((x) => beam(x, 2, EAVES, DECK))
            .join("")}
        />
        <Sheet
          tone="deck"
          d={beam(LEFT - 6, RIGHT - LEFT + 12, DECK, DECK + 1.9)}
        />
        <Cast step={1}>
          <Sheet
            tone="roof"
            d={`M${LEFT - 11} -12.4C${LEFT - 4} -13.4 ${LEFT} -16 ${LEFT + 5} -18H${RIGHT - 5}C${RIGHT} -16 ${RIGHT + 4} -13.4 ${RIGHT + 11} -12.4L${RIGHT + 10} -11.2H${LEFT - 10}Z`}
          />
        </Cast>
        <Line tone="thread" width={0.6} d={`M${BELL[0]} -11.4V${BELL[1]}`} />
        <Sheet
          tone="bell"
          edge={0.4}
          d={`M${LEFT + 27.4} -7.6C${LEFT + 27.2} -11.4 ${LEFT + 32.8} -11.4 ${LEFT + 32.6} -7.6Z`}
        />
      </Cast>
    </>
  );
}

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={230}
      life={
        <>
          <Bending x={9.5} y={1} swing={0} sway={4.4} box={[-6, -21, 20, 3]}>
            <Shoot
              x={7}
              height={12.6}
              lean={1.2}
              thick={1.6}
              hands={[[0.64, 244, 6.5]]}
            />
            <Shoot
              x={11.4}
              height={17.3}
              lean={2.2}
              thick={1.9}
              hands={[
                [0.5, 240, 7],
                [0.82, 244, 8],
              ]}
            />
          </Bending>
          <Lit />
        </>
      }
    >
      <Moss
        tone="moss-far"
        crest={[
          [0, 1],
          [22, -2.6],
          [70, -1.8],
          [126, -3.8],
          [176, -2.2],
          [230, 1],
        ]}
      />
      <Cast step={1}>
        <Sheet
          tone="wood"
          d={[LEFT + 3, 52, 78, RIGHT - 3]
            .map((x) => beam(x - 1.2, 2.4, DECK + 1.8, 1))
            .join("")}
        />
        <Sheet tone="unlit" edge={0} d={room} />
      </Cast>
    </Stand>
    <Stand width={230} life={<BellStrip />}>
      <Veranda />
      <Cast step={1}>
        <Fold
          tone="rock"
          edge={0.4}
          {...stone({ x: 122, base: 1, width: 12, height: 6, seed: "step" })}
        />
        <Sheet
          tone="moss"
          d={tuft(133, 6.4, "a") + tuft(171, 5, "b") + tuft(8, 5.4, "c")}
        />
      </Cast>
      <Moss
        crest={[
          [2, 1],
          [60, -0.8],
          [112, -1.4],
          [150, -2.4],
          [186, -1],
          [222, 1],
        ]}
      />
    </Stand>
    <Stand
      side="right"
      width={120}
      life={
        <Bending x={87.6} y={1} swing={3} sway={4.1} box={[66, -21, 104, 3]}>
          <Shoot
            x={91}
            height={12.4}
            lean={-1.4}
            thick={1.6}
            hands={[[0.66, 114, 8]]}
          />
          <Shoot
            x={85}
            height={17.4}
            lean={-2.4}
            thick={1.9}
            hands={[
              [0.52, 116, 8.6],
              [0.82, 242, 8.6],
            ]}
          />
        </Bending>
      }
    >
      <Moss
        tone="moss-far"
        crest={[
          [0, 1],
          [34, -2],
          [78, -3.6],
          [120, 1],
        ]}
      />
    </Stand>
    <Stand side="right" width={120}>
      <Moss
        crest={[
          [20, 1],
          [66, -1.4],
          [96, -2],
          [116, 1],
        ]}
      />
    </Stand>
  </Rim>
);

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={330}
      life={
        <>
          <Bending x={24} y={1} swing={4} sway={5.2} box={[8, -18, 34, 3]}>
            <Shoot
              x={24}
              height={14.4}
              lean={1.6}
              thick={1.9}
              hands={[[0.64, 246, 9.6]]}
            />
          </Bending>
          <Bending x={34} y={1} swing={3.4} sway={4.4} box={[24, -21, 54, 3]}>
            <Shoot
              x={38}
              height={12.8}
              lean={2.2}
              thick={1.7}
              tone="leaf-far"
              hands={[[0.66, 112, 8.6]]}
            />
            <Shoot
              x={30.4}
              height={17.7}
              lean={3}
              thick={2.3}
              hands={[
                [0.44, 120, 9.6],
                [0.8, 118, 10],
              ]}
            />
          </Bending>
        </>
      }
    >
      <Moss
        tone="moss-far"
        crest={[
          [2, 1],
          [24, -4],
          [70, -5.6],
          [120, -3.4],
          [180, -4.2],
          [240, -2],
          [326, 1],
        ]}
      />
    </Stand>
    <Stand width={330}>
      <Fence from={56} to={116} height={15.4} step={12} />
      <Shoot
        x={135}
        height={10.6}
        lean={1.6}
        thick={1.6}
        tone="leaf-lamp"
        hands={[[0.68, 114, 7.6]]}
      />
      <Shoot
        x={129}
        height={15.4}
        lean={2}
        thick={1.9}
        tone="leaf-lamp"
        hands={[
          [0.5, 244, 8],
          [0.8, 118, 8.6],
        ]}
      />
      <Cast step={1}>
        <Fold
          tone="rock"
          edge={0.4}
          {...stone({ x: 148, base: 1, width: 15, height: 7, seed: "garden" })}
        />
        <Sheet
          tone="moss"
          d={
            tuft(50, 7, "d") +
            tuft(140, 5.6, "e") +
            tuft(160, 6, "f") +
            tuft(214, 4.6, "g")
          }
        />
      </Cast>
      <Moss
        crest={[
          [6, 1],
          [36, -2],
          [92, -1],
          [140, -2.6],
          [204, -1.8],
          [262, -1.2],
          [318, 1],
        ]}
      />
    </Stand>
    <Stand
      side="right"
      width={170}
      life={
        <Bending x={122} y={1} swing={3} sway={4.4} box={[100, -21, 140, 3]}>
          <Shoot
            x={126}
            height={12.6}
            lean={-1.6}
            thick={1.7}
            hands={[[0.64, 114, 8.6]]}
          />
          <Shoot
            x={119.6}
            height={17.3}
            lean={-2.6}
            thick={2.1}
            hands={[
              [0.5, 118, 9],
              [0.82, 242, 9.4],
            ]}
          />
        </Bending>
      }
    >
      <Moss
        tone="moss-far"
        crest={[
          [0, 1],
          [44, -2],
          [100, -4],
          [142, -2],
          [170, 1],
        ]}
      />
      <Fence from={66} to={102} height={11} step={12} />
    </Stand>
    <Stand side="right" width={170}>
      <Moss
        crest={[
          [20, 1],
          [64, -1.6],
          [116, -2.6],
          [160, 1],
        ]}
      />
    </Stand>
  </Rim>
);

/** A wish as long as the strip below the edge allows, with one hole. */
function tag(x: number, y: number, length: number, lean: number) {
  const width = 4;
  const p = (across: number, down: number): Point => [
    x + across * width - lean * down,
    y + down * length,
  ];
  return cut(
    polygon([p(-0.5, 0), p(0.5, 0), p(0.5, 0.94), p(-0.5, 1)]),
    polygon([p(0, 0.34), p(0.24, 0.52), p(0, 0.72), p(-0.24, 0.52)]),
  );
}
const Tag = ({ tone, length }: { tone: string; length: number }) => (
  <Cast step={2}>
    <Sheet tone={tone} edge={0.4} d={tag(0, 0, length, 0.7)} />
  </Cast>
);
type Tags = readonly (readonly [share: number, tone: string, length: number])[];

/** Two threads with wishes below the edge. On the long one each wish sways alone, and
 * the short one swings with all of its wishes. */
const long = rope([34, -0.5], [156, -0.5], 4);
const longTags: Tags = [
  [0.12, "indigo", 11.4],
  [0.24, "honey", 12.6],
  [0.74, "cream", 12.4],
  [0.88, "violet", 10.6],
];
const SHORT = 316;
const short = rope([-36, -0.5], [36, -0.5], 3);
const shortTags: Tags = [
  [0.24, "honey", 11],
  [0.42, "indigo", 13],
  [0.8, "rose", 11],
];
const Thread = ({ d }: { d: string }) => (
  <Cast step={2}>
    <Line tone="thread" width={0.8} d={d} />
  </Cast>
);
const CHAIN = 217;
const rings = chain([-45, 0.5], [45, 0.5], 9, 6.4);

/** The lantern of the picture once more: a narrow window has no room for the big one.
 * It hangs from the middle of the first garland. */
const SMALL = { x: 95, y: 3.2 };
const small = kiriko(6);
/** Its light is flat, because the slot ends 17 px below the edge. */
const SmallLight = () => (
  <Pivot x={SMALL.x} y={SMALL.y + 6.2}>
    <Glow
      color="var(--tanabata-violet)"
      x={0}
      y={0}
      size={[112, 17]}
      strength={0.9}
    />
    <Glow
      color="var(--tanabata-rose)"
      x={0}
      y={0}
      size={[68, 17]}
      strength={0.9}
    />
  </Pivot>
);
const SMALL_VIEW = "-9 0 18 17";
/** Its light wavers over what it leaves when the candle burns low, and takes the glow
 * around it along. */
const SmallLantern = () => (
  <Blown {...SMALL} rest={4.2} swing={5} sway={6.4}>
    <Paper viewBox={SMALL_VIEW} className="tanabata-lamp">
      <g transform="translate(0 6.2)">
        <Skin box={small} low />
      </g>
    </Paper>
    <Firelight flame="small lantern">
      <Pivot x={0} y={6.2}>
        <Glow
          color="var(--tanabata-apricot)"
          x={0}
          y={0}
          size={[34, 17]}
          strength={1}
        />
      </Pivot>
      <Paper viewBox={SMALL_VIEW} className="tanabata-lamp">
        <Cast step={1}>
          <g transform="translate(0 6.2)">
            <Skin box={small} />
          </g>
        </Cast>
      </Paper>
    </Firelight>
    <Paper viewBox={SMALL_VIEW} className="tanabata-lamp">
      <Cast step={1}>
        <Line tone="cap" width={1.2} d="M0 0V2.4" />
        <Line
          tone="link"
          width={0.9}
          d="M-2.6 10.4L-3 12.6M2.6 10.4L2.2 12.6"
        />
        <Line tone="rose" width={1.3} d="M0 10.8C-.7 12 .6 12.6-.1 13.7" />
      </Cast>
    </Paper>
  </Blown>
);

export const ChatHang = () => (
  <Hang className={PAPER}>
    <SmallLight />
    <Paper viewBox="0 0 372 17">
      <Thread d={long.d} />
    </Paper>
    {longTags.map(([share, tone, length]) => {
      const { x, y } = long.at(share);
      return (
        <Blown
          key={share}
          x={Number(x.toFixed(1))}
          y={Number((y + 0.4).toFixed(1))}
          swing={2.6}
          sway={1 + 62 / length}
        >
          <Paper viewBox="-14 -1 20 16">
            <Tag tone={tone} length={length} />
          </Paper>
        </Blown>
      );
    })}
    <Tied x={CHAIN} y={0} swing={0.4} sway={0.68}>
      <Paper viewBox="-52 -4 104 21">
        <Cast step={2}>
          {rings.map(({ d, flat }) => (
            <Sheet key={d} tone={flat ? "rose" : "link"} edge={0.3} d={d} />
          ))}
        </Cast>
      </Paper>
    </Tied>
    <Tied x={SHORT} y={0} swing={0.4} sway={0.55}>
      <Paper viewBox="-40 -1 80 18">
        <Thread d={short.d} />
        {shortTags.map(([share, tone, length]) => {
          const { x, y } = short.at(share);
          return (
            <g key={share} transform={`translate(${x} ${y + 0.4})`}>
              <Tag tone={tone} length={length} />
            </g>
          );
        })}
      </Paper>
    </Tied>
    <SmallLantern />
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
          <Bending x={7.6} y={1} swing={1.2} sway={3.2} box={[-6, -25, 18, 3]}>
            <Shoot
              x={7.6}
              height={21}
              lean={2}
              thick={1.9}
              hands={[[0.66, 244, 8.4]]}
            />
          </Bending>
          <Bending x={14} y={1} swing={2.4} sway={3.4} box={[6, -29, 34, 3]}>
            <Shoot
              x={17}
              height={17.4}
              lean={2.4}
              thick={1.7}
              tone="leaf-far"
              hands={[[0.62, 112, 8]]}
            />
            <Shoot
              x={12}
              height={24.6}
              lean={3}
              thick={2.3}
              hands={[
                [0.56, 122, 10],
                [0.84, 118, 10.5],
              ]}
            />
          </Bending>
        </>
      }
    >
      <Moss
        tone="moss-far"
        crest={[
          [0, 1],
          [14, -4],
          [40, -5],
          [82, -3],
          [150, -2],
          [226, -2.4],
          [298, 1],
        ]}
      />
    </Stand>
    <Stand width={300}>
      <Fence from={24} to={46} height={11.4} step={11} />
      <Cast step={1}>
        <Sheet tone="moss" d={tuft(5, 6, "h") + tuft(50, 4.4, "i")} />
      </Cast>
      <Moss
        crest={[
          [2, 1],
          [22, -2],
          [54, -2.8],
          [104, -1.2],
          [182, -1.6],
          [264, 1],
        ]}
      />
    </Stand>
  </Rim>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand side="right" width={240}>
        <Moss
          tone="moss-far"
          crest={[
            [0, 1],
            [70, -1.4],
            [134, -2.2],
            [182, -4.4],
            [214, -3],
            [240, 1],
          ]}
        />
        <Fallen
          y={-2}
          leaves={[
            [186, 292, 15],
            [187, 66, 14],
            [186, 326, 11],
            [188, 34, 10],
            [184, 262, 13],
          ]}
        />
        <Moss
          crest={[
            [40, 1],
            [110, -1],
            [164, -1.8],
            [204, -2],
            [234, 1],
          ]}
        />
      </Stand>
    </Rim>
  </>
);

/** Toasts lie over the lantern. The dark card is clear glass, so it gets a sheet of its
 * own, or the light burns through the text. */
export const ToastCard = () => (
  <>
    <span className="tanabata-card" />
    <ToastTint
      className={PAPER}
      tint="var(--tanabata-tint)"
      line="var(--tanabata-line)"
    />
  </>
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={128}>
      <Moss
        tone="moss-far"
        crest={[
          [0, 1],
          [14, -2.4],
          [42, -3.2],
          [86, -1.4],
          [128, 1],
        ]}
      />
      <Fallen
        y={-1}
        leaves={[
          [31, 290, 13],
          [32, 72, 14],
          [31, 322, 9],
          [32, 36, 9.6],
        ]}
      />
      <Moss
        crest={[
          [4, 1],
          [34, -1.4],
          [70, -1],
          [112, 1],
        ]}
      />
    </Stand>
  </Rim>
);

/** A wish with a star in it, on a sprig of bamboo. */
const twig = cane({
  line: [
    [27.4, 9.4],
    [20, 5.4],
    [11, 3.6],
    [3, 5.2],
  ],
  thick: 2,
  thin: 1,
  joint: [8.4, 7],
});
const hole = star({ x: 15.9, y: 16.6, r: 5, points: 4, inner: 0.36, turn: -5 });
const back = polygon([
  [12, 10],
  [20.4, 9.2],
  [21, 23],
  [12.4, 24],
]);
const face = cut(
  polygon([
    [10.8, 7.8],
    [20.2, 7],
    [21.8, 26.2],
    [12, 27.2],
  ]),
  hole.lit + hole.shade,
);
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Line tone="thread" width={0.9} d="M15.4 4V8.6" />
    <Cast step={2}>
      <Sheet tone="honey" edge={0} d={back} />
      <Sheet tone="rose" d={face} />
    </Cast>
    <Cast step={1}>
      <Fold tone="cane" edge={0.4} {...twig} />
      <Fold
        tone="leaf"
        edge={0.5}
        {...join(
          blade({ x: 5.6, y: 4.6, turn: 214, length: 13, width: 3.6 }),
          blade({ x: 5, y: 4.6, turn: 186, length: 10.6, width: 3.2 }),
          blade({ x: 4.4, y: 4.8, turn: 240, length: 5, width: 2 }),
          blade({ x: 23.4, y: 6.8, turn: 152, length: 10.4, width: 3.2 }),
        )}
      />
    </Cast>
  </Emblem>
);

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Fold
        tone="leaf"
        edge={0.35}
        {...join(
          blade({
            x: 35.6,
            y: 27.4,
            turn: 262,
            length: 14,
            width: 3.4,
            droop: 0.3,
          }),
          blade({
            x: 35.8,
            y: 28.4,
            turn: 232,
            length: 11.4,
            width: 3,
            droop: 0.16,
          }),
          blade({
            x: 35.4,
            y: 28,
            turn: 290,
            length: 10,
            width: 2.8,
            droop: 0.3,
          }),
        )}
      />
    </Cast>
    <Cast step={1}>
      <Fold
        tone="weaver"
        edge={0.3}
        {...star({ x: 6.2, y: 6.4, r: 4.2, points: 4, inner: 0.34, turn: 8 })}
      />
    </Cast>
    <Sheet
      tone="stray"
      edge={0}
      d={disc(12.4, 3.2, 0.7) + disc(3.2, 12.8, 0.6)}
    />
  </Mat>
);
