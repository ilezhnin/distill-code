// Timed keys and how a browser moves between them.
//
// A track is a list of keys, [seconds, value, ease?], or a function of the
// seconds. A value is a number or a list of numbers. The ease of a key says how
// the part arrives there. Without one it is "sway".

export const EASE = {
  linear: [0, 0, 1, 1],
  /** Gathers and settles: turns, nods, things that somebody does on purpose. */
  sway: [0.45, 0.05, 0.55, 0.95],
  /** Quick, then a soft end: a reaction, a head that snaps round. */
  out: [0.16, 0.84, 0.3, 1],
  /** Slow, then quick: a push, a start. */
  in: [0.6, 0, 0.85, 0.4],
  /** Up against gravity and down with it. Together they are a true parabola. */
  throw: [1 / 3, 2 / 3, 2 / 3, 1],
  drop: [1 / 3, 0, 2 / 3, 1 / 3],
  /** Shoots past by a seventh and comes back. */
  spring: [0.3, 1.7, 0.45, 1],
  /** Goes a little the wrong way first. */
  windup: [0.45, -0.45, 0.75, 0.5],
  /** Stays, and is there at once when its time comes. Only for a card that is
   * exchanged behind something, or edge on. */
  cut: "steps(1, end)",
};

export const easeCss = (ease) => {
  if (ease === "linear" || !Array.isArray(EASE[ease]))
    return EASE[ease] === undefined
      ? undefined
      : ease === "linear"
        ? ease
        : EASE[ease];
  return `cubic-bezier(${EASE[ease].map((number) => +number.toFixed(3)).join(", ")})`;
};

const curves = Object.fromEntries(
  Object.entries(EASE).map(([name, points]) => {
    if (name === "linear") return [name, (time) => time];
    if (!Array.isArray(points)) return [name, () => 0];
    const [x1, y1, x2, y2] = points;
    const along = (a, b, t) =>
      ((1 + 3 * a - 3 * b) * t + 3 * b - 6 * a) * t * t + 3 * a * t;
    return [
      name,
      (time) => {
        let [low, high] = [0, 1];
        for (let step = 0; step < 24; step++) {
          const middle = (low + high) / 2;
          if (along(x1, x2, middle) < time) low = middle;
          else high = middle;
        }
        return along(y1, y2, (low + high) / 2);
      },
    ];
  }),
);

export const mix = (from, to, share) =>
  Array.isArray(from)
    ? from.map((value, index) => mix(value, to[index], share))
    : from + (to - from) * share;

/** The key before `seconds`, the key after it, and the share of the way between them. */
export function between(keys, seconds) {
  const next = keys.findIndex(([at]) => at > seconds);
  if (next === 0) return [keys[0], keys[0], 0];
  if (next < 0) return [keys.at(-1), keys.at(-1), 0];
  const [from, to] = [keys[next - 1], keys[next]];
  return [
    from,
    to,
    curves[to[2] ?? "sway"]((seconds - from[0]) / (to[0] - from[0])),
  ];
}

/** What a track says at a moment. */
export function valueAt(track, seconds) {
  if (typeof track === "function") return track(seconds);
  const [from, to, share] = between(track, seconds);
  return mix(from[1], to[1], share);
}

const distance = (a, b) =>
  Array.isArray(a)
    ? Math.hypot(...a.map((value, index) => value - b[index]))
    : Math.abs(a - b);

/** The eases a sampled move is put together from. */
const PIECES = ["linear", "sway", "throw", "drop", "out", "in"];

/**
 * The fewest keys that stay within `slack` of the samples. Between two of them
 * runs whichever ease fits, so a swing needs little more than its turning points.
 */
export function fitKeys(samples, slack) {
  const keys = [[...samples[0], "linear"]];
  for (let start = 0; start < samples.length - 1; ) {
    let best = [start + 1, "linear"];
    // One bad stretch does not rule out a longer good one.
    for (
      let end = start + 2, misses = 0;
      end < samples.length && misses < 24;
      end++
    ) {
      const ease = PIECES.find((name) =>
        follows(samples, start, end, name, slack),
      );
      if (ease) [best, misses] = [[end, ease], 0];
      else misses++;
    }
    const [end, ease] = best;
    keys.push([...samples[end], ease]);
    start = end;
  }
  return keys;
}

function follows(samples, start, end, ease, slack) {
  const [from, first] = samples[start];
  const [to, last] = samples[end];
  // The middle goes wrong first.
  const order =
    end - start > 8
      ? [(start + end) >> 1, (3 * start + end) >> 2, (start + 3 * end) >> 2]
      : [];
  const near = (index) =>
    distance(
      samples[index][1],
      mix(first, last, curves[ease]((samples[index][0] - from) / (to - from))),
    ) <= slack;
  if (!order.every(near)) return false;
  for (let index = start + 1; index < end; index++)
    if (!near(index)) return false;
  return true;
}

/**
 * The places of the poses that a straight way between their neighbours would miss.
 * A pose is a list of numbers, and `near` says for each how far off nobody sees.
 */
export function thinOut(poses, near) {
  const keep = new Set([0, poses.length - 1]);
  const split = (from, to) => {
    let [worst, at] = [1, 0];
    for (let index = from + 1; index < to; index++) {
      const share = (index - from) / (to - from);
      poses[index].forEach((value, axis) => {
        const straight = mix(poses[from][axis], poses[to][axis], share);
        const off = Math.abs(value - straight) / near[axis];
        if (off > worst) [worst, at] = [off, index];
      });
    }
    if (!at) return;
    keep.add(at);
    split(from, at);
    split(at, to);
  };
  split(0, poses.length - 1);
  return [...keep].sort((a, b) => a - b);
}
