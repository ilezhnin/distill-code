// The two rare scenes that only Christmas and New Year has. The moves are in
// scripts/seasonal-scenes/scores/christmas-and-new-year.
import { useId } from "react";
import {
  Cast,
  disc,
  Fold,
  fir,
  flake,
  frame,
  hill,
  Line,
  leaf,
  type Point,
  polygon,
  Sheet,
  star,
  strip,
  trace,
} from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import { winterScenes } from "../../shared/winterScenes";
import type { SeasonalArtProps, SeasonalScene } from "../../theme";
import { Bloom } from "./light";
import { dots, petals } from "./shapes";
import { ComposerWing } from "./trims";
import "./puppets.css";
import "./scenes.css";

const SHINE = "var(--christmas-shine)";

const Crumb = () => (
  <Cut>
    <Cast step={1}>
      <Sheet
        tone="snow"
        d="M-1.5.2C-1.6-1-.6-1.6.3-1.4 1.4-1.3 1.8-.3 1.4.7.9 1.6-1.1 1.5-1.5.2Z"
      />
    </Cast>
  </Cut>
);

/** A box that stands on y. */
const box = (x: number, y: number, width: number, height: number) =>
  polygon([
    [x, y],
    [x, y - height],
    [x + width, y - height],
    [x + width, y],
  ]);

/* The sleigh. */

const Sleigh = ({ className, children }: PartProps) => (
  <Part className={`christmas-sleigh-${className}`}>{children}</Part>
);

/** Px for one unit of the reindeer's body and of his head. */
const BODY = 0.86;
const HEAD = 0.95;

/** The way over the hill, as in lib/ground.mjs of the score. */
const way = hill(
  [
    [-60, 132],
    [22, 66],
    [48, 44],
    [66, 33.4],
    [84, 30.6],
    [126, 29],
    [166, 30.6],
    [192, 30.6],
    [214, 29.4],
    [234, 36],
    [262, 62],
    [330, 130],
  ],
  140,
);
const mound = hill(
  [
    [188, 38],
    [203, 32],
    [217, 28],
    [230, 27],
    [244, 29.2],
    [257, 33.4],
    [268, 38],
  ],
  44,
);

/** An antler or one of its tines, thick where it grows out of the head. */
const horn = (points: readonly Point[], thick: number, thin: number) =>
  strip(trace(points, 1.2), (share) => thick + (thin - thick) * share);
const antler =
  horn(
    [
      [0.2, 1],
      [-1.6, -1.2],
      [-2.6, -3.8],
      [-1.5, -6.9],
    ],
    1.7,
    1,
  ) +
  horn(
    [
      [-0.9, -0.6],
      [0.9, -1.8],
      [1.7, -3.6],
    ],
    1.25,
    0.95,
  ) +
  horn(
    [
      [-2.5, -3.4],
      [-4.2, -4.5],
      [-4.9, -6.4],
    ],
    1.25,
    0.95,
  );
/** From the front there is one on each side, `side` is -1 or 1. */
const antlers = [-1, 1].map((side) => {
  const from = (x: number, y: number): Point => [side * (1.6 + x), y - 4.4];
  return (
    horn(
      [from(0, 1.2), from(2.4, -0.7), from(3.7, -3.1), from(3, -6.2)],
      1.7,
      1,
    ) +
    horn([from(1.9, -0.9), from(1.5, -2.6), from(0.6, -3.9)], 1.2, 0.95) +
    horn([from(3.5, -2.7), from(5.3, -3.6), from(6, -5.4)], 1.25, 0.95)
  );
});

/** A leg hangs from its hip. The shin has the hoof. */
function Leg({
  name,
  far = false,
  hind = false,
}: {
  name: string;
  far?: boolean;
  hind?: boolean;
}) {
  const tone = far ? "far" : "deer";
  return (
    <Sleigh className={name}>
      <Sleigh className={`${name}-shin`}>
        <Cut unit={BODY}>
          <Sheet
            tone="hoof"
            edge={0}
            d="M-.95 4.4H.95C1.1 5.2 1.6 5.9 1.8 6.8H-1.2C-1.2 5.9-1.1 5.2-.95 4.4Z"
          />
          <Sheet
            tone={tone}
            edge={0}
            d="M-1.05-.8C-.4-1.3.7-1.3 1.1-.6 1.2 1.6.9 3.4.85 5.2H-.85C-1 3.2-1.25 1.4-1.05-.8Z"
          />
        </Cut>
      </Sleigh>
      <Cut unit={BODY}>
        <Sheet
          tone={tone}
          edge={far ? 0 : undefined}
          d={
            hind
              ? "M-3-2.4C-1.7-4 1.9-3.9 3-1.7 3.7.5 2.1 3.3 1.2 6H-1C-1.1 3.6-3.9 1-3-2.4Z"
              : "M-1.9-2.2C-.7-3.1 1.4-2.9 2.1-1.2 2.5 1 1.6 3.5 1.05 6H-1.05C-1.1 3.7-2.5.8-1.9-2.2Z"
          }
        />
      </Cut>
    </Sleigh>
  );
}

const ear = (turn: number) =>
  leaf({ length: 5, width: 2.8, belly: 0.45, turn });

const DeerSide = () => (
  <Sleigh className="side">
    <Cut unit={HEAD}>
      <g transform="translate(2.4 -3.6) rotate(9)">
        <Sheet tone="horn-far" d={antler} />
      </g>
      <g transform="translate(.2 -3.4)">
        <Sheet tone="horn" d={antler} />
      </g>
      <Sheet
        tone="deer"
        d="M-2.6-.4C-3-2.8-1-4.2 1.3-3.9 3.4-3.6 4.7-2.3 6.4-1.3L8.7-.2C9.8.5 9.5 2.3 8.3 2.6 6.4 3.1 4.2 3.1 2.2 3.1-.2 3.1-2.3 1.8-2.6-.4Z"
      />
      <Sheet tone="berry" d={disc(8.9, 0.5, 1.7)} />
    </Cut>
    <Sleigh className="eye">
      <Cut>
        <circle className="christmas-pupil" r="0.9" />
      </Cut>
    </Sleigh>
    <Sleigh className="ear">
      <Cut unit={HEAD}>
        <Fold tone="deer" {...ear(-74)} />
      </Cut>
    </Sleigh>
  </Sleigh>
);

const DeerFront = () => (
  <Sleigh className="front">
    <Cut unit={HEAD}>
      {antlers.map((d) => (
        <Sheet key={d} tone="horn" d={d} />
      ))}
    </Cut>
    <Sleigh className="trophy">
      <Cut>
        <Star />
      </Cut>
    </Sleigh>
    <Sleigh className="ear-left">
      <Cut unit={HEAD}>
        <Fold tone="deer" {...ear(-80)} />
      </Cut>
    </Sleigh>
    <Sleigh className="ear-right">
      <Cut unit={HEAD}>
        <Fold tone="deer" {...ear(80)} />
      </Cut>
    </Sleigh>
    <Cut unit={HEAD}>
      <Sheet
        tone="deer"
        d="M-3.7-2.2C-3.6-4.6-2-5.3 0-5.3S3.6-4.6 3.7-2.2C3.8-.4 2.9.8 2.8 2.4 3 4.8 1.9 6.2 0 6.2S-3 4.8-2.8 2.4C-2.9.8-3.8-.4-3.7-2.2Z"
      />
      <Sheet tone="cream" edge={0} d={disc(0, 3.5, 2.7, 2.4)} />
      <Sheet tone="berry" d={disc(0, 2.6, 1.9, 1.7)} />
    </Cut>
    <Sleigh className="eyes">
      <Cut>
        <circle className="christmas-pupil" cx="-1.9" r="0.95" />
        <circle className="christmas-pupil" cx="1.9" r="0.95" />
      </Cut>
    </Sleigh>
  </Sleigh>
);

const Deer = () => (
  <Sleigh className="deer">
    <Leg name="hind-far" far hind />
    <Leg name="fore-far" far />
    <Sleigh className="tail">
      <Cut unit={BODY}>
        <Sheet
          tone="cream"
          d="M1.2-1.5C-1-3-3.4-3-4.6-1.2-3.4.6-1 1.5 1 1.4Z"
        />
      </Cut>
    </Sleigh>
    <Cut unit={BODY}>
      <Sheet
        tone="deer"
        d="M-9.6-.6C-9.6-3-7.8-4.3-5.2-4.2-1.8-4.1.2-4.5 3-5 6-5.5 8.7-4.8 9.6-2.2 10.3.4 8.7 3 6.2 3.3 3.2 3.7-.6 2.8-4.2 2.7-7.6 2.7-9.5 1.8-9.6-.6Z"
      />
    </Cut>
    <Leg name="hind-near" hind />
    <Leg name="fore-near" />
    <Cut unit={BODY}>
      <Sheet
        tone="berry"
        d="M-3.6-4.6C-1.4-4.7.8-5 2.8-5.4L3.4 1.5C1.2 2.2-1.8 2.2-4 1.6Z"
      />
      <Sheet
        tone="gold"
        edge={0}
        d="M-3.9.2C-1.8.8 1.2.8 3.3.1L3.45 1.8C1.2 2.5-1.8 2.5-4.05 1.9Z"
      />
    </Cut>
    <Sleigh className="neck">
      <Cut unit={BODY}>
        <Sheet
          tone="deer"
          d="M-3.8-.4C-2.4-2.2-.4-4.6 1.2-7.4 2.4-9.4 5.6-9.4 6.4-7.2 6.9-4.6 6-1 4.6 1.6 3.4 3.8.6 4.4-1.4 3.6-3.4 2.9-4.8 1.2-3.8-.4Z"
        />
        <Sheet
          tone="cream"
          edge={0}
          d="M6.5-6.6C6.6-4 5.8-.8 4.6 1.6 3.4 3.8 1 4.6-1 3.8L.6 2.6.2 1.4 2.2.8 1.8-.8 3.6-1.6 3.4-3.2 5-4.2 4.6-5.6Z"
        />
        <Sheet
          tone="berry"
          edge={0.3}
          d="M-3-1.4C-1 1.2 2.4 2 5.8.6L5 2.7C2 3.8-1.8 2.8-4.2 0Z"
        />
        <Sheet tone="gold" d={disc(4.4, 3, 1.6)} />
      </Cut>
      <Sleigh className="head">
        <DeerSide />
        <DeerFront />
      </Sleigh>
    </Sleigh>
  </Sleigh>
);

/** The star from the tree with its light. */
const Star = ({ rx = 12, ry = 12 }: { rx?: number; ry?: number }) => (
  <>
    <Bloom color={SHINE} strength={1} r={[rx, ry]} at={[[0, 0]]} />
    <Fold tone="gold" {...star({ r: 3.4 })} />
  </>
);

/** It is pinned in its middle and stands on y 10. */
const Tree = () => (
  <Sleigh className="tree">
    <Cut>
      <Sheet tone="trunk" edge={0} d={box(-1.1, 10, 2.2, 4)} />
      <Sheet
        tone="fir"
        d={fir({ x: 0, base: 7.6, width: 11.8, height: 15.4, tiers: 3 })}
      />
      <Fold tone="brass" {...star({ y: -7.4, r: 3 })} />
    </Cut>
    <Sleigh className="light">
      <Cut>
        <Star rx={17} />
        <Sheet
          tone="gold"
          edge={0}
          d={disc(-1.2, 6, 0.8) + disc(1.6, 8.8, 0.8) + disc(-2, 12.2, 0.8)}
        />
      </Cut>
    </Sleigh>
  </Sleigh>
);

function SleighScene({ intensity }: SeasonalArtProps) {
  return (
    <Ledge
      className="christmas-puppets"
      front={ComposerWing}
      intensity={intensity}
    >
      <Sleigh className="bank">
        <Cut>
          <Sheet tone="drift" d={way} />
        </Cut>
      </Sleigh>
      <Sleigh className="cord">
        <Cut>
          <Line
            tone="berry"
            width={1}
            d="M0 0C20 2.8 32 .8 50 2.2 68 3.6 82 .8 100 0"
          />
        </Cut>
      </Sleigh>
      <Sleigh className="cord-taut">
        <Cut>
          <Line tone="berry" width={1} d="M0 0H100" />
        </Cut>
      </Sleigh>
      <Sleigh className="rope">
        <Cut>
          <Line tone="berry" width={1} d="M0 0C3.4 2.6 6.6 2.6 10 0" />
        </Cut>
      </Sleigh>
      <Tree />
      {/* He sits down between the parcel and the side of the sleigh. */}
      <Sleigh className="cargo">
        <Cut>
          <Cast step={1}>
            <Sheet tone="slate" d={box(-7.4, -5.2, 8.2, 7.6)} />
            <Sheet tone="gold" edge={0} d={box(-4.2, -5.2, 1.8, 7.6)} />
            <Sheet
              tone="gold"
              d="M-3.3-12.6C-4.6-14.7-6.5-15.3-7-14.2-7.3-13.1-5.2-12.4-3.3-12.4-1.4-12.4.7-13.1.4-14.2-.1-15.3-2-14.7-3.3-12.6Z"
            />
          </Cast>
        </Cut>
      </Sleigh>
      <Deer />
      <Sleigh className="hull">
        <Cut>
          <Cast step={1}>
            <Line
              tone="runner"
              width={1.4}
              d="M-8-3.6V-.8M8-3.6V-.8M-15.6-.8H13C17.4-.8 20-2.8 20-6.2"
            />
            <Sheet
              tone="berry"
              d="M-16.4-10.8C-17-13.8-13.2-14.6-12.9-11.8-12.6-8.8-10.6-6.8-7.4-6.6H9.6C12-6.6 13.4-7.6 14-9.2 14.8-11.2 17.6-10.6 17.4-8.2 17.1-5 14.6-2.8 11-2.8H-9.6C-13.8-2.8-15.8-6.2-16.4-10.8Z"
            />
            <Line
              tone="gold"
              width={1}
              d="M-14.8-10.6C-14.4-6.8-12-4.7-8.6-4.7H10.6C13.4-4.7 15.2-6.2 15.7-8.6"
            />
          </Cast>
        </Cut>
      </Sleigh>
      {["a", "b", "c", "d", "e"].map((crumb) => (
        <Sleigh key={crumb} className={`crumb-${crumb}`}>
          <Crumb />
        </Sleigh>
      ))}
      <Sleigh className="mound">
        <Cut>
          <Cast step={1}>
            <Sheet tone="snow" d={mound} />
          </Cast>
        </Cut>
      </Sleigh>
    </Ledge>
  );
}

/* The clock. */

const Midnight = ({ className, children }: PartProps) => (
  <Part className={`christmas-midnight-${className}`}>{children}</Part>
);

/** The case of the clock and its dial, in px. */
const CASE = 8.3;
const DIAL = 6.8;

/** The snow at its back rises to a pillow, whose foot is at 0 0. */
const pillow = hill(
  [
    [-143, 0],
    [-93, -0.4],
    [-53, -1],
    [-29, -0.8],
    [-19, -2],
    [-9, -8],
    [0, -11.4],
    [9, -9.5],
    [19, -3],
    [33, -0.6],
    [67, -1],
    [103, 2.6],
  ],
  16,
);
/** Its ends stay out of sight when it is pulled up. */
const blanket = hill(
  [
    [82, 43],
    [94, 34],
    [104, 28.4],
    [111, 26],
    [119, 26.2],
    [127, 28.6],
    [137, 34],
    [150, 43],
  ],
  56,
);

const Foot = ({ side }: { side: "left" | "right" }) => (
  <Midnight className={`foot-${side}`}>
    <Cut>
      <Cast step={1}>
        <Sheet
          tone="gold"
          d="M-1.1-5H1.1V-1.5C2.5-1.4 3.2-.8 3.2.2H-1.9C-2-.8-1.7-1.4-1.1-1.5Z"
        />
      </Cast>
    </Cut>
  </Midnight>
);

const Bell = ({ side }: { side: "left" | "right" }) => (
  <Midnight className={`bell-${side}`}>
    <Cut>
      <g transform={`rotate(${side === "left" ? -36 : 36})`}>
        <Sheet tone="gold" edge={0} d="M-.8 1.8V-1.8H.8V1.8Z" />
        <Sheet
          tone="gold"
          d="M-4.5-.8C-4.5-4-2.4-5.7 0-5.7S4.5-4 4.5-.8C4.5.1-4.5.1-4.5-.8Z"
        />
        <Sheet tone="gold" d={disc(0, -6, 0.95)} />
      </g>
    </Cut>
  </Midnight>
);

/** Quarters on the dial. Twelve is the dot that the hands wait for. */
const quarters = [90, 180, 270]
  .map((turn) => {
    const place = frame(0, 0, turn);
    return polygon([
      place(4.5, -0.48),
      place(6.1, -0.48),
      place(6.1, 0.48),
      place(4.5, 0.48),
    ]);
  })
  .join("");

/** The noise of the bells: three strokes beside each of them. */
const noise = [-1, 1]
  .flatMap((side) =>
    [70, 92, 114].map((turn) => {
      const place = frame(side * 6.6, -2.4, side * turn);
      return polygon([
        place(7.4, -0.5),
        place(10.4, -0.7),
        place(10.4, 0.7),
        place(7.4, 0.5),
      ]);
    }),
  )
  .join("");

const Clock = () => (
  <Midnight className="clock">
    <Midnight className="halo">
      <Cut>
        <Bloom color={SHINE} strength={0.85} r={[27, 20]} at={[[0, 0]]} />
      </Cut>
    </Midnight>
    <Midnight className="hammer">
      <Cut>
        <Sheet tone="gold" edge={0} d="M-.6 0V-3.6H.6V0Z" />
        <Sheet tone="berry" d={disc(0, -4, 1.45)} />
      </Cut>
    </Midnight>
    <Bell side="left" />
    <Bell side="right" />
    <Midnight className="drum">
      <Cut>
        <Cast step={1}>
          <Sheet tone="drum" d={disc(0, 0, CASE)} />
        </Cast>
      </Cut>
    </Midnight>
    <Midnight className="front">
      <Cut>
        <Sheet tone="berry" d={disc(0, 0, CASE)} />
        <Sheet tone="ivory" edge={0} d={disc(0, 0, DIAL)} />
      </Cut>
      <Midnight className="lit">
        <Cut>
          <Sheet tone="lamp" edge={0} d={disc(0, 0, DIAL)} />
        </Cut>
      </Midnight>
      <Cut>
        <Sheet tone="ink" edge={0} d={quarters} />
        <Sheet tone="berry" edge={0} d={disc(0, -5.3, 0.95)} />
        <Sheet tone="ink" edge={0} d="M-.95.9V-2.6L-.05-3.6 .85-2.6 .95.9Z" />
      </Cut>
      <Midnight className="minute">
        <Cut>
          <Sheet tone="ink" edge={0} d="M-.55 1.1V-5L0-5.8 .55-5V1.1Z" />
        </Cut>
      </Midnight>
      <Cut>
        <Sheet tone="berry" edge={0} d={disc(0, 0, 1.15)} />
      </Cut>
    </Midnight>
    <Midnight className="ring">
      <Cut>
        <Sheet tone="gold" edge={0} d={noise} />
      </Cut>
    </Midnight>
  </Midnight>
);

/** The light of a firework on the pillow, strongest at `from`, which is its side. */
function Shine({ color, from }: { color: string; from: Point }) {
  const id = useId();
  return (
    <Midnight className={`shine-${color}`}>
      <Cut>
        <clipPath id={id}>
          <path d={pillow} />
        </clipPath>
        <g clipPath={`url(#${id})`}>
          <Bloom
            color={`var(--christmas-${color})`}
            strength={1}
            r={40}
            at={[from]}
          />
        </g>
      </Cut>
    </Midnight>
  );
}

/** A small firework: a flower with dots around it, and its light. */
const BURSTS = [
  { rim: "gold", heart: "spark" },
  { rim: "rose", heart: "gold" },
  { rim: "teal", heart: "gold" },
] as const;

function MidnightScene({ intensity }: SeasonalArtProps) {
  return (
    <Ledge
      className="christmas-puppets"
      front={ComposerWing}
      intensity={intensity}
    >
      {BURSTS.map(({ rim, heart }) => (
        <Midnight key={rim} className={`sparks-${rim}`}>
          <Cut>
            <Sheet tone={heart} edge={0} d={dots(8, 10.4, 0.95)} />
            <Sheet tone={rim} edge={0} d={dots(8, 7.4, 0.8, 0.5)} />
          </Cut>
        </Midnight>
      ))}
      {BURSTS.map(({ rim, heart }) => (
        <Midnight key={rim} className={`burst-${rim}`}>
          <Cut>
            <Bloom
              color={`var(--christmas-${rim})`}
              strength={0.5}
              r={17}
              at={[[0, 0]]}
            />
            <Fold tone={rim} edge={0} {...petals(8, 3, 8.6, 2)} />
            <Fold tone={heart} edge={0} {...petals(8, 1.6, 4.4, 1.3, 0.5)} />
          </Cut>
        </Midnight>
      ))}
      <Midnight className="rocket">
        <Cut>
          <Sheet tone="gold" edge={0} d="M-1 1.4H1L0 8.6Z" />
          <Sheet tone="berry" edge={0} d="M-1.3 2V-1.6L0-4 1.3-1.6V2Z" />
        </Cut>
      </Midnight>
      <Midnight className="bank">
        <Cut>
          <Sheet tone="drift" d={pillow} />
        </Cut>
        <Shine color="gold" from={[24, -8]} />
        <Shine color="rose" from={[-24, -8]} />
        <Shine color="teal" from={[26, -8]} />
      </Midnight>
      {["a", "b", "c", "d", "e"].map((crumb) => (
        <Midnight key={crumb} className={`crumb-${crumb}`}>
          <Crumb />
        </Midnight>
      ))}
      <Foot side="left" />
      <Foot side="right" />
      <Clock />
      <Midnight className="flake">
        <Cut>
          <Cast step={1}>
            <Fold tone="snow" {...flake({ r: 3.9, cut: "leaf" })} />
          </Cast>
        </Cut>
      </Midnight>
      <Midnight className="blanket">
        <Cut>
          <Cast step={1}>
            <Sheet tone="quilt" d={blanket} />
          </Cast>
        </Cut>
      </Midnight>
    </Ledge>
  );
}

export const midnight: SeasonalScene = {
  id: "midnight-clock",
  durationMs: 14_000,
  Art: MidnightScene,
};
export const sleigh: SeasonalScene = {
  id: "sleigh-delivery",
  durationMs: 14_000,
  Art: SleighScene,
};
/** The snowman, the bullfinch and the fox, who come from behind this occasion's trim. */
export const winter = winterScenes(ComposerWing);
