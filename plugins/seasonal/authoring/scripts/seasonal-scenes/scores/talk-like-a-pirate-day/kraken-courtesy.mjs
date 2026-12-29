// A gust takes the hat off a small boat. An arm rises beside it, everybody expects the
// worst, and it brings the hat back, pats it firm and waves.
import { arc, bits, shake, sequence, valueAt } from "../../moves.mjs";

const END = 14;
const WATER = 29.5;

const GUST = 2.35;
const SPLASH = 3.4;
const GULP = 3.95;
const BUBBLES = 4.55;
const RISE = 5.15;
const LOOM = 6.0;
const DIP = 7.55;
const LIFT = 8.15;
const PLACE = 9.15;
const SET = 9.66;
const PAT = 10.0;
const WAVE = 10.62;
const SINK = 12.2;
const CLOSE = 12.84;
/** The set stands up like the page of a pop-up book and lies down like one. The sea is much
 * lower than the boat: if they went down behind the edge, she would seem to sink. */
const page = [
  [0, 0],
  [0.12, 0],
  [0.56, 1.03, "out"],
  [0.8, 0.98],
  [1.02, 1],
  [CLOSE, 1],
  [CLOSE + 0.12, 1.02],
  [CLOSE + 0.42, 0, "in"],
];
const EDGE = 34;

const HAT_LOST = 122;
/** The mast top in the boat, and the crown of the hat over its brim. */
const MAST = [-1, -17];
const CROWN = 7.2;

const DEGREES = 180 / Math.PI;
const turned = ([x, y], degrees) => {
  const [sin, cos] = [Math.sin(degrees / DEGREES), Math.cos(degrees / DEGREES)];
  return [x * cos - y * sin, x * sin + y * cos];
};

// The boat. It looks to the right, and on the water it never rests, but it can hold its breath.
const calm = [
  [0, 0],
  [0.7, 0],
  [1.4, 1],
  [RISE, 1],
  [RISE + 0.4, 0.15],
  [SET + 0.5, 0.15],
  [SET + 1.1, 1],
];
const boat = {
  x: [
    [0, 66],
    [1.2, 66],
    [GUST - 0.05, 86],
    [GUST + 0.4, 95, "out"],
    [SPLASH + 0.3, 97],
    [BUBBLES + 0.15, 97],
    [BUBBLES + 0.45, 93.5, "out"],
    [RISE + 0.12, 93.5],
    [RISE + 0.42, 86, "out"],
    [LIFT + 0.35, 86],
    [LIFT + 0.85, 89],
    [SINK - 0.3, 89],
    [CLOSE + 0.42, 104, "in"],
  ],
  y: [
    [0, WATER],
    [GULP + 0.2, WATER],
    [GULP + 0.8, WATER + 1.2],
    [RISE + 0.12, WATER + 1.2],
    [RISE + 0.4, WATER - 0.6, "out"],
    [LIFT + 0.4, WATER - 0.6],
    [LIFT + 0.9, WATER + 0.4],
    [SET - 0.04, WATER + 0.4],
    [SET + 0.06, WATER + 1.9, "out"],
    [SET + 0.26, WATER + 0.4],
    [PAT + 0.08, WATER + 0.4],
    [PAT + 0.16, WATER + 1.8, "out"],
    [PAT + 0.3, WATER + 0.4],
    [PAT + 0.38, WATER + 0.4],
    [PAT + 0.46, WATER + 1.8, "out"],
    [WAVE + 0.1, WATER + 0.8],
    [WAVE + 0.4, WATER - 1.8, "out"],
    [WAVE + 0.75, WATER],
  ],
  r: sequence(
    [
      [0, -7],
      [0.3, -7],
      [0.7, 5, "out"],
      [1.15, 0],
      [GUST - 0.05, -2],
      [GUST + 0.16, 9, "out"],
      [GUST + 0.7, 2],
      [SPLASH, 4],
      [SPLASH + 0.25, 9, "out"],
      [GULP + 0.2, 9],
      [GULP + 0.8, 1],
    ],
    [
      [BUBBLES + 0.2, 1],
      [BUBBLES + 0.34, -5, "out"],
      [RISE + 0.12, -5],
      [RISE + 0.3, -8, "out"],
      [LOOM + 0.1, -5.5],
    ],
    shake(LOOM + 0.12, DIP + 0.05, {
      hz: 6.5,
      amount: 1.9,
      around: -5.5,
      grow: 0.15,
      fade: 0.25,
    }),
    [
      [DIP + 0.12, -5.5],
      [DIP + 0.28, -9, "out"],
      [LIFT + 0.3, -9],
      [LIFT + 0.8, -3],
      [SET - 0.1, -3],
      [SET + 0.3, 0],
      [WAVE + 0.1, 0],
    ],
    // Two bows for the arm that waves.
    [
      [WAVE + 0.75, 0],
      [WAVE + 0.93, 10, "out"],
      [WAVE + 1.1, 1],
      [WAVE + 1.18, 1],
      [WAVE + 1.34, 9, "out"],
      [WAVE + 1.56, 0],
      [SINK + 0.1, 0],
      [CLOSE, -3],
    ],
  ),
};
const bob = (at, height, seconds, later) =>
  height * valueAt(calm, at) * Math.sin(((at - later) / seconds) * 2 * Math.PI);
const boatAt = (at) => [
  valueAt(boat.x, at),
  valueAt(boat.y, at) + bob(at, 0.7, 1.9, 0),
];
const leanAt = (at) => valueAt(boat.r, at) + bob(at, 2, 1.9, 0.35);
const onMast = (at) => {
  const [[x, y], [dx, dy]] = [boatAt(at), turned(MAST, leanAt(at))];
  return [x + dx, y + dy];
};

// The arm: nine joints, 0 degrees point up. It is solved for the places its tip has to touch.
const BASE = 128;
const BONES = [8, 7.8, 7.4, 7, 6.6, 6.2, 5.6, 5, 4.4];
const JOINTS = BONES.map((_, joint) => `arm-${joint + 1}`);
function tipOf(angles, root) {
  let [x, y, turn] = [BASE, root, 0];
  angles.forEach((angle, joint) => {
    turn += angle;
    x += BONES[joint] * Math.sin(turn / DEGREES);
    y -= BONES[joint] * Math.cos(turn / DEGREES);
  });
  return [x, y];
}
/** The pose nearest to a drawn one whose tip is at a point of the stage. */
function reach(drawn, root, target) {
  const angles = [...drawn];
  for (let round = 0; round < 500; round++) {
    const [x, y] = tipOf(angles, root);
    const [ex, ey] = [target[0] - x, target[1] - y];
    let [turn, px, py] = [0, BASE, root];
    const rows = angles.map((angle, joint) => {
      // What one degree in this joint does to the tip.
      const row = [-(y - py) / DEGREES, (x - px) / DEGREES];
      turn += angle;
      px += BONES[joint] * Math.sin(turn / DEGREES);
      py -= BONES[joint] * Math.cos(turn / DEGREES);
      return row;
    });
    const [a, b, d] = rows.reduce(
      ([a, b, d], [jx, jy]) => [a + jx * jx, b + jx * jy, d + jy * jy],
      [0.02, 0, 0.02],
    );
    const det = a * d - b * b;
    const solve = ([u, v]) => [(d * u - b * v) / det, (a * v - b * u) / det];
    const back = angles.map((angle, joint) => 0.12 * (drawn[joint] - angle));
    const lost = rows.reduce(
      ([u, v], [jx, jy], joint) => [u + jx * back[joint], v + jy * back[joint]],
      [0, 0],
    );
    const [u, v] = solve([ex - lost[0], ey - lost[1]]);
    rows.forEach(([jx, jy], joint) => {
      angles[joint] += back[joint] + jx * u + jy * v;
    });
  }
  return angles;
}

const CURLED = [0, 0, 0, -2, -8, -22, -44, -54, -52];
const PEEK = [2, 0, 0, 4, 6, -6, -26, -40, -40];
const COBRA = [9, 5, -8, -24, -36, -36, -30, -22, -14];
const REACHING = [-14, -4, -8, -16, -20, -16, -10, -4, -2];
const PLUNGE = [4, 0, -10, -22, -34, -36, -28, -18, -10];
/** Drawn back from the hat, its tip still curled. Straight it would be a cone. */
const UP = [6, 3, 0, -4, -10, -18, -26, -30, -28];
const swinging = (side) => [
  1,
  0,
  side,
  3 * side,
  7 * side,
  12 * side,
  17 * side,
  21 * side,
  22 * side,
];

const mast = onMast(SET + 0.02);
const over = (up, across = 0) => [mast[0] + across, mast[1] - CROWN - up];
/** [seconds, root of the arm, angles, ease, seconds that each joint follows the one before] */
const poses = [
  [0, 100, CURLED],
  [RISE, 100, CURLED],
  [RISE + 0.42, 63, CURLED, "out"],
  [RISE + 0.56, 63, CURLED],
  [RISE + 0.72, 62, PEEK, "sway"],
  [LOOM, 62, PEEK],
  [LOOM + 0.62, 43, reach(COBRA, 43, [103, 12.6]), "sway", 0.03],
  [LOOM + 1.05, 42, reach(COBRA, 42, [100.4, 9.8]), "sway", 0.02],
  [DIP, 43, reach(COBRA, 43, [102, 12]), "sway", 0.02],
  [DIP + 0.34, 42, reach(PLUNGE, 42, [112, 37]), "in"],
  [LIFT, 42, reach(PLUNGE, 42, [112, 38])],
  [LIFT + 0.6, 41, reach(COBRA, 41, [109, 9.4]), "out", 0.012],
  [PLACE, 41, reach(COBRA, 41, [109, 10.2]), "sway"],
  [PLACE + 0.38, 36, reach(REACHING, 36, over(3)), "sway"],
  [SET, 36, reach(REACHING, 36, over(0)), "sway"],
  [PAT - 0.1, 36, reach(REACHING, 36, over(0))],
  [PAT + 0.02, 36, reach(REACHING, 36, over(2.6, 1)), "out"],
  [PAT + 0.13, 36, reach(REACHING, 36, over(-0.8)), "in"],
  [PAT + 0.3, 36, reach(REACHING, 36, over(2.6, 1)), "out"],
  [PAT + 0.43, 36, reach(REACHING, 36, over(-0.8)), "in"],
  [PAT + 0.54, 36, reach(REACHING, 36, over(0))],
  [WAVE + 0.4, 63, UP, "sway", 0.02],
  [WAVE + 0.7, 63, swinging(1), "sway", 0.044],
  [WAVE + 1.03, 63, swinging(-1), "sway", 0.044],
  [WAVE + 1.36, 63, swinging(1), "sway", 0.044],
  [SINK, 63, swinging(-0.7), "sway", 0.044],
  [SINK + 0.66, 104, [2, 2, 2, 4, 6, 10, 18, 26, 30], "in", 0.02],
];
const root = poses.map(([at, y, , ease]) => [at, y, ease]);
const joints = JOINTS.map((_, joint) =>
  poses.map(([at, , angles, ease, later = 0]) => [
    at + later * joint,
    angles[joint],
    ease,
  ]),
);
const tipAt = (at) =>
  tipOf(
    joints.map((track) => valueAt(track, at)),
    valueAt(root, at),
  );

// The hat: on the mast, in the wind, in the water, on the tip of the arm, on the mast.
const OFF = GUST + 0.12;
const flight = arc([OFF, ...onMast(OFF)], [SPLASH, HAT_LOST, WATER + 1], 3.4);
const drift = [
  [OFF, onMast(OFF)[0]],
  [OFF + 0.42, 113, "out"],
  [OFF + 0.7, 125],
  [SPLASH, HAT_LOST],
];
const sunk = [
  [SPLASH, WATER + 1],
  [SPLASH + 0.12, WATER + 3, "out"],
  [SPLASH + 0.32, WATER + 0.4],
  [GULP - 0.1, WATER + 1],
  [GULP + 0.2, WATER + 14, "in"],
];
const mixed = ([ax, ay], [bx, by], share) => [
  ax + (bx - ax) * share,
  ay + (by - ay) * share,
];
function hatAt(at) {
  if (at < OFF) return onMast(at);
  if (at < SPLASH) return [valueAt(drift, at), valueAt(flight.y, at)];
  if (at < DIP + 0.4) return [HAT_LOST, valueAt(sunk, at)];
  const [x, y] = tipAt(at);
  const hanging = [x, y + CROWN];
  if (at < SET - 0.06) return hanging;
  return at < SET + 0.06
    ? mixed(hanging, onMast(at), (at - SET + 0.06) / 0.12)
    : onMast(at);
}
/** It swings from the tip that carries it. */
const swings = (() => {
  const values = [];
  let [now, speed] = [0, 0];
  for (let step = 0; step <= END * 60; step++) {
    const at = step / 60;
    const held = at > DIP + 0.4 && at < SET - 0.02;
    const across = held ? (tipAt(at)[0] - tipAt(at - 1 / 60)[0]) * 60 : 0;
    for (let part = 0; part < 6; part++) {
      speed +=
        (15 ** 2 * (Math.max(-26, Math.min(26, across * 0.4)) - now) -
          2 * 0.28 * 15 * speed) /
        360;
      now += speed / 360;
    }
    values.push(now);
  }
  return (at) => values[Math.min(values.length - 1, Math.round(at * 60))];
})();
/** Like a leaf: thrown back by the gust, then from side to side. */
const spin = [
  [OFF, 0],
  [OFF + 0.2, -38, "out"],
  [OFF + 0.32, -34],
  [OFF + 0.68, 30, "sway"],
  [SPLASH, -10, "sway"],
  [SPLASH + 0.24, 7, "out"],
  [GULP - 0.1, -4],
  [GULP + 0.2, 28],
  [RISE, 28],
  [DIP, 0],
];
const hatTurn = (at) => {
  if (at < OFF) return leanAt(at);
  if (at < DIP + 0.4) return valueAt(spin, at);
  const settled = Math.min(1, Math.max(0, (at - SET + 0.06) / 0.12));
  return swings(at) * (1 - settled) + leanAt(at) * settled;
};

const drop = (list) => bits(list, { from: 31 });
const wet = [LIFT + 0.42, LIFT + 0.62, LIFT + 0.9];
const drip = (at, across) => {
  const [x] = hatAt(at);
  return {
    x: [[0, x + across]],
    y: [
      [0, 44],
      [at - 0.02, 44],
      [at, 17, "cut"],
      [at + 0.36, 40, "drop"],
    ],
  };
};
const bubble = (at, height) => ({
  s: [
    [0, 0.2],
    [at, 0.2],
    [at + 0.22, 1, "out"],
    [at + 0.42, 1.08],
    [at + 0.5, 1.5, "out"],
  ],
  y: [
    [0, 6],
    [at, 6],
    [at + 0.24, 0, "out"],
    [at + 0.5, -height],
  ],
  o: [
    [0, 0],
    [at, 0],
    [at + 0.06, 1],
    [at + 0.42, 1],
    [at + 0.5, 0, "out"],
  ],
});

export default {
  scene: "kraken",
  seconds: END,
  prefix: "pirate",
  parts: {
    set: {},
    far: { in: "set" },
    near: { in: "set" },
    ...Object.fromEntries(
      JOINTS.map((name, joint) => [
        name,
        joint
          ? { in: JOINTS[joint - 1], pin: [0, -BONES[joint - 1]] }
          : { in: "set", pin: [BASE, 0] },
      ]),
    ),
    boat: { in: "set" },
    sail: { in: "boat", pin: MAST },
    pennant: { in: "boat", pin: [-12.6, -10.8] },
    hat: { in: "set" },
    feather: { in: "hat", pin: [-2.2, -4.4] },
    "bubble-a": { in: "set", pin: [124, 29.5] },
    "bubble-b": { in: "set", pin: [131.5, 29] },
    "bubble-c": { in: "set", pin: [127.5, 28.6] },
    ...Object.fromEntries(
      [
        "drop-a",
        "drop-b",
        "drop-c",
        "drop-d",
        "drip-a",
        "drip-b",
        "drip-c",
      ].map((name) => [name, { in: "set" }]),
    ),
  },
  poses: {
    set: {
      y: page.map(([at, up, ease]) => [at, EDGE * (1 - up), ease]),
      s: page.map(([at, up, ease]) => [at, [1, up], ease]),
    },
    far: {
      x: [
        [0, 3],
        [3.4, -3],
        [7, 3],
        [10.5, -3],
        [END, 3],
      ],
    },
    near: {
      x: [
        [0, -4],
        [3, 4],
        [6.4, -4],
        [9.9, 4],
        [END, -4],
      ],
    },
    boat: { x: (at) => boatAt(at)[0], y: (at) => boatAt(at)[1], r: leanAt },
    sail: {
      s: [
        [0, 1],
        [GUST - 0.1, 1],
        [GUST + 0.12, [1.36, 1.02], "out"],
        [GUST + 0.6, [0.96, 1]],
        [GULP + 0.2, [0.96, 1]],
        [GULP + 0.75, [0.6, 0.98]],
        [RISE + 0.12, [0.6, 0.98]],
        [RISE + 0.3, [0.44, 0.97], "out"],
        [LIFT + 0.4, [0.44, 0.97]],
        [LIFT + 0.9, [0.7, 0.98]],
        [SET + 0.3, [0.7, 0.98]],
        [WAVE + 0.1, [0.76, 0.98]],
        [WAVE + 0.36, [1.2, 1.01], "out"],
        [WAVE + 0.8, 1],
        [SINK, 1],
        [CLOSE, [1.2, 1]],
      ],
    },
    hat: { xy: hatAt, r: hatTurn },
    "arm-1": { y: root, r: joints[0] },
    ...Object.fromEntries(
      JOINTS.slice(1).map((name, joint) => [name, { r: joints[joint + 1] }]),
    ),
    "bubble-a": bubble(BUBBLES, 2),
    "bubble-b": bubble(BUBBLES + 0.2, 3),
    "bubble-c": bubble(BUBBLES + 0.38, 3.4),
    "drop-a": drop([
      [SPLASH, 119, 9, 112, SPLASH + 0.55],
      [RISE + 0.06, 122, 13, 113, RISE + 0.7],
      [DIP + 0.3, 109, 8, 102, DIP + 0.8],
    ]),
    "drop-b": drop([
      [SPLASH + 0.03, 124, 12, 129, SPLASH + 0.66],
      [RISE + 0.09, 133, 16, 141, RISE + 0.82],
      [DIP + 0.33, 114, 11, 119, DIP + 0.92],
    ]),
    "drop-c": drop([
      [SPLASH + 0.05, 121, 6, 117, SPLASH + 0.5],
      [RISE + 0.12, 125, 8, 118, RISE + 0.65],
      [DIP + 0.32, 111, 5, 107, DIP + 0.74],
    ]),
    "drop-d": drop([
      [SPLASH + 0.02, 125, 6, 134, SPLASH + 0.52],
      [RISE + 0.1, 131, 9, 137, RISE + 0.68],
      [DIP + 0.36, 116, 6, 124, DIP + 0.84],
    ]),
    "drip-a": drip(wet[0], -4),
    "drip-b": drip(wet[1], 3),
    "drip-c": drip(wet[2], -1),
  },
  loose: {
    pennant: { hz: 2.4, damping: 0.3, drag: 0.3, along: 180 },
    feather: { hz: 3, damping: 0.28, drag: 0.22, along: -120 },
  },
};
