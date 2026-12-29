import type { CSSProperties, ReactNode } from "react";

export interface MarginPieceProps {
  readonly side: "left" | "right";
  /**
   * What the piece hangs on or stands on.
   * - `top`, `bottom`: the middle of the strip's top or bottom edge
   * - `top-corner`, `bottom-corner`: the corner away from the text
   * - `edge`: the middle of the side away from the text
   */
  readonly anchor: "top" | "bottom" | "top-corner" | "bottom-corner" | "edge";
  /** Room in px on a large window. It holds the drawing and all its motion. */
  readonly width: number;
  readonly height: number;
  /**
   * Smallest share of that size at which the drawing still reads, 0 to 1. In
   * a narrower strip the piece shrinks down to it, below it the piece is gone.
   */
  readonly least?: number;
  readonly children: ReactNode;
}

/**
 * Puts a set piece into the free strip beside the text column, in the chat and
 * on Home. Each SVG among the children fills the box, so give it a viewBox of the
 * same proportions and no size of its own. A later child lies over an earlier one.
 */
export function MarginPiece({
  side,
  anchor,
  width,
  height,
  least = 0.7,
  children,
}: MarginPieceProps) {
  return (
    <span
      aria-hidden="true"
      className="kit-surface kit-margin"
      data-side={side}
      data-anchor={anchor}
      style={
        {
          "--kit-units": width,
          "--kit-width": `${width}px`,
          "--kit-height": `${height}px`,
          "--kit-ratio": width / height,
          "--kit-least": least,
        } as CSSProperties
      }
    >
      <span className="kit-spare">
        <span className="kit-piece">{children}</span>
      </span>
    </span>
  );
}
