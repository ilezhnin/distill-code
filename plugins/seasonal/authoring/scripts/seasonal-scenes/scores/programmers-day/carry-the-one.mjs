// Day 256. Eight lamps count from 248, the first of them on the right. A ladybird
// sits down on the third, and the count hangs. A punched card takes it away with all
// politeness, the lamps get to 255, and the one that is carried lights the ninth.
import { arc, flap, mirrored, sequence, valueAt } from "../../moves.mjs";

const SECONDS = 13.6;
/** Where the feet of the lamps stand on the board, and how high the small ones are. */
const TOP = 27;
const HIGH = 12;
const LAMPS = Object.fromEntries(
  [1, 2, 3, 4, 5, 6, 7, 8].map((bit) => [bit, 226.5 - (bit - 1) * 17.5]),
);
const NINTH = { x: 74, height: 14.6 };

const RISE = 0.3;
const LAND = 3.2;
const COUNT = { 249: 1.75, 250: 2.25, 251: 2.75, 252: LAND + 0.15 };
/** The card asks, the ladybird understands, and off they go. */
const ASK = 4.85;
const STEP_ON = 6.55;
const GO = 7.4;
const DOWN = 9.05;
const FREE = STEP_ON + 0.7;
const AGAIN = { 253: 7.85, 254: 8.35, 255: 8.85 };
const CARRY = 9.55;
const HOP = 0.15;
const LIT = CARRY + 8 * HOP;
const FLY = 11.45;
const SINK = 12.65;

const top = TOP - HIGH;
const berth = (LAMPS[3] + LAMPS[4]) / 2;
const shore = 90;
/** Where the card presents itself: behind the ladybird, in clear air over the lamps. */
const HAIL = { x: 168.5, y: 3.4 };

/** When a lamp goes on and off. */
const on = (...times) => {
  const keys = [[0, 0]];
  for (const [at, value] of times) {
    const before = keys.at(-1)[1];
    keys.push([at, before], [at + (value > before ? 0.12 : 0.2), value, "out"]);
  }
  return keys;
};

const lights = {
  1: on(
    [COUNT[249], 1],
    [COUNT[250], 0],
    [COUNT[251], 1],
    [COUNT[252], 0],
    [AGAIN[253], 1],
    [AGAIN[254], 0],
    [AGAIN[255], 1],
  ),
  2: on([COUNT[250], 1], [COUNT[252], 0], [AGAIN[254], 1]),
  // It tries, twice, with somebody sitting on it.
  3: sequence(
    [[0, 0]],
    [
      [COUNT[252], 0],
      [COUNT[252] + 0.14, 0.5, "out"],
      [COUNT[252] + 0.5, 0.06],
      [COUNT[252] + 0.95, 0.06],
      [COUNT[252] + 1.1, 0.42, "out"],
      [COUNT[252] + 1.6, 0.05],
      [FREE, 0.05],
      [FREE + 0.14, 1, "out"],
    ],
  ),
  ...Object.fromEntries(
    [8, 7, 6, 5, 4].map((bit, index) => [
      bit,
      on([RISE + 0.95 + index * 0.09, 1]),
    ]),
  ),
};
/** The carry puts them out one by one. */
const out = (bit) => CARRY + (bit - 1) * HOP;
for (const bit of [1, 2, 3, 4, 5, 6, 7, 8])
  lights[bit].push([out(bit), 1], [out(bit) + 0.22, 0, "out"]);

/** A lamp under the hop of the one: a dip, and up again. */
const dip = (at) => [
  [at - 0.03, 0],
  [at + 0.05, 1.5, "out"],
  [at + 0.22, 0, "spring"],
];
const pop = (at, size) => [
  [at, 1],
  [at + 0.1, [size, size * 1.03], "out"],
  [at + 0.42, 1, "spring"],
];

// The neighbours lean over to have a look, one a little later than the other.
const look = (at, degrees) => [
  [at, 0],
  [at + 0.32, degrees, "spring"],
  [ASK - 0.05, degrees],
  [ASK + 0.3, 0],
];

const lift = {
  x: [
    [0, HAIL.x],
    [ASK + 1.38, HAIL.x],
    [ASK + 1.66, berth],
    [GO, berth],
    [DOWN - 0.35, shore],
  ],
  y: sequence(
    [[0, 58]],
    [
      [ASK - 0.05, 58],
      [ASK + 0.3, HAIL.y - 1.2, "out"],
      [ASK + 0.52, HAIL.y],
      [ASK + 1.34, HAIL.y],
      [ASK + 1.66, top],
    ],
    [
      [STEP_ON + 0.55, top],
      [STEP_ON + 0.72, top + 1.7, "out"],
      [STEP_ON + 0.98, top],
    ],
    [
      [GO, top],
      [GO + 0.4, top - 2],
      [DOWN - 0.75, top - 2],
      [DOWN, TOP],
      [DOWN + 0.55, TOP],
      [DOWN + 1, 60, "in"],
    ],
  ),
};

/** A flight with a little hum in it. */
const flight = (start, end, [x0, y0], [x1, y1], height, hum) => {
  const way = arc([start, x0, y0], [end, x1, y1], height);
  const x = [
    [start, x0],
    [end, x1],
  ];
  const y = (at) => {
    const share = (at - start) / (end - start);
    return (
      valueAt(way.y, at) +
      Math.sin(share * Math.PI * hum) * 1.1 * Math.sin(share * Math.PI)
    );
  };
  return {
    x,
    y: Array.from({ length: Math.round((end - start) * 30) + 1 }, (_, step) => [
      start + step / 30,
      y(start + step / 30),
      "linear",
    ]),
  };
};
const come = flight(1.55, LAND, [33, 34], [LAMPS[3], top], 0.6, 5);
const warm = arc(
  [FLY, shore, TOP],
  [FLY + 0.55, NINTH.x, TOP - NINTH.height],
  0.4,
);
const startle = arc(
  [LIT + 0.06, shore, TOP],
  [LIT + 0.36, shore + 1.5, TOP],
  3.4,
);

/** Its shell opens for a flight and closes after it, with one more try to fold. */
const open = (start, end) => [
  [start - 0.12, 0],
  [start, 44, "out"],
  [end + 0.04, 44],
  [end + 0.2, 5, "out"],
  [end + 0.34, 15],
  [end + 0.5, 0, "out"],
];
const beats = (start, end) =>
  flap(start, end, {
    beats: Math.round((end - start) * 9),
    up: [1, 1],
    down: [1, -0.5],
  });
const steps = (start, end, count) => {
  const step = (end - start) / count;
  return [
    [start, 0],
    ...Array.from({ length: count }, (_, index) => [
      start + (index + 0.5) * step,
      index % 2 ? -17 : 17,
    ]),
    [end, 0],
  ];
};
const walk = [...steps(STEP_ON, STEP_ON + 0.62, 5)];

export default {
  scene: "carry",
  seconds: SECONDS,
  prefix: "programmers",
  parts: {
    set: {},
    lift: { in: "set" },
    ...Object.fromEntries(
      Object.entries(LAMPS).map(([bit, x]) => [
        `bit-${bit}`,
        { in: "set", pin: [x, TOP] },
      ]),
    ),
    ...Object.fromEntries(
      Object.keys(LAMPS).map((bit) => [`on-${bit}`, { in: `bit-${bit}` }]),
    ),
    "bit-9": { in: "set", pin: [NINTH.x, TOP] },
    "on-9": { in: "bit-9" },
    bug: { in: "set" },
    "legs-far": { in: "bug", pin: [0, -1.4] },
    "legs-near": { in: "bug", pin: [0, -1.4] },
    head: { in: "bug", pin: [5, -3.4] },
    wing: { in: "bug", pin: [3, -6.6] },
    shell: { in: "bug", pin: [4.4, -5.6] },
    one: { in: "set" },
  },
  poses: {
    set: {
      y: [
        [0, 34],
        [RISE, 34],
        [RISE + 0.6, 0, "spring"],
        [SINK, 0],
        [SINK + 0.5, 36, "in"],
      ],
    },
    lift: {
      ...lift,
      // It bows before it asks, and once more to say goodbye.
      r: [
        [0, 0],
        [ASK + 0.72, 0],
        [ASK + 0.94, 11, "out"],
        [ASK + 1.2, 11],
        [ASK + 1.42, 0],
        [GO, 0],
        [GO + 0.45, 4],
        [DOWN - 0.5, 0],
        [DOWN + 0.1, 0],
        [DOWN + 0.3, -7, "out"],
        [DOWN + 0.55, 0],
      ],
    },
    ...Object.fromEntries(
      Object.keys(LAMPS).map((bit) => [
        `on-${bit}`,
        {
          o: lights[bit],
          ...(+bit === 3 && { s: sequence([[0, 1]], pop(FREE, 1.12)) }),
        },
      ]),
    ),
    ...Object.fromEntries(
      Object.keys(LAMPS).map((bit) => [
        `bit-${bit}`,
        { y: sequence([[0, 0]], dip(out(+bit))) },
      ]),
    ),
    "bit-2": {
      y: sequence([[0, 0]], dip(out(2))),
      r: sequence([[0, 0]], look(LAND + 1.05, -9)),
    },
    "bit-4": {
      y: sequence([[0, 0]], dip(out(4))),
      r: sequence([[0, 0]], look(LAND + 0.9, 9)),
    },
    // Somebody sat down on it, and later somebody gets up.
    "bit-3": {
      y: sequence(
        [[0, 0]],
        [
          [LAND - 0.02, 0],
          [LAND + 0.08, 1.4, "out"],
          [LAND + 0.4, 0, "spring"],
        ],
        dip(out(3)),
      ),
    },
    "bit-9": {
      y: sequence(
        [[0, 0]],
        [
          [FLY + 0.54, 0],
          [FLY + 0.63, 1.3, "out"],
          [FLY + 0.95, 0, "spring"],
        ],
      ),
    },
    "on-9": {
      o: [
        [0, 0],
        [LIT, 0],
        [LIT + 0.1, 1, "out"],
      ],
      s: sequence(
        [[0, 0.8]],
        [
          [LIT, 0.8],
          [LIT + 0.14, 1.12, "out"],
          [LIT + 0.6, 1, "spring"],
        ],
      ),
    },
    bug: {
      x: sequence(
        [[0, 33]],
        come.x,
        [
          [STEP_ON, LAMPS[3]],
          [STEP_ON + 0.62, berth, "linear"],
        ],
        lift.x.filter(([at]) => at >= GO),
        startle.x,
        warm.x,
      ),
      // Until then it waits below, its feelers too.
      y: sequence(
        [[0, 48]],
        [[1.46, 48]],
        come.y,
        [
          [LAND, top],
          [LAND + 0.08, top + 1.4, "out"],
          [LAND + 0.4, top, "spring"],
        ],
        lift.y.filter(([at]) => at > STEP_ON && at <= DOWN),
        startle.y,
        warm.y,
        [
          [FLY + 0.63, TOP - NINTH.height + 1.3, "out"],
          [FLY + 0.95, TOP - NINTH.height, "spring"],
        ],
      ),
      r: sequence(
        [[0, -14]],
        [
          [1.55, -16],
          [2.2, -8],
          [LAND - 0.35, -4],
          [LAND - 0.05, -14],
          [LAND + 0.2, 0, "out"],
        ],
        [
          [LIT + 0.06, 0],
          [LIT + 0.2, 13, "out"],
          [LIT + 0.5, 0],
        ],
        [
          [FLY - 0.16, 0],
          [FLY, 16, "out"],
          [FLY + 0.4, 6],
          [FLY + 0.62, 0, "out"],
        ],
      ),
      // It turns round to the card, and flies to the lamp that way too.
      s: sequence(
        [[0, 1]],
        [
          [LAND, 1],
          [LAND + 0.07, [1.1, 0.88], "out"],
          [LAND + 0.26, [0.97, 1.04]],
          [LAND + 0.45, 1],
        ],
        [
          [ASK + 1.02, 1],
          [ASK + 1.07, [0.3, 1], "in"],
          [ASK + 1.074, [-0.3, 1], "cut"],
          [ASK + 1.13, [-1, 1], "out"],
        ],
        mirrored([
          [FLY + 0.55, 1],
          [FLY + 0.62, [1.1, 0.88], "out"],
          [FLY + 0.8, [0.97, 1.04]],
          [FLY + 1, 1],
        ]),
      ),
    },
    "legs-near": {
      r: sequence(
        [[0, 26]],
        [
          [LAND - 0.2, 26],
          [LAND, 0],
        ],
        walk,
        [
          [FLY, 0],
          [FLY + 0.12, 26, "out"],
          [FLY + 0.4, 26],
          [FLY + 0.56, 0],
        ],
      ),
    },
    "legs-far": {
      r: sequence(
        [[0, 26]],
        [
          [LAND - 0.2, 26],
          [LAND, 0],
        ],
        walk.map(([at, degrees]) => [at, -degrees]),
        [
          [FLY, 0],
          [FLY + 0.12, 26, "out"],
          [FLY + 0.4, 26],
          [FLY + 0.56, 0],
        ],
      ),
    },
    // It looks at the light below, then at the card, and up when the ninth goes on.
    head: {
      r: sequence(
        [[0, 0]],
        [
          [LAND + 0.75, 0],
          [LAND + 0.87, 24, "out"],
          [LAND + 1.55, 24],
          [LAND + 1.67, -4, "out"],
          [ASK + 0.3, -4],
          [ASK + 0.42, -20, "out"],
          [ASK + 0.95, -20],
          [ASK + 1.05, 0],
          [ASK + 1.25, 14, "out"],
          [STEP_ON - 0.1, 0],
        ],
        [
          [LIT, 0],
          [LIT + 0.12, -22, "out"],
          [FLY - 0.2, -22],
          [FLY, 0],
        ],
        [
          [FLY + 1.05, 0],
          [FLY + 1.17, 12, "out"],
        ],
      ),
    },
    wing: {
      o: [
        [0, 1],
        [LAND + 0.1, 1],
        [LAND + 0.16, 0, "cut"],
        [FLY - 0.045, 0],
        [FLY - 0.04, 1, "cut"],
        [FLY + 0.65, 1],
        [FLY + 0.71, 0, "cut"],
      ],
      s: sequence(
        [[0, [1, 1]]],
        beats(1.4, LAND + 0.1),
        beats(FLY - 0.05, FLY + 0.65),
      ),
    },
    shell: { r: sequence([[0, 44]], open(1.4, LAND), open(FLY, FLY + 0.56)) },
    one: {
      o: [
        [0, 0],
        [CARRY - 0.12, 0],
        [CARRY, 1, "out"],
        [LIT, 1],
        [LIT + 0.08, 0, "out"],
      ],
      x: [
        [0, LAMPS[1]],
        ...[1, 2, 3, 4, 5, 6, 7, 8].map((bit) => [
          out(bit),
          LAMPS[bit],
          "linear",
        ]),
        [LIT, NINTH.x, "linear"],
      ],
      y: sequence(
        [[0, top - 1]],
        ...[1, 2, 3, 4, 5, 6, 7, 8].map(
          (bit) =>
            arc(
              [out(bit), 0, top - 1],
              [
                out(bit) + HOP,
                0,
                bit === 8 ? TOP - NINTH.height * 0.6 : top - 1,
              ],
              4.6,
            ).y,
        ),
      ),
    },
  },
};
