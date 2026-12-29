// The lamp of the picture: a carved pumpkin that grins up at the text.
import { useId } from "react";
import { Cast, Fold, Line, type Point, polygon, Sheet } from "../../kit";
import { rib } from "./shapes";

/** Around 0 0, the middle of the body. It stands at 60. */
const ribs = [
  { tone: "rind3", d: rib(-64, [-38, 47], 17) + rib(67, [-36, 46], 17) },
  { tone: "rind2", d: rib(-45, [-50, 54], 29) },
  { tone: "rind2", d: rib(48, [-49, 53], 31) },
  { tone: "rind1", d: rib(21, [-55, 58], 32) },
  { tone: "rind1", d: rib(-14, [-57, 60], 35) },
];
const eyes =
  "M-52 -5C-48 -17 -41 -26 -34 -30C-29 -23 -24 -14 -22 -5C-31 -10 -42 -10 -52 -5Z" +
  "M-6 -6C0 -17 9 -28 18 -33C25 -26 31 -16 34 -5C22 -11 6 -12 -6 -6Z";
const nose =
  "M-16 -2C-12 3 -8.5 8 -7 12.5C-12 11 -17 11 -22 13C-21 7.5 -19 2 -16 -2Z";
const mouth =
  "M-60 10C-52 17 -43 20.5 -35 22L-33 14.5L-22 16.5L-22.5 25C-10 27 2 26.5 13 24.5L14 16L26 13.5L27.5 21.5C36 19 45 15 53 8C48 28 33 42 13 47L11 38.5L-0.5 40L-1 49C-28 50 -52 35 -60 10Z";
const face = eyes + nose + mouth;
/** The zigzag of the lid from the left to the right. It sits a little askew, and
 * light gets out under it. */
const LID: readonly Point[] = [
  [-49, -44],
  [-41, -37.5],
  [-32, -43.5],
  [-22, -36],
  [-12, -42.5],
  [-1, -35.5],
  [10, -42],
  [21, -36],
  [31, -42.5],
  [42, -38],
  [51, -44],
];
const gap = polygon([
  ...LID,
  ...LID.map(
    ([x, y], index): Point => [x, y + 3.4 - (index / (LID.length - 1)) * 2.6],
  ).reverse(),
]);
const holes = face + gap;
/** Where the candle burns. */
const FLAME = [-8, 34] as const;

/** The shell, in the paper with the grain. */
export const JackShell = () => (
  <Cast step={3}>
    {ribs.map(({ tone, d }) => (
      <Cast key={d} step={2}>
        <Sheet tone={tone} lamp={[-6, 18, 86]} d={d} />
      </Cast>
    ))}
    <Cast step={1}>
      <Fold
        tone="stem"
        lit="M-13 -47C-9 -54 -9.5 -62 -15.5 -70C-12 -73.5 -8 -75.5 -4 -76C-3 -66 -1.5 -57 -2 -44C-6 -43.5 -10 -44.5 -13 -47Z"
        shade="M-4 -76C-1.5 -76.4 1 -76.2 3 -75.4C4 -67 8 -57 17 -49C12 -45 5 -43.5 -2 -44C-1.5 -57 -3 -66 -4 -76Z"
      />
      <Sheet
        tone="stem-cut"
        edge={0}
        d="M-15.5 -70C-13 -75 -3 -78.5 3 -75.4C1 -71 -8 -67.5 -15.5 -70Z"
      />
    </Cast>
    <Line
      tone="stem"
      width={1.3}
      d="M11 -55C20 -69 37 -66 34 -56C32 -49 22 -52 26 -59"
    />
  </Cast>
);

/** What shines in its holes. The wall of the shell shows above it. */
function Inside({ tone }: { tone: "fire" | "coals" }) {
  const id = useId();
  return (
    <>
      <clipPath id={id}>
        <path d={holes} />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        <g transform="translate(-0.4 2.8)">
          <Sheet tone={tone} edge={0} lamp={[...FLAME, 72]} d={face} />
        </g>
      </g>
      <Sheet tone={tone} edge={0} d={gap} />
    </>
  );
}

/** Its holes, without grain. When the flame ducks, they are as dim as this. */
export const JackHoles = () => (
  <>
    <g transform="translate(0.7 0.9)">
      <Sheet tone="rim" edge={0} d={holes} />
    </g>
    <Sheet tone="flesh" edge={0} lamp={[...FLAME, 84]} d={holes} />
    <Inside tone="coals" />
  </>
);

/** The fire in them, for the Firelight that lies over them. */
export const JackFire = () => <Inside tone="fire" />;
