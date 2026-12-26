// A string with paper pennants, the way of cutting of this occasion.
import {
  Cast,
  Fold,
  Hanging,
  Line,
  Paper,
  type Point,
  polygon,
  rope,
} from "../../kit";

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

/** The pennants from left to right: the corners of each and its colour. */
function pennantsOf({
  from,
  to,
  sag,
  count,
  size: [wide, high],
  tones = FEAST,
  first = 0,
  bare = [0.08, 0.08],
}: BuntingProps) {
  const line = rope(from, to, sag);
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const place = (share: number): Point => {
    const { x, y } = line.at(share);
    return [x, y];
  };
  return Array.from({ length: count }, (_, index) => {
    const share = bare[0] + ((1 - bare[0] - bare[1]) * (index + 0.5)) / count;
    const top = place(share);
    return {
      tone: tones[(first + index) % tones.length],
      left: place(share - wide / 2 / length),
      top,
      right: place(share + wide / 2 / length),
      tip: [top[0], top[1] + high] as Point,
    };
  });
}
type Pennant = ReturnType<typeof pennantsOf>[number];

/** One pennant, drawn around the point where it is held. */
const Cloth = ({
  of: { tone, left, top, right, tip },
  around: [x, y] = [0, 0],
}: {
  of: Pennant;
  around?: Point;
}) => {
  const p = ([px, py]: Point): Point => [px - x, py - y];
  return (
    <Fold
      tone={tone}
      lit={polygon([p(left), p(top), p(tip)])}
      shade={polygon([p(top), p(right), p(tip)])}
    />
  );
};

/** The string alone, for a garland whose pennants hang loose. */
export const Twine = ({ from, to, sag, width = 0.8 }: BuntingProps) => (
  <Line tone="thread" width={width} d={rope(from, to, sag).d} />
);

/** Drawn as one piece, for what moves or lies as a whole. */
export const Bunting = (bunting: BuntingProps) => (
  <>
    <Twine {...bunting} />
    {pennantsOf(bunting).map((pennant) => (
      <Cloth key={pennant.top[0]} of={pennant} />
    ))}
  </>
);

interface LooseProps {
  readonly of: BuntingProps;
  /** How many side by side swing as one, from left to right. Without it each of them
   * swings for itself. */
  readonly groups?: readonly (1 | 2)[];
  /** Of one alone. Two together reach farther from their hook and need less. */
  readonly swing: number;
  readonly sway: number;
  /** How far above the string they turn. The kit takes the pace of each from its place,
   * and neighbours need one of their own. */
  readonly up?: number;
}

/** The edge of a drawing on whole pixels of a display at 150 %, as in a still one. */
const whole = (value: number) => 2 * Math.floor(value / 2);

/** The pennants of a `Twine`, which stays where it is tied. */
export function Loose({ of, groups, swing, sway, up = 0 }: LooseProps) {
  const pennants = pennantsOf(of);
  let next = 0;
  return (groups ?? pennants.map(() => 1)).map((many) => {
    const group = pennants.slice(next, next + many);
    next += many;
    const [x, held] = [0, 1].map((axis) =>
      Math.round(
        group.reduce((sum, { top }) => sum + top[axis], 0) / group.length,
      ),
    );
    const y = held - up;
    const left = whole(group[0].left[0] - 3);
    const top = whole(held - 5);
    const box = [left - x, top - y, many * 10 + 8, of.size[1] + 10];
    const share = many === 1 ? 1 : 0.8;
    return (
      <Hanging
        key={x}
        x={x}
        y={y}
        thread={0}
        swing={swing * share}
        sway={sway * share}
      >
        <Paper viewBox={box.join(" ")}>
          <Cast step={1}>
            {group.map((pennant) => (
              <Cloth key={pennant.top[0]} of={pennant} around={[x, y]} />
            ))}
          </Cast>
        </Paper>
      </Hanging>
    );
  });
}
