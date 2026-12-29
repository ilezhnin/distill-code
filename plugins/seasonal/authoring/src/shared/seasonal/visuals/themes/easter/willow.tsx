// The answer, upper right: a willow bough with its catkins, and two painted eggs
// that hang from it on ribbons.
import {
  at,
  bough,
  Cast,
  curve,
  disc,
  Fold,
  type Folded,
  frame,
  Glow,
  Hanging,
  leaf,
  MarginPiece,
  Paper,
  type Place,
  type Point,
  polygon,
  Sheet,
  seededRandom,
  trace,
} from "../../kit";
import { PaintedEgg, type PaintedEggProps } from "./painted";

const [WIDTH, HEIGHT] = [336, 250];
const BOX = `0 0 ${WIDTH} ${HEIGHT}`;

const whole = ({ lit, shade }: Folded) => lit + shade;

/** Fur around an oval that grows from a place, cut as a fringe. The hairs lean
 * towards the tip, `long` is how far they stand out, as a share. */
function fringe(
  { x, y, turn }: Place,
  length: number,
  width: number,
  hairs: number,
  long: number,
): string {
  const random = seededRandom(`${x} ${y} ${hairs}`);
  const place = frame(x, y, turn);
  return polygon(
    Array.from({ length: hairs * 2 }, (_, index) => {
      const tip = index % 2;
      const around = ((index + tip * 0.45) * Math.PI) / hairs;
      const out = tip ? 1 + long * (0.5 + random() * 0.8) : 0.96;
      return place(
        length * (0.5 - 0.5 * Math.cos(around) * out + tip * long * 0.12),
        (width / 2) * Math.sin(around) * out,
      );
    }),
  );
}

/** The stamens of a catkin in bloom: a grain of pollen on the end of each. */
function pollen({ x, y, turn }: Place, length: number, width: number): string {
  const place = frame(x, y, turn);
  return Array.from({ length: 11 }, (_, index) => {
    const around = ((index + 1.6) * Math.PI * 2) / 13.2;
    const out = index % 2 ? 1.5 : 1.3;
    return disc(
      ...place(
        length * (0.5 - 0.5 * Math.cos(around) * (out - 0.12)),
        (width / 2) * Math.sin(around) * out,
      ),
      1,
    );
  }).join("");
}

/** A catkin: silver fur that comes out of its brown scale. In bloom it has a
 * crown of pollen. */
function Catkin({
  at: foot,
  length,
  bloom,
}: {
  at: Place;
  length: number;
  bloom?: boolean;
}) {
  const { turn } = foot;
  const width = length * 0.6;
  const place = frame(foot.x, foot.y, turn);
  // Round like fur, not folded: the light sits on its upper left.
  const [lightX, lightY] = place(length * 0.62, 0);
  const light = [
    lightX - width * 0.2,
    lightY - width * 0.24,
    length * 0.74,
  ] as const;
  const [heartX, heartY] = place(length * 0.2, 0);
  const [x, y] = place(-0.6, 0);
  return (
    <Cast step={1} glow={[-1, 1]}>
      {bloom && (
        <>
          <Sheet
            tone="yolk"
            edge={0}
            d={fringe(foot, length, width, 13, 0.42)}
          />
          <Sheet tone="yolk" edge={0} d={pollen(foot, length, width)} />
        </>
      )}
      <Sheet
        tone="fur"
        edge={0}
        lamp={light}
        d={fringe(foot, length, width, 36, 0.11)}
      />
      <Sheet
        tone="silver"
        edge={0}
        lamp={light}
        d={fringe(
          { x: heartX - width * 0.07, y: heartY - width * 0.07, turn },
          length * 0.7,
          width * 0.64,
          26,
          0.16,
        )}
      />
      <Sheet
        tone="bark"
        edge={0.4}
        d={[-26, 26]
          .map((aside) =>
            whole(
              leaf({
                x,
                y,
                turn: turn + aside,
                length: length * 0.4,
                width: length * 0.27,
                belly: 0.45,
              }),
            ),
          )
          .join("")}
      />
    </Cast>
  );
}

interface Twig {
  readonly line: readonly Point[];
  readonly thick: number;
  readonly thin: number;
  /** Its catkins: `[share, length]`, to both sides in turn. */
  readonly catkins: readonly (readonly [share: number, length: number])[];
  readonly bloom?: readonly number[];
  /** Young leaves: `[share, degrees beside the twig, length]`. */
  readonly leaves?: readonly (readonly [
    share: number,
    aside: number,
    length: number,
  ])[];
}

/** A twig, with a catkin at every bud. */
function Shoot({ line, thick, thin, catkins, bloom = [], leaves = [] }: Twig) {
  const way = trace(line, 1);
  const on = (share: number) => way[Math.round(share * (way.length - 1))];
  return (
    <>
      <Cast step={2} glow={[-1, 1]}>
        {leaves.map(([share, aside, length]) => {
          const { x, y, turn } = on(share);
          return (
            <Fold
              key={`${share} ${aside}`}
              tone="grass"
              edge={0.5}
              {...leaf({
                x,
                y,
                turn: turn + aside,
                length,
                width: length * 0.3,
                belly: 0.4,
              })}
            />
          );
        })}
      </Cast>
      <Cast step={2} glow={[-1, 1]}>
        <Sheet tone="bark" d={bough({ line, thick, thin }).d} />
      </Cast>
      {catkins.map(([share, length], index) => {
        const { turn, ...place } = on(share);
        const side = share > 0.98 ? 0 : index % 2 ? 1 : -1;
        return (
          <Catkin
            key={share}
            at={{ ...place, turn: turn + side * 34 }}
            length={length}
            bloom={bloom.includes(index)}
          />
        );
      })}
    </>
  );
}

/** It begins far above the panel's edge, because on Home the piece hangs lower. */
const limb: Twig = {
  line: [
    [358, -46],
    [332, -14],
    [292, 22],
    [236, 44],
    [186, 50],
    [136, 66],
    [84, 76],
    [36, 112],
  ],
  thick: 10.4,
  thin: 2,
  catkins: [
    [0.484, 20],
    [0.645, 20],
    [0.743, 19],
    [0.823, 18],
    [0.911, 17],
    [1, 16],
  ],
  bloom: [1],
  leaves: [
    [0.973, 34, 17],
    [0.956, -40, 14],
  ],
};
const upper: Twig = {
  line: [
    [272, 32],
    [232, 20],
    [178, 24],
    [128, 18],
    [92, 30],
  ],
  thick: 4.6,
  thin: 1.6,
  catkins: [
    [0.24, 18],
    [0.4, 20],
    [0.54, 19],
    [0.7, 18],
    [0.85, 17],
    [1, 15],
  ],
  bloom: [3],
  leaves: [[0.96, -36, 16]],
};
const short: Twig = {
  line: [
    [116, 71],
    [78, 57],
    [48, 60],
    [18, 52],
  ],
  thick: 3.4,
  thin: 1.4,
  catkins: [
    [0.36, 16],
    [0.56, 17],
    [0.77, 15],
    [1, 14],
  ],
  bloom: [2],
  leaves: [[0.95, 32, 15]],
};
/** Degrees that the two thin twigs give way in the strongest gust. */
const SHOOT = 1.3;
/** It hangs free, so the wind has it. */
const whip: Twig = {
  line: [
    [0, 0],
    [7, 32],
    [1, 66],
    [-3, 92],
    [-14, 116],
  ],
  thick: 3,
  thin: 1.2,
  catkins: [
    [0.24, 15],
    [0.39, 16],
    [0.54, 15],
    [0.69, 15],
    [0.84, 14],
    [1, 13],
  ],
  bloom: [2],
  leaves: [
    [0.12, 40, 15],
    [0.96, -34, 14],
  ],
};

/** A loose end of ribbon with a swallow tail, along a line. */
function tail(line: readonly Point[], width: number): string {
  const way = trace(line, 3);
  const last = way.length - 1;
  const side = (hand: number) =>
    way.map(({ x, y, turn }, index) =>
      frame(x, y, turn)(0, hand * width * (0.3 + (0.25 * index) / last)),
    );
  const { x, y, turn } = way[last];
  const notch = frame(x, y, turn)(-width, 0);
  return `${curve(side(-1))}L${at(...notch)}L${curve(side(1).reverse()).slice(1)}Z`;
}

const loops = (y: number) =>
  [-1, 1].map((side) => ({
    side,
    ...leaf({ y, turn: side * 66, length: 17, width: 11, belly: 0.62 }),
  }));

/** An egg on a ribbon that is tied around the bough at 0 0. */
function RibbonEgg({
  x,
  y,
  drop,
  swing,
  ribbon,
  ...painted
}: { x: number; y: number; drop: number; swing: number; ribbon: string } & Pick<
  PaintedEggProps,
  "tone" | "pattern" | "height" | "paper" | "accent"
>) {
  const { height } = painted;
  const middle = drop + height * 0.58;
  return (
    <Hanging x={x} y={y} thread={0} swing={-swing}>
      <Paper viewBox={`-36 -10 72 ${drop + height + 18}`}>
        <Cast step={3} glow={[-1, 1]}>
          <Sheet
            tone={ribbon}
            edge={0.5}
            d={polygon([
              [-1.9, -5],
              [1.9, -5],
              [1.9, drop + 3],
              [-1.9, drop + 3],
            ])}
          />
        </Cast>
        <PaintedEgg {...painted} y={middle} step={3} glow={[-1, 1]} />
      </Paper>
      <Hanging x={0} y={drop} thread={0} swing={-swing * 2.2}>
        <Paper viewBox="-24 -3 48 34">
          <Cast step={2} glow={[-1, 1]}>
            <Sheet
              tone={ribbon}
              edge={0.5}
              d={
                tail(
                  [
                    [0, 0],
                    [-7, 6],
                    [-10, 14],
                    [-17, 23],
                  ],
                  4.6,
                ) +
                tail(
                  [
                    [0, 0],
                    [6, 7],
                    [8, 15],
                    [14, 21],
                  ],
                  4.6,
                )
              }
            />
          </Cast>
        </Paper>
      </Hanging>
      <Paper viewBox={`-20 ${drop - 14} 40 28`}>
        <Cast step={2}>
          {loops(drop).map(({ side, lit, shade }) => (
            <Fold key={side} tone={ribbon} edge={0.5} lit={lit} shade={shade} />
          ))}
          <Sheet
            tone={ribbon}
            edge={0.5}
            d={polygon(
              [
                [-3, drop - 3.2],
                [3, drop - 3.2],
                [3, drop + 3.2],
                [-3, drop + 3.2],
              ],
              1.4,
            )}
          />
        </Cast>
      </Paper>
    </Hanging>
  );
}

export const Willow = () => (
  <span className="easter-far">
    <MarginPiece
      side="right"
      anchor="top"
      width={WIDTH}
      height={HEIGHT}
      least={0.45}
    >
      <Glow
        color="var(--easter-dawn)"
        x={42}
        y={46}
        size={[620, 440]}
        strength={0.6}
      />
      {[upper, short].map(({ line, ...twig }) => {
        const [[x, y]] = line;
        const last = line[line.length - 1];
        const [wide, high] = [x - last[0] + 24, 44];
        return (
          // They reach to the left, so a gust from the right lifts their ends.
          <Hanging key={x} x={x} y={y} thread={0} swing={SHOOT}>
            <Paper viewBox={`${-wide} ${-high} ${wide + 8} ${high * 2}`}>
              <Shoot
                {...twig}
                line={line.map(([px, py]): Point => [px - x, py - y])}
              />
            </Paper>
          </Hanging>
        );
      })}
      <Paper grain viewBox={BOX}>
        <Shoot {...limb} />
      </Paper>
      <Hanging x={244} y={40} thread={0} swing={-2.2}>
        <Paper viewBox="-38 -6 70 142">
          <Shoot {...whip} />
        </Paper>
      </Hanging>
      <RibbonEgg
        x={104}
        y={72}
        drop={50}
        swing={2.4}
        ribbon="ribbon"
        tone="butter"
        pattern="net"
        paper="rose"
        accent="shell"
        height={56}
      />
      <RibbonEgg
        x={178}
        y={52}
        drop={100}
        swing={1.9}
        ribbon="ribbon"
        tone="violet"
        pattern="garland"
        height={68}
      />
    </MarginPiece>
  </span>
);
