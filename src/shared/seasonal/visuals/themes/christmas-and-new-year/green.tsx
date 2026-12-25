// What lies and grows on the app's edges: snow, firs, sprigs, holly and berries.
import {
  Cast,
  disc,
  Fold,
  fir,
  hill,
  leaf,
  type Point,
  Sheet,
} from "../../kit";

/** Snow on an edge: its foot fills the last row, and both ends run out flat. */
export function Snow({
  tone = "snow",
  crest,
}: {
  tone?: "snow" | "drift";
  crest: readonly Point[];
}) {
  return (
    <Cast step={1}>
      <Sheet tone={tone} d={hill(crest, 1)} />
    </Cast>
  );
}

export const Fir = ({ x, height }: { x: number; height: number }) => (
  <Sheet
    tone="fir"
    d={fir({ x, base: 1, height, width: height * 0.64, tiers: 3 })}
  />
);

export interface TwigProps {
  readonly x: number;
  readonly y: number;
  /** Clockwise from straight up. */
  readonly turn: number;
  readonly length: number;
}

/** A sprig of fir from (x, y). */
export const Sprig = ({ length, ...place }: TwigProps) => (
  <Fold
    tone="fir"
    {...leaf({
      ...place,
      length,
      width: length * 0.34,
      belly: 0.3,
      teeth: Math.round(length / 3.2),
      deep: 0.6,
    })}
  />
);

/** Holly: a glossy leaf with three thorns on each side. */
export const Holly = ({ length, ...place }: TwigProps) => (
  <Fold
    tone="holly"
    {...leaf({
      ...place,
      length,
      width: length * 0.6,
      belly: 0.45,
      teeth: 4,
      deep: 0.36,
    })}
  />
);

export const Berries = ({
  at,
}: {
  at: readonly (readonly [x: number, y: number, r: number])[];
}) => (
  <Cast step={1}>
    {at.map(([x, y, r]) => (
      <Sheet key={x} tone="berry" d={disc(x, y, r)} />
    ))}
  </Cast>
);
