// The lamp of the picture: a low moon behind a weeping cherry, by day a coral sun.
// Its strands hang into the light, and a glass wind chime hangs with them.
import type { ComponentProps } from "react";
import {
  Cast,
  disc,
  Fold,
  Hanging,
  join,
  Lamp,
  Line,
  leaf,
  MarginPiece,
  Paper,
  type Point,
  polygon,
  Sheet,
  seededRandom,
  trace,
} from "../../kit";
import { Chime } from "./chime";
import { bud, type Limb, mist, moved, wood } from "./cuts";
import { Bloom, Bunch } from "./flowers";

const HUES = [
  "var(--sakura-cream)",
  "var(--sakura-apricot)",
  "var(--sakura-rose)",
  "var(--sakura-violet)",
  "var(--sakura-dusk)",
] as const;

const LIMBS: readonly Limb[] = [
  {
    thick: 19,
    thin: 1.4,
    knots: [0.17, 0.55],
    line: [
      [-18, 126],
      [2, 102],
      [20, 88],
      [42, 78],
      [56, 80],
      [78, 91],
      [98, 96],
      [122, 94],
      [146, 92],
      [166, 84],
      [186, 74],
      [204, 70],
      [230, 73],
      [256, 78],
      [280, 92],
      [298, 112],
      [308, 138],
    ],
  },
  {
    thick: 7.5,
    thin: 1.1,
    line: [
      [40, 80],
      [50, 62],
      [58, 45],
      [76, 32],
      [98, 26],
      [122, 27],
      [140, 36],
      [150, 50],
    ],
  },
  // This year's shoot has not learned to hang yet.
  {
    thick: 5.4,
    thin: 1,
    line: [
      [188, 75],
      [201, 60],
      [208, 47],
      [224, 34],
      [236, 28],
      [262, 21],
    ],
  },
  // A stub, long ago cut back.
  {
    thick: 6,
    thin: 3.6,
    line: [
      [104, 94],
      [108, 86],
      [109, 80],
    ],
  },
];

/** `[x, y, turn, r, open, buds, tone]`, the later in front. */
type Grown = readonly [
  x: number,
  y: number,
  turn: number,
  r: number,
  open: number,
  buds: number,
  tone: 0 | 1 | 2 | 3,
];
const TONES = ["bloom-far", "bloom-mid", "bloom", "bloom-before"] as const;
const BEHIND: readonly Grown[] = [
  [22, 82, 10, 8, 4, 1, 0],
  [52, 60, -50, 7.5, 3, 1, 0],
  [76, 80, 10, 8, 4, 1, 0],
  [104, 24, 0, 7, 4, 1, 0],
  [142, 86, 20, 8.5, 4, 1, 0],
  [212, 44, -40, 6.5, 3, 1, 0],
  [246, 72, 20, 8, 3, 1, 0],
  [292, 100, 60, 7, 3, 1, 0],
];
const BEFORE: readonly Grown[] = [
  [70, 34, 170, 8.5, 3, 2, 1],
  [98, 28, 190, 10, 4, 1, 2],
  [146, 44, 180, 8, 3, 3, 2],
  [20, 92, 180, 9.5, 4, 1, 1],
  [42, 82, 200, 12, 4, 1, 2],
  [228, 34, 150, 8.5, 3, 1, 2],
  [262, 21, 60, 5.5, 1, 3, 2],
  [276, 88, 190, 10.5, 4, 1, 2],
  [306, 133, 110, 5.6, 2, 1, 1],
  [118, 96, 200, 11, 4, 1, 3],
  [160, 88, 170, 10, 3, 2, 3],
];
/** Young leaves come with the flowers, `[x, y, turn, length]`. */
type Leaf = readonly [x: number, y: number, turn: number, length: number];
const LEAVES: readonly Leaf[] = [
  [66, 36, -20, 12],
  [150, 46, 60, 10],
  [84, 94, 200, 11],
  [204, 56, -40, 11],
  [244, 26, 130, 10],
  [178, 82, 40, 12],
  [298, 112, 70, 10],
  [18, 90, -20, 13],
];
const leafed = (leaves: readonly Leaf[]) =>
  join(
    ...leaves.map(([x, y, turn, length]) =>
      leaf({
        x,
        y,
        turn: (turn + 360) % 360,
        length,
        width: length * 0.42,
        belly: 0.42,
      }),
    ),
  );

const grown = ([x, y, turn, r, open, buds, tone]: Grown) => (
  <Bunch
    key={`${x}/${y}`}
    x={x}
    y={y}
    turn={turn}
    r={r}
    open={open}
    buds={buds}
    tone={TONES[tone]}
    seed={`${x}/${y}`}
  />
);

interface StrandProps {
  readonly length: number;
  readonly seed: string;
  readonly r?: number;
  readonly tone?: string;
}

/** One hanging twig of a weeping cherry. The flowers open from its foot, and its
 * end is still in bud. */
function Strand({ length, seed, r = 7, tone = "bloom" }: StrandProps) {
  const random = seededRandom(seed);
  const lean = (random() - 0.5) * 4;
  const line: Point[] = [
    [0, -3],
    [1.8 + lean * 0.3, length * 0.3],
    [-1.6 + lean * 0.6, length * 0.64],
    [1.6 + lean, length],
  ];
  const twig = wood({ line, thick: 1.9, thin: 0.7 });
  const places = trace(line, 3);
  const flowers = [];
  for (let far = 9 + random() * 7, index = 0; far < length - 6; index += 1) {
    const share = far / length;
    const { x, y } = places[Math.round(share * (places.length - 1))];
    const size = r * (1.12 - 0.5 * share) * (0.84 + random() * 0.32);
    flowers.push(
      <Bunch
        key={index}
        x={x}
        y={y}
        turn={180 + (index % 2 ? 1 : -1) * (24 + random() * 26)}
        r={size}
        open={share > 0.8 ? 1 : random() > 0.45 ? 3 : 2}
        buds={share > 0.55 ? 2 : 1}
        spread={110}
        seed={`${seed}${index}`}
        tone={random() > 0.68 ? "bloom-mid" : tone}
      />,
    );
    far += size * (1.5 + random() * 1.5);
  }
  // Three last buds, one below the other.
  const last = [0.86, 0.94, 1].map((share, index) => {
    const { x, y } = places[Math.round(share * (places.length - 1))];
    return bud({
      x: x + (index - 1) * 1.6 * (index % 2 ? 1 : -1),
      y,
      turn: [152, 214, 176][index],
      length: r * (0.66 - index * 0.07),
    });
  });
  return (
    <Paper viewBox={`-28 -4 56 ${length + 26}`} grain>
      <Cast step={2}>
        <Sheet tone="bark" edge={0.3} d={twig.d} />
        <Fold
          tone="bud"
          edge={0.3}
          {...join(...last.map(({ petals }) => petals))}
        />
        <Sheet tone="cup" edge={0} d={last.map(({ cup }) => cup).join("")} />
      </Cast>
      {flowers}
    </Paper>
  );
}

/** The plains of the moon. The sun of the light scheme has none. */
const MARE =
  polygon(
    [
      [112, 150],
      [122, 138],
      [138, 140],
      [147, 150],
      [162, 148],
      [170, 159],
      [163, 171],
      [149, 169],
      [140, 177],
      [126, 171],
      [115, 163],
    ],
    9,
  ) +
  polygon(
    [
      [176, 178],
      [187, 172],
      [199, 177],
      [196, 187],
      [182, 190],
    ],
    6,
  );

interface Picture {
  readonly width: number;
  readonly height: number;
  readonly least: number;
  readonly moon: { readonly x: number; readonly y: number; readonly r: number };
  /** How far its light goes. */
  readonly reach: number;
  readonly mist: Parameters<typeof mist>[0];
  readonly limbs: readonly Limb[];
  readonly behind: readonly Grown[];
  readonly before: readonly Grown[];
  readonly leaves: readonly Leaf[];
  /** The two that look at us, the second one before the light. */
  readonly blooms: readonly ComponentProps<typeof Bloom>[];
  readonly strands: readonly (StrandProps & {
    readonly x: number;
    readonly y: number;
    readonly swing: number;
  })[];
  readonly chime: {
    readonly x: number;
    readonly y: number;
    readonly thread: number;
    readonly size: number;
  };
}

const LARGE: Picture = {
  width: 350,
  height: 330,
  least: 0.43,
  moon: { x: 170, y: 143, r: 75 },
  reach: 430,
  mist: [
    [150, 322, 196, 7.4],
    [46, 222, 203, 7.4],
    [98, 256, 210, 7.4],
  ],
  limbs: LIMBS,
  behind: BEHIND,
  before: BEFORE,
  leaves: LEAVES,
  blooms: [
    { x: 64, y: 97, r: 17, turn: 12, away: 20, flat: 0.92 },
    {
      x: 148,
      y: 107,
      r: 16.5,
      turn: 40,
      away: 200,
      flat: 0.94,
      tone: "bloom-before",
    },
  ],
  strands: [
    { x: 27, y: 84, length: 116, r: 8, swing: 2.2, seed: "one" },
    { x: 90, y: 95, length: 74, r: 7, swing: 2.8, seed: "two" },
    { x: 275, y: 88, length: 128, r: 8, swing: 2.4, seed: "three" },
    { x: 308, y: 139, length: 74, r: 7, swing: 3, seed: "four" },
  ],
  chime: { x: 229, y: 73, thread: 31, size: 44 },
};

/** The same picture with fewer flowers, which are larger in it. */
const SMALL: Picture = {
  width: 128,
  height: 148,
  least: 0.62,
  moon: { x: 62, y: 72, r: 36 },
  reach: 230,
  mist: [
    [64, 126, 97, 4.8],
    [16, 88, 101.4, 4.8],
    [38, 106, 105.8, 4.8],
  ],
  limbs: [
    {
      thick: 10,
      thin: 1.1,
      knots: [0.2],
      line: [
        [-10, 62],
        [4, 47],
        [22, 40],
        [42, 44],
        [62, 46],
        [82, 40],
        [100, 40],
        [114, 49],
        [120, 64],
      ],
    },
    {
      thick: 4.4,
      thin: 0.9,
      line: [
        [20, 41],
        [28, 27],
        [40, 17],
        [56, 13],
        [68, 17],
      ],
    },
    {
      thick: 3.6,
      thin: 0.9,
      line: [
        [82, 41],
        [90, 30],
        [98, 22],
        [111, 17],
      ],
    },
  ],
  behind: [
    [12, 46, 10, 6.5, 3, 1, 0],
    [36, 20, -20, 5.6, 3, 1, 0],
    [74, 40, 10, 6.4, 3, 1, 0],
    [104, 40, 40, 6, 3, 1, 0],
  ],
  before: [
    [8, 52, 190, 7.6, 3, 1, 1],
    [58, 14, 160, 6.4, 3, 1, 2],
    [111, 17, 70, 4.8, 1, 2, 2],
    [98, 42, 185, 7.4, 3, 1, 2],
    [119, 62, 130, 4.6, 2, 1, 1],
    [44, 46, 190, 6.8, 2, 1, 1],
  ],
  leaves: [
    [26, 30, -20, 8],
    [88, 33, 40, 7],
    [112, 47, 60, 7],
    [67, 17, 60, 6.6],
    [72, 44, 160, 7],
  ],
  blooms: [
    { x: 26, y: 50, r: 11.5, turn: 12, away: 20, flat: 0.92 },
    {
      x: 58,
      y: 55,
      r: 11,
      turn: 40,
      away: 200,
      flat: 0.94,
      tone: "bloom-before",
    },
  ],
  strands: [
    { x: 12, y: 50, length: 74, r: 6, swing: 2.6, seed: "near" },
    { x: 118, y: 62, length: 66, r: 5.6, swing: 3, seed: "end" },
  ],
  chime: { x: 86, y: 40, thread: 18, size: 24 },
};

const drawn = ({ width, height, moon, ...picture }: Picture) => {
  const grow = moon.r / LARGE.moon.r;
  const wooden = picture.limbs.map(wood);
  return {
    ...picture,
    width,
    height,
    moon,
    sheet: `0 0 ${width} ${height}`,
    mare: moved(MARE, (x, y) => [
      moon.x + (x - LARGE.moon.x) * grow,
      moon.y + (y - LARGE.moon.y) * grow,
    ]),
    bars: mist(picture.mist),
    bark: wooden.map(({ d }) => d),
    under: wooden.map(({ under }) => under).join(""),
    marks: wooden.map(({ marks }) => marks).join(""),
    green: leafed(picture.leaves),
  };
};

function Bough({
  className,
  picture,
  edge,
}: {
  className: string;
  picture: ReturnType<typeof drawn>;
  edge?: boolean;
}) {
  const { width, height, least, moon, sheet, chime } = picture;
  return (
    <span className={className}>
      <MarginPiece
        side="left"
        anchor="top-corner"
        width={width}
        height={height}
        least={least}
      >
        <Lamp
          hues={HUES}
          x={moon.x}
          y={moon.y}
          reach={picture.reach}
          edge={edge}
        />
        <Paper grain viewBox={sheet}>
          <Cast step={1}>
            <Sheet
              tone="moon"
              d={disc(moon.x, moon.y, moon.r)}
              lamp={[
                moon.x - moon.r * 0.29,
                moon.y - moon.r * 0.35,
                moon.r * 1.5,
              ]}
            />
            <Sheet tone="mare" edge={0} d={picture.mare} />
          </Cast>
          <Cast step={2}>
            <Sheet tone="mist" d={picture.bars} />
          </Cast>
          <Cast step={3}>{picture.behind.map(grown)}</Cast>
        </Paper>
        {picture.strands.map(({ x, y, swing, ...strand }) => (
          <Hanging key={strand.seed} x={x} y={y} thread={0} swing={swing}>
            <Strand {...strand} />
          </Hanging>
        ))}
        <Hanging x={chime.x} y={chime.y} thread={chime.thread} swing={1.8}>
          <Chime size={chime.size} />
        </Hanging>
        <Paper grain viewBox={sheet}>
          <Cast step={3} glow={[0, 1]}>
            {picture.bark.map((d) => (
              <Sheet key={d} tone="bark" d={d} />
            ))}
            <Sheet tone="bark-under" edge={0} d={picture.under} />
            <Line tone="bark-mark" width={0.8} d={picture.marks} />
          </Cast>
          <Cast step={2}>
            <Fold tone="sprout" edge={0.3} {...picture.green} />
          </Cast>
          {picture.before.map(grown)}
          {picture.blooms.map((bloom) => (
            <Bloom key={bloom.r} {...bloom} />
          ))}
        </Paper>
      </MarginPiece>
    </span>
  );
}

const large = drawn(LARGE);
const small = drawn(SMALL);

/** Upper left. */
export const BoughAndMoon = () => (
  <Bough className="sakura-bough" picture={large} edge />
);

/** The same place on Home beside a long sidebar, where a strip of 100 px is left.
 * theme.css takes it away as soon as there is room for the large one. */
export const SmallBough = () => (
  <Bough className="sakura-bough sakura-small" picture={small} />
);

/** For the narrow strip of a small window, where the bough has no room: the chime
 * alone, on a thread. theme.css takes it away as soon as there is some. */
export function LoneChime() {
  return (
    <span className="sakura-lone">
      <MarginPiece side="left" anchor="top" width={52} height={150} least={0.7}>
        <Lamp hues={HUES} x={26} y={58} reach={180} />
        <Paper viewBox="0 0 52 150">
          <Cast step={1}>
            <Sheet tone="moon" d={disc(23, 57, 21)} />
          </Cast>
        </Paper>
        <Hanging x={28} thread={42} swing={2.4}>
          <Chime size={34} />
        </Hanging>
      </MarginPiece>
    </span>
  );
}
