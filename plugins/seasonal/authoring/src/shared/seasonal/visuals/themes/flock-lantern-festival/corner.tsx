// The window's own corner under the sidebar: the same river further on. A boat lies at its
// post with the last lantern, and the others are only lights by now.
import {
  Cast,
  curve,
  disc,
  Firelight,
  hill,
  lantern,
  Line,
  Paper,
  polygon,
  seededRandom,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { spark } from "./floating";
import { loose, ripple, tide } from "./ripples";

const [WIDTH, HEIGHT] = [430, 150];

const shoreAt = (x: number) => 78 - x * 0.02;
const trees = (() => {
  const random = seededRandom("corner-trees-2");
  let d = "";
  for (let x = 196; x < 356; x += 5 + random() * 9) {
    const r = 6.5 * (0.45 + random() * 0.65) * Math.min(1, (372 - x) / 90);
    d += disc(x, shoreAt(x) - r * 0.5, r, r * (1.05 + random() * 0.4));
  }
  return d;
})();
const shore =
  hill(
    [
      [-8, 79],
      [60, 74],
      [150, 77],
      [250, 71],
      [330, 74],
      [384, 84],
    ],
    88,
  ) + trees;
/** `[x, y, size]`: one long bend that goes out to the shore. */
const lights = [
  [352, 84.6, 0.9],
  [334, 83.4, 1],
  [312, 85.4, 1.2],
  [296, 83.6, 1],
  [276, 86.4, 1.4],
  [262, 84.4, 1.1],
  [240, 88, 1.6],
  [222, 85.4, 1.2],
  [206, 90.4, 1.8],
  [178, 87.4, 1.4],
  [158, 92.6, 2],
  [120, 89, 1.5],
  [96, 94.6, 2],
  [62, 90.4, 1.5],
  [28, 94, 1.8],
] as const;
const streaks = lights
  .map(
    ([x, y, r]) =>
      ripple(x, y + r * 1.6, r * 2.3, 0.6) +
      ripple(x + 0.6, y + r * 3.7, r * 1.5, 0.5) +
      ripple(x - 0.4, y + r * 5.8, r * 0.9, 0.4),
  )
  .join("");

/** A long low boat, its bow to the right. */
const HULL = `${curve([
  [120, 105],
  [136, 111.6],
  [168, 114],
  [204, 112],
  [226, 101.6],
])}C225 112 216 121 204 122.4L142 122.4C131 121 123 113 120 105Z`;
const bench = polygon([
  [150, 113],
  [150, 110.4],
  [164, 110.8],
  [164, 113.6],
]);
const POLE = curve([
  [212, 110],
  [213, 90],
  [207, 72],
  [196, 69],
]);
const light = lantern({ x: 196, y: 80.6, width: 13, height: 16, ribs: 5 });
const caps =
  polygon([
    [193, 71.6],
    [199, 71.6],
    [199, 73.2],
    [193, 73.2],
  ]) +
  polygon([
    [193, 88],
    [199, 88],
    [199, 89.6],
    [193, 89.6],
  ]);
/** Its light on the water. A part of it stays when the flame sinks. */
const path =
  ripple(196, 121, 9, 1) +
  ripple(197.4, 125.4, 7.4, 1) +
  ripple(195.4, 130.4, 5.4, 0.9) +
  ripple(196.6, 136, 3.4, 0.8);
const stake = polygon([
  [83, 126],
  [84, 92],
  [87.6, 92],
  [88.4, 126],
]);

export const Corner = () => (
  <SidebarCorner height={HEIGHT}>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={1}>
        <Sheet tone="land-shore" d={shore} />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="land-water"
          d={tide([
            [-90, 396, 87, 7],
            [-90, 354, 93, 8],
            [-90, 382, 100, 8],
            [-90, 340, 107, 9],
          ])}
        />
      </Cast>
      <Sheet tone="glint" edge={0} lamp={[190, 96, 190]} d={streaks} />
      <Sheet
        tone="pane"
        edge={0}
        d={lights.map(([x, y, r]) => spark(x, y, r)).join("")}
      />
      <Sheet tone="halo" edge={0} lamp={[196, 82, 34]} d={disc(196, 82, 34)} />
      <Line tone="land-wood" width={1.4} d={POLE} />
      <Cast step={1}>
        <Sheet tone="land-wood" d={stake} />
        <Sheet tone="land-wood" d={bench} />
        <Sheet tone="land-wood" d={HULL} />
      </Cast>
      <Line
        tone="cord"
        width={0.8}
        d={curve([
          [86, 98],
          [102, 106],
          [121, 105.6],
        ])}
      />
      <Cast step={1}>
        <Sheet
          tone="glow-honey"
          lamp={[196, 83, 15]}
          d={light.lit + light.shade}
        />
        <Sheet tone="unlit" edge={0} d={light.lit + light.shade} />
        <Sheet tone="ring" edge={0} d={caps} />
      </Cast>
      <Cast step={2}>
        <Sheet
          tone="land-near"
          d={
            tide([
              [-90, 370, 122, 8],
              [-90, 312, 130, 10],
              [-90, 346, 139, 10],
              [-90, 286, 150, 14],
            ]) + loose("corner", [322, 386], [112, 144], 5)
          }
        />
      </Cast>
      <Sheet tone="path" edge={0} lamp={[196, 118, 32]} d={path} />
    </Paper>
    <Firelight flame="boat">
      <Paper viewBox="184 70 24 70">
        <Sheet
          tone="glow-honey"
          lamp={[196, 83, 15]}
          d={light.lit + light.shade}
        />
        <Sheet tone="ring" edge={0} d={caps} />
        <Sheet tone="glint" edge={0} lamp={[196, 118, 32]} d={path} />
      </Paper>
    </Firelight>
  </SidebarCorner>
);
