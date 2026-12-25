// The window's own corner under the sidebar: quiet fields and a pond somebody skated on.
import {
  Cast,
  curve,
  disc,
  Line,
  Paper,
  type Point,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { flat, type Spruce, spruce, tornHill } from "./shapes";

const [WIDTH, HEIGHT] = [430, 150];

const land = (seed: string, ...crest: readonly Point[]) =>
  tornHill(crest, HEIGHT + 1, { seed, rough: 1.1, lip: 1.4 });
const tree = (x: number, base: number, height: number) =>
  spruce({ x, base, height });

const far = {
  ground: land(
    "far",
    [-8, 86],
    [50, 78],
    [130, 92],
    [220, 104],
    [310, 124],
    [392, 151],
  ),
  trees: [
    tree(44, 84, 36),
    tree(60, 84, 50),
    tree(78, 86, 30),
    tree(158, 98, 26),
    tree(170, 100, 36),
  ],
};
const middle = {
  ground: land(
    "middle",
    [-8, 108],
    [40, 103],
    [110, 113],
    [196, 118],
    [290, 131],
    [388, 151],
  ),
  trees: [
    tree(16, 110, 62),
    tree(214, 122, 38),
    tree(230, 124, 26),
    tree(300, 134, 20),
  ],
};
const near = {
  ground: land(
    "near",
    [-8, 131],
    [44, 126],
    [110, 134],
    [170, 143],
    [236, 151],
  ),
  trees: [tree(52, 132, 40)],
};
const shore = land("shore", [236, 151], [296, 144], [350, 145], [398, 151]);

const Land = ({
  tone,
  ground: { fibre, face },
  trees = [],
}: {
  tone: string;
  ground: { readonly fibre: string; readonly face: string };
  trees?: readonly Spruce[];
}) => (
  <Cast step={2}>
    {trees.map((one) => {
      const { boughs, snow } = flat(one);
      return (
        <Cast key={snow} step={1}>
          <Sheet tone="land-tree" d={boughs} />
          <Sheet tone="land-fibre" edge={0} d={snow} />
        </Cast>
      );
    })}
    <Sheet tone="land-fibre" edge={0} d={fibre} />
    <Sheet tone={tone} edge={0} d={face} />
  </Cast>
);

export const Corner = () => (
  <SidebarCorner>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Land tone="land-far" {...far} />
      <Land tone="land-middle" {...middle} />
      <Sheet tone="pond" d={disc(214, 140, 74, 6.4)} />
      <Line
        tone="land-fibre"
        width={0.7}
        d={
          curve([
            [168, 139],
            [186, 136.4],
            [206, 138],
            [214, 141],
            [202, 142.6],
            [196, 140],
            [212, 137.4],
            [236, 137.6],
            [262, 140.4],
          ]) +
          curve([
            [226, 143.6],
            [240, 142],
            [252, 143],
          ])
        }
      />
      <Land tone="land-near" {...near} />
      <Land tone="land-near" ground={shore} />
    </Paper>
  </SidebarCorner>
);
