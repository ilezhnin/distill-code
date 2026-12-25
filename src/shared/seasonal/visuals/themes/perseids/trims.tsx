// The small paper on the app's edges, one hill at night: on the chat somebody lies in
// the grass and counts, on the sidebar the camp is lit, and on the composer stands the
// telescope.
import { useId } from "react";
import {
  arch,
  Cast,
  disc,
  Emblem,
  Fold,
  fir,
  flame,
  Hang,
  Hanging,
  hill,
  Mat,
  Paper,
  type Point,
  polygon,
  Rim,
  Sheet,
  Stand,
  star,
  stone,
  ToastTint,
} from "../../kit";
import { crescent, dome, lamp, tail, telescope, tent, tube } from "./gear";
import { Meteor } from "./sky";

const PAPER = "perseids-paper";

const Ground = ({
  tone,
  crest,
}: {
  tone: "crest" | "slope";
  crest: readonly Point[];
}) => (
  <Cast step={1}>
    <Sheet tone={tone} d={hill(crest, 1)} />
  </Cast>
);

/** Pines as one silhouette: `[x, height]`. */
const pines = (...trees: readonly (readonly [number, number])[]) =>
  trees
    .map(([x, height]) =>
      fir({
        x,
        base: 1,
        height: height + 1,
        width: height * 0.56,
        tiers: height > 15 ? 4 : 3,
      }),
    )
    .join("");
const Pines = ({
  d,
  tone = "pine",
}: {
  d: string;
  tone?: "pine" | "pine-far";
}) => (
  <Cast step={1}>
    <Sheet tone={tone} d={d} />
  </Cast>
);

function Scope(place: Parameters<typeof telescope>[0]) {
  const { legs, tube, pin } = telescope(place);
  return (
    <Cast step={1}>
      <Sheet tone="scope" edge={0} d={legs} />
      <Fold tone="scope" {...tube} />
      <Sheet tone="brass" edge={0} d={pin} />
    </Cast>
  );
}
/** What a light lays on the paper around it: wide and low, because the slot of a rim ends
 * 18px above the edge and that of the composer 25px. Only a flame, `of`, breathes. */
function Shine({
  of,
  x,
  y,
  r,
  slot = 17.6,
}: {
  of?: "lamp" | "fire";
  x: number;
  y: number;
  r: number;
  slot?: number;
}) {
  const id = useId();
  return (
    <>
      <radialGradient id={id}>
        <stop offset="0" stopColor="var(--perseids-shine)" stopOpacity="0.9" />
        <stop
          offset="0.25"
          stopColor="var(--perseids-shine)"
          stopOpacity="0.46"
        />
        <stop
          offset="0.55"
          stopColor="var(--perseids-shine)"
          stopOpacity="0.14"
        />
        <stop offset="1" stopColor="var(--perseids-shine)" stopOpacity="0" />
      </radialGradient>
      <ellipse
        className="perseids-shine"
        data-of={of}
        cx={x}
        cy={y}
        rx={r}
        ry={Math.min(r, slot + y)}
        fill={`url(#${id})`}
      />
    </>
  );
}
function Lantern({
  x,
  size,
  base = 0.2,
}: {
  x: number;
  size: number;
  base?: number;
}) {
  const { glass, metal } = lamp({ x, base, size });
  return (
    <>
      <Shine of="lamp" x={x} y={base - size * 0.45} r={size * 1.8} />
      <Cast step={1}>
        <Sheet tone="pane" edge={0} d={glass} />
        <Sheet tone="brass" edge={0} d={metal} />
      </Cast>
    </>
  );
}
function Tent({
  x,
  size,
  base = 0.2,
}: {
  x: number;
  size: number;
  base?: number;
}) {
  const { side, gable, door } = tent({ x, base, size });
  return (
    <Cast step={1}>
      <Sheet tone="tent-side" d={side} />
      <Sheet tone="tent" d={gable} />
      <Sheet tone="pane" edge={0} d={door} />
    </Cast>
  );
}

/** The seams of the bag as `[x, y]`: thick at the chest, thin at the knees, and the feet
 * stand up. Even quilts would make a caterpillar of it. */
const SEAMS = [
  [88, -7.6],
  [98.5, -8.6],
  [110.5, -6.2],
  [121.5, -5.4],
  [132, -7.2],
] as const;
const quilts = SEAMS.slice(1).map(([to, end], index) => {
  const [from, start] = SEAMS[index];
  const foot =
    index === SEAMS.length - 2
      ? `Q${to + 2.4} ${end / 2} ${to} .2`
      : `L${to} .2`;
  return `M${from} .2L${from} ${start}Q${(from + to) / 2} ${Math.min(start, end) - 1.6} ${to} ${end}${foot}Z`;
});

/** The goose in its sleeping bag, with its head up for the next one. */
const Watcher = () => (
  <>
    <Cast step={1}>
      <Sheet
        tone="bag-in"
        d={polygon(
          [
            [73.6, 0.2],
            [74.8, -3.2],
            [89, -4],
            [90, 0.2],
          ],
          1.7,
        )}
      />
    </Cast>
    <Cast step={1}>
      <Sheet
        tone="beak"
        edge={0}
        d="M86.4 -15.8C88.4 -16.7 91 -17.3 92.8 -17C93.2 -16.8 93.1 -16.3 92.7 -15.9C91.2 -14.2 89.2 -12.7 86.8 -12.1Z"
      />
      <Sheet
        tone="goose"
        d="M91 0.2L80.8 0.2C77.8 0.2 76.8 -3.4 78.9 -5.6C80.4 -7.2 80.3 -9 80 -11.2C79.6 -14.4 81.8 -16.7 84.4 -16.6C87 -16.5 88.3 -14.6 87.9 -12.9C87.6 -11.5 86.2 -11.2 85.3 -10.5C84.4 -9.8 84.9 -8.3 87 -7.6L91 -7Z"
      />
      <path className="perseids-eye" d={disc(85.2, -13.9, 0.85)} />
    </Cast>
    <Cast step={1}>
      {quilts.map((d) => (
        <Sheet key={d} tone="bag" edge={0.3} d={d} />
      ))}
    </Cast>
    <Cast step={1}>
      <Sheet
        tone="bag-in"
        d="M86.6 .2L86.8 -8.4Q88.6 -9.6 90.6 -8.8L90.8 .2Z"
      />
    </Cast>
  </>
);

/** It lies here for the meteors. Beside a narrow chat there is no sky, and one line
 * flies over the edge instead. */
export const ChatRim = () => (
  <Rim className={PAPER}>
    <Meteor line="rim" />
    <Stand width={340}>
      <Ground
        tone="crest"
        crest={[
          [0, 1],
          [22, -4.6],
          [60, -6.4],
          [104, -4.2],
          [150, -3.4],
          [206, -4.4],
          [262, -2],
          [338, 1],
        ]}
      />
      <Pines tone="pine-far" d={pines([60, 10.4], [214, 10], [222, 13.6])} />
      <Pines d={pines([14, 12.4], [25, 16.8], [37, 14.6], [49, 9])} />
      <Watcher />
      <Lantern x={147} size={9.8} />
      <Ground
        tone="slope"
        crest={[
          [4, 1],
          [34, -2.4],
          [70, -0.8],
          [110, 0.2],
          [148, -0.4],
          [188, -2],
          [250, -0.8],
          [320, 1],
        ]}
      />
    </Stand>
    <Stand side="right" width={170}>
      <Ground
        tone="crest"
        crest={[
          [0, 1],
          [44, -2.4],
          [96, -4.4],
          [138, -2],
          [170, 1],
        ]}
      />
      <Pines tone="pine-far" d={pines([88, 10.4], [97, 15], [108, 11.4])} />
      <Ground
        tone="slope"
        crest={[
          [22, 1],
          [70, -1.4],
          [116, -2.2],
          [160, 1],
        ]}
      />
    </Stand>
  </Rim>
);

const FIRE = 96;
const fire = {
  logs:
    polygon([
      [FIRE - 6, 0.6],
      [FIRE - 5.4, -1],
      [FIRE + 5, -2.6],
      [FIRE + 5.8, -1],
    ]) +
    polygon([
      [FIRE + 6, 0.6],
      [FIRE + 5.4, -1],
      [FIRE - 5, -2.6],
      [FIRE - 5.8, -1],
    ]),
  outer: flame({ x: FIRE, base: -1.4, height: 11, lean: 0.12 }),
  inner: flame({ x: FIRE + 0.2, base: -1.4, height: 6 }),
};
export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Stand width={250}>
      <Ground
        tone="crest"
        crest={[
          [0, 1],
          [26, -3.2],
          [66, -5],
          [120, -3],
          [184, -2],
          [250, 1],
        ]}
      />
      <Pines tone="pine-far" d={pines([124, 10], [133, 14.6])} />
      <Pines d={pines([12, 13], [22, 16.6])} />
      <Tent x={46} size={15} base={0.4} />
      <Shine of="fire" x={FIRE} y={-5} r={18} />
      <Cast step={1}>
        <Sheet tone="tent" edge={0} d={fire.outer} />
        <Sheet tone="pane" edge={0} d={fire.inner} />
        <Sheet tone="log" edge={0} d={fire.logs} />
      </Cast>
      <Ground
        tone="slope"
        crest={[
          [2, 1],
          [30, -1.6],
          [80, -0.6],
          [130, -0.4],
          [170, -1.4],
          [236, 1],
        ]}
      />
    </Stand>
    <Stand side="right" width={96}>
      <Ground
        tone="crest"
        crest={[
          [0, 1],
          [30, -2.2],
          [60, -3.4],
          [96, 1],
        ]}
      />
      <Pines tone="pine-far" d={pines([52, 9], [61, 13])} />
      <Ground
        tone="slope"
        crest={[
          [14, 1],
          [48, -1.6],
          [90, 1],
        ]}
      />
    </Stand>
  </Rim>
);

const moon = crescent({ x: 0, y: 5.2, r: 5.2, turn: 28 });
const comet = {
  tail: tail(-1.4, 5.4, -72, [
    [0, 15, 1.5],
    [-2.3, 10, 1],
    [2.3, 9, 1],
  ]),
  star: star({ x: 0, y: 5, r: 4.4, turn: 8 }),
};
/** A crescent and a comet. The crescent hangs without a star of its own: the two
 * together are the emblem of a faith and of several flags. */
export const ChatHang = () => (
  <Hang className={PAPER}>
    <Hanging x={60} thread={3.4} swing={5}>
      <Paper viewBox="-7 0 14 12">
        <Cast step={1}>
          <Fold tone="moon" {...moon} />
        </Cast>
      </Paper>
    </Hanging>
    <Hanging x={96} thread={5.6} swing={4}>
      <Paper viewBox="-18 -1 24 12">
        <Cast step={1}>
          <Fold tone="plume" {...comet.tail} />
          <Fold tone="moon" {...comet.star} />
        </Cast>
      </Paper>
    </Hanging>
  </Hang>
);

/** The left wing of the composer. The telescope belongs to the fox, who uses it in one
 * of the scenes, and both scenes draw this wing once more in front of their puppets. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand width={300}>
      <Ground
        tone="crest"
        crest={[
          [0, 1],
          [16, -4.4],
          [44, -4.8],
          [90, -3],
          [150, -3.6],
          [226, -1.6],
          [298, 1],
        ]}
      />
      <Pines d={pines([23, 15], [12, 24])} />
      <Scope x={41.5} base={0.4} size={15} turn={-56} />
      <Ground
        tone="slope"
        crest={[
          [3, 1],
          [28, -2.6],
          [66, -1.8],
          [122, -1],
          [184, -1.8],
          [262, 1],
        ]}
      />
    </Stand>
  </Rim>
);
const boulders = [
  stone({ x: 186, base: 1, width: 17, height: 8.6, seed: "a" }),
  stone({ x: 200, base: 1, width: 11, height: 5.4, seed: "b" }),
];
const DOME = { x: 186, base: -7.8, r: 8.8 };
const house = {
  ...dome(DOME),
  wall: polygon([
    [DOME.x - 7.8, 1],
    [DOME.x - 7.8, DOME.base],
    [DOME.x + 7.8, DOME.base],
    [DOME.x + 7.8, 1],
  ]),
  windows:
    arch({ x: DOME.x + 0.6, base: 0.4, width: 3, height: 5.2 }) +
    arch({ x: DOME.x - 4, base: -2, width: 1.6, height: 2.8 }) +
    arch({ x: DOME.x + 5.2, base: -2, width: 1.6, height: 2.8 }),
  ring: polygon(
    [
      [DOME.x - 9.4, DOME.base - 0.5],
      [DOME.x + 9.4, DOME.base - 0.5],
      [DOME.x + 9.4, DOME.base + 1.2],
      [DOME.x - 9.4, DOME.base + 1.2],
    ],
    0.6,
  ),
  barrel: tube(DOME.x - 1.4, DOME.base - 2.6, -45, [
    [2, 9, 0.95],
    [8.2, 9.8, 1.4],
  ]),
};
/** The observatory in small. It shows beside a narrow chat, where the large one has no
 * room. */
const House = () => (
  <>
    <Shine x={DOME.x - 4} y={DOME.base - 4.8} r={19} slot={24.6} />
    <Cast step={1}>
      <Sheet tone="wall" d={house.wall} />
      <Sheet tone="pane" edge={0} d={house.windows} />
      {house.skin.map(({ tone, d }) => (
        <Sheet key={d} tone={tone} edge={0} d={d} />
      ))}
      <Sheet tone="slit" edge={0} d={house.slit} />
      <Fold tone="tube" edge={0} {...house.barrel} />
      <Sheet tone="dome1" edge={0} d={house.shutters.near} />
      <Sheet tone="ring" edge={0.3} d={house.ring} />
    </Cast>
  </>
);
export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand side="right" width={250}>
        <Ground
          tone="crest"
          crest={[
            [0, 1],
            [70, -1.6],
            [138, -2.4],
            [186, -4.4],
            [222, -3],
            [250, 1],
          ]}
        />
        <Pines tone="pine-far" d={pines([212, 11], [221, 15.4])} />
        <g className="perseids-boulders">
          {boulders.map((boulder) => (
            <Cast key={boulder.lit} step={1}>
              <Fold tone="stone" {...boulder} />
            </Cast>
          ))}
        </g>
        <g className="perseids-house">
          <House />
        </g>
        <Ground
          tone="slope"
          crest={[
            [40, 1],
            [112, -1],
            [172, -1.6],
            [214, -2.4],
            [244, 1],
          ]}
        />
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--perseids-tint)"
    line="var(--perseids-lit-line)"
  />
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={132}>
      <Ground
        tone="crest"
        crest={[
          [0, 1],
          [18, -2.8],
          [48, -3.6],
          [92, -1.6],
          [132, 1],
        ]}
      />
      {/* The slot ends 8px above the edge, so these firs are broad instead of tall. */}
      <Pines
        d={
          fir({ x: 14.4, base: 1, width: 5, height: 6.6, tiers: 2 }) +
          fir({ x: 21, base: 1, width: 6.6, height: 8.8, tiers: 3 })
        }
      />
      <Ground
        tone="slope"
        crest={[
          [4, 1],
          [34, -1.5],
          [74, -1.1],
          [116, 1],
        ]}
      />
    </Stand>
  </Rim>
);

const pin = {
  tail: tail(16.2, 16.6, -47, [
    [0, 21, 3],
    [-5, 14.5, 2],
    [5, 14.5, 2],
  ]),
  star: star({ x: 17.6, y: 17.8, r: 9.6, turn: 14, inner: 0.46 }),
};
/** One of the meteors as a pin. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Cast step={2}>
      <Fold tone="plume" {...pin.tail} />
    </Cast>
    <Cast step={2}>
      <Fold tone="moon" {...pin.star} />
    </Cast>
  </Emblem>
);

const camp = tent({ x: 25, base: 32.6, size: 5.6 });
export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Sheet tone="tent-side" d={camp.side} />
      <Sheet tone="tent" d={camp.gable} />
      <Sheet tone="pane" edge={0} d={camp.door} />
    </Cast>
    <Cast step={1}>
      <Sheet
        tone="slope"
        d={hill(
          [
            [-1, 34],
            [8, 33.4],
            [18, 33.2],
            [27, 31.8],
            [37, 30.4],
          ],
          37,
        )}
      />
    </Cast>
    <Cast step={1}>
      <Fold tone="moon" {...crescent({ x: 6.6, y: 6.8, r: 4.4, turn: 28 })} />
    </Cast>
  </Mat>
);
