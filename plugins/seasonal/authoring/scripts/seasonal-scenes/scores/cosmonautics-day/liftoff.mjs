// The rocket on the wing flies away over the steppe. Its jet takes the petals of a tulip
// that came up to watch. When the next rocket stands on the pad, a new flower opens.
import { arc, shake, sequence } from "../../moves.mjs";

const SECONDS = 14;
/** The rocket of the trim: its foot, half its length, the hinges of its arms. */
const PAD = 31,
  FOOT = 31.2,
  HALF = 11.5,
  HINGE = 32;
const CENTRE = FOOT - HALF;
/** Where the tulip comes out of the ground. */
const BED = 123,
  FLOOR = 32.6;

const FLOWER = 0.75,
  OPEN = 2.75,
  FIRE = 3.35,
  LIFT = 4.15;
/** The rocket is over the tulip, the jet hits it, the jet is gone. */
const OVER = 6.3,
  GUST = 6.42,
  CALM = 7.75;
const LAST = 8.6,
  RAISE = 9.15,
  STANDS = 10.55,
  BLOOM = 11.1,
  NOD = 12.05,
  SINK = 12.6;

/** A puff of smoke: it swells, drifts and is folded away. */
const puff = (at, [x, y], [dx, dy], size, stay = 1.6) => ({
  x: [
    [0, x],
    [at, x],
    [at + stay + 1.1, x + dx, "out"],
  ],
  y: [
    [0, y],
    [at, y],
    [at + stay + 1.1, y + dy, "out"],
  ],
  s: [
    [0, 0],
    [at, 0],
    [at + 0.36, size, "spring"],
    [at + stay, size * 1.16, "sway"],
    [at + stay + 1.1, 0, "in"],
  ],
  r: [
    [0, 0],
    [at, 0],
    [at + stay + 1.1, dx > 0 ? 26 : -26, "out"],
  ],
});

/** A petal that the jet tears off. */
const petal = (at, x, y, end) => {
  const way = arc([at, 0, 0], [end, x, y], 5);
  return {
    ...way,
    r: [
      [0, 0],
      [at, 0],
      [end, x * 7, "linear"],
    ],
    o: [
      [0, 0],
      [at, 1, "cut"],
      [end - 0.02, 1],
      [end, 0, "cut"],
    ],
  };
};

export default {
  scene: "liftoff",
  seconds: SECONDS,
  prefix: "cosmos",
  parts: {
    "smoke-a": {},
    "smoke-b": {},
    "smoke-c": {},
    "smoke-d": {},
    "smoke-e": {},
    rocket: { pin: [PAD, CENTRE] },
    jet: { in: "rocket", pin: [0, HALF] },
    core: { in: "jet" },
    next: { pin: [PAD, FOOT] },
    "arm-left": { pin: [PAD - 7.2, HINGE] },
    "arm-right": { pin: [PAD + 7.2, HINGE] },
    "trail-a": {},
    "trail-b": {},
    "trail-c": {},
    "trail-d": {},
    "trail-e": {},
    tulip: { pin: [BED, FLOOR] },
    bare: { in: "tulip", pin: [0, -15] },
    last: { in: "tulip", pin: [0, -15] },
    cup: { in: "tulip", pin: [0, -15] },
    "petal-a": { pin: [BED - 9, 20] },
    "petal-b": { pin: [BED - 9, 20] },
  },
  poses: {
    rocket: {
      x: [
        [0, 0],
        [LIFT, 0],
        [5.05, 0.6, "in"],
        [5.6, 7, "in"],
        [6.0, 24, "linear"],
        [OVER, 72, "linear"],
        [6.62, 144, "linear"],
        [7.42, 372, "linear"],
      ],
      y: sequence(
        [[0, 0]],
        shake(FIRE, LIFT, { hz: 11, amount: 0.35, grow: 0.5, fade: 0 }),
        [
          [LIFT + 0.02, 0],
          [5.05, -5.6, "in"],
          [5.6, -8.6, "linear"],
          [6.1, -8.4, "out"],
          [6.62, -7.6, "sway"],
          [7.42, -11, "sway"],
        ],
      ),
      r: [
        [0, 0],
        [LIFT, 0],
        [4.9, 2.5, "in"],
        [5.5, 30, "sway"],
        [6.05, 68, "linear"],
        [6.5, 82, "out"],
        [7.42, 85, "sway"],
      ],
      o: [
        [0, 1],
        [7.5, 0, "cut"],
      ],
    },
    jet: {
      s: sequence(
        [
          [0, 0],
          [FIRE, 0],
          [FIRE + 0.14, [1.1, 0.7], "out"],
          [LIFT, [1, 0.8]],
          [LIFT + 0.5, [1, 1]],
        ],
        (() =>
          Array.from({ length: 26 }, (_, i) => [
            LIFT + 0.6 + i * 0.105,
            [1 + (i % 2) * 0.09, 1.04 + (i % 3) * 0.13],
            "sway",
          ]))(),
      ),
    },
    core: {
      s: sequence(
        [[0, 1]],
        (() =>
          Array.from({ length: 24 }, (_, i) => [
            FIRE + 0.2 + i * 0.16,
            [1, 1 + (i % 2) * 0.22],
            "sway",
          ]))(),
      ),
    },
    "arm-left": {
      r: sequence(
        [[0, 0]],
        shake(OPEN - 0.55, OPEN - 0.1, {
          hz: 9,
          amount: 1.6,
          grow: 0.5,
          fade: 0.2,
        }),
        [
          [OPEN, 0],
          [OPEN + 0.14, 3, "sway"],
          [OPEN + 0.62, -47, "in"],
          [OPEN + 0.78, -40, "out"],
          [OPEN + 1, -43, "sway"],
          [STANDS + 0.05, -43],
          [STANDS + 0.5, 1.5, "in"],
          [STANDS + 0.62, 0, "out"],
        ],
      ),
    },
    "arm-right": {
      r: sequence(
        [[0, 0]],
        shake(OPEN - 0.5, OPEN - 0.05, {
          hz: 9,
          amount: -1.6,
          grow: 0.5,
          fade: 0.2,
        }),
        [
          [OPEN + 0.05, 0],
          [OPEN + 0.19, -3, "sway"],
          [OPEN + 0.67, 47, "in"],
          [OPEN + 0.83, 40, "out"],
          [OPEN + 1.05, 43, "sway"],
          [STANDS + 0.1, 43],
          [STANDS + 0.55, -1.5, "in"],
          [STANDS + 0.67, 0, "out"],
        ],
      ),
    },
    // The next one lies behind the hill until it is raised.
    next: {
      r: [
        [0, 104],
        [RAISE, 104],
        [RAISE + 0.5, 84, "in"],
        [STANDS - 0.2, 2, "sway"],
        [STANDS, -1.6, "sway"],
        [STANDS + 0.25, 0, "sway"],
      ],
      y: [
        [0, 12],
        [RAISE, 12],
        [RAISE + 0.6, 0, "sway"],
      ],
      o: [
        [0, 0],
        [RAISE - 0.1, 1, "cut"],
      ],
    },

    "smoke-a": puff(FIRE + 0.02, [PAD - 7, 31], [-6, -3], 0.95),
    "smoke-b": puff(FIRE + 0.08, [PAD + 8, 31.5], [12, -3], 1.1, 1.9),
    "smoke-c": puff(FIRE + 0.3, [PAD + 18, 32], [17, -4], 0.92, 2.1),
    "smoke-d": puff(FIRE + 0.4, [PAD - 15, 32], [-5, -2], 0.6, 1.8),
    "smoke-e": puff(LIFT + 0.35, [PAD + 2, 29], [5, -8], 0.95, 1.5),
    "trail-a": puff(5.75, [48, 20], [-5, -4], 0.72, 0.8),
    "trail-b": puff(6.12, [72, 17], [-7, -3], 0.66, 0.8),
    "trail-c": puff(6.42, [112, 16], [-10, -3], 0.6, 0.75),
    "trail-d": puff(6.68, [166, 15], [-12, -3], 0.56, 0.75),
    "trail-e": puff(6.92, [232, 13], [-14, -2], 0.5, 0.75),

    tulip: {
      y: [
        [0, 24],
        [FLOWER, 24],
        [FLOWER + 0.5, 0, "spring"],
        [SINK, 0],
        [SINK + 0.4, 24, "in"],
      ],
      r: sequence(
        [
          [0, 0],
          [FLOWER + 0.1, 0],
        ],
        shake(FLOWER + 0.2, FLOWER + 1.1, { hz: 2.6, amount: 9 }),
        // It bends over to see what the arms do, and starts back from the fire.
        [
          [OPEN - 0.55, 0],
          [OPEN - 0.2, -9, "sway"],
          [FIRE + 0.05, -9],
          [FIRE + 0.2, 10, "out"],
          [LIFT, 10],
          [LIFT + 0.6, 2, "sway"],
          [OVER - 0.1, 8, "sway"],
          [GUST, -6, "in"],
          [GUST + 0.16, -38, "out"],
        ],
        shake(GUST + 0.16, CALM, {
          hz: 4.5,
          amount: 5,
          around: -36,
          fade: 0.2,
        }),
        [
          [CALM + 0.26, 16, "sway"],
          [CALM + 0.54, -8, "sway"],
          [CALM + 0.82, 4, "sway"],
          [CALM + 1.1, 0, "sway"],
          // Without its flower it hangs its head until the next rocket stands.
          [LAST + 0.7, 0],
          [LAST + 1.4, 12, "sway"],
          [STANDS, 12],
          [STANDS + 0.22, -5, "out"],
          [STANDS + 0.5, 0, "sway"],
          [NOD, 0],
          [NOD + 0.2, -12, "sway"],
          [NOD + 0.45, 0, "sway"],
        ],
      ),
    },
    cup: {
      o: [
        [0, 1],
        [GUST + 0.3, 0, "cut"],
        [BLOOM, 1, "cut"],
      ],
      s: [
        [0, 1],
        [GUST, 1],
        [GUST + 0.12, [0.8, 1.15], "out"],
        [GUST + 0.32, [0.2, 0.2], "cut"],
        // A bud first, and then it opens.
        [BLOOM, [0.2, 0.2]],
        [BLOOM + 0.24, [0.5, 1], "out"],
        [BLOOM + 0.42, [0.5, 1]],
        [BLOOM + 0.56, [1.22, 0.9], "out"],
        [BLOOM + 0.76, [0.94, 1.04], "sway"],
        [BLOOM + 0.92, 1, "sway"],
      ],
    },
    bare: {
      o: [
        [0, 0],
        [GUST + 0.3, 1, "cut"],
        [BLOOM + 0.2, 0, "cut"],
      ],
    },
    last: {
      o: [
        [0, 0],
        [GUST + 0.3, 1, "cut"],
        [LAST + 1.55, 0, "cut"],
      ],
      x: [
        [0, 0],
        [LAST, 0],
        [LAST + 0.4, -5, "sway"],
        [LAST + 0.9, 0.6, "sway"],
        [LAST + 1.45, -5.6, "sway"],
      ],
      y: [
        [0, 0],
        [LAST, 0],
        [LAST + 1.45, 15.5, "in"],
      ],
      r: [
        [0, 0],
        [LAST, 0],
        [LAST + 0.4, -58, "sway"],
        [LAST + 0.9, -22, "sway"],
        [LAST + 1.45, -84, "sway"],
      ],
    },
    "petal-a": petal(GUST + 0.3, -46, 16, GUST + 1.15),
    "petal-b": petal(GUST + 0.42, -30, 17, GUST + 1.4),
  },
  loose: {
    cup: { hz: 3.2, damping: 0.3, drag: 0.18, along: -90 },
  },
};
