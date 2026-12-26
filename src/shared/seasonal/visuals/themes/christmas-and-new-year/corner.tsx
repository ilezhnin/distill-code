// The window's own corner under the sidebar: a snowed-in cottage with its lights on, a
// few firs around it and a lamp by the way.
import {
  arch,
  at,
  Cast,
  clockwise,
  disc,
  Firelight,
  Fold,
  hill,
  Paper,
  type Point,
  polygon,
  Sheet,
  SidebarCorner,
  Smoke,
} from "../../kit";
import { Bloom } from "./light";
import { box, petals } from "./shapes";

const [WIDTH, HEIGHT] = [430, 150];

/** Snow that ends below the window's edge, so its lit rim never stops in sight. */
const drift = (...crest: readonly Point[]) => hill(crest, HEIGHT + 6);
const far = drift(
  [-8, 94],
  [44, 86],
  [112, 90],
  [196, 106],
  [290, 130],
  [376, 154],
);
const middle = drift(
  [-8, 112],
  [46, 107],
  [120, 112],
  [204, 124],
  [290, 140],
  [362, 154],
);
const near = drift(
  [-8, 123],
  [30, 122],
  [78, 126.4],
  [118, 127.6],
  [156, 128.6],
  [212, 135],
  [290, 146],
  [340, 154],
);

interface FirProps {
  readonly x: number;
  readonly base: number;
  readonly height: number;
  readonly tiers: number;
}

/** One half of a skirt of boughs, from the fold down to its round tip and back along the
 * hem, and the snow on it. `across` is a share of its width, `y` in px. */
function skirt(
  { x, base, height, tiers }: FirProps,
  tier: number,
  side: 1 | -1,
) {
  const [crown, share] = [base - height, (tier + 1) / tiers];
  const top = crown + height * 0.7 * (tier / tiers);
  const hem = crown + height * 0.88 * (0.08 + 0.92 * share);
  const wide = height * 0.32 * (0.3 + 0.7 * share);
  const fall = hem - top;
  const p = (across: number, y: number) => at(x + side * across * wide, y);
  const flank = `M${p(0, top)}Q${p(0.3, top + fall * 0.64)} ${p(0.94, hem - 1)}`;
  return {
    bough: clockwise(
      `${flank}Q${p(1.08, hem + 0.5)} ${p(0.86, hem + 0.8)}Q${p(0.68, hem + 3)} ${p(0.5, hem + 1.4)}Q${p(0.32, hem + 4)} ${p(0.16, hem + 2.2)}Q${p(0.06, hem + 3.6)} ${p(0, hem + 3.4)}Z`,
    ),
    snow: clockwise(
      `${flank}Q${p(0.82, hem + fall * 0.08)} ${p(0.66, hem - fall * 0.1)}Q${p(0.54, hem + fall * 0.03)} ${p(0.42, hem - fall * 0.19)}Q${p(0.26, hem - fall * 0.04)} ${p(0.14, hem - fall * 0.26)}Q${p(0.06, hem - fall * 0.16)} ${p(0, hem - fall * 0.22)}Z`,
    ),
  };
}

/** A fir of folded skirts with snow on each. The lowest lies at the back. */
const Fir = (fir: FirProps) => (
  <Cast step={2}>
    {Array.from({ length: fir.tiers }, (_, index) => {
      const tier = fir.tiers - 1 - index;
      const [left, right] = [skirt(fir, tier, -1), skirt(fir, tier, 1)];
      return (
        <Cast key={tier} step={1}>
          <Fold tone="fir" edge={0} lit={left.bough} shade={right.bough} />
          <Fold tone="snow" lit={left.snow} shade={right.snow} />
        </Cast>
      );
    })}
  </Cast>
);

/** The cottage. Its gable with the door faces the light, its long side looks away from it
 * and has the windows. Its near corner stands at (x, base), behind the nearest snow. */
const HOME = { x: 116, base: 131, gable: 28, side: 32, wall: 19, rise: 17.5 };
const LEFT = HOME.x - HOME.gable;
const RIGHT = HOME.x + HOME.side;
const PEAK = HOME.x - HOME.gable / 2;
const TOP = HOME.base - HOME.wall;
const RIDGE = TOP - HOME.rise;
/** Where the snow on its roof ends, and the left side of its chimney. */
const EAVES = TOP + 3.6;
const STACK = PEAK + HOME.side * 0.6;

/** The feet of the windows. */
const WINDOWS: readonly Point[] = [
  [HOME.x + 9.4, HOME.base - 5.2],
  [HOME.x + 22, HOME.base - 5.2],
];
/** Four panes for each window, and the round one under the ridge. */
const panes = [
  WINDOWS.flatMap(([x, y]) =>
    [-3.7, 0.4].flatMap((dx) =>
      [-8, -3.6].map((dy) => box(x + dx, y + dy, 3.3, 3.6)),
    ),
  ).join(""),
  disc(PEAK, TOP - 2.8, 2.8),
];

const Cottage = () => (
  <Cast step={2}>
    <Fold
      tone="land-house"
      lit={polygon([
        [LEFT, HOME.base],
        [LEFT, TOP],
        [PEAK, RIDGE],
        [HOME.x, TOP],
        [HOME.x, HOME.base],
      ])}
      shade={box(HOME.x, TOP, HOME.side, HOME.wall)}
    />
    <Sheet tone="unlit" edge={0} d={panes.join("")} />
    <Sheet
      tone="berry"
      edge={0.3}
      d={arch({ x: PEAK, base: HOME.base, width: 7.8, height: 14 })}
    />
    <Sheet tone="gold" edge={0} d={disc(PEAK + 2, HOME.base - 7.4, 0.75)} />
    <Sheet tone="land-brick" d={box(STACK, RIDGE - 6, 6.4, 12)} />
    <Cast step={1}>
      <Sheet tone="snow" d={box(STACK - 1.2, RIDGE - 8.6, 8.8, 3.4, 1.5)} />
    </Cast>
    {/* The snow on the long side hangs over the eaves in three soft lobes. */}
    <Cast step={1}>
      <Sheet
        tone="land-roof"
        d={clockwise(
          `M${at(PEAK, RIDGE - 3)}L${at(STACK + 11, RIDGE - 3)}Q${at(STACK + 14, RIDGE - 3)} ${at(STACK + 15.6, RIDGE)}L${at(RIGHT + 5, EAVES - 0.6)}Q${at(RIGHT + 6, EAVES + 2.8)} ${at(RIGHT + 2, EAVES + 2.8)}Q${at(RIGHT - 3, EAVES + 5)} ${at(RIGHT - 7.4, EAVES + 2.6)}Q${at(RIGHT - 13, EAVES + 4.6)} ${at(RIGHT - 17, EAVES + 2.4)}Q${at(RIGHT - 22, EAVES + 4.8)} ${at(HOME.x + 3, EAVES + 2.6)}Z`,
        )}
      />
    </Cast>
    <Cast step={1}>
      <Sheet
        tone="snow"
        d={polygon([
          [LEFT - 4.6, EAVES + 0.6, 1.6],
          [PEAK, RIDGE - 4.4, 3],
          [HOME.x + 4.6, EAVES + 0.6, 1.6],
          [HOME.x + 2, EAVES + 3, 1.6],
          [PEAK, RIDGE + 3, 1],
          [LEFT - 2, EAVES + 3, 1.6],
        ])}
      />
    </Cast>
  </Cast>
);

/** The lamp by the way: the foot of its post, and the lower edge of its glass. */
const [LAMP, FOOT, HEAD] = [175, 137, 110];
const glass = polygon([
  [LAMP - 3.6, HEAD - 8.4],
  [LAMP + 3.6, HEAD - 8.4],
  [LAMP + 2.2, HEAD],
  [LAMP - 2.2, HEAD],
]);
const Lamp = () => (
  <Cast step={2}>
    <Sheet
      tone="land-iron"
      edge={0.3}
      d={
        box(LAMP - 0.9, HEAD, 1.8, FOOT - HEAD) +
        box(LAMP - 2.8, HEAD - 0.4, 5.6, 1.6, 0.4)
      }
    />
    <Sheet tone="unlit" edge={0} d={glass} />
    <Sheet
      tone="snow"
      edge={0.4}
      d={polygon([
        [LAMP - 5.4, HEAD - 8, 1.2],
        [LAMP, HEAD - 14, 2.6],
        [LAMP + 5.4, HEAD - 8, 1.2],
      ])}
    />
  </Cast>
);

/** Two bursts over the slope on New Year's Day. */
const BURSTS = [
  { at: [232, 40], r: 26, rim: "gold", heart: "berry" },
  { at: [298, 78], r: 16, rim: "teal", heart: "gold" },
] as const;
const MOON: Point = [236, 44];

export interface CornerProps {
  /** What the last nights of the season have above the slope. */
  readonly sky?: "bursts" | "moon";
}

export const Corner = ({ sky }: CornerProps) => (
  <SidebarCorner className="christmas-corner">
    <Paper grain viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      {sky === "moon" && (
        <g className="christmas-corner-moon">
          <Bloom
            color="var(--christmas-moonlight)"
            strength={0.42}
            r={46}
            at={[MOON]}
          />
          <Cast step={1}>
            <Sheet tone="moon" edge={0.4} d={disc(...MOON, 11)} />
          </Cast>
        </g>
      )}
      {sky === "bursts" &&
        BURSTS.map(({ at: centre, r, rim, heart }) => (
          <Cast key={rim} step={1}>
            <Fold
              tone={rim}
              edge={0.3}
              {...petals(12, r * 0.58, r, r * 0.11, 0, centre)}
            />
            <Fold
              tone={heart}
              edge={0}
              {...petals(12, r * 0.2, r * 0.52, r * 0.09, 0.5, centre)}
            />
          </Cast>
        ))}
      <Cast step={2}>
        <Sheet tone="land-far" edge={0.9} d={far} />
      </Cast>
      <Fir x={30} base={118} height={64} tiers={4} />
      <Fir x={60} base={116} height={43} tiers={3} />
      <Fir x={229} base={136} height={40} tiers={3} />
      <Fir x={254} base={139} height={27} tiers={3} />
      <Cast step={2}>
        <Sheet tone="land-middle" edge={0.9} d={middle} />
      </Cast>
      <Cottage />
      <Cast step={2}>
        <Sheet tone="land-near" edge={0.9} d={near} />
      </Cast>
      <Lamp />
    </Paper>
    <Firelight room="corner cottage">
      <Paper viewBox="80 88 102 60">
        <Bloom
          color="var(--christmas-pane)"
          strength={0.5}
          r={12}
          at={WINDOWS.map(([x, y]): Point => [x, y - 4])}
        />
        {panes.map((d) => (
          <Sheet key={d} tone="window" edge={0} d={d} />
        ))}
        <Bloom
          color="var(--christmas-amber)"
          strength={0.6}
          r={[46, 11]}
          at={[[HOME.x + 18, HOME.base + 4.4]]}
        />
        <Bloom
          color="var(--christmas-amber)"
          strength={0.65}
          r={[15, 5.4]}
          at={WINDOWS.map(([x]): Point => [x + 1.4, HOME.base + 3])}
        />
      </Paper>
    </Firelight>
    <Firelight room="corner lamp">
      <Paper viewBox="146 84 58 62">
        <Bloom
          color="var(--christmas-amber)"
          strength={0.55}
          r={20}
          at={[[LAMP, HEAD - 4]]}
        />
        <Sheet tone="window" edge={0} d={glass} />
        <Bloom
          color="var(--christmas-amber)"
          strength={0.8}
          r={[27, 6]}
          at={[[LAMP, FOOT + 0.6]]}
        />
      </Paper>
    </Firelight>
    <Smoke
      x={STACK + 3.2}
      y={RIDGE - 9}
      rise={32}
      drift={11}
      size={8}
      tone="wisp"
    />
  </SidebarCorner>
);
