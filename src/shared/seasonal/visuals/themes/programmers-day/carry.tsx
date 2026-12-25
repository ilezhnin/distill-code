// The scene of day 256: eight lamps count, and the ninth is the day itself.
import { Cast, disc, Line, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { Shine } from "./lit";
import { board, Trace } from "./parts";
import { card, holes, rect } from "./punch";
import { ComposerWing } from "./trims";

/** The board lies a little higher than the tape in front of it. */
const EDGE = 31;
const BOARD = board(
  [
    [58, 0],
    [63, 2.6],
    [68, 4],
    [234, 2.6],
  ],
  241,
);

const dome = (half: number, height: number) =>
  `M${-half} -2.4L${-half} ${half - height + 0.6}C${-half} ${-height - 1.2} ${half} ${-height - 1.2} ${half} ${half - height + 0.6}L${half} -2.4Z`;

function Lamp({
  bit,
  half,
  height,
  tone,
  halo,
}: {
  bit: number;
  half: number;
  height: number;
  tone: "phosphor" | "amber";
  halo: number;
}) {
  const glass = dome(half, height);
  return (
    <Part className={`programmers-carry-bit-${bit}`}>
      <Cut>
        <Cast step={1}>
          <Sheet tone="glass" d={glass} />
          <Sheet
            tone="brass"
            d={polygon(
              [
                [-half - 0.4, -3],
                [half + 0.4, -3],
                [half + 1, 1],
                [-half - 1, 1],
              ],
              0.6,
            )}
          />
        </Cast>
      </Cut>
      <Part className={`programmers-carry-on-${bit}`}>
        <Cut>
          <Shine
            x={0}
            y={-height * 0.55}
            r={halo}
            color={`var(--programmers-${tone === "amber" ? "ember" : "phosphor"})`}
          />
          <Cast step={1}>
            <Sheet tone={tone} d={glass} />
          </Cast>
        </Cut>
      </Part>
    </Part>
  );
}

const WALKING = "M-11 -3L-13 5M5 -3L4 5";
const STANDING = "M-3 -3L-4 5M13 -3L15 5";
/** Drawn in thirds of a px, looking to the right. */
const UNIT = 0.31;

/** A ladybird: the only bug here that anybody may call one. */
const Bug = () => (
  <Part className="programmers-carry-bug">
    <Part className="programmers-carry-legs-far">
      <Cut unit={UNIT}>
        <Line tone="coal" width={2.6} d={STANDING} />
      </Cut>
    </Part>
    <Part className="programmers-carry-head">
      <Cut unit={UNIT}>
        <Line
          tone="coal"
          width={1.8}
          d="M7 -7Q10 -14 15 -16M10 -4Q15 -9 20 -9"
        />
        <Cast step={1}>
          <Sheet tone="coal" d={disc(4, -0.4, 8.2)} />
        </Cast>
        <Sheet tone="paper" edge={0} d={disc(7.4, -2.6, 2.5)} />
        <Sheet tone="spot" edge={0} d={disc(8.2, -2.4, 1.1)} />
      </Cut>
    </Part>
    <Part className="programmers-carry-wing">
      <Cut unit={UNIT}>
        <Cast step={1}>
          {/* It points up behind the open shell. */}
          <Sheet
            tone="film"
            d="M1 2.6C-4 -10.6 -18.2 -27.8 -32 -26.4C-40.4 -22.4 -35.4 -9.2 -20.8 -2.6C-11.6 1.4 -3.8 3.8 1 2.6Z"
          />
        </Cast>
      </Cut>
    </Part>
    <Cut unit={UNIT}>
      <Sheet
        tone="coal"
        edge={0}
        d="M-19 1C-18 -12 -8 -20 2 -20C12 -20 18 -12 19 1Z"
      />
    </Cut>
    <Part className="programmers-carry-shell">
      <Cut unit={UNIT}>
        <Cast step={1}>
          <Sheet
            tone="bug"
            d="M-36 17C-37 -3 -25 -12.6 -11 -12.6C1 -12.6 7 -4 7.4 8C7.4 13 6 17 4 17Z"
          />
        </Cast>
        <Sheet
          tone="spot"
          edge={0}
          d={disc(-22, 3.4, 4.6) + disc(-9.4, -4, 4) + disc(-7.6, 9.4, 3.8)}
        />
      </Cut>
    </Part>
    <Part className="programmers-carry-legs-near">
      <Cut unit={UNIT}>
        <Line tone="coal" width={2.6} d={WALKING} />
      </Cut>
    </Part>
  </Part>
);

const LIFT = { x: -11, y: 0, width: 22, height: 13 };
/** A punched card on a stick: the ferry for somebody who sits in the way. */
const Lift = () => (
  <Part className="programmers-carry-lift">
    <Cut>
      <Line tone="brass" width={2} d="M0 10L0 44" />
      <Cast step={1}>
        <Sheet tone="card-back" d={card(LIFT, 3.4)} />
        <Sheet
          tone="punched"
          edge={0}
          d={holes(
            "PLEASE",
            { x: -8, y: 1.6, width: 16, height: 10.6 },
            [1.4, 1.3],
          )}
        />
      </Cast>
    </Cut>
  </Part>
);

export const CarryTheOne = ({ intensity }: SeasonalArtProps) => (
  <Ledge
    className="programmers-puppets"
    front={ComposerWing}
    intensity={intensity}
  >
    <Part className="programmers-carry-set">
      <Lift />
      <Cut>
        <g transform={`translate(0 ${EDGE})`}>
          <Cast step={1}>
            <Sheet
              tone="board"
              d={BOARD + rect({ x: 58, y: 0, width: 183, height: 12 })}
            />
          </Cast>
          <Trace
            d="M84 -1.6L230 -1.6"
            vias={[
              [84, -1.6],
              [230, -1.6],
            ]}
          />
        </g>
      </Cut>
      <Lamp bit={9} half={5.6} height={14.6} tone="amber" halo={22} />
      {[8, 7, 6, 5, 4, 3, 2, 1].map((bit) => (
        <Lamp
          key={bit}
          bit={bit}
          half={3.8}
          height={12}
          tone="phosphor"
          halo={14}
        />
      ))}
      <Bug />
      <Part className="programmers-carry-one">
        <Cut>
          <Shine x={0} y={0} r={8} color="var(--programmers-ember)" />
          <Sheet tone="amber" edge={0} d={disc(0, 0, 1.7)} />
        </Cut>
      </Part>
    </Part>
  </Ledge>
);
