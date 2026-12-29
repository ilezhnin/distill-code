// What a harvest needs and the kit does not cut: ears of wheat, sheaves, fruit, leaves
// of oak and birch, strips of straw. As in the kit one unit is one px, what stands has
// its foot at (x, base), and every outline runs clockwise.
import {
  curve,
  disc,
  type Folded,
  leaf,
  type Place,
  type Point,
  polygon,
  seededRandom,
} from "../../kit";

const at = (x: number, y: number) =>
  `${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}`;

export const join = (...parts: readonly Folded[]): Folded => ({
  lit: parts.map(({ lit }) => lit).join(""),
  shade: parts.map(({ shade }) => shade).join(""),
});

/** Points of a thing at a place: so far along the way it points, so far to its right. */
export function frame({ x, y, turn }: Place) {
  const angle = (turn * Math.PI) / 180;
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  return (along: number, across: number): Point => [
    x + sin * along + cos * across,
    y - cos * along + sin * across,
  ];
}

/** Places on a line that leaves `start` and bends by `nod` degrees until its end. */
function bow(
  start: Place,
  length: number,
  nod: number,
  steps: number,
): Place[] {
  const places = [start];
  for (let step = 0; step < steps; step += 1) {
    const { x, y, turn } = places[step];
    const next = turn + nod / steps;
    const [nx, ny] = frame({ x, y, turn: (turn + next) / 2 })(
      length / steps,
      0,
    );
    places.push({ x: nx, y: ny, turn: next });
  }
  return places;
}

/** A strip along the places, from one width to the other. */
export function strip(places: readonly Place[], from: number, to: number) {
  const side = (hand: number) =>
    places.map((place, index): Point => {
      const share = index / (places.length - 1);
      return frame(place)(0, (hand * (from + (to - from) * share)) / 2);
    });
  return `${curve(side(-1))}L${curve(side(1).reverse()).slice(1)}Z`;
}

/** Places every `pitch` px on a smooth line through the points. */
export function along(points: readonly Point[], pitch: number): Place[] {
  const near = (index: number) =>
    points[Math.min(points.length - 1, Math.max(0, index))];
  const line: Point[] = [points[0]];
  for (let index = 0; index < points.length - 1; index += 1) {
    const [a, b, c, d] = [-1, 0, 1, 2].map((step) => near(index + step));
    for (let step = 1; step <= 24; step += 1) {
      const t = step / 24;
      const mix = (axis: 0 | 1) =>
        b[axis] +
        0.5 *
          t *
          (c[axis] -
            a[axis] +
            t *
              (2 * a[axis] -
                5 * b[axis] +
                4 * c[axis] -
                d[axis] +
                t * (3 * (b[axis] - c[axis]) + d[axis] - a[axis])));
      line.push([mix(0), mix(1)]);
    }
  }
  const places: Place[] = [];
  let gone = 0;
  for (let index = 1; index < line.length; index += 1) {
    const [[ax, ay], [bx, by]] = [line[index - 1], line[index]];
    const length = Math.hypot(bx - ax, by - ay);
    const turn = (Math.atan2(bx - ax, ay - by) * 180) / Math.PI;
    while (length > 0 && places.length * pitch <= gone + length) {
      const share = (places.length * pitch - gone) / length;
      places.push({
        x: ax + (bx - ax) * share,
        y: ay + (by - ay) * share,
        turn,
      });
    }
    gone += length;
  }
  return places;
}

/** Whether a side that faces `turn` looks at the light of the room. */
const faces = (turn: number) => Math.cos(((turn + 38.5) * Math.PI) / 180) >= 0;

/** A flat plait of straw along a line: slanted cells that meet in its middle. */
export function plait(
  points: readonly Point[],
  width: number,
  pitch = width * 0.6,
): Folded & { back: string } {
  const places = along(points, pitch);
  const [lit, shade]: [string[], string[]] = [[], []];
  for (const place of places) {
    for (const side of [-1, 1]) {
      const p = frame(place);
      const late = side > 0 ? pitch / 2 : 0;
      const cell = polygon(
        [
          p(late, side * -0.3),
          p(late + pitch * 0.72, (side * width) / 2),
          p(late + pitch * 1.52, (side * width) / 2),
          p(late + pitch * 0.86, side * -0.3),
        ],
        width * 0.12,
      );
      (faces(place.turn + side * 90) ? lit : shade).push(cell);
    }
  }
  return {
    lit: lit.join(""),
    shade: shade.join(""),
    back: strip(places, width * 0.92, width * 0.92),
  };
}

/** A smooth closed outline through the points. */
export function pebble(points: readonly Point[]): string {
  const near = (index: number) =>
    points[(index + points.length) % points.length];
  let d = `M${at(...points[0])}`;
  for (let index = 0; index < points.length; index += 1) {
    const [[ax, ay], [bx, by], [cx, cy], [dx, dy]] = [-1, 0, 1, 2].map((step) =>
      near(index + step),
    );
    d += `C${at(bx + (cx - ax) / 6, by + (cy - ay) / 6)} ${at(cx - (dx - bx) / 6, cy - (dy - by) / 6)} ${at(cx, cy)}`;
  }
  return `${d}Z`;
}

/** A long blade that bends over: a leaf of wheat, a husk, a ribbon with a point. */
function blade(
  start: Place,
  {
    length,
    width,
    nod = 0,
    full = 0.35,
  }: { length: number; width: number; nod?: number; full?: number },
): string {
  const places = bow(start, length, nod, 8);
  const side = (hand: number) =>
    places.map((place, index): Point => {
      const share = index / (places.length - 1);
      const wide =
        share < full
          ? 0.45 + 0.55 * Math.sin((Math.PI / 2) * (share / full))
          : Math.cos((Math.PI / 2) * ((share - full) / (1 - full))) ** 0.8;
      return frame(place)(0, (hand * wide * width) / 2);
    });
  return `${curve(side(-1))}L${curve(side(1).reverse()).slice(1)}Z`;
}

/** The same blade, folded along its rib. */
export function husk(
  start: Place,
  {
    length,
    width,
    nod = 0,
    full = 0.35,
  }: { length: number; width: number; nod?: number; full?: number },
): Folded {
  const places = bow(start, length, nod, 8);
  const rim = (hand: number) =>
    places.map((place, index): Point => {
      const share = index / (places.length - 1);
      const wide =
        share < full
          ? 0.45 + 0.55 * Math.sin((Math.PI / 2) * (share / full))
          : Math.cos((Math.PI / 2) * ((share - full) / (1 - full))) ** 0.8;
      return frame(place)(0, (hand * wide * width) / 2);
    });
  const rib = places.map(({ x, y }): Point => [x, y]);
  const left = `${curve(rim(-1))}L${curve(rib.toReversed()).slice(1)}Z`;
  const right = `${curve(rib)}L${curve(rim(1).toReversed()).slice(1)}Z`;
  return faces(places[4].turn - 90)
    ? { lit: left, shade: right }
    : { lit: right, shade: left };
}

export interface Ear {
  readonly grains: Folded;
  /** The long bristles, for a Line. */
  readonly awns: string;
  /** The straw inside the ear, which shows between its two rows of grains. */
  readonly core: string;
}

/** An ear of wheat that leaves `root` and hangs over by `nod` degrees. */
export function ear(
  root: Place,
  {
    length,
    nod = 0,
    rows = 7,
    awn = 0.42,
    plump = 0.44,
  }: {
    length: number;
    nod?: number;
    rows?: number;
    awn?: number;
    plump?: number;
  },
): Ear {
  const spine = bow(root, length * 0.84, nod, rows * 2);
  const grains: Folded[] = [];
  let awns = "";
  for (let row = 0; row < rows; row += 1) {
    const share = row / (rows - 1);
    // Slim where it grows from the straw, full below the middle, slim at the tip.
    const size =
      length * 0.3 * (0.72 + 0.28 * Math.sin(Math.PI * (0.22 + share * 0.72)));
    for (const side of [-1, 1]) {
      const place = spine[row * 2 + (side > 0 ? 1 : 0)];
      const turn = place.turn + side * (27 - 8 * share);
      const [x, y] = frame(place)(0, side * length * 0.028);
      grains.push(
        leaf({ x, y, turn, length: size, width: size * plump, belly: 0.44 }),
      );
      if (awn && row > 0) {
        const [tx, ty] = frame({ x, y, turn })(size * 0.92, 0);
        const reach = length * awn * (1.05 - 0.35 * share);
        const end = frame({
          x: tx,
          y: ty,
          turn: place.turn + side * (17 - 7 * share),
        })(reach, 0);
        awns += `M${at(tx, ty)}L${at(...end)}`;
      }
    }
  }
  const tip = spine[spine.length - 1];
  grains.push(
    leaf({ ...tip, length: length * 0.22, width: length * 0.22 * plump }),
  );
  return {
    grains: join(...grains.reverse()),
    awns,
    core: strip(spine, length * 0.05, length * 0.03),
  };
}

/** The viewBox of what these outlines draw, with `room` px around it. Its numbers are
 * even, so at 150 % the drawing keeps its pixels. */
export function boxOf(room: number, ...outlines: readonly string[]): string {
  const values = (outlines.join("").match(/-?[\d.]+/g) ?? []).map(Number);
  const reach = (axis: 0 | 1) => {
    const own = values.filter((_, index) => index % 2 === axis);
    const from = 2 * Math.floor((Math.min(...own) - room) / 2);
    return [from, 2 * Math.ceil((Math.max(...own) + room - from) / 2)];
  };
  const [[left, width], [top, height]] = [reach(0), reach(1)];
  return `${left} ${top} ${width} ${height}`;
}

export interface Stalk extends Ear {
  /** The straw from the ground to the ear, thicker at its foot. */
  readonly straw: string;
  /** The leaves that grow from its joints. */
  readonly blades: string;
}

/**
 * A stalk of ripe wheat. It leaves the ground at (x, base) with `lean` degrees, and the
 * weight of the ear bends it over by `bend` more, most of it near the end. `leaves` are
 * [share of the straw, length in px, degrees it bends]: to the left below 0.
 */
export function stalk({
  x,
  base,
  height,
  lean = 0,
  bend = 60,
  length = 48,
  nod = 24,
  thick = 2.6,
  leaves = [],
  rows,
  awn,
  plump,
}: {
  x: number;
  base: number;
  /** Length of the straw, along its bend. */
  height: number;
  lean?: number;
  bend?: number;
  /** Of the ear, and how far it hangs over in itself. */
  length?: number;
  nod?: number;
  thick?: number;
  leaves?: readonly (readonly [share: number, length: number, nod: number])[];
  rows?: number;
  awn?: number;
  plump?: number;
}): Stalk {
  const steps = 22;
  const places: Place[] = [{ x, y: base, turn: lean }];
  for (let step = 1; step <= steps; step += 1) {
    const before = places[step - 1];
    const turn = lean + bend * (step / steps) ** 3.4;
    const [nx, ny] = frame({ ...before, turn: (before.turn + turn) / 2 })(
      height / steps,
      0,
    );
    places.push({ x: nx, y: ny, turn });
  }
  return {
    straw: strip(
      places.filter((_, index) => index % 2 === 0),
      thick,
      thick * 0.6,
    ),
    blades: leaves
      .map(([share, long, over]) => {
        const place = places[Math.round(share * steps)];
        return blade(
          { ...place, turn: place.turn + Math.sign(over) * 9 },
          { length: long, width: long * 0.088, nod: over, full: 0.3 },
        );
      })
      .join(""),
    ...ear(places[steps], { length, nod, rows, awn, plump }),
  };
}

export interface Sheaf {
  readonly straw: Folded;
  readonly ears: Folded;
  readonly band: string;
}

/** A tied sheaf on the ground. Holds from 14 px. */
export function sheaf({
  x,
  base,
  height,
  width = height * 0.62,
  ears = 7,
}: {
  x: number;
  base: number;
  height: number;
  width?: number;
  ears?: number;
}): Sheaf {
  const waist = base - height * 0.46;
  const [half, tight] = [width * 0.4, width * 0.15];
  const foot = (side: number) => {
    // Three bundles of straw with a slit between them.
    const p = (share: number, up = 0): Point => [
      x + side * half * share,
      base - up * height,
    ];
    return polygon([
      [x, waist],
      [x + side * tight, waist],
      p(1, 0.02),
      p(0.7),
      p(0.58, 0.1),
      p(0.5),
      p(0.22, 0.01),
      p(0.12, 0.11),
      [x, base],
    ]);
  };
  const heads = Array.from({ length: ears }, (_, index) => {
    const out = (index / (ears - 1)) * 2 - 1;
    const turn = out * 40;
    const [fx, fy] = [x + out * tight * 0.7, waist + height * 0.03];
    return {
      depth: Math.abs(out),
      cut: leaf({
        x: fx,
        y: fy,
        turn,
        length: height * (0.6 - 0.12 * Math.abs(out)),
        width: height * 0.17,
        belly: 0.62,
      }),
    };
  });
  return {
    straw: { lit: foot(-1), shade: foot(1) },
    ears: join(
      ...heads.sort((a, b) => b.depth - a.depth).map(({ cut }) => cut),
    ),
    band: polygon(
      [
        [x - tight * 1.25, waist - height * 0.045],
        [x + tight * 1.25, waist - height * 0.045],
        [x + tight * 1.3, waist + height * 0.045],
        [x - tight * 1.3, waist + height * 0.045],
      ],
      height * 0.02,
    ),
  };
}

interface Apple {
  readonly skin: Folded;
  readonly stalk: string;
}

/** An apple around (x, y), folded down its middle. Holds from r 3. */
export function apple(x: number, y: number, r: number, turn = 0): Apple {
  const place = frame({ x, y, turn });
  const half = (side: number) => {
    const p = (across: number, up: number) =>
      at(...place(up * r, side * across * r));
    const [top, foot] = [p(0, 0.72), p(0, -0.84)];
    const outline = `C${p(0.16, 0.98)} ${p(0.62, 1.04)} ${p(0.88, 0.68)}C${p(1.14, 0.28)} ${p(0.98, -0.42)} ${p(0.62, -0.8)}C${p(0.42, -1)} ${p(0.16, -0.98)} ${foot}`;
    // The left half runs the other way round.
    return side > 0
      ? `M${top}${outline}Z`
      : `M${foot}C${p(0.16, -0.98)} ${p(0.42, -1)} ${p(0.62, -0.8)}C${p(0.98, -0.42)} ${p(1.14, 0.28)} ${p(0.88, 0.68)}C${p(0.62, 1.04)} ${p(0.16, 0.98)} ${top}Z`;
  };
  const [from, bend, to] = [
    place(r * 0.6, 0),
    place(r * 1.1, 0),
    place(r * 1.42, r * 0.26),
  ];
  return {
    skin: { lit: half(-1), shade: half(1) },
    stalk: `M${at(...from)}Q${at(...bend)} ${at(...to)}`,
  };
}

/** A leaf with round lobes, from its stalk at 0 0 upwards. */
export function oakLeaf(length: number, turn = 0, x = 0, y = 0): Folded {
  const place = frame({ x, y, turn });
  // Along the rib and out, notch and lobe in turn.
  const rim: readonly Point[] = [
    [0.02, 0.012],
    [0.14, 0.035],
    [0.2, 0.15],
    [0.3, 0.2],
    [0.355, 0.1],
    [0.42, 0.085],
    [0.46, 0.24],
    [0.58, 0.29],
    [0.63, 0.13],
    [0.69, 0.11],
    [0.74, 0.23],
    [0.85, 0.22],
    [0.89, 0.1],
    [0.965, 0.08],
    [1, 0],
  ];
  const half = (side: number) => {
    const points = rim.map(([along, across]) =>
      place(along * length, side * across * length),
    );
    const run = side < 0 ? points : points.toReversed();
    return `${curve(run)}L${at(...place(0, 0))}Z`;
  };
  const upright =
    Math.cos((turn * Math.PI) / 180) * 0.62 +
    Math.sin((turn * Math.PI) / 180) * 0.78;
  const [left, right] = [half(-1), half(1)];
  return upright >= 0
    ? { lit: left, shade: right }
    : { lit: right, shade: left };
}

/** A birch leaf: broad near its stalk, notched, with a long point. */
export const birchLeaf = (length: number, turn = 0, x = 0, y = 0): Folded =>
  leaf({
    x,
    y,
    turn,
    length,
    width: length * 0.74,
    belly: 0.32,
    teeth: 7,
    deep: 0.16,
  });

/** Discs as [x, y, r]. */
export const berries = (
  places: readonly (readonly [number, number, number])[],
) => places.map(([x, y, r]) => disc(x, y, r)).join("");

/** The leaf of a rowan: pairs of leaflets on a rib, and one at its end. */
export function pinnate(
  root: Place,
  {
    length,
    nod = 0,
    pairs = 5,
    leaflet = length * 0.32,
  }: { length: number; nod?: number; pairs?: number; leaflet?: number },
): { leaflets: Folded; rib: string } {
  const spine = bow(root, length, nod, pairs * 2 + 2);
  const cuts: Folded[] = [];
  const grow = ({ x, y }: Place, turn: number, size: number) =>
    cuts.push(
      leaf({
        x,
        y,
        turn,
        length: size,
        width: size * 0.36,
        belly: 0.42,
        teeth: 5,
        deep: 0.14,
      }),
    );
  for (let pair = 0; pair < pairs; pair += 1) {
    const place = spine[pair * 2 + 2];
    const size =
      leaflet * (0.8 + 0.2 * Math.sin((Math.PI * (pair + 0.6)) / pairs));
    for (const side of [-1, 1])
      grow(place, place.turn + side * (66 - pair * 3), size);
  }
  const tip = spine[spine.length - 1];
  grow(tip, tip.turn, leaflet);
  return {
    leaflets: join(...cuts),
    rib: strip(spine, 1.5, 0.8),
  };
}

interface Cob {
  /** What shows between the grains. */
  readonly core: string;
  readonly grains: string;
  /** The few grains of another colour. */
  readonly odd: string;
}

/** A cob of maize that hangs from (x, y) and points down, turned by `turn`. */
export function cob({
  x,
  y,
  turn = 0,
  length,
  width,
  rows = 12,
  seed,
}: {
  x: number;
  y: number;
  turn?: number;
  length: number;
  width: number;
  rows?: number;
  seed: string;
}): Cob {
  const random = seededRandom(seed);
  const place = frame({ x, y, turn: turn + 180 });
  const half = (share: number) =>
    (width / 2) *
    (share < 0.45
      ? 0.84 + 0.16 * Math.sin((Math.PI / 2) * (share / 0.45))
      : Math.sqrt(Math.max(0, 1 - ((share - 0.45) / 0.57) ** 2.4)));
  const p = (share: number, round: number) =>
    place(share * length, -round * half(share));
  // Seen from the front, the outer columns turn away.
  const columns = [-1, -0.84, -0.46, 0, 0.46, 0.84, 1];
  let [grains, odd] = ["", ""];
  for (let column = 0; column < 6; column += 1) {
    const [a, b] = [columns[column] + 0.025, columns[column + 1] - 0.025];
    for (let row = 0; row < rows; row += 1) {
      const from = (row + (column % 2) * 0.5) / (rows + 0.5);
      const to = Math.min(0.995, from + 0.88 / (rows + 0.5));
      const cell = polygon(
        [p(from, a), p(from, b), p(to, b), p(to, a)],
        width * 0.075,
      );
      if (random() < 0.13) odd += cell;
      else grains += cell;
    }
  }
  const rim = Array.from({ length: 13 }, (_, index) => index / 12);
  return {
    core: `${curve(rim.map((share) => p(share, -1)))}L${curve(rim.toReversed().map((share) => p(share, 1))).slice(1)}Z`,
    grains,
    odd,
  };
}

interface Acorn {
  readonly nut: Folded;
  readonly cup: string;
  readonly stalk: string;
}

/** An acorn whose cup hangs at (x, y), pointing down when `turn` is 0. */
export function acorn(x: number, y: number, length: number, turn = 0): Acorn {
  const place = frame({ x, y, turn: turn + 180 });
  const p = (along: number, across: number) =>
    at(...place(along * length, -across * length));
  const side = (hand: number) =>
    `M${p(0.24, 0)}L${p(0.24, hand * 0.3)}C${p(0.55, hand * 0.33)} ${p(0.84, hand * 0.2)} ${p(0.93, hand * 0.05)}L${p(1.04, 0)}Z`;
  return {
    nut: { lit: side(-1), shade: side(1) },
    cup: `M${p(0.36, -0.36)}C${p(0.1, -0.42)} ${p(-0.02, -0.18)} ${p(-0.02, 0)}C${p(-0.02, 0.18)} ${p(0.1, 0.42)} ${p(0.36, 0.36)}Q${p(0.42, 0)} ${p(0.36, -0.36)}Z`,
    stalk: `M${p(0, 0)}L${p(-0.26, 0.03)}`,
  };
}
