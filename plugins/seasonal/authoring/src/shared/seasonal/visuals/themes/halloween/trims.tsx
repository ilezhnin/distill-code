// The small paper on the app's edges: an old graveyard with one lit pumpkin on the
// chat, the crooked street on the sidebar, and what the composer, the toast and the
// avatar take of them.
import {
  arch,
  at,
  Cast,
  Emblem,
  Firelight,
  Fold,
  Glow,
  grass,
  Hang,
  Hanging,
  hill,
  Line,
  Mat,
  Paper,
  type Point,
  polygon,
  Rim,
  Sheet,
  Smoke,
  Stand,
  ToastTint,
} from "../../kit";
import { Sleeper } from "./bats";
import { Gourd, Grin, over, Shine } from "./gourds";
import { headstone, maple, pickets } from "./shapes";
import { grow, type Limb } from "./tree";

const PAPER = "halloween-paper";

/** Ground on an edge: its foot fills the last row, and both ends run out flat. A lit
 * pumpkin at `lamp` warms it. */
function Turf({
  tone = "turf",
  crest,
  weeds = "",
  lamp,
}: {
  tone?: "turf" | "turf-far";
  crest: readonly Point[];
  weeds?: string;
  lamp?: number;
}) {
  const ground = hill(crest, 1);
  return (
    <Cast step={1}>
      {weeds && <Sheet tone="rail" edge={0.25} d={weeds} />}
      <Sheet tone={tone} d={ground} />
      {lamp && (
        <Sheet tone="shine1" edge={0} lamp={[lamp, -1, 52]} d={ground} />
      )}
    </Cast>
  );
}

const tuft = (x: number, height: number, base = -1) =>
  grass({
    x,
    base,
    width: height * 1.3,
    height,
    blades: 4,
    thick: 1.5,
    seed: `tuft ${x}`,
  });

const Stone = ({
  x,
  base = 0,
  width,
  height,
  lean = 0,
}: {
  x: number;
  base?: number;
  width: number;
  height: number;
  lean?: number;
}) => {
  const slab = headstone(x, base, width, height, lean);
  const line = (up: number, long: number) => {
    const middle = x + (lean * up) / height;
    return `M${middle - long} ${base - up}L${middle + long} ${base - up}`;
  };
  return (
    <Cast step={1}>
      <Sheet tone="slab-side" edge={0} d={slab.shade} />
      <Sheet tone="slab" d={slab.lit} />
      <Line
        tone="slab-side"
        width={0.7}
        d={
          line(height * 0.66, width * 0.22) + line(height * 0.46, width * 0.26)
        }
      />
    </Cast>
  );
};

const Fence = ({ d }: { d: string }) => (
  <Cast step={1}>
    <Sheet tone="rail" edge={0.35} d={d} />
  </Cast>
);

/** The old tree again, as a sapling of `height` px on 0 0. */
function sapling(height: number) {
  const p = ([across, up]: Point): Point => [across * height, -up * height];
  const limb = (
    thick: number,
    line: readonly Point[],
    forks: Limb["forks"] = [],
  ): Limb => ({ line: line.map(p), thick: thick * height, thin: 0.45, forks });
  return grow(
    limb(
      0.15,
      [
        [0.02, -0.02],
        [-0.03, 0.24],
        [0.05, 0.46],
        [-0.04, 0.7],
        [0.02, 1],
      ],
      [
        [
          0.3,
          limb(
            0.085,
            [
              [-0.17, 0.5],
              [-0.32, 0.55],
              [-0.36, 0.76],
            ],
            [[0.55, limb(0.05, [[-0.44, 0.52]])]],
          ),
        ],
        [
          0.42,
          limb(
            0.085,
            [
              [0.2, 0.58],
              [0.24, 0.74],
              [0.38, 0.86],
            ],
            [[0.5, limb(0.05, [[0.38, 0.66]])]],
          ),
        ],
        [
          0.66,
          limb(0.055, [
            [-0.18, 0.84],
            [-0.16, 0.98],
          ]),
        ],
      ],
    ),
  ).wood;
}

/** One that the wind bends. */
function Sapling({ x, height }: { x: number; height: number }) {
  const [wide, high] = [height * 0.46, height + 1];
  return (
    <Hanging x={x} y={1} thread={0} tone="web" swing={-5} sway={5}>
      <Paper viewBox={`${-wide} ${-high} ${2 * wide} ${high}`}>
        <Cast step={1}>
          <Sheet tone="twigs" edge={0.35} d={sapling(height)} />
        </Cast>
      </Paper>
    </Hanging>
  );
}

const Fallen = ({
  leaves,
}: {
  leaves: readonly (readonly [
    tone: "amber" | "brick" | "plum",
    x: number,
    y: number,
    turn: number,
  ])[];
}) => (
  <Cast step={1}>
    {leaves.map(([tone, x, y, turn]) => (
      <Fold key={x} tone={tone} edge={0.3} {...maple(4, x, y, turn, 0.8)} />
    ))}
  </Cast>
);

/** The far ground of the graveyard, with the tree on it. */
const Moor = () => (
  <Stand width={330} life={<Sapling x={24} height={17} />}>
    <Shine x={143} y={-3} r={62} flat={0.23} />
    <Turf
      lamp={143}
      tone="turf-far"
      crest={[
        [0, 1],
        [30, -3.4],
        [90, -4.6],
        [170, -3],
        [250, -2],
        [330, 1],
      ]}
    />
  </Stand>
);

/** The heavy end of the chat's rim: the graveyard, and who keeps watch in it. Its ground
 * lies over the lip of the lit pumpkin, so that is a Stand in front. */
const Graveyard = () => (
  <Stand
    width={330}
    life={
      <Firelight flame="graveyard">
        <Grin x={143} width={17.4} />
      </Firelight>
    }
  >
    <Stone x={43} base={-2} width={9.5} height={12} lean={-1.8} />
    <Fence
      d={pickets(
        [
          [60, 8.6, 0.6],
          [66.5, 9.6, -0.8],
          [73, 9, 0.4],
          [79.5, 10, 1.2],
          [86, 9.2, -0.5],
          [92.5, 10, 0],
          [99, 8.8, 2.4],
          [107, 9.6, -0.5],
          [113.5, 9, 0.5],
        ],
        () => -3,
        1.9,
      )}
    />
    <Gourd x={143} base={0} width={17.4} grin="dim" />
    <Gourd x={156.5} base={0} width={9.5} tone="ghost" />
    <Stone x={190} base={-1} width={8.5} height={10} lean={1.6} />
  </Stand>
);

const Lawn = () => (
  <Stand width={330}>
    <Turf
      lamp={143}
      crest={[
        [6, 1],
        [40, -2],
        [96, -1.8],
        [150, -0.6],
        [210, -1.6],
        [300, 1],
      ]}
      weeds={tuft(51, 6) + tuft(127, 5) + tuft(200, 5.5) + tuft(236, 4)}
    />
    <Fallen
      leaves={[
        ["amber", 174, -1.8, 24],
        ["brick", 78, -1.6, -38],
        ["plum", 222, -1.8, 60],
        ["amber", 268, -1.4, -20],
      ]}
    />
  </Stand>
);

/** The light answer at its other end. */
const Patch = () => (
  <Stand side="right" width={170}>
    <Turf
      tone="turf-far"
      crest={[
        [0, 1],
        [40, -2],
        [92, -3.4],
        [140, -1.6],
        [170, 1],
      ]}
    />
    <Fence
      d={pickets(
        [
          [62, 8, 0.4],
          [68.5, 9, -0.6],
          [75, 8.4, 1.8],
        ],
        () => -2,
        1.9,
      )}
    />
    <Gourd x={96} base={-0.5} width={13} />
    <Gourd x={107} base={0} width={8.5} tone="ghost" />
    <Turf
      crest={[
        [14, 1],
        [60, -1.4],
        [112, -1],
        [160, 1],
      ]}
      weeds={tuft(84, 4.6) + tuft(120, 4)}
    />
    <Fallen leaves={[["brick", 44, -1.5, 40]]} />
  </Stand>
);

interface LightProps {
  /** Whose fire it is: the name of its Grin's Firelight. */
  readonly flame: string;
  readonly width: number;
}

/** The light in the air around a lit pumpkin. It wavers with the face. Its `Shine` lies
 * still in the paper. */
const Halo = ({ flame, width }: LightProps) => (
  <Firelight flame={flame}>
    <span className="halloween-halo">
      <Glow
        color="var(--halloween-heart)"
        x={0}
        y={0}
        size={[width, 30]}
        strength={0.5}
      />
    </span>
  </Firelight>
);

/** What falls on the panel below it, for the slot that hangs there. */
const Pool = ({ flame, width }: LightProps) => (
  <>
    <span className="halloween-pool">
      <Glow
        color="var(--halloween-copper)"
        x={0}
        y={0}
        size={[width * 1.75, 20]}
        strength={0.6}
      />
    </span>
    <Firelight flame={flame}>
      <span className="halloween-pool">
        <Glow
          color="var(--halloween-heart)"
          x={0}
          y={0}
          size={[width, 18]}
          strength={0.7}
        />
      </span>
    </Firelight>
  </>
);

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Halo flame="graveyard" width={130} />
    <Moor />
    <Graveyard />
    <Lawn />
    <Patch />
  </Rim>
);

interface HutProps {
  readonly x: number;
  readonly size: number;
  readonly flip?: 1 | -1;
}

/** The places of a hut that is 10 px wide. */
const plot =
  ({ x, size, flip = 1 }: HutProps) =>
  (across: number, up: number): Point => [
    x + (across * size * flip) / 10,
    (-up * size) / 10,
  ];

/** Its window and its door. */
function panes(hut: HutProps) {
  const p = plot(hut);
  return (
    polygon([p(-2.7, 2), p(-3, 4.6), p(-0.7, 4.8), p(-0.5, 2)]) +
    arch({
      x: p(1.9, 0)[0],
      base: 0,
      width: 0.19 * hut.size,
      height: 0.38 * hut.size,
    })
  );
}

/** Somebody is up in it. */
const HutLight = (hut: HutProps) => (
  <Firelight room={`hut ${hut.x}`}>
    <Paper viewBox={over(hut.x, 14, 8)}>
      <Sheet tone="pane" edge={0} d={panes(hut)} />
    </Paper>
  </Firelight>
);

/** A crooked house of the street, `size` px wide on (x, 0). Its light is in HutLight. */
function Hut(hut: HutProps) {
  const p = plot(hut);
  return (
    <Cast step={1}>
      <Sheet
        tone="hut-roof"
        edge={0.3}
        d={polygon([p(-3.4, 6), p(-3.8, 10), p(-2, 10.2), p(-1.6, 7)])}
      />
      <Sheet
        tone="hut"
        d={polygon([p(-3.8, -1), p(-4.4, 6), p(3.4, 7), p(3.8, -1)])}
      />
      <Sheet tone="unlit" edge={0} d={panes(hut)} />
      <Sheet
        tone="hut-roof"
        d={`M${p(-6, 5.2).join(" ")}Q${p(-2.2, 7.4).join(" ")} ${p(-0.4, 13.4).join(" ")}L${p(0.5, 13.3).join(" ")}Q${p(2, 8).join(" ")} ${p(5.4, 6).join(" ")}Q${p(0, 7).join(" ")} ${p(-6, 5.2).join(" ")}Z`}
      />
    </Cast>
  );
}

const HOMES = [
  { x: 26, size: 12.5 },
  { x: 47, size: 9.5, flip: -1 },
] as const;

/** The houses, and behind them the far ground. */
const Homes = () => (
  <Stand
    width={214}
    life={
      <>
        {HOMES.map((hut) => (
          <HutLight key={hut.x} {...hut} />
        ))}
        <Smoke tone="wisp" x={49.7} y={-9.4} rise={4} drift={17} size={2.8} />
      </>
    }
  >
    <Shine x={26} y={-5} r={22} flat={0.55} />
    <Shine x={47} y={-4} r={16} flat={0.5} />
    <Turf
      tone="turf-far"
      crest={[
        [0, 1],
        [24, -3],
        [70, -4],
        [130, -2.6],
        [214, 1],
      ]}
    />
    {HOMES.map((hut) => (
      <Hut key={hut.x} {...hut} />
    ))}
  </Stand>
);

/** What stands before the houses and their smoke. */
const Lane = () => (
  <Stand width={214}>
    <g transform="translate(69 1)">
      <Cast step={1}>
        <Sheet tone="twigs" edge={0.35} d={sapling(17)} />
      </Cast>
    </g>
    <Fence
      d={pickets(
        [
          [86, 8.4, -0.5],
          [92.5, 9.4, 0.6],
          [99, 8.6, -0.3],
          [105.5, 9.6, 1.1],
          [112, 9, -0.7],
          [118.5, 8.6, 2.2],
        ],
        () => -2.2,
        1.9,
      )}
    />
    <Turf
      crest={[
        [4, 1],
        [36, -1.6],
        [84, -1.8],
        [140, -1.2],
        [204, 1],
      ]}
      weeds={tuft(58, 4.6) + tuft(136, 5)}
    />
    <Fallen
      leaves={[
        ["amber", 152, -1.8, 30],
        ["brick", 79, -1.4, -46],
      ]}
    />
  </Stand>
);

const Yardside = () => (
  <Stand side="right" width={130}>
    <Turf
      tone="turf-far"
      crest={[
        [0, 1],
        [36, -2.4],
        [80, -3],
        [130, 1],
      ]}
    />
    <Stone x={52} base={-1} width={8.5} height={10.5} lean={1.6} />
    <Gourd x={68} base={0} width={12} />
    <Turf
      crest={[
        [12, 1],
        [50, -1.2],
        [92, -1.4],
        [124, 1],
      ]}
      weeds={tuft(82, 5)}
    />
  </Stand>
);

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Homes />
    <Lane />
    <Yardside />
  </Rim>
);

type Bat = readonly [x: number, size: number];

/** Bats sleep in three groups under the edge. In each group the wind rocks one. */
const rocked: readonly Bat[] = [
  [282, 0.66],
  [363.5, 0.52],
  [446, 0.58],
];
const still: readonly Bat[] = [
  [293, 0.56],
  [342, 0.55],
];

export const ChatHang = () => (
  <Hang className={PAPER}>
    <Pool flame="graveyard" width={130} />
    {rocked.map(([x, size]) => (
      <Hanging key={x} x={x} thread={0} tone="web" swing={4} sway={7}>
        <Paper viewBox="-6 -2 12 20">
          <Sleeper size={size} tone="sleeper" head="twigs" />
        </Paper>
      </Hanging>
    ))}
    <Paper viewBox="286 -2 74 20">
      {still.map(([x, size]) => (
        <g key={x} transform={`translate(${x} 0)`}>
          <Sleeper size={size} tone="sleeper" head="twigs" />
        </g>
      ))}
      {/* One is awake and keeps watch. */}
      <g transform="translate(352.5 0)">
        <Sleeper size={0.68} tone="sleeper" head="twigs" awake />
      </g>
    </Paper>
  </Hang>
);

/**
 * The left wing of the composer. A scene draws it once more in front of its puppets,
 * so what is tall stands on its first 50 px, and nothing after them is over 5 high.
 */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand width={264} life={<Sapling x={19} height={23} />}>
      <Turf
        tone="turf-far"
        crest={[
          [0, 1],
          [22, -3.4],
          [70, -3.8],
          [150, -2.2],
          [264, 1],
        ]}
      />
    </Stand>
    <Stand width={264}>
      <Stone x={37} base={-1.5} width={10} height={12.5} lean={1.9} />
      <Turf
        crest={[
          [4, 1],
          [40, -1.8],
          [96, -2.2],
          [170, -1],
          [250, 1],
        ]}
        weeds={tuft(27, 6)}
      />
      <Fallen
        leaves={[
          ["amber", 68, -2, 28],
          ["brick", 112, -1.9, -44],
          ["plum", 176, -1.5, 62],
        ]}
      />
    </Stand>
  </Rim>
);

/** Who keeps watch on the composer. */
const Watch = () => (
  <Stand
    side="right"
    width={190}
    life={
      <Firelight flame="watch">
        <Grin x={82} width={17.4} />
      </Firelight>
    }
  >
    <Shine x={82} y={-3} r={62} flat={0.23} />
    <Turf
      lamp={82}
      tone="turf-far"
      crest={[
        [0, 1],
        [40, -2],
        [92, -3],
        [150, -1.4],
        [190, 1],
      ]}
    />
    <Gourd x={82} base={0} width={17.4} grin="dim" />
    <Gourd x={95.5} base={0} width={9.5} tone="ghost" />
  </Stand>
);

/** The ground before it. */
const Verge = () => (
  <Stand side="right" width={190}>
    <Turf
      lamp={82}
      crest={[
        [10, 1],
        [60, -1.2],
        [110, -1.2],
        [176, 1],
      ]}
      weeds={tuft(70, 5) + tuft(108, 4)}
    />
    <Fallen
      leaves={[
        ["brick", 52, -1.6, 36],
        ["amber", 128, -1.5, -30],
      ]}
    />
  </Stand>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Halo flame="watch" width={150} />
      <Watch />
      <Verge />
    </Rim>
  </>
);

export const ComposerHang = () => (
  <Hang className={PAPER}>
    <Pool flame="watch" width={150} />
  </Hang>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--halloween-tint)"
    line="var(--halloween-line)"
  />
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={120}>
      <Turf
        tone="turf-far"
        crest={[
          [0, 1],
          [22, -2],
          [60, -2],
          [120, 1],
        ]}
      />
      <Stone x={17} base={-0.5} width={6.4} height={6.2} lean={-0.9} />
      <Turf
        crest={[
          [2, 1],
          [34, -1],
          [110, 1],
        ]}
        weeds={tuft(26, 4, -0.5)}
      />
      <Fallen leaves={[["amber", 46, -1.5, 32]]} />
    </Stand>
  </Rim>
);

/** A round of night paper, cut like the hem of a bat's wing. */
const night = (() => {
  const points = 9;
  const place = (index: number, r: number) => {
    const angle = ((index / points) * 2 - 0.5) * Math.PI;
    return at(13.4 + Math.cos(angle) * r, 13.2 + Math.sin(angle) * r);
  };
  const hollows = Array.from(
    { length: points },
    (_, index) => `Q${place(index + 0.5, 9.8)} ${place(index + 1, 13)}`,
  );
  return `M${place(0, 13)}${hollows.join("")}Z`;
})();

export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Cast step={2}>
      <Sheet tone="badge" d={night} />
    </Cast>
    <Shine x={13.4} y={15} r={11.5} flat={0.9} />
    <Gourd x={13.4} base={21.6} width={19} grin="fire" />
  </Emblem>
);

const strands =
  "M1.5 1.5L11.2 2.7M1.5 1.5L8.2 7.7M1.5 1.5L2.5 11.2" +
  "M11.2 2.7Q9 5 8.2 7.7Q5 8.7 2.5 11.2M7.2 2.2Q6 3.7 5.7 5.3Q3.9 5.9 2.1 7.2";

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Line tone="web" width={0.45} d={strands} />
    <Cast step={1}>
      <Sheet
        tone="turf"
        edge={0.3}
        d={hill(
          [
            [-1, 32.2],
            [12, 31.4],
            [24, 30.2],
            [37.5, 28.8],
          ],
          37,
        )}
      />
    </Cast>
    <Gourd x={27.5} base={32} width={9.5} />
  </Mat>
);
