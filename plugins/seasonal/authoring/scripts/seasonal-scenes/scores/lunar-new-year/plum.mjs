// The tree in the wing of the composer lifts a bare bough with a string of firecrackers. A
// spark runs along it, each one pops, and each scrap of its paper opens as a blossom up
// there. The last one takes its time. Then each blossom drops a petal, and the bough goes.
import { arc, sequence } from "../../moves.mjs";

const SECONDS = 14;
const IN = 0.4,
  HERE = 1.75,
  MATCH = 2.1,
  LIT = 2.75,
  OUT = 6.15,
  LAST = 8,
  PETALS = 10.6,
  GO = 11.75,
  GONE = 12.95;
/** Where the bough leaves the trunk, and how far it turns until all of it is under the
 * composer's edge. Its parts are pinned to it, so they count from here. */
const ROOT = [17.4, 29],
  DOWN = 74;
const fromRoot = ([x, y]) => [x - ROOT[0], y - ROOT[1]];

/** Where each cracker is tied to the bough, in the order in which the spark comes by:
 * [x, y, the second it pops, x and y of its blossom on the bough, seconds of the flight]. */
export const CRACKERS = [
  { tie: [203, 9.6], pop: 3.45, bloom: [213, 6.4], fly: 0.62 },
  { tie: [178, 11.4], pop: 4, bloom: [188.5, 10.6], fly: 0.7 },
  { tie: [153, 11], pop: 4.42, bloom: [171.8, 6.8], fly: 0.62 },
  { tie: [128, 9.4], pop: 5, bloom: [143.5, 9.6], fly: 0.72 },
  { tie: [103, 10.8], pop: 5.38, bloom: [129.4, 6.6], fly: 0.64 },
  { tie: [78, 12.6], pop: LAST, bloom: [91, 10.8], fly: 0.95 },
];
/** From the tie down to the knot in the fuse, and to the middle of the cracker. */
const KNOT = 5.2,
  MIDDLE = 11;
const knot = ({ tie: [x, y] }) => [x, y + KNOT];
const names = CRACKERS.map((_, index) => index);

// The spark: along the fuse from knot to knot, and it dies a little before the last one.
const START = [221, 21.5];
const [lastX, lastY] = knot(CRACKERS[5]);
const END = [lastX + 7, lastY + 1.6];
const stops = [
  [LIT, ...START],
  ...CRACKERS.slice(0, 5).map((each) => [each.pop, ...knot(each)]),
  [OUT, ...END],
];
/** Half way it is lower, because the fuse hangs through. */
const run = stops.slice(1).flatMap(([at, x, y], index) => {
  const [from, x0, y0] = stops[index];
  return [
    [
      (from + at) / 2,
      [(x0 + x) / 2, (y0 + y) / 2 + (index ? 2.2 : 0)],
      "linear",
    ],
    [at, [x, y], "linear"],
  ];
});
const spark = [[0, START], [LIT, START], ...run, [SECONDS, END]].map(
  ([at, place, ease]) => [at, fromRoot(place), ease],
);

/** Every pop pushes the bough down a little. */
const shaken = CRACKERS.flatMap(({ pop }, index) => {
  const deep = index === 5 ? 0.9 : 0.5;
  return [
    [pop, 0],
    [pop + 0.07, deep, "out"],
    [pop + 0.2, -deep * 0.45],
    [pop + 0.36, 0],
  ];
});
/** While it comes up the crackers trail behind it, and one after the other swings free. */
const freed = (index) => [
  [0, 38],
  [HERE - 0.5 + index * 0.11, 38],
  [HERE - 0.38 + index * 0.11, 0, "in"],
];
/** And the crackers beside it swing away from it. */
const pushed = (index) => {
  const [x] = CRACKERS[index].tie;
  return sequence(
    freed(index),
    ...CRACKERS.filter(({ pop }) => pop < CRACKERS[index].pop).map(
      ({ tie, pop }) => {
        const away =
          (Math.sign(x - tie[0]) * -16) / (Math.abs(x - tie[0]) / 25) ** 1.4;
        return [
          [pop, 0],
          [pop + 0.1, away, "out"],
          [pop + 0.3, 0],
        ];
      },
    ),
  );
};

const burst = ({ tie: [x, y] }) => fromRoot([x, y + MIDDLE]);

const poses = {
  bough: {
    r: sequence(
      [
        [0, DOWN],
        [IN, DOWN],
        [HERE - 0.2, -0.5, "out"],
        [HERE + 0.12, 1.5],
        [HERE + 0.42, -0.2],
        [HERE + 0.65, 0],
      ],
      shaken,
      [
        [GO, 0],
        [GO + 0.3, -0.5],
        [GONE, DOWN, "in"],
      ],
    ),
  },
  spark: {
    xy: spark,
    s: [
      [0, 0],
      [LIT, 0],
      [LIT + 0.08, 1.4, "out"],
      [LIT + 0.25, 1],
      ...CRACKERS.slice(0, 5).flatMap(({ pop }) => [
        [pop - 0.05, 1],
        [pop + 0.05, 1.5, "out"],
        [pop + 0.2, 1],
      ]),
      [OUT - 0.3, 1],
      [OUT - 0.18, 0.6],
      [OUT - 0.08, 0.85],
      [OUT, 0, "in"],
    ],
  },
  // Somebody from the crowd holds it up, for as long as it takes.
  match: {
    x: [
      [0, 233],
      [MATCH, 233],
      [LIT - 0.12, START[0] + 1.2],
      [LIT + 0.16, START[0] + 1.2],
      [LIT + 0.7, 236, "in"],
    ],
    y: [
      [0, 56],
      [MATCH - 0.35, 56],
      [LIT - 0.12, START[1] + 1.4],
      [LIT + 0.16, START[1] + 1.4],
      [LIT + 0.7, 58, "in"],
    ],
  },
  flash: {
    xy: [
      [0, burst(CRACKERS[0])],
      ...CRACKERS.slice(1).map((each) => [each.pop - 0.02, burst(each), "cut"]),
    ],
    s: [
      [0, 0],
      ...CRACKERS.flatMap(({ pop }, index) => [
        [pop - 0.01, 0],
        [pop, 0.3, "cut"],
        [pop + 0.07, index === 5 ? 1.45 : 1, "out"],
        [pop + 0.13, index === 5 ? 1.6 : 1.1],
        [pop + 0.24, 0, "in"],
      ]),
    ],
  },
  // What is left of a spark that did not do its work, and of the last bang. It drifts
  // off under the bough and turns over.
  smoke: {
    xy: [
      [0, END],
      [OUT - 0.02, END],
      [OUT + 1.2, [END[0] + 13, 18.6], "out"],
      [LAST - 0.2, [lastX, lastY + 6], "cut"],
      [LAST, [lastX, lastY + 6]],
      [LAST + 1.4, [lastX - 17, 20], "out"],
    ].map(([at, place, ease]) => [at, fromRoot(place), ease]),
    s: [
      [0, 0],
      [OUT - 0.02, 0],
      [OUT + 0.3, 0.7, "out"],
      [OUT + 0.85, 0.9],
      [OUT + 1.2, [1.1, 0], "in"],
      [LAST, 0],
      [LAST + 0.3, 0.9, "out"],
      [LAST + 1, 1.15],
      [LAST + 1.4, [1.4, 0], "in"],
    ],
  },
};

for (const index of names) {
  const { tie, pop, bloom, fly } = CRACKERS[index];
  const land = pop + fly;
  poses[`cracker-${index}`] = {
    r:
      index === 5
        ? // It trembles once, and nothing comes of it.
          sequence(pushed(5), [
            [OUT, 0],
            [6.95, 0],
            [7.02, 5],
            [7.1, -5],
            [7.18, 4],
            [7.26, -3],
            [7.34, 0],
            [LAST - 0.2, 0],
            [LAST - 0.13, -7],
            [LAST - 0.06, 7],
            [LAST, -4],
          ])
        : pushed(index),
    s: [
      [0, [1, 1]],
      [pop - 0.1, [1, 1]],
      [pop, [1.35, 0.8], "in"],
      [pop + 0.03, [1.6, 1.4]],
      [pop + 0.04, 0, "cut"],
    ],
  };
  // A piece of the fuse, tied at its left end: it burns from the right.
  const until = index === 5 ? OUT : CRACKERS[index].pop;
  const since = index ? CRACKERS[index - 1].pop : LIT;
  poses[`fuse-${index}`] = {
    s: [
      [0, [1, 1]],
      [since, [1, 1]],
      ...(index === 5
        ? [
            [until, [0.28, 1], "linear"],
            [LAST, [0.28, 1]],
            [LAST + 0.02, 0, "cut"],
          ]
        : [
            [until, [0.02, 1], "linear"],
            [until + 0.02, 0, "cut"],
          ]),
    ],
  };
  // The scrap flies up, turns over, and lies on the wood for a moment. Later it is the
  // petal that its blossom drops.
  const up = arc(
    [pop + 0.02, tie[0], tie[1] + MIDDLE],
    [land, ...bloom],
    index === 5 ? 4.6 : 3,
  );
  const drop = PETALS + index * 0.12;
  const side = index % 2 ? 1 : -1;
  const on =
    (axis) =>
    ([at, value, ease]) => [at, value - ROOT[axis], ease];
  poses[`scrap-${index}`] = {
    x: sequence(up.x, [
      [drop, bloom[0]],
      [drop + 0.45, bloom[0] + 6 * side],
      [drop + 0.95, bloom[0] - 3 * side],
      [drop + 1.3, bloom[0] + 2 * side],
    ]).map(on(0)),
    y: sequence(up.y, [
      [drop, bloom[1]],
      [drop + 1.3, 42, "in"],
    ]).map(on(1)),
    r: [
      [0, 0],
      [pop, 0],
      [land, index % 2 ? -430 : 390, "throw"],
      [drop, index % 2 ? -430 : 390],
      [drop + 0.45, (index % 2 ? -430 : 390) + 60 * side],
      [drop + 0.95, (index % 2 ? -430 : 390) - 40 * side],
      [drop + 1.3, index % 2 ? -430 : 390],
    ],
    s: [
      [0, 0],
      [pop + 0.01, 0],
      [pop + 0.04, 1, "cut"],
      [land, 1],
      [land + 0.06, [1.3, 0.6], "out"],
      [land + 0.24, 1],
      [land + 0.42, 0, "in"],
      [drop, 0],
      [drop + 0.12, 1, "out"],
      [SECONDS, 1],
    ],
  };
  const open = land + (index === 5 ? 0.45 : 0.26);
  poses[`blossom-${index}`] = {
    s: [
      [0, 0],
      [open, 0],
      [open + (index === 5 ? 0.75 : 0.46), 1, "spring"],
      [drop - 0.16, 1],
      [drop, 1.12],
      [drop + 0.3, 1],
    ],
    r: [
      [0, -70],
      [open, -70],
      [open + (index === 5 ? 0.8 : 0.6), 0, "out"],
      [drop - 0.16, 0],
      [drop + 0.02, 9],
      [drop + 0.4, 0],
    ],
  };
}

// Two handfuls of shreds take turns: the first one still falls when the next one flies.
for (const hand of [0, 1]) {
  const mine = CRACKERS.filter((_, index) => index % 2 === hand);
  const down = ([x, y], far) => [x, y + far];
  poses[`shreds-${hand}`] = {
    xy: [
      [0, burst(mine[0])],
      ...mine.flatMap((each) => [
        [each.pop - 0.1, burst(each), "cut"],
        [each.pop, burst(each)],
        [each.pop + 0.6, down(burst(each), 14), "drop"],
      ]),
    ],
    s: [
      [0, 0],
      ...mine.flatMap(({ pop }) => [
        [pop, 0],
        [pop + 0.02, 0.3, "cut"],
        [pop + 0.34, 1.15, "out"],
        [pop + 0.42, 1.15],
        [pop + 0.6, 0, "in"],
      ]),
    ],
  };
}

const onBough = (place) => ({ in: "bough", pin: fromRoot(place) });
export default {
  scene: "plum",
  seconds: SECONDS,
  prefix: "lunar",
  parts: {
    match: {},
    bough: { pin: ROOT },
    smoke: { in: "bough" },
    ...Object.fromEntries(
      names.map((index) => [
        `fuse-${index}`,
        onBough(index === 5 ? [lastX, lastY] : knot(CRACKERS[index])),
      ]),
    ),
    ...Object.fromEntries(
      names.map((index) => [`cracker-${index}`, onBough(CRACKERS[index].tie)]),
    ),
    ...Object.fromEntries(
      names.map((index) => [
        `blossom-${index}`,
        onBough(CRACKERS[index].bloom),
      ]),
    ),
    ...Object.fromEntries(
      names.map((index) => [`scrap-${index}`, { in: "bough" }]),
    ),
    "shreds-0": { in: "bough" },
    "shreds-1": { in: "bough" },
    flash: { in: "bough" },
    spark: { in: "bough" },
  },
  poses,
  loose: Object.fromEntries(
    names.map((index) => [
      `cracker-${index}`,
      {
        hz: 1.9 + index * 0.07,
        damping: 0.16,
        drag: 0.12,
        limit: 26,
        along: 90,
        hangs: true,
      },
    ]),
  ),
};
