// How the goose among the stars flies: a long glide with a few slow beats of its wings.
import { thinOut } from "../../keys.mjs";

const LOOP = 74;
/** The line of flight, clockwise from straight up. As FLIGHT in skyGoose.ts. */
const FLIGHT = 118;
/** Uneven, two of them close together. */
const BEATS = [7.4, 26.2, 31.1, 52.8];

const round = (value, places = 3) => Number(value.toFixed(places));
/** Eased from 0 to 1 and round at both ends. */
const ease = (share) => {
  const t = Math.min(1, Math.max(0, share));
  return t * t * t * (t * (t * 6 - 15) + 10);
};
const hump = (time, start, top, end) =>
  time < top
    ? ease((time - start) / (top - start))
    : ease((end - time) / (end - top));
/** A beat: the wings rise, press down a little past the glide, and come to rest. */
function beat(time) {
  let value = 0;
  for (const start of BEATS) {
    value += hump(time, start, start + 1.5, start + 2.9);
    value -= 0.2 * hump(time, start + 2, start + 3.2, start + 5.4);
  }
  return value;
}
const turn = (time, rounds, shift) =>
  Math.sin(((time / LOOP) * rounds + shift) * Math.PI * 2);
/** The slow breath of the glide. All of it closes with the loop. */
const breath = (time) => 0.12 * turn(time, 5, 0.1) + 0.08 * turn(time, 3, 0.55);

/** Each pose is a list of numbers, and `write` puts them into a transform. */
const wing = (side) => ({
  pose(time) {
    const lift = beat(time) + breath(time);
    const swing = -side * (1.1 * beat(time - 0.12) + 0.5 * breath(time));
    return [FLIGHT + swing, 1 - 0.085 * lift];
  },
  write: ([turn, across]) =>
    `rotate(${round(turn, 2)}deg) scaleX(${round(across, 4)}) rotate(${-FLIGHT}deg)`,
  // What nobody sees: a tenth of a px at the tip of the wing.
  near: [0.04, 0.0007],
});
/** The body answers the beat a moment later: it is carried on, then it sinks back. */
const glide = {
  pose(time) {
    const along =
      3.4 * beat(time - 0.5) +
      2.2 * turn(time, 2, 0.2) +
      1.1 * turn(time, 3, 0.7);
    const across = 1.8 * turn(time, 1, 0.4) + 0.9 * turn(time, 4, 0.1);
    const angle = (FLIGHT * Math.PI) / 180;
    return [
      Math.sin(angle) * along + Math.cos(angle) * across,
      -Math.cos(angle) * along + Math.sin(angle) * across,
      0.6 * turn(time, 1, 0.15) + 0.35 * turn(time, 3, 0.3),
    ];
  },
  write: ([x, y, angle]) =>
    `translate(${round(x, 2)}px, ${round(y, 2)}px) rotate(${round(angle)}deg)`,
  near: [0.05, 0.05, 0.02],
};

function keyframes(name, { pose, write, near }) {
  const steps = LOOP * 10;
  const poses = Array.from({ length: steps + 1 }, (_, step) =>
    pose((step / steps) * LOOP),
  );
  const lines = thinOut(poses, near).map(
    (step) =>
      `  ${round((step / steps) * 100)}% { transform: ${write(poses[step])}; }`,
  );
  return `/* biome-ignore format: one pose a line */\n@keyframes ${name} {\n${lines.join("\n")}\n}`;
}

export default () =>
  [
    keyframes("perseids-glide", glide),
    keyframes("perseids-beat-left", wing(-1)),
    keyframes("perseids-beat-right", wing(1)),
  ].join("\n");
