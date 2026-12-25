// The moon in its haze, in front of three pleated sheets of northern light.
import { useId } from "react";
import {
  Cast,
  cut,
  disc,
  Glow,
  Lamp,
  Paper,
  Pivot,
  type Point,
  Sheet,
} from "../../kit";
import { blob, pleats, type Torn, tornCloud } from "./shapes";

const seas = {
  west: [
    [-26, -38],
    [-12, -42],
    [1, -36],
    [5, -26],
    [-2, -17],
    [-10, -13],
    [-10, -6],
    [-14, 2],
    [-8, 10],
    [-3, 18],
    [-7, 26],
    [-15, 27],
    [-21, 20],
    [-27, 12],
    [-37, 9],
    [-44, 2],
    [-46, -10],
    [-40, -20],
    [-35, -29],
  ],
  east: [
    [11, -33],
    [20, -34],
    [26, -27],
    [25, -19],
    [33, -16],
    [39, -7],
    [44, 2],
    [42, 10],
    [36, 9],
    [31, 2],
    [27, 6],
    [28, 13],
    [22, 15],
    [18, 8],
    [19, 0],
    [12, -5],
    [9, -13],
    [13, -20],
    [8, -26],
  ],
  small: [
    [40, -24],
    [45, -23],
    [47, -18],
    [43, -17],
    [39, -20],
  ],
} satisfies Record<string, Point[]>;
const deeps = [
  [
    [-24, -33],
    [-13, -36],
    [-4, -31],
    [-4, -24],
    [-12, -19],
    [-21, -17],
    [-29, -22],
  ],
  [
    [-38, -12],
    [-30, -10],
    [-24, -3],
    [-28, 5],
    [-36, 2],
    [-41, -5],
  ],
  [
    [20, -12],
    [29, -12],
    [35, -5],
    [33, -1],
    [27, 1],
    [22, -3],
  ],
] satisfies Point[][];

const RADIUS = 55;
const face = cut(
  disc(0, 0, RADIUS),
  ...Object.values(seas).map(blob),
  disc(-30, 23, 5.4, 4.8),
  disc(-4, 38, 2.6, 2.2),
  disc(12, 31, 1.7, 1.4),
  disc(24, 28, 2.1, 1.8),
  disc(3, 24, 1.5),
);
const sea = cut(disc(0, 0, RADIUS - 0.5), ...deeps.map(blob));
const light = [-22, -26, 96] as const;

/** Three discs over each other: the seas are holes in the upper two. */
function MoonDisc() {
  return (
    <Cast step={3}>
      <Sheet tone="deep" d={disc(0, 0, RADIUS - 1)} />
      <Cast step={1}>
        <Sheet tone="sea" d={sea} lamp={light} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="moon" d={face} lamp={light} />
      </Cast>
    </Cast>
  );
}

/** A strip of haze: torn vellum that the moon at 0 0 shines on, and that thins out to
 * both ends. */
function Haze({ torn, ends }: { torn: Torn; ends: Point }) {
  const id = useId();
  const [left, right] = ends;
  const light = (part: "a" | "b", tone: string) => (
    <radialGradient
      id={id + part}
      gradientUnits="userSpaceOnUse"
      cx={(left + right) / 2}
      cy="40"
      r={(right - left) / 2}
      fx="0"
      fy="20"
    >
      <stop offset="0.12" stopColor={`var(--tone-${tone}-lit)`} />
      <stop offset="0.6" stopColor={`var(--tone-${tone}-shade)`} />
      <stop
        offset="0.97"
        stopColor={`var(--tone-${tone}-shade)`}
        stopOpacity="0"
      />
    </radialGradient>
  );
  return (
    <Cast step={2}>
      {light("a", "fibre")}
      {light("b", "haze")}
      <path fill={`url(#${id}a)`} d={torn.fibre} />
      <path fill={`url(#${id}b)`} d={torn.face} />
    </Cast>
  );
}

type Light = "ice" | "teal" | "violet";

/** A sheet of the northern light as it hangs, and once more with other parts lit. */
function veil(
  tone: Light,
  hem: readonly Point[],
  folds: {
    readonly rise: number;
    readonly lean: number;
    readonly wide?: number;
  },
) {
  const sheet = (glow: string) => pleats(hem, { seed: tone, glow, ...folds });
  return { tone, still: sheet(tone), shine: sheet(`${tone}/again`) };
}
type Veil = ReturnType<typeof veil>;

/** How a pleat lights up from its top to its hem, and in which of its two hues. */
const fade = [
  [0, 0, "high"],
  [0.3, 0.12, "high"],
  [0.62, 0.46, "high"],
  [0.92, 1, "hem"],
] as const;

const Pleats = ({ light, sheet }: { light: string; sheet: Veil["still"] }) => (
  <Cast step={1}>
    {sheet.map((fold) => (
      <path
        key={fold.d}
        d={fold.d}
        fill={`url(#${light}${fold.side})`}
        opacity={fold.light.toFixed(2)}
      />
    ))}
  </Cast>
);

/** One sheet, bright at its hem and gone at the top, and its second light over it. */
function Curtain({
  veil: { tone, still, shine },
  size: [width, height],
}: {
  veil: Veil;
  size: Point;
}) {
  const id = useId();
  return (
    <Pivot
      x={width / 2}
      y={0}
      className={`wonderland-veil wonderland-veil-${tone}`}
    >
      <Paper viewBox={`${-width / 2} 0 ${width} ${height}`}>
        {(["lit", "shade"] as const).map((side) => (
          <linearGradient key={side} id={id + side} x1="0" y1="0" x2="0" y2="1">
            {fade.map(([offset, opacity, hue]) => (
              <stop
                key={offset}
                offset={offset}
                stopColor={`var(--wonderland-${tone}-${hue === "hem" ? side : hue})`}
                stopOpacity={opacity}
              />
            ))}
          </linearGradient>
        ))}
        <g transform={`translate(${-width / 2} 0)`}>
          <Pleats light={id} sheet={still} />
        </g>
      </Paper>
      <span className="wonderland-shine">
        <Paper viewBox={`0 0 ${width} ${height}`}>
          <Pleats light={id} sheet={shine} />
        </Paper>
      </span>
    </Pivot>
  );
}

/** Haze in front of the moon, in px of a moon with a radius of 55. */
function strip(
  seed: string,
  y: number,
  [left, right]: Point,
  high: number,
): { readonly ends: Point; readonly torn: Torn } {
  const along = (share: number) => left + (right - left) * share;
  return {
    ends: [left, right],
    torn: tornCloud(
      [
        [along(0.01), y + 4],
        [along(0.28), y],
        [along(0.6), y + 3],
        [along(0.99), y - 2],
      ],
      high,
      { seed, peak: 0.4 },
    ),
  };
}

export interface SkyPlan {
  /** The box in px, its 0 0 is the upper left corner. */
  readonly size: readonly [width: number, height: number];
  readonly moon: readonly [x: number, y: number, scale: number];
  readonly veils: readonly Veil[];
  readonly haze: readonly ReturnType<typeof strip>[];
}

/** One sky for each width of the strip beside the text. */
export const skies = {
  wide: {
    size: [560, 300],
    moon: [135, 142, 1],
    veils: [
      veil(
        "violet",
        [
          [24, 92],
          [96, 60],
          [180, 84],
          [262, 58],
          [350, 92],
          [440, 66],
          [556, 96],
        ],
        { rise: 104, lean: 10 },
      ),
      veil(
        "ice",
        [
          [4, 150],
          [84, 118],
          [170, 126],
          [236, 166],
          [292, 150],
          [344, 122],
          [430, 150],
          [556, 126],
        ],
        { rise: 120, lean: 12 },
      ),
      veil(
        "teal",
        [
          [214, 244],
          [286, 214],
          [372, 220],
          [420, 250],
          [470, 230],
          [512, 198],
          [558, 206],
        ],
        { rise: 132, lean: 14 },
      ),
    ],
    haze: [strip("one", 31, [-124, 184], 25), strip("two", 56, [-92, 266], 21)],
  },
  middle: {
    size: [280, 230],
    moon: [116, 108, 0.78],
    veils: [
      veil(
        "violet",
        [
          [6, 70],
          [58, 46],
          [122, 62],
          [194, 42],
          [276, 60],
        ],
        { rise: 84, lean: 8, wide: 5.6 },
      ),
      veil(
        "ice",
        [
          [0, 116],
          [62, 92],
          [132, 106],
          [174, 126],
          [206, 112],
          [238, 89],
          [278, 100],
        ],
        { rise: 96, lean: 9, wide: 5.6 },
      ),
      veil(
        "teal",
        [
          [124, 190],
          [176, 168],
          [212, 183],
          [244, 166],
          [278, 150],
        ],
        { rise: 100, lean: 10, wide: 5.6 },
      ),
    ],
    haze: [strip("one", 31, [-124, 170], 25), strip("two", 56, [-88, 206], 21)],
  },
  small: {
    size: [150, 170],
    moon: [80, 84, 0.6],
    veils: [
      veil(
        "violet",
        [
          [4, 54],
          [42, 36],
          [88, 50],
          [148, 34],
        ],
        { rise: 62, lean: 5, wide: 4.6 },
      ),
      veil(
        "ice",
        [
          [0, 90],
          [38, 72],
          [88, 92],
          [118, 79],
          [148, 62],
        ],
        { rise: 68, lean: 6, wide: 4.6 },
      ),
      veil(
        "teal",
        [
          [56, 142],
          [94, 128],
          [122, 138],
          [149, 120],
        ],
        { rise: 66, lean: 6, wide: 4.6 },
      ),
    ],
    haze: [strip("one", 31, [-122, 112], 24), strip("two", 56, [-78, 114], 19)],
  },
} as const satisfies Record<string, SkyPlan>;

/** The view box of a drawing around the moon, which is `scale` as large. */
const around = (
  scale: number,
  left: number,
  top: number,
  right: number,
  bottom: number,
) =>
  [left, top, right - left, bottom - top]
    .map((side) => Math.round(side * scale))
    .join(" ");

export function Sky({ size: [width, height], moon, veils, haze }: SkyPlan) {
  const [x, y, scale] = moon;
  return (
    <>
      <Glow
        color="var(--wonderland-halo-blue)"
        x={70}
        y={24}
        size={[width * 1.15, height * 1.4]}
        strength={0.5}
      />
      <Glow
        color="var(--wonderland-halo-violet)"
        x={86}
        y={40}
        size={[width * 0.75, height * 1.4]}
        strength={0.45}
      />
      {veils.map((veil) => (
        <Curtain key={veil.tone} veil={veil} size={[width, height]} />
      ))}
      <Lamp
        x={x}
        y={y}
        reach={236 * scale}
        hues={[
          "var(--wonderland-halo-white)",
          "var(--wonderland-halo-teal)",
          "var(--wonderland-halo-blue)",
          "var(--wonderland-halo-violet)",
        ]}
        edge
      />
      <Pivot x={x} y={y}>
        <Paper viewBox={around(scale, -64, -64, 64, 64)} grain>
          <g transform={`scale(${scale})`}>
            <MoonDisc />
          </g>
        </Paper>
      </Pivot>
      {haze.map(({ ends, torn }) => (
        <Pivot key={torn.face} x={x} y={y} className="wonderland-haze">
          <Paper viewBox={around(scale, ends[0] - 4, 0, ends[1] + 4, 80)} grain>
            <g transform={`scale(${scale})`}>
              <Haze ends={ends} torn={torn} />
            </g>
          </Paper>
        </Pivot>
      ))}
    </>
  );
}
