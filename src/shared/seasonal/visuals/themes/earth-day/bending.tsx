import type { ReactNode } from "react";
import { Hanging, Paper } from "../../kit";

/** What stands and bends in the wind around its foot at (x, y). Its drawing counts from
 * there, and what lies in front hides the foot. The seeds of this theme blow to the
 * left, and so do the tops of what grows here. */
export const Bending = ({
  x,
  y = 0,
  swing,
  sway,
  box,
  children,
}: {
  x: number;
  y?: number;
  /** Degrees it leans to the left in the strongest gust. */
  swing: number;
  /** Degrees it sways to each side all the time. */
  sway: number;
  /** The viewBox of its Paper. */
  box: string;
  children: ReactNode;
}) => (
  <Hanging x={x} y={y} thread={0} tone="stem" swing={swing} sway={sway}>
    <Paper viewBox={box}>{children}</Paper>
  </Hanging>
);
