// A cloud waters the ledge, and the last clover has a leaf too few.
import { arc, shake, sequence } from "../../moves.mjs";

const END = 14;
const FLOOR = 33;
/** The foot of the cloud, high enough for the clovers below it. */
const SKY = 17.5;

const RISE = 0.45;
const OPEN = 1.12;
/** When it stands over a place, and where the clover comes up. */
const STOPS = [
  [2, 80],
  [2.85, 113],
  [3.62, 146],
  [4.34, 180],
];
const SPROUT = 0.66;
const PROUD = STOPS[3][0] + SPROUT;
const COUNT = PROUD + 0.88;
const DROOP = COUNT + 0.74;
const BACK = DROOP + 0.5;
const TRY = BACK + 0.96;
const WRING = TRY + 0.64;
const FALL = WRING + 1.16;
const HIT = FALL + 0.15;
const LUCK = HIT + 0.55;
const GO = LUCK + 1.76;

const wide = (x, y) => [x, y];

/** Four drops at every stop, one part each. */
const rain = (own, dx) => {
  const falls = STOPS.map(([at, x]) => {
    const start = at + 0.04 + own * 0.12;
    return { start, x: x + dx, end: start + 0.34 };
  });
  return {
    x: falls.map(({ start, x }, index) => [index ? start - 0.05 : 0, x, "cut"]),
    y: sequence(
      [[0, SKY - 6]],
      ...falls.map(({ start, end }) => [
        [start - 0.04, SKY - 6, "cut"],
        [start, SKY - 3],
        [end, FLOOR + 3, "drop"],
      ]),
    ),
    // It is not there on its way back up.
    o: sequence(
      [[0, 0]],
      ...falls.map(({ start, end }) => [
        [start, 1, "cut"],
        [end + 0.02, 0, "cut"],
      ]),
    ),
  };
};

/** It comes up and opens, sees the luck of the last one, and goes down again. */
const sprout = (at, cheer, gone, turn) => ({
  stalk: {
    y: sequence(
      [
        [0, 24],
        [at, 24],
        [at + 0.3, -1.6, "out"],
        [at + 0.52, 0, "sway"],
      ],
      [
        [cheer, 0],
        [cheer + 0.09, 1.4, "out"],
        [cheer + 0.25, -3, "throw"],
        [cheer + 0.41, 0, "drop"],
      ],
      [
        [gone, 0],
        [gone + 0.1, -1.4, "sway"],
        [gone + 0.42, 26, "in"],
      ],
    ),
  },
  head: {
    s: [
      [0, 0.2],
      [at + 0.14, 0.2],
      [at + 0.46, 1.14, "out"],
      [at + 0.66, 1, "sway"],
    ],
    r: sequence(
      [
        [0, turn - 70],
        [at + 0.14, turn - 70],
        [at + 0.56, turn + 8, "out"],
        [at + 0.86, turn, "sway"],
      ],
      [
        [cheer, turn],
        [cheer + 0.25, turn + 14, "sway"],
        [cheer + 0.5, turn - 7, "sway"],
        [cheer + 0.74, turn, "sway"],
      ],
    ),
  },
});
const one = sprout(STOPS[0][0] + SPROUT, LUCK + 0.52, GO + 0.0, -6);
const two = sprout(STOPS[1][0] + SPROUT, LUCK + 0.4, GO + 0.09, 4);
const three = sprout(STOPS[2][0] + SPROUT, LUCK + 0.28, GO + 0.18, -3);

const spark = (dx, height, x, delay) => {
  const start = LUCK + 0.06 + delay;
  const [fromX, fromY] = [186, 14];
  const { x: across, y } = arc(
    [start, fromX, fromY],
    [start + 0.72, fromX + dx, fromY + 13],
    height,
  );
  return {
    x: sequence([[0, fromX]], across),
    y: sequence([[0, fromY]], y),
    s: [
      [0, 0],
      [start, 0, "cut"],
      [start + 0.16, 1.1, "out"],
      [start + 0.42, 0.8, "sway"],
      [start + 0.72, 0, "in"],
    ],
    r: [
      [0, 0],
      [start, 0],
      [start + 0.72, x, "linear"],
    ],
  };
};
const splash = (dx, height) => {
  const { x, y } = arc([HIT, 188, 20], [HIT + 0.42, 188 + dx, 34], height);
  return {
    x: sequence([[0, 188]], x),
    y: sequence(
      [
        [0, 44],
        [HIT - 0.02, 44],
        [HIT, 20, "cut"],
      ],
      y,
    ),
    s: [
      [0, 0],
      [HIT, 1, "cut"],
      [HIT + 0.42, 0.7, "sway"],
      [HIT + 0.43, 0, "cut"],
    ],
  };
};

/** From stop to stop, softly. */
const drift = sequence(
  [
    [0, 58],
    [OPEN + 0.24, 58],
  ],
  ...STOPS.map(([at, x]) => [[at, x]]),
  [
    [PROUD - 0.2, 180],
    [PROUD + 0.5, 210, "sway"],
    [BACK, 210],
    [BACK + 0.72, 189, "sway"],
    [HIT + 0.02, 189],
    [HIT + 0.66, 220, "sway"],
    [GO + 0.05, 220],
  ],
).flatMap((key) => {
  // A rest at each stop, long enough for the drops.
  const stop = STOPS.findIndex(([at]) => at === key[0]);
  return stop >= 0 && stop < 3 ? [key, [key[0] + 0.46, key[1]]] : [key];
});

export default {
  scene: "fourth-leaf",
  seconds: END,
  prefix: "patrick",
  floor: FLOOR,
  parts: {
    "rain-a": {},
    "rain-b": {},
    "rain-c": {},
    "rain-d": {},
    cloud: {},
    "cloud-dry": { in: "cloud" },
    last: {},
    field: { pin: [0, 34] },
    one: { pin: [80, FLOOR] },
    "one-head": { in: "one", pin: [0, -10] },
    two: { pin: [113, FLOOR] },
    "two-head": { in: "two", pin: [0, -12] },
    three: { pin: [146, FLOOR] },
    "three-head": { in: "three", pin: [0, -9.4] },
    four: { pin: [180, FLOOR] },
    neck: { in: "four", pin: [0, -6.4] },
    face: { in: "neck", pin: [0, -6] },
    leaf: { in: "face" },
    "splash-a": {},
    "splash-b": {},
    "spark-a": {},
    "spark-b": {},
    "spark-c": {},
    "spark-d": {},
    turf: { pin: [0, 34] },
  },
  poses: {
    field: {
      y: [
        [0, 8],
        [0.5, 0, "out"],
        [END - 1.25, 0],
        [END - 0.8, 9, "in"],
      ],
    },
    turf: {
      y: [
        [0, 6],
        [0.45, 0, "out"],
        [END - 1.2, 0],
        [END - 0.75, 7, "in"],
      ],
    },

    "rain-a": rain(0, -8),
    "rain-b": rain(1, 5),
    "rain-c": rain(2, -2),
    "rain-d": rain(3, 9),

    // A folded strip comes up, opens like an accordion, and folds again at the end.
    cloud: {
      x: drift,
      y: sequence(
        [
          [0, 54],
          [RISE, 54],
          [OPEN - 0.06, SKY - 1.6, "out"],
          [OPEN + 0.24, SKY, "sway"],
        ],
        ...STOPS.map(([at]) => [
          [at - 0.24, SKY - 1.1, "sway"],
          [at + 0.06, SKY + 0.5, "sway"],
          [at + 0.3, SKY, "sway"],
        ]),
        [
          [PROUD, SKY - 1, "sway"],
          [PROUD + 0.5, SKY + 0.6, "sway"],
          [PROUD + 0.9, SKY, "sway"],
          [DROOP, SKY - 0.7, "sway"],
          [DROOP + 0.5, SKY, "sway"],
        ],
        [
          [BACK + 0.36, SKY - 1.2, "sway"],
          [BACK + 0.74, SKY + 0.4, "sway"],
          [TRY, SKY, "sway"],
          [WRING, SKY],
          [WRING + 0.5, SKY - 1, "sway"],
          [FALL, SKY - 1],
        ],
        [
          [FALL + 0.2, SKY - 1.6, "out"],
          [FALL + 0.6, SKY, "sway"],
          [LUCK + 0.6, SKY - 1, "sway"],
          [LUCK + 1.1, SKY, "sway"],
          [GO + 0.24, SKY - 0.8, "sway"],
          [GO + 0.62, 58, "in"],
        ],
      ),
      s: sequence(
        [
          [0, wide(0.1, 0.92)],
          [OPEN, wide(0.1, 1)],
          [OPEN + 0.34, wide(1.12, 0.94), "out"],
          [OPEN + 0.58, wide(0.97, 1.02), "sway"],
          [OPEN + 0.78, 1, "sway"],
        ],
        [
          [TRY, 1],
          [TRY + 0.26, wide(0.76, 1.08), "in"],
          [TRY + 0.46, wide(1.04, 0.98), "out"],
          [TRY + 0.62, 1, "sway"],
        ],
        [
          [WRING, 1],
          [WRING + 0.2, wide(1.09, 0.95), "sway"],
          [WRING + 0.5, wide(0.56, 1.03), "in"],
          [FALL, wide(0.52, 1.03)],
        ],
        [
          [FALL + 0.14, wide(1.08, 0.94), "out"],
          [FALL + 0.36, wide(0.97, 1.02), "sway"],
          [FALL + 0.56, 1, "sway"],
          [GO - 0.02, 1],
          [GO + 0.22, wide(0.1, 1), "in"],
        ],
      ),
      // It leans into its way, and later over the clover.
      r: sequence(
        [
          [0, 0],
          [OPEN + 0.3, 0],
        ],
        ...STOPS.map(([at]) => [
          [at - 0.3, 4, "sway"],
          [at - 0.02, -3, "sway"],
          [at + 0.24, 0, "sway"],
        ]),
        [
          [PROUD, 4, "sway"],
          [PROUD + 0.5, -2.5, "sway"],
          [PROUD + 0.8, 0, "sway"],
          [DROOP + 0.3, 0],
          [DROOP + 0.46, -7, "out"],
          [BACK, -7],
          [BACK + 0.5, -4, "sway"],
          [BACK + 0.84, 3, "sway"],
          [TRY - 0.06, 0, "sway"],
        ],
        shake(WRING + 0.46, FALL - 0.02, {
          hz: 8,
          amount: 3.4,
          grow: 0.3,
          fade: 0.1,
        }),
        [
          [FALL + 0.3, 0],
          [HIT + 0.22, 5, "sway"],
          [HIT + 0.7, -4, "sway"],
          [HIT + 1, 0, "sway"],
          [LUCK + 0.5, 0],
          [LUCK + 0.64, -6, "out"],
          [GO - 0.14, -6],
          [GO, 0, "sway"],
        ],
      ),
    },
    // It has nothing left, and gets as white as a summer's day.
    "cloud-dry": {
      o: [
        [0, 0],
        [WRING + 0.4, 0],
        [FALL + 0.1, 1, "sway"],
      ],
    },

    last: {
      x: [[0, 189.4]],
      y: [
        [0, SKY - 1.6],
        [FALL, SKY - 1.2],
        [HIT, 21, "drop"],
      ],
      s: [
        [0, 0],
        [WRING + 0.62, 0],
        [WRING + 0.96, 0.62, "sway"],
        [FALL - 0.12, 1, "sway"],
        [FALL, [0.94, 1.08], "sway"],
        [HIT, [0.9, 1.12]],
        [HIT + 0.01, 0, "cut"],
      ],
    },

    one: one.stalk,
    "one-head": one.head,
    two: two.stalk,
    "two-head": two.head,
    three: three.stalk,
    "three-head": three.head,

    four: {
      y: sequence(
        [
          [0, 26],
          [PROUD, 26],
          [PROUD + 0.3, -1.8, "out"],
          [PROUD + 0.54, 0, "sway"],
        ],
        [
          [HIT, 0],
          [HIT + 0.06, 1.2, "out"],
          [HIT + 0.3, 0, "sway"],
          [LUCK, 0.8, "sway"],
          [LUCK + 0.2, -3.4, "throw"],
          [LUCK + 0.4, 0, "drop"],
          [LUCK + 0.48, 0.6, "out"],
          [LUCK + 0.62, 0, "sway"],
        ],
        [
          [GO + 0.27, 0],
          [GO + 0.37, -1.4, "sway"],
          [GO + 0.7, 30, "in"],
        ],
      ),
      r: [
        [0, 0],
        [DROOP, 0],
        [DROOP + 0.6, 7, "sway"],
        [HIT, 7],
        [HIT + 0.5, -3, "sway"],
        [HIT + 0.8, 0, "sway"],
      ],
    },
    // It looks at the others, then at its own empty place, and understands.
    neck: {
      r: [
        [0, 0],
        [COUNT, 0],
        [COUNT + 0.12, -22, "out"],
        [COUNT + 0.52, -22],
        [COUNT + 0.66, 10, "out"],
        [DROOP, 10],
        [DROOP + 0.5, 106, "in"],
        [DROOP + 0.64, 96, "out"],
        [DROOP + 0.84, 101, "sway"],
        [HIT, 101],
        [HIT + 0.05, 112, "out"],
        [HIT + 0.2, 92, "sway"],
        [HIT + 0.52, -8, "sway"],
        [HIT + 0.78, 0, "sway"],
      ],
    },
    face: {
      s: [
        [0, 0.2],
        [PROUD + 0.14, 0.2],
        [PROUD + 0.46, 1.12, "out"],
        [PROUD + 0.66, 1, "sway"],
        [DROOP, 1],
        [DROOP + 0.56, [1, 0.82], "sway"],
        [HIT + 0.05, [1, 0.82]],
        [HIT + 0.5, 1, "sway"],
        [LUCK, 1],
        [LUCK + 0.08, 0.94, "out"],
        [LUCK + 0.26, 1.12, "out"],
        [LUCK + 0.5, 1, "sway"],
      ],
      r: [
        [0, -70],
        [PROUD + 0.14, -70],
        [PROUD + 0.56, 8, "out"],
        [PROUD + 0.82, 0, "sway"],
        [COUNT + 0.02, 0],
        [COUNT + 0.16, -10, "out"],
        [COUNT + 0.54, -10],
        [COUNT + 0.7, 22, "out"],
        [DROOP, 22],
        [DROOP + 0.56, 40, "sway"],
        [HIT, 40],
        [HIT + 0.56, -6, "sway"],
        [HIT + 0.8, 0, "sway"],
        [LUCK + 0.3, 12, "out"],
        [LUCK + 0.62, -4, "sway"],
        [LUCK + 0.86, 0, "sway"],
      ],
    },
    leaf: {
      s: [
        [0, 0],
        [LUCK, 0],
        [LUCK + 0.02, 0.18, "cut"],
        [LUCK + 0.2, 1.24, "out"],
        [LUCK + 0.38, 0.94, "sway"],
        [LUCK + 0.54, 1, "sway"],
      ],
    },

    "splash-a": splash(-9, 5),
    "splash-b": splash(8, 7),
    "spark-a": spark(19, 5, 160, 0),
    "spark-b": spark(7, 9, -120, 0.05),
    "spark-c": spark(-12, 8, -200, 0.1),
    "spark-d": spark(-22, 4, 140, 0.03),
  },
  loose: {
    "one-head": { hz: 2.4, damping: 0.26, drag: 0.05, along: -90, limit: 16 },
    "two-head": { hz: 2.2, damping: 0.26, drag: 0.05, along: -90, limit: 16 },
    "three-head": { hz: 2.5, damping: 0.26, drag: 0.05, along: -90, limit: 16 },
  },
};
