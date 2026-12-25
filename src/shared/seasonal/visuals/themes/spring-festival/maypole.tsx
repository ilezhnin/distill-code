// The focal point: a maypole in a meadow with the morning sun behind its ribbons.
import type { CSSProperties } from "react";
import {
  blossom,
  Cast,
  curve,
  disc,
  Fold,
  grass,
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
import { cn } from "@/shared/lib/cn";
import { guy, pennant, ribbon, sprays, sun, tent, tulip } from "./cuts";
import { Blossom, Cowslip, FlyingSeed, Tulip } from "./flowers";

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
/** The outer two belly out in a gust, between the wreath and their pegs. */
const billowing: readonly Pinned[] = [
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

/** A stretched ribbon in the wind, drawn from its place on the wreath. */
function Billow({ pin, left }: { pin: Pinned; left: number }) {
  const { tone, from, peg, sag, twists, phase } = pin;
  const [x, y] = on(from);
  const end: Point = [peg[0] - x, peg[1] - y];
  const start = Math.min(0, end[0]) - 6;
  return (
    <Pivot
      x={x + left}
      y={y}
      className={cn("spring-billow", end[0] > 0 && "spring-billow-right")}
    >
      <Paper
        grain
        viewBox={`${start} -4 ${Math.abs(end[0]) + 12} ${end[1] + 10}`}
      >
        <Cast step={2} glow={towardsSun(peg[0])}>
          <Fold
            tone={tone}
            {...ribbon(guy([0, 0], end, sag), WIDE, { twists, phase })}
          />
        </Cast>
      </Paper>
    </Pivot>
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
  /** The gust comes from the left and reaches the next one a little later. */
  readonly wind?: string;
}

/** A ribbon that nobody has pegged yet. It has a joint where it turns over, as thin
 * as a thread there, and its end follows late. */
function Loose({
  tone,
  from,
  upper,
  lower,
  wind,
  left,
}: LooseProps & { left: number }) {
  const [x, y] = on(from);
  const [kneeX, kneeY] = upper[upper.length - 1];
  const box = (points: readonly Point[]) => {
    const xs = points.map(([px]) => px);
    const [west, east] = [Math.min(...xs) - 8, Math.max(...xs) + 8];
    return `${west} -4 ${east - west} ${points[points.length - 1][1] + 10}`;
  };
  return (
    <Pivot x={x + left} y={y} className={cn("spring-swing", wind)}>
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
        <Pivot x={kneeX} y={kneeY} className="spring-swing">
          <Paper viewBox={box(lower)}>
            <Cast step={2} glow={[1, 0]}>
              <Fold
                tone={tone}
                {...ribbon(lower, WIDE, { twists: 0.75, phase: 0.5, tail: 5 })}
              />
            </Cast>
          </Paper>
        </Pivot>
      )}
    </Pivot>
  );
}
const loose: readonly LooseProps[] = [
  {
    tone: "lemon",
    from: 156,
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
    wind: "spring-wind-late",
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
    wind: "spring-wind-later",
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

const LOOP = 48;
/** The seeds that each gust lifts out of the meadow, by the moment it begins on the
 * curve in theme.css: where they wait behind the front hill, how large they are, how
 * far across and how high they fly in units and percent, and how late they let go. */
const lifted = (
  [
    [
      2.6,
      [74, 25, 92, 100, 0.3],
      [148, 17, 150, 112, 0.6],
      [246, 28, 60, 106, 0.9],
      [300, 15, 118, 118, 1.3],
    ],
    [
      17.4,
      [46, 18, 120, 108, 0.4],
      [118, 27, 64, 116, 0.8],
      [206, 21, 134, 102, 0.6],
      [282, 24, 84, 110, 1.4],
    ],
    [
      32.2,
      [96, 22, 134, 104, 0.5],
      [172, 26, 78, 118, 0.9],
      [262, 17, 110, 100, 0.7],
      [326, 23, 52, 112, 1.2],
    ],
  ] as const
).flatMap(([gust, ...seeds]) =>
  seeds.map(([x, size, across, high, late]) => ({
    x,
    size,
    across,
    high,
    delay: gust + late - LOOP,
  })),
);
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
            animationDelay: `${delay.toFixed(2)}s`,
          } as CSSProperties
        }
      >
        <FlyingSeed />
      </span>
    </Pivot>
  ));

const finial = tulip({ x: POLE.x, y: POLE.top + 2, size: 22 });
const morning = sun(SUN);
/** The front tulips nod as one group, so their feet share a line. */
const BED = { x: 64, y: 313 };
const bed = [
  { x: 22, base: 311, height: 33, size: 14, tone: "lemon", lean: -14 },
  { x: 84, base: 312, height: 35, size: 15, tone: "apricot", lean: 9 },
  { x: 43, base: 313, height: 45, size: 17, tone: "apricot", lean: -9 },
  { x: 64, base: 312, height: 57, size: 20.5, tone: "rose", lean: -3 },
  { x: 103, base: 315, height: 44, size: 17.5, tone: "cream", lean: 9 },
];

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
      <Paper className="spring-sun" viewBox={box}>
        <Cast step={2}>
          <Fold tone="ray" {...morning.petals} />
        </Cast>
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
      {billowing.map((pin) => (
        <Billow key={pin.from} pin={pin} left={left} />
      ))}
      {loose.map((one) => (
        <Loose key={one.tone} {...one} left={left} />
      ))}
      <Lifted left={left} />
      <Paper grain viewBox={box}>
        <Line
          tone="thread"
          width={0.9}
          d={[176, 4, 70, 114]
            .map(
              (turn) =>
                `M${POLE.x} ${POLE.top + 6}L${on(turn)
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
          {billowing.map(({ from, peg }) => (
            <Peg key={from} at={peg} />
          ))}
        </Cast>
        <Cast step={2}>
          <Sheet tone="front" d={front} />
        </Cast>
        <Cowslip
          x={182}
          base={316}
          height={29}
          size={8.8}
          lean={-26}
          bells={5}
        />
        <Cowslip x={199} base={317} height={39} size={10.4} />
        <Cowslip
          x={216}
          base={319}
          height={24}
          size={8.4}
          lean={28}
          bells={5}
        />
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
      <Pivot x={BED.x + left} y={BED.y} className="spring-nod">
        <Paper grain viewBox="-64 -66 126 72">
          {bed.map(({ x, base, ...flower }) => (
            <Tulip key={x} x={x - BED.x} base={base - BED.y} {...flower} />
          ))}
        </Paper>
      </Pivot>
    </MarginPiece>
  );
}
