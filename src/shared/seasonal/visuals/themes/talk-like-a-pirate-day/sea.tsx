// The answer in the lower right corner: the rows of waves of a toy theatre, a brig that
// rides between them, and the island she is looking for.
import type { ReactNode } from "react";
import {
  bough,
  Cast,
  disc,
  Firelight,
  Fold,
  Glow,
  grass,
  Hanging,
  hill,
  MarginPiece,
  Paper,
  Pivot,
  Sheet,
} from "../../kit";
import { frond, surf } from "./shapes";
import { STERN, Ship, SternLamp } from "./ship";

const [WIDTH, HEIGHT] = [360, 236];
const FLOOR = HEIGHT + 12;
/** Room beyond the box for the rows to slide in. */
const SPARE = 30;

const ROWS = [
  { base: 190, rise: 15, step: 47, from: 34, seed: "far", curl: 0.35 },
  { base: 207, rise: 18, step: 56, from: 12, seed: "middle", curl: 0.75 },
  { base: 224, rise: 19, step: 66, from: -14, seed: "near", curl: 0.8 },
].map(({ from, ...row }) => {
  const shape = { ...row, from, to: WIDTH + SPARE, floor: FLOOR, fade: 118 };
  return { water: surf(shape), foam: surf({ ...shape, swell: 2.6 }) };
});

function Row({ order, tone }: { order: number; tone: string }) {
  const { water, foam } = ROWS[order];
  return (
    <span className={`pirate-row pirate-row-${order}`}>
      <Paper viewBox={`-20 150 ${WIDTH + 50} ${FLOOR - 150}`}>
        <Cast step={2}>
          <Sheet tone="foam" d={foam} />
        </Cast>
        <Cast step={1}>
          <Sheet tone={tone} d={water} />
        </Cast>
      </Paper>
    </span>
  );
}

const PALM = { x: 266, y: 106 } as const;
const trunk = bough({
  line: [
    [292, 186],
    [288, 158],
    [278, 130],
    [PALM.x, PALM.y],
  ],
  thick: 7.4,
  thin: 4.2,
}).d;
const FRONDS = [
  { turn: -96, length: 37, droop: 26 },
  { turn: 92, length: 40, droop: 27 },
  { turn: -66, length: 42, droop: 25 },
  { turn: 64, length: 43, droop: 24 },
  { turn: -34, length: 36, droop: 13 },
  { turn: 34, length: 35, droop: 13 },
  { turn: 2, length: 29, droop: 4 },
].map((leaf) => ({ x: 0, y: 0, ...leaf }));
/** The fronds that bend together. Each group has its hold a bit beside the others, so
 * it keeps a time of its own. */
const CROWN = [
  { x: PALM.x - 0.3, sway: 2.7, fronds: FRONDS.filter(({ turn }) => turn < 0) },
  { x: PALM.x + 0.3, sway: 2.7, fronds: FRONDS.filter(({ turn }) => turn > 2) },
  { x: PALM.x, sway: 4.2, fronds: FRONDS.filter(({ turn }) => turn === 2) },
];
const TUFT = { x: 312, y: 182 };

function Island() {
  return (
    <Paper grain viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={2}>
        <Sheet
          tone="sand"
          d={hill(
            [
              [214, 204],
              [236, 190],
              [262, 181],
              [292, 176],
              [322, 180],
              [WIDTH + 8, 186],
            ],
            FLOOR,
          )}
        />
      </Cast>
      <Cast step={2}>
        <Sheet tone="trunk" d={trunk} />
      </Cast>
    </Paper>
  );
}

/** What of the island bends in the wind: the tuft on the shore and the crown of the palm. */
const Green = () => (
  <>
    <Hanging {...TUFT} thread={0} tone="palm" swing={3.4} sway={7.6}>
      <Paper grain viewBox="-20 -24 40 28">
        <Cast step={2}>
          <Sheet
            tone="palm"
            d={grass({
              x: 0,
              base: 0,
              width: 24,
              height: 17,
              blades: 7,
              thick: 2.4,
              seed: "shore",
            })}
          />
        </Cast>
      </Paper>
    </Hanging>
    {CROWN.map(({ x, sway, fronds }, group) => (
      <Hanging
        key={x}
        x={x}
        y={PALM.y}
        thread={0}
        tone="palm"
        swing={2.6}
        sway={sway}
      >
        <Paper grain viewBox="-52 -48 104 96">
          <Cast step={2}>
            {fronds.map((leaf) => (
              <Cast key={leaf.turn} step={1}>
                <Fold tone="palm" {...frond(leaf)} />
              </Cast>
            ))}
            {group === CROWN.length - 1 && (
              <Sheet tone="trunk" d={disc(-4, 4.4, 3) + disc(3.6, 5, 3.1)} />
            )}
          </Cast>
        </Paper>
      </Hanging>
    ))}
  </>
);

/** She rises with the row in front of her and dips her bow into the next one. */
const Riding = ({ children }: { children: ReactNode }) => (
  <span className="pirate-ship">
    <span className="pirate-pitch">{children}</span>
  </span>
);
/** The light of the lantern on her stern. It wavers with its flame. */
const SternLight = ({ children }: { children: ReactNode }) => (
  <Pivot x={STERN[0]} y={STERN[1]}>
    <Firelight flame="stern">{children}</Firelight>
  </Pivot>
);

/** Lower right, on the side the ship comes from. */
export function Sea() {
  return (
    <MarginPiece
      side="right"
      anchor="bottom-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.42}
    >
      <Glow
        color="var(--pirate-sea)"
        x={50}
        y={64}
        size={[470, 380]}
        strength={0.8}
      />
      <Glow
        color="var(--pirate-copper)"
        x={53}
        y={70}
        size={[230, 200]}
        strength={0.6}
      />
      <Island />
      <Green />
      <Row order={0} tone="sea-far" />
      <Riding>
        <SternLight>
          <Glow
            color="var(--pirate-amber)"
            x={0}
            y={0}
            size={120}
            strength={0.8}
          />
        </SternLight>
        <Ship />
        <Pivot x={STERN[0]} y={STERN[1]}>
          <Glow
            color="var(--pirate-core)"
            x={0}
            y={0}
            size={44}
            strength={0.36}
          />
        </Pivot>
        <SternLight>
          <SternLamp />
          <Glow
            color="var(--pirate-core)"
            x={0}
            y={0}
            size={44}
            strength={0.53}
          />
        </SternLight>
      </Riding>
      <Row order={1} tone="sea-middle" />
      <Row order={2} tone="sea-near" />
    </MarginPiece>
  );
}
