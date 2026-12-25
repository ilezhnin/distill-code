// A letter that delivers itself. The moves are in
// scripts/seasonal-scenes/scores/valentines/love-letter.mjs.
import type { ReactNode } from "react";
import { Cast, disc, Fold, Line, polygon, Sheet } from "../../kit";
import { Cut, Ledge, Part } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { card, faces, heart, stitches } from "./shapes";
import { ComposerWing } from "./trims";

const Piece = ({ name, children }: { name: string; children?: ReactNode }) => (
  <Part className={`valentines-love-letter-${name}`}>{children}</Part>
);

const [BASE, BODY, EAVES] = (
  [
    [
      [8.6, 4.4],
      [0, 2.8],
    ],
    [
      [7.4, 3.8],
      [2.4, 20],
    ],
    [
      [9.4, 4.8],
      [19.6, 21.8],
    ],
  ] as const
).map(([wide, high]) => faces({ x: 0, base: 0, back: 1 }, wide, high));
const [LEFT, FRONT, RIGHT] = ["box-left", "box-front", "box-right"];
const Faces = ({ of }: { of: readonly string[] }) => (
  <>
    <Sheet tone={LEFT} d={of[0]} />
    <Sheet tone={FRONT} d={of[1]} />
    <Sheet tone={RIGHT} d={of[2]} />
  </>
);
const PEAK = [0, -26.4] as const;

const PillarBox = () => (
  <Cut>
    <Cast step={1}>
      <Faces of={BASE} />
      <Faces of={BODY} />
    </Cast>
    <Cast step={1}>
      <Sheet
        tone={FRONT}
        d={card({ y: -7, width: 5.8, height: 7.6, round: 0.9 })}
      />
      <Sheet
        tone="ivory"
        edge={0}
        d={card({ y: -8.6, width: 3.8, height: 2.4, round: 0.5 })}
      />
    </Cast>
    <Sheet
      tone="hollow"
      edge={0}
      d={card({ y: -15.7, width: 9.6, height: 3.4, round: 0.5 })}
    />
    <Cast step={1}>
      <Faces of={EAVES} />
      <Sheet tone={LEFT} d={polygon([[-9.4, -22.8], PEAK, [-4.8, -21.8]])} />
      <Sheet tone={FRONT} d={polygon([[-4.8, -21.8], PEAK, [4.8, -21.8]])} />
      <Sheet tone={RIGHT} d={polygon([[4.8, -21.8], PEAK, [9.4, -22.8]])} />
    </Cast>
  </Cut>
);

const lines = (rows: readonly (readonly [y: number, end: number])[]) => (
  <Line
    tone="air"
    width={0.8}
    d={rows.map(([y, end]) => `M-4.6 ${y}H${end}`).join("")}
  />
);

const LetterSheet = () => (
  <Cut>
    <Cast step={1}>
      <Sheet
        tone="sheet"
        d={card({ y: -7, width: 14, height: 14, round: 0.5 })}
      />
    </Cast>
    {lines([
      [-10.9, 4.4],
      [-8.3, 2.8],
      [-5.7, 4.4],
      [-3.1, -0.6],
    ])}
    <Fold tone="cranberry" edge={0} {...heart({ x: 3, y: -3, size: 4.2 })} />
  </Cut>
);
/** Both upper corners are folded in. */
const House = () => (
  <Cut>
    <Cast step={1}>
      <Sheet
        tone="sheet"
        d={polygon([
          [-7, 0],
          [-7, -7.4],
          [0, -15],
          [7, -7.4],
          [7, 0],
        ])}
      />
      <Fold
        tone="sheet-back"
        lit={polygon([
          [-7, -7.4],
          [0, -15],
          [-0.3, -7.4],
        ])}
        shade={polygon([
          [0.3, -7.4],
          [0, -15],
          [7, -7.4],
        ])}
      />
    </Cast>
    {lines([
      [-4.8, 4.4],
      [-2.2, 1.6],
    ])}
  </Cut>
);
const Dart = () => (
  <Cut>
    <Cast step={1}>
      <Fold
        tone="sheet"
        lit={polygon([
          [-5, 0],
          [0, -16.4],
          [0, 0],
        ])}
        shade={polygon([
          [0, 0],
          [0, -16.4],
          [5, 0],
        ])}
      />
      <Fold
        tone="sheet-back"
        edge={0}
        lit={polygon([
          [-2.4, 0],
          [0, -16.4],
          [0, 0],
        ])}
        shade={polygon([
          [0, 0],
          [0, -16.4],
          [2.4, 0],
        ])}
      />
    </Cast>
  </Cut>
);
/** From the side, its nose to the right: the far wing, the keel and the near wing. */
const Plane = () => (
  <Cut>
    <Cast step={1}>
      <Sheet
        tone="sheet"
        d={polygon([
          [9.8, 0.4],
          [-9, -5.6],
          [-6.2, -0.8],
        ])}
      />
      <Sheet
        tone="air"
        edge={0}
        d={polygon([
          [-4.6, -4.2],
          [-6.8, -4.9],
          [-4.7, -0.7],
          [-3, -0.6],
        ])}
      />
      <Sheet
        tone="sheet-back"
        d={polygon([
          [9.8, 0.4],
          [-6.2, -0.8],
          [-5.2, 3.8],
        ])}
      />
      <Sheet
        tone="sheet"
        d={polygon([
          [9.8, 0.4],
          [-6.2, -0.8],
          [-10, 2.2],
        ])}
      />
      <Sheet
        tone="cranberry"
        edge={0}
        d={polygon([
          [-3, -0.6],
          [-4.7, -0.7],
          [-7.4, 1.8],
          [-5.1, 1.6],
        ])}
      />
    </Cast>
  </Cut>
);

/** As large as the way that the score flies. */
const SEAM = stitches(24, 14);
const names = [..."abcdefghijklmn"];

export const LoveLetter = ({ intensity }: SeasonalArtProps) => (
  <Ledge
    className="valentines-puppets"
    front={ComposerWing}
    intensity={intensity}
  >
    <Piece name="box">
      <PillarBox />
    </Piece>
    <Piece name="envelope">
      <Piece name="flap-open">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="lining"
              d={polygon([
                [-11, 0.4],
                [0, -9.4, 1.6],
                [11, 0.4],
              ])}
            />
          </Cast>
        </Cut>
      </Piece>
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="lining"
            d={card({ y: -7.5, width: 22, height: 15, round: 0.6 })}
          />
        </Cast>
      </Cut>
    </Piece>
    <Piece name="paper">
      <Piece name="letter">
        <LetterSheet />
      </Piece>
      <Piece name="house">
        <House />
      </Piece>
      <Piece name="dart">
        <Dart />
      </Piece>
    </Piece>
    <Piece name="cover">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="pocket"
            d={polygon([
              [-11, -15],
              [0, -5.4],
              [11, -15],
              [11, 0, 0.6],
              [-11, 0, 0.6],
            ])}
          />
        </Cast>
        <Cast step={1}>
          <Sheet
            tone="pocket"
            d={polygon([
              [-11, 0, 0.6],
              [0, -8.6, 1.4],
              [11, 0, 0.6],
            ])}
          />
        </Cast>
      </Cut>
      <Piece name="flap-shut">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="pocket"
              d={polygon([
                [-11, 0],
                [11, 0],
                [0, 9.6, 1.6],
              ])}
            />
          </Cast>
          <Cast step={1}>
            <Fold tone="cranberry" {...heart({ y: 7.6, size: 7 })} />
          </Cast>
        </Cut>
      </Piece>
    </Piece>
    <Piece name="thread">
      {names.map((name, index) => (
        <Piece key={name} name={`stitch-${name}`}>
          <Cut>
            <Cast step={1}>
              <Line tone="thread" width={1.4} d={SEAM[index]} />
            </Cast>
          </Cut>
        </Piece>
      ))}
      <Piece name="heart">
        <Cut>
          <Cast step={1}>
            <Fold tone="cranberry" {...heart({ y: -0.6, size: 13 })} />
          </Cast>
        </Cut>
      </Piece>
    </Piece>
    <Piece name="plane">
      <Plane />
    </Piece>
    <Piece name="lid">
      <Piece name="knob">
        <Cut>
          <Cast step={1}>
            <Sheet tone="honey" d={disc(0, 0, 1.6)} />
          </Cast>
        </Cut>
      </Piece>
      <Piece name="flap">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone={LEFT}
              d={polygon([
                [-4.6, 0],
                [4.6, 0],
                [5.4, 3.6],
                [-5.4, 3.6],
              ])}
            />
          </Cast>
        </Cut>
      </Piece>
    </Piece>
  </Ledge>
);
