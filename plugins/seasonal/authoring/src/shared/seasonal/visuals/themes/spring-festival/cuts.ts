// What only the spring fair is cut from: tulips, cowslips, twisting ribbons, petal
// pennants, striped tents and dandelion seeds. The rules are those of the kit's scissors.
import {
  at,
  clockwise,
  disc,
  type Folded,
  frame,
  halves,
  join,
  leaf,
  type Place,
  type Point,
  polygon,
  seededRandom,
} from "../../kit";

/** Points close together on a smooth line through the given ones. */
function trace(points: readonly Point[], step: number): Point[] {
  const line: Point[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const [a, b, c, d] = [-1, 0, 1, 2].map(
      (offset) =>
        points[Math.min(points.length - 1, Math.max(0, index + offset))],
    );
    const count = Math.max(
      2,
      Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / step),
    );
    for (let part = 0; part < count; part += 1) {
      const t = part / count;
      const [x, y] = ([0, 1] as const).map(
        (axis) =>
          0.5 *
          (2 * b[axis] +
            (c[axis] - a[axis]) * t +
            (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t ** 2 +
            (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t ** 3),
      );
      line.push([x, y]);
    }
  }
  line.push(points[points.length - 1]);
  return line;
}

/**
 * A strip of paper along the points that turns over `twists` times, so that its lit
 * and its shaded side take turns. `phase` is where in a turn it begins, 0 for flat.
 * `tail` cuts its loose end like a swallow's, in px.
 */
export function ribbon(
  points: readonly Point[],
  width: number,
  {
    twists = 1,
    phase = 0,
    tail = 0,
  }: {
    readonly twists?: number;
    readonly phase?: number;
    readonly tail?: number;
  } = {},
): Folded {
  const line = trace(points, 3);
  const lengths = line.map((point, index) =>
    index
      ? Math.hypot(point[0] - line[index - 1][0], point[1] - line[index - 1][1])
      : 0,
  );
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let gone = 0;
  const places = line.map(([x, y], index) => {
    gone += lengths[index];
    const [ax, ay] = line[Math.max(0, index - 1)];
    const [bx, by] = line[Math.min(line.length - 1, index + 1)];
    const long = Math.hypot(bx - ax, by - ay) || 1;
    const turned = Math.cos(Math.PI * (phase + (twists * gone) / total));
    return {
      x,
      y,
      // Across the way it runs, to its right.
      across: [-(by - ay) / long, (bx - ax) / long] as const,
      along: [(bx - ax) / long, (by - ay) / long] as const,
      half: Math.max(0.09, Math.abs(turned)) * (width / 2),
      side: turned >= 0,
    };
  });
  const sides: Record<"lit" | "shade", string> = { lit: "", shade: "" };
  let start = 0;
  for (let index = 1; index <= places.length; index += 1) {
    const last = index === places.length;
    if (!last && places[index].side === places[start].side) continue;
    // One point more, so that the two sides meet without a slit.
    const part = places.slice(start, last ? index : index + 1);
    const border = (sign: number) =>
      part.map(
        ({ x, y, across, half }): Point => [
          x + sign * across[0] * half,
          y + sign * across[1] * half,
        ],
      );
    const end = part[part.length - 1];
    const notch: Point[] =
      last && tail
        ? [[end.x - end.along[0] * tail, end.y - end.along[1] * tail]]
        : [];
    if (part.length > 1) {
      sides[places[start].side ? "lit" : "shade"] += polygon([
        ...border(-1),
        ...notch,
        ...border(1).reverse(),
      ]);
    }
    start = index;
  }
  return sides;
}

/** Points of a ribbon that is stretched from a high place to a peg in the ground and
 * hangs through: steep at first, flat at the end. */
export function guy(
  [x0, y0]: Point,
  [x1, y1]: Point,
  sag = 1.6,
): readonly Point[] {
  return Array.from({ length: 6 }, (_, index): Point => {
    const share = index / 5;
    return [x0 + (x1 - x0) * share, y0 + (y1 - y0) * (1 - (1 - share) ** sag)];
  });
}

/** The leaves of a garland: they leave its line to both sides in turn and point the
 * way it runs. */
export function sprays(
  places: readonly Place[],
  {
    length,
    width = length * 0.46,
    spread = 34,
    seed = "sprays",
  }: {
    readonly length: number;
    readonly width?: number;
    /** Degrees between a leaf and the line, on average. */
    readonly spread?: number;
    readonly seed?: string;
  },
): readonly Folded[] {
  const random = seededRandom(seed);
  return places.map(({ x, y, turn }, index) =>
    leaf({
      x,
      y,
      turn: turn + (index % 2 ? 1 : -1) * spread * (0.7 + random() * 0.6),
      length: length * (0.82 + random() * 0.36),
      width: width * (0.88 + random() * 0.24),
      belly: 0.45,
    }),
  );
}

interface Growing {
  readonly x: number;
  readonly y: number;
  readonly turn?: number;
  readonly size: number;
}

export interface Tulip {
  /** The two petals behind and the folded one in front. */
  readonly back: Folded;
  readonly front: Folded;
}

/** The cup of a tulip that stands on (x, y), `size` px high. Holds from 7 px. */
export function tulip({ x, y, turn = 0, size }: Growing): Tulip {
  const place = frame(x, y, turn);
  const p = (along: number, across: number) =>
    at(...place(along * size, across * size));
  const side = (hand: number) =>
    clockwise(
      `M${p(0, 0)}C${p(-0.02, hand * 0.3)} ${p(0.34, hand * 0.5)} ${p(1, hand * 0.4)}C${p(0.84, hand * 0.26)} ${p(0.66, hand * 0.12)} ${p(0.44, 0)}Z`,
    );
  const half = (hand: number) =>
    clockwise(
      `M${p(0, 0)}C${p(0.02, hand * 0.3)} ${p(0.52, hand * 0.4)} ${p(0.93, 0)}Z`,
    );
  return {
    back: halves(turn, side(-1), side(1)),
    front: halves(turn, half(-1), half(1)),
  };
}

export interface Cowslip {
  readonly stalks: string;
  readonly cups: string;
  readonly bells: Folded;
}

/** The nodding umbel of a cowslip on (x, y): `bells` of them, `size` px long, that
 * lean to the side of `turn`. */
export function cowslip({
  x,
  y,
  turn = 0,
  size,
  bells = 6,
}: Growing & { readonly bells?: number }): Cowslip {
  const all = Array.from({ length: bells }, (_, index) => {
    const share = bells > 1 ? index / (bells - 1) : 0.5;
    // They hang all around the stalk and look down.
    const way = turn + (share - 0.5) * 210;
    const [bx, by] = frame(x, y, way)(size * (0.42 + 0.2 * (index % 2)), 0);
    const down = 180 - (180 - Math.abs(way)) * 0.36 * Math.sign(way || 1);
    const hang = Math.sign(way || 1) * down;
    const place = frame(bx, by, hang);
    const p = (along: number, across: number) =>
      at(...place(along * size, across * size));
    const cup = clockwise(
      `M${p(-0.08, 0)}C${p(-0.06, -0.24)} ${p(0.3, -0.24)} ${p(0.54, -0.17)}L${p(0.54, 0.17)}C${p(0.3, 0.24)} ${p(-0.06, 0.24)} ${p(-0.08, 0)}Z`,
    );
    const bell = (hand: number) =>
      clockwise(
        `M${p(0.42, 0)}L${p(0.46, hand * 0.14)}C${p(0.62, hand * 0.16)} ${p(0.72, hand * 0.3)} ${p(0.82, hand * 0.44)}C${p(0.98, hand * 0.36)} ${p(1, hand * 0.22)} ${p(0.94, hand * 0.14)}C${p(1.02, hand * 0.1)} ${p(1.04, 0)} ${p(1.02, 0)}Z`,
      );
    return {
      stalk: `M${at(x, y)}L${at(bx, by)}`,
      cup,
      bell: { lit: bell(-1), shade: bell(1) },
    };
  });
  return {
    stalks: all.map(({ stalk }) => stalk).join(""),
    cups: all.map(({ cup }) => cup).join(""),
    bells: join(...all.map(({ bell }) => bell)),
  };
}

/** A pennant in the form of a tulip's petal, folded once. It hangs from (x, y), and
 * `turn` 0 points straight down. `tail` cuts its end like the crown of a tulip, as a
 * share of its length. */
export function pennant({
  x,
  y,
  turn = 0,
  length,
  width,
  tail = 0,
}: {
  readonly x: number;
  readonly y: number;
  readonly turn?: number;
  readonly length: number;
  readonly width: number;
  readonly tail?: number;
}): Folded {
  const place = frame(x, y, turn + 180);
  // Seen from above it points down, so its left hand is on the right.
  const p = (along: number, across: number) =>
    at(...place(along * length, -across * width));
  const half = (hand: number) =>
    clockwise(
      tail
        ? `M${p(0, 0)}L${p(0, hand * 0.5)}C${p(0.3, hand * 0.58)} ${p(0.7, hand * 0.56)} ${p(1, hand * 0.44)}Q${p(1 - tail * 0.7, hand * 0.2)} ${p(1 - tail, 0)}Z`
        : `M${p(0, 0)}L${p(0, hand * 0.5)}C${p(0.36, hand * 0.62)} ${p(0.72, hand * 0.34)} ${p(1, 0)}Z`,
    );
  return { lit: half(-1), shade: half(1) };
}

/** The sun as an open paper blossom: a folded disc on a ring of short round petals.
 * `r` is the radius with the petals. Holds from 5 px. */
export function sun({
  x,
  y,
  r,
  petals = 16,
}: {
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly petals?: number;
}): { readonly petals: Folded; readonly face: Folded } {
  const face = r * 0.76;
  const wide = (Math.PI * face * 0.98) / petals;
  const fold = 24;
  const place = frame(x, y, fold);
  const half = (hand: number) => {
    const p = (along: number, across: number) =>
      at(...place(along * face, hand * across * face));
    return clockwise(
      `M${p(1, 0)}C${p(1, 0.5523)} ${p(0.5523, 1)} ${p(0, 1)}C${p(-0.5523, 1)} ${p(-1, 0.5523)} ${p(-1, 0)}Z`,
    );
  };
  return {
    petals: join(
      ...Array.from({ length: petals }, (_, index) => {
        const turn = fold + (360 * (index + 0.5)) / petals;
        const from = frame(x, y, turn);
        const side = (hand: number) => {
          const p = (along: number, across: number) =>
            at(...from(along * r, hand * across * wide));
          return clockwise(
            `M${p(0.6, 0)}L${p(0.7, 0.84)}C${p(0.84, 1.26)} ${p(1, 0.92)} ${p(1, 0)}Z`,
          );
        };
        return halves(turn, side(-1), side(1));
      }),
    ),
    face: halves(fold, half(-1), half(1)),
  };
}

export interface Tent {
  /** The whole tent in plain cloth, its stripes, and the dark of the door. */
  readonly cloth: Folded;
  readonly stripes: Folded;
  readonly door: string;
  readonly top: Point;
}

/** A round fair tent on (x, base). Its left half faces the light. Holds from 14 px. */
export function tent({
  x,
  base,
  width,
  height,
  stripes = 3,
}: {
  readonly x: number;
  readonly base: number;
  readonly width: number;
  readonly height: number;
  /** On each half. */
  readonly stripes?: number;
}): Tent {
  const half = width / 2;
  const eaves = base - height * 0.46;
  const peak = base - height;
  const out = half * 1.2;
  /** A strip from the peak down the roof and the wall, between two shares of a half. */
  const strip = (hand: number, from: number, to: number) => {
    const p = (dx: number, y: number) => at(x + hand * dx, y);
    // The cloth hangs through between the peak and the eaves.
    const sag = (share: number) =>
      `${p(out * share * 0.36, peak + (eaves - peak) * 0.56)} ${p(out * share, eaves)}`;
    const middle = (from + to) / 2;
    return clockwise(
      `M${p(0, peak)}Q${sag(to)}Q${p(out * middle, eaves + height * 0.13)} ${p(out * from, eaves)}Q${p(out * from * 0.36, peak + (eaves - peak) * 0.56)} ${p(0, peak)}Z`,
    );
  };
  const wall = (hand: number, from: number, to: number) =>
    polygon([
      [x + hand * half * from, eaves],
      [x + hand * half * to, eaves],
      [x + hand * half * to, base],
      [x + hand * half * from, base],
    ]);
  const each = (hand: number, only: (index: number) => boolean) => {
    const parts = Array.from({ length: stripes }, (_, index) => index).filter(
      only,
    );
    return {
      walls: parts
        .map((index) => wall(hand, index / stripes, (index + 1) / stripes))
        .join(""),
      roof: parts
        .map((index) => strip(hand, index / stripes, (index + 1) / stripes))
        .join(""),
    };
  };
  const side = (hand: number, only: (index: number) => boolean) => {
    const { walls, roof } = each(hand, only);
    return walls + roof;
  };
  const all = () => true;
  const odd = (index: number) => index % 2 === 1;
  const even = (index: number) => index % 2 === 0;
  return {
    cloth: { lit: side(-1, all), shade: side(1, all) },
    stripes: { lit: side(-1, odd), shade: side(1, even) },
    door: clockwise(
      `M${at(x - half * 0.3, base)}Q${at(x - half * 0.06, eaves + (base - eaves) * 0.6)} ${at(x, eaves + height * 0.08)}Q${at(x + half * 0.06, eaves + (base - eaves) * 0.6)} ${at(x + half * 0.3, base)}Z`,
    ),
    top: [x, peak],
  };
}

/** A dandelion seed around 0 0: the parachute as its hairs and the web at their foot,
 * the stalk and the grain. `r` is half its height. The hairs are uneven and open wider
 * than a half circle, and the web stays small, or it is a parasol. */
export function seed(r: number, hairs = 9) {
  const random = seededRandom(`seed-${hairs}`);
  const hub: Point = [0, r * 0.1];
  const all = Array.from({ length: hairs }, (_, index) => ({
    turn: -100 + (200 * index) / (hairs - 1) + (random() - 0.5) * 7,
    long: r * (0.86 + random() * 0.2),
  }));
  const on = (turn: number, long: number) => frame(...hub, turn)(long, 0);
  return {
    web: polygon([
      [hub[0], hub[1] + r * 0.05],
      ...all.map(({ turn, long }) => on(turn * 0.96, long * 0.3)),
    ]),
    // A hair leaves the stalk flat and bends up.
    hairs: all
      .map(
        ({ turn, long }) =>
          `M${at(...hub)}Q${at(...on(turn * 1.1, long * 0.5))} ${at(...on(turn, long))}`,
      )
      .join(""),
    stalk: `M${at(...hub)}L${at(0, r * 0.76)}`,
    grain: disc(0, r * 0.84, r * 0.075, r * 0.18),
  };
}
