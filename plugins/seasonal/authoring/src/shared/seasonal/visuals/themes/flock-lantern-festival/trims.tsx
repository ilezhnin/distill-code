// The small paper on the app's edges: a cord with lanterns and birds on the chat, the far
// shore on the sidebar, reeds and ripples on the composer, tassels below the edge.
import type { ReactNode } from "react";
import {
  at,
  Cast,
  curve,
  disc,
  Emblem,
  Firelight,
  Fold,
  Glow,
  grass,
  Hang,
  Hanging,
  hill,
  Line,
  lantern,
  Mat,
  Paper,
  Pivot,
  type Point,
  polygon,
  Rim,
  rope,
  Sheet,
  Stand,
  seededRandom,
  ToastTint,
} from "../../kit";
import { type Sitting, sittingBird } from "./bird";
import { type Floating, FloatingLantern, LanternPaper } from "./floating";
import { ripple, swell } from "./ripples";
import { skyLantern } from "./skyLantern";

const PAPER = "lantern-paper";

const Bird = (sitting: Sitting) => {
  const { body, wing, beak } = sittingBird(sitting);
  return (
    <Cast step={1}>
      <Sheet tone="beak" edge={0} d={beak} />
      <Fold tone="bird" {...body} />
      <Sheet tone="wing" d={wing} />
    </Cast>
  );
};

/** The edge of a drawing on whole pixels of a display at 150 %, as in a still one. */
const whole = (value: number) => 2 * Math.floor(value / 2);
/** A Paper around `[x, y]`, the pivot of what moves, that reaches so far to each side. */
const around = (
  [x, y]: Point,
  [left, up, right, down]: readonly [number, number, number, number],
) => {
  const [from, top] = [whole(x - left), whole(y - up)];
  return [
    from - x,
    top - y,
    whole(x + right) + 2 - from,
    whole(y + down) + 2 - top,
  ];
};

interface Tie {
  /** The place on the cord. */
  readonly at: { readonly x: number; readonly y: number };
  /** Length of its string. */
  readonly cord: number;
  readonly tone: string;
  readonly width: number;
  readonly height: number;
}

/** A ribbed lantern that swings under the place where it is tied. Its paper lies there
 * dim and once more lit, and the lit one wavers with its light on the air around it. */
function Tied({ at: place, cord, tone, width, height }: Tie) {
  const [px, py] = [Math.round(place.x), Math.round(place.y)];
  const [x, y] = [place.x - px, place.y - py];
  const top = y + cord;
  const skin = lantern({ x, y: top + height / 2, width, height, ribs: 4 });
  const d = skin.lit + skin.shade;
  const reach = width * 1.5;
  const paper = (
    <Sheet tone={tone} lamp={[x, top + height * 0.7, height * 0.95]} d={d} />
  );
  const ring = (
    <Sheet
      tone="ring"
      edge={0}
      d={
        polygon([
          [x - width * 0.24, top - 0.5],
          [x + width * 0.24, top - 0.5],
          [x + width * 0.24, top + 0.6],
          [x - width * 0.24, top + 0.6],
        ]) +
        polygon([
          [x - width * 0.22, top + height - 0.5],
          [x + width * 0.22, top + height - 0.5],
          [x + width * 0.22, top + height + 0.6],
          [x - width * 0.22, top + height + 0.6],
        ])
      }
    />
  );
  return (
    <Hanging x={px} y={py} thread={0} tone="cord" swing={7} sway={8}>
      <Paper
        viewBox={around([px, py], [width, 2, width, height + 4]).join(" ")}
      >
        <Line tone="cord" width={0.6} d={`M${x} ${y}L${x} ${top}`} />
        <Cast step={1}>
          {paper}
          <Sheet tone="unlit" edge={0} d={d} />
          {ring}
        </Cast>
      </Paper>
      <Firelight flame={`cord-${px}`}>
        <Paper
          viewBox={around(
            [px, py],
            [
              reach + 1,
              reach - height * 0.6,
              reach + 1,
              height * 0.6 + reach + 2,
            ],
          ).join(" ")}
        >
          <Sheet
            tone="halo"
            edge={0}
            lamp={[x, top + height * 0.6, reach]}
            d={disc(x, top + height * 0.6, reach)}
          />
          {paper}
          {ring}
        </Paper>
      </Firelight>
    </Hanging>
  );
}

/** A bird that keeps its balance on the place where it sits. */
const Balancing = (sitting: Sitting) => {
  const [x, y] = [Math.round(sitting.x), Math.floor(sitting.base)];
  return (
    <Hanging x={x} y={y} thread={0} tone="cord" swing={0} sway={8}>
      <Paper viewBox={around([x, y], [10, 11, 10, 2]).join(" ")}>
        <Bird {...sitting} x={sitting.x - x} base={sitting.base - y} />
      </Paper>
    </Hanging>
  );
};

/** The light of a FloatingLantern with `dim` and what of it lies on the water. */
const Afloat = ({
  of: one,
  children,
}: {
  of: Floating;
  children?: ReactNode;
}) => {
  const [x, y] = [whole(one.x - one.size * 2), whole(one.y - one.size * 1.3)];
  return (
    <Firelight flame={`float-${one.x}`}>
      <Paper viewBox={[x, y, whole(one.size * 4) + 2, 2 - y].join(" ")}>
        {children}
        <LanternPaper {...one} />
      </Paper>
    </Firelight>
  );
};

const post = (x: number, height: number) =>
  polygon([
    [x - 1, 1],
    [x - 0.7, -height],
    [x + 0.7, -height],
    [x + 1, 1],
  ]) + disc(x, -height, 1.3);

/** Ground with a flat end on both sides. Its foot fills the last row. */
const Ground = ({ tone, crest }: { tone: string; crest: readonly Point[] }) => (
  <Cast step={1}>
    <Sheet tone={tone} d={hill(crest, 1)} />
  </Cast>
);

type Ripple = readonly [x: number, y: number, half: number, thick: number];
const ripples = (list: readonly Ripple[]) =>
  list.map((one) => ripple(...one)).join("");

/** Water on an edge: one lens that swells out of it, and the ripples around it. */
const Shallows = ({
  from,
  to,
  up,
  around,
}: {
  from: number;
  to: number;
  up: number;
  around: readonly Ripple[];
}) => (
  <Cast step={1}>
    <Sheet tone="tide2" edge={0.3} d={swell(from, to, up)} />
    <Sheet tone="ripple" edge={0} d={ripples(around)} />
  </Cast>
);
/** The light of a lantern on the water beside it. */
const Glints = ({ x, list }: { x: number; list: readonly Ripple[] }) => (
  <Sheet tone="glint" edge={0} lamp={[x, 0, 26]} d={ripples(list)} />
);

const first = rope([22, -17], [118, -15], 3.2);
const second = rope([118, -15], [212, -17], 4.2);
/** The lanterns of the cord from left to right. */
const TIED: readonly Tie[] = [
  {
    at: first.at(0.22),
    cord: 0.4,
    tone: "glow-honey",
    width: 8,
    height: 10.5,
  },
  { at: first.at(0.5), cord: 1.4, tone: "glow-rose", width: 6.4, height: 8.4 },
  { at: first.at(0.8), cord: 0.4, tone: "glow-honey", width: 7, height: 9 },
  {
    at: second.at(0.17),
    cord: 0.6,
    tone: "glow-lilac",
    width: 6.4,
    height: 8.4,
  },
  {
    at: second.at(0.7),
    cord: 0.2,
    tone: "glow-honey",
    width: 8.6,
    height: 11,
  },
];

const Cord = () => (
  <Stand
    width={330}
    life={
      <>
        {TIED.map((tie) => (
          <Tied key={tie.at.x} {...tie} />
        ))}
        <Balancing
          x={second.at(0.44).x}
          base={second.at(0.44).y + 0.7}
          length={11}
        />
      </>
    }
  >
    <Ground
      tone="reed-back"
      crest={[
        [0, 1],
        [14, -2],
        [50, -3.2],
        [96, -2],
        [150, -2.8],
        [212, -2.4],
        [262, -1],
        [322, 1],
      ]}
    />
    <Cast step={1}>
      <Sheet
        tone="reed"
        d={
          grass({
            x: 12,
            base: 1,
            width: 18,
            height: 14,
            blades: 6,
            thick: 1.5,
            lean: -0.1,
            seed: "cord-left",
          }) +
          grass({
            x: 226,
            base: 1,
            width: 18,
            height: 11,
            blades: 6,
            thick: 1.4,
            lean: 0.3,
            seed: "cord-right",
          })
        }
      />
      <Sheet tone="bridge" d={post(22, 17) + post(118, 15) + post(212, 17)} />
    </Cast>
    <Line tone="cord" width={0.8} d={first.d + second.d} />
    <Bird x={252} base={-1.2} length={13} look="left" lean={-6} />
  </Stand>
);

/** The other end of the cord came loose, and a bird keeps it. */
const LooseEnd = () => {
  const end = rope([96, -15], [58, -1.6], 4);
  return (
    <Stand
      side="right"
      width={140}
      life={
        <Tied
          at={end.at(0.34)}
          cord={0.4}
          tone="glow-honey"
          width={7}
          height={9}
        />
      }
    >
      <Ground
        tone="reed-back"
        crest={[
          [0, 1],
          [30, -1.6],
          [80, -2.8],
          [116, -1.8],
          [140, 1],
        ]}
      />
      <Cast step={1}>
        <Sheet tone="bridge" d={post(96, 15)} />
        <Sheet
          tone="reed"
          d={grass({
            x: 106,
            base: 1,
            width: 15,
            height: 11,
            blades: 5,
            thick: 1.4,
            lean: 0.3,
            seed: "loose",
          })}
        />
      </Cast>
      <Line tone="cord" width={0.8} d={end.d} />
      <Bird x={47} base={-1.6} length={12.5} lean={4} />
    </Stand>
  );
};

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Cord />
    <LooseEnd />
  </Rim>
);

/** Round crowns. Each ends flat on the ground, or it would show below the edge. */
const wood = (from: number, to: number, tall: number, seed: string) => {
  const random = seededRandom(seed);
  let d = "";
  for (let x = from; x < to; x += 3 + random() * 5) {
    const r = tall * (0.5 + random() * 0.5);
    const top = -2 - r * (1.8 + random() * 0.5);
    d += `M${at(x - r * 0.8, 0.8)}C${at(x - r * 1.35, top * 0.5)} ${at(x - r * 0.75, top)} ${at(x, top)}C${at(x + r * 0.75, top)} ${at(x + r * 1.35, top * 0.5)} ${at(x + r * 0.8, 0.8)}Z`;
  }
  return d;
};
/** A low house with a wide roof that turns up at its ends. */
const hut = (x: number, half: number, tall: number) => ({
  wall: polygon([
    [x - half * 0.72, 0],
    [x - half * 0.72, -tall * 0.62],
    [x + half * 0.72, -tall * 0.62],
    [x + half * 0.72, 0],
  ]),
  roof: polygon([
    [x - half * 1.24, -tall * 0.64],
    [x - half * 0.8, -tall * 0.62],
    [x + half * 0.8, -tall * 0.62],
    [x + half * 1.24, -tall * 0.64],
    [x + half * 0.5, -tall],
    [x - half * 0.5, -tall],
  ]),
  panes: [-0.34, 0.34]
    .map((at) =>
      polygon([
        [x + (at - 0.17) * half, -tall * 0.18],
        [x + (at - 0.17) * half, -tall * 0.48],
        [x + (at + 0.17) * half, -tall * 0.48],
        [x + (at + 0.17) * half, -tall * 0.18],
      ]),
    )
    .join(""),
});
const huts = [hut(44, 9, 13), hut(66, 6.6, 9.6), hut(108, 8, 11)];
/** The names of their fires. */
const ROOMS = ["hut 0", "hut 1", "ferry"] as const;

/** The far shore: a village between round trees, every window lit. The fire of each house
 * is its own. */
const FarShore = () => (
  <Stand
    width={212}
    life={huts.map(({ panes }, house) => (
      <Firelight key={panes} room={ROOMS[house]}>
        <Paper viewBox="34 -8 82 8">
          <Sheet tone="pane" edge={0} d={panes} />
        </Paper>
      </Firelight>
    ))}
  >
    <Cast step={1}>
      <Sheet
        tone="far"
        d={hill(
          [
            [0, 1],
            [18, -6],
            [46, -11],
            [84, -8],
            [120, -10.5],
            [160, -4],
            [208, 1],
          ],
          1,
        )}
      />
    </Cast>
    <Cast step={1}>
      <Sheet
        tone="shore"
        d={
          wood(12, 32, 6, "rim-left") +
          wood(80, 97, 6.6, "rim-middle") +
          wood(122, 146, 4.6, "rim-right") +
          hill(
            [
              [4, 1],
              [24, -2.6],
              [90, -3],
              [150, -1.6],
              [196, 1],
            ],
            1,
          )
        }
      />
    </Cast>
    {huts.map(({ wall, roof }) => (
      <Cast key={roof} step={1}>
        <Sheet tone="bridge" d={wall} />
        <Sheet tone="stone" d={roof} />
      </Cast>
    ))}
    <Shallows
      from={0}
      to={206}
      up={2}
      around={[
        [172, -1.6, 9, 0.8],
        [192, -0.9, 5, 0.6],
      ]}
    />
    <Sheet
      tone="pane"
      edge={0}
      d={[
        [24, 0.8],
        [56, 1],
        [80, 0.8],
        [93, 1.1],
        [124, 0.9],
        [138, 1.1],
        [152, 0.8],
      ]
        .map(([x, r]) => disc(x, -2.6, r))
        .join("")}
    />
  </Stand>
);

const LEADING: Floating = { x: 58, y: -0.8, size: 10.5 };
const FOLLOWING: Floating = { x: 98, y: -0.6, size: 7 };
/** Two lanterns are already on their way. */
const OnTheWay = () => (
  <Stand
    side="right"
    width={150}
    life={
      <>
        <Afloat of={LEADING}>
          <Glints
            x={62}
            list={[
              [46, -0.6, 5, 0.5],
              [60, 0.7, 8, 0.6],
              [74, 0.1, 6, 0.5],
            ]}
          />
        </Afloat>
        <Afloat of={FOLLOWING}>
          <Glints x={62} list={[[104, 0.4, 7, 0.5]]} />
        </Afloat>
      </>
    }
  >
    <Shallows
      from={2}
      to={146}
      up={2.2}
      around={[
        [30, -2.2, 9, 0.9],
        [80, -2.9, 8, 0.9],
        [121, -1.8, 9, 0.8],
      ]}
    />
    <Cast step={1}>
      <FloatingLantern {...LEADING} dim />
    </Cast>
    <Cast step={1}>
      <FloatingLantern {...FOLLOWING} dim />
    </Cast>
  </Stand>
);

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <FarShore />
    <OnTheWay />
  </Rim>
);

const stalk = (foot: number, tip: number, top: number) =>
  curve([
    [foot, 0],
    [foot + (tip - foot) * 0.3, top * 0.55],
    [tip, top],
  ]);
const head = (x: number, y: number, long: number, turn: number) => {
  const [sin, cos] = [
    Math.sin((turn * Math.PI) / 180),
    Math.cos((turn * Math.PI) / 180),
  ];
  const q = (along: number, across: number): Point => [
    x - sin * along + cos * across,
    y + cos * along + sin * across,
  ];
  return polygon(
    [q(2.6, -1.2), q(2.6, 1.2), q(2.6 + long, 1.2), q(2.6 + long, -1.2)],
    1.2,
  );
};

/** Reeds around their foot. A gust of the kindling bends them, see theme.css, and the
 * wind bends both tufts as one, for they stand in each other. */
const Tuft = ({ foot, children }: { foot: number; children: ReactNode }) => (
  <Pivot x={foot - WING} y={0} className="lantern-tuft">
    <Paper viewBox="-14 -26 34 28">
      <g transform={`translate(${-foot} 0)`}>
        <Cast step={1}>{children}</Cast>
      </g>
    </Paper>
  </Pivot>
);
const WING = 24;

const Tufts = () => (
  <Hanging x={WING} y={0} thread={0} tone="cord" swing={-4} sway={4.4}>
    <Tuft foot={16}>
      <Line tone="reed" width={0.9} d={stalk(15, 20, -23)} />
      <Sheet tone="cattail" d={head(20, -23, 6.4, 12)} />
      <Sheet
        tone="reed"
        d={grass({
          x: 16,
          base: 1,
          width: 22,
          height: 22,
          blades: 7,
          thick: 2.2,
          lean: 0.2,
          seed: "wing-tall-2",
        })}
      />
    </Tuft>
    <Tuft foot={32}>
      <Line tone="reed" width={0.9} d={stalk(27, 35, -17)} />
      <Sheet tone="cattail" d={head(35, -17, 5.4, 26)} />
      <Sheet
        tone="reed"
        d={grass({
          x: 33,
          base: 1,
          width: 23,
          height: 12,
          blades: 5,
          thick: 2,
          lean: 0.34,
          seed: "wing-low",
        })}
      />
    </Tuft>
  </Hanging>
);

/** The left wing of the composer. The scenes draw it once more in front of their
 * puppets, so it brings its own colours. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand width={300} life={<Tufts />}>
      <Shallows
        from={0}
        to={286}
        up={2.5}
        around={[
          [70, -3.1, 15, 1.2],
          [101, -4.4, 7, 0.9],
          [146, -2.9, 18, 1.1],
          [193, -2, 9, 0.8],
          [236, -1, 6, 0.6],
        ]}
      />
    </Stand>
    <Stand width={100}>
      <Cast step={1}>
        <Sheet tone="tide3" edge={0.3} d={swell(4, 92, 1.9)} />
      </Cast>
    </Stand>
  </Rim>
);

const MOORED: Floating = { x: 128, y: -0.8, size: 11 };
/** A part of its light on the water stays, or the pool would jump with the flame. */
const Pool = ({ strength }: { strength: number }) => (
  <Glow color="var(--glow)" x={0} y={0} size={[96, 44]} strength={strength} />
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <span className="lantern-pool">
        <Pool strength={0.22} />
        <Firelight flame={`float-${MOORED.x}`}>
          <Pool strength={0.5} />
        </Firelight>
      </span>
      <Stand
        side="right"
        width={240}
        life={
          <Afloat of={MOORED}>
            <Glints
              x={128}
              list={[
                [112, -1, 6, 0.6],
                [129, 0.6, 9, 0.7],
                [145, -0.7, 8, 0.6],
                [164, -0.1, 5, 0.5],
              ]}
            />
          </Afloat>
        }
      >
        <Shallows
          from={0}
          to={236}
          up={2.4}
          around={[
            [58, -2, 9, 0.8],
            [94, -3, 14, 1.1],
            [110, -4.5, 5, 0.8],
            [158, -3, 17, 1.1],
            [196, -1.7, 8, 0.7],
          ]}
        />
        <Cast step={1}>
          <FloatingLantern {...MOORED} dim />
        </Cast>
      </Stand>
    </Rim>
  </>
);

/** A knot, a bead and a skirt of threads below it. */
function Tassel({ tone, long }: { tone: string; long: number }) {
  const half = long * 0.24;
  return (
    <Paper viewBox={`${-half - 1.5} -1 ${half * 2 + 3} ${long + 3}`}>
      <Cast step={1}>
        <Sheet
          tone={tone}
          d={polygon([
            [-half * 0.55, 2],
            [half * 0.55, 2],
            [half, long],
            [half * 0.62, long - 1],
            [half * 0.3, long + 0.4],
            [0, long - 0.8],
            [-half * 0.34, long + 0.3],
            [-half * 0.66, long - 1],
            [-half, long - 0.2],
          ])}
        />
        <Sheet
          tone="gold"
          d={
            polygon(
              [
                [-half * 0.72, 1],
                [half * 0.72, 1],
                [half * 0.62, 2.9],
                [-half * 0.62, 2.9],
              ],
              0.5,
            ) + disc(0, 0.2, 1.3)
          }
        />
      </Cast>
    </Paper>
  );
}

/** Each hangs below a lantern of the cord, and nothing below a post. */
export const ChatHang = () => (
  <Hang className={PAPER}>
    {(
      [
        [first.at(0.22).x, 6.4, "tassel-rose", 8.4, 6],
        [first.at(0.8).x, 3.4, "tassel-honey", 7, 8.4],
        [second.at(0.7).x, 7.6, "tassel-lilac", 7.2, 6],
      ] as const
    ).map(([x, thread, tone, long, sway]) => (
      <Hanging
        key={x}
        x={Number(x.toFixed(1))}
        thread={thread}
        tone="cord"
        swing={7}
        sway={sway}
      >
        <Tassel tone={tone} long={long} />
      </Hanging>
    ))}
  </Hang>
);

/** Its ground is there for the third toast, which lies on the brightest place of the
 * picture. */
export const ToastCard = () => (
  <>
    <span className="lantern-card" />
    <ToastTint
      className={PAPER}
      tint="var(--lantern-tint)"
      line="var(--lantern-line)"
    />
  </>
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={136}>
      <Shallows
        from={0}
        to={128}
        up={2.2}
        around={[
          [68, -2.2, 8, 0.8],
          [90, -1.4, 5, 0.6],
        ]}
      />
      <Cast step={1}>
        <Sheet
          tone="reed"
          d={grass({
            x: 14,
            base: 1,
            width: 11,
            height: 9.4,
            blades: 5,
            thick: 1.8,
            lean: 0.26,
            seed: "toast-2",
          })}
        />
      </Cast>
      <Cast step={1}>
        <FloatingLantern x={46} y={-0.6} size={6.6} />
      </Cast>
      <Glints
        x={46}
        list={[
          [46, 0.6, 7, 0.5],
          [57, -0.2, 5, 0.4],
        ]}
      />
    </Stand>
  </Rim>
);

const pin = skyLantern(23.5, { pleats: 8, deep: 0.07, turn: 0.22 });
const Pinned = ({ children }: { children: ReactNode }) => (
  <g transform="translate(14 25)">{children}</g>
);

/** The lamp of the picture as a pin. Its light comes out of the mouth, so that lies on the
 * paper and out of its shadow. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Sheet tone="halo" edge={0} lamp={[14, 17, 10.6]} d={disc(14, 17, 10.6)} />
    <Pinned>
      <Cast step={2}>
        <Sheet tone="skin1" d={pin.skin} />
        {pin.facets.map(({ tone, d }) => (
          <Sheet
            key={d}
            tone={`skin${tone}`}
            edge={0}
            lamp={[0, -1.5, 22.5]}
            d={d}
          />
        ))}
      </Cast>
      <Sheet tone="mouth" edge={0} lamp={[0, 0, 6]} d={pin.mouth} />
      <Sheet
        tone="beam"
        edge={0}
        d={pin.bird({ angle: 0.12, level: 0.54, r: 5.4, turn: 38 })}
      />
      <Line tone="ring" width={0.8} d={pin.ringFront} />
    </Pinned>
  </Emblem>
);

/** The bird swims, and the lantern keeps to its corner. */
export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Sheet
        tone="tide2"
        d={hill(
          [
            [-1, 32.4],
            [9, 31.4],
            [19, 32.3],
            [28, 31.5],
            [37, 32.2],
          ],
          37,
        )}
      />
    </Cast>
    <Bird x={9.4} base={32.2} length={8.6} />
    <Cast step={1}>
      <FloatingLantern x={28.9} y={32.6} size={6.4} />
    </Cast>
    <Sheet
      tone="tide3"
      edge={0.3}
      d={hill(
        [
          [-1, 33.4],
          [10, 32.6],
          [22, 33.4],
          [30, 33],
          [37, 33.6],
        ],
        37,
      )}
    />
  </Mat>
);
