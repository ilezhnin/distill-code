// The puppet and the set of scripts/seasonal-scenes/scores/harvest/mouse.mjs.
import type { ReactNode } from "react";
import { Cast, disc, Fold, hill, Line, leaf, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { ear, stalk } from "./cuts";
import { ComposerWing } from "./trims";

const Mouse = ({ name, children }: { name: string; children: ReactNode }) => (
  <Part className={`harvest-mouse-${name}`}>{children}</Part>
);

const grain = leaf({ x: 0, y: 2.3, length: 4.6, width: 2.6, belly: 0.45 });
const Grain = () => (
  <Cut>
    <Cast step={1}>
      <Fold tone="maize" {...grain} />
    </Cast>
  </Cut>
);

const head = ear(
  { x: 0, y: 0.4, turn: 0 },
  { length: 10, nod: 12, rows: 5, awn: 0.28, plump: 0.52 },
);
/** One piece of the straw. Round ends without a cut edge hide the joint. */
const Straw = () => (
  <Cut>
    <Fold
      tone="straw"
      edge={0}
      lit="M0 .8C-.4.8-.8.5-.8 0L-.72-4.6C-.72-5.1-.35-5.3 0-5.3S.72-5.1.72-4.6L.8 0C.8.5.4.8 0 .8Z"
      shade="M.3.75C.6.65.8.4.8 0L.72-4.6C.7-4.9.6-5.1.3-5.25Z"
    />
  </Cut>
);

const Wheat = () => (
  <Mouse name="stem-a">
    <Cut>
      <Sheet
        tone="straw"
        edge={0.3}
        d="M-.4-.4C-3.4-3-4.6-6.4-7.8-7.8-6-4.4-3.6-1-.2.8Z"
      />
    </Cut>
    <Straw />
    <Mouse name="stem-b">
      <Straw />
      <Mouse name="stem-c">
        <Straw />
        <Mouse name="stem-d">
          <Straw />
          <Mouse name="stem-e">
            <Straw />
            <Mouse name="ear">
              <Cut>
                <Cast step={1}>
                  <Line tone="wheat" width={0.45} d={head.awns} />
                  <Sheet tone="straw" edge={0} d={head.core} />
                  <Fold tone="wheat" {...head.grains} />
                </Cast>
              </Cut>
            </Mouse>
          </Mouse>
        </Mouse>
      </Mouse>
    </Mouse>
  </Mouse>
);

const Ear = ({ tone = "fur", r }: { tone?: "fur" | "fur-far"; r: number }) => (
  <Cut>
    <Sheet tone={tone} d={disc(0, -r * 0.72, r)} />
    <Sheet tone="rose" edge={0} d={disc(0.2, -r * 0.62, r * 0.6)} />
  </Cut>
);
const Leg = ({ tone = "fur" }: { tone?: "fur" | "fur-far" }) => (
  <Cut>
    <Sheet
      tone={tone}
      d="M-2.1-1.2C-2-2.9 1.6-3.1 2.2-.8 2.4.5 1.7 1.1 3.3 1.4V2.4H-1.2C-2.2 2.1-2.3.4-2.1-1.2Z"
    />
  </Cut>
);
const Arm = ({ tone = "fur" }: { tone?: "fur" | "fur-far" }) => (
  <Cut>
    <Sheet
      tone={tone}
      d="M-1.1-.8C-.4-1.6 1-1.3 1.2 0L1.7 2.4C1.9 3.1.7 3.4.4 2.8L-.6 1Z"
    />
  </Cut>
);

const Climber = () => (
  <Mouse name="mouse">
    <Mouse name="tail">
      <Cut>
        <Sheet
          tone="tail"
          edge={0.3}
          d="M.8-.9C-2-1.1-4.4-.8-6.6-.5L-6.6.5C-4.4.5-2 .6.6.9Z"
        />
      </Cut>
      <Mouse name="tail-tip">
        <Cut>
          <Sheet
            tone="tail"
            edge={0.3}
            d="M.3-.55C-2.4-.5-4.8-.3-7.4-.1L-7.4.2C-4.8.4-2.4.5.3.55Z"
          />
        </Cut>
      </Mouse>
    </Mouse>
    <Mouse name="hind-far">
      <Leg tone="fur-far" />
    </Mouse>
    <Mouse name="arm-far">
      <Arm tone="fur-far" />
    </Mouse>
    <Cut>
      <Cast step={1}>
        <Sheet
          tone="fur"
          d="M-3.6-2.6C-3.8-6.8.4-9.2 4.4-8.9 7.8-8.6 10-6.4 9.8-3.7 9.6-1.4 7.6-.5 4.8-.5H-.4C-2.4-.5-3.5-1.2-3.6-2.6Z"
        />
        <Sheet
          tone="cream"
          edge={0}
          d="M.6-.7C2.8-2.8 6.6-3.6 9.4-2.6 8.8-1.2 7.2-.7 4.8-.7Z"
        />
      </Cast>
    </Cut>
    <Mouse name="hind">
      <Leg />
    </Mouse>
    <Mouse name="arm">
      <Mouse name="grain">
        <Grain />
      </Mouse>
      <Arm />
    </Mouse>
    <Mouse name="head">
      <Mouse name="side">
        <Mouse name="ear-far">
          <Ear tone="fur-far" r={2.4} />
        </Mouse>
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="fur"
              d="M-3.6.4C-4-2.8-1.4-4.6 1.4-4.2 4.2-3.8 6.8-1.4 7.7.7 7.2 2 5.1 2.6 2.4 2.7-.6 2.9-3.2 2.5-3.6.4Z"
            />
          </Cast>
          <Line tone="fur" width={0.3} d="M5.4 1.2L9.2.6M5.2 1.6L8.8 2.6" />
          <circle className="harvest-nose" cx="7.4" cy="0.6" r="0.95" />
        </Cut>
        <Mouse name="ear-near">
          <Ear r={3} />
        </Mouse>
        <Mouse name="eye">
          <Cut>
            <circle className="harvest-eye" r="1.05" />
            <circle className="harvest-spark" cx="-.3" cy="-.35" r=".32" />
          </Cut>
        </Mouse>
      </Mouse>
      <Mouse name="front">
        <Cut>
          <Sheet tone="fur" d={disc(-3.9, -4.4, 3)} />
          <Sheet tone="fur" d={disc(3.9, -4.4, 3)} />
          <Sheet
            tone="rose"
            edge={0}
            d={disc(-3.9, -4.1, 1.8) + disc(3.9, -4.1, 1.8)}
          />
          <Cast step={1}>
            <Sheet
              tone="fur"
              d="M-4.8-1.2C-4.8-3.8-2.6-5.2 0-5.2S4.8-3.8 4.8-1.2C4.8 1.2 2.4 3.2 0 3.2S-4.8 1.2-4.8-1.2Z"
            />
          </Cast>
          <Sheet
            tone="cream"
            edge={0}
            d="M-2.4 1.4C-2-.1 2-.1 2.4 1.4 1.8 2.8-1.8 2.8-2.4 1.4Z"
          />
          <circle className="harvest-nose" cy="0.7" r="1" />
        </Cut>
        <Mouse name="eyes">
          <Cut>
            <circle className="harvest-eye" cx="-2.3" r="1.1" />
            <circle className="harvest-eye" cx="2.3" r="1.1" />
            <circle className="harvest-spark" cx="-2.6" cy="-.35" r=".34" />
            <circle className="harvest-spark" cx="2" cy="-.35" r=".34" />
          </Cut>
        </Mouse>
      </Mouse>
      <Mouse name="crown">
        <Grain />
      </Mouse>
    </Mouse>
  </Mouse>
);

const others = [
  stalk({
    x: 176,
    base: 33,
    height: 19,
    lean: 4,
    bend: 36,
    length: 11,
    nod: 20,
    rows: 5,
    awn: 0.4,
    plump: 0.52,
    thick: 1.5,
  }),
  stalk({
    x: 184,
    base: 33,
    height: 14,
    lean: 12,
    bend: 44,
    length: 10.4,
    nod: 20,
    rows: 5,
    awn: 0.4,
    plump: 0.52,
    thick: 1.5,
  }),
];
const seeds = ["a", "b", "c", "d", "e", "f", "g"];

export const MouseClimbs = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="harvest-puppets" front={ComposerWing} intensity={intensity}>
    <Mouse name="bank">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="stubble"
            d={hill(
              [
                [-4, 33],
                [40, 31],
                [92, 30.4],
                [134, 29.6],
                [180, 30.2],
                [226, 31.4],
                [262, 34],
              ],
              42,
            )}
          />
        </Cast>
        {others.map(({ straw, core, awns, grains }) => (
          <Cast key={straw} step={1}>
            <Sheet tone="straw" edge={0.3} d={straw + core} />
            <Line tone="chaff" width={0.45} d={awns} />
            <Fold tone="chaff" {...grains} />
          </Cast>
        ))}
      </Cut>
    </Mouse>
    <Wheat />
    <Climber />
    {seeds.map((seed) => (
      <Mouse key={seed} name={`seed-${seed}`}>
        <Grain />
      </Mouse>
    ))}
  </Ledge>
);
