// The rocket of the composer's wing flies away over the steppe and takes the petals of a
// tulip along. The moves are in scripts/seasonal-scenes/scores/cosmonautics-day/liftoff.mjs.
import { Cast, disc, flame, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps, SeasonalScene } from "../../theme";
import { clump, put } from "./shapes";
import { ARM, ARM_LEFT, Cup, Rocket, TallStalk } from "./steppe";
import { Steppe } from "./trims";
import "./scenes.css";

/** The wing without its rocket, for somebody who has switched the trim off. */
const Pad = () => <Steppe rocket={false} />;

/** Billows of unlike size, so that no two puffs of the trail look the same, and what the
 * fire lights in them. */
const SMOKE = [
  [
    clump([
      [-6, 1.8, 3.6],
      [-3.4, -3.2, 4.8],
      [3, -3.6, 5.4],
      [6.8, 1.8, 3.8],
      [2.6, 5, 3.4],
      [-2.4, 4.8, 3.6],
    ]),
    clump([
      [-3, 1.6, 2.2],
      [0.6, -0.8, 3],
      [3.4, 2, 2.1],
      [0.4, 3.6, 2.2],
    ]),
  ],
  [
    clump([
      [-6.8, 1.6, 2.9],
      [-2.4, -2.4, 4.6],
      [3.6, -0.8, 3.7],
      [7.2, 2.6, 2.4],
      [2.6, 4, 3.3],
      [-3.2, 4, 3.3],
    ]),
    clump([
      [-3.8, 2.2, 1.9],
      [-0.8, 0.6, 2.4],
      [2.8, 2, 2],
      [-0.4, 3.8, 2.3],
    ]),
  ],
  [
    clump([
      [-3.6, -1.6, 5.2],
      [3, -3.6, 3.4],
      [5.6, 0.8, 2.9],
      [2, 4, 3.9],
      [-3.4, 4.8, 2.7],
    ]),
    clump([
      [-2.6, 0.8, 2.6],
      [1.2, 0, 2],
      [1.8, 3, 2.3],
      [-1.6, 3.8, 1.8],
    ]),
  ],
] as const;
const Smoke = ({ kind }: { kind: 0 | 1 | 2 }) => {
  const [billow, lit] = SMOKE[kind];
  return (
    <Cut>
      <Cast step={1}>
        <Sheet tone="smoke" d={billow} />
        <Sheet tone="smoke-core" edge={0} d={lit} />
      </Cast>
    </Cut>
  );
};

const fire = (height: number) =>
  put(flame({ x: 0, base: 0, height }), { turn: 180 });

const PETAL = "M0 0C-2.7 -0.8 -3.1 -3.6 -1.4 -6C0.9 -4.6 1.7 -1.8 0 0Z";

const Liftoff = ({ intensity }: SeasonalArtProps) => (
  <Ledge
    className="cosmos-puppets cosmos-launch"
    front={Pad}
    intensity={intensity}
  >
    <Part className="cosmos-liftoff-next">
      <Cut>
        <Rocket />
      </Cut>
    </Part>
    {(
      [
        ["a", 1],
        ["b", 2],
        ["c", 0],
        ["d", 1],
        ["e", 2],
      ] as const
    ).map(([name, kind]) => (
      <Part key={name} className={`cosmos-liftoff-trail-${name}`}>
        <Smoke kind={kind} />
      </Part>
    ))}
    <Part className="cosmos-liftoff-smoke-e">
      <Smoke kind={0} />
    </Part>
    <Part className="cosmos-liftoff-rocket">
      <Part className="cosmos-liftoff-jet">
        <Cut>
          <Sheet tone="fire" edge={0} d={fire(15)} />
        </Cut>
        <Part className="cosmos-liftoff-core">
          <Cut>
            <Sheet tone="fire-core" edge={0} d={fire(8.4)} />
          </Cut>
        </Part>
      </Part>
      <Cut>
        <g transform="translate(0 11.5)">
          <Rocket />
        </g>
      </Cut>
    </Part>
    <Part className="cosmos-liftoff-arm-left">
      <Cut>
        <Cast step={1}>
          <Sheet tone="truss" edge={0.4} d={ARM} />
        </Cast>
      </Cut>
    </Part>
    <Part className="cosmos-liftoff-arm-right">
      <Cut>
        <Cast step={1}>
          <Sheet tone="truss" edge={0.4} d={ARM_LEFT} />
        </Cast>
      </Cut>
    </Part>
    {(
      [
        ["d", 0],
        ["a", 1],
        ["c", 2],
        ["b", 0],
      ] as const
    ).map(([name, kind]) => (
      <Part key={name} className={`cosmos-liftoff-smoke-${name}`}>
        <Smoke kind={kind} />
      </Part>
    ))}
    <Part className="cosmos-liftoff-tulip">
      <Cut>
        <TallStalk />
      </Cut>
      <Part className="cosmos-liftoff-bare">
        <Cut>
          <Sheet tone="stalk-end" edge={0.3} d={disc(0, 0.2, 1.1, 1.3)} />
        </Cut>
      </Part>
      <Part className="cosmos-liftoff-last">
        <Cut>
          <Sheet tone="tulip" edge={0.4} d={PETAL} />
        </Cut>
      </Part>
      <Part className="cosmos-liftoff-cup">
        <Cut>
          <Cast step={1}>
            <Cup y={0.4} size={1.3} />
          </Cast>
        </Cut>
      </Part>
    </Part>
    {(["a", "b"] as const).map((name) => (
      <Part key={name} className={`cosmos-liftoff-petal-${name}`}>
        <Cut>
          <Sheet tone="tulip" edge={0.4} d={PETAL} />
        </Cut>
      </Part>
    ))}
  </Ledge>
);

export const liftoff: SeasonalScene = {
  id: "liftoff",
  durationMs: 14_000,
  Art: Liftoff,
};
