// The web in the corner of the panel. It is fastened to both edges, and a long
// thread closes it towards the picture.
import { at, type Point } from "../../kit";

const HUB: Point = [90, 76];
const TOP = 258;
const SIDE = 214;
/** A place on the thread that closes the web. It gives a little under the load. */
const outer = (share: number): Point => [
  TOP * (1 - share) - 9 * Math.sin(Math.PI * share),
  SIDE * share - 7 * Math.sin(Math.PI * share),
];
/** Ends of the spokes, clockwise from the upper right corner. */
const ends: readonly Point[] = [
  outer(0),
  outer(0.41),
  outer(0.54),
  outer(0.67),
  outer(1),
  [0, 126],
  [0, 58],
  [14, 0],
  [82, 0],
  [160, 0],
];
/** The part of a spoke that has rings. The rest only holds the web. */
const spun = ends.map(([x, y]) => {
  const long = Math.hypot(x - HUB[0], y - HUB[1]);
  return Math.min(0.9, 84 / long);
});
/** Rings from the middle outwards, uneven as a spider spins them. */
const RINGS = [0.2, 0.36, 0.53, 0.71, 0.93];
const uneven = [0, 0.03, -0.02, 0.02, -0.03, 0.02, 0, -0.02, 0.03, -0.02];

const on = (spoke: number, share: number): Point => {
  const [x, y] = ends[spoke];
  return [HUB[0] + (x - HUB[0]) * share, HUB[1] + (y - HUB[1]) * share];
};
const knot = (spoke: number, ring: number) =>
  on(spoke, (RINGS[ring] + uneven[spoke]) * spun[spoke]);
/** A thread between two spokes hangs towards the middle. */
const thread = (spoke: number, ring: number) => {
  const next = (spoke + 1) % ends.length;
  const [ax, ay] = knot(spoke, ring);
  const [bx, by] = knot(next, ring);
  const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
  const pull = 0.2;
  return `M${at(ax, ay)}Q${at(mx + (HUB[0] - mx) * pull, my + (HUB[1] - my) * pull)} ${at(bx, by)}`;
};

/** On Home a veil lies under the top bar. There the web hangs this much lower. */
export const DROP = 40;
/** The same threads above the edge, up to the bar, and a bit beyond the other edge: the
 * web trembles, and no end may show. A panel cuts them off. */
const CARRIERS =
  "M14 0L-26 -40M82 0L78 -40M160 0L197 -40M258 0L266 -40" +
  "M0 58L-6 56.8M0 126L-6 129.3M0 214L-6 223.2M0 214L-6 220.1";
/** The threads that carry it. */
export const SPOKES =
  ends.map((_, spoke) => `M${at(...HUB)}L${at(...ends[spoke])}`).join("") +
  `M${at(...outer(0))}${[0.2, 0.4, 0.6, 0.8, 1].map((share) => `L${at(...outer(share))}`).join("")}` +
  CARRIERS;
/** And the ones spun between them. Two are torn. */
export const SPUN = RINGS.flatMap((_, ring) =>
  ends.map((_, spoke) =>
    (ring === 4 && spoke === 1) || (ring === 3 && spoke === 6)
      ? ""
      : thread(spoke, ring),
  ),
).join("");
/** Drops on the threads. */
export const DEW: readonly Point[] = [
  knot(0, 4),
  knot(2, 3),
  knot(4, 4),
  knot(8, 4),
  knot(6, 3),
];
