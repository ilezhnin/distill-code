// The dance dragon of the scene: a row of paper lanterns on sticks behind a head with
// a mane. The people who carry it are under the edge. The score is dragon.mjs.
import { at, bough, Cast, disc, Line, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { ComposerWing } from "./trims";

/** The segments from the neck to the tail, and the size of the head. The score has the
 * same numbers. */
const SIZES = Array.from({ length: 11 }, (_, index) => 4.8 - index * 0.16);
const HEAD = 0.85;

const horns = [
  {
    line: [
      [5, -7],
      [3.4, -10],
      [-0.8, -12.2],
    ],
    thick: 2.2,
    thin: 0.9,
  },
  {
    line: [
      [3, -10.2],
      [3.8, -13],
    ],
    thick: 1.4,
    thin: 0.8,
  },
  {
    line: [
      [8.4, -7.6],
      [8, -10.6],
      [5.4, -13],
    ],
    thick: 1.9,
    thin: 0.8,
  },
] as const;

function Segment({ r }: { r: number }) {
  const p = (x: number, y: number) => at(x * r, y * r);
  return (
    <Cast step={1}>
      <Sheet
        tone="gold"
        edge={0.3}
        d={`M${p(-0.62, -0.6)}C${p(-0.6, -1)} ${p(-0.72, -1.24)} ${p(-1.04, -1.48)}C${p(-0.2, -1.54)} ${p(0.34, -1.24)} ${p(0.6, -0.66)}Z`}
      />
      <Sheet tone="skin" d={disc(0, 0, r)} />
      <Sheet
        tone="gold"
        edge={0}
        d={`M${p(0.94, 0.34)}C${p(0.8, 0.74)} ${p(0.42, 1)} ${p(0, 1)}C${p(-0.42, 1)} ${p(-0.8, 0.74)} ${p(-0.94, 0.34)}Q${p(0, 0.74)} ${p(0.94, 0.34)}Z`}
      />
      <Line
        tone="rib"
        width={0.55}
        d={`M${p(-0.66, -0.3)}Q${p(-0.33, 0.14)} ${p(0, -0.3)}Q${p(0.33, 0.14)} ${p(0.66, -0.3)}`}
      />
    </Cast>
  );
}

const Skull = () => (
  <Cut unit={HEAD}>
    <Cast step={1}>
      <Sheet
        tone="gold"
        edge={0.4}
        d={horns.map((horn) => bough(horn).d).join("")}
      />
      <Sheet
        tone="cream"
        edge={0}
        d={
          polygon([
            [15.2, -1.2],
            [17.2, -1.2],
            [16.4, 2.2],
          ]) +
          polygon([
            [10.8, -0.8],
            [12.6, -0.8],
            [11.8, 1.6],
          ])
        }
      />
      <Sheet
        tone="skin"
        d="M-1.5 4.5C-3.6 .5 -3 -6 2.5 -8.4C5.5 -9.7 9 -8.9 10.8 -6.6C12.2 -5.8 13.6 -6 15 -6.8C17.6 -8 20.6 -6.4 20.6 -3.4C20.6 -1.6 19 -.3 17 -.3C13.6 -.5 11 -.1 8.6 1C6.4 2.1 4.4 4.7 1.6 5.2C.2 5.5 -.8 5.2 -1.5 4.5Z"
      />
      <Cast step={1}>
        <Sheet
          tone="gold"
          edge={0.3}
          d="M4.8 -7.4C6.6 -9.6 10.6 -9.6 12.6 -6.6C10.2 -7.6 7.4 -7.8 4.8 -7.4Z"
        />
        <Sheet tone="fruit" edge={0.4} d={disc(18.4, -5, 2)} />
      </Cast>
      <Line
        tone="rib"
        width={0.7}
        d="M1.4 -3.4C3.4 -3.2 4.2 -1 2.8 .4C1.4 1.6 -.4 .4 .2 -1"
      />
    </Cast>
  </Cut>
);

const Head = () => (
  <Part className="lunar-dragon-head">
    <Part className="lunar-dragon-face">
      <Part className="lunar-dragon-mane">
        <Cut unit={HEAD}>
          <Cast step={1}>
            <Sheet
              tone="leaf"
              d="M4 -5.6C1 -8.6 -3.6 -9.6 -7.4 -8.4C-5.4 -7.2 -4.6 -6 -4.4 -4.8C-7.2 -5.6 -10 -4.4 -11.6 -2C-9 -2.2 -7.2 -1.6 -6.2 -.4C-8.6 .2 -10.4 2 -10.8 4.4C-8.4 3 -6.4 2.8 -5 3.6C-6 5.2 -6 7 -5 8.8C-3.4 6.6 -.6 6 3 6.4Z"
            />
          </Cast>
        </Cut>
      </Part>
      <Part className="lunar-dragon-jaw">
        <Cut unit={HEAD}>
          <Sheet tone="maw" edge={0} d="M-2 -1.4L11.6 -3L10.6 -8L0 -6Z" />
          <Cast step={1}>
            <Sheet
              tone="gold"
              edge={0.4}
              d="M8.4 1.4C8 4 6 5.8 3 6.2C3.8 5 3.6 3.6 2.6 2.4Z"
            />
            <Sheet
              tone="skin"
              d="M-2.8 -1.6C0 -1 4 -1.6 7.6 -2.2C9.6 -2.4 11.2 -2.8 12.4 -3.6C13.6 -1.4 12.6 1 9.6 1.8C5.4 3 .8 3.2 -2.6 1.2Z"
            />
          </Cast>
        </Cut>
      </Part>
      <Skull />
      <Part className="lunar-dragon-eye">
        <Cut unit={HEAD}>
          <Sheet tone="cream" edge={0} d={disc(0, 0, 2.7)} />
        </Cut>
        <Part className="lunar-dragon-pupil">
          <Cut unit={HEAD}>
            <Sheet tone="pupil" edge={0} d={disc(0, 0, 1.35)} />
          </Cut>
        </Part>
      </Part>
      <Part className="lunar-dragon-whisker">
        <Cut unit={HEAD}>
          <Line
            tone="rib"
            width={0.9}
            d="M0 0C2.4 2 1.4 5.4 -1.8 5.8C-5 6.2 -6.6 8 -5.6 10.2"
          />
        </Cut>
      </Part>
    </Part>
  </Part>
);

const Pearl = () => (
  <Part className="lunar-dragon-pearl">
    <Cut>
      <Sheet tone="halo" edge={0} lamp={[0, 0, 12]} d={disc(0, 0, 12)} />
    </Cut>
    <Part className="lunar-dragon-wisp">
      <Cut>
        <Sheet
          tone="fruit"
          edge={0.3}
          d="M-3.8 2C-4.8 -.6 -3.4 -2 -3 -3.8C-1.7 -3 -1.1 -2.2 -.9 -1.2C.2 -2.6 .3 -4.2 -.2 -5.8C2.2 -4.6 3.2 -2.6 2.9 -.7C3.8 -1.2 4 -2 3.9 -2.9C5.1 -1 4.7 1 3.8 2Z"
        />
      </Cut>
    </Part>
    <Part className="lunar-dragon-ball">
      <Cut>
        <Cast step={1}>
          <Sheet tone="pearl" lamp={[-1, -5.4, 5.4]} d={disc(0, -4.2, 4.2)} />
          <Line tone="pearl-rim" width={0.6} d={disc(0, -4.2, 3.9)} />
          <Sheet tone="cream" edge={0} d={disc(-1.5, -5.8, 0.9)} />
        </Cast>
      </Cut>
    </Part>
  </Part>
);

export const Dragon = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="lunar-paper" front={ComposerWing} intensity={intensity}>
    {/* The sticks go with their segments and stay behind all of them. */}
    {[9, 7, 5, 3, 1].map((index) => (
      <Part key={index} className={`lunar-dragon-segment-${index}`}>
        <Cut>
          <Line tone="thread" width={0.9} d="M0 0L0 44" />
        </Cut>
      </Part>
    ))}
    <Part className="lunar-dragon-tail">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="leaf"
            d="M2 -3C-2 -4.4 -5.6 -7 -9 -6.8C-7.4 -5.2 -6.8 -3.6 -6.8 -2.2C-9.8 -2.8 -12.2 -1.2 -13.4 1.2C-11 .8 -9 1.2 -7.4 2.4C-8.6 3.6 -8.8 5.2 -8.2 6.8C-5.6 4.8 -2 3.6 2 3Z"
          />
          <Sheet tone="gold" d={disc(0, 0, 3.1)} />
        </Cast>
      </Cut>
    </Part>
    {SIZES.map((r, index) => (
      <Part key={r} className={`lunar-dragon-segment-${index}`}>
        <Cut>
          <Segment r={r} />
        </Cut>
      </Part>
    )).toReversed()}
    <Head />
    <Pearl />
  </Ledge>
);
