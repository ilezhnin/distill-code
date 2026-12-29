// The black cat of today meets a ladder. The score is in
// scripts/seasonal-scenes/scores/friday-the-13th.
import { Cast, disc, hill, Line, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { WalkingCat } from "./cat-puppet";
import { Halo } from "./light";
import { ComposerWing } from "./trims";

const Piece = ({ className, children }: PartProps) => (
  <Part className={`friday-ladder-${className}`}>{children}</Part>
);

/** What the scenes stand on. It covers the trim's own street. */
export const pavement = hill(
  [
    [18, 34],
    [46, 31],
    [92, 30.5],
    [140, 30.3],
    [186, 30.7],
    [238, 34],
  ],
  36,
);

/** The last row of the stage. Who sinks behind the street would show again under it. */
export const Foot = () => (
  <Cut>
    <Sheet tone="foot" edge={0} d="M44 33H236V36H44Z" />
  </Cut>
);

/** Seen from the side, open, with somebody's pot of paint on it. */
const front = polygon([
  [-14, 1],
  [-2.6, -22],
  [-0.4, -22],
  [-11.4, 1],
]);
const back = polygon([
  [12, 1],
  [1, -22],
  [2.8, -22],
  [14, 1],
]);
const treads = [-4.6, -9.4, -14.2, -18.4]
  .map((y) => {
    const x = -12.7 + ((y - 1) / -23) * 11.2;
    return polygon([
      [x - 1.4, y - 0.7],
      [x + 5, y - 0.7],
      [x + 5, y + 0.7],
      [x - 1.4, y + 0.7],
    ]);
  })
  .join("");
const board = polygon([
  [-5, -23.4],
  [5.4, -23],
  [5.4, -21.4],
  [-5, -21.8],
]);

const drops = ["a", "b", "c", "d"] as const;

export const CatUnderLadder = ({ intensity }: SeasonalArtProps) => (
  <Ledge
    className="friday-paper friday-stage"
    front={ComposerWing}
    intensity={intensity}
  >
    <Piece className="set">
      <Piece className="light">
        <Cut>
          <Halo x={0} y={0} r={[80, 30]} strength={0.75} />
        </Cut>
      </Piece>
      <Cut>
        <Cast step={1}>
          <Sheet tone="kerb" d={pavement} />
        </Cast>
      </Cut>
      <Piece className="ladder">
        <Cut>
          <Cast step={1}>
            <Sheet tone="wood-far" d={back} />
          </Cast>
          <Line tone="wood-far" width={0.6} d="M-7.4-9C-3-6.6 3-6.8 7.2-9.4" />
          <Cast step={1}>
            <Sheet tone="wood" d={treads} />
            <Sheet tone="wood" d={front} />
            <Sheet tone="wood" d={board} />
          </Cast>
        </Cut>
      </Piece>
      <Piece className="puddle">
        <Cut>
          <Sheet
            tone="paint"
            edge={0.4}
            d="M-13 .4C-14-1.3-9.6-1.8-7.4-1.5C-5.4-2.7-2-2.1.2-2.4C3-2.9 5.4-1.9 7.6-1.8C10.4-2.1 13.8-1 12.6 .5C9.4 2.2-9.6 2.1-13 .4Z"
          />
        </Cut>
      </Piece>
    </Piece>
    <Piece className="pot">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="enamel"
            d={polygon(
              [
                [-3.7, -3.2],
                [3.7, -3.2],
                [3, 3.2],
                [-3, 3.2],
              ],
              0.6,
            )}
          />
        </Cast>
        <Sheet
          tone="paint"
          edge={0}
          d="M-3.8-3.3H3.8L3.6-2C3.2-1.4 2.5-1.5 2.1-1.7C1.2-2 .4-1.9-.2-1.6C-.8-1.2-.7 1.7-1.5 1.7C-2.3 1.7-2.1-.4-2.6-1.2C-2.9-1.6-3.4-1.7-3.6-1.9Z"
        />
      </Cut>
      <Piece className="handle">
        <Cut>
          <Line tone="iron" width={0.7} d="M-3.6-.2C-4.6 4.4 4.6 4.4 3.6-.2" />
        </Cut>
      </Piece>
    </Piece>
    {drops.map((name) => (
      <Piece key={name} className={`drop-${name}`}>
        <Cut>
          <Sheet tone="paint" edge={0.3} d={disc(0, 0, 1.25)} />
        </Cut>
      </Piece>
    ))}
    <WalkingCat scene="ladder" />
    <Foot />
  </Ledge>
);
