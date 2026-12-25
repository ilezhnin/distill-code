// The answer in the lower right corner: the rows of waves of a toy theatre, a brig that
// rides between them, and the island she is looking for.
import type { CSSProperties, ReactNode } from "react";
import {
  bough,
  Cast,
  disc,
  Fold,
  Glow,
  grass,
  hill,
  MarginPiece,
  Paper,
  Sheet,
} from "../../kit";
import { frond, surf } from "./shapes";
import { STERN, Ship } from "./ship";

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
].map((leaf) => ({ ...PALM, ...leaf }));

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
        <Sheet
          tone="palm"
          d={grass({
            x: 312,
            base: 182,
            width: 24,
            height: 17,
            blades: 7,
            thick: 2.4,
            seed: "shore",
          })}
        />
      </Cast>
      <Cast step={2}>
        <Sheet tone="trunk" d={trunk} />
        {FRONDS.map((leaf) => (
          <Cast key={leaf.turn} step={1}>
            <Fold tone="palm" {...frond(leaf)} />
          </Cast>
        ))}
        <Sheet
          tone="trunk"
          d={
            disc(PALM.x - 4, PALM.y + 4.4, 3) +
            disc(PALM.x + 3.6, PALM.y + 5, 3.1)
          }
        />
      </Cast>
    </Paper>
  );
}

/** She rises with the row in front of her and dips her bow into the next one. */
const Riding = ({ children }: { children: ReactNode }) => (
  <span className="pirate-ship">
    <span className="pirate-pitch">{children}</span>
  </span>
);
const Lit = ({ children }: { children: ReactNode }) => (
  <span
    className="pirate-stern"
    style={{ "--x": STERN[0], "--y": STERN[1] } as CSSProperties}
  >
    {children}
  </span>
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
      <Row order={0} tone="sea-far" />
      <Riding>
        <Lit>
          <Glow
            color="var(--pirate-amber)"
            x={0}
            y={0}
            size={120}
            strength={0.8}
            pulse="breath"
          />
        </Lit>
        <Ship />
        <Lit>
          <Glow
            color="var(--pirate-core)"
            x={0}
            y={0}
            size={44}
            strength={0.7}
          />
        </Lit>
      </Riding>
      <Row order={1} tone="sea-middle" />
      <Row order={2} tone="sea-near" />
    </MarginPiece>
  );
}
