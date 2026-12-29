// Trees, leaves and blossoms cut from paper. The rules are in scissors.ts.
import { seededRandom } from "../field";
import {
  at,
  clockwise,
  directed,
  type Folded,
  frame,
  halves,
  join,
  type Place,
  type Point,
  smooth,
  strip,
} from "./scissors";

export interface Tree {
  readonly x: number;
  readonly base: number;
  readonly height: number;
  readonly width: number;
  readonly tiers?: number;
}

/** A fir in one piece: far away, on a rim, or right in front. Holds from 10 px. */
export function fir({ x, base, height, width, tiers = 3 }: Tree): string {
  const crown = base - height;
  // The right side from the top down: out to a tip, back in under the tier.
  const side: Point[] = [[0, crown]];
  for (let tier = 1; tier <= tiers; tier += 1) {
    const share = tier / tiers;
    const hem = crown + height * 0.93 * (0.12 + 0.88 * share);
    const half = (width / 2) * (0.34 + 0.66 * share);
    side.push([half, hem]);
    if (tier < tiers) side.push([half * 0.46, hem - height * 0.035]);
  }
  /** One flank of a tier hangs through a little. */
  const flank = (upper: Point, tip: Point, mirror: number) =>
    at(
      x + mirror * (upper[0] + (tip[0] - upper[0]) * 0.32),
      upper[1] + (tip[1] - upper[1]) * 0.62,
    );
  const point = ([dx, y]: Point, mirror: number) => at(x + mirror * dx, y);
  let d = `M${at(x, crown)}`;
  for (let index = 1; index < side.length; index += 1) {
    d +=
      index % 2
        ? `Q${flank(side[index - 1], side[index], 1)} ${point(side[index], 1)}`
        : `L${point(side[index], 1)}`;
  }
  const [, foot] = side[side.length - 1];
  const trunk = Math.max(0.7, width * 0.06);
  d += `L${at(x + trunk, foot - 0.6)}L${at(x + trunk, base)}L${at(x - trunk, base)}L${at(x - trunk, foot - 0.6)}L${point(side[side.length - 1], -1)}`;
  for (let index = side.length - 1; index > 0; index -= 1) {
    d +=
      index % 2
        ? `Q${flank(side[index - 1], side[index], -1)} ${point(side[index - 1], -1)}`
        : `L${point(side[index - 1], -1)}`;
  }
  return `${d}Z`;
}

/** Points for each part of a bough's line. */
const STEPS = 7;

/** Wood loses more of its width near the foot than near the end. */
const taper = (line: readonly Place[], thick: number, thin: number) =>
  strip(line, (share) => thick + (thin - thick) * share ** 0.8);

export interface Bough {
  readonly d: string;
  /** Where leaves, buds and blossoms sit: the ends of the twigs and, last, of the
   * bough itself. */
  readonly tips: readonly Place[];
}

/**
 * A bough along the points, from `thick` px at its foot to `thin` at its end.
 * `twigs` of them leave it to both sides in turn, `reach` px long in the middle.
 */
export function bough({
  line,
  thick,
  thin,
  twigs = 0,
  reach = 20,
  seed = "bough",
}: {
  readonly line: readonly Point[];
  readonly thick: number;
  readonly thin: number;
  readonly twigs?: number;
  readonly reach?: number;
  readonly seed?: string;
}): Bough {
  const random = seededRandom(seed);
  const places = directed(smooth(line, STEPS));
  const parts: string[] = [];
  const tips: Place[] = [];
  for (let twig = 0; twig < twigs; twig += 1) {
    const share = 0.24 + (0.62 * (twig + random() * 0.7)) / twigs;
    const root = places[Math.round(share * (places.length - 1))];
    const side = twig % 2 ? 1 : -1;
    const turn = root.turn + side * (34 + random() * 22);
    const length = reach * (0.7 + random() * 0.6) * (1.15 - share * 0.5);
    const place = frame(root.x, root.y, turn);
    // It leaves the bough steeply and bends back along it.
    const bend: Point[] = [
      [root.x, root.y],
      place(length * 0.5, -side * length * 0.05),
      place(length, -side * length * 0.22),
    ];
    const grown = directed(smooth(bend, STEPS));
    const width = thin + (thick - thin) * (1 - share) * 0.5;
    parts.push(taper(grown, width, Math.min(thin, width * 0.6)));
    tips.push(grown[grown.length - 1]);
  }
  // The bough lies last over the feet of its twigs, so no blunt end shows.
  return {
    d: parts.join("") + taper(places, thick, thin),
    tips: [...tips, places[places.length - 1]],
  };
}

/** A tuft of blades, reeds or straw. `lean` bends all of them, -1 to 1. */
export function grass({
  x,
  base,
  width,
  height,
  blades = 5,
  thick = 1.6,
  lean = 0,
  seed = "grass",
}: {
  readonly x: number;
  readonly base: number;
  readonly width: number;
  readonly height: number;
  readonly blades?: number;
  /** Width of a blade at its foot in px. */
  readonly thick?: number;
  readonly lean?: number;
  readonly seed?: string;
}): string {
  const random = seededRandom(seed);
  return Array.from({ length: blades }, (_, blade) => {
    const out = blades === 1 ? 0 : (blade / (blades - 1)) * 2 - 1;
    const foot = x + out * width * 0.2;
    const tall = height * (1 - 0.42 * Math.abs(out)) * (0.8 + random() * 0.2);
    const tip = x + (out * 0.5 + lean * 0.5 + (random() - 0.5) * 0.2) * width;
    // It rises from the ground and bends over near its end.
    const bend = [foot + (tip - foot) * 0.18, base - tall * 0.72] as const;
    return `M${at(foot - thick / 2, base)}Q${at(bend[0] - thick * 0.45, bend[1])} ${at(tip, base - tall)}Q${at(bend[0] + thick * 0.45, bend[1] + thick)} ${at(foot + thick / 2, base)}Z`;
  }).join("");
}

export interface Growing {
  /** Where it grows from, 0 0 without a value. */
  readonly x?: number;
  readonly y?: number;
  readonly turn?: number;
}

/**
 * A leaf folded along its rib. `belly` is the place of its widest part, 0.2 for
 * bamboo and 0.6 for a round one. With `teeth` it is notched on both sides, `deep`
 * of its width: a fir sprig, a fern, a nettle. Holds from 8 px.
 */
export function leaf({
  x = 0,
  y = 0,
  turn = 0,
  length,
  width,
  belly = 0.4,
  teeth = 0,
  deep = 0.55,
}: Growing & {
  readonly length: number;
  readonly width: number;
  readonly belly?: number;
  readonly teeth?: number;
  readonly deep?: number;
}): Folded {
  const place = frame(x, y, turn);
  const half = (side: number) => {
    const p = (along: number, across: number) =>
      at(...place(along * length, (side * across * width) / 2));
    if (!teeth) {
      const tip = 1 - belly;
      return clockwise(
        `M${p(0, 0)}C${p(belly * 0.2, 0.75)} ${p(belly * 0.6, 1)} ${p(belly, 1)}C${p(belly + tip * 0.42, 1)} ${p(belly + tip * 0.74, 0.36)} ${p(1, 0)}Z`,
      );
    }
    // Widest at the belly, narrow at the stalk and pointed at the end.
    const wide = (along: number) =>
      along < belly
        ? 0.42 + 0.58 * Math.sin((Math.PI / 2) * (along / belly))
        : Math.cos((Math.PI / 2) * ((along - belly) / (1 - belly))) ** 0.7;
    let d = `M${p(0, 0)}`;
    for (let tooth = 0; tooth < teeth; tooth += 1) {
      const [from, to] = [tooth / teeth, (tooth + 1) / teeth];
      d += `L${p(from + 0.1 / teeth, wide(from) * (1 - deep))}L${p(to, wide(to))}`;
    }
    return clockwise(`${d}L${p(1, 0)}Z`);
  };
  return halves(turn, half(-1), half(1));
}

/** One petal folded along its middle, with a notch in its end: 0 for none, 0.16
 * for cherry, 0.3 for a clover leaf. */
export function petal({
  x = 0,
  y = 0,
  turn = 0,
  length,
  width,
  notch = 0.16,
}: Growing & {
  readonly length: number;
  readonly width: number;
  readonly notch?: number;
}): Folded {
  const place = frame(x, y, turn);
  const wide = width / 0.6;
  const half = (side: number) => {
    const p = (along: number, across: number) =>
      at(...place(along * length, side * across * wide));
    return clockwise(
      `M${p(0.06, 0)}C${p(0.2, 0.24)} ${p(0.6, 0.45)} ${p(0.98, 0.06 + notch * 0.7)}L${p(1 - notch, 0)}Z`,
    );
  };
  return halves(turn, half(-1), half(1));
}

/** An open blossom of folded petals: five for cherry, a dozen narrow ones for a
 * daisy. Holds from 6 px. Its heart is a disc of yours. */
export function blossom({
  x = 0,
  y = 0,
  turn = 0,
  r,
  petals = 5,
  width = petals > 6 ? (r * 5) / petals : r * 0.6 * (5 / petals),
  notch,
}: Growing & {
  readonly r: number;
  readonly petals?: number;
  readonly width?: number;
  readonly notch?: number;
}): Folded {
  return join(
    ...Array.from({ length: petals }, (_, index) =>
      petal({
        x,
        y,
        turn: (turn + (360 / petals) * index) % 360,
        length: r,
        width,
        notch,
      }),
    ),
  );
}
