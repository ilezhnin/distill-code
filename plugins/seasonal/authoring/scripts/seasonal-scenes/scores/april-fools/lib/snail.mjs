// The snail of both scenes: how it goes, and tracks that can be added up.
import { valueAt } from "../../../moves.mjs";

const sum = (a, b) =>
  Array.isArray(a) ? a.map((each, axis) => each + b[axis]) : a + b;

/** The first track with all others on top of it. */
export const add =
  (...tracks) =>
  (at) =>
    tracks.map((track) => valueAt(track, at)).reduce(sum);

/** The pins of its parts. It stands on its root, which is on the ground under the shell. */
export const pins = {
  sole: { in: "snail" },
  neck: { in: "snail", pin: [9, -2.6] },
  "stalk-far": { in: "neck", pin: [5.6, -9.2] },
  "stalk-near": { in: "neck", pin: [2.2, -9.4] },
  shell: { in: "snail", pin: [-2.5, -3] },
};
export const stalks = {
  "stalk-near": { hz: 3.1, damping: 0.26, drag: 0.2, along: -90, limit: 34 },
  "stalk-far": { hz: 2.7, damping: 0.26, drag: 0.2, along: -90, limit: 34 },
};

/**
 * A snail goes in pulses: the front stretches, the shell stays behind and swings after
 * it. Returns `x`, and what each part adds to its own pose on the way.
 */
export function crawl(start, end, from, to, pulses) {
  const way = Math.sign(to - from);
  const inside = (at) => at > start && at < end;
  const phase = (at) => ((at - start) / (end - start)) * pulses * 2 * Math.PI;
  // It starts and stops softly over the first and the last quarter of a pulse.
  const soft = (at) => {
    const edge = (end - start) / pulses / 3;
    return Math.min(1, (at - start) / edge, (end - at) / edge);
  };
  const wave = (at, late = 0) =>
    inside(at) ? Math.sin(phase(at) - late) * soft(at) : 0;
  return {
    x(at) {
      if (at <= start) return from;
      if (at >= end) return to;
      const share = phase(at) / (2 * Math.PI * pulses);
      return (
        from +
        (to - from) *
          (share - (0.72 * Math.sin(phase(at))) / (2 * Math.PI * pulses))
      );
    },
    sole: (at) => [0.1 * wave(at), -0.09 * wave(at)],
    neck: (at) => 8 * wave(at, -0.3),
    shell: (at) => -5.5 * wave(at, 0.7),
    shellX: (at) => -1.3 * wave(at, 0.3) * Math.abs(way),
    shellY: (at) =>
      inside(at) ? -0.5 * (1 - Math.cos(phase(at))) * soft(at) : 0,
  };
}

/** A snail blinks with the whole stalk. */
export const dip = (at) => [
  [at, [1, 1]],
  [at + 0.08, [1.05, 0.5], "in"],
  [at + 0.16, [1.05, 0.5]],
  [at + 0.32, [1, 1], "out"],
];
