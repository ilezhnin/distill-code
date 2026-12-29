// A cloud cut from one sheet that was folded like an accordion. The threads of its
// rain hang from the tips of the folds.
import { useId } from "react";
import { disc, Line, type Point, polygon, Sheet } from "../../kit";

export interface AccordionProps {
  /** The sheet. The shade in its folds is `<tone>-fold`. */
  readonly tone: string;
  readonly puffs: readonly (readonly [x: number, y: number, r: number])[];
  /** The left end of the foot, the width of one fold and how many there are. */
  readonly from: number;
  readonly pitch: number;
  readonly count: number;
  /** The height of the foot, and how far the tips of the folds go below it. */
  readonly base: number;
  readonly deep?: number;
}

/** The tip of a fold, where a thread may hang. */
export const tip = (
  { from, pitch, base, deep = 0 }: AccordionProps,
  fold: number,
): Point => [from + pitch * (fold + 0.5), base + deep];

/** One sheet in upright folds: puffs above, and a foot that goes up and down with them. */
export function Accordion(props: AccordionProps) {
  const { tone, puffs, from, pitch, count, base, deep = 0 } = props;
  const id = useId();
  const top = Math.min(...puffs.map(([, y, r]) => y - r)) - 1;
  const last = from + pitch * count;
  const foot: Point[] = [[last, base - 12]];
  for (let fold = count; fold >= 0; fold -= 1) {
    foot.push([from + pitch * fold, base]);
    if (fold > 0) foot.push(tip(props, fold - 1));
  }
  const outline =
    puffs.map(([x, y, r]) => disc(x, y, r)).join("") +
    polygon([[from, base - 12], ...foot]);
  // Two more on each side, for the puffs that reach over the foot.
  const folds = Array.from(
    { length: count + 4 },
    (_, index) => from + pitch * (index - 2),
  );
  const low = base + deep + 1;
  return (
    <>
      <Sheet tone={tone} d={outline} />
      <clipPath id={id}>
        <path d={outline} />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        <Sheet
          tone={`${tone}-fold`}
          edge={0}
          d={folds
            .map((x) =>
              polygon([
                [x + pitch / 2, top],
                [x + pitch, top],
                [x + pitch, low],
                [x + pitch / 2, low],
              ]),
            )
            .join("")}
        />
        <Line
          tone="ridge"
          width={pitch * 0.045}
          d={folds.map((x) => `M${x + pitch / 2} ${top}V${low}`).join("")}
        />
      </g>
    </>
  );
}
