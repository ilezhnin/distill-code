// The one flame of the occasion: the burner, every candle and the light that the coral
// bird carries.
import { flame, Sheet } from "../../kit";

interface FireProps {
  readonly x?: number;
  /** The wick. */
  readonly base: number;
  readonly height: number;
}

/** A flame with its bright heart. */
export const Fire = ({ x = 0, base, height }: FireProps) => (
  <>
    <Sheet tone="flame" edge={0} d={flame({ x, base, height })} />
    <Sheet
      tone="core"
      edge={0}
      d={flame({ x, base: base - height * 0.04, height: height * 0.52 })}
    />
  </>
);
