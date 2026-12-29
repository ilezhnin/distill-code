// A bumblebee that is far too heavy for the daisy it likes. The stem has the last word.
import { flap, late, shake, sequence, valueAt } from "../../moves.mjs";

const END = 13;
const FLOOR = 34;
const DAISY = 134;
/** The stem is four pieces, so that it can bend in a curve. */
const PIECE = 4.1;
const SHARES = [0.16, 0.44, 0.74, 1];

const TURN = 2.5;
const LAND = 3.62;
const CREAK = 4.2;
const DOWN = 5.42;
const BUZZ = 6.95;
const OFF = 7.32;
const FREE = 7.46;
const DUST = 8.55;
const SNEEZE = 9.55;
const LEAVE = 10.42;
const SINK = 11.45;

const rad = Math.PI / 180;
const smooth = (at, from, to) => {
  const share = Math.min(1, Math.max(0, (at - from) / (to - from)));
  return share * share * (3 - 2 * share);
};

/** Bent this far, the petals lie on the grass and still show around the bee. */
const SPENT = 113;
const LASH = 95;
/** How far the stem leans over at its end, in degrees. It gives way in three jerks. */
const weight = [
  [0, 0],
  [LAND, 0],
  [LAND + 0.1, 13, "out"],
  [LAND + 0.28, 3, "sway"],
  [LAND + 0.44, 7, "sway"],
  [CREAK, 7],
  [CREAK + 0.2, 27, "sway"],
  [CREAK + 0.44, 29],
  [CREAK + 0.66, 58, "sway"],
  [CREAK + 0.84, 61],
  [DOWN, SPENT, "in"],
  [DOWN + 0.1, SPENT - 9, "throw"],
  [DOWN + 0.2, SPENT, "drop"],
  [BUZZ, SPENT],
  [OFF, SPENT - 2, "sway"],
  [FREE, LASH, "in"],
];
/** Then it lashes back, and swings until it is a stem again. */
const bend = (at) => {
  if (at < FREE)
    return (
      valueAt(weight, at) +
      (at < LAND ? 1.6 * Math.sin(at * 2.4) * smooth(at, 0.7, 1.6) : 0)
    );
  const since = at - FREE;
  return (
    LASH * Math.exp(-2.35 * since) * Math.cos(since * 2 * Math.PI * 2.5) +
    1.2 * Math.sin(at * 2.1) * smooth(since, 1.4, 2.4)
  );
};
/** The end of a whip is later than its start, but only while it lashes. */
const lag = (at, seconds) => bend(at - seconds * smooth(at, FREE, FREE + 0.12));
const lean = (piece) => (at) => SHARES[piece] * lag(at, piece * 0.022);
/** While somebody sits on it the flower looks up. */
const face = (at) => {
  const loose = lag(at, 0.1) * 1.1;
  const pressed = bend(at) * 0.15;
  return pressed + (loose - pressed) * smooth(at, FREE - 0.04, FREE + 0.14);
};
const joint = (piece) =>
  piece ? (at) => lean(piece)(at) - lean(piece - 1)(at) : lean(0);
const bloom = (at) =>
  SHARES.reduce(
    ([x, y], _, piece) => {
      const angle = lean(piece)(at) * rad;
      return [x + PIECE * Math.sin(angle), y - PIECE * Math.cos(angle)];
    },
    [DAISY, FLOOR],
  );

/** Where the bee's middle is while it sits, high enough for the yolk to show below it. */
const SEAT = 7.9;
const seat = (at) => {
  const [x, y] = bloom(at);
  const angle = face(at) * rad;
  return [x + SEAT * Math.sin(angle), y - SEAT * Math.cos(angle)];
};
const [landX, landY] = seat(LAND);
const [offX, offY] = seat(OFF);

const come = {
  // It flies past, because it is not easy to stop so much bee.
  x: [
    [0, 392],
    [0.1, 392],
    [1.46, 205, "linear"],
    [2.2, 107, "throw"],
    [2.42, 102, "out"],
    [TURN + 0.42, 105, "sway"],
    [LAND - 0.12, landX - 1, "sway"],
    [LAND, landX, "linear"],
  ],
  y: [
    [0, 11],
    [0.1, 11],
    [0.52, 15, "sway"],
    [0.96, 11, "sway"],
    [1.4, 15, "sway"],
    [1.86, 11.2, "sway"],
    [2.24, 13.4, "sway"],
    [2.62, 11.4, "sway"],
    [2.98, 12.6, "sway"],
    [LAND - 0.24, 8.2, "sway"],
    [LAND, landY, "drop"],
  ],
};
const go = {
  x: [
    [OFF, offX],
    [OFF + 0.2, offX + 5, "in"],
    [OFF + 0.66, 171, "out"],
    [DUST, 173, "sway"],
    [SNEEZE - 0.34, 172, "sway"],
    [SNEEZE, 175, "windup"],
    [SNEEZE + 0.2, 189, "out"],
    [LEAVE - 0.2, 184, "sway"],
    [LEAVE + 0.1, 181, "sway"],
    [LEAVE + 0.9, 246, "in"],
    [LEAVE + 1.66, 392, "linear"],
  ],
  y: [
    [OFF, offY],
    [OFF + 0.24, offY - 4.4, "in"],
    [OFF + 0.66, 10.8, "out"],
    [OFF + 0.95, 12.6, "sway"],
    [DUST, 11.2, "sway"],
    [DUST + 0.09, 12.6, "out"],
    [DUST + 0.4, 11.2, "sway"],
    [SNEEZE - 0.4, 12, "sway"],
    [SNEEZE, 11, "sway"],
    [SNEEZE + 0.16, 14, "out"],
    [SNEEZE + 0.5, 11.4, "sway"],
    [LEAVE, 12.6, "sway"],
    [LEAVE + 0.4, 15, "sway"],
    [LEAVE + 0.86, 11.2, "sway"],
    [LEAVE + 1.26, 14.4, "sway"],
    [LEAVE + 1.66, 11, "sway"],
  ],
};
const bee = (at) => {
  if (at < LAND) return [valueAt(come.x, at), valueAt(come.y, at)];
  if (at < OFF) return seat(at);
  return [valueAt(go.x, at), valueAt(go.y, at)];
};

/** Clockwise on the bee, which is drawn looking to the right. */
const pitch = sequence([
  [0, 10],
  [1.35, 12],
  [2.2, 4, "sway"],
  [2.42, -16, "out"],
  [TURN + 0.1, -2, "sway"],
  [TURN + 0.36, 13, "out"],
  [TURN + 0.62, 13],
  [LAND - 0.3, -10, "sway"],
  [LAND, -5, "sway"],
]);
const sitting = sequence(
  [
    [LAND, -5],
    [LAND + 0.1, 7, "out"],
    [LAND + 0.3, 0, "sway"],
    [DOWN, 0],
    [DOWN + 0.08, 9, "out"],
    [DOWN + 0.3, 0, "sway"],
    [DOWN + 0.62, 0],
  ],
  // Three long draughts.
  [
    [DOWN + 0.72, 9, "sway"],
    [DOWN + 0.86, 1, "sway"],
    [DOWN + 0.96, 9, "sway"],
    [DOWN + 1.08, 1, "sway"],
    [DOWN + 1.16, 8, "sway"],
    [DOWN + 1.32, 0, "sway"],
    [OFF, -8, "sway"],
  ],
);
const away = sequence(
  [
    [OFF, 20],
    [OFF + 0.26, -26, "sway"],
    [OFF + 0.7, -8, "sway"],
    [OFF + 0.96, 6, "sway"],
    [DUST, 4],
    [DUST + 0.08, 17, "out"],
    [DUST + 0.3, 6, "sway"],
    [SNEEZE - 0.4, 4, "sway"],
    [SNEEZE - 0.02, -24, "windup"],
    [SNEEZE + 0.06, 24, "out"],
    [SNEEZE + 0.3, -6, "sway"],
  ],
  shake(SNEEZE + 0.34, SNEEZE + 0.74, {
    hz: 8,
    amount: 9,
    around: 0,
    fade: 0.5,
  }),
  [
    [LEAVE, 0],
    [LEAVE + 0.3, 14, "sway"],
    [LEAVE + 1.2, 8, "sway"],
  ],
);
const tilt = (at) => {
  if (at < LAND) return valueAt(pitch, at);
  if (at < OFF) return valueAt(sitting, at) + face(at) * 0.8;
  return valueAt(away, at);
};

/** It turns like a card: narrow, and then wide on the other side. */
const TURNS = [
  [0, -1],
  [TURN, 1],
  [OFF + 0.78, -1],
  [LEAVE - 0.1, 1],
];
const look = TURNS.flatMap(([at, way], index) =>
  index
    ? [
        [at, [-way, 1]],
        [at + 0.07, [-way * 0.12, 1.03], "in"],
        [at + 0.084, [way * 0.12, 1.03], "cut"],
        [at + 0.16, [way, 1], "out"],
      ]
    : [[0, [way, 1]]],
);

const BEAT = { up: [1, 1], down: [1, -0.55] };
/** Nobody sees an ease at eight beats a second, but it would triple the css. */
const beats = (start, end, count) =>
  flap(start, end, { beats: count, ...BEAT }).map(([at, size]) => [
    at,
    size,
    "linear",
  ]);
const wings = sequence(
  beats(0, LAND + 0.02, 29),
  [
    [LAND + 0.14, [0.9, 0.34], "out"],
    [BUZZ, [0.9, 0.34]],
    [BUZZ + 0.06, [1, 1], "out"],
  ],
  beats(BUZZ + 0.06, LEAVE + 1.66, 39),
);
const fold = [
  [0, 0],
  [LAND, 0],
  [LAND + 0.16, -34, "out"],
  [DOWN, -34],
  [BUZZ, -34],
  [BUZZ + 0.08, 0, "out"],
];

/** Pollen: thrown quickly, and then it takes its time. */
const pollen = (index, x, height, fall) => {
  const start = FREE + 0.07 + index * 0.017;
  const [fromX, fromY] = bloom(start);
  const top = start + 0.3 + (index % 3) * 0.05;
  return {
    x: [
      [0, fromX],
      [start, fromX],
      [top, x, "out"],
      [top + fall * 0.5, x + (index % 2 ? 5 : -5), "sway"],
      [top + fall, x + (index % 2 ? -2 : 3), "sway"],
    ],
    y: [
      [0, 46],
      [start - 0.03, 46],
      [start, fromY - 2, "cut"],
      [top, height, "out"],
      [top + fall, 40, "in"],
    ],
    o: [
      [0, 0],
      [start, 1, "cut"],
    ],
  };
};
const sneezed = (index, x, y) => {
  const start = SNEEZE + 0.03;
  return {
    x: [
      [0, 168],
      [start, 168],
      [start + 0.26, x, "out"],
      [start + 1.3, x - 5, "sway"],
    ],
    y: [
      [0, 46],
      [start - 0.02, 46],
      [start, 11, "cut"],
      [start + 0.26, y, "out"],
      [start + 1.2 + index * 0.1, 40, "in"],
    ],
    o: [
      [0, 0],
      [start, 1, "cut"],
    ],
  };
};

/** The neighbours feel it, the nearest first. */
const neighbour = (push, start) => ({
  r: sequence(
    [
      [0, 0],
      [0.7, 0],
      [1.6, push * 0.14, "sway"],
      [2.7, -push * 0.1, "sway"],
      [start, 0, "sway"],
    ],
    [
      [start + 0.1, push, "out"],
      [start + 0.36, -push * 0.55, "sway"],
      [start + 0.64, push * 0.32, "sway"],
      [start + 0.94, -push * 0.16, "sway"],
      [start + 1.26, 0, "sway"],
    ],
  ),
});
const nod = (track, share, seconds) => ({
  r: late(
    track.r.map(([at, r, ease]) => [at, r * share, ease]),
    seconds,
  ),
});
const poppy = neighbour(-30, FREE + 0.18);
const small = neighbour(-13, FREE + 0.3);
const far = neighbour(12, FREE + 0.42);

export default {
  scene: "bee-visit",
  seconds: END,
  prefix: "solstice",
  floor: FLOOR,
  parts: {
    set: {},
    "stem-a": { in: "set", pin: [DAISY, FLOOR] },
    "stem-b": { in: "stem-a", pin: [0, -PIECE] },
    "stem-c": { in: "stem-b", pin: [0, -PIECE] },
    "stem-d": { in: "stem-c", pin: [0, -PIECE] },
    bloom: { in: "stem-d", pin: [0, -PIECE] },
    poppy: { in: "set", pin: [110, FLOOR + 1] },
    "poppy-head": { in: "poppy", pin: [0, -14] },
    small: { in: "set", pin: [92, FLOOR + 1] },
    "small-head": { in: "small", pin: [0, -10] },
    far: { in: "set", pin: [182, FLOOR + 1] },
    "far-head": { in: "far", pin: [0, -11.4] },
    bee: {},
    body: { in: "bee" },
    "far-wing": { in: "body", pin: [2.6, -3.6] },
    legs: { in: "body", pin: [0.6, 3] },
    feelers: { in: "body", pin: [7.4, -1.2] },
    "near-wing": { in: "body", pin: [1.4, -3.4] },
    dusting: { in: "body" },
    "grain-a": {},
    "grain-b": {},
    "grain-c": {},
    "grain-d": {},
    "grain-e": {},
    "grain-f": {},
    "grain-g": {},
    "grain-h": {},
    "speck-a": {},
    "speck-b": {},
    "speck-c": {},
  },
  poses: {
    set: {
      y: [
        [0, 30],
        [0.62, -0.8, "out"],
        [0.86, 0, "sway"],
        [SINK, 0],
        [SINK + 0.14, -0.8, "sway"],
        [SINK + 0.9, 30, "in"],
      ],
    },
    "stem-a": { r: joint(0) },
    "stem-b": { r: joint(1) },
    "stem-c": { r: joint(2) },
    "stem-d": { r: joint(3) },
    bloom: { r: (at) => face(at) - lean(3)(at) },
    poppy,
    "poppy-head": nod(poppy, 0.7, 0.07),
    small,
    "small-head": nod(small, 0.8, 0.07),
    far,
    "far-head": nod(far, 0.8, 0.07),

    bee: { xy: bee, s: look },
    body: {
      r: tilt,
      s: [
        [0, 1],
        [LAND, 1],
        [LAND + 0.07, [1.08, 0.88], "out"],
        [LAND + 0.26, [0.97, 1.04], "sway"],
        [LAND + 0.44, 1, "sway"],
        [DOWN, 1],
        [DOWN + 0.07, [1.14, 0.8], "out"],
        [DOWN + 0.26, [0.96, 1.05], "sway"],
        [DOWN + 0.46, 1, "sway"],
        [OFF - 0.1, [1.06, 0.92], "sway"],
        [OFF + 0.08, [0.94, 1.08], "out"],
        [OFF + 0.4, 1, "sway"],
        [SNEEZE - 0.4, 1],
        [SNEEZE - 0.02, [0.92, 1.1], "windup"],
        [SNEEZE + 0.05, [1.16, 0.86], "out"],
        [SNEEZE + 0.3, 1, "sway"],
      ],
    },
    "near-wing": { s: wings, r: fold },
    "far-wing": { s: late(wings, 0.02), r: fold },
    dusting: {
      o: [
        [0, 0],
        [DUST, 0],
        [DUST + 0.08, 1, "out"],
        [SNEEZE, 1],
        [SNEEZE + 0.12, 0.35, "out"],
        [SNEEZE + 0.34, 0.35],
        [SNEEZE + 0.7, 0, "sway"],
      ],
    },

    "grain-a": pollen(0, 98, 8, 1.5),
    "grain-b": pollen(1, 114, 4, 1.9),
    "grain-c": pollen(2, 84, 13, 1.3),
    "grain-d": pollen(3, 126, 7, 1.7),
    "grain-e": pollen(4, 142, 4.6, 2),
    "grain-f": pollen(5, 156, 9, 1.6),
    "grain-g": pollen(6, 170, 3.4, 1.2),
    "grain-h": pollen(7, 106, 15, 1.4),
    "speck-a": sneezed(0, 146, 9),
    "speck-b": sneezed(1, 152, 15),
    "speck-c": sneezed(2, 157, 6.4),
  },
  loose: {
    feelers: { hz: 3.4, damping: 0.3, drag: 0.2, limit: 34, along: -40 },
    legs: {
      hz: 2.6,
      damping: 0.34,
      drag: 0.2,
      limit: 40,
      along: 90,
      hangs: true,
    },
  },
};
