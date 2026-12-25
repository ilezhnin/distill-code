import type { ComponentType, ReactNode } from "react";
import { cn } from "@/shared/lib/cn";
import type { SeasonalArtProps } from "../../theme";
import { Paper } from "../paper/material";
import "./puppet.css";

export interface LedgeProps extends SeasonalArtProps {
  /** Sets the colours of the paper, see kit/paper. */
  readonly className?: string;
  /** The left wing of the occasion's composer trim, which stands in front of the
   * puppets. It keeps to the left 50 px: further right it stays under 5 px. */
  readonly front?: ComponentType<SeasonalArtProps>;
  readonly children: ReactNode;
}

/** The root of a scene: 34 px high and 360 wide, of which 240 are always in view.
 * The floor is the composer's edge, and what sinks below it is cut off. */
export function Ledge({
  className,
  front: Front,
  intensity,
  children,
}: LedgeProps) {
  return (
    <>
      <span className={cn("kit-ledge", className)}>{children}</span>
      {Front && (
        <span className="kit-ledge-wing">
          <Front intensity={intensity} />
        </span>
      )}
    </>
  );
}

export interface PartProps {
  /** The name of the part in the css that the score wrote. */
  readonly className: string;
  readonly children: ReactNode;
}

/** A piece of a puppet. It turns around its pin, and what is pinned to it comes
 * along. Children lie over each other in their order: drawings and nested parts. */
export function Part({ className, children }: PartProps) {
  return <span className={cn("kit-part", className)}>{children}</span>;
}

export interface CutProps {
  /** Px for one unit of the drawing. */
  readonly unit?: number;
  readonly children: ReactNode;
}

/** The drawing of a part. Its 0 0 is the pin, and it may reach out in all directions. */
export function Cut({ unit = 1, children }: CutProps) {
  return (
    <Paper
      className="kit-cut"
      viewBox="0 0 1 1"
      style={{ width: unit, height: unit }}
    >
      {children}
    </Paper>
  );
}
