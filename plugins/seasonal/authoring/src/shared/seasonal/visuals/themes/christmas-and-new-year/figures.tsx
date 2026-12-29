// What a stage sets on the chat's edge and hangs from it: candles for advent, presents,
// a small tree, an hourglass between rockets, two glasses, a sled. Nothing is higher
// than 18 px, so each thing is a silhouette first.
import {
  Cast,
  cut,
  disc,
  Flame,
  Fold,
  fir,
  frame,
  Hanging,
  halves,
  hill,
  Line,
  Paper,
  type Point,
  polygon,
  rope,
  Sheet,
  star,
  strip,
  trace,
} from "../../kit";
import { Present } from "./gifts";
import { Berries, Sprig } from "./green";
import { Bloom } from "./light";
import { box } from "./shapes";

/* ------------------------------ on the edge ------------------------------ */

/** One candle for each Sunday of advent. The first two burn, so they are shorter. */
const ADVENT = [
  { x: 214, top: -13.4, lit: false },
  { x: 223.6, top: -12.2, lit: false },
  { x: 232.6, top: -9, lit: true },
  { x: 242.2, top: -7, lit: true },
];
export const Advent = () => (
  <>
    <Cast step={1}>
      <Sprig x={218} y={-1.4} turn={-79} length={22} />
      <Sprig x={238} y={-1.4} turn={78} length={25} />
    </Cast>
    {ADVENT.map(({ x, top }) => (
      <Cast key={x} step={1}>
        <Line tone="wick" width={0.8} d={`M${x} ${top}L${x} ${top - 1.4}`} />
        <Sheet tone="candle" d={box(x - 2.3, top, 4.6, -1 - top, 0.7)} />
        <Sheet
          tone="gold"
          edge={0.3}
          d={polygon([
            [x - 3.5, -2.2],
            [x + 3.5, -2.2],
            [x + 2.5, 0.4],
            [x - 2.5, 0.4],
          ])}
        />
      </Cast>
    ))}
    <Cast step={1}>
      <Sprig x={229} y={1} turn={-58} length={13} />
      <Sprig x={227} y={1} turn={60} length={14} />
    </Cast>
    <Berries
      at={[
        [226, -1.6, 1.9],
        [230.2, -1.2, 1.7],
      ]}
    />
  </>
);

export const AdventFlames = () =>
  ADVENT.filter(({ lit }) => lit).map(({ x, top }) => (
    <Flame key={x} x={x} y={top - 0.4} height={5.6}>
      <Bloom
        color="var(--christmas-flame)"
        strength={0.8}
        r={[8, 6.4]}
        at={[[0, -2.2]]}
      />
    </Flame>
  ));

export const Presents = () => (
  <>
    <Present
      x={214}
      base={0}
      width={14}
      height={9.4}
      tone="ice"
      ribbon="berry"
    />
    <Present
      x={243}
      base={0}
      width={12.4}
      height={8}
      tone="gold"
      ribbon="teal"
    />
    <Present
      x={228.6}
      base={0.4}
      width={14.6}
      height={12.6}
      tone="berry"
      ribbon="gold"
    />
  </>
);

/** A cane with a hook towards `side`, with its stripes. */
function Cane({ x, side }: { x: number; side: 1 | -1 }) {
  const places = trace(
    [
      [x, 1],
      [x, -4],
      [x, -8.4],
      [x + side * 0.9, -10.9],
      [x + side * 3, -11.6],
      [x + side * 4.9, -10.4],
      [x + side * 5.2, -8.2],
    ],
    0.9,
  );
  const stripes = places
    .filter((_, index) => index % 3 === 1)
    .map(({ x: left, y, turn }) => {
      const p = frame(left, y, turn);
      return polygon([
        p(-0.9, -1.25),
        p(-0.1, 1.25),
        p(0.9, 1.25),
        p(0.1, -1.25),
      ]);
    });
  return (
    <Cast step={1}>
      <Sheet tone="flake" d={strip(places, 2.5)} />
      <Sheet tone="berry" edge={0} d={stripes.join("")} />
    </Cast>
  );
}

const SMALL_TREE = { x: 229, base: 1, width: 13.6, height: 15.6 };
export const DressedTree = () => {
  const { x } = SMALL_TREE;
  return (
    <>
      <Cane x={214.6} side={1} />
      <Cane x={243.8} side={-1} />
      <Cast step={1}>
        <Sheet tone="fir" d={fir({ ...SMALL_TREE, tiers: 3 })} />
      </Cast>
      <Bloom
        color="var(--christmas-pane)"
        strength={0.7}
        r={3.6}
        at={[
          [x - 1.4, -9.2],
          [x + 2.8, -5.8],
          [x - 3.9, -3.8],
        ]}
      />
      <Sheet
        tone="pinhole"
        edge={0}
        d={
          disc(x - 1.4, -9.2, 0.7) +
          disc(x + 2.8, -5.8, 0.7) +
          disc(x - 3.9, -3.8, 0.7)
        }
      />
      <Sheet
        tone="berry"
        edge={0}
        d={disc(x + 1.2, -7.8, 1) + disc(x - 0.2, -3.6, 1.1)}
      />
      <Sheet
        tone="ice"
        edge={0}
        d={disc(x - 2.6, -6, 0.95) + disc(x + 4.4, -3.4, 0.95)}
      />
      <Cast step={1}>
        <Fold
          tone="gold"
          edge={0.3}
          {...star({ x, y: -14.6, r: 3.3, inner: 0.46 })}
        />
      </Cast>
    </>
  );
};

/** A rocket in the snow, leaning by `turn`. */
function Rocket({ x, turn, tone }: { x: number; turn: number; tone: string }) {
  const p = frame(x, 1, turn);
  const line = (points: readonly Point[]) =>
    polygon(points.map(([along, across]) => p(along, across)));
  return (
    <Cast step={1}>
      <Sheet
        tone="wood"
        edge={0}
        d={line([
          [0, 0.2],
          [11, 0.2],
          [11, 1.4],
          [0, 1.4],
        ])}
      />
      <Sheet
        tone={tone}
        d={line([
          [6, -2.2],
          [13.4, -2.2],
          [13.4, 2.2],
          [6, 2.2],
        ])}
      />
      <Sheet
        tone="gold"
        edge={0}
        d={line([
          [8, -2.2],
          [9.6, -2.2],
          [9.6, 2.2],
          [8, 2.2],
        ])}
      />
      <Fold
        tone="gold"
        edge={0.3}
        {...halves(
          turn,
          line([
            [13, 0],
            [13, -3],
            [17.8, 0],
          ]),
          line([
            [13, 0],
            [17.8, 0],
            [13, 3],
          ]),
        )}
      />
    </Cast>
  );
}

const GLASS = { x: 229, top: -15.4, foot: -0.6, half: 4.3 };
export const Hourglass = () => {
  const { x, top, foot, half } = GLASS;
  const waist = (top + foot) / 2;
  const bulb = polygon([
    [x - half, top + 1, 0.6],
    [x + half, top + 1, 0.6],
    [x + half * 0.86, waist - 3, 2],
    [x + 0.7, waist, 0.6],
    [x + half * 0.86, waist + 3, 2],
    [x + half, foot - 1, 0.6],
    [x - half, foot - 1, 0.6],
    [x - half * 0.86, waist + 3, 2],
    [x - 0.7, waist, 0.6],
    [x - half * 0.86, waist - 3, 2],
  ]);
  return (
    <>
      <Rocket x={211} turn={-9} tone="berry" />
      <Rocket x={246.6} turn={8} tone="teal" />
      <Cast step={1}>
        <Sheet tone="glass" d={bulb} />
        <Sheet
          tone="gold"
          edge={0}
          d={
            polygon([
              [x - 2.4, waist - 2.6],
              [x + 2.4, waist - 2.6],
              [x + 0.5, waist],
              [x - 0.5, waist],
            ]) +
            box(x - 0.35, waist - 0.4, 0.7, 4.4) +
            polygon([
              [x, waist + 2.6],
              [x + 3.4, foot - 1.2],
              [x - 3.4, foot - 1.2],
            ])
          }
        />
        <Sheet
          tone="gold-back"
          edge={0.3}
          d={
            box(x - half - 1.1, top, half * 2 + 2.2, 1.9, 0.5) +
            box(x - half - 1.1, foot - 1.5, half * 2 + 2.2, 1.9, 0.5) +
            box(x - half - 0.7, top + 1.6, 0.9, foot - top - 2.8) +
            box(x + half - 0.2, top + 1.6, 0.9, foot - top - 2.8)
          }
        />
      </Cast>
    </>
  );
};

/** A flute of sparkling wine that leans to its neighbour. */
function Flute({ x, turn }: { x: number; turn: number }) {
  const p = frame(x, -2.2, turn);
  const line = (points: readonly (readonly [number, number, number?])[]) =>
    polygon(
      points.map(
        ([along, across, round]) => [...p(along, across), round ?? 0] as const,
      ),
    );
  return (
    <Cast step={1}>
      <Sheet
        tone="glass"
        d={
          line([
            [0, -3, 0.4],
            [1, -2.4, 0.4],
            [1.2, 2.4, 0.4],
            [0, 3, 0.4],
          ]) +
          line([
            [0.8, -0.5],
            [5.4, -0.5],
            [5.4, 0.5],
            [0.8, 0.5],
          ])
        }
      />
      <Sheet
        tone="glass"
        d={line([
          [4.8, 0, 1],
          [6.8, -2.2, 1.4],
          [12.6, -2.5, 0.2],
          [12.6, 2.5, 0.2],
          [6.8, 2.2, 1.4],
        ])}
      />
      <Sheet
        tone="gold"
        edge={0}
        d={line([
          [5.5, 0, 1],
          [7.2, -1.6, 1.2],
          [10.7, -1.8, 0],
          [10.7, 1.8, 0],
          [7.2, 1.6, 1.2],
        ])}
      />
    </Cast>
  );
}

export const Toast = () => {
  const spark = frame(229, -14.6, 0);
  return (
    <>
      <Bloom
        color="var(--christmas-burst-gold)"
        strength={0.8}
        r={[13, 8]}
        at={[[229, -10]]}
      />
      <Flute x={223} turn={15} />
      <Flute x={235} turn={-15} />
      <Sheet
        tone="gold"
        edge={0}
        d={[-46, 0, 44]
          .map((turn) => {
            const p = frame(...spark(0, 0), turn);
            return polygon([p(0.9, 0), p(1.9, -0.55), p(3.4, 0), p(1.9, 0.55)]);
          })
          .join("")}
      />
      <Sheet
        tone="berry"
        edge={0}
        d={box(209.6, -4.2, 2.4, 1.5) + box(246, -3.4, 2.2, 1.4)}
      />
      <Sheet
        tone="teal"
        edge={0}
        d={box(214, -3.6, 2, 1.4) + box(250.6, -2.8, 1.9, 1.3)}
      />
    </>
  );
};

/** A sled that waits in the snow, and a lantern beside it. */
export const Sled = () => {
  const runner = trace(
    [
      [204, -2.6],
      [214, -2.4],
      [226, -2.8],
      [231.6, -4.8],
      [233, -8.6],
      [230.4, -11],
      [227.8, -9.6],
    ],
    1.4,
  );
  return (
    <>
      <Line
        tone="thread"
        width={0.7}
        d="M232 -9.6C238 -9.4 238 -4 243.6 -2.6"
      />
      <Cast step={1}>
        <Sheet
          tone="wood"
          edge={0}
          d={
            box(208.4, -8.4, 1.4, 5.8) +
            box(216, -8.4, 1.4, 5.8) +
            box(223, -8.4, 1.4, 5.8)
          }
        />
        <Sheet tone="berry" edge={0.4} d={strip(runner, 1.7)} />
        <Sheet tone="wood" d={box(204.6, -10.2, 23, 2.2, 0.5)} />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="snow"
          edge={0.3}
          d={hill(
            [
              [204.8, -10],
              [207, -12.2],
              [212, -13.4],
              [218, -12.6],
              [223.4, -12.8],
              [227, -10],
            ],
            -9.6,
          )}
        />
      </Cast>
      <Bloom
        color="var(--christmas-pane)"
        strength={0.8}
        r={[13, 10]}
        at={[[251, -8]]}
      />
      <Lantern {...LANTERN} />
    </>
  );
};
const LANTERN = { x: 251, top: -16.8 } as const;
export const SledFlame = () => <LanternFlame {...LANTERN} />;

interface LanternProps {
  readonly x: number;
  readonly top: number;
}
/** What burns in a Lantern at the same place. */
export const LanternFlame = ({ x, top }: LanternProps) => (
  <Flame x={x} y={top + 12} height={5.8} tone="window">
    <Bloom
      color="var(--christmas-flame)"
      strength={0.75}
      r={[10, 8]}
      at={[[0, -2.4]]}
    />
  </Flame>
);

/** A lantern, 14 px from the ring at `top` to its foot. Its pane is dark enough for the
 * flame to show. */
export function Lantern({ x, top }: LanternProps) {
  return (
    <Cast step={1}>
      <Line
        tone="thread"
        width={0.8}
        d={`M${x - 1.6} ${top + 2.2}C${x - 2} ${top - 0.4} ${x + 2} ${top - 0.4} ${x + 1.6} ${top + 2.2}`}
      />
      <Sheet tone="gold-back" edge={0} d={box(x - 3, top + 4.4, 6, 8.2)} />
      <Sheet
        tone="spire"
        edge={0.3}
        d={
          polygon([
            [x - 1.4, top + 1.8],
            [x + 1.4, top + 1.8],
            [x + 4.2, top + 4.8],
            [x - 4.2, top + 4.8],
          ]) +
          box(x - 3.8, top + 12.2, 7.6, 1.8) +
          cut(
            box(x - 3.6, top + 4.4, 7.2, 8.4),
            box(x - 2.7, top + 4.8, 5.4, 7.6),
          )
        }
      />
    </Cast>
  );
}

/* ------------------------------ from the edge ------------------------------ */

/** A knot of ribbon where something is tied to the edge. */
const Tie = ({ x }: { x: number }) => (
  <Sheet tone="gold" edge={0} d={disc(x, 0.8, 1.5)} />
);

const WIRE = [
  rope([318, 0.6], [372, 0.6], 6.4),
  rope([372, 0.6], [438, 0.6], 7.4),
];
const BULBS = [
  ["gold", WIRE[0].at(0.17)],
  ["berry", WIRE[0].at(0.39)],
  ["teal", WIRE[0].at(0.62)],
  ["gold", WIRE[0].at(0.84)],
  ["berry", WIRE[1].at(0.16)],
  ["gold", WIRE[1].at(0.39)],
  ["ice", WIRE[1].at(0.61)],
  ["berry", WIRE[1].at(0.84)],
] as const;
/** A string of small lights. */
export const LightWire = () => (
  <>
    <Line tone="wire" width={0.9} d={WIRE.map(({ d }) => d).join("")} />
    <Tie x={318} />
    <Tie x={372} />
    <Tie x={438} />
  </>
);
export const Lights = () =>
  BULBS.map(([tone, { x, y }]) => (
    <Hanging key={x} x={x} y={y} thread={0} swing={11} sway={11.5}>
      <Paper viewBox="-4 -1 8 10">
        <Bloom
          color="var(--christmas-pane)"
          strength={0.62}
          r={8}
          at={[[0, 4.4]]}
        />
        <Cast step={1}>
          <Sheet
            tone={tone}
            edge={0.3}
            d={polygon([
              [-1.3, 1.4, 0.6],
              [1.3, 1.4, 0.6],
              [2.3, 4.4, 1.6],
              [0, 7.6, 0.8],
              [-2.3, 4.4, 1.6],
            ])}
          />
          <Sheet tone="wire" edge={0} d={box(-1.2, -0.5, 2.4, 2.2, 0.4)} />
        </Cast>
      </Paper>
    </Hanging>
  ));

/** Two cones on a sprig. */
export const ConeTwig = () => (
  <>
    <Cast step={1}>
      <Sprig x={341} y={0.6} turn={104} length={24} />
      <Sprig x={341} y={0.6} turn={-103} length={21} />
      <Sprig x={341} y={0} turn={132} length={15} />
    </Cast>
    <Berries
      at={[
        [339.6, 1.6, 1.9],
        [343, 0.8, 1.6],
      ]}
    />
  </>
);
export const Cones = () =>
  [
    { x: 334.6, top: 1.4, long: 11.6 },
    { x: 346.4, top: 0.8, long: 9.6 },
  ].map(({ x, top, long }) => (
    <Hanging key={x} x={x} thread={top} swing={9} sway={7.4}>
      <Paper viewBox={`-4 -1 8 ${long + 2}`}>
        <Cast step={1}>
          <Sheet
            tone="cone"
            d={polygon([
              [-1.4, 0, 1],
              [1.4, 0, 1],
              [3.6, long * 0.42, 2.4],
              [0, long, 1.4],
              [-3.6, long * 0.42, 2.4],
            ])}
          />
          <Line
            tone="cone-cut"
            width={0.75}
            d={[0.26, 0.48, 0.7]
              .map((share, index) => {
                const [y, half] = [long * share, [2.7, 3.1, 1.9][index]];
                return `M${-half} ${y - 0.7}Q${-half / 2} ${y + 1.4} 0 ${y - 0.4}Q${half / 2} ${y + 1.4} ${half} ${y - 0.7}`;
              })
              .join("")}
          />
        </Cast>
      </Paper>
    </Hanging>
  ));

/** Glass balls at the end of a sprig. */
export const BaubleTwig = () => (
  <Cast step={1}>
    <Sprig x={347} y={0.4} turn={102} length={26} />
    <Sprig x={347} y={0.4} turn={-102} length={23} />
  </Cast>
);
export const Baubles = () =>
  (
    [
      ["berry", 334.6, 5.4, 4.3],
      ["gold", 347.4, 7.6, 4],
      ["ice", 359.4, 4.8, 3.6],
    ] as const
  ).map(([tone, x, drop, r]) => (
    <Hanging key={tone} x={x} thread={drop} swing={8} sway={7.4}>
      <Paper viewBox={`${-r - 1} -2 ${r * 2 + 2} ${r * 2 + 4}`}>
        <Cast step={1}>
          <Sheet tone="gold-back" edge={0} d={box(-1.1, -1.2, 2.2, 1.8)} />
          <Sheet tone={tone} edge={0.4} d={disc(0, r, r)} />
          <Sheet
            tone="pinhole"
            edge={0}
            d={disc(-r * 0.36, r * 0.62, r * 0.17, r * 0.24)}
          />
        </Cast>
      </Paper>
    </Hanging>
  ));

const FLAGS = rope([318, 0.4], [424, 0.4], 7);
/** Paper flags for the last night of the year. */
export const FlagLine = () => (
  <>
    <Line tone="thread" width={0.9} d={FLAGS.d} />
    <Tie x={318} />
    <Tie x={424} />
  </>
);
/** Neighbours are blown about together, or each flag would be a layer of its own. */
const FLAG_GROUPS = [
  ["berry", "gold"],
  ["night", "ice"],
  ["gold", "berry"],
  ["teal"],
] as const;
export const Flags = () => {
  let order = 0;
  return FLAG_GROUPS.map((tones) => {
    const first = order;
    order += tones.length;
    const middle = FLAGS.at((first + tones.length / 2 + 0.12) / 7.24);
    return (
      <Hanging
        key={first}
        x={middle.x}
        y={middle.y}
        thread={0}
        swing={9}
        // One flag is shorter than a pair: it sways wider, so that its foot goes as far.
        sway={tones.length > 1 ? 6.3 : 10}
      >
        <Paper viewBox={`${-tones.length * 7} -3 ${tones.length * 14} 14`}>
          <Cast step={1}>
            {tones.map((tone, index) => {
              const place = FLAGS.at((first + index + 0.62) / 7.24);
              const [x, y] = [place.x - middle.x, place.y - middle.y];
              const slope = 0.5 - (first + index + 0.5) / 7;
              return (
                <Fold
                  key={x}
                  tone={tone}
                  edge={0.3}
                  lit={polygon([
                    [x - 5, y - slope * 2],
                    [x, y],
                    [x, y + 8.8],
                  ])}
                  shade={polygon([
                    [x, y],
                    [x + 5, y + slope * 2],
                    [x, y + 8.8],
                  ])}
                />
              );
            })}
          </Cast>
        </Paper>
      </Hanging>
    );
  });
};
