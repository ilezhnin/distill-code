// The answer in the upper left corner: long flat clouds that the low sun lights from
// below, and three swallows that dive past them and climb back out of sight.
import type { CSSProperties } from "react";
import { Cast, Glow, MarginPiece, Paper, polygon, Sheet } from "../../kit";
import { keepTime } from "../../kit/clock";

/** The clouds begin low in their box, because the app veils the top 56 px of Home. */
const [WIDTH, HEIGHT] = [336, 204];

/** A low dome on the line `foot`. */
const dome = (x: number, foot: number, wide: number, high: number) => {
  const [left, right, top] = [x - wide, x + wide, foot - high * 1.34];
  return `M${left} ${foot}C${left} ${top} ${right} ${top} ${right} ${foot}Z`;
};

/** A long flat cloud: low domes on one straight foot, as `[x, half of its width,
 * height]` from the left end of the cloud. A strip below it shows as its lit edge. */
const cloud = (
  x: number,
  foot: number,
  width: number,
  domes: readonly (readonly [number, number, number])[],
) => ({
  key: `${x}/${foot}`,
  sheet: domes
    .map(([at, wide, high]) => dome(x + at, foot, wide, high))
    .join(""),
  edge: polygon(
    [
      [x + 4, foot - 2.6],
      [x + width - 4, foot - 2.6],
      [x + width - 4, foot + 2.6],
      [x + 4, foot + 2.6],
    ],
    2.6,
  ),
  light: [x + width * 0.58, foot + 3, width * 0.56] as const,
});
/** Two that lie close together drift together. */
const banks = {
  high: [
    cloud(84, 86, 212, [
      [40, 40, 8],
      [112, 58, 13],
      [174, 38, 7],
    ]),
    cloud(18, 106, 300, [
      [52, 52, 7],
      [128, 64, 11],
      [206, 62, 15],
      [262, 38, 7],
    ]),
  ],
  low: [
    cloud(126, 154, 190, [
      [52, 52, 10],
      [124, 66, 7],
    ]),
    cloud(46, 169, 178, [
      [42, 42, 6],
      [100, 54, 11],
      [146, 32, 5],
    ]),
  ],
} as const;

/** It drifts in the one wind of the kit, so it needs the clock of the kit. Without grain:
 * at some display scales its filter cuts a soft shadow in a line, and these shadows lie
 * on the bare panel. */
function Bank({ name }: { name: keyof typeof banks }) {
  return (
    <span
      className="solstice-cloud"
      data-bank={name}
      onAnimationStart={keepTime}
    >
      <Paper
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        style={{ "--kit-edge": "0.7px" } as CSSProperties}
      >
        {banks[name].map(({ key, sheet, edge, light }) => (
          <Cast key={key} step={3}>
            <Sheet tone="cloud-light" edge={0} lamp={light} d={edge} />
            <Cast step={1}>
              <Sheet tone="cloud" lamp={light} d={sheet} />
            </Cast>
          </Cast>
        ))}
      </Paper>
    </span>
  );
}

/** Upper left. */
export const EveningClouds = () => (
  <MarginPiece
    side="left"
    anchor="top-corner"
    width={WIDTH}
    height={HEIGHT}
    least={0.45}
  >
    <Glow
      color="var(--solstice-afterglow)"
      x={52}
      y={60}
      size={[400, 200]}
      strength={0.5}
    />
    <Bank name="high" />
    <Bank name="low" />
  </MarginPiece>
);

/** A swallow that flies to the right, 40 px from wing to wing. The far wing takes the
 * light, the near one lies in shade. */
function Swallow({ bird }: { bird: "first" | "second" | "third" }) {
  return (
    <span className="solstice-swallow" data-bird={bird}>
      <Paper viewBox="-26 -23 42 46">
        <Cast step={2}>
          <Sheet
            tone="swallow"
            edge={0.3}
            d="M5.4 -1.2C4 -7.4 0 -14.6 -7.6 -21.4C-7.4 -13.8 -6.4 -6.4 -3 -1.2Z"
          />
          <Sheet
            tone="swallow"
            edge={0.3}
            d="M-6.4 -1C-11.8 -1.8 -17 -3.4 -24.6 -6.8C-18.6 -2.4 -14.2 -0.6 -10.8 0C-14 1 -17.8 3.2 -23 7.4C-16.4 4.4 -11.4 2.4 -6.4 1Z"
          />
          <Sheet
            tone="swallow-shade"
            edge={0}
            d="M5.4 1C1.6 7.2 -4.6 15 -15.6 21.8C-13.4 14.4 -9.8 7 -3.6 1.2Z"
          />
          <Sheet
            tone="swallow"
            edge={0.3}
            d="M12.6 -0.4C11 -2.4 7.4 -3.1 4 -2.6C0 -2.2 -5 -1.6 -8.4 -0.7L-8.4 0.7C-5 1.8 0 2.4 4 2.4C7.4 2.5 10.6 1.4 12.6 -0.4Z"
          />
          <Sheet
            tone="throat"
            edge={0}
            d="M12.4 -0.3C11 1.4 8.6 2.3 6.4 2.3C6.6 0.9 7.6 -0.3 9 -0.8C10.2 -1.1 11.4 -1 12.4 -0.3Z"
          />
        </Cast>
      </Paper>
    </span>
  );
}

/** The left margin below the clouds. Without the room for a dive they stay away. */
export const Swallows = () => (
  <MarginPiece
    side="left"
    anchor="top-corner"
    width={440}
    height={600}
    least={0.6}
  >
    <Swallow bird="third" />
    <Swallow bird="second" />
    <Swallow bird="first" />
  </MarginPiece>
);
