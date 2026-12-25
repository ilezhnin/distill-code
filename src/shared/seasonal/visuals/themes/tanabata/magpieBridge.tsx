// Magpies build a bridge over the river of stars, and two lights meet on it. The moves
// are in scripts/seasonal-scenes/scores/tanabata/magpie-bridge.mjs.
import type { ReactNode } from "react";
import {
  Cast,
  cut,
  disc,
  Fold,
  hill,
  type Point,
  Sheet,
  seededRandom,
  star,
} from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { join } from "./bamboo";
import { shine } from "./stars";
import { ComposerWing } from "./trims";

const Piece = ({ className, children }: PartProps) => (
  <Part className={`tanabata-magpie-bridge-${className}`}>{children}</Part>
);

/** The far end first: tail, body, head, and the wing on its hinge over all of it. */
function Magpie({ name, eye }: { name: string; eye?: ReactNode }) {
  return (
    <Piece className={name}>
      <Piece className={`${name}-tail`}>
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="magpie-tail"
              d="M1.4-1.9C-3-1.6-8.4-1-13.6.2L-12.8 1.2-14 2.3C-8.6 2.3-3 2.1 1.2 1.7Z"
            />
          </Cast>
        </Cut>
      </Piece>
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="magpie-white"
            d="M-6.6.6C-5.8-2.4-2.6-3.8.6-3.9 4-4 6.9-2.4 6.8.2 6.6 3 3.6 4.5.4 4.4-2.8 4.3-5.6 3-6.6.6Z"
          />
          <Sheet
            tone="magpie"
            d="M-6.8.8C-6-2.8-2.6-4.2.8-4.3 3.6-4.4 6-3.4 6.8-1.6 7.3-.2 7 1.4 5.8 2.6 5.4.6 3.6-1.2 1-1.1-1.8-1-3.4 1.3-6.8.8Z"
          />
        </Cast>
      </Cut>
      <Piece className={`${name}-head`}>
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="magpie-beak"
              edge={0}
              d="M3.6-3C5.4-3 7.2-2.2 8.3-.9 6.6-.5 5-.5 3.4-.7Z"
            />
            <Sheet
              tone="magpie"
              d="M-1.6 0C-2-3.2.2-5.3 2.4-5.2 4.6-5.1 5.8-3.4 5.6-1.4 5.4.8 3.4 1.9 1.4 1.8-.4 1.8-1.4 1.2-1.6 0Z"
            />
            {!eye && <Sheet tone="prick" edge={0} d={disc(2.9, -2.4, 0.72)} />}
          </Cast>
        </Cut>
        {eye}
      </Piece>
      <Piece className={`${name}-wing`}>
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="magpie-wing"
              d="M3.4.7C4.2-3-.2-9.4-7.8-13.2-8-12-7.8-11.2-8-10.2-9.2-9.8-9.4-8.8-9.4-7.8-10-6.4-9.6-5.6-9.2-4.6-7.4-1.4-2.8 1.2 3.4.7Z"
            />
            <Sheet
              tone="magpie-white"
              edge={0}
              d="M1.2-3C-.8-6.2-3.6-8.8-7-10.9L-8.2-8.2C-6-6.6-3.4-4.6-1.4-1.9Z"
            />
          </Cast>
        </Cut>
      </Piece>
    </Piece>
  );
}

/** Water from bank to bank, as a stage has it: hollows between pointed crests. */
function wave(from: number, to: number, top: number, crests: number) {
  const step = (to - from) / crests;
  let d = `M${from - 15} 46V37Q${from - 7} ${top + 6} ${from} ${top + 0.8}`;
  for (let crest = 1; crest <= crests; crest += 1) {
    const x = from + crest * step;
    const y = top + (crest === crests ? 0.8 : crest % 2 ? 0 : 0.7);
    d += `C${x - step * 0.78} ${top + 4.6} ${x - step * 0.3} ${top + 4.4} ${x} ${y}`;
  }
  return `${d}Q${to + 7} ${top + 6} ${to + 15} 37V46Z`;
}
const random = seededRandom("bridge");
const drops = Array.from({ length: 15 }, (_, index) =>
  disc(
    88 + index * 8 + random() * 5,
    30.8 + random() * 2.4,
    0.35 + random() * 0.4,
  ),
).join("");
const mound = (crest: readonly Point[]) => hill(crest, 48);

function Light({ name, tone }: { name: string; tone: string }) {
  const { behind, front } = shine(0, 0, 5.4, 0);
  return (
    <Piece className={name}>
      <span className="tanabata-halo" data-light={name} />
      <Cut>
        <Cast step={1}>
          <Fold tone={tone} edge={0.3} {...behind} />
          <Fold tone={tone} edge={0.35} {...front} />
        </Cast>
      </Cut>
    </Piece>
  );
}
const spark = star({ r: 2, points: 4, inner: 0.34 });

export function MagpieBridge({ intensity }: SeasonalArtProps) {
  return (
    <Ledge
      className="tanabata-paper"
      front={ComposerWing}
      intensity={intensity}
    >
      <Piece className="wave-far">
        <Cut>
          <Cast step={1}>
            <Sheet tone="bank" d={wave(88, 200, 24.4, 7)} />
          </Cast>
        </Cut>
      </Piece>
      <Piece className="glow">
        <span className="tanabata-halo" data-light="both" />
      </Piece>
      <Light name="gold" tone="weaver" />
      <Light name="ice" tone="herder" />
      {["a", "e", "b", "d"].map((name) => (
        <Magpie key={name} name={name} />
      ))}
      <Magpie
        name="c"
        eye={
          <Piece className="c-eye">
            <Cut>
              <Sheet tone="prick" edge={0} d={disc(0, 0, 0.85)} />
            </Cut>
          </Piece>
        }
      />
      <Piece className="wave-near">
        <Cut>
          <Cast step={1}>
            <Sheet tone="wave" d={cut(wave(82, 206, 27, 7), drops)} />
            <Sheet tone="prick" edge={0} d={drops} />
          </Cast>
        </Cut>
      </Piece>
      <Piece className="bank-left">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="moss-far"
              d={mound([
                [36, 35],
                [54, 29.4],
                [70, 27],
                [83, 28.8],
                [97, 36],
              ])}
            />
          </Cast>
        </Cut>
      </Piece>
      <Piece className="bank-right">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="moss-far"
              d={mound([
                [191, 36],
                [205, 28.8],
                [218, 27],
                [238, 28.6],
                [264, 31.6],
                [296, 35],
              ])}
            />
          </Cast>
        </Cut>
      </Piece>
      {["a", "b", "c"].map((name) => (
        <Piece key={name} className={`spark-${name}`}>
          <Cut>
            <Fold tone="spark" edge={0} {...join(spark)} />
          </Cut>
        </Piece>
      ))}
    </Ledge>
  );
}
