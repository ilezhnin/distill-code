// The stage behind the app: the lit egg in its nest, the willow as its answer, and
// between them apple petals that fall and catkin fluff that would rather not.
import {
  Cast,
  createParticles,
  cutting,
  disc,
  Fold,
  Paper,
  type ParticleSprite,
  type Point,
  petal,
  polygon,
  Sheet,
  seededRandom,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner } from "./corner";
import { Nest } from "./nest";
import { Willow } from "./willow";

const apple = (tone: string, width: number, notch: number) =>
  cutting(tone, 11, petal({ y: 9, length: 18, width, notch }));

/** Willow down: a seed with a plume of silk, combed to one side by the wind and
 * folded along its rib like everything here. `bend` is its curl in degrees. */
function down(seed: string, bend: number, width: number): ParticleSprite {
  const random = seededRandom(seed);
  const [steps, long] = [24, 19];
  const rib: Point[] = [[0, 0]];
  const turns = Array.from(
    { length: steps + 1 },
    (_, step) => (((step / steps) ** 1.5 - 0.36) * bend * Math.PI) / 180,
  );
  for (let step = 0; step < steps; step += 1) {
    const [x, y] = rib[step];
    const stride = long / steps;
    rib.push([
      x + Math.sin(turns[step]) * stride,
      y - Math.cos(turns[step]) * stride,
    ]);
  }
  const [middle] = rib[steps / 2];
  const spine = rib.map(([x, y]): Point => [x - middle, y + long / 2]);
  // The silk is cut into threads that point to the tip.
  const half = (side: number) =>
    polygon([
      ...spine,
      ...spine
        .map(([x, y], step): Point => {
          const share = step / steps;
          const wide = (width / 2) * Math.sin(Math.PI * share ** 0.72) ** 0.8;
          const thread = step % 2 ? 1 + random() * 0.3 : 0.56 + random() * 0.14;
          const sweep = step % 2 ? wide * 0.5 : 0;
          const [sin, cos] = [Math.sin(turns[step]), Math.cos(turns[step])];
          return [
            x + side * cos * wide * thread + sin * sweep,
            y + side * sin * wide * thread - cos * sweep,
          ];
        })
        .slice(1, -1)
        .reverse(),
    ]);
  const [x, y] = spine[0];
  const face = (tone: string) => (
    <Paper viewBox="-11 -11 22 22">
      <Cast step={1}>
        <Fold tone={tone} edge={0} lit={half(-1)} shade={half(1)} />
        <Sheet tone="bark" edge={0} d={disc(x, y, 0.8, 1.1)} />
      </Cast>
    </Paper>
  );
  return { front: face("down"), back: face("down-back") };
}
const flocks = [
  down("one", 96, 8.6),
  down("two", -70, 7.4),
  down("three", 124, 8),
  down("four", -40, 9),
];

const Petals = createParticles({
  seed: "easter-petals-8",
  motion: "fall",
  lean: -0.3,
  sway: 26,
  gust: 96,
  far: {
    count: 10,
    size: [5, 8],
    opacity: 0.8,
    seconds: [56, 76],
    sprites: [apple("petal", 14, 0.04)],
    turn: { kind: "flutter", seconds: 7 },
  },
  middle: {
    count: 17,
    size: [13, 19],
    opacity: 1,
    seconds: [38, 54],
    sprites: [
      apple("petal", 14.5, 0.05),
      apple("blush", 13.5, 0),
      apple("petal", 13, 0.08),
    ],
    zone: "margins",
    turn: { kind: "flutter", seconds: 7.5 },
    tilt: 70,
  },
  near: {
    count: 5,
    size: [23, 30],
    opacity: 1,
    seconds: [29, 38],
    sprites: [apple("petal", 15, 0.06), apple("blush", 14, 0.03)],
    zone: "margins",
    turn: { kind: "flutter", seconds: 9 },
    tilt: 60,
  },
});

/** Lighter than the air: it wanders through the picture from right to left. */
const Fluff = createParticles({
  seed: "easter-fluff-2",
  motion: "drift",
  lean: -0.12,
  sway: 34,
  gust: 110,
  far: {
    count: 8,
    size: [7, 11],
    opacity: 0.8,
    seconds: [78, 104],
    sprites: flocks,
    turn: { kind: "rock", seconds: 11 },
  },
  middle: {
    count: 13,
    size: [15, 22],
    opacity: 1,
    seconds: [58, 82],
    sprites: flocks,
    zone: "margins",
    turn: { kind: "rock", seconds: 12 },
  },
  near: {
    count: 4,
    size: [26, 34],
    opacity: 0.9,
    seconds: [42, 56],
    sprites: flocks,
    zone: "margins",
    turn: { kind: "rock", seconds: 14 },
    blur: 0.5,
  },
});

export const EasterStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="easter-paper">
    {placement === "shell" && <Corner />}
    <Nest />
    <Willow />
    <Petals />
    <Fluff />
  </span>
);
