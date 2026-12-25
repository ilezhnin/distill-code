// The small paper on the app's edges: deep snow with a fence and spruces, the moon and
// the lantern of the picture in small, icicles, the toast and the avatar.
import {
  at,
  Cast,
  clockwise,
  cut,
  disc,
  Emblem,
  Firelight,
  Flame,
  Fold,
  fence,
  Glow,
  Hang,
  halves,
  Mat,
  Paper,
  type Point,
  polygon,
  Rim,
  Sheet,
  Spindrift,
  Stand,
  ToastTint,
} from "../../kit";
import { blob, icicles, spruce, tornCloud, tornHill } from "./shapes";
import { Tree } from "./wood";

const PAPER = "wonderland-paper wonderland-edge";

/** Torn snow on an edge: its foot fills the last row, and both ends run out flat. */
function Drift({
  crest,
  seed,
  tone = "near",
  rough = 0.4,
}: {
  crest: readonly Point[];
  seed: string;
  tone?: string;
  rough?: number;
}) {
  const { fibre, face } = tornHill(crest, 1, { seed, rough, lip: 0.9 });
  return (
    <Cast step={1}>
      <Sheet tone="fibre" edge={0} d={fibre} />
      <Sheet tone={tone} edge={0} d={face} />
    </Cast>
  );
}

/** A spruce of the trim. The snow in front of it covers its foot. The slots cut off
 * what rises more than 18 px above a rim and 25 px above the composer. */
const small = (x: number, height: number, base = -0.8) =>
  spruce({
    x,
    base,
    height,
    width: height * 0.64,
    tiers: height > 20 ? 4 : 3,
  });

const post = halves(
  0,
  "M0 0L-2.3 0L-2.3 -1.6L-1.3 -3L-0.8 -3.6L-0.8 -13.4L-2.4 -13.4L-2.4 -14.2L0 -14.2Z",
  "M0 0L2.3 0L2.3 -1.6L1.3 -3L0.8 -3.6L0.8 -13.4L2.4 -13.4L2.4 -14.2L0 -14.2Z",
);
/** The street lantern of the picture at the size of a rim, 22 px high. Its flame burns
 * in ComposerWing. */
function SmallLantern({ x, base }: { x: number; base: number }) {
  return (
    <g transform={`translate(${x} ${base}) scale(0.88)`}>
      <Cast step={1}>
        <Fold
          tone="iron"
          lit={clockwise(post.lit)}
          shade={clockwise(post.shade)}
        />
        <Sheet
          tone="iron"
          d={polygon([
            [-3.8, -11.9],
            [3.8, -11.9],
            [3.8, -10.9],
            [-3.8, -10.9],
          ])}
        />
        <Sheet
          tone="iron"
          d={polygon([
            [-2.5, -14],
            [-4.6, -21],
            [4.6, -21],
            [2.5, -14],
          ])}
        />
        <Sheet
          tone="pane"
          edge={0}
          d={polygon([
            [-1.8, -14.7],
            [-3.5, -20.6],
            [3.5, -20.6],
            [1.8, -14.7],
          ])}
          lamp={[0, -17.4, 4.6]}
        />
        <Sheet
          tone="iron"
          d={polygon([
            [-5.2, -20.6],
            [-5.2, -21.4],
            [-1.4, -24],
            [-0.7, -24],
            [-0.6, -25.4],
            [0.6, -25.4],
            [0.7, -24],
            [1.4, -24],
            [5.2, -21.4],
            [5.2, -20.6],
          ])}
        />
        <Sheet
          tone="snow"
          edge={0}
          d="M-5.6 -21.2C-5.2 -23.4 -3 -23.8 -1.8 -24.6C-0.8 -25 0.8 -25 1.8 -24.4C3 -23.6 5.2 -23.2 5.6 -21.2C4.4 -20.6 3.4 -21.8 2 -21.6C0.8 -21.4 0.2 -20.4 -1 -20.6C-2.4 -21 -3.6 -20.4 -5.6 -21.2Z"
        />
      </Cast>
    </g>
  );
}

/** A bullfinch as it sits: grey back, black cap, brick breast. */
function Bullfinch({
  x,
  y,
  size = 1,
}: {
  x: number;
  y: number;
  size?: number;
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size})`}>
      <Cast step={1}>
        <Sheet
          tone="bird-back"
          d={`M${at(-3.4, -1.4)}L${at(-6.4, 1.6)}L${at(-5.4, 2)}L${at(-1.6, 0.2)}C${at(0.2, 0)} ${at(1.4, -2)} ${at(1, -4.4)}L${at(-0.6, -6.6)}C${at(-2.6, -6)} ${at(-4, -3.6)} ${at(-3.4, -1.4)}Z`}
        />
        <Sheet
          tone="bird-breast"
          edge={0}
          d={`M${at(-1.8, 0.2)}C${at(0.4, 0.8)} ${at(3, -0.4)} ${at(3.2, -3)}C${at(3.2, -4.4)} ${at(2.4, -5.4)} ${at(1.4, -5.4)}C${at(0.6, -3.4)} ${at(0, -1.4)} ${at(-1.8, 0.2)}Z`}
        />
        <Sheet
          tone="bird-cap"
          edge={0.35}
          d={`M${at(-0.8, -6)}C${at(-0.2, -7.8)} ${at(2.4, -7.8)} ${at(2.9, -6.1)}L${at(4, -5.4)}L${at(2.8, -4.9)}C${at(1.8, -4.4)} ${at(0, -4.8)} ${at(-0.8, -6)}Z`}
        />
      </Cast>
    </g>
  );
}

/** Snow that stayed on posts and rails, as [x, y, half its width]. */
const heaps = (...places: readonly (readonly [number, number, number])[]) =>
  places
    .map(
      ([x, y, half]) =>
        `M${at(x - half, y)}C${at(x - half * 0.96, y - half * 0.66)} ${at(x - half * 0.4, y - half * 0.86)} ${at(x, y - half * 0.8)}C${at(x + half * 0.5, y - half * 0.76)} ${at(x + half * 0.96, y - half * 0.5)} ${at(x + half, y)}Q${at(x, y + half * 0.4)} ${at(x - half, y)}Z`,
    )
    .join("");

const low = {
  seas: [
    blob([
      [79.6, -12.4],
      [83.4, -12.8],
      [85, -10.6],
      [83.2, -9.2],
      [83.8, -7],
      [81.2, -5.4],
      [78.6, -7.4],
      [79.6, -9.6],
    ]),
    disc(88.2, -7.8, 1.3, 1.1),
    disc(86.6, -4.8, 0.7),
  ],
  haze: tornCloud(
    [
      [82, -4.4],
      [90, -5.2],
      [98, -4.7],
      [110, -5.3],
    ],
    2.2,
    { seed: "low", peak: 0.4, rough: 0.3, lip: 0.4 },
  ),
};

/** The moon as it rises: a window without margins shows no other one. */
const LowMoon = () => (
  <>
    <Cast step={1}>
      <Sheet tone="pin-sea" edge={0} d={disc(82, -4, 10)} />
      <Sheet
        tone="pin"
        d={cut(disc(82, -4, 10.2), ...low.seas)}
        lamp={[78, -9, 17]}
      />
    </Cast>
    <Cast step={1}>
      <Sheet tone="fibre" edge={0} d={low.haze.fibre} />
      <Sheet tone="haze" edge={0} d={low.haze.face} />
    </Cast>
  </>
);

/** The meadow: an old fence that the snow has half buried, and who watches it. */
export const SidebarRim = () => (
  <Rim className={PAPER} run="snow">
    <Stand width={250}>
      <Drift
        tone="middle"
        seed="meadow"
        crest={[
          [0, 1],
          [12, -5],
          [34, -7.6],
          [70, -5.4],
          [116, -5.8],
          [168, -2.8],
          [250, 1],
        ]}
      />
      <Tree tree={small(20, 17)} />
      <Cast step={1}>
        <Sheet
          tone="wood"
          d={
            fence({
              from: 42,
              to: 78,
              base: -1,
              height: 13,
              step: 12,
              slat: 3,
              wild: 0.8,
              seed: "left",
            }) +
            fence({
              from: 102,
              to: 126,
              base: -1,
              height: 10.6,
              step: 12,
              slat: 3,
              wild: 1,
              seed: "right",
            })
          }
        />
        <Sheet
          tone="snow"
          d={heaps(
            [42.2, -12.8, 2.7],
            [54, -12.6, 2.5],
            [66.4, -13, 2.7],
            [78.6, -12.2, 2.5],
            [60, -9.6, 3],
            [102, -10.4, 2.6],
            [114.2, -10, 2.5],
            [126, -10.2, 2.5],
          )}
        />
      </Cast>
      <Bullfinch x={114} y={-11.3} size={0.82} />
      <Drift
        seed="meadow front"
        crest={[
          [0, 1],
          [22, -3.4],
          [52, -3.8],
          [88, -2],
          [118, -3.8],
          [164, -1.6],
          [226, 1],
        ]}
      />
    </Stand>
    <span className="wonderland-low-light">
      <Glow
        color="var(--wonderland-low)"
        x={0}
        y={0}
        size={[112, 34]}
        strength={1}
        pulse="breath"
      />
    </span>
    <Stand side="right" width={150}>
      <LowMoon />
      <Tree tree={small(63, 10.6)} depth="-middle" />
      <Tree tree={small(72.6, 15.6)} />
      <Drift
        seed="far end"
        crest={[
          [0, 1],
          [30, -2],
          [62, -3.4],
          [98, -2.2],
          [128, -1],
          [150, 1],
        ]}
      />
    </Stand>
  </Rim>
);

/** The edge of the wood in deep snow. */
export const ChatRim = () => (
  <Rim className={PAPER} run="snow">
    <Stand
      width={330}
      life={
        <Spindrift
          x={52}
          y={-14}
          width={24}
          height={8}
          blow={26}
          fall={5}
          specks={3}
        />
      }
    >
      <Tree tree={small(92, 14, -1.2)} depth="-middle" />
      <Drift
        tone="middle"
        seed="edge"
        crest={[
          [0, 1],
          [8, -6],
          [34, -10],
          [78, -8.4],
          [120, -8.8],
          [180, -5],
          [250, -3.4],
          [330, 1],
        ]}
      />
      <Tree tree={small(56, 17)} />
      <Tree tree={small(72, 14)} />
      <Tree tree={small(158, 15)} />
      <Drift
        seed="edge front"
        crest={[
          [0, 1],
          [16, -4.6],
          [46, -6.4],
          [92, -3.4],
          [140, -5.2],
          [200, -2.2],
          [250, -2.8],
          [310, 1],
        ]}
      />
    </Stand>
    <Stand side="right" width={180}>
      <Drift
        seed="clearing"
        tone="middle"
        crest={[
          [0, 1],
          [40, -2.6],
          [96, -6],
          [150, -2.4],
          [180, 1],
        ]}
      />
      <Tree tree={small(106, 14)} />
      <Drift
        seed="clearing front"
        crest={[
          [10, 1],
          [60, -1.6],
          [110, -3.4],
          [170, 1],
        ]}
      />
    </Stand>
  </Rim>
);

const overhang = tornHill(
  [
    [0, 0.6],
    [18, 4.4],
    [40, 6.2],
    [66, 3.6],
    [96, 1.4],
    [118, 3.4],
    [136, 5],
    [160, 2.4],
    [200, 1],
    [226, 2.2],
    [240, 3.4],
    [262, 1.4],
    [330, 0.4],
  ],
  0,
  { seed: "overhang", rough: 0.34, lip: -0.9 },
);

/** The snow leans over the panel's edge, and what melted froze again. */
export const ChatHang = () => (
  <Hang className={PAPER}>
    <Paper viewBox="0 0 340 16">
      <Cast step={1}>
        <Fold
          tone="ice"
          edge={0}
          {...icicles(
            [17, 10, 3.6],
            [24.6, 15.4, 4.2],
            [32, 9, 3.2],
            [44, 12.6, 3.8],
            [51, 7.4, 2.8],
            [127, 8.4, 3.2],
            [134.4, 14, 4],
            [142, 8, 3],
            [238, 9, 3.2],
            [244.6, 6, 2.6],
          )}
        />
      </Cast>
      <Cast step={1}>
        <Sheet tone="lip" edge={0} d={overhang.fibre} />
        <Sheet tone="over" edge={0} d={overhang.face} />
      </Cast>
    </Paper>
  </Hang>
);

/** The left wing also plays in front of the puppets, so it is one of its own. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <span className="wonderland-wing-light">
      <Firelight flame="wing lantern">
        <Glow
          color="var(--wonderland-lamp)"
          x={0}
          y={0}
          size={[46, 23]}
          strength={1}
        />
      </Firelight>
    </span>
    <Stand
      width={300}
      life={
        <>
          <Flame x={36} y={-14.9} height={4.6} name="wing lantern">
            <Sheet
              tone="blaze"
              edge={0}
              d={disc(0, -1.8, 6)}
              lamp={[0, -1.8, 6]}
            />
          </Flame>
          <Firelight flame="wing lantern">
            <Paper viewBox="22 -4 30 5">
              <Sheet
                tone="pool"
                edge={0}
                d={disc(37, -1.7, 15, 1.9)}
                lamp={[37, -1.7, 15]}
              />
            </Paper>
          </Firelight>
          <Spindrift
            x={9}
            y={-19}
            width={11}
            height={11}
            blow={22}
            fall={6}
            specks={3}
          />
        </>
      }
    >
      <Drift
        tone="middle"
        seed="wing"
        crest={[
          [0, 1],
          [8, -6],
          [26, -7.6],
          [50, -4.6],
          [84, -3.2],
          [140, -2.4],
          [220, -1.2],
          [300, 1],
        ]}
      />
      <Tree tree={small(14, 23)} />
      <SmallLantern x={36} base={-1.6} />
      <Drift
        seed="wing front"
        crest={[
          [0, 1],
          [18, -3],
          [38, -4],
          [64, -2],
          [100, -1.4],
          [150, -2],
          [270, 1],
        ]}
      />
    </Stand>
  </Rim>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand side="right" width={150}>
        <Drift
          tone="middle"
          seed="composer end"
          crest={[
            [0, 1],
            [40, -2.4],
            [96, -4.6],
            [134, -3],
            [150, 1],
          ]}
        />
        <Tree tree={small(118, 14)} />
        <Tree tree={small(106, 9)} />
        <Drift
          seed="composer end front"
          crest={[
            [16, 1],
            [70, -1.6],
            [120, -2.2],
            [146, 1],
          ]}
        />
      </Stand>
    </Rim>
  </>
);

/** Toasts lie over the northern light. The dark card is clear glass, so it gets a sheet
 * of its own, or the light burns through the text. */
export const ToastCard = () => (
  <>
    <span className="wonderland-card" />
    <ToastTint
      className={PAPER}
      tint="var(--wonderland-toast)"
      line="var(--wonderland-toast-line)"
    />
  </>
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={176}>
      <Drift
        tone="middle"
        seed="toast"
        crest={[
          [0, 1],
          [9, -4],
          [28, -6],
          [56, -4.6],
          [104, -2.6],
          [176, 1],
        ]}
      />
      <Drift
        seed="toast front"
        crest={[
          [1, 1],
          [22, -2.8],
          [48, -3],
          [84, -1.2],
          [142, 1],
        ]}
      />
    </Stand>
    <Stand side="right" width={84}>
      <Drift
        seed="toast end"
        crest={[
          [0, 1],
          [36, -1.8],
          [64, -2.8],
          [84, 1],
        ]}
      />
    </Stand>
  </Rim>
);

const pin = {
  seas: [
    blob([
      [10, 5],
      [13.6, 4.4],
      [15, 6.8],
      [12.8, 9],
      [12.6, 11],
      [14, 13.4],
      [11.8, 15],
      [9, 12.8],
      [7.2, 10.8],
      [7.4, 7.6],
    ]),
    blob([
      [17.6, 5.8],
      [20, 6.2],
      [20.4, 8.8],
      [22.8, 11],
      [22, 13.2],
      [19.6, 12.6],
      [17.8, 9.8],
    ]),
  ],
  haze: tornCloud(
    [
      [7, 18.4],
      [14, 17.4],
      [20, 17.9],
      [28, 17],
    ],
    3.6,
    { seed: "pin", peak: 0.5, rough: 0.36, lip: 0.55 },
  ),
  snow: tornHill(
    [
      [1.4, 27.4],
      [5, 24.8],
      [11, 23.8],
      [18, 25],
      [25.6, 27.4],
    ],
    27.6,
    { seed: "pin snow", rough: 0.3, lip: 0.6 },
  ),
};

/** The moon over two spruces. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Cast step={2}>
      <Sheet tone="pin-line" edge={0} d={disc(15.4, 11.6, 11)} />
      <Sheet tone="pin-sea" edge={0} d={disc(15.4, 11.6, 10.2)} />
      <Sheet
        tone="pin"
        d={cut(disc(15.4, 11.6, 10.4), ...pin.seas)}
        lamp={[11, 6, 18]}
      />
    </Cast>
    <Cast step={1}>
      <Sheet tone="fibre" edge={0} d={pin.haze.fibre} />
      <Sheet tone="haze" edge={0} d={pin.haze.face} lamp={[16, 14, 12]} />
    </Cast>
    <Tree
      tree={spruce({ x: 13.4, base: 26, height: 9.4, width: 6, tiers: 3 })}
    />
    <Tree tree={spruce({ x: 7, base: 26, height: 15, width: 9, tiers: 3 })} />
    <Cast step={1}>
      <Sheet tone="fibre" edge={0} d={pin.snow.fibre} />
      <Sheet tone="near" edge={0} d={pin.snow.face} />
    </Cast>
  </Emblem>
);

const matSnow = tornHill(
  [
    [-1, 31],
    [6, 30.4],
    [12, 33.2],
    [22, 34.4],
    [37, 34],
  ],
  37,
  { seed: "mat", rough: 0.34, lip: 0.5 },
);

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Tree tree={spruce({ x: 4.8, base: 33, height: 12, width: 7, tiers: 3 })} />
    <Cast step={1}>
      <Sheet tone="fibre" edge={0} d={matSnow.fibre} />
      <Sheet tone="near" edge={0} d={matSnow.face} />
    </Cast>
  </Mat>
);
