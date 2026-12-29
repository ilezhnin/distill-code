// The other scene: firecrackers under a bare bough, and the blossoms their paper turns
// into. The score is plum.mjs.
import {
  bough,
  Cast,
  curve,
  disc,
  Fold,
  Line,
  type Point,
  polygon,
  Sheet,
  star,
} from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { Blossom, CrackerPair, KNOT } from "./pieces";
import { fallen } from "./shapes";
import { ComposerWing } from "./trims";

/** Where the crackers are tied to the bough and to the fuse, as in the score. */
const TIES: readonly Point[] = [
  [203, 9.6],
  [178, 11.4],
  [153, 11],
  [128, 9.4],
  [103, 10.8],
  [78, 12.6],
];
/** How large each blossom opens. The late one is the best. */
const OPEN = [5, 6.4, 4.7, 7.2, 4.6, 8.2];
/** The free end of the fuse. */
const END: Point = [221, 21.5];

/** Where the bough leaves the trunk of the wing. It turns around this point. */
const ROOT: Point = [17.4, 29];
const WOOD: readonly Point[] = [
  ROOT,
  [27, 23.6],
  [40, 18.4],
  [62, 13.8],
  [84, 11.8],
  [100, 10],
  [116, 9.6],
  [130, 8.4],
  [148, 10],
  [166, 10.2],
  [182, 10.4],
  [198, 7.8],
  [214, 5.6],
  [226, 2.6],
];
const wood = [
  { line: WOOD, thick: 4, thin: 1.3 },
  {
    line: [
      [116, 9.4],
      [122, 6],
      [131, 4.4],
    ] as const,
    thick: 1.8,
    thin: 0.8,
  },
  {
    line: [
      [164, 10],
      [170.6, 7],
      [172.6, 4],
    ] as const,
    thick: 1.6,
    thin: 0.8,
  },
  {
    line: [
      [62, 13],
      [69, 7.6],
      [78, 6],
    ] as const,
    thick: 2,
    thin: 0.8,
  },
]
  .map((limb) => bough(limb).d)
  .join("");
const under = bough({
  line: WOOD.map(([x, y], index): Point => [x, y + 1.3 - index * 0.07]),
  thick: 1.8,
  thin: 0.5,
}).d;

/** The fuse from a knot, which is its 0 0, to the one on the right. */
const Fuse = ({ to: [x, y] }: { to: Point }) => (
  <Line
    tone="rib"
    width={1.1}
    d={curve([
      [0, 0],
      [x * 0.5, y * 0.5 + 2.6],
      [x, y],
    ])}
  />
);

const SHREDS = [
  [-7, -4, 20],
  [5, -7, 60],
  [9, -1, 10],
  [-3, 2, 45],
  [2, -11, 80],
  [-10, 1, 70],
] as const;
const Shreds = () => (
  <Cast step={1}>
    {SHREDS.map(([x, y, turn], index) => (
      <g key={x} transform={`translate(${x} ${y}) rotate(${turn})`}>
        <Sheet
          tone={index % 3 ? "skin" : "gold"}
          edge={0}
          d={polygon([
            [-1.3, -0.8],
            [1.3, -0.6],
            [1.1, 0.8],
            [-1.2, 0.6],
          ])}
        />
      </g>
    ))}
  </Cast>
);

export const Crackers = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="lunar-paper" front={ComposerWing} intensity={intensity}>
    <Part className="lunar-plum-match">
      <Cut>
        <Line tone="bark" width={1.2} d="M0.6 1L7 40" />
        <Sheet tone="halo" edge={0} lamp={[0, 0, 7]} d={disc(0, 0, 7)} />
        <Sheet tone="fruit" edge={0} d={disc(0.4, 0.6, 1.3)} />
      </Cut>
    </Part>
    <Part className="lunar-plum-bough">
      <Part className="lunar-plum-smoke">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="smoke"
              d={disc(-2.4, 0, 2.6) + disc(1.2, -1.8, 3.2) + disc(3.4, 1, 2.2)}
            />
          </Cast>
        </Cut>
      </Part>
      {TIES.map(([x, y], index) => {
        const [toX, toY] = index ? TIES[index - 1] : END;
        return (
          <Part key={x} className={`lunar-plum-fuse-${index}`}>
            <Cut>
              <Fuse to={[toX - x, toY - y - (index ? 0 : KNOT)]} />
            </Cut>
          </Part>
        );
      })}
      {TIES.map(([x], index) => (
        <Part key={x} className={`lunar-plum-cracker-${index}`}>
          <Cut>
            <CrackerPair />
          </Cut>
        </Part>
      ))}
      <Cut>
        <Cast step={1}>
          <g transform={`translate(${-ROOT[0]} ${-ROOT[1]})`}>
            <Sheet tone="bark" d={wood} />
            <Sheet tone="bark-under" edge={0} d={under} />
          </g>
        </Cast>
      </Cut>
      {TIES.map(([x], index) => (
        <Part key={x} className={`lunar-plum-blossom-${index}`}>
          <Cut>
            <Blossom
              x={0}
              y={0}
              r={OPEN[index]}
              turn={index * 23 - 8}
              tone={index === 2 || index === 4 ? "bud" : "plum"}
            />
          </Cut>
        </Part>
      ))}
      {TIES.map(([x], index) => (
        <Part key={x} className={`lunar-plum-scrap-${index}`}>
          <Cut>
            <Cast step={1}>
              <Fold
                tone="bud"
                edge={0.3}
                {...fallen(index % 2 ? 60 : -60, 3.4, 0.8)}
              />
            </Cast>
          </Cut>
        </Part>
      ))}
      {[0, 1].map((hand) => (
        <Part key={hand} className={`lunar-plum-shreds-${hand}`}>
          <Cut>
            <Shreds />
          </Cut>
        </Part>
      ))}
      <Part className="lunar-plum-flash">
        <Cut>
          <Sheet tone="halo" edge={0} lamp={[0, 0, 13]} d={disc(0, 0, 13)} />
          <Fold
            tone="fruit"
            edge={0}
            {...star({ r: 10, points: 9, inner: 0.5 })}
          />
          <Fold
            tone="flame"
            edge={0}
            {...star({ r: 6.4, points: 7, inner: 0.52, turn: 14 })}
          />
        </Cut>
      </Part>
      <Part className="lunar-plum-spark">
        <Cut>
          <Sheet tone="halo" edge={0} lamp={[0, 0, 7]} d={disc(0, 0, 7)} />
          <Fold
            tone="flame"
            edge={0}
            {...star({ r: 3.6, points: 6, inner: 0.4, turn: 10 })}
          />
        </Cut>
      </Part>
    </Part>
  </Ledge>
);
