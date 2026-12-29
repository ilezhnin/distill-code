// The rubber duck method, played by the inventor.
import { Cast, disc, Line, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { duck, NECK, place } from "./duck";
import { Shine } from "./lit";
import { board, Trace } from "./parts";
import { rect } from "./punch";
import { ComposerWing } from "./trims";

/** It looks to the right here. The score has the same size. */
const SIZE = 0.47;
const at = (d: string, x = 0, y = 0) =>
  place(d, { x: x * SIZE, y: y * SIZE, size: -SIZE });
/** The parts of the head, seen from its neck. */
const inHead = (d: string, x = 0, y = 0) => at(d, NECK[0] - x, -NECK[1] - y);

const Duck = () => (
  <Part className="programmers-duck-duck">
    <Part className="programmers-duck-body">
      <Cut>
        <Cast step={1}>
          <Sheet tone="duck" d={at(duck.body)} />
        </Cast>
      </Cut>
      <Part className="programmers-duck-head">
        <Part className="programmers-duck-jaw">
          <Cut>
            <Sheet tone="bill" d={inHead(duck.lower, 9.6, -8.4)} />
          </Cut>
        </Part>
        <Cut>
          <Cast step={1}>
            <Sheet tone="duck" d={inHead(duck.head)} />
            <Sheet tone="bill" d={inHead(duck.upper)} />
          </Cast>
        </Cut>
        <Part className="programmers-duck-eye">
          <Cut>
            <Sheet tone="eye" edge={0} d={disc(0, 0, 1, 1.2)} />
          </Cut>
        </Part>
      </Part>
      <Part className="programmers-duck-wing">
        <Cut>
          <Cast step={1}>
            <Sheet tone="wing" d={at(duck.wing, -2.6, 13.4)} />
          </Cast>
        </Cut>
      </Part>
    </Part>
  </Part>
);

/** Loops of a cable. Each begins and ends in the knot and runs out into it. */
const LOOPS = {
  one: "M-7 0C4 1 13 -4 11.4 -11.6C9.6 -19 -4.4 -18.4 -5.6 -9.6C-6.2 -3.4 3 .6 9 0",
  two: "M0 0C8 -1.4 11.4 -7.6 7.4 -12.4C3.4 -16.6 -6 -13.6 -5.8 -7.4C-5.6 -3.4 -3 -.8 0 0",
  three:
    "M0 0C5.4 -1 8 -5 5.4 -8.4C2.6 -11.4 -4.2 -9.4 -4 -5C-3.8 -2.4 -2.2 -.6 0 0",
} as const;

const Loop = ({ name, tone }: { name: keyof typeof LOOPS; tone: string }) => (
  <Part className={`programmers-duck-${name}`}>
    <Cut>
      <Cast step={1}>
        <Line tone={tone} width={2} d={LOOPS[name]} />
      </Cast>
    </Cut>
  </Part>
);

const GLASS =
  "M-3.4 -7.6C-3.8 -10 -6.4 -11.4 -6.4 -15C-6.4 -19.6 -3.4 -22 0 -22C3.4 -22 6.4 -19.6 6.4 -15C6.4 -11.4 3.8 -10 3.4 -7.6Z";
const Stand = () => (
  <Cut>
    <g transform="translate(228 31)">
      <Cast step={1}>
        <Sheet
          tone="board"
          d={
            board(
              [
                [-19, 1.4],
                [-11, 3],
              ],
              13,
            ) + rect({ x: -19, y: 0, width: 32, height: 12 })
          }
        />
      </Cast>
      <Trace d="M-15 0L-9 0L-7.6 -1.6L-4 -1.6" />
      <Cast step={1}>
        <Sheet tone="glass" d={GLASS} />
        <Sheet
          tone="brass"
          d={polygon(
            [
              [-3.8, -8.4],
              [3.8, -8.4],
              [5, -2.6],
              [-5, -2.6],
            ],
            0.8,
          )}
        />
      </Cast>
    </g>
  </Cut>
);

export const DuckUntangles = ({ intensity }: SeasonalArtProps) => (
  <Ledge
    className="programmers-puppets"
    front={ComposerWing}
    intensity={intensity}
  >
    <Part className="programmers-duck-set">
      <Stand />
      <Part className="programmers-duck-light">
        <Cut>
          <Shine x={0} y={-14} r={21} color="var(--programmers-ember)" />
          <Cast step={1}>
            <Sheet tone="amber" d={GLASS} />
          </Cast>
        </Cut>
      </Part>
      <Part className="programmers-duck-near">
        <Cut>
          <Line tone="yarn" width={2} d="M0 0L-27 0" />
        </Cut>
      </Part>
      <Part className="programmers-duck-free">
        <Cut>
          <Line tone="yarn" width={2} d="M0 0L40 0" />
        </Cut>
      </Part>
      <Part className="programmers-duck-knot">
        <Loop name="three" tone="yarn-back" />
        <Loop name="two" tone="yarn" />
        <Loop name="one" tone="yarn-back" />
      </Part>
      <Part className="programmers-duck-plug">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="putty"
              d={polygon(
                [
                  [-3.4, -2],
                  [2.4, -2],
                  [5, -0.8],
                  [5, 0.8],
                  [2.4, 2],
                  [-3.4, 2],
                ],
                0.6,
              )}
            />
          </Cast>
        </Cut>
      </Part>
      <Part className="programmers-duck-spark">
        <Cut>
          <Shine x={0} y={0} r={8} color="var(--programmers-ember)" />
          <Sheet tone="amber" edge={0} d={disc(0, 0, 1.7)} />
        </Cut>
      </Part>
    </Part>
    <Duck />
  </Ledge>
);
