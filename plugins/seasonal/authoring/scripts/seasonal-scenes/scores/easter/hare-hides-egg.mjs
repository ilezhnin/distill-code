// A hare buries an egg where nobody will ever find it. The egg has other plans, so the
// hare takes the safest place there is and sits on it.
import {
  arc,
  bits,
  blink,
  cards,
  hops,
  late,
  mirrored,
  over,
  shake,
  sequence,
  valueAt,
} from "../../moves.mjs";

const FLOOR = 33;
const ROLL = 0.35;
const IN = 0.95;
const REAR = 2.6;
const LEFT = 2.95;
const RIGHT = 3.6;
const DIG = 4.3;
const SHOVE = 5.7;
const PAT = 6.65;
const LEAVE = 7.85;
const STIR = 9.5;
const RISE = 9.95;
const TIP = 10.85;
const EARS = 11.1;
const BACK = 12.05;
const FIND = 13.5;
const READER = 14.05;
const MOUNT = 15.1;
const SIT = 15.52;
const LAST = 16.25;
const SINK = 17.45;
const END = 19.6;

const HOLE = 128;
const DEN = [46, 62];

/** Half the height of the egg, which is 12 by 9.1 px, at a turn. */
const half = (turn) =>
  Math.hypot(
    6 * Math.cos((turn * Math.PI) / 180),
    4.55 * Math.sin((turn * Math.PI) / 180),
  );
const eggX = sequence(
  [
    [0, 40],
    [ROLL, 40],
    [1.75, HOLE + 1.6, "throw"],
    [2.05, HOLE - 0.6, "sway"],
    [2.3, HOLE, "sway"],
  ],
  [
    [RISE, HOLE],
    [TIP, HOLE + 0.4],
    [TIP + 0.28, HOLE + 4.6, "in"],
    [TIP + 0.8, 158, "linear"],
    [TIP + 1.4, 171, "throw"],
    [TIP + 1.8, 168.6, "sway"],
  ],
);
const eggTurn = sequence(
  [
    [0, -972],
    [ROLL, -972],
    [1.75, 17, "throw"],
    [2.05, -7, "sway"],
    [2.3, 0, "sway"],
    [DIG, 0],
  ],
  shake(DIG, SHOVE, { hz: 3.2, amount: 11, grow: 0.1, fade: 0.2 }),
  [
    [RISE, -22],
    [RISE + 0.3, 9, "out"],
    [RISE + 0.55, -4, "sway"],
    [RISE + 0.75, 0, "sway"],
    [TIP, 3],
    [TIP + 0.28, 34, "in"],
    [TIP + 0.8, 262, "linear"],
    [TIP + 1.4, 466, "throw"],
    [TIP + 1.8, 446, "sway"],
    [TIP + 2.1, 451, "sway"],
  ],
);
/** How deep it lies under the grass: every stroke of the paws lets it sink a little. */
const sunk = sequence(
  [
    [0, 0],
    [DIG + 0.1, 0],
    [DIG + 0.3, 1.8, "out"],
    [DIG + 0.5, 1.8],
    [DIG + 0.62, 3.8, "out"],
    [DIG + 0.78, 3.8],
    [DIG + 0.9, 5.9, "out"],
    [DIG + 1.05, 5.9],
    [DIG + 1.18, 8.4, "out"],
    [DIG + 1.4, 11, "sway"],
    [SHOVE + 0.5, 20, "in"],
  ],
  [
    [STIR - 0.1, 20],
    [STIR, 17],
    [RISE, 14, "sway"],
    [RISE + 0.42, -1.2, "out"],
    [RISE + 0.62, 0, "sway"],
  ],
);
const heapHigh = [
  [0, 0],
  [SHOVE, 0],
  [SHOVE + 0.6, 10.4, "out"],
  [PAT, 10.4],
  [PAT + 0.7, 9, "sway"],
  [RISE, 9],
  [RISE + 0.5, 6.8, "sway"],
];
const ground = (at) => {
  const across = Math.abs(valueAt(eggX, at) - HOLE) / 18;
  return (
    FLOOR -
    (across < 1
      ? valueAt(heapHigh, at) * Math.cos((across * Math.PI) / 2) ** 1.4
      : 0)
  );
};
const eggY = (at) =>
  ground(at) - half(valueAt(eggTurn, at)) + valueAt(sunk, at);

const come = hops(IN + 0.45, REAR - 0.15, {
  from: 66,
  to: 103,
  count: 2,
  height: 5,
  y: FLOOR,
});
const enter = arc([IN, ...DEN], [IN + 0.45, 66, FLOOR], 7);
const gone = hops(LEAVE + 0.24, LEAVE + 1.1, {
  from: 107,
  to: 62,
  count: 2,
  height: 6,
  y: FLOOR,
  squash: 0.18,
});
const down = arc([LEAVE + 1.12, 62, FLOOR], [LEAVE + 1.5, 44, 62], 5);
const again = hops(BACK + 0.36, FIND - 0.12, {
  from: 66,
  to: 143,
  count: 3,
  height: 5,
  y: FLOOR,
  squash: 0.18,
});
const back = arc([BACK, 47, 41], [BACK + 0.36, 66, FLOOR], 6);
const mount = arc([MOUNT, 143, FLOOR], [SIT, 166, 24.6], 2.2);

const air = [
  [IN, IN + 0.45],
  ...come.air,
  ...gone.air,
  [LEAVE + 1.12, LEAVE + 1.5],
  [BACK, BACK + 0.36],
  ...again.air,
  [MOUNT, SIT],
];
/** The same for every leap. Between two that follow at once a leg does not come to rest. */
const eachLeap = (keys) =>
  air
    .map(([off, on]) => keys(off, on))
    .reduce(
      (all, leap) => [...all.filter(([at]) => at < leap[0][0] - 0.01), ...leap],
      [[0, 0]],
    );
/** The hind legs are folded on the ground and stretched behind in the air. */
const kick = (stretch, land) =>
  eachLeap((off, on) => [
    [off - 0.04, 0],
    [off + 0.08, stretch, "out"],
    [on - 0.05, land, "sway"],
    [on + 0.07, 0, "out"],
  ]);
/** The forelegs lead a leap and fold under the breast. */
const lead = eachLeap((off, on) => [
  [off - 0.03, 0],
  [off + 0.1, -58, "out"],
  [on - 0.06, -34, "sway"],
  [on + 0.04, 0, "out"],
]);
const until = (keys, from, to) => keys.filter(([at]) => at >= from && at < to);

const strokes = (first) =>
  Array.from({ length: 9 }, (_, stroke) => [
    DIG + 0.02 + stroke * 0.155,
    (stroke + first) % 2 ? 46 : -52,
    "sway",
  ]);
const paws = (first) =>
  sequence(
    [[0, 0]],
    until(lead, 0, REAR),
    [
      [REAR - 0.05, 0],
      [REAR + 0.22, 58 - first * 14, "out"],
      [DIG - 0.24, 58 - first * 14],
      [DIG - 0.1, -20, "sway"],
    ],
    strokes(first),
    // Two armfuls of earth, and then each time a pat.
    [
      [SHOVE, 20],
      [SHOVE + 0.16, -56, "out"],
      [SHOVE + 0.32, 8, "sway"],
      [SHOVE + 0.48, -60, "out"],
      [SHOVE + 0.68, 0, "sway"],
    ],
    [
      [PAT - 0.24, 0],
      [PAT - 0.06, -86, "out"],
      [PAT, -34, "in"],
      [PAT + 0.1, -34],
      [PAT + 0.32, -92, "out"],
      [PAT + 0.4, -34, "in"],
      [PAT + 0.56, -34],
      [PAT + 0.8, 0, "sway"],
    ],
    until(lead, LEAVE, MOUNT + 0.4),
    [
      [SIT - 0.06, -30],
      [SIT + 0.12, 62 - first * 10, "out"],
    ],
  );

const EARTH = ["a", "b", "c", "d", "e", "f"];
const clods = Object.fromEntries(
  EARTH.map((clod, order) => [
    `clod-${clod}`,
    bits(
      [0, 1].map((round) => {
        const at = DIG + 0.12 + order * 0.1 + round * 0.66;
        const far = 88 - ((order * 17 + round * 9) % 34);
        return [
          at,
          118 + (order % 3) * 2,
          13 + ((order * 7 + round * 5) % 11),
          far,
          at + 0.5 + (order % 2) * 0.08,
        ];
      }),
    ),
  ]),
);

/** Both ears stand up at once, the far one a moment later. */
const listen = [
  [0, -34],
  [REAR, -34],
  [REAR + 0.14, -28, "sway"],
  [REAR + 0.34, -6, "sway"],
  [LEFT + 0.3, -6],
  [LEFT + 0.36, 14, "out"],
  [LEFT + 0.46, -6, "sway"],
  [DIG - 0.2, -6],
  [DIG, -52, "sway"],
  [SHOVE + 0.7, -52],
  [PAT - 0.1, -24, "sway"],
  [PAT + 0.62, -24],
  [PAT + 0.78, -2, "spring"],
  [LEAVE, -2],
  [LEAVE + 0.2, -46, "out"],
  [EARS - 0.7, -46],
  [EARS - 0.5, 0],
  [EARS, 0],
  [EARS + 0.34, 0],
  [EARS + 0.4, 16, "out"],
  [EARS + 0.5, 0, "sway"],
  [BACK, 0],
  [BACK + 0.2, -40, "out"],
  [FIND, -40],
  [FIND + 0.14, 2, "spring"],
  [MOUNT - 0.1, 2],
  [MOUNT + 0.14, -80, "out"],
  [SIT + 0.1, -74, "sway"],
  [SIT + 0.5, -34, "sway"],
];

/** It hides now, with its egg. The ear that still believes stays up in the grass for a moment. */
const hide = [
  [0, 0],
  [SINK, 0],
  [SINK + 0.3, 21, "sway"],
  [SINK + 0.68, 21],
  [SINK + 0.8, 46, "in"],
];

const { side, front } = cards([
  [READER, "front"],
  [READER + 0.95, "side"],
  [LAST, "front"],
]);
/** It looks over its own shoulder first. */
const around = over([
  [LEFT, [1, 1]],
  [LEFT + 0.11, [-1, 1], "linear"],
  [RIGHT, [-1, 1]],
  [RIGHT + 0.11, [1, 1], "linear"],
]);

export default {
  scene: "hare-hides-egg",
  seconds: END,
  prefix: "easter",
  floor: FLOOR,
  parts: {
    set: {},
    egg: { in: "set" },
    heap: { in: "set", pin: [HOLE - 1, FLOOR + 1] },
    hare: { in: "set" }, // pinned between its feet
    "haunch-far": { in: "hare", pin: [-2.8, -6.4] },
    "foot-far": { in: "haunch-far", pin: [-2.5, 4.8] },
    torso: { in: "hare", pin: [-5, -6.4] },
    "paw-far": { in: "torso", pin: [12.2, 1.8] },
    tail: { in: "torso", pin: [-5.4, -1.4] },
    head: { in: "torso", pin: [12.2, -4.2] },
    side: { in: "head" },
    "ear-far": { in: "side", pin: [1.4, -5.5] },
    "ear-near": { in: "side", pin: [-0.9, -5.2] },
    eye: { in: "side", pin: [3.3, -2.8] },
    front: { in: "head", pin: [1.4, 0] },
    "ear-left": { in: "front", pin: [-2.5, -5.4] },
    "ear-right": { in: "front", pin: [2.5, -5.4] },
    eyes: { in: "front", pin: [0, -2.4] },
    "paw-near": { in: "torso", pin: [10.2, 2] },
    haunch: { in: "hare", pin: [-5, -6.4] },
    foot: { in: "haunch", pin: [-2.5, 4.8] },
    ...Object.fromEntries(EARTH.map((clod) => [`clod-${clod}`, {}])),
  },
  poses: {
    set: { y: hide },
    egg: {
      x: eggX,
      y: eggY,
      r: eggTurn,
      s: [
        [0, 1],
        [SIT, 1],
        [SIT + 0.08, [0.9, 1.1], "out"],
        [SIT + 0.3, [1.03, 0.98], "sway"],
        [SIT + 0.5, 1, "sway"],
      ],
    },
    heap: {
      s: sequence(
        [
          [0, [0.5, 0]],
          [SHOVE + 0.1, [0.5, 0]],
          [SHOVE + 0.24, [0.8, 0.6], "out"],
          [SHOVE + 0.42, [0.8, 0.56]],
          [SHOVE + 0.6, [1, 1.08], "out"],
          [SHOVE + 0.8, [1, 1], "sway"],
        ],
        [
          [PAT, [1, 1]],
          [PAT + 0.06, [1.13, 0.76], "out"],
          [PAT + 0.26, [1.02, 0.95], "sway"],
          [PAT + 0.4, [1.02, 0.95]],
          [PAT + 0.46, [1.15, 0.7], "out"],
          [PAT + 0.7, [1.04, 0.9], "sway"],
        ],
        [
          [RISE - 0.02, [1.04, 0.9]],
          [RISE + 0.2, [0.98, 1.16], "out"],
          [RISE + 0.5, [1.1, 0.7], "sway"],
          [SINK + 0.2, [1.1, 0.7]],
          [SINK + 0.7, [1.16, 0], "in"],
        ],
      ),
      // The hare sinks, the ground does not.
      y: hide.map(([at, y, ease]) => [at, -y, ease]),
      x: sequence(
        [[0, 0]],
        shake(STIR, STIR + 0.4, { hz: 6, amount: 1, grow: 0.2, fade: 0.3 }),
      ),
    },
    hare: {
      x: sequence(
        [[0, DEN[0]]],
        enter.x,
        come.x,
        [
          [SHOVE, 103],
          [SHOVE + 0.2, 107, "sway"],
          [LEAVE, 107],
        ],
        gone.x,
        down.x,
        [
          [EARS - 0.3, 47],
          [BACK - 0.01, 47],
        ],
        back.x,
        again.x,
        mount.x,
        shake(SIT + 0.34, SIT + 0.84, {
          hz: 4,
          amount: 1.1,
          around: 166,
          grow: 0.1,
          fade: 0.4,
        }),
      ),
      y: sequence(
        [[0, 62]],
        enter.y,
        come.y,
        shake(DIG, SHOVE, {
          hz: 6.4,
          amount: 0.7,
          around: FLOOR + 0.5,
          grow: 0.1,
          fade: 0.1,
        }),
        [
          [SHOVE + 0.1, FLOOR],
          [LEAVE, FLOOR],
          [LEAVE + 0.1, FLOOR - 2.6, "throw"],
          [LEAVE + 0.2, FLOOR, "drop"],
        ],
        gone.y,
        down.y,
        [
          [EARS - 0.3, 62],
          [EARS, 45.6, "out"],
          [EARS + 0.62, 45.6],
          [EARS + 0.74, 40.6, "out"],
          [BACK - 0.16, 40.6],
          [BACK - 0.01, 43, "sway"],
        ],
        back.y,
        again.y,
        mount.y,
        [
          [SIT + 0.08, 27, "out"],
          [SIT + 0.26, 25.4, "sway"],
        ],
      ),
      r: sequence(
        [
          [0, -26],
          [IN, -26],
          [IN + 0.42, 14, "sway"],
        ],
        come.r,
        gone.r.map(([at, turn, ease]) => [at, turn, ease]),
        [
          [LEAVE + 1.12, 0],
          [LEAVE + 1.46, -40, "sway"],
          [EARS - 0.3, 0],
          [BACK, 0],
          [BACK + 0.04, -20, "out"],
          [BACK + 0.34, 12, "sway"],
        ],
        again.r,
        [
          [MOUNT - 0.02, -16, "in"],
          [SIT - 0.04, 8, "sway"],
          [SIT + 0.12, 0, "out"],
        ],
      ),
      s: sequence(
        [[0, 1]],
        come.s,
        [[LEAVE, [1, 1]]],
        over([
          [LEAVE + 0.02, [1, 1]],
          [LEAVE + 0.19, [-1, 1], "linear"],
        ]),
        mirrored(gone.s),
        [
          [LEAVE + 1.6, [-1, 1]],
          [LEAVE + 1.62, [1, 1], "cut"],
        ],
        again.s,
        [
          [MOUNT - 0.28, [1, 1]],
          [MOUNT - 0.08, [1.12, 0.84], "sway"],
          [MOUNT, [0.95, 1.08], "in"],
          [SIT, [0.98, 1.04], "sway"],
          [SIT + 0.08, [1.16, 0.78], "out"],
          [SIT + 0.28, [1.02, 0.97], "sway"],
          [LAST - 0.1, [1.1, 0.87], "sway"],
        ],
      ),
    },
    torso: {
      r: sequence(
        [
          [0, 0],
          [REAR, 0],
          [REAR + 0.06, 3, "sway"],
          [REAR + 0.28, -28, "out"],
          [REAR + 0.42, -25, "sway"],
          [DIG - 0.24, -25],
          [DIG - 0.04, 11, "sway"],
        ],
        shake(DIG, SHOVE, { hz: 3.2, amount: 2.4, around: 11, fade: 0.1 }),
        [
          [SHOVE + 0.16, 5, "sway"],
          [SHOVE + 0.32, 9, "sway"],
          [SHOVE + 0.48, 3, "sway"],
          [SHOVE + 0.7, 0, "sway"],
        ],
        [
          [PAT - 0.24, 0],
          [PAT - 0.07, -20, "out"],
          [PAT, 5, "in"],
          [PAT + 0.12, 5],
          [PAT + 0.32, -20, "out"],
          [PAT + 0.4, 6, "in"],
          [PAT + 0.58, 6],
          [PAT + 0.82, -9, "out"],
          [LEAVE - 0.1, -9],
          [LEAVE + 0.1, 0, "sway"],
        ],
        [
          [SIT, 0],
          [SIT + 0.3, -5, "sway"],
        ],
      ),
    },
    head: {
      r: sequence(
        [
          [0, 10],
          [IN + 0.5, 0, "sway"],
          [REAR, 0],
          [REAR + 0.28, 27, "out"],
          [REAR + 0.42, 24, "sway"],
          [DIG - 0.24, 24],
          [DIG - 0.04, 15, "sway"],
        ],
        shake(DIG, SHOVE, { hz: 3.2, amount: -4, around: 15, fade: 0.1 }),
        [
          [SHOVE + 0.3, 10, "sway"],
          [PAT - 0.24, 10],
          [PAT - 0.07, 24, "out"],
          [PAT, 6, "in"],
          [PAT + 0.12, 6],
          [PAT + 0.32, 24, "out"],
          [PAT + 0.4, 6, "in"],
          [PAT + 0.62, 6],
          [PAT + 0.74, 2, "out"],
          [LEAVE, 2],
          [LEAVE + 0.2, 0, "sway"],
        ],
        [
          [FIND - 0.06, 0],
          [FIND + 0.08, 22, "out"],
          [READER - 0.04, 22],
          [READER + 0.08, 0, "out"],
          [READER + 0.4, 0],
          [READER + 0.5, -11, "out"],
          [READER + 0.88, -11],
          [READER + 0.98, 0, "out"],
        ],
        [
          [SIT + 0.02, -6],
          [SIT + 0.2, 6, "sway"],
          [LAST, 5],
          [LAST + 0.1, 0, "out"],
          [SINK - 0.45, 0],
          [SINK - 0.35, 12, "out"],
        ],
      ),
      y: [
        [0, 0],
        [SIT, 0],
        [SIT + 0.1, 2.4, "out"],
        [SIT + 0.3, 0.8, "sway"],
      ],
    },
    side: { s: sequence([[0, [1, 1]]], around, side.s.slice(1)), o: side.o },
    front,
    eye: {
      s: [
        [0, 1],
        ...blink(RIGHT - 0.22),
        ...blink(PAT + 0.95),
        ...blink(FIND + 0.24),
      ],
    },
    eyes: {
      s: [
        [0, 1],
        ...blink(READER + 0.34),
        ...blink(READER + 0.66),
        ...blink(LAST + 0.34),
        ...blink(SINK - 0.26),
      ],
    },
    "ear-near": { r: listen },
    "ear-far": {
      r: late(
        listen.map(([at, turn, ease]) => [at, turn + 15, ease]),
        0.09,
      ),
    },
    // One ear always believes a little longer.
    "ear-left": {
      r: [
        [0, -14],
        [READER + 0.44, -14],
        [READER + 0.58, -34, "out"],
        [READER + 0.74, -26, "sway"],
        [LAST - 0.2, -26],
        [LAST - 0.1, -10],
        [LAST + 0.12, -20, "sway"],
        [LAST + 0.24, -15, "sway"],
        [LAST + 0.54, -15],
        [LAST + 0.7, -112, "drop"],
        [LAST + 0.84, -90, "sway"],
        [LAST + 0.96, -98, "sway"],
      ],
    },
    "ear-right": {
      r: [
        [0, 14],
        [READER + 0.44, 14],
        [READER + 0.58, 2, "out"],
        [READER + 0.74, 9, "sway"],
        [LAST - 0.2, 9],
        [LAST - 0.1, 20],
        [LAST + 0.12, 12, "sway"],
        [LAST + 0.24, 16, "sway"],
        [SINK + 0.38, 16],
        [SINK + 0.44, 34, "out"],
        [SINK + 0.56, 14, "sway"],
      ],
    },
    tail: {
      r: [
        [0, 0],
        [REAR + 0.1, 0],
        [REAR + 0.24, 26, "out"],
        [REAR + 0.5, 8, "sway"],
        [LEFT + 0.2, 8],
        [DIG, 0, "sway"],
        [LEAVE, 0],
        [LEAVE + 0.12, 24, "out"],
        [LEAVE + 0.3, 0, "sway"],
        [SIT, 0],
        [SIT + 0.12, 26, "out"],
        [SIT + 0.34, -8, "sway"],
        [SIT + 0.5, 12, "sway"],
        [SIT + 0.66, -4, "sway"],
        [SIT + 0.86, 0, "sway"],
      ],
    },
    "paw-far": { r: paws(1) },
    "paw-near": { r: paws(0) },
    haunch: { r: kick(44, -24) },
    "haunch-far": { r: late(kick(38, -30), 0.02) },
    foot: { r: kick(34, -8) },
    "foot-far": { r: late(kick(34, -8), 0.02) },
    ...clods,
  },
  loose: {
    "ear-near": { hz: 3, damping: 0.36, drag: 0.15, along: -90 },
    "ear-far": { hz: 2.7, damping: 0.36, drag: 0.15, along: -90 },
  },
};
