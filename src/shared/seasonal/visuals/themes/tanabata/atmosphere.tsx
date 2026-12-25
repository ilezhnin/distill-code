// The night behind the app: bamboo with wishes and a lantern in the upper right corner,
// the river of stars in the lower left one, and leaves that blow from one to the other.
import {
  createParticles,
  cut,
  cutting,
  GlowDot,
  polygon,
  star,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { blade, join } from "./bamboo";
import { Canopy } from "./canopy";
import { Corner } from "./corner";
import { StarRiver } from "./river";

/** Leaves lie across their sprite, bowed to one side or the other. */
const leaf = (tone: string, droop: number) =>
  cutting(
    tone,
    11,
    join(
      blade({
        x: -10.6,
        y: -droop * 5,
        turn: 90,
        length: 21.2,
        width: 5.6,
        droop,
        loose: true,
      }),
    ),
  );
/** Now and then a wish that somebody let go. */
const strip = (tone: string) =>
  cutting(
    tone,
    11,
    cut(
      polygon([
        [-9.8, -3.2],
        [9, -3.5],
        [9.6, 2.7],
        [-9.2, 3.1],
      ]),
      polygon([
        [-3.4, 0],
        [0.2, -1.9],
        [3.8, -0.3],
        [0.2, 1.7],
      ]),
    ),
  );
const spark = cutting("spark", 11, star({ r: 9, points: 4, inner: 0.3 }));

const Leaves = createParticles({
  seed: "tanabata leaves",
  motion: "fall",
  lean: -0.26,
  sway: 26,
  gust: 110,
  middle: {
    count: 26,
    size: [15, 23],
    opacity: 1,
    seconds: [30, 46],
    sprites: [
      leaf("cut", 0.24),
      spark,
      leaf("cut-lamp", -0.18),
      leaf("cut", -0.3),
      leaf("cut-lamp", 0.3),
      spark,
      leaf("cut", 0.16),
    ],
    zone: "margins",
    turn: { kind: "flutter", seconds: 6.4 },
  },
  near: {
    count: 7,
    size: [30, 40],
    opacity: 1,
    seconds: [22, 30],
    sprites: [
      leaf("cut", 0.3),
      strip("slip-rose"),
      leaf("cut-lamp", -0.24),
      strip("slip-indigo"),
      leaf("cut", -0.2),
      strip("slip-violet"),
    ],
    zone: "margins",
    turn: { kind: "flutter", seconds: 7.6 },
  },
});

const twinkle = [
  <GlowDot
    key="star"
    core="var(--tanabata-star)"
    halo="var(--tanabata-star-halo)"
  />,
];
const Sky = createParticles({
  seed: "tanabata sky",
  motion: "twinkle",
  // Behind the words only faint ones: a bright star would take from a thin letter.
  far: {
    count: 8,
    size: [4, 7],
    opacity: 0.7,
    seconds: [5, 9],
    sprites: twinkle,
    zone: "column",
  },
  middle: {
    count: 22,
    size: [7, 13],
    opacity: 1,
    seconds: [5, 9],
    sprites: twinkle,
    zone: "margins",
  },
});

export const TanabataNight = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="tanabata-paper">
    <Sky />
    {placement === "shell" && <Corner />}
    <Canopy />
    <StarRiver />
    <Leaves />
  </span>
);
