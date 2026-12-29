// Under the sidebar of a chat, where nobody should look: a flat of the stage from
// behind, with everything that was needed to put it up.
import {
  Cast,
  cut,
  disc,
  Hanging,
  hill,
  Line,
  Paper,
  type Point,
  polygon,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { bar, between, tape, turf } from "./shapes";

const [WIDTH, HEIGHT] = [390, 150];
const FLOOR = HEIGHT + 2;

const board = cut(
  polygon([
    [62, 142],
    [62, 72],
    [48, 72],
    [106, 26],
    [164, 72],
    [150, 72],
    [150, 142],
  ]),
  polygon([
    [92, 78],
    [120, 78],
    [120, 108],
    [92, 108],
  ]),
);
const frame =
  bar([67, 74], [67, 142], 6) +
  bar([145, 74], [145, 142], 6) +
  bar([58, 69], [154, 69], 6) +
  bar([64, 122], [148, 122], 6) +
  bar([106, 32], [106, 68], 5);
const tree = polygon(
  [
    [206, 142],
    [206, 112],
    [186, 98],
    [190, 78],
    [212, 56],
    [234, 78],
    [238, 98],
    [218, 112],
    [218, 142],
  ],
  9,
);
const SHIFT = "translate(-4 -2)";

const sack = (x: number, y: number) =>
  polygon(
    [
      [x - 13, y],
      [x - 12, y - 9],
      [x - 4, y - 13],
      [x - 3.4, y - 18],
      [x + 3.4, y - 18],
      [x + 4, y - 13],
      [x + 12, y - 9],
      [x + 13, y],
    ],
    3.4,
  );
const roll = cut(disc(286, 128, 13), disc(286, 128, 7));
const pot = polygon([
  [29, 141],
  [26, 118],
  [52, 118],
  [49, 141],
]);
const paint = polygon([
  [25, 118],
  [25, 114.6],
  [53, 114.6],
  [53, 118.6],
  [46, 119],
  [44.6, 128],
  [42, 128],
  [41, 119.4],
  [36, 119.4],
  [35, 123],
  [33, 123],
  [32, 119],
]);

const lawn = (seed: string, crest: readonly Point[], tall: readonly Point[]) =>
  turf(crest[0][0], crest[crest.length - 1][0], FLOOR, {
    crest: between(crest),
    tall: between(tall),
    step: 8.5,
    seed,
  });
/** Beyond the stage, so faint that it only gives the corner its depth. */
const ridge = hill(
  [
    [-8, 116],
    [70, 104],
    [160, 100],
    [236, 112],
    [310, 121],
    [388, FLOOR],
  ],
  FLOOR,
);
const far = lawn(
  "corner-far",
  [
    [-8, 134],
    [120, 131],
    [260, 137],
    [330, 144],
    [376, FLOOR],
  ],
  [
    [-8, 6],
    [24, 14],
    [60, 5],
    [170, 6],
    [190, 16],
    [232, 5],
    [296, 4],
    [320, 11],
    [350, 4],
    [376, 0],
  ],
);
const near = lawn(
  "corner-near",
  [
    [-8, 143],
    [140, 141],
    [300, 145],
    [388, FLOOR],
  ],
  [
    [-8, 17],
    [14, 9],
    [90, 4],
    [150, 5],
    [172, 14],
    [200, 5],
    [262, 6],
    [308, 10],
    [334, 4],
    [388, 0],
  ],
);

export const Corner = () => (
  <SidebarCorner className="fools-corner">
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Sheet tone="dusk" edge={0.4} d={ridge} />
      <Cast step={2}>
        <Sheet tone="meadow" edge={0.5} d={far} />
      </Cast>
      <Cast step={2}>
        <g transform={SHIFT}>
          <Sheet tone="blade" d={tree} />
        </g>
        <Sheet tone="card" d={tree} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="wood" d={bar([212, 64], [212, 140], 5)} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="wood" d={bar([214, 82], [244, 142], 4)} />
      </Cast>
      <Cast step={2}>
        <g transform={SHIFT}>
          <Sheet tone="coral" d={board} />
        </g>
        <Sheet tone="card" d={board} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="wood" d={frame} />
        <Sheet tone="lemon" edge={0.4} d={tape(106, 69, 22, 8, 86)} />
      </Cast>
      <Cast step={3}>
        <Sheet tone="wood" d={bar([143, 80], [182, 142], 5)} />
        <Sheet tone="plum" d={sack(186, 146)} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="wood" d={bar([35, 118], [22, 92], 3)} />
        <Sheet tone="cream" d={pot} />
        <Sheet tone="coral" edge={0.4} d={paint} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="lemon" d={roll} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="grass" edge={0.5} d={near} />
      </Cast>
    </Paper>
    {/* The loose end of the tape. */}
    <Hanging x={298.4} y={126} thread={0} swing={8} sway={6}>
      <Paper viewBox="-2 -2 18 17">
        <Cast step={1}>
          <Line tone="lemon" width={2} d="M0 0C2.6 10 7.6 14 14.6 12.6" />
        </Cast>
      </Paper>
    </Hanging>
  </SidebarCorner>
);
