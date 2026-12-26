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

export interface Strip {
  /** The ground from its left to its right end, and where the sheet ends below it. */
  readonly crest: readonly Point[];
  readonly floor: number;
  /** How high the blades stand at a place, and how close they are. */
  readonly tall: (x: number) => number;
  readonly step?: number;
  /** How far all blades bend to the right, as a share of their height. */
  readonly lean?: number;
  readonly seed?: string;
}
/** A piece of a strip between two places. */
export type Swath = readonly [from: number, to: number];
/** What stays of the blades where a swath is cut out of a strip. */
const STUBBLE = 0.42;

/** The blades of a strip from the left to the right. Each one goes on where the last one
 * ended. `share` says how much of its height a blade keeps. */
function blades(
  { crest, tall, step = 4.4, lean = 0, seed = "fringe" }: Strip,
  share: (middle: number) => number = () => 1,
) {
  const random = seededRandom(seed);
  const [left, right] = [crest[0][0], (crest.at(-1) as Point)[0]];
  const ground = (x: number) => {
    const next = Math.max(
      1,
      crest.findIndex(([at]) => at >= x),
    );
    const [[x0, y0], [x1, y1]] = [crest[next - 1], crest[next]];
    const part = (x - x0) / (x1 - x0);
    return y0 + (y1 - y0) * part * part * (3 - 2 * part);
  };
  const row: {
    readonly middle: number;
    readonly foot: Point;
    readonly end: Point;
    readonly d: string;
  }[] = [];
  for (let x = left; x < right - 0.01; ) {
    const end = Math.min(right, x + step * (0.75 + random() * 0.5));
    const middle = (x + end) / 2;
    const height = tall(middle) * (0.55 + random() * 0.6) * share(middle);
    const away = (lean + (random() - 0.5) * 0.5) * height;
    const [foot, next] = [ground(x), ground(end)];
    const tip = `${fixed(middle + away)} ${fixed(ground(middle) - height)}`;
    row.push({
      middle,
      foot: [x, foot],
      end: [end, next],
      // Each side of a blade is one soft stroke, so that it bends over near its end.
      d: `Q${fixed(x + away * 0.12)} ${fixed(foot - height * 0.6)} ${tip}Q${fixed(end + away * 0.2)} ${fixed(next - height * 0.52)} ${fixed(end)} ${fixed(next)}`,
    });
    x = end;
  }
  return row;
}
const sheetOf = (row: ReturnType<typeof blades>, floor: number) => {
  const [[left, foot], [right]] = [row[0].foot, row[row.length - 1].end];
  return `M${fixed(left)} ${fixed(floor)}L${fixed(left)} ${fixed(foot)}${row.map(({ d }) => d).join("")}L${fixed(right)} ${fixed(floor)}Z`;
};
const within = (middle: number, [from, to]: Swath) =>
  middle > from && middle < to;

/**
 * A strip of grass as one sheet: ground from `crest` down to `floor`, and its upper edge
 * cut into blades. Where a swath of it moves by itself only stubble stays, and that
 * hides the feet of the swath behind it.
 */
export const fringe = (strip: Strip, ...mown: readonly Swath[]) =>
  sheetOf(
    blades(strip, (middle) =>
      mown.some((swath) => within(middle, swath)) ? STUBBLE : 1,
    ),
    strip.floor,
  );

/** The blades of a swath as a sheet of their own, at the place they have in the strip
 * and as high as there. */
export const swath = (strip: Strip, place: Swath) => {
  const row = blades(strip).filter(({ middle }) => within(middle, place));
  return sheetOf(row, Math.max(...row.map(({ foot }) => foot[1])) + 1);
};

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
