import type { ReactElement } from "react";

/**
 * How the particles of a field travel.
 * - `fall`: from the top edge to the bottom, leaning with the wind
 * - `rise`: from the bottom edge up, fading out after `life` of the way
 * - `drift`: sideways across its zone, fading in and out at the zone's ends
 * - `hover`: wandering around one place
 * - `twinkle`: fixed in place, glinting
 * - `still`: fixed in place, no animation and no cost while idle
 */
export type ParticleMotion =
  | "fall"
  | "rise"
  | "drift"
  | "hover"
  | "twinkle"
  | "still";

/**
 * Where a layer lives. The column is the strip that text runs through.
 * - `split`: most particles in the free margins, a quiet few behind the text
 * - `margins`: only beside the column
 * - `column`: only behind the text, quiet
 * - `surface`: the whole width, and as quiet as in the column
 */
export type ParticleZone = "split" | "margins" | "column" | "surface";

/**
 * How a particle turns on its way.
 * - `flutter`: swings and tumbles, showing both sides: petals, leaves, confetti
 * - `rock`: swings without turning over: feathers, lanterns, bubbles
 * - `spin`: one slow flat turn after another: snow crystals, seeds
 */
export type ParticleTurn = "flutter" | "rock" | "spin";

/** One drawing that fills a square box, or the two sides of a thin thing. */
export type ParticleSprite =
  | ReactElement
  | { readonly front: ReactElement; readonly back: ReactElement };

/** A drawing that looks the same at every angle. It spares the loop of its turn. */
export interface RoundSprite {
  readonly round: ReactElement;
}

export interface ParticleLayer {
  /** Particles on a 2560x1440 surface. Smaller surfaces show their share. */
  readonly count: number;
  /** Smallest and largest particle in px. */
  readonly size: readonly [number, number];
  /**
   * Strength at full intensity, 0 to 1. A particle that passes behind the text
   * keeps a fifth of it.
   */
  readonly opacity: number;
  /**
   * Fastest and slowest, in seconds: one way across the surface for `fall`,
   * `rise` and `drift`, one round for `hover`, the pause between two glints
   * for `twinkle`. Large particles take the fast end.
   */
  readonly seconds?: readonly [number, number];
  /** Mixed evenly over the layer. */
  readonly sprites: readonly (ParticleSprite | RoundSprite)[];
  readonly zone?: ParticleZone;
  /** Seconds of one swing for `flutter` and `rock`, of one turn for `spin`. */
  readonly turn?: { readonly kind: ParticleTurn; readonly seconds: number };
  /** Average seconds between two glints of a travelling particle. */
  readonly twinkle?: number;
  /** Softness of a near layer in px. It is rasterised once with the sprite. */
  readonly blur?: number;
  /** Keep the drawing upright instead of giving each particle its own angle. */
  readonly upright?: boolean;
  /** Largest resting angle to each side in degrees, 180 without a value. A folded
   * thing keeps its lit half up with 30 for a flake and 36 for a star. */
  readonly tilt?: number;
}

export interface ParticleField {
  /** Any text. One seed always draws the same field. */
  readonly seed: string;
  readonly motion: ParticleMotion;
  readonly far?: ParticleLayer;
  readonly middle?: ParticleLayer;
  readonly near?: ParticleLayer;
  /** Sideways travel as a share of the height. Below 0 blows left. */
  readonly lean?: number;
  /** Slow side to side wandering of the middle layer in px. */
  readonly sway?: number;
  /** How far a gust carries the middle layer in px. 0 is still air. */
  readonly gust?: number;
  /** Share of the way after which a rising particle has burnt out. */
  readonly life?: number;
}

export type Depth = "far" | "middle" | "near";
export type PlacedZone = "left" | "right" | "column" | "surface";

export interface Cycle {
  readonly seconds: number;
  /** Negative, so the field starts in the middle of its motion. */
  readonly delay: number;
}

export interface PlacedParticle {
  readonly zone: PlacedZone;
  /** Place in its zone at time zero, 0 to 1 from the left and the top. */
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly opacity: number;
  /** Resting angle of the drawing and of its tumble in degrees. */
  readonly tilt: number;
  readonly face: number;
  /** Differs from particle to particle by up to a third: way, swing, range. */
  readonly vary: number;
  readonly sprite: number;
  readonly path?: Cycle;
  readonly turn?: Cycle & { readonly reverse: boolean };
  readonly glint?: Cycle;
  /** Smallest width step, 1 to 5, and smallest height step, 1 to 4, that show it. */
  readonly wide: number;
  readonly tall: number;
  /** Order in which particles join as the intensity rises, 0 to 1. */
  readonly rank: number;
}

/** A part of one layer that feels the wind together. */
export interface PlacedGroup {
  readonly depth: Depth;
  readonly zone: "margins" | "column" | "surface";
  /** Smallest width step, 1 to 5, that shows any of it. */
  readonly wide: number;
  readonly sway: Cycle;
  readonly gust: Cycle;
  readonly particles: readonly PlacedParticle[];
}

/**
 * What one loop of the shared keyframes in baked.css holds: the share of the
 * loop that each way across takes, swings or turns, glints, and rounds of a
 * hovering particle. More of them would wake an idle main thread less often,
 * but each of its frames would cost 10 to 20 % more while text streams.
 */
export const PASSES: readonly number[] = [
  0.047, 0.057, 0.045, 0.053, 0.05, 0.055, 0.044, 0.052, 0.049, 0.048, 0.056,
  0.046, 0.051, 0.043, 0.054, 0.05, 0.047, 0.055, 0.046, 0.052,
];
export const SWINGS = 40;
export const GLINTS = 18;
export const ROUNDS = 5;
/** Loop of the wind that a whole field shares. */
export const WIND_SECONDS = 576;

/** The delay of what feels every gust `late` seconds after the first. It is below 0, so
 * the loop runs from the start: one that waits for its turn joins the common clock late. */
export const windDelay = (late: number) =>
  Number((late - WIND_SECONDS).toFixed(2));

/**
 * Seconds from one beat to the next. The end of an iteration wakes the main thread for
 * two or three frames, and each of them works out the style of every running loop. So
 * the loops end together: on a beat of the clock that they all share, and on no other
 * moment.
 */
export const BEAT = 8;
/** A loop of about so many seconds, begun at a share of it, whose every end is on a beat. */
export function onBeat(seconds: number, at: number): Cycle {
  const beats = Math.max(1, Math.round(seconds / BEAT));
  // Below 0 even at the start, or it would wait for its first beat.
  return {
    seconds: beats * BEAT,
    delay: -BEAT * (1 + (Math.floor(at * beats) % beats)),
  };
}

/**
 * Every running animation costs each main-thread frame a little, also while
 * React streams text, so a field has a ceiling.
 */
export const MAX_MOVING = 64;

const DEPTHS: readonly Depth[] = ["far", "middle", "near"];
/** Large near shapes stay out of the text column. */
const COLUMN_SHARE: Readonly<Record<Depth, number>> = {
  far: 0.3,
  middle: 0.2,
  near: 0,
};
/** A white flake behind muted text on the dark panel may have an alpha of 0.2. */
const ZONE_STRENGTH: Readonly<Record<PlacedZone, number>> = {
  left: 1,
  right: 1,
  column: 0.2,
  surface: 0.2,
};
/** Zone sizes at 2560x1440. Only the spacing between particles uses them. */
const ZONE_WIDTH: Readonly<Record<PlacedZone, number>> = {
  left: 627,
  right: 627,
  column: 860,
  surface: 2115,
};
const ZONE_HEIGHT = 1340;
const WIDTH_STEPS = 5;
/**
 * Height steps in the order a group fills up. Every group begins with a
 * particle that all heights show: a wind without a visible particle cannot run
 * on the compositor and would wake the main thread instead.
 */
const HEIGHT_STEPS = [1, 3, 2, 4];

/** Repeatable random numbers from 0 to 1 (mulberry32 over an FNV-1a hash). */
export function seededRandom(seed: string): () => number {
  let state = 2166136261;
  for (const character of seed) {
    state = Math.imul(state ^ (character.codePointAt(0) ?? 0), 16777619);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function validate(field: ParticleField) {
  const fail = (problem: string): never => {
    throw new Error(`Particle field "${field.seed}": ${problem}`);
  };
  let moving = 0;
  for (const depth of DEPTHS) {
    const layer = field[depth];
    if (!layer) continue;
    if (!Number.isInteger(layer.count) || layer.count < 1)
      fail(`${depth} needs a whole count of at least 1`);
    if (layer.sprites.length === 0) fail(`${depth} has no sprites`);
    if (layer.size[0] > layer.size[1]) fail(`${depth} sizes run backwards`);
    if (field.motion === "still") continue;
    moving += layer.count;
    if (!layer.seconds) fail(`${depth} moves and needs seconds`);
    else if (layer.seconds[0] > layer.seconds[1])
      fail(`${depth} seconds run backwards`);
    const glint =
      field.motion === "twinkle" ? layer.seconds?.[0] : layer.twinkle;
    if (glint !== undefined && glint < 1)
      fail(`${depth} would flash; leave at least 1 s between glints`);
  }
  if (moving > MAX_MOVING)
    fail(`${moving} moving particles, the budget is ${MAX_MOVING}`);
}

function zonesOf(layer: ParticleLayer, depth: Depth, random: () => number) {
  const zone = layer.zone ?? "split";
  if (zone === "column" || zone === "surface") {
    return [[zone, layer.count]] as const;
  }
  const column =
    zone === "split" ? Math.round(layer.count * COLUMN_SHARE[depth]) : 0;
  const margins = layer.count - column;
  const left =
    random() < 0.5 ? Math.floor(margins / 2) : Math.ceil(margins / 2);
  return [
    ["left", left],
    ["right", margins - left],
    ["column", column],
  ] as const;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * Best-candidate sampling: of many random places take the one farthest from
 * its neighbours, which is even without rows. The way loops, so the distance
 * wraps from the bottom to the top.
 */
function nextPlace(
  zone: PlacedZone,
  own: readonly Point[],
  others: readonly Point[],
  random: () => number,
): Point {
  const nearest = (candidate: Point, points: readonly Point[]) =>
    points.reduce((least, point) => {
      const down = Math.abs(candidate.y - point.y);
      return Math.min(
        least,
        Math.hypot(
          (candidate.x - point.x) * ZONE_WIDTH[zone],
          Math.min(down, 1 - down) * ZONE_HEIGHT,
        ),
      );
    }, Number.POSITIVE_INFINITY);
  let best = { x: random(), y: random() };
  let distance = -1;
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const candidate = { x: random(), y: random() };
    const room = Math.min(
      nearest(candidate, own),
      nearest(candidate, others) * 1.8,
    );
    if (room > distance) {
      best = candidate;
      distance = room;
    }
  }
  return best;
}

/** One side or the other and never the edge: 180 is its back. */
const restingFace = (chance: number) =>
  Math.round(chance < 0.7 ? chance * 100 - 35 : 180 + (chance - 0.85) * 220);

const mix = (from: number, to: number, share: number) =>
  from + (to - from) * share;

/** Lays out a field. Pure: the same field always gives the same result. */
export function layoutField(field: ParticleField): readonly PlacedGroup[] {
  validate(field);
  const random = seededRandom(field.seed);
  const taken = new Set<string>();
  /** No two loops of a field are at the same place all the time, so motions never line
   * up: one that would be begins a beat later. */
  const alone = (cycle: Cycle): Cycle => {
    let { seconds, delay } = cycle;
    for (let tries = 1; taken.has(`${seconds}/${delay}`); tries += 1) {
      delay = delay <= -seconds ? -BEAT : delay - BEAT;
      if (tries % (seconds / BEAT) === 0) seconds += BEAT;
    }
    taken.add(`${seconds}/${delay}`);
    return { seconds, delay };
  };
  const cycle = (seconds: number, at = random()) => alone(onBeat(seconds, at));
  /** A round thing takes its numbers and has no turn, so the others stay as they are. */
  const turned = (seconds: number, round: boolean) => {
    const turn = {
      ...cycle(seconds * mix(0.78, 1.3, random()) * SWINGS),
      reverse: random() < 0.5,
    };
    return round ? undefined : turn;
  };
  /** A way across lasts many minutes, so its end is rare, and it has to begin exactly at
   * the particle's place. */
  const across = (seconds: number, place: number): Cycle => ({
    seconds: Number(seconds.toFixed(2)),
    delay: Number((-place * PASSES[0] * seconds).toFixed(2)),
  });

  const places: Record<PlacedZone, Point[]> = {
    left: [],
    right: [],
    column: [],
    surface: [],
  };
  // Every field was laid out with this number taken. Without it all of them change.
  random();
  const groups: PlacedGroup[] = [];

  for (const depth of DEPTHS) {
    const layer = field[depth];
    if (!layer) continue;
    const parts: {
      zone: PlacedGroup["zone"];
      wide: number;
      particles: PlacedParticle[];
    }[] = [];
    let index = 0;
    for (const [zone, count] of zonesOf(layer, depth, random)) {
      const own: Point[] = [];
      const offset = [random(), random()];
      for (let order = 0; order < count; order += 1) {
        const place = nextPlace(zone, own, places[zone], random);
        own.push(place);
        // Two independent even sequences: who is large, and who a lower
        // intensity leaves out. Small ones are the majority.
        const large = ((offset[0] + order * 0.618034) % 1) ** 1.4;
        const rank = (offset[1] + order * 0.5497004) % 1;
        // The larger, the closer, the faster.
        const pace = 0.7 * large + 0.3 * random();
        const vary = random();
        const [fast, slow] = layer.seconds ?? [1, 1];
        const seconds = mix(slow, fast, pace);
        const travels = !["still", "twinkle"].includes(field.motion);
        const along = field.motion === "drift" ? place.x : place.y;
        const glint = field.motion === "twinkle" ? seconds : layer.twinkle;
        const turn = field.motion === "still" ? undefined : layer.turn;
        const sprite = index % layer.sprites.length;
        // The first places are spread as evenly as all of them, so a narrow
        // surface shows only the first groups.
        const wide =
          zone === "column" ? 1 : 1 + Math.floor((order / count) * WIDTH_STEPS);
        const strip = zone === "left" || zone === "right" ? "margins" : zone;
        const part = parts.find(
          (other) => other.zone === strip && other.wide === wide,
        ) ?? { zone: strip, wide, particles: [] };
        if (part.particles.length === 0) parts.push(part);
        part.particles.push({
          zone,
          x: Number(place.x.toFixed(4)),
          y: Number(place.y.toFixed(4)),
          size: Number(mix(layer.size[0], layer.size[1], large).toFixed(1)),
          opacity: Number((layer.opacity * ZONE_STRENGTH[zone]).toFixed(3)),
          tilt: layer.upright
            ? 0
            : Math.round((random() * 2 - 1) * (layer.tilt ?? 180)),
          face: restingFace(random()),
          vary: Number(vary.toFixed(3)),
          sprite,
          path: !travels
            ? undefined
            : field.motion === "hover"
              ? cycle(seconds * ROUNDS)
              : across(seconds * PASSES.length, along),
          turn: turn && turned(turn.seconds, "round" in layer.sprites[sprite]),
          glint:
            glint === undefined
              ? undefined
              : cycle(glint * mix(0.85, 1.2, random()) * GLINTS),
          wide,
          tall: HEIGHT_STEPS[part.particles.length % HEIGHT_STEPS.length],
          rank: Number(rank.toFixed(3)),
        });
        index += 1;
      }
      places[zone].push(...own);
    }
    // The particles of a part once had a wind for themselves, and every field was laid out
    // with the two numbers of each taken.
    const numbers = parts.map(() => [random(), random()] as const);
    // Few winds carry many particles each: the far ones one in every strip, the others
    // two, which sway apart. The first particle of a wind is one that always shows.
    const winds = new Map<string, typeof parts>();
    for (const part of parts) {
      const half =
        depth === "far" || part.zone === "column" ? 1 : part.wide % 2;
      const name = `${part.zone}/${half}`;
      winds.set(name, [...(winds.get(name) ?? []), part]);
    }
    [...winds.values()].forEach((some, order) => {
      const [{ zone, wide }] = some;
      const [length, at] = numbers[order];
      groups.push({
        depth,
        zone,
        wide,
        particles: some.flatMap(({ particles }) => particles),
        sway: cycle(mix(250, 340, length), at),
        // One wind for all that moves: the last part of each layer feels a gust
        // about a second after the first.
        gust: { seconds: WIND_SECONDS, delay: windDelay(order * 0.6) },
      });
    });
  }
  return groups;
}
