// The wind in the bamboo. One breeze with four gusts blows for 84 s and comes back to
// its start. Everything that hangs in it is a damped pendulum with a speed of its own,
// solved once here and written down as an easing.
import { thinOut } from "../../keys.mjs";

const SECONDS = 84;
const RATE = 60;
const STEPS = SECONDS * RATE;
const wave = (at, rounds, shift) =>
  Math.sin((at / SECONDS) * rounds * 2 * Math.PI + shift);
const swell = (at, start, length) => {
  const share = (at - start) / length;
  return share <= 0 || share >= 1 ? 0 : Math.sin(Math.PI * share ** 0.7) ** 2;
};
/** A breeze that never quite stops, and four gusts of different strength. */
const wind = (at) => {
  const breeze =
    0.2 +
    0.07 * wave(at, 3, 0.4) +
    0.05 * wave(at, 7, 2.1) +
    0.035 * wave(at, 13, 4);
  const gusts =
    0.5 * swell(at, 7, 9) +
    0.82 * swell(at, 27, 11) +
    0.36 * swell(at, 48, 8) +
    0.62 * swell(at, 63, 12);
  return breeze + gusts * (1 + 0.1 * wave(at, 29, 1) + 0.07 * wave(at, 47, 3));
};

/** What follows the wind: `hz` is its own speed, `damping` how soon it rests. */
function follow({ hz, damping, late = 0 }) {
  const omega = hz * 2 * Math.PI;
  const dt = 1 / RATE / 4;
  let [now, speed] = [wind(0), 0];
  const values = [];
  // The first two rounds only find the loop.
  for (let step = 0; step < STEPS * 3; step++) {
    const push = wind((((step / RATE - late) % SECONDS) + SECONDS) % SECONDS);
    for (let part = 0; part < 4; part++) {
      speed += (omega ** 2 * (push - now) - 2 * damping * omega * speed) * dt;
      now += speed * dt;
    }
    if (step >= STEPS * 2) values.push(now);
  }
  values.push(values[0]);
  return values;
}

function easing(values, slack) {
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const shares = values.map((value) => (value - low) / (high - low));
  const end = shares.length - 1;
  const stops = thinOut(
    shares.map((value) => [value]),
    [slack],
  ).map((index) => {
    const at =
      index > 0 && index < end ? ` ${+((index / end) * 100).toFixed(2)}%` : "";
    return `${+shares[index].toFixed(3)}${at}`;
  });
  return `linear(${stops.join(", ")})`;
}

const movers = {
  "--tanabata-ease-cane": {
    of: "A cane: slow and heavy",
    hz: 0.15,
    damping: 0.42,
    slack: 0.012,
  },
  "--tanabata-ease-wish": {
    of: "A strip of paper on its thread",
    hz: 0.34,
    damping: 0.13,
    slack: 0.007,
  },
  "--tanabata-ease-leaf": {
    of: "Leaves at the end of a twig",
    hz: 0.5,
    damping: 0.2,
    slack: 0.014,
  },
  "--tanabata-ease-turn": {
    of: "A strip that turns on its thread, long after the gust",
    hz: 0.1,
    damping: 0.16,
    late: 1.2,
    slack: 0.01,
  },
};
export default () => {
  const easings = Object.entries(movers).map(
    ([name, { of, slack, ...mover }]) =>
      `  /* ${of}. */\n  /* biome-ignore format: baked curve */\n  ${name}: ${easing(follow(mover), slack)};`,
  );
  return `.tanabata-paper {\n${easings.join("\n")}\n}`;
};
