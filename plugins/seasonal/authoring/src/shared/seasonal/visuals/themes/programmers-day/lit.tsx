// What the kit has no part for: light that falls on a sheet from a lamp close by, a
// strip that turns in the light, and the halo of a small lamp.
import { useId } from "react";
import type { TapeRun } from "./ribbon";

type Stop = readonly [color: string, at: number];
/** A lamp in the drawing and how far it reaches. */
export type LampPlace = readonly [x: number, y: number, reach: number];

const Stops = ({ stops }: { stops: readonly Stop[] }) => (
  <>
    {stops.map(([color, at]) => (
      <stop key={at} offset={at.toFixed(3)} stopColor={color} />
    ))}
  </>
);

/** A shape in the light of a lamp nearby. The colours run from the lamp outwards. */
export function Lit({
  d,
  lamp: [cx, cy, r],
  stops,
}: {
  d: string;
  lamp: LampPlace;
  stops: readonly Stop[];
}) {
  const id = useId();
  return (
    <>
      <radialGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        cx={cx}
        cy={cy}
        r={r}
      >
        <Stops stops={stops} />
      </radialGradient>
      <path fill={`url(#${id})`} d={d} />
    </>
  );
}

/** Holes with the pilot lamp behind them: the nearer, the brighter. */
export const LitHoles = ({
  d,
  lamp: [x, y],
}: {
  d: string;
  lamp: LampPlace;
}) => (
  <Lit
    d={d}
    lamp={[x, y, 150]}
    stops={[
      ["var(--programmers-hole-core)", 0.1],
      ["var(--programmers-hole-near)", 0.32],
      ["var(--programmers-hole-far)", 0.62],
      ["var(--programmers-hole-dark)", 0.94],
    ]}
  />
);

/** What the pilot lamp lays on the paper around it. */
export const PilotLight = ({
  d,
  lamp,
  strength,
}: {
  d: string;
  lamp: LampPlace;
  strength: number;
}) => (
  <Lit
    d={d}
    lamp={lamp}
    stops={[1, 0.62, 0.28, 0.08, 0].map((share, step) => [
      `color-mix(in srgb, var(--programmers-pilot) ${Math.max(0.4, share * strength * 100)}%, transparent)`,
      step / 4,
    ])}
  />
);

/** One run of a tape: the light turns with the strip, so its shade does too. */
export function Strip({
  run: { band, back, holes, from, to, light },
  lamp,
}: {
  run: TapeRun;
  /** The pilot lamp, for a tape that hangs beside it. */
  lamp?: LampPlace;
}) {
  const id = useId();
  const tone = back ? "tape-back" : "tape";
  return (
    <>
      <linearGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        x1={from[0].toFixed(1)}
        y1={from[1].toFixed(1)}
        x2={to[0].toFixed(1)}
        y2={to[1].toFixed(1)}
      >
        <Stops
          stops={light.map(({ at, room, lamp: own }) => [
            `color-mix(in oklab, var(--programmers-pilot-paper) ${Math.round(own * 100)}%, color-mix(in oklab, var(--tone-${tone}-lit) ${Math.round(room * 100)}%, var(--tone-${tone}-shade)))`,
            at,
          ])}
        />
      </linearGradient>
      <path className="kit-edge" fill={`var(--tone-${tone}-edge)`} d={band} />
      <path fill={`url(#${id})`} d={band} />
      {lamp ? (
        <LitHoles d={holes} lamp={lamp} />
      ) : (
        <path fill="var(--tone-punched-lit)" d={holes} />
      )}
    </>
  );
}

/** The light around a small thing that shines by itself. */
export function Shine({
  x,
  y,
  r,
  rise = r,
  color,
}: {
  x: number;
  y: number;
  r: number;
  /** How far it reaches up and down, where the slot has less room than to the sides. */
  rise?: number;
  color: string;
}) {
  const id = useId();
  return (
    <>
      <radialGradient id={id}>
        <Stops
          stops={[
            [color, 0],
            [`color-mix(in srgb, ${color} 58%, transparent)`, 0.25],
            [`color-mix(in srgb, ${color} 24%, transparent)`, 0.5],
            [`color-mix(in srgb, ${color} 6%, transparent)`, 0.75],
            // Not 0 %, which is black and leaves a grey ring on white.
            [`color-mix(in srgb, ${color} 0.4%, transparent)`, 1],
          ]}
        />
      </radialGradient>
      <ellipse cx={x} cy={y} rx={r} ry={rise} fill={`url(#${id})`} />
    </>
  );
}
