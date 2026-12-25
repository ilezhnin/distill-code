// What moves in the picture by itself: a drawing that hovers in the air or drifts on the
// water. Its place is a point of the set piece around it.
import type { CSSProperties, ReactNode } from "react";
import { Paper } from "../../kit";

interface MovingProps {
  /** Where the 0 0 of the drawing lies, in px of the piece. */
  readonly x: number;
  readonly y: number;
  /** As in SVG, close around the drawing: the box is what moves. */
  readonly box: readonly [
    left: number,
    top: number,
    width: number,
    height: number,
  ];
  /** `river` stands still: it is for a drawing that is wider than its piece. */
  readonly kind: "hover" | "drift" | "swarm" | "shimmer" | "river";
  /** One loop. No two things share it, so they never move together. */
  readonly seconds?: number;
  readonly grain?: boolean;
  readonly children: ReactNode;
}

export function Moving({
  x,
  y,
  box,
  kind,
  seconds = 1,
  grain,
  children,
}: MovingProps) {
  return (
    <span
      className="lantern-moving"
      data-kind={kind}
      style={
        {
          "--x": x + box[0],
          "--y": y + box[1],
          "--time": `${seconds}s`,
          // Somewhere in the loop, another place for each.
          "--late": `${-((x * 0.37 + y * 0.61) % seconds).toFixed(2)}s`,
        } as CSSProperties
      }
    >
      <Paper viewBox={box.join(" ")} grain={grain}>
        {children}
      </Paper>
    </span>
  );
}
