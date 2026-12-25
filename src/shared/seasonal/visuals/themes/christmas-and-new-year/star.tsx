// The lamp of the picture: a pierced paper star on its thread, the lace that its
// holes throw on the wall, and a small mobile around it.
import type { ReactNode } from "react";
import {
  at,
  Cast,
  disc,
  Fold,
  flake,
  Hanging,
  Lamp,
  Line,
  leaf,
  MarginPiece,
  Paper,
  type Point,
  polygon,
  Sheet,
  star,
} from "../../kit";
import { Bloom, Lit } from "./light";
import { paperStar } from "./paperStar";
import { crystal } from "./shapes";

const REACH = 70.2;
const { spikes, top } = paperStar(REACH);

function LitStar() {
  return (
    <Paper
      className="christmas-lamp"
      viewBox={`${-REACH - 14} -4 ${REACH * 2 + 34} ${REACH * 2 + 30}`}
    >
      <g transform={`translate(0 ${-top})`}>
        <Cast step={3}>
          {spikes.map(({ facets, pinholes, folds }) => (
            <g key={folds}>
              {facets.map(({ tone, ...facet }) => (
                <Lit key={facet.d} tone={`ray${tone}`} {...facet} />
              ))}
              <Line tone="ray-fold" width={0.45} d={folds} />
              <Sheet tone="pinhole" edge={0} d={pinholes} />
            </g>
          ))}
        </Cast>
        <Bloom
          color="var(--christmas-heart)"
          strength={1}
          r={REACH * 0.62}
          at={[[0, 0]]}
        />
      </g>
      <Sheet
        tone="gold"
        d={polygon([
          [-1.3, -1],
          [1.3, -1],
          [2.2, 4.5],
          [-2.2, 4.5],
        ])}
      />
    </Paper>
  );
}

/** `count` cuttings on a circle, the first one `shift` of a step aside. */
const around = (
  count: number,
  r: number,
  shift: number,
  shape: (x: number, y: number, turn: number) => string,
) =>
  Array.from({ length: count }, (_, index) => {
    const turn = ((index + shift) * 360) / count;
    const angle = (turn * Math.PI) / 180;
    return shape(Math.sin(angle) * r, -Math.cos(angle) * r, turn);
  }).join("");

const whole = ({ lit, shade }: { lit: string; shade: string }) => lit + shade;
const lozenge = (length: number, width: number) => {
  return (x: number, y: number, turn: number) => {
    const angle = (turn * Math.PI) / 180;
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
    const p = (along: number, across: number): Point => [
      x + sin * along + cos * across,
      y - cos * along + sin * across,
    ];
    return polygon([
      p(length / 2, 0),
      p(-length * 0.08, width / 2),
      p(-length / 2, 0),
      p(-length * 0.08, -width / 2),
    ]);
  };
};
const bloom = (r: number) => (x: number, y: number, turn: number) =>
  Array.from({ length: 6 }, (_, petal) => {
    const own = turn + petal * 60;
    const angle = (own * Math.PI) / 180;
    return whole(
      leaf({
        x: x + Math.sin(angle) * r * 0.22,
        y: y - Math.cos(angle) * r * 0.22,
        turn: own,
        length: r * 0.78,
        width: r * 0.34,
        belly: 0.5,
      }),
    );
  }).join("");
const spot = (r: number) => (x: number, y: number) => disc(x, y, r);

/** What the pinholes throw on the wall, wider and softer the further it falls. */
const LACE = [
  around(16, 88, 0.5, spot(1.5)),
  around(16, 103, 0, lozenge(16, 6.3)),
  around(16, 121, 0.5, spot(2)),
  around(12, 142, 0, bloom(11)),
  around(12, 146, 0.5, spot(2.4)),
  around(16, 175, 0.5, lozenge(27, 10)),
  around(16, 180, 0, spot(2.9)),
  around(12, 207, 0.5, bloom(15)),
].join("");

/** A fine flake with a smaller one and a gold star on its middle. */
const LargeFlake = ({ r }: { r: number }) => (
  <Paper viewBox={`${-r - 8} -4 ${r * 2 + 26} ${r * 2 + 28}`}>
    <Cast step={3} glow={[1, 0]}>
      <Fold tone="hung" {...crystal({ y: r - 1, r })} />
    </Cast>
    <Cast step={1}>
      <Fold
        tone="hung"
        {...flake({ y: r - 1, r: r * 0.42, turn: 30, cut: "spear" })}
      />
      <Fold tone="gold" {...star({ y: r - 1, r: 2.7, points: 6 })} />
    </Cast>
  </Paper>
);

const SmallFlake = ({ r }: { r: number }) => (
  <Paper viewBox={`${-r - 6} -4 ${r * 2 + 18} ${r * 2 + 20}`}>
    <Cast step={3} glow={[1, 0]}>
      <Fold tone="hung" {...flake({ y: r - 1, r, cut: "leaf" })} />
    </Cast>
  </Paper>
);

const STRIPS = 4;

/** A Danish heart: two round-ended sheets, cut into strips and woven through each
 * other. */
function WovenHeart({ size }: { size: number }) {
  const middle = size * 0.85 + 3.6;
  const q = Math.SQRT1_2;
  const place = (u: number, v: number): Point => [
    (u - v) * q * size,
    (u + v) * q * size + middle,
  ];
  const lobe = (side: number) =>
    disc(side * size * 0.3536, middle - size * 0.3536, size / 2);
  const square = (i: number, j: number) => {
    const [u, v] = [i / STRIPS - 0.5, j / STRIPS - 0.5];
    const step = 1 / STRIPS;
    return polygon([
      place(u, v),
      place(u + step, v),
      place(u + step, v + step),
      place(u, v + step),
    ]);
  };
  const weave = (odd: number) =>
    Array.from({ length: STRIPS ** 2 }, (_, index) => {
      const [i, j] = [index % STRIPS, Math.floor(index / STRIPS)];
      return (i + j) % 2 === odd ? square(i, j) : "";
    }).join("");
  /** The cuts between the strips, both ways. */
  const cuts = Array.from({ length: STRIPS + 1 }, (_, index) => {
    const share = index / STRIPS - 0.5;
    const line = (a: Point, b: Point) => `M${at(...a)}L${at(...b)}`;
    return (
      line(place(share, -0.5), place(share, 0.5)) +
      line(place(-0.5, share), place(0.5, share))
    );
  }).join("");
  const notch = middle - size * 0.35;
  return (
    <Paper viewBox={`${-size - 6} -4 ${size * 2 + 20} ${size * 2 + 20}`}>
      <Cast step={3} glow={[-1, 0]}>
        <Sheet
          tone="berry"
          d={polygon([
            [-1.45, notch + 3],
            [-1.45, 0],
            [1.45, 0],
            [1.45, notch + 3],
          ])}
        />
        <Sheet tone="berry" d={lobe(-1)} />
        <Sheet tone="hung" d={lobe(1)} />
        <Sheet tone="hung" edge={0} d={weave(0)} />
        <Sheet tone="berry" edge={0} d={weave(1)} />
        <Line tone="cut" width={0.5} d={cuts} />
      </Cast>
    </Paper>
  );
}

function SmallStar({ r }: { r: number }) {
  return (
    <Paper viewBox={`${-r - 4} -4 ${r * 2 + 12} ${r * 2 + 14}`}>
      <Cast step={2}>
        <Fold tone="gold" {...star({ y: r - 0.5, r })} />
      </Cast>
    </Paper>
  );
}

const HUES = [
  "var(--christmas-core)",
  "var(--christmas-copper)",
  "var(--christmas-wine)",
  "var(--christmas-violet)",
] as const;

/** The middle of the star, and how far its light and that of the watch reach. */
export const LAMP = { x: 166, y: 156, reach: 390 } as const;

/** Where a lamp and all that hangs with it have their place: the upper left corner. */
export const LampCorner = ({
  drop,
  children,
}: {
  drop: number;
  children: ReactNode;
}) => (
  <MarginPiece
    side="left"
    anchor="top-corner"
    width={330}
    height={280 + drop}
    least={0.29}
  >
    {children}
  </MarginPiece>
);

export interface LampProps {
  readonly strength: number;
  /** How much lower all of it hangs. On Home it comes out of the haze under the top
   * bar, and what hangs in the haze looks pale. */
  readonly drop: number;
  /** What falls through the light. Behind it a flake is a smudge, and before the lamp
   * a grey patch. */
  readonly children: ReactNode;
}

export function StarLamp({
  strength,
  drop,
  lace,
  children,
}: LampProps & {
  /** Whether the light is bright enough to throw its holes on the wall. */
  readonly lace?: boolean;
}) {
  return (
    <>
      <LampCorner drop={drop}>
        <Lamp
          hues={HUES}
          x={LAMP.x}
          y={LAMP.y + drop}
          reach={LAMP.reach}
          strength={strength}
          pattern={lace ? LACE : undefined}
          edge
        />
      </LampCorner>
      {children}
      <LampCorner drop={drop}>
        <Hanging x={46} thread={62 + drop} swing={2.2}>
          <LargeFlake r={26.1} />
          <Hanging x={0} y={50.4} thread={10} swing={4}>
            <SmallFlake r={7.65} />
          </Hanging>
        </Hanging>
        <Hanging x={LAMP.x} thread={LAMP.y + top + drop} swing={1.3}>
          <LitStar />
        </Hanging>
        <Hanging x={286} thread={44 + drop} swing={2.6}>
          <WovenHeart size={23.4} />
          <Hanging x={0} y={38.7} thread={9} swing={5}>
            <SmallStar r={4.95} />
          </Hanging>
        </Hanging>
      </LampCorner>
    </>
  );
}
