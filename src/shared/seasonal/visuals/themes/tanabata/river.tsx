// The answer in the lower left corner: the river of stars rises behind a hill with a
// pine. It is cut through three sheets, and the two lovers' stars shine on its banks.
import {
  bough,
  Cast,
  curve,
  cut,
  disc,
  Fold,
  Glow,
  hill,
  MarginPiece,
  Paper,
  type Point,
  seededRandom,
  Sheet,
  star,
} from "../../kit";
import { shine } from "./stars";

const [WIDTH, HEIGHT] = [430, 300];
/** The box reaches this far above the 0 of the drawing: the last stars need the room. */
const SKY = 44;
const FLOOR = HEIGHT - SKY + 2;

/** The way of the river, from behind the hill in bends up into the sky, and half its
 * width. It does not end: a mask lets it go into the star dust, see .tanabata-river. */
const WAY: readonly (readonly [x: number, y: number, half: number])[] = [
  [200, 262, 33],
  [184, 218, 32],
  [177, 176, 30],
  [188, 136, 27],
  [224, 106, 24],
  [262, 84, 21],
  [286, 54, 19],
  [312, 26, 18],
  [352, 12, 18],
  [384, -10, 18],
];
const STEPS = 10;

/** Places along the river: its middle, the way across it and half its width. */
const places = WAY.slice(1).flatMap((_, index) => {
  const near = (at: number) => WAY[Math.min(WAY.length - 1, Math.max(0, at))];
  const [a, b, c, d] = [-1, 0, 1, 2].map((offset) => near(index + offset));
  const spline = (axis: 0 | 1 | 2, t: number) =>
    0.5 *
    (2 * b[axis] +
      (c[axis] - a[axis]) * t +
      (2 * a[axis] - 5 * b[axis] + 4 * c[axis] - d[axis]) * t ** 2 +
      (3 * b[axis] - a[axis] - 3 * c[axis] + d[axis]) * t ** 3);
  return Array.from({ length: STEPS }, (__, step) => {
    const t = step / STEPS;
    const [x, y] = [spline(0, t), spline(1, t)];
    const [dx, dy] = [spline(0, t + 0.02) - x, spline(1, t + 0.02) - y];
    const length = Math.hypot(dx, dy);
    return {
      x,
      y,
      across: [-dy / length, dx / length] as const,
      half: Math.max(0, spline(2, t)),
    };
  });
});
const [mouthX, mouthY] = WAY[WAY.length - 1];

/** Takes the kinks out of a line and leaves its waves. */
const smooth = (line: readonly Point[]): readonly Point[] =>
  [0, 1, 2, 3].reduce<readonly Point[]>(
    (points) =>
      points.map(([x, y], index) => {
        const before = points[Math.max(0, index - 1)];
        const after = points[Math.min(points.length - 1, index + 1)];
        return [
          (before[0] + 2 * x + after[0]) / 4,
          (before[1] + 2 * y + after[1]) / 4,
        ];
      }),
    line,
  );

/** The water within `share` of the width, with a shore that somebody cut by hand. The
 * deeper a sheet lies, the earlier it closes. */
function water(share: number, shift: number): string {
  const last = Math.round((places.length - 1) * (0.72 + share * 0.28));
  const shore = (side: number) =>
    smooth(
      places.slice(0, last + 1).map(({ x, y, across, half }, way): Point => {
        const wave =
          1 +
          0.1 * Math.sin(way * 0.37 + shift + side) +
          0.05 * Math.sin(way * 0.87 + shift * 2.3);
        const taper = Math.min(1, (last - way) / 22) ** 0.75;
        const out = side * half * share * wave * taper;
        return [x + across[0] * out, y + across[1] * out];
      }),
    );
  const [right, left] = [shore(-1), shore(1)];
  return `${curve(left.toReversed())}L${curve(right).slice(1)}Z`;
}

const random = seededRandom("river of stars");
/** Pin holes: many in the middle of the stream, fewer on its banks. The water thins
 * out above them, and they stay. */
const PRICKS = 150;
const dust = Array.from({ length: PRICKS }, (_, index) => {
  const { x, y, across, half } =
    places[
      Math.floor(((index + random()) / PRICKS) ** 0.9 * (places.length - 1))
    ];
  const out = (random() + random() - 1) * half * 0.85;
  const size = 0.45 + random() ** 3 * 0.95;
  return [
    x + across[0] * out + (random() - 0.5) * 7,
    y + across[1] * out + (random() - 0.5) * 7,
    size,
  ] as const;
}).map((place) => ({ place, d: disc(...place) }));
const sparks = (
  [
    [180, 212, 3.4],
    [168, 170, 4],
    [196, 128, 3],
    [224, 102, 3.4],
    [268, 78, 2.6],
  ] as const
).map(([x, y, r]) => {
  const { lit, shade } = star({ x, y, r, points: 4, inner: 0.3 });
  return { place: [x, y, r] as const, d: lit + shade };
});
/** Every sixth star stays, and the others twinkle in two sheets. Below the pine and
 * the hills all of them stay: their paper lies over the river, and under the sheets. */
const stars = [[], [], []] as [still: string[], one: string[], other: string[]];
[...sparks, ...dust].forEach(({ place: [x, y, r], d }, index) => {
  const free = x - r > 160 && y + r < 215;
  stars[free && index % 6 !== 5 ? 1 + (index % 2) : 0].push(d);
});
const [still, ...twinkling] = stars.map((sheet) => sheet.join(""));
/** The last pin-pricks: around the river, and ahead of it where it runs out. */
const strays = [
  ...Array.from({ length: 26 }, () => {
    const place = places[Math.floor(random() * places.length)];
    const side = random() < 0.5 ? -1 : 1;
    const out = side * (place.half + 8 + random() ** 1.6 * 44);
    return [
      place.x + place.across[0] * out,
      place.y + place.across[1] * out,
      0.5 + random() * 0.6,
    ] as const;
  }).filter(([x, y]) => y < (x < 160 ? 118 : 196)),
  ...Array.from({ length: 64 }, () => {
    const ahead = random();
    const out = (random() + random() + random() - 1.5) * (20 + ahead * 14);
    return [
      mouthX - 66 + ahead * 104 + out * 0.5,
      mouthY + 32 - ahead * 50 + out * 0.86,
      (1.25 - ahead * 0.4) * (0.42 + random() ** 2 * 0.8),
    ] as const;
  }),
]
  .map(([x, y, r]) => disc(x, y, r))
  .join("");

const farHill = hill(
  [
    [40, FLOOR],
    [84, 240],
    [140, 226],
    [204, 222],
    [262, 232],
    [316, 247],
    [346, FLOOR],
  ],
  FLOOR,
);
const nearHill = hill(
  [
    [4, FLOOR],
    [28, 240],
    [70, 222],
    [112, 217],
    [164, 228],
    [226, 244],
    [292, FLOOR],
  ],
  FLOOR,
);

const trunk = bough({
  line: [
    [84, 226],
    [80, 204],
    [92, 184],
    [87, 164],
    [98, 146],
    [106, 134],
  ],
  thick: 9,
  thin: 3,
});
const limbs = [
  bough({
    line: [
      [90, 188],
      [74, 178],
      [54, 176],
    ],
    thick: 4.4,
    thin: 1.6,
  }),
  bough({
    line: [
      [89, 170],
      [106, 164],
      [130, 166],
    ],
    thick: 4,
    thin: 1.6,
  }),
  bough({
    line: [
      [92, 158],
      [80, 150],
      [68, 150],
    ],
    thick: 3,
    thin: 1.2,
  }),
];
/** The green lies in flat cushions, needles up: `[x, foot, width, height]`. */
const cushions = (
  [
    [66, 154, 40, 12],
    [130, 170, 52, 15],
    [49, 181, 54, 15],
    [105, 142, 68, 19],
  ] as const
).map(([x, foot, width, height], order) => {
  const tufts = Math.round(width / 6);
  const needle = seededRandom(`cushion ${order}`);
  const at = (across: number, up: number): Point => [
    x + (across * width) / 2,
    foot - up * height,
  ];
  // The crown rises quickly and is flat in the middle, and tufts stand out of it.
  const crown = (across: number) => (1 - Math.abs(across) ** 2.6) ** 0.62;
  let d = `M${at(-1, 0.1).join(" ")}`;
  let from = -1;
  for (let tuft = 1; tuft <= tufts; tuft += 1) {
    const to =
      tuft === tufts ? 1 : -1 + (2 * (tuft + (needle() - 0.5) * 0.5)) / tufts;
    const middle = (from + to) / 2;
    const top = at(middle, crown(middle) * (0.86 + needle() * 0.16) + 0.16);
    const end = at(to, crown(to) * 0.86 + (tuft === tufts ? 0.1 : 0));
    d += `Q${top[0]} ${top[1]} ${end[0]} ${end[1]}`;
    from = to;
  }
  const [low, hollow] = [at(0.6, -0.16), at(0, 0.12)];
  const left = at(-0.6, -0.16);
  return {
    green: `${d}Q${low[0]} ${low[1]} ${hollow[0]} ${hollow[1]}Q${left[0]} ${left[1]} ${at(-1, 0.1).join(" ")}Z`,
    under: disc(x + 1, foot - 0.5, width * 0.41, height * 0.24),
  };
});

const WEAVER = [106, 74] as const;
const HERDER = [272, 142] as const;
const lovers = [
  { tone: "weaver", ...shine(...WEAVER, 16, 6) },
  { tone: "herder", ...shine(...HERDER, 14, -7) },
];

export function StarRiver() {
  const percent = (x: number, y: number) => ({
    x: (x / WIDTH) * 100,
    y: ((y + SKY) / HEIGHT) * 100,
  });
  const box = `0 ${-SKY} ${WIDTH} ${HEIGHT}`;
  return (
    <MarginPiece
      side="left"
      anchor="bottom-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.35}
    >
      <Glow
        color="var(--tanabata-stream)"
        {...percent(170, 150)}
        size={[420, 380]}
        strength={0.6}
      />
      <Paper grain viewBox={box} className="tanabata-river">
        <Sheet tone="stream" edge={0} d={water(0.62, 1.2)} />
        <Cast step={2}>
          <Sheet tone="bank" d={cut(water(0.8, 0.4), water(0.46, 1.2))} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="shore" d={cut(water(1, 2.6), water(0.72, 0.4))} />
        </Cast>
      </Paper>
      <Paper grain viewBox={box}>
        <Sheet tone="prick" edge={0} d={still} />
        <Cast step={3}>
          <Sheet tone="hill-far" d={farHill} />
        </Cast>
        <Cast step={3}>
          <Sheet tone="bark" d={trunk.d + limbs.map(({ d }) => d).join("")} />
          {cushions.map(({ green, under }) => (
            <Cast key={green} step={2}>
              <Sheet tone="pine-under" edge={0} d={under} />
              <Sheet tone="pine" d={green} />
            </Cast>
          ))}
        </Cast>
        <Cast step={2}>
          <Sheet tone="hill" d={nearHill} />
        </Cast>
      </Paper>
      {twinkling.map((d) => (
        <span key={d} className="tanabata-twinkle">
          <Paper viewBox={box}>
            <Sheet tone="prick" edge={0} d={d} />
          </Paper>
        </span>
      ))}
      <Glow
        color="var(--tanabata-violet)"
        {...percent(...WEAVER)}
        size={200}
        strength={0.5}
      />
      <Glow
        color="var(--tanabata-rose)"
        {...percent(...WEAVER)}
        size={140}
        strength={0.45}
      />
      <Glow
        color="var(--tanabata-weaver)"
        {...percent(...WEAVER)}
        size={84}
        strength={0.85}
        pulse="breath"
      />
      <Glow
        color="var(--tanabata-herder)"
        {...percent(...HERDER)}
        size={116}
        strength={0.8}
        pulse="breath"
      />
      <Paper viewBox={box}>
        <Sheet tone="stray" edge={0} d={strays} />
        {lovers.map(({ tone, behind, front }) => (
          <Cast key={tone} step={2}>
            <Fold tone={tone} edge={0.4} {...behind} />
            <Fold tone={tone} edge={0.5} {...front} />
          </Cast>
        ))}
      </Paper>
    </MarginPiece>
  );
}
