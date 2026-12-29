// The focal point: a yard with its sail furled after the storm, a rope ladder, and
// the lantern that swings below it and takes its light along.
import type { CSSProperties } from "react";
import {
  Cast,
  curve,
  Fold,
  Lamp,
  Line,
  MarginPiece,
  Paper,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import { HEART, Lantern } from "./lantern";
import { Rope } from "./rope";
import { beside, furl } from "./shapes";
import { Swung } from "./swung";

const [WIDTH, HEIGHT] = [360, 316];

/** Path text for a place that lies so far out from 0 0 and so far aside. */
const frame = (turn: number) => (out: number, aside: number) => {
  const [x, y] = beside({ x: 0, y: 0, turn }, out, aside);
  return `${x.toFixed(1)} ${y.toFixed(1)}`;
};
/** The yard runs up to the right. It starts under the edge, so that Home, which has
 * no panel around it, sees no blunt end. */
const HEEL: Point = [-34, 84];
const ARM: Point = [322, 60];
const yardAt = (x: number) =>
  HEEL[1] + ((ARM[1] - HEEL[1]) * (x - HEEL[0])) / (ARM[0] - HEEL[0]);
const HOOK = 196;

/** Half as thick as the yard is at a place. */
const half = (x: number) => 7.6 - (3 * (x - HEEL[0])) / (ARM[0] - HEEL[0]);
const spar = {
  lit: polygon([
    [HEEL[0], HEEL[1] - 7.6],
    [ARM[0], ARM[1] - 4.6],
    [ARM[0] + 3.6, ARM[1] - 1.8],
    [ARM[0] + 3.6, ARM[1] + 0.8],
    [HEEL[0], HEEL[1] + 2],
  ]),
  shade: polygon([
    [HEEL[0], HEEL[1] + 2],
    [ARM[0] + 3.6, ARM[1] + 0.8],
    [ARM[0] + 3.6, ARM[1] + 1.8],
    [ARM[0], ARM[1] + 4.6],
    [HEEL[0], HEEL[1] + 7.6],
  ]),
};
const ferrule = (x: number, wide: number) =>
  polygon([
    [x, yardAt(x) - half(x) - 0.7],
    [x + wide, yardAt(x + wide) - half(x + wide) - 0.7],
    [x + wide, yardAt(x + wide) + half(x + wide) + 0.7],
    [x, yardAt(x) + half(x) + 0.7],
  ]);

const KNOTS = [-34, 34, 88, 150, 212, 258, 292];
const sail = furl({
  from: [HEEL[0], HEEL[1] - 6],
  to: [ARM[0], ARM[1] - 3.4],
  knots: KNOTS.map((x) => (x - HEEL[0]) / (ARM[0] - HEEL[0])),
  above: 20,
  below: 6.4,
  seed: "canvas",
});

const LIGHT = [HOOK, yardAt(HOOK) + 124, 188] as const;

/** Two turns of rope around the sail and the yard, and the end that hangs from them. */
function Lashing({ x, tail }: { x: number; tail: number }) {
  const y = yardAt(x);
  const tall = half(x);
  const turns = [-1.3, 1.5].map((dx) =>
    curve([
      [x + dx - 1.2, y - tall - 5.4],
      [x + dx + 0.5, y - tall],
      [x + dx + 1, y + tall * 0.4],
      [x + dx + 0.3, y + tall + 0.8],
    ]),
  );
  const end = curve([
    [x + 1.4, y + tall - 0.4],
    [x + 3.2, y + tall + tail * 0.4],
    [x + 1.6, y + tall + tail * 0.72],
    [x + 3, y + tall + tail],
  ]);
  return (
    <Cast step={1}>
      <Line tone="core" width={2.3} d={end} />
      <Line tone="rope" width={1.5} d={end} />
      <Line tone="core" width={3.2} d={turns.join("")} />
      <Line tone="rope" width={2.2} d={turns.join("")} />
    </Cast>
  );
}

function Yard() {
  return (
    <Paper viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      <Cast step={2}>
        <Rope
          width={2.9}
          points={[
            [ARM[0] - 7, yardAt(ARM[0] - 7)],
            [252, 25],
            [197, -6],
            [96, -63],
          ]}
        />
        <Rope
          width={2.9}
          points={[
            [118, yardAt(118)],
            [95, 33],
            [71, -6],
            [37, -63],
          ]}
        />
      </Cast>
      <Cast step={3} glow={[0, 1]}>
        <Fold tone="teak" {...spar} />
        <Sheet tone="warmth" edge={0} lamp={LIGHT} d={spar.shade} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="brass" d={ferrule(ARM[0] - 4, 5)} />
      </Cast>
      <Cast step={2}>
        {sail.layers.map((d) => (
          <Sheet key={d} tone="canvas" edge={0.7} d={d} />
        ))}
        <Line tone="crease" width={0.8} d={sail.creases} />
        <Sheet tone="warmth" edge={0} lamp={LIGHT} d={sail.layers.join("")} />
      </Cast>
      {KNOTS.slice(1).map((x, index) => (
        <Lashing key={x} x={x} tail={[13, 8, 17, 7, 11, 15][index]} />
      ))}
    </Paper>
  );
}

/** A Jacob's ladder. It is lighter than the lantern and hangs in the wind. */
function Ladder({ rungs, step }: { rungs: number; step: number }) {
  const long = rungs * step + 10;
  const drift = (y: number) => 5 * Math.sin((y / long) * Math.PI * 0.9);
  // Each rope begins behind the yard, just below the furled sail.
  const side = (across: number, begin: number): Point[] =>
    [begin, 0.25, 0.5, 0.75, 1].map((share) => [
      across + drift(share * long),
      share * long,
    ]);
  const [left, right] = [side(-13, 0.03), side(13, 0.025)];
  return (
    <Paper viewBox={`-26 -4 60 ${long + 24}`}>
      <Cast step={3} glow={[1, 0]}>
        <Rope width={2.7} points={[...left, [-15 + drift(long), long + 11]]} />
        <Rope width={2.7} points={[...right, [14 + drift(long), long + 7]]} />
        {Array.from({ length: rungs }, (_, index) => {
          const y = (index + 1) * step;
          const x = drift(y);
          const tilt = [0.8, -0.6, 0.3, -0.9, 0.7][index % 5];
          return (
            <Cast key={y} step={1}>
              <Fold
                tone="teak"
                lit={polygon([
                  [x - 18, y - 1.9 - tilt],
                  [x + 18, y - 1.9 + tilt],
                  [x + 18.6, y + 0.3 + tilt],
                  [x - 18.6, y + 0.3 - tilt],
                ])}
                shade={polygon([
                  [x - 18.6, y + 0.3 - tilt],
                  [x + 18.6, y + 0.3 + tilt],
                  [x + 18, y + 2.3 + tilt],
                  [x - 18, y + 2.3 - tilt],
                ])}
              />
              <Line
                tone="rope"
                width={1.7}
                d={`M${x - 14.6} ${y - 2.6 - tilt}L${x - 11.4} ${y + 2.8 - tilt}M${x + 11.4} ${y - 2.6 + tilt}L${x + 14.6} ${y + 2.8 + tilt}`}
              />
            </Cast>
          );
        })}
      </Cast>
    </Paper>
  );
}

/** Three turns around the yard and the end that carries the lantern. */
const Sling = () => (
  <Paper viewBox="-12 -22 24 60">
    <Cast step={2}>
      <Rope
        width={3.1}
        points={[
          [0, 4],
          [0.4, 14],
          [0, 27],
        ]}
      />
      <Rope
        width={2.8}
        points={[
          [-5.4, -13],
          [-3.6, -2],
          [-3.4, 7],
        ]}
      />
      <Rope
        width={2.8}
        points={[
          [-1.8, -14],
          [0, -2],
          [0.2, 7.4],
        ]}
      />
      <Rope
        width={2.8}
        points={[
          [1.8, -14],
          [3.4, -2],
          [3.6, 7],
        ]}
      />
    </Cast>
  </Paper>
);

/** What the pierced hood of the lantern throws on the wall: drops of light that grow with
 * their way, in the spiral of a sunflower, so that no ring and no ray shows. */
const thrown = Array.from({ length: 74 }, (_, index) => {
  const out = 19.6 * Math.sqrt(index + 26);
  const place = frame(137.508 * index);
  const long = 2.2 + (out - 100) * 0.03;
  const wide = long * 0.66;
  const at = (along: number, across: number) =>
    place(out + along * long, across * wide);
  return `M${at(-1, 0)}C${at(-1, 0.6)} ${at(-0.4, 1)} ${at(0.2, 1)}C${at(0.7, 1)} ${at(1, 0.55)} ${at(1, 0)}C${at(1, -0.55)} ${at(0.7, -1)} ${at(0.2, -1)}C${at(-0.4, -1)} ${at(-1, -0.6)} ${at(-1, 0)}Z`;
}).join("");

const HUES = [
  "var(--pirate-core)",
  "var(--pirate-amber)",
  "var(--pirate-copper)",
  "var(--pirate-wine)",
  "var(--pirate-sea)",
] as const;

/** `drop` is the way from the fastening to its ring. */
const Hanging = ({ drop }: { drop: number }) => (
  <span className="pirate-lantern" style={{ "--drop": drop } as CSSProperties}>
    <Lantern />
  </span>
);

interface LitEdgeProps {
  /** The flame, in px of the MarginPiece. */
  readonly x: number;
  readonly y: number;
  readonly reach: number;
}

/** The two borders of the chat panel that face the lantern. */
const LitEdge = ({ x, y, reach }: LitEdgeProps) => (
  <span
    className="pirate-lit-edge"
    style={{ "--x": x, "--y": y, "--reach": reach } as CSSProperties}
  />
);

/** On Home the art fades in below the top bar, and `low` takes the yard out of that fade.
 * In the chat the braces have to meet their cleats on the rim. */
export function Rigging({ low }: { low: boolean }) {
  const y = yardAt(HOOK);
  const swing = { sway: 5.6, gust: 3, caught: 4 };
  const drop = 24;
  return (
    <MarginPiece
      side="left"
      anchor="top-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.42}
    >
      <span className="pirate-rig" data-low={low || undefined}>
        <Swung x={HOOK} y={y} {...swing}>
          <Lamp
            hues={HUES}
            x={0}
            y={drop + HEART}
            reach={392}
            pattern={thrown}
          />
        </Swung>
        {!low && <LitEdge x={HOOK} y={y + drop + HEART} reach={410} />}
        <Swung x={62} y={yardAt(62)} sway={2} gust={1.4} caught={1.4}>
          <Ladder rungs={6} step={22} />
        </Swung>
        <Yard />
        <Swung x={HOOK} y={y} {...swing}>
          <Hanging drop={drop} />
          <Sling />
        </Swung>
      </span>
    </MarginPiece>
  );
}

/** The lantern alone, for a strip that is too narrow for the yard. Its rope comes from the
 * planks on the rim of the chat or, on Home, out of the dark below the top bar. It hangs
 * right of the middle and swings into the gap before the text, so that it can be larger. */
export function Lone({ low }: { low: boolean }) {
  const drop = low ? 82 : 32;
  const x = 62;
  const y = drop + HEART;
  return (
    <MarginPiece
      side="left"
      anchor="top-corner"
      width={100}
      height={drop + 170}
      least={0.42}
    >
      <span className="pirate-rig pirate-lone">
        <Swung
          x={x}
          y={0}
          sway={low ? 3.8 : 4.6}
          gust={low ? 2 : 2.6}
          caught={low ? 3 : 3.8}
        >
          <Lamp hues={HUES} x={0} y={y} reach={250} />
          <Hanging drop={drop} />
          <Paper viewBox={`-8 -8 16 ${drop + 16}`}>
            <Cast step={2}>
              <Rope
                width={3.1}
                points={[
                  [0, -6],
                  [0.5, drop / 2],
                  [0, drop + 3],
                ]}
              />
            </Cast>
          </Paper>
        </Swung>
        {!low && <LitEdge x={x} y={y} reach={230} />}
      </span>
    </MarginPiece>
  );
}
