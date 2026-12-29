// The small standing stones of the trim and of the scenes.
import { Cast, type Point, polygon, Sheet } from "../../kit";

/** A folded box: its face, and the narrow side that looks at the sun. That is on the
 * right when `sun` is 1. The top falls towards it by `slant`, a share of the height. */
export function Upright({
  x,
  base,
  width,
  height,
  sun,
  slant = 0,
  step = 1,
  edge,
}: {
  readonly x: number;
  readonly base: number;
  readonly width: number;
  readonly height: number;
  readonly sun: 1 | -1;
  readonly slant?: number;
  readonly step?: 1 | 2;
  readonly edge?: number;
}) {
  const p = (
    across: number,
    up: number,
    round = 0,
  ): readonly [...Point, number] => [
    x + sun * across * width,
    base - up * height,
    round,
  ];
  return (
    <Cast step={step}>
      <Sheet
        tone="slate"
        edge={edge}
        d={polygon([
          p(-0.52, 0),
          p(-0.49, 0.45, 1.4),
          p(-0.38, 1, 0.8),
          p(0.14, 0.97 - slant),
          p(0.2, 0),
        ])}
      />
      <Sheet
        tone="warm"
        edge={0}
        d={polygon([
          p(0.14, 0.97 - slant),
          p(0.34, 0.94 - slant),
          p(0.38, 0.45, 1),
          p(0.46, 0),
          p(0.2, 0),
        ])}
      />
    </Cast>
  );
}
