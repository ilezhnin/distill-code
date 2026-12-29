// The cast of the two scenes: birds of folded paper and lanterns that float. Everybody is
// drawn looking to the right, around the pin that the score moves.
import type { ReactNode } from "react";
import { Cast, disc, Fold, Line, polygon, Sheet } from "../../kit";
import { Cut, Part } from "../../kit/puppet/puppet";
import { FloatingLantern } from "./floating";

/** Names the parts of one actor: `lantern-<scene>-<actor>-<part>`. */
export const naming = (scene: string, actor: string) => (part?: string) =>
  `lantern-${scene}-${actor}${part ? `-${part}` : ""}`;
type Naming = ReturnType<typeof naming>;

const body = {
  lit: polygon([
    [-7.6, -1.6],
    [-1, -4.2],
    [3.6, -3.8],
    [6, -0.8],
    [-1.4, 0.6],
  ]),
  shade: polygon([
    [-7.6, -1.6],
    [-1.4, 0.6],
    [6, -0.8],
    [2.6, 3.6],
    [-2.6, 3.4],
  ]),
};
const tail = polygon([
  [1.4, -1.4],
  [-7.6, -3.6],
  [-5.8, -0.8],
  [-7.8, 1.9],
  [1.4, 1.4],
]);
/** Raised. It is one card on a hinge, turned over for the stroke down. */
const wing = {
  lit: polygon([
    [3.4, 0.6],
    [-4, -11.4],
    [-1.4, 0.8],
  ]),
  shade: polygon([
    [-1.4, 0.8],
    [-4, -11.4],
    [-7.8, -7.4],
    [-5, 1],
  ]),
};
const shut = polygon([
  [3, -1.2],
  [0.2, 2.8],
  [-5.4, 2],
  [-11.4, -2],
  [-3.4, -2.4],
]);
const side = polygon([
  [-2.4, 1.6],
  [-2, -2.8],
  [0.8, -4.8],
  [3.8, -3.4],
  [4, -0.2],
  [1.4, 2.4],
]);
const sideBeak = polygon([
  [3.6, -3],
  [7.8, -1.2],
  [3.6, 0.2],
]);
const front = polygon([
  [-3.4, -0.8],
  [-2.2, -4],
  [0.6, -5],
  [3.4, -4],
  [4.6, -0.8],
  [0.6, 2.6],
]);
const frontBeak = polygon([
  [-0.7, -1],
  [1.9, -1],
  [0.6, 1.6],
]);
const eye = (x: number, y: number) => (
  <circle className="lantern-eye" cx={x} cy={y} r={0.95} />
);

interface BirdProps {
  readonly part: Naming;
  /** Px for one unit: the grown ones have 0.8. */
  readonly unit: number;
  /** What it holds in its beak. */
  readonly children?: ReactNode;
}

/** The lead of a scene: it lands, folds its wings, and looks at the reader. */
export function Bird({ part, unit, children }: BirdProps) {
  return (
    <Part className={part()}>
      <Part className={part("legs")}>
        <Cut unit={unit}>
          <Line
            tone="beak"
            width={0.9}
            d="M-1.4 0L-1.4 3.9L.4 3.9M1.6 0L1.6 3.9L3.4 3.9"
          />
        </Cut>
      </Part>
      <Part className={part("body")}>
        <Part className={part("wing-far")}>
          <Cut unit={unit}>
            <Sheet tone="wing-far" d={wing.lit + wing.shade} />
          </Cut>
        </Part>
        <Part className={part("tail")}>
          <Cut unit={unit}>
            <Sheet tone="wing" d={tail} />
          </Cut>
        </Part>
        <Cut unit={unit}>
          <Fold tone="bird" {...body} />
        </Cut>
        <Part className={part("head")}>
          <Part className={part("side")}>
            <Cut unit={unit}>
              <Sheet tone="beak" d={sideBeak} />
              <Sheet tone="bird" d={side} />
              {eye(1.7, -1.9)}
            </Cut>
          </Part>
          <Part className={part("front")}>
            <Cut unit={unit}>
              <Sheet tone="bird" d={front} />
              <Sheet tone="beak" edge={0} d={frontBeak} />
              {eye(-1, -1.9)}
              {eye(2.2, -1.9)}
            </Cut>
          </Part>
          {children}
        </Part>
        <Part className={part("wing")}>
          <Part className={part("wing-shut")}>
            <Cut unit={unit}>
              <Sheet tone="wing" d={shut} />
            </Cut>
          </Part>
          <Part className={part("wing-open")}>
            <Cut unit={unit}>
              <Fold tone="wing" {...wing} />
            </Cut>
          </Part>
        </Part>
      </Part>
    </Part>
  );
}

/** One of the carriers: it only flies. */
export function Carrier({ part, unit }: BirdProps) {
  return (
    <Part className={part()}>
      <Part className={part("wing-far")}>
        <Cut unit={unit}>
          <Sheet tone="wing-far" d={wing.lit + wing.shade} />
        </Cut>
      </Part>
      <Cut unit={unit}>
        <g transform="translate(-6.4 -1)">
          <Sheet tone="wing" d={tail} />
        </g>
        <Fold tone="bird" {...body} />
      </Cut>
      <Part className={part("head")}>
        <Cut unit={unit}>
          <Sheet tone="beak" d={sideBeak} />
          <Sheet tone="bird" d={side} />
          {eye(1.7, -1.9)}
        </Cut>
      </Part>
      <Part className={part("wing")}>
        <Cut unit={unit}>
          <Fold tone="wing" {...wing} />
        </Cut>
      </Part>
    </Part>
  );
}

/** A lantern on its raft, pinned where the raft lies on the water. Its light comes on
 * as a sheet of its own, with a halo around it. */
export function Floater({
  part,
  size,
  children,
}: {
  part: Naming;
  size: number;
  children?: ReactNode;
}) {
  return (
    <Part className={part()}>
      <Part className={part("glow")}>
        <Cut>
          <Sheet
            tone="halo"
            edge={0}
            lamp={[0, -size * 0.45, size * 1.35]}
            d={disc(0, -size * 0.45, size * 1.35)}
          />
        </Cut>
      </Part>
      <Cut>
        <Cast step={1}>
          <FloatingLantern x={0} y={0} size={size} dark />
        </Cast>
      </Cut>
      <Part className={part("lit")}>
        <Cut>
          <FloatingLantern x={0} y={0} size={size} />
        </Cut>
      </Part>
      {children}
    </Part>
  );
}

/** A flame that is carried: a hot point in a small halo. */
export const Ember = ({ size = 1 }: { size?: number }) => (
  <Cut unit={size}>
    <Sheet tone="halo" edge={0} lamp={[0, 0, 6.4]} d={disc(0, 0, 6.4)} />
    <Sheet
      tone="ember"
      edge={0}
      lamp={[0, 0.6, 3.2]}
      d="M0 -3.6C1.2 -1.8 2.1 -.8 2.1 .6C2.1 1.8 1.2 2.5 0 2.5C-1.2 2.5 -2.1 1.8 -2.1 .6C-2.1 -.8 -1.2 -1.8 0 -3.6Z"
    />
    <Sheet tone="core" edge={0} d={disc(0, 0.9, 1)} />
  </Cut>
);
