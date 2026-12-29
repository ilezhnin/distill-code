// Four bees weave their ribbons around a maypole. The braid is perfect, and one of the
// bees is part of it.
import { fitKeys } from "../../keys.mjs";
import { blink, flap, shake, valueAt } from "../../moves.mjs";

const END = 15.2;
/** The pole, and between which heights the ribbons are braided on it. */
const X = 134;
const [TIE, FOOT] = [7.4, 25.4];

const RISE = 0.3;
const DANCE = 3.75;
const DONE = 7.85;
const EYES = 8.95;
const STARTLE = 9.6;
const TRY = 10.3;
/** Two friends have the ribbons, lean back, and at last the braid gives way. */
const GRAB = 10.95;
const TUG = 11.5;
const FREE = 11.85;
const LAND = 12.45;
const LEAVE = 13.2;
const TURNS = 2;

const ease = (share) => {
  const s = Math.min(1, Math.max(0, share));
  return s * s * (3 - 2 * s);
};
const during = (at, from, to) => (at - from) / (to - from);
const mix = (a, b, share) => a + (b - a) * share;

/** How far the dance has come, 0 to 1, and where the braid ends at any moment. */
const danced = (at) => ease(during(at, DANCE, DONE));
const unwound = (at) => ease(during(at, TUG + 0.06, TUG + 0.66));
const tie = (at) => mix(mix(TIE, FOOT, danced(at)), TIE, unwound(at));

/**
 * The bees: where on the ring they start, which way round they go, when they come out of
 * the flowers and where they end up to look at their work. Their places on the ring keep
 * two on each side of the pole, so that nobody hides behind another one.
 */
const crew = [
  { start: 180, way: 1, comes: 1, hang: -6, look: [93, 15.5] },
  {
    start: 0,
    way: 1,
    comes: 1.25,
    hang: 5,
    look: [168, 12.5],
    duck: [172, 25],
  },
  {
    start: 75,
    way: -1,
    comes: 1.52,
    hang: 1.6,
    look: [192, 20],
    duck: [192, 28],
  },
  { start: 255, way: -1, comes: 1.85, hang: -2, look: [X, 16] },
];
const LAST = 3;
/** The last one winds itself in. It goes behind the pole after one round. */
const CAUGHT = (DANCE + DONE) / 2;

const angle = ({ start, way }, at) =>
  ((start + way * TURNS * 360 * danced(at)) * Math.PI) / 180;
const radius = (bee, at) => {
  const wide = mix(41, 22, danced(at));
  return bee === crew[LAST]
    ? wide * (1 - ease(during(at, CAUGHT - 0.75, CAUGHT)))
    : wide;
};
/** On the ring: x across, y a little lower in front and higher behind the pole, and over
 * and under each other. */
const ring = (bee, at) => {
  const turn = angle(bee, at);
  const near = Math.sin(turn);
  const over =
    2.4 *
    bee.way *
    Math.sin(2 * turn) *
    Math.min(1, 4 * danced(at) * (1 - danced(at)) + 0.2);
  return [
    X + radius(bee, at) * Math.cos(turn),
    mix(17.5, 24, danced(at)) + (near > 0 ? 2.2 : 5) * near + over,
  ];
};
/** Nobody hangs in the air without moving. */
const bob = (index, at) => 1.1 * Math.sin(at * 3.6 + index * 1.9);

const ways = crew.map((bee, index) => {
  const { comes, hang, look } = bee;
  const there = comes + 0.85;
  const [ringX, ringY] = ring(bee, DANCE);
  const [endX, endY] = ring(bee, DONE);
  const home = LEAVE + [0, 0.16, 0.3][index];
  const clumsy = index === LAST;
  const before = {
    // It takes its ribbon and goes on to its place at once.
    x: [
      [0, 43],
      [comes, 43],
      [there, X + hang, "sway"],
      [there + 0.14, X + hang],
      [there + 0.66, ringX, "sway"],
    ],
    y: [
      [0, 60],
      [comes - 0.01, 60],
      [comes, 40, "cut"],
      [comes + 0.38, clumsy ? 17 : 11 + index * 2, "out"],
      ...(clumsy ? [[comes + 0.6, 22, "sway"]] : []),
      [there, 23, "sway"],
      [there + 0.14, 23],
      [there + 0.66, ringY, "sway"],
      // One breath together before they start.
      [DANCE - 0.22, ringY],
      [DANCE - 0.1, ringY + 1.6, "sway"],
      [DANCE, ringY, "sway"],
    ],
  };
  const side = index ? 1 : -1;
  const [backX, backY] = [look[0] + side * 6, look[1]];
  const helps = index < 2;
  /** The two on the right get out of the way when the last one comes flying. */
  const { duck } = bee;
  const [waitX, waitY] = helps ? [X + side * 40, look[1]] : [backX, backY];
  const after = clumsy
    ? {
        x: [
          [FREE, X + 4],
          [LAND, 222, "linear"],
          [LAND + 0.2, 228, "throw"],
          [LAND + 0.98, 228],
          [LAND + 1.8, 43, "sway"],
        ],
        y: [
          [FREE, 16],
          [FREE + 0.24, 8.4, "throw"],
          [LAND, 29.4, "drop"],
          [LAND + 0.1, 26.6, "throw"],
          [LAND + 0.2, 29.4, "drop"],
          [LAND + 0.86, 29.4],
          [LAND + 1.08, 15, "sway"],
          [LAND + 1.25, 21, "sway"],
          [LAND + 1.41, 14, "sway"],
          [LAND + 1.58, 20, "sway"],
          [LAND + 1.8, 38, "in"],
          [LAND + 1.94, 60, "linear"],
        ],
      }
    : {
        x: [
          [DONE, endX],
          [DONE + 0.6, look[0], "sway"],
          [STARTLE, look[0]],
          [STARTLE + 0.12, backX, "out"],
          // They lean back into the ribbons, and nothing moves for half a second.
          ...(helps
            ? [
                [GRAB - 0.38, backX],
                [GRAB, X + side * 11, "sway"],
                [GRAB + 0.06, X + side * 11],
                [GRAB + 0.2, X + side * 17, "out"],
                ...shake(GRAB + 0.2, TUG, {
                  hz: 9,
                  amount: 0.9,
                  around: X + side * 17.4,
                  fade: 0,
                }).slice(1),
                [TUG + 0.24, waitX, "out"],
              ]
            : []),
          ...(duck
            ? [
                [FREE + 0.02, waitX],
                [FREE + 0.17, duck[0], "out"],
                [LAND + 0.15, duck[0]],
                [LAND + 0.55, backX, "sway"],
              ]
            : []),
          [home, duck ? backX : waitX],
          [home + 0.85, 43, "sway"],
        ],
        y: [
          [DONE, endY],
          [DONE + 0.6, look[1], "sway"],
          [STARTLE, look[1]],
          [STARTLE + 0.1, look[1] - 3.4, "out"],
          [STARTLE + 0.45, look[1], "sway"],
          ...(helps
            ? [
                [GRAB - 0.38, look[1]],
                [GRAB, 25, "sway"],
                [GRAB + 0.2, 24, "out"],
                [TUG, 24],
                [TUG + 0.24, 20, "out"],
                ...(duck ? [] : [[TUG + 0.75, waitY, "sway"]]),
              ]
            : []),
          ...(duck
            ? [
                [FREE + 0.02, helps ? 19 : waitY],
                [FREE + 0.17, duck[1], "out"],
                [LAND + 0.15, duck[1]],
                [LAND + 0.6, look[1], "sway"],
              ]
            : []),
          [home, look[1]],
          [home + 0.3, look[1] - 4, "sway"],
          [home + 0.86, 38, "in"],
          [home + 1, 60, "linear"],
        ],
      };
  const [until, from] = clumsy ? [CAUGHT, FREE] : [DONE, DONE];
  const pick = (axis, at) => {
    if (at < DANCE) return valueAt(axis ? before.y : before.x, at);
    if (at < until) return ring(bee, at)[axis];
    if (at < from) return axis ? 16 : X;
    return valueAt(axis ? after.y : after.x, at);
  };
  /** It holds still while it sits on the ground, on the ring and when it pulls. */
  const airy = (at) =>
    at < comes + 0.3 ||
    (clumsy && at > FREE) ||
    (at > DANCE && at < DONE) ||
    (helps && at > GRAB && at < TUG)
      ? 0
      : 1;
  return {
    x: (at) => pick(0, at),
    y: (at) =>
      pick(1, at) + airy(at) * bob(index, at) * Math.min(1, (at - comes) * 2),
  };
});

/** The moments when a bee turns round, as [seconds, the way it looks from then on]. */
const turns = crew.map((bee, index) => {
  const list = [[0, "right"]];
  const looks = (at) =>
    Math.sin(angle(bee, at)) * bee.way > 0 ? "left" : "right";
  const until = index === LAST ? CAUGHT - 0.02 : DONE;
  if (looks(DANCE + 0.05) === "left") list.push([DANCE - 0.42, "left"]);
  for (let at = DANCE + 0.06; at < until; at += 1 / 240) {
    if (looks(at) !== list.at(-1)[1]) list.push([at, looks(at)]);
  }
  if (index === LAST)
    list.push([CAUGHT, "none"], [FREE, "right"], [LAND + 0.88, "left"]);
  else {
    const toPole = index === 0 ? "right" : "left";
    if (list.at(-1)[1] !== toPole)
      list.push([index === 2 ? DONE + 0.5 : DONE + 0.12, toPole]);
    if (toPole === "right") list.push([LEAVE - 0.05, "left"]);
  }
  return list;
});
const shows = (index, side) =>
  turns[index].map(([at, look]) => [at, look === side ? 1 : 0, "cut"]);
/** Thin while it turns, and larger in front than behind. */
const size = (index, at) => {
  const near = Math.min(
    ...turns[index]
      .slice(1)
      .filter(([, look]) => look !== "none")
      .map(([moment]) => Math.abs(at - moment)),
  );
  const facing = Math.sin(angle(crew[index], at));
  const depth =
    at > DANCE && at < DONE
      ? (facing > 0 ? 0.06 : 0.2) *
        facing *
        Math.min(1, (at - DANCE) * 4, (DONE - at) * 4)
      : 0;
  return [(1 + depth) * Math.min(1, 0.28 + near / 0.11), 1 + depth];
};
/** Noses go up when they climb and down when they dive, and up again when they pull. */
const lean = (index, at) => {
  if (index < 2 && at > GRAB + 0.04 && at < TUG)
    return (
      -26 * ease((at - GRAB - 0.04) / 0.16) + 3 * Math.sin((at - GRAB) * 56)
    );
  const { x, y } = ways[index];
  const [vx, vy] = [
    (x(at + 0.04) - x(at - 0.04)) / 0.08,
    (y(at + 0.04) - y(at - 0.04)) / 0.08,
  ];
  return Math.max(
    -24,
    Math.min(24, (Math.atan2(vy, Math.abs(vx) + 60) * 180) / Math.PI),
  );
};
/** Keys for a move that is written as a function, `slack` off at most. */
const keys = (move, from, to, slack) => {
  const count = Math.max(2, Math.ceil((to - from) * 60));
  return fitKeys(
    Array.from({ length: count + 1 }, (_, step) => {
      const at = from + ((to - from) * step) / count;
      return [at, move(at)];
    }),
    slack,
  ).map(([at, value, how], index) => [at, value, index ? how : "cut"]);
};
/** When a card is on the stage. While the other one is, it needs no poses. */
const views = (index, side) =>
  turns[index].flatMap(([at, look], turn) =>
    look === side
      ? [[at, Math.min(turns[index][turn + 1]?.[0] ?? END, LEAVE + 1.5)]]
      : [],
  );
const seen = (index, side, move, slack) =>
  views(index, side).flatMap(([from, to]) =>
    keys(move, Math.max(from, crew[index].comes - 0.02), to - 0.001, slack),
  );

/** It turns over twice in the air, lands dizzy and sways before it knows where home is. */
const tumble = [
  [FREE, 0],
  [LAND, 720, "linear"],
  [LAND + 0.18, 738, "out"],
  [LAND + 0.4, 706, "sway"],
  [LAND + 0.6, 731, "sway"],
  [LAND + 0.78, 714, "sway"],
  [LAND + 0.88, 720, "sway"],
];
const beats = (index, side) =>
  views(index, side).flatMap(([at, to]) => {
    const from = Math.max(at, crew[index].comes);
    // It does not fly while it is thrown and while everything turns.
    const flown =
      index === LAST && at >= FREE && at < LAND ? [LAND + 0.8, to] : [from, to];
    const count = Math.max(1, Math.round((flown[1] - flown[0]) * 5.5));
    return flap(flown[0] + 0.001, flown[1] - 0.002, {
      beats: count,
      up: [1, 1],
      down: [1, 0.3],
    });
  });
const bees = Object.fromEntries(
  crew.flatMap((_, index) =>
    ["right", "left"].flatMap((side) => {
      const name = `${side}-${index + 1}`;
      const face = side === "right" ? 1 : -1;
      return [
        [
          name,
          {
            xy: seen(
              index,
              side,
              (at) => [ways[index].x(at), ways[index].y(at)],
              0.42,
            ),
            s: seen(index, side, (at) => size(index, at), 0.05),
            r: seen(
              index,
              side,
              (at) =>
                face *
                (index === LAST && at >= FREE && at < LAND + 0.88
                  ? valueAt(tumble, at) - 720
                  : lean(index, at)),
              3,
            ),
            o: shows(index, side),
          },
        ],
        [`${name}-wing`, { s: beats(index, side) }],
      ];
    }),
  ),
);

const tied = keys(tie, 0, END, 0.12);

/** Where the loose end of a ribbon is: it hangs, a bee holds it, it hangs again. */
const LONG = 20;
const ends = crew.map((bee, index) => {
  const grab = bee.comes + 0.85;
  const last = index === LAST;
  return (at) => {
    const hangs = [
      X + bee.hang + Math.sin(at * 2.1 + index) * 1.2,
      TIE +
        18.6 *
          ease(
            during(at, RISE + 0.45 + index * 0.08, RISE + 1.1 + index * 0.08),
          ),
    ];
    const tail = [
      X + [-7, 7, 3, -3][index] + Math.sin(at * 2.4 + index) * 1,
      FOOT + 6.4,
    ];
    const held = [
      ways[index].x(at) - (at > GRAB && at < TUG ? Math.sign(bee.hang) * 2 : 0),
      ways[index].y(at) + (at > GRAB && at < TUG ? 1.6 : 2.4),
    ];
    const lets = last ? CAUGHT - 0.1 : DONE + 0.05;
    const whirl = during(at, TUG + 0.12, TUG + 0.95);
    const about = [0, 180, 90, 270][index] * (Math.PI / 180) + whirl * 9;
    // They spread out in the turn and come down beside the pole, never behind it.
    const flung = [
      X +
        bee.hang * ease(whirl * 2) +
        31 * Math.sin(Math.PI * Math.min(1, whirl)) * Math.cos(about),
      tie(at) + 7 + 11 * whirl,
    ];
    const down = at - TUG - 0.88;
    const swung =
      down > 0
        ? 8 * Math.exp(-down * 5.5) * Math.sin(down * 11) * Math.sign(bee.hang)
        : 0;
    const again = [
      X + bee.hang + swung + Math.sin(at * 2.6 + index) * 1.2,
      TIE + 18.6,
    ];
    const blend = (a, b, share) => [
      mix(a[0], b[0], ease(share)),
      mix(a[1], b[1], ease(share)),
    ];
    if (at < grab) return blend(hangs, held, during(at, grab - 0.12, grab));
    if (at < lets) return held;
    if (at < GRAB - 0.1) return blend(held, tail, during(at, lets, lets + 0.4));
    if (at < TUG + 0.12)
      return index < 2
        ? blend(tail, held, during(at, GRAB - 0.1, GRAB + 0.04))
        : tail;
    if (at < TUG + 0.88)
      return blend(
        index < 2 ? held : tail,
        flung,
        during(at, TUG + 0.12, TUG + 0.3),
      );
    return blend(flung, again, during(at, TUG + 0.88, TUG + 1.02));
  };
});
const ribbons = Object.fromEntries(
  ends.map((end, index) => {
    // It always hangs a little, also behind the pole, or it would flip there.
    const way = (at) => [end(at)[0] - X, Math.max(5, end(at)[1] - tie(at))];
    return [
      `ribbon-${index + 1}`,
      {
        y: tied,
        r: keys(
          (at) => (Math.atan2(way(at)[1], way(at)[0]) * 180) / Math.PI,
          0,
          LEAVE + 1.3,
          1.5,
        ),
        s: keys(
          (at) => [Math.hypot(...way(at)) / LONG, 1],
          0,
          LEAVE + 1.3,
          0.04,
        ),
      },
    ];
  }),
);

const BANDS = 5;
const HIGH = (FOOT - TIE) / BANDS;
const bands = Object.fromEntries(
  Array.from({ length: BANDS }, (_, index) => {
    const high = (at) =>
      Math.min(1, Math.max(0, (tie(at) - TIE - index * HIGH) / HIGH));
    const moments = Array.from(
      { length: END * 60 },
      (_, step) => step / 60,
    ).filter((at) => high(at) > 0.04);
    // Not only flat but gone, or its shadow stays behind as a hair.
    return [
      `band-${index + 1}`,
      {
        s: keys((at) => [1, high(at)], 0, END, 0.03),
        o: [
          [0, 0],
          [moments[0], 1, "cut"],
          [moments.at(-1), 0, "cut"],
        ],
      },
    ];
  }),
);

const caught = [
  [0, 0],
  [CAUGHT, 1, "cut"],
  [FREE, 0, "cut"],
];
const strain = shake(TRY, TRY + 0.75, { hz: 7, amount: 9, fade: 0.25 });
const leaning = [
  [0, 0],
  [GRAB + 0.06, 0],
  [GRAB + 0.22, -3, "out"],
  ...shake(GRAB + 0.22, TUG, { hz: 9, amount: 0.8, around: -3, fade: 0 }).slice(
    1,
  ),
  [TUG + 0.1, 3.4, "out"],
  [TUG + 0.28, -1.8, "sway"],
  [TUG + 0.46, 0, "sway"],
];

export default {
  scene: "bees",
  seconds: END,
  prefix: "spring",
  parts: {
    pole: { pin: [X, 0] },
    ...Object.fromEntries(
      Object.keys(ribbons).map((name) => [name, { in: "pole" }]),
    ),
    ...Object.fromEntries(
      Object.keys(bands).map((name, index) => [
        name,
        { in: "pole", pin: [0, TIE + index * HIGH] },
      ]),
    ),
    crown: { in: "pole", pin: [0, TIE - 1] },
    belly: { in: "pole", pin: [0, 19] },
    "wing-left": { in: "belly", pin: [-2, -1] },
    "wing-right": { in: "belly", pin: [2, -1] },
    face: { in: "pole", pin: [0, 16] },
    feelers: { in: "face", pin: [0, -2.6] },
    eyes: { in: "face", pin: [0, -0.3] },
    ...Object.fromEntries(
      Object.keys(bees).map((name) => [
        name,
        name.endsWith("wing")
          ? { in: name.slice(0, -5), pin: [-0.4, -2.6] }
          : {},
      ]),
    ),
  },
  poses: {
    pole: {
      // It is pinned at its top, so x brings the foot back to its place.
      r: leaning,
      x: leaning.map(([at, degrees, how]) => [
        at,
        34 * Math.sin((degrees * Math.PI) / 180),
        how,
      ]),
      y: [
        [0, 44],
        [RISE, 44],
        [RISE + 0.42, -1.4, "out"],
        [RISE + 0.72, 0, "sway"],
        [LEAVE + 0.75, 0],
        [LEAVE + 0.9, -1.2, "sway"],
        [LEAVE + 1.25, 46, "in"],
      ],
    },
    crown: {
      s: [
        [0, 1],
        [DONE, 1],
        [DONE + 0.1, [1.14, 0.86], "out"],
        [DONE + 0.3, [0.95, 1.08], "sway"],
        [DONE + 0.5, 1, "sway"],
        [TUG + 0.2, 1],
        [TUG + 0.4, [1.12, 0.9], "sway"],
        [TUG + 0.75, [0.95, 1.06], "sway"],
        [TUG + 1, 1, "sway"],
      ],
      r: [
        [0, 0],
        [TUG + 0.1, 0],
        ...shake(TUG + 0.12, TUG + 0.95, { hz: 4, amount: 13 }).slice(1),
      ],
    },
    ...ribbons,
    ...bands,
    belly: { o: caught, r: [[0, 0], ...strain] },
    face: {
      o: caught,
      // It looks at the reader, at its friends to the left and to the right, and gives up.
      r: [
        [0, 0],
        [EYES + 0.75, 0],
        [EYES + 0.85, -13, "out"],
        [EYES + 1, -13],
        [EYES + 1.1, 13, "out"],
        [EYES + 1.22, 13],
        [TRY - 0.02, 0, "out"],
        ...strain.map(([at, value, how]) => [at, -value, how]),
        [TRY + 0.8, 0],
        [TRY + 0.95, 9, "out"],
      ],
      s: [
        [0, 0.02],
        [EYES - 0.12, 0.02],
        [EYES + 0.02, 1.16, "out"],
        [EYES + 0.2, 0.96, "sway"],
        [EYES + 0.34, 1, "sway"],
      ],
    },
    feelers: {
      s: [
        [0, [1, 0]],
        [EYES + 0.1, [1, 0]],
        [EYES + 0.22, [1, 1.25], "out"],
        [EYES + 0.4, 1, "sway"],
      ],
      r: [
        [0, 0],
        ...strain.map(([at, value, how]) => [at, value * 1.6, how]),
        [TRY + 0.8, 0],
        [TRY + 1, 14, "sway"],
      ],
    },
    eyes: {
      s: [
        [0, [1.1, 0.08]],
        [EYES + 0.14, [1.1, 0.08]],
        [EYES + 0.24, 1, "out"],
        ...blink(EYES + 0.5),
        ...blink(EYES + 1.1),
        [TRY, 1],
        [TRY + 0.06, [1.1, 0.2], "out"],
        [TRY + 0.58, [1.1, 0.2]],
        [TRY + 0.66, 1, "out"],
        [GRAB + 0.08, 1],
        [GRAB + 0.18, 1.32, "out"],
      ],
    },
    "wing-left": {
      s: [
        [0, 0.1],
        [TRY - 0.2, 0.1],
        [TRY - 0.05, 1, "out"],
        ...flap(TRY, TRY + 0.72, {
          beats: 7,
          up: [1, 1],
          down: [1, 0.35],
        }).slice(1),
        [TRY + 0.9, [0.8, 0.7], "sway"],
      ],
    },
    "wing-right": {
      s: [
        [0, 0.1],
        [TRY - 0.2, 0.1],
        [TRY - 0.05, 1, "out"],
        ...flap(TRY + 0.03, TRY + 0.75, {
          beats: 7,
          up: [1, 1],
          down: [1, 0.35],
        }).slice(1),
        [TRY + 0.9, [0.8, 0.7], "sway"],
      ],
    },
    ...bees,
  },
};
