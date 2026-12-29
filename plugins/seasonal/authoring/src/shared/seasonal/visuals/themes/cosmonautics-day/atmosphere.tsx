// The picture behind the app: the sun rises over the Earth in the lower left corner, a
// planet and a station answer in the upper right one, and nothing in between falls.
import {
  Cast,
  createParticles,
  cutting,
  disc,
  Fold,
  MarginPiece,
  Paper,
  Sheet,
  SoftDot,
  star,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner } from "./corner";
import { Orbit } from "./orbit";
import { Sunrise } from "./sunrise";

const flat = ({ lit, shade }: { lit: string; shade: string }) => lit + shade;
const pin = (tone: string) => (
  <Paper viewBox="-10 -10 20 20">
    <Sheet
      tone={tone}
      edge={0}
      d={flat(star({ r: 9.6, points: 4, inner: 0.24 }))}
    />
  </Paper>
);
const folded = (tone: string) => (
  <Paper viewBox="-10 -10 20 20">
    <Cast step={2}>
      <Fold
        tone={tone}
        edge={0.4}
        {...star({ r: 9.4, points: 4, inner: 0.3 })}
      />
    </Cast>
  </Paper>
);

const Stars = createParticles({
  seed: "cosmos-stars",
  motion: "still",
  far: {
    count: 120,
    size: [2.2, 4],
    opacity: 0.75,
    sprites: [<SoftDot key="dot" color="var(--cosmos-star)" />],
  },
  middle: {
    count: 40,
    size: [6, 10.5],
    opacity: 0.9,
    sprites: [pin("star"), pin("star"), pin("star-gold")],
    upright: true,
    zone: "margins",
  },
  // In a window without margins the sky behind the text is all the sky there is.
  near: {
    count: 30,
    size: [7, 12],
    opacity: 1,
    sprites: [pin("star"), pin("star"), pin("star-gold")],
    upright: true,
    zone: "column",
  },
});

const Glints = createParticles({
  seed: "cosmos-glints",
  motion: "twinkle",
  middle: {
    count: 10,
    size: [13, 20],
    opacity: 1,
    seconds: [6, 11],
    sprites: [folded("star"), folded("star-gold")],
    upright: true,
    zone: "margins",
  },
});

const chad = cutting("dust", 10, disc(0, 0, 8));
const gold = cutting("dust-gold", 10, disc(0, 0, 8));
const Dust = createParticles({
  seed: "cosmos-dust",
  motion: "hover",
  sway: 22,
  gust: 30,
  far: {
    count: 18,
    size: [3, 5],
    opacity: 0.6,
    seconds: [44, 70],
    sprites: [<SoftDot key="dot" color="var(--cosmos-dust)" />],
  },
  middle: {
    count: 12,
    size: [5, 9],
    opacity: 0.95,
    seconds: [34, 52],
    sprites: [chad, gold, chad],
    zone: "margins",
    turn: { kind: "flutter", seconds: 9 },
  },
});

/** A comet crosses the quiet corner once in a while. */
const Comet = () => (
  <MarginPiece side="right" anchor="edge" width={300} height={320} least={0.5}>
    <span className="cosmos-comet">
      <Paper viewBox="-12 -60 96 72">
        <Sheet
          tone="tail"
          edge={0}
          lamp={[0, 0, 84]}
          d="M-2 -5C18 -22 44 -42 80 -57C52 -34 24 -14 3 4Z"
        />
        <Sheet
          tone="tail"
          edge={0}
          lamp={[0, 0, 66]}
          d="M0 -6C10 -24 26 -44 46 -58C32 -36 16 -16 4 2Z"
        />
        <Cast step={2}>
          <Fold
            tone="star-gold"
            edge={0.4}
            {...star({ r: 9, points: 4, turn: 12, inner: 0.36 })}
          />
        </Cast>
      </Paper>
    </span>
  </MarginPiece>
);

export const FirstSunrise = (props: SeasonalAtmosphereProps) => (
  <span className="cosmos-paper">
    <Stars />
    <Glints />
    {props.placement === "shell" && <Corner />}
    <Comet />
    <Orbit />
    <Sunrise {...props} />
    <Dust />
  </span>
);
