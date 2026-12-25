// Somebody is in the hedge. The puppets of the scene blinking-eyes: a bat, a cat that
// wants it, and three who look on. The moves are in
// scripts/seasonal-scenes/scores/halloween/blinking-eyes.mjs.
import type { ReactNode } from "react";
import {
  at,
  Cast,
  clockwise,
  disc,
  Fold,
  join,
  Line,
  leaf,
  type Point,
  Sheet,
} from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { mirrored } from "./shapes";
import { ComposerWing } from "./trims";

const Eyes = ({ className, children }: PartProps) => (
  <Part className={`halloween-blinking-eyes-${className}`}>{children}</Part>
);

/** A thicket cut like the hem of a bat's wing: hollows between its tips. */
const barbs = (tips: readonly Point[], deep: number, floor = 46) => {
  const [first, last] = [tips[0], tips[tips.length - 1]];
  const hollows = tips.slice(1).map(([x, y], index) => {
    const [fromX, fromY] = tips[index];
    return `Q${at((fromX + x) / 2, Math.max(fromY, y) + deep)} ${at(x, y)}`;
  });
  return `M${at(first[0], floor)}L${at(...first)}${hollows.join("")}L${at(last[0], floor)}Z`;
};
const hedge = barbs(
  [
    [56, 33],
    [65, 23],
    [75, 19.5],
    [83, 21.5],
    [95, 18.5],
    [104, 21],
    [115, 18],
    [126, 20.5],
    [135, 19],
    [147, 21],
    [157, 22.5],
    [164, 26],
    [173, 28],
    [181, 26],
    [189, 21.5],
    [200, 18.5],
    [208, 21],
    [218, 22],
    [225, 26.5],
    [231, 34],
  ],
  2.6,
);
const thicket = barbs(
  [
    [62, 33],
    [70, 20],
    [80, 16],
    [90, 17.5],
    [103, 14.5],
    [114, 17],
    [127, 15],
    [139, 17],
    [151, 18],
    [161, 20.5],
    [172, 22],
    [184, 19],
    [196, 15.5],
    [206, 17],
    [216, 20],
    [225, 32],
  ],
  3,
);
/** The thicket where the cat comes down. It fills the dip until then. */
const roof = barbs(
  [
    [-16, 2],
    [-9.5, -4.5],
    [-2, -6.5],
    [6, -5.5],
    [12, -3],
    [17, 3],
  ],
  2.4,
  12,
);
const clump = barbs(
  [
    [-11, 3],
    [-5, -1.5],
    [2, -2.5],
    [8, -0.5],
    [13, 4],
  ],
  2,
  7,
);
/** A few leaves lie in front, where no eyes are. */
const spray = join(
  ...(
    [
      [66, 31, -46],
      [71, 28, 24],
      [98, 25, -30],
      [97, 31, 38],
      [128.5, 24, 32],
      [128, 31.5, -52],
      [160, 31, -34],
      [186, 30, 40],
      [191, 26, -24],
      [221, 30, 30],
    ] as const
  ).map(([x, y, turn], index) =>
    leaf({
      x,
      y,
      turn,
      length: 5 + (index % 3) * 0.8,
      width: 2.9,
      belly: 0.4,
    }),
  ),
);

/** One pair: who looks, and where to. Pupils are a part of their own. */
const Pair = ({
  name,
  eye,
  apart,
  children,
}: {
  name: string;
  /** The left eye around 0 0, and px from the middle of the pair to it. */
  eye: string;
  apart: number;
  children: ReactNode;
}) => (
  <Eyes className={name}>
    <Cut>
      <g transform={`translate(${-apart} 0)`}>
        <Sheet tone="gaze" edge={0} d={eye} />
      </g>
      <g transform={`translate(${apart} 0)`}>
        <Sheet tone="gaze" edge={0} d={clockwise(mirrored(eye))} />
      </g>
    </Cut>
    <Eyes className={`${name}-look`}>
      <Cut>{children}</Cut>
    </Eyes>
  </Eyes>
);
const Pupils = ({
  apart,
  rx,
  ry,
}: {
  apart: number;
  rx: number;
  ry: number;
}) => (
  <Sheet
    tone="pupil"
    edge={0}
    d={disc(-apart, 0, rx, ry) + disc(apart, 0, rx, ry)}
  />
);

/** A round eye, a sly one, and the almond of a cat. */
const ROUND = disc(0, 0, 2.5, 2.7);
const SLY = clockwise(
  "M-2.9 -1.9C-1 -1.3 1.2 -0.5 2.6 1.2C1.2 2.5 -1.2 2.5 -2.3 1.2C-3 0.3 -3.2 -0.9 -2.9 -1.9Z",
);
const ALMOND = clockwise(
  "M-3.3 -1.7C-1.6 -2.7 1.3 -1.9 2.7 1.1C1 2.7 -1.5 2.4 -2.6 0.9C-3.2 0.1 -3.5 -0.8 -3.3 -1.7Z",
);

const WING = clockwise(
  "M0 -1.2C1.6 -2.6 2.6 -5.2 3.4 -7.6C6.4 -7.2 9.6 -4.6 11.4 -0.2C9.8 -0.9 8.3 -0.5 7.5 1.5C6.2 0.2 4.7 0.5 4 2.7C2.9 1.5 1.2 1.7 0 2.6Z",
);
const Bat = () => (
  <Eyes className="bat">
    <Eyes className="wing-left">
      <Cut>
        <Sheet tone="wing" d={clockwise(mirrored(WING))} />
      </Cut>
    </Eyes>
    <Eyes className="wing-right">
      <Cut>
        <Sheet tone="wing" d={WING} />
      </Cut>
    </Eyes>
    <Cut>
      <Sheet
        tone="fur"
        d="M-1.2 -3.6C-0.6 -3.8 0.6 -3.8 1.2 -3.6L2.7 -6.2C3.3 -4.8 3.2 -3.4 2.7 -2.4C3.6 -0.4 3.2 2.4 0 4.6C-3.2 2.4 -3.6 -0.4 -2.7 -2.4C-3.2 -3.4 -3.3 -4.8 -2.7 -6.2Z"
      />
    </Cut>
    <Eyes className="bat-eyes">
      <Cut>
        <Sheet
          tone="gaze"
          edge={0}
          d={disc(-1.3, 0, 0.85) + disc(1.3, 0, 0.85)}
        />
      </Cut>
    </Eyes>
  </Eyes>
);

const PAW =
  "M-1.2 -1.5C2 -2.1 6 -1.9 9.2 -1.5C10.8 -1.2 10.8 1 9.2 1.3C6 1.7 1.5 2 -0.8 1.5Z";
const LEG =
  "M1.5 -2C-1.8 -2.7 -4.2 -1.2 -7.2 0.3C-9.4 1.2 -9.9 2.9 -8.3 3.1C-5 3.5 0.4 3.3 2.3 1.6Z";
const Cat = () => (
  <Eyes className="cat">
    <Eyes className="leg-far">
      <Cut>
        <Sheet tone="cat-far" d={LEG} />
      </Cut>
    </Eyes>
    <Eyes className="paw-far">
      <Cut>
        <Sheet tone="cat-far" d={PAW} />
      </Cut>
    </Eyes>
    <Eyes className="tail">
      <Cut>
        <Sheet
          tone="cat"
          d="M1.4 -1.5C-1.5 -2.6 -4.5 -2.2 -7 -1.2L-6.6 0.8C-4.2 0 -1.2 0.4 1 1.3Z"
        />
      </Cut>
      <Eyes className="tail-tip">
        <Cut>
          <Sheet
            tone="cat"
            d="M0.5 -1C-2.6 -1 -4.6 -2.2 -6.8 -4.2C-7.8 -4.9 -8.9 -3.8 -8.2 -2.8C-6.2 -0.3 -3 1 0.3 1Z"
          />
        </Cut>
      </Eyes>
    </Eyes>
    <Cut>
      <Sheet
        tone="cat"
        d="M-10.4 0.6C-11 -3.2 -7 -5.2 -2.4 -4.6C1.8 -4 5.6 -5.4 9.2 -4.6C11.6 -3 11.2 2 8.6 3.4C4.8 4.6 1.2 2.8 -2.8 3.5C-6 4.4 -9.8 4 -10.4 0.6Z"
      />
    </Cut>
    <Eyes className="leg-near">
      <Cut>
        <Sheet tone="cat" d={LEG} />
      </Cut>
    </Eyes>
    <Eyes className="paw-near">
      <Cut>
        <Sheet tone="cat" d={PAW} />
      </Cut>
    </Eyes>
    <Eyes className="head">
      <Cut>
        <Sheet
          tone="cat"
          d="M-4 -0.4C-4.3 -2.6 -3.6 -4.2 -2.8 -5L-3.8 -9.4L0 -6.8C0.8 -7 1.6 -7 2.4 -6.8L4.4 -10.2L5.2 -5.6C6.4 -4.5 7.2 -3 7.4 -1.4C7.5 0.4 5.2 2.2 2 2.5C-1.2 2.8 -3.7 2 -4 -0.4Z"
        />
        <Sheet
          tone="gaze"
          edge={0}
          d="M2.2 -2.9C3.4 -4.3 5 -4 5.5 -2.8C4.7 -1.7 3 -1.7 2.2 -2.9Z"
        />
        <Sheet tone="pupil" edge={0} d={disc(4.1, -2.9, 0.55, 0.95)} />
      </Cut>
    </Eyes>
  </Eyes>
);

const EAR =
  "M-7.2 -6.4C-7.9 -9.4 -7.9 -12.2 -7.4 -14.8C-5.2 -13.6 -3.2 -12 -1.8 -10.2Z";
const LINING =
  "M-6.2 -8.2C-6.5 -10 -6.5 -11.4 -6.3 -12.7C-5 -11.9 -4.1 -11 -3.4 -10Z";
const Face = () => (
  <Eyes className="face">
    <Cut>
      <Sheet tone="cat" d={clockwise(EAR) + clockwise(mirrored(EAR))} />
      <Sheet
        tone="lining"
        edge={0}
        d={clockwise(LINING) + clockwise(mirrored(LINING))}
      />
      <Sheet
        tone="cat"
        d="M0 -11C4.6 -11 8 -8.5 8 -4.8C8 -1.2 4.6 1.2 0 1.2C-4.6 1.2 -8 -1.2 -8 -4.8C-8 -8.5 -4.6 -11 0 -11Z"
      />
      <Sheet
        tone="lining"
        edge={0}
        d="M-1.2 -2.9C-0.5 -3.3 0.5 -3.3 1.2 -2.9L0 -1.6Z"
      />
      <Line
        tone="whisker"
        width={0.4}
        d="M-4.5 -1.9L-10.2 -2.7M-4.5 -1.1L-9.8 -0.3M4.5 -1.9L10.2 -2.7M4.5 -1.1L9.8 -0.3"
      />
    </Cut>
    <Pair name="stare" eye={ALMOND} apart={3.7}>
      <Pupils apart={3.5} rx={1} ry={1.75} />
    </Pair>
  </Eyes>
);

const Leaf = ({ name, tone }: { name: string; tone: string }) => (
  <Eyes className={`leaf-${name}`}>
    <Cut>
      <Cast step={1}>
        <Fold
          tone={tone}
          edge={0.3}
          {...leaf({ x: 0, y: 2.2, length: 4.6, width: 2.8, belly: 0.4 })}
        />
      </Cast>
    </Cut>
  </Eyes>
);

export const BlinkingEyes = ({ intensity }: SeasonalArtProps) => (
  <Ledge
    className="halloween-paper halloween-puppets"
    front={ComposerWing}
    intensity={intensity}
  >
    <Eyes className="thicket">
      <Cut>
        <Sheet tone="thicket" d={thicket} />
      </Cut>
    </Eyes>
    <Cat />
    <Face />
    <Bat />
    <Eyes className="hedge">
      <Eyes className="landing">
        <Cut>
          <Sheet tone="hedge" d={roof} />
        </Cut>
      </Eyes>
      <Eyes className="rustle">
        <Cut>
          <Sheet tone="hedge" d={clump} />
        </Cut>
      </Eyes>
      <Cut>
        <Sheet tone="hedge" d={hedge} />
        <Fold tone="spray" edge={0.3} {...spray} />
      </Cut>
      <Pair name="owl" eye={ROUND} apart={3.7}>
        <Pupils apart={3.7} rx={1.2} ry={1.5} />
      </Pair>
      <Pair name="sly" eye={SLY} apart={4}>
        <Pupils apart={3.8} rx={0.9} ry={1.4} />
      </Pair>
      <Pair name="hunter" eye={ALMOND} apart={4}>
        <Pupils apart={3.8} rx={0.75} ry={1.7} />
      </Pair>
      <Pair name="small" eye={disc(0, 0, 1.8, 1.9)} apart={2.7}>
        <Pupils apart={2.7} rx={0.85} ry={1} />
      </Pair>
    </Eyes>
    <Leaf name="a" tone="spray" />
    <Leaf name="b" tone="amber" />
    <Leaf name="c" tone="spray" />
    <Leaf name="d" tone="brick" />
    <Leaf name="e" tone="spray" />
  </Ledge>
);
