// An egg grows two feet and runs off without looking. It taps another egg, as people do
// at Easter, and loses: the chick keeps the upper half as a hat.
import { arc, blink, flap, steps, sequence, valueAt } from "../../moves.mjs";

const FLOOR = 33;
const ROLL = 0.4;
const ROCK = 2.7;
const AGAIN = 3.75;
const FOOT = 4.75;
const STAND = 5.55;
const LEFT = 6.2;
const TURN = 7;
const RIGHT = 7.5;
const BUMP = 9.05;
const FALL = 9.42;
const CRACK = 10;
const PEEP = 10.65;
const POP = 11.65;
const LAND = 12.08;
const CHEEP = 12.5;
const SLIP = 13.3;
const OFF = 13.95;
const GONE = 15.45;
const END = 17.1;

const START = 100;
const WALL = 183;
const SEAT = 168;
/** The egg is 17 by 13 px, and its legs lift it by 7 px: over the grass. */
const LEGS = 7;
const half = (turn) =>
  Math.hypot(
    8.5 * Math.cos((turn * Math.PI) / 180),
    6.5 * Math.sin((turn * Math.PI) / 180),
  );

const x = sequence(
  [
    [0, 40],
    [ROLL, 40],
    [1.85, START + 1.8, "throw"],
    [2.15, START - 0.8, "sway"],
    [2.4, START, "sway"],
  ],
  [
    [LEFT, START],
    [TURN, 62, "sway"],
    [RIGHT, 62],
    [RIGHT + 0.24, 65.4, "in"],
    [BUMP, WALL, "linear"],
  ],
  arc([BUMP + 0.05, WALL + 1, FLOOR], [FALL, SEAT, FLOOR], 7).x,
  [
    [OFF, SEAT],
    [OFF + 0.2, SEAT - 4, "in"],
    [GONE - 0.1, 60, "linear"],
    [GONE + 0.12, 45, "linear"],
  ],
);
const turn = sequence(
  [
    [0, -440],
    [ROLL, -440],
    [1.85, 13, "throw"],
    [2.15, -7, "sway"],
    [2.4, 0, "sway"],
    [ROCK, 0],
  ],
  [
    [ROCK + 0.16, 10, "sway"],
    [ROCK + 0.38, -7, "sway"],
    [ROCK + 0.56, 3, "sway"],
    [ROCK + 0.7, 0, "sway"],
    [AGAIN, 0],
  ],
  [
    [AGAIN + 0.13, -13, "sway"],
    [AGAIN + 0.32, 17, "sway"],
    [AGAIN + 0.51, -15, "sway"],
    [AGAIN + 0.68, 9, "sway"],
    [AGAIN + 0.83, -4, "sway"],
    [AGAIN + 0.95, 0, "sway"],
  ],
  // Each foot that comes out tips it to the other side.
  [
    [FOOT, 0],
    [FOOT + 0.1, 9, "out"],
    [FOOT + 0.3, 6, "sway"],
    [FOOT + 0.42, -7, "out"],
    [FOOT + 0.62, -4, "sway"],
    [STAND, 0, "sway"],
  ],
  [
    [STAND + 0.2, 0],
    [STAND + 0.32, -9, "out"],
    [LEFT - 0.1, -9],
    [LEFT + 0.16, -13, "sway"],
    [TURN - 0.16, -11],
    [TURN + 0.02, 12, "out"],
    [TURN + 0.2, 0, "sway"],
  ],
  [
    [TURN + 0.28, 0],
    [TURN + 0.38, 10, "out"],
    [RIGHT, 8],
    [RIGHT + 0.26, 15, "sway"],
    [BUMP, 13],
  ],
  [
    [BUMP + 0.06, 4, "out"],
    [FALL - 0.06, -20, "sway"],
    [FALL + 0.14, 9, "out"],
    [FALL + 0.34, -4, "sway"],
    [FALL + 0.5, 0, "sway"],
  ],
  [
    [CRACK, 0],
    [CRACK + 0.05, 5, "out"],
    [CRACK + 0.16, 0, "sway"],
    [CRACK + 0.21, -5, "out"],
    [CRACK + 0.32, 0, "sway"],
    [CRACK + 0.37, 5, "out"],
    [CRACK + 0.5, 0, "sway"],
  ],
  [
    [POP, 0],
    [LAND, 0],
    [CHEEP + 0.32, 0],
    [CHEEP + 0.42, -9, "out"],
    [SLIP - 0.12, -9],
    [SLIP, 0, "sway"],
    [SLIP + 0.26, 0],
    [OFF - 0.02, 5, "sway"],
    [OFF + 0.2, -12, "sway"],
    [GONE, -12],
  ],
);
/** 0 while the egg sits on the ground, 1 when it stands on its legs. */
const tall = [
  [0, 0],
  [STAND, 0],
  [STAND + 0.1, -0.12, "sway"],
  [STAND + 0.24, 1.14, "out"],
  [STAND + 0.4, 1, "sway"],
  [BUMP + 0.05, 1],
  [FALL, 0, "in"],
  [POP, 0],
  [POP + 0.1, 1, "out"],
];
const bodyY = (at) => {
  const share = valueAt(tall, at);
  return (1 - share) * (LEGS + 8.5 - half(valueAt(turn, at)));
};
/** A trot lets the body dip at every step. */
const bob = (from, to, count) =>
  Array.from({ length: count * 2 }, (_, index) => [
    from + ((index + 1) * (to - from)) / (count * 2),
    index % 2 ? FLOOR : FLOOR - 1,
    index % 2 ? "drop" : "throw",
  ]);

const gait = { stride: 25, ground: 0.38, lift: 2.2, floor: FLOOR, reach: 4 };
const pace = (start, end, more) =>
  steps(x, {
    start,
    end,
    ...gait,
    feet: { left: [-3.6, 0], right: [3.6, 1] },
    ...more,
  });
const runs = [
  pace(LEFT, TURN - 0.02, { stride: 13, ground: 0.5, lift: 1.8, reach: 3 }),
  pace(RIGHT, BUMP),
  pace(OFF, GONE, { ground: 0.36 }),
];

const own = (at, point, ease = "sway", more = {}) => [
  at,
  point,
  ease,
  { on: "chick", ...more },
];
const leg = (name, side, out) => [
  // Folded up in the shell, where nobody sees them.
  own(0, [side * 3.6, -7.3]),
  own(out, [side * 3.6, -7.3]),
  // Out it comes, and feels for the ground.
  own(out + 0.15, [side * 10.6, -9.6], "sway"),
  own(out + 0.27, [side * 10, -6.2], "sway"),
  own(out + 0.4, [side * 10.6, -8.6], "sway"),
  own(STAND - 0.08, [side * 10, -7], "sway"),
  own(STAND + 0.02, [side * 7, -0.6], "sway"),
  [STAND + 0.22, [START + side * 3.6, FLOOR], "sway"],
  ...runs[0][name],
  ...runs[1][name],
  own(BUMP + 0.12, [side * 6, -2.4], "out"),
  own(FALL, [side * 9.4, -7.6], "sway"),
  own(FALL + 0.12, [side * 9.8, -4.6], "out"),
  own(FALL + 0.28, [side * 9.6, -6.6], "sway"),
  own(FALL + 0.44, [side * 9.8, -5.6], "sway"),
  own(POP - 0.12, [side * 9.8, -5.6]),
  own(POP + 0.1, [side * 3.4, 1.2], "sway"),
  own(LAND - 0.14, [side * 4, -1.2]),
  [LAND, [SEAT + side * 3.6, FLOOR], "sway"],
  ...runs[2][name],
  own(GONE + 0.1, [side * 3, -1]),
];

/** The teeth run through the shell in three jerks. */
const crackWay = [
  [0, [0, 1]],
  [CRACK, [0, 1]],
  [CRACK + 0.05, [0.36, 1], "out"],
  [CRACK + 0.16, [0.36, 1]],
  [CRACK + 0.21, [0.7, 1], "out"],
  [CRACK + 0.32, [0.7, 1]],
  [CRACK + 0.37, [1, 1], "out"],
];
const hop = arc([POP + 0.06, 0, FLOOR], [LAND, 0, FLOOR], 3.4);

export default {
  scene: "chick-hatches",
  seconds: END,
  prefix: "easter",
  floor: FLOOR,
  parts: {
    rival: { pin: [198, FLOOR + 0.6] },
    chick: {}, // pinned between its feet
    body: { in: "chick", pin: [0, -LEGS - 8.5] },
    ball: { in: "body", pin: [0, 2.4] },
    "wing-left": { in: "ball", pin: [-4.9, -0.2] },
    "wing-right": { in: "ball", pin: [4.9, -0.2] },
    eyes: { in: "ball", pin: [0, -1.6] },
    beak: { in: "ball", pin: [0, 0.1] },
    jaw: { in: "beak", pin: [0, 0.6] },
    low: { in: "body", pin: [0, 1.4] },
    hat: { in: "body", pin: [0, 1.4] },
    whole: { in: "body", pin: [0, 1.4] },
    crack: { in: "whole", pin: [-6.4, 0] },
  },
  poses: {
    rival: {
      y: [
        [0, 22],
        [0.05, 22],
        [0.6, 0, "out"],
        [GONE - 0.2, 0],
        [GONE - 0.05, -1.4, "sway"],
        [GONE + 0.42, 24, "in"],
      ],
      r: [
        [0, -8],
        [BUMP + 0.03, -8],
        [BUMP + 0.14, 15, "out"],
        [BUMP + 0.42, -17, "sway"],
        [BUMP + 0.72, 3, "sway"],
        [BUMP + 1, -12, "sway"],
        [BUMP + 1.26, -5, "sway"],
        [BUMP + 1.5, -9, "sway"],
        [BUMP + 1.7, -8, "sway"],
      ],
    },
    chick: {
      x,
      y: sequence(
        [
          [0, FLOOR],
          [AGAIN + 0.5, FLOOR],
          [LEFT, FLOOR],
        ],
        bob(LEFT + 0.06, TURN - 0.02, 3),
        [[RIGHT, FLOOR]],
        bob(RIGHT + 0.1, BUMP, 6),
        arc([BUMP + 0.05, WALL + 1, FLOOR], [FALL, SEAT, FLOOR], 7).y,
        hop.y,
        [
          [LAND + 0.01, FLOOR],
          [CHEEP, FLOOR],
          [CHEEP + 0.08, FLOOR - 1.2, "throw"],
          [CHEEP + 0.16, FLOOR, "drop"],
          [CHEEP + 0.24, FLOOR - 1.2, "throw"],
          [CHEEP + 0.32, FLOOR, "drop"],
          [OFF, FLOOR],
        ],
        bob(OFF + 0.06, GONE, 6),
        [[GONE + 0.3, 66, "in"]],
      ),
      s: [
        [0, 1],
        [STAND - 0.1, 1],
        [STAND + 0.08, [1.08, 0.9], "sway"],
        [STAND + 0.24, [0.95, 1.07], "out"],
        [STAND + 0.4, 1, "sway"],
        [TURN - 0.1, 1],
        [TURN + 0.02, [1.06, 0.93], "out"],
        [TURN + 0.2, 1, "sway"],
        [BUMP, 1],
        [BUMP + 0.05, [0.76, 1.13], "out"],
        [BUMP + 0.17, 1, "sway"],
        [FALL, [0.97, 1.03]],
        [FALL + 0.07, [1.14, 0.84], "out"],
        [FALL + 0.24, [0.97, 1.03], "sway"],
        [FALL + 0.4, 1, "sway"],
        [POP - 0.2, 1],
        [POP, [1.12, 0.86], "sway"],
        [POP + 0.1, [0.92, 1.1], "out"],
        [LAND, 1],
        [LAND + 0.07, [1.13, 0.85], "out"],
        [LAND + 0.24, [0.97, 1.03], "sway"],
        [LAND + 0.4, 1, "sway"],
      ],
    },
    body: { y: bodyY, r: turn },
    ball: {
      y: [
        [0, 0],
        [PEEP - 0.02, 0],
        [PEEP + 0.14, -1.5, "out"],
        [POP - 0.2, -1.5],
        [POP, 0, "sway"],
      ],
    },
    eyes: {
      x: [
        [0, 0],
        [PEEP + 0.26, 0],
        [PEEP + 0.32, -1.3, "out"],
        [PEEP + 0.5, -1.3],
        [PEEP + 0.56, 1.3, "out"],
        [PEEP + 0.74, 1.3],
        [PEEP + 0.8, 0, "out"],
      ],
      s: [
        [0, 1],
        ...blink(PEEP + 0.16),
        ...blink(PEEP + 0.82),
        ...blink(CHEEP + 0.5),
      ],
    },
    beak: {
      s: [
        [0, 0.9],
        [CHEEP - 0.02, 1],
        [CHEEP + 0.05, 1.18, "out"],
        [CHEEP + 0.13, 1, "sway"],
        [CHEEP + 0.16, 1],
        [CHEEP + 0.21, 1.18, "out"],
        [CHEEP + 0.32, 1, "sway"],
      ],
    },
    jaw: {
      s: [
        [0, [1, 0.3]],
        [CHEEP - 0.02, [1, 0.3]],
        [CHEEP + 0.04, [1, 1.1], "out"],
        [CHEEP + 0.12, [1, 0.3], "sway"],
        [CHEEP + 0.17, [1, 0.3]],
        [CHEEP + 0.23, [1, 1.1], "out"],
        [CHEEP + 0.34, [1, 0.3], "sway"],
        [SLIP + 0.2, [1, 0.3]],
        [SLIP + 0.28, [1, 0.9], "out"],
        [OFF + 0.2, [1, 0.9]],
      ],
    },
    "wing-left": {
      r: wings(-1),
      o: [
        [0, 0],
        [POP + 0.05, 1, "cut"],
      ],
    },
    "wing-right": {
      r: wings(1),
      o: [
        [0, 0],
        [POP + 0.05, 1, "cut"],
      ],
    },
    low: {
      o: [
        [0, 0],
        [PEEP - 0.03, 1, "cut"],
        [LAND + 0.2, 0, "cut"],
      ],
      y: [
        [0, 0],
        [POP + 0.06, 0],
        [POP + 0.4, 22, "drop"],
      ],
      r: [
        [0, 0],
        [POP + 0.06, 0],
        [POP + 0.4, -16, "linear"],
      ],
    },
    hat: {
      o: [
        [0, 0],
        [PEEP - 0.03, 1, "cut"],
      ],
      y: [
        [0, 0],
        [PEEP - 0.02, 0],
        [PEEP + 0.14, -4.8, "out"],
        [PEEP + 0.24, -4.2, "sway"],
        [POP - 0.2, -4.2],
        [POP, -1.6, "sway"],
        [POP + 0.2, -3.4, "out"],
        [LAND, -3.2],
        [LAND + 0.1, -2, "out"],
        [LAND + 0.3, -2.8, "sway"],
        [SLIP - 0.02, -2.8],
        [SLIP + 0.16, 1.5, "drop"],
        [SLIP + 0.24, 0.7, "sway"],
        [SLIP + 0.32, 1.3, "sway"],
      ],
      r: [
        [0, 0],
        [PEEP + 0.14, 0],
        [LAND, 0],
        [LAND + 0.3, 8, "sway"],
        [SLIP - 0.02, 8],
        [SLIP + 0.16, -5, "drop"],
        [SLIP + 0.3, -3, "sway"],
      ],
    },
    whole: {
      o: [
        [0, 1],
        [PEEP - 0.03, 0, "cut"],
      ],
    },
    crack: { s: crackWay },
  },
  legs: {
    "leg-left": {
      in: "chick",
      hip: [-3.2, -8.1],
      bones: [4.8, 4.8],
      bend: 1,
      foot: leg("left", -1, FOOT),
    },
    "leg-right": {
      in: "chick",
      hip: [3.2, -8.1],
      bones: [4.8, 4.8],
      bend: -1,
      foot: leg("right", 1, FOOT + 0.32),
    },
  },
  loose: { hat: { hz: 2.5, damping: 0.22, drag: 0.32, along: -90, limit: 22 } },
};

/** They wait inside, flick out when the shell is gone, and row the air on the run. */
function wings(side) {
  const beats = (from, to, count, up, down) =>
    flap(from, to, { beats: count, up: side * up, down: side * down });
  return sequence(
    [
      [0, 0],
      [POP + 0.08, 0],
    ],
    [[POP + 0.16, side * -58, "out"]],
    beats(POP + 0.22, LAND + 0.3, 5, -58, 10),
    [
      [CHEEP - 0.02, 0, "sway"],
      [CHEEP + 0.06, side * -34, "out"],
      [CHEEP + 0.16, 0, "sway"],
      [CHEEP + 0.24, side * -34, "out"],
      [CHEEP + 0.36, 0, "sway"],
    ],
    [
      [SLIP + 0.18, 0],
      [SLIP + 0.26, side * -50, "out"],
      [OFF, side * -44, "sway"],
    ],
    beats(OFF + 0.05, GONE + 0.1, 10, -66, -22),
  );
}
