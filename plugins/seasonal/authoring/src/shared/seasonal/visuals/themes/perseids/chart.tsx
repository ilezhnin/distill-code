// The chart around the goose, painted once with the panel: the milky way, along which
// it flies, torn from thin paper and pricked with stars, and its neighbours in August.
import { useId } from "react";
import {
  Cast,
  disc,
  MarginPiece,
  Paper,
  type Point,
  Sheet,
  seededRandom,
  star,
} from "../../kit";
import { on } from "./skyGoose";

export const SKY = { width: 590, height: 620 };
/** On Home the river goes on above its piece, up to the top bar. */
const ABOVE = 70;

const place = (along: number, across: number) =>
  on(along, across)
    .map((value) => value.toFixed(1))
    .join(" ");
const wave = (along: number) => 9 * Math.sin(along / 88 + 0.4);

/** One side of a strip: how far it lies from the middle at each place along it. */
type Side = (along: number) => number;

/** A strip torn along both sides. The tear trembles, the strip itself flows. */
function torn(from: number, to: number, left: Side, right: Side, seed: string) {
  const random = seededRandom(seed);
  const side = (at: Side) => {
    let tremble = 0;
    return Array.from(
      { length: Math.round((to - from) / 6) + 1 },
      (_, step) => {
        tremble = tremble * 0.45 + (random() - 0.5) * 3.4;
        const along = Math.min(to, from + step * 6);
        return place(along, wave(along) + at(along) + tremble);
      },
    );
  };
  return `M${[...side(left), ...side(right).reverse()].join("L")}Z`;
}

/** The great rift opens in front of the beak and parts the river into two arms. */
const rift = (along: number) => Math.max(0, along - 96) * 0.085;
const strips = {
  far: torn(
    -210,
    470,
    (a) =>
      -74 + rift(a) * 0.6 - 9 * Math.sin(a / 31 + 1) - 6 * Math.sin(a / 13),
    (a) =>
      72 - rift(a) * 0.3 + 11 * Math.sin(a / 37) + 6 * Math.sin(a / 15 + 2),
    "far",
  ),
  left: torn(
    -210,
    440,
    (a) => -50 - 8 * Math.sin(a / 26 + 2) - rift(a) * 0.5,
    (a) => 3 - rift(a) + 4 * Math.sin(a / 17),
    "left arm",
  ),
  right: torn(
    -210,
    420,
    (a) => -3 + rift(a) + 4 * Math.sin(a / 19 + 1),
    (a) => 45 + 8 * Math.sin(a / 29) + rift(a) * 0.4,
    "right arm",
  ),
};
/** Loose shreds between the arms and beside them: `[from, to, across, half width]`. */
const shreds = (
  [
    [150, 236, 3, 3.6],
    [250, 316, -6, 3],
    [196, 290, 66, 4],
    [300, 372, 58, 3],
    [30, 104, -66, 3.6],
    [330, 392, -58, 3],
  ] as const
)
  .map(([from, to, across, half], index) => {
    const lens = (along: number) =>
      half *
      Math.max(0, Math.sin((Math.PI * (along - from)) / (to - from))) ** 0.7;
    return torn(
      from,
      to,
      (along) => across - lens(along),
      (along) => across + lens(along),
      `shred ${index}`,
    );
  })
  .join("");

/** Pin pricks, thickest in the arms, fewer and smaller towards the text. */
function pricks(count: number, seed: string, size: readonly [number, number]) {
  const random = seededRandom(seed);
  let d = "";
  for (let hole = 0; hole < count; hole += 1) {
    const along = random() * 640 - 190;
    const arm = random() < 0.56 ? -1 : 1;
    const bell = random() + random() + random() - 1.5;
    const across =
      wave(along) +
      arm * (22 + rift(along)) +
      bell * (34 + 10 * Math.sin(along / 23));
    const [x, y] = on(along, across);
    const r = size[0] + random() ** 4 * (size[1] - size[0]);
    if (x < 6 || y < 6 || random() < (along - 90) / 420) continue;
    d += disc(Number(x.toFixed(1)), Number(y.toFixed(1)), Number(r.toFixed(2)));
  }
  return d;
}
const dust = pricks(420, "milky way", [0.42, 0.85]);
const bright = pricks(74, "bright ones", [0.95, 1.7]);

type Star = readonly [x: number, y: number, r: number];
interface Constellation {
  readonly stars: readonly Star[];
  /** Pairs of stars that a hairline joins. */
  readonly pairs: readonly (readonly [number, number])[];
}

/** Lyra with Vega, the Arrow and the Dolphin, where they stand around the Swan. */
const LYRA: Constellation = {
  stars: [
    [424, 150, 7.6],
    [402, 168, 3],
    [376, 178, 3.2],
    [362, 238, 4],
    [388, 228, 4],
  ],
  pairs: [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
    [4, 1],
  ],
};
const ARROW: Constellation = {
  stars: [
    [196, 398, 3.6],
    [232, 416, 3.4],
    [262, 440, 3],
    [264, 424, 3],
  ],
  pairs: [
    [0, 1],
    [1, 2],
    [1, 3],
  ],
};
const DOLPHIN: Constellation = {
  stars: [
    [96, 470, 3.6],
    [84, 486, 3.4],
    [100, 500, 3],
    [112, 484, 3.2],
    [76, 520, 3.4],
  ],
  pairs: [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
    [1, 4],
  ],
};

function joined({ stars, pairs }: Constellation): string {
  return pairs
    .map(([from, to]) => {
      const [[ax, ay, ar], [bx, by, br]] = [stars[from], stars[to]];
      const length = Math.hypot(bx - ax, by - ay);
      const point = (off: number): Point => [
        ax + ((bx - ax) * off) / length,
        ay + ((by - ay) * off) / length,
      ];
      const [a, b] = [point(ar + 1.6), point(length - br - 1.6)];
      return `M${a.map((value) => value.toFixed(1)).join(" ")}L${b.map((value) => value.toFixed(1)).join(" ")}`;
    })
    .join("");
}
const pricked = ({ stars }: Constellation) =>
  stars
    .map(([x, y, r]) => {
      const { lit, shade } = star({ x, y, r, points: 4, inner: 0.3 });
      return lit + shade;
    })
    .join("");

const near = [LYRA, ARROW, DOLPHIN];
const neighbours = near.map((group) => ({
  lines: joined(group),
  stars: pricked(group),
}));

/** Eased, or the end of a fade shows as a line: `[place, opacity]`. */
const ENDS = [
  [0, 0.2],
  [0.2, 0.85],
  [0.42, 1],
  [0.62, 0.6],
  [0.82, 0.18],
  [1, 0],
] as const;
const BANK = [
  [0, 1],
  [0.25, 0.84],
  [0.5, 0.5],
  [0.75, 0.16],
  [1, 0],
] as const;

/** The river itself. It fades towards the text and ends `to` px ahead of the heart. On
 * Home it also fades where the sidebar begins, or it would stick out from behind it. */
export function MilkyWay({ to }: { to: number }) {
  const id = useId();
  const [tail, tip] = [on(-140, 0), on(to, 0)];
  const kept = [
    place(-400, -200),
    place(to, -200),
    place(to, 200),
    place(-400, 200),
  ];
  const sky = {
    y: -ABOVE,
    width: SKY.width,
    height: SKY.height + ABOVE,
  };
  return (
    <>
      <linearGradient
        id={`${id}-ends`}
        gradientUnits="userSpaceOnUse"
        x1={tail[0]}
        y1={tail[1]}
        x2={tip[0]}
        y2={tip[1]}
      >
        {ENDS.map(([offset, opacity]) => (
          <stop
            key={offset}
            offset={offset}
            stopColor="#fff"
            stopOpacity={opacity}
          />
        ))}
      </linearGradient>
      <linearGradient id={`${id}-bank`}>
        {BANK.map(([offset, opacity]) => (
          <stop
            key={offset}
            offset={offset}
            stopColor="#000"
            stopOpacity={opacity}
          />
        ))}
      </linearGradient>
      <mask id={id} maskUnits="userSpaceOnUse" x="0" {...sky}>
        <rect {...sky} fill={`url(#${id}-ends)`} />
        <rect
          {...sky}
          className="perseids-bank"
          width={84}
          fill={`url(#${id}-bank)`}
        />
      </mask>
      {/* The mask hides what lies past the tip. This takes it away: there the text begins. */}
      <clipPath id={`${id}-kept`}>
        <path d={`M${kept.join("L")}Z`} />
      </clipPath>
      <g data-reach={to} mask={`url(#${id})`} clipPath={`url(#${id}-kept)`}>
        <Cast step={2}>
          <Sheet tone="milk-far" d={strips.far} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="milk" d={strips.right + shreds} />
          <Sheet tone="milk" d={strips.left} />
        </Cast>
        <path className="perseids-dust" d={dust} />
        <path className="perseids-dust perseids-bright" d={bright} />
      </g>
    </>
  );
}

export const Chart = () => (
  <MarginPiece side="left" anchor="top-corner" {...SKY} least={0.9}>
    <Paper viewBox={`0 0 ${SKY.width} ${SKY.height}`}>
      <MilkyWay to={432} />
    </Paper>
    {neighbours.map(({ lines, stars }) => (
      <Paper key={lines} viewBox={`0 0 ${SKY.width} ${SKY.height}`}>
        <path className="perseids-line perseids-faint" d={lines} />
        <g className="perseids-neighbours">
          <Sheet tone="star" edge={0} d={stars} />
        </g>
      </Paper>
    ))}
  </MarginPiece>
);
