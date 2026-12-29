// A capsule comes down among the tulips. Its parachute covers it, somebody inside looks
// for the way out, and the first thing he does back on the Earth is to smell a flower.
import { blink, shake, sequence } from "../../moves.mjs";

const SECONDS = 14,
  FLOOR = 32.8;
const X = 142;
/** From the hook on the capsule to the top of the parachute, and from its foot up. */
const LINE = 19,
  HOOK = 10;
/** The whole set is almost as high as the stage. So it falls in with the parachute closed
 * and opens it inside, where its foot hangs at `HIGH`. */
const HIGH = 27,
  IN = 1.25,
  OPENS = 1.5;

const LAND = 3.3,
  AGAIN = 3.62,
  SINK = 4.1,
  COVERED = 4.95;
const LIGHT = 6.2,
  SEEK = 6.55,
  HEM = 8.3,
  UP = 9,
  SIT = 10.36,
  SMELL = 10.95,
  HELLO = 12,
  GONE = 12.66;

/** It swings under the parachute, less and less. */
const swing = (at) =>
  at >= LAND
    ? 0
    : 6 *
      Math.sin((at - OPENS) * 3.4) *
      Math.min(1, Math.max(0, at - OPENS) / 0.3, (LAND - at) / 1.2);
const radians = Math.PI / 180;
/** Closed, open with a jerk, and full only on the ground: its top stays 2 px under the edge. */
const chute = [
  [0, [0.16, 0.8]],
  [OPENS, [0.16, 0.8]],
  [OPENS + 0.16, [1.1, 0.64], "out"],
  [OPENS + 0.36, [0.96, 0.74], "sway"],
  [2.2, [1.02, 0.78], "sway"],
  [2.6, [0.985, 0.87], "sway"],
  [2.95, [1.02, 0.92], "sway"],
  [LAND, 1, "sway"],
];
const before = (track, move) => (at) => (at < LAND ? move(at) : track(at));
const keyed = (keys) => (at) => {
  const next = keys.findIndex(([time]) => time > at);
  if (next === 0) return keys[0][1];
  if (next < 0) return keys.at(-1)[1];
  const [[t0, a], [t1, b]] = [keys[next - 1], keys[next]];
  const share = (at - t0) / (t1 - t0);
  return a + (b - a) * (share * share * (3 - 2 * share));
};
/** The set goes down like the scenery of a paper theatre. */
const down = (from, later = 0) => [
  [GONE + later, from],
  [GONE + later + 0.5, from + 40, "in"],
];

const dust = (x, dx, dy, size, at = LAND - 0.1) => ({
  x: [
    [0, x],
    [at, x],
    [at + 1.3, x + dx, "out"],
  ],
  y: [
    [0, 34],
    [at, 34],
    [at + 1.3, 34 + dy, "out"],
  ],
  s: [
    [0, 0],
    [at, 0],
    [at + 0.22, size, "out"],
    [at + 0.7, size * 1.1, "sway"],
    [at + 1.35, 0, "in"],
  ],
});

const eyesShut = [SMELL + 0.35, SMELL + 0.95];

export default {
  scene: "capsule-returns",
  seconds: SECONDS,
  prefix: "cosmos",
  parts: {
    "dust-a": {},
    "dust-b": {},
    "dust-c": {},
    "dust-d": {},
    pod: {},
    ropes: { in: "pod", pin: [0, -HOOK] },
    dome: { in: "pod", pin: [0, -HOOK] },
    bump: { pin: [X, FLOOR] },
    sailor: {},
    legs: { in: "sailor" },
    "arm-far": { in: "sailor", pin: [0.9, -4.8] },
    torso: { in: "sailor" },
    head: { in: "sailor", pin: [0, -5.8] },
    eyes: { in: "head", pin: [1.7, -4.2] },
    lids: { in: "head", pin: [1.7, -4.2] },
    arm: { in: "sailor", pin: [-0.8, -4.7] },
    blanket: { pin: [X, FLOOR] },
    light: { in: "blanket", pin: [2, -7] },
    tulip: { pin: [X + 53, 33] },
    cup: { in: "tulip", pin: [0, -14.6] },
  },
  poses: {
    pod: {
      x: before(
        keyed([
          [LAND, X],
          [AGAIN, X + 3],
          [AGAIN + 0.3, X + 3.4],
          [9, X + 3.4],
        ]),
        (at) => X - (LINE + HOOK) * Math.sin(swing(at) * radians),
      ),
      y: [
        [0, -3],
        [IN, -3],
        [OPENS, HIGH + 1, "in"],
        [OPENS + 0.16, HIGH - 2, "out"],
        [OPENS + 0.4, HIGH, "sway"],
        [LAND, FLOOR, "linear"],
        [LAND + 0.15, FLOOR - 3.4, "throw"],
        [AGAIN, FLOOR, "drop"],
        [GONE + 0.1, FLOOR],
        [GONE + 0.6, FLOOR + 40, "in"],
      ],
      r: before(
        keyed([
          [LAND, 0],
          [LAND + 0.15, 9],
          [AGAIN, 13],
          [AGAIN + 0.14, 5],
          [AGAIN + 0.34, 9],
          [AGAIN + 0.55, 8],
          [14, 8],
        ]),
        swing,
      ),
      s: [
        [0, 1],
        [LAND, 1],
        [LAND + 0.06, [1.1, 0.9], "out"],
        [LAND + 0.2, [0.97, 1.03], "sway"],
        [AGAIN, 1],
        [AGAIN + 0.05, [1.05, 0.95], "out"],
        [AGAIN + 0.24, 1, "sway"],
      ],
      o: [
        [0, 1],
        [COVERED + 0.4, 0, "cut"],
      ],
    },
    // The lines go slack, and the cloth comes down over everything.
    ropes: {
      s: [
        ...chute,
        [LAND + 0.3, [1.06, 0.92], "out"],
        [SINK, [1, 1.02], "sway"],
        [COVERED - 0.2, [0.7, 0.12], "in"],
        [COVERED, [0.6, 0], "linear"],
      ],
      r: [
        [0, 0],
        [AGAIN, 0],
        [SINK, -8, "sway"],
      ],
    },
    dome: {
      y: [
        [0, 0],
        [LAND, 0],
        [LAND + 0.3, 2.4, "out"],
        [SINK, -0.8, "sway"],
        [COVERED - 0.08, 17.4, "in"],
        [COVERED + 0.02, 18, "out"],
      ],
      r: [
        [0, 0],
        [AGAIN, 0],
        [SINK, -8, "sway"],
        [COVERED - 0.3, -16, "sway"],
        [COVERED, -8, "sway"],
      ],
      s: [
        ...chute,
        [LAND + 0.24, [1.1, 0.88], "out"],
        [SINK, [0.98, 1.04], "sway"],
        [COVERED - 0.3, [1.06, 0.98], "sway"],
        [COVERED, [1.2, 0.84], "out"],
      ],
      o: [
        [0, 1],
        [COVERED + 0.04, 0, "cut"],
      ],
    },
    blanket: {
      o: [
        [0, 0],
        [COVERED + 0.04, 1, "cut"],
      ],
      s: [
        [0, [1, 1.12]],
        [COVERED + 0.04, [0.97, 1.12]],
        [COVERED + 0.24, [1.05, 0.93], "out"],
        [COVERED + 0.5, [0.99, 1.03], "sway"],
        [COVERED + 0.8, 1, "sway"],
        [LIGHT + 0.1, 1],
        [LIGHT + 0.22, [1.01, 1.05], "out"],
        [LIGHT + 0.5, 1, "sway"],
        [HEM - 0.1, 1],
        [HEM + 0.06, [1.03, 0.97], "out"],
        [HEM + 0.4, 1, "sway"],
        [UP, 1],
        [UP + 0.2, [0.98, 1.02], "sway"],
        [UP + 0.5, 1, "sway"],
      ],
      y: [[0, 0], ...down(0, 0.1)],
    },
    light: {
      o: [
        [0, 0],
        [LIGHT, 0],
        [LIGHT + 0.16, 1, "out"],
        [HEM + 0.2, 1],
        [HEM + 1.2, 0.55, "sway"],
      ],
    },
    // A head under the cloth: up, to the left, to the right, and down to the hem.
    bump: {
      x: [
        [0, 1],
        [SEEK + 0.36, 1],
        [SEEK + 0.6, -9, "sway"],
        [SEEK + 0.94, -9],
        [SEEK + 1.26, 13, "sway"],
        [SEEK + 1.46, 13],
        [HEM - 0.08, 23, "in"],
      ],
      y: [
        [0, 2],
        [SEEK, 2],
        [SEEK + 0.14, -12.6, "out"],
        [SEEK + 0.24, -10.6, "sway"],
        [SEEK + 0.36, -12.8, "out"],
        [SEEK + 0.6, -10.6, "sway"],
        [SEEK + 0.94, -10.6],
        [SEEK + 1.09, -13, "sway"],
        [SEEK + 1.26, -8.4, "sway"],
        [SEEK + 1.46, -8.4],
        [HEM - 0.08, 5, "in"],
      ],
      s: [
        [0, 0.5],
        [SEEK, 0.5],
        [SEEK + 0.12, 1, "out"],
        [SEEK + 0.54, 1],
        [SEEK + 0.62, [1.12, 0.94], "out"],
        [SEEK + 0.8, 1, "sway"],
        [SEEK + 1.2, 1],
        [SEEK + 1.28, [1.12, 0.94], "out"],
        [SEEK + 1.42, 1, "sway"],
        [HEM - 0.08, 0.6, "in"],
      ],
    },
    sailor: {
      x: [
        [0, X + 6],
        [HEM, X + 6],
        [HEM + 0.14, X + 19.4, "out"],
        [UP, X + 19.4],
        [UP + 0.36, X + 33, "sway"],
        [SIT, X + 36.4, "sway"],
      ],
      y: [
        [0, 30.6],
        [UP, 30.6],
        [UP + 0.36, 28.1, "sway"],
        [SIT - 0.2, 28.1],
        [SIT, 31.9, "drop"],
        [SIT + 0.1, 31.3, "out"],
        [SIT + 0.24, 31.9, "sway"],
        ...down(31.9, 0.05),
      ],
      r: sequence(
        [
          [0, 76],
          [UP, 76],
          [UP + 0.12, 82, "sway"],
          [UP + 0.46, -5, "out"],
          [UP + 0.62, 3, "sway"],
          [UP + 0.78, 0, "sway"],
        ],
        // His legs have forgotten how heavy he is.
        [
          [UP + 0.84, 0],
          [UP + 0.98, 9, "sway"],
          [SIT - 0.2, -11, "sway"],
          [SIT, -4, "in"],
          [SIT + 0.14, 5, "out"],
          [SIT + 0.4, 0, "sway"],
          [SMELL - 0.12, 0],
          [SMELL + 0.28, 15, "sway"],
          [SMELL + 1, 15],
          [HELLO - 0.02, 0, "sway"],
        ],
      ),
      o: [
        [0, 0],
        [HEM - 0.1, 1, "cut"],
      ],
    },
    legs: {
      r: [
        [0, 0],
        [UP, 0],
        [UP + 0.4, 0],
        [UP + 0.98, 6, "sway"],
        [SIT - 0.2, -6, "sway"],
        [SIT, -80, "in"],
        [SIT + 0.12, -90, "out"],
        [SIT + 0.36, -82, "sway"],
        [SMELL - 0.12, -82],
        [SMELL + 0.28, -97, "sway"],
        [SMELL + 1, -97],
        [HELLO - 0.02, -82, "sway"],
      ],
    },
    torso: {
      s: [
        [0, 1],
        [SIT, 1],
        [SIT + 0.07, [1.12, 0.86], "out"],
        [SIT + 0.26, [0.97, 1.03], "sway"],
        [SIT + 0.42, 1, "sway"],
      ],
    },
    head: {
      y: [
        [0, 0],
        [SIT, 0],
        [SIT + 0.07, 0.9, "out"],
        [SIT + 0.26, -0.2, "sway"],
        [SIT + 0.42, 0, "sway"],
      ],
      r: [
        [0, -30],
        [HEM + 0.14, -30],
        [HEM + 0.34, -62, "out"],
        [HEM + 0.72, -62],
        [UP + 0.2, -50, "sway"],
        [UP + 0.5, 6, "out"],
        [UP + 0.8, 0, "sway"],
        [UP + 0.98, 10, "sway"],
        [SIT - 0.2, -10, "sway"],
        [SIT + 0.08, 14, "out"],
        [SIT + 0.36, 0, "sway"],
        // The flower.
        [SIT + 0.42, 0],
        [SIT + 0.52, 16, "out"],
        [SMELL - 0.06, 16],
        [SMELL + 0.32, 4, "sway"],
        [SMELL + 0.6, -3, "sway"],
        [SMELL + 1, -3],
        [HELLO, 0, "sway"],
        [HELLO + 0.1, -10, "out"],
      ],
    },
    eyes: {
      o: [
        [0, 1],
        [eyesShut[0], 0, "cut"],
        [eyesShut[1], 1, "cut"],
      ],
      s: [
        [0, 1],
        ...blink(HEM + 0.42),
        ...blink(UP + 0.56),
        [SIT, 1],
        [SIT + 0.05, 1.3, "out"],
        [SIT + 0.4, 1.3],
        [SIT + 0.5, 1, "sway"],
        ...blink(HELLO + 0.24),
      ],
    },
    lids: {
      o: [
        [0, 0],
        [eyesShut[0], 1, "cut"],
        [eyesShut[1], 0, "cut"],
      ],
    },
    arm: {
      r: [
        [0, -70],
        [UP, -70],
        [UP + 0.4, 8, "out"],
        [UP + 0.98, 44, "sway"],
        [SIT - 0.2, 60, "sway"],
        [SIT + 0.04, 20, "in"],
        [SIT + 0.3, 26, "sway"],
        [SMELL - 0.1, 26],
        [SMELL + 0.3, -64, "sway"],
        [SMELL + 1, -64],
        [HELLO + 0.06, 108, "sway"],
        [HELLO + 0.22, 146, "sway"],
        [HELLO + 0.38, 106, "sway"],
        [HELLO + 0.54, 146, "sway"],
        [HELLO + 0.7, 108, "sway"],
        [HELLO + 0.86, 140, "sway"],
      ],
      // Out from the shoulder, so that the hand waves beside the helmet and not before it.
      x: [
        [0, 0],
        [SMELL + 1, 0],
        [HELLO + 0.06, -2, "sway"],
      ],
      y: [
        [0, 0],
        [SMELL + 1, 0],
        [HELLO + 0.06, -0.4, "sway"],
      ],
    },
    "arm-far": {
      r: [
        [0, -84],
        [UP, -84],
        [UP + 0.4, -10, "out"],
        [UP + 0.98, -46, "sway"],
        [SIT - 0.2, -62, "sway"],
        [SIT + 0.04, -30, "in"],
        [SIT + 0.3, -34, "sway"],
        [SMELL - 0.1, -34],
        [SMELL + 0.3, -58, "sway"],
        [SMELL + 1, -58],
        [HELLO + 0.1, -30, "sway"],
      ],
    },
    tulip: {
      y: [[0, 24], [0.7, 24], [1.2, 0, "spring"], ...down(0)],
      r: sequence(
        [
          [0, 0],
          [1.2, 0],
        ],
        shake(1.3, 2.9, { hz: 0.9, amount: 4 }),
        // The landing blows it aside.
        [
          [LAND, 0],
          [LAND + 0.16, 17, "out"],
          [LAND + 0.5, -7, "sway"],
          [LAND + 0.9, 4, "sway"],
          [LAND + 1.3, 0, "sway"],
        ],
        shake(5.2, 9, { hz: 0.5, amount: 3 }),
        [
          [SMELL + 0.02, 0],
          [SMELL + 0.36, -13, "sway"],
          [SMELL + 1, -13],
          [HELLO, 3, "sway"],
          [HELLO + 0.4, 0, "sway"],
        ],
      ),
    },
    cup: {
      r: [
        [0, 0],
        [SMELL + 0.1, 0],
        [SMELL + 0.4, -16, "sway"],
        [SMELL + 1, -16],
        [HELLO + 0.1, 0, "sway"],
      ],
    },
    "dust-a": dust(X - 5, -20, -4, 0.7),
    "dust-b": dust(X + 6, 21, -4, 0.72),
    "dust-c": dust(X - 3, -11, -8, 0.5, LAND),
    "dust-d": dust(X + 5, 14, -9, 0.46, LAND + 0.02),
  },
};
