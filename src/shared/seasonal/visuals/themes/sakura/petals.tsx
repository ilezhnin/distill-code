// The petals in the air. They cross the free space in long uneven curves, gusts push
// them on, and now and then a whole blossom comes down with them.
import {
  Cast,
  clockwise,
  createParticles,
  cutting,
  Fold,
  Paper,
  type ParticleSprite,
  Sheet,
} from "../../kit";
import { cherry, cherryPetal, heart, stamens } from "./cuts";

/** It lies flat to us, narrow, or cupped and seen from the side. */
const flat = cherryPetal({ y: 9.4, length: 19, width: 17 });
const slim = cherryPetal({ y: 9.6, length: 19.4, width: 11.5, notch: 0.12 });
const cupped = {
  lit: clockwise(
    "M-9 -3.6C-7.4 4.4 -1.6 7.6 4.6 5.4C7.8 4.2 9.4 1.2 9.2 -1.6C4.6 1.4 -3.4 1.2 -9 -3.6Z",
  ),
  shade: clockwise(
    "M-9 -3.6C-3.4 1.2 4.6 1.4 9.2 -1.6C7.2 -4.4 2.6 -5.4 -1.8 -5.2C-4.6 -5 -7 -4.4 -9 -3.6Z",
  ),
};
const petal = cutting("petal", 11, flat);
const narrow = cutting("petal", 11, slim);
const cup = cutting("petal", 11, cupped);
const deep = cutting("petal-deep", 11, flat);
const deepCup = cutting("petal-deep", 11, cupped);

const flower = { r: 10.4, turn: 8 };
const Whole = ({ tone }: { tone: string }) => (
  <Paper viewBox="-11 -11 22 22">
    <Cast step={2}>
      <Fold tone={tone} {...cherry(flower)} />
      <Sheet tone="heart" edge={0} d={heart(flower)} />
      <Sheet tone="pollen" edge={0} d={stamens(flower, 7).grains} />
    </Cast>
  </Paper>
);
const whole: ParticleSprite = {
  front: <Whole tone="petal" />,
  back: <Whole tone="petal-back" />,
};

export const Petals = createParticles({
  seed: "hanami",
  motion: "fall",
  lean: 0.3,
  sway: 44,
  gust: 100,
  far: {
    count: 17,
    size: [6, 9],
    opacity: 0.8,
    seconds: [54, 78],
    sprites: [narrow, petal, deepCup, narrow, deep],
    turn: { kind: "flutter", seconds: 6.5 },
  },
  middle: {
    count: 29,
    size: [12, 18],
    opacity: 1,
    seconds: [36, 54],
    sprites: [
      petal,
      cup,
      deep,
      narrow,
      petal,
      deepCup,
      narrow,
      petal,
      cup,
      whole,
    ],
    turn: { kind: "flutter", seconds: 7.5 },
  },
  near: {
    count: 8,
    size: [21, 29],
    opacity: 1,
    seconds: [26, 36],
    sprites: [petal, cup, deep, narrow],
    zone: "margins",
    turn: { kind: "flutter", seconds: 9 },
  },
});
