// The steppe in April: tulips, the launch pad and the rocket on it. The composer's edge
// and both scenes are made of it.
import {
  Cast,
  type Folded,
  Fold,
  grass,
  hill,
  join,
  Line,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import { put } from "./shapes";

/** Where the rocket stands on the composer's edge, how far from its middle the arms
 * have their hinges, and how high. The score of the liftoff knows them too. */
export const PAD = { x: 31, y: -1.8, arm: 7.2, hinge: -1 } as const;

const moved = (
  { lit, shade }: Folded,
  place: Parameters<typeof put>[1],
): Folded => ({
  lit: put(lit, place),
  shade: put(shade, place),
});

const CUP: Folded = {
  lit: "M0 0C-2.4 -0.2 -2.9 -2.6 -2.1 -5L-1 -3.7L0 -5.4Z",
  shade: "M0 0L0 -5.4L1 -3.7L2.1 -5C2.9 -2.6 2.4 -0.2 0 0Z",
};
/** The cup of a tulip on the end of its stalk. */
export const Cup = ({
  tone = "tulip",
  ...place
}: {
  tone?: string;
  x?: number;
  y?: number;
  turn?: number;
  size?: number;
}) => <Fold tone={tone} edge={0.3} {...moved(CUP, place)} />;

const BLADES =
  "M0 0.6C-0.8 -1.6 -2.6 -3 -3.4 -5.6C-1.4 -4.6 0.4 -2.6 0.6 0.6ZM0 0.6C0.6 -1.4 1.8 -2.6 3 -4.4C2.6 -2.2 1.8 -0.6 0.9 0.6Z";

/** A tulip that stands on (x, 0). */
export const Tulip = ({
  x,
  height,
  lean = 0,
  tone,
}: {
  x: number;
  height: number;
  lean?: number;
  tone?: string;
}) => {
  const size = height / 11;
  return (
    <>
      <Line
        tone="stalk"
        width={0.8 * size + 0.15}
        d={`M${x} 0.6Q${x + lean * 0.2} ${-height * 0.36} ${x + lean} ${-height + 5 * size}`}
      />
      <Sheet tone="blade" edge={0.3} d={put(BLADES, { x, size })} />
      <Cup
        tone={tone}
        x={x + lean}
        y={-height + 5.2 * size}
        turn={lean * 5}
        size={size}
      />
    </>
  );
};

/** The stalk of a tulip for a scene, 15 high on (0, 0). Its cup is a part of its own. */
export const TallStalk = () => (
  <>
    <Line tone="stalk" width={1.1} d="M0 1V-14.6" />
    <Fold
      tone="blade"
      edge={0.3}
      lit="M0.2 1C-0.8 -2 -3 -3.6 -4.2 -7.4C-1.6 -5.6 0.2 -3 0.4 1Z"
      shade="M0 1C0.4 -1.6 2 -3.4 3.4 -5.6C3 -2.8 1.6 -0.6 0.9 1Z"
    />
  </>
);

/** Ground on an edge: its foot fills the last row, and both ends run out flat. */
export const Ground = ({
  tone,
  crest,
}: {
  tone: string;
  crest: readonly Point[];
}) => (
  <Cast step={1}>
    <Sheet tone={tone} d={hill(crest, 1)} />
  </Cast>
);

export const tuft = (x: number, width: number, height: number, seed: string) =>
  grass({
    x,
    base: 0.8,
    width,
    height,
    blades: Math.round(width / 1.5),
    thick: 1.1,
    seed,
  });

/** The rocket around the middle of its foot, 23 high. */
export function Rocket() {
  const side = (way: 1 | -1) =>
    polygon([
      [way * 1.2, 0],
      [way * 4.9, 0],
      [way * 4.5, -2.6],
      [way * 1.5, -11.4],
      [way * 0.9, -11.4],
    ]);
  const body = (half: number, top: number, foot: number): Folded => ({
    lit: polygon([
      [-half, foot],
      [-half, top],
      [0.3, top],
      [0.3, foot],
    ]),
    shade: polygon([
      [0.3, foot],
      [0.3, top],
      [half, top],
      [half, foot],
    ]),
  });
  return (
    <Cast step={1}>
      <Fold
        tone="hull"
        edge={0.4}
        {...join(body(1.7, -13.4, -1), body(1.45, -17.4, -13.2))}
      />
      <Fold
        tone="hull"
        edge={0.4}
        lit="M-2 -17.2C-2.1 -19.6 -1.2 -21.6 0.1 -23.2L0.4 -17.2Z"
        shade="M0.4 -17.2L0.1 -23.2C1.3 -21.6 2.1 -19.6 2 -17.2Z"
      />
      <Sheet
        tone="brick"
        edge={0}
        d={
          polygon([
            [-2, -17.6],
            [2, -17.6],
            [1.9, -16.4],
            [-1.9, -16.4],
          ]) +
          polygon([
            [-1.7, -13.6],
            [1.7, -13.6],
            [1.7, -12.9],
            [-1.7, -12.9],
          ])
        }
      />
      <Sheet tone="brick" edge={0.4} d={side(-1)} />
      <Sheet tone="brick-far" edge={0} d={side(1)} />
      <Fold
        tone="brick"
        edge={0.4}
        lit="M-2 0.2L-1.8 -2.6L-0.2 -11.8L0.2 -11.8L0.2 0.2Z"
        shade="M0.2 0.2L0.2 -11.8L0.4 -11.8L1.9 -2.6L2.1 0.2Z"
      />
    </Cast>
  );
}

/** One of the arms that hold the rocket, from its hinge at 0 0 upwards. It leans to
 * the right by itself. */
export const ARM = polygon([
  [-1.5, 0.8],
  [-0.7, -6],
  [2.7, -13.2],
  [3.9, -13],
  [1.2, -5.8],
  [1.5, 0.8],
]);
export const ARM_LEFT = put(
  ARM.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x, y) => `${-Number(x)} ${y}`),
  {},
);

/** The service tower, 19 high on (0, 0). */
export function Tower() {
  const levels = [-3.6, -7.2, -10.8, -14.4, -18];
  return (
    <Cast step={1}>
      <Line
        tone="truss"
        width={0.6}
        d={levels
          .map(
            (y, index) =>
              `M${index % 2 ? 1.6 : -1.6} ${y + 3.6}L${index % 2 ? -1.6 : 1.6} ${y}`,
          )
          .join("")}
      />
      <Sheet
        tone="truss"
        edge={0.3}
        d={
          polygon([
            [-2.3, 0.8],
            [-2, -18.6],
            [-1.2, -18.6],
            [-1.2, 0.8],
          ]) +
          polygon([
            [1.2, 0.8],
            [1.2, -18.6],
            [2, -18.6],
            [2.3, 0.8],
          ]) +
          [-6.4, -12.2, -18]
            .map((y) =>
              polygon([
                [-2.8, y],
                [5.4, y],
                [5.4, y + 0.9],
                [-2.8, y + 0.9],
              ]),
            )
            .join("")
        }
      />
    </Cast>
  );
}
