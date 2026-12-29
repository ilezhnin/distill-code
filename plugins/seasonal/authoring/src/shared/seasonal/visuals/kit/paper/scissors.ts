/*
 * Scissors: pure functions that return path data, one string for a Sheet or a
 * lit and a shaded half for a Fold. Plants are in plants.ts, everything else that
 * people make in things.ts.
 *
 * One unit is one px and y grows downwards. What stands has the middle of its
 * foot at (x, base). What points somewhere has a `turn` in degrees, clockwise
 * from straight up, and its lit half always faces the top left.
 *
 * Every outline runs clockwise. So shapes joined with + are one sheet without a
 * seam, and cut() can make a hole of any of them.
 */

export type Point = readonly [x: number, y: number];

/** The two halves of a folded shape. */
export interface Folded {
  readonly lit: string;
  readonly shade: string;
}

/** A point on a line and the way the line runs there. */
export interface Place {
  readonly x: number;
  readonly y: number;
  readonly turn: number;
}

/** Fails on NaN: the browser would only drop the rest of the path. */
function number(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error(`Scissors: ${value} is not a place on the paper`);
  }
  return String(Math.round(value * 100) / 100);
}
export const at = (x: number, y: number) => `${number(x)} ${number(y)}`;

/** Points of a thing that stands at (x, y) and points towards `turn`: so far
 * along it, and so far across it to its right. */
export function frame(x: number, y: number, turn: number) {
  const angle = (turn * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  return (along: number, across: number): Point => [
    x + sin * along + cos * across,
    y - cos * along + sin * across,
  ];
}

/** Whether the left half of a thing with this turn faces the light. */
export function leftIsLit(turn: number): boolean {
  const angle = (turn * Math.PI) / 180;
  return Math.cos(angle) * 0.62 + Math.sin(angle) * 0.78 >= 0;
}

/** A folded shape from the left and the right half of a thing with this turn: the
 * one that faces the light becomes `lit`. */
export const halves = (turn: number, left: string, right: string): Folded =>
  leftIsLit(turn) ? { lit: left, shade: right } : { lit: right, shade: left };

/** Many folded shapes as one. */
export const join = (...parts: readonly Folded[]): Folded => ({
  lit: parts.map(({ lit }) => lit).join(""),
  shade: parts.map(({ shade }) => shade).join(""),
});

/** A line, a quadratic or a cubic curve as its points after the first one. */
interface Outline {
  readonly start: Point;
  readonly steps: readonly (readonly Point[])[];
}

function outlines(d: string): Outline[] {
  if (/[^MLQCZ\d\s.\-e]/.test(d)) {
    throw new Error(`Scissors read M, L, Q, C and Z only, not "${d}"`);
  }
  return d
    .split("M")
    .slice(1)
    .map((outline) => {
      const [start, ...steps] = outline.split(/(?=[LQC])/).map((step) => {
        const values = (step.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
        return values.flatMap((value, index) =>
          index % 2 ? [] : [[value, values[index + 1]] as Point],
        );
      });
      return { start: start[0], steps };
    });
}

const draw = ({ start, steps }: Outline) =>
  `M${at(...start)}${steps
    .map(
      (step) =>
        `${"LQC"[step.length - 1]}${step.map((point) => at(...point)).join(" ")}`,
    )
    .join("")}Z`;

function backwards({ start, steps }: Outline): Outline {
  const points = [start, ...steps.flat()].reverse();
  let next = 1;
  return {
    start: points[0],
    steps: [...steps].reverse().map(({ length }) => {
      next += length;
      return points.slice(next - length, next);
    }),
  };
}

/** Turns every outline that runs the other way. A mirrored half does. */
export function clockwise(d: string): string {
  return outlines(d)
    .map((outline) => {
      const points = [outline.start, ...outline.steps.flat()];
      const area = points.reduce((sum, [x, y], index) => {
        const [nextX, nextY] = points[(index + 1) % points.length];
        return sum + x * nextY - nextX * y;
      }, 0);
      return draw(area < 0 ? backwards(outline) : outline);
    })
    .join("");
}

/** Cuts holes into a sheet, each in the form of another shape. Two holes must not
 * overlap: the paper would be back where they do. */
export const cut = (sheet: string, ...holes: readonly string[]) =>
  sheet +
  holes
    .flatMap(outlines)
    .map((hole) => draw(backwards(hole)))
    .join("");

/** Straight cuts from point to point. `round` rounds the corners, in px. A point
 * with a third number has a radius of its own. */
export function polygon(
  points: readonly (Point | readonly [...Point, round: number])[],
  round = 0,
): string {
  const corners = points.map((point, index) => {
    const [x, y, radius = round] = point;
    if (!radius) return at(x, y);
    /** Where the corner begins on its way to a neighbour. */
    const towards = ([toX, toY]: readonly number[]) => {
      const length = Math.hypot(toX - x, toY - y) || 1;
      const share = Math.min(0.5, radius / length);
      return at(x + (toX - x) * share, y + (toY - y) * share);
    };
    const [before, after] = [
      points[(index + points.length - 1) % points.length],
      points[(index + 1) % points.length],
    ];
    return `${towards(before)}Q${at(x, y)} ${towards(after)}`;
  });
  return clockwise(`M${corners.join("L")}Z`);
}

/** An open smooth line through the points, for a Line. */
export function curve(points: readonly Point[]): string {
  const near = (index: number) =>
    points[Math.min(points.length - 1, Math.max(0, index))];
  let d = `M${at(...points[0])}`;
  for (let index = 1; index < points.length; index += 1) {
    const [x0, y0] = near(index - 2);
    const [x1, y1] = near(index - 1);
    const [x2, y2] = near(index);
    const [x3, y3] = near(index + 1);
    d += `C${at(x1 + (x2 - x0) / 6, y1 + (y2 - y0) / 6)} ${at(x2 - (x3 - x1) / 6, y2 - (y3 - y1) / 6)} ${at(x2, y2)}`;
  }
  return d;
}

/** Points close together on the line that curve() draws, `steps` for each of its
 * parts. */
export function smooth(points: readonly Point[], steps: number): Point[] {
  const line: Point[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const [a, b, c, d] = [-1, 0, 1, 2].map(
      (offset) =>
        points[Math.min(points.length - 1, Math.max(0, index + offset))],
    );
    for (let step = 0; step < steps; step += 1) {
      const t = step / steps;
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

/** Adds the way a line runs at each of its points. */
export const directed = (line: readonly Point[]): Place[] =>
  line.map(([x, y], index) => {
    const [ax, ay] = line[Math.max(0, index - 1)];
    const [bx, by] = line[Math.min(line.length - 1, index + 1)];
    return { x, y, turn: (Math.atan2(bx - ax, ay - by) * 180) / Math.PI };
  });

/** Places about `gap` px apart on the smooth line through the points, from its first
 * to its last one: for leaves, lights and stitches, and for strip(). */
export function trace(points: readonly Point[], gap = 4): Place[] {
  const line = smooth(points, 24);
  const way = [0];
  for (let index = 1; index < line.length; index += 1) {
    const [[ax, ay], [bx, by]] = [line[index - 1], line[index]];
    way.push(way[index - 1] + Math.hypot(bx - ax, by - ay));
  }
  const length = way[way.length - 1];
  const count = Math.max(1, Math.round(length / gap));
  let next = 1;
  return directed(
    Array.from({ length: count + 1 }, (_, step): Point => {
      const far = (length * step) / count;
      while (next < line.length - 1 && way[next] < far) next += 1;
      const share = (far - way[next - 1]) / (way[next] - way[next - 1] || 1);
      const [[ax, ay], [bx, by]] = [line[next - 1], line[next]];
      return [ax + (bx - ax) * share, ay + (by - ay) * share];
    }),
  );
}

/** A strip of paper along the places: a ribbon, a stalk, a stave. `width` in px, or
 * a function of the way from 0 to 1. */
export function strip(
  places: readonly Place[],
  width: number | ((share: number) => number),
): string {
  const side = (hand: number) =>
    places.map(({ x, y, turn }, index) => {
      const share = index / (places.length - 1);
      const wide = typeof width === "number" ? width : width(share);
      return frame(x, y, turn)(0, (hand * wide) / 2);
    });
  return clockwise(`${curve(side(-1))}L${curve(side(1).reverse()).slice(1)}Z`);
}

/** Ground: a smooth crest through the points, from the left to the right, and
 * everything below it down to `floor`. */
export function hill(crest: readonly Point[], floor: number): string {
  const [left, right] = [crest[0][0], (crest.at(-1) as Point)[0]];
  return clockwise(`${curve(crest)}L${at(right, floor)}L${at(left, floor)}Z`);
}

/** A circle or an ellipse: a berry, a moon, a hole. */
export function disc(x: number, y: number, rx: number, ry = rx): string {
  const [kx, ky] = [rx * 0.5523, ry * 0.5523];
  return `M${at(x - rx, y)}C${at(x - rx, y - ky)} ${at(x - kx, y - ry)} ${at(x, y - ry)}C${at(x + kx, y - ry)} ${at(x + rx, y - ky)} ${at(x + rx, y)}C${at(x + rx, y + ky)} ${at(x + kx, y + ry)} ${at(x, y + ry)}C${at(x - kx, y + ry)} ${at(x - rx, y + ky)} ${at(x - rx, y)}Z`;
}

/** A thread or a rope between two points that hangs through by `sag` px, and the
 * places on it where things hang, from 0 at the start to 1 at the end. */
export function rope(
  [x0, y0]: Point,
  [x1, y1]: Point,
  sag: number,
): { readonly d: string; at(share: number): Place } {
  const [mx, my] = [(x0 + x1) / 2, (y0 + y1) / 2 + sag * 2];
  return {
    d: `M${at(x0, y0)}Q${at(mx, my)} ${at(x1, y1)}`,
    at(share) {
      const rest = 1 - share;
      const dx = rest * (mx - x0) + share * (x1 - mx);
      const dy = rest * (my - y0) + share * (y1 - my);
      return {
        x: rest ** 2 * x0 + 2 * rest * share * mx + share ** 2 * x1,
        y: rest ** 2 * y0 + 2 * rest * share * my + share ** 2 * y1,
        turn: (Math.atan2(dx, -dy) * 180) / Math.PI,
      };
    },
  };
}
