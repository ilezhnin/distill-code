// Sun and rain at the same time: the bow and the pot in the lower left corner, the
// cloud in the upper right one, rain far behind and clover leaves in the wind.
import { createParticles, cutting, Paper, polygon, Sheet } from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { Corner } from "./corner";
import { clover, SLANT } from "./cuts";
import { Field } from "./field";
import { Shower } from "./shower";

/** Drops that fall together, each the thin cut it leaves in the air: `[x, y, length]`. */
const streaks = (...drops: readonly (readonly [number, number, number])[]) => (
  <Paper viewBox="-10 -10 20 20">
    <Sheet
      tone="rain"
      edge={0}
      d={drops
        .map(([x, y, length]) => {
          const [half, off] = [length * 0.028, (length * SLANT) / 2];
          return polygon(
            [
              [x - off - half * 0.3, y - length / 2],
              [x - off + half * 0.3, y - length / 2],
              [x + off + half, y + length / 2],
              [x + off - half, y + length / 2],
            ],
            half * 0.5,
          );
        })
        .join("")}
    />
  </Paper>
);

const Rain = createParticles({
  seed: "patrick-rain",
  motion: "fall",
  lean: SLANT,
  sway: 0,
  gust: 24,
  far: {
    count: 19,
    size: [70, 112],
    opacity: 0.7,
    seconds: [8, 12],
    sprites: [
      streaks([-5.4, -3.4, 7.6], [3.2, 4, 9]),
      streaks([-6.6, 4.2, 6], [-1.2, -4.2, 8.6], [5.6, 0.6, 6.6]),
      streaks([4.6, -4.8, 6.8], [-3.4, 2.8, 9]),
      streaks([0.4, 0.4, 8.8]),
      streaks([-6.2, -5.2, 5.6], [1, 0.6, 8.8], [7, 5.4, 6.2]),
      streaks([-7, 0, 6.4], [-2.6, 4.4, 8.4]),
      streaks([6.4, -5.6, 5.8], [2.2, 3.4, 9.2], [-5.2, -1.6, 6.8]),
      streaks([-3.8, -4.6, 6.6], [5.8, 1.8, 8.4]),
    ],
    upright: true,
  },
});

/** A leaf as it lies in the light with every turn: eleven of three hearts, emerald and
 * moss, and, for whoever looks closely, one of four. */
const leaves = [8, 64, 131, 200, 287, 340, 25, 96, 163, 238, 311].map(
  (turn, order) =>
    cutting(
      order % 3 === 1 ? "clover-moss" : "clover",
      11,
      clover({ r: 9.6, turn }),
    ),
);
const lucky = cutting("clover", 11, clover({ r: 9.8, turn: 45, hearts: 4 }));

/** The wind that carries all leaves. */
const WIND = { motion: "fall", lean: SLANT, sway: 26, gust: 96 } as const;

/** They fall behind the cloud, the bow and the wall: a leaf that fades in front of
 * solid paper would look like a ghost. */
const Leaves = createParticles({
  ...WIND,
  seed: "patrick-meadow",
  middle: {
    count: 20,
    size: [13, 21],
    opacity: 1,
    seconds: [32, 48],
    sprites: [...leaves.slice(0, 7), lucky, ...leaves.slice(7)],
    zone: "margins",
    turn: { kind: "flutter", seconds: 6 },
    tilt: 28,
  },
  near: {
    count: 6,
    size: [27, 36],
    opacity: 1,
    seconds: [24, 33],
    sprites: leaves.slice(3, 6),
    zone: "margins",
    turn: { kind: "flutter", seconds: 8 },
    tilt: 28,
  },
});

/** In a narrow chat there are no margins, and these are all the leaves there are. */
const Quiet = createParticles({
  ...WIND,
  seed: "patrick-quiet",
  far: {
    count: 7,
    size: [19, 28],
    opacity: 1,
    seconds: [38, 54],
    sprites: [20, 77, 150, 212, 300].map((turn) =>
      cutting("clover-far", 11, clover({ r: 9.6, turn })),
    ),
    zone: "column",
    turn: { kind: "flutter", seconds: 7 },
    tilt: 28,
  },
});

export const WetField = ({ placement }: SeasonalAtmosphereProps) => (
  <span className="patrick-paper patrick-stage">
    <Rain />
    <Quiet />
    <Leaves />
    {placement === "shell" && <Corner />}
    <Shower />
    <Field free={placement === "shell"} />
  </span>
);
