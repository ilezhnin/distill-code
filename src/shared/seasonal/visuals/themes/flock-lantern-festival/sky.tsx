// The lamp of the festival: a tall sky lantern of honey paper. Birds are cut into it, and
// their light flies over the wall around it. Two more are far behind.
import type { ReactNode } from "react";
import { Cast, disc, flame, Lamp, Line, MarginPiece, Sheet } from "../../kit";
import { birdShape } from "./bird";
import { Moving } from "./hover";
import { skyLantern } from "./skyLantern";
import { SkySwarm } from "./swarm";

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

const BigLantern = () => (
  <Moving
    kind="hover"
    seconds={58}
    x={LAMP.x}
    y={LAMP.y}
    box={[-84, -226, 168, 262]}
    grain
  >
    <Sheet tone="mouth" edge={0} lamp={[0, 0, 52]} d={big.mouth} />
    <Line tone="ring" width={0.8} d={big.wires} />
    <Line tone="ring" width={1.6} d={big.ringBack} />
    <Sheet tone="ring" edge={0} d={disc(0, 6.4, 5, 2)} />
    <Sheet
      tone="flame"
      edge={0}
      lamp={[0, 1, 17]}
      d={flame({ x: 0, base: 6, height: 27 })}
    />
    <Sheet
      tone="core"
      edge={0}
      lamp={[0, 1, 10]}
      d={flame({ x: 0, base: 5, height: 14 })}
    />
    <Cast step={3}>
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
    </Cast>
    <Line tone="ring" width={1.8} d={big.ringFront} />
  </Moving>
);

/** One far away: fewer folds, and its light is all one sees of the mouth. */
function FarLantern({ height }: { height: number }) {
  const { facets, skin, mouth, ringFront } = skyLantern(height, {
    pleats: 8,
    deep: 0.06,
    turn: 0.24,
  });
  return (
    <>
      <Sheet tone="core" edge={0} lamp={[0, 0, height * 0.3]} d={mouth} />
      <Cast step={1}>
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
      </Cast>
      <Line tone="ring" width={0.7} d={ringFront} />
    </>
  );
}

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
    {/* Left of the toasts, and below the fade that Home has at its top. */}
    <SkySwarm>
      <g transform="translate(-46 88)">
        <FarLantern height={34} />
      </g>
    </SkySwarm>
  </Sky>
);

export const SkyLanterns = () => (
  <Sky>
    <Moving kind="hover" seconds={49} x={-6} y={168} box={[-23, -62, 46, 74]}>
      <FarLantern height={56} />
    </Moving>
    <BigLantern />
  </Sky>
);
