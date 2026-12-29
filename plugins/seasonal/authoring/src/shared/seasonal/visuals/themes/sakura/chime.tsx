// The glass wind chime: a painted globe, a bead for a tongue, and a paper strip that
// catches the wind.
import {
  at,
  Cast,
  clockwise,
  disc,
  Fold,
  Hanging,
  halves,
  Line,
  Paper,
  polygon,
  Sheet,
} from "../../kit";
import { cherry, cherryPetal, heart } from "./cuts";

/** The globe under the knot at 0 0, `size` high and open at its foot. */
function globe(size: number) {
  const w = size * 0.56;
  const [top, belly, foot] = [size * 0.06, size * 0.53, size];
  const lip = w * 0.62;
  const half = (side: number) =>
    clockwise(
      `M${at(0, top)}C${at(side * w * 0.66, top)} ${at(side * w, top + size * 0.24)} ${at(side * w, belly)}C${at(side * w, belly + size * 0.2)} ${at(side * w * 0.84, foot - size * 0.08)} ${at(side * lip, foot)}Q${at(side * lip * 0.5, foot + size * 0.055)} ${at(0, foot + size * 0.055)}Z`,
    );
  return {
    w,
    glass: halves(0, half(-1), half(1)),
    brim: `M${at(-lip, foot)}C${at(-w * 0.84, foot - size * 0.08)} ${at(-w, belly + size * 0.2)} ${at(-w, belly)}C${at(-w, top + size * 0.24)} ${at(-w * 0.66, top)} ${at(0, top)}C${at(w * 0.66, top)} ${at(w, top + size * 0.24)} ${at(w, belly)}C${at(w, belly + size * 0.2)} ${at(w * 0.84, foot - size * 0.08)} ${at(lip, foot)}`,
    /** One sees into it from below. */
    mouth: clockwise(
      `M${at(-lip, foot)}Q${at(0, foot - size * 0.11)} ${at(lip, foot)}Q${at(0, foot + size * 0.11)} ${at(-lip, foot)}Z`,
    ),
    lip: `M${at(-lip, foot)}Q${at(0, foot + size * 0.11)} ${at(lip, foot)}Q${at(0, foot - size * 0.11)} ${at(-lip, foot)}`,
    /** Light that runs down on the side of the room's lamp, and its answer. */
    shine: clockwise(
      `M${at(-w * 0.36, size * 0.17)}C${at(-w * 0.7, size * 0.27)} ${at(-w * 0.86, size * 0.45)} ${at(-w * 0.82, size * 0.63)}C${at(-w * 0.72, size * 0.46)} ${at(-w * 0.58, size * 0.31)} ${at(-w * 0.36, size * 0.17)}Z`,
    ),
    answer: clockwise(
      `M${at(w * 0.86, size * 0.62)}C${at(w * 0.8, size * 0.78)} ${at(w * 0.7, size * 0.87)} ${at(w * 0.56, size * 0.95)}C${at(w * 0.68, size * 0.8)} ${at(w * 0.76, size * 0.72)} ${at(w * 0.86, size * 0.62)}Z`,
    ),
  };
}

/** Flowers painted on the glass, as `[across, down, radius, turn]` of its size. */
const PAINTED = [
  [0.2, 0.4, 0.2, 10],
  [-0.14, 0.66, 0.13, 44],
] as const;

export function GlobeArt({ size }: { size: number }) {
  const { w, glass, brim, mouth, lip, shine, answer } = globe(size);
  return (
    <>
      {/* Glass has neither shadow nor cut edge: both lie below the sheet, and one
          would see them through it. */}
      <Sheet tone="mouth" edge={0} d={mouth} />
      <Fold tone="glass" edge={0} {...glass} />
      <Cast step={1}>
        {PAINTED.map(([across, down, r, turn]) => {
          const flower = {
            x: across * size,
            y: down * size,
            r: r * size,
            turn,
          };
          return (
            <g key={turn}>
              <Fold tone="paint" edge={0} {...cherry(flower)} />
              <Sheet tone="heart" edge={0} d={heart(flower)} />
            </g>
          );
        })}
        <Fold
          tone="paint"
          edge={0}
          {...cherryPetal({
            x: w * 0.44,
            y: size * 0.82,
            turn: 70,
            length: size * 0.11,
          })}
        />
      </Cast>
      <Sheet tone="shine" edge={0} d={answer} />
      <Sheet tone="shine" edge={0} d={shine} />
      <Line tone="brim" width={Math.max(0.7, size * 0.026)} d={brim} />
      <Cast step={2}>
        <Line tone="rim" width={size * 0.034} d={lip} />
        <Sheet
          tone="rim"
          edge={0.3}
          d={polygon(
            [
              [-size * 0.085, 0],
              [size * 0.085, 0],
              [size * 0.12, size * 0.1],
              [-size * 0.12, size * 0.1],
            ],
            size * 0.03,
          )}
        />
      </Cast>
    </>
  );
}

function Strip({ size }: { size: number }) {
  const w = size * 0.27;
  const long = size * 0.86;
  const end = [
    [w / 2, long],
    [0, long - w * 0.36],
    [-w / 2, long],
  ] as const;
  return (
    <Paper viewBox={`${-w} -2 ${w * 2} ${long + 4}`}>
      <Cast step={2}>
        <Sheet tone="strip" d={polygon([[-w / 2, 0], [w / 2, 0], ...end])} />
        <Sheet
          tone="wave"
          edge={0}
          d={polygon([[-w / 2, long * 0.7], [w / 2, long * 0.58], ...end])}
        />
        <Fold
          tone="paint"
          edge={0}
          {...cherry({ x: 0, y: long * 0.27, r: w * 0.37, turn: 8 })}
        />
      </Cast>
    </Paper>
  );
}

/** From its knot down. It hangs in a Hanging of its owner. */
export function Chime({ size }: { size: number }) {
  const bead = size * 0.075;
  return (
    <>
      <Hanging x={0} y={size * 0.3} thread={size * 0.84} swing={3.2}>
        <Paper viewBox={`${-bead * 2} ${-bead * 2} ${bead * 4} ${bead * 4}`}>
          <Cast step={1}>
            <Sheet tone="bead" edge={0.3} d={disc(0, 0, bead)} />
          </Cast>
        </Paper>
        <Hanging x={0} y={bead} thread={size * 0.12} swing={5}>
          <Strip size={size} />
        </Hanging>
      </Hanging>
      <Paper viewBox={`${-size * 0.7} -2 ${size * 1.4} ${size * 1.16}`}>
        <GlobeArt size={size} />
      </Paper>
    </>
  );
}
