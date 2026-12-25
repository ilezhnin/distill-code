// A pumpkin keeps watch until a moth sits down on its nose. The puppets of the scene
// pumpkin-vigil. The moves are in
// scripts/seasonal-scenes/scores/halloween/pumpkin-vigil.mjs.
import type { ReactNode } from "react";
import { Cast, clockwise, disc, hill, Line, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { Shine } from "./gourds";
import { mirrored, rib } from "./shapes";
import { ComposerWing } from "./trims";

const Vigil = ({ className, children }: PartProps) => (
  <Part className={`halloween-pumpkin-vigil-${className}`}>{children}</Part>
);
const both = (d: string) => clockwise(d) + clockwise(mirrored(d));

/** The shell around the middle of its foot, without its lid. */
const ribs = [
  { tone: "gourd3", d: rib(-10.6, [-15.2, -0.8], 4.6) },
  { tone: "gourd3", d: rib(10.8, [-14.8, -0.8], 4.5) },
  { tone: "gourd2", d: rib(-6.2, [-17, 0], 6.6) },
  { tone: "gourd2", d: rib(6.5, [-16.8, 0], 6.7) },
  { tone: "gourd1", d: rib(0, [-17.2, 0.2], 6.8) },
];
const LID =
  "M-7.2 0.9L-5 -0.7L-2.7 1L-0.4 -0.6L2 1.1L4.5 -0.7L7 0.9C6.8 -1.6 4 -3.6 0 -3.6C-4 -3.6 -7 -1.6 -7.2 0.9Z";
const STEM =
  "M-1.7 -3C-1.3 -4.8 -1.8 -6.6 -3.4 -8.3L0.4 -9.6C0.9 -7.2 1.9 -5 3.5 -3.3C1.8 -2.4 -0.2 -2.3 -1.7 -3Z";

/** Its faces. One is cut in the shell at a time. */
const SMILE =
  "M-7.8 -7C-6.4 -6 -4.7 -5.4 -3.1 -5.2L-2.9 -6.4L-0.7 -6.2L-0.7 -5C1 -4.9 2.4 -5 3.8 -5.3C5.3 -5.6 6.7 -6.2 7.9 -7C7 -3.7 4 -2.3 0 -2.3C-3.9 -2.3 -6.9 -3.7 -7.8 -7Z";
const calm =
  both(
    "M-6.9 -10.2C-6.2 -12.4 -5.2 -14 -4.1 -14.8C-3 -13.6 -2.2 -12 -1.9 -10.2C-3.4 -11.1 -5.3 -11.1 -6.9 -10.2Z",
  ) +
  "M0 -10L1.3 -7.9L-1.3 -7.9Z" +
  SMILE;
const itch = both(
  "M-7.2 -14.4L-1.8 -12.2L-7.2 -10L-7.2 -11.5L-4.8 -12.2L-7.2 -12.9Z",
);
const shock = disc(-4.1, 0, 2.5) + disc(4.1, 0, 2.5);
const mouth = disc(0, 0, 2.5, 2.2);

/** The holes are dark, and the candle shows in them. It leaves the wall of the shell
 * dark at the top. */
const Face = ({
  name,
  d,
  children,
}: {
  name: string;
  d: string;
  children?: ReactNode;
}) => (
  <Vigil className={name}>
    <Cut>
      <Sheet tone="hollow" edge={0} d={d} />
    </Cut>
    <Vigil className={`${name}-fire`}>
      <Cut>
        <g transform="translate(0.3 0.5)">
          <Sheet tone="fire" edge={0} d={d} />
        </g>
      </Cut>
    </Vigil>
    {children}
  </Vigil>
);

const Lantern = () => (
  <Vigil className="jack">
    <Cut>
      <Sheet
        tone="gourd3"
        edge={0}
        d="M-6.8 -15.6C-6.8 -17.6 -3.8 -18.4 0 -18.4C3.8 -18.4 6.8 -17.6 6.8 -15.6Z"
      />
      <Sheet tone="hollow" edge={0} d={disc(0, -16.2, 6.1, 1.5)} />
    </Cut>
    <Vigil className="wick">
      <Cut>
        <Sheet tone="fire" edge={0} d={disc(0, 0, 5.8, 1.35)} />
        <Sheet
          tone="fire"
          edge={0}
          d="M-2 0.4C-2.5 -2.2 -0.8 -3.6 0.3 -6.4C1.3 -4.2 2.6 -2.6 2 0.4Z"
        />
      </Cut>
    </Vigil>
    <Cut>
      <Cast step={1}>
        {ribs.map(({ tone, d }) => (
          <Sheet key={d} tone={tone} edge={0.35} d={d} />
        ))}
      </Cast>
    </Cut>
    <Vigil className="dusk">
      <Cut>
        <Sheet tone="dusk" edge={0} d={ribs.map(({ d }) => d).join("")} />
      </Cut>
    </Vigil>
    <Face name="calm" d={calm} />
    <Face name="itch" d={itch} />
    <Vigil className="shock">
      <Cut>
        <Sheet tone="hollow" edge={0} d={shock} />
      </Cut>
      <Vigil className="glow-worms">
        <Cut>
          <Sheet
            tone="cinder"
            edge={0}
            d={disc(-4.1, 0, 0.95) + disc(4.1, 0, 0.95)}
          />
        </Cut>
      </Vigil>
    </Vigil>
    <Face name="mouth" d={mouth} />
    <Vigil className="lid">
      <Cut>
        <Cast step={1}>
          <Sheet tone="gourd1" edge={0.35} d={LID} />
          <Sheet tone="stem" edge={0.3} d={STEM} />
        </Cast>
      </Cut>
      <Vigil className="lid-dusk">
        <Cut>
          <Sheet tone="dusk" edge={0} d={LID} />
        </Cut>
      </Vigil>
    </Vigil>
  </Vigil>
);

const FORE =
  "M0.3 -0.6C1.2 -3.4 3.8 -5.8 7.4 -6.2C8.3 -4.4 8 -1.8 6.6 0.2C4.4 1.3 2 1.1 0.3 0.5Z";
const HIND =
  "M0.3 -0.2C2.4 0 4.6 0.4 5.9 1.8C5.8 3.6 4.4 4.9 2.7 4.8C1.2 3.9 0.5 1.9 0.3 -0.2Z";
/** A dark hem. Spots would look like the eyes of whoever it sits on. */
const HEM =
  "M7.4 -6.2C8.3 -4.4 8 -1.8 6.6 0.2C6.1 0.5 5.6 0.6 5 0.7C6.3 -1.4 6.6 -3.6 5.7 -5.8Z";
const Pinned = ({ children }: { children: ReactNode }) => (
  <Cut unit={0.86}>{children}</Cut>
);
const Wing = ({ turn }: { turn: (d: string) => string }) => (
  <Pinned>
    <Cast step={1}>
      <Sheet tone="moth-far" edge={0.35} d={turn(HIND)} />
      <Sheet tone="moth" edge={0.35} d={turn(FORE)} />
      <Sheet tone="moth-spot" edge={0} d={turn(HEM)} />
    </Cast>
  </Pinned>
);
const Moth = () => (
  <Vigil className="moth">
    <Vigil className="moth-left">
      <Wing turn={(d) => clockwise(mirrored(d))} />
    </Vigil>
    <Vigil className="moth-right">
      <Wing turn={clockwise} />
    </Vigil>
    <Pinned>
      <Sheet
        tone="moth-far"
        edge={0.3}
        d="M0 -3.2C1.2 -3.2 1.6 -2.2 1.4 -1C1.7 1.4 1.1 3.8 0 4.9C-1.1 3.8 -1.7 1.4 -1.4 -1C-1.6 -2.2 -1.2 -3.2 0 -3.2Z"
      />
    </Pinned>
    <Vigil className="feelers">
      <Pinned>
        <Line
          tone="moth-line"
          width={0.6}
          d="M-0.5 0C-0.9 -1.9 -1.9 -3 -3.5 -3.5M0.5 0C0.9 -1.9 1.9 -3 3.5 -3.5"
        />
      </Pinned>
    </Vigil>
  </Vigil>
);

/** A curl of smoke, 11 high. */
const WISP =
  "M0.4 5.5C-3.4 3.6 -3.6 0.4 -0.8 -1.4C0.9 -2.5 0.8 -4.2 -0.6 -4.1C-1.6 -4 -1.8 -3 -1.1 -2.6C-3 -2.6 -3.4 -5.4 -0.6 -5.8C2.6 -6.2 4 -3 1.7 -0.6C-0.2 1.3 -0.6 3 0.4 5.5Z";
const heap = hill(
  [
    [-22, 2],
    [-15, 1],
    [-8, -1.3],
    [0, -0.4],
    [8, -1.7],
    [15, 0.6],
    [21, 2],
  ],
  2,
);
const clod = (r: number) =>
  polygon(
    [
      [-r, 0.2 * r],
      [-0.5 * r, -0.8 * r],
      [0.5 * r, -r],
      [r, -0.1 * r],
      [0.6 * r, 0.9 * r],
      [-0.4 * r, r],
    ],
    r * 0.4,
  );

const names = ["a", "b", "c", "d"] as const;

export const PumpkinVigil = ({ intensity }: SeasonalArtProps) => (
  <Ledge
    className="halloween-paper halloween-puppets"
    front={ComposerWing}
    intensity={intensity}
  >
    <Vigil className="light">
      <Cut>
        <Shine x={0} y={-9} r={46} flat={0.52} />
      </Cut>
    </Vigil>
    <Lantern />
    {names.slice(0, 3).map((name, index) => (
      <Vigil key={name} className={`smoke-${name}`}>
        <Cut>
          <Sheet
            tone="smoke"
            edge={0}
            d={index % 2 ? clockwise(mirrored(WISP)) : clockwise(WISP)}
          />
        </Cut>
      </Vigil>
    ))}
    <Vigil className="heap">
      <Cut>
        <Cast step={1}>
          <Sheet tone="heap" edge={0.35} d={heap} />
        </Cast>
      </Cut>
    </Vigil>
    {names.map((name, index) => (
      <Vigil key={name} className={`clod-${name}`}>
        <Cut>
          <Sheet tone="heap" edge={0.3} d={clod(1.3 + (index % 2) * 0.5)} />
        </Cut>
      </Vigil>
    ))}
    {names.map((name, index) => (
      <Vigil key={name} className={`spark-${name}`}>
        <Cut>
          <Sheet
            tone="cinder"
            edge={0}
            d={disc(0, 0, 0.8 + (index % 2) * 0.35)}
          />
        </Cut>
      </Vigil>
    ))}
    <Moth />
  </Ledge>
);
