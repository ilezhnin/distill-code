// The small paper on the app's edges: a tiled ridge on the sidebar, cloud scrolls and
// firecrackers on the chat, a plum in the wing of the composer. The lamp of the
// picture is here too, for windows that have no room for the bough.
import {
  at,
  bough,
  Cast,
  curve,
  disc,
  Emblem,
  frame,
  Hang,
  Hanging,
  Line,
  Mat,
  Paper,
  type Point,
  polygon,
  Rim,
  Sheet,
  Stand,
  strip,
  ToastTint,
  trace,
} from "../../kit";
import {
  Blossoms,
  Buds,
  Cloud,
  CrackerPair,
  LanternArt,
  TasselArt,
  tie,
} from "./pieces";
import { coin } from "./shapes";

const PAPER = "lunar-paper";

/** The ridge of a roof on the sidebar's edge, as if the panel were the house. */
const RIDGE: readonly Point[] = [
  [13, -11.6],
  [9.6, -14.4],
  [5.6, -12.6],
  [5.4, -8.2],
  [10, -5],
  [22, -4],
  [60, -4.6],
  [104, -5.2],
  [148, -4.6],
  [186, -4],
  [198, -5],
  [202.6, -8.2],
  [202.4, -12.6],
  [198.4, -14.4],
  [195, -11.6],
];
/** It gets thinner where it curls. */
const ridge = strip(
  trace(RIDGE, 4),
  (share) => 3.4 * Math.min(1, 0.36 + Math.min(share, 1 - share) * 5.4),
);
const slope = polygon([
  [14, -5],
  [194, -5],
  [198, 1],
  [10, 1],
]);
const eaves = Array.from({ length: 37 }, (_, index) =>
  disc(14 + index * 5, -0.9, 1.85),
).join("");
const channels = Array.from({ length: 36 }, (_, index) => {
  const x = 16.5 + index * 5;
  return `M${x} -4.2L${x} -1.4`;
}).join("");

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Stand width={210}>
      <Cast step={1}>
        <Sheet
          tone="bark"
          d={
            bough({
              line: [
                [167, -3],
                [164, -8.4],
                [156, -11],
                [150, -13.4],
                [146, -16.8],
              ],
              thick: 2.8,
              thin: 0.9,
            }).d +
            bough({
              line: [
                [164.4, -7.8],
                [171, -11.4],
                [180, -11],
                [188, -15],
              ],
              thick: 2,
              thin: 0.8,
            }).d
          }
        />
      </Cast>
      <Buds
        at={[
          [145.6, -16.8, 1.4],
          [188.6, -15.2, 1.4],
          [182.6, -12.2, 1.2],
          [161, -9.6, 1.2],
        ]}
      />
      <Blossoms
        at={[
          [150.6, -12.4, 4.7, -12, 0],
          [157.4, -9.6, 3.1, 34, 1],
          [174.6, -11.8, 4.5, 10, 0],
        ]}
      />
      <Cast step={1}>
        <Sheet tone="tile" d={slope} />
        <Line tone="ridge" width={0.8} d={channels} />
        <Sheet tone="tile" edge={0.4} d={eaves} />
      </Cast>
      <Cast step={1}>
        <Sheet tone="ridge" d={ridge} />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="gold"
          d={
            disc(104, -8.6, 3) +
            disc(104, -13, 2) +
            polygon([
              [100.4, -6.8],
              [107.6, -6.8],
              [106.4, -4.4],
              [101.6, -4.4],
            ])
          }
        />
      </Cast>
    </Stand>
    <Stand side="right" width={120}>
      <Cloud x={70} r={5.4} lobes={2} />
    </Stand>
  </Rim>
);

/** The string of firecrackers lies on the chat's edge, its last pair hangs over it at
 * this x: the rim ends at the edge, so ChatHang draws that one. */
const OVER = 149;
/** Where the pairs are tied: `[x, y, turn]`. Each covers the band of the one before. */
const LYING = [
  [125, -7, -88],
  [115.6, -7.2, -91],
  [106.4, -7.4, -90],
] as const;
/** The other end of the cord is a gold tuft. */
const TUFT = [-150, -122, -96, -70, -44]
  .map((turn) => `M103 -8L${at(...frame(103, -8, turn + 90)(5.2, 0))}`)
  .join("");

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Stand width={330}>
      <Cloud x={24} r={7.4} />
      <Blossoms
        at={[
          [72.6, -0.4, 3.2, 30, 1],
          [66, -2.4, 4.6, 8, 0],
        ]}
      />
      <Cast step={2}>
        <Line tone="gold" width={0.9} d={TUFT} />
        <Line
          tone="rib"
          width={1}
          d={curve([
            [103, -8],
            [120, -7.2],
            [137, -6.8],
            [146, -4.6],
            [OVER, 1],
          ])}
        />
        {LYING.map(([x, y, turn]) => (
          <g
            key={x}
            transform={`translate(${x} ${y}) rotate(${turn}) scale(0.86)`}
          >
            <CrackerPair lean={30} />
          </g>
        ))}
      </Cast>
      <Cloud x={184} r={5} lobes={2} />
      <Cloud x={232} r={3.4} lobes={1} />
    </Stand>
    <Stand side="right" width={160}>
      <Cloud x={92} r={5.4} lobes={2} />
      <Blossoms at={[[128, -2.4, 4.4, -8, 0]]} />
    </Stand>
  </Rim>
);

/** A lantern with its tassel for the 16 px under the chat's edge, in one drawing. */
const HungLantern = ({
  width,
  height,
  tassel,
  lit,
}: {
  width: number;
  height: number;
  tassel: number;
  lit?: boolean;
}) => (
  <Paper viewBox={`${-width / 2 - 1} 0 ${width + 2} 15`}>
    {lit && (
      <Sheet
        tone="halo"
        edge={0}
        lamp={[0, height * 0.7, 8]}
        d={disc(0, height * 0.7, 8)}
      />
    )}
    <g transform={`translate(0 ${tie(height)})`}>
      <TasselArt size={tassel} />
    </g>
    <LanternArt width={width} height={height} gores={5} lit={lit} />
  </Paper>
);

/** A gold cord with two lanterns and a coin. The left one burns. */
export const ChatHang = () => (
  <Hang className={PAPER}>
    <Paper viewBox="0 0 260 16">
      <Cast step={1}>
        <Line
          tone="rib"
          width={1}
          d="M6 0C16 3.2 36 3.4 48 0M48 0C64 5 110 5 126 0"
        />
        <Sheet
          tone="gold"
          edge={0}
          d={disc(48, 0.6, 1.8) + disc(126, 0.6, 1.8)}
        />
      </Cast>
      <Cast step={2}>
        <g transform={`translate(${OVER} -3) scale(0.92)`}>
          <CrackerPair />
        </g>
      </Cast>
    </Paper>
    <Hanging x={48} thread={1} swing={4} tone="gold">
      <HungLantern width={13} height={8.6} tassel={4} lit />
    </Hanging>
    <Hanging x={87} y={3.8} thread={1} swing={3} tone="gold">
      <Paper viewBox="-6 0 12 12">
        <Cast step={2}>
          <Sheet tone="gold" d={coin(0, 5.4, 5.2)} />
        </Cast>
      </Paper>
    </Hanging>
    <Hanging x={126} thread={0.4} swing={5} tone="gold">
      <HungLantern width={10} height={6.6} tassel={3.4} />
    </Hanging>
  </Hang>
);

/** The left wing of the composer. It comes to the front of the puppets of a scene. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand width={280}>
      <Cloud x={47} r={4.2} lobes={2} />
      <Cast step={1}>
        <Sheet
          tone="bark"
          d={
            bough({
              line: [
                [17, 1],
                [19, -5],
                [14.6, -10],
                [18, -16],
                [27, -20],
                [31, -23.4],
              ],
              thick: 3.4,
              thin: 0.9,
            }).d +
            bough({
              line: [
                [15, -10.4],
                [8.6, -14],
                [5.4, -19],
              ],
              thick: 1.8,
              thin: 0.8,
            }).d +
            bough({
              line: [
                [19, -16.8],
                [18.6, -20.4],
                [15.4, -23.6],
              ],
              thick: 1.5,
              thin: 0.7,
            }).d +
            bough({
              line: [
                [17.6, -6.4],
                [24, -10.8],
                [31, -11.6],
                [35.6, -13],
              ],
              thick: 1.7,
              thin: 0.8,
            }).d
          }
        />
      </Cast>
      <Buds
        at={[
          [31.4, -23.4, 1.4],
          [5.2, -19.4, 1.4],
          [15, -23.6, 1.3],
          [36, -13.2, 1.4],
          [22.6, -18.4, 1.3],
        ]}
      />
      <Blossoms
        at={[
          [26, -19.6, 4.6, 12, 0],
          [8, -14.6, 4.8, -10, 0],
          [17.4, -17, 3.4, 30, 1],
          [24.4, -10.4, 3.8, 4, 0],
        ]}
      />
      <Sheet tone="halo" edge={0} lamp={[33, -6, 9]} d={disc(33, -6, 9)} />
      <Line tone="thread" width={0.8} d="M33 -12L33 -10.4" />
      <g transform="translate(33 -10.6)">
        <LanternArt width={9.4} height={7} gores={5} lit />
      </g>
      <Cloud x={9} r={4} lobes={2} />
    </Stand>
  </Rim>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand side="right" width={210}>
        <Cloud x={148} r={5.6} />
        <Blossoms
          at={[
            [193, -0.8, 3, 28, 1],
            [186.6, -2.6, 4.4, 6, 0],
          ]}
        />
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--lunar-tint)"
    line="var(--lunar-line)"
  />
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={130}>
      <Cloud x={22} r={4.4} lobes={2} />
      <Blossoms
        at={[
          [56, -0.8, 2.7, 26, 1],
          [50, -2.2, 3.9, 8, 0],
        ]}
      />
    </Stand>
  </Rim>
);

/** The lamp of the picture as a pin. The slot cuts at its box, so the shadow needs
 * the room around it. */
export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Line tone="thread" width={0.9} d="M14 0L14 2.4" />
    <g transform="translate(14 20.4)">
      <TasselArt size={6.2} />
    </g>
    <g transform="translate(14 1.8)">
      <LanternArt width={20} height={14.6} gores={6} lit />
    </g>
  </Emblem>
);

export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Cast step={1}>
      <Sheet
        tone="bark"
        d={
          bough({
            line: [
              [37, 25.6],
              [32.4, 27],
              [29.4, 30.2],
              [23.6, 32.6],
            ],
            thick: 1.8,
            thin: 0.7,
          }).d
        }
      />
    </Cast>
    <Buds
      at={[
        [23.2, 32.7, 1.1],
        [33, 25, 1.1],
      ]}
    />
    <Blossoms
      at={[
        [28.8, 29.2, 3.9, -8, 0],
        [6, 5.8, 2.7, 14, 1],
      ]}
    />
  </Mat>
);
