// The answer to the moon: what was kept of the year dries on a hazel rod. Rowan, a
// plaited straw favour and maize, each on a cord of its own.
import {
  Cast,
  curve,
  Fold,
  Glow,
  Hanging,
  Line,
  leaf,
  MarginPiece,
  Paper,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import {
  along,
  berries,
  cob,
  ear,
  frame,
  husk,
  join,
  pinnate,
  plait,
  strip,
} from "./cuts";

// The rod ends well before the box: its light needs room to die away.
const [WIDTH, HEIGHT] = [262, 256];
const ROD = 56;

/** A hazel rod is never straight. */
const spine: readonly Point[] = [
  [7, ROD + 3],
  [48, ROD - 0.6],
  [98, ROD + 1.2],
  [150, ROD - 1.4],
  [186, ROD + 0.4],
  [219, ROD - 3.4],
];
const places = along(spine, 6);
const rod = strip(places, 6.8, 5);
const twig = (at: number, turn: number, length: number) => {
  const { x, y } = places[at];
  return leaf({ x, y, turn, length, width: 3.4, belly: 0.1 });
};
const twigs = join(twig(9, 42, 13), twig(27, 34, 10));
/** The cut end shows its pale wood. */
const cutEnd = polygon(
  [
    [5.6, ROD - 0.6],
    [8.6, ROD - 0.6],
    [8.6, ROD + 6.2],
    [5.6, ROD + 6.2],
  ],
  1.4,
);

/** The two cords of the rod, each wound three times around it. */
const cords = [33, 204];
const cord = cords.map((x) => `M${x} -2V${ROD - 2}`).join("");
const wound = cords
  .map((x) =>
    [-3.4, 0, 3.4]
      .map(
        (step) => `M${x + step - 1.2} ${ROD + 4}L${x + step + 1.2} ${ROD - 4}`,
      )
      .join(""),
  )
  .join("");

/** Where a thing is tied to the rod. */
const Knot = ({ x }: { x: number }) => (
  <Line
    tone="thread"
    width={1.4}
    d={`M${x - 2.4} ${ROD + 3.6}L${x - 0.4} ${ROD - 3.8}M${x + 0.6} ${ROD + 3.8}L${x + 2.4} ${ROD - 3.6}`}
  />
);

/** Berries hang in an umbel: every one has a stalk to the same knot. */
const umbel: readonly (readonly [number, number, number])[] = [
  [-16, 27, 3.5],
  [-9.4, 23.6, 3.4],
  [-2.2, 22, 3.5],
  [5.4, 22.6, 3.4],
  [12.6, 25.4, 3.6],
  [18, 30.6, 3.3],
  [-19, 34, 3.4],
  [-12, 31.4, 3.7],
  [-4.6, 29.8, 3.6],
  [3.2, 30.2, 3.7],
  [10.8, 33.4, 3.5],
  [-13.6, 39.4, 3.5],
  [-6, 38, 3.8],
  [2.2, 38.4, 3.6],
  [9.4, 41.2, 3.4],
  [-7, 45.8, 3.4],
  [1.2, 46.4, 3.5],
];
const umbelStalks = [0, 2, 3, 5, 6, 11, 14, 16]
  .map((index) => umbel[index])
  .map(
    ([x, y]) =>
      `M0 9Q${(x * 0.42).toFixed(2)} ${(9 + (y - 9) * 0.42).toFixed(2)} ${x} ${y - 1.6}`,
  )
  .join("");
/** What is left of the blossom at the foot of each berry. */
const calyx = berries(umbel.map(([x, y, r]) => [x + 0.5, y + r * 0.42, 0.62]));
const back = umbel.filter((_, index) => index < 6);
const front = umbel.filter((_, index) => index >= 6);
const rowanLeaf = pinnate(
  { x: -1, y: 5, turn: 214 },
  { length: 47, nod: -22, leaflet: 16 },
);
const rowanTurned = pinnate(
  { x: 1, y: 5, turn: 140 },
  { length: 43, nod: 24, leaflet: 15 },
);
const rowanSmall = pinnate(
  { x: 0, y: 6, turn: 176 },
  { length: 47, nod: 10, pairs: 5, leaflet: 14 },
);

const Rowan = () => (
  <Hanging x={55} y={ROD + 2} thread={15} swing={2.2}>
    <Paper viewBox="-50 -4 96 76">
      <Cast step={2}>
        <Fold tone="oak" {...rowanSmall.leaflets} />
        <Sheet tone="twig" edge={0} d={rowanSmall.rib} />
      </Cast>
      <Cast step={2}>
        <Fold tone="olive" {...rowanLeaf.leaflets} />
        <Sheet tone="twig" edge={0} d={rowanLeaf.rib} />
      </Cast>
      <Cast step={2}>
        <Fold tone="ember" {...rowanTurned.leaflets} />
        <Sheet tone="twig" edge={0} d={rowanTurned.rib} />
      </Cast>
      <Cast step={2}>
        <Line tone="twig" width={0.9} d={umbelStalks} />
        <Line tone="twig" width={2} d="M0 -1V9" />
      </Cast>
      <Cast step={2}>
        {back.map((berry) => (
          <Sheet key={berry[0]} tone="berry" d={berries([berry])} />
        ))}
      </Cast>
      <Cast step={2}>
        {front.map((berry) => (
          <Sheet key={berry[0]} tone="berry" d={berries([berry])} />
        ))}
        <Sheet tone="twig" edge={0} d={calyx} />
      </Cast>
    </Paper>
  </Hanging>
);

/** The loop runs from the knot over the top and back, and its ends cross. */
const loop = plait(
  [
    [7, 77],
    [1, 66],
    [-13, 53],
    [-24, 35],
    [-22, 15],
    [-10, 3.6],
    [0, 1.4],
    [10, 3.6],
    [22, 15],
    [24, 35],
    [13, 53],
    [-1, 66],
    [-7, 77],
  ],
  9.4,
  5.6,
);
const bow = join(
  leaf({ x: 0, y: 65, turn: -66, length: 21, width: 13, belly: 0.62 }),
  leaf({ x: 0, y: 65, turn: 66, length: 20, width: 13, belly: 0.62 }),
);
const tail = (side: number, length: number) => {
  const p = frame({ x: side * 1.5, y: 65, turn: 180 - side * 20 });
  return polygon([
    p(0, -1.6),
    p(length, -3),
    p(length - 4, 0),
    p(length, 3),
    p(0, 1.6),
  ]);
};
const hung = [-19, 17, -2].map((turn, index) =>
  ear(
    { x: turn * 0.1, y: 3 + index, turn: 180 - turn },
    { length: [43, 41, 49][index], nod: turn * -0.4, awn: 0.36 },
  ),
);

const Favour = () => (
  <Hanging x={121} y={ROD + 2} thread={27} swing={1.6}>
    <Paper viewBox="-32 -4 64 98">
      <Cast step={2}>
        <Sheet tone="straw" edge={0} d={loop.back} />
        <Fold tone="plait" lit={loop.lit} shade={loop.shade} />
      </Cast>
    </Paper>
    <Hanging x={0} y={64} thread={0} swing={1.8}>
      <Paper viewBox="-30 -4 60 72">
        <Cast step={2}>
          {hung.map(({ grains, awns, core }) => (
            <Cast key={core} step={1}>
              <Line tone="wheat" width={0.6} d={awns} />
              <Sheet tone="straw" d={core} />
              <Fold tone="wheat" {...grains} />
            </Cast>
          ))}
        </Cast>
      </Paper>
    </Hanging>
    <Paper viewBox="-32 -4 64 98">
      <Cast step={2}>
        <Sheet tone="apple" d={tail(-1, 25)} />
        <Sheet tone="apple" d={tail(1, 21)} />
        <Fold tone="apple" {...bow} />
        <Cast step={1}>
          <Sheet
            tone="apple"
            d={polygon(
              [
                [-3.2, 61.4],
                [3.2, 61.4],
                [3.6, 68.6],
                [-3.6, 68.6],
              ],
              1.4,
            )}
          />
        </Cast>
      </Cast>
    </Paper>
  </Hanging>
);

const cobs = [
  {
    cut: cob({
      x: 9,
      y: 16,
      turn: -13,
      length: 61,
      width: 19,
      seed: "maize-far",
    }),
    tone: "ember",
  },
  {
    cut: cob({
      x: -5,
      y: 17,
      turn: 9,
      length: 66,
      width: 21,
      rows: 13,
      seed: "maize-near",
    }),
    tone: "maize",
  },
];
/** The husks are pulled up and tied, and they flare. */
const shucksBehind = [
  husk({ x: 5, y: 17, turn: 62 }, { length: 35, width: 12, nod: 46 }),
  husk({ x: -3, y: 17, turn: -58 }, { length: 37, width: 12, nod: -44 }),
  husk({ x: 2, y: 18, turn: 24 }, { length: 27, width: 11, nod: 30 }),
];
const shucksInFront = [
  husk({ x: 8, y: 15, turn: 118 }, { length: 33, width: 11, nod: 38 }),
  husk({ x: -7, y: 15, turn: -128 }, { length: 32, width: 12, nod: -30 }),
  husk({ x: 1, y: 13, turn: 176 }, { length: 25, width: 12, nod: 8 }),
];
const tie = curve([
  [-9, 13],
  [0, 16],
  [9.4, 13.4],
]);

const Maize = () => (
  <Hanging x={179} y={ROD + 2} thread={9} swing={1.9}>
    <Paper viewBox="-42 -14 86 104">
      <Cast step={2}>
        {shucksBehind.map((cut) => (
          <Fold key={cut.lit} tone="shuck" {...cut} />
        ))}
      </Cast>
      <Cast step={1}>
        <Line tone="thread" width={1.3} d="M0 -1V15" />
      </Cast>
      {cobs.map(({ cut: { core, grains, odd }, tone }) => (
        <Cast key={tone} step={2}>
          <Sheet tone="cob" edge={0} d={core} />
          <Sheet tone={tone} edge={0.35} d={grains} />
          <Sheet
            tone={tone === "maize" ? "ember" : "berry"}
            edge={0.35}
            d={odd}
          />
        </Cast>
      ))}
      <Cast step={2}>
        {shucksInFront.map((cut) => (
          <Fold key={cut.lit} tone="shuck" {...cut} />
        ))}
        <Line tone="thread" width={1.6} d={tie} />
      </Cast>
    </Paper>
  </Hanging>
);

export const Rail = () => (
  <span className="harvest-beside">
    <MarginPiece
      side="right"
      anchor="top-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.58}
    >
      <Glow
        color="var(--harvest-ember)"
        x={47}
        y={51}
        size={[276, 330]}
        strength={0.6}
      />
      <Paper grain viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
        <Cast step={2}>
          <Line tone="thread" width={1.1} d={cord} />
        </Cast>
        <Cast step={3}>
          <Fold tone="twig" {...twigs} />
          <Sheet tone="twig" d={rod} />
          <Sheet tone="shuck" edge={0} d={cutEnd} />
          <Line tone="thread" width={1.3} d={wound} />
          {[55, 121, 179].map((x) => (
            <Knot key={x} x={x} />
          ))}
        </Cast>
      </Paper>
      <Maize />
      <Favour />
      <Rowan />
    </MarginPiece>
  </span>
);
