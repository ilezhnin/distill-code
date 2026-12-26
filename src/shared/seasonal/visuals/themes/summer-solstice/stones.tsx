// The lamp of the picture: the midnight sun low between two standing stones. Its rays
// are slits in the panel itself, and the shadows of the stones run out over the meadow
// from the same point. Three pieces lie in this corner, one behind the other: the sun
// and the far shore, the low meadow that runs out towards the text, and the stones.
import { type CSSProperties, type ReactNode, useId } from "react";
import {
  Cast,
  curve,
  disc,
  Glow,
  hill,
  Lamp,
  Line,
  MarginPiece,
  Paper,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import { Bending } from "./bending";
import {
  fringe,
  gate,
  glints,
  type Strip,
  type Swath,
  slits,
  swath,
} from "./cuts";
import { Risers } from "./fireflies";
import { Bell, Bud, Daisy, Poppy, Stem } from "./flowers";
import { Glimmer } from "./glimmer";

const [WIDTH, HEIGHT] = [372, 300];
const SUN: Point = [186, 204];
const R = 47;
const VIEW = `0 0 ${WIDTH} ${HEIGHT}`;
const FLOOR = HEIGHT + 2;
/** The sun and the stones are one picture in two pieces, so they share their place. */
const CORNER = {
  side: "right",
  anchor: "bottom-corner",
  width: WIDTH,
  height: HEIGHT,
  least: 0.36,
} as const;
/** Where the shadows meet: the foot of the sun, on the horizon. */
const HORIZON: Point = [SUN[0], 243];
const HUES = [
  "var(--solstice-core)",
  "var(--solstice-orange)",
  "var(--solstice-rose)",
  "var(--solstice-violet)",
] as const;

/** Two fans of slits that breathe one after the other. */
const longRays = slits([
  [-86, 62, 176, 5],
  [-71, 62, 158, 5.4],
  [-54, 62, 184, 6],
  [-39, 62, 160, 5.6],
  [-24, 62, 186, 6.2],
  [-8.5, 62, 164, 5.8],
  [7, 62, 190, 6.2],
  [22, 62, 162, 5.8],
  [37, 62, 182, 6],
  [52, 62, 160, 5.6],
  [68, 62, 178, 5.6],
  [85, 62, 170, 5],
]);
const shortRays = slits([
  [-78.5, 64, 116, 3.2],
  [-62.5, 64, 128, 3.4],
  [-46.5, 64, 112, 3.4],
  [-31.5, 64, 126, 3.6],
  [-16.5, 64, 118, 3.6],
  [-1, 64, 132, 3.6],
  [14.5, 64, 114, 3.6],
  [29.5, 64, 128, 3.6],
  [44.5, 64, 116, 3.4],
  [60, 64, 126, 3.4],
  [77, 64, 114, 3.2],
]);

/** Slits in the panel with the evening behind them. The upper edge of a slit throws a
 * thin shadow into it, the lower one catches the light. That shadow has the hue of the
 * ray: a grey one draws each slit as a pencil that lies on the paper. */
function Rays({ d, late }: { d: string; late?: boolean }) {
  const id = useId();
  return (
    <span className="solstice-rays" data-late={late && ""}>
      <Paper viewBox={VIEW}>
        <defs>
          <radialGradient
            id={`${id}light`}
            gradientUnits="userSpaceOnUse"
            cx="0"
            cy="0"
            r="190"
          >
            <stop offset="0.36" stopColor="var(--solstice-ray-1)" />
            <stop offset="0.55" stopColor="var(--solstice-ray-2)" />
            <stop offset="0.78" stopColor="var(--solstice-ray-3)" />
            <stop offset="1" stopColor="var(--solstice-ray-4)" />
          </radialGradient>
          <radialGradient
            id={`${id}deep`}
            gradientUnits="userSpaceOnUse"
            cx="0"
            cy="0"
            r="190"
          >
            <stop offset="0.42" stopColor="var(--solstice-deep-1)" />
            <stop offset="0.78" stopColor="var(--solstice-deep-2)" />
            <stop offset="1" stopColor="var(--solstice-deep-3)" />
          </radialGradient>
          <clipPath id={`${id}slits`}>
            <path d={d} />
          </clipPath>
        </defs>
        <g transform={`translate(${SUN[0]} ${SUN[1]})`}>
          <path className="solstice-lip" d={d} transform="translate(0.6 0.7)" />
          <path fill={`url(#${id}light)`} d={d} />
          <g clipPath={`url(#${id}slits)`}>
            <path
              className="solstice-lid"
              fill={`url(#${id}deep)`}
              fillRule="evenodd"
              d={`M-400 -400L400 -400L400 400L-400 400Z${d}`}
            />
          </g>
        </g>
      </Paper>
    </span>
  );
}

/** A slab of slate as a folded box: the face towards the reader, the narrow side that
 * looks at the sun, and the slanted top, cut along the light. */
const slabs = {
  left: {
    face: polygon([
      [68, 282, 2],
      [72, 214, 5],
      [73, 166, 4],
      [80, 122, 1.5],
      [92, 131, 2],
      [97, 141, 2],
      [114, 154, 0],
      [117, 208, 0],
      [113, 282, 0],
    ]),
    side: polygon([
      [114, 154, 0],
      [126, 151, 1.5],
      [130, 206, 5],
      [129, 282, 0],
      [113, 282, 0],
      [117, 208, 0],
    ]),
    top: polygon([
      [80, 122, 0.8],
      [90, 117, 1],
      [104, 129, 2],
      [109, 137, 2],
      [126, 151, 0.8],
      [114, 154, 0],
      [97, 141, 1],
      [92, 131, 1],
    ]),
    lamp: [146, 206, 74],
  },
  right: {
    face: polygon([
      [260, 284, 0],
      [257, 206, 0],
      [258, 138, 0],
      [276, 116, 2],
      [284, 111, 2],
      [299, 86, 1.5],
      [303, 134, 5],
      [309, 200, 6],
      [314, 284, 2],
    ]),
    side: polygon([
      [244, 284, 0],
      [242, 204, 5],
      [246, 134, 1.5],
      [258, 138, 0],
      [257, 206, 0],
      [260, 284, 0],
    ]),
    top: polygon([
      [246, 134, 0.8],
      [264, 112, 2],
      [273, 107, 2],
      [289, 81, 1],
      [299, 86, 0.8],
      [284, 111, 1],
      [276, 116, 1],
      [258, 138, 0],
    ]),
    lamp: [226, 206, 84],
  },
} as const;

function Slab({ stone, glow }: { stone: keyof typeof slabs; glow: -1 | 1 }) {
  const { face, side, top, lamp } = slabs[stone];
  return (
    <Cast step={3} glow={[glow, 0]}>
      <Sheet tone="slate" d={face} />
      <Sheet tone="warm" lamp={lamp} edge={0} d={side} />
      <Sheet tone="slate-top" edge={0.4} d={top} />
    </Cast>
  );
}

/** A spiral, as the old builders pecked it into the stone. */
const spiral = curve(
  Array.from({ length: 30 }, (_, step): Point => {
    const angle = 0.6 + step * 0.52;
    const r = 1.1 + step * 0.36;
    return [283 + Math.cos(angle) * r * 0.9, 166 + Math.sin(angle) * r];
  }),
);

/** The lake on the horizon, and the path the sun lays on it. */
const lake = polygon([
  [100, 241.5],
  [373, 241.5],
  [373, 262],
  [100, 262],
]);
const path = glints(
  [
    [186, 243.6, 60],
    [181, 246.2, 42],
    [192, 248.8, 30],
  ],
  1.5,
);
const shore = hill(
  [
    [0, 302],
    [14, 282],
    [32, 261],
    [56, 247],
    [84, 240.5],
    [116, 239],
  ],
  FLOOR,
);
const shoreRight = hill(
  [
    [296, 243],
    [318, 237.5],
    [346, 236],
    [373, 238],
  ],
  FLOOR,
);
/** The rest of the circle in the haze. */
const ring =
  gate(47, 264, 33, 37) +
  polygon(
    [
      [337, 243],
      [338, 215],
      [344, 209],
      [350, 214],
      [351, 243],
    ],
    1.5,
  ) +
  polygon(
    [
      [359, 244],
      [360, 224],
      [366, 220],
      [371, 226],
      [371, 244],
    ],
    1.5,
  );

/** Beside the left stone. It has the paper of the low meadow, which lies behind it when
 * the margin is wide enough for that. */
const slope = fringe({
  crest: [
    [0, 302],
    [22, 283],
    [54, 268],
    [92, 262],
  ],
  floor: FLOOR,
  tall: (x) => 3 + x / 30,
  step: 3.4,
  lean: -0.1,
  seed: "slope",
});
/** Between the stones and beyond them. */
const meadow = fringe({
  crest: [
    [76, 262],
    [120, 254],
    [186, 252],
    [250, 254],
    [312, 258],
    [373, 254],
  ],
  floor: FLOOR,
  tall: () => 3.6,
  step: 3.2,
  lean: 0.2,
  seed: "far meadow",
});

/** What stands before the sun throws its shadow away from it over the ground. */
function shadow(
  [hx, hy]: Point,
  from: number,
  to: number,
  base: number,
  floor: number,
) {
  const down = floor + 60;
  const out = (x: number): Point => [
    hx + ((x - hx) * (down - hy)) / (base - hy),
    down,
  ];
  return polygon([[from, base], [to, base], out(to), out(from)]);
}
const shadows =
  shadow(HORIZON, 67, 129, 260, FLOOR) + shadow(HORIZON, 243, 314, 262, FLOOR);

const clumps = (x: number) =>
  11 +
  10 * Math.exp(-(((x - 78) / 34) ** 2)) +
  7 * Math.exp(-(((x - 126) / 12) ** 2)) +
  9 * Math.exp(-(((x - 246) / 14) ** 2)) +
  16 * Math.exp(-(((x - 322) / 34) ** 2));
const crest: readonly Point[] = [
  [6, 302],
  [40, 292],
  [84, 285],
  [140, 285],
  [200, 289],
  [256, 286],
  [312, 279],
  [373, 275],
];
const behind: Strip = {
  crest,
  floor: FLOOR,
  tall: (x) => clumps(x) * 1.25,
  step: 4.6,
  lean: -0.08,
  seed: "blades behind",
};
const near: Strip = {
  crest: crest.map(([x, y]): Point => [x, y + 4]),
  floor: FLOOR,
  tall: clumps,
  step: 3.7,
  lean: 0.1,
  seed: "blades in front",
};
/** The two clumps at the feet of the stones bend by themselves. */
const tufts: readonly Swath[] = [
  [70, 96],
  [306, 340],
];
const lawn = {
  behind: fringe(behind, ...tufts),
  near: fringe(near, ...tufts),
};

function Meadow() {
  const id = useId();
  return (
    <>
      <Cast step={1}>
        <Sheet tone="low" lamp={[...HORIZON, 330]} edge={0.5} d={slope} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="meadow" lamp={[...HORIZON, 176]} d={meadow} />
      </Cast>
      <clipPath id={id}>
        <path d={meadow} />
      </clipPath>
      <path className="solstice-dusk" clipPath={`url(#${id})`} d={shadows} />
    </>
  );
}

/** One flower or a sheaf of them. The lower it is, the further it has to bend. */
function Nodding({
  foot,
  box,
  sway = 1 + 100 / (foot[1] - box[1]),
  children,
}: {
  foot: Point;
  box: readonly [left: number, top: number, right: number, bottom: number];
  sway?: number;
  children: ReactNode;
}) {
  return (
    <Bending x={foot[0]} y={foot[1]} swing={5} sway={sway} box={box}>
      <g style={{ "--kit-edge": "0.7px" } as CSSProperties}>
        <Cast step={2}>{children}</Cast>
      </g>
    </Bending>
  );
}

const Flowers = () => (
  <>
    <Nodding foot={[94, 300]} box={[65, 231, 100, 302]}>
      <Stem
        line={[
          [94, 300],
          [89, 274],
          [80, 248],
        ]}
        leaves={[[89.6, 276, 40, 13]]}
      />
      <Daisy x={79} y={245} r={11.5} turn={8} />
    </Nodding>
    <Nodding foot={[58, 300]} box={[43, 252, 65, 302]}>
      <Stem
        line={[
          [58, 300],
          [54, 282],
          [54, 264],
        ]}
      />
      <Daisy x={54} y={263} r={8.5} />
    </Nodding>
    <Nodding foot={[212, 300]} box={[194, 256, 240, 302]}>
      <Stem
        line={[
          [212, 300],
          [215, 276],
          [224, 261],
          [230, 262],
        ]}
        width={1}
      />
      <Stem
        line={[
          [212, 300],
          [214, 284],
          [209, 271],
          [205, 272],
        ]}
        width={0.9}
      />
      <Bell x={230.4} y={261.4} r={6.6} turn={-8} />
      <Bell x={204.6} y={271.4} r={5.4} turn={10} />
    </Nodding>
    {/* The stone is close. */}
    <Nodding foot={[334, 299]} box={[312, 214, 366, 301]} sway={1.7}>
      <Stem
        line={[
          [324, 298],
          [331, 262],
          [328, 235],
        ]}
        leaves={[[329.8, 268, 312, 14]]}
      />
      <Stem
        line={[
          [344, 298],
          [347, 266],
          [355, 250],
          [359, 254],
        ]}
        width={1}
      />
      <Poppy x={328} y={236} r={13} turn={-6} />
      <Bud x={359} y={253} r={5.4} turn={-8} />
    </Nodding>
    <Nodding foot={[304, 300]} box={[293, 246, 313, 302]}>
      <Stem
        line={[
          [304, 300],
          [301, 276],
          [303, 257],
        ]}
      />
      <Daisy x={303} y={256} r={8} turn={14} />
    </Nodding>
  </>
);

/** Grass with the sun behind it: the blades at the back have a lemon edge. */
const Backlit = ({ d }: { d: string }) => (
  <g className="solstice-backlit">
    <Cast step={1} glow={[0, -1]}>
      <Sheet tone="blade" edge={0} lamp={[SUN[0], 262, 190]} d={d} />
    </Cast>
  </g>
);
const Front = ({ d }: { d: string }) => (
  <g className="solstice-backlit">
    <Cast step={1}>
      <Sheet tone="grass" d={d} />
    </Cast>
  </g>
);

/** The front grass: the blades at the back, two clumps that bend, and the front row,
 * whose stubble hides their feet. */
const FrontGrass = () => (
  <>
    <Paper grain viewBox={VIEW}>
      <Backlit d={lawn.behind} />
    </Paper>
    {tufts.map((place) => {
      const [from, to] = place;
      return (
        <Bending
          key={from}
          x={(from + to) / 2}
          y={286}
          swing={6}
          sway={5.6}
          box={[from - 4, 244, to + 4, 292]}
        >
          <Backlit d={swath(behind, place)} />
          <Front d={swath(near, place)} />
        </Bending>
      );
    })}
    <Paper grain viewBox={VIEW}>
      <Front d={lawn.near} />
    </Paper>
  </>
);

/** Lower right, far away: the lamp, its rays, and the shore on the horizon. */
export const MidnightSun = () => (
  <MarginPiece {...CORNER}>
    <Lamp hues={HUES} x={SUN[0]} y={SUN[1]} reach={430} edge />
    <Rays d={longRays} />
    <Rays d={shortRays} late />
    {/* Orange below lemon: lemon alone thins out to mustard over a dark panel. */}
    <Glow
      color="var(--solstice-ember)"
      x={(SUN[0] / WIDTH) * 100}
      y={(SUN[1] / HEIGHT) * 100}
      size={330}
      strength={1}
    />
    <Glow
      color="var(--solstice-halo)"
      x={(SUN[0] / WIDTH) * 100}
      y={(SUN[1] / HEIGHT) * 100}
      size={214}
      strength={1}
    />
    {/* What gives the light has no shadow. */}
    <Paper viewBox={VIEW}>
      <Sheet
        tone="sun"
        lamp={[SUN[0], SUN[1] - 4, R * 1.12]}
        d={disc(SUN[0], SUN[1], R)}
      />
    </Paper>
    <Paper grain viewBox={VIEW}>
      <Sheet tone="lake" edge={0.5} lamp={[SUN[0], 240, 120]} d={lake} />
      <Sheet tone="ring" edge={0.5} lamp={[SUN[0], 226, 176]} d={ring} />
      <Cast step={1}>
        <Sheet tone="haze" lamp={[SUN[0], 243, 176]} d={shore + shoreRight} />
      </Cast>
    </Paper>
    <Glimmer x={186} y={246} box={[154, 241, 218, 251]} late={2}>
      <Sheet tone="glint" edge={0} d={path} />
    </Glimmer>
  </MarginPiece>
);

/** Lower right, near by: the meadow with the stones, the flowers and the front grass. */
export const StandingStones = () => (
  <MarginPiece {...CORNER}>
    <Paper grain viewBox={VIEW}>
      <Meadow />
      <Slab stone="left" glow={1} />
      <Slab stone="right" glow={-1} />
      <Line tone="carved" width={1.4} d={spiral} />
    </Paper>
    <Flowers />
    <FrontGrass />
    <Risers
      from={0}
      places={[
        [92, 256, 38],
        [288, 262, 34],
        [226, 270, 28],
      ]}
    />
  </MarginPiece>
);

const [LONG, LOW] = [560, 58];
/** The sun's foot in the low meadow, which lies in the same corner. */
const FOOT: Point = [LONG - WIDTH + HORIZON[0], LOW - HEIGHT + HORIZON[1]];
const low = fringe({
  crest: [
    [0, 58],
    [50, 53],
    [120, 45],
    [190, 34],
    [260, 23],
    [330, 17],
    [560, 17],
  ],
  floor: LOW + 2,
  tall: (x) =>
    2 + 5 * Math.min(1, x / 190) + 5 * Math.exp(-(((x - 128) / 20) ** 2)),
  step: 3.4,
  lean: -0.1,
  seed: "low meadow",
});
const evening =
  shadow(FOOT, 262, 300, 18, LOW) +
  shadow(FOOT, 214, 222, 15, LOW) +
  shadow(FOOT, 176, 181, 13, LOW);

/** The meadow runs out towards the text, and its rim of light with it. */
export function LowMeadow() {
  const id = useId();
  return (
    <MarginPiece
      side="right"
      anchor="bottom-corner"
      width={LONG}
      height={LOW}
      least={0.92}
    >
      <Paper grain viewBox={`0 0 ${LONG} ${LOW}`}>
        <defs>
          <linearGradient
            id={`${id}rim`}
            gradientUnits="userSpaceOnUse"
            x1="20"
            x2="260"
          >
            <stop
              offset="0"
              stopColor="var(--tone-low-edge)"
              stopOpacity="0.3"
            />
            <stop offset="1" stopColor="var(--tone-low-edge)" />
          </linearGradient>
          <clipPath id={`${id}land`}>
            <path d={low} />
          </clipPath>
        </defs>
        <Cast step={1}>
          <path className="kit-edge" fill={`url(#${id}rim)`} d={low} />
          <Sheet tone="low" edge={0} lamp={[...FOOT, 330]} d={low} />
        </Cast>
        <g clipPath={`url(#${id}land)`}>
          <path className="solstice-dusk" data-far="" d={evening} />
        </g>
      </Paper>
      <Bending x={133} y={56} swing={6} sway={5.6} box={[116, 24, 150, 58]}>
        <Cast step={1}>
          <Stem
            line={[
              [126, 56],
              [128, 44],
              [126, 34],
            ]}
            width={1}
            leaves={[[127.4, 47, 48, 8]]}
          />
          <Stem
            line={[
              [140, 56],
              [139, 46],
              [142, 40],
            ]}
            width={0.9}
          />
          <Daisy x={126} y={33} r={6.8} turn={10} petals={10} />
          <Daisy x={142.4} y={39.4} r={5.4} petals={9} />
        </Cast>
      </Bending>
      <Risers
        from={3}
        places={[
          [84, 34, 30],
          [176, 12, 36],
          [232, 2, 28],
        ]}
      />
    </MarginPiece>
  );
}
