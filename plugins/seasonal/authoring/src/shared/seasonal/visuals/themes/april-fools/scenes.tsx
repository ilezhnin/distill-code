// The rare scenes of the first of April: a tin that everybody watches from the wrong
// end, and a snail that carries a paper fish on its back without knowing. The moves
// are in the scores, see scenes.css.
import type { ReactNode } from "react";
import { Cast, curve, disc, Fold, Line, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps, SeasonalScene } from "../../theme";
import { coil, paperFish, placed, tape } from "./shapes";
import { ComposerWing } from "./trims";
import "./puppets.css";
import "./scenes.css";

const SOLE =
  "M-17 .5C-13.4-.9-10.6-3.9-5-4.3L7.4-4.5C11.6-4.5 13.8-2.4 13.6.5Z";
const NECK =
  "M-3.7 2C-3.3-2-1.3-4.3-.4-7.2C.6-10.5 5.2-11.3 7-8.7C8.4-6.5 7.2-4.3 5.3-3.2C3.8-2.2 3.4-.2 3.4 2Z";
const SHELL =
  "M-8.9-7.9C-9.1-13-5.2-17.2.1-17.2C5.4-17.2 9-13.2 8.9-8.3C8.8-3.6 6.6.4 1.4.7H-3.4C-6.8.4-8.7-3.8-8.9-7.9Z";
/** The whorl of the shell, from its mouth to the middle. */
const WHORL = curve(
  Array.from({ length: 21 }, (_, step) => {
    const angle = ((70 - step * 30) * Math.PI) / 180;
    const r = 6.7 - step * 0.29;
    return [0.1 + r * Math.cos(angle), -8.5 + r * Math.sin(angle)] as const;
  }),
);

/** An eye on its stalk, pinned at the foot of the stalk. */
const Stalk = () => (
  <Cut>
    <Line tone="stalk" width={1.5} d="M0 .6C-.3-2 .1-4 .5-6" />
    <Sheet tone="skin" d={disc(0.6, -7, 1.9)} />
    <circle className="fools-eye" cx="1.15" cy="-7.1" r="1" />
  </Cut>
);

/** A snail that looks to the right. Its pin is on the ground under the shell. */
function Snail({
  scene,
  onShell,
  children,
}: {
  scene: "can" | "stowaway";
  onShell?: ReactNode;
  children?: ReactNode;
}) {
  const name = (part: string) => `fools-${scene}-${part}`;
  return (
    <Part className={name("snail")}>
      <Part className={name("sole")}>
        <Cut>
          <Sheet tone="skin" d={SOLE} />
        </Cut>
      </Part>
      <Part className={name("neck")}>
        <Part className={name("stalk-far")}>
          <Stalk />
        </Part>
        <Cut>
          <Cast step={1}>
            <Sheet tone="skin" d={NECK} />
          </Cast>
        </Cut>
        <Part className={name("stalk-near")}>
          <Stalk />
        </Part>
      </Part>
      <Part className={name("shell")}>
        <Cut>
          <Cast step={1}>
            <Sheet tone="plum" d={SHELL} />
          </Cast>
          <Line tone="lemon" width={1.5} d={WHORL} />
        </Cut>
        {onShell}
      </Part>
      {children}
    </Part>
  );
}

/** A thread from above. It stretches, and its upper end is lost in the dark. */
const Thread = ({ className }: { className: string }) => (
  <Part className={className}>
    <span className="fools-thread" />
  </Part>
);

const LID = polygon(
  [
    [-8.4, 0.4],
    [-8.4, -2.6],
    [8.4, -2.6],
    [8.4, 0.4],
  ],
  0.8,
);
/** Where its pin is: on the tin at its right end, in the air in its middle. */
const Lid = ({ x = 0, y = 0 }: { x?: number; y?: number }) => (
  <Cut>
    <Cast step={1}>
      <g transform={`translate(${x} ${y})`}>
        <Sheet tone="plum" d={LID} />
      </g>
    </Cast>
  </Cut>
);

const TIN = polygon(
  [
    [-7.4, 0],
    [-7.4, -14],
    [7.4, -14],
    [7.4, 0],
  ],
  0.7,
);
const BAND = polygon([
  [-7.4, -3],
  [-7.4, -11.2],
  [7.4, -11.2],
  [7.4, -3],
]);
const NUT =
  "M-4.2-7.1C-4.2-9.6-1.4-9.5-.2-8.5C1.2-9.9 4.5-9.7 4.5-7C4.5-4.4 1.2-4.3-.2-5.6C-1.4-4.7-4.2-4.6-4.2-7.1Z";

/** A paper fish that looks over the edge, nose up. */
const Peeper = {
  lit: placed(paperFish.lit, 0, 0, 0.56, -90),
  shade: placed(paperFish.shade, 0, 0, 0.56, -90),
};

const SpringCan = ({ intensity }: SeasonalArtProps) => (
  <Ledge
    className="fools-paper fools-puppets"
    front={ComposerWing}
    intensity={intensity}
  >
    <Part className="fools-can-peeper">
      <Cut>
        <Cast step={1}>
          <Fold tone="coral" {...Peeper} />
        </Cast>
        <Sheet tone="cream" edge={0} d={disc(-1.9, -7.4, 1.5)} />
        <circle className="fools-eye" cx="-2.35" cy="-7.2" r="0.75" />
      </Cut>
    </Part>
    <Thread className="fools-can-thread" />
    <Part className="fools-can-tin">
      <Part className="fools-can-coil">
        <Cut>
          <Line
            tone="plum"
            width={1.5}
            d={coil(0, 0, 14, { turns: 4, foot: 5.4, top: 5 })}
          />
        </Cut>
      </Part>
      <Part className="fools-can-box">
        <Part className="fools-can-bottom">
          <Cut>
            <Sheet tone="plum" edge={0.3} d="M0-.7H14.4V.7H0Z" />
          </Cut>
        </Part>
        <Cut>
          <Cast step={1}>
            <Sheet tone="lemon" d={TIN} />
          </Cast>
          <Sheet tone="coral" edge={0.3} d={BAND} />
          <Sheet tone="cream" edge={0} d={NUT} />
        </Cut>
        <Part className="fools-can-lid">
          <Lid x={-7.4} />
        </Part>
      </Part>
    </Part>
    <Snail
      scene="can"
      onShell={
        <Part className="fools-can-hat">
          <Lid y={1.1} />
        </Part>
      }
    />
  </Ledge>
);

/** The paper fish as it hangs from its strip of tape, nose down. */
const HUNG = {
  lit: placed(paperFish.lit, 0, 11.6, 0.56, 90),
  shade: placed(paperFish.shade, 0, 11.6, 0.56, 90),
};

const Stowaway = ({ intensity }: SeasonalArtProps) => (
  <Ledge
    className="fools-paper fools-puppets"
    front={ComposerWing}
    intensity={intensity}
  >
    <Thread className="fools-stowaway-thread" />
    <Snail scene="stowaway">
      <Part className="fools-stowaway-fish">
        <Cut>
          <Cast step={1}>
            <Fold tone="coral" {...HUNG} />
          </Cast>
          <Sheet tone="lemon" edge={0.3} d={tape(0, 0.4, 7.4, 3.4, 4)} />
        </Cut>
      </Part>
    </Snail>
  </Ledge>
);

export const scenes: readonly SeasonalScene[] = [
  { id: "spring-can", durationMs: 14_000, Art: SpringCan },
  { id: "stowaway-paper-fish", durationMs: 14_000, Art: Stowaway },
];
