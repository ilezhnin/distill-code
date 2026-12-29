// The shoots of a plum tree that nod in the wind. Each turns around the place where it
// leaves the old wood, which lies over it and hides the joint.
import { bough, Cast, Hanging, Paper, type Point, Sheet } from "../../kit";
import { Blossoms, Buds } from "./pieces";
import { grow, type Limb } from "./shapes";

/** `[limb, share of its length, radius, turn, deep]` */
export type BloomAt = readonly [
  limb: number,
  share: number,
  r: number,
  turn: number,
  deep: number,
];
/** `[limb, share of its length, radius]` */
export type BudAt = readonly [limb: number, share: number, r: number];

/** The underside of the limbs looks away from the room. It gets thinner with them. */
const undersides = (limbs: readonly Limb[]) =>
  limbs
    .map(
      ({ line, thick, thin }) =>
        bough({
          line: line.map(([x, y], index): Point => {
            const here =
              thick + (thin - thick) * (index / (line.length - 1)) ** 0.8;
            return [x + here * 0.08, y + here * 0.22];
          }),
          thick: thick * 0.46,
          thin: thin * 0.3,
        }).d,
    )
    .join("");

/** What of a tree moves as one: its wood, and what grows on it. */
interface Growth {
  readonly root: Point;
  readonly wood: string;
  readonly under: string;
  readonly blossoms: readonly (readonly [
    x: number,
    y: number,
    r: number,
    turn: number,
    deep: number,
  ])[];
  readonly buds: readonly (readonly [x: number, y: number, r: number])[];
  /** Room for the drawing around its root. */
  readonly box: string;
}

/** A tree whose `shoots`, each a list of its limbs with the lowest first, come loose
 * from the wood that stands still. */
export function plant(
  limbs: readonly Limb[],
  blossoms: readonly BloomAt[],
  buds: readonly BudAt[],
  shoots: readonly (readonly number[])[],
): { readonly still: Growth; readonly loose: readonly Growth[] } {
  const { places } = grow(limbs);
  const growth = (own: readonly number[]): Growth => {
    const part = own.map((index) => limbs[index]);
    const root = part[0].line[0];
    const points = part.flatMap(({ line }) => line);
    const [xs, ys] = [0, 1].map((axis) =>
      points.map((point) => point[axis] - root[axis]),
    );
    // For the blossoms, and for the shadow, which would else end in a line.
    const room = 30;
    const [left, top] = [Math.min(...xs) - room, Math.min(...ys) - room];
    return {
      root,
      wood: grow(part).wood,
      under: undersides(part),
      blossoms: places(blossoms.filter(([limb]) => own.includes(limb))),
      buds: places(buds.filter(([limb]) => own.includes(limb))),
      box: `${left} ${top} ${Math.max(...xs) + room - left} ${Math.max(...ys) + room - top}`,
    };
  };
  const moving = shoots.flat();
  return {
    still: growth(
      limbs.map((_, limb) => limb).filter((limb) => !moving.includes(limb)),
    ),
    loose: shoots.map(growth),
  };
}

interface TwigProps {
  readonly of: Growth;
  /** How far the drawing is moved in the box around it. */
  readonly from?: Point;
  /** As for a Hanging, but below 0 for a shoot that stands. */
  readonly swing: number;
  readonly sway: number;
  /** Shows the shaded side of its wood. */
  readonly shaded?: boolean;
}

export function Twig({
  of: { root, wood, under, blossoms, buds, box },
  from = [0, 0],
  swing,
  sway,
  shaded = false,
}: TwigProps) {
  return (
    <Hanging
      x={from[0] + root[0]}
      y={from[1] + root[1]}
      thread={0}
      swing={swing}
      sway={sway}
    >
      <Paper grain viewBox={box}>
        <g transform={`translate(${-root[0]} ${-root[1]})`}>
          <Cast step={shaded ? 3 : 2} glow={shaded ? [0, 1] : undefined}>
            <Sheet tone="bark" d={wood} />
            {shaded && <Sheet tone="bark-under" edge={0} d={under} />}
          </Cast>
          <Buds at={buds} />
          <Blossoms at={blossoms} />
        </g>
      </Paper>
    </Hanging>
  );
}
