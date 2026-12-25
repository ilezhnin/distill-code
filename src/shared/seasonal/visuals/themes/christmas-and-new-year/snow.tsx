// What falls: paper snow in every stage, gold stars at the feast, confetti at midnight.
import {
  createParticles,
  cutting,
  disc,
  Fold,
  flake,
  Paper,
  type ParticleLayer,
  type ParticleSprite,
  polygon,
  SoftDot,
  star,
} from "../../kit";
import { crystal } from "./shapes";

const R = 11;
/** Flakes rock and never turn over: seen from the side one is a stray hairline.
 * So they need no back. */
const front = (sprite: ParticleSprite) =>
  "front" in sprite ? sprite.front : sprite;
const [lace, leaf, spear, barbed] = (
  ["lace", "leaf", "spear", "barbed"] as const
).map((cut) => front(cutting("flake", R, flake({ r: R, cut }))));
const large = front(cutting("flake", R, crystal({ r: R })));
const dot = { round: front(cutting("flake", R, disc(0, 0, 4.6))) };
const gold = cutting("gold", R, star({ r: 9 }));

/** A strip of paper that was folded once. */
const strip = (tone: string) =>
  cutting(tone, R, {
    lit: polygon([
      [-4.2, -9.8],
      [4.2, -7],
      [4.2, 1.4],
      [-4.2, -1.4],
    ]),
    shade: polygon([
      [-4.2, -1.4],
      [4.2, 1.4],
      [4.2, 9.8],
      [-4.2, 7],
    ]),
  });
const [goldStrip, berryStrip, tealStrip] = ["gold", "berry", "teal"].map(strip);

const far = (count: number): ParticleLayer => ({
  count,
  size: [3, 6],
  opacity: 0.8,
  seconds: [48, 68],
  sprites: [<SoftDot key="dot" color="var(--christmas-far-snow)" />],
});
const air = { motion: "fall", lean: 0.18, sway: 20, gust: 72 } as const;
const middle = {
  size: [13, 20],
  opacity: 1,
  zone: "margins",
  turn: { kind: "rock", seconds: 7 },
  tilt: 30,
} as const;
const near = {
  size: [27, 36],
  opacity: 1,
  zone: "margins",
  turn: { kind: "rock", seconds: 9 },
  tilt: 30,
} as const;

/** Behind the text a flake has neither an edge nor a shadow, both would compete with
 * the letters. */
const quiet = (cut: "lace" | "leaf" | "spear") => (
  <Paper viewBox={`${-R} ${-R} ${R * 2} ${R * 2}`}>
    <Fold tone="quiet" edge={0} {...flake({ r: R, cut })} />
  </Paper>
);
const Behind = createParticles({
  ...air,
  seed: "christmas-quiet-snow",
  gust: 40,
  far: {
    ...far(14),
    size: [5, 9],
    opacity: 1,
    zone: "column",
    sprites: [<SoftDot key="dot" color="var(--tone-quiet-lit)" />],
  },
  middle: {
    ...middle,
    count: 12,
    size: [13, 18],
    zone: "column",
    seconds: [40, 56],
    sprites: [quiet("leaf"), quiet("lace"), quiet("spear")],
  },
});

/** Snow for a panel with no margins, where the kit puts the other flakes away. */
export const QuietSnow = () => (
  <span className="christmas-quiet">
    <Behind />
  </span>
);

/** A calm evening: few flakes, and they take their time. */
export const FewFlakes = createParticles({
  ...air,
  seed: "christmas-few-flakes",
  gust: 40,
  far: far(16),
  middle: {
    ...middle,
    count: 14,
    seconds: [44, 60],
    sprites: [lace, dot, spear, leaf, dot],
  },
  near: { ...near, count: 4, seconds: [34, 44], sprites: [large, barbed] },
});

export const Snowfall = createParticles({
  ...air,
  seed: "christmas-snowfall",
  far: far(18),
  middle: {
    ...middle,
    count: 22,
    seconds: [38, 54],
    sprites: [lace, dot, spear, leaf, dot, lace],
  },
  near: {
    ...near,
    count: 6,
    seconds: [29, 38],
    sprites: [large, leaf, barbed],
  },
});

export const FeastSnow = createParticles({
  ...air,
  seed: "christmas-feast-snow",
  far: far(20),
  middle: {
    ...middle,
    count: 30,
    seconds: [34, 50],
    sprites: [lace, dot, spear, front(gold), leaf, dot, lace, spear],
  },
  near: {
    ...near,
    count: 8,
    seconds: [25, 34],
    sprites: [large, barbed, large],
  },
});

/** Snow and confetti: three stocks in strips, and a star now and then. */
export const Confetti = createParticles({
  ...air,
  seed: "christmas-confetti",
  far: far(16),
  middle: {
    ...middle,
    count: 26,
    size: [18, 26],
    seconds: [30, 46],
    sprites: [goldStrip, berryStrip, gold, tealStrip, goldStrip],
    turn: { kind: "flutter", seconds: 7 },
    tilt: undefined,
  },
  near: {
    ...near,
    count: 14,
    size: [18, 34],
    seconds: [25, 38],
    sprites: [large, lace, barbed, spear],
  },
});
