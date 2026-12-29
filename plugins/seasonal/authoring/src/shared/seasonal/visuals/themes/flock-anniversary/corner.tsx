// The window's own corner under the sidebar: quiet land in the morning with a line of
// telegraph poles, and the flock before it sets out.
import {
  Cast,
  hill,
  Line,
  Paper,
  type Point,
  polygon,
  rope,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { BODY, placed, WING } from "./birds";

const [WIDTH, HEIGHT] = [430, 150];

const far = hill(
  [
    [-8, 96],
    [46, 84],
    [118, 92],
    [196, 111],
    [262, 114],
    [330, 133],
    [386, 151],
  ],
  HEIGHT,
);
const middle = hill(
  [
    [-8, 112],
    [58, 116],
    [132, 106],
    [214, 121],
    [296, 139],
    [372, 151],
  ],
  HEIGHT,
);
const near = hill(
  [
    [-8, 128],
    [60, 134],
    [140, 128],
    [230, 141],
    [330, 151],
  ],
  HEIGHT,
);

/** A pole with one cross-arm. It leans a little, as they do after some winters. */
function pole(x: number, base: number, height: number, lean: number) {
  const s = height / 78;
  const p = (dx: number, up: number): Point => [
    x + dx * s + (lean * up) / 78,
    base - up * s,
  ];
  return (
    polygon([p(-1.5, 78), p(1.5, 78), p(2, -8), p(-2, -8)]) +
    polygon([p(-13, 71.6), p(13, 70.6), p(13, 67.8), p(-13, 68.8)]) +
    [-11, 11]
      .map((dx) =>
        polygon([
          p(dx - 1.1, 74.6),
          p(dx + 1.1, 74.6),
          p(dx + 1.1, 71),
          p(dx - 1.1, 71),
        ]),
      )
      .join("")
  );
}

/** The poles get smaller with the distance, and the wire sags between them. It ends at
 * the last one. */
const POLES = [
  { x: 40, base: 132, height: 84, lean: -1.4 },
  { x: 186, base: 130, height: 62, lean: 1 },
  { x: 286, base: 142, height: 42, lean: -0.6 },
  { x: 350, base: 146, height: 27, lean: 0.5 },
] as const;
const poles = POLES.map(({ x, base, height, lean }) =>
  pole(x, base, height, lean),
).join("");
const tip = ({ x, base, height, lean }: (typeof POLES)[number]): Point => [
  x + lean * 0.95,
  base - (height * 74.6) / 78,
];
const wires = [
  rope([-10, 46], tip(POLES[0]), 4),
  rope(tip(POLES[0]), tip(POLES[1]), 13),
  rope(tip(POLES[1]), tip(POLES[2]), 7),
  rope(tip(POLES[2]), tip(POLES[3]), 4),
];

/** They sit in twos and threes, and one keeps to itself. */
const flock = (
  [
    [0.24, false],
    [0.33, false],
    [0.45, true],
    [0.72, false],
  ] as const
).map(([share, flip]) => ({ ...wires[1].at(share), flip }));
const late = wires[1].at(0.6);
const sitting = (d: string) =>
  flock
    .map(({ x, y, flip }) => placed(d, { x, y, scale: 0.62, flip }))
    .join("");
const leader = (d: string) => placed(d, { ...late, scale: 0.62, turn: -8 });

export const Corner = () => (
  <SidebarCorner height={HEIGHT}>
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={2}>
        <Sheet tone="land-far" d={far} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="land-near" d={poles} />
        <Line
          tone="land-near"
          width={0.8}
          d={wires.map(({ d }) => d).join("")}
        />
        <Sheet tone="land-near" d={sitting(BODY)} />
        <Sheet tone="land-middle" d={sitting(WING)} />
        <Sheet tone="lead" d={leader(BODY)} />
        <Sheet tone="lead-wing" d={leader(WING)} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-middle" d={middle} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="land-near" d={near} />
      </Cast>
    </Paper>
  </SidebarCorner>
);
