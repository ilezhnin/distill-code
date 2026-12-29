// The scissors of this occasion: round lanterns, plum blossoms, cloud scrolls,
// tassels and coins. The rules are those of kit/paper/scissors.ts.
import {
  at,
  bough,
  clockwise,
  curve,
  cut,
  disc,
  type Folded,
  frame,
  halves,
  hill,
  join,
  type Place,
  type Point,
  polygon,
  strip,
  trace,
} from "../../kit";

/** Plum: five round petals that touch, without the notch of a cherry. One of them
 * alone is a petal on the ground. */
export function plum({
  x = 0,
  y = 0,
  turn = 0,
  r,
  petals = 5,
  wide: broad = 0.44,
}: Partial<Place> & {
  readonly r: number;
  readonly petals?: number;
  /** Half the width of a petal as a share of `r`. */
  readonly wide?: number;
}): Folded {
  const wide = broad * r;
  return join(
    ...Array.from({ length: petals }, (_, index) => {
      const own = turn + (360 / petals) * index;
      const place = frame(x, y, own);
      const p = (along: number, across: number) =>
        at(...place(along * r, across * wide));
      return halves(
        own,
        `M${p(0.04, 0)}L${p(1, 0)}C${p(1, -0.56)} ${p(0.86, -1)} ${p(0.62, -1)}C${p(0.34, -1)} ${p(0.16, -0.5)} ${p(0.04, 0)}Z`,
        `M${p(0.04, 0)}C${p(0.16, 0.5)} ${p(0.34, 1)} ${p(0.62, 1)}C${p(0.86, 1)} ${p(1, 0.56)} ${p(1, 0)}Z`,
      );
    }),
  );
}

/** A petal that has come off and lies towards `turn`: a small notch in its round end,
 * and one side curled over, which shows the darker paper as a lip. `hand` -1 curls the
 * other side, so that the lip can always look away from the light. */
export function fallen(
  turn: number,
  r: number,
  broad: number,
  hand: 1 | -1 = 1,
): Folded {
  const place = frame(0, 0, turn);
  const p = (along: number, across: number) =>
    at(...place((along * 2 - 1) * r, across * hand * broad * r));
  return {
    lit: clockwise(
      `M${p(0.02, 0)}C${p(0.14, -0.5)} ${p(0.32, -1)} ${p(0.62, -1)}C${p(0.86, -1)} ${p(1.03, -0.58)} ${p(1, -0.16)}L${p(0.93, 0)}C${p(0.94, 0.34)} ${p(0.76, 0.62)} ${p(0.54, 0.56)}C${p(0.32, 0.5)} ${p(0.14, 0.24)} ${p(0.02, 0)}Z`,
    ),
    shade: clockwise(
      `M${p(0.02, 0)}C${p(0.14, 0.24)} ${p(0.32, 0.5)} ${p(0.54, 0.56)}C${p(0.76, 0.62)} ${p(0.94, 0.34)} ${p(0.93, 0)}L${p(1, 0.2)}C${p(1.02, 0.6)} ${p(0.86, 1)} ${p(0.62, 1)}C${p(0.32, 1)} ${p(0.14, 0.5)} ${p(0.02, 0)}Z`,
    ),
  };
}

/** A blossom as a hole pattern: petals with strips of paper left between them, and
 * the dots around its heart. */
export function cutPlum({
  x = 0,
  y = 0,
  turn = 0,
  r,
}: Partial<Place> & { readonly r: number }) {
  return (
    Array.from({ length: 5 }, (_, index) => {
      const place = frame(x, y, turn + 72 * index);
      const p = (along: number, across: number) =>
        at(...place(along * r, across * r));
      const [dx, dy] = place(r * 0.33, 0);
      return `M${p(0.46, 0)}C${p(0.46, -0.2)} ${p(0.5, -0.4)} ${p(0.7, -0.4)}C${p(0.88, -0.4)} ${p(1, -0.22)} ${p(1, 0)}C${p(1, 0.22)} ${p(0.88, 0.4)} ${p(0.7, 0.4)}C${p(0.5, 0.4)} ${p(0.46, 0.2)} ${p(0.46, 0)}Z${r > 9 ? disc(dx, dy, r * 0.075) : ""}`;
    }).join("") + disc(x, y, r * 0.12)
  );
}

/** The filaments of a blossom as a thin star, and the anthers on their ends. */
export function stamens({
  x = 0,
  y = 0,
  turn = 0,
  r,
  count = 7,
}: Partial<Place> & { readonly r: number; readonly count?: number }) {
  const ends = Array.from({ length: count }, (_, index) => {
    const own = turn + 11 + (360 / count) * index;
    return frame(x, y, own)(r * (index % 2 ? 0.86 : 1), 0);
  });
  return {
    threads: ends.map((end) => `M${at(x, y)}L${at(...end)}`).join(""),
    anthers: ends
      .map(([ex, ey]) => disc(ex, ey, Math.max(0.5, r * 0.16)))
      .join(""),
  };
}

interface LanternShape {
  /** Every gore folded along its middle, the halves in turn. */
  readonly skin: Folded;
  /** The seams between the gores, for thin strips. */
  readonly ribs: string;
  /** Puts a flat drawing in px on the skin, its 0 0 at so many degrees from the
   * middle and at a height from -1, the upper cap, to 1. */
  wrap(d: string, degrees: number, level: number): string;
  /** A collar of gold paper around a cap, `deep` px long, with a scallop for each
   * gore. `side` is -1 for the upper cap and 1 for the lower one. */
  collar(side: -1 | 1, deep: number): string;
}

/** A round lantern around (0, 0). `neck` is the width of its caps. */
export function roundLantern({
  width,
  height,
  neck,
  gores = 8,
}: {
  readonly width: number;
  readonly height: number;
  readonly neck: number;
  readonly gores?: number;
}): LanternShape {
  const [w, h, n] = [width / 2, height / 2, neck / 2];
  // One quarter of the outline, from the cap to the belly.
  const profile = [
    [n, -h],
    [n + (w - n) * 0.66, -h * 0.98],
    [w, -h * 0.6],
    [w, 0],
  ] as const;
  const bezier = (axis: 0 | 1, t: number) => {
    const u = 1 - t;
    return (
      u ** 3 * profile[0][axis] +
      3 * u * u * t * profile[1][axis] +
      3 * u * t * t * profile[2][axis] +
      t ** 3 * profile[3][axis]
    );
  };
  const half = (level: number) => {
    const y = -Math.min(1, Math.abs(level)) * h;
    let [low, high] = [0, 1];
    for (let step = 0; step < 24; step += 1) {
      const middle = (low + high) / 2;
      if (bezier(1, middle) < y) low = middle;
      else high = middle;
    }
    return bezier(0, (low + high) / 2);
  };
  const share = (order: number) =>
    Math.sin(((order / (gores * 2)) * 180 - 90) * (Math.PI / 180));
  /** A seam from the upper cap to the lower one, or back. */
  const down = (s: number) => {
    const p = (index: number, mirror: number) =>
      at(profile[index][0] * s, profile[index][1] * mirror);
    return `C${p(1, 1)} ${p(2, 1)} ${p(3, 1)}C${p(2, -1)} ${p(1, -1)} ${p(0, -1)}`;
  };
  const up = (s: number) => {
    const p = (index: number, mirror: number) =>
      at(profile[index][0] * s, profile[index][1] * mirror);
    return `C${p(1, -1)} ${p(2, -1)} ${p(3, 1)}C${p(2, 1)} ${p(1, 1)} ${p(0, 1)}`;
  };
  let [lit, shade, ribs] = ["", "", ""];
  for (let order = 0; order < gores * 2; order += 1) {
    const [a, b] = [share(order), share(order + 1)];
    const side = `M${at(n * a, -h)}L${at(n * b, -h)}${down(b)}L${at(n * a, h)}${up(a)}Z`;
    if (order % 2) shade += side;
    else lit += side;
    if (order % 2 === 0 && order) ribs += `M${at(n * a, -h)}${down(a)}`;
  }
  const onSkin = (degrees: number, level: number) =>
    at(
      Math.sin((Math.max(-90, Math.min(90, degrees)) * Math.PI) / 180) *
        half(level),
      level * h,
    );
  return {
    skin: { lit, shade },
    ribs,
    wrap: (d, degrees, level) =>
      d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) =>
        onSkin(degrees + (+x / w) * (180 / Math.PI), level + +y / h),
      ),
    collar: (side, deep) => {
      const step = 180 / gores;
      const [hem, low] = [1 - (deep * 0.62) / h, 1 - (deep * 1.18) / h];
      // Down the outline of the skin, along the scallops and up again.
      const outline = Array.from(
        { length: 9 },
        (_, index) => 1 + (hem - 1) * (index / 8),
      );
      const scallops = Array.from({ length: gores }, (_, gore) => {
        const [a, b] = [-90 + gore * step, -90 + (gore + 1) * step];
        const p = (degrees: number, level: number) =>
          onSkin(degrees, side * level);
        return `C${p(a + step * 0.1, low)} ${p(b - step * 0.1, low)} ${p(b, hem)}`;
      });
      const flank = (degrees: number, levels: readonly number[]) =>
        levels.map((level) => onSkin(degrees, side * level)).join("L");
      return `M${flank(-90, outline)}${scallops.join("")}L${flank(90, outline.toReversed())}Z`;
    },
  };
}

export interface Limb {
  readonly thick: number;
  readonly thin: number;
  readonly line: readonly Point[];
}

/** A tree from its limbs: the wood as one sheet, and the places on it. */
export function grow(limbs: readonly Limb[]) {
  const ways = limbs.map(({ line }) => trace(line, 0.5));
  return {
    wood: limbs.map((limb) => bough(limb).d).join(""),
    /** Of each entry the first two numbers, a limb and a share of its length, become
     * the x and y of that place. The others stay. */
    places: <Rest extends readonly number[]>(
      list: readonly (readonly [limb: number, share: number, ...Rest])[],
    ) =>
      list.map(
        ([limb, share, ...rest]): readonly [x: number, y: number, ...Rest] => {
          const { x, y } =
            ways[limb][Math.round((ways[limb].length - 1) * share)];
          return [x, y, ...rest];
        },
      ),
  };
}

/** A tassel from (0, 0) down: strips of paper that spread a little, the lit and the
 * shaded ones in turn. */
export function tassel(length: number, width: number, strips = 7): Folded {
  let [lit, shade] = ["", ""];
  for (let index = 0; index < strips; index += 1) {
    const [a, b] = [index / strips - 0.5, (index + 1) / strips - 0.5];
    const end = length * (1 - Math.abs(a + b) * 0.09 - (index % 2) * 0.035);
    const [top, foot] = [width * 0.52, width];
    const d = `M${at(a * top, 0)}L${at(b * top, 0)}Q${at(b * foot, length * 0.3)} ${at(b * foot, end)}L${at(a * foot, end)}Q${at(a * foot, length * 0.3)} ${at(a * top, 0)}Z`;
    if (index % 2) shade += d;
    else lit += d;
  }
  return { lit, shade };
}

/** The line of a scroll: from the contour at `from` degrees, clockwise from straight
 * up, it rolls in towards (x, y). `side` -1 rolls the other way. */
function scroll(
  x: number,
  y: number,
  r: number,
  from: number,
  side: 1 | -1,
  turns: number,
): string {
  const count = Math.round(turns * 9);
  return curve(
    Array.from({ length: count + 1 }, (_, index): Point => {
      const share = index / count;
      const angle = ((from + side * 360 * turns * share) * Math.PI) / 180;
      const far = r * (1 - 0.8 * share ** 0.8);
      return [x + Math.sin(angle) * far, y - Math.cos(angle) * far];
    }),
  );
}

interface Drift {
  /** The sheet in front: the lobes and the first stroke of the tail. */
  readonly head: string;
  /** The sheet behind it: one more lobe, and the long stroke of the tail. */
  readonly back: string;
  /** Where the lobes roll in. The lines open into the contour. */
  readonly rolls: string;
}

/** A cloud as paper cutters see one: two lobes that roll in towards each other, a
 * small one before them, and a tail that the wind has drawn out to the right. It
 * stands on the line y = 0 with the middle of its large lobe over `x`. */
export function drift(x: number, r: number, lobes: 1 | 2 | 3 = 3): Drift {
  const p = (across: number, up: number): Point => [x + across * r, -up * r];
  const lobe = (across: number, up: number, size: number) =>
    disc(...p(across, up), size * r);
  const foot = lobes > 1 ? 1.32 : 0.4;
  const near: readonly Point[] = [
    p(lobes > 2 ? -1.4 : -0.6, -0.1),
    p(-0.5, 0.5),
    p(foot, 0.9),
    p(foot + 0.8, 0.44),
    p(foot + 1.7, 0.15),
    p(foot + 3.1, -0.14),
  ];
  const far = strip(
    trace(
      [
        p(foot - 0.7, 1.02),
        p(foot + 0.7, 1.12),
        p(foot + 1.9, 0.66),
        p(foot + 3, 0.5),
        p(foot + 4, 0.74),
      ],
      2,
    ),
    (share) => r * (0.62 * (1 - share) ** 0.8 + 0.06),
  );
  return {
    head:
      hill(near, 1) +
      lobe(0, 0.86, 1) +
      (lobes > 1 ? lobe(1.32, 0.56, 0.72) : "") +
      (lobes > 2 ? lobe(-1.3, 0.4, 0.6) : ""),
    back: far + (lobes > 2 ? lobe(-0.86, 1.16, 0.62) : ""),
    rolls:
      scroll(...p(0, 0.86), r, lobes > 1 ? 74 : -148, lobes > 1 ? 1 : -1, 1.2) +
      (lobes > 1 ? scroll(...p(1.32, 0.56), 0.72 * r, -64, -1, 1) : "") +
      (lobes > 2 ? scroll(...p(-1.3, 0.4), 0.6 * r, 62, 1, 0.8) : ""),
  };
}

/** An upright rectangle from its top left corner. */
export const box = (x: number, y: number, width: number, height: number) =>
  polygon([
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ]);

/** A roof whose eaves curl up: `y` is the line of its eaves, `x` its middle. */
export function roof({
  x,
  y,
  width,
  height,
}: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}): string {
  const [w, h] = [width / 2, height];
  const p = (across: number, up: number) => at(x + across * w, y - up * h);
  return `M${p(-1, 0.34)}C${p(-0.82, -0.06)} ${p(-0.4, 0.12)} ${p(-0.24, 1)}L${p(0.24, 1)}C${p(0.4, 0.12)} ${p(0.82, -0.06)} ${p(1, 0.34)}C${p(0.95, 0.02)} ${p(0.88, -0.2)} ${p(0.78, -0.24)}Q${p(0, -0.36)} ${p(-0.78, -0.24)}C${p(-0.88, -0.2)} ${p(-0.95, 0.02)} ${p(-1, 0.34)}Z`;
}

/** An old coin: round, with a square hole. */
export function coin(x: number, y: number, r: number): string {
  const s = r * 0.3;
  return cut(disc(x, y, r), box(x - s, y - s, s * 2, s * 2));
}
