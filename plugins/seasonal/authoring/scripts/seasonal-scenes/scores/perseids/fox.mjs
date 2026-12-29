// A fox looks through the telescope, and the finest meteor of the night passes behind its
// back. It turns too late and gives up. Then a small star comes to it.
import { assemble } from "../../puppet.mjs";
import {
  arc,
  blink,
  cards,
  over,
  shake,
  steps,
  sequence,
} from "../../moves.mjs";

const END = 14;
const FLOOR = 31.4;
/** How high the middle of the body is while it stands. */
const TALL = 9.4;

const PEEK = 0.5;
const UP = 1.5;
const LAND = UP + 0.5;
const WALK = 2.4;
const BOW = 3.6;
const METEOR = 4.9;
const PASSED = METEOR + 1.2;
const TURN = PASSED + 0.12;
const SIT = 7.5;
const FALL = 8.2;
const TOUCH = 9.65;
const CROSS = 10.15;
const PROUD = 11.4;
const LEAVE = 12.05;
const TOP = LEAVE + 0.3;

const COME = 104;
const START = 98;
/** Where it stands with its eye at the telescope, and after it has turned round. */
const AT = 64.6;
const BACK = 70;

/** It looks to the left until it turns round. */
const x = sequence(
  [
    [0, COME],
    [UP, COME],
    [LAND, START, "linear"],
    [WALK, START],
    [BOW, AT, "sway"],
    [TURN, AT],
  ],
  [
    [TURN + 0.2, BACK, "linear"],
    [LEAVE, BACK],
  ],
  [[LEAVE + 0.72, BACK + 27, "linear"]],
);
const feet = steps(x, {
  start: WALK,
  end: BOW,
  stride: 12,
  ground: 0.68,
  lift: 2.6,
  floor: FLOOR,
  feet: {
    "hind-near": [8, 0],
    "fore-near": [-5, 0.33],
    "hind-far": [4.2, 0.66],
    "fore-far": [-8.6, 1],
  },
});
const air = (at, point, ease = "sway") => [at, point, ease, { on: "fox" }];

/** Offsets of the standing feet from the middle of the fox, seen to the right. */
const STAND = {
  "hind-near": -8,
  "fore-near": 5,
  "hind-far": -4.2,
  "fore-far": 8.6,
};
const foot = (name) => {
  const hind = name.startsWith("hind");
  const near = name.endsWith("near");
  const own = STAND[name];
  const behind = near ? 0 : 0.05;
  const ground = (at, px, ...rest) => [at, [px, FLOOR], ...rest];
  const sat = BACK + (hind ? own + 6.6 : own + 0.6);
  return [
    air(0, [own * 0.8, -1.4]),
    air(UP + 0.1, [own - 5, 3]),
    air(UP + 0.32, [own + (hind ? 2 : 3), -1.6]),
    [LAND - (hind ? 0 : 0.05), feet[name][0][1], "sway"],
    ...feet[name].slice(1),
    // The elbows go down and the forefeet reach out under the telescope.
    ...(hind
      ? []
      : [
          ground(BOW + 0.14 + behind, feet[name].at(-1)[1][0]),
          ground(BOW + 0.32 + behind, AT - own - 2.6, "sway", { lift: 1.2 }),
        ]),
    ground(TURN - 0.02, hind ? feet[name].at(-1)[1][0] : AT - own - 2.6),
    air(TURN + 0.1, [own * 0.7, -1.8], "out"),
    ground(TURN + 0.22, BACK + own, "in"),
    ground(SIT + behind, BACK + own),
    ground(SIT + 0.3 + behind, sat, "sway", { lift: hind ? 1 : 0.6 }),
    ground(PROUD + 0.04 + behind, sat),
    ground(PROUD + 0.3 + behind, BACK + own, "sway", { lift: 1.4 }),
    ground(LEAVE - 0.02 + behind / 2, BACK + own),
    air(LEAVE + 0.12, [own - 6, 1.6], "out"),
    air(LEAVE + 0.34, [own + (hind ? 2.4 : 3), -1]),
    air(LEAVE + 0.6, [own + (hind ? -2 : 5), -1]),
    air(LEAVE + 0.76, [own * 0.5, -5.4]),
  ];
};

const leap = arc([UP, 0, FLOOR + 6], [LAND, 0, FLOOR], 5).y;
const away = arc([LEAVE, 0, FLOOR], [LEAVE + 0.72, 0, FLOOR + 34], 6.4).y;

const parts = {
  meteor: {},
  "glint-a": { pin: [168, 9.6] },
  "glint-b": { pin: [196, 15.4] },
  "glint-c": { pin: [216, 18.6] },
  star: {},
  fox: {},
  body: { in: "fox", pin: [0, -TALL] },
  tail: { in: "body", pin: [-9, -0.6] },
  brush: { in: "tail", pin: [-8.4, 0] },
  head: { in: "body", pin: [8.2, -3.6] },
  side: { in: "head" },
  "ear-near": { in: "side", pin: [1.2, -5.2] },
  "ear-far": { in: "side", pin: [4, -5.2] },
  eye: { in: "side", pin: [6.3, -2.6] },
  front: { in: "head", pin: [3.4, 0.4] },
  "ear-left": { in: "front", pin: [-4.6, -4.6] },
  "ear-right": { in: "front", pin: [4.6, -4.6] },
  "eye-left": { in: "front", pin: [-3.1, -1.4] },
  "eye-right": { in: "front", pin: [3.1, -1.4] },
  "nose-star": { in: "head" },
};

const poses = {
  fox: {
    x,
    y: sequence(
      [
        [0, 64],
        [PEEK, 64],
        [PEEK + 0.24, 48.4, "out"],
        [UP - 0.18, 48.4],
        [UP - 0.03, 52, "sway"],
      ],
      [[UP, 46]],
      leap.slice(1),
      [
        [TURN, FLOOR],
        [TURN + 0.1, FLOOR - 2.6, "throw"],
        [TURN + 0.2, FLOOR, "drop"],
      ],
      away,
    ),
    // One leap out of the grass, one card that turns over.
    s: over([
      [0, [-1, 1]],
      [TURN, [-1, 1]],
      [TURN + 0.18, [1, 1], "sway"],
    ]),
  },
  body: {
    y: sequence(
      [
        [0, 0],
        [LAND, 0],
        [LAND + 0.09, 2.6, "out"],
        [LAND + 0.3, -0.4, "sway"],
        [WALK, 0],
        [WALK + 0.24, 1],
        [BOW - 0.05, 1],
      ],
      [
        [BOW + 0.4, 2.7, "sway"],
        [METEOR + 1.0, 2.7],
        [TURN - 0.02, 0.4, "out"],
        [TURN + 0.2, 0],
      ],
      [
        [TURN + 0.28, 1.8, "out"],
        [TURN + 0.5, 0, "sway"],
        [SIT, 0],
        [SIT + 0.4, 3, "sway"],
        [SIT + 0.55, 2.6],
      ],
      [
        [PROUD, 2.6],
        [PROUD + 0.32, 0, "sway"],
        [LEAVE - 0.28, 0],
        [LEAVE - 0.05, 3, "sway"],
        [LEAVE + 0.1, 0, "out"],
      ],
    ),
    r: sequence(
      [
        [0, -14],
        [UP, -14],
        [UP + 0.14, -22, "out"],
        [LAND - 0.06, 14, "sway"],
        [LAND + 0.12, -3, "out"],
        [LAND + 0.32, 0],
      ],
      [
        [BOW, 0],
        [BOW + 0.4, 24, "sway"],
        [METEOR + 1.0, 24],
        [TURN - 0.02, 4, "out"],
        [TURN + 0.2, 0],
      ],
      [
        [SIT, 0],
        [SIT + 0.42, -30, "sway"],
        [PROUD, -30],
        [PROUD + 0.32, 0, "sway"],
      ],
      [
        [LEAVE - 0.28, 0],
        [LEAVE - 0.05, 7],
        [LEAVE + 0.12, -24, "out"],
        [LEAVE + 0.4, 8],
        [LEAVE + 0.72, 58, "sway"],
      ],
    ),
  },
  head: {
    y: [
      [0, 0],
      [BOW, 0],
      [BOW + 0.4, 2.8, "sway"],
      [METEOR + 1, 2.8],
      [TURN, 0, "out"],
      [SIT, 0],
      [SIT + 0.5, 1.4],
      [TOUCH - 0.5, 1.4],
      [TOUCH - 0.2, -0.4, "sway"],
      [TOUCH, -0.4],
      [TOUCH + 0.09, 1.9, "out"],
      [TOUCH + 0.32, 0, "sway"],
    ],
    r: sequence(
      // It comes out of the grass, sees the thing, and nods towards it.
      [
        [0, 10],
        [PEEK + 0.5, 10],
        [PEEK + 0.6, -10, "out"],
        [UP - 0.18, -10],
        [UP, 12],
        [UP + 0.16, 18],
        [LAND, -8, "sway"],
        [LAND + 0.12, 14, "out"],
        [LAND + 0.34, 0],
      ],
      [
        [WALK, 0],
        [WALK + 0.24, 7],
        [BOW - 0.1, 7],
        [BOW + 0.4, -30, "sway"],
      ],
      // It moves its eye a little: something has come into the picture. It has not.
      [
        [BOW + 0.75, -30],
        [BOW + 0.85, -26, "out"],
        [METEOR + 0.98, -26],
      ],
      [
        [METEOR + 1.06, 6, "out"],
        [TURN, 0],
        [TURN + 0.2, -16, "out"],
        [TURN + 0.52, -16],
        [TURN + 0.62, 2, "out"],
        [TURN + 0.98, 2],
        [TURN + 1.08, -20, "out"],
        [SIT - 0.1, -20],
      ],
      // It lets its head hang, until something moves above it.
      [
        [SIT + 0.42, 44, "sway"],
        [FALL + 0.55, 46],
        [FALL + 0.66, 10, "out"],
        [FALL + 1.02, 10],
        [TOUCH - 0.1, 17, "sway"],
      ],
      [
        [TOUCH, 17],
        [TOUCH + 0.09, 25, "out"],
        [TOUCH + 0.32, 18, "sway"],
        [PROUD, 18],
        [PROUD + 0.32, -13, "sway"],
      ],
      [
        [LEAVE - 0.05, -18],
        [LEAVE + 0.12, 10],
        [TOP, 6],
        [LEAVE + 0.72, -10],
      ],
    ),
  },
  ...cards([
    [CROSS, "front"],
    [PROUD - 0.12, "side"],
  ]),
};

const nose = {
  x: sequence(
    [[0, 13]],
    [
      [CROSS, 13],
      [CROSS + 0.09, 3.4, "linear"],
      [PROUD - 0.12, 3.4],
      [PROUD - 0.03, 13, "linear"],
    ],
  ),
  y: sequence(
    [[0, -3.4]],
    [
      [CROSS, -3.4],
      [CROSS + 0.09, 4.7, "linear"],
      [PROUD - 0.12, 4.7],
      [PROUD - 0.03, -3.4, "linear"],
    ],
  ),
};
/** Where the star on its nose is on the stage. */
const { place } = assemble({
  seconds: END,
  parts,
  poses: { ...poses, "nose-star": nose },
});
const [touchX, touchY] = place("nose-star", [0, 0], TOUCH);
const [topX, topY] = place("nose-star", [0, 0], TOP);
/** For the desk: the eye behind the telescope. */
export const eye = place("eye", [0, 0], METEOR);

export default {
  scene: "fox",
  seconds: END,
  prefix: "perseids",
  floor: FLOOR,
  parts,
  poses: {
    ...poses,
    meteor: {
      xy: [
        [0, [112, -5]],
        [METEOR, [112, -5]],
        [PASSED, [236, 21], "linear"],
      ],
      s: [
        [0, [0.1, 0.6]],
        [METEOR, [0.1, 0.6]],
        [METEOR + 0.6, [1, 1], "out"],
        [PASSED - 0.2, [1, 1]],
        [PASSED, [0.62, 0.7], "in"],
      ],
      o: [
        [0, 0],
        [METEOR, 0, "cut"],
        [METEOR + 0.12, 1, "linear"],
        [PASSED - 0.34, 1],
        [PASSED, 0, "linear"],
      ],
    },
    "glint-a": glint(METEOR + 0.56, 1),
    "glint-b": glint(METEOR + 0.84, 0.8),
    "glint-c": glint(METEOR + 1.02, 0.6),
    star: {
      // A leaf of light: it slides to one side, stops, and slides to the other.
      x: [
        [0, touchX + 20],
        [FALL, touchX + 20],
        [FALL + 0.5, touchX - 4],
        [FALL + 0.98, touchX + 7],
        [TOUCH, touchX],
        [TOP - 0.04, topX, "cut"],
        [TOP + 0.5, topX],
      ],
      y: [
        [0, -8],
        [FALL, -8],
        [FALL + 0.5, 0.4, "in"],
        [FALL + 0.98, touchY - 6.4],
        [TOUCH, touchY, "in"],
        [TOP - 0.04, topY, "cut"],
        [TOP + 0.42, topY - 0.6],
        [TOP + 0.76, 48, "drop"],
      ],
      r: [
        [0, 40],
        [FALL, 40],
        [FALL + 0.5, -26],
        [FALL + 0.98, 22],
        [TOUCH, 0],
        [TOP + 0.4, 0],
        [TOP + 0.76, 90, "in"],
      ],
      s: [
        [0, 1],
        [TOP - 0.02, 1],
        [TOP + 0.14, 1.35, "out"],
        [TOP + 0.36, 1, "sway"],
      ],
      o: [
        [0, 0],
        [FALL, 1, "cut"],
        [TOUCH, 0, "cut"],
        [TOP - 0.03, 1, "cut"],
      ],
    },
    "nose-star": {
      ...nose,
      o: [
        [0, 0],
        [TOUCH, 1, "cut"],
        [TOP - 0.03, 0, "cut"],
      ],
      s: [
        [0, 1],
        [TOUCH, 1],
        [TOUCH + 0.07, [1.25, 0.72], "out"],
        [TOUCH + 0.26, [0.94, 1.1]],
        [TOUCH + 0.42, 1],
        [CROSS + 0.5, 1],
        [CROSS + 0.64, 1.22, "out"],
        [CROSS + 0.9, 1],
      ],
      r: sequence(
        [[0, 0]],
        shake(TOUCH + 0.05, TOUCH + 0.7, { hz: 3, amount: 12 }),
      ),
    },

    eye: {
      s: [
        [0, 1],
        ...blink(UP - 0.42),
        ...blink(WALK + 0.5),
        [BOW + 0.3, 1],
        [BOW + 0.4, [1.1, 0.4], "out"],
        [METEOR + 0.98, [1.1, 0.4]],
        [METEOR + 1.04, 1.25, "out"],
        [TURN + 0.6, 1.25],
        ...blink(TURN + 0.76),
        [SIT + 0.2, 1],
        [SIT + 0.34, [1.15, 0.12]],
        [FALL + 0.56, [1.15, 0.12]],
        [FALL + 0.64, 1.3, "out"],
        [TOUCH, 1.3],
        [TOUCH + 0.06, [1.15, 0.1], "in"],
        [TOUCH + 0.3, [1.15, 0.1]],
        [TOUCH + 0.38, 1.2, "out"],
        [PROUD - 0.1, 1.2],
        [PROUD, 1],
        ...blink(PROUD + 0.4),
      ],
    },
    // Both eyes go to the tip of its nose.
    "eye-left": look(1.5),
    "eye-right": look(-1.5),
    "ear-near": {
      r: sequence(
        [
          [0, 0],
          [PEEK + 0.36, 0],
          [PEEK + 0.42, 24, "out"],
          [PEEK + 0.5, 0],
          [UP, 0],
          [UP + 0.14, -40, "out"],
          [LAND, 0],
          [BOW, 0],
          [BOW + 0.4, -10],
        ],
        // One ear hears it first.
        [
          [METEOR + 0.42, -10],
          [METEOR + 0.48, -44, "out"],
          [METEOR + 0.62, -14, "sway"],
          [METEOR + 0.78, -14],
          [METEOR + 0.84, -48, "out"],
          [METEOR + 1, -30],
          [TURN + 0.2, 6, "out"],
          [TURN + 1.1, 6],
        ],
        [
          [SIT + 0.1, 4],
          [SIT + 0.5, -62, "sway"],
          [FALL + 0.46, -62],
          [FALL + 0.54, 8, "out"],
          [TOUCH, 8],
          [TOUCH + 0.08, -30, "out"],
          [TOUCH + 0.4, 4],
          [LEAVE, 4],
          [LEAVE + 0.2, -46, "out"],
        ],
      ),
    },
    "ear-far": {
      r: sequence(
        [
          [0, 0],
          [PEEK + 0.5, 0],
          [PEEK + 0.56, -20, "out"],
          [PEEK + 0.64, 0],
          [UP, 0],
          [UP + 0.16, -36, "out"],
          [LAND, 0],
          [BOW, 0],
          [BOW + 0.4, -6],
        ],
        [
          [METEOR + 0.86, -6],
          [METEOR + 0.92, -34, "out"],
          [METEOR + 1.04, -20],
          [TURN + 0.24, 8, "out"],
          [TURN + 1.1, 8],
        ],
        [
          [SIT + 0.16, 6],
          [SIT + 0.56, -54, "sway"],
          [FALL + 0.5, -54],
          [FALL + 0.58, 10, "out"],
          [TOUCH + 0.02, 10],
          [TOUCH + 0.1, -24, "out"],
          [TOUCH + 0.42, 6],
          [LEAVE, 6],
          [LEAVE + 0.22, -40, "out"],
        ],
      ),
    },
    "ear-left": {
      r: [
        [0, 0],
        [CROSS + 0.42, 0],
        [CROSS + 0.5, -24, "out"],
        [CROSS + 0.62, 0, "spring"],
      ],
    },
    "ear-right": {
      r: [
        [0, 0],
        [CROSS + 0.86, 0],
        [CROSS + 0.94, 26, "out"],
        [CROSS + 1.06, 0, "spring"],
      ],
    },
    tail: {
      r: sequence(
        [
          [0, 0],
          [LAND, 0],
          [WALK, 8],
        ],
        // Up over the grass while it looks, and it cannot keep it still.
        [
          [BOW, 6],
          [BOW + 0.4, 40, "sway"],
        ],
        shake(BOW + 0.5, METEOR + 0.9, {
          hz: 1.7,
          amount: 15,
          around: 40,
          grow: 0.15,
          fade: 0.15,
        }),
        [
          [TURN, 24],
          [TURN + 0.3, 14],
          [SIT, 10],
          [SIT + 0.42, 34],
          [TOUCH + 0.5, 34],
        ],
        shake(CROSS + 0.2, PROUD - 0.1, {
          hz: 2.6,
          amount: 15,
          around: 34,
          grow: 0.2,
          fade: 0.2,
        }),
        [
          [PROUD + 0.3, 26],
          [LEAVE, 26],
          [LEAVE + 0.3, 6],
        ],
      ),
    },
    brush: {
      r: [
        [0, 14],
        [WALK, 12],
        [BOW, 8],
        [BOW + 0.4, 22],
        [TURN, 14],
        [SIT, 14],
        [SIT + 0.42, 12],
        [PROUD + 0.3, 22],
      ],
    },
  },
  legs: Object.fromEntries(
    Object.entries({
      "hind-far": [-5.4, -1],
      "hind-near": [-7, -1],
      "fore-far": [7.4, 1],
      "fore-near": [5.6, 1],
    }).map(([name, [hip, bend]]) => [
      name,
      { in: "body", hip: [hip, 2], bones: [5, 4.6], bend, foot: foot(name) },
    ]),
  ),
  loose: {
    tail: { hz: 2.4, damping: 0.36, drag: 0.08, limit: 26 },
    brush: { hz: 2, damping: 0.3, drag: 0.08, limit: 30 },
  },
};

/** What is left of the meteor for a moment. */
function glint(at, size) {
  return {
    s: [
      [0, 0],
      [at, 0],
      [at + 0.16, size, "out"],
      [at + 0.5, size * 0.6],
      [at + 0.9, 0, "in"],
    ],
    r: [
      [0, 0],
      [at, 0],
      [at + 0.9, 60, "linear"],
    ],
  };
}
function look(inwards) {
  const [from, to] = [CROSS + 0.24, PROUD - 0.2];
  return {
    x: [
      [0, 0],
      [from, 0],
      [from + 0.1, inwards, "out"],
      [to, inwards],
    ],
    y: [
      [0, 0],
      [from, 0],
      [from + 0.1, 0.8, "out"],
      [to, 0.8],
    ],
    s: [[0, 1], ...blink(CROSS + 0.72)],
  };
}
