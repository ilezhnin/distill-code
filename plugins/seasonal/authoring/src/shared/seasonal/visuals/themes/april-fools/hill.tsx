// The answer: a hill with a house that somebody taped to the ceiling. Its smoke
// falls, and only the washing knows where down is.
import {
  Cast,
  cut,
  Firelight,
  Fold,
  type Folded,
  Glow,
  Hanging,
  Line,
  leaf,
  MarginPiece,
  Paper,
  Pivot,
  type Point,
  polygon,
  rope,
  Sheet,
  Smoke,
} from "../../kit";
import { between, peeling, placed, tape, turf, upsideDown } from "./shapes";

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
    /** The glass between the bars. */
    glass: down(
      [-23, -16.9]
        .flatMap((dx) => [11, 18.1].map((dy) => box(dx, dy, 4.9, 5.9)))
        .join(""),
    ),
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

/** Smoke like any other, only that it was turned over with the house: it falls. The wind
 * takes it to the same side as everything else. */
const FallingSmoke = () => (
  <Pivot {...SMOKE} className="fools-over">
    <Smoke x={0} y={0} rise={82} drift={18} size={15} />
  </Pivot>
);

/** The strips that hold the hill. One end of the right one has come off. */
const strips = {
  chat: {
    left: tape(31, 21, 36, 12, -49),
    right: peeling(207, 19, 34, 12, 58, { side: 1, loose: 13 }),
  },
  home: {
    left: tape(27, 3, 36, 12, -52),
    right: peeling(212, 3, 34, 12, 50, { side: 1, loose: 13 }),
  },
};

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
  sway,
}: {
  at: number;
  tone: string;
  d: string;
  pegs: readonly Point[];
  sway: number;
}) {
  const { x, y } = line.at(at);
  return (
    <Hanging x={x} y={y - 1} thread={0} swing={7} sway={sway}>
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
  const { left, right } = strips[low ? "home" : "chat"];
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
        <FallingSmoke />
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
            <Sheet tone="unlit" edge={0} d={parts.pane} />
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
            <Sheet tone="lemon" d={left + right.still} />
          </Cast>
        </Paper>
        <Hanging
          x={right.crease[0]}
          y={right.crease[1]}
          thread={0}
          swing={7}
          sway={9.5}
        >
          <Paper viewBox="-8 -8 24 24">
            <Cast step={2}>
              <Sheet tone="lemon" d={right.end} />
            </Cast>
          </Paper>
        </Hanging>
        {/* Somebody is at home. */}
        <Firelight room="ceiling">
          <Paper viewBox={VIEW}>
            <Sheet tone="shine" edge={0} d={parts.glass} />
          </Paper>
          <Glow
            color="var(--fools-air)"
            x={((HOUSE.x - 16) / WIDTH) * 100}
            y={(50 / HEIGHT) * 100}
            size={90}
            strength={0.5}
          />
        </Firelight>
        <Paper viewBox={VIEW}>
          <Line tone="thread" width={0.9} d={line.d} />
        </Paper>
        <Washing at={0.255} tone="coral" d={socks} pegs={PAIR} sway={7.4} />
        <Washing
          at={0.64}
          tone="lemon"
          d={shirt}
          pegs={[
            [-5, 0],
            [5, 0],
          ]}
          sway={5.4}
        />
      </span>
    </MarginPiece>
  );
}
