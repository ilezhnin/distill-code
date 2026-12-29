// The puppets and the set of scripts/seasonal-scenes/scores/harvest/scarecrow.mjs.
import type { ReactNode } from "react";
import { Cast, disc, Fold, grass, hill, Line, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { sheaf } from "./cuts";
import { ComposerWing } from "./trims";

const Man = ({ name, children }: { name: string; children?: ReactNode }) => (
  <Part className={`harvest-scarecrow-${name}`}>{children}</Part>
);

const Arm = ({ side }: { side: "left" | "right" }) => {
  const flip = side === "left" ? 1 : -1;
  const p = (x: number, y: number) => [x * flip, y] as const;
  const sleeve = polygon(
    [p(2.4, -2.2), p(-14.2, -2), p(-15.8, 0.5), p(-14.8, 3.2), p(2.4, 2.6)],
    0.8,
  );
  const straw = polygon([
    p(-13.6, -1.6),
    p(-20, -3),
    p(-17, -0.9),
    p(-21.8, -0.2),
    p(-17.2, 0.5),
    p(-20.8, 2.4),
    p(-16.6, 1.8),
    p(-18.4, 4.4),
    p(-13.6, 2.3),
  ]);
  return (
    <Man name={`arm-${side}`}>
      <Cut>
        <Cast step={1}>
          <Sheet tone="wheat" edge={0.3} d={straw} />
          <Sheet tone="slate" d={sleeve} />
        </Cast>
        <Line
          tone="wheat"
          width={0.8}
          d={`M${-13.4 * flip} -2.2L${-13 * flip} 3`}
        />
      </Cut>
    </Man>
  );
};

/** The brim lies on 0 0. */
const Hat = () => (
  <Cut>
    <Cast step={1}>
      <Sheet
        tone="ember"
        d="M-3.9.6C-4.3-3-3.2-5.6-1.7-6.1-.7-5.3.6-5.4 1.6-6.4 3.2-5.4 4.2-3 3.9.6Z"
      />
      <Sheet
        tone="wheat"
        edge={0}
        d="M-4-1.2C-1.4-.5 1.4-.5 4-1.2L4 .7C1.4 1.3-1.4 1.3-4 .7Z"
      />
      <Sheet
        tone="ember"
        d="M-7.4.2C-5.2-.5-4.4.3-3.6.6-1.4 1.2 1.4 1.2 3.6.6 4.4.3 5.2-.5 7.4.2 5.4 2.4-5.4 2.4-7.4.2Z"
      />
    </Cast>
  </Cut>
);

const Scarecrow = () => (
  <Man name="man">
    <Cut>
      <Sheet
        tone="twig"
        d={polygon([
          [-1, -18],
          [1, -18],
          [1.1, 4],
          [-1.1, 4],
        ])}
      />
    </Cut>
    <Man name="coat">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="wheat"
            edge={0.3}
            d={polygon([
              [-4.6, 6],
              [4.8, 6],
              [5.4, 9.9],
              [3.2, 8.5],
              [1.4, 10.4],
              [-0.6, 8.6],
              [-2.6, 10.3],
              [-3.6, 8.5],
              [-5.8, 9.6],
            ])}
          />
          <Sheet
            tone="slate"
            d="M-5-.9C-2.4-1.8 2.4-1.8 5-.9L5.2 3 6.2 7.8 3.8 7 1.4 8.2-.8 6.9-3.4 8.1-6 7.3-5.2 3Z"
          />
          <Sheet tone="ember" edge={0.3} d="M1.7 4.1L4.3 3.7 4.6 6 1.9 6.4Z" />
        </Cast>
        <Line tone="wheat" width={0.9} d="M-5.3 2.6Q0 4 5.3 2.6" />
        <Line tone="hole" width={0.5} d="M0-1.2V2.8M0 4V7" />
      </Cut>
    </Man>
    <Arm side="left" />
    <Arm side="right" />
    <Man name="head">
      <Man name="tuft">
        <Cut>
          <Sheet
            tone="wheat"
            edge={0.3}
            d="M-2.4 1.6L-4.6-2.6-1.9-.9-1.4-5-.2-1.3 1.8-4.6 1.6-.9 4.4-2.4 2.4 1.6Z"
          />
        </Cut>
      </Man>
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="wheat"
            edge={0.3}
            d="M-2.2-.4L-4.4 2.6-1.8 1.5-.8 3.8.6 1.6 3 3.4 2.3-.4Z"
          />
          <Sheet
            tone="sack"
            d="M-4.7-4.6C-5-7.9-2.7-9.6 0-9.6S5-7.9 4.7-4.6C4.5-1.8 3-.5 1.7-.1L2.4 1.4H-2.4L-1.7-.1C-3-.5-4.5-1.8-4.7-4.6Z"
          />
        </Cast>
        <Line tone="straw" width={0.9} d="M-2 .5H2" />
        <Sheet
          tone="rose"
          edge={0}
          d={disc(-3, -2.9, 1.15) + disc(3, -2.9, 1.15)}
        />
        <Sheet tone="rose" edge={0} d="M-.7-4L.7-4 0-2.8Z" />
      </Cut>
      <Man name="look">
        <Cut>
          <circle className="harvest-eye" cx="-2" r="0.9" />
          <circle className="harvest-eye" cx="2" r="0.9" />
          <circle className="harvest-spark" cx="-2.25" cy="-0.3" r="0.3" />
          <circle className="harvest-spark" cx="1.75" cy="-0.3" r="0.3" />
        </Cut>
      </Man>
      <Man name="plain">
        <Cut>
          <Line tone="hole" width={0.55} d="M-1.2.1H1.2" />
        </Cut>
      </Man>
      <Man name="smile">
        <Cut>
          <Line tone="hole" width={0.6} d="M-2-.4Q0 1.7 2-.4" />
        </Cut>
      </Man>
      <Man name="hat-on">
        <Hat />
      </Man>
    </Man>
  </Man>
);

const OpenWing = ({ tone }: { tone: "rook" | "rook-far" }) => (
  <Cut>
    <Sheet
      tone={tone}
      d="M2.8-.9C4.2 2.7 1.8 8.1-7 11.4L-6.4 9.6-8.6 9.4-7.4 7.8-9.8 6.8C-8.2 4.5-6.2 1-3.4-1.4-1.5-2.4 1.4-2.4 2.8-.9Z"
    />
  </Cut>
);

/** A crow that looks to the right and stands on 0 0. */
const Crow = ({ name }: { name: "one" | "two" }) => (
  <Man name={name}>
    <Cut>
      <Sheet
        tone="twig"
        edge={0}
        d="M-1.5-2.4H-.6V-.5L.7 0V.7H-1.7ZM1.3-2.4H2.2V-.5L3.5 0V.7H1.1Z"
      />
    </Cut>
    <Man name={`${name}-body`}>
      <Man name={`${name}-far`}>
        <OpenWing tone="rook-far" />
      </Man>
      <Man name={`${name}-tail`}>
        <Cut>
          <Sheet tone="rook" d="M1.4-1.8L-7.4-.4-6.2.7-7 2 1 1.7Z" />
        </Cut>
      </Man>
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="rook"
            d="M-5.4.6C-5.4-3-2.4-4.9.8-4.9 4.1-4.9 5.9-2.6 5.7.3 5.4 2.9 3 4.3 0 4.3-3.2 4.3-5.4 3-5.4.6Z"
          />
        </Cast>
      </Cut>
      <Man name={`${name}-head`}>
        <Man name={`${name}-side`}>
          <Cut>
            <Sheet
              tone="cane"
              edge={0.3}
              d="M3-2.9C5.4-3 7.6-1.9 8.8-.2 7-.1 4.8.4 3 .6Z"
            />
            <Sheet tone="rook" d={disc(0.6, -1.4, 3.6)} />
            <circle className="harvest-glint" cx="1.9" cy="-2.1" r="1" />
            <circle className="harvest-eye" cx="2.1" cy="-2.1" r=".55" />
          </Cut>
        </Man>
        <Man name={`${name}-front`}>
          <Cut>
            <Sheet tone="rook" d={disc(0.4, -1.4, 3.8, 3.6)} />
            <circle className="harvest-glint" cx="-1.3" cy="-2.1" r="1" />
            <circle className="harvest-glint" cx="2.1" cy="-2.1" r="1" />
            <circle className="harvest-eye" cx="-1.2" cy="-2" r=".55" />
            <circle className="harvest-eye" cx="2" cy="-2" r=".55" />
            <Fold
              tone="cane"
              edge={0.3}
              lit="M.4-1.5L-1.1-.5.4 2.2Z"
              shade="M.4-1.5L1.9-.5.4 2.2Z"
            />
          </Cut>
        </Man>
      </Man>
      <Man name={`${name}-shut`}>
        <Cut>
          <Sheet
            tone="rook"
            d="M1.8-1.6C3.4-.4 3.2 2-.2 3.4-3 4.4-6 4.6-8.4 4-5.6 2.4-4.4-.4-2.2-1.8-.8-2.4.8-2.4 1.8-1.6Z"
          />
        </Cut>
      </Man>
      <Man name={`${name}-open`}>
        <OpenWing tone="rook" />
      </Man>
    </Man>
  </Man>
);

const stooks = [
  sheaf({ x: 192, base: 31.6, height: 15 }),
  sheaf({ x: 205, base: 32, height: 11, ears: 5 }),
];
const tufts =
  grass({ x: 84, base: 32, width: 10, height: 7, blades: 5, seed: "left" }) +
  grass({ x: 172, base: 32, width: 9, height: 6, blades: 5, seed: "right" });

export const ScarecrowTries = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="harvest-puppets" front={ComposerWing} intensity={intensity}>
    <Man name="bank">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="stubble"
            d={hill(
              [
                [-4, 33],
                [44, 31.2],
                [96, 30.2],
                [130, 29.6],
                [176, 30.4],
                [222, 31.4],
                [262, 34],
              ],
              42,
            )}
          />
        </Cast>
        <Sheet tone="straw" edge={0.3} d={tufts} />
        {stooks.map(({ straw, ears, band }) => (
          <Cast key={band} step={1}>
            <Fold tone="straw" {...straw} />
            <Fold tone="wheat" {...ears} />
            <Sheet tone="apple" edge={0} d={band} />
          </Cast>
        ))}
      </Cut>
    </Man>
    <Scarecrow />
    <Crow name="one" />
    <Man name="hat-off">
      <Hat />
    </Man>
    <Crow name="two" />
  </Ledge>
);
