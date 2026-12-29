// What April cuts from paper and the kit does not have: a fish, a whale, springs,
// strips of tape, and a way to mount anything upside down.
import {
  at,
  clockwise,
  cut,
  disc,
  type Folded,
  frame,
  type Point,
  polygon,
  seededRandom,
} from "../../kit";

/** Maps every point of a path. All of them write "x y" with a space between. */
const moved = (d: string, move: (x: number, y: number) => Point) =>
  d.replace(
    /(-?[\d.]+(?:e-?\d+)?) (-?[\d.]+(?:e-?\d+)?)/g,
    (_, x: string, y: string) => at(...move(Number(x), Number(y))),
  );

/** The same shape on the other side of the line y = `edge`. The light stays where
 * it is, so left halves are still the lit ones. */
export const upsideDown = (d: string, edge = 0) =>
  moved(d, (x, y) => [x, edge * 2 - y]);

/** A shape drawn around 0 0, in its place. */
export const placed = (d: string, x: number, y: number, size = 1, turn = 0) => {
  const place = frame(x, y, turn);
  return moved(d, (dx, dy) => place(-dy * size, dx * size));
};

/** The paper fish of the first of April, 44 long, around 0 0 with its nose on the
 * right. It was cut while it was folded, so both halves have the same slits. */
const fishHalf = (side: number) => {
  const p = (x: number, y: number) => at(x, side * y);
  const slit = (x: number, long: number) =>
    clockwise(
      `M${p(x, 1)}C${p(x - 0.4, long * 0.5)} ${p(x + 0.8, long * 0.8)} ${p(x + 2.6, long)}L${p(x + 3.8, long - 0.8)}C${p(x + 2.2, long * 0.7)} ${p(x + 1.5, long * 0.45)} ${p(x + 1.9, 1)}Z`,
    );
  const eye = side < 0 ? [disc(13.4, -3.1, 1.75)] : [];
  return cut(
    clockwise(
      `M${p(22, 0)}C${p(12, 11.6)} ${p(-2, 12.4)} ${p(-11, 2.6)}L${p(-23.4, 10.8)}L${p(-18.6, 0)}Z`,
    ),
    slit(-5.4, 6.2),
    slit(0.4, 7.6),
    ...eye,
  );
};
export const paperFish: Folded = { lit: fishHalf(-1), shade: fishHalf(1) };

/** All that shows of a fish that dives into the grass: its tail, 13 high, straight up
 * from 0 0. */
const tailHalf = (side: number) => {
  const p = (x: number, y: number) => at(side * x, y);
  return clockwise(
    `M${p(0, 5)}L${p(4.4, 5)}C${p(3.8, 1.6)} ${p(2, -0.4)} ${p(1.5, -3)}L${p(7.4, -12.6)}L${p(0, -8.6)}Z`,
  );
};
export const fishTail: Folded = { lit: tailHalf(-1), shade: tailHalf(1) };

/** What the lamp makes of it: 226 wide, around 0 0. The hole for its eye is the hole in
 * the fish. Flukes and jets move on their own, so they reach into the body. */
export const whale = {
  body: cut(
    // From the tail along the back to the head, and back under the belly.
    "M-63 -31C-62 -19 -53 -13 -41 -17C-18 -25 8 -42 47 -42C87 -42 111 -19 111 10C111 39 81 55 41 55C-9 55 -52 40 -68 11C-75 -2 -77 -16 -75 -29C-74 -37 -64 -39 -63 -31Z" +
      // The fin breaks the outline.
      "M50 50C47 67 34 79 14 84C13 69 19 57 29 48Z",
    disc(78, 5, 3.6),
  ),
  flukes:
    "M-75 -29C-88 -25 -104 -31 -115 -47C-98 -53 -82 -50 -70 -39C-66 -54 -53 -66 -34 -69C-33 -52 -45 -36 -63 -31C-62 -24 -64 -17 -69 -17C-74 -17 -76 -23 -75 -29Z",
  // Two jets from one hole.
  jets: "M52 -34L52 -41C54 -50 53 -57 50 -63C44 -74 32 -74 27 -65C25 -78 45 -86 55 -70C62 -88 85 -83 84 -67C78 -76 66 -74 61 -64C58 -57 58 -50 60 -41L60 -34Z",
};
/** Where the flukes hang on the body, and the hole of the jets. */
export const FLUKES: Point = [-69, -26];
export const JETS: Point = [56, -38];

/** A straight batten from one point to another. */
export function bar([x0, y0]: Point, [x1, y1]: Point, wide: number): string {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const [dx, dy] = [
    ((y0 - y1) / length) * (wide / 2),
    ((x1 - x0) / length) * (wide / 2),
  ];
  return polygon([
    [x0 + dx, y0 + dy],
    [x1 + dx, y1 + dy],
    [x1 - dx, y1 - dy],
    [x0 - dx, y0 - dy],
  ]);
}

/** A strip of tape around (x, y) with torn ends. */
export function tape(
  x: number,
  y: number,
  length: number,
  width: number,
  turn: number,
): string {
  const place = frame(x, y, turn + 90);
  const [far, half] = [length / 2, width / 2];
  const teeth = [1, 0.4, -0.2, -0.7, -1];
  const torn = (end: number) =>
    teeth.map((across, index) =>
      place(end * (far - (index % 2 ? width * 0.2 : 0)), end * across * half),
    );
  return polygon([...torn(1), ...torn(-1)]);
}

/** A strip of tape of which `loose` px at one end have come off, the end at `side` 1 or
 * -1 of it. What still sticks, the place of the crease, and the loose end around it. */
export function peeling(
  x: number,
  y: number,
  length: number,
  width: number,
  turn: number,
  { side, loose }: { side: 1 | -1; loose: number },
) {
  const crease = side * (length / 2 - loose);
  const half = (side * width) / 2;
  const [whole, end] = [frame(x, y, turn + 90), frame(0, 0, turn + 90)];
  const teeth = [1, 0.4, -0.2, -0.7, -1];
  const torn = (place: typeof whole, far: number, across: number) =>
    teeth.map((share, index) =>
      place(
        far - (index % 2 ? Math.sign(far) * width * 0.2 : 0),
        across * share,
      ),
    );
  return {
    still: polygon([
      whole(crease, half),
      whole(crease, -half),
      ...torn(whole, (-side * length) / 2, -half),
    ]),
    crease: whole(crease, 0).map((value) => Number(value.toFixed(2))),
    end: polygon([
      ...torn(end, side * loose, half),
      end(-side * 0.8, -half),
      end(-side * 0.8, half),
    ]),
  };
}

/** A spring from its foot straight up, as one line. It gets narrower like the coil
 * of a jack in the box. */
export function coil(
  x: number,
  base: number,
  height: number,
  { turns, foot, top = foot }: { turns: number; foot: number; top?: number },
): string {
  const steps = turns * 2;
  const half = (share: number) => foot + (top - foot) * share;
  let d = `M${at(x - half(0), base)}`;
  for (let step = 1; step <= steps; step += 1) {
    const [before, now] = [(step - 1) / steps, step / steps];
    const side = step % 2 ? 1 : -1;
    const [from, to] = [base - height * before, base - height * now];
    d += `C${at(x - side * half(before) * 0.9, from + 1.2)} ${at(x + side * half(now) * 1.05, to + 2.4)} ${at(x + side * half(now), to)}`;
  }
  return d;
}

/** Grass as somebody snips it into the edge of a sheet: crooked teeth along a
 * crest, and all paper below them down to `floor`. `tall` is their height at x. */
export function turf(
  from: number,
  to: number,
  floor: number,
  {
    crest,
    tall,
    step = 6,
    seed = "turf",
  }: {
    crest: (x: number) => number;
    tall: (x: number) => number;
    step?: number;
    seed?: string;
  },
): string {
  const random = seededRandom(seed);
  const points: Point[] = [[from, floor]];
  let x = from;
  points.push([x, crest(x)]);
  while (x < to) {
    const wide = step * (0.55 + random() * 0.9);
    const height = tall(x + wide / 2) * (0.5 + random() * 0.6);
    const lean = (random() - 0.42) * height * 0.5;
    const next = Math.min(to, x + wide);
    // Low grass is only ground: a long row of small teeth looks like a saw.
    if (height > step * 0.24) {
      points.push([x + wide * 0.45 + lean, crest(x + wide / 2) - height]);
    }
    points.push([next, crest(next)]);
    x = next;
  }
  points.push([to, floor]);
  return polygon(points);
}

/** A height that is known at some places, for the x between them. */
export const between =
  (points: readonly Point[]) =>
  (x: number): number => {
    const next = points.findIndex(([place]) => place >= x);
    if (next < 0) return points[points.length - 1][1];
    if (next === 0) return points[0][1];
    const [[x0, y0], [x1, y1]] = [points[next - 1], points[next]];
    return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  };
