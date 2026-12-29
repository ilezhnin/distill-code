// A maple key comes down, waits for the rain, becomes a small tree and passes the key on.
import { arc, bits, shake, sequence, valueAt } from "../../moves.mjs";

const END = 15;
const SOIL = 29.6;
const PLACE = 128;

const START = 0.4;
const STICK = 3.4;
const DROP = 4.9;
const WAKE = 5.75;
const POP = [6.25, 7.35, 8.5];
const FRUIT = 9.5;
const GO = 11.1;
/** Where and when the new key sticks, and when the set is lowered. */
const FAR = { x: 236, y: 31 };
const LANDS = GO + 1.7;
const DOWN = LANDS + 0.65;

const smooth = (a, b, at) => {
  const share = Math.min(1, Math.max(0, (at - a) / (b - a)));
  return share * share * (3 - 2 * share);
};

/** A blade that goes round, seen from the side. It ends where it began. */
const blade = (from, to, turns) => (at) => {
  if (at <= from || at >= to) return [1, 1];
  const share = (at - from) / (to - from);
  const wide = Math.cos(share * turns * 2 * Math.PI);
  return [wide, 1 - 0.28 * smooth(0, 0.12, share) * smooth(1, 0.88, share)];
};

/** It comes down in two wide swings, and a breath of air holds it up once more. */
const comes = {
  x: [
    [0, 212],
    [START, 212],
    [START + 1.35, 104, "sway"],
    [START + 2.2, 137, "sway"],
    [STICK, PLACE + 0.4, "sway"],
  ],
  y: [
    [0, -12],
    [START, -12],
    [START + 0.5, 5.5, "out"],
    [START + 1.25, 9.5, "sway"],
    [START + 1.95, 4.5, "sway"],
    [STICK - 0.02, SOIL - 1.6, "in"],
    [STICK + 0.05, SOIL + 0.6, "out"],
    [STICK + 0.2, SOIL, "sway"],
  ],
};
/** Nut down, wing up, and it rings like a knife. */
const STANDS = -62;
const nods = (at, degrees) => [
  [at, STANDS],
  [at + 0.07, STANDS + degrees, "out"],
  [at + 0.24, STANDS - degrees * 0.6, "sway"],
  [at + 0.42, STANDS + degrees * 0.32, "sway"],
  [at + 0.62, STANDS, "sway"],
];
/** The sprout lifts the husk like a hat, and throws it off when the leaves open. */
const [RISE, OPEN, CROWN] = POP;
const off = arc(
  [OPEN + 0.12, PLACE - 1.5, SOIL - 10],
  [OPEN + 0.84, PLACE - 38, 46],
  9,
);

const HIGH = [7.4, 12.6, 16.2];
/** Each spurt: it gathers itself, shoots up past the mark and settles. */
const height = sequence(
  [
    [0, 0],
    [RISE, 0],
    [RISE + 0.5, HIGH[0], "spring"],
  ],
  [
    [OPEN - 0.24, HIGH[0]],
    [OPEN, HIGH[0] - 1.7, "out"],
    [OPEN + 0.5, HIGH[1], "spring"],
  ],
  [
    [CROWN - 0.26, HIGH[1]],
    [CROWN, HIGH[1] - 2.4, "out"],
    [CROWN + 0.56, HIGH[2], "spring"],
  ],
);
const up = (share) => height.map(([at, px, ease]) => [at, -px * share, ease]);
/** A leaf that springs open from its folded state. */
const opens = (at, folded, size = 1) => ({
  r: [
    [0, folded],
    [at, folded],
    [at + 0.6, 0, "spring"],
  ],
  s: [
    [0, 0.01],
    [at, 0.01],
    [at + 0.44, size, "spring"],
  ],
});

/** The tree leans against the wind, is let go, and swings out. */
const sways = sequence(
  [
    [0, 0],
    [RISE, 0],
    [RISE + 0.14, -7, "out"],
    [RISE + 0.44, 4, "sway"],
    [RISE + 0.76, 0, "sway"],
  ],
  [
    [OPEN, 0],
    [OPEN + 0.16, 7, "out"],
    [OPEN + 0.5, -4, "sway"],
    [OPEN + 0.84, 0, "sway"],
  ],
  [
    [CROWN, 0],
    [CROWN + 0.18, -5, "out"],
    [CROWN + 0.56, 3.4, "sway"],
    [CROWN + 0.96, 0, "sway"],
  ],
  [
    [GO - 1.05, 0],
    [GO - 0.5, -9, "sway"],
    [GO - 0.2, -11, "sway"],
    [GO + 0.08, 12, "in"],
    [GO + 0.2, 15, "out"],
    [GO + 0.64, -7, "sway"],
    [GO + 1.1, 4, "sway"],
    [GO + 1.56, -2, "sway"],
    [GO + 2.04, 0, "sway"],
  ],
);

/** Where the new key hangs, from the top of the trunk, and where that is on the stage
 * when the wind takes it. */
const HANGS = [8.8, 0.6];
const lean = (valueAt(sways, GO) * Math.PI) / 180;
const [u, v] = [HANGS[0], HANGS[1] - HIGH[2] + 2];
const [X, Y] = [
  PLACE + u * Math.cos(lean) - v * Math.sin(lean),
  SOIL + 0.6 + u * Math.sin(lean) + v * Math.cos(lean),
];
/** Bank, tree and key leave as a piece of scenery does: a jerk up, and down behind the edge. */
const lowered = (rest) => [
  [DOWN, rest],
  [DOWN + 0.14, rest - 1.6, "out"],
  [DOWN + 0.6, rest + 40, "in"],
];

export default {
  scene: "maple-key",
  seconds: END,
  prefix: "earth",
  floor: SOIL,
  parts: {
    bank: {},
    plant: { pin: [PLACE, SOIL + 0.6] },
    stem: { in: "plant" },
    trunk: { in: "plant" },
    low: { in: "plant" },
    "low-left": { in: "low" },
    "low-right": { in: "low" },
    mid: { in: "plant" },
    "mid-left": { in: "mid" },
    "mid-right": { in: "mid", pin: [0.3, -1.8] },
    top: { in: "plant" },
    "top-left": { in: "top" },
    "top-right": { in: "top", pin: [0.2, 0.4] },
    "top-tip": { in: "top" },
    limb: { in: "top" },
    fruit: { in: "top", pin: HANGS },
    husk: {},
    "husk-spin": { in: "husk" },
    fresh: {},
    "fresh-spin": { in: "fresh" },
    drop: {},
    "splash-a": {},
    "splash-b": {},
    "splash-c": {},
    "crumb-a": {},
    "crumb-b": {},
    "crumb-c": {},
  },
  poses: {
    bank: {
      y: sequence(
        [
          [0, 9],
          [0.55, 0, "out"],
        ],
        lowered(0),
      ),
    },

    husk: {
      x: sequence(
        comes.x,
        [
          [RISE, PLACE + 0.4],
          [RISE + 0.4, PLACE - 1.5, "sway"],
        ],
        off.x,
      ),
      y: sequence(
        comes.y,
        [
          [RISE, SOIL],
          [RISE + 0.5, SOIL - 8.6, "spring"],
          [OPEN - 0.24, SOIL - 8.6],
          [OPEN, SOIL - 7, "out"],
          [OPEN + 0.12, SOIL - 10, "in"],
        ],
        off.y,
      ),
      r: sequence(
        [
          [0, -8],
          [START + 0.7, -13, "sway"],
          [START + 1.35, 4, "sway"],
          [START + 2.2, 12, "sway"],
          [STICK - 0.3, -4, "sway"],
          [STICK, STANDS - 6, "in"],
        ],
        shake(STICK + 0.02, STICK + 0.95, {
          hz: 6,
          amount: 11,
          around: STANDS,
        }),
        nods(DROP, 24),
        shake(WAKE, RISE - 0.04, {
          hz: 9,
          amount: 5,
          around: STANDS,
          grow: 0.5,
          fade: 0,
        }),
        [
          [RISE + 0.18, -96, "out"],
          [RISE + 0.5, -116, "sway"],
          [OPEN - 0.24, -112],
          [OPEN + 0.12, -128, "sway"],
          [OPEN + 0.84, -470, "linear"],
        ],
      ),
      o: [
        [0, 0],
        [START, 1, "cut"],
      ],
    },
    "husk-spin": { s: blade(START, STICK - 0.12, 7) },

    drop: {
      x: [[0, PLACE + 5]],
      y: [
        [0, -14],
        [DROP - 0.46, -14],
        [DROP, SOIL - 9, "drop"],
      ],
      s: [
        [0, [0.9, 1.1]],
        [DROP - 0.3, [0.9, 1.1]],
        [DROP, [0.78, 1.3], "in"],
      ],
      o: [
        [0, 0],
        [DROP - 0.46, 1, "cut"],
        [DROP, 0, "cut"],
      ],
    },
    "splash-a": bits([[DROP, PLACE + 5, 5, PLACE - 9, DROP + 0.5]], {
      from: SOIL - 9,
    }),
    "splash-b": bits([[DROP, PLACE + 5, 8, PLACE + 12, DROP + 0.56]], {
      from: SOIL - 9,
    }),
    "splash-c": bits([[DROP, PLACE + 5, 3.4, PLACE + 21, DROP + 0.46]], {
      from: SOIL - 9,
    }),
    "crumb-a": bits(
      [
        [STICK, PLACE - 1, 6, PLACE - 14, STICK + 0.5],
        [RISE, PLACE - 1, 7, PLACE - 15, RISE + 0.52],
        [CROWN, PLACE - 2, 6, PLACE - 17, CROWN + 0.5],
      ],
      { from: SOIL },
    ),
    "crumb-b": bits(
      [
        [STICK, PLACE + 2, 4, PLACE + 13, STICK + 0.44],
        [WAKE + 0.2, PLACE + 1, 3, PLACE + 7, WAKE + 0.5],
        [CROWN, PLACE + 2, 8, PLACE + 16, CROWN + 0.56],
        [LANDS, FAR.x + 1, 4, FAR.x + 12, LANDS + 0.44],
      ],
      { from: SOIL },
    ),
    "crumb-c": bits(
      [
        [RISE, PLACE + 1, 5, PLACE + 11, RISE + 0.46],
        [OPEN, PLACE + 1, 4, PLACE + 12, OPEN + 0.44],
        [LANDS, FAR.x - 1, 6, FAR.x - 13, LANDS + 0.5],
      ],
      { from: SOIL },
    ),

    plant: { r: sways, y: sequence([[0, 0]], lowered(0)) },
    stem: {
      s: height.map(([at, px, ease]) => [
        at,
        [
          at <= RISE ? 0.6 : at <= OPEN + 0.5 ? 1 : 1.25,
          Math.max(0.01, px / HIGH[2]),
        ],
        ease,
      ]),
    },
    // Bark creeps up from the ground.
    trunk: {
      s: [
        [0, [0.3, 0.01]],
        [CROWN + 0.05, [0.3, 0.01]],
        [CROWN + 0.75, [1, 1], "out"],
      ],
    },
    low: { y: up(0.9).map(([at, y, ease]) => [at, Math.max(y, -6.6), ease]) },
    "low-left": {
      r: [
        [0, 66],
        [RISE, 66],
        [OPEN + 0.06, 58],
        [OPEN + 0.62, 0, "spring"],
        [CROWN, 0],
        [CROWN + 0.5, -16, "sway"],
      ],
      s: [
        [0, 0.01],
        [RISE + 0.04, 0.01],
        [RISE + 0.46, 0.86, "spring"],
        [OPEN, 0.86],
        [OPEN + 0.5, 1, "spring"],
        [CROWN, 1],
        [CROWN + 0.5, 0.8, "sway"],
      ],
    },
    "low-right": {
      r: [
        [0, -66],
        [RISE, -66],
        [OPEN + 0.12, -58],
        [OPEN + 0.68, 0, "spring"],
        [CROWN, 0],
        [CROWN + 0.5, 16, "sway"],
      ],
      s: [
        [0, 0.01],
        [RISE + 0.08, 0.01],
        [RISE + 0.5, 0.86, "spring"],
        [OPEN, 0.86],
        [OPEN + 0.5, 1, "spring"],
        [CROWN, 1],
        [CROWN + 0.5, 0.8, "sway"],
      ],
    },
    mid: { y: up(0.62) },
    "mid-left": opens(CROWN + 0.2, 46),
    "mid-right": opens(CROWN + 0.28, -46),
    top: { y: up(1) },
    "top-left": {
      r: [
        [0, 44],
        [OPEN + 0.16, 44],
        [OPEN + 0.7, 16, "spring"],
        [CROWN + 0.06, 24, "sway"],
        [CROWN + 0.66, 0, "spring"],
      ],
      s: [
        [0, 0.01],
        [OPEN + 0.12, 0.01],
        [OPEN + 0.56, 0.74, "spring"],
        [CROWN, 0.7, "sway"],
        [CROWN + 0.5, 1, "spring"],
      ],
    },
    "top-right": {
      r: [
        [0, -44],
        [OPEN + 0.22, -44],
        [OPEN + 0.76, -16, "spring"],
        [CROWN + 0.1, -24, "sway"],
        [CROWN + 0.7, 0, "spring"],
      ],
      s: [
        [0, 0.01],
        [OPEN + 0.18, 0.01],
        [OPEN + 0.62, 0.74, "spring"],
        [CROWN, 0.7, "sway"],
        [CROWN + 0.54, 1, "spring"],
      ],
    },
    "top-tip": opens(CROWN + 0.36, 20),
    limb: opens(CROWN + 0.24, 40),
    fruit: {
      s: [
        [0, 0.01],
        [FRUIT, 0.01],
        [FRUIT + 0.55, 1, "spring"],
      ],
      o: [
        [0, 1],
        [GO, 0, "cut"],
      ],
    },

    // The wind lifts it, it comes back in one swing and sticks as the first one did.
    fresh: {
      x: [
        [0, X],
        [GO, X],
        [GO + 1.02, FAR.x + 15, "sway"],
        [LANDS, FAR.x, "sway"],
      ],
      y: sequence(
        [
          [0, Y],
          [GO, Y],
          [GO + 0.42, Y - 6, "out"],
          [GO + 1.08, 15, "sway"],
          [LANDS - 0.02, FAR.y - 1.6, "in"],
          [LANDS + 0.05, FAR.y + 0.6, "out"],
          [LANDS + 0.2, FAR.y, "sway"],
        ],
        lowered(FAR.y),
      ),
      r: sequence(
        [
          [0, 74],
          [GO, 74],
          [GO + 0.36, -12, "sway"],
          [GO + 1.02, 12, "sway"],
          [LANDS - 0.3, -4, "sway"],
          [LANDS, STANDS - 6, "in"],
        ],
        shake(LANDS + 0.02, LANDS + 0.62, {
          hz: 6,
          amount: 11,
          around: STANDS,
        }),
      ),
      o: [
        [0, 0],
        [GO, 1, "cut"],
      ],
    },
    "fresh-spin": { s: blade(GO + 0.12, LANDS - 0.12, 5) },
  },
  loose: {
    "top-left": { hz: 2.6, damping: 0.24, drag: 0.5, limit: 26, along: -140 },
    "top-right": { hz: 2.8, damping: 0.24, drag: 0.5, limit: 26, along: -34 },
    "top-tip": { hz: 3, damping: 0.24, drag: 0.4, limit: 22, along: -84 },
    "mid-left": { hz: 2.7, damping: 0.24, drag: 0.4, limit: 22, along: -160 },
    "mid-right": { hz: 2.9, damping: 0.24, drag: 0.4, limit: 22, along: -20 },
    fruit: {
      hz: 1.9,
      damping: 0.16,
      drag: 0.5,
      limit: 38,
      along: 90,
      hangs: true,
    },
  },
};
