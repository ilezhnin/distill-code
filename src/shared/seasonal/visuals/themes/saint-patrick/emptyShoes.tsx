// Scene: a pair of buckled shoes on a flat stone. Nobody is in them, and they cannot
// keep still.
import {
  Cast,
  cut,
  Fold,
  hill,
  join,
  leaf,
  Line,
  polygon,
  Sheet,
} from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { Sparks } from "./sparks";
import { ComposerWing } from "./trims";
import "./scenes.css";

const part = (name: string) => `patrick-empty-shoes-${name}`;

/* One shoe that points to the right. The 0 0 of these shapes is the heel's back corner on
   the floor, and they are drawn five times as large as they are shown. */
const UNIT = 0.2;
const HEEL = "M1 -9H26L23 0H3Z";
const SOLE =
  "M0 -13H28C40 -11 50 -6 62 -5C76 -5 90 -7 99 -13C101 -10 101 -7 98 -5C88 1 72 1 60 0C48 -1 38 -7 26 -9H1Z";
const UPPER =
  "M0 -13C-3 -28 -3 -42 1 -54C12 -47 25 -45 35 -48L39 -62C45 -66 53 -63 54 -57C62 -45 74 -38 85 -33C97 -28 103 -20 99 -13C90 -7 76 -5 62 -5C50 -6 40 -11 28 -13Z";
const INSIDE = "M1 -54C9 -60 26 -61 39 -57L35 -48C25 -45 12 -47 1 -54Z";
const CAP =
  "M78 -36C70 -28 68 -15 72 -5.4C82 -5.4 92 -7.6 99 -13C103 -20 97 -28 85 -33Z";
const COUNTER =
  "M0 -13C-3 -28 -3 -42 1 -54C6 -51 11 -49 16 -48C20 -36 20 -24 17 -13Z";
/** A frame that lies on the instep. */
const frameOf = (size: number) =>
  polygon(
    [
      [61 - size * 0.42, -43 - size * 0.85],
      [61 + size * 0.79, -43 - size * 0.22],
      [61 + size * 0.42, -43 + size * 0.85],
      [61 - size * 0.79, -43 + size * 0.22],
    ],
    size * 0.22,
  );
const BUCKLE = cut(frameOf(11), frameOf(5.8));

/** The heel is the pin of the shoe, and the ball of the foot, 62 units before it, the
 * pin of all that is drawn: so it can stand on either. */
const BALL = 62;

const Shoe = ({ tone }: { tone: "leather" | "leather-far" }) => (
  <Cut unit={UNIT}>
    <g transform={`translate(${-BALL} 0)`}>
      <Cast step={1}>
        <Sheet tone="lining" d={INSIDE} edge={0} />
        <Sheet tone="heel" d={HEEL} />
        <Sheet tone={tone} d={UPPER} edge={2.2} />
        <Sheet tone={`${tone}-cap`} d={CAP} edge={2} />
        <Sheet tone={`${tone}-cap`} d={COUNTER} edge={0} />
        <Sheet tone="heel" d={SOLE} edge={1.6} />
      </Cast>
      <Line tone="stitch" width={1.6} d="M22 -17C34 -15 44 -10 56 -9.4" />
      <Cast step={1}>
        <Sheet tone="gold" d={BUCKLE} edge={1.6} />
      </Cast>
    </g>
  </Cut>
);

/** The lace, tied: two loops and two ends. */
const loops = join(
  leaf({ turn: -62, length: 21, width: 12, belly: 0.62 }),
  leaf({ turn: 58, length: 21, width: 12, belly: 0.62 }),
);
const Bow = () => (
  <Cut unit={UNIT}>
    <Cast step={1}>
      <Line tone="lace" width={3.6} d="M-1 1Q-9 6 -10 15M1 1Q8 7 14 12" />
      <Fold tone="lace" {...loops} edge={1.2} />
      <Sheet
        tone="lace"
        d={polygon(
          [
            [-4, -4],
            [4, -4],
            [4, 4],
            [-4, 4],
          ],
          2,
        )}
        edge={1}
      />
    </Cast>
  </Cut>
);
/** Half of the long end of the undone lace, as in the score. */
const HALF = 62.5;
/** It hangs from the knot and turns into the knee, and the other half takes that turn
 * over. Drawn for a knee that is bent, which it mostly is. */
const UPPER_HALF = `M0 0C${-0.06 * HALF} ${0.4 * HALF} ${0.3 * HALF} ${0.74 * HALF} 0 ${HALF}`;
const LOWER_HALF = `M0 0C${0.3 * HALF} ${0.1 * HALF} ${0.16 * HALF} ${0.72 * HALF} 0 ${HALF}`;
const SHORT_END = "M0 0C9 5 -7 18 0 32";
/** The undone lace is dark at its rim, or it would be lost on the leather or on a white
 * window. */
const LaceRim = ({ d }: { d: string }) => (
  <Cut unit={UNIT}>
    <Line tone="lace-rim" width={6.4} d={d} />
  </Cut>
);
const LaceCord = ({ d }: { d: string }) => (
  <Cut unit={UNIT}>
    <Line tone="lace" width={4} d={d} />
  </Cut>
);

const SLAB =
  "M-56 -0.6C-56.4 -1.8 -55 -2.6 -53 -2.7L-20 -2.6 18 -2.8 52 -2.6C55 -2.6 56.4 -1.8 56 -0.8L53.6 5H-52.6Z";
/** The face of the stone under its trodden top. */
const FACE = "M-55.8 -0.7L-22 -0.4 10 -1 55.8 -0.6 53.6 5H-52.6Z";

export const EmptyShoes = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="patrick-paper" front={ComposerWing} intensity={intensity}>
    <Part className={part("field")}>
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="field"
            d={hill(
              [
                [48, 1],
                [90, -3],
                [150, -4.4],
                [212, -3],
                [262, 1],
              ],
              4,
            )}
          />
        </Cast>
      </Cut>
    </Part>
    <Part className={part("stone")}>
      <Cut>
        <Cast step={1}>
          <Sheet tone="lime" d={SLAB} />
          <Sheet tone="slate" edge={0} d={FACE} />
        </Cast>
      </Cut>
    </Part>
    <Part className={part("far")}>
      <Part className={part("far-ball")}>
        <Part className={part("far-bow")}>
          <Bow />
        </Part>
        <Shoe tone="leather-far" />
      </Part>
    </Part>
    <Part className={part("near")}>
      <Part className={part("near-ball")}>
        <Shoe tone="leather" />
        <Part className={part("short")}>
          <LaceRim d={SHORT_END} />
          <LaceCord d={SHORT_END} />
        </Part>
        <Part className={part("near-bow")}>
          <Bow />
        </Part>
      </Part>
    </Part>
    <Part className={part("laces")}>
      <Part className={part("lace")}>
        {/* Both rims lie below both cords, so the knee has no seam. */}
        <LaceRim d={UPPER_HALF} />
        <Part className={part("lace-shin")}>
          <LaceRim d={LOWER_HALF} />
          <LaceCord d={LOWER_HALF} />
        </Part>
        <LaceCord d={UPPER_HALF} />
      </Part>
    </Part>
    <Sparks part={part} />
    <Part className={part("turf")}>
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="turf"
            d={hill(
              [
                [52, 1],
                [88, -1.2],
                [150, -0.4],
                [206, -1.4],
                [254, 1],
              ],
              4,
            )}
          />
        </Cast>
      </Cut>
    </Part>
  </Ledge>
);
