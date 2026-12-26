// A small brig under sail, bow to the left. 0 0 is the water at the middle of her hull.
import { Cast, Fold, Hanging, Line, Paper, polygon, Sheet } from "../../kit";

const SHIP = { left: -74, top: -128, width: 134, height: 146 } as const;

const p = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`;

/** A square sail full of wind from astern, with its foot cut in an arch. */
function square(mast: number, top: number, foot: number, wide: number) {
  const [upper, lower] = [wide * 0.44, wide * 0.5];
  const belly = wide * 0.3;
  const middle = top + (foot - top) * 0.55;
  const arch = (foot - top) * 0.13;
  // The fold runs down where the canvas turns away from the light.
  const fold = 0.34;
  const [ft, fb] = [mast + upper * fold, mast + lower * fold];
  return {
    lit: `M${p(mast - upper, top)}L${p(ft, top)}Q${p(ft - belly * 0.8, middle)} ${p(fb, foot - arch * 0.7)}Q${p(mast - lower * 0.3, foot - arch * 1.5)} ${p(mast - lower, foot)}Q${p(mast - lower - belly * 1.2, middle)} ${p(mast - upper, top)}Z`,
    shade: `M${p(ft, top)}L${p(mast + upper, top)}Q${p(mast + upper - belly * 0.7, middle)} ${p(mast + lower, foot)}Q${p(mast + lower * 0.7, foot - arch * 0.7)} ${p(fb, foot - arch * 0.7)}Q${p(ft - belly * 0.8, middle)} ${p(ft, top)}Z`,
  };
}
const yard = (mast: number, y: number, wide: number) =>
  polygon(
    [
      [mast - wide * 0.52, y - 0.5],
      [mast + wide * 0.52, y - 0.5],
      [mast + wide * 0.52, y + 0.9],
      [mast - wide * 0.52, y + 0.9],
    ],
    0.6,
  );

const FORE = -21;
const MAIN = 9;
const MIZZEN = 34;
const SAILS = [
  [FORE, -39, -15.5, 29],
  [FORE, -67, -42, 23],
  [FORE, -86, -69.5, 16],
  [MAIN, -44, -15, 35],
  [MAIN, -78, -47, 28],
  [MAIN, -101, -80.5, 20],
] as const;

const mast = (x: number, foot: number, top: number, thick: number) =>
  polygon([
    [x - thick, foot],
    [x - thick * 0.45, top],
    [x + thick * 0.45, top],
    [x + thick, foot],
  ]);

const hull = {
  lit: "M-50-15C-40-9-24-6.6-6-6.4 6-6.2 16-6.6 22-7.4L23-15.4C32-16.6 41-19.4 48.6-24L47-10C30-4.4-22-2-45.4-7.4-47.4-9.8-49-12.4-50-15Z",
  shade:
    "M-45.4-7.4C-22-2 30-4.4 47-10L45.6-2C43 6 40 11 36 15H-31C-38 10-42.6 2-45.4-7.4Z",
};

/** The pennant on a mast: it streams from its hoist at 0 0, and a gust lifts it. */
const PENNANTS = [
  {
    x: MAIN,
    y: -113.2,
    sway: 4.4,
    d: "M0-2.8C-8-5.8-13 .6-21-2.2L-17.4 .8-19.6 4.6C-13 6.2-7 .8 0 2.8Z",
  },
  {
    x: FORE,
    y: -94,
    sway: 6,
    d: "M0-2C-5-4-8 0-13-1.6L-11 .6-13 2.6C-8 4-5 .6 0 2Z",
  },
] as const;

/** The peak of the sail at her stern, which nothing but its gaff holds. */
const PEAK = { x: MIZZEN + 5, y: -62 };

/** What the wind moves on her: the pennants and the sail at her stern. */
const Aloft = () => (
  <>
    <Hanging {...PEAK} thread={0} tone="stay" swing={-1.4} sway={2.4}>
      <Paper viewBox="-14 -1 27 41">
        <Cast step={1}>
          <Fold
            tone="canvas"
            lit="M-12 36L0 0Q-2 20 0 34Q-6 38-12 36Z"
            shade="M0 0Q11 16 11 32Q5 32 0 34Q-2 20 0 0Z"
          />
        </Cast>
      </Paper>
    </Hanging>
    {PENNANTS.map(({ x, y, sway, d }) => (
      <Hanging
        key={x}
        x={x}
        y={y}
        thread={0}
        tone="stay"
        swing={-5}
        sway={sway}
      >
        <Paper viewBox="-23 -7 24 15">
          <Cast step={3}>
            <Sheet tone="berry" d={d} />
          </Cast>
        </Paper>
      </Hanging>
    ))}
  </>
);

const LAMP = "M48.4-39.4H53.2L52.4-33H49.2Z";

export const Ship = () => (
  <>
    <Hull />
    <Aloft />
    <Paper viewBox="46 -46 12 26">
      <Cast step={3}>
        <Line tone="hull" width={1} d="M48.4-23.4L50.4-33" />
        <Sheet tone="ember-far" edge={0} d={LAMP} />
        <Sheet
          tone="bronze"
          edge={0}
          d="M47.4-39.2L50.8-43.4 54.2-39.2ZM48.4-33.4H53.2V-31.8H48.4Z"
        />
      </Cast>
    </Paper>
  </>
);

const Hull = () => (
  <Paper viewBox={`${SHIP.left} ${SHIP.top} ${SHIP.width} ${SHIP.height}`}>
    <Cast step={3}>
      <Line
        tone="stay"
        width={0.7}
        d={`M-68-27.6L${FORE}-92M-52-21L${FORE}-68M${FORE}-92L${MAIN}-111M${MAIN}-111L${MIZZEN}-68M${MIZZEN}-68L48-25M${MAIN}-80L${MIZZEN - 6}-20`}
      />
      <Sheet
        tone="hull"
        d={
          mast(FORE, -6, -95, 1.5) +
          mast(MAIN, -6, -115, 1.7) +
          mast(MIZZEN, -14, -72, 1.3) +
          polygon([
            [-36, -10.4],
            [-71, -29],
            [-70.4, -30],
            [-34, -14],
          ])
        }
      />
      <Fold
        tone="canvas"
        lit={`M-66-27.4L${FORE - 4}-71Q-40-44-31.5-27.4-48-22-66-27.4Z`}
        shade={`M${FORE - 4}-71Q-32-50-24-31L-31.5-27.4Q-40-44${FORE - 4}-71Z`}
      />
      {SAILS.map(([x, top, foot, wide]) => (
        <Cast key={`${x}/${top}`} step={1}>
          <Fold tone="canvas" {...square(x, top, foot, wide)} />
          <Sheet tone="hull" edge={0} d={yard(x, top, wide)} />
        </Cast>
      ))}
      <Cast step={1}>
        <Fold tone="hull" {...hull} />
        <Sheet
          tone="brass"
          edge={0}
          d="M-50.4-16.4C-40-10.4-24-8-6-7.8 6-7.6 16-8 22.4-8.8L23.4-16.8C32-18 41-20.8 49-25.6L48.7-23C41-18.4 32-15.4 24.4-14.4L23.4-6.4C16-5.6 6-5.2-6-5.4-24-5.6-40-8-49.6-13.8Z"
        />
        <Sheet
          tone="glass"
          edge={0}
          d="M28.4-13.4L31.6-14V-9.8L28.6-9.3ZM33.8-14.4L37-15.2V-10.8L33.9-10.2ZM39.2-15.8L42.4-17V-12.4L39.3-11.3Z"
        />
        <Sheet
          tone="glass"
          edge={0}
          d="M-26.6-.6H-23.8V2H-26.6ZM-14.6 0H-11.8V2.6H-14.6ZM-2.6.2H.2V2.8H-2.6ZM9.4 0H12.2V2.6H9.4Z"
        />
      </Cast>
    </Cast>
  </Paper>
);
/** The lantern on her stern. */
export const STERN = [50.8, -36] as const;
/** Its glass while the flame burns, around that point. */
export const SternLamp = () => (
  <Paper viewBox="-3 -4 6 8">
    <Sheet tone="flame" edge={0} d="M-2.35-3.2H2.35L1.6 2.6H-1.6Z" />
  </Paper>
);
