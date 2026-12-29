// What stands in the street: the lamp post with its lantern, the pillar box, and the
// stones below them. street.tsx puts them together twice.
import {
  bough,
  Cast,
  cut,
  disc,
  Flame,
  Fold,
  Line,
  Paper,
  type Point,
  polygon,
  Sheet,
  seededRandom,
} from "../../kit";
import { Letter } from "./paper";
import { card, faces, lace, wholeHeart } from "./shapes";

/** The lamp of the occasion, from its flame outwards. */
export const HUES = [
  "var(--valentines-honey)",
  "var(--valentines-rose)",
  "var(--valentines-raspberry)",
  "var(--valentines-violet)",
] as const;

/** The flame of a lantern that hangs from this hook. */
export const flameBelow = ([x, y]: Point): Point => [x, y + 46];

/** A post at (x, base) that bends over at its top and ends in the hook. */
export const crook = (x: number, base: number, [hookX, hookY]: Point) => {
  const reach = x - hookX;
  const top = (out: number, up: number): Point => [x - reach * out, hookY - up];
  return bough({
    line: [
      [x, base],
      [x, hookY + (base - hookY) * 0.6],
      [x, hookY + 50],
      top(0.007, -8),
      top(0.065, 17),
      top(0.22, 34),
      top(0.455, 42),
      top(0.7, 39),
      top(0.9, 27),
      top(0.987, 11),
      [hookX, hookY + 1],
    ],
    thick: 8.4,
    thin: 4.2,
  }).d;
};

/** A sleeve around the post at x. */
export const sleeve = (x: number, y: number, half: number, high: number) =>
  polygon(
    [
      [x - half, y],
      [x + half, y],
      [x + half, y + high],
      [x - half, y + high],
    ],
    1.4,
  );
/** The broad foot of the post, and the sleeve above it. */
export const foot = (x: number, base: number) =>
  polygon(
    [
      [x - 14, base],
      [x - 14, base - 10],
      [x - 8.5, base - 16],
      [x - 6.5, base - 31],
      [x + 6.5, base - 31],
      [x + 8.5, base - 16],
      [x + 14, base - 10],
      [x + 14, base],
    ],
    1.6,
  ) + sleeve(x, base - 34.5, 8.4, 4.4);

interface Row {
  readonly from: number;
  readonly to: number;
  readonly y: number;
  readonly high: number;
  readonly wide: number;
}
/** Cobbles in rows, as sheets of three shades. No two have the same width. */
export function cobbles(rows: readonly Row[], seed: string): readonly string[] {
  const random = seededRandom(seed);
  const shades = ["", "", ""];
  for (const { from, to, y, high, wide } of rows) {
    for (let x = from; x < to - wide * 0.5; ) {
      const width = Math.min(to - x, wide * (0.78 + random() * 0.5));
      const [a, b] = [x + 0.7, x + width - 0.7];
      const lift = () => (random() - 0.5) * 0.8;
      shades[Math.floor(random() * 3)] += polygon(
        [
          [a, y + lift()],
          [b, y + lift()],
          [b, y + high],
          [a, y + high],
        ],
        high * 0.42,
      );
      x += width;
    }
  }
  return shades;
}

/** Its left, front and right face. The lamp burns on the right. */
const FACES = ["box-left", "box-front", "box-right"] as const;

/** A pillar box with its foot at (x, base) and a letter that still sticks out of it. It
 * stands near the `flame`, which warms what faces it. */
export function PillarBox({
  x,
  base,
  flame,
}: {
  x: number;
  base: number;
  flame: Point;
}) {
  const p = (dx: number, dy: number): Point => [x + dx, base - dy];
  const lamp = [flame[0], flame[1], 140] as const;
  const step = (shapes: readonly string[]) =>
    shapes.map((d, index) => (
      <Sheet
        key={d}
        tone={FACES[index]}
        lamp={index === 2 ? lamp : undefined}
        d={d}
      />
    ));
  const between = (
    wide: readonly [number, number],
    high: readonly [number, number],
  ) => step(faces({ x, base, back: 3.4 }, wide, high));
  const peak = p(0, 124);
  const eaves = [p(-33, 108.4), p(-16.5, 105), p(16.5, 105), p(33, 108.4)];
  const collar = [p(-29, 102.4), p(-14.4, 99), p(14.4, 99), p(29, 102.4)];
  return (
    <>
      <Cast step={3} glow={[1, -1]}>
        {between([31, 15.5], [0, 9])}
      </Cast>
      <Cast step={2} glow={[1, -1]}>
        {between([26.5, 13.2], [8, 101])}
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="box-front"
          d={polygon([p(-10, 54), p(10, 54), p(10, 16), p(-10, 16)], 2.6)}
        />
      </Cast>
      {/* When it is emptied. */}
      <Cast step={1}>
        <Sheet
          tone="ivory"
          d={card({ x, y: base - 42, width: 12, height: 8, round: 1.2 })}
        />
      </Cast>
      <Line
        tone="cranberry"
        width={1.2}
        d={`M${x - 3.4} ${base - 42}H${x + 3.4}`}
      />
      <Sheet
        tone="hollow"
        edge={0}
        d={polygon(
          [p(-11.6, 84), p(11.6, 84), p(11.6, 76.4), p(-11.6, 76.4)],
          1,
        )}
      />
      <Letter
        x={x + 2.2}
        y={base - 77.4}
        width={14.5}
        height={13.6}
        turn={16}
      />
      <Cast step={2}>
        <Sheet
          tone="box-left"
          d={polygon(
            [p(-12, 87), p(12, 87), p(14.2, 80.6), p(-14.2, 80.6)],
            0.8,
          )}
        />
      </Cast>
      <Cast step={2} glow={[1, -1]}>
        {step(
          collar
            .slice(1)
            .map(
              (end, side) =>
                lace(
                  collar[side],
                  end,
                  3,
                  side === 1 ? [1, 1, 1, 1, 1] : [1, 1, 1],
                  0.42,
                ).d,
            ),
        )}
        {between([33, 16.5], [99.4, 105])}
        {step(
          [0, 1, 2].map((side) =>
            polygon([eaves[side], peak, eaves[side + 1]]),
          ),
        )}
      </Cast>
      <Cast step={1}>
        <Sheet tone="honey" d={disc(x, base - 126.6, 3.5)} />
      </Cast>
    </>
  );
}

/** What of the pillar box looks at the lamp, for the light that wavers on it. */
export const litSide = (x: number, base: number) =>
  (
    [
      [
        [31, 15.5],
        [0, 9],
      ],
      [
        [26.5, 13.2],
        [8, 101],
      ],
    ] as const
  )
    .map(([wide, high]) => faces({ x, base, back: 3.4 }, wide, high)[2])
    .join("") +
  polygon([
    [x + 16.5, base - 105],
    [x, base - 124],
    [x + 33, base - 108.4],
  ]);

const hood = (side: number) =>
  `M0 8C${side * 2.4} 16 ${side * 11} 22 ${side * 22} 25.4L${side * 22} 28.4L0 28.4Z`;
const BARS = [
  [-19.4, -16.8, -11.4, -13.6],
  [-7.4, -5.8, -4, -5.2],
  [5.8, 7.4, 5.2, 4],
  [16.8, 19.4, 13.6, 11.4],
]
  .map(([a, b, c, d]) =>
    polygon([
      [a, 27],
      [b, 27],
      [c, 63],
      [d, 63],
    ]),
  )
  .join("");
/** What stands before the glass. */
const LanternIron = () => (
  <>
    <Sheet tone="iron" d={BARS} />
    <Fold
      tone="iron"
      lit={polygon([
        [-15, 62],
        [0, 62],
        [0, 68],
        [-10, 68],
      ])}
      shade={polygon([
        [0, 62],
        [15, 62],
        [10, 68],
        [0, 68],
      ])}
    />
    <Sheet tone="iron" d={disc(0, 71, 2.6)} />
    <Fold tone="iron" lit={hood(-1)} shade={hood(1)} />
  </>
);

/** The lantern. Its 0 0 is the hook. The glass is amber, and the flame with the name
 * `candle` lights it from behind the bars. */
export function Lantern({ candle }: { readonly candle: string }) {
  return (
    <>
      <Paper viewBox="-30 0 60 86">
        <Cast step={3}>
          <Sheet
            tone="iron"
            d={cut(disc(0, 2.6, 3.4), disc(0, 2.6, 1.7)) + disc(0, 7.6, 2.4)}
          />
          <Sheet
            tone="glass-low"
            edge={0}
            lamp={[0, 46, 27]}
            d={polygon([
              [-18, 27],
              [18, 27],
              [12.6, 63],
              [-12.6, 63],
            ])}
          />
          <LanternIron />
        </Cast>
      </Paper>
      <Flame x={0} y={57} height={19} tone="candle" name={candle}>
        <Sheet tone="blaze" edge={0} lamp={[0, -11, 25]} d={disc(0, -11, 25)} />
      </Flame>
      <Paper viewBox="-30 0 60 86">
        <LanternIron />
        <Sheet
          tone="core"
          edge={0}
          d={wholeHeart({ x: 0, y: 21.4, size: 8.6 })}
        />
      </Paper>
    </>
  );
}
