// Things that fly: the satellite, the ringed planet and the station.
import { Fragment } from "react";
import {
  Cast,
  disc,
  Firelight,
  Fold,
  Line,
  Paper,
  polygon,
  Sheet,
} from "../../kit";
import { band, dots, lune, put, ring, tube } from "./shapes";

/** The first satellite flies to the right and trails its four antennas. Each tapers
 * from `root` to `tip`. */
export const antennas = (root: number, tip: number) =>
  [
    [-3, -6, -50, -21],
    [-6, -3.4, -56, -8.6],
    [-6, 3, -55, 7],
    [-3, 6, -48, 19],
  ]
    .map(([x0, y0, x1, y1]) =>
      polygon([
        [x0, y0 - root / 2],
        [x1, y1 - tip / 2],
        [x1, y1 + tip / 2],
        [x0, y0 + root / 2],
      ]),
    )
    .join("");

export const Ball = ({ r = 9 }: { r?: number }) => (
  <Cast step={2} glow={[0, 1]}>
    <Sheet tone="hull" d={disc(0, 0, r)} />
    <Sheet tone="hull-far" edge={0} d={lune(r, r * 0.62, 50)} />
  </Cast>
);

const TILT = -21;
const tilted = (d: string, x: number, y: number) =>
  put(d, { x, y, turn: TILT });

export function RingedPlanet({ x, y, r }: { x: number; y: number; r: number }) {
  const wide = ring(r * 2.16, r * 1.72, 0.27);
  const thin = ring(r * 1.62, r * 1.36, 0.27);
  const bands = [
    ["planet-cream", -1, -0.62],
    ["planet", -0.62, -0.22],
    ["planet-rust", -0.22, -0.04],
    ["planet-cream", -0.04, 0.24],
    ["planet", 0.24, 0.6],
    ["planet-rust", 0.6, 1],
  ] as const;
  return (
    <>
      <Cast step={2}>
        <Sheet tone="ring-back" d={tilted(wide.behind, x, y)} />
        <Sheet tone="ring-back" d={tilted(thin.behind, x, y)} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="planet" d={disc(x, y, r)} />
        {bands.map(([tone, top, foot]) => (
          <Sheet
            key={top}
            tone={tone}
            edge={0.4}
            d={tilted(band(r, top, foot), x, y)}
          />
        ))}
        <Sheet
          tone="planet-shade"
          edge={0}
          d={put(lune(r, r * 0.62, 42), { x, y })}
        />
      </Cast>
      <Cast step={2}>
        {[wide, thin].map(({ before, edge }) => (
          <Fragment key={before}>
            <Sheet tone="ring" edge={0} d={tilted(before, x, y)} />
            <Line tone="ring-line" width={0.5} d={tilted(edge, x, y)} />
          </Fragment>
        ))}
      </Cast>
    </>
  );
}

/** A wing of solar cells: its frame, and the lines between the cells. */
function Wing({ x, up }: { x: number; up: boolean }) {
  const way = up ? -1 : 1;
  const [near, far] = [way * 8, way * 27];
  const lean = up ? 3.4 : -3.4;
  const at = (across: number, along: number): readonly [number, number] => [
    x + across + lean * along,
    near + (far - near) * along,
  ];
  const corners = [at(-5.4, 0), at(-5.4, 1), at(5.4, 1), at(5.4, 0)] as const;
  return (
    <>
      <Line
        tone="hull"
        width={1.4}
        d={`M${x} ${way * 3}L${at(0, 0.1).join(" ")}`}
      />
      <Cast step={1}>
        <Sheet tone="cells" d={polygon(corners)} />
        <Line
          tone="cells-line"
          width={0.55}
          d={`M${at(0, 0).join(" ")}L${at(0, 1).join(" ")}${[0.25, 0.5, 0.75]
            .map(
              (along) =>
                `M${at(-5.4, along).join(" ")}L${at(5.4, along).join(" ")}`,
            )
            .join("")}`}
        />
      </Cast>
    </>
  );
}

const windows = dots([
  [-10.5, -1.6, 1.25],
  [-6, -1.6, 1.25],
  [-1.5, -1.6, 1.25],
]);

/** The station around 0 0, about 62 by 54. Its windows are dark, the light in them is
 * in StationLight. */
export function Station() {
  return (
    <Cast step={3}>
      <Wing x={7} up />
      <Wing x={-9} up={false} />
      <Wing x={7} up={false} />
      <Wing x={-9} up />
      <Cast step={1}>
        <Fold tone="hull" {...tube(12, 21, 3.4)} />
        <Fold tone="hull" {...tube(-16, 12, 6)} />
        <Fold tone="hull-far" edge={0} {...tube(3.6, 5.8, 6, 0)} />
      </Cast>
      <Cast step={1}>
        <Fold
          tone="hull"
          {...{
            lit: "M-29.5 0C-29.6 -3.6 -27.4 -5.2 -24.4 -5.2C-22 -5.2 -20.4 -4 -19.4 -2.6L-16 -2.2L-16 0Z",
            shade:
              "M-29.5 0L-16 0L-16 2.2L-19.4 2.6C-20.4 4 -22 5.2 -24.4 5.2C-27.4 5.2 -29.6 3.6 -29.5 0Z",
          }}
        />
      </Cast>
      <Sheet
        tone="brick"
        edge={0}
        d={polygon([
          [8.6, -6],
          [10.4, -6],
          [10.4, 6],
          [8.6, 6],
        ])}
      />
      <Sheet tone="unlit" edge={0} d={windows} />
    </Cast>
  );
}

/** Somebody is awake behind these windows. */
export const StationLight = () => (
  <Firelight room="orbit">
    <Paper viewBox="-12 -3 12 3">
      <Sheet tone="city" edge={0} d={windows} />
    </Paper>
  </Firelight>
);
