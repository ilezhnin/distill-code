import type { CSSProperties, ReactNode } from "react";

interface SwungProps {
  /** The fastening, in px of the box or the MarginPiece around it. */
  readonly x: number;
  readonly y: number;
  /** Degrees it leans to each side in the highest swell. */
  readonly lean: number;
  /** Seconds it follows the ship. What is long, loose or light follows later. */
  readonly late?: number;
  /** Papers and lights whose 0 0 is the fastening, and loose parts as Swungs. */
  readonly children: ReactNode;
}

/** What hangs on the ship. One roll moves all of it, everything at its own time. */
export const Swung = ({ x, y, lean, late = 0, children }: SwungProps) => (
  <span
    className="pirate-swung"
    style={
      {
        "--x": x,
        "--y": y,
        "--pirate-lean": `${lean}deg`,
        "--late": `${late}s`,
      } as CSSProperties
    }
  >
    {children}
  </span>
);
