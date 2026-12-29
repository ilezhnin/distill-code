// Two birds carry a cord with lanterns over the water. The small one behind them has a
// lantern that is too heavy for it, and they come back and take it in tow.
import { cards, flap, sequence, valueAt } from "../../moves.mjs";

const END = 15;
const WATER = 31;
/** Px for one unit of the two carriers and of the small one. */
const BIG = 0.8;
const PIP = 0.66;
/** From the middle of the cord to the birds that hold its ends. */
const REACH = 30;
/** How far the last carrier stays ahead of the lantern that it pulls. */
const NEAR = 27;
/** From its raft to the rim of the small lantern. */
const RIM = 10.6;

const COME = 0.35;
const SMALL = 1.85;
const PLOP = 4.6;
const SIT = 5.15;
const NOTICE = 6.05;
const TURN = 6.65;
const BACK = 7.85;
const DROP = 8.05;
const CATCH = 8.7;
const FACE = 9.25;
const TUG = 9.95;
const AWAY = 12;
/** Where the lantern falls. */
const BOAT = 94;
/** The middle of the cord when they tip over the edge, and how far the lantern has come. */
const LAST = BOAT + NEAR + REACH + 34;
const TOWED = BOAT + 34;

const wave = (at, amount, period, phase = 0) =>
  amount * Math.sin((2 * Math.PI * (at + phase)) / period);

/** A curve through the air as keys: from the first point to the last one, bent by the middle one. */
const bend = ([from, by, to], share) =>
  from * (1 - share) ** 2 + 2 * by * share * (1 - share) + to * share ** 2;
const fly = (start, long, value) =>
  Array.from({ length: 11 }, (_, step) => [
    start + (long * step) / 10,
    value(step / 10),
    "linear",
  ]);
/** Steep out of the reeds of the wing, the leader first. */
const rise = (...points) =>
  fly(COME, 1.35, (time) => bend(points, 1 - (1 - time) ** 1.9));
/** At the end steep down behind the edge. The cord turns around its last bird, which stays up the longest. */
const dive = (value) => fly(AWAY, 1.5, (time) => value(time ** 1.7));
const tip = (share) => bend([-2, 14, 66], share);
const lastBird = (share) => 12.8 + 42 * share ** 2.2;

/** The middle of the cord. It waits, comes back and pulls. */
const teamX = sequence(
  [[0, -14]],
  rise(-14, 42, 110),
  [
    [NOTICE - 0.1, 182, "sway"],
    [TURN + 0.25, 185, "sway"],
    [BACK, BOAT + NEAR + REACH, "sway"],
    [TUG - 0.12, BOAT + NEAR + REACH - 1, "sway"],
    [TUG + 0.12, BOAT + NEAR + REACH + 5, "in"],
    [AWAY, LAST, "sway"],
  ],
  dive((share) => bend([LAST, LAST + 20, LAST + 24], share)),
);
const teamY = sequence(
  [[0, 80]],
  rise(80, 15, 12.6),
  [
    [NOTICE - 0.1, 11.6, "sway"],
    [TURN + 0.25, 12.2],
    [BACK, 13.4, "sway"],
    [DROP + 0.2, 14.4, "sway"],
    [CATCH, 13, "sway"],
    [TUG + 0.12, 11.8, "sway"],
    [TUG + 0.4, 13.2, "out"],
    [AWAY, 11.8, "sway"],
  ],
  dive(
    (share) => lastBird(share) + REACH * Math.sin((tip(share) * Math.PI) / 180),
  ),
);
const teamTurn = sequence(
  [[0, -58]],
  rise(-58, -30, -2),
  [
    [NOTICE - 0.7, 2, "sway"],
    [NOTICE, 0, "sway"],
    [TURN + 0.2, 0],
    [TURN + 0.7, -3, "sway"],
    [BACK, 0, "sway"],
    [TUG, 0],
    [TUG + 0.2, 3, "out"],
    [TUG + 0.8, 0, "sway"],
    [AWAY, -2, "sway"],
  ],
  dive(tip),
);

/** The small one sinks a little with every breath it takes. */
const pipX = [
  [0, 44],
  [SMALL, 44],
  [SMALL + 0.7, 55, "sway"],
  [PLOP, BOAT - 5, "sway"],
  [SIT, BOAT + 0.6, "sway"],
];
const pipY = [
  [0, 66],
  [SMALL, 66],
  [SMALL + 0.65, 13, "out"],
  [SMALL + 1.1, 16.4, "sway"],
  [SMALL + 1.45, 13.4, "out"],
  [SMALL + 1.95, 18, "sway"],
  [SMALL + 2.25, 15.4, "out"],
  [PLOP - 0.42, 19, "sway"],
  [PLOP - 0.2, 17.6, "out"],
  [PLOP, 22, "in"],
  [PLOP + 0.16, 17, "out"],
  [SIT, WATER - RIM, "in"],
];

/** The lantern on the water, and who sits on it. */
const boatX = [
  [0, BOAT],
  [TUG, BOAT],
  [TUG + 0.16, BOAT + 5, "out"],
  [TUG + 0.5, BOAT + 6.4, "sway"],
  [AWAY, TOWED, "sway"],
  [AWAY + 1.75, TOWED + 52, "in"],
  [AWAY + 2.2, TOWED + 58, "out"],
];
const boatRise = [
  [0, 0],
  [PLOP, 0],
  [PLOP + 0.14, 4.4, "out"],
  [PLOP + 0.42, -1.6, "sway"],
  [SIT, 0, "sway"],
  [SIT + 0.12, 1.6, "out"],
  [SIT + 0.5, -0.5, "sway"],
  [SIT + 0.9, 0, "sway"],
  [TUG, 0],
  [TUG + 0.14, -1, "out"],
  [TUG + 0.5, 0, "sway"],
];
/** The last one over the edge. */
const sink = [
  [0, 0],
  [AWAY + 1.35, 0],
  [AWAY + 2.15, 32, "in"],
];
const boatY = (at) =>
  WATER + valueAt(boatRise, at) + valueAt(sink, at) + wave(at, 0.45, 2.6, 0.4);
const boatTurn = [
  [0, 0],
  [PLOP, 0],
  [PLOP + 0.12, 9, "out"],
  [PLOP + 0.4, -6, "sway"],
  [SIT, 2, "sway"],
  [SIT + 0.5, 0, "sway"],
  [CATCH, 0],
  [CATCH + 0.1, 3, "out"],
  [CATCH + 0.5, 0, "sway"],
  [TUG, 0],
  [TUG + 0.14, -9, "out"],
  [TUG + 0.5, 2.4, "sway"],
  [TUG + 0.9, 0, "sway"],
  [AWAY + 1.2, 0],
  [AWAY + 1.75, 16, "sway"],
];

/** Both ends of the rope that is let down: the foot of the last carrier, the beak of the small one. */
const hand = (at) => {
  const turn = (valueAt(teamTurn, at) * Math.PI) / 180;
  const [x, y] = [1.4 - REACH, 2.6 + wave(at, 0.6, 1.9, 0.5)];
  return [
    valueAt(teamX, at) + x * Math.cos(turn) - y * Math.sin(turn),
    valueAt(teamY, at) + x * Math.sin(turn) + y * Math.cos(turn),
  ];
};
const beak = (at) => [
  valueAt(boatX, at) + 7.4 * (at > CATCH ? 1 : 0.9),
  boatY(at) - RIM - 6.2,
];
const taut = [
  [0, 0],
  [DROP, 0],
  [DROP + 0.4, 0.86, "out"],
  [CATCH, 1, "sway"],
  [END, 1],
];
const rope = (at) => {
  const [[x0, y0], [x1, y1]] = [hand(at), beak(at)];
  const share = valueAt(taut, at);
  // Until it is caught it hangs and swings.
  const hangs =
    at < CATCH
      ? [x0 + 1.4 * Math.sin((at - DROP) * 6) * (1 - share), y0 + 10 * share]
      : [x1, y1];
  const mix = at < CATCH ? Math.max(0, (at - CATCH + 0.2) / 0.2) : 1;
  const [x, y] = [
    hangs[0] + (x1 - hangs[0]) * mix,
    hangs[1] + (y1 - hangs[1]) * mix,
  ];
  return {
    long: Math.hypot(x - x0, y - y0),
    turn: (((Math.atan2(y - y0, x - x0) * 180) / Math.PI + 360) % 360) - 90,
  };
};

/** Two drawings of one rope: it hangs through, and at the tug it is straight at once. */
const JERK = TUG + 0.12;
/** Each stands still while the other one shows. */
const slack = (at) => Math.min(JERK, Math.max(DROP - 0.1, at));
const pulled = (at) => Math.max(JERK - 0.1, at);
const sag = [
  [0, 0.5],
  [DROP + 0.4, 0.5],
  [CATCH, 1, "sway"],
  [CATCH + 0.3, 1.25, "out"],
  [FACE + 0.3, 1.1, "sway"],
  [TUG - 0.12, 1.2, "sway"],
  [JERK, 0.5, "in"],
];
const strokes = (lag, up, down) => (list) =>
  list.map(([from, to, count]) =>
    flap(from + lag, to + lag, {
      beats: count,
      up: [1, up],
      down: [0.95, -down],
    }),
  );
/** The carriers beat slowly, never together, and glide where they can. At the tug they pull. */
const carrier = (lag) => {
  const [rise, on, turn, wait, pull, away] = strokes(
    lag,
    1,
    0.85,
  )([
    [COME, 2.7, 7],
    [3.75, 5.5, 5],
    [6.3, 7.95, 5],
    [7.95, TUG - 0.05, 6],
    [TUG - 0.05, 12.2, 8],
    [12.2, 13.7, 4],
  ]);
  const glide = (from, to) => [
    [from + lag + 0.32, [1, 0.5], "sway"],
    [to + lag - 0.28, [1, 0.42]],
    [to + lag, [1, 1], "sway"],
  ];
  return sequence(
    [[0, [1, 1]]],
    rise,
    glide(2.7, 3.75),
    on,
    glide(5.5, 6.3),
    turn,
    wait,
    pull,
    away,
  );
};
/** The small one works three times as hard, and gives up. */
const pipBeats = (lag) =>
  sequence(
    [[0, [1, 1]]],
    ...strokes(
      lag,
      1,
      0.9,
    )([
      [SMALL - 0.05, PLOP, 23],
      [PLOP, SIT - 0.02, 4],
    ]),
    [
      [TUG + 0.02 + lag, [1, 0.4]],
      [TUG + 0.14 + lag, [1.05, 1], "out"],
    ],
    ...strokes(lag, 1, 0.5)([[TUG + 0.2, TUG + 0.62, 4]]),
  );
const open = [
  [0, 1],
  [SIT + 0.06, 0, "cut"],
  [TUG + 0.03, 1, "cut"],
  [TUG + 0.66, 0, "cut"],
];
const closed = open.map(([at, value, ease]) => [at, 1 - value, ease]);
const turned = (...times) => {
  const keys = [[0, 1]];
  times.forEach((at, index) => {
    const [from, to] = index % 2 ? [-1, 1] : [1, -1];
    keys.push(
      [at, [from, 1]],
      [at + 0.07, [0.12 * from, 1], "in"],
      [at + 0.14, [to, 1], "out"],
    );
  });
  return keys;
};
const drop = (start, x0, height, x1, long) => {
  const top = WATER - height;
  return {
    x: [
      [0, x0],
      [start, x0],
      [start + long, x1, "linear"],
    ],
    y: [
      [0, 44],
      [start - 0.02, 44],
      [start, 32, "linear"],
      [start + long * 0.45, top, "throw"],
      [start + long, 42, "drop"],
    ],
  };
};
const birdParts = (name, unit) => ({
  [`${name}-wing-far`]: { in: name, pin: [1.6 * unit, -3 * unit] },
  [`${name}-head`]: { in: name, pin: [4 * unit, -2.8 * unit] },
  [`${name}-wing`]: { in: name, pin: [0.4 * unit, -2.6 * unit] },
});

export default {
  scene: "lantern-relay",
  seconds: END,
  prefix: "lantern",
  parts: {
    tide: {},
    team: {},
    "light-a": { in: "team", pin: [-15, 7] },
    "light-b": { in: "team", pin: [0.8, 9] },
    "light-c": { in: "team", pin: [16, 6.8] },
    ann: { in: "team", pin: [REACH, 0] },
    ...birdParts("ann", BIG),
    bea: { in: "team", pin: [-REACH, 0] },
    ...birdParts("bea", BIG),
    "rope-slack": {},
    "rope-taut": {},
    boat: {},
    "boat-glow": { in: "boat", pin: [0, -5] },
    "boat-lit": { in: "boat" },
    ring: { pin: [BOAT, WATER + 1.4] },
    wake: { pin: [0, WATER + 1.6] },
    "drop-a": {},
    "drop-b": {},
    pip: {},
    "pip-legs": { in: "pip", pin: [0, -3.9 * PIP] },
    "pip-body": { in: "pip", pin: [0, -6.6 * PIP] },
    "pip-wing-far": { in: "pip-body", pin: [1.6 * PIP, -3 * PIP] },
    "pip-tail": { in: "pip-body", pin: [-6 * PIP, -0.8 * PIP] },
    "pip-head": { in: "pip-body", pin: [4 * PIP, -2.8 * PIP] },
    "pip-side": { in: "pip-head" },
    "pip-front": { in: "pip-head" },
    "pip-wing": { in: "pip-body", pin: [0.4 * PIP, -2.6 * PIP] },
    "pip-wing-shut": { in: "pip-wing" },
    "pip-wing-open": { in: "pip-wing" },
    load: { in: "pip-head", pin: [6.6 * PIP, 0] },
  },
  poses: {
    tide: {
      y: [
        [0, 12],
        [0.5, 0, "out"],
        [END - 0.95, 0],
        [END - 0.45, 12, "in"],
      ],
    },
    team: { x: teamX, y: teamY, r: teamTurn },
    ann: {
      y: (at) => wave(at, 0.9, 1.7),
      r: (at) => wave(at, 3, 1.7, 0.4),
      s: turned(TURN + 0.3, FACE + 0.12),
    },
    bea: {
      y: (at) => wave(at, 0.9, 1.9, 0.5),
      r: (at) => wave(at, 3, 1.9, 1),
      s: turned(TURN, FACE),
    },
    "ann-wing": { s: carrier(0) },
    "ann-wing-far": { s: carrier(0.04) },
    "bea-wing": { s: carrier(0.17) },
    "bea-wing-far": { s: carrier(0.21) },
    // The last one looks round first, then the one in front.
    "bea-head": {
      s: [
        [0, 1],
        [NOTICE, 1],
        [NOTICE + 0.05, [0.15, 1], "in"],
        [NOTICE + 0.1, [-1, 1], "out"],
        [TURN + 0.07, 1, "cut"],
      ],
      r: [
        [0, 0],
        [NOTICE + 0.1, 0],
        [NOTICE + 0.2, -12, "out"],
        [TURN, -12],
        [TURN + 0.1, 0, "sway"],
        [BACK, 0],
        [BACK + 0.15, 26, "out"],
        [CATCH + 0.2, 26],
        [CATCH + 0.35, 0, "out"],
      ],
    },
    "ann-head": {
      s: [
        [0, 1],
        [NOTICE + 0.3, 1],
        [NOTICE + 0.35, [0.15, 1], "in"],
        [NOTICE + 0.4, [-1, 1], "out"],
        [TURN + 0.37, 1, "cut"],
      ],
      r: [
        [0, 0],
        [NOTICE + 0.4, 0],
        [NOTICE + 0.5, -10, "out"],
        [TURN + 0.3, -10],
        [TURN + 0.4, 0, "sway"],
      ],
    },

    "rope-slack": {
      xy: (at) => hand(slack(at)),
      r: (at) => rope(slack(at)).turn,
      s: (at) => [valueAt(sag, at), Math.max(0.02, rope(slack(at)).long / 10)],
      o: [
        [0, 0],
        [DROP, 0],
        [DROP + 0.06, 1, "sway"],
        [JERK, 0, "cut"],
      ],
    },
    "rope-taut": {
      xy: (at) => hand(pulled(at)),
      r: (at) => rope(pulled(at)).turn,
      s: (at) => [1, rope(pulled(at)).long / 10],
      o: [
        [0, 0],
        [JERK, 1, "cut"],
        [END, 1],
      ],
    },

    boat: {
      x: boatX,
      y: boatY,
      r: boatTurn,
      o: [
        [0, 0],
        [PLOP, 1, "cut"],
      ],
    },
    // The fall nearly puts it out. It recovers behind the wing of the small one.
    "boat-lit": {
      o: [
        [0, 1],
        [PLOP, 1],
        [PLOP + 0.1, 0.42, "out"],
        [PLOP + 0.22, 0.72, "sway"],
        [PLOP + 0.34, 0.38, "sway"],
        [PLOP + 0.46, 0.66, "sway"],
        [SIT + 0.1, 0.5, "sway"],
        [SIT + 0.45, 0.54],
        [SIT + 1.3, 1, "sway"],
      ],
    },
    "boat-glow": {
      o: [
        [0, 1],
        [PLOP, 1],
        [PLOP + 0.1, 0.45, "out"],
        [PLOP + 0.22, 0.75, "sway"],
        [PLOP + 0.34, 0.45, "sway"],
        [SIT + 0.45, 0.6],
        [SIT + 1.3, 1, "sway"],
      ],
    },
    ring: {
      s: [
        [0, [0.2, 0.6]],
        [PLOP, [0.2, 0.6]],
        [PLOP + 1.1, [2.1, 1], "out"],
      ],
      o: [
        [0, 0],
        [PLOP, 0],
        [PLOP + 0.06, 0.95, "out"],
        [PLOP + 0.5, 0.6],
        [PLOP + 1.1, 0, "sway"],
      ],
    },
    wake: {
      x: boatX.map(([at, x, ease]) => [at, x - 8, ease]),
      s: [
        [0, [0.2, 1]],
        [TUG, [0.2, 1]],
        [TUG + 1.2, [1, 1], "sway"],
      ],
      o: [
        [0, 0],
        [TUG, 0],
        [TUG + 0.6, 0.9, "sway"],
        [AWAY + 0.8, 0.9],
        [AWAY + 1.4, 0, "sway"],
      ],
    },
    "drop-a": drop(PLOP + 0.02, BOAT - 5, 13, BOAT - 19, 0.62),
    "drop-b": drop(PLOP + 0.03, BOAT + 5, 16, BOAT + 21, 0.7),

    pip: {
      x: (at) => (at < SIT ? valueAt(pipX, at) : valueAt(boatX, at) + 0.6),
      y: (at) => (at < SIT ? valueAt(pipY, at) : boatY(at) - RIM),
      r: [
        [0, -20],
        [SMALL, -20],
        [SMALL + 0.6, 4, "sway"],
        [SMALL + 1.1, 12, "sway"],
        [SMALL + 1.45, -8, "out"],
        [SMALL + 1.95, 13, "sway"],
        [SMALL + 2.25, -10, "out"],
        [PLOP - 0.42, 14, "sway"],
        [PLOP - 0.2, -10, "out"],
        [PLOP, 24, "in"],
        [PLOP + 0.16, -10, "out"],
        [SIT, 0, "sway"],
        [TUG + 0.02, 0],
        [TUG + 0.18, -22, "out"],
        [TUG + 0.5, 7, "sway"],
        [TUG + 0.9, 0, "sway"],
        [AWAY + 1.2, 0],
        [AWAY + 1.75, 14, "sway"],
      ],
    },
    "pip-legs": {
      s: [
        [0, [1, 0.2]],
        [SIT - 0.14, [1, 0.2]],
        [SIT, 1, "out"],
        [SIT + 0.12, [1, 0.3], "out"],
        [CATCH - 0.62, [1, 0.3]],
        [CATCH - 0.42, 1, "out"],
      ],
    },
    // It drops on its belly, and only gets up when the rope comes.
    "pip-body": {
      y: [
        [0, 0],
        [SIT, 0],
        [SIT + 0.12, 2.5, "out"],
        [CATCH - 0.62, 2.5],
        [CATCH - 0.42, -0.3, "out"],
        [CATCH - 0.2, 0, "sway"],
      ],
      s: sequence(
        [
          [0, 1],
          [SIT, 1],
          [SIT + 0.12, [1.16, 0.76], "out"],
          [SIT + 0.4, [1.08, 0.86], "sway"],
        ],
        // Out of breath.
        [
          [SIT + 0.72, [1.02, 1], "sway"],
          [SIT + 1.02, [1.1, 0.84], "sway"],
          [SIT + 1.34, [1.02, 0.98], "sway"],
          [SIT + 1.68, [1.09, 0.85], "sway"],
          [SIT + 2.06, [1.03, 0.95], "sway"],
          [SIT + 2.45, [1.07, 0.87], "sway"],
        ],
        [
          [CATCH - 0.62, [1.07, 0.87]],
          [CATCH - 0.42, [0.95, 1.08], "out"],
          [CATCH - 0.1, 1, "sway"],
          [TUG + 0.8, 1],
          [TUG + 1.2, [1.07, 1.07], "sway"],
          [END, [1.07, 1.07]],
        ],
      ),
      r: [
        [0, 0],
        [SIT, 0],
        [SIT + 0.14, 8, "out"],
        [CATCH - 0.62, 8],
        [CATCH - 0.42, -12, "out"],
        [CATCH, -6, "sway"],
        [CATCH + 0.1, -16, "out"],
        [CATCH + 0.5, 0, "sway"],
        [TUG + 0.8, 0],
        [TUG + 1.2, -7, "sway"],
      ],
    },
    "pip-head": {
      r: sequence([
        [0, 8],
        [SIT, 8],
        [SIT + 0.16, 34, "out"],
        [NOTICE + 0.4, 30, "sway"],
        [DROP + 0.12, 30],
        [DROP + 0.26, -34, "out"],
        [CATCH - 0.06, -34],
        [CATCH + 0.04, 2, "out"],
        [CATCH + 0.4, 0, "sway"],
        [TUG + 0.02, 0],
        [TUG + 0.16, 20, "out"],
        [TUG + 0.7, 0, "sway"],
        [AWAY - 0.45, 0],
        [AWAY - 0.33, -8, "out"],
        [AWAY + 0.8, -8],
        [AWAY + 0.9, 0, "out"],
      ]),
      y: [
        [0, 0],
        [SIT, 0],
        [SIT + 0.14, 2, "out"],
        [DROP + 0.12, 2],
        [DROP + 0.26, -0.3, "out"],
        [CATCH, 0, "sway"],
      ],
    },
    ...Object.fromEntries(
      Object.entries(
        cards([
          [SIT + 0.75, "front"],
          [DROP + 0.1, "side"],
          [TUG + 1.15, "front"],
          [AWAY - 0.55, "side"],
          [AWAY + 0.85, "front"],
        ]),
      ).map(([name, track]) => [`pip-${name}`, track]),
    ),
    // Down over the paper, as a screen against the draught.
    "pip-wing": {
      r: [
        [0, 0],
        [SIT + 0.1, 0],
        [SIT + 0.45, -44, "out"],
        [CATCH - 0.62, -40, "sway"],
        [CATCH - 0.42, 0, "out"],
      ],
    },
    "pip-wing-open": { o: open, s: pipBeats(0) },
    "pip-wing-shut": { o: closed },
    "pip-wing-far": { o: open, s: pipBeats(0.02) },
    load: {
      o: [
        [0, 1],
        [PLOP, 0, "cut"],
      ],
    },
  },
  loose: {
    "light-a": {
      hz: 1.5,
      damping: 0.2,
      drag: 0.3,
      limit: 26,
      along: 90,
      hangs: true,
    },
    "light-b": {
      hz: 1.4,
      damping: 0.2,
      drag: 0.3,
      limit: 26,
      along: 90,
      hangs: true,
    },
    "light-c": {
      hz: 1.6,
      damping: 0.2,
      drag: 0.3,
      limit: 26,
      along: 90,
      hangs: true,
    },
    load: {
      hz: 1.7,
      damping: 0.22,
      drag: 0.3,
      limit: 34,
      along: 90,
      hangs: true,
    },
    "pip-tail": { hz: 2.8, damping: 0.34, drag: 0.1, limit: 30, along: 180 },
  },
};
