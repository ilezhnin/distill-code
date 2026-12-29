// The rare scenes on the composer's edge. Where the parts are pinned and how they move is
// in scenes.css, compiled from scripts/seasonal-scenes/scores/earth-day.
import { Cast, disc, Fold, hill, Line, polygon, Sheet, star } from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SeasonalArtProps, SeasonalScene } from "../../theme";
import { dots, type KeyCut, type LeafCut, mapleKey, veinedLeaf } from "./cuts";
import { ComposerWing } from "./trims";
import "./scenes.css";

const Tree = ({ className, children }: PartProps) => (
  <Part className={`earth-maple-key-${className}`}>{children}</Part>
);

const Key = (cut: KeyCut) => {
  const { nut, wing } = mapleKey(cut);
  return (
    <Cut>
      <Cast step={1}>
        <Fold tone="key" {...wing} />
        <Fold tone="nut" {...nut} />
      </Cast>
    </Cut>
  );
};

/** A leaf is drawn the way it rests, so that its lit half stays on the light's side. */
const Leaf = ({
  className,
  tone,
  ...leaf
}: LeafCut & { className: string; tone: string }) => (
  <Tree className={className}>
    <Cut>
      <Cast step={1}>
        <Fold tone={tone} {...veinedLeaf(leaf)} />
      </Cast>
    </Cut>
  </Tree>
);

const crumb = polygon(
  [
    [-1.2, -0.4],
    [0.1, -1.1],
    [1.2, -0.1],
    [0.4, 1],
    [-0.9, 0.8],
  ],
  0.4,
);
/** A little moss where the new key comes down. */
const tuft = hill(
  [
    [222, 33],
    [231, 30.6],
    [242, 30.4],
    [255, 33.6],
  ],
  34,
);
const drop = "M0-3C1.2-1.2 2 0 2 1.1A2 2 0 0 1-2 1.1C-2 0-1.2-1.2 0-3Z";

const MapleKeyGrows = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="earth-puppets" front={ComposerWing} intensity={intensity}>
    <Tree className="bank">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="humus"
            d={hill(
              [
                [58, 36],
                [84, 32],
                [128, 30],
                [176, 31.4],
                [212, 31],
                [240, 31.2],
                [270, 37],
              ],
              44,
            )}
          />
          <Sheet
            tone="turf"
            d={
              hill(
                [
                  [80, 33.6],
                  [94, 31],
                  [110, 30.2],
                  [128, 29.4],
                  [146, 30.1],
                  [164, 31.1],
                  [180, 33.6],
                ],
                33.6,
              ) + tuft
            }
          />
        </Cast>
      </Cut>
    </Tree>
    <Tree className="plant">
      <Tree className="stem">
        <Cut>
          <Sheet
            tone="sprout"
            d="M-1 .6C-.7-6 .1-12-.1-19H.9C1.1-12 .5-6 1 .6Z"
          />
        </Cut>
      </Tree>
      <Tree className="trunk">
        <Cut>
          <Sheet
            tone="bark"
            d="M-1.9.8C-1-5-.4-10-.1-15.6H.9C1-10 1.2-5 2 .8Z"
          />
        </Cut>
      </Tree>
      <Tree className="low">
        <Leaf
          className="low-left"
          tone="leaf"
          turn={-76}
          length={9.4}
          width={3.8}
          bend={-1.4}
          veins={0}
        />
        <Leaf
          className="low-right"
          tone="leaf"
          turn={78}
          length={9.4}
          width={3.8}
          bend={1.4}
          veins={0}
        />
      </Tree>
      <Tree className="mid">
        <Leaf
          className="mid-left"
          tone="leaf"
          turn={-74}
          length={11.4}
          width={6.2}
          bend={-1}
          veins={3}
          slit={0.4}
        />
        <Leaf
          className="mid-right"
          tone="leaf"
          turn={68}
          length={10.4}
          width={5.8}
          bend={1}
          veins={3}
          slit={0.4}
        />
      </Tree>
      <Tree className="top">
        <Tree className="limb">
          <Cut>
            <Line tone="bark" width={1} d="M-.2 2.2C2.4 1.6 5-.6 8.8.4" />
          </Cut>
        </Tree>
        <Tree className="fruit">
          <Cut>
            <Line tone="stem" width={0.8} d="M-1-1.4C-.4-.4 0 .6 0 1.8" />
          </Cut>
          <Key y={2} turn={174} length={10.6} veins={2} />
        </Tree>
        <Leaf
          className="top-right"
          tone="sprout"
          turn={50}
          length={12.4}
          width={6.8}
          bend={1.2}
          veins={3}
          slit={0.45}
        />
        <Leaf
          className="top-left"
          tone="sprout"
          turn={-58}
          length={9.8}
          width={5.8}
          bend={-1.2}
          veins={3}
          slit={0.45}
        />
        <Leaf
          className="top-tip"
          tone="sprout"
          turn={-10}
          length={9.4}
          width={5.6}
          bend={0.8}
          veins={3}
          slit={0.4}
        />
      </Tree>
    </Tree>
    <Tree className="husk">
      <Tree className="husk-spin">
        <Key turn={90} length={16} />
      </Tree>
    </Tree>
    <Tree className="fresh">
      <Tree className="fresh-spin">
        <Key turn={90} length={13.5} />
      </Tree>
    </Tree>
    <Tree className="drop">
      <Cut>
        <Cast step={1}>
          <Sheet tone="dew" d={drop} />
        </Cast>
      </Cut>
    </Tree>
    {["a", "b", "c"].map((bit) => (
      <Tree key={bit} className={`splash-${bit}`}>
        <Cut>
          <Sheet tone="dew" edge={0} d={disc(0, 0, 0.9)} />
        </Cut>
      </Tree>
    ))}
    {["a", "b", "c"].map((bit) => (
      <Tree key={bit} className={`crumb-${bit}`}>
        <Cut>
          <Sheet tone="humus" edge={0.3} d={crumb} />
        </Cut>
      </Tree>
    ))}
  </Ledge>
);

const Tide = ({ className, children }: PartProps) => (
  <Part className={`earth-hatchling-${className}`}>{children}</Part>
);

const flipper =
  "M-1.7-.9C-.6-2 1.4-1.4 1.9.3 2.6 2.8 2.3 6-.3 8.7-.9 9.3-1.7 8.9-1.7 8-1.5 5.4-2.7 1.8-1.7-.9Z";
const foot =
  "M-1.4-.9C0-1.8 1.4-1 1.3.4 1.2 2.2.4 4-1.1 4.9-2 5.2-2.4 4.3-1.9 3.3-1.4 2-2.1.1-1.4-.9Z";
/** A crest that leans over the beach, with a long low back. */
const surf =
  "M6 1C4-3 5.6-7.4 9-9.6 6-10.6 2.6-9.8.6-8 .2-11.4 4-15.2 9.6-15.8 17-16.4 23-12.6 30-10 40-6.6 52-8.6 64-7.4 82-5.8 100-7.6 120-6.4 160-4.6 220-6.6 300-6V1Z";
const swash =
  "M0 1C-.6-1.6 1.6-4.6 6-5.8 12-7.4 17-5 24-4.6 34-4 42-6.2 54-5.4 72-4.2 90-5.6 112-4.6 150-3.4 220-5 300-4.4V1Z";
const lost = star({ r: 3.2, turn: 10, inner: 0.46 });

const Limb = ({
  className,
  tone,
  d,
}: {
  className: string;
  tone: string;
  d: string;
}) => (
  <Tide className={className}>
    <Cut>
      <Cast step={1}>
        <Sheet tone={tone} d={d} />
      </Cast>
    </Cut>
  </Tide>
);

const Turtle = () => (
  <Tide className="turtle">
    <Tide className="roll">
      <Tide className="body">
        <Limb className="fore-far" tone="fin" d={flipper} />
        <Limb className="hind-far" tone="fin" d={foot} />
        <Tide className="head">
          <Cut>
            <Cast step={1}>
              <Sheet
                tone="skin"
                d="M-3 1.8C-2.4-.2-.6-.8-.2-2.6.4-4.8 2.4-6 4.6-5.8 7.2-5.6 8.8-3.8 8.6-1.8 8.5-.7 7.8 0 6.6.5 4.2 1.4.8 3-3 1.8Z"
              />
              <Line tone="fin" width={0.6} d="M6 .1C6.9-.1 7.7-.5 8.2-1.1" />
            </Cast>
          </Cut>
          <Tide className="star">
            <Cut>
              <Cast step={1}>
                <Fold tone="cap" {...lost} />
              </Cast>
            </Cut>
          </Tide>
          <Tide className="eye">
            <Cut>
              <circle className="earth-pupil" r="1.35" />
              <circle className="earth-glint" cx="0.4" cy="-0.5" r="0.45" />
            </Cut>
          </Tide>
        </Tide>
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="skin"
              d="M-8.6-2.4C-4-3.4 2-3.4 7-2.8 7.4-1.2 5.8-.2 3.6-.2H-5.6C-7.4-.2-8.8-1-8.6-2.4Z"
            />
            <Sheet
              tone="shell-back"
              d="M-9.9-2.6C-9.7-7.2-6-10.8-1-10.8 4-10.8 7.4-7.5 8.2-3.5 8.4-2.4 7.5-2 6.6-2.1 1.6-2.7-3.4-2.5-8.4-1.6-9.4-1.5-10-1.9-9.9-2.6Z"
            />
            <Sheet
              tone="scute"
              edge={0.3}
              d={
                polygon(
                  [
                    [-3.4, -9.6],
                    [1, -9.7],
                    [2.9, -6.5],
                    [0.5, -4],
                    [-3.9, -3.9],
                    [-5.6, -6.6],
                  ],
                  0.8,
                ) +
                polygon(
                  [
                    [2.4, -9.2],
                    [5, -7.6],
                    [7, -3.9],
                    [4.4, -3.4],
                    [1.9, -3.9],
                    [4, -6.4],
                  ],
                  0.6,
                ) +
                polygon(
                  [
                    [-4.7, -9.2],
                    [-5, -8.9],
                    [-6.7, -6.5],
                    [-5, -3.7],
                    [-7.6, -3],
                    [-8.8, -4],
                    [-7, -7.7],
                  ],
                  0.6,
                )
              }
            />
          </Cast>
        </Cut>
        <Limb className="hind-near" tone="skin" d={foot} />
        <Limb className="fore-near" tone="skin" d={flipper} />
      </Tide>
    </Tide>
  </Tide>
);

const HatchlingMeetsTide = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="earth-puppets" front={ComposerWing} intensity={intensity}>
    <Tide className="tide-back">
      <Cut>
        <Cast step={1}>
          <Sheet tone="foam" edge={1.3} d={surf} />
          <Sheet tone="sea-far" edge={0} d={surf} />
          <Sheet
            tone="foam"
            edge={0}
            d={dots([
              [1.2, -7.8, 1.2],
              [3.6, -9.4, 1.5],
              [6.4, -10, 1.2],
              [-0.5, -6.2, 0.8],
            ])}
          />
        </Cast>
      </Cut>
    </Tide>
    <Tide className="beach">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="sand"
            d={hill(
              [
                [30, 37],
                [50, 31.4],
                [72, 28.4],
                [100, 28],
                [132, 28.3],
                [160, 30],
                [188, 32.6],
                [214, 37],
              ],
              46,
            )}
          />
        </Cast>
      </Cut>
    </Tide>
    {["a", "b", "c", "d"].map((print) => (
      <Tide key={print} className={`print-${print}`}>
        <Cut>
          <Sheet
            tone="track"
            edge={0}
            d="M-2.8 0C-1.6-.7-.2-.5.6.2-.6.9-2 .8-2.8 0ZM.2 2C1.4 1.3 2.8 1.5 3.6 2.2 2.4 2.9 1 2.8.2 2Z"
          />
        </Cut>
      </Tide>
    ))}
    <Turtle />
    <Tide className="mound">
      <Cut>
        <Cast step={1}>
          <Sheet
            tone="sand"
            d={hill(
              [
                [-17, 1.6],
                [-9, -2],
                [0, -4.2],
                [9, -1.8],
                [17, 1.6],
              ],
              3,
            )}
          />
        </Cast>
      </Cut>
    </Tide>
    <Tide className="lost-star">
      <Cut>
        <Cast step={1}>
          <Fold tone="cap" {...lost} />
        </Cast>
      </Cut>
    </Tide>
    <Tide className="tide-front">
      <Cut>
        <Cast step={1}>
          <Sheet tone="foam" edge={1.2} d={swash} />
          <Sheet tone="sea" edge={0} d={swash} />
        </Cast>
      </Cut>
    </Tide>
    {["a", "b", "c", "d"].map((bit) => (
      <Tide key={bit} className={`crumb-${bit}`}>
        <Cut>
          <Sheet tone="sand" edge={0.3} d={crumb} />
        </Cut>
      </Tide>
    ))}
    {["a", "b", "c"].map((bit) => (
      <Tide key={bit} className={`foam-${bit}`}>
        <Cut>
          <Sheet tone="foam" edge={0} d={disc(0, 0, 1)} />
        </Cut>
      </Tide>
    ))}
  </Ledge>
);

export const scenes = [
  { id: "maple-key-grows", durationMs: 15_000, Art: MapleKeyGrows },
  { id: "hatchling-meets-tide", durationMs: 15_000, Art: HatchlingMeetsTide },
] satisfies readonly SeasonalScene[];
