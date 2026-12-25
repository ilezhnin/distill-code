// An arched garden bridge, and the same one upside down in the water.
import {
  type Folded,
  halves,
  join,
  type Point,
  polygon,
  strip,
  trace,
} from "../../kit";
import { moved } from "./cuts";

interface BridgeProps {
  readonly from: number;
  readonly to: number;
  readonly base: number;
  readonly rise: number;
  /** Height of its railing. */
  readonly rail: number;
  readonly posts?: number;
}

interface Bridge {
  /** The railing on the far side and the planks between the two. */
  readonly far: string;
  readonly planks: string;
  readonly joints: string;
  readonly beam: string;
  readonly under: string;
  readonly rails: string;
  readonly posts: Folded;
  readonly caps: string;
  readonly piers: string;
  /** Everything as one sheet, for the water. */
  readonly whole: string;
}

export function bridge({
  from,
  to,
  base,
  rise,
  rail,
  posts = 7,
}: BridgeProps): Bridge {
  /** The walk from one bank, 0, to the other, 1. Its ends run out level. */
  const deck = (share: number, up = 0): Point => {
    const level = Math.sin(Math.PI * share) ** 1.25;
    return [from + (to - from) * share, base - rise * level - up];
  };
  const line = (up: number, [dx, dy]: Point = [0, 0], start = 0, end = 1) =>
    trace(
      Array.from({ length: 13 }, (_, step): Point => {
        const [x, y] = deck(start + ((end - start) * step) / 12, up);
        return [x + dx, y + dy];
      }),
      4,
    );
  const thick = rail * 0.3;
  const back: Point = [rail * 0.3, -rail * 0.34];
  const shares = Array.from({ length: posts }, (_, post) => post / (posts - 1));
  const upright = (
    share: number,
    [dx, dy]: Point,
    wide: number,
    tall: number,
  ) => {
    const [x, y] = deck(share);
    return [
      [x + dx - wide / 2, y + dy],
      [x + dx - wide / 2, y + dy - tall],
      [x + dx + wide / 2, y + dy - tall],
      [x + dx + wide / 2, y + dy],
    ] as const;
  };
  const end = (share: number) => share === 0 || share === 1;
  const wide = (share: number) => rail * (end(share) ? 0.22 : 0.15);
  const tall = (share: number) => rail * (end(share) ? 1.24 : 1.04);
  const near = join(
    ...shares.map((share) => {
      const [a, b, c, d] = upright(share, [0, 1], wide(share), tall(share));
      const middle = (a[0] + d[0]) / 2;
      return halves(
        0,
        polygon([a, b, [middle, b[1]], [middle, a[1]]]),
        polygon([[middle, a[1]], [middle, b[1]], c, d]),
      );
    }),
  );
  const onion = (x: number, y: number, r: number) =>
    `M${x - r} ${y}C${x - r * 1.5} ${y - r * 1.1} ${x - r * 0.5} ${y - r * 1.5} ${x} ${y - r * 2.5}C${x + r * 0.5} ${y - r * 1.5} ${x + r * 1.5} ${y - r * 1.1} ${x + r} ${y}Z`;
  const caps = shares
    .map((share) => {
      const [x, y] = deck(share);
      return onion(x, y + 1 - tall(share), rail * (end(share) ? 0.17 : 0.105));
    })
    .join("");
  const rails =
    strip(line(rail * 0.88), rail * 0.13) +
    strip(line(rail * 0.46), rail * 0.09);
  const piers = [0.27, 0.73]
    .map((share) => {
      const [x, y] = deck(share);
      return polygon([
        [x - rail * 0.1, y],
        [x + rail * 0.1, y],
        [x + rail * 0.13, base + rail * 0.3],
        [x - rail * 0.13, base + rail * 0.3],
      ]);
    })
    .join("");
  const beam = strip(line(-thick * 0.1), thick);
  return {
    far:
      strip(line(rail * 0.88, back), rail * 0.11) +
      strip(line(rail * 0.46, back), rail * 0.08) +
      shares
        .map((share) => polygon(upright(share, back, rail * 0.12, rail * 0.98)))
        .join(""),
    planks: strip(line(0, [back[0] / 2, back[1] / 2]), Math.abs(back[1]) + 1),
    joints: Array.from({ length: 25 }, (_, step) => {
      const [x, y] = deck((step + 0.5) / 25);
      return `M${x} ${y}L${x + back[0]} ${y + back[1]}`;
    }).join(""),
    beam,
    under: strip(line(-thick * 0.42), thick * 0.4),
    rails,
    posts: near,
    caps,
    piers,
    whole: beam + rails + near.lit + near.shade + caps + piers,
  };
}

/** A shape as the water shows it: upside down below `level`, and lower. */
export const mirrored = (d: string, level: number, depth = 0.8) =>
  moved(d, (x, y) => [x, level + (level - y) * depth]);
