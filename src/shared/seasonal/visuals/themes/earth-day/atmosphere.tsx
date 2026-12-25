// The picture behind the app: the sun comes through the leaves in the upper right
// corner, the shore answers in the lower left one, and maple keys spin down between.
import { Cast, createParticles, cutting, disc, Fold, Paper } from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Canopy, Sun } from "./canopy";
import { type KeyCut, mapleKey, veinedLeaf } from "./cuts";
import { Hillside, Shore } from "./shore";

/** Keys as a particle: one that has come loose, or two that still hold together. */
function keys(...all: readonly KeyCut[]) {
  const cuts = all.map(mapleKey);
  const face = (back: string) => (
    <Paper viewBox="-11 -11 22 22">
      <Cast step={2}>
        {cuts.map(({ wing }) => (
          <Fold key={wing.lit} tone={`key${back}`} {...wing} />
        ))}
        {cuts.map(({ nut }) => (
          <Fold key={nut.lit} tone="nut" {...nut} />
        ))}
      </Cast>
    </Paper>
  );
  return { front: face(""), back: face("-back") };
}
const single = keys({ y: 6, length: 16.5, turn: 6, veins: 2 });
const mirrored = keys({ y: 6, length: 16.5, turn: -6, veins: 2, mirror: true });
const pair = keys(
  { x: -1.3, y: -3.4, length: 12.6, turn: -128, veins: 2, mirror: true },
  { x: 1.3, y: -3.4, length: 12.6, turn: 128, veins: 2 },
);
const young = (turn: number) =>
  cutting(
    "young",
    11,
    veinedLeaf({
      y: 8.4,
      turn,
      length: 17,
      width: 9,
      bend: 2.4,
      veins: 4,
      slit: 0.6,
    }),
  );
const seed = cutting("young", 11, disc(0, 0, 4.4, 5.2));

/** A key that whirls down like a helicopter: only its wing goes round. */
const { nut, wing } = mapleKey({ length: 11, turn: 74, veins: 4 });
const whirling = (
  <span className="earth-whirl">
    <span className="earth-blade">
      <Paper viewBox="-11 -11 22 22">
        <Fold tone="key" {...wing} />
      </Paper>
    </span>
    <Paper viewBox="-11 -11 22 22">
      <Cast step={2}>
        <Fold tone="nut" {...nut} />
      </Cast>
    </Paper>
  </span>
);
const Whirling = createParticles({
  seed: "earth-whirl",
  motion: "fall",
  lean: -0.2,
  sway: 24,
  gust: 88,
  near: {
    count: 3,
    size: [40, 50],
    opacity: 1,
    seconds: [24, 32],
    sprites: [whirling],
    zone: "margins",
    turn: { kind: "rock", seconds: 8 },
    upright: true,
  },
});

const Falling = createParticles({
  seed: "earth-breeze",
  motion: "fall",
  lean: -0.2,
  sway: 24,
  gust: 88,
  far: {
    count: 20,
    size: [5, 8],
    opacity: 0.75,
    seconds: [46, 66],
    sprites: [seed, single, seed, mirrored],
    turn: { kind: "spin", seconds: 9 },
  },
  middle: {
    count: 22,
    size: [15, 22],
    opacity: 1,
    seconds: [30, 44],
    sprites: [single, young(0), pair, mirrored, young(8), single, pair],
    zone: "margins",
    turn: { kind: "spin", seconds: 6 },
  },
  near: {
    count: 5,
    size: [27, 36],
    opacity: 1,
    seconds: [22, 30],
    sprites: [pair, young(4), single],
    zone: "margins",
    turn: { kind: "flutter", seconds: 7 },
  },
});

export const EarthPicture = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="earth-paper">
    {placement === "shell" && <Hillside />}
    <Sun placement={placement} />
    <Falling />
    <Whirling />
    <Canopy placement={placement} />
    <Shore placement={placement} />
  </span>
);
