// The stage behind the app: the great lantern hovers in the upper right, the river with its
// bridge answers in the lower left. Small lanterns rise between them. Only sparks come from
// beyond the hills: a lantern of paper there would be as tall as the mountain.
import { createParticles, disc, GlowDot, Paper, Sheet } from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner } from "./corner";
import { SkyLanterns, SkyLight } from "./sky";
import { smallLantern } from "./skyLantern";
import { Water } from "./water";

const tiny = smallLantern({ y: 8.6, height: 19 });
/** Lit from below: honey at the mouth, deeper towards the crown. */
const Rising = ({ tone }: { tone: string }) => (
  <Paper viewBox="-12 -13 24 28">
    <Sheet tone="halo" edge={0} lamp={[0, 5, 11.6]} d={disc(0, 5, 11.6, 9.6)} />
    <Sheet tone={tone} lamp={[0, 7, 19]} d={tiny.lit} />
    <Sheet tone={`${tone}-far`} edge={0} lamp={[0, 7, 19]} d={tiny.shade} />
    <Sheet tone="core" edge={0} d={tiny.mouth} />
  </Paper>
);
const honey = <Rising key="honey" tone="rising" />;
const rose = <Rising key="rose" tone="rising-rose" />;
const spark = (
  <GlowDot
    key="spark"
    core="var(--lantern-spark)"
    halo="var(--lantern-spark-halo)"
  />
);

/** All of them take the `fall`, which theme.css turns upside down: they come up from below
 * the lower edge and leave through the upper one, lit all the way. A `rise` burns out. */
const air = { motion: "fall", lean: 0.1, sway: 18, gust: 46 } as const;
const Sparks = createParticles({
  ...air,
  seed: "lantern-festival-sparks",
  far: {
    count: 26,
    size: [6, 10],
    opacity: 0.8,
    seconds: [68, 95],
    sprites: [
      <GlowDot
        key="far"
        core="var(--lantern-far-spark)"
        halo="var(--lantern-spark-halo)"
      />,
    ],
  },
});
/** Paper is solid: 1 at full intensity would be 0.78 at the usual one, and then the bridge
 * shines through a lantern in front of it. */
const SOLID = 1.3;
const Lanterns = createParticles({
  ...air,
  // At the usual intensity this seed leaves four of them out and none half faded.
  seed: "lantern-festival-lanterns-19",
  middle: {
    count: 24,
    size: [16, 24],
    opacity: SOLID,
    seconds: [55, 78],
    sprites: [honey, spark, honey, rose, spark, honey],
    zone: "margins",
    turn: { kind: "rock", seconds: 8 },
    upright: true,
  },
  near: {
    count: 7,
    size: [36, 50],
    opacity: SOLID,
    seconds: [45, 58],
    sprites: [honey, rose, honey],
    zone: "margins",
    turn: { kind: "rock", seconds: 10 },
    upright: true,
  },
});

export const FestivalStage = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="lantern-paper">
    {placement === "shell" && <Corner />}
    <Sparks />
    <SkyLight />
    <Water />
    <Lanterns />
    <SkyLanterns />
  </span>
);
