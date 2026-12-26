// The window's own corner under the sidebar: quiet fields between low walls, a
// hawthorn that the wind has bent, and two sheep that do not mind the rain.
import {
  Cast,
  disc,
  Hanging,
  hill,
  Paper,
  type Point,
  polygon,
  seededRandom,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { dryStone, type Ground } from "./cuts";

const [WIDTH, HEIGHT] = [430, 150];

/** The height of a crest between its points. */
const ground =
  (crest: readonly Point[]): Ground =>
  (x) => {
    const next = Math.max(
      1,
      crest.findIndex(([at]) => at > x),
    );
    const [[ax, ay], [bx, by]] = [crest[next - 1], crest[next]];
    const share = (x - ax) / (bx - ax);
    return ay + (by - ay) * share * share * (3 - 2 * share);
  };

/* Every hill runs out before the chat panel begins. */
const FAR: readonly Point[] = [
  [-10, 82],
  [54, 62],
  [128, 53],
  [206, 70],
  [282, 92],
  [346, 122],
  [398, 151],
];
const MIDDLE: readonly Point[] = [
  [-10, 104],
  [66, 95],
  [158, 90],
  [240, 106],
  [312, 126],
  [384, 151],
];
const NEAR: readonly Point[] = [
  [-10, 122],
  [84, 127],
  [178, 131],
  [262, 134],
  [330, 142],
  [380, 151],
];

/** A wall far away: two courses, and slabs on top. */
const wall = (
  seed: string,
  crest: readonly Point[],
  from: number,
  to: number,
) => {
  const height = ground(crest);
  const { stones, top } = dryStone({
    seed,
    ground: (x) => height(x) + 2,
    courses: [
      [from, to, 4.4],
      [from + 3, to - 4, 4],
    ],
    wide: [6, 12],
    gap: 0.9,
    slabs: { from: from + 4, to: to - 9, width: 3.8, height: 6.4, lean: 12 },
  });
  return stones.join("") + top.join("");
};

/** A wall that runs up a slope, seen from its end: stones that get smaller with every
 * step away. */
function climbing([a, b, c]: readonly [Point, Point, Point], r: number) {
  const random = seededRandom(`${a}`);
  let row = "";
  for (
    let t = 0;
    t < 1;
    t += (r * (1 - 0.6 * t) * 1.5) / Math.hypot(c[0] - a[0], c[1] - a[1])
  ) {
    const [p, q, s] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
    const own = r * (1 - 0.6 * t) * (0.85 + random() * 0.3);
    row += disc(
      a[0] * p + b[0] * q + c[0] * s + (random() - 0.5) * own * 0.5,
      a[1] * p + b[1] * q + c[1] * s,
      own * 1.15,
      own * 0.85,
    );
  }
  return row;
}

/** Everything on it was blown to the right for a hundred years, and it still nods to
 * that side, around the fork of its trunk. */
const FORK: Point = [122, 36];
const crown = [
  [112, 32, 9],
  [122, 25, 11],
  [135, 21, 11.5],
  [149, 21, 10.5],
  [162, 23.5, 8.5],
  [172, 26.5, 6.4],
  [180, 29.6, 4.2],
  [140, 29, 9],
  [155, 30, 7],
]
  .map(([x, y, r]) => disc(x - FORK[0], y - FORK[1], r, r * 0.8))
  .join("");
const TRUNK =
  "M104 60C108 52 107 44 113 37L118 28 121 30 119 38 130 28 132 30 121 42C116 48 116 54 118 60Z";

function Sheep({ x, base, size }: { x: number; base: number; size: number }) {
  const s = (value: number) => value * size;
  const leg = (at: number) =>
    polygon([
      [x + s(at), base - s(3)],
      [x + s(at + 0.9), base - s(3)],
      [x + s(at + 0.8), base],
      [x + s(at + 0.1), base],
    ]);
  return (
    <>
      <Sheet
        tone="land-ink"
        edge={0}
        d={leg(-3) + leg(-1.6) + leg(1.4) + leg(2.7)}
      />
      <Sheet
        tone="fleece"
        d={[
          [-2.6, 4.4, 2.3],
          [-0.8, 5.5, 2.3],
          [1.4, 5.4, 2.4],
          [3, 4.3, 2.1],
          [0.2, 3.9, 2.4],
        ]
          .map(([dx, up, r]) => disc(x + s(dx), base - s(up), s(r)))
          .join("")}
      />
      <Sheet
        tone="land-ink"
        edge={0}
        d={disc(x - s(5), base - s(3.4), s(1.4), s(1.9))}
      />
    </>
  );
}

export const Corner = () => (
  <SidebarCorner>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={2}>
        <Sheet tone="land-tree" d={TRUNK} />
      </Cast>
      {/* The edge of the hill in front hides the foot of a wall. */}
      <Cast step={1}>
        <Sheet tone="land-wall" d={wall("ridge", FAR, 218, 308)} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-far" d={hill(FAR, HEIGHT)} />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="land-wall"
          d={
            climbing(
              [
                [236, 108],
                [216, 92],
                [224, 75],
              ],
              2.6,
            ) +
            climbing(
              [
                [34, 104],
                [46, 86],
                [28, 70],
              ],
              2.6,
            )
          }
        />
      </Cast>
      <Cast step={1}>
        <Sheet tone="land-wall" d={wall("slope", MIDDLE, 58, 208)} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-middle" d={hill(MIDDLE, HEIGHT)} />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="land-wall"
          d={climbing(
            [
              [300, 141],
              [280, 128],
              [287, 117],
            ],
            2.9,
          )}
        />
        <Sheep x={256} base={123} size={1.3} />
        <Sheep x={229} base={118} size={1.05} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-near" d={hill(NEAR, HEIGHT)} />
      </Cast>
    </Paper>
    <Hanging x={FORK[0]} y={FORK[1]} thread={0} swing={-2.4} sway={1.9}>
      <Paper viewBox="-20 -26 84 28">
        <Cast step={2}>
          <Sheet tone="land-tree" d={crown} />
        </Cast>
      </Paper>
    </Hanging>
  </SidebarCorner>
);
