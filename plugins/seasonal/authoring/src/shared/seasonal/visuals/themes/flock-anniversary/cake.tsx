// The answer in the lower left corner: a cake of three paper tiers on a bank of morning
// cloud, with five lit candles and two of the flock who came early.
import {
  Cast,
  curve,
  cut,
  disc,
  Firelight,
  Flame,
  Fold,
  type Folded,
  Glow,
  MarginPiece,
  Paper,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import { Perched } from "./birds";
import { Bunting } from "./bunting";
import { Card } from "./card";
import { Gift } from "./gift";

const [WIDTH, HEIGHT] = [290, 244];
/** The middle of the cake. */
const X = 118;

/** The reader looks down on the table a little: how far the front of a hoop hangs below
 * its sides, as a share of its radius. */
const TILT = 0.1;
const radians = (turn: number) => (turn * Math.PI) / 180;
const text = (...points: readonly Point[]) =>
  points.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");

/** A round tier: half its width, and the heights of the middle of its top and foot. A
 * `turn` on it is 0 towards the reader and 90 on the right. */
function round(half: number, top: number, foot: number) {
  const at = (turn: number, y: number): Point => [
    X + half * Math.sin(radians(turn)),
    y + TILT * half * Math.cos(radians(turn)),
  ];
  const hoop = (from: number, to: number, y: number) =>
    curve(
      Array.from({ length: 9 }, (_, step) =>
        at(from + ((to - from) * step) / 8, y),
      ),
    );
  const strip = (from: number, to: number, high = top, low = foot) =>
    `${hoop(from, to, high)}L${hoop(to, from, low).slice(1)}Z`;
  const parts = (count: number) =>
    Array.from({ length: count }, (_, index) => -90 + (index * 180) / count);
  return {
    face: disc(X, top, half, half * TILT),
    side: strip(-90, 90),
    /** The side as the folds of a fan. */
    pleats(count: number): Folded {
      const wide = 180 / count;
      const halves = (from: number, to: number) =>
        parts(count)
          .map((turn) => strip(turn + wide * from, turn + wide * to))
          .join("");
      return { lit: halves(0, 0.52), shade: halves(0.52, 1) };
    },
    /** Icing that ran over the rim. Each drop has a length of its own. */
    icing(drops: readonly number[], gap: number) {
      const wide = 180 / drops.length;
      let [x, y] = at(-90, top + gap);
      let d = `M${text(at(-90, top))}L${text([x, y])}`;
      for (const [index, turn] of parts(drops.length).entries()) {
        const ends = [
          at(turn + wide / 2, top + drops[index]),
          at(turn + wide, top + gap),
        ];
        for (const [toX, toY] of ends) {
          const reach = (toX - x) * 0.58;
          d += `C${text([x + reach, y], [toX - reach, toY], [toX, toY])}`;
          [x, y] = [toX, toY];
        }
      }
      return `${d}L${hoop(90, -90, top).slice(1)}Z`;
    },
    /** Punched dots along the foot. */
    beads: (count: number, r: number) =>
      parts(count)
        .map((turn) => {
          const middle = turn + 90 / count;
          const [x, y] = at(middle, foot - r * 0.5);
          return disc(x, y, r * (0.45 + 0.55 * Math.cos(radians(middle))), r);
        })
        .join(""),
    /** Paper lace that hangs down from the foot. */
    lace(count: number, long: number) {
      const wide = 180 / count;
      let d = `M${text(at(-90, foot))}`;
      const holes = parts(count).map((turn) => {
        const [[x0, y0], [x1, y1]] = [at(turn, foot), at(turn + wide, foot)];
        d += `C${text([x0, y0 + long], [x1, y1 + long], [x1, y1])}`;
        const middle = (y0 + y1) / 2 + long * 0.42;
        return disc((x0 + x1) / 2, middle, (x1 - x0) * 0.17, long * 0.12);
      });
      return cut(`${d}Z`, ...holes);
    },
  };
}

const plate = round(88, 190, 193);
const low = round(70, 150, 189);
const middle = round(49, 115, 149);
const high = round(30, 88, 114);

interface CandleProps {
  readonly x: number;
  readonly base: number;
  readonly tone: string;
  readonly height: number;
}

/** They stand like the steps of the cake, and the last one has the birds beside it. */
const CANDLES: readonly CandleProps[] = [
  { x: X - 59, base: 151.4, tone: "violet", height: 19 },
  { x: X + 59, base: 151.4, tone: "gold", height: 16 },
  { x: X - 39, base: 116, tone: "sky", height: 16 },
  { x: X + 39, base: 116, tone: "lead", height: 19 },
];
const TOP: CandleProps = { x: X, base: 88.6, tone: "violet", height: 21 };
const wick = ({ base, height }: CandleProps) => base - height - 0.6;

/** With a ribbon of white paper wound around it. */
function Candle({ x, base, tone, height }: CandleProps) {
  const half = 2.3;
  const top = base - height;
  const ribbon = Array.from(
    { length: Math.floor(height / 5.4) },
    (_, index) => {
      const y = base - 2.4 - index * 5.4;
      return polygon([
        [x - half, y],
        [x + half, y - 2.6],
        [x + half, y - 4.6],
        [x - half, y - 2],
      ]);
    },
  );
  return (
    <Cast step={1}>
      <Sheet
        tone={tone}
        d={polygon([
          [x - half, top, 0.8],
          [x + half, top, 0.8],
          [x + half, base],
          [x - half, base],
        ])}
      />
      <Sheet tone="paper" edge={0} d={ribbon.join("")} />
    </Cast>
  );
}

const Stand = () => (
  <>
    <Cast step={2}>
      <Fold
        tone="gold"
        lit={polygon([
          [X - 9, 196],
          [X + 2, 196],
          [X + 2, 238],
          [X - 30, 238],
          [X - 10, 224],
        ])}
        shade={polygon([
          [X + 2, 196],
          [X + 9, 196],
          [X + 10, 224],
          [X + 30, 238],
          [X + 2, 238],
        ])}
      />
    </Cast>
    <Cast step={3}>
      <Sheet tone="paper" d={plate.lace(15, 14)} />
      <Cast step={1}>
        <Sheet tone="gold" d={plate.side} />
        <Sheet tone="paper" edge={0} d={plate.face} />
      </Cast>
    </Cast>
  </>
);

const Tiers = () => (
  <>
    <Cast step={2}>
      <Fold tone="sponge" {...low.pleats(13)} />
      <Sheet tone="paper" d={low.beads(21, 2.5)} />
      <Sheet tone="paper" d={low.face} />
      <Cast step={1}>
        <Sheet
          tone="paper"
          d={low.icing([9, 13, 8.6, 15, 10, 16.4, 9, 12.6, 9.4], 4.4)}
        />
      </Cast>
    </Cast>
    {CANDLES.slice(0, 2).map((candle) => (
      <Candle key={candle.x} {...candle} />
    ))}
    <Cast step={2}>
      <Sheet tone="paper" d={middle.side} />
      <Sheet tone="gold" d={middle.beads(15, 2.2)} />
      <Sheet tone="lead" d={middle.face} />
      <Cast step={1}>
        <Sheet
          tone="lead"
          d={middle.icing([7, 10.4, 7.4, 8.2, 7.6, 9.8, 7], 3.6)}
        />
      </Cast>
    </Cast>
    <Cast step={1}>
      {[X - 46, X].map((from, index) => (
        <Bunting
          key={from}
          from={[from, index ? 130 : 127.4]}
          to={[from + 46, index ? 127.4 : 130]}
          sag={6.4}
          count={4}
          size={[7.4, 9]}
          tones={["gold", "sky", "lead", "violet"]}
          first={index * 2}
          bare={[0.05, 0.05]}
        />
      ))}
      <Sheet
        tone="gold"
        d={
          disc(X, 129.8, 2.2) +
          disc(X - 46, 127.4, 1.6) +
          disc(X + 46, 127.4, 1.6)
        }
      />
    </Cast>
    {CANDLES.slice(2).map((candle) => (
      <Candle key={candle.x} {...candle} />
    ))}
    <Cast step={2}>
      <Fold tone="gold" {...high.pleats(9)} />
      <Sheet tone="paper" d={high.beads(11, 2)} />
      <Sheet tone="paper" d={high.face} />
      <Cast step={1}>
        <Sheet tone="paper" d={high.icing([6.4, 9.6, 6.8, 10.4, 6.6], 3.2)} />
      </Cast>
    </Cast>
  </>
);

/** What the candle on top lays on everything below it. */
const Shimmer = () => (
  <Firelight flame="top">
    <Paper viewBox={`${X - 52} 74 104 84`}>
      <Sheet
        tone="candle"
        edge={0}
        lamp={[X, 74, 74]}
        d={high.side + high.face + middle.side + middle.face}
      />
    </Paper>
  </Firelight>
);

/** Two sheets of cloud. The near one hides all feet. */
const BANK = {
  far: "M20 246C14 239 22 229.6 34 230.4C34.6 221 45 215 54.6 219C60 208.6 76 206 85 213.4C94 203.6 111 204 118 213C126 200.8 148 199.6 157.6 209.4C167 198 187 198.6 194 210C205 204 219 208.4 222 218C232 214 244.6 218.6 246 228.4C257 227 268 233 268.6 246Z",
  near: "M4 246C5 241.6 12 239 20.6 239.6C22 233.6 31 230.4 38.4 233.4C43 226.4 56 224 64.6 229C71 221.6 86 220.4 94 226.6C102 219.6 118 219 126.6 225.4C135 220.4 149 221.6 154.6 228.6C163 224.4 175 226.4 179.4 232.6C188 229.4 200 231.4 204 236.4C214 233.6 229 234.6 235 238.6C246 236.8 262 238.4 268 241C276 241.4 285 243 287 246Z",
  low: "M206 40C214 32 232 29.6 243 33C248 22.4 268 18.4 280 25.6C288 14 312 11.4 324 21.6C333 14.6 351 15.4 357.6 25C368 19.8 385 22.4 390 31C402 27.6 418 29.4 424 34.4C438 32.6 460 35 472 40Z",
} as const;

const glow = (x: number, y: number) => ({
  x: (x / WIDTH) * 100,
  y: (y / HEIGHT) * 100,
});

export const Cake = () => (
  <>
    {/* The low land of the picture, only beside a wide panel. */}
    <MarginPiece
      side="left"
      anchor="bottom-corner"
      width={486}
      height={40}
      least={0.9}
    >
      <Card box={[190, -6, 300, 48]}>
        <Cast step={2}>
          <Sheet tone="cloud-far" d={BANK.low} />
        </Cast>
      </Card>
    </MarginPiece>
    <MarginPiece
      side="left"
      anchor="bottom-corner"
      width={WIDTH}
      height={HEIGHT}
      least={0.52}
    >
      <Glow
        color="var(--anniversary-violet)"
        {...glow(X, 96)}
        size={[380, 320]}
        strength={0.5}
      />
      <Glow
        color="var(--anniversary-rose)"
        {...glow(X, 76)}
        size={250}
        strength={0.6}
      />
      <Firelight flame="top">
        <Glow
          color="var(--anniversary-coral)"
          {...glow(X, 64)}
          size={170}
          strength={0.75}
        />
      </Firelight>
      <Glow
        color="var(--anniversary-core)"
        {...glow(X, 61)}
        size={64}
        strength={0.45}
      />
      <Card box={[-20, 170, 330, 90]}>
        <Cast step={3}>
          <Sheet tone="cloud-far" d={BANK.far} />
        </Cast>
      </Card>
      <Card box={[-20, 20, 330, 240]}>
        <Gift
          step={3}
          x={222}
          base={241}
          left={26}
          right={16}
          height={26}
          tone="violet"
          ribbon="gold"
        />
        <Gift
          step={3}
          x={250}
          base={243}
          left={14}
          right={11}
          height={15}
          tone="lead"
          ribbon="linen"
        />
        <Stand />
        <Tiers />
      </Card>
      <Shimmer />
      <Card box={[X - 40, 50, 80, 60]}>
        <Candle {...TOP} />
        <Perched x={X - 17} base={89.4} scale={1.06} lead />
        <Perched x={X + 18} base={89.2} scale={0.98} flip />
      </Card>
      {CANDLES.map((candle) => (
        <Flame
          key={candle.x}
          x={candle.x}
          y={wick(candle)}
          height={11}
          heart="core"
        />
      ))}
      <Flame x={TOP.x} y={wick(TOP)} height={14} heart="core" name="top" />
      <Card box={[-20, 200, 330, 60]}>
        <Cast step={3}>
          <Sheet tone="cloud" d={BANK.near} />
        </Cast>
      </Card>
    </MarginPiece>
  </>
);
