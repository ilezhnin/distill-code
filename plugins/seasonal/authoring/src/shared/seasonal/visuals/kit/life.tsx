import { type CSSProperties, type ReactNode, useId } from "react";
import { keepTime } from "./clock";
import { onBeat, seededRandom, windDelay } from "./field";
import { Paper, Sheet } from "./paper/material";
import { disc } from "./paper/scissors";
import { flame } from "./paper/things";

/*
 * What lives in a picture: fire, the light it gives, smoke, and snow that the wind takes.
 * The curves are in baked.test.ts, which reads these numbers: how much one loop of each
 * holds, and the shortest and the longest loop in seconds.
 */
/** Moments between which a flame moves. */
export const FLICKERS = 80;
export const FLAME_SECONDS = [48, 72] as const;
/** Moments between which a lit room gets brighter or darker. */
export const BLINKS = 34;
export const ROOM_SECONDS = [56, 80] as const;
/** Clouds of one plume that are in the air at once, and how many puffs each of these
 * sheets stands for before it begins again. */
export const PLUME = 3;
export const PUFFS = 12;
/** Swings to both sides of what hangs. A prime number: two toys whose loops are some
 * beats apart would else swing side by side. */
export const DANGLES = 23;

const mix = ([from, to]: readonly [number, number], share: number) =>
  from + (to - from) * share;

/** A loop and a place in it that belong to `name` alone. */
function pace(name: string, seconds: readonly [number, number]) {
  const random = seededRandom(name);
  const loop = onBeat(mix(seconds, random()), random());
  return { "--time": `${loop.seconds}s`, "--late": `${loop.delay}s` };
}

export interface FlameProps {
  /** The end of its wick, in px of the box around it. */
  readonly x: number;
  readonly y: number;
  readonly height: number;
  /** The tone of the flame, and of its bright heart if it is large enough for one. */
  readonly tone?: string;
  readonly heart?: string;
  /** Its bloom in the coordinates of the flame: 0 0 is the end of the wick. */
  readonly children?: ReactNode;
  /** Any word. A `Firelight` follows the flame with this name. Without one no two
   * flames burn alike. */
  readonly name?: string;
}

/** One flame that wavers for itself. Its foot stays on the wick, its tip leans and
 * stretches, and its bloom goes with it. Keep the bloom within 32 px around it. */
export function Flame({
  x,
  y,
  height,
  tone = "flame",
  heart,
  children,
  name = `${x}/${y}`,
}: FlameProps) {
  const room = height * 0.4;
  return (
    <span
      className="kit-flame"
      onAnimationStart={keepTime}
      style={
        { "--x": x, "--y": y, ...pace(name, FLAME_SECONDS) } as CSSProperties
      }
    >
      <Paper viewBox={`${-room} ${-height * 1.1} ${room * 2} ${height * 1.2}`}>
        {children}
        <Sheet tone={tone} edge={0} d={flame({ x: 0, base: 0, height })} />
        {heart && (
          <Sheet
            tone={heart}
            edge={0}
            d={flame({ x: 0, base: -height * 0.05, height: height * 0.53 })}
          />
        )}
      </Paper>
    </span>
  );
}

export type FirelightProps = {
  /** Papers in the coordinates of the box around it, or Glows. */
  readonly children: ReactNode;
} & (
  | {
      /** Any word: the windows of this room dim and recover together, and like those
       * of no other room. */
      readonly room: string;
      readonly flame?: undefined;
    }
  | {
      /** The name of the Flame that it falls from. */
      readonly flame: string;
      readonly room?: undefined;
    }
);

/** Light from a fire: the windows of one house, or what a flame lays on the snow. */
export function Firelight({ room, flame, children }: FirelightProps) {
  return (
    <span
      className="kit-firelight"
      data-of={flame === undefined ? "room" : "flame"}
      onAnimationStart={keepTime}
      style={
        (flame === undefined
          ? pace(room, ROOM_SECONDS)
          : pace(flame, FLAME_SECONDS)) as CSSProperties
      }
    >
      {children}
    </span>
  );
}

/** The part of the whole way that one cloud covers when it has grown. baked.test.ts
 * carries it over the rest. */
export const CLOUD = 0.6;
/** How a heap of smoke thins out from its bright side to its edge: share of the radius,
 * how much of it is left, and whether the light still falls on it. */
const THIN = [
  [0, 0.7, "lit"],
  [0.36, 0.6, "lit"],
  [0.64, 0.36, "shade"],
  [0.84, 0.13, "shade"],
  [1, 0, "shade"],
] as const;

/** One cloud of a plume with its foot in the mouth of the chimney at 0 0: soft heaps
 * along the way, each so close to the next that no single one shows. It is a thread at
 * its foot and `size` px to both sides at its head. */
function Cloud({
  rise,
  drift,
  size,
  tone,
  seed,
}: Required<Pick<SmokeProps, "rise" | "drift" | "size" | "tone">> & {
  readonly seed: string;
}) {
  const id = useId();
  const random = seededRandom(seed);
  const start = random();
  const length = Math.hypot(rise, drift) * CLOUD;
  const heaps: (readonly [x: number, y: number, r: number])[] = [];
  for (let way = 0, order = 0; way < 1; order += 1) {
    const wide = size * (0.16 + 0.84 * way);
    const r = wide * (0.66 + 0.14 * random());
    // Smoke goes up and then with the wind, and it winds a little on its way.
    const [along, up] = [
      CLOUD * way ** 1.35 * drift,
      CLOUD * way ** 0.9 * rise,
    ];
    const aside = (wide - r) * Math.sin(2 * Math.PI * (start + order * 0.17));
    const turn = Math.atan2(rise, drift * (0.4 + way));
    heaps.push([
      along + aside * Math.sin(turn),
      -up + aside * Math.cos(turn),
      r,
    ]);
    way += (r * 0.6) / length;
  }
  const [left, top] = [
    Math.min(...heaps.map(([x, , r]) => x - r)),
    Math.min(...heaps.map(([, y, r]) => y - r)),
  ];
  const [right, bottom] = [
    Math.max(...heaps.map(([x, , r]) => x + r)),
    Math.max(...heaps.map(([, y, r]) => y + r)),
  ];
  const p = (value: number) => value.toFixed(2);
  return (
    <Paper viewBox={[left, top, right - left, bottom - top].map(p).join(" ")}>
      <radialGradient id={id} fx="0.42" fy="0.36">
        {THIN.map(([offset, share, side]) => (
          <stop
            key={offset}
            offset={offset}
            stopColor={`var(--tone-${tone}-${side}, #f0f)`}
            stopOpacity={share}
          />
        ))}
      </radialGradient>
      {heaps.map(([x, y, r]) => (
        <circle key={r} cx={p(x)} cy={p(y)} r={p(r)} fill={`url(#${id})`} />
      ))}
    </Paper>
  );
}

export interface SmokeProps {
  /** The mouth of the chimney, in px of the box around it. */
  readonly x: number;
  readonly y: number;
  /** How far up the last of it is gone. Nothing of it is ever higher than `size` above
   * that. */
  readonly rise: number;
  /** How far still air carries it to the right by then, below 0 to the left. A gust
   * adds two thirds of `rise`. */
  readonly drift: number;
  /** Half the width of the plume at its end. A fifth of its way reads as smoke, less
   * as a thread. */
  readonly size: number;
  readonly tone?: string;
}

/** Smoke from a chimney: one soft plume that rises, wavers, widens, thins out and leans
 * with the wind. It is three clouds, each of which grows out of the chimney under the one
 * before it and lets go when the next one has begun. */
export function Smoke({ x, y, rise, drift, size, tone = "smoke" }: SmokeProps) {
  const random = seededRandom(`smoke ${x}/${y}`);
  const way = Math.hypot(rise, drift);
  const loop = onBeat(PUFFS * (6.6 + 0.06 * way + 0.8 * random()), random());
  return (
    <span
      className="kit-smoke"
      data-blow={drift < 0 ? "left" : undefined}
      onAnimationStart={keepTime}
      style={
        {
          "--x": x,
          "--y": y,
          "--rise": rise,
          "--drift": Math.abs(drift),
          "--time": `${loop.seconds}s`,
          "--late": `${loop.delay}s`,
        } as CSSProperties
      }
    >
      {Array.from({ length: PLUME }, (_, order) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: the clouds never change
          key={order}
          className="kit-puff"
          style={
            { "--at": ((order + 0.5) / PLUME).toFixed(3) } as CSSProperties
          }
        >
          <Cloud
            rise={rise}
            drift={Math.abs(drift)}
            size={size}
            tone={tone}
            seed={`${x}/${y}/${order}`}
          />
        </span>
      ))}
    </span>
  );
}

export interface SpindriftProps {
  /** The boughs it lies on: their upper left corner and their size. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** How far a gust carries it to the right, and how far it sinks on the way. */
  readonly blow: number;
  readonly fall: number;
  readonly tone?: string;
  readonly specks?: number;
}

/** Snow that a gust takes from a tree. Between the gusts there is none. */
export function Spindrift({
  x,
  y,
  width,
  height,
  blow,
  fall,
  tone = "snow",
  specks = 5,
}: SpindriftProps) {
  const random = seededRandom(`spindrift ${x}/${y}`);
  return Array.from({ length: specks }, (_, order) => {
    const r = 0.8 + 0.9 * random();
    const way = 0.7 + 0.5 * random();
    return (
      <span
        // biome-ignore lint/suspicious/noArrayIndexKey: the specks never change
        key={order}
        className="kit-speck"
        onAnimationStart={keepTime}
        style={
          {
            "--x": (x + width * random()).toFixed(1),
            "--y": (y + (height * (order + random())) / specks).toFixed(1),
            "--blow": (blow * way).toFixed(1),
            "--fall": (fall * way).toFixed(1),
            "--late": `${windDelay(random() * 1.4)}s`,
          } as CSSProperties
        }
      >
        <Paper viewBox={`${-r} ${-r} ${r * 2} ${r * 2}`}>
          <Sheet tone={tone} edge={0} d={disc(0, 0, r)} />
        </Paper>
      </span>
    );
  });
}
