// Cherry flowers and everything else that this occasion cuts out of paper.
import {
  at,
  clockwise,
  cloud,
  curve,
  type Folded,
  frame,
  halves,
  join,
  type Place,
  type Point,
  seededRandom,
  strip,
  trace,
} from "../../kit";

/** Moves every point of a path. The move must not mirror it. */
export const moved = (d: string, move: (x: number, y: number) => Point) =>
  d.replace(/(-?[\d.]+(?:e-?\d+)?) (-?[\d.]+(?:e-?\d+)?)/g, (_, x, y) =>
    at(...move(Number(x), Number(y))),
  );

const each = (
  { lit, shade }: Folded,
  change: (d: string) => string,
): Folded => ({ lit: change(lit), shade: change(shade) });

export interface Flower {
  readonly x?: number;
  readonly y?: number;
  readonly r: number;
  readonly turn?: number;
  /** The way it looks when it does not look at us, in degrees, and how much of its
   * depth is left: 1 from the front, 0.4 almost from the side. */
  readonly away?: number;
  readonly flat?: number;
}

/** A flower lies in its own plane: pressed together along the way it looks. */
function press(d: string, { x = 0, y = 0, away = 0, flat = 1 }: Flower) {
  if (flat === 1) return d;
  const angle = (away * Math.PI) / 180;
  const [ax, ay] = [Math.sin(angle), -Math.cos(angle)];
  return moved(d, (px, py) => {
    const [dx, dy] = [px - x, py - y];
    const lost = (dx * ax + dy * ay) * (1 - flat);
    return [px - ax * lost, py - ay * lost];
  });
}

/** One broad petal of a cherry: narrow at the heart, round, and notched. */
export function cherryPetal({
  x = 0,
  y = 0,
  turn = 0,
  length,
  width = length * 0.88,
  notch = 0.15,
}: {
  readonly x?: number;
  readonly y?: number;
  readonly turn?: number;
  readonly length: number;
  readonly width?: number;
  readonly notch?: number;
}): Folded {
  const place = frame(x, y, turn);
  const half = (side: number) => {
    const p = (along: number, across: number) =>
      at(...place(along * length, (side * across * width) / 2));
    return clockwise(
      `M${p(0.04, 0)}C${p(0.12, 0.42)} ${p(0.32, 1)} ${p(0.64, 1)}C${p(0.84, 1)} ${p(0.98, 0.62)} ${p(1, 0.2)}L${p(1 - notch, 0)}Z`,
    );
  };
  return halves(turn, half(-1), half(1));
}

/** An open cherry blossom. */
export function cherry(flower: Flower): Folded {
  const { x = 0, y = 0, r, turn = 0 } = flower;
  const open = join(
    ...[0, 72, 144, 216, 288].map((step) =>
      cherryPetal({ x, y, turn: (turn + step + 360) % 360, length: r }),
    ),
  );
  return each(open, (d) => press(d, flower));
}

/** The red star in the middle of a blossom, between its petals. */
export function heart(flower: Flower): string {
  const { x = 0, y = 0, r, turn = 0 } = flower;
  const place = (degrees: number, far: number) =>
    at(...frame(x, y, turn + degrees)(far * r, 0));
  let d = "";
  for (let step = 0; step < 5; step += 1) {
    const own = step * 72 + 36;
    d += `${step ? "L" : "M"}${place(own - 36, 0.1)}Q${place(own - 9, 0.13)} ${place(own, 0.36)}Q${place(own + 9, 0.13)} ${place(own + 36, 0.1)}`;
  }
  return press(clockwise(`${d}Z`), flower);
}

/** Its stamens as one line, and the grains of pollen on them. */
export function stamens(
  flower: Flower,
  count = 9,
): { readonly threads: string; readonly grains: string } {
  const { x = 0, y = 0, r, turn = 0 } = flower;
  const random = seededRandom(`${x}/${y}/${r}`);
  let threads = "";
  let grains = "";
  for (let step = 0; step < count; step += 1) {
    const place = frame(x, y, turn + (step * 360) / count + random() * 16);
    const far = r * (0.34 + random() * 0.16);
    const [gx, gy] = place(far, 0);
    threads += `M${at(...place(r * 0.08, 0))}L${at(gx, gy)}`;
    grains += dot(gx, gy, Math.max(0.42, r * 0.052));
  }
  return { threads: press(threads, flower), grains: press(grains, flower) };
}

const dot = (x: number, y: number, r: number) =>
  `M${at(x - r, y)}Q${at(x - r, y - r)} ${at(x, y - r)}Q${at(x + r, y - r)} ${at(x + r, y)}Q${at(x + r, y + r)} ${at(x, y + r)}Q${at(x - r, y + r)} ${at(x - r, y)}Z`;

/** A bud on its stalk's end, `turn` is the way it points. */
export function bud({
  x = 0,
  y = 0,
  turn = 180,
  length,
}: {
  readonly x?: number;
  readonly y?: number;
  readonly turn?: number;
  readonly length: number;
}): { readonly petals: Folded; readonly cup: string } {
  const place = frame(x, y, turn);
  const wide = length * 0.62;
  const p = (along: number, across: number) =>
    at(...place(along * length, (across * wide) / 2));
  const half = (side: number) =>
    clockwise(
      `M${p(0.14, 0)}C${p(0.2, side * 0.9)} ${p(0.55, side * 1.24)} ${p(0.76, side * 0.8)}Q${p(0.92, side * 0.44)} ${p(1, 0)}Z`,
    );
  return {
    petals: halves(turn, half(-1), half(1)),
    cup: clockwise(
      `M${p(-0.12, -0.24)}L${p(-0.12, 0.24)}Q${p(0.1, 0.5)} ${p(0.44, 0.74)}Q${p(0.3, 0.3)} ${p(0.34, 0)}Q${p(0.3, -0.3)} ${p(0.44, -0.74)}Q${p(0.1, -0.5)} ${p(-0.12, -0.24)}Z`,
    ),
  };
}

/** Mist as painted screens show it: level bars with round ends, `[from, to, y, thick]`.
 * They touch each other in steps and make one cloud. Apart they read as rods. */
export function mist(
  bars: readonly (readonly [
    from: number,
    to: number,
    y: number,
    thick: number,
  ])[],
): string {
  return bars
    .map(([from, to, y, thick]) => {
      const r = thick / 2;
      const k = r * 0.5523;
      return `M${at(from + r, y - r)}L${at(to - r, y - r)}C${at(to - r + k, y - r)} ${at(to, y - k)} ${at(to, y)}C${at(to, y + k)} ${at(to - r + k, y + r)} ${at(to - r, y + r)}L${at(from + r, y + r)}C${at(from + r - k, y + r)} ${at(from, y + k)} ${at(from, y)}C${at(from, y - k)} ${at(from + r - k, y - r)} ${at(from + r, y - r)}Z`;
    })
    .join("");
}

export interface Limb {
  readonly line: readonly Point[];
  readonly thick: number;
  readonly thin: number;
  /** Shares of its length where it swells: there a twig leaves it. */
  readonly knots?: readonly number[];
}

/** Old wood. It loses its width in steps and swells where a twig leaves it. */
export function wood({ line, thick, thin, knots = [] }: Limb): {
  readonly d: string;
  /** The side that looks away from the light. */
  readonly under: string;
  /** The short cross marks of a cherry's bark. */
  readonly marks: string;
  readonly at: (share: number) => Place;
} {
  const places = trace(line, 3);
  const random = seededRandom(`${thick}/${line.length}`);
  const rough = places.map(() => random() - 0.5);
  const width = (share: number) => {
    const swell = knots.reduce(
      (sum, knot) => sum + Math.max(0, 1 - Math.abs(share - knot) / 0.035),
      0,
    );
    const index = Math.round(share * (places.length - 1));
    return (
      (thick + (thin - thick) * share ** 0.72) *
        (1 + 0.16 * Math.min(1, swell) + 0.09 * rough[index]) +
      0.2
    );
  };
  const low = places.map(({ x, y, turn }, index) => {
    const here = width(index / (places.length - 1));
    return { x: x + here * 0.07, y: y + here * 0.23, turn };
  });
  let marks = "";
  places.forEach(({ x, y, turn }, index) => {
    const here = width(index / (places.length - 1));
    if (here < 4 || index % 2 || random() < 0.3) return;
    const place = frame(x, y, turn);
    const from = (random() - 0.62) * here * 0.62;
    const to = from + here * (0.16 + random() * 0.24);
    marks += `M${at(...place(0, from))}L${at(...place(random() * 0.8, Math.min(to, here * 0.4)))}`;
  });
  return {
    d: strip(places, width),
    under: strip(low, (share) => width(share) * 0.5),
    marks,
    at: (share) => places[Math.round(share * (places.length - 1))],
  };
}

/** A blossom of 2 to 5 px, cut in one piece. */
export function floret(x: number, y: number, r: number, turn: number): string {
  let d = "";
  for (let step = 0; step < 5; step += 1) {
    const p = (degrees: number, far: number) =>
      at(...frame(x, y, turn + step * 72 + degrees)(far * r, 0));
    d += `${step ? "L" : "M"}${p(-36, 0.44)}Q${p(-36, 0.94)} ${p(-11, 1)}L${p(0, 0.8)}L${p(11, 1)}Q${p(36, 0.94)} ${p(36, 0.44)}`;
  }
  return `${d}Z`;
}

/** Florets in three lights: those that look away from the lamp, most of them, and
 * those that catch it. */
type Shower = readonly [away: string, most: string, bright: string];

/** One twig that hangs from a weeping cherry, and where it begins. */
interface Strand {
  readonly from: Point;
  readonly twig: string;
  readonly florets: Shower;
}

interface Tree {
  readonly x: number;
  readonly base: number;
  readonly width: number;
  readonly height: number;
  readonly seed: string;
}

/** A cherry in the haze across the water: only clouds of pink on a stem. */
export function crown({ x, base, width, height, seed }: Tree) {
  const random = seededRandom(seed);
  const puff = (
    dx: number,
    up: number,
    wide: number,
    high: number,
    bumps: number,
  ) =>
    cloud({
      x: x + dx * width,
      y: base - up * height,
      width: wide * width,
      height: high * height,
      bumps,
      seed: `${seed}${dx}${up}`,
    });
  const thick = Math.max(1.2, width * 0.045);
  let light = "";
  for (let index = 0; index < width / 2.6; index += 1) {
    const angle = random() * Math.PI * 2;
    const far = Math.sqrt(random());
    light += floret(
      x + Math.cos(angle) * far * width * 0.4 - width * 0.04,
      base - height * 0.68 + Math.sin(angle) * far * height * 0.22,
      1.3 + random() * 0.8,
      random() * 72,
    );
  }
  return {
    trunk: strip(
      trace(
        [
          [x - width * 0.02, base + 1],
          [x + width * 0.03, base - height * 0.22],
          [x - width * 0.03, base - height * 0.5],
        ],
        3,
      ),
      (share) => thick * (1.2 - share * 0.6),
    ),
    puffs:
      puff(0.02, 0.84, 0.56, 0.36, 7) +
      puff(-0.24, 0.58, 0.54, 0.34, 7) +
      puff(0.24, 0.56, 0.5, 0.32, 7) +
      puff(-0.03, 0.72, 0.7, 0.44, 8),
    light,
  };
}

/** A weeping cherry of the garden, near enough to count its bunches. `r` is the size
 * of a floret, `hang` how far down its twigs come. */
export function weeper({
  x,
  base,
  width,
  height,
  seed,
  r = 2.9,
  hang = 1,
}: Tree & { readonly r?: number; readonly hang?: number }): {
  readonly limbs: string;
  readonly under: string;
  readonly florets: Shower;
  /** Its hanging twigs from left to right. The wind has them. */
  readonly strands: readonly Strand[];
} {
  const random = seededRandom(seed);
  const p = (dx: number, up: number): Point => [
    x + dx * width,
    base - up * height,
  ];
  const thick = Math.max(1.6, width * 0.075);
  const thin = Math.max(0.5, thick * 0.2);
  const grown = [
    wood({
      line: [
        p(0.06, -0.02),
        p(0.02, 0.18),
        p(0.07, 0.36),
        p(0, 0.56),
        p(-0.1, 0.74),
      ],
      thick,
      thin,
    }),
    wood({
      line: [p(0.05, 0.34), p(-0.1, 0.52), p(-0.26, 0.64), p(-0.42, 0.6)],
      thick: thick * 0.6,
      thin,
    }),
    wood({
      line: [p(0.05, 0.4), p(0.18, 0.58), p(0.32, 0.68), p(0.45, 0.62)],
      thick: thick * 0.6,
      thin,
    }),
  ];
  const florets: [string, string, string] = ["", "", ""];
  /** Where a floret lies on the crown tells how much light it gets. */
  const put = (
    shower: [string, string, string],
    px: number,
    py: number,
    size: number,
    tilt: number,
  ) => {
    const light = tilt + (random() - 0.5) * 0.7;
    shower[light < -0.22 ? 0 : light < 0.34 ? 1 : 2] += floret(
      px,
      py,
      size,
      random() * 72,
    );
  };
  // Four boughs full of flowers, `[across, up, half width, half height]`.
  for (const [dx, up, rx, ry] of [
    [-0.05, 0.86, 0.27, 0.13],
    [-0.27, 0.7, 0.23, 0.12],
    [0.24, 0.74, 0.26, 0.13],
    [0.02, 0.66, 0.2, 0.08],
  ] as const) {
    const count = Math.round((rx * width * ry * height * 1.56) / r ** 2);
    for (let index = 0; index < count; index += 1) {
      const angle = random() * Math.PI * 2;
      const far = Math.sqrt(random());
      const [ox, oy] = [Math.cos(angle) * far, Math.sin(angle) * far];
      const [px, py] = p(dx + ox * rx, up - oy * ry);
      put(florets, px, py, r * (0.8 + random() * 0.4), -ox * 0.5 - oy * 0.95);
    }
  }
  const strands: Strand[] = [];
  for (const [dx, up, long] of [
    [-0.47, 0.66, 0.42],
    [-0.38, 0.62, 0.3],
    [-0.27, 0.62, 0.44],
    [-0.15, 0.6, 0.24],
    [0.18, 0.62, 0.26],
    [0.29, 0.66, 0.38],
    [0.4, 0.68, 0.3],
    [0.48, 0.66, 0.44],
  ] as const) {
    const sway = (random() - 0.5) * 0.03;
    const far = long * hang;
    const line = [
      p(dx, up),
      p(dx - 0.015, up - far * 0.4),
      p(dx + sway, up - far),
    ];
    const own: [string, string, string] = ["", "", ""];
    trace(line, r * 1.24).forEach(({ x: px, y: py }, index, { length }) => {
      const share = index / length;
      if (random() < share * 0.45) return;
      put(
        own,
        px + (random() - 0.5) * r * 1.5,
        py,
        r * (0.86 - share * 0.38) * (0.85 + random() * 0.3),
        0.5 - share * 0.9,
      );
    });
    strands.push({ from: line[0], twig: curve(line), florets: own });
  }
  return {
    limbs: grown.map(({ d }) => d).join(""),
    under: grown.map(({ under }) => under).join(""),
    florets,
    strands,
  };
}

/** Petals that have come down and lie flat. `place` tells where the middle of the next
 * one is. */
export function lying(
  seed: string,
  count: number,
  length: readonly [least: number, most: number],
  place: (random: () => number, index: number) => Point,
): Folded {
  const random = seededRandom(seed);
  return join(
    ...Array.from({ length: count }, (_, index) => {
      const [x, y] = place(random, index);
      const turn = random() * 360;
      const long = length[0] + random() * (length[1] - length[0]);
      const [heartX, heartY] = frame(x, y, turn)(-long / 2, 0);
      return each(
        cherryPetal({ x: heartX, y: heartY, turn, length: long }),
        (d) => moved(d, (px, py) => [px, y + (py - y) * 0.55]),
      );
    }),
  );
}

/** A sheet with a few smooth sides: each list of points is one side, and the corners
 * between them stay sharp. */
export const curved = (...sides: readonly (readonly Point[])[]) =>
  clockwise(
    `${sides
      .map((side, index) => {
        const line = curve(side);
        return index ? `L${line.slice(1)}` : line;
      })
      .join("")}Z`,
  );
