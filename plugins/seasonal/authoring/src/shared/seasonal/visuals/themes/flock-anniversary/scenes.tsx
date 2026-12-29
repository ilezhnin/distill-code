// The rare scenes on the composer's edge. Their moves are in
// scripts/seasonal-scenes/scores/flock-anniversary, compiled into scenes.css.
import { Cast, disc, Fold, Line, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps, SeasonalScene } from "../../theme";
import { Fire } from "./fire";
import { Flyer } from "./puppet";
import { ComposerWing } from "./trims";
import "./scenes.css";

const PUPPETS = "anniversary-puppets";
/** The edge in px of the stage. */
const FLOOR = 34;

/** A post from the edge up to `top`, with a round knob. */
const post = (x: number, top: number) =>
  polygon([
    [x - 1.1, top],
    [x + 1.1, top],
    [x + 1.3, FLOOR + 30],
    [x - 1.3, FLOOR + 30],
  ]) + disc(x, top, 2.1);

const Posts = ({ at, top }: { at: readonly number[]; top: number }) => (
  <Cut>
    <Cast step={1}>
      <Sheet tone="rim" d={at.map((x) => post(x, top)).join("")} />
    </Cast>
  </Cut>
);

const WIRE = { from: 70, to: 190, top: 18.4 };

const Wire = ({ intensity }: SeasonalArtProps) => {
  const name = "anniversary-room-on-the-wire";
  const wide = WIRE.to - WIRE.from;
  return (
    <Ledge className={PUPPETS} front={ComposerWing} intensity={intensity}>
      <Part className={`${name}-posts`}>
        <Posts at={[WIRE.from, WIRE.to]} top={WIRE.top} />
        <Part className={`${name}-wire`}>
          <Cut>
            <Line
              tone="thread"
              width={1.5}
              d={`M0 0Q${wide / 2} 10 ${wide} 0`}
            />
          </Cut>
        </Part>
      </Part>
      <Flyer className={`${name}-late`} />
      <Flyer className={`${name}-d`} />
      <Flyer className={`${name}-c`} />
      <Flyer className={`${name}-b`} />
      <Flyer className={`${name}-lead`} lead />
      <Part className={`${name}-feather`}>
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="lead"
              d="M0.4 4.2C-0.4 1.8 -1.8 -0.8 -0.6 -4.2C1.6 -2.4 2 0.6 0.8 2.8Z"
            />
          </Cast>
        </Cut>
      </Part>
    </Ledge>
  );
};

const GARLAND = { from: 92, to: 208, top: 17.5, sag: 4.5 };
const FLAGS = ["gold", "lead", "sky", "linen", "gold", "violet", "sky", "lead"];
/** The light of the candle from outside to inside, with its reach. */
const GLOW = [
  ["glow-far", 17],
  ["glow-middle", 12],
  ["glow-near", 6],
] as const;

/** A pennant that hangs from 0 0. */
const Flag = ({ tone }: { tone: string }) => (
  <Cut>
    <Cast step={1}>
      <Fold tone={tone} lit="M-3.1 -0.3L0 0L0 9Z" shade="M0 0L3.1 -0.3L0 9Z" />
    </Cast>
  </Cut>
);

/** A flame with a halo. Its wick is at 0 0. */
const Light = ({ height }: { height: number }) => (
  <Cut>
    <Sheet
      tone="halo"
      edge={0}
      lamp={[0, -height * 0.4, height * 1.3]}
      d={disc(0, -height * 0.4, height * 1.3)}
    />
    <Fire base={0.6} height={height} />
  </Cut>
);

const Smoke = ({ className }: { className: string }) => (
  <Part className={className}>
    <Cut>
      <Cast step={1}>
        <Sheet
          tone="smoke"
          d="M-2.6 1.4C-4 0.4 -3 -1.6 -1.6 -1.2C-1.4 -3 1.2 -3.2 1.6 -1.4C3.2 -1.6 3.6 0.8 2 1.4Z"
        />
      </Cast>
    </Cut>
  </Part>
);

/** Two tiers with icing, small beside the cake in the corner. 0 0 is its foot. */
const LittleCake = () => (
  <Cut>
    <Cast step={1}>
      <Sheet tone="sponge" d="M-11.6 -8.4L11.6 -8.4L11.6 30L-11.6 30Z" />
      <Sheet
        tone="paper"
        d="M-12 -9.6L12 -9.6L12 -6.6C12 -4.8 9 -4.8 8.6 -6.6C8 -3.6 5 -3.4 4.4 -6.4C3.8 -5 1.2 -5 0.6 -6.6C0 -2.8 -3.4 -2.6 -4 -6.4C-4.6 -5 -7 -5 -7.6 -6.6C-8.2 -4 -12 -4.2 -12 -6.8Z"
      />
    </Cast>
    <Cast step={1}>
      <Sheet tone="gold" d="M-7 -14.4L7 -14.4L7 -9.4L-7 -9.4Z" />
      <Sheet
        tone="lead"
        d="M-7.4 -15.4L7.4 -15.4L7.4 -13C7.4 -11.6 5.2 -11.6 4.8 -13C4.2 -10.6 1.6 -10.6 1 -12.8C0.4 -11.8 -1.6 -11.8 -2.2 -13C-2.8 -10.4 -5 -10.6 -5.4 -12.8C-5.8 -11.8 -7.4 -11.8 -7.4 -13.2Z"
      />
    </Cast>
    <Cast step={1}>
      <Sheet
        tone="violet"
        d={polygon([
          [-1.2, -18.8, 0.4],
          [1.2, -18.8, 0.4],
          [1.2, -14.6],
          [-1.2, -14.6],
        ])}
      />
    </Cast>
    <Sheet tone="twig" edge={0} d="M-0.3 -20L0.3 -20L0.3 -18.6L-0.3 -18.6Z" />
  </Cut>
);

const Candle = ({ intensity }: SeasonalArtProps) => {
  const name = "anniversary-candle-courier";
  const { from, to, top, sag } = GARLAND;
  return (
    <Ledge className={PUPPETS} front={ComposerWing} intensity={intensity}>
      <Part className={`${name}-glow`}>
        <Cut>
          {/* As flat as the stage, which cuts what is above it. */}
          <g transform="scale(2.6 1)">
            {GLOW.map(([tone, r]) => (
              <Sheet
                key={tone}
                tone={tone}
                edge={0}
                lamp={[0, 0, r]}
                d={disc(0, 0, r)}
              />
            ))}
          </g>
        </Cut>
      </Part>
      <Part className={`${name}-posts`}>
        <Posts at={[from, to]} top={top + 2} />
      </Part>
      <Part className={`${name}-garland`}>
        <Cut>
          <Line
            tone="thread"
            width={0.9}
            d={`M0 0Q${(to - from) / 2} ${sag * 2} ${to - from} 0`}
          />
        </Cut>
        {FLAGS.map((tone, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: they never change
          <Part key={index} className={`${name}-flag-${index}`}>
            <Flag tone={tone} />
          </Part>
        ))}
      </Part>
      <Flyer className={`${name}-left`} onFoot />
      <Flyer className={`${name}-right`} onFoot />
      <Part className={`${name}-cake`}>
        <LittleCake />
        <Part className={`${name}-flame`}>
          <Light height={7} />
        </Part>
      </Part>
      <Smoke className={`${name}-smoke-a`} />
      <Smoke className={`${name}-smoke-b`} />
      <Flyer className={`${name}-lead`} lead onFoot>
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="violet"
              d={polygon([
                [6.4, -1.4],
                [19.6, -9],
                [20.4, -7.7],
                [7.2, 0],
              ])}
            />
          </Cast>
        </Cut>
        <Part className={`${name}-spark`}>
          <Light height={6} />
        </Part>
      </Flyer>
      <Part className={`${name}-puff`}>
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="smoke"
              d="M-5 0.4C-5.6 -1.4 -3.8 -2.6 -2.4 -1.8C-1.6 -3.8 1.6 -3.8 2.2 -1.8C4.2 -2.6 5.8 -0.8 4.8 0.8C5 2.4 2.8 3 1.8 2C0.6 3.4 -1.8 3.2 -2.4 1.8C-3.6 2.4 -5 1.8 -5 0.4Z"
            />
          </Cast>
        </Cut>
      </Part>
    </Ledge>
  );
};

export const scenes: readonly SeasonalScene[] = [
  { id: "room-on-the-wire", durationMs: 14_600, Art: Wire },
  { id: "candle-courier", durationMs: 14_400, Art: Candle },
];
