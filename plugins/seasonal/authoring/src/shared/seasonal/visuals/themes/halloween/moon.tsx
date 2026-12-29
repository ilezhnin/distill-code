// The answer in the other corner: a thin moon that got caught in a web, and two bats
// that have come to look at it.
import {
  Cast,
  disc,
  Glow,
  Hanging,
  Line,
  MarginPiece,
  Paper,
  Sheet,
} from "../../kit";
import { Bat } from "./bats";
import { crescent } from "./shapes";
import { DEW, SPOKES, SPUN } from "./web";

const moon = crescent(48, 0.2);

/** `drop` hangs all of it lower, in px of the drawing. */
export const MoonCorner = ({ drop }: { drop: number }) => {
  const height = 230 + drop;
  const share = (y: number) => ((y + drop) / height) * 100;
  return (
    <MarginPiece
      side="left"
      anchor="top-corner"
      width={270}
      height={height}
      least={0.55}
    >
      <Glow
        color="var(--halloween-moonlight)"
        x={37}
        y={share(85)}
        size={380}
        strength={0.75}
      />
      <Glow
        color="var(--halloween-moonglow)"
        x={35}
        y={share(83)}
        size={190}
        strength={0.5}
        pulse="breath"
      />
      {/* It trembles around the corner that it is fastened in, and takes the moon along. */}
      <Hanging x={0} y={drop} thread={0} tone="web" swing={0.6} sway={0.4}>
        <Paper grain viewBox={`0 ${-drop} 270 ${height}`}>
          <Line tone="web" width={0.6} d={SPUN} />
          <g transform="translate(97 84)">
            <Cast step={3}>
              <Sheet tone="moon" d={moon} />
            </Cast>
          </g>
          <Line tone="web" width={0.8} d={SPOKES} />
          {DEW.map(([x, y]) => (
            <Sheet key={`${x} ${y}`} tone="dew" edge={0} d={disc(x, y, 1.5)} />
          ))}
        </Paper>
      </Hanging>
      <Bat x={188} y={122 + drop} size={1} turn={-14} name="near" />
      <Bat x={236} y={178 + drop} size={0.58} turn={-22} name="far" />
    </MarginPiece>
  );
};
