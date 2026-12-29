// The paper puppets of buried-treasure: a shovel with a bow, a cross on the beach, a chest,
// and who lives in it. The story is in the score of the scene.
import {
  Cast,
  cut,
  disc,
  Fold,
  hill,
  Line,
  type Point,
  polygon,
  Sheet,
  star,
} from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { frond } from "./shapes";
import { ComposerWing } from "./trims";

const BEACH: readonly Point[] = [
  [30, 34],
  [58, 30.6],
  [92, 29.4],
  [126, 29],
  [162, 28.8],
  [192, 28.2],
  [218, 29.4],
  [246, 34],
];
const course = [66, 77, 88, 99, 110, 121, 132]
  .map((x, index) => `M${x} ${32 - index * 0.16}H${x + 5.4}`)
  .join("");

const FRONDS = [
  { turn: -104, length: 12.6, droop: 8 },
  { turn: 100, length: 13.4, droop: 8.6 },
  { turn: -62, length: 13, droop: 6 },
  { turn: 60, length: 13.6, droop: 6 },
  { turn: -14, length: 9.4, droop: 1.6 },
  { turn: 26, length: 10, droop: 2.4 },
].map((leaf) => ({ x: 0, y: 0, leaves: 5, width: 5, ...leaf }));

const Beach = () => (
  <Part className="pirate-treasure-bank">
    <Cut>
      <Cast step={1}>
        <Sheet
          tone="trunk"
          d="M210.6 32C211 25 210 18 206 12.2L208 11.6C212.4 17.4 213.8 25 213.8 32Z"
        />
        <Sheet tone="sand" d={hill(BEACH, 62)} />
      </Cast>
    </Cut>
    <Part className="pirate-treasure-crown">
      <Cut>
        <Cast step={1}>
          {FRONDS.map((leaf) => (
            <Fold key={leaf.turn} tone="palm" edge={0.35} {...frond(leaf)} />
          ))}
          <Sheet
            tone="trunk"
            edge={0}
            d={disc(-1, 1.4, 1.2) + disc(1.4, 1.6, 1.2)}
          />
        </Cast>
      </Cut>
    </Part>
  </Part>
);

const Cross = () => (
  <Part className="pirate-treasure-cross">
    <Cut>
      <g transform="translate(0 -4.6)">
        <Cast step={1}>
          <Sheet
            tone="cross"
            d={polygon(
              [
                [-6.4, -4.8],
                [-4, -6.6],
                [6.4, 4.8],
                [4, 6.6],
              ],
              0.7,
            )}
          />
        </Cast>
        <Cast step={1}>
          <Sheet
            tone="cross"
            d={polygon(
              [
                [4, -6.8],
                [6.5, -5],
                [-4, 6.6],
                [-6.5, 4.8],
              ],
              0.7,
            )}
          />
        </Cast>
      </g>
    </Cut>
  </Part>
);

const grip = cut(
  "M-4.2 -24.4C-4.2 -25.4 4.2 -25.4 4.2 -24.4L2.6 -19.4C2 -18.4 -2 -18.4 -2.6 -19.4Z",
  "M-2.4 -23.4L2.4 -23.4L1.4 -20.6L-1.4 -20.6Z",
);

/** The blade stands with its tip on 0 0. */
const Spade = () => (
  <Cast step={1}>
    <Fold
      tone="teak"
      lit="M-1.2-19.4H.2V-8H-1.2Z"
      shade="M.2-19.4H1.3V-8H.2Z"
    />
    <Sheet tone="teak" d={grip} />
    <Fold
      tone="steel"
      lit="M-4.4-9.4-1.6-9.4-1.2-10.8H.2V.6C-2.2-.6-4.4-3-4.4-5.6Z"
      shade="M.2-10.8H1.4L1.8-9.4 4.6-9.4V-5.6C4.6-3 2.4-.6.2.6Z"
    />
  </Cast>
);
/** A knot with two ends that hang from it. */
const Bow = () => (
  <Cast step={1}>
    <Fold
      tone="berry"
      lit="M-.6 0-3.6 5.6-1.8 5-1 6.6 .4.4Z"
      shade="M.4 0 3.4 4.8 1.6 4.8 1 6.4-.4.4Z"
    />
    <Sheet
      tone="berry"
      d="M-.4.2C-1.6-2-4.2-2.2-4.4-.4-4.4 1.4-1.8 1.6-.4.2ZM.4.2C1.6-2 4.2-2.2 4.4-.4 4.4 1.4 1.8 1.6.4.2Z"
    />
    <Sheet tone="berry" edge={0} d={disc(0, 0, 1.2)} />
  </Cast>
);

const rays = [-58, -34, -12, 10, 32, 56]
  .map((turn, index) => {
    const long = [23, 21, 17.5, 17.5, 21, 23][index];
    const place = (degrees: number, far: number) =>
      `${(Math.sin((degrees * Math.PI) / 180) * far).toFixed(2)} ${(-Math.cos((degrees * Math.PI) / 180) * far).toFixed(2)}`;
    return `M${place(turn - 90, 1.6)}L${place(turn - 7, long)}Q${place(turn, long + 2)} ${place(turn + 7, long)}L${place(turn + 90, 1.6)}Z`;
  })
  .join("");

const Spark = ({ name, r }: { name: string; r: number }) => (
  <Part className={`pirate-treasure-spark-${name}`}>
    <Cut>
      <Fold tone="spark" edge={0} {...star({ r, points: 4, inner: 0.34 })} />
    </Cut>
  </Part>
);

const Inside = () => (
  <Part className="pirate-treasure-box-back">
    <Cut>
      <Sheet
        tone="hollow"
        edge={0}
        d={polygon([
          [-10, -8.8],
          [10, -8.8],
          [9.6, -2],
          [-9.6, -2],
        ])}
      />
    </Cut>
    <Part className="pirate-treasure-gleam">
      <Cut>
        <Sheet tone="gleam" edge={0} lamp={[0, 0, 22]} d={rays} />
        <Sheet
          tone="gleam"
          edge={0}
          lamp={[0, 0, 15]}
          d={disc(0, -1, 15, 12)}
        />
      </Cut>
    </Part>
    <Spark name="a" r={3} />
    <Spark name="b" r={2.4} />
    <Spark name="c" r={2.7} />
  </Part>
);

const Chest = () => (
  <Part className="pirate-treasure-box">
    <Cut>
      <Cast step={1}>
        <Fold
          tone="hull"
          lit="M-10.8-8.6H2V0H-10Z"
          shade="M2-8.6H10.8L10 0H2Z"
        />
        <Sheet
          tone="brass"
          edge={0}
          d="M-8.4-8.6H-6V0H-7.8ZM8.4-8.6H6V0H7.8ZM-10.9-8.8H10.9V-7.4H-10.8Z"
        />
        <Sheet
          tone="brass"
          d={polygon(
            [
              [-2.2, -8],
              [2.2, -8],
              [2.2, -4.6],
              [0, -3.2],
              [-2.2, -4.6],
            ],
            0.4,
          )}
        />
        <Sheet tone="hollow" edge={0} d={disc(0, -5.9, 0.8)} />
      </Cast>
    </Cut>
    <Part className="pirate-treasure-lid">
      <Cut>
        <Cast step={1}>
          <Fold
            tone="hull"
            lit="M-21.4.2V-1.4C-21.4-4.6-19.2-6.4-15.8-6.4H-8.4V.2Z"
            shade="M-8.4-6.4H-5.4C-2-6.4.2-4.6.2-1.4V.2H-8.4Z"
          />
          <Sheet
            tone="brass"
            edge={0}
            d="M-19-6.1C-18.2-6.4-17.4-6.4-16.8-6.4V.2H-19ZM-4.4-6.4C-3.6-6.4-2.8-6.3-2.2-6.1V.2H-4.4ZM-21.5-1.2H.3V.3H-21.5Z"
          />
        </Cast>
      </Cut>
    </Part>
  </Part>
);

const Grain = ({ name, r }: { name: string; r: number }) => (
  <Part className={`pirate-treasure-sand-${name}`}>
    <Cut>
      <Sheet
        tone="sand"
        edge={0.35}
        d={polygon(
          [
            [-r, -r * 0.3],
            [-r * 0.1, -r],
            [r, -r * 0.2],
            [r * 0.4, r * 0.9],
            [-r * 0.6, r * 0.8],
          ],
          r * 0.5,
        )}
      />
    </Cut>
  </Part>
);

export const Treasure = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="pirate-puppets" front={ComposerWing} intensity={intensity}>
    <Part className="pirate-treasure-set">
      <Beach />
      <Part className="pirate-treasure-heap">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="sand"
              d={hill(
                [
                  [-14, 1],
                  [-7, -3.4],
                  [0, -6],
                  [6, -3.8],
                  [14, 1],
                ],
                2,
              )}
            />
          </Cast>
        </Cut>
      </Part>
      <Cross />
      <Inside />
      <Part className="pirate-treasure-small">
        <Cut unit={0.52}>
          <Spade />
        </Cut>
        <Part className="pirate-treasure-ribbon">
          <Cut unit={0.62}>
            <Bow />
          </Cut>
        </Part>
      </Part>
      <Chest />
      <Part className="pirate-treasure-shovel">
        <Cut unit={0.94}>
          <Spade />
        </Cut>
        <Part className="pirate-treasure-bow">
          <Cut>
            <Bow />
          </Cut>
        </Part>
      </Part>
      <Grain name="a" r={1.6} />
      <Grain name="b" r={1.3} />
      <Grain name="c" r={1.8} />
      <Grain name="d" r={1.1} />
      <Grain name="e" r={1.4} />
      <Grain name="f" r={1.2} />
      <Part className="pirate-treasure-lip">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="shore"
              d={hill(
                [
                  [24, 34.4],
                  [54, 32],
                  [96, 31.4],
                  [140, 30.8],
                  [168, 30.6],
                  [204, 31.4],
                  [236, 34.4],
                ],
                44,
              )}
            />
          </Cast>
          <Line tone="cross" width={1.3} d={course} />
        </Cut>
      </Part>
    </Part>
  </Ledge>
);
