// A capsule lands among the tulips, and somebody is glad to be back. The moves are in
// scripts/seasonal-scenes/scores/cosmonautics-day/capsule-returns.mjs.
import { at, Cast, cloud, disc, Line, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps, SeasonalScene } from "../../theme";
import { Cup, TallStalk } from "./steppe";
import { ComposerWing } from "./trims";
import "./scenes.css";

const SLICES = 7;
/** Where the seams of the parachute end on its hem, from -1 to 1. */
const seams = Array.from(
  { length: SLICES + 1 },
  (_, index) => -Math.cos((Math.PI * index) / SLICES),
);

/** The slices of the parachute between their seams, every other one in one string. In
 * the air each seam is a quarter of an ellipse. On the ground the cloth hangs over what
 * is under it and spreads out at its hem. */
function cloth(half: number, high: number, spread: boolean) {
  const seam = (x: number, back?: boolean) => {
    const way = spread
      ? [
          at(x * half * 0.5, -high * 1.02),
          at(x * half * 0.6, -high * 0.42),
          at(x * half, 0),
        ]
      : [
          at(x * half * 0.5523, -high),
          at(x * half, -high * 0.5523),
          at(x * half, 0),
        ];
    return back
      ? `C${way[1]} ${way[0]} ${at(0, -high)}`
      : `M${at(0, -high)}C${way.join(" ")}`;
  };
  const slices = seams.slice(0, -1).map((from, index) => {
    const to = seams[index + 1];
    const middle = ((from + to) / 2) * half;
    // Air lifts the hem between two seams, on the ground it falls in folds.
    const hem = spread ? (index % 2 ? 1.6 : 0.4) : -1.5;
    return `${seam(to)}Q${at(middle, hem)} ${at(from * half, 0)}${seam(from, true)}Z`;
  });
  return [0, 1].map((odd) =>
    slices.filter((_, index) => index % 2 === odd).join(""),
  );
}
const canopy = cloth(23, 13, false);
const cover = cloth(29, 13, true);

const Cloth = ({ slices: [red, cream] }: { slices: string[] }) => (
  <Cast step={1}>
    <Sheet tone="canopy-red" d={red} />
    <Sheet tone="canopy" d={cream} />
  </Cast>
);

const Dust = () => (
  <Cut>
    <Sheet
      tone="soil"
      edge={0.3}
      d={cloud({ x: 0, y: 0, width: 17, height: 14, bumps: 6, seed: "soil" })}
    />
  </Cut>
);

const Pod = () => (
  <Cut>
    <Cast step={1}>
      <Sheet
        tone="pod"
        d="M-6.6 -0.4C-7 -3.8 -4.8 -8.4 -3 -10.2C-2 -10.9 2 -10.9 3 -10.2C4.8 -8.4 7 -3.8 6.6 -0.4C4.2 0.8 -4.2 0.8 -6.6 -0.4Z"
      />
      <Sheet
        tone="char"
        edge={0}
        d="M-6.6 -0.4C-6.7 -1.2 -6.6 -1.9 -6.5 -2.6C-4.6 -1.6 -3.6 -3.4 -2.2 -2.4C-0.8 -1.6 0.4 -4 1.6 -2.8C3 -1.6 4.4 -3.6 6.5 -2.6C6.6 -1.9 6.7 -1.2 6.6 -0.4C4.2 0.8 -4.2 0.8 -6.6 -0.4Z"
      />
      <Sheet tone="hull" edge={0.3} d={disc(0, -6.2, 2.3)} />
      <Sheet tone="window" edge={0} d={disc(0, -6.2, 1.6)} />
    </Cast>
  </Cut>
);

const Sailor = () => (
  <Part className="cosmos-capsule-returns-sailor">
    <Part className="cosmos-capsule-returns-legs">
      <Cut>
        <Sheet
          tone="suit"
          edge={0.3}
          d="M-2.3 -0.8C-2.5 1.4 -2.4 2.8 -2.2 3.9H2.2C2.5 2.4 2.6 1 2.3 -0.8Z"
        />
        <Sheet
          tone="boot"
          edge={0.3}
          d="M-2.4 3.4H2.2C3.6 3.6 4 4.3 3.9 5.1H-2.4Z"
        />
      </Cut>
    </Part>
    <Part className="cosmos-capsule-returns-arm-far">
      <Cut>
        <Arm />
      </Cut>
    </Part>
    <Part className="cosmos-capsule-returns-torso">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="suit"
            d="M-2.7 0.7C-3.4 -1.6 -3.2 -4.6 -2.2 -6.2H2.2C3.2 -4.6 3.4 -1.6 2.7 0.7C1.2 1.2 -1.2 1.2 -2.7 0.7Z"
          />
          <Sheet
            tone="strap"
            edge={0}
            d="M-2.9 -1.3H2.9V-0.4H-2.9ZM-0.2 -6H0.9V-1H-0.2Z"
          />
        </Cast>
      </Cut>
    </Part>
    <Part className="cosmos-capsule-returns-head">
      <Cut>
        <Cast step={1}>
          <Sheet tone="helmet" d={disc(0, -4, 4.6)} />
          <Sheet tone="face" edge={0} d={disc(1.5, -3.7, 3, 2.9)} />
          <Sheet
            tone="strap"
            edge={0}
            d="M-1.8 0.1C-0.8 0.8 1.4 0.8 2.4 0.1L2.2 1C1 1.6 -0.8 1.6 -1.7 1Z"
          />
        </Cast>
        <Sheet
          tone="cheek"
          edge={0}
          d={disc(-0.2, -2.9, 0.62, 0.5) + disc(3.5, -2.9, 0.62, 0.5)}
        />
        <Line
          tone="smile"
          width={0.45}
          d="M0.8 -2.5C1.2 -1.9 2.2 -1.9 2.6 -2.5"
        />
      </Cut>
      <Part className="cosmos-capsule-returns-eyes">
        <Cut>
          <Sheet
            tone="pupil"
            edge={0}
            d={disc(-1.05, 0, 0.55, 0.72) + disc(1.15, 0, 0.55, 0.72)}
          />
        </Cut>
      </Part>
      <Part className="cosmos-capsule-returns-lids">
        <Cut>
          <Line
            tone="pupil"
            width={0.5}
            d="M-1.7 0.1C-1.4 -0.5 -0.7 -0.5 -0.4 0.1M0.5 0.1C0.8 -0.5 1.5 -0.5 1.8 0.1"
          />
        </Cut>
      </Part>
    </Part>
    <Part className="cosmos-capsule-returns-arm">
      <Cut>
        <Arm />
      </Cut>
    </Part>
  </Part>
);

/** Points down at 0 degrees. */
const Arm = () => (
  <>
    <Sheet
      tone="suit"
      edge={0.3}
      d="M-1.1 -0.9C-1.4 1 -1.3 2.4 -1 3.8H1C1.4 2.4 1.4 0.8 1.1 -0.9C0.6 -1.6 -0.6 -1.6 -1.1 -0.9Z"
    />
    <Sheet tone="boot" edge={0} d={disc(0, 4.4, 1.15)} />
  </>
);

const CapsuleReturns = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="cosmos-puppets" front={ComposerWing} intensity={intensity}>
    <Part className="cosmos-capsule-returns-pod">
      <Part className="cosmos-capsule-returns-ropes">
        <Cut>
          <Line
            tone="rope"
            width={0.4}
            d={seams.map((x) => `M0 0L${at(x * 23, -7.6)}`).join("")}
          />
        </Cut>
      </Part>
      <Pod />
      <Part className="cosmos-capsule-returns-dome">
        <Cut>
          <g transform="translate(0 -7.6)">
            <Cloth slices={canopy} />
          </g>
        </Cut>
      </Part>
    </Part>
    <Part className="cosmos-capsule-returns-bump">
      <Cut>
        <Sheet
          tone="canopy-red"
          d="M-9 8C-6 4 -5.6 -4.6 0 -4.8C5.6 -4.6 6 4 9 8Z"
        />
        <Sheet
          tone="canopy"
          edge={0}
          d="M-2.6 8C-2.4 2 -1.8 -3.4 0 -4.8C1.8 -3.4 2.4 2 2.6 8Z"
        />
      </Cut>
    </Part>
    <Sailor />
    <Part className="cosmos-capsule-returns-blanket">
      <Cut>
        <Cloth slices={cover} />
      </Cut>
      <Part className="cosmos-capsule-returns-light">
        <Cut>
          <Sheet
            tone="inside"
            edge={0}
            lamp={[0, 0, 11]}
            d="M-9 5C-6 1 -6 -5 -2 -5.6C2 -5.6 2 1 7 5C3 6.4 -5 6.4 -9 5Z"
          />
        </Cut>
      </Part>
    </Part>
    <Part className="cosmos-capsule-returns-tulip">
      <Cut>
        <TallStalk />
      </Cut>
      <Part className="cosmos-capsule-returns-cup">
        <Cut>
          <Cast step={1}>
            <Cup y={0.4} size={1.3} />
          </Cast>
        </Cut>
      </Part>
    </Part>
    {(["a", "b", "c", "d"] as const).map((name) => (
      <Part key={name} className={`cosmos-capsule-returns-dust-${name}`}>
        <Dust />
      </Part>
    ))}
  </Ledge>
);

export const capsuleReturns: SeasonalScene = {
  id: "capsule-returns",
  durationMs: 14_000,
  Art: CapsuleReturns,
};
