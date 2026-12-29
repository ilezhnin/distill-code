// The corner that the pumpkin lights: a mound with gourds under an old tree, and a
// lane with a crooked fence that leads out of the dark towards it.
import { type ReactNode, useId } from "react";
import {
  Cast,
  disc,
  Firelight,
  Fold,
  Glow,
  grass,
  Hanging,
  hill,
  Lamp,
  Line,
  MarginPiece,
  Paper,
  type Point,
  Sheet,
  trace,
} from "../../kit";
import { Sleeper } from "./bats";
import { Embers } from "./embers";
import { Bottle, Ghost } from "./gourds";
import { JackFire, JackHoles, JackShell } from "./jack";
import { headstone, maple, pickets } from "./shapes";
import { TREE, TWIGS } from "./tree";

/** The set is a square. Its floor is the edge of the panel. */
const SIZE = 300;
const FLOOR = SIZE + 2;
/** The middle of the pumpkin, and its flame. */
const JACK: Point = [120, 208];
const FLAME: Point = [114, 236];

const back = hill(
  [
    [-4, 294],
    [30, 274],
    [100, 262],
    [180, 252],
    [250, 246],
    [304, 238],
  ],
  FLOOR,
);
const crest: readonly Point[] = [
  [-30, FLOOR],
  [-4, 292],
  [30, 279],
  [80, 268],
  [140, 262],
  [210, 258],
  [262, 252],
  [304, 244],
];
const front = hill(crest, FLOOR);
/** The air above the front of the mound: the bloom of the flame ends on its crest. */
const AIR = `polygon(${[
  { x: SIZE + 4, y: -80 },
  { x: -80, y: -80 },
  { x: -80, y: FLOOR },
  ...trace(crest, 8),
]
  .map(({ x, y }) =>
    [x, y].map((px) => `${((px / SIZE) * 100).toFixed(2)}%`).join(" "),
  )
  .join(", ")})`;
const weeds = [
  grass({ x: 270, base: 253, width: 26, height: 21, blades: 6, thick: 2.2 }),
  grass({ x: 238, base: 257, width: 15, height: 11, blades: 4, thick: 2 }),
  grass({
    x: 5,
    base: 289,
    width: 22,
    height: 16,
    blades: 5,
    thick: 2.2,
    lean: -0.3,
  }),
].join("");
const fallen = [
  { tone: "amber", cut: maple(9, 160, 281, 62, 0.55) },
  { tone: "brick", cut: maple(8, 181, 290, -40, 0.5) },
  { tone: "plum", cut: maple(8, 252, 274, 110, 0.55) },
  { tone: "amber", cut: maple(7, 78, 293, -75, 0.5) },
];

/** Light that lies on the ground: a disc seen from the side. */
const Pool = ({ tone, r }: { tone: string; r: number }) => (
  <g transform="translate(112 281) scale(1 0.2)">
    <Sheet tone={tone} edge={0} lamp={[0, 0, r]} d={disc(0, 0, r * 0.98)} />
  </g>
);

function On({ sheet, children }: { sheet: string; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <clipPath id={id}>
        <path d={sheet} />
      </clipPath>
      <g clipPath={`url(#${id})`}>{children}</g>
    </>
  );
}

/** What the lamp finds of a dark shape: an edge that dies away with the distance. */
const Glint = ({ d, x, y }: { d: string; x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <Sheet tone="glint" edge={0} lamp={[...FLAME, 300]} d={d} />
  </g>
);

/** The ends of the old limbs, behind the wood that they grow from. */
const Twigs = () =>
  TWIGS.map(({ x, y, d }) => (
    <Hanging key={d} x={x} y={y} thread={0} tone="web" swing={-3} sway={2.2}>
      <Paper grain viewBox="-56 -72 112 84">
        <g transform="translate(-1.2 0.9)">
          <Sheet
            tone="glint"
            edge={0}
            lamp={[FLAME[0] - x, FLAME[1] - y, 300]}
            d={d}
          />
        </g>
        <Cast step={2}>
          {/* The light of the room falls on them as on the rest of the tree. */}
          <Sheet tone="bark" edge={0} lamp={[126 - x, 32 - y, 300]} d={d} />
        </Cast>
      </Paper>
    </Hanging>
  ));

/** All that the flame of the pumpkin lights: its face, the air and the ground. */
const JackLight = () => (
  <Firelight flame="jack">
    <Paper viewBox={`0 0 ${SIZE} ${SIZE}`}>
      <g transform={`translate(${JACK[0]} ${JACK[1]})`}>
        <JackFire />
      </g>
    </Paper>
    <span className="halloween-air" style={{ clipPath: AIR }}>
      <Glow
        color="var(--halloween-bloom)"
        x={38}
        y={80}
        size={180}
        strength={0.55}
      />
    </span>
    <Paper grain viewBox={`0 0 ${SIZE} ${SIZE}`}>
      <On sheet={front}>
        <Pool tone="pool3" r={190} />
        <Pool tone="pool2" r={130} />
        <Pool tone="pool1" r={72} />
      </On>
    </Paper>
  </Firelight>
);

const Mound = () => (
  <>
    <Twigs />
    <Paper grain viewBox={`0 0 ${SIZE} ${SIZE}`}>
      <Glint d={TREE} x={-1.2} y={0.9} />
      <Cast step={2}>
        <Sheet tone="bark" edge={0} d={TREE} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="soil2" lamp={[...FLAME, 250]} d={back} />
      </Cast>
      <g transform={`translate(${JACK[0]} ${JACK[1]})`}>
        <JackShell />
      </g>
    </Paper>
    <Hanging x={182} y={140} thread={0} tone="web" swing={5} sway={6}>
      <Paper viewBox="-8 -2 16 28">
        <Sleeper tone="bat" head="weed" />
      </Paper>
    </Hanging>
    <Paper viewBox={`0 0 ${SIZE} ${SIZE}`}>
      <g transform={`translate(${JACK[0]} ${JACK[1]})`}>
        <JackHoles />
      </g>
    </Paper>
    <Paper grain viewBox={`0 0 ${SIZE} ${SIZE}`}>
      <Cast step={2}>
        <Sheet tone="weed" d={weeds} />
        <Sheet tone="soil1" d={front} />
      </Cast>
    </Paper>
    <JackLight />
    <Paper grain viewBox={`0 0 ${SIZE} ${SIZE}`}>
      <Cast step={1}>
        {fallen.map(({ tone, cut }) => (
          <Fold key={cut.lit} tone={tone} {...cut} />
        ))}
      </Cast>
      <g transform="translate(38 288)">
        <Ghost lamp={[36, -14, 74]} />
      </g>
      <g transform="translate(212 272)">
        <Bottle lamp={[-30, -14, 62]} />
      </g>
    </Paper>
  </>
);

/** The lane runs behind the set, so both have the same floor. */
const LANE = { width: 560, height: 110 };
const down = LANE.height + 2;
const lane = hill(
  [
    [-4, down],
    [60, 106],
    [130, 96],
    [200, 86],
    [270, 77],
    [340, 68],
    [420, 60],
    [564, 50],
  ],
  down,
);
const ground = (x: number) => 96 - (x - 130) * 0.137;
const fence =
  pickets(
    [
      [85, 15, 1],
      [93.5, 17, -1.5],
      [102, 16, 0.5],
      [111, 18, 2.4],
      [119.5, 17, -1],
      [128.5, 19, -0.4],
      [137.5, 18, 1.4],
      [147, 20, -1.8],
      [156.5, 18, 4.6],
    ],
    ground,
    3.2,
  ) +
  pickets(
    [
      [203, 24, -6],
      [213.5, 27, 1],
      [225, 25.5, -1.2],
      [236.5, 29, 2.2],
      [248, 27, -1.4],
      [259.5, 30, 0.2],
      [271, 28.5, 2],
      [283, 31, -1],
      [295, 30, 1],
      [307, 32, 0],
    ],
    ground,
    4,
  );
const grave = headstone(180, ground(180) + 2, 17, 23, -3.4);

const Lane = () => (
  <Paper grain viewBox={`0 0 ${LANE.width} ${LANE.height}`}>
    <g transform="translate(1.2 0.8)">
      <Sheet
        tone="glint"
        edge={0}
        lamp={[374, 46, 330]}
        d={fence + grave.shade}
      />
    </g>
    <Cast step={2}>
      <Sheet tone="stone-side" edge={0} d={grave.shade} />
      <Sheet tone="stone" d={grave.lit} />
      <Line
        tone="stone-cut"
        width={0.9}
        d="M174.5 74.5L181.5 73.5M174 78.5L182 77.3"
      />
    </Cast>
    <Cast step={2}>
      <Sheet tone="picket" edge={0.5} d={fence} />
    </Cast>
    <Cast step={2}>
      <Sheet tone="soil3" lamp={[374, 60, 340]} d={lane} />
    </Cast>
  </Paper>
);

export const Yard = () => (
  <>
    <MarginPiece
      side="right"
      anchor="bottom-corner"
      width={SIZE}
      height={SIZE}
      least={0.45}
    >
      <Lamp
        x={FLAME[0]}
        y={FLAME[1]}
        reach={540}
        edge
        hues={[
          "var(--halloween-core)",
          "var(--halloween-copper)",
          "var(--halloween-wine)",
          "var(--halloween-plum)",
          "var(--halloween-violet)",
        ]}
      />
      <Glow
        color="var(--halloween-heart)"
        x={38}
        y={77}
        size={[440, 350]}
        strength={0.7}
      />
    </MarginPiece>
    <MarginPiece
      side="right"
      anchor="bottom-corner"
      width={LANE.width}
      height={LANE.height}
      least={0.68}
    >
      <Lane />
    </MarginPiece>
    <MarginPiece
      side="right"
      anchor="bottom-corner"
      width={SIZE}
      height={SIZE}
      least={0.45}
    >
      <Mound />
      <Embers x={JACK[0] - 6} y={JACK[1] - 44} />
    </MarginPiece>
  </>
);
