// A wish slips its thread and becomes the star that was missing in a row. The moves are
// in scripts/seasonal-scenes/scores/tanabata/wish-on-wind.mjs.
import { Cast, cut, Fold, Line, polygon, Sheet, star } from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { blade, bunch, cane, join } from "./bamboo";
import { shine } from "./stars";
import { ComposerWing } from "./trims";

const Piece = ({ className, children }: PartProps) => (
  <Part className={`tanabata-wish-on-wind-${className}`}>{children}</Part>
);

/** The cane that comes up behind the wing. Its 0 0 is its root under the edge. */
const bow = cane({
  line: [
    [0, 0],
    [-1, -20],
    [9, -34],
    [30, -39.4],
    [56, -38],
    [78, -30],
  ],
  thick: 3.6,
  thin: 1.1,
  joint: [11, 8],
});
const leaves = join(
  ...(
    [
      [0.3, 288, 4, 15],
      [0.47, 306, 4, 13],
      [0.62, 70, 4, 13],
      [0.8, 300, 3, 11],
      [0.88, 72, 4, 13],
      [1, 112, 6, 15],
    ] as const
  ).map(([share, turn, count, length], index) => {
    const { x, y } = bow.at(share);
    return bunch({
      x,
      y,
      turn,
      reach: 2,
      count,
      length,
      fan: 88,
      seed: `bow ${index}`,
    }).leaves;
  }),
);

/** A strip from `top` to `foot`, 5.6 px wide. */
const strip = (top: number, foot: number) =>
  polygon([
    [-2.8, top],
    [2.8, top],
    [2.8, foot],
    [-2.8, foot],
  ]);
const hole = (y: number, tall: number, wide: number) =>
  polygon([
    [0, y - tall],
    [wide, y],
    [0, y + tall],
    [-wide, y],
  ]);
/** A guest of the wind: a whole strip that hangs from its thread. */
const Tag = ({ tone, length }: { tone: string; length: number }) => (
  <Cut>
    <Cast step={1}>
      <Sheet
        tone={tone}
        d={cut(
          strip(0, length),
          hole(length * 0.36, 2.2, 1.3),
          hole(length * 0.7, 1.5, 0.9),
        )}
      />
    </Cast>
  </Cut>
);
const Thread = ({ length }: { length: number }) => (
  <Cut>
    <Line tone="thread" width={0.6} d={`M0-.4V${length + 0.6}`} />
  </Cut>
);

const Star = ({ tone, r = 5 }: { tone: string; r?: number }) => {
  const { behind, front } = shine(0, 0, r, 0);
  return (
    <Cut>
      <Cast step={1}>
        <Fold tone={tone} edge={0.3} {...behind} />
        <Fold tone={tone} edge={0.35} {...front} />
      </Cast>
    </Cut>
  );
};
/** A ring of small cuttings that flies apart when the star opens. */
const sparks = join(
  ...Array.from({ length: 8 }, (_, index) => {
    const angle = ((index + 0.5) / 8) * Math.PI * 2;
    const far = index % 2 ? 9.6 : 7.8;
    return star({
      x: Math.sin(angle) * far,
      y: -Math.cos(angle) * far * 0.86,
      r: index % 2 ? 1.3 : 1.9,
      points: 4,
      inner: 0.36,
    });
  }),
);
/** The wind: two lines, and one of them ends in a curl. */
const Wind = () => (
  <Cut>
    <Line
      tone="wind"
      width={0.9}
      d="M-30 1C-16-3-2 2 12-1.4 20-3.6 21-9 15.6-8.6 12.4-8 13-4.6 16-5"
    />
    <Line tone="wind" width={0.7} d="M-22 6.4C-10 3.4 2 7 18 3.4" />
  </Cut>
);
const passing = blade({ x: -4, y: 0, turn: 90, length: 8, width: 2.4 });
const Leaf = () => (
  <Cut>
    <Cast step={1}>
      <Fold tone="cut-lamp" edge={0.35} {...passing} />
    </Cast>
  </Cut>
);

export function WishOnWind({ intensity }: SeasonalArtProps) {
  return (
    <Ledge
      className="tanabata-paper"
      front={ComposerWing}
      intensity={intensity}
    >
      <Piece className="gap">
        <Star tone="gap" />
      </Piece>
      {[0, 1, 3, 4].map((index) => (
        <Piece key={index} className={`star-${index}`}>
          <Star tone="weaver" />
        </Piece>
      ))}
      <Piece className="burst">
        <Cut>
          <Fold tone="spark" edge={0} {...sparks} />
        </Cut>
      </Piece>
      <Piece className="star-2">
        <Star tone="wished" r={5.4} />
      </Piece>
      <Piece className="cane">
        <Piece className="thread-a">
          <Thread length={4} />
          <Piece className="tag-a">
            <Tag tone="honey" length={13} />
          </Piece>
        </Piece>
        <Piece className="thread">
          <Thread length={4} />
          <Piece className="tag-b">
            <Tag tone="rose" length={14.2} />
          </Piece>
        </Piece>
        <Piece className="thread-c">
          <Thread length={3} />
          <Piece className="tag-c">
            <Tag tone="indigo" length={12} />
          </Piece>
        </Piece>
        <Cut>
          <Cast step={1}>
            <Fold tone="cane" edge={0.4} {...bow} />
            <Fold tone="leaf" edge={0.4} {...leaves} />
          </Cast>
        </Cut>
      </Piece>
      <Piece className="gust">
        <Wind />
      </Piece>
      <Piece className="gust-low">
        <Wind />
      </Piece>
      <Piece className="leaf-a">
        <Leaf />
      </Piece>
      <Piece className="leaf-b">
        <Leaf />
      </Piece>
      <Piece className="wish">
        <Piece className="wish-foot">
          <Cut>
            <Cast step={1}>
              <Sheet
                tone="rose"
                d={cut(strip(-0.5, 5.6), hole(2.9, 1.5, 0.9))}
              />
            </Cast>
          </Cut>
        </Piece>
        <Cut>
          <Sheet tone="rose" d={strip(-1.9, 1.9)} />
        </Cut>
        <Piece className="wish-top">
          <Cut>
            <Cast step={1}>
              <Sheet
                tone="rose"
                d={cut(strip(-5.6, 0.5), hole(-2.7, 2.2, 1.35))}
              />
            </Cast>
          </Cut>
        </Piece>
      </Piece>
    </Ledge>
  );
}
