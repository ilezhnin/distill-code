// Buckled shoes dance a jig on a flat stone, and nobody is in them.
import { valueAt } from "../../keys.mjs";
import { arc, sequence } from "../../moves.mjs";

const END = 14;
/** The top of the stone. */
const FLOOR = 28.8;
/** Where the heels stand: the pair side by side, and after the leap. */
const NEAR = 112;
const FAR = 127;
const LANDED = { near: 143, far: 118 };
/** The far shoe steps closer, and its toe stands on the end of the undone lace. */
const STEPPED = 123.5;
const PINCH = [STEPPED + 18.5, FLOOR - 0.6];
/** Half of the lace: straight it lets the near shoe go so far and no farther. */
const LACE = 12.5;

/** The pair comes up on its stone as on the lift of a stage, once the stage is there. */
const LIFT = 0.5;
const UP = LIFT + 0.6;
const DEEP = 27;
const lift = (rest) => [
  [0, rest + DEEP],
  [LIFT, rest + DEEP],
  [UP - 0.12, rest - 1, "out"],
  [UP, rest, "sway"],
];
const WAKE = 1.6;
const ANSWER = 2.4;
const DANCE = 3.35;
const BEAT = 0.46;
const KICK_NEAR = DANCE;
const KICK_FAR = DANCE + 2 * BEAT;
const HEEL = KICK_FAR + 2 * BEAT;
const CROSS = HEEL + 3 * BEAT;
const CROUCH = CROSS + 2 * BEAT;
const LEAP = CROUCH + 0.34;
const AIR = 0.9;
const LAND = LEAP + AIR;
const LOOK = LAND + 0.72;
const LEAVE = LOOK + 1;
const HELD = LEAVE + 0.24;
const FREE = HELD + 0.76;
const OFF = FREE + 0.18;
/** The two moments at which the heels touch. */
const CLICKS = [LEAP + 0.34, LEAP + 0.52];

/** Feet that hop on the spot while the other one shows off. */
const hop = (start, height, time = 0.3) =>
  arc([start, 0, FLOOR], [start + time, 0, FLOOR], height).y;
/** The toe goes up and slaps down, round the heel. */
const tap = (at, degrees = 17) => [
  [at, 0],
  [at + 0.11, -degrees, "out"],
  [at + 0.2, 0, "in"],
];
/** It lands hard: flat, a little long, and at rest. */
const thump = (at, by = 0.16) => [
  [at, 1],
  [at + 0.06, [1 + by * 0.6, 1 - by], "out"],
  [at + 0.2, [1 - by * 0.2, 1 + by * 0.3], "sway"],
  [at + 0.34, 1, "sway"],
];

/** A foot that swings forward from the hip with its toe stretched, and comes home. */
const kick = (at, home, reach) => ({
  x: [
    [at, home],
    [at + 0.12, home - 3, "sway"],
    [at + 0.38, home + reach, "out"],
    [at + 0.52, home + reach + 0.6],
    [at + 0.84, home, "sway"],
  ],
  y: [
    [at, FLOOR],
    [at + 0.12, FLOOR - 3, "sway"],
    [at + 0.38, FLOOR - 9.5, "out"],
    [at + 0.52, FLOOR - 9.2, "sway"],
    [at + 0.84, FLOOR, "in"],
  ],
  r: [
    [at, 0],
    [at + 0.12, 26, "sway"],
    [at + 0.38, -4, "out"],
    [at + 0.52, 2, "sway"],
    [at + 0.7, 14, "sway"],
    [at + 0.84, 0, "in"],
  ],
});

/** Off the stone and down behind it, in hops. */
const leave = (start, stops, late) => {
  const leaps = stops.slice(1).map((to, index) => {
    const at = start + late + index * 0.27;
    return arc([at, stops[index], FLOOR], [at + 0.25, to, FLOOR], 6.5);
  });
  const down = arc(
    [start + late + 0.81, stops.at(-1), FLOOR],
    [start + late + 1.16, stops.at(-1) + 24, 58],
    5,
  );
  return {
    x: sequence(...leaps.map(({ x }) => x), down.x),
    y: sequence(...leaps.map(({ y }) => y), down.y),
    end: start + late + 1.16,
  };
};
const NEAR_STOPS = [146, 164, 183, 201];
const nearOff = leave(OFF, NEAR_STOPS, 0);
const farOff = leave(OFF, [STEPPED, 148, 174, 200], 0.2);

/** Heel to heel in the air. The near one turns over and looks to the left meanwhile. */
const middle = 131;
const flight = arc([LEAP, 0, FLOOR], [LAND, 0, FLOOR], 14.6).y;
const knock = (side) => [
  [LEAP + 0.22, middle + side * 4, "sway"],
  [CLICKS[0] - 0.02, middle - side * 0.7, "in"],
  [CLICKS[0] + 0.03, middle - side * 0.7],
  [CLICKS[0] + 0.1, middle + side * 2.8, "out"],
  [CLICKS[1] - 0.02, middle - side * 0.7, "in"],
  [CLICKS[1] + 0.03, middle - side * 0.7],
  [CLICKS[1] + 0.12, middle + side * 2.4, "out"],
];

const near = {
  x: sequence(
    [[0, NEAR]],
    kick(KICK_NEAR, NEAR, 30).x,
    [[KICK_FAR, NEAR]],
    // Heel in front, toe behind, heel in front, and home.
    [
      [HEEL, NEAR],
      [HEEL + 0.18, NEAR + 28, "sway"],
      [HEEL + 0.38, NEAR + 28],
      [HEEL + 0.6, NEAR - 6, "sway"],
      [HEEL + 0.78, NEAR - 6],
      [HEEL + 1, NEAR + 28, "sway"],
      [HEEL + 1.16, NEAR + 28],
      [HEEL + 1.36, NEAR, "sway"],
    ],
    [
      [CROSS, NEAR],
      [CROSS + 0.3, NEAR + 27, "sway"],
      [CROSS + 0.48, NEAR + 27],
      [CROSS + 0.8, NEAR, "sway"],
      [LEAP, NEAR],
    ],
    knock(-1),
    [
      [LAND, LANDED.near, "sway"],
      [LEAVE, LANDED.near],
    ],
    // It goes, and does not get far.
    [
      [LEAVE + 0.02, LANDED.near],
      [HELD, 151.8, "linear"],
      [HELD + 0.09, 148.6, "out"],
      [HELD + 0.28, 146, "in"],
      [OFF, 146],
    ],
    nearOff.x,
  ),
  y: sequence(
    lift(FLOOR),
    kick(KICK_NEAR, NEAR, 30).y,
    hop(KICK_FAR + 0.08, 4.5),
    hop(KICK_FAR + 0.54, 3.5),
    [
      [HEEL, FLOOR],
      [HEEL + 0.09, FLOOR - 5, "throw"],
      [HEEL + 0.18, FLOOR, "drop"],
      [HEEL + 0.38, FLOOR],
      [HEEL + 0.49, FLOOR - 7, "throw"],
      [HEEL + 0.6, FLOOR, "drop"],
      [HEEL + 0.78, FLOOR],
      [HEEL + 0.89, FLOOR - 7, "throw"],
      [HEEL + 1, FLOOR, "drop"],
      [HEEL + 1.16, FLOOR],
      [HEEL + 1.26, FLOOR - 5, "throw"],
      [HEEL + 1.36, FLOOR, "drop"],
    ],
    arc([CROSS, 0, FLOOR], [CROSS + 0.3, 0, FLOOR], 7).y,
    arc([CROSS + 0.48, 0, FLOOR], [CROSS + 0.8, 0, FLOOR], 7).y,
    flight,
    [
      [LEAVE, FLOOR],
      [HELD, FLOOR - 5, "throw"],
      [HELD + 0.09, FLOOR - 8.4, "out"],
      [HELD + 0.28, FLOOR, "drop"],
      [OFF, FLOOR],
    ],
    nearOff.y,
  ),
  r: sequence(
    [[0, 0]],
    tap(WAKE),
    tap(WAKE + 0.38),
    [[DANCE - 0.1, 0]],
    kick(KICK_NEAR, NEAR, 30).r,
    [
      [KICK_FAR + 0.08, 0],
      [KICK_FAR + 0.23, 9, "sway"],
      [KICK_FAR + 0.38, 0, "sway"],
      [KICK_FAR + 0.54, 0],
      [KICK_FAR + 0.69, 9, "sway"],
      [KICK_FAR + 0.84, 0, "sway"],
    ],
    [
      [HEEL, 0],
      [HEEL + 0.18, -30, "sway"],
      [HEEL + 0.38, -30],
      [HEEL + 0.58, 0, "sway"],
      [HEEL + 0.8, 0],
      [HEEL + 1, -30, "sway"],
      [HEEL + 1.16, -30],
      [HEEL + 1.36, 0, "sway"],
    ],
    [
      [CROSS, 0],
      [CROSS + 0.12, 12, "sway"],
      [CROSS + 0.3, 0, "sway"],
      [CROSS + 0.48, 0],
      [CROSS + 0.62, 12, "sway"],
      [CROSS + 0.8, 0, "sway"],
    ],
    // Upright while it is edge on, so nobody sees where it changes sides.
    [
      [LEAP, 0],
      [LEAP + 0.06, 12, "out"],
      [LEAP + 0.13, 0, "sway"],
      [LEAP + 0.15, 0],
      [CLICKS[0], -44, "sway"],
      [CLICKS[0] + 0.09, -34, "out"],
      [CLICKS[1], -44, "in"],
      [CLICKS[1] + 0.04, -44],
      [LAND - 0.17, 0, "sway"],
      [LAND, 0],
    ],
    [
      [LAND + 0.4, 0],
      [LAND + 0.5, -9, "out"],
      [LOOK + 0.06, -9],
      [LOOK + 0.2, 0, "sway"],
    ],
    [
      [LEAVE, 0],
      [HELD, -8, "sway"],
      [HELD + 0.09, 12, "out"],
      [HELD + 0.28, 0, "in"],
      [HELD + 0.46, 0],
      [HELD + 0.58, -12, "out"],
      [FREE, -12],
      [OFF, 0, "sway"],
      [nearOff.end, 34, "sway"],
    ],
  ),
  s: sequence(
    [[0, 1]],
    [
      [CROUCH, 1],
      [CROUCH + 0.26, [1.08, 0.82], "sway"],
      [LEAP, [0.94, 1.08], "in"],
      [LEAP + 0.13, [0.12, 1.02], "sway"],
      [LEAP + 0.14, [-0.12, 1.02], "cut"],
      [LEAP + 0.27, [-1, 1], "out"],
      [CLICKS[1] + 0.06, [-1, 1]],
      [LAND - 0.17, [-0.12, 1], "in"],
      [LAND - 0.16, [0.12, 1], "cut"],
      [LAND - 0.03, 1, "out"],
    ],
    thump(LAND),
    thump(HELD + 0.28, 0.2),
  ),
};
const far = {
  x: sequence(
    [[0, FAR]],
    [[KICK_NEAR, FAR]],
    kick(KICK_FAR, FAR, 18).x,
    [
      [CROSS, FAR],
      [CROSS + 0.3, FAR - 15, "sway"],
      [CROSS + 0.48, FAR - 15],
      [CROSS + 0.8, FAR, "sway"],
      [LEAP, FAR],
    ],
    knock(1),
    [[LAND + 0.07, LANDED.far, "sway"]],
    // It comes closer, points at the lace, and stands on it.
    [
      [LOOK + 0.34, LANDED.far],
      [LOOK + 0.52, STEPPED, "sway"],
      [OFF + 0.2, STEPPED],
    ],
    farOff.x,
  ),
  y: sequence(
    lift(FLOOR - 1),
    ...[
      [KICK_NEAR + 0.08, 4.5],
      [KICK_NEAR + 0.54, 3.5],
      [HEEL + 0.24, 3],
      [HEEL + 0.66, 3],
      [HEEL + 1.06, 3],
    ].map(([at, height]) =>
      hop(at, height).map(([t, y, ease]) => [t, y - 1, ease]),
    ),
    kick(KICK_FAR, FAR, 18).y.map(([t, y, ease]) => [t, y - 1, ease]),
    [[CROSS, FLOOR - 1]],
    arc([CROSS, 0, FLOOR - 1], [CROSS + 0.3, 0, FLOOR - 1], 3).y,
    arc([CROSS + 0.48, 0, FLOOR - 1], [CROSS + 0.8, 0, FLOOR - 1], 3).y,
    [[LEAP, FLOOR - 1]],
    flight.map(([t, y, ease]) => [t === LAND ? LAND + 0.07 : t, y - 1, ease]),
    [
      [LOOK + 0.34, FLOOR - 1],
      [LOOK + 0.43, FLOOR - 4, "out"],
      [LOOK + 0.52, FLOOR - 1, "in"],
      [OFF + 0.2, FLOOR - 1],
    ],
    farOff.y,
  ),
  r: sequence(
    [[0, 0]],
    tap(ANSWER),
    tap(ANSWER + 0.24),
    tap(ANSWER + 0.48),
    [
      [KICK_NEAR + 0.08, 0],
      [KICK_NEAR + 0.23, 9, "sway"],
      [KICK_NEAR + 0.38, 0, "sway"],
      [KICK_NEAR + 0.54, 0],
      [KICK_NEAR + 0.69, 9, "sway"],
      [KICK_NEAR + 0.84, 0, "sway"],
    ],
    kick(KICK_FAR, FAR, 18).r,
    [
      [LEAP, 0],
      [LEAP + 0.24, 32, "sway"],
      [CLICKS[0], 44, "sway"],
      [CLICKS[0] + 0.09, 34, "out"],
      [CLICKS[1], 44, "in"],
      [LAND - 0.2, 26, "sway"],
      [LAND + 0.07, 0, "in"],
    ],
    [
      [LOOK, 0],
      [LOOK + 0.12, -15, "out"],
      [LOOK + 0.34, -15],
      [LOOK + 0.52, -20, "sway"],
      [LOOK + 0.62, 0, "in"],
      [LOOK + 0.78, 0],
      [LOOK + 0.88, -14, "out"],
      [LOOK + 0.97, 0, "in"],
    ],
    [
      [FREE - 0.32, 0],
      [FREE - 0.2, -27, "out"],
      [OFF + 0.16, -27],
      [OFF + 0.3, 4, "sway"],
      [farOff.end, 30, "sway"],
    ],
  ),
  s: sequence(
    [[0, 1]],
    [
      [CROUCH, 1],
      [CROUCH + 0.26, [1.08, 0.82], "sway"],
      [LEAP, [0.94, 1.08], "in"],
      [LEAP + 0.3, 1, "sway"],
    ],
    thump(LAND + 0.07),
  ),
};
/** Up on the ball of the foot. */
const ball = {
  near: sequence(
    [[0, 0]],
    [
      [DANCE - 0.4, 0],
      [DANCE - 0.18, 24, "sway"],
      [DANCE - 0.06, 0, "in"],
    ],
    [
      [HEEL + 0.4, 0],
      [HEEL + 0.58, 44, "sway"],
      [HEEL + 0.78, 44],
      [HEEL + 0.94, 0, "sway"],
    ],
  ),
  far: [
    [0, 0],
    [DANCE - 0.36, 0],
    [DANCE - 0.14, 24, "sway"],
    [DANCE - 0.02, 0, "in"],
    [HEEL + 0.38, 0],
    [HEEL + 0.54, 14, "sway"],
    [HEEL + 0.7, 0, "sway"],
  ],
};

const spark = (at, dx, height, turn) => {
  const { x, y } = arc([at, middle, 18], [at + 0.62, middle + dx, 32], height);
  return {
    x: sequence([[0, middle]], x),
    y: sequence([[0, 18]], y),
    s: [
      [0, 0],
      [at, 0],
      [at + 0.01, 0.4, "cut"],
      [at + 0.14, 1.1, "out"],
      [at + 0.36, 0.8, "sway"],
      [at + 0.62, 0, "in"],
    ],
    r: [
      [0, 0],
      [at, 0],
      [at + 0.62, turn, "linear"],
    ],
  };
};
/** The knot slips at the second click. */
const SLIP = CLICKS[1] + 0.02;
/** Where the knot is on the stage. The lace is pinned there and not to the shoe, which
 * would mirror it when it turns over. */
const sizes = near.s.map(([at, size, ease]) => [
  at,
  [size].flat().concat(size).slice(0, 2),
  ease,
]);
const knot = (at) => {
  const [x, y, r] = [near.x, near.y, near.r].map((track) => valueAt(track, at));
  const [across, up] = valueAt(sizes, at);
  const [dx, dy, turned] = [9.8 * across, -11.4 * up, (r * Math.PI) / 180];
  return [
    x + dx * Math.cos(turned) - dy * Math.sin(turned),
    y + dx * Math.sin(turned) + dy * Math.cos(turned),
  ];
};
/** The end of the undone lace. It flies, falls, is stood on, and hops along behind. */
const HEM = FLOOR - 0.6;
const behind = (index) => [NEAR_STOPS[index] - (index ? 4 : -4), HEM];
const lace = [
  [0, [12, -14], "sway", { on: "near" }],
  [SLIP, [12, -14], "sway", { on: "near" }],
  [SLIP + 0.16, [98, 9], "out"],
  [LAND + 0.08, [122, 13], "sway"],
  [LAND + 0.32, [139, HEM], "drop"],
  [LAND + 0.5, PINCH, "out"],
  [FREE - 0.1, PINCH],
  [FREE + 0.12, behind(0), "out"],
  ...[0, 1, 2].flatMap((index) => [
    [OFF + index * 0.27 + 0.09, behind(index)],
    [OFF + index * 0.27 + 0.34, behind(index + 1), "sway", { lift: 5 }],
  ]),
  [OFF + 0.9, behind(3)],
  [nearOff.end + 0.08, [222, 46], "in", { lift: 8 }],
];

export default {
  scene: "empty-shoes",
  seconds: END,
  prefix: "patrick",
  floor: FLOOR,
  parts: {
    field: { pin: [0, 34] },
    stone: { pin: [146, 31.4] },
    far: {},
    "far-ball": { in: "far", pin: [12.4, 0] },
    "far-bow": { in: "far-ball", pin: [-3, -11.6] },
    near: {},
    "near-ball": { in: "near", pin: [12.4, 0] },
    short: { in: "near-ball", pin: [-3, -11.4] },
    "near-bow": { in: "near-ball", pin: [-3, -11.6] },
    laces: {},
    "spark-a": {},
    "spark-b": {},
    "spark-c": {},
    "spark-d": {},
    turf: { pin: [0, 34] },
  },
  poses: {
    field: {
      y: [
        [0, 8],
        [0.5, 0, "out"],
        [END - 1.1, 0],
        [END - 0.7, 9, "in"],
      ],
    },
    turf: {
      y: [
        [0, 6],
        [0.45, 0, "out"],
        [END - 1.05, 0],
        [END - 0.65, 7, "in"],
      ],
    },
    // The stone gives way under the landing, by a hair.
    stone: {
      y: sequence(lift(0), [
        [LAND, 0],
        [LAND + 0.06, 0.9, "out"],
        [LAND + 0.24, 0, "sway"],
        [HELD + 0.26, 0],
        [HELD + 0.32, 0.6, "out"],
        [HELD + 0.48, 0, "sway"],
        [END - 1.25, 0],
        [END - 0.8, 10, "in"],
      ]),
    },
    near,
    far,
    "near-ball": { r: ball.near },
    "far-ball": { r: ball.far },
    "near-bow": {
      s: [
        [0, 1],
        [CLICKS[0], 1],
        [CLICKS[0] + 0.05, [1.25, 0.85], "out"],
        [CLICKS[0] + 0.14, 1, "sway"],
        [SLIP, [1.4, 0.6], "in"],
      ],
      o: [
        [0, 1],
        [SLIP, 0, "cut"],
      ],
    },
    short: {
      o: [
        [0, 0],
        [SLIP, 1, "cut"],
      ],
      s: [
        [0, 0.5],
        [SLIP, 0.5],
        [SLIP + 0.14, 1, "out"],
      ],
      r: [
        [0, 60],
        [SLIP, 60],
        [SLIP + 0.3, 24, "sway"],
        [LAND + 0.3, 20, "sway"],
      ],
    },
    laces: {
      xy: knot,
      o: [
        [0, 0],
        [SLIP, 1, "cut"],
      ],
      s: [
        [0, 0.2],
        [SLIP, 0.2],
        [SLIP + 0.15, 1, "out"],
      ],
    },
    "spark-a": spark(CLICKS[0], -12, 6, 180),
    "spark-b": spark(CLICKS[0] + 0.02, 11, 7, -160),
    "spark-c": spark(CLICKS[1], -7, 9, -200),
    "spark-d": spark(CLICKS[1] + 0.02, 15, 5, 150),
  },
  legs: {
    lace: {
      in: "laces",
      hip: [0, 0],
      bones: [LACE, LACE],
      bend: 1,
      foot: lace,
    },
  },
  loose: {
    short: {
      hz: 2.4,
      damping: 0.24,
      drag: 0.16,
      along: 90,
      limit: 60,
      hangs: true,
    },
  },
};
