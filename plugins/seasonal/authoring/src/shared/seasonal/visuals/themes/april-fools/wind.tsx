// What stands on the ground and gives way to the wind: blades of grass, a spring, the tail
// of a fish.
import type { ReactNode } from "react";
import { Cast, Hanging, Paper, Sheet } from "../../kit";
import { between, turf } from "./shapes";

interface StandingProps {
  /** Its foot. */
  readonly x: number;
  readonly y?: number;
  /** Degrees to each side all the time. In the strongest gust it leans as much more,
   * unless `swing` says how much. */
  readonly sway: number;
  readonly swing?: number;
  /** The box of the drawing, whose 0 0 is the foot. */
  readonly viewBox: string;
  readonly children: ReactNode;
}

/** A thing that turns around its foot. */
export const Standing = ({
  x,
  y = 1,
  sway,
  swing = sway,
  viewBox,
  children,
}: StandingProps) => (
  <Hanging x={x} y={y} thread={0} swing={-swing} sway={sway}>
    <Paper viewBox={viewBox}>{children}</Paper>
  </Hanging>
);

/** A tuft that stands out of the lawn. The lawn in front of it hides its foot. */
export function Blades({
  x,
  y,
  sway,
  swing,
  width,
  height,
  step,
  tone,
  seed,
}: Pick<StandingProps, "x" | "y" | "sway" | "swing"> & {
  readonly width: number;
  readonly height: number;
  readonly step?: number;
  readonly tone: string;
  readonly seed: string;
}) {
  const half = width / 2;
  return (
    <Standing
      x={x}
      y={y}
      sway={sway}
      swing={swing}
      viewBox={`${-half} ${-height} ${width} ${height}`}
    >
      <Cast step={1}>
        <Sheet
          tone={tone}
          edge={0.5}
          d={turf(-half, half, 0, {
            crest: () => -1,
            tall: between([
              [-half, height * 0.3],
              [-half * 0.3, height * 0.95],
              [half * 0.3, height * 0.95],
              [half, height * 0.3],
            ]),
            step,
            seed,
          })}
        />
      </Cast>
    </Standing>
  );
}
