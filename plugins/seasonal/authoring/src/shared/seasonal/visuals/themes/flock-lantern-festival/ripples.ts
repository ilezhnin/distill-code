// Water as cut paper: long flat sheets that thin out to a point at both ends, and the short
// lenses that have come loose from them.
import { at, seededRandom } from "../../kit";

/** One lens on the water, `half` px to each side of its middle. */
export const ripple = (x: number, y: number, half: number, thick: number) =>
  `M${at(x - half, y)}Q${at(x, y - thick)} ${at(x + half, y)}Q${at(x, y + thick)} ${at(x - half, y)}Z`;

/** A sheet of water. It dies away over the last `taper` px of both ends. */
export function tongue(
  from: number,
  to: number,
  y: number,
  thick: number,
  taper = 70,
): string {
  const [top, bottom] = [y - thick / 2, y + thick / 2];
  const [soft, flat] = [taper * 0.42, taper * 0.6];
  return `M${at(from, y)}C${at(from + soft, y)} ${at(from + taper - flat, top)} ${at(from + taper, top)}L${at(to - taper, top)}C${at(to - taper + flat, top)} ${at(to - soft, y)} ${at(to, y)}C${at(to - soft, y)} ${at(to - taper + flat, bottom)} ${at(to - taper, bottom)}L${at(from + taper, bottom)}C${at(from + taper - flat, bottom)} ${at(from + soft, y)} ${at(from, y)}Z`;
}

export type Tongue = readonly [
  from: number,
  to: number,
  y: number,
  thick: number,
];
/** Several of them as one sheet. */
export const tide = (tongues: readonly Tongue[], taper?: number) =>
  tongues
    .map(([from, to, y, thick]) => tongue(from, to, y, thick, taper))
    .join("");

/** What broke off at the end of a tide: shorter, thinner and further apart outwards. */
export function loose(
  seed: string,
  [from, to]: readonly [number, number],
  [top, bottom]: readonly [number, number],
  count: number,
): string {
  const random = seededRandom(seed);
  let d = "";
  for (let index = 0; index < count; index += 1) {
    const out = ((index + 0.2 + random() * 0.6) / count) ** 0.8;
    d += ripple(
      from + (to - from) * out,
      // Taken in turn from above and below, or two of them lie in one line.
      top + (bottom - top) * ((index * 0.618 + random() * 0.2) % 1),
      13 - 9.5 * out + random() * 3,
      1.7 - 0.9 * out,
    );
  }
  return d;
}

/** Water on an edge of the app: one flat lens that swells out of it by `up` px and sinks
 * back into it. Its foot is at `floor`, below the edge. */
export function swell(from: number, to: number, up: number, floor = 1): string {
  const long = to - from;
  const [crest, top] = [from + long * 0.4, floor - up];
  return `M${at(from, floor)}C${at(from + long * 0.14, floor)} ${at(crest - long * 0.2, top)} ${at(crest, top)}C${at(crest + long * 0.24, top)} ${at(to - long * 0.22, floor)} ${at(to, floor)}Z`;
}
