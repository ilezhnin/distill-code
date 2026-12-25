// The gear of a night on the hill, at any size: the set piece draws it large and the
// trim draws it small.
import {
  clockwise,
  disc,
  type Folded,
  frame,
  halves,
  join,
  type Point,
  polygon,
} from "../../kit";

/** A folded tube along a line, from piece to piece `[from, to, half its width]`. */
export function tube(
  x: number,
  y: number,
  turn: number,
  pieces: readonly (readonly [from: number, to: number, half: number])[],
): Folded {
  const on = frame(x, y, turn);
  const side = (hand: number) =>
    pieces
      .map(([from, to, half]) =>
        clockwise(
          polygon([
            on(from, 0),
            on(to, 0),
            on(to, half * hand),
            on(from, half * hand),
          ]),
        ),
      )
      .join("");
  return halves(turn, side(-1), side(1));
}

export interface Telescope {
  readonly legs: string;
  readonly tube: Folded;
  readonly pin: string;
}

/** A telescope on three legs. `size` is the height of the pin its tube turns on. */
export function telescope({
  x,
  base,
  size,
  turn = -48,
}: {
  x: number;
  base: number;
  size: number;
  turn?: number;
}): Telescope {
  const unit = size / 27;
  const top = base - size;
  const leg = (dx: number) =>
    polygon([
      [x - 1.2 * unit, top],
      [x + 1.2 * unit, top],
      [x + (dx + 0.9) * unit, base],
      [x + (dx - 0.9) * unit, base],
    ]);
  return {
    legs: leg(-11) + leg(1) + leg(11),
    tube: scopeTube(x, top, unit, turn),
    pin: disc(x, top, 2 * unit),
  };
}
const scopeTube = (x: number, y: number, unit: number, turn: number) =>
  tube(
    x,
    y,
    turn,
    (
      [
        [-13, 20, 3.6],
        [15, 24, 4.8],
        [-19, -12, 2],
      ] as const
    ).map(([from, to, half]) => [from * unit, to * unit, half * unit]),
  );

/** A tent of two folded sheets: the open gable and the side that glows. `size` is
 * its height, `x` the middle of the gable. */
export function tent({
  x,
  base,
  size,
}: {
  x: number;
  base: number;
  size: number;
}) {
  const unit = size / 32;
  const at = (dx: number, dy: number): Point => [
    x + dx * unit,
    base + dy * unit,
  ];
  const p = (dx: number, dy: number) =>
    at(dx, dy)
      .map((value) => value.toFixed(2))
      .join(" ");
  return {
    side: polygon([at(1, -32), at(34, -30), at(49, -3), at(20, 0)]),
    gable: polygon([at(1, -32), at(20, 0), at(-19, 1)]),
    door: `M${p(1, -27)}Q${p(2, -10)} ${p(9, 0)}L${p(-7, 0.6)}Q${p(-1, -10)} ${p(1, -27)}Z`,
  };
}

/** A camping lantern, `size` high: a cap with a handle, glass and a foot. */
export function lamp({
  x,
  base,
  size,
}: {
  x: number;
  base: number;
  size: number;
}) {
  const unit = size / 10;
  const box = (half: number, from: number, to: number, round: number) =>
    polygon(
      [
        [x - half * unit, base - to * unit],
        [x + half * unit, base - to * unit],
        [x + half * unit, base - from * unit],
        [x - half * unit, base - from * unit],
      ],
      round * unit,
    );
  return {
    glass: box(2.3, 1.4, 7.4, 0.9),
    metal: box(3, 0, 1.9, 0.6) + box(2.7, 7, 8.6, 0.8) + box(1, 8.4, 10, 0.5),
  };
}

/** The seams of a dome from its left side, -90, to its right one, 90, and the tone of
 * the skin behind each. The opening lies between OPEN[0] and OPEN[1]. */
const SEAMS = [-90, -73, -56, -24, -2, 20, 43, 67, 90];
const SKIN = [1, 1, 1, 2, 2, 3, 4, 5];
const OPEN = [-56, -24] as const;
/** A dome that opens to the upper left. `x` is the middle of its foot. */
export function dome({ x, base, r }: { x: number; base: number; r: number }) {
  /** A point on a seam. `up` runs from the foot, 0, to the pole, 1. */
  const seam = (turn: number, up: number): Point => {
    const [across, level] = [(turn * Math.PI) / 180, (up * Math.PI) / 2];
    return [
      x + Math.sin(across) * Math.cos(level) * r,
      base +
        (Math.cos(across) * Math.cos(level) * 0.081 - Math.sin(level) * 0.97) *
          r,
    ];
  };
  const gore = (from: number, to: number, low = 0) => {
    const side = (turn: number) =>
      Array.from({ length: 9 }, (_, step) =>
        seam(turn, low + ((1 - low) * step) / 8),
      );
    const foot = Array.from({ length: 4 }, (_, step) =>
      seam(to + ((from - to) * (step + 1)) / 5, low),
    );
    return polygon([...side(from), ...side(to).reverse(), ...foot]);
  };
  return {
    skin: SKIN.map((tone, index) => ({
      tone: `dome${tone}`,
      d: gore(SEAMS[index], SEAMS[index + 1]),
    })),
    slit: gore(...OPEN, 0.14),
    /** They stand open beside the slit. */
    shutters: {
      near: gore(OPEN[1], OPEN[1] + 9, 0.11),
      far: gore(OPEN[0] - 8, OPEN[0], 0.11),
    },
  };
}

/** Half of a crescent moon is lit by the lamp of the picture. */
export function crescent({
  x,
  y,
  r,
  turn = 0,
}: {
  x: number;
  y: number;
  r: number;
  turn?: number;
}): Folded {
  const on = frame(x, y, turn);
  const p = (along: number, across: number) =>
    on(along * r, across * r)
      .map((value) => value.toFixed(2))
      .join(" ");
  // From horn to horn: the outside, the fold and the inside of the sickle.
  const outside = `C${p(0.9, -1.08)} ${p(-0.9, -1.08)} ${p(-0.86, 0.42)}`;
  const fold = `C${p(-0.62, -0.76)} ${p(0.62, -0.76)} ${p(0.86, 0.42)}`;
  const inside = `C${p(-0.34, -0.42)} ${p(0.34, -0.42)} ${p(0.86, 0.42)}`;
  const foldBack = `C${p(0.62, -0.76)} ${p(-0.62, -0.76)} ${p(-0.86, 0.42)}`;
  return {
    lit: clockwise(`M${p(0.86, 0.42)}${outside}${fold}Z`),
    shade: clockwise(`M${p(0.86, 0.42)}${foldBack}${inside}Z`),
  };
}

/** A shooting star: three tapering strips that end behind it. */
export const tail = (
  x: number,
  y: number,
  turn: number,
  strips: readonly (readonly [across: number, length: number, half: number])[],
): Folded =>
  join(
    ...strips.map(([across, length, half]) => {
      const on = frame(x, y, turn);
      const side = (hand: number) =>
        clockwise(
          polygon([
            on(0, across),
            on(length, across * 1.7),
            on(0, across + half * hand),
          ]),
        );
      return halves(turn, side(-1), side(1));
    }),
  );
