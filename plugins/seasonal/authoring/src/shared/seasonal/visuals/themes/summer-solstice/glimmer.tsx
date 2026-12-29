// The light on the water.
import type { CSSProperties, ReactNode } from "react";
import { Paper, Pivot } from "../../kit";

/** The path that the sun lays on a lake: it gets shorter and fainter and comes back, as
 * the water moves under it. (x, y) is its middle and `box` its place, both in px of the
 * picture around it. */
export const Glimmer = ({
  x,
  y,
  box: [left, top, right, bottom],
  late,
  children,
}: {
  x: number;
  y: number;
  box: readonly [left: number, top: number, right: number, bottom: number];
  /** Beats of 8 s that it is ahead of the others. */
  late: number;
  children: ReactNode;
}) => (
  <Pivot x={x} y={y}>
    <span
      className="solstice-glimmer"
      style={{ "--late": `${late * -8}s` } as CSSProperties}
    >
      <Paper viewBox={`${left - x} ${top - y} ${right - left} ${bottom - top}`}>
        <g transform={`translate(${-x} ${-y})`}>{children}</g>
      </Paper>
    </span>
  </Pivot>
);
