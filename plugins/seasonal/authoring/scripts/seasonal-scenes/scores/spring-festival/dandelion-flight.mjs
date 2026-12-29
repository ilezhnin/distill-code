// A ladybird climbs a dandelion clock and enjoys the view. A gust takes the seeds, and
// the last one takes the ladybird along.
import { fitKeys } from "../../keys.mjs";
import { blink, flap, shake, sequence, valueAt } from "../../moves.mjs";

const END = 14.8;
const GROUND = 31;
const RISE = 0.35;
const WALK = [1.15, 3.5];
const CLIMB = [4.05, 5.75];
const VIEW = 6.2;
const GUST = 8.2;
const ALONE = 9.7;
const LIFT = 10.55;
const GO = 11.55;
const AWAY = 13.3;

/** The stalk has a joint in the middle, so that it bends and does not only lean. */
const FOOT = [150, 36];
const HALF = 11.5;
const turnedBy = ([x, y], degrees) => {
  const [sin, cos] = [
    Math.sin((degrees * Math.PI) / 180),
    Math.cos((degrees * Math.PI) / 180),
  ];
  return [x * cos - y * sin, x * sin + y * cos];
};
const keys = (move, from, to, slack) => {
  const count = Math.max(2, Math.ceil((to - from) * 60));
  return fitKeys(
    Array.from({ length: count + 1 }, (_, step) => {
      const at = from + ((to - from) * step) / count;
      return [at, move(at)];
    }),
    slack,
  );
};
const ease = (share) => {
  const s = Math.min(1, Math.max(0, share));
  return s * s * (3 - 2 * s);
};

/** Degrees each half bends to the right: the weight of the climber, the gusts, the rest. */
const swing = (at, start, amount, hz, damping) =>
  at < start
    ? 0
    : amount *
      Math.exp(-damping * (at - start)) *
      Math.sin(2 * Math.PI * hz * (at - start));
const bend = (at) => {
  const weight =
    3.2 * ease((at - CLIMB[0]) / 1.4) - 3.2 * ease((at - LIFT - 0.1) / 0.14);
  const blow =
    15 * ease((at - GUST) / 0.45) * (1 - ease((at - GUST - 1.15) / 0.7));
  const flutter =
    at > GUST + 0.3 && at < GUST + 1.5
      ? 1.8 *
        Math.sin((at - GUST) * 19) *
        ease((at - GUST - 0.3) / 0.3) *
        (1 - ease((at - GUST - 1.1) / 0.4))
      : 0;
  const second =
    8 * ease((at - LIFT + 0.5) / 0.45) * (1 - ease((at - LIFT - 0.05) / 0.12));
  return (
    1.5 +
    weight +
    blow +
    flutter +
    second +
    swing(at, RISE + 0.35, 4, 1.5, 2.6) +
    swing(at, CLIMB[1] + 0.1, 3, 1.3, 2.2) +
    swing(at, GUST + 1.5, -5, 1.2, 1.9) +
    swing(at, LIFT + 0.12, -13, 1.7, 1.7)
  );
};
const up = [
  [0, 46],
  [RISE, 46],
  [RISE + 0.5, -1.6, "out"],
  [RISE + 0.85, 0, "sway"],
  [AWAY - 0.35, 0],
  [AWAY - 0.1, -1.2, "sway"],
  [AWAY + 0.35, 46, "in"],
];
/** The place `px` up the stalk, `side` px beside it, and where it points there. */
const stalkAt = (px, side, at) => {
  const lower = bend(at);
  const share = Math.min(px, HALF);
  const [ax, ay] = turnedBy([side, -share], lower);
  const rest = Math.max(0, px - HALF);
  const [bx, by] = rest ? turnedBy([0, -rest], lower * 2) : [0, 0];
  return {
    x: FOOT[0] + ax + bx,
    y: FOOT[1] + valueAt(up, at) + ay + by,
    turn: rest ? lower * 2 : lower,
  };
};

const TOP = HALF * 2;
/** The last seed stands behind the ladybird like a parasol. */
const LEFT_OVER = -19;
/** The seeds around the head: degrees from upright and the moment each one leaves. */
const clock = [
  [96, GUST + 0.42],
  [64, GUST + 0.3],
  [32, GUST + 0.55],
  [-96, GUST + 1.02],
  [-64, GUST + 0.86],
  [-32, GUST + 0.7],
  [128, GUST + 0.62],
  [-128, GUST + 1.18],
  [LEFT_OVER, LIFT],
];
const LAST = clock.length;
const flights = clock.map(([turn, leaves], index) => {
  const from = stalkAt(TOP, 0, leaves);
  const last = index + 1 === LAST;
  const rises = 5 + ((index * 5) % 9);
  const far = 235 + ((index * 37) % 60);
  const takes = 1.5 + ((index * 0.31) % 0.5);
  return { turn, leaves, from, last, rises, far, takes };
});

/** The ladybird: along the ground, up the stalk, over the clock, and away on its seed. */
const walkX = [
  [WALK[0], 38],
  [WALK[0] + 1.05, 98, "sway"],
  [WALK[0] + 1.55, 98],
  [WALK[1], 141, "sway"],
];
const climbs = [
  [CLIMB[0], 3],
  [CLIMB[0] + 0.45, 8.5, "sway"],
  [CLIMB[0] + 0.6, 8.5],
  [CLIMB[0] + 1.02, 14, "sway"],
  [CLIMB[0] + 1.16, 14],
  [CLIMB[1], 21, "sway"],
];
/** The seat is on top of the bare head. */
const seat = (at) => {
  const { x, y, turn } = stalkAt(TOP + 1.7, 0, at);
  return { x: x + 1.2, y, turn };
};
/** The way of the last seed: up a little, down under the weight, and away with a gust. */
const pulled = stalkAt(TOP, 0, LIFT);
const drift = {
  x: [
    [LIFT, pulled.x],
    [LIFT + 0.3, pulled.x + 4, "out"],
    [GO, pulled.x + 20, "sway"],
  ],
  y: [
    [LIFT, pulled.y],
    [LIFT + 0.24, 12.6, "out"],
    [GO - 0.2, 20.6, "sway"],
  ],
};
/** The gust carries both off into the distance, so their place follows from their size. */
const FAR = [322, 0];
const size = (at) => {
  const flown = Math.max(0, at - GO);
  return 1 / (1 + 1.24 * (flown < 0.5 ? flown * flown : flown - 0.25));
};
const grain = (at) => {
  const near = size(at);
  const bob = 3 * near * Math.sin((at - GO) * 4.6) * ease((at - GO) / 0.5);
  return [
    FAR[0] + (valueAt(drift.x, at) - FAR[0]) * near,
    FAR[1] + (valueAt(drift.y, at) - FAR[1]) * near - bob,
  ];
};
const swings = (at) =>
  17 * Math.sin((at - LIFT - 0.1) * 5) * Math.exp(-(at - LIFT) * 0.45) -
  8 * ease((at - GO) / 0.5) * (1 - ease((at - GO - 0.8) / 0.6));
const body = (at) => {
  if (at < WALK[1]) return { x: valueAt(walkX, at), y: GROUND, r: 0 };
  if (at < CLIMB[0]) return { x: 141, y: GROUND, r: 0 };
  if (at < CLIMB[1]) {
    const { x, y, turn } = stalkAt(valueAt(climbs, at), -1.2, at);
    // From the ground on to the stalk it turns up within the first step.
    const on = ease((at - CLIMB[0]) / 0.3);
    return {
      x: 141 + (x - 141) * on,
      y: GROUND + (y - GROUND) * on,
      r: (-90 + turn) * on,
    };
  }
  const top = seat(at);
  if (at < LIFT + 0.08) {
    const on = ease((at - CLIMB[1]) / 0.38);
    const { x, y, turn } = stalkAt(21, -1.2, at);
    return {
      x: x + (top.x - x) * on,
      y: y + (top.y - y) * on - Math.sin(Math.PI * on) * 1.4,
      r: (-90 + turn) * (1 - on) + top.turn * on,
    };
  }
  // It holds on with its forelegs and hangs head up below the seed.
  const swung = swings(at);
  const [dx, dy] = turnedBy([0.8 * size(at), 6 * size(at)], swung);
  const [x, y] = grain(at);
  const on = ease((at - LIFT - 0.08) / 0.24);
  const from = seat(LIFT + 0.08);
  return {
    x: from.x + (x + dx - from.x) * on,
    y: from.y + (y + dy - from.y) * on,
    r: from.turn * (1 - on) + (-68 + swung) * on,
  };
};
/** The ladybird is drawn a little smaller than it plays. */
const LARGE = 1.18;
const shrinks = (large) => [
  [0, large],
  ...keys((at) => size(at) * large, GO, AWAY, 0.008),
];

const parts = {
  stalk: { pin: FOOT },
  neck: { in: "stalk", pin: [0, -HALF] },
  head: { in: "neck", pin: [0, -HALF] },
  puff: { in: "head" },
};
const poses = {
  stalk: { y: up, r: keys(bend, 0, AWAY + 0.4, 0.5) },
  neck: { r: keys(bend, 0, AWAY + 0.4, 0.5) },
  // The down between the seeds goes with them.
  puff: {
    s: [
      [0, 1],
      [GUST + 0.3, 1],
      [GUST + 1.2, 0.35, "sway"],
    ],
    o: [
      [0, 1],
      [GUST + 0.45, 1],
      [GUST + 1.2, 0, "linear"],
    ],
  },
};
flights.forEach(({ turn, leaves, from, last, rises, far, takes }, index) => {
  const name = `seed-${index + 1}`;
  parts[name] = { in: "head" };
  // It is drawn turned, because a pose that never changes is an animation for nothing.
  poses[name] = {
    o: [
      [0, 1],
      [leaves, 0, "cut"],
    ],
  };
  // The strong one is as long as the others while the clock is round, and grows with the gust.
  if (last)
    poses[name].s = [
      [0, 0.8],
      [GUST + 0.4, 0.8],
      [GUST + 1.25, 1, "sway"],
    ];
  const fly = `fly-${index + 1}`;
  const away = last ? AWAY : leaves + takes;
  if (last) return;
  parts[fly] = {};
  // First it is pulled off, then the wind has it: up in a bow, and over.
  poses[fly] = {
    x: [
      [0, from.x],
      [leaves, from.x],
      [away, far, "in"],
    ],
    y: [
      [0, from.y],
      [leaves, from.y],
      [leaves + takes * 0.42, from.y - 4 + rises * 0.9, "sway"],
      [away, 6 + ((index * 3) % 5) * 4.4, "sway"],
    ],
    r: [
      [0, turn + from.turn],
      [leaves, turn + from.turn],
      [leaves + 0.6, 28, "sway"],
      [away, 8 + index * 3, "sway"],
    ],
    s: [
      [0, 1],
      [leaves + takes * 0.4, 1],
      [away, 0.62, "sway"],
    ],
    o: [
      [0, 0],
      [leaves, 1, "cut"],
      [away - 0.35, 1],
      [away, 0, "linear"],
    ],
  };
});
parts["fly-last"] = {};
poses["fly-last"] = {
  xy: [
    [0, grain(LIFT)],
    [LIFT, grain(LIFT)],
    ...keys(grain, LIFT, AWAY, 0.25).slice(1),
  ],
  r: [
    [0, LEFT_OVER + pulled.turn],
    [LIFT, LEFT_OVER + pulled.turn],
    [LIFT + 0.35, -10, "sway"],
    [GO - 0.1, 6, "sway"],
    [GO + 0.45, 24, "sway"],
    [GO + 1.1, 10, "sway"],
    [AWAY, 16, "sway"],
  ],
  s: shrinks(1),
  o: [
    [0, 0],
    [LIFT, 1, "cut"],
    [AWAY - 0.15, 1],
    [AWAY, 0, "linear"],
  ],
};

const legs = [
  ["leg-1", 2.2, 0],
  ["leg-2", -0.2, 0.5],
  ["leg-3", -2.4, 0.15],
];
const scurry = (offset) => {
  const swingTo = (from, to, beats) =>
    flap(from, to, { beats, up: 24, down: -24 }).map(([at, value]) => [
      at,
      value * (offset === 0.5 ? -1 : 1),
      "sway",
    ]);
  return sequence(
    [
      [0, 0],
      [WALK[0], 0],
    ],
    swingTo(WALK[0] + 0.02, WALK[0] + 1.05, 8),
    [[WALK[0] + 1.1, 0]],
    [[WALK[0] + 1.54, 0]],
    swingTo(WALK[0] + 1.56, WALK[1], 6),
    [[WALK[1] + 0.05, 0]],
    [[CLIMB[0], 0]],
    swingTo(CLIMB[0] + 0.02, CLIMB[0] + 0.45, 3),
    [[CLIMB[0] + 0.6, 0]],
    swingTo(CLIMB[0] + 0.62, CLIMB[0] + 1.02, 3),
    [[CLIMB[0] + 1.16, 0]],
    swingTo(CLIMB[0] + 1.18, CLIMB[1] + 0.3, 5),
    [[CLIMB[1] + 0.4, 0]],
    [[LIFT + 0.05, 0]],
    // In the air they look for something to stand on.
    flap(LIFT + 0.1, GO + 0.7, { beats: 7, up: 34, down: -26 }).map(
      ([at, value]) => [
        at + offset * 0.1,
        value * (1 - 0.4 * ((at - LIFT) / 2)),
        "sway",
      ],
    ),
    [[GO + 1, 12, "sway"]],
  );
};

export default {
  scene: "clock",
  seconds: END,
  prefix: "spring",
  parts: {
    ...parts,
    bug: {},
    ...Object.fromEntries(
      legs.map(([name, x]) => [name, { in: "bug", pin: [x, -1.7] }]),
    ),
    face: { in: "bug", pin: [3, -2.8] },
    feelers: { in: "face", pin: [1.4, -1.4] },
    eye: { in: "face", pin: [1.6, -0.6] },
    wing: { in: "bug", pin: [2, -4.6] },
    shell: { in: "bug", pin: [2.2, -4.4] },
    "tuft-1": { pin: [116, 35] },
    "tuft-2": { pin: [178, 35] },
    "tuft-3": { pin: [214, 35] },
  },
  poses: {
    ...poses,
    bug: {
      xy: [
        [0, [38, GROUND]],
        ...keys((at) => [body(at).x, body(at).y], WALK[0], AWAY, 0.22),
      ],
      r: [[0, 0], ...keys((at) => body(at).r, WALK[0], AWAY, 1.4)],
      s: shrinks(LARGE),
      o: [
        [0, 1],
        [AWAY - 0.15, 1],
        [AWAY, 0, "linear"],
      ],
    },
    ...Object.fromEntries(
      legs.map(([name, , offset]) => [name, { r: scurry(offset) }]),
    ),
    face: {
      r: sequence(
        [
          [0, 0],
          [WALK[0] + 1.05, 0],
          [WALK[0] + 1.15, -24, "out"],
          [WALK[0] + 1.45, -24],
          [WALK[0] + 1.6, 0, "sway"],
        ],
        // At the foot it looks all the way up.
        [
          [WALK[1] + 0.05, 0],
          [WALK[1] + 0.18, -34, "out"],
          [WALK[1] + 0.42, -34],
          [CLIMB[0], 0, "sway"],
        ],
        [
          [VIEW, 0],
          [VIEW + 0.14, -16, "out"],
          [VIEW + 0.75, -16],
          [VIEW + 0.88, 12, "out"],
          [VIEW + 1.4, 12],
          [VIEW + 1.55, 0, "sway"],
        ],
        [
          [GUST - 0.1, 0],
          [GUST + 0.05, -20, "out"],
          [GUST + 0.5, 14, "sway"],
          [ALONE - 0.1, 14],
          [ALONE + 0.05, -10, "out"],
          [ALONE + 0.35, -10],
          [ALONE + 0.47, 18, "out"],
          [LIFT, 18],
          [LIFT + 0.12, -22, "out"],
          [GO, 10, "sway"],
          [GO + 0.6, -14, "sway"],
        ],
      ),
    },
    feelers: {
      r: sequence(
        [
          [0, 0],
          [WALK[0], 0],
        ],
        shake(WALK[0] + 0.1, WALK[1], { hz: 3, amount: 9, fade: 0 }),
        shake(VIEW + 0.2, VIEW + 1.4, { hz: 2.4, amount: 10 }),
        [
          [GUST, 0],
          [GUST + 0.2, 32, "out"],
          [GUST + 1.3, 26],
          [GUST + 1.7, 0, "sway"],
          [LIFT, 0],
          [LIFT + 0.15, -20, "out"],
          [LIFT + 0.7, 14, "sway"],
          [GO + 0.4, -10, "sway"],
        ],
      ),
    },
    eye: {
      s: sequence(
        [[0, 1]],
        blink(WALK[1] + 0.3),
        blink(VIEW + 0.5),
        blink(VIEW + 1.15),
        [
          [GUST + 0.1, 1],
          [GUST + 0.2, [1.15, 0.2], "out"],
          [GUST + 1.3, [1.15, 0.2]],
          [GUST + 1.4, 1, "out"],
        ],
        blink(ALONE + 0.25),
        blink(ALONE + 0.6),
        [
          [LIFT, 1],
          [LIFT + 0.06, 1.3, "out"],
          [GO, 1.3],
        ],
      ),
    },
    // It opens its case for joy, twice, and once more when the seed drops.
    shell: {
      r: sequence(
        [[0, 0]],
        [
          [VIEW + 0.16, 0],
          [VIEW + 0.34, 46, "out"],
          [VIEW + 0.6, 46],
          [VIEW + 0.74, 0, "sway"],
          [VIEW + 0.9, 0],
          [VIEW + 1.04, 32, "out"],
          [VIEW + 1.2, 0, "sway"],
        ],
        [
          [LIFT + 0.5, 0],
          [LIFT + 0.64, 40, "out"],
          [GO + 0.2, 34],
          [GO + 0.45, 0, "sway"],
        ],
      ),
    },
    wing: {
      o: [
        [0, 0],
        [VIEW + 0.2, 1, "cut"],
        [VIEW + 0.73, 0, "cut"],
        [LIFT + 0.54, 1, "cut"],
        [GO + 0.43, 0, "cut"],
      ],
      s: sequence(
        [[0, [1, 0.1]]],
        [[VIEW + 0.2, [1, 0.1]]],
        flap(VIEW + 0.26, VIEW + 0.62, {
          beats: 4,
          up: [1, 1],
          down: [1, 0.4],
        }),
        [[VIEW + 0.72, [1, 0.1], "sway"]],
        [[LIFT + 0.54, [1, 0.1]]],
        flap(LIFT + 0.62, GO + 0.24, { beats: 5, up: [1, 1], down: [1, 0.4] }),
        [[GO + 0.42, [1, 0.1], "sway"]],
      ),
    },
    ...Object.fromEntries(
      [1, 2, 3].map((tuft) => {
        const late = 0.12 * (tuft - 1);
        return [
          `tuft-${tuft}`,
          {
            y: [
              [0, 14],
              [RISE + late, 14],
              [RISE + 0.45 + late, 0, "out"],
              [AWAY - 0.1 + late, 0],
              [AWAY + 0.3 + late, 14, "in"],
            ],
            r: sequence(
              [
                [0, 0],
                [GUST - 0.1 + late, 0],
              ],
              [
                [GUST + 0.25 + late, 30, "sway"],
                [GUST + 0.45 + late, 22, "sway"],
                [GUST + 0.7 + late, 33, "sway"],
                [GUST + 0.95 + late, 24, "sway"],
                [GUST + 1.55 + late, -7, "sway"],
                [GUST + 1.85 + late, 0, "sway"],
                [LIFT - 0.4 + late, 0],
                [LIFT + late, 20, "sway"],
                [LIFT + 0.6 + late, 0, "sway"],
                [GO - 0.2 + late, 0],
                [GO + 0.3 + late, 27, "sway"],
                [GO + 0.9 + late, 16, "sway"],
                [GO + 1.4 + late, 0, "sway"],
              ],
            ),
          },
        ];
      }),
    ),
  },
};
