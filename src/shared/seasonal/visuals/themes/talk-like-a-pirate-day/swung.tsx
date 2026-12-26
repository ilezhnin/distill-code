import type { CSSProperties, ReactNode } from "react";
import { Hanging } from "../../kit";

interface SwungProps {
  /** The fastening, in px of the box or the MarginPiece around it. */
  readonly x: number;
  readonly y: number;
  /** Degrees it sways to each side all the time. */
  readonly sway: number;
  /** Degrees it leans to the left in the strongest gust: the wind that fills the sails. */
  readonly gust: number;
  /** Degrees of its lean in a still picture, which catches it in the middle of a swing. */
  readonly caught: number;
  /** Papers and lights whose 0 0 is the fastening. */
  readonly children: ReactNode;
}

/** What hangs on the ship. Two parts with the same fastening swing as one. */
export const Swung = ({ x, y, sway, gust, caught, children }: SwungProps) => (
  <span
    className="pirate-swung"
    style={{ "--pirate-caught": `${caught}deg` } as CSSProperties}
  >
    <Hanging x={x} y={y} thread={0} tone="rope" swing={-gust} sway={sway}>
      {children}
    </Hanging>
  </span>
);
