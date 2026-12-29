// The sun comes home through its stone gate. It has put on some weight since last year.
import { arc, bits, roll, shake, sequence, valueAt } from "../../moves.mjs";

const END = 14;
const FLOOR = 33;
const GATE = 120;
const R = 6.2;
/** The top of the lintel, where it wants to go. Above the sun there is still room for its light. */
const LINTEL = 19.2;

const PEEP = 0.55;
const COME = 1.15;
const DOWN = 1.6;
const BUMP = 2.86;
const BACK = 3.5;
const RUN = 3.86;
const STUCK = 4.12;
const POP = 5.2;
const LAND = 5.5;
const STOP = 6.4;
const AWAY = 7.5;
const LEAP = 8.12;
const SIT = 8.6;
const SHINE = 9.55;
const SET = 11.05;

const over = arc([COME, 262, 47], [DOWN, 228, FLOOR], 9);
const out = arc([POP, 121, FLOOR], [LAND, 97, FLOOR], 3.2);
const up = arc([LEAP, 94, FLOOR], [SIT, 121, LINTEL], 2.4);

const x = sequence(
  [
    [0, 258],
    [PEEP, 258],
    [COME, 262, "sway"],
  ],
  over.x,
  // It rolls against the stone, and thinks.
  [
    [DOWN, 228],
    [BUMP, 134.6, "linear"],
    [BUMP + 0.24, 141, "out"],
    [BACK, 141],
    [RUN, 153, "sway"],
    [STUCK, 121.6, "in"],
  ],
  shake(STUCK, POP - 0.1, {
    hz: 6.5,
    amount: 1,
    around: 121.6,
    grow: 0.9,
    fade: 0,
  }),
  out.x,
  [
    [LAND, 97],
    [STOP, 76, "throw"],
    [AWAY, 76],
    [AWAY + 0.26, 72.4, "sway"],
    [LEAP, 94, "in"],
  ],
  up.x,
  // The lintel is narrow, so it takes a moment to find the middle.
  [
    [SIT, 121],
    [SIT + 0.26, 123.4, "out"],
    [SIT + 0.56, 117.8, "sway"],
    [SIT + 0.84, 121.2, "sway"],
    [SIT + 1.06, GATE, "sway"],
  ],
  // It goes down behind the lintel, a little to the right, where the left stone is not in its way.
  [
    [SET, GATE],
    [SET + 0.2, GATE + 1.6, "sway"],
  ],
);
const way = sequence(
  [
    [0, 58],
    [PEEP, 58],
    [COME - 0.12, 45.4, "sway"],
    [COME, 47, "windup"],
  ],
  over.y,
  out.y,
  up.y,
);
const down = (to) =>
  sequence(way, [
    [SET, LINTEL],
    [SET + 0.2, LINTEL - 1.2, "sway"],
    [SET + 1.2, to, "sway"],
  ]);

/** The moment at which the sun has come past `at`, counted from `start`. */
const when = (at, start) => {
  for (let time = start; time < END; time += 1 / 120)
    if (valueAt(x, time) <= at) return time;
  throw new Error(`The sun never passes ${at}`);
};

/** A flower that sleeps bent over, is up in two swings when the light comes by, and
 * bows again at `close`. */
const flower = (at, length, awake, sleep, nod, close) => {
  const towards = at < GATE ? 1 : -1;
  const shine = SHINE + 0.12 + Math.abs(at - GATE) * 0.004;
  return {
    parts: { pin: [at, FLOOR + 1] },
    head: { pin: [0, -length] },
    stem: {
      r: sequence(
        [
          [0, sleep],
          [awake, sleep],
        ],
        [
          [awake + 0.1, sleep * 1.14, "sway"],
          [awake + 0.32, -sleep * 0.3, "out"],
          [awake + 0.62, sleep * 0.12, "sway"],
          [awake + 0.9, 0, "sway"],
        ],
        [
          [shine, 0],
          [shine + 0.26, towards * 7, "out"],
          [shine + 0.62, towards * 5, "sway"],
        ],
        [
          [close, towards * 5],
          [close + 0.6, sleep * 0.7, "sway"],
        ],
      ),
    },
    bloom: {
      r: sequence(
        [
          [0, nod],
          [awake + 0.06, nod],
          [awake + 0.36, -nod * 0.26, "out"],
          [awake + 0.7, 0, "sway"],
        ],
        [
          [shine + 0.05, 0],
          [shine + 0.34, towards * 15, "out"],
          [shine + 0.7, towards * 11, "sway"],
        ],
        [
          [close, towards * 11],
          [close + 0.55, nod * 0.6, "sway"],
        ],
      ),
      s: sequence(
        [
          [0, [0.36, 0.82]],
          [awake + 0.14, [0.36, 0.82]],
          [awake + 0.2, [0.3, 0.9], "in"],
          [awake + 0.42, [1.16, 1.12], "out"],
          [awake + 0.66, 1, "sway"],
        ],
        [
          [close + 0.08, 1],
          [close + 0.5, [0.44, 0.85], "sway"],
        ],
      ),
    },
  };
};
/** At the end they close one after the other, from the right to the left. */
const closing = (order) => SET + 0.5 + order * 0.12;
const early = flower(172, 12.4, when(168, DOWN), 34, 42, closing(0));
const gate = flower(150, 9.6, when(146, DOWN), 40, 38, closing(1));
const first = flower(99.5, 11.4, when(96, POP), -38, -40, closing(2));
const second = flower(88, 14, when(84, POP), -30, -36, closing(3));
/** One is not a morning person: it looks, and goes back to sleep until the light is too much. */
const lazy = flower(64, 9.4, SHINE + 0.5, -46, -46, closing(4));
const peek = STOP - 0.06;
const later = ([at]) => at >= SHINE + 0.2;
lazy.stem.r = sequence(
  [
    [0, -46],
    [peek, -46],
    [peek + 0.26, -18, "out"],
    [peek + 0.78, -18],
    [peek + 1.2, -46, "sway"],
  ],
  lazy.stem.r.filter(later),
);
lazy.bloom.r = sequence(
  [
    [0, -46],
    [peek + 0.05, -46],
    [peek + 0.32, 4, "out"],
    [peek + 0.74, 4],
    [peek + 1.1, -46, "sway"],
  ],
  lazy.bloom.r.filter(later),
);
lazy.bloom.s = sequence(
  [
    [0, [0.36, 0.82]],
    [peek + 0.1, [0.36, 0.82]],
    [peek + 0.32, [0.74, 0.94], "out"],
    [peek + 0.72, [0.74, 0.94]],
    [peek + 1, [0.36, 0.82], "sway"],
  ],
  lazy.bloom.s.filter(later),
);

const squash = (at, wide, high) => [
  [at, 1],
  [at + 0.07, [wide, high], "out"],
  [
    at + 0.24,
    [2 - wide + (wide - 1) * 0.4, 2 - high - (1 - high) * 0.5],
    "sway",
  ],
  [at + 0.42, 1, "sway"],
];
const strain = { hz: 6.5, grow: 0.9, fade: 0 };

export default {
  scene: "sun-gate",
  seconds: END,
  prefix: "solstice",
  floor: FLOOR,
  parts: {
    set: {},
    // The light and the rays stand behind both stones, and go with the sun.
    sky: { in: "set" },
    light: { in: "sky", pin: [0, -R] },
    dusk: { in: "sky", pin: [0, -R] },
    long: { in: "sky", pin: [0, -R] },
    short: { in: "sky", pin: [0, -R] },
    left: { in: "set", pin: [GATE - 7.6, FLOOR + 3.4] },
    right: { in: "set", pin: [GATE + 7.6, FLOOR + 3.4] },
    lintel: { in: "set", pin: [GATE, LINTEL + 4.4] },
    sun: { in: "set" },
    body: { in: "sun" },
    turn: { in: "body", pin: [0, -R] },
    early: { in: "set", ...early.parts },
    "early-head": { in: "early", ...early.head },
    gate: { in: "set", ...gate.parts },
    "gate-head": { in: "gate", ...gate.head },
    first: { in: "set", ...first.parts },
    "first-head": { in: "first", ...first.head },
    second: { in: "set", ...second.parts },
    "second-head": { in: "second", ...second.head },
    lazy: { in: "set", ...lazy.parts },
    "lazy-head": { in: "lazy", ...lazy.head },
    "chip-a": {},
    "chip-b": {},
    "chip-c": {},
    "chip-d": {},
  },
  poses: {
    // The stage of a paper theatre comes up through the floor, and goes the same way.
    set: {
      y: [
        [0, 24],
        [0.62, -0.8, "out"],
        [0.86, 0, "sway"],
        [SET + 1.18, 0],
        [SET + 1.3, -0.8, "sway"],
        [SET + 2.06, 24, "in"],
      ],
    },
    sun: { x, y: down(50) },
    // The glow stays over the grass when the sun is gone.
    sky: { x, y: down(37) },
    light: {
      o: [
        [0, 0],
        [PEEP, 0],
        [COME, 0.7, "sway"],
        [SHINE - 0.1, 0.7],
        [SHINE + 0.3, 1, "out"],
        [SET + 0.2, 1],
        [SET + 0.8, 0, "sway"],
      ],
      s: [
        [0, 0.72],
        [SHINE - 0.16, 0.72],
        [SHINE + 0.34, [1.3, 1], "out"],
        [SHINE + 1, [1.16, 0.95], "sway"],
        [SET, [1.24, 1], "sway"],
      ],
    },
    dusk: {
      o: [
        [0, 0],
        [SET + 0.1, 0],
        [SET + 0.66, 1, "sway"],
        [SET + 1, 1],
        [SET + 1.56, 0, "sway"],
      ],
    },
    long: {
      s: [
        [0, 0],
        [SHINE, 0],
        [SHINE + 0.22, 1.12, "out"],
        [SHINE + 0.46, 0.95, "sway"],
        [SHINE + 0.7, 1, "sway"],
        [SHINE + 1.2, 1.05, "sway"],
        [SET - 0.1, 1, "sway"],
        [SET + 0.3, 0, "in"],
      ],
    },
    short: {
      s: [
        [0, 0],
        [SHINE + 0.13, 0],
        [SHINE + 0.35, 1.14, "out"],
        [SHINE + 0.6, 0.94, "sway"],
        [SHINE + 0.85, 1.04, "sway"],
        [SET - 0.18, 1, "sway"],
        [SET + 0.2, 0, "in"],
      ],
    },
    body: {
      // It leans over to the flower and makes itself tall, and then it gives up.
      r: [
        [0, 0],
        [STOP - 0.14, 0],
        [STOP + 0.2, -8, "sway"],
        [STOP + 0.8, -8],
        [AWAY - 0.06, 0, "sway"],
        [AWAY + 0.24, 5, "sway"],
        [LEAP, 0, "sway"],
      ],
      s: sequence(
        [
          [0, 1],
          [COME - 0.1, [1.08, 0.9], "sway"],
          [COME + 0.08, [0.92, 1.1], "out"],
          [DOWN - 0.02, [0.96, 1.05], "sway"],
        ],
        squash(DOWN, 1.13, 0.87).slice(1),
        [
          [BUMP, 1],
          [BUMP + 0.06, [0.82, 1.12], "out"],
          [BUMP + 0.22, [1.06, 0.95], "sway"],
          [BUMP + 0.4, 1, "sway"],
        ],
        [
          [BACK + 0.04, 1],
          [RUN, [1.1, 0.88], "sway"],
          [STUCK - 0.05, [1.14, 0.9], "in"],
          [STUCK + 0.06, [0.78, 1.15], "out"],
          [STUCK + 0.6, [0.82, 1.12], "sway"],
          [POP - 0.08, [0.74, 1.18], "sway"],
        ],
        [
          [POP + 0.07, [1.26, 0.84], "out"],
          [LAND, [0.98, 1.02], "sway"],
          [LAND + 0.07, [1.12, 0.88], "out"],
          [LAND + 0.24, [0.95, 1.05], "sway"],
          [LAND + 0.42, 1, "sway"],
        ],
        [
          [STOP - 0.1, 1],
          [STOP + 0.24, [0.95, 1.07], "sway"],
          [STOP + 0.78, [0.95, 1.07]],
          [STOP + 1, [1.06, 0.92], "sway"],
        ],
        [
          [AWAY, 1, "sway"],
          [AWAY + 0.26, [1.14, 0.84], "sway"],
          [AWAY + 0.42, [0.98, 1.02], "sway"],
          [LEAP - 0.08, [1.08, 0.9], "sway"],
          [LEAP + 0.05, [0.9, 1.12], "out"],
          [SIT, [0.97, 1.04], "sway"],
        ],
        squash(SIT, 1.18, 0.82).slice(1),
        [
          [SHINE - 0.4, 1],
          [SHINE - 0.06, [1.06, 0.88], "sway"],
          [SHINE + 0.12, [1.04, 1.1], "out"],
          [SHINE + 0.4, 1, "sway"],
          [SHINE + 1.1, [1.03, 0.97], "sway"],
          [SET, 1, "sway"],
          [SET + 0.2, [0.97, 1.04], "sway"],
          [SET + 0.5, 1, "sway"],
        ],
      ),
    },
    turn: { r: roll(x, R) },

    // The stones make room, tremble, and swing back.
    left: {
      r: sequence(
        [
          [0, 0],
          [STUCK - 0.02, 0],
          [STUCK + 0.08, -5.5, "out"],
        ],
        shake(STUCK + 0.08, POP - 0.1, {
          ...strain,
          around: -6.5,
          amount: 1.4,
        }).slice(1),
        [
          [POP, -8.5, "sway"],
          [POP + 0.16, 2.6, "in"],
          [POP + 0.3, -1.4, "sway"],
          [POP + 0.44, 0, "sway"],
          [SIT, 0],
          [SIT + 0.08, -1.6, "out"],
          [SIT + 0.3, 0.6, "sway"],
          [SIT + 0.5, 0, "sway"],
        ],
      ),
    },
    right: {
      r: sequence(
        [
          [0, 0],
          [BUMP, 0],
          [BUMP + 0.06, -5.5, "out"],
          [BUMP + 0.2, 2.4, "sway"],
          [BUMP + 0.36, -1, "sway"],
          [BUMP + 0.5, 0, "sway"],
          [STUCK - 0.04, 0],
          [STUCK + 0.08, 5, "out"],
        ],
        shake(STUCK + 0.08, POP - 0.1, {
          ...strain,
          around: 6,
          amount: -1.4,
        }).slice(1),
        [
          [POP, 7.5, "sway"],
          [POP + 0.18, -2.4, "in"],
          [POP + 0.32, 1.2, "sway"],
          [POP + 0.46, 0, "sway"],
          [SIT, 0],
          [SIT + 0.08, 1.6, "out"],
          [SIT + 0.3, -0.6, "sway"],
          [SIT + 0.5, 0, "sway"],
        ],
      ),
    },
    // The lintel rides on the sun like a hat, and drops when it is through.
    lintel: {
      y: sequence(
        [
          [0, 0],
          [BUMP + 0.02, 0],
          [BUMP + 0.1, -1.2, "throw"],
          [BUMP + 0.18, 0, "drop"],
          [STUCK - 0.03, 0],
          [STUCK + 0.07, -5, "out"],
        ],
        [
          [STUCK + 0.6, -4.6, "sway"],
          [POP - 0.08, -5.4, "sway"],
          [POP + 0.04, -6.2, "throw"],
          [POP + 0.22, 0, "drop"],
          [POP + 0.3, -1.4, "throw"],
          [POP + 0.38, 0, "drop"],
          [SIT, 0],
          [SIT + 0.06, 0.7, "out"],
          [SIT + 0.24, 0, "sway"],
        ],
      ),
      r: sequence(
        [
          [0, 0],
          [BUMP + 0.02, 0],
          [BUMP + 0.1, -2, "out"],
          [BUMP + 0.2, 0, "in"],
          [STUCK, 0],
          [STUCK + 0.1, 3, "out"],
        ],
        shake(STUCK + 0.1, POP - 0.1, {
          ...strain,
          around: 3,
          amount: 1.6,
        }).slice(1),
        [
          [POP + 0.04, 6, "out"],
          [POP + 0.22, -1, "in"],
          [POP + 0.3, 1.4, "out"],
          [POP + 0.4, 0, "in"],
        ],
        [
          [SIT, 0],
          [SIT + 0.28, 2.6, "out"],
          [SIT + 0.58, -2.4, "sway"],
          [SIT + 0.86, 1.1, "sway"],
          [SIT + 1.08, 0, "sway"],
        ],
      ),
    },

    early: early.stem,
    "early-head": early.bloom,
    gate: gate.stem,
    "gate-head": gate.bloom,
    first: first.stem,
    "first-head": first.bloom,
    second: second.stem,
    "second-head": second.bloom,
    lazy: lazy.stem,
    "lazy-head": lazy.bloom,

    "chip-a": bits(
      [
        [STUCK + 0.14, 111, 2, 104, STUCK + 0.62],
        [POP + 0.2, 109, 6, 98, POP + 0.72],
      ],
      { from: 20 },
    ),
    "chip-b": bits(
      [
        [BUMP + 0.04, 131, 2.4, 138, BUMP + 0.52],
        [POP + 0.21, 131, 5, 141, POP + 0.74],
      ],
      { from: 20 },
    ),
    "chip-c": bits(
      [
        [STUCK + 0.46, 130, 2, 137, STUCK + 0.92],
        [SIT + 0.04, 107, 3, 99, SIT + 0.54],
      ],
      { from: 20 },
    ),
    "chip-d": bits(
      [
        [POP + 0.22, 116, 3, 112, POP + 0.62],
        [SIT + 0.05, 133, 3.4, 142, SIT + 0.58],
      ],
      { from: 20 },
    ),
  },
};
