import { expect, it } from "vitest";
import {
  GLINTS,
  PASSES,
  ROUNDS,
  SWINGS,
  seededRandom,
  WIND_SECONDS,
} from "./field";
import {
  BLINKS,
  CLOUD,
  DANGLES,
  FLAME_SECONDS,
  FLICKERS,
  PLUME,
  PUFFS,
  ROOM_SECONDS,
} from "./life";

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

/** When a gust begins, in seconds, and how strong it is. */
const GUSTS: readonly Point[] = [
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
];
/** The one wind of an occasion: snow, smoke and all that hangs feel it together. */
const weather = wind(WIND_SECONDS, 3.2, 9, GUSTS);

/** What `push` does to a thing that hangs and swings back every `seconds`. */
function pendulum(
  push: Curve,
  loop: number,
  steps: number,
  seconds: number,
  damping: number,
): Curve {
  const pace = (2 * Math.PI) / seconds;
  const step = loop / steps;
  const angles: number[] = [];
  let angle = 0;
  let speed = 0;
  // The second round starts where the first one ended, so the loop is closed.
  for (let index = 0; index <= steps * 2; index += 1) {
    const time = (index % steps) / steps;
    speed +=
      step * (pace ** 2 * (push(time) - angle) - 2 * damping * pace * speed);
    angle += step * speed;
    if (index >= steps) angles.push(angle);
  }
  return (time) => angles[Math.round(time * steps)];
}
/** A calm evening with three gusts: things lean, swing back and come to rest. */
const gust = pendulum(
  wind(80, 1.5, 1.7, [
    [3, 1],
    [6.4, 0.55],
    [30, 0.7],
    [55, 0.9],
    [57.5, 0.5],
    [60.5, 0.4],
  ]),
  80,
  16000,
  3.7,
  0.11,
);
/** What hangs in the one wind. A gust is uneven, so a thing swings while it leans. */
const tossed = pendulum(
  (time) =>
    weather(time) *
    (1 + 0.16 * wave(time, 163, 0.1) + 0.12 * wave(time, 241, 0.55)),
  WIND_SECONDS,
  57600,
  3.6,
  0.16,
);
/** It never hangs quite still: swings to both sides, some wide and some small. */
const dangle: Curve = (time) =>
  (0.8 + 0.13 * wave(time, 5, 0.3) + 0.07 * wave(time, 11, 0.75)) *
  Math.sin(
    2 * Math.PI * DANGLES * time +
      0.5 * wave(time, 3, 0.2) +
      0.35 * wave(time, 7, 0.6),
  );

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

/** Moments in a loop that lie unevenly, from 0 to 1. */
function moments(count: number, spread: number, random: () => number) {
  let time = 0;
  return shares(count, spread, random).map((share) => {
    const at = time;
    time += share;
    return at;
  });
}

interface Lick {
  readonly at: number;
  /** Degrees to one side, its height, and how bright it is then. */
  readonly lean: number;
  readonly height: number;
  readonly light: number;
}
/** A flame between two moments. It stretches, leans and ducks in a draught, and gives
 * less light the lower it is. The last moment is the first one again. */
const licks: readonly Lick[] = (() => {
  const random = seededRandom("candle");
  const list = moments(FLICKERS, 0.32, random).map((at, index): Lick => {
    const draught = index % 13 === 7 ? 1 : 0;
    const side = index % 2 ? 1 : -1;
    const lean = 3 * wave(at, 5, 0.2) + side * (2 + 4 * random() + 4 * draught);
    const height =
      1.06 - 0.11 * random() - 0.012 * Math.abs(lean) - 0.06 * draught;
    return { at, lean, height, light: Math.min(1, 1 - 0.38 * (1.03 - height)) };
  });
  return [...list, { ...list[0], at: 1 }];
})();
const burn = () =>
  licks.map(
    ({ at, lean, height, light }) =>
      `${percent(at)} { transform: skewX(${lean.toFixed(1)}deg) scaleY(${height.toFixed(3)}); opacity: ${light.toFixed(3)}; }`,
  );
/** What a flame lights is as bright as the flame, and shows it more. */
const shine = () =>
  licks.map(
    ({ at, light }) =>
      `${percent(at)} { opacity: ${(1 - 6.25 * (1 - light)).toFixed(3)}; }`,
  );

/** A room with a fire in it: bright, and again and again a little less. */
const rooms: readonly Point[] = (() => {
  const random = seededRandom("hearth");
  const list = moments(BLINKS, 0.4, random).map(
    (at, index): Point => [
      at,
      index % 2 ? 0.82 + 0.035 * random() : 0.965 + 0.035 * random(),
    ],
  );
  return [...list, [1, list[0][1]]];
})();
const hearth = () =>
  rooms.map(
    ([at, light]) => `${percent(at)} { opacity: ${light.toFixed(3)}; }`,
  );

/** A cloud of smoke at one moment. Its way is counted in shares of drift and rise. */
interface Whiff {
  readonly at: number;
  readonly aside: number;
  readonly up: number;
  readonly scale: number;
  readonly thick: number;
}
/** Moments of its life: how much of it is left then, how large it is, and how much of
 * the way that it does not cover itself it has gone. */
const WHIFFS = [
  [0, 0, 0.1, 0],
  [0.12, 1, 0.34, 0],
  [0.4, 0.96, 0.72, 0.1],
  [0.7, 0.55, 0.9, 0.5],
  [1, 0, 1, 1],
] as const;
/**
 * Puff after puff from one chimney, in turn from the sheets of the plume. Each grows
 * with its foot in the chimney, lets go when the next one is under it, thins out and is
 * gone before it jumps back. It lives until its own sheet is needed again, so there are
 * always as many in the air and never a gap between them. None gets higher than the rise
 * or larger than the size, and neighbours take ways that differ a little: the plume
 * wavers.
 */
const plume: readonly (readonly Whiff[])[] = (() => {
  const random = seededRandom("plume");
  const count = PLUME * PUFFS;
  const births = moments(count, 0.14, random);
  const sheets = Array.from({ length: PLUME }, (): Whiff[] => []);
  for (const [order, birth] of births.entries()) {
    const next = order + PLUME;
    const end = births[next % count] + Math.floor(next / count);
    const aside = 1 + 0.4 * wave(order / count, 7, 0.1) + 0.2 * random();
    const high = 0.8 + 0.2 * random();
    const wide = 0.88 + 0.12 * random();
    const thick = 0.88 + 0.12 * random();
    for (const [part, left, grown, gone] of WHIFFS)
      sheets[order % PLUME].push({
        at: birth + (end - birth) * part,
        aside: (1 - CLOUD) * aside * gone,
        up: (1 - CLOUD) * high * gone,
        scale: wide * grown,
        thick: thick * left,
      });
  }
  return sheets;
})();
/** One `transform` holds the whole way. With `translate` and `scale` apart the browser
 * builds the layers of the page again in every frame after a jump back to the chimney. */
function puff(whiffs: readonly Whiff[]) {
  const frame = ({ at, aside, up, scale, thick }: Whiff, jump = false) =>
    `${percent(at)} { transform: translate(${Math.round(1000 * aside)}%, ${-Math.round(1000 * up)}%) scale(${scale.toFixed(2)}); opacity: ${thick.toFixed(2)};${jump ? " animation-timing-function: step-start;" : ""} }`;
  const list: [number, string][] = [];
  for (const [index, whiff] of whiffs.entries()) {
    const before = whiffs[index - 1];
    const part = index % WHIFFS.length;
    // The last puff is on its way while the loop begins again.
    if (part > 0 && before.at < 1 && whiff.at > 1) {
      const share = (1 - before.at) / (whiff.at - before.at);
      const between = (name: keyof Whiff) =>
        before[name] + (whiff[name] - before[name]) * share;
      const seam = {
        aside: between("aside"),
        up: between("up"),
        scale: between("scale"),
        thick: between("thick"),
      };
      list.push([1, frame({ ...seam, at: 1 })], [0, frame({ ...seam, at: 0 })]);
    }
    const late = part === 0 && whiff.at > 0 ? 0.00001 : 0;
    const at = whiff.at > 1 ? whiff.at - 1 : whiff.at + late;
    list.push([
      at,
      frame({ ...whiff, at }, part === WHIFFS.length - 1 && at < 1),
    ]);
  }
  return list.sort(([one], [other]) => one - other).map(([, text]) => text);
}

/** Snow that a gust takes from a bough. In calm air there is none. */
function blown() {
  const random = seededRandom("spindrift");
  const at = (seconds: number) => percent(seconds / WIND_SECONDS);
  return [
    "0% { translate: 0 0; opacity: 0; }",
    ...GUSTS.filter(([, strength]) => strength > 0.45).flatMap(
      ([start, strength]) => {
        const from = start + 0.9 + 0.5 * random();
        const long = 3.4 + 1.6 * random();
        const [aside, down] = [700 + 300 * random(), 450 + 550 * random()];
        const way = (part: number) =>
          `translate: ${Math.round(aside * part)}% ${Math.round(down * part ** 1.6)}%;`;
        return [
          `${at(from)} { ${way(0)} opacity: 0; }`,
          `${at(from + long * 0.2)} { ${way(0.24)} opacity: ${Math.min(1, 0.45 + 0.6 * strength).toFixed(2)}; }`,
          `${at(from + long * 0.6)} { ${way(0.66)} opacity: ${(0.35 + 0.45 * strength).toFixed(2)}; }`,
          `${at(from + long)} { ${way(1)} opacity: 0; animation-timing-function: step-start; }`,
          `${at(from + long + 0.02)} { ${way(0)} opacity: 0; }`,
        ];
      },
    ),
    "100% { translate: 0 0; opacity: 0; }",
  ];
}

/** Two frames and a curve that takes minutes from one to the other and back. */
const between = (curve: readonly Point[], from: string, to: string) => [
  `from { ${from} animation-timing-function: ${linear(curve)}; }`,
  `to { ${to} }`,
];

const paths: Readonly<Record<string, readonly string[]>> = {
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
  "kit-hang": between(
    bake(tossed, 11520, 0.03, peak),
    "rotate: 0deg;",
    "rotate: var(--kit-lean);",
  ),
  "kit-dangle": between(
    bake(dangle, 2400, 0.02, () => [-1, 1]),
    "transform: rotate(calc(var(--kit-rest) * -1));",
    "transform: rotate(var(--kit-rest));",
  ),
  // Smoke stands on its chimney, so the higher it is the further a gust takes it, and
  // what lies flat over a roof is drawn out.
  "kit-bend": between(
    bake(weather, 2880, 0.016, peak),
    "transform: skewX(0deg) scaleX(1);",
    "transform: skewX(-34deg) scaleX(1.2);",
  ),
  "kit-burn": burn(),
  "kit-shine": shine(),
  "kit-hearth": hearth(),
  ...Object.fromEntries(
    plume.map((whiffs, order) => [`kit-puff-${order + 1}`, puff(whiffs)]),
  ),
  "kit-spindrift": blown(),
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

/** Every moment of a list of frames, in shares of the loop. */
const momentsOf = (list: readonly string[]) =>
  list.map((frame) => Number.parseFloat(frame) / 100);

it.each([
  ["kit-burn", FLAME_SECONDS],
  ["kit-shine", FLAME_SECONDS],
  ["kit-hearth", ROOM_SECONDS],
] as const)("changes the light of %s less than three times a second", (name, [
  shortest,
]) => {
  const times = momentsOf(paths[name]).map((time) => time * shortest);
  const gaps = times.slice(1).map((time, index) => time - times[index]);
  expect(Math.min(...gaps)).toBeGreaterThan(1 / 3);
});

it("dims a room by a tenth or a sixth, and never puts it out", () => {
  const light = rooms.map(([, value]) => value);
  expect(Math.min(...light)).toBeGreaterThan(0.81);
  expect(Math.max(...light)).toBeLessThanOrEqual(1);
});

/** A cloud at any moment of the loop. */
function whiffAt(whiffs: readonly Whiff[], time: number): Whiff {
  const at = time < whiffs[0].at ? time + 1 : time;
  const next = whiffs.findIndex((whiff) => whiff.at > at);
  const [one, other] = [whiffs[next - 1], whiffs[next]];
  const share = (at - one.at) / (other.at - one.at);
  const between = (name: keyof Whiff) =>
    one[name] + (other[name] - one[name]) * share;
  return {
    at,
    aside: between("aside"),
    up: between("up"),
    scale: between("scale"),
    thick: between("thick"),
  };
}

it("lets smoke jump back to its chimney only when nobody sees it", () => {
  for (const [order, whiffs] of plume.entries()) {
    const list = paths[`kit-puff-${order + 1}`];
    const times = momentsOf(list);
    expect(times).toEqual([...times].sort((one, other) => one - other));
    expect([times[0], times[times.length - 1]]).toEqual([0, 1]);
    const jumps = list.filter((frame) => frame.includes("step-start"));
    expect(jumps.length).toBeGreaterThanOrEqual(PUFFS - 1);
    for (const jump of jumps) expect(jump).toContain("opacity: 0.00;");
    // No two puffs take the same way.
    const ways = whiffs.filter((_, index) => index % WHIFFS.length === 4);
    expect(new Set(ways.map(({ aside }) => aside.toFixed(3))).size).toBe(PUFFS);
  }
});

it("never lets smoke get higher or larger than its chimney was told", () => {
  for (const { up, scale } of plume.flat()) {
    expect(up + CLOUD * scale).toBeLessThanOrEqual(1);
    expect(scale).toBeLessThanOrEqual(1);
  }
});

it("draws smoke as one plume, with no gap from the chimney to its end", () => {
  for (let step = 0; step < 3600; step += 1) {
    const clouds = plume
      .map((whiffs) => whiffAt(whiffs, (step + 0.5) / 3600))
      .sort((one, other) => one.up - other.up || one.scale - other.scale);
    // One of them always stands in the chimney.
    expect(clouds[0].up).toBeLessThan(0.05);
    for (const [index, cloud] of clouds.slice(1).entries()) {
      const below = clouds[index];
      // What can still be seen of it begins where the one below it is.
      if (cloud.thick > 0.15)
        expect(cloud.up).toBeLessThan(below.up + CLOUD * below.scale);
    }
  }
});

it("keeps what hangs in motion through the whole loop", () => {
  const swings = Array.from({ length: DANGLES }, (_, swing) =>
    Array.from({ length: 101 }, (_, step) =>
      dangle((swing + step / 100) / DANGLES),
    ),
  );
  for (const swing of swings)
    expect(Math.max(...swing) - Math.min(...swing)).toBeGreaterThan(1.1);
});

it("blows smoke, snow and all that hangs the same way at the same time", () => {
  const strongest = GUSTS.filter(([, strength]) => strength >= 0.85);
  const calm = (seconds: number, curve: Curve) => curve(seconds / WIND_SECONDS);
  for (const [start] of strongest) {
    for (const curve of [weather, tossed]) {
      const lean = Math.max(calm(start + 4, curve), calm(start + 6, curve));
      expect(lean).toBeGreaterThan(calm(start - 0.5, curve) + 0.2);
    }
  }
});
