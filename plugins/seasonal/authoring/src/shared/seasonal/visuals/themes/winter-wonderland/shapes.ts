// What only this occasion cuts: torn sheets, spruces under snow and pleated light.
import {
  at,
  clockwise,
  type Folded,
  frame,
  join,
  type Point,
  seededRandom,
  trace,
} from "../../kit";

/** A soft way from 0 to 1. */
const eased = (share: number) => share * share * (3 - 2 * share);

/** Smooth noise from -1 to 1 along a line, with one random value every `step` px. */
function noise(seed: string, step: number) {
  const random = seededRandom(seed);
  const values: number[] = [];
  return (way: number) => {
    const index = Math.floor(way / step);
    while (values.length < index + 2) values.push(random() * 2 - 1);
    const share = eased(way / step - index);
    return values[index] + (values[index + 1] - values[index]) * share;
  };
}

/** A torn sheet: the bare fibres that the tear laid open, and the coloured face,
 * which ends a little before them. */
export interface Torn {
  readonly fibre: string;
  readonly face: string;
}

const outline = (points: readonly Point[]) =>
  `M${points.map(([x, y]) => at(x, y)).join("L")}`;

/** The two lines of one tear along the points. `lip` is how wide the fibres show:
 * below the line, or above it when it is negative. */
function tear(
  line: readonly Point[],
  { seed, rough, lip }: { seed: string; rough: number; lip: number },
) {
  const gap = 2.6;
  const places = trace(line, gap);
  const length = gap * (places.length - 1);
  const [broad, fine, wide, nick] = [19, 4.2, 23, 3.4].map((step, index) =>
    noise(`${seed}/${index}`, step),
  );
  const fibre: Point[] = [];
  const face: Point[] = [];
  places.forEach(({ x, y, turn }, index) => {
    const way = index * gap;
    // Both ends run out to a point.
    const open = Math.min(1, way / 16, (length - way) / 16);
    const up = (broad(way) * 1.5 + fine(way) * 0.75) * rough * open;
    const bare = Math.max(
      0,
      open *
        (Math.abs(lip) * (1 + 0.75 * wide(way)) + nick(way) * 0.55 * rough),
    );
    const place = frame(x, y, turn);
    fibre.push(place(0, -up));
    face.push(place(0, -up + Math.sign(lip) * bare));
  });
  return { fibre, face };
}

/** Ground torn along its crest, from the left to the right. With the floor above the
 * crest and a negative `lip` it is snow that hangs over an edge. */
export function tornHill(
  crest: readonly Point[],
  floor: number,
  {
    seed,
    rough = 1,
    lip = 1.7,
  }: { seed: string; rough?: number; lip?: number },
): Torn {
  const { fibre, face } = tear(crest, { seed, rough, lip });
  // Where a hill runs out, the tear would cross its floor.
  const inside = lip < 0 ? Math.max : Math.min;
  const ground = (edge: readonly Point[]) =>
    `${outline(edge.map(([x, y]) => [x, inside(y, floor)]))}L${at((crest.at(-1) as Point)[0], floor)}L${at(crest[0][0], floor)}Z`;
  return { fibre: ground(fibre), face: ground(face) };
}

/** A flat cloud torn on both sides. It lies on the line and is `high` px high where
 * it is highest, at `peak` of the way. */
export function tornCloud(
  line: readonly Point[],
  high: number,
  {
    seed,
    peak = 0.4,
    rough = 1,
    lip = 1.3,
  }: { seed: string; peak?: number; rough?: number; lip?: number },
): Torn {
  const places = trace(line, 14);
  const swell = noise(`${seed}/swell`, 31);
  const side = (hand: number, part: number): Point[] =>
    places.map(({ x, y, turn }, index) => {
      const share = index / (places.length - 1);
      const way = share < peak ? share / peak : (1 - share) / (1 - peak);
      const half =
        high *
        part *
        Math.sin((Math.PI / 2) * way) ** 1.25 *
        (1 + 0.28 * swell(index * 14 + (hand + 1) * 400));
      return frame(x, y, turn)(0, hand * half);
    });
  const top = tear(side(-1, 0.76), { seed: `${seed}/top`, rough, lip });
  const foot = tear(side(1, 0.24), {
    seed: `${seed}/foot`,
    rough: rough * 0.6,
    lip: lip * -0.6,
  });
  const band = (a: readonly Point[], b: readonly Point[]) =>
    `${outline([...a, ...b.toReversed()])}Z`;
  return {
    fibre: band(top.fibre, foot.fibre),
    face: band(top.face, foot.face),
  };
}

export interface Spruce {
  readonly trunk: string;
  /** From the lowest tier to the highest: each one lies over the one before. */
  readonly tiers: readonly { readonly boughs: Folded; readonly snow: Folded }[];
}

/** A slender spruce whose boughs hang under their snow. Under 30 px it has fewer and
 * broader cuts and holds from 10. */
export function spruce({
  x,
  base,
  height,
  width = height * 0.42,
  tiers = Math.round(3 + height / 34),
  seed = `${x}/${height}`,
}: {
  readonly x: number;
  readonly base: number;
  readonly height: number;
  readonly width?: number;
  readonly tiers?: number;
  readonly seed?: string;
}): Spruce {
  const random = seededRandom(seed);
  const few = height < 30;
  const crown = base - height;
  const drop = height * 0.95;
  const cut = Array.from({ length: tiers }, (_, tier) => {
    const share = (tier + 1) / tiers;
    const top = crown + drop * 0.84 * (tier / tiers);
    const hem = crown + drop * (0.1 + 0.9 * share);
    const fall = hem - top;
    const side = (mirror: number) => {
      const wide =
        (width / 2) * (0.2 + 0.8 * share ** 0.92) * (0.84 + random() * 0.28);
      const p = (dx: number, y: number) => at(x + mirror * dx, y);
      const droop = fall * (0.02 + random() * 0.1);
      // The hem: tufts that hang from the bough, the outermost one is its tip.
      const tufts = few ? 2 : tier < 1 ? 2 : 3 + Math.round(random());
      let boughs = `M${at(x, top)}C${p(wide * 0.1, top + fall * 0.5)} ${p(wide * 0.52, hem - fall * 0.24)} ${p(wide, hem + droop)}`;
      for (let tuft = 0; tuft < tufts; tuft += 1) {
        const from = wide * (1 - tuft / tufts);
        const to = wide * (1 - (tuft + 1) / tufts);
        const level = hem + droop * (1 - tuft / tufts) - fall * 0.07;
        const long = fall * (0.13 + random() * 0.13);
        const tip = from - (from - to) * (0.5 + random() * 0.16);
        if (tuft) {
          boughs += `Q${p(from - (from - to) * 0.1, level + long * 0.7)} ${p(tip, level + long)}`;
        } else {
          boughs += `L${p(wide * 0.93, hem + droop - fall * 0.02)}`;
        }
        boughs += `Q${p(to + (from - to) * 0.22, level + long * 0.35)} ${p(to, level - (to ? fall * 0.03 : 0))}`;
      }
      // Snow lies on the upper side and ends in round lobes.
      const thick = Math.min(1.7, 0.5 + height * 0.007);
      const lobes = few || tier < 1 ? 1 : 2 + Math.round(random());
      const reach = wide * (0.9 + random() * 0.08);
      const high = (dx: number) => {
        const along = dx / wide;
        return hem + droop - fall * (0.16 + 0.42 * (1 - along) ** 1.5);
      };
      let snow = `M${at(x, top - thick)}C${p(wide * 0.12, top + fall * 0.46 - thick)} ${p(wide * 0.55, hem - fall * 0.26 - thick)} ${p(reach + thick, hem + droop * 0.9 - fall * 0.03)}`;
      snow += `Q${p(reach + thick * 0.6, hem + droop + fall * 0.05)} ${p(reach - wide * 0.07, hem + droop - fall * 0.01)}`;
      for (let lobe = 0; lobe < lobes; lobe += 1) {
        const start = (reach - wide * 0.07) * (1 - lobe / lobes);
        const end = (reach - wide * 0.07) * (1 - (lobe + 1) / lobes);
        const sag = fall * (0.12 + random() * 0.16);
        snow += `C${p(start - (start - end) * 0.16, high(start) + sag * (lobe ? 1.25 : 0.7))} ${p(end + (start - end) * 0.26, high(end) + sag * 1.25)} ${p(end, high(end))}`;
      }
      return [clockwise(`${boughs}Z`), clockwise(`${snow}Z`)] as const;
    };
    const [left, right] = [side(-1), side(1)];
    return {
      boughs: { lit: left[0], shade: right[0] },
      snow: { lit: left[1], shade: right[1] },
    };
  });
  const stem = Math.max(0.8, width * 0.045);
  return {
    trunk: `M${at(x - stem, base - height * 0.12)}L${at(x + stem, base - height * 0.12)}L${at(x + stem, base)}L${at(x - stem, base)}Z`,
    tiers: cut.toReversed(),
  };
}

/** A spruce far away as one sheet: all its boughs, and all their snow. */
export function flat({ trunk, tiers }: Spruce) {
  const both = ({ lit, shade }: Folded) => lit + shade;
  return {
    boughs: trunk + tiers.map(({ boughs }) => both(boughs)).join(""),
    snow: tiers.map(({ snow }) => both(snow)).join(""),
  };
}

/** One pleat of a hanging sheet. */
interface Pleat {
  readonly d: string;
  readonly side: "lit" | "shade";
  /** How brightly it is lit, 0 to 1. */
  readonly light: number;
}

/** A sheet folded into narrow pleats that hangs in the air with its hem along the
 * points, from the left to the right. The pleats rise by `rise` px and lean by `lean`
 * px on the way. The same hem with another `glow` is lit in other places. */
export function pleats(
  hem: readonly Point[],
  {
    seed,
    glow = seed,
    rise,
    lean = 0,
    wide = 8,
  }: {
    seed: string;
    glow?: string;
    rise: number;
    lean?: number;
    wide?: number;
  },
): readonly Pleat[] {
  const gap = 2;
  const places = trace(hem, gap);
  const last = places.length - 1;
  const random = seededRandom(`${seed}/wide`);
  const [tall, light] = [noise(`${seed}/tall`, 30), noise(`${glow}/light`, 52)];
  const folds: (Pleat & { y: number })[] = [];
  /** How far it runs out at each end. */
  const end = Math.min(76, last * gap * 0.3);
  for (let start = 0, order = 0; start < last; order += 1) {
    const next = Math.min(
      last,
      start + Math.max(2, Math.round((wide * (0.6 + random() * 0.8)) / gap)),
    );
    const [from, to] = [places[start], places[next]];
    const way = start * gap;
    const open = eased(
      Math.min(1, (way + 6) / end, ((last - start) * gap) / end),
    );
    const high = rise * (0.8 + 0.26 * tall(way)) * (0.6 + 0.4 * open);
    // Every second fold stands a little lower, as in a pleated sheet.
    const [a, b] = order % 2 ? [1.5, 0] : [0, 1.5];
    // Where the hem is steep, more of the sheet stands behind each other.
    const steep = 1 - (to.x - from.x) / ((next - start) * gap);
    folds.push({
      y: Math.max(from.y, to.y),
      d: `M${at(from.x, from.y + a)}L${at(from.x + lean, from.y - high)}L${at(to.x + lean, to.y - high)}L${at(to.x, to.y + b)}Z`,
      side: order % 2 ? "shade" : "lit",
      light: open * Math.min(1, 0.72 + 0.28 * light(way) + steep * 0.6),
    });
    start = next;
  }
  // The lower pleat lies in front, so a seam stays one clean line.
  return folds.toSorted((a, b) => a.y - b.y);
}

/** A closed smooth shape through the points. */
export function blob(points: readonly Point[]): string {
  const near = (index: number) =>
    points[(index + points.length) % points.length];
  const steps = points.map((from, index) => {
    const [before, to, after] = [
      near(index - 1),
      near(index + 1),
      near(index + 2),
    ];
    const pull = (a: Point, b: Point, axis: 0 | 1) => (b[axis] - a[axis]) / 6;
    return `C${at(from[0] + pull(before, to, 0), from[1] + pull(before, to, 1))} ${at(to[0] - pull(from, after, 0), to[1] - pull(from, after, 1))} ${at(...to)}`;
  });
  return clockwise(`M${at(...points[0])}${steps.join("")}Z`);
}

/** Icicles as [x, length, width] that hang from y 0, each a little crooked. */
export function icicles(
  ...rods: readonly (readonly [x: number, length: number, width: number])[]
): Folded {
  return join(
    ...rods.map(([x, length, width]) => {
      const half = (side: number) => {
        const p = (across: number, down: number) =>
          at(x + (side * across * width) / 2, down * length);
        // Water froze on it in rings.
        return clockwise(
          `M${at(x, 0)}L${at(x + side * width * 0.62, 0)}C${p(1.05, 0.1)} ${p(0.74, 0.2)} ${p(0.78, 0.3)}C${p(0.82, 0.38)} ${p(0.5, 0.44)} ${p(0.52, 0.55)}C${p(0.54, 0.64)} ${p(0.26, 0.74)} ${p(0.22, 0.84)}Q${p(0.18, 0.96)} ${at(x, length)}Z`,
        );
      };
      return { lit: half(-1), shade: half(1) };
    }),
  );
}
