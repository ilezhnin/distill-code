// Light that the paper of the kit does not have: a sheet that glows from behind, and
// the bloom of a small flame, both as a part of a drawing.
import { useId } from "react";
import type { Point } from "../../kit";

/** Paper with a light behind it. It runs from `lit` at its foot over `edge` to
 * `shade` at its tip, three colours of one tone. */
export function Lit({
  tone,
  d,
  foot,
  tip,
}: {
  readonly tone: string;
  readonly d: string;
  readonly foot: Point;
  readonly tip: Point;
}) {
  const id = useId();
  const colour = (part: string) => `var(--tone-${tone}-${part}, #f0f)`;
  const paint = `url(#${id})`;
  return (
    <>
      <linearGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        x1={foot[0]}
        y1={foot[1]}
        x2={tip[0]}
        y2={tip[1]}
      >
        <stop offset="0.04" stopColor={colour("lit")} />
        <stop offset="0.46" stopColor={colour("edge")} />
        <stop offset="1" stopColor={colour("shade")} />
      </linearGradient>
      {/* The hairline closes the seam to the next facet. */}
      <path d={d} fill={paint} stroke={paint} strokeWidth="0.3" />
    </>
  );
}

/** How a light fades, as shares of its radius and of its strength. */
const FALL = [
  [0, 1],
  [0.12, 0.88],
  [0.26, 0.6],
  [0.42, 0.33],
  [0.6, 0.13],
  [0.8, 0.03],
  [1, 0],
] as const;

/** A soft light around each of the places `[x, y]`, with no edge that shows. */
export function Bloom({
  color,
  strength,
  r,
  at,
}: {
  readonly color: string;
  readonly strength: number;
  /** One radius, or a wide and a high one for a pool of light on the ground. */
  readonly r: number | Point;
  readonly at: readonly Point[];
}) {
  const id = useId();
  const [rx, ry] = typeof r === "number" ? [r, r] : r;
  return (
    <>
      <radialGradient id={id}>
        {FALL.map(([offset, share]) => (
          <stop
            key={offset}
            offset={offset}
            stopColor={color}
            stopOpacity={share * strength}
          />
        ))}
      </radialGradient>
      {at.map(([x, y]) => (
        <ellipse
          key={`${x}/${y}`}
          cx={x}
          cy={y}
          rx={rx}
          ry={ry}
          fill={`url(#${id})`}
        />
      ))}
    </>
  );
}
