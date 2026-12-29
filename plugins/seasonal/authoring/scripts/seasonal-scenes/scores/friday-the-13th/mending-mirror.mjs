// The pieces of a mirror find each other, the last one late. When it is whole, the cat
// looks into it, and its reflection is one beat behind.
import { arc, blink, cards, late, shake, sequence } from "../../moves.mjs";

const END = 15.6;
const MIRROR = [152, 17.6];
const GROUND = 31;
const SEAT = 108;
/** One beat: how late the reflection is. */
const BEAT = 0.55;

const WHOLE = 6.5;
const RISE = 7.2;
const TILT = 8.7;
const WINK = 9.7;
const FACE = 10.5;
const CAUGHT = 11.35;
const NOTICE = 11.95;
const LEAVE = 12.6;
/** It is alone, and finds out. */
const ALONE = 13.4;
const HURRY = 14;
const GONE = 15.1;

/** Every shard: its place in the mirror, where it lies and how, when it hops. */
const SHARDS = {
  a: { at: [1.8, -7], lies: [92, 96], hop: 1.6 },
  b: { at: [5.6, -2.9], lies: [186, -62], hop: 2.35 },
  c: { at: [5.3, 2.6], lies: [174, 74], hop: 3.15 },
  d: { at: [1.9, 5.8], lies: [124, -84], hop: 2.85 },
  e: { at: [-2.6, 4.7], lies: [112, 70], hop: 3.45 },
  f: { at: [-5, -0.4], lies: [130, 112], hop: 3.7 },
  g: { at: [-3.1, -5.7], lies: [206, -118], hop: 5.55 },
};
const LONG = 0.62;
const lying = GROUND - 2.4;

const shard = ({ at: [px, py], lies: [x0, turn], hop }, last) => {
  const [x1, y1] = [MIRROR[0] + px, MIRROR[1] + py];
  const land = hop + LONG;
  const flight = arc([hop, x0, lying], [land, x1, y1], last ? 11 : 5);
  // The late one tries once before it makes it.
  const wake = last ? hop - 0.75 : hop - 0.42;
  const attempt = last
    ? arc([hop - 0.4, x0, lying], [hop - 0.12, x0 - 3, lying], 3)
    : undefined;
  return {
    x: attempt
      ? sequence(
          [[0, x0]],
          attempt.x,
          [[hop - 0.02, x0 - 3]],
          arc([hop, x0 - 3, lying], [land, x1, y1], 9).x,
        )
      : sequence([[0, x0]], flight.x),
    y: sequence(
      [
        [0, lying + 40],
        [0.4, lying + 40],
        [1.05, lying, "out"],
      ],
      attempt ? attempt.y : [[hop - 0.02, lying]],
      attempt ? arc([hop, x0 - 3, lying], [land, x1, y1], 9).y : flight.y,
    ),
    r: sequence(
      [
        [0, turn],
        [wake, turn],
      ],
      shake(wake, hop - (last ? 0.42 : 0.08), {
        hz: 9,
        amount: 7,
        around: turn,
        grow: 0.4,
        fade: 0.2,
      }),
      [
        [hop, turn],
        [land - 0.04, turn > 0 ? -7 : 7, "sway"],
        [land + 0.05, 0, "out"],
      ],
    ),
    s: [
      [0, 1],
      [land - 0.05, 1],
      [land + 0.02, 1.14, "out"],
      [land + 0.22, 1, "sway"],
    ],
    o: [
      [0, 1],
      [WHOLE + 0.24, 0, "cut"],
    ],
  };
};

const seated = [
  [0, GROUND + 46],
  [RISE, GROUND + 46],
  [RISE + 0.36, GROUND + 14, "out"],
  [RISE + 0.62, GROUND + 14],
  [RISE + 0.98, GROUND - 1, "out"],
  [RISE + 1.2, GROUND, "sway"],
];
/** A dip, and down it goes. */
const leaves = (at, long) => [
  [at, GROUND],
  [at + 0.12, GROUND - 1.8, "out"],
  [at + long, GROUND + 46, "in"],
];

/** What the cat does, and what the reflection does after it. */
const face = {
  head: [
    [0, 0],
    [RISE + 0.36, 0],
    [RISE + 0.62, 0],
    [RISE + 0.8, -6, "sway"],
    [RISE + 1.1, 0, "sway"],
    [TILT, 0],
    [TILT + 0.12, -17, "out"],
    [TILT + 0.56, -17],
    [TILT + 0.68, 6, "out"],
    [WINK, 6],
    [WINK + 0.4, 0, "sway"],
  ],
  eye: [[0, 1], ...blink(WINK), ...blink(WINK + 0.28)],
  near: [
    [0, 0],
    [TILT + 0.3, 0],
    [TILT + 0.36, -28, "out"],
    [TILT + 0.5, 0, "sway"],
  ],
};
const turns = [
  [FACE, "front"],
  [CAUGHT, "side"],
];
/** Caught: it has not seen that the cat looks again. */
const lateTurns = [
  [FACE + BEAT, "front"],
  [NOTICE, "side"],
  [ALONE, "front"],
];
const imageCards = cards(lateTurns);

export default {
  scene: "mend",
  seconds: END,
  prefix: "friday",
  floor: GROUND,
  parts: {
    set: {},
    mirror: { in: "set", pin: MIRROR },
    whole: { in: "mirror" },
    gleam: { in: "mirror" },
    image: { in: "mirror" },
    "image-head": { in: "image", pin: [2.6, -18.6] },
    "image-side": { in: "image-head", pin: [1.4, -2.2] },
    "image-ear-far": { in: "image-side", pin: [2.2, -4] },
    "image-ear-near": { in: "image-side", pin: [-1.7, -3.9] },
    "image-eye": { in: "image-side", pin: [2.5, -0.9] },
    "image-front": { in: "image-head", pin: [1.6, -2] },
    "image-ear-left": { in: "image-front", pin: [-2.9, -3.4] },
    "image-ear-right": { in: "image-front", pin: [2.9, -3.4] },
    "image-eyes": { in: "image-front" },
    a: {},
    b: {},
    c: {},
    d: {},
    e: {},
    f: {},
    g: {},
    cat: {},
    tail: { in: "cat", pin: [-6.8, -1.6] },
    head: { in: "cat", pin: [2.6, -18.6] },
    side: { in: "head", pin: [1.4, -2.2] },
    "ear-far": { in: "side", pin: [2.2, -4] },
    "ear-near": { in: "side", pin: [-1.7, -3.9] },
    eye: { in: "side", pin: [2.5, -0.9] },
    front: { in: "head", pin: [1.6, -2] },
    "ear-left": { in: "front", pin: [-2.9, -3.4] },
    "ear-right": { in: "front", pin: [2.9, -3.4] },
    eyes: { in: "front" },
  },
  poses: {
    set: {
      y: [
        [0, 40],
        [0.4, 40],
        [1.05, 0, "out"],
        [GONE - 0.66, 0],
        [GONE, 42, "in"],
      ],
    },
    mirror: {
      // It nods for every piece that arrives.
      r: sequence(
        [[0, 0]],
        ...Object.values(SHARDS)
          .sort((one, other) => one.hop - other.hop)
          .map(({ hop }, index) => [
            [hop + LONG, 0],
            [hop + LONG + 0.06, index % 2 ? -1.6 : 1.6, "out"],
            [hop + LONG + 0.2, 0, "sway"],
          ]),
      ),
    },
    whole: {
      o: [
        [0, 0],
        [WHOLE + 0.22, 1, "cut"],
      ],
    },
    gleam: {
      x: [
        [0, -20],
        [WHOLE + 0.05, -20],
        [WHOLE + 0.75, 22, "sway"],
        [CAUGHT, 22],
      ],
      o: [
        [0, 0],
        [WHOLE, 1, "cut"],
        [WHOLE + 0.8, 0, "cut"],
      ],
    },
    image: {
      x: [[0, 1.6]],
      y: sequence(late(seated, BEAT), leaves(HURRY, 0.56)).map(
        ([at, y, ease]) => [at, (y - GROUND) * 0.9 + 18, ease],
      ),
    },
    "image-head": { r: late(face.head, BEAT) },
    "image-side": imageCards.side,
    "image-front": imageCards.front,
    "image-eye": { s: late(face.eye, BEAT) },
    "image-eyes": {
      s: [
        [0, 1],
        [CAUGHT + 0.4, 1],
        [CAUGHT + 0.46, [1.2, 1.4], "out"],
        [NOTICE, [1.2, 1.4]],
        [NOTICE + 0.3, 1],
        ...blink(ALONE + 0.2),
        [ALONE + 0.4, 1],
        [ALONE + 0.46, [1.2, 1.4], "out"],
      ],
    },
    "image-ear-near": { r: late(face.near, BEAT) },
    ...Object.fromEntries(
      Object.entries(SHARDS).map(([name, own]) => [
        name,
        shard(own, name === "g"),
      ]),
    ),
    cat: { x: [[0, SEAT]], y: sequence(seated, leaves(LEAVE, 0.8)) },
    head: {
      r: sequence(face.head, [
        [CAUGHT, 0],
        [CAUGHT + 0.14, 5, "out"],
        [LEAVE - 0.1, 5],
        [LEAVE + 0.1, 0, "sway"],
      ]),
    },
    ...cards(turns),
    eye: {
      s: sequence(face.eye, [
        [CAUGHT + 0.16, 1],
        [CAUGHT + 0.3, [1.05, 0.55], "sway"],
        [NOTICE + 0.3, [1.05, 0.55]],
        [NOTICE + 0.42, 1],
      ]),
    },
    eyes: { s: [[0, 1], ...blink(FACE + 0.4)] },
    "ear-near": { r: face.near },
    "ear-left": {
      r: [
        [0, 0],
        [FACE + 0.55, 0],
        [FACE + 0.62, -26, "out"],
        [FACE + 0.76, 0, "sway"],
      ],
    },
    tail: {
      r: [
        [0, 0],
        [RISE + 1.4, 0],
        [RISE + 2.2, -9, "sway"],
        [RISE + 3.1, 6, "sway"],
        [RISE + 4, -8, "sway"],
        [LEAVE, 0, "sway"],
      ],
    },
  },
};
