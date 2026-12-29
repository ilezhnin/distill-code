// The window's own corner under the sidebar: a station in the April steppe turns its dish
// after the satellite.
import {
  Cast,
  disc,
  Firelight,
  Fold,
  grass,
  Hanging,
  hill,
  Line,
  Paper,
  Pivot,
  type Point,
  polygon,
  Sheet,
  SidebarCorner,
} from "../../kit";
import { Tulip } from "./steppe";

const [WIDTH, HEIGHT] = [430, 150];
const BOX = `0 0 ${WIDTH} ${HEIGHT}`;
/** The bearing the dish turns on, on top of its tower. */
const BEARING = { x: 160, y: 60 } as const;

const FAR: readonly Point[] = [
  [-12, 108],
  [40, 101],
  [100, 99],
  [164, 103],
  [232, 111],
  [300, 125],
  [360, 140],
  [404, 151],
];
const NEAR: readonly Point[] = [
  [-12, 128],
  [46, 122],
  [108, 125],
  [176, 134],
  [244, 144],
  [300, 151],
];
const far = hill(FAR, HEIGHT + 1);
const near =
  hill(NEAR, HEIGHT + 1) +
  [
    [14, 126, 30, 9],
    [66, 124, 38, 7],
    [120, 128, 34, 8],
    [186, 137, 30, 6],
    [238, 145, 24, 5],
  ]
    .map(([x, base, width, height]) =>
      grass({
        x: x as number,
        base: base as number,
        width: width as number,
        height: height as number,
        blades: Math.round((width as number) / 2),
        thick: 1.5,
        seed: `corner-${x}`,
      }),
    )
    .join("");

/** `[x, foot, height, lean, golden]`, from the back to the front. Those in one group
 * stand close together and bend as one. */
const TULIPS: readonly (readonly (readonly [
  number,
  number,
  number,
  number,
  boolean,
])[])[] = [
  [
    [262, 149, 13, 0.8, true],
    [246, 147, 16, -0.8, false],
  ],
  [[212, 142, 17, 0.8, false]],
  [
    [104, 126, 21, 1.2, true],
    [88, 126, 27, -1.6, false],
  ],
  [
    [14, 128, 24, -1.4, true],
    [30, 127, 35, 1.6, false],
  ],
  [
    [70, 126, 34, 1.4, false],
    [52, 127, 28, -1.2, true],
  ],
];

/** The bowl around its bearing, pointed straight up. */
const Bowl = () => (
  <>
    <Cast step={1}>
      <Sheet
        tone="truss"
        edge={0.5}
        d="M-7.6 0L-10.6 -13L10.6 -13L7.6 0C6.8 6.6 -6.8 6.6 -7.6 0Z"
      />
    </Cast>
    <Cast step={2}>
      <Fold
        tone="hull-far"
        edge={0.7}
        lit="M-42 -30C-38 -16 -20 -7 0 -7L0 -30Z"
        shade="M0 -30L0 -7C20 -7 38 -16 42 -30Z"
      />
      <Line
        tone="truss"
        width={0.6}
        d="M-30 -30C-25 -17 -12 -9 -3 -7.4M-15 -30C-12 -18 -6 -10 -1.4 -7.4M15 -30C12 -18 6 -10 1.4 -7.4M30 -30C25 -17 12 -9 3 -7.4"
      />
      <Sheet tone="hull" edge={0.9} d={disc(0, -30, 42, 10.4)} />
      <Sheet tone="porthole" edge={0} d={disc(0, -28.4, 33, 7)} />
      <Sheet tone="hull-far" edge={0} d={disc(0, -25.8, 8, 2.2)} />
    </Cast>
    <Cast step={1}>
      <Line
        tone="whip"
        width={1.1}
        d="M-28 -35.4L-1 -62M28 -35.4L1 -62M3 -22L0.4 -62"
      />
      <Fold
        tone="brick"
        edge={0.5}
        lit="M-3.6 -67L0 -67L0 -59.6L-2.4 -59.6Z"
        shade="M0 -67L3.6 -67L2.4 -59.6L0 -59.6Z"
      />
    </Cast>
  </>
);

const PANES = [201, 210, 219, 228, 237]
  .map((left) =>
    polygon([
      [left, 97.4],
      [left + 5.4, 97.4],
      [left + 5.4, 103.4],
      [left, 103.4],
    ]),
  )
  .join("");

/** The tower under the bearing, and the house of those who listen. */
function Station() {
  const { x, y } = BEARING;
  const foot = 106;
  const leg = (way: 1 | -1) =>
    polygon([
      [x + way * 5, y + 5],
      [x + way * 8, y + 5],
      [x + way * 18, foot],
      [x + way * 14.6, foot],
    ]);
  return (
    <>
      <Cast step={2}>
        <Line
          tone="truss"
          width={1.1}
          d={`M${x - 8} ${y + 14}L${x + 12.6} ${y + 27}M${x + 8} ${y + 14}L${x - 12.6} ${y + 27}M${x - 12} ${y + 28}L${x + 16.4} ${foot}M${x + 12} ${y + 28}L${x - 16.4} ${foot}`}
        />
        <Sheet
          tone="truss"
          edge={0.6}
          d={
            leg(-1) +
            leg(1) +
            polygon([
              [x - 10, y + 12],
              [x + 10, y + 12],
              [x + 10.6, y + 14.6],
              [x - 10.6, y + 14.6],
            ]) +
            polygon([
              [x - 13.6, y + 26],
              [x + 13.6, y + 26],
              [x + 14.4, y + 28.6],
              [x - 14.4, y + 28.6],
            ])
          }
        />
        <Sheet
          tone="hull"
          edge={0.6}
          d={polygon(
            [
              [x - 11, y + 1],
              [x + 11, y + 1],
              [x + 8.4, y + 9],
              [x - 8.4, y + 9],
            ],
            1.4,
          )}
        />
      </Cast>
      <Cast step={2}>
        <Line tone="truss" width={1.2} d="M246 96V58" />
        <Sheet
          tone="hull"
          edge={0.6}
          d={polygon([
            [196, 93],
            [252, 93],
            [252, 118],
            [196, 118],
          ])}
        />
        <Sheet
          tone="brick"
          edge={0.5}
          d={polygon([
            [193, 89.4],
            [255, 89.4],
            [255, 93.6],
            [193, 93.6],
          ])}
        />
        <Sheet tone="unlit" edge={0} d={PANES} />
      </Cast>
    </>
  );
}

/** Tulips that bend in the wind around their feet. */
function Tulips({ group }: { group: (typeof TULIPS)[number] }) {
  const [x, y] = [0, 1].map(
    (part) =>
      group.reduce((sum, tulip) => sum + Number(tulip[part]), 0) / group.length,
  );
  const high = Math.max(...group.map(([, foot, height]) => height + y - foot));
  const wide = Math.max(...group.map(([left]) => Math.abs(left - x))) + 12;
  return (
    <Hanging x={x} y={y} thread={0} tone="stalk" swing={high > 20 ? -4.4 : -6}>
      <Paper viewBox={`${-wide} ${-high - 1} ${wide * 2} ${high + 3}`}>
        {group.map(([left, foot, height, lean, golden]) => (
          <g key={left} transform={`translate(${left - x} ${foot - y})`}>
            <Cast step={1}>
              <Tulip
                x={0}
                height={height}
                lean={lean}
                tone={golden ? "tulip-gold" : undefined}
              />
            </Cast>
          </g>
        ))}
      </Paper>
    </Hanging>
  );
}

export const Corner = () => (
  <SidebarCorner>
    <Pivot x={BEARING.x} y={BEARING.y} className="cosmos-dish">
      <Paper viewBox="-46 -72 92 82">
        <Bowl />
      </Paper>
    </Pivot>
    <Paper viewBox={BOX}>
      <Station />
    </Paper>
    <Firelight room="listeners">
      <Paper viewBox="201 97 42 7">
        <Sheet tone="window" edge={0} d={PANES} />
      </Paper>
    </Firelight>
    <Paper viewBox={BOX} style={{ position: "absolute", inset: 0 }}>
      <Cast step={2}>
        <Sheet tone="steppe-far" d={far} />
      </Cast>
      <Cast step={2}>
        <Sheet tone="steppe" d={near} />
      </Cast>
    </Paper>
    {TULIPS.map((group) => (
      <Tulips key={group[0][0]} group={group} />
    ))}
    <Pivot x={246} y={57} className="cosmos-lamp">
      <Paper viewBox="-3 -3 6 6">
        <Sheet tone="lamp" edge={0} d={disc(0, 0, 2.3)} />
      </Paper>
    </Pivot>
  </SidebarCorner>
);
