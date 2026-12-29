// The lamp of the festival: a tall sky lantern of honey paper. Birds are cut into it, and
// their light flies over the wall around it. Two more are far behind.
import type { ReactNode } from "react";
import {
  Cast,
  disc,
  Firelight,
  Flame,
  Lamp,
  Line,
  MarginPiece,
  Paper,
  Pivot,
  Sheet,
} from "../../kit";
import { birdShape } from "./bird";
import { skyLantern } from "./skyLantern";
import { SkySwarm } from "./swarm";
import { Blown } from "./wind";

const HUES = [
  "var(--lantern-honey)",
  "var(--lantern-amber)",
  "var(--lantern-rose)",
  "var(--lantern-violet)",
] as const;

const HEIGHT = 214;
const big = skyLantern(HEIGHT);
/** The flock climbs around the paper, from the lower left to the upper right. */
const cutBirds = [
  { angle: -1.02, level: 0.22, r: 7, turn: 46, spread: 0.9 },
  { angle: -0.62, level: 0.3, r: 9, turn: 50, spread: 0.75 },
  { angle: -0.5, level: 0.45, r: 10.5, turn: 40 },
  { angle: -0.03, level: 0.42, r: 12, turn: 47, spread: 0.85 },
  { angle: 0.22, level: 0.59, r: 14, turn: 38 },
  { angle: 0.76, level: 0.53, r: 11, turn: 42, spread: 0.8 },
  { angle: 0.8, level: 0.73, r: 11.5, turn: 30 },
]
  .map(big.bird)
  .join("");

/** The same birds as light on the wall, in three loose flocks that all bank the same way
 * around the lamp: `[degrees around it, distance, size, spread]`. */
const flock = (
  [
    [31, 1.08, 11, 0.9],
    [52, 0.98, 14, 1],
    [66, 1.2, 10, 0.8],
    [98, 1.06, 13, 0.95],
    [142, 0.96, 11, 1],
    [163, 1.14, 15, 0.9],
    [184, 0.94, 10, 0.85],
    [233, 1.1, 13, 1],
    [252, 0.99, 10, 0.85],
    [287, 1.08, 14, 0.95],
  ] as const
)
  .map(([around, distance, r, spread]) => {
    const angle = (around * Math.PI) / 180;
    return birdShape({
      // An upright oval, as the lantern is one: in a narrow strip none is cut off.
      x: Math.sin(angle) * distance * 92,
      y: -Math.cos(angle) * distance * 122,
      r,
      spread,
      turn: around + 78,
    });
  })
  .join("");

/** The middle of the great lantern's mouth. */
const LAMP = { x: 120, y: 356 };

/** The paper without its shadow, so that it can lie over itself as light. */
const BigPaper = () => (
  <>
    <Sheet tone="skin1" d={big.skin} />
    {big.facets.map(({ tone, d }) => (
      <Sheet
        key={d}
        tone={`skin${tone}`}
        edge={0}
        lamp={[0, -18, HEIGHT * 0.94]}
        d={d}
      />
    ))}
    <Line tone="ridge" width={0.8} d={big.ridges} />
    <Sheet
      tone="beam"
      edge={0}
      lamp={[0, -10, HEIGHT]}
      d={cutBirds + big.ripples}
    />
  </>
);
const bigRing = <Line tone="ring" width={1.8} d={big.ringFront} />;
const BIG = "-84 -226 168 262";

/** Its flame burns between the back of the mouth and the paper, and the lower half of the
 * paper has the most of it. */
const BigLantern = () => (
  <Blown at={[LAMP.x + 240, LAMP.y + 250]} swing={-0.5} sway={0.22}>
    <Pivot x={LAMP.x} y={LAMP.y} className="lantern-near">
      <Paper viewBox={BIG} grain>
        <Sheet tone="mouth" edge={0} lamp={[0, 0, 52]} d={big.mouth} />
        <Line tone="ring" width={0.8} d={big.wires} />
        <Line tone="ring" width={1.6} d={big.ringBack} />
        <Sheet tone="ring" edge={0} d={disc(0, 6.4, 5, 2)} />
      </Paper>
      <Flame x={0} y={6} height={27} heart="core" name="great" />
      <Paper viewBox={BIG} grain>
        <Cast step={3}>
          <BigPaper />
          <Sheet
            tone="unlit"
            edge={0}
            lamp={[0, -10, HEIGHT * 0.9]}
            d={big.skin}
          />
        </Cast>
        {bigRing}
      </Paper>
      <Firelight flame="great">
        <Paper viewBox={BIG} grain>
          <BigPaper />
          {bigRing}
        </Paper>
      </Firelight>
    </Pivot>
  </Blown>
);

/** One far away: fewer folds, and its light is all one sees of the mouth. */
const farLantern = (height: number) => {
  const { facets, skin, mouth, ringFront } = skyLantern(height, {
    pleats: 8,
    deep: 0.06,
    turn: 0.24,
  });
  return {
    skin,
    mouth: <Sheet tone="core" edge={0} lamp={[0, 0, height * 0.3]} d={mouth} />,
    paper: (
      <>
        <Sheet tone="skin1" d={skin} />
        {facets.map(({ tone, d }) => (
          <Sheet
            key={d}
            tone={`skin${tone}`}
            edge={0}
            lamp={[0, -height * 0.05, height * 0.96]}
            d={d}
          />
        ))}
      </>
    ),
    ring: <Line tone="ring" width={0.7} d={ringFront} />,
  };
};
const second = farLantern(56);
const third = farLantern(34);
const SECOND = "-23 -62 46 74";

/** Those that left earlier fly together. The larger one is near enough for its flame to
 * show on the paper. */
const Ahead = () => (
  <Blown at={[200, 640]} swing={-0.34} sway={0.26}>
    {/* Left of the toasts, and below the fade that Home has at its top. */}
    <SkySwarm>
      <g transform="translate(-46 88)">
        {third.mouth}
        <Cast step={1}>{third.paper}</Cast>
        {third.ring}
      </g>
    </SkySwarm>
    <Pivot x={-6} y={168} className="lantern-near">
      <Paper viewBox={SECOND}>
        {second.mouth}
        <Cast step={1}>
          {second.paper}
          <Sheet tone="unlit" edge={0} d={second.skin} />
        </Cast>
        {second.ring}
      </Paper>
      <Firelight flame="second">
        <Paper viewBox={SECOND}>
          {second.paper}
          {second.ring}
        </Paper>
      </Firelight>
    </Pivot>
  </Blown>
);

/** Two pieces in the same place, because the small lanterns rise between them: in front of
 * the light, which would wash them out, and behind the paper. */
const Sky = ({ children }: { children: ReactNode }) => (
  <MarginPiece side="right" anchor="top" width={240} height={470} least={0.62}>
    {children}
  </MarginPiece>
);

export const SkyLight = () => (
  <Sky>
    <Lamp hues={HUES} x={LAMP.x} y={LAMP.y - 34} reach={450} pattern={flock} />
  </Sky>
);

export const SkyLanterns = () => (
  <Sky>
    <Ahead />
    <BigLantern />
  </Sky>
);
