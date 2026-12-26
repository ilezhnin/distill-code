// The focal point, lower left: the low sun shines through the joints of a stone wall,
// and a rainbow of five paper strips comes apart into rain at one end and is plaited
// into a pot at the other.
import type { ReactNode } from "react";
import {
  Cast,
  cut,
  disc,
  Fold,
  type Folded,
  Glow,
  grass,
  Hanging,
  hill,
  Lamp,
  Line,
  MarginPiece,
  Paper,
  Pivot,
  type Point,
  polygon,
  seededRandom,
  Sheet,
  star,
  stone,
} from "../../kit";
import { clover, dryStone, fan, plait, SLANT, strip } from "./cuts";
import { Weave } from "./plait";

const [WIDTH, HEIGHT] = [390, 280];
const SUN = { x: 136, y: 186, r: 35, wave: 0.036, halo: 49 };
const POT = { x: 304, base: 266 };
const FLOOR = HEIGHT + 4;
/** How far the light's own box on Home goes above the piece. */
const SKY = 300;

/** The field falls towards the pot. */
const ground = (x: number) => 250 + 17 * Math.min(1.1, Math.max(-0.5, x / 280));

/* The bow. It runs from the pot, 0 degrees, over its crest at 90. */
const MOUTH = POT.base - 37;
const BOW = { x: SUN.x, y: MOUTH, r: POT.x - SUN.x };
const PITCH = 10.6;
const GAP = 1.4;
const TONES = ["bow5", "bow4", "bow3", "bow2", "bow1"];
/** Light from the top left over all strips. */
const BOW_LIGHT = [30, 40, 340] as const;

const onBow = (degrees: number, out: number): Point => {
  const angle = (degrees * Math.PI) / 180;
  return [
    BOW.x + Math.cos(angle) * (BOW.r + out),
    BOW.y - Math.sin(angle) * (BOW.r + out),
  ];
};

const STAGES = 7;
/** Degrees of one stage. */
const STAGE = 5;
const BEGIN = STAGES * STAGE + 1;
const weave = plait(5, STAGES);
/** The strips draw together on their way into the pot. */
const narrowing = (along: number) =>
  1 - 0.34 * Math.min(1, Math.max(0, along / STAGES)) ** 1.4;
const bowPlace = (along: number, lane: number): Point =>
  onBow(BEGIN - along * STAGE, (lane - 2) * PITCH * narrowing(along));
const bowWidth = (along: number) => (PITCH - GAP) * narrowing(along);

/** Where a cut that follows the rain and starts at (x, 0) meets a circle of the bow. */
function meets(x: number, radius: number): Point {
  const [a, b, c] = [
    1 + SLANT ** 2,
    SLANT * (x - BOW.x) - BOW.y,
    (x - BOW.x) ** 2 + BOW.y ** 2 - radius ** 2,
  ];
  const y = (-b - Math.sqrt(Math.max(0, b * b - a * c))) / a;
  return [x + SLANT * y, y];
}

/** The rain cuts all strips along the same lines, from the crest to the left. The
 * slivers get thinner, sink, and are rain in the end. */
const CUTS = Array.from({ length: 14 }, (_, order) => ({
  width: Math.max(1.9, 6.6 * 0.86 ** order),
  gap: 0.9 + 0.5 * order ** 1.14,
  fall: 0.42 * order ** 1.82,
}));
/** How many of the first cuts miss a strip, from the inner to the outer one. */
const WHOLE = [2, 0, 3, 1, 2];
/** The slivers that let go, one every 3 to 5 s: by their cut and their strip, the seconds
 * of its loop and how many of them it has behind it. Each falls three times in its loop,
 * and none meets another one on its way down. */
const LOOSE: Readonly<Record<string, readonly [number, number]>> = {
  "7-0": [72, 24],
  "8-0": [80, 8],
  "10-0": [64, 40],
  "11-0": [72, 56],
  "12-2": [64, 16],
  "13-2": [80, 48],
};
interface Sliver {
  readonly tone: string;
  readonly d: string;
  readonly x: number;
  readonly y: number;
  readonly loop: readonly [number, number];
}
/** Where each strip stops being whole, and the slivers by their tone. */
function fray() {
  const random = seededRandom("fray");
  const ends: number[] = [];
  const slivers: Record<string, string> = {};
  const loose: Sliver[] = [];
  let right = 120;
  for (const [index, { width, gap, fall }] of CUTS.entries()) {
    const left = right - width;
    /** Where the paper below in the same cut begins. */
    let below = Number.POSITIVE_INFINITY;
    for (const [lane, own] of TONES.entries()) {
      const chance = random();
      const [inner, outer] = [-1, 1].map(
        (way) => BOW.r + (lane - 2) * PITCH + (way * (PITCH - GAP)) / 2,
      );
      const [a, b] = [meets(left, outer), meets(right, outer)];
      if (index < WHOLE[lane]) {
        below = Math.min(a[1], b[1]);
        continue;
      }
      ends[lane] ??= right + gap;
      if (chance < (index - 4) * 0.055) continue;
      const [c, d] = [meets(right, inner), meets(left, inner)];
      // Where the bow gets steep a cut across it would be as long as a straw.
      const long = Math.min(
        1,
        (11 - index * 0.28) / Math.hypot(d[0] - a[0], d[1] - a[1]),
      );
      const reach = (from: Point, to: Point): Point => [
        from[0] + (to[0] - from[0]) * long,
        from[1] + (to[1] - from[1]) * long,
      ];
      const shape = [a, b, reach(b, c), reach(a, d)];
      const rows = shape.map(([, y]) => y);
      // The lower ones sink first, and none may lie on what is below it.
      const down = Math.min(
        fall * (1 + 0.2 * (4 - lane)) + (random() - 0.5) * fall * 0.45,
        below - Math.max(...rows) - 1,
      );
      below = Math.min(...rows) + down;
      const tone = random() < (index - 6) * 0.17 ? "rain" : own;
      const sunk = shape.map(([x, y]): Point => [x + down * SLANT, y + down]);
      const sheet = polygon(sunk, Math.min(1.1, width * 0.34));
      const loop = LOOSE[`${index}-${lane}`];
      if (loop === undefined) {
        slivers[tone] = (slivers[tone] ?? "") + sheet;
      } else {
        const [x, y] = sunk[0].map(Math.round);
        loose.push({ tone, d: sheet, x, y, loop });
      }
    }
    right = left - gap;
  }
  return { ends, slivers, loose };
}
const { ends, slivers, loose } = fray();
/** The degrees at which a strip stops being whole. */
const endOf = (lane: number) => {
  const [x, y] = meets(ends[lane], BOW.r + (lane - 2) * PITCH);
  return (Math.atan2(BOW.y - y, x - BOW.x) * 180) / Math.PI;
};

/** A place on the set for a layer of its own. */
const placed = (x: number, y: number) => ({
  top: `calc(${y} * var(--kit-unit, 1px))`,
  left: `calc(${x} * var(--kit-unit, 1px))`,
});

/** The sun is one long strip, pleated and closed to a ring. It turns by one pleat and
 * begins again, see .patrick-sun. Light that turned along would jump back with it, so
 * the lit edge and the shadow belong to a still sheet below, and there is no grain. */
const rays = fan({
  x: 0,
  y: 0,
  r: SUN.r,
  pleats: 30,
  from: -180,
  to: 180,
  wave: SUN.wave,
  wheel: true,
});
const Sun = () => (
  <>
    <Paper
      viewBox={`${SUN.x - SUN.halo} ${SUN.y - SUN.halo} ${SUN.halo * 2} ${SUN.halo * 2}`}
    >
      <Sheet
        tone="halo"
        edge={0}
        lamp={[SUN.x, SUN.y, SUN.halo]}
        d={disc(SUN.x, SUN.y, SUN.halo)}
      />
      <Cast step={1}>
        <Sheet
          tone="sun"
          edge={1.3}
          d={disc(SUN.x, SUN.y, SUN.r * (1 - SUN.wave))}
        />
      </Cast>
    </Paper>
    <span className="patrick-sun" style={placed(SUN.x - SUN.r, SUN.y - SUN.r)}>
      <Paper viewBox={`${-SUN.r} ${-SUN.r} ${SUN.r * 2} ${SUN.r * 2}`}>
        <Fold tone="sun" edge={0} {...rays} />
        <Sheet
          tone="core"
          edge={0}
          lamp={[0, 0, SUN.r - 1]}
          d={disc(0, 0, SUN.r - 1)}
        />
      </Paper>
    </span>
  </>
);

const wallFrom = (starts: readonly [number, number, number], slabs: number) =>
  dryStone({
    seed: "burren",
    ground,
    gap: 2.3,
    courses: [
      [starts[0], 268, 17],
      [starts[1], 250, 15],
      [starts[2], 226, 13],
    ],
    slabs: { from: slabs, to: 212, width: 8.8, height: 16.5, lean: 13 },
  });
const STONES = ["slate", "basalt", "lime", "slate", "lime", "basalt", "slate"];

const hills = hill(
  [
    [150, 262],
    [196, 238],
    [236, 226],
    [276, 233],
    [318, 246],
    [362, 262],
    [404, 281],
  ],
  FLOOR,
);
const fieldFrom = (...left: Point[]) =>
  hill(
    [...left, [150, 249], [236, 255], [300, 262], [350, 272], [392, 283]],
    FLOOR,
  );
const turfFrom = (...left: Point[]) =>
  hill(
    [
      ...left,
      [96, 260],
      [160, 263],
      [226, 262],
      [286, 264],
      [336, 270],
      [386, 283],
    ],
    FLOOR,
  );

interface Plant {
  readonly x: number;
  readonly base: number;
  readonly height: number;
  readonly r: number;
  readonly lean?: number;
  readonly turn?: number;
  readonly hearts?: 3 | 4;
}

/** Leaves in the grass, seen from above. */
const mown = (from: number) =>
  (
    [
      [-30, 268, 4.6, 10],
      [4, 274, 5.2, 70],
      [52, 270, 4.4, 20],
      [72, 276, 5.4, 95],
      [104, 273, 4.2, 40],
      [132, 270, 4.8, 5],
      [150, 277, 5, 60],
      [178, 272, 4.4, 100],
      [204, 276, 5.2, 25],
      [226, 273, 4, 80],
      [300, 276, 4.6, 45],
      [318, 273, 4, 10],
    ] as const
  )
    .filter(([x]) => x > from)
    .map(([x, y, r, turn]) => clover({ x, y, r, turn }))
    .map(({ lit, shade }) => lit + shade)
    .join("");

/** A clover on its stalk. */
function Clover({ x, base, height, r, lean = 0, turn = 0, hearts }: Plant) {
  const [top, side] = [base - height, x + lean];
  return (
    <>
      <Line
        tone="stalk"
        width={Math.max(0.9, r * 0.12)}
        d={`M${x} ${base}C${x - lean * 0.5} ${base - height * 0.4} ${side + lean * 0.1} ${base - height * 0.6} ${side} ${top}`}
      />
      <Fold tone="clover" {...clover({ x: side, y: top, r, turn, hearts })} />
    </>
  );
}

const Tuft = ({
  x,
  base = 0,
  size,
  seed,
}: {
  x: number;
  base?: number;
  size: number;
  seed: number;
}) => (
  <Sheet
    tone="blade"
    d={grass({
      x,
      base,
      width: size * 1.5,
      height: size,
      blades: 7,
      thick: 3.4,
      seed: `tuft${seed}`,
    })}
  />
);

/** What stands in the wind: it turns around its foot, `sway` degrees to each side all the
 * time and 0.6 of that more in the strongest gust. More would push it into its
 * neighbours, and less sway nobody sees in a small window. */
const Windy = ({
  x,
  base,
  sway,
  room: [left, top, right],
  children,
}: {
  x: number;
  base: number;
  sway: number;
  /** How far the drawing reaches to the left, up and to the right. */
  room: readonly [number, number, number];
  children: ReactNode;
}) => (
  <Hanging x={x} y={base} thread={0} swing={-sway * 0.6} sway={sway}>
    <Paper viewBox={`${-left} ${-top} ${left + right} ${top + 2}`}>
      <Cast step={2}>{children}</Cast>
    </Paper>
  </Hanging>
);

/** Tufts around one foot, `[x, size]`. */
const WindyTufts = ({
  x,
  base,
  sway,
  tufts,
}: {
  x: number;
  base: number;
  sway: number;
  tufts: readonly (readonly [number, number])[];
}) => {
  const tall = Math.max(...tufts.map(([, size]) => size));
  return (
    <Windy
      x={x}
      base={base}
      sway={sway}
      room={[
        Math.max(...tufts.map(([at, size]) => x - at + size)),
        tall,
        Math.max(...tufts.map(([at, size]) => at - x + size)),
      ]}
    >
      {tufts.map(([at, size]) => (
        <Tuft key={at} x={at - x} size={size} seed={at} />
      ))}
    </Windy>
  );
};

/** Clovers around one foot. Those whose leaves nearly touch bend as one. */
const WindyClovers = ({
  x,
  base,
  sway,
  plants,
}: {
  x: number;
  base: number;
  sway: number;
  plants: readonly Plant[];
}) => {
  const own = plants.map((plant) => ({
    lean: 0,
    ...plant,
    x: plant.x - x,
    base: plant.base - base,
  }));
  return (
    <Windy
      x={x}
      base={base}
      sway={sway}
      room={[
        Math.max(...own.map(({ x, r, lean }) => r - lean - x)),
        Math.max(...own.map(({ base, height, r }) => height + r - base)),
        Math.max(...own.map(({ x, r, lean }) => r + lean + x)),
      ]}
    >
      {own.map((plant) => (
        <Clover key={plant.x} {...plant} />
      ))}
    </Windy>
  );
};

/** In a chat the wall comes in from the panel's edge. On Home nothing would hide where
 * it begins, so there it ends by itself, and two of its stones lie in the grass. */
const LANDS = {
  chat: {
    left: -152,
    wall: wallFrom([-62, -54, -47], -42),
    field: fieldFrom(
      [-150, 284],
      [-122, 270],
      [-76, 253],
      [-20, 241],
      [60, 244],
    ),
    turf: turfFrom([-142, 284], [-90, 268], [-30, 254], [30, 253]),
    mown: mown(-40),
    fallen: [],
    tall: { x: 26, base: 262, height: 24, r: 11.5, lean: 4, turn: 10 },
    plants: [
      { x: 10, base: 265, height: 14, r: 9, lean: -3, turn: -14 },
      { x: 42, base: 266, height: 12, r: 7.5, lean: 4, turn: 28 },
    ],
  },
  home: {
    left: -4,
    wall: wallFrom([36, 47, 61], 66),
    field: fieldFrom([2, 284], [20, 262], [42, 247], [74, 244]),
    turf: turfFrom([0, 284], [18, 268], [38, 256], [60, 254]),
    mown: mown(40),
    fallen: [
      { x: 26, base: 264, width: 17, height: 9, seed: "first" },
      { x: 12, base: 275, width: 12, height: 7, seed: "second" },
    ],
    tall: { x: 54, base: 264, height: 24, r: 11.5, lean: 4, turn: 10 },
    plants: [
      { x: 40, base: 266, height: 14, r: 9, lean: -3, turn: -14 },
      { x: 70, base: 268, height: 12, r: 7.5, lean: 4, turn: 28 },
    ],
  },
} satisfies Record<
  string,
  {
    left: number;
    wall: ReturnType<typeof dryStone>;
    field: string;
    turf: string;
    mown: string;
    fallen: Parameters<typeof stone>[0][];
    /** The one of its three clovers that is tall enough for the wind. */
    tall: Plant;
    plants: Plant[];
  }
>;

const joined = ({ lit, shade }: Folded) => lit + shade;

/** So far above the foot of the pot. */
const above = (up: number) => POT.base - up;

/** The pot behind the plait: legs, ears and belly. */
function Pot() {
  const { x } = POT;
  const half = (side: number) =>
    `M${x} ${above(37)}L${x + side * 19} ${above(37)}C${x + side * 19} ${above(32)} ${x + side * 30} ${above(28)} ${x + side * 30} ${above(17.5)}C${x + side * 30} ${above(8)} ${x + side * 17} ${above(3)} ${x} ${above(3)}Z`;
  const leg = (side: number) =>
    polygon(
      [
        [x + side * 12, above(8)],
        [x + side * 21, above(11)],
        [x + side * 23.5, above(-3)],
        [x + side * 19.5, above(-3)],
      ],
      0.8,
    );
  const ear = (side: number) =>
    cut(
      disc(x + side * 26, above(30), 5.4, 5.8),
      disc(x + side * 26.6, above(30), 2.6, 3),
    );
  /** A cast hoop around the belly. */
  const hoop = (up: number, wide: number) =>
    `M${x - wide} ${above(up)}Q${x} ${above(up - 5)} ${x + wide} ${above(up)}`;
  return (
    <>
      <Cast step={2}>
        <Sheet tone="iron" d={leg(-1) + leg(1)} />
        <Sheet tone="iron" d={ear(-1) + ear(1)} />
      </Cast>
      <Cast step={2} glow={[-1, 0]}>
        <Fold tone="iron" lit={half(-1)} shade={half(1)} />
      </Cast>
      <Line tone="hoop" width={0.9} d={hoop(24.5, 27.6)} />
      <Line tone="hoop" width={0.9} d={hoop(21.5, 29)} />
    </>
  );
}

const PotRim = () => (
  <Cast step={2} glow={[-1, 0]}>
    <Sheet
      tone="iron"
      d={polygon(
        [
          [POT.x - 25, above(41)],
          [POT.x + 25, above(41)],
          [POT.x + 22, above(35)],
          [POT.x - 22, above(35)],
        ],
        2.4,
      )}
    />
  </Cast>
);

const COINS: readonly (readonly [x: number, up: number, r: number])[] = [
  [-13, 43.4, 5.2],
  [13.5, 43.4, 5.2],
  [-4.6, 45.6, 5.4],
  [5.6, 45, 5.4],
  [0.5, 41.8, 5.4],
  [-9.4, 41, 5],
  [10.4, 40.8, 5],
];

/** Now and then the light runs over a coin: the coin, how large the glint is, the
 * seconds of its loop and those that are behind it. */
const GLINTS = [
  { coin: 3, r: 9, loop: 48, behind: 8 },
  { coin: 0, r: 7, loop: 64, behind: 40 },
] as const;
const Glints = () =>
  GLINTS.map(({ coin, r, loop, behind }) => {
    const [dx, up, size] = COINS[coin];
    return (
      <Pivot key={coin} x={POT.x + dx - size * 0.3} y={above(up + size * 0.35)}>
        <span
          className="patrick-glint"
          style={{
            animationDuration: `${loop}s`,
            animationDelay: `-${behind}s`,
          }}
        >
          <Paper viewBox={`${-r} ${-r} ${r * 2} ${r * 2}`}>
            <Sheet
              tone="core"
              edge={0}
              lamp={[0, 0, r * 0.7]}
              d={disc(0, 0, r * 0.7)}
            />
            <Sheet
              tone="glint"
              edge={0}
              d={joined(star({ r, points: 4, inner: 0.13 }))}
            />
          </Paper>
        </span>
      </Pivot>
    );
  });

export function Field({ free }: { free: boolean }) {
  const { left, wall, field, turf, mown, fallen, tall, plants } =
    LANDS[free ? "home" : "chat"];
  const view = `${left} 0 ${WIDTH + 14 - left} ${HEIGHT}`;
  return (
    <MarginPiece
      side="left"
      anchor="bottom-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.245}
    >
      <span className="patrick-light">
        <Lamp
          hues={[
            "var(--patrick-lemon)",
            "var(--patrick-leaf)",
            "var(--patrick-teal)",
            "var(--patrick-blue)",
          ]}
          x={SUN.x}
          y={SUN.y + (free ? SKY : 0)}
          reach={440}
          edge
        />
      </span>
      <span className="patrick-set">
        <Sun />
        <Paper grain viewBox={view}>
          <Cast step={2}>
            <Sheet tone="hills" d={hills} />
          </Cast>
          <Cast step={2}>
            {TONES.map((tone, lane) => (
              <Sheet
                key={tone}
                tone={tone}
                lamp={BOW_LIGHT}
                d={strip(
                  (degrees) => {
                    const along = (BEGIN - degrees) / STAGE;
                    return bowPlace(along, weave.lane(lane, along));
                  },
                  -4,
                  endOf(lane),
                  (degrees) => bowWidth((BEGIN - degrees) / STAGE),
                  72,
                )}
              />
            ))}
            {Object.entries(slivers).map(([tone, d]) => (
              <Sheet key={tone} tone={tone} lamp={BOW_LIGHT} d={d} />
            ))}
          </Cast>
          <Weave
            plait={weave}
            tones={TONES}
            place={bowPlace}
            width={bowWidth}
            lamp={BOW_LIGHT}
          />
          <Cast step={2}>
            <Sheet tone="field" d={field} />
          </Cast>
          <Cast step={3}>
            <Sheet
              tone="joint"
              lamp={[SUN.x, 214, 150]}
              edge={0}
              d={wall.back}
            />
          </Cast>
          <Sheet tone="gleam" lamp={[SUN.x, 212, 112]} edge={0} d={wall.back} />
          <Sheet tone="gleam" lamp={[SUN.x, 208, 62]} edge={0} d={wall.back} />
          {wall.stones.map((d, index) => (
            <Cast key={d} step={1}>
              <Sheet tone={STONES[(index * 5) % STONES.length]} d={d} />
            </Cast>
          ))}
          <Cast step={2} glow={[0, -1]}>
            {wall.top.map((d, index) => (
              <Sheet key={d} tone={STONES[(index * 3) % STONES.length]} d={d} />
            ))}
          </Cast>
          <Cast step={1}>
            <Clover x={57} base={238} height={5} r={6.4} lean={-1} turn={-12} />
            <Clover x={67} base={241} height={6} r={5.2} lean={2} turn={26} />
            <Clover x={186} base={226} height={6} r={6} lean={1} turn={14} />
            <Clover x={228} base={243} height={6} r={6.4} lean={2} turn={-16} />
          </Cast>
          <Pot />
          {COINS.map(([dx, up, r]) => (
            <Cast key={dx} step={1}>
              <Sheet tone="gold" d={disc(POT.x + dx, above(up), r)} />
            </Cast>
          ))}
          <PotRim />
          <Cast step={2}>
            <Tuft x={350} base={276} size={18} seed={350} />
            {!free && <Tuft x={-10} base={258} size={22} seed={-10} />}
          </Cast>
        </Paper>
        <Glints />
        <WindyTufts
          x={232}
          base={268}
          sway={5.2}
          tufts={[
            [222, 21],
            [238, 15],
          ]}
        />
        <WindyTufts
          x={92}
          base={264}
          sway={5.7}
          tufts={[
            [92, 16],
            [106, 11],
          ]}
        />
        <Paper grain viewBox={view}>
          <Cast step={2}>
            <Sheet tone="turf" d={turf} />
            <Sheet tone="mown" edge={0} d={mown} />
          </Cast>
          <Cast step={2}>
            {fallen.map((place) => (
              <Fold key={place.seed} tone="lime" {...stone(place)} />
            ))}
          </Cast>
          <Cast step={2}>
            {plants.map((plant) => (
              <Clover key={plant.x} {...plant} />
            ))}
          </Cast>
        </Paper>
        <WindyClovers x={tall.x} base={tall.base} sway={3.4} plants={[tall]} />
        <WindyClovers
          x={248}
          base={271}
          sway={3.2}
          plants={[
            { x: 243, base: 273, height: 14, r: 8.5, lean: -4, turn: -24 },
            { x: 258, base: 271, height: 25, r: 12, lean: -4, turn: -10 },
          ]}
        />
        {/* The lucky one stands where the gold is. */}
        <WindyClovers
          x={274}
          base={273}
          sway={5.3}
          plants={[
            {
              x: 272,
              base: 273,
              height: 14,
              r: 9,
              lean: 3,
              turn: 16,
              hearts: 4,
            },
          ]}
        />
        <WindyClovers
          x={338}
          base={276}
          sway={3.55}
          plants={[
            { x: 334, base: 274, height: 21, r: 10.5, lean: 4, turn: 12 },
            { x: 348, base: 278, height: 12, r: 8, lean: 4, turn: 26 },
          ]}
        />
        {loose.map(({ tone, d, x, y, loop }) => (
          <span
            key={d}
            className="patrick-loose"
            style={{
              ...placed(x - 6, y - 6),
              animationDuration: `${loop[0]}s`,
              animationDelay: `-${loop[1]}s`,
            }}
          >
            <Paper viewBox={`${x - 6} ${y - 6} 12 20`}>
              <Cast step={2}>
                <Sheet tone={tone} lamp={BOW_LIGHT} d={d} />
              </Cast>
            </Paper>
          </span>
        ))}
      </span>
      <Glow
        color="var(--patrick-bloom)"
        x={(SUN.x / WIDTH) * 100}
        y={((SUN.y + 26) / HEIGHT) * 100}
        size={[230, 130]}
        strength={0.6}
        pulse="breath"
      />
    </MarginPiece>
  );
}
