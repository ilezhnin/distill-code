// Two bats around the moon, and those that sleep head down under the edges.
import { Cast, clockwise, Fold, Line, Paper, Pivot, Sheet } from "../../kit";
import { bat, mirrored } from "./shapes";

/** The wings lie in a layer of their own and beat around the shoulders. */
export const Bat = ({
  x,
  y,
  size,
  turn,
  name,
}: {
  x: number;
  y: number;
  size: number;
  turn: number;
  name: "near" | "far";
}) => {
  const place = `rotate(${turn}) scale(${size})`;
  return (
    <Pivot x={x} y={y} className={`halloween-bat halloween-bat-${name}`}>
      <Pivot x={0} y={0} className="halloween-wings">
        <Paper viewBox="-36 -36 72 72">
          <Cast step={2}>
            <g transform={place}>
              <Fold tone="wing" lit={bat.left} shade={bat.right} />
            </g>
          </Cast>
        </Paper>
      </Pivot>
      <Paper viewBox="-16 -16 32 32">
        <g transform={place}>
          <Cast step={1}>
            <Sheet tone="wing" d={bat.body} />
          </Cast>
        </g>
      </Paper>
    </Pivot>
  );
};

const EAR =
  "M-3.4 17.8C-4.2 19.6 -4.6 21.6 -4.7 23.6C-3.2 22.9 -1.6 21.8 -0.4 20.4Z";
const EYE =
  "M-1.5 16.5C-0.8 16.5 -0.4 17 -0.4 17.7C-0.4 18.4 -0.8 18.9 -1.5 18.9C-2.2 18.9 -2.6 18.4 -2.6 17.7C-2.6 17 -2.2 16.5 -1.5 16.5Z";
/** Wrapped in its wings, 24 long. 0 0 is what its feet hold. */
const wrapped = {
  head:
    "M0 13.4C2.3 13.4 3.9 15.2 3.9 17.3C3.9 19.5 2.2 20.9 0 20.9C-2.2 20.9 -3.9 19.5 -3.9 17.3C-3.9 15.2 -2.3 13.4 0 13.4Z" +
    clockwise(EAR) +
    clockwise(mirrored(EAR)),
  eyes: EYE + mirrored(EYE),
  asleep:
    "M-2.7 17.1C-2.3 18.2 -1 18.2 -0.6 17.1M0.6 17.1C1 18.2 2.3 18.2 2.7 17.1",
  ears: "M-3.2 19.8C-3.7 20.8 -3.9 21.8 -4 22.6C-3.2 22.2 -2.4 21.7 -1.8 21ZM3.2 19.8L1.8 21C2.4 21.7 3.2 22.2 4 22.6C3.9 21.8 3.7 20.8 3.2 19.8Z",
  left: "M0.5 1.6L-0.2 0.8L-0.4 -0.8L-1.7 -0.8C-1.4 0.8 -1.7 2.4 -2.4 3.6C-4.3 6 -5.6 8.6 -5.4 11.2C-5.2 13.4 -4.1 15 -2.9 16.2C-2.4 14.7 -1.4 14.4 -0.4 15.3C1.3 11.6 1.6 6 0.5 1.6Z",
  right:
    "M-0.3 1.6L0.3 0.8L0.5 -0.8L1.7 -0.8C1.4 0.8 1.7 2.4 2.4 3.6C4.3 6 5.6 8.6 5.4 11.2C5.2 13.4 4.1 15 2.9 16.2C2.4 14.7 1.4 14.3 0.7 15.1C-1.2 11.6 -1.4 6 -0.3 1.6Z",
};

/** `head` is the paper of its face, `tone` that of its wings. */
export const Sleeper = ({
  x = 0,
  size = 1,
  tone,
  head,
  awake,
}: {
  x?: number;
  size?: number;
  tone: string;
  head: string;
  awake?: boolean;
}) => (
  <Cast step={1}>
    <g transform={`translate(${x} 0) scale(${size})`}>
      <Sheet tone={head} d={wrapped.head} />
      <Sheet tone="lid" edge={0} d={wrapped.ears} />
      {awake ? (
        <Sheet tone="pane" edge={0} d={wrapped.eyes} />
      ) : (
        <Line tone="lid" width={0.7} d={wrapped.asleep} />
      )}
      <Sheet tone={tone} d={wrapped.right} />
      <Sheet tone={tone} d={wrapped.left} />
    </g>
  </Cast>
);
