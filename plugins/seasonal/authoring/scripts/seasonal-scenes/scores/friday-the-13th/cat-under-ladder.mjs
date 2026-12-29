// The black cat meets a ladder, considers it, and walks around it with dignity. The
// pot of paint comes down exactly where it would have been.
import {
  arc,
  bits,
  blink,
  cards,
  late,
  shake,
  steps,
  sequence,
} from "../../moves.mjs";

const END = 14.4;
const GROUND = 31;
const TALL = 20.9; // where its body is when it stands
const LADDER = 134;
const REST = 3.9; // the pot on top of it
const DOWN = 28.1; // and on the ground

const RISE = 0.8;
const WALK = 1.9;
const STOP = 4.3;
const UP = 4.55; // it looks at the pot
const READER = 5.8;
const DECIDE = 6.9;
const AROUND = 7.1;
const TIP = 9.1;
const FALL = 9.86;
const LAND = 10.1;
const LOOK = 11.35;
const LEAVE = 12.5;
const GONE = 13.28;
/** The ladder, the pot and the puddle sink together. */
const SINK = [13.05, 13.85];

const [BEHIND, MEET, PAST, OFF] = [29, 98, 178, 214];

const x = sequence(
  [
    [0, BEHIND],
    [WALK, BEHIND],
    [STOP, MEET, "sway"],
    [AROUND, MEET],
    [LAND + 0.04, PAST, "sway"],
    [LEAVE + 0.2, PAST],
  ],
  [
    [LEAVE + 0.24, PAST],
    [GONE, OFF, "linear"],
  ],
);
const FEET = {
  "hind-near": [-8, 0],
  "fore-near": [5.4, 0.33],
  "hind-far": [-4.6, 0.66],
  "fore-far": [8.6, 1],
};
const walk = { stride: 15, ground: 0.66, lift: 2.8, floor: GROUND, feet: FEET };
const there = steps(x, { ...walk, start: WALK, end: STOP });
const past = steps(x, { ...walk, start: AROUND, end: LAND + 0.04 });

/** In the air the feet belong to the body. */
const air = (at, point, ease = "sway") => [at, point, ease, { on: "cat" }];
const leg = (name, { hang, push, tuck, reach, off }) => [
  air(0, hang),
  air(WALK - 0.3, hang),
  [WALK - 0.08, there[name][0][1], "sway"],
  ...there[name],
  ...past[name],
  // One paw stays in the air, because nobody has told it to go on.
  ...(name === "fore-near"
    ? [
        [LAND + 0.06, past[name].at(-1)[1]],
        [LAND + 0.2, [PAST + 10.4, 25.4], "out"],
        [LOOK - 0.2, [PAST + 10.4, 25.4]],
        [LOOK + 0.12, past[name].at(-1)[1], "sway"],
      ]
    : []),
  [off, past[name].at(-1)[1]],
  air(off + 0.12, push, "out"),
  air(LEAVE + 0.5, tuck),
  air(GONE, reach),
];

const lids = [1.1, 0.14];

export default {
  scene: "ladder",
  seconds: END,
  prefix: "friday",
  floor: GROUND,
  parts: {
    set: {},
    light: { in: "set", pin: [LADDER + 4, 25] },
    ladder: { in: "set", pin: [LADDER, 30] },
    puddle: { in: "set", pin: [LADDER + 1, 31] },
    pot: { pin: [LADDER, 0] },
    handle: { in: "pot", pin: [0, -2.8] },
    "drop-a": {},
    "drop-b": {},
    "drop-c": {},
    "drop-d": {},
    cat: {},
    tail: { in: "cat", pin: [-9.4, -2.2] },
    "tail-mid": { in: "tail", pin: [-6.4, 0] },
    "tail-tip": { in: "tail-mid", pin: [-5.8, 0] },
    head: { in: "cat", pin: [9.6, -7] },
    side: { in: "head", pin: [1.4, -2.2] },
    "ear-far": { in: "side", pin: [2.2, -4] },
    "ear-near": { in: "side", pin: [-1.7, -3.9] },
    eye: { in: "side", pin: [2.5, -0.9] },
    front: { in: "head", pin: [1.6, -2] },
    "ear-left": { in: "front", pin: [-2.9, -3.4] },
    "ear-right": { in: "front", pin: [2.9, -3.4] },
    eyes: { in: "front", pin: [0, 0] },
  },
  poses: {
    set: {
      y: [
        [0, 38],
        [0.3, 38],
        [0.95, 0, "out"],
        [SINK[0], 0],
        [SINK[1], 40, "in"],
      ],
    },
    light: {
      o: [
        [0, 0],
        [0.7, 0],
        [1.6, 1, "sway"],
        [SINK[0] - 0.7, 1],
        [SINK[0] + 0.35, 0, "sway"],
      ],
    },
    ladder: {
      // It gives a little when the pot goes.
      r: sequence(
        [
          [0, 0],
          [FALL - 0.1, 0],
        ],
        shake(FALL, FALL + 0.7, { hz: 4, amount: 1.4, fade: 1 }),
      ),
    },
    pot: {
      x: sequence([
        [0, 0],
        [TIP, 0],
        [TIP + 0.4, 1.6, "sway"],
        [FALL, 2.2, "sway"],
        [LAND, 0.6, "linear"],
        [LAND + 0.24, -4.6, "linear"],
        [LAND + 0.7, -7.6, "out"],
      ]),
      y: sequence(
        [
          [0, REST + 38],
          [0.3, REST + 38],
          [0.95, REST, "out"],
          [TIP, REST],
          [FALL, REST + 0.6, "sway"],
          [LAND, DOWN, "drop"],
        ],
        arc([LAND, 0, DOWN], [LAND + 0.26, 0, DOWN], 5).y,
        [
          [SINK[0], DOWN],
          [SINK[1], DOWN + 40, "in"],
        ],
      ),
      r: sequence(
        [
          [0, 0],
          [UP + 0.5, 0],
        ],
        // It has a mind of its own.
        shake(UP + 0.5, UP + 1.0, { hz: 4, amount: 3.4, fade: 0.8 }),
        [
          [TIP, 0],
          [TIP + 0.4, 24, "sway"],
          [FALL - 0.12, 27, "sway"],
          [FALL, 40, "in"],
          [LAND, 158, "linear"],
          [LAND + 0.26, 262, "linear"],
          [LAND + 0.5, 270, "out"],
        ],
      ),
    },
    puddle: {
      s: [
        [0, [0.02, 0.02]],
        [LAND - 0.01, [0.02, 0.02]],
        [LAND + 0.12, [1.12, 1.1], "out"],
        [LAND + 0.4, [1, 1], "sway"],
      ],
      o: [
        [0, 0],
        [LAND - 0.02, 1, "cut"],
      ],
    },
    "drop-a": bits([[LAND + 0.01, LADDER - 5, 13, LADDER - 24, LAND + 0.72]]),
    "drop-b": bits([[LAND + 0.02, LADDER + 5, 17, LADDER + 24, LAND + 0.84]]),
    "drop-c": bits([[LAND + 0.03, LADDER - 2, 21, LADDER - 11, LAND + 0.92]]),
    "drop-d": bits([[LAND + 0.02, LADDER + 3, 10, LADDER + 14, LAND + 0.62]]),

    cat: {
      x,
      y: sequence(
        [
          [0, 66],
          [RISE, 66],
          [RISE + 0.42, 27.6, "out"],
          [WALK - 0.4, 27.6],
          [WALK - 0.06, TALL, "sway"],
        ],
        [
          [STOP, TALL],
          [STOP + 0.2, TALL + 0.5, "sway"],
          [AROUND, TALL],
        ],
        [
          [LAND, TALL],
          [LAND + 0.1, TALL + 1.4, "out"],
          [LAND + 0.3, TALL + 0.6, "sway"],
          [LOOK + 0.5, TALL, "sway"],
          [LEAVE, TALL],
          [LEAVE + 0.2, TALL + 2.4, "sway"],
        ],
        arc([LEAVE + 0.24, 0, TALL + 1.8], [GONE, 0, 68], 0.8).y,
      ),
      r: sequence([
        [0, 0],
        [STOP, 0],
        [STOP + 0.3, -2, "sway"],
        [AROUND, 0, "sway"],
        [LAND, 0],
        [LAND + 0.1, 3, "out"],
        [LOOK, 0, "sway"],
        [LEAVE, 0],
        [LEAVE + 0.2, 4, "sway"],
        [LEAVE + 0.36, -5, "out"],
        [GONE, 40, "sway"],
      ]),
    },
    head: {
      r: [
        [0, 0],
        [WALK, 0],
        [WALK + 0.4, 5, "sway"],
        [STOP - 0.2, 4],
        [STOP + 0.1, 0, "sway"],
        // Up at the pot, and a little higher when it moves.
        [UP, 0],
        [UP + 0.22, -34, "out"],
        [UP + 0.62, -34],
        [UP + 0.74, -39, "out"],
        [READER - 0.1, -39],
        [READER + 0.04, 0, "out"],
        [READER + 0.5, 0],
        [READER + 0.66, 9, "out"],
        [DECIDE - 0.1, 9],
        [DECIDE + 0.06, 0, "out"],
        // Nose up, eyes closed.
        [AROUND + 0.1, 0],
        [AROUND + 0.6, -19, "sway"],
        [LAND, -19],
        [LAND + 0.08, 4, "out"],
        [LOOK, 4],
        [LOOK + 0.1, 0, "out"],
        [LEAVE - 0.1, 0],
        [LEAVE + 0.24, 8, "sway"],
        [GONE, -14, "sway"],
      ],
      y: [
        [0, 0],
        [LAND, 0],
        [LAND + 0.1, 2, "out"],
        [LOOK, 2],
        [LOOK + 0.3, 0, "sway"],
      ],
    },
    ...cards([
      [READER, "front"],
      [DECIDE, "side"],
      [LOOK, "front"],
      [LEAVE - 0.24, "side"],
    ]),
    eye: {
      s: [
        [0, 1],
        ...blink(1.5),
        ...blink(STOP - 0.5),
        [AROUND + 0.4, 1],
        [AROUND + 0.62, lids, "sway"],
        [LAND, lids],
        [LAND + 0.06, [1.25, 1.3], "out"],
        [LOOK - 0.1, [1.25, 1.3]],
        [LOOK + 0.2, 1],
      ],
    },
    // It has known all along.
    eyes: {
      s: [
        [0, 1],
        ...blink(READER + 0.36),
        [LOOK + 0.1, 1],
        [LOOK + 0.36, [1, 0.42], "sway"],
        [LEAVE - 0.3, [1, 0.42]],
        [LEAVE, 1],
      ],
    },
    "ear-near": {
      r: [
        [0, 0],
        [UP - 0.1, 0],
        [UP + 0.06, -14, "out"],
        [READER, -14],
        [DECIDE, 0],
        [LAND + 0.03, 0],
        [LAND + 0.1, -58, "out"],
        [LOOK - 0.1, -58],
        [LOOK + 0.2, 0, "sway"],
      ],
    },
    "ear-far": {
      r: [
        [0, 0],
        [UP, 0],
        [UP + 0.16, -10, "out"],
        [READER, -10],
        [DECIDE, 0],
        [LAND + 0.1, 0],
        [LAND + 0.18, -34, "out"],
        [LOOK - 0.1, -34],
        [LOOK + 0.2, 0, "sway"],
      ],
    },
    "ear-left": {
      r: [
        [0, 0],
        [READER + 0.62, 0],
        [READER + 0.7, -26, "out"],
        [READER + 0.84, 0, "sway"],
      ],
    },
    "ear-right": {
      r: [
        [0, 0],
        [LOOK + 0.62, 0],
        [LOOK + 0.7, 30, "out"],
        [LOOK + 0.88, 0, "sway"],
      ],
    },
    tail: {
      r: [
        [0, 58],
        [WALK, 58],
        [WALK + 0.6, 66, "sway"],
        [STOP, 62],
        [STOP + 0.5, 30, "sway"],
        [UP + 0.7, 44, "sway"],
        [READER + 0.4, 28, "sway"],
        [DECIDE, 40, "sway"],
        [AROUND + 0.7, 84, "sway"],
        [LAND, 84],
        [LAND + 0.12, 60, "out"],
        [LOOK, 60],
        [LOOK + 0.6, 78, "sway"],
        [LEAVE + 0.24, 78],
        [LEAVE + 0.4, 30, "out"],
        [GONE, 70, "sway"],
      ],
      // It cannot hide everything.
      s: [
        [0, 1],
        [LAND + 0.04, 1],
        [LAND + 0.14, [1.06, 1.75], "out"],
        [LOOK, [1.06, 1.75]],
        [LOOK + 0.9, 1, "sway"],
      ],
    },
    "tail-mid": {
      r: [
        [0, 14],
        [STOP, 14],
        [STOP + 0.6, -18, "sway"],
        [READER, -10, "sway"],
        [DECIDE, -20, "sway"],
        [AROUND + 0.8, 4, "sway"],
        [LAND, 4],
        [LAND + 0.16, -4, "out"],
        [LOOK, -4],
        [LEAVE, 6, "sway"],
      ],
    },
    "tail-tip": {
      r: late(
        [
          [0, 24],
          [STOP, 24],
          [STOP + 0.6, -34, "sway"],
          [UP + 1, 20, "sway"],
          [READER + 0.5, -30, "sway"],
          [DECIDE + 0.2, 24, "sway"],
          [AROUND + 1, 42, "sway"],
          [LAND, 42],
          [LAND + 0.2, 6, "out"],
          [LOOK, 6],
          [LOOK + 0.8, 40, "sway"],
        ],
        0.1,
      ),
    },
  },
  legs: {
    "hind-far": {
      in: "cat",
      hip: [-6, 2],
      bones: [5.5, 5],
      bend: -1,
      foot: leg("hind-far", {
        hang: [-5, 9.6],
        push: [-14, 5],
        tuck: [-7, 9],
        reach: [-13, 5],
        off: LEAVE + 0.27,
      }),
    },
    "fore-far": {
      in: "cat",
      hip: [7.6, 1.8],
      bones: [5.5, 5],
      bend: 1,
      foot: leg("fore-far", {
        hang: [8.6, 9.6],
        push: [13, 7],
        tuck: [14.6, 5],
        reach: [16, 2],
        off: LEAVE + 0.24,
      }),
    },
    "hind-near": {
      in: "cat",
      hip: [-7.6, 2],
      bones: [5.5, 5],
      bend: -1,
      foot: leg("hind-near", {
        hang: [-8, 9.6],
        push: [-16, 4],
        tuck: [-9, 9],
        reach: [-15, 5],
        off: LEAVE + 0.26,
      }),
    },
    "fore-near": {
      in: "cat",
      hip: [5.8, 1.8],
      bones: [5.5, 5],
      bend: 1,
      foot: leg("fore-near", {
        hang: [5.4, 9.6],
        push: [10, 8.4],
        tuck: [12.6, 6.6],
        reach: [14, 3],
        off: LEAVE + 0.23,
      }),
    },
  },
  loose: {
    handle: {
      hz: 2.2,
      damping: 0.2,
      drag: 0.3,
      hangs: true,
      along: 90,
      limit: 60,
    },
    "tail-tip": { hz: 2, damping: 0.34, drag: 0.1, along: 180, limit: 40 },
  },
};
