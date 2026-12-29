// The lamp of the picture: a ship's lantern of three faces, seen from a little below.
import {
  arch,
  Cast,
  cut,
  disc,
  Firelight,
  Flame,
  Fold,
  Paper,
  type Point,
  polygon,
  Sheet,
} from "../../kit";

const p = (x: number, y: number) => `${x.toFixed(2)} ${y.toFixed(2)}`;
const mix = (from: number, to: number, share: number) =>
  from + (to - from) * share;

/** One level of the lantern, y px below the top of its ring: how far the front face
 * reaches to each side, how far the side faces do, and how much lower those end. */
type Level = readonly [y: number, front: number, side: number, drop: number];

const NECK: Level = [35, 4.6, 11, 1];
const EAVES: Level = [55, 15.6, 37.5, 4];
const TOP: Level = [56, 13.9, 32.4, 3.6];
const FOOT: Level = [122, 10, 23.4, 2];
const BASE: Level = [129, 11, 25.4, 2];
/** Where the flame burns. */
export const HEART = 100;
const [WIDTH, HEIGHT] = [96, 164];

type Side = "left" | "front" | "right";

/** The three faces between two levels. `hollow` bends their sides in, as on a roof. */
function faces(a: Level, b: Level, hollow = 0): Record<Side, string> {
  const corner = ([y, front, side, drop]: Level, across: number): Point =>
    Math.abs(across) === 1
      ? [across * front, y]
      : [Math.sign(across) * side, y + drop];
  const face = (left: number, right: number) => {
    const [tl, tr, br, bl] = [
      corner(a, left),
      corner(a, right),
      corner(b, right),
      corner(b, left),
    ];
    const bend = ([ux, uy]: Point, [lx, ly]: Point) =>
      p(mix(ux, lx, 0.5 - hollow), mix(uy, ly, 0.5 + hollow));
    return `M${p(...tl)}L${p(...tr)}Q${bend(tr, br)} ${p(...br)}L${p(...bl)}Q${bend(tl, bl)} ${p(...tl)}Z`;
  };
  return { left: face(-2, -1), front: face(-1, 1), right: face(1, 2) };
}

/** A window in one face of the glass, from one height to another. */
function pane(which: Side, from: number, to: number, round: boolean) {
  const rim = 2;
  const wall = (y: number): Point => {
    const share = (y - TOP[0]) / (FOOT[0] - TOP[0]);
    const front = mix(TOP[1], FOOT[1], share);
    const side = mix(TOP[2], FOOT[2], share);
    if (which === "front") return [rim - front, front - rim];
    const [near, far] = [front + rim * 0.7, side - rim * 0.85];
    return which === "left" ? [-far, -near] : [near, far];
  };
  // The side faces run down to the outside.
  const at = (x: number, y: number) =>
    p(x, y + (which === "front" ? 0 : Math.max(0, Math.abs(x) - 11) * 0.18));
  const [[tl, tr], [bl, br]] = [wall(from), wall(to)];
  const middle = (tl + tr) / 2;
  const high = (tr - tl) * 0.42;
  const crown = round
    ? `L${at(tl, from + high)}C${at(tl, from + high * 0.4)} ${at(mix(tl, middle, 0.45), from)} ${at(middle, from)}C${at(mix(tr, middle, 0.45), from)} ${at(tr, from + high * 0.4)} ${at(tr, from + high)}`
    : `L${at(tl, from)}L${at(tr, from)}`;
  return `M${at(bl, to)}${crown}L${at(br, to)}Z`;
}
const windows = (which: Side) => [
  pane(which, 63.4, 84.6, true),
  pane(which, 88.4, 119.6, false),
];

/** A band around the three faces, with a scalloped hem when there are scallops. */
function band(
  [y, front, side, drop]: Level,
  tall: number,
  scallops?: readonly [number, number, number],
) {
  const top: Point[] = [
    [-side, y + drop],
    [-front, y],
    [front, y],
    [side, y + drop],
  ];
  let d = `M${top.map((point) => p(...point)).join("L")}`;
  const low = scallops ? tall * 0.45 : tall;
  d += `L${p(side, y + drop + low)}`;
  for (const part of [2, 1, 0]) {
    const [[x0, y0], [x1, y1]] = [top[part + 1], top[part]];
    const steps = scallops?.[part] ?? 1;
    for (let step = 1; step <= steps; step += 1) {
      const at = (share: number, more: number) =>
        p(mix(x0, x1, share), mix(y0, y1, share) + more);
      d += scallops
        ? `Q${at((step - 0.5) / steps, tall * 1.7)} ${at(step / steps, low)}`
        : `L${at(1, low)}`;
    }
  }
  return `${d}Z`;
}

const roof = faces(NECK, EAVES, 0.2);
const body = faces(TOP, FOOT);
const bowl = faces(BASE, [142, 2.4, 5.4, 0.5], -0.16);
const SIDES = ["left", "front", "right"] as const;
const glass = `M${p(-TOP[2] + 1.2, 61)}L${p(TOP[2] - 1.2, 61)}L${p(FOOT[2] - 1.2, 123)}L${p(1.2 - FOOT[2], 123)}Z`;

/** Holes in the chimney and the roof. */
const pierced = [
  arch({ x: 0, base: 32.6, width: 3.6, height: 6.4 }),
  arch({ x: -6.1, base: 32.8, width: 2.5, height: 5.4 }),
  arch({ x: 6.1, base: 32.8, width: 2.5, height: 5.4 }),
  disc(0, 46.6, 2.2, 3),
  disc(-15.6, 50.2, 1.7, 2.4),
  disc(15.6, 50.2, 1.7, 2.4),
].join("");

const PANES = SIDES.flatMap(windows).join("");
const VIEW = `${-WIDTH / 2} 0 ${WIDTH} ${HEIGHT}`;

/** All that lies in front of the glass. */
const Frame = () => (
  <>
    <Sheet
      tone="bronze-front"
      edge={0}
      d={polygon([
        [-4.4, HEART + 21],
        [-3, HEART + 11],
        [3, HEART + 11],
        [4.4, HEART + 21],
      ])}
    />
    {SIDES.map((side) => (
      <Sheet
        key={side}
        tone={`bronze-${side}`}
        d={cut(body[side], ...windows(side))}
      />
    ))}
    {SIDES.map((side) => (
      <Sheet key={side} tone={`bronze-${side}`} d={roof[side]} />
    ))}
    <Sheet tone="flame" edge={0} d={pierced} />
    <Cast step={2}>
      <Sheet tone="brass" d={band(EAVES, 4.8, [2, 3, 2])} />
    </Cast>
    <Cast step={1}>
      <Sheet tone="brass" d={band([85.2, 13.1, 29.8, 2.9], 2.4)} />
    </Cast>
    {SIDES.map((side) => (
      <Sheet key={side} tone={`bronze-${side}`} d={bowl[side]} />
    ))}
    <Cast step={1}>
      <Sheet tone="brass" d={band([121.4, 10.8, 25.2, 2], 7.4)} />
    </Cast>
    <Sheet
      tone="brass"
      d="M-4.2 145.4C-4.2 142.8-2.4 141.4 0 141.4S4.2 142.8 4.2 145.4C4.2 148.4 1.4 150.6 0 156-1.4 150.6-4.2 148.4-4.2 145.4Z"
    />
  </>
);

/** 0 0 is the top of the ring. The light in the glass follows the flame, and the frame
 * lies over both. */
export const Lantern = () => (
  <>
    <Paper viewBox={VIEW}>
      <Cast step={3}>
        <Sheet tone="brass" d={cut(disc(0, 7.4, 7.2), disc(0, 7.4, 4.5))} />
        <Fold
          tone="bronze"
          lit="M-2.8 13.6Q-1.6 12.8 0 12.8V25L-13.6 26.4Q-7.4 21.6-2.8 13.6Z"
          shade="M0 12.8Q1.6 12.8 2.8 13.6 7.4 21.6 13.6 26.4L0 25Z"
        />
        <Fold tone="bronze" lit="M-9.4 25H0V36H-9.4Z" shade="M0 25H9.4V36H0Z" />
        <Sheet tone="ember" edge={0} lamp={[0, HEART, 58]} d={glass} />
        <Frame />
      </Cast>
    </Paper>
    <Firelight flame="lantern">
      <Paper viewBox="-34 60 68 66">
        <Sheet tone="glass" edge={0} lamp={[0, HEART, 58]} d={PANES} />
        <Sheet tone="shine" edge={0} lamp={[0, HEART, 34]} d={PANES} />
      </Paper>
    </Firelight>
    <Flame x={0} y={HEART + 11} height={19} name="lantern" />
    <Paper viewBox={VIEW}>
      <Frame />
    </Paper>
  </>
);
