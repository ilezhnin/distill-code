// The answer in the upper left corner: a letter has folded itself into a plane and is on
// its way to the pillar box. The ribbon it was tied with flies after it, and on the way
// it has drawn a heart. NarrowFlight is the same for a strip without room for the whole.
import {
  Cast,
  curve,
  Hanging,
  Line,
  MarginPiece,
  Paper,
  type Point,
  polygon,
  Sheet,
  strip,
  trace,
} from "../../kit";
import { airmail, heartLoop } from "./shapes";

const [WIDTH, HEIGHT] = [262, 206];

/** How far threads and ribbon reach up over the edge they hang from. The chat clips
 * that part. On Home everything hangs lower, out of the haze there (theme.css), and
 * this is what the haze covers. */
const ABOVE = 82;

/** What the plane hangs from: the middle of its two threads. */
const HELD: Point = [176, 0];
/** Where the ribbon is tied to it. */
const TAIL: Point = [133, 136];

/* The plane, seen from its left side and a little from above. */
const NOSE: Point = [237.6, 172.4];
const ROOT = { near: [128.4, 134.6], far: [133.8, 126.8] } as const;
const TIP = { near: [117.6, 151.6], far: [148.4, 91.4] } as const;
const KEEL: Point = [137, 167];

/** A place on the fold between the wings, from the tail, 0, to the nose, 1. */
const fold = (share: number): Point => [
  ROOT.far[0] + (NOSE[0] - ROOT.far[0]) * share,
  ROOT.far[1] + (NOSE[1] - ROOT.far[1]) * share + 3,
];

function Plane() {
  const far = airmail(ROOT.far, TIP.far, 5.6, 5);
  const trailing = airmail(TIP.near, ROOT.near, 5.2, 4.6);
  // The point of the wing is too narrow for them.
  const outer = airmail(
    [
      NOSE[0] + (TIP.near[0] - NOSE[0]) * 0.13,
      NOSE[1] + (TIP.near[1] - NOSE[1]) * 0.13,
    ],
    TIP.near,
    5.2,
    5,
  );
  return (
    <Paper grain viewBox={`${-HELD[0]} ${-ABOVE} ${WIDTH} ${ABOVE + HEIGHT}`}>
      <g transform={`translate(${-HELD[0]} 0)`}>
        <Cast step={4}>
          <Sheet tone="ivory" d={polygon([NOSE, ROOT.far, TIP.far])} />
          <Sheet tone="cranberry" edge={0} d={far[0]} />
          <Sheet tone="air" edge={0} d={far[1]} />
          <Sheet tone="blush" d={polygon([NOSE, KEEL, ROOT.far])} />
          <Line
            tone="thread"
            width={1}
            d={[0.24, 0.66]
              .map((share) => {
                const [x, y] = fold(share);
                return curve([
                  [x, -ABOVE],
                  [x, y],
                ]);
              })
              .join("")}
          />
          <Sheet tone="ivory-back" d={polygon([NOSE, KEEL, ROOT.near])} />
          <Cast step={2}>
            <Sheet tone="ivory" d={polygon([NOSE, TIP.near, ROOT.near])} />
            <Sheet tone="cranberry" edge={0} d={trailing[0] + outer[0]} />
            <Sheet tone="air" edge={0} d={trailing[1] + outer[1]} />
          </Cast>
        </Cast>
      </g>
    </Paper>
  );
}

/** A ribbon along the points that shows its other face after every twist. There it is
 * edge on for a moment. */
function ribbon(
  points: readonly Point[],
  twists: readonly Point[],
  wide: number,
): readonly string[] {
  const places = trace(points, 2);
  const nearest = ([x, y]: Point) => {
    const away = places.map((place) => Math.hypot(place.x - x, place.y - y));
    return away.indexOf(Math.min(...away));
  };
  const turns = twists.map(nearest);
  const ends = [0, ...turns, places.length - 1];
  return ends.slice(1).map((to, index) =>
    strip(places.slice(ends[index], to + 1), (share) => {
      const here = ends[index] + share * (to - ends[index]);
      const off = Math.min(...turns.map((turn) => Math.abs(turn - here)));
      return (
        wide * (0.14 + 0.86 * Math.sin((Math.min(1, off / 6) * Math.PI) / 2))
      );
    }),
  );
}

interface TrailProps {
  readonly line: readonly Point[];
  /** Where the ribbon turns over. */
  readonly twists: readonly Point[];
}

/** Down from the edge, through the heart and on to the plane. It turns over in the swag,
 * in the cleft of the heart, and behind the crossing. So the left half of the heart is
 * the lit one, as on every folded heart. */
const wide: TrailProps = {
  line: [
    [24, -ABOVE],
    [23, -30],
    [20, 14],
    [14, 54],
    [14, 94],
    [27, 124],
    [48, 129.5],
    [64, 122.5],
    [77.5, 111.5],
    ...heartLoop({ x: 74, y: 82, size: 64, turn: -5 }),
    [76.5, 113.5],
    [89, 124],
    [104, 132.5],
    [122, 137],
    [148, 142],
  ],
  twists: [
    [34, 128],
    [73, 65],
    [106, 134],
  ],
};
/** Here the heart is above the plane, left of its threads, and the ribbon ends behind
 * it. */
const narrow: TrailProps = {
  line: [
    [111.5, 74.5],
    [119, 70],
    [128.1, 63.8],
    [137.4, 56.3],
    ...heartLoop({ x: 135, y: 36, size: 44, turn: -4 }),
    [136.7, 57.7],
    [144, 65],
    [146, 75],
    [141.5, 87],
    [133, 98.5],
    [126, 110],
    [125, 122],
    [132, 133],
    [145, 140],
    [154, 143],
  ],
  twists: [
    [120, 69.4],
    [134.4, 24.4],
    [144, 81],
    [125.4, 114],
  ],
};

function Trail({ line, twists }: TrailProps) {
  return (
    <Paper
      grain
      viewBox={`${-TAIL[0]} ${-TAIL[1] - ABOVE} ${WIDTH} ${ABOVE + HEIGHT}`}
    >
      <g transform={`translate(${-TAIL[0]} ${-TAIL[1]})`}>
        {ribbon(line, twists, 5.6).map((d, index) => (
          <Cast key={d} step={3}>
            <Sheet
              tone={index % 2 ? "ribbon-back" : "ribbon"}
              edge={0.5}
              d={d}
            />
          </Cast>
        ))}
      </g>
    </Paper>
  );
}

/** All of it hangs from HELD, and the ribbon follows a moment later. On Home threads and
 * ribbon come out of the haze under the top bar. */
const Swaying = ({ from, trail }: { from: number; trail: TrailProps }) => (
  <span className="valentines-flight">
    <Hanging x={HELD[0] - from} thread={0} swing={2.8}>
      <Hanging x={TAIL[0] - HELD[0]} y={TAIL[1]} thread={0} swing={1.6}>
        <Trail {...trail} />
      </Hanging>
      <Plane />
    </Hanging>
  </span>
);

export const Flight = () => (
  <MarginPiece
    side="left"
    anchor="top-corner"
    width={WIDTH}
    height={HEIGHT}
    least={0.555}
  >
    <Swaying from={0} trail={wide} />
  </MarginPiece>
);

/** The part of the drawing between these, with room to sway. */
const [FROM, TO] = [103, 242];
export const NarrowFlight = () => (
  <span className="valentines-narrow">
    <MarginPiece
      side="left"
      anchor="top-corner"
      width={TO - FROM}
      height={HEIGHT}
      least={0.633}
    >
      <Swaying from={FROM} trail={narrow} />
    </MarginPiece>
  </span>
);
