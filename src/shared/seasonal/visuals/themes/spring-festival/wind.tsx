// What the morning breeze moves on the fairground.
import type { ReactNode } from "react";
import { Hanging, Paper } from "../../kit";

/** The nearest whole place where a Paper of its own is as sharp as the picture it was
 * cut from: an even one, at every scale of the screen. */
export const even = (value: number) => Math.round(value / 2) * 2;

export interface StandingProps {
  /** Its foot. The grass in front hides it. */
  readonly x: number;
  readonly y?: number;
  /** Degrees it bends to each side all the time, and in the strongest gust. */
  readonly sway: number;
  readonly swing?: number;
  /** The viewBox of its Paper, which counts from the foot. */
  readonly box: string;
  readonly grain?: boolean;
  /** Another one on it that follows its nod. Its place counts from this foot. */
  readonly late?: ReactNode;
  readonly children: ReactNode;
}

/** What stands in the wind and bends around its foot. The seeds and petals of this
 * theme blow to the right, and so do the tops. */
export const Standing = ({
  x,
  y = 0,
  sway,
  swing = sway * 1.4,
  box,
  grain,
  late,
  children,
}: StandingProps) => (
  <Hanging x={x} y={y} thread={0} swing={-swing} sway={sway}>
    <Paper grain={grain} viewBox={box}>
      {children}
    </Paper>
    {late}
  </Hanging>
);
