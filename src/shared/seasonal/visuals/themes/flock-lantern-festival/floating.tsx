// A paper lantern that floats: four sheets of paper on a wooden raft, seen from a
// little above, and its light on the water, broken by the ripples.
import {
  disc,
  flame,
  type Point,
  polygon,
  Sheet,
  seededRandom,
} from "../../kit";
import { ripple } from "./ripples";

export interface Floating {
  /** The middle of the raft on the water, and the width of the paper. */
  readonly x: number;
  readonly y: number;
  readonly size: number;
  /** Not lit yet. */
  readonly dark?: boolean;
}

// The near corner stands a little to the right, so the left side is the wide one.
const [left, near, right, back] = [-0.5, 0.12, 0.5, -0.12];
const corners =
  ({ x, y, size }: Floating) =>
  (dx: number, dy: number): Point => [x + dx * size, y + dy * size];

/** Where its flame stands on the raft, and how high it burns. */
export const wick = ({ x, y, size }: Floating) => ({
  x: x - 0.14 * size,
  y: y - 0.14 * size,
  height: size * 0.46,
});

/** Its four sheets of paper without the raft. `open` leaves the flame out. */
export function LanternPaper({
  x,
  y,
  size,
  dark,
  open,
}: Floating & { readonly open?: boolean }) {
  const p = corners({ x, y, size });
  const fire = wick({ x, y, size });
  const stock = (name: string) => (dark ? `${name}-dark` : name);
  const lamp = [x + 0.02 * size, y - 0.12 * size, size * 1.12] as const;
  return (
    <>
      <Sheet
        tone={stock("inside")}
        edge={0}
        lamp={lamp}
        d={polygon([
          p(left, -1.02),
          p(back, -1.14),
          p(right, -1.05),
          p(near, -0.93),
        ])}
      />
      <Sheet
        tone={stock("box")}
        edge={size < 14 ? 0 : 0.5}
        lamp={lamp}
        d={polygon([
          p(left, -1.02),
          p(near, -0.93),
          p(near, 0.03),
          p(left + 0.03, -0.08),
        ])}
      />
      <Sheet
        tone={stock("side")}
        edge={0}
        lamp={lamp}
        d={polygon([
          p(near, -0.93),
          p(right, -1.05),
          p(right - 0.03, -0.1),
          p(near, 0.03),
        ])}
      />
      {size >= 12 && !dark && !open && (
        <Sheet
          tone="core"
          edge={0}
          lamp={[lamp[0], lamp[1], size * 0.44]}
          d={flame({ x: fire.x, base: fire.y, height: fire.height })}
        />
      )}
    </>
  );
}

/** What dims the paper for a light over it that wavers. */
const Dim = (one: Floating) => {
  const p = corners(one);
  return (
    <Sheet
      tone="unlit"
      edge={0}
      d={polygon([
        p(left, -1.02),
        p(back, -1.14),
        p(right, -1.05),
        p(right - 0.03, -0.1),
        p(near, 0.03),
        p(left + 0.03, -0.08),
      ])}
    />
  );
};

/** From 9 px. What is smaller is only a light, see `spark`. With `dim` its LanternPaper
 * has to lie over it once more, in a Firelight. */
export function FloatingLantern({
  dim,
  ...one
}: Floating & { readonly dim?: boolean }) {
  const p = corners(one);
  return (
    <>
      <Sheet
        tone="raft"
        edge={one.size < 14 ? 0 : 0.5}
        d={polygon(
          [
            p(left - 0.12, -0.1),
            p(back, -0.22),
            p(right + 0.12, -0.12),
            p(right + 0.12, 0.02),
            p(near, 0.2),
            p(left - 0.12, 0.05),
          ],
          one.size * 0.03,
        )}
      />
      <LanternPaper {...one} />
      {dim && <Dim {...one} />}
    </>
  );
}

/** The path of its light: `count` lenses that get narrower and further apart. */
export function broken({ x, y, size }: Floating, count = 5): string {
  const random = seededRandom(`${x}/${y}/${size}`);
  let d = "";
  let down = size * 0.3;
  for (let index = 0; index < count; index += 1) {
    const share = index / count;
    const half = size * (0.62 - 0.44 * share) * (0.86 + random() * 0.28);
    const thick = Math.max(0.55, size * (0.085 - 0.045 * share));
    d += ripple(
      x + (random() - 0.5) * size * (0.1 + 0.3 * share),
      y + down,
      half,
      thick,
    );
    down += size * (0.17 + 0.07 * share);
  }
  return d;
}

/** A light far away and its streak below. */
export const spark = (x: number, y: number, r: number) =>
  disc(x, y - r, r, r * 1.15);
