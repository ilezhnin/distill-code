// The small paper on the app's edges: a cord with lanterns and birds on the chat, the far
// shore on the sidebar, reeds and ripples on the composer, tassels below the edge.
import type { ReactNode } from "react";
import {
  at,
  Cast,
  curve,
  disc,
  Emblem,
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
import { FloatingLantern } from "./floating";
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

/** A ribbed lantern under the place where it is tied: `[tone, width, height]`. */
function Tied({
  x,
  y,
  cord,
  tone,
  width,
  height,
}: {
  x: number;
  y: number;
  /** Length of its string. */
  cord: number;
  tone: string;
  width: number;
  height: number;
}) {
  const top = y + cord;
  const skin = lantern({ x, y: top + height / 2, width, height, ribs: 4 });
  return (
    <>
      <Line tone="cord" width={0.6} d={`M${x} ${y}L${x} ${top}`} />
      <Sheet
        tone="halo"
        edge={0}
        lamp={[x, top + height * 0.6, width * 1.5]}
        d={disc(x, top + height * 0.6, width * 1.5)}
      />
      <Cast step={1}>
        <Sheet
          tone={tone}
          lamp={[x, top + height * 0.7, height * 0.95]}
          d={skin.lit + skin.shade}
        />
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
      </Cast>
    </>
  );
}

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
const Cord = () => (
  <Stand width={330}>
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
    <Tied
      {...first.at(0.22)}
      cord={0.4}
      tone="glow-honey"
      width={8}
      height={10.5}
    />
    <Tied
      {...first.at(0.5)}
      cord={1.4}
      tone="glow-rose"
      width={6.4}
      height={8.4}
    />
    <Tied
      {...first.at(0.8)}
      cord={0.4}
      tone="glow-honey"
      width={7}
      height={9}
    />
    <Tied
      {...second.at(0.17)}
      cord={0.6}
      tone="glow-lilac"
      width={6.4}
      height={8.4}
    />
    <Tied
      {...second.at(0.7)}
      cord={0.2}
      tone="glow-honey"
      width={8.6}
      height={11}
    />
    <Bird x={second.at(0.44).x} base={second.at(0.44).y + 0.4} length={12} />
    <Bird x={252} base={-1.2} length={13} look="left" lean={-6} />
  </Stand>
);

/** The other end of the cord came loose, and a bird keeps it. */
const LooseEnd = () => {
  const end = rope([96, -15], [58, -1.6], 4);
  return (
    <Stand side="right" width={140}>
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
      <Tied
        {...end.at(0.34)}
        cord={0.4}
        tone="glow-honey"
        width={7}
        height={9}
      />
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

/** The far shore: a village between round trees, every window lit. */
const FarShore = () => (
  <Stand width={212}>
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
    {huts.map(({ wall, roof, panes }) => (
      <Cast key={roof} step={1}>
        <Sheet tone="bridge" d={wall} />
        <Sheet tone="pane" edge={0} d={panes} />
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

/** Two lanterns are already on their way. */
const OnTheWay = () => (
  <Stand side="right" width={150}>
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
      <FloatingLantern x={58} y={-0.8} size={10.5} />
    </Cast>
    <Cast step={1}>
      <FloatingLantern x={98} y={-0.6} size={7} />
    </Cast>
    <Glints
      x={62}
      list={[
        [46, -0.6, 5, 0.5],
        [60, 0.7, 8, 0.6],
        [74, 0.1, 6, 0.5],
        [104, 0.4, 7, 0.5],
      ]}
    />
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

/** The left wing of the composer. The scenes draw it once more in front of their
 * puppets, so it brings its own colours. */
/** Reeds that a gust of the kindling bends around their foot, see theme.css. */
const Tuft = ({ foot, children }: { foot: number; children: ReactNode }) => (
  <span className="lantern-tuft" style={{ transformOrigin: `${foot}px 100%` }}>
    <Stand width={70}>
      <Cast step={1}>{children}</Cast>
    </Stand>
  </span>
);

export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand width={300}>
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
    <Stand width={100}>
      <Cast step={1}>
        <Sheet tone="tide3" edge={0.3} d={swell(4, 92, 1.9)} />
      </Cast>
    </Stand>
  </Rim>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <span className="lantern-pool">
        <Glow
          color="var(--glow)"
          x={0}
          y={0}
          size={[96, 44]}
          strength={0.62}
          pulse="breath"
        />
      </span>
      <Stand side="right" width={240}>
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
          <FloatingLantern x={128} y={-0.8} size={11} />
        </Cast>
        <Glints
          x={128}
          list={[
            [112, -1, 6, 0.6],
            [129, 0.6, 9, 0.7],
            [145, -0.7, 8, 0.6],
            [164, -0.1, 5, 0.5],
          ]}
        />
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
        [first.at(0.22).x, 6.4, "tassel-rose", 8.4],
        [first.at(0.8).x, 3.4, "tassel-honey", 7],
        [second.at(0.7).x, 7.6, "tassel-lilac", 7.2],
      ] as const
    ).map(([x, thread, tone, long]) => (
      <Hanging key={x} x={x} thread={thread} tone="cord" swing={5}>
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
