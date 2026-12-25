// The longer cuttings of the confetti: a ribbon that somebody drew over the back of a
// knife, and a strip that lies in a wave.
import { at as point, Cast, curve, type Point, Sheet } from "../../kit";

/** Px along its bent line for one winding, and the last half winding. With fewer of them
 * it looks like a letter. */
const TURN = 5.4;
const LAST = 6;

/** Every second half winding from the `first` one on. */
function windings(first: 0 | 1): string {
  /** A place on one of the two edges of the ribbon. */
  const at = (half: number, edge: -1 | 1): Point => {
    const x = (half - (LAST + 1) / 2) * (TURN / 2);
    const round = 3.6 - 0.012 * x * x;
    return [
      x + edge * 1.3,
      0.02 * x * x - 0.7 - Math.cos(half * Math.PI) * round,
    ];
  };
  let d = "";
  for (let from: number = first; from <= LAST; from += 2) {
    const line = (edge: -1 | 1) =>
      Array.from({ length: 9 }, (_, step) => at(from + step / 8, edge));
    d += `${curve(line(1))}L${curve(line(-1).reverse()).slice(1)}Z`;
  }
  return d;
}
const [ahead, behind] = [windings(0), windings(1)];

/** The sides of a strip that lies in a wave: every second one from the `first` on. Its
 * ends are cut straight, or a small one looks like a bird. */
function bends(first: 0 | 1): string {
  const [long, soft, rise, half] = [7, 2.9, 2.2, 2.6];
  let d = "";
  for (let bend: number = first; bend < 3; bend += 2) {
    const [left, right] = [(bend - 1.5) * long, (bend - 0.5) * long];
    const [from, to] = bend % 2 ? [rise, -rise] : [-rise, rise];
    d += `M${point(left, from - half)}C${point(left + soft, from - half)} ${point(right - soft, to - half)} ${point(right, to - half)}`;
    d += `L${point(right, to + half)}C${point(right - soft, to + half)} ${point(left + soft, from + half)} ${point(left, from + half)}Z`;
  }
  return d;
}
const [outer, inner] = [bends(0), bends(1)];

/** The tones of its two faces. What comes to the front shows one of them, what goes
 * behind the other. */
interface Faces {
  readonly outside: string;
  readonly inside: string;
}

/** 21 px long. */
export const Ribbon = ({ outside, inside }: Faces) => (
  <Cast step={2}>
    <Sheet tone={inside} edge={0} d={behind} />
    <Sheet tone={outside} d={ahead} />
  </Cast>
);

/** As long. */
export const Wave = ({ outside, inside }: Faces) => (
  <Cast step={2}>
    <Sheet tone={inside} edge={0} d={inner} />
    <Sheet tone={outside} d={outer} />
  </Cast>
);
