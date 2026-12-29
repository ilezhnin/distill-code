// The lamp of the picture: a bent street lamp, its light cut into the fog, a ladder
// against its post, and somebody below it who does not mind.
import type { ReactNode } from "react";
import {
  Cast,
  disc,
  Firelight,
  Fold,
  fence,
  hill,
  Lamp,
  MarginPiece,
  Paper,
  Pivot,
  type Point,
  polygon,
  Sheet,
  seededRandom,
} from "../../kit";
import { Cat, CatTail } from "./cat";
import { Beam, Bloom } from "./light";
import { crooked, fog, ladder, moth, rod, shade } from "./shapes";

const [WIDTH, HEIGHT] = [318, 330];
const BOX = `0 0 ${WIDTH} ${HEIGHT}`;
/** Beside a wide panel the street goes on, with a fence and the town behind it. On Home
 * it runs out below the sidebar, which a chat panel never shows. */
const LEFT = 150;
const WIDE_BOX = `${-LEFT} 0 ${LEFT + 560} ${HEIGHT}`;
const CLOSE_BOX = `${-LEFT} 0 ${LEFT + WIDTH} ${HEIGHT}`;
const GROUND = 306;

/** The post leans away, bows over and looks down at the cat. */
const post = rod(
  [
    [92, 306],
    [92, 270],
    [77, 232],
    [69, 188],
    [80, 138],
    [103, 90],
    [140, 55],
    [182, 48],
    [207, 76],
  ],
  (share) => 11 - 4.8 * share,
);
const head = shade(205, 80, 13);
const [bx, by] = head.middle;

/** Lamplighters lean their ladder against such a bar. */
const bar =
  polygon(
    [
      [58, 137],
      [121, 131],
      [121.3, 134.6],
      [58.3, 140.6],
    ],
    1,
  ) +
  disc(57.4, 138.8, 3.2) +
  disc(122, 132.7, 3.2);
const pedestal =
  polygon(
    [
      [72, 310],
      [74, 301],
      [111, 301],
      [113, 310],
    ],
    1.6,
  ) +
  polygon(
    [
      [79, 302],
      [83, 283],
      [100, 283],
      [105, 302],
    ],
    2.4,
  );
const rings =
  polygon(
    [
      [82, 284.4],
      [81.6, 280],
      [101.4, 280],
      [101, 284.4],
    ],
    1.4,
  ) +
  polygon(
    [
      [71.6, 230],
      [71, 226],
      [84, 222.6],
      [85, 226.4],
    ],
    1.2,
  );

const HUES = [
  "var(--friday-sodium)",
  "var(--friday-copper)",
  "var(--friday-rose)",
  "var(--friday-violet)",
] as const;

const steps = ladder({
  x: 220,
  base: GROUND,
  length: 224,
  width: 21,
  lean: 29.6,
  rungs: 13,
  loose: 9,
});

/** The town behind, as far as the fog lets it through. */
const town =
  crooked(300, 322, 40, 74, 6, 8) +
  crooked(352, 326, 32, 92, -5) +
  crooked(398, 330, 46, 68, 5, -7) +
  crooked(456, 334, 30, 60, -4);
const awake = polygon([
  [362.6, 272],
  [362.2, 263.4],
  [369, 263],
  [369.4, 271.8],
]);

/** The end of the street on the left. */
const SLOPE: readonly Point[] = [
  [-142, 331],
  [-104, 320],
  [-52, 306],
  [0, 299],
];
const LONG: readonly Point[] = [
  ...SLOPE,
  [70, 297],
  [160, 299],
  [250, 303],
  [330, 310],
  [440, 321],
  [548, 331],
];
const SHORT: readonly Point[] = [
  ...SLOPE,
  [70, 297],
  [160, 299],
  [234, 303],
  [282, 314],
  [316, 331],
];
/** Rows of round stones as far as the ground reaches. The first row makes the crest
 * bumpy. */
const cobbles = (crest: readonly Point[]) => {
  const random = seededRandom("cobbles");
  const start = crest[0][0] + 24;
  const end = crest[crest.length - 1][0] - 28;
  const crestAt = (x: number) => {
    const next = Math.max(
      1,
      crest.findIndex(([far]) => far >= x),
    );
    const [[ax, ay], [cx, cy]] = [crest[next - 1], crest[next]];
    return ay + ((cy - ay) * (x - ax)) / (cx - ax);
  };
  let d = "";
  for (const [row, high] of [6.4, 7.6, 9, 10].entries()) {
    let x = start + row * 5;
    while (x < end) {
      const wide = 10 + row * 2.6 + random() * (6 + row);
      const top = crestAt(x + wide / 2) - 2 + row * 8.2 + random() * 1.2;
      d += polygon(
        [
          [x, top + high],
          [x + wide * 0.1, top + 0.6 + random()],
          [x + wide * 0.5, top - 0.4],
          [x + wide * 0.92, top + 0.4 + random()],
          [x + wide, top + high],
          [x + wide * 0.5, top + high + 0.7],
        ],
        3.4,
      );
      x += wide + 1.5 + random();
    }
  }
  return d;
};
const streets = [LONG, SHORT].map((crest) => ({
  ground: hill(crest, HEIGHT + 1),
  stones: cobbles(crest),
}));
const Street = ({ ground, stones }: (typeof streets)[number]) => (
  <>
    <Cast step={2}>
      <Sheet tone="street" lamp={[160, 306, 330]} d={ground} />
    </Cast>
    <Sheet tone="cobble" lamp={[160, 306, 210]} edge={0.5} d={stones} />
  </>
);
const slats = fence({
  from: 286,
  to: 476,
  base: 312,
  height: 44,
  step: 15.6,
  slat: 6.2,
  wild: 0.9,
  slope: 0.095,
  seed: "thirteen",
});

/** Where the light of the lamp ends on the ground. */
const outer = [head.left, head.right, [292, GROUND], [24, GROUND]] as const;
const inner = [
  [bx - 24, by - 5.6],
  [bx + 21, by + 4.9],
  [246, GROUND],
  [96, GROUND],
] as const satisfies readonly Point[];
/** The same light down to the lower edge of the picture: in the fog in front of the
 * street, and behind it, where a short street already falls away. */
const down = ([a, b, c, d]: readonly [Point, Point, Point, Point]) => {
  const onward = ([ax, ay]: Point, [cx]: Point): Point => [
    ax + ((cx - ax) * (HEIGHT + 4 - ay)) / (GROUND - ay),
    HEIGHT + 4,
  ];
  return [a, b, onward(b, c), onward(a, d)] as const;
};
const cone = {
  clipPath: `polygon(${down(outer)
    .map((point) =>
      point
        .map((value) => `calc(${value.toFixed(1)} * var(--kit-unit))`)
        .join(" "),
    )
    .join(", ")})`,
};

/** Fog that slides. What crosses the light is there a second time, in its colour. */
const Bank = ({
  name,
  tone,
  d,
  over,
  box,
}: {
  name: string;
  tone: "fog" | "haze";
  d: string;
  /** A second, smaller sheet that lies on the first one. */
  over: string;
  box: string;
}) => (
  <Pivot x={0} y={0} className={`friday-bank friday-bank-${name}`}>
    <Paper viewBox={box}>
      {[d, over].map((sheet, index) => (
        <Cast key={sheet} step={index ? 1 : 2}>
          <Sheet
            tone={index ? `${tone}-near` : tone}
            d={sheet}
            lamp={tone === "haze" ? [bx, by, 210] : undefined}
          />
        </Cast>
      ))}
    </Paper>
  </Pivot>
);
const BANKS = {
  back: {
    d: fog(178, [16, 226, 13], [62, 296, 17], [34, 188, 12]),
    over: fog(188, [96, 172, 9], [44, 248, 12], [118, 214, 8]),
    box: "0 170 312 62",
  },
  low: {
    d: fog(289, [-96, 92, 12], [-140, 138, 14], [-72, 58, 11]),
    over: fog(297, [-52, 60, 9], [-112, 112, 11], [-84, 34, 12]),
    box: "-144 281 296 54",
  },
  far: {
    d: fog(299, [372, 470, 8], [318, 548, 12], [404, 512, 9]),
    over: fog(305, [420, 492, 7], [352, 526, 9], [438, 478, 8]),
    box: "310 291 246 42",
  },
} as const;

/** The same lamp for the pieces of the mirror, its bulb at 0 0. */
export const LampInGlass = () => (
  <g transform={`translate(${-bx} ${-by - 4})`}>
    <Beam
      color="var(--friday-beam)"
      end="var(--friday-ember)"
      from={0.75}
      to={0.2}
      corners={outer}
    />
    <Bloom color="var(--friday-beam)" x={bx} y={by + 6} r={120} />
    <Sheet tone="reflected" edge={0} d={post + head.collar} />
    <Sheet tone="mouth" edge={0} d={head.mouth} />
    <Sheet tone="reflected" edge={0} d={head.skin.lit + head.skin.shade} />
    <Sheet tone="bulb" edge={0} d={disc(bx - 1, by + 4.4, 13)} />
  </g>
);

/** All that the lamp gives: its light wavers as one, also what the fog has of it. */
const Light = ({ children }: { children: ReactNode }) => (
  <Firelight flame="street">{children}</Firelight>
);

/** It circles the bulb on its way in loops.css. */
const Moth = ({ name }: { name: "near" | "far" }) => (
  <Pivot x={bx - 4} y={by + 12} className={`friday-moth friday-moth-${name}`}>
    <span className="friday-wings">
      <Paper viewBox="-10 -9 20 18">
        <Cast step={1}>
          <Fold tone="moth" {...moth} edge={0.3} />
          <Sheet tone="moth-body" edge={0} d={moth.body} />
        </Cast>
      </Paper>
    </span>
  </Pivot>
);

export const StreetLamp = () => (
  <MarginPiece
    side="left"
    anchor="bottom-corner"
    width={WIDTH}
    height={HEIGHT}
    least={0.3}
  >
    <Lamp hues={HUES} x={bx - 8} y={by + 26} reach={410} edge />
    <Light>
      <Paper viewBox={BOX}>
        <Beam
          color="var(--friday-beam)"
          end="var(--friday-ember)"
          from={0.5}
          to={0.12}
          corners={down(outer)}
        />
        <Beam
          color="var(--friday-heart)"
          end="var(--friday-ember)"
          from={0.55}
          to={0.06}
          corners={down(inner)}
        />
      </Paper>
    </Light>
    <span className="friday-wide">
      <Paper viewBox={WIDE_BOX}>
        <Cast step={2}>
          <Sheet tone="town" d={town} />
        </Cast>
        <Sheet tone="pane-low" edge={0} d={awake} />
      </Paper>
      <Firelight room="town">
        <Paper viewBox="360 262 12 12">
          <Sheet tone="pane" edge={0} d={awake} />
        </Paper>
      </Firelight>
    </span>
    <Bank name="back" tone="fog" {...BANKS.back} />
    <Light>
      <span className="friday-cone" style={cone}>
        <Bank name="back" tone="haze" {...BANKS.back} />
      </span>
    </Light>
    <span className="friday-wide">
      <Paper grain viewBox={WIDE_BOX}>
        <Cast step={2}>
          <Sheet tone="slat" lamp={[bx, by, 360]} d={slats} />
        </Cast>
        <Street {...streets[0]} />
      </Paper>
    </span>
    <span className="friday-close">
      <Paper grain viewBox={CLOSE_BOX}>
        <Street {...streets[1]} />
      </Paper>
    </span>
    <Paper grain viewBox={BOX}>
      <Cast step={3} glow={[1, 0]}>
        <Sheet tone="iron" d={post} />
        <Sheet tone="iron" d={bar} />
        <Sheet tone="iron" d={pedestal} />
        <Sheet tone="iron" d={rings} />
      </Cast>
      <Cast step={3} glow={[1, 0]}>
        <Sheet tone="wood" d={steps.rungs} />
        <Sheet tone="wood" d={steps.rails} />
      </Cast>
      <Cast step={3}>
        <Sheet tone="iron" d={head.collar} />
        <Sheet tone="mouth" edge={0} d={head.mouth} lamp={[bx, by, 46]} />
        <Fold tone="enamel" {...head.skin} />
        <Sheet tone="enamel" d={head.brim} />
      </Cast>
      {/* Smaller than the bulb, or it had a dark ring. */}
      <Sheet tone="bulb-low" edge={0} d={disc(bx - 1, by + 4.4, 7.8)} />
    </Paper>
    <Light>
      <Paper viewBox="164 48 86 74">
        <Bloom color="var(--friday-heart)" x={bx} y={by + 5} r={36} />
        <Sheet tone="bulb" edge={0} d={disc(bx - 1, by + 4.4, 9)} />
      </Paper>
    </Light>
    <CatTail />
    <Paper grain viewBox={BOX}>
      <Cat />
    </Paper>
    <Moth name="far" />
    <Moth name="near" />
    <span className="friday-wide">
      <Bank name="far" tone="fog" {...BANKS.far} />
    </span>
    <Bank name="low" tone="fog" {...BANKS.low} />
    <Light>
      <span className="friday-cone" style={cone}>
        <Bank name="low" tone="haze" {...BANKS.low} />
      </span>
    </Light>
  </MarginPiece>
);
