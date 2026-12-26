// The light that everybody remembers of such a night: fireflies, in the air and low over
// the meadow.
import type { CSSProperties } from "react";
import { GlowDot, Pivot } from "../../kit";

/** All endless loops of the app end on the same beats of 8 s. */
const beats = (count: number) => `${count * 8}s`;
/** One light that glows up, holds and goes out in its own time: no two of the 22 have
 * both loop and start in common. About half of them are lit at any moment. */
const spark = (order: number) => ({
  "--time": beats(9 + (order % 4)),
  "--late": beats(-1 - ((order * 5) % 9)),
});
const dot = (
  <GlowDot core="var(--solstice-spark)" halo="var(--solstice-spark-halo)" />
);

export const Firefly = ({ order }: { order: number }) => (
  <span className="solstice-firefly" style={spark(order) as CSSProperties}>
    {dot}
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
  places.map(([x, y, size], index) => {
    const order = from + index;
    return (
      <Pivot key={`${x}/${y}`} x={x} y={y}>
        <span
          className="solstice-firefly solstice-riser"
          data-way={order % 2 ? "back" : undefined}
          style={
            {
              ...spark(16 + order),
              "--size": size,
              "--way-time": beats(6 + (order % 3)),
              "--way-late": beats(-1 - order),
            } as CSSProperties
          }
        >
          {dot}
        </span>
      </Pivot>
    );
  });
