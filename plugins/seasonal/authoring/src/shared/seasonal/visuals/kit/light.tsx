import type { CSSProperties } from "react";
import { keepTime } from "./clock";
import { onBeat, seededRandom } from "./field";

/** What a light is made of. light.css tells why these are elements. */
const drawing = (
  <>
    <span className="kit-beam" />
    <span className="kit-grain" />
  </>
);

export interface GlowProps {
  /** Any CSS colour. Its alpha counts, so one variable can tune a scheme. */
  readonly color: string;
  /** Centre in percent of the positioned box around it. */
  readonly x: number;
  readonly y: number;
  /** Diameter in px, or width and height of a pool of light on the ground. In a
   * MarginPiece it shrinks with the piece. */
  readonly size: number | readonly [number, number];
  /** Alpha in the middle at full intensity, 0 to 1. */
  readonly strength: number;
  /** `flicker` for a flame, `breath` for a lamp. Without it the light rests. */
  readonly pulse?: "flicker" | "breath";
}

/** A small light: the halo of a lamp, a candle, or its pool on the ground. */
export function Glow({ color, x, y, size, strength, pulse }: GlowProps) {
  const [width, height] = typeof size === "number" ? [size, size] : size;
  // Two candles side by side never flicker together.
  const random = seededRandom(`${color}/${x}/${y}/${width}`);
  const loop = onBeat(48 + random() * 18, random());
  return (
    <span
      aria-hidden="true"
      className="kit-glow"
      data-pulse={pulse}
      onAnimationStart={pulse && keepTime}
      style={
        {
          left: `${x}%`,
          top: `${y}%`,
          "--width": width,
          "--height": height,
          "--color": color,
          "--strength": strength,
          "--pulse-time": pulse && `${loop.seconds}s`,
          "--pulse-delay": pulse && `${loop.delay}s`,
        } as CSSProperties
      }
    >
      {drawing}
    </span>
  );
}

export interface LampProps {
  /**
   * Three to five colours from the lamp outwards, for example a warm core, copper,
   * wine and violet. They have to walk around the wheel towards the panel's own hue:
   * warm light that only gets thinner over a cold panel turns brown.
   */
  readonly hues: readonly [string, string, string, string?, string?];
  /** Its centre in px of the box or the MarginPiece around it. */
  readonly x: number;
  readonly y: number;
  /** Where the last trace ends, in px from the centre. */
  readonly reach: number;
  /** How brightly it is lit, 0 to 1. */
  readonly strength?: number;
  /** What its holes throw on the wall: path data around 0 0, 260 px at most. */
  readonly pattern?: string;
  /** Lights the two edges of the chat panel beside it. For a piece in a corner. */
  readonly edge?: boolean;
}

/** The share of `reach` that each colour takes, and how much of it is left. */
const share = (order: number, count: number) =>
  0.34 + (0.66 * order) / (count - 1);
const depth = (order: number, count: number) =>
  0.85 - (0.3 * order) / (count - 1);

/**
 * The one lamp of an occasion. Its colours lie over each other as soft discs, the
 * widest below. The two in the middle breathe, the others are still.
 */
export function Lamp({
  hues,
  x,
  y,
  reach,
  strength = 1,
  pattern,
  edge,
}: LampProps) {
  const lit = hues.filter((hue) => hue !== undefined);
  const discs = lit.map((hue, order) => (
    <span
      key={hue}
      className="kit-beam"
      style={
        {
          "--color": hue,
          "--share": share(order, lit.length).toFixed(3),
          "--depth": depth(order, lit.length).toFixed(3),
        } as CSSProperties
      }
    />
  ));
  const random = seededRandom(`${x}/${y}/${reach}`);
  const loop = onBeat(52 + random() * 18, random());
  const style = {
    "--x": x,
    "--y": y,
    "--reach": reach,
    "--strength": strength,
    "--heart": share(1, lit.length).toFixed(3),
    "--near": lit[0],
    "--far": lit[1],
    "--pulse-time": `${loop.seconds}s`,
    "--pulse-delay": `${loop.delay}s`,
  } as CSSProperties;
  return (
    <>
      {edge && (
        <span aria-hidden="true" className="kit-lamp-edge" style={style} />
      )}
      <span aria-hidden="true" className="kit-lamp" style={style}>
        <span className="kit-lamp-still">
          {discs.slice(2).reverse()}
          {pattern && (
            <svg
              className="kit-lamp-pattern"
              viewBox="-260 -260 520 520"
              aria-hidden="true"
              focusable="false"
            >
              <path d={pattern} />
            </svg>
          )}
          <span className="kit-grain" />
        </span>
        <span
          className="kit-lamp-heart"
          data-pulse="breath"
          onAnimationStart={keepTime}
        >
          {discs.slice(0, 2).reverse()}
          <span className="kit-grain" />
        </span>
      </span>
    </>
  );
}
