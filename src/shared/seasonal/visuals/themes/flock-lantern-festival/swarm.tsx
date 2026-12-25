// The sky full of lanterns that are too far away to be more than lights. They are drawn and
// not particles: at that distance a whole sheet of them drifts as one.
import type { ReactNode } from "react";
import { Cast, Sheet, seededRandom } from "../../kit";
import { spark } from "./floating";
import { Moving } from "./hover";

interface Stream {
  readonly seed: string;
  readonly count: number;
  /** Largest and smallest radius: the higher they are, the farther. */
  readonly r: readonly [number, number];
  /** Where they come from, how far they have come, and how wide the stream is there. */
  readonly from: readonly [x: number, y: number];
  readonly to: readonly [x: number, y: number];
  readonly wide: readonly [number, number];
}

/** Dense at the start and thinner on the way, in loose clumps. */
function stream({ seed, count, r, from, to, wide }: Stream): string {
  const random = seededRandom(seed);
  let d = "";
  for (let index = 0; index < count; index += 1) {
    const way = ((index + random()) / count) ** 1.7;
    const mix = (a: number, b: number) => a + (b - a) * way;
    // Two throws of the dice: most of them fly in the middle of the stream.
    const aside = random() + random() - 1;
    d += spark(
      mix(from[0], to[0]) + aside * mix(wide[0], wide[1]),
      mix(from[1], to[1]) + (random() - 0.5) * 26,
      mix(r[0], r[1]) * (0.8 + random() * 0.4),
    );
  }
  return d;
}

/** The larger ones show in both schemes, the dust between them only glows in the dark. */
const sheets = (
  way: Pick<Stream, "from" | "to" | "wide">,
  seed: string,
  [lights, dust]: readonly [number, number],
) => ({
  lights: stream({ ...way, seed, count: lights, r: [1.7, 1.15] }),
  dust: stream({ ...way, seed: `${seed}-dust`, count: dust, r: [1, 0.6] }),
});

const river = sheets(
  { from: [286, 104], to: [350, -196], wide: [128, 40] },
  "river-swarm",
  [40, 46],
);
const sky = sheets(
  { from: [30, 222], to: [-20, 6], wide: [44, 56] },
  "sky-swarm",
  [13, 16],
);

/** Out of the river's own light, up and away over the hills. */
export const RiverSwarm = ({ x }: { x: number }) => (
  <Moving kind="swarm" seconds={71} x={x} y={0} box={[150, -216, 262, 344]}>
    <Cast step={1}>
      <Sheet tone="swarm" edge={0} lamp={[286, 110, 330]} d={river.lights} />
    </Cast>
    <Sheet tone="dust" edge={0} lamp={[286, 110, 330]} d={river.dust} />
  </Moving>
);

/** Those that left earlier are already up beside the great lantern. `children` is the
 * one of them that is near enough to be more than a light. */
export const SkySwarm = ({ children }: { children: ReactNode }) => (
  <Moving kind="swarm" seconds={83} x={0} y={0} box={[-84, -10, 200, 240]}>
    <Cast step={1}>
      <Sheet tone="swarm" edge={0} lamp={[110, 300, 330]} d={sky.lights} />
    </Cast>
    <Sheet tone="dust" edge={0} lamp={[110, 300, 330]} d={sky.dust} />
    {children}
  </Moving>
);
