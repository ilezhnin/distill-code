// The Christmas tree: folded tiers with a cut fringe, and what the season puts on it.
import {
  at,
  Cast,
  clockwise,
  curve,
  disc,
  Fold,
  type Folded,
  type Point,
  polygon,
  Sheet,
  star,
  trace,
} from "../../kit";
import { Bloom } from "./light";

const TREE = { x: 268, base: 241, height: 172, width: 112 } as const;
const TIERS = 6;
/** Where the star sits. */
export const CROWN: Point = [TREE.x, TREE.base - TREE.height - 2];

interface Tier {
  readonly top: number;
  readonly hem: number;
  /** Half its width, without the points of the fringe. */
  readonly half: number;
}

const tiers: readonly Tier[] = Array.from({ length: TIERS }, (_, index) => {
  const crown = TREE.base - TREE.height;
  const drop = TREE.height * 0.925;
  const share = (index + 1) / TIERS;
  return {
    top: crown + drop * (index / TIERS) * 0.84,
    hem: crown + drop * (0.07 + 0.93 * share),
    half: (TREE.width / 2) * (0.27 + 0.73 * share ** 0.95),
  };
});

/** The upper edge of a tier from its fold, 0, to its tip, 1. */
function flank({ top, hem, half }: Tier, t: number): Point {
  const fall = hem - top;
  const rest = 1 - t;
  const bezier = (a: number, b: number, c: number, d: number) =>
    rest ** 3 * a + 3 * rest ** 2 * t * b + 3 * rest * t ** 2 * c + t ** 3 * d;
  return [
    bezier(0, half * 0.12, half * 0.5, half),
    bezier(top, top + fall * 0.5, hem - fall * 0.2, hem),
  ];
}
/** How far the hem hangs through at dx from the fold. */
const low = ({ hem, half }: Tier, dx: number) =>
  hem + half * 0.13 * Math.cos((Math.PI / 2) * (dx / half));

function needles(tier: Tier, mirror: 1 | -1): string {
  const { top, hem, half } = tier;
  const p = (dx: number, y: number) => at(TREE.x + mirror * dx, y);
  const fall = hem - top;
  const teeth = Math.max(3, Math.round(half / 7));
  const step = half / teeth;
  let d = `M${p(0, top)}C${p(half * 0.12, top + fall * 0.5)} ${p(half * 0.5, hem - fall * 0.2)} ${p(half, hem)}`;
  for (let tooth = 0; tooth < teeth; tooth += 1) {
    const [from, to] = [half - tooth * step, half - (tooth + 1) * step];
    const point = from - step * 0.34;
    const deep = tooth ? 3.4 : 1.2;
    if (tooth)
      d += `Q${p(from - step * 0.06, low(tier, from) + 1.4)} ${p(point, low(tier, point) + deep)}`;
    d += `Q${p(to + step * 0.42, low(tier, to) + 0.6)} ${p(to, low(tier, to) - (tooth === teeth - 1 ? -2.4 : 0.6))}`;
  }
  return clockwise(`${d}Z`);
}

/** Snow that stays on the upper edge of a tier, thicker towards its tip. */
function snowfall(tier: Tier, mirror: 1 | -1, from: number): string {
  const steps = 14;
  const places = Array.from({ length: steps + 1 }, (_, step) => {
    const t = from + (0.985 - from) * (step / steps);
    const [dx, y] = flank(tier, t);
    const share = step / steps;
    const thick =
      Math.sin(Math.PI * Math.min(1, share * 1.12)) ** 0.7 *
      (3.6 + 1.3 * Math.sin(share * 17 + tier.half));
    return { dx, y, thick: Math.max(0, thick) };
  });
  const p = (dx: number, y: number): Point => [TREE.x + mirror * dx, y];
  const upper = places.map(({ dx, y }) => p(dx, y - 0.5));
  const lower = places.map(({ dx, y, thick }) =>
    p(dx - thick * 0.25, y + thick),
  );
  return clockwise(`${curve(upper)}L${curve(lower.toReversed()).slice(1)}Z`);
}

const cut: readonly Folded[] = tiers
  .map((tier) => ({ lit: needles(tier, -1), shade: needles(tier, 1) }))
  .toReversed();
const caps: readonly Folded[] = tiers
  .map((tier) => ({
    lit: snowfall(tier, -1, 0.42),
    shade: snowfall(tier, 1, 0.5),
  }))
  .toReversed();

/** A place on a tier: `across` from -1 to 1, `up` from its hem in px. */
const spot = (index: number, across: number, up: number): Point => {
  const tier = tiers[index];
  const dx = across * tier.half;
  return [TREE.x + dx, low(tier, Math.abs(dx)) - up];
};

const BALLS: readonly (readonly [tone: string, at: Point, r: number])[] = [
  ["berry", spot(0, 0.12, 2), 2.7],
  ["gold", spot(1, -0.52, 1), 2.9],
  ["ice", spot(1, 0.34, 2), 2.9],
  ["berry", spot(2, -0.08, 0), 3.3],
  ["gold", spot(2, 0.66, 1), 3],
  ["berry", spot(3, -0.62, 0), 3.4],
  ["ice", spot(3, -0.24, 1), 3.2],
  ["gold", spot(3, 0.3, 0), 3.4],
  ["ice", spot(4, -0.44, 0), 3.5],
  ["berry", spot(4, 0.1, 0), 3.6],
  ["gold", spot(4, 0.7, 1), 3.4],
  ["gold", spot(5, -0.7, 0), 3.6],
  ["berry", spot(5, -0.3, 5), 3.8],
  ["ice", spot(5, 0.36, 0), 3.7],
  ["berry", spot(5, 0.74, 1), 3.5],
];
const LIGHTS: readonly Point[] = [
  spot(0, -0.46, 4),
  spot(1, -0.12, 6),
  spot(1, 0.7, 4),
  spot(2, -0.62, 5),
  spot(2, 0.3, 7),
  spot(3, -0.02, 8),
  spot(3, 0.68, 6),
  spot(3, -0.84, 4),
  spot(4, -0.72, 7),
  spot(4, -0.16, 9),
  spot(4, 0.42, 8),
  spot(5, -0.5, 9),
  spot(5, 0.06, 10),
  spot(5, 0.56, 9),
  spot(5, -0.9, 4),
  spot(5, 0.9, 4),
];
/** Strings of gold beads that run round the tree, from edge to edge of a tier. */
const BEADS = [1, 2, 3, 4, 5]
  .flatMap((index) => {
    const tier = tiers[index];
    const sag = (tier.hem - tier.top) * 0.2;
    const [high, deep] = index % 2 ? [0.56, 0.68] : [0.67, 0.55];
    const [left, right] = [flank(tier, high), flank(tier, deep)];
    return trace(
      [0, 0.25, 0.5, 0.75, 1].map(
        (share): Point => [
          TREE.x - left[0] + 1.6 + (left[0] + right[0] - 3.2) * share,
          left[1] +
            1.8 +
            (right[1] - left[1]) * share +
            sag * 4 * share * (1 - share),
        ],
      ),
      3.4,
    );
  })
  .map(({ x, y }) => disc(x, y, 0.85))
  .join("");

export interface Dress {
  /** Snow on its branches. */
  readonly snow?: boolean;
  /** Balls and beads, all or only the lower half. */
  readonly trim?: "half" | "all";
  readonly lit?: boolean;
}

export function Tree({ snow, trim, lit }: Dress) {
  const balls = trim === "half" ? BALLS.slice(5) : BALLS;
  const stem = TREE.width * 0.05;
  return (
    <>
      <Cast step={3}>
        <Sheet
          tone="trunk"
          d={polygon([
            [TREE.x - stem, TREE.base - 18],
            [TREE.x + stem, TREE.base - 18],
            [TREE.x + stem, TREE.base],
            [TREE.x - stem, TREE.base],
          ])}
        />
        {cut.map((tier, index) => (
          <Cast key={tier.lit} step={1}>
            <Fold tone="fir" {...tier} />
            {snow && <Fold tone="snow" edge={0} {...caps[index]} />}
          </Cast>
        ))}
      </Cast>
      {trim && (
        <>
          <Sheet tone="gold" edge={0} d={BEADS} />
          <Cast step={1}>
            {balls.map(([tone, [x, y], r]) => (
              <Sheet
                key={`${x}/${y}`}
                tone={tone}
                edge={0.35}
                d={disc(x, y, r)}
              />
            ))}
          </Cast>
        </>
      )}
      {lit && (
        <>
          <Bloom
            color="var(--christmas-pane)"
            strength={0.6}
            r={10}
            at={LIGHTS}
          />
          <Sheet
            tone="pinhole"
            edge={0}
            d={LIGHTS.map(([x, y]) => disc(x, y, 1.15, 1.5)).join("")}
          />
        </>
      )}
    </>
  );
}

/** The star on its top. */
export const TreeStar = () => (
  <Cast step={2}>
    <Fold
      tone="gold-back"
      {...star({
        x: CROWN[0],
        y: CROWN[1],
        r: 9.5,
        points: 8,
        turn: 22.5,
        inner: 0.5,
      })}
    />
    <Fold
      tone="gold"
      {...star({ x: CROWN[0], y: CROWN[1], r: 13.5, points: 8, inner: 0.36 })}
    />
  </Cast>
);
