// The two rare scenes. The birds bring light over the water, and once each time somebody
// has to help.
import type { ComponentType, ReactNode } from "react";
import { disc, Line, lantern, polygon, rope, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps, SeasonalScene } from "../../theme";
import { FloatingLantern } from "./floating";
import { Bird, Carrier, Ember, Floater, naming } from "./puppets";
import { ripple, swell } from "./ripples";
import { ComposerWing } from "./trims";
import "./scenes.css";

const of = (scene: string) => (part: string) => `lantern-${scene}-${part}`;

/** The colours come from a box around the ledge: the class of the paper has no box of
 * its own, and the ledge needs one. */
const Stage = ({
  intensity,
  children,
}: SeasonalArtProps & { children: ReactNode }) => (
  <span className="lantern-paper">
    <Ledge front={ComposerWing} intensity={intensity}>
      {children}
    </Ledge>
  </span>
);

/** The water of the stage, in front of the rafts. */
const Tide = () => (
  <Cut>
    <Sheet tone="tide2" edge={0.3} d={swell(54, 238, 3.4, 35)} />
    <Sheet
      tone="ripple"
      edge={0}
      d={
        ripple(100, 30.4, 9, 0.9) +
        ripple(147, 29.6, 12, 1) +
        ripple(190, 30.6, 8, 0.8)
      }
    />
    <Sheet tone="tide3" edge={0.3} d={swell(74, 206, 1.9, 35)} />
  </Cut>
);

const kindling = of("lantern-kindling");
const lit = (name: string) => naming("lantern-kindling", name);
/** From the wick up, as thin as paper gets at the tip. */
const WISP =
  "M-1.5 0C-1.9 -2.6 2.1 -3.6 1.1 -6C.3 -7.8 -1.7 -8.7 -.4 -11C.3 -12.3 2.1 -12.7 3.2 -11.7C2.1 -12 1 -11.7 .5 -10.6C-.2 -8.9 2.8 -8 3.4 -5.8C4.1 -3.2 1.4 -2.4 1.5 0Z";
const GUST = "M0 0C12 -3.6 34 -3.4 52 .8C35 -1.7 13 -1.9 0 0Z";

function Kindling({ intensity }: SeasonalArtProps) {
  return (
    <Stage intensity={intensity}>
      <Part className={kindling("behind")}>
        <Cut>
          <Sheet tone="halo" edge={0} lamp={[0, 0, 21]} d={disc(0, 0, 21)} />
        </Cut>
      </Part>
      <Floater part={lit("a")} size={12.8} />
      <Floater part={lit("b")} size={12.8} />
      <Floater part={lit("c")} size={12.8} />
      <Bird part={lit("bird")} unit={0.8}>
        <Part className={kindling("ember")}>
          <Ember />
        </Part>
      </Bird>
      <Part className={kindling("smoke")}>
        <Cut>
          <Sheet tone="smoke" edge={0} d={WISP} />
        </Cut>
      </Part>
      <Part className={kindling("gift")}>
        <Ember size={1.1} />
      </Part>
      <Part className={kindling("tide")}>
        <Tide />
      </Part>
      <Part className={kindling("wind")}>
        <Cut>
          <Sheet tone="wind" edge={0} d={GUST} />
        </Cut>
      </Part>
    </Stage>
  );
}

const relay = of("lantern-relay");
const crew = (name: string) => naming("lantern-relay", name);
const CORD = rope([-26.4, 2.4], [26.4, 2.4], 6.6);

/** A small round lantern below its string. */
function Hung({ tone, string }: { tone: string; string: number }) {
  const skin = lantern({ y: string + 3.9, width: 6.4, height: 7.8, ribs: 4 });
  return (
    <Cut>
      <Sheet
        tone="halo"
        edge={0}
        lamp={[0, string + 5, 11]}
        d={disc(0, string + 5, 11)}
      />
      <Line tone="cord" width={0.7} d={`M0 0L0 ${string}`} />
      <Sheet tone={tone} lamp={[0, string + 6, 8]} d={skin.lit + skin.shade} />
      <Sheet
        tone="ring"
        edge={0}
        d={
          polygon([
            [-1.7, string - 0.5],
            [1.7, string - 0.5],
            [1.7, string + 0.7],
            [-1.7, string + 0.7],
          ]) +
          polygon([
            [-1.6, string + 7.2],
            [1.6, string + 7.2],
            [1.6, string + 8.3],
            [-1.6, string + 8.3],
          ])
        }
      />
    </Cut>
  );
}

function Relay({ intensity }: SeasonalArtProps) {
  return (
    <Stage intensity={intensity}>
      <Part className={relay("rope-slack")}>
        <Cut>
          <Line tone="cord" width={0.8} d="M0 0C4.6 2.6 5 7 0 10" />
        </Cut>
      </Part>
      <Part className={relay("rope-taut")}>
        <Cut>
          <Line tone="cord" width={0.8} d="M0 0L0 10" />
        </Cut>
      </Part>
      <Part className={relay("ring")}>
        <Cut>
          <Line
            tone="foam"
            width={0.9}
            d="M-9 0C-5 -1.7 5 -1.7 9 0C5 1.5 -5 1.5 -9 0"
          />
        </Cut>
      </Part>
      <Part className={relay("wake")}>
        <Cut>
          <Line tone="foam" width={0.9} d="M0 0L-17 0M-4 -1.7L-26 -1.7" />
        </Cut>
      </Part>
      <Floater part={crew("boat")} size={10} />
      <Bird part={crew("pip")} unit={0.66}>
        <Part className={relay("load")}>
          <Cut>
            <Line tone="cord" width={0.7} d="M0 0L0 4.4" />
            <Sheet
              tone="halo"
              edge={0}
              lamp={[0, 10, 12]}
              d={disc(0, 10, 12)}
            />
            <FloatingLantern x={0} y={14.4} size={10} />
          </Cut>
        </Part>
      </Bird>
      <Part className={relay("team")}>
        <Cut>
          <Line tone="cord" width={0.9} d={CORD.d} />
        </Cut>
        <Part className={relay("light-a")}>
          <Hung tone="glow-honey" string={1} />
        </Part>
        <Part className={relay("light-b")}>
          <Hung tone="glow-rose" string={1.4} />
        </Part>
        <Part className={relay("light-c")}>
          <Hung tone="glow-honey" string={0.6} />
        </Part>
        <Carrier part={crew("ann")} unit={0.8} />
        <Carrier part={crew("bea")} unit={0.8} />
      </Part>
      {["a", "b"].map((name) => (
        <Part key={name} className={relay(`drop-${name}`)}>
          <Cut>
            <Sheet tone="foam" edge={0} d={disc(0, 0, 1.1, 1.4)} />
          </Cut>
        </Part>
      ))}
      <Part className={relay("tide")}>
        <Tide />
      </Part>
    </Stage>
  );
}

const scene = (
  id: string,
  seconds: number,
  Art: ComponentType<SeasonalArtProps>,
): SeasonalScene => ({ id, durationMs: seconds * 1000, Art });

export const scenes: readonly SeasonalScene[] = [
  scene("lantern-kindling", 15, Kindling),
  scene("lantern-relay", 15, Relay),
];
