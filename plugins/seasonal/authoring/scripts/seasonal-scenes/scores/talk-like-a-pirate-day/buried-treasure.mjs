// A shovel finds the cross in the sand and digs. A chest comes up, opens and shines, and
// what looks out of it is no gold: it is a small shovel.
import { arc, bits, hops, shake, sequence } from "../../moves.mjs";

const END = 14;
const SAND = 29.6;
/** Where the cross stands and the chest comes up. */
const SPOT = 154;

const ENTER = 0.8;
const LOOK = 2.85;
const DIG = [3.85, 4.67, 5.49];
const CLONK = DIG[2] + 0.42;
const BURST = 6.84;
const RATTLE = 7.54;
const OPEN = 8.29;
const PEEK = 9.04;
const OUT = 10.04;
const MEET = 10.79;
const GO = 11.39;
const SHUT = 12.14;
const CLOSE = 12.9;
/** The set stands up like the page of a pop-up book and lies down like one, or the palm
 * would sink through the edge when the sand is long gone. */
const page = [
  [0, 0],
  [0.12, 0],
  [0.56, 1.08, "out"],
  [0.8, 0.97],
  [1.02, 1],
  [CLOSE, 1],
  [CLOSE + 0.12, 1.05],
  [CLOSE + 0.42, 0, "in"],
];
const EDGE = 34;

const BESIDE = 137;
const BACK = 122;

// The big shovel stands on its blade.
const jump = arc([ENTER, 50, 64], [ENTER + 0.55, 72, SAND], 5);
const come = hops(ENTER + 0.55, LOOK - 0.1, {
  from: 72,
  to: BESIDE,
  count: 3,
  height: 3.4,
  y: SAND,
  tilt: 9,
  squash: 0.08,
});
const startled = arc(
  [BURST + 0.06, BESIDE, SAND],
  [BURST + 0.44, BACK, SAND],
  3.8,
);
const go = hops(GO, GO + 1.15, {
  from: BACK,
  to: 74,
  count: 2,
  height: 3.4,
  y: SAND,
  tilt: 10,
  squash: 0.08,
});
const leave = arc([GO + 1.22, 74, SAND], [GO + 1.72, 52, 66], 5);

/** One stroke: back and up, into the sand, a pause on the ground, and out with a load. */
const stroke = (at, deep) => ({
  x: [
    [at, BESIDE],
    [at + 0.26, BESIDE - 3],
    [at + 0.4, BESIDE + 8, "in"],
    [at + 0.56, BESIDE + 8],
    [at + 0.78, BESIDE + 1, "out"],
  ],
  y: [
    [at, SAND],
    [at + 0.26, SAND - 3.4],
    [at + 0.4, SAND + deep, "in"],
    [at + 0.56, SAND + deep],
    [at + 0.78, SAND - 2.4, "out"],
  ],
  r: [
    [at, 0],
    [at + 0.26, -20],
    [at + 0.4, 17, "in"],
    [at + 0.56, 20],
    [at + 0.78, -30, "out"],
  ],
});
const [first, second, third] = [
  stroke(DIG[0], 4.6),
  stroke(DIG[1], 5.4),
  stroke(DIG[2], 5),
];
const shovel = {
  x: sequence(
    [[0, 50]],
    jump.x,
    come.x,
    first.x,
    second.x,
    third.x.slice(0, 3),
    [
      [CLONK + 0.14, BESIDE + 3, "out"],
      [CLONK + 0.5, BESIDE],
    ],
    startled.x,
    go.x,
    leave.x,
  ),
  y: sequence(
    [[0, 64]],
    jump.y,
    come.y,
    first.y,
    second.y,
    third.y.slice(0, 3),
    [
      [CLONK + 0.14, SAND - 4.6, "throw"],
      [CLONK + 0.32, SAND, "drop"],
    ],
    startled.y,
    // One jump for joy.
    arc([MEET + 0.28, 0, SAND], [MEET + 0.56, 0, SAND], 3.6).y,
    go.y,
    leave.y,
  ),
  r: sequence(
    [
      [0, -20],
      [ENTER, -20],
      [ENTER + 0.55, 8],
    ],
    come.r,
    // It bends over the cross and makes sure.
    [
      [LOOK + 0.12, 0],
      [LOOK + 0.34, 17, "out"],
      [LOOK + 0.8, 17],
      [DIG[0] - 0.05, 0],
    ],
    first.r,
    second.r,
    third.r.slice(0, 3),
    [[CLONK + 0.12, -9, "out"]],
    shake(CLONK + 0.14, CLONK + 0.86, {
      hz: 11,
      amount: 8,
      around: 0,
      fade: 1,
    }),
    [
      [BURST + 0.04, 0],
      [BURST + 0.2, -22, "out"],
      [BURST + 0.44, -13],
      [BURST + 0.7, -9],
    ],
    [
      [RATTLE + 0.1, -9],
      [RATTLE + 0.26, -14, "out"],
      [OPEN - 0.24, -14],
      [OPEN - 0.04, -4],
    ],
    [
      [OPEN + 0.02, -4],
      [OPEN + 0.18, -17, "out"],
      [OPEN + 0.62, -11],
      [PEEK + 0.22, -11],
      [PEEK + 0.42, 12, "out"],
      [OUT - 0.1, 12],
      [OUT + 0.12, -8, "out"],
      [OUT + 0.5, 0],
      [MEET - 0.24, 0],
      [MEET - 0.04, 15, "out"],
      [MEET + 0.22, 15],
      [MEET + 0.42, 0],
    ],
    go.r,
    [
      [GO + 1.22, 0],
      [GO + 1.72, -26],
    ],
  ),
  s: sequence(
    [[0, 1]],
    come.s,
    [
      [CLONK - 0.02, 1],
      [CLONK + 0.05, [1.08, 0.9], "out"],
      [CLONK + 0.2, 1],
    ],
    [
      [OPEN, 1],
      [OPEN + 0.12, [0.94, 1.05], "out"],
      [OPEN + 0.5, 1],
    ],
    go.s,
  ),
};

// The small one does everything twice as often.
// It is put into the chest when nobody can see it, behind the board that has just landed.
const peeks = [
  [0, 40],
  [BURST + 0.6, 40],
  [BURST + 0.62, 9, "cut"],
  [PEEK, 9],
  [PEEK + 0.16, -2, "out"],
  [PEEK + 0.66, -2],
  [PEEK + 0.76, 9, "out"],
  [OUT - 0.22, 9],
  [OUT - 0.1, 2.4, "out"],
];
const NEXT = 138;
const hopOut = arc([OUT, SPOT, SAND], [OUT + 0.44, NEXT, SAND], 11);
const joy = [
  arc([MEET + 0.2, 0, SAND], [MEET + 0.38, 0, SAND], 3.4),
  arc([MEET + 0.42, 0, SAND], [MEET + 0.58, 0, SAND], 2.6),
];
const follow = hops(GO + 0.1, GO + 1.4, {
  from: NEXT,
  to: 78,
  count: 5,
  height: 4,
  y: SAND,
  tilt: 12,
  squash: 0.14,
});
const dive = arc([GO + 1.46, 78, SAND], [GO + 1.9, 56, 62], 5);
const small = {
  x: sequence([[0, SPOT]], hopOut.x, follow.x, dive.x),
  y: sequence(
    peeks.map(([at, y, ...ease]) => [at, SAND + y, ...ease]),
    [[OUT, SAND + 4.4]],
    [[OUT + 0.02, SAND + 4.2], ...hopOut.y.slice(1)],
    joy[0].y,
    joy[1].y,
    follow.y,
    dive.y,
  ),
  r: sequence(
    [
      [0, 0],
      [PEEK + 0.18, 0],
      [PEEK + 0.28, -15, "out"],
      [PEEK + 0.64, -15],
      [PEEK + 0.74, 0],
    ],
    [
      [OUT, 0],
      [OUT + 0.44, -26, "sway"],
      [OUT + 0.6, 0, "out"],
    ],
    [
      [MEET - 0.34, 0],
      [MEET - 0.16, -16, "out"],
      [MEET + 0.14, -16],
      [MEET + 0.24, 0],
    ],
    follow.r,
    [
      [GO + 1.52, 0],
      [GO + 1.9, -40],
    ],
  ),
  s: sequence(
    [
      [0, 1],
      [OUT + 0.42, 1],
      [OUT + 0.5, [1.18, 0.82], "out"],
      [OUT + 0.66, [0.94, 1.06]],
      [OUT + 0.8, 1],
    ],
    follow.s,
  ),
};

const box = {
  y: sequence(
    [
      [0, 26],
      [BURST - 0.02, 26],
    ],
    arc([BURST, 0, 20], [BURST + 0.46, 0, 0], 4).y,
  ),
  r: sequence(
    [
      [0, 0],
      [BURST, -7],
      [BURST + 0.3, 6],
      [BURST + 0.5, 0, "out"],
    ],
    shake(RATTLE, RATTLE + 0.56, { hz: 8, amount: 3.4, grow: 0.3, fade: 0.3 }),
    [
      [OPEN - 0.02, 0],
      [OPEN + 0.08, -3, "out"],
      [OPEN + 0.3, 0],
    ],
  ),
  s: [
    [0, 1],
    [BURST + 0.44, 1],
    [BURST + 0.52, [1.12, 0.86], "out"],
    [BURST + 0.72, [0.97, 1.04]],
    [BURST + 0.9, 1],
    [SHUT + 0.2, 1],
    [SHUT + 0.26, [1.05, 0.93], "out"],
    [SHUT + 0.46, 1],
  ],
};

const sand = (list) => bits(list, { from: 30, under: 40 });
const thrown = (index, across, height, far) =>
  sand([
    ...DIG.slice(0, 2).map((at, round) => [
      at + 0.6 + index * 0.02,
      143 + across,
      height + round * 2,
      143 - far,
      at + 1.08 + index * 0.03,
    ]),
    [
      CLONK + 0.02,
      146 + across,
      height * 0.4,
      146 + (index % 2 ? 9 : -11),
      CLONK + 0.42,
    ],
    [
      BURST + 0.02 + index * 0.012,
      SPOT + across * 2.4,
      height + 5,
      SPOT + (index % 2 ? 1 : -1) * (14 + far * 0.4),
      BURST + 0.75,
    ],
  ]);
const spark = (at, lift) => ({
  y: [
    [0, 6],
    [at, 6],
    [at + 1.5, -lift, "out"],
  ],
  s: [
    [0, 0],
    [at, 0],
    [at + 0.3, 1, "out"],
    [at + 0.9, 0.8],
    [at + 1.5, 0],
  ],
  r: [
    [0, 0],
    [at, 0],
    [at + 1.5, 80, "linear"],
  ],
});

export default {
  scene: "treasure",
  seconds: END,
  prefix: "pirate",
  floor: SAND,
  parts: {
    set: {},
    bank: { in: "set" },
    crown: { in: "bank", pin: [207, 12.6] },
    heap: { in: "set", pin: [115, 31] },
    cross: { in: "set", pin: [SPOT, 30] },
    shovel: { in: "set" },
    bow: { in: "shovel", pin: [0, -15.5] },
    "box-back": { in: "set", pin: [SPOT, 31] },
    gleam: { in: "box-back", pin: [0, -8] },
    "spark-a": { in: "box-back", pin: [-6, -9] },
    "spark-b": { in: "box-back", pin: [5, -9] },
    "spark-c": { in: "box-back", pin: [0, -10] },
    small: { in: "set" },
    ribbon: { in: "small", pin: [0, -8.4] },
    box: { in: "set", pin: [SPOT, 31] },
    lid: { in: "box", pin: [10.6, -8.4] },
    lip: { in: "set" },
    ...Object.fromEntries(
      [..."abcdef"].map((name) => [`sand-${name}`, { in: "set" }]),
    ),
  },
  poses: {
    set: {
      y: page.map(([at, up, ease]) => [at, EDGE * (1 - up), ease]),
      s: page.map(([at, up, ease]) => [at, [1, up], ease]),
    },
    crown: {
      r: sequence(
        [
          [0, 0],
          [1.2, 0],
          [2.6, 4],
          [4.4, -3],
          [6.2, 3],
          [BURST, 0],
        ],
        shake(BURST + 0.02, BURST + 1.5, { hz: 2.6, amount: 11, fade: 1 }),
        [
          [10, 3],
          [11.8, -3],
          [CLOSE, 0],
        ],
      ),
    },
    heap: {
      s: [
        [0, 0],
        [DIG[0] + 0.9, 0],
        [DIG[0] + 1.2, [0.7, 0.55], "out"],
        [DIG[1] + 0.9, [0.7, 0.55]],
        [DIG[1] + 1.2, 1, "out"],
      ],
    },
    cross: {
      y: sequence(
        [
          [0, 20],
          [0.6, 20],
          [1.0, -1.2, "out"],
          [1.25, 0],
          [DIG[0] + 0.38, 0],
        ],
        arc([DIG[0] + 0.4, 0, 0], [DIG[0] + 1.0, 0, 26], 9).y,
      ),
      x: [
        [0, 0],
        [DIG[0] + 0.4, 0],
        [DIG[0] + 1.0, 17, "linear"],
      ],
      r: [
        [0, -8],
        [0.6, -8],
        [1.0, 5, "out"],
        [1.3, 0],
        [DIG[0] + 0.38, 0],
        [DIG[0] + 1.0, 230, "linear"],
      ],
    },
    shovel,
    small,
    "box-back": box,
    box,
    lid: {
      r: sequence(
        [[0, 0]],
        shake(RATTLE + 0.02, RATTLE + 0.56, {
          hz: 8,
          amount: 5,
          around: 4,
          grow: 0.3,
          fade: 0.2,
        }),
        [
          [RATTLE + 0.6, 0],
          [OPEN - 0.06, 0],
          [OPEN + 0.22, 46, "spring"],
          [OPEN + 0.6, 42],
          [SHUT, 42],
          [SHUT + 0.22, 0, "drop"],
          [SHUT + 0.3, 6, "throw"],
          [SHUT + 0.38, 0, "drop"],
        ],
      ),
    },
    gleam: {
      s: [
        [0, [0.4, 0]],
        [OPEN - 0.02, [0.4, 0]],
        [OPEN + 0.26, [1.06, 1.1], "out"],
        [OPEN + 0.6, 1],
        [OPEN + 1.7, [1.05, 0.93]],
        [OPEN + 2.8, 1],
        [SHUT, [1.04, 0.95]],
        [SHUT + 0.2, [0.5, 0], "in"],
      ],
      o: [
        [0, 0],
        [OPEN - 0.02, 0],
        [OPEN + 0.12, 1, "out"],
        [SHUT + 0.04, 1],
        [SHUT + 0.2, 0, "in"],
      ],
      r: [
        [0, 0],
        [OPEN, -3],
        [OPEN + 1.4, 3],
        [OPEN + 2.8, -3],
        [SHUT + 0.2, 2],
      ],
    },
    "spark-a": spark(OPEN + 0.12, 13),
    "spark-b": spark(OPEN + 0.34, 9),
    "spark-c": spark(OPEN + 1.9, 12),
    "sand-a": thrown(0, 0, 13, 26),
    "sand-b": thrown(1, 2, 10, 19),
    "sand-c": thrown(2, -2, 15, 33),
    "sand-d": thrown(3, 1, 8, 14),
    "sand-e": thrown(4, -1, 11.5, 29),
    "sand-f": thrown(5, 3, 6.5, 10),
  },
  loose: {
    bow: { hz: 2.4, damping: 0.28, drag: 0.24, hangs: true, along: 90 },
    ribbon: { hz: 3, damping: 0.28, drag: 0.26, hangs: true, along: 90 },
  },
};
