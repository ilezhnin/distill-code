// The night behind the app: a carved pumpkin lights the lower right corner from the
// ground, a thin moon in a web answers in the upper left, and leaves come down.
import {
  createParticles,
  cutting,
  Fold,
  type Folded,
  leaf,
  Paper,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner } from "./corner";
import { MoonCorner } from "./moon";
import { maple } from "./shapes";
import { DROP } from "./web";
import { Yard } from "./yard";

const amber = cutting("amber", 11, maple(10));
const brick = cutting("brick", 11, maple(10));
const plum = cutting("plum", 11, maple(10));
const slim = leaf({ x: 0, y: 9, length: 18, width: 7.4, belly: 0.44 });
const slimAmber = cutting("amber", 11, slim);
const slimBrick = cutting("brick", 11, slim);
/** Bright and without a shadow: a dark leaf behind the text would be a stain. */
const faint = (tone: string, shape: Folded) => (
  <Paper key={tone + shape.lit} viewBox="-11 -11 22 22">
    <Fold tone={tone} edge={0} {...shape} />
  </Paper>
);

/** One seed is one wind for all leaves. This one keeps the moon, the bats and the
 * pumpkin free of large leaves in the still picture that reduced motion shows. */
const wind = {
  seed: "old-oak",
  motion: "fall",
  lean: 0.24,
  sway: 26,
  gust: 110,
} as const;

/** They fall behind everything, so none ever sits on a bat or on a face. */
const Leaves = createParticles({
  ...wind,
  far: {
    count: 14,
    size: [10, 14],
    opacity: 0.95,
    seconds: [46, 66],
    sprites: [slimBrick, amber, plum, slimAmber, brick, plum],
    zone: "margins",
    turn: { kind: "flutter", seconds: 5.6 },
  },
  middle: {
    count: 22,
    size: [16, 24],
    opacity: 1,
    seconds: [30, 46],
    sprites: [amber, slimBrick, plum, slimAmber, brick, amber, plum, slimBrick],
    zone: "margins",
    turn: { kind: "flutter", seconds: 6.6 },
  },
});

/** In front of the moon, which is far away, and behind the yard: a large leaf that
 * goes pale on its ground looks like a stain. */
const NearLeaves = createParticles({
  ...wind,
  near: {
    count: 7,
    size: [32, 42],
    opacity: 1,
    seconds: [22, 30],
    sprites: [amber, brick, plum],
    zone: "margins",
    turn: { kind: "flutter", seconds: 8.6 },
  },
});

/** Behind the text, and all that a panel without margins has. They only rock: one
 * that turns over is a thin line for a moment, which looks like a cursor there. */
const QuietLeaves = createParticles({
  ...wind,
  middle: {
    count: 14,
    size: [14, 24],
    opacity: 1,
    seconds: [36, 54],
    sprites: [
      faint("faint-amber", maple(10)),
      faint("faint-plum", slim),
      faint("faint-plum", maple(10)),
      faint("faint-amber", slim),
    ],
    zone: "column",
    turn: { kind: "rock", seconds: 6.6 },
  },
});

export const HalloweenStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="halloween-paper">
    <QuietLeaves />
    <Leaves />
    {placement === "shell" && <Corner />}
    <MoonCorner drop={placement === "shell" ? DROP : 0} />
    <NearLeaves />
    <Yard />
  </span>
);
