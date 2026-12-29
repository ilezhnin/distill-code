// The answer: a hand mirror that has had its accident. It is in thirteen pieces, and
// the large ones still show the street lamp, each from another side.
import { useId } from "react";
import {
  at,
  Cast,
  clockwise,
  cut,
  disc,
  Fold,
  Glow,
  Hanging,
  join,
  leaf,
  MarginPiece,
  Paper,
  type Point,
  polygon,
  Sheet,
  strip,
  trace,
} from "../../kit";
import { LampInGlass } from "./lamp";
import { shard } from "./shapes";

/** One px of the drawing in the picture. */
const SIZE = 1.3;
const [WIDTH, HEIGHT] = [288, 380];
const X = 140;
/** Around 0 0, the place where the ribbon is held. */
export const GLASS = { y: 178, rx: 38, ry: 46 } as const;

const oval = (rx: number, ry: number) => disc(0, GLASS.y, rx, ry);
const onRim = (degrees: number): Point => {
  const angle = (degrees * Math.PI) / 180;
  return [
    Math.cos(angle) * (GLASS.rx + 0.6),
    GLASS.y + Math.sin(angle) * (GLASS.ry + 0.6),
  ];
};

/** Where something hit it, and the cracks from there: `[angle, share, aside]` is the
 * knee of each one. */
const HIT: Point = [7, GLASS.y - 12];
const CRACKS = [
  [-112, 0.46, 2.6],
  [-58, 0.52, -2.4],
  [-14, 0.5, 2.2],
  [36, 0.44, -2.8],
  [84, 0.36, 2.6],
  [133, 0.4, -3],
  [188, 0.48, 2.8],
] as const;
/** The pieces around the blow that have broken off once more. */
const SPLIT = [true, false, true, true, true, true, true];

const pieces = (() => {
  const ends = CRACKS.map(([degrees, share, aside]) => {
    const end = onRim(degrees);
    const [dx, dy] = [end[0] - HIT[0], end[1] - HIT[1]];
    const length = Math.hypot(dx, dy);
    const knee: Point = [
      HIT[0] + dx * share - (dy / length) * aside,
      HIT[1] + dy * share + (dx / length) * aside,
    ];
    return { degrees, end, knee };
  });
  const found = ends.flatMap((from, index): readonly Point[][] => {
    const to = ends[(index + 1) % ends.length];
    const sweep = (to.degrees - from.degrees + 360) % 360;
    const arc = Array.from({ length: 7 }, (_, step) =>
      onRim(from.degrees + (sweep * step) / 6),
    );
    const outside = [from.knee, ...arc, to.knee];
    return SPLIT[index]
      ? [[HIT, from.knee, to.knee], outside]
      : [[HIT, ...outside]];
  });
  return found.map((points, index) => ({
    ...shard(points, 1.05),
    tone: [2, 1, 3, 2, 4, 1, 3, 4, 2, 3, 1, 4, 2][index % 13],
  }));
})();

/** What the large pieces show: `[piece, x, y, turn, size]`, the bulb at (x, y). */
const REFLECTIONS = [
  [1, -6, 142, 16, 0.2],
  [2, 23, 154, -24, 0.3],
  [4, 29, 185, 22, 0.26],
  [6, 14, 205, -12, 0.3],
  [10, -22, 184, -32, 0.3],
] as const;
/** In one of them somebody looks back. */
const EYES = { piece: 8, x: -9, y: 207 } as const;

function Broken() {
  const id = useId();
  return (
    <>
      <Sheet tone="back" edge={0} d={oval(GLASS.rx + 1, GLASS.ry + 1)} />
      {pieces.map(({ points, tone, middle }, index) => {
        const d = polygon(points);
        const shown = REFLECTIONS.find(([piece]) => piece === index);
        return (
          <g key={middle.join("/")}>
            <Sheet tone={`glass${tone}`} edge={0.7} d={d} />
            {shown && (
              <>
                <clipPath id={`${id}${index}`}>
                  <path d={d} />
                </clipPath>
                <g clipPath={`url(#${id}${index})`}>
                  <g
                    transform={`translate(${shown[1]} ${shown[2]}) rotate(${shown[3]}) scale(${-shown[4]} ${shown[4]})`}
                  >
                    <LampInGlass />
                  </g>
                </g>
              </>
            )}
            {index === EYES.piece && (
              <g transform={`translate(${EYES.x} ${EYES.y}) rotate(-8)`}>
                <Sheet tone="cat" edge={0.25} d={FACE} />
                <Sheet tone="eye" edge={0} d={LOOK} />
              </g>
            )}
          </g>
        );
      })}
    </>
  );
}

/** The face of the cat, and its two eyes. */
const FACE =
  "M-7.4 1.6C-7.6-1.4-7.4-3-6.8-4.4L-6.6-10L-2.6-6.6H2.6L6.6-10L6.8-4.4C7.4-3 7.6-1.4 7.4 1.6C7 5.4 3.4 7.4 0 7.4S-7 5.4-7.4 1.6Z";
const LOOK =
  "M-5.2-.6C-4.4-2.6-2-2.6-1.2-.2C-2.2 1.4-4.4 1.2-5.2-.6ZM1.2-.2C2-2.6 4.4-2.6 5.2-.6C4.4 1.2 2.2 1.4 1.2-.2Z";

/** An oval with a scalloped edge. */
const scalloped = (rx: number, ry: number, count: number, deep: number) => {
  const p = (step: number, out: number) => {
    const angle = (step / count) * Math.PI * 2;
    return at(
      Math.sin(angle) * (rx + out),
      GLASS.y - Math.cos(angle) * (ry + out),
    );
  };
  return `M${p(0, 0)}${Array.from({ length: count }, (_, index) => `C${p(index + 0.2, deep)} ${p(index + 0.8, deep)} ${p(index + 1, 0)}`).join("")}Z`;
};
export const frame = cut(scalloped(46, 54.4, 26, 3.4), oval(39.5, 47.6));
export const lip = cut(oval(42, 50.2), oval(37.6, 45.7));
/** A groove that follows the scallops. */
const groove = cut(scalloped(43.8, 52, 26, 2), scalloped(42.6, 50.8, 26, 2));

const handle = strip(
  trace(
    [
      [0, 74],
      [0, 122],
    ],
    2,
  ),
  (share) =>
    5.6 +
    5.4 * Math.exp(-(((share - 0.36) / 0.17) ** 2)) +
    4.4 * Math.max(0, share - 0.78) * 4.5,
);
const collars =
  polygon(
    [
      [-5.6, 76],
      [5.6, 76],
      [4.8, 80],
      [-4.8, 80],
    ],
    1.4,
  ) +
  polygon(
    [
      [-5.2, 105],
      [5.2, 105],
      [5.8, 109],
      [-5.8, 109],
    ],
    1.4,
  );
const ring = cut(disc(0, 68, 7), disc(0, 67.6, 3.9));
/** Leaves where the handle meets the frame, and the crest at the foot. */
const leaves = join(
  leaf({ x: 2, y: 123, turn: 104, length: 30, width: 11, belly: 0.35 }),
  leaf({ x: -2, y: 123, turn: -104, length: 30, width: 11, belly: 0.35 }),
);
const crest = join(
  leaf({ x: 3, y: 231, turn: 66, length: 21, width: 8.4, belly: 0.4 }),
  leaf({ x: -3, y: 231, turn: -66, length: 21, width: 8.4, belly: 0.4 }),
  leaf({ x: 2, y: 230, turn: 128, length: 13, width: 7, belly: 0.45 }),
  leaf({ x: -2, y: 230, turn: -128, length: 13, width: 7, belly: 0.45 }),
  leaf({ x: 0, y: 229, turn: 180, length: 17, width: 8.4, belly: 0.45 }),
);
const drop = disc(0, 230.4, 3.6);

/** The ribbon comes from above, goes through the ring and is tied over it. */
const strands =
  polygon([
    [-4.4, -2],
    [-0.4, -2],
    [1.2, 66],
    [-2.6, 66],
  ]) +
  polygon([
    [1.4, -2],
    [5, -2],
    [2.4, 66],
    [-0.6, 66],
  ]);
export const tie = (() => {
  const loop = (hand: number) => {
    const q = (x: number, y: number) => at(x * hand, y);
    return clockwise(
      `M${q(0, 53)}C${q(5, 44)} ${q(15, 42)} ${q(16.4, 47.4)}C${q(17.2, 53)} ${q(8, 57)} ${q(0, 55)}Z`,
    );
  };
  const end = (hand: number, long: number) => {
    const q = (x: number, y: number) => at(x * hand, y);
    return clockwise(
      `M${q(-1, 53.6)}C${q(5, 58)} ${q(8, 63)} ${q(8.6, 56 + long)}L${q(12, 53 + long)}L${q(14, 57.4 + long)}C${q(14.6, 64)} ${q(9, 56)} ${q(2, 52.6)}Z`,
    );
  };
  return {
    lit: loop(-1) + end(-1, 16),
    shade: loop(1) + end(1, 21),
    knot: polygon(
      [
        [-3, 51],
        [3, 51],
        [3.4, 56.6],
        [-3.4, 56.6],
      ],
      1.8,
    ),
  };
})();

export const HandMirror = () => (
  <span className="friday-mirror">
    <MarginPiece
      side="right"
      anchor="top-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.33}
    >
      <Glow
        color="var(--friday-gleam)"
        x={(X / WIDTH) * 100}
        y={((GLASS.y * SIZE) / HEIGHT) * 100}
        size={420}
        strength={0.5}
        pulse="breath"
      />
      <Hanging x={X} thread={0} swing={1.7}>
        <Paper
          grain
          viewBox={[-66, -4, 144, 270].map((px) => px * SIZE).join(" ")}
        >
          <g transform={`scale(${SIZE})`}>
            <Cast step={3}>
              <Sheet tone="ribbon" d={strands} />
            </Cast>
            <Cast step={4}>
              <Sheet tone="silver" d={ring} />
              <Sheet tone="silver" d={handle} />
              <Fold tone="silver" {...leaves} />
              <Sheet tone="silver" d={frame} />
            </Cast>
            <Sheet tone="groove" edge={0} d={groove} />
            <Cast step={1}>
              <Sheet tone="silver" d={collars} />
              <Fold tone="silver" {...crest} />
              <Sheet tone="silver" d={drop} />
            </Cast>
            <Broken />
            <Cast step={1}>
              <Sheet tone="lip" d={lip} />
            </Cast>
            <Cast step={2}>
              <Fold tone="ribbon" lit={tie.lit} shade={tie.shade} />
              <Sheet tone="ribbon" d={tie.knot} />
            </Cast>
          </g>
        </Paper>
      </Hanging>
    </MarginPiece>
  </span>
);
