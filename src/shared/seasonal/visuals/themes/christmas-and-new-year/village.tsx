// The answer in the lower right corner: a small snowed-in village and the big tree beside
// it, free in the snow. It is calm on purpose. The stages dress the tree bit by bit.
import {
  Cast,
  disc,
  fir,
  Glow,
  hill,
  MarginPiece,
  Paper,
  type Point,
  Sheet,
} from "../../kit";
import { Present, type PresentProps } from "./gifts";
import { Church, ChurchLight, House, HouseLife } from "./houses";
import { Bloom } from "./light";
import { CROWN, type Dress, Tree, TreeStar } from "./tree";

const [WIDTH, HEIGHT] = [344, 250];
const BOX = `0 0 ${WIDTH} ${HEIGHT}`;
const FLOOR = HEIGHT + 2;
/** The snow rises to the houses and runs out to both sides behind the drift. */
const GROUND_FAR = hill(
  [
    [28, 246],
    [56, 226],
    [88, 211],
    [118, 213],
    [150, 211],
    [186, 214],
    [216, 220],
    [244, 232],
    [270, 244],
  ],
  FLOOR,
);
const GROUND_NEAR = hill(
  [
    [12, 250],
    [36, 238],
    [66, 226],
    [102, 226],
    [138, 229],
    [180, 225],
    [226, 229],
    [262, 236],
    [296, 246],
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

const CHURCH = { x: 124, base: 217 } as const;
const OCHRE = {
  x: 105,
  base: 223,
  gable: 24,
  side: 13,
  wall: 14.5,
  rise: 13.5,
  windows: [
    [-17, 4.6],
    [-7, 4.6],
  ],
} as const;
const RED = {
  x: 176,
  base: 226,
  gable: 27,
  side: 20,
  wall: 15.5,
  rise: 15,
  windows: [
    [-19, 5],
    [-8, 5],
    [-13.5, 16],
  ],
} as const;

const MOON: Point = [158, 130];

const PRESENTS: readonly PresentProps[] = [
  { x: 229, base: 248, width: 15, height: 17, tone: "berry", ribbon: "gold" },
  { x: 211, base: 246.5, width: 17, height: 11, tone: "ice", ribbon: "berry" },
  { x: 245, base: 249, width: 14, height: 9, tone: "gold", ribbon: "berry" },
];

export interface VillageProps {
  /** What is above it: the moon of the last days, or the fireworks, beside which nothing
   * else pulses. */
  readonly sky?: "bursts" | "moon";
  readonly tree: Dress;
  /** The star on the tree, and whether it shines. */
  readonly crown?: "plain" | "lit";
  readonly presents?: number;
}

/** Lower right. Nothing is behind the roofs but the panel. */
export function Village({ sky, tree, crown, presents = 0 }: VillageProps) {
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
        {sky === "moon" && (
          <>
            <Bloom
              color="var(--christmas-moonlight)"
              strength={0.42}
              r={46}
              at={[MOON]}
            />
            <Cast step={1}>
              <Sheet tone="moon" edge={0.4} d={disc(...MOON, 10.5)} />
            </Cast>
          </>
        )}
        <Cast step={2}>
          <Sheet tone="drift" d={GROUND_FAR} />
        </Cast>
        <Church {...CHURCH} />
        <House tone="wall-ochre" {...OCHRE} />
        <House tone="wall-red" {...RED} />
      </Paper>
      <ChurchLight {...CHURCH} />
      <HouseLife {...OCHRE} smoke={{ rise: 30, size: 8.4 }} />
      <HouseLife {...RED} smoke={{ rise: 37, size: 11 }} />
      {/* The tree lies before the smoke, so a gust carries it behind the boughs. */}
      <Paper grain viewBox={BOX}>
        <Cast step={2}>
          <Sheet tone="ground-near" d={GROUND_NEAR} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="fir-far" d={WOOD.behind} />
        </Cast>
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
