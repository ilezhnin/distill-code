// Gourds that nobody has carved. They stand beside the lamp and take its light.
import { Cast, disc, Fold, Line, Paper, Sheet } from "../../kit";
import { placed, rib } from "./shapes";

type Lamp = readonly [x: number, y: number, reach: number];

/** Around the middle of its foot, 52 wide and 34 high without the stem. */
export const Ghost = ({ lamp }: { lamp: Lamp }) => (
  <Cast step={2}>
    <Cast step={1}>
      <Sheet
        tone="ghost3"
        lamp={lamp}
        d={rib(-19.5, [-28, -2.5], 7) + rib(19.5, [-28, -2.5], 7)}
      />
    </Cast>
    <Cast step={1}>
      <Sheet
        tone="ghost2"
        lamp={lamp}
        d={rib(-12, [-31.5, -1], 10) + rib(12.5, [-31.5, -1], 10)}
      />
    </Cast>
    <Cast step={1}>
      <Sheet tone="ghost1" lamp={lamp} d={rib(0, [-33.5, 0], 10.5)} />
    </Cast>
    <Fold
      tone="stem"
      lit="M-4.5 -31C-2.8 -35 -3 -39 0.5 -43.5L2.6 -42.6C1.2 -39 0.8 -35 0.6 -30.2C-1.2 -29.6 -3 -30 -4.5 -31Z"
      shade="M2.6 -42.6L4.5 -41.5C3 -38 3.4 -34.5 5.8 -31.2C4.2 -30 2.4 -29.8 0.6 -30.2C0.8 -35 1.2 -39 2.6 -42.6Z"
    />
  </Cast>
);

const bottle =
  "M-13.5 -11C-13.5 -19 -8 -22 -6.5 -28C-5.5 -33 -8.5 -38 -4 -43C-1 -46 4 -45.5 5.5 -42C7.5 -37 4.5 -33 5.5 -28C7 -22 14 -19 14 -11C14 -3.5 8 0 0.3 0C-7.5 0 -13.5 -3.5 -13.5 -11Z";

/** Half ochre and half green, as gourds are. 28 wide and 46 high. */
export const Bottle = ({ lamp }: { lamp: Lamp }) => (
  <Cast step={2}>
    <Sheet tone="ochre" lamp={lamp} d={bottle} />
    <Sheet
      tone="marrow"
      edge={0}
      lamp={lamp}
      d="M-12.8 -15.5C-10.5 -13 -8.5 -17.5 -5.8 -15C-3.5 -12.8 -2.2 -17.8 0.6 -15.5C3 -13.5 4.4 -18 7.2 -15.3C9.4 -13.3 11 -16.5 13.2 -15C13.7 -13.8 14 -12.5 14 -11C14 -3.5 8 0 0.3 0C-7.5 0 -13.5 -3.5 -13.5 -11C-13.5 -12.7 -13.3 -14.2 -12.8 -15.5Z"
    />
    <Line
      tone="ochre"
      width={0.9}
      d="M-7.5 -12.5C-8.6 -8 -7.4 -4 -5 -1.2M1 -13C0.8 -8.5 1 -4.5 1.4 -1M8.3 -12.5C9.8 -8 8.6 -4 6.4 -1.2"
    />
    <Line tone="stem" width={2.2} d="M-0.5 -43.5C-1 -48 -4 -50.5 -7.5 -50" />
  </Cast>
);

/** A face for a small one, on a gourd of 100. */
const GRIN =
  "M-29 -44C-25 -56 -19 -64 -14 -69C-9 -62 -6 -54 -5 -44C-12 -48 -21 -48 -29 -44Z" +
  "M5 -44C7 -55 12 -64 17 -70C23 -63 27 -54 30 -44C22 -48 13 -48 5 -44Z" +
  "M-37 -34C-30 -29 -23 -26 -16 -25L-15 -31L-4 -30L-4 -24C10 -23.5 25 -27 37 -35C32 -16 18 -7 0 -7C-18 -7 -32 -16 -37 -34Z";
const STEM =
  "M-5 -68C-3 -76 -5 -84 -11 -92L1 -97C4 -88 7 -78 13 -70C8 -66 0 -65 -5 -68Z";

/** The holes of a lit one: `fire` for good, or `dim` under a Grin that wavers. */
const Holes = ({ tone, d }: { tone: "fire" | "dim"; d: string }) => (
  <>
    <g transform="translate(0 0.35)">
      <Sheet tone="rim" edge={0} d={d} />
    </g>
    <Sheet tone={tone} edge={0} d={d} />
  </>
);

/** A box around (x, 0) for what lies over a drawing. All its numbers are even: that is a
 * whole px of the display at 150 % too, so both have the same edges. */
export const over = (x: number, wide: number, high: number) =>
  [Math.floor((x - wide / 2) / 2), -high / 2, wide / 2 + 1, high / 2 + 1]
    .map((half) => 2 * half)
    .join(" ");

/** The fire in the face of a dim Gourd, for a Firelight in the same place. */
export const Grin = ({ x, width }: { x: number; width: number }) => (
  <Paper viewBox={over(x, 18, 18)}>
    <Sheet tone="fire" edge={0} d={placed(GRIN, x, 0, width / 100)} />
  </Paper>
);

/**
 * A small gourd that stands on (x, base), for the trim. With a grin it is lit. It
 * holds from 7 px, with the grin from 15.
 */
export function Gourd({
  x,
  base = 1,
  width,
  tone = "gourd",
  grin,
}: {
  x: number;
  base?: number;
  width: number;
  tone?: "gourd" | "ghost";
  grin?: "fire" | "dim";
}) {
  const k = width / 100;
  const cut = (across: number, top: number, foot: number, half: number) =>
    rib(x + across * k, [base - top * k, base - foot * k], half * k);
  const edge = width < 12 ? 0.3 : undefined;
  return (
    <Cast step={1}>
      <Sheet
        tone={`${tone}3`}
        d={cut(-33, 62, 5, 17) + cut(34, 61, 5, 16)}
        edge={edge}
      />
      <Sheet
        tone={`${tone}2`}
        d={cut(-17, 70, 1, 21) + cut(19, 69, 1, 21)}
        edge={edge}
      />
      <Sheet tone={`${tone}1`} d={cut(0, 72, 0, 19)} edge={edge} />
      <Sheet tone="stem" edge={0.3} d={placed(STEM, x, base, k)} />
      {grin && <Holes tone={grin} d={placed(GRIN, x, base, k)} />}
    </Cast>
  );
}

/** The light around a lit one: soft, and flat as the ground it falls on. */
export const Shine = ({
  x,
  y,
  r,
  flat = 0.45,
}: {
  x: number;
  y: number;
  r: number;
  flat?: number;
}) => (
  <g transform={`translate(${x} ${y}) scale(1 ${flat})`}>
    <Sheet tone="shine2" edge={0} lamp={[0, 0, r]} d={disc(0, 0, r)} />
    <Sheet
      tone="shine1"
      edge={0}
      lamp={[0, 0, r * 0.6]}
      d={disc(0, 0, r * 0.6)}
    />
  </g>
);
