// A hare that hides an egg, and the egg that comes back. Its moves are in
// scripts/seasonal-scenes/scores/easter/hare-hides-egg.mjs.
import { Cast, disc, Line, Sheet } from "../../kit";
import {
  Cut,
  Ledge,
  Part as KitPart,
  type PartProps,
} from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { PaintedEgg } from "./painted";
import { blade } from "./plants";
import { ComposerWing } from "./trims";

const Part = ({ className, children }: PartProps) => (
  <KitPart className={`easter-hare-hides-egg-${className}`}>{children}</KitPart>
);

/** Two units of these drawings are one px. */
const FINE = 0.5;

function Ear({ far = false, name }: { far?: boolean; name: string }) {
  return (
    <Part className={name}>
      <Cut unit={FINE}>
        <Sheet
          tone={far ? "hare-far" : "hare"}
          edge={0.9}
          d="M-2.6 2C-6.2 -6 -5.8 -16 -1 -23.4C4 -16.6 5.4 -6.6 2.8 2Z"
        />
        <Sheet
          tone={far ? "hare-far" : "ear"}
          edge={0}
          d="M-1 0C-3 -6 -2.8 -12.6 -0.8 -17.4C1.8 -12.6 2.4 -6 1.4 0Z"
        />
        <Sheet
          tone="soot"
          edge={0}
          d="M-4.2 -16.2C-3.4 -19 -2.3 -21.4 -1 -23.4C0.7 -21.2 2 -18.8 2.9 -16C0.6 -17.2 -2 -17.2 -4.2 -16.2Z"
        />
      </Cut>
    </Part>
  );
}

/** A foreleg hangs from its shoulder and ends in a pale paw. */
const Paw = ({ far = false, name }: { far?: boolean; name: string }) => (
  <Part className={name}>
    <Cut unit={FINE}>
      <Sheet
        tone={far ? "hare-far" : "hare"}
        edge={far ? 0 : 0.7}
        d="M-3.4 -3C-1.6 -5 3 -4.8 4 -2C4.6 1.6 3.4 5 3 7.4H-1.6C-1.8 4 -4.2 0.6 -3.4 -3Z"
      />
      <Sheet
        tone={far ? "hare-far" : "cream"}
        edge={0}
        d="M-1.8 6C-0.4 5.4 1.8 5.4 3.2 6C5 6.6 5.6 8.2 5 9.2H-1.4C-2.4 8.4 -2.4 6.8 -1.8 6Z"
      />
    </Cut>
  </Part>
);

function Haunch({ far = false }: { far?: boolean }) {
  const [thigh, foot] = far ? ["haunch-far", "foot-far"] : ["haunch", "foot"];
  return (
    <Part className={thigh}>
      <Part className={foot}>
        <Cut unit={FINE}>
          <Sheet
            tone={far ? "hare-far" : "hare"}
            edge={far ? 0 : 0.7}
            d="M-5.4 -2.6C0 -4.6 11 -3.4 14.6 0.2C15.8 1.8 14.6 3 12.6 3H-4.2C-7 3 -7.4 -1.4 -5.4 -2.6Z"
          />
          {!far && (
            <Sheet
              tone="cream"
              edge={0}
              d="M7 -1.6C10.4 -1.4 13.4 -0.8 14.6 0.2C15.8 1.8 14.6 3 12.6 3H6.4C5 1.4 5.4 -0.6 7 -1.6Z"
            />
          )}
        </Cut>
      </Part>
      <Cut unit={FINE}>
        <Sheet
          tone={far ? "hare-far" : "hare"}
          edge={far ? 0 : 0.8}
          d="M-9.4 -3C-8.4 -11.6 7.6 -12.4 10 -2.6C11.2 3.4 6.4 7.4 1.6 9.6C-1 11 -6.4 11.4 -8 8.8C-9.2 6.8 -9.8 1.4 -9.4 -3Z"
        />
      </Cut>
    </Part>
  );
}

const Eye = ({ x = 0, r = 2.1 }: { x?: number; r?: number }) => (
  <>
    <circle className="easter-pupil" cx={x} r={r} />
    <circle className="easter-glint" cx={x - 0.7} cy={-0.8} r={0.65} />
  </>
);

/** The head from the side, looking to the right. */
const Side = () => (
  <Part className="side">
    <Ear name="ear-far" far />
    <Ear name="ear-near" />
    <Cut unit={FINE}>
      <Sheet
        tone="hare"
        edge={0.9}
        d="M-7.4 1.4C-9.4 -7 -4 -12.8 3 -12.6C8.8 -12.4 12.8 -8.6 15.2 -4.4C16.8 -1.8 16 1.4 13 2.8C9 4.8 3 6.4 -2 5.8C-5.2 5.4 -6.8 4 -7.4 1.4Z"
      />
      <Sheet
        tone="cream"
        edge={0}
        d="M15.8 -1.6C12.4 -2.4 9 -1.4 7 0.8C5 3 1.8 4 -1.4 3.6C1 5.8 8.6 5 13 2.8C15.2 1.8 16 0.2 15.8 -1.6Z"
      />
      <Sheet
        tone="cream"
        edge={0}
        d="M3.4 -9.4C5.6 -10.4 9 -8.8 9.8 -6.4C8.6 -8 5.6 -8.8 3.4 -9.4Z"
      />
      <Sheet
        tone="nose"
        edge={0}
        d="M13.4 -4.4C15 -5.2 16.6 -3.8 16.2 -2.4C15.6 -1.2 14 -1.8 13.4 -4.4Z"
      />
      <Line tone="soot" width={0.5} d="M12.6 1.2C11 1.8 9.6 1.6 8.6 0.8" />
    </Cut>
    <Part className="eye">
      <Cut unit={FINE}>
        <Eye />
      </Cut>
    </Part>
  </Part>
);

/** The same head as it looks at the reader. */
const Front = () => (
  <Part className="front">
    <Ear name="ear-left" />
    <Ear name="ear-right" />
    <Cut unit={FINE}>
      <Sheet
        tone="hare"
        edge={0.9}
        d="M-9.8 -3.4C-9.8 -10.4 -5.4 -13 0 -13C5.4 -13 9.8 -10.4 9.8 -3.4C10.6 2.4 6 6.8 0 6.8C-6 6.8 -10.6 2.4 -9.8 -3.4Z"
      />
      <Sheet
        tone="cream"
        edge={0}
        d="M-6.6 2.2C-6.8 -1 -2.6 -2.2 0 -0.4C2.6 -2.2 6.8 -1 6.6 2.2C6.4 5.4 3 6.8 0 6.8C-3 6.8 -6.4 5.4 -6.6 2.2Z"
      />
      <Sheet
        tone="shell"
        edge={0}
        d="M-1.7 3.2H1.7V6.6C1.7 7.6 0.2 7.6 0 6.8C-0.2 7.6 -1.7 7.6 -1.7 6.6Z"
      />
      <Line
        tone="soot"
        width={0.45}
        d="M0 1V3.2M0 3.4V6.6M0 3C-1.4 4 -3 3.8 -4 2.8M0 3C1.4 4 3 3.8 4 2.8"
      />
      <Sheet
        tone="nose"
        edge={0}
        d="M-2 -1.4C-1 -2.2 1 -2.2 2 -1.4C1.8 0 0.8 1.2 0 1.4C-0.8 1.2 -1.8 0 -2 -1.4Z"
      />
    </Cut>
    <Part className="eyes">
      <Cut unit={FINE}>
        <Eye x={-5} />
        <Eye x={5} />
      </Cut>
    </Part>
  </Part>
);

const clods = ["a", "b", "c", "d", "e", "f"];
const heap =
  "M-19 1C-16 -0.6 -14.6 -4.4 -11.4 -6C-9.8 -8.6 -7 -8.4 -5.4 -10C-2.6 -11.4 1.8 -11 3.8 -10.2C6.2 -10 8.6 -7.8 10.2 -6.6C14 -5 15.8 -1 19 1Z";
/** Two blades came along with the earth. */
const sprouts = [
  blade([-2.4, -9.4, -22, 5.4, 1.7, -30]),
  blade([-1.2, -9.4, 16, 4.6, 1.6, 34]),
]
  .map(({ lit, shade }) => lit + shade)
  .join("");

export const HareHidesEgg = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="easter-paper" front={ComposerWing} intensity={intensity}>
    <Part className="set">
      <Part className="egg">
        <Cut>
          <PaintedEgg
            tone="rose"
            pattern="band"
            y={0.96}
            height={12}
            step={1}
          />
        </Cut>
      </Part>
      <Part className="heap">
        <Cut>
          <Cast step={1}>
            <Sheet tone="earth" d={heap} />
            <Sheet
              tone="earth-crumb"
              edge={0}
              d={
                disc(-9.8, -4.4, 1.1) +
                disc(-4.2, -7.4, 0.8) +
                disc(1.6, -5, 1.3) +
                disc(6.6, -7.2, 0.9) +
                disc(11.6, -3.6, 1)
              }
            />
            <Sheet tone="sod" edge={0} d={sprouts} />
          </Cast>
        </Cut>
      </Part>
      <Part className="hare">
        <Haunch far />
        <Part className="torso">
          <Paw name="paw-far" far />
          <Part className="tail">
            <Cut unit={FINE}>
              <Sheet
                tone="cream"
                edge={0.7}
                d="M2 -3.8C-1 -7 -7.4 -6.4 -8.2 -2C-9.4 2.4 -4.6 5.4 -1 4C1.4 3.4 3 1 2 -3.8Z"
              />
            </Cut>
          </Part>
          <Cut unit={FINE}>
            <Sheet
              tone="hare"
              edge={0.9}
              d="M-12 2C-14.4 -6.6 -8.4 -13.4 2 -13.4C10 -13.4 17 -12.6 24 -11C30 -9.6 32 -2 28 4C23 9.6 12 10.6 4 10C-4 9.6 -10.4 8 -12 2Z"
            />
            <Sheet
              tone="cream"
              edge={0}
              d="M29.6 -5C30.4 -1.6 30 1.4 28 4C23 9.6 12 10.6 4 10C10 8.4 15 8 19.6 5.4C24 3 26.4 -1.4 29.6 -5Z"
            />
          </Cut>
          <Part className="head">
            <Side />
            <Front />
          </Part>
          <Paw name="paw-near" />
        </Part>
        <Haunch />
      </Part>
    </Part>
    {clods.map((clod, order) => (
      <Part key={clod} className={`clod-${clod}`}>
        <Cut>
          <Sheet
            tone={order % 2 ? "earth-crumb" : "earth"}
            edge={0.3}
            d={
              order % 3
                ? "M-1.6 0.3C-1.8 -1.2 -0.4 -1.7 0.6 -1.4C1.8 -1 1.9 0.4 1.1 1.1C0.1 1.7 -1.3 1.5 -1.6 0.3Z"
                : "M-1.1 0.2C-1.2 -0.8 -0.2 -1.2 0.5 -0.9C1.3 -0.6 1.2 0.4 0.6 0.9C-0.1 1.2 -1 1 -1.1 0.2Z"
            }
          />
        </Cut>
      </Part>
    ))}
  </Ledge>
);
