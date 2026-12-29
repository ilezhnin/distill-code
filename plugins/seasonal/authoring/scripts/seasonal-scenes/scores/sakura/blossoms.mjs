// A twig opens its buds one after the other, and the last one says no. A swallow knocks
// at it, it still says no. He asks the reader and turns away, and then it opens.
import {
  arc,
  blink,
  cards,
  flap,
  over,
  shake,
  sequence,
  valueAt,
} from "../../moves.mjs";

const END = 13.6;
const GROW = 0.5;
const GROWN = 1.6;
/** When the twig puts out each of its buds, and when four of them open. */
const BUD = [1, 1.1, 1.17, 1.32, 1.5];
const OPEN = [1.98, 2.34, 2.62, 3.04];
const TRY = 3.5;
/** The bud shakes its head. */
const NO = [4.38, 8.12];
const COME = 4.95;
const LAND = 6.05;
const LOOK = 6.72;
const TAP = 7.42;
const ASK = 8.6;
const TURN = 9.45;
const POP = 10.05;
const STARE = 10.62;
const LEAVE = 11.45;
const BACK = 12;
/** Under the edge, where nobody sees a thing. */
const AWAY = 62;

/** Where the twig is held, behind the wing, and the joint of its tip. */
const HOLD = [28, 37];
const JOINT = [110, -9.5];
/** The place on the tip where the swallow sits. From there his beak reaches the bud. */
const SPOT = [24, -3.1];
const LEG = 3.2;

/** It grows out of the ground at its foot, and at the end it goes down as a whole. */
const twigS = [
  [0, 0.03],
  [GROW, 0.03],
  [GROWN, 1.03, "sway"],
  [GROWN + 0.26, 1, "sway"],
];
const twigY = [
  [0, 0],
  [BACK, 0],
  [BACK + 0.14, -1.5, "sway"],
  [BACK + 0.84, 40, "in"],
];
const jolt = (at, by) => [
  [at, 0],
  [at + 0.07, by, "out"],
  [at + 0.26, -by * 0.4, "sway"],
  [at + 0.46, 0, "sway"],
];
const twigR = sequence(
  // A young shoot points up. It bends as it gets longer.
  [
    [0, -16],
    [GROW, -16],
    [GROWN, 0.9, "sway"],
    [GROWN + 0.28, 0, "sway"],
  ],
  ...OPEN.map((at, index) => jolt(at, index % 2 ? 0.7 : -0.7)),
  // The weight of the swallow bends it, and it swings until it carries him.
  [
    [LAND, 0],
    [LAND + 0.14, 2.6, "out"],
    [LAND + 0.4, 0.3, "sway"],
    [LAND + 0.66, 1.7, "sway"],
    [LAND + 0.92, 0.9, "sway"],
    [LAND + 1.15, 1.2, "sway"],
  ],
  [
    [TAP, 1.2],
    [TAP + 0.06, 1.5, "out"],
    [TAP + 0.2, 1.1, "sway"],
    [TAP + 0.36, 1.2],
    [TAP + 0.42, 1.6, "out"],
    [TAP + 0.62, 1.2, "sway"],
  ],
  // He hops a step away.
  [
    [TURN + 0.18, 1.2],
    [TURN + 0.26, 1.8, "out"],
    [TURN + 0.46, 1, "sway"],
    [TURN + 0.56, 1.1, "sway"],
  ],
  [
    [POP, 1.1],
    [POP + 0.07, 2.4, "out"],
    [POP + 0.24, -0.4, "sway"],
    [POP + 0.44, 0.2],
    [POP + 0.56, 2.6, "out"],
    [POP + 0.78, 0.7, "sway"],
    [POP + 0.9, 1.2, "sway"],
  ],
  [
    [LEAVE - 0.24, 1.2],
    [LEAVE - 0.03, 2.1, "in"],
    [LEAVE + 0.1, -0.4, "out"],
    [LEAVE + 0.3, 1.1, "sway"],
    [LEAVE + 0.5, -0.2, "sway"],
    [LEAVE + 0.55, 0, "sway"],
  ],
  // Its tip stands higher and goes down with the rest.
  [
    [BACK, 0],
    [BACK + 0.14, -0.7, "sway"],
    [BACK + 0.84, 6, "in"],
  ],
);
/** The tip is thinner: it goes the same way later and farther. */
const tipR = (at) => 1.9 * valueAt(twigR, at - 0.06);

const turned = ([x, y], degrees) => {
  const [sin, cos] = [
    Math.sin((degrees * Math.PI) / 180),
    Math.cos((degrees * Math.PI) / 180),
  ];
  return [x * cos - y * sin, x * sin + y * cos];
};
const perch = (at) => {
  const spot = turned(SPOT, tipR(at));
  const [x, y] = turned(
    [JOINT[0] + spot[0], JOINT[1] + spot[1]],
    valueAt(twigR, at),
  );
  return [HOLD[0] + x, HOLD[1] + y];
};
const [sitX, sitY] = perch(LAND);
const [goX, goY] = perch(LEAVE);

const come = {
  x: [
    [0, 44],
    [COME, 44],
    [LAND - 0.14, sitX - 4, "sway"],
    [LAND, sitX, "out"],
  ],
  y: [
    [0, AWAY],
    [COME, AWAY],
    [COME + 0.44, 25, "out"],
    [LAND - 0.34, 23.6, "sway"],
    [LAND, sitY, "in"],
  ],
};
const go = {
  x: [
    [LEAVE, goX],
    [LEAVE + 0.8, 42, "in"],
  ],
  y: [
    [LEAVE, goY],
    [LEAVE + 0.2, 24.2, "out"],
    [LEAVE + 0.44, 26, "sway"],
    [LEAVE + 0.8, AWAY, "in"],
  ],
};
/** The step aside, on the twig. */
const aside = sequence([
  [0, 0],
  [TURN, 0],
  [TURN + 0.18, -8, "linear"],
]);
const step = sequence([[0, 0]], arc([TURN, 0, 0], [TURN + 0.18, 0, 0], 2).y);
/** He jumps out of his skin, over the twig that springs up below him. His head may not
 * leave the stage: it ends 23 px above his feet. */
const [OFF, ON] = [POP + 0.05, POP + 0.5];
const [offX, offY] = perch(OFF);
const [onX, onY] = perch(ON);
const leap = arc(
  [OFF, offX - 8, offY],
  [ON, onX, onY],
  Math.min(offY, onY) - 23.4,
);
const bird = (at) => {
  if (at < LAND) return [valueAt(come.x, at), valueAt(come.y, at)];
  if (at > LEAVE) return [valueAt(go.x, at), valueAt(go.y, at)];
  if (at > OFF && at < ON) return [valueAt(leap.x, at), valueAt(leap.y, at)];
  const [x, y] = perch(at);
  return at < ON ? [x + valueAt(aside, at), y + valueAt(step, at)] : [x, y];
};

/** The body gives at a landing and gathers for a start. */
const dip = sequence(
  [
    [0, 0],
    [LAND, 0],
    [LAND + 0.07, 1.4, "out"],
    [LAND + 0.24, -0.5, "sway"],
    [LAND + 0.42, 0, "sway"],
  ],
  [
    [TURN + 0.18, 0],
    [TURN + 0.24, 1.1, "out"],
    [TURN + 0.44, 0, "sway"],
  ],
  [
    [POP - 0.02, 0],
    [POP + 0.05, 1.2, "out"],
    [POP + 0.14, -0.4, "sway"],
    [POP + 0.5, 0],
    [POP + 0.57, 1.4, "out"],
    [POP + 0.8, 0, "sway"],
  ],
  [
    [LEAVE - 0.28, 0],
    [LEAVE - 0.03, 1.5, "sway"],
    [LEAVE + 0.06, -0.5, "out"],
    [LEAVE + 0.3, 0, "sway"],
  ],
);
const standing = (from, to) =>
  dip
    .filter(([at]) => at >= from && at <= to)
    .map(([at, down, ease]) => [at, [1, (LEG - down) / LEG], ease]);

/** In the air, with open wings. */
const flying = [
  [0, 1],
  [LAND + 0.1, 0, "cut"],
  [POP + 0.05, 1, "cut"],
  [POP + 0.62, 0, "cut"],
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
      stroke(COME - 0.05, LAND - 0.4, 6),
      [
        [LAND - 0.4 + late, [1, -0.8]],
        [LAND - 0.32 + late, [1, -0.72], "sway"],
      ],
      stroke(LAND - 0.32, LAND + 0.1, 4),
      [
        [POP + 0.05 + late, [1, 0.5]],
        [POP + 0.13 + late, [1, -0.8], "out"],
      ],
      stroke(POP + 0.13, POP + 0.62, 4),
      [
        [LEAVE - 0.03 + late, [1, 0.5]],
        [LEAVE + 0.03 + late, [1, -0.8], "out"],
      ],
      stroke(LEAVE + 0.03, LEAVE + 0.93, 8),
    ),
  );
};

const sprout = (at) => [
  [0, 0.02],
  [at, 0.02],
  [at + 0.24, 1.12, "out"],
  [at + 0.42, 1, "sway"],
];
/** A bud swells and is exchanged for a blossom that springs open. */
const shut = (born, at) => ({
  s: sequence(sprout(born), [
    [at - 0.36, 1],
    [at, [1.3, 1.16], "sway"],
  ]),
  o: [
    [0, 1],
    [at, 0, "cut"],
  ],
});
const open = (at, side) => ({
  s: [
    [0, 0.24],
    [at, 0.24],
    [at + 0.13, 1.24, "out"],
    [at + 0.3, 0.93, "sway"],
    [at + 0.48, 1, "sway"],
  ],
  r: [
    [0, -46 * side],
    [at, -46 * side],
    [at + 0.17, 9 * side, "out"],
    [at + 0.42, 0, "sway"],
  ],
  o: [
    [0, 0],
    [at, 1, "cut"],
  ],
});

const no = (at) => shake(at, at + 0.72, { hz: 2.9, amount: -20, fade: 0.4 });

/** Petals: thrown out of the last blossom, and shaken off when the twig springs up. */
const petal = ([x1, height, far], [x2, y2, drift, late]) => {
  const out = arc([POP + 0.02, 183, 18], [POP + 0.02 + far, x1, 44], height);
  const start = LEAVE + 0.08 + late;
  const floor = start + 0.8;
  return {
    x: sequence([[0, 183]], out.x, [
      [start - 0.02, x2, "cut"],
      [start, x2],
      [start + 0.3, x2 + drift, "sway"],
      [start + 0.62, x2 - drift * 0.5, "sway"],
      [floor, x2 + drift * 0.6, "sway"],
    ]),
    y: sequence(
      [
        [0, 44],
        [POP, 44],
      ],
      [[POP + 0.01, 18, "cut"]],
      out.y,
      [
        [start - 0.02, 44],
        [start, y2, "cut"],
        [start + 0.12, y2 - 2.5, "out"],
        [floor, 42, "sway"],
      ],
    ),
    r: sequence(
      [
        [0, 0],
        [POP, 0],
        [POP + far, 300, "linear"],
      ],
      [
        [start, 300],
        [start + 0.3, 260, "sway"],
        [start + 0.62, 340, "sway"],
        [floor, 290, "sway"],
      ],
    ),
  };
};

export default {
  scene: "blossoms",
  seconds: END,
  prefix: "sakura",
  parts: {
    twig: { pin: HOLD },
    "shut-a": { in: "twig", pin: [36, -7.2] },
    "open-a": { in: "twig", pin: [36, -7.2] },
    "shut-b": { in: "twig", pin: [60, -8.1] },
    "open-b": { in: "twig", pin: [60, -8.1] },
    "shut-c": { in: "twig", pin: [63, -8.1] },
    "open-c": { in: "twig", pin: [63, -8.1] },
    "shut-d": { in: "twig", pin: [98, -9.6] },
    "open-d": { in: "twig", pin: [98, -9.6] },
    tip: { in: "twig", pin: JOINT },
    "shut-e": { in: "tip", pin: [45, -6.2] },
    "open-e": { in: "tip", pin: [45, -6.2] },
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
    worn: { in: "head", pin: [8.2, -3] },
    wing: { in: "body", pin: [0.4, -2.2] },
    "wing-shut": { in: "wing" },
    "wing-open": { in: "wing" },
    "petal-a": {},
    "petal-b": {},
    "petal-c": {},
    "petal-d": {},
    "petal-e": {},
  },
  poses: {
    twig: { y: twigY, s: twigS, r: twigR },
    tip: { r: tipR },
    "shut-a": shut(BUD[0], OPEN[0]),
    "open-a": open(OPEN[0], 1),
    "shut-b": shut(BUD[1], OPEN[1]),
    "open-b": open(OPEN[1], -1),
    "shut-c": shut(BUD[2], OPEN[2]),
    "open-c": open(OPEN[2], 1),
    "shut-d": shut(BUD[3], OPEN[3]),
    "open-d": open(OPEN[3], -1),
    // It takes a deep breath, trembles, thinks better of it, and says so.
    "shut-e": {
      s: sequence(sprout(BUD[4]), [
        [TRY - 0.05, 1],
        [TRY + 0.36, [1.42, 1.3], "sway"],
        [TRY + 0.62, [1.46, 1.34]],
        [TRY + 0.76, [0.86, 0.84], "in"],
        [TRY + 1, 1, "sway"],
        [TAP, 1],
        [TAP + 0.05, [1.2, 0.84], "out"],
        [TAP + 0.24, 1, "sway"],
        [TAP + 0.36, 1],
        [TAP + 0.41, [1.24, 0.8], "out"],
        [TAP + 0.64, 1, "sway"],
        [POP - 0.24, 1],
        [POP, [1.6, 1.4], "in"],
      ]),
      r: sequence(
        [[0, 0]],
        shake(TRY + 0.2, TRY + 0.66, {
          hz: 11,
          amount: 7,
          grow: 0.5,
          fade: 0.2,
        }),
        no(NO[0]),
        [
          [TAP, 0],
          [TAP + 0.05, 17, "out"],
          [TAP + 0.18, -8, "sway"],
          [TAP + 0.34, 0, "sway"],
          [TAP + 0.36, 0],
          [TAP + 0.41, 21, "out"],
          [TAP + 0.58, 0, "sway"],
        ],
        no(NO[1]),
      ),
      o: [
        [0, 1],
        [POP, 0, "cut"],
      ],
    },
    "open-e": open(POP, 1),

    bird: {
      xy: bird,
      r: [
        [0, -22],
        [COME, -22],
        [COME + 0.44, 4, "sway"],
        [LAND - 0.3, -20, "sway"],
        [LAND, -10, "out"],
        [LAND + 0.12, 5, "out"],
        [LAND + 0.42, 0, "sway"],
        [POP + 0.04, 0],
        [POP + 0.16, -9, "out"],
        [POP + 0.5, 0, "sway"],
        [LEAVE - 0.2, 0],
        [LEAVE + 0.1, 13, "sway"],
        [LEAVE + 0.44, 0, "sway"],
        [LEAVE + 0.8, -28, "in"],
      ],
      // He turns his back on it, comes round in the air, and flies home to the left.
      s: over([
        [0, [1, 1]],
        [TURN, [1, 1]],
        [TURN + 0.14, [-1, 1], "sway"],
        [POP + 0.16, [-1, 1]],
        [POP + 0.3, [1, 1], "sway"],
        [LEAVE - 0.2, [1, 1]],
        [LEAVE - 0.07, [-1, 1], "sway"],
      ]),
    },
    legs: {
      y: dip,
      s: sequence(
        [
          [0, [1, 0.2]],
          [LAND - 0.35, [1, 0.2]],
          [LAND - 0.1, [1, 1.05], "out"],
        ],
        standing(LAND, POP + 0.05),
        [
          [POP + 0.14, [1, 1.2], "out"],
          [POP + 0.4, [1, 0.8], "sway"],
        ],
        standing(POP + 0.5, LEAVE - 0.03),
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
        [LAND, 1],
        [LAND + 0.07, [1.1, 0.88], "out"],
        [LAND + 0.26, [0.96, 1.05], "sway"],
        [LAND + 0.45, 1, "sway"],
        [ASK + 0.15, 1],
        [ASK + 0.35, [1.04, 1.06], "sway"],
        [ASK + 0.6, 1, "sway"],
        [POP, 1],
        [POP + 0.05, [1.1, 0.86], "out"],
        [POP + 0.15, [0.93, 1.06], "out"],
        [POP + 0.5, 1, "sway"],
        [POP + 0.57, [1.1, 0.88], "out"],
        [POP + 0.8, 1, "sway"],
        [LEAVE - 0.26, 1],
        [LEAVE - 0.03, [1.08, 0.9], "sway"],
        [LEAVE + 0.08, [0.95, 1.05], "out"],
        [LEAVE + 0.4, 1, "sway"],
      ],
      // Knocks twice: he draws back and strikes, and the bud gives way.
      x: [
        [0, 0],
        [LOOK, 0],
        [LOOK + 0.12, 1, "out"],
        [TAP - 0.22, 1],
        [TAP - 0.09, -1.8, "sway"],
        [TAP, 4.4, "in"],
        [TAP + 0.14, 0.4, "out"],
        [TAP + 0.27, -0.8, "sway"],
        [TAP + 0.36, 4.8, "in"],
        [TAP + 0.56, 0, "out"],
      ],
      r: [
        [0, 0],
        [LOOK, 0],
        [LOOK + 0.12, 4, "out"],
        [TAP - 0.22, 4],
        [TAP - 0.09, -6, "sway"],
        [TAP, 10, "in"],
        [TAP + 0.14, 0, "out"],
        [TAP + 0.27, -4, "sway"],
        [TAP + 0.36, 11, "in"],
        [TAP + 0.56, 0, "out"],
        [TURN + 0.14, 0],
        [TURN + 0.3, -5, "sway"],
        [POP, -5],
        [POP + 0.08, 4, "out"],
        [POP + 0.5, 0, "sway"],
      ],
    },
    head: {
      r: sequence([
        [0, 10],
        [COME + 0.3, 10],
        [LAND, 6, "sway"],
        [LAND + 0.14, -6, "out"],
        [LAND + 0.5, 0, "sway"],
        // What is wrong with this one?
        [LOOK - 0.1, 0],
        [LOOK, -9, "out"],
        [LOOK + 0.34, -9],
        [LOOK + 0.44, 13, "out"],
        [TAP - 0.22, 13],
        [TAP - 0.09, -14, "sway"],
        [TAP, 6, "in"],
        [TAP + 0.14, -4, "out"],
        [TAP + 0.27, -10, "sway"],
        [TAP + 0.36, 7, "in"],
        [TAP + 0.5, 0, "out"],
        [ASK + 0.5, 0],
        [ASK + 0.6, 13, "out"],
        [TURN - 0.12, 13],
        [TURN - 0.02, 0, "out"],
        // Chin up, offended.
        [TURN + 0.16, 0],
        [TURN + 0.28, -14, "out"],
        [POP, -14],
        [POP + 0.08, 8, "out"],
        [POP + 0.4, 0, "sway"],
        [STARE + 0.42, 0],
        [STARE + 0.5, -10, "out"],
        [LEAVE - 0.24, -10],
        [LEAVE - 0.12, 0, "out"],
      ]),
      y: [
        [0, 0],
        [ASK + 0.12, 0],
        [ASK + 0.32, -0.9, "sway"],
        [ASK + 0.6, 0, "sway"],
        [POP, 0],
        [POP + 0.06, 1.6, "out"],
        [POP + 0.18, -1, "out"],
        [POP + 0.5, 0.6, "sway"],
        [POP + 0.8, 0, "sway"],
      ],
    },
    ...cards([
      [ASK, "front"],
      [TURN - 0.1, "side"],
      [STARE, "front"],
      [LEAVE - 0.24, "side"],
    ]),
    eye: {
      s: [
        [0, 1],
        ...blink(LOOK + 0.62),
        ...blink(TURN + 0.42),
        [POP + 0.02, 1],
        [POP + 0.08, 1.45, "out"],
        [STARE, 1.45],
        [LEAVE, 1, "sway"],
      ],
    },
    eyes: {
      s: [
        [0, 1],
        ...blink(ASK + 0.34),
        ...blink(ASK + 0.74),
        [STARE - 0.1, 1.3, "cut"],
        [STARE + 0.24, 1.3],
        ...blink(STARE + 0.26),
        ...blink(STARE + 0.46),
      ],
    },
    // One petal stays on his beak.
    worn: {
      o: [
        [0, 0],
        [POP + 0.2, 1, "cut"],
      ],
      x: [
        [0, 0],
        [STARE + 0.045, -7.2, "cut"],
        [LEAVE - 0.195, 0, "cut"],
      ],
      y: [
        [0, 0],
        [STARE + 0.045, 0.8, "cut"],
        [LEAVE - 0.195, 0, "cut"],
      ],
      r: [
        [0, 0],
        [POP + 0.2, 0],
        [POP + 0.5, 22, "out"],
        [POP + 0.8, 0, "sway"],
        [LEAVE + 0.05, 0],
        [LEAVE + 0.3, -26, "sway"],
      ],
    },
    "wing-shut": {
      o: flying.map(([at, shown, ease]) => [at, 1 - shown, ease]),
    },
    "wing-open": { o: flying, s: beats(0) },
    "far-wing": { o: flying, s: beats(0.02) },
    // The fork closes on the twig and flies open when he starts.
    "fork-near": {
      r: [
        [0, 0],
        [LAND, -14],
        [LAND + 0.2, 8, "sway"],
        [LAND + 0.5, 0, "sway"],
        [POP, 0],
        [POP + 0.08, -24, "out"],
        [POP + 0.5, -12],
        [POP + 0.8, 0, "sway"],
        [LEAVE, 0],
        [LEAVE + 0.1, -12, "out"],
      ],
    },
    "fork-far": {
      r: [
        [0, 0],
        [LAND, 14],
        [LAND + 0.2, -6, "sway"],
        [LAND + 0.5, 0, "sway"],
        [POP, 0],
        [POP + 0.08, 22, "out"],
        [POP + 0.5, 12],
        [POP + 0.8, 0, "sway"],
        [LEAVE, 0],
        [LEAVE + 0.1, 12, "out"],
      ],
    },

    "petal-a": petal([150, 10, 0.62], [64, 22, 6, 0]),
    "petal-b": petal([206, 12, 0.7], [88, 20, -7, 0.1]),
    "petal-c": petal([226, 7, 0.6], [108, 21, 6, 0.03]),
    "petal-d": petal([170, 14, 0.76], [130, 19, -6, 0.16]),
    "petal-e": petal([236, 10, 0.72], [184, 14, 7, 0.06]),
  },
  loose: {
    tail: { hz: 3, damping: 0.32, drag: 0.1, limit: 30, along: 170 },
  },
};
