// How the two moths circle the street lamp: loops that never close on themselves for
// most of a minute, a few near misses with the bulb, wings that beat in bursts. One
// percent is one px of the drawing, so the loops shrink with the lamp.
import { thinOut } from "../../keys.mjs";

const TAU = Math.PI * 2;
const round = (value, places) => Number(value.toFixed(places));

/** Whole numbers of rounds, so that everything closes with the loop. */
const moths = {
  near: {
    seconds: 58,
    at(share) {
      const wave = (rounds, shift) => Math.sin((share * rounds + shift) * TAU);
      const angle = share * 9 * TAU + 0.9 * wave(2, 0.1) + 0.5 * wave(5, 0.6);
      const r = 31 + 9 * wave(4, 0.3) + 5 * wave(7, 0.8);
      return [
        Math.cos(angle) * r * 1.22 + 5 * wave(3, 0.2),
        Math.sin(angle) * r * 0.78 + 5 * wave(2, 0.55),
      ];
    },
  },
  far: {
    seconds: 71,
    at(share) {
      const wave = (rounds, shift) => Math.sin((share * rounds + shift) * TAU);
      const angle = -share * 7 * TAU + 1.1 * wave(3, 0.4) + 0.4 * wave(8, 0.1);
      const r = 56 + 13 * wave(3, 0.7) + 6 * wave(5, 0.25);
      return [
        Math.cos(angle) * r * 1.15 + 7 * wave(2, 0.8),
        Math.sin(angle) * r * 0.66 + 9 * wave(3, 0.05),
      ];
    },
  },
};

function flight([name, { seconds, at }]) {
  const steps = seconds * 12;
  const poses = Array.from({ length: steps + 1 }, (_, step) => {
    const share = (step % steps) / steps;
    const [x, y] = at(share);
    // It leans into the turn, a moment late.
    const [before] = at((share - 0.0035 + 1) % 1);
    const [after] = at((share + 0.0005) % 1);
    return [x, y, Math.max(-30, Math.min(30, (after - before) * 3.6))];
  });
  const keys = thinOut(poses, [0.5, 0.5, 3]).map((step) => {
    const [x, y, lean] = poses[step];
    return `  ${round((step / steps) * 100, 2)}% { transform: translate(${round(x, 1)}%, ${round(y, 1)}%) rotate(${round(lean, 0)}deg); }`;
  });
  return `/* biome-ignore format: one pose a line */\n@keyframes friday-moth-${name} {\n${keys.join("\n")}\n}`;
}

// The wings: about two and a half beats a second in bursts, then a short glide.
const BEAT = 24;
const RATE = 10;
function wings() {
  const values = [];
  for (let step = 0; step <= BEAT * RATE; step++) {
    const time = step / RATE;
    // Five bursts in a loop, the glide between them holds the wings nearly open.
    const burst = 0.5 + 0.5 * Math.sin((time / BEAT) * 5 * TAU + 0.8);
    const glide = Math.min(1, Math.max(0, (burst - 0.12) * 3));
    const open = 0.5 + 0.5 * Math.cos((time / BEAT) * 58 * TAU);
    values.push(round(1 - glide * (1 - open), 2));
  }
  values[values.length - 1] = values[0];
  return `.friday-paper {\n  /* biome-ignore format: one curve */\n  --friday-wings: linear(${values.join(", ")});\n}`;
}

export default () => [...Object.entries(moths).map(flight), wings()].join("\n");
