// Somebody tapes a paper fish to a snail. It feels that something is there, and the fish
// is always on the side where it does not look.
import { shake, sequence, valueAt } from "../../moves.mjs";
import { add, crawl, dip, pins, stalks } from "./lib/snail.mjs";

const END = 14;
const FLOOR = 32;
const REST = 96;
const AWAY = 206;
/** The crown of the shell, where the tape sticks. */
const CROWN = [-3.4, -20];

const COME = 0.5;
const STOP = 2.35;
const LOWER = 2.55;
const WAIT = 3.3;
const TAP = 3.86;
const LOOK = 4.75;
const FRONT = 5.75;
const AGAIN = 6.45;
const QUICK = 6.8;
const ONCE = 7.12;
const FACE = 7.45;
const FRIGHT = 8.7;
const RUN = 9.1;
const LEAP = 9.78;
const OUT = 10.64;
const RELIEF = 11.42;
const THERE = 11.7;
const SINK = 12.5;

const come = crawl(COME, STOP, 37, REST, 5);
const crownY = FLOOR + CROWN[1];
/** The end of the thread on the stage. It comes down behind the snail, thinks about it,
 * and is there at once. */
const end = [
  [0, -30],
  [LOWER, -30],
  [WAIT, crownY - 3, "sway"],
  [TAP - 0.2, crownY - 5.4, "sway"],
  [TAP, crownY + 0.6, "in"],
  [TAP + 0.12, crownY],
  [TAP + 0.5, -10, "in"],
];
const behind = [
  [0, -20],
  [WAIT, -20],
  [TAP - 0.2, -22.5, "sway"],
  [TAP, 0, "in"],
];

/** Turns the neck like a card, to the back or to the front, and stretches it. */
const look = (turns, tall) => {
  const keys = [[0, [1, 1]]];
  let side = 1;
  for (const [at, to, up = tall] of turns) {
    const before = keys.at(-1)[1][1];
    keys.push(
      [at, [side, before]],
      [at + 0.05, [side * 0.14, (before + up) / 2], "in"],
      [at + 0.06, [to * 0.14, (before + up) / 2], "cut"],
      [at + 0.13, [to, up], "out"],
    );
    side = to;
  }
  return keys;
};
const [LEFT, RIGHT] = [58, -58];

export default {
  scene: "stowaway",
  seconds: END,
  prefix: "fools",
  floor: FLOOR,
  parts: {
    thread: { pin: [REST + CROWN[0], -4] },
    snail: {},
    ...pins,
    fish: { in: "snail", pin: CROWN },
  },
  poses: {
    thread: { x: behind, s: (at) => [1, Math.max(0, valueAt(end, at) + 4.4)] },
    fish: {
      x: behind,
      y: sequence(
        [[0, -46]],
        end
          .filter(([at]) => at <= TAP)
          .map(([at, y, ease]) => [at, y - crownY, ease]),
        [
          [TAP + 0.1, 0.6, "out"],
          [TAP + 0.24, 0, "sway"],
        ],
      ),
      o: [
        [0, 0],
        [LOWER, 1, "cut"],
      ],
      r: sequence(
        [
          [0, 0],
          [LOWER, -5],
          [LOWER + 0.4, 5, "sway"],
          [WAIT, -3, "sway"],
          [TAP - 0.1, 0, "sway"],
          [TAP + 0.02, 0],
          [TAP + 0.12, LEFT, "in"],
        ],
        [
          [LOOK + 0.04, LEFT],
          [LOOK + 0.16, RIGHT, "in"],
        ],
        [
          [FRONT + 0.03, RIGHT],
          [FRONT + 0.14, LEFT, "in"],
        ],
        [
          [AGAIN + 0.02, LEFT],
          [AGAIN + 0.1, RIGHT, "in"],
          [QUICK + 0.02, RIGHT],
          [QUICK + 0.1, LEFT, "in"],
          [ONCE + 0.02, LEFT],
          [ONCE + 0.1, RIGHT, "in"],
        ],
        // This time it stays where it is, in front of the snail, and nods.
        [
          [FACE + 0.5, RIGHT],
          [FACE + 0.72, -70, "sway"],
          [FACE + 0.94, RIGHT, "sway"],
          [FRIGHT + 0.1, RIGHT],
          [FRIGHT + 0.3, -50, "sway"],
        ],
        [
          [RUN - 0.02, -50],
          [RUN + 0.16, 84, "sway"],
        ],
        shake(RUN + 0.18, LEAP + 0.3, {
          hz: 6,
          amount: 15,
          around: 86,
          fade: 0,
        }),
        // Out of the ground it comes up like the hand of a clock.
        [
          [OUT - 0.3, 78],
          [THERE, 78],
          [THERE + 0.62, 238, "sway"],
        ],
      ),
    },
    snail: {
      x: (at) =>
        come.x(at) +
        valueAt(
          [
            [0, 0],
            [FRIGHT + 0.08, 0],
            [RUN - 0.1, -7, "sway"],
            [RUN, -7.6],
            [RUN + 0.22, 12, "in"],
            [LEAP, 92, "linear"],
            [LEAP + 0.44, 142, "linear"],
            [LEAP + 0.5, 142],
            [OUT - 0.16, AWAY - REST, "sway"],
          ],
          at,
        ),
      y: sequence(
        [
          [0, FLOOR + 30],
          [COME - 0.35, FLOOR + 30],
          [COME + 0.25, FLOOR, "out"],
        ],
        [
          [RUN + 0.05, FLOOR],
          [RUN + 0.16, FLOOR - 1.6, "throw"],
          [RUN + 0.28, FLOOR, "drop"],
          [RUN + 0.38, FLOOR - 1.8, "throw"],
          [RUN + 0.5, FLOOR, "drop"],
          [LEAP - 0.06, FLOOR + 0.6, "out"],
          [LEAP + 0.12, FLOOR - 6, "throw"],
          [LEAP + 0.46, FLOOR + 38, "drop"],
        ],
        [
          [OUT, FLOOR + 38],
          [OUT + 0.36, FLOOR + 14.6, "out"],
          [RELIEF - 0.1, FLOOR + 15.6, "sway"],
          [SINK, FLOOR + 15.6],
          [SINK + 0.14, FLOOR + 13.4, "sway"],
          [SINK + 0.48, FLOOR + 48, "in"],
        ],
      ),
      r: [
        [0, 0],
        [RUN, 0],
        [RUN + 0.2, -7, "out"],
        [LEAP - 0.06, -4],
        [LEAP + 0.06, -20, "out"],
        [LEAP + 0.44, 48, "in"],
        [LEAP + 0.6, 48],
        [OUT - 0.16, -40],
      ],
    },
    sole: {
      s: add(
        [
          [0, [1, 1]],
          [TAP, [1, 1]],
          [TAP + 0.08, [1.05, 0.88], "out"],
          [TAP + 0.4, [1, 1], "sway"],
          [FRIGHT, [1, 1]],
          [RUN - 0.08, [0.76, 1.2], "sway"],
          [RUN + 0.1, [1.26, 0.8], "out"],
          [LEAP, [1.2, 0.84]],
          [LEAP + 0.5, [1, 1]],
        ],
        come.sole,
      ),
    },
    shell: {
      x: add(come.shellX, [
        [0, 0],
        [RUN - 0.1, 1.2, "sway"],
        [RUN + 0.12, -3, "out"],
        [LEAP, -2.4],
        [LEAP + 0.5, 0],
      ]),
      y: add(come.shellY, [
        [0, 0],
        [TAP - 0.01, 0],
        [TAP + 0.06, 1.3, "out"],
        [TAP + 0.24, -0.4, "sway"],
        [TAP + 0.4, 0, "sway"],
      ]),
      r: add(come.shell, [
        [0, 0],
        [TAP - 0.01, 0],
        [TAP + 0.07, -6, "out"],
        [TAP + 0.3, 2, "sway"],
        [TAP + 0.5, 0, "sway"],
        [LOOK, 0],
        [LOOK + 0.12, 7, "out"],
        [FRONT, 6],
        [FRONT + 0.12, -5, "out"],
        [AGAIN, -3],
        [AGAIN + 0.09, 7, "out"],
        [QUICK, 6],
        [QUICK + 0.09, -5, "out"],
        [ONCE, -4],
        [ONCE + 0.09, 7, "out"],
        [FACE, 6],
        [FACE + 0.2, 0, "sway"],
        [FRIGHT + 0.06, 0],
        [RUN - 0.08, 8, "sway"],
        [RUN + 0.12, -15, "out"],
        [LEAP, -10],
        [LEAP + 0.5, 0],
      ]),
    },
    neck: {
      s: sequence(
        look([
          [LOOK, -1, 1.26],
          [FRONT, 1, 1.06],
          [AGAIN, -1, 1.26],
          [QUICK, 1, 1.1],
          [ONCE, -1, 1.26],
          [FACE, 1, 1.12],
        ]),
        [
          [FRIGHT, [1, 1.12]],
          [FRIGHT + 0.09, [0.92, 1.26], "out"],
          [RUN - 0.08, [0.9, 1.16], "sway"],
          [RUN + 0.08, [1.2, 0.98], "out"],
          [LEAP, [1.14, 1]],
          [LEAP + 0.5, [1, 1]],
        ],
        [
          [OUT, [1, 1]],
          [OUT + 0.4, [1, 1.16], "out"],
        ],
        [
          [RELIEF - 0.2, [1, 1.16]],
          [RELIEF + 0.1, [1, 0.96], "sway"],
          [THERE + 0.12, [1, 0.96]],
          [THERE + 0.24, [0.94, 1.14], "out"],
        ],
      ),
      x: [
        [0, 0],
        [LOOK, 0],
        [LOOK + 0.14, -11, "out"],
        [FRONT, -11],
        [FRONT + 0.14, 0, "out"],
        [AGAIN, 0],
        [AGAIN + 0.12, -11, "out"],
        [QUICK, -11],
        [QUICK + 0.12, 0, "out"],
        [ONCE, 0],
        [ONCE + 0.12, -11, "out"],
        [FACE, -11],
        [FACE + 0.13, 0, "out"],
      ],
      r: add(come.neck, [
        [0, 0],
        [STOP, 0],
        [STOP + 0.5, 12, "sway"],
        [TAP + 0.02, 12],
        [TAP + 0.13, -9, "out"],
        [LOOK - 0.1, -7],
        [LOOK + 0.13, 0, "out"],
        [FACE + 0.1, 0],
        [FACE + 0.24, -4, "out"],
        [FRIGHT, -4],
        [FRIGHT + 0.09, -20, "out"],
        [RUN - 0.08, -24, "sway"],
        [RUN + 0.08, 26, "out"],
        [LEAP, 20],
        [LEAP + 0.5, 0],
        [RELIEF - 0.2, 0],
        [RELIEF + 0.1, 13, "sway"],
        [THERE + 0.12, 13],
        [THERE + 0.22, -8, "out"],
      ]),
    },
    "stalk-near": {
      r: sequence(
        [
          [0, -7],
          [STOP, -7],
          [STOP + 0.6, 12, "sway"],
          [TAP + 0.02, 12],
          [TAP + 0.1, -10, "out"],
          [LOOK, -10],
        ],
        [
          [LOOK + 0.16, 22, "out"],
          [LOOK + 0.5, 22],
          [LOOK + 0.62, 2, "out"],
          [FRONT, 2],
          [FRONT + 0.14, -7, "out"],
          [AGAIN, -7],
          [AGAIN + 0.12, 20, "out"],
          [QUICK, 20],
          [QUICK + 0.12, -7, "out"],
          [ONCE, -7],
          [ONCE + 0.12, 20, "out"],
          [FACE, 20],
        ],
        // Both eyes on the one eye of the fish.
        [
          [FACE + 0.14, 18, "out"],
          [FRIGHT, 18],
          [FRIGHT + 0.08, -22, "out"],
          [RUN, -26],
          [RUN + 0.1, -34, "out"],
          [LEAP + 0.5, -7],
        ],
        [
          [OUT + 0.3, 30],
          [OUT + 0.42, 2, "out"],
          [RELIEF - 0.3, 2],
          [RELIEF, 46, "sway"],
          [THERE + 0.32, 46],
          [THERE + 0.42, 4, "out"],
        ],
      ),
      s: sequence(
        [[0, [1, 1]]],
        dip(4.36),
        dip(8.06),
        [
          [FRIGHT, [1, 1]],
          [FRIGHT + 0.08, [0.94, 1.34], "out"],
          [RUN + 0.1, [0.94, 1.3]],
          [LEAP + 0.5, [1, 1]],
        ],
        dip(RELIEF),
      ),
    },
    "stalk-far": {
      r: sequence(
        [
          [0, 11],
          [STOP, 11],
          [STOP + 0.6, 24, "sway"],
          [TAP + 0.04, 24],
          [TAP + 0.12, 12, "out"],
          [LOOK, 12],
        ],
        [
          [LOOK + 0.18, 38, "out"],
          [LOOK + 0.54, 38],
          [LOOK + 0.66, 20, "out"],
          [FRONT, 20],
          [FRONT + 0.16, 11, "out"],
          [AGAIN, 11],
          [AGAIN + 0.13, 34, "out"],
          [QUICK, 34],
          [QUICK + 0.13, 11, "out"],
          [ONCE, 11],
          [ONCE + 0.13, 34, "out"],
          [FACE, 34],
        ],
        [
          [FACE + 0.16, 30, "out"],
          [FRIGHT, 30],
          [FRIGHT + 0.08, 14, "out"],
          [RUN, 14],
          [RUN + 0.1, -18, "out"],
          [LEAP + 0.5, 11],
        ],
        [
          [OUT + 0.3, 48],
          [OUT + 0.45, 20, "out"],
          [RELIEF - 0.3, 20],
          [RELIEF, 60, "sway"],
          [THERE + 0.36, 60],
          [THERE + 0.46, 22, "out"],
        ],
      ),
      s: sequence(
        [[0, [1, 1]]],
        dip(4.39),
        dip(8.09),
        [
          [FRIGHT, [1, 1]],
          [FRIGHT + 0.08, [0.94, 1.34], "out"],
          [RUN + 0.1, [0.94, 1.3]],
          [LEAP + 0.5, [1, 1]],
        ],
        dip(RELIEF + 0.03),
      ),
    },
  },
  loose: {
    ...stalks,
    fish: { hz: 2.7, damping: 0.34, drag: 0.1, along: 90, limit: 40 },
  },
};
