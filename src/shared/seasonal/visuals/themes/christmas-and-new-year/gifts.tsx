// Wrapped presents, for under the tree and for the edges of the app.
import { Cast, Fold, join, leaf, Sheet } from "../../kit";
import { box } from "./shapes";

export interface PresentProps {
  readonly x: number;
  readonly base: number;
  readonly width: number;
  readonly height: number;
  readonly tone: string;
  readonly ribbon: string;
}

/** A box with a lid, a ribbon and a bow. (x, base) is the middle of its foot. */
export function Present({
  x,
  base,
  width,
  height,
  tone,
  ribbon,
}: PresentProps) {
  const left = x - width / 2;
  const top = base - height;
  const lid = Math.max(1.8, height * 0.24);
  const band = Math.max(1.3, width * 0.16);
  const loop = Math.max(3.4, width * 0.36);
  return (
    <Cast step={1}>
      <Sheet tone={tone} d={box(left, top, width, height)} />
      <Sheet tone={ribbon} edge={0} d={box(x - band / 2, top, band, height)} />
      <Cast step={1}>
        <Sheet tone={tone} d={box(left - 0.7, top, width + 1.4, lid)} />
        <Sheet tone={ribbon} edge={0} d={box(x - band / 2, top, band, lid)} />
      </Cast>
      <Fold
        tone={ribbon}
        edge={0.3}
        {...join(
          ...[-52, 52].map((turn) =>
            leaf({
              x,
              y: top + 0.6,
              turn,
              length: loop,
              width: loop * 0.62,
              belly: 0.62,
            }),
          ),
        )}
      />
    </Cast>
  );
}
