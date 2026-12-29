// The window's own corner under the sidebar: hills in steps, as an old machine would
// draw them, and one house where somebody still sits at a screen.
import {
  Cast,
  Firelight,
  Paper,
  type Point,
  polygon,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { rect } from "./punch";

const [WIDTH, HEIGHT] = [430, 150];
/** One step of the machine that drew it. */
const STEP = 8;

/** Ground in steps: the height above the lower edge for each column, in steps. */
function steps(heights: readonly number[], wide: number): string {
  const points = heights.flatMap((height, index): Point[] => {
    const y = HEIGHT - height * STEP;
    return [
      [index * wide, y],
      [(index + 1) * wide, y],
    ];
  });
  return polygon([
    [-6, HEIGHT + 4],
    [-6, points[0][1]],
    ...points,
    [heights.length * wide, HEIGHT + 4],
  ]);
}

/** A tree of steps: three blocks on a stem. */
const tree = (x: number, base: number, size: number) =>
  [
    { half: 1.5, from: 1, to: 2.6 },
    { half: 1, from: 2.6, to: 4 },
    { half: 0.5, from: 4, to: 5 },
    { half: 0.32, from: 0, to: 1 },
  ]
    .map(({ half, from, to }) =>
      rect({
        x: x - half * size,
        y: base - to * size,
        width: half * 2 * size,
        height: (to - from) * size + 0.4,
      }),
    )
    .join("");

const far =
  steps([8, 9, 9, 10, 10, 9, 8, 8, 7, 7, 6, 5, 5, 4, 3, 3, 2, 2, 1, 1], 20) +
  tree(70, 71, 8) +
  tree(96, 71, 6);
const middle =
  steps([6, 6, 5, 5, 5, 6, 6, 5, 4, 4, 4, 3, 3, 2, 2, 1, 1], 24) +
  tree(16, 103, 10) +
  tree(196, 119, 6);
const near = steps([3, 3, 2, 2, 2, 3, 3, 2, 2, 1, 1], 34);

const HOUSE = { x: 132, base: HEIGHT - 6 * STEP };
const PANE = rect({
  x: HOUSE.x + 6,
  y: HOUSE.base - 14,
  width: 7,
  height: 7,
});

export const Corner = () => (
  <SidebarCorner className="programmers-corner" height={HEIGHT}>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={2}>
        <Sheet tone="land-far" d={far} />
      </Cast>
      <Cast step={2}>
        <Sheet
          tone="land-near"
          d={rect({
            x: HOUSE.x,
            y: HOUSE.base - 20,
            width: 30,
            height: 22,
          })}
        />
        <Sheet
          tone="land-roof"
          d={[0, 1, 2]
            .map((row) =>
              rect({
                x: HOUSE.x - 4 + row * 6,
                y: HOUSE.base - 25 - row * 5,
                width: 38 - row * 12,
                height: 5.4,
              }),
            )
            .join("")}
        />
        <Sheet tone="unlit" edge={0} d={PANE} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-middle" d={middle} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-near" d={near} />
      </Cast>
    </Paper>
    <Firelight room="late">
      <Paper viewBox={`${HOUSE.x + 5} ${HOUSE.base - 15} 9 9`}>
        <Sheet tone="window" edge={0} d={PANE} />
      </Paper>
    </Firelight>
  </SidebarCorner>
);
