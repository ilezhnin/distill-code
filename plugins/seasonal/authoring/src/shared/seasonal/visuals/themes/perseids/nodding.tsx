import type { ReactNode } from "react";
import { Hanging, Paper } from "../../kit";

/** What stands and nods in the wind around its foot at (x, y), drawn in the coordinates
 * of the picture. What lies in front hides the foot. */
export const Nodding = ({
  x,
  y,
  sway,
  swing = 3,
  box: [left, top, right, bottom],
  top: first = 0,
  grain,
  children,
}: {
  x: number;
  y: number;
  /** Degrees it sways to each side all the time. */
  sway: number;
  /** Degrees it leans to the right in the strongest gust. */
  swing?: number;
  /** Left, top, right and bottom of the drawing. */
  box: readonly [number, number, number, number];
  /** The first row that the picture shows, if it is not 0. */
  top?: number;
  grain?: boolean;
  children: ReactNode;
}) => (
  <Hanging x={x} y={y - first} thread={0} swing={-swing} sway={sway}>
    <Paper
      className="perseids-grove"
      grain={grain}
      viewBox={`${left - x} ${top - y} ${right - left} ${bottom - top}`}
    >
      <g transform={`translate(${-x} ${-y})`}>{children}</g>
    </Paper>
  </Hanging>
);

/** Two points without a size. A sheet that they are part of is as wide and as high as the
 * box, and so it keeps the light that it had in the drawing it was taken from. */
export const within = (
  left: number,
  top: number,
  right: number,
  bottom: number,
) => `M${left} ${top}h0M${right} ${bottom}h0`;
