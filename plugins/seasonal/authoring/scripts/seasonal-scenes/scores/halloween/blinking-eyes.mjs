// Eyes open in a hedge and follow a bat. One pair belongs to a cat that wants it.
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

const END = 14;
const UP = 0.6;
/** Out from behind the old tree. */
const BAT = 2.65;
const WIGGLE = 5.05;
const LEAP = 5.9;
/** The paws close on nothing, and it hangs there and knows it. */
const MISS = 6.2;
const FALL = 6.62;
const CRASH = 6.88;
const HIDE = 7.75;
const POP = 8.2;
/** The bat sits down on the one place where the cat does not look. */
const SIT = 9.75;
const GET = 10.1;
const READER = 10.95;
const LEAVE = 11.8;
const DOWN = 12.72;

const CAT = 172;
const CHIN = 26;

const way = flight([
  [BAT, 45, 54],
  [2.95, 49, 33],
  [3.2, 58, 18],
  [3.55, 78, 12.4],
  [3.9, 97, 15],
  [4.25, 119, 12],
  [4.6, 142, 14.6],
  [4.95, 163, 12.2],
  [5.25, 172, 13.5],
  // It ducks, and the cat goes over it.
  [5.6, 167, 12.2],
  [LEAP + 0.04, 174, 13.6],
  [6.07, 173, 20],
  [MISS + 0.08, 167, 25.5],
  [6.55, 152, 22],
  [6.85, 139, 13],
  [7.25, 143, 12.6],
  [7.65, 156, 14.6],
  [8.05, 148, 12.3],
  [8.5, 166, 12.5],
  [8.85, 194, 13],
  [9.2, 195, 15],
  [9.5, 180, 11.9],
  [SIT, CAT, CHIN - 14.4],
]);
/** It sinks with the head it sits on. */
const seat = [
  [SIT, 0],
  [SIT + 0.08, 1.2, "out"],
  [SIT + 0.35, 0.5, "sway"],
  [LEAVE, 0.5],
  [LEAVE + 0.16, -0.6, "sway"],
  [LEAVE + 0.75, 30, "in"],
];
const bat = {
  x: way.x,
  y: (at) => way.y(at) + (at < SIT ? 0 : valueAt(seat, at)),
};
/** Pupils of somebody at (x, y): first a mind of their own, then the bat, `late` seconds behind. */
const pupils = (x, y, late, idle, most = 1.05) => {
  const ease = (at) =>
    Math.min(1, Math.max(0, (at - (BAT + 0.3 + late)) / 0.1)) *
    Math.min(1, Math.max(0, (LEAVE + 0.35 - at) / 0.1));
  return {
    x: (at) =>
      valueAt(idle, at) * (1 - ease(at)) +
      ease(at) * clamp((bat.x(at - late) - x) / 22, 1) * most,
    y: (at) => ease(at) * clamp((bat.y(at - late) - y) / 18, 1) * most * 0.85,
  };
};
/** An eye opens, looks, is shocked by the crash and shuts in the end. */
const lids = (open, again, shut, blinks) => ({
  o: [
    [0, 0],
    [open, 1, "cut"],
    [shut + 0.12, 0, "cut"],
  ],
  s: sequence(
    [
      [0, [1.1, 0.08]],
      [open, [1.1, 0.08]],
      [open + 0.12, 1.06, "out"],
      [open + 0.3, 1, "sway"],
    ],
    ...blinks.map(blink),
    [
      [LEAP, 1],
      [LEAP + 0.12, 1.18, "out"],
      [CRASH, 1.18],
      [CRASH + 0.05, [1.15, 0.1], "in"],
      [again, [1.15, 0.1]],
      [again + 0.22, [1.02, 0.6], "sway"],
      [again + 0.5, [1.02, 0.6]],
      [again + 0.6, 1, "out"],
    ],
    ...(again < 8 ? [blink(9.1 + (again - 7) * 0.4)] : []),
    [
      [GET, 1],
      [GET + 0.12, 1.14, "out"],
      [READER, 1.14],
      [READER + 0.2, 1, "sway"],
      [shut - 0.24, 1],
      [shut - 0.18, [1.1, 0.12], "in"],
      [shut - 0.1, [1.1, 0.12]],
      [shut, 1, "out"],
      [shut + 0.02, 1],
      [shut + 0.1, [1.12, 0.08], "in"],
    ],
  ),
});

const leap = [
  arc([LEAP, 150, 48], [MISS, 166, 15.5], 0),
  arc([FALL, 169, 15], [CRASH, 176, 38], 0),
];

export default {
  scene: "blinking-eyes",
  seconds: END,
  prefix: "halloween",
  parts: {
    thicket: {},
    hedge: {},
    rustle: { in: "hedge", pin: [144, 20.5] },
    landing: { in: "hedge", pin: [172, 27] },
    owl: { in: "hedge", pin: [82, 25.7] },
    "owl-look": { in: "owl" },
    sly: { in: "hedge", pin: [113, 25] },
    "sly-look": { in: "sly" },
    hunter: { in: "hedge", pin: [144, 26] },
    "hunter-look": { in: "hunter" },
    small: { in: "hedge", pin: [206, 26] },
    "small-look": { in: "small" },
    cat: {},
    "leg-far": { in: "cat", pin: [-6.5, 0.8] },
    "leg-near": { in: "cat", pin: [-8.2, 1.2] },
    "paw-far": { in: "cat", pin: [8.2, 0.2] },
    "paw-near": { in: "cat", pin: [7, 1.4] },
    tail: { in: "cat", pin: [-10, -1] },
    "tail-tip": { in: "tail", pin: [-6.6, -0.2] },
    head: { in: "cat", pin: [10.5, -3.2] },
    face: {},
    stare: { in: "face", pin: [0, -4.9] },
    "stare-look": { in: "stare" },
    bat: {},
    "wing-left": { in: "bat", pin: [-1.6, -1.2] },
    "wing-right": { in: "bat", pin: [1.6, -1.2] },
    "bat-eyes": { in: "bat", pin: [0, -2] },
    "leaf-a": {},
    "leaf-b": {},
    "leaf-c": {},
    "leaf-d": {},
    "leaf-e": {},
  },
  poses: {
    // The hedge is scenery: it comes up, gives where somebody lands, and goes down.
    thicket: {
      y: sequence(
        [
          [0, 26],
          [0.08, 26],
          [UP + 0.12, -0.8, "out"],
          [UP + 0.4, 0, "sway"],
        ],
        [
          [CRASH, 0],
          [CRASH + 0.07, 1.4, "out"],
          [CRASH + 0.4, 0, "spring"],
        ],
        [
          [DOWN - 0.08, 0],
          [DOWN + 0.44, 26, "in"],
        ],
      ),
    },
    hedge: {
      y: sequence(
        [
          [0, 26],
          [UP, -0.8, "out"],
          [UP + 0.28, 0, "sway"],
        ],
        [
          [CRASH, 0],
          [CRASH + 0.07, 2, "out"],
          [CRASH + 0.45, 0, "spring"],
        ],
        [
          [DOWN, 0],
          [DOWN + 0.5, 26, "in"],
        ],
      ),
    },
    rustle: {
      r: sequence(
        [[0, 0]],
        shake(WIGGLE, LEAP - 0.12, {
          hz: 6.5,
          amount: 7,
          grow: 0.3,
          fade: 0.1,
        }),
        [
          [LEAP, 0],
          [LEAP + 0.08, 14, "out"],
          [LEAP + 0.5, 0, "spring"],
        ],
      ),
      y: [
        [0, 0],
        [LEAP, 0],
        [LEAP + 0.07, -2, "out"],
        [LEAP + 0.4, 0, "sway"],
      ],
    },
    // Pressed flat by the cat, and it stays so: a dent for its head to come out of.
    landing: {
      r: sequence(
        [[0, 0]],
        [[CRASH - 0.05, 0]],
        shake(CRASH, CRASH + 0.75, { hz: 5, amount: 8, fade: 0.9 }),
      ),
      y: [
        [0, 0],
        [CRASH - 0.06, 0],
        [CRASH + 0.05, 7, "out"],
        [CRASH + 0.4, 5.5, "sway"],
      ],
      s: [
        [0, 1],
        [CRASH - 0.06, 1],
        [CRASH + 0.05, [1.1, 0.5], "out"],
        [CRASH + 0.4, [1.05, 0.62], "sway"],
      ],
    },

    owl: lids(0.95, 7.35, 12.25, [1.95, 4.5]),
    "owl-look": pupils(82, 25.7, 0.08, [
      [0, 0],
      [1.25, 0],
      [1.33, -1, "out"],
      [1.7, -1],
      [1.78, 1, "out"],
      [2.3, 1],
      [2.38, 0, "out"],
    ]),
    sly: lids(1.35, 7.7, 12.45, [2.5, 5.3]),
    "sly-look": pupils(
      113,
      25,
      0.16,
      [
        [0, 0],
        [1.75, 0],
        [1.83, -1, "out"],
        [2.2, -1],
        [2.3, 0, "out"],
      ],
      0.9,
    ),
    small: lids(2.05, 8.05, 12.62, [3.1, 4.9]),
    "small-look": pupils(
      206,
      26,
      0.34,
      [
        [0, 0],
        [2.4, 0],
        [2.48, 0.8, "out"],
      ],
      0.7,
    ),
    // It has already seen its supper.
    hunter: {
      o: [
        [0, 0],
        [1.7, 1, "cut"],
        [LEAP + 0.02, 0, "cut"],
      ],
      s: sequence(
        [
          [0, [1.1, 0.08]],
          [1.7, [1.1, 0.08]],
          [2, [1, 0.7], "sway"],
          [2.2, 1, "sway"],
        ],
        blink(2.75),
        [
          [4.1, 1],
          [4.3, [1.06, 0.62], "sway"],
          [LEAP - 0.14, [1.06, 0.62]],
          [LEAP - 0.04, 1.2, "out"],
        ],
      ),
      x: sequence(
        [
          [0, 0],
          [WIGGLE, 0],
        ],
        shake(WIGGLE + 0.05, LEAP - 0.12, {
          hz: 3.5,
          amount: 1.1,
          grow: 0.3,
          fade: 0.1,
        }),
      ),
      y: [
        [0, 0],
        [4.5, 0],
        [WIGGLE, 1.7, "sway"],
        [LEAP - 0.05, 1.7],
        [LEAP + 0.02, -1, "in"],
      ],
    },
    "hunter-look": pupils(144, 26, 0.02, [
      [0, 0],
      [2.05, 0],
      [2.13, 0.9, "out"],
      [2.5, 0.9],
      [2.58, 0, "out"],
    ]),

    cat: {
      x: sequence(
        [[0, 150]],
        leap[0].x,
        [
          [MISS, 166],
          [FALL, 169, "sway"],
        ],
        leap[1].x,
        [[CRASH + 0.3, 177, "out"]],
      ),
      y: sequence(
        [
          [0, 62],
          [LEAP - 0.02, 62],
          [LEAP, 48, "cut"],
        ],
        [
          [MISS, 17, "throw"],
          [MISS + 0.2, 15.9, "sway"],
          [FALL, 16.6, "sway"],
          [CRASH, 38, "drop"],
          [CRASH + 0.08, 39.5, "out"],
          [CRASH + 0.3, 38, "sway"],
          [HIDE, 38],
          [HIDE + 0.34, 66, "in"],
        ],
      ),
      r: [
        [0, -58],
        [LEAP, -58],
        [MISS, -6, "sway"],
        [FALL - 0.06, -2, "sway"],
        [CRASH - 0.03, 74, "sway"],
        [CRASH + 0.1, 92, "out"],
        [CRASH + 0.4, 85, "sway"],
      ],
      s: [
        [0, 1],
        [LEAP, [1.12, 0.9]],
        [MISS, 1, "sway"],
        [FALL, 1],
        [CRASH, [1.08, 0.94], "in"],
        [CRASH + 0.06, [0.9, 1.1], "out"],
        [CRASH + 0.3, 1, "sway"],
      ],
    },
    // Two quick grabs, and a third one that is only for the look of it.
    "paw-near": {
      r: [
        [0, -24],
        [LEAP + 0.1, -24],
        [MISS - 0.06, -52, "sway"],
        [MISS + 0.04, 26, "in"],
        [MISS + 0.12, -40, "out"],
        [MISS + 0.2, 24, "in"],
        [FALL, 6, "sway"],
        [CRASH, -20, "sway"],
      ],
    },
    "paw-far": {
      r: [
        [0, -30],
        [LEAP + 0.1, -30],
        [MISS, -60, "sway"],
        [MISS + 0.08, 18, "in"],
        [MISS + 0.17, -46, "out"],
        [MISS + 0.25, 14, "in"],
        [FALL, -4, "sway"],
        [CRASH, -28, "sway"],
      ],
    },
    "leg-near": {
      r: [
        [0, -26],
        [LEAP + 0.08, -26],
        [MISS, 8, "sway"],
        [FALL, 24, "sway"],
        [CRASH, -8, "sway"],
        [CRASH + 0.25, -8],
        [CRASH + 0.34, 24, "out"],
        [CRASH + 0.46, -10, "out"],
        [CRASH + 0.58, 16, "out"],
        [HIDE, 0, "sway"],
      ],
    },
    "leg-far": {
      r: [
        [0, -34],
        [LEAP + 0.08, -34],
        [MISS, -2, "sway"],
        [FALL, 34, "sway"],
        [CRASH, 0, "sway"],
        [CRASH + 0.32, 0],
        [CRASH + 0.41, -20, "out"],
        [CRASH + 0.53, 12, "out"],
        [HIDE, 0, "sway"],
      ],
    },
    tail: {
      r: [
        [0, 20],
        [LEAP, 20],
        [MISS, -14, "sway"],
        [FALL, 26, "sway"],
        [CRASH, -18, "sway"],
        [CRASH + 0.4, 4, "sway"],
        [HIDE, 0, "sway"],
      ],
    },
    "tail-tip": {
      r: [
        [0, 0],
        [MISS, 10, "sway"],
        [CRASH, -30, "sway"],
        [CRASH + 0.42, 0, "sway"],
        [CRASH + 0.5, 34, "out"],
        [CRASH + 0.62, 34],
        [CRASH + 0.72, -20, "out"],
        [HIDE, -6, "sway"],
      ],
    },
    head: {
      r: [
        [0, 24],
        [LEAP + 0.05, 24],
        [MISS, -14, "sway"],
        [MISS + 0.26, -14],
        [MISS + 0.33, 22, "out"],
        [FALL, 22],
        [CRASH, -14, "sway"],
      ],
    },

    face: {
      x: [
        [0, CAT],
        [POP + 0.45, CAT],
        [POP + 0.55, CAT - 2, "out"],
        [9, CAT - 2],
        [9.1, CAT + 1.8, "out"],
        [9.5, CAT + 1.8],
        [9.6, CAT, "sway"],
      ],
      y: [
        [0, 54],
        [POP, 54],
        [POP + 0.1, 32, "out"],
        [POP + 0.35, 32],
        [POP + 0.6, CHIN - 0.7, "out"],
        [POP + 0.8, CHIN, "sway"],
        ...seat.map(([at, down, ease]) => [at, CHIN + down, ease]),
      ],
      r: [
        [0, 0],
        [POP + 0.45, 0],
        [POP + 0.55, -7, "out"],
        [9, -7],
        [9.1, 7, "out"],
        [9.5, 7],
        [9.62, 0, "sway"],
        [READER + 0.3, 0],
        [READER + 0.5, 0],
      ],
    },
    stare: {
      s: sequence(
        [
          [0, [1.05, 0.5]],
          [POP + 0.45, [1.05, 0.5]],
          [POP + 0.6, 1, "out"],
        ],
        blink(8.93),
        [
          [SIT, 1],
          [SIT + 0.07, 1.2, "out"],
          [GET + 0.5, 1.2],
        ],
        [
          [READER, 1.05],
          [READER + 0.18, [1.04, 0.48], "sway"],
          [LEAVE, [1.04, 0.48]],
        ],
      ),
    },
    "stare-look": {
      x: [
        [0, 0],
        [POP + 0.42, 0],
        [POP + 0.5, -1.1, "out"],
        [8.96, -1.1],
        [9.05, 1.1, "out"],
        [9.45, 1.1],
        [9.6, 0, "out"],
      ],
      y: [
        [0, 0],
        [GET, 0],
        [GET + 0.1, -1.15, "out"],
        [READER, -1.15],
        [READER + 0.12, 0.35, "out"],
      ],
    },

    bat: { x: bat.x, y: bat.y, r: lean(bat, SIT) },
    // Folded once it sits.
    "wing-right": {
      r: sequence(
        [
          [0, -30],
          [BAT, -30],
        ],
        flap(BAT, SIT - 0.02, { beats: 55, up: -34, down: 26 }),
        [[SIT + 0.14, 72, "out"]],
      ),
      s: [
        [0, 1],
        [SIT - 0.02, 1],
        [SIT + 0.14, [0.46, 0.5], "out"],
      ],
    },
    "wing-left": {
      r: sequence(
        [
          [0, 30],
          [BAT, 30],
        ],
        flap(BAT, SIT - 0.02, { beats: 55, up: 34, down: -26 }),
        [[SIT + 0.14, -72, "out"]],
      ),
      s: [
        [0, 1],
        [SIT - 0.02, 1],
        [SIT + 0.14, [0.46, 0.5], "out"],
      ],
    },
    "bat-eyes": {
      s: sequence(
        [[0, 1]],
        blink(4.4),
        blink(7.5),
        blink(SIT + 0.7),
        blink(READER + 0.35),
      ),
    },

    "leaf-a": {
      ...bits([
        [LEAP + 0.05, 146, 13, 132, LEAP + 0.85],
        [CRASH + 0.02, 176, 20, 160, CRASH + 1],
      ]),
      r: [
        [0, 0],
        [LEAP + 0.05, 0],
        [LEAP + 0.85, -300, "linear"],
        [CRASH + 0.02, -300],
        [CRASH + 1, -700, "linear"],
      ],
    },
    "leaf-b": {
      ...bits([[CRASH + 0.04, 184, 24, 203, CRASH + 1.1]]),
      r: [
        [0, 0],
        [CRASH, 0],
        [CRASH + 1.1, 420, "linear"],
      ],
    },
    "leaf-c": {
      ...bits([
        [LEAP + 0.08, 153, 10, 160, LEAP + 0.7],
        [CRASH + 0.03, 179, 15, 191, CRASH + 0.8],
      ]),
      r: [
        [0, 0],
        [LEAP + 0.08, 0],
        [LEAP + 0.7, 260, "linear"],
        [CRASH + 0.03, 260],
        [CRASH + 0.8, 560, "linear"],
      ],
    },
    "leaf-d": {
      ...bits([[CRASH + 0.05, 174, 14, 150, CRASH + 0.9]]),
      r: [
        [0, 0],
        [CRASH, 0],
        [CRASH + 0.9, -380, "linear"],
      ],
    },
    "leaf-e": {
      ...bits([
        [CRASH + 0.02, 182, 11, 216, CRASH + 0.85],
        [POP + 0.36, 166, 8, 156, POP + 0.95],
      ]),
      r: [
        [0, 0],
        [CRASH, 0],
        [CRASH + 0.85, 340, "linear"],
        [POP + 0.36, 340],
        [POP + 0.95, 100, "linear"],
      ],
    },
  },
  loose: {
    tail: { hz: 2.4, damping: 0.36, drag: 0.09, along: 180 },
  },
};
