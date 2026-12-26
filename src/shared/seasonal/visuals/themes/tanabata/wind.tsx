// How the bamboo and what is tied to it answer the wind of the kit. It comes from the
// right: a wish on its thread blows to the left, and so does the top of a cane.
import type { CSSProperties, ReactNode } from "react";
import { Hanging, Paper } from "../../kit";
import { keepTime } from "../../kit/clock";

const angle = (degrees: number) => `${degrees}deg`;

export interface BlownProps {
  /** Where it is fastened, in px of the box or the MarginPiece around it. A loose
   * part counts from the end of the thread it hangs from. */
  readonly x: number;
  readonly y?: number;
  /** Length of its thread in px. */
  readonly thread?: number;
  /** Degrees it leans to the left all the time: the air here never stands still. */
  readonly rest?: number;
  /** Degrees it leans further in the strongest gust. */
  readonly swing: number;
  /** Degrees it sways to each side all the time. */
  readonly sway: number;
  /** How narrow it looks when it has turned on its thread, as a share, and where in
   * that loop it begins, in beats of 8 s. */
  readonly turn?: readonly [thin: number, begin: number];
  readonly children: ReactNode;
}

/** A thing on a thread. Its drawing is a Paper with 0 0 at the end of the thread, and a
 * Blown among the children is a loose part of it. */
export const Blown = ({
  x,
  y = 0,
  thread = 0,
  rest = 0,
  swing,
  sway,
  turn,
  children,
}: BlownProps) => (
  <span
    className="tanabata-leaning"
    data-turn={turn && ""}
    style={
      {
        "--x": x,
        "--y": y,
        "--tanabata-rest": angle(rest),
        "--tanabata-thin": turn?.[0],
        "--tanabata-late": turn && `${turn[1] * -8}s`,
      } as CSSProperties
    }
  >
    <Hanging x={x} y={y} thread={thread} swing={-swing} sway={sway}>
      {children}
    </Hanging>
  </span>
);

/** What stands and bends around its foot at (x, y). It is drawn in the coordinates of
 * the picture around it, and `box` is its part of that picture. */
export const Bending = ({
  x,
  y,
  swing,
  sway,
  box: [left, top, right, bottom],
  children,
}: Pick<BlownProps, "swing" | "sway" | "children"> & {
  readonly x: number;
  readonly y: number;
  readonly box: readonly [
    left: number,
    top: number,
    right: number,
    bottom: number,
  ];
}) => (
  <Hanging x={x} y={y} thread={0} swing={swing} sway={sway}>
    <Paper viewBox={`${left - x} ${top - y} ${right - left} ${bottom - top}`}>
      <g transform={`translate(${-x} ${-y})`}>{children}</g>
    </Paper>
  </Hanging>
);

/** A cane that carries other things. In a Hanging they would all keep its time, so it
 * takes the same wind by itself. `late` counts in beats of 8 s. */
export const Cane = ({
  x,
  y,
  rest,
  swing,
  sway,
  late,
  children,
}: Omit<BlownProps, "thread" | "turn" | "y" | "rest"> & {
  readonly y: number;
  readonly rest: number;
  readonly late: number;
}) => (
  <span
    className="tanabata-leaning"
    style={
      {
        "--x": x,
        "--y": y,
        "--tanabata-rest": angle(-rest),
      } as CSSProperties
    }
  >
    <span
      className="tanabata-cane"
      onAnimationStart={keepTime}
      style={
        {
          "--kit-lean": angle(-swing),
          "--kit-rest": angle(sway),
          "--tanabata-late": `${late * -8}s`,
        } as CSSProperties
      }
    >
      {children}
    </span>
  </span>
);

/** What is tied at both ends, for example a chain. It cannot turn around one point, or
 * its ends would leave their holds. So it turns in a box that is pressed flat, and its
 * drawing is stretched back: the turn becomes a slant along the line between the holds,
 * the holds rest and what is furthest from that line goes furthest. (x, y) is the middle
 * between the holds and the 0 0 of the drawing, `slope` the degrees that the line falls
 * to the right. */
export const Tied = ({
  x,
  y,
  slope = 0,
  swing,
  sway,
  children,
}: Pick<BlownProps, "swing" | "sway" | "children"> & {
  readonly x: number;
  readonly y: number;
  readonly slope?: number;
}) => (
  <span
    className="tanabata-tied"
    style={
      { "--x": x, "--y": y, "--tanabata-slope": angle(slope) } as CSSProperties
    }
  >
    <Hanging x={x} y={y} thread={0} swing={-swing} sway={sway}>
      <span className="tanabata-untied">{children}</span>
    </Hanging>
  </span>
);
