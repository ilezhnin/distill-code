// What the evening wind moves on this land, and the light of who still lives there.
import type { ReactNode } from "react";
import { Firelight, Hanging, Paper } from "../../kit";

export interface StandingProps {
  /** Its foot. The ground in front hides it. */
  readonly x: number;
  readonly y?: number;
  /** Degrees it bends to each side all the time, and in the strongest gust. */
  readonly sway: number;
  readonly swing?: number;
  /** The viewBox of its Paper, which counts from the foot. */
  readonly box: string;
  readonly grain?: boolean;
  /** Another one beside it that follows its nod. Its place counts from this foot. */
  readonly late?: ReactNode;
  readonly children: ReactNode;
}

/** What stands in the wind and bends around its foot. The leaves of this theme blow to
 * the right, and so do the tops. */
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

/** The lit panes of a house, over the dark ones. */
export const Lit = ({
  room,
  box,
  children,
}: {
  /** Any word. No two houses flicker alike. */
  room: string;
  /** The viewBox around the panes. */
  box: string;
  children: ReactNode;
}) => (
  <Firelight room={room}>
    <Paper viewBox={box}>{children}</Paper>
  </Firelight>
);
