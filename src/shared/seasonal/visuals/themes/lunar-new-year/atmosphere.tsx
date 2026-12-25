// The picture behind the app: three lanterns on a plum bough light the upper right,
// the moon gate answers in the lower left corner, and petals fall between them.
import {
  createParticles,
  cutting,
  Fold,
  Paper,
  type ParticleSprite,
  polygon,
  SoftDot,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Canopy, Single } from "./canopy";
import { Gate } from "./gate";
import { fallen } from "./shapes";
import { Town } from "./town";

/** They lie on the air, each in a direction of its own, and the curled side is the one
 * that looks away from the light. */
const petal = (turn: number, broad: number, hand: 1 | -1 = 1) =>
  cutting("petal", 11, fallen(turn, 9.4, broad, hand));
const [climbing, sinking, crossing] = [
  petal(50, 0.86),
  petal(115, 0.74),
  petal(-70, 0.82, -1),
];
/** The light of the lamp on a leaf that turns through it, see theme.css. */
const flashing = (sprite: ParticleSprite): ParticleSprite =>
  "front" in sprite
    ? {
        ...sprite,
        front: (
          <>
            {sprite.front}
            <span className="lunar-flash" />
          </>
        ),
      }
    : sprite;
/** Leaf gold comes in squares. This one is torn at a corner and creased. */
const gold = flashing(
  cutting("gold", 11, {
    lit: polygon([
      [-6.5, -7],
      [3.4, -6.6],
      [-1.8, 6.4],
      [-7, 6.2],
    ]),
    shade: polygon([
      [3.4, -6.6],
      [6.8, -6.4],
      [6.4, 3.6],
      [3, 6.6],
      [-1.8, 6.4],
    ]),
  }),
);

const Petals = createParticles({
  seed: "lunar-petals-10218",
  motion: "fall",
  lean: 0.24,
  sway: 26,
  gust: 84,
  far: {
    count: 13,
    size: [3, 5],
    opacity: 0.75,
    seconds: [52, 72],
    sprites: [<SoftDot key="dust" color="var(--lunar-dust)" />],
    zone: "margins",
  },
  middle: {
    count: 27,
    size: [11, 16],
    opacity: 1,
    seconds: [36, 52],
    sprites: [climbing, gold, sinking, crossing, climbing, gold, sinking],
    zone: "margins",
    turn: { kind: "flutter", seconds: 7.5 },
    tilt: 34,
  },
  near: {
    count: 8,
    size: [19, 25],
    opacity: 1,
    seconds: [27, 36],
    sprites: [climbing, crossing, gold],
    zone: "margins",
    turn: { kind: "flutter", seconds: 9 },
    tilt: 34,
  },
});

/** Behind the text the kit leaves a petal a fifth of its strength. In the dark that takes
 * the colour out of pale paper, and on white the text still needs its contrast, so these
 * have a tone of their own. */
const quiet = (turn: number, broad: number, hand: 1 | -1 = 1) => (
  <Paper key={turn} viewBox="-11 -11 22 22">
    <Fold tone="quiet" {...fallen(turn, 9.4, broad, hand)} />
  </Paper>
);
/** A chat without margins has no others. */
const QuietPetals = createParticles({
  seed: "lunar-quiet-1",
  motion: "fall",
  lean: 0.24,
  sway: 26,
  gust: 84,
  far: {
    count: 10,
    size: [12, 17],
    opacity: 1,
    seconds: [44, 60],
    sprites: [quiet(50, 0.86), quiet(115, 0.74), quiet(-70, 0.82, -1)],
    zone: "column",
    turn: { kind: "flutter", seconds: 7.5 },
    tilt: 34,
  },
});

export const LunarStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="lunar-paper">
    {placement === "shell" && <Town />}
    <Gate free={placement === "shell"} />
    <Canopy placement={placement} />
    <Single />
    <span className="lunar-quiet">
      <QuietPetals />
    </span>
    <Petals />
  </span>
);
