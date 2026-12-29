// Trim of the app's own edges: a garden with a lit tea house on the sidebar, a fallen
// twig before the low moon on the chat, twigs that hang from its edge, and a weeping
// cherry and a paper lantern on the composer.
import {
  Cast,
  disc,
  Emblem,
  Firelight,
  Flame,
  Fold,
  Glow,
  Hang,
  Hanging,
  hill,
  join,
  Line,
  leaf,
  Mat,
  Paper,
  Pivot,
  type Point,
  polygon,
  Rim,
  Sheet,
  Stand,
  stone,
  ToastTint,
} from "../../kit";
import { GlobeArt } from "./chime";
import {
  bud,
  cherry,
  cherryPetal,
  floret,
  heart,
  type Limb,
  lying,
  mist,
  stamens,
  wood,
} from "./cuts";
import { WeepingTwigs, Weeper } from "./flowers";
import { TeaHouse, TeaHouseLight } from "./house";
import { Warmth } from "./light";

const PAPER = "sakura-paper";

/** Low ground that runs out to both sides. */
const Moss = ({
  tone = "bank",
  crest,
}: {
  tone?: string;
  crest: readonly Point[];
}) => (
  <Cast step={1}>
    <Sheet tone={tone} d={hill(crest, 1)} />
  </Cast>
);

/** Petals that lie along an edge, a few, in small heaps: one by one they would read as
 * a dashed line. Each place is the middle of a petal, 1.2 px above what it lies on. */
const Fallen = ({
  seed,
  places,
}: {
  seed: string;
  places: readonly Point[];
}) => (
  <Cast step={1}>
    <Fold
      tone="petal"
      edge={0.2}
      {...lying(seed, places.length, [5, 7.2], (_, index) => places[index])}
    />
  </Cast>
);

/** A blossom of trim, 4 to 7 px in radius. */
const Small = ({
  x,
  y,
  r,
  turn = 0,
  tone = "bloom",
  away,
  flat,
}: {
  x: number;
  y: number;
  r: number;
  turn?: number;
  tone?: string;
  away?: number;
  flat?: number;
}) => {
  const flower = { x, y, r, turn, away, flat };
  return (
    <Cast step={1}>
      <Fold tone={tone} edge={0.35} {...cherry(flower)} />
      <Sheet tone="heart" edge={0} d={heart(flower)} />
      {r > 4.6 && (
        <Sheet tone="pollen" edge={0} d={stamens(flower, 6).grains} />
      )}
    </Cast>
  );
};

type Grown = readonly [
  share: number,
  up: number,
  r: number,
  turn: number,
  tone?: string,
];

/** A twig that has come down and lies along an edge, with what still grows on it. */
function Twig({
  limb,
  side = [],
  flowers,
  buds = [],
  leaves = [],
}: {
  limb: Limb;
  side?: readonly Limb[];
  flowers: readonly Grown[];
  /** `[share, turn, length]` */
  buds?: readonly (readonly [number, number, number])[];
  leaves?: readonly (readonly [number, number, number])[];
}) {
  const main = wood(limb);
  const all = [main, ...side.map(wood)];
  const foot = main.at(0);
  const shut = buds.map(([share, turn, length]) =>
    bud({ ...main.at(share), turn, length }),
  );
  return (
    <>
      <Cast step={1}>
        <Sheet tone="bark" edge={0.4} d={all.map(({ d }) => d).join("")} />
        <Sheet
          tone="bark-under"
          edge={0}
          d={all.map(({ under }) => under).join("")}
        />
        <Sheet
          tone="heartwood"
          edge={0.2}
          d={disc(foot.x, foot.y, limb.thick * 0.24, limb.thick * 0.56)}
        />
        {leaves.length > 0 && (
          <Fold
            tone="sprout"
            edge={0.3}
            {...join(
              ...leaves.map(([share, turn, length]) =>
                leaf({ ...main.at(share), turn, length, width: length * 0.44 }),
              ),
            )}
          />
        )}
        <Fold
          tone="bud"
          edge={0.3}
          {...join(...shut.map(({ petals }) => petals))}
        />
        <Sheet tone="cup" edge={0} d={shut.map(({ cup }) => cup).join("")} />
      </Cast>
      {flowers.map(([share, up, r, turn, tone]) => {
        const { x, y } = main.at(share);
        return (
          <Small key={share} x={x} y={y - up} r={r} turn={turn} tone={tone} />
        );
      })}
    </>
  );
}

const PATH = [
  [100, 9],
  [113, 7],
  [124, 8],
  [135, 6],
] as const;

/** The light around a lamp of the rims. It is flat: their slots end 18 px above the
 * edge, on the composer 26. */
const Halo = ({
  size,
  color = "var(--sakura-lantern)",
  strength = 0.9,
  pulse,
}: {
  size: readonly [number, number];
  color?: string;
  strength?: number;
  /** Without it the light rests, or follows the flame that it belongs to. */
  pulse?: "breath";
}) => (
  <Glow
    color={color}
    x={0}
    y={0}
    size={size}
    strength={strength}
    pulse={pulse}
  />
);

const GATE = {
  x: 30,
  base: 0,
  width: 34,
  height: 16,
  r: 1.75,
  hang: 0.8,
  seed: "gate",
  step: 1,
} as const;
const FAR_GATE = {
  x: 72,
  base: 0,
  width: 28,
  height: 16,
  r: 1.7,
  hang: 0.7,
  seed: "far gate",
  step: 1,
} as const;
const HOUSE = { x: 69, base: 0 } as const;

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Pivot x={69} y={3}>
      <Halo size={[96, 26]} />
    </Pivot>
    <Stand
      width={230}
      life={
        <>
          <WeepingTwigs {...GATE} together={4} swing={6} sway={13.5} />
          <TeaHouseLight {...HOUSE} />
        </>
      }
    >
      <Moss
        tone="bank-far"
        crest={[
          [2, 1],
          [16, -2.8],
          [44, -4],
          [86, -3],
          [130, -1.8],
          [180, 1],
        ]}
      />
      <Weeper {...GATE} />
      <TeaHouse {...HOUSE} />
      <Moss
        crest={[
          [6, 1],
          [26, -1.6],
          [54, -1],
          [92, -1.4],
          [140, -0.8],
          [196, 1],
        ]}
      />
      <Cast step={1}>
        <Fold
          tone="stone"
          edge={0.3}
          {...join(
            ...PATH.map(([x, width]) =>
              stone({ x, base: 0.6, width, height: 2.6, seed: `path${x}` }),
            ),
          )}
        />
      </Cast>
      <Fallen
        seed="garden"
        places={[
          [9, -1.3],
          [17, -2.4],
          [21.5, -1.6],
          [44, -2],
          [147, -1.5],
          [152, -1.3],
        ]}
      />
    </Stand>
    <Stand
      side="right"
      width={120}
      life={<WeepingTwigs {...FAR_GATE} together={4} swing={6} sway={13.5} />}
    >
      <Moss
        crest={[
          [6, 1],
          [36, -1.8],
          [70, -2.8],
          [100, -1.4],
          [118, 1],
        ]}
      />
      <Weeper {...FAR_GATE} />
      <Fallen
        seed="gate petals"
        places={[
          [44, -2.6],
          [85, -2.8],
          [89.5, -2],
        ]}
      />
    </Stand>
  </Rim>
);

/** Where the bough stands in the panel's left corner, theme.css moves this on to lie
 * beyond it. In a smaller panel the lone chime hangs from its thick end. */
const FALLEN = "sakura-fallen";

/** The picture of this occasion in small: the moon behind the twig. theme.css shows it
 * where the panel has no room for the large one. */
const LowMoon = () => (
  <Pivot x={102} y={8} className="sakura-low-moon">
    <Halo size={[176, 38]} color="var(--sakura-halo)" pulse="breath" />
    <Paper viewBox="-24 -17 48 18">
      <Cast step={1}>
        <Sheet tone="moon" d={disc(0, -3, 13.6)} lamp={[-4, -8, 20]} />
        <Sheet
          tone="mare"
          edge={0}
          d={disc(-5.4, -6.4, 3.2, 2.2) + disc(0.8, -11.6, 1.9, 1.4)}
        />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="mist"
          edge={0.3}
          d={mist([
            [-23, -1, -3.8, 2.4],
            [-15, 22, -0.8, 3.6],
          ])}
        />
      </Cast>
    </Paper>
  </Pivot>
);

/** The thin end of that twig. It sticks up from the edge, so it nods. */
const TIP: Parameters<typeof Twig>[0] = {
  limb: {
    thick: 1.45,
    thin: 0.9,
    line: [
      [-2, 0.2],
      [0, 0],
      [16, -1.6],
      [34, -3.6],
    ],
  },
  buds: [
    [0.15, 24, 5],
    [1, 72, 5],
  ],
  flowers: [[0.52, 1.4, 4.8, 16]],
};

export const ChatRim = () => (
  <Rim className={PAPER}>
    <LowMoon />
    <Stand
      width={640}
      life={
        <span className={FALLEN}>
          <Hanging x={184} y={-6} thread={0} swing={-2.2} sway={2.4}>
            <Paper viewBox="-3 -12 42 16">
              <Twig {...TIP} />
            </Paper>
          </Hanging>
        </span>
      }
    >
      <g className={FALLEN}>
        <Twig
          limb={{
            thick: 4.4,
            thin: 1.45,
            knots: [0.356, 0.652],
            line: [
              [2, -1.2],
              [40, -3.2],
              [78, -2.2],
              [112, -4.8],
              [150, -3.4],
              [184, -6],
            ],
          }}
          side={[
            {
              thick: 2,
              thin: 0.7,
              line: [
                [78, -2.6],
                [92, -8],
                [108, -12.2],
                [122, -13.2],
              ],
            },
          ]}
          leaves={[
            [0.118, -50, 9],
            [0.39, -42, 8.4],
            [0.925, -30, 8],
          ]}
          buds={[
            [0.237, 30, 5.6],
            [0.83, 20, 5.4],
          ]}
          flowers={[
            [0.154, 3, 6.2, 10, "bloom-mid"],
            [0.213, 2.4, 7, 40],
            [0.498, 4, 5.4, 20, "bloom-mid"],
            [0.735, 2.8, 7.2, 4],
            [0.794, 4.4, 5, 30, "bloom-mid"],
          ]}
        />
        <Small x={122} y={-12.8} r={4.6} turn={24} />
        <Fallen
          seed="twig"
          places={[
            [166, -1.2],
            [171, -1.7],
            [198, -1.2],
            [237, -1.2],
          ]}
        />
      </g>
    </Stand>
    <Stand side="right" width={150}>
      <Twig
        limb={{
          thick: 2.8,
          thin: 0.7,
          line: [
            [140, -1.2],
            [112, -2.4],
            [86, -4.2],
            [60, -8],
          ],
        }}
        leaves={[[0.3, -40, 7]]}
        buds={[
          [0.72, -10, 4.8],
          [1, -56, 4.8],
        ]}
        flowers={[
          [0.2, 2, 5.6, 20],
          [0.52, 2.6, 4.8, 0, "bloom-mid"],
        ]}
      />
      <Fallen
        seed="answer"
        places={[
          [20, -1.2],
          [47, -1.6],
          [51.5, -1.2],
        ]}
      />
    </Stand>
  </Rim>
);

/** Weeping twigs over the edge, `[x, length, seed]`. The first three have the wind, and
 * how far each of them sways. */
const SWAYS = [5.4, 6.8, 8.6] as const;
const HUNG = [
  [47, 15.4, "h1"],
  [141, 12, "h2"],
  [58, 9, "h3"],
  [28, 7.4, "h4"],
  [155, 7.6, "h5"],
  [204, 9.4, "h6"],
] as const;

function HungTwig({ length, seed }: { length: number; seed: string }) {
  const limb = wood({
    thick: 1.1,
    thin: 0.5,
    line: [
      [0, -1],
      [0.8, length * 0.45],
      [-0.4, length - 3],
    ],
  });
  const dots = [0.34, 0.62, 0.9].map((share, index) => {
    const { x, y } = limb.at(share);
    return floret(
      x + (index % 2 ? 1.5 : -1.5),
      y,
      2.9 - index * 0.45,
      seed.length * 20 + index * 31,
    );
  });
  const shut = bud({ ...limb.at(1), turn: 180, length: 3.6 });
  return (
    <Cast step={1}>
      <Sheet tone="bark" edge={0} d={limb.d} />
      <Fold tone="bud" edge={0} {...shut.petals} />
      <Sheet tone="bloom-mid" edge={0.3} d={dots[1]} />
      <Sheet tone="bloom" edge={0.3} d={dots[0] + dots[2]} />
    </Cast>
  );
}

/** The glass chime for a panel in which it hangs nowhere else. */
const LittleChime = () => (
  <span className="sakura-little-chime">
    <Hanging x={15} thread={1} swing={6} sway={8.4}>
      {/* The paper strip catches more of the wind than the glass. */}
      <Hanging x={0} y={8.6} thread={0} swing={7} sway={6}>
        <Paper viewBox="-3 0 6 7">
          <Cast step={1}>
            <Sheet
              tone="bloom-mid"
              edge={0.3}
              d={polygon([
                [-1.7, 0],
                [1.7, 0],
                [1.7, 6],
                [0, 5],
                [-1.7, 6],
              ])}
            />
            <Sheet
              tone="bead"
              edge={0}
              d={polygon([
                [-1.7, 3.4],
                [1.7, 2.4],
                [1.7, 6],
                [0, 5],
                [-1.7, 6],
              ])}
            />
          </Cast>
        </Paper>
      </Hanging>
      <Paper viewBox="-7 -1 14 12">
        <GlobeArt size={9} />
      </Paper>
    </Hanging>
  </span>
);

export const ChatHang = () => (
  <Hang className={PAPER}>
    <LittleChime />
    <Paper viewBox="0 0 600 16">
      <g className={FALLEN}>
        {HUNG.slice(SWAYS.length).map(([x, length, seed]) => (
          <g key={seed} transform={`translate(${x} 0)`}>
            <HungTwig length={length} seed={seed} />
          </g>
        ))}
      </g>
    </Paper>
    <span className={FALLEN}>
      {HUNG.slice(0, SWAYS.length).map(([x, length, seed], index) => (
        <Hanging key={seed} x={x} thread={0} swing={5} sway={SWAYS[index]}>
          <Paper viewBox="-6 0 12 16">
            <HungTwig length={length} seed={seed} />
          </Paper>
        </Hanging>
      ))}
    </span>
  </Hang>
);

const WING = {
  x: 24,
  base: -1,
  width: 42,
  height: 22.4,
  r: 2.1,
  hang: 0.8,
  seed: "wing",
  step: 1,
} as const;

/** The left wing of the composer. The scenes draw it once more in front of their
 * puppets, so it brings its own colours. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand width={300} life={<WeepingTwigs {...WING} swing={6} sway={11.5} />}>
      <Moss
        crest={[
          [0, 1],
          [12, -2.6],
          [34, -3],
          [70, -1.8],
          [120, -1.2],
          [176, 1],
        ]}
      />
      <Weeper {...WING} />
      <Fallen
        seed="wing petals"
        places={[
          [5, -1.6],
          [18, -3],
          [29, -2.2],
          [33.5, -1.6],
          [51, -3],
          [94, -2],
          [98.5, -2.9],
          [103, -1.9],
          [134, -1.8],
        ]}
      />
    </Stand>
  </Rim>
);

const LANTERN = { x: 150, base: 1.4 } as const;

/** A paper lantern on its post, as they stand along the paths while the cherries
 * bloom. Its paper is dark enough for the flame in it to show. */
function PathLantern({ x, base }: { x: number; base: number }) {
  const p = (dx: number, up: number): Point => [x + dx, base - up];
  const plate = (half: number, foot: number, top: number, slope = 0) =>
    polygon([
      p(-half, foot),
      p(-half + slope, top),
      p(half - slope, top),
      p(half, foot),
    ]);
  return (
    <Cast step={1}>
      <Sheet
        tone="bark"
        edge={0.3}
        d={plate(0.75, -1, 10.6) + plate(2.8, 0, 1.1, 0.8)}
      />
      <Fold
        tone="amber"
        edge={0}
        lit={polygon([
          p(-2.9, 10.4),
          p(-4.5, 17.6),
          p(0.7, 17.6),
          p(0.5, 10.4),
        ])}
        shade={polygon([
          p(0.5, 10.4),
          p(0.7, 17.6),
          p(4.5, 17.6),
          p(2.9, 10.4),
        ])}
      />
      <Sheet
        tone="roof"
        edge={0.3}
        d={
          plate(3.6, 9.8, 10.8) +
          plate(5.8, 17.2, 18.6, 0.9) +
          plate(3.2, 18.4, 19.8, 1.2) +
          disc(x, base - 20.6, 0.9)
        }
      />
    </Cast>
  );
}

/** The flame in it, and before the flame the cherry that is painted on the paper. */
const PathFlame = ({ x, base }: { x: number; base: number }) => (
  <>
    <Flame x={x} y={base - 10.9} height={5.6} name="path lantern">
      <Warmth y={-2.8} size={[8, 7]} strength={0.8} />
    </Flame>
    <Pivot x={x - 1.5} y={base - 14}>
      <Paper viewBox="-2 -2 4 4">
        <Fold tone="paint" edge={0} {...cherry({ r: 1.9, turn: 12 })} />
      </Paper>
    </Pivot>
  </>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <span className="sakura-path-light">
        <Halo size={[70, 24]} strength={0.5} />
        <Firelight flame="path lantern">
          <Halo size={[70, 24]} strength={0.55} />
        </Firelight>
      </span>
      <Stand side="right" width={190} life={<PathFlame {...LANTERN} />}>
        <Moss
          crest={[
            [36, 1],
            [90, -1.2],
            [140, -2.6],
            [172, -1.8],
            [190, 1],
          ]}
        />
        <Cast step={1}>
          <Fold
            tone="stone"
            edge={0.35}
            {...join(
              stone({ x: 164, base: 0.6, width: 15, height: 7.4, seed: "c1" }),
              stone({ x: 175, base: 0.6, width: 9, height: 4.4, seed: "c2" }),
            )}
          />
        </Cast>
        <PathLantern {...LANTERN} />
        <Small x={136} y={-2.4} r={4.6} turn={12} flat={0.62} />
        <Fallen
          seed="stone petals"
          places={[
            [82, -1.8],
            [103, -2.7],
            [107.5, -2],
            [127, -2.6],
          ]}
        />
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--sakura-tint)"
    line="var(--sakura-line)"
  />
);

/** Its slot is 9 px high and cuts what is higher. */
export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand side="right" width={150}>
      <Twig
        limb={{
          thick: 2.4,
          thin: 0.6,
          line: [
            [138, -0.8],
            [110, -1.4],
            [84, -2.4],
            [56, -5],
          ],
        }}
        leaves={[[0.42, -58, 6]]}
        buds={[
          [0.72, -24, 4],
          [1, -76, 4.2],
        ]}
        flowers={[
          [0.16, 3, 4.2, 20],
          [0.29, 2, 3.4, 50, "bloom-mid"],
          [0.56, 1.8, 3.8, 0],
        ]}
      />
      <Fallen
        seed="toast"
        places={[
          [18, -1.2],
          [44, -1.6],
          [48.5, -1.2],
        ]}
      />
    </Stand>
  </Rim>
);

/** The lamp of the picture as a pin: a blossom in front of the moon. */
export const ToastEmblem = () => {
  const flower = { x: 15.6, y: 16.2, r: 11, turn: -8 };
  const { threads, grains } = stamens(flower, 8);
  return (
    <Emblem className={PAPER}>
      <Cast step={2}>
        <Sheet tone="moon" d={disc(12, 12, 10.6)} />
      </Cast>
      {/* The shadow of a second step would end in a straight line at the slot's edge. */}
      <Cast step={1}>
        <Fold tone="bloom-before" edge={0.5} {...cherry(flower)} />
        <Sheet tone="heart" edge={0} d={heart(flower)} />
        <Line tone="heart" width={0.45} d={threads} />
        <Sheet tone="pollen" edge={0} d={grains} />
      </Cast>
    </Emblem>
  );
};

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Sheet
        tone="bark"
        edge={0.3}
        d={
          wood({
            thick: 2,
            thin: 0.6,
            line: [
              [37, 21],
              [32.6, 27],
              [27, 31.4],
              [18, 33.4],
            ],
          }).d
        }
      />
      <Fold
        tone="sprout"
        edge={0.2}
        {...leaf({ x: 24, y: 32.6, turn: -76, length: 6, width: 2.6 })}
      />
    </Cast>
    <Small x={30} y={30} r={5} turn={10} />
    <Small x={33.4} y={22.6} r={3.2} turn={40} tone="bloom-mid" />
    <Cast step={1}>
      <Fold
        tone="petal"
        edge={0.2}
        {...cherryPetal({ x: 3.2, y: 7.4, turn: 38, length: 5 })}
      />
    </Cast>
  </Mat>
);
