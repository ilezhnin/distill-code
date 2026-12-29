// A scarecrow does its best. Two crows sit down on it, and one of them is kind.
import {
  arc,
  blink,
  cards,
  flap,
  mirrored,
  shake,
  sequence,
  valueAt,
} from "../../moves.mjs";

const END = 14.8;
const FLOOR = 31.4;
/** Under the edge, where nobody sees a thing. */
const AWAY = 58;
const X = 126;

const BOO = 1.15;
const COME = 2.35;
const FIRST = 3.3;
const SECOND = 4.95;
const TRY = 5.95;
const DROP = 7.0;
const FETCH = 8.55;
const GRAB = 9.3;
const BACK = 10.2;
const PUT = 10.85;
const LEAVE = 12.4;

const turned = ([x, y], degrees) => {
  const angle = (degrees * Math.PI) / 180;
  return [
    x * Math.cos(angle) - y * Math.sin(angle),
    x * Math.sin(angle) + y * Math.cos(angle),
  ];
};
const add = ([a, b], [c, d]) => [a + c, b + d];

/** The whole man leans to where somebody lands. */
const lean = sequence(
  [
    [0, 0],
    [BOO - 0.3, 0],
    [BOO - 0.02, -4, "sway"],
    [BOO + 0.12, 5, "out"],
    [BOO + 0.7, 5],
    [BOO + 1.05, 0, "sway"],
    [FIRST, 0],
    [FIRST + 0.09, -5.4, "out"],
    [FIRST + 0.34, -1, "sway"],
    [FIRST + 0.58, -3.2, "sway"],
    [FIRST + 0.9, -2.4, "sway"],
    [SECOND, -2.4],
    [SECOND + 0.09, 4.4, "out"],
    [SECOND + 0.34, -0.6, "sway"],
    [SECOND + 0.58, 1.4, "sway"],
    [SECOND + 0.9, 0.4, "sway"],
  ],
  shake(TRY, TRY + 0.95, {
    hz: 5,
    amount: 2.6,
    around: 0.4,
    grow: 0.2,
    fade: 0.3,
  }),
  [
    [FETCH, 0.4],
    [FETCH + 0.3, -1.6, "sway"],
    [BACK, -1.6],
    [BACK + 0.09, 3.4, "out"],
    [BACK + 0.36, -0.6, "sway"],
    [BACK + 0.6, 0.8, "sway"],
    [PUT, 0.6],
    [PUT + 0.08, -1.4, "out"],
    [PUT + 0.4, 0.6, "sway"],
    [LEAVE, 0.6],
    [LEAVE + 0.1, 3.4, "out"],
    [LEAVE + 0.34, -0.4, "sway"],
    [LEAVE + 0.42, -0.2],
    [LEAVE + 0.52, -2.8, "out"],
    [LEAVE + 0.82, 0.4, "sway"],
  ],
);
/** Arms are sticks in a sleeve: they give, and they swing back. */
const armLeft = sequence(
  [
    [0, 5],
    [BOO - 0.3, 5],
    [BOO - 0.02, -9, "sway"],
    [BOO + 0.12, 27, "out"],
  ],
  shake(BOO + 0.14, BOO + 0.74, { hz: 6, amount: 6, around: 25, fade: 0.4 }),
  [
    [BOO + 1.05, 3, "sway"],
    [FIRST, 3],
    [FIRST + 0.1, -15, "out"],
    [FIRST + 0.34, -5, "sway"],
    [FIRST + 0.58, -10, "sway"],
    [FIRST + 0.9, -8, "sway"],
    [SECOND, -8],
    [SECOND + 0.12, -4, "out"],
    [SECOND + 0.5, -8, "sway"],
  ],
  shake(TRY, TRY + 0.95, {
    hz: 5,
    amount: 9,
    around: -8,
    grow: 0.2,
    fade: 0.3,
  }),
  [
    [LEAVE + 0.4, -8],
    [LEAVE + 0.52, -12, "out"],
    [LEAVE + 0.68, 13, "out"],
    [LEAVE + 0.94, 0, "sway"],
    [LEAVE + 1.18, 5, "sway"],
  ],
);
const armRight = sequence(
  [
    [0, -5],
    [BOO - 0.3, -5],
    [BOO - 0.02, 9, "sway"],
    [BOO + 0.12, -27, "out"],
  ],
  shake(BOO + 0.14, BOO + 0.74, { hz: 6, amount: -6, around: -25, fade: 0.4 }),
  [
    [BOO + 1.05, -3, "sway"],
    [SECOND, -3],
    [SECOND + 0.1, 15, "out"],
    [SECOND + 0.34, 5, "sway"],
    [SECOND + 0.58, 10, "sway"],
    [SECOND + 0.9, 8, "sway"],
  ],
  shake(TRY, TRY + 0.95, {
    hz: 5,
    amount: -9,
    around: 8,
    grow: 0.2,
    fade: 0.3,
  }),
  [
    [FETCH, 8],
    [FETCH + 0.08, 11, "out"],
    [FETCH + 0.24, -9, "out"],
    [FETCH + 0.5, 9, "sway"],
    [FETCH + 0.8, 5, "sway"],
    [BACK, 6],
    [BACK + 0.1, 13, "out"],
    [BACK + 0.36, 7, "sway"],
    [BACK + 0.62, 9, "sway"],
    [LEAVE, 9],
    [LEAVE + 0.1, 12, "out"],
    [LEAVE + 0.26, -13, "out"],
    [LEAVE + 0.52, 0, "sway"],
    [LEAVE + 0.8, -5, "sway"],
  ],
);
/** The stage is 34 px high, and birds with open wings sit on the sleeves. */
const SHOULDER = 12.2;
const NECK = 13.6;
const HAT = 7.2;
/** Where a bird stands on a sleeve. */
const perch = (side) => (at) => {
  const arm = turned(
    [side * 15.6, -2],
    valueAt(side < 0 ? armLeft : armRight, at),
  );
  return add(
    [X, FLOOR],
    turned(add([side * 3.4, -SHOULDER], arm), valueAt(lean, at)),
  );
};
const head = {
  r: sequence(
    [
      [0, 0],
      [BOO - 0.3, 0],
      [BOO - 0.02, -8, "sway"],
      [BOO + 0.12, 9, "out"],
      [BOO + 0.74, 9],
      [BOO + 1.05, 0, "sway"],
      [FIRST + 0.06, 0],
      [FIRST + 0.18, 7, "out"],
      [FIRST + 0.5, -4, "sway"],
      [FIRST + 0.8, -9, "sway"],
      [SECOND, -9],
      [SECOND + 0.12, -14, "out"],
      [SECOND + 0.5, 4, "sway"],
      [SECOND + 0.8, 8, "sway"],
    ],
    shake(TRY, TRY + 0.95, {
      hz: 5,
      amount: -10,
      around: 3,
      grow: 0.2,
      fade: 0.3,
    }),
    [
      [DROP + 0.2, 3],
      [DROP + 0.5, 15, "sway"],
      [FETCH + 0.6, 15],
      [FETCH + 1, 4, "sway"],
      [PUT - 0.2, -3, "sway"],
      [PUT, 0, "sway"],
      [PUT + 0.08, 7, "out"],
      [PUT + 0.36, -5, "sway"],
      [PUT + 0.66, 0, "sway"],
      [LEAVE, 0],
      [LEAVE + 0.2, 7, "sway"],
      [LEAVE + 0.62, -5, "sway"],
      [LEAVE + 1, 0, "sway"],
    ],
  ),
  y: [
    [0, 0],
    [PUT, 0],
    [PUT + 0.07, 1.7, "out"],
    [PUT + 0.4, 0, "spring"],
  ],
};
/** The top of its head. */
const crown = (at) => {
  const up = add(
    [0, -NECK + valueAt(head.y, at)],
    turned([0, -HAT], valueAt(head.r, at)),
  );
  return add([X, FLOOR], turned(up, valueAt(lean, at)));
};

/** Some of the time on somebody's arm, the rest on wings. */
const way =
  (...spans) =>
  (at) => {
    const span = spans.findLast(([start]) => at >= start) ?? spans[0];
    return typeof span[1] === "function"
      ? span[1](at)
      : [valueAt(span[1], at), valueAt(span[2], at)];
  };
const left = perch(-1);
const right = perch(1);
/** Scared up for a moment, and down again in the same place. */
const startled = (stand, from, to, height) => (at) => {
  const [x, y] = stand(at);
  const share = Math.max(0, Math.min(1, (at - from) / (to - from)));
  return [x, y - height * 4 * share * (1 - share)];
};
const HATS = [X + 27, FLOOR - 0.4];
const FETCHER = [HATS[0] + 19.4, FLOOR - 1];

const one = {
  xy: way(
    [
      0,
      [
        [COME, 34],
        [FIRST - 0.12, left(FIRST)[0] - 1.4, "sway"],
        [FIRST, left(FIRST)[0], "out"],
      ],
      [
        [0, AWAY],
        [COME, AWAY],
        [COME + 0.42, 22, "out"],
        [FIRST - 0.26, 19, "sway"],
        [FIRST - 0.1, 17, "out"],
        [FIRST, left(FIRST)[1], "in"],
      ],
    ],
    [FIRST, left],
    [TRY + 0.16, startled(left, TRY + 0.16, TRY + 0.62, 1.5)],
    [TRY + 0.62, left],
    [
      LEAVE + 0.56,
      [
        [LEAVE + 0.56, left(LEAVE + 0.56)[0]],
        [LEAVE + 1.26, 40, "in"],
      ],
      [
        [LEAVE + 0.56, left(LEAVE + 0.56)[1]],
        [LEAVE + 0.8, 17.6, "out"],
        [LEAVE + 1.26, 62, "in"],
      ],
    ],
  ),
};
const twoTilt = sequence(
  [
    [0, 20],
    [SECOND - 1, 20],
    [SECOND - 0.5, -4, "sway"],
    [SECOND - 0.26, 20, "sway"],
    [SECOND, 8, "out"],
    [SECOND + 0.14, -5, "out"],
    [SECOND + 0.42, 0, "sway"],
    [TRY + 0.22, 0],
    [TRY + 0.4, 9, "out"],
    [TRY + 0.8, 0, "sway"],
    [FETCH - 0.14, 0],
    [FETCH + 0.06, -8, "sway"],
    [FETCH + 0.24, 10, "out"],
    [FETCH + 0.5, -6, "sway"],
    [GRAB - 0.18, 0, "sway"],
    [GRAB, -20, "out"],
    [GRAB + 0.14, -17],
    [GRAB + 0.36, 7, "out"],
    [BACK - 0.26, 4, "sway"],
    [BACK, 0, "sway"],
    [BACK + 0.12, -2, "out"],
    [BACK + 0.36, 2, "sway"],
    [PUT - 0.16, 3, "sway"],
    [PUT, -5, "in"],
    [PUT + 0.12, -6, "out"],
    [PUT + 0.4, 0, "sway"],
  ],
  [
    [LEAVE - 0.1, 0],
    [LEAVE + 0.06, -9, "sway"],
    [LEAVE + 0.26, 18, "out"],
    [LEAVE + 0.95, -26, "sway"],
  ],
);
const twoHead = [
  [0, 12],
  [SECOND - 0.4, 12],
  [SECOND, 6, "sway"],
  [SECOND + 0.14, -6, "out"],
  [SECOND + 0.45, 0, "sway"],
  [SECOND + 0.55, 0],
  [SECOND + 0.63, 12, "out"],
  [TRY + 0.1, 12],
  [TRY + 0.2, 0, "out"],
  // Looks after the hat, across to the other one, and down again.
  [DROP + 0.4, 0],
  [DROP + 0.48, 38, "out"],
  [DROP + 0.92, 38],
  [DROP + 1.0, 0, "out"],
  [DROP + 1.32, 0],
  [DROP + 1.4, 38, "out"],
  [FETCH + 0.06, 38],
  [FETCH + 0.3, 20, "sway"],
  [GRAB - 0.18, 0, "sway"],
  [GRAB, 28, "out"],
  [GRAB + 0.16, 26],
  [GRAB + 0.4, -4, "sway"],
  [BACK - 0.3, -4],
  [BACK, -5, "sway"],
  [BACK + 0.12, -18, "out"],
  [BACK + 0.4, -10, "sway"],
  [PUT - 0.16, -11],
  [PUT, -2, "in"],
  [PUT + 0.12, 6, "out"],
  [PUT + 0.36, 0, "sway"],
  [PUT + 0.6, 0],
  [PUT + 0.7, 14, "out"],
  [LEAVE - 0.2, 14],
  [LEAVE, 0, "sway"],
];
const hatTurn = sequence([
  [0, 26],
  [DROP, 26],
  [DROP + 0.52, 366, "linear"],
  [DROP + 0.62, 350, "out"],
  [DROP + 0.72, 360, "in"],
  [DROP + 0.9, 356, "out"],
  [DROP + 1.05, 360, "sway"],
  [GRAB + 0.14, 360],
  [GRAB + 0.36, 338, "out"],
  [GRAB + 0.66, 352, "sway"],
  [BACK, 366, "sway"],
  [BACK + 0.14, 358, "out"],
  [BACK + 0.4, 364, "sway"],
  [PUT - 0.16, 364],
  [PUT, 349, "in"],
]);
/** Where the hat is while the brim is in the beak of the crow that looks left. */
const inBeak = (at) => {
  const tip = add([2.6, -8.4], turned([8.6, -0.2], valueAt(twoHead, at)));
  const held = add(two.xy(at), turned([-tip[0], tip[1]], valueAt(twoTilt, at)));
  return add(held, turned([-6.6, -0.3], valueAt(hatTurn, at)));
};
const two = {
  xy: way(
    [
      0,
      [
        [0, 246],
        [SECOND - 1, 246],
        [SECOND - 0.12, right(SECOND)[0] + 1.4, "sway"],
        [SECOND, right(SECOND)[0], "out"],
      ],
      [
        [0, AWAY],
        [SECOND - 1, AWAY],
        [SECOND - 0.55, 22, "out"],
        [SECOND - 0.26, 19, "sway"],
        [SECOND - 0.1, 17, "out"],
        [SECOND, right(SECOND)[1], "in"],
      ],
    ],
    [SECOND, right],
    [TRY + 0.24, startled(right, TRY + 0.24, TRY + 0.74, 1.7)],
    [TRY + 0.74, right],
    [
      FETCH + 0.08,
      [
        [FETCH + 0.08, right(FETCH + 0.08)[0]],
        [FETCH + 0.5, FETCHER[0], "linear"],
        [GRAB + 0.18, FETCHER[0]],
        [BACK - 0.14, right(BACK)[0] + 2.4, "sway"],
        [BACK, right(BACK)[0], "out"],
      ],
      [
        [FETCH + 0.08, right(FETCH + 0.08)[1]],
        [FETCH + 0.2, right(FETCH)[1] - 2, "throw"],
        [FETCH + 0.5, FETCHER[1], "drop"],
        [GRAB + 0.1, FETCHER[1]],
        [GRAB + 0.2, FETCHER[1] + 0.6, "sway"],
        [BACK - 0.26, right(BACK)[1] + 1.8, "sway"],
        [BACK - 0.08, right(BACK)[1] - 0.4, "out"],
        [BACK, right(BACK)[1], "in"],
      ],
    ],
    [BACK, right],
    [
      LEAVE + 0.14,
      [
        [LEAVE + 0.14, right(LEAVE + 0.14)[0]],
        [LEAVE + 0.95, 226, "in"],
      ],
      [
        [LEAVE + 0.14, right(LEAVE + 0.14)[1]],
        [LEAVE + 0.4, 17.6, "out"],
        [LEAVE + 0.95, 62, "in"],
      ],
    ],
  ),
};

/** Wings as cards that hinge at the shoulder: 1 is down, -1 is up. */
const beats = (spans) => (behind) =>
  sequence(
    [[0, [1, -0.75]]],
    ...spans.map(([from, to, count, up = -0.75]) =>
      flap(from + behind, to + behind, {
        beats: count,
        up: [1, up],
        down: [0.95, 0.85],
      }),
    ),
  );
const oneWings = beats([
  [COME, FIRST + 0.08, 7],
  [TRY + 0.14, TRY + 0.66, 4],
  [LEAVE + 0.52, LEAVE + 1.26, 6],
]);
const twoWings = beats([
  [SECOND - 1, SECOND + 0.08, 7],
  [TRY + 0.22, TRY + 0.78, 4],
  [FETCH + 0.06, FETCH + 0.54, 3],
  [GRAB + 0.12, BACK + 0.08, 7, -0.75],
  [LEAVE + 0.1, LEAVE + 0.95, 7],
]);
const airs = {
  one: [
    [0, FIRST + 0.08],
    [TRY + 0.14, TRY + 0.66],
    [LEAVE + 0.52, END],
  ],
  two: [
    [0, SECOND + 0.08],
    [TRY + 0.22, TRY + 0.78],
    [FETCH + 0.06, FETCH + 0.54],
    [GRAB + 0.12, BACK + 0.08],
    [LEAVE + 0.1, END],
  ],
};
const seen = (spans, inside) =>
  sequence(
    ...spans.map(([from, to]) => [
      [from, inside ? 1 : 0, ...(from ? ["cut"] : [])],
      [Math.min(to, END), inside ? 0 : 1, "cut"],
    ]),
  );

/** A landing goes through the whole bird. */
const land = (at) => [
  [at, 1],
  [at + 0.07, [1.1, 0.88], "out"],
  [at + 0.26, [0.96, 1.05], "sway"],
  [at + 0.45, 1, "sway"],
];
const parts = (name) => ({
  [name]: {},
  [`${name}-body`]: { in: name, pin: [0, -5.4] },
  [`${name}-far`]: { in: `${name}-body`, pin: [1.2, -2] },
  [`${name}-tail`]: { in: `${name}-body`, pin: [-4.2, 1] },
  [`${name}-shut`]: { in: `${name}-body`, pin: [-0.6, -1.4] },
  [`${name}-open`]: { in: `${name}-body`, pin: [-0.4, -1.8] },
  [`${name}-head`]: { in: `${name}-body`, pin: [2.6, -3] },
  [`${name}-side`]: { in: `${name}-head` },
  [`${name}-front`]: { in: `${name}-head` },
});
const renamed = (name, poses) =>
  Object.fromEntries(
    Object.entries(poses).map(([part, pose]) => [
      part ? `${name}-${part}` : name,
      pose,
    ]),
  );

export default {
  scene: "scarecrow",
  seconds: END,
  prefix: "harvest",
  floor: FLOOR,
  parts: {
    bank: {},
    man: { pin: [X, FLOOR] },
    coat: { in: "man", pin: [0, -SHOULDER - 0.8] },
    "arm-left": { in: "man", pin: [-3.4, -SHOULDER] },
    "arm-right": { in: "man", pin: [3.4, -SHOULDER] },
    head: { in: "man", pin: [0, -NECK] },
    tuft: { in: "head", pin: [0, -8.6] },
    look: { in: "head", pin: [0, -5] },
    plain: { in: "head", pin: [0, -2.4] },
    smile: { in: "head", pin: [0, -2.4] },
    "hat-on": { in: "head", pin: [0, -HAT] },
    ...parts("one"),
    ...parts("two"),
    "hat-off": {},
  },
  poses: {
    // The set comes up and goes down like the scenery of a paper theatre.
    bank: {
      y: [
        [0, 24],
        [0.05, 24],
        [0.75, 0, "out"],
        [END - 1.6, 0],
        [END - 1.02, 26, "in"],
      ],
    },
    man: {
      y: [
        [0, 44],
        [0.12, 44],
        [0.72, 0, "out"],
        [END - 1.65, 0],
        [END - 1.05, 46, "in"],
      ],
      r: lean,
    },
    coat: { r: [[0, 0]] },
    "arm-left": { r: armLeft },
    "arm-right": { r: armRight },
    head,
    tuft: {
      o: [
        [0, 0],
        [DROP, 1, "cut"],
        [PUT, 0, "cut"],
      ],
      r: [[0, 0]],
    },
    // Its eyes go where something is.
    look: {
      x: [
        [0, 0],
        [FIRST + 0.2, 0],
        [FIRST + 0.3, -1.3, "out"],
        [FIRST + 1.15, -1.3],
        [FIRST + 1.25, 1.2, "out"],
        [SECOND + 0.75, 1.3],
        [SECOND + 0.85, 0, "out"],
        [DROP + 0.5, 0],
        [DROP + 0.6, 1.4, "out"],
        [DROP + 1.2, 1.4],
        [DROP + 1.3, 0, "out"],
        [PUT + 0.6, 0],
        [PUT + 0.75, 1.1, "out"],
        [LEAVE - 0.35, 1.1],
        [LEAVE - 0.25, 0, "out"],
      ],
      y: [
        [0, 0],
        [DROP + 0.5, 0],
        [DROP + 0.6, 0.8, "out"],
        [DROP + 1.2, 0.8],
        [DROP + 1.3, 0, "out"],
      ],
      s: [
        [0, 1],
        [BOO - 0.02, 1],
        [BOO + 0.1, 1.35, "out"],
        [BOO + 0.74, 1.35],
        [BOO + 1, 1, "sway"],
        ...blink(FIRST + 0.7),
        [TRY - 0.02, 1],
        [TRY + 0.08, [1.2, 0.5], "out"],
        [TRY + 0.95, [1.2, 0.5]],
        [TRY + 1.1, 1, "out"],
        ...blink(DROP + 1.24),
        ...blink(PUT + 0.95),
        ...blink(PUT + 1.2).slice(1),
        [LEAVE, 1],
      ],
    },
    plain: {
      o: [
        [0, 1],
        [PUT + 0.55, 0, "cut"],
      ],
      s: [
        [0, 1],
        [BOO, 1],
        [BOO + 0.12, [1.25, 1.5], "out"],
        [BOO + 0.74, [1.25, 1.5]],
        [BOO + 1, 1, "sway"],
        [PUT + 0.5, 1],
        [PUT + 0.55, [0.5, 1], "in"],
      ],
    },
    smile: {
      o: [
        [0, 0],
        [PUT + 0.55, 1, "cut"],
      ],
      s: [
        [0, [0.5, 1]],
        [PUT + 0.55, [0.5, 1]],
        [PUT + 0.72, 1, "spring"],
      ],
    },
    // It slips with every landing, over the eyes at last, and then it goes.
    "hat-on": {
      o: [
        [0, 1],
        [DROP, 0, "cut"],
        [PUT, 1, "cut"],
      ],
      r: [
        [0, -3],
        [BOO - 0.02, -7, "sway"],
        [BOO + 0.12, 5, "out"],
        [BOO + 1, -3, "sway"],
        [FIRST, -3],
        [FIRST + 0.12, 7, "out"],
        [FIRST + 0.5, 4, "sway"],
        [SECOND, 4],
        [SECOND + 0.12, -5, "out"],
        [SECOND + 0.5, 6, "sway"],
        [TRY + 0.3, 9, "sway"],
        [DROP - 0.14, 14, "sway"],
        [DROP, 26, "in"],
        [PUT, -11],
        [PUT + 0.08, -17, "out"],
        [PUT + 0.4, -12, "sway"],
      ],
      x: [
        [0, 0],
        [TRY + 0.3, 0],
        [DROP - 0.14, 1.8, "sway"],
        [DROP, 4.4, "in"],
        [PUT, 0],
      ],
      y: [
        [0, 0],
        [SECOND, 0],
        [SECOND + 0.12, 1.5, "out"],
        [TRY + 0.2, 1.7],
        [TRY + 0.7, 2.8, "sway"],
        [DROP - 0.14, 2.8],
        [DROP, 3.6, "in"],
        [PUT, 0],
        [PUT + 0.08, 0.9, "out"],
        [PUT + 0.36, 0, "sway"],
      ],
      s: [
        [0, 1],
        [PUT, 1],
        [PUT + 0.07, [1.1, 0.8], "out"],
        [PUT + 0.36, 1, "spring"],
      ],
    },
    "hat-off": {
      o: [
        [0, 0],
        [DROP, 1, "cut"],
        [PUT, 0, "cut"],
      ],
      xy: (() => {
        const from = add(crown(DROP), [4.4, 3.6]);
        const fall = arc([DROP, ...from], [DROP + 0.52, ...HATS], 1.4);
        const hop = arc(
          [DROP + 0.52, ...HATS],
          [DROP + 0.72, HATS[0] + 1.2, HATS[1]],
          1.8,
        );
        const lies = [sequence(fall.x, hop.x), sequence(fall.y, hop.y)];
        const start = [HATS[0] + 1.2, HATS[1]];
        const last = crown(PUT);
        return (at) => {
          if (at < DROP) return from;
          if (at < GRAB + 0.14)
            return [valueAt(lies[0], at), valueAt(lies[1], at)];
          const hung = inBeak(at);
          const share = Math.min(1, (at - GRAB - 0.14) / 0.12);
          const close = Math.max(0, Math.min(1, (at - PUT + 0.14) / 0.14)) ** 2;
          const flown = [
            start[0] + (hung[0] - start[0]) * share,
            start[1] + (hung[1] - start[1]) * share,
          ];
          return [
            flown[0] + (last[0] - flown[0]) * close,
            flown[1] + (last[1] - flown[1]) * close,
          ];
        };
      })(),
      r: hatTurn,
    },

    ...renamed("one", {
      "": {
        ...one,
        r: [
          [0, -20],
          [COME, -20],
          [COME + 0.5, 4, "sway"],
          [FIRST - 0.26, -20, "sway"],
          [FIRST, -8, "out"],
          [FIRST + 0.14, 5, "out"],
          [FIRST + 0.42, 0, "sway"],
          [TRY + 0.14, 0],
          [TRY + 0.3, -9, "out"],
          [TRY + 0.7, 0, "sway"],
          [LEAVE + 0.38, 0],
          [LEAVE + 0.54, 9, "sway"],
          [LEAVE + 0.73, -14, "out"],
          [LEAVE + 1.26, 26, "sway"],
        ],
        // It turns round in the air, where nobody asks how.
        s: [
          [0, 1],
          [LEAVE + 0.58, 1],
          [LEAVE + 0.64, [-1, 1], "cut"],
        ],
      },
      body: {
        s: sequence([[0, 1]], land(FIRST), land(TRY + 0.62), [
          [PUT + 0.7, 1],
          [PUT + 1, [1.07, 1.09], "sway"],
          [LEAVE + 0.18, [1.07, 1.09]],
          [LEAVE + 0.44, [1.08, 0.9], "sway"],
          [LEAVE + 0.58, 1, "out"],
        ]),
      },
      far: { s: oneWings(0.02), o: seen(airs.one, true) },
      shut: { o: seen(airs.one, false) },
      open: { s: oneWings(0), o: seen(airs.one, true) },
      tail: {
        r: [
          [0, 0],
          [FIRST + 0.9, 0],
          [FIRST + 0.98, 22, "out"],
          [FIRST + 1.1, 0, "sway"],
          [DROP + 1.0, 0],
          [DROP + 1.08, 18, "out"],
          [DROP + 1.2, 0, "sway"],
        ],
      },
      head: {
        r: [
          [0, 12],
          [COME + 0.4, 12],
          [FIRST, 6, "sway"],
          [FIRST + 0.14, -6, "out"],
          [FIRST + 0.45, 0, "sway"],
          [FIRST + 0.62, 0],
          [FIRST + 0.7, -12, "out"],
          [FIRST + 1.1, -12],
          [FIRST + 1.2, 0, "out"],
          [SECOND + 0.7, 0],
          [SECOND + 0.8, 14, "out"],
          [TRY, 14],
          [TRY + 0.1, 0, "out"],
          [DROP + 0.62, 0],
          [DROP + 0.7, 26, "out"],
          [DROP + 1.0, 26],
          [DROP + 1.1, 0, "out"],
          [BACK + 0.2, 0],
          [BACK + 0.3, -10, "out"],
          [PUT + 0.2, -10],
          [PUT + 0.3, 0, "out"],
          [PUT + 0.8, 0],
          [PUT + 0.9, 13, "out"],
          [LEAVE, 13],
          [LEAVE + 0.1, 0, "out"],
        ],
      },
      ...cards([
        [FIRST + 1.14, "front"],
        [SECOND - 0.1, "side"],
        [DROP + 1.08, "front"],
        [FETCH - 0.1, "side"],
        [PUT + 0.62, "front"],
        [LEAVE + 0.2, "side"],
      ]),
    }),
    ...renamed("two", {
      "": {
        ...two,
        r: twoTilt,
        s: sequence(
          mirrored([
            [0, 1],
            [LEAVE + 0.2, 1],
          ]),
          [[LEAVE + 0.26, [1, 1], "cut"]],
        ),
      },
      body: {
        s: sequence(
          [[0, 1]],
          land(SECOND),
          land(TRY + 0.74),
          [
            [FETCH - 0.14, 1],
            [FETCH + 0.06, [1.08, 0.9], "sway"],
            [FETCH + 0.16, [0.95, 1.05], "out"],
            [FETCH + 0.4, 1, "sway"],
          ],
          land(FETCH + 0.5),
          land(BACK),
          [
            [LEAVE - 0.12, 1],
            [LEAVE + 0.06, [1.08, 0.9], "sway"],
            [LEAVE + 0.2, 1, "out"],
          ],
        ),
      },
      far: { s: twoWings(0.02), o: seen(airs.two, true) },
      shut: { o: seen(airs.two, false) },
      open: { s: twoWings(0), o: seen(airs.two, true) },
      tail: {
        r: [
          [0, 0],
          [SECOND + 0.6, 0],
          [SECOND + 0.68, 22, "out"],
          [SECOND + 0.8, 0, "sway"],
          [PUT + 0.7, 0],
          [PUT + 0.78, 22, "out"],
          [PUT + 0.9, 0, "sway"],
        ],
      },
      head: {
        r: twoHead,
      },
      ...cards([
        [SECOND + 1, "front"],
        [TRY + 0.1, "side"],
        [PUT + 0.98, "front"],
        [LEAVE - 0.3, "side"],
      ]),
    }),
  },
  loose: {
    coat: { hz: 1.7, damping: 0.2, drag: 0.1, limit: 24, hangs: true },
    tuft: { hz: 2.4, damping: 0.22, drag: 0.2, along: -90 },
    "one-tail": { hz: 3.4, damping: 0.3, drag: 0.12, limit: 30, along: 165 },
    "two-tail": { hz: 3.4, damping: 0.3, drag: 0.12, limit: 30, along: 165 },
  },
};
