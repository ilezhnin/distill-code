// One card of a set piece: a drawing that lies where its box says, moves as a whole and
// keeps its shadows.
import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/shared/lib/cn";
import { Paper } from "../../kit";

interface CardProps {
  /** Left, top, width and height in px of the piece, with room for the shadows. */
  readonly box: readonly [number, number, number, number];
  /** The class of its move. Without one it lies still. */
  readonly move?: string;
  /** The time of its move, where it differs from the others with the same class. */
  readonly timing?: Pick<CSSProperties, "animationDelay" | "animationDuration">;
  /** Threads and small things look dirty with the tooth of the paper. */
  readonly smooth?: boolean;
  readonly children: ReactNode;
}

/** The empty path is needed: the grain cuts off every shadow that lies beside the
 * shapes, unless something reaches that far. */
export function Card({ box, move, timing, smooth, children }: CardProps) {
  const [x, y, wide, high] = box;
  return (
    <span className={cn("anniversary-card", move)} style={timing}>
      <Paper grain={!smooth} viewBox={box.join(" ")}>
        {!smooth && (
          <path fill="none" d={`M${x} ${y}h${wide}v${high}h${-wide}Z`} />
        )}
        {children}
      </Paper>
    </span>
  );
}
