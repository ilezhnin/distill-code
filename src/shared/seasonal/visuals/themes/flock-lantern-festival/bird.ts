// The bird of the festival, seen from below in flight and folded along its back. It is
// cut into the lantern and thrown on the wall as light.
import { type Folded, type Point, polygon } from "../../kit";

/** One half from the beak to the fork of the tail, for a swallow that flies up and is 1
 * from its middle to the tip of a wing: the wings are long and swept, the body short. */
const half: readonly Point[] = [
  [0, -0.5],
  [0.08, -0.38],
  [0.12, -0.22],
  [0.4, -0.32],
  [0.72, -0.14],
  [1, 0.3],
  [0.62, 0.06],
  [0.36, -0.02],
  [0.13, 0.08],
  [0.07, 0.28],
  [0.19, 0.62],
  [0, 0.42],
];
const FOLD = half.length;

export interface Flying {
  readonly x?: number;
  readonly y?: number;
  /** Clockwise from straight up. */
  readonly turn?: number;
  /** From its middle to the tip of a wing. Holds from 4 px. */
  readonly r: number;
  /** How far the wings are spread, 1 when they lie flat. */
  readonly spread?: number;
}

/** The outline as points, so that it can also be bent around a lantern. */
export function birdPoints({ x = 0, y = 0, turn = 0, r, spread = 1 }: Flying): {
  left: Point[];
  right: Point[];
} {
  const angle = (turn * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  const side = (mirror: number) =>
    half.map(([across, along]): Point => {
      // A wing that is lifted looks shorter and points further forward.
      const wide = Math.max(0, across - 0.17);
      const dx = mirror * (across - wide * (1 - spread)) * r;
      const dy = (along - wide * (1 - spread) * 0.7) * r;
      return [x + dx * cos - dy * sin, y + dx * sin + dy * cos];
    });
  return { left: side(-1), right: side(1) };
}

/** One flat shape: a hole, or a spot of light. */
export function birdShape(flying: Flying): string {
  const { left, right } = birdPoints(flying);
  return polygon([...right, ...left.slice(1, FOLD - 1).reverse()]);
}

export interface Sitting {
  /** The middle of its belly on the ground, or on a rope. */
  readonly x: number;
  readonly base: number;
  /** From the beak to the tail in px. Holds from 9 px. */
  readonly length: number;
  readonly look?: "left" | "right";
  /** Degrees it leans, clockwise. */
  readonly lean?: number;
}

/** The bird at rest, from the side: a folded body, a wing laid over it and a beak. */
export function sittingBird({
  x,
  base,
  length,
  look = "right",
  lean = 0,
}: Sitting): { body: Folded; wing: string; beak: string } {
  const unit = length / 18;
  const side = look === "right" ? 1 : -1;
  const angle = (lean * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  const cut = (...points: Point[]) =>
    polygon(
      points.map(([across, up]) => {
        const [dx, dy] = [across * unit * side, up * unit];
        return [x + dx * cos - dy * sin, base + dx * sin + dy * cos] as const;
      }),
    );
  return {
    body: {
      lit: cut(
        [-9.4, -6.4],
        [-1.4, -5.4],
        [2.2, -8.4],
        [4.6, -10],
        [6.6, -8.6],
        [6, -6.4],
        [4.8, -3.2],
        [-1.4, -2.6],
      ),
      shade: cut(
        [-9.4, -6.4],
        [-1.4, -2.6],
        [4.8, -3.2],
        [2.2, 0],
        [-2.4, 0],
        [-5.8, -2.6],
      ),
    },
    wing: cut([3, -6.2], [0.4, -2], [-4.4, -3.4], [-10.6, -9], [-2.6, -7.2]),
    beak: cut([6.2, -9], [9.4, -7.2], [6, -6.8]),
  };
}
