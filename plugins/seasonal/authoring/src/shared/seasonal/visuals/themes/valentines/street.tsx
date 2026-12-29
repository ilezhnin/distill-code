// The picture in the lower right corner: a pillar box below a street lamp whose hood
// has a heart cut in it, so that hearts of light lie on the wall. Alley is a narrow cut
// of the same street, for a window without room for the whole one.
import type { ReactNode } from "react";
import {
  bough,
  Cast,
  curve,
  Firelight,
  Fold,
  frame,
  Glow,
  Hanging,
  hill,
  Lamp,
  Line,
  leaf,
  MarginPiece,
  Paper,
  petal,
  type Point,
  polygon,
  Sheet,
  Smoke,
} from "../../kit";
import {
  cobbles,
  crook,
  flameBelow,
  foot,
  HUES,
  Lantern,
  litSide,
  PillarBox,
  sleeve,
} from "./furniture";
import { Bud, Letter, Rose, SealedLetter } from "./paper";
import { wholeHeart } from "./shapes";

const [WIDTH, HEIGHT] = [290, 312];
const FLOOR = HEIGHT + 2;
const HOOK: Point = [139, 80];
const FLAME = flameBelow(HOOK);
const POST = 216;
const BOX = { x: 98, base: 292 };

/** The bed of the pavement. It rises out of the panel's floor and leaves through its
 * side, like the last house. */
const bed = hill(
  [
    [2, FLOOR],
    [13, 302],
    [40, 291],
    [86, 285],
    [150, 283],
    [214, 283],
    [256, 284],
    [WIDTH + 8, 286],
  ],
  FLOOR,
);
const paving = cobbles(
  [
    { from: 84, to: 262, y: 285.4, high: 4.6, wide: 13 },
    { from: 47, to: WIDTH + 6, y: 290.6, high: 5.6, wide: 15 },
    { from: 24, to: WIDTH + 6, y: 297, high: 6.8, wide: 17.5 },
    { from: 11, to: WIDTH + 6, y: 304.8, high: 8, wide: 20 },
  ],
  "valentines-cobbles",
);

/** The other side of the street in two sheets, all houses of one block. */
const gables = (() => {
  const top = (y: number) => 291 - y;
  const steps = (x: number, half: number, wall: number, count: number) => {
    const side = (mirror: number): Point[] =>
      Array.from({ length: count }, (_, step): Point[] => {
        const [out, up] = [half * (1 - step / count), top(wall + step * 6.4)];
        return [
          [x + mirror * out, up],
          [x + mirror * out, up - 6.4],
        ];
      }).flat();
    return polygon([
      [x - half, FLOOR],
      ...side(-1),
      ...side(1).reverse(),
      [x + half, FLOOR],
    ]);
  };
  const p = (x: number, y: number) => `${x} ${top(y)}`;
  return {
    back:
      polygon([
        [163, FLOOR],
        [163, top(56)],
        [184, top(84)],
        [205, top(56)],
        [205, FLOOR],
      ]) +
      polygon([
        [192, top(60)],
        [192, top(90)],
        [198.5, top(90)],
        [198.5, top(56)],
      ]) +
      polygon([
        [202, FLOOR],
        [202, top(40)],
        [208, top(56)],
        [236, top(56)],
        [242, top(40)],
        [242, FLOOR],
      ]) +
      polygon([
        [262, FLOOR],
        [262, top(34)],
        [280, top(58)],
        [298, top(34)],
        [298, FLOOR],
      ]),
    front:
      steps(149, 17, 38, 4) +
      // A gable with a neck and two scrolls.
      `M234 ${FLOOR}L${p(234, 43)}C${p(241, 44)} ${p(242.5, 49)} ${p(242.5, 57)}C${p(242.5, 66)} ${p(258.5, 66)} ${p(258.5, 57)}C${p(258.5, 49)} ${p(260, 44)} ${p(267, 43)}L267 ${FLOOR}Z`,
  };
})();
const panes = (at: readonly Point[]) =>
  at
    .map(([x, y]) =>
      polygon([
        [x - 2.5, y - 3.6],
        [x + 2.5, y - 3.6],
        [x + 2.5, y + 3.6],
        [x - 2.5, y + 3.6],
      ]),
    )
    .join("");
/** The lit windows of three houses. Each keeps a time of its own. */
const HOMES: readonly (readonly Point[])[] = [
  [[149, 249]],
  [
    [177.5, 243],
    [190, 243],
  ],
  [[272.5, 262]],
];
/** The mouth of the chimney on the middle one. */
const CHIMNEY: Point = [195.2, 202];

/** What the heart in the hood throws on the wall: larger with every step away, and only
 * where nothing stands in the way. */
const hearts = (
  [
    [-100, 118, 14],
    [-57, 140, 20],
    [-34, 190, 27],
    [-2, 150, 22],
  ] as const
)
  .map(([turn, far, size]) => {
    const [x, y] = frame(0, 0, turn)(far, 0);
    return wholeHeart({ x, y, turn, size });
  })
  .join("");

/** Two scrolls grow out of the post, cross, and close a heart in the bow of the lamp. */
const scrolls = (
  [
    [
      [POST - 1, 139],
      [POST - 9, 131],
      [195, 117],
      [180, 100],
      [169, 85],
      [166.5, 71],
      [172, 61],
      [181.5, 60],
      [187, 67],
      [184.5, 74],
      [179, 73],
    ],
    [
      [POST - 1, 105],
      [POST - 8, 108.5],
      [189, 111],
      [200, 98],
      [207.5, 84],
      [208, 70.5],
      [201.5, 61.5],
      [192.5, 60.5],
      [187, 67],
      [189.5, 74.5],
      [195, 73],
    ],
  ] as const
)
  .map((line) => bough({ line, thick: 3.6, thin: 2.1 }).d)
  .join("");

const iron =
  crook(POST, 292, HOOK) +
  foot(POST, 293) +
  sleeve(POST, 136, 7, 4.4) +
  sleeve(POST, 102, 6.4, 3.8);

/** The rose winds around the post at x: half of each turn passes behind it. */
const winding =
  (x: number, base: number) =>
  (y: number): Point => [
    x + 1 + Math.cos(((base - y) / 44) * Math.PI) * 9.4,
    y,
  ];
const stem = (vine: (y: number) => Point, from: number, to: number) =>
  curve(
    Array.from({ length: 9 }, (_, step) =>
      vine(from + ((to - from) * step) / 8),
    ),
  );
/** `[place on the stem, turn, length]` */
const leaves = (each: readonly (readonly [Point, number, number])[]) =>
  each.map(([[x, y], turn, length]) =>
    leaf({ x, y, turn, length, width: length * 0.56, belly: 0.46 }),
  );

const vine = winding(POST, 292);
const behind = stem(vine, 248, 204) + stem(vine, 160, 116);
const before =
  stem(vine, 292, 248) +
  stem(vine, 204, 160) +
  // Above the post it leaves the turn and follows the bow.
  curve([
    vine(116),
    vine(106),
    [221.5, 93],
    [224.5, 80],
    [219.5, 60],
    [205, 42],
    [186, 32.5],
  ]) +
  curve([vine(270), [236, 262]]) +
  curve([vine(180), [209, 180]]);
const foliage = leaves([
  [vine(284), 104, 19],
  [vine(262), -82, 17],
  [vine(236), -48, 18],
  [vine(243), -104, 15],
  [vine(206), 66, 17],
  [vine(184), 28, 13],
  [vine(190), -126, 16],
  [vine(128), 54, 16],
  [vine(136), 112, 13],
  [[223, 88], 96, 16],
  [[222.5, 68], 50, 16],
  [[211, 48], 20, 16],
  [[187, 33], -4, 14],
]);

/** The young ends of the rose. Each has a bud and nods around the place where it leaves
 * the stem, which a flower or a leaf covers. */
const SHOOTS = [
  {
    root: [186, 32.5],
    line: [
      [186, 32.5],
      [168, 32],
      [151, 41],
    ],
    green: leaves([
      [[173, 31.6], -148, 13],
      [[160, 35], -42, 14],
    ]),
    bud: { x: 152, y: 40.4, turn: -118, size: 12.5 },
    box: "-54 -24 66 52",
    swing: -1.6,
    sway: -2,
  },
  {
    root: [209, 180],
    line: [
      [209, 180],
      [200, 177],
    ],
    green: [],
    bud: { x: 201, y: 177.4, turn: -58, size: 13.5 },
    box: "-36 -28 48 42",
    swing: -3,
    sway: -4.4,
  },
  {
    root: [232, 264],
    line: [
      [232, 264],
      [237, 261],
      [245, 250],
    ],
    green: leaves([[[240, 257], 78, 19]]),
    bud: { x: 245, y: 251, turn: 28, size: 15 },
    box: "-10 -42 54 58",
    swing: -2.2,
    sway: -3,
  },
] as const satisfies readonly {
  readonly root: Point;
  readonly line: readonly Point[];
  readonly [other: string]: unknown;
}[];
const Shoots = () =>
  SHOOTS.map(({ root: [x, y], line, green, bud, box, swing, sway }) => (
    <Hanging key={box} x={x} y={y} thread={0} swing={swing} sway={sway}>
      <Paper grain viewBox={box}>
        <g transform={`translate(${-x} ${-y})`}>
          <Cast step={1}>
            <Line tone="stem" width={2.2} d={curve(line)} />
          </Cast>
          <Cast step={2}>
            {green.map((each) => (
              <Fold key={each.lit} tone="leaf" edge={0.5} {...each} />
            ))}
          </Cast>
          <Bud {...bud} />
        </g>
      </Paper>
    </Hanging>
  ));

/** Petals that lie on the stones. */
const fallen = (
  [
    [176, 293, 62, 8],
    [262, 300, -70, 7.4],
    [188, 305, -48, 7],
  ] as const
).map(([x, y, turn, length]) =>
  petal({ x, y, turn, length, width: length * 0.7, notch: 0.1 }),
);

const Paving = ({
  bed,
  stones,
  light,
}: {
  bed: string;
  stones: readonly string[];
  light: readonly [number, number, number];
}) => (
  <>
    <Cast step={2}>
      <Sheet tone="bed" lamp={light} d={bed} />
    </Cast>
    {stones.map((shade, index) => (
      <Sheet
        key={shade}
        tone={`cobble${index + 1}`}
        lamp={light}
        edge={0.5}
        d={shade}
      />
    ))}
  </>
);

/** The post with the rose around it, up to its leaves. */
const Climber = ({
  behind,
  iron,
  before,
  foliage,
}: {
  behind: string;
  iron: ReactNode;
  before: string;
  foliage: ReturnType<typeof leaves>;
}) => (
  <>
    <Line tone="stem" width={2.2} d={behind} />
    <Cast step={2} glow={[-1, 0]}>
      {iron}
    </Cast>
    <Cast step={1}>
      <Line tone="stem" width={2.2} d={before} />
    </Cast>
    <Cast step={2}>
      {foliage.map((each) => (
        <Fold key={each.lit} tone="leaf" edge={0.5} {...each} />
      ))}
    </Cast>
  </>
);

export function Street() {
  return (
    <MarginPiece
      side="right"
      anchor="bottom-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.5}
    >
      <Lamp
        hues={HUES}
        x={FLAME[0]}
        y={FLAME[1]}
        reach={420}
        pattern={hearts}
        edge
      />
      <Glow
        color="var(--valentines-flame)"
        x={(FLAME[0] / WIDTH) * 100}
        y={(FLAME[1] / HEIGHT) * 100}
        size={190}
        strength={0.62}
        pulse="breath"
      />
      <Paper grain viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        <Cast step={2}>
          <Sheet tone="far" lamp={[FLAME[0] + 20, 160, 170]} d={gables.back} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="far" lamp={[FLAME[0] + 20, 160, 170]} d={gables.front} />
        </Cast>
        <Sheet tone="unlit" edge={0} d={HOMES.map(panes).join("")} />
      </Paper>
      {HOMES.map((home) => {
        const [[x, y]] = home;
        return (
          <Firelight key={x} room={`house ${x}`}>
            <Paper viewBox={`${x - 4} ${y - 5} 22 10`}>
              <Sheet tone="window" edge={0} d={panes(home)} />
            </Paper>
          </Firelight>
        );
      })}
      <Smoke x={CHIMNEY[0]} y={CHIMNEY[1]} rise={52} drift={50} size={12} />
      <Paper grain viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        <Paving bed={bed} stones={paving} light={[FLAME[0] + 12, 287, 150]} />
        <Climber
          behind={behind}
          iron={
            <>
              <Sheet tone="iron" d={scrolls} />
              <Sheet tone="iron" d={iron} />
            </>
          }
          before={before}
          foliage={foliage}
        />
      </Paper>
      <Shoots />
      <Paper grain viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        <Rose x={223} y={249} r={10} turn={-30} />
        <Rose x={238} y={268} r={14} turn={10} />
        <Rose x={217} y={170} r={8} turn={50} />
        <Rose x={206} y={186} r={11.5} turn={0} />
        <Rose x={226} y={77} r={7.6} turn={64} />
        <Rose x={197} y={37} r={9} turn={-12} />
        <Rose x={216} y={53} r={12} turn={20} />
        {fallen.map((each) => (
          <Cast key={each.lit} step={1}>
            <Fold tone="blush" edge={0.5} {...each} />
          </Cast>
        ))}
        <PillarBox {...BOX} flame={FLAME} />
        <Letter x={48} y={283} width={48} height={32} turn={-10} />
        <SealedLetter x={141} y={286} width={42} height={28} turn={6} />
      </Paper>
      <Firelight flame="street">
        <Paper viewBox={`${BOX.x} 160 ${WIDTH - BOX.x} ${HEIGHT - 160}`}>
          <Sheet
            tone="warm"
            edge={0}
            lamp={[FLAME[0], FLAME[1], 122]}
            d={litSide(BOX.x, BOX.base)}
          />
          <Sheet tone="warm" edge={0} lamp={[FLAME[0] + 12, 290, 84]} d={bed} />
        </Paper>
      </Firelight>
      <Hanging x={HOOK[0]} y={HOOK[1]} thread={0} swing={1.4} sway={1.5}>
        <Lantern candle="street" />
      </Hanging>
    </MarginPiece>
  );
}

/* ---- The narrow cut ---- */

const alley = (() => {
  const [width, height] = [110, 296];
  const floor = height + 2;
  const hook: Point = [42, 60];
  const [post, base] = [92, 277];
  const vine = winding(post, base);
  return {
    width,
    height,
    hook,
    flame: flameBelow(hook),
    base,
    bed: hill(
      [
        [1, floor],
        [8, 289],
        [26, 281],
        [58, 277],
        [90, 277],
        [width + 6, 278],
      ],
      floor,
    ),
    stones: cobbles(
      [
        { from: 24, to: width + 5, y: 279, high: 4.8, wide: 13 },
        { from: 13, to: width + 5, y: 284.6, high: 5.6, wide: 15 },
        { from: 6, to: width + 5, y: 291, high: 6.6, wide: 17 },
      ],
      "valentines-alley",
    ),
    iron:
      crook(post, base, hook) +
      foot(post, base + 1) +
      sleeve(post, 104, 6.6, 4),
    behind: stem(vine, 233, 189) + stem(vine, 145, 101),
    before:
      stem(vine, 277, 233) +
      stem(vine, 189, 145) +
      curve([vine(101), [98, 82], [97, 60], [91, 38], [80, 23]]),
    foliage: leaves([
      [vine(262), -78, 15],
      [vine(236), 34, 13],
      [vine(222), -58, 16],
      [vine(196), 26, 14],
      [vine(176), -112, 14],
      [vine(150), 40, 13],
      [vine(116), -66, 13],
      [[98, 78], 30, 13],
      [[95, 50], -38, 12],
      [[86, 30], 62, 13],
    ]),
  };
})();

export function Alley() {
  const { width, height, hook, flame, base } = alley;
  return (
    <span className="valentines-narrow">
      <MarginPiece
        side="right"
        anchor="bottom-corner"
        width={width}
        height={height}
        least={0.8}
      >
        <Lamp hues={HUES} x={flame[0]} y={flame[1]} reach={210} />
        <Glow
          color="var(--valentines-flame)"
          x={(flame[0] / width) * 100}
          y={(flame[1] / height) * 100}
          size={150}
          strength={0.6}
          pulse="breath"
        />
        <Paper grain viewBox={`0 0 ${width} ${height}`}>
          <Paving
            bed={alley.bed}
            stones={alley.stones}
            light={[flame[0] + 14, 280, 90]}
          />
          <Climber
            behind={alley.behind}
            iron={<Sheet tone="iron" d={alley.iron} />}
            before={alley.before}
            foliage={alley.foliage}
          />
          <Rose x={97} y={246} r={9.6} turn={16} />
          <Rose x={96} y={166} r={7} turn={50} />
          <Rose x={87} y={180} r={9.4} turn={0} />
          <Rose x={84} y={26} r={8.6} turn={20} />
          <PillarBox x={42} base={base} flame={flame} />
          <SealedLetter x={78} y={276} width={34} height={23} turn={-8} />
        </Paper>
        <Hanging x={hook[0]} y={hook[1]} thread={0} swing={1.4}>
          <Lantern candle="alley" />
        </Hanging>
      </MarginPiece>
    </span>
  );
}
