// A clock comes to see the new year in and falls asleep five minutes before it. Its own
// alarm wakes it up, and it is the most surprised of all.
import { arc, bits, shake, steps, sequence, valueAt } from "../../moves.mjs";
import { add, footing, keyed } from "./lib/ground.mjs";

const END = 14;
const GROUND = 30;

const PEEK = 0.35;
const UP = 1.1;
const LANDS = 1.42;
const WALK = 1.5;
const STOP = 2.8;
const FRONT = 2.94;
const NOD = 3.55;
const WAKE = 4.3;
const TIRED = 5.05;
const DROP = 5.7;
const SLEEP = 5.94;
const TWELVE = 7.78;
/** The alarm goes off, and a moment later its owner. */
const RING = 8.08;
const LEAP = 8.44;
const DOWN = 8.9;
const CALM = 9.3;
/** When each firework opens. */
const FIRST = 9.46;
const SECOND = 10.1;
const THIRD = 10.72;
const JOY = 10.98;
const AGAIN = 11.36;
const STILL = 11.68;
const TIPS = 11.98;
const OUT = 12.16;
/** It pulls the blanket over its head, but for one bell. */
const HIDE = 12.44;
/** The flake lands on that bell, and it goes in as well. */
const TOUCH = 12.8;
const GONE = END - 0.75;

const DOOR = 56;
const START = 68;
const HOME = 113;
/** Beside the pillow it stands a little to the left after the leap. */
const AWAKE = 110;

/* The way. */
const x = sequence(
  [
    [0, DOOR],
    [UP, DOOR],
    [LANDS, START, "linear"],
    [WALK, START],
    [WALK + 0.12, START + 2, "in"],
    [STOP - 0.12, HOME - 2.4, "linear"],
    [STOP, HOME, "out"],
  ],
  [
    [LEAP, HOME],
    [DOWN, AWAKE, "linear"],
    [TIPS - 0.2, AWAKE],
    [OUT, AWAKE + 2, "in"],
  ],
);
const CYCLES = 4;
const walked = steps(x, {
  start: WALK,
  end: STOP,
  stride: (HOME - START) / CYCLES,
  ground: 0.6,
  lift: 2.4,
  floor: GROUND,
  reach: 4,
  feet: { left: [-2.7, 0], right: [2.7, 1] },
});
const walking = [
  [WALK, 0],
  [WALK + 0.12, 1, "sway"],
  [STOP - 0.12, 1],
  [STOP, 0, "sway"],
];
/** From one foot to the other, 1 is over the right one: it leans over the one that
 * stands, a little before the other leaves the ground, and is lifted by it. */
const waddle = (at) =>
  valueAt(walking, at) *
  Math.sin(
    (((valueAt(x, at) - START) / (HOME - START)) * CYCLES + 0.04) * 2 * Math.PI,
  );

/** How deep it lies under its blanket, and how far on its side. */
const DEEP = 4;
const TILT = 32;
const hop = (start, end, high) =>
  arc([start, 0, GROUND], [end, 0, GROUND], high).y;
const y = sequence(
  [
    [0, 64],
    [PEEK, 64],
    [PEEK + 0.24, 44, "out"],
    [UP - 0.14, 44],
    [UP, 47.5, "sway"],
  ],
  arc([UP, 0, 47.5], [LANDS, 0, GROUND], 3).y,
  hop(FRONT, FRONT + 0.2, 2.2),
  [[WAKE, GROUND]],
  hop(WAKE + 0.02, WAKE + 0.2, 2.4),
  [
    [TIRED, GROUND],
    [DROP, GROUND + 0.8, "sway"],
    [SLEEP, GROUND + 3.4, "in"],
    [SLEEP + 0.4, GROUND + DEEP, "sway"],
    [LEAP - 0.08, GROUND + DEEP],
    [LEAP, GROUND + DEEP + 1, "out"],
  ],
  arc([LEAP, 0, GROUND + DEEP + 1], [DOWN, 0, GROUND], 2.9).y,
  hop(JOY, JOY + 0.32, 3.2),
  hop(AGAIN, STILL, 3.9),
  [
    [TIPS, GROUND],
    [OUT, GROUND + 3.4, "in"],
    [HIDE, GROUND + DEEP, "sway"],
    [HIDE + 0.24, GROUND + DEEP + 3.8, "sway"],
    [TOUCH, GROUND + DEEP + 3.8],
    [TOUCH + 0.05, GROUND + DEEP + 3.2, "out"],
    [TOUCH + 0.2, GROUND + DEEP + 13, "in"],
    [GONE, GROUND + DEEP + 13],
    [END - 0.25, 72, "in"],
  ],
);
const lean = sequence(
  // It looks to the left and to the right before it comes out.
  [
    [0, 0],
    [PEEK + 0.3, 0],
    [PEEK + 0.37, -9, "out"],
    [PEEK + 0.53, -9],
    [PEEK + 0.6, 9, "out"],
    [UP - 0.1, 9],
    [UP, 0, "sway"],
    [UP + 0.14, 12, "sway"],
    [LANDS, -3, "sway"],
    [WALK, 2, "sway"],
    [STOP - 0.1, 3],
    [STOP + 0.05, -8, "out"],
    [STOP + 0.2, 0, "sway"],
  ],
  // It nods off, starts up, and has not slept at all.
  [
    [NOD, 0],
    [NOD + 0.2, 1.5, "sway"],
    [WAKE, -17, "in"],
    [WAKE + 0.07, 8, "out"],
    [WAKE + 0.2, -4, "sway"],
    [WAKE + 0.32, 0, "sway"],
  ],
  [
    [TIRED, 0],
    [DROP - 0.16, 11, "sway"],
    [DROP, 10, "sway"],
    [SLEEP, 34, "in"],
    [SLEEP + 0.09, 28, "out"],
    [SLEEP + 0.22, TILT, "in"],
  ],
  [
    [LEAP - 0.08, TILT],
    [LEAP, TILT + 4, "out"],
    [LEAP + 0.2, -10, "sway"],
    [DOWN, 6, "sway"],
    [DOWN + 0.13, -9, "sway"],
    [DOWN + 0.28, 7, "sway"],
    [CALM, 0, "sway"],
  ],
  // Leans over to see what comes, and shies back from it.
  [
    [FIRST - 0.16, 0],
    [FIRST - 0.06, 5, "out"],
    [FIRST, 5],
    [FIRST + 0.07, -12, "out"],
    [FIRST + 0.32, -5, "sway"],
    [SECOND - 0.2, -5],
    [SECOND - 0.08, -8, "out"],
    [SECOND, -8],
    [SECOND + 0.07, 12, "out"],
    [SECOND + 0.3, 4, "sway"],
    [THIRD - 0.12, 4],
    [THIRD - 0.02, 6, "out"],
    [THIRD + 0.07, -9, "out"],
    [JOY, 0, "sway"],
  ],
  [
    [JOY + 0.16, -9, "sway"],
    [AGAIN, 0, "sway"],
    [AGAIN + 0.16, 9, "sway"],
    [STILL, 0, "sway"],
    [STILL + 0.1, -3, "out"],
    [STILL + 0.22, 0, "sway"],
    [TIPS, 1],
    [OUT, 34, "in"],
    [OUT + 0.08, 28, "out"],
    [OUT + 0.2, TILT, "in"],
  ],
);
const buzz = shake(RING + 0.02, LEAP - 0.04, { hz: 12, amount: 0.9, fade: 0 });
const clock = (at) => ({
  x: valueAt(x, at) + valueAt(buzz, at),
  y: valueAt(y, at) - 1.1 * Math.abs(waddle(at)),
  r: valueAt(lean, at) + 8 * waddle(at),
});

const BREATHS = [SLEEP + 0.24, SLEEP + 1.15];
const squash = sequence(
  [
    [0, 1],
    [UP - 0.14, 1],
    [UP, [1.07, 0.92], "sway"],
    [UP + 0.1, [0.95, 1.06], "out"],
    [LANDS, 1, "sway"],
    [LANDS + 0.06, [1.1, 0.88], "out"],
    [LANDS + 0.18, [0.97, 1.03], "sway"],
    [LANDS + 0.3, 1, "sway"],
  ],
  [
    [FRONT + 0.2, 1],
    [FRONT + 0.26, [1.07, 0.92], "out"],
    [FRONT + 0.4, [0.97, 1.04], "sway"],
    [FRONT + 0.54, 1, "sway"],
  ],
  [
    [NOD, 1],
    [WAKE, [1.04, 0.95], "sway"],
    [WAKE + 0.07, [0.94, 1.07], "out"],
    [WAKE + 0.3, 1, "sway"],
  ],
  [
    [DROP, 1],
    [SLEEP + 0.04, [1.07, 0.92], "out"],
    [SLEEP + 0.24, 1, "sway"],
  ],
  ...BREATHS.map((at) => [
    [at, 1],
    [at + 0.4, [1.045, 1.05], "sway"],
    [at + 0.87, [0.985, 0.97], "sway"],
  ]),
  [
    [LEAP - 0.08, [0.985, 0.97]],
    [LEAP, [1.14, 0.82], "out"],
    [LEAP + 0.1, [0.93, 1.08], "out"],
    [LEAP + 0.24, 1, "sway"],
    [DOWN, 1, "sway"],
    [DOWN + 0.06, [1.1, 0.88], "out"],
    [DOWN + 0.2, [0.97, 1.04], "sway"],
    [DOWN + 0.34, 1, "sway"],
  ],
  ...[FIRST, SECOND, THIRD].map((at) => [
    [at, 1],
    [at + 0.07, [0.95, 1.06], "out"],
    [at + 0.24, 1, "sway"],
  ]),
  [
    [JOY - 0.02, [1.08, 0.9], "sway"],
    [JOY + 0.08, [0.96, 1.05], "out"],
    [JOY + 0.2, 1, "sway"],
    [JOY + 0.32, 1],
    [JOY + 0.37, [1.1, 0.88], "out"],
    [AGAIN + 0.08, [0.96, 1.05], "out"],
    [AGAIN + 0.2, 1, "sway"],
    [STILL, 1],
    [STILL + 0.06, [1.1, 0.88], "out"],
    [STILL + 0.2, 1, "sway"],
  ],
  [
    [TIPS, 1],
    [OUT + 0.04, [1.07, 0.92], "out"],
    [OUT + 0.12, 1, "sway"],
    [OUT + 0.24, [1.03, 1.035], "sway"],
    [HIDE + 0.12, [0.985, 0.97], "sway"],
  ],
);

/** 1 looks to the right, -1 to the left. The dial slides over the case behind it. */
const look = sequence(
  [
    [0, 0],
    [PEEK + 0.3, 0],
    [PEEK + 0.37, -1, "out"],
    [PEEK + 0.53, -1],
    [PEEK + 0.6, 1, "out"],
    [FRONT, 1],
    [FRONT + 0.1, 0, "out"],
  ],
  [
    [WAKE + 0.04, 0],
    [WAKE + 0.14, 1, "out"],
    [WAKE + 0.36, 1],
    [WAKE + 0.45, -1, "out"],
    [WAKE + 0.62, -1],
    [WAKE + 0.72, 0, "out"],
  ],
  [
    [DOWN + 0.02, 0],
    [DOWN + 0.1, -1, "out"],
    [DOWN + 0.24, -1],
    [DOWN + 0.32, 1, "out"],
    [CALM - 0.06, 1],
    [CALM + 0.02, 0, "out"],
  ],
  [
    [FIRST - 0.2, 0],
    [FIRST - 0.11, 1, "out"],
    [SECOND - 0.26, 1],
    [SECOND - 0.17, -1, "out"],
    [THIRD - 0.24, -1],
    [THIRD - 0.15, 1, "out"],
    [JOY - 0.06, 1],
    [JOY + 0.03, 0, "out"],
  ],
);
const turned = (track, by) =>
  track.map(([at, value, ease]) => [at, by(value), ease]);

/** The bells hang when it sleeps and stand up when it hears something. */
const droop = sequence(
  [
    [0, 0],
    [PEEK + 0.3, 0],
    [PEEK + 0.37, -8, "out"],
    [UP, -4, "sway"],
    [LANDS + 0.06, 14, "out"],
    [LANDS + 0.24, 0, "sway"],
    [FRONT + 0.1, -10, "out"],
    [FRONT + 0.26, 8, "out"],
    [FRONT + 0.42, 0, "sway"],
  ],
  [
    [NOD, 0],
    [WAKE, 24, "sway"],
    [WAKE + 0.06, -14, "out"],
    [WAKE + 0.4, -10],
    [WAKE + 0.8, 0, "sway"],
    [TIRED + 0.1, 4],
    [DROP, 22, "sway"],
    [SLEEP + 0.05, 34, "out"],
    [SLEEP + 0.24, 26, "sway"],
  ],
  ...BREATHS.map((at) => [
    [at, 26],
    [at + 0.4, 21, "sway"],
    [at + 0.87, 27, "sway"],
  ]),
);
const calm = sequence(
  [
    [CALM, 0],
    [FIRST - 0.2, 0],
    [FIRST - 0.1, -8, "out"],
    [FIRST, -8],
    [FIRST + 0.07, -16, "out"],
    [FIRST + 0.4, -4, "sway"],
    [SECOND, -4],
    [SECOND + 0.07, -16, "out"],
    [SECOND + 0.4, -4, "sway"],
    [THIRD, -4],
    [THIRD + 0.07, -14, "out"],
    [JOY, 0, "sway"],
  ],
  [
    [JOY + 0.14, -12, "out"],
    [JOY + 0.38, 16, "out"],
    [AGAIN + 0.14, -12, "out"],
    [STILL + 0.06, 18, "out"],
    [STILL + 0.24, 4, "sway"],
    [TIPS, 16, "sway"],
    [OUT + 0.05, 34, "out"],
    [OUT + 0.24, 26, "sway"],
    [HIDE, 27, "sway"],
  ],
);
/** One bell stays up, the other one goes under the blanket. */
const twitch = [
  [HIDE, -27],
  [HIDE + 0.24, -20, "sway"],
  [TOUCH, -20],
  [TOUCH + 0.05, -34, "out"],
  [TOUCH + 0.2, -24, "sway"],
];
const tucked = [
  [HIDE, 27],
  [HIDE + 0.2, 60, "sway"],
];
const ringing = shake(RING + 0.02, CALM + 0.1, {
  hz: 12,
  amount: 13,
  fade: 0.3,
});

/* What it stands on. */
const taken = (at, point, ease = "sway", more) => [
  at,
  point,
  ease,
  { held: true, ...more },
];
const foot = (side) => {
  const name = side < 0 ? "left" : "right";
  const here = [HOME + side * 3.4, GROUND];
  const there = [AWAKE + side * 3.6, GROUND];
  const leap = (off, end, wide = 6) => [
    [off, there],
    taken(off + 0.09, [side * 4.2, 1], "out"),
    taken((off + end) / 2, [side * wide, -0.6]),
    taken(end - 0.04, [side * 4, 0]),
    [end, there],
  ];
  return [
    taken(0, [side * 3, 0]),
    taken(UP, [side * 3, 0]),
    taken(UP + 0.12, [side * 3.4, 1.6], "out"),
    taken(LANDS - 0.05, [side * 3.6, 0]),
    ...[[LANDS, [START + side * 2.7, GROUND]], ...walked[name]].filter(
      ([at], index, all) => !index || at > all[index - 1][0],
    ),
    [FRONT + 0.02, walked[name].at(-1)[1]],
    [FRONT + 0.18, here, "sway", { lift: 2 }],
    [WAKE + 0.03, here],
    [WAKE + 0.19, here, "sway", { lift: 1.8 }],
    [DROP, here],
    [SLEEP, [here[0], GROUND + DEEP], "in"],
    [LEAP, [here[0], GROUND + DEEP]],
    taken(LEAP + 0.09, [side * 4.4, 0.8], "out"),
    taken(LEAP + 0.22, [side * 7, -1.4]),
    taken(DOWN - 0.05, [side * 4, 0]),
    [DOWN, there],
    ...(side < 0
      ? [
          [DOWN + 0.16, there],
          [DOWN + 0.28, there, "sway", { lift: 1.8 }],
        ]
      : [
          [DOWN + 0.02, there],
          [DOWN + 0.14, there, "sway", { lift: 1.8 }],
          [DOWN + 0.32, there],
          [CALM - 0.02, there, "sway", { lift: 1.6 }],
        ]),
    ...leap(JOY, JOY + 0.32),
    ...leap(AGAIN + 0.01, STILL, 6.6),
    [TIPS, there],
    [OUT, [there[0], GROUND + DEEP], "in"],
    [HIDE, [there[0], GROUND + DEEP]],
    [HIDE + 0.2, [there[0], 60], "in"],
  ].filter(([at], index, all) => !index || at > all[index - 1][0]);
};
/** On its way a foot pushes off with the toe and comes down on the heel. */
const splay = (side) =>
  sequence(
    [
      [0, 0],
      [UP, 0],
      [UP + 0.14, 24, "out"],
      [LANDS, 0, "sway"],
    ],
    ...walked[side < 0 ? "left" : "right"].flatMap(
      ([on, , , step], index, all) => {
        if (!step) return [];
        const [off] = all[index - 1];
        return [
          [
            [off, 0],
            [off + (on - off) * 0.3, 20, "out"],
            [on - 0.02, -13, "sway"],
            [on + 0.04, 0, "in"],
          ],
        ];
      },
    ),
    [
      [LEAP, 0],
      [LEAP + 0.13, side * -34, "out"],
      [DOWN - 0.08, side * -20],
      [DOWN, 0, "in"],
    ],
    ...[
      [JOY, JOY + 0.32],
      [AGAIN, STILL],
    ].map(([off, end]) => [
      [off + 0.02, 0],
      [off + 0.14, side * -30, "out"],
      [end - 0.06, side * -14],
      [end, 0, "in"],
    ]),
  );

/** The minute hand jumps, and shivers for a moment. */
const tick = (at, to) => [
  [at, to - 6],
  [at + 0.05, to + 2, "out"],
  [at + 0.13, to, "sway"],
];

/* The sky. A light that is half gone is grey paper there, so they all go out quickly. */
const burst = (at) => ({
  s: [
    [0, 0.1],
    [at, 0.1],
    [at + 0.24, 1, "out"],
    [at + 1, 1.08, "linear"],
  ],
  y: [
    [0, 0],
    [at + 0.3, 0],
    [at + 1, 2.4, "in"],
  ],
  o: [
    [0, 0],
    [at, 1, "cut"],
    [at + 0.74, 1],
    [at + 1, 0, "in"],
  ],
});
const sparks = (at) => ({
  s: [
    [0, 0.1],
    [at, 0.1],
    [at + 0.36, 1, "out"],
    [at + 1.2, 1.12, "linear"],
  ],
  y: [
    [0, 0],
    [at + 0.3, 0],
    [at + 1.2, 5, "in"],
  ],
  o: [
    [0, 0],
    [at, 1, "cut"],
    [at + 0.9, 1],
    [at + 1.2, 0, "in"],
  ],
});
/** What the snow gets of it. */
const shine = (at) => ({
  o: [
    [0, 0],
    [at, 0],
    [at + 0.16, 1, "out"],
    [at + 0.5, 0.8],
    [at + 1, 0, "sway"],
  ],
});
const SKY = { gold: [178, 13], rose: [74, 13], teal: [205, 12.4] };
/** One rocket for all three, seen while it flies. */
const flights = [
  [FIRST, 168, SKY.gold],
  [SECOND, 82, SKY.rose],
  [THIRD, 198, SKY.teal],
].map(([at, from, [tx, ty]]) => ({ at, from, tx, ty, off: at - 0.34 }));
const rocket = {
  x: sequence(
    [[0, 168]],
    ...flights.map(({ at, from, tx, off }) => [
      [off - 0.02, from],
      [off, from],
      [at, tx, "linear"],
    ]),
  ),
  y: sequence(
    [[0, 40]],
    ...flights.map(({ at, ty, off }) => [
      [off - 0.02, 40],
      [off, 40],
      [at, ty, "throw"],
      [at + 0.02, 40],
    ]),
  ),
  r: sequence(
    [[0, 10]],
    ...flights.map(({ at, from, tx, off }) => [
      [off - 0.02, (tx - from) * 1.4],
      [off, (tx - from) * 1.4],
      [at, (tx - from) * 3.4, "sway"],
    ]),
  ),
  o: sequence(
    [[0, 0]],
    ...flights.map(({ at, off }) => [
      [off, 1, "cut"],
      [at, 0, "cut"],
    ]),
  ),
};

const flake = {
  x: sequence(
    [
      [0, 134],
      [5.1, 134],
      [5.5, 126, "sway"],
      [5.86, 129, "sway"],
      [SLEEP + 0.3, 124.4, "sway"],
      [LEAP, 125, "sway"],
      [LEAP + 0.24, 132, "linear"],
    ],
    [
      [11.86, 128],
      [12.24, 117, "sway"],
      [12.56, 119.6, "sway"],
      [TOUCH, 114.2, "sway"],
      [TOUCH + 0.24, 115, "sway"],
    ],
  ),
  y: sequence(
    [
      [0, -8],
      [5.1, -8],
      [BREATHS[0], 6.4, "linear"],
    ],
    ...BREATHS.map((at) => [
      [at, 6.4],
      [at + 0.4, 8.8, "sway"],
      [at + 0.87, 4.4, "sway"],
    ]),
    [
      [LEAP + 0.02, 4.4],
      [LEAP + 0.18, -9, "linear"],
    ],
    [
      [11.86, -8],
      [TOUCH, 10.4, "linear"],
      [TOUCH + 0.05, 9.9, "out"],
      [TOUCH + 0.24, 16.8, "in"],
      [GONE, 16.8],
      [END - 0.25, 36, "in"],
    ],
  ),
  r: [
    [0, 0],
    [5.1, 0],
    [SLEEP + 0.26, 150, "linear"],
    [SLEEP + 0.66, 138, "sway"],
    [SLEEP + 1.12, 164, "sway"],
    [SLEEP + 1.56, 152, "sway"],
    [LEAP, 172, "sway"],
    [LEAP + 0.24, 420, "linear"],
    [11.86, 420],
    [13.06, 540, "linear"],
  ],
};

const root = {
  xy: keyed((at) => [clock(at).x, clock(at).y], END, 0.18),
  r: keyed((at) => clock(at).r, END, 0.7),
};
const drawn = (at) => {
  const [px, py] = valueAt(root.xy, at);
  return { x: px, y: py, r: valueAt(root.r, at) };
};

export default {
  scene: "midnight",
  seconds: END,
  prefix: "christmas",
  floor: GROUND,
  parts: {
    bank: { pin: [133, 31] },
    blanket: {},
    "sparks-gold": { pin: SKY.gold },
    "sparks-rose": { pin: SKY.rose },
    "sparks-teal": { pin: SKY.teal },
    "burst-gold": { pin: SKY.gold },
    "burst-rose": { pin: SKY.rose },
    "burst-teal": { pin: SKY.teal },
    rocket: {},
    "foot-left": {},
    "foot-right": {},
    clock: {},
    halo: { in: "clock", pin: [0, -11.1] },
    hammer: { in: "clock", pin: [0, -18.6] },
    "bell-left": { in: "clock", pin: [-4.9, -17.9] },
    "bell-right": { in: "clock", pin: [4.9, -17.9] },
    drum: { in: "clock", pin: [0, -10.9] },
    front: { in: "clock", pin: [0, -11.1] },
    lit: { in: "front" },
    minute: { in: "front" },
    ring: { in: "clock", pin: [0, -18] },
    "shine-gold": { in: "bank" },
    "shine-rose": { in: "bank" },
    "shine-teal": { in: "bank" },
    flake: {},
    "crumb-a": {},
    "crumb-b": {},
    "crumb-c": {},
    "crumb-d": {},
    "crumb-e": {},
  },
  poses: {
    // Its pillow is soft.
    bank: {
      y: [
        [0, 12],
        [0.5, 0, "out"],
        [GONE, 0],
        [END - 0.25, 16, "in"],
      ],
      s: sequence(
        [[0, 1]],
        ...[SLEEP, OUT].map((at) =>
          [
            [at - 0.05, 1],
            [at + 0.03, [1.05, 0.8], "out"],
            [at + 0.2, [1.01, 0.93], "sway"],
            [at + 0.34, [1.02, 0.89], "sway"],
          ].concat(
            at === SLEEP
              ? [
                  [LEAP, [1.03, 0.86]],
                  [LEAP + 0.12, [0.98, 1.06], "out"],
                  [LEAP + 0.34, 1, "sway"],
                ]
              : [],
          ),
        ),
      ),
    },
    blanket: {
      y: [
        [0, 10],
        [SLEEP - 0.08, 10],
        [SLEEP + 0.1, -0.8, "out"],
        [SLEEP + 0.34, 0, "sway"],
        [LEAP, 0],
        [LEAP + 0.14, 10, "in"],
        [OUT - 0.08, 10],
        [OUT + 0.1, -0.8, "out"],
        [HIDE, 0, "sway"],
        [HIDE + 0.22, -8.4, "out"],
        [HIDE + 0.42, -7, "sway"],
        [GONE, -7],
        [END - 0.25, 12, "in"],
      ],
    },

    clock: { ...root, s: squash },
    halo: {
      o: [
        [0, 0],
        [RING, 0],
        [RING + 0.07, 1, "out"],
        [DOWN, 0.74, "sway"],
        [FIRST, 0.74],
        [FIRST + 0.1, 1, "out"],
        [SECOND, 0.76, "sway"],
        [SECOND + 0.1, 1, "out"],
        [THIRD, 0.76, "sway"],
        [THIRD + 0.1, 1, "out"],
        [STILL, 0.8, "sway"],
        [OUT, 0.5, "sway"],
        [HIDE, 0, "sway"],
      ],
    },
    lit: {
      o: [
        [0, 0],
        [RING, 0],
        [RING + 0.05, 1, "out"],
        [STILL, 1],
        [HIDE, 0, "sway"],
      ],
    },
    drum: { x: turned(look, (way) => -1.7 * way) },
    front: {
      x: turned(look, (way) => 1.7 * way),
      s: turned(look, (way) => [1 - 0.07 * Math.abs(way), 1]),
    },
    minute: {
      r: sequence(
        [[0, -30]],
        tick(3.3, -24),
        tick(4.86, -18),
        tick(SLEEP + 0.56, -12),
        tick(SLEEP + 1.2, -6),
        tick(TWELVE, 0),
      ),
    },
    "bell-left": {
      x: turned(look, (way) => -0.6 * way),
      r: keyed(
        add(
          sequence(
            turned(droop, (way) => -way),
            [
              [RING, -27],
              [RING + 0.05, 14, "out"],
            ],
            turned(calm, (way) => -way),
            twitch,
          ),
          ringing,
        ),
        END,
        1.2,
      ),
    },
    "bell-right": {
      x: turned(look, (way) => -0.6 * way),
      r: keyed(
        add(
          sequence(
            turned(droop, (way) => way),
            [
              [RING, 27],
              [RING + 0.05, -14, "out"],
            ],
            turned(calm, (way) => way),
            tucked,
          ),
          ringing,
        ),
        END,
        1.2,
      ),
    },
    hammer: {
      r: sequence(
        [
          [0, 0],
          [LANDS, 0],
          [LANDS + 0.08, 16, "out"],
          [LANDS + 0.24, -8, "sway"],
          [LANDS + 0.4, 0, "sway"],
          [NOD, 0],
          [WAKE, -16, "sway"],
          [WAKE + 0.07, 14, "out"],
          [WAKE + 0.24, 0, "sway"],
          [TIRED, 0],
          [SLEEP + 0.06, 30, "in"],
          [SLEEP + 0.24, 22, "sway"],
        ],
        shake(RING, CALM, { hz: 12, amount: 28, fade: 0.2, around: 8 }),
        [
          [JOY + 0.3, 0],
          [JOY + 0.36, 26, "out"],
          [JOY + 0.5, 0, "sway"],
          [STILL - 0.02, 0],
          [STILL + 0.04, -26, "out"],
          [STILL + 0.2, 0, "sway"],
          [TIPS, 0],
          [OUT + 0.06, 30, "in"],
          [OUT + 0.24, 22, "sway"],
          [HIDE, 22],
          [HIDE + 0.2, 90, "sway"],
        ],
      ),
    },
    // What a reader without sound sees of the noise.
    ring: {
      o: [
        [0, 0],
        [RING, 1, "cut"],
        [CALM - 0.1, 1],
        [CALM, 0, "sway"],
      ],
      s: shake(RING, CALM, { hz: 6, amount: 0.12, around: 1, fade: 0 }),
    },
    "shine-gold": shine(FIRST),
    "shine-rose": shine(SECOND),
    "shine-teal": shine(THIRD),

    // Its toes point where it goes, and later to both sides.
    "foot-left": {
      xy: keyed(footing(foot(-1), drawn), END, 0.16),
      r: splay(-1),
      s: [
        [0, 1],
        [FRONT + 0.1, [-1, 1], "cut"],
      ],
    },
    "foot-right": {
      xy: keyed(footing(foot(1), drawn), END, 0.16),
      r: splay(1),
    },

    "sparks-gold": sparks(FIRST),
    "sparks-rose": sparks(SECOND),
    "sparks-teal": sparks(THIRD),
    "burst-gold": burst(FIRST),
    "burst-rose": burst(SECOND),
    "burst-teal": burst(THIRD),
    rocket,
    flake,

    "crumb-a": bits([
      [LANDS - 0.02, 64, 5, 56, LANDS + 0.42],
      [SLEEP, 106, 7, 98, SLEEP + 0.5],
      [LEAP + 0.01, 106, 13, 92, LEAP + 0.67],
      [OUT, 104, 6, 97, OUT + 0.46],
    ]),
    "crumb-b": bits([
      [LANDS - 0.02, 72, 6, 82, LANDS + 0.46],
      [SLEEP, 110, 5, 103, SLEEP + 0.42],
      [LEAP + 0.02, 110, 18, 98, LEAP + 0.76],
    ]),
    "crumb-c": bits([
      [STOP - 0.06, 118, 4, 126, STOP + 0.34],
      [LEAP + 0.02, 120, 21, 127, LEAP + 0.82],
      [OUT, 108, 4, 102, OUT + 0.4],
    ]),
    "crumb-d": bits([
      [LEAP + 0.01, 103, 9, 86, LEAP + 0.58],
      [DOWN, 105, 5, 97, DOWN + 0.42],
    ]),
    "crumb-e": bits([
      [LEAP, 124, 15, 138, LEAP + 0.72],
      [DOWN, 116, 6, 126, DOWN + 0.46],
    ]),
  },
  stands: { "foot-left": [[0, 0]], "foot-right": [[0, 0]] },
};
