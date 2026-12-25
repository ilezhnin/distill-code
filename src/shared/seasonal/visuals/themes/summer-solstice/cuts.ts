// The way this occasion is cut: straight and with one stroke. Light falls through slits
// in the sheet, and grass is a strip of paper with a fringe.
import { cut, type Point, polygon, seededRandom } from "../../kit";

/** Straight slits around 0 0. Each is `[degrees, start, end, width]`: the knife starts
 * near the sun, the slit opens on its way out and closes softly to a point. 0 degrees
 * is straight up. */
export function slits(
  rays: readonly (readonly [
    turn: number,
    from: number,
    to: number,
    width: number,
  ])[],
): string {
  return rays
    .map(([turn, from, to, width]) => {
      const angle = (turn * Math.PI) / 180;
      const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
      const p = (
        along: number,
        across: number,
        round = 0,
      ): readonly [...Point, number] => [
        sin * along + cos * across,
        -cos * along + sin * across,
        round,
      ];
      const length = to - from;
      const wide = to - length * 0.34;
      return polygon([
        p(from, -0.5),
        p(wide, -width / 2, length * 0.24),
        p(to, 0),
        p(wide, width / 2, length * 0.24),
        p(from, 0.5),
      ]);
    })
    .join("");
}

const fixed = (value: number) => value.toFixed(2);

/**
 * A strip of grass as one sheet: ground from `crest` down to `floor`, and its upper edge
 * cut into blades. `tall` says how high they stand at a place, `step` how close.
 */
export function fringe({
  crest,
  floor,
  tall,
  step = 4.4,
  lean = 0,
  seed = "fringe",
}: {
  readonly crest: readonly Point[];
  readonly floor: number;
  readonly tall: (x: number) => number;
  readonly step?: number;
  /** How far all blades bend to the right, as a share of their height. */
  readonly lean?: number;
  readonly seed?: string;
}): string {
  const random = seededRandom(seed);
  const [left, right] = [crest[0][0], (crest.at(-1) as Point)[0]];
  const ground = (x: number) => {
    const next = Math.max(
      1,
      crest.findIndex(([at]) => at >= x),
    );
    const [[x0, y0], [x1, y1]] = [crest[next - 1], crest[next]];
    const share = (x - x0) / (x1 - x0);
    return y0 + (y1 - y0) * share * share * (3 - 2 * share);
  };
  let d = `M${fixed(left)} ${fixed(floor)}L${fixed(left)} ${fixed(ground(left))}`;
  for (let x = left; x < right - 0.01; ) {
    const end = Math.min(right, x + step * (0.75 + random() * 0.5));
    const height = tall((x + end) / 2) * (0.55 + random() * 0.6);
    const away = (lean + (random() - 0.5) * 0.5) * height;
    const middle = (x + end) / 2;
    const [foot, next] = [ground(x), ground(end)];
    const tip = `${fixed(middle + away)} ${fixed(ground(middle) - height)}`;
    // Each side of a blade is one soft stroke, so that it bends over near its end.
    d += `Q${fixed(x + away * 0.12)} ${fixed(foot - height * 0.6)} ${tip}Q${fixed(end + away * 0.2)} ${fixed(next - height * 0.52)} ${fixed(end)} ${fixed(next)}`;
    x = end;
  }
  return `${d}L${fixed(right)} ${fixed(floor)}Z`;
}

/** An oval with teeth along its edge: the fur of a bee, or the leaves of a birch. */
export const jagged = (
  x: number,
  y: number,
  rx: number,
  ry: number,
  teeth: number,
) =>
  polygon(
    Array.from({ length: teeth * 2 }, (_, index): Point => {
      const angle = (index / teeth) * Math.PI;
      const reach = index % 2 ? 0.86 : 1.06;
      return [
        x + Math.cos(angle) * rx * reach,
        y + Math.sin(angle) * ry * reach,
      ];
    }),
  );

/** The path the sun lays on water: a thin diamond for each `[x, y, width]`. */
export const glints = (
  lights: readonly (readonly [x: number, y: number, width: number])[],
  thick: number,
) =>
  lights
    .map(([x, y, width]) =>
      polygon([
        [x - width / 2, y],
        [x, y - thick / 2],
        [x + width / 2, y],
        [x, y + thick / 2],
      ]),
    )
    .join("");

/** A gate of three stones, `width` wide at its lintel. */
export function gate(x: number, base: number, width: number, height: number) {
  const p = (across: number, up: number): Point => [
    x + across * width,
    base - up * height,
  ];
  return cut(
    polygon([
      p(-0.44, 0),
      p(-0.4, 0.74),
      p(-0.52, 0.76),
      p(-0.5, 0.98),
      p(0.5, 1),
      p(0.52, 0.78),
      p(0.41, 0.74),
      p(0.46, 0),
    ]),
    polygon([p(-0.16, -0.1), p(-0.19, 0.73), p(0.17, 0.75), p(0.15, -0.1)]),
  );
}
