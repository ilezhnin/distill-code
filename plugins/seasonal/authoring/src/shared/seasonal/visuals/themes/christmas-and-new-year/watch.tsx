// The lamp of the turn of the year: an open pocket watch on its chain. The lid is a
// night sky with a pierced flake, and the hands stand where the stage puts them.
import {
  at,
  Cast,
  cut,
  disc,
  Fold,
  type Folded,
  frame,
  gores,
  Hanging,
  halves,
  join,
  Lamp,
  Line,
  Paper,
  Pivot,
  type Point,
  polygon,
  Sheet,
  star,
} from "../../kit";
import { Bloom } from "./light";
import { crystal, petals } from "./shapes";
import { LAMP, LampCorner, type LampProps } from "./star";

/** How large the watch hangs: the numbers of its drawing are for 1. */
const SIZE = 0.9;
/** The case, and from it inwards the bezel and the dial. */
const CASE = 66;
const DIAL = 55.5;
/** The dial's middle, and the length of all that it hangs from. */
export const WATCH = { x: 206, y: 158 } as const;

const ring = (outer: number, inner: number) =>
  cut(disc(0, 0, outer), disc(0, 0, inner));
/** `count` shapes around the dial. Each points outwards. */
const around = (
  count: number,
  shape: (turn: number, index: number) => string,
) =>
  Array.from({ length: count }, (_, index) =>
    shape((index * 360) / count, index),
  ).join("");
const quad = (turn: number, [near, far]: Point, [wideNear, wideFar]: Point) => {
  const p = frame(0, 0, turn);
  return polygon([
    p(near, -wideNear / 2),
    p(far, -wideFar / 2),
    p(far, wideFar / 2),
    p(near, wideNear / 2),
  ]);
};

/** The milled edge of the case. */
const milled = polygon(
  Array.from({ length: 192 }, (_, index) =>
    frame(0, 0, (index * 360) / 192)(CASE - (index % 4 < 2 ? 0 : 1.3), 0),
  ),
);

const NUMERALS = [
  "XII",
  "I",
  "II",
  "III",
  "IIII",
  "V",
  "VI",
  "VII",
  "VIII",
  "IX",
  "X",
  "XI",
];
const LETTER = { height: 11.4, serif: 0.9 } as const;
/** Strokes of a letter as corners [across, up], up from 0 at its foot to 1. */
const LETTERS: Record<string, { wide: number; strokes: readonly Point[][] }> = {
  I: {
    wide: 3.7,
    strokes: [
      [
        [-1, 0],
        [-1, 1],
        [1, 1],
        [1, 0],
      ],
    ],
  },
  V: {
    wide: 7.6,
    strokes: [
      [
        [-0.6, 0],
        [-3.3, 1],
        [-1.1, 1],
        [0.7, 0],
      ],
      [
        [-0.1, 0],
        [2.2, 1],
        [3.2, 1],
        [0.7, 0],
      ],
    ],
  },
  X: {
    wide: 7.4,
    strokes: [
      [
        [1.1, 0],
        [-3.2, 1],
        [-1.1, 1],
        [3.2, 0],
      ],
      [
        [-3.1, 0],
        [2.2, 1],
        [3.1, 1],
        [-2.2, 0],
      ],
    ],
  },
};
const SERIFS: Record<
  string,
  readonly (readonly [x: number, up: 0 | 1, wide: number])[]
> = {
  I: [
    [0, 0, 3.4],
    [0, 1, 3.4],
  ],
  V: [
    [-2.2, 1, 3.6],
    [2.7, 1, 2.4],
  ],
  X: [
    [-2.15, 1, 3.4],
    [2.65, 1, 2.4],
    [2.15, 0, 3.4],
    [-2.65, 0, 2.4],
  ],
};
/** Roman numbers with their feet towards the middle, cut without a font. */
const numerals = NUMERALS.map((text, hour) => {
  const letters = [...text];
  const total = letters.reduce((sum, letter) => sum + LETTERS[letter].wide, 0);
  const place = frame(0, 0, hour * 30);
  const foot = 36.4;
  let across = -total / 2;
  return letters
    .map((letter) => {
      const { wide, strokes } = LETTERS[letter];
      const middle = across + wide / 2;
      across += wide;
      const p = (x: number, up: number) =>
        place(foot + up * LETTER.height, middle + x);
      return [
        ...strokes.map((stroke) => polygon(stroke.map(([x, up]) => p(x, up)))),
        ...SERIFS[letter].map(([x, up, w]) => {
          const [low, high] = up
            ? [1 - LETTER.serif / LETTER.height, 1]
            : [0, LETTER.serif / LETTER.height];
          return polygon([
            p(x - w / 2, low),
            p(x - w / 2, high),
            p(x + w / 2, high),
            p(x + w / 2, low),
          ]);
        }),
      ].join("");
    })
    .join("");
}).join("");

const minutes = around(60, (turn, index) =>
  index % 5
    ? quad(turn, [50.6, 53], [0.7, 0.7])
    : disc(...frame(0, 0, turn)(51.8, 0), 1.15),
);
/** A sun of folded wedges in the middle of the dial. */
const guilloche: Folded = {
  lit: around(36, (turn) => quad(turn, [2, 30], [0.2, 2.6])),
  shade: around(36, (turn) => quad(turn + 5, [2, 30], [0.2, 2.6])),
};
/** The dial for the seconds, above the six. */
const SECONDS = { x: 0, y: 23, r: 10.5 } as const;
const secondMarks = Array.from({ length: 12 }, (_, index) => {
  const p = frame(SECONDS.x, SECONDS.y, index * 30);
  return polygon([p(7.4, -0.35), p(9, -0.35), p(9, 0.35), p(7.4, 0.35)]);
}).join("");

/** A Breguet hand: a slim stem, a ring and a point. */
function hand(turn: number, length: number, eye: number, wide: number): Folded {
  const p = frame(0, 0, turn);
  const seat = length * 0.72;
  const side = (hand: 1 | -1) => {
    const steps = 9;
    const arc = (r: number, from: number, to: number) =>
      Array.from({ length: steps }, (_, step): Point => {
        const angle =
          ((from + ((to - from) * step) / (steps - 1)) * Math.PI) / 180;
        return p(seat - Math.cos(angle) * r, hand * Math.sin(angle) * r);
      });
    return polygon([
      p(-7, 0),
      p(-7, (hand * wide) / 2),
      p(seat - eye * 0.96, (hand * wide) / 2.6),
      ...arc(eye, 16, 160),
      p(length, 0),
      p(seat + eye * 0.62, 0),
      ...arc(eye * 0.62, 180, 0),
      p(seat - eye * 0.62, 0),
    ]);
  };
  return halves(turn, side(-1), side(1));
}

/** The lid, seen from the side: circles become ellipses. */
const LID = { x: -105, y: -3, rx: 43, ry: 61 } as const;
const squeeze = (d: string) =>
  d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x: string, y: string) =>
    at((Number(x) * LID.rx) / LID.ry + LID.x, Number(y) + LID.y),
  );
const lidFlake = crystal({ r: 38 });
const lidStars = (
  [
    [-43, -27, 3.6],
    [-24, -47, 2.6],
    [25, -46, 3.6],
    [45, -25, 2.6],
    [-52, 3, 2.6],
    [-42, 29, 3.4],
    [-21, 48, 2.4],
    [22, 47, 3.2],
    [46, 25, 3],
    [52, -3, 2.2],
  ] as const
)
  .map(([x, y, r]) => {
    const { lit, shade } = star({ x, y, r, points: 4, inner: 0.36 });
    return lit + shade;
  })
  .join("");
const lidDots = (
  [
    [-34, -39, 1.2],
    [0, -52, 1.1],
    [36, -37, 1.1],
    [51, -14, 1.1],
    [-50, -13, 1.2],
    [-49, 17, 1.1],
    [-32, 40, 1.2],
    [0, 52, 1.2],
    [35, 38, 1.1],
    [51, 13, 1.1],
  ] as const
)
  .map(([x, y, r]) => disc(x, y, r))
  .join("");

/** Links from the edge of the panel down to the bow, front and side in turn. */
function chain(length: number) {
  const pitch = 5.4;
  const count = Math.round(length / pitch);
  const front: string[] = [];
  const side: string[] = [];
  for (let index = 0; index <= count; index += 1) {
    const y = -CASE - 25 - index * pitch;
    if (index % 2) {
      side.push(
        polygon(
          [
            [-1, y - 3.8],
            [1, y - 3.8],
            [1, y + 3.8],
            [-1, y + 3.8],
          ],
          0.9,
        ),
      );
    } else front.push(cut(disc(0, y, 2.9, 4.1), disc(0, y, 1.35, 2.5)));
  }
  return { front: front.join(""), side: side.join("") };
}
/** The most that a stage hangs it lower than usual. */
const LONGEST = 80;
const links = chain((WATCH.y + LONGEST) / SIZE - CASE - 22);

/** Paper rays behind the case, long and short in turn, and sparks before the short
 * ones. */
const longRays = petals(24, 69, 95, 4.4);
const shortRays = petals(24, 69, 83, 3.6, 0.5);
const sparks = join(
  ...Array.from({ length: 24 }, (_, index) => {
    const turn = index * 15 + 7.5;
    const [x, y] = frame(0, 0, turn)(index % 2 ? 90 : 93, 0);
    return star({
      x,
      y,
      r: index % 2 ? 1.6 : 3.4,
      points: 4,
      inner: 0.4,
      turn,
    });
  }),
);

interface WatchProps {
  /** Minutes to twelve. */
  readonly left: number;
  /** The rays of midnight. */
  readonly shining?: boolean;
}

function Watch({ left, shining }: WatchProps) {
  return (
    <>
      {shining && (
        <Cast step={2}>
          <Fold tone="hung" edge={0.3} {...shortRays} />
          <Fold tone="gold" edge={0.3} {...longRays} />
          <Fold tone="gold" edge={0} {...sparks} />
        </Cast>
      )}
      <Cast step={3}>
        <Sheet tone="gold" d={links.side} edge={0.3} />
        <Sheet tone="gold" d={links.front} edge={0.3} />
        <Sheet
          tone="gold"
          d={cut(disc(0, -CASE - 12, 11), disc(0, -CASE - 12, 8))}
        />
        {/* The crown and its neck. */}
        <Sheet tone="gold-back" d={quad(0, [CASE - 4, CASE + 5], [10, 7.5])} />
        <Sheet
          tone="gold"
          d={polygon(
            [
              [-6.4, -CASE - 4],
              [-5.6, -CASE - 12],
              [5.6, -CASE - 12],
              [6.4, -CASE - 4],
            ],
            1.2,
          )}
        />
        <Line
          tone="gold-back"
          width={0.7}
          d={[-4, -2, 0, 2, 4]
            .map((x) => `M${x} ${-CASE - 5}L${x * 0.9} ${-CASE - 11}`)
            .join("")}
        />
      </Cast>
      <Cast step={3}>
        <Sheet tone="gold" d={disc(LID.x, LID.y, LID.rx, LID.ry)} />
        <Sheet
          tone="gold-back"
          edge={0}
          d={disc(LID.x, LID.y, LID.rx - 2.6, LID.ry - 3.4)}
        />
        <Sheet
          tone="night"
          lamp={[LID.x + 6, LID.y, 62]}
          edge={0}
          d={disc(LID.x + 0.5, LID.y + 0.6, LID.rx - 4, LID.ry - 5.2)}
        />
      </Cast>
      <Bloom
        color="var(--christmas-pane)"
        strength={0.5}
        r={[30, 44]}
        at={[[LID.x, LID.y]]}
      />
      <g transform="translate(0.7 0.9)">
        <Sheet
          tone="night-cut"
          edge={0}
          d={squeeze(lidFlake.lit + lidFlake.shade + lidStars)}
        />
      </g>
      <Sheet
        tone="window"
        edge={0}
        lamp={[LID.x, LID.y, 48]}
        d={squeeze(lidFlake.lit + lidFlake.shade + lidStars + lidDots)}
      />
      <Cast step={2}>
        <Sheet
          tone="gold"
          d={polygon(
            [
              [-CASE - 3.4, -9],
              [-CASE + 2.6, -9],
              [-CASE + 2.6, 9],
              [-CASE - 3.4, 9],
            ],
            1.4,
          )}
        />
      </Cast>
      <Cast step={3}>
        <Sheet tone="gold" d={milled} />
        <Sheet tone="gold-back" edge={0} d={disc(0, 0, CASE - 3)} />
        <Sheet tone="gold" d={disc(0, 0, CASE - 4)} />
      </Cast>
      <Sheet
        tone="dial"
        edge={0}
        lamp={[-8, -10, 74]}
        d={disc(0, 0, DIAL + 1)}
      />
      <Fold tone="guilloche" edge={0} {...guilloche} />
      <Sheet
        tone="numeral"
        edge={0}
        d={ring(54.4, 54) + ring(49.6, 49.2) + ring(31.6, 31) + minutes}
      />
      <Sheet tone="numeral" edge={0} d={numerals} />
      <Cast step={1}>
        <Sheet tone="dial" d={disc(SECONDS.x, SECONDS.y, SECONDS.r)} />
      </Cast>
      <Sheet tone="numeral" edge={0} d={secondMarks} />
      {/* The bezel lies over the dial and throws its shadow on it. */}
      <Cast step={2}>
        <Sheet tone="bezel" d={ring(CASE - 5.6, DIAL)} />
      </Cast>
      <Cast step={2}>
        <Fold tone="hand" {...hand(left ? 360 - left / 2 : 0, 34, 4.4, 3)} />
      </Cast>
      <Cast step={2}>
        <Fold tone="hand" {...hand(left ? 360 - left * 6 : 0, 51, 3.5, 2.3)} />
        <Sheet tone="gold" d={disc(0, 0, 3)} />
      </Cast>
    </>
  );
}

/** A ball of honeycomb paper with gold caps. */
function PaperBall({ r }: { r: number }) {
  return (
    <Paper viewBox={`${-r - 6} -4 ${r * 2 + 24} ${r * 2 + 28}`}>
      <Cast step={3}>
        <Fold
          tone="berry"
          {...gores({ y: r + 2.7, width: r * 2, height: r * 1.94, slices: 9 })}
        />
        <Sheet
          tone="gold"
          d={polygon(
            [
              [-3, 4.1],
              [-2, 0],
              [2, 0],
              [3, 4.1],
            ],
            0.8,
          )}
        />
      </Cast>
    </Paper>
  );
}

export function WatchLamp({
  strength,
  drop,
  children,
  ...watch
}: LampProps & WatchProps) {
  const height = WATCH.y + drop;
  return (
    <>
      <LampCorner drop={drop}>
        <Lamp
          hues={[
            "var(--christmas-champagne)",
            "var(--christmas-gilt)",
            "var(--christmas-wine)",
            "var(--christmas-violet)",
          ]}
          x={WATCH.x}
          y={height}
          reach={LAMP.reach}
          strength={strength}
          edge
        />
      </LampCorner>
      {children}
      <LampCorner drop={drop}>
        <Hanging x={56} thread={20 + drop} swing={2.4}>
          <Paper viewBox="-24 -4 56 60">
            <Cast step={3} glow={[1, 1]}>
              <Fold tone="hung" {...crystal({ y: 17, r: 18 })} />
            </Cast>
          </Paper>
        </Hanging>
        <Hanging x={WATCH.x} thread={0} swing={0.9}>
          <Pivot x={0} y={height}>
            <Paper
              className="christmas-lamp"
              viewBox={`${(LID.x - LID.rx - 8) * SIZE} ${-height} ${(CASE - LID.x + LID.rx + 48) * SIZE} ${height + (CASE + 40) * SIZE}`}
              grain
            >
              <g transform={`scale(${SIZE})`}>
                <Watch {...watch} />
              </g>
            </Paper>
            <Pivot
              x={SECONDS.x * SIZE}
              y={SECONDS.y * SIZE}
              className="christmas-seconds"
            >
              <Paper viewBox="-3 -9 6 13">
                <Cast step={1}>
                  <Sheet
                    tone="berry"
                    edge={0}
                    d={polygon([
                      [-0.7, 2.7],
                      [-0.3, -7.7],
                      [0.3, -7.7],
                      [0.7, 2.7],
                    ])}
                  />
                  <Sheet tone="gold" edge={0} d={disc(0, 0, 1.2)} />
                </Cast>
              </Paper>
            </Pivot>
          </Pivot>
        </Hanging>
        <Hanging x={302} thread={64 + drop} swing={2.6}>
          <PaperBall r={12.6} />
        </Hanging>
      </LampCorner>
    </>
  );
}
