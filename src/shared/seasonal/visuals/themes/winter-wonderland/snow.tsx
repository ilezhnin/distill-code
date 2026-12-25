// Snow in three depths: a fine haze of it, open paper flakes, blurred ones close by.
import type { ReactNode } from "react";
import {
  Cast,
  createParticles,
  Fold,
  flake,
  Paper,
  seededRandom,
} from "../../kit";

type Dot = readonly [x: number, y: number, radius: number];

/** Soft round flakes, in percent of the box, that fall as one moving piece with the
 * open flake among them: a field has 64 pieces at most. They are one background, since
 * the whole field has 400 of them. */
const Flurry = ({
  dots,
  children,
}: {
  dots: readonly Dot[];
  children?: ReactNode;
}) => (
  <span
    className="wonderland-flurry"
    style={{
      background: dots
        .map(([x, y, radius]) => {
          const size = `${(radius * 2).toFixed(2)}%`;
          return `var(--wonderland-dot) ${x.toFixed(1)}% ${y.toFixed(1)}% / ${size} ${size} no-repeat`;
        })
        .join(", "),
    }}
  >
    {children}
  </span>
);

/** Fine snow in the distance, scattered evenly over its box. */
function fineSnow(seed: string) {
  const random = seededRandom(seed);
  const cell = () => 0.12 + random() * 0.76;
  const dots = Array.from({ length: 16 }, (_, index): Dot => {
    const x = ((index % 4) + cell()) * 25;
    const y = (Math.floor(index / 4) + cell()) * 25;
    return [x, y, 0.6 + random() * 0.7];
  });
  return <Flurry key={seed} dots={dots} />;
}

/** One open flake and round ones around it. */
const openFlake = (shape: Parameters<typeof flake>[0], ...dots: Dot[]) => (
  <Flurry key={shape.cut} dots={dots}>
    <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <Cast step={1}>
        <Fold tone="flake" edge={0.5} {...flake(shape)} />
      </Cast>
    </svg>
  </Flurry>
);

/** An open flake so close by that it is out of focus. */
const close = (cut: "leaf" | "lace" | "petal") => (
  <Paper key={cut} viewBox="-12 -12 24 24">
    <Fold tone="flake" {...flake({ r: 11, cut })} />
  </Paper>
);

export const Snow = createParticles({
  seed: "winter-wonderland",
  motion: "fall",
  lean: 0.2,
  sway: 26,
  gust: 80,
  far: {
    count: 22,
    size: [200, 290],
    opacity: 1,
    seconds: [54, 76],
    sprites: [fineSnow("a"), fineSnow("b"), fineSnow("c")],
  },
  middle: {
    count: 26,
    size: [74, 124],
    opacity: 0.95,
    seconds: [32, 48],
    sprites: [
      openFlake(
        { x: 27, y: 30, r: 10, cut: "lace" },
        [76, 48, 4.6],
        [44, 86, 3.4],
      ),
      <Flurry
        key="three"
        dots={[
          [20, 24, 4],
          [80, 40, 5],
          [42, 82, 3.2],
        ]}
      />,
      openFlake(
        { x: 66, y: 66, r: 9, turn: 14, cut: "barbed" },
        [18, 34, 4.2],
        [76, 12, 3.4],
      ),
      <Flurry
        key="other three"
        dots={[
          [30, 14, 4.6],
          [12, 70, 3.2],
          [82, 78, 3.8],
        ]}
      />,
    ],
    turn: { kind: "rock", seconds: 11 },
    tilt: 24,
  },
  near: {
    count: 11,
    size: [28, 46],
    opacity: 0.5,
    seconds: [19, 28],
    sprites: [close("leaf"), close("lace"), close("petal")],
    turn: { kind: "rock", seconds: 9 },
    tilt: 28,
    blur: 1.8,
  },
});
