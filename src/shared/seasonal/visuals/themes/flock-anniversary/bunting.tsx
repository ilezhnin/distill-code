// A string with paper pennants, the way of cutting of this occasion.
import { Fold, Line, type Point, polygon, rope } from "../../kit";

/** The five colours of the feast, in the order they hang. */
const FEAST = ["gold", "sky", "lead", "linen", "violet"] as const;

interface BuntingProps {
  readonly from: Point;
  readonly to: Point;
  readonly sag: number;
  readonly count: number;
  /** Width and height of one pennant. */
  readonly size: readonly [number, number];
  readonly tones?: readonly string[];
  /** The colour it starts with. */
  readonly first?: number;
  /** The shares of the string that hang without pennants at its two ends. */
  readonly bare?: readonly [number, number];
  readonly width?: number;
}

export function Bunting({
  from,
  to,
  sag,
  count,
  size: [wide, high],
  tones = FEAST,
  first = 0,
  bare = [0.08, 0.08],
  width = 0.8,
}: BuntingProps) {
  const line = rope(from, to, sag);
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  return (
    <>
      <Line tone="thread" width={width} d={line.d} />
      {Array.from({ length: count }, (_, index) => {
        const share =
          bare[0] + ((1 - bare[0] - bare[1]) * (index + 0.5)) / count;
        const [left, right] = [-1, 1].map((side) =>
          line.at(share + (side * wide) / 2 / length),
        );
        const middle = line.at(share);
        const tip: Point = [middle.x, middle.y + high];
        const top: Point = [middle.x, middle.y];
        return (
          <Fold
            key={share}
            tone={tones[(first + index) % tones.length]}
            lit={polygon([[left.x, left.y], top, tip])}
            shade={polygon([top, [right.x, right.y], tip])}
          />
        );
      })}
    </>
  );
}
