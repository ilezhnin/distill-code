// The mown field, and the land it comes from: on Home it runs on below the sidebar,
// and beside a chat it is what the window's own corner shows.
import { type ReactNode, useId } from "react";
import {
  Cast,
  disc,
  Fold,
  hill,
  house,
  leaf,
  Paper,
  Pivot,
  type Point,
  polygon,
  Sheet,
  Smoke,
} from "../../kit";
import { pebble, type Sheaf, sheaf } from "./cuts";
import { Lit } from "./wind";

/** The floor of the set, and where the moon stands on the field. */
const FLOOR = 322;
const LIT: Point = [178, 250];

/** The rows of the field meet behind the moon. */
const VANISH: Point = [172, 230];
const STEP = 38;
const rows = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => {
    const x = VANISH[0] + (from + index) * STEP;
    return polygon([VANISH, [x + STEP, FLOOR + 4], [x, FLOOR + 4]]);
  })
    .filter((_, index) => (index + from) % 2 === 0)
    .join("");

function Clipped({ to, children }: { to: string; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <clipPath id={id}>
        <path d={to} />
      </clipPath>
      <g clipPath={`url(#${id})`}>{children}</g>
    </>
  );
}

/** Strips of split straw, lit where the moon stands on them. */
export function Field({
  crest,
  from,
  to,
}: {
  crest: readonly Point[];
  from: number;
  to: number;
}) {
  const field = hill(crest, FLOOR);
  return (
    <Cast step={2}>
      <Sheet tone="row2" lamp={[...LIT, 380]} d={field} />
      <Clipped to={field}>
        <Sheet tone="row1" edge={0.6} lamp={[...LIT, 380]} d={rows(from, to)} />
      </Clipped>
    </Cast>
  );
}

export const Stook = ({ cut }: { cut: Sheaf }) => (
  <Cast step={2} glow={[1, 0]}>
    <Fold tone="straw" {...cut.straw} />
    <Fold tone="wheat" {...cut.ears} />
    <Sheet tone="apple" edge={0} d={cut.band} />
  </Cast>
);

const poplar = (x: number, base: number, height: number) =>
  leaf({ x, y: base, length: height, width: height * 0.26, belly: 0.42 });
const farmhouse = house({
  x: -262,
  base: 282,
  width: 25,
  height: 25,
  windows: 2,
});
const barn = house({ x: -228, base: 279, width: 37, height: 25 });
const gate = polygon(
  [
    [-233, 279],
    [-233, 269],
    [-223, 269],
    [-223, 279],
  ],
  1,
);
const crown = pebble([
  [-304, 274],
  [-307, 264],
  [-300, 254],
  [-289, 252],
  [-281, 259],
  [-280, 269],
  [-287, 276],
]);
const trunk = polygon([
  [-294, 272],
  [-291, 272],
  [-290.6, 286],
  [-294.6, 286],
]);
const standing = [
  sheaf({ x: -92, base: 283, height: 30, ears: 8 }),
  sheaf({ x: -124, base: 284, height: 23 }),
  sheaf({ x: -142, base: 288, height: 18, ears: 5 }),
];

/** The crests of the field and of the ground at the reader's feet, left of the moon. */
export const leftField: readonly Point[] = [
  [-424, 322],
  [-380, 306],
  [-320, 291],
  [-250, 279],
  [-160, 272],
  [-70, 259],
];
export const leftGround: readonly Point[] = [
  [-424, 322],
  [-340, 315],
  [-250, 306],
  [-150, 303],
  [-60, 296],
];
export const Ground = ({ crest }: { crest: readonly Point[] }) => (
  <Cast step={3}>
    <Sheet tone="ground" lamp={[LIT[0], 262, 300]} d={hill(crest, FLOOR)} />
  </Cast>
);

/** What lies to the left of the picture: a farm with one house still lit. `far` is the
 * right end of the hills behind it. `Evening` lies over it. */
export const Farm = ({ far }: { far: readonly Point[] }) => (
  <>
    <Cast step={2}>
      <Sheet
        tone="hedge"
        lamp={[...LIT, 380]}
        d={hill(
          [
            [-420, 322],
            [-396, 300],
            [-372, 291],
            [-340, 284],
            [-316, 286],
            [-206, 274],
            [-160, 262],
            ...far,
          ],
          FLOOR,
        )}
      />
    </Cast>
    <Cast step={2}>
      <Fold tone="grove" {...poplar(-196, 280, 52)} />
      <Fold tone="grove" {...poplar(-184, 280, 43)} />
      <Sheet tone="twig" edge={0} d={trunk} />
      <Sheet tone="grove" d={crown} />
    </Cast>
    <Cast step={2}>
      <Sheet tone="farm" d={barn.wall} />
      <Sheet tone="roof" d={barn.roof} />
      <Sheet tone="twig" edge={0} d={gate} />
    </Cast>
    <Cast step={2}>
      <Sheet tone="farm" d={farmhouse.chimney + farmhouse.wall} />
      <Sheet tone="unlit" edge={0} d={farmhouse.panes} />
      <Sheet tone="roof" d={farmhouse.roof} />
    </Cast>
  </>
);

/** Somebody is at home on the farm. */
export const Evening = () => (
  <>
    <Lit room="farmhouse" box="-274 268 24 12">
      <Sheet tone="pane" edge={0} d={farmhouse.panes} />
    </Lit>
    <Smoke x={-254} y={254.8} rise={25} drift={15} size={5.4} />
  </>
);

export const LeftStooks = () => (
  <>
    {standing.map((cut) => (
      <Stook key={cut.band} cut={cut} />
    ))}
  </>
);

/** The land alone, for the corner of a window whose chat has the moon. Nothing goes on
 * to the right of it there, so the field has a crest and comes down to the floor. */
export const Land = () => (
  <>
    <Paper grain viewBox="-424 214 428 108">
      <Farm
        far={[
          [-128, 263],
          [-92, 270],
          [-52, 288],
          [-22, 309],
          [-2, 322],
        ]}
      />
      <Field
        crest={[
          ...leftField.slice(0, 4),
          [-190, 273],
          [-140, 272],
          [-96, 278],
          [-54, 293],
          [-22, 311],
          [4, 322],
        ]}
        from={-90}
        to={-4}
      />
      <LeftStooks />
      <Ground
        crest={[...leftGround.slice(0, 3), [-160, 305], [-90, 311], [-20, 322]]}
      />
    </Paper>
    <Pivot x={424} y={-214}>
      <Evening />
    </Pivot>
  </>
);

/** A moon small enough for a pin, with two of its seas. */
export const Disc = ({ x, y, r }: { x: number; y: number; r: number }) => (
  <>
    <Sheet
      tone="moon"
      lamp={[x - r * 0.3, y - r * 0.4, r * 1.7]}
      d={disc(x, y, r)}
    />
    <Sheet
      tone="sea"
      edge={0}
      lamp={[x - r * 0.3, y - r * 0.4, r * 1.7]}
      d={
        disc(x - r * 0.42, y - r * 0.3, r * 0.34, r * 0.28) +
        disc(x + r * 0.3, y + r * 0.34, r * 0.38, r * 0.3)
      }
    />
  </>
);
