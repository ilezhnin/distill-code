// What this occasion cuts from paper: gourds, leaves, bats, a moon, a cat, fences and
// gravestones. The rules are those of the kit's scissors.
import {
  at,
  clockwise,
  type Folded,
  frame,
  halves,
  type Point,
  polygon,
} from "../../kit";

/** A shape drawn around 0 0, moved to (x, y) and scaled. */
export const placed = (d: string, x: number, y: number, size = 1): string =>
  d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, a, b) =>
    at(x + Number(a) * size, y + Number(b) * size),
  );

/** One rib of a gourd: fuller than an ellipse, pressed flat where it stands. */
export function rib(
  x: number,
  [top, bottom]: readonly [number, number],
  half: number,
): string {
  const y = top + (bottom - top) * 0.52;
  const [up, down] = [y - top, bottom - y];
  return `M${at(x, top)}C${at(x + half * 0.62, top)} ${at(x + half, y - up * 0.58)} ${at(x + half, y)}C${at(x + half, y + down * 0.62)} ${at(x + half * 0.7, bottom)} ${at(x, bottom)}C${at(x - half * 0.7, bottom)} ${at(x - half, y + down * 0.62)} ${at(x - half, y)}C${at(x - half, y - up * 0.58)} ${at(x - half * 0.62, top)} ${at(x, top)}Z`;
}

/** Half a maple leaf from its tip to its stalk, as shares of its size. */
const MAPLE: readonly Point[] = [
  [0, -1],
  [0.13, -0.6],
  [0.36, -0.74],
  [0.3, -0.36],
  [0.94, -0.42],
  [0.72, -0.12],
  [0.86, 0.06],
  [0.44, 0.16],
  [0.5, 0.36],
  [0.07, 0.27],
  [0.05, 0.96],
  [0, 0.98],
];

/** A maple leaf folded along its rib. Lying on the ground it is `flat`. */
export function maple(r: number, x = 0, y = 0, turn = 0, flat = 1): Folded {
  const place = frame(0, 0, turn);
  const half = (side: number) =>
    polygon(
      MAPLE.map(([across, down]): Point => {
        const [px, py] = place(-down * r, across * r * side);
        return [x + px, y + py * flat];
      }),
    );
  return halves(turn, half(-1), half(1));
}

/** A shape seen in a mirror that stands on x 0. */
export const mirrored = (d: string): string =>
  clockwise(
    d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${-Number(x)} ${y}`),
  );

/** A shape and the same one in the mirror, as one sheet. */
export const both = (d: string): string => clockwise(d) + mirrored(d);

/** Half a flying bat to the right of its spine, 31 px from the spine to the tip. */
const WING =
  "M0 -3C4.5 -5 8.5 -9.5 11.5 -16.5C18.5 -16 26 -12.5 31 -6.5C27.5 -6.5 24.3 -4 23.4 0.8C20.6 -2.4 16.2 -2 14.4 3.2C12 0.4 8.4 1 6.6 5.8C5 4.2 2.4 4.4 0 6.4Z";
const BODY =
  "M-2.8 -6.5L-4 -12.2L-0.9 -9.3C-0.3 -9.5 0.3 -9.5 0.9 -9.3L4 -12.2L2.8 -6.5C4.7 -2 3.9 5.5 0 11.5C-3.9 5.5 -4.7 -2 -2.8 -6.5Z";
/** The parts of a flying bat around its middle, for a drawing that beats its wings. */
export const bat = {
  left: mirrored(WING),
  right: WING,
  body: BODY,
};

/** A thin moon around 0 0 whose horns point to the right and a little up. */
export function crescent(r: number, thin = 0.3, turn = -24): string {
  const place = frame(0, 0, turn);
  const p = (x: number, y: number) => at(...place(-y * r, x * r));
  // The outer curve is three quarters of a circle, the inner one lies in it.
  const [c, s] = [0.38, 0.925];
  const inner = -1 + 2 * thin;
  return clockwise(
    `M${p(c, -s)}C${p(-0.18, -1.13)} ${p(-1, -0.72)} ${p(-1, 0)}C${p(-1, 0.72)} ${p(-0.18, 1.13)} ${p(c, s)}C${p(-0.12, s * 0.9)} ${p(inner, 0.5)} ${p(inner, 0)}C${p(inner, -0.5)} ${p(-0.12, -s * 0.9)} ${p(c, -s)}Z`,
  );
}

/** A cat that sits and looks to the right, 14 high, with its tail around it. */
export const cat = clockwise(
  "M-4.4 0.5C-5.6 -3 -4.4 -6.6 -1.8 -8.5C-2.5 -10 -2.6 -11.8 -2.3 -14.2L0 -12.7C0.7 -12.9 1.5 -12.9 2.2 -12.7L4.3 -14.2C4.8 -12.2 5 -10.6 4.3 -9.2C3.9 -8.5 3.5 -8 3 -7.6C4.6 -5 4.8 -2.4 4.7 0.5Z",
);
export const catTail = clockwise(
  "M-3.6 0.6C-7 1.2 -10.6 0 -11.2 -3.4C-11.6 -5.8 -10 -7.7 -8.3 -7.2C-7.2 -6.8 -7.3 -5.5 -8.2 -5.5C-9.4 -5.4 -9.6 -4.4 -9.2 -3.4C-8.3 -1.4 -5.8 -1.3 -3.4 -1.7Z",
);

/** A picket: where it stands, its height, and how far its head leans, in px. */
export type Picket = readonly [x: number, height: number, lean: number];

/** A fence that nobody has mended for a long time, as one sheet. Its rails run at
 * two heights from the first picket to the last one. */
export function pickets(
  row: readonly Picket[],
  ground: (x: number) => number,
  wide: number,
): string {
  const half = wide / 2;
  const slats = row.map(([x, height, lean]) => {
    const base = ground(x) + 2;
    const top = ground(x) - height;
    return polygon([
      [x - half, base],
      [x - half * 0.9 + lean, top + wide * 0.9],
      [x + lean * 1.06, top - wide * 0.25],
      [x + half * 0.9 + lean, top + wide * 0.9],
      [x + half, base],
    ]);
  });
  const [first, last] = [row[0], row[row.length - 1]];
  const rails = [0.3, 0.68].map((level, index) => {
    const end = ([x, height, lean]: Picket, out: number): Point => [
      x + lean * level + out * wide * 0.95,
      ground(x) - height * level + (index ? out * 0.6 : -out * 0.5),
    ];
    const [ax, ay] = end(first, -1);
    const [bx, by] = end(last, 1);
    const thick = Math.max(0.9, wide * 0.52);
    return polygon([
      [ax, ay],
      [bx, by],
      [bx, by + thick],
      [ax, ay + thick],
    ]);
  });
  return [...slats, ...rails].join("");
}

/** A gravestone that leans: its face, and the side that shows how thick it is. */
export function headstone(
  x: number,
  base: number,
  width: number,
  height: number,
  lean = 0,
): Folded {
  const slab = (shift: number) => {
    const half = width / 2;
    const p = (across: number, up: number) =>
      at(x + shift + across * half + (lean * up) / height, base - up);
    const spring = height * 0.56;
    return clockwise(
      `M${p(-1, 0)}L${p(-1, spring)}C${p(-1, height * 0.86)} ${p(-0.56, height)} ${p(0, height)}C${p(0.56, height)} ${p(1, height * 0.86)} ${p(1, spring)}L${p(1, 0)}Z`,
    );
  };
  return { lit: slab(0), shade: slab(Math.max(0.8, width * 0.16)) };
}
