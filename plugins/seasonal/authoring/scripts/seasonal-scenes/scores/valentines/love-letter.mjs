// A letter does not wait for the postman. It folds itself into a plane, draws a heart
// with its thread on the way, and flies into the pillar box. The heart is on a thread.
import { arc, sequence, trail, valueAt } from "../../moves.mjs";

const END = 13.6;
const FLOOR = 33;

const RISE = 0.4;
const HOP = 0.65;
const OPEN = 1.75;
const PEEP = 1.98;
const DIP = 2.72;
const LEAP = 2.86;
const LAND = 3.34;
const HOUSE = 3.95;
const DART = 4.65;
const PLANE = 5.35;
const LOOK = 5.98;
const BACK = 6.5;
const RUN = 6.95;
const TIP = 7.62;
const CLOSED = 9.72;
const IN = 10.36;
const BEAT = 10.72;
const TUG = 11.36;
const GO = 11.56;
const GULP = 12.06;
const DOWN = 12.2;

const HOME = 66;
const SPOT = 98;
const POST = 212;
const SLOT = [POST, FLOOR - 15.4];
/** The heart: its middle and its size, as loveLetter.tsx draws it. */
const HEART = [150, 18.4];
const SIZE = 24;
const STITCHES = 14;

/* ---- The way of the plane ---- */

/** Half a heart, clockwise from the cleft, as in shapes.ts. */
const HALF = [
  [0, -0.262],
  [0.04, -0.375],
  [0.135, -0.455],
  [0.258, -0.455],
  [0.396, -0.455],
  [0.5, -0.352],
  [0.5, -0.212],
  [0.5, 0.045],
  [0.2, 0.215],
  [0, 0.485],
];
const half = [0, 3, 6]
  .flatMap((from) =>
    Array.from({ length: 24 }, (_, step) => {
      const [t, s] = [step / 24, 1 - step / 24];
      return [0, 1].map(
        (axis) =>
          s ** 3 * HALF[from][axis] +
          3 * s * s * t * HALF[from + 1][axis] +
          3 * s * t * t * HALF[from + 2][axis] +
          t ** 3 * HALF[from + 3][axis],
      );
    }),
  )
  .concat([[0, 0.485]]);
const onStage = ([x, y]) => [HEART[0] + x * SIZE, HEART[1] + y * SIZE];
/** Up its right side, over both bows and down the left one: that is a loop. */
const loop = [...half]
  .reverse()
  .concat(half.slice(1).map(([x, y]) => [-x, y]))
  .map(onStage);

const lengths = (line) =>
  line.reduce((all, [x, y], index) => {
    const [bx, by] = line[Math.max(0, index - 1)];
    all.push((all.at(-1) ?? 0) + Math.hypot(x - bx, y - by));
    return all;
  }, []);
/** A round line through a few points. */
const round = (points) =>
  points
    .slice(1)
    .flatMap((_, index) => {
      const [a, b, c, d] = [-1, 0, 1, 2].map(
        (off) => points[Math.min(points.length - 1, Math.max(0, index + off))],
      );
      return Array.from({ length: 12 }, (_, step) => {
        const t = step / 12;
        return [0, 1].map(
          (axis) =>
            0.5 *
            (2 * b[axis] +
              (c[axis] - a[axis]) * t +
              (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t ** 2 +
              (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t ** 3),
        );
      });
    })
    .concat([points.at(-1)]);

const START = 97;
const before = [[START, 29], [START + 24, 29], loop[0]];
const after = round([
  loop[0],
  [157, 31],
  [168, 28],
  [181, 20.5],
  [193, 13.6],
  [203, 12.4],
  SLOT,
]);
const way = [...before, ...loop.slice(1), ...after.slice(1)];
const far = lengths(way);
const AT_TIP = lengths(before).at(-1);
const AROUND = lengths(loop).at(-1);
const pointAt = (length) => {
  const index = far.findIndex((each) => each >= length);
  if (index < 0) return way.at(-1);
  if (index < 1) return way[0];
  const share = (length - far[index - 1]) / (far[index] - far[index - 1]);
  return [0, 1].map(
    (axis) =>
      way[index - 1][axis] + (way[index][axis] - way[index - 1][axis]) * share,
  );
};
/** A track without a corner in its speed. */
const smooth = (keys) => {
  const slope = (index) => {
    if (index === 0 || index === keys.length - 1) return 0;
    const [[a, x], [b, y], [c, z]] = keys.slice(index - 1, index + 2);
    const [left, right] = [(y - x) / (b - a), (z - y) / (c - b)];
    return left * right <= 0 ? 0 : (2 * left * right) / (left + right);
  };
  return (at) => {
    if (at <= keys[0][0]) return keys[0][1];
    if (at >= keys.at(-1)[0]) return keys.at(-1)[1];
    const index = keys.findIndex(([time]) => time > at) - 1;
    const [[a, x], [b, y]] = keys.slice(index, index + 2);
    const [t, h] = [(at - a) / (b - a), b - a];
    return (
      x * (1 + 2 * t) * (1 - t) ** 2 +
      slope(index) * h * t * (1 - t) ** 2 +
      y * t * t * (3 - 2 * t) +
      slope(index + 1) * h * t * t * (t - 1)
    );
  };
};
const flown = smooth([
  [RUN, 0],
  [TIP, AT_TIP],
  [TIP + 0.42, AT_TIP + AROUND * 0.24],
  [TIP + 0.95, AT_TIP + AROUND * 0.44],
  [TIP + 1.42, AT_TIP + AROUND * 0.63],
  [CLOSED, AT_TIP + AROUND],
  [IN, far.at(-1) + 6],
]);
/** It cuts the corner in the cleft of the heart. */
const flight = (axis) => (at) => {
  const width = 5;
  const here = flown(at);
  const reach = Math.min(width, here, Math.max(0, far.at(-1) - here));
  const samples = Array.from(
    { length: 11 },
    (_, index) => pointAt(here + ((index - 5) / 5) * reach)[axis],
  );
  return samples.reduce((sum, value) => sum + value, 0) / samples.length;
};
const nose = trail({ x: flight(0), y: flight(1) }, END, 0).r;
/** When the plane has pulled its thread through a place on the way. */
const passes = (length) => {
  let [low, high] = [RUN, IN];
  for (let step = 0; step < 30; step++) {
    const middle = (low + high) / 2;
    if (flown(middle) < length) low = middle;
    else high = middle;
  }
  return low;
};

/* ---- Paper that folds itself ---- */

const FLAT = [0.16, 1.05];
/** A crouch, a hop, and in the air one card is exchanged for the next. */
const fold = (at) => ({
  y: [
    [at, FLOOR],
    [at + 0.14, FLOOR],
    [at + 0.3, FLOOR - 5.5, "throw"],
    [at + 0.45, FLOOR, "drop"],
  ],
  from: {
    s: [
      [at, 1],
      [at + 0.13, [1.1, 0.86], "out"],
      [at + 0.29, FLAT, "in"],
    ],
    o: [[at + 0.29, 0, "cut"]],
  },
  to: {
    s: [
      [at + 0.29, FLAT],
      [at + 0.44, [0.98, 1.05], "out"],
      [at + 0.51, [1.12, 0.88], "out"],
      [at + 0.64, [0.97, 1.03]],
      [at + 0.76, 1],
    ],
    o: [
      [0, 0],
      [at + 0.29, 1, "cut"],
    ],
  },
});
const first = fold(HOUSE);
const second = fold(DART);

/** Where the envelope stands and how it takes a jolt. The letter in it comes along. */
const hop = arc([HOP, 26, 58], [HOP + 0.52, HOME, FLOOR], 7);
const leave = arc([DOWN + 0.16, HOME, FLOOR], [DOWN + 0.84, 34, 62], 6);
const envelope = {
  x: sequence(hop.x, leave.x),
  y: sequence([[0, 58]], hop.y, leave.y),
  r: sequence(
    [
      [0, -26],
      [HOP, -26],
      [HOP + 0.52, 6],
      [HOP + 0.64, -4, "out"],
      [HOP + 0.86, 0],
    ],
    // It looks after its letter.
    [
      [RUN + 0.3, 0],
      [RUN + 0.8, 5],
      [CLOSED, 5],
      [CLOSED + 0.5, 0],
    ],
    [
      [DOWN + 0.16, 0],
      [DOWN + 0.84, -30, "in"],
    ],
  ),
  s: sequence(
    [
      [0, 1],
      [HOP + 0.52, [0.95, 1.06]],
      [HOP + 0.59, [1.12, 0.86], "out"],
      [HOP + 0.75, [0.96, 1.05]],
      [HOP + 0.94, 1],
    ],
    [
      [OPEN - 0.14, 1],
      [OPEN - 0.04, [1.06, 0.92], "out"],
      [OPEN + 0.14, [0.97, 1.05], "out"],
      [OPEN + 0.34, 1],
    ],
    [
      [DIP, 1],
      [LEAP - 0.02, [1.12, 0.84], "out"],
      [LEAP + 0.12, [0.94, 1.1], "out"],
      [LEAP + 0.3, [1.03, 0.98]],
      [LEAP + 0.46, 1],
    ],
    [
      [DOWN, 1],
      [DOWN + 0.14, [1.1, 0.88], "out"],
      [DOWN + 0.24, [0.95, 1.06], "out"],
    ],
  ),
};

const out = arc([LEAP, HOME, FLOOR - 4], [LAND, SPOT, FLOOR], 12);

/** The box swallows: the flap has shut, the lid jumps, and all of it settles. */
const gulp = (at) => [
  [at, 1],
  [at + 0.07, [1.13, 0.88], "out"],
  [at + 0.21, [0.93, 1.08]],
  [at + 0.36, [1.03, 0.98]],
  [at + 0.52, 1],
];
const box = {
  y: [
    [0, 40],
    [RISE, 40],
    [RISE + 0.46, 0, "out"],
    [DOWN + 0.05, 0],
    [DOWN + 0.28, -1.8],
    [DOWN + 0.98, 42, "in"],
  ],
  s: sequence(
    [
      [0, [0.94, 1.06]],
      [RISE + 0.36, [0.94, 1.06]],
      [RISE + 0.52, [1.08, 0.93]],
      [RISE + 0.68, [0.98, 1.02]],
      [RISE + 0.82, 1],
    ],
    gulp(IN + 0.02),
    gulp(GULP),
  ),
};

const stitchNames = [..."abcdefghijklmn"];
const stitches = stitchNames.map((name, index) => {
  // Drawn clockwise from the cleft, flown the other way from the tip.
  const share = (0.5 - (index + 0.5) / STITCHES + 1) % 1;
  const at = passes(AT_TIP + share * AROUND + 6);
  return [
    `stitch-${name}`,
    {
      o: [
        [0, 0],
        [at, 0],
        [at + 0.12, 1, "linear"],
      ],
    },
  ];
});

const beat = (at, high) => [
  [at, 1],
  [at + 0.1, high, "out"],
  [at + 0.3, 0.97],
  [at + 0.44, 1],
];

export default {
  scene: "love-letter",
  seconds: END,
  prefix: "valentines",
  floor: FLOOR,
  parts: {
    box: { pin: [POST, FLOOR] },
    envelope: {},
    "flap-open": { in: "envelope", pin: [0, -15] },
    paper: {},
    letter: { in: "paper" },
    house: { in: "paper" },
    dart: { in: "paper" },
    cover: {},
    "flap-shut": { in: "cover", pin: [0, -15] },
    thread: { pin: HEART },
    ...Object.fromEntries(
      stitchNames.map((name) => [`stitch-${name}`, { in: "thread" }]),
    ),
    heart: { in: "thread" },
    plane: {},
    lid: { pin: [POST, FLOOR] },
    knob: { in: "lid", pin: [0, -26.6] },
    flap: { in: "lid", pin: [0, -17.2] },
  },
  poses: {
    box,
    lid: box,
    // The knob is loose: it comes down a moment after the rest.
    knob: {
      y: sequence(
        [[0, 0]],
        ...[RISE + 0.44, IN + 0.05, GULP + 0.03].map((at) => [
          [at, 0],
          [at + 0.12, -2.8, "throw"],
          [at + 0.24, 0, "drop"],
          [at + 0.31, -0.9, "throw"],
          [at + 0.38, 0, "drop"],
        ]),
      ),
    },
    flap: {
      s: sequence(
        [[0, 1]],
        ...[
          [IN - 0.36, IN],
          [GO - 0.02, GULP - 0.03],
        ].map(([open, shut]) => [
          [open, 1],
          [open + 0.14, [1.04, 0.2], "out"],
          [shut, [1.04, 0.2]],
          [shut + 0.06, [1, 1.16], "in"],
          [shut + 0.16, [1, 0.8], "out"],
          [shut + 0.26, 1],
        ]),
      ),
    },
    envelope,
    cover: envelope,
    "flap-shut": {
      s: [
        [0, 1],
        [OPEN, 1],
        [OPEN + 0.1, [1, 0.06], "in"],
      ],
      o: [
        [0, 1],
        [OPEN + 0.1, 0, "cut"],
      ],
    },
    "flap-open": {
      o: [
        [0, 0],
        [OPEN + 0.1, 1, "cut"],
      ],
      s: sequence(
        [
          [0, [1, 0.06]],
          [OPEN + 0.1, [1, 0.06]],
          [OPEN + 0.3, 1, "spring"],
        ],
        [
          [LEAP + 0.05, 1],
          [LEAP + 0.2, [1, 0.6], "out"],
          [LEAP + 0.42, [1, 1.1]],
          [LEAP + 0.62, 1],
        ],
      ),
      r: sequence(
        [[0, 0]],
        [
          [RUN + 0.4, 0],
          [RUN + 0.9, 6],
          [CLOSED, 6],
          [CLOSED + 0.6, 0],
        ],
      ),
    },
    paper: {
      x: sequence(
        envelope.x.filter(([at]) => at < 3),
        out.x,
      ),
      y: sequence(
        envelope.y
          .filter(([at]) => at < 3)
          .map(([at, y, ease]) => [at, y - 0.8, ease]),
        [
          [PEEP, FLOOR - 0.8],
          [PEEP + 0.24, FLOOR - 7.4, "out"],
          [DIP, FLOOR - 7.4],
          [LEAP - 0.02, FLOOR - 4, "out"],
        ],
        out.y,
        first.y,
        second.y,
        [[PLANE, FLOOR]],
      ),
      r: sequence(
        [
          [0, -26],
          [HOP, -26],
          [HOP + 0.52, 6],
          [HOP + 0.64, -4, "out"],
          [HOP + 0.86, 0],
        ],
        // Is anybody there?
        [
          [PEEP + 0.26, 0],
          [PEEP + 0.36, -9, "out"],
          [PEEP + 0.52, -9],
          [PEEP + 0.62, 9, "out"],
          [DIP - 0.02, 9],
          [LEAP - 0.02, 0, "out"],
        ],
        [
          [LEAP, 0],
          [LEAP + 0.16, 14],
          [LAND, -4],
          [LAND + 0.14, 0, "out"],
        ],
      ),
    },
    letter: {
      s: sequence(
        [
          [0, [0.96, 0.94]],
          [LEAP, [0.96, 0.94]],
          [LEAP + 0.1, [0.9, 1.14], "out"],
          [LAND, [1, 1.06]],
          [LAND + 0.07, [1.16, 0.82], "out"],
          [LAND + 0.22, [0.95, 1.07]],
          [LAND + 0.38, 1],
        ],
        first.from.s,
      ),
      o: sequence([[0, 1]], first.from.o),
    },
    house: {
      s: sequence([[0, FLAT]], first.to.s, second.from.s),
      o: sequence(first.to.o, second.from.o),
    },
    dart: {
      s: sequence([[0, FLAT]], second.to.s, [
        [PLANE + 0.24, 1],
        [PLANE + 0.34, [0.3, 1], "in"],
      ]),
      o: sequence(second.to.o, [[PLANE + 0.34, 0, "cut"]]),
      // It tips over on its side.
      r: [
        [0, 0],
        [PLANE, 0],
        [PLANE + 0.14, -11, "out"],
        [PLANE + 0.34, 86, "in"],
      ],
    },
    plane: {
      x: (at) =>
        at < RUN
          ? valueAt(
              [
                [0, SPOT + 7.4],
                [LOOK + 0.42, SPOT + 7.4],
                [BACK + 0.36, START],
              ],
              at,
            )
          : flight(0)(at),
      y: (at) =>
        at < RUN
          ? valueAt(
              [
                [0, 31.6],
                [PLANE + 0.34, 31.6],
                [PLANE + 0.47, 26.4, "throw"],
                [PLANE + 0.6, 29, "drop"],
                [PLANE + 0.67, 27.8, "throw"],
                [PLANE + 0.74, 29, "drop"],
              ],
              at,
            )
          : flight(1)(at),
      r: (at) =>
        at < RUN
          ? valueAt(
              [
                [0, 0],
                [LOOK, 0],
                [LOOK + 0.12, -15, "out"],
                [LOOK + 0.42, -15],
                [LOOK + 0.56, 0],
                [BACK, 0],
                [BACK + 0.36, -7],
                [RUN - 0.02, 0, "in"],
              ],
              at,
            )
          : nose(at),
      s: sequence(
        [
          [0, [1, 0.2]],
          [PLANE + 0.34, [1, 0.2]],
          [PLANE + 0.48, [1, 1.14], "out"],
          [PLANE + 0.62, 0.96],
          [PLANE + 0.76, 1],
        ],
        [
          [BACK, 1],
          [BACK + 0.36, [0.93, 1.05]],
          [RUN + 0.06, [0.93, 1.05]],
          [RUN + 0.3, [1.08, 0.94], "out"],
          [TIP, 0.94],
          [TIP + 0.7, 0.74],
          [CLOSED, 0.74],
        ],
        [
          [IN - 0.2, 0.7],
          [IN, 0.34, "in"],
        ],
      ),
      o: [
        [0, 0],
        [PLANE + 0.34, 1, "cut"],
        [IN, 0, "cut"],
      ],
    },
    ...Object.fromEntries(stitches),
    heart: {
      s: [
        [0, 0.1],
        [CLOSED + 0.06, 0.1],
        [CLOSED + 0.34, 1, "spring"],
      ],
      o: [
        [0, 0],
        [CLOSED + 0.06, 1, "cut"],
      ],
    },
    thread: {
      s: sequence([[0, 1]], beat(BEAT, 1.15), beat(BEAT + 0.32, 1.1), [
        [TUG, 1],
        [GO, [1.08, 0.94], "out"],
        [GULP - 0.03, 0.22],
      ]),
      // A tug on the thread, it holds against it, and then it goes along.
      x: [
        [0, 0],
        [TUG, 0],
        [TUG + 0.08, 3.4, "out"],
        [GO - 0.02, -1.8],
        [GO + 0.2, 15, "in"],
        [GULP - 0.03, SLOT[0] - HEART[0], "linear"],
      ],
      y: [
        [0, 0],
        [TUG, 0],
        [GO - 0.02, 0.8],
        [GO + 0.24, -4.6, "throw"],
        [GULP - 0.03, SLOT[1] - HEART[1], "drop"],
      ],
      r: [
        [0, 0],
        [TUG, 0],
        [TUG + 0.08, 9, "out"],
        [GO - 0.02, -7],
        [GULP - 0.03, 30],
      ],
      o: [
        [0, 1],
        [GULP - 0.03, 0, "cut"],
      ],
    },
  },
};
