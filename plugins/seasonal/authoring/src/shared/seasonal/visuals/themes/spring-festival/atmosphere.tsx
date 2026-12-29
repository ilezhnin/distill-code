// The stage behind the app: the maypole in the lower left corner, a garland as the
// answer above, and dandelion seeds that every breath of wind lifts between them.
import { createParticles, cutting, petal } from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner } from "./corner";
import { FlyingSeed } from "./flowers";
import { Garland } from "./garland";
import { Maypole } from "./maypole";

const breeze = {
  motion: "rise",
  // Seeds leave through the top edge and do not dissolve on the way.
  life: 1.35,
  lean: 0.3,
  sway: 30,
  gust: 110,
} as const;
const Seeds = createParticles({
  ...breeze,
  seed: "spring-seeds-4",
  far: {
    count: 14,
    size: [9, 13],
    opacity: 0.75,
    seconds: [56, 78],
    sprites: [<FlyingSeed key="far" tone="seed-far" hairs={7} width={1} />],
    turn: { kind: "rock", seconds: 9 },
    tilt: 24,
  },
  middle: {
    count: 16,
    size: [18, 27],
    opacity: 1,
    seconds: [40, 58],
    sprites: [<FlyingSeed key="middle" />],
    zone: "margins",
    turn: { kind: "rock", seconds: 8 },
    tilt: 26,
  },
  near: {
    count: 6,
    size: [36, 46],
    opacity: 1,
    seconds: [30, 40],
    sprites: [<FlyingSeed key="near" hairs={15} width={0.52} />],
    zone: "margins",
    turn: { kind: "rock", seconds: 10 },
    tilt: 22,
  },
});

/** The seeds behind the text of a narrow chat, where the others have no room. They are
 * just as faint as muted words allow. */
const QuietSeeds = createParticles({
  ...breeze,
  seed: "spring-quiet",
  middle: {
    count: 14,
    size: [24, 36],
    opacity: 0.68,
    seconds: [44, 62],
    sprites: [<FlyingSeed key="quiet" tone="seed-far" />],
    zone: "column",
    turn: { kind: "rock", seconds: 8 },
    tilt: 24,
  },
});

const falling = (tone: string, width: number) =>
  cutting(tone, 11, petal({ y: 9.5, length: 19, width, notch: 0.08 }));

const Petals = createParticles({
  seed: "spring-petals-2",
  motion: "fall",
  lean: 0.34,
  sway: 24,
  gust: 90,
  middle: {
    count: 12,
    size: [13, 19],
    opacity: 1,
    seconds: [38, 54],
    sprites: [
      falling("rose", 12),
      falling("apricot", 13),
      falling("rose", 13),
      falling("lemon", 11),
    ],
    zone: "margins",
    turn: { kind: "flutter", seconds: 8 },
  },
});

export const SpringStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="spring-paper">
    {placement === "shell" && <Corner />}
    <Maypole free={placement === "shell"} />
    <Garland low={placement === "shell"} />
    <Petals />
    <Seeds />
    {placement === "chat" && (
      <span className="spring-quiet">
        <QuietSeeds />
      </span>
    )}
  </span>
);
