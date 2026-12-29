// What flies in the picture and what is wider than its set piece. Its place is a point of
// the piece.
import type { CSSProperties, ReactNode } from "react";
import { Hanging, Paper, Pivot, type Point } from "../../kit";

interface PlacedProps {
  /** Where the 0 0 of the drawing lies, in px of the piece. */
  readonly x: number;
  readonly y: number;
  /** As in SVG, close around the drawing. */
  readonly box: readonly [
    left: number,
    top: number,
    width: number,
    height: number,
  ];
  /** What theme.css knows it by. */
  readonly kind: "swarm" | "river" | "bank";
  readonly grain?: boolean;
  readonly children: ReactNode;
}

/** A drawing that is wider than its piece. */
export const Placed = ({ x, y, box, kind, grain, children }: PlacedProps) => (
  <span
    className="lantern-placed"
    data-kind={kind}
    style={{ "--x": x + box[0], "--y": y + box[1] } as CSSProperties}
  >
    <Paper viewBox={box.join(" ")} grain={grain}>
      {children}
    </Paper>
  </span>
);

interface BlownProps {
  /** The point it leans around, far below it, so that it goes with the wind and hardly
   * turns. */
  readonly at: Point;
  /** As in Hanging: below 0 for what goes with the wind above that point. */
  readonly swing: number;
  readonly sway: number;
  /** In the coordinates of the whole piece. */
  readonly children: ReactNode;
}

/** What flies in the wind of the kit. */
export const Blown = ({ at: [x, y], swing, sway, children }: BlownProps) => (
  <Hanging x={x} y={y} thread={0} tone="cord" swing={swing} sway={sway}>
    <Pivot x={-x} y={-y}>
      {children}
    </Pivot>
  </Hanging>
);
