// A strip of punched tape in space: x to the right, y down, z towards the reader.
// It is cut into runs where it turns its other face to us, each with its own light.
import { curve, disc, type Point } from "../../kit";

type Spot = readonly [x: number, y: number, z: number];

/** A place on the strip: its middle, and the way from one edge to the other. */
export interface Bend {
  readonly at: Spot;
  readonly across: Spot;
}

export interface TapeRun {
  readonly band: string;
  /** Whether it shows the other face than the one the strip begins with. */
  readonly back: boolean;
  readonly holes: string;
  /** Where its light runs from and to, and how much of the room's and of the lamp's
   * light falls on each place between them, from 0 to 1. */
  readonly from: Point;
  readonly to: Point;
  readonly light: readonly {
    readonly at: number;
    readonly room: number;
    readonly lamp: number;
  }[];
}

/** Letters in the five-hole alphabet of the teleprinters, holes 1 to 5. */
const ALPHABET: Record<string, string> = {
  " ": "00100",
  D: "10010",
  E: "10000",
  H: "00101",
  L: "01001",
  O: "00011",
  R: "01010",
  W: "11001",
};
const MESSAGE = "HELLO WORLD ";
/** Two holes lie on one side of the small ones that the sprocket pulls, three on
 * the other. Shares of the width from its middle. */
const CHANNELS = [-0.37, -0.21, 0.08, 0.23, 0.38];
const FEED = -0.065;

const ROOM_LIGHT: Spot = [-0.46, -0.58, 0.67];

const minus = (a: Spot, b: Spot): Spot => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const dot = (a: Spot, b: Spot) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = ([x, y, z]: Spot) => Math.hypot(x, y, z);
const cross = ([ax, ay, az]: Spot, [bx, by, bz]: Spot): Spot => [
  ay * bz - az * by,
  az * bx - ax * bz,
  ax * by - ay * bx,
];

interface TapeOptions {
  /** How far apart two letters are, and the size of a hole. */
  readonly step?: number;
  readonly hole?: number;
  /** Letters left out at both ends, where a tape is threaded in. */
  readonly leader?: number;
  /** How far we look down on it: 0 is from the front, 1 from above. */
  readonly tilt?: number;
  /** A small lamp beside it. */
  readonly lamp?: Spot;
}

/** The runs of a strip through places that lie about 2 px apart, the far ones first. */
export function tape(
  bends: readonly Bend[],
  { step = 5.8, hole = 1.35, leader = 0, tilt = 0, lamp }: TapeOptions = {},
): readonly TapeRun[] {
  const seen = ([x, y, z]: Spot): Point => [x, y + z * tilt];
  const places = bends.map(({ at, across }, index) => {
    const before = bends[Math.max(0, index - 1)].at;
    const after = bends[Math.min(bends.length - 1, index + 1)].at;
    const way = minus(after, before);
    const [[tx, ty], [wx, wy]] = [seen(way), seen(across)];
    const face = wx * ty - wy * tx < 0 ? -1 : 1;
    const long = length(way) || 1;
    /** How squarely light from there falls on the face that we see, -1 to 1. */
    const normal = cross(across, way);
    const lit = (from: Spot) =>
      (face * dot(normal, from)) / (length(normal) * length(from) || 1);
    const near = lamp && minus(lamp, at);
    return {
      point: seen(at),
      depth: at[2],
      half: [wx / 2, wy / 2] as Point,
      wide: length(across),
      ahead: [tx / long, ty / long] as Point,
      face,
      room: 0.3 + 0.9 * lit(ROOM_LIGHT),
      lamp: near ? lit(near) / (1 + (length(near) / 62) ** 2) : 0,
    };
  });
  type Place = (typeof places)[number];

  /** A round hole as it lies on the slanting strip. */
  const punch = (
    { point: [x, y], half: [hx, hy], wide, ahead: [ax, ay] }: Place,
    share: number,
    r: number,
  ) =>
    disc(0, 0, r).replace(
      /(-?[\d.]+) (-?[\d.]+)/g,
      (_, along: string, over: string) => {
        const [a, b] = [Number(along), 2 * (share + Number(over) / wide)];
        return `${(x + ax * a + hx * b).toFixed(1)} ${(y + ay * a + hy * b).toFixed(1)}`;
      },
    );

  const rows = Math.floor(
    bends.reduce(
      (sum, { at }, index) =>
        sum + (index ? length(minus(at, bends[index - 1].at)) : 0),
      0,
    ) / step,
  );
  let row = 0;
  let since = 0;
  const punched = places.map((place, index) => {
    if (index) since += length(minus(bends[index].at, bends[index - 1].at));
    if (since < step) return "";
    since -= step;
    row += 1;
    const blank = row <= leader || row > rows - leader;
    const letter = MESSAGE[row % MESSAGE.length];
    return CHANNELS.map((share, channel) =>
      !blank && ALPHABET[letter][channel] === "1"
        ? punch(place, share, hole)
        : "",
    )
      .concat(punch(place, FEED, hole * 0.52))
      .join("");
  });

  const runs: { first: number; last: number }[] = [];
  places.forEach(({ face }, index) => {
    if (!index || face !== places[index - 1].face)
      runs.push({ first: index, last: index });
    // The next run starts where this one ends, so no slit shows between them.
    runs[runs.length - 1].last = Math.min(index + 1, places.length - 1);
  });

  return runs
    .filter(({ first, last }) => last - first > 2)
    .map(({ first, last }) => {
      const run = places.slice(first, last + 1);
      const thin = run.filter(
        (_, index) => index % 3 === 0 || index === run.length - 1,
      );
      const side = (hand: number) =>
        thin.map(
          ({ point: [x, y], half: [hx, hy] }): Point => [
            x + hand * hx,
            y + hand * hy,
          ],
        );
      const [from, to] = [run[0].point, run[run.length - 1].point];
      const [wayX, wayY] = [to[0] - from[0], to[1] - from[1]];
      const far = wayX ** 2 + wayY ** 2 || 1;
      return {
        depth: run.reduce((sum, { depth }) => sum + depth, 0) / run.length,
        run: {
          band: `${curve(side(-1))}L${curve(side(1).toReversed()).slice(1)}Z`,
          back: run[0].face !== places[0].face,
          holes: punched.slice(first, last).join(""),
          from,
          to,
          light: thin
            // The last place already shows the other face.
            .filter(({ face }) => face === run[0].face)
            .map(({ point: [x, y], room, lamp: own }) => ({
              at: ((x - from[0]) * wayX + (y - from[1]) * wayY) / far,
              room: Math.min(1, Math.max(0, room)),
              lamp: Math.min(1, Math.max(0, own)),
            }))
            .filter(({ at }, index, all) => !index || at > all[index - 1].at),
        },
      };
    })
    .sort((a, b) => a.depth - b.depth)
    .map(({ run }) => run);
}

interface CurlOptions {
  /** Where it is fastened and how long the strip is. */
  readonly length: number;
  readonly width: number;
  /** Radius at the first turn and at the last one. */
  readonly radius: readonly [number, number];
  /** Px between two turns, at the first and at the last one. */
  readonly pitch: readonly [number, number];
  /** How much of the strip hangs down before it winds, and where it starts on the
   * round, in degrees from the front. */
  readonly lead: number;
  readonly start: number;
}

/** A strip that hangs down and winds around its own axis, like a paper curl. 0 0 is
 * the place where it is fastened. */
export function curl({
  length: long,
  width,
  radius,
  pitch,
  lead,
  start,
}: CurlOptions): Bend[] {
  const STEP = 1.5;
  const mix = ([a, b]: readonly [number, number], share: number) =>
    a + (b - a) * share;
  const first = (start * Math.PI) / 180;
  let [round, down] = [first, 0];
  const bends: Bend[] = [];
  for (let way = 0; way <= long; way += STEP) {
    const share = Math.max(0, way - lead) / (long - lead);
    const r = mix(radius, share);
    // From straight down to the slope of the turns, without a kink.
    const ease = Math.min(1, way / (lead * 1.35));
    const flat = Math.atan2(2 * Math.PI * r, mix(pitch, share));
    const slope = flat * ease * ease * (3 - 2 * ease);
    const [sin, cos] = [Math.sin(slope), Math.cos(slope)];
    const [rs, rc] = [Math.sin(round), Math.cos(round)];
    bends.push({
      at: [r * rs - radius[0] * Math.sin(first), down, r * rc],
      across: [width * cos * rc, -width * sin, -width * cos * rs],
    });
    round += (sin * STEP) / r;
    down += cos * STEP;
  }
  return bends;
}
