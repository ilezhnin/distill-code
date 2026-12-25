// The picture: a desk at eleven in the evening, in the light of its own lamp. The duck
// has the best seat.
import {
  Cast,
  cut,
  disc,
  Glow,
  Lamp,
  Line,
  Paper,
  Pivot,
  type Point,
  polygon,
  Sheet,
  trace,
} from "../../kit";
import { DuckBody, DuckHead, NECK } from "./duck";
import { SetPiece } from "./forms";
import { PATTERN, Shade } from "./lamp";
import { Lit, Strip } from "./lit";
import { card, holes, rect } from "./punch";
import { tape } from "./ribbon";

const HEIGHT = 292;
/** The top of the desk. */
const TOP = 234;
/** What the picture shows, from the left, and where things stand in it. In the tight
 * one only the lamp, the screen and the duck are left, and move together. */
const WHOLE = {
  left: 0,
  width: 330,
  lamp: 249,
  desk: { x: 6, width: 306 },
  trestle: 52,
};
const TIGHT = {
  left: 95,
  width: 199,
  lamp: 232,
  desk: { x: 100, width: 191 },
  trestle: 126,
};
const LAMP_Y = 98;
const FORMS = {
  side: "right",
  anchor: "bottom-corner",
  height: HEIGHT,
  whole: WHOLE,
  tight: TIGHT,
} as const;

const wall = { x: 34, y: 64, width: 192, height: 174 };
const WALL = cut(
  card(wall, 24),
  holes(
    "PROGRAMMERS DAY 256",
    { x: wall.x + 9, y: wall.y + 9, width: wall.width - 18, height: 156 },
    [4.2, 7.2],
  ),
);

const Trestle = ({ x }: { x: number }) => (
  <Cast step={2}>
    <Sheet
      tone="front"
      d={
        polygon([
          [x - 12, TOP + 6],
          [x - 5, TOP + 6],
          [x - 14, HEIGHT],
          [x - 21, HEIGHT],
        ]) +
        polygon([
          [x + 5, TOP + 6],
          [x + 12, TOP + 6],
          [x + 21, HEIGHT],
          [x + 14, HEIGHT],
        ]) +
        rect({ x: x - 13, y: 264, width: 26, height: 4 })
      }
    />
  </Cast>
);

/** A screen with bulging sides. */
function tube(x: number, y: number, width: number, height: number) {
  const [w, h] = [width / 2, height / 2];
  const [r, out] = [6, 2.6];
  return `M${x - w + r} ${y - h}Q${x} ${y - h - out} ${x + w - r} ${y - h}Q${x + w} ${y - h} ${x + w} ${y - h + r}Q${x + w + out} ${y} ${x + w} ${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}Q${x} ${y + h + out} ${x - w + r} ${y + h}Q${x - w} ${y + h} ${x - w} ${y + h - r}Q${x - w - out} ${y} ${x - w} ${y - h + r}Q${x - w} ${y - h} ${x - w + r} ${y - h}Z`;
}
const SCREEN: Point = [148, 172];
/** Where the cursor stands, its size, and the lines above it. */
const CURSOR = { x: 121, y: 168, width: 8, height: 14 };
const LINES = [
  { x: 121, y: 156, width: 24 },
  { x: 149, y: 156, width: 11 },
]
  .map(({ x, y, width }) => rect({ x, y, width, height: 3.4 }, 1))
  .join("");

/** It sits on the monitor. */
const DUCK = { x: 144, y: 135 };

const Monitor = () => (
  <>
    <Cast step={2}>
      <Sheet
        tone="side"
        d={polygon([
          [134, TOP - 14],
          [172, TOP - 14],
          [180, TOP],
          [126, TOP],
        ])}
      />
    </Cast>
    <Cast step={3} glow={[1, 0]}>
      <Sheet
        tone="side"
        edge={0}
        d={polygon([
          [192, 138],
          [210, 148],
          [210, 206],
          [192, 216],
        ])}
      />
      <Sheet
        tone="slot"
        edge={0}
        d={[0, 1, 2, 3, 4]
          .map((slot) =>
            polygon([
              [198, 160 + slot * 7],
              [206, 162 + slot * 6.2],
              [206, 164.4 + slot * 6.2],
              [198, 162.6 + slot * 7],
            ]),
          )
          .join("")}
      />
      <Sheet
        tone="putty"
        d={rect({ x: 100, y: 134, width: 96, height: 87 }, 9)}
      />
    </Cast>
    <Sheet tone="bezel" d={tube(SCREEN[0], SCREEN[1], 82, 58)} />
    <Sheet
      tone="screen"
      edge={0}
      lamp={[126, 166, 66]}
      d={tube(SCREEN[0], SCREEN[1] + 0.8, 75, 51)}
    />
    <Sheet
      tone="bezel"
      edge={0}
      d={[0, 1, 2, 3]
        .map((slit) =>
          rect({ x: 110 + slit * 5, y: 209, width: 2.4, height: 6 }, 1),
        )
        .join("")}
    />
    <Cast step={1}>
      <Sheet tone="bill" d={disc(174, 212, 3.4)} />
    </Cast>
    <Sheet tone="phosphor" edge={0} d={disc(185.6, 212, 1.8)} />
  </>
);

/** A keyboard from the front: a slab, and two rows of square keys on it. */
const Keyboard = () => {
  const row = (y: number, from: number, count: number, step: number) =>
    Array.from({ length: count }, (_, key) =>
      rect({ x: from + key * step, y, width: step - 1.4, height: 3.4 }, 0.8),
    ).join("");
  return (
    <Cast step={2}>
      <Sheet
        tone="side"
        d={polygon(
          [
            [106, TOP - 9],
            [186, TOP - 9],
            [191, TOP],
            [101, TOP],
          ],
          1.6,
        )}
      />
      <Sheet
        tone="putty"
        edge={0}
        d={row(TOP - 8, 109, 11, 6.7) + row(TOP - 4, 113.6, 10, 6.8)}
      />
      <Sheet
        tone="coral"
        edge={0}
        d={rect({ x: 181.6, y: TOP - 4, width: 7, height: 3.4 }, 0.8)}
      />
    </Cast>
  );
};

/** Cards for the reader, one of them of another colour so that somebody finds it. */
const DECK = [
  ["card", 15],
  ["card-back", 13.6],
  ["card", 16],
  ["mint", 12.4],
  ["card", 14.6],
  ["card-back", 15.8],
  ["card", 13],
] as const;
const Deck = () => (
  <Cast step={2}>
    {DECK.map(([tone, x], layer) => (
      <Cast key={x} step={1}>
        <Sheet
          tone={tone}
          edge={0.4}
          d={rect({
            x,
            y: TOP - 2.6 * (layer + 1),
            width: 46,
            height: 2.8,
          })}
        />
      </Cast>
    ))}
  </Cast>
);

const Mug = () => (
  <Cast step={2} glow={[1, 0]}>
    <Sheet
      tone="coral"
      d={cut(
        rect({ x: 65, y: TOP - 19, width: 13, height: 13 }, 5.4),
        rect({ x: 68.4, y: TOP - 15.6, width: 9.6, height: 6.2 }, 2.8),
      )}
    />
    <Sheet
      tone="coral"
      d={polygon([
        [73, TOP - 24],
        [93, TOP - 24],
        [92.4, TOP, 4],
        [73.6, TOP, 4],
      ])}
    />
    <Sheet
      tone="card"
      edge={0}
      d={polygon([
        [73.1, TOP - 18],
        [92.9, TOP - 18],
        [92.8, TOP - 14.6],
        [73.2, TOP - 14.6],
      ])}
    />
  </Cast>
);

/** Steam as two curls. Each one rises and is gone before the next one. */
const WISPS = [
  "M-2 2C-6.6 -5 5.4 -10.6 .4 -18C-2.6 -23 1.6 -27 3.4 -31C3.8 -27 5.6 -23.6 3.8 -18.6C8.4 -10 -3.4 -6 2 2Z",
  "M1 2C5.4 -4 -5 -9 -1 -16C2.4 -21.4 -1 -25 -2.6 -28.6C-3.6 -25 -6 -21.4 -4 -16.4C-8.4 -8.4 1.4 -5 -2.4 2Z",
];

/** What did not compile the first time. */
const BASKET = { x: 134, base: 291, width: 38, height: 34 };
const CURL = tape(
  trace(
    [
      [0, 0],
      [-4, -14],
      [6, -26],
      [18, -20],
      [16, -8],
      [5, -8],
    ],
    2,
  ).map(({ x, y }) => ({ at: [x + 4.5, y - 1.5, 0], across: [9, -3, 5] })),
  { step: 3.6, hole: 0.7 },
);
const Basket = () => {
  const { x, base, width, height } = BASKET;
  const at = (level: number) => width / 2 - (1 - level) * 5;
  const ring = (level: number) =>
    rect(
      {
        x: x - at(level) - 1,
        y: base - height * level,
        width: at(level) * 2 + 2,
        height: 2.6,
      },
      1.2,
    );
  return (
    <>
      <g transform={`translate(${x - 10} ${base - height + 6})`}>
        <Cast step={2}>
          {CURL.map((run) => (
            <Strip key={run.band} run={run} />
          ))}
        </Cast>
      </g>
      <Cast step={2}>
        <Sheet
          tone="card"
          d={polygon(
            [
              [x - 2, base - height + 5],
              [x + 1, base - height - 7],
              [x + 9, base - height - 9],
              [x + 15, base - height - 2],
              [x + 14, base - height + 6],
            ],
            2,
          )}
        />
        <Sheet
          tone="board"
          d={polygon(
            [
              [x - at(1), base - height],
              [x + at(1), base - height],
              [x + at(0), base],
              [x - at(0), base],
            ],
            1.6,
          )}
        />
        <Cast step={1}>
          <Sheet tone="board" d={ring(1) + ring(0.52)} />
        </Cast>
      </Cast>
    </>
  );
};

/** Its light on the wall, below everything that falls through the room. */
export const DeskLight = () => (
  <SetPiece {...FORMS}>
    {({ left, width, lamp }) => (
      <>
        <Lamp
          hues={[
            "var(--programmers-core)",
            "var(--programmers-copper)",
            "var(--programmers-wine)",
            "var(--programmers-violet)",
          ]}
          x={lamp - left}
          y={LAMP_Y}
          reach={430}
          pattern={PATTERN}
          edge
        />
        <Glow
          color="var(--programmers-phosphor)"
          x={((SCREEN[0] - left) / width) * 100}
          y={64}
          size={[300, 260]}
          strength={0.32}
        />
      </>
    )}
  </SetPiece>
);

/** What a narrow strip leaves out. */
const Clutter = () => (
  <>
    <Cast step={3}>
      <path className="kit-edge" fill="var(--programmers-wall-edge)" d={WALL} />
      <Lit
        d={WALL}
        lamp={[WHOLE.lamp, LAMP_Y, 250]}
        stops={[
          ["var(--programmers-wall-near)", 0.1],
          ["var(--programmers-wall-warm)", 0.36],
          ["var(--programmers-wall-mid)", 0.6],
          ["var(--programmers-wall-far)", 0.96],
        ]}
      />
    </Cast>
    <Basket />
  </>
);

const Drawers = ({ x }: { x: number }) => (
  <Cast step={2}>
    <Sheet
      tone="front"
      d={rect({ x: x - 41, y: TOP + 6, width: 82, height: 52 }, 2)}
    />
    {[TOP + 11, TOP + 32].map((y) => (
      <Cast key={y} step={1}>
        <Sheet
          tone="wood"
          d={cut(
            rect({ x: x - 36, y, width: 72, height: 18 }, 1.5),
            rect({ x: x - 10, y: y + 6, width: 20, height: 4 }, 2),
          )}
        />
      </Cast>
    ))}
  </Cast>
);

export const Desk = () => (
  <SetPiece {...FORMS}>
    {(form) => {
      const { left, width, lamp, desk, trestle } = form;
      const whole = form === WHOLE;
      const viewBox = `${left} 0 ${width} ${HEIGHT}`;
      return (
        <>
          <Paper viewBox={viewBox} grain>
            {whole && <Clutter />}
            <Trestle x={trestle} />
            <Drawers x={lamp + 10} />
            <Monitor />
            <Cast step={2}>
              <Sheet
                tone="wood"
                lamp={[lamp, TOP, 250]}
                d={rect({ ...desk, y: TOP - 1, height: 9 }, 2)}
              />
            </Cast>
            {whole && (
              <>
                <Deck />
                <Mug />
              </>
            )}
            <Keyboard />
            <Cast step={2} glow={[1, 0]}>
              <Sheet
                tone="brass"
                d={polygon(
                  [
                    [lamp - 24, TOP],
                    [lamp - 20, TOP - 7],
                    [lamp + 20, TOP - 7],
                    [lamp + 24, TOP],
                  ],
                  3,
                )}
              />
              <Sheet
                tone="brass"
                d={rect({
                  x: lamp - 2.4,
                  y: LAMP_Y,
                  width: 4.8,
                  height: TOP - LAMP_Y - 6,
                })}
              />
            </Cast>
            <Sheet tone="phosphor" edge={0} d={LINES} />
            <DuckBody {...DUCK} glow={[1, 0]} />
          </Paper>
          <Pivot
            className="programmers-cursor"
            x={CURSOR.x + CURSOR.width / 2 - left}
            y={CURSOR.y + CURSOR.height / 2}
          >
            <Glow
              color="var(--programmers-phosphor)"
              x={0}
              y={0}
              size={64}
              strength={0.8}
            />
            <Paper viewBox="-4 -7 8 14">
              <Sheet
                tone="phosphor"
                edge={0}
                d={rect({ x: -4, y: -7, width: 8, height: 14 }, 0.8)}
              />
            </Paper>
          </Pivot>
          {whole &&
            WISPS.map((d) => (
              <Pivot key={d} className="programmers-steam" x={83} y={TOP - 32}>
                <Paper viewBox="-9 -33 18 36">
                  <Sheet tone="steam" edge={0} d={d} />
                </Paper>
              </Pivot>
            ))}
          <Pivot
            className="programmers-nod"
            x={DUCK.x + NECK[0] - left}
            y={DUCK.y + NECK[1]}
          >
            <Paper viewBox="-26 -26 40 30">
              <DuckHead x={-NECK[0]} y={-NECK[1]} glow={[1, 0]} />
            </Paper>
          </Pivot>
          <Glow
            color="var(--programmers-core)"
            x={((lamp - left) / width) * 100}
            y={(LAMP_Y / HEIGHT) * 100}
            size={190}
            strength={0.55}
          />
          <Paper viewBox={viewBox}>
            <g transform={`translate(${lamp} ${LAMP_Y})`}>
              <Line tone="chain" width={0.9} d="M24 26L24 47" />
              <Cast step={1}>
                <Sheet tone="brass" d={disc(24, 48, 2.5)} />
              </Cast>
              <Shade />
            </g>
          </Paper>
        </>
      );
    }}
  </SetPiece>
);
