// The answer in the lower right corner: a candle arch of nested paper sheets with a
// snowed-in village in it, and the tree in front. The stages light it up bit by bit.
import {
  arch,
  Cast,
  cut,
  disc,
  fir,
  flame,
  Glow,
  hill,
  Line,
  MarginPiece,
  Paper,
  Pivot,
  type Point,
  polygon,
  Sheet,
  star,
} from "../../kit";
import { Present, type PresentProps } from "./gifts";
import { Church, House } from "./houses";
import { Bloom } from "./light";
import { petals } from "./shapes";
import { CROWN, type Dress, Tree, TreeStar } from "./tree";

const [WIDTH, HEIGHT] = [344, 250];
const BOX = `0 0 ${WIDTH} ${HEIGHT}`;
const FLOOR = HEIGHT + 2;
/** Where the round part of all arches has its middle. */
const ARCH = { x: 148, y: FLOOR - 27 } as const;
/** From the front sheet to the sky. */
const RADII = [124, 109, 95.5, 82] as const;

const opening = (r: number) =>
  arch({ x: ARCH.x, base: FLOOR, width: r * 2, height: r + 27 });
const onArch = (r: number, turn: number): Point => {
  const angle = (turn * Math.PI) / 180;
  return [ARCH.x + Math.sin(angle) * r, ARCH.y - Math.cos(angle) * r];
};
const RINGS = [0, 1, 2].map((order) =>
  cut(opening(RADII[order]), opening(RADII[order + 1])),
);

const spark = (x: number, y: number, r: number, turn = 0) => {
  const { lit, shade } = star({ x, y, r, points: 4, inner: 0.38, turn });
  return lit + shade;
};
/** Stars and dots punched into the front sheet, in turn. */
const PUNCHED = Array.from({ length: 21 }, (_, index) => {
  const turn = (index - 10) * 9;
  const [x, y] = onArch(116.5, turn);
  return index % 2 ? disc(x, y, 1.35) : spark(x, y, 3.9, turn);
}).join("");

const FAR =
  hill(
    [
      [62, 204],
      [84, 196],
      [106, 199],
      [128, 191],
      [156, 196],
      [186, 189],
      [214, 196],
      [236, 200],
    ],
    FLOOR,
  ) +
  fir({ x: 172, base: 198, height: 34, width: 18 }) +
  fir({ x: 184, base: 196, height: 43, width: 21 }) +
  fir({ x: 197, base: 199, height: 30, width: 16 }) +
  fir({ x: 78, base: 205, height: 30, width: 16 }) +
  fir({ x: 88, base: 203, height: 22, width: 13 });
const GROUND_FAR = hill(
  [
    [60, 214],
    [88, 209],
    [118, 214],
    [150, 211],
    [186, 215],
    [236, 210],
  ],
  FLOOR,
);
const GROUND_NEAR = hill(
  [
    [44, 224],
    [70, 219],
    [102, 226],
    [138, 229],
    [180, 225],
    [226, 231],
    [252, 226],
  ],
  FLOOR,
);
const DRIFT = hill(
  [
    [2, 250],
    [22, 241],
    [54, 237],
    [92, 240],
    [140, 243],
    [194, 238],
    [246, 234],
    [292, 238],
    [326, 245],
    [342, 250],
  ],
  FLOOR,
);
const WOOD = {
  behind:
    fir({ x: 60, base: 239, height: 62, width: 36, tiers: 4 }) +
    fir({ x: 78, base: 240, height: 34, width: 21 }),
  before:
    fir({ x: 26, base: 246, height: 46, width: 27, tiers: 4 }) +
    fir({ x: 9, base: 249, height: 27, width: 17 }),
};

/** Where the candles stand, from the middle outwards. The tree hides the seventh. */
const CANDLES = [0, -21, 21, -42, 42, -63].map((turn) => onArch(124, turn));

/** What one sees above the roofs. */
const HEAVEN = {
  stars:
    spark(112, 160, 2.6) +
    spark(152, 156, 3) +
    spark(163, 172, 2.2) +
    spark(212, 178, 2.4) +
    disc(98, 176, 1) +
    disc(136, 151, 0.9) +
    disc(204, 166, 1),
  bursts: (
    [
      [104, 173, 13],
      [157, 163, 16],
      [206, 176, 11],
    ] as const
  )
    .flatMap(([x, y, r]) => [
      petals(12, r * 0.55, r, r * 0.14, 0, [x, y]),
      petals(12, r * 0.16, r * 0.45, r * 0.11, 0.5, [x, y]),
    ])
    .map(({ lit, shade }) => lit + shade)
    .join(""),
};
const MOON: Point = [158, 170];

const PRESENTS: readonly PresentProps[] = [
  { x: 229, base: 248, width: 15, height: 17, tone: "berry", ribbon: "gold" },
  { x: 211, base: 246.5, width: 17, height: 11, tone: "ice", ribbon: "berry" },
  { x: 245, base: 249, width: 14, height: 9, tone: "gold", ribbon: "berry" },
];

export interface VillageProps {
  /** How many candles burn, from the middle of the arch outwards, and how many px of
   * their wax are left. */
  readonly candles: { readonly lit: number; readonly wax: number };
  readonly sky: "stars" | "bursts" | "moon";
  readonly tree: Dress;
  /** The star on the tree, and whether it shines. */
  readonly crown?: "plain" | "lit";
  readonly presents?: number;
}

function Candle({ at: [x, y], wax }: { at: Point; wax: number }) {
  const top = y - 3.4 - wax;
  return (
    <>
      <Cast step={1}>
        <Sheet
          tone="candle"
          d={polygon([
            [x - 2.5, y - 1],
            [x - 2.5, top],
            [x + 2.5, top],
            [x + 2.5, y - 1],
          ])}
        />
        <Line tone="wick" width={0.8} d={`M${x} ${top}L${x} ${top - 2}`} />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="gold"
          d={polygon([
            [x - 5, y - 4.6],
            [x + 5, y - 4.6],
            [x + 3, y + 0.8],
            [x - 3, y + 0.8],
          ])}
        />
      </Cast>
    </>
  );
}

/** Lower right. The arch stands on the snow as one whole shape, and the tree breaks
 * its outline. */
export function Village({
  candles: { lit, wax },
  sky,
  tree,
  crown,
  presents = 0,
}: VillageProps) {
  const flames = CANDLES.slice(0, lit).map(([x, y]): Point => [x, y - 4 - wax]);
  const lamps = tree.lit || crown === "lit";
  return (
    <MarginPiece
      side="right"
      anchor="bottom-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.28}
    >
      {lamps && (
        <Glow
          color="var(--christmas-wine)"
          x={(CROWN[0] / WIDTH) * 100}
          y={(CROWN[1] / HEIGHT) * 100}
          size={300}
          strength={0.5}
        />
      )}
      <Paper grain viewBox={BOX}>
        <Sheet tone="sky" edge={0} lamp={[150, 206, 118]} d={opening(86)} />
        <Sheet tone="dusk" edge={0} lamp={[152, 204, 78]} d={opening(86)} />
        {sky === "moon" ? (
          <>
            <Bloom
              color="var(--tone-moon-shade)"
              strength={0.5}
              r={38}
              at={[MOON]}
            />
            <Sheet tone="window" edge={0} d={HEAVEN.stars} />
            <Cast step={1}>
              <Sheet tone="moon" edge={0.4} d={disc(...MOON, 10.5)} />
            </Cast>
          </>
        ) : (
          <Sheet tone="window" edge={0} d={HEAVEN[sky]} />
        )}
        <Cast step={1}>
          <Sheet tone="far" d={FAR} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="ground-far" d={GROUND_FAR} />
        </Cast>
        <Church x={124} base={217} />
        <House
          tone="wall-ochre"
          x={105}
          base={223}
          gable={24}
          side={13}
          wall={14.5}
          rise={13.5}
          windows={[
            [-17, 4.6],
            [-7, 4.6],
          ]}
        />
        <House
          tone="wall-red"
          x={176}
          base={226}
          gable={27}
          side={20}
          wall={15.5}
          rise={15}
          windows={[
            [-19, 5],
            [-8, 5],
            [-13.5, 16],
          ]}
          smoke
        />
        <Cast step={3} glow={[0, 1]}>
          <Sheet tone="ring3" d={RINGS[2]} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="ground-near" d={GROUND_NEAR} />
        </Cast>
        <Cast step={3} glow={[0, 1]}>
          <Sheet tone="ring2" d={RINGS[1]} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="fir-far" d={WOOD.behind} />
        </Cast>
        <Cast step={3} glow={lit > 0 ? [0, -1] : undefined}>
          <Sheet tone="ring1" d={RINGS[0]} />
        </Cast>
        <g transform="translate(0.5 0.7)">
          <Sheet tone="punch" edge={0} d={PUNCHED} />
        </g>
        <Sheet tone="window" edge={0} d={PUNCHED} />
        {CANDLES.map((place) => (
          <Candle key={place[0]} at={place} wax={wax} />
        ))}
        <Tree {...tree} />
        <Cast step={2}>
          <Sheet tone="fir" d={WOOD.before} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="snow" d={DRIFT} />
        </Cast>
        {tree.lit && (
          <Bloom
            color="var(--christmas-pane)"
            strength={0.42}
            r={[74, 9]}
            at={[[262, 244]]}
          />
        )}
        {PRESENTS.slice(0, presents).map((present) => (
          <Present key={present.x} {...present} />
        ))}
        {crown === "plain" && <TreeStar />}
      </Paper>
      {lit > 0 && (
        <>
          <Pivot x={0} y={0} className="christmas-flicker">
            <Paper viewBox={BOX}>
              <Bloom
                color="var(--christmas-flame)"
                strength={0.8}
                r={24}
                at={flames.map(([x, y]): Point => [x, y - 4])}
              />
            </Paper>
          </Pivot>
          <Paper viewBox={BOX}>
            <Sheet
              tone="flame"
              edge={0}
              d={flames
                .map(([x, base]) => flame({ x, base, height: 11 }))
                .join("")}
            />
            <Sheet
              tone="pinhole"
              edge={0}
              d={flames
                .map(([x, base]) => flame({ x, base: base - 0.6, height: 5.8 }))
                .join("")}
            />
          </Paper>
        </>
      )}
      {crown === "lit" && (
        <>
          <Glow
            color="var(--christmas-core)"
            x={(CROWN[0] / WIDTH) * 100}
            y={(CROWN[1] / HEIGHT) * 100}
            size={104}
            strength={0.75}
            // Three bursts are all that may move there at midnight.
            pulse={sky === "bursts" ? undefined : "breath"}
          />
          <Paper viewBox={BOX}>
            <TreeStar />
          </Paper>
        </>
      )}
    </MarginPiece>
  );
}
