// The lamp of the picture: a small hot-air balloon with a lit burner, and the flock
// that takes it along on five strings.
import type { CSSProperties, ReactNode } from "react";
import { cn } from "../../kit/cn";
import {
  Cast,
  curve,
  disc,
  Firelight,
  Flame,
  Fold,
  Glow,
  Hanging,
  Lamp,
  Line,
  MarginPiece,
  Paper,
  Pivot,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import { Dart, type DartProps, Perched } from "./birds";
import { Bunting } from "./bunting";
import { Card } from "./card";
import { skin } from "./envelope";

/** The balloon is drawn once and has the same place in the large and the small set. */
const X = 88;
const [TOP, TALL, HALF] = [46, 170, 70];
const MOUTH = TOP + TALL;
const { sheet, whole } = skin({ x: X, top: TOP, half: HALF, tall: TALL });

const paper = sheet(0, 1, 1);
const gold = sheet(0, 0.4, 0.7);
const sky = sheet(0, 0.35, 0.64);
const collar = sheet(0.9, 0.955, 1);

const BASKET = { top: MOUTH + 40, wide: 17, foot: 13.6, tall: 23 };
/** Where the strings are tied to the basket. */
const RING: Point = [X + BASKET.wide, BASKET.top];

const LAMP = { x: X, y: MOUTH - 18, reach: 262 };

/** What the wind has of the picture: it leans around the point `at`, and its children
 * keep the coordinates of the whole piece. */
const Blown = ({
  at: [x, y],
  swing,
  sway,
  children,
}: {
  at: Point;
  /** As in Hanging: below 0 for what goes with the wind above that point. */
  swing: number;
  sway: number;
  children: ReactNode;
}) => (
  <Hanging x={x} y={y} thread={0} swing={swing} sway={sway}>
    <Pivot x={-x} y={-y}>
      {children}
    </Pivot>
  </Hanging>
);

function Basket() {
  const { top, wide, foot, tall } = BASKET;
  const low = top + tall;
  const half = (y: number) => wide + ((foot - wide) * (y - top)) / tall;
  const rope = (from: number, to: number) =>
    curve([
      [X + from, MOUTH],
      [X + to, top],
    ]);
  const band = (y: number, thick: number) =>
    polygon([
      [X - half(y), y],
      [X + half(y), y],
      [X + half(y + thick), y + thick],
      [X - half(y + thick), y + thick],
    ]);
  const bar = (side: number, y: number, thick: number, round = 0) =>
    polygon(
      [
        [X - side, y],
        [X + side, y],
        [X + side, y + thick],
        [X - side, y + thick],
      ],
      round,
    );
  const burner = top - 9;
  return (
    <>
      <Line
        tone="thread"
        width={0.9}
        d={rope(-15, -15.6) + rope(15, 15.6) + rope(-6, -8) + rope(6, 8)}
      />
      <Sheet
        tone="rim"
        edge={0}
        d={bar(15.4, burner + 0.6, 1.2) + bar(4, burner, 5, 1)}
      />
      <Cast step={3}>
        <Fold
          tone="basket"
          lit={polygon([
            [X - half(top), top],
            [X + 3, top],
            [X + 3, low],
            [X - foot, low, 3],
          ])}
          shade={polygon([
            [X + 3, top],
            [X + half(top), top],
            [X + foot, low, 3],
            [X + 3, low],
          ])}
        />
        <Sheet
          tone="weave"
          edge={0}
          d={band(top + 7, 1) + band(top + 12.4, 1) + band(top + 17.8, 1)}
        />
        <Cast step={1}>
          <Sheet tone="rim" d={bar(wide + 1.8, top - 2.4, 4.6, 2.2)} />
        </Cast>
      </Cast>
    </>
  );
}

const BalloonCard = () => (
  <Card box={[-10, 10, 200, 290]}>
    <Basket />
    <Perched flip x={X - 12.2} base={BASKET.top - 2.2} scale={0.7} />
    <Cast step={3}>
      <Sheet
        tone="mouth"
        edge={0}
        lamp={[X, MOUTH, 20]}
        d={disc(X, MOUTH - 0.6, HALF * 0.25, 4)}
      />
      <Fold tone="paper" {...paper} />
      <Sheet tone="ember" edge={0} lamp={[X, MOUTH + 8, 150]} d={whole} />
      <Cast step={1}>
        <Fold tone="lead" {...collar} />
      </Cast>
      <Cast step={1}>
        <Fold tone="gold" {...gold} />
      </Cast>
      <Cast step={1}>
        <Fold tone="sky" {...sky} />
      </Cast>
    </Cast>
  </Card>
);

/** The light of the burner on the inside of the skin. */
const Swell = () => (
  <Firelight flame="burner">
    <Paper
      viewBox={`${X - HALF} ${MOUTH - 110} ${HALF * 2} 112`}
      style={{ opacity: 0.8 }}
    >
      <Sheet tone="burner" edge={0} lamp={[X, MOUTH + 6, 96]} d={whole} />
    </Paper>
  </Firelight>
);

const Burner = () => (
  <Flame x={X} y={BASKET.top - 8.4} height={29} heart="core" name="burner" />
);

const MAST = TOP - 27;
/** The mast stands on the balloon, and only the cloth is loose. It streams behind the
 * flock, and a gust lifts its end. */
const Pennant = () => {
  const p = (x: number, y: number) => `${X - x} ${MAST + y}`;
  return (
    <>
      <Card smooth box={[X - 4, 14, 8, 36]}>
        <Sheet
          tone="rim"
          edge={0}
          d={polygon([
            [X - 0.7, MAST - 1],
            [X + 0.7, MAST - 1],
            [X + 0.7, TOP],
            [X - 0.7, TOP],
          ])}
        />
      </Card>
      <Blown at={[X, MAST + 5]} swing={-6} sway={4}>
        <Card smooth box={[X - 36, 10, 40, 32]}>
          <Cast step={2}>
            <Fold
              tone="lead"
              lit={`M${p(0, 0)}C${p(9, -3)} ${p(17, 4)} ${p(31, 1)}L${p(25, 5.6)}C${p(16, 7)} ${p(9, 2)} ${p(0, 5)}Z`}
              shade={`M${p(0, 5)}C${p(9, 2)} ${p(16, 7)} ${p(25, 5.6)}L${p(29, 11)}C${p(17, 13)} ${p(9, 7)} ${p(0, 10)}Z`}
            />
          </Cast>
        </Card>
      </Blown>
    </>
  );
};

type Bird = DartProps & { readonly lead?: boolean };
type Pull = readonly [swing: number, sway: number];
interface Flock {
  readonly box: readonly [number, number, number, number];
  /** The formation of the mark from the back to the front: two pairs and the coral
   * one. The lower one of the last pair holds the string with the pennants. The three in
   * front keep together, for the coral one's string passes close to its neighbour. */
  readonly rows: readonly [
    last: readonly [Bird, Bird],
    front: readonly [Bird, Bird, Bird],
  ];
  /** Degrees that each row leans in a gust and sways all the time. */
  readonly pull: readonly [Pull, Pull];
  readonly pennants: {
    readonly sag: number;
    readonly count: number;
    readonly size: readonly [number, number];
  };
}

const LARGE: Flock = {
  box: [96, 8, 270, 268],
  // A toast covers the upper three from edge to edge, wherever the wind has them. A
  // little lower and the coral one would look out under the card.
  rows: [
    [
      { x: 238, y: 28, unit: 1.55 },
      { x: 291, y: 119, unit: 1.55 },
    ],
    [
      { x: 284, y: 32, unit: 1.6 },
      { x: 310, y: 78, unit: 1.6 },
      { x: 330, y: 36, unit: 1.95, lead: true },
    ],
  ],
  // Those in front go farther, and the garland holds the last ones back.
  pull: [
    [-0.4, 0.35],
    [-0.7, 0.6],
  ],
  pennants: { sag: 24, count: 9, size: [11, 13] },
};
const SMALL: Flock = {
  box: [96, 14, 150, 262],
  rows: [
    [
      { x: 160, y: 48, unit: 1.15 },
      { x: 196, y: 108, unit: 1.15 },
    ],
    [
      { x: 184, y: 44, unit: 1.2 },
      { x: 203, y: 76, unit: 1.2 },
      { x: 210, y: 40, unit: 1.5, lead: true },
    ],
  ],
  // So close together that one of them would touch the next one's string.
  pull: [
    [-0.6, 0.5],
    [-0.6, 0.5],
  ],
  pennants: { sag: 17, count: 7, size: [9, 11] },
};

const cord = ({ x, y }: Bird) =>
  curve([RING, [(RING[0] + x) / 2, (RING[1] + y) / 2 + 5], [x, y]]);

const Tow = ({ box, rows, pull, pennants }: Flock) =>
  rows.map((birds, row) => {
    const holder = row === 0 ? birds[1] : undefined;
    const [swing, sway] = pull[row];
    return (
      <Blown key={birds[0].x} at={RING} swing={swing} sway={sway}>
        <Card smooth box={box}>
          <Line
            tone="thread"
            width={0.7}
            d={birds
              .filter((bird) => bird !== holder)
              .map(cord)
              .join("")}
          />
          {holder && (
            <Cast step={2}>
              <Bunting
                from={RING}
                to={[holder.x, holder.y]}
                bare={[0.1, 0.12]}
                {...pennants}
              />
            </Cast>
          )}
          {birds.map((bird) => (
            <Cast key={bird.x} step={3}>
              <Dart {...bird} />
            </Cast>
          ))}
        </Card>
      </Blown>
    );
  });

/** Long low clouds of the morning, each with its own bumps. */
const NEAR =
  "M-22 283C-23 278.6 -17 275.6 -9 275.8C-7 269.6 1 266.4 8 268.6C12 259.6 25 256 34.6 261.4C39 263.8 41.6 267.4 42.4 271.4C48 267.6 56.6 269.2 59.6 275C67.6 274.6 81 277 82.4 281.2C83 284 74 285.8 64 286.2C38 287.4 6 287.4 -12 286C-17 285.6 -21.4 285 -22 283Z";
const FAR =
  "M178 251.6C176 247 186 243.4 195.4 244.4C198 237 208.6 233.8 216 237.4C220.4 228 233 224 243.4 228.4C250 231.2 254 236 255.2 241C261 238.2 268.6 240.4 271 245.2C281 244 297.4 246.4 299 250.6C299.8 253.6 288 255.4 276 255.6C246 256.4 208 256.4 188 254.8C182.6 254.4 178.6 253.4 178 251.6Z";

const Light = () => (
  <Lamp
    hues={[
      "var(--anniversary-core)",
      "var(--anniversary-coral)",
      "var(--anniversary-rose)",
      "var(--anniversary-violet)",
    ]}
    {...LAMP}
    edge
  />
);

/** The balloon goes with the wind and rises a little with it, as it leans around a point
 * far below on the right. What is tied to it follows. */
const Flight = ({ flock }: { flock: Flock }) => (
  <>
    <Blown at={[X + 240, 600]} swing={-0.5} sway={0.22}>
      <Pennant />
      <Tow {...flock} />
      <BalloonCard />
      <Swell />
      <Burner />
    </Blown>
    <Blown at={[30, -400]} swing={0.3} sway={0.16}>
      <Card box={[-42, 246, 146, 52]}>
        <Cast step={3}>
          <Sheet tone="cloud" d={NEAR} />
        </Cast>
      </Card>
    </Blown>
  </>
);

/** The units of the large set, and how many px one of them has at its full size. The
 * width keeps the balloon to the left of the toasts, which cover 344 px. */
const [WIDTH, HEIGHT, GROWN] = [437, 330, 1.3];

/** `low` moves it out of the strip under the title bar, where Home fades all art. */
export const Balloon = ({ low }: { low: boolean }) => {
  const place = cn("anniversary-card", low ? "anniversary-low" : undefined);
  return (
    <>
      <MarginPiece
        side="right"
        anchor="top-corner"
        width={Math.round(WIDTH * GROWN)}
        height={Math.round(HEIGHT * GROWN)}
        least={0.59}
      >
        <span className={cn(place, "anniversary-large")}>
          <span
            className="anniversary-card anniversary-grown"
            style={{ "--grown": GROWN, "--kit-units": WIDTH } as CSSProperties}
          >
            <Glow
              color="var(--anniversary-morning)"
              x={(158 / WIDTH) * 100}
              y={(92 / HEIGHT) * 100}
              size={[500, 360]}
              strength={0.55}
            />
            <Light />
            <Blown at={[240, -340]} swing={0.2} sway={0.14}>
              <Card box={[160, 212, 160, 60]}>
                <Cast step={3}>
                  <Sheet tone="cloud-far" d={FAR} />
                </Cast>
              </Card>
            </Blown>
            <Flight flock={LARGE} />
          </span>
        </span>
      </MarginPiece>
      {/* Where the large set has no room, in most windows of a laptop. */}
      <MarginPiece
        side="right"
        anchor="top-corner"
        width={234}
        height={310}
        least={0.64}
      >
        <span className={cn(place, "anniversary-small")}>
          <Light />
          <Flight flock={SMALL} />
        </span>
      </MarginPiece>
    </>
  );
};
