// Moves that every score needs. Each returns keys, or a track, to spread into one.
import { between, mix, valueAt } from "./keys.mjs";

/** A throw from one [seconds, x, y] to the next, `height` px over the higher end. */
export function arc([start, x0, y0], [end, x1, y1], height) {
  const top = Math.min(y0, y1) - height;
  const [up, down] = [Math.sqrt(y0 - top), Math.sqrt(y1 - top)];
  const middle = start + ((end - start) * up) / (up + down);
  return {
    x: [
      [start, x0],
      [end, x1, "linear"],
    ],
    y: [
      [start, y0],
      [middle, top, "throw"],
      [end, y1, "drop"],
    ],
  };
}

/**
 * Hops, each one a crouch, a leap and a landing, for a part that is pinned between its
 * feet. `y` is where it stands, `ground` the share of a hop it stays there. Returns x,
 * y, r and s, and in `air` the [start, end] of every leap for legs and ears.
 */
export function hops(
  start,
  end,
  { from, to, count, height, y, ground = 0.4, tilt = 12, squash = 0.16 },
) {
  const hop = (end - start) / count;
  const nose = tilt * Math.sign(to - from);
  const wide = (share) => [1 + squash * share, 1 - squash * share];
  const tracks = {
    x: [[start, from]],
    y: [[start, y]],
    r: [[start, 0]],
    s: [[start, wide(0)]],
    air: [],
  };
  for (let index = 0; index < count; index++) {
    const off = start + (index + ground) * hop;
    const on = start + (index + 1) * hop;
    const crouch = off - (ground * hop) / 2;
    const leap = arc(
      [off, mix(from, to, index / count), y],
      [on, mix(from, to, (index + 1) / count), y],
      height,
    );
    tracks.x.push(...leap.x);
    tracks.y.push(...leap.y);
    tracks.r.push([crouch, 0], [off, -nose, "in"], [on, nose, "sway"]);
    tracks.s.push(
      [crouch, wide(1), "out"],
      [off, wide(-0.6), "in"],
      [on, wide(-0.3), "sway"],
    );
    tracks.air.push([off, on]);
  }
  tracks.r.push([end + 0.16, 0, "out"]);
  tracks.s.push(
    [end + 0.08, wide(1), "out"],
    [end + 0.24, wide(-0.3), "sway"],
    [end + 0.4, wide(0), "sway"],
  );
  return tracks;
}

/** A size track for a puppet that is drawn looking to the right and looks to the left. */
export const mirrored = (sizes) =>
  sizes.map(([at, size, ease]) => [
    at,
    Array.isArray(size) ? [-size[0], size[1]] : [-size, size],
    ease,
  ]);

/** The same move some seconds later: what follows, what copies, what is always last. */
export const late = (track, seconds) =>
  typeof track === "function"
    ? (at) => valueAt(track, at - seconds)
    : track.map(([at, ...pose]) => [at + seconds, ...pose]);

/**
 * What follows a head on its way, `px` behind it: a wagon, the segments of a dragon.
 * It stops when the head stops. Returns xy, and in r where the way points.
 */
export function trail({ x, y }, seconds, px, rate = 120) {
  const way = [];
  for (let step = 0; step <= seconds * rate; step++) {
    const point = [valueAt(x, step / rate), valueAt(y, step / rate)];
    const [before] = way.slice(-1);
    way.push({
      point,
      far: before
        ? before.far +
          Math.hypot(point[0] - before.point[0], point[1] - before.point[1])
        : 0,
    });
  }
  const start = way.find(({ far }) => far > 1) ?? {
    point: [way[0].point[0] + 1, way[0].point[1]],
    far: 1,
  };
  /** Before its first step the head has come straight on. */
  const pointAt = (far) => {
    if (far <= 0) return mix(way[0].point, start.point, far / start.far);
    let [low, high] = [0, way.length - 1];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (way[middle].far < far) low = middle;
      else high = middle;
    }
    const length = way[high].far - way[low].far;
    return mix(
      way[low].point,
      way[high].point,
      length ? Math.min(1, (far - way[low].far) / length) : 0,
    );
  };
  const track = way.map(({ far }, step) => [step / rate, far, "linear"]);
  const gone = Array.from(
    { length: Math.round(seconds * 60) + 1 },
    (_, step) => valueAt(track, step / 60) - px,
  );
  const slopes = [];
  for (const far of gone) {
    const [[x0, y0], [x1, y1]] = [pointAt(far - 2), pointAt(far + 2)];
    const slope = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
    // The short way round, also in a loop.
    slopes.push(
      slope + Math.round(((slopes.at(-1) ?? slope) - slope) / 360) * 360,
    );
  }
  const frames = (values) => (at) => {
    const step = Math.min(values.length - 1, Math.max(0, at * 60));
    return mix(values[Math.floor(step)], values[Math.ceil(step)], step % 1);
  };
  return { xy: frames(gone.map(pointAt)), r: frames(slopes) };
}

/** Swings around a value: a shake, a shiver, a thing that comes to rest. The first
 * swing goes to `amount`. `grow` and `fade` are shares of the time. */
export function shake(
  start,
  end,
  { hz, amount, around = 0, grow = 0, fade = 1 },
) {
  const swings = Math.max(1, Math.round((end - start) * hz * 2) - 1);
  const keys = [[start, around]];
  for (let swing = 1; swing <= swings; swing++) {
    const share = swing / (swings + 1);
    const strength = Math.min(
      1,
      grow ? share / grow : 1,
      fade ? (1 - share) / fade : 1,
    );
    keys.push([
      start + (end - start) * share,
      around + (swing % 2 ? 1 : -1) * amount * strength,
    ]);
  }
  return [...keys, [end, around]];
}

/** Wing beats between two angles or two sizes. The stroke down is the quick one. */
export function flap(start, end, { beats, up, down }) {
  const beat = (end - start) / beats;
  const keys = Array.from({ length: beats }, (_, index) => [
    [start + index * beat, up],
    [start + (index + 0.42) * beat, down],
  ])
    .flat()
    .concat([[end, up]]);
  return Array.isArray(up) ? over(keys) : keys;
}

/**
 * Sizes for a card that turns over, from [1, 1] to [1, -1]. Edge on it would be a hair
 * line, so it skips what is thinner than `thin`.
 */
export function over(track, thin = 0.28) {
  return track.flatMap((key, index) => {
    const [at, size, ease = "sway"] = key;
    const before = track[index - 1];
    const axis =
      before && ease !== "cut"
        ? [0, 1].find((each) => before[1][each] * size[each] < 0)
        : undefined;
    if (axis === undefined) return [key];
    let [low, high] = [before[0], at];
    for (let step = 0; step < 20; step++) {
      const middle = (low + high) / 2;
      if (valueAt([before, key], middle)[axis] * size[axis] < 0) low = middle;
      else high = middle;
    }
    const edge = Object.assign([...valueAt([before, key], low)], {
      [axis]: Math.sign(size[axis]) * thin,
    });
    return [
      [
        low - 0.002,
        Object.assign([...edge], { [axis]: -edge[axis] }),
        "linear",
      ],
      [low + 0.002, edge, "cut"],
      [at, size, ease === "out" ? ease : "linear"],
    ];
  });
}

/** Degrees a ball turns while it rolls along `x`. `radius` is px, or a track if it grows. */
export function roll(x, radius, rate = 240) {
  const [first, last] = [x[0][0], x.at(-1)[0]];
  const turns = [0];
  for (let step = 1; step <= Math.ceil((last - first) * rate); step++) {
    const at = first + step / rate;
    const size = typeof radius === "number" ? radius : valueAt(radius, at);
    turns.push(
      turns.at(-1) +
        ((valueAt(x, at) - valueAt(x, at - 1 / rate)) / size) * (180 / Math.PI),
    );
  }
  return (seconds) => {
    const step = Math.min(
      turns.length - 1,
      Math.max(0, (seconds - first) * rate),
    );
    const low = Math.floor(step);
    return mix(
      turns[low],
      turns[Math.min(low + 1, turns.length - 1)],
      step - low,
    );
  };
}

/**
 * Steps for legs under a body that moves along `x`, a track in the stage. Every
 * foot stands where its hip passes over it, so none slides, whatever the speed.
 *
 * feet: { name: [px from x to the foot of the standing leg, share of `ground` it starts later] }
 * stride: px for one cycle. ground: share of a cycle a foot stands. lift: px.
 * reach: px the first and the last step may stretch a leg, about .6 of its length.
 */
export function steps(
  x,
  { start, end, feet, stride, ground, lift, floor, reach = 6 },
) {
  const [from, to] = [valueAt(x, start), valueAt(x, end)];
  const cycles = Math.max(1, Math.round(Math.abs(to - from) / stride));
  const stretch = Math.max(ground / 2, (reach * cycles) / Math.abs(to - from));
  const way = (at) => ((valueAt(x, at) - from) / (to - from)) * cycles;
  const when = (phase) => {
    let [low, high] = [start, end];
    for (let step = 0; step < 30; step++) {
      const middle = (low + high) / 2;
      if (way(middle) < phase) low = middle;
      else high = middle;
    }
    return (low + high) / 2;
  };
  return Object.fromEntries(
    Object.entries(feet).map(([name, [offset, later]]) => {
      const keys = [[start, [from + offset, floor]]];
      for (let cycle = 0; cycle < cycles; cycle++) {
        const last = cycle === cycles - 1;
        const off =
          cycle + (cycle ? later * ground : Math.min(later * ground, stretch));
        const on = Math.max(
          cycle + later * ground + 1 - ground,
          last ? cycles - stretch : 0,
        );
        const stand = last ? to : mix(from, to, (on + ground / 2) / cycles);
        keys.push(
          [when(off), keys.at(-1)[1]],
          [when(on), [stand + offset, floor], "sway", { lift }],
        );
      }
      return [name, [...keys, [end, keys.at(-1)[1]]]];
    }),
  );
}

/**
 * A paper head that turns: it gets narrow, the card is exchanged, it gets wide.
 * turns: [seconds, "front" or "side"]. The first card is `first`.
 */
export function cards(turns, first = "side") {
  const half = 0.045;
  const thin = [0.25, 1];
  const tracks = {
    side: {
      s: [[0, first === "side" ? 1 : thin]],
      o: [[0, first === "side" ? 1 : 0]],
    },
    front: {
      s: [[0, first === "side" ? thin : 1]],
      o: [[0, first === "side" ? 0 : 1]],
    },
  };
  for (const [at, name] of turns) {
    const [from, to] =
      name === "front"
        ? [tracks.side, tracks.front]
        : [tracks.front, tracks.side];
    from.s.push([at, 1], [at + half, thin, "in"]);
    from.o.push([at + half, 0, "cut"]);
    to.s.push([at + half, thin, "cut"], [at + 2 * half, 1, "out"]);
    to.o.push([at + half, 1, "cut"]);
  }
  return tracks;
}

/** Eyelids for 0.17 s, as keys of `s`. */
export const blink = (at) => [
  [at, 1],
  [at + 0.05, [1.15, 0.1], "in"],
  [at + 0.1, [1.15, 0.1]],
  [at + 0.17, 1, "out"],
];

/**
 * Bits that wait under the edge until they are thrown: each throw is
 * [seconds, x, height in px, x, seconds]. Returns x and y.
 */
export function bits(throws, { from = 32, under = 40 } = {}) {
  const all = throws.map(([start, x0, height, x1, end]) =>
    arc([start, x0, from], [end, x1, under], height),
  );
  return {
    x: sequence([[0, throws[0][1]]], ...all.map(({ x }) => x)),
    y: sequence(
      [[0, under]],
      ...all.map(({ y }) => [[y[0][0] - 0.05, under], ...y]),
    ),
  };
}

/** One track after the other. The first one ends where the second one starts. */
export const sequence = (...tracks) =>
  tracks.reduce((all, keys) => [
    ...all.filter(([at]) => at < keys[0][0]),
    ...keys,
  ]);

export { between, valueAt };
