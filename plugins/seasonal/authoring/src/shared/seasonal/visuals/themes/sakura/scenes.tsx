// Two stories on the composer's edge. The moves are the scores in
// scripts/seasonal-scenes/scores/sakura, compiled into scenes.css.
import type { ReactNode } from "react";
import { Cast, Fold, join, Line, leaf, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps, SeasonalScene } from "../../theme";
import { GlobeArt } from "./chime";
import {
  bud,
  cherry,
  cherryPetal,
  type Flower,
  heart,
  stamens,
  wood,
} from "./cuts";
import { Swallow } from "./swallow";
import { ComposerWing } from "./trims";
import "./scenes.css";

const PETALS = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

/** A loose petal around its middle. */
const Petal = ({ length = 6.4 }: { length?: number }) => (
  <Cut>
    <Cast step={1}>
      <Fold
        tone="petal"
        edge={0.35}
        {...cherryPetal({ y: length / 2, length, width: length * 0.86 })}
      />
    </Cast>
  </Cut>
);

const twig = (part: string) => `sakura-blossoms-${part}`;
const gust = (part: string) => `sakura-gust-${part}`;

/** The twig as its foot holds it, and its tip, which begins under the foot. Both are
 * as thick at the joint, or it shows. */
const FOOT = wood({
  thick: 4,
  thin: 2,
  knots: [0.44, 0.66],
  line: [
    [-34, 4],
    [8, -2.4],
    [40, -6.4],
    [78, -7.4],
    [112, -9.6],
  ],
});
const TIP = wood({
  thick: 2,
  thin: 0.9,
  line: [
    [-5, 0.5],
    [0, 0],
    [16, -2],
    [34, -3.6],
    [47, -6.6],
    [58, -11],
  ],
});
const LEAVES = join(
  leaf({ x: 45, y: -7.4, turn: 30, length: 7.2, width: 3 }),
  leaf({ x: 78, y: -5.8, turn: 116, length: 6.6, width: 2.8 }),
  leaf({ x: 84, y: -8.4, turn: 24, length: 8, width: 3.2 }),
);

const Wood = ({
  limb,
  children,
}: {
  limb: ReturnType<typeof wood>;
  children?: ReactNode;
}) => (
  <Cut>
    <Cast step={1}>
      <Sheet tone="bark" edge={0.45} d={limb.d} />
      <Sheet tone="bark-under" edge={0} d={limb.under} />
      {children}
    </Cast>
  </Cut>
);

interface GrownProps extends Pick<Flower, "r" | "away" | "flat"> {
  readonly name: string;
  /** Length of the bud, the way it leans with its flower, and their stalk. */
  readonly size: number;
  readonly lean: number;
  readonly stalk?: number;
  readonly tone?: string;
}

/** A bud on its stalk, and the same one open. The score exchanges them. */
function Grown({
  name,
  size,
  lean,
  stalk = size * 0.5,
  tone = "petal",
  ...look
}: GrownProps) {
  const { petals, cup } = bud({ y: -stalk, turn: 0, length: size });
  const flower = { y: -stalk - look.r * 0.62, turn: 14, ...look };
  return (
    <>
      <Part className={twig(`shut-${name}`)}>
        <Cut>
          <g transform={`rotate(${lean})`}>
            <Line tone="stalk" width={0.9} d={`M0 .6V${-stalk + 0.8}`} />
            <Fold tone="bud" edge={0.4} {...petals} />
            <Sheet tone="cup" edge={0} d={cup} />
          </g>
        </Cut>
      </Part>
      <Part className={twig(`open-${name}`)}>
        <Cut>
          <g transform={`rotate(${lean})`}>
            <Line tone="stalk" width={0.9} d={`M0 .6V${flower.y}`} />
            <Cast step={1}>
              <Fold tone={tone} edge={0.4} {...cherry(flower)} />
              <Sheet tone="heart" edge={0} d={heart(flower)} />
              <Sheet tone="pollen" edge={0} d={stamens(flower, 6).grains} />
            </Cast>
          </g>
        </Cut>
      </Part>
    </>
  );
}

const Stage = ({
  intensity,
  children,
}: SeasonalArtProps & { children: ReactNode }) => (
  <Ledge className="sakura-paper" front={ComposerWing} intensity={intensity}>
    {children}
  </Ledge>
);

function Blossoms({ intensity }: SeasonalArtProps) {
  return (
    <Stage intensity={intensity}>
      <Part className={twig("twig")}>
        <Part className={twig("tip")}>
          <Wood limb={TIP} />
          <Grown name="e" size={9.4} r={8.8} lean={4} />
        </Part>
        <Wood limb={FOOT}>
          <Fold tone="sprout" edge={0.3} {...LEAVES} />
        </Wood>
        <Grown name="a" size={5.8} r={5.4} lean={-26} tone="petal-deep" />
        <Grown
          name="b"
          size={7.4}
          r={8.2}
          lean={-12}
          stalk={4.6}
          away={30}
          flat={0.92}
        />
        <Grown
          name="c"
          size={5.6}
          r={5.8}
          lean={52}
          stalk={4.4}
          tone="petal-deep"
        />
        <Grown name="d" size={6.8} r={6.9} lean={14} away={200} flat={0.86} />
      </Part>
      <Swallow
        scene="blossoms"
        worn={
          <Part className={twig("worn")}>
            <Petal length={5.8} />
          </Part>
        }
      />
      {PETALS.slice(0, 5).map((name) => (
        <Part key={name} className={twig(`petal-${name}`)}>
          <Petal />
        </Part>
      ))}
    </Stage>
  );
}

/** Wind as one draws it: a line that curls at its head. */
const Streak = ({ length }: { length: number }) => (
  <Cut>
    <Line
      tone="wind"
      width={0.9}
      d={`M${length} -.6C${length * 0.7} -3 ${length * 0.42} 2.4 9 .4C3.4 -.8 .4 2.2 2.8 4C5 5.4 7.4 3.2 5.6 1.8`}
    />
  </Cut>
);

/** Lines around the glass that rings. None points up, where the stage ends. */
const RINGS = [-68, 68, 104, -104, 142, -142]
  .map((degrees) => {
    const angle = (degrees * Math.PI) / 180;
    const [x, y] = [Math.sin(angle), -Math.cos(angle)];
    return `M${(x * 11).toFixed(2)} ${(y * 11).toFixed(2)}L${(x * 14.4).toFixed(2)} ${(y * 14.4).toFixed(2)}`;
  })
  .join("");

const STRIP = [
  [-2.2, 1],
  [2.2, 1],
  [2.2, 10.4],
  [0, 8.8],
  [-2.2, 10.4],
] as const;

function Gust({ intensity }: SeasonalArtProps) {
  return (
    <Stage intensity={intensity}>
      <Part className={gust("streak-a")}>
        <Streak length={64} />
      </Part>
      <Part className={gust("streak-b")}>
        <Streak length={46} />
      </Part>
      <Part className={gust("chime")}>
        <Cut>
          <Line tone="thread" width={0.8} d="M0-40V16.4" />
        </Cut>
        <Part className={gust("strip")}>
          <Cut>
            <Line tone="thread" width={0.7} d="M0-6V1.4" />
            <Cast step={1}>
              <Sheet tone="bloom-mid" edge={0.3} d={polygon(STRIP)} />
              <Sheet
                tone="bead"
                edge={0}
                d={polygon([[-2.2, 7], [2.2, 5.2], ...STRIP.slice(2)])}
              />
            </Cast>
          </Cut>
        </Part>
        <Cut>
          <g transform="translate(0 16)">
            <GlobeArt size={14} />
          </g>
        </Cut>
        <Part className={gust("ring")}>
          <Cut>
            <Line tone="bead" width={1.1} d={RINGS} />
          </Cut>
        </Part>
      </Part>
      {PETALS.slice(0, 4).map((name) => (
        <Part key={name} className={gust(`petal-${name}`)}>
          <Petal />
        </Part>
      ))}
      <Swallow
        scene="gust"
        worn={PETALS.slice(0, 3).map((name) => (
          <Part key={name} className={gust(`worn-${name}`)}>
            <Petal length={6} />
          </Part>
        ))}
      />
      {PETALS.slice(4).map((name) => (
        <Part key={name} className={gust(`petal-${name}`)}>
          <Petal length={7.2} />
        </Part>
      ))}
    </Stage>
  );
}

export const scenes: readonly SeasonalScene[] = [
  { id: "sakura-blossoms", durationMs: 13_600, Art: Blossoms },
  { id: "sakura-gust", durationMs: 13_000, Art: Gust },
];
