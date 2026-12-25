// The light that everybody remembers of such a night: fireflies, in the air and low over
// the meadow.
import type { CSSProperties } from "react";
import { GlowDot, Pivot } from "../../kit";

/** One light that glows up, holds and goes out in its own time. No two of them share a
 * period, and with these delays about half of the 22 are lit at any moment. */
export const Firefly = ({ order }: { order: number }) => (
  <span
    className="solstice-firefly"
    style={
      {
        "--time": `${86 + order}s`,
        "--late": `${order * -35}s`,
      } as CSSProperties
    }
  >
    <GlowDot core="var(--solstice-spark)" halo="var(--solstice-spark-halo)" />
  </span>
);

/** Fireflies that rise out of the grass on small loops, as `[x, y, size]` in px of the
 * piece around them. */
export const Risers = ({
  places,
  from,
}: {
  places: readonly (readonly [x: number, y: number, size: number])[];
  from: number;
}) =>
  places.map(([x, y, size], index) => (
    <Pivot key={`${x}/${y}`} x={x} y={y}>
      <span
        className="solstice-riser-way"
        data-way={(from + index) % 2 ? "back" : undefined}
        style={
          {
            "--size": size,
            "--time": `${47 + (from + index) * 4.3}s`,
            "--late": `${-(from + index) * 9.1}s`,
          } as CSSProperties
        }
      >
        <Firefly order={16 + from + index} />
      </span>
    </Pivot>
  ));
