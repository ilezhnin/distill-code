// Scene: a cloud waters the ledge. The last clover comes up with a leaf too few, and the
// cloud gives it the one drop that it still finds in its folds.
import { Cast, Fold, hill, join, Line, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { Accordion, type AccordionProps } from "./cloud";
import { clover, drop, heart } from "./cuts";
import { Sparks } from "./sparks";
import { ComposerWing } from "./trims";
import "./scenes.css";

const part = (name: string) => `patrick-fourth-leaf-${name}`;

const BACK: Omit<AccordionProps, "tone"> = {
  puffs: [
    [-34, -28, 15],
    [-10, -34, 19],
    [18, -30, 16],
    [40, -22, 12],
  ],
  from: -46,
  pitch: 14,
  count: 7,
  base: -12,
  deep: 3,
};
const FRONT: Omit<AccordionProps, "tone"> = {
  puffs: [
    [-54, -14, 12],
    [-35, -20, 16],
    [-8, -24, 19],
    [21, -19, 16],
    [44, -13, 12],
  ],
  from: -58,
  pitch: 12.4,
  count: 9,
  base: -3.6,
  deep: 3.6,
};

const Cloud = ({
  tones: [back, front],
}: {
  tones: readonly [string, string];
}) => (
  <Cut unit={0.3}>
    <Cast step={2}>
      <Accordion tone={back} {...BACK} />
    </Cast>
    <Cast step={2}>
      <Accordion tone={front} {...FRONT} />
    </Cast>
  </Cut>
);

const lucky = clover({ r: 6.6, turn: 45, hearts: 4 });
/** The place at the upper right is still empty. */
const three = join(
  ...[135, 225, 315].map((turn) => heart({ turn, r: 7, broad: 0.5 })),
);
const fourth = heart({ turn: 45, r: 7, broad: 0.5 });
const bead = drop({ length: 5.4, width: 2.8 });
const big = drop({ length: 5.8, width: 4 });
const crumb = drop({ length: 3, width: 2 });

/** A clover on a stalk of `height` px. */
const Lucky = ({ name, height }: { name: string; height: number }) => (
  <Part className={part(name)}>
    <Cut>
      <Line tone="stalk" width={1.1} d={`M0 6V${-height}`} />
    </Cut>
    <Part className={part(`${name}-head`)}>
      <Cut>
        <Cast step={1}>
          <Fold tone="clover" {...lucky} />
        </Cast>
      </Cut>
    </Part>
  </Part>
);

export const FourthLeaf = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="patrick-paper" front={ComposerWing} intensity={intensity}>
    {["rain-a", "rain-b", "rain-c", "rain-d"].map((name) => (
      <Part key={name} className={part(name)}>
        <Cut>
          <Fold tone="rain" {...bead} />
        </Cut>
      </Part>
    ))}
    <Part className={part("cloud")}>
      <Cloud tones={["cloud2", "cloud3"]} />
      <Part className={part("cloud-dry")}>
        <Cloud tones={["cloud1", "cloud2"]} />
      </Part>
    </Part>
    <Part className={part("last")}>
      <Cut>
        <Cast step={1}>
          <Fold tone="rain" {...big} />
        </Cast>
      </Cut>
    </Part>
    <Part className={part("field")}>
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="field"
            d={hill(
              [
                [40, 1],
                [84, -3.6],
                [150, -5],
                [214, -3.4],
                [268, 1],
              ],
              4,
            )}
          />
        </Cast>
      </Cut>
    </Part>
    <Lucky name="one" height={10} />
    <Lucky name="two" height={12} />
    <Lucky name="three" height={9.4} />
    <Part className={part("four")}>
      <Cut>
        <Line tone="stalk" width={1.2} d="M0 6V-6.4" />
      </Cut>
      <Part className={part("neck")}>
        <Cut>
          <Line tone="stalk" width={1.2} d="M0 0V-6" />
        </Cut>
        <Part className={part("face")}>
          <Part className={part("leaf")}>
            <Cut>
              <Cast step={1}>
                <Fold tone="young" {...fourth} />
              </Cast>
            </Cut>
          </Part>
          <Cut>
            <Cast step={1}>
              <Fold tone="clover" {...three} />
            </Cast>
          </Cut>
        </Part>
      </Part>
    </Part>
    {["splash-a", "splash-b"].map((name) => (
      <Part key={name} className={part(name)}>
        <Cut>
          <Fold tone="rain" {...crumb} />
        </Cut>
      </Part>
    ))}
    <Sparks part={part} />
    <Part className={part("turf")}>
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="turf"
            d={hill(
              [
                [44, 1],
                [92, -2.2],
                [160, -2.8],
                [222, -1.8],
                [262, 1],
              ],
              4,
            )}
          />
        </Cast>
      </Cut>
    </Part>
  </Ledge>
);
