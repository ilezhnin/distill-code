// What a small fire spreads around itself, inside a drawing that lives with it.
import { useId } from "react";

/** How it fades, as shares of its radius and of its strength. */
const FALL = [
  [0, 1],
  [0.12, 0.88],
  [0.26, 0.6],
  [0.42, 0.33],
  [0.6, 0.13],
  [0.8, 0.03],
  [1, 0],
] as const;

/** A soft light that has no edge: its middle, and how far it goes across and down. */
export function Warmth({
  x = 0,
  y = 0,
  size: [across, down],
  strength,
}: {
  readonly x?: number;
  readonly y?: number;
  readonly size: readonly [across: number, down: number];
  readonly strength: number;
}) {
  const id = useId();
  return (
    <>
      <radialGradient id={id}>
        {FALL.map(([offset, share]) => (
          <stop
            key={offset}
            offset={offset}
            stopColor="var(--sakura-lantern)"
            stopOpacity={(share * strength).toFixed(3)}
          />
        ))}
      </radialGradient>
      <ellipse cx={x} cy={y} rx={across} ry={down} fill={`url(#${id})`} />
    </>
  );
}
