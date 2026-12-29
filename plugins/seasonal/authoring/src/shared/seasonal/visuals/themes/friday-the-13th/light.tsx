// Light as a part of a drawing: the bloom of the bulb and the cone that it throws into
// the fog.
import { useId } from "react";
import { at, type Point } from "../../kit";

/** How a light fades, as shares of its radius and of its strength. */
const FALL = [
  [0, 1],
  [0.02, 0.98],
  [0.06, 0.94],
  [0.12, 0.88],
  [0.26, 0.6],
  [0.42, 0.33],
  [0.6, 0.13],
  [0.8, 0.03],
  [1, 0],
] as const;

/** The strength of a part of a light. Parts whose shares add up to 1 lie over each other
 * as the whole light: one stands still, and one wavers in a Firelight above it. */
const part = (alpha: number, share: number) =>
  Number((1 - (1 - alpha) ** share).toFixed(4));

/** A soft light around a place, with no edge that shows. */
export function Bloom({
  color,
  strength = 1,
  share = 1,
  x,
  y,
  r,
}: {
  readonly color: string;
  readonly strength?: number;
  /** See `part`. */
  readonly share?: number;
  readonly x: number;
  readonly y: number;
  /** One radius, or a wide and a high one for a pool of light on the ground. */
  readonly r: number | Point;
}) {
  const id = useId();
  const [rx, ry] = typeof r === "number" ? [r, r] : r;
  return (
    <>
      <radialGradient id={id}>
        {FALL.map(([offset, left]) => (
          <stop
            key={offset}
            offset={offset}
            stopColor={color}
            stopOpacity={part(left * strength, share)}
          />
        ))}
      </radialGradient>
      <ellipse cx={x} cy={y} rx={rx} ry={ry} fill={`url(#${id})`} />
    </>
  );
}

/** A small light of its own on the panel or on an edge. Three hues lie over each other:
 * a yellow alone turns to khaki there. `r` is the wide and the high radius. */
export const Halo = ({
  x,
  y,
  r: [rx, ry],
  strength = 1,
}: {
  readonly x: number;
  readonly y: number;
  readonly r: Point;
  readonly strength?: number;
}) => (
  <>
    <Bloom
      color="var(--friday-plum)"
      strength={0.65 * strength}
      x={x}
      y={y}
      r={[rx, ry]}
    />
    <Bloom
      color="var(--friday-brass)"
      strength={0.55 * strength}
      x={x}
      y={y}
      r={[rx * 0.72, ry * 0.76]}
    />
    <Bloom
      color="var(--friday-amber)"
      strength={0.5 * strength}
      x={x}
      y={y}
      r={[rx * 0.38, ry * 0.46]}
    />
  </>
);

/** A sheet of light: it leaves the mouth of the shade and is gone at the ground. */
export function Beam({
  color,
  end: low,
  from,
  to,
  share = 1,
  corners,
}: {
  readonly color: string;
  /** What it turns to at the ground. */
  readonly end: string;
  /** Alpha at the lamp and at the ground. */
  readonly from: number;
  readonly to: number;
  /** See `part`. */
  readonly share?: number;
  /** Left and right end of the mouth, then right and left on the ground. */
  readonly corners: readonly [Point, Point, Point, Point];
}) {
  const id = useId();
  const [a, b, c, d] = corners;
  const middle = (one: Point, other: Point): Point => [
    (one[0] + other[0]) / 2,
    (one[1] + other[1]) / 2,
  ];
  const [start, end] = [middle(a, b), middle(c, d)];
  return (
    <>
      <linearGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        x1={start[0]}
        y1={start[1]}
        x2={end[0]}
        y2={end[1]}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((offset) => (
          <stop
            key={offset}
            offset={offset}
            stopColor={`color-mix(in oklab, ${color}, ${low} ${offset * 100}%)`}
            stopOpacity={part(to + (from - to) * (1 - offset) ** 1.7, share)}
          />
        ))}
      </linearGradient>
      <path
        d={`M${at(...a)}L${at(...b)}L${at(...c)}L${at(...d)}Z`}
        fill={`url(#${id})`}
      />
    </>
  );
}
