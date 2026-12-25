// The flowers of the meadow, for the set pieces and for the trim.
import {
  blossom,
  Cast,
  curve,
  disc,
  Fold,
  leaf,
  Line,
  type Point,
  Sheet,
} from "../../kit";

interface Flower {
  /** The middle of its head. */
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly turn?: number;
}

/** A daisy that looks at the reader: narrow folded petals around a yolk. */
export function Daisy({
  x,
  y,
  r,
  turn = 0,
  petals = 12,
}: Flower & { readonly petals?: number }) {
  return (
    <>
      <Fold
        tone="daisy"
        {...blossom({
          x,
          y,
          r,
          turn,
          petals,
          notch: 0,
          width: (r * 4.6) / petals,
        })}
      />
      <Sheet
        tone="yolk"
        edge={r > 6 ? undefined : 0}
        d={disc(x, y, r * 0.31)}
      />
    </>
  );
}

/** Path data for a drawing around 0 0 that is `r` large and stands at (x, y). */
const placed = (x: number, y: number, r: number, turn: number) => {
  const angle = (turn * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  return (d: string) =>
    d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, across, down) => {
      const [dx, dy] = [Number(across) * r, Number(down) * r];
      return `${(x + dx * cos - dy * sin).toFixed(2)} ${(y + dx * sin + dy * cos).toFixed(2)}`;
    });
};

/** A poppy from the side: a bowl of broad petals, open to the sky. Its foot is at
 * (x, y) and it is about two `r` wide. */
export function Poppy({ x, y, r, turn = 0 }: Flower) {
  const p = placed(x, y, r, turn);
  return (
    <>
      <Sheet
        tone="poppy-back"
        d={p(
          "M-0.5 -0.5C-0.72 -1.02 -0.34 -1.42 0.06 -1.3C0.46 -1.44 0.8 -1.04 0.52 -0.5Z",
        )}
      />
      <Sheet
        tone="seed"
        edge={0}
        d={p("M-0.3 -0.62C-0.3 -0.92 0.3 -0.92 0.3 -0.62L0.2 -0.3L-0.2 -0.3Z")}
      />
      <Cast step={1}>
        <Fold
          tone="poppy"
          lit={p(
            "M0 0C-0.5 0.02 -0.98 -0.36 -1.04 -0.94C-0.84 -1.12 -0.56 -0.96 -0.42 -0.78C-0.24 -0.92 -0.06 -0.82 0.06 -0.62Z",
          )}
          shade={p(
            "M0 0L0.06 -0.62C0.2 -0.88 0.4 -0.9 0.5 -0.76C0.66 -0.98 0.92 -1.06 1.06 -0.88C0.98 -0.34 0.5 0.02 0 0Z",
          )}
        />
      </Cast>
    </>
  );
}

/** A bud that nods on its bent stem. It hangs from (x, y). */
export function Bud({ x, y, r, turn = 0 }: Flower) {
  const p = placed(x, y, r, turn);
  return (
    <Fold
      tone="grass"
      edge={0.3}
      lit={p(
        "M0 0C-0.62 0.1 -0.78 0.92 -0.36 1.5C-0.22 1.68 -0.08 1.7 0 1.72Z",
      )}
      shade={p(
        "M0 0L0 1.72C0.08 1.7 0.22 1.68 0.36 1.5C0.78 0.92 0.62 0.1 0 0Z",
      )}
    />
  );
}

/** A harebell that hangs from (x, y): a folded bell with five points. */
export function Bell({ x, y, r, turn = 0 }: Flower) {
  const p = placed(x, y, r, turn);
  return (
    <Fold
      tone="bell"
      lit={p(
        "M0 0C-0.4 0 -0.62 0.28 -0.64 0.72C-0.66 1.06 -0.8 1.3 -1 1.52L-0.62 1.46L-0.34 1.78L0 1.46Z",
      )}
      shade={p(
        "M0 0L0 1.46L0.34 1.78L0.62 1.46L1 1.52C0.8 1.3 0.66 1.06 0.64 0.72C0.62 0.28 0.4 0 0 0Z",
      )}
    />
  );
}

/** A stem through the points, with leaves as `[x, y, turn, length]`. */
export function Stem({
  line,
  width = 1.2,
  leaves = [],
}: {
  readonly line: readonly Point[];
  readonly width?: number;
  readonly leaves?: readonly (readonly [
    x: number,
    y: number,
    turn: number,
    length: number,
  ])[];
}) {
  return (
    <>
      <Line tone="stem" width={width} d={curve(line)} />
      {leaves.map(([x, y, turn, length]) => (
        <Fold
          key={`${x}/${y}`}
          tone="grass"
          edge={0.3}
          {...leaf({ x, y, turn, length, width: length * 0.3, belly: 0.45 })}
        />
      ))}
    </>
  );
}
