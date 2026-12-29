// A mouse climbs an ear of wheat, and the wheat politely sets it down again.
import { arc, blink, cards, shake, sequence, valueAt } from "../../moves.mjs";

const END = 14.1;
const FLOOR = 31.2;

const PEEK = 0.75;
const DASH = 1.5;
const STALK = 2.35;
const REACH = 2.9;
const TOP = 4.5;
const BEND = 5.1;
const DOWN = 6.45;
const TUG = 7.7;
const SNAP = 8.95;
const LAST = 10.05;
const LEAVE = 11.35;

/** The wheat: five straws on top of each other, and the ear. */
const BASE = 118;
const ROOT = [BASE, FLOOR + 1];
const PIECE = 4.6;
/** Degrees that each piece leans from the one below: at rest, with the mouse on top of
 * it, just after its feet are down, and while it holds on. */
const rest = [3, 6, 10, 15, 20];
const loaded = [5, 9, 15, 21, 26];
const deep = [7, 29, 34, 34, 34];
const held = [6, 25, 30, 31, 32];
/** Where the whip turns round: low on the other side, the stage is not high enough for more. */
const thrown = [-6, -11, -15, -17, -17];
const soft = [0.3, 0.55, 0.8, 1.1, 1.4];
const PULLS = [REACH + 0.12, REACH + 0.52, REACH + 0.9, REACH + 1.26];
/** The climb and the tug shake it, and then it whips back. */
const joint = (index) => {
  const [is, give] = [rest[index], soft[index]];
  const load = [
    [0, is],
    [REACH, is],
    [TOP, loaded[index], "sway"],
    [BEND, loaded[index] + 1],
    [DOWN, deep[index], "in"],
    [DOWN + 0.22, held[index] - 2.4, "out"],
    [DOWN + 0.55, held[index], "sway"],
    [SNAP, held[index]],
  ];
  const quiver = sequence(
    [
      [0, 0],
      [0.75, 0],
      [0.98, -give * 4, "out"],
      [1.4, give * 2.4],
      [1.9, -give],
      [2.5, 0],
    ],
    PULLS.flatMap((at) => [
      [at, 0],
      [at + 0.12, give * 2.6, "out"],
      [at + 0.34, 0, "sway"],
    ]),
    shake(TOP + 0.05, BEND, { hz: 3.2, amount: give * 1.2, fade: 0.6 }),
    [
      [TUG, 0],
      [TUG + 0.2, -give * 3.4, "out"],
      [TUG + 0.42, 0, "sway"],
      [TUG + 0.6, 0],
      [TUG + 0.86, -give * 5, "out"],
      [SNAP, -give * 5.4],
    ],
  );
  const lag = index * 0.03;
  const whip = sequence(
    [
      [SNAP, held[index] - give * 5.4],
      [SNAP + 0.19 + lag, thrown[index], "out"],
      [SNAP + 0.25 + lag, thrown[index]],
    ],
    shake(SNAP + 0.25 + lag, SNAP + 2.9, {
      hz: 1.7,
      amount: [1.6, 2.7, 3.8, 5, 6.2][index],
      around: is,
      fade: 1,
    }).slice(1),
  );
  return (at) =>
    at < SNAP ? valueAt(load, at) + valueAt(quiver, at) : valueAt(whip, at);
};
const joints = rest.map((_, index) => joint(index));

/** The place on the wheat that lies `far` px above the ground, and where it points. */
const onStalk = (far, at) => {
  let [x, y, turn, left] = [...ROOT, 0, far];
  for (const r of joints) {
    turn += r(at);
    const step = Math.min(PIECE, left);
    x += step * Math.sin((turn * Math.PI) / 180);
    y -= step * Math.cos((turn * Math.PI) / 180);
    left -= step;
    if (left <= 0) break;
  }
  return [x, y, turn];
};

/** The ear trails behind the whip, tips over at its end, trails again on the way back
 * and swings out. */
const nod = sequence(
  [
    [0, 22],
    [BEND, 24],
    [DOWN, 2, "in"],
    [SNAP, 2],
  ],
  [
    [SNAP + 0.12, 30, "sway"],
    [SNAP + 0.3, -24, "sway"],
    [SNAP + 0.38, -24],
    [SNAP + 0.52, -58, "sway"],
    [SNAP + 0.74, 36, "sway"],
    [SNAP + 1.04, 25, "sway"],
    [SNAP + 1.5, 22, "sway"],
  ],
);
/** Where a grain sits, `far` px up the ear. */
const onEar = (at, far) => {
  const [x, y, turn] = onStalk(PIECE * 5, at);
  const angle = ((turn + valueAt(nod, at)) * Math.PI) / 180;
  return [x + far * Math.sin(angle), y - far * Math.cos(angle)];
};

/** How far up its paws hold on. */
const HAND = 7.2;
const climb = [
  [REACH, 8.4],
  [REACH + 0.12, 8.4],
  [REACH + 0.34, 11.2, "out"],
  [REACH + 0.52, 11.2],
  [REACH + 0.74, 13.8, "out"],
  [REACH + 0.9, 13.8],
  [REACH + 1.1, 16, "out"],
  [REACH + 1.26, 16],
  [TOP, 17.9, "out"],
  [BEND, 17.9],
  [DOWN - 0.2, PIECE * 5, "sway"],
];
const hangs = (at) => {
  const [x, y] = onStalk(valueAt(climb, at), at);
  return [x - 0.9, Math.min(FLOOR, y + HAND)];
};
const STAND = hangs(DOWN + 0.6)[0];

const walk = {
  x: [
    [0, 38],
    [PEEK, 38],
    [PEEK + 0.16, 47, "out"],
    [DASH, 47],
    [DASH + 0.46, 86, "sway"],
    [DASH + 0.62, 86],
    [STALK - 0.05, BASE - 9.4, "sway"],
    [REACH - 0.3, BASE - 9.4],
    [REACH - 0.02, BASE - 2.4, "sway"],
  ],
  leave: [
    [SNAP, STAND],
    [SNAP + 0.16, STAND - 3.6, "out"],
    [SNAP + 0.5, STAND - 3, "sway"],
    [LEAVE, STAND - 3],
    [LEAVE + 0.16, STAND - 5, "sway"],
    [LEAVE + 0.95, 212, "in"],
    [LEAVE + 1.25, 226, "linear"],
  ],
};
/** It scurries: the body bounces at every other step. */
const scurry = (from, to) =>
  Array.from({ length: Math.round((to - from) * 9) }, (_, step) => [
    [from + step / 9, 0],
    [from + (step + 0.5) / 9, -1.3, "out"],
  ])
    .flat()
    .concat([[to, 0]]);
const bounce = sequence(
  [[0, 0]],
  scurry(DASH, DASH + 0.45),
  scurry(DASH + 0.62, STALK - 0.05),
  scurry(LEAVE + 0.16, LEAVE + 0.95),
);
const place = (at) => {
  if (at < REACH) return [valueAt(walk.x, at), FLOOR + valueAt(bounce, at)];
  if (at < SNAP) {
    const [x, y] = hangs(at);
    const start = Math.min(1, (at - REACH) / 0.2);
    const pull = valueAt(
      [
        [TUG, 0],
        [TUG + 0.2, -1.4, "out"],
        [TUG + 0.42, 0, "sway"],
        [TUG + 0.6, 0],
        [TUG + 0.86, -2.2, "out"],
        [SNAP, -2.4],
      ],
      at,
    );
    return [
      BASE - 2.4 + (x - BASE + 2.4) * start + pull,
      FLOOR + (y - FLOOR) * start,
    ];
  }
  const hop = valueAt(
    sequence(
      [[0, 0]],
      [
        [LEAVE + 0.95, 0],
        [LEAVE + 1.1, -5, "throw"],
        [LEAVE + 1.4, 26, "drop"],
      ],
    ),
    at,
  );
  return [valueAt(walk.leave, at), FLOOR + valueAt(bounce, at) + hop];
};

const legs = (from, to, phase) =>
  Array.from({ length: Math.round((to - from) * 9) }, (_, step) => [
    [from + step / 9, phase * 34],
    [from + (step + 0.5) / 9, -phase * 34],
  ]).flat();
const run = (phase) =>
  sequence(
    [[0, 0]],
    legs(DASH, DASH + 0.46, phase),
    [[DASH + 0.5, 0]],
    legs(DASH + 0.62, STALK - 0.05, phase),
    [[STALK, 0]],
  );
const flee = (phase) =>
  sequence([[LEAVE + 0.14, 0]], legs(LEAVE + 0.16, LEAVE + 1.3, phase));

/** No grain flies higher: the app cuts off everything above the stage. */
const CEILING = 4.2;
/** Seeds that the whip throws out: up, onto something, and to the ground. */
const seed = (at, far, ...ways) => {
  const [x0, y0] = onEar(at, far);
  const tracks = [];
  let [start, from] = [at, [x0, y0]];
  for (const [seconds, x, y, height] of ways) {
    tracks.push(
      arc(
        [start, ...from],
        [start + seconds, x, y],
        Math.min(height, Math.min(from[1], y) - CEILING),
      ),
    );
    [start, from] = [start + seconds, [x, y]];
  }
  const turn = (ways.at(-1)[1] > x0 ? 1 : -1) * 260;
  return {
    x: sequence([[0, x0]], ...tracks.map(({ x }) => x)),
    y: sequence([[0, y0]], ...tracks.map(({ y }) => y), [
      [END - 1.5, FLOOR + 0.4],
      [END - 1.05, FLOOR + 12, "in"],
    ]),
    r: [
      [0, 0],
      [at, 0],
      [start, turn, "linear"],
    ],
    o: [
      [0, 0],
      [at, 1, "cut"],
    ],
  };
};
const HEAD = [STAND - 2, FLOOR - 13.6];
const GROUND = FLOOR + 0.4;

export default {
  scene: "mouse",
  seconds: END,
  prefix: "harvest",
  floor: FLOOR,
  parts: {
    bank: {},
    "stem-a": { pin: ROOT },
    "stem-b": { in: "stem-a", pin: [0, -PIECE] },
    "stem-c": { in: "stem-b", pin: [0, -PIECE] },
    "stem-d": { in: "stem-c", pin: [0, -PIECE] },
    "stem-e": { in: "stem-d", pin: [0, -PIECE] },
    ear: { in: "stem-e", pin: [0, -PIECE + 0.4] },
    mouse: {},
    tail: { in: "mouse", pin: [-2.8, -1.9] },
    "tail-tip": { in: "tail", pin: [-6.4, 0] },
    "hind-far": { in: "mouse", pin: [2, -2.4] },
    "arm-far": { in: "mouse", pin: [7.6, -2.8] },
    hind: { in: "mouse", pin: [0.8, -2.4] },
    arm: { in: "mouse", pin: [6.6, -2.7] },
    head: { in: "mouse", pin: [8, -5.6] },
    "ear-far": { in: "side", pin: [0.2, -3] },
    side: { in: "head" },
    "ear-near": { in: "side", pin: [-1.8, -2.4] },
    eye: { in: "side", pin: [2.3, -1.1] },
    front: { in: "head", pin: [0.4, -0.4] },
    eyes: { in: "front", pin: [0, -1.3] },
    crown: { in: "head", pin: [0.2, -5] },
    grain: { in: "arm", pin: [0.6, 3] },
    "seed-a": {},
    "seed-b": {},
    "seed-c": {},
    "seed-d": {},
    "seed-e": {},
    "seed-f": {},
    "seed-g": {},
  },
  poses: {
    // The set comes up and goes down like the scenery of a paper theatre.
    bank: {
      y: [
        [0, 26],
        [0.05, 26],
        [0.75, 0, "out"],
        [END - 1.55, 0],
        [END - 0.98, 28, "in"],
      ],
    },
    "stem-a": {
      r: joints[0],
      y: [
        [0, 40],
        [0.15, 40],
        [0.7, 0, "out"],
        [END - 1.65, 0],
        [END - 1, 42, "in"],
      ],
    },
    "stem-b": { r: joints[1] },
    "stem-c": { r: joints[2] },
    "stem-d": { r: joints[3] },
    "stem-e": { r: joints[4] },
    ear: { r: nod },

    mouse: {
      xy: place,
      r: [
        [0, 0],
        [REACH - 0.34, 0],
        [REACH - 0.3, 3],
        [REACH + 0.02, -86, "sway"],
        [TOP, -92],
        [BEND, -93],
        [BEND + 0.7, -78, "sway"],
        [DOWN - 0.3, -98, "sway"],
        [DOWN, -92, "sway"],
        [DOWN + 0.22, -82, "out"],
        [DOWN + 0.6, -88, "sway"],
        [TUG, -88],
        [TUG + 0.2, -99, "out"],
        [TUG + 0.42, -86, "sway"],
        [TUG + 0.6, -84],
        [TUG + 0.86, -106, "out"],
        [SNAP, -108],
        [SNAP + 0.16, -122, "out"],
        [SNAP + 0.5, -88, "sway"],
        [LEAVE - 0.24, -88],
        [LEAVE, 4, "sway"],
        [LEAVE + 0.2, 0, "sway"],
        [LEAVE + 0.95, 0],
        [LEAVE + 1.1, -24, "out"],
        [LEAVE + 1.4, 40, "sway"],
      ],
      s: [
        [0, 1],
        [PEEK, 1],
        [DASH - 0.18, 1],
        [DASH - 0.02, [0.93, 1.05], "sway"],
        [DASH + 0.12, [1.07, 0.95], "out"],
        [DASH + 0.46, 1, "sway"],
        [REACH - 0.4, 1],
        [REACH - 0.2, [0.93, 1.06], "sway"],
        [REACH + 0.05, 1, "out"],
        // Pulls itself up, long and short.
        ...PULLS.flatMap((at) => [
          [at, 1],
          [at + 0.1, [1.12, 0.93], "out"],
          [at + 0.3, [0.96, 1.03], "sway"],
        ]),
        [TOP + 0.1, 1, "sway"],
        [DOWN, 1],
        [DOWN + 0.08, [0.88, 1.1], "out"],
        [DOWN + 0.28, [1.05, 0.97], "sway"],
        [DOWN + 0.5, 1, "sway"],
        [SNAP, 1],
        [SNAP + 0.74, 1],
        [SNAP + 0.8, [0.84, 1.12], "out"],
        [SNAP + 1, 1, "sway"],
        [LAST, 1],
        [LAST + 0.07, [0.87, 1.1], "out"],
        [LAST + 0.34, 1, "spring"],
        [LEAVE + 0.02, 1],
        [LEAVE + 0.16, [0.9, 1.08], "sway"],
        [LEAVE + 0.3, [1.08, 0.95], "out"],
        [LEAVE + 0.95, 1, "sway"],
      ],
    },
    head: {
      r: sequence(
        // It sniffs twice before it dares.
        [
          [0, 0],
          [PEEK + 0.2, 0],
          [PEEK + 0.28, -9, "out"],
          [PEEK + 0.42, 2, "sway"],
          [PEEK + 0.5, -8, "out"],
          [PEEK + 0.66, 0, "sway"],
          [DASH + 0.46, 0],
          [DASH + 0.52, -8, "out"],
          [DASH + 0.62, 0, "sway"],
        ],
        // Up there.
        [
          [STALK, 0],
          [STALK + 0.1, -34, "out"],
          [REACH - 0.24, -34],
          [REACH + 0.04, 6, "sway"],
          [TOP, 10],
          [TOP + 0.1, 92, "out"],
          [BEND + 0.28, 92],
          [BEND + 0.4, 124, "out"],
          [DOWN - 0.1, 104, "sway"],
          [DOWN + 0.3, 88, "sway"],
          [DOWN + 0.55, 88],
          [DOWN + 0.65, 128, "out"],
          [DOWN + 0.98, 128],
          [DOWN + 1.06, 88, "out"],
          [TUG - 0.1, 88],
          [TUG, 104, "out"],
          [TUG + 0.2, 96],
          [TUG + 0.42, 108, "sway"],
          [TUG + 0.86, 92, "out"],
          [SNAP, 92],
          [SNAP + 0.16, 78, "out"],
          [SNAP + 0.5, 60, "sway"],
          [SNAP + 0.76, 60],
          [SNAP + 0.84, 108, "out"],
          [SNAP + 1, 88, "sway"],
          [LAST, 88],
          [LAST + 0.08, 102, "out"],
          [LAST + 0.4, 88, "sway"],
          [LEAVE - 0.26, 88],
          [LEAVE, 0, "sway"],
        ],
      ),
    },
    ...cards([
      [TOP + 0.08, "front"],
      [BEND + 0.32, "side"],
      [DOWN + 1.02, "front"],
      [TUG - 0.12, "side"],
      [SNAP + 0.98, "front"],
      [LEAVE - 0.2, "side"],
    ]),
    eye: {
      s: [
        [0, 1],
        ...blink(1.12),
        ...blink(STALK + 0.3),
        [BEND + 0.2, 1],
        [BEND + 0.3, 1.4, "out"],
        [DOWN, 1.4],
        [DOWN + 0.2, 1, "sway"],
        [SNAP, 1],
        [SNAP + 0.05, 1.4, "out"],
        [SNAP + 0.7, 1.4],
        [SNAP + 0.78, [1.2, 0.12], "out"],
        [SNAP + 1, 1, "out"],
      ],
    },
    eyes: {
      s: [
        [0, 1],
        [TOP + 0.2, 1],
        [TOP + 0.32, 1.3, "out"],
        [BEND, 1.3],
        ...blink(DOWN + 1.12),
        ...blink(DOWN + 1.34).slice(1),
        [LAST - 0.02, 1],
        [LAST + 0.04, [1.15, 0.12], "out"],
        [LAST + 0.34, [1.15, 0.12]],
        [LAST + 0.42, 1.1, "out"],
        ...blink(LAST + 0.85),
        [LAST + 1.05, 1],
      ],
    },
    "ear-near": {
      r: [
        [0, 0],
        [BEND, 0],
        [BEND + 0.3, -14, "out"],
        [DOWN + 0.4, 0, "sway"],
        [SNAP, 0],
        [SNAP + 0.1, -22, "out"],
        [SNAP + 1.2, 0, "sway"],
        [LEAVE, 0],
        [LEAVE + 0.3, -20, "out"],
      ],
    },
    "ear-far": {
      r: [
        [0, 0],
        [BEND, 0],
        [BEND + 0.34, -10, "out"],
        [DOWN + 0.5, 0, "sway"],
        [SNAP, 0],
        [SNAP + 0.12, -18, "out"],
        [SNAP + 1.2, 0, "sway"],
        [LEAVE, 0],
        [LEAVE + 0.32, -16, "out"],
      ],
    },
    // Down when it hangs, along the ground when it stands.
    tail: {
      r: [
        [0, 6],
        [REACH - 0.3, 6],
        [REACH + 0.1, 60, "sway"],
        [REACH + 0.6, 14, "sway"],
        [DOWN - 0.4, 8],
        [DOWN + 0.1, 74, "sway"],
        [SNAP + 0.1, 92, "out"],
        [SNAP + 0.6, 74, "sway"],
        [LEAVE - 0.24, 74],
        [LEAVE, 4, "sway"],
      ],
    },
    "tail-tip": {
      r: [
        [0, 14],
        [REACH, 14],
        [REACH + 0.6, -16, "sway"],
        [DOWN, -16],
        [DOWN + 0.4, 18, "sway"],
        [LEAVE - 0.2, 18],
        [LEAVE, 8, "sway"],
      ],
    },
    hind: {
      r: sequence(
        run(1),
        [
          [REACH - 0.3, 0],
          [REACH, 66, "sway"],
          ...PULLS.flatMap((at) => [
            [at + 0.12, 66],
            [at + 0.28, 30, "sway"],
          ]),
          [BEND, 40],
          [BEND + 0.4, 74, "sway"],
          [BEND + 0.75, 40, "sway"],
          [DOWN - 0.1, 84, "sway"],
          [LEAVE - 0.24, 84],
          [LEAVE, 0, "sway"],
        ],
        flee(1),
      ),
    },
    "hind-far": {
      r: sequence(
        run(-1),
        [
          [REACH - 0.3, 0],
          [REACH, 66, "sway"],
          ...PULLS.flatMap((at) => [
            [at + 0.18, 60],
            [at + 0.36, 24, "sway"],
          ]),
          [BEND, 34],
          [BEND + 0.55, 80, "sway"],
          [BEND + 0.95, 40, "sway"],
          [DOWN - 0.05, 84, "sway"],
          [LEAVE - 0.24, 84],
          [LEAVE, 0, "sway"],
        ],
        flee(-1),
      ),
    },
    arm: {
      r: sequence(
        run(-0.9),
        [
          [STALK + 0.2, 0],
          [REACH - 0.24, 0],
          [REACH - 0.04, -26, "out"],
          ...PULLS.flatMap((at) => [
            [at - 0.06, -4],
            [at + 0.06, -44, "out"],
            [at + 0.26, -4, "sway"],
          ]),
          [TOP, -10],
          [TUG, -10],
          [TUG + 0.2, -24, "out"],
          [SNAP, -20],
          [SNAP + 0.16, -66, "out"],
          [SNAP + 0.5, -14, "sway"],
          [LEAVE - 0.24, -14],
          [LEAVE, 0, "sway"],
        ],
        flee(-0.9),
      ),
    },
    "arm-far": {
      r: sequence(
        run(0.9),
        [
          [STALK + 0.2, 0],
          [REACH - 0.24, 0],
          [REACH, -34, "out"],
          ...[REACH + 0.3, REACH + 0.7, REACH + 1.08].flatMap((at) => [
            [at - 0.06, -8],
            [at + 0.06, -46, "out"],
            [at + 0.24, -8, "sway"],
          ]),
          [TOP, -16],
          [SNAP, -22],
          [SNAP + 0.2, -74, "out"],
          [SNAP + 0.56, -20, "sway"],
          [LEAVE - 0.24, -20],
          [LEAVE, 0, "sway"],
        ],
        flee(0.9),
      ),
    },
    grain: {
      o: [
        [0, 0],
        [SNAP, 1, "cut"],
      ],
      r: [
        [0, 0],
        [SNAP, 0],
        [SNAP + 0.5, 0],
        [LEAVE - 0.2, 0],
        [LEAVE, -70, "sway"],
      ],
    },
    // The last one takes its time.
    crown: {
      o: [
        [0, 0],
        [LAST - 0.36, 1, "cut"],
      ],
      y: [
        [0, -20],
        [LAST - 0.36, -20],
        [LAST, 0, "drop"],
      ],
      r: [
        [0, 0],
        [LAST - 0.36, -140],
        [LAST, -84, "linear"],
        [LAST + 0.1, -96, "out"],
        [LAST + 0.4, -88, "sway"],
      ],
    },
    "seed-a": seed(
      SNAP + 0.2,
      6,
      [0.6, HEAD[0] + 2, HEAD[1], 3],
      [0.42, STAND + 12, GROUND, 4],
    ),
    "seed-b": seed(
      SNAP + 0.24,
      8,
      [0.6, BASE - 25, GROUND, 4],
      [0.24, BASE - 30, GROUND, 2],
    ),
    "seed-c": seed(
      SNAP + 0.16,
      9,
      [0.84, STAND + 22, GROUND, 6],
      [0.26, STAND + 28, GROUND, 2.4],
    ),
    "seed-d": seed(
      SNAP + 0.26,
      8,
      [0.62, HEAD[0] - 1, HEAD[1], 3.4],
      [0.5, STAND - 15, GROUND, 5],
    ),
    "seed-e": seed(SNAP + 0.22, 3, [0.74, BASE + 5, GROUND, 4.6]),
    "seed-f": seed(
      SNAP + 0.42,
      7,
      [0.7, STAND + 8, GROUND, 3],
      [0.2, STAND + 11, GROUND, 1.6],
    ),
    "seed-g": seed(
      SNAP + 0.38,
      4,
      [0.68, HEAD[0] + 1, HEAD[1], 2],
      [0.46, STAND + 17, GROUND, 6],
    ),
  },
  loose: {
    ear: { hz: 2.7, damping: 0.24, drag: 0.16, limit: 44, along: -90 },
    tail: { hz: 2.4, damping: 0.34, drag: 0.1, limit: 40, along: 180 },
    "tail-tip": { hz: 2, damping: 0.3, drag: 0.16, limit: 50, along: 180 },
    "ear-near": { hz: 3.4, damping: 0.3, drag: 0.16, along: -90 },
    "ear-far": { hz: 3, damping: 0.3, drag: 0.16, along: -90 },
  },
};
