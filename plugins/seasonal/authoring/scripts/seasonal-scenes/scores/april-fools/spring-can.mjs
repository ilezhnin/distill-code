// Everybody waits for the lid. The lid rattles, and nothing. When all is calm again the
// spring comes out of the bottom.
import { arc, shake, sequence, valueAt } from "../../moves.mjs";
import { add, crawl, dip, pins, stalks } from "./lib/snail.mjs";

const END = 14;
const FLOOR = 32;
/** Where the tin stands, the snail watches and the fish looks out. */
const SPOT = 114;
const SEAT = 72;
const HIDE = 152;
/** The tin with its lid. */
const TALL = 16.6;

const DOWN = 0.45;
const LAND = 1.6;
const COME = 1.35;
const STOP = 3.05;
const PEEK = 2.6;
const RATTLE = 3.75;
const AGAIN = 5.35;
const SLAM = AGAIN + 0.86;
const CLOSER = 7.0;
const BANG = 8.35;
const OUT = 9.65;
const SLIP = 10.4;
const HAT = 10.86;
const GO = 11.35;
const HOME = 12.05;

const rad = Math.PI / 180;
const turn = ([x, y], degrees) => {
  const [sin, cos] = [Math.sin(degrees * rad), Math.cos(degrees * rad)];
  return [x * cos - y * sin, x * sin + y * cos];
};

/** How the tin leans: first on its thread, later on its spring. */
const lean = sequence(
  [
    [0, 5],
    [DOWN, 5],
    [0.95, -4.4, "sway"],
    [1.36, 2.2, "sway"],
    [LAND, 0, "sway"],
  ],
  [
    [AGAIN + 0.1, 0],
    [AGAIN + 0.24, 3, "out"],
    [AGAIN + 0.36, 0, "in"],
    [AGAIN + 0.5, -3.4, "out"],
    [AGAIN + 0.64, 0, "in"],
  ],
  [
    [BANG, 0],
    [BANG + 0.12, -4, "out"],
    [BANG + 0.42, 8, "sway"],
    [BANG + 0.74, -6.6, "sway"],
    [BANG + 1.06, 5, "sway"],
    [BANG + 1.38, -3, "sway"],
  ],
  [
    [SLIP - 0.42, 4, "sway"],
    [SLIP, -13, "sway"],
    [SLIP + 0.36, 7, "sway"],
    [SLIP + 0.68, -3.4, "sway"],
    [GO, 0, "sway"],
  ],
  [
    [GO + 0.2, -5, "in"],
    [GO + 0.36, 5, "sway"],
    [GO + 0.52, 0, "out"],
    [GO + 0.66, -5, "in"],
    [GO + 0.82, 6, "sway"],
    [GO + 0.98, 0, "out"],
    [GO + 1.12, 4, "in"],
    [GO + 1.5, 26, "in"],
  ],
);
const top = [
  [0, -7],
  [DOWN, -7],
  [1.44, FLOOR - 4.4, "sway"],
  [1.48, FLOOR - 4.4],
  [LAND, FLOOR, "drop"],
];
/** The foot of the spring on its way out. */
const first = arc([GO + 0.2, SPOT, FLOOR], [GO + 0.52, SPOT + 25, FLOOR], 5);
const second = arc(
  [GO + 0.66, SPOT + 25, FLOOR],
  [GO + 0.98, SPOT + 53, FLOOR],
  5.4,
);
const last = arc(
  [GO + 1.12, SPOT + 53, FLOOR],
  [GO + 1.62, SPOT + 84, FLOOR + 42],
  3,
);
const footX = sequence([[0, SPOT]], first.x, second.x, last.x);
const footY = sequence(
  [[0, FLOOR]],
  [
    [AGAIN + 0.1, FLOOR],
    [AGAIN + 0.24, FLOOR - 2.6, "throw"],
    [AGAIN + 0.36, FLOOR, "drop"],
    [AGAIN + 0.5, FLOOR - 3.6, "throw"],
    [AGAIN + 0.64, FLOOR, "drop"],
  ],
  first.y,
  second.y,
  last.y,
);
/** The length of the spring that shows. */
const long = sequence(
  [
    [0, 0],
    [BANG, 0],
    [BANG + 0.07, 13.4, "out"],
    [BANG + 0.2, 8, "sway"],
    [BANG + 0.36, 13.2, "sway"],
    [BANG + 0.54, 10.8, "sway"],
    [BANG + 0.74, 13, "sway"],
    [BANG + 0.96, 11.8, "sway"],
    [BANG + 1.2, 12.3, "sway"],
  ],
  [
    [GO, 12.3],
    [GO + 0.14, 6, "sway"],
    [GO + 0.2, 14, "in"],
    [GO + 0.36, 10, "sway"],
    [GO + 0.52, 11.6],
    [GO + 0.59, 5.6, "out"],
    [GO + 0.66, 14, "in"],
    [GO + 0.82, 9.8, "sway"],
    [GO + 0.98, 11.6],
    [GO + 1.05, 5.4, "out"],
    [GO + 1.12, 13.4, "in"],
    [GO + 1.28, 9.6, "sway"],
    [GO + 1.5, 12, "sway"],
  ],
);
/** The tin itself nods a little later than its spring. */
const nod = sequence(
  [[0, 0]],
  [
    [BANG, 0],
    [BANG + 0.2, -3, "sway"],
    [BANG + 0.5, 5, "sway"],
    [BANG + 0.82, -4, "sway"],
    [BANG + 1.14, 2.6, "sway"],
    [SLIP - 0.3, 1, "sway"],
    [SLIP, -6, "sway"],
    [SLIP + 0.42, 5, "sway"],
    [SLIP + 0.76, -2, "sway"],
    [GO, 0, "sway"],
    [GO + 1.6, 6, "sway"],
  ],
);

/** The lid opens on the side of the snail. */
const lid = sequence(
  [
    [0, 0],
    [LAND + 0.02, 0],
    [LAND + 0.1, 9, "out"],
    [LAND + 0.2, 0, "drop"],
    [LAND + 0.26, 3, "out"],
    [LAND + 0.33, 0, "drop"],
  ],
  [
    [RATTLE, 0],
    [RATTLE + 0.07, 6, "out"],
    [RATTLE + 0.13, 0, "in"],
    [RATTLE + 0.21, 9, "out"],
    [RATTLE + 0.29, 1, "in"],
    [RATTLE + 0.37, 7, "out"],
    [RATTLE + 0.45, 0, "in"],
    [RATTLE + 0.55, 11, "out"],
    [RATTLE + 0.66, 0, "drop"],
  ],
  [
    [AGAIN, 0],
    [AGAIN + 0.07, 12, "out"],
    [AGAIN + 0.14, 2, "in"],
    [AGAIN + 0.24, 20, "out"],
    [AGAIN + 0.36, 3, "in"],
    [AGAIN + 0.5, 25, "out"],
    [AGAIN + 0.64, 6, "in"],
    [AGAIN + 0.76, 31, "out"],
    [SLAM, 0, "drop"],
  ],
  [
    [BANG, 0],
    [BANG + 0.08, 8, "out"],
    [BANG + 0.2, 0, "drop"],
  ],
);
const slide = [
  [0, 0],
  [SLIP - 0.16, 0],
  [SLIP, -3.4, "in"],
];

/** Where the middle of the lid is when it leaves the tin, and where the top of the
 * shell waits for it. */
const leaves = (() => {
  const [rootTurn, boxTurn] = [valueAt(lean, SLIP), valueAt(nod, SLIP)];
  const inBox = turn([-3.4, -15.1], boxTurn);
  const [x, y] = turn([inBox[0], inBox[1] - valueAt(long, SLIP)], rootTurn);
  return { x: SPOT + x, y: FLOOR + y, r: rootTurn + boxTurn };
})();
const SUNK = 1.4;
const TOP = 18.5;
const crown = { x: SEAT - 3.4 - 2.5, y: FLOOR - 3 + SUNK - TOP };
const flight = arc(
  [SLIP, leaves.x - crown.x, leaves.y - crown.y],
  [HAT, 0, 0],
  0.4,
);

const come = crawl(COME, STOP, 37, SEAT, 4);
const home = crawl(HOME + 0.1, 13.02, 0, -35, 3);

export default {
  scene: "can",
  seconds: END,
  prefix: "fools",
  floor: FLOOR,
  parts: {
    peeper: { pin: [HIDE, FLOOR] },
    thread: { pin: [SPOT, -4] },
    tin: {},
    coil: { in: "tin" },
    box: { in: "tin" },
    bottom: { in: "box", pin: [-7.2, 0] },
    lid: { in: "box", pin: [7.4, -14] },
    snail: {},
    ...pins,
    hat: { in: "shell", pin: [0, -TOP] },
  },
  poses: {
    thread: {
      s: (at) => [
        1,
        at < LAND
          ? Math.max(0, valueAt(top, at) - TALL + 4.6)
          : valueAt(
              [
                [LAND, FLOOR - TALL + 4.6],
                [LAND + 0.12, FLOOR - TALL + 3],
                [LAND + 0.42, 0, "in"],
              ],
              at,
            ),
      ],
    },
    tin: {
      xy: (at) =>
        at < LAND
          ? [SPOT - TALL * Math.sin(valueAt(lean, at) * rad), valueAt(top, at)]
          : [valueAt(footX, at), valueAt(footY, at)],
      r: lean,
    },
    coil: { s: (at) => [1, Math.max(0.02, valueAt(long, at) / 14)] },
    box: {
      y: (at) => -valueAt(long, at),
      x: sequence(
        [[0, 0]],
        shake(RATTLE, RATTLE + 0.68, { hz: 9, amount: 0.7, fade: 0.3 }),
        shake(AGAIN, SLAM - 0.1, { hz: 9, amount: 1, fade: 0.3 }),
      ),
      r: (at) =>
        valueAt(nod, at) +
        valueAt(
          sequence(
            [[0, 0]],
            shake(RATTLE + 0.03, RATTLE + 0.7, {
              hz: 9,
              amount: 1.6,
              fade: 0.4,
            }),
          ),
          at,
        ),
      s: sequence(
        [
          [0, 1],
          [LAND, 1],
          [LAND + 0.07, [1.09, 0.87], "out"],
          [LAND + 0.2, [0.97, 1.04], "sway"],
          [LAND + 0.36, 1, "sway"],
        ],
        [
          [SLAM, 1],
          [SLAM + 0.06, [1.08, 0.88], "out"],
          [SLAM + 0.2, [0.98, 1.03], "sway"],
          [SLAM + 0.34, 1, "sway"],
        ],
        [
          [BANG, 1],
          [BANG + 0.05, [0.94, 1.06], "out"],
          [BANG + 0.2, [1.06, 0.93], "sway"],
          [BANG + 0.4, 1, "sway"],
        ],
      ),
    },
    bottom: {
      r: [
        [0, 0],
        [BANG, 0],
        [BANG + 0.09, 104, "out"],
        [BANG + 0.4, 84, "sway"],
      ],
    },
    lid: {
      r: lid,
      x: slide,
      o: [
        [0, 1],
        [SLIP, 0, "cut"],
      ],
    },
    hat: {
      x: sequence([[0, flight.x[0][1]]], flight.x),
      y: sequence([[0, flight.y[0][1]]], flight.y, [
        [HAT + 0.09, -2.4, "throw"],
        [HAT + 0.18, 0, "drop"],
        [HAT + 0.24, -0.7, "throw"],
        [HAT + 0.3, 0, "drop"],
      ]),
      r: sequence(
        [[0, leaves.r]],
        [
          [SLIP, leaves.r],
          [HAT, -190, "linear"],
        ],
        [
          [HAT + 0.1, -173, "out"],
          [HAT + 0.22, -192, "sway"],
          [HAT + 0.4, -187, "sway"],
        ],
      ),
      o: [
        [0, 0],
        [SLIP, 1, "cut"],
      ],
    },

    snail: {
      x: (at) =>
        come.x(at) +
        (at > HOME ? home.x(at) : 0) +
        valueAt(
          [
            [0, 0],
            [SLAM, 0],
            [SLAM + 0.1, -1.6, "out"],
            [CLOSER, -1.6],
            [CLOSER + 0.5, 1.4, "sway"],
            [BANG, 1.4],
            [BANG + 0.1, -4.4, "out"],
            [BANG + 0.34, -3.4, "sway"],
            [HOME + 0.1, -3.4],
            [HOME + 0.6, 0, "sway"],
          ],
          at,
        ),
      y: [
        [0, FLOOR + 30],
        [COME - 0.4, FLOOR + 30],
        [COME + 0.2, FLOOR, "out"],
        [12.85, FLOOR],
        [13.12, FLOOR + 34, "in"],
      ],
      s: [
        [0, [1, 1]],
        [HOME - 0.04, [1, 1]],
        [HOME + 0.04, [0.14, 1.03], "in"],
        [HOME + 0.05, [-0.14, 1.03], "cut"],
        [HOME + 0.15, [-1, 1], "out"],
      ],
    },
    sole: {
      s: add(
        [
          [0, [1, 1]],
          [SLAM, [1, 1]],
          [SLAM + 0.1, [0.92, 1.08], "out"],
          [CLOSER, [1, 1], "sway"],
          [CLOSER + 0.5, [1.1, 0.92], "sway"],
          [BANG, [1.1, 0.92]],
          [BANG + 0.09, [0.45, 0.3], "out"],
          [OUT + 0.1, [0.45, 0.3]],
          [OUT + 0.5, [0.8, 0.8], "sway"],
          [HAT, [0.8, 0.8]],
          [HAT + 0.06, [0.6, 0.5], "out"],
          [HAT + 0.4, [0.86, 0.86], "sway"],
          [HOME - 0.3, [1, 1], "sway"],
        ],
        come.sole,
        home.sole,
      ),
    },
    shell: {
      x: add(come.shellX, home.shellX),
      y: add(
        [
          [0, 0],
          [BANG + 0.03, 0],
          [BANG + 0.12, 3, "drop"],
          [BANG + 0.2, 1.8, "throw"],
          [BANG + 0.28, 3, "drop"],
          [OUT, 3],
          [OUT + 0.4, SUNK, "sway"],
          [HAT, SUNK],
          [HAT + 0.06, 3, "out"],
          [HAT + 0.36, 0.8, "sway"],
          [HOME - 0.3, 0, "sway"],
        ],
        come.shellY,
        home.shellY,
      ),
      r: add(
        [
          [0, 0],
          [SLAM, 0],
          [SLAM + 0.12, -6, "out"],
          [SLAM + 0.5, 0, "sway"],
          [BANG, 0],
          [BANG + 0.1, -17, "out"],
          [BANG + 0.36, 9, "sway"],
          [BANG + 0.62, -5, "sway"],
          [BANG + 0.86, 2, "sway"],
          [BANG + 1.06, 0, "sway"],
          [HAT, 0],
          [HAT + 0.08, -5, "out"],
          [HAT + 0.3, 2, "sway"],
          [HAT + 0.5, 0, "sway"],
        ],
        come.shell,
        home.shell,
      ),
    },
    neck: {
      x: [
        [0, 0],
        [CLOSER, 0],
        [CLOSER + 0.5, 1.6, "sway"],
        [BANG, 1.6],
        [BANG + 0.08, -9, "out"],
        [OUT, -9],
        [OUT + 0.3, -3, "out"],
        [HAT, -3],
        [HAT + 0.06, -7, "out"],
        [HAT + 0.36, -2, "sway"],
        [HOME - 0.3, 0, "sway"],
      ],
      y: [
        [0, 0],
        [BANG, 0],
        [BANG + 0.08, 1.4, "out"],
        [OUT, 1.4],
        [OUT + 0.3, 1, "sway"],
        [HOME - 0.3, 0, "sway"],
      ],
      s: [
        [0, [1, 1]],
        [CLOSER, [1, 1]],
        [CLOSER + 0.5, [1.04, 1.12], "sway"],
        [BANG, [1.04, 1.12]],
        [BANG + 0.08, [0.4, 0.3], "out"],
        [OUT, [0.4, 0.3]],
        [OUT + 0.3, [0.86, 0.8], "out"],
        [HAT, [0.86, 0.8]],
        [HAT + 0.06, [0.6, 0.45], "out"],
        [HAT + 0.4, [0.92, 0.95], "sway"],
        [HOME - 0.3, [1, 1], "sway"],
      ],
      r: add(
        [
          [0, 0],
          [LAND + 0.05, 0],
          [LAND + 0.15, -7, "out"],
          [LAND + 0.6, 0, "sway"],
          [RATTLE + 0.05, 0],
          [RATTLE + 0.17, -9, "out"],
          [RATTLE + 0.75, -9],
          [RATTLE + 1.05, 9, "sway"],
          [AGAIN + 0.05, 9],
          [AGAIN + 0.18, -14, "out"],
          [SLAM, -14],
          [SLAM + 0.08, -24, "out"],
          [SLAM + 0.55, -24],
          [CLOSER - 0.1, 0, "sway"],
          [CLOSER, 0],
          [CLOSER + 0.5, 25, "sway"],
          [BANG, 25],
          [BANG + 0.08, -30, "out"],
          [OUT, -30],
          [OUT + 0.3, 0, "out"],
          [SLIP + 0.04, 0],
          [SLIP + 0.16, -10, "out"],
          [HAT, -14],
          [HAT + 0.06, 6, "out"],
          [HAT + 0.4, 0, "sway"],
          [GO + 0.2, 0],
          [GO + 0.5, 12, "sway"],
          [HOME - 0.1, 12],
          [HOME + 0.1, 0, "sway"],
        ],
        come.neck,
        home.neck,
      ),
    },
    "stalk-near": {
      r: sequence(
        [
          [0, -7],
          [RATTLE + 0.02, -7],
          [RATTLE + 0.12, -22, "out"],
          [RATTLE + 0.8, -22],
          [RATTLE + 1.05, 8, "sway"],
        ],
        [
          [AGAIN + 0.02, 8],
          [AGAIN + 0.12, -30, "out"],
          [SLAM + 0.5, -34],
          [CLOSER, -7, "sway"],
          [CLOSER + 0.5, 14, "sway"],
          [BANG, 14],
          [BANG + 0.07, -20, "out"],
          [OUT + 0.3, 16, "sway"],
        ],
        [
          [SLIP, 16],
          [SLIP + 0.14, -10, "out"],
          [HAT + 0.45, -10],
          [HAT + 0.6, -38, "out"],
          [GO + 0.2, -38],
          [GO + 0.4, 10, "sway"],
          [HOME, 0, "sway"],
        ],
      ),
      s: sequence([[0, [1, 1]]], dip(4.72), dip(6.62), [
        [BANG, [1, 1]],
        [BANG + 0.06, [0.8, 0.12], "out"],
        [OUT + 0.08, [0.8, 0.12]],
        [OUT + 0.36, [1, 1], "spring"],
        [HAT, [1, 1]],
        [HAT + 0.05, [0.9, 0.2], "out"],
        [HAT + 0.28, [0.9, 0.2]],
        [HAT + 0.5, [1, 1], "spring"],
      ]),
    },
    "stalk-far": {
      r: sequence(
        [
          [0, 11],
          [RATTLE + 0.04, 11],
          [RATTLE + 0.14, -8, "out"],
          [RATTLE + 0.84, -8],
          [RATTLE + 1.1, 20, "sway"],
        ],
        [
          [AGAIN + 0.04, 20],
          [AGAIN + 0.14, -14, "out"],
          [SLAM + 0.55, -16],
          [CLOSER + 0.04, 11, "sway"],
          [CLOSER + 0.54, 26, "sway"],
          [BANG, 26],
          [BANG + 0.07, -8, "out"],
          [OUT + 0.7, 30, "sway"],
        ],
        [
          [SLIP + 0.04, 30],
          [SLIP + 0.18, 4, "out"],
          [HAT + 0.5, 4],
          [HAT + 0.66, -22, "out"],
          [GO + 0.24, -22],
          [GO + 0.44, 24, "sway"],
          [HOME, 14, "sway"],
        ],
      ),
      s: sequence([[0, [1, 1]]], dip(4.75), dip(6.65), [
        [BANG, [1, 1]],
        [BANG + 0.06, [0.8, 0.12], "out"],
        [OUT + 0.5, [0.8, 0.12]],
        [OUT + 0.76, [1, 1], "spring"],
        [HAT, [1, 1]],
        [HAT + 0.05, [0.9, 0.2], "out"],
        [HAT + 0.34, [0.9, 0.2]],
        [HAT + 0.56, [1, 1], "spring"],
      ]),
    },

    // It looks over the edge with one eye and is gone when it matters.
    peeper: {
      y: sequence(
        [
          [0, 30],
          [PEEK, 30],
          [PEEK + 0.3, -1.6, "out"],
          [PEEK + 0.6, 0, "sway"],
        ],
        [
          [AGAIN + 0.08, 0],
          [AGAIN + 0.2, 6, "out"],
          [SLAM + 0.7, 6],
          [CLOSER + 0.4, -2.6, "sway"],
          [BANG + 0.02, -2.6],
          [BANG + 0.13, 32, "in"],
        ],
        [
          [GO - 0.5, 32],
          [GO - 0.15, 0.4, "out"],
          [GO + 0.58, 0.4],
          [GO + 0.68, 20, "out"],
          [GO + 1, 20],
          [GO + 1.2, 2, "out"],
          [12.75, 2],
          [13, 34, "in"],
        ],
      ),
      r: sequence(
        [
          [0, -4],
          [PEEK + 0.3, -4],
          [PEEK + 0.7, -15, "sway"],
        ],
        [
          [AGAIN + 0.1, -15],
          [AGAIN + 0.2, -4, "out"],
          [SLAM + 0.7, -4],
          [CLOSER + 0.4, -19, "sway"],
          [BANG, -19],
          [BANG + 0.1, 0, "out"],
        ],
        [
          [GO - 0.5, -10],
          [GO + 0.3, -14],
          [GO + 0.56, -4, "sway"],
          [GO + 1.02, 6],
          [GO + 1.3, 18, "sway"],
        ],
      ),
    },
  },
  loose: {
    ...stalks,
    bottom: { hz: 2.3, damping: 0.18, drag: 0.22, along: 0, limit: 50 },
  },
};
