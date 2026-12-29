// How the meadow answers the wind of the kit: what stands bends around its foot, and a
// chain that is tied at both ends swings its belly.
import type { ReactNode } from "react";
import { Hanging, Paper } from "../../kit";

/** What stands and bends around its foot at (x, y). It is drawn in the coordinates of the
 * picture around it, and `box` is its part of that picture. The petals of this theme blow
 * to the right, and so do the tops of what grows here. */
export const Bending = ({
  x,
  y,
  swing,
  sway,
  box: [left, top, right, bottom],
  children,
}: {
  x: number;
  y: number;
  /** Degrees it leans to the right in the strongest gust. */
  swing: number;
  /** Degrees it sways to each side all the time. */
  sway: number;
  box: readonly [left: number, top: number, right: number, bottom: number];
  children: ReactNode;
}) => (
  <Hanging x={x} y={y} thread={0} tone="stem" swing={-swing} sway={-sway}>
    <Paper viewBox={`${left - x} ${top - y} ${right - left} ${bottom - top}`}>
      <g transform={`translate(${-x} ${-y})`}>{children}</g>
    </Paper>
  </Hanging>
);

/** A chain from one hold to another on the line y = 0, for a slot. It cannot turn around
 * one point, or its ends would leave their holds. So it turns in a box that is pressed
 * flat, and its drawing is stretched back: the turn becomes a slant, the holds rest and
 * what is lowest goes furthest. `x` is the middle between the holds. */
export const Tied = ({
  x,
  swing,
  sway,
  children,
}: {
  x: number;
  swing: number;
  sway: number;
  /** A Paper whose 0 0 is the middle between the holds. */
  children: ReactNode;
}) => (
  <span className="solstice-tied" style={{ left: x }}>
    <Hanging x={0} thread={0} tone="stem" swing={swing} sway={sway}>
      <span className="solstice-untied">{children}</span>
    </Hanging>
  </span>
);
