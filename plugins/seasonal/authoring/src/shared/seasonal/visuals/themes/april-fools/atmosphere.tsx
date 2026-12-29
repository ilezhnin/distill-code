// The stage behind the app: a lamp in the lower left corner makes a whale out of a
// paper fish, a hill hangs from the ceiling in the upper right one, and of the
// confetti between them one piece in eight falls up.
import { createParticles, cutting, disc, polygon, SoftDot } from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner } from "./corner";
import { UpsideDownHill } from "./hill";
import { paperFish, placed } from "./shapes";
import { Whale } from "./whale";

// Crooked snips. None of them has a right angle.
const scrap = polygon([
  [-7, -4],
  [5, -6],
  [7, 3.4],
  [-5, 5.4],
]);
const corner = polygon([
  [-6.4, 5],
  [1.4, -7],
  [6.8, 3.6],
]);
const strip = polygon([
  [-8.6, -1],
  [8, -3.2],
  [8.6, 0.6],
  [-8, 3],
]);
const punched = disc(0, 0, 4.4);
const fish = {
  lit: placed(paperFish.lit, 0, 0, 0.44),
  shade: placed(paperFish.shade, 0, 0, 0.44),
};

const lemon = cutting("lemon", 11, scrap);
const coral = cutting("coral", 11, corner);
const mint = cutting("mint", 11, strip);
const dot = cutting("cream", 11, punched);
const plum = cutting("plum", 11, scrap);
const lemonDot = cutting("lemon", 11, punched);
const coralStrip = cutting("coral", 11, strip);
const stray = cutting("coral", 11, fish);

// With reduced motion the pieces rest where the seed puts them. In a wide window
// these two leave the lamp, the whale and the hill free, in a chat and on Home.
const Falling = createParticles({
  seed: "april-snips-22820",
  motion: "fall",
  lean: 0.14,
  sway: 24,
  gust: 84,
  far: {
    count: 16,
    size: [3, 5.5],
    opacity: 0.75,
    seconds: [50, 72],
    sprites: [
      <SoftDot key="lemon" color="var(--fools-far-lemon)" />,
      <SoftDot key="coral" color="var(--fools-far-coral)" />,
      <SoftDot key="mint" color="var(--fools-far-mint)" />,
    ],
  },
  middle: {
    count: 24,
    size: [13, 20],
    opacity: 1,
    seconds: [32, 48],
    sprites: [lemon, mint, coral, dot, plum, mint, stray, lemonDot, coralStrip],
    zone: "margins",
    turn: { kind: "flutter", seconds: 5.2 },
  },
  near: {
    count: 11,
    size: [24, 32],
    opacity: 1,
    seconds: [24, 33],
    sprites: [mint, lemon, coral],
    zone: "margins",
    turn: { kind: "flutter", seconds: 7 },
  },
});

const Rising = createParticles({
  seed: "april-confetti-129",
  motion: "rise",
  lean: 0.12,
  sway: 26,
  gust: 60,
  middle: {
    count: 8,
    size: [16, 25],
    opacity: 1,
    seconds: [40, 54],
    sprites: [lemon, coral, mint],
    zone: "margins",
    turn: { kind: "flutter", seconds: 6.4 },
  },
});

export const AprilStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="fools-paper">
    {placement === "shell" && <Corner />}
    <Whale free={placement === "shell"} />
    <UpsideDownHill low={placement === "shell"} />
    <Falling />
    <Rising />
  </span>
);
