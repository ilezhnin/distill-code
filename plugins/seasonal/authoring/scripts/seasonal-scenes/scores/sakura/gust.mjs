// A swallow flies against the gust and stays on the spot. The wind stops, he does not,
// and the glass chime rings. Then it swings back and rings once more.
import {
  arc,
  blink,
  cards,
  flap,
  over,
  shake,
  sequence,
} from "../../moves.mjs";

const END = 13;
const COME = 1.2;
const GUST = 1.95;
const STOP = 5.95;
const HIT = 6.32;
const DOWN = 6.78;
/** The chime comes back and strikes him. */
const AGAIN = 7.2;
const DAZED = 7.75;
const SHAKE = 9.45;
const WARY = 10.35;
const LEAVE = 11.05;
/** Under the edge, where nobody sees a thing. */
const AWAY = 62;
const FLOOR = 33.4;
const LEG = 3.2;

/** Where the thread is held above the stage. */
const HOLD = [214, -9];
const SAT = 184;

const dip = sequence(
  [
    [0, 0],
    [DOWN, 0],
    [DOWN + 0.07, 2, "out"],
    [DOWN + 0.28, 1.5, "sway"],
  ],
  [
    [AGAIN, 1.5],
    [AGAIN + 0.06, 3, "out"],
    [AGAIN + 0.34, 1.6, "sway"],
  ],
  [
    [SHAKE - 0.25, 1.6],
    [SHAKE, 0, "sway"],
    [LEAVE - 0.28, 0],
    [LEAVE - 0.03, 1.6, "sway"],
    [LEAVE + 0.06, -0.5, "out"],
    [LEAVE + 0.3, 0, "sway"],
  ],
);
const standing = dip
  .filter(([at]) => at >= DOWN && at <= LEAVE - 0.03)
  .map(([at, down, ease]) => [
    at,
    [1, Math.max(0.15, (LEG - down) / LEG)],
    ease,
  ]);

const flying = [
  [0, 1],
  [DOWN + 0.34, 0, "cut"],
  [LEAVE - 0.03, 1, "cut"],
];
const beats = (late) => {
  const stroke = (from, to, count) =>
    flap(from + late, to + late, {
      beats: count,
      up: [1, -0.8],
      down: [0.94, 0.85],
    });
  return over(
    sequence(
      [[0, [1, -0.8]]],
      stroke(COME - 0.05, GUST + 0.2, 7),
      // The harder it blows, the harder he works.
      stroke(GUST + 0.2, STOP + 0.06, 38),
      [
        [STOP + 0.06 + late, [1, -0.8]],
        [STOP + 0.14 + late, [0.9, 0.9], "out"],
        [HIT + late, [0.86, 0.7]],
        [HIT + 0.05 + late, [1, -0.9], "out"],
        [DOWN + late, [1, -0.8]],
        [DOWN + 0.3 + late, [1, 0.5], "sway"],
      ],
      [
        [LEAVE - 0.03 + late, [1, 0.5]],
        [LEAVE + 0.03 + late, [1, -0.8], "out"],
      ],
      stroke(LEAVE + 0.03, LEAVE + 0.98, 9),
    ),
  );
};

/** Crossings of the stage from the right to the left, `[start, height, seconds]`, and
 * where the petal is when the wind stops: `[start, height, x, y, floor]`. */
function blown(passes, [start, height, x, y, floor], wave) {
  const track = {
    x: [[0, 380]],
    y: [[0, passes[0][1]]],
    r: [[0, 0]],
    s: [[0, [1, 1]]],
  };
  let turned = 0;
  const tumble = (from, to) => {
    turned -= 420 * (to - from);
    track.r.push([to, turned, "linear"]);
  };
  for (const [at, high, takes] of passes) {
    track.x.push([at, 380, "cut"], [at + takes, -16, "linear"]);
    track.y.push(
      [at, high, "cut"],
      [at + takes * 0.3, high + wave, "sway"],
      [at + takes * 0.66, high - wave * 0.8, "sway"],
      [at + takes, high + wave * 0.4, "sway"],
    );
    track.r.push([at, turned, "linear"]);
    tumble(at, at + takes);
  }
  // Caught in the air, it stands still for a moment and sinks in curves.
  track.x.push(
    [start, 380, "cut"],
    [STOP, x + 12, "linear"],
    [STOP + 0.4, x, "out"],
    [STOP + 1, x - 7, "sway"],
    [STOP + 1.6, x + 5, "sway"],
    [floor, x - 3, "sway"],
  );
  track.y.push(
    [start, height, "cut"],
    [STOP, y, "sway"],
    [STOP + 0.45, y - 1.5, "sway"],
    [floor, 42, "in"],
  );
  track.r.push([start, turned, "linear"]);
  tumble(start, STOP);
  track.r.push(
    [STOP + 0.6, turned - 60, "out"],
    [STOP + 1.3, turned - 20, "sway"],
    [floor, turned - 70, "sway"],
  );
  track.s = track.r.map(([at, , ease], index) => [
    at,
    [1, index % 2 ? 0.55 : 1],
    ease === "cut" ? "cut" : "sway",
  ]);
  return track;
}

/** The wind itself, `[start, height]` for every time it crosses the stage. */
const streak = (runs) => ({
  x: sequence(
    [[0, 380]],
    ...runs.map(([at]) => [
      [at, 380, "cut"],
      [at + 0.7, -70, "linear"],
    ]),
  ),
  y: sequence(
    [[0, 0]],
    ...runs.map(([at, high]) => [
      [at, high, "cut"],
      [at + 0.36, high - 2, "sway"],
      [at + 0.7, high + 1.6, "sway"],
    ]),
  ),
  o: sequence(
    [[0, 0]],
    ...runs.map(([at]) => [
      [at, 0],
      [at + 0.16, 0.9],
      [at + 0.5, 0.9],
      [at + 0.68, 0],
    ]),
  ),
});

/** Petals that settle on his head, and fly off when he shakes. */
const settle = (at, [x, turn], [far, height]) => {
  const off = SHAKE + 0.16 + Math.abs(x) * 0.05;
  const throwOff = arc([off, x, 0], [off + 0.62, far, 30], height);
  return {
    o: [
      [0, 0],
      [at - 1.1, 1, "cut"],
      [off + 0.6, 0, "cut"],
    ],
    x: sequence(
      [
        [0, x + 5],
        [at - 1.1, x + 5],
        [at - 0.76, x - 5, "sway"],
        [at - 0.36, x + 3.5, "sway"],
        [at, x, "sway"],
      ],
      throwOff.x,
    ),
    y: sequence(
      [
        [0, -26],
        [at - 1.1, -26],
        [at, 0, "linear"],
      ],
      throwOff.y,
    ),
    r: [
      [0, 40],
      [at - 1.1, 40],
      [at - 0.76, -30, "sway"],
      [at - 0.36, 24, "sway"],
      [at, turn, "sway"],
      [off, turn],
      [off + 0.6, turn + 260 * Math.sign(far), "linear"],
    ],
  };
};

export default {
  scene: "gust",
  seconds: END,
  prefix: "sakura",
  floor: FLOOR,
  parts: {
    chime: { pin: HOLD },
    strip: { in: "chime", pin: [0, 31] },
    ring: { in: "chime", pin: [0, 23] },
    "streak-a": {},
    "streak-b": {},
    bird: {},
    legs: { in: "bird", pin: [0, -LEG] },
    body: { in: "bird", pin: [0, -8.4] },
    "far-wing": { in: "body", pin: [1.8, -2.6] },
    tail: { in: "body", pin: [-7.4, 1.8] },
    "fork-far": { in: "tail" },
    "fork-near": { in: "tail" },
    head: { in: "body", pin: [4, -4.2] },
    side: { in: "head" },
    eye: { in: "side", pin: [2.7, -4.7] },
    front: { in: "head" },
    eyes: { in: "front", pin: [0.8, -4.4] },
    "worn-a": { in: "head", pin: [-0.4, -9] },
    "worn-b": { in: "head", pin: [2, -10.4] },
    "worn-c": { in: "head", pin: [0.6, -12] },
    wing: { in: "body", pin: [0.4, -2.2] },
    "wing-shut": { in: "wing" },
    "wing-open": { in: "wing" },
    "petal-a": {},
    "petal-b": {},
    "petal-c": {},
    "petal-d": {},
    "petal-e": {},
    "petal-f": {},
    "petal-g": {},
    "petal-h": {},
  },
  poses: {
    chime: {
      // It comes down while the scene fades in and goes up at its end.
      y: [
        [0, -37],
        [0.02, -37],
        [0.62, 2, "out"],
        [0.86, -0.8, "sway"],
        [1.05, 0, "sway"],
        [END - 1.55, 0],
        [END - 1.42, 1.6, "sway"],
        [END - 0.95, -39, "in"],
      ],
      r: [
        [0, 0],
        [0.6, 5, "sway"],
        [1.1, -3, "sway"],
        [GUST - 0.1, 0, "sway"],
        // The wind holds it to the left and lets it flutter.
        [GUST + 0.35, 25, "out"],
        [GUST + 0.7, 14, "sway"],
        [GUST + 1.1, 24, "sway"],
        [GUST + 1.4, 17, "sway"],
        [GUST + 1.9, 27, "sway"],
        [GUST + 2.3, 15, "sway"],
        [GUST + 2.8, 25, "sway"],
        [GUST + 3.2, 18, "sway"],
        [GUST + 3.7, 26, "sway"],
        [STOP, 22, "sway"],
        [HIT - 0.02, 4, "in"],
        [HIT + 0.17, -38, "out"],
        [HIT + 0.32, -35, "sway"],
        [AGAIN, 31, "in"],
        [AGAIN + 0.14, 22, "out"],
        [AGAIN + 0.62, -19, "sway"],
        [AGAIN + 1.2, 13, "sway"],
        [AGAIN + 1.8, -8, "sway"],
        [AGAIN + 2.4, 5, "sway"],
        [AGAIN + 3, 0, "sway"],
        // A last word when he has gone.
        [LEAVE + 0.1, 0],
        [LEAVE + 0.4, 6, "sway"],
        [LEAVE + 0.8, -4, "sway"],
      ],
    },
    "streak-a": streak([
      [GUST - 0.25, 9],
      [GUST + 0.85, 26],
      [GUST + 1.9, 7],
      [GUST + 2.75, 20],
    ]),
    "streak-b": streak([
      [GUST + 0.2, 19],
      [GUST + 1.3, 12],
      [GUST + 2.3, 28],
      [GUST + 3.2, 11],
    ]),
    // The sound, for those who do not hear it.
    ring: {
      o: [
        [0, 0],
        [HIT, 1, "cut"],
        [HIT + 0.2, 1],
        [HIT + 0.42, 0, "out"],
        [AGAIN, 1, "cut"],
        [AGAIN + 0.18, 1],
        [AGAIN + 0.38, 0, "out"],
      ],
      s: [
        [0, 0.5],
        [HIT, 0.7, "cut"],
        [HIT + 0.42, 1.15, "out"],
        [AGAIN - 0.01, 0.6, "cut"],
        [AGAIN + 0.38, 1, "out"],
      ],
    },
    bird: {
      x: [
        [0, 44],
        [COME, 44],
        [GUST + 0.15, 112, "sway"],
        [GUST + 0.6, 119, "out"],
        [GUST + 1.2, 101, "sway"],
        [GUST + 1.85, 122, "sway"],
        [GUST + 2.5, 104, "sway"],
        [GUST + 3.2, 124, "sway"],
        [GUST + 3.65, 113, "sway"],
        [STOP, 118, "sway"],
        // Nobody holds him any more.
        [STOP + 0.1, 118],
        [STOP + 0.21, 131, "in"],
        [HIT, 197, "linear"],
        [HIT + 0.05, 198.4, "out"],
        [DOWN, SAT, "linear"],
        [LEAVE, SAT],
        [LEAVE + 0.86, 42, "in"],
      ],
      y: [
        [0, AWAY],
        [COME, AWAY],
        [COME + 0.42, 25, "out"],
        [GUST + 0.2, 24.4, "sway"],
        [GUST + 0.6, 27.6, "sway"],
        [GUST + 1.2, 23.6, "sway"],
        [GUST + 1.85, 27.8, "sway"],
        [GUST + 2.5, 23.4, "sway"],
        [GUST + 3.2, 27.6, "sway"],
        [GUST + 3.65, 24.2, "sway"],
        [STOP, 25.4, "sway"],
        [HIT, 25, "sway"],
        [HIT + 0.12, 23.2, "throw"],
        [DOWN, FLOOR, "drop"],
        [LEAVE, FLOOR],
        [LEAVE + 0.26, 24, "out"],
        [LEAVE + 0.5, 25, "sway"],
        [LEAVE + 0.86, AWAY, "in"],
      ],
      r: [
        [0, -22],
        [COME, -22],
        [COME + 0.44, 3, "sway"],
        [GUST + 0.2, 6, "sway"],
        [GUST + 0.6, 15, "sway"],
        [GUST + 1.2, 3, "sway"],
        [GUST + 1.85, 16, "sway"],
        [GUST + 2.5, 2, "sway"],
        [GUST + 3.2, 17, "sway"],
        [GUST + 3.65, 6, "sway"],
        [STOP, 14, "sway"],
        [STOP + 0.1, 14],
        [HIT, 6, "sway"],
        [HIT + 0.06, -14, "out"],
        [DOWN, -34, "linear"],
        [DOWN + 0.1, -10, "out"],
        [DOWN + 0.32, -15, "sway"],
        [SHAKE - 0.25, -15],
        [SHAKE, 0, "sway"],
        [LEAVE - 0.2, 0],
        [LEAVE + 0.1, 13, "sway"],
        [LEAVE + 0.5, 0, "sway"],
        [LEAVE + 0.86, -28, "in"],
      ],
      s: over([
        [0, [1, 1]],
        [LEAVE - 0.24, [1, 1]],
        [LEAVE - 0.1, [-1, 1], "sway"],
      ]),
    },
    legs: {
      y: dip,
      s: sequence(
        [
          [0, [1, 0.2]],
          [HIT, [1, 0.2]],
          [HIT + 0.2, [1, 1.1], "out"],
        ],
        standing,
        [
          [LEAVE + 0.06, [1, 1.1], "out"],
          [LEAVE + 0.3, [1, 0.2], "sway"],
        ],
      ),
    },
    body: {
      y: dip,
      s: [
        [0, 1],
        [STOP + 0.06, 1],
        [HIT - 0.01, [1.12, 0.92], "in"],
        [HIT + 0.05, [0.78, 1.18], "out"],
        [HIT + 0.24, 1, "sway"],
        [DOWN, 1],
        [DOWN + 0.07, [1.14, 0.84], "out"],
        [DOWN + 0.28, [0.97, 1.04], "sway"],
        [DOWN + 0.4, 1, "sway"],
        [AGAIN, 1],
        [AGAIN + 0.06, [1.12, 0.84], "out"],
        [AGAIN + 0.32, 1, "sway"],
        [LEAVE - 0.26, 1],
        [LEAVE - 0.03, [1.08, 0.9], "sway"],
        [LEAVE + 0.08, [0.95, 1.05], "out"],
        [LEAVE + 0.4, 1, "sway"],
      ],
      r: sequence(
        [[0, 0]],
        shake(DAZED - 0.4, DAZED + 1.3, {
          hz: 0.9,
          amount: 5,
          grow: 0.3,
          fade: 0.5,
        }),
        shake(SHAKE, SHAKE + 0.85, {
          hz: 8.5,
          amount: 8,
          grow: 0.2,
          fade: 0.35,
        }),
      ),
    },
    head: {
      r: sequence(
        [
          [0, 10],
          [COME + 0.4, 10],
          [GUST + 0.3, -4, "sway"],
          [GUST + 0.7, 8, "sway"],
          [GUST + 1.2, -8, "sway"],
          [GUST + 1.85, 7, "sway"],
          [GUST + 2.5, -9, "sway"],
          [GUST + 3.2, 7, "sway"],
          [STOP, -2, "sway"],
          [HIT, -8],
          [HIT + 0.05, 20, "out"],
          [HIT + 0.3, -14, "sway"],
          [DOWN + 0.08, 16, "out"],
          [DOWN + 0.3, 6, "sway"],
          [AGAIN, 6],
          [AGAIN + 0.06, 34, "out"],
          [AGAIN + 0.32, 8, "sway"],
        ],
        shake(DAZED - 0.3, DAZED + 1.4, {
          hz: 0.9,
          amount: -11,
          grow: 0.3,
          fade: 0.6,
        }),
        shake(SHAKE, SHAKE + 0.9, {
          hz: 8.5,
          amount: -15,
          grow: 0.2,
          fade: 0.35,
        }),
        // He looks up at that thing and would rather go the other way.
        [
          [WARY, 0],
          [WARY + 0.1, -17, "out"],
          [WARY + 0.46, -17],
          [WARY + 0.56, 0, "out"],
        ],
      ),
      y: [
        [0, 0],
        [AGAIN, 0],
        [AGAIN + 0.06, 2.2, "out"],
        [AGAIN + 0.36, 0.6, "sway"],
        [8.1, 0.6],
        [8.16, 1.7, "out"],
        [8.4, 0.9, "sway"],
        [8.58, 0.9],
        [8.64, 2, "out"],
        [8.9, 1.2, "sway"],
        [9.02, 1.2],
        [9.08, 2.3, "out"],
        [9.3, 1.4, "sway"],
        [SHAKE, 0, "sway"],
      ],
    },
    ...cards([
      [DAZED, "front"],
      [WARY - 0.1, "side"],
    ]),
    eye: {
      s: [
        [0, 1],
        [GUST + 0.2, 1],
        [GUST + 0.34, [1.25, 0.4], "out"],
        [STOP, [1.25, 0.4]],
        [STOP + 0.08, 1.5, "out"],
        [HIT, 1.5],
        [HIT + 0.04, [1.3, 0.12], "out"],
        [DAZED, [1.3, 0.12]],
        [WARY - 0.1, 1, "cut"],
        ...blink(WARY + 0.24),
      ],
    },
    eyes: {
      s: [
        [0, [1.2, 0.14]],
        [DAZED + 0.35, [1.2, 0.14]],
        [DAZED + 0.45, 1, "out"],
        ...blink(DAZED + 0.8),
        ...blink(DAZED + 1.02),
        ...blink(SHAKE + 0.5),
      ],
    },
    "worn-a": settle(8.1, [-1, -14], [-26, 9]),
    "worn-b": settle(8.58, [0, 18], [22, 12]),
    "worn-c": settle(9.02, [-0.4, -6], [-12, 14]),
    "wing-shut": {
      o: flying.map(([at, shown, ease]) => [at, 1 - shown, ease]),
    },
    "wing-open": { o: flying, s: beats(0) },
    "far-wing": { o: flying, s: beats(0.02) },
    "fork-near": {
      r: [
        [0, -6],
        [GUST, -6],
        [GUST + 0.4, 4, "sway"],
        [STOP, 4],
        [STOP + 0.1, -10, "out"],
        [HIT + 0.06, -28, "out"],
        [DOWN + 0.5, -10, "sway"],
        [SHAKE, 0, "sway"],
        [LEAVE, 0],
        [LEAVE + 0.1, -12, "out"],
      ],
    },
    "fork-far": {
      r: [
        [0, 6],
        [GUST, 6],
        [GUST + 0.4, -2, "sway"],
        [STOP, -2],
        [STOP + 0.1, 8, "out"],
        [HIT + 0.06, 26, "out"],
        [DOWN + 0.5, 10, "sway"],
        [SHAKE, 0, "sway"],
        [LEAVE, 0],
        [LEAVE + 0.1, 12, "out"],
      ],
    },

    "petal-a": blown(
      [
        [GUST - 0.1, 12, 1.25],
        [GUST + 2, 22, 1.15],
      ],
      [STOP - 0.72, 8, 172, 10, 8.4],
      5,
    ),
    "petal-b": blown(
      [
        [GUST + 0.1, 24, 1.1],
        [GUST + 1.75, 9, 1.2],
      ],
      [STOP - 0.95, 20, 96, 19, 8.6],
      -5,
    ),
    "petal-c": blown(
      [
        [GUST + 0.3, 6, 1.2],
        [GUST + 2.3, 16, 1.1],
      ],
      [STOP - 0.5, 14, 236, 12, 8.2],
      6,
    ),
    "petal-d": blown(
      [
        [GUST + 0.55, 18, 1.05],
        [GUST + 1.95, 27, 1.05],
      ],
      [STOP - 0.86, 12, 128, 8, 8.7],
      -6,
    ),
    "petal-e": blown(
      [
        [GUST + 0.75, 11, 1.2],
        [GUST + 2.4, 7, 1.15],
      ],
      [STOP - 0.36, 24, 262, 20, 8.3],
      5,
    ),
    "petal-f": blown(
      [
        [GUST + 1, 26, 1.1],
        [GUST + 2.7, 19, 0.95],
      ],
      [STOP - 0.24, 9, 300, 9, 8.3],
      -4,
    ),
    "petal-g": blown(
      [
        [GUST + 0.9, 15, 1.1],
        [GUST + 2.3, 12, 1],
      ],
      [STOP - 0.6, 26, 74, 23, 8.1],
      5,
    ),
    "petal-h": blown(
      [
        [GUST + 1.4, 21, 1.05],
        [GUST + 2.85, 24, 0.95],
      ],
      [STOP - 0.12, 17, 330, 16, 8.1],
      -5,
    ),
  },
  loose: {
    tail: { hz: 3, damping: 0.32, drag: 0.1, limit: 30, along: 170 },
    strip: {
      hz: 2.2,
      damping: 0.24,
      drag: 0.3,
      limit: 70,
      along: 90,
      hangs: true,
    },
  },
};
