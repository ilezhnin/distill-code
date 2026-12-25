// The black cat of the big picture. It sits under the ladder, in the light, and looks up.
import { Cast, disc, Paper, Pivot, Sheet } from "../../kit";
import { rod } from "./shapes";

export const BODY =
  "M2-42.6C-6.4-39.6-13.6-30.4-17-20.4C-20.6-12.6-21.6-4.2-17.2 0H14.6C18.4 0 18.8-4.2 14.8-4.5L12.8-5C12-12 13-18 15-24C17-30 17.6-36.6 16-42Z";
export const FAR_LEG = "M9-12L17.4-6.2L20.6-4.6C23.4-4.2 23.2 0 20.4 0H9Z";
export const HAUNCH =
  "M-16.6-2C-18.4-13.4-9.2-21.4-1-17.8C5.6-14.8 5.8-6.8 1.4-3.8L7.8-3.7C10.8-3.4 10.6 0 8 0H-14.2C-15.8 0-16.4-.8-16.6-2Z";
const HEAD =
  "M-7.5 5C-10-.2-9.4-4.6-6.6-7.2L-7.4-16C-3.8-14.4-1-11.6.2-8.8C1.4-9 2.4-8.9 3.2-8.6L4.8-14.6C6.8-12 7.6-9.4 7.4-6.6C8.6-5 9-3.2 9.6-1.8C10.8-1 12 .1 12 1.4C12 3.2 10.6 4.7 8.6 5.3C5.4 7.6-3.6 9.2-7.5 5Z";
const EAR = "M-5.4-8.2L-5.9-13C-3.9-11.9-2.4-10.3-1.6-8.7Z";
const EYE = "M2.5-1.3C3.4-3.8 6.3-4.2 7.9-2.5C7 0 4.1.5 2.5-1.3Z";
const PUPIL = "M5.2-3.5C6-2.6 6-1.2 5.3-.5C4.6-1.3 4.5-2.7 5.2-3.5Z";

/** It starts on the ground behind the cat and ends in a curl that follows late. */
export const tail = rod(
  [
    [0, 0],
    [-8, 0.6],
    [-14.6, -5],
    [-14, -14],
    [-10.4, -22],
    [-12.6, -30],
    [-19.4, -32.6],
  ],
  (share) => 6.2 - 2.4 * share,
);

/** Its place on the street and how far its head is tilted back. */
export const CAT = { x: 149, y: 306 } as const;
const LOOK = -27;

export const CatTail = () => (
  <Pivot x={CAT.x - 15} y={CAT.y - 3.6} className="friday-tail">
    <Paper viewBox="-26 -40 34 48">
      <Cast step={2} glow={[1, 0]}>
        <Sheet tone="cat" d={tail + disc(-19.2, -32.5, 1.95)} />
      </Cast>
    </Paper>
  </Pivot>
);

/** For a Paper in the px of the picture. */
export const Cat = () => (
  <g transform={`translate(${CAT.x} ${CAT.y})`}>
    <Cast step={2} glow={[1, -1]}>
      <Sheet tone="cat" d={FAR_LEG} />
      <Sheet tone="cat" d={BODY} />
      <Sheet tone="cat" d={HAUNCH} edge={0.5} />
      <g transform={`translate(8.6 -47.4) rotate(${LOOK})`}>
        <Sheet tone="cat" d={HEAD} />
        <Sheet tone="cat-ear" edge={0} d={EAR} />
        <Sheet tone="eye" edge={0} d={EYE} />
        <Sheet tone="pupil" edge={0} d={PUPIL} />
      </g>
    </Cast>
  </g>
);

/** The same cat as one small silhouette: in front of the fence on the chat, and on the
 * pin of the toast. `size` is px for one unit of the picture. */
export const SmallCat = ({
  x,
  y,
  size,
  look = LOOK,
  edge = 0,
}: {
  x: number;
  y: number;
  size: number;
  look?: number;
  /** Width of its lit edge in units of the picture. The pin is too small for it and
   * for an eye. */
  edge?: number;
}) => (
  <g transform={`translate(${x} ${y}) scale(${size})`}>
    <Sheet tone="cat" edge={0} d={FAR_LEG} />
    <Sheet tone="cat" edge={edge} d={BODY} />
    <g transform="translate(-15 -3.6)">
      <Sheet tone="cat" edge={edge} d={tail} />
    </g>
    <g transform={`translate(8.6 -47.4) rotate(${look})`}>
      <Sheet tone="cat" edge={edge} d={HEAD} />
      {edge > 0 && <Sheet tone="eye" edge={0} d={disc(4.6, -1.6, 3.2)} />}
    </g>
  </g>
);
