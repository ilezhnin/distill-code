// A young turtle digs itself out and rows for the sea. The first wave is a no.
import { bits, blink, shake, sequence } from "../../moves.mjs";

const END = 15;
/** The top of the beach, where he rows. */
const SAND = 28;
const NEST = 84;
/** From the middle of the turtle down to the sand. */
const BELLY = 4.6;

const DIG = 0.95;
const HEAD = 1.75;
const HEAVE = [3.1, 3.72];
const ROW = 4.7;
const STROKE = 0.56;
const SEES = 7.05;
const HIT = 7.9;
const WAKES = 9.4;
const SHAKE = 10.05;
const AGAIN = 10.75;
const HURRY = 0.42;
const MEET = 12.05;

/** Strokes: reach, pull, glide. Every pull carries him `px` further. */
const strokes = (start, count, beat, from, px) => {
  const keys = { x: [], y: [], r: [], fore: [], hind: [], head: [] };
  for (let stroke = 0; stroke < count; stroke++) {
    const at = start + stroke * beat;
    const x = from + stroke * px;
    keys.x.push([at + beat * 0.28, x], [at + beat * 0.92, x + px, "out"]);
    keys.y.push(
      [at + beat * 0.28, 0.5, "sway"],
      [at + beat * 0.55, -1.5, "out"],
      [at + beat * 0.95, 0, "in"],
    );
    keys.r.push(
      [at + beat * 0.28, 4, "sway"],
      [at + beat * 0.55, -5, "out"],
      [at + beat * 0.95, 0, "sway"],
    );
    keys.fore.push(
      [at + beat * 0.26, -78, "sway"],
      [at + beat * 0.8, 54, "sway"],
    );
    keys.hind.push(
      [at + beat * 0.26, 34, "sway"],
      [at + beat * 0.8, -30, "sway"],
    );
    keys.head.push(
      [at + beat * 0.28, 5, "sway"],
      [at + beat * 0.6, -7, "out"],
      [at + beat * 0.98, 0, "sway"],
    );
  }
  return keys;
};
const FIRST = NEST + 8;
const walk = strokes(ROW, 4, STROKE, FIRST, 9);
const far = FIRST + 36;
const BACK = NEST + 6;
const run = strokes(AGAIN, 3, HURRY, BACK, 10.4);
const near = BACK + 31.2;

const TURN = -360;
/** Wing beats under water: slow up, quick down. The near flipper keeps below his face. */
const swims = (start, beats, beat, reach, pull) =>
  Array.from({ length: beats }, (_, index) => [
    [start + index * beat, reach, "sway"],
    [start + (index + 0.46) * beat, pull, "sway"],
  ]).flat();

/** The sea rests as a low sheet on the right, rises, runs up the beach and goes back. */
const REST = 206;
const tide = {
  x: [
    [0, REST + 6],
    [1.6, REST - 3, "sway"],
    [3.4, REST + 5, "sway"],
    [5.2, REST - 4, "sway"],
    [SEES - 0.5, REST + 8, "sway"],
    [HIT, 134, "in"],
    [HIT + 0.95, 74, "out"],
    [HIT + 1.1, 74],
    [HIT + 2.35, REST + 4, "sway"],
    [AGAIN - 0.1, REST - 2, "sway"],
    [AGAIN + 0.35, REST + 8, "sway"],
    [MEET, 130, "in"],
    [MEET + 0.7, 88, "out"],
    [MEET + 0.85, 88],
    [MEET + 2.2, REST + 2, "sway"],
    [END, REST - 2, "sway"],
  ],
  s: [
    [0, [1, 0.36]],
    [SEES - 0.5, [1, 0.32]],
    [HIT - 0.1, [1, 1.02], "sway"],
    [HIT + 0.3, [1, 0.96], "sway"],
    [HIT + 0.95, [1.04, 0.4], "sway"],
    [HIT + 2.35, [1, 0.36], "sway"],
    [AGAIN + 0.35, [1, 0.32], "sway"],
    [MEET - 0.1, [1, 1.14], "sway"],
    [MEET + 0.5, [1, 1], "sway"],
    [MEET + 1.4, [1, 0.88], "sway"],
    [MEET + 2.3, [1, 0.38], "sway"],
  ],
};
/** The last key stays at the end: CSS drops what comes after it. */
const later = (keys, seconds, shift) =>
  keys.map(([at, x, ease]) => [
    at ? Math.min(END, at + seconds) : 0,
    x + shift,
    ease,
  ]);

/** He leaves his prints until the sea takes them. */
const print = (stroke) => ({
  o: [
    [0, 0],
    [ROW + (stroke + 0.6) * STROKE, 1, "cut"],
    [HIT + 0.55, 0, "cut"],
  ],
});

export default {
  scene: "hatchling",
  seconds: END,
  prefix: "earth",
  floor: SAND,
  parts: {
    "tide-back": { pin: [0, 34] },
    turtle: { pin: [0, SAND - BELLY] },
    roll: { in: "turtle" },
    body: { in: "roll", pin: [0, BELLY] },
    "fore-far": { in: "body", pin: [4.6, -3.2] },
    "hind-far": { in: "body", pin: [-5.4, -2.2] },
    head: { in: "body", pin: [6, -4.2] },
    star: { in: "head", pin: [2.2, -4.6] },
    eye: { in: "head", pin: [3.7, -1.7] },
    "hind-near": { in: "body", pin: [-6.6, -2] },
    "fore-near": { in: "body", pin: [3.2, -2.9] },
    beach: {},
    "print-a": { pin: [FIRST + 1, SAND + 2.2] },
    "print-b": { pin: [FIRST + 10, SAND + 2.2] },
    "print-c": { pin: [FIRST + 19, SAND + 2.3] },
    "print-d": { pin: [FIRST + 28, SAND + 2.4] },
    mound: { pin: [NEST, SAND + 0.8] },
    "lost-star": {},
    "tide-front": { pin: [0, 34] },
    "crumb-a": {},
    "crumb-b": {},
    "crumb-c": {},
    "crumb-d": {},
    "foam-a": {},
    "foam-b": {},
    "foam-c": {},
  },
  poses: {
    beach: {
      y: [
        [0, 9],
        [0.5, 0, "out"],
      ],
    },
    mound: {
      y: [
        [0, 9],
        [0.5, 0, "out"],
      ],
      x: sequence(
        [[0, 0]],
        shake(DIG, DIG + 0.55, { hz: 7, amount: 0.8, grow: 0.5, fade: 0.3 }),
      ),
      s: [
        [0, 1],
        [DIG, 1],
        [DIG + 0.3, [1.02, 1.16], "sway"],
        [DIG + 0.55, 1, "sway"],
        [HEAD - 0.05, [1.04, 1.24], "sway"],
        [HEAD + 0.12, [1.12, 0.86], "out"],
        [HEAVE[0], [1.12, 0.8]],
        [HEAVE[0] + 0.2, [1.3, 0.56], "out"],
        [HEAVE[1], [1.3, 0.5]],
        [HEAVE[1] + 0.3, [1.5, 0.3], "sway"],
      ],
    },
    "print-a": print(0),
    "print-b": print(1),
    "print-c": print(2),
    "print-d": print(3),

    turtle: {
      x: sequence(
        [
          [0, NEST],
          [HEAVE[0], NEST],
          [HEAVE[0] + 0.24, NEST + 2.4, "out"],
          [HEAVE[1], NEST + 2.4],
          [HEAVE[1] + 0.34, FIRST, "out"],
          [ROW, FIRST],
        ],
        walk.x,
        [
          [HIT, far],
          [HIT + 0.14, far - 3, "in"],
          [HIT + 1, BACK - 2, "out"],
          [HIT + 1.2, BACK - 2],
          [HIT + 1.8, BACK, "sway"],
          [AGAIN, BACK],
        ],
        run.x,
        [
          [MEET + 0.06, near],
          [MEET + 0.4, near + 3, "sway"],
          [MEET + 1, near + 34, "in"],
          [MEET + 1.95, 226, "linear"],
        ],
      ),
      y: sequence(
        [
          [0, 17],
          [HEAD - 0.02, 17],
          [HEAD + 0.42, 8, "spring"],
          [HEAVE[0] - 0.16, 8],
          [HEAVE[0], 9, "sway"],
          [HEAVE[0] + 0.24, 4, "out"],
          [HEAVE[1] - 0.14, 4],
          [HEAVE[1], 5, "sway"],
          [HEAVE[1] + 0.2, -2.4, "throw"],
          [HEAVE[1] + 0.36, 0, "drop"],
        ],
        [
          [HIT, 0],
          [HIT + 0.34, -7, "out"],
          [HIT + 0.76, -4.4, "sway"],
          [HIT + 1.04, 0, "drop"],
        ],
        [
          [MEET, 0],
          [MEET + 0.36, -6.4, "sway"],
          [MEET + 0.86, 0.6, "sway"],
          [MEET + 1.16, -0.6, "sway"],
          [MEET + 1.46, 1.2, "sway"],
          [MEET + 1.95, 26, "in"],
        ],
      ),
    },
    roll: {
      r: [
        [0, -46],
        [HEAVE[0], -46],
        [HEAVE[0] + 0.26, -30, "out"],
        [HEAVE[1], -34, "sway"],
        [HEAVE[1] + 0.3, 9, "sway"],
        [HEAVE[1] + 0.52, 0, "sway"],
        [HIT, 0],
        [HIT + 1, TURN - 10, "sway"],
        [HIT + 1.2, TURN + 7, "sway"],
        [HIT + 1.42, TURN, "sway"],
        [MEET - 0.05, TURN],
        [MEET + 0.3, TURN - 26, "sway"],
        [MEET + 0.74, TURN + 12, "sway"],
        [MEET + 1.1, TURN - 6, "sway"],
        [MEET + 1.44, TURN - 2, "sway"],
        [MEET + 1.95, TURN + 46, "sway"],
      ],
    },
    body: {
      y: sequence(
        [
          [0, 0],
          [ROW, 0],
        ],
        walk.y,
        [
          [SEES, 0],
          [AGAIN, 0],
        ],
        run.y,
        [[MEET, 0]],
      ),
      r: sequence(
        [
          [0, 0],
          [ROW, 0],
        ],
        walk.r,
        [
          [SEES + 0.1, 0],
          [SEES + 0.24, -6, "out"],
          [HIT, -7],
        ],
        [[HIT + 0.3, 0, "sway"]],
        shake(SHAKE, SHAKE + 0.5, { hz: 7, amount: 4 }),
        [[AGAIN, 0]],
        run.r,
        [[MEET, 0]],
      ),
      s: [
        [0, 1],
        [HEAVE[1] + 0.36, 1],
        [HEAVE[1] + 0.42, [1.08, 0.88], "out"],
        [HEAVE[1] + 0.62, 1, "sway"],
        [HIT + 1.04, 1],
        [HIT + 1.1, [1.1, 0.84], "out"],
        [HIT + 1.34, 1, "sway"],
      ],
    },
    head: {
      r: sequence(
        [
          [0, 30],
          [HEAD + 0.5, 30],
          [HEAD + 0.62, 12, "out"],
          [HEAD + 0.95, 12],
          [HEAD + 1.06, 44, "out"],
          [HEAVE[0] - 0.1, 44],
          [HEAVE[0] + 0.1, 26, "sway"],
          [HEAVE[1] + 0.4, 0, "sway"],
          [ROW, 0],
        ],
        walk.head,
        [
          [SEES, 0],
          [SEES + 0.12, -20, "out"],
          [HIT - 0.1, -22],
          [HIT + 0.06, 10, "in"],
          [HIT + 0.9, 18, "sway"],
          [WAKES + 0.1, 18],
          [WAKES + 0.3, 2, "sway"],
        ],
        shake(SHAKE - 0.06, SHAKE + 0.5, { hz: 7, amount: 15, fade: 0.8 }),
        [[AGAIN, 0]],
        run.head,
        [
          [MEET, -4],
          [MEET + 0.34, -12, "sway"],
          [MEET + 0.9, -16, "sway"],
          [MEET + 1.95, 6, "sway"],
        ],
      ),
      // It pulls its head in when the wave comes down.
      x: [
        [0, 0],
        [HIT - 0.16, 0],
        [HIT, -3.4, "in"],
        [WAKES, -3.4],
        [WAKES + 0.24, 0, "out"],
      ],
    },
    eye: {
      s: sequence(
        [
          [0, [1.1, 0.1]],
          [HEAD + 0.46, [1.1, 0.1]],
          [HEAD + 0.56, 1, "out"],
        ],
        blink(HEAD + 0.78),
        blink(HEAD + 1.2),
        [
          [SEES, 1],
          [SEES + 0.1, 1.3, "out"],
          [HIT - 0.12, 1.3],
          [HIT - 0.02, [1.15, 0.1], "in"],
          [WAKES + 0.18, [1.15, 0.1]],
          [WAKES + 0.3, [1.05, 0.5], "out"],
          [WAKES + 0.42, [1.05, 0.5]],
          [WAKES + 0.54, 1.15, "out"],
        ],
        [
          [SHAKE - 0.1, 1.15],
          [SHAKE, [1.15, 0.1], "in"],
          [SHAKE + 0.46, [1.15, 0.1]],
          [SHAKE + 0.56, 1, "out"],
        ],
        blink(MEET + 0.9),
      ),
    },
    "fore-near": {
      r: sequence(
        [
          [0, -20],
          [HEAVE[0] - 0.5, -20],
          [HEAVE[0] - 0.24, -142, "out"],
          [HEAVE[0] - 0.08, -142],
          [HEAVE[0] + 0.02, -58, "in"],
          [HEAVE[0] + 0.26, 8, "out"],
          [HEAVE[1] - 0.1, -50, "sway"],
          [HEAVE[1] + 0.3, 48, "out"],
          [ROW, -52, "sway"],
        ],
        walk.fore,
        [
          [SEES + 0.05, -52, "sway"],
          [HIT, -58],
        ],
        shake(HIT + 0.04, HIT + 0.95, {
          hz: 3,
          amount: 60,
          around: -40,
          fade: 0.4,
        }),
        [
          [WAKES, -30, "sway"],
          [AGAIN, -52, "sway"],
        ],
        run.fore,
        swims(MEET + 0.1, 4, 0.46, -88, 8),
      ),
    },
    "fore-far": {
      r: sequence(
        [
          [0, -30],
          [HEAVE[0] - 0.36, -30],
          [HEAVE[0] - 0.14, -128, "out"],
          [HEAVE[0] + 0.1, -56, "in"],
          [HEAVE[0] + 0.3, 10, "out"],
          [HEAVE[1] - 0.04, -50, "sway"],
          [HEAVE[1] + 0.34, 44, "out"],
          [ROW + 0.02, -52, "sway"],
        ],
        walk.fore.map(([at, r, ease]) => [at + 0.05, r + 4, ease]),
        [
          [SEES + 0.12, -50, "sway"],
          [HIT, -56],
        ],
        shake(HIT + 0.04, HIT + 0.95, {
          hz: 2.6,
          amount: -60,
          around: -50,
          fade: 0.4,
        }),
        [
          [WAKES, -34, "sway"],
          [AGAIN, -50, "sway"],
        ],
        run.fore.map(([at, r, ease]) => [at + 0.04, r + 4, ease]),
        swims(MEET + 0.16, 4, 0.46, -124, -24),
      ),
    },
    "hind-near": {
      r: sequence(
        [
          [0, 0],
          [ROW, 0],
        ],
        walk.hind,
        [
          [SEES, 0, "sway"],
          [AGAIN, 0],
        ],
        run.hind,
        [
          [MEET + 0.3, 40, "sway"],
          [MEET + 1, 14, "sway"],
          [MEET + 1.6, 44, "sway"],
        ],
      ),
    },
    "hind-far": {
      r: sequence(
        [
          [0, 0],
          [ROW, 0],
        ],
        walk.hind.map(([at, r, ease]) => [at + 0.06, -r, ease]),
        [
          [SEES + 0.1, 0, "sway"],
          [AGAIN, 0],
        ],
        run.hind.map(([at, r, ease]) => [at + 0.05, -r, ease]),
        [
          [MEET + 0.4, 20, "sway"],
          [MEET + 1.1, 44, "sway"],
          [MEET + 1.7, 12, "sway"],
        ],
      ),
    },

    // The sea has put a star on his head. He shakes it off.
    star: {
      o: [
        [0, 0],
        [HIT + 0.5, 1, "cut"],
        [SHAKE + 0.2, 0, "cut"],
      ],
    },
    "lost-star": {
      o: [
        [0, 0],
        [SHAKE + 0.2, 1, "cut"],
      ],
      x: [
        [0, BACK + 9],
        [SHAKE + 0.2, BACK + 9],
        [SHAKE + 0.78, BACK + 47, "linear"],
        [MEET - 0.04, BACK + 47],
        [MEET + 0.4, BACK + 40, "sway"],
        [MEET + 1.5, 200, "in"],
      ],
      y: [
        [0, SAND - 11.4],
        [SHAKE + 0.2, SAND - 11.4],
        [SHAKE + 0.4, SAND - 16, "throw"],
        [SHAKE + 0.78, SAND + 0.6, "drop"],
        [MEET - 0.04, SAND + 0.6],
        [MEET + 0.3, SAND - 6, "sway"],
        [MEET + 0.9, 46, "in"],
      ],
      r: [
        [0, 0],
        [SHAKE + 0.2, 0],
        [SHAKE + 0.78, 288, "linear"],
        [MEET - 0.04, 288],
        [MEET + 1.5, 470, "linear"],
      ],
    },

    "tide-back": tide,
    "tide-front": {
      x: later(tide.x, 0.09, 7),
      s: later(
        tide.s.map(([at, [wide], ease]) => [at, wide, ease]),
        0.09,
        0,
      ).map(([at, wide, ease], index) => [
        at,
        [wide, tide.s[index][1][1]],
        ease,
      ]),
    },

    "crumb-a": bits(
      [
        [DIG + 0.3, NEST - 4, 4, NEST - 11, DIG + 0.66],
        [HEAD, NEST - 3, 8, NEST - 15, HEAD + 0.54],
        [HEAVE[0] + 0.04, NEST + 6, 5, NEST + 18, HEAVE[0] + 0.5],
        [HEAVE[1] + 0.06, NEST - 3, 7, NEST - 16, HEAVE[1] + 0.56],
      ],
      { from: SAND - 2 },
    ),
    "crumb-b": bits(
      [
        [DIG + 0.44, NEST + 4, 3, NEST + 10, DIG + 0.78],
        [HEAD, NEST + 5, 9, NEST + 16, HEAD + 0.56],
        [HEAVE[1] + 0.04, NEST + 2, 9, NEST - 9, HEAVE[1] + 0.62],
      ],
      { from: SAND - 2 },
    ),
    "crumb-c": bits(
      [
        [HEAD + 0.02, NEST, 6, NEST - 7, HEAD + 0.48],
        [HEAVE[1] + 0.4, FIRST - 6, 4, FIRST - 17, HEAVE[1] + 0.78],
        [SHAKE + 0.1, BACK - 4, 8, BACK - 18, SHAKE + 0.62],
      ],
      { from: SAND - 4 },
    ),
    "crumb-d": bits(
      [
        [HEAVE[0] + 0.02, NEST + 5, 4, NEST + 13, HEAVE[0] + 0.42],
        [SHAKE + 0.2, BACK + 2, 10, BACK - 8, SHAKE + 0.76],
      ],
      { from: SAND - 4 },
    ),
    "foam-a": bits(
      [
        [HIT + 0.02, 130, 7, 112, HIT + 0.6],
        [MEET + 0.04, 128, 8, 112, MEET + 0.62],
      ],
      { from: 18 },
    ),
    "foam-b": bits(
      [
        [HIT + 0.06, 132, 10, 122, HIT + 0.7],
        [MEET + 0.08, 130, 6, 140, MEET + 0.6],
      ],
      { from: 18 },
    ),
    "foam-c": bits(
      [
        [HIT, 129, 4, 104, HIT + 0.54],
        [MEET + 0.02, 127, 5, 104, MEET + 0.54],
      ],
      { from: 18 },
    ),
  },
  loose: {
    star: { hz: 3, damping: 0.3, drag: 0.4, limit: 30, along: -90 },
  },
};
