// Bamboo cut from paper: canes in joints and leaves that droop. As in the kit one
// unit is one px, a `turn` counts clockwise from straight up, every outline runs
// clockwise and the lit half faces the top left.
import {
  curve,
  type Folded,
  type Place,
  type Point,
  seededRandom,
} from "../../kit";

const number = (value: number) => Math.round(value * 100) / 100;
const at = ([x, y]: Point) => `${number(x)} ${number(y)}`;

/** Points around (x, y) as seen by a thing that points towards `turn`. */
function frame(x: number, y: number, turn: number) {
  const angle = (turn * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  return (along: number, across: number): Point => [
    x + sin * along + cos * across,
    y - cos * along + sin * across,
  ];
}
const leftIsLit = (turn: number) => {
  const angle = (turn * Math.PI) / 180;
  return Math.cos(angle) * 0.62 + Math.sin(angle) * 0.78 >= 0;
};
const fold = (turn: number, left: string, right: string): Folded =>
  leftIsLit(turn) ? { lit: left, shade: right } : { lit: right, shade: left };
export const join = (...parts: readonly Folded[]): Folded => ({
  lit: parts.map(({ lit }) => lit).join(""),
  shade: parts.map(({ shade }) => shade).join(""),
});

/** Many places along a smooth line, each with its distance from the start. */
function trace(line: readonly Point[]) {
  const steps = 18;
  const near = (index: number) =>
    line[Math.min(line.length - 1, Math.max(0, index))];
  const points: Point[] = [line[0]];
  for (let index = 1; index < line.length; index += 1) {
    const [a, b, c, d] = [-2, -1, 0, 1].map((offset) => near(index + offset));
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      const [x, y] = ([0, 1] as const).map(
        (axis) =>
          0.5 *
          (2 * b[axis] +
            (c[axis] - a[axis]) * t +
            (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t ** 2 +
            (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t ** 3),
      );
      points.push([x, y]);
    }
  }
  const way = [0];
  for (let index = 1; index < points.length; index += 1) {
    const [[ax, ay], [bx, by]] = [points[index - 1], points[index]];
    way.push(way[index - 1] + Math.hypot(bx - ax, by - ay));
  }
  const length = way[way.length - 1];
  const place = (distance: number): Place => {
    const wanted = Math.min(length, Math.max(0, distance));
    const next = Math.max(
      1,
      way.findIndex((each) => each >= wanted),
    );
    const share = (wanted - way[next - 1]) / (way[next] - way[next - 1] || 1);
    const [[ax, ay], [bx, by]] = [points[next - 1], points[next]];
    return {
      x: ax + (bx - ax) * share,
      y: ay + (by - ay) * share,
      turn: (Math.atan2(bx - ax, ay - by) * 180) / Math.PI,
    };
  };
  return { length, place };
}

export interface Cane extends Folded {
  /** Where one joint ends and the next begins: twigs leave the cane there. */
  readonly nodes: readonly Place[];
  /** A place on the cane, 0 at its foot and 1 at its tip. */
  at(share: number): Place;
}

/** A cane along the points, `thick` px at its foot and `thin` at its tip. `joint`
 * is the length of the first and of the last piece between two nodes. */
export function cane({
  line,
  thick,
  thin,
  joint: [first, last],
}: {
  readonly line: readonly Point[];
  readonly thick: number;
  readonly thin: number;
  readonly joint: readonly [number, number];
}): Cane {
  const { length, place } = trace(line);
  const ends = [0];
  while (ends[ends.length - 1] < length - last * 0.6) {
    const from = ends[ends.length - 1];
    ends.push(
      Math.min(length, from + first + (last - first) * (from / length)),
    );
  }
  ends[ends.length - 1] = length;
  const pieces = ends.slice(1).map((end, index): Folded => {
    const start = ends[index];
    // A slit of half a px on each side is the node, and the piece swells to it.
    const slit = Math.min(0.6, thick * 0.07);
    const [from, to] = [start + slit, end - slit];
    const shares = [0, 0.12, 0.5, 0.88, 1];
    const spots = shares.map((share) => {
      const distance = from + (to - from) * share;
      const { x, y, turn } = place(distance);
      const wide = thick + (thin - thick) * (distance / length) ** 0.85;
      const swell = share === 0 || share === 1 ? 1.2 : share === 0.5 ? 0.92 : 1;
      return { spot: frame(x, y, turn), half: (wide / 2) * swell };
    });
    const side = (across: number) =>
      spots.map(({ spot, half }) => spot(0, across * half));
    const [left, middle, right] = [side(-1), side(-0.12), side(1)];
    const between = (there: Point[], back: Point[]) =>
      `${curve(there)}L${curve(back.toReversed()).slice(1)}Z`;
    return fold(
      place((from + to) / 2).turn,
      between(left, middle),
      between(middle, right),
    );
  });
  return {
    ...join(...pieces),
    nodes: ends.slice(1, -1).map(place),
    at: (share) => place(length * share),
  };
}

export interface Blade {
  readonly x: number;
  readonly y: number;
  readonly turn: number;
  readonly length: number;
  readonly width?: number;
  /** How far the tip sinks under its own weight, as a share of the length. */
  readonly droop?: number;
  /** A loose leaf lies open: it is widest further out and thin at both ends. */
  readonly loose?: boolean;
}

/** One narrow leaf, folded along its rib. */
export function blade({
  x,
  y,
  turn,
  length,
  width = length * 0.17,
  droop = 0.2,
  loose = false,
}: Blade): Folded {
  const place = frame(x, y, turn);
  const bend = droop * Math.sin((turn * Math.PI) / 180) * length;
  const p = (along: number, across: number) =>
    at(place(along * length, (across * width) / 2 + bend * along ** 2));
  const rib = at(place(length * 0.5, 0));
  const [foot, tip] = [p(0, 0), p(1, 0)];
  const side = (s: number) =>
    loose
      ? ([
          [p(0.1, s * 0.3), p(0.22, s * 0.96), p(0.4, s)],
          [p(0.6, s * 1.04), p(0.8, s * 0.36), tip],
        ] as const)
      : ([
          [p(0.03, s * 0.72), p(0.1, s), p(0.24, s)],
          [p(0.5, s * 1.02), p(0.76, s * 0.42), tip],
        ] as const);
  const [low, high] = side(-1);
  const left = `M${foot}C${low.join(" ")}C${high.join(" ")}Q${rib} ${foot}Z`;
  const [down, up] = side(1);
  const right = `M${foot}Q${rib} ${tip}C${up[1]} ${up[0]} ${down[2]}C${down[1]} ${down[0]} ${foot}Z`;
  return fold(turn, left, right);
}

export interface Bunch {
  readonly leaves: Folded;
  /** The thin twig that carries them, for a Line. */
  readonly twig: string;
}

/**
 * A twig that leaves a cane at (x, y) and ends in leaves. They hang down from its end
 * like fingers, and a smaller hand of them sits half way.
 */
export function bunch({
  x,
  y,
  turn,
  reach,
  count,
  length,
  fan = 84,
  seed,
}: {
  readonly x: number;
  readonly y: number;
  readonly turn: number;
  /** Length of the twig in px. */
  readonly reach: number;
  readonly count: number;
  /** The longest leaf in px. */
  readonly length: number;
  /** Degrees between the outermost leaves. */
  readonly fan?: number;
  readonly seed: string;
}): Bunch {
  const random = seededRandom(seed);
  const place = frame(x, y, turn);
  const sink = reach * 0.16 * Math.sin((turn * Math.PI) / 180);
  const spot = (share: number) =>
    place(reach * share, sink * share ** 2) as Point;
  // Leaves point where the twig does and give in to their weight.
  const down = turn + (180 - turn) * 0.38;
  const hand = (share: number, leaves: number, size: number) => {
    const [px, py] = spot(share);
    return Array.from({ length: leaves }, (_, index) => {
      const out = leaves === 1 ? 0 : (index / (leaves - 1)) * 2 - 1;
      return {
        x: px,
        y: py,
        turn: down + out * (fan / 2) + (random() - 0.5) * 12,
        length: size * (1 - 0.26 * Math.abs(out)) * (0.84 + random() * 0.2),
        order: random() + Math.abs(out),
      };
    }).sort((a, b) => b.order - a.order);
  };
  const small = Math.floor(count * 0.4);
  const leaves = [
    ...(small ? hand(0.45, small, length * 0.72) : []),
    ...hand(1, count - small, length),
  ];
  return {
    leaves: join(...leaves.map((leaf) => blade(leaf))),
    twig: curve([spot(0), spot(0.5), spot(1)]),
  };
}
