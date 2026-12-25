// The window's own corner under the sidebar: roofs of the quiet town, and the last lit
// window. Somebody there still writes.
import {
  Cast,
  Paper,
  polygon,
  Sheet,
  SidebarCorner,
  strip,
  trace,
} from "../../kit";

const [WIDTH, HEIGHT] = [430, 170];
const FLOOR = HEIGHT + 2;

/** A house with its gable to the street, `[middle, half its width, eaves, ridge]`. */
const gable = (x: number, half: number, eaves: number, ridge: number) =>
  polygon([
    [x - half, FLOOR],
    [x - half, eaves],
    [x, ridge],
    [x + half, eaves],
    [x + half, FLOOR],
  ]);
/** A house with its long side to the street: a roof that leans back. */
const long = (from: number, to: number, eaves: number, ridge: number) => {
  const lean = (eaves - ridge) * 0.5;
  return polygon([
    [from, FLOOR],
    [from, eaves],
    [from + lean, ridge],
    [to - lean, ridge],
    [to, eaves],
    [to, FLOOR],
  ]);
};
const chimney = (x: number, foot: number, high: number, wide = 6) =>
  polygon([
    [x - wide / 2, foot],
    [x - wide / 2, foot - high],
    [x - wide / 2 - 1.2, foot - high],
    [x - wide / 2 - 1.2, foot - high - 2.6],
    [x + wide / 2 + 1.2, foot - high - 2.6],
    [x + wide / 2 + 1.2, foot - high],
    [x + wide / 2, foot - high],
    [x + wide / 2, foot],
  ]);
const pane = (x: number, y: number, wide: number, high: number) =>
  polygon(
    [
      [x - wide / 2, y - high / 2],
      [x + wide / 2, y - high / 2],
      [x + wide / 2, y + high / 2],
      [x - wide / 2, y + high / 2],
    ],
    0.5,
  );

const far =
  // The spire of the church and its nave.
  polygon([
    [47, FLOOR],
    [47, 78],
    [44, 76],
    [57, 22],
    [70, 76],
    [67, 78],
    [67, FLOOR],
  ]) +
  long(60, 122, 104, 80) +
  gable(140, 17, 108, 84) +
  long(152, 208, 120, 101) +
  chimney(188, 103, 10) +
  gable(222, 15, 126, 104) +
  long(232, 286, 137, 121) +
  gable(300, 14, 143, 126) +
  long(309, 352, 153, 140) +
  chimney(338, 141, 6, 4.6);
const middle =
  gable(18, 27, 106, 72) +
  chimney(31, 92, 18) +
  long(36, 112, 122, 97) +
  gable(128, 19, 128, 102) +
  chimney(138, 118, 13) +
  long(144, 214, 138, 119) +
  gable(231, 17, 143, 121) +
  long(244, 304, 150, 135) +
  chimney(262, 137, 9) +
  gable(318, 13, 156, 142) +
  long(329, 371, 163, 153);
const RIDGE = 128;
const near =
  long(-30, 119, 157, RIDGE) +
  chimney(13, RIDGE + 3, 16, 8) +
  gable(136, 20, 160, 138) +
  long(152, 214, 165, 151) +
  gable(229, 14, 167, 154) +
  long(239, 290, 171, 162);
/** The dormer of the near roof, and the window that is still lit. */
const dormer = polygon([
  [43, 156],
  [43, 141.5],
  [40.6, 142.6],
  [52, 131.5],
  [63.4, 142.6],
  [61, 141.5],
  [61, 156],
]);

/** Somebody has a fire: a thin curl of smoke that thins out. */
const smoke = strip(
  trace(
    [
      [13, 110],
      [10.4, 103],
      [15.6, 96],
      [12.4, 89],
      [17, 82],
    ],
    2,
  ),
  (share) => 3.2 - 2.4 * share,
);

export const Corner = () => (
  <SidebarCorner height={HEIGHT}>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={2}>
        <Sheet tone="roof-far" d={far} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="roof-middle" d={middle} />
      </Cast>
      <Sheet tone="roof-near" edge={0} d={smoke} />
      <Cast step={2}>
        <Sheet tone="roof-near" d={near} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="roof-near" d={dormer} />
      </Cast>
      <Sheet
        tone="window"
        edge={0}
        d={
          pane(49.3, 145.4, 4.2, 4.6) +
          pane(54.7, 145.4, 4.2, 4.6) +
          pane(49.3, 151, 4.2, 4.6) +
          pane(54.7, 151, 4.2, 4.6)
        }
      />
    </Paper>
  </SidebarCorner>
);
