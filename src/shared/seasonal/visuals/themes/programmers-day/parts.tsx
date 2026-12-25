// Small things of the occasion that several edges and scenes share. They stand on
// y 0 and are drawn for a height of 6 to 18 px.
import { Cast, cut, disc, Line, polygon, Sheet } from "../../kit";
import { Shine, Strip } from "./lit";
import { rect } from "./punch";
import { tape } from "./ribbon";

/** A board whose edge goes in steps: `[from, height]` for each step. */
export const board = (
  steps: readonly (readonly [number, number])[],
  end: number,
): string =>
  polygon(
    [
      [steps[0][0], 1],
      ...steps.flatMap(([x, height], index): [number, number][] => [
        [x, -height],
        [steps[index + 1]?.[0] ?? end, -height],
      ]),
      [end, 1],
    ],
    0.5,
  );

/** A copper line with a ring at each of the given points. */
export const Trace = ({
  d,
  vias = [],
}: {
  d: string;
  vias?: readonly (readonly [number, number])[];
}) => (
  <>
    <Line tone="trace" width={0.8} d={d} />
    <Sheet
      tone="trace"
      edge={0}
      d={vias.map(([x, y]) => cut(disc(x, y, 1.3), disc(x, y, 0.5))).join("")}
    />
  </>
);

export function KeyCap({
  x,
  width,
  height,
  tone,
  y = 1,
}: {
  x: number;
  width: number;
  height: number;
  tone: string;
  y?: number;
}) {
  const half = width / 2;
  return (
    <Cast step={1}>
      <Sheet
        tone={`${tone}-back`}
        d={polygon(
          [
            [x - half + 1.5, y - height, 1.6],
            [x + half - 1.5, y - height, 1.6],
            [x + half, y],
            [x - half, y],
          ],
          0.6,
        )}
      />
      <Sheet
        tone={tone}
        d={polygon(
          [
            [x - half + 2.5, y - height + 0.7],
            [x + half - 2.5, y - height + 0.7],
            [x + half - 2.1, y - height * 0.34],
            [x - half + 2.1, y - height * 0.34],
          ],
          1.7,
        )}
      />
    </Cast>
  );
}

export const Chip = ({
  x,
  y,
  width,
  height = 4.8,
}: {
  x: number;
  y: number;
  width: number;
  height?: number;
}) => {
  const legs = Math.floor((width - 2) / 3.6);
  return (
    <Cast step={1}>
      <Sheet
        tone="trace"
        edge={0}
        d={Array.from({ length: legs }, (_, leg) =>
          rect({
            x: x + 1.9 + (leg * (width - 5)) / (legs - 1),
            y: y - 2,
            width: 1.3,
            height: 2.4,
          }),
        ).join("")}
      />
      <Sheet
        tone="chip"
        d={rect({ x, y: y - 1.4 - height, width, height }, 0.9)}
      />
      <Sheet
        tone="chip-mark"
        edge={0}
        d={disc(x + 2.6, y - height + 0.7, 0.8)}
      />
    </Cast>
  );
};

export const Resistor = ({ x, y }: { x: number; y: number }) => (
  <>
    <Line
      tone="lead"
      width={0.8}
      d={`M${x - 8} ${y}L${x - 8} ${y - 4.6}L${x + 8} ${y - 4.6}L${x + 8} ${y}`}
    />
    <Cast step={1}>
      <Sheet
        tone="card"
        d={rect({ x: x - 5.6, y: y - 7, width: 11.2, height: 4.8 }, 2.2)}
      />
      <Sheet
        tone="coral"
        edge={0}
        d={rect({ x: x - 3.2, y: y - 7, width: 1.4, height: 4.8 })}
      />
      <Sheet
        tone="chip"
        edge={0}
        d={rect({ x: x - 0.7, y: y - 7, width: 1.4, height: 4.8 })}
      />
      <Sheet
        tone="board"
        edge={0}
        d={rect({ x: x + 1.8, y: y - 7, width: 1.4, height: 4.8 })}
      />
    </Cast>
  </>
);

/** A lamp on two legs, `size` 1 is 10 px high. */
export function Diode({
  x,
  y = 0,
  size = 1,
  on = "amber",
  halo = 13,
}: {
  x: number;
  y?: number;
  size?: number;
  on?: "amber" | "phosphor";
  /** How far its light reaches, 0 where the edge has no room for it. */
  halo?: number;
}) {
  const p = (px: number, py: number) =>
    `${(x + px * size).toFixed(2)} ${(y + py * size).toFixed(2)}`;
  return (
    <>
      {halo > 0 && (
        <Shine
          x={x}
          y={y - 6 * size}
          r={halo * size}
          color={`var(--programmers-${on === "amber" ? "ember" : "phosphor"})`}
        />
      )}
      <Line
        tone="lead"
        width={0.8 * size}
        d={`M${p(-1.3, 0)}L${p(-1.3, -3.4)}M${p(1.3, 0)}L${p(1.3, -3.4)}`}
      />
      <Cast step={1}>
        <Sheet
          tone={on}
          d={`M${p(-3.4, -3)}L${p(-3.4, -4.2)}L${p(-2.7, -4.2)}L${p(-2.7, -7)}C${p(-2.7, -10.8)} ${p(2.7, -10.8)} ${p(2.7, -7)}L${p(2.7, -4.2)}L${p(3.4, -4.2)}L${p(3.4, -3)}Z`}
        />
      </Cast>
    </>
  );
}

/** A strip of tape that lies on the edge. The end that nothing holds curls up. */
export function Ribbon({ from, to }: { from: number; to: number }) {
  const [radius, angle] = [11, 1];
  const [way, long] = [Math.sign(to - from), Math.abs(to - from)];
  const flat = long - radius * Math.sin(angle);
  const bends = Array.from({ length: Math.ceil(long / 2) + 1 }, (_, step) => {
    const on = step * 2;
    const turn = Math.min(angle, Math.max(0, on - flat) / radius);
    const along = Math.min(on, flat) + radius * Math.sin(turn);
    return {
      at: [from + way * along, -1.2 - radius * (1 - Math.cos(turn)), 0],
      across: [0, 0, 12],
    } as const;
  });
  return (
    <Cast step={1}>
      {tape(bends, { step: 3.8, hole: 0.75, tilt: 0.33 }).map((run) => (
        // Its deeper side lies on top, or it is lost on a white composer.
        <Strip key={run.band} run={{ ...run, back: !run.back }} />
      ))}
    </Cast>
  );
}
