// The small paper on the app's edges: a circuit board with keys and the duck on the
// chat, the machine room on the sidebar, cards, a tape and the lamp on the composer.
import type { ReactNode } from "react";
import {
  Cast,
  cut,
  disc,
  Emblem,
  Hang,
  Hanging,
  Line,
  Mat,
  Paper,
  polygon,
  Rim,
  Sheet,
  Stand,
  ToastTint,
} from "../../kit";
import { Duck } from "./duck";
import { Shade } from "./lamp";
import { Shine } from "./lit";
import {
  board,
  Chip,
  Diode,
  DiodeHalo,
  KeyCap,
  Resistor,
  Ribbon,
  RibbonEnd,
  Trace,
} from "./parts";
import { card, holes, rect } from "./punch";

const PAPER = "programmers-paper";

/** Light over the drawing of a rim that comes and goes. Each lamp has its own pace. */
const Breathing = ({
  lamp,
  children,
}: {
  lamp: "rack" | "desk" | "diode";
  children: ReactNode;
}) => (
  <span className={`programmers-breath programmers-breath-${lamp}`}>
    {children}
  </span>
);

/** A diskette that leans on the key beside it. */
const Diskette = ({ x }: { x: number }) => (
  <g transform={`translate(${x} 0.6) rotate(-13)`}>
    <Cast step={1}>
      <Sheet
        tone="chip"
        d={polygon(
          [
            [0, -14],
            [12, -14],
            [14, -12],
            [14, 0],
            [0, 0],
          ],
          0.9,
        )}
      />
      <Sheet
        tone="putty"
        edge={0}
        d={cut(
          rect({ x: 3.4, y: -14, width: 7, height: 4.6 }),
          rect({ x: 7.4, y: -13.4, width: 1.7, height: 3.2 }),
        )}
      />
      <Sheet
        tone="mint"
        edge={0}
        d={rect({ x: 2.4, y: -7.4, width: 9.2, height: 7 })}
      />
    </Cast>
  </g>
);

/** Where the signal ends up. */
const LAST = { x: 262, y: -2.2, size: 0.86 };
/** The cable leaves the board beyond everything that hangs in the picture. */
const CABLE = { from: 312, clip: 352, plug: 376 };

export const ChatRim = () => (
  <Rim className={PAPER}>
    <Stand width={396}>
      <Cast step={1}>
        <Sheet
          tone="board"
          d={board(
            [
              [8, 1.8],
              [15, 4],
              [206, 2.8],
              [300, 1.6],
              [366, 0.6],
            ],
            390,
          )}
        />
      </Cast>
      <Trace
        d={`M108 -1.2L116 -1.2L117.4 -2.6L150 -2.6M176 -2.4L196 -2.4L197.6 -1L${LAST.x} -1M270 -1L286 -1L287.2 0.2L332 0.2`}
        vias={[
          [108, -1.2],
          [150, -2.6],
        ]}
      />
      <Chip x={118} y={-2.4} width={25} />
      <Resistor x={162} y={-2.6} />
    </Stand>
    <Breathing lamp="diode">
      <Stand width={396}>
        <DiodeHalo {...LAST} />
      </Stand>
    </Breathing>
    <Stand width={396}>
      <Diode {...LAST} halo={0} />
      <Duck x={40} y={1} size={0.4} />
      <KeyCap x={65} width={14} height={10.5} tone="putty" />
      <KeyCap x={80.6} width={15.6} height={12.6} tone="coral" />
      <Diskette x={92.6} />
    </Stand>
    <Stand side="right" width={150}>
      <Cast step={1}>
        <Sheet
          tone="board"
          d={board(
            [
              [10, 1.2],
              [44, 2.4],
              [128, 1.2],
            ],
            144,
          )}
        />
      </Cast>
      <Trace d="M22 0L58 0L59.4 -1.2L78 -1.2M100 -1L116 -1" vias={[[22, 0]]} />
      <Chip x={80} y={-1.2} width={18} height={4.2} />
      <Diode x={116} y={-1.6} size={0.74} on="phosphor" />
    </Stand>
  </Rim>
);

/** A cable that slipped over the edge, and its plug. */
export const ChatHang = () => (
  <Hang className={PAPER}>
    <Paper viewBox="300 0 90 16">
      <Cast step={2}>
        <Line
          tone="cable"
          width={1.9}
          d={`M${CABLE.from} -2C${CABLE.from + 5} 11 ${CABLE.clip - 7} 11 ${CABLE.clip} -1C${CABLE.clip + 4} 6 ${CABLE.plug - 5} 6 ${CABLE.plug} -1`}
        />
        <Sheet
          tone="brass"
          edge={0}
          d={[CABLE.from, CABLE.clip, CABLE.plug]
            .map((x) =>
              rect({ x: x - 2.4, y: -1, width: 4.8, height: 2.6 }, 0.8),
            )
            .join("")}
        />
      </Cast>
    </Paper>
    <Hanging x={CABLE.plug} thread={3.4} tone="cable" swing={6} sway={4.9}>
      <Paper viewBox="-5 0 10 12">
        <Cast step={2}>
          <Sheet
            tone="lead"
            edge={0}
            d={[-2.6, 1.2]
              .map((x) => rect({ x, y: 7.6, width: 1.4, height: 4 }, 0.5))
              .join("")}
          />
          <Sheet
            tone="coral"
            d={polygon(
              [
                [-1.8, 0],
                [1.8, 0],
                [4, 3],
                [4, 8.2],
                [-4, 8.2],
                [-4, 3],
              ],
              1.2,
            )}
          />
        </Cast>
      </Paper>
    </Hanging>
  </Hang>
);

/** A cabinet of the machine: its front, two reels or lamps, and its vents. */
function Cabinet({
  x,
  width,
  height,
  tone,
  reels,
  children,
}: {
  x: number;
  width: number;
  height: number;
  tone: string;
  reels?: boolean;
  children?: ReactNode;
}) {
  const middle = x + width / 2;
  return (
    <Cast step={1}>
      <Sheet
        tone={tone}
        d={rect({ x, y: -height, width, height: height + 1 }, 1)}
      />
      {reels && (
        <>
          <Sheet
            tone="chip"
            edge={0}
            d={rect(
              { x: x + 1.8, y: -height + 1.8, width: width - 3.6, height: 7.4 },
              1,
            )}
          />
          <Sheet
            tone="reel"
            edge={0}
            d={
              cut(
                disc(middle - 3.4, -height + 5.4, 2.8),
                disc(middle - 3.4, -height + 5.4, 0.9),
              ) +
              cut(
                disc(middle + 3.4, -height + 5.4, 2.8),
                disc(middle + 3.4, -height + 5.4, 0.9),
              )
            }
          />
        </>
      )}
      {children}
    </Cast>
  );
}

/** Lamps in rows on a cabinet. */
const lamps = (
  x: number,
  y: number,
  columns: number,
  rows: number,
  on: (index: number) => boolean,
) =>
  Array.from({ length: columns * rows }, (_, index) =>
    on(index)
      ? rect({
          x: x + (index % columns) * 3,
          y: y + Math.floor(index / columns) * 3,
          width: 1.7,
          height: 1.7,
        })
      : "",
  ).join("");
/** The foot of the printer's paper, inside the printer, and of what grows in the pot. */
const SHEET = { x: 141, y: -4 };
const PLANT = { x: 81.6, y: -5 };
const RACK = { x: 45, y: -14.4 };
const steady = lamps(RACK.x, RACK.y, 5, 4, (index) => index % 3 === 0);
const slow = lamps(RACK.x, RACK.y, 5, 4, (index) => index % 3 === 1);

/** What the printer has printed so far. */
const Listing = () => (
  <Cast step={1}>
    <Sheet
      tone="paper"
      d={polygon([
        [135, -17],
        [149, -17],
        [147.4, -5],
        [133.4, -5],
      ])}
    />
    <Sheet
      tone="mint"
      edge={0}
      d={[-15.6, -11.8]
        .map((y) =>
          polygon([
            [134.8 - (y + 17) * 0.12, y],
            [148.8 - (y + 17) * 0.12, y],
            [148.6 - (y + 17) * 0.12, y + 1.9],
            [134.6 - (y + 17) * 0.12, y + 1.9],
          ]),
        )
        .join("")}
    />
  </Cast>
);

const Leaves = () => (
  <Cast step={1}>
    <Sheet
      tone="leaf"
      d={[
        [78, -9],
        [81.4, -13],
        [84.8, -9.6],
        [81.6, -8],
      ]
        .map(([x, y]) =>
          rect({ x: x - 1.9, y: y - 1.9, width: 3.8, height: 3.8 }, 0.6),
        )
        .join("")}
    />
  </Cast>
);

export const SidebarRim = () => (
  <Rim className={PAPER}>
    <Stand
      width={216}
      life={
        <Hanging {...SHEET} thread={0} swing={0} sway={4.4}>
          <Paper viewBox="-8 -14 17 14">
            <g transform={`translate(${-SHEET.x} ${-SHEET.y})`}>
              <Listing />
            </g>
          </Paper>
        </Hanging>
      }
    >
      <Cast step={1}>
        <Sheet
          tone="front"
          d={board(
            [
              [6, 0.8],
              [12, 2],
              [168, 1.2],
            ],
            206,
          )}
        />
      </Cast>
      <Cabinet x={18} width={20} height={17} tone="putty" reels>
        <Sheet
          tone="slot"
          edge={0}
          d={[0, 1, 2]
            .map((slot) =>
              rect({ x: 21, y: -6 + slot * 1.9, width: 14, height: 0.8 }),
            )
            .join("")}
        />
      </Cabinet>
      <Cabinet x={41.6} width={20} height={17} tone="board">
        <Sheet tone="amber" edge={0} d={steady} />
      </Cabinet>
      <Cabinet x={65.2} width={18} height={14} tone="putty" reels>
        <Sheet
          tone="coral"
          edge={0}
          d={rect({ x: 68, y: -3.6, width: 3, height: 1.8 }, 0.5)}
        />
      </Cabinet>
      <Cast step={1}>
        <Sheet
          tone="wood"
          d={
            rect({ x: 95, y: -6.4, width: 27, height: 1.8 }, 0.4) +
            rect({ x: 97, y: -5, width: 1.8, height: 6 }) +
            rect({ x: 118, y: -5, width: 1.8, height: 6 })
          }
        />
      </Cast>
      <Shine x={106} y={-11} r={11} color="var(--programmers-phosphor)" />
      <Cast step={1}>
        <Sheet
          tone="putty"
          d={
            rect({ x: 100, y: -15, width: 12, height: 8.8 }, 1.4) +
            rect({ x: 103, y: -7, width: 6, height: 1 })
          }
        />
        <Sheet
          tone="phosphor"
          edge={0}
          d={rect({ x: 101.8, y: -13.4, width: 8.4, height: 5.4 }, 0.8)}
        />
      </Cast>
    </Stand>
    <Stand width={216}>
      <Cast step={1}>
        <Sheet
          tone="putty"
          d={rect({ x: 128, y: -8, width: 25, height: 6.4 }, 1.4)}
        />
        <Sheet
          tone="slot"
          edge={0}
          d={rect({ x: 131, y: -6.4, width: 15, height: 1 }, 0.4)}
        />
        <Sheet
          tone="coral"
          edge={0}
          d={rect({ x: 148.4, y: -5.6, width: 2.2, height: 1.8 }, 0.5)}
        />
        <Sheet
          tone="side"
          d={
            rect({ x: 130, y: -1.8, width: 2, height: 2.8 }) +
            rect({ x: 149, y: -1.8, width: 2, height: 2.8 })
          }
        />
      </Cast>
    </Stand>
    <Breathing lamp="rack">
      <Stand width={70}>
        <Sheet tone="phosphor" edge={0} d={slow} />
      </Stand>
    </Breathing>
    <Stand side="right" width={120}>
      <Cast step={1}>
        <Sheet
          tone="front"
          d={board(
            [
              [16, 0.8],
              [44, 1.6],
              [96, 0.8],
            ],
            112,
          )}
        />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="card-back"
          d={rect({ x: 52, y: -7, width: 13, height: 8 }, 0.4)}
        />
        <Sheet
          tone="card"
          d={rect({ x: 51, y: -8, width: 15, height: 2.4 }, 0.4)}
        />
      </Cast>
    </Stand>
    <Stand
      side="right"
      width={120}
      life={
        <Hanging {...PLANT} thread={0} swing={-5} sway={7.4}>
          <Paper viewBox="-7 -11 13 11">
            <g transform={`translate(${-PLANT.x} ${-PLANT.y})`}>
              <Leaves />
            </g>
          </Paper>
        </Hanging>
      }
    >
      <Cast step={1}>
        <Sheet
          tone="coral"
          d={polygon([
            [77.4, -5.6],
            [85.8, -5.6],
            [84.8, 1],
            [78.4, 1],
          ])}
        />
      </Cast>
    </Stand>
  </Rim>
);

const LEFT_TAPE = { from: 38, to: 306 };
const RIGHT_TAPE = { from: 172, to: 22 };

/** The left wing of the composer. The scenes draw it once more in front of their
 * puppets, so it brings its own colours. */
export const ComposerWing = () => (
  <Rim className={PAPER}>
    <Stand width={312} life={<RibbonEnd {...LEFT_TAPE} />}>
      <Ribbon {...LEFT_TAPE} />
      <Cast step={1}>
        <Sheet
          tone="rose"
          d={card({ x: 17, y: -24, width: 26, height: 20 }, 5)}
        />
        <Sheet
          tone="card-back"
          d={card({ x: 14.4, y: -22, width: 26, height: 20 }, 5)}
        />
        <Sheet
          tone="mint"
          d={card({ x: 16, y: -20, width: 26, height: 20 }, 5)}
        />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="card"
          d={card({ x: 13, y: -17.4, width: 27, height: 18 }, 5)}
        />
        <Sheet
          tone="punched"
          edge={0}
          d={holes(
            "HELLO",
            { x: 15.4, y: -15.6, width: 22, height: 16 },
            [1.7, 2],
          )}
        />
      </Cast>
      <Cast step={1}>
        <Sheet
          tone="board"
          d={polygon(
            [
              [8, -8],
              [46, -8],
              [45, 1],
              [9, 1],
            ],
            0.8,
          )}
        />
        <Sheet
          tone="card"
          edge={0}
          d={rect({ x: 20, y: -5.6, width: 13, height: 3.8 }, 0.5)}
        />
      </Cast>
    </Stand>
  </Rim>
);

/** The roll that the tape comes from. */
const Roll = ({ x, r }: { x: number; r: number }) => (
  <Cast step={1}>
    <Sheet tone="tape" d={disc(x, 0.6 - r, r)} />
    <Sheet
      tone="tape-back"
      edge={0}
      d={[0.8, 0.52]
        .map((share) =>
          cut(disc(x, 0.6 - r, r * share), disc(x, 0.6 - r, r * share - 0.7)),
        )
        .join("")}
    />
    <Sheet tone="coral" d={disc(x, 0.6 - r, r * 0.3)} />
  </Cast>
);

/** The lamp of the desk in small, for a window without room for the desk. */
const LAMP = { x: 192, y: -13 };
const DeskLamp = () => (
  <>
    <Cast step={1}>
      <Sheet
        tone="brass"
        d={
          polygon(
            [
              [LAMP.x - 4.6, 1],
              [LAMP.x - 3.6, -0.8],
              [LAMP.x + 3.6, -0.8],
              [LAMP.x + 4.6, 1],
            ],
            0.6,
          ) + rect({ x: LAMP.x - 0.7, y: LAMP.y, width: 1.4, height: 13 })
        }
      />
    </Cast>
    <g transform={`translate(${LAMP.x} ${LAMP.y}) scale(0.165)`}>
      <Shade />
    </g>
  </>
);

export const Composer = () => (
  <>
    <ComposerWing />
    <Rim className={PAPER}>
      <Stand side="right" width={220} life={<RibbonEnd {...RIGHT_TAPE} />}>
        <Ribbon {...RIGHT_TAPE} />
        <Roll x={170} r={8} />
      </Stand>
      <Breathing lamp="desk">
        <Stand side="right" width={220}>
          <Shine
            x={LAMP.x}
            y={LAMP.y}
            r={27}
            rise={12}
            color="var(--programmers-ember)"
          />
        </Stand>
      </Breathing>
      <Stand side="right" width={220}>
        <DeskLamp />
      </Stand>
    </Rim>
  </>
);

export const ToastCard = () => (
  <ToastTint
    className={PAPER}
    tint="var(--programmers-tint)"
    line="var(--programmers-line)"
  />
);

export const ToastRim = () => (
  <Rim className={PAPER}>
    <Stand width={140}>
      <Cast step={1}>
        <Sheet
          tone="board"
          d={board(
            [
              [4, 1],
              [10, 2.6],
              [86, 1.2],
            ],
            130,
          )}
        />
      </Cast>
      <Trace d="M42 -1L78 -1L79 0L106 0" vias={[[106, 0]]} />
      <KeyCap x={20} width={10} height={7} tone="putty" />
      <KeyCap x={31.4} width={11.4} height={8.4} tone="coral" />
      <Chip x={48} y={-1} width={16} height={3.6} />
      <Diode x={78} y={-1.2} size={0.56} halo={9} />
    </Stand>
  </Rim>
);

export const ToastEmblem = () => (
  <Emblem className={PAPER}>
    <Duck x={14.4} y={23.4} size={0.41} />
  </Emblem>
);

/** The diode and the duck stand on the lower edge of the frame, and the trace between
 * them is printed on it. */
export const Avatar = () => (
  <Mat className={PAPER} tone="mat">
    <Line
      tone="trace"
      width={0.7}
      d="M8 33.4L8 34.2L9 35.1L19 35.1L19.8 34.5L22.4 34.5"
    />
    <Diode x={8} y={33} size={0.5} />
    {/* Keep the crown below the host's protected 18 by 18 centre. */}
    <Duck x={28} y={34.2} size={0.15} />
  </Mat>
);
