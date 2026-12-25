// The paper puppets of kraken-courtesy: a small boat that wears its captain's hat, and an
// arm of nine joints. The story is in the score of the scene.
import { Cast, cut, disc, Fold, Line, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { surf } from "./shapes";
import { ComposerWing } from "./trims";

/** Length of each bone, as the score has it, and half the width of the arm at each joint. */
const BONES = [8, 7.8, 7.4, 7, 6.6, 6.2, 5.6, 5, 4.4];
const WIDTHS = [4.7, 4.4, 4.05, 3.65, 3.25, 2.8, 2.35, 1.9, 1.45, 0.8];

const n = (value: number) => value.toFixed(2);

/** One bone, its pale side to the left. The strips run on over the joints, and only the
 * skin between them is round there, so that the arm bends without a seam. The back is a
 * little full between two joints, or a bent arm would show its corners. */
function Bone({ joint }: { joint: number }) {
  const long = BONES[joint];
  const [low, high] = [WIDTHS[joint], WIDTHS[joint + 1]];
  const last = joint === BONES.length - 1;
  const top = -long - 0.5;
  const crown = last
    ? `C${n(-high)} ${n(top - 1.5)} ${n(high)} ${n(top - 1.5)} ${n(high)} ${n(top)}`
    : `Q0 ${n(top - high * 0.8)} ${n(high)} ${n(top)}`;
  const wide = (share: number) => low + (high - low) * share;
  const back = `Q${n(wide(0.5) + 0.75)} ${n(-long / 2)} ${n(low)} 0.9`;
  const cup = (share: number) => {
    const half = wide(share);
    return [-half * 0.78, -long * share, half * 0.34, half * 0.42] as const;
  };
  const cups = last ? [0.3, 0.72] : [0.24, 0.74];
  return (
    <Cut>
      <Sheet
        tone="arm"
        edge={0}
        d={`M${n(-low)} 0.9L${n(-high)} ${n(top)}${crown}${back}L${n(low * 0.4)} 1.1Q0 ${n(low * 0.7)} ${n(-low * 0.36)} 1.1Z`}
      />
      <Sheet
        tone="arm-back"
        edge={0}
        d={`M${n(low * 0.5)} 1L${n(high * 0.5)} ${n(top - 0.1)}L${n(high)} ${n(top)}${back}Z${disc(-low * 0.02, -long * 0.3, low * 0.13)}${disc(low * 0.2, -long * 0.68, low * 0.1)}`}
      />
      <Sheet
        tone="belly"
        edge={0}
        d={`M${n(-low)} 0.9L${n(-high)} ${n(top)}L${n(-high * 0.4)} ${n(top - 0.1)}L${n(-low * 0.4)} 1Z`}
      />
      <Sheet
        tone="sucker"
        edge={0}
        d={cups.map((share) => disc(...cup(share))).join("")}
      />
    </Cut>
  );
}

/** Each bone is pinned to the one before it. */
const Arm = ({ joint = 0 }: { joint?: number }) => (
  <Part className={`pirate-kraken-arm-${joint + 1}`}>
    <Bone joint={joint} />
    {joint + 1 < BONES.length && <Arm joint={joint + 1} />}
  </Part>
);

const Hat = () => (
  <Part className="pirate-kraken-hat">
    <Cut>
      <Cast step={1}>
        <Sheet
          tone="hat-back"
          d="M-4.7-2.2C-5-7.4-2.6-8.2 0-7.6 2.6-8.2 5-7.4 4.7-2.2Z"
        />
      </Cast>
    </Cut>
    <Part className="pirate-kraken-feather">
      <Cut>
        <Fold
          tone="berry"
          lit="M.4.6C-2.4-.4-5.6-1.6-7.4-5.4-4.8-4.6-2-3-.2-.8Z"
          shade="M-.2-.8C-2-3-4.8-4.6-7.4-5.4-4.4-5.8-.6-4.4.6-1Z"
        />
      </Cut>
    </Part>
    <Cut>
      <Cast step={1}>
        <Sheet
          tone="hat"
          d="M-8.4-3.6C-6-2.2-3-2.6-.2-5.4 2.8-2.6 6-2.2 8.4-3.6 7.2-.2 3.6 1.5 0 1.5S-7.2-.2-8.4-3.6Z"
        />
        <Line
          tone="brass"
          width={0.95}
          d="M-8.2-3.3C-6-2-3-2.4-.2-5 2.8-2.4 6-2 8.2-3.3"
        />
      </Cast>
    </Cut>
  </Part>
);

const Boat = () => (
  <Part className="pirate-kraken-boat">
    <Cut>
      <Line tone="hull" width={1.5} d="M-1-5V-17" />
      <Line tone="hull" width={0.9} d="M-12.6-5.6V-12.6" />
    </Cut>
    <Part className="pirate-kraken-pennant">
      <Cut>
        <Fold
          tone="berry"
          lit="M0-1.7L-6.8.2 0 .2Z"
          shade="M0 .2H-6.8L0 1.9Z"
        />
      </Cut>
    </Part>
    <Part className="pirate-kraken-sail">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="canvas"
            d="M-1.2 1.4C-3.4 5.6-6 8.4-9.6 10.6-6.8 10-4 10.2-1.2 11Z"
          />
          <Sheet
            tone="canvas"
            d="M1.2.8C6.6 2.6 10.6 6.6 11.6 11.4 8.2 10.2 4.4 10.4 1.2 11.4Z"
          />
          <Line tone="crease" width={0.6} d="M1.6 5.6C4.4 5.4 7 5.8 9.2 6.8" />
        </Cast>
      </Cut>
    </Part>
    <Cut>
      <Cast step={1}>
        <Fold
          tone="hull"
          lit="M-15-6.8C-9.6-4.8 7.4-4.8 14.8-8 14.6-5.4 13.8-3.4 12.8-1.6H-12.6C-14-3-14.8-4.8-15-6.8Z"
          shade="M-12.6-1.6H12.8C11.8.4 10.2 2 8.4 3.4H-8.4C-10.2 2.2-11.6.4-12.6-1.6Z"
        />
        <Sheet
          tone="brass"
          edge={0}
          d="M-15-6.8C-9.6-4.8 7.4-4.8 14.8-8L14.6-6.2C7.4-3.2-9.4-3.2-14.7-5.2Z"
        />
        <Sheet
          tone="hollow"
          edge={0}
          d={disc(-6, -1.9, 0.9) + disc(0, -1.7, 0.9) + disc(6, -1.9, 0.9)}
        />
      </Cast>
    </Cut>
  </Part>
);

const row = (shape: {
  from: number;
  to: number;
  base: number;
  rise: number;
  step: number;
  seed: string;
  curl: number;
}) => {
  const all = { ...shape, floor: 42, fade: 46, fadeEnd: 66 };
  return { water: surf(all), foam: surf({ ...all, swell: 1.1 }) };
};
const FAR = row({
  from: 18,
  to: 246,
  base: 28.8,
  rise: 5,
  step: 21,
  seed: "deep",
  curl: 0.4,
});
const NEAR = row({
  from: 24,
  to: 236,
  base: 31,
  rise: 4.6,
  step: 25,
  seed: "shallow",
  curl: 0.7,
});

const Water = ({
  tone,
  foam,
  water,
}: {
  tone: string;
  foam: string;
  water: string;
}) => (
  <Cut>
    <Cast step={1}>
      <Sheet tone="foam" edge={0} d={foam} />
      <Sheet tone={tone} edge={0} d={water} />
    </Cast>
  </Cut>
);

const Bubble = ({ name }: { name: string }) => (
  <Part className={`pirate-kraken-${name}`}>
    <Cut>
      <Sheet tone="spray" edge={0} d={disc(0, 0, 2.8)} />
      <Sheet
        tone="foam"
        edge={0}
        d={cut(disc(0, 0, 2.2), disc(0.4, 0.5, 1.9))}
      />
    </Cut>
  </Part>
);

const Drop = ({ name, r }: { name: string; r: number }) => (
  <Part className={`pirate-kraken-${name}`}>
    <Cut>
      <Sheet tone="spray" edge={0.35} d={disc(0, 0, r * 0.86, r)} />
    </Cut>
  </Part>
);

export const Kraken = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="pirate-puppets" front={ComposerWing} intensity={intensity}>
    <Part className="pirate-kraken-set">
      <Part className="pirate-kraken-far">
        <Water tone="sea-middle" {...FAR} />
      </Part>
      <Arm />
      <Boat />
      <Hat />
      <Drop name="drop-a" r={1.5} />
      <Drop name="drop-b" r={1.2} />
      <Drop name="drop-c" r={1} />
      <Drop name="drop-d" r={1.3} />
      <Drop name="drip-a" r={1} />
      <Drop name="drip-b" r={1.1} />
      <Drop name="drip-c" r={0.9} />
      <Part className="pirate-kraken-near">
        <Water tone="sea-near" {...NEAR} />
      </Part>
      <Bubble name="bubble-a" />
      <Bubble name="bubble-b" />
      <Bubble name="bubble-c" />
    </Part>
  </Ledge>
);
