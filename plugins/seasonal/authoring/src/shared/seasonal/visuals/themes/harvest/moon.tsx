// The lamp of the picture: a huge low moon behind standing wheat. Under it the mown
// field runs out in strips of split straw, and a basket of apples stands in its light.
import type { CSSProperties, ReactNode } from "react";
import {
  Cast,
  disc,
  Fold,
  Glow,
  GlowDot,
  Hanging,
  hill,
  Lamp,
  Line,
  leaf,
  MarginPiece,
  Paper,
  type Point,
  polygon,
  Sheet,
  seededRandom,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import {
  apple,
  boxOf,
  ear,
  frame,
  join,
  pebble,
  type Stalk,
  sheaf,
  stalk,
} from "./cuts";
import {
  Evening,
  Farm,
  Field,
  Ground,
  LeftStooks,
  leftField,
  leftGround,
  Stook,
} from "./land";
import { Standing } from "./wind";

const [WIDTH, HEIGHT] = [540, 320];
const BOX = `0 0 ${WIDTH} ${HEIGHT}`;
const MOON = { x: 178, y: 156, r: 100 };

/** The dark plains of the near side as [across, up, wide, high] shares of the radius,
 * and three craters. When the moon rises its north lies to the left. */
const TILT = (-34 * Math.PI) / 180;
const seas = (
  [
    [-0.36, 0.36, 0.3, 0.26],
    [-0.6, 0.02, 0.19, 0.4],
    [-0.4, -0.4, 0.13, 0.13],
    [-0.12, -0.32, 0.22, 0.15],
    [0.1, 0.46, 0.19, 0.19],
    [0.34, 0.22, 0.24, 0.2],
    [0.52, -0.04, 0.14, 0.2],
    [0.31, -0.1, 0.1, 0.1],
    [0.7, 0.36, 0.09, 0.13],
    [-0.1, -0.68, 0.045, 0.045],
    [0.24, -0.5, 0.032, 0.032],
    [0.44, -0.46, 0.022, 0.022],
  ] as const
)
  .map(([across, up, wide, high], index) => {
    // An ellipse is too even for a coast: every bay lies a little in or out.
    const coast = Array.from({ length: 16 }, (_, step): Point => {
      const angle = (step / 16) * Math.PI * 2;
      const bay =
        1 +
        0.09 * Math.sin(angle * 2 + index * 1.7) +
        0.06 * Math.sin(angle * 3 + index * 2.9);
      const [x, y] = [
        across + Math.cos(angle) * wide * bay,
        -up + Math.sin(angle) * high * bay,
      ];
      return [
        MOON.x + MOON.r * (x * Math.cos(TILT) - y * Math.sin(TILT)),
        MOON.y + MOON.r * (x * Math.sin(TILT) + y * Math.cos(TILT)),
      ];
    });
    return pebble(coast);
  })
  .join("");

/** The land runs on to the left, below the sidebar of Home. A chat cuts it off. */
const LAND = `-424 0 ${WIDTH + 424} ${HEIGHT}`;
const crest: readonly Point[] = [
  ...leftField,
  [60, 247],
  [170, 249],
  [260, 256],
  [350, 270],
  [440, 291],
  [540, 322],
];

/** Banks of evening cloud, cut round above and flat below. */
const cloudBack = pebble([
  [212, 122.6],
  [221, 118.6],
  [238, 117.8],
  [247, 111.6],
  [263, 107.8],
  [279, 111.8],
  [291, 113.8],
  [304, 109],
  [320, 108.4],
  [333, 113.6],
  [352, 115.4],
  [372, 117.6],
  [383, 121.4],
  [371, 124.2],
  [330, 124.8],
  [280, 125.2],
  [236, 125.4],
]);
const cloudFront = pebble([
  [182, 141],
  [191, 137],
  [207, 136.2],
  [217, 130.4],
  [234, 127.6],
  [249, 132.6],
  [264, 134.4],
  [284, 135],
  [299, 138.8],
  [289, 142],
  [258, 142.8],
  [212, 143],
]);

/** A goose far away: neck, body and two raised wings. */
const goose = (x: number, y: number, s: number, up: number) =>
  `M${(x + 6.4 * s).toFixed(2)} ${(y - 0.5 * s).toFixed(2)}Q${(x + 3 * s).toFixed(2)} ${(y - 0.7 * s).toFixed(2)} ${(x + 1.6 * s).toFixed(2)} ${(y - 0.6 * s).toFixed(2)}Q${(x + 0.4 * s).toFixed(2)} ${(y - up * 0.6 * s).toFixed(2)} ${(x - 2.6 * s).toFixed(2)} ${(y - up * s).toFixed(2)}Q${(x - 1.6 * s).toFixed(2)} ${(y - up * 0.4 * s).toFixed(2)} ${(x - 1.5 * s).toFixed(2)} ${(y - 0.2 * s).toFixed(2)}L${(x - 4 * s).toFixed(2)} ${(y + 0.5 * s).toFixed(2)}Q${(x + 0.4 * s).toFixed(2)} ${(y + 1.5 * s).toFixed(2)} ${(x + 3 * s).toFixed(2)} ${(y + 0.1 * s).toFixed(2)}Z`;
/** They cross the free middle of the disc, between the upper and the lower ears. */
const skein = [
  goose(192.4, 128, 1.55, 4.6),
  goose(174.9, 130.7, 1.48, 2),
  goose(159.3, 136.1, 1.48, 5),
  goose(142.4, 140.2, 1.42, 3.6),
  goose(126.2, 146.9, 1.35, 1.4),
  goose(180.3, 117.2, 1.42, 4.4),
  goose(166.8, 108.4, 1.35, 2.6),
].join("");

const hedge = hill(
  [
    [232, 262],
    [246, 246],
    [258, 243],
    [268, 247],
    [282, 249],
    [296, 253],
    [308, 252],
    [318, 257],
    [336, 262],
    [352, 268],
    [372, 280],
  ],
  292,
);

const ground: readonly Point[] = [
  ...leftGround,
  [50, 288],
  [128, 294],
  [214, 302],
  [300, 309],
  [372, 316],
  [420, 322],
];

/** Clouds and chaff hang from one point high above, as on a long thread that nobody sees.
 * So the one wind takes them along. */
const SKY = { x: 298, y: -310, thread: 430 };
const Aloft = ({ children }: { children: ReactNode }) => (
  <Hanging {...SKY} tone="air" swing={0.9} sway={0.5}>
    {children}
  </Hanging>
);

/** A part that moves as one. It is a layer, so its box is as tight as it can be. */
function Moving({
  name,
  box: [x, y, width, height],
  from = { x: 0, y: 0 },
  children,
}: {
  name: string;
  box: readonly [number, number, number, number];
  /** The place that everything around it counts from. */
  from?: { readonly x: number; readonly y: number };
  children: ReactNode;
}) {
  return (
    <span
      className={`harvest-moving harvest-${name}`}
      style={{ "--x": x - from.x, "--y": y - from.y } as CSSProperties}
    >
      <Paper grain viewBox={`${x} ${y} ${width} ${height}`}>
        {children}
      </Paper>
    </span>
  );
}
const AIR = { x: SKY.x, y: SKY.y + SKY.thread };

/** A sheet of the set that reaches out to the left of its box. */
const Wide = ({ children }: { children: ReactNode }) => (
  <span className="harvest-wide">
    <Paper grain viewBox={LAND}>
      {children}
    </Paper>
  </span>
);

interface Ripe extends Stalk {
  /** Its ear stands before the disc, where gold bristles would drown in the light. */
  readonly onMoon?: boolean;
}
interface Bending {
  /** Its foot. The kit takes the time of a thing from its place, and with these places
   * a wave runs through the wheat from the left to the right. */
  readonly x: number;
  readonly base: number;
  readonly sway: number;
  readonly tone: "wheat" | "chaff";
  /** Drawn around the foot. */
  readonly cut: Ripe;
}

/** Each stalk bends for itself: later ones stand in front. */
const Wheat = ({ stalks }: { stalks: readonly Bending[] }) => (
  <span className="harvest-wheat">
    {stalks.map(({ x, base, sway, tone, cut }) => (
      <Standing
        key={x}
        x={x}
        y={base}
        sway={sway}
        swing={sway * 2}
        box={boxOf(4, cut.straw, cut.blades, cut.awns)}
        grain
      >
        <Cast step={2} glow={tone === "wheat" ? [1, 0] : undefined}>
          <Cast step={1}>
            {cut.blades && <Sheet tone="straw" d={cut.blades} />}
            <Sheet tone="straw" d={cut.straw + cut.core} />
            <Line
              tone={cut.onMoon ? "awn" : tone}
              width={cut.onMoon ? 0.85 : 0.6}
              d={cut.awns}
            />
            <Fold tone={tone} {...cut.grains} />
          </Cast>
        </Cast>
      </Standing>
    ))}
  </span>
);

/** Chaff that glows while it drifts through the light of the moon. In one loop each mote
 * goes its way four times, so that all loops end on the beat of the kit. */
const BEAT = 8;
const motes = (() => {
  const random = seededRandom("harvest-motes");
  return Array.from({ length: 10 }, (_, index) => {
    const beats = Math.round((4 * (14 + random() * 8)) / BEAT);
    return {
      // Beside the disc: on it nobody would see them.
      "--x": 262 + ((index * 0.618) % 1) * 120 - AIR.x,
      "--y": 120 + random() * 140 - AIR.y,
      animationDuration: `${beats * BEAT}s`,
      animationDelay: `${-BEAT * (1 + Math.floor(random() * beats))}s`,
    } as CSSProperties;
  });
})();
const Motes = () => (
  <Aloft>
    {motes.map((style, index) => (
      <span
        // biome-ignore lint/suspicious/noArrayIndexKey: the motes never change
        key={index}
        className="harvest-moving harvest-mote"
        style={style}
      >
        <GlowDot core="var(--harvest-mote)" halo="var(--harvest-halo)" />
      </span>
    ))}
  </Aloft>
);

/** They all rise from the lower left corner and lean over the moon. */
const wheat: readonly Bending[] = [
  {
    x: 39.2,
    base: 306,
    sway: 0.8,
    tone: "chaff",
    cut: stalk({
      x: 0.8,
      base: 0,
      height: 226,
      lean: 7,
      bend: 34,
      length: 46,
      nod: 40,
    }),
  },
  {
    x: 80.8,
    base: 306,
    sway: 1.3,
    tone: "chaff",
    cut: {
      ...stalk({
        x: -0.8,
        base: 0,
        height: 124,
        lean: 24,
        bend: 66,
        length: 46,
        nod: 30,
      }),
      onMoon: true,
    },
  },
  {
    x: 12.8,
    base: 306,
    sway: 0.8,
    tone: "wheat",
    cut: stalk({
      x: -0.8,
      base: 0,
      height: 214,
      lean: 1,
      bend: 30,
      length: 60,
      nod: 36,
      leaves: [[0.4, 78, 126]],
    }),
  },
  {
    x: 29.6,
    base: 306,
    sway: 0.75,
    tone: "wheat",
    cut: {
      ...stalk({
        x: 0.4,
        base: 0,
        height: 262,
        lean: 13,
        bend: 66,
        length: 64,
        nod: 30,
        leaves: [[0.26, 84, 112]],
      }),
      onMoon: true,
    },
  },
  {
    x: 49.2,
    base: 308,
    sway: 1.1,
    tone: "wheat",
    cut: {
      ...stalk({
        x: 0.8,
        base: 0,
        height: 158,
        lean: 9,
        bend: 70,
        length: 62,
        nod: 32,
        leaves: [
          [0.34, 66, 104],
          [0.5, 44, -100],
        ],
      }),
      onMoon: true,
    },
  },
  {
    x: 22,
    base: 308,
    sway: 1.21,
    tone: "wheat",
    cut: stalk({
      x: 0,
      base: 0,
      height: 116,
      lean: -2,
      bend: 52,
      length: 54,
      nod: 34,
    }),
  },
];

const BASKET = { x: 272, base: 308, width: 92, height: 43 };

/** Woven from strips: each cell shows one that passes over the other. */
function Basket() {
  const { x, base, width, height } = BASKET;
  const [columns, rows] = [9, 4];
  const p = (u: number, v: number): Point => {
    const wide = width * (1 - 0.2 * v ** 1.6);
    return [
      x + (u - 0.5) * wide,
      base -
        height * (1 - v) +
        Math.sin(Math.PI * u) * 5 * (1 - v * 0.5) -
        3 * v,
    ];
  };
  const cells = Array.from({ length: columns * rows }, (_, index) => {
    const [i, j] = [index % columns, Math.floor(index / columns)];
    const [u, v] = [i / columns, j / rows];
    const [du, dv] = [1 / columns, 1 / rows];
    return {
      over: (i + j) % 2 === 0,
      d: polygon(
        [
          p(u + 0.006, v + 0.02),
          p(u + du - 0.006, v + 0.02),
          p(u + du - 0.006, v + dv - 0.02),
          p(u + 0.006, v + dv - 0.02),
        ],
        1.6,
      ),
    };
  });
  const body = polygon(
    [
      p(0, 0),
      p(0.5, 0),
      p(1, 0),
      p(1, 0.5),
      p(1, 1),
      p(0.5, 1),
      p(0, 1),
      p(0, 0.5),
    ],
    3,
  );
  const twist = Array.from({ length: 13 }, (_, index) => {
    const u = (index + 0.5) / 13;
    const [tx, ty] = p(-0.03 + u * 1.06, 0);
    const lean = (u - 0.5) * -26;
    return leaf({
      x: tx - 5.4,
      y: ty + 1.6,
      turn: 72 - lean * 0.6,
      length: 12,
      width: 5.4,
      belly: 0.5,
    });
  });
  const by = (over: boolean) =>
    cells
      .filter((cell) => cell.over === over)
      .map(({ d }) => d)
      .join("");
  return (
    <Cast step={2} glow={[-1, 0]}>
      <Sheet tone="cane-dark" d={body} />
      <Sheet tone="cane-dark" edge={0.4} d={by(false)} />
      <Sheet tone="cane" d={by(true)} />
      <Cast step={1}>
        <Fold tone="cane" {...join(...twist)} />
      </Cast>
    </Cast>
  );
}

/** Its handle stands behind the fruit. */
const handle = (() => {
  const { x, base, width, height } = BASKET;
  const top = base - height;
  const [outer, inner] = [width * 0.42, width * 0.42 - 5];
  const arc = (half: number, rise: number) =>
    `C${x - half} ${top - rise * 0.72} ${x - half * 0.56} ${top - rise} ${x} ${top - rise}C${x + half * 0.56} ${top - rise} ${x + half} ${top - rise * 0.72} ${x + half} ${top + 4}`;
  return `M${x - outer} ${top + 4}${arc(outer, 48)}L${x + inner} ${top + 4}C${x + inner} ${top - 43 * 0.72} ${x + inner * 0.56} ${top - 43} ${x} ${top - 43}C${x - inner * 0.56} ${top - 43} ${x - inner} ${top - 43 * 0.72} ${x - inner} ${top + 4}Z`;
})();

function Fruit({
  x,
  y,
  r = 11.5,
  turn = 0,
  tone = "apple",
  leafy,
}: {
  x: number;
  y: number;
  r?: number;
  turn?: number;
  tone?: "apple" | "russet";
  leafy?: number;
}) {
  const { skin, stalk: stem } = apple(x, y, r, turn);
  const [lx, ly] = frame({ x, y, turn })(r * 1.0, 0);
  return (
    <Cast step={2} glow={[-1, 0]}>
      <Fold tone={tone} {...skin} />
      <Line tone="twig" width={1.3} d={stem} />
      {leafy !== undefined && (
        <Fold
          tone="olive"
          {...leaf({
            x: lx,
            y: ly,
            turn: leafy,
            length: r * 1.05,
            width: r * 0.55,
          })}
        />
      )}
    </Cast>
  );
}

const stooks = [
  sheaf({ x: 436, base: 293, height: 16, ears: 5 }),
  sheaf({ x: 408, base: 290, height: 25 }),
  sheaf({ x: 368, base: 297, height: 41, ears: 9 }),
];

/** An ear that somebody dropped. */
const dropped = ear(
  { x: 356, y: 309, turn: 86 },
  { length: 40, nod: 8, awn: 0.34 },
);

export function Moonrise({
  placement,
}: Pick<SeasonalAtmosphereProps, "placement">) {
  return (
    <MarginPiece
      side="left"
      anchor="bottom-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.28}
    >
      <Lamp
        hues={[
          "var(--harvest-amber)",
          "var(--harvest-apricot)",
          "var(--harvest-rust)",
          "var(--harvest-plum)",
        ]}
        x={MOON.x}
        y={MOON.y}
        reach={440}
        edge
      />
      <Glow
        color="var(--harvest-halo)"
        x={(MOON.x / WIDTH) * 100}
        y={(MOON.y / HEIGHT) * 100}
        size={430}
        strength={0.62}
      />
      <Paper grain viewBox={BOX}>
        <Cast step={1}>
          <Sheet
            tone="moon"
            lamp={[MOON.x - 22, MOON.y - 30, MOON.r * 1.36]}
            d={disc(MOON.x, MOON.y, MOON.r)}
          />
        </Cast>
        <Sheet
          tone="sea"
          edge={0}
          lamp={[MOON.x - 22, MOON.y - 30, MOON.r * 1.36]}
          d={seas}
        />
      </Paper>
      <Moving name="geese" box={[116, 98, 90, 56]}>
        <Sheet tone="goose" edge={0} d={skein} />
      </Moving>
      <Aloft>
        <Moving name="cloud-back" box={[204, 100, 188, 34]} from={AIR}>
          <Cast step={1}>
            <Sheet tone="cloud" d={cloudBack} />
          </Cast>
        </Moving>
        <Moving name="cloud-front" box={[174, 120, 134, 32]} from={AIR}>
          <Cast step={2}>
            <Sheet tone="cloud" d={cloudFront} />
          </Cast>
        </Moving>
      </Aloft>
      <Wide>
        <Farm
          far={[
            [-128, 262],
            [-60, 256],
            [20, 262],
          ]}
        />
        <Cast step={2}>
          <Sheet tone="hedge" lamp={[MOON.x, 250, 200]} d={hedge} />
        </Cast>
        <Field crest={crest} from={-90} to={50} />
        <LeftStooks />
        {stooks.map((cut) => (
          <Stook key={cut.band} cut={cut} />
        ))}
      </Wide>
      {/* In a chat the farm lies beyond the panel's edge. */}
      {placement === "shell" && <Evening />}
      <Wheat stalks={wheat} />
      <Motes />
      <Wide>
        <Ground crest={ground} />
      </Wide>
      <Paper grain viewBox={BOX}>
        <Cast step={2} glow={[-1, 0]}>
          <Sheet tone="cane" d={handle} />
        </Cast>
        <Fruit x={245} y={262} r={14} turn={-16} />
        <Fruit x={300} y={262} r={14} turn={18} leafy={64} />
        <Fruit x={272} y={256} r={15} turn={5} tone="russet" />
        <Basket />
        <Fruit x={334} y={303} r={13} turn={26} leafy={78} />
        <Cast step={1}>
          <Line tone="wheat" width={0.6} d={dropped.awns} />
          <Sheet tone="straw" d={dropped.core} />
          <Fold tone="wheat" {...dropped.grains} />
        </Cast>
      </Paper>
    </MarginPiece>
  );
}
