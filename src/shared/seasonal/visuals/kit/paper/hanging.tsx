import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
} from "react";
import { cn } from "@/shared/lib/cn";
import { keepTime } from "../clock";
import { onBeat, seededRandom, windDelay } from "../field";
import { DANGLES } from "../life";

/** How the thing swings that a loose part hangs from, in seconds. */
interface Swing {
  readonly loop: number;
  readonly delay: number;
  /** When it feels a gust. */
  readonly gust: number;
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
  /** Degrees it leans in the strongest gust. One to three for a set piece, more for a
   * loose part or for a short thing. */
  readonly swing?: number;
  /** Degrees it sways to each side all the time, 0.7 of `swing` unless you say so. Its
   * foot has to travel 1.5 px, or nobody sees it. */
  readonly sway?: number;
  /** A Paper whose 0 0 is the end of the thread, and loose parts as Hangings of
   * their own: they follow later. */
  readonly children: ReactNode;
}

/** A thing on a thread. It always sways a little, and it leans in every gust. */
export function Hanging({
  x,
  y = 0,
  thread,
  tone = "thread",
  swing = 1.6,
  sway = swing * 0.7,
  children,
}: HangingProps) {
  const above = useContext(Above);
  const random = seededRandom(`${x}/${y}/${thread}`);
  // The longer the thread, the slower. No two start together.
  const loop = onBeat(
    DANGLES * (2.5 + 0.16 * Math.sqrt(thread + 6) + random() * 0.3),
    random(),
  );
  const own = above
    ? {
        loop: above.loop,
        delay: above.delay + LATE,
        gust: above.gust + LATE,
      }
    : { loop: loop.seconds, delay: loop.delay, gust: random() * 0.5 };
  return (
    <span
      className="kit-hanging"
      onAnimationStart={keepTime}
      style={
        {
          "--x": x,
          "--y": y,
          "--thread": thread,
          "--tone": `var(--tone-${tone}-lit, #f0f)`,
          // A gust blows to the right, so the foot goes there.
          "--kit-lean": `${-swing}deg`,
          "--kit-rest": `${Number(sway.toFixed(2))}deg`,
          "--loop": `${own.loop.toFixed(2)}s`,
          "--late": `${own.delay.toFixed(2)}s`,
          "--gust-late": `${windDelay(own.gust)}s`,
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
