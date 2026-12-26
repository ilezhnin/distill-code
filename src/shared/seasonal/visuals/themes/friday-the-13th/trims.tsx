// The small paper on the app's edges: the fence with its thirteen slats, the cat and an
// umbrella on the chat, crooked roofs on the sidebar, the street lamp in small on the
// composer, the pin of the toast and the avatar.
import {
  Cast,
  cut,
  disc,
  Emblem,
  Firelight,
  Fold,
  fence,
  Glow,
  Hang,
  Hanging,
  hill,
  Line,
  Mat,
  Paper,
  Pivot,
  type Point,
  polygon,
  Rim,
  Sheet,
  Smoke,
  Stand,
  ToastTint,
} from "../../kit";
import { SmallCat } from "./cat";
import { Beam, Bloom, Halo } from "./light";
import { horseshoe, ladder, shard, smallLamp, umbrella, wisps } from "./shapes";

const PAPER = "friday-paper";

/** The street on an edge: its foot fills the last row, and both ends run out flat. */
const Street = ({ crest }: { crest: readonly Point[] }) => (
  <Cast step={1}>
    <Sheet tone="kerb" d={hill(crest, 1)} />
  </Cast>
);

type SmallLamp = ReturnType<typeof smallLamp>;
const LampLight = ({
  lamp: { light, pool },
  share,
}: {
  lamp: SmallLamp;
  /** Of the whole light, see light.tsx. */
  share?: number;
}) => (
  <>
    <Bloom color="var(--friday-beam)" share={share} {...pool} />
    <Beam
      color="var(--friday-amber)"
      end="var(--friday-brass)"
      from={0.4}
      to={0.22}
      share={share}
      corners={light}
    />
  </>
);
const LampPost = ({ lamp: { post, head, bulb } }: { lamp: SmallLamp }) => (
  <>
    <Cast step={1}>
      <Sheet tone="iron" d={post} />
      <Sheet tone="mouth" edge={0} d={head.mouth} />
      <Fold tone="hood" {...head.skin} />
    </Cast>
    <Sheet tone="bulb" edge={0} d={bulb} />
  </>
);

interface HouseProps {
  x: number;
  wide: number;
  high: number;
  lean: number;
  chimney?: boolean;
  /** Its window is lit, and the light lies in a Firelight above it. */
  lit?: boolean;
}
const eavesOf = ({ high }: HouseProps) => -high * 0.56;
/** `less` is what lies under a light: smaller, or it had a dark ring. */
const windowOf = (house: HouseProps, less = 0) => {
  const { x, wide, lean } = house;
  const [wx, wy] = [x + wide * 0.3 + lean * 0.2, eavesOf(house) * 0.86];
  return polygon([
    [wx + less, wy + less],
    [wx + wide * 0.36 - less, wy - 0.4 + less],
    [wx + wide * 0.36 - less, wy + 3.8 - less],
    [wx + less, wy + 4 - less],
  ]);
};
/** A narrow house that leans. */
function House(house: HouseProps) {
  const { x, wide, high, lean, chimney, lit } = house;
  const eaves = eavesOf(house);
  const side = x + wide * (lean > 0 ? 0.12 : 0.62);
  return (
    <Cast step={1}>
      {chimney && (
        <Sheet
          tone="roof"
          d={polygon([
            [side + lean * 0.4, eaves],
            [side + lean * 0.5, -high - 1.2],
            [side + lean * 0.5 + 2.4, -high - 0.8],
            [side + lean * 0.4 + 2.4, eaves],
          ])}
        />
      )}
      <Sheet
        tone="wall"
        d={polygon([
          [x + 0.6, 1],
          [x + lean * 0.3, eaves],
          [x + wide / 2 + lean * 0.8, -high * 0.9],
          [x + wide + lean * 0.3, eaves],
          [x + wide - 0.6, 1],
        ])}
      />
      <Sheet
        tone={lit ? "pane-low" : "shut"}
        edge={0}
        d={windowOf(house, lit ? 0.4 : 0)}
      />
      <Sheet
        tone="roof"
        d={polygon([
          [x + lean * 0.3 - 1.8, eaves + 1.6],
          [x + wide / 2 + lean, -high],
          [x + wide + lean * 0.3 + 1.8, eaves + 1.2],
          [x + wide + lean * 0.3, eaves + 1.9],
          [x + wide / 2 + lean * 0.9, -high + 3],
          [x + lean * 0.3, eaves + 2.3],
        ])}
      />
    </Cast>
  );
}

/** Here somebody is still up. */
const AWAKE = { x: 34, wide: 11, high: 17.4, lean: -1.6, lit: true };

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={206}
      life={
        <>
          <Firelight room="roofs">
            <Paper viewBox="36 -10 6 8">
              <Sheet tone="pane" edge={0} d={windowOf(AWAKE)} />
            </Paper>
          </Firelight>
          <Smoke
            tone="wisp"
            x={53.7}
            y={-13.5}
            rise={0.47}
            drift={13}
            size={2.4}
          />
          <Smoke
            tone="wisp"
            x={111.7}
            y={-12.6}
            rise={0.8}
            drift={16}
            size={3}
          />
        </>
      }
    >
      <Street
        crest={[
          [0, 1],
          [22, -1.8],
          [90, -2.4],
          [150, -1.4],
          [206, 1],
        ]}
      />
      <House x={18} wide={12} high={14} lean={2} />
      <House {...AWAKE} />
      <House x={50} wide={15} high={13.4} lean={1.4} chimney />
      <House x={72} wide={11} high={16} lean={2.2} />
      <House x={104} wide={12} high={12} lean={-1.8} chimney />
      <Cast step={1}>
        <Sheet
          tone="fume"
          d={wisps([84, 160, -3.4, 5], [112, 200, 0.4, 4.4])}
        />
      </Cast>
    </Stand>
    <Stand side="right" width={150}>
      <Street
        crest={[
          [0, 1],
          [40, -1.6],
          [104, -2],
          [150, 1],
        ]}
      />
      <Cast step={1}>
        <Sheet
          tone="iron"
          d={polygon(
            [
              [106, 0],
              [107, -4.2],
              [113, -5],
              [116, 0],
            ],
            1.6,
          )}
        />
        <LyingLadder />
      </Cast>
    </Stand>
  </Rim>
);

const lying = ladder({
  x: 36,
  base: -4.4,
  length: 78,
  width: 6.4,
  lean: -86,
  rungs: 13,
  rail: 1.5,
});
const LyingLadder = () => <Sheet tone="wood" d={lying.rungs + lying.rails} />;

const slats = fence({
  from: 66,
  to: 178,
  base: 0.4,
  height: 14,
  step: 9.3,
  slat: 3.4,
  wild: 1,
  seed: "friday",
});
const open = umbrella(34, -1, 9.2);
/** A signpost that has no idea either. */
const post = polygon([
  [28.6, 1],
  [27, -16.6],
  [29, -17.2],
  [31, 1],
]);
const arrows =
  polygon([
    [19, -13.6],
    [22, -16],
    [36.4, -15],
    [36, -10.8],
    [21.6, -11.4],
  ]) +
  polygon([
    [23.4, -9],
    [38, -8.6],
    [41, -6],
    [37.6, -4],
    [23.4, -4.8],
  ]);

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={330}
      life={
        <Pivot x={0} y={0} className="friday-drift">
          <Paper viewBox="160 -10 134 11">
            <Cast step={1}>
              <Sheet
                tone="fume"
                d={wisps([164, 244, -2.8, 5], [190, 290, 0.4, 4.6])}
              />
            </Cast>
          </Paper>
        </Pivot>
      }
    >
      <Street
        crest={[
          [0, 1],
          [20, -2],
          [120, -2.4],
          [220, -1.8],
          [326, 1],
        ]}
      />
      {/* Fog in the light of a street lamp, or the cat is lost in the dark. */}
      <Cast step={1}>
        <Sheet
          tone="lit-fume"
          lamp={[142, -8, 50]}
          d={wisps([82, 218, 0.6, 14])}
        />
      </Cast>
      <Cast step={1}>
        <Sheet tone="slat-rim" d={slats} />
      </Cast>
      <g className="friday-watch">
        <SmallCat x={138} y={0.8} size={0.27} look={-12} edge={2} />
      </g>
      <Cast step={1}>
        <Line tone="iron" width={1.3} d={open.stick} />
        <Sheet tone="iron" edge={0} d={open.spike} />
        <Fold tone="ribbon" {...open.canopy} />
      </Cast>
    </Stand>
    {/* It ends before the ribbon of the mirror, which hangs from the bare edge. */}
    <Stand side="right" width={150}>
      <Street
        crest={[
          [0, 1],
          [16, -1.6],
          [40, -2.2],
          [80, 1],
        ]}
      />
      <Cast step={1}>
        <Sheet tone="wood" d={post} />
        <Sheet tone="wood" d={arrows} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="fume" d={wisps([33, 76, -1.4, 3.6])} />
      </Cast>
    </Stand>
  </Rim>
);

const shoe = horseshoe({ y: 8, r: 6.8, turn: 180 });
/** The hand mirror in small, for a window that has no room for the large one. */
const mirror = (() => {
  const [rx, ry, y] = [3.9, 4.6, 10.8];
  const hit: Point = [0.9, 9.4];
  const onRim = (degrees: number): Point => {
    const angle = (degrees * Math.PI) / 180;
    return [Math.cos(angle) * rx, y + Math.sin(angle) * ry];
  };
  /** Between two cracks: from, to, and what the piece shows. */
  const pieces = [
    [-110, 10, "glass2"],
    [10, 104, "spark"],
    [104, 178, "glass1"],
    [178, 250, "spark"],
  ] as const;
  return {
    frame:
      polygon([
        [-0.9, 2.6],
        [0.9, 2.6],
        [1.4, 6.2],
        [-1.4, 6.2],
      ]) + cut(disc(0, y, rx + 0.9, ry + 0.9), disc(0, y, rx, ry)),
    back: disc(0, y, rx + 0.4, ry + 0.4),
    pieces: pieces.map(([from, to, tone]) => {
      const arc = [0, 1, 2, 3].map((step) =>
        onRim(from + ((to - from) * step) / 3),
      );
      return { tone, d: polygon(shard([hit, ...arc], 0.4).points) };
    }),
    bow: {
      lit: "M0 2.4C-1.4.2-4.2-.3-4.3 1.5C-4.3 3.5-1.6 3.8 0 2.4Z",
      shade: "M0 2.4C1.4.2 4.2-.3 4.3 1.5C4.3 3.5 1.6 3.8 0 2.4Z",
    },
  };
})();

export const ChatHang = () => (
  <Hang className={PAPER}>
    <Hanging x={86} y={0.1} thread={0} swing={8} sway={5.2}>
      <Paper viewBox="-9 -1 20 17">
        <Cast step={2}>
          <Fold tone="shoe" {...shoe.iron} />
        </Cast>
        <Sheet tone="nail" edge={0} d={shoe.nails} />
        <Sheet tone="silver" edge={0.2} d={disc(0, 1.8, 1.3)} />
      </Paper>
    </Hanging>
    <Hanging x={168} y={0.15} thread={0} swing={6} sway={4.4}>
      <Paper viewBox="-8 -1 18 17">
        <Sheet tone="back" edge={0} d={mirror.back} />
        {mirror.pieces.map(({ tone, d }) => (
          <Sheet key={d} tone={tone} edge={0} d={d} />
        ))}
        <Cast step={2}>
          <Sheet tone="silver" d={mirror.frame} />
        </Cast>
        <Cast step={1}>
          <Fold tone="ribbon" {...mirror.bow} edge={0.3} />
        </Cast>
      </Paper>
    </Hanging>
  </Hang>
);

/** Planks of an old fence: `[x, height, lean]`. The last one hangs on one nail. */
const PLANKS = [
  [17, 11.4, 0.4],
  [24.6, 16.8, -0.5],
  [32.4, 14.2, 0.5],
] as const;
const plank = ([x, high, lean]: (typeof PLANKS)[number]) =>
  polygon(
    [
      [x, 1],
      [x + lean, -high + 3],
      [x + lean + 3.4, -high],
      [x + lean + 6.8, -high + 2.6],
      [x + 6.8, 1],
    ],
    0.5,
  );
const planks = PLANKS.map(plank).join("");
const slipped = polygon(
  [
    [45, 1],
    [40, -10.6],
    [41.8, -14.2],
    [46, -13.6],
    [51, -0.6],
  ],
  0.5,
);
const rails =
  polygon([
    [15.4, -9.4],
    [46, -10.8],
    [46, -8.6],
    [15.4, -7.2],
  ]) +
  polygon([
    [15.4, -4.6],
    [48.6, -5],
    [48.6, -2.8],
    [15.4, -2.4],
  ]);
const nails = PLANKS.flatMap(([x, , lean]) => [
  disc(x + 3.4 + lean * 0.7, -9, 0.6),
  disc(x + 3.4 + lean * 0.2, -3.7, 0.6),
]).join("");
/** Beside the one nail of the last plank, on a whole pixel of every screen. */
const NAIL = { x: 44, y: -11 };
const SlippedPlank = () => (
  <Hanging {...NAIL} thread={0} swing={5} sway={6.6}>
    <Paper viewBox={`${38 - NAIL.x} ${-17 - NAIL.y} 16 20`}>
      <g transform={`translate(${-NAIL.x} ${-NAIL.y})`}>
        <Cast step={1}>
          <Sheet tone="board" d={slipped} />
        </Cast>
        <Sheet tone="nail" edge={0} d={disc(43.4, -10.2, 0.6)} />
      </g>
    </Paper>
  </Hanging>
);
const wingLamp = smallLamp(6.4, 0, 23.4);
/** How much of its light wavers. */
const LIVELY = 0.6;

/** The left wing of the composer. The cat of the scenes comes out from behind it. A
 * narrow window has no room for the picture, so its lamp stands here once more. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <span className="friday-halo">
      <Glow
        color="var(--friday-brass)"
        x={0}
        y={0}
        size={[36, 25]}
        strength={0.45}
        pulse="breath"
      />
    </span>
    <Stand
      width={300}
      life={
        <>
          <SlippedPlank />
          <Firelight flame="wing">
            <Paper viewBox="0 -25 34 26">
              <LampLight lamp={wingLamp} share={LIVELY} />
            </Paper>
          </Firelight>
        </>
      }
    >
      {/* It fades before the slot ends, 25 px above the edge and at its left end. */}
      <Halo x={18} y={-12} r={[22, 13]} />
      <Street
        crest={[
          [0, 1],
          [14, -2.2],
          [90, -2.4],
          [180, -1.4],
          [298, 1],
        ]}
      />
      <Sheet tone="board-far" edge={0.3} d={rails} />
      <Cast step={1}>
        <Sheet tone="board" d={planks} />
      </Cast>
      <Sheet tone="nail" edge={0} d={nails} />
      <LampLight lamp={wingLamp} share={1 - LIVELY} />
    </Stand>
    <Stand width={300}>
      <LampPost lamp={wingLamp} />
    </Stand>
  </Rim>
);

/** The salt cellar around the place where its cap meets the glass. */
const cellar = {
  glass: polygon(
    [
      [-1, -8.6],
      [12.4, -10.6],
      [13.4, -0.6],
      [-1, -1],
    ],
    1.3,
  ),
  filled: polygon(
    [
      [0, -4.8],
      [12.2, -6],
      [12.6, -1.4],
      [0, -1.6],
    ],
    0.7,
  ),
  cap:
    "M-2.6-9C-7.2-8.8-9-6.2-8.8-4.8C-8.8-2.8-6.8-.8-2.8-.8Z" +
    polygon(
      [
        [-3, -9.6],
        [-0.6, -9.6],
        [-0.6, -0.2],
        [-3, -0.4],
      ],
      0.6,
    ),
  holes:
    disc(-6.4, -6.6, 0.55) + disc(-7.2, -4.4, 0.55) + disc(-5.4, -4.8, 0.55),
};
/** What was in it, and some that went further. */
const salt = hill(
  [
    [-28, 1],
    [-18, -0.8],
    [-12, -3.4],
    [-8, -3.8],
    [-4, -1.6],
    [1, 1],
  ],
  1,
);
const grains = [
  [-33, 0.1],
  [-28.6, -0.7],
  [-39, 0.3],
  [-22.6, -2.2],
]
  .map(([x, y]) => disc(x, y, 0.8))
  .join("");

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand side="right" width={240}>
        <Street
          crest={[
            [30, 1],
            [110, -1.2],
            [180, -1.8],
            [240, 1],
          ]}
        />
        <g transform="translate(204 0)">
          <Cast step={1}>
            <Sheet tone="cellar" d={cellar.glass} />
            <Sheet tone="salt" edge={0} d={cellar.filled} />
            <Sheet tone="silver" d={cellar.cap} />
            <Sheet tone="nail" edge={0} d={cellar.holes} />
          </Cast>
          <Cast step={2}>
            <Sheet tone="salt" d={salt} />
            <Sheet tone="salt" edge={0} d={grains} />
          </Cast>
        </g>
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--friday-tint)"
    line="var(--friday-line)"
  />
);

const few = fence({
  from: 18,
  to: 47,
  base: 0.4,
  height: 8.6,
  step: 7,
  slat: 2.6,
  wild: 1,
  seed: "toast",
});

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={132}>
      <Street
        crest={[
          [0, 1],
          [16, -1.4],
          [70, -1.4],
          [132, 1],
        ]}
      />
      <Cast step={1}>
        <Sheet tone="slat-rim" d={few} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="fume" d={wisps([40, 96, -2.6, 4], [62, 126, 0.4, 3.8])} />
      </Cast>
    </Stand>
  </Rim>
);

/** The lamp of the picture and who sits below it, as a pin. */
export const ToastEmblem = () => {
  const { post: pole, head, bulb } = smallLamp(6.6, 24, 22.6, 1.25);
  const [bx, by] = head.middle;
  return (
    <Emblem className={PAPER}>
      {/* Small enough that the slot does not cut its shadow. */}
      <g transform="translate(0.9 0.7) scale(0.93)">
        <Cast step={1}>
          <Sheet tone="night" d={disc(14, 14, 13.2)} />
        </Cast>
        <Sheet
          tone="ray-pin"
          edge={0}
          d={polygon([
            head.left,
            head.right,
            [bx + 6.4, 21.4],
            [bx - 8.4, 21.4],
          ])}
        />
        <Sheet
          tone="fume"
          edge={0}
          d="M2.46 20.4H25.54A13.2 13.2 0 0 1 2.46 20.4Z"
        />
        <Sheet tone="iron" edge={0.3} d={pole} />
        <Cast step={1}>
          <Sheet tone="mouth" edge={0} d={head.mouth} />
          <Fold tone="hood" edge={0.3} {...head.skin} />
        </Cast>
        <Sheet tone="bulb" edge={0} d={bulb} />
        <SmallCat x={bx - 1} y={by + 15.4} size={0.16} />
      </g>
    </Emblem>
  );
};

/** A crack runs through the mat, and the lamp stands in its fog. */
const crack = polygon([
  [22.4, -1],
  [24, 1.6],
  [27.6, 1.2],
  [29.4, 4],
  [33.4, 4.6],
  [34.4, 8.4],
  [37, 10],
  [37, 11.2],
  [33.6, 9.2],
  [32.6, 5.6],
  [28.8, 4.9],
  [27.2, 2.2],
  [23.4, 2.6],
  [21, -1],
]);

const matLamp = smallLamp(5.4, 32.4, 13);
export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Sheet tone="crack" edge={0.3} d={crack} />
    <Halo x={9.5} y={25} r={[15, 10]} />
    <Cast step={1}>
      <Sheet
        tone="fume"
        d={hill(
          [
            [-1, 31.4],
            [9, 30.4],
            [20, 32.6],
            [37, 33.6],
          ],
          37,
        )}
      />
    </Cast>
    <LampLight lamp={matLamp} />
    <LampPost lamp={matLamp} />
  </Mat>
);
