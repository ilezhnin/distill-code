// The answer: a flower garland on two bows. Its large blossom is the place to rest, and
// one end of the string with the pennants is not fastened yet and swings.
import {
  Cast,
  disc,
  Fold,
  Glow,
  Hanging,
  join,
  leaf,
  Line,
  MarginPiece,
  Paper,
  type Place,
  type Point,
  polygon,
  rope,
  Sheet,
} from "../../kit";
import { pennant, ribbon, sprays } from "./cuts";
import { Blossom } from "./flowers";
import { even } from "./wind";

/** The right 365 px of the box stay empty: toasts land there. */
const [WIDTH, HEIGHT] = [586, 196];
const [LEFT, RIGHT, TOP] = [30, 206, 15];
/** Home fades its art out under the top bar, so there it hangs lower. */
const DROP = 52;

const flowers = rope([LEFT, TOP], [RIGHT, TOP], 52);
const cord = rope([LEFT, TOP], [RIGHT, TOP], 98);
const heart = flowers.at(0.5);
/** The large blossom sways with its ribbon around this place. */
const HEART = { x: even(heart.x), y: even(heart.y) };

/** Leaves from both ends to the middle, where the large blossom sits. */
const foliage = [0, 1].flatMap((end) =>
  sprays(
    Array.from({ length: 15 }, (_, index): Place => {
      const share = 0.02 + (index / 14) * 0.44;
      const place = flowers.at(end ? 1 - share : share);
      return end ? { ...place, turn: place.turn + 180 } : place;
    }),
    { length: 18, spread: 33, seed: `garland-${end}` },
  ),
);

/** The place on the string, the length and the tone: smaller towards the bows. */
const pennants = [
  [0.17, 25, "sky"],
  [0.325, 32, "apricot"],
  [0.5, 38, "lemon"],
  [0.675, 32, "sky"],
  [0.83, 25, "apricot"],
] as const;

/** The place on the garland, the tone, the radius, the petals, the turn and the heart. */
const small = [
  [0.13, "lemon", 7.6, 5, 10, "apricot"],
  [0.235, "cream", 8.8, 12, 0, "lemon"],
  [0.345, "apricot", 8.4, 5, 25, "rose"],
  [0.655, "cream", 9, 12, 8, "lemon"],
  [0.76, "rose", 8, 5, 50, "lemon"],
  [0.865, "lemon", 7.4, 5, 0, "apricot"],
] as const;

/** The two ends of a ribbon that hang from (x, y), `size` px long. */
const Ends = ({
  at: [x, y],
  size,
  width,
  spread,
}: {
  at: Point;
  size: number;
  width: number;
  spread: readonly [number, number];
}) =>
  spread.map((dx, index) => (
    <Fold
      key={dx}
      tone="rose"
      {...ribbon(
        [
          [x, y],
          [x + dx * size * 0.7, y + size * 0.4],
          [x + dx * size, y + size * (index ? 0.86 : 1)],
        ],
        width,
        { twists: 0.5, phase: index ? 0.1 : 0.35, tail: width * 0.6 },
      )}
    />
  ));

/** A bow on the thread that comes down from the edge. */
function Bow({ x, size, from }: { x: number; size: number; from: number }) {
  return (
    <Cast step={2}>
      <Line tone="thread" width={1.3} d={`M${x} ${from}V${TOP}`} />
      <Ends
        at={[x, TOP]}
        size={size * 1.5}
        width={size * 0.36}
        spread={[-0.34, 0.28]}
      />
      {[-75, 75].map((turn) => (
        <Fold
          key={turn}
          tone="rose"
          {...leaf({
            x,
            y: TOP,
            turn,
            length: size,
            width: size * 0.62,
            belly: 0.66,
          })}
        />
      ))}
      <Sheet tone="rose" d={disc(x, TOP, size * 0.19, size * 0.22)} />
    </Cast>
  );
}

/** A pennant on the string that hangs down: its upper corner is sewn to the string. */
const Loose = ({ tone, side }: { tone: string; side: 1 | -1 }) => (
  <Cast step={2}>
    <Fold
      tone={tone}
      {...pennant({
        x: side * 6.6,
        y: 3.4,
        turn: side * -27,
        length: 24,
        width: 16,
        tail: 0.24,
      })}
    />
  </Cast>
);

const strand = (hand: number) =>
  polygon([
    [0, 1],
    [hand * 1.5, 2.4],
    [hand * 3.2, 14],
    [hand * 1.7, 12.6],
    [0, 14.8],
  ]);
const tassel = join(
  { lit: strand(-1), shade: strand(1) },
  { lit: disc(0, 0, 2.3), shade: "" },
);

const LooseEnd = ({ y }: { y: number }) => (
  <Hanging x={LEFT} y={y} thread={44} swing={1.9}>
    <Paper viewBox="-26 -4 52 40">
      <Loose tone="lemon" side={-1} />
    </Paper>
    <Hanging x={0} thread={36} swing={2.5}>
      <Paper viewBox="-8 -4 36 56">
        <Loose tone="cream" side={1} />
        <Cast step={2}>
          <Line tone="thread" width={1} d="M0 0Q-1.6 12-.6 25" />
          <g transform="translate(-.6 26)">
            <Fold tone="rose" {...tassel} />
          </g>
        </Cast>
      </Paper>
    </Hanging>
  </Hanging>
);

export function Garland({ low }: { readonly low: boolean }) {
  const drop = low ? DROP : 0;
  const height = HEIGHT + drop;
  const box = `0 ${-drop} ${WIDTH} ${height}`;
  return (
    <MarginPiece
      side="right"
      anchor="top-corner"
      width={WIDTH}
      height={height}
      least={0.7}
    >
      <Glow
        color="var(--spring-rose)"
        x={(heart.x / WIDTH) * 100}
        y={((heart.y - 10 + drop) / height) * 100}
        size={[430, 340]}
        strength={0.5}
      />
      {pennants.map(([share, length, tone]) => {
        const { x, y, turn } = cord.at(share);
        const [left, top] = [even(x), even(y)];
        return (
          <Hanging
            key={share}
            x={left}
            y={top + drop}
            thread={0}
            swing={90 / length}
            sway={92 / length}
          >
            <Paper grain viewBox="-44 -24 88 70">
              <Cast step={2}>
                <Fold
                  tone={tone}
                  {...pennant({
                    x: x - left,
                    y: y - top,
                    turn: turn - 90,
                    length,
                    width: length * 0.72,
                    tail: 0.24,
                  })}
                />
              </Cast>
            </Paper>
          </Hanging>
        );
      })}
      <Paper grain viewBox={box}>
        <Cast step={2}>
          <Line tone="thread" width={1.3} d={cord.d} />
        </Cast>
      </Paper>
      <LooseEnd y={TOP + drop} />
      <Paper grain viewBox={box}>
        <Cast step={2}>
          <Line tone="stem" width={2} d={flowers.d} />
          {foliage.map((folded) => (
            <Fold key={folded.lit} tone="leaf" {...folded} />
          ))}
        </Cast>
        {small.map(([share, tone, r, petals, turn, centre]) => {
          const { x, y } = flowers.at(share);
          return (
            <Blossom
              key={share}
              tone={tone}
              at={[x, y]}
              r={r}
              petals={petals}
              turn={turn}
              heart={centre}
            />
          );
        })}
        <Bow x={LEFT} size={18} from={-drop} />
        <Bow x={RIGHT} size={15} from={-drop} />
      </Paper>
      <Hanging x={HEART.x} y={HEART.y + drop} thread={0} swing={1.8} sway={1.7}>
        <Paper grain viewBox="-30 -30 60 92">
          <g transform={`translate(${-HEART.x} ${-HEART.y})`}>
            <Cast step={2}>
              <Ends
                at={[heart.x, heart.y + 8]}
                size={46}
                width={7.4}
                spread={[-0.36, 0.3]}
              />
            </Cast>
            <Cast step={2}>
              <Blossom tone="rose" at={[heart.x, heart.y]} r={24} turn={-8} />
            </Cast>
          </g>
        </Paper>
      </Hanging>
    </MarginPiece>
  );
}
