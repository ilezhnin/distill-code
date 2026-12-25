// Two rare scenes on the composer's edge. Their moves are the scores in
// scripts/seasonal-scenes/scores/spring-festival, compiled into scenes.css.
import { Cast, disc, Fold, grass, leaf, Line, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps, SeasonalScene } from "../../theme";
import { ribbon, seed, tulip } from "./cuts";
import { Blossom } from "./flowers";
import { ComposerWing } from "./trims";
import "./scenes.css";

/** A wing over its hinge. The second one stands a little behind it. */
const Wing = ({ length }: { length: number }) => (
  <Cut>
    <Cast step={1}>
      <Fold
        tone="wing"
        {...leaf({
          turn: 8,
          length: length * 0.86,
          width: length * 0.6,
          belly: 0.66,
        })}
      />
      <Fold
        tone="wing"
        {...leaf({ turn: -34, length, width: length * 0.68, belly: 0.66 })}
      />
    </Cast>
  </Cut>
);

const BEE = {
  body: "M-5.6.5C-5.2-2-2.8-3.4-.4-3.4 2.2-3.4 3.8-2 3.8 0 3.8 2 2.2 3.4-.4 3.4-2.8 3.4-5 2.6-5.6.5Z",
  stripes:
    "M-3.4-2.7C-2.7-1-2.7 1.2-3.3 2.8L-1.8 3.3C-1.2 1.2-1.2-1.2-1.8-3.2ZM-.2-3.4C.5-1.2.5 1.2-.1 3.4L1.4 3.1C2 1.2 2-1.2 1.4-3.1Z",
};

/** A bee in the air. It is drawn looking to the right. */
function Bee({ name, looks }: { name: string; looks: "left" | "right" }) {
  const side = looks === "left" ? -1 : 1;
  return (
    <Part className={`spring-bees-${name}`}>
      <Part className={`spring-bees-${name}-wing`}>
        <Wing length={7} />
      </Part>
      <Cut unit={1}>
        <g transform={side < 0 ? "scale(-1 1)" : undefined}>
          <Cast step={1}>
            <Line
              tone="feeler"
              width={0.55}
              d="M4.8-1.6Q5.4-3.6 6.8-4M5.4-1.4Q6.8-2.8 8-2.6"
            />
            <Sheet tone="bee" d={BEE.body} />
            <Sheet tone="dark" edge={0} d={BEE.stripes} />
            <Sheet tone="bee" d={disc(4.4, -0.2, 2.3)} />
            <Sheet tone="dark" edge={0} d={disc(5.2, -0.6, 0.7)} />
          </Cast>
        </g>
      </Cut>
    </Part>
  );
}

const RIBBONS = ["rose", "sky", "cream", "apricot"];
const strip = ribbon(
  [
    [0, 0],
    [10, 0.5],
    [20, 0],
  ],
  2.4,
  { twists: 1.2, phase: 0.1, tail: 1.4 },
);
const mast = polygon([
  [-2, 46],
  [-1.5, 4],
  [1.5, 4],
  [2, 46],
]);
const paint = [0, 1, 2, 3, 4, 5]
  .map((index) => {
    const y = 40 - index * 7;
    return polygon([
      [-1.9, y],
      [1.9, y - 2.4],
      [1.9, y - 5],
      [-1.9, y - 2.6],
    ]);
  })
  .join("");
const bud = tulip({ x: 0, y: 5, size: 5.6 });

/** One turn of the braid: two ribbons that cross on the pole. */
const Band = ({ over, under }: { over: string; under: string }) => (
  <Cut>
    <Cast step={1}>
      <Sheet
        tone="cream"
        edge={0}
        d={polygon([
          [-3.4, 0],
          [3.4, 0],
          [3.4, 3.7],
          [-3.4, 3.7],
        ])}
      />
      <Sheet
        tone={under}
        d={polygon([
          [3.3, -0.2],
          [3.9, 1.7],
          [-3.3, 3.8],
          [-3.9, 1.9],
        ])}
      />
      <Sheet
        tone={over}
        d={polygon([
          [-3.3, -0.2],
          [-3.9, 1.7],
          [3.3, 3.8],
          [3.9, 1.9],
        ])}
      />
    </Cast>
  </Cut>
);

const Bees = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="spring-paper" front={ComposerWing} intensity={intensity}>
    <Bee name="right-1" looks="right" />
    <Bee name="right-2" looks="right" />
    <Bee name="left-3" looks="left" />
    <Bee name="left-4" looks="left" />
    <Part className="spring-bees-pole">
      {RIBBONS.map((tone, index) => (
        <Part key={tone} className={`spring-bees-ribbon-${index + 1}`}>
          <Cut>
            <Cast step={1}>
              <Fold tone={tone} {...strip} />
            </Cast>
          </Cut>
        </Part>
      ))}
      <Cut>
        <Cast step={1}>
          <Sheet tone="birch" d={mast} />
          <Sheet tone="rose" edge={0} d={paint} />
        </Cast>
      </Cut>
      <Part className="spring-bees-belly">
        <Part className="spring-bees-wing-left">
          <Cut>
            <Cast step={1}>
              <Fold
                tone="wing"
                {...leaf({ turn: -58, length: 7, width: 4.6, belly: 0.66 })}
              />
              <Fold
                tone="wing"
                {...leaf({ turn: -104, length: 5.6, width: 3.8, belly: 0.66 })}
              />
            </Cast>
          </Cut>
        </Part>
        <Part className="spring-bees-wing-right">
          <Cut>
            <Cast step={1}>
              <Fold
                tone="wing"
                {...leaf({ turn: 58, length: 7, width: 4.6, belly: 0.66 })}
              />
              <Fold
                tone="wing"
                {...leaf({ turn: 104, length: 5.6, width: 3.8, belly: 0.66 })}
              />
            </Cast>
          </Cut>
        </Part>
        <Cut>
          <Cast step={1}>
            <Sheet tone="bee" d={disc(0, 0.6, 5.4, 4.8)} />
            <Sheet
              tone="dark"
              edge={0}
              d="M-5.2-.8Q0 .4 5.2-.8L5.4 .9Q0 2.1-5.4 .9ZM-5 2.6Q0 3.8 5 2.6L4 4.1Q0 5.2-4 4.1Z"
            />
          </Cast>
        </Cut>
      </Part>
      {[1, 2, 3, 4, 5].map((band) => (
        <Part key={band} className={`spring-bees-band-${band}`}>
          <Band
            over={band % 2 ? "rose" : "sky"}
            under={band % 2 ? "sky" : "rose"}
          />
        </Part>
      ))}
      <Part className="spring-bees-face">
        <Part className="spring-bees-feelers">
          <Cut>
            <Line
              tone="feeler"
              width={0.6}
              d="M-1 .6Q-1.2-2-2.6-2.8M1 .6Q1.2-2 2.6-2.8"
            />
            <Sheet
              tone="feeler"
              edge={0}
              d={disc(-2.7, -2.9, 0.6) + disc(2.7, -2.9, 0.6)}
            />
          </Cut>
        </Part>
        <Cut>
          <Cast step={1}>
            <Sheet tone="bee" d={disc(0, 0, 4.1, 3.5)} />
          </Cast>
        </Cut>
        <Part className="spring-bees-eyes">
          <Cut>
            <Sheet
              tone="cream"
              edge={0}
              d={disc(-1.6, 0, 1.5) + disc(1.6, 0, 1.5)}
            />
            <Sheet
              tone="dark"
              edge={0}
              d={disc(-1.35, 0.1, 0.85) + disc(1.35, 0.1, 0.85)}
            />
          </Cut>
        </Part>
      </Part>
      <Part className="spring-bees-crown">
        <Cut>
          <Cast step={1}>
            {[-96, -62, 62, 96, -124, 124].map((turn) => (
              <Fold
                key={turn}
                tone="leaf"
                {...leaf({ y: 0.6, turn, length: 7.4, width: 3.2 })}
              />
            ))}
          </Cast>
          <Blossom tone="cream" at={[-4.4, 0.8]} r={2.4} petals={8} />
          <Blossom tone="apricot" at={[4.4, 0.8]} r={2.4} heart="rose" />
          <Blossom tone="lemon" at={[0, 1.8]} r={2.6} heart="apricot" />
          <g transform="translate(0 -4.9)">
            <Fold tone="rose" {...bud.back} />
            <Fold tone="rose" {...bud.front} />
          </g>
        </Cut>
      </Part>
    </Part>
    <Bee name="left-1" looks="left" />
    <Bee name="left-2" looks="left" />
    <Bee name="right-3" looks="right" />
    <Bee name="right-4" looks="right" />
  </Ledge>
);

const down = seed(5, 11);
/** A dandelion seed on its grain. It points up, or `turn` degrees to the right. */
const Seed = ({
  large = 0.95,
  turn = 0,
}: {
  large?: number;
  turn?: number;
}) => (
  <Cut unit={large}>
    <g transform={`rotate(${turn}) translate(0 -4.6)`}>
      <Cast step={1}>
        <Line tone="seed-stalk" width={0.6} d={down.stalk} />
        <Sheet tone="seed-web" edge={0} d={down.web} />
        <Line tone="seed" width={0.42} d={down.hairs} />
        <Sheet tone="seed-grain" edge={0} d={down.grain} />
      </Cast>
    </g>
  </Cut>
);

/** Half of the stalk, from its joint upwards. It has one colour from end to end and casts
 * no shadow, so the joint does not show when it bends. */
const Stalk = ({ width }: { width: number }) => (
  <Cut>
    <Line tone="stem" width={width} d="M0 0V-11.5" />
  </Cut>
);

const Tuft = ({ name }: { name: string }) => (
  <Part className={`spring-clock-${name}`}>
    <Cut>
      <Cast step={1}>
        <Sheet
          tone="turf"
          d={grass({
            x: 0,
            base: 1,
            width: 13,
            height: 11,
            blades: 6,
            thick: 1.5,
            seed: name,
          })}
        />
      </Cast>
    </Cut>
  </Part>
);

const Bug = () => (
  <Part className="spring-clock-bug">
    {[1, 2, 3].map((leg) => (
      <Part key={leg} className={`spring-clock-leg-${leg}`}>
        <Cut>
          <Line tone="limb" width={0.8} d="M0 0L.3 2" />
        </Cut>
      </Part>
    ))}
    <Cut>
      <Sheet tone="limb" edge={0} d={disc(-0.6, -2.1, 3.9, 1.5)} />
    </Cut>
    <Part className="spring-clock-face">
      <Part className="spring-clock-feelers">
        <Cut>
          <Line
            tone="limb"
            width={0.5}
            d="M0 0Q.8-1.8 2.2-2M0 0Q1.8-.8 2.8-.6"
          />
        </Cut>
      </Part>
      <Cut>
        <Cast step={1}>
          <Sheet tone="limb" d={disc(0.4, 0, 2.1, 1.9)} />
        </Cast>
      </Cut>
      <Part className="spring-clock-eye">
        <Cut>
          <Sheet tone="cream" edge={0} d={disc(0, 0, 0.95)} />
          <Sheet tone="dark" edge={0} d={disc(0.25, 0, 0.5)} />
        </Cut>
      </Part>
    </Part>
    <Part className="spring-clock-wing">
      <Cut>
        <Cast step={1}>
          <Fold
            tone="wing"
            {...leaf({ turn: -74, length: 8, width: 3.6, belly: 0.66 })}
          />
        </Cast>
      </Cut>
    </Part>
    <Part className="spring-clock-shell">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="shell"
            d="M.4 3.2C.8-.2-1-1.8-3.2-1.8-6-1.8-7.6.6-7.4 3.2Z"
          />
          <Sheet
            tone="dark"
            edge={0}
            d={
              disc(-2, 0.2, 0.8) +
              disc(-4.6, 0, 0.85) +
              disc(-3.4, 2, 0.75) +
              disc(-6, 2, 0.6)
            }
          />
        </Cast>
      </Cut>
    </Part>
  </Part>
);

/** How the seeds stand on the head: the order and the degrees of the score. */
const LAST_SEED = -19;
const CLOCK = [96, 64, 32, -96, -64, -32, 128, -128, LAST_SEED];

const Clock = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="spring-paper" front={ComposerWing} intensity={intensity}>
    <Part className="spring-clock-stalk">
      <Stalk width={1.8} />
      <Part className="spring-clock-neck">
        <Stalk width={1.6} />
        <Part className="spring-clock-head">
          <Part className="spring-clock-puff">
            {[0, 1, 2, 3].map((ring) => (
              <Seed key={ring} turn={-112 + ring * 72} large={0.8} />
            ))}
            {[0, 1, 2, 3, 4].map((ring) => (
              <Seed key={ring} turn={-148 + ring * 74} large={0.66} />
            ))}
          </Part>
          {CLOCK.map((turn, index) => (
            <Part key={turn} className={`spring-clock-seed-${index + 1}`}>
              <Seed turn={turn} large={turn === LAST_SEED ? 1.32 : undefined} />
            </Part>
          ))}
          <Cut>
            <Cast step={1}>
              <Sheet tone="leaf" d={disc(0, 0.2, 2, 1.7)} />
            </Cast>
          </Cut>
        </Part>
      </Part>
    </Part>
    {[1, 2, 3, 4, 5, 6, 7, 8].map((index) => (
      <Part key={index} className={`spring-clock-fly-${index}`}>
        <Seed />
      </Part>
    ))}
    <Part className="spring-clock-fly-last">
      <Seed large={1.32} />
    </Part>
    <Bug />
    <Tuft name="tuft-1" />
    <Tuft name="tuft-2" />
    <Tuft name="tuft-3" />
  </Ledge>
);

export const scenes: readonly SeasonalScene[] = [
  { id: "spring-festival-maypole-bees", durationMs: 15_200, Art: Bees },
  { id: "spring-festival-dandelion-flight", durationMs: 14_800, Art: Clock },
];
