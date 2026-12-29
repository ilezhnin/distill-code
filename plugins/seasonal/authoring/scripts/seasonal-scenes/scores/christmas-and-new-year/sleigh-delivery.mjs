// A reindeer brings a tree. He stops and poses for the reader, and the sleigh behind him
// does not stop. So the tree is delivered, but it is still tied to the sleigh.
import {
  arc,
  bits,
  blink,
  cards,
  shake,
  steps,
  sequence,
  valueAt,
} from "../../moves.mjs";
import { add, ground, keyed, on, over } from "./lib/ground.mjs";

const END = 14;

const IN = 0.4;
const STOP = 2.95;
const POSE = 3.3;
const CREEP = 4.2;
const HIT = 5.3;
const PLOP = 5.59;
const LAND = 6.2;
const GLIDE = 6.65;
const HOP = 8.2;
const AWAY = 8.95;
const SHINE = 9.05;
const TUG = 10.1;
const ZIP = 10.42;
const CRASH = 11.2;
const PEEK = 11.5;
const DUCK = 12.7;

/** The same points as `way` in scenes.tsx. */
const height = ground([
  [-60, 132],
  [22, 66],
  [48, 44],
  [66, 33.4],
  [84, 30.6],
  [126, 29],
  [166, 30.6],
  [192, 30.6],
  [214, 29.4],
  [234, 36],
  [262, 62],
  [330, 130],
]);
const CREST = 224;

const START = 31;
const HERE = 168;
/** From the middle of his body down to the snow. */
const TALL = 9.4;
/** The sleigh keeps that far behind him. */
const REIN = 40;
/** Where he sits in it, and how he leans. */
const SEAT = [4.6, -8.35];
const LEAN = -30;
/** Where the tree comes down. */
const TREE = 112;

/* Him, on his own feet. The first ones he sets where one can see them. */
const x = [
  [0, START],
  [IN, START],
  [STOP - 0.6, HERE - 17.5, "linear"],
  [STOP, HERE, "throw"],
];
const SEEN = 0.94;
const CYCLES = 5;
const phase = (at) =>
  ((valueAt(x, at) - valueAt(x, SEEN)) / (HERE - valueAt(x, SEEN))) * CYCLES;
const walks = [
  [0, 1],
  [STOP - 0.5, 1],
  [STOP, 0, "sway"],
];
/** Twice in a stride he sinks onto the legs that stand. */
const dip = (at) =>
  valueAt(walks, at) * 0.7 * (1 - Math.cos(phase(at) * 4 * Math.PI));
const nod = (late) => (at) =>
  valueAt(walks, at) * Math.sin(phase(at - late) * 4 * Math.PI);
const feet = Object.fromEntries(
  Object.entries(
    steps(x, {
      start: SEEN,
      end: STOP,
      stride: 20,
      ground: 0.5,
      lift: 3.6,
      floor: 30,
      reach: 5.4,
      feet: {
        "hind-near": [-5.9, 0],
        "fore-near": [4.7, 1],
        "hind-far": [-3.6, 1],
        "fore-far": [6.8, 0],
      },
    }),
  ).map(([name, keys]) => [
    name,
    keys.map(([at, [px], ...how]) => [at, [px, height(px)], ...how]),
  ]),
);

/* The sleigh. It stands on the top of the hill, and then it does not. */
const drive = sequence(
  x.map(([at, px, ease]) => [at, px - REIN, ease]),
  [
    [STOP + 0.28, HERE - REIN + 1.6, "out"],
    [STOP + 0.6, HERE - REIN + 0.6, "sway"],
    [CREEP, HERE - REIN + 0.6],
    [HIT, 143, "drop"],
    [PLOP, 151, "linear"],
    [PLOP + 0.2, 153.4, "throw"],
  ],
);
const slide = (at) => {
  const t = Math.min(at, AWAY) - GLIDE;
  if (t < 0) return valueAt(drive, at);
  return 153.4 + 20 * t * t + (t > 1.45 ? 24 * (t - 1.45) ** 2 : 0);
};
const sleighLean = sequence(
  [
    [0, 0],
    [STOP - 0.5, 0],
    [STOP - 0.1, 2.4, "sway"],
    [STOP + 0.3, -2.4, "sway"],
    [STOP + 0.7, 0, "sway"],
    [CREEP - 0.35, 0],
    [CREEP - 0.05, -2.6, "sway"],
    [CREEP + 0.3, 2, "sway"],
    [HIT, 1, "sway"],
  ],
  [
    [PLOP, 0, "in"],
    [PLOP + 0.08, 6.5, "out"],
    [PLOP + 0.26, -2.6, "sway"],
    [PLOP + 0.44, 1, "sway"],
    [PLOP + 0.6, 0, "sway"],
    [GLIDE - 0.1, 0],
    [GLIDE + 0.25, -2.4, "sway"],
    [GLIDE + 0.7, 0, "sway"],
  ],
  [
    [HOP - 0.12, 0],
    [HOP, -5, "in"],
    [HOP + 0.2, 4, "sway"],
    [HOP + 0.36, 0, "sway"],
  ],
);
const sleighUp = arc([HOP, 0, 0], [HOP + 0.2, 0, 0], 1).y;
const sleigh = (at) => {
  const px = slide(at);
  const { y, r } = over(height, px, -11, 12);
  return {
    x: px,
    y: y + valueAt(sleighUp, at),
    r: r + valueAt(sleighLean, at),
  };
};

/* Him, from his feet to his seat, and once more behind the last hill. */
const push = [
  [0, 0],
  [STOP - 0.1, 0],
  [STOP + 0.16, 1.8, "out"],
  [STOP + 0.35, 0, "sway"],
  [POSE + 0.3, -0.6, "sway"],
];
const lift = [
  [0, 0],
  [STOP, 0],
  [STOP + 0.16, 1.2, "out"],
  [STOP + 0.34, 0, "sway"],
  [POSE + 0.12, 1, "sway"],
  [POSE + 0.36, -0.5, "out"],
];
const turned = [
  [0, 0],
  [STOP - 0.55, 0],
  [STOP - 0.25, -6, "sway"],
  [STOP + 0.14, 4, "out"],
  [STOP + 0.35, 0, "sway"],
  [POSE + 0.36, -3, "out"],
];
const standing = (at) => {
  const px = valueAt(x, at);
  const { y, r } = over(height, px, -5.7, 5.4);
  return {
    x: px + valueAt(push, at),
    y: y - TALL + dip(at) + valueAt(lift, at),
    r: r * 0.9 + valueAt(turned, at),
  };
};
/** How much of his way down he has done. */
const down = [
  [0, 0],
  [HIT + 0.02, 0],
  [PLOP, 1, "in"],
];
const settle = sequence(
  [
    [0, 0],
    [PLOP, 0],
    [PLOP + 0.07, 1.2, "out"],
    [PLOP + 0.22, -1, "sway"],
    [PLOP + 0.38, 0.3, "sway"],
    [PLOP + 0.5, 0, "sway"],
  ],
  arc([HOP + 0.03, 0, 0], [HOP + 0.28, 0, 0], 0.6).y,
);
const leans = sequence(
  [
    [0, 0],
    [HIT, 0],
    [HIT + 0.06, 5, "out"],
    [PLOP, LEAN - 9, "sway"],
    [PLOP + 0.1, LEAN + 5, "out"],
    [PLOP + 0.28, LEAN - 3, "sway"],
    [PLOP + 0.46, LEAN, "sway"],
  ],
  [
    [GLIDE, LEAN],
    [GLIDE + 0.3, LEAN - 3, "sway"],
    [HOP - 0.1, LEAN - 1],
    [HOP + 0.1, LEAN + 5, "sway"],
    [HOP + 0.4, LEAN - 2, "sway"],
  ],
);
const looks = [
  [AWAY, 76],
  [PEEK, 76],
  [PEEK + 0.46, 33.4, "sway"],
  [DUCK, 33.4],
  [DUCK + 0.32, 76, "in"],
];
const deer = (at) => {
  if (at < HIT + 0.02)
    return { ...standing(at), r: standing(at).r + valueAt(leans, at) };
  if (at > AWAY) return { x: 221, y: valueAt(looks, at), r: -80 };
  const share = valueAt(down, at);
  const stands = standing(HIT);
  const rides = sleigh(at);
  const [px, py] = on(rides, SEAT);
  return {
    x: stands.x + (px - stands.x) * share,
    y:
      stands.y +
      (py - stands.y) * share -
      0.6 * share * (1 - share) +
      valueAt(settle, at),
    r: stands.r * (1 - share) + rides.r * share + valueAt(leans, at),
  };
};
const pose = (thing, turn = 0.9) => ({
  xy: keyed((at) => [thing(at).x, thing(at).y], END, 0.2),
  r: keyed((at) => thing(at).r, END, turn),
});

/* The tree. It turns around its middle, 10 px over its foot. */
const zip = (at) => {
  const t = Math.min(at, ZIP + 1) - ZIP;
  // It breaks loose, races over the snow and goes over the edge at the same speed.
  const full = 0.46;
  return t <= 0
    ? 0
    : t < full
      ? 265 * t * t
      : 265 * full * full + 2 * 265 * full * (t - full);
};
const sunk = [
  [0, 1],
  [LAND, -0.4],
  [LAND + 0.06, 1.8, "out"],
  [LAND + 0.24, 1.2, "sway"],
  [TUG, 1.2],
  [ZIP, 0.4, "sway"],
  [ZIP + 0.1, -0.4, "out"],
];
const sways = sequence(
  [
    [0, -360],
    [LAND, -360 - 10],
  ],
  shake(LAND + 0.02, LAND + 1, { hz: 2.9, amount: 12, around: -360 }),
  shake(TUG + 0.06, ZIP - 0.02, {
    hz: 8,
    amount: 3,
    around: -360,
    grow: 0.5,
    fade: 0,
  }),
  [
    [ZIP, -360],
    [ZIP + 0.13, -360 - 34, "out"],
    [ZIP + 0.32, -360 - 17, "sway"],
    [ZIP + 0.5, -360 - 27, "sway"],
    [ZIP + 0.72, -360 + 24, "sway"],
  ],
);
const planted = (at) => {
  const px = TREE + zip(at);
  const r = valueAt(sways, at);
  const [mx, my] = on(
    { x: px, y: height(px) + valueAt(sunk, at), r },
    [0, -10],
  );
  return { x: mx, y: my, r };
};
const LEAVES = PLOP + 0.05;
const loaded = [
  [0, 0],
  [STOP, 0],
  [STOP + 0.18, 6, "out"],
  [STOP + 0.46, -4, "sway"],
  [STOP + 0.74, 2, "sway"],
  [STOP + 1, 0, "sway"],
  [CREEP + 0.1, 0],
  [CREEP + 0.4, -3, "sway"],
  [HIT, 0, "sway"],
];
const carried = (at) => {
  const rides = sleigh(at);
  const r = rides.r + valueAt(loaded, at);
  const [fx, fy] = on(rides, [-9.4, -4.4]);
  const [mx, my] = on({ x: fx, y: fy, r }, [0, -10]);
  return { x: mx, y: my, r };
};
const flies = (() => {
  const [from, to] = [carried(LEAVES), planted(LAND)];
  const way = arc([LEAVES, from.x, from.y], [LAND, to.x, to.y], 2.4);
  const turns = [
    [LEAVES, from.r],
    [LAND, to.r, "linear"],
  ];
  return (at) => ({
    x: valueAt(way.x, at),
    y: valueAt(way.y, at),
    r: valueAt(turns, at),
  });
})();
const tree = (at) =>
  at < LEAVES ? carried(at) : at < LAND ? flies(at) : planted(at);

/* What ties them together: from `a` to `b`, drawn `size` px long. It rests while nobody sees it. */
const tied = (a, b, size, [from, to], sag = () => 1) => {
  const seen = (track) => (at) => track(Math.min(to, Math.max(from, at)));
  const far = (at) => {
    const [[ax, ay], [bx, by]] = [a(at), b(at)];
    return [
      Math.hypot(bx - ax, by - ay),
      (Math.atan2(by - ay, bx - ax) * 180) / Math.PI,
    ];
  };
  return {
    xy: keyed(seen(a), END, 0.2),
    r: keyed(
      seen((at) => far(at)[1]),
      END,
      12 / size,
    ),
    s: keyed(
      seen((at) => [Math.max(0.01, far(at)[0] / size), sag(far(at)[0])]),
      END,
      0.02,
    ),
    o: [
      [0, from > 0 ? 0 : 1],
      ...(from > 0 ? [[from, 1, "cut"]] : []),
      [to, 0, "cut"],
    ],
  };
};
const knot = (at) => on(tree(at), [0, 8]);
const end = (at) => {
  const [bx, by] = on(sleigh(at), [-15, -3.6]);
  return bx < CREST
    ? [bx, Math.min(by + Math.max(0, (bx - 135) * 0.12), height(bx) - 0.6)]
    : [CREST, height(CREST) - 1];
};
const hum = shake(TUG, ZIP, { hz: 11, amount: 0.7, fade: 0.5 });

const seat = (at, point, ease = "sway") => [at, point, ease, { on: "deer" }];
/** Each foot trots, stands, flies up at the hit and comes down in the sleigh. Later it
 * hangs behind the hill. */
const leg = (name, { off, flung, kick, rests }) => [
  seat(0, [feet[name][0][1][0] - valueAt(x, SEEN), 8.6]),
  seat(SEEN - 0.12, [feet[name][0][1][0] - valueAt(x, SEEN), 8.6]),
  ...feet[name],
  [off, feet[name].at(-1)[1]],
  seat(off + 0.13, flung),
  seat(PLOP + 0.02, kick),
  seat(PLOP + 0.26, rests, "in"),
  seat(AWAY, rests),
  seat(AWAY + 0.02, [name.startsWith("hind") ? -4 : 2, 8.6], "cut"),
];

export default {
  scene: "sleigh",
  seconds: END,
  prefix: "christmas",
  floor: 30,
  parts: {
    bank: {},
    mound: {},
    cord: {},
    "cord-taut": {},
    rope: {},
    tree: {},
    light: { in: "tree", pin: [0, -7.4] },
    cargo: {},
    hull: {},
    deer: {},
    tail: { in: "deer", pin: [-7.7, -1.7] },
    neck: { in: "deer", pin: [5.16, -1.9] },
    head: { in: "neck", pin: [3.27, -5.93] },
    side: { in: "head" },
    eye: { in: "side", pin: [2.56, -0.86] },
    ear: { in: "side", pin: [-1.33, -1.9] },
    front: { in: "head", pin: [2.4, 0] },
    trophy: { in: "front", pin: [-4.6, -9.4] },
    "ear-left": { in: "front", pin: [-2.85, -2.5] },
    "ear-right": { in: "front", pin: [2.85, -2.5] },
    eyes: { in: "front", pin: [0, -0.95] },
    "crumb-a": {},
    "crumb-b": {},
    "crumb-c": {},
    "crumb-d": {},
    "crumb-e": {},
  },
  poses: {
    bank: {
      y: [
        [0, 8],
        [0.45, 0, "out"],
        [END - 0.8, 0],
        [END - 0.25, 10, "in"],
      ],
    },
    mound: {
      y: sequence([
        [0, 14],
        [0.55, 0, "out"],
        [CRASH, 0],
        [CRASH + 0.05, 1.2, "out"],
        [CRASH + 0.12, -0.8],
        [CRASH + 0.22, 0],
        [END - 0.85, 0],
        [END - 0.25, 14, "in"],
      ]),
    },

    rope: tied(
      (at) => on(sleigh(at), [16.4, -8.8]),
      (at) => on(deer(at), [-5, -0.6]),
      10,
      [0, HIT + 0.14],
      (far) => Math.min(1.6, Math.max(0.75, 0.75 + (19.6 - far) * 0.12)),
    ),
    cord: tied(knot, end, 100, [LEAVES + 0.16, TUG]),
    "cord-taut": tied(
      (at) => add(knot, (at) => [0, valueAt(hum, at)])(at),
      end,
      100,
      [TUG, ZIP + 0.64],
    ),

    cargo: pose(sleigh),
    hull: pose(sleigh),
    tree: pose(tree),
    light: {
      o: [
        [0, 0],
        [SHINE, 0],
        [SHINE + 0.1, 1, "out"],
        [SHINE + 0.32, 0.72, "sway"],
        [SHINE + 0.62, 1, "sway"],
      ],
    },

    deer: pose(deer),
    tail: {
      r: sequence(
        [[0, 0]],
        shake(POSE + 0.2, POSE + 0.95, { hz: 4, amount: 16 }),
        [
          [HIT, 0],
          [HIT + 0.1, 30, "out"],
          [PLOP + 0.3, 8, "sway"],
        ],
      ),
    },
    neck: {
      r: keyed(
        add(
          (at) => 3 * nod(0.05)(at),
          sequence(
            [
              [0, 0],
              [IN, 0],
              [STOP - 0.5, -2],
              [STOP - 0.2, -8, "sway"],
              [STOP + 0.16, 12, "out"],
              [STOP + 0.35, 0, "sway"],
              [POSE + 0.36, -4, "out"],
              [HIT, -4],
            ],
            [
              [HIT + 0.08, -8, "out"],
              [PLOP, 42, "sway"],
              [PLOP + 0.09, 52, "out"],
              [PLOP + 0.3, 36, "sway"],
              [PLOP + 0.5, 40, "sway"],
            ],
            [
              [GLIDE, 40],
              [GLIDE + 0.35, 35, "sway"],
              [HOP - 0.1, 44, "sway"],
              [HOP + 0.1, 42, "sway"],
              [HOP + 0.36, 46, "sway"],
            ],
            [
              [AWAY, 46],
              [AWAY + 0.02, 80, "cut"],
            ],
          ),
        ),
        END,
        1,
      ),
    },
    head: {
      r: keyed(
        add(
          (at) => -2 * nod(0.1)(at),
          sequence(
            [
              [0, 0],
              [STOP - 0.2, 4, "sway"],
              [STOP + 0.2, -6, "out"],
              [STOP + 0.36, 0, "sway"],
              [POSE + 0.14, 8, "out"],
            ],
            // He shows the reader one side and the other.
            [
              [POSE + 0.28, -9, "out"],
              [POSE + 0.76, -9],
              [POSE + 0.9, 10, "out"],
              [HIT - 0.36, 10],
              [HIT - 0.26, 3, "out"],
              [HIT, 3],
            ],
            [
              [HIT + 0.1, 10, "out"],
              [PLOP, -8, "sway"],
              [PLOP + 0.1, 4, "out"],
              [PLOP + 0.36, -9, "sway"],
            ],
            [
              [AWAY, -9],
              [AWAY + 0.02, 0, "cut"],
              [PEEK + 0.56, 0],
              [PEEK + 0.68, -8, "out"],
              [DUCK, -8],
              [DUCK + 0.2, 0, "sway"],
            ],
          ),
        ),
        END,
        1,
      ),
    },
    ...cards([[POSE, "front"]]),
    trophy: {
      o: [
        [0, 0],
        [AWAY + 0.02, 1, "cut"],
      ],
      r: [
        [0, -14],
        [PEEK + 0.4, -14],
        [PEEK + 0.62, 6, "sway"],
        [PEEK + 0.84, -6, "sway"],
        [PEEK + 1.04, 0, "sway"],
      ],
    },
    eye: { s: [[0, 1], ...blink(1.9), ...blink(STOP + 0.1)] },
    ear: {
      r: keyed(
        add(
          (at) => 9 * nod(0.14)(at),
          [
            [0, 0],
            [STOP, 0],
            [STOP + 0.1, 26, "out"],
            [STOP + 0.33, 0, "sway"],
          ],
        ),
        END,
        2,
      ),
    },
    eyes: {
      x: [
        [0, 0],
        [HIT - 0.34, 0],
        [HIT - 0.28, -0.8, "out"],
        [HIT, -0.8],
        [HIT + 0.08, 0, "out"],
      ],
      s: sequence(
        [[0, 1]],
        blink(POSE + 0.5),
        blink(POSE + 1.16),
        [
          [HIT - 0.34, 1],
          [HIT - 0.26, 1.22, "out"],
          [PLOP, 1.22],
          [PLOP + 0.05, [1.2, 0.12], "out"],
          [PLOP + 0.18, [1.2, 0.12]],
          [PLOP + 0.26, 1.25, "out"],
          [LAND + 0.08, 1.25],
          [LAND + 0.18, 1, "sway"],
        ],
        blink(LAND + 0.24),
        blink(LAND + 0.46),
        blink(HOP - 0.6),
        blink(PEEK + 0.84),
      ),
    },
    // One hears it, and then the other one.
    "ear-left": {
      r: sequence([
        [0, 0],
        [POSE + 0.1, 24],
        [POSE + 0.3, 0, "sway"],
        [HIT - 0.4, 0],
        [HIT - 0.32, 26, "out"],
        [HIT, 26],
        [HIT + 0.08, 48, "out"],
        [PLOP + 0.02, 40],
        [PLOP + 0.14, -30, "out"],
        [PLOP + 0.34, 10, "sway"],
        [PLOP + 0.52, 0, "sway"],
        [GLIDE + 0.5, 0],
        [GLIDE + 1.2, 8, "sway"],
        [HOP + 0.06, -10, "out"],
        [HOP + 0.3, 14, "sway"],
        [AWAY, 0],
        [PEEK + 0.44, -24],
        [PEEK + 0.6, 0, "spring"],
      ]),
    },
    "ear-right": {
      r: sequence([
        [0, 0],
        [POSE + 0.1, -24],
        [POSE + 0.3, 0, "sway"],
        [HIT - 0.32, 0],
        [HIT - 0.24, -26, "out"],
        [HIT, -26],
        [HIT + 0.08, -48, "out"],
        [PLOP + 0.02, -40],
        [PLOP + 0.16, 30, "out"],
        [PLOP + 0.36, -10, "sway"],
        [PLOP + 0.54, 0, "sway"],
        [GLIDE + 0.5, 0],
        [GLIDE + 1.2, -40, "sway"],
        [HOP + 0.06, -20, "out"],
        [HOP + 0.3, -56, "sway"],
        [AWAY, 0],
        [PEEK + 0.5, 24],
        [PEEK + 0.66, 0, "spring"],
      ]),
    },

    "crumb-a": bits([
      [STOP - 0.3, 175, 5, 184, STOP + 0.16],
      [LAND, 109, 9, 99, LAND + 0.56],
      [HOP - 0.02, 196, 8, 186, HOP + 0.5],
      [CRASH, 232, 22, 214, CRASH + 0.9],
    ]),
    "crumb-b": bits([
      [STOP - 0.26, 177, 7, 190, STOP + 0.28],
      [LAND, 115, 11, 126, LAND + 0.62],
      [HOP, 190, 11, 178, HOP + 0.6],
      [CRASH + 0.02, 236, 26, 231, CRASH + 1.0],
    ]),
    "crumb-c": bits([
      [STOP - 0.12, 176, 5, 181, STOP + 0.3],
      [LAND + 0.01, 112, 6, 105, LAND + 0.46],
      [ZIP + 0.04, 112, 10, 98, ZIP + 0.6],
      [CRASH + 0.03, 240, 18, 254, CRASH + 0.86],
    ]),
    "crumb-d": bits([
      [PLOP, 146, 5, 138, PLOP + 0.42],
      [LAND + 0.01, 113, 5, 119, LAND + 0.42],
      [ZIP + 0.06, 115, 7, 106, ZIP + 0.5],
      [CRASH + 0.05, 234, 14, 224, CRASH + 0.74],
    ]),
    "crumb-e": bits([
      [PLOP, 166, 6, 177, PLOP + 0.46],
      [ZIP + 0.02, 109, 13, 90, ZIP + 0.66],
      [CRASH + 0.01, 238, 23, 244, CRASH + 0.95],
    ]),
  },
  legs: {
    "hind-far": {
      in: "deer",
      hip: [-4.8, 0.86],
      bones: [4.82, 5.68],
      bend: -1,
      foot: leg("hind-far", {
        off: HIT + 0.05,
        flung: [8, 6.6],
        kick: [8.4, 1.8],
        rests: [4.6, 2.4],
      }),
    },
    "hind-near": {
      in: "deer",
      hip: [-5.68, 0.69],
      bones: [4.82, 5.68],
      bend: -1,
      foot: leg("hind-near", {
        off: HIT + 0.01,
        flung: [6, 7.4],
        kick: [6.6, 4],
        rests: [3.8, 2.9],
      }),
    },
    "fore-far": {
      in: "deer",
      hip: [6.02, 1.03],
      bones: [4.82, 5.68],
      bend: 1,
      foot: leg("fore-far", {
        off: HIT + 0.12,
        flung: [13.4, 7],
        kick: [15.4, 2.4],
        rests: [7.4, 8.4],
      }),
    },
    "fore-near": {
      in: "deer",
      hip: [4.82, 1.03],
      bones: [4.82, 5.68],
      bend: 1,
      foot: leg("fore-near", {
        off: HIT + 0.09,
        flung: [11.4, 8],
        kick: [13.6, 4.4],
        rests: [5.6, 8.8],
      }),
    },
  },
  loose: {
    tail: { hz: 2.6, damping: 0.34, drag: 0.12, limit: 34 },
  },
};
