// The joke of the picture: a desk lamp shines up at a small paper fish, and the
// shadow on the wall is a whale. Its plug lies in the grass.
import { type CSSProperties, useId } from "react";
import {
  bough,
  Cast,
  curve,
  disc,
  Fold,
  frame,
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
import {
  between,
  coil,
  FLUKES,
  JETS,
  paperFish,
  placed,
  tape,
  turf,
  whale,
} from "./shapes";
import { Blades } from "./wind";

const [WIDTH, HEIGHT] = [440, 400];
const FLOOR = HEIGHT + 2;
const VIEW = `0 0 ${WIDTH} ${HEIGHT}`;
/** How large one px of the drawing is on a window with room for all of it. */
const SCALE = 0.88;
/** In a chat the panel cuts the land off. On Home it stands free, so it begins with a
 * slope of its own beside the sidebar, which may be as long as the window. */
const SLOPE = 58;
/** The neck of the lamp, the light on the wall and the fish between them lie on one
 * line. */
const NECK = { x: 118, y: 283, turn: 44 };
const WALL = { x: 276, y: 122 };
/** The end of the rod, and the thread down to the hook in the back of the fish. */
const TIP = { x: 201, y: 157 };
const LINE = { ...TIP, thread: 32 };

const place = (x: number, y: number) => ({
  left: `${(x / WIDTH) * 100}%`,
  top: `${(y / HEIGHT) * 100}%`,
});

const head = frame(NECK.x, NECK.y, NECK.turn);
const MOUTH = head(50, 0);
const text = ([x, y]: Point) => `${x.toFixed(2)} ${y.toFixed(2)}`;

/** Half of the lamp's shade, from its neck to its mouth. */
const shade = (side: number) => {
  const p = (along: number, across: number) => text(head(along, side * across));
  return `M${p(1, 0)}L${p(1, 9)}C${p(14, 10)} ${p(34, 19)} ${p(50, 29)}L${p(50, 0)}Z`;
};
const cap = (side: number) =>
  polygon([
    head(-13, 0),
    head(-13, side * 6.4),
    head(3, side * 8.4),
    head(3, 0),
  ]);
const mouth = (across: number, deep: number) =>
  placed(disc(0, 0, across, deep), ...MOUTH, 1, NECK.turn);

/** A flat strip of card from joint to joint. */
function arm([x0, y0]: Point, [x1, y1]: Point) {
  const length = Math.hypot(x1 - x0, y1 - y0);
  const place = frame(x0, y0, (Math.atan2(x1 - x0, y0 - y1) * 180) / Math.PI);
  const rail = (across: number) =>
    polygon([
      place(0, across - 1.25),
      place(length, across - 1.25),
      place(length, across + 1.25),
      place(0, across + 1.25),
    ]);
  return rail(-3) + rail(3);
}
const FOOT: Point = [101, 352];
const ELBOW: Point = [76, 316];
const SHOULDER: Point = [NECK.x - 6, NECK.y + 6];
const joint = (r: number) =>
  [FOOT, ELBOW, SHOULDER].map(([x, y]) => disc(x, y, r)).join("");

const base = {
  lit: `M74 364C74 354 86 348 101 348L108 348L108 364Z`,
  shade: `M108 348C121 349 130 355 130 364L108 364Z`,
};

const land = between([
  [-56, 403],
  [-46, 391],
  [-30, 375],
  [-8, 361],
  [38, 352],
  [104, 358],
  [150, 363],
  [214, 375],
  [268, 383],
  [330, 392],
  [384, 402],
]);
const meadow = polygon([
  [-56, FLOOR],
  ...[-56, -46, -30, -8, 38, 104, 150, 214, 268, 330, 384].map(
    (x): Point => [x, land(x)],
  ),
  [384, FLOOR],
]);
const lawn = turf(-66, 412, FLOOR, {
  crest: between([
    [-66, 412],
    [-54, 403],
    [-40, 393],
    [-22, 383],
    [-4, 377],
    [60, 376],
    [130, 380],
    [230, 389],
    [330, 397],
    [412, 402],
  ]),
  tall: between([
    [-54, 0],
    [-36, 5],
    [-22, 12],
    [-14, 8],
    [-2, 13],
    [20, 12],
    [44, 6],
    [96, 5],
    [124, 11],
    [146, 12],
    [168, 8],
    [226, 4],
    [250, 7],
    [272, 5],
    [330, 2],
    [412, 0],
  ]),
  step: 9.5,
  seed: "lawn",
});

/** The tall blades behind it, which the wind bends: `[x, y, width, height]`. */
const tufts = [
  [9, 383, 40, 37],
  [146, 388, 40, 36],
  [250, 396, 30, 23],
] as const;

const rod = bough({
  line: [
    [22, 380],
    [29, 318],
    [51, 246],
    [98, 185],
    [152, 158],
    [TIP.x, TIP.y],
  ],
  thick: 6.6,
  thin: 1.8,
}).d;
const strut = polygon([
  [68, 380],
  [29, 304],
  [33, 302],
  [74, 380],
]);

const cord = curve([
  [128, 361],
  [156, 372],
  [188, 367],
  [214, 378],
  [246, 377],
  [272, 386],
  [292, 383],
]);
const plug = frame(290, 382, 98);

/** The way of the light through the air. */
function Beam() {
  const id = useId();
  // As wide as the light on the wall where the two meet, and gone inside of it.
  const [far, wide] = [112, 112];
  return (
    <Paper viewBox={VIEW} className="fools-beam">
      <linearGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        x1={MOUTH[0]}
        y1={MOUTH[1]}
        x2={head(50 + far, 0)[0]}
        y2={head(50 + far, 0)[1]}
      >
        <stop offset="0" stopColor="var(--fools-air)" />
        <stop offset="0.35" stopColor="var(--fools-ray)" stopOpacity="0.72" />
        <stop offset="0.7" stopColor="var(--fools-ray)" stopOpacity="0.32" />
        <stop offset="1" stopColor="var(--fools-ray)" stopOpacity="0" />
      </linearGradient>
      <path
        fill={`url(#${id})`}
        d={polygon([
          head(50, -26),
          head(50 + far, -wide),
          head(50 + far, wide),
          head(50, 26),
        ])}
      />
    </Paper>
  );
}

/** The box of the shadow, with 0 0 of the whale in its middle, and the whale's size. */
const BOX = { width: 260, height: 184, size: 0.94 };
const shadowed = (d: string, [x, y]: Point = [0, 0]) =>
  placed(d, -x * BOX.size, -y * BOX.size, BOX.size);
const body = shadowed(whale.body);
const flukes = shadowed(whale.flukes, FLUKES);
const jets = shadowed(whale.jets, JETS);

/** How far over the middle of the whale the end of the rod would throw its own shadow. */
const THROW = 200;

export interface ShadowProps {
  /** The Hanging that the paper fish is. A Hanging takes its pace from these numbers, so
   * the shadow swings with the fish at every moment. */
  readonly line: {
    readonly x: number;
    readonly y: number;
    readonly thread: number;
  };
  /** Degrees, as those of a Hanging. */
  readonly swing: number;
  readonly sway: number;
  /** It may do what the fish cannot: beat its flukes and blow. */
  readonly alive?: boolean;
}

/** The shadow of the paper fish. As large as `--kit-unit` says. */
export function Shadow({ line, swing, sway, alive }: ShadowProps) {
  const pin = ([x, y]: Point) => ({
    x: BOX.width / 2 + x * BOX.size,
    y: BOX.height / 2 + y * BOX.size,
  });
  const tail = (
    <Paper className="fools-whale" viewBox="-50 -46 90 60">
      <path d={flukes} />
    </Paper>
  );
  return (
    <Pivot x={-line.x} y={-line.y - THROW} className="fools-shadow">
      <Hanging {...line} swing={swing} sway={sway}>
        <Pivot
          x={-BOX.width / 2}
          y={THROW - line.thread - BOX.height / 2}
          className="fools-box"
        >
          <Paper
            className="fools-whale"
            viewBox={`0 0 ${BOX.width} ${BOX.height}`}
          >
            <path
              transform={`translate(${BOX.width / 2} ${BOX.height / 2})`}
              d={body}
            />
          </Paper>
          {alive ? (
            // They trail behind the body, and once in a while they beat.
            <Hanging {...pin(FLUKES)} thread={0} swing={4} sway={3.4}>
              <Pivot x={0} y={0} className="fools-flukes">
                {tail}
              </Pivot>
            </Hanging>
          ) : (
            <Pivot {...pin(FLUKES)}>{tail}</Pivot>
          )}
          <Pivot {...pin(JETS)} className={alive ? "fools-jets" : undefined}>
            <Paper className="fools-whale" viewBox="-36 -50 72 60">
              <path d={jets} />
            </Paper>
          </Pivot>
        </Pivot>
      </Hanging>
    </Pivot>
  );
}

export function Whale({ free }: { readonly free: boolean }) {
  const units = free ? WIDTH + SLOPE : WIDTH;
  const ground = `${-SLOPE} 0 ${WIDTH + SLOPE} ${HEIGHT}`;
  return (
    <MarginPiece
      side="left"
      anchor="bottom-corner"
      width={units * SCALE}
      height={HEIGHT * SCALE}
      least={(free ? 0.3 : 0.34) / SCALE}
    >
      <span
        className="fools-wall"
        style={
          {
            "--kit-units": units,
            "--kit-unit": `calc(var(--kit-drawn) / ${units})`,
          } as CSSProperties
        }
      >
        <Lamp
          hues={[
            "var(--fools-core)",
            "var(--fools-orange)",
            "var(--fools-coral)",
            "var(--fools-plum)",
          ]}
          x={WALL.x}
          y={WALL.y}
          reach={360}
          edge
        />
        <span className="fools-spot" style={place(WALL.x, WALL.y)} />
        <Beam />
        <span className="fools-screen" style={place(WALL.x, WALL.y)}>
          <Shadow alive line={LINE} swing={2.6} sway={1.5} />
        </span>
        <Glow
          color="var(--fools-ray)"
          x={(MOUTH[0] / WIDTH) * 100}
          y={(MOUTH[1] / HEIGHT) * 100}
          size={150}
          strength={0.8}
        />
        <Paper grain className="fools-land" viewBox={ground}>
          <Cast step={3} glow={[1, 0]}>
            <Sheet tone="card" d={strut} />
            <Sheet tone="card" d={rod} />
          </Cast>
          <Cast step={1}>
            <Sheet tone="lemon" d={tape(31, 309, 13, 6, 8)} />
            <Sheet tone="lemon" d={tape(72, 214, 12, 8, 40)} />
          </Cast>
          <Cast step={2}>
            <Sheet tone="meadow" d={meadow} />
          </Cast>
          <Cast step={1}>
            <Line tone="plum" width={2.4} d={cord} />
            <Sheet
              tone="card"
              edge={0.4}
              d={[-3, 3]
                .map((across) =>
                  polygon([
                    plug(14, across - 1),
                    plug(23, across - 1),
                    plug(23, across + 1),
                    plug(14, across + 1),
                  ]),
                )
                .join("")}
            />
            <Sheet
              tone="plum"
              d={polygon([
                [...plug(-1, -2), 1],
                [...plug(5, -6.4), 2.6],
                [...plug(16, -6.4), 1.6],
                [...plug(16, 6.4), 1.6],
                [...plug(5, 6.4), 2.6],
                [...plug(-1, 2), 1],
              ])}
            />
          </Cast>
          <Cast step={2}>
            <Fold tone="plum" {...base} />
          </Cast>
          <Cast step={3}>
            <Line
              tone="card"
              width={1.4}
              d={placed(
                coil(0, 0, 30, { turns: 7, foot: 2.6 }),
                92,
                336,
                1,
                -35,
              )}
            />
            <Sheet tone="plum" d={arm(FOOT, ELBOW) + arm(ELBOW, SHOULDER)} />
            <Sheet tone="plum" d={joint(5)} />
            <Sheet tone="lemon" edge={0.4} d={joint(1.9)} />
          </Cast>
          <Cast step={3}>
            <Fold tone="plum" lit={cap(-1)} shade={cap(1)} />
            <Cast step={1}>
              <Fold tone="plum" lit={shade(-1)} shade={shade(1)} />
            </Cast>
            <Sheet tone="plum" d={mouth(29.4, 8.8)} />
            <Sheet tone="shine" edge={0} d={mouth(26.6, 6.8)} />
          </Cast>
        </Paper>
        {tufts.map(([x, y, width, height]) => (
          <Blades
            key={x}
            x={x}
            y={y}
            sway={190 / height}
            swing={95 / height}
            width={width}
            height={height}
            step={9.5}
            tone="grass"
            seed={`blades${x}`}
          />
        ))}
        <Paper grain className="fools-land" viewBox={ground}>
          <Cast step={2}>
            <Sheet tone="grass" edge={0.5} d={lawn} />
          </Cast>
        </Paper>
        <Hanging {...LINE} swing={5.2} sway={3}>
          <Paper viewBox="-26 -13 52 32">
            <Cast step={3} glow={[-1, 1]}>
              <g transform="translate(1 6)">
                <Line
                  tone="cream"
                  width={1.3}
                  d="M6.4 -8.6C7 -12 6.6 -13.6 5.4 -15.4C3.6 -18 0.4 -17.4 0 -15M6.4 -13.4C7.6 -17.4 11.6 -18 12.6 -15"
                />
                <Fold tone="coral" {...paperFish} />
                <Sheet tone="lemon" d={tape(-1, -8.6, 16, 5.4, -10)} />
              </g>
            </Cast>
          </Paper>
        </Hanging>
      </span>
    </MarginPiece>
  );
}
