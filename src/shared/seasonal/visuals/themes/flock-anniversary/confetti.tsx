// What drifts through the picture: little rectangles, waves and curls of ribbon, cut
// from the blue, the gold and the cranberry sheet.
import {
  createParticles,
  cutting,
  type Folded,
  Paper,
  type ParticleSprite,
  polygon,
} from "../../kit";
import { Ribbon, Wave } from "./ribbon";

/** A strip folded once across. */
const strip = (wide: number, high: number, slant: number): Folded => ({
  lit: polygon([
    [-wide, -high],
    [slant, -high - 0.6],
    [slant, high - 0.6],
    [-wide, high],
  ]),
  shade: polygon([
    [slant, -high - 0.6],
    [wide, -high],
    [wide, high],
    [slant, high - 0.6],
  ]),
});

const bent =
  (Strip: typeof Ribbon) =>
  (tone: string): ParticleSprite => {
    const face = (outside: string, inside: string) => (
      <Paper viewBox="-11 -11 22 22">
        <Strip outside={outside} inside={inside} />
      </Paper>
    );
    return {
      front: face(tone, `${tone}-back`),
      back: face(`${tone}-back`, tone),
    };
  };
const [ribbon, wave] = [bent(Ribbon), bent(Wave)];

const long = strip(8.4, 4, 1.4);
const square = strip(6, 4.8, -0.8);
const fine = polygon([
  [-8, -4.4],
  [8, -4.4],
  [8, 4.4],
  [-8, 4.4],
]);

const [sky, gold, berry] = ["sky", "gold", "berry"];

export const Confetti = createParticles({
  seed: "anniversary-confetti",
  motion: "fall",
  lean: 0.15,
  sway: 24,
  gust: 78,
  far: {
    count: 20,
    size: [7, 10],
    opacity: 0.75,
    seconds: [48, 70],
    sprites: [
      cutting(gold, 9, fine),
      cutting(sky, 9, fine),
      cutting(berry, 9, fine),
    ],
    turn: { kind: "flutter", seconds: 5.4 },
  },
  middle: {
    count: 24,
    size: [19, 27],
    opacity: 1,
    seconds: [32, 48],
    sprites: [
      cutting(sky, 11, long),
      ribbon(gold),
      wave(berry),
      cutting(gold, 11, long),
      wave(sky),
      cutting(berry, 11, square),
      ribbon(sky),
      wave(gold),
    ],
    zone: "margins",
    turn: { kind: "flutter", seconds: 6.2 },
    tilt: 60,
  },
  near: {
    count: 10,
    size: [34, 46],
    opacity: 1,
    seconds: [24, 33],
    sprites: [wave(gold), ribbon(berry), wave(sky), ribbon(gold), wave(berry)],
    zone: "margins",
    turn: { kind: "flutter", seconds: 7.6 },
    tilt: 60,
  },
});
