// A bird lights the lanterns on the water. A draught takes its flame before the last one,
// and the neighbour lends its own.
import { arc, cards, flap, sequence, valueAt } from "../../moves.mjs";

const END = 15;
/** Where the rafts lie on the water. */
const WATER = 31;
/** Px for one unit of the bird, as in its drawing. */
const UNIT = 0.8;
const [A, B, C] = [80, 114, 152];
/** From the raft to the rim of the paper. */
const RIM = 13.4;

const COME = 0.7;
const DIP_A = 2.05;
const DIP_B = 3.45;
const GUST = 4.55;
const LAND = 5.85;
const LOOK = 7;
const NOTICE = 8;
const BUMP = 8.8;
const LEND = 9.35;
const CATCH = 9.75;
const JOY = 10.3;

/** Off to the reeds of the composer's left wing, and behind them down behind the edge. */
const REEDS = 27;
const leave = (start, from) => {
  const there = start + 0.6 + (from - 12 - REEDS) / 78;
  return {
    there,
    x: [
      [start, from],
      [start + 0.6, from - 12, "in"],
      [there, REEDS, "linear"],
      [there + 0.5, REEDS - 7, "out"],
    ],
    sink: [
      [0, 0],
      [there - 0.2, 0],
      [there + 0.42, 30, "in"],
    ],
    lean: [
      [start, 0],
      [start + 0.4, 4, "sway"],
      [start + 0.95, -1.5, "sway"],
      [start + 1.4, 0, "sway"],
    ],
  };
};
/** One after the other, and the bird on the last one. */
const off = {
  a: leave(10.95, C - 40),
  b: leave(11.27, C - 18.4),
  c: leave(11.6, C + 1.6),
};

/** Water never holds still: two slow waves on top of a track. */
const bob = (track, amount, period, phase) => (at) =>
  valueAt(track, at) +
  amount *
    (0.7 * Math.sin((2 * Math.PI * (at + phase)) / period) +
      0.3 * Math.sin((2 * Math.PI * (at + phase * 2)) / (period * 0.43)));

/** Out of the water with the scenery, then it gives under a touch at each time. */
const raft = (start, ...touches) =>
  sequence(
    [
      [0, WATER + 26],
      [start, WATER + 26],
      [start + 0.6, WATER, "out"],
    ],
    ...touches.map((at) => [
      [at, WATER],
      [at + 0.1, WATER + 1.3, "out"],
      [at + 0.45, WATER - 0.6, "sway"],
      [at + 0.85, WATER, "sway"],
    ]),
  );
/** Paper that catches light swells a little. */
const catches = (at) => [
  [at, 1],
  [at + 0.12, [1.07, 1.06], "out"],
  [at + 0.5, 1, "sway"],
];
/** The draught pushes, and two weaker swings follow. */
const pushed = (at, much) => [
  [at, 0],
  [at + 0.22, -much, "out"],
  [at + 0.62, much * 0.5, "sway"],
  [at + 1, -much * 0.22, "sway"],
  [at + 1.35, 0, "sway"],
];
/** Lit at a time. The draught nearly takes it, too. */
const burns = (at, gust) =>
  sequence(
    [
      [0, 0],
      [at, 0],
      [at + 0.1, 0.75, "out"],
      [at + 0.2, 0.55, "sway"],
      [at + 0.45, 1, "sway"],
    ],
    gust
      ? [
          [gust, 1],
          [gust + 0.12, 0.35, "out"],
          [gust + 0.26, 0.6, "sway"],
          [gust + 0.4, 0.28, "sway"],
          [gust + 0.95, 1, "sway"],
        ]
      : [[END, 1]],
  );
const halo = (at, gust) =>
  sequence(
    [
      [0, 0.3],
      [at, 0.3],
      [at + 0.3, 1.18, "out"],
      [at + 0.8, 1, "sway"],
    ],
    gust
      ? [
          [gust, 1],
          [gust + 0.14, 0.7, "out"],
          [gust + 1, 1, "sway"],
        ]
      : [[END, 1]],
  );

/** The way of the bird, its feet, until it sits on the last lantern. */
const x = [
  [0, 44],
  [COME, 44],
  [COME + 0.55, 58, "sway"],
  [DIP_A - 0.35, A - 9, "sway"],
  [DIP_A, A - 8.6],
  [DIP_A + 0.35, A - 6, "sway"],
  [DIP_A + 0.5, A - 6],
  [DIP_B - 0.35, B - 9, "sway"],
  [DIP_B, B - 8.6],
  [DIP_B + 0.35, B - 5, "sway"],
  [GUST - 0.02, B + 19, "sway"],
  [GUST + 0.3, B + 5, "out"],
  [GUST + 0.62, B + 9, "sway"],
  [LAND - 0.1, C + 3.6, "sway"],
  [LAND, C + 4, "out"],
];
const y = [
  [0, 62],
  [COME, 62],
  [COME + 0.55, 18, "out"],
  [DIP_A - 0.35, 16.4, "sway"],
  [DIP_A - 0.14, 15.4, "sway"],
  [DIP_A, 20.4, "in"],
  [DIP_A + 0.35, 15.4, "out"],
  [DIP_A + 0.75, 14.4, "sway"],
  [DIP_B - 0.35, 16.4, "sway"],
  [DIP_B - 0.14, 15.4, "sway"],
  [DIP_B, 20.4, "in"],
  [DIP_B + 0.35, 15.4, "out"],
  [GUST - 0.02, 15, "sway"],
  [GUST + 0.16, 15.6, "out"],
  [GUST + 0.62, 20.4, "sway"],
  [LAND - 0.4, 14.4, "sway"],
  [LAND, WATER - RIM, "in"],
];

/** It startles when the light comes, and dances afterwards. */
const jump = arc([CATCH + 0.06, 0, 0], [CATCH + 0.56, 0, 0], 3).y;
const hop1 = arc([JOY + 0.12, 0, 0], [JOY + 0.36, 0, 0], 2.6).y;
const hop2 = arc([JOY + 0.46, 0, 0], [JOY + 0.68, 0, 0], 1.8).y;
const up = sequence([[0, 0]], jump, hop1, hop2, [[END, 0]]);

const rock = {
  a: raft(0.05, DIP_A),
  b: raft(0.2, DIP_B, BUMP),
  c: raft(0.36, LAND + 0.02, CATCH + 0.56),
};
const afloat = (name, ...wave) => {
  const height = bob(rock[name], ...wave);
  return (at) => height(at) + valueAt(off[name].sink, at);
};
const sea = {
  a: afloat("a", 0.45, 2.7, 0.2),
  b: afloat("b", 0.4, 2.4, 1.1),
  c: afloat("c", 0.45, 2.9, 2),
};
/** The neighbour comes over, bumps into it and stays beside it. */
const comes = sequence(
  [
    [0, B],
    [NOTICE, B],
    [NOTICE + 0.22, B - 2, "sway"],
    [BUMP, C - 17.4, "in"],
    [BUMP + 0.35, C - 19.4, "out"],
    [BUMP + 0.6, C - 18.4, "sway"],
  ],
  off.b.x,
);
const shoved = sequence(
  [
    [0, C],
    [BUMP, C],
    [BUMP + 0.3, C + 2.6, "out"],
    [BUMP + 0.9, C + 1.6, "sway"],
  ],
  off.c.x,
);
/** The first one does not want to be alone. */
const follows = sequence(
  [
    [0, A],
    [NOTICE + 0.5, A],
    [CATCH + 0.4, C - 40, "sway"],
  ],
  off.a.x,
);

/** Beats of the wings as [up and down, forward], later for the far one. */
const beats = (lag) => {
  const stroke = (from, to, count) =>
    flap(from + lag, to + lag, {
      beats: count,
      up: [1, 1],
      down: [0.95, -0.8],
    });
  return sequence(
    [[0, [1, 1]]],
    stroke(COME - 0.1, DIP_A - 0.16, 9),
    stroke(DIP_A, DIP_B - 0.16, 9),
    stroke(DIP_B, GUST - 0.02, 7),
    // Thrown back with open wings, then it catches itself.
    [
      [GUST + 0.12 + lag, [1.1, -0.5], "out"],
      [GUST + 0.3 + lag, [1.1, 0.9], "sway"],
    ],
    stroke(GUST + 0.32, LAND - 0.02, 7),
    stroke(CATCH + 0.06, CATCH + 0.56, 3),
    stroke(JOY + 0.1, JOY + 0.36, 2),
  );
};
/** Open in the air, shut while it stands. */
const open = [
  [0, 1],
  [LAND + 0.08, 0, "cut"],
  [CATCH + 0.04, 1, "cut"],
  [CATCH + 0.6, 0, "cut"],
  [JOY + 0.1, 1, "cut"],
  [JOY + 0.38, 0, "cut"],
];
const closed = open.map(([at, value, ease]) => [at, 1 - value, ease]);
/** Legs fold up in the air. The body goes along, so they never leave it. */
const squash = (at) => [
  [at, 1],
  [at + 0.07, [1.1, 0.86], "out"],
  [at + 0.26, [0.96, 1.06], "sway"],
  [at + 0.45, 1, "sway"],
];

const LEAN = { x: 7.8 * UNIT, y: -0.8 * UNIT };

export default {
  scene: "lantern-kindling",
  seconds: END,
  prefix: "lantern",
  parts: {
    behind: { pin: [REEDS, 24] },
    a: {},
    "a-glow": { in: "a", pin: [0, -6] },
    "a-lit": { in: "a" },
    b: {},
    "b-glow": { in: "b", pin: [0, -6] },
    "b-lit": { in: "b" },
    c: {},
    "c-glow": { in: "c", pin: [0, -6] },
    "c-lit": { in: "c" },
    gift: {},
    smoke: {},
    tide: {},
    wind: {},
    bird: {},
    "bird-legs": { in: "bird", pin: [0, -3.9 * UNIT] },
    "bird-body": { in: "bird", pin: [0, -6.6 * UNIT] },
    "bird-wing-far": { in: "bird-body", pin: [1.6 * UNIT, -3 * UNIT] },
    "bird-tail": { in: "bird-body", pin: [-6 * UNIT, -0.8 * UNIT] },
    "bird-head": { in: "bird-body", pin: [4 * UNIT, -2.8 * UNIT] },
    "bird-side": { in: "bird-head" },
    "bird-front": { in: "bird-head" },
    "bird-wing": { in: "bird-body", pin: [0.4 * UNIT, -2.6 * UNIT] },
    "bird-wing-shut": { in: "bird-wing" },
    "bird-wing-open": { in: "bird-wing" },
    ember: { in: "bird-head", pin: [LEAN.x, LEAN.y] },
  },
  poses: {
    // The light of each comes through the reeds, and is gone with the last one.
    behind: {
      o: [
        [0, 0],
        [off.a.there - 0.5, 0],
        [off.a.there, 0.75, "sway"],
        [off.a.there + 0.32, 0.45, "sway"],
        [off.b.there, 0.9, "sway"],
        [off.b.there + 0.32, 0.5, "sway"],
        [off.c.there, 1, "sway"],
        [off.c.there + 0.75, 0, "sway"],
      ],
    },
    tide: {
      y: [
        [0, 12],
        [0.5, 0, "out"],
        [END - 0.95, 0],
        [END - 0.45, 12, "in"],
      ],
    },
    a: {
      x: follows,
      y: sea.a,
      r: bob(
        sequence(
          [[0, 0]],
          pushed(GUST + 0.28, 9),
          [
            [NOTICE + 0.5, 0],
            [NOTICE + 0.9, 3, "sway"],
            [CATCH + 0.4, -2.4, "sway"],
            [CATCH + 0.9, 0, "sway"],
          ],
          off.a.lean,
        ),
        1,
        3.1,
        0.4,
      ),
    },
    "a-lit": { o: burns(DIP_A, GUST + 0.28), s: catches(DIP_A) },
    "a-glow": { o: burns(DIP_A, GUST + 0.28), s: halo(DIP_A, GUST + 0.28) },
    b: {
      x: comes,
      y: sea.b,
      // It leans back, comes, and bows over the rim of the dark one.
      r: bob(
        sequence(
          [[0, 0]],
          pushed(GUST + 0.14, 10),
          [
            [NOTICE, 0],
            [NOTICE + 0.22, -6, "sway"],
            [BUMP - 0.1, 5, "sway"],
            [BUMP + 0.12, -6, "out"],
            [BUMP + 0.42, 0, "sway"],
            [LEND, 13, "sway"],
            [CATCH + 0.1, 13],
            [CATCH + 0.5, 0, "sway"],
            [JOY + 0.2, -4, "sway"],
            [JOY + 0.5, 4, "sway"],
            [JOY + 0.85, 0, "sway"],
          ],
          off.b.lean,
        ),
        0.8,
        2.8,
        1.3,
      ),
    },
    "b-lit": { o: burns(DIP_B, GUST + 0.14), s: catches(DIP_B) },
    "b-glow": { o: burns(DIP_B, GUST + 0.14), s: halo(DIP_B, GUST + 0.14) },
    c: {
      x: shoved,
      y: sea.c,
      r: bob(
        sequence(
          [[0, 0]],
          pushed(GUST, 11),
          [
            [LAND, 0],
            [LAND + 0.12, 4, "out"],
            [LAND + 0.45, -1.6, "sway"],
            [LAND + 0.8, 0.8, "sway"],
            [BUMP, 0.8],
            [BUMP + 0.12, 7, "out"],
            [BUMP + 0.42, -2, "sway"],
            [LEND, -3, "sway"],
            [CATCH + 0.02, -3],
            [CATCH + 0.4, 1, "sway"],
            [CATCH + 0.6, 3.4, "out"],
            [CATCH + 1, 0, "sway"],
          ],
          off.c.lean,
        ),
        0.8,
        3,
        2.1,
      ),
    },
    "c-lit": { o: burns(CATCH), s: catches(CATCH) },
    "c-glow": {
      o: burns(CATCH),
      s: sequence(halo(CATCH), [
        [JOY, 1],
        [JOY + 0.3, 1.12, "sway"],
        [JOY + 0.8, 1, "sway"],
      ]),
    },

    ember: {
      o: [
        [0, 1],
        [GUST + 0.04, 1],
        [GUST + 0.16, 0, "out"],
      ],
      s: (at) => {
        const size =
          at > GUST
            ? Math.max(0.1, 1 - (at - GUST) * 5)
            : 1 + 0.12 * Math.sin(at * 17) * Math.sin(at * 5.3);
        return [size, size];
      },
    },
    // Smoke of the flame that went out, where it went out. The draught takes it along.
    smoke: {
      x: [
        [0, B + 28],
        [GUST + 0.06, B + 28],
        [GUST + 0.85, B + 21, "out"],
      ],
      y: [
        [0, 13],
        [GUST + 0.06, 13],
        [GUST + 0.85, 10.6, "sway"],
      ],
      s: [
        [0, [0.7, 0.2]],
        [GUST + 0.06, [0.7, 0.2]],
        [GUST + 0.36, 1, "out"],
        [GUST + 0.85, [0.45, 1.1], "sway"],
      ],
      o: [
        [0, 0],
        [GUST + 0.06, 0],
        [GUST + 0.15, 1, "out"],
        [GUST + 0.45, 0.85],
        [GUST + 0.85, 0, "sway"],
      ],
      r: [
        [0, -4],
        [GUST + 0.06, -4],
        [GUST + 0.45, -40, "out"],
        [GUST + 0.85, -30, "sway"],
      ],
    },
    wind: {
      x: [
        [0, 330],
        [GUST - 0.36, 330],
        [GUST + 0.62, 14, "linear"],
      ],
      y: [[0, 12]],
      o: [
        [0, 0],
        [GUST - 0.36, 0],
        [GUST - 0.1, 0.9, "sway"],
        [GUST + 0.3, 0.9],
        [GUST + 0.6, 0, "sway"],
      ],
    },

    // The flame that is lent jumps from rim to rim.
    gift: {
      ...(() => {
        const way = arc([LEND + 0.06, C - 13.4, 17], [CATCH, C + 1, 19.4], 8);
        return {
          x: sequence([[0, C - 13.4]], way.x),
          y: sequence([[0, 17]], way.y),
        };
      })(),
      s: [
        [0, 0.2],
        [LEND - 0.16, 0.2],
        [LEND + 0.08, 1, "out"],
        [CATCH, 1],
      ],
      o: [
        [0, 0],
        [LEND - 0.16, 0],
        [LEND - 0.02, 1, "sway"],
        [CATCH, 1],
        [CATCH + 0.08, 0, "out"],
      ],
    },

    bird: {
      // Once it has landed it belongs to the lantern below it.
      x: (at) => (at < LAND ? valueAt(x, at) : valueAt(shoved, at) + 4),
      y: (at) =>
        at < LAND ? valueAt(y, at) : valueAt(sea.c, at) - RIM + valueAt(up, at),
      r: [
        [0, -26],
        [COME, -26],
        [COME + 0.5, -8, "sway"],
        [DIP_A - 0.3, 6, "sway"],
        [DIP_A, 30, "in"],
        [DIP_A + 0.3, -10, "out"],
        [DIP_A + 0.6, 4, "sway"],
        [DIP_B - 0.3, 6, "sway"],
        [DIP_B, 30, "in"],
        [DIP_B + 0.3, -10, "out"],
        [DIP_B + 0.6, 6, "sway"],
        [GUST, 8, "sway"],
        [GUST + 0.2, -42, "out"],
        [GUST + 0.6, 12, "sway"],
        [LAND - 0.35, -14, "sway"],
        [LAND, -6, "out"],
        [LAND + 0.12, 6, "out"],
        [LAND + 0.4, 0, "sway"],
        [CATCH + 0.04, 0],
        [CATCH + 0.18, -14, "out"],
        [CATCH + 0.5, 0, "sway"],
        [11.6, 0],
        [11.98, 9, "sway"],
        [12.55, -3, "sway"],
        [13, 0, "sway"],
      ],
      // Round to the neighbour, and that is also the way they go.
      s: [
        [0, 1],
        [NOTICE + 0.24, 1],
        [NOTICE + 0.3, [0.2, 1], "in"],
        [NOTICE + 0.36, [-1, 1], "out"],
      ],
    },
    "bird-legs": {
      s: [
        [0, [1, 0.2]],
        [LAND - 0.3, [1, 0.2]],
        [LAND - 0.08, [1, 1.05], "out"],
        [LAND, 1],
        [CATCH + 0.06, 1],
        [CATCH + 0.16, [1, 0.3], "out"],
        [CATCH + 0.4, [1, 0.3]],
        [CATCH + 0.54, 1, "out"],
      ],
    },
    "bird-body": {
      y: [
        [0, 0],
        [LAND, 0],
        [LAND + 0.07, 1.6, "out"],
        [LAND + 0.26, -0.4, "sway"],
        [LAND + 0.45, 0, "sway"],
        [LOOK - 0.25, 0],
        [LOOK + 0.05, 1.1, "sway"],
        [NOTICE + 0.2, 1.1],
        [NOTICE + 0.4, -0.2, "out"],
        [CATCH, 0],
        [CATCH + 0.56, 0],
        [CATCH + 0.63, 1.5, "out"],
        [CATCH + 0.9, 0, "sway"],
      ],
      s: sequence(
        [[0, 1]],
        squash(LAND),
        [
          [LOOK - 0.25, 1],
          [LOOK + 0.05, [1.04, 0.93], "sway"],
          [NOTICE + 0.2, [1.04, 0.93]],
          [NOTICE + 0.4, 1, "out"],
        ],
        squash(CATCH + 0.56),
        [
          [JOY + 0.7, 1],
          [JOY + 1.1, [1.07, 1.06], "sway"],
          [END, [1.07, 1.06]],
        ],
      ),
      r: [
        [0, 0],
        [LAND + 0.45, 0],
        [LAND + 0.62, 16, "sway"],
        [LOOK - 0.3, 16],
        [LOOK - 0.02, 3, "sway"],
        [NOTICE + 0.2, 3],
        [NOTICE + 0.4, -4, "out"],
        [CATCH, -4],
        [CATCH + 0.6, 0, "sway"],
      ],
    },
    "bird-head": {
      // Into the dark lantern, then at the reader, then at who bumps into it.
      r: [
        [0, 0],
        [DIP_A, 0],
        [DIP_A + 0.3, 6, "out"],
        [DIP_A + 0.7, 0, "sway"],
        [DIP_B + 0.3, 6, "out"],
        [DIP_B + 0.7, 0, "sway"],
        [GUST, 0],
        [GUST + 0.16, 20, "out"],
        [GUST + 0.6, 0, "sway"],
        [LAND + 0.3, 0],
        [LAND + 0.42, 34, "out"],
        [LOOK - 0.1, 34],
        [LOOK, 0, "out"],
        [LOOK + 0.5, 0],
        [LOOK + 0.62, 14, "out"],
        [NOTICE + 0.1, 14],
        [NOTICE + 0.2, 0, "out"],
        [LEND - 0.1, 0],
        [LEND + 0.05, 16, "out"],
        [CATCH, 24, "sway"],
        [CATCH + 0.12, -18, "out"],
        [CATCH + 0.7, 0, "sway"],
        [JOY + 1.35, 0],
        [JOY + 1.45, -9, "out"],
        [END, -9],
      ],
      y: [
        [0, 0],
        [LOOK - 0.2, 0],
        [LOOK + 0.1, 0.9, "sway"],
        [NOTICE + 0.1, 0.9],
        [NOTICE + 0.3, -0.6, "out"],
        [CATCH, -0.6],
        [CATCH + 0.6, 0, "sway"],
      ],
    },
    ...Object.fromEntries(
      Object.entries(
        cards([
          [LOOK, "front"],
          [NOTICE + 0.12, "side"],
          [JOY + 0.78, "front"],
          [JOY + 1.34, "side"],
        ]),
      ).map(([name, track]) => [`bird-${name}`, track]),
    ),
    "bird-wing": {
      r: [
        [0, 0],
        [LOOK - 0.2, 0],
        [LOOK + 0.1, 9, "sway"],
        [NOTICE + 0.2, 9],
        [NOTICE + 0.4, 0, "out"],
      ],
    },
    "bird-wing-open": { o: open, s: beats(0) },
    "bird-wing-shut": { o: closed },
    "bird-wing-far": { o: open, s: beats(0.03) },
  },
  loose: {
    "bird-tail": { hz: 2.6, damping: 0.34, drag: 0.1, limit: 30, along: 180 },
  },
};
