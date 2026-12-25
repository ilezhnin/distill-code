// A mirror puts itself together again. Its reflection is one beat late. The score is
// scripts/seasonal-scenes/scores/friday-the-13th.
import { Cast, disc, Fold, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { BODY, FAR_LEG, HAUNCH, tail } from "./cat";
import { CatHead } from "./cat-puppet";
import { Foot, pavement } from "./ladder-scene";
import { frame, GLASS, lip, tie } from "./mirror";
import { ComposerWing } from "./trims";

const Piece = ({ className, children }: PartProps) => (
  <Part className={`friday-mend-${className}`}>{children}</Part>
);

/** Px for one unit of the large mirror and of the cat that sits below the lamp. */
const SMALL = 0.224;
const CAT = 0.45;

/** Seven pieces around the blow, each around its own middle. The score has the places
 * of the middles. */
const SHARDS = [
  {
    name: "a",
    tone: "shard",
    points: [
      [-0.3, 4.7],
      [-3.6, -2.8],
      [-2, -3.1],
      [-0.5, -3],
      [1.1, -2.5],
      [2.5, -1.7],
      [3.7, -0.5],
    ],
  },
  {
    name: "b",
    tone: "paint",
    points: [
      [-3.8, 0.8],
      [0.2, -4.3],
      [1.2, -3],
      [1.9, -1.5],
      [2.4, 0.2],
      [2.7, 1.9],
      [2.7, 3.7],
    ],
  },
  {
    name: "c",
    tone: "shard-back",
    points: [
      [-3.6, -4.4],
      [3, -1.4],
      [2.7, 0.1],
      [2.3, 1.6],
      [1.7, 2.9],
      [0.9, 4.2],
      [-0.1, 5.2],
    ],
  },
  {
    name: "d",
    tone: "shard",
    points: [
      [-0.4, -7.5],
      [3.2, 2.2],
      [2.1, 3.1],
      [0.9, 3.7],
      [-0.4, 4.2],
      [-1.7, 4.3],
      [-3, 4.2],
    ],
  },
  {
    name: "e",
    tone: "shard-back",
    points: [
      [3.9, -6.4],
      [1.4, 5.3],
      [-0.1, 4.8],
      [-1.5, 4.1],
      [-2.8, 3],
      [-3.9, 1.7],
      [-4.7, 0.1],
    ],
  },
  {
    name: "f",
    tone: "shard",
    points: [
      [6.2, -1.5],
      [-2.4, 5],
      [-3, 3.3],
      [-3.3, 1.6],
      [-3.3, -0.2],
      [-3.1, -1.9],
      [-2.6, -3.6],
    ],
  },
  {
    name: "g",
    tone: "paint",
    points: [
      [4.4, 3.5],
      [-4.4, 1.4],
      [-3.7, -0.1],
      [-2.8, -1.5],
      [-1.7, -2.6],
      [-0.4, -3.5],
      [1, -4.1],
    ],
  },
] as const;

const foot = polygon(
  [
    [-8.6, 13.8],
    [-7.4, 11.4],
    [-2.6, 11],
    [-2, 9.4],
    [2, 9.4],
    [2.6, 11],
    [7.4, 11.4],
    [8.6, 13.8],
  ],
  0.8,
);

/** The large one's middle comes to 0 0. */
const large = `translate(0 ${-GLASS.y})`;
/** The oval of the glass. What moves in it is cut off at its edge. */
const glass = {
  position: "absolute",
  clipPath: `ellipse(${GLASS.rx * SMALL}px ${GLASS.ry * SMALL}px at 0 0)`,
} as const;
/** The reflection is drawn like the cat, and turned round in the glass. */
const turned = { position: "absolute", scale: "-0.92 0.92" } as const;

export const MendingMirror = ({ intensity }: SeasonalArtProps) => (
  <Ledge
    className="friday-paper friday-stage"
    front={ComposerWing}
    intensity={intensity}
  >
    <Piece className="set">
      <Cut>
        <Cast step={1}>
          <Sheet tone="kerb" d={pavement} />
        </Cast>
      </Cut>
      <Piece className="mirror">
        <Cut>
          <Cast step={1}>
            <Sheet tone="silver" d={foot} />
          </Cast>
          <Sheet
            tone="back"
            edge={0}
            d={disc(0, 0, GLASS.rx * SMALL + 0.4, GLASS.ry * SMALL + 0.4)}
          />
        </Cut>
        <span style={glass}>
          <Piece className="whole">
            <Cut>
              <Sheet tone="glass" edge={0} d={disc(0, 0, 9, 11)} />
              <Sheet
                tone="glint"
                edge={0}
                d="M-9 3L4-12H7.4L-9 7.2ZM-6 11L9-6.6V-4.6L-4.4 11Z"
              />
            </Cut>
          </Piece>
          <Piece className="image">
            <span style={turned}>
              <Cut unit={CAT}>
                <Sheet tone="cat" d={FAR_LEG} />
                <Sheet tone="cat" d={BODY} />
              </Cut>
              <Piece className="image-head">
                <CatHead scene="mend" name="image" />
              </Piece>
            </span>
          </Piece>
          <Piece className="gleam">
            <Cut>
              <Sheet tone="gleam" edge={0} d="M-3-13H4L0 13H-7Z" />
            </Cut>
          </Piece>
        </span>
        <Cut unit={SMALL}>
          <g transform={large}>
            <Cast step={2}>
              <Sheet tone="silver" d={frame} />
              <Sheet tone="lip" d={lip} />
            </Cast>
          </g>
          <g transform="translate(0 -56) scale(1.25) translate(0 -54)">
            <Cast step={1}>
              <Fold tone="ribbon" lit={tie.lit} shade={tie.shade} />
              <Sheet tone="ribbon" d={tie.knot} />
            </Cast>
          </g>
        </Cut>
      </Piece>
    </Piece>
    {SHARDS.map(({ name, tone, points }) => (
      <Piece key={name} className={name}>
        <Cut>
          <Cast step={1}>
            <Sheet tone={tone} edge={0.5} d={polygon(points)} />
          </Cast>
        </Cut>
      </Piece>
    ))}
    <Piece className="cat">
      <Piece className="tail">
        <Cut unit={CAT}>
          <Sheet tone="cat-leg" edge={0.4} d={tail} />
        </Cut>
      </Piece>
      <Cut unit={CAT}>
        <Cast step={1}>
          <Sheet tone="cat" d={FAR_LEG} />
          <Sheet tone="cat" d={BODY} />
          <Sheet tone="cat" d={HAUNCH} edge={0.5} />
        </Cast>
      </Cut>
      <Piece className="head">
        <CatHead scene="mend" />
      </Piece>
    </Piece>
    <Foot />
  </Ledge>
);
