// The window's own corner under the sidebar: the low land goes on, with a grove of bamboo
// and one lit paper door.
import {
  Cast,
  Fold,
  hill,
  Line,
  Paper,
  type Point,
  polygon,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { bunch, cane, join } from "./bamboo";

const [WIDTH, HEIGHT] = [430, 150];
const land = (crest: readonly Point[]) => hill(crest, HEIGHT);

const grove = [
  { x: 26, top: 20, lean: 12, hands: 4 },
  { x: 48, top: 8, lean: 22, hands: 5 },
  { x: 74, top: 34, lean: 14, hands: 4 },
].map(({ x, top, lean, hands }, index) => {
  const stem = cane({
    line: [
      [x, 150],
      [x - 2, 100],
      [x + lean * 0.3, 50 + top * 0.4],
      [x + lean, top],
    ],
    thick: 4.4,
    thin: 1.4,
    joint: [22, 14],
  });
  const bunches = Array.from({ length: hands }, (_, hand) => {
    const share = 0.62 + (0.38 * hand) / (hands - 1);
    const { x: atX, y } = stem.at(share);
    return bunch({
      x: atX,
      y,
      turn: hand % 2 ? 70 : 290,
      reach: 6,
      count: 4,
      length: 25,
      seed: `grove ${index} ${hand}`,
    });
  });
  return {
    stem,
    leaves: join(...bunches.map(({ leaves }) => leaves)),
    twigs: bunches.map(({ twig }) => twig).join(""),
  };
});

export const Corner = () => (
  <SidebarCorner>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={2}>
        <Sheet
          tone="land-far"
          d={land([
            [-8, 78],
            [60, 72],
            [140, 88],
            [230, 100],
            [320, 124],
            [396, 151],
          ])}
        />
      </Cast>
      <Cast step={2}>
        {grove.map(({ stem, leaves, twigs }) => (
          <g key={twigs}>
            <Line tone="land-leaf" width={1.1} d={twigs} />
            <Fold tone="land-cane" edge={0.4} {...stem} />
            <Fold tone="land-leaf" edge={0.4} {...leaves} />
          </g>
        ))}
      </Cast>
      <Cast step={2}>
        <Sheet
          tone="land-near"
          d={polygon([
            [148, 130],
            [148, 101],
            [180, 101],
            [180, 130],
          ])}
        />
        <Sheet
          tone="shoji"
          edge={0}
          d={polygon([
            [153, 118],
            [153, 105],
            [163, 105],
            [163, 118],
          ]).concat(
            polygon([
              [165, 118],
              [165, 105],
              [175, 105],
              [175, 118],
            ]),
          )}
        />
        <Sheet
          tone="roof"
          d="M138 103C146 100 151 95 155 89H173C177 95 182 100 190 103L189 105H139Z"
        />
      </Cast>
      <Cast step={2}>
        <Sheet
          tone="land-near"
          d={land([
            [-8, 120],
            [50, 116],
            [130, 121],
            [220, 128],
            [310, 142],
            [372, 151],
          ])}
        />
      </Cast>
    </Paper>
  </SidebarCorner>
);
