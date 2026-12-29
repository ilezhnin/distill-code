// The focal point: a maypole in a meadow with the morning sun behind its ribbons.
import type { CSSProperties } from "react";
import {
  blossom,
  Cast,
  curve,
  disc,
  Fold,
  grass,
  Hanging,
  hill,
  Lamp,
  leaf,
  Line,
  MarginPiece,
  Paper,
  Pivot,
  type Place,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import { guy, pennant, ribbon, sprays, sun, tent, tulip } from "./cuts";
import { Blossom, Cowslip, FlyingSeed, Tulip } from "./flowers";
import { Standing } from "./wind";

const [WIDTH, HEIGHT] = [440, 330];
const FLOOR = HEIGHT + 2;
/** In a chat the panel cuts the land off. On Home it stands free, so there it begins
 * with a slope of its own beside the sidebar. */
const SLOPE = 58;
const SUN = { x: 192, y: 150, r: 58 };
const POLE = { x: 160, base: 296, top: 44 };
/** The wreath hangs level, so it is an ellipse around the pole. */
const WREATH = { y: 88, rx: 42, ry: 10.5 };

function land(free: boolean) {
  const from = (slope: readonly Point[], behindEdge: Point) =>
    free ? slope : [behindEdge];
  return {
    far: hill(
      [
        ...from(
          [
            [-54, FLOOR],
            [-36, 312],
            [-4, 283],
          ],
          [-20, 263],
        ),
        [40, 259],
        [120, 266],
        [216, 263],
        [300, 280],
        [356, 305],
        [398, FLOOR],
      ],
      FLOOR,
    ),
    meadow: hill(
      [
        ...from(
          [
            [-48, FLOOR],
            [-24, 314],
            [14, 295],
          ],
          [-20, 283],
        ),
        [66, 279],
        [150, 286],
        [236, 291],
        [322, 304],
        [388, 319],
        [430, FLOOR],
      ],
      FLOOR,
    ),
    front:
      hill(
        [
          ...from(
            [
              [-42, FLOOR],
              [-14, 321],
              [18, 311],
            ],
            [-20, 307],
          ),
          [56, 306],
          [126, 311],
          [210, 313],
          [300, 319],
          [372, FLOOR],
        ],
        FLOOR,
      ) +
      grass({
        x: free ? 32 : 12,
        base: 311,
        width: 34,
        height: 32,
        blades: 7,
        lean: 0.4,
        seed: "a",
      }) +
      grass({
        x: 128,
        base: 313,
        width: 26,
        height: 21,
        blades: 6,
        lean: 0.3,
        seed: "b",
      }) +
      grass({
        x: 258,
        base: 318,
        width: 30,
        height: 22,
        blades: 6,
        lean: 0.4,
        seed: "c",
      }),
  };
}
const [inPanel, onHome] = [land(false), land(true)];

/** The pole tapers and carries a painted band that winds up around it. */
const pole = polygon([
  [POLE.x - 3.8, POLE.base],
  [POLE.x - 2.6, POLE.top],
  [POLE.x + 2.6, POLE.top],
  [POLE.x + 3.8, POLE.base],
]);
const band = Array.from({ length: 13 }, (_, index) => {
  const y = POLE.base - 12 - index * 18.8;
  const half = 3.7 - index * 0.085;
  return polygon([
    [POLE.x - half, y],
    [POLE.x + half, y - 7.4],
    [POLE.x + half, y - 14],
    [POLE.x - half, y - 6.6],
  ]);
}).join("");

/** A place on the wreath. 0 is right, 90 is in front, and it runs clockwise as seen
 * from above. */
const ring = (turn: number): Place => {
  const [sin, cos] = [
    Math.sin((turn * Math.PI) / 180),
    Math.cos((turn * Math.PI) / 180),
  ];
  return {
    x: POLE.x + cos * WREATH.rx,
    y: WREATH.y + sin * WREATH.ry,
    turn: (Math.atan2(-sin * WREATH.rx, -cos * WREATH.ry) * 180) / Math.PI,
  };
};
const on = (turn: number): Point => [ring(turn).x, ring(turn).y];
/** The hoop that carries the leaves, one half of it. */
const hoop = (from: number, to: number) =>
  curve(
    Array.from({ length: 13 }, (_, index) =>
      on(from + ((to - from) * index) / 12),
    ),
  );
/** Leaves from one place on the wreath to another. */
const wreath = (from: number, to: number, count: number, seed: string) =>
  sprays(
    Array.from({ length: count }, (_, index) => {
      const place = ring(from + ((to - from) * index) / (count - 1));
      return from < to ? place : { ...place, turn: place.turn + 180 };
    }),
    { length: 13, spread: 36, seed },
  );

interface Pinned {
  readonly tone: string;
  readonly from: number;
  readonly peg: Point;
  readonly sag?: number;
  readonly twists: number;
  readonly phase: number;
}
const behind: readonly Pinned[] = [
  {
    tone: "lemon",
    from: 205,
    peg: [52, 274],
    sag: 1.7,
    twists: 1.4,
    phase: 0.85,
  },
  {
    tone: "sky",
    from: 335,
    peg: [268, 281],
    sag: 1.7,
    twists: 1.5,
    phase: 0.9,
  },
];
const before: readonly Pinned[] = [
  {
    tone: "rose",
    from: 145,
    peg: [88, 300],
    sag: 1.8,
    twists: 1.2,
    phase: 1.1,
  },
  {
    tone: "cream",
    from: 48,
    peg: [226, 305],
    sag: 1.8,
    twists: 1.4,
    phase: 0.1,
  },
];
/** The outer two tug at their pegs with every breath. The wreath hides their ends. */
const tugging: readonly Pinned[] = [
  { tone: "sky", from: 172, peg: [18, 296], sag: 2, twists: 1.7, phase: 0 },
  { tone: "rose", from: 8, peg: [304, 303], sag: 2, twists: 1.8, phase: 0 },
];
const WIDE = 7;

const towardsSun = (x: number) => [x < SUN.x ? 1 : -1, 0] as const;

const Peg = ({ at: [x, y] }: { at: Point }) => (
  <Sheet
    tone="wood"
    d={polygon([
      [x - 1.7, y - 6.5],
      [x + 1.9, y - 7],
      [x + 0.9, y + 5],
      [x - 0.7, y + 5],
    ])}
  />
);

/** A stretched ribbon and the peg that holds it. */
const Pins = ({ pins }: { pins: readonly Pinned[] }) =>
  pins.map(({ tone, from, peg, sag, twists, phase }) => (
    <Cast key={from} step={2} glow={towardsSun(peg[0])}>
      <Fold
        tone={tone}
        {...ribbon(guy(on(from), peg, sag), WIDE, { twists, phase })}
      />
      <Peg at={peg} />
    </Cast>
  ));

/** A stretched ribbon in the wind, drawn from its peg up to its place on the wreath. */
function Tug({ pin, left }: { pin: Pinned; left: number }) {
  const { tone, from, peg, sag, twists, phase } = pin;
  const [x, y] = on(from);
  const start: Point = [x - peg[0], y - peg[1]];
  return (
    <Standing
      grain
      x={peg[0] + left}
      y={peg[1]}
      sway={0.76}
      swing={0.5}
      box={`${Math.min(0, start[0]) - 6} ${start[1] - 4} ${Math.abs(start[0]) + 12} ${10 - start[1]}`}
    >
      <Cast step={2} glow={towardsSun(peg[0])}>
        <Fold
          tone={tone}
          {...ribbon(guy(start, [0, 0], sag), WIDE, { twists, phase })}
        />
      </Cast>
    </Standing>
  );
}

function FairTent({
  tone,
  ...place
}: {
  tone: string;
  x: number;
  base: number;
  width: number;
  height: number;
}) {
  const { cloth, stripes, door, top } = tent(place);
  const pole = place.height * 0.2;
  return (
    <Cast step={2} glow={[-1, 0]}>
      <Line tone="wood" width={1} d={`M${top.join(" ")}v${-pole}`} />
      <Fold
        tone={tone}
        {...pennant({
          x: top[0] + 0.2,
          y: top[1] - pole * 0.7,
          turn: -84,
          length: place.height * 0.25,
          width: place.height * 0.11,
        })}
      />
      <Fold tone="cream" {...cloth} />
      <Fold tone={tone} edge={0} {...stripes} />
      <Sheet tone="dark" edge={0} d={door} />
    </Cast>
  );
}

/** Daisies in the grass as x, y and radius. */
const daisies: readonly (readonly [number, number, number])[] = [
  [6, 281, 2.7],
  [31, 271, 2.2],
  [112, 291, 3.1],
  [126, 298, 2.6],
  [139, 276, 2.3],
  [196, 279, 2.3],
  [208, 299, 3.1],
  [247, 302, 2.7],
  [262, 309, 3.2],
  [286, 291, 2.2],
  [328, 314, 2.8],
];
const Daisies = () => (
  <Cast step={1}>
    <Fold
      tone="cream"
      edge={0}
      lit={daisies
        .map(([x, y, r]) => blossom({ x, y, r, petals: 8, turn: x }).lit)
        .join("")}
      shade={daisies
        .map(([x, y, r]) => blossom({ x, y, r, petals: 8, turn: x }).shade)
        .join("")}
    />
    <Sheet
      tone="lemon"
      edge={0}
      d={daisies.map(([x, y, r]) => disc(x, y, r * 0.36)).join("")}
    />
  </Cast>
);

interface LooseProps {
  readonly tone: string;
  /** Its place on the wreath. */
  readonly from: number;
  /** Down to the turn in the middle, and from there to the end. A short one hangs in
   * one piece. */
  readonly upper: readonly Point[];
  readonly lower?: readonly Point[];
  /** Degrees it sways, and leans in the strongest gust. */
  readonly sway: number;
  readonly swing: number;
}

/** A ribbon that nobody has pegged yet. It has a joint where it turns over, as thin
 * as a thread there, and its end follows late. */
function Loose({
  tone,
  from,
  upper,
  lower,
  sway,
  swing,
  left,
}: LooseProps & { left: number }) {
  // A hanging thing gets its pace from its place. With these no two are alike.
  const [x, y] = on(from).map((value) => Number(value.toFixed(1)));
  const [kneeX, kneeY] = upper[upper.length - 1];
  const box = (points: readonly Point[]) => {
    const xs = points.map(([px]) => px);
    const [west, east] = [Math.min(...xs) - 8, Math.max(...xs) + 8];
    return `${west} -4 ${east - west} ${points[points.length - 1][1] + 10}`;
  };
  return (
    <Hanging x={x + left} y={y} thread={0} swing={swing} sway={sway}>
      <Paper viewBox={box(upper)}>
        <Cast step={2} glow={[1, 0]}>
          <Fold
            tone={tone}
            {...ribbon(
              upper,
              WIDE,
              lower ? { twists: 0.5 } : { twists: 1.25, tail: 5 },
            )}
          />
        </Cast>
      </Paper>
      {lower && (
        <Hanging x={kneeX} y={kneeY} thread={0} swing={swing} sway={sway}>
          <Paper viewBox={box(lower)}>
            <Cast step={2} glow={[1, 0]}>
              <Fold
                tone={tone}
                {...ribbon(lower, WIDE, { twists: 0.75, phase: 0.5, tail: 5 })}
              />
            </Cast>
          </Paper>
        </Hanging>
      )}
    </Hanging>
  );
}
const loose: readonly LooseProps[] = [
  {
    tone: "lemon",
    from: 156,
    sway: 2.8,
    swing: 5,
    upper: [
      [0, 0],
      [-3, 22],
      [1, 46],
      [-1, 70],
    ],
    lower: [
      [0, 0],
      [-2, 18],
      [5, 36],
      [6, 58],
    ],
  },
  {
    tone: "sky",
    from: 76,
    sway: 2.4,
    swing: 5,
    upper: [
      [0, 0],
      [4, 24],
      [1, 50],
      [6, 76],
    ],
    lower: [
      [0, 0],
      [5, 16],
      [3, 36],
      [14, 54],
    ],
  },
  {
    tone: "apricot",
    from: 26,
    sway: 2,
    swing: 5,
    upper: [
      [0, 0],
      [5, 18],
      [4, 38],
      [11, 58],
      [18, 72],
      [19, 90],
      [33, 106],
    ],
  },
];

const LOOP = 96;
/** The seeds that a breath of wind lifts out of the meadow: where they wait behind the
 * front hill, how large they are, and how far across and how high they fly in units and
 * percent. One lets go every eight seconds. */
const lifted = (
  [
    [74, 25, 92, 100],
    [262, 17, 110, 100],
    [148, 17, 150, 112],
    [282, 24, 84, 110],
    [118, 27, 64, 116],
    [300, 15, 118, 118],
    [172, 26, 78, 118],
    [46, 18, 120, 108],
    [246, 28, 60, 106],
    [96, 22, 134, 104],
    [326, 23, 52, 112],
    [206, 21, 134, 102],
  ] as const
).map(([x, size, across, high], index) => ({
  x,
  size,
  across,
  high,
  delay: index * 8 - LOOP,
}));
const Lifted = ({ left }: { left: number }) =>
  lifted.map(({ x, size, across, high, delay }, index) => (
    <Pivot key={delay} x={x + left} y={FLOOR + 4}>
      <span
        className="spring-lift"
        data-extra={index % 2 ? "" : undefined}
        style={
          {
            "--size": size,
            width: `calc(${across} * var(--kit-unit))`,
            height: `${high}vh`,
            animationDelay: `${delay}s`,
          } as CSSProperties
        }
      >
        <FlyingSeed />
      </span>
    </Pivot>
  ));

const finial = tulip({ x: POLE.x, y: POLE.top + 2, size: 22 });
/** Its petals breathe around the face, so they count from its middle. */
const morning = {
  petals: sun({ ...SUN, x: 0, y: 0 }).petals,
  face: sun(SUN).face,
};
/** The front tulips in two groups, so that no foot is far from the one they bend
 * around. The groups stand so far apart that no gust lays their leaves together. */
const beds = [
  {
    x: 34,
    sway: 3.9,
    box: "-30 -52 60 58",
    tulips: [
      { x: 22, base: 311, height: 33, size: 14, tone: "lemon", lean: -14 },
      { x: 43, base: 313, height: 45, size: 17, tone: "apricot", lean: -9 },
    ],
  },
  {
    x: 78,
    sway: 2.7,
    box: "-40 -66 84 72",
    tulips: [
      { x: 86.5, base: 312, height: 35, size: 15, tone: "apricot", lean: 9 },
      { x: 66.5, base: 312, height: 57, size: 20.5, tone: "rose", lean: -3 },
      { x: 105.5, base: 315, height: 44, size: 17.5, tone: "cream", lean: 9 },
    ],
  },
];
const BED = 313;

/** Where the threads of the wreath are tied to the pole. */
const KNOT = { x: POLE.x, y: POLE.top + 6 };
/** The front of the wreath swings on its threads. The rest of the hoop is behind it. */
const Wreath = ({ left }: { left: number }) => (
  <Hanging x={KNOT.x + left} y={KNOT.y} thread={0} swing={1.6} sway={2.5}>
    <Paper grain viewBox="-66 -6 132 74">
      <g transform={`translate(${-KNOT.x} ${-KNOT.y})`}>
        <Line
          tone="thread"
          width={0.9}
          d={[176, 4, 70, 114]
            .map(
              (turn) =>
                `M${KNOT.x} ${KNOT.y}L${on(turn)
                  .map((value) => value.toFixed(2))
                  .join(" ")}`,
            )
            .join("")}
        />
        <Cast step={2}>
          <Line tone="stem" width={1.8} d={hoop(0, 180)} />
          {[...wreath(188, 92, 12, "left"), ...wreath(-8, 88, 12, "right")].map(
            (folded) => (
              <Fold key={folded.lit} tone="leaf" {...folded} />
            ),
          )}
        </Cast>
        <Blossom tone="cream" at={on(182)} r={7.6} petals={11} />
        <Blossom tone="lemon" at={on(156)} r={6.4} turn={30} heart="apricot" />
        <Blossom tone="rose" at={on(132)} r={8.6} turn={12} />
        <Blossom tone="cream" at={on(103)} r={7.4} petals={11} />
        <Blossom tone="apricot" at={on(78)} r={8} turn={40} heart="rose" />
        <Blossom tone="rose" at={on(50)} r={7.4} turn={-20} />
        <Blossom tone="cream" at={on(25)} r={7.8} petals={11} />
        <Blossom tone="lemon" at={on(-2)} r={6.8} turn={8} heart="apricot" />
      </g>
    </Paper>
  </Hanging>
);

export function Maypole({ free }: { readonly free: boolean }) {
  const left = free ? SLOPE : 0;
  const { far, meadow, front } = free ? onHome : inPanel;
  const box = `${-left} 0 ${WIDTH + left} ${HEIGHT}`;
  return (
    <MarginPiece
      side="left"
      anchor="bottom-corner"
      width={WIDTH + left}
      height={HEIGHT}
      least={free ? 0.19 : 0.34}
    >
      <Lamp
        hues={[
          "var(--spring-core)",
          "var(--spring-apricot)",
          "var(--spring-rose)",
          "var(--spring-dawn)",
        ]}
        x={SUN.x + left}
        y={SUN.y}
        // On Home nothing covers its end, so it dies away before the sidebar.
        reach={free ? 290 : 410}
        edge
      />
      <Pivot x={SUN.x + left} y={SUN.y} className="spring-rays">
        <Paper className="spring-sun" viewBox="-62 -62 124 124">
          <Cast step={2}>
            <Fold tone="ray" {...morning.petals} />
          </Cast>
        </Paper>
      </Pivot>
      <Paper className="spring-sun" viewBox={box}>
        <Cast step={2}>
          <Fold tone="sun" {...morning.face} />
        </Cast>
      </Paper>
      <Paper grain viewBox={box}>
        <FairTent tone="sky" x={353} base={320} width={24} height={35} />
        <FairTent tone="rose" x={316} base={299} width={35} height={45} />
        <Cast step={2}>
          <Sheet tone="far" lamp={[SUN.x + 6, 256, 210]} d={far} />
        </Cast>
        <Pins pins={behind} />
        <Cast step={1}>
          <Line tone="stem" width={1.6} d={hoop(180, 360)} />
          {[
            ...wreath(272, 186, 9, "back-left"),
            ...wreath(268, 354, 9, "back-right"),
          ].map((folded) => (
            <Fold key={folded.lit} tone="leaf" {...folded} />
          ))}
        </Cast>
        <Cast step={3} glow={[1, 0]}>
          <Sheet tone="birch" d={pole} />
          <Sheet tone="rose" edge={0} d={band} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="meadow" d={meadow} />
        </Cast>
        <Daisies />
        <Pins pins={before} />
      </Paper>
      {tugging.map((pin) => (
        <Tug key={pin.from} pin={pin} left={left} />
      ))}
      {loose.map((one) => (
        <Loose key={one.tone} {...one} left={left} />
      ))}
      <Lifted left={left} />
      <Wreath left={left} />
      <Paper grain viewBox={box}>
        <Cast step={2} glow={[1, 1]}>
          {[-68, 68].map((turn) => (
            <Fold
              key={turn}
              tone="leaf"
              {...leaf({
                x: POLE.x,
                y: POLE.top + 3,
                turn,
                length: 14,
                width: 6,
              })}
            />
          ))}
          <Fold tone="rose" {...finial.back} />
          <Cast step={1}>
            <Fold tone="rose" {...finial.front} />
          </Cast>
        </Cast>
        <Cast step={2}>
          {tugging.map(({ from, peg }) => (
            <Peg key={from} at={peg} />
          ))}
        </Cast>
        <Cast step={2}>
          <Sheet tone="front" d={front} />
        </Cast>
        <Tulip
          x={279}
          base={321}
          height={24}
          size={11.5}
          tone="lemon"
          lean={10}
        />
        <Tulip x={266} base={320} height={33} size={14} tone="rose" lean={-6} />
        <Cowslip
          x={336}
          base={326}
          height={19}
          size={7.8}
          lean={26}
          bells={5}
        />
      </Paper>
      <Standing grain x={199 + left} y={317} sway={3.8} box="-35 -47 70 56">
        <Cowslip
          x={-17}
          base={-1}
          height={29}
          size={8.8}
          lean={-26}
          bells={5}
        />
        <Cowslip x={0} base={0} height={39} size={10.4} />
        <Cowslip x={17} base={2} height={24} size={8.4} lean={28} bells={5} />
      </Standing>
      {beds.map(({ x: foot, sway, box, tulips }) => (
        <Standing
          key={foot}
          grain
          x={foot + left}
          y={BED}
          sway={sway}
          box={box}
        >
          {tulips.map(({ x, base, ...flower }) => (
            <Tulip key={x} x={x - foot} base={base - BED} {...flower} />
          ))}
        </Standing>
      ))}
    </MarginPiece>
  );
}
