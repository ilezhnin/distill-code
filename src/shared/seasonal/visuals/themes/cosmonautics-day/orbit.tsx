// The answer in the upper right corner: a ringed planet and a station share one orbit.
import { useId } from "react";
import {
  at,
  Cast,
  disc,
  Glow,
  MarginPiece,
  Paper,
  type Point,
  Sheet,
} from "../../kit";
import { RingedPlanet, Station, StationLight } from "./craft";
import { lune, put } from "./shapes";

const [WIDTH, HEIGHT] = [500, 470];
/** The orbit runs around a point beyond the corner. So it passes to the left of the
 * toasts and below them, and what sits on it stays in view. */
const ORBIT = { x: 530, y: -30, r: 470 };

/** A place on the orbit, in degrees from straight below its middle to the left. */
const on = (turn: number): Point => {
  const angle = (turn * Math.PI) / 180;
  return [
    ORBIT.x - Math.sin(angle) * ORBIT.r,
    ORBIT.y + Math.cos(angle) * ORBIT.r,
  ];
};
const PLANET = on(66);

/** A hairline that comes out of nothing and ends before the scroll bar. */
function OrbitLine() {
  const id = useId();
  const [start, end] = [on(92), on(7)];
  return (
    <>
      <linearGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        x1={start[0]}
        y1={start[1]}
        x2={end[0]}
        y2={end[1]}
      >
        {(
          [
            [0, 0],
            [0.18, 0.9],
            [0.5, 1],
            [0.8, 0.8],
            [1, 0],
          ] as const
        ).map(([offset, share]) => (
          <stop
            key={offset}
            offset={offset}
            stopColor="var(--tone-orbit-lit)"
            stopOpacity={share}
          />
        ))}
      </linearGradient>
      <path
        className="kit-line"
        stroke={`url(#${id})`}
        strokeWidth="1.2"
        d={`M${at(...start)}A${ORBIT.r} ${ORBIT.r} 0 0 0 ${at(...end)}`}
      />
    </>
  );
}

/** A small moon with two seas. */
const Moon = () => (
  <Cast step={2}>
    <Sheet tone="moon" d={disc(0, 0, 8.4)} />
    <Sheet
      tone="moon-sea"
      edge={0}
      d={disc(-2.2, -1.6, 2.2, 1.9) + disc(2.4, 2.6, 1.5)}
    />
    <Sheet tone="moon-sea" edge={0} d={put(lune(8.4, 4.2, 45), {})} />
  </Cast>
);

export const Orbit = () => (
  <MarginPiece
    side="right"
    anchor="top-corner"
    width={WIDTH}
    height={HEIGHT}
    least={0.305}
  >
    <Glow
      color="var(--cosmos-nebula)"
      x={(PLANET[0] / WIDTH) * 100}
      y={(PLANET[1] / HEIGHT) * 100}
      size={380}
      strength={0.55}
    />
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <OrbitLine />
    </Paper>
    <span className="cosmos-planet">
      <Paper viewBox="-70 -40 140 80">
        <RingedPlanet x={0} y={0} r={29} />
      </Paper>
    </span>
    <span className="cosmos-moon">
      <Paper viewBox="-12 -12 24 24">
        <Moon />
      </Paper>
    </span>
    <span className="cosmos-berth">
      <span className="cosmos-station">
        <Paper viewBox="-32 -30 56 60">
          <Station />
        </Paper>
        <StationLight />
      </span>
    </span>
  </MarginPiece>
);
