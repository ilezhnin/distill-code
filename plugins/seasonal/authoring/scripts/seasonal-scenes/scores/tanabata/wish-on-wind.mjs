// A wish slips its thread, rides the wind, sinks, tries again, and becomes the star
// that was missing in a row.
import { arc, late, shake, sequence } from "../../moves.mjs";
import { assemble } from "../../puppet.mjs";

const END = 13.6;
const RISE = 0.1;
const GUST = 2.35;
const SNAP = 3.5;
const LAND = 6.05;
const LOOK = 6.75;
const TRY = 8.2;
const FLOP = 8.75;
const WIND = 9.6;
const LEAP = 10.2;
const STAR = 11.3;
const SINK = 12.25;

/** Where the wish lies on the moss, on its side. */
const FLAT = 30;
/** The row of stars, and the place in it where one is missing. */
const ROW = [168, 183.5, 199, 214.5, 230];
const SKY = [11.4, 10, 9.6, 10, 11.4];
const HOME = [ROW[2], SKY[2]];

/** Here not even the leaves at the tip of the cane show above the lawn. */
const DEEP = 66;
const cane = {
  // It grows tip first out of the lawn, and its bow must not leave the stage at the top.
  y: [
    [0, DEEP],
    [RISE, DEEP],
    [RISE + 1.5, 0, "sway"],
    [SINK, 0],
    [SINK + 0.95, DEEP, "sway"],
  ],
  r: [
    [0, -26],
    [RISE, -26],
    [RISE + 1.55, 2.2, "sway"],
    [RISE + 1.9, -0.7],
    [RISE + 2.2, 0],
    [GUST, 0],
    [GUST + 0.45, 3.4, "sway"],
    [GUST + 0.8, 2.4],
    [SNAP, 5.5, "in"],
    // The thread gives, and the cane springs back.
    [SNAP + 0.12, -1.6, "out"],
    [SNAP + 0.42, 1.6],
    [SNAP + 0.75, -0.7],
    [SNAP + 1.1, 0],
    [WIND, 0],
    [WIND + 0.5, 4],
    [WIND + 1.2, 1],
    [STAR + 0.1, 0],
    [STAR + 0.25, -1.4, "out"],
    [STAR + 0.55, 1.6],
    [STAR + 0.9, 0],
    [SINK, 0],
    [SINK + 0.95, -26, "sway"],
  ],
};
/** What the wind does to a wish on its thread. */
const blown = (from, to, by) => [
  [from, 0],
  [from + 0.35, -by * 0.7, "out"],
  ...shake(from + 0.35, to, {
    hz: 3.2,
    amount: 9,
    around: -by,
    grow: 0.3,
    fade: 0,
  }).slice(1),
];
const cheer = (at) => [
  [at, 0],
  [at + 0.16, -30, "out"],
  [at + 0.42, 24],
  [at + 0.68, -14],
  [at + 0.95, 6],
  [at + 1.15, 0],
];
const guest = (lateness) =>
  late(
    sequence(
      [[0, 0]],
      blown(GUST, SNAP, 44),
      [[SNAP + 0.5, 0, "sway"]],
      [
        [WIND, 0],
        [WIND + 0.4, -34, "out"],
        [WIND + 0.8, -26],
        [WIND + 1.3, 0],
      ],
      cheer(STAR + 0.35),
    ),
    lateness,
  );
const thread = sequence([[0, 0]], blown(GUST, SNAP, 70), [
  [SNAP, -84, "in"],
  [SNAP + 0.1, 52, "out"],
  [SNAP + 0.4, -26],
  [SNAP + 0.75, 12],
  [SNAP + 1.1, 0],
  [WIND, 0],
  [WIND + 0.4, -40, "out"],
  [WIND + 0.8, -30],
  [WIND + 1.3, 0],
]);

const swing = {
  hz: 2.1,
  damping: 0.2,
  drag: 0.16,
  along: 90,
  hangs: true,
  limit: 50,
};
const bamboo = {
  parts: {
    cane: { pin: [43, 44] },
    "thread-a": { in: "cane", pin: [27, -38.6] },
    "tag-a": { in: "thread-a", pin: [0, 4] },
    thread: { in: "cane", pin: [51, -38.2] },
    "tag-b": { in: "thread", pin: [0, 4] },
    "thread-c": { in: "cane", pin: [72, -32.4] },
    "tag-c": { in: "thread-c", pin: [0, 3] },
  },
  poses: {
    cane,
    "thread-a": { r: guest(0) },
    thread: { r: thread },
    "tag-b": {
      o: [
        [0, 1],
        [SNAP, 0, "cut"],
      ],
    },
    "thread-c": { r: guest(0.12) },
  },
  loose: {
    "tag-a": { ...swing, hz: 3, hangs: false },
    "tag-b": { ...swing, hz: 3.2, hangs: false },
    "tag-c": { ...swing, hz: 3, hangs: false },
    "thread-a": swing,
    "thread-c": { ...swing, hz: 2.4 },
  },
};

// Where the wish is when the thread gives: it goes on from there as a puppet of its own.
const { place } = assemble({ ...bamboo, seconds: END });
const HALF = 7.1;
const [topX, topY] = place("tag-b", [0, 0], SNAP);
const [fromX, fromY] = place("tag-b", [0, HALF], SNAP);
const turned = (Math.atan2(topX - fromX, fromY - topY) * 180) / Math.PI;

const hop = arc([TRY, 143, FLAT - 2.4], [FLOP, 149, FLAT], 12);

/** One star of the row: it opens like a paper flower. */
const lit = (at) => [
  [0, 0.01],
  [at, 0.01],
  [at + 0.16, 1.35, "out"],
  [at + 0.36, 0.9],
  [at + 0.55, 1],
];
const row = (index) => {
  const side = Math.sign(index - 2);
  const far = Math.abs(index - 2);
  const hit = STAR + far * 0.09;
  const wave = STAR + 0.95 + index * 0.1;
  return {
    s: sequence(lit(1.05 + index * 0.16), [
      [hit, 1],
      [hit + 0.1, 1.42, "out"],
      [hit + 0.36, 0.9],
      [hit + 0.55, 1],
      [wave, 1],
      [wave + 0.12, 1.24, "out"],
      [wave + 0.4, 1],
    ]),
    x: [
      [0, 0],
      [hit, 0],
      [hit + 0.1, (side * 3.4) / far, "out"],
      [hit + 0.42, (-side * 0.8) / far],
      [hit + 0.65, 0],
    ],
    y: [
      [0, 0],
      [wave, 0],
      [wave + 0.13, -2.6, "throw"],
      [wave + 0.3, 0.6, "drop"],
      [wave + 0.46, 0],
    ],
    r: [
      [0, -70],
      [1.05 + index * 0.16, -70],
      [1.5 + index * 0.16, 0, "out"],
      [hit, 0],
      [hit + 0.12, side * 24, "out"],
      [hit + 0.6, 0],
      [wave, 0],
      [wave + 0.2, 16],
      [wave + 0.46, 0],
    ],
  };
};
const gust = (start, seconds, from, to, y) => ({
  x: [
    [0, from],
    [start, from],
    [start + seconds, to, "linear"],
  ],
  y: [
    [0, y],
    [start, y],
    [start + seconds * 0.5, y - 3],
    [start + seconds, y + 1],
  ],
  s: [
    [0, [0.3, 1]],
    [start, [0.3, 1]],
    [start + seconds * 0.4, 1, "out"],
    [start + seconds, [0.5, 0.9], "in"],
  ],
  o: [
    [0, 0],
    [start, 0],
    [start + seconds * 0.25, 0.95],
    [start + seconds * 0.6, 0.9],
    [start + seconds, 0],
  ],
});
/** A leaf that comes along with both gusts. */
const passing = (delay, y, dip) => {
  const flight = (start, seconds) => [
    [
      [start, 34],
      [start + seconds, 268, "linear"],
    ],
    [
      [start, 26],
      [start + seconds * 0.3, y, "out"],
      [start + seconds * 0.62, y + dip],
      [start + seconds, y - 6],
    ],
    [
      [start, 0],
      [start + seconds, 500, "linear"],
    ],
  ];
  const [a, b] = [flight(GUST - 0.1 + delay, 1.5), flight(WIND + delay, 1.35)];
  return {
    x: sequence([[0, 34]], a[0], [[a[0][1][0] + 0.02, 34, "cut"]], b[0]),
    y: sequence([[0, 26]], a[1], [[a[0][1][0] + 0.02, 26, "cut"]], b[1]),
    r: sequence([[0, 0]], a[2], b[2]),
    o: [
      [0, 0],
      [GUST - 0.1 + delay, 0],
      [GUST + 0.1 + delay, 1],
      [GUST + 1.1 + delay, 1],
      [GUST + 1.35 + delay, 0],
      [WIND + delay, 0],
      [WIND + 0.2 + delay, 1],
      [WIND + 1.05 + delay, 1],
      [WIND + 1.3 + delay, 0],
    ],
  };
};

export default {
  scene: "wish-on-wind",
  seconds: END,
  prefix: "tanabata",
  parts: {
    gap: { pin: HOME },
    ...Object.fromEntries(
      [0, 1, 3, 4].map((index) => [
        `star-${index}`,
        { pin: [ROW[index], SKY[index]] },
      ]),
    ),
    burst: { pin: HOME },
    "star-2": { pin: HOME },
    ...bamboo.parts,
    gust: {},
    "gust-low": {},
    "leaf-a": {},
    "leaf-b": {},
    wish: {},
    "wish-top": { in: "wish", pin: [0, -1.5] },
    "wish-foot": { in: "wish", pin: [0, 1.5] },
  },
  poses: {
    ...bamboo.poses,
    "star-0": row(0),
    "star-1": row(1),
    "star-3": row(3),
    "star-4": row(4),
    // The hole in the row. It calls when the wish looks up.
    gap: {
      s: sequence(lit(1.05 + 2 * 0.16), [
        [LOOK + 0.35, 1],
        [LOOK + 0.5, 1.3, "out"],
        [LOOK + 0.75, 1],
        [LOOK + 0.9, 1.24, "out"],
        [LOOK + 1.15, 1],
      ]),
      o: [
        [0, 1],
        [STAR, 0, "cut"],
      ],
    },
    "star-2": {
      s: [
        [0, 0.1],
        [STAR - 0.03, 0.1],
        [STAR + 0.13, 1.75, "out"],
        [STAR + 0.36, 0.86],
        [STAR + 0.56, 1.1],
        [STAR + 0.74, 1],
        [STAR + 1.15, 1],
        [STAR + 1.27, 1.3, "out"],
        [STAR + 1.55, 1],
      ],
      y: row(2.0001).y,
      r: [
        [0, -160],
        [STAR - 0.03, -160],
        [STAR + 0.45, 0, "out"],
      ],
      o: [
        [0, 0],
        [STAR - 0.03, 1, "cut"],
      ],
    },
    burst: {
      s: [
        [0, 0.3],
        [STAR, 0.3],
        [STAR + 0.5, 0.96, "out"],
      ],
      r: [
        [0, 0],
        [STAR, 0],
        [STAR + 0.6, 26, "out"],
      ],
      o: [
        [0, 0],
        [STAR, 1, "cut"],
        [STAR + 0.2, 1],
        [STAR + 0.6, 0],
      ],
    },
    gust: gust(GUST, 1.25, 66, 172, 14),
    "gust-low": gust(WIND + 0.05, 1.1, 96, 214, 22),
    "leaf-a": passing(0, 7, 7),
    "leaf-b": passing(0.28, 15, -6),
    wish: {
      o: [
        [0, 0],
        [SNAP, 1, "cut"],
        [STAR, 0, "cut"],
      ],
      x: sequence(
        [
          [0, fromX],
          [SNAP, fromX],
        ],
        [
          [SNAP + 0.42, 137, "out"],
          [4.45, 148, "sway"],
          [4.95, 134],
          [5.45, 149],
          [5.85, 141],
          [LAND, 143],
        ],
        hop.x,
        [
          [LEAP - 0.35, 149],
          [LEAP - 0.02, 147, "sway"],
          [LEAP + 0.28, 170, "linear"],
          [LEAP + 0.56, 202, "linear"],
          [LEAP + 0.78, 212, "out"],
          [LEAP + 0.96, 205, "sway"],
          [STAR, HOME[0], "in"],
        ],
      ),
      y: sequence(
        [
          [0, fromY],
          [SNAP, fromY],
        ],
        [
          [SNAP + 0.4, 7.4, "out"],
          [4.45, 10.6, "sway"],
          [4.95, 16.4],
          [5.45, 21.6],
          [5.85, 27],
          [LAND, FLAT, "in"],
          [LAND + 0.1, FLAT - 0.9, "out"],
          [LAND + 0.24, FLAT, "in"],
          [LOOK, FLAT],
          [LOOK + 0.16, FLAT - 2.6, "out"],
          [TRY - 0.5, FLAT - 2.6],
          [TRY - 0.34, FLAT, "in"],
          [TRY - 0.1, FLAT - 2.4, "sway"],
        ],
        hop.y,
        [
          [FLOP + 0.09, FLAT - 1.2, "out"],
          [FLOP + 0.22, FLAT, "in"],
          [LEAP - 0.5, FLAT],
          [LEAP - 0.12, FLAT - 3.4, "sway"],
          [LEAP, FLAT - 2.8, "in"],
          [LEAP + 0.3, 15, "throw"],
          [LEAP + 0.58, 8.6, "out"],
          [LEAP + 0.8, 8.9],
          [LEAP + 0.96, 11.6],
          [STAR, HOME[1], "in"],
        ],
      ),
      r: sequence(
        [
          [0, turned],
          [SNAP, turned],
        ],
        [
          [SNAP + 0.35, turned - 62, "out"],
          [4.45, -240, "sway"],
          [4.95, -298],
          [5.45, -244],
          [5.85, -286],
          [LAND, -270, "in"],
          [LOOK, -270],
          [LOOK + 0.16, -291, "out"],
          [TRY - 0.5, -291],
          [TRY - 0.34, -270, "in"],
          [TRY - 0.08, -270],
          [TRY + 0.12, -254, "out"],
          [TRY + 0.4, -280],
          [FLOP, -270, "in"],
          [LEAP - 0.05, -270],
          [LEAP + 0.16, -232, "out"],
          [LEAP + 0.56, -170, "linear"],
          [LEAP + 0.86, 20, "sway"],
          [STAR, 90, "linear"],
        ],
      ),
      s: [
        [0, 1],
        [SNAP, 1],
        [SNAP + 0.22, [0.36, 1]],
        [SNAP + 0.46, 1],
        [SNAP + 0.7, [0.5, 1]],
        [SNAP + 0.95, 1],
        [LAND, 1],
        [LAND + 0.07, [0.84, 1.06], "out"],
        [LAND + 0.3, 1],
        [FLOP, 1],
        [FLOP + 0.07, [0.8, 1.08], "out"],
        [FLOP + 0.32, 1],
        [LEAP - 0.03, 1],
        [LEAP + 0.08, [0.86, 1.2], "out"],
        [LEAP + 0.34, 1],
        [LEAP + 0.52, [0.4, 1]],
        [LEAP + 0.7, 1],
        // It folds itself up.
        [LEAP + 0.86, [0.7, 0.9]],
        [STAR, [0.16, 0.2], "in"],
      ],
    },
    // The upper end is its head. Its pattern has the hole, and it looks with it.
    "wish-top": {
      r: sequence(
        [
          [0, 0],
          [SNAP, 0],
        ],
        shake(SNAP + 0.05, LAND - 0.15, { hz: 2.6, amount: 26, fade: 0.3 }),
        [
          [LAND + 0.1, -9, "out"],
          [LAND + 0.26, 0, "in"],
          [LOOK - 0.12, 0],
          [LOOK + 0.04, -52, "out"],
          [LOOK + 0.55, -48],
          [LOOK + 0.67, -68, "out"],
          [TRY - 0.52, -64],
          // Crouched like an inchworm.
          [TRY - 0.34, 4, "sway"],
          [TRY - 0.1, 40, "sway"],
          [TRY + 0.07, -34, "out"],
          [TRY + 0.22, 24],
          [TRY + 0.36, -26],
          [FLOP, -12],
          [FLOP + 0.07, 8, "out"],
          [FLOP + 0.2, -4],
          [FLOP + 0.36, 0],
          [WIND - 0.02, 0],
          [WIND + 0.1, -46, "out"],
          [LEAP - 0.42, -42],
          [LEAP - 0.14, 52, "sway"],
          [LEAP + 0.08, -30, "out"],
          [LEAP + 0.3, 22],
          [LEAP + 0.5, -20],
          [LEAP + 0.72, 0],
        ],
      ),
    },
    "wish-foot": {
      r: sequence(
        [
          [0, 0],
          [SNAP, 0],
        ],
        shake(SNAP + 0.12, LAND - 0.1, { hz: 2.6, amount: -30, fade: 0.3 }),
        [
          [LAND + 0.12, 12, "out"],
          [LAND + 0.3, 0, "in"],
          [LOOK, 0],
          [LOOK + 0.16, 21, "out"],
          [TRY - 0.5, 21],
          [TRY - 0.34, 0, "in"],
          [TRY - 0.1, -40, "sway"],
          [TRY + 0.09, 36, "out"],
          [TRY + 0.24, -22],
          [TRY + 0.38, 24],
          [FLOP, 12],
          [FLOP + 0.08, -8, "out"],
          [FLOP + 0.24, 0],
          [LEAP - 0.42, 0],
          [LEAP - 0.12, -54, "sway"],
          [LEAP + 0.1, 34, "out"],
          [LEAP + 0.32, -24],
          [LEAP + 0.52, 18],
          [LEAP + 0.74, 0],
        ],
      ),
    },
  },
  loose: bamboo.loose,
};
