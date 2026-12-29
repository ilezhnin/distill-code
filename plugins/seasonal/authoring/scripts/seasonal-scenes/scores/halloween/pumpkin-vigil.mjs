// A pumpkin lights itself, a moth tickles its nose, and the sneeze puts the candle out.
import {
  arc,
  bits,
  blink,
  flap,
  shake,
  sequence,
  valueAt,
} from "../../moves.mjs";
import { clamp, flight, lean } from "./lib/flight.mjs";

const END = 14.2;
const SPROUT = 0.35;
const HEAVE = 1.02;
const OUT = 1.5;
const LIGHT = 2.2;
const MOTH = 2.9;
const LAND = 5.15;
const ITCH = 5.85;
/** Ah, ah, and the long moment before the third one. */
const AH = 6.35;
const AAH = 6.9;
const CHOO = 7.55;
const CLAP = 8.15;
const RELIGHT = 9.65;
const BACK = 10;
const PERCH = 11.2;
const LEAVE = 12.1;
const LIFT = 12.4;

const X = 138;
/** Where it stands after the recoil. */
const SKID = 133.6;
const FLOOR = 32.4;
const UNDER = 64;

/** The candle: it takes two tries, flickers, and takes two tries again. */
const flame = [
  [0, 0],
  [LIGHT, 0],
  [LIGHT + 0.05, 0.6, "out"],
  [LIGHT + 0.14, 0.08, "in"],
  [LIGHT + 0.32, 0.08],
  [LIGHT + 0.38, 0.85, "out"],
  [LIGHT + 0.48, 0.4],
  [LIGHT + 0.64, 1, "out"],
  [3.4, 0.86],
  [3.9, 0.98],
  [4.5, 0.85],
  [5, 0.96],
  [5.6, 0.86],
  [6.1, 0.94],
  [AH + 0.12, 1],
  [AH + 0.35, 0.8],
  [AAH + 0.3, 1],
  [CHOO + 0.03, 1],
  [CHOO + 0.1, 0, "in"],
  [RELIGHT, 0],
  [RELIGHT + 0.05, 0.55, "out"],
  [RELIGHT + 0.15, 0.06, "in"],
  [RELIGHT + 0.36, 0.06],
  [RELIGHT + 0.44, 1, "out"],
  [10.6, 0.86],
  [11.1, 0.97],
  [11.7, 0.86],
  [LEAVE, 0.95],
  [LEAVE + 0.5, 0.8],
  [LEAVE + 0.8, 0, "in"],
];
const scaled = (track, from, to) =>
  track.map(([at, value, ease]) => [
    at,
    +(from + (to - from) * value).toFixed(3),
    ease,
  ]);

const come = flight([
  [MOTH, 41, 54],
  [3.1, 45, 32],
  [3.35, 54, 17],
  [3.7, 75, 11],
  [4, 96, 15],
  [4.3, 119, 11.1],
  [4.55, 146, 10.8],
  [4.77, 162, 14],
  [4.95, 157, 21],
  [LAND, X + 0.2, 23.8],
]);
const blown = arc([CHOO + 0.03, X + 1, 23.6], [CHOO + 0.85, 216, 52], 11);
const back = flight([
  [BACK, 216, 54],
  [10.2, 212, 32],
  [10.45, 199, 17],
  [10.65, 184, 19],
  [10.9, 163, 10.7],
  [PERCH, SKID + 6.2, 11],
]);
const off = flight([
  [LIFT, SKID + 6.2, 11],
  [LIFT + 0.18, 130, 10.3],
  [LIFT + 0.42, 104, 14],
  [LIFT + 0.64, 78, 10.5],
  [LIFT + 0.82, 55, 19],
  [LIFT + 0.98, 42, 50],
]);
/** Where the moth is. While it sits it goes where the nose goes. */
const moth = {
  x: (at) =>
    at < LAND
      ? come.x(at)
      : at < CHOO
        ? valueAt(tread.x, at)
        : at < BACK
          ? valueAt(blown.x, at)
          : at < LIFT
            ? back.x(at)
            : off.x(at),
  y: (at) =>
    at < LAND
      ? come.y(at)
      : at < CHOO
        ? valueAt(tread.y, at)
        : at < BACK
          ? valueAt(blown.y, at)
          : at < LIFT
            ? back.y(at)
            : off.y(at),
};
const tread = {
  x: sequence(
    [[LAND, X + 0.2]],
    [
      [5.6, X + 0.2],
      [5.7, X + 1.4, "out"],
      [ITCH, X + 1.4],
      [ITCH + 0.1, X - 1, "out"],
      [6.15, X - 1],
      [6.25, X + 0.4, "out"],
      [AH, X + 0.4],
      [AH + 0.15, X - 0.4],
      [AH + 0.4, X + 0.4],
      [AAH, X + 0.4],
      [AAH + 0.3, X - 1.2],
      [CHOO, X - 1.4],
    ],
  ),
  y: sequence(
    [[LAND, 23.8]],
    [
      [LAND + 0.08, 24.4, "out"],
      [LAND + 0.3, 23.8],
      [AH, 23.8],
      [AH + 0.15, 23.1],
      [AH + 0.4, 23.8],
      [AAH, 23.8],
      [AAH + 0.3, 22],
      [CHOO, 21.9],
    ],
  ),
};
/** The candle leans to where the pumpkin looks. */
const gaze = (at) =>
  clamp((moth.x(at - 0.12) - (at < CHOO ? X : SKID)) / 24, 1);
const during = (at, from, to) =>
  Math.min(1, Math.max(0, (at - from) / 0.15)) *
  Math.min(1, Math.max(0, (to - at) / 0.15));

const shown = (...spans) =>
  sequence(
    [[0, 0]],
    ...spans.map(([on, end]) => [
      [on, 1, "cut"],
      [end, 0, "cut"],
    ]),
  );
const fire = { o: flame };
/** Smoke that finds its way out under the lid, curls up and is gone below the edge of the stage. */
const puff = (start, x, drift, size, long = 1.9) => ({
  x: [
    [0, x],
    [start, x],
    [start + long * 0.3, x + drift, "sway"],
    [start + long * 0.65, x - drift * 0.4, "sway"],
    [start + long, x + drift * 1.3, "sway"],
  ],
  y: [
    [0, 15.5],
    [start, 15.5],
    [start + long, 1.5 + 6.3 * size, "linear"],
  ],
  s: [
    [0, 0.2],
    [start, 0.2],
    [start + long, size, "out"],
  ],
  r: [
    [0, 0],
    [start, -14],
    [start + long * 0.5, 10, "sway"],
    [start + long, -8, "sway"],
  ],
  o: [
    [0, 0],
    [start, 0],
    [start + 0.15, 0.85, "out"],
    [start + long * 0.55, 0.7],
    [start + long, 0],
  ],
});
/** A spark flies in an arc and goes out before it comes down. */
const spark = (start, [x0, y0], [x1, y1], height, long) => {
  const way = arc([start, x0, y0], [start + long, x1, y1], height);
  return {
    x: way.x,
    y: way.y,
    o: [
      [start - 0.01, 0],
      [start, 1, "cut"],
      [start + long * 0.6, 1],
      [start + long, 0],
    ],
  };
};
const both = (first, second) =>
  Object.fromEntries(
    ["x", "y", "o"].map((axis) => [
      axis,
      sequence(
        [[0, axis === "o" ? 0 : first[axis][0][1]]],
        first[axis],
        second[axis],
      ),
    ]),
  );

export default {
  scene: "pumpkin-vigil",
  seconds: END,
  prefix: "halloween",
  parts: {
    light: {},
    "smoke-a": {},
    "smoke-b": {},
    "smoke-c": {},
    jack: {}, // pinned under the middle of its foot
    wick: { in: "jack", pin: [0, -16.2] },
    dusk: { in: "jack" },
    calm: { in: "jack" },
    "calm-fire": { in: "calm" },
    itch: { in: "jack", pin: [0, 0] },
    "itch-fire": { in: "itch" },
    shock: { in: "jack", pin: [0, -12.2] },
    "glow-worms": { in: "shock" },
    mouth: { in: "jack", pin: [0, -5.6] },
    "mouth-fire": { in: "mouth" },
    lid: { in: "jack", pin: [0, -16.4] },
    "lid-dusk": { in: "lid" },
    heap: { pin: [X, 31.2] },
    "clod-a": {},
    "clod-b": {},
    "clod-c": {},
    "clod-d": {},
    "spark-a": {},
    "spark-b": {},
    "spark-c": {},
    "spark-d": {},
    moth: {},
    "moth-left": { in: "moth", pin: [-0.8, -0.7] },
    "moth-right": { in: "moth", pin: [0.8, -0.7] },
    feelers: { in: "moth", pin: [0, -2.6] },
  },
  poses: {
    light: {
      x: [
        [0, X],
        [CHOO, X],
        [CHOO + 0.3, SKID],
      ],
      y: [
        [0, FLOOR],
        [LEAVE, FLOOR],
        [LEAVE + 0.8, FLOOR + 14, "in"],
      ],
      s: scaled(flame, 0.82, 1),
      o: flame,
    },
    heap: {
      y: sequence(
        [
          [0, 14],
          [0.08, 14],
          [SPROUT, 0, "out"],
        ],
        [
          [HEAVE, 0],
          [HEAVE + 0.1, -1.6, "out"],
          [HEAVE + 0.4, -0.6, "sway"],
          [OUT + 0.02, -0.6],
          [OUT + 0.14, -2, "out"],
          [OUT + 0.4, 0, "sway"],
        ],
        [
          [LEAVE + 0.85, 0],
          [LEAVE + 1.2, 14, "in"],
        ],
      ),
      s: [
        [0, [0.7, 1]],
        [SPROUT, [0.7, 1]],
        [HEAVE, [0.75, 1]],
        [HEAVE + 0.12, 1, "out"],
      ],
    },

    jack: {
      x: [
        [0, X],
        [CHOO + 0.02, X],
        [CHOO + 0.3, SKID, "out"],
      ],
      y: sequence(
        [
          [0, UNDER],
          [SPROUT + 0.05, UNDER],
          [SPROUT + 0.25, 53, "out"],
          [HEAVE - 0.06, 53],
          [HEAVE, 54.5, "sway"],
          [HEAVE + 0.12, 42, "out"],
          [HEAVE + 0.3, 43.4, "sway"],
          [OUT - 0.12, 43.4],
          [OUT, 45, "sway"],
          [OUT + 0.2, FLOOR - 3.4, "throw"],
          [OUT + 0.34, FLOOR, "drop"],
        ],
        [
          [LEAVE, FLOOR],
          [LEAVE + 0.16, FLOOR - 1.6, "sway"],
          [LEAVE + 0.95, UNDER, "in"],
        ],
      ),
      r: sequence(
        [[0, 0]],
        shake(SPROUT + 0.25, HEAVE - 0.08, { hz: 3.4, amount: 6, fade: 0.8 }),
        [
          [HEAVE + 0.12, -5, "out"],
          [OUT - 0.1, -5],
          [OUT + 0.2, 4, "sway"],
          [OUT + 0.36, 0, "sway"],
        ],
        [
          [LIGHT + 0.64, 0],
          [LIGHT + 0.74, -4, "out"],
          [LIGHT + 0.9, 3, "sway"],
          [LIGHT + 1.05, 0, "sway"],
        ],
        // It turns to the moth, and holds quite still when that sits down.
        [
          [3.4, 0],
          [3.62, -3.5, "sway"],
          [4.2, -3],
          [4.7, 4, "sway"],
          [LAND - 0.05, 2.5, "sway"],
          [LAND + 0.05, -2, "out"],
          [ITCH, -2],
        ],
        shake(ITCH + 0.05, AH, {
          hz: 5,
          amount: 2.2,
          around: -1,
          grow: 0.4,
          fade: 0.2,
        }),
        [
          [AH + 0.15, -4, "out"],
          [AH + 0.4, -0.5, "sway"],
          [AAH, -0.5],
          [AAH + 0.3, -8, "out"],
          [CHOO - 0.03, -9],
          [CHOO + 0.05, 13, "out"],
          [CHOO + 0.3, -3, "sway"],
          [CHOO + 0.5, 0, "sway"],
        ],
        [
          [RELIGHT + 0.44, 0],
          [RELIGHT + 0.54, -4, "out"],
          [RELIGHT + 0.75, 0, "sway"],
          [PERCH - 0.3, 0],
          [PERCH + 0.1, 2.5, "sway"],
          [LEAVE, 2.5],
          [LEAVE + 0.2, 0, "sway"],
        ],
      ),
      s: sequence(
        [
          [0, 1],
          [OUT - 0.12, 1],
          [OUT, [1.06, 0.92], "sway"],
          [OUT + 0.14, [0.95, 1.07], "out"],
          [OUT + 0.34, 1, "sway"],
          [OUT + 0.41, [1.12, 0.87], "out"],
          [OUT + 0.6, [0.96, 1.05], "sway"],
          [OUT + 0.78, 1, "sway"],
        ],
        [
          [LIGHT + 0.36, 1],
          [LIGHT + 0.46, [0.97, 1.05], "out"],
          [LIGHT + 0.7, 1, "sway"],
          [LAND, 1],
          [LAND + 0.07, [1.03, 0.96], "out"],
          [LAND + 0.3, 1, "sway"],
        ],
        [
          [AH, 1],
          [AH + 0.15, [1.05, 1.05], "out"],
          [AH + 0.4, 1, "sway"],
          [AAH, 1],
          [AAH + 0.3, [1.1, 1.08], "out"],
          [CHOO - 0.03, [1.12, 1.09]],
          [CHOO + 0.05, [1.18, 0.78], "out"],
          [CHOO + 0.25, [0.94, 1.07], "sway"],
          [CHOO + 0.45, 1, "sway"],
        ],
        [
          [CLAP, 1],
          [CLAP + 0.06, [1.05, 0.95], "out"],
          [CLAP + 0.3, 1, "sway"],
          [RELIGHT + 0.36, 1],
          [RELIGHT + 0.46, [0.96, 1.06], "out"],
          [RELIGHT + 0.75, 1, "sway"],
          [PERCH, 1],
          [PERCH + 0.07, [1.02, 0.97], "out"],
          [PERCH + 0.3, 1, "sway"],
        ],
      ),
    },
    wick: {
      ...fire,
      s: [
        [0, [1, 0.5]],
        [LIGHT, [1, 0.5]],
        [LIGHT + 0.4, [1, 1.3], "out"],
        [LIGHT + 0.7, [1, 0.7], "sway"],
        [AAH, [1, 0.7]],
        [AAH + 0.3, [1, 1], "sway"],
        [CHOO + 0.05, [1.1, 1.6], "out"],
        [RELIGHT + 0.3, [1, 0.5]],
        [RELIGHT + 0.46, [1, 1.4], "out"],
        [RELIGHT + 0.8, [1, 0.7], "sway"],
      ],
    },
    dusk: { o: scaled(flame, 0.46, 0) },
    "lid-dusk": { o: scaled(flame, 0.46, 0) },
    lid: {
      y: [
        [0, 0],
        [LIGHT + 0.34, 0],
        [LIGHT + 0.46, -3.4, "out"],
        [LIGHT + 0.62, 0, "drop"],
        [LIGHT + 0.7, -0.7, "out"],
        [LIGHT + 0.78, 0, "drop"],
        [AAH, 0],
        [AAH + 0.3, -1.8, "out"],
        [CHOO, -1.8],
        [CHOO + 0.26, -4.6, "throw"],
        [CLAP, -0.3, "drop"],
        [CLAP + 0.1, -1.7, "out"],
        [CLAP + 0.22, -0.3, "drop"],
        [RELIGHT + 0.36, -0.3],
        [RELIGHT + 0.47, -3.6, "out"],
        [RELIGHT + 0.63, 0, "drop"],
      ],
      x: [
        [0, 0],
        [CHOO, 0],
        [CLAP, 1.3, "sway"],
        [RELIGHT + 0.36, 1.3],
        [RELIGHT + 0.63, 0, "sway"],
      ],
      r: [
        [0, 0],
        [LIGHT + 0.34, 0],
        [LIGHT + 0.46, -7, "out"],
        [LIGHT + 0.62, 0, "sway"],
        [AAH, 0],
        [AAH + 0.3, -5, "out"],
        [CHOO, -5],
        [CHOO + 0.26, -32, "out"],
        [CLAP, 12, "sway"],
        [CLAP + 0.12, 5, "out"],
        [CLAP + 0.24, 11, "sway"],
        [RELIGHT + 0.36, 11],
        [RELIGHT + 0.63, 0, "sway"],
      ],
    },

    calm: {
      o: [
        [0, 1],
        [ITCH, 0, "cut"],
        [RELIGHT + 0.42, 1, "cut"],
      ],
    },
    "calm-fire": {
      ...fire,
      x: (at) =>
        gaze(at) *
        0.75 *
        Math.max(during(at, 3.3, ITCH), during(at, BACK + 0.6, LEAVE + 0.4)),
      y: [
        [0, 0],
        [PERCH - 0.35, 0],
        [PERCH, -0.7, "sway"],
        [LEAVE, -0.7],
        [LEAVE + 0.2, 0, "sway"],
      ],
    },
    itch: {
      o: shown([ITCH, CHOO + 0.36]),
      y: [
        [0, 0],
        [ITCH, 0],
        [CHOO, -0.5],
        [CHOO + 0.05, 0.6, "out"],
      ],
    },
    "itch-fire": fire,
    mouth: {
      o: shown([ITCH, RELIGHT + 0.42]),
      s: [
        [0, 0.5],
        [ITCH, [0.55, 0.4]],
        [AH, [0.6, 0.45]],
        [AH + 0.15, [0.8, 0.95], "out"],
        [AH + 0.4, [0.6, 0.5], "sway"],
        [AAH, [0.6, 0.5]],
        [AAH + 0.3, [1.05, 1.25], "out"],
        [CHOO - 0.03, [1.1, 1.3]],
        [CHOO + 0.04, [2, 1.15], "out"],
        [CHOO + 0.3, [1.2, 0.7], "sway"],
        [CHOO + 0.42, [0.62, 0.68], "out"],
        [9.4, [0.62, 0.68]],
        [RELIGHT, [0.5, 0.5]],
      ],
    },
    "mouth-fire": fire,
    // In the dark only the ends of the wick are left to look with.
    shock: {
      o: shown([CHOO + 0.36, RELIGHT + 0.42]),
      s: sequence(
        [
          [0, 1],
          [CHOO + 0.36, 0.7],
          [CHOO + 0.5, 1.1, "out"],
          [CHOO + 0.75, 1, "sway"],
        ],
        blink(8.5),
        blink(9.05),
        blink(9.3),
        [
          [RELIGHT + 0.05, 1],
          [RELIGHT + 0.12, 1.15, "out"],
        ],
      ),
    },
    "glow-worms": {
      x: [
        [0, 0],
        [8.16, 0],
        [8.24, 0.9, "out"],
        [8.62, 0.9],
        [8.7, -0.9, "out"],
        [8.98, -0.9],
        [9.08, 0, "out"],
      ],
      y: [
        [0, 0],
        [CLAP, 0],
        [CLAP + 0.05, -0.8, "out"],
        [8.34, 0.2, "sway"],
        [9.08, 0.2],
        [9.2, 0],
      ],
      o: [
        [0, 0],
        [CHOO + 0.4, 0],
        [CHOO + 0.6, 1, "sway"],
        [9.4, 0.8],
        [RELIGHT, 0.35],
      ],
    },

    "smoke-a": puff(CLAP + 0.02, 128, -3, 1.05),
    "smoke-b": puff(CLAP + 0.42, 139.5, 3, 0.9),
    "smoke-c": puff(CLAP + 0.95, 127.5, -2.5, 0.8, 1.6),

    "clod-a": {
      ...bits([
        [HEAVE + 0.02, 130, 7, 118, HEAVE + 0.5],
        [OUT + 0.06, 129, 13, 110, OUT + 0.72],
      ]),
      r: [
        [0, 0],
        [HEAVE, 0],
        [OUT + 0.72, -380, "linear"],
      ],
    },
    "clod-b": {
      ...bits([
        [HEAVE + 0.03, 146, 6, 155, HEAVE + 0.5],
        [OUT + 0.05, 148, 15, 168, OUT + 0.78],
      ]),
      r: [
        [0, 0],
        [HEAVE, 0],
        [OUT + 0.78, 420, "linear"],
      ],
    },
    "clod-c": {
      ...bits([
        [SPROUT + 0.06, 136, 5, 128, SPROUT + 0.5],
        [OUT + 0.08, 132, 9, 121, OUT + 0.6],
      ]),
      r: [
        [0, 0],
        [SPROUT, 0],
        [OUT + 0.6, -300, "linear"],
      ],
    },
    "clod-d": {
      ...bits([
        [SPROUT + 0.08, 140, 4, 147, SPROUT + 0.46],
        [OUT + 0.07, 144, 10, 158, OUT + 0.64],
      ]),
      r: [
        [0, 0],
        [SPROUT, 0],
        [OUT + 0.64, 280, "linear"],
      ],
    },

    "spark-a": both(
      spark(LIGHT + 0.42, [135, 16], [124, 12], 7, 0.75),
      spark(CHOO + 0.05, [146, 27], [186, 30], 9, 0.62),
    ),
    "spark-b": both(
      spark(LIGHT + 0.46, [140, 16], [153, 13], 8, 0.8),
      spark(CHOO + 0.06, [146, 28], [174, 33], 4, 0.5),
    ),
    "spark-c": both(
      spark(CHOO + 0.05, [146, 26], [200, 27], 12, 0.7),
      spark(RELIGHT + 0.48, [131, 16], [119, 14], 6, 0.7),
    ),
    "spark-d": both(
      spark(CHOO + 0.07, [146, 27.5], [164, 26], 5, 0.44),
      spark(RELIGHT + 0.5, [136, 16], [148, 12], 7, 0.8),
    ),

    moth: {
      x: moth.x,
      y: moth.y,
      r: (at) =>
        at < LAND
          ? lean({ x: moth.x }, LAND, 20)(at)
          : at < CHOO
            ? valueAt(
                [
                  [LAND, 0],
                  [ITCH, 0],
                  [ITCH + 0.1, -9, "out"],
                  [6.15, -9],
                  [6.25, 6, "out"],
                  [AAH, 6],
                  [AAH + 0.3, -4],
                ],
                at,
              )
            : at < BACK
              ? (Math.min(at, CHOO + 0.85) - CHOO) * 900
              : at < PERCH
                ? 720 +
                  lean({ x: moth.x }, PERCH, 20)(at) +
                  14 * Math.max(0, 1 - (PERCH - at) / 0.15)
                : at < LIFT
                  ? 734
                  : 720 +
                    lean({ x: moth.x }, END, 20)(at) +
                    14 * Math.max(0, 1 - (at - LIFT) / 0.15),
    },
    ...wings(),
    feelers: {
      r: sequence(
        [[0, 0]],
        shake(LAND + 0.4, LAND + 0.68, { hz: 7, amount: 16 }),
        shake(ITCH + 0.1, ITCH + 0.45, { hz: 7, amount: 18 }),
        shake(PERCH + 0.35, PERCH + 0.7, { hz: 6, amount: 12 }),
      ),
    },
  },
};

/** Two wings that beat in the air, droop on the nose, and open once more while it thinks. */
function wings() {
  const [up, down, rest] = [-44, 26, 64];
  const right = sequence(
    [[0, up]],
    flap(MOTH, LAND - 0.02, { beats: 20, up, down }),
    [
      [LAND + 0.12, rest, "out"],
      [5.4, rest],
      [5.55, 14],
      [5.75, rest],
      [AH + 0.05, rest],
      [AH + 0.15, 20, "out"],
      [AH + 0.4, rest],
      [AAH + 0.1, rest],
      [AAH + 0.25, 8, "out"],
      [CHOO, 8],
      [CHOO + 0.05, -40, "out"],
      [CHOO + 0.85, -30],
    ],
    flap(BACK, PERCH - 0.02, { beats: 11, up, down }),
    [
      [PERCH + 0.12, rest, "out"],
      [11.55, rest],
      [11.72, 6],
      [11.95, rest],
      [LIFT - 0.05, rest],
    ],
    flap(LIFT, LIFT + 1, { beats: 9, up, down }),
  );
  const size = [
    [0, 1],
    [LAND, 1],
    [LAND + 0.14, [0.58, 0.78], "out"],
    [CHOO, [0.58, 0.78]],
    [CHOO + 0.05, 1, "out"],
    [PERCH, 1],
    [PERCH + 0.14, [0.72, 0.88], "out"],
    [LIFT, [0.72, 0.88]],
    [LIFT + 0.05, 1, "out"],
  ];
  return {
    "moth-right": { r: right, s: size },
    "moth-left": {
      r: right.map(([at, angle, ease]) => [at, -angle, ease]),
      s: size,
    },
  };
}
