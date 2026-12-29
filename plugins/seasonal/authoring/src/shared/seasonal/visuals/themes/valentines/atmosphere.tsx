// The stage behind the app: a street lamp over a pillar box in the lower right corner, a
// letter that flies there from the upper left one, and between them what falls from the
// climbing rose and the scissors.
import {
  Cast,
  createParticles,
  cutting,
  Paper,
  type ParticleSprite,
  petal,
  Sheet,
  SoftDot,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner } from "./corner";
import { Flight, NarrowFlight } from "./flight";
import { curl, heart, wholeHeart } from "./shapes";
import { Alley, Street } from "./street";

const folded = (tone: string, open: number) =>
  cutting(tone, 11, heart({ size: 19, open }));
const cranberry = folded("cranberry", 0.8);
const rose = folded("rose", 0.9);
const blush = folded("blush", 0.76);
const petals = (["rose", "blush"] as const).map((tone) =>
  cutting(tone, 11, petal({ y: 7, length: 14, width: 9.6, notch: 0.1 })),
);
/** A wound ribbon shows its front and its back at once, whichever way it turns. */
function wound(side: 1 | -1): ParticleSprite {
  const { front, back } = curl(side);
  const face = (
    <Paper viewBox="-11 -11 22 22">
      <Cast step={2}>
        <Sheet tone="ribbon-back" d={back} />
        <Sheet tone="ribbon" d={front} />
      </Cast>
    </Paper>
  );
  return { front: face, back: face };
}
const curls = [wound(1), wound(-1)];
const tiny = (
  <Paper viewBox="-5 -5 10 10">
    <Sheet tone="far-heart" edge={0} d={wholeHeart({ size: 9 })} />
  </Paper>
);

const Cuttings = createParticles({
  seed: "valentines-cuttings",
  motion: "fall",
  lean: 0.2,
  sway: 22,
  gust: 84,
  far: {
    count: 20,
    size: [4, 7.5],
    opacity: 0.75,
    seconds: [48, 66],
    sprites: [
      tiny,
      <SoftDot key="dot" color="var(--tone-far-heart-lit)" />,
      tiny,
    ],
    tilt: 40,
  },
  middle: {
    count: 24,
    size: [12, 19],
    opacity: 1,
    seconds: [34, 48],
    sprites: [
      cranberry,
      petals[0],
      blush,
      rose,
      petals[1],
      cranberry,
      petals[0],
      blush,
    ],
    zone: "margins",
    turn: { kind: "flutter", seconds: 6.4 },
    tilt: 38,
  },
  near: {
    count: 7,
    size: [23, 30],
    opacity: 1,
    seconds: [25, 33],
    sprites: [blush, curls[0], cranberry, curls[1]],
    zone: "margins",
    turn: { kind: "flutter", seconds: 8.2 },
    tilt: 34,
  },
});

export const ValentinesStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="valentines-paper">
    {placement === "shell" && <Corner />}
    <Flight />
    <NarrowFlight />
    <Street />
    <Alley />
    <Cuttings />
  </span>
);
