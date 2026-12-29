// Two birds draw the garland open. The coral one brings a light for the candle, against a
// draught, and lights it once more when somebody cannot wait to blow it out.
import { hops, over, sequence, valueAt } from "../../moves.mjs";

const END = 14.4;
const FLOOR = 33.6;

// The set: a post on each side, and the cake between them.
const [LEFT, RIGHT, POST] = [92, 208, 17.5];
const CAKE = 150;
/** The garland is drawn between the posts and hangs down by that much. */
const [WIDE, SAG] = [RIGHT - LEFT, 4.5];

const RISE = 0.2;
const MEET = 1.02;
const LAND = 1.78;
const COME = 2.05;
const HOT = 3.06;
const GUST = 4.02;
const TURN = 4.74;
const CALM = 5.7;
const BACK = 6.22;
const REACH = 7.92;
const LIGHT = 8.34;
const BREATH = 9.55;
const BLOW = 10.24;
const AGAIN = 11.44;
const LIGHT2 = 11.8;
const GO = 12.74;
// The coral one goes after the posts, and the cake with its light is the last.
const DIVE = GO + 0.4;
const DARK = GO + 0.62;

const clamp = (value) => Math.min(1, Math.max(0, value));
const lerp = (from, to, share) => from + (to - from) * share;
const share = (at, from, to) => clamp((at - from) / (to - from));
const soft = (value) => value * value * (3 - 2 * value);

/** A jerk, a moment of doubt, and down. The two on the posts ride along. */
const down = [
  [GO, 0],
  [GO + 0.07, 2.4, "out"],
  [GO + 0.3, 2.4],
  [GO + 0.78, 54, "in"],
];

/** The feet of the two, which hold the ends of the garland: up from behind the cake and
 * apart to the posts. The stage is cut off above, so they keep low. */
const feet = (side) => (at) => {
  const post = side < 0 ? LEFT : RIGHT;
  const near = CAKE + side * 12.5;
  const lag = side < 0 ? 0 : 0.05;
  if (at < MEET)
    return [near, lerp(62, 20.5, 1 - (1 - share(at, 0.5, MEET)) ** 2)];
  const out = share(at, MEET + lag, LAND + lag);
  // Two beats of the wings on the way, a little over the post, and down on it.
  const swoop =
    -1.4 * Math.sin(Math.PI * out ** 1.2) -
    0.9 * Math.sin(out * 4 * Math.PI) * (1 - out);
  // It loses its footing for a moment and comes after the post.
  return [
    lerp(near, post, soft(out)),
    lerp(20.5, POST, soft(out)) + swoop + valueAt(down, at - 0.05 - lag),
  ];
};
const [left, right] = [feet(-1), feet(1)];

const squash = (at, deep = 1) => [
  [at, 1],
  [at + 0.07, [1 + 0.1 * deep, 1 - 0.15 * deep], "out"],
  [at + 0.24, [1 - 0.04 * deep, 1 + 0.05 * deep], "sway"],
  [at + 0.42, 1, "sway"],
];
const flap = (from, to, beats) =>
  Array.from({ length: beats }, (_, index) => {
    const beat = (to - from) / beats;
    return [
      [from + index * beat, 78, "sway"],
      [from + (index + 0.45) * beat, -30, "sway"],
    ];
  }).flat();
/** Joy on the spot: `[at, height]` for each little hop. */
const joy =
  (...leaps) =>
  (at) =>
    leaps.reduce((sum, [start, high]) => {
      const u = share(at, start, start + 0.24);
      return sum - high * 4 * u * (1 - u);
    }, 0);

const [gladLeft, gladRight] = [
  joy([HOT, 2.6], [8.62, 2.6], [8.94, 1.9], [12, 2.6]),
  joy([8.74, 2.6], [9.06, 1.9]),
];
const wings = (lag, ...glad) =>
  sequence(
    [[0, 78]],
    flap(0.5 + lag, LAND + lag, 5),
    [
      [LAND + lag, 74],
      [LAND + 0.2 + lag, 0, "out"],
    ],
    ...glad.map((at) => [
      [at - 0.04, 0],
      [at + 0.07, 46, "out"],
      [at + 0.3, 0, "sway"],
    ]),
    [
      [GO + 0.02 + lag, 0],
      [GO + 0.12 + lag, 44, "out"],
      [GO + 0.32 + lag, 12, "sway"],
      [GO + 0.62 + lag, 84, "out"],
    ],
  );

// The way of the coral one: out of the presents, a hop at a time.
const first = hops(2.42, GUST - 0.1, {
  from: 46,
  to: 87,
  count: 4,
  height: 2.6,
  y: FLOOR,
  ground: 0.5,
  tilt: 4,
  squash: 0.08,
});
const STEP = 7;
const steps = [
  { from: 127, to: 127 - STEP, at: LIGHT + 0.52 },
  { from: 127 - STEP, to: 127, at: AGAIN - 0.34 },
].map(({ from, to, at }) =>
  hops(at, at + 0.24, {
    from,
    to,
    count: 1,
    height: 1.8,
    y: FLOOR,
    tilt: 0,
    squash: 0.05,
  }),
);
const second = hops(BACK + 0.16, REACH - 0.16, {
  from: 87,
  to: 127,
  count: 5,
  height: 1.7,
  y: FLOOR,
  ground: 0.55,
  tilt: 3,
  squash: 0.06,
});

/** The draught pushes to the left, in three waves. */
const wind = (degrees, late = 0) => [
  [GUST + late, 0],
  [GUST + 0.22 + late, degrees, "out"],
  [GUST + 0.42 + late, degrees * 0.62, "sway"],
  [GUST + 0.72 + late, degrees * 1.12, "sway"],
  [GUST + 1.02 + late, degrees * 0.7, "sway"],
  [GUST + 1.3 + late, degrees * 0.95, "sway"],
  [CALM + late, 0, "sway"],
];

const pennants = [0.07, 0.17, 0.27, 0.37, 0.63, 0.73, 0.83, 0.93];
const flags = Object.fromEntries(
  pennants.map((at, index) => [`flag-${index}`, at]),
);

const lit = (at) => [
  [at, [0.2, 0.05]],
  [at + 0.16, [1.2, 1.32], "out"],
  [at + 0.34, [0.94, 0.9], "sway"],
  [at + 0.56, 1, "sway"],
];

export default {
  scene: "candle-courier",
  seconds: END,
  prefix: "anniversary",
  floor: FLOOR,
  stands: { lead: [[0, 0]] },
  parts: {
    glow: { pin: [CAKE, 16] },
    garland: {},
    ...Object.fromEntries(
      Object.entries(flags).map(([name, at]) => [
        name,
        { in: "garland", pin: [WIDE * at, 4 * SAG * at * (1 - at)] },
      ]),
    ),
    posts: {},
    ...Object.fromEntries(
      ["left", "right"].flatMap((name) => [
        [name, {}],
        [`${name}-sit`, { in: name }],
        [`${name}-head`, { in: `${name}-sit`, pin: [3, -9] }],
        [`${name}-wing`, { in: `${name}-sit`, pin: [2.6, -8] }],
      ]),
    ),
    cake: { pin: [CAKE, 34] },
    flame: { in: "cake", pin: [0, -19.6] },
    "smoke-a": { pin: [CAKE, 12] },
    "smoke-b": { pin: [CAKE, 12] },
    puff: {},
    lead: {},
    "lead-sit": { in: "lead" },
    "lead-head": { in: "lead-sit", pin: [3, -9] },
    "lead-wing": { in: "lead-sit", pin: [2.6, -8] },
    spark: { in: "lead-head", pin: [20, -9] },
  },
  poses: {
    posts: {
      y: sequence(
        [
          [0, 26],
          [RISE, 26],
          [RISE + 0.42, 0, "spring"],
        ],
        down,
      ),
    },
    cake: {
      y: [
        [0, 34],
        [RISE + 0.12, 34],
        [RISE + 0.56, 0, "spring"],
        [DARK, 0],
        [DARK + 0.12, -1.4, "sway"],
        [DARK + 0.5, 42, "in"],
      ],
    },

    // It is folded up at first, and hangs deeper then.
    garland: {
      xy: left,
      r: (at) =>
        (Math.atan2(right(at)[1] - left(at)[1], right(at)[0] - left(at)[0]) *
          180) /
        Math.PI,
      s: (at) => {
        const far = Math.hypot(
          right(at)[0] - left(at)[0],
          right(at)[1] - left(at)[1],
        );
        return [far / WIDE, 1 + 0.5 * (1 - far / WIDE)];
      },
      o: [
        [0, 0],
        [0.5, 1, "cut"],
        [GO + 0.95, 0, "cut"],
      ],
    },
    ...Object.fromEntries(
      Object.entries(flags).map(([name, at]) => [
        name,
        {
          r: sequence([[0, 0]], wind(27, (1 - at) * 0.16), [
            [BLOW + 0.1, 0],
            [BLOW + 0.2, at > 0.5 ? 14 : 5, "out"],
            [BLOW + 0.6, 0, "sway"],
          ]),
        },
      ]),
    ),

    left: { xy: (at) => [left(at)[0], left(at)[1] + gladLeft(at)] },
    // theme.css turns it around, for good.
    right: { xy: (at) => [right(at)[0], right(at)[1] + gladRight(at)] },
    "left-sit": {
      s: sequence(
        [[0, 1]],
        squash(LAND),
        squash(HOT + 0.24, 0.6),
        squash(8.86, 0.4),
        squash(12.24, 0.6),
        squash(GO + 0.1, 0.6),
      ),
      r: sequence(
        [[0, -14]],
        [
          [LAND - 0.2, -14],
          [LAND + 0.12, 4, "out"],
          [LAND + 0.4, 0, "sway"],
        ],
        // The light goes by under its tail.
        [
          [HOT - 0.06, 0],
          [HOT + 0.12, 11, "out"],
          [HOT + 0.34, -9, "sway"],
          [HOT + 0.62, 0, "sway"],
        ],
        wind(9, 0.06),
        [
          [GO + 0.05, 0],
          [GO + 0.16, 10, "out"],
          [GO + 0.36, 3, "sway"],
          [GO + 0.7, -9, "in"],
        ],
      ),
    },
    "right-sit": {
      s: sequence(
        [[0, 1]],
        squash(LAND + 0.05),
        squash(8.98, 0.6),
        // It takes the deepest breath of its life.
        [
          [BREATH, 1],
          [BREATH + 0.52, [1.24, 1.07], "sway"],
          [BLOW - 0.02, [1.28, 1.09], "sway"],
          [BLOW + 0.1, [0.94, 0.95], "out"],
          [BLOW + 0.4, 1, "sway"],
        ],
        squash(GO + 0.15, 0.6),
      ),
      r: sequence(
        [[0, -14]],
        [
          [LAND - 0.15, -14],
          [LAND + 0.17, 4, "out"],
          [LAND + 0.45, 0, "sway"],
        ],
        wind(-7, 0),
        [
          [BREATH, 0],
          [BLOW - 0.06, -11, "sway"],
          [BLOW + 0.08, 12, "out"],
          [BLOW + 0.36, 0, "sway"],
        ],
        [
          [GO + 0.1, 0],
          [GO + 0.21, 10, "out"],
          [GO + 0.41, 3, "sway"],
          [GO + 0.75, -9, "in"],
        ],
      ),
    },
    "left-head": {
      // Towards the presents, where a light comes up, and after it all the way.
      s: over(
        [
          [0, [1, 1]],
          [COME + 0.1, [1, 1]],
          [COME + 0.2, [-1, 1], "out"],
          [3.3, [-1, 1]],
          [3.4, [1, 1], "out"],
        ],
        0.3,
      ),
      r: sequence(
        [[0, 0]],
        [
          [COME + 0.4, 0],
          [COME + 0.5, 16, "out"],
          [3.3, 16],
          [3.4, 22, "out"],
          [GUST + 0.1, 22],
          [GUST + 0.3, 10, "sway"],
          [TURN + 0.3, 24, "sway"],
          [REACH - 0.4, 24],
          [REACH, 12, "sway"],
          [LIGHT, 12],
          [LIGHT + 0.12, -8, "out"],
          [LIGHT + 0.6, 6, "sway"],
          [BLOW + 0.12, 6],
          [BLOW + 0.24, -12, "out"],
          [BLOW + 0.9, -12],
          [BLOW + 1, 6, "out"],
          [GO + 0.06, 6],
          [GO + 0.16, 26, "out"],
          [GO + 0.4, 26],
          [GO + 0.52, -8, "out"],
        ],
      ),
    },
    "right-head": {
      s: over(
        [
          [0, [1, 1]],
          [BLOW + 0.78, [1, 1]],
          [BLOW + 0.88, [-1, 1], "out"],
          [LIGHT2 + 0.22, [-1, 1]],
          [LIGHT2 + 0.32, [1, 1], "out"],
        ],
        0.3,
      ),
      r: sequence(
        [[0, 0]],
        [
          [COME + 0.5, 0],
          [COME + 0.6, 10, "out"],
          [REACH - 0.4, 12, "sway"],
          [LIGHT, 12],
          [LIGHT + 0.12, -8, "out"],
          [LIGHT + 0.6, 6, "sway"],
          [BREATH, 6],
          [BLOW - 0.06, -22, "sway"],
          [BLOW + 0.06, 18, "out"],
          [BLOW + 0.4, 6, "sway"],
          [BLOW + 0.88, 6],
          [BLOW + 1, -14, "out"],
          [LIGHT2 + 0.22, -14],
          [LIGHT2 + 0.34, 8, "out"],
          [GO + 0.11, 8],
          [GO + 0.21, 26, "out"],
          [GO + 0.45, 26],
          [GO + 0.57, -8, "out"],
        ],
      ),
    },
    "left-wing": { r: wings(0, HOT, 8.62, 8.94, 12) },
    "right-wing": { r: wings(0.05, 8.74, 9.06) },

    lead: {
      x: sequence(
        [[0, 42]],
        [
          [COME, 42],
          [COME + 0.3, 46, "out"],
        ],
        first.x,
        second.x,
        steps[0].x,
        steps[1].x,
        [
          [DIVE, 127],
          [DIVE + 0.46, 143, "linear"],
        ],
      ),
      y: sequence(
        [[0, 70]],
        [
          [COME, 70],
          [COME + 0.34, FLOOR, "out"],
        ],
        first.y,
        second.y,
        steps[0].y,
        steps[1].y,
        // Head first into the cloud.
        [
          [DIVE, FLOOR],
          [DIVE + 0.16, FLOOR - 8, "throw"],
          [DIVE + 0.48, 74, "drop"],
        ],
      ),
      // With its back to the wind it is a wall for the light.
      s: over(
        [
          [0, [1, 1]],
          [TURN, [1, 1]],
          [TURN + 0.14, [-1, 1], "out"],
          [BACK, [-1, 1]],
          [BACK + 0.14, [1, 1], "out"],
        ],
        0.3,
      ),
    },
    "lead-sit": {
      s: sequence(
        [[0, 1]],
        first.s,
        [
          [GUST + 0.1, 1],
          [TURN + 0.14, 1],
          [TURN + 0.3, [1.06, 0.9], "out"],
          [CALM, [1.06, 0.9]],
          [CALM + 0.3, 1, "sway"],
        ],
        second.s,
        [
          [LIGHT + 0.12, 1],
          [LIGHT + 0.5, [1.08, 1.06], "sway"],
          [BLOW, [1.08, 1.06]],
          [BLOW + 0.2, 0.97, "out"],
          [BLOW + 0.5, 1, "sway"],
        ],
      ),
      r: sequence(
        [[0, -4]],
        first.r.map(([at, degrees, ease]) => [at, degrees - 4, ease]),
        [
          [GUST, -4],
          [GUST + 0.24, 7, "out"],
          [TURN, 12, "sway"],
          [TURN + 0.14, 4, "out"],
          [CALM, 4],
          [BACK, 0, "sway"],
        ],
        second.r.map(([at, degrees, ease]) => [at, degrees - 7, ease]),
        // Slowly down to the wick, and back when it burns.
        [
          [REACH, -7],
          [LIGHT - 0.06, 0.6, "sway"],
          [LIGHT + 0.04, 0.6],
          [LIGHT + 0.34, -10, "out"],
          [LIGHT + 0.9, -7, "sway"],
          [BLOW + 0.06, -7],
          [BLOW + 0.2, -13, "out"],
          [AGAIN - 0.3, -13],
          [AGAIN - 0.06, -8, "sway"],
          [LIGHT2 - 0.06, 0.6, "sway"],
          [LIGHT2 + 0.04, 0.6],
          [LIGHT2 + 0.34, -8, "out"],
          [DIVE - 0.1, -4, "sway"],
          [DIVE + 0.02, -18, "out"],
          [DIVE + 0.4, 62, "sway"],
        ],
      ),
    },
    "lead-head": {
      s: over(
        [
          [0, [1, 1]],
          [CALM + 0.12, [1, 1]],
          [CALM + 0.22, [-1, 1], "out"],
          [BACK, [-1, 1]],
          [BACK + 0.14, [1, 1], "out"],
        ],
        0.3,
      ),
      // It watches them go.
      r: [
        [0, 0],
        [GO + 0.16, 0],
        [GO + 0.26, -12, "out"],
        [DIVE - 0.04, -12],
        [DIVE + 0.08, 0, "sway"],
      ],
    },
    "lead-wing": {
      // It puts a wing around the light.
      r: sequence(
        [[0, 0]],
        [
          [TURN + 0.06, 0],
          [TURN + 0.3, 84, "out"],
          [CALM + 0.1, 80],
          [CALM + 0.36, 0, "sway"],
        ],
        [
          [LIGHT + 0.3, 0],
          [LIGHT + 0.4, 50, "out"],
          [LIGHT + 0.62, 0, "sway"],
        ],
      ),
    },
    spark: {
      r: sequence(
        [[0, 0]],
        [
          [GUST + 0.02, 0],
          [GUST + 0.2, -62, "out"],
          [GUST + 0.38, -34, "sway"],
          [GUST + 0.66, -74, "out"],
          [TURN + 0.02, -70],
          [TURN + 0.2, 0, "out"],
        ],
        [
          [BLOW + 0.1, 0],
          [BLOW + 0.2, -58, "out"],
          [BLOW + 0.5, 6, "sway"],
          [BLOW + 0.8, 0, "sway"],
        ],
      ),
      s: sequence(
        [[0, 1]],
        [
          [2.6, 1],
          [2.9, 0.92, "sway"],
          [3.3, 1.05, "sway"],
          [GUST, 1],
          [GUST + 0.2, 0.74, "out"],
          [GUST + 0.4, 0.86, "sway"],
          [GUST + 0.66, 0.34, "out"],
          [TURN + 0.5, 0.3, "sway"],
          [CALM - 0.24, 0.62, "sway"],
          [CALM - 0.06, 0.55, "sway"],
          [CALM + 0.3, 1.08, "sway"],
          [CALM + 0.6, 1, "sway"],
          [7, 0.94, "sway"],
          [7.6, 1.04, "sway"],
          [LIGHT, 1, "sway"],
          [BLOW + 0.1, 1],
          [BLOW + 0.22, 0.6, "out"],
          [BLOW + 0.7, 1, "sway"],
        ],
      ),
    },

    flame: {
      o: [
        [0, 0],
        [LIGHT, 1, "cut"],
        [BLOW + 0.27, 0, "cut"],
        [LIGHT2, 1, "cut"],
      ],
      s: sequence(
        [[0, [0.2, 0.05]]],
        lit(LIGHT),
        [
          [9.2, 1],
          [9.5, [1.03, 0.94], "sway"],
          [9.9, 1, "sway"],
          [BLOW + 0.1, 1],
          [BLOW + 0.27, [0.7, 0.3], "in"],
        ],
        lit(LIGHT2),
      ),
      r: sequence(
        [[0, 0]],
        [
          [BLOW + 0.1, 0],
          [BLOW + 0.2, -66, "out"],
          [BLOW + 0.27, -80],
          [LIGHT2 - 0.1, 0, "cut"],
        ],
      ),
    },
    glow: {
      o: [
        [0, 0],
        [LIGHT, 0],
        [LIGHT + 0.36, 1, "out"],
        [BLOW + 0.12, 1],
        [BLOW + 0.3, 0, "sway"],
        [LIGHT2, 0],
        [LIGHT2 + 0.36, 1, "out"],
        [DARK + 0.1, 1],
        [DARK + 0.48, 0, "in"],
      ],
      s: [
        [0, 0.5],
        [LIGHT, 0.5],
        [LIGHT + 0.5, 1, "spring"],
        [LIGHT2 - 0.1, 1],
        [LIGHT2, 0.6, "cut"],
        [LIGHT2 + 0.5, 1, "spring"],
      ],
      y: [
        [0, 0],
        [DARK, 0],
        [DARK + 0.12, -1.4, "sway"],
        [DARK + 0.5, 42, "in"],
      ],
    },
    puff: {
      o: [
        [0, 0],
        [BLOW + 0.02, 0.9, "cut"],
        [BLOW + 0.12, 0.9],
        [BLOW + 0.32, 0, "sway"],
      ],
      x: [
        [0, 194],
        [BLOW + 0.02, 194],
        [BLOW + 0.3, 152, "out"],
      ],
      y: [
        [0, 11],
        [BLOW + 0.02, 11],
        [BLOW + 0.3, 12.4, "out"],
      ],
      s: [
        [0, 0.4],
        [BLOW + 0.02, 0.4],
        [BLOW + 0.3, 1.15, "out"],
      ],
    },
    "smoke-a": {
      o: [
        [0, 0],
        [BLOW + 0.32, 0],
        [BLOW + 0.42, 0.85, "out"],
        [BLOW + 0.8, 0.8],
        [BLOW + 1.35, 0, "sway"],
      ],
      x: [
        [0, 0],
        [BLOW + 0.32, 0],
        [BLOW + 0.7, -2.6, "sway"],
        [BLOW + 1.35, 1.6, "sway"],
      ],
      y: [
        [0, 2],
        [BLOW + 0.32, 2],
        [BLOW + 1.35, -11, "linear"],
      ],
      s: [
        [0, 0.3],
        [BLOW + 0.32, 0.3],
        [BLOW + 1.35, 1.1, "out"],
      ],
    },
    "smoke-b": {
      o: [
        [0, 0],
        [BLOW + 0.56, 0],
        [BLOW + 0.68, 0.7, "out"],
        [BLOW + 0.95, 0.65],
        [BLOW + 1.5, 0, "sway"],
      ],
      x: [
        [0, 0],
        [BLOW + 0.56, 0],
        [BLOW + 0.95, 2, "sway"],
        [BLOW + 1.5, -1.6, "sway"],
      ],
      y: [
        [0, 2],
        [BLOW + 0.56, 2],
        [BLOW + 1.5, -9, "linear"],
      ],
      s: [
        [0, 0.3],
        [BLOW + 0.56, 0.3],
        [BLOW + 1.5, 0.9, "out"],
      ],
    },
  },
  loose: {
    // Flames point up, whatever the bird does, and lean back on the way.
    spark: {
      hz: 3.4,
      damping: 0.42,
      drag: 0.42,
      limit: 50,
      along: -90,
      hangs: true,
    },
    ...Object.fromEntries(
      Object.keys(flags).map((name) => [
        name,
        {
          hz: 2.7,
          damping: 0.24,
          drag: 0.16,
          limit: 34,
          along: 90,
          hangs: true,
        },
      ]),
    ),
  },
};
