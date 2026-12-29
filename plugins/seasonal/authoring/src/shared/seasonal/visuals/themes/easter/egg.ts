// Eggs: the outline of a shell, and a way to lay a flat paper cut around it.
import { type Point, polygon } from "../../kit";

export interface EggPlace {
  /** The middle of the shell at its widest place. */
  readonly x?: number;
  readonly y?: number;
  readonly height: number;
  readonly width?: number;
  /** Degrees it leans, clockwise. */
  readonly turn?: number;
}

export interface Egg {
  readonly shell: string;
  /** How far a flat drawing reaches to each side before it is out of sight. */
  readonly side: number;
  /** From the widest place up to the crown and down to the foot. */
  readonly top: number;
  readonly foot: number;
  /**
   * Lays a flat drawing around the shell. Its 0 0 is the middle of the front, one
   * unit is one px there, and towards the sides and the crown it gets narrower.
   */
  wrap(flat: string): string;
}

/** The eye is a little above the egg, so what runs around it hangs through. */
const SAG = 0.15;
/** Handles of the outline from the widest place to the crown and to the foot. */
const CROWN = [0.53, 0.5] as const;
const FOOT = [0.56, 0.58] as const;

/** A drawing ends a little before the outline, where it would only be a scratch. */
const BRINK = (Math.PI / 2) * 0.91;

const number = (value: number) => Math.round(value * 100) / 100;

/** Half the width of the shell at a height, both as shares. */
function radius(share: number, [up, across]: readonly [number, number]) {
  let [low, high] = [0, 1];
  for (let step = 0; step < 20; step += 1) {
    const t = (low + high) / 2;
    const rest = 1 - t;
    if (3 * rest * rest * t * up + 3 * rest * t * t + t ** 3 < share) low = t;
    else high = t;
  }
  const rest = 1 - low;
  return rest ** 3 + 3 * rest * rest * low + 3 * rest * low * low * across;
}

export function egg({
  x = 0,
  y = 0,
  height,
  width = height * 0.755,
  turn = 0,
}: EggPlace): Egg {
  const half = width / 2;
  const [top, foot] = [height * 0.58, height * 0.42];
  const angle = (turn * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  const put = (dx: number, dy: number) =>
    `${number(x + dx * cos - dy * sin)} ${number(y + dx * sin + dy * cos)}`;

  /** Circles around the shell: where one is seen in the middle, and its size. */
  const circles: { seen: number; level: number; r: number }[] = [];
  for (let step = -32; step <= 32; step += 1) {
    const share = Math.sin((Math.PI * step) / 64);
    const level = share * (share < 0 ? top : foot);
    const r = half * radius(Math.abs(share), share < 0 ? CROWN : FOOT);
    const seen = level + SAG * r;
    // Below this one the shell turns away from the eye.
    if (circles.length && seen <= circles[circles.length - 1].seen) break;
    circles.push({ seen, level, r });
  }
  const circle = (seen: number) => {
    const next = circles.findIndex((other) => other.seen >= seen);
    if (next < 0) return circles[circles.length - 1];
    if (next === 0) return circles[0];
    const [a, b] = [circles[next - 1], circles[next]];
    const share = (seen - a.seen) / (b.seen - a.seen);
    return {
      level: a.level + (b.level - a.level) * share,
      r: a.r + (b.r - a.r) * share,
    };
  };

  const [k1, k2] = CROWN;
  const [k3, k4] = FOOT;
  return {
    top,
    foot,
    side: half * BRINK,
    shell: `M${put(-half, 0)}C${put(-half, -top * k1)} ${put(-half * k2, -top)} ${put(0, -top)}C${put(half * k2, -top)} ${put(half, -top * k1)} ${put(half, 0)}C${put(half, foot * k3)} ${put(half * k4, foot)} ${put(0, foot)}C${put(-half * k4, foot)} ${put(-half, foot * k3)} ${put(-half, 0)}Z`,
    wrap: (flat) =>
      flat.replaceAll(
        /(-?[\d.]+(?:e-?\d+)?) (-?[\d.]+(?:e-?\d+)?)/g,
        (_, across: string, down: string) => {
          const { level, r } = circle(Number(down));
          const around = Math.max(
            -BRINK,
            Math.min(BRINK, Number(across) / half),
          );
          return put(r * Math.sin(around), level + SAG * r * Math.cos(around));
        },
      ),
  };
}

/** The edge of a strip: straight, or in teeth of `deep` px, `step` px apart. */
export interface Hem {
  readonly y: number;
  readonly deep?: number;
  readonly step?: number;
}

/** A strip around the shell between two hems, for wrap(). */
export function strip({ side }: Egg, upper: Hem, lower: Hem): string {
  const hem = ({ y, deep = 0, step = side / 6 }: Hem, out: number): Point[] => {
    const count = Math.ceil(side / step);
    return Array.from({ length: count * 4 + 1 }, (_, index) => [
      ((index - count * 2) * step) / 2,
      y + (index % 2 ? 0 : out * deep),
    ]);
  };
  return polygon([...hem(upper, -1), ...hem(lower, 1).reverse()]);
}

/** The same thing again and again around the shell. */
export function around(
  { side }: Egg,
  step: number,
  draw: (x: number, index: number) => string,
  shift = 0,
): string {
  const count = Math.ceil(side / step);
  return Array.from({ length: count * 2 + 1 }, (_, index) => {
    const x = (index - count + shift) * step;
    return Math.abs(x) < side - step * 0.2 ? draw(x, index - count) : "";
  }).join("");
}
