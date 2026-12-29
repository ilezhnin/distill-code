// The window's own corner under the sidebar: the fairground before anybody is there.
import {
  Cast,
  disc,
  fence,
  Fold,
  grass,
  hill,
  Line,
  Paper,
  polygon,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { tent } from "./cuts";

const [WIDTH, HEIGHT] = [430, 160];

/** A round tree on its trunk. */
const tree = (x: number, base: number, r: number) =>
  polygon([
    [x - r * 0.1, base],
    [x - r * 0.07, base - r * 1.2],
    [x + r * 0.07, base - r * 1.2],
    [x + r * 0.1, base],
  ]) +
  disc(x, base - r * 1.5, r * 0.72, r * 0.92) +
  disc(x - r * 0.48, base - r * 1.18, r * 0.5, r * 0.56) +
  disc(x + r * 0.5, base - r * 1.24, r * 0.48, r * 0.58);

const far =
  hill(
    [
      [-8, 82],
      [50, 72],
      [130, 80],
      [210, 98],
      [290, 116],
      [352, 142],
      [384, 162],
    ],
    HEIGHT + 2,
  ) +
  tree(28, 78, 16) +
  tree(52, 74, 22) +
  tree(196, 96, 14) +
  tree(216, 101, 18);
const middle =
  hill(
    [
      [-8, 112],
      [60, 106],
      [150, 112],
      [240, 126],
      [320, 146],
      [364, 162],
    ],
    HEIGHT + 2,
  ) +
  fence({
    from: 172,
    to: 262,
    base: 117,
    height: 15,
    step: 8,
    slat: 2.4,
    slope: 0.17,
    wild: 0.4,
    seed: "fair",
  });
const near =
  hill(
    [
      [-8, 138],
      [50, 132],
      [130, 137],
      [220, 146],
      [300, 156],
      [344, 162],
    ],
    HEIGHT + 2,
  ) +
  grass({
    x: 24,
    base: 136,
    width: 34,
    height: 26,
    blades: 7,
    lean: 0.4,
    seed: "k",
  }) +
  grass({
    x: 158,
    base: 142,
    width: 26,
    height: 18,
    blades: 6,
    lean: 0.3,
    seed: "l",
  });

const large = tent({ x: 106, base: 116, width: 44, height: 54 });
const small = tent({ x: 152, base: 118, width: 28, height: 36, stripes: 2 });

export const Corner = () => (
  <SidebarCorner height={HEIGHT}>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={2}>
        <Sheet tone="land-far" d={far} />
      </Cast>
      {[small, large].map((cloth) => (
        <Cast key={cloth.door} step={2}>
          <Line tone="land-pole" width={1} d={`M${cloth.top.join(" ")}v-8`} />
          <Fold tone="land-cloth" {...cloth.cloth} />
          <Fold tone="land-stripe" edge={0} {...cloth.stripes} />
        </Cast>
      ))}
      <Cast step={2}>
        <Sheet tone="land-middle" d={middle} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-near" d={near} />
      </Cast>
    </Paper>
  </SidebarCorner>
);
