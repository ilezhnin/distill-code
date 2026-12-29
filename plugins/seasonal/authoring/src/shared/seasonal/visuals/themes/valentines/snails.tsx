// Two snails in love. The moves are in
// scripts/seasonal-scenes/scores/valentines/snail-meeting.mjs.
import type { ReactNode } from "react";
import { Cast, curve, disc, Fold, Line, type Point, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { heart } from "./shapes";
import { ComposerWing } from "./trims";

const Piece = ({ name, children }: { name: string; children?: ReactNode }) => (
  <Part className={`valentines-snail-meeting-${name}`}>{children}</Part>
);

/** From the opening of the shell in front over its top, twice around and inwards. Like
 * the whole shell it is drawn around its middle. */
const spiral = curve(
  Array.from({ length: 19 }, (_, step): Point => {
    const share = step / 18;
    const angle = ((34 - 730 * share) * Math.PI) / 180;
    const r = 7.3 * (1 - share) ** 0.86 + 0.5;
    return [0.4 + Math.cos(angle) * r, 0.1 + Math.sin(angle) * r * 0.94];
  }),
);

const Shell = ({ tone, line }: { tone: string; line: string }) => (
  <>
    <Cast step={1}>
      <Sheet tone={tone} d={disc(0, 0, 9, 8.4)} />
    </Cast>
    <Line tone={line} width={1.5} d={spiral} />
  </>
);

/** The eye sits on its stalk and looks ahead. */
const Eye = () => (
  <Cut>
    <Cast step={1}>
      <Sheet tone="ivory" edge={0} d={disc(0, 0, 2)} />
    </Cast>
    <Sheet tone="pupil" edge={0} d={disc(0.6, 0, 1.1)} />
  </Cut>
);

function Snail({
  name,
  tone,
  line,
}: {
  name: string;
  tone: string;
  line: string;
}) {
  const stalk = (side: string) => (
    <Piece name={`${name}-${side}`}>
      <Cut>
        <Cast step={1}>
          <Line tone="stalk" width={1.7} d="M0 1C-.5-2.6-.2-5.6.4-8.4" />
        </Cast>
      </Cut>
      <Piece name={`${name}-${side}-eye`}>
        <Eye />
      </Piece>
    </Piece>
  );
  return (
    <Piece name={name}>
      <Piece name={`${name}-foot`}>
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="snail"
              d="M0 .6C3-1.6 8-3.8 14-4.2 19-4.4 23.4-3.8 25.4-2.2 26.8-1 26.6.6 25 .6Z"
            />
          </Cast>
        </Cut>
      </Piece>
      <Piece name={`${name}-neck`}>
        <Cut>
          <Sheet
            tone="snail"
            edge={0}
            d="M-2.6-2.4C2-2.6 7-2.4 10.4-2.2V2.2C7 2.4 2 2.8-2.6 2.8Z"
          />
        </Cut>
      </Piece>
      <Piece name={`${name}-head`}>
        {stalk("far")}
        <Piece name={`${name}-half`}>
          <Cut>
            <Cast step={1}>
              <Line
                tone="stalk"
                width={1.9}
                d="M1.4 1C-2.6-2.2-6.4-5.6-6.4-9.6-6.4-12.4-4.4-13.8-2.2-13.8 0-13.8 1-12.4.9-10.2"
              />
            </Cast>
            <Cast step={1}>
              <Sheet tone="ivory" edge={0} d={disc(0.5, -9.4, 1.9)} />
            </Cast>
            <Sheet tone="pupil" edge={0} d={disc(1.1, -9.2, 1.05)} />
          </Cut>
        </Piece>
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="snail"
              d="M-4.3.3C-4.5-3.2-2.1-4.7.7-4.6 3.8-4.5 5.4-2.2 5.2.2 5 2.7 3 4.1.4 4.1-2.3 4.1-4.1 2.8-4.3.3Z"
            />
          </Cast>
          <Sheet tone="blush" edge={0} d={disc(0.9, 1, 1.3)} />
          <Line
            tone="cranberry"
            width={0.8}
            d="M2.6 1.5C3.1 2.2 3.9 2.1 4.4 1.4"
          />
        </Cut>
        {stalk("near")}
      </Piece>
      <Piece name={`${name}-shell`}>
        <Cut>
          <g transform="translate(0 -7.6)">
            <Shell tone={tone} line={line} />
          </g>
        </Cut>
      </Piece>
      <Piece name={`${name}-wheel`}>
        <Cut>
          <Shell tone={tone} line={line} />
        </Cut>
      </Piece>
    </Piece>
  );
}

export const SnailMeeting = ({ intensity }: SeasonalArtProps) => (
  <Ledge
    className="valentines-puppets"
    front={ComposerWing}
    intensity={intensity}
  >
    <Snail name="blue" tone="violet" line="ivory" />
    <Snail name="red" tone="cranberry" line="blush" />
    <Piece name="heart">
      <Cut>
        <Cast step={1}>
          <Fold tone="cranberry" {...heart({ size: 8.6 })} />
        </Cast>
      </Cut>
    </Piece>
  </Ledge>
);
