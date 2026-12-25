// The answer in the lower left corner: a footbridge over still water, lanterns that float
// out under it to the far shore, and reeds in front.
import { Fragment } from "react";
import {
  Cast,
  curve,
  disc,
  Glow,
  grass,
  hill,
  Line,
  MarginPiece,
  type Point,
  polygon,
  Sheet,
  seededRandom,
} from "../../kit";
import { broken, type Floating, FloatingLantern, spark } from "./floating";
import { Moving } from "./hover";
import { loose, ripple, type Tongue, tide } from "./ripples";
import { RiverSwarm } from "./swarm";

/** The drawing runs from START to END. A narrow strip has only room for its right part,
 * from the end of the bridge on, so the piece is that part and the rest lies to the left
 * of it: the edge of a chat cuts the river there, and on Home it ends by itself. */
const [START, PIECE, END] = [-160, 160, 400];
const HEIGHT = 256;
const FLOOR = HEIGHT + 1;

const far = hill(
  [
    [8, 130],
    [44, 114],
    [78, 93],
    [104, 79],
    [124, 80],
    [158, 58],
    [192, 79],
    [232, 97],
    [280, 113],
    [330, 127],
  ],
  130,
);
const shoreAt = (x: number) => 115 + (x < 0 ? -x * 0.076 : (x / 330) * 9);
/** Round trees along the far shore. */
const wood = (from: number, to: number, tall: number, seed: string) => {
  const random = seededRandom(seed);
  let d = "";
  for (let x = from; x < to; x += 4 + random() * 7) {
    const r = tall * (0.45 + random() * 0.55);
    d += disc(x, shoreAt(x) - r * 0.6, r, r * (1 + random() * 0.4));
  }
  return d;
};
const shore =
  hill(
    [
      [-150, 129],
      [-96, 121],
      [-30, 113],
      [60, 114],
      [140, 116],
      [220, 120],
      [300, 124],
      [350, 128],
    ],
    131,
  ) +
  wood(-104, -58, 5, "wood-home") +
  wood(-44, -4, 7.4, "wood-far-left") +
  wood(-2, 88, 8.5, "wood-left") +
  wood(138, 206, 7, "wood-right") +
  wood(222, 244, 4, "wood-end") +
  [
    [102, 7.5],
    [116, 5.6],
    [128, 6.8],
    [214, 4.6],
  ]
    .map(([x, half]) => {
      const y = shoreAt(x) + 1;
      const q = (dx: number, dy: number): Point => [
        x + dx * half,
        y - dy * half,
      ];
      return polygon([
        q(-0.7, 0),
        q(-0.7, 0.85),
        q(-1.15, 0.75),
        q(-0.32, 1.6),
        q(0.32, 1.6),
        q(1.15, 0.75),
        q(0.7, 0.85),
        q(0.7, 0),
      ]);
    })
    .join("");

/** The town lights its lanterns: small ones, close together and never in a row. */
const lamps = (from: number, to: number, seed: string) => {
  const random = seededRandom(seed);
  let lights = "";
  let streaks = "";
  for (let x = from; x < to; x += 4 + random() * 10) {
    const y = shoreAt(x) + 2.4 + random() * 3.6;
    const r = 0.7 + random() ** 2 * 1.1;
    lights += spark(x, y, r);
    streaks +=
      ripple(x, y + 7 + random() * 2, 1.6 + r * 1.8, 0.65) +
      ripple(x + random() - 0.5, y + 11 + random() * 3, 1 + r * 1.2, 0.5);
  }
  return { lights, streaks };
};
const town = [lamps(4, 330, "town"), lamps(-112, 0, "town-home")];

/** The deck rises in the middle. */
const MIDDLE = 114;
const deckAt = (x: number) => 141 + ((x - MIDDLE) / 100) ** 2 * 17.4;
const along = (from: number, to: number): readonly Point[] =>
  Array.from({ length: 9 }, (_, index): Point => {
    const x = from + ((to - from) * index) / 8;
    return [x, deckAt(x)];
  });
const DECK = along(12, 214);
const posts = [24, 60, 97, 134, 171, 207];
const line = (up: number, to = 207) =>
  curve(along(22, to).map(([x, y]) => [x, y - up] as const));
const legs = posts
  .map((x) =>
    polygon([
      [x - 2, deckAt(x) - 22],
      [x + 2, deckAt(x) - 22],
      [x + 2.4, 186],
      [x - 2.4, 186],
    ]),
  )
  .join("");
const caps = posts
  .map((x) => {
    const y = deckAt(x) - 20.4;
    return (
      polygon([
        [x - 3, y],
        [x - 3, y - 1.8],
        [x + 3, y - 1.8],
        [x + 3, y],
      ]) +
      polygon(
        [
          [x - 2, y - 1.8],
          [x - 2.2, y - 4],
          [x, y - 7.6],
          [x + 2.2, y - 4],
          [x + 2, y - 1.8],
        ],
        1,
      )
    );
  })
  .join("");
const deck = `${curve(DECK)}L214 ${(deckAt(214) + 5.6).toFixed(1)}${curve(
  [...DECK].reverse().map(([x, y]) => [x, y + 5.6] as const),
).replace(/^M[^C]*/, "")}Z`;
const braces = posts
  .slice(0, -1)
  .map((x, index) => {
    const next = posts[index + 1];
    return `M${x} ${deckAt(x) + 7}L${next} 179M${next} ${deckAt(next) + 7}L${x} 179`;
  })
  .join("");

/** The stone lantern where the bridge lands. */
const STONE = { x: 238, base: 162.4 };
const s = (dx: number, dy: number): Point => [STONE.x + dx, STONE.base - dy];
const stoneLantern = {
  body:
    polygon([s(-6, -1), s(-5, 2.4), s(5, 2.4), s(6, -1)]) +
    polygon([s(-2.2, 2), s(-1.9, 11), s(1.9, 11), s(2.2, 2)]) +
    polygon([s(-5, 11), s(-5.6, 13), s(5.6, 13), s(5, 11)]) +
    polygon([s(-4, 13), s(-4, 20.6), s(4, 20.6), s(4, 13)]),
  roof:
    polygon(
      [
        s(-8.4, 20),
        s(-7.6, 21.6),
        s(-2.4, 25.6),
        s(2.4, 25.6),
        s(7.6, 21.6),
        s(8.4, 20),
      ],
      0.7,
    ) + disc(...s(0, 27.4), 1.7, 2.2),
  window: polygon(
    [s(-2.3, 14.4), s(-2.3, 19.2), s(2.3, 19.2), s(2.3, 14.4)],
    0.5,
  ),
};
/** The other end of the bridge. */
const landing = hill(
  [
    [-52, 183],
    [-34, 175],
    [-10, 168],
    [14, 168.4],
    [34, 174],
    [50, 183],
  ],
  184,
);
const islet = hill(
  [
    [186, 182],
    [197, 167],
    [214, 159.4],
    [238, 161],
    [260, 168],
    [276, 182],
  ],
  183,
);

const near: Floating[] = [
  { x: 306, y: 221, size: 28 },
  { x: 238, y: 207, size: 20 },
];
const middle: Floating[] = [
  { x: 322, y: 179, size: 14.5 },
  { x: 292, y: 167, size: 10.5 },
];
const distant = [
  [318, 160, 2.4],
  [298, 153, 2],
  [334, 152, 2],
  [312, 146, 1.7],
  [284, 146, 1.6],
  [330, 141, 1.5],
  [300, 139, 1.4],
  [318, 134.5, 1.2],
  [276, 138, 1.4],
  [260, 146, 1.6],
  [-28, 150, 1.8],
  [-58, 144, 1.5],
  [-84, 152, 1.9],
  [-104, 143, 1.4],
  [-120, 158, 1.6],
] as const;
/** Still, on the part of the river that only Home shows. */
const HOME_LANTERN: Floating = { x: -86, y: 212, size: 17 };

/** Some of the far lights twinkle: they are larger here and fade in and out. */
const shimmer = distant
  .filter(([x], index) => index % 2 && x > 90)
  .map(
    ([x, y, r]) =>
      spark(x, y + 0.4, r * 1.35) + ripple(x, y + r * 1.8, r * 3, 0.8),
  )
  .concat(
    [124, 152, 178, 206, 232].map((x, index) =>
      spark(x, shoreAt(x) + 4 + (index % 3), 1.5),
    ),
  )
  .join("");

/** Reeds and a cattail that lean over the water. */
const reeds =
  grass({
    x: 30,
    base: FLOOR,
    width: 92,
    height: 140,
    blades: 9,
    thick: 3.6,
    lean: 0.2,
    seed: "reed-tall",
  }) +
  grass({
    x: -30,
    base: FLOOR,
    width: 56,
    height: 78,
    blades: 7,
    thick: 2.8,
    lean: -0.24,
    seed: "reed-home",
  }) +
  grass({
    x: 78,
    base: FLOOR,
    width: 70,
    height: 84,
    blades: 8,
    thick: 3,
    lean: 0.34,
    seed: "reed-low",
  }) +
  grass({
    // Its tips stay left of PIECE, or one sticks out of the sidebar on a narrow Home.
    x: 124,
    base: FLOOR,
    width: 44,
    height: 46,
    blades: 6,
    thick: 2.4,
    lean: 0.4,
    seed: "reed-end",
  });
const cattail = (foot: number, tip: number, top: number, long: number) => {
  const stalk = curve([
    [foot, FLOOR],
    [foot + (tip - foot) * 0.3, FLOOR - (FLOOR - top) * 0.55],
    [tip, top],
  ]);
  const lean = Math.atan2((tip - foot) * 1.35, FLOOR - top);
  const [sin, cos] = [Math.sin(lean), Math.cos(lean)];
  const q = (along: number, across: number): Point => [
    tip - sin * along + cos * across,
    top + cos * along + sin * across,
  ];
  return {
    stalk,
    head: polygon(
      [q(7, -2.3), q(7, 2.3), q(7 + long, 2.3), q(7 + long, -2.3)],
      2.3,
    ),
  };
};
const cattails = [
  cattail(46, 60, 112, 19),
  cattail(56, 82, 142, 16),
  cattail(20, 18, 136, 17),
];

/** It drifts with its light on the water below it. */
const FloatingNear = ({ at, seconds }: { at: Floating; seconds: number }) => {
  const one = { x: 0, y: 0, size: at.size };
  const half = Math.ceil(at.size * 0.86);
  return (
    <Moving
      kind="drift"
      seconds={seconds}
      x={at.x - PIECE}
      y={at.y}
      box={[
        -half,
        -Math.ceil(at.size * 1.2),
        half * 2,
        Math.ceil(at.size * 2.6),
      ]}
      grain
    >
      <Sheet
        tone="glint"
        edge={0}
        lamp={[0, 0, at.size * 1.7]}
        d={broken(one, 6)}
      />
      <Cast step={1}>
        <FloatingLantern {...one} />
      </Cast>
    </Moving>
  );
};

/** The four sheets of the river, from the far shore to the front. The upper tongue of
 * each is the longest: it hides the foot of what stands behind it. */
const TIDES: readonly (readonly Tongue[])[] = [
  [
    [-152, 392, 130.4, 7],
    [-128, 344, 137, 9],
    [-142, 372, 143.5, 8],
  ],
  [
    [-150, 384, 152, 9],
    [-118, 350, 160, 9],
    [-138, 390, 168.4, 9.4],
    [-108, 342, 174, 5],
  ],
  [
    [-146, 380, 180.6, 9],
    [-112, 346, 189, 10],
    [-134, 388, 198.6, 11],
  ],
  [
    [-140, 392, 208.6, 10],
    [-106, 348, 217.6, 10],
    [-128, 380, 227.6, 12],
    [-94, 336, 238.6, 12],
    [-112, 360, 250.6, 14],
  ],
];
const [tide1, tide2, tide3, tide4] = TIDES.map((tongues) => tide(tongues));
const looseEnds = [
  { tone: "tide1", rows: [130, 148] },
  { tone: "tide2", rows: [152, 176] },
  { tone: "tide3", rows: [182, 203] },
  { tone: "tide4", rows: [210, 248] },
].map(({ tone, rows: [top, bottom] }, index) => ({
  tone,
  d:
    loose(`right-${tone}`, [352, 396], [top, bottom], index === 3 ? 6 : 4) +
    loose(`left-${tone}`, [-112, -154], [top, bottom], index === 3 ? 6 : 4),
}));

export const Water = () => (
  <MarginPiece
    side="left"
    anchor="bottom"
    width={END - PIECE}
    height={HEIGHT}
    least={0.62}
  >
    <Glow
      color="var(--lantern-haze)"
      x={37}
      y={49}
      size={[440, 230]}
      strength={0.62}
    />
    <RiverSwarm x={-PIECE} />
    <Moving
      kind="river"
      x={-PIECE}
      y={0}
      box={[START, 0, END - START, HEIGHT]}
      grain
    >
      {looseEnds.map(({ tone, d }) => (
        <Sheet key={tone} tone={tone} edge={0} d={d} />
      ))}
      <Cast step={1}>
        <Sheet tone="far" d={far} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="shore" d={shore} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="tide1" d={tide1} />
      </Cast>
      {town.map(({ streaks, lights }, index) => (
        <Fragment key={lights}>
          <Sheet
            tone="glint"
            edge={0}
            lamp={[index ? -10 : 250, 130, index ? 150 : 200]}
            d={streaks}
          />
          <Sheet tone="pane" edge={0} d={lights} />
        </Fragment>
      ))}
      <Cast step={2}>
        <Sheet tone="tide2" d={tide2} />
      </Cast>
      <Sheet
        tone="glint"
        edge={0}
        lamp={[300, 150, 80]}
        d={distant
          .map(
            ([x, y, r]) =>
              ripple(x, y + r * 1.4, r * 2.2, 0.7) +
              ripple(x + 0.6, y + r * 3.4, r * 1.6, 0.6) +
              ripple(x - 0.5, y + r * 5.6, r, 0.5),
          )
          .join("")}
      />
      <Sheet
        tone="pane"
        edge={0}
        d={distant.map(([x, y, r]) => spark(x, y, r)).join("")}
      />
      <Line tone="rail" width={1.6} d={line(20.6, 210)} />
      <Line tone="rail" width={1.3} d={braces} />
      <Cast step={2}>
        <Sheet tone="bridge" d={legs + caps} />
        <Sheet tone="bridge" d={deck} />
        <Line tone="bridge" width={2.4} d={line(17)} />
        <Line tone="bridge" width={1.5} d={line(9)} />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="islet"
          d={
            landing +
            islet +
            grass({
              x: -24,
              base: 175,
              width: 20,
              height: 18,
              blades: 6,
              thick: 1.6,
              lean: -0.3,
              seed: "landing",
            }) +
            grass({
              x: 256,
              base: 172,
              width: 22,
              height: 17,
              blades: 6,
              thick: 1.6,
              lean: 0.3,
              seed: "islet",
            })
          }
        />
      </Cast>
      <Cast step={1}>
        <Sheet tone="stone" d={stoneLantern.body} />
        <Sheet tone="pane" edge={0} d={stoneLantern.window} />
        <Sheet tone="stone" d={stoneLantern.roof} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="tide3" d={tide3} />
      </Cast>
      <Sheet
        tone="glint"
        edge={0}
        lamp={[STONE.x, 180, 26]}
        d={
          ripple(STONE.x, 180, 6, 1) +
          ripple(STONE.x + 1, 185, 4.6, 0.9) +
          ripple(STONE.x - 0.6, 190.6, 3, 0.8)
        }
      />
      {middle.map((one) => (
        <Sheet
          key={one.x}
          tone="glint"
          edge={0}
          lamp={[one.x, one.y, one.size * 1.9]}
          d={broken(one)}
        />
      ))}
      {middle.map((one) => (
        <Cast key={one.x} step={1}>
          <FloatingLantern {...one} />
        </Cast>
      ))}
      <Cast step={2}>
        <Sheet tone="tide4" d={tide4} />
      </Cast>
      <Sheet
        tone="glint"
        edge={0}
        lamp={[HOME_LANTERN.x, HOME_LANTERN.y, HOME_LANTERN.size * 1.8]}
        d={broken(HOME_LANTERN)}
      />
      <Cast step={1}>
        <FloatingLantern {...HOME_LANTERN} />
      </Cast>
      <Cast step={2}>
        <Sheet
          tone="reed-back"
          d={grass({
            x: 58,
            base: FLOOR,
            width: 130,
            height: 108,
            blades: 9,
            thick: 3,
            lean: 0.1,
            seed: "reed-back",
          })}
        />
      </Cast>
      <Cast step={2}>
        {cattails.map(({ stalk }) => (
          <Line key={stalk} tone="reed" width={1.5} d={stalk} />
        ))}
        {cattails.map(({ head }) => (
          <Sheet key={head} tone="cattail" d={head} />
        ))}
        <Sheet tone="reed" d={reeds} />
        <Sheet
          tone="bank"
          d={hill(
            [
              [-92, 258],
              [-58, 246],
              [-22, 236],
              [28, 231],
              [84, 238],
              [130, 246],
              [178, 257],
            ],
            FLOOR,
          )}
        />
      </Cast>
    </Moving>
    <FloatingNear at={near[1]} seconds={53} />
    <FloatingNear at={near[0]} seconds={61} />
    <Moving
      kind="shimmer"
      seconds={47}
      x={-PIECE}
      y={0}
      box={[90, 118, 260, 44]}
    >
      <Sheet tone="pane" edge={0} d={shimmer} />
    </Moving>
  </MarginPiece>
);
