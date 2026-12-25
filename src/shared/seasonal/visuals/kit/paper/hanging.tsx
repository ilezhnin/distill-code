import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
} from "react";
import { cn } from "@/shared/lib/cn";
import { seededRandom } from "../field";

/** The wind of the thing that a loose part hangs from, in seconds. */
interface Swing {
  readonly loop: number;
  readonly delay: number;
}
const Above = createContext<Swing | undefined>(undefined);

/** How long a loose part takes to follow. */
const LATE = 0.45;

export interface HangingProps {
  /** Where it is fastened, in px of the box or the MarginPiece around it. A loose
   * part counts from the end of the thread it hangs from. */
  readonly x: number;
  readonly y?: number;
  /** Length of the thread in px, and the tone it is drawn in. */
  readonly thread: number;
  readonly tone?: string;
  /** Degrees it leans at most. One to three for a set piece, more for a loose part. */
  readonly swing?: number;
  /** A Paper whose 0 0 is the end of the thread, and loose parts as Hangings of
   * their own: they follow later. */
  readonly children: ReactNode;
}

/** A thing on a thread. Gusts push it, it swings back and comes to rest. */
export function Hanging({
  x,
  y = 0,
  thread,
  tone = "thread",
  swing = 1.6,
  children,
}: HangingProps) {
  const above = useContext(Above);
  const random = seededRandom(`${x}/${y}/${thread}`);
  // The longer the thread, the slower. No two start together.
  const loop = 56 + 3 * Math.sqrt(thread + 30) + random() * 6;
  const own = above
    ? { loop: above.loop, delay: above.delay + LATE }
    : { loop, delay: -random() * loop };
  return (
    <span
      className="kit-hanging"
      style={
        {
          "--x": x,
          "--y": y,
          "--thread": thread,
          "--tone": `var(--tone-${tone}-lit, #f0f)`,
          // A gust blows to the right, so the foot goes there.
          "--kit-lean": `${-swing}deg`,
          "--loop": `${own.loop.toFixed(2)}s`,
          "--late": `${own.delay.toFixed(2)}s`,
        } as CSSProperties
      }
    >
      {thread > 0 && <span className="kit-thread" />}
      <span className="kit-hung">
        <Above value={own}>{children}</Above>
      </span>
    </span>
  );
}

export interface PivotProps {
  /** Its place in px of the box or the MarginPiece around it. */
  readonly x: number;
  readonly y: number;
  /** Your class with the keyframes. They turn and scale around this point. */
  readonly className?: string;
  /** Papers whose 0 0 is this point, and what hangs or moves on them. */
  readonly children: ReactNode;
}

/** A point of the picture for a thing that moves in a way of its own. */
export function Pivot({ x, y, className, children }: PivotProps) {
  return (
    <span
      className={cn("kit-pivot", className)}
      style={{ "--x": x, "--y": y } as CSSProperties}
    >
      {children}
    </span>
  );
}
