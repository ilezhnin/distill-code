// The swallow of both scenes, looking to the right. It stands on 0 0, and every part
// lies around its pin. scripts/seasonal-scenes/scores/sakura has the pins and the moves.
import type { ReactNode } from "react";
import { disc, Fold, halves, Line, Sheet } from "../../kit";
import { Cut, Part } from "../../kit/puppet/puppet";

/** The far one lies in the shade of the body. */
const OpenWing = ({ tone }: { tone: string }) => (
  <Cut>
    <Sheet
      tone={tone}
      d="M3.6-1C5.2 3.4 3 8.6-6.4 14.6C-5.8 12-6.4 10.4-7.4 9C-9.4 6.4-8.6 2.4-5.4-.4C-3-2.2 2.2-2.6 3.6-1Z"
    />
  </Cut>
);

/** `look` is how far the pupil is from the middle, to the right. */
const Eye = ({ x = 0, look }: { x?: number; look: number }) => (
  <Cut>
    <Sheet tone="glint" edge={0} d={disc(x, 0, 1.55)} />
    <Sheet tone="pupil" edge={0} d={disc(x + look, 0.1, 0.95)} />
  </Cut>
);

/** `scene` is the name of the score, `worn` what lies on its head or its beak. */
export function Swallow({ scene, worn }: { scene: string; worn?: ReactNode }) {
  const name = (part: string) => `sakura-${scene}-${part}`;
  return (
    <Part className={name("bird")}>
      <Part className={name("legs")}>
        <Cut>
          <Line
            tone="swallow-beak"
            width={0.85}
            d="M-1.7-.6L-1.9 2.9L-.4 3.2M1.3-.6L1.2 2.9L2.8 3.2"
          />
        </Cut>
      </Part>
      <Part className={name("body")}>
        <Part className={name("far-wing")}>
          <OpenWing tone="swallow-far" />
        </Part>
        <Part className={name("tail")}>
          <Part className={name("fork-far")}>
            <Cut>
              <Sheet
                tone="swallow-far"
                edge={0.3}
                d="M1.4-1.4C-3.6-2-8.4-1.6-13.6.2C-8.4.2-4 .8.8 1.4Z"
              />
            </Cut>
          </Part>
          <Part className={name("fork-near")}>
            <Cut>
              <Sheet
                tone="swallow-wing"
                edge={0.3}
                d="M1.4-1.2C-3-.6-8 1-13.4 4.2C-8.4 3-3.8 2.4.8 1.6Z"
              />
            </Cut>
          </Part>
        </Part>
        <Cut>
          <Sheet
            tone="swallow-belly"
            d="M-8.2 2C-6.6-3.4-2.4-6.4 2.4-6.2C6.2-6 8-3 7.6.4C7.2 3.8 3.8 6 0 6C-3.8 6-6.8 4.8-8.2 2Z"
          />
          <Sheet
            tone="swallow"
            d="M-9.2 2.6C-8-3.2-3.4-7.2 2.6-6.8C4-6.6 5-6.2 5.8-5.4C2.8-4.4.4-2-2.2.4C-4.4 2.2-6.8 3-9.2 2.6Z"
          />
        </Cut>
        <Part className={name("head")}>
          <Part className={name("side")}>
            <Cut>
              <Sheet
                tone="swallow-beak"
                edge={0.3}
                d="M5.6-4.4L9.4-2.9L5.4-1.6Z"
              />
              <Sheet
                tone="swallow"
                d="M-4-2.6C-4.4-6.2-1.8-8.8 1.4-8.8C4.8-8.8 6.8-6.4 6.6-3.4C6.4-.4 4.2 2.4 1 2.4C-2 2.4-3.8.4-4-2.6Z"
              />
              <Sheet
                tone="swallow-rust"
                edge={0}
                d="M-1.8 1.4C-1.2-.6.2-2 2.2-2.2C3.8-2.4 5.4-2 6.4-1.4C5.6 1 3.6 2.6 1 2.5C-.2 2.5-1.2 2-1.8 1.4Z"
              />
              <Sheet
                tone="swallow-rust"
                edge={0}
                d="M4.8-7.4C5.9-6.5 6.6-5.2 6.6-3.8L4.9-5Z"
              />
            </Cut>
            <Part className={name("eye")}>
              <Eye look={0.45} />
            </Part>
          </Part>
          <Part className={name("front")}>
            <Cut>
              <Sheet tone="swallow" d={disc(0.8, -3.2, 5.3, 5.6)} />
              <Sheet
                tone="swallow-rust"
                edge={0}
                d="M-3.4-1.2C-2.2-2.6-1-2.8.8-2.4C2.6-2.8 3.8-2.6 5-1.2C4.8 1 3 2.5.8 2.5C-1.4 2.5-3.2 1-3.4-1.2Z"
              />
              <Fold
                tone="swallow-beak"
                edge={0.3}
                {...halves(0, "M-.8-3.2L.8-3.6V-.6Z", "M.8-3.6L2.4-3.2L.8-.6Z")}
              />
            </Cut>
            <Part className={name("eyes")}>
              <Eye x={-2.5} look={0.3} />
              <Eye x={2.5} look={-0.3} />
            </Part>
          </Part>
          {worn}
        </Part>
        <Part className={name("wing")}>
          <Part className={name("wing-shut")}>
            <Cut>
              <Sheet
                tone="swallow-wing"
                d="M3-1.6C4.2 1 2.2 3.2-2 4.2C-6 5.2-10 5.8-13.8 5.2C-9.8-.4-4.6-4.2-.6-3.8C1.2-3.6 2.4-2.8 3-1.6Z"
              />
            </Cut>
          </Part>
          <Part className={name("wing-open")}>
            <OpenWing tone="swallow-wing" />
          </Part>
        </Part>
      </Part>
    </Part>
  );
}
