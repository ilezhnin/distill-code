// The wind rolls a snowman together and dresses him. He is polite about it.
import { arc, bits, blink, roll, shake, sequence } from "../../moves.mjs";

const END = 14;
const GROUND = 30.4;
const PLACE = 118;
const BIG = 7.4;
const SMALL = 5.3;
/** From the middle of the big ball to the point where the small one stands. */
const NECK = -6;

const FIRST = 0.35;
const SECOND = 2.2;
const RAMP = 3.06;
const STACK = 3.64;
const AWAKE = 4.72;
const CARROT = 5.35;
const RIGHT = 5.85;
const LEFT = 6.2;
const SCARF = 6.75;
const HAT = 7.5;
const PUSH = 8.05;
const TIP = 9.0;
const GO = 10.4;
const EDGE = 12.0;
const HAND = 12.8;

/** The big ball. It gathers snow while it rolls, and rocks until it lies. */
const bigX = [
  [0, 16],
  [FIRST, 16],
  [FIRST + 0.34, 44, "linear"],
  [FIRST + 0.52, 61, "linear"],
  [2.12, 121.6, "throw"],
  [2.42, 116.6, "sway"],
  [2.68, 118.8, "sway"],
  [2.88, PLACE, "sway"],
  [GO, PLACE],
  [GO + 0.75, 96, "in"],
  [EDGE, 47, "linear"],
  [EDGE + 0.4, 34, "linear"],
];
const bigSize = [
  [0, 0.42],
  [FIRST + 0.34, 0.42],
  [1.2, 0.86, "sway"],
  [1.8, 1, "sway"],
];

/** The small one comes from the other side, over the ramp and up. */
const smallX = sequence(
  [
    [0, 108],
    [SECOND, 108],
    [SECOND + 0.24, 92, "linear"],
    [RAMP - 0.14, 44, "linear"],
    [RAMP, 31, "linear"],
    [STACK, 0.8, "linear"],
  ],
  [
    [STACK + 0.1, 0.8],
    [STACK + 0.34, -2.8, "sway"],
    [STACK + 0.58, 1.9, "sway"],
    [STACK + 0.8, -0.9, "sway"],
    [STACK + 1, 0, "sway"],
  ],
);
const smallY = sequence(
  [
    [0, 40],
    [SECOND, 40],
    [SECOND + 0.12, 7, "throw"],
    [SECOND + 0.24, BIG - NECK, "drop"],
    [RAMP - 0.14, BIG - NECK],
    [RAMP, BIG - NECK - 5, "in"],
  ],
  arc([RAMP, 0, BIG - NECK - 5], [STACK, 0, 0], 4.4).y,
  [
    [STACK + 0.05, 0.8, "out"],
    [STACK + 0.14, -1.3, "out"],
    [STACK + 0.26, 0, "in"],
  ],
);

/** Degrees that end at a whole turn, so what sticks to a ball ends where it belongs. */
const settled = (turns, end) => (seconds) => turns(seconds) - turns(end);

/** Thrown up behind the edge at `from` and caught by a part that waits at [x, y]. */
const caught = (start, from, end, [x, y], height) => {
  const { x: across, y: up } = arc(
    [start, from - x, 48 - y],
    [end, 0, 0],
    height,
  );
  // A parked part turns with the one it is pinned to, so it is not there until it flies.
  return {
    x: across,
    y: [[0, 48 - y], ...up],
    o: [
      [0, 0],
      [start, 1, "cut"],
    ],
  };
};
/** The shiver of a thing that has just hit. */
const quiver = (at, amount, hz = 8, time = 0.5) =>
  shake(at, at + time, { hz, amount, fade: 1 });
/** He gets a push at each hit and swings back. */
const nudge = (at, degrees) => [
  [at, 0],
  [at + 0.06, degrees, "out"],
  [at + 0.2, -degrees * 0.45, "sway"],
  [at + 0.36, 0, "sway"],
];

/** Flakes that race along with each thing the wind brings, from one side to the other. */
const gust = (late, high, throws) => {
  const flights = throws.map(([at, way]) => {
    const [from, to] = way > 0 ? [-12, 252] : [252, -12];
    const [start, end] = [at + late, at + late + 0.62];
    return {
      x: [
        [start - 0.02, from],
        [end, to, "linear"],
        [end + 0.02, 252],
      ],
      y: [
        [start, high],
        [start + 0.2, high - 3, "sway"],
        [start + 0.42, high + 2, "sway"],
        [end, high - 1, "sway"],
      ],
      o: [
        [start, 1, "cut"],
        [end, 0, "cut"],
      ],
    };
  });
  return {
    x: sequence([[0, 252]], ...flights.map(({ x }) => x)),
    y: sequence([[0, high]], ...flights.map(({ y }) => y)),
    o: sequence([[0, 0]], ...flights.map(({ o }) => o)),
    r: sequence(
      [[0, 180]],
      ...throws.map(([at, way]) => [
        [at + late - 0.02, way > 0 ? 0 : 180, "cut"],
      ]),
    ),
  };
};

const rest = { left: [-8.6, -4], right: [8.6, -4] };
const hold = (at, point, on, ease = "sway") => [at, point, ease, { on }];

export default {
  scene: "snowman",
  seconds: END,
  prefix: "winter",
  css: "shared/scenes.css",
  floor: GROUND,
  parts: {
    bank: {},
    drift: {},
    man: { pin: [0, GROUND] },
    base: { in: "man" },
    "base-marks": { in: "base", pin: [0, -BIG] },
    rider: { in: "man", pin: [0, -BIG] },
    left: { in: "rider", pin: [-5.8, -3.2] },
    right: { in: "rider", pin: [5.8, -3.2] },
    head: { in: "rider", pin: [0, NECK] },
    "head-marks": { in: "head", pin: [0, -SMALL] },
    eyes: { in: "head-marks", pin: [0.3, -1.2] },
    carrot: { in: "head", pin: [0.8, -3.9] },
    hat: { in: "head", pin: [0, -8.6] },
    scarf: { in: "rider", pin: [0, -5.6] },
    "scarf-tail": { in: "scarf", pin: [-3.6, 1] },
    "lost-hat": {},
    hand: {},
    "flake-a": {},
    "flake-b": {},
    "flake-c": {},
    "flake-d": {},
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
        [0, 10],
        [0.5, 0, "out"],
        [END - 0.65, 0],
        [END - 0.15, 10, "in"],
      ],
    },
    drift: {
      y: [
        [0, 10],
        [0.55, 0, "out"],
        [END - 0.7, 0],
        [END - 0.15, 10, "in"],
      ],
    },

    man: {
      x: bigX,
      y: sequence(
        [
          [0, 14],
          [FIRST, 14],
          [FIRST + 0.17, -7, "throw"],
          [FIRST + 0.34, 0, "drop"],
          [FIRST + 0.42, -2, "throw"],
          [FIRST + 0.5, 0, "drop"],
        ],
        [
          [EDGE - 0.1, 0],
          [EDGE, -1, "throw"],
          [EDGE + 0.42, 44, "drop"],
        ],
      ),
    },
    base: {
      s: sequence(bigSize, [
        [STACK, 1],
        [STACK + 0.06, [1.07, 0.92], "out"],
        [STACK + 0.2, [0.98, 1.03], "sway"],
        [STACK + 0.34, 1, "sway"],
      ]),
    },
    "base-marks": {
      r: settled(
        roll(
          bigX,
          bigSize.map(([at, size, ease]) => [at, size * BIG, ease]),
        ),
        5,
      ),
    },
    // He keeps his balance on the ball: back, forward, and there he has it.
    rider: {
      r: sequence(
        [
          [0, 0],
          [STACK + 0.1, 0],
          [STACK + 0.34, -4, "sway"],
          [STACK + 0.6, 3, "sway"],
          [STACK + 0.84, -1.4, "sway"],
          [STACK + 1.05, 0, "sway"],
        ],
        nudge(CARROT, -3),
        nudge(RIGHT, -4),
        nudge(LEFT, 4),
        [
          [TIP, 0],
          [TIP + 0.35, 0],
          [TIP + 0.6, 6, "sway"],
          [TIP + 1, 6],
          [TIP + 1.24, 0, "sway"],
        ],
        [
          [GO - 0.1, 0],
          [GO + 0.3, 12, "sway"],
          [GO + 0.72, -13, "sway"],
          [GO + 1.1, 7, "sway"],
          [GO + 1.4, -3, "sway"],
          [EDGE, 0, "sway"],
          [EDGE + 0.3, -18, "in"],
        ],
      ),
      y: [
        [0, 0],
        [STACK, 0],
        [STACK + 0.06, 1.1, "out"],
        [STACK + 0.2, -0.4, "sway"],
        [STACK + 0.34, 0, "sway"],
      ],
    },
    head: {
      x: smallX,
      y: smallY,
      s: sequence(
        [
          [0, 0.46],
          [SECOND + 0.24, 0.46],
          [RAMP - 0.14, 1, "linear"],
          [STACK, 1],
          [STACK + 0.05, [1.1, 0.88], "out"],
          [STACK + 0.16, [0.96, 1.04], "sway"],
          [STACK + 0.3, 1, "sway"],
        ],
        [
          [SCARF, 1],
          [SCARF + 0.08, [0.94, 1.05], "out"],
          [SCARF + 0.3, 1, "sway"],
          [HAT, 1],
          [HAT + 0.06, [1.09, 0.9], "out"],
          [HAT + 0.26, 1, "spring"],
        ],
      ),
      r: sequence(
        [
          [0, 0],
          [CARROT, 0],
          [CARROT + 0.05, -16, "out"],
          [CARROT + 0.2, 7, "sway"],
          [CARROT + 0.36, 0, "sway"],
        ],
        [
          [RIGHT + 0.12, 0],
          [RIGHT + 0.22, 6, "out"],
          [LEFT + 0.1, 6],
          [LEFT + 0.22, -6, "out"],
          [SCARF - 0.1, -6],
          [SCARF + 0.1, 0, "out"],
        ],
        [
          [PUSH + 0.7, 0],
          [TIP + 0.35, 0],
          [TIP + 0.6, 11, "sway"],
          [TIP + 1, 11],
          [TIP + 1.24, 0, "sway"],
        ],
        [
          [GO - 0.3, 0],
          [GO - 0.16, -6, "out"],
          [GO + 0.3, -10, "sway"],
          [GO + 0.72, 9, "sway"],
          [GO + 1.1, -4, "sway"],
          [GO + 1.4, 0, "sway"],
        ],
      ),
    },
    "head-marks": { r: settled(roll(smallX, SMALL), 5) },
    // Two pebbles on the ball, until they blink.
    eyes: {
      s: sequence(
        [[0, 1]],
        blink(AWAKE + 0.12),
        blink(AWAKE + 0.36),
        [
          [CARROT, 1],
          [CARROT + 0.04, [1.15, 0.12], "out"],
          [CARROT + 0.26, [1.15, 0.12]],
          [CARROT + 0.34, 1, "out"],
        ],
        [
          [SCARF, 1],
          [SCARF + 0.06, 1.3, "out"],
          [SCARF + 0.34, 1.3],
          [SCARF + 0.42, 1, "sway"],
        ],
        blink(PUSH + 0.36),
        blink(PUSH + 0.6),
        [
          [TIP + 0.42, 1],
          [TIP + 0.5, [1.15, 0.12], "sway"],
          [TIP + 0.98, [1.15, 0.12]],
          [TIP + 1.08, 1, "sway"],
        ],
        [
          [GO + 0.12, 1],
          [GO + 0.2, 1.3, "out"],
          [GO + 1.1, 1.3],
          [GO + 1.2, 1, "sway"],
        ],
      ),
      x: [
        [0, 0],
        [RIGHT + 0.06, 0],
        [RIGHT + 0.14, 1.1, "out"],
        [LEFT + 0.05, 1.1],
        [LEFT + 0.14, -1.1, "out"],
        [SCARF - 0.14, -1.1],
        [SCARF, 0, "out"],
        [GO - 0.4, 0],
        [GO - 0.3, -1.2, "out"],
      ],
    },
    carrot: {
      ...caught(CARROT - 0.44, 214, CARROT, [118.8, 13], 6),
      r: sequence(
        [
          [0, 40],
          [CARROT - 0.44, 40],
          [CARROT, 0, "linear"],
        ],
        quiver(CARROT, 9, 9, 0.45),
      ),
    },
    right: {
      ...caught(RIGHT - 0.4, 196, RIGHT, [123.8, 20], 9),
      r: sequence(
        [
          [0, 45],
          [RIGHT - 0.4, 45],
          [RIGHT, 0, "linear"],
        ],
        quiver(RIGHT, 17, 7),
      ),
    },
    left: {
      ...caught(LEFT - 0.4, 40, LEFT, [112.2, 20], 9),
      r: sequence(
        [
          [0, -45],
          [LEFT - 0.4, -45],
          [LEFT, 0, "linear"],
        ],
        quiver(LEFT, -17, 7),
      ),
    },
    scarf: {
      ...caught(SCARF - 0.46, 206, SCARF, [118, 17.4], 7),
      r: [
        [0, -50],
        [SCARF - 0.46, -50],
        [SCARF, 0, "linear"],
      ],
      s: [
        [0, [0.7, 1.1]],
        [SCARF - 0.46, [0.7, 1.1]],
        [SCARF, [1.25, 0.9], "sway"],
        [SCARF + 0.08, [0.9, 1.06], "out"],
        [SCARF + 0.24, 1, "sway"],
      ],
    },
    // It lands too low. He pushes it up, and lifts it.
    hat: {
      ...hatPath(),
      o: [
        [0, 0],
        [HAT - 0.72, 1, "cut"],
        [EDGE + 0.02, 0, "cut"],
      ],
    },
    "lost-hat": {
      o: [
        [0, 0],
        [EDGE + 0.02, 1, "cut"],
      ],
      x: [
        [0, 47],
        [EDGE + 0.02, 47],
        [EDGE + 0.3, 54, "out"],
        [EDGE + 0.6, 60, "sway"],
        [HAND + 0.34, 60],
        [HAND + 0.4, 58.4, "out"],
        [HAND + 0.66, 55, "in"],
      ],
      y: [
        [0, 7.2],
        [EDGE + 0.02, 7.2],
        [EDGE + 0.26, 8.6, "sway"],
        [EDGE + 0.6, 28, "in"],
        [EDGE + 0.68, 26, "throw"],
        [EDGE + 0.76, 28, "drop"],
        [HAND + 0.36, 28],
        [HAND + 0.44, 26.6, "out"],
        [HAND + 0.7, 46, "in"],
      ],
      r: [
        [0, 0],
        [EDGE + 0.02, 0],
        [EDGE + 0.3, 16, "sway"],
        [EDGE + 0.6, -5, "sway"],
        [EDGE + 0.76, 0, "sway"],
        [HAND + 0.34, 0],
        [HAND + 0.46, -14, "out"],
        [HAND + 0.7, -34, "in"],
      ],
    },
    // A twig feels for the hat.
    hand: {
      x: [
        [0, 45],
        [HAND + 0.14, 45],
        [HAND + 0.22, 47.5, "out"],
        [HAND + 0.26, 47.5],
        [HAND + 0.35, 52.8, "out"],
        [HAND + 0.44, 51.4, "sway"],
        [HAND + 0.7, 48, "in"],
      ],
      y: [
        [0, 48],
        [HAND - 0.12, 48],
        [HAND + 0.08, 25.6, "out"],
        [HAND + 0.22, 27, "sway"],
        [HAND + 0.35, 28.2, "sway"],
        [HAND + 0.44, 27, "sway"],
        [HAND + 0.7, 46.4, "in"],
      ],
      r: [
        [0, 180],
        [HAND + 0.06, 180],
        [HAND + 0.15, 154, "out"],
        [HAND + 0.24, 204, "sway"],
        [HAND + 0.35, 246, "out"],
        [HAND + 0.7, 220, "in"],
      ],
    },

    "flake-a": gust(0, 9, [
      [SECOND - 0.1, -1],
      [CARROT - 0.5, -1],
      [LEFT - 0.44, 1],
      [HAT - 0.76, -1],
    ]),
    "flake-b": gust(0.1, 17, [
      [SECOND - 0.1, -1],
      [CARROT - 0.5, -1],
      [LEFT - 0.44, 1],
      [HAT - 0.76, -1],
    ]),
    "flake-c": gust(0.05, 23, [
      [0.5, 1],
      [RIGHT - 0.44, -1],
      [SCARF - 0.5, -1],
      [GO + 0.1, -1],
    ]),
    "flake-d": gust(0.18, 12, [
      [0.5, 1],
      [RIGHT - 0.44, -1],
      [SCARF - 0.5, -1],
      [GO + 0.1, -1],
    ]),

    "crumb-a": bits(
      [
        [STACK + 0.02, 112, 5, 100, STACK + 0.5],
        [HAT + 0.02, 112, 4, 104, HAT + 0.4],
      ],
      { from: 18 },
    ),
    "crumb-b": bits([[STACK + 0.02, 124, 6, 137, STACK + 0.54]], { from: 18 }),
    "crumb-c": bits(
      [
        [RAMP - 0.04, 152, 9, 166, RAMP + 0.5],
        [CARROT + 0.02, 122, 6, 134, CARROT + 0.5],
      ],
      { from: 26 },
    ),
    "crumb-d": bits(
      [
        [RAMP, 149, 6, 143, RAMP + 0.42],
        [RIGHT + 0.02, 126, 5, 136, RIGHT + 0.46],
      ],
      { from: 24 },
    ),
    "crumb-e": bits([
      [FIRST + 0.34, 44, 7, 34, FIRST + 0.8],
      [LEFT + 0.02, 110, 5, 100, LEFT + 0.46],
      [EDGE + 0.16, 40, 9, 32, EDGE + 0.7],
    ]),
    "crumb-f": bits([
      [FIRST + 0.36, 46, 5, 54, FIRST + 0.76],
      [SECOND + 0.24, 210, 6, 220, SECOND + 0.66],
      [EDGE + 0.18, 46, 7, 56, EDGE + 0.66],
    ]),
  },
  legs: {
    "left-arm": {
      in: "left",
      hip: [0, 0],
      bones: [5.2, 5],
      bend: -1,
      foot: [
        hold(0, rest.left, "left"),
        hold(PUSH + 0.1, rest.left, "left"),
        hold(GO + 0.1, rest.left, "left"),
        hold(GO + 0.3, [-6, -8], "left"),
        hold(GO + 0.72, [-9, 0], "left"),
        hold(GO + 1.1, [-7, -7], "left"),
        hold(GO + 1.45, rest.left, "left"),
      ],
    },
    "right-arm": {
      in: "right",
      hip: [0, 0],
      bones: [5.4, 5.6],
      bend: 1,
      foot: [
        hold(0, rest.right, "right"),
        hold(PUSH - 0.26, rest.right, "right"),
        hold(PUSH, [6.6, 0.4], "hat"),
        hold(PUSH + 0.42, [6.6, 0.4], "hat"),
        hold(PUSH + 0.66, rest.right, "right"),
        hold(TIP, rest.right, "right"),
        hold(TIP + 0.2, [6.6, 0], "hat"),
        hold(TIP + 1.3, [6.6, 0], "hat"),
        hold(TIP + 1.56, rest.right, "right"),
        hold(GO + 0.1, rest.right, "right"),
        hold(GO + 0.3, [9, 0], "right"),
        hold(GO + 0.72, [5, -8.6], "right"),
        hold(GO + 1.1, [9, -1], "right"),
        // One hand on the hat, so that it stays.
        hold(GO + 1.4, [6.4, 0], "hat"),
        hold(EDGE - 0.02, [6.4, 0], "hat"),
        hold(EDGE + 0.2, [6, -9], "right"),
      ],
    },
  },
  loose: {
    "scarf-tail": {
      hz: 2.6,
      damping: 0.28,
      drag: 0.22,
      limit: 70,
      along: 90,
      hangs: true,
    },
  },
};

function hatPath() {
  const fly = caught(HAT - 0.72, 190, HAT, [118, 8], 1.6);
  return {
    x: sequence(fly.x, [
      [TIP + 0.24, 0],
      [TIP + 0.6, 9.4, "sway"],
      [TIP + 1, 9.4],
      [TIP + 1.26, 0, "sway"],
    ]),
    y: sequence(
      fly.y.map(([at, y, ease]) => [at, at === HAT ? 3.6 : y, ease]),
      [
        [HAT + 0.06, 4.3, "out"],
        [HAT + 0.2, 3.6, "sway"],
        [PUSH + 0.04, 3.6],
        [PUSH + 0.18, -0.8, "out"],
        [PUSH + 0.34, 0, "sway"],
      ],
      [
        [TIP + 0.24, 0],
        [TIP + 0.38, -0.7, "out"],
        [TIP + 0.6, 1.6, "sway"],
        [TIP + 1, 1.6],
        [TIP + 1.14, 0, "sway"],
        [TIP + 1.28, 0.7, "in"],
        [TIP + 1.4, 0, "sway"],
      ],
    ),
    r: sequence(
      [
        [0, 330],
        [HAT - 0.72, 330],
        [HAT, 6, "linear"],
        [HAT + 0.14, -4, "out"],
        [HAT + 0.3, 0, "sway"],
        [PUSH + 0.04, 0],
        [PUSH + 0.18, 9, "out"],
        [PUSH + 0.5, 5, "sway"],
      ],
      [
        [TIP + 0.24, 5],
        [TIP + 0.6, 42, "sway"],
        [TIP + 1, 42],
        [TIP + 1.28, -4, "sway"],
        [TIP + 1.44, 0, "sway"],
      ],
    ),
  };
}
