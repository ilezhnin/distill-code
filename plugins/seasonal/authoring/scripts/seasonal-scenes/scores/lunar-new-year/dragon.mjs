// A dance dragon chases its pearl, snaps and misses, bites its own tail, and the pearl
// comes back by itself and sits down on its nose.
import { fitKeys } from "../../keys.mjs";
import { arc, blink, shake, sequence, valueAt } from "../../moves.mjs";

const SECONDS = 14;
const BALL = 4.2;
/** The middle of the pearl when it lies on the clouds of the wing. */
const FLOOR = 27.6;

/** The one way of the whole dragon: out of the crowd behind the wing, along in waves,
 * round at the end, back over its own body and down again where it came from. */
const POINTS = [
  [50, 300],
  [50, 240],
  [50, 180],
  [50, 120],
  [51, 72],
  [54, 42],
  [62, 25],
  [75, 18.6],
  [89, 18.4],
  [103, 22.6],
  [117, 25.2],
  [132, 25.6],
  [147, 25.8],
  [161, 25.8],
  [174, 25],
  [183, 21.4],
  [185.5, 16.6],
  [180, 13],
  [170, 12],
  [160, 12.4],
  [150, 14.2],
  [138, 18],
  [124, 21.4],
  [108, 21.8],
  [92, 22.6],
  [77, 30],
  [66, 47],
  [58, 76],
  [54, 120],
  [52, 180],
  [52, 240],
  [52, 300],
  [52, 360],
  [52, 420],
];
const way = [];
for (let index = 0; index < POINTS.length - 1; index++) {
  const [a, b, c, d] = [-1, 0, 1, 2].map(
    (off) => POINTS[Math.min(POINTS.length - 1, Math.max(0, index + off))],
  );
  for (let step = 0; step < 24; step++) {
    const t = step / 24;
    const point = [0, 1].map(
      (axis) =>
        0.5 *
        (2 * b[axis] +
          (c[axis] - a[axis]) * t +
          (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t ** 2 +
          (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t ** 3),
    );
    const before = way.at(-1);
    way.push({
      point,
      far: before
        ? before.far +
          Math.hypot(point[0] - before.point[0], point[1] - before.point[1])
        : 0,
    });
  }
}
/** The place on the way, `far` px from its start. */
const at = (far) => {
  let [low, high] = [0, way.length - 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (way[middle].far < far) low = middle;
    else high = middle;
  }
  const [a, b] = [way[low], way[high]];
  const share = Math.min(1, Math.max(0, (far - a.far) / (b.far - a.far)));
  return a.point.map((value, axis) => value + (b.point[axis] - value) * share);
};
/** How far along the way the point with this number is. */
const mark = (index) => way[index * 24].far;

// The body: how far behind the neck each segment is, and how big.
export const SIZES = Array.from(
  { length: 11 },
  (_, index) => 4.8 - index * 0.16,
);
/** The head is drawn larger and shown at this size. */
export const HEAD = 0.85;
const BEHIND = SIZES.reduce((all, size, index) => {
  all.push(index ? all.at(-1) + (SIZES[index - 1] + size) * 0.84 : 5.4);
  return all;
}, []);
const TAIL = BEHIND.at(-1) + 4;

// The beats.
const RISE = 1,
  SEE = 2.05,
  RUN = 2.4,
  STOP = 3.75,
  SNAP = 4.5,
  BONK = 5,
  TURN = 5.5,
  BACK = 6.3,
  BITE = 7.1;
const OUCH = 7.65,
  FREE = 8.05,
  NOSE = 10,
  JOY = 10.5,
  GO = 11,
  GONE = 13.3;

const [HIDE, UP, LUNGE] = [mark(4), mark(7) + 2, mark(12) + 8];
/** Where its nose is over its own tail, when it has come round. */
const RING = mark(20) - 3;
const HOME = mark(28) + 34;
/** How far along the way the neck is. The whole body follows from this. */
const far = [
  [0, HIDE],
  [RISE, HIDE],
  [RISE + 0.7, UP, "out"],
  [RUN - 0.15, UP],
  [RUN, UP - 3],
  [STOP, LUNGE],
  [STOP + 0.25, LUNGE],
  [SNAP - 0.12, LUNGE - 8],
  [SNAP, LUNGE - 8],
  [SNAP + 0.11, LUNGE + 4, "in"],
  [BONK + 0.1, LUNGE + 4],
  [BONK + 0.45, LUNGE + 12],
  [BACK, LUNGE + 12],
  [BACK + 0.2, LUNGE + 8],
  [BITE, RING, "in"],
  [FREE, RING],
  [FREE + 0.13, RING - 11, "out"],
  [FREE + 0.45, RING - 8],
  [GO, RING - 8],
  [GO + 0.3, RING - 12],
  [GONE, HOME],
];
/** Px the neck stretches ahead of the body. */
const stretch = [
  [0, 0],
  [SNAP, 0],
  [SNAP + 0.1, 11, "in"],
  [BONK + 0.1, 11],
  [BONK + 0.45, 0],
];
/** Px the neck hangs lower after that, when it is sorry. */
const bow = [
  [0, 0],
  [FREE, 0],
  [FREE + 0.12, 4, "out"],
  [FREE + 0.95, 8.4],
  [GO + 0.3, 8.4],
  [GO + 1.1, 0],
];
/** It breathes, except in the moment after the bite. */
const alive = [
  [0, 1],
  [BITE - 0.05, 1],
  [BITE + 0.02, 0],
  [OUCH, 0],
  [FREE + 0.3, 1],
];
const hump = (share) =>
  share <= 0 || share >= 1 ? 0 : Math.sin(Math.PI * share) ** 2;
/** What gives way under a bounce, and comes to rest. */
const give = (since) =>
  since <= 0
    ? 0
    : 1.7 * Math.exp(-6 * since) * Math.sin(since * 2 * Math.PI * 2.4);
const FIRST = 3,
  SECOND = 8;
const HITS = [
  [BONK, 0, 3.6],
  [BONK + 0.36, BEHIND[FIRST], 3.4],
  [BONK + 0.74, BEHIND[SECOND], 3],
];

/** Nobody sees what is this deep under the edge, so there it rests. */
const DEEP = 58;
const body = (behind) => (time) => {
  const [x, y] = at(valueAt(far, time) - behind);
  if (y > DEEP) return [time < STOP ? 52 : 56, DEEP];
  const bob =
    0.9 *
    Math.sin(time * 2 * Math.PI * 0.72 - behind * 0.07) *
    valueAt(alive, time);
  const dip = HITS.reduce(
    (sum, [when, where, deep]) =>
      sum + deep * give(time - when) * Math.exp(-(((behind - where) / 9) ** 2)),
    0,
  );
  // The bite runs from the tail up to the head, and only then it hurts. There is no room
  // above the head: it jerks back instead.
  const pain =
    -4.4 *
    Math.min(1, behind / 34) *
    hump((time - OUCH - (TAIL - behind) * 0.0042) / 0.3);
  // The head keeps still for the pearl.
  const joy =
    -3.2 *
    Math.min(1, 0.06 + behind / 26) *
    hump((time - JOY - behind * 0.0055) / 0.38);
  const longer = valueAt(stretch, time) * Math.max(0, 1 - behind / 64);
  const lower = valueAt(bow, time) * Math.max(0, 1 - behind / 26);
  return [x + longer, y + lower + bob + dip + pain + joy];
};
const head = body(0);
/** Degrees the way points to, without a jump where it comes round. */
const slopes = way
  .map((_, index) => {
    const [[x0, y0], [x1, y1]] = [
      way[Math.max(0, index - 6)].point,
      way[Math.min(way.length - 1, index + 6)].point,
    ];
    return (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
  })
  .reduce((all, degrees) => {
    all.push(
      all.length
        ? degrees + Math.round((all.at(-1) - degrees) / 360) * 360
        : degrees,
    );
    return all;
  }, []);
const slope = (time, behind = 0) => {
  const place = Math.min(
    HOME,
    Math.max(HIDE - 20, valueAt(far, time) - behind),
  );
  const index = way.findIndex(({ far: gone }) => gone >= place);
  const share =
    (place - way[index - 1].far) / (way[index].far - way[index - 1].far);
  return slopes[index - 1] + (slopes[index] - slopes[index - 1]) * share;
};

/** How much the head follows the slope of the way: looking right, then left. */
const right = [
  [0, 0.5],
  [STOP, 0.5],
  [STOP + 0.3, 0],
];
const left = [
  [0, 0],
  [GO, 0],
  [GO + 0.7, 0.75],
];
const nod = sequence(
  [
    [0, -20],
    [RISE + 0.2, -20],
    [RISE + 0.7, 0, "out"],
    [SEE, 0],
    [SEE + 0.12, 10, "out"],
    [RUN - 0.15, 10],
    [RUN, -6],
    [RUN + 0.4, 0],
  ],
  [
    [STOP, 0],
    [STOP + 0.2, 6],
    [SNAP - 0.12, -15],
    [SNAP, -15],
    [SNAP + 0.11, 5, "in"],
    [BONK, 5],
    [BONK + 0.07, 13, "out"],
    [BONK + 0.32, 0],
  ],
  [
    [TURN, 0],
    [TURN + 0.16, -10, "out"],
    [BACK, -10],
    [BACK + 0.2, 13],
    [BITE, -30, "in"],
    [FREE, -30],
    [FREE + 0.14, 12, "out"],
  ],
  shake(FREE + 0.35, FREE + 1.05, {
    hz: 3.4,
    amount: 11,
    around: 3,
    fade: 0.8,
  }),
  [
    [NOSE, 3],
    [NOSE + 0.08, -10, "out"],
    [NOSE + 0.28, 5],
    [NOSE + 0.5, 0],
    [JOY, 0],
    [JOY + 0.2, -5],
    [JOY + 0.45, 0],
    [GO, 0],
  ],
);
const turned = (time) => {
  return (
    valueAt(nod, time) +
    valueAt(right, time) * slope(time) +
    valueAt(left, time) * (slope(time) + 180)
  );
};

/** The pearl on the nose of a head that looks to the left. */
const onNose = (time) => {
  const [x, y] = head(time);
  const angle = (turned(time) * Math.PI) / 180;
  const [dx, dy] = [-17.4 * HEAD, -6.4 * HEAD - BALL];
  return [
    x + dx * Math.cos(angle) - dy * Math.sin(angle),
    y + dx * Math.sin(angle) + dy * Math.cos(angle),
  ];
};
/** It lands on the back of this segment. */
const onBack = (index, time) => {
  const [x, y] = body(BEHIND[index])(time);
  return [x, y - SIZES[index] - BALL + 0.6];
};
const crown = head(BONK);
const jumps = [
  [0.25, 60, 46],
  [0.95, 92, FLOOR, 18],
  [1.38, 109, FLOOR, 8],
  [1.66, 117, FLOOR, 3],
  // It has seen the dragon.
  [2.3, 117, FLOOR],
  [2.76, 142, FLOOR, 13],
  [3.2, 166, FLOOR, 12],
  [3.58, 187, FLOOR, 9],
  [3.84, 196, FLOOR, 3.4],
  // One more hop on the spot, to tease.
  [4.02, 196, FLOOR],
  [4.32, 196, FLOOR, 5],
  // Up at the last moment, and away over the back of the dragon.
  [SNAP - 0.06, 196, FLOOR],
  [BONK, crown[0] + 3, crown[1] - 11.6, 3],
  [BONK + 0.36, ...onBack(FIRST, BONK + 0.36), 2.4],
  [BONK + 0.74, ...onBack(SECOND, BONK + 0.74), 3.6],
  [BONK + 1.12, 70, FLOOR, 5],
  [BONK + 1.36, 62, FLOOR, 2.6],
  // And back, when it is sorry.
  [8.75, 62, FLOOR],
  [9.15, 84, FLOOR, 11],
  [9.5, 104, FLOOR, 9],
  [NOSE, ...onNose(NOSE), 1.6],
];
const flights = jumps.slice(1).map(([end, x, y, height], index) =>
  height
    ? arc(jumps[index].slice(0, 3), [end, x, y], height)
    : {
        x: [jumps[index].slice(0, 2), [end, x]],
        y: [
          [jumps[index][0], jumps[index][2]],
          [end, y],
        ],
      },
);
const pearl = {
  x: sequence([[0, 60]], ...flights.map(({ x }) => x)),
  y: sequence([[0, 46]], ...flights.map(({ y }) => y)),
};
/** It is squashed where it lands, and stretched where it takes off. */
const contacts = [
  0.95,
  1.38,
  1.66,
  2.76,
  3.2,
  3.58,
  3.84,
  4.32,
  BONK,
  BONK + 0.36,
  BONK + 0.74,
  BONK + 1.12,
  BONK + 1.36,
  9.15,
  9.5,
  NOSE,
];
const squash = contacts.flatMap((when, index) => {
  const next = contacts[index + 1] ?? SECONDS;
  return next - when < 0.4
    ? [
        [when - 0.06, [0.95, 1.06]],
        [when + 0.03, [1.16, 0.84], "out"],
        [when + 0.13, [0.96, 1.05]],
      ]
    : [
        [when - 0.06, [0.95, 1.06]],
        [when + 0.03, [1.16, 0.84], "out"],
        [when + 0.15, [0.95, 1.05]],
        [when + 0.3, [1, 1]],
      ];
});
const crouches = [
  [2.12, [1, 1]],
  [2.24, [1.14, 0.86]],
  [2.32, [0.92, 1.1], "in"],
  [SNAP - 0.2, [1, 1]],
  [SNAP - 0.1, [1.18, 0.82]],
  [SNAP - 0.03, [0.88, 1.14], "in"],
  [8.6, [1, 1]],
  [8.72, [1.14, 0.86]],
  [8.79, [0.93, 1.08], "in"],
];
const inOrder = (keys) =>
  keys
    .toSorted(([a], [b]) => a - b)
    .filter(([when], index, all) => !index || when - all[index - 1][0] > 0.02);

/** The eye does not see a third of a px in a segment that runs with ten others, and
 * it saves two thirds of the keys. */
const keys = (track, slack) =>
  fitKeys(
    Array.from({ length: SECONDS * 60 + 1 }, (_, step) => [
      step / 60,
      track(step / 60),
    ]),
    slack,
  );
const segments = Object.fromEntries(
  SIZES.map((_, index) => [
    `segment-${index}`,
    { xy: keys(body(BEHIND[index]), 0.32) },
  ]),
);
const mirror = [
  [0, [1, 1]],
  [TURN, [1, 1]],
  [TURN + 0.05, [0.2, 1], "in"],
  [TURN + 0.051, [-0.2, 1], "cut"],
  [TURN + 0.1, [-1, 1], "out"],
];
const wide = [1.3, 1.3];

const onHead = (x, y) => [x * HEAD, y * HEAD];

export default {
  scene: "dragon",
  seconds: SECONDS,
  prefix: "lunar",
  parts: {
    tail: {},
    ...Object.fromEntries(
      Object.keys(segments)
        .toReversed()
        .map((name) => [name, {}]),
    ),
    head: {},
    face: { in: "head" },
    mane: { in: "face", pin: onHead(0.4, -2.4) },
    jaw: { in: "face", pin: onHead(5.4, 1.4) },
    eye: { in: "face", pin: onHead(8.6, -5.2) },
    pupil: { in: "eye", pin: onHead(0.5, 0) },
    whisker: { in: "face", pin: onHead(17.4, -1.6) },
    pearl: {},
    ball: { in: "pearl", pin: [0, BALL] },
    wisp: { in: "pearl", pin: [0, -3] },
  },
  poses: {
    ...segments,
    tail: {
      xy: keys(body(TAIL), 0.3),
      r: keys(
        (time) =>
          slope(time, TAIL) +
          24 *
            Math.sin((time - JOY) * 2 * Math.PI * 2.2) *
            hump((time - JOY - 0.3) / 1.5) +
          26 * hump((time - OUCH) / 0.4),
        1.6,
      ),
    },
    head: { xy: keys(head, 0.22), r: keys(turned, 0.9) },
    face: { s: mirror },
    jaw: {
      r: [
        [0, 0],
        [SEE, 0],
        [SEE + 0.15, 9, "out"],
        [RUN, 9],
        [RUN + 0.3, 20],
        [STOP, 14],
        [STOP + 0.3, 8],
        [SNAP - 0.12, 36],
        [SNAP + 0.05, 36],
        [SNAP + 0.12, 0, "in"],
        [SNAP + 0.18, 7, "out"],
        [SNAP + 0.26, 0],
        [BACK, 0],
        [BACK + 0.35, 36],
        [BITE - 0.05, 36],
        [BITE + 0.02, 15, "in"],
        [FREE, 15],
        [FREE + 0.1, 40, "out"],
        [FREE + 0.7, 14],
        [FREE + 1.1, 0],
        [NOSE + 0.35, 0],
        [NOSE + 0.6, 13],
        [GO, 13],
        [GO + 0.4, 6],
      ],
    },
    eye: {
      s: [
        [0, [1, 1]],
        ...blink(SEE - 0.25),
        [SNAP - 0.4, [1, 1]],
        [SNAP - 0.2, [1.05, 0.6]],
        [SNAP + 0.1, [1.05, 0.6]],
        [SNAP + 0.2, [1.18, 1.18], "out"],
        ...blink(BONK),
        ...blink(TURN + 0.3),
        [BITE + 0.1, [1, 1]],
        [BITE + 0.2, [1.08, 0.5]],
        [OUCH + 0.12, [1.08, 0.5]],
        [OUCH + 0.3, wide, "out"],
        [FREE + 0.9, wide],
        [FREE + 1.1, [1, 1]],
        ...blink(FREE + 1.25),
        ...blink(FREE + 1.55),
        [NOSE, [1, 1]],
        [NOSE + 0.1, [1.2, 1.2], "out"],
        [JOY, [1.2, 1.2]],
        [JOY + 0.2, [1.1, 0.42]],
        [SECONDS, [1.1, 0.42]],
      ],
    },
    pupil: {
      xy: [
        [0, [0, 0]],
        [SNAP + 0.12, [0, 0]],
        [SNAP + 0.25, [0, -0.9], "out"],
        [BONK + 0.2, [0, -0.9]],
        [BONK + 0.4, [-0.9, -0.2]],
        [TURN, [-0.9, -0.2]],
        [TURN + 0.1, [0.3, 0.3]],
        [OUCH + 0.1, [0.3, 0.3]],
        [OUCH + 0.25, [-0.2, 0]],
        [9.2, [-0.2, 0]],
        [9.35, [0.5, 0.5]],
        [NOSE - 0.1, [0.6, 0]],
        [NOSE + 0.1, [0.8, -0.5], "out"],
        [SECONDS, [0.8, -0.5]],
      ],
    },
    // On the nose its flame leans back.
    wisp: {
      r: [
        [0, 0],
        [NOSE, 0],
        [NOSE + 0.4, 18],
        [SECONDS, 18],
      ],
    },
    pearl: {
      xy: keys(
        (time) =>
          time < NOSE
            ? [valueAt(pearl.x, time), valueAt(pearl.y, time)]
            : onNose(time),
        0.2,
      ),
    },
    ball: {
      s: inOrder([[0, [1, 1]], ...squash, ...crouches, [SECONDS, [1, 1]]]),
    },
  },
  loose: {
    mane: { hz: 2.2, damping: 0.3, drag: 0.16, limit: 34, along: 180 },
    whisker: { hz: 1.7, damping: 0.26, drag: 0.24, limit: 46, along: 140 },
    wisp: {
      hz: 2.4,
      damping: 0.4,
      drag: 0.4,
      limit: 62,
      along: -90,
      hangs: true,
    },
  },
};
