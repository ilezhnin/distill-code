// A meteor bursts softly. Its sparks settle as the stars of a goose, the paper unfolds
// between them, and the goose finds out that it has wings. It flies off into the night
// and is a star again, one more than before.
import { fitKeys } from "../../keys.mjs";
import {
  arc,
  blink,
  cards,
  flap,
  late,
  over,
  shake,
  steps,
  sequence,
  valueAt,
} from "../../moves.mjs";

const END = 14;
const FLOOR = 31.4;
/** Where the goose comes to be, between its feet, and how large it is: with its wings
 * up and a leap it has to stay within 33 px. The size of the wire is in theme.css. */
const X = 126;
const SIZE = 0.92;
const sized = (track) =>
  track.map(([at, size, ease]) => [
    at,
    Array.isArray(size) ? size.map((axis) => axis * SIZE) : size * SIZE,
    ease,
  ]);

const FLY = 0.45;
const BURST = 1.25;
const WIRE = 3.05;
const UNFOLD = 3.65;
const FOLD = 4.5;
const LOOK = 5.35;
const LIFT = 5.75;
const TRY = 6.75;
const DROP = 7.72;
const ASK = 8.2;
const GO = 9.2;
const OFF = 10.35;
const GONE = 12.1;

const HIT = [124, 13];
/** The sparks: where each is thrown, the star it becomes as px from between the feet,
 * when it arrives and its size. */
const sparks = {
  tail: [[99, 9], [-11.6, -13.6], 2.72, 0.85],
  heart: [[121, 23], [0.6, -11.2], 2.2, 1.25],
  breast: [[137, 20], [6.2, -12.8], 2.42, 0.8],
  head: [[146, 7], [10.5, -22.8], 2.58, 0.9],
  beak: [[161, 14], [17.5, -22], 2.86, 0.7],
  wrist: [[112, 4.5], [1.2, -21], 2.5, 0.8],
  tip: [[106, 14], [-4, -26.2], 2.96, 0.9],
  near: [[111, 25], [0.4, -0.8], 2.66, 0.7],
  far: [[150, 24], [3.6, -0.8], 2.8, 0.7],
};
const settle = ([[outX, outY], [right, up], at, size], index) => {
  const joint = [X + right * SIZE, FLOOR + up * SIZE];
  const drift = (at - BURST) * 0.34;
  return {
    xy: [
      [0, HIT],
      [BURST, HIT],
      [BURST + 0.5, [outX, outY], "out"],
      [
        BURST + 0.5 + drift,
        [outX + (index % 2 ? 1.6 : -1.6), outY + 2.6],
        "sway",
      ],
      [at, joint, "sway"],
    ],
    r: [
      [0, 0],
      [BURST, 0],
      [at, index % 2 ? 180 : -180, "sway"],
    ],
    s: [
      [0, 0],
      [BURST, 0],
      [BURST + 0.2, size * 1.15, "out"],
      [at - 0.12, size * 0.72, "sway"],
      [at + 0.06, size * 1.5, "out"],
      [at + 0.4, size, "sway"],
      [UNFOLD + 0.3, size],
      [UNFOLD + 0.62, 0, "in"],
    ],
  };
};

/** From one [seconds, px, px a second] to the next without a jolt at either end. */
const glide = ([start, from, off], [end, to, on]) => {
  const long = end - start;
  const count = Math.round(long * 60);
  const samples = Array.from({ length: count + 1 }, (_, step) => {
    const u = step / count;
    const [a, b, c, d] = [
      2 * u ** 3 - 3 * u ** 2 + 1,
      u ** 3 - 2 * u ** 2 + u,
      3 * u ** 2 - 2 * u ** 3,
      u ** 3 - u ** 2,
    ];
    return [
      start + u * long,
      a * from + b * long * off + c * to + d * long * on,
    ];
  });
  return fitKeys(samples, 0.08);
};
const RUN = 58;
/** Its place in the sky. The stage ends 34 px above the edge, so it flies away from us
 * and not up through that line. */
const STAR = [X + 133, 9.2];
const x = sequence(
  [
    [0, X],
    [GO, X],
  ],
  [
    [GO + 0.35, X + 7, "in"],
    [OFF, X + RUN, "linear"],
  ],
  glide([OFF, X + RUN, 64], [GONE, STAR[0] - 0.6, 12]),
);
/** First it skims the grass, then it believes it. */
const climb = sequence(
  [[OFF, FLOOR]],
  glide([OFF + 0.1, FLOOR, 0], [GONE, STAR[1] + 1.6, -7]),
);
/** How large it still is. */
const away = [
  [OFF + 0.2, 1],
  [GONE, 0.14, "sway"],
];
const run = steps(x, {
  start: GO,
  end: OFF - 0.02,
  stride: 17,
  ground: 0.55,
  lift: 3.4,
  floor: FLOOR,
  reach: 5,
  feet: { near: [0.4 * SIZE, 0], far: [3.4 * SIZE, 1] },
});
const on = (at, point, ease = "sway") => [at, point, ease, { on: "goose" }];
const foot = (name, [dx, hang, tuck]) => [
  on(0, [dx, 0]),
  on(UNFOLD + 0.8, [dx, 0]),
  [UNFOLD + 0.82, [X + dx * SIZE, FLOOR]],
  [TRY, [X + dx * SIZE, FLOOR]],
  // It hangs in the air and its feet look for the ground.
  on(TRY + 0.14, [dx - 1.2, 1.4], "out"),
  on(TRY + 0.36, hang),
  on(TRY + 0.54, [hang[0] + 2.2, hang[1] - 1.4]),
  on(TRY + 0.72, hang),
  on(DROP - 0.1, [dx, 0.4]),
  [DROP, [X + dx * SIZE, FLOOR], "drop"],
  [GO, [X + dx * SIZE, FLOOR]],
  ...run[name].slice(1),
  on(OFF + 0.14, [-5.4, -1.4], "out"),
  on(OFF + 0.5, tuck),
];

const closed = [
  [UNFOLD, 0],
  [FOLD, 1, "cut"],
  [TRY - 0.06, 0, "cut"],
  [DROP + 0.3, 1, "cut"],
  [GO + 0.42, 0, "cut"],
];
const open = closed.map(([at, value, ease]) => [
  at,
  at === UNFOLD ? 1 : 1 - value,
  ease,
]);
const beats = sequence(
  [
    [0, [1, 0.12]],
    [UNFOLD + 0.2, [1, 0.12]],
    [UNFOLD + 0.5, [1, 0.94], "out"],
    [FOLD - 0.24, [1, 0.9]],
    [FOLD, [1, 0.2], "in"],
  ],
  [
    [TRY - 0.06, [1, 0.3]],
    [TRY + 0.02, [1, 0.94], "out"],
  ],
  over(
    flap(TRY + 0.02, DROP - 0.16, { beats: 5, up: [1, 0.86], down: [1, -0.8] }),
  ),
  [
    [DROP + 0.12, [1, 0.94]],
    [DROP + 0.3, [1, 0.2], "in"],
  ],
  [
    [GO + 0.42, [1, 0.3]],
    [GO + 0.52, [1, 1], "out"],
  ],
  over(flap(GO + 0.52, OFF, { beats: 3, up: [1, 0.94], down: [1, -0.8] })),
  // In the air it takes its time and all of the wing.
  over(flap(OFF, GONE, { beats: 6, up: [1.12, 1.12], down: [1.12, -1.05] })),
);

/** Looks back over its shoulder, and at the end at the reader. */
const turns = cards([
  [ASK, "front"],
  [ASK + 0.95, "side"],
]);

export default {
  scene: "goose",
  seconds: END,
  prefix: "perseids",
  floor: FLOOR,
  parts: {
    meteor: {},
    burst: { pin: HIT },
    ...Object.fromEntries(
      Object.keys(sparks).map((name) => [`spark-${name}`, {}]),
    ),
    wire: { pin: [X, FLOOR] },
    goose: {},
    body: { in: "goose", pin: [0, -10.4] },
    tail: { in: "body", pin: [-8.4, -2] },
    neck: { in: "body", pin: [6.2, -2.4] },
    head: { in: "neck", pin: [3.1, -8.4] },
    side: { in: "head" },
    eye: { in: "side", pin: [1.6, -2] },
    front: { in: "head", pin: [0.6, 0] },
    eyes: { in: "front", pin: [0, -2.2] },
    "wing-far": { in: "body", pin: [3.4, -3] },
    "wing-near": { in: "body", pin: [2.4, -2.6] },
    wing: { in: "body", pin: [3.4, -2.2] },
    "dust-a": {},
    "dust-b": {},
    "dust-c": {},
    star: { pin: STAR },
  },
  poses: {
    meteor: {
      xy: [
        [0, [22, -12]],
        [FLY, [22, -12]],
        [BURST, HIT, "linear"],
      ],
      s: [
        [0, [0.4, 1]],
        [FLY, [0.4, 1]],
        [BURST - 0.2, [1, 1], "out"],
        [BURST, [1, 1]],
        [BURST + 0.34, [0.04, 0.5], "out"],
      ],
      o: [
        [0, 0],
        [FLY, 1, "cut"],
        [BURST + 0.1, 1],
        [BURST + 0.34, 0, "linear"],
      ],
    },
    burst: {
      s: [
        [0, 0.1],
        [BURST - 0.05, 0.1],
        [BURST + 0.7, 1, "out"],
        [BURST + 1.5, 1.16, "sway"],
      ],
      o: [
        [0, 0],
        [BURST - 0.05, 0],
        [BURST + 0.16, 0.85, "out"],
        [BURST + 1.5, 0, "sway"],
      ],
    },
    ...Object.fromEntries(
      Object.entries(sparks).map(([name, plan], index) => [
        `spark-${name}`,
        settle(plan, index),
      ]),
    ),
    wire: {
      o: [
        [0, 0],
        [WIRE, 0],
        [WIRE + 0.45, 1, "sway"],
        [UNFOLD + 0.35, 1],
        [UNFOLD + 0.7, 0, "sway"],
      ],
    },

    goose: {
      x,
      y: sequence([[0, FLOOR]], hover(), climb),
      s: sized(
        sequence(
          // It stands up like a card in a book.
          [
            [0, [1, 0.04]],
            [UNFOLD, [1, 0.04]],
            [UNFOLD + 0.34, [0.98, 1.05], "out"],
            [UNFOLD + 0.52, [1.02, 0.97]],
            [UNFOLD + 0.72, 1],
          ],
          [
            [TRY - 0.28, 1],
            [TRY - 0.08, [1.07, 0.88], "sway"],
            [TRY + 0.06, [0.96, 1.06], "out"],
            [TRY + 0.3, 1],
          ],
          [
            [DROP, 1],
            [DROP + 0.07, [1.12, 0.84], "out"],
            [DROP + 0.27, [0.96, 1.05]],
            [DROP + 0.45, 1],
          ],
          [
            [GO - 0.3, 1],
            [GO - 0.05, [1.05, 0.91], "sway"],
            [GO + 0.2, 1],
          ],
          away,
        ),
      ),
      o: [
        [0, 0],
        [UNFOLD, 1, "cut"],
        [GONE, 0, "cut"],
      ],
    },
    body: {
      r: sequence(
        [
          [0, 0],
          [LIFT, 0],
          [LIFT + 0.3, -3],
          [TRY - 0.3, 0],
          [TRY + 0.1, -16, "out"],
          [DROP - 0.1, -10],
          [DROP + 0.07, 6, "out"],
          [DROP + 0.4, 0],
        ],
        [
          [GO - 0.3, 0],
          [GO, 7],
          [OFF - 0.2, 4],
          [OFF + 0.2, -22, "out"],
          [GONE, -26],
        ],
      ),
      y: sequence(
        [
          [0, 0],
          [GO, 0],
        ],
        bob(),
      ),
    },
    tail: {
      r: sequence(
        [[0, 0]],
        shake(DROP + 0.45, DROP + 1.05, {
          hz: 7,
          amount: 16,
          grow: 0.1,
          fade: 0.4,
        }),
        shake(ASK + 0.98, ASK + 1.2, { hz: 8, amount: 10 }),
        [
          [OFF, 0],
          [OFF + 0.3, 14],
        ],
      ),
    },
    neck: {
      r: sequence(
        [
          [0, 74],
          [UNFOLD + 0.16, 74],
          [UNFOLD + 0.52, 0, "spring"],
        ],
        // First the left side of its surroundings, then its own wing.
        [
          [LOOK, 0],
          [LOOK + 0.12, -9, "out"],
          [LIFT + 0.5, -9],
          [LIFT + 0.62, 2, "out"],
        ],
        [
          [TRY - 0.28, 2],
          [TRY - 0.06, 12],
          [TRY + 0.12, -8, "out"],
          [TRY + 0.5, 4],
          [DROP - 0.1, -4],
          [DROP + 0.09, 16, "out"],
          [DROP + 0.36, 0],
        ],
        [
          [GO - 0.34, 0],
          [GO - 0.05, 40, "sway"],
          [OFF, 48],
          [OFF + 0.3, 62],
          [GONE, 58],
        ],
      ),
    },
    head: {
      r: sequence(
        [
          [0, 70],
          [UNFOLD + 0.3, 70],
          [UNFOLD + 0.62, 0, "spring"],
        ],
        [
          [LOOK, 0],
          [LOOK + 0.12, 8, "out"],
          [LIFT + 0.14, 8],
          [LIFT + 0.24, 20, "out"],
          [LIFT + 0.5, 20],
          [LIFT + 0.6, 0, "out"],
        ],
        [
          [TRY - 0.06, -6],
          [TRY + 0.16, 6, "out"],
          [DROP, 0],
          [DROP + 0.09, -8, "out"],
          [DROP + 0.36, 0],
        ],
        [
          [ASK + 0.3, 0],
          [ASK + 0.42, 9, "out"],
          [ASK + 0.86, 9],
          [ASK + 0.94, 0, "out"],
        ],
        [
          [GO - 0.34, 0],
          [GO - 0.05, -38],
          [OFF, -44],
          [OFF + 0.3, -40],
          [GONE, -34],
        ],
      ),
    },
    side: {
      s: sequence(
        over([
          [0, [1, 1]],
          [LOOK, [1, 1]],
          [LOOK + 0.12, [-1, 1], "sway"],
          [LIFT + 0.5, [-1, 1]],
          [LIFT + 0.62, [1, 1], "sway"],
        ]),
        turns.side.s
          .slice(1)
          .map(([at, size, ease]) => [
            at,
            Array.isArray(size) ? size : [size, size],
            ease,
          ]),
      ),
      o: turns.side.o,
    },
    front: turns.front,
    eye: {
      s: [
        [0, 0.1],
        [UNFOLD + 0.66, 0.1],
        [UNFOLD + 0.76, 1, "out"],
        ...blink(UNFOLD + 1.05),
        ...blink(LIFT + 0.3),
        [TRY + 0.04, 1],
        [TRY + 0.12, 1.5, "out"],
        [DROP + 0.04, 1.5],
        [DROP + 0.16, 1, "sway"],
      ],
    },
    eyes: { s: [[0, 1], ...blink(ASK + 0.36), ...blink(ASK + 0.62)] },
    "wing-near": {
      s: beats,
      o: open,
      r: [
        [0, 0],
        [OFF, 0],
        [OFF + 0.3, 10],
        [GONE, 10],
      ],
    },
    "wing-far": {
      s: late(beats, 0.02),
      o: open,
      r: [
        [0, 14],
        [OFF, 14],
        [OFF + 0.3, 22],
        [GONE, 22],
      ],
    },
    wing: {
      o: closed,
      // It lifts the thing at its side, looks, and puts it back.
      r: [
        [0, 0],
        [LIFT, 0],
        [LIFT + 0.16, 34, "out"],
        [LIFT + 0.46, 30],
        [LIFT + 0.62, 0, "sway"],
        [DROP + 0.3, 14],
        [DROP + 0.5, 0, "sway"],
      ],
    },

    "dust-a": shed(OFF + 0.2, [-9, 9]),
    "dust-b": shed(OFF + 0.62, [-12, 13]),
    "dust-c": shed(OFF + 1.04, [-8, 14]),
    star: {
      s: [
        [0, 0],
        [GONE - 0.34, 0],
        [GONE, 1.5, "out"],
        [GONE + 0.42, 0.95],
        [GONE + 0.86, 1.3],
        [GONE + 1.36, 0.9],
      ],
      r: [
        [0, -60],
        [GONE - 0.34, -60],
        [GONE + 0.42, 0, "out"],
      ],
    },
  },
  legs: {
    "leg-far": {
      in: "body",
      hip: [2.8, 2.6],
      bones: [4.6, 4.8],
      bend: -1,
      foot: foot("far", [3.4, [4.2, 0.6], [-6, -5.4]]),
    },
    "leg-near": {
      in: "body",
      hip: [0.4, 2.6],
      bones: [4.6, 4.8],
      bend: -1,
      foot: foot("near", [0.4, [0.4, 1.2], [-8.4, -4.6]]),
    },
  },
  loose: {
    tail: { hz: 3, damping: 0.4, drag: 0.08, along: 180, limit: 18 },
  },
};

/** Up with the first beat, held there by the next ones, and down when it notices. */
function hover() {
  const up = FLOOR - 4.2;
  const keys = [
    [TRY - 0.28, FLOOR],
    [TRY, FLOOR],
    [TRY + 0.2, up - 0.8, "throw"],
  ];
  for (let beat = 1; beat < 4; beat += 1)
    keys.push([TRY + 0.2 + beat * 0.16, up + (beat % 2 ? 1.2 : -0.6), "sway"]);
  return [...keys, [DROP - 0.16, up], [DROP, FLOOR, "drop"]];
}
/** Twice in a stride the body dips over the foot that stands. */
function bob() {
  const keys = [];
  for (let step = 0; step < 7; step += 1)
    keys.push([GO + 0.3 + step * 0.115, step % 2 ? 0 : 1.3, "sway"]);
  return [...keys, [OFF, 0.8, "sway"], [OFF + 0.2, 0]];
}
/** A spark that stays behind and goes out, as small as the goose is by then. */
function shed(at, [dx, dy]) {
  const size = valueAt(away, at);
  const [fromX, fromY] = [
    valueAt(x, at) - 11 * size,
    valueAt(climb, at) - 11 * size,
  ];
  const fall = arc([at, fromX, fromY], [at + 1, fromX + dx, fromY + dy], 2);
  return {
    x: sequence([[0, fromX]], fall.x),
    y: sequence([[0, fromY]], fall.y),
    r: [
      [0, 0],
      [at, 0],
      [at + 1, 160, "linear"],
    ],
    s: [
      [0, 0],
      [at, 0],
      [at + 0.12, 0.35 + 0.45 * size, "out"],
      [at + 1, 0.3, "in"],
    ],
    o: [
      [0, 0],
      [at, 1, "cut"],
      [at + 0.6, 0.9],
      [at + 1, 0, "linear"],
    ],
  };
}
