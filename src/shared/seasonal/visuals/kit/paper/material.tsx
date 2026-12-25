import { type CSSProperties, type ReactNode, useId } from "react";
import { cn } from "@/shared/lib/cn";
import type { Folded } from "./scissors";

/*
 * Cut paper. A tone is one stock. The theme.css of an occasion gives each of its
 * tones three colours, on the class around its art and once for each scheme:
 *   --tone-snow-lit    the corner that faces the light
 *   --tone-snow-shade  the corner that looks away from it
 *   --tone-snow-edge   the cut edge that catches the light
 * and --ink, the colour of every shadow, and --glow, what the lamp lays on the edges
 * near it. A colour that is missing shows as hot magenta, and tones.test.tsx fails.
 */
const colour = (tone: string, part: "lit" | "shade" | "edge") =>
  `var(--tone-${tone}-${part}, #f0f)`;

/** What the light does across one piece. A `<stop>` inherits variables but no
 * `stop-color`, and it takes them from here and not from the shape it fills. So
 * every piece has a gradient of its own that names its colours. */
function Light({
  id,
  from,
  to,
  lamp,
}: {
  id: string;
  from: string;
  to: string;
  lamp?: LampPlace;
}) {
  const stops = (
    <>
      <stop offset="0" stopColor={from} />
      <stop offset="1" stopColor={to} />
    </>
  );
  if (!lamp) {
    return (
      <linearGradient id={id} x1="0" y1="0" x2="0.62" y2="1">
        {stops}
      </linearGradient>
    );
  }
  const [cx, cy, r] = lamp;
  return (
    <radialGradient
      id={id}
      gradientUnits="userSpaceOnUse"
      cx={cx}
      cy={cy}
      r={r}
    >
      {stops}
    </radialGradient>
  );
}

/** Fibres of the sheet as a relief under the one light. The flood evens it out:
 * CSS can set how much for each scheme, which it cannot do for the numbers of a
 * filter. */
function Grain({ id, box }: { id: string; box: readonly number[] }) {
  const [x, y, width, height] = box;
  return (
    <filter
      id={id}
      filterUnits="userSpaceOnUse"
      x={x - 48}
      y={y - 48}
      width={width + 96}
      height={height + 96}
      colorInterpolationFilters="sRGB"
    >
      <feTurbulence
        type="fractalNoise"
        baseFrequency="0.85 1"
        numOctaves="2"
        seed="8"
      />
      <feDiffuseLighting
        surfaceScale="0.5"
        diffuseConstant="1.155"
        lightingColor="#fff"
        result="relief"
      >
        <feDistantLight azimuth="235" elevation="60" />
      </feDiffuseLighting>
      <feFlood className="kit-paper-even" />
      <feMerge result="tooth">
        <feMergeNode in="relief" />
        <feMergeNode />
      </feMerge>
      <feComposite
        in="SourceGraphic"
        in2="tooth"
        operator="arithmetic"
        k1="1"
      />
    </filter>
  );
}

export interface PaperProps {
  /** As in SVG. A drawing that nothing else sizes is as large as its viewBox says,
   * so one unit is one px. */
  readonly viewBox: string;
  /** The tooth of the paper, for set pieces: trim under 20 px only looks dirty
   * with it. The drawing then has to stay inside its viewBox. */
  readonly grain?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly children: ReactNode;
}

/** The one svg an author writes. Later children lie over earlier ones. */
export function Paper({
  viewBox,
  grain,
  className,
  style,
  children,
}: PaperProps) {
  const id = useId();
  const box = viewBox.split(" ").map(Number);
  const [left, top, wide, high] = box;
  return (
    <svg
      className={cn("kit-paper", className)}
      style={
        {
          "--kit-left": left,
          "--kit-top": top,
          "--kit-wide": wide,
          "--kit-high": high,
          ...style,
        } as CSSProperties
      }
      data-grain={grain && ""}
      viewBox={viewBox}
      aria-hidden="true"
      focusable="false"
    >
      {grain ? (
        <>
          <Grain id={id} box={box} />
          <g filter={`url(#${id})`}>{children}</g>
        </>
      ) : (
        children
      )}
    </svg>
  );
}

/** A lamp inside the set: its place in the drawing and how far it reaches. */
type LampPlace = readonly [x: number, y: number, reach: number];

/** Width of the lit cut edge: 0 leaves it out. Without a value it is right for
 * the size of the drawing. */
interface Cut {
  readonly tone: string;
  readonly edge?: number;
}

const edgeStyle = (edge: number | undefined) =>
  edge === undefined
    ? undefined
    : ({ "--kit-edge": `${edge}px` } as CSSProperties);

function Edge({ tone, edge, d }: Cut & { d: string }) {
  if (edge === 0) return null;
  return (
    <path
      className="kit-edge"
      style={edgeStyle(edge)}
      fill={colour(tone, "edge")}
      d={d}
    />
  );
}

export interface SheetProps extends Cut {
  /** The shape, from scissors.ts or by hand. All shapes there run clockwise, so
   * those joined into one text are one sheet without a seam. */
  readonly d: string;
  /** Lights the sheet from a lamp in the set instead of from the room. */
  readonly lamp?: LampPlace;
}

/** One cut shape: the face, and the lit edge along the sides that face the light. */
export function Sheet({ tone, d, edge, lamp }: SheetProps) {
  const id = useId();
  return (
    <>
      <Light
        id={id}
        from={colour(tone, "lit")}
        to={colour(tone, "shade")}
        lamp={lamp}
      />
      <Edge tone={tone} edge={edge} d={d} />
      <path fill={`url(#${id})`} d={d} />
    </>
  );
}

export interface FoldProps extends Cut, Folded {}

/** One folded shape: a half that faces the light and a half that looks away. */
export function Fold({ tone, lit, shade, edge }: FoldProps) {
  const id = useId();
  const [bright, dark] = [colour(tone, "lit"), colour(tone, "shade")];
  return (
    <>
      <Light
        id={`${id}l`}
        from={bright}
        to={`color-mix(in oklab, ${bright} 45%, ${dark})`}
      />
      <Light
        id={`${id}s`}
        from={dark}
        to={`oklch(from ${dark} calc(l - 0.085) c h)`}
      />
      <Edge tone={tone} edge={edge} d={lit + shade} />
      <path fill={`url(#${id}l)`} d={lit} />
      <path fill={`url(#${id}s)`} d={shade} />
    </>
  );
}

export interface LineProps {
  readonly tone: string;
  /** An open line, as from curve() or rope(). */
  readonly d: string;
  readonly width: number;
}

/** A thread, a rope, a stem, a vein: what is too thin to be cut. */
export function Line({ tone, d, width }: LineProps) {
  return (
    <path
      className="kit-line"
      stroke={colour(tone, "lit")}
      strokeWidth={width}
      d={d}
    />
  );
}

export interface CastProps {
  /**
   * How high the piece lies over what is below it.
   * 1 touches it: trim, parts of one thing. 2 is one sheet higher: tiers, near
   * land. 3 stands free of it: a set piece. 4 hangs well in front: a lamp.
   */
  readonly step: 1 | 2 | 3 | 4;
  /** For a piece near the lamp: the way to it in whole px, [1, 0] when it burns on
   * the right. The edge on that side gets the --glow of the occasion. */
  readonly glow?: readonly [x: number, y: number];
  readonly children: ReactNode;
}

/** The shadow of a piece, down and to the right, in the ink of the occasion. */
export function Cast({ step, glow, children }: CastProps) {
  return (
    <g
      className="kit-cast"
      style={
        glow &&
        ({
          "--kit-lit": `drop-shadow(${glow[0]}px ${glow[1]}px 0 var(--glow, #f0f))`,
        } as CSSProperties)
      }
      data-step={step}
    >
      {children}
    </g>
  );
}
