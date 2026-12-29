// The rubber duck method. A spark gets lost in a knotted cable. The duck watches it,
// tilts its head, pulls, is pulled back, thinks again, and lets one loop after the
// other run out. The cable keeps its length: what a loop loses goes to its loose end,
// and that end is always where the bill is.
import { fitKeys } from "../../keys.mjs";
import { blink, shake, sequence, valueAt } from "../../moves.mjs";

const SECONDS = 14.7;
const FLOOR = 31;
const SIZE = 0.47;

const RISE = 0.3;
const COME = 0.8;
const STOP = 2.8;
const LOST = 3.05;
const THINK = 4.3;
const TAKE = [5, 5.45, 5.95];
const PULL = 6.15;
const GIVE = 7.5;
const IDEA = 8.15;
const AGAIN = 8.7;
/** The loops run out one by one, each a little quicker than the one before. */
const OUT = { three: [8.95, 9.3], two: [9.42, 9.75], one: [9.85, 10.18] };
const FALL = 10.16;
const SEND = 11.05;
const LIT = 11.7;
const DROP = 11.85;
const TURN = 12.65;
const LEAVE = 12.85;
const SINK = 13.75;

/* The cable: from the lamp to the knot, three loops, and from the knot to the plug. */
const START = [219, 29.4];
const [NEAR, END] = [27, 21];
const LOOPS = { one: 42, two: 30, three: 18 };
const WHOLE = NEAR + END + LOOPS.one + LOOPS.two + LOOPS.three;
/** The drawn length of both straight pieces. They are stretched to what they need. */
const PIECE = 40;

const size = (name, tight) =>
  sequence(
    [[0, 1]],
    [
      [PULL + 0.1, 1],
      [PULL + 0.42, tight + 0.06, "out"],
      [PULL + 0.8, tight],
      [GIVE, tight],
      [GIVE + 0.34, 1.12],
      [GIVE + 0.58, 0.95],
      [GIVE + 0.8, 1],
    ],
    [
      [AGAIN - 0.05, 1],
      [AGAIN + 0.2, 1.08],
    ],
    [
      [OUT[name][0], 1.04],
      [OUT[name][1], 0, "in"],
    ],
  );
const loops = {
  one: size("one", 0.66),
  two: size("two", 0.62),
  three: size("three", 0.6),
};
/** How far the whole cable is off the floor: 1 is a straight line from the bill to the lamp. */
const taut = [
  [0, 0],
  [PULL + 0.1, 0],
  [PULL + 0.42, 1, "out"],
  [GIVE, 1],
  [GIVE + 0.34, 0],
  [AGAIN, 0],
  [AGAIN + 0.35, 0.8],
  [FALL, 1],
  [DROP, 1],
  [DROP + 0.26, 0, "drop"],
];

/* The duck, from its foot to its bill. */
const NECK = [8 * SIZE, -22 * SIZE];
const GRIP = [22.4 * SIZE, -9.6 * SIZE];
const turn = ([x, y], degrees) => {
  const [sin, cos] = [
    Math.sin((degrees * Math.PI) / 180),
    Math.cos((degrees * Math.PI) / 180),
  ];
  return [x * cos - y * sin, x * sin + y * cos];
};

/** Steps of somebody without feet: it rocks from one side to the other. */
function waddle(start, end, from, to, count, side = 1) {
  const step = (end - start) / count;
  const tracks = { x: [[start, from]], y: [[start, 0]], r: [[start, 0]] };
  for (let index = 0; index < count; index++) {
    const at = start + index * step;
    const there = from + ((to - from) * (index + 1)) / count;
    tracks.x.push([at + step * 0.88, there, "sway"], [at + step, there]);
    tracks.y.push(
      [at + step * 0.44, -1.8, "throw"],
      [at + step * 0.88, 0, "drop"],
      [at + step, 0],
    );
    tracks.r.push([at + step * 0.44, (index % 2 ? -8 : 8) * side]);
  }
  tracks.r.push([end + 0.12, 0]);
  return tracks;
}
const come = waddle(COME, STOP - 0.1, 28, 144, 9);
const near = waddle(TAKE[0] - 0.4, TAKE[0], 144, 154, 1);
const away = waddle(LEAVE, SINK - 0.05, 0, -1, 4, -1);

/** The body rocks on its round foot. Deep down it reaches the floor with its bill. */
const body = sequence(
  [[0, 0]],
  come.r,
  near.r,
  [
    [TAKE[0] + 0.02, 0],
    [TAKE[0] + 0.12, -7],
    [TAKE[1], 41, "in"],
    [TAKE[1] + 0.12, 41],
    [TAKE[2], -5],
    [TAKE[2] + 0.18, 0],
  ],
  [
    [PULL - 0.05, 0],
    [PULL + 0.1, 9],
    [PULL + 0.42, -19, "out"],
  ],
  shake(PULL + 0.62, GIVE - 0.1, {
    hz: 5,
    amount: 2.4,
    around: -19,
    grow: 0.3,
    fade: 0.2,
  }),
  [
    [GIVE, -19],
    [GIVE + 0.3, 24],
    [GIVE + 0.56, -11],
    [GIVE + 0.82, 5],
    [GIVE + 1.04, 0],
  ],
  [
    [AGAIN, 0],
    [AGAIN + 0.24, -8],
    [OUT.three[1], -13],
    [OUT.two[0], -8],
    [OUT.two[1], -15],
    [OUT.one[0], -9],
    [FALL, -24, "in"],
    [FALL + 0.2, -47, "out"],
    [FALL + 0.42, -44],
    [FALL + 0.68, 17, "in"],
    [FALL + 0.92, -7],
    [FALL + 1.12, 0],
  ],
  [
    [LIT + 0.1, 0],
    [LIT + 0.24, -9, "out"],
    [LIT + 0.55, 0],
  ],
  away.r,
);
const bow = sequence(
  [[0, 0]],
  come.y,
  near.y,
  [
    [TAKE[0] + 0.12, 0],
    [TAKE[1], -4.6, "in"],
    [TAKE[1] + 0.12, -4.6],
    [TAKE[2], 0],
  ],
  [
    [FALL, 0],
    [FALL + 0.2, -4.4, "out"],
    [FALL + 0.42, -4],
    [FALL + 0.6, 0, "in"],
  ],
  [
    [LIT + 0.3, 0],
    [LIT + 0.46, -4.4, "throw"],
    [LIT + 0.62, 0, "drop"],
    [LIT + 0.68, 0],
    [LIT + 0.82, -3, "throw"],
    [LIT + 0.96, 0, "drop"],
  ],
  away.y,
);
/** The head keeps its place while the body rocks, and says what it thinks. */
const mind = sequence(
  [[0, 0]],
  [
    [STOP - 0.1, 0],
    [STOP + 0.1, 12, "out"],
    [LOST + 0.25, 14],
    [LOST + 0.45, 3],
    [LOST + 0.7, 17],
    [LOST + 0.95, 6],
    [LOST + 1.12, 16],
  ],
  [
    [THINK - 0.1, 16],
    [THINK + 0.03, -22, "out"],
    [THINK + 0.55, -22],
    [THINK + 0.7, 0],
  ],
  [
    [TAKE[0], 0],
    [TAKE[1], 6],
    [TAKE[2], 0],
  ],
  [
    [PULL, 0],
    [PULL + 0.4, 10],
  ],
  [
    [GIVE, 10],
    [GIVE + 0.2, -8],
    [GIVE + 0.6, 0],
  ],
  [
    [IDEA - 0.15, 0],
    [IDEA, 22, "out"],
    [IDEA + 0.42, 22],
    [IDEA + 0.54, -8, "out"],
    [AGAIN - 0.05, 0],
  ],
  [
    [FALL, 0],
    [FALL + 0.24, -12, "out"],
    [FALL + 0.7, 8],
    [FALL + 1, 0],
  ],
  [
    [SEND, 0],
    [SEND + 0.14, 9, "out"],
    [LIT, 9],
    [LIT + 0.12, -14, "out"],
    [DROP + 0.3, -8],
    [TURN - 0.1, 0],
  ],
  // Behind the cards it holds its bill in, which is a little too long for them.
  [
    [LEAVE + 0.45, 0],
    [LEAVE + 0.68, -14, "out"],
  ],
);
const head = (at) =>
  valueAt(mind, at) - 0.55 * valueAt(body, Math.max(0, at - 0.05));

const grip = (at) => {
  const inHead = turn(GRIP, head(at));
  const [x, y] = turn(
    [NECK[0] + inHead[0], NECK[1] + inHead[1]],
    valueAt(body, at),
  );
  return [x, y + valueAt(bow, at)];
};
/** Where the plug has to be: in the bill, or on its way down to the floor. */
const height = (at) => {
  if (at < TAKE[1]) return START[1];
  if (at <= DROP) return Math.min(START[1], FLOOR + grip(at)[1]);
  return valueAt(
    [
      [DROP, FLOOR + grip(DROP)[1]],
      [DROP + 0.26, START[1], "drop"],
    ],
    at,
  );
};

const tremble = sequence(
  [[0, 0]],
  [
    [PULL + 0.1, 0],
    [PULL + 0.45, 5, "out"],
  ],
  shake(PULL + 0.62, GIVE - 0.1, {
    hz: 5,
    amount: 5,
    around: 5,
    grow: 0.3,
    fade: 0.2,
  }),
  [
    [GIVE, 5],
    [GIVE + 0.36, -9],
    [GIVE + 0.8, 0],
  ],
);

/** The cable at a moment: where the knot and the plug are, and how the pieces lean. */
function cable(at) {
  const free =
    WHOLE -
    NEAR -
    Object.entries(LOOPS).reduce(
      (sum, [name, length]) =>
        sum + length * Math.max(0, valueAt(loops[name], at)),
      0,
    );
  const wanted = height(at);
  const straight = Math.asin((START[1] - wanted) / (NEAR + free));
  const lean = straight * valueAt(taut, at);
  const knot = [
    START[0] - NEAR * Math.cos(lean),
    START[1] - NEAR * Math.sin(lean),
  ];
  const rise = Math.asin(Math.min(1, Math.max(-1, (knot[1] - wanted) / free)));
  return {
    lean: (lean * 180) / Math.PI,
    knot,
    rise: (rise * 180) / Math.PI,
    free,
    plug: [knot[0] - free * Math.cos(rise), wanted],
  };
}

const plug = (at) => cable(at).plug;
const leave = waddle(
  LEAVE,
  SINK - 0.05,
  plug(DROP)[0] - grip(DROP)[0],
  29.8,
  4,
  -1,
);
const walk = sequence([[0, 28]], come.x, near.x, [
  [TAKE[0] + 0.05, 154],
  [TAKE[1], plug(TAKE[1])[0] - grip(TAKE[1])[0]],
]);
const x = (at) => {
  if (at < TAKE[1]) return valueAt(walk, at);
  return at <= DROP ? plug(at)[0] - grip(at)[0] : valueAt(leave.x, at);
};

/** A spark goes in, runs round and round in there, slower and slower, and is gone. */
const lost = [
  [LOST, 0],
  [LOST + 0.35, 1, "in"],
  [LOST + 1.2, 3.4, "throw"],
];
const found = [
  [SEND, 0],
  [LIT, 1],
];
const mix = (a, b, share) =>
  a.map((each, index) => each + (b[index] - each) * share);
const spark = (at) => {
  const { plug: from, knot } = cable(at);
  if (at > THINK + 0.6) return mix(from, START, valueAt(found, at));
  const way = valueAt(lost, at);
  if (way < 1) return mix(from, knot, way);
  const round = (way - 1) * 2 * Math.PI;
  return [
    knot[0] + 2 - Math.sin(-round) * 7.4,
    knot[1] - 9 + Math.cos(round) * 8.6,
  ];
};

/** A long piece shows every tenth of a degree, so these turns get keys of their own. */
const fine = (track, slack) =>
  fitKeys(
    Array.from({ length: Math.round(SECONDS * 60) + 1 }, (_, frame) => [
      frame / 60,
      track(frame / 60),
    ]),
    slack,
  );

const quack = (at, wide = 26) => [
  [at, 0],
  [at + 0.07, wide, "out"],
  [at + 0.22, 0],
];

export default {
  scene: "duck",
  seconds: SECONDS,
  prefix: "programmers",
  floor: FLOOR,
  parts: {
    set: {},
    light: { in: "set", pin: [228, FLOOR] },
    near: { in: "set", pin: START },
    free: { in: "set" },
    knot: { in: "set" },
    three: { in: "knot" },
    two: { in: "knot" },
    one: { in: "knot" },
    plug: { in: "set" },
    spark: { in: "set" },
    duck: { pin: [0, FLOOR] },
    body: { in: "duck" },
    head: { in: "body", pin: NECK },
    jaw: { in: "head", pin: [9.6 * SIZE, -8.4 * SIZE] },
    eye: { in: "head", pin: [4.8 * SIZE, -13.2 * SIZE] },
    wing: { in: "body", pin: [2.6 * SIZE, -13.4 * SIZE] },
  },
  poses: {
    set: {
      y: [
        [0, 34],
        [RISE, 34],
        [RISE + 0.55, 0, "spring"],
        [SINK + 0.1, 0],
        [SINK + 0.55, 36, "in"],
      ],
    },
    light: {
      o: [
        [0, 0],
        [LIT, 0],
        [LIT + 0.1, 1, "out"],
      ],
      s: sequence(
        [[0, 0.8]],
        [
          [LIT, 0.8],
          [LIT + 0.13, 1.12, "out"],
          [LIT + 0.55, 1, "spring"],
        ],
      ),
    },
    near: { r: fine((at) => cable(at).lean, 0.25) },
    free: {
      xy: plug,
      r: fine((at) => cable(at).rise, 0.12),
      s: (at) => [cable(at).free / PIECE, 1],
    },
    plug: { xy: plug, r: (at) => cable(at).rise },
    // It lies along the cable, and trembles while the duck pulls.
    knot: {
      xy: (at) => cable(at).knot,
      r: (at) => cable(at).lean + valueAt(tremble, at),
    },
    one: {
      s: loops.one,
      r: sequence(
        [[0, 0]],
        [
          [GIVE, 0],
          [GIVE + 0.25, 7, "out"],
          [GIVE + 0.7, 0],
        ],
      ),
    },
    two: {
      s: loops.two,
      r: sequence(
        [[0, -46]],
        [
          [OUT.two[0], -46],
          [OUT.two[1], -20],
        ],
      ),
    },
    three: {
      s: loops.three,
      r: sequence(
        [[0, 58]],
        [
          [OUT.three[0], 58],
          [OUT.three[1], 20],
        ],
      ),
    },
    spark: {
      xy: spark,
      o: [
        [0, 0],
        [LOST, 0],
        [LOST + 0.08, 1, "out"],
        [LOST + 0.75, 0.95],
        [LOST + 1.2, 0],
        [SEND, 0],
        [SEND + 0.06, 1, "out"],
        [LIT, 1],
        [LIT + 0.08, 0, "out"],
      ],
    },
    // Behind the tray it goes down with everything else.
    duck: {
      x,
      y: [
        [0, 0],
        [SINK + 0.15, 0],
        [SINK + 0.55, 34, "in"],
      ],
      s: sequence(
        [[0, 1]],
        [
          [TURN, 1],
          [TURN + 0.06, [0.3, 1], "in"],
          [TURN + 0.064, [-0.3, 1], "cut"],
          [TURN + 0.13, [-1, 1], "out"],
        ],
      ),
    },
    body: {
      r: body,
      y: bow,
      s: sequence(
        [[0, 1]],
        [
          [STOP - 0.1, 1],
          [STOP - 0.02, [1.05, 0.94], "out"],
          [STOP + 0.25, 1, "spring"],
        ],
        [
          [LIT + 0.62, 1],
          [LIT + 0.67, [1.07, 0.92], "out"],
          [LIT + 0.82, [0.98, 1.03]],
          [LIT + 0.96, 1],
          [LIT + 1.02, [1.05, 0.94], "out"],
          [LIT + 1.2, 1, "spring"],
        ],
      ),
    },
    head: { r: head },
    jaw: {
      r: sequence(
        [[0, 0]],
        quack(THINK + 0.12, 15),
        [
          [TAKE[1] - 0.2, 0],
          [TAKE[1] - 0.08, 22],
          [TAKE[1] + 0.06, 6, "out"],
          [DROP - 0.04, 6],
        ],
        quack(DROP, 30),
        quack(DROP + 0.32, 30),
      ),
    },
    eye: {
      s: [
        [0, 1],
        ...blink(STOP + 0.2),
        ...blink(THINK + 0.34),
        ...blink(GIVE + 0.95),
        ...blink(IDEA + 0.5),
        ...blink(FALL + 0.95),
        ...blink(DROP + 0.62),
      ],
    },
    wing: {
      r: sequence(
        [[0, 0]],
        [
          [PULL + 0.1, 0],
          [PULL + 0.4, 24, "out"],
          [GIVE, 24],
          [GIVE + 0.3, 40, "out"],
          [GIVE + 0.9, 0],
        ],
        [
          [FALL - 0.1, 0],
          [FALL + 0.14, 62, "out"],
          [FALL + 0.4, 40],
          [FALL + 0.75, 0],
        ],
        [
          [LIT + 0.28, 0],
          [LIT + 0.4, 46, "out"],
          [LIT + 0.56, 0],
          [LIT + 0.7, 44, "out"],
          [LIT + 0.92, 0],
        ],
      ),
    },
  },
  loose: { wing: { hz: 3.2, damping: 0.4, drag: 0.12, along: 165 } },
};
