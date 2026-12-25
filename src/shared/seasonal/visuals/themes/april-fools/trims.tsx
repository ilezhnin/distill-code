// The small paper on the app's edges. On the chat one stretch of the lawn is mounted
// upside down, and the tape says that somebody meant it. The sidebar shows what nobody
// should see: the backs of the stage flats. The composer has the lamp and its whale in
// small.
import { type CSSProperties, useId } from "react";
import {
  blossom,
  Cast,
  curve,
  cut,
  disc,
  Emblem,
  Fold,
  type Folded,
  frame,
  Glow,
  Hang,
  hill,
  leaf,
  Line,
  Mat,
  Paper,
  type Point,
  polygon,
  Rim,
  Sheet,
  Stand,
  star,
  ToastTint,
} from "../../kit";
import {
  bar,
  between,
  coil,
  fishTail,
  paperFish,
  placed,
  tape,
  turf,
  upsideDown,
} from "./shapes";
import { Shadow } from "./whale";

const PAPER = "fools-paper";

/** A stretch of lawn on the edge. `crest` is its soil and `tall` its blades, both as
 * heights at some places. */
const lawn = (
  seed: string,
  crest: readonly Point[],
  tall: readonly Point[],
  step = 4.6,
) =>
  turf(crest[0][0], crest[crest.length - 1][0], 1, {
    crest: between(crest.map(([x, y]): Point => [x, -y])),
    tall: between(tall),
    step,
    seed,
  });

interface DaisyShape {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly turn: number;
}

/** A daisy: nine narrow petals and a lemon heart. */
const Daisy = ({ x, y, r, turn }: DaisyShape) => (
  <Cast step={1}>
    <Fold
      tone="daisy"
      {...blossom({ x, y, turn, r, petals: 9, width: r * 0.62, notch: 0 })}
    />
    <Sheet tone="lemon" edge={0} d={disc(x, y, r * 0.34)} />
  </Cast>
);

/** The spring of a jack in the box, mostly without the jack. */
const Spring = ({
  x,
  high,
  turn,
}: {
  x: number;
  high: number;
  turn: number;
}) => (
  <Cast step={1}>
    <Line
      tone="plum"
      width={1.2}
      d={placed(
        coil(0, 0, high, {
          turns: Math.round(high / 4),
          foot: 2.6 + high / 9,
          top: 1.6 + high / 12,
        }),
        x,
        0.6,
        1,
        turn,
      )}
    />
  </Cast>
);

/** The paper fish, or only its tail. */
const Fish = ({
  cut: { lit, shade } = paperFish,
  x,
  y,
  size,
  turn,
}: {
  cut?: Folded;
  x: number;
  y: number;
  size: number;
  turn: number;
}) => (
  <Fold
    tone="coral"
    lit={placed(lit, x, y, size, turn)}
    shade={placed(shade, x, y, size, turn)}
  />
);

// The lawn of the chat. At SLIT it is cut through and mended, and between CUT and MEND
// it hangs below the edge.
const [CUT, MEND] = [206, 284];
const SLIT = 66;
const chatBack =
  lawn(
    "chat-back",
    [
      [4, -1],
      [24, 1.4],
      [SLIT - 1.2, 1.7],
    ],
    [
      [4, 0],
      [22, 8],
      [44, 14],
      [58, 9],
      [SLIT, 7],
    ],
  ) +
  lawn(
    "chat-back",
    [
      [SLIT + 1.2, 1.7],
      [120, 2],
      [196, 1],
    ],
    [
      [SLIT, 7],
      [98, 3],
      [118, 5],
      [134, 13],
      [148, 9],
      [178, 5],
      [196, 3],
    ],
  );
const chatFront =
  lawn(
    "chat-front",
    [
      [0, -1],
      [18, 1.4],
      [SLIT - 1.4, 2.5],
    ],
    [
      [0, 0],
      [16, 4],
      [48, 6],
      [SLIT, 4],
    ],
  ) +
  lawn(
    "chat-front",
    [
      [SLIT + 1.4, 2.5],
      [CUT, 2.6],
    ],
    [
      [SLIT, 4],
      [98, 2.4],
      [116, 2.4],
      [140, 7],
      [170, 3],
      [CUT, 5],
    ],
  );
const chatRest = lawn(
  "chat-rest",
  [
    [MEND, 2.6],
    [310, 1.6],
    [342, -1],
  ],
  [
    [MEND, 5],
    [300, 3],
    [342, 0],
  ],
);
/** The missing stretch as it was cut out, on its floor at 0. */
const missing = turf(CUT + 1, MEND - 1, 1, {
  crest: () => -2.6,
  tall: between([
    [CUT, 5],
    [CUT + 22, 9],
    [CUT + 40, 4],
    [MEND - 18, 7],
    [MEND, 5],
  ]),
  step: 4.6,
  seed: "missing",
});
/** Both slots draw the whole strips, and each one shows its side of the edge. */
const Strips = () => (
  <Cast step={1}>
    <Sheet
      tone="lemon"
      d={tape(CUT + 3, 0.4, 17, 7.4, 76) + tape(MEND - 4, 0.2, 18, 7.4, -68)}
    />
  </Cast>
);

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Stand width={344}>
      <Cast step={1}>
        <Sheet tone="blade" d={chatBack} />
      </Cast>
      <Spring x={28} high={14} turn={-8} />
      <Cast step={1}>
        <Fish cut={fishTail} x={107} y={-4.4} size={1} turn={15} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="grass" d={chatFront + chatRest} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="lemon" d={tape(SLIT, -4.8, 17, 4.6, -8)} />
      </Cast>
      <Strips />
    </Stand>
  </Rim>
);

export const ChatHang = () => (
  <Hang className={PAPER}>
    <Paper viewBox="196 0 100 17">
      <Cast step={2}>
        <Line
          tone="blade"
          width={1.1}
          d={curve([
            [238, 0],
            [238.6, 5],
            [237.6, 9.4],
          ])}
        />
        <Sheet tone="grass" d={upsideDown(missing)} />
      </Cast>
      <Daisy x={237.6} y={10.2} r={4.8} turn={10} />
      <Strips />
    </Paper>
  </Hang>
);

/** The back of a flat: bare card with a batten, a strut that keeps it up and a bag of
 * sand on its foot. Only the edge of the painted front shows. */
function Flat({
  front,
  board,
  shift = [-1.3, -0.7],
  battens,
  strut,
  bag,
}: {
  front: string;
  board: string;
  shift?: Point;
  battens: string;
  strut: readonly [from: Point, to: Point];
  bag: number;
}) {
  const [[x0, y0], [x1, y1]] = strut;
  return (
    <>
      <Cast step={1}>
        <g transform={`translate(${shift[0]} ${shift[1]})`}>
          <Sheet tone={front} edge={0} d={board} />
        </g>
        <Sheet tone="card" edge={0.3} d={board} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="wood" edge={0.3} d={battens} />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="wood"
          edge={0.3}
          d={polygon([
            [x0 - 0.7, y0],
            [x0 + 0.7, y0 - 0.5],
            [x1 + 0.8, y1],
            [x1 - 0.8, y1],
          ])}
        />
        <Sheet
          tone="plum"
          edge={0.3}
          d={polygon(
            [
              [bag - 3.6, 1],
              [bag - 3.4, -2.2],
              [bag - 1, -3.4],
              [bag - 0.9, -4.8],
              [bag + 0.9, -4.8],
              [bag + 1, -3.4],
              [bag + 3.4, -2.2],
              [bag + 3.6, 1],
            ],
            0.9,
          )}
        />
      </Cast>
    </>
  );
}

const treeLeaf = leaf({ x: 26, y: -2, length: 15, width: 15, belly: 0.44 });
const treeBoard =
  treeLeaf.lit +
  treeLeaf.shade +
  polygon([
    [24.6, 1],
    [24.8, -4],
    [27.2, -4],
    [27.4, 1],
  ]);
const houseBoard = cut(
  polygon([
    [62, 1],
    [62, -9.4],
    [59.8, -9.4],
    [72.5, -16.9],
    [85.2, -9.4],
    [83, -9.4],
    [83, 1],
  ]),
  polygon([
    [70, -8.6],
    [75, -8.6],
    [75, -3.4],
    [70, -3.4],
  ]),
);
const sun = star({ x: 142, y: -9.8, r: 7.4, points: 11, inner: 0.7 });
const sunBoard = sun.lit + sun.shade;
/** The pot of the one who painted the front. */
const pot = polygon([
  [108, 1],
  [107.2, -5],
  [114.8, -5],
  [114, 1],
]);

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Stand width={214}>
      <Flat
        front="blade"
        board={treeBoard}
        battens={
          bar([20.4, -9], [31.6, -9], 1.5) + bar([26, -17], [26, 0.5], 1.3)
        }
        strut={[
          [27, -10.6],
          [40, 0.6],
        ]}
        bag={41.4}
      />
      <Flat
        front="coral"
        board={houseBoard}
        battens={
          bar([64, -1.6], [81, -1.6], 1.5) + bar([64, -10.4], [81, -10.4], 1.5)
        }
        strut={[
          [80, -11],
          [97, 0.6],
        ]}
        bag={98.6}
      />
      <Cast step={1}>
        <Sheet tone="wood" edge={0.3} d={bar([113, -4], [118.6, -11.6], 1.1)} />
        <Sheet tone="cream" edge={0.3} d={pot} />
        <Sheet
          tone="coral"
          edge={0}
          d={polygon([
            [106.6, -5.8],
            [115.4, -5.8],
            [115.2, -4],
            [113.4, -3.8],
            [112.6, -1.8],
            [111.8, -3.8],
            [106.8, -4],
          ])}
        />
      </Cast>
      <Flat
        front="lemon"
        board={sunBoard}
        battens={bar([142, -11], [142, 1], 1.5)}
        strut={[
          [142.6, -7],
          [153, 0.6],
        ]}
        bag={154.6}
      />
      <Cast step={1}>
        <Sheet
          tone="wood"
          edge={0.3}
          d={polygon([
            [6, 1],
            [7, -1.2],
            [172, -0.6],
            [174, 1],
          ])}
        />
      </Cast>
    </Stand>
    <Stand side="right" width={92}>
      <Cast step={1}>
        <Sheet
          tone="grass"
          d={lawn(
            "side-answer",
            [
              [6, -1],
              [40, 1.4],
              [88, -1],
            ],
            [
              [6, 0],
              [34, 4],
              [48, 7],
              [62, 3],
              [88, 0],
            ],
          )}
        />
      </Cast>
    </Stand>
  </Rim>
);

/** The left wing of the composer. The scenes draw it in front of their puppets. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand width={250}>
      <Cast step={1}>
        <Sheet
          tone="blade"
          d={lawn(
            "wing-back",
            [
              [0, 0],
              [10, 1.6],
              [48, 1.4],
              [84, -1],
            ],
            [
              [0, 5],
              [10, 14],
              [22, 20],
              [34, 11],
              [48, 8],
              [54, 3],
              [84, 0],
            ],
          )}
        />
      </Cast>
      <Spring x={35} high={17} turn={6} />
      <Daisy x={36.8} y={-18.6} r={5.8} turn={-9} />
      <Cast step={1}>
        <Sheet
          tone="grass"
          d={lawn(
            "wing-front",
            [
              [0, 0],
              [12, 2],
              [60, 1.4],
              [160, 0.6],
              [244, -1],
            ],
            [
              [0, 4],
              [14, 7],
              [30, 5],
              [46, 4],
              [58, 2.6],
              [120, 2],
              [180, 1.6],
              [244, 0],
            ],
          )}
        />
      </Cast>
    </Stand>
  </Rim>
);

/** The lamp and the whale of the big picture, as small as they still read. The spot on
 * the wall is 26 px wide and the lamp shines at its middle. */
const SPOT: Point = [176, -12];
const lamp = frame(139, -8.4, 82);
const lampHalf = (side: number) =>
  polygon([lamp(-2, 0), lamp(-2, side * 1.9), lamp(9, side * 5), lamp(9, 0)]);
const lampFoot =
  bar([136.4, 0], [133.4, -4.6], 1.5) +
  bar([133.4, -4.6], [138, -8], 1.5) +
  polygon([
    [130.8, 1],
    [132.2, -1.6],
    [140.4, -1.6],
    [141.8, 1],
  ]);

function LittleBeam() {
  const id = useId();
  return (
    <>
      <linearGradient id={id}>
        <stop offset="0" stopColor="var(--fools-air)" />
        <stop offset="0.55" stopColor="var(--fools-air)" stopOpacity="0.8" />
        <stop offset="0.8" stopColor="var(--fools-ray)" stopOpacity="0.5" />
        <stop offset="1" stopColor="var(--fools-ray)" stopOpacity="0" />
      </linearGradient>
      <path
        fill={`url(#${id})`}
        d={polygon([
          lamp(9, -4.4),
          [SPOT[0], SPOT[1] - 9.4],
          [SPOT[0], SPOT[1] + 9.4],
          lamp(9, 4.4),
        ])}
      />
    </>
  );
}

const LittleWhale = () => {
  /** Around the middle of the light, with `unit` px for one px of the big picture. */
  const place = (unit: number) =>
    ({
      left: SPOT[0],
      top: 25 + SPOT[1],
      "--kit-unit": `${unit}px`,
    }) as CSSProperties;
  return (
    <span className="fools-little">
      <Glow
        color="var(--fools-orange)"
        x={(SPOT[0] / 214) * 100}
        y={50}
        size={[58, 32]}
        strength={0.9}
        pulse="breath"
      />
      <Paper viewBox="0 -25 214 26">
        <LittleBeam />
      </Paper>
      <span className="fools-spot" style={place(0.09)} />
      <span className="fools-screen" style={place(0.084)}>
        <Shadow />
      </span>
      <Paper viewBox="0 -25 214 26">
        <Line
          tone="card"
          width={1}
          d={curve([
            [127, 1],
            [130, -11],
            [140, -20],
            [158, -21.4],
          ])}
        />
        <Line tone="thread" width={0.6} d="M158 -21.4L158 -13" />
        <Cast step={1}>
          <Sheet tone="plum" edge={0.3} d={lampFoot} />
          <Fold tone="plum" edge={0.3} lit={lampHalf(-1)} shade={lampHalf(1)} />
          <Sheet
            tone="shine"
            edge={0}
            d={placed(disc(0, 0, 4.6, 1.1), ...lamp(9, 0), 1, 82)}
          />
        </Cast>
        <Cast step={1}>
          <Fish x={158} y={-11} size={0.23} turn={0} />
        </Cast>
      </Paper>
    </span>
  );
};

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <LittleWhale />
      <Stand side="right" width={214}>
        <Cast step={1}>
          <Sheet
            tone="grass"
            d={lawn(
              "composer-front",
              [
                [20, -1],
                [120, 1],
                [186, 2],
                [214, -1],
              ],
              [
                [20, 0],
                [116, 2.4],
                [132, 4],
                [148, 2],
                [184, 3.4],
                [214, 0],
              ],
            )}
          />
        </Cast>
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--fools-tint)"
    line="var(--fools-toast-line)"
  />
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={134}>
      <Cast step={1}>
        <Sheet
          tone="blade"
          d={lawn(
            "toast-back",
            [
              [6, -1],
              [30, 1],
              [60, -1],
            ],
            [
              [6, 0],
              [26, 7],
              [38, 6],
              [60, 0],
            ],
          )}
        />
      </Cast>
      <Cast step={1}>
        <Fish cut={fishTail} x={90} y={-1.7} size={0.44} turn={10} />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="grass"
          d={lawn(
            "toast-front",
            [
              [0, -1],
              [30, 1.4],
              [80, 0.8],
              [130, -1],
            ],
            [
              [0, 0],
              [24, 4],
              [52, 2.4],
              [84, 1.8],
              [94, 0.4],
              [130, 0],
            ],
          )}
        />
      </Cast>
    </Stand>
  </Rim>
);

/** The fish that everybody has on the back today, with its strip of tape. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Cast step={2}>
      <Fish x={14.6} y={15.6} size={0.6} turn={-24} />
    </Cast>
    <Cast step={1}>
      <Sheet tone="lemon" d={tape(12.8, 9.4, 12.6, 5, -38)} />
    </Cast>
  </Emblem>
);

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Sheet
        tone="grass"
        d={hill(
          [
            [-1, 32.6],
            [8, 32],
            [20, 33.6],
            [37, 33.4],
          ],
          37,
        )}
      />
    </Cast>
    <Cast step={1}>
      <Fish x={28.4} y={30.6} size={0.27} turn={-16} />
    </Cast>
    <Cast step={1}>
      <Sheet tone="lemon" edge={0.3} d={tape(5.4, 5.4, 9.4, 3.8, -45)} />
    </Cast>
  </Mat>
);
