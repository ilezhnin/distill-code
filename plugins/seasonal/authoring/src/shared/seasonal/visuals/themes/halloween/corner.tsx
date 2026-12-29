// The other end of the lane, in the window's own corner under the sidebar: a crooked
// house where somebody is still up.
import {
  arch,
  Cast,
  Firelight,
  Glow,
  grass,
  hill,
  Paper,
  type Point,
  polygon,
  Sheet,
  SidebarCorner,
  Smoke,
} from "../../kit";
import { cat, catTail, headstone, pickets } from "./shapes";
import { grow } from "./tree";

const HEIGHT = 150;
/** The tower reaches over the drawing. */
const ROOM = 174;

/** Around the middle of its foot, 64 wide and 96 high. Nothing on it is straight. */
const house = {
  chimney: "M-20 -38L-21.5 -60L-14 -61.5L-11 -40Z",
  wall:
    "M-20 3L-22.5 -36L-6 -48L18 -40L19 3Z" +
    "M11 -40L11.5 -62L27 -60L27.5 -33L18.5 -23L16 -30Z",
  door: arch({ x: 7, base: 3, width: 10, height: 20 }),
  /** In the tower. Its light is another one and burns still. */
  tower: arch({ x: 19.4, base: -44, width: 6, height: 9.5 }),
  roof:
    "M-30 -29.5C-17 -38 -10 -51 -5.5 -79C-4 -81 -2 -81 -0.5 -79C4 -58 13 -45 27 -35.5C9 -39.5 -11 -37 -30 -29.5Z" +
    "M5.5 -58C13 -64 17 -75 20.5 -96C23.5 -76 28 -65 34.5 -56.5C25 -61 15 -61.5 5.5 -58Z",
};

/** The panes of the lower window: two across and two down, with the bars between them.
 * Without light they are `less` px smaller on each side, so no dark line frames the lit
 * ones. */
const panes = (less = 0) =>
  [
    [-15.6, -25.4],
    [-11.4, -25.6],
    [-15.2, -20.4],
    [-11, -20.6],
  ]
    .map(([x, y]) =>
      polygon([
        [x + less, y + less],
        [x + 3.2 - less, y - 0.2 + less],
        [x + 3.4 - less, y + 4 - less],
        [x + 0.2 + less, y + 4.2 - less],
      ]),
    )
    .join("");

const crest: readonly Point[] = [
  [-4, 98],
  [40, 84],
  [98, 74],
  [150, 79],
  [230, 100],
  [330, 128],
  [434, 152],
];
const far = hill(crest, HEIGHT + 2);
const near = [
  hill(
    [
      [-4, 124],
      [60, 114],
      [140, 110],
      [230, 123],
      [330, 139],
      [434, 152],
    ],
    HEIGHT + 2,
  ),
  grass({ x: 268, base: 131, width: 18, height: 12, blades: 4, thick: 2.2 }),
  grass({ x: 70, base: 115, width: 17, height: 12, blades: 4, thick: 2.2 }),
].join("");
/** From the door to the lane. */
const path =
  "M101 74C103 83 119 86 123 95C126 102 118 108 114 114L132 114C136 106 137 99 132 92C127 84 112 82 110 74.5Z";
const { wood } = grow({
  line: [
    [33, 128],
    [31, 98],
    [37, 76],
    [30, 56],
    [35, 34],
  ],
  thick: 9,
  forks: [
    [
      0.42,
      {
        line: [
          [23, 74],
          [14, 64],
          [15, 46],
        ],
        thick: 4.8,
        forks: [
          [
            0.5,
            {
              line: [
                [6, 62],
                [2, 53],
              ],
              thick: 2.2,
            },
          ],
        ],
      },
    ],
    [
      0.52,
      {
        line: [
          [48, 60],
          [50, 46],
          [59, 36],
        ],
        thick: 4.4,
        forks: [
          [
            0.42,
            {
              line: [
                [57, 54],
                [65, 55],
              ],
              thick: 2.2,
            },
          ],
        ],
      },
    ],
    [
      0.74,
      {
        line: [
          [24, 45],
          [23, 32],
        ],
        thick: 2.6,
      },
    ],
  ],
});
const ground = (x: number) => 79 + (x - 150) * 0.262;
const fence = pickets(
  [
    [186, 15, -2.6],
    [195, 16.5, 0.8],
    [204, 15.5, -0.6],
    [213, 17, 1.8],
    [222, 16, -0.8],
    [231, 16.5, 0.4],
    [240, 14.5, 3.8],
    [251, 15.5, -1],
  ],
  ground,
  2.8,
);
const grave = headstone(162, ground(162) + 3, 14, 17, 1.6);

export const Corner = () => (
  <SidebarCorner height={ROOM}>
    {/* It rises behind the roof. */}
    <Smoke tone="haze" x={80.4} y={15} rise={28} drift={9} size={5.6} />
    <Paper viewBox={`0 0 430 ${HEIGHT}`}>
      <g transform="translate(98 75)">
        <Cast step={2}>
          <Sheet tone="land-roof" d={house.chimney} />
          <Sheet tone="land-wall" d={house.wall} />
          <Sheet tone="land-roof" edge={0} d={house.door} />
          <Sheet tone="pane" edge={0} d={house.tower} />
          <Sheet tone="unlit" edge={0} d={panes(0.4)} />
          <Sheet tone="land-roof" d={house.roof} />
        </Cast>
      </g>
      <Cast step={2}>
        <Sheet tone="land-roof" edge={0} d={grave.shade} />
        <Sheet tone="land-wall" d={grave.lit} />
        <g transform="translate(163.4 68)">
          <Sheet tone="land-roof" d={catTail + cat} />
        </g>
        <Sheet tone="land-tree" d={fence} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-far" d={far} />
        <Sheet tone="land-path" edge={0} d={path} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-tree" d={wood} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-near" d={near} />
      </Cast>
    </Paper>
    <Firelight room="crooked house">
      <Paper viewBox="80 48 12 14">
        <g transform="translate(98 75)">
          <Sheet tone="pane" edge={0} d={panes()} />
        </g>
      </Paper>
      <Glow
        color="var(--halloween-window)"
        x={22}
        y={36}
        size={120}
        strength={0.45}
      />
    </Firelight>
  </SidebarCorner>
);
