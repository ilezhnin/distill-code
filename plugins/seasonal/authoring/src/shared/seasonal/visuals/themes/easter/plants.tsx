// What grows here: folded blades, turf with a cut fringe, strands of a nest,
// primroses and dew.
import {
  at,
  Cast,
  type CastProps,
  curve,
  disc,
  Fold,
  type Folded,
  halves,
  leaf,
  type Point,
  Sheet,
  seededRandom,
  star,
} from "../../kit";

const radians = (turn: number) => (turn * Math.PI) / 180;

/** A strip that is folded along its spine and points to `turn`. */
function folded(
  spine: readonly Point[],
  wide: (share: number) => number,
  turn: number,
): Folded {
  const last = spine.length - 1;
  const side = (hand: number) => {
    const edge = spine.map(([x, y], index): Point => {
      const [ax, ay] = spine[Math.max(0, index - 1)];
      const [bx, by] = spine[Math.min(last, index + 1)];
      const long = Math.hypot(bx - ax, by - ay) || 1;
      const half = (wide(index / last) / 2) * hand;
      return [x - ((by - ay) / long) * half, y + ((bx - ax) / long) * half];
    });
    return `${curve(spine)}L${curve(edge.reverse()).slice(1)}Z`;
  };
  return halves(turn, side(-1), side(1));
}

export type Blade = readonly [
  x: number,
  base: number,
  /** Where it points at its foot, clockwise from straight up. */
  turn: number,
  length: number,
  width: number,
  /** How far it bends over until its tip, in degrees. */
  bend: number,
];

const STEPS = 8;

/** The rib of a blade, from its foot to its tip. */
function rib([x, base, turn, length, , bend]: Blade): Point[] {
  const line: Point[] = [[x, base]];
  for (let step = 0; step < STEPS; step += 1) {
    const angle = radians(turn + bend * ((step + 0.5) / STEPS) ** 1.6);
    const [px, py] = line[step];
    const stride = length / STEPS;
    line.push([px + Math.sin(angle) * stride, py - Math.cos(angle) * stride]);
  }
  return line;
}

/** A blade of grass, folded along its rib: broad in its middle, pointed at its end. */
export function blade(grown: Blade): Folded {
  const [, , turn, , width, bend] = grown;
  return folded(
    rib(grown),
    (share) =>
      width *
      (0.55 + 0.45 * Math.sin(Math.min(1, share / 0.45) * (Math.PI / 2))) *
      (1 - share ** 2.4),
    turn + bend * 0.35,
  );
}

/** A strand of a nest, from one end to the other, pointed at both. */
export function strand(
  from: Point,
  to: Point,
  sag: number,
  width: number,
): Folded {
  const steps = 10;
  const spine = Array.from({ length: steps + 1 }, (_, step): Point => {
    const share = step / steps;
    return [
      from[0] + (to[0] - from[0]) * share,
      from[1] + (to[1] - from[1]) * share + sag * 4 * share * (1 - share),
    ];
  });
  return folded(
    spine,
    (share) =>
      width *
      Math.sin(Math.PI * (0.04 + 0.92 * share)) ** 0.6 *
      (share === 0 || share === 1 ? 0 : 1),
    90,
  );
}

/** Blades of one tuft, from the back to the front. */
export function Tuft({
  tone = "grass",
  step = 2,
  glow,
  blades,
}: {
  tone?: string;
  step?: CastProps["step"];
  glow?: CastProps["glow"];
  blades: readonly Blade[];
}) {
  return (
    <Cast step={step} glow={glow}>
      {blades.map((each) => (
        <Fold key={each.join()} tone={tone} edge={0.6} {...blade(each)} />
      ))}
    </Cast>
  );
}

/** Ground whose upper edge is cut into blades. They are `tall` px high in the
 * middle, and none at both ends. */
export function turf(
  crest: readonly Point[],
  floor: number,
  {
    tall,
    step = 6,
    lean = -0.2,
    seed,
  }: {
    readonly tall: number;
    readonly step?: number;
    /** How far the tips lean to the right, as a share of their height. */
    readonly lean?: number;
    readonly seed: string;
  },
): string {
  const random = seededRandom(seed);
  const [first, last] = [crest[0][0], crest[crest.length - 1][0]];
  const ground = (x: number) => {
    const next = Math.max(
      1,
      crest.findIndex(([px]) => px >= x),
    );
    const [[ax, ay], [bx, by]] = [crest[next - 1], crest[next]];
    const share = (x - ax) / (bx - ax);
    return ay + (by - ay) * (share * share * (3 - 2 * share));
  };
  const count = Math.round((last - first) / step);
  let d = `M${at(first, floor)}L${at(first, ground(first))}`;
  for (let index = 0; index < count; index += 1) {
    const x = first + index * step;
    const next = Math.min(last, x + step);
    const share = (index + 0.5) / count;
    const ends = Math.min(1, share * 5, (1 - share) * 3.2);
    const wave = 0.62 + 0.38 * Math.sin(index * 0.83 + seed.length);
    const height = tall * ends * wave * (0.7 + random() * 0.5);
    const tip = x + step * 0.5 + height * (lean + (random() - 0.5) * 0.7);
    const top = ground(x) - height;
    d += `Q${at(x + step * 0.12, top + height * 0.5)} ${at(tip, top)}Q${at(x + step * 0.78, top + height * 0.56)} ${at(next, ground(next))}`;
  }
  return `${d}L${at(last, floor)}Z`;
}

/** One petal of a primrose in the form of a heart. */
function heart(x: number, y: number, turn: number, r: number): string {
  const angle = radians(turn);
  const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
  const p = (across: number, along: number) =>
    at(
      x + (cos * across + sin * along) * r,
      y + (sin * across - cos * along) * r,
    );
  return `M${p(0, 0.08)}C${p(-0.3, 0.3)} ${p(-0.62, 0.62)} ${p(-0.46, 0.88)}C${p(-0.36, 1.03)} ${p(-0.12, 1.02)} ${p(0, 0.86)}C${p(0.12, 1.02)} ${p(0.36, 1.03)} ${p(0.46, 0.88)}C${p(0.62, 0.62)} ${p(0.3, 0.3)} ${p(0, 0.08)}Z`;
}

/** A primrose: five petals over each other and a star of yolk in the middle. */
export function Primrose({
  x,
  y,
  r,
  turn = 0,
  step = 2,
}: {
  x: number;
  y: number;
  r: number;
  turn?: number;
  step?: CastProps["step"];
}) {
  return (
    <Cast step={step}>
      {[2, 3, 1, 4, 0].map((petal) => (
        <Sheet
          key={petal}
          tone="primrose"
          edge={Math.min(0.7, r * 0.05)}
          d={heart(x, y, turn + petal * 72, r)}
        />
      ))}
      <Sheet
        tone="yolk"
        edge={0}
        d={Object.values(
          star({ x, y, r: r * 0.46, turn, points: 5, inner: 0.52 }),
        ).join("")}
      />
      <Sheet tone="herb" edge={0} d={disc(x, y, r * 0.12)} />
    </Cast>
  );
}

/** The crinkled leaves under a primrose: `[turn, length]` from one place. */
export function Rosette({
  x,
  y,
  leaves,
}: {
  x: number;
  y: number;
  leaves: readonly (readonly [turn: number, length: number])[];
}) {
  return (
    <Cast step={2}>
      {leaves.map(([turn, length]) => (
        <Fold
          key={turn}
          tone="herb"
          edge={0.5}
          {...leaf({
            x,
            y,
            turn,
            length,
            width: length * 0.46,
            belly: 0.62,
            teeth: 7,
            deep: 0.12,
          })}
        />
      ))}
    </Cast>
  );
}

/** A drop of dew: on which blade, how far along it, and its radius. */
export type Drop = readonly [on: Blade, share: number, r: number];

/** The dew of the morning. Every drop holds the light of the lamp. */
export const Dew = ({ drops }: { drops: readonly Drop[] }) => (
  <Cast step={1}>
    {drops.map(([on, share, r]) => {
      const line = rib(on);
      const place = Math.min(share, 0.999) * STEPS;
      const [[ax, ay], [bx, by]] = line.slice(Math.floor(place));
      const x = ax + (bx - ax) * (place % 1);
      const y = ay + (by - ay) * (place % 1) + r * 0.3;
      return (
        <Sheet
          key={`${x} ${y}`}
          tone="dew"
          edge={0}
          lamp={[x - r * 0.35, y - r * 0.45, r * 1.5]}
          d={disc(x, y, r)}
        />
      );
    })}
  </Cast>
);
