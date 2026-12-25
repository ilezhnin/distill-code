// Flock's own birds: the dart of its mark, folded along its axis, and the same bird
// on its feet.
import { Cast, Fold, type Folded, type Point, polygon, Sheet } from "../../kit";

interface Put {
  readonly x: number;
  readonly y: number;
  readonly scale?: number;
  /** Looks to the left. The light on it still comes from the top left. */
  readonly flip?: boolean;
  /** Degrees around its 0 0, up with the beak when they are negative. */
  readonly turn?: number;
}

/** Moves path data with absolute commands only. */
export function placed(
  d: string,
  { x, y, scale = 1, flip = false, turn = 0 }: Put,
): string {
  const angle = (turn * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle) * scale, Math.sin(angle) * scale];
  const side = flip ? -1 : 1;
  const round = (value: number) => Math.round(value * 100) / 100;
  return d.replace(/(-?[\d.]+)\s+(-?[\d.]+)/g, (_, dx, dy) => {
    const across = dx * cos - dy * sin;
    return `${round(x + across * side)} ${round(y + dx * sin + dy * cos)}`;
  });
}

export interface DartProps {
  readonly x: number;
  readonly y: number;
  /** Px for one unit of the mark: the dart is 13 of them long. */
  readonly unit: number;
  /** Degrees, 0 to the right. In the mark all of them fly 30 up. */
  readonly turn?: number;
}

/** The dart exactly as in the mark. The fold runs from its tip to the notch. */
export function dart({ x, y, unit, turn = -30 }: DartProps): Folded {
  const angle = (turn * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle) * unit, Math.sin(angle) * unit];
  const p = (u: number, v: number): Point => [
    x + u * cos - v * sin,
    y + u * sin + v * cos,
  ];
  return {
    lit: polygon([p(8, 0), p(-2, 0), p(-5, -4.6)]),
    shade: polygon([p(8, 0), p(-5, 4.6), p(-2, 0)]),
  };
}

/** The bird on its feet, looking to the right. 0 0 is the wire between its feet. */
export const BODY =
  "M8.2 -10.6C8.3 -13.4 6.2 -15.2 3.7 -15.2C1.1 -15.2 -0.5 -13.6 -1.5 -11.4C-3.1 -8.7 -6.6 -7 -13.2 -5.4L-11.6 -2.7C-8.4 -3.1 -6.6 -3 -5.2 -2.5C-3.1 -1.3 -0.6 -0.9 1.6 -1C5.8 -1.2 8.2 -4.6 8.2 -10.6Z";
export const BEAK = "M7.2 -12.9L11.9 -11.1L7.6 -9.5Z";
/** Folded back it is the upper half of the dart. */
export const WING =
  "M4.3 -8.7C2.6 -10.3 -0.4 -10 -2.8 -8.4L-11.4 -4L-3 -3.3C1.6 -3 4.6 -5.2 4.3 -8.7Z";
export const LEGS =
  "M-0.7 -1.6L-0.7 0.4L0.3 0.4L0.3 -1.6ZM2.5 -1.6L2.5 0.4L3.5 0.4L3.5 -1.6Z";

export interface PerchedProps {
  readonly x: number;
  readonly base: number;
  readonly scale?: number;
  readonly flip?: boolean;
  /** Degrees it leans back, or forward when they are above 0. Its feet stay. */
  readonly lean?: number;
  /** The one that flies in front is coral, as in the mark. */
  readonly lead?: boolean;
}

export function Perched({
  x,
  base,
  scale = 1,
  flip,
  lean = 0,
  lead,
}: PerchedProps) {
  const put = { x, y: base, scale, flip };
  const body = (d: string) => placed(d, { ...put, turn: lean });
  const tone = lead ? "lead" : "bird";
  const [eyeX, eyeY] = body("5 -12").split(" ");
  return (
    <>
      <Sheet tone="twig" edge={0} d={placed(LEGS, put)} />
      <Cast step={1}>
        <Sheet tone="gold" edge={0} d={body(BEAK)} />
        <Sheet tone={tone} d={body(BODY)} />
      </Cast>
      <Cast step={1}>
        <Sheet tone={`${tone}-wing`} d={body(WING)} />
      </Cast>
      <circle
        className="anniversary-eye"
        cx={eyeX}
        cy={eyeY}
        r={scale * 0.95}
      />
    </>
  );
}

export const Dart = ({
  lead,
  ...place
}: DartProps & { readonly lead?: boolean }) => (
  <Fold tone={lead ? "lead" : "bird"} {...dart(place)} />
);
