import { Line, type Point, Sheet } from "../../kit";
import { laid } from "./shapes";

/** Laid rope through the points. Everything on this ship is tied with it. */
export function Rope({
  points,
  width,
}: {
  points: readonly Point[];
  width: number;
}) {
  const { core, strands } = laid(points, width);
  return (
    <>
      <Line tone="core" width={width * 0.92} d={core} />
      <Sheet tone="rope" edge={0} d={strands} />
    </>
  );
}
