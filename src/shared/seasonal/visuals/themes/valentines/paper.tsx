// Things that more than one part of the occasion is made of: roses and letters.
import {
  Cast,
  curve,
  disc,
  Fold,
  Line,
  leaf,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import { airmail, card, heart, stamp, turned, whorl } from "./shapes";

interface Placed {
  readonly x: number;
  readonly y: number;
  readonly turn?: number;
}

/** A paper rose as one cuts it: three whorls of uneven petals over each other, each one
 * smaller, turned further and moved towards the light, and the rolled in middle as a
 * spiral, with fewer turns in a small one. */
export function Rose({ x, y, r, turn = 0 }: Placed & { readonly r: number }) {
  const [cx, cy] = [x - r * 0.15, y - r * 0.16];
  const winds = r > 6 ? 540 : 390;
  const spiral = curve(
    Array.from({ length: 13 }, (_, step): Point => {
      const share = step / 12;
      const angle = ((turn + 40 + share * winds) * Math.PI) / 180;
      const out = r * (0.06 + 0.36 * share);
      return [cx + Math.cos(angle) * out, cy + Math.sin(angle) * out];
    }),
  );
  return (
    <Cast step={2}>
      <Sheet
        tone="rose-deep"
        d={whorl({ x, y, r, turn, shares: [1.2, 0.95, 1.1, 0.8, 1.05] })}
      />
      <Cast step={1}>
        <Sheet
          tone="rose"
          d={whorl({
            x: x - r * 0.07,
            y: y - r * 0.08,
            r: r * 0.79,
            turn: turn + 40,
            shares: [1, 1.25, 0.85, 1.1],
          })}
        />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="blush"
          d={whorl({
            x: cx,
            y: cy,
            r: r * 0.55,
            turn: turn + 12,
            shares: [1, 1.2, 0.9],
          })}
        />
      </Cast>
      <Line tone="rose-deep" width={Math.max(0.65, r * 0.1)} d={spiral} />
    </Cast>
  );
}

/** A bud that shows its first colour between two sepals. (x, y) is its stalk. */
export function Bud({
  x,
  y,
  turn = 0,
  size,
}: Placed & { readonly size: number }) {
  const sepal = (side: number) =>
    leaf({
      x,
      y,
      turn: turn + side * 21,
      length: size * 0.62,
      width: size * 0.34,
      belly: 0.42,
    });
  return (
    <Cast step={2}>
      <Fold
        tone="rose"
        {...leaf({
          x,
          y,
          turn,
          length: size,
          width: size * 0.62,
          belly: 0.52,
        })}
      />
      <Cast step={1}>
        <Fold tone="leaf" {...sepal(-1)} />
        <Fold tone="leaf" {...sepal(1)} />
      </Cast>
    </Cast>
  );
}

interface LetterProps extends Placed {
  readonly width: number;
  readonly height: number;
}

/** The front of an airmail letter: stripes on its edge, and a stamp. The small one in
 * the pillar box has fewer stripes, inside a rim: red ones at the very edge would melt
 * into the box. */
export function Letter({ x, y, width, height, turn = 0 }: LetterProps) {
  const own = turned({ x, y, turn });
  const [w, h] = [width / 2, height / 2];
  const small = height < 20;
  const rim = small ? 0.9 : 0;
  const deep = Math.max(1.7, height * 0.1);
  const corners: Point[] = [
    own(rim - w, rim - h),
    own(w - rim, rim - h),
    own(w - rim, h - rim),
    own(rim - w, h - rim),
  ];
  const stripes = corners.map((corner, index) =>
    airmail(corner, corners[(index + 1) % 4], deep, deep * (small ? 1.9 : 1.3)),
  );
  const [sx, sy] = own(w - height * 0.32, -h + height * 0.36);
  const mark = { x: sx, y: sy, turn: turn + 3 };
  return (
    <Cast step={2}>
      <Sheet tone="ivory" d={card({ x, y, turn, width, height, round: 0.8 })} />
      <Sheet
        tone="cranberry"
        edge={0}
        d={stripes.map(([red]) => red).join("")}
      />
      <Sheet tone="air" edge={0} d={stripes.map(([, blue]) => blue).join("")} />
      {!small && (
        <Cast step={1}>
          <Sheet
            tone="ivory"
            d={stamp({
              ...mark,
              width: height * 0.38,
              height: height * 0.45,
              tooth: 2.3,
            })}
          />
          <Sheet
            tone="air"
            edge={0}
            d={card({
              ...mark,
              width: height * 0.27,
              height: height * 0.34,
            })}
          />
          <Sheet
            tone="blush"
            edge={0}
            d={whorl({
              ...mark,
              r: height * 0.1,
              shares: [1, 1.2, 0.9, 1.1, 1],
            })}
          />
          <Sheet
            tone="rose-deep"
            edge={0}
            d={disc(mark.x, mark.y, height * 0.035)}
          />
        </Cast>
      )}
    </Cast>
  );
}

/** The back of a letter: the flap folded down, and a heart as its seal. */
export function SealedLetter({ x, y, width, height, turn = 0 }: LetterProps) {
  const own = turned({ x, y, turn });
  const [w, h] = [width / 2, height / 2];
  const seal = own(0, h * 0.14);
  return (
    <Cast step={2}>
      <Sheet
        tone="ivory-back"
        d={card({ x, y, turn, width, height, round: 0.8 })}
      />
      <Cast step={1}>
        <Sheet
          tone="ivory"
          d={polygon([
            [...own(-w, h), 0.8],
            [...own(0, h * 0.04), height * 0.1],
            [...own(w, h), 0.8],
          ])}
        />
      </Cast>
      <Cast step={2}>
        <Sheet
          tone="ivory"
          d={polygon([
            [...own(-w, -h), 0.8],
            [...own(w, -h), 0.8],
            [...own(0, h * 0.3), height * 0.16],
          ])}
        />
      </Cast>
      <Cast step={1}>
        <Fold
          tone="cranberry"
          {...heart({ x: seal[0], y: seal[1], turn, size: height * 0.42 })}
        />
      </Cast>
    </Cast>
  );
}
