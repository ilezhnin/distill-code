// The window's own corner under the sidebar: folded mountains and the pines below them,
// where nobody has lit anything. Only the wind is there.
import {
  Cast,
  Fold,
  type Folded,
  fir,
  hill,
  join,
  Paper,
  type Point,
  polygon,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { Nodding, within } from "./nodding";

const [WIDTH, HEIGHT] = [430, 168];
/** What the corner of the kit keeps free for it, from the bottom up. */
const ROOM = 150;

/** A mountain folded along its ridge: `ridge` runs from the peak down to the foot. */
function mountain(
  left: readonly Point[],
  ridge: readonly Point[],
  right: readonly Point[],
): Folded {
  const down = ridge.toReversed();
  return {
    lit: polygon([...left, ...ridge]),
    shade: polygon([ridge[0], ...right, ...down.slice(0, -1)]),
  };
}
const far = join(
  mountain(
    [
      [-10, 168],
      [-10, 92],
      [22, 66],
      [38, 48],
    ],
    [
      [58, 30],
      [50, 58],
      [66, 84],
      [54, 116],
      [72, 168],
    ],
    [
      [84, 56],
      [112, 74],
      [150, 104],
      [196, 134],
      [232, 168],
    ],
  ),
);
const middle = join(
  mountain(
    [
      [96, 168],
      [128, 128],
      [150, 100],
      [164, 90],
    ],
    [
      [182, 76],
      [174, 98],
      [188, 118],
      [180, 142],
      [192, 168],
    ],
    [
      [204, 98],
      [232, 116],
      [276, 140],
      [330, 168],
    ],
  ),
);
const tree = (x: number, base: number, height: number) =>
  fir({
    x,
    base: base + 4,
    height: height + 4,
    width: height * 0.52,
    tiers: height > 45 ? 4 : 3,
  });
/** How far the light of each wood reaches, with the trees that nod before it. */
const WOOD = within(-10, 88, 392, HEIGHT);
const NEAR = within(-10, 72, 312, HEIGHT);
const wood =
  hill(
    [
      [-10, 116],
      [40, 122],
      [104, 134],
      [176, 141],
      [260, 150],
      [340, 161],
      [392, 169],
    ],
    HEIGHT,
  ) +
  tree(150, 142, 24) +
  tree(163, 144, 35) +
  tree(250, 152, 22) +
  WOOD;
const near =
  hill(
    [
      [-10, 140],
      [44, 143],
      [120, 152],
      [220, 160],
      [312, 169],
    ],
    HEIGHT,
  ) +
  tree(118, 156, 32) +
  NEAR;
/** They stand behind the crest of their own wood. */
const threesome =
  tree(60, 129, 30) + tree(74, 132, 44) + tree(89, 134, 29) + WOOD;
const pair = tree(10, 146, 74) + tree(31, 148, 47) + NEAR;

const TOP = HEIGHT - ROOM;
const BOX = `0 ${TOP} ${WIDTH} ${ROOM}`;
const over = { position: "absolute", inset: 0 } as const;

export const Valley = () => (
  <SidebarCorner>
    <Paper viewBox={BOX}>
      <Cast step={2}>
        <Fold tone="peak" {...far} />
      </Cast>
      <Cast step={2}>
        <Fold tone="peak-near" {...middle} />
      </Cast>
    </Paper>
    <Nodding x={74} y={132} top={TOP} sway={2} box={[48, 84, 100, 140]}>
      <Cast step={2}>
        <Sheet tone="wood" d={threesome} />
      </Cast>
    </Nodding>
    <Paper viewBox={BOX} style={over}>
      <Cast step={2}>
        <Sheet tone="wood" d={wood} />
      </Cast>
    </Paper>
    <Nodding x={14} y={147} top={TOP} sway={1.3} box={[-12, 68, 48, 154]}>
      <Cast step={2}>
        <Sheet tone="wood-near" d={pair} />
      </Cast>
    </Nodding>
    <Paper viewBox={BOX} style={over}>
      <Cast step={2}>
        <Sheet tone="wood-near" d={near} />
      </Cast>
    </Paper>
  </SidebarCorner>
);
