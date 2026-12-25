// The answer: a hill with a house that somebody taped to the ceiling. Its smoke
// falls, and only the washing knows where down is.
import type { CSSProperties } from "react";
import {
  Cast,
  cloud,
  cut,
  Fold,
  type Folded,
  Glow,
  Hanging,
  Line,
  leaf,
  MarginPiece,
  Paper,
  type Point,
  polygon,
  rope,
  Sheet,
} from "../../kit";
import { between, placed, tape, turf, upsideDown } from "./shapes";

const [WIDTH, HEIGHT] = [238, 220];
const VIEW = `0 0 ${WIDTH} ${HEIGHT}`;
/** Room for the upper halves of the strips of tape. */
const ABOVE = 18;

// Everything is drawn as it would stand on a floor at y 0, and then turned over.
const down = (d: string) => upsideDown(d);
const downFold = ({ lit, shade }: Folded): Folded => ({
  lit: down(lit),
  shade: down(shade),
});

const far = down(
  polygon([
    [2, 4],
    [24, -14],
    [46, -33],
    [112, -38],
    [148, -40],
    [190, -28],
    [217, -12],
    [236, 4],
  ]),
);
const near = down(
  turf(14, 222, 4, {
    crest: between([
      [14, 2],
      [48, -14],
      [92, -25],
      [138, -27],
      [180, -18],
      [222, 2],
    ]),
    tall: between([
      [14, 1],
      [52, 6],
      [70, 15],
      [86, 5],
      [126, 4],
      [142, 13],
      [156, 5],
      [198, 5],
      [222, 0],
    ]),
    step: 8,
    seed: "ceiling",
  }),
);

/** A house of card: the gable is lit, the long side looks away. */
const HOUSE = { x: 80, base: -36, gable: 35, side: 31, wall: 30, rise: 23 };
function house() {
  const { x, base, gable, side, wall, rise } = HOUSE;
  const top = base - wall;
  const [left, right, ridge, peak] = [
    x - gable,
    x + side,
    top - rise,
    x - gable / 2,
  ];
  const slope = rise / (gable / 2);
  const box = (dx: number, dy: number, wide: number, high: number) =>
    polygon([
      [x + dx, base - dy],
      [x + dx, base - dy - high],
      [x + dx + wide, base - dy - high],
      [x + dx + wide, base - dy],
    ]);
  return {
    walls: downFold({
      lit: polygon([
        [left, base + 6],
        [left, top],
        [peak, ridge],
        [x, top],
        [x, base + 6],
      ]),
      shade: polygon([
        [x, base + 6],
        [x, top],
        [right, top],
        [right, base + 6],
      ]),
    }),
    roof: downFold({
      lit: polygon([
        [left - 3, top + 3 * slope],
        [peak, ridge - 0.6],
        [x + 3, top + 3 * slope],
        [x - 0.6, top + 3 * slope + 1],
        [peak, ridge + 5],
        [left + 0.6, top + 3 * slope + 1],
      ]),
      shade: polygon([
        [peak, ridge - 0.6],
        [peak + side, ridge - 0.6],
        [right + 3, top + 3 * slope],
        [x + 3, top + 3 * slope],
      ]),
    }),
    chimney: down(
      polygon([
        [x + 6, top - 8],
        [x + 6, ridge - 11],
        [x + 14, ridge - 11],
        [x + 14, top - 8],
      ]),
    ),
    pane: down(box(-23, 11, 11, 13)),
    bars: down(box(-18.1, 11, 1.2, 13) + box(-23, 16.9, 11, 1.2)),
    door: down(box(10, -4, 10, 23)),
  };
}
const parts = house();
const SMOKE = {
  x: HOUSE.x + 10,
  y: -(HOUSE.base - HOUSE.wall - HOUSE.rise - 11),
};

/** A tree that is a leaf: folded along its trunk, with slits for the boughs. */
const TREE = { x: 191, base: -26 };
const leafy = leaf({
  x: TREE.x,
  y: TREE.base - 14,
  length: 64,
  width: 45,
  belly: 0.42,
});
const slits = (side: number) =>
  [14, 26, 38].map((up, index) => {
    const long = 13 - index * 2;
    const foot = TREE.base - 14 - up;
    return polygon([
      [TREE.x + side * 1.6, foot],
      [TREE.x + side * long, foot - long * 0.72],
      [TREE.x + side * (long + 1), foot - long * 0.72 - 2.4],
      [TREE.x + side * 1.6, foot - 3],
    ]);
  });
const crown = downFold({
  lit: cut(leafy.lit, ...slits(-1)),
  shade: cut(leafy.shade, ...slits(1)),
});
const trunk = down(
  polygon([
    [TREE.x - 3.4, TREE.base + 8],
    [TREE.x - 1.6, TREE.base - 60],
    [TREE.x + 1.4, TREE.base - 60],
    [TREE.x + 3, TREE.base + 8],
  ]),
);

const line = rope([HOUSE.x + HOUSE.side - 1, 60], [TREE.x - 2, 34], 5);

/** Smoke on its way down, in loose clumps: a bright scrap in front of darker ones. */
const scrap = (x: number, y: number, width: number, seed: string) =>
  cloud({ x, y, width, height: width * 0.72, bumps: 6, seed });
const puffs = [
  {
    front: scrap(-4, 2, 21, "puff"),
    behind: scrap(8, -3.5, 15, "smoke"),
  },
  {
    front: scrap(4.5, 1, 20, "smoke"),
    behind: scrap(-8, -3, 16, "april"),
  },
  {
    front: scrap(-3, -2, 22, "april"),
    behind: scrap(9, 4, 16, "puff") + scrap(-9.5, 8, 9, "smoke"),
  },
];
const Smoke = () =>
  puffs.map(({ front, behind }, index) => (
    <span
      key={front}
      className="fools-puff"
      style={
        {
          left: `${(SMOKE.x / WIDTH) * 100}%`,
          top: `${(SMOKE.y / HEIGHT) * 100}%`,
          "--fools-way": index / puffs.length,
        } as CSSProperties
      }
    >
      <Paper viewBox="-18 -14 36 28">
        <Cast step={1}>
          <Sheet tone="haze" d={behind} />
        </Cast>
        <Cast step={2}>
          <Sheet tone="smoke" d={front} />
        </Cast>
      </Paper>
    </span>
  ));

const shirt = polygon([
  [-7, 0],
  [-3, 0],
  [0, 2.6],
  [3, 0],
  [7, 0],
  [13, 6],
  [9.6, 10],
  [7, 8],
  [7.6, 21],
  [-7.6, 21],
  [-7, 8],
  [-9.6, 10],
  [-13, 6],
]);
const sock = polygon(
  [
    [-2.4, 0],
    [2.6, 0],
    [2.8, 8],
    [7.4, 10.4],
    [6.6, 14],
    [-1.6, 13.4],
  ],
  1.2,
);

/** A pair, on one gust. The line climbs from the left one to the right one. */
const PAIR: readonly Point[] = [
  [-6.7, 2.3],
  [6.7, -2.1],
];
const socks = PAIR.map(([x, y]) => placed(sock, x, y)).join("");

/** Something on the line, with its pegs. */
function Washing({
  at,
  tone,
  d,
  pegs,
  swing,
}: {
  at: number;
  tone: string;
  d: string;
  pegs: readonly Point[];
  swing: number;
}) {
  const { x, y } = line.at(at);
  return (
    <Hanging x={x} y={y - 1} thread={0} swing={swing}>
      <Paper viewBox="-16 -5 32 28">
        <Cast step={2}>
          <Sheet tone={tone} d={d} />
          <Sheet
            tone="card"
            edge={0}
            d={pegs
              .map(([px, py]) =>
                polygon([
                  [px - 0.9, py - 2.4],
                  [px + 0.9, py - 2.4],
                  [px + 0.9, py + 3],
                  [px - 0.9, py + 3],
                ]),
              )
              .join("")}
          />
        </Cast>
      </Paper>
    </Hanging>
  );
}

/** In a chat it hangs from the panel's edge. On Home there is no edge up there, so it
 * brings a piece of ceiling along and hangs `low` enough to be seen. */
export function UpsideDownHill({ low }: { low: boolean }) {
  return (
    <MarginPiece
      side="right"
      anchor="top-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.6}
    >
      <span className="fools-ceiling" data-low={low || undefined}>
        <Glow
          color="var(--fools-coral)"
          x={27}
          y={25}
          size={250}
          strength={0.42}
        />
        <Smoke />
        <Paper
          grain
          className="fools-hill"
          viewBox={`0 ${-ABOVE} ${WIDTH} ${HEIGHT + ABOVE}`}
        >
          {/* Without it the grain cuts off the shadows below the lowest sheet. */}
          <path fill="none" d={`M0 ${-ABOVE}H${WIDTH}V${HEIGHT}H0Z`} />
          <Cast step={3}>
            <Sheet tone="card" d={trunk} />
            <Cast step={1}>
              <Fold tone="blade" {...crown} />
            </Cast>
          </Cast>
          <Cast step={3}>
            <Sheet tone="coral" d={parts.chimney} />
            <Fold tone="cream" {...parts.walls} />
            <Sheet tone="plum" edge={0.4} d={parts.door} />
            <Sheet tone="shine" edge={0} d={parts.pane} />
            <Sheet tone="cream" edge={0} d={parts.bars} />
            <Cast step={1}>
              <Fold tone="coral" {...parts.roof} />
            </Cast>
          </Cast>
          {low && (
            <Cast step={2}>
              <Sheet tone="card" d={tape(119, -4, 270, 9, 0)} />
            </Cast>
          )}
          <Cast step={3}>
            <Sheet tone="meadow" d={far} />
          </Cast>
          <Cast step={2}>
            <Sheet tone="grass" edge={0.5} d={near} />
          </Cast>
          <Cast step={1}>
            <Sheet
              tone="lemon"
              d={
                low
                  ? tape(27, 3, 36, 12, -52) + tape(212, 3, 34, 12, 50)
                  : tape(31, 21, 36, 12, -49) + tape(207, 19, 34, 12, 58)
              }
            />
          </Cast>
        </Paper>
        <Glow
          color="var(--fools-air)"
          x={((HOUSE.x - 16) / WIDTH) * 100}
          y={(50 / HEIGHT) * 100}
          size={90}
          strength={0.5}
        />
        <Paper viewBox={VIEW}>
          <Line tone="thread" width={0.9} d={line.d} />
        </Paper>
        <Washing at={0.255} tone="coral" d={socks} pegs={PAIR} swing={6} />
        <Washing
          at={0.64}
          tone="lemon"
          d={shirt}
          pegs={[
            [-5, 0],
            [5, 0],
          ]}
          swing={5}
        />
      </span>
    </MarginPiece>
  );
}
