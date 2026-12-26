// The window's own corner under the sidebar: the roofs of the town, and the last
// lights in it.
import {
  bough,
  Cast,
  cloud,
  disc,
  Firelight,
  Fold,
  hill,
  Line,
  Paper,
  type Point,
  polygon,
  rope,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { box, roof, roundLantern } from "./shapes";

const [WIDTH, HEIGHT] = [430, 150];
/** Every house reaches down into the hill it stands on. */
const DEEP = 60;

/** A house as one sheet, its eaves at `y`. */
const home = (x: number, y: number, width: number, height = width * 0.24) =>
  roof({ x, y, width, height }) +
  box(x - width * 0.33, y - 1, width * 0.66, DEEP);

/** A long hall under a straight ridge that has a gourd in its middle and a fin on
 * both ends. */
const hall = (x: number, y: number, width: number) => {
  const [half, ridge] = [width / 2, y - 13];
  const fin = (side: 1 | -1) =>
    polygon([
      [x + side * (half - 11), ridge + 1],
      [x + side * (half - 5.4), ridge - 4.6],
      [x + side * (half - 6.4), ridge + 3],
    ]);
  return (
    polygon([
      [x - half, y - 2],
      [x - half + 9, ridge],
      [x + half - 9, ridge],
      [x + half, y - 2],
      [x + half - 4, y + 2],
      [x - half + 4, y + 2],
    ]) +
    fin(-1) +
    fin(1) +
    disc(x, ridge - 1.6, 2.7) +
    disc(x, ridge - 5.6, 1.7) +
    box(x - half + 8, y, width - 16, DEEP)
  );
};

/** A round tower: two roofs like straw hats, and a ball on the upper one. */
const tower = (x: number, y: number, width: number) => {
  const hat = (level: number, wide: number, high: number) =>
    `M${x - wide} ${level}C${x - wide * 0.4} ${level - high * 0.3} ${x - wide * 0.16} ${level - high * 0.7} ${x} ${level - high}C${x + wide * 0.16} ${level - high * 0.7} ${x + wide * 0.4} ${level - high * 0.3} ${x + wide} ${level}Q${x} ${level + 5} ${x - wide} ${level}Z`;
  return (
    hat(y, width / 2, 17) +
    hat(y - 13, width * 0.36, 19) +
    disc(x, y - 33, 2) +
    box(x - width * 0.24, y - 14, width * 0.48, 14) +
    box(x - width * 0.34, y, width * 0.68, DEEP)
  );
};

const far =
  hill(
    [
      [-8, 96],
      [70, 92],
      [160, 108],
      [250, 121],
      [330, 137],
      [392, 152],
    ],
    HEIGHT,
  ) +
  home(84, 76, 54) +
  roof({ x: 84, y: 61, width: 36, height: 13 }) +
  box(74, 60, 20, 14) +
  tower(159, 98, 34) +
  home(200, 112, 40) +
  home(262, 124, 34);
const middle =
  hill(
    [
      [-8, 114],
      [60, 113],
      [140, 124],
      [230, 134],
      [320, 145],
      [384, 152],
    ],
    HEIGHT,
  ) +
  home(40, 100, 58) +
  hall(142, 121, 76) +
  home(222, 133, 40);
const near =
  hill(
    [
      [-8, 135],
      [80, 134],
      [180, 142],
      [280, 148],
      [350, 152],
    ],
    HEIGHT,
  ) +
  home(74, 131, 56, 13) +
  // A garden wall runs out of the window, and an old pine leans over it.
  box(-8, 128, 42, 22) +
  polygon([
    [-8, 124.4],
    [33, 124.4],
    [37.6, 122],
    [35.4, 128.6],
    [-8, 128.6],
  ]) +
  bough({
    line: [
      [8, 130],
      [14, 121],
      [9, 112],
      [12, 102],
    ],
    thick: 4,
    thin: 1.8,
  }).d +
  bough({
    line: [
      [13, 123],
      [19, 121.4],
      [25, 117],
    ],
    thick: 2.4,
    thin: 1.2,
  }).d +
  [
    [25, 118.6, 23, 8.4],
    [1, 113.4, 21, 8],
    [13, 104.4, 20, 9],
  ]
    .map(([x, y, width, height]) =>
      cloud({ x, y, width, height, bumps: 5, flat: true, seed: `pine-${x}` }),
    )
    .join("");
const panes = (at: readonly Point[]) =>
  at.map(([x, y]) => box(x, y, 4.4, 6)).join("");
/** Windows whose light rests: one pane to a house, high up or far away. */
const lights = panes([
  [80, 79],
  [156.8, 101],
  [196, 115],
  [220, 136],
]);
/** The houses with a fire in them, each with a time of its own. */
const homes = [
  [
    [34, 105],
    [46, 105],
  ],
  [
    [124, 124],
    [140, 124],
    [156, 124],
  ],
  [
    [64, 136],
    [78, 136],
  ],
] as const satisfies readonly (readonly Point[])[];

/** Three lanterns on a cord from eave to eave. */
const cord = rope([67, 95], [106, 117], 5);
const strung = [0.24, 0.5, 0.76].map((share) => cord.at(share));
const { skin } = roundLantern({ width: 6, height: 5, neck: 2.6, gores: 3 });

const Strung = ({ tone }: { tone: string }) =>
  strung.map(({ x, y }) => (
    <g key={x} transform={`translate(${x} ${y + 3})`}>
      <Fold tone={tone} edge={0.3} {...skin} />
    </g>
  ));

export const Town = () => (
  <SidebarCorner className="lunar-town">
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={2}>
        <Sheet tone="town-far" d={far} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="town-middle" d={middle} />
      </Cast>
      <Sheet tone="halo" edge={0} lamp={[85, 108, 25]} d={disc(85, 108, 25)} />
      <Cast step={2}>
        <Sheet tone="town-near" d={near} />
      </Cast>
      <Sheet tone="pane" edge={0} d={lights} />
      <Sheet tone="unlit" edge={0} d={homes.map(panes).join("")} />
      <Cast step={1}>
        <Line tone="thread" width={0.7} d={cord.d} />
        <Strung tone="unlit" />
      </Cast>
    </Paper>
    <Firelight room="cord">
      <Paper viewBox="66 96 42 24">
        <Strung tone="fruit" />
      </Paper>
    </Firelight>
    {homes.map((home) => {
      const [[x, y]] = home;
      return (
        <Firelight key={x} room={`home ${x}`}>
          <Paper viewBox={`${x - 1} ${y - 1} 40 8`}>
            <Sheet tone="pane" edge={0} d={panes(home)} />
          </Paper>
        </Firelight>
      );
    })}
  </SidebarCorner>
);
