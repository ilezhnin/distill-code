// An egg that runs off before it has hatched, taps another one and loses. Its moves
// are in scripts/seasonal-scenes/scores/easter/chick-hatches.mjs.
import {
  Cast,
  disc,
  type Folded,
  leaf,
  Line,
  type Point,
  Sheet,
} from "../../kit";
import {
  Cut,
  Ledge,
  Part as KitPart,
  type PartProps,
} from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { around, egg, strip } from "./egg";
import { PaintedEgg } from "./painted";
import { ComposerWing } from "./trims";

const Part = ({ className, children }: PartProps) => (
  <KitPart className={`easter-chick-hatches-${className}`}>{children}</KitPart>
);

/** Two units of these drawings are one px. */
const FINE = 0.5;
const whole = ({ lit, shade }: Folded) => lit + shade;

/** The shell around its widest place, where it is going to break. */
const shell = egg({ height: 34, width: 26 });
const [, crown, peak, side, foot] = shell.shell.split("C");
const teeth: readonly Point[] = [
  [-13, 0],
  [-10, -2.6],
  [-7.4, 2.4],
  [-4.4, -2.2],
  [-1.6, 2.8],
  [1.8, -2.8],
  [4.6, 2],
  [7.6, -2.4],
  [10.4, 2.2],
  [13, 0],
];
const line = teeth.map(([x, y]) => `${x} ${y}`);
const upper = `M-13 0C${crown}C${peak}L${[...line].reverse().join("L")}Z`;
const lower = `M${line.join("L")}C${side}C${foot}`;

const upperPaint = shell.wrap(
  strip(shell, { y: -9.4 }, { y: -7.4 }) +
    around(shell, 6.2, (x) =>
      whole(leaf({ x, y: -11, length: 6.4, width: 4.2, belly: 0.4 })),
    ),
);
const lowerPaint = shell.wrap(
  strip(shell, { y: 5.4 }, { y: 7.2 }) +
    around(shell, 5.6, (x) => disc(x, 10, 1.3)),
);
/** The light on the whole egg, so that nobody sees two halves too early. */
const light = [-5.6, -8.4, 29] as const;

const Half = ({ d, paint }: { d: string; paint: string }) => (
  <>
    <Sheet tone="sky" edge={0.9} lamp={light} d={d} />
    <Sheet tone="shell" edge={0} lamp={light} d={paint} />
  </>
);

function Leg({ name }: { name: string }) {
  return (
    <Part className={name}>
      <Part className={`${name}-shin`}>
        <Cut unit={FINE}>
          <Sheet
            tone="beak"
            edge={0.4}
            d="M-1.1 -0.8H1.1V7.4L6 8.8L5.6 10.2L1.2 9.8L0.8 11.4H-0.8L-1.2 9.8L-5.6 10.2L-6 8.8L-1.1 7.4Z"
          />
        </Cut>
      </Part>
      <Cut unit={FINE}>
        <Sheet tone="beak" edge={0} d="M-1.2 -1H1.2V10.2H-1.2Z" />
      </Cut>
    </Part>
  );
}

const Wing = ({ name, right = false }: { name: string; right?: boolean }) => (
  <Part className={name}>
    <Cut unit={FINE}>
      <Sheet
        tone="down-wing"
        edge={0.7}
        d={
          right
            ? "M-1.6 -3.2C2.4 -4.2 6.6 0 6.8 7.4C5 8.8 3.6 8 2.8 6.8C1.8 7.8 0 7.2 -0.6 5.6C-2 4.4 -2.8 -1.4 -1.6 -3.2Z"
            : "M1.6 -3.2C-2.4 -4.2 -6.6 0 -6.8 7.4C-5 8.8 -3.6 8 -2.8 6.8C-1.8 7.8 0 7.2 0.6 5.6C2 4.4 2.8 -1.4 1.6 -3.2Z"
        }
      />
    </Cut>
  </Part>
);

const Ball = () => (
  <Part className="ball">
    <Cut unit={FINE}>
      <Sheet
        tone="chick"
        edge={0.9}
        d="M-11.4 0.6C-12 -7.6 -6.6 -12 0 -12C6.6 -12 12 -7.6 11.4 0.6C12.4 3.4 11 6 9.4 7.4C8 10 4 11.4 0 11.4C-4 11.4 -8 10 -9.4 7.4C-11 6 -12.4 3.4 -11.4 0.6Z"
      />
      <Sheet
        tone="ear"
        edge={0}
        d={disc(-7.8, 0.6, 1.9, 1.4) + disc(7.8, 0.6, 1.9, 1.4)}
      />
    </Cut>
    <Wing name="wing-left" />
    <Wing name="wing-right" right />
    <Part className="eyes">
      <Cut unit={FINE}>
        {[-4.6, 4.6].map((x) => (
          <g key={x}>
            <circle className="easter-pupil" cx={x} r={1.9} />
            <circle className="easter-glint" cx={x - 0.6} cy={-0.7} r={0.6} />
          </g>
        ))}
      </Cut>
    </Part>
    <Part className="beak">
      <Part className="jaw">
        <Cut unit={FINE}>
          <Sheet
            tone="beak-far"
            edge={0}
            d="M-2.6 -1.2H2.6C2 1.4 0.8 3.2 0 3.8C-0.8 3.2 -2 1.4 -2.6 -1.2Z"
          />
        </Cut>
      </Part>
      <Cut unit={FINE}>
        <Sheet
          tone="beak"
          edge={0.5}
          d="M-3.2 0.2C-2 -1.8 -0.8 -2.4 0 -2.4C0.8 -2.4 2 -1.8 3.2 0.2C2 1.4 0.8 1.9 0 1.9C-0.8 1.9 -2 1.4 -3.2 0.2Z"
        />
      </Cut>
    </Part>
  </Part>
);

export const ChickHatches = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="easter-paper" front={ComposerWing} intensity={intensity}>
    <Part className="rival">
      <Cut>
        <PaintedEgg
          tone="rose"
          pattern="cracks"
          y={-8.4}
          height={20}
          step={1}
        />
      </Cut>
    </Part>
    <Part className="chick">
      <Leg name="leg-left" />
      <Leg name="leg-right" />
      <Part className="body">
        <Ball />
        <Part className="low">
          <Cut unit={FINE}>
            <Half d={lower} paint={lowerPaint} />
          </Cut>
        </Part>
        <Part className="hat">
          <Cut unit={FINE}>
            <Cast step={1}>
              <Half d={upper} paint={upperPaint} />
            </Cast>
          </Cut>
        </Part>
        <Part className="whole">
          <Cut unit={FINE}>
            <Half d={shell.shell} paint={upperPaint + lowerPaint} />
          </Cut>
          <Part className="crack">
            <Cut unit={FINE}>
              <Line
                tone="crack"
                width={1.3}
                d={`M${teeth.map(([x, y]) => `${(x + 12.8).toFixed(1)} ${y}`).join("L")}`}
              />
            </Cut>
          </Part>
        </Part>
      </Part>
    </Part>
  </Ledge>
);
