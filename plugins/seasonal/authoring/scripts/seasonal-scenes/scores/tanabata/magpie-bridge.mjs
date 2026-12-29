// Magpies build a bridge over the river. The last one is late and squeezes in, two lights
// cross and meet in the middle, and all birds hold their breath.
import { arc, flap, mirrored, shake, sequence } from "../../moves.mjs";

const END = 15.4;
const RISE = 0.25;
/** Nobody sees what waits this deep. */
const AWAY = 54;
const GAP = 4.6;
const LATE = 5.45;
const PUSH = 7.35;
const IN = 8.15;
const READY = 8.55;
const MEET = 10.9;
const BREATH = 12.45;
const LEAVE = 13.1;

/** The bridge: where each bird hovers, before and after the late one has squeezed in. */
const BIRDS = {
  a: {
    side: 1,
    x: 97,
    y: 23.8,
    aside: -2,
    from: 46,
    arrive: 1.75,
    leave: LEAVE + 0.12,
  },
  b: {
    side: 1,
    x: 121,
    y: 21,
    aside: -4,
    from: 44,
    arrive: 2.35,
    leave: LEAVE,
  },
  d: {
    side: -1,
    x: 167,
    y: 21,
    aside: 4,
    from: 246,
    arrive: 2.6,
    leave: LEAVE + 0.05,
  },
  e: {
    side: -1,
    x: 191,
    y: 23.8,
    aside: 2,
    from: 242,
    arrive: 2.05,
    leave: LEAVE + 0.2,
  },
};
const LAST = { x: 144, y: 19.6 };
/** The two lights meet on its back, behind its head. */
const MIDDLE = 135;

/** When a light stands on whose back: gold comes from the left, ice from the right. */
const STEP = [READY + 0.2, READY + 0.85, READY + 1.5];
const HOP = 0.36;
const ICE = 0.14;

/** The back gives under a light that lands, and lifts it again. */
const give = (at, base) => [
  [at, base],
  [at + 0.09, base + 2.6, "out"],
  [at + 0.3, base - 0.7],
  [at + 0.52, base],
];

const wings = { up: [1, 0.94], down: [1, -0.78] };
/** High up there is no room for a whole wing. */
const short = { up: [1, 0.62], down: [1, -0.95] };
const DECK = [1, 0.2];
const beat = (start, end, perSecond, cards = wings) =>
  flap(start, end, { beats: Math.round((end - start) * perSecond), ...cards });

function bird({ side, x, y, aside, from, arrive, leave }, order) {
  const there = arrive + 1.15;
  const mine = side > 0 ? 0 : ICE;
  const lands =
    STEP[side > 0 ? "ab".indexOf(order) : "ed".indexOf(order)] + mine + HOP;
  const gone = lands + (STEP[1] - STEP[0]) - HOP;
  const push = PUSH + 0.3;
  const inner = order === "b" || order === "d";
  // The late one flies close over their heads.
  const over = LATE + (side > 0 ? 0.86 : 1.22);
  const duck = inner
    ? [
        [over - 0.16, y + 0.4],
        [over - 0.04, y + 3, "out"],
        [over + 0.12, y + 2.6],
        [over + 0.4, y],
      ]
    : [];
  return {
    root: {
      x: [
        [0, from],
        [arrive, from],
        [there - 0.18, x - side * 3, "sway"],
        [there + 0.1, x + side * 1.4, "out"],
        [there + 0.45, x],
        [push, x],
        [push + 0.13, x + aside * 0.7, "out"],
        [IN - 0.1, x + aside * 0.55],
        [IN + 0.04, x + aside * 1.35, "out"],
        [IN + 0.32, x + aside],
        [leave, x + aside],
        [leave + 0.18, x + aside + side * 2],
        [leave + 0.44, x + aside - side * 5, "out"],
        [leave + 1.05, from + side * 2, "in"],
      ],
      y: sequence(
        [
          [0, AWAY],
          [arrive, AWAY],
          [arrive + 0.5, y - 9, "out"],
          [there - 0.1, y - 2.4, "sway"],
          [there + 0.12, y + 1.2, "in"],
          [there + 0.42, y],
        ],
        // The bridge sways a little while it waits, and stops when it is ready.
        [[there + 1, y + 0.8], ...duck, [push - 0.1, y]],
        [
          [push, y],
          [push + 0.13, y + (inner ? 1.8 : 0.7), "out"],
          [IN - 0.1, y + (inner ? 1.2 : 0.4)],
          [IN + 0.04, y - (inner ? 2 : 1), "out"],
          [IN + 0.32, y],
        ],
        give(lands, y),
        [
          [gone, y],
          [gone + 0.12, y - 1.5, "out"],
          [gone + 0.36, y],
        ],
        // All breathe out behind the late one.
        [
          [MEET + 0.2, y],
          [MEET + 0.5, y - 1],
          [BREATH + 0.1, y - 1],
          [BREATH + 0.3, y + 1.8, "out"],
          [BREATH + 0.62, y],
        ],
        [
          [leave, y],
          [leave + 0.18, y + 1.6],
          [leave + 0.44, y - 5, "out"],
          [leave + 1.05, AWAY, "in"],
        ],
      ),
      r: [
        [0, -26],
        [arrive, -26],
        [arrive + 0.5, -6],
        [there - 0.12, -20],
        [there + 0.1, 5, "out"],
        [there + 0.4, 0],
        [push, 0],
        [push + 0.12, inner ? -9 : -3, "out"],
        [IN - 0.1, inner ? -6 : -2],
        [IN + 0.08, inner ? 7 : 3, "out"],
        [IN + 0.36, 0],
        [leave, 0],
        [leave + 0.2, -10],
        [leave + 1.05, 34, "in"],
      ].map(([at, degrees, ease]) => [at, side * degrees, ease]),
      s: (side > 0 ? (sizes) => sizes : mirrored)([
        [0, 1],
        [MEET + 0.1, 1],
        [MEET + 0.45, [1.05, 1.1]],
        [BREATH + 0.08, [1.05, 1.1]],
        [BREATH + 0.24, [1.02, 0.9], "out"],
        [BREATH + 0.6, 1],
      ]),
    },
    wing: {
      s: sequence(
        [[0, wings.up]],
        beat(arrive - 0.05, there + 0.05, 4.2),
        [
          [there + 0.2, [1, 0.5], "out"],
          [there + 0.55, [1, 0.12]],
          [there + 1.1, [1, 0.42]],
          [there + 1.7, [1, 0.14]],
        ],
        [
          [push, [1, 0.2]],
          [push + 0.1, [1, 0.8], "out"],
          [push + 0.24, [1, -0.3]],
          [push + 0.4, [1, 0.6]],
          [IN, [1, 0.3]],
          [IN + 0.1, [1, 0.8], "out"],
          [IN + 0.26, [1, -0.1]],
          [READY, DECK],
        ],
        [
          [lands, DECK],
          [lands + 0.09, [1, 0.42], "out"],
          [lands + 0.3, DECK],
        ],
        [
          [BREATH + 0.1, DECK],
          [BREATH + 0.24, [1, -0.24], "out"],
          [BREATH + 0.55, DECK],
        ],
        [[leave - 0.05, DECK]],
        beat(leave, leave + 1.1, 4.6),
      ),
    },
    head: {
      // Down into the gap, round for the one who is missing, along with him, and up to the lights.
      r: [
        [0, 8],
        [arrive, 8],
        [there, -8],
        [there + 0.3, 0],
        [GAP - 0.35, 0],
        [GAP - 0.25, 26, "out"],
        [GAP + 0.15, 26],
        [GAP + 0.25, -14, "out"],
        [GAP + 0.75, -14],
        [GAP + 0.85, side > 0 ? -30 : -20, "out"],
        [LATE + 0.45, side > 0 ? -34 : -24],
        [PUSH - 0.1, -26, "sway"],
        [PUSH + 0.3, -8, "out"],
        [IN, 0],
        [IN + 0.1, -16, "out"],
        [READY, 0],
        [lands - 0.2, 0],
        [lands, -20, "out"],
        [gone, -20],
        [gone + 0.2, 0],
        [MEET, 0],
        [MEET + 0.12, -16, "out"],
        [BREATH + 0.1, -16],
        [BREATH + 0.22, 8, "out"],
        [BREATH + 0.5, -20, "out"],
        [leave - 0.05, -20],
        [leave + 0.2, 0],
      ],
    },
  };
}
const flock = Object.fromEntries(
  Object.entries(BIRDS).map(([name, about]) => [name, bird(about, name)]),
);

/** The late one. It overshoots, comes back, and has to work for its place. */
const { x: X, y: Y } = LAST;
const last = {
  x: [
    [0, 44],
    [LATE, 44],
    [LATE + 0.35, 62, "in"],
    [LATE + 0.95, 136, "linear"],
    [LATE + 1.25, 163, "out"],
    [LATE + 1.75, X + 1],
    [PUSH, X],
    [PUSH + 0.3, X - 0.6],
    [IN - 0.34, X - 0.6],
    ...shake(IN - 0.32, IN - 0.02, {
      hz: 9,
      amount: 1.3,
      around: X,
      fade: 0,
    }).slice(1, -1),
    [IN, X],
    [LEAVE + 0.75, X],
    [LEAVE + 0.92, X - 3],
    [LEAVE + 1.2, X + 12, "out"],
    [LEAVE + 1.72, 238, "in"],
  ],
  y: [
    [0, AWAY],
    [LATE, AWAY],
    [LATE + 0.4, 12.4, "out"],
    [LATE + 0.95, 11.4],
    [LATE + 1.25, 11.2, "out"],
    [LATE + 1.75, 11.2],
    [PUSH - 0.12, 11.9],
    [PUSH + 0.3, 14.8, "in"],
    [IN - 0.36, 14.4],
    [IN - 0.2, 13.2, "sway"],
    [IN, Y + 1.6, "in"],
    [IN + 0.2, Y - 0.8, "out"],
    [IN + 0.45, Y],
    ...give(STEP[2] + HOP, Y),
    [STEP[2] + HOP + 0.62, Y + 0.5],
    [MEET + 0.2, Y],
    [MEET + 0.5, Y - 1.2],
    [BREATH, Y - 1.2],
    [BREATH + 0.14, Y + 2.8, "out"],
    [BREATH + 0.42, Y - 0.6],
    [BREATH + 0.62, Y],
    // Late again.
    [LEAVE + 0.75, Y],
    [LEAVE + 0.92, Y + 1.8],
    [LEAVE + 1.2, 13.4, "out"],
    [LEAVE + 1.72, AWAY, "in"],
  ],
  r: [
    [0, -34],
    [LATE, -34],
    [LATE + 0.4, -8],
    [LATE + 0.9, 6],
    [LATE + 1.08, -28, "out"],
    [LATE + 1.4, -25],
    [LATE + 1.75, -4],
    [PUSH, 0],
    [PUSH + 0.3, 10],
    ...shake(PUSH + 0.32, IN - 0.02, {
      hz: 7,
      amount: 13,
      around: 4,
      fade: 0,
    }).slice(1, -1),
    [IN, 0],
    [IN + 0.12, -6, "out"],
    [IN + 0.4, 0],
    [LEAVE + 0.75, 0],
    [LEAVE + 0.95, -14],
    [LEAVE + 1.72, 30, "in"],
  ],
  s: [
    [0, 1],
    [PUSH, 1],
    [PUSH + 0.3, [0.9, 1.1], "out"],
    [IN - 0.08, [0.88, 1.12]],
    [IN + 0.02, [1.12, 0.84], "out"],
    [IN + 0.22, [0.96, 1.06]],
    [IN + 0.42, 1],
    [MEET, 1],
    [MEET + 0.4, [1.09, 1.14]],
    [BREATH - 0.02, [1.13, 1.18]],
    [BREATH + 0.14, [1.04, 0.84], "out"],
    [BREATH + 0.42, [0.98, 1.04]],
    [BREATH + 0.62, 1],
  ],
};
const lastWing = sequence(
  [[0, short.up]],
  beat(LATE - 0.05, PUSH, 5.6, short),
  [
    [PUSH + 0.2, [1, 0.8]],
    [IN - 0.36, [1, 0.74]],
  ],
  beat(IN - 0.34, IN, 8, short),
  [
    [IN + 0.12, [1, 0.7], "out"],
    [READY, DECK],
  ],
  [
    [STEP[2] + HOP, DECK],
    [STEP[2] + HOP + 0.09, [1, 0.5], "out"],
    [STEP[2] + HOP + 0.32, DECK],
    [BREATH, DECK],
    [BREATH + 0.13, [1, -0.36], "out"],
    [BREATH + 0.46, DECK],
    [LEAVE + 0.7, DECK],
  ],
  beat(LEAVE + 0.76, LEAVE + 1.72, 6, short),
);

/** A light: it waits on its bank, hops over the backs, and rises with the other one. */
function light(side) {
  const mine = side > 0 ? 0 : ICE;
  const at = (x) => (side > 0 ? x : 2 * X - x);
  const bank = [at(70), 22];
  const spots = [
    [at(BIRDS.a.x + BIRDS.a.aside - 1), BIRDS.a.y - 9.4],
    [at(BIRDS.b.x + BIRDS.b.aside), BIRDS.b.y - 9.4],
    [MIDDLE - side * 6.4, Y - 9.8],
  ];
  const up = arc(
    [RISE + 0.6 + mine, at(66), AWAY],
    [RISE + 1.3 + mine, ...bank],
    6,
  );
  const wish = arc([1.95 + mine, ...bank], [2.25 + mine, ...bank], 3.4);
  const again = arc([2.4 + mine, ...bank], [2.74 + mine, ...bank], 5);
  const over = STEP.map((start, index) =>
    arc(
      [start + mine, ...(index ? spots[index - 1] : bank)],
      [start + mine + HOP, ...spots[index]],
      3.2,
    ),
  );
  const [endX, endY] = spots[2];
  const landed = STEP.map((start) => start + mine + HOP);
  /** It goes down with the back it stands on. */
  const sink = (index) => give(landed[index], spots[index][1]).slice(1);
  const squash = (on) => [
    [on, 1],
    [on + 0.08, [1.2, 0.78], "out"],
    [on + 0.26, [0.94, 1.08]],
    [on + 0.44, 1],
  ];
  const crouch = (off) => [
    [off - 0.2, 1],
    [off - 0.02, [1.14, 0.84]],
    [off + 0.1, [0.9, 1.14], "out"],
  ];
  return {
    x: sequence(up.x, wish.x, again.x, over[0].x, over[1].x, over[2].x, [
      [MEET - 0.25, endX],
      [MEET, MIDDLE - side * 4.4, "sway"],
      [MEET + 0.14, MIDDLE - side * 5, "out"],
      [BREATH, MIDDLE - side * 4.8],
      [BREATH + 0.3, MIDDLE - side * 6.4, "out"],
      [LEAVE, MIDDLE - side * 6.4],
      [LEAVE + 0.7, MIDDLE + side * 4],
      [LEAVE + 1.4, MIDDLE - side * 8],
    ]),
    y: sequence(
      [[0, AWAY]],
      up.y,
      wish.y,
      again.y,
      over[0].y,
      sink(0),
      over[1].y,
      sink(1),
      over[2].y,
      sink(2),
      [
        [MEET, endY],
        [MEET + 0.4, endY - 1.2],
        [BREATH, endY - 1.2],
        [BREATH + 0.16, endY + 2.2, "out"],
        [BREATH + 0.5, endY - 1],
        [LEAVE, endY - 1],
        [LEAVE + 0.7, 8.4],
        [LEAVE + 1.4, 7],
      ],
    ),
    r: sequence(
      [
        [0, 0],
        [1.6, 0],
        [1.75, side * 14, "out"],
        [1.95 + mine, side * 14],
        [3.05, side * 10],
        [3.4, -side * 6],
        [GAP, -side * 6],
        [GAP + 0.2, side * 12, "out"],
        [READY, side * 6],
        [STEP[0] + mine, 0],
      ],
      ...over.map(({ x }, index) => [
        [x[0][0], 0],
        [x[0][0] + HOP, side * 90 * (index + 1) - side * 90 * index, "linear"],
        [x[0][0] + HOP + 0.01, 0, "cut"],
      ]),
      [
        [MEET - 0.22, 0],
        [MEET, side * 16],
        [MEET + 0.14, side * 11, "out"],
        [LEAVE, side * 11],
        [LEAVE + 1.4, side * 360],
      ],
    ),
    s: sequence(
      [[0, 1]],
      squash(RISE + 1.3 + mine),
      squash(2.25 + mine),
      squash(2.74 + mine),
      ...STEP.flatMap((start, index) => [
        crouch(start + mine),
        squash(landed[index]),
      ]),
      [
        [MEET, 1],
        [MEET + 0.09, [0.88, 1.08], "out"],
        [MEET + 0.4, 1.06],
        [BREATH, 1.06],
        [LEAVE, 1],
        [LEAVE + 0.9, 0.72],
        [LEAVE + 1.6, 0.6],
      ],
    ),
  };
}
const spark = (start, x, y, by) => ({
  x: [
    [0, x],
    [start, x],
    [start + 1.3, x + by],
  ],
  y: [
    [0, y],
    [start, y],
    [start + 1.3, y - 7, "out"],
  ],
  s: [
    [0, 0.2],
    [start, 0.2],
    [start + 0.4, 1, "out"],
    [start + 1.3, 0.3],
  ],
  r: [
    [0, 0],
    [start, 0],
    [start + 1.3, 60],
  ],
  o: [
    [0, 0],
    [start, 0],
    [start + 0.2, 1],
    [start + 0.8, 1],
    [start + 1.3, 0],
  ],
});
const bob = (depth, side) => ({
  x: [
    [0, 0],
    [END / 4, side * 5],
    [END / 2, -side * 3],
    [(END * 3) / 4, side * 4],
    [END, -side * 2],
  ],
  y: [
    [0, 14],
    [RISE, 14],
    [RISE + 0.7, 0, "out"],
    [2.6, depth],
    [4.6, 0],
    [6.8, depth],
    [9, 0],
    [11.4, depth],
    [LEAVE + 0.55, 0],
    [LEAVE + 1.55, 14, "sway"],
  ],
});

export default {
  scene: "magpie-bridge",
  seconds: END,
  prefix: "tanabata",
  parts: {
    "bank-left": {},
    "bank-right": {},
    "wave-far": {},
    glow: { pin: [MIDDLE, 13.6] },
    gold: {},
    ice: {},
    ...Object.fromEntries(
      ["a", "e", "b", "d"].flatMap((name) => [
        [name, {}],
        [`${name}-tail`, { in: name, pin: [-5.2, 0.4] }],
        [`${name}-head`, { in: name, pin: [4, -1.6] }],
        [`${name}-wing`, { in: name, pin: [0.6, -1.2] }],
      ]),
    ),
    c: {},
    "c-tail": { in: "c", pin: [-5.2, 0.4] },
    "c-head": { in: "c", pin: [4, -1.6] },
    "c-eye": { in: "c-head", pin: [2.6, -1.8] },
    "c-wing": { in: "c", pin: [0.6, -1.2] },
    "wave-near": {},
    "spark-a": {},
    "spark-b": {},
    "spark-c": {},
  },
  poses: {
    "bank-left": {
      y: [
        [0, 12],
        [RISE, 12],
        [RISE + 0.55, 0, "out"],
        [LEAVE + 0.75, 0],
        [LEAVE + 1.6, 12, "sway"],
      ],
    },
    "bank-right": {
      y: [
        [0, 12],
        [RISE + 0.1, 12],
        [RISE + 0.65, 0, "out"],
        [LEAVE + 1.5, 0],
        [LEAVE + 2.1, 12, "sway"],
      ],
    },
    "wave-far": bob(1.2, 1),
    "wave-near": bob(-1, -1),
    glow: {
      s: [
        [0, 0.3],
        [MEET, 0.3],
        [MEET + 0.7, 1, "out"],
        [MEET + 1.1, 0.92],
        [BREATH, 1.04],
        [BREATH + 0.5, 1.12, "out"],
        [LEAVE + 0.9, 0.6],
      ],
      o: [
        [0, 0],
        [MEET, 0],
        [MEET + 0.5, 1],
        [BREATH + 0.3, 1],
        [LEAVE + 0.8, 0],
      ],
    },
    gold: light(1),
    ice: light(-1),
    ...Object.fromEntries(
      Object.entries(flock).flatMap(([name, { root, wing, head }]) => [
        [name, root],
        [`${name}-wing`, wing],
        [`${name}-head`, head],
      ]),
    ),
    c: last,
    "c-wing": { s: lastWing },
    "c-head": {
      r: [
        [0, 10],
        [LATE, 10],
        [LATE + 0.6, 0],
        [LATE + 1.2, 12],
        [LATE + 1.7, 30, "out"],
        [PUSH, 34],
        [PUSH + 0.35, 6, "out"],
        [IN, 10],
        [IN + 0.15, 0],
        // Is it here? It is here.
        [IN + 0.5, 0],
        [IN + 0.6, -22, "out"],
        [IN + 0.95, -22],
        [IN + 1.05, 0, "out"],
        [STEP[2] + 0.2, 0],
        [STEP[2] + 0.32, -24, "out"],
        [MEET, -24],
        [MEET + 0.12, -32, "out"],
        [BREATH - 0.35, -32],
        ...shake(BREATH - 0.34, BREATH, {
          hz: 11,
          amount: 3,
          around: -32,
          fade: 0,
        }).slice(1, -1),
        [BREATH, -34],
        [BREATH + 0.12, 16, "out"],
        [BREATH + 0.42, 0],
        [LEAVE + 0.2, -26, "out"],
        [LEAVE + 0.5, -26],
        [LEAVE + 0.58, 18, "out"],
        [LEAVE + 0.9, -4],
      ],
    },
    "c-eye": {
      s: [
        [0, 1],
        [IN + 0.72, 1],
        [IN + 0.77, [1.1, 0.15], "in"],
        [IN + 0.82, [1.1, 0.15]],
        [IN + 0.9, 1, "out"],
        [MEET + 0.1, 1],
        [MEET + 0.22, 1.4, "out"],
        [BREATH - 0.05, 1.4],
        [BREATH + 0.05, [1.2, 0.12], "out"],
        [BREATH + 0.36, [1.2, 0.12]],
        [BREATH + 0.48, 1, "out"],
      ],
    },
    "spark-a": spark(MEET + 0.35, 121, 12, -3),
    "spark-b": spark(MEET + 0.75, 151, 9.6, 5),
    "spark-c": spark(MEET + 1.15, 134.6, 8, -2),
  },
  loose: Object.fromEntries(
    ["a", "b", "c", "d", "e"].map((name) => [
      `${name}-tail`,
      { hz: 2.3, damping: 0.36, drag: 0.15, limit: 32, along: 180 },
    ]),
  ),
};
