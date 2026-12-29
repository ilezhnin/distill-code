// The lamp of the picture: the sun breaks over the edge of the Earth.
import {
  Cast,
  cloud,
  cut,
  disc,
  Firelight,
  Glow,
  Lamp,
  MarginPiece,
  Paper,
  Pivot,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import type { SeasonalAtmosphereProps } from "../../theme";
import { antennas, Ball } from "./craft";
import { type Globe, globe, HEIGHT, WIDTH } from "./globe";

const BOX = `0 0 ${WIDTH} ${HEIGHT}`;

/** The coast of the land at the end of the night, px along the limb and px under it.
 * The chat panel shows what lies right of -90, Home all of it. */
const COAST: readonly Point[] = [
  [-196, 79],
  [-181, 83],
  [-168, 71],
  [-151, 75],
  [-137, 61],
  [-119, 57],
  [-104, 42],
  [-90, 45],
  [-78, 36],
  [-60, 33],
  [-49, 38],
  [-37, 34],
  [-20, 39],
  [-13, 47],
  [2, 48],
  [8, 55],
  [21, 56],
  [32, 65],
  [27, 73],
  [14, 71],
  [7, 78],
  [17, 87],
  [11, 98],
  [-3, 96],
  [-12, 107],
  [-7, 120],
  [-21, 136],
  [-34, 130],
  [-39, 115],
  [-53, 109],
  [-61, 97],
  [-77, 99],
  [-85, 112],
  [-102, 114],
  [-130, 126],
  [-150, 118],
  [-168, 128],
  [-184, 120],
  [-197, 127],
  [-213, 115],
  [-204, 102],
  [-213, 90],
];
const LAND_AT = 14.5;
const LAND =
  cut(
    polygon(COAST, 9),
    polygon(
      [
        [-48, 60],
        [-40, 55],
        [-31, 56],
        [-23, 60],
        [-21, 66],
        [-31, 70],
        [-43, 67],
      ],
      3,
    ),
    polygon(
      [
        [-172, 89],
        [-161, 84],
        [-149, 88],
        [-153, 95],
        [-167, 96],
      ],
      3,
    ),
  ) +
  polygon(
    [
      [43, 82],
      [52, 80],
      [59, 86],
      [53, 91],
      [45, 89],
    ],
    2,
  ) +
  polygon(
    [
      [37, 98],
      [42, 96],
      [45, 100],
      [40, 103],
    ],
    1.2,
  );

/** Towns of the night, brighter where the coast is. */
const TOWNS: readonly (readonly [number, number, number])[] = [
  [-3, 93, 1],
  [-9, 100, 1.3],
  [-14, 107, 0.8],
  [-10, 114, 1],
  [-12, 121, 1.4],
  [-18, 129, 0.9],
  [-24, 132, 1.1],
  [-32, 126, 0.8],
  [-36, 118, 1.2],
  [-42, 109, 0.8],
  [-50, 106, 1.1],
  [-58, 97, 0.9],
  [-24, 112, 1.5],
  [-28, 107, 0.8],
  [-20, 106, 0.8],
  [-27, 118, 0.7],
  [-20, 118, 0.7],
  [-62, 92, 1.3],
  [-68, 88, 0.8],
  [-56, 88, 0.7],
  [-46, 96, 0.8],
  [-36, 98, 0.9],
  [2, 89, 0.8],
  [8, 91, 1.1],
  [-86, 104, 1.2],
  [-94, 100, 0.8],
  [-104, 106, 1.4],
  [-112, 112, 0.8],
  [-120, 104, 0.9],
  [-134, 116, 1.2],
  [-146, 108, 0.8],
  [-128, 96, 0.8],
  [-110, 90, 0.8],
  [-122, 84, 1],
  [-140, 90, 0.7],
  [-152, 100, 1.1],
  [-164, 118, 1.3],
  [-172, 110, 0.8],
  [-182, 114, 0.8],
  [-196, 112, 1.2],
  [-206, 118, 0.8],
];
const LIGHTS = TOWNS.map(([x, y, r]) => disc(x, y, r)).join("");

/** The viewBox of a drawing: what lives is a layer no larger than it. */
function around(d: string): string {
  const points = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)];
  const [xs, ys] = [1, 2].map((part) =>
    points.map((point) => Number(point[part])),
  );
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  return [left, top, Math.max(...xs) - left, Math.max(...ys) - top]
    .map((value) => value.toFixed(1))
    .join(" ");
}

/** How far to both sides of the sun its light runs along the edge. */
const LINE = 190;

/** All that is cut once for one globe. `share` is how deep the day reaches into it and
 * how far the sun lights it. */
function scenery(planet: Globe, share: number) {
  const { air, bar, lay, shadow, sickle, sun } = planet;
  /** A bank of clouds with its flat foot towards us, `wide` px along the limb. */
  const bank = (
    turn: number,
    depth: number,
    wide: number,
    high: number,
    bumps: number,
    seed: string,
  ) =>
    lay(
      cloud({
        x: 0,
        y: depth,
        width: wide,
        height: high,
        bumps,
        flat: true,
        seed,
      }),
      turn,
    );
  return {
    planet,
    sun: (reach: number) => [...sun, reach] as const,
    lit: (reach: number) => [...sun, reach * share] as const,
    /** From the outermost sheet to the one that glows on the ground. */
    air: [air(27, 45), air(20, 40), air(14, 35), air(9.2, 30), air(5.6, 25)],
    /** The light that runs along the edge and dies away on both sides of the sun. */
    dawn: air(3.8, 22),
    /** The same without what the globe covers. */
    line: sickle(3.8, 22),
    dusk: shadow(32 * share, 32),
    night: shadow(82 * share, 46),
    land: lay(LAND, LAND_AT),
    lights: lay(LIGHTS, LAND_AT),
    shadowClouds:
      bank(12, 30, 86, 9, 8, "veil") +
      bar(6, 15.4, 32, 2.6) +
      bank(37, 70, 92, 11, 8, "deep") +
      bar(31, 41, 72.6, 3),
    lowClouds:
      bank(29.6, 47, 104, 13, 9, "near") +
      bar(21, 33.6, 49, 3) +
      bar(27.6, 39, 53, 3) +
      bank(47, 47, 72, 10, 7, "low") +
      bar(42, 50, 49, 2.8),
    highClouds:
      bar(14.6, 21, 9.6, 2) +
      bar(18.6, 25.4, 12.4, 2.4) +
      bank(38.4, 15.4, 62, 6.4, 7, "far") +
      bar(33.6, 42, 16.6, 2.2) +
      bar(38, 47, 19.6, 2.2),
  };
}
type Scenery = ReturnType<typeof scenery>;

/** The panel's edge cuts this one, as the frame of a window does. */
const CROPPED = scenery(globe(-30, 573, 470), 1);
/** On Home the sidebar would cover what goes on, so this one ends in view on both
 * sides. */
const WHOLE = scenery(globe(214, 372, 218), 0.55);

function Earth({ of }: { of: Scenery }) {
  const { sun, lit } = of;
  const [x, y] = of.planet.sun;
  return (
    <>
      <Paper viewBox={BOX}>
        {of.air.map((sheet, index) => (
          <Cast key={sheet} step={1}>
            <Sheet
              tone={`air${of.air.length - index}`}
              d={sheet}
              lamp={sun(330 - 35 * index)}
            />
          </Cast>
        ))}
        <Sheet tone="halo" edge={0} lamp={sun(64)} d={disc(x, y, 64)} />
        <Sheet tone="core" edge={0} lamp={sun(24)} d={disc(x, y, 23)} />
        <Sheet tone="dawn" edge={0} lamp={sun(110)} d={of.dawn} />
      </Paper>
      <Paper grain viewBox={BOX}>
        <Cast step={3}>
          <Sheet tone="day" edge={0.7} lamp={lit(300)} d={of.planet.ground} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="dusk" lamp={lit(300)} d={of.dusk} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="night" lamp={lit(330)} d={of.night} />
        </Cast>
        <Cast step={1}>
          <Sheet tone="land" lamp={lit(250)} d={of.land} />
        </Cast>
        {/* What shows through the lights of the towns when they dim. */}
        <Sheet tone="unlit" edge={0} d={of.lights} />
      </Paper>
      <Firelight room="towns">
        <Paper viewBox={around(of.lights)}>
          <Sheet tone="city" edge={0} d={of.lights} />
        </Paper>
      </Firelight>
      <Paper grain viewBox={BOX}>
        <Cast step={1}>
          <Sheet tone="veil" lamp={lit(230)} d={of.shadowClouds} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="cloud" lamp={lit(230)} d={of.lowClouds} />
        </Cast>
        <Cast step={1}>
          <Sheet tone="cloud" lamp={lit(230)} d={of.highClouds} />
        </Cast>
      </Paper>
    </>
  );
}

const whips = antennas(1.8, 0.7);
/** It flies round the globe. The ball turns back against it, so its light stays. */
const Satellite = ({ of, path }: { of: Globe; path: string }) => (
  <Pivot {...of.middle} className={path}>
    <Pivot x={0} y={-of.r - 78}>
      <Paper viewBox="-58 -24 62 46">
        <Cast step={2}>
          <Sheet tone="whip" d={whips} />
        </Cast>
      </Paper>
      <Pivot x={0} y={0} className="cosmos-ball">
        <Paper viewBox="-12 -12 24 24">
          <Ball />
        </Paper>
      </Pivot>
    </Pivot>
  </Pivot>
);

/** The line of light along the edge of the Earth and its shine. It breathes: it gets
 * longer to both sides of the sun and shorter again. */
function Dawn({
  of,
  shine,
}: {
  of: Scenery;
  shine: readonly [width: number, height: number];
}) {
  const [x, y] = of.planet.sun;
  const box = [x - LINE, y - 60, LINE * 2, HEIGHT - y + 60];
  return (
    <Pivot x={0} y={0} className="cosmos-dawn">
      <Paper
        viewBox={box.map((value) => value.toFixed(1)).join(" ")}
        style={{ overflow: "hidden" }}
      >
        <Sheet tone="dawn" edge={0} lamp={of.sun(LINE)} d={of.line} />
      </Paper>
      <Pivot x={x} y={y} className="cosmos-flare">
        <Glow
          color="var(--cosmos-flare)"
          x={0}
          y={0}
          size={shine}
          strength={1}
        />
      </Pivot>
    </Pivot>
  );
}

const HUES = [
  "var(--cosmos-core)",
  "var(--cosmos-sky)",
  "var(--cosmos-cobalt)",
  "var(--cosmos-indigo)",
] as const;

export function Sunrise({ placement }: SeasonalAtmosphereProps) {
  const inChat = placement === "chat";
  const earth = inChat ? CROPPED : WHOLE;
  const [x, y] = earth.planet.sun;
  return (
    <MarginPiece
      side="left"
      anchor="bottom-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.345}
    >
      <Lamp hues={HUES} x={x} y={y} reach={inChat ? 420 : x} edge />
      <Earth of={earth} />
      <Dawn of={earth} shine={inChat ? [330, 54] : [190, 36]} />
      <Satellite
        of={earth.planet}
        path={inChat ? "cosmos-pass" : "cosmos-hop"}
      />
    </MarginPiece>
  );
}
