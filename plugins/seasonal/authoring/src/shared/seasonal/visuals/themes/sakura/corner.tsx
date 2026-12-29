// The window's own corner under the sidebar: the far mountain in the haze, cherry
// groves at its foot, and the tea house with its light on the near hill.
import { Cast, hill, Paper, polygon, Sheet, SidebarCorner } from "../../kit";
import { crown, curved, mist } from "./cuts";
import { WeepingTwigs, Weeper } from "./flowers";
import { TeaHouse, TeaHouseLight } from "./house";

const [WIDTH, HEIGHT] = [430, 150];

const PEAK = curved(
  [
    [-30, 128],
    [40, 108],
    [88, 74],
    [118, 36],
  ],
  [
    [118, 36],
    [124, 38],
    [130, 35.6],
    [137, 38],
    [142, 36.4],
  ],
  [
    [142, 36.4],
    [174, 76],
    [226, 112],
    [300, 142],
  ],
);
const SNOW = curved(
  [
    [94, 67.6],
    [107, 52],
    [118, 36],
  ],
  [
    [118, 36],
    [124, 38],
    [130, 35.6],
    [137, 38],
    [142, 36.4],
  ],
  [
    [142, 36.4],
    [152, 51],
    [167, 68.4],
  ],
  [
    [160, 63],
    [155, 72],
  ],
  [
    [149, 60],
    [142, 76],
  ],
  [
    [136, 62],
    [128, 82],
  ],
  [
    [121, 63],
    [113, 75],
  ],
  [
    [107, 60],
    [101, 68],
  ],
);

const GROVES = [
  { x: 26, base: 126, width: 58, height: 34, seed: "c-1" },
  { x: 84, base: 124, width: 46, height: 27, seed: "c-2" },
  { x: 178, base: 126, width: 52, height: 30, seed: "c-3" },
  { x: 226, base: 128, width: 38, height: 22, seed: "c-4" },
  { x: 300, base: 136, width: 34, height: 19, seed: "c-5" },
].map((tree) => ({ seed: tree.seed, ...crown(tree) }));

const FAR = hill(
  [
    [-8, 118],
    [60, 121],
    [140, 122],
    [220, 126],
    [300, 134],
    [372, 151],
  ],
  HEIGHT,
);
const NEAR = hill(
  [
    [-8, 137],
    [40, 133],
    [92, 131],
    [150, 135],
    [220, 141],
    [306, 151],
  ],
  HEIGHT,
);
const CHERRY = {
  x: 62,
  base: 136,
  width: 58,
  height: 48,
  r: 2.4,
  hang: 0.9,
  seed: "corner",
} as const;
const HOUSE = { x: 118, base: 135, height: 25 } as const;
const STEPS = [
  [146, 142, 9],
  [158, 145, 11],
  [174, 148, 13],
] as const;

export const Corner = () => (
  <SidebarCorner className="sakura-corner" height={HEIGHT}>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={1}>
        <Sheet tone="peak" edge={0.5} d={PEAK} />
        <Sheet tone="peak-snow" edge={0.5} d={SNOW} />
      </Cast>
      <Cast step={2}>
        <Sheet
          tone="haze"
          edge={0.4}
          d={mist([
            [92, 262, 93, 7.4],
            [-8, 132, 100, 7.4],
            [204, 336, 100, 7.4],
          ])}
        />
      </Cast>
      <Cast step={1}>
        <Sheet tone="bank-far" d={FAR} />
        {GROVES.map(({ seed, trunk, puffs, light }) => (
          <g key={seed}>
            <Sheet tone="grove-wood" edge={0} d={trunk} />
            <Sheet tone="grove" edge={0.4} d={puffs} />
            <Sheet tone="grove-light" edge={0} d={light} />
          </g>
        ))}
      </Cast>
      <Cast step={2}>
        <Sheet tone="bank" d={NEAR} />
      </Cast>
      <Weeper {...CHERRY} />
      <TeaHouse {...HOUSE} step={2} />
      <Cast step={1}>
        {STEPS.map(([x, y, width]) => (
          <Sheet
            key={x}
            tone="stone"
            edge={0.3}
            d={polygon(
              [
                [x - width / 2, y + 1],
                [x - width / 2 + 1, y - 0.8],
                [x + width / 2 - 1, y - 0.8],
                [x + width / 2, y + 1],
              ],
              1,
            )}
          />
        ))}
      </Cast>
    </Paper>
    <WeepingTwigs {...CHERRY} together={4} swing={4} sway={3.6} />
    <TeaHouseLight {...HOUSE} />
  </SidebarCorner>
);
