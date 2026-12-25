import { expect, it } from "vitest";
import {
  GLINTS,
  PASSES,
  ROUNDS,
  SWINGS,
  seededRandom,
  WIND_SECONDS,
} from "./field";

/**
 * baked.css is written from the curves in this file: change a curve here, then
 * run `vitest run <this file> -u` to write the stylesheet again.
 *
 * Every loop holds many different swings, ways or gusts. That looks natural,
 * and a loop that lasts minutes seldom wakes the main thread (see kit.css).
 */
type Curve = (time: number) => number;
type Point = readonly [time: number, value: number];

/* Curves ----------------------------------------------------------------- */

const wave = (time: number, cycles: number, phase: number) =>
  Math.sin(2 * Math.PI * (cycles * time + phase));

/** Step response of a damped spring that is at rest again at time 1. */
function spring(damping: number): Curve {
  const decay = 7;
  const swing = (decay / damping) * Math.sqrt(1 - damping ** 2);
  return (time) =>
    1 -
    Math.exp(-decay * time) *
      (Math.cos(swing * time) + (decay / swing) * Math.sin(swing * time));
}

const settle: Curve = (time) => 1 - (1 + 9 * time) * Math.exp(-9 * time);

/** Four breaths of different length and depth: in, slower out, a short rest. */
const breath: Curve = (time) => {
  let start = 0;
  for (const [share, depth] of [
    [0.26, 1],
    [0.23, 0.82],
    [0.27, 0.94],
    [0.24, 0.74],
  ]) {
    const part = (time - start) / share;
    if (part < 0.42)
      return (depth * (1 - Math.cos((Math.PI * part) / 0.42))) / 2;
    if (part < 0.86)
      return (depth * (1 + Math.cos((Math.PI * (part - 0.42)) / 0.44))) / 2;
    if (part < 1) return 0;
    start += share;
  }
  return 0;
};

/** Gusts rise fast, fade slowly, and leave calm between them. */
function wind(
  loop: number,
  rise: number,
  fade: number,
  gusts: readonly Point[],
): Curve {
  return (time) => {
    let push = 0;
    for (const [start, strength] of gusts) {
      const elapsed = (time * loop - start + loop) % loop;
      push +=
        strength *
        (1 - Math.exp(-((elapsed / rise) ** 2))) *
        Math.exp(-elapsed / fade);
    }
    return push;
  };
}

/** The wind all particles of a field feel. */
const weather = wind(WIND_SECONDS, 3.2, 9, [
  [6, 0.8],
  [33, 0.45],
  [58, 1],
  [95, 0.6],
  [118, 0.35],
  [150, 0.9],
  [186, 0.5],
  [214, 0.75],
  [249, 0.55],
  [288, 0.95],
  [311, 0.4],
  [345, 0.7],
  [383, 0.5],
  [406, 0.85],
  [444, 0.35],
  [470, 0.65],
  [498, 1],
  [541, 0.5],
]);

/** What a hanging thing does in gusts: it leans, swings back and comes to rest. */
const pendulum: readonly number[] = (() => {
  const loop = 80;
  const push = wind(loop, 1.5, 1.7, [
    [3, 1],
    [6.4, 0.55],
    [30, 0.7],
    [55, 0.9],
    [57.5, 0.5],
    [60.5, 0.4],
  ]);
  const steps = 16000;
  const pace = (2 * Math.PI) / 3.7;
  const step = loop / steps;
  const angles: number[] = [];
  let angle = 0;
  let speed = 0;
  // The second round starts where the first one ended, so the loop is closed.
  for (let index = 0; index <= steps * 2; index += 1) {
    const time = (index % steps) / steps;
    speed +=
      step * (pace ** 2 * (push(time) - angle) - 2 * 0.11 * pace * speed);
    angle += step * speed;
    if (index >= steps) angles.push(angle);
  }
  return angles;
})();
const gust: Curve = (time) => pendulum[Math.round(time * 16000)];

/** Slow unrest with a few draughts. Whole cycles, so the loop has no seam. */
const flicker: Curve = (time) => {
  const draught = (
    centre: number,
    width: number,
    depth: number,
    cycles: number,
  ) =>
    depth *
    (1 + 0.9 * wave(time, cycles, centre)) *
    Math.exp(-(((time - centre) / width) ** 2));
  return (
    0.11 * wave(time, 11, 0.1) +
    0.09 * wave(time, 27, 0.62) +
    0.07 * wave(time, 53, 0.27) +
    0.05 * wave(time, 87, 0.8) +
    draught(0.08, 0.012, 0.26, 101) +
    draught(0.23, 0.008, 0.16, 92) +
    draught(0.46, 0.015, 0.3, 97) +
    draught(0.58, 0.007, 0.14, 101) +
    draught(0.79, 0.011, 0.24, 90)
  );
};

/** Slow wandering to both sides, no two swings alike. */
const sway: Curve = (time) =>
  0.6 * wave(time, 31, 0.07) +
  0.45 * wave(time, 19, 0.41) +
  0.28 * wave(time, 47, 0.83);

/* Baking ----------------------------------------------------------------- */

const ends = (values: readonly number[]) => [0, values[values.length - 1]];
const peak = (values: readonly number[]) => [0, Math.max(...values)];
const range = (values: readonly number[]) => [
  Math.min(...values),
  Math.max(...values),
];

/** Keeps only the points that a straight line would miss by more than slack. */
function simplify(points: readonly Point[], slack: number): readonly Point[] {
  const [first, last] = [points[0], points[points.length - 1]];
  let worst = 0;
  let farthest = 0;
  for (let index = 1; index < points.length - 1; index += 1) {
    const [time, value] = points[index];
    const share = (time - first[0]) / (last[0] - first[0]);
    const miss = Math.abs(value - first[1] - share * (last[1] - first[1]));
    if (miss > worst) {
      worst = miss;
      farthest = index;
    }
  }
  if (worst <= slack) return [first, last];
  return [
    ...simplify(points.slice(0, farthest + 1), slack).slice(0, -1),
    ...simplify(points.slice(farthest), slack),
  ];
}

function bake(
  curve: Curve,
  steps: number,
  slack: number,
  scale: (values: readonly number[]) => readonly number[],
) {
  const values = Array.from({ length: steps + 1 }, (_, index) =>
    curve(index / steps),
  );
  const [zero, one] = scale(values);
  return simplify(
    values.map((value, index) => [
      index / steps,
      (value - zero) / (one - zero),
    ]),
    slack,
  );
}

const percent = (share: number) => `${Number((share * 100).toFixed(3))}%`;
const linear = (points: readonly Point[]) =>
  `linear(${points
    .map(([time, value], index) =>
      index === 0 || index === points.length - 1
        ? Number(value.toFixed(3))
        : `${Number(value.toFixed(3))} ${Number((time * 100).toFixed(2))}%`,
    )
    .join(", ")})`;

const tokens = [
  {
    name: "spring",
    curve: bake(spring(0.62), 200, 0.002, ends),
    use: "Soft spring, one small overshoot. Things that arrive and rest: a card, a leaf, a lantern. 0.7 to 1.1 s.",
  },
  {
    name: "spring-lively",
    curve: bake(spring(0.36), 200, 0.003, ends),
    use: "Livelier spring, three visible swings. Small playful things: a bell, a bow, a popped emblem. 0.9 to 1.4 s.",
  },
  {
    name: "settle",
    curve: bake(settle, 200, 0.002, ends),
    use: "Long settle without overshoot. Heavy or quiet things: light fading in, snow coming to rest. 1.6 to 4 s.",
  },
  {
    name: "breath",
    curve: bake(breath, 800, 0.006, peak),
    use: "Loop of four uneven breaths. Light that swells: `to` holds the bright end. 40 to 72 s.",
  },
  {
    name: "gust",
    curve: bake(gust, 1600, 0.012, peak),
    use: "Loop of three gusts for hanging things: `from` holds the rest and `to` the farthest lean. It swings back a little past the rest. 60 to 110 s, the longer the cord the slower.",
  },
  {
    name: "flicker",
    curve: bake(flicker, 1600, 0.03, range),
    use: "Loop, a candle with five draughts: 0 is the steady flame, 1 its deepest dip. 48 to 70 s; faster it would pass 3 Hz.",
  },
];

/* Paths ------------------------------------------------------------------ */

const frames = (name: string, list: readonly string[]) =>
  `@keyframes ${name} { ${list.join(" ")} }`;

/** Shares of a loop that add up to 1 and differ by up to `spread`. */
function shares(count: number, spread: number, random: () => number) {
  const parts = Array.from(
    { length: count },
    () => 1 - spread + 2 * spread * random(),
  );
  const sum = parts.reduce((total, part) => total + part, 0);
  return parts.map((part) => part / sum);
}

/**
 * Way after way in one loop, with an unseen jump back to the start of each.
 * 1000% is the whole way, because a particle's box is a tenth of it.
 */
function ways(way: (index: number) => readonly [from: string, to: string]) {
  let start = 0;
  return PASSES.flatMap((share, index) => {
    const [from, to] = way(index);
    const last = index === PASSES.length - 1;
    const begin = index ? start + 0.00001 : 0;
    start += share;
    return [
      `${percent(begin)} { translate: ${from}; }`,
      `${percent(last ? 1 : start)} { translate: ${to};${last ? "" : " animation-timing-function: step-start;"} }`,
    ];
  });
}

function fall() {
  const random = seededRandom("fall");
  return ways((index) =>
    index
      ? [
          `${Math.round(random() * 240)}% 0`,
          `${Math.round(740 + random() * 260)}% 1000%`,
        ]
      : ["0 0", "800% 1000%"],
  );
}

/** Sideways, a little up or down. The height is a share of the climb. */
function cross() {
  const random = seededRandom("cross");
  return ways((index) =>
    index
      ? [
          `0 ${Math.round(random() * 1600 - 600)}%`,
          `1000% ${Math.round(random() * 1600 - 600)}%`,
        ]
      : ["0 0", "1000% 600%"],
  );
}

/** Fades every way in and out. */
function life() {
  let start = 0;
  const [dark, lit] = [[0], [] as number[]];
  for (const share of PASSES) {
    lit.push(start + share * 0.13, start + share * 0.57);
    start += share;
    dark.push(start);
  }
  return [
    `${dark.map(percent).join(", ")} { opacity: 0; }`,
    `${lit.map(percent).join(", ")} { opacity: 1; }`,
  ];
}

/** Uneven swings to both sides. */
function swings(seed: string, least: number, most: number) {
  const random = seededRandom(seed);
  const times = shares(SWINGS, 0.24, random);
  const leans = Array.from({ length: SWINGS }, (_, index) =>
    Math.round((index % 2 ? 1 : -1) * (least + (most - least) * random())),
  );
  let time = 0;
  return [...times, 0].map((share, index) => {
    const at = percent(Math.min(1, time));
    time += share;
    return { at, lean: leans[index % SWINGS], swing: index };
  });
}

const rock = () =>
  swings("rock", 5, 17).map(({ at, lean }) => `${at} { rotate: ${lean}deg; }`);

/**
 * A thin thing swings with one side to us and turns over in some of its swings.
 * One that turned evenly would show its edge a quarter of the time and look as if
 * it shrank and grew.
 */
function flutter() {
  const random = seededRandom("turn over");
  let side = 0;
  const angles = Array.from({ length: SWINGS }, (_, swing) => {
    // Two or three swings, then a turn: 16 in the whole loop.
    if (swing % 5 === 2 || swing % 5 === 4) side += 180;
    return side + Math.round((swing % 2 ? 1 : -1) * (8 + random() * 22));
  });
  return swings("flutter", 12, 35).map(({ at, lean, swing }) => {
    const angle = swing < SWINGS ? angles[swing] : angles[0] + side;
    return `${at} { transform: rotate(${lean}deg) rotateY(${angle}deg); }`;
  });
}

/** Glints of different strength and length. */
function glints() {
  const random = seededRandom("glint");
  const times = shares(GLINTS, 0.3, random);
  let time = 0;
  return [
    "0%, 100% { opacity: 0.3; }",
    ...times.flatMap((share, index) => {
      const peak = percent(time + share * 0.42);
      time += share;
      return [
        `${peak} { opacity: ${(0.55 + 0.45 * random()).toFixed(2)}; }`,
        ...(index < GLINTS - 1
          ? [
              `${percent(time)} { opacity: ${(0.18 + 0.27 * random()).toFixed(2)}; }`,
            ]
          : []),
      ];
    }),
  ];
}

/** A closed walk around the resting place, no round like another. */
function wander() {
  const steps = ROUNDS * 16;
  return Array.from({ length: steps + 1 }, (_, index) => {
    const time = (index % steps) / steps;
    const x =
      24 * wave(time, ROUNDS, 0.05) +
      14 * wave(time, ROUNDS + 3, 0.3) +
      12 * wave(time, 2, 0.7);
    const y =
      22 * wave(time, ROUNDS, 0.31) +
      14 * wave(time, ROUNDS + 4, 0.62) +
      14 * wave(time, 3, 0.1);
    return `${percent(index / steps)} { translate: ${x.toFixed(1)}% ${y.toFixed(1)}%; }`;
  });
}

/** Two frames and a curve that takes minutes from one to the other and back. */
const between = (curve: readonly Point[], from: string, to: string) => [
  `from { ${from} animation-timing-function: ${linear(curve)}; }`,
  `to { ${to} }`,
];

const paths = {
  "kit-fall": fall(),
  "kit-cross": cross(),
  "kit-life": life(),
  "kit-flutter": flutter(),
  "kit-rock": rock(),
  "kit-glint": glints(),
  "kit-wander": wander(),
  // A gust also holds the falling back a little.
  "kit-gust": between(
    bake(weather, 2880, 0.006, peak),
    "translate: 0 0;",
    "translate: var(--kit-push) calc(var(--kit-push) * -0.42 * var(--mirror-y));",
  ),
  "kit-sway": between(
    bake(sway, 1600, 0.012, range),
    "transform: translate(calc(var(--kit-swing) * -1), calc(var(--kit-swing) * -0.3));",
    "transform: translate(var(--kit-swing), calc(var(--kit-swing) * 0.3));",
  ),
};

function stylesheet() {
  return [
    "/* Written by baked.test.ts. Do not edit the numbers by hand. */",
    ":root {",
    ...tokens.flatMap(({ name, use, curve }) => [
      `  /* ${use} */`,
      "  /* biome-ignore format: baked curve */",
      `  --seasonal-ease-${name}: ${linear(curve)};`,
    ]),
    "}",
    ...Object.entries(paths).flatMap(([name, list]) => [
      "/* biome-ignore format: baked path */",
      frames(name, list),
    ]),
    "",
  ].join("\n");
}

it("matches the baked stylesheet", async () => {
  await expect(stylesheet()).toMatchFileSnapshot("./baked.css");
});

const curveOf = (name: string) => {
  const token = tokens.find((other) => other.name === name);
  if (!token) throw new Error(`No token ${name}`);
  return token.curve;
};

it("starts and ends every curve where a keyframe expects it", () => {
  for (const { name, curve } of tokens) {
    const [start, end] = [curve[0][1], curve[curve.length - 1][1]];
    const arrives = /spring|settle/.test(name);
    if (name !== "flicker") expect(start, name).toBeCloseTo(0, 1);
    expect(end, name).toBeCloseTo(arrives ? 1 : start, 2);
  }
});

it("overshoots only where the name promises it", () => {
  const highest = (name: string) =>
    Math.max(...curveOf(name).map(([, value]) => value));
  expect(highest("spring")).toBeGreaterThan(1.04);
  expect(highest("spring")).toBeLessThan(1.12);
  expect(highest("spring-lively")).toBeGreaterThan(1.2);
  expect(highest("settle")).toBe(1);
  expect(Math.min(...curveOf("gust").map(([, value]) => value))).toBeLessThan(
    -0.05,
  );
});

it("never flickers faster than 3 Hz at the shortest loop", () => {
  const dips = curveOf("flicker").flatMap(([time, value], index, curve) =>
    index > 0 &&
    index < curve.length - 1 &&
    value > curve[index - 1][1] &&
    value >= curve[index + 1][1]
      ? [time * 48]
      : [],
  );
  const gaps = dips.slice(1).map((time, index) => time - dips[index]);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(1 / 3);
});

it("takes every particle off the surface before it jumps back", () => {
  const jumps = paths["kit-fall"].filter((frame) =>
    frame.includes("step-start"),
  );
  expect(jumps).toHaveLength(PASSES.length - 1);
  for (const jump of jumps) expect(jump).toMatch(/translate: \d+% 1000%;/);
});
