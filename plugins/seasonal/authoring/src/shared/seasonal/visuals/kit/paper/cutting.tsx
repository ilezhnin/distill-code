import type { ParticleSprite } from "../field";
import { Cast, Fold, Paper, Sheet } from "./material";
import type { Folded } from "./scissors";

/**
 * A falling cutting for createParticles: its lit face in `tone` and its back in
 * `<tone>-back`, a darker one, which shows while it turns over. Draw the shape
 * around 0 0, no wider than `r` to each side.
 */
export function cutting(
  tone: string,
  r: number,
  shape: string | Folded,
): ParticleSprite {
  const face = (stock: string) => (
    <Paper viewBox={`${-r} ${-r} ${r * 2} ${r * 2}`}>
      <Cast step={2}>
        {typeof shape === "string" ? (
          <Sheet tone={stock} d={shape} />
        ) : (
          <Fold tone={stock} {...shape} />
        )}
      </Cast>
    </Paper>
  );
  return { front: face(tone), back: face(`${tone}-back`) };
}
