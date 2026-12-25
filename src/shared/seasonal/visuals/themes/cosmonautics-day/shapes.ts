// What the scissors of the kit do not have: rings, bands and slices of round things.
import { at, curve, disc, type Folded, type Point } from "../../kit";

const RADIANS = Math.PI / 180;

/** Turns a drawing around 0 0, makes it larger or smaller and moves it. */
export function put(
  d: string,
  {
    x = 0,
    y = 0,
    turn = 0,
    size = 1,
  }: { x?: number; y?: number; turn?: number; size?: number },
): string {
  const [sin, cos] = [Math.sin(turn * RADIANS), Math.cos(turn * RADIANS)];
  return d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, px, py) => {
    const [a, b] = [Number(px) * size, Number(py) * size];
    return at(x + a * cos - b * sin, y + a * sin + b * cos);
  });
}

/** A part of an ellipse around 0 0 as points, in degrees clockwise from the right. */
export const arc = (
  rx: number,
  ry: number,
  from: number,
  to: number,
  steps = 12,
): Point[] =>
  Array.from({ length: steps + 1 }, (_, index) => {
    const angle = (from + ((to - from) * index) / steps) * RADIANS;
    return [Math.cos(angle) * rx, Math.sin(angle) * ry];
  });

/** Smooth lines that follow each other as one closed outline. */
export const outline = (...lines: readonly (readonly Point[])[]): string =>
  `${lines
    .map((line, index) => (index ? curve(line).replace("M", "L") : curve(line)))
    .join("")}Z`;

/** What a globe of radius `r` shows between two heights, -1 to 1 from the top down.
 * Its edges hang through by `sag` of the radius, as seen from a little above. */
export function band(r: number, top: number, foot: number, sag = 0.16): string {
  const limb = (height: number) => Math.asin(height) / RADIANS;
  const edge = (height: number, way: 1 | -1): Point[] => {
    const half = Math.sqrt(1 - height ** 2) * r;
    return Array.from({ length: 9 }, (_, index) => {
      const share = (index / 4 - 1) * way;
      return [share * half, (height + sag * (1 - share ** 2)) * r];
    });
  };
  // At a pole there is no edge, only the limb.
  const upper =
    top <= -1 ? arc(r, r, 180 - limb(foot), 360 + limb(foot), 16) : [];
  if (upper.length) return outline(upper, edge(foot, -1));
  if (foot >= 1)
    return outline(edge(top, 1), arc(r, r, limb(top), 180 - limb(top), 16));
  return outline(
    edge(top, 1),
    arc(r, r, limb(top), limb(foot), 4),
    edge(foot, -1),
    arc(r, r, 180 - limb(foot), 180 - limb(top), 4),
  );
}

/** The shaded side of a ball: from the lower right, `thick` px in the middle. */
export function lune(r: number, thick: number, turn = 45): string {
  const inner = r - thick;
  return put(outline(arc(r, r, -90, 90, 14), arc(inner, r, 90, -90, 14)), {
    turn,
  });
}

/** A flat ring around a globe, seen from a little above: what lies behind the globe,
 * what lies before it, and the cut edge of that, which catches the light. */
export function ring(outer: number, inner: number, flat: number) {
  const half = (from: number, to: number) =>
    outline(
      arc(outer, outer * flat, from, to, 14),
      arc(inner, inner * flat, to, from, 14),
    );
  return {
    behind: half(178, 362),
    before: half(0, 180),
    edge: curve(arc(inner, inner * flat, 4, 176, 14)),
  };
}

/** A round tube from left to right around 0 0: its upper half and its lower one. */
export function tube(
  left: number,
  right: number,
  half: number,
  cap = 0.35,
): Folded {
  const bow = half * cap;
  return {
    lit: `M${at(left, 0)}Q${at(left - bow, -half * 0.55)} ${at(left, -half)}L${at(right, -half)}Q${at(right + bow, -half * 0.55)} ${at(right + bow * 1.2, 0)}Z`,
    shade: `M${at(left, 0)}L${at(right + bow * 1.2, 0)}Q${at(right + bow, half * 0.55)} ${at(right, half)}L${at(left, half)}Q${at(left - bow, half * 0.55)} ${at(left, 0)}Z`,
  };
}

export const dots = (
  places: readonly (readonly [x: number, y: number, r: number])[],
): string => places.map(([x, y, r]) => disc(x, y, r)).join("");

type Round = readonly [x: number, y: number, r: number];

/** What discs that overlap have as their common outline. They go clockwise around the
 * middle, each meets the next one. */
export function clump(discs: readonly Round[]): string {
  const meet = ([ax, ay, ar]: Round, [bx, by, br]: Round): Point => {
    const [dx, dy] = [bx - ax, by - ay];
    const far = Math.hypot(dx, dy);
    const along = (ar ** 2 - br ** 2 + far ** 2) / (2 * far);
    const out = Math.sqrt(ar ** 2 - along ** 2);
    return [
      ax + (along * dx + out * dy) / far,
      ay + (along * dy - out * dx) / far,
    ];
  };
  const next = (index: number) => discs[(index + 1) % discs.length] as Round;
  const joints = discs.map((one, index) => meet(one, next(index)));
  const last = joints[joints.length - 1] as Point;
  return `M${at(...last)}${discs
    .map(([x, y, r], index) => {
      const from = index ? (joints[index - 1] as Point) : last;
      const to = joints[index] as Point;
      const turn =
        Math.atan2(to[1] - y, to[0] - x) - Math.atan2(from[1] - y, from[0] - x);
      const wide = (turn + 4 * Math.PI) % (2 * Math.PI) > Math.PI ? 1 : 0;
      return `A${r} ${r} 0 ${wide} 1 ${at(...to)}`;
    })
    .join("")}Z`;
}
