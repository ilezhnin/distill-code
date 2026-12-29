// A fox hears a mouse under the snow, dives for it and comes up without.
import {
  arc,
  bits,
  blink,
  cards,
  shake,
  steps,
  sequence,
} from "../../moves.mjs";

const END = 14;
const GROUND = 30;

const PEEK = 0.5;
const UP = 1.75;
const STALK = 2.6;
const LISTEN = 4.0;
const CROUCH = 5.55;
const LEAP = 6.6;
const DIVE = 7.36;
const SINK = 8.3;
const MOUSE = 8.55;
const FACE = 10.45;
const SNEEZE = 11.6;
const LEAVE = 12.3;

const START = 64;
const STOP = 86;
const HEAP = 160;

const x = sequence(
  [
    [0, 40],
    [UP, 40],
    [UP + 0.4, START, "linear"],
    [STALK, START],
    [LISTEN, STOP, "sway"],
  ],
  [
    [LEAP - 0.3, STOP],
    [LEAP - 0.04, STOP - 4, "sway"],
    [DIVE, HEAP - 5, "linear"],
    [DIVE + 0.18, HEAP - 2, "out"],
  ],
  [
    [FACE - 0.35, HEAP - 2],
    [FACE - 0.2, HEAP - 5.4],
    [LEAVE + 0.12, HEAP - 5.4],
    [LEAVE + 0.9, 216, "linear"],
  ],
);
const feet = steps(x, {
  start: STALK,
  end: LISTEN,
  stride: 12,
  ground: 0.7,
  lift: 2.6,
  floor: GROUND,
  feet: {
    "hind-near": [-8, 0],
    "fore-near": [5, 0.33],
    "hind-far": [-4.2, 0.66],
    "fore-far": [8.6, 1],
  },
});

/** In the air the feet belong to the body. */
const air = (at, point, ease = "sway") => [at, point, ease, { on: "fox" }];
const leg = (name, { land, off, push, tuck, reach, fold, tread = [] }) => [
  air(0, tuck),
  air(UP + 0.1, push),
  [land, feet[name][0][1], "sway"],
  ...feet[name].slice(1),
  ...(name === "fore-near"
    ? [
        [LISTEN + 0.12, feet[name].at(-1)[1]],
        [LISTEN + 0.3, [STOP + 9.4, 25.2], "out"],
        [CROUCH - 0.1, [STOP + 9.4, 25.2]],
        [CROUCH + 0.12, feet[name].at(-1)[1], "sway"],
      ]
    : []),
  ...tread,
  [off, (tread.at(-1) ?? feet[name].at(-1))[1]],
  air(off + 0.12, push, "out"),
  air(LEAP + 0.42, tuck),
  air(DIVE, reach),
  ...kicks(name),
  air(FACE - 0.2, fold),
  air(LEAVE + 0.12, fold),
  air(LEAVE + 0.3, push, "out"),
  air(LEAVE + 0.65, tuck),
  air(LEAVE + 0.95, reach),
];

/** Sets a hind foot back for the jump. */
const treads = (late, [from, to]) => [
  [CROUCH + late, [STOP + from, GROUND]],
  [CROUCH + late + 0.16, [STOP + to, GROUND], "sway", { lift: 1.6 }],
];

/** Stuck up to the rump. The hind legs kick in turn, give up, and are pulled in. */
function kicks(name) {
  if (!name.startsWith("hind")) return [];
  const near = name === "hind-near";
  const [hip, late] = near ? [-7, 0] : [-5.4, 0.11];
  const [up, out] = [
    [hip - 9.2, 3.2],
    [hip - 2.6, 10.6],
  ];
  const from = DIVE + 0.24 + late;
  return [
    air(from - 0.1, up, "out"),
    ...Array.from({ length: 5 }, (_, index) =>
      air(from + index * 0.11, index % 2 ? up : out),
    ),
    air(DIVE + 0.86, near ? [hip - 6, 9] : up),
    air(SINK, near ? [hip - 6, 9] : up),
    // Round the hip, not through it.
    air(SINK + 0.1, [hip - 3, 9.4], "in"),
    air(SINK + 0.24, [1.5, 4.5], "linear"),
    air(FACE - 0.4, [1.5, 4.5]),
  ];
}

export default {
  scene: "fox",
  seconds: END,
  prefix: "winter",
  css: "shared/scenes.css",
  floor: GROUND,
  parts: {
    bank: {},
    heap: {},
    fox: {},
    tail: { in: "fox", pin: [-9, -0.6] },
    brush: { in: "tail", pin: [-8.4, 0] },
    head: { in: "fox", pin: [8.2, -3.6] },
    side: { in: "head" },
    "ear-near": { in: "side", pin: [1.2, -5.2] },
    "ear-far": { in: "side", pin: [4, -5.2] },
    eye: { in: "side", pin: [6.3, -2.6] },
    front: { in: "head", pin: [3.4, 0.4] },
    "ear-left": { in: "front", pin: [-4.6, -4.6] },
    "ear-right": { in: "front", pin: [4.6, -4.6] },
    eyes: { in: "front", pin: [0, -1.4] },
    "nose-snow": { in: "front", pin: [0, 2.6] },
    mouse: { pin: [124, 26] },
    "mouse-side": { in: "mouse" },
    "mouse-front": { in: "mouse" },
    bump: { pin: [HEAP - 1, 26.4] },
    "crumb-a": {},
    "crumb-b": {},
    "crumb-c": {},
    "crumb-d": {},
    "crumb-e": {},
    "crumb-f": {},
  },
  poses: {
    bank: {
      y: [
        [0, 8],
        [0.5, 0, "out"],
        [END - 0.7, 0],
        [END - 0.2, 8, "in"],
      ],
    },
    heap: {
      y: [
        [0, 13],
        [0.55, 0, "out"],
        [END - 0.75, 0],
        [END - 0.2, 13, "in"],
      ],
    },

    fox: {
      x,
      y: sequence(
        // Two ears, then the eyes.
        [
          [0, 58],
          [PEEK, 58],
          [PEEK + 0.22, 38.4, "out"],
          [1.24, 38.4],
          [1.36, 31.6, "out"],
          [UP - 0.2, 31.6],
          [UP - 0.03, 37, "sway"],
        ],
        [
          [UP, 37],
          [UP + 0.24, 16, "throw"],
          [UP + 0.42, 20.6, "drop"],
          [UP + 0.52, 22, "out"],
          [STALK, 20.6, "sway"],
        ],
        [
          [STALK, 20.6],
          [STALK + 0.3, 22.4, "sway"],
          [LISTEN - 0.1, 22.4],
          [LISTEN + 0.1, 20.8, "out"],
          [CROUCH, 20.8],
          [CROUCH + 0.3, 23.8, "sway"],
          [LEAP - 0.2, 23.8],
          [LEAP - 0.04, 25, "sway"],
        ],
        arc([LEAP, 0, 25], [DIVE, 0, 25], 12.6).y,
        [
          [DIVE, 25],
          [DIVE + 0.14, 33.4, "out"],
          [DIVE + 0.32, 30.8, "sway"],
          [SINK, 30.8],
          [SINK + 0.24, 38, "in"],
          [SINK + 0.4, 37.2, "sway"],
          [FACE - 0.55, 37.2],
          [FACE - 0.3, 62, "in"],
          [FACE - 0.05, 62],
          [FACE + 0.14, 29, "out"],
          [FACE + 0.32, 31.2, "sway"],
        ],
        [
          [LEAVE - 0.05, 31.2],
          [LEAVE + 0.1, 38, "sway"],
          [LEAVE + 0.45, 15.6, "throw"],
          [LEAVE + 0.95, 56, "drop"],
          [LEAVE + 1.1, 78, "linear"],
        ],
      ),
      r: sequence(
        [
          [0, -30],
          [UP - 0.03, -30],
          [UP + 0.24, -8, "sway"],
          [UP + 0.42, 9, "sway"],
          [UP + 0.66, 0, "sway"],
          [STALK, 0],
          [STALK + 0.3, 3, "sway"],
          [LISTEN - 0.1, 3],
          [LISTEN + 0.1, -4, "out"],
          [CROUCH, -4],
          [CROUCH + 0.3, 8, "sway"],
        ],
        shake(CROUCH + 0.36, LEAP - 0.22, {
          hz: 4.6,
          amount: 2.6,
          around: 8,
          grow: 0.2,
          fade: 0.2,
        }),
        [
          [LEAP - 0.2, 8],
          [LEAP - 0.04, 3, "sway"],
          [LEAP + 0.1, -25, "out"],
          [LEAP + 0.34, -4, "sway"],
          [DIVE - 0.08, 62, "sway"],
          [DIVE + 0.16, 82, "out"],
          [DIVE + 0.4, 78, "sway"],
        ],
        [
          [FACE - 0.55, 78],
          [FACE - 0.3, 78],
          [FACE - 0.2, -64],
          [LEAVE + 0.1, -64],
          [LEAVE + 0.45, -8, "sway"],
          [LEAVE + 0.95, 66, "sway"],
        ],
      ),
    },
    head: {
      x: [
        [0, 0],
        [STALK, 0],
        [STALK + 0.3, 1.4, "sway"],
        [LISTEN - 0.1, 1.4],
        [LISTEN + 0.1, 0, "out"],
      ],
      y: [
        [0, 0],
        [STALK, 0],
        [STALK + 0.3, 2.6, "sway"],
        [LISTEN - 0.1, 2.6],
        [LISTEN + 0.1, -0.8, "out"],
        [CROUCH, -0.8],
        [CROUCH + 0.3, 1.6, "sway"],
        [LEAP, 1.6],
        [LEAP + 0.2, 0, "sway"],
      ],
      r: sequence(
        [
          [0, 30],
          [UP - 0.03, 30],
          [UP + 0.24, 14, "sway"],
          [UP + 0.44, -4, "sway"],
          [STALK, 0, "sway"],
          [STALK + 0.3, 9, "sway"],
          [LISTEN - 0.1, 9],
          [LISTEN + 0.02, -4, "out"],
        ],
        // Cocks its head to one side and to the other.
        [
          [LISTEN + 0.38, -4],
          [LISTEN + 0.52, -14, "out"],
          [LISTEN + 0.92, -14],
          [LISTEN + 1.08, 20, "out"],
          [LISTEN + 1.42, 20],
          [LISTEN + 1.52, 14, "out"],
        ],
        [
          [CROUCH, 14],
          [CROUCH + 0.3, 4, "sway"],
          [LEAP - 0.04, 4],
          [LEAP + 0.1, 30, "sway"],
          [LEAP + 0.34, 26, "sway"],
          [DIVE - 0.08, 4, "sway"],
        ],
        [
          [FACE - 0.3, 4],
          [FACE - 0.2, 64],
          [FACE + 0.7, 64],
        ],
        shake(SNEEZE, SNEEZE + 0.5, {
          hz: 7,
          amount: -15,
          around: 64,
          grow: 0.15,
          fade: 0.4,
        }),
        [
          [LEAVE + 0.1, 64],
          [LEAVE + 0.45, 16, "sway"],
          [LEAVE + 0.95, 0, "sway"],
        ],
      ),
    },
    ...cards([
      [LISTEN + 0.4, "front"],
      [LISTEN + 1.42, "side"],
      [FACE - 0.4, "front"],
      [LEAVE - 0.05, "side"],
    ]),
    eye: { s: [[0, 1], ...blink(1.52), ...blink(3.3)] },
    eyes: {
      s: [
        [0, 1],
        ...blink(LISTEN + 0.8),
        ...blink(FACE + 0.42),
        ...blink(FACE + 0.66),
        [SNEEZE - 0.02, 1],
        [SNEEZE + 0.03, [1.15, 0.12], "out"],
        [SNEEZE + 0.5, [1.15, 0.12]],
        [SNEEZE + 0.58, 1, "out"],
      ],
    },
    "ear-near": {
      r: [
        [0, 0],
        [0.86, 0],
        [0.92, 24, "out"],
        [1.0, 0, "sway"],
        [STALK, 0],
        [STALK + 0.3, 8, "sway"],
        [LISTEN + 0.05, 8],
        [LISTEN + 0.14, -8, "out"],
        [CROUCH, 0, "sway"],
        [CROUCH + 0.3, -18, "sway"],
        [LEAP, -18],
        [LEAP + 0.16, -58, "out"],
        [LEAP + 0.42, -58],
        [DIVE - 0.12, -92, "sway"],
        [LEAVE, 0],
        [LEAVE + 0.1, 0],
        [LEAVE + 0.3, -50, "out"],
      ],
    },
    "ear-far": {
      r: [
        [0, 0],
        [1.02, 0],
        [1.08, -20, "out"],
        [1.16, 0, "sway"],
        [STALK, 0],
        [STALK + 0.3, 8, "sway"],
        [LISTEN + 0.08, 8],
        [LISTEN + 0.18, -2, "out"],
        [CROUCH, 0, "sway"],
        [CROUCH + 0.3, -14, "sway"],
        [LEAP, -14],
        [LEAP + 0.18, -52, "out"],
        [LEAP + 0.42, -52],
        [DIVE - 0.12, -88, "sway"],
        [LEAVE, 0],
        [LEAVE + 0.1, 0],
        [LEAVE + 0.3, -44, "out"],
      ],
    },
    // One ear stands up, and then the other one remembers.
    "ear-left": {
      r: [
        [0, 0],
        [FACE - 0.4, 0],
        [FACE - 0.3, -62],
        [FACE + 0.34, -62],
        [FACE + 0.46, 0, "spring"],
      ],
    },
    "ear-right": {
      r: [
        [0, 0],
        [FACE - 0.4, 0],
        [FACE - 0.3, 62],
        [FACE + 0.78, 62],
        [FACE + 0.9, 0, "spring"],
      ],
    },
    "nose-snow": {
      o: [
        [0, 0],
        [FACE - 0.4, 1, "cut"],
      ],
      x: [
        [0, 0],
        [SNEEZE + 0.2, 0],
        [SNEEZE + 0.6, 15, "linear"],
      ],
      y: [
        [0, 0],
        [SNEEZE + 0.2, 0],
        [SNEEZE + 0.32, -4, "throw"],
        [SNEEZE + 0.66, 24, "drop"],
      ],
      r: [
        [0, 0],
        [SNEEZE + 0.2, 0],
        [SNEEZE + 0.66, 160, "linear"],
      ],
    },
    tail: {
      r: sequence(
        [
          [0, 0],
          [UP, 0],
          [STALK, 10, "sway"],
          [STALK + 0.3, -4, "sway"],
          [LISTEN, -4],
          [LISTEN + 0.2, 12, "sway"],
          [CROUCH, 12],
          [CROUCH + 0.3, 22, "sway"],
        ],
        shake(CROUCH + 0.4, LEAP - 0.1, {
          hz: 2.3,
          amount: 16,
          around: 20,
          grow: 0.2,
          fade: 0.2,
        }),
        [
          [LEAP, 10],
          [LEAP + 0.3, 6, "sway"],
          [DIVE - 0.16, -6, "sway"],
          [DIVE, 0],
          [DIVE + 0.2, 36, "out"],
          [DIVE + 0.42, 26, "sway"],
          [SINK, 26],
          [SINK + 0.34, -8, "sway"],
          [MOUSE + 1.18, -8],
          [MOUSE + 1.26, 18, "out"],
          [MOUSE + 1.42, -8, "sway"],
        ],
      ),
    },
    brush: {
      r: [
        [0, 14],
        [STALK, 14],
        [STALK + 0.3, 8, "sway"],
        [LISTEN, 8],
        [LISTEN + 0.2, 20, "sway"],
        [LEAP, 14, "sway"],
        [SINK, 14],
        [SINK + 0.4, -26, "sway"],
      ],
    },

    // Something moves under the snow.
    bump: {
      y: [
        [0, 8],
        [LISTEN - 0.42, 8],
        [LISTEN - 0.28, 0, "spring"],
        [LISTEN + 0.1, 0],
        [LISTEN + 0.3, 4, "sway"],
        [LISTEN + 0.98, 4],
        [LISTEN + 1.1, -0.4, "spring"],
        [LISTEN + 1.7, 0.4],
        [CROUCH + 0.7, 3.4, "sway"],
        [DIVE - 0.5, 3.4],
        [DIVE - 0.3, 8, "in"],
      ],
      x: sequence(
        [[0, 0]],
        shake(LISTEN - 0.4, LISTEN + 0.2, { hz: 5, amount: 1.6 }),
        shake(LISTEN + 1.0, LISTEN + 1.7, { hz: 5, amount: -1.8 }),
        [
          [CROUCH + 0.4, 0],
          [CROUCH + 0.8, -6, "sway"],
        ],
      ),
    },
    mouse: {
      y: [
        [0, 16],
        [MOUSE, 16],
        [MOUSE + 0.16, 5, "out"],
        [MOUSE + 0.42, 5],
        [MOUSE + 0.56, -0.6, "out"],
        [MOUSE + 0.7, 0, "sway"],
        [MOUSE + 1.58, 0],
        [MOUSE + 1.63, -1.4, "out"],
        [MOUSE + 1.78, 16, "in"],
      ],
      r: [
        [0, 0],
        [MOUSE + 0.6, 0],
        [MOUSE + 0.72, -8, "out"],
        [MOUSE + 0.98, -8],
        [MOUSE + 1.06, 0, "sway"],
        [MOUSE + 1.2, 0],
        [MOUSE + 1.28, 9, "out"],
        [MOUSE + 1.54, 9],
        [MOUSE + 1.6, 0, "out"],
      ],
    },
    ...mouseCards(),

    "crumb-a": bits([
      [DIVE + 0.03, 153, 17, 134, DIVE + 0.74],
      [FACE + 0.02, 152, 12, 141, FACE + 0.6],
    ]),
    "crumb-b": bits([
      [DIVE + 0.02, 163, 22, 180, DIVE + 0.84],
      [FACE + 0.03, 168, 13, 180, FACE + 0.62],
      [LEAVE + 0.2, 176, 9, 188, LEAVE + 0.7],
    ]),
    "crumb-c": bits([
      [DIVE + 0.05, 150, 10, 142, DIVE + 0.56],
      [SNEEZE + 0.12, 153, 12, 143, SNEEZE + 0.6],
    ]),
    "crumb-d": bits([
      [DIVE + 0.04, 166, 13, 174, DIVE + 0.62],
      [SNEEZE + 0.2, 169, 14, 181, SNEEZE + 0.74],
      [LEAVE + 0.24, 172, 12, 180, LEAVE + 0.8],
    ]),
    "crumb-e": bits([
      [DIVE + 0.03, 157, 26, 147, DIVE + 0.92],
      [FACE + 0.05, 156, 16, 148, FACE + 0.7],
    ]),
    "crumb-f": bits([
      [DIVE + 0.06, 161, 15, 168, DIVE + 0.66],
      [FACE + 0.04, 164, 9, 172, FACE + 0.5],
      [LEAVE + 0.16, 180, 7, 186, LEAVE + 0.58],
    ]),
  },
  legs: {
    "hind-far": {
      in: "fox",
      hip: [-5.4, 2],
      bones: [5, 4.6],
      bend: -1,
      foot: leg("hind-far", {
        land: UP + 0.5,
        off: LEAP + 0.02,
        push: [-14, 5],
        tuck: [-6.4, 9],
        reach: [-12.8, 7.2],
        fold: [-10, 7],
        tread: treads(0.4, [-4.2, -10]),
      }),
    },
    "hind-near": {
      in: "fox",
      hip: [-7, 2],
      bones: [5, 4.6],
      bend: -1,
      foot: leg("hind-near", {
        land: UP + 0.54,
        off: LEAP + 0.01,
        push: [-15.4, 4],
        tuck: [-9, 9],
        reach: [-15, 6],
        fold: [-12, 6],
        tread: treads(0.12, [-8, -12]),
      }),
    },
    "fore-far": {
      in: "fox",
      hip: [7.4, 2],
      bones: [5, 4.6],
      bend: 1,
      foot: leg("fore-far", {
        land: UP + 0.42,
        off: LEAP - 0.02,
        push: [11, 8.6],
        tuck: [14.6, 5.4],
        reach: [16, 1],
        fold: [0, 6],
      }),
    },
    "fore-near": {
      in: "fox",
      hip: [5.6, 2],
      bones: [5, 4.6],
      bend: 1,
      foot: leg("fore-near", {
        land: UP + 0.45,
        off: LEAP - 0.04,
        push: [8, 9.4],
        tuck: [12.6, 7],
        reach: [14, 2],
        fold: [-1.4, 7],
      }),
    },
  },
  loose: {
    tail: { hz: 2.4, damping: 0.36, drag: 0.09, limit: 30 },
    brush: { hz: 2, damping: 0.3, drag: 0.08, limit: 34 },
  },
};

function mouseCards() {
  const { side, front } = cards([
    [MOUSE + 1.1, "front"],
    [MOUSE + 1.56, "side"],
  ]);
  return { "mouse-side": side, "mouse-front": front };
}
