// Two snails meet as fast as they can. They stop too early, stretch, and close a heart
// with their eyes. When it beats, both are so startled that only the shells are left, and
// at the second look those roll away as fast as no snail can creep.
import {
  arc,
  blink,
  mirrored,
  roll,
  shake,
  sequence,
  valueAt,
} from "../../moves.mjs";

const END = 14.6;
const FLOOR = 33;
/** Where their noses meet. */
const MIDDLE = 138;

const STOP = 4.7;
const GAP = 5.05;
const UP = 5.85;
const REACH = 6.15;
const TOUCH = 7.2;
const CLOSE = 7.42;
const POP = 7.72;
const FRIGHT = 8.86;
const QUIET = 10.1;
const PEEP = 10.62;
const TWO = 11.24;
const LEAVE = 12.4;
const WIND = LEAVE + 0.2;
const ROLL = WIND + 0.16;

/** From the root to its head, and to the end of its foot, when it is at rest. */
const HEAD = [14.4, -11];
const FOOT = 26;
const NECK = [7.6, -2.4];
const LONG = 1.3;
const STEP = FOOT * (LONG - 1);
/** Half the width and the height of a shell. */
const SHELL = [9, 8.4];

/** It pushes its front ahead, then the shell and the tail follow: that is one step. */
function creep(start, end, from, to) {
  const way = Math.sign(to - from);
  const count = Math.round(Math.abs(to - from) / STEP);
  const time = (end - start) / count;
  const x = [[start, from]];
  const long = [[start, 1]];
  for (let step = 0; step < count; step++) {
    const at = start + step * time;
    const long1 = at + time * 0.46;
    x.push(
      [long1, from + way * STEP * step],
      [at + time, from + way * STEP * (step + 1)],
    );
    long.push([long1, LONG], [at + time, 1]);
  }
  return { x, long, end: from + way * STEP * count };
}

/** The shell rolls on the edge while its snail goes along `x`. `side` is -1 for a
 * mirrored one. */
function rolling(x, side) {
  const turned = roll(x, SHELL[0]);
  const lift = (seconds) => {
    const angle = (turned(seconds) * Math.PI) / 180;
    return (
      SHELL[1] -
      Math.hypot(SHELL[0] * Math.sin(angle), SHELL[1] * Math.cos(angle))
    );
  };
  return { y: lift, r: (seconds) => side * turned(seconds) };
}

/**
 * One snail with its tracks. `long` is how it stretches while it creeps, `off` how its
 * shell rolls away. `after` seconds later it does what the other one does.
 */
function snail(name, { root, long, off, after, reach, peep, eyes, climb = 0 }) {
  const at = (key) => key + after;
  const hide = at(LEAVE);
  const length = sequence(long, [
    [STOP + 0.02, 1],
    [at(REACH), 1],
    [at(REACH) + 0.7, 1.16],
    [TOUCH, 1.2],
    [FRIGHT, 1.2],
    [at(FRIGHT) + 0.1, 0.3, "out"],
    [at(PEEP) + peep, 0.3],
    [at(PEEP) + peep + 0.5, 0.42],
  ]);
  const ahead = (seconds) =>
    Math.max(0, valueAt(length, seconds) - 1) * FOOT * 0.86;
  const head = {
    x: sequence(
      [
        [0, HEAD[0]],
        [at(GAP), HEAD[0]],
        [at(GAP) + 0.16, HEAD[0] + 1.4, "out"],
        [at(UP) - 0.2, HEAD[0] + 1.4],
        [at(UP), HEAD[0], "out"],
      ],
      [
        [at(REACH), HEAD[0]],
        [at(REACH) + 0.2, HEAD[0] - 1.6],
        [at(REACH) + 0.78, reach - 2.4],
        [TOUCH, reach, "sway"],
      ],
      [
        [FRIGHT, reach],
        [at(FRIGHT) + 0.1, 0, "out"],
        [at(PEEP) + peep, 0],
        [at(PEEP) + peep + 0.34, 9.4, "out"],
        [hide, 9.4],
        [hide + 0.1, 0, "in"],
      ],
    ),
    y: sequence(
      [
        [0, HEAD[1]],
        [at(GAP), HEAD[1]],
        [at(GAP) + 0.16, HEAD[1] + 2.2, "out"],
        [at(UP) - 0.2, HEAD[1] + 2.2],
        [at(UP), HEAD[1] - 0.6, "out"],
      ],
      [
        [at(REACH), HEAD[1] - 0.6],
        [at(REACH) + 0.2, HEAD[1] + 0.6],
        [TOUCH, -10.4],
      ],
      [
        [FRIGHT, -10.4],
        [at(FRIGHT) + 0.1, -4.4, "out"],
        [at(PEEP) + peep, -4.4],
        [at(PEEP) + peep + 0.34, -6.4, "out"],
        [hide, -6.4],
        [hide + 0.1, -4.4, "in"],
      ],
    ),
  };
  const headX = (seconds) =>
    valueAt(head.x, seconds) +
    (seconds < FRIGHT ? ahead(seconds) * (seconds < REACH ? 1 : 0) : 0);
  const headY = (seconds) =>
    valueAt(head.y, seconds) + (seconds < REACH ? ahead(seconds) * 0.2 : 0);
  /** From the front of the foot to the head, wherever both are. */
  const front = [
    [FRIGHT, NECK[0] + 0.2 * FOOT * 0.86],
    [at(FRIGHT) + 0.1, 1, "out"],
  ];
  const base = (seconds) => [
    seconds < FRIGHT ? NECK[0] + ahead(seconds) : valueAt(front, seconds),
    NECK[1],
  ];
  const neck = (seconds) => {
    const [bx, by] = base(seconds);
    const [dx, dy] = [headX(seconds) - bx, headY(seconds) - by];
    return { r: (Math.atan2(dy, dx) * 180) / Math.PI, far: Math.hypot(dx, dy) };
  };
  /** Only the shell is left, but for the time of the second look. */
  const seen = [
    [at(FRIGHT) + 0.12, 0, "cut"],
    [at(PEEP) + peep, 1, "cut"],
    [hide + 0.1, 0, "cut"],
  ];
  /** The eyes come up one after the other. */
  const rise = (later) => [
    [at(PEEP) + peep, [1, 0.1]],
    [at(PEEP) + peep + later, [1, 0.1]],
    [at(PEEP) + peep + later + 0.3, [1, 1.08], "out"],
    [at(PEEP) + peep + later + 0.46, 1],
  ];
  const stalk = (rest, later) => ({
    // While it climbs, its eyes look over the edge.
    r: sequence(
      [
        [0, rest + climb * 0.42],
        [1.24, rest + climb * 0.42],
        [1.66, rest],
      ],
      // Down to the gap between them, up to each other.
      [
        [at(GAP) + 0.04, rest],
        [at(GAP) + 0.16, rest + 34, "out"],
        [at(UP) - 0.24, rest + 34],
        [at(UP) - 0.08, rest - 4, "out"],
        [at(REACH), rest],
      ],
      [
        [TOUCH - 0.1, rest],
        [CLOSE - 0.02, rest * 0.4 - 24, "in"],
      ],
      [
        [at(PEEP) + peep, rest],
        ...eyes.map(([seconds, degrees]) => [seconds, rest + degrees, "out"]),
      ],
    ),
    s: sequence(
      [
        [0, 1],
        [TOUCH, 1],
        [CLOSE - 0.02, [0.8, 0.6], "in"],
      ],
      [[at(PEEP) + peep - 0.02, [1, 0.1]]],
      rise(later).slice(1),
      [
        [hide, 1],
        [hide + 0.1, [1, 0.1], "in"],
      ],
    ),
    o: [
      [0, 1],
      [CLOSE, 0, "cut"],
      [at(PEEP) + peep, 1, "cut"],
    ],
  });
  /** What the fright, the second look and the second flight do to the shell. */
  const jolt = {
    y: [
      [0, 0],
      [at(FRIGHT), 0],
      [at(FRIGHT) + 0.16, -5.4, "throw"],
      [at(FRIGHT) + 0.31, 1.6, "drop"],
    ],
    r: sequence(
      [
        [0, 0],
        [at(FRIGHT) + 0.31, 0],
      ],
      shake(at(FRIGHT) + 0.31, QUIET, { hz: 1.9, amount: 13, fade: 1 }),
      [
        [at(PEEP) + peep, 0],
        [at(PEEP) + peep + 0.16, -5, "out"],
        [at(PEEP) + peep + 0.5, -3],
        [hide, -3],
        [at(WIND), 0],
      ],
    ),
    s: sequence(
      [
        [0, 1],
        [at(FRIGHT) + 0.31, [0.97, 1.04]],
        [at(FRIGHT) + 0.37, [1.1, 0.88], "out"],
        [at(FRIGHT) + 0.54, [0.97, 1.03]],
        [at(FRIGHT) + 0.7, 1],
      ],
      [
        [hide, 1],
        [hide + 0.1, [1.08, 0.9], "out"],
        [at(WIND), 1],
      ],
    ),
  };
  const lids = (...when) => ({
    s: sequence([[0, 1]], ...when.map((each) => blink(each))),
  });
  const parts = {
    [name]: { pin: [0, FLOOR] },
    [`${name}-foot`]: { in: name, pin: [-13, 0] },
    [`${name}-neck`]: { in: name },
    [`${name}-head`]: { in: name },
    [`${name}-far`]: { in: `${name}-head`, pin: [-0.6, -3] },
    [`${name}-far-eye`]: { in: `${name}-far`, pin: [0.4, -8.4] },
    [`${name}-near`]: { in: `${name}-head`, pin: [1.8, -2.8] },
    [`${name}-near-eye`]: { in: `${name}-near`, pin: [0.4, -8.4] },
    [`${name}-half`]: { in: `${name}-head`, pin: [2.6, -2] },
    [`${name}-shell`]: { in: name, pin: [-2, -1.6] },
    // The same shell again, pinned in its middle, where it lies when nobody holds it.
    [`${name}-wheel`]: { in: name, pin: [-2, -7.6] },
  };
  const poses = {
    [name]: root,
    [`${name}-foot`]: {
      x: sequence([
        [0, 0],
        [at(FRIGHT), 0],
        [at(FRIGHT) + 0.1, 7.4, "out"],
      ]),
      s: sequence(
        length
          .filter(([seconds]) => seconds <= FRIGHT)
          .map(([seconds, sx, ease]) => [
            seconds,
            [sx, 1 / Math.sqrt(sx)],
            ease,
          ]),
        [
          [at(FRIGHT) + 0.1, [0.3, 0.6], "out"],
          [at(PEEP) + peep, [0.3, 0.6]],
          [at(PEEP) + peep + 0.4, [0.42, 0.8], "out"],
          [hide, [0.42, 0.8]],
          [hide + 0.1, [0.3, 0.6], "in"],
        ],
      ),
      o: [
        [0, 1],
        [hide + 0.1, 0, "cut"],
      ],
    },
    [`${name}-neck`]: {
      x: (seconds) => base(seconds)[0],
      y: (seconds) => base(seconds)[1],
      r: (seconds) => neck(seconds).r,
      s: (seconds) => [
        neck(seconds).far / 10,
        seconds > REACH && seconds < FRIGHT ? 0.86 : 1,
      ],
      o: [[0, 1], ...seen],
    },
    [`${name}-head`]: {
      x: headX,
      y: headY,
      r: sequence(
        [
          [0, climb],
          [1.24, climb],
          [1.66, 0],
          [at(GAP), 0],
          [at(GAP) + 0.18, 13, "out"],
          [at(UP) - 0.2, 13],
          [at(UP), -4, "out"],
          [at(REACH), 0],
        ],
        shake(at(REACH) + 0.5, TOUCH - 0.04, {
          hz: 5,
          amount: 2.4,
          grow: 0.6,
          fade: 0,
        }),
        [
          [TOUCH + 0.06, -7, "out"],
          [TOUCH + 0.24, 0],
          [FRIGHT, 0],
        ],
      ),
      s: sequence(
        [
          [0, 1],
          [TOUCH, 1],
          [TOUCH + 0.06, [0.9, 1.06], "out"],
          [TOUCH + 0.24, 1],
        ],
        [
          [FRIGHT, 1],
          [at(FRIGHT) + 0.1, 0.5, "out"],
          [at(PEEP) + peep, 0.5],
          [at(PEEP) + peep + 0.3, 0.86, "out"],
          [hide, 0.86],
          [hide + 0.1, 0.5, "in"],
        ],
      ),
      o: [[0, 1], ...seen],
    },
    [`${name}-far`]: stalk(-14, 0),
    [`${name}-near`]: stalk(12, 0.24),
    [`${name}-far-eye`]: lids(
      1.6 + after * 3,
      3.4 - after,
      at(STOP) + 0.16,
      at(UP) + 0.08,
      at(PEEP) + peep + 0.8,
    ),
    [`${name}-near-eye`]: lids(
      1.6 + after * 3,
      3.4 - after,
      at(STOP) + 0.16,
      at(UP) + 0.08,
      at(PEEP) + peep + 0.8,
    ),
    [`${name}-half`]: {
      s: [
        [0, 0.3],
        [CLOSE, 0.42],
        [CLOSE + 0.26, 1, "spring"],
        [POP + 0.34, 1],
        [POP + 0.44, 1.06, "out"],
        [POP + 0.66, 1],
        [POP + 0.74, 1.05, "out"],
        [POP + 0.96, 1],
      ],
      o: [
        [0, 0],
        [CLOSE, 1, "cut"],
        [FRIGHT + 0.03, 0, "cut"],
      ],
    },
    [`${name}-shell`]: {
      ...jolt,
      o: [
        [0, 1],
        [at(WIND), 0, "cut"],
      ],
    },
    [`${name}-wheel`]: {
      ...off,
      o: [
        [0, 0],
        [at(WIND), 1, "cut"],
      ],
    },
  };
  const loose = {
    [`${name}-shell`]: { hz: 2.2, damping: 0.34, drag: 0.16, along: -90 },
    [`${name}-far`]: { hz: 2.6, damping: 0.3, drag: 0.4, along: -90 },
    [`${name}-near`]: { hz: 3, damping: 0.3, drag: 0.4, along: -90 },
  };
  return { parts, poses, loose };
}

const red = creep(0.3, 4.62, 40, 110);
const blue = creep(1.86, STOP, 212.8, 166);

/** A swing back, a start, and then as fast as it goes, px a second. */
const SPEED = 138;
const start = (x, way, after) => [
  [WIND + after, x],
  [ROLL + after, x - way * 3.4],
  [ROLL + after + 0.28, x - way * 3.4 + (way * SPEED * 0.28) / 2, "drop"],
];
/** When something that has started like this gets to a place. */
const reaches = (track, x) =>
  track.at(-1)[0] + Math.abs(x - track.at(-1)[1]) / SPEED;

/** The red one hides behind the rose bush and lets itself down there. */
const BUSH = 28;
const redStart = start(red.end, -1, 0);
const redThere = reaches(redStart, BUSH);
const redAway = {
  x: [...redStart, [redThere, BUSH, "linear"]],
  y: [
    [redThere - 0.14, 0],
    [redThere + 0.12, 30, "drop"],
  ],
};
/** The blue one jumps down where it came up. */
const LATE = 0.07;
const blueStart = start(blue.end, 1, LATE);
const blueThere = reaches(blueStart, 208);
const blueJump = arc(
  [blueThere, 208, 0],
  [blueThere + 0.3, 208 + SPEED * 0.3, 40],
  5,
);
const blueAway = { x: sequence(blueStart, blueJump.x), y: blueJump.y };

const left = snail("red", {
  root: {
    x: sequence([[0, 40]], red.x, redAway.x),
    y: sequence([[0, 0]], redAway.y),
  },
  long: red.long,
  off: rolling(redAway.x, 1),
  after: 0,
  reach: MIDDLE - 5 - red.end,
  peep: TWO - PEEP,
  eyes: [
    [TWO + 0.36, 0],
    [TWO + 0.48, 22],
  ],
});
const right = snail("blue", {
  root: {
    // It comes up over the edge, its eyes first.
    x: sequence(
      [
        [0, 226],
        [0.9, 226],
        [1.8, 212.8],
      ],
      blue.x,
      blueAway.x,
    ),
    y: sequence(
      [
        [0, 34],
        [0.62, 34],
        [1.02, 17, "out"],
        [1.22, 17],
        [1.62, -1.4],
        [1.8, 0, "in"],
      ],
      blueAway.y,
    ),
    r: [
      [0, 58],
      [1.22, 52],
      [1.6, 10],
      [1.8, 0, "in"],
    ],
    // It lies down on the edge.
    s: mirrored([
      [0, 1],
      [1.76, 1],
      [1.84, [1.07, 0.9], "out"],
      [2.02, [0.98, 1.03]],
      [2.2, 1],
    ]),
  },
  long: [[0, 1], ...blue.long],
  off: rolling(blueAway.x, -1),
  after: LATE,
  reach: blue.end - MIDDLE - 5,
  peep: 0,
  climb: 46,
  eyes: [
    [PEEP + 0.6, 0],
    [PEEP + 0.7, -26],
    [PEEP + 0.98, -26],
    [PEEP + 1.08, 24],
    [LEAVE - 0.1, 24],
  ],
});

const jump = arc([FRIGHT, MIDDLE, 14], [FRIGHT + 0.62, MIDDLE + 2, 16], 7.2);
export default {
  scene: "snail-meeting",
  seconds: END,
  prefix: "valentines",
  floor: FLOOR,
  parts: { ...right.parts, ...left.parts, heart: {} },
  poses: {
    ...right.poses,
    ...left.poses,
    heart: {
      x: sequence(
        [[0, MIDDLE]],
        jump.x,
        [
          [FRIGHT + 1, MIDDLE - 5.4],
          [FRIGHT + 1.4, MIDDLE + 3],
          [FRIGHT + 1.74, MIDDLE],
        ],
        // It is paper: the draught behind the red shell takes it along.
        [
          [ROLL + 0.06, MIDDLE],
          [ROLL + 0.36, MIDDLE - 22, "drop"],
          [ROLL + 0.92, 33, "linear"],
        ],
      ),
      y: sequence(
        [[0, 14.4]],
        jump.y,
        [
          [FRIGHT + 1, 20.6, "sway"],
          [FRIGHT + 1.4, 26],
          [FRIGHT + 1.74, 29.4],
        ],
        [
          [ROLL + 0.06, 29.4],
          [ROLL + 0.26, 17, "throw"],
          [ROLL + 0.46, 25, "drop"],
          [ROLL + 0.62, 18, "throw"],
          [ROLL + 0.92, 44, "drop"],
        ],
      ),
      r: sequence([
        [0, 0],
        [FRIGHT, 0],
        [FRIGHT + 0.62, 24],
        [FRIGHT + 1, -22],
        [FRIGHT + 1.4, 16],
        [FRIGHT + 1.74, -8],
        [FRIGHT + 1.9, -11, "out"],
        [ROLL + 0.06, -11],
        [ROLL + 0.36, -120, "drop"],
        [ROLL + 0.92, -500, "linear"],
      ]),
      s: sequence(
        [
          [0, 0.1],
          [POP, 0.1],
          [POP + 0.26, 1, "spring"],
        ],
        [
          [POP + 0.34, 1],
          [POP + 0.44, 1.26, "out"],
          [POP + 0.62, 0.96],
          [POP + 0.68, 1],
          [POP + 0.76, 1.22, "out"],
          [POP + 0.96, 1],
        ],
        [
          [FRIGHT - 0.06, 1],
          [FRIGHT + 0.05, 1.42, "out"],
          [FRIGHT + 0.3, 1.16],
        ],
      ),
      o: [
        [0, 0],
        [POP, 1, "cut"],
      ],
    },
  },
  loose: { ...right.loose, ...left.loose },
};
