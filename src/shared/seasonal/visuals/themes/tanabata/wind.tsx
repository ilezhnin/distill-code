// The wind of the picture. It comes from the right and passes along the bamboo: what
// hangs further along the cane feels each gust a little later.
import type { CSSProperties, ReactNode } from "react";

/** The second of the baked wind at which the picture opens: a little before the
 * strongest gust. The whole loop is 84 s. */
const OPENING = 22;
/** Where the wind stands on average between its calm and its strongest gust. */
const REST = 0.27;

export interface BlownProps {
  /** Where it is fastened, in px of the box or the MarginPiece around it. A loose
   * part counts from the end of the thread it hangs from. */
  readonly x: number;
  readonly y?: number;
  /** Length of its thread in px. */
  readonly thread?: number;
  /** A cane is heavy, a wish swings, leaves tremble. */
  readonly as?: "cane" | "wish" | "leaf";
  /** Degrees it leans in the calm, and in the strongest gust. */
  readonly lean: readonly [calm: number, gust: number];
  /** Seconds until the wind gets here. */
  readonly late?: number;
  /** How narrow it looks when it has turned on its thread, as a share. */
  readonly turn?: number;
  readonly children: ReactNode;
}

/** A thing in the wind. Its foot blows to the left. Its drawing is a Paper with 0 0 at
 * the end of the thread, and a Blown among the children is a loose part of it. */
export function Blown({
  x,
  y = 0,
  thread = 0,
  as = "wish",
  lean: [calm, gust],
  late = 0,
  turn,
  children,
}: BlownProps) {
  return (
    <span
      className="tanabata-blown"
      data-as={as}
      data-turn={turn && ""}
      style={
        {
          "--x": x,
          "--y": y,
          "--thread": thread,
          "--tanabata-calm": `${calm}deg`,
          "--tanabata-rest": `${(calm + (gust - calm) * REST).toFixed(2)}deg`,
          "--tanabata-gust": `${gust}deg`,
          "--tanabata-thin": turn,
          "--late": `${(late - OPENING).toFixed(2)}s`,
        } as CSSProperties
      }
    >
      {thread > 0 && <span className="tanabata-thread" />}
      <span className="tanabata-hung">{children}</span>
    </span>
  );
}
