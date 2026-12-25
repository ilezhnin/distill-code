// The window's own corner under the sidebar: quiet land with the last lit house.
import {
  Cast,
  disc,
  Fold,
  fir,
  hill,
  Paper,
  type Point,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { House, HouseLife } from "./houses";
import { Bloom } from "./light";
import { petals } from "./shapes";

const [WIDTH, HEIGHT] = [430, 150];

const land = (crest: readonly Point[], ...firs: string[]) =>
  hill(crest, HEIGHT) + firs.join("");
const tree = (x: number, base: number, height: number) =>
  fir({ x, base, height, width: height * 0.58, tiers: height > 45 ? 4 : 3 });

const far = land(
  [
    [-8, 74],
    [40, 67],
    [110, 83],
    [190, 94],
    [270, 108],
    [340, 131],
    [388, 151],
  ],
  tree(62, 76, 37),
  tree(79, 81, 50),
  tree(96, 83, 32),
  tree(168, 94, 28),
  tree(182, 96, 39),
  tree(244, 106, 26),
);
const middle = land(
  [
    [-8, 93],
    [30, 91],
    [90, 105],
    [170, 113],
    [250, 122],
    [330, 138],
    [386, 151],
  ],
  tree(24, 98, 73),
  tree(48, 99, 46),
  tree(214, 121, 41),
  tree(288, 132, 28),
);
const near = land(
  [
    [-8, 123],
    [40, 118],
    [110, 129],
    [200, 136],
    [300, 144],
    [380, 151],
  ],
  tree(8, 126, 56),
);

const HOUSE = {
  x: 136,
  base: 115,
  gable: 20,
  side: 13,
  wall: 11.5,
  rise: 11,
  windows: [
    [-13.6, 3],
    [-6, 3],
  ],
} as const;

const BURSTS = [
  { at: [236, 47], r: 27, rim: "gold", heart: "berry" },
  { at: [310, 82], r: 17, rim: "teal", heart: "gold" },
] as const;
const MOON: Point = [262, 46];

export interface CornerProps {
  /** What the last nights of the season have above the wood. */
  readonly sky?: "bursts" | "moon";
}

export const Corner = ({ sky }: CornerProps) => (
  <SidebarCorner className="christmas-corner">
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      {sky === "moon" && (
        <g className="christmas-corner-moon">
          <Bloom
            color="var(--christmas-moonlight)"
            strength={0.42}
            r={46}
            at={[MOON]}
          />
          <Cast step={1}>
            <Sheet tone="moon" edge={0.4} d={disc(...MOON, 11)} />
          </Cast>
        </g>
      )}
      {sky === "bursts" &&
        BURSTS.map(({ at, r, rim, heart }) => (
          <Cast key={rim} step={1}>
            <Fold
              tone={rim}
              edge={0.3}
              {...petals(12, r * 0.58, r, r * 0.11, 0, at)}
            />
            <Fold
              tone={heart}
              edge={0}
              {...petals(12, r * 0.2, r * 0.52, r * 0.09, 0.5, at)}
            />
          </Cast>
        ))}
      <Cast step={2}>
        <Sheet tone="land-far" d={far} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-middle" d={middle} />
      </Cast>
      <House tone="land-house" {...HOUSE} />
      <Cast step={2}>
        <Sheet tone="land-near" d={near} />
      </Cast>
    </Paper>
    <HouseLife {...HOUSE} smoke={{ rise: 28, size: 7.6 }} />
  </SidebarCorner>
);
