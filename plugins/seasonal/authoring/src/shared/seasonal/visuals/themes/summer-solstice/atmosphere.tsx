// The stage behind the app: the midnight sun lights the lower right corner, evening
// clouds and swallows answer in the upper left one, and fireflies hover between them.
import { Cast, createParticles, Fold, Paper, SoftDot } from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Firefly } from "./fireflies";
import { Daisy } from "./flowers";
import { Shore } from "./shore";
import { EveningClouds, Swallows } from "./sky";
import { LowMeadow, MidnightSun, StandingStones } from "./stones";

/** Each of them glows in its own time, so each needs a sprite of its own. */
const fireflies = (...orders: readonly number[]) =>
  orders.map((order) => <Firefly key={order} order={order} />);
const Fireflies = createParticles({
  seed: "solstice-fireflies-4",
  motion: "hover",
  far: {
    count: 14,
    size: [4, 6],
    opacity: 0.8,
    seconds: [30, 46],
    sprites: [<SoftDot key="pollen" color="var(--solstice-pollen)" />],
  },
  middle: {
    count: 10,
    size: [28, 36],
    opacity: 1,
    seconds: [24, 38],
    zone: "margins",
    sprites: fireflies(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  },
  near: {
    count: 6,
    size: [38, 46],
    opacity: 1,
    seconds: [20, 28],
    zone: "margins",
    sprites: fireflies(10, 11, 12, 13, 14, 15),
  },
});

/** Petals that somebody has pulled from a daisy, one by one. */
const petal = (
  <Paper key="petal" viewBox="-10 -10 20 20">
    <Cast step={2}>
      <Fold
        tone="petal"
        lit="M0 9.4C-1.5 6.6 -3.8 1.4 -3.7 -3.4C-3.6 -7.2 -2.2 -9 -0.8 -9.4L0 -8.4Z"
        shade="M0 9.4C1.5 6.6 3.8 1.4 3.7 -3.4C3.6 -7.2 2.2 -9 0.8 -9.4L0 -8.4Z"
      />
    </Cast>
  </Paper>
);
/** And now and then the whole flower. */
const head = (
  <Paper key="head" viewBox="-10 -10 20 20">
    <Cast step={2}>
      <Daisy x={0} y={0} r={6.8} />
    </Cast>
  </Paper>
);
const Petals = createParticles({
  seed: "solstice-petals-3",
  motion: "fall",
  lean: 0.34,
  sway: 26,
  gust: 90,
  middle: {
    count: 14,
    size: [16, 24],
    opacity: 1,
    seconds: [44, 62],
    zone: "margins",
    // It never turns over: a petal on its edge is a stray line beside the text.
    turn: { kind: "rock", seconds: 7 },
    tilt: 78,
    sprites: [petal, petal, petal, head],
  },
});

export const SolsticeStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="solstice-paper">
    {placement === "shell" && <Shore />}
    {/* The petals fall behind the stones: one before the sun looks like its stalk. */}
    <Petals />
    <EveningClouds />
    <Swallows />
    <MidnightSun />
    <LowMeadow />
    <StandingStones />
    <Fireflies />
  </span>
);
