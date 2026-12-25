// The stage behind the app: the lantern swings in the upper left corner, the brig answers
// in the lower right one, and the wind of the storm still carries scraps of a chart.
import {
  Cast,
  createParticles,
  cut,
  cutting,
  disc,
  Fold,
  Line,
  Paper,
  type ParticleSprite,
  Sheet,
  SoftDot,
  star,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner } from "./corner";
import { Lone, Rigging } from "./rigging";
import { Sea } from "./sea";
import { LowLight } from "./trims";

/** Torn from a chart, with a piece of its straight border, the sea, a coast and a dotted
 * course. All of it shows through on the darker back, with the crease where it was folded. */
function scrap({
  d,
  rule,
  sea,
  marks,
  crease,
}: Record<"d" | "rule" | "sea" | "marks" | "crease", string>): ParticleSprite {
  const side = (tone: string, lines: string) => (
    <Paper viewBox="-12 -12 24 24">
      <Cast step={2}>
        <Sheet tone={tone} d={d} />
      </Cast>
      <Sheet tone={`${tone}-sea`} edge={0} d={sea} />
      <Line tone="chart-rule" width={0.55} d={lines} />
      <Line tone={`${tone}-line`} width={1.2} d={marks} />
    </Paper>
  );
  return {
    front: side("chart", rule),
    back: side("chart-back", rule + crease),
  };
}
const course = scrap({
  d: "M-10.8-7.2 9.6-8.8 10.8 4.6 7.2 3.6 5.6 6 2.2 5.2-.6 8.4-3.4 7-5.6 8.8-10 8Z",
  rule: "M-9.5 6.6-9.4-6 8.5-7.4 9.4 3.2",
  sea: "M-8.8-5.4 1.8-6.2C0-4.2 1-2.6-1.4-1.6-3.8-.8-2.6 1.4-5 2-6.6 2.4-7.4 1.8-8.8 2.4Z",
  marks:
    "M-6.4 5-4.8 4.2M-2.4 3.4-.7 2.8M1.6 1.8 2.8.6M4.2-3.6 7.2-.8M7.4-3.8 4.2-.6",
  crease: "M-1.2-7.9 1 6",
});
const coast = scrap({
  d: "M-9.4-8.6 10.2-7.2 8.8 8.2-8.8 7-5.8 4.4-8.4 2.2-5-.8-8-3Z",
  rule: "M-7-7.2 8.9-6.1 7.6 6.9-5.6 6",
  sea: "M8-5.2 7 6 2.6 5.6C4.4 4 1.8 2.8 3 .8 4-1.2 1-2 2.6-4.4 3.2-5.2 4-5.6 4.8-5.5Z",
  marks: "M-5.6-4.8-4-3.8M-2.4-2.6-1.4-1M-1.6 1-2.4 2.8",
  crease: "M-7.6-1.6 9.4.6",
});
const corner = scrap({
  d: "M-9.8-8.6 10.2-8 6.8-5.6 7.4-2.4 3.4-1.8 3.2 1.8-.6 2.6-.4 6-4.4 6.6-5.4 9.6-10.2 9Z",
  rule: "M-9 7.4-8.6-7.4 6.6-7",
  sea: "M-8.1-2C-6-2.6-5.4-.6-3.6-1-1.8-1.4-1 0 .4-.2L.2.8-2.4 1.6-2.6 4.8-5.6 5.4-6.4 7.6-8.4 7.4Z",
  marks: "M-6.2-4.8-4.4-5M-2-4.8-.2-4.4M2.4-4.8 4-5.4",
  crease: "M-9.9 1 2.6-7.9",
});
const drop = cutting(
  "spray",
  12,
  "M0-8.4C2.6-4.2 5.6-1 5.6 2.6 5.6 5.8 3 8.2 0 8.2S-5.6 5.8-5.6 2.6C-5.6-1-2.6-4.2 0-8.4Z",
);
const coin: ParticleSprite = (() => {
  const { lit, shade } = star({ r: 5.6, points: 8, inner: 0.46 });
  const side = (tone: string) => (
    <Paper viewBox="-12 -12 24 24">
      <Cast step={2}>
        <Sheet tone={tone} d={disc(0, 0, 9.6)} />
        <Sheet
          tone={`${tone}-rim`}
          edge={0}
          d={cut(disc(0, 0, 8.2), disc(0, 0, 7.2))}
        />
        <Fold tone={`${tone}-rim`} edge={0} lit={lit} shade={shade} />
      </Cast>
    </Paper>
  );
  return { front: side("coin"), back: side("coin-back") };
})();

const Scraps = createParticles({
  // Searched for: at the default intensity no scrap is half transparent, and at rest none
  // lies on the lantern, the ship or the palm. A new count needs a new search.
  seed: "sea-chart-2067",
  motion: "fall",
  // The wind comes from the right, as in her sails.
  lean: -0.3,
  sway: 24,
  gust: 104,
  far: {
    count: 20,
    size: [3, 6],
    opacity: 0.7,
    seconds: [48, 70],
    sprites: [<SoftDot key="spray" color="var(--pirate-far)" />],
  },
  middle: {
    count: 18,
    size: [17, 25],
    opacity: 1,
    seconds: [36, 54],
    sprites: [course, drop, coast, drop, corner, course, coin, coast, drop],
    zone: "margins",
    turn: { kind: "flutter", seconds: 7.4 },
    tilt: 40,
  },
  near: {
    count: 6,
    size: [33, 42],
    opacity: 1,
    seconds: [26, 36],
    sprites: [coast, course, corner],
    zone: "margins",
    turn: { kind: "flutter", seconds: 9.2 },
    tilt: 40,
  },
});

export const Deck = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="pirate-paper">
    {placement === "shell" && <Corner />}
    <Rigging low={placement === "shell"} />
    <Lone low={placement === "shell"} />
    {placement === "chat" && <LowLight />}
    <Sea />
    <Scraps />
  </span>
);
