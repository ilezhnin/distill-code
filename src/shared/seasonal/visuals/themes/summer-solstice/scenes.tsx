// The two rare scenes on the composer. Their moves are in
// scripts/seasonal-scenes/scores/summer-solstice.
import { type ReactNode, useId } from "react";
import {
  blossom,
  Cast,
  curve,
  disc,
  Fold,
  Line,
  type Point,
  polygon,
  Sheet,
} from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps, SeasonalScene } from "../../theme";
import { fringe, jagged, slits } from "./cuts";
import { Daisy, Poppy, Stem } from "./flowers";
import { ComposerWing } from "./trims";
import { Upright } from "./upright";
import "./scenes.css";

interface PartProps {
  readonly part: string;
  readonly children?: ReactNode;
}
const Gate = ({ part, children }: PartProps) => (
  <Part className={`solstice-sun-gate-${part}`}>{children}</Part>
);
const Bee = ({ part, children }: PartProps) => (
  <Part className={`solstice-bee-visit-${part}`}>{children}</Part>
);

/** A flower in two parts of `scene`: the stem, and the head on its end. */
const Flower = ({
  scene: Scene,
  part,
  length,
  children,
}: {
  scene: typeof Gate;
  part: string;
  length: number;
  children: ReactNode;
}) => (
  <Scene part={part}>
    <Cut>
      <Stem
        line={[
          [0, 1],
          [0.9, -length * 0.5],
          [0, -length],
        ]}
        width={1}
      />
    </Cut>
    <Scene part={`${part}-head`}>
      <Cut>
        <Cast step={1}>{children}</Cast>
      </Cut>
    </Scene>
  </Scene>
);

/** Ground for a scene: a low mound with short grass, flat at both ends. */
const mound = (from: number, to: number, seed: string) =>
  fringe({
    crest: [
      [from, 34],
      [from + 24, 32.4],
      [(from + to) / 2, 31.4],
      [to - 30, 32.6],
      [to, 34],
    ],
    floor: 48,
    tall: (x) => 3 * Math.min(1, (x - from) / 20, (to - x) / 26),
    step: 2.8,
    lean: 0.1,
    seed,
  });
const gateMound = mound(50, 214, "gate mound");

/** The light behind the sun, as `[offset, hue, opacity]`. It is flat, because the stage
 * is only 34 px high and would cut a round one in a line. */
const day = [
  [0.16, "orange", 0.95],
  [0.36, "orange", 0.62],
  [0.58, "rose", 0.42],
  [0.8, "violet", 0.2],
  [1, "violet", 0],
] as const;
const dusk = [
  [0.1, "rose", 0.9],
  [0.4, "rose", 0.6],
  [0.72, "violet", 0.34],
  [1, "violet", 0],
] as const;
function Light({ stops }: { stops: typeof day | typeof dusk }) {
  const id = useId();
  return (
    <Cut>
      <radialGradient id={id}>
        {stops.map(([offset, hue, opacity]) => (
          <stop
            key={offset}
            offset={offset}
            stopColor={`var(--solstice-${hue})`}
            stopOpacity={opacity}
          />
        ))}
      </radialGradient>
      <ellipse rx="36" ry="11.2" fill={`url(#${id})`} />
    </Cut>
  );
}

/** The sun is a coil, like the sign on the stone. So one sees that it rolls. */
const coil = curve(
  Array.from({ length: 20 }, (_, step): Point => {
    const angle = -0.4 + step * 0.62;
    const r = 0.5 + step * 0.235;
    return [Math.cos(angle) * r, Math.sin(angle) * r];
  }),
);
/** The straight rays of the big picture, flat like the light of this night. */
const longRays = slits([
  [-96, 8.2, 24, 1.4],
  [-72, 8, 20, 1.5],
  [-48, 7.8, 14.8, 1.5],
  [-24, 7.8, 11.6, 1.5],
  [0, 7.8, 10.8, 1.5],
  [24, 7.8, 11.6, 1.5],
  [48, 7.8, 14.8, 1.5],
  [72, 8, 20, 1.5],
  [96, 8.2, 24, 1.4],
]);
const shortRays = slits([
  [-84, 8.2, 15, 1],
  [-60, 8, 12.6, 1],
  [-36, 8, 10.8, 1],
  [36, 8, 10.8, 1],
  [60, 8, 12.6, 1],
  [84, 8.2, 15, 1],
]);
const Rays = ({ d }: { d: string }) => (
  <Cut>
    <Sheet tone="ray" edge={0.25} lamp={[0, 0, 25]} d={d} />
  </Cut>
);

const Chip = ({ name, turn }: { name: string; turn: number }) => (
  <Gate part={`chip-${name}`}>
    <Cut>
      <Sheet
        tone="slate-top"
        edge={0}
        d={polygon([
          [-1.1, 0.5 + turn],
          [0.2, -1],
          [1.1, 0.3],
          [0.1, 1],
        ])}
      />
    </Cut>
  </Gate>
);

function SunGate({ intensity }: SeasonalArtProps) {
  return (
    <Ledge
      className="solstice-paper"
      front={ComposerWing}
      intensity={intensity}
    >
      <Gate part="set">
        <Gate part="sky">
          <Gate part="light">
            <Light stops={day} />
          </Gate>
          <Gate part="dusk">
            <Light stops={dusk} />
          </Gate>
          <Gate part="long">
            <Rays d={longRays} />
          </Gate>
          <Gate part="short">
            <Rays d={shortRays} />
          </Gate>
        </Gate>
        <Gate part="left">
          <Cut>
            <Upright x={0} base={3} width={7.4} height={16.2} sun={1} />
          </Cut>
        </Gate>
        {/* It comes from behind the right stone and leaves in front of the left one. */}
        <Gate part="sun">
          <Gate part="body">
            <Gate part="turn">
              <Cut>
                <Cast step={1}>
                  <Sheet tone="sun" lamp={[0, 0, 6.8]} d={disc(0, 0, 6.2)} />
                  <Line tone="coil" width={0.85} d={coil} />
                </Cast>
              </Cut>
            </Gate>
          </Gate>
        </Gate>
        <Gate part="right">
          <Cut>
            <Upright x={0} base={3} width={7.4} height={16.2} sun={-1} />
          </Cut>
        </Gate>
        <Gate part="lintel">
          <Cut>
            <Cast step={1}>
              <Sheet
                tone="slate"
                d={polygon(
                  [
                    [-11.6, 0.4],
                    [-12.4, -3],
                    [-11.2, -4.8],
                    [3, -4.2],
                    [11, -4.4],
                    [12.2, -2.4],
                    [11.4, 0.2],
                    [0, -0.3],
                  ],
                  0.8,
                )}
              />
              <Sheet
                tone="slate-top"
                edge={0}
                d={polygon(
                  [
                    [-12.2, -3.1],
                    [-11.2, -4.8],
                    [3, -4.2],
                    [11, -4.4],
                    [12, -3],
                    [3, -3],
                  ],
                  0.5,
                )}
              />
            </Cast>
          </Cut>
        </Gate>
        <Flower scene={Gate} part="early" length={12.4}>
          <Daisy x={0} y={0} r={5} />
        </Flower>
        <Flower scene={Gate} part="gate" length={9.6}>
          <Daisy x={0} y={0} r={4.2} petals={10} turn={12} />
        </Flower>
        <Flower scene={Gate} part="first" length={11.4}>
          <Daisy x={0} y={0} r={4.8} turn={9} />
        </Flower>
        <Flower scene={Gate} part="second" length={14}>
          <Poppy x={0} y={2.4} r={4.8} />
        </Flower>
        <Flower scene={Gate} part="lazy" length={9.4}>
          <Daisy x={0} y={0} r={4.4} petals={10} />
        </Flower>
        <Cut>
          <Cast step={1}>
            <Sheet tone="grass" edge={0.35} d={gateMound} />
          </Cast>
        </Cut>
      </Gate>
      <Chip name="a" turn={0} />
      <Chip name="b" turn={0.2} />
      <Chip name="c" turn={-0.2} />
      <Chip name="d" turn={0.1} />
    </Ledge>
  );
}

const beeMound = mound(56, 216, "bee mound");

/** A band around an oval back, bent like the back it lies on. */
const band = (
  x: number,
  y: number,
  rx: number,
  ry: number,
  from: number,
  to: number,
) => {
  const side = (at: number, way: 1 | -1) =>
    Array.from({ length: 7 }, (_, step): Point => {
      const angle = ((-90 + step * 30) * way * Math.PI) / 180;
      const across = Math.sqrt(1 - at * at);
      return [
        x + rx * (at + Math.cos(angle) * 0.16),
        y + ry * Math.sin(angle) * across,
      ];
    });
  return polygon([...side(from, 1), ...side(to, -1)]);
};
const ABDOMEN = [-2.8, 0.5, 5.6, 4.6] as const;

const Wing = () => (
  <Cut>
    <Sheet
      tone="wing"
      edge={0.3}
      d="M0 0.6C-1.6 -1.6 -4.8 -5.2 -8 -6.2C-10.4 -6.8 -11 -4.8 -9 -2.8C-6.8 -0.6 -2.6 1.2 0 0.6Z"
    />
  </Cut>
);
const specks = {
  a: 1.3,
  b: 0.9,
  c: 1.1,
  d: 1.4,
  e: 1,
  f: 1.2,
  g: 0.9,
  h: 1,
} as const;
const Speck = ({ part, r }: { part: string; r: number }) => (
  <Bee part={part}>
    <Cut>
      <Sheet tone="yolk" edge={0} d={disc(0, 0, r)} />
    </Cut>
  </Bee>
);
/** One of the four pieces of the stem. They overlap, so that no bend shows a gap. */
const Piece = () => (
  <Cut>
    <Line tone="stem" width={1.5} d="M0 0L0 -4.2" />
  </Cut>
);

/** The daisy as the bee sees it: from the side, open like a dish. */
function Dish() {
  return (
    <Cut>
      <Cast step={1}>
        <Sheet tone="calyx" edge={0} d={disc(0, 1.4, 2.4, 1.8)} />
        <g transform="scale(1 0.56)">
          <Fold
            tone="daisy"
            {...blossom({ r: 8.6, petals: 13, notch: 0, width: 3.1, turn: 6 })}
          />
        </g>
        <Sheet tone="heart" d={disc(0, -0.8, 3.1, 1.9)} />
      </Cast>
    </Cut>
  );
}

function Bumblebee() {
  return (
    <Bee part="bee">
      <Bee part="body">
        <Bee part="far-wing">
          <Wing />
        </Bee>
        <Bee part="legs">
          <Cut>
            <Line
              tone="bee"
              width={0.95}
              d="M-3 0C-3.4 1 -3.6 1.6 -4.4 2.4M-0.2 0.2C-0.2 1.2 0 1.8 0.4 2.8M2.6 -0.4C3 0.6 3.4 1.2 4.2 2"
            />
          </Cut>
        </Bee>
        <Bee part="feelers">
          <Cut>
            <Line
              tone="bee"
              width={0.75}
              d="M0 0C0.8 -1.6 2 -2.4 3.2 -2.2M-0.8 -0.4C-0.4 -2 0.6 -3.2 1.8 -3.4"
            />
          </Cut>
        </Bee>
        <Cut>
          <Cast step={1}>
            <Sheet tone="bee" edge={0.35} d={jagged(...ABDOMEN, 17)} />
            <Sheet
              tone="bee-tail"
              edge={0}
              d={band(...ABDOMEN, -0.98, -0.64)}
            />
            <Sheet tone="bee-gold" edge={0} d={band(...ABDOMEN, -0.2, 0.18)} />
            <Sheet tone="bee" edge={0.3} d={disc(6.9, 0.6, 2.3, 2.1)} />
            <Sheet
              tone="bee-gold"
              edge={0.4}
              d={jagged(3.2, -0.8, 3.9, 3.9, 13)}
            />
            <Sheet
              tone="bee"
              edge={0}
              d={band(2.8, -0.8, 3.4, 3.2, -0.42, 0.1)}
            />
            <Sheet tone="daisy" edge={0} d={disc(7.7, 0, 0.6)} />
          </Cast>
        </Cut>
        <Bee part="near-wing">
          <Wing />
        </Bee>
        <Bee part="dusting">
          <Cut>
            <Sheet
              tone="yolk"
              edge={0.2}
              d={[
                disc(-6.2, -1.2, 1.2),
                disc(-3.4, -3, 1.4),
                disc(-3.9, 0.6, 1.1),
                disc(-0.8, -1.6, 1.3),
                disc(-1.4, 2.4, 1),
                disc(1.6, -3.4, 1.5),
                disc(4.4, -2.8, 1.3),
                disc(3.4, 0.4, 1.1),
                disc(6.9, -1.3, 1.1),
              ].join("")}
            />
          </Cut>
        </Bee>
      </Bee>
    </Bee>
  );
}

function BeeVisit({ intensity }: SeasonalArtProps) {
  return (
    <Ledge
      className="solstice-paper"
      front={ComposerWing}
      intensity={intensity}
    >
      <Bee part="set">
        <Flower scene={Bee} part="small" length={10}>
          <Daisy x={0} y={0} r={4.4} petals={10} />
        </Flower>
        <Flower scene={Bee} part="poppy" length={14}>
          <Poppy x={0} y={2.4} r={5.2} />
        </Flower>
        <Flower scene={Bee} part="far" length={11.4}>
          <Daisy x={0} y={0} r={4.8} turn={11} />
        </Flower>
        <Bee part="stem-a">
          <Piece />
          <Bee part="stem-b">
            <Piece />
            <Bee part="stem-c">
              <Piece />
              <Bee part="stem-d">
                <Piece />
                <Bee part="bloom">
                  <Dish />
                </Bee>
              </Bee>
            </Bee>
          </Bee>
        </Bee>
        <Cut>
          <Cast step={1}>
            <Sheet tone="grass" edge={0.35} d={beeMound} />
          </Cast>
        </Cut>
      </Bee>
      <Bumblebee />
      {Object.entries(specks).map(([name, r]) => (
        <Speck key={name} part={`grain-${name}`} r={r} />
      ))}
      <Speck part="speck-a" r={1.2} />
      <Speck part="speck-b" r={0.9} />
      <Speck part="speck-c" r={1} />
    </Ledge>
  );
}

export const scenes: readonly SeasonalScene[] = [
  { id: "solstice-sun-gate", durationMs: 14_000, Art: SunGate },
  { id: "solstice-bee-visit", durationMs: 13_000, Art: BeeVisit },
];
